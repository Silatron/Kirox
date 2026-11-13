// lib/progressionEngine.js
// Drop-in compatibility module for ActiveWorkoutScreen and workout review UI.
// Built to be forgiving with different input shapes from logged sets / history.

import { decideNextLoad } from "./loadProgression";

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function parseWeight(value) {
  return Math.max(0, n(value, 0));
}

export function parseRepsRange(value) {
  const text = cleanText(value);
  if (!text) return { min: 0, max: 0, avg: 0, raw: "" };

  // "8-12", "8–12" (AI plans often use an en dash), "8 to 12"
  const match = text.match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)/i);
  if (match) {
    const min = n(match[1], 0);
    const max = n(match[2], min);
    return {
      min,
      max,
      avg: Number(((min + max) / 2).toFixed(2)),
      raw: text,
    };
  }

  const single = n(text, 0);
  return {
    min: single,
    max: single,
    avg: single,
    raw: text,
  };
}

export function parseTopReps(value) {
  return parseRepsRange(value).max;
}

export function estimated1RM(weight, reps) {
  const w = parseWeight(weight);
  const r = Math.max(1, n(reps, 1));
  if (!w) return 0;

  // Epley, capped so garbage input does not explode. A single rep is the 1RM itself.
  const safeReps = clamp(r, 1, 20);
  if (safeReps <= 1) return Number(w.toFixed(2));
  return Number((w * (1 + safeReps / 30)).toFixed(2));
}

export function normalizeCompletedSet(input = {}) {
  const reps = parseRepsRange(input?.reps || input?.targetReps || input?.repRange);
  const completedReps = Math.max(
    0,
    n(
      input?.completedReps,
      input?.actualReps !== undefined ? input.actualReps : reps.max
    )
  );

  const weight = parseWeight(
    input?.completedWeight !== undefined ? input.completedWeight : input?.weight
  );

  const done =
    input?.done !== undefined
      ? !!input.done
      : input?.completed !== undefined
      ? !!input.completed
      : true;

  return {
    reps: reps.raw || cleanText(input?.reps || input?.targetReps || "0"),
    repsMin: reps.min,
    repsMax: reps.max,
    repsAvg: reps.avg,
    completedReps,
    weight,
    done,
    rest: n(input?.rest, 0),
    tut: cleanText(input?.tut),
  };
}

export function normaliseCompletedSet(input = {}) {
  return normalizeCompletedSet(input);
}

export function setVolume(setLike = {}) {
  const set = normalizeCompletedSet(setLike);
  return Number((set.weight * set.completedReps).toFixed(2));
}

export function setScore(setLike = {}) {
  const set = normalizeCompletedSet(setLike);
  if (!set.done) return 0;

  const e1rm = estimated1RM(set.weight, set.completedReps);
  const volume = setVolume(set);
  return Number((e1rm * 0.65 + volume * 0.35).toFixed(2));
}

export function compareSetToPrevious(currentInput = {}, previousInput = {}) {
  const current = normalizeCompletedSet(currentInput);
  const previous = normalizeCompletedSet(previousInput);

  const currentWeight = current.weight;
  const previousWeight = previous.weight;

  const currentReps = current.completedReps || current.repsMax || 0;
  const previousReps = previous.completedReps || previous.repsMax || 0;

  const currentVolume = setVolume(current);
  const previousVolume = setVolume(previous);

  const current1RM = estimated1RM(currentWeight, currentReps);
  const previous1RM = estimated1RM(previousWeight, previousReps);

  const weightDelta = Number((currentWeight - previousWeight).toFixed(2));
  const repsDelta = currentReps - previousReps;
  const volumeDelta = Number((currentVolume - previousVolume).toFixed(2));
  const oneRmDelta = Number((current1RM - previous1RM).toFixed(2));

  // Judge by estimated strength first (heavier-but-far-fewer-reps is not progress),
  // then fall back to reps/volume at the same load.
  let status = "same";
  const e1rmTolerance = Math.max(0.5, previous1RM * 0.01);
  if (current1RM > 0 && previous1RM > 0 && Math.abs(oneRmDelta) > e1rmTolerance) {
    status = oneRmDelta > 0 ? "up" : "down";
  } else if (weightDelta === 0 && repsDelta !== 0) {
    status = repsDelta > 0 ? "up" : "down";
  } else if (Math.abs(volumeDelta) > Math.max(1, previousVolume * 0.02)) {
    status = volumeDelta > 0 ? "up" : "down";
  }

  return {
    status,
    current,
    previous,
    currentWeight,
    previousWeight,
    currentReps,
    previousReps,
    currentVolume,
    previousVolume,
    current1RM,
    previous1RM,
    weightDelta,
    repsDelta,
    volumeDelta,
    oneRmDelta,
  };
}

export function compareToPrevious(currentInput = {}, previousInput = {}) {
  return compareSetToPrevious(currentInput, previousInput);
}

export function buildProgressSnapshot({
  current = {},
  previous = {},
  exerciseName = "",
} = {}) {
  const cmp = compareSetToPrevious(current, previous);

  let level = "flat";
  if (cmp.status === "up") {
    if (cmp.weightDelta >= 2.5 || cmp.repsDelta >= 2 || cmp.oneRmDelta >= 2) {
      level = "strong_up";
    } else {
      level = "up";
    }
  } else if (cmp.status === "down") {
    if (cmp.weightDelta <= -2.5 || cmp.repsDelta <= -2 || cmp.oneRmDelta <= -2) {
      level = "strong_down";
    } else {
      level = "down";
    }
  }

  return {
    exerciseName: cleanText(exerciseName),
    level,
    status: cmp.status,
    ...cmp,
  };
}

export function buildProgressionSnapshot(args = {}) {
  return buildProgressSnapshot(args);
}

export function buildSnapshot(args = {}) {
  return buildProgressSnapshot(args);
}

export function progressionBadge(snapshotInput = {}) {
  const snapshot =
    snapshotInput?.level || snapshotInput?.status
      ? snapshotInput
      : buildProgressSnapshot(snapshotInput);

  const level = cleanText(snapshot.level || snapshot.status || "flat").toLowerCase();

  if (level === "strong_up") {
    return {
      label: "Flying",
      shortLabel: "Up",
      tone: "positive",
      color: "#22C55E",
      bg: "rgba(34,197,94,0.16)",
      border: "rgba(34,197,94,0.28)",
      text: "Performance is clearly ahead of the last comparable set.",
    };
  }

  if (level === "up") {
    return {
      label: "Progressing",
      shortLabel: "Up",
      tone: "positive",
      color: "#4ADE80",
      bg: "rgba(74,222,128,0.14)",
      border: "rgba(74,222,128,0.26)",
      text: "A clean step forward from the previous result.",
    };
  }

  if (level === "strong_down") {
    return {
      label: "Off day",
      shortLabel: "Down",
      tone: "negative",
      color: "#F97316",
      bg: "rgba(249,115,22,0.14)",
      border: "rgba(249,115,22,0.26)",
      text: "This set is meaningfully below the last comparable performance.",
    };
  }

  if (level === "down") {
    return {
      label: "Below last",
      shortLabel: "Down",
      tone: "warning",
      color: "#F59E0B",
      bg: "rgba(245,158,11,0.14)",
      border: "rgba(245,158,11,0.24)",
      text: "Slight dip versus the previous comparable set.",
    };
  }

  return {
    label: "Holding",
    shortLabel: "Flat",
    tone: "neutral",
    color: "#94A3B8",
    bg: "rgba(148,163,184,0.12)",
    border: "rgba(148,163,184,0.22)",
    text: "This set is roughly in line with the previous performance.",
  };
}

export function progressionBadgeText(snapshotInput = {}) {
  return progressionBadge(snapshotInput).label;
}

/**
 * Next-session advice from an exercise history snapshot ({ lastSession: { sets, done, exerciseName } }),
 * e.g. "Last time: 60 kg × 10, 10, 9. Stay at 60 kg and add reps until every set reaches 12."
 */
function suggestFromLastSession(lastSession) {
  const doneMap = lastSession?.done || {};
  const hasDoneMap = Object.keys(doneMap).length > 0;
  const sets = (Array.isArray(lastSession?.sets) ? lastSession.sets : [])
    .filter((_, i) => !hasDoneMap || doneMap[i])
    .map((s) => ({
      weight: s?.completedWeight ?? s?.weight,
      reps: s?.completedReps ?? s?.reps,
      rpe: s?.rpe,
      target: s?.plannedReps || s?.targetReps || s?.reps,
    }));
  const target = sets.find((s) => /\d\s*(?:-|–|—|to)\s*\d/.test(String(s.target || "")))?.target || sets[0]?.target || "";
  const decision = decideNextLoad({ sets, target, exerciseName: lastSession?.exerciseName });
  if (decision.action === "none") return null;
  const working = sets
    .map((s) => ({ w: parseWeight(s.weight), r: n(String(s.reps).match(/^\s*\d+\s*$/) ? s.reps : NaN, 0) }))
    .filter((s) => s.w > 0 && s.r > 0);
  const topW = Math.max(...working.map((s) => s.w));
  const reps = working.filter((s) => s.w === topW).map((s) => s.r).join(", ");
  return `Last time: ${topW} kg × ${reps}. ${decision.reason}`;
}

export function suggestFromSnapshot(snapshotInput = {}, goal = "") {
  if (snapshotInput?.lastSession && Array.isArray(snapshotInput.lastSession.sets)) {
    const fromHistory = suggestFromLastSession(snapshotInput.lastSession);
    if (fromHistory) return fromHistory;
  }

  const snapshot =
    snapshotInput?.level || snapshotInput?.status
      ? snapshotInput
      : buildProgressSnapshot(snapshotInput);

  // Concrete next-session load when we know the exercise and the set
  const cur = normalizeCompletedSet(snapshot.current || {});
  if (snapshot.exerciseName && cur.weight > 0 && cur.completedReps > 0 && cur.repsMax > 0) {
    const decision = decideNextLoad({
      exerciseName: snapshot.exerciseName,
      target: { min: cur.repsMin, max: cur.repsMax },
      sets: [{ weight: cur.weight, reps: cur.completedReps, rpe: snapshot.current?.rpe }],
    });
    if (decision.action !== "none") return decision.reason;
  }

  const current = normalizeCompletedSet(snapshot.current || {});
  const previous = normalizeCompletedSet(snapshot.previous || {});
  const g = String(goal || "").toLowerCase();
  const strengthBias = /strength|power|1rm/.test(g);
  const enduranceBias = /endurance|condition|cardio/.test(g);
  const bump = strengthBias ? "2.5–5kg" : enduranceBias ? "a small load or +2 reps" : "1.25–2.5kg";

  if (snapshot.level === "strong_up" || snapshot.level === "up") {
    if (current.repsMax && current.completedReps >= current.repsMax) {
      return `Top end hit. Add ${bump} next time if form stayed clean.`;
    }
    return strengthBias
      ? "Hold the load and nail bar speed / depth before jumping weight."
      : "Keep the load steady and try to beat reps or quality next set.";
  }

  if (snapshot.level === "strong_down") {
    if (current.weight > previous.weight) {
      return "You pushed heavier than last time. Hold the weight and tidy execution.";
    }
    return "Trim the load slightly or extend rest to get back into the target range.";
  }

  if (snapshot.level === "down") {
    return "Stay patient. Match the last result first, then nudge load or reps upward.";
  }

  if (current.repsMax && current.completedReps < current.repsMax) {
    return "Same load looks right. Aim to climb toward the top of the rep range.";
  }

  return `Stable work. Next move: ${enduranceBias ? "add reps or shorten rest slightly" : `small rep climb or ${bump}`}.`;
}

export function summariseProgression(snapshotInput = {}, goal = "") {
  const badge = progressionBadge(snapshotInput);
  return {
    badge,
    suggestion: suggestFromSnapshot(snapshotInput, goal),
  };
}

export default {
  parseWeight,
  parseRepsRange,
  parseTopReps,
  estimated1RM,
  normalizeCompletedSet,
  normaliseCompletedSet,
  setVolume,
  setScore,
  compareSetToPrevious,
  compareToPrevious,
  buildProgressSnapshot,
  buildProgressionSnapshot,
  buildSnapshot,
  progressionBadge,
  progressionBadgeText,
  suggestFromSnapshot,
  summariseProgression,
};