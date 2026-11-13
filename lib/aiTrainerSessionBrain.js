const PHASES = new Set(["idle", "active", "resting", "paused"]);
const CONFIDENCE_SCORE = { low: 0.25, medium: 0.65, high: 0.95 };

function cleanText(value = "") {
  return String(value ?? "").trim();
}

function confidenceValue(value = "medium") {
  return CONFIDENCE_SCORE[cleanText(value).toLowerCase()] ?? CONFIDENCE_SCORE.medium;
}

export function createTrainerSessionState(seed = {}) {
  return {
    phase: PHASES.has(seed.phase) ? seed.phase : "idle",
    consecutiveExercise: Number(seed.consecutiveExercise) || 0,
    consecutiveRest: Number(seed.consecutiveRest) || 0,
    consecutiveAbsent: Number(seed.consecutiveAbsent) || 0,
    consecutiveUnknown: Number(seed.consecutiveUnknown) || 0,
    reps: Number(seed.reps) || 0,
    startedAt: seed.startedAt || null,
    lastCueAt: Number(seed.lastCueAt) || 0,
    lastObservationAt: Number(seed.lastObservationAt) || 0,
    safetyPausedAt: Number(seed.safetyPausedAt) || 0,
    confidenceTrail: Array.isArray(seed.confidenceTrail) ? seed.confidenceTrail.slice(-8) : [],
  };
}

export function getObservationConfidence(observation = {}) {
  const phaseConfidence = confidenceValue(observation.confidence);
  const phase = cleanText(observation.phase).toLowerCase();
  if (phase === "unknown") return Math.min(phaseConfidence, 0.35);
  if (phase === "absent") return Math.min(phaseConfidence, 0.75);
  return phaseConfidence;
}

function withTrail(state, observation, nowMs) {
  const confidence = getObservationConfidence(observation);
  return {
    ...state,
    lastObservationAt: nowMs,
    confidenceTrail: [
      ...(state.confidenceTrail || []),
      {
        phase: cleanText(observation.phase).toLowerCase() || "unknown",
        confidence,
        at: nowMs,
      },
    ].slice(-8),
  };
}

function resetCountersForPhase(state, phase) {
  if (phase === "exercising") {
    return {
      ...state,
      consecutiveExercise: state.consecutiveExercise + 1,
      consecutiveRest: 0,
      consecutiveAbsent: 0,
      consecutiveUnknown: 0,
    };
  }
  if (phase === "resting") {
    return {
      ...state,
      consecutiveExercise: 0,
      consecutiveRest: state.consecutiveRest + 1,
      consecutiveAbsent: 0,
      consecutiveUnknown: 0,
    };
  }
  if (phase === "absent") {
    return {
      ...state,
      consecutiveExercise: 0,
      consecutiveRest: 0,
      consecutiveAbsent: state.consecutiveAbsent + 1,
      consecutiveUnknown: 0,
    };
  }
  return {
    ...state,
    consecutiveExercise: 0,
    consecutiveRest: 0,
    consecutiveAbsent: 0,
    consecutiveUnknown: state.consecutiveUnknown + 1,
  };
}

export function reduceTrainerObservation(stateInput, observationInput = {}, options = {}) {
  const nowMs = Number(options.nowMs) || Date.now();
  const cueCooldownMs = Number(options.cueCooldownMs) || 30000;
  const minStartConfidence = Number(options.minStartConfidence) || 0.6;
  const minEndConfidence = Number(options.minEndConfidence) || 0.55;
  const minCueConfidence = Number(options.minCueConfidence) || 0.55;
  const startDetectionsRequired = Math.max(1, Number(options.startDetectionsRequired) || 1);
  const restDetectionsRequired = Math.max(1, Number(options.restDetectionsRequired) || 2);
  const state = createTrainerSessionState(stateInput);
  const observation = {
    ...observationInput,
    phase: cleanText(observationInput.phase).toLowerCase() || "unknown",
    cue: cleanText(observationInput.cue),
    safetyFlag: !!observationInput.safetyFlag,
  };
  const confidence = getObservationConfidence(observation);
  const decisions = [];
  let next = withTrail(state, observation, nowMs);

  if (observation.safetyFlag) {
    next = {
      ...next,
      phase: "paused",
      safetyPausedAt: nowMs,
    };
    decisions.push({
      type: "safety_pause",
      confidence,
      message: observation.cue || "Pause. Reset position before continuing.",
    });
    return { state: next, decisions };
  }

  // Ignore unclear frames entirely — they must not wipe the consecutive
  // detection streaks that gate set start/end.
  if (confidence < 0.35) {
    decisions.push({ type: "ignore_low_confidence", confidence, reason: "Camera frame was unclear." });
    return { state: next, decisions };
  }

  next = resetCountersForPhase(next, observation.phase);

  if (observation.phase === "exercising") {
    if (state.phase === "idle" && confidence >= minStartConfidence && next.consecutiveExercise >= startDetectionsRequired) {
      next = {
        ...next,
        phase: "active",
        reps: 0,
        startedAt: nowMs,
      };
      decisions.push({ type: "start_set", confidence });
    } else if (state.phase === "active" && observation.cue && confidence >= minCueConfidence && nowMs - state.lastCueAt >= cueCooldownMs) {
      next = {
        ...next,
        lastCueAt: nowMs,
      };
      decisions.push({
        type: "speak_cue",
        confidence,
        message: observation.cue,
      });
    }
    // A safety pause never auto-resumes from camera detections — the user
    // must reset via the manual/voice resume event.
  }

  if (observation.phase === "resting") {
    if (state.phase === "active" && confidence >= minEndConfidence && next.consecutiveRest >= restDetectionsRequired) {
      next = {
        ...next,
        phase: "resting",
      };
      decisions.push({
        type: "complete_set",
        confidence,
        reps: state.reps || options.targetReps || 0,
      });
    } else if (state.phase === "idle") {
      decisions.push({ type: "wait_for_set", confidence });
    }
  }

  if (observation.phase === "absent") {
    if (state.phase === "active" && next.consecutiveAbsent >= 3) {
      decisions.push({
        type: "athlete_absent",
        confidence,
        message: "User moved out of frame. Do not auto-complete the set.",
      });
    }
  }

  return { state: next, decisions };
}

export function applyManualTrainerEvent(stateInput, event = {}) {
  const state = createTrainerSessionState(stateInput);
  const type = cleanText(event.type);
  if (type === "start_set") {
    return {
      ...state,
      phase: "active",
      reps: 0,
      startedAt: Date.now(),
      consecutiveExercise: 1,
      consecutiveRest: 0,
    };
  }
  if (type === "rep") {
    return {
      ...state,
      reps: Math.max(0, Number(state.reps || 0) + (Number(event.delta) || 1)),
    };
  }
  if (type === "rest") {
    return {
      ...state,
      phase: "resting",
      consecutiveRest: 0,
    };
  }
  if (type === "ready") {
    return {
      ...state,
      phase: "idle",
      reps: 0,
      consecutiveRest: 0,
      consecutiveExercise: 0,
      consecutiveAbsent: 0,
      consecutiveUnknown: 0,
    };
  }
  if (type === "resume") {
    return {
      ...state,
      phase: "active",
    };
  }
  return state;
}
