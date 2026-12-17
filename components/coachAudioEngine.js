import * as Speech from "expo-speech";
import { loadCoachAudioSettings } from "./coachAudioStore";

export { loadCoachAudioSettings };

/**
 * Shorten for speech without cutting a word in half: end at the last full sentence if one fits,
 * otherwise at the last whole word. Symbols that read badly aloud ("×", "·", "(2x)") are dropped.
 */
function truncate(text, maxLen = 120) {
  const s = String(text || "")
    .replace(/\s*\(\d+x\)/gi, "")
    .replace(/[×·•|]/g, " ")
    .replace(/(\d)\s*[-–]\s*(\d)/g, "$1 to $2")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const sentenceEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentenceEnd >= maxLen * 0.5) return cut.slice(0, sentenceEnd + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:\-—]+$/, "");
}

/**
 * What each mode says:
 * - muted: nothing
 * - safety_only: safety cues only ("rack it")
 * - rest_alerts: rest start / rest over, plus safety
 * - listen_now ("Cues only"): in-set and form cues, rest alerts (unless turned off), plus safety
 * - full_coach: all of that plus rep counts
 */
export function shouldSpeakForEvent(settings, eventType) {
  if (!settings || settings.enabled === false) return false;
  const mode = settings.mode || "listen_now";
  if (mode === "muted") return false;
  if (eventType === "safety") return settings.safetyAlerts !== false;
  if (mode === "safety_only") return false;

  if (eventType === "rest_start" || eventType === "rest_ready") {
    if (mode === "rest_alerts" || mode === "full_coach") return true;
    return mode === "listen_now" && settings.restAlerts !== false;
  }
  if (eventType === "listen_now" || eventType === "form_cue") {
    return mode === "listen_now" || mode === "full_coach";
  }
  return false;
}

// A safety cue ("rack it") or the rest read-out isn't cut off by the next count or cue for this long
let protectedUntil = 0;
// Estimated end of everything said or queued (native speak() queues; stop() clears the queue)
let busyUntil = 0;
function estimateMs(text, rate) {
  return 300 + (String(text).split(/\s+/).filter(Boolean).length / (2.6 * (rate || 1))) * 1000;
}

/** Stop anything the coach is saying (workout finished / screen closed). */
export function stopCoachSpeech() {
  protectedUntil = 0;
  busyUntil = 0;
  try { Speech.stop(); } catch {}
}

/**
 * options.queue: wait for the current line to finish instead of cutting it off.
 * options.protectMs: don't let a later count/cue cut this line off for this long.
 * options.priority: "safety" lines always cut in.
 */
export async function speakCoach(text, options = {}) {
  const s = truncate(text, options.maxLen ?? 120);
  if (!s) return;

  const settings = await loadCoachAudioSettings().catch(() => null);
  const rate = options.rate ?? (settings?.voiceRate ?? 0.9);
  const pitch = options.pitch ?? (settings?.voicePitch ?? 1.0);
  const now = Date.now();
  const isProtected = now < protectedUntil;

  // A count never waits or cuts in: skip it while anything is still being said
  if (options.priority === "count" && now < busyUntil) return;
  if (isProtected && options.priority !== "safety" && !options.queue) {
    // An in-set cue is stale a second later: drop it rather than say it late
    if (options.priority === "cue") return;
    options = { ...options, queue: true };
  }
  if (!options.queue) {
    try { Speech.stop(); } catch {}
    busyUntil = now;
  }
  const start = options.queue ? Math.max(now, busyUntil) : now;
  busyUntil = start + estimateMs(s, rate);
  // protectMs: "line" = don't let a count/cue cut this line until it has been said
  if (options.protectMs === "line") protectedUntil = Math.max(protectedUntil, busyUntil);
  else if (options.protectMs) protectedUntil = Math.max(protectedUntil, now + options.protectMs);

  try {
    Speech.speak(s, { language: "en", rate, pitch });
  } catch {}
}

/**
 * Short cue during a set (rep counts, depth, tempo, "rack it").
 * Safety cues play unless muted; coaching cues play in "listen now" and "full coach".
 */
export async function speakInSetCue(text, priority = "cue") {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!text) return;
  const allowed = priority === "safety"
    ? shouldSpeakForEvent(settings, "safety")
    : shouldSpeakForEvent(settings, "listen_now");
  if (!allowed) return;
  await speakCoach(text, {
    rate: Math.max(0.95, settings?.voiceRate ?? 0.9),
    priority,
    // A cue ("Get to six, then keep going") isn't cut off by the next rep's count on fast lifts
    protectMs: priority === "count" ? 0 : "line",
  });
}

/** "90 seconds", "2 minutes", "2 and a half minutes" */
function restWords(sec) {
  if (sec >= 120 && sec % 60 === 0) return `${sec / 60} minutes`;
  if (sec >= 120 && sec % 60 === 30) return `${Math.floor(sec / 60)} and a half minutes`;
  return `${sec} seconds`;
}

/**
 * options.logged: false when no set was actually ticked (nothing to say "logged" about).
 */
export async function speakRestStarted(seconds, cue = "", lead = "", nextSet = "", options = {}) {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "rest_start")) return;

  const sec = Number(seconds) || 0;
  const logged = options.logged !== false;
  // lead = live set read-out ("Set done: 8 reps, about RPE 8…") when the camera tracked the set
  const restBit = options.noRest || !sec ? "" : ` Rest ${restWords(sec)}.`;
  let text = lead
    ? `${truncate(lead, 110)}${restBit}`
    : `${logged ? "Set logged." : ""}${restBit}`.trim();
  // nextSet = adjusted load for the next set ("Next set 65 kilos.")
  if (nextSet) text += ` ${truncate(nextSet, 220)}`;

  // The next set's cue isn't added here: the form debrief gives it a few seconds later, and "Ready"
  // repeats it once. Saying it here too meant the same cue up to four times per rest.
  void cue;

  // The full read-out (set summary, rest, next weight) — don't cut it short, and let it finish
  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
    maxLen: 360,
    protectMs: "line",
  });
}

/**
 * Form feedback from the camera, spoken during the rest. Queued after the rest read-out
 * rather than cutting it off, and without "Ready." (which sounds like the rest is over).
 */
export async function speakFormCue(cue = "") {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!cue || !shouldSpeakForEvent(settings, "form_cue")) return;
  // The debrief is a sentence or two, so allow a little more than a single cue
  await speakCoach(`${truncate(cue, 170).replace(/[.!?]+$/, "")}.`, {
    maxLen: 180,
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
    queue: true,
  });
}

export async function speakRestReady(cue = "", options = {}) {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "rest_ready")) return;

  // options.text replaces "Ready." (the next exercise after the last set, or "Ready. Last set.")
  let text = options.text ? `${truncate(options.text, 140).replace(/[.!?]+$/, "")}.` : "Ready.";
  // A short focus cue ("Knees out") is what a coach says as you walk back to the bar; a longer one
  // was already said during the rest, so only Full coach repeats that. "Rest alerts" stays rest only.
  const coaching = settings?.mode === "full_coach" || settings?.mode === "listen_now";
  const short = String(cue || "").trim().length <= 40;
  if (cue && coaching && (short || settings?.mode === "full_coach")) {
    const shortCue = truncate(cue, 90).replace(/[.!?]+$/, "");
    text += ` ${shortCue}.`;
  }

  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
    queue: true,
  });
}

/** "Ten seconds." near the end of a rest, with the cue in coaching modes. */
export async function speakRestWarning(text = "Ten seconds.") {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "rest_ready")) return;
  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
    queue: true,
  });
}

/** Safety call from the form check during the rest: plays in every mode but muted, waits for the read-out. */
export async function speakSafetyDebrief(text = "") {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!text || !shouldSpeakForEvent(settings, "safety")) return;
  await speakCoach(text, { maxLen: 220, priority: "safety", queue: true, protectMs: "line",
    rate: settings?.voiceRate ?? 0.9, pitch: settings?.voicePitch ?? 1.0 });
}

export async function speakListenNow(summary = {}) {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "listen_now")) return;

  const parts = [];

  if (summary.exerciseName) parts.push(`${String(summary.exerciseName).trim().replace(/[.!?]+$/, "")}.`);
  if (summary.lastSetText) parts.push(`Last set ${summary.lastSetText}.`);
  if (summary.restRemaining > 0) parts.push(`Rest ${restWords(summary.restRemaining)} left.`);
  if (summary.cue) parts.push(`${truncate(summary.cue, 90).replace(/[.!?]+$/, "")}.`);

  const text = parts.join(" ").trim();
  if (!text) return;

  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
    queue: !!summary.queue,
  });
}
