import * as Speech from "expo-speech";
import { loadCoachAudioSettings } from "./coachAudioStore";

export { loadCoachAudioSettings };

function truncate(text, maxLen = 120) {
  const s = String(text || "").trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function shouldSpeakForEvent(settings, eventType) {
  if (!settings) return false;
  const mode = settings.mode || "listen_now";
  if (mode === "muted") return false;

  if (eventType === "rest_start") {
    return !!(settings.restAlerts || mode === "rest_alerts" || mode === "full_coach");
  }
  if (eventType === "rest_ready") {
    return !!(settings.restAlerts || mode === "rest_alerts" || mode === "full_coach");
  }
  if (eventType === "listen_now") {
    return mode !== "muted";
  }
  if (eventType === "form_cue") {
    return mode === "full_coach";
  }
  if (eventType === "safety") {
    return !!settings.safetyAlerts;
  }
  return false;
}

export async function speakCoach(text, options = {}) {
  const s = truncate(text);
  if (!s) return;

  const settings = await loadCoachAudioSettings().catch(() => null);
  const rate = options.rate ?? (settings?.voiceRate ?? 0.9);
  const pitch = options.pitch ?? (settings?.voicePitch ?? 1.0);

  try { Speech.stop(); } catch {}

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
  const mode = settings?.mode || "listen_now";
  if (!text || mode === "muted" || settings?.enabled === false) return;
  const allowed = priority === "safety"
    ? true
    : mode === "full_coach" || mode === "listen_now";
  if (!allowed) return;
  await speakCoach(text, { rate: Math.max(0.95, settings?.voiceRate ?? 0.9) });
}

export async function speakRestStarted(seconds, cue = "", lead = "", nextSet = "") {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "rest_start")) return;

  const sec = Number(seconds) || 0;
  // lead = live set read-out ("Set done: 8 reps, about RPE 8…") when the camera tracked the set
  let text = lead ? `${truncate(lead, 110)} Rest ${sec} seconds.` : `Set logged. Rest ${sec} seconds.`;
  // nextSet = adjusted load for the next set ("Next set 65 kilos.")
  if (nextSet) text += ` ${truncate(nextSet, 60)}`;

  if (cue && settings?.mode === "full_coach") {
    const shortCue = truncate(cue, 60);
    text += ` Next cue: ${shortCue}.`;
  }

  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
  });
}

export async function speakRestReady(cue = "") {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "rest_ready")) return;

  let text = "Ready.";
  if (cue) {
    const shortCue = truncate(cue, 60);
    text += ` ${shortCue}.`;
  }

  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
  });
}

export async function speakListenNow(summary = {}) {
  const settings = await loadCoachAudioSettings().catch(() => null);
  if (!shouldSpeakForEvent(settings, "listen_now")) return;

  const parts = [];

  if (summary.exerciseName) parts.push(String(summary.exerciseName).trim());
  if (summary.lastSetText) parts.push(`Last set ${summary.lastSetText}.`);
  if (summary.restRemaining > 0) parts.push(`Rest ${summary.restRemaining} seconds left.`);
  if (summary.cue) parts.push(`Cue: ${truncate(summary.cue, 60)}.`);

  const text = parts.join(" ").trim();
  if (!text) return;

  await speakCoach(text, {
    rate: settings?.voiceRate ?? 0.9,
    pitch: settings?.voicePitch ?? 1.0,
  });
}
