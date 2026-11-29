// lib/runCoach.js
// Kirox as a running coach: a race goal (5k → marathon) becomes a weekly plan
// that adjusts itself from the runs you actually log, the way a coach would.
//   • Builds weekly distance about 10% at a time, with a lighter week every 4th week.
//   • Holds instead of progressing when last week fell short or the long run was missed.
//   • Cuts back and drops the hard session when a running injury is logged.
//   • Tapers before race day.
//   • Puts the long run and the hard session away from your leg days.
// Pure decision logic is planRunWeek(); runWeeklyRunCoach() loads, decides, saves.

import { muscleForExerciseName, muscleForGroup } from "./muscleVolume";

export const RACES = {
  "5k": { label: "5 km", km: 5, peakLongKm: 10, longStep: 1, taperWeeks: 1, peakWeekly: { 3: 20, 4: 25, 5: 30 } },
  "10k": { label: "10 km", km: 10, peakLongKm: 15, longStep: 1, taperWeeks: 1, peakWeekly: { 3: 25, 4: 32, 5: 38 } },
  half: { label: "Half marathon", km: 21.1, peakLongKm: 19, longStep: 1.5, taperWeeks: 2, peakWeekly: { 3: 32, 4: 40, 5: 48 } },
  marathon: { label: "Marathon", km: 42.2, peakLongKm: 32, longStep: 2, taperWeeks: 3, longShare: 0.55, peakWeekly: { 3: 45, 4: 55, 5: 65 } },
};

const RUN_ACTIVITIES = new Set(["run", "treadmill"]);
const RECOVERY_EVERY = 4; // every 4th building week is lighter
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RUNNING_INJURY = /(knee|shin|achilles|calf|calves|foot|feet|ankle|hip|hamstring|it band|itb|plantar|heel)/i;
const HISTORY_LIMIT = 30;

const round1 = (x) => Math.round(x * 10) / 10;
const roundHalf = (x) => Math.round(x * 2) / 2;

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function weekStartKey(date = new Date()) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return localKey(d);
}

function addDays(key, days) {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localKey(d);
}

function daysBetween(fromKey, toKey) {
  return Math.round((new Date(`${toKey}T12:00:00`) - new Date(`${fromKey}T12:00:00`)) / 86400000);
}

/** Logged runs as { dateKey, km, paceSec } (newest first). */
export function normaliseRuns(cardioLog = []) {
  return (Array.isArray(cardioLog) ? cardioLog : [])
    .filter((e) => RUN_ACTIVITIES.has(String(e?.activityId || "")) && Number(e?.distanceM) > 0 && e?.startedAt)
    .map((e) => {
      const km = Number(e.distanceM) / 1000;
      const sec = Number(e.durationS) || 0;
      return { dateKey: localKey(new Date(e.startedAt)), km: round1(km), paceSec: km >= 1 && sec > 0 ? Math.round(sec / km) : null };
    })
    .sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
}

function kmInWeek(runs, weekStart) {
  const end = addDays(weekStart, 7);
  return round1(runs.filter((r) => r.dateKey >= weekStart && r.dateKey < end).reduce((s, r) => s + r.km, 0));
}

function longestInRange(runs, fromKey, toKey) {
  return runs.filter((r) => r.dateKey >= fromKey && r.dateKey < toKey).reduce((m, r) => Math.max(m, r.km), 0);
}

/** Weekdays (0=Sun) with a leg-focused strength session. */
export function legDaysFromPlan(plan) {
  const days = new Set();
  (plan?.sessions || []).forEach((s) => {
    const wd = Number(s?.weekday);
    if (!Number.isFinite(wd)) return;
    const label = `${s?.label || ""} ${s?.focus || ""}`.toLowerCase();
    let legSets = 0;
    (s?.exercises || []).forEach((ex) => {
      const m = muscleForGroup(ex?.group) || muscleForExerciseName(ex?.name);
      if (m === "Quads" || m === "Hamstrings" || m === "Glutes") legSets += Array.isArray(ex?.sets) ? ex.sets.length : 1;
    });
    if (/\b(leg|legs|lower)\b/.test(label) || legSets >= 6) days.add(wd);
  });
  return days;
}

export function formatPace(sec) {
  if (!sec || !Number.isFinite(sec)) return "";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}/km`;
}

/** Pace guide from recent runs: easy is a bit slower than your usual, tempo near your best. */
export function paceGuide(runs = []) {
  const recent = runs.filter((r) => r.paceSec && r.km >= 2).slice(0, 10);
  if (recent.length < 2) return null;
  const sorted = recent.map((r) => r.paceSec).sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length / 2)];
  const bestLonger = recent.filter((r) => r.km >= 3).map((r) => r.paceSec).sort((a, b) => a - b)[0] || sorted[0];
  return {
    easy: [typical + 10, typical + 45],
    tempo: Math.max(bestLonger - 5, Math.round(typical * 0.9)),
  };
}

function runningInjuries(injuries = []) {
  return (Array.isArray(injuries) ? injuries : [])
    .map((i) => String(i?.label ?? i ?? ""))
    .filter((l) => RUNNING_INJURY.test(l));
}

/** Pick which weekdays to run: long run at the weekend, the hard run midweek, both clear of leg days. */
export function chooseRunDays(runsPerWeek, legDays = new Set(), fromWeekday = 1) {
  const n = Math.max(2, Math.min(6, Math.round(runsPerWeek)));
  // Monday-first order so "from today" works; 0 (Sun) is the last day of the week
  const order = [1, 2, 3, 4, 5, 6, 0];
  const pos = (wd) => order.indexOf(wd);
  const available = order.filter((wd) => pos(wd) >= pos(fromWeekday));
  // Part-way through the week: don't cram every run into the days left
  const want = available.length < 7 ? Math.min(n, Math.max(1, Math.ceil(available.length / 2))) : n;
  const dayAfterLegs = (wd) => legDays.has((wd + 6) % 7);
  const dayBeforeLegs = (wd) => legDays.has((wd + 1) % 7);

  const pick = [];
  const longChoices = [6, 0].filter((wd) => available.includes(wd));
  const long = longChoices.find((wd) => !legDays.has(wd) && !dayAfterLegs(wd)) ?? longChoices.find((wd) => !legDays.has(wd)) ?? longChoices[0] ?? available[available.length - 1];
  if (long != null) pick.push(long);

  let quality = null;
  if (want >= 3) {
    const mid = [2, 3, 4, 1, 5].filter((wd) => available.includes(wd) && wd !== long);
    const clear = (wd) => !legDays.has(wd) && !dayAfterLegs(wd) && !dayBeforeLegs(wd) && (wd + 1) % 7 !== long;
    quality = mid.find(clear) ?? mid.find((wd) => !legDays.has(wd) && !dayAfterLegs(wd)) ?? mid.find((wd) => !legDays.has(wd)) ?? null;
    if (quality != null) pick.push(quality);
  }

  // Easy runs: prefer days that aren't next to another run and aren't leg days
  const score = (wd) => {
    let s = 0;
    if (legDays.has(wd)) s += 3;
    if (pick.includes((wd + 1) % 7) || pick.includes((wd + 6) % 7)) s += 2;
    if (dayAfterLegs(wd)) s += 1;
    return s;
  };
  while (pick.length < want) {
    const candidates = available.filter((wd) => !pick.includes(wd));
    if (!candidates.length) break;
    candidates.sort((a, b) => score(a) - score(b) || pos(a) - pos(b));
    pick.push(candidates[0]);
  }
  return { days: pick.sort((a, b) => pos(a) - pos(b)), long, quality };
}

function qualitySession(phase, weekIndex, km, race, pace) {
  const tempoPace = pace?.tempo ? ` at about ${formatPace(pace.tempo)}` : " at comfortably hard effort (you could say a few words, not sentences)";
  if (phase === "base") {
    return { type: "easy", title: "Easy run + strides", detail: `${km} km easy, then 6 × 20 seconds fast and relaxed with a walk back between.` };
  }
  if (race === "marathon" && phase === "peak") {
    const mp = Math.max(4, Math.round(km * 0.6));
    return { type: "tempo", title: "Marathon-pace run", detail: `2 km easy, ${mp} km at your goal race pace, then easy to finish ${km} km.` };
  }
  if (weekIndex % 2 === 0) {
    const tempoKm = Math.max(2, Math.round(km * 0.45));
    return { type: "tempo", title: "Tempo run", detail: `2 km easy, ${tempoKm} km${tempoPace}, easy to finish ${km} km.` };
  }
  const reps = race === "5k" || race === "10k" ? "6 × 800 m" : "5 × 1 km";
  return { type: "intervals", title: "Intervals", detail: `2 km easy, ${reps} hard with 2 min easy jog between, easy to finish ${km} km.` };
}

/**
 * Decide this week's runs. Pure.
 * goal: { race, raceDate (YYYY-MM-DD), runsPerWeek, createdAt }
 * history: earlier weeks' plans, newest first ({ weekStart, targetKm, longKm, kind })
 * Returns { weekStart, phase, kind, weeksToRace, targetKm, longKm, sessions, notes, projectedLongKm }.
 */
export function planRunWeek({ goal, runs = [], history = [], legDays = new Set(), injuries = [], checkIn = null, now = new Date() } = {}) {
  const race = RACES[goal?.race] ? goal.race : "10k";
  const cfg = RACES[race];
  const runsPerWeek = Math.max(2, Math.min(6, Math.round(Number(goal?.runsPerWeek) || 3)));
  const weekStart = weekStartKey(now);
  const todayKey = localKey(new Date(now));
  const raceDate = goal?.raceDate && /^\d{4}-\d{2}-\d{2}$/.test(goal.raceDate) ? goal.raceDate : null;
  const daysToRace = raceDate ? daysBetween(weekStart, raceDate) : null;
  const weeksToRace = daysToRace != null ? Math.floor(daysToRace / 7) : null; // 0 = race is this week
  const peakWeekly = cfg.peakWeekly[Math.min(5, Math.max(3, runsPerWeek))];
  const notes = [];

  const prev = history.find((h) => h.weekStart === addDays(weekStart, -7)) || null;
  const lastWeekKm = kmInWeek(runs, addDays(weekStart, -7));
  const recentWeeks = [1, 2, 3].map((i) => kmInWeek(runs, addDays(weekStart, -7 * i)));
  const avg3 = round1(recentWeeks.reduce((s, x) => s + x, 0) / 3);
  const longestRecent = longestInRange(runs, addDays(weekStart, -28), weekStart);
  const lastLong = longestInRange(runs, addDays(weekStart, -7), weekStart);

  // Where this week starts from
  let baseKm;
  let baseLong;
  if (prev) {
    baseKm = prev.targetKm;
    baseLong = prev.longKm;
  } else {
    baseKm = Math.max(avg3, lastWeekKm, runsPerWeek * 4);
    baseLong = Math.max(longestRecent, runsPerWeek >= 4 ? 6 : 5);
    baseKm = Math.min(baseKm, peakWeekly);
    baseLong = Math.min(baseLong, cfg.peakLongKm);
    notes.push(lastWeekKm > 0 || avg3 > 0
      ? `Starting from what you've been running: about ${Math.max(avg3, lastWeekKm)} km a week, longest run ${longestRecent || "—"} km.`
      : `No recent runs logged, so the plan starts gently at ${baseKm} km this week.`);
  }

  const buildingWeeks = history.filter((h) => h.kind === "build").length;
  const injuredAreas = runningInjuries(injuries);
  const taperWeeks = cfg.taperWeeks;
  let kind;
  let targetKm;
  let longKm;
  let phase;

  if (weeksToRace != null && weeksToRace < 0) {
    return { weekStart, phase: "done", kind: "done", weeksToRace, targetKm: 0, longKm: 0, sessions: [], notes: ["Race day has passed. Set a new goal to keep the coach going."], projectedLongKm: null };
  }

  if (weeksToRace === 0) {
    phase = "race";
    kind = "race";
    const peak = Math.max(...history.map((h) => h.targetKm || 0), baseKm);
    targetKm = round1(peak * 0.35 + cfg.km);
    longKm = cfg.km;
    notes.push(`Race week. Keep the runs short and easy so your legs are fresh for ${cfg.label.toLowerCase()} day.`);
  } else if (weeksToRace != null && weeksToRace <= taperWeeks) {
    phase = "taper";
    kind = "taper";
    const peak = Math.max(...history.map((h) => h.targetKm || 0), baseKm);
    const peakLong = Math.max(...history.map((h) => h.longKm || 0), baseLong);
    const factor = [0.5, 0.6, 0.75, 0.85][weeksToRace - 1] ?? 0.75;
    targetKm = roundHalf(peak * factor);
    longKm = roundHalf(Math.max(cfg.km >= 21 ? 10 : 5, peakLong * (factor + 0.05)));
    notes.push(`Taper: ${weeksToRace} week${weeksToRace === 1 ? "" : "s"} to race day. Less distance now lets your body absorb the training.`);
  } else if (injuredAreas.length) {
    phase = "base";
    kind = "injury";
    targetKm = roundHalf(baseKm * 0.75);
    longKm = roundHalf(baseLong * 0.75);
    notes.push(`You've logged ${injuredAreas.join(", ")}. This week is about 25% shorter with no hard session. If it hurts while running, stop and walk.`);
  } else if (prev && checkIn?.appliesTo === weekStart && (checkIn.legs === "heavy" || checkIn.feel === "too_much")) {
    // The weekly check-in said legs are heavy / the week was too much: repeat, don't build
    phase = prev.phase === "taper" ? "build" : prev.phase || "build";
    kind = "hold";
    targetKm = prev.targetKm;
    longKm = prev.longKm;
    notes.push(`You said ${checkIn.legs === "heavy" ? "your legs were heavy" : "last week was too much"}, so this week repeats it instead of adding more.`);
  } else if (prev && (lastWeekKm < prev.targetKm * 0.7 || (prev.longKm && lastLong < prev.longKm * 0.85))) {
    phase = prev.phase === "taper" ? "build" : prev.phase || "build";
    kind = "hold";
    targetKm = prev.targetKm;
    longKm = prev.longKm;
    const why = lastWeekKm < prev.targetKm * 0.7
      ? `Last week you ran ${lastWeekKm} of ${prev.targetKm} km`
      : `Last week's longest run was ${lastLong || 0} km against ${prev.longKm} km planned`;
    notes.push(`${why}, so this week repeats it instead of adding more. Consistency first.`);
  } else if (prev && buildingWeeks > 0 && buildingWeeks % RECOVERY_EVERY === RECOVERY_EVERY - 1 && prev.kind === "build") {
    phase = prev.phase || "build";
    kind = "recovery";
    targetKm = roundHalf(baseKm * 0.75);
    longKm = roundHalf(baseLong * 0.75);
    notes.push("Lighter week: about 25% less. Every 4th week steps back so the next block lands on fresher legs.");
  } else if (prev) {
    kind = "build";
    // From a lighter or held week, continue from the last full building week
    const lastBuild = history.find((h) => h.kind === "build");
    const fromKm = prev.kind === "recovery" || prev.kind === "injury" ? (lastBuild?.targetKm || baseKm) : baseKm;
    const fromLong = prev.kind === "recovery" || prev.kind === "injury" ? (lastBuild?.longKm || baseLong) : baseLong;
    targetKm = Math.min(peakWeekly, roundHalf(fromKm * 1.1 < fromKm + 1 ? fromKm + 1 : fromKm * 1.1));
    longKm = Math.min(cfg.peakLongKm, roundHalf(fromLong + cfg.longStep));
    phase = buildingWeeks < 3 ? "base" : targetKm >= peakWeekly * 0.9 ? "peak" : "build";
    if (prev.kind === "build" || prev.kind === "first") {
      notes.push(`Last week done (${lastWeekKm} km). Building to ${targetKm} km, long run ${longKm} km.`);
    } else {
      notes.push(`Back to building: ${targetKm} km this week, long run ${longKm} km.`);
    }
  } else {
    kind = "first";
    phase = "base";
    targetKm = roundHalf(baseKm);
    longKm = roundHalf(baseLong);
  }

  // Long run can't take more than half the week, or the rest of the runs get silly
  longKm = Math.min(longKm, Math.max(roundHalf(targetKm * (cfg.longShare || 0.5)), Math.min(longKm, 6)));
  if (phase === "race") longKm = cfg.km;

  // Is the goal reachable at this rate?
  let projectedLongKm = null;
  if (weeksToRace != null && phase !== "race" && phase !== "taper") {
    const buildLeft = Math.max(0, weeksToRace - taperWeeks);
    const usable = buildLeft - Math.floor(buildLeft / RECOVERY_EVERY);
    projectedLongKm = Math.min(cfg.peakLongKm, round1(longKm + usable * cfg.longStep));
    if (projectedLongKm < cfg.peakLongKm * 0.8) {
      notes.push(`Heads up: at a safe build rate your longest run before race day will be about ${projectedLongKm} km (ideal is ${cfg.peakLongKm} km). A later race, or a shorter one first, would make race day a lot more comfortable.`);
    }
  }

  // Lay out the week
  const firstWeek = !prev && !history.length;
  const fromWeekday = firstWeek ? new Date(now).getDay() : 1;
  const { days, long, quality } = chooseRunDays(runsPerWeek, legDays, fromWeekday);
  const pace = paceGuide(runs);
  const easyPace = pace ? ` at about ${formatPace(pace.easy[0])}–${formatPace(pace.easy[1]).replace("/km", "")}/km` : " at an easy, chatty pace";
  const sessions = [];
  const scale = firstWeek && days.length < runsPerWeek ? days.length / runsPerWeek : 1;
  let weekKm = roundHalf(targetKm * scale);
  const hasQuality = quality != null && kind !== "injury" && phase !== "race" && phase !== "taper" || (phase === "taper" && quality != null && weeksToRace > 1);
  const qualityKm = hasQuality ? Math.max(5, roundHalf(weekKm * 0.2)) : 0;
  const easyDays = days.filter((d) => d !== long && !(hasQuality && d === quality));
  const easyTotal = Math.max(0, weekKm - (long != null ? longKm : 0) - qualityKm);
  const easyEach = easyDays.length ? Math.max(3, roundHalf(easyTotal / easyDays.length)) : 0;

  days.forEach((wd) => {
    const dateKey = addDays(weekStart, (wd + 6) % 7);
    if (phase === "race" && wd === long && raceDate) return; // race day replaces the long run
    if (wd === long) {
      sessions.push({ weekday: wd, dateKey, type: "long", title: "Long run", km: longKm, detail: `${longKm} km${easyPace}. Slow is the point: it builds the engine without wrecking the week.` });
    } else if (hasQuality && wd === quality) {
      sessions.push({ weekday: wd, dateKey, km: qualityKm, ...qualitySession(phase, buildingWeeks, qualityKm, race, pace) });
    } else {
      const km = phase === "race" ? Math.min(easyEach, 5) : easyEach;
      sessions.push({ weekday: wd, dateKey, type: "easy", title: "Easy run", km, detail: `${km} km${easyPace}.` });
    }
  });
  if (phase === "race" && raceDate && raceDate >= weekStart && raceDate < addDays(weekStart, 7)) {
    sessions.push({ weekday: new Date(`${raceDate}T12:00:00`).getDay(), dateKey: raceDate, type: "race", title: `Race: ${cfg.label}`, km: cfg.km, detail: "Start slower than you want to. Settle in for the first third, then race." });
  }
  sessions.sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
  // Skip days that are already gone in a plan made mid-week
  const visible = firstWeek ? sessions.filter((s) => s.dateKey >= todayKey) : sessions;
  weekKm = round1(visible.reduce((s, x) => s + x.km, 0));
  // Notes were written against the target; quote the week as actually laid out
  if (weekKm !== targetKm) {
    for (let i = 0; i < notes.length; i += 1) notes[i] = notes[i].replace(`${targetKm} km`, `${weekKm} km`);
  }

  if (legDays.size && visible.some((s) => s.type !== "easy")) {
    const names = [...legDays].map((d) => DAY_NAMES[d]).join("/");
    notes.push(`Long and hard runs are kept away from your leg day (${names}).`);
  }

  return { weekStart, phase, kind, weeksToRace, targetKm: weekKm, longKm, sessions: visible, notes, projectedLongKm };
}

/** Match logged runs to this week's plan: which sessions are done. */
export function weekProgress(weekPlan, runs = [], now = new Date()) {
  if (!weekPlan?.sessions?.length) return { doneKm: 0, sessions: [] };
  const end = addDays(weekPlan.weekStart, 7);
  const weekRuns = runs.filter((r) => r.dateKey >= weekPlan.weekStart && r.dateKey < end);
  const used = new Set();
  const today = localKey(new Date(now));
  const sessions = weekPlan.sessions.map((s) => {
    // Same day first, then the nearest unused run within 2 days
    let idx = weekRuns.findIndex((r, i) => !used.has(i) && r.dateKey === s.dateKey);
    if (idx < 0) {
      let best = -1;
      let bestGap = 3;
      weekRuns.forEach((r, i) => {
        if (used.has(i)) return;
        const gap = Math.abs(daysBetween(s.dateKey, r.dateKey));
        if (gap < bestGap) { best = i; bestGap = gap; }
      });
      idx = best;
    }
    if (idx >= 0) used.add(idx);
    const run = idx >= 0 ? weekRuns[idx] : null;
    const status = run ? (run.km >= s.km * 0.85 ? "done" : "short") : s.dateKey < today ? "missed" : s.dateKey === today ? "today" : "upcoming";
    return { ...s, status, actualKm: run?.km ?? null };
  });
  return { doneKm: round1(weekRuns.reduce((t, r) => t + r.km, 0)), sessions };
}

/** One-line coach feedback on the most recent run against what was planned for it. */
export function feedbackForLatestRun(weekPlan, runs = [], now = new Date()) {
  const latest = runs[0];
  if (!latest || !weekPlan) return null;
  const progress = weekProgress(weekPlan, runs, now);
  const match = progress.sessions.find((s) => s.actualKm === latest.km && (s.status === "done" || s.status === "short"));
  if (!match) return null;
  const pace = latest.paceSec ? ` at ${formatPace(latest.paceSec)}` : "";
  if (match.status === "done") {
    if (match.type === "long") return `Long run done: ${latest.km} km${pace}. That's the most important run of the week in the bank.`;
    if (match.type === "easy" && latest.paceSec) {
      const guide = paceGuide(runs.slice(1));
      if (guide && latest.paceSec < guide.easy[0] - 15) return `${latest.km} km${pace}, done. That was quicker than easy pace, so slow these right down next time and save the effort for the hard session.`;
    }
    return `${match.title} done: ${latest.km} km${pace}. ${progress.doneKm} of ${weekPlan.targetKm} km this week.`;
  }
  return `${latest.km} of ${match.km} km on your ${match.title.toLowerCase()}. No stress: one short run doesn't matter, but if the week finishes short the coach will repeat it rather than add more.`;
}

// ── Runner (storage) ─────────────────────────────────────────────────────────

const KEY = "kirox_run_coach_v1";

export async function loadRunCoach() {
  try {
    const { migrateLegacyRaw } = await import("./storeUtils");
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function saveRunCoachState(state) {
  return saveRunCoach(state);
}

async function saveRunCoach(state) {
  const { writeScopedRaw } = await import("./storeUtils");
  await writeScopedRaw(KEY, JSON.stringify(state));
  try {
    const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
    queueCoachBrainRefresh(1500, "run_plan_updated");
  } catch {}
  return state;
}

export async function loadRunInputs() {
  return loadInputs();
}

async function loadInputs() {
  const [{ loadCardioLog }, { loadWorkoutPlan }, { getInjuries }] = await Promise.all([
    import("../components/cardio/cardioStorage"),
    import("../components/workoutStore"),
    import("./injuryStore"),
  ]);
  const [cardio, plan, injuries] = await Promise.all([
    loadCardioLog().catch(() => []),
    loadWorkoutPlan().catch(() => null),
    getInjuries().catch(() => []),
  ]);
  return { runs: normaliseRuns(cardio), legDays: legDaysFromPlan(plan), injuries };
}

/** Set (or replace) the race goal and plan this week straight away. */
export async function setRunGoal({ race, raceDate = null, runsPerWeek = 3 } = {}, now = new Date()) {
  const goal = { race: RACES[race] ? race : "10k", raceDate: raceDate || null, runsPerWeek: Math.max(2, Math.min(6, Math.round(Number(runsPerWeek) || 3))), createdAt: new Date(now).toISOString() };
  const inputs = await loadInputs();
  const week = planRunWeek({ goal, history: [], ...inputs, now });
  return saveRunCoach({ goal, current: week, history: [] });
}

export async function clearRunGoal() {
  const { writeScopedRaw } = await import("./storeUtils");
  await writeScopedRaw(KEY, JSON.stringify(null));
  return null;
}

/**
 * Once a week (call when the cardio screen or dashboard opens): move last week
 * into history and plan this week. Returns { state, changed }.
 */
let running = null;
export function runWeeklyRunCoach(now = new Date()) {
  if (!running) running = runOnce(now).finally(() => { running = null; });
  return running;
}

async function runOnce(now) {
  const state = await loadRunCoach();
  if (!state?.goal) return { state: null, changed: false };
  if (state.current?.weekStart === weekStartKey(now)) return { state, changed: false };
  const history = [state.current, ...(state.history || [])].filter(Boolean).slice(0, HISTORY_LIMIT);
  const inputs = await loadInputs();
  const current = planRunWeek({ goal: state.goal, history, ...inputs, checkIn: state.checkIn || null, now });
  const next = { ...state, current, history };
  await saveRunCoach(next);
  return { state: next, changed: true };
}

/** Short summary for the AI coach's context. */
export function formatRunCoachForAI(state, runs = [], now = new Date()) {
  if (!state?.goal || !state.current) return "";
  const cfg = RACES[state.goal.race] || RACES["10k"];
  const progress = weekProgress(state.current, runs, now);
  const lines = [
    `Run goal: ${cfg.label}${state.goal.raceDate ? ` on ${state.goal.raceDate}` : ""}, ${state.goal.runsPerWeek} runs/week. This week (${state.current.phase}, ${state.current.kind}): ${state.current.targetKm} km planned, ${progress.doneKm} km done, long run ${state.current.longKm} km.`,
    ...progress.sessions.map((s) => `- ${DAY_NAMES[s.weekday]} ${s.title} ${s.km} km: ${s.status}${s.actualKm != null ? ` (${s.actualKm} km)` : ""}`),
  ];
  if (state.current.notes?.length) lines.push(`Coach notes: ${state.current.notes.join(" ")}`);
  return lines.join("\n");
}

export default {
  RACES,
  planRunWeek,
  weekProgress,
  feedbackForLatestRun,
  chooseRunDays,
  legDaysFromPlan,
  normaliseRuns,
  paceGuide,
  formatPace,
  loadRunCoach,
  setRunGoal,
  clearRunGoal,
  runWeeklyRunCoach,
  formatRunCoachForAI,
};
