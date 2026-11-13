// lib/loadProgression.js
// Next-session load decisions (double progression), with load steps that match
// real gym equipment and RPE-aware holds. Pure JS — no React / storage imports.

function num(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : fallback;
}

/** "8-12", "8–12", "8 — 12", "8 to 12", "10" → { min, max } */
export function parseRepTarget(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return { min: 0, max: 0 };
  const range = text.match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const single = text.match(/\d+/);
  const v = single ? Number(single[0]) : 0;
  return { min: v, max: v };
}

const LOWER_COMPOUND = /\b(squat|deadlift|rdl|romanian|leg press|hack|hip thrust|glute bridge|good morning|lunge|split squat|step.?up)\b/;
const UPPER_COMPOUND = /\b(bench|press|ohp|row|pull.?up|chin.?up|pulldown|dip|push press|clean|snatch)\b/;
const ISOLATION = /\b(curl|extension|raise|fly|flye|kickback|pushdown|shrug|calf|face pull|pec deck|crossover|wrist)\b/;
const DUMBBELL = /\b(dumbbell|dumbell|db|kettlebell|kb)\b/;
const MACHINE = /\b(machine|cable|smith|selectorized|stack|pulldown|leg press|pec deck)\b/;

/**
 * Smallest sensible load step for an exercise at a given weight (kg).
 * Barbell lower body: 5 kg (2.5 under 60 kg); barbell upper: 2.5 kg;
 * dumbbells: 2 kg per hand under 10 kg, else 2.5 kg; machines/cables: 2.5 kg
 * (5 kg on heavy stacks); isolation: 1–2.5 kg.
 */
export function loadStepFor(exerciseName = "", weightKg = 0) {
  const name = String(exerciseName || "").toLowerCase();
  const w = Math.max(0, num(weightKg, 0));
  const isDumbbell = DUMBBELL.test(name);
  const isMachine = MACHINE.test(name);

  if (isDumbbell) return w < 10 ? 1 : 2.5;
  if (ISOLATION.test(name) && !LOWER_COMPOUND.test(name)) {
    if (isMachine) return w >= 40 ? 5 : 2.5;
    // Raises, curls, flyes are usually dumbbells: 1 kg steps when light, else 2.5 kg
    return w < 10 ? 1 : 2.5;
  }
  if (isMachine) return w >= 80 ? 5 : 2.5;
  if (LOWER_COMPOUND.test(name)) return w >= 60 ? 5 : 2.5;
  if (UPPER_COMPOUND.test(name)) return 2.5;
  return w >= 40 ? 2.5 : 1.25;
}

export function roundToStep(weightKg, step) {
  const s = step > 0 ? step : 1.25;
  return Math.max(0, Math.round(num(weightKg, 0) / s) * s);
}

/**
 * Decide the next session's load from this session's working sets.
 * sets: [{ weight, reps (completed), rpe? }]  — only completed working sets
 * target: rep target ("8-12") or { min, max }
 * Returns { action: "increase" | "hold" | "decrease" | "none", nextWeight, step, reason }
 */
export function decideNextLoad({ sets = [], target = "", exerciseName = "" } = {}) {
  const range = typeof target === "object" && target ? { min: num(target.min), max: num(target.max) } : parseRepTarget(target);
  const working = (Array.isArray(sets) ? sets : [])
    .map((s) => ({ weight: num(s?.weight), reps: num(s?.reps), rpe: num(s?.rpe, 0) }))
    .filter((s) => s.weight > 0 && s.reps > 0);

  if (!working.length || !range.max) {
    return { action: "none", nextWeight: null, step: null, reason: "Not enough logged sets to judge." };
  }

  // Judge against the heaviest load used (top sets), not warm-ups or back-off sets
  const topWeight = Math.max(...working.map((s) => s.weight));
  const top = working.filter((s) => s.weight >= topWeight - 0.01);
  const step = loadStepFor(exerciseName, topWeight);
  const minReps = range.min || range.max;
  const hitTop = top.filter((s) => s.reps >= range.max).length;
  const missedBottom = top.filter((s) => s.reps < minReps).length;
  const rpes = top.map((s) => s.rpe).filter((r) => r >= 1 && r <= 10);
  const avgRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : null;
  const allTop = hitTop === top.length;

  if (allTop && missedBottom === 0) {
    if (avgRpe != null && avgRpe >= 9.5) {
      return { action: "hold", nextWeight: topWeight, step, reason: `Hit ${range.max} reps but at max effort — repeat ${topWeight} kg until it moves easier.` };
    }
    // Lots of reps left over → bigger jump (two steps) on the lifts that can take it
    const easy = avgRpe != null && avgRpe <= 7 && top.some((s) => s.reps >= range.max + 2);
    const jump = easy ? step * 2 : step;
    const nextWeight = roundToStep(topWeight + jump, step);
    return {
      action: "increase",
      nextWeight,
      step,
      reason: `All top sets hit ${range.max}+ reps${easy ? " with reps to spare" : ""} — go to ${nextWeight} kg and work back up from ${minReps}.`,
    };
  }

  if (missedBottom >= Math.ceil(top.length / 2)) {
    // Drop ~7.5%, at least one step (step sized for the lighter load)
    const downStep = loadStepFor(exerciseName, topWeight - 0.5);
    const nextWeight = Math.min(topWeight - downStep, roundToStep(topWeight * 0.925, downStep));
    return {
      action: "decrease",
      nextWeight: Math.max(0, nextWeight),
      step: downStep,
      reason: `Most top sets fell short of ${minReps} reps — drop to ${Math.max(0, nextWeight)} kg and rebuild.`,
    };
  }

  return {
    action: "hold",
    nextWeight: topWeight,
    step,
    reason: `Stay at ${topWeight} kg and add reps until every set reaches ${range.max}.`,
  };
}

export default { parseRepTarget, loadStepFor, roundToStep, decideNextLoad };
