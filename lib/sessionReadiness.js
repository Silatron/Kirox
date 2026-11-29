// lib/sessionReadiness.js
// Kirox lightens today's session on its own when recovery is clearly poor:
// very short or bad sleep last night, several hard days in a row, or a
// near-max last session. Pure JS — workoutStore applies it when a session starts,
// and the person can switch back to the full plan before their first set.

import { computeSessionRPE } from "./adaptiveCoach";
import { loadStepFor, roundToStep } from "./loadProgression";

const LEVELS = {
  light: { setDrop: 1, minSets: 2, loadRatio: 0.95, rpeCap: 7, label: "Lighter session" },
  recovery: { setRatio: 0.6, minSets: 1, loadRatio: 0.9, rpeCap: 6, label: "Recovery session" },
};

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : fallback;
}

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function entryDayKey(entry) {
  if (entry?.dateKey) return String(entry.dateKey).slice(0, 10);
  const when = entry?.finishedAt || entry?.startedAt;
  return when ? localKey(new Date(when)) : null;
}

function isWorkingExercise(ex) {
  return !/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase());
}

/**
 * Decide whether to lighten today's session.
 * Returns { level: "none" | "light" | "recovery", points, reasons: [] }.
 */
export function decideSessionAdjustment({ sleepLog = [], workoutLog = [], deloadActive = false, weekLighter = false, now = new Date() } = {}) {
  const none = (reasons = []) => ({ level: "none", points: 0, reasons });
  if (deloadActive) return none(["Deload week — already lighter."]);

  const today = localKey(now);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  const yesterday = localKey(y);
  let points = 0;
  const reasons = [];

  // Last night's sleep (older entries were saved under the UTC date, so accept yesterday too)
  const sleep = (Array.isArray(sleepLog) ? sleepLog : []).find((e) => e?.date === today || e?.date === yesterday);
  if (sleep) {
    const hours = n(sleep.hours, 0);
    const quality = n(sleep.quality, 3);
    if (hours > 0 && hours < 5) { points += 2; reasons.push(`only ${hours}h sleep last night`); }
    else if (hours > 0 && hours < 6) { points += 1; reasons.push(`${hours}h sleep last night`); }
    if (quality <= 2 && hours < 7) { points += 1; reasons.push("poor sleep quality"); }
  }

  // Training days in a row before today
  const trainedDays = new Set((Array.isArray(workoutLog) ? workoutLog : []).map(entryDayKey).filter(Boolean));
  let streak = 0;
  for (let i = 1; i <= 7; i += 1) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    if (!trainedDays.has(localKey(d))) break;
    streak += 1;
  }
  if (streak >= 3) { points += 1; reasons.push(`${streak + 1}th training day in a row`); }

  // A near-max session in the last 2 days
  const recent = (Array.isArray(workoutLog) ? workoutLog : [])
    .filter((e) => {
      const k = entryDayKey(e);
      return k && k !== today && (k === yesterday || (now - new Date(`${k}T12:00:00`)) / 86400000 <= 2.5);
    });
  const hardest = recent.map(computeSessionRPE).filter((x) => x != null).sort((a, b) => b - a)[0];
  if (hardest != null && hardest >= 9.3) { points += 1; reasons.push(`last session averaged RPE ${hardest}`); }

  let level = points >= 3 ? "recovery" : points >= 2 ? "light" : "none";
  // The week is already lighter (weekly check-in), so don't cut twice: one level less
  if (weekLighter && level !== "none") level = level === "recovery" ? "light" : "none";
  return { level, points, reasons };
}

/**
 * Apply a decision to a session (pure). Returns { session, changes: [] }.
 * Sets come off the end, loads drop by the level's ratio (at least one load step),
 * and target RPE is capped.
 */
export function applySessionAdjustment(session, decision) {
  const cfg = LEVELS[decision?.level];
  if (!cfg || !session) return { session, changes: [] };
  let setsRemoved = 0;
  let loadsCut = 0;
  const exercises = (session.exercises || []).map((ex) => {
    if (!isWorkingExercise(ex)) return ex;
    const sets = Array.isArray(ex.sets) ? ex.sets : [];
    let keep = sets.length;
    if (cfg.setDrop) keep = sets.length > cfg.minSets ? sets.length - cfg.setDrop : sets.length;
    if (cfg.setRatio) keep = Math.max(cfg.minSets, Math.round(sets.length * cfg.setRatio));
    keep = Math.min(keep, sets.length);
    setsRemoved += sets.length - keep;
    const nextSets = sets.slice(0, keep).map((set) => {
      const out = { ...set };
      const w = n(set?.weight, 0);
      if (w > 0) {
        const step = loadStepFor(ex.name, w);
        const lighter = Math.max(0, Math.min(w - step, roundToStep(w * cfg.loadRatio, step)));
        out.weight = String(lighter);
        loadsCut += 1;
      }
      const rpe = n(set?.targetRpe, 0);
      out.targetRpe = String(rpe > 0 ? Math.min(rpe, cfg.rpeCap) : cfg.rpeCap);
      return out;
    });
    return { ...ex, sets: nextSets };
  });
  const pct = Math.round((1 - cfg.loadRatio) * 100);
  const changes = [];
  if (setsRemoved) changes.push(`${setsRemoved} fewer set${setsRemoved === 1 ? "" : "s"}`);
  if (loadsCut) changes.push(`about ${pct}% lighter`);
  changes.push(`stop around RPE ${cfg.rpeCap}`);
  return { session: { ...session, exercises }, changes };
}

/** One line for the banner: "Lighter session: only 4.5h sleep last night — 4 fewer sets, about 5% lighter, stop around RPE 7." */
export function describeAdjustment(decision, changes = []) {
  const cfg = LEVELS[decision?.level];
  if (!cfg) return "";
  const why = decision.reasons.length ? decision.reasons.join(", ") : "recovery looks low";
  return `${cfg.label}: ${why.charAt(0).toUpperCase()}${why.slice(1)} — ${changes.join(", ")}.`;
}

export default { decideSessionAdjustment, applySessionAdjustment, describeAdjustment };
