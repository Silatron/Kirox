export function parseWeight(value) {
  const n = parseFloat(String(value ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function parseCompletedReps(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return 0;

  if (/^\d+$/.test(raw)) return Number(raw);

  const rangeMatch = raw.match(/^(\d+)\s*-\s*(\d+)$/);
  if (rangeMatch) return Number(rangeMatch[1]);

  const first = parseInt(raw, 10);
  return Number.isFinite(first) ? first : 0;
}

/** Prefer live completed values over planned targets. */
export function resolveSetLoad(setLike = {}) {
  const weight = parseWeight(
    setLike?.completedWeight !== undefined && setLike?.completedWeight !== "" && setLike?.completedWeight != null
      ? setLike.completedWeight
      : setLike?.weight
  );
  const reps = parseCompletedReps(
    setLike?.completedReps !== undefined && setLike?.completedReps !== "" && setLike?.completedReps != null
      ? setLike.completedReps
      : setLike?.reps
  );
  return { weight, reps };
}

export function scoreSetPerformance(setLike) {
  const { weight, reps } = resolveSetLoad(setLike);
  return reps * Math.max(weight, 1);
}

export function getRepDropRatio(previousScore, currentScore) {
  if (!previousScore || previousScore <= 0) return 0;
  const drop = previousScore - currentScore;
  if (drop <= 0) return 0;
  return drop / previousScore;
}

export function getFatigueScore({
  completedSets = 0,
  dropRatio = 0,
  restTarget = 75,
  actualRest = 75,
  fatiguePerSet = 8,
}) {
  let score = 0;

  score += completedSets * fatiguePerSet;
  score += Math.round(dropRatio * 100);

  if (actualRest < restTarget) {
    score += Math.min(15, restTarget - actualRest);
  }

  if (actualRest > restTarget + 30) {
    score -= 5;
  }

  score = Math.max(0, Math.min(100, score));

  let level = "low";
  if (score >= 35) level = "moderate";
  if (score >= 60) level = "high";
  if (score >= 80) level = "very high";

  return {
    score,
    level,
  };
}