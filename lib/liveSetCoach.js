// lib/liveSetCoach.js
// In-set voice coaching from on-device pose reps (see components/liveCoach/poseRepTracker.js).
// Pure: feed it each rep, it returns what (if anything) to say right now, and
// estimates effort (RPE) from how much the lifting phase slows down —
// velocity loss is a well-established stand-in for reps in reserve.

function clean(v) {
  return String(v ?? "").trim().toLowerCase();
}

/** Lifts that start with the lowering phase (so the first half of the rep is the eccentric). */
const ECCENTRIC_FIRST = /\b(squat|leg press|hack|lunge|split squat|bench|push.?up|press.?up|dip|chest press|floor press)\b/;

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
export function onLiveRep(state, rep, repCount) {
  const { eccentricMs, concentricMs } = phaseTimes(state, rep);
  state.reps.push({ ...rep, eccentricMs, concentricMs });
  if (concentricMs > 150 && (state.fastestConcentricMs == null || concentricMs < state.fastestConcentricMs)) {
    state.fastestConcentricMs = concentricMs;
  }
  const lossPct = state.fastestConcentricMs && concentricMs > 0 && state.reps.length >= 2
    ? Math.max(0, (1 - state.fastestConcentricMs / concentricMs) * 100)
    : null;
  const rir = lossPct == null ? null : estimateRirFromVelocityLoss(lossPct);
  const n = repCount;
  const { min, max } = state.target;
  const counting = state.mode === "full_coach";
  const parts = [];
  let priority = counting ? "count" : null;

  // 1. Grinding: the bar has slowed a lot — safety first
  if (rir != null && rir <= 1 && n >= 3 && !state.saidGrind) {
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
    return { say: `${say(n)}. Top of the range${rir != null && rir >= 3 ? " with plenty left — go heavier next set" : " — rack it"}.`, priority: "cue", rirEstimate: rir };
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
  const lastConc = reps[reps.length - 1].concentricMs;
  const lossPct = state.fastestConcentricMs && lastConc > 0 && reps.length >= 2
    ? Math.max(0, (1 - state.fastestConcentricMs / lastConc) * 100)
    : null;
  const rir = lossPct == null ? null : estimateRirFromVelocityLoss(lossPct);
  const rpe = rir == null ? null : Math.max(5, Math.min(10, 10 - rir));
  const partials = reps.filter((r) => r.partial).length;
  const bits = [`${reps.length} rep${reps.length === 1 ? "" : "s"}`];
  if (rpe != null) bits.push(`about RPE ${rpe}`);
  if (partials) bits.push(`${partials} short of full range`);
  else if (reps.length >= 3) bits.push("full range throughout");
  const { max } = state.target;
  let next = "";
  if (rpe != null && max > 0) {
    if (reps.length >= max && rpe <= 7) next = " Go heavier next set.";
    else if (rpe >= 9.5 && reps.length < (state.target.min || max)) next = " Drop the weight a little next set.";
  }
  return { rpe, rir, summary: `Set done: ${bits.join(", ")}.${next}` };
}

export default {
  createLiveSetCoach,
  onLiveRep,
  summariseLiveSet,
  estimateRirFromVelocityLoss,
  parseRepTargetRange,
};
