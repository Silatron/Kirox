// lib/autoCoachPlan.js
// Kirox as the coach: once a week it changes the plan on its own.
//   • Week 4 of each training block → deload: ~40% fewer sets, ~10% lighter.
//   • The week after → the pre-deload plan comes back.
//   • Other weeks → muscles planned below their growth minimum get +1 set,
//     muscles planned above their recovery max lose 1 set.
//   • Lifts stalled for 3 sessions → new rep range; stalled again → a variation.
// Every change is recorded with a one-tap undo. Pure decision logic is in
// planWeeklyAdjustments(); runWeeklyAutoCoach() loads, applies and saves.

import { loadStepFor, roundToStep } from "./loadProgression";
import { LANDMARKS, MUSCLES, muscleForExerciseName, muscleForGroup, secondaryMuscles } from "./muscleVolume";
import { applyStallFixes } from "./stallDetector";

const BLOCK_WEEKS = 4;
const DELOAD_SET_RATIO = 0.6;
const DELOAD_LOAD_RATIO = 0.9;
const MIN_SETS = 2;
const MAX_SETS_PER_EXERCISE = 6;
const HISTORY_LIMIT = 12;
const LEG_MUSCLES = new Set(["Quads", "Hamstrings", "Glutes", "Calves"]);
// Running this much a week means legs are already working hard
const RUN_KM_HOLD_LEGS = 30;
const RUN_KM_TRIM_LEGS = 40;

function clone(x) {
  return JSON.parse(JSON.stringify(x ?? null));
}

function num(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : fallback;
}

export function weekStartKey(date = new Date()) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function entryWeekKey(entry) {
  const when = entry?.dateKey ? `${entry.dateKey}T12:00:00` : entry?.finishedAt || entry?.startedAt;
  return when ? weekStartKey(when) : null;
}

/** Weeks before this one with at least one logged session. */
function trainedWeeksBefore(log, thisWeek) {
  const weeks = new Set();
  (Array.isArray(log) ? log : []).forEach((e) => {
    const wk = entryWeekKey(e);
    if (wk && wk < thisWeek) weeks.add(wk);
  });
  return weeks;
}

function isWorkingExercise(ex) {
  const phase = String(ex?.phase || "main").toLowerCase();
  return !/warm|mobility|cool|activation/.test(phase);
}

function primaryMuscleOf(ex) {
  return muscleForGroup(ex?.group) || muscleForExerciseName(ex?.name);
}

/** Planned weekly hard sets per muscle (each session done once a week). */
export function plannedWeeklySets(plan) {
  const out = {};
  MUSCLES.forEach((m) => { out[m] = 0; });
  (plan?.sessions || []).forEach((s) => (s?.exercises || []).forEach((ex) => {
    if (!isWorkingExercise(ex)) return;
    const sets = Array.isArray(ex?.sets) ? ex.sets.length : 0;
    const primary = primaryMuscleOf(ex);
    if (!primary || !sets) return;
    out[primary] += sets;
    secondaryMuscles(ex?.name, primary).forEach((m) => { out[m] += sets * 0.5; });
  }));
  MUSCLES.forEach((m) => { out[m] = Math.round(out[m] * 10) / 10; });
  return out;
}

function deloadSessions(sessions) {
  return sessions.map((s) => ({
    ...s,
    exercises: (s.exercises || []).map((ex) => {
      if (!isWorkingExercise(ex)) return ex;
      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      const keep = Math.max(1, Math.round(sets.length * DELOAD_SET_RATIO));
      return {
        ...ex,
        sets: sets.slice(0, keep).map((set) => {
          const w = num(set?.weight, 0);
          if (w <= 0) return set;
          const step = loadStepFor(ex.name, w);
          const lighter = Math.min(w - step, roundToStep(w * DELOAD_LOAD_RATIO, step));
          return { ...set, weight: String(Math.max(0, lighter)) };
        }),
      };
    }),
  }));
}

/** Where to add a set for a muscle: its working exercise with the fewest sets (below the cap). */
function pickExerciseToGrow(sessions, muscle) {
  let best = null;
  sessions.forEach((s, si) => (s.exercises || []).forEach((ex, ei) => {
    if (!isWorkingExercise(ex) || primaryMuscleOf(ex) !== muscle) return;
    const n = (ex.sets || []).length;
    if (n >= MAX_SETS_PER_EXERCISE) return;
    if (!best || n < best.n) best = { si, ei, n };
  }));
  return best;
}

/** Where to remove a set: its working exercise with the most sets (keeping at least MIN_SETS). */
function pickExerciseToTrim(sessions, muscle) {
  let best = null;
  sessions.forEach((s, si) => (s.exercises || []).forEach((ex, ei) => {
    if (!isWorkingExercise(ex) || primaryMuscleOf(ex) !== muscle) return;
    const n = (ex.sets || []).length;
    if (n <= MIN_SETS) return;
    if (!best || n > best.n) best = { si, ei, n };
  }));
  return best;
}

/**
 * Decide this week's changes. Pure: returns { kind, sessions, changes, deload }.
 * kind: "none" | "deload" | "end_deload" | "volume"
 */
export function planWeeklyAdjustments(plan, log = [], now = new Date(), { runLoad = null } = {}) {
  const thisWeek = weekStartKey(now);
  const auto = plan?.autoCoach || {};
  const sessions = clone(plan?.sessions || []);
  const none = { kind: "none", sessions, changes: [], deload: auto.deload || null };
  if (!sessions.length) return none;

  // Deload finished → bring back the plan from before it
  if (auto.deload && auto.deload.weekStart < thisWeek && Array.isArray(auto.deload.prevSessions)) {
    return {
      kind: "end_deload",
      sessions: clone(auto.deload.prevSessions),
      changes: ["Deload week over — back to your full plan. Expect to feel strong this week."],
      deload: null,
    };
  }
  if (auto.deload) return none; // deload in progress

  // A check-in made last week lighter → put back the sets it took off (keeping any new weights)
  if (auto.checkInLighter && auto.checkInLighter.weekStart < thisWeek) {
    const restored = [];
    (auto.checkInLighter.restore || []).forEach((r) => {
      const s = sessions.find((x) => (r.sessionId && x.id === r.sessionId) || x.label === r.sessionLabel);
      const ex = s?.exercises?.find((e) => e.name === r.exerciseName);
      if (!ex || !Array.isArray(ex.sets) || !ex.sets.length) return;
      const last = ex.sets[ex.sets.length - 1];
      ex.sets = [...ex.sets, { ...last, completedReps: undefined, completedWeight: undefined }];
      restored.push(`${ex.name} (${s.label})`);
    });
    return {
      kind: "end_lighter",
      sessions,
      changes: [restored.length
        ? `Lighter week done, so the sets come back: ${restored.join(", ")}.`
        : "Lighter week done. Back to your full plan."],
      deload: null,
      clearCheckInLighter: true,
    };
  }

  const past = trainedWeeksBefore(log, thisWeek);
  const weekInBlock = (past.size % BLOCK_WEEKS) + 1;

  if (weekInBlock === BLOCK_WEEKS && past.size >= BLOCK_WEEKS - 1) {
    return {
      kind: "deload",
      sessions: deloadSessions(sessions),
      changes: [
        `Deload week (week ${BLOCK_WEEKS} of your block): about ${Math.round((1 - DELOAD_SET_RATIO) * 100)}% fewer sets and ${Math.round((1 - DELOAD_LOAD_RATIO) * 100)}% lighter. Recover now, come back stronger next week.`,
      ],
      deload: { weekStart: thisWeek, prevSessions: clone(sessions) },
    };
  }

  // Only adjust volume once the person is actually training the plan
  if (past.size < 1) return none;

  const planned = plannedWeeklySets({ sessions });
  const changes = [];
  const runKm = Number(runLoad?.weeklyKm) || 0;
  const runHeavy = runKm >= RUN_KM_HOLD_LEGS || ["peak", "taper", "race"].includes(runLoad?.phase);
  const trimmedLegs = [];
  MUSCLES.forEach((m) => {
    const lm = LANDMARKS[m];
    const sets = planned[m];
    const trainsDirectly = sessions.some((s) => (s.exercises || []).some((ex) => isWorkingExercise(ex) && primaryMuscleOf(ex) === m));
    if (!trainsDirectly) return;
    // Hybrid training: big running weeks → keep leg lifting near its minimum, don't add to it
    if (LEG_MUSCLES.has(m) && runHeavy) {
      if ((runKm >= RUN_KM_TRIM_LEGS || runLoad?.phase === "taper" || runLoad?.phase === "race") && sets > lm.mev) {
        const spot = pickExerciseToTrim(sessions, m);
        if (spot) {
          const ex = sessions[spot.si].exercises[spot.ei];
          ex.sets = ex.sets.slice(0, -1);
          trimmedLegs.push(`${ex.name} on ${sessions[spot.si].label}`);
        }
      }
      return;
    }
    // The weekly check-in said last week was too much: don't add anything this week
    if (sets < lm.mev && auto.checkInHold === thisWeek) return;
    if (sets < lm.mev) {
      const spot = pickExerciseToGrow(sessions, m);
      if (!spot) return;
      const ex = sessions[spot.si].exercises[spot.ei];
      const last = ex.sets[ex.sets.length - 1] || {};
      ex.sets = [...ex.sets, { ...last, completedReps: undefined, completedWeight: undefined }];
      changes.push(`${m}: ${sets} → ${sets + 1} weekly sets (minimum for growth is ${lm.mev}) — added a set of ${ex.name} on ${sessions[spot.si].label}.`);
    } else if (sets > lm.mrv) {
      const spot = pickExerciseToTrim(sessions, m);
      if (!spot) return;
      const ex = sessions[spot.si].exercises[spot.ei];
      ex.sets = ex.sets.slice(0, -1);
      changes.push(`${m}: ${sets} → ${sets - 1} weekly sets (more than most people recover from) — removed a set of ${ex.name} on ${sessions[spot.si].label}.`);
    }
  });

  if (trimmedLegs.length) {
    changes.push(`Running is up to ${runKm} km a week${runLoad?.phase && runLoad.phase !== "base" ? ` (${runLoad.phase} phase)` : ""}, so leg lifting comes down to protect your runs: one set less of ${trimmedLegs.join(", ")}.`);
  }

  // Lifts that haven't progressed in 3 sessions: new rep range, then a variation
  const deloadWeeks = new Set((auto.history || []).filter((h) => h.kind === "deload" && !h.undone).map((h) => h.weekStart));
  changes.push(...applyStallFixes(sessions, log, { now, weekOf: weekStartKey, skipWeeks: deloadWeeks }));

  if (!changes.length) return none;
  return { kind: "volume", sessions, changes, deload: null };
}

/** Apply the decision to a plan object (pure). */
export function applyWeeklyAdjustments(plan, decision, now = new Date()) {
  const thisWeek = weekStartKey(now);
  const auto = plan?.autoCoach || {};
  const entry = decision.changes.length
    ? { weekStart: thisWeek, kind: decision.kind, changes: decision.changes, at: new Date(now).toISOString() }
    : null;
  return {
    ...plan,
    sessions: decision.sessions,
    autoCoach: {
      ...auto,
      lastRunWeek: thisWeek,
      deload: decision.deload,
      checkInLighter: decision.clearCheckInLighter ? null : auto.checkInLighter || null,
      // Undo puts back the sessions from before this change (and any deload state)
      lastChange: entry ? { ...entry, prevSessions: clone(plan.sessions), prevDeload: auto.deload || null } : auto.lastChange || null,
      history: entry ? [entry, ...(auto.history || [])].slice(0, HISTORY_LIMIT) : auto.history || [],
    },
  };
}

/** Undo the most recent automatic change (pure). */
export function undoLastAdjustment(plan) {
  const last = plan?.autoCoach?.lastChange;
  if (!last?.prevSessions) return plan;
  return {
    ...plan,
    sessions: clone(last.prevSessions),
    autoCoach: {
      ...plan.autoCoach,
      deload: last.prevDeload || null,
      lastChange: null,
      history: (plan.autoCoach.history || []).map((h) =>
        h.at === last.at ? { ...h, undone: true } : h
      ),
    },
  };
}

/** Week 1–4 of the current training block (4 while a deload runs). */
export function blockWeek(plan, log = [], now = new Date()) {
  if (isDeloadActive(plan, now)) return BLOCK_WEEKS;
  return (trainedWeeksBefore(log, weekStartKey(now)).size % BLOCK_WEEKS) + 1;
}

/** Is a deload running this week? Progression should hold while it is. */
export function isDeloadActive(plan, now = new Date()) {
  return !!plan?.autoCoach?.deload && plan.autoCoach.deload.weekStart === weekStartKey(now);
}

// ── Runner (storage) ─────────────────────────────────────────────────────────

/**
 * Run at most once per week (call on app/dashboard open). Saves the changed plan.
 * Returns { ran, kind, changes } — changes is what to show the user.
 */
let runningAutoCoach = null;

export function runWeeklyAutoCoach(now = new Date()) {
  // Home and Training tabs can both call this at once — share one run so changes apply once
  if (!runningAutoCoach) {
    runningAutoCoach = runWeeklyAutoCoachOnce(now).finally(() => { runningAutoCoach = null; });
  }
  return runningAutoCoach;
}

async function runWeeklyAutoCoachOnce(now = new Date()) {
  const { loadWorkoutPlan, loadWorkoutLog, saveWorkoutPlan } = await import("../components/workoutStore");
  const plan = await loadWorkoutPlan();
  if (!plan?.sessions?.length) return { ran: false, kind: "none", changes: [] };
  if (plan?.autoCoach?.enabled === false) return { ran: false, kind: "disabled", changes: [] };
  if (plan?.autoCoach?.lastRunWeek === weekStartKey(now)) return { ran: false, kind: "already", changes: [] };

  const log = await loadWorkoutLog();
  let runLoad = null;
  try {
    const { loadRunCoach, runWeeklyRunCoach } = await import("./runCoach");
    const run = (await runWeeklyRunCoach(now).catch(() => null))?.state || (await loadRunCoach());
    if (run?.current) runLoad = { weeklyKm: run.current.targetKm, phase: run.current.phase };
  } catch {}
  const decision = planWeeklyAdjustments(plan, log, now, { runLoad });
  const next = applyWeeklyAdjustments(plan, decision, now);
  await saveWorkoutPlan(next);
  if (decision.changes.length) {
    try {
      const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
      queueCoachBrainRefresh(1500, "plan_auto_adjusted");
    } catch {}
  }
  return { ran: true, kind: decision.kind, changes: decision.changes };
}

export async function undoWeeklyAutoCoach() {
  const { loadWorkoutPlan, saveWorkoutPlan } = await import("../components/workoutStore");
  const plan = await loadWorkoutPlan();
  if (!plan?.autoCoach?.lastChange) return null;
  return saveWorkoutPlan(undoLastAdjustment(plan));
}

/** Hide this week's "plan changed" note once the person has seen it. */
export async function markAutoCoachSeen(at) {
  const { loadWorkoutPlan, saveWorkoutPlan } = await import("../components/workoutStore");
  const plan = await loadWorkoutPlan();
  if (!plan) return null;
  return saveWorkoutPlan({ ...plan, autoCoach: { ...(plan.autoCoach || {}), seenAt: at } });
}

/** This week's automatic change to show, or null. */
export function currentAutoCoachNote(plan, now = new Date()) {
  const latest = plan?.autoCoach?.history?.[0];
  if (!latest || latest.undone || latest.weekStart !== weekStartKey(now)) return null;
  if (plan.autoCoach.seenAt === latest.at) return null;
  return { ...latest, canUndo: plan.autoCoach.lastChange?.at === latest.at };
}

export default {
  weekStartKey,
  currentAutoCoachNote,
  markAutoCoachSeen,
  plannedWeeklySets,
  planWeeklyAdjustments,
  applyWeeklyAdjustments,
  undoLastAdjustment,
  isDeloadActive,
  runWeeklyAutoCoach,
  undoWeeklyAutoCoach,
};
