import { loadCardioLog } from "../components/cardio/cardioStorage";
import {
  getWaterForDate,
  loadNutritionLog,
  loadNutritionPlan,
  todayKey,
} from "../components/nutritionStore";
import { loadActiveWorkout, loadWorkoutLog } from "../components/workoutStore";
import { loadFastingState } from "./fastingStore";
import { computeStreak, isDoneToday, loadHabits } from "./habitStore";
import { QUALITY_LABELS, loadSleepLog, sleepStats } from "./sleepStore";
import { loadWeightLog } from "./weightStore";

function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

async function safeLoad(label, loader, fallback) {
  try {
    return await loader();
  } catch (e) {
    console.log(`[readinessEngine] ${label} failed`, e?.message || e);
    return fallback;
  }
}

function stamp(entry = {}) {
  const value =
    entry.finishedAt || entry.startedAt || entry.dateKey || entry.date || "";
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function isToday(value) {
  return String(value || "").slice(0, 10) === todayKey();
}

function nutritionTotals(items = []) {
  return arr(items).reduce(
    (acc, item) => {
      acc.calories += n(item?.calories, n(item?.kcal, n(item?.cal, 0)));
      acc.protein += n(item?.macros?.proteinG, n(item?.macros?.p, 0));
      acc.carbs += n(item?.macros?.carbsG, n(item?.macros?.c, 0));
      acc.fats += n(item?.macros?.fatsG, n(item?.macros?.f, 0));
      return acc;
    },
    { calories: 0, protein: 0, carbs: 0, fats: 0 }
  );
}

function factor(name, score, weight, detail = "") {
  return {
    name,
    score: clamp(Math.round(score)),
    weight,
    detail,
  };
}

function scoreSleep(sleepLog = []) {
  const stats = sleepStats ? sleepStats(sleepLog) : null;
  if (!stats) {
    return factor("Sleep", 70, 0.25, "No sleep logged yet.");
  }
  const avgHours = n(stats.avgHours, 0);
  const avgQuality = n(stats.avgQuality, 3);
  let score = 70;
  if (avgHours >= 8) score += 15;
  else if (avgHours >= 7) score += 8;
  else if (avgHours >= 6.5) score += 0;
  else if (avgHours >= 6) score -= 10;
  else score -= 22;
  if (avgQuality >= 4) score += 8;
  else if (avgQuality <= 2) score -= 10;
  const qualityLabel = QUALITY_LABELS?.[Math.round(avgQuality)] || "";
  return factor(
    "Sleep",
    score,
    0.25,
    `Average ${avgHours}h sleep, quality ${avgQuality}/5 ${qualityLabel}`.trim()
  );
}

function scoreTrainingLoad(workoutLog = [], cardioLog = []) {
  const now = Date.now();
  const weekAgo = now - 7 * 86400000;
  const twoDaysAgo = now - 2 * 86400000;
  const recentWorkouts = arr(workoutLog).filter((entry) => stamp(entry) >= weekAgo);
  const recentCardio = arr(cardioLog).filter((entry) => stamp(entry) >= weekAgo);
  const hardRecentWorkouts = arr(workoutLog).filter(
    (entry) => stamp(entry) >= twoDaysAgo
  );
  const recentCardioMinutes = recentCardio.reduce(
    (sum, entry) => sum + Math.round(n(entry?.durationS) / 60),
    0
  );
  let score = 82;
  if (recentWorkouts.length >= 6) score -= 20;
  else if (recentWorkouts.length >= 5) score -= 12;
  else if (recentWorkouts.length >= 3) score += 4;
  else if (recentWorkouts.length === 0) score -= 8;
  if (hardRecentWorkouts.length >= 3) score -= 12;
  if (recentCardioMinutes > 300) score -= 12;
  else if (recentCardioMinutes > 180) score -= 6;
  else if (recentCardioMinutes >= 60) score += 4;
  return factor(
    "Training load",
    score,
    0.2,
    `${recentWorkouts.length} workout(s), ${recentCardioMinutes} cardio minutes in the last 7 days.`
  );
}

function scoreNutrition(nutritionPlan, nutritionLog = [], waterMl = 0) {
  const totals = nutritionTotals(nutritionLog);
  const targetCalories = n(
    nutritionPlan?.targets?.calories,
    n(nutritionPlan?.calories, n(nutritionPlan?.kcal, 0))
  );
  const targetProtein = n(
    nutritionPlan?.targets?.macros?.proteinG,
    n(nutritionPlan?.macros?.proteinG, n(nutritionPlan?.macros?.p, 0))
  );
  const waterTarget = n(nutritionPlan?.waterTargetMl, 2500);
  let score = 72;
  if (targetProtein > 0) {
    const proteinRatio = totals.protein / targetProtein;
    if (proteinRatio >= 0.9) score += 12;
    else if (proteinRatio >= 0.7) score += 4;
    else score -= 10;
  }
  if (targetCalories > 0 && totals.calories > 0) {
    const calorieRatio = totals.calories / targetCalories;
    if (calorieRatio >= 0.75 && calorieRatio <= 1.15) score += 8;
    else if (calorieRatio > 1.3) score -= 12;
    else if (calorieRatio < 0.5) score -= 8;
  }
  if (waterTarget > 0) {
    const waterRatio = waterMl / waterTarget;
    if (waterRatio >= 0.75) score += 5;
    else if (waterRatio < 0.35) score -= 6;
  }
  return factor(
    "Nutrition",
    score,
    0.18,
    `${Math.round(totals.protein)}g protein, ${Math.round(totals.calories)} kcal, ${waterMl}ml water today.`
  );
}

function scoreHabits(habits = []) {
  const habitList = arr(habits);
  if (!habitList.length) {
    return factor("Habits", 70, 0.12, "No habits set yet.");
  }
  const done = habitList.filter(isDoneToday).length;
  const ratio = done / habitList.length;
  const bestStreak = Math.max(0, ...habitList.map((habit) => computeStreak(habit)));
  let score = 60 + ratio * 30;
  if (bestStreak >= 30) score += 8;
  else if (bestStreak >= 7) score += 4;
  return factor(
    "Habits",
    score,
    0.12,
    `${done}/${habitList.length} habit(s) complete today. Best streak: ${bestStreak} day(s).`
  );
}

function scoreFasting(fastingState) {
  const start =
    fastingState?.fastingStart ||
    fastingState?.startedAt ||
    fastingState?.start ||
    null;
  const goalHours = n(fastingState?.goalHours, 16);
  if (!start) {
    return factor("Fasting", 75, 0.08, "Not currently fasting.");
  }
  const elapsedHours = Math.max(
    0,
    (Date.now() - new Date(start).getTime()) / 3600000
  );
  let score = 78;
  if (elapsedHours >= goalHours) score += 5;
  else if (elapsedHours >= goalHours - 2) score += 2;
  if (elapsedHours > 22) score -= 8;
  return factor(
    "Fasting",
    score,
    0.08,
    `${elapsedHours.toFixed(1)}h into a ${goalHours}h fast.`
  );
}

function scoreWeightTrend(weightLog = []) {
  const log = arr(weightLog);
  if (log.length < 2) {
    return factor("Weight trend", 72, 0.07, "Not enough weight data yet.");
  }
  const recent = log.slice(0, 7);
  const latest = recent[0];
  const oldest = recent[recent.length - 1];
  const delta = n(latest?.kg, 0) - n(oldest?.kg, 0);
  let score = 75;
  if (Math.abs(delta) <= 1) score += 5;
  else if (delta > 2.5) score -= 8;
  else if (delta < -2.5) score -= 5;
  return factor(
    "Weight trend",
    score,
    0.05,
    `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}kg over ${recent.length} reading(s).`
  );
}

function scoreActiveWorkout(activeWorkout) {
  if (!activeWorkout?.session?.exercises?.length) {
    return factor("Live fatigue", 80, 0.05, "No active workout fatigue.");
  }
  const doneCount = Object.values(activeWorkout?.done || {}).reduce(
    (sum, doneMap) =>
      sum + Object.values(doneMap || {}).filter(Boolean).length,
    0
  );
  let totalSets = 0;
  arr(activeWorkout.session.exercises).forEach((exercise) => {
    const editedSets = activeWorkout?.sessionEdits?.[exercise?.id]?.sets;
    totalSets += arr(editedSets).length || arr(exercise?.sets).length;
  });
  const ratio = totalSets ? doneCount / totalSets : 0;
  const score = 82 - ratio * 25;
  return factor(
    "Live fatigue",
    score,
    0.05,
    `${doneCount}/${totalSets} active workout sets complete.`
  );
}

export function getReadinessLabel(score) {
  const s = n(score, 0);
  if (s >= 90) return "Peak";
  if (s >= 78) return "Good";
  if (s >= 65) return "Moderate";
  if (s >= 50) return "Low";
  return "Recover";
}

export function getReadinessRecommendation(score, factors = []) {
  const s = n(score, 0);
  const weakest = [...arr(factors)].sort((a, b) => n(a.score) - n(b.score))[0];
  if (s >= 90) {
    return "You look ready for a strong day. Push the main work, but still keep form tight.";
  }
  if (s >= 78) {
    return "Good readiness. Train as planned, but avoid turning every set into a max-effort battle.";
  }
  if (s >= 65) {
    return weakest
      ? `Moderate readiness. Keep the plan, but manage ${weakest.name.toLowerCase()} today.`
      : "Moderate readiness. Keep intensity sensible and focus on the main priorities.";
  }
  if (s >= 50) {
    return weakest
      ? `Low readiness. Reduce intensity and fix ${weakest.name.toLowerCase()} before adding more load.`
      : "Low readiness. Choose easier training, walking, mobility, or recovery work.";
  }
  return "Recovery day recommended. Focus on sleep, food, hydration, and light movement.";
}

export async function buildReadinessScore() {
  const dateKey = todayKey();
  const [
    sleepLog,
    workoutLog,
    cardioLog,
    nutritionPlan,
    nutritionLog,
    waterMl,
    habits,
    fastingState,
    weightLog,
    activeWorkout,
  ] = await Promise.all([
    safeLoad("loadSleepLog", loadSleepLog, []),
    safeLoad("loadWorkoutLog", loadWorkoutLog, []),
    safeLoad("loadCardioLog", loadCardioLog, []),
    safeLoad("loadNutritionPlan", loadNutritionPlan, null),
    safeLoad("loadNutritionLog", () => loadNutritionLog(dateKey), []),
    safeLoad("getWaterForDate", () => getWaterForDate(dateKey), 0),
    safeLoad("loadHabits", loadHabits, []),
    safeLoad("loadFastingState", loadFastingState, null),
    safeLoad("loadWeightLog", loadWeightLog, []),
    safeLoad("loadActiveWorkout", loadActiveWorkout, null),
  ]);

  const factors = [
    scoreSleep(sleepLog),
    scoreTrainingLoad(workoutLog, cardioLog),
    scoreNutrition(nutritionPlan, nutritionLog, waterMl),
    scoreHabits(habits),
    scoreFasting(fastingState),
    scoreWeightTrend(weightLog),
    scoreActiveWorkout(activeWorkout),
  ];

  const totalWeight =
    factors.reduce((sum, item) => sum + n(item.weight), 0) || 1;
  const score = clamp(
    Math.round(
      factors.reduce(
        (sum, item) => sum + n(item.score) * n(item.weight),
        0
      ) / totalWeight
    )
  );

  const label = getReadinessLabel(score);
  const recommendation = getReadinessRecommendation(score, factors);

  return {
    score,
    label,
    factors,
    recommendation,
    updatedAt: new Date().toISOString(),
  };
}

export default {
  buildReadinessScore,
  getReadinessLabel,
  getReadinessRecommendation,
};
