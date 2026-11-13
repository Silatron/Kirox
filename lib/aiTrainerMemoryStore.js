import { buildSessionFaultSummary, seedSessionFaultsFromMemory } from "./exerciseRules";
import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

const MEMORY_KEY = "kirox_ai_trainer_memory_v1";
const MAX_EVENTS = 160;
const MAX_EXERCISES = 120;

function cleanText(value = "") {
  return String(value ?? "").trim();
}

function num(value, fallback = 0) {
  const parsed = Number(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normaliseName(value = "") {
  return cleanText(value).toLowerCase().replace(/\s+/g, " ");
}

function nowIso() {
  return new Date().toISOString();
}

function emptyMemory() {
  return {
    version: 1,
    updatedAt: "",
    events: [],
    exerciseMemory: {},
    athlete: {
      name: "",
      id: "",
      lastSeenAt: "",
      sessions: 0,
    },
    coachPreferences: {
      cueStyle: "direct",
      loadCapturePreference: "ask_when_unclear",
    },
  };
}

function normaliseMemory(raw) {
  const base = emptyMemory();
  if (!raw || typeof raw !== "object") return base;
  const exerciseMemory = raw.exerciseMemory && typeof raw.exerciseMemory === "object"
    ? raw.exerciseMemory
    : {};
  return {
    ...base,
    ...raw,
    events: Array.isArray(raw.events) ? raw.events.slice(0, MAX_EVENTS) : [],
    exerciseMemory,
    athlete: {
      ...base.athlete,
      ...(raw.athlete && typeof raw.athlete === "object" ? raw.athlete : {}),
    },
    coachPreferences: {
      ...base.coachPreferences,
      ...(raw.coachPreferences || {}),
    },
  };
}

export async function loadAITrainerMemory() {
  try {
    const raw = await migrateLegacyRaw(MEMORY_KEY);
    return normaliseMemory(raw ? JSON.parse(raw) : null);
  } catch {
    return emptyMemory();
  }
}

export async function saveAITrainerMemory(memory) {
  const next = normaliseMemory({
    ...memory,
    updatedAt: nowIso(),
  });
  await writeScopedRaw(MEMORY_KEY, JSON.stringify(next));
  return next;
}

export async function rememberTrainerEvent(event = {}) {
  const memory = await loadAITrainerMemory();
  const exerciseName = cleanText(event.exerciseName);
  const exerciseKey = normaliseName(exerciseName);
  const weight = num(event.weight || event.completedWeight, 0);
  const reps = num(event.reps || event.completedReps, 0);
  const formScore = num(event.formScore, 0);
  const cue = cleanText(event.cue || event.formCue || event.nextSetCue);
  const correction = cleanText(event.correction || event.overall);
  const weightSource = cleanText(event.weightSource || "unknown");
  const weightConfidence = cleanText(event.weightConfidence || "");
  const athleteName = cleanText(event.athleteName);
  const athleteId = cleanText(event.athleteId || event.memberId);
  const restSeconds = num(event.restSeconds, 0);

  const storedEvent = {
    id: `tm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: cleanText(event.type || "set_observation"),
    at: nowIso(),
    workoutTitle: cleanText(event.workoutTitle),
    athleteName,
    athleteId,
    exerciseName,
    setIndex: num(event.setIndex, 0),
    reps,
    weight,
    weightSource,
    weightConfidence,
    formScore,
    cue,
    correction,
    restSeconds: restSeconds > 0 ? restSeconds : 0,
    safetyFlag: !!event.safetyFlag,
    source: cleanText(event.source || "live_coach"),
  };

  // Remember who is usually training
  if (athleteName || athleteId) {
    memory.athlete = {
      ...(memory.athlete || {}),
      name: athleteName || memory.athlete?.name || "",
      id: athleteId || memory.athlete?.id || "",
      lastSeenAt: storedEvent.at,
      sessions: Number(memory.athlete?.sessions || 0) + (event.type === "session_start" ? 1 : 0),
    };
  }

  memory.events = [storedEvent, ...(memory.events || [])].slice(0, MAX_EVENTS);

  if (exerciseKey) {
    const previous = memory.exerciseMemory?.[exerciseKey] || {
      exerciseName,
      observations: 0,
      lastSeenAt: "",
      bestWeight: 0,
      bestRepsAtBestWeight: 0,
      lastWeight: 0,
      lastReps: 0,
      avgFormScore: 0,
      formScoreCount: 0,
      commonCues: {},
      commonCorrections: {},
      safetyFlags: 0,
      unknownWeightCount: 0,
      userConfirmedWeightCount: 0,
    };

    const observations = Number(previous.observations || 0) + 1;
    // Average form only over sets that actually had a score — legacy records
    // without formScoreCount approximate it with total observations.
    const prevScoreCount = Number(
      previous.formScoreCount ?? (Number(previous.avgFormScore || 0) > 0 ? previous.observations : 0)
    ) || 0;
    const scoreTotal = Number(previous.avgFormScore || 0) * prevScoreCount;
    const nextBest = weight > Number(previous.bestWeight || 0)
      ? { bestWeight: weight, bestRepsAtBestWeight: reps }
      : weight === Number(previous.bestWeight || 0) && reps > Number(previous.bestRepsAtBestWeight || 0)
      ? { bestWeight: weight, bestRepsAtBestWeight: reps }
      : { bestWeight: Number(previous.bestWeight || 0), bestRepsAtBestWeight: Number(previous.bestRepsAtBestWeight || 0) };

    const commonCues = { ...(previous.commonCues || {}) };
    if (cue) commonCues[cue] = (Number(commonCues[cue]) || 0) + 1;

    const commonCorrections = { ...(previous.commonCorrections || {}) };
    if (correction) commonCorrections[correction] = (Number(commonCorrections[correction]) || 0) + 1;

    const prevRests = Array.isArray(previous.recentRestSeconds) ? previous.recentRestSeconds : [];
    const recentRestSeconds = restSeconds > 0
      ? [restSeconds, ...prevRests].slice(0, 8)
      : prevRests;

    memory.exerciseMemory[exerciseKey] = {
      ...previous,
      exerciseName: previous.exerciseName || exerciseName,
      observations,
      lastSeenAt: storedEvent.at,
      ...nextBest,
      lastWeight: weight || Number(previous.lastWeight || 0),
      lastReps: reps || Number(previous.lastReps || 0),
      avgFormScore: formScore > 0 ? Math.round(((scoreTotal + formScore) / (prevScoreCount + 1)) * 10) / 10 : Number(previous.avgFormScore || 0),
      formScoreCount: prevScoreCount + (formScore > 0 ? 1 : 0),
      commonCues,
      commonCorrections,
      recentRestSeconds,
      preferredRestSeconds: recentRestSeconds.length
        ? Math.round(recentRestSeconds.reduce((a, b) => a + Number(b || 0), 0) / recentRestSeconds.length)
        : Number(previous.preferredRestSeconds || 0),
      safetyFlags: Number(previous.safetyFlags || 0) + (event.safetyFlag ? 1 : 0),
      unknownWeightCount: Number(previous.unknownWeightCount || 0) + (weightSource === "unknown" ? 1 : 0),
      userConfirmedWeightCount: Number(previous.userConfirmedWeightCount || 0) + (weightSource === "user" ? 1 : 0),
    };
  }

  const keys = Object.keys(memory.exerciseMemory || {});
  if (keys.length > MAX_EXERCISES) {
    keys
      .sort((a, b) => String(memory.exerciseMemory[b]?.lastSeenAt || "").localeCompare(String(memory.exerciseMemory[a]?.lastSeenAt || "")))
      .slice(MAX_EXERCISES)
      .forEach((key) => delete memory.exerciseMemory[key]);
  }

  return saveAITrainerMemory(memory);
}

function topEntries(map = {}, limit = 2) {
  return Object.entries(map || {})
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, limit)
    .map(([text]) => text);
}

function effectiveSets(active, exercise) {
  const edited = active?.sessionEdits?.[exercise?.id]?.sets;
  return Array.isArray(edited) && edited.length ? edited : Array.isArray(exercise?.sets) ? exercise.sets : [];
}

function doneMapFor(active, exerciseId) {
  return active?.done?.[exerciseId] || {};
}

export function buildTrainerSessionDebrief(active = {}) {
  const exercises = Array.isArray(active?.session?.exercises) ? active.session.exercises : [];
  const faultSummary = buildSessionFaultSummary(active?.sessionFaults || {}, exercises);
  const summary = {
    title: active?.title || active?.session?.label || "Workout",
    completedSets: 0,
    exercisesTrained: 0,
    unknownLoadSets: 0,
    userConfirmedLoads: 0,
    cameraEstimatedLoads: 0,
    safetyFlags: 0,
    averageFormScore: null,
    bestLoads: [],
    cues: [],
    watchOuts: [],
    formFocus: faultSummary.carryForward || [],
    formFocusItems: faultSummary.items || [],
    escalatedFormCount: faultSummary.escalatedCount || 0,
    nextTime: [],
    summaryText: "",
  };

  const cueCounts = {};
  const correctionCounts = {};
  const bestByExercise = new Map();
  let formScoreTotal = 0;
  let formScoreCount = 0;

  exercises.forEach((exercise) => {
    const sets = effectiveSets(active, exercise);
    const done = doneMapFor(active, exercise.id);
    let exerciseDone = 0;

    sets.forEach((setLike, idx) => {
      if (!done[idx]) return;
      exerciseDone += 1;
      summary.completedSets += 1;

      const reps = num(setLike.completedReps || setLike.reps, 0);
      const weight = num(setLike.completedWeight || setLike.weight, 0);
      const source = cleanText(setLike.weightSource || (weight ? "plan" : "unknown"));
      const confidence = cleanText(setLike.weightConfidence || "");
      const cue = cleanText(setLike.formCue || setLike.nextSetCue);
      const correction = cleanText(setLike.formNote);
      const formScore = num(setLike.formScore, 0);

      if (source === "unknown" || (!weight && confidence !== "confirmed")) summary.unknownLoadSets += 1;
      if (source === "user") summary.userConfirmedLoads += 1;
      if (source === "camera") summary.cameraEstimatedLoads += 1;
      if (setLike.safetyFlag) summary.safetyFlags += 1;
      if (cue) cueCounts[cue] = (cueCounts[cue] || 0) + 1;
      if (correction) correctionCounts[correction] = (correctionCounts[correction] || 0) + 1;
      if (formScore > 0) {
        formScoreTotal += formScore;
        formScoreCount += 1;
      }
      if (weight > 0) {
        const key = normaliseName(exercise.name);
        const previous = bestByExercise.get(key);
        if (!previous || weight > previous.weight || (weight === previous.weight && reps > previous.reps)) {
          bestByExercise.set(key, {
            exerciseName: exercise.name,
            weight,
            reps,
            source,
          });
        }
      }
    });

    if (exerciseDone > 0) summary.exercisesTrained += 1;
  });

  summary.averageFormScore = formScoreCount > 0
    ? Math.round((formScoreTotal / formScoreCount) * 10) / 10
    : null;
  summary.bestLoads = Array.from(bestByExercise.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 5);
  summary.cues = topEntries(cueCounts, 4);
  // Prefer session fault issues when present; fall back to per-set form notes
  summary.watchOuts = faultSummary.carryForward?.length
    ? faultSummary.carryForward.slice(0, 4)
    : topEntries(correctionCounts, 4);

  if (summary.unknownLoadSets > 0) {
    summary.nextTime.push(`Confirm load for ${summary.unknownLoadSets} set(s) where the camera could not read the weight.`);
  }
  if (summary.averageFormScore != null && summary.averageFormScore < 7) {
    summary.nextTime.push("Keep load conservative until form is consistently 7/10 or better.");
  }
  if (summary.safetyFlags > 0) {
    summary.nextTime.push("Start with a safer setup/regression for any movement that triggered a safety pause.");
  }
  if (faultSummary.escalatedCount > 0 && faultSummary.carryForward[0]) {
    summary.nextTime.push(`Repeat form issues this session — fix first: ${faultSummary.carryForward[0]}.`);
  } else if (summary.formFocus[0]) {
    summary.nextTime.push(`Primary form focus next time: ${summary.formFocus[0]}.`);
  } else if (summary.cues.length) {
    summary.nextTime.push(`Primary cue to carry forward: ${summary.cues[0]}.`);
  }
  if (!summary.nextTime.length) {
    summary.nextTime.push("Progress normally next time if recovery is good and reps stay in range.");
  }

  const parts = [
    `${summary.completedSets} set(s) across ${summary.exercisesTrained} exercise(s) recorded.`,
    summary.averageFormScore != null ? `Average form ${summary.averageFormScore}/10.` : "",
    summary.unknownLoadSets > 0 ? `${summary.unknownLoadSets} load(s) need better confirmation next time.` : "",
    summary.safetyFlags > 0 ? `${summary.safetyFlags} safety flag(s) noted.` : "",
    faultSummary.summaryLine || "",
    summary.nextTime[0] ? `Next: ${summary.nextTime[0]}` : "",
  ].filter(Boolean);
  summary.summaryText = parts.join(" ");

  return summary;
}

/**
 * Load trainer memory and return a sessionFaults map seeded for the given exercises.
 * Safe to call when memory is empty.
 */
export async function loadSeededSessionFaults(exercises = [], existingFaults = {}) {
  try {
    const memory = await loadAITrainerMemory();
    return seedSessionFaultsFromMemory(
      existingFaults && typeof existingFaults === "object" ? existingFaults : {},
      exercises,
      memory.exerciseMemory || {}
    );
  } catch {
    return existingFaults && typeof existingFaults === "object" ? existingFaults : {};
  }
}

export async function buildAITrainerMemoryContext() {
  const memory = await loadAITrainerMemory();
  const exercises = Object.values(memory.exerciseMemory || {})
    .sort((a, b) => String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || "")))
    .slice(0, 10);

  const lines = ["AI Trainer memory:"];
  if (memory?.athlete?.name) {
    lines.push(`  Athlete: ${memory.athlete.name}${memory.athlete.id ? ` (id ${memory.athlete.id})` : ""}.`);
  }
  if (!exercises.length && !memory.events.length) {
    lines.push("  No durable coaching memory yet. Treat this as an early learning phase.");
    return lines.join("\n");
  }

  exercises.forEach((item) => {
    const cues = topEntries(item.commonCues, 2);
    const corrections = topEntries(item.commonCorrections, 2);
    lines.push(
      `  ${item.exerciseName}: ${item.observations || 0} observed set(s), last ${item.lastWeight || 0}kg x ${item.lastReps || 0}, best ${item.bestWeight || 0}kg x ${item.bestRepsAtBestWeight || 0}, avg form ${item.avgFormScore || "n/a"}/10.`
    );
    if (item.preferredRestSeconds > 0) lines.push(`    Typical rest: ~${item.preferredRestSeconds}s`);
    if (cues.length) lines.push(`    Useful cues: ${cues.join(" | ")}`);
    if (corrections.length) lines.push(`    Watch-outs: ${corrections.join(" | ")}`);
    if (item.unknownWeightCount > 0) lines.push(`    Load capture issue: ${item.unknownWeightCount} set(s) had unclear weight; ask/confirm load when camera cannot read it.`);
    if (item.safetyFlags > 0) lines.push(`    Safety flags: ${item.safetyFlags}; be conservative and cue setup carefully.`);
  });

  const recent = (memory.events || []).slice(0, 5);
  if (recent.length) {
    lines.push("  Recent coach events:");
    recent.forEach((event) => {
      lines.push(`    ${event.exerciseName || event.type}: ${event.weight || 0}kg x ${event.reps || 0}${event.cue ? `; cue ${event.cue}` : ""}`);
    });
  }

  return lines.join("\n");
}
