/**
 * repCounterEngine.js
 *
 * Mid-set rep counter for Live Coach + Active Workout gym monitor.
 *
 * Expo Go safe: no MediaPipe / native pose modules.
 * Counts reps from vision observations:
 *   - session phase: exercising | resting | absent | unknown
 *   - movement phase: setup | eccentric | bottom | concentric | top | lockout | hold | unknown
 *   - optional absolute repEstimate from the model
 *
 * processPoseLandmarks() takes on-device MediaPipe pose frames (PoseCameraView).
 * While pose frames are arriving, pose owns the rep count and the slower
 * Gemini observations are used for set phase only.
 */

import {
  createPoseRepTracker,
  summarisePoseSet,
  updatePoseRepTracker,
} from "./poseRepTracker";

const POSE_FRESH_MS = 3000;

const MOVEMENT_PHASES = new Set([
  "setup",
  "eccentric",
  "bottom",
  "concentric",
  "top",
  "lockout",
  "hold",
  "unknown",
]);

const CONFIDENCE_SCORE = { low: 0.3, medium: 0.65, high: 0.9 };

function cleanText(value = "") {
  return String(value ?? "").trim().toLowerCase();
}

function confidenceScore(value = "medium") {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(1, value));
  }
  return CONFIDENCE_SCORE[cleanText(value)] ?? CONFIDENCE_SCORE.medium;
}

/**
 * Exercise-aware minimum ms between counted reps.
 * Heavy compounds need more time; isolation can be quicker.
 */
export function suggestMinRepMs(exerciseName = "") {
  const n = cleanText(exerciseName);
  if (!n) return 1000;
  // Plurals too ("Back Squats", "Deadlifts", "Pull-ups", "Bicep Curls")
  const P = "(?:e?s)?\\b";
  if (new RegExp(`\\b(deadlift|rdl|good morning|hip hinge)${P}`).test(n)) return 1600;
  if (new RegExp(`\\b(squat|leg press|lunge|split squat|step.?up)${P}`).test(n)) return 1400;
  if (new RegExp(`\\b(bench|press|ohp|overhead|shoulder press|military)${P}`).test(n)) return 1200;
  if (new RegExp(`\\b(row|pull.?up|chin.?up|pulldown|lat)${P}`).test(n)) return 1100;
  if (new RegExp(`\\b(curl|extension|raise|fly|kickback|pushdown)${P}`).test(n)) return 800;
  if (new RegExp(`\\b(calf|calves|shrug|wrist)${P}`).test(n)) return 700;
  return 1000;
}

export function normaliseMovementPhase(raw = "") {
  const p = cleanText(raw);
  if (!p) return "unknown";
  if (p === "down" || p === "lowering" || p === "negative" || p === "eccentric") return "eccentric";
  if (p === "up" || p === "pressing" || p === "pulling" || p === "drive" || p === "concentric") return "concentric";
  if (p === "stretch" || p === "hole" || p === "depth" || p === "bottom") return "bottom";
  if (p === "lock" || p === "extension" || p === "finish" || p === "lockout") return "lockout";
  if (p === "top") return "top";
  if (p === "pause" || p === "isometric" || p === "hold") return "hold";
  if (p === "start" || p === "ready" || p === "rack" || p === "setup") return "setup";
  if (MOVEMENT_PHASES.has(p)) return p;
  return "unknown";
}

function isDownPhase(phase) {
  return phase === "eccentric" || phase === "bottom";
}

function isUpPhase(phase) {
  return phase === "concentric" || phase === "top" || phase === "lockout";
}

function isTopPhase(phase) {
  return phase === "top" || phase === "lockout";
}

/**
 * Create a new rep counter for one set.
 */
export function createRepCounter(exerciseName = "", options = {}) {
  const name = String(exerciseName || "");
  const minRepMs = Number(options.minRepMs) > 0
    ? Number(options.minRepMs)
    : suggestMinRepMs(name);
  const minConfidence = Number(options.minConfidence) > 0
    ? Number(options.minConfidence)
    : 0.45;
  const requireBottom = options.requireBottom !== false; // default true for quality
  return {
    exerciseName: name,
    repCount: 0,
    /** FSM: idle | descending | bottom | ascending | top */
    cycleState: "idle",
    lastMovementPhase: null,
    lastSessionPhase: null,
    frameCount: 0,
    observationCount: 0,
    ready: false,
    lastRepAt: 0,
    lastObservationAt: 0,
    minRepMs,
    minConfidence,
    requireBottom,
    consecutiveDown: 0,
    consecutiveUp: 0,
    consecutiveTop: 0,
    consecutiveUnknown: 0,
    phaseTrail: [],
    lastEstimate: null,
    /** Stable estimates that agree twice */
    estimateVotes: {},
    lastIncrementSource: null,
    armed: false,
    /** Saw a clear bottom this cycle */
    sawBottomThisCycle: false,
    qualityFlags: {
      doubleCountBlocked: 0,
      lowConfIgnored: 0,
      fusedEstimates: 0,
    },
    pose: null,
    lastPoseAt: 0,
  };
}

/** Apply exercise-specific timing to an existing counter. */
export function configureForExercise(counter, exerciseName = "") {
  if (!counter) return createRepCounter(exerciseName);
  counter.exerciseName = String(exerciseName || counter.exerciseName || "");
  counter.minRepMs = suggestMinRepMs(counter.exerciseName);
  return counter;
}

/** Reset between sets without allocating a new object. */
export function resetRepCounter(counter, exerciseName = null) {
  if (!counter) return createRepCounter(exerciseName || "");
  const name = exerciseName != null ? String(exerciseName || "") : counter.exerciseName;
  counter.exerciseName = name;
  counter.repCount = 0;
  counter.cycleState = "idle";
  counter.lastMovementPhase = null;
  counter.lastSessionPhase = null;
  counter.frameCount = 0;
  counter.observationCount = 0;
  counter.ready = false;
  counter.lastRepAt = 0;
  counter.lastObservationAt = 0;
  counter.consecutiveDown = 0;
  counter.consecutiveUp = 0;
  counter.consecutiveTop = 0;
  counter.consecutiveUnknown = 0;
  counter.phaseTrail = [];
  counter.lastEstimate = null;
  counter.estimateVotes = {};
  counter.lastIncrementSource = null;
  counter.armed = false;
  counter.sawBottomThisCycle = false;
  counter.minRepMs = suggestMinRepMs(name);
  counter.qualityFlags = {
    doubleCountBlocked: 0,
    lowConfIgnored: 0,
    fusedEstimates: 0,
  };
  counter.pose = null;
  return counter;
}

export function getRepCount(counter) {
  return Number(counter?.repCount) || 0;
}

export function getCycleState(counter) {
  return counter?.cycleState || "idle";
}

export function getMovementPhaseLabel(counter) {
  const state = counter?.cycleState || "idle";
  const map = {
    idle: "Ready",
    descending: "Lowering",
    bottom: "Bottom",
    ascending: "Driving",
    top: "Lockout",
  };
  return map[state] || "Ready";
}

/**
 * Force-set rep count (voice / end-of-set AI).
 * Never decreases unless force is true.
 */
export function setRepCount(counter, count, { force = false, source = "manual" } = {}) {
  if (!counter) return counter;
  const n = Math.max(0, Math.min(100, Math.round(Number(count) || 0)));
  if (!Number.isFinite(n)) return counter;
  if (force || n >= counter.repCount) {
    counter.repCount = n;
    counter.lastIncrementSource = source;
    if (n > 0) {
      counter.armed = true;
      counter.ready = true;
    }
  }
  return counter;
}

function canCountRep(counter, nowMs) {
  if (!counter.armed) return false;
  const gap = nowMs - (counter.lastRepAt || 0);
  if (gap < (counter.minRepMs || 1000)) {
    counter.qualityFlags.doubleCountBlocked =
      (counter.qualityFlags.doubleCountBlocked || 0) + 1;
    return false;
  }
  return true;
}

function registerRep(counter, nowMs, source = "phase") {
  counter.repCount = Math.min(100, (Number(counter.repCount) || 0) + 1);
  counter.lastRepAt = nowMs;
  counter.lastIncrementSource = source;
  counter.cycleState = "top";
  counter.consecutiveTop = 0;
  counter.consecutiveDown = 0;
  counter.consecutiveUp = 0;
  counter.sawBottomThisCycle = false;
  return {
    repCounted: true,
    repCount: counter.repCount,
    cycleState: counter.cycleState,
    source,
  };
}

/**
 * Process one vision observation.
 */
export function processObservation(counter, observation = {}) {
  if (!counter) {
    return {
      repCount: 0,
      repCounted: false,
      cycleState: "idle",
      fusedEstimate: false,
      source: null,
      ignored: true,
      reason: "no_counter",
    };
  }

  const nowMs = Number(observation.nowMs) || Date.now();

  // On-device pose owns the rep count while it is live — don't double count
  if (counter.lastPoseAt && nowMs - counter.lastPoseAt < POSE_FRESH_MS) {
    counter.lastSessionPhase = cleanText(observation.phase) || "unknown";
    return {
      repCount: counter.repCount,
      repCounted: false,
      cycleState: counter.cycleState,
      movementPhase: counter.lastMovementPhase,
      fusedEstimate: false,
      source: null,
      ignored: true,
      reason: "pose_active",
    };
  }

  counter.observationCount = (counter.observationCount || 0) + 1;
  counter.frameCount = (counter.frameCount || 0) + 1;
  counter.lastObservationAt = nowMs;

  const sessionPhase = cleanText(observation.phase) || "unknown";
  const movementPhase = normaliseMovementPhase(observation.movementPhase);
  const conf = confidenceScore(observation.confidence);
  const minConf = Number(counter.minConfidence) || 0.45;

  counter.lastSessionPhase = sessionPhase;
  counter.lastMovementPhase = movementPhase;
  counter.phaseTrail = [...(counter.phaseTrail || []), movementPhase].slice(-14);

  // Outside a working set — freeze cycle but keep count
  if (sessionPhase === "resting" || sessionPhase === "absent") {
    counter.cycleState = "idle";
    counter.consecutiveDown = 0;
    counter.consecutiveUp = 0;
    counter.consecutiveTop = 0;
    counter.consecutiveUnknown = 0;
    counter.sawBottomThisCycle = false;
    return {
      repCount: counter.repCount,
      repCounted: false,
      cycleState: counter.cycleState,
      fusedEstimate: false,
      source: null,
      ignored: true,
      reason: sessionPhase,
    };
  }

  if (sessionPhase === "unknown" || conf < minConf * 0.65) {
    counter.consecutiveUnknown = (counter.consecutiveUnknown || 0) + 1;
    counter.qualityFlags.lowConfIgnored =
      (counter.qualityFlags.lowConfIgnored || 0) + 1;
    return {
      repCount: counter.repCount,
      repCounted: false,
      cycleState: counter.cycleState,
      fusedEstimate: false,
      source: null,
      ignored: true,
      reason: "low_confidence",
    };
  }

  counter.consecutiveUnknown = 0;

  if (sessionPhase === "exercising") {
    counter.armed = true;
    counter.ready = true;
  }

  // Streak filters
  if (isDownPhase(movementPhase)) {
    counter.consecutiveDown += 1;
    counter.consecutiveUp = 0;
    counter.consecutiveTop = 0;
  } else if (isTopPhase(movementPhase)) {
    counter.consecutiveTop += 1;
    counter.consecutiveUp += 1;
    counter.consecutiveDown = 0;
  } else if (isUpPhase(movementPhase)) {
    counter.consecutiveUp += 1;
    counter.consecutiveDown = 0;
    counter.consecutiveTop = 0;
  }

  if (movementPhase === "bottom") {
    counter.sawBottomThisCycle = true;
  }

  let repCounted = false;
  let source = null;

  // FSM transitions
  switch (counter.cycleState) {
    case "idle":
      if (isDownPhase(movementPhase) && counter.consecutiveDown >= 1) {
        counter.cycleState = movementPhase === "bottom" ? "bottom" : "descending";
        if (movementPhase === "bottom") counter.sawBottomThisCycle = true;
      } else if (isUpPhase(movementPhase) && counter.consecutiveUp >= 1) {
        // Join mid-rep
        counter.cycleState = isTopPhase(movementPhase) ? "top" : "ascending";
      }
      break;

    case "descending":
      if (movementPhase === "bottom") {
        counter.cycleState = "bottom";
        counter.sawBottomThisCycle = true;
      } else if (isDownPhase(movementPhase) && counter.consecutiveDown >= 2) {
        counter.cycleState = "bottom";
        counter.sawBottomThisCycle = true;
      } else if (isUpPhase(movementPhase) && counter.consecutiveUp >= 1) {
        counter.cycleState = "ascending";
      }
      break;

    case "bottom":
      counter.sawBottomThisCycle = true;
      if (isUpPhase(movementPhase) && counter.consecutiveUp >= 1) {
        counter.cycleState = "ascending";
      } else if (movementPhase === "eccentric") {
        counter.cycleState = "descending";
      }
      break;

    case "ascending":
      if (isTopPhase(movementPhase) && counter.consecutiveTop >= 1) {
        const bottomOk = !counter.requireBottom || counter.sawBottomThisCycle
          || (counter.phaseTrail || []).slice(-8).some((p) => p === "bottom" || p === "eccentric");
        if (bottomOk && canCountRep(counter, nowMs)) {
          const result = registerRep(counter, nowMs, "phase_top");
          repCounted = true;
          source = result.source;
        } else if (!bottomOk) {
          counter.cycleState = "top";
        } else {
          counter.cycleState = "top";
        }
      } else if (isDownPhase(movementPhase) && counter.consecutiveDown >= 2) {
        // Missed lockout — count if we clearly went bottom → up
        const sawBottom = counter.sawBottomThisCycle
          || (counter.phaseTrail || []).slice(-8).some((p) => p === "bottom" || p === "eccentric");
        if (sawBottom && canCountRep(counter, nowMs)) {
          const result = registerRep(counter, nowMs, "phase_cycle");
          repCounted = true;
          source = result.source;
        }
        counter.cycleState = "descending";
        if (movementPhase === "bottom") counter.sawBottomThisCycle = true;
      }
      break;

    case "top":
      if (isDownPhase(movementPhase) && counter.consecutiveDown >= 1) {
        counter.cycleState = movementPhase === "bottom" ? "bottom" : "descending";
        if (movementPhase === "bottom") counter.sawBottomThisCycle = true;
        else counter.sawBottomThisCycle = false;
      } else if (movementPhase === "setup") {
        counter.cycleState = "idle";
        counter.sawBottomThisCycle = false;
      }
      break;

    default:
      counter.cycleState = "idle";
  }

  // Absolute estimate fusion — requires agreement or small gap
  let fusedEstimate = false;
  const estimate = Number(observation.repEstimate);
  if (
    Number.isFinite(estimate)
    && estimate > 0
    && conf >= minConf
    && sessionPhase === "exercising"
  ) {
    const rounded = Math.min(100, Math.round(estimate));
    counter.lastEstimate = rounded;
    const votes = { ...(counter.estimateVotes || {}) };
    votes[rounded] = (Number(votes[rounded]) || 0) + 1;
    counter.estimateVotes = votes;

    const gap = rounded - counter.repCount;
    const agreed = (votes[rounded] || 0) >= 2;
    // Fuse if: small forward gap, OR two agreeing estimates within +4
    if (gap > 0 && (gap <= 2 || (agreed && gap <= 4))) {
      const before = counter.repCount;
      counter.repCount = rounded;
      if (rounded > before) {
        fusedEstimate = true;
        if (!repCounted) {
          source = "estimate_fuse";
          // Mark as counted only when we actually advanced by fusion
          repCounted = true;
        }
        counter.lastIncrementSource = source || "estimate_fuse";
        counter.qualityFlags.fusedEstimates =
          (counter.qualityFlags.fusedEstimates || 0) + 1;
        counter.armed = true;
        counter.ready = true;
        // Reset vote after adopt so we don't keep jumping
        counter.estimateVotes = {};
      }
    }
  }

  return {
    repCount: counter.repCount,
    repCounted,
    cycleState: counter.cycleState,
    movementPhase,
    fusedEstimate,
    source,
    ignored: false,
    reason: null,
  };
}

const POSE_PHASE_TO_CYCLE = {
  setup: "idle",
  top: "top",
  eccentric: "descending",
  bottom: "bottom",
  concentric: "ascending",
};

/**
 * Feed one on-device pose frame.
 * landmarks: 33 MediaPipe landmarks ({x,y,z,visibility} or [x,y,z,v]); empty = nobody in view.
 * meta: { nowMs, aspect (frame width / height), group }
 * Returns the usual counter result plus { activity, rep, joint, angle }.
 */
export function processPoseLandmarks(counter, landmarks = [], meta = {}) {
  if (!counter) {
    return {
      repCount: 0,
      repCounted: false,
      cycleState: "idle",
      fusedEstimate: false,
      source: null,
      ignored: true,
      reason: "no_counter",
      activity: "absent",
    };
  }

  const nowMs = Number(meta.nowMs) || Date.now();
  if (!counter.pose || counter.pose.exerciseName !== counter.exerciseName) {
    counter.pose = createPoseRepTracker(counter.exerciseName, meta.group || "", {
      minRepMs: Math.round((counter.minRepMs || 1000) * 0.6),
    });
  }

  counter.frameCount = (counter.frameCount || 0) + 1;
  counter.lastPoseAt = nowMs;

  const r = updatePoseRepTracker(counter.pose, landmarks, { t: nowMs, aspect: meta.aspect });

  if (r.tracking) {
    counter.lastObservationAt = nowMs;
    counter.lastMovementPhase = r.movementPhase;
    counter.cycleState = POSE_PHASE_TO_CYCLE[r.movementPhase] || counter.cycleState;
  }

  if (r.repCounted) {
    counter.repCount = Math.min(100, (Number(counter.repCount) || 0) + 1);
    counter.lastRepAt = nowMs;
    counter.lastIncrementSource = "pose";
    counter.armed = true;
    counter.ready = true;
  }

  return {
    repCount: counter.repCount,
    repCounted: r.repCounted,
    cycleState: counter.cycleState,
    movementPhase: r.movementPhase,
    fusedEstimate: false,
    source: r.repCounted ? "pose" : null,
    ignored: !r.tracking,
    reason: r.tracking ? null : "no_pose",
    activity: r.activity,
    rep: r.rep,
    joint: r.joint,
    angle: r.angle,
    // A movement that doesn't match the chosen exercise: { looksLike, key } once in a while
    mismatch: r.mismatch || null,
  };
}

/** True while on-device pose frames are arriving. */
export function isPoseLive(counter, nowMs = Date.now()) {
  return !!counter?.lastPoseAt && nowMs - counter.lastPoseAt < POSE_FRESH_MS;
}

/**
 * Take back the earliest pose rep (e.g. a held first "rep" that turned out to be a fidget).
 * Returns the new count.
 */
export function dropFirstPoseRep(counter) {
  const pose = counter?.pose;
  if (!pose?.reps?.length) return counter?.repCount || 0;
  pose.reps.shift();
  pose.repCount = Math.max(0, (pose.repCount || 0) - 1);
  counter.repCount = Math.max(0, (Number(counter.repCount) || 0) - 1);
  return counter.repCount;
}

/**
 * At the end of a set: take back a last pose rep that was much bigger than the rest — putting the
 * bar or dumbbells down to the floor, not a rep. Returns the new count.
 */
export function dropPutDownPoseRep(counter) {
  const pose = counter?.pose;
  const reps = pose?.reps || [];
  if (reps.length < 3) return counter?.repCount || 0;
  const others = reps.slice(0, -1).map((r) => r.rom).sort((a, b) => a - b);
  const median = others[Math.floor(others.length / 2)];
  if (!(median > 0) || reps[reps.length - 1].rom <= median * 1.3) return counter.repCount;
  reps.pop();
  pose.repCount = Math.max(0, (pose.repCount || 0) - 1);
  counter.repCount = Math.max(0, (Number(counter.repCount) || 0) - 1);
  return counter.repCount;
}

/** Range-of-motion / tempo summary for the current set (pose only). */
export function getPoseSetSummary(counter) {
  return counter?.pose ? summarisePoseSet(counter.pose) : null;
}

/** @deprecated use processObservation */
export function processFramePlaceholder(counter, _frame) {
  counter.frameCount = (counter.frameCount || 0) + 1;
  return counter.repCount;
}

export function getCounterSnapshot(counter) {
  if (!counter) {
    return {
      repCount: 0,
      cycleState: "idle",
      movementPhase: null,
      movementLabel: "Ready",
      armed: false,
      lastIncrementSource: null,
      observationCount: 0,
      lastEstimate: null,
      minRepMs: 1000,
    };
  }
  return {
    repCount: Number(counter.repCount) || 0,
    cycleState: counter.cycleState || "idle",
    movementPhase: counter.lastMovementPhase,
    movementLabel: getMovementPhaseLabel(counter),
    armed: !!counter.armed,
    lastIncrementSource: counter.lastIncrementSource,
    observationCount: Number(counter.observationCount) || 0,
    lastEstimate: counter.lastEstimate,
    minRepMs: counter.minRepMs,
    qualityFlags: counter.qualityFlags || {},
  };
}

export default {
  createRepCounter,
  resetRepCounter,
  configureForExercise,
  suggestMinRepMs,
  processObservation,
  processPoseLandmarks,
  isPoseLive,
  getPoseSetSummary,
  processFramePlaceholder,
  getRepCount,
  setRepCount,
  getCycleState,
  getMovementPhaseLabel,
  getCounterSnapshot,
  normaliseMovementPhase,
};
