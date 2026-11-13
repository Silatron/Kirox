import {
    getFatigueScore,
    getRepDropRatio,
    parseCompletedReps,
    parseWeight,
    resolveSetLoad,
    scoreSetPerformance,
} from "./fatigueEngine";
import { getGoalProfile } from "./goalProfiles";

function withResolvedLoad(setLike) {
  if (!setLike) return setLike;
  const { weight, reps } = resolveSetLoad(setLike);
  return {
    ...setLike,
    // Coach math should use what was actually done, not only planned targets
    weight: weight || setLike.weight,
    reps: reps || setLike.reps,
    completedWeight: weight || setLike.completedWeight,
    completedReps: reps || setLike.completedReps,
  };
}

function getCompletedSets(sets, doneMap) {
  return sets
    .map((setLike, idx) => ({ ...withResolvedLoad(setLike), _idx: idx }))
    .filter((setLike) => !!doneMap?.[setLike._idx]);
}

function getPreviousCompletedSet(completedSets, currentSetIndex) {
  const earlier = completedSets.filter((s) => s._idx < currentSetIndex);
  if (!earlier.length) return null;
  return earlier[earlier.length - 1];
}

function getSnapshotBest(snapshot) {
  const pb = snapshot?.personalBest || {};
  const bestWeight = parseWeight(pb?.bestWeight);
  const bestReps = parseCompletedReps(pb?.bestRepsAtBestWeight);
  return {
    bestWeight,
    bestReps,
    score: bestWeight * Math.max(bestReps, 1),
  };
}

// Last session sets from snapshot
function getLastSessionSets(snapshot) {
  const sets = Array.isArray(snapshot?.lastSession?.sets) ? snapshot.lastSession.sets : [];
  const doneMap = snapshot?.lastSession?.done || {};
  return sets.filter((_, i) => !!doneMap[i]);
}

function fmt(weight, reps) {
  const w = parseWeight(weight);
  const r = parseCompletedReps(reps);
  if (w && r) return `${w}kg × ${r}`;
  if (w) return `${w}kg`;
  if (r) return `${r} reps`;
  return "no data";
}

function fmtVol(weight, reps) {
  const w = parseWeight(weight);
  const r = parseCompletedReps(reps);
  if (!w || !r) return null;
  return Math.round(w * r);
}

function repWord(reps) {
  return reps === 1 ? "rep" : "reps";
}

function ordinal(n) {
  if (n === 1) return "1st";
  if (n === 2) return "2nd";
  if (n === 3) return "3rd";
  return `${n}th`;
}

function nextIncrementSuggestion(weight, goal) {
  const w = parseWeight(weight);
  if (!w) return "2.5kg";
  const profile = getGoalProfile(goal);
  if (profile.key === "strength") return w >= 100 ? "5kg" : "2.5kg";
  return w >= 80 ? "2.5kg" : "2kg";
}

function normaliseText(value = "") {
  return String(value || "").toLowerCase();
}

function isAccessoryExercise(exercise = {}) {
  const text = normaliseText(`${exercise?.name || ""} ${exercise?.group || ""}`);
  return /(curl|pushdown|extension|raise|fly|calf|core|crunch|plank|rear delt|lateral|bicep|tricep)/.test(text);
}

function buildSupersetSuggestion({ exercise, nextExercise, fatigue, goal, setNum, totalSets }) {
  if (!nextExercise?.name || setNum < totalSets) return null;
  if ((fatigue?.score || 0) >= 60) return null;

  const currentText = normaliseText(`${exercise?.name || ""} ${exercise?.group || ""}`);
  const nextText = normaliseText(`${nextExercise?.name || ""} ${nextExercise?.group || ""}`);
  const bothAccessory = isAccessoryExercise(exercise) && isAccessoryExercise(nextExercise);

  const antagonistic =
    (currentText.includes("chest") && nextText.includes("back")) ||
    (currentText.includes("back") && nextText.includes("chest")) ||
    (currentText.includes("bicep") && nextText.includes("tricep")) ||
    (currentText.includes("tricep") && nextText.includes("bicep")) ||
    (currentText.includes("quad") && nextText.includes("ham")) ||
    (currentText.includes("ham") && nextText.includes("quad"));

  const lightPair =
    bothAccessory ||
    currentText.includes("core") ||
    nextText.includes("core") ||
    currentText.includes("calf") ||
    nextText.includes("calf");

  if (goal === "Strength" && !bothAccessory) return null;
  if (!antagonistic && !lightPair) return null;

  const detail = (fatigue?.score || 0) <= 35
    ? `Optional superset with ${nextExercise.name} if you want to move faster. Keep the transition short and rest 60 to 75 seconds after both moves.`
    : `Optional superset with ${nextExercise.name}, but only if recovery still feels good.`;

  return {
    type: "superset",
    partner: nextExercise.name,
    detail,
  };
}

function buildCoachResult({ status, message, action = null, secondaryAction = null, fatigue = { score: 0, level: "low" } }) {
  const fatigueScore = Number(fatigue?.score || 0);
  let needLevel = "low";

  if (status === "high_fatigue" || status === "under_target" || fatigueScore >= 70) {
    needLevel = "high";
  } else if (status === "fatigue_rising" || status === "waiting_input" || fatigueScore >= 35) {
    needLevel = "moderate";
  }

  return {
    status,
    message,
    action,
    secondaryAction,
    fatigue,
    needLevel,
    needLabel: needLevel === "high" ? "High need" : needLevel === "moderate" ? "Moderate need" : "Low need",
  };
}

export function evaluateSet({
  goal = "Build muscle",
  exercise,
  sets = [],
  doneMap = {},
  setIndex = 0,
  snapshot = null,
  nextExercise = null,
  actualRestSeconds = null,
}) {
  const profile = getGoalProfile(goal);
  const currentSet = withResolvedLoad(sets[setIndex]);
  const totalSets = sets.length;
  const setNum = setIndex + 1;

  if (!currentSet) {
    return buildCoachResult({
      status: "idle",
      message: "No set data found.",
      action: null,
      fatigue: { score: 0, level: "low" },
    });
  }

  const completedSets = getCompletedSets(sets, doneMap);
  const previousSet = getPreviousCompletedSet(completedSets, setIndex);

  const currentScore = scoreSetPerformance(currentSet);
  const previousScore = scoreSetPerformance(previousSet);
  const dropRatio = getRepDropRatio(previousScore, currentScore);

  const restTarget = Number(currentSet?.rest) || 75;
  const actualRest = Number.isFinite(Number(actualRestSeconds)) && Number(actualRestSeconds) > 0
    ? Number(actualRestSeconds)
    : restTarget;

  const fatigue = getFatigueScore({
    completedSets: completedSets.length,
    dropRatio,
    restTarget,
    actualRest,
    fatiguePerSet: profile.fatiguePerSet,
  });

  const currentWeight = parseWeight(currentSet?.completedWeight ?? currentSet?.weight);
  const currentReps = parseCompletedReps(currentSet?.completedReps ?? currentSet?.reps);
  const vol = fmtVol(currentSet?.completedWeight ?? currentSet?.weight, currentSet?.completedReps ?? currentSet?.reps);
  const snapshotBest = getSnapshotBest(snapshot);
  const lastSets = getLastSessionSets(snapshot).map(withResolvedLoad);
  const lastSetAtSameIndex = lastSets[setIndex] || lastSets[Math.min(setIndex, lastSets.length - 1)];
  const supersetSuggestion = buildSupersetSuggestion({
    exercise,
    nextExercise,
    fatigue,
    goal,
    setNum,
    totalSets,
  });

  if (!currentWeight && !currentReps) {
    const lastResolved = withResolvedLoad(lastSetAtSameIndex);
    const hint = lastResolved
      ? ` Last session set ${setNum} was ${fmt(lastResolved.completedWeight ?? lastResolved.weight, lastResolved.completedReps ?? lastResolved.reps)}.`
      : "";
    return buildCoachResult({
      status: "waiting_input",
      message: `Enter your weight and reps.${hint}`,
      action: null,
      fatigue,
    });
  }

  const lastResolved = withResolvedLoad(lastSetAtSameIndex);
  const lastW = parseWeight(lastResolved?.completedWeight ?? lastResolved?.weight);
  const lastR = parseCompletedReps(lastResolved?.completedReps ?? lastResolved?.reps);
  const lastSetScore = lastW && lastR ? lastW * lastR : 0;
  const vsLast = lastSetScore > 0 ? currentScore - lastSetScore : null;

  const prevResolved = withResolvedLoad(previousSet);
  const prevW = parseWeight(prevResolved?.completedWeight ?? prevResolved?.weight);
  const prevR = parseCompletedReps(prevResolved?.completedReps ?? prevResolved?.reps);
  const increment = parseFloat(nextIncrementSuggestion(currentWeight || currentSet?.weight, goal));
  const improvedLoadAndReps = !!previousSet && currentWeight > prevW && currentReps >= prevR && currentWeight > 0;
  const improvedRepsSameLoad = !!previousSet && currentWeight === prevW && currentReps > prevR && currentReps > 0;
  const heavierButStable = !!previousSet && currentWeight > prevW && currentReps >= Math.max(1, prevR - 1) && currentWeight > 0;

  // Prefer completed load/reps for spoken feedback; fall back to planned targets
  const doneFmt = (setLike) =>
    fmt(setLike?.completedWeight ?? setLike?.weight, setLike?.completedReps ?? setLike?.reps);

  if (snapshotBest.score > 0 && currentScore > snapshotBest.score * profile.increaseWeightThreshold) {
    const pbLine = snapshotBest.bestWeight && snapshotBest.bestReps
      ? ` Your previous best was ${snapshotBest.bestWeight}kg × ${snapshotBest.bestReps}.`
      : "";
    const volLine = vol ? ` (${vol} kg volume)` : "";
    return buildCoachResult({
      status: "progressing",
      message: `New best — ${doneFmt(currentSet)}${volLine}.${pbLine} ${setNum < totalSets ? `Next set: stay here if you want a cleaner repeat, or add ${increment}kg if bar speed still feels sharp.` : `Bank that and start slightly heavier next workout.`}`,
      action: { type: "weight", mode: "hold_or_increase", amountKg: increment, targetWeightKg: currentWeight, targetReps: currentReps },
      secondaryAction: supersetSuggestion,
      fatigue,
    });
  }

  if (improvedLoadAndReps) {
    return buildCoachResult({
      status: "progressing",
      message: `${doneFmt(currentSet)} beat your last set ${doneFmt(previousSet)}. Strong jump. ${setNum < totalSets ? `Next set: hold ${currentWeight}kg and aim to match ${currentReps} reps before pushing again.` : `Log that as the new benchmark and consider another ${increment}kg next workout if recovery is good.`}`,
      action: { type: "target", mode: "hold", targetWeightKg: currentWeight, targetReps: currentReps },
      secondaryAction: supersetSuggestion,
      fatigue,
    });
  }

  if (improvedRepsSameLoad) {
    return buildCoachResult({
      status: "progressing",
      message: `You added ${currentReps - prevR} ${repWord(currentReps - prevR)} at the same load. Nice progression. ${setNum < totalSets ? `Next set: stay at ${currentWeight || "this"}${currentWeight ? "kg" : " load"} and try to repeat it.` : `If that felt clean, go up ${increment}kg next time.`}`,
      action: { type: "target", mode: "hold", targetWeightKg: currentWeight, targetReps: currentReps },
      secondaryAction: supersetSuggestion,
      fatigue,
    });
  }

  if (heavierButStable) {
    return buildCoachResult({
      status: "progressing",
      message: `Good load increase from ${doneFmt(previousSet)} to ${doneFmt(currentSet)}. ${setNum < totalSets ? `For the next set, keep the same weight and aim for ${Math.max(currentReps, prevR)} reps.` : `That is a solid upward step for this exercise.`}`,
      action: { type: "target", mode: "hold", targetWeightKg: currentWeight, targetReps: Math.max(currentReps, prevR || currentReps) },
      secondaryAction: supersetSuggestion,
      fatigue,
    });
  }

  if (previousSet && dropRatio >= profile.extraRestThreshold) {
    const prevFmt = doneFmt(previousSet);
    const dropPct = Math.round(dropRatio * 100);
    const extraRest = profile.defaultRestAdd;
    return buildCoachResult({
      status: "fatigue_rising",
      message: `Volume dropped ${dropPct}% from set ${setNum - 1 || 1} (${prevFmt}) to ${doneFmt(currentSet)}. Take an extra ${extraRest}s rest before set ${setNum + 1}${setNum < totalSets ? ` — you still have ${totalSets - setNum} to go.` : "."}`,
      action: { type: "rest", secondsToAdd: extraRest },
      fatigue,
    });
  }

  if (previousScore > 0 && currentScore <= previousScore * profile.reduceWeightThreshold) {
    const prevFmt = doneFmt(previousSet);
    const dropKg = currentWeight >= 5 ? Math.round(currentWeight * 0.05 / 2.5) * 2.5 : 2.5;
    return buildCoachResult({
      status: "under_target",
      message: `${doneFmt(currentSet)} is a big drop from ${prevFmt}. Consider reducing to ${Math.max(0, currentWeight - dropKg)}kg on the next set and hitting cleaner reps.`,
      action: { type: "weight", mode: "decrease", amountKg: dropKg },
      fatigue,
    });
  }

  if (fatigue.score >= 70) {
    const cutLine = setNum < totalSets
      ? ` Think about cutting the last set if quality is slipping.`
      : " Good discipline to finish strong.";
    return buildCoachResult({
      status: "high_fatigue",
      message: `${setNum} of ${totalSets} sets done, fatigue is ${fatigue.level}. ${doneFmt(currentSet)} logged.${cutLine}`,
      action: { type: "volume", mode: "consider_reduce" },
      fatigue,
    });
  }

  const lines = [];
  lines.push(`Set ${setNum}/${totalSets}: ${doneFmt(currentSet)}${vol ? ` — ${vol}kg volume` : ""}.`);

  if (vsLast !== null) {
    if (vsLast > 0) {
      const pct = Math.round((vsLast / lastSetScore) * 100);
      lines.push(`That is +${Math.round(vsLast)}kg volume (+${pct}%) versus last session's same set.`);
    } else if (vsLast < 0) {
      const pct = Math.round((Math.abs(vsLast) / lastSetScore) * 100);
      lines.push(`Slightly below last session's same set by ${pct}%. Stay tidy and keep pushing.`);
    } else {
      lines.push(`Matches last session exactly — consistent work.`);
    }
  }

  if (setNum < totalSets) {
    if (previousSet && prevW === currentWeight && prevR === currentReps) {
      lines.push(`Next set: repeat ${currentWeight || "this"}${currentWeight ? "kg" : " load"} and try to own it again.`);
    } else {
      lines.push(`Next set: aim to hit ${currentWeight || "this"}${currentWeight ? "kg" : " load"}${currentReps ? ` × ${currentReps}` : ""} again.`);
    }
  } else if (snapshotBest.bestWeight && currentWeight > snapshotBest.bestWeight) {
    lines.push(`Finished stronger than last time — your best weight is up.`);
  } else {
    lines.push(`All ${totalSets} sets complete. Good session.`);
  }

  if (supersetSuggestion?.detail) {
    lines.push(supersetSuggestion.detail);
  }

  return buildCoachResult({
    status: "on_track",
    message: lines.join(" "),
    action: { type: "target", mode: "hold", targetWeightKg: currentWeight, targetReps: currentReps },
    secondaryAction: supersetSuggestion,
    fatigue,
  });
}
