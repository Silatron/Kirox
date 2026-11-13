import { loadCardioLog } from "../components/cardio/cardioStorage";
import {
    getWaterForDate,
    loadNutritionLog,
    loadNutritionPlan,
    todayKey,
} from "../components/nutritionStore";
import { getTodosForDate, loadTodos } from "../components/todoStore";
import { loadWorkoutLog } from "../components/workoutStore";
import {
    buildDailyGoalActions,
    calculateGoalProgress,
    getPrimaryGoal,
} from "./goalEngine";
import { computeStreak, isDoneOnDate, loadHabits } from "./habitStore";
import { buildReadinessScore } from "./readinessEngine";
import { loadSleepLog } from "./sleepStore";
import { loadWeightLog } from "./weightStore";

function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function toDateKey(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDays(date, amount) {
  const d = new Date(date);
  d.setDate(d.getDate() + amount);
  return d;
}

function startOfWeek(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay();
  const diff = day === 0 ? 6 : day - 1;
  d.setDate(d.getDate() - diff);
  return d;
}

function endOfWeek(date = new Date()) {
  const start = startOfWeek(date);
  const end = addDays(start, 6);
  end.setHours(23, 59, 59, 999);
  return end;
}

function buildWeekKeys(date = new Date()) {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(start, i);
    return {
      key: toDateKey(d),
      date: d,
      label: d.toLocaleDateString(undefined, { weekday: "short" }),
    };
  });
}

function stamp(entry = {}) {
  const value =
    entry.finishedAt || entry.startedAt || entry.dateKey || entry.date || "";
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function inRange(entry, start, end) {
  const t = stamp(entry);
  return t >= start.getTime() && t <= end.getTime();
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

async function safeLoad(label, loader, fallback) {
  try {
    return await loader();
  } catch (e) {
    console.log(`[weeklyReviewEngine] ${label} failed`, e?.message || e);
    return fallback;
  }
}

async function buildNutritionWeek(weekKeys) {
  const plan = await safeLoad("loadNutritionPlan", loadNutritionPlan, null);

  const targetCalories = n(
    plan?.targets?.calories,
    n(plan?.calories, n(plan?.kcal, 0))
  );

  const targetProtein = n(
    plan?.targets?.macros?.proteinG,
    n(plan?.macros?.proteinG, n(plan?.macros?.p, 0))
  );

  const dayResults = [];

  for (const day of weekKeys) {
    const [items, waterMl] = await Promise.all([
      safeLoad(
        `loadNutritionLog ${day.key}`,
        () => loadNutritionLog(day.key),
        []
      ),
      safeLoad(
        `getWaterForDate ${day.key}`,
        () => getWaterForDate(day.key),
        0
      ),
    ]);

    const totals = nutritionTotals(items);

    dayResults.push({
      dateKey: day.key,
      label: day.label,
      logged: arr(items).length > 0,
      itemCount: arr(items).length,
      waterMl: n(waterMl, 0),
      ...totals,
    });
  }

  const loggedDays = dayResults.filter((d) => d.logged);

  const avgCalories = loggedDays.length
    ? Math.round(
        loggedDays.reduce((sum, d) => sum + d.calories, 0) / loggedDays.length
      )
    : 0;

  const avgProtein = loggedDays.length
    ? Math.round(
        loggedDays.reduce((sum, d) => sum + d.protein, 0) / loggedDays.length
      )
    : 0;

  const proteinHitDays = targetProtein
    ? dayResults.filter((d) => d.protein >= targetProtein * 0.9).length
    : 0;

  const calorieOnTrackDays = targetCalories
    ? dayResults.filter(
        (d) =>
          d.logged &&
          d.calories >= targetCalories * 0.75 &&
          d.calories <= targetCalories * 1.15
      ).length
    : 0;

  const waterAvg = Math.round(
    dayResults.reduce((sum, d) => sum + n(d.waterMl), 0) /
      Math.max(1, dayResults.length)
  );

  return {
    targetCalories,
    targetProtein,
    days: dayResults,
    loggedDays: loggedDays.length,
    avgCalories,
    avgProtein,
    proteinHitDays,
    calorieOnTrackDays,
    waterAvg,
  };
}

function buildWorkoutWeek(workoutLog, weekKeys, start, end) {
  const workouts = arr(workoutLog).filter((entry) =>
    inRange(entry, start, end)
  );

  const dayResults = weekKeys.map((day) => {
    const entries = workouts.filter((entry) => {
      const key =
        cleanText(entry?.dateKey) ||
        cleanText(entry?.finishedAt).slice(0, 10) ||
        cleanText(entry?.startedAt).slice(0, 10);
      return key === day.key;
    });

    return {
      dateKey: day.key,
      label: day.label,
      count: entries.length,
      entries,
    };
  });

  const volume = workouts.reduce((sum, entry) => {
    const exercises = arr(entry?.session?.exercises);
    const entryVol = exercises.reduce((exSum, exercise) => {
      const sets = arr(exercise?.sets);
      return (
        exSum +
        sets.reduce((setSum, set) => {
          const weight = n(set?.weight, 0);
          const reps = n(String(set?.reps || "").split("-")[0], 0);
          return setSum + weight * reps;
        }, 0)
      );
    }, 0);
    return sum + entryVol;
  }, 0);

  return {
    workouts,
    days: dayResults,
    completed: workouts.length,
    volume: Math.round(volume),
  };
}

function buildCardioWeek(cardioLog, weekKeys, start, end) {
  const sessions = arr(cardioLog).filter((entry) =>
    inRange(entry, start, end)
  );

  const minutes = sessions.reduce(
    (sum, entry) => sum + Math.round(n(entry?.durationS) / 60),
    0
  );

  const distanceKm =
    sessions.reduce((sum, entry) => sum + n(entry?.distanceM, 0), 0) / 1000;

  const dayResults = weekKeys.map((day) => {
    const entries = sessions.filter((entry) => {
      const key =
        cleanText(entry?.dateKey) ||
        cleanText(entry?.startedAt).slice(0, 10) ||
        cleanText(entry?.finishedAt).slice(0, 10);
      return key === day.key;
    });

    return {
      dateKey: day.key,
      label: day.label,
      count: entries.length,
      minutes: entries.reduce(
        (sum, entry) => sum + Math.round(n(entry?.durationS) / 60),
        0
      ),
      entries,
    };
  });

  return {
    sessions,
    days: dayResults,
    count: sessions.length,
    minutes,
    distanceKm: Math.round(distanceKm * 10) / 10,
  };
}

function buildSleepWeek(sleepLog, weekKeys) {
  const days = weekKeys.map((day) => {
    const entry = arr(sleepLog).find((item) => {
      const key = cleanText(item?.date) || cleanText(item?.dateKey);
      return key === day.key;
    });

    const hours = n(
      entry?.hours,
      n(entry?.durationH, n(entry?.duration, 0))
    );
    const quality = n(entry?.quality, 0);

    return {
      dateKey: day.key,
      label: day.label,
      logged: !!entry,
      hours,
      quality,
    };
  });

  const logged = days.filter((d) => d.logged);

  const avgHours = logged.length
    ? Math.round(
        (logged.reduce((sum, d) => sum + d.hours, 0) / logged.length) * 10
      ) / 10
    : 0;

  const avgQuality = logged.length
    ? Math.round(
        (logged.reduce((sum, d) => sum + d.quality, 0) / logged.length) * 10
      ) / 10
    : 0;

  return {
    days,
    loggedDays: logged.length,
    avgHours,
    avgQuality,
  };
}

function buildHabitWeek(habits, weekKeys) {
  const habitList = arr(habits);

  if (!habitList.length) {
    return {
      totalHabits: 0,
      completions: 0,
      possible: 0,
      completionRate: 0,
      bestStreak: 0,
      days: weekKeys.map((day) => ({
        dateKey: day.key,
        label: day.label,
        done: 0,
        total: 0,
      })),
    };
  }

  const days = weekKeys.map((day) => {
    const done = habitList.filter((habit) =>
      isDoneOnDate(habit, day.key)
    ).length;
    return {
      dateKey: day.key,
      label: day.label,
      done,
      total: habitList.length,
    };
  });

  const possible = habitList.length * weekKeys.length;
  const completions = days.reduce((sum, day) => sum + day.done, 0);
  const completionRate = possible
    ? Math.round((completions / possible) * 100)
    : 0;
  const bestStreak = Math.max(
    0,
    ...habitList.map((habit) => computeStreak(habit))
  );

  return {
    totalHabits: habitList.length,
    completions,
    possible,
    completionRate,
    bestStreak,
    days,
  };
}

function buildTaskWeek(todos, weekKeys) {
  const days = weekKeys.map((day) => {
    const items = getTodosForDate(todos, day.key, { includeDone: true });
    const done = arr(items).filter(
      (todo) => todo.done || todo.doneAt || todo.completedDates?.[day.key]
    ).length;

    return {
      dateKey: day.key,
      label: day.label,
      total: arr(items).length,
      done,
      open: Math.max(0, arr(items).length - done),
    };
  });

  const total = days.reduce((sum, day) => sum + day.total, 0);
  const done = days.reduce((sum, day) => sum + day.done, 0);
  const completionRate = total ? Math.round((done / total) * 100) : 0;

  return {
    days,
    total,
    done,
    open: Math.max(0, total - done),
    completionRate,
  };
}

function buildWeightWeek(weightLog, start, end) {
  const entries = arr(weightLog)
    .filter((entry) => {
      const t = new Date(entry?.date || entry?.loggedAt || "").getTime();
      return Number.isFinite(t) && t >= start.getTime() && t <= end.getTime();
    })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const latest = arr(weightLog)[0] || null;

  if (entries.length >= 2) {
    const first = entries[0];
    const last = entries[entries.length - 1];
    const delta = n(last.kg, 0) - n(first.kg, 0);

    return {
      entries,
      latestKg: latest?.kg ?? last.kg,
      deltaKg: Math.round(delta * 10) / 10,
      summary: `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}kg this week`,
    };
  }

  return {
    entries,
    latestKg: latest?.kg ?? null,
    deltaKg: null,
    summary: latest?.kg
      ? `Latest weight ${latest.kg}kg`
      : "No weight logged this week",
  };
}

function scoreWeek({ nutrition, workout, cardio, sleep, habits, tasks }) {
  let score = 50;

  if (workout.completed >= 4) score += 15;
  else if (workout.completed >= 3) score += 10;
  else if (workout.completed >= 2) score += 5;
  else if (workout.completed === 0) score -= 8;

  if (nutrition.loggedDays >= 6) score += 12;
  else if (nutrition.loggedDays >= 4) score += 8;
  else if (nutrition.loggedDays >= 2) score += 3;

  if (nutrition.targetProtein > 0) {
    if (nutrition.proteinHitDays >= 5) score += 10;
    else if (nutrition.proteinHitDays >= 3) score += 5;
    else score -= 5;
  }

  if (cardio.minutes >= 120) score += 8;
  else if (cardio.minutes >= 60) score += 4;

  if (sleep.avgHours >= 7.5) score += 10;
  else if (sleep.avgHours >= 6.5) score += 4;
  else if (sleep.loggedDays > 0) score -= 8;

  if (habits.completionRate >= 80) score += 8;
  else if (habits.completionRate >= 50) score += 4;

  if (tasks.total > 0) {
    if (tasks.completionRate >= 80) score += 6;
    else if (tasks.completionRate < 40) score -= 4;
  }

  return clamp(score);
}

function buildHighlights({
  nutrition,
  workout,
  cardio,
  sleep,
  habits,
  tasks,
  weight,
}) {
  const highlights = [];

  if (workout.completed >= 4) {
    highlights.push(
      `Strong training week with ${workout.completed} workouts completed.`
    );
  } else if (workout.completed > 0) {
    highlights.push(
      `${workout.completed} workout${workout.completed === 1 ? "" : "s"} completed.`
    );
  }

  if (nutrition.proteinHitDays >= 4) {
    highlights.push(
      `Protein target was hit on ${nutrition.proteinHitDays} days.`
    );
  }

  if (nutrition.loggedDays >= 5) {
    highlights.push(`Food was logged on ${nutrition.loggedDays} days.`);
  }

  if (cardio.minutes >= 60) {
    highlights.push(`${cardio.minutes} minutes of cardio logged.`);
  }

  if (sleep.avgHours >= 7) {
    highlights.push(`Sleep averaged ${sleep.avgHours} hours.`);
  }

  if (habits.completionRate >= 70) {
    highlights.push(`Habit completion was ${habits.completionRate}%.`);
  }

  if (tasks.total > 0 && tasks.completionRate >= 70) {
    highlights.push(`Planner completion was ${tasks.completionRate}%.`);
  }

  if (weight.deltaKg != null && weight.deltaKg < 0) {
    highlights.push(
      `Weight moved down ${Math.abs(weight.deltaKg).toFixed(1)}kg this week.`
    );
  }

  return highlights.slice(0, 5);
}

function buildRisks({ nutrition, workout, cardio, sleep, habits, tasks }) {
  const risks = [];

  if (workout.completed <= 1) {
    risks.push("Training frequency was low.");
  }

  if (nutrition.loggedDays <= 2) {
    risks.push(
      "Nutrition tracking was light, so coaching accuracy drops."
    );
  }

  if (nutrition.targetProtein > 0 && nutrition.proteinHitDays <= 2) {
    risks.push("Protein target was missed on most days.");
  }

  if (sleep.loggedDays > 0 && sleep.avgHours < 6.5) {
    risks.push("Sleep is likely limiting recovery.");
  }

  if (cardio.minutes === 0) {
    risks.push("No cardio or movement sessions were logged.");
  }

  if (habits.totalHabits > 0 && habits.completionRate < 50) {
    risks.push("Habit completion slipped below 50%.");
  }

  if (tasks.total > 0 && tasks.completionRate < 50) {
    risks.push("Planner tasks are piling up.");
  }

  return risks.slice(0, 5);
}

function buildNextFocus({
  nutrition,
  workout,
  cardio,
  sleep,
  habits,
  tasks,
  goal,
}) {
  if (sleep.loggedDays > 0 && sleep.avgHours < 6.5) {
    return {
      title: "Protect sleep",
      detail:
        "Sleep is the biggest recovery lever. Aim for a consistent bedtime this week.",
      source: "sleep",
    };
  }

  if (nutrition.targetProtein > 0 && nutrition.proteinHitDays <= 3) {
    return {
      title: "Hit protein early",
      detail:
        "Make breakfast or lunch protein-heavy so the evening does not become a rescue mission.",
      source: "nutrition",
    };
  }

  if (
    workout.completed <= 2 &&
    (goal?.domain === "health" || goal?.domain === "fitness")
  ) {
    return {
      title: "Lock in training days",
      detail: "Schedule your workouts before the week gets noisy.",
      source: "workout",
    };
  }

  if (
    cardio.minutes < 60 &&
    (goal?.domain === "health" || goal?.domain === "fitness")
  ) {
    return {
      title: "Add easy movement",
      detail:
        "Two short walks will lift the week without smashing recovery.",
      source: "cardio",
    };
  }

  if (habits.totalHabits > 0 && habits.completionRate < 70) {
    return {
      title: "Simplify habits",
      detail:
        "Pick one habit to win daily instead of trying to perfect everything.",
      source: "habits",
    };
  }

  if (tasks.total > 0 && tasks.completionRate < 70) {
    return {
      title: "Reduce task friction",
      detail:
        "Choose the three tasks that actually move your primary goal forward.",
      source: "planner",
    };
  }

  return {
    title: "Stay the course",
    detail:
      "The week is tracking well. Keep the same structure and make one small upgrade.",
    source: "general",
  };
}

function buildRecommendedActions(context = {}) {
  const { nextFocus = {}, nutrition = {}, workout = {}, score = 50, goal = null, goalProgress = null } = context;
  const source = nextFocus.source || "general";
  const targetProtein = n(nutrition.targetProtein, 0);
  const avgProtein = n(nutrition.avgProtein, 0);
  const proteinHitDays = n(nutrition.proteinHitDays, 0);
  const loggedDays = n(nutrition.loggedDays, 0);
  const completedWorkouts = n(workout.completed, 0);
  const volume = n(workout.volume, 0);
  const progPct = goalProgress?.percent ?? null;
  const goalTitle = goal?.title || "your main goal";

  switch (source) {
    case "sleep":
      return [
        `Lock in a consistent bedtime — aim for ${Math.round(n(nutrition.avgHours || 7, 7) + 0.5)}h+ every night this week.`,
        "Protect the final hour before bed (no hard tasks). Use Kirox wind-down reminders.",
        "Track sleep quality daily — recovery is your biggest lever right now.",
      ];
    case "nutrition":
      if (targetProtein > 0 && proteinHitDays <= 3) {
        return [
          `You only hit ${proteinHitDays} protein days (avg ${avgProtein}g vs ${targetProtein}g target). Start every day with 35-40g+ at breakfast.`,
          `Add a reliable high-protein snack to the shopping list to close evening gaps.`,
          `Log food by mid-afternoon so you can adjust before dinner — this alone can lift your score 10+ points.`,
        ];
      }
      return [
        `Build on your ${proteinHitDays} protein hit days — target ${targetProtein}g every day with strong breakfasts.`,
        `Add one high-protein staple (e.g. Greek yogurt / eggs / whey) to this week's shopping list.`,
        `Keep logging — consistency here directly moves ${goalTitle}.`,
      ];
    case "workout":
      const volNote = volume > 500 ? ` (${volume}kg volume)` : "";
      return [
        `Only ${completedWorkouts} workouts last week${volNote}. Schedule the next ${Math.max(3, completedWorkouts + 1)} sessions in the planner today.`,
        `Make the first workout of the week non-negotiable and keep it simple.`,
        `Use your readiness score to adjust intensity rather than skip.`,
      ];
    case "cardio":
      return [
        `Add two 20-30 minute easy walks or cardio sessions — this is the easiest way to boost recovery and energy.`,
        `Keep cardio light unless readiness is high.`,
        `Repeat the same route to build a useful trend in the app.`,
      ];
    case "habits":
      return [
        `Pick your single highest-leverage habit and win it daily for the next 7 days.`,
        `Set a reminder for the easiest time of day — reduce friction.`,
        `Do not add new habits until this one is automatic.`,
      ];
    case "planner":
      const progNote = progPct != null ? ` (currently at ${progPct}% on ${goalTitle})` : "";
      return [
        `Choose your top 3 priority tasks for Monday${progNote}.`,
        `Move or delete low-value tasks that don't serve ${goalTitle}.`,
        `Link every task to your primary goal where possible.`,
      ];
    default:
      return [
        `Protect what worked last week and add one small upgrade on ${nextFocus.title}.`,
        `Review your readiness daily and adjust accordingly.`,
        `Run the weekly review again in 7 days to stay on track.`,
      ];
  }
}

function buildReviewNarrative(review = {}) {
  const {
    score = 0,
    label = "",
    goal = null,
    highlights = [],
    risks = [],
    nextFocus = {},
    nutrition = {},
    workout = {},
    goalProgress = null,
    weekLabel = "",
  } = review;

  const parts = [];
  parts.push(`Week of ${weekLabel} scored **${score}/100 (${label})**.`);

  if (goal?.title) {
    const prog = goalProgress?.percent != null ? ` ${goalProgress.percent}% toward completion.` : "";
    parts.push(`Primary goal: **${goal.title}**${prog}`);
  }

  if (highlights.length) {
    parts.push(`✅ Standouts: ${highlights.slice(0, 3).join(" ")}`);
  }
  if (risks.length) {
    parts.push(`⚠️ Watch-outs: ${risks.slice(0, 3).join(" ")}`);
  }
  if (nextFocus?.title) {
    parts.push(` Next focus: **${nextFocus.title}** — ${nextFocus.detail}`);
  }

  // Coach tone
  if (score < 55) {
    parts.push("Tough week, but momentum can return quickly. Nail the next focus daily — small consistent wins compound fast.");
  } else if (score >= 85) {
    parts.push("Outstanding week. Protect this system and raise one bar slightly higher.");
  } else if (score >= 70) {
    parts.push("Solid foundation. One focused upgrade on the priority area will push you into the excellent zone.");
  } else {
    parts.push("Clear levers showing. Focus hard on the nextFocus item for 5-6 days and you'll see the score move meaningfully.");
  }

  return parts.join("\n\n");
}

// New helper for planner (returns simple task objects that goalPlannerEngine can turn into real todos)
export function buildReviewDrivenTasks(review = {}, goal = null) {
  const tasks = [];
  const { nextFocus = {}, recommendedActions = [], score = 50, risks = [] } = review;

  // Turn the rich recommended actions into planner tasks
  recommendedActions.forEach((action, i) => {
    tasks.push({
      title: action,
      notes: `From weekly review (${nextFocus.title}). Score was ${score}.`,
      priority: i < 2 ? "high" : "medium",
      source: "weekly_review",
    });
  });

  // Add one compensatory task for major risks
  if (risks.some(r => r.includes("sleep") || r.includes("recovery"))) {
    tasks.push({
      title: "Protect recovery - earlier bedtime",
      notes: "Weekly review flagged sleep/recovery as limiter",
      source: "weekly_review",
    });
  }

  return tasks;
}

function weekLabel(start, end) {
  const startText = start.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
  const endText = end.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
  return `${startText} to ${endText}`;
}

export async function buildWeeklyReview(date = new Date()) {
  const start = startOfWeek(date);
  const end = endOfWeek(date);
  const weekKeys = buildWeekKeys(date);

  const [
    goal,
    readiness,
    workoutLog,
    cardioLog,
    sleepLog,
    habits,
    todos,
    weightLog,
    nutrition,
    dailyActions,
  ] = await Promise.all([
    safeLoad("getPrimaryGoal", getPrimaryGoal, null),
    safeLoad("buildReadinessScore", buildReadinessScore, null),
    safeLoad("loadWorkoutLog", loadWorkoutLog, []),
    safeLoad("loadCardioLog", loadCardioLog, []),
    safeLoad("loadSleepLog", loadSleepLog, []),
    safeLoad("loadHabits", loadHabits, []),
    safeLoad("loadTodos", loadTodos, []),
    safeLoad("loadWeightLog", loadWeightLog, []),
    buildNutritionWeek(weekKeys),
    safeLoad(
      "buildDailyGoalActions",
      () => buildDailyGoalActions(todayKey()),
      []
    ),
  ]);

  const workout = buildWorkoutWeek(workoutLog, weekKeys, start, end);
  const cardio = buildCardioWeek(cardioLog, weekKeys, start, end);
  const sleep = buildSleepWeek(sleepLog, weekKeys);
  const habitWeek = buildHabitWeek(habits, weekKeys);
  const taskWeek = buildTaskWeek(todos, weekKeys);
  const weight = buildWeightWeek(weightLog, start, end);

  const latestWeightKg =
    weight.latestKg != null ? Number(weight.latestKg) : null;
  const goalProgress = goal
    ? calculateGoalProgress(goal, { latestWeightKg })
    : null;

  const score = scoreWeek({
    nutrition,
    workout,
    cardio,
    sleep,
    habits: habitWeek,
    tasks: taskWeek,
  });

  const highlights = buildHighlights({
    nutrition,
    workout,
    cardio,
    sleep,
    habits: habitWeek,
    tasks: taskWeek,
    weight,
  });

  const risks = buildRisks({
    nutrition,
    workout,
    cardio,
    sleep,
    habits: habitWeek,
    tasks: taskWeek,
  });

  const nextFocus = buildNextFocus({
    nutrition,
    workout,
    cardio,
    sleep,
    habits: habitWeek,
    tasks: taskWeek,
    goal,
  });

  const recommendedActions = buildRecommendedActions({
    nextFocus,
    nutrition,
    workout,
    score,
    goal,
    goalProgress,
  });

  const narrative = buildReviewNarrative({
    score,
    label:
      score >= 85
        ? "Excellent"
        : score >= 70
        ? "Good"
        : score >= 55
        ? "Mixed"
        : "Needs attention",
    goal,
    highlights,
    risks,
    nextFocus,
    nutrition,
    workout,
    goalProgress,
    weekLabel: weekLabel(start, end),
  });

  const summaryText = [
    `Weekly review for ${weekLabel(start, end)}.`,
    goal ? `Primary goal: ${goal.title}.` : "No primary goal set.",
    `Week score: ${score}/100.`,
    `Workouts: ${workout.completed}.`,
    `Cardio: ${cardio.minutes} minutes, ${cardio.distanceKm}km.`,
    `Nutrition: ${nutrition.loggedDays}/7 days logged, avg ${nutrition.avgProtein}g protein.`,
    `Sleep: avg ${sleep.avgHours}h across ${sleep.loggedDays} logged nights.`,
    `Habits: ${habitWeek.completionRate}% completion.`,
    `Tasks: ${taskWeek.done}/${taskWeek.total} completed.`,
    `Next focus: ${nextFocus.title}.`,
  ].join(" ");

  return {
    weekStart: toDateKey(start),
    weekEnd: toDateKey(end),
    weekLabel: weekLabel(start, end),
    score,
    label:
      score >= 85
        ? "Excellent"
        : score >= 70
        ? "Good"
        : score >= 55
        ? "Mixed"
        : "Needs attention",
    goal,
    goalProgress,
    readiness,
    nutrition,
    workout,
    cardio,
    sleep,
    habits: habitWeek,
    tasks: taskWeek,
    weight,
    dailyActions,
    highlights,
    risks,
    nextFocus,
    recommendedActions,
    summaryText,
    narrative,
    updatedAt: new Date().toISOString(),
  };
}

export {
  buildReviewNarrative,
  buildRecommendedActions,
};

export default {
  buildWeeklyReview,
};
