// lib/liveSetCoach.js
// In-set voice coaching from on-device pose reps (see components/liveCoach/poseRepTracker.js).
// Pure: feed it each rep, it returns what (if anything) to say right now, and
// estimates effort (RPE) from how much the lifting phase slows down —
// velocity loss is a well-established stand-in for reps in reserve.

function clean(v) {
  return String(v ?? "").trim().toLowerCase();
}

/** Lifts that start with the lowering phase (so the first half of the rep is the eccentric). */
const ECCENTRIC_FIRST = /\b(squat|leg press|hack|lunge|split squat|bench|push.?up|press.?up|dip|chest press|floor press|incline|decline|rdl|romanian|stiff.?leg|good morning|skull ?crusher|skull|overhead extension|french press|fly|flye|pec deck)(?:e?s)?\b/;

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

function say(n) {
  return NUMBER_WORDS[n] || String(n);
}

const RANGE_CUE = {
  knee: "Deeper. Hit full depth.",
  hip: "Full hinge. Push the hips back.",
  elbow: "Full range of motion.",
  shoulder: "All the way up.",
};

export function parseRepTargetRange(value) {
  const m = String(value ?? "").match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)/i);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  const single = String(value ?? "").match(/\d+/);
  const v = single ? Number(single[0]) : 0;
  return { min: v, max: v };
}

/**
 * Reps in reserve from velocity loss (concentric time vs the fastest rep this set).
 * Rough bands used in velocity-based training; individual lifts vary.
 */
export function estimateRirFromVelocityLoss(lossPct) {
  if (!Number.isFinite(lossPct)) return null;
  if (lossPct < 15) return 5;
  if (lossPct < 25) return 4;
  if (lossPct < 32) return 3;
  if (lossPct < 40) return 2;
  if (lossPct < 50) return 1;
  return 0;
}

export function createLiveSetCoach({ exerciseName = "", targetReps = "", mode = "listen_now" } = {}) {
  return {
    exerciseName: String(exerciseName || ""),
    eccentricFirst: ECCENTRIC_FIRST.test(clean(exerciseName)),
    target: parseRepTargetRange(targetReps),
    mode,
    reps: [],
    fastestConcentricMs: null,
    lastRangeCueRep: -10,
    lastTempoCueRep: -10,
    saidGrind: false,
    saidMin: false,
    saidMax: false,
  };
}

function phaseTimes(state, rep) {
  const out = Number(rep?.outMs) || 0;
  const back = Number(rep?.backMs) || 0;
  return state.eccentricFirst ? { eccentricMs: out, concentricMs: back } : { eccentricMs: back, concentricMs: out };
}

/**
 * Feed one counted rep. rep: { rom, outMs, backMs, partial, joint } and repCount (1-based).
 * Returns { say: string | null, priority: "count" | "cue" | "safety" | null, rirEstimate }.
 */
/**
 * Speed reference for the set: the slower of the two fastest full-range reps, so one quick
 * partial or one noisy frame can't make every later rep look like a grind. Null until two full reps.
 */
function referenceConcentricMs(reps) {
  const times = reps
    .filter((r) => !r.partial && r.concentricMs > 150)
    .map((r) => r.concentricMs)
    .sort((a, b) => a - b);
  return times.length >= 2 ? times[1] : null;
}

function lossFrom(refMs, ms) {
  return refMs && ms > 0 ? Math.max(0, (1 - refMs / ms) * 100) : null;
}

export function onLiveRep(state, rep, repCount) {
  const { eccentricMs, concentricMs } = phaseTimes(state, rep);
  state.reps.push({ ...rep, eccentricMs, concentricMs });
  const refMs = referenceConcentricMs(state.reps);
  state.fastestConcentricMs = refMs;
  const lossPct = state.reps.length >= 3 ? lossFrom(refMs, concentricMs) : null;
  const rir = lossPct == null ? null : estimateRirFromVelocityLoss(lossPct);
  // The rep before this one, against the same reference
  const prevRep = state.reps[state.reps.length - 2];
  const prevLoss = state.reps.length >= 4 && prevRep ? lossFrom(refMs, prevRep.concentricMs) : null;
  const prevRir = prevLoss == null ? null : estimateRirFromVelocityLoss(prevLoss);
  const n = repCount;
  const { min, max } = state.target;
  const counting = state.mode === "full_coach";
  const parts = [];
  let priority = counting ? "count" : null;

  // 1. Grinding: the bar has slowed a lot on two reps in a row — safety first
  if (rir != null && rir <= 1 && prevRir != null && prevRir <= 1 && n >= 4 && !rep?.partial && !state.saidGrind) {
    state.saidGrind = true;
    return {
      say: `${say(n)}. That's slowing down — ${rir === 0 ? "rack it" : "one more at most"}.`,
      priority: "safety",
      rirEstimate: rir,
    };
  }

  // 2. Range targets
  if (max > 0 && n >= max && !state.saidMax) {
    state.saidMax = true;
    state.saidMin = true;
    // The weight call for the next set comes once, in the rest read-out
    return { say: `${say(n)}. Top of the range${rir != null && rir >= 3 ? " with plenty left" : " — rack it"}.`, priority: "cue", rirEstimate: rir };
  }
  if (min > 0 && min < max && n >= min && !state.saidMin) {
    state.saidMin = true;
    parts.push(`${say(n)}. You're in the range${rir != null && rir >= 2 ? " — keep going" : ""}.`);
    priority = "cue";
  }

  // 3. Partial rep (range of motion dropped) — at most every 3 reps
  if (!parts.length && rep?.partial && n - state.lastRangeCueRep >= 3) {
    state.lastRangeCueRep = n;
    parts.push(`${counting ? `${say(n)}. ` : ""}${RANGE_CUE[rep.joint] || "Full range of motion."}`);
    priority = "cue";
  }

  // 4. Dropping the weight: lowering phase under 0.6 s on two reps in a row — at most every 4 reps
  if (!parts.length && n >= 2 && n - state.lastTempoCueRep >= 4) {
    const last2 = state.reps.slice(-2);
    if (last2.length === 2 && last2.every((r) => r.eccentricMs > 0 && r.eccentricMs < 600)) {
      state.lastTempoCueRep = n;
      parts.push(`${counting ? `${say(n)}. ` : ""}Control the way down.`);
      priority = "cue";
    }
  }

  if (!parts.length && counting) parts.push(say(n));
  return { say: parts.join(" ") || null, priority, rirEstimate: rir };
}

/**
 * End-of-set read-out and effort estimate.
 * Returns { rpe | null, summary }.
 */
export function summariseLiveSet(state) {
  const reps = state?.reps || [];
  if (!reps.length) return { rpe: null, summary: "" };
  // Average of the last two full reps, so one slow rep (or a put-down) doesn't decide the set
  const full = reps.filter((r) => !r.partial && r.concentricMs > 150);
  const tail = full.slice(-2);
  const lastConc = tail.length ? tail.reduce((sum, r) => sum + r.concentricMs, 0) / tail.length : 0;
  const lossPct = full.length >= 3 ? lossFrom(referenceConcentricMs(reps), lastConc) : null;
  const rir = lossPct == null ? null : estimateRirFromVelocityLoss(lossPct);
  const rpe = rir == null ? null : Math.max(5, Math.min(10, 10 - rir));
  const partials = reps.filter((r) => r.partial).length;
  const bits = [`${reps.length} rep${reps.length === 1 ? "" : "s"}`];
  if (rpe != null) bits.push(`about RPE ${rpe}`);
  if (partials) bits.push(`${partials} short of full range`);
  else if (reps.length >= 3) bits.push("full range throughout");
  // The weight call for the next set is made once, by planNextSetLoad, after this read-out
  return { rpe, rir, summary: `Set done: ${bits.join(", ")}.` };
}

function num(v) {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function roundLoad(kg) {
  return Math.max(0, Math.round(kg * 4) / 4);
}

/**
 * After a set: how much to change the weight for the rest of this exercise.
 * Uses camera effort (RPE) when the set was tracked, otherwise reps vs the target range,
 * otherwise the set coach's own "drop the weight" call.
 * Returns { deltaKg, reason } (deltaKg 0 = hold).
 */
export function planNextSetLoad({ loggedWeight, loggedReps, targetReps = "", rpe = null, coachAction = null } = {}) {
  const w = num(loggedWeight);
  // A range like "8-10" still on the set means the reps weren't changed from the plan
  const logged = parseRepTargetRange(loggedReps);
  const reps = logged.min === logged.max ? logged.min : 0;
  if (!(w > 0) || !(reps > 0)) return { deltaKg: 0, reason: "" };
  const { min, max } = parseRepTargetRange(targetReps);
  const step = w >= 20 ? 2.5 : 1;

  if (Number.isFinite(rpe) && rpe > 0) {
    if (max > 0 && reps >= max && rpe <= 7) return { deltaKg: step, reason: "that looked easy" };
    if (rpe >= 9.5) return { deltaKg: -step, reason: "that was a grind" };
    // A camera count can come up short on its own, so short reps only drop the weight when the set
    // also looked hard
    if (min > 0 && reps <= min - 2 && rpe >= 8.5) return { deltaKg: -step, reason: "reps fell short" };
    return { deltaKg: 0, reason: "" };
  }
  if (max > 0 && reps >= max + 2) return { deltaKg: step, reason: "you beat the rep target" };
  if (min > 0 && reps <= min - 2) return { deltaKg: -step, reason: "reps fell short" };
  if (coachAction?.type === "weight" && coachAction?.mode === "decrease") {
    return { deltaKg: -(Math.abs(num(coachAction.amountKg)) || step), reason: "reps dropped off" };
  }
  return { deltaKg: 0, reason: "" };
}

/**
 * Carry the logged weight (plus delta) onto the remaining, not-yet-done sets of the exercise.
 * Sets the athlete typed a weight into (weightSource "user") are left alone. Pyramid sets keep their shape.
 * Returns { sets, nextWeight, changed }.
 */
export function adaptRemainingSets(sets = [], doneMap = {}, setIndex = 0, { loggedWeight, deltaKg = 0 } = {}) {
  const w = num(loggedWeight);
  if (!(w > 0)) return { sets, nextWeight: null, changed: false };
  const target = roundLoad(w + deltaKg);
  const current = sets[setIndex] || {};
  const plannedCurrent = num(current.plannedWeight || current.weight);
  let changed = false;
  let nextWeight = null;
  const out = sets.map((s, i) => {
    if (i <= setIndex || doneMap?.[i] || String(s?.weightSource || "").toLowerCase() === "user") return s;
    const planned = num(s.plannedWeight || s.weight);
    const value = !planned || !plannedCurrent || planned === plannedCurrent
      ? target
      : roundLoad(planned + (target - plannedCurrent));
    if (nextWeight == null) nextWeight = value;
    if (num(s.weight) === value) return s;
    changed = true;
    return {
      ...s,
      plannedWeight: s.plannedWeight || s.weight || "",
      weight: String(value),
      weightSource: "coach",
      weightLabel: `${value}kg (adjusted)`,
    };
  });
  return { sets: out, nextWeight, changed };
}

export default {
  planNextSetLoad,
  adaptRemainingSets,
  createLiveSetCoach,
  onLiveRep,
  summariseLiveSet,
  estimateRirFromVelocityLoss,
  parseRepTargetRange,
};
