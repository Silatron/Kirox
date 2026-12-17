// lib/liveSetCoach.js
// In-set voice coaching from on-device pose reps (see components/liveCoach/poseRepTracker.js).
// Pure: feed it each rep, it returns what (if anything) to say right now, and
// estimates effort (RPE) from how much the lifting phase slows down —
// velocity loss is a well-established stand-in for reps in reserve.

function clean(v) {
  return String(v ?? "").trim().toLowerCase();
}

/** Lifts that start with the lowering phase (so the first half of the rep is the eccentric). */
const ECCENTRIC_FIRST = /\b(squat|leg press|hack|lunge|split squat|bench|push.?up|press.?up|dip|chest press|floor press|(?:incline|decline)(?: (?:barbell|dumbbell|db|smith|machine))? (?:bench|press|chest press)|rdl|romanian|stiff.?leg|good morning|skull ?crusher|skull|overhead extension|triceps? extension|french press|fly|flye|pec deck)(?:e?s)?\b/;

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

function say(n) {
  return NUMBER_WORDS[n] || String(n);
}

// Said like a coach would, and not the same words every time
const RANGE_CUE = {
  knee: ["Get deeper.", "Sit lower.", "Hit your depth."],
  hip: ["Hips back further.", "Full hinge.", "Push the hips back."],
  elbow: ["All the way.", "Full stretch.", "Finish the rep."],
  shoulder: ["All the way up.", "Full reach.", "Finish it."],
  any: ["Full range.", "All the way."],
};
const TEMPO_CUE = ["Control it down.", "Slow the way down.", "Own the way down."];

function pick(list, i) {
  return list[Math.abs(i) % list.length];
}

/** Lifts where the lowering comes first (squat, bench, RDL…). */
export function isEccentricFirst(exerciseName = "") {
  return ECCENTRIC_FIRST.test(clean(exerciseName));
}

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

// ── Your usual range ─────────────────────────────────────────────────────────
// Range is judged within a set (a rep 30% short of the set's best), which misses a set where every
// rep is shallow. So each lifter's usual range per exercise is learned from their own working sets,
// and judged only once it's known: at least 4 sets over at least 2 days, from the same camera view.
const BASELINE_MIN_SETS = 4;
const BASELINE_MIN_DAYS = 2;
const BASELINE_KEEP = 15;
// A different start angle means the phone moved, and angles from another view don't compare
const SAME_VIEW_DEG = 20;
// 20% less range than usual is shallow
const SHALLOW_RATIO = 0.8;

function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}

/**
 * One working set's range, for the history: needs 3 full-range reps. reps: the live coach's reps.
 * Returns { rom, start, day, at } or null.
 */
export function rangeEntryFromReps(reps = [], now = new Date()) {
  const full = reps.filter((r) => !r.partial && Number(r.rom) > 0);
  if (full.length < 3) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return {
    rom: median(full.map((r) => Number(r.rom))),
    start: median(full.map((r) => Number(r.startAngle))),
    day: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    at: now.getTime(),
  };
}

/** The history with one more set, newest last, capped. */
export function addRangeEntry(history = [], entry) {
  if (!entry) return history;
  return [...(Array.isArray(history) ? history : []), entry].slice(-BASELINE_KEEP);
}

/**
 * The lifter's usual range (degrees) from the same camera view, or null while it's still being
 * learned. The upper quarter of their sets, so a few tired sets don't lower the bar.
 */
export function usualRangeFor(history = [], startAngle = null) {
  const list = (Array.isArray(history) ? history : []).filter((e) => Number(e?.rom) > 0
    && (!Number.isFinite(startAngle) || !Number.isFinite(e.start) || Math.abs(e.start - startAngle) <= SAME_VIEW_DEG));
  if (list.length < BASELINE_MIN_SETS) return null;
  if (new Set(list.map((e) => e.day)).size < BASELINE_MIN_DAYS) return null;
  const roms = list.map((e) => Number(e.rom)).sort((a, b) => a - b);
  return roms[Math.min(roms.length - 1, Math.floor(roms.length * 0.75))];
}

// ── Warm-up or working set ──────────────────────────────────────────────────
/**
 * The camera's weight read for a set against the plan: "light" (70% of the plan or less), "working"
 * (90% or more), or null when the read isn't clear enough to go on.
 * read: identifyLoadFromImage's result ({ weightKg, plannedWeightKg, confidence }).
 */
export function loadReadVerdict(read) {
  if (!read || read.confidence !== "high") return null;
  const w = Number(read.weightKg);
  const planned = Number(read.plannedWeightKg);
  if (!(w > 0) || !(planned > 0)) return null;
  if (w <= planned * 0.7) return "light";
  if (w >= planned * 0.9) return "working";
  return null;
}

/**
 * Is a camera-tracked set a warm-up? Only before the first working set of the exercise. With the
 * Warm-up button on, yes unless the weight read says it's the working weight; with it off, only when
 * the weight read is clearly light.
 */
export function isWarmupSet({ warmupButton = false, verdict = null, workingSetsDone = false, reps = 0 } = {}) {
  if (workingSetsDone || !(reps > 0)) return false;
  return warmupButton ? verdict !== "working" : verdict === "light";
}

/**
 * focusCue: the 2–5 word cue from the last set's form check, said once early in this set.
 * history: one object per exercise kept for the session, so a line isn't said every single set.
 */
export function createLiveSetCoach({ exerciseName = "", targetReps = "", mode = "listen_now", focusCue = "", history = null, lastSet = false, bestReps = 0, rangeHistory = [], unilateral = false, warmup = false } = {}) {
  return {
    exerciseName: String(exerciseName || ""),
    eccentricFirst: ECCENTRIC_FIRST.test(clean(exerciseName)),
    target: parseRepTargetRange(targetReps),
    mode,
    focusCue: String(focusCue || "").trim().replace(/[.!?]+$/, ""),
    history: history || {},
    saidFocus: false,
    saidPush: false,
    reps: [],
    fastestConcentricMs: null,
    lastRangeCueRep: -10,
    lastTempoCueRep: -10,
    saidGrind: false,
    saidMin: false,
    saidMax: false,
    // Last set of the exercise: push to beat the best set so far this session
    lastSet: !!lastSet,
    bestReps: Number(bestReps) || 0,
    saidBeat: false,
    // Past working sets of this exercise, for "shallower than your usual"
    rangeHistory: Array.isArray(rangeHistory) ? rangeHistory : [],
    // One-arm / alternating lifts: each side's range differs rep to rep, so only the set is judged
    unilateral: !!unilateral,
    // Warm-up set: counted and kept safe, but no targets, pushes or range calls
    warmup: !!warmup,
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
  // Short of the lifter's usual range, though even with the rest of this set
  const usual = state.unilateral || rep?.partial ? null : usualRangeFor(state.rangeHistory, Number(rep?.startAngle));
  const shallow = !!usual && Number(rep?.rom) > 0 && Number(rep.rom) < usual * SHALLOW_RATIO;
  state.reps.push({ ...rep, eccentricMs, concentricMs, shallow });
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
  const hist = state.history;
  hist.sets = hist.sets || 0;
  const lead = counting ? `${say(n)}. ` : "";
  const out = (text, priority = "cue", key = null) => {
    if (key) hist[key] = (hist[key] || 0) + 1;
    return { say: text, priority, rirEstimate: rir };
  };

  // 1. Grinding: the bar has slowed a lot on two reps in a row — safety first
  if (rir != null && rir <= 1 && prevRir != null && prevRir <= 1 && n >= 4 && !rep?.partial && !state.saidGrind) {
    state.saidGrind = true;
    // "Rack it" was said; don't follow it with a top-of-range line on the next rep
    state.saidMax = true;
    state.saidMin = true;
    state.saidPush = true;
    return out(rir === 0 ? `${say(n)}. That's slowing right down. Rack it.` : `${say(n)}. It's slowing. One more at most.`, "safety");
  }

  // Warm-up: counts only. No targets, pushes or range calls on a set that's meant to be easy
  if (state.warmup) return { say: counting ? say(n) : null, priority: counting ? "count" : null, rirEstimate: rir };

  // 2. Top of the range: stop, or take a clean extra rep if it's still moving fast
  if (max > 0 && n >= max && !state.saidMax) {
    state.saidMax = true;
    state.saidMin = true;
    if (rir != null && rir >= 3 && (hist.pushMore || 0) < 2) return out(`${say(n)}. Still moving fast. Take one more if it's clean.`, "cue", "pushMore");
    if (rir != null && rir >= 3) return out(`${say(n)}. Still moving. One more if it's clean.`);
    if (rir != null && rir <= 1) return out(`${say(n)}. That's it, rack it.`, "safety");
    return out(`${say(n)}. That's the target.`);
  }

  // 2b. Last set: matching the best set so far, with something left — go beat it
  if (state.lastSet && state.bestReps >= 2 && n === state.bestReps && !state.saidBeat && (max <= 0 || n < max) && (rir == null || rir >= 1)) {
    state.saidBeat = true;
    state.saidPush = true;
    return out(`${say(n)}. That ties your best set. One more beats it.`);
  }

  // 3. Getting hard near the target: a push, once. One short of the top: one more. One short of the
  // bottom of a range: get to the range first (not "one more", which reads as "then stop")
  if (rir != null && rir >= 1 && rir <= 2 && !state.saidPush) {
    if (max > 0 && n === max - 1) {
      state.saidPush = true;
      return out(`${lead}One more. Make it a good one.`);
    }
    if (min > 0 && min < max && n === min - 1) {
      state.saidPush = true;
      return out(rir >= 2 ? `${lead}Get to ${say(min)}, then keep going if it moves.` : `${lead}Get to ${say(min)}.`);
    }
  }

  // 4. Into the range with plenty left — said for the first couple of sets of an exercise, not every set
  if (min > 0 && min < max && n >= min && !state.saidMin) {
    state.saidMin = true;
    if (rir != null && rir >= 2 && (hist.inRange || 0) < 2) return out(`${say(n)}. In the range. Keep going.`, "cue", "inRange");
  }

  // 5. Last set's focus, once, early on (the first rep is held until the set is real, so rep 2)
  if (state.focusCue && !state.saidFocus && n >= 2 && n <= 3) {
    state.saidFocus = true;
    return out(`${lead}${state.focusCue}.`);
  }

  // 6. Partial rep (range of motion dropped), or two in a row shallower than the lifter's usual —
  // at most every 3 reps
  const prevShallow = !!prevRep && (prevRep.shallow || prevRep.partial);
  if ((rep?.partial || (shallow && prevShallow)) && n - state.lastRangeCueRep >= 3) {
    state.lastRangeCueRep = n;
    hist.range = (hist.range || 0) + 1;
    return out(`${lead}${pick(RANGE_CUE[rep.joint] || RANGE_CUE.any, hist.range)}`);
  }

  // 7. Dropping the weight: lowering phase under 0.6 s on two reps in a row — at most every 4 reps
  if (n >= 2 && n - state.lastTempoCueRep >= 4) {
    const last2 = state.reps.slice(-2);
    if (last2.length === 2 && last2.every((r) => r.eccentricMs > 0 && r.eccentricMs < 600)) {
      state.lastTempoCueRep = n;
      hist.tempo = (hist.tempo || 0) + 1;
      return out(`${lead}${pick(TEMPO_CUE, hist.tempo)}`);
    }
  }

  return { say: counting ? say(n) : null, priority: counting ? "count" : null, rirEstimate: rir };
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
  // Against the lifter's usual range: rep by rep on two-sided lifts, the whole set on one-sided ones
  const setStart = median(reps.map((r) => Number(r.startAngle)));
  const usual = usualRangeFor(state.rangeHistory, setStart);
  let shallow = reps.filter((r) => r.shallow && !r.partial).length;
  if (state.unilateral && usual) {
    const setRom = median(reps.filter((r) => !r.partial).map((r) => Number(r.rom)));
    shallow = setRom != null && setRom < usual * SHALLOW_RATIO ? reps.length - partials : 0;
  }
  if (state.history && !state.warmup) state.history.sets = (state.history.sets || 0) + 1;
  // Spoken right after the set, like a coach would: the count and the one thing that stood out.
  // The weight call for the next set is made once, by planNextSetLoad, after this read-out.
  const count = `${say(reps.length)} rep${reps.length === 1 ? "" : "s"}`;
  // "Full range" is only said once the lifter's own range is known; before that the set is only
  // compared with itself
  const depth = usual ? "full range" : "even depth";
  let summary;
  if (state.warmup) summary = `Warm-up done, ${count}.`;
  else if (state.saidGrind && !partials) summary = `${count}, and it slowed right down. Good call stopping there.`;
  else if (partials === 1) summary = `${count}. One was short of full range.`;
  else if (partials > 1) summary = `${count}. ${cap(say(partials))} were short of full range.`;
  else if (shallow && shallow * 2 >= reps.length) summary = `${count}, but shallower than your usual range.`;
  else if (shallow === 1) summary = `${count}. One was shallower than your usual.`;
  else if (shallow > 1) summary = `${count}. ${cap(say(shallow))} were shallower than your usual.`;
  else if (rir === 0) summary = `${count}, and the last one slowed right down. That was a hard set.`;
  else if (rir != null && rir >= 3 && reps.length >= 3) summary = `${count}, ${depth}, and still moving fast at the end.`;
  else if (reps.length >= 3) summary = `${count}, ${depth} on every one.`;
  else summary = `${count}.`;
  summary = summary.charAt(0).toUpperCase() + summary.slice(1);
  return { rpe, rir, summary, partials, shallow, reps: reps.length, warmup: state.warmup, rangeEntry: state.warmup ? null : rangeEntryFromReps(reps) };
}

function num(v) {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function cap(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The next weight up: what the lifter is using says what they can load. 2.5 kg plates for weights that
 * sit on 2.5s, 2 kg jumps for dumbbell racks that go 10, 12, 14 (not "11 kilos"), 1 kg for the rest.
 */
export function loadStep(weight, exerciseName = "") {
  const w = num(weight);
  const dumbbell = /\b(dumbbells?|db|kettlebells?|kb)\b/.test(clean(exerciseName));
  if (w < 5) return 1;
  if (dumbbell) return w % 2.5 === 0 && w % 2 !== 0 ? 2.5 : 2;
  if (w >= 20 || w % 2.5 === 0) return 2.5;
  return w % 2 === 0 ? 2 : 1;
}

function roundLoad(kg) {
  return Math.max(0, Math.round(kg * 4) / 4);
}

/**
 * After a set: how much to change the weight for the rest of this exercise.
 * Uses reps vs the target range, the camera's effort estimate (RPE) to hold or drop, and otherwise the
 * set coach's own "drop the weight" call. The effort estimate alone never raises the weight: it
 * returns suggestKg for the lifter to accept.
 * Returns { deltaKg, reason, suggestKg? } (deltaKg 0 = hold).
 */
export function planNextSetLoad({ loggedWeight, loggedReps, targetReps = "", rpe = null, coachAction = null, exerciseName = "" } = {}) {
  const w = num(loggedWeight);
  // A range like "8-10" still on the set means the reps weren't changed from the plan
  const logged = parseRepTargetRange(loggedReps);
  const reps = logged.min === logged.max ? logged.min : 0;
  if (!(w > 0) || !(reps > 0)) return { deltaKg: 0, reason: "" };
  const { min, max } = parseRepTargetRange(targetReps);
  const step = loadStep(w, exerciseName);

  if (Number.isFinite(rpe) && rpe > 0) {
    if (rpe >= 9.5) return { deltaKg: -step, reason: "that was a grind" };
    // Beating the target by two reps is counted, not guessed, so it still moves the weight
    if (max > 0 && reps >= max + 2 && rpe < 9) return { deltaKg: step, reason: "you beat the rep target" };
    // Bar speed is only an estimate (a slow, heavy set can look easy), so it never raises the weight on
    // its own: it offers the increase and the lifter decides
    if (max > 0 && reps >= max && rpe <= 7) return { deltaKg: 0, suggestKg: step, reason: "it was still moving fast" };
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
  loadReadVerdict,
  isWarmupSet,
  rangeEntryFromReps,
  addRangeEntry,
  usualRangeFor,
  planNextSetLoad,
  loadStep,
  adaptRemainingSets,
  createLiveSetCoach,
  isEccentricFirst,
  onLiveRep,
  summariseLiveSet,
  estimateRirFromVelocityLoss,
  parseRepTargetRange,
};
