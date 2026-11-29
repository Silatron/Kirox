// lib/stallDetector.js
// Finds lifts that have stopped progressing and decides the fix:
//   1st stall → change the rep range (heavier/lower reps or lighter/higher reps)
//   stalls again after that → swap to a close variation of the same lift.
// A lift counts as stalled when its best estimated 1RM over the last 3 sessions
// is no better (within 1%) than the best before them. Deload weeks are ignored.
// Pure JS — called from autoCoachPlan's weekly run.

import { loadStepFor, parseRepTarget, roundToStep } from "./loadProgression";
import { estimated1RM } from "./progressionEngine";

const MIN_SESSIONS = 5;          // 3 recent + at least 2 before them
const RECENT = 3;
const TOLERANCE = 1.01;
const MAX_FIXES_PER_WEEK = 2;

// Close variations: same muscles and movement, different enough to restart progress.
const VARIATIONS = [
  [/\bincline\b.*\bbench\b|\bincline\b.*\bpress\b/, "Barbell Bench Press"],
  [/\bdumbbell bench\b|\bdb bench\b/, "Incline Dumbbell Press"],
  [/\bbench\b/, "Incline Dumbbell Press"],
  [/\bfront squat\b/, "Back Squat"],
  [/\bleg press\b/, "Hack Squat"],
  [/\bhack squat\b/, "Leg Press"],
  [/\bsquat\b/, "Front Squat"],
  [/\b(rdl|romanian)\b/, "Hip Thrust"],
  [/\bdeadlift\b/, "Romanian Deadlift"],
  [/\b(overhead|military|ohp|shoulder) press\b/, "Seated Dumbbell Shoulder Press"],
  [/\bdumbbell shoulder press\b/, "Overhead Press"],
  [/\bbarbell row\b|\bbent.?over row\b/, "Chest-Supported Dumbbell Row"],
  [/\b(dumbbell|db|cable|seated) row\b/, "Barbell Row"],
  [/\bpull.?up\b|\bchin.?up\b/, "Lat Pulldown"],
  [/\bpulldown\b/, "Pull-Up"],
  [/\bhip thrust\b/, "Romanian Deadlift"],
  [/\b(dip|dips)\b/, "Close-Grip Bench Press"],
  [/\bclose.?grip bench\b/, "Dips"],
  [/\b(barbell|ez) curl\b/, "Incline Dumbbell Curl"],
  [/\bcurl\b/, "EZ-Bar Curl"],
  [/\bpushdown\b/, "Overhead Cable Triceps Extension"],
  [/\btriceps extension\b|\bskull/, "Cable Pushdown"],
  [/\blateral raise\b/, "Cable Lateral Raise"],
  [/\bleg extension\b/, "Bulgarian Split Squat"],
  [/\bleg curl\b/, "Romanian Deadlift"],
  [/\bcalf raise\b/, "Seated Calf Raise"],
];

function num(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : fallback;
}

export function normaliseExerciseName(value = "") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function variationFor(name = "") {
  const key = normaliseExerciseName(name).replace(/\bdb\b/g, "dumbbell");
  for (const [re, alt] of VARIATIONS) {
    if (re.test(key) && normaliseExerciseName(alt) !== key) return alt;
  }
  return null;
}

function entryDay(entry) {
  if (entry?.dateKey) return String(entry.dateKey).slice(0, 10);
  const when = entry?.finishedAt || entry?.startedAt;
  return when ? new Date(when).toISOString().slice(0, 10) : "";
}

/** Best e1RM per logged session for an exercise, oldest first: [{ day, e1rm }]. */
export function exerciseSessionBests(log = [], exerciseName = "", { skipWeeks = new Set(), weekOf = null, since = "" } = {}) {
  const wanted = normaliseExerciseName(exerciseName);
  const out = [];
  (Array.isArray(log) ? log : []).forEach((entry) => {
    const day = entryDay(entry);
    if (!day || (since && day <= since)) return;
    if (weekOf && skipWeeks.has(weekOf(`${day}T12:00:00`))) return;
    if (entry?.readinessAdjust?.level && entry.readinessAdjust.level !== "injury" && !entry.readinessAdjust.restored) return; // lightened on purpose
    (entry?.session?.exercises || []).forEach((ex) => {
      if (normaliseExerciseName(ex?.name) !== wanted) return;
      const edited = entry?.sessionEdits?.[ex.id]?.sets;
      const sets = Array.isArray(edited) && edited.length ? edited : Array.isArray(ex?.sets) ? ex.sets : [];
      const doneMap = entry?.done?.[ex.id] || {};
      const hasMap = Object.keys(doneMap).length > 0;
      let best = 0;
      sets.forEach((s, i) => {
        if (hasMap && !doneMap[i]) return;
        const w = num(s?.completedWeight ?? s?.weight, 0);
        const r = num(s?.completedReps ?? s?.reps, 0);
        if (w > 0 && r > 0) best = Math.max(best, estimated1RM(w, Math.min(r, 20)));
      });
      if (best > 0) out.push({ day, e1rm: best });
    });
  });
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/** { stalled, recentBest, previousBest, sessions } */
export function detectStall(bests = []) {
  if (bests.length < MIN_SESSIONS) return { stalled: false, sessions: bests.length };
  const recent = bests.slice(-RECENT);
  const before = bests.slice(0, -RECENT).slice(-RECENT);
  const recentBest = Math.max(...recent.map((b) => b.e1rm));
  const previousBest = Math.max(...before.map((b) => b.e1rm));
  return { stalled: recentBest <= previousBest * TOLERANCE, recentBest, previousBest, sessions: bests.length };
}

/** New rep range when a lift stalls: rotate heavy ↔ moderate ↔ light. */
export function nextRepRange(reps = "") {
  const { max } = parseRepTarget(reps);
  if (max >= 10) return { reps: "6-8", loadRatio: 1.075 };
  if (max > 0 && max <= 6) return { reps: "8-10", loadRatio: 0.9 };
  return { reps: "10-12", loadRatio: 0.9 };
}

function isWorkingExercise(ex) {
  return !/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase());
}

/**
 * Find stalled lifts in the plan and fix them (pure: mutates the cloned sessions passed in).
 * Returns the list of change messages.
 */
export function applyStallFixes(sessions, log, { now = new Date(), weekOf, skipWeeks = new Set() } = {}) {
  const changes = [];
  const iso = now.toISOString();
  const seen = new Set();
  for (const s of sessions) {
    for (const ex of s.exercises || []) {
      if (changes.length >= MAX_FIXES_PER_WEEK) return changes;
      if (!isWorkingExercise(ex) || !ex?.name) continue;
      const key = normaliseExerciseName(ex.name);
      if (seen.has(key)) continue; // same lift on two days → one fix
      seen.add(key);
      const since = ex.stallFix?.at ? String(ex.stallFix.at).slice(0, 10) : "";
      const bests = exerciseSessionBests(log, ex.name, { skipWeeks, weekOf, since });
      const stall = detectStall(bests);
      if (!stall.stalled) continue;

      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      const currentReps = sets[0]?.reps || "";
      let alt = variationFor(ex.name);
      // Don't swap into a lift that's already in this session (it would be merged away)
      if (alt && (s.exercises || []).some((o) => normaliseExerciseName(o?.name) === normaliseExerciseName(alt))) alt = null;
      if (ex.stallFix?.stage === 1 && !alt) continue; // rep range already changed, nothing to swap to — leave it
      if (ex.stallFix?.stage === 1 && alt) {
        const from = ex.name;
        const originalReps = ex.stallFix.fromReps || currentReps;
        ex.name = alt;
        ex.libraryId = "";
        // Old lift's guide, cues and media don't apply — the library refills them
        ["guideTitle", "guideUrl", "thumbnailUrl", "instructions", "substitution", "progression", "regression", "coachingFocus"].forEach((k) => { delete ex[k]; });
        ["tips", "equipment", "tags"].forEach((k) => { delete ex[k]; });
        ex.sets = sets.map((set) => ({ ...set, reps: originalReps || set.reps, weight: "" }));
        ex.stallFix = { stage: 2, at: iso, fromName: from };
        changes.push(`${from} has stalled again (estimated max stuck at ~${Math.round(stall.recentBest)} kg for 3 sessions) — swapped to ${alt} on ${s.label || "its day"} to restart progress. Start light and build up.`);
        continue;
      }
      const { reps, loadRatio } = nextRepRange(currentReps);
      ex.sets = sets.map((set) => {
        const w = num(set?.weight, 0);
        const step = loadStepFor(ex.name, w);
        return { ...set, reps, weight: w > 0 ? String(roundToStep(w * loadRatio, step)) : set.weight };
      });
      ex.stallFix = { stage: 1, at: iso, fromReps: currentReps };
      changes.push(`${ex.name} hasn't progressed in 3 sessions (estimated max stuck at ~${Math.round(stall.recentBest)} kg) — switched from ${currentReps || "its rep range"} to ${reps} reps${loadRatio > 1 ? " with a heavier load" : " with a lighter load"} to get it moving.`);
    }
  }
  return changes;
}

export default { variationFor, exerciseSessionBests, detectStall, nextRepRange, applyStallFixes, normaliseExerciseName };
