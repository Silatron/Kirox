// lib/buildAIContext.js
// Assembles real app state into a structured context string for the AI.
// Call this before opening AskKirox or before any askCoach call.
// Returns a plain string — safe to pass as appSummary.

import { loadCardioLog } from "../components/cardio/cardioStorage";
import { loadNutritionLog, loadNutritionPlan, todayKey } from "../components/nutritionStore";
import { getTodosForDate, loadTodos } from "../components/todoStore";
import {
    loadActiveWorkout,
    loadUserProfile,
    loadWorkoutLog,
    loadWorkoutPlan,
} from "../components/workoutStore";
import { buildAITrainerMemoryContext } from "./aiTrainerMemoryStore";
import { compareBodyScans } from "./bodyScanEngine";
import { getLatestBodyScan, getPreviousBodyScan } from "./bodyScanStore";
import { getCoachBrainContext } from "./coachBrainStore";
import { loadAITrainerMemory } from "./aiTrainerMemoryStore";
import { formatExerciseRuleForAI } from "./exerciseRules";
import { buildAthleteCoachingBrief } from "./liveCoachRealtime";
import { loadFastingState } from "./fastingStore";
import { buildDailyGoalActions, calculateGoalProgress, getPrimaryGoal } from "./goalEngine";
import { buildNextWeekGoalPlan } from "./goalPlannerEngine";
import { computeStreak, isDoneToday, loadHabits } from "./habitStore";
import { loadMeasurements, MEASUREMENT_FIELDS } from "./measurementsStore";
import { buildReadinessScore } from "./readinessEngine";
import { loadSleepLog, QUALITY_LABELS, sleepStats } from "./sleepStore";
import { loadSupplements } from "./supplementStore";
import { computeAdaptiveCalorieReview } from "./adaptiveCoach";
import { pickTodayAction } from "./todayActionEngine";
import { getTodayActionStatus } from "./todayActionStore";
import { buildMuscleVolumeReport, formatMuscleVolumeForAI } from "./muscleVolume";
import { buildWeeklyReview } from "./weeklyReviewEngine";
import { loadWeeklyReviewReminder } from "./weeklyReviewReminder";
import { loadWeightLog } from "./weightStore";

function safe(v, fallback = "unknown") {
  if (v == null || v === "") return fallback;
  return String(v);
}

function n(v, fallback = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function compactList(values = [], limit = 6) {
  const cleaned = (Array.isArray(values) ? values : String(values || "").split(","))
    .map((x) => String(x || "").trim())
    .filter(Boolean);

  if (!cleaned.length) return "";

  const picked = cleaned.slice(0, limit);
  return cleaned.length > limit
    ? `${picked.join(", ")} +${cleaned.length - limit} more`
    : picked.join(", ");
}

function getEntrySortStamp(entry = {}) {
  const dt = entry?.finishedAt || entry?.startedAt || entry?.dateKey || "";
  const stamp = new Date(dt).getTime();
  return Number.isFinite(stamp) ? stamp : 0;
}

function normalizeContextText(value = "") {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function workoutDateKey(entry = {}) {
  if (entry?.dateKey) return String(entry.dateKey);
  const raw = entry?.finishedAt || entry?.startedAt;
  if (!raw) return "";
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function countSets(entry = {}) {
  return Object.values(entry?.done || {}).reduce(
    (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
    0
  );
}

function buildMealTimingSummary(plan, logItems = []) {
  const meals = Array.isArray(plan?.meals) ? plan.meals : [];
  if (!meals.length) return null;

  const loggedMealIds = new Set(logItems.map((item) => String(item?.mealId || "")).filter(Boolean));
  const loggedTokens = new Set();
  logItems.forEach((item) => {
    [item?.label, item?.name, ...(Array.isArray(item?.items) ? item.items.map((food) => food?.name) : [])]
      .map(normalizeContextText)
      .filter(Boolean)
      .forEach((token) => loggedTokens.add(token));
  });

  const states = meals.map((meal) => {
    const label = String(meal?.label || "Meal").trim();
    const normalizedLabel = normalizeContextText(label);
    const optionNames = (Array.isArray(meal?.options) ? meal.options : [])
      .map((option) => normalizeContextText(option?.name))
      .filter(Boolean);

    const logged =
      loggedMealIds.has(String(meal?.id || "")) ||
      loggedTokens.has(normalizedLabel) ||
      [...loggedTokens].some((token) => token.includes(normalizedLabel) || normalizedLabel.includes(token) || optionNames.some((name) => token.includes(name) || name.includes(token)));

    return {
      label,
      time: String(meal?.time || "").trim(),
      logged,
    };
  });

  const nextPending = states.find((item) => !item.logged) || null;
  return {
    states,
    nextPending,
    doneCount: states.filter((item) => item.logged).length,
    totalCount: states.length,
  };
}

// ─── Individual data loaders ──────────────────────────────────────────────────

async function getProfileContext() {
  try {
    const profile = await loadUserProfile();
    if (!profile) return null;

    const lines = ["Profile snapshot:"];
    if (profile.name) lines.push(`  Name: ${profile.name}`);
    if (profile.age) lines.push(`  Age: ${profile.age}`);
    if (profile.sex) lines.push(`  Sex: ${profile.sex}`);
    if (profile.weightKg) lines.push(`  Weight: ${profile.weightKg}kg`);
    if (profile.heightCm) lines.push(`  Height: ${profile.heightCm}cm`);
    if (profile.goal) lines.push(`  Goal: ${profile.goal}`);
    if (profile.experience) lines.push(`  Experience: ${profile.experience}`);
    if (profile.equipment) lines.push(`  Equipment: ${profile.equipment}`);
    if (profile.activity) lines.push(`  Activity level: ${profile.activity}`);
    if (profile.injuries) lines.push(`  Injuries/limitations: ${profile.injuries}`);
    if (profile.dietStyle) lines.push(`  Diet style: ${profile.dietStyle}`);

    const preferences = compactList([
      ...(Array.isArray(profile.preferences) ? profile.preferences : []),
      ...(Array.isArray(profile.focusAreas) ? profile.focusAreas : []),
      ...(Array.isArray(profile.weakAreas) ? profile.weakAreas : []),
    ]);

    if (preferences) {
      lines.push(`  Preferences/focus areas: ${preferences}`);
    }

    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getWorkoutPlanContext() {
  try {
    const plan = await loadWorkoutPlan();
    if (!plan?.sessions?.length) return "No workout plan set up yet.";

    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const sessionList = [...plan.sessions]
      .sort((a, b) => n(a?.weekday, 99) - n(b?.weekday, 99))
      .map((s) => {
        const day = days[n(s?.weekday, -1)] ?? "?";
        const names = (s.exercises || []).map((e) => e?.name).filter(Boolean);
        const preview = names.slice(0, 5).join(", ");
        const count = names.length;
        const focus = safe(s?.focus, "");
        return `  ${day} — ${safe(s?.label, "Session")} (${count} exercises${focus && focus !== "unknown" ? `, ${focus}` : ""}): ${preview || "No exercises yet"}`;
      });

    // What the coach is already doing about this week: missed sessions and injury swaps
    const coachLines = [];
    try {
      const [{ planCatchUp }, { getInjuries }, { injuredAreas }] = await Promise.all([
        import("./missedSessions"),
        import("./injuryStore"),
        import("./injuryAdjust"),
      ]);
      const { loadGoalTimelines, formatTimelinesForAI } = await import("./goalTimeline");
      const tl = formatTimelinesForAI(await loadGoalTimelines());
      if (tl) coachLines.push(tl);
      const { loadProgressReports, formatReportForAI } = await import("./progressReport");
      const monthly = formatReportForAI((await loadProgressReports())[0]);
      if (monthly) coachLines.push(monthly);
      const { loadWeeklyCoach, formatWeeklyReportForAI } = await import("./weeklyCoach");
      const weekly = formatWeeklyReportForAI(await loadWeeklyCoach());
      if (weekly) coachLines.push(weekly);
      const { loadCheckIns, formatCheckInForAI } = await import("./weeklyCheckIn");
      const checkIn = formatCheckInForAI(await loadCheckIns());
      if (checkIn) coachLines.push(checkIn);
      const catchUp = planCatchUp(plan, await loadWorkoutLog());
      if (catchUp) coachLines.push(`Missed this week: ${catchUp.missed.join(", ")}. Kirox suggested: ${catchUp.message}`);
      const injuries = await getInjuries();
      if (injuries.length) {
        const areas = injuredAreas(injuries).map((a) => a.label);
        coachLines.push(`Logged injuries: ${injuries.map((i) => i.label).join(", ")}${areas.length ? ` (Kirox automatically swaps exercises that load the ${areas.join(", ")} when a session starts)` : ""}. Use remove_injury when the user says it's better.`);
      }
    } catch {}

    return [
      `Current workout plan: ${safe(plan?.title, "Kirox Plan")} (${safe(plan?.splitStyle, "Custom split")}${plan?.daysPerWeek ? `, ${plan.daysPerWeek} days/week` : ""})`,
      ...sessionList,
      ...coachLines,
    ].join("\n");
  } catch {
    return null;
  }
}

async function getRecentWorkoutsContext() {
  try {
    const log = await loadWorkoutLog();
    if (!log?.length) return "No workouts logged yet.";

    const recent = [...log].sort((a, b) => getEntrySortStamp(b) - getEntrySortStamp(a)).slice(0, 4);
    const lines = ["Recent training:"];

    recent.forEach((entry) => {
      const date = safe(entry?.dateKey, "recently");
      const title = safe(entry?.title, "Workout");
      const done = entry?.done || {};
      const edits = entry?.sessionEdits || {};
      const highlight = (entry?.session?.exercises || [])
        .slice(0, 3)
        .map((e) => {
          const sets = edits[e?.id]?.sets || e?.sets || [];
          const setCount = Array.isArray(sets) ? sets.length : 0;
          const doneMap = done[e?.id] || {};
          // Prefer completed loads so the coach does not cite empty planned weights
          let bestDone = null;
          sets.forEach((s, idx) => {
            if (doneMap[idx] === false) return;
            const w = n(s?.completedWeight ?? s?.weight, 0);
            const rRaw = String(s?.completedReps ?? s?.reps ?? "");
            const r = n(rRaw.includes("-") ? rRaw.split("-")[0] : rRaw, 0);
            if (w > 0 && (!bestDone || w > bestDone.w)) bestDone = { w, r };
          });
          if (bestDone) {
            return `${safe(e?.name, "Exercise")} (${setCount} sets, best ${bestDone.w}kg${bestDone.r ? ` × ${bestDone.r}` : ""})`;
          }
          return `${safe(e?.name, "Exercise")} (${setCount} sets)`;
        })
        .join(", ");

      const doneSets = countSets(entry);
      lines.push(
        `  ${date} — ${title}${doneSets ? ` [${doneSets} sets done]` : ""}: ${highlight || "Logged session"}`
      );
    });

    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getActiveWorkoutContext() {
  try {
    const active = await loadActiveWorkout();
    if (!active?.session?.exercises?.length) return null;

    const exercises = active.session.exercises || [];
    const totalSets = exercises.reduce((sum, ex) => {
      const editedSets = active?.sessionEdits?.[ex?.id]?.sets;
      const setCount = Array.isArray(editedSets) && editedSets.length
        ? editedSets.length
        : Array.isArray(ex?.sets)
          ? ex.sets.length
          : 0;
      return sum + setCount;
    }, 0);

    const completedSets = Object.values(active?.done || {}).reduce(
      (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
      0
    );

    const currentExercise = exercises.find((ex) => {
      const editedSets = active?.sessionEdits?.[ex?.id]?.sets;
      const target = Array.isArray(editedSets) && editedSets.length
        ? editedSets.length
        : Array.isArray(ex?.sets)
          ? ex.sets.length
          : 0;
      const doneCount = Object.values(active?.done?.[ex?.id] || {}).filter(Boolean).length;
      return target > 0 && doneCount < target;
    }) || exercises[0];

    const currentSets = Array.isArray(active?.sessionEdits?.[currentExercise?.id]?.sets) && active?.sessionEdits?.[currentExercise?.id]?.sets?.length
      ? active.sessionEdits[currentExercise.id].sets
      : currentExercise?.sets || [];
    const currentDone = Object.values(active?.done?.[currentExercise?.id] || {}).filter(Boolean).length;
    const nextSet = currentSets[currentDone] || currentSets[currentSets.length - 1] || null;
    const previousSet = currentDone > 0 ? currentSets[currentDone - 1] : null;
    const nextExercises = exercises
      .filter((ex) => ex?.id !== currentExercise?.id)
      .slice(0, 3)
      .map((ex) => ex?.name)
      .filter(Boolean);

    const previousSetSummary = previousSet
      ? [
          previousSet.completedWeight || previousSet.weight
            ? `${previousSet.completedWeight || previousSet.weight}kg`
            : null,
          previousSet.completedReps || previousSet.reps
            ? `× ${previousSet.completedReps || previousSet.reps} reps`
            : null,
          previousSet.formCue ? `cue: ${previousSet.formCue}` : null,
          previousSet.formNote ? `note: ${previousSet.formNote}` : null,
          previousSet.formScore != null ? `form ${previousSet.formScore}/10` : null,
        ].filter(Boolean).join(" ")
      : "";

    const recentIssues = [
      previousSet?.formNote,
      previousSet?.formCue,
      ...(Array.isArray(previousSet?.corrections) ? previousSet.corrections : []),
    ].filter(Boolean);

    let ruleBlock = null;
    try {
      ruleBlock = formatExerciseRuleForAI(
        currentExercise?.name || "",
        currentExercise?.group || "",
        {
          planFocus: currentExercise?.coachingFocus || currentExercise?.instructions || "",
          recentIssues,
          plannedWeight: nextSet?.weight || "",
          plannedReps: nextSet?.reps || "",
          previousSetSummary,
        }
      );
    } catch {
      ruleBlock = null;
    }

    let athleteBlock = null;
    try {
      const memory = await loadAITrainerMemory();
      const brief = buildAthleteCoachingBrief(
        memory,
        exercises,
        memory?.athlete?.name || active?.athlete?.name || ""
      );
      athleteBlock = brief?.contextBlock || null;
    } catch {
      athleteBlock = null;
    }

    return [
      `Live workout in progress: ${safe(active?.title || active?.session?.label, "Workout")}`,
      athleteBlock,
      `  Progress: ${completedSets}/${Math.max(totalSets, completedSets)} sets completed`,
      currentExercise?.name ? `  Current exercise: ${currentExercise.name} (${currentDone}/${currentSets.length} sets done)` : null,
      currentExercise?.group ? `  Focus area: ${currentExercise.group}` : null,
      nextSet?.weight || nextSet?.reps
        ? `  Planned next set: ${nextSet?.weight ? `${nextSet.weight}kg` : "?"} × ${nextSet?.reps || "?"} reps`
        : null,
      previousSetSummary ? `  Last completed set: ${previousSetSummary}` : null,
      ruleBlock || null,
      nextExercises.length ? `  Coming up next: ${nextExercises.join(", ")}` : null,
      active?.notes ? `  Session notes: ${active.notes}` : null,
    ].filter(Boolean).join("\n");
  } catch {
    return null;
  }
}

async function getNutritionContext() {
  try {
    const dateKey = todayKey();
    const [plan, rawLog, cardioLog] = await Promise.all([
      loadNutritionPlan(),
      loadNutritionLog(dateKey),
      loadCardioLog(),
    ]);

    const logItems = Array.isArray(rawLog)
      ? rawLog
      : Array.isArray(rawLog?.items)
        ? rawLog.items
        : [];

    const lines = [];
    const calorieTarget = n(plan?.targets?.calories ?? plan?.calories ?? plan?.kcal);
    const proteinTarget = n(plan?.targets?.macros?.proteinG ?? plan?.macros?.proteinG ?? plan?.macros?.p);
    const carbTarget = n(plan?.targets?.macros?.carbsG ?? plan?.macros?.carbsG ?? plan?.macros?.c);
    const fatTarget = n(plan?.targets?.macros?.fatsG ?? plan?.macros?.fatsG ?? plan?.macros?.f);

    if (plan) {
      lines.push(
        `Nutrition targets: ${calorieTarget} kcal — ${proteinTarget}g protein / ${carbTarget}g carbs / ${fatTarget}g fat`
      );
      if (plan.waterTargetMl) {
        lines.push(`  Water target: ${plan.waterTargetMl}ml/day`);
      }
      if (plan.trainingDayCalories || plan.restDayCalories) {
        lines.push(
          `  Train day ~${n(plan.trainingDayCalories, calorieTarget)} kcal · Rest day ~${n(plan.restDayCalories, calorieTarget)} kcal`
        );
      }
      if (plan?.coaching?.headline) {
        lines.push(`  Coach headline: ${plan.coaching.headline}`);
      }
      if (plan?.coaching?.perMealProtein) {
        lines.push(`  Protein per meal target: ~${plan.coaching.perMealProtein}g`);
      }
      if (Array.isArray(plan?.coaching?.priorityActions) && plan.coaching.priorityActions.length) {
        lines.push(`  Priority nutrition actions: ${plan.coaching.priorityActions.slice(0, 3).join(" | ")}`);
      }
      if (plan?.explanation?.trainingHint) {
        lines.push(`  Nutrition focus: ${plan.explanation.trainingHint}`);
      }
      // Planned meal slots so coach can recommend the actual next meal from the plan
      const plannedMeals = Array.isArray(plan.meals) ? plan.meals : [];
      if (plannedMeals.length) {
        lines.push("  Planned meal slots:");
        plannedMeals.forEach((meal) => {
          const opt = meal?.options?.[meal.selectedOptionIndex || 0] || meal?.options?.[0];
          if (!opt) return;
          lines.push(
            `    ${meal.label || "Meal"}${meal.time ? ` (${meal.time})` : ""}: ${opt.name} — ${Math.round(n(opt.calories))} kcal, ${Math.round(n(opt.macros?.proteinG))}g protein`
          );
          if (opt.coachNote) lines.push(`      Tip: ${opt.coachNote}`);
        });
      }
    } else {
      lines.push("No nutrition plan set up yet. Strongly recommend building a nutrition plan — nutrition drives most of body composition results.");
    }

    const mealTiming = buildMealTimingSummary(plan, logItems);
    const recentCardio = Array.isArray(cardioLog)
      ? cardioLog.filter((entry) => {
          const stamp = getEntrySortStamp(entry);
          const cutoff = Date.now() - (48 * 60 * 60 * 1000);
          return stamp >= cutoff;
        })
      : [];

    if (logItems.length) {
      const totals = logItems.reduce(
        (acc, item) => {
          acc.kcal += n(item?.calories ?? item?.kcal ?? item?.cal);
          acc.p += n(item?.macros?.proteinG ?? item?.macros?.p);
          acc.c += n(item?.macros?.carbsG ?? item?.macros?.c);
          acc.f += n(item?.macros?.fatsG ?? item?.macros?.f);
          return acc;
        },
        { kcal: 0, p: 0, c: 0, f: 0 }
      );

      lines.push(
        `Today's food log (${logItems.length} items): ${Math.round(totals.kcal)} kcal eaten — ${Math.round(totals.p)}g protein / ${Math.round(totals.c)}g carbs / ${Math.round(totals.f)}g fat`
      );

      const foodNames = compactList(logItems.map((i) => i?.name || i?.label || "food"), 8);
      if (foodNames) {
        lines.push(`  Foods logged today: ${foodNames}`);
      }

      if (plan) {
        const remainingKcal = Math.max(0, calorieTarget - Math.round(totals.kcal));
        const remainingProtein = Math.max(0, proteinTarget - Math.round(totals.p));
        const remainingCarbs = Math.max(0, carbTarget - Math.round(totals.c));
        const remainingFats = Math.max(0, fatTarget - Math.round(totals.f));
        lines.push(`  Remaining today: ${remainingKcal} kcal, ${remainingProtein}g protein, ${remainingCarbs}g carbs, ${remainingFats}g fat`);

        if (mealTiming) {
          lines.push(`  Meal slots logged: ${mealTiming.doneCount}/${mealTiming.totalCount}.`);
          if (mealTiming.nextPending) {
            lines.push(`  Next meal slot: ${mealTiming.nextPending.label}${mealTiming.nextPending.time ? ` around ${mealTiming.nextPending.time}` : ""}.`);
          }
        }

        // Prefer the next planned meal from the plan when available
        const nextPlanned = mealTiming?.nextPending
          ? (Array.isArray(plan.meals) ? plan.meals : []).find(
              (m) => String(m?.label || "").toLowerCase() === String(mealTiming.nextPending.label || "").toLowerCase()
            )
          : null;
        const nextOpt =
          nextPlanned?.options?.[nextPlanned.selectedOptionIndex || 0] ||
          nextPlanned?.options?.[0];

        if (nextOpt?.name && remainingProtein >= 15) {
          lines.push(
            `  Suggested next move: eat your planned ${mealTiming?.nextPending?.label || "meal"} — ${nextOpt.name} (~${Math.round(n(nextOpt.calories))} kcal, ${Math.round(n(nextOpt.macros?.proteinG))}g protein).`
          );
        } else if (remainingProtein >= 30 && remainingCarbs >= 35) {
          lines.push("  Suggested next move: protein + carbs — chicken/rice, Greek yoghurt + fruit, or whey + banana.");
        } else if (remainingProtein >= 25) {
          lines.push(
            `  Suggested next move: prioritise ~${remainingProtein}g more protein (lean meat, yoghurt, eggs, or whey) before anything else.`
          );
        } else if (remainingCarbs >= 40) {
          lines.push("  Suggested next move: top up with easy carbs (rice, kumara, oats, fruit), especially around training.");
        } else if (remainingKcal <= 150) {
          lines.push("  Suggested next move: keep the final meal light and protein-focused — you're near calories.");
        } else if (remainingKcal > 400 && remainingProtein < 20) {
          lines.push("  Suggested next move: you still have calories left but protein is close — prefer veg volume over more snacks.");
        }

        if (recentCardio.length) {
          const cardioMinutes = recentCardio.reduce((sum, entry) => sum + Math.round(n(entry?.durationS) / 60), 0);
          lines.push(`  Recent cardio in last 48h: ${recentCardio.length} session(s), about ${cardioMinutes} minutes total — keep recovery carbs in mind.`);
        }
      }
    } else {
      lines.push("No food logged yet today.");
      if (plan) {
        lines.push(`  Start with a meal that covers roughly ${Math.round(proteinTarget / Math.max(1, (plan?.meals?.length || 4)))}g protein.`);
      }
    }

    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getRunCoachLine(history = []) {
  try {
    const { formatRunCoachForAI, loadRunCoach, normaliseRuns } = await import("./runCoach");
    const state = await loadRunCoach();
    return formatRunCoachForAI(state, normaliseRuns(history)) || "";
  } catch {
    return "";
  }
}

async function getRecentCardioContext() {
  try {
    const history = await loadCardioLog();
    if (!Array.isArray(history) || !history.length) return ["No cardio logged recently.", await getRunCoachLine([])].filter(Boolean).join("\n");

    const now = Date.now();
    const last7 = history.filter((entry) => getEntrySortStamp(entry) >= now - (7 * 24 * 60 * 60 * 1000));
    if (!last7.length) return "No cardio completed in the last 7 days.";

    const sessions = last7.length;
    const minutes = last7.reduce((sum, entry) => sum + Math.round(n(entry?.durationS) / 60), 0);
    const km = last7.reduce((sum, entry) => sum + (n(entry?.distanceM) / 1000), 0);
    const latest = [...last7].sort((a, b) => getEntrySortStamp(b) - getEntrySortStamp(a))[0];
    const label = safe(latest?.activityId || latest?.type || "cardio");

    const load = `Recent cardio load: ${sessions} session(s) in the last 7 days — about ${minutes} minutes and ${km.toFixed(1)} km total. Latest cardio was ${label}. Use this to judge recovery and leg fatigue before recommending harder work.`;
    return [load, await getRunCoachLine(history)].filter(Boolean).join("\n");
  } catch {
    return null;
  }
}

async function getTodosContext() {
  try {
    const dateKey = todayKey();
    const allTodos = await loadTodos();
    const todayTodos = getTodosForDate(allTodos, dateKey, { includeDone: true });

    if (!todayTodos.length) return "No tasks scheduled for today.";

    const done = todayTodos.filter((t) => t.doneAt || t.completedDates?.[dateKey]);
    const open = todayTodos.filter((t) => !(t.doneAt || t.completedDates?.[dateKey]));

    const lines = [`Tasks today: ${done.length}/${todayTodos.length} done`];
    if (open.length) {
      lines.push(`  Open: ${open.map((t) => t.title).join(", ")}`);
    }
    if (done.length) {
      lines.push(`  Done: ${done.map((t) => t.title).join(", ")}`);
    }

    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getTodayActionContext() {
  try {
    const dateKey = todayKey();
    const [rawLog, plan, todos, workoutLog, workoutPlan] = await Promise.all([
      loadNutritionLog(dateKey),
      loadNutritionPlan(),
      loadTodos(),
      loadWorkoutLog(),
      loadWorkoutPlan(),
    ]);

    const logItems = Array.isArray(rawLog)
      ? rawLog
      : Array.isArray(rawLog?.items)
        ? rawLog.items
        : [];

    const todayTodos = getTodosForDate(todos, dateKey, { includeDone: true });
    const openTodoCount = todayTodos.filter((t) => !(t.doneAt || t.completedDates?.[dateKey])).length;

    const latestWorkout = Array.isArray(workoutLog) && workoutLog.length
      ? [...workoutLog].sort((a, b) => getEntrySortStamp(b) - getEntrySortStamp(a))[0]
      : null;
    const lastWorkoutStamp = latestWorkout ? new Date(latestWorkout.finishedAt || latestWorkout.startedAt || latestWorkout.dateKey || workoutDateKey(latestWorkout)).getTime() : NaN;
    const lastWorkoutDays = Number.isFinite(lastWorkoutStamp)
      ? Math.max(0, Math.floor((Date.now() - lastWorkoutStamp) / 86400000))
      : null;

    const todaySession = (workoutPlan?.sessions || []).find((s) => Number(s?.weekday) === new Date().getDay());
    const hasWorkoutToday = !!todaySession;
    let readinessScore = null;
    let sleepAvgHours = null;
    try {
      const readiness = await buildReadinessScore().catch(() => null);
      readinessScore = readiness?.score ?? null;
    } catch {}
    try {
      const sleepLog = await loadSleepLog().catch(() => []);
      const stats = sleepStats(sleepLog || []);
      sleepAvgHours = stats?.avgHours ?? null;
    } catch {}
    // Prefer nested macros paths used by nutritionStore / nutritionEngine
    const proteinTarget = n(
      plan?.targets?.macros?.proteinG ??
        plan?.macros?.proteinG ??
        plan?.macros?.p ??
        plan?.targets?.proteinG ??
        plan?.proteinTarget,
      0
    );
    const proteinLogged = logItems.reduce(
      (sum, item) =>
        sum +
        n(
          item?.macros?.proteinG ??
            item?.macros?.p ??
            item?.proteinG ??
            item?.protein ??
            item?.p,
          0
        ),
      0
    );
    const proteinGapG = proteinTarget > 0 ? Math.max(0, proteinTarget - proteinLogged) : null;

    const action = pickTodayAction({
      nutritionEntries: logItems.length,
      waterMl: n(plan?.water?.[dateKey]),
      waterTarget: n(plan?.waterTarget ?? plan?.targets?.waterMl, 3000),
      lastWorkoutDays,
      lastWorkoutSets: latestWorkout ? countSets(latestWorkout) : 0,
      openTodoCount,
      hasWorkoutToday,
      includeFallback: true,
      readinessScore,
      sleepAvgHours,
      todaySessionLabel: safe(todaySession?.label || todaySession?.title, ""),
      proteinGapG,
    });

    if (!action) return null;
    const actionStatus = await getTodayActionStatus(dateKey, action.action).catch(() => ({ completed: false, completedAt: "" }));

    return [
      "Today action focus:",
      `  Priority: ${safe(action.priority, "medium")}`,
      `  Recommendation: ${safe(action.title, "Next best action")}`,
      `  Why: ${safe(action.body, "")}`,
      `  Reason code: ${safe(action.reason, "")}`,
      `  Best app area to open now: ${safe(action.action, "nutrition")}`,
      `  Completed today: ${actionStatus?.completed ? "yes" : "no"}${actionStatus?.completedAt ? ` (${new Date(actionStatus.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : ""}${actionStatus?.source ? ` via ${actionStatus.source}` : ""}`,
    ].join("\n");
  } catch {
    return null;
  }
}

async function getSleepContext() {
  try {
    const log = await loadSleepLog();
    const stats = sleepStats(log);
    if (!stats) return "No sleep logged yet.";

    const qualityLabel = QUALITY_LABELS[Math.round(stats.avgQuality)] || "";
    const lines = [
      `Sleep (last ${stats.entries} nights): avg ${stats.avgHours}h, quality ${stats.avgQuality}/5 ${qualityLabel}`,
    ];
    const tonight = log[0];
    if (tonight?.date === new Date().toISOString().slice(0, 10)) {
      lines.push(`  Last night: ${tonight.hours}h, ${QUALITY_LABELS[tonight.quality] || ""}`);
    }
    if (stats.avgHours < 6.5) {
      lines.push("  Sleep is below recommended — factor this into recovery advice.");
    }
    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getHabitsContext() {
  try {
    const habits = await loadHabits();
    if (!habits.length) return null;

    const doneToday = habits.filter(isDoneToday);
    const streaks = habits
      .map((h) => ({ name: h.name, streak: computeStreak(h) }))
      .filter((h) => h.streak > 1)
      .sort((a, b) => b.streak - a.streak)
      .slice(0, 5);

    const lines = [
      `Habits today: ${doneToday.length}/${habits.length} completed (${habits.filter(h => !isDoneToday(h)).map(h => h.name).join(", ") || "all done"} pending)`,
    ];
    if (streaks.length) {
      lines.push(`  Active streaks: ${streaks.map((h) => `${h.name} ${h.streak}d`).join(", ")}`);
    }
    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getMeasurementsContext() {
  try {
    const log = await loadMeasurements();
    if (!log.length) return null;

    const latest = log[0];
    const prev = log[1];
    const fieldLines = MEASUREMENT_FIELDS
      .map(({ key, label, unit }) => {
        const val = latest[key];
        if (!val) return null;
        const prevVal = prev?.[key];
        const delta = prevVal ? ` (${val > prevVal ? "+" : ""}${(val - prevVal).toFixed(1)}${unit})` : "";
        return `${label}: ${val}${unit}${delta}`;
      })
      .filter(Boolean);

    if (!fieldLines.length) return null;
    return [`Latest body measurements (${latest.date}):`, `  ${fieldLines.join(", ")}`].join("\n");
  } catch {
    return null;
  }
}

async function getSupplementsContext() {
  try {
    const list = await loadSupplements();
    const active = list.filter((s) => s.active !== false);
    if (!active.length) return null;

    const meds = active.filter((s) => s.type === "medication");
    const supps = active.filter((s) => s.type !== "medication");

    const lines = [];
    if (supps.length) {
      lines.push(`Active supplements: ${supps.map((s) => `${s.name}${s.dose ? ` ${s.dose}` : ""}${s.timing?.length ? ` (${s.timing.join(", ")})` : ""}`).join("; ")}`);
    }
    if (meds.length) {
      lines.push(`Medications: ${meds.map((s) => `${s.name}${s.dose ? ` ${s.dose}` : ""}`).join(", ")}`);
    }
    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getWeightContext() {
  try {
    const log = await loadWeightLog();
    if (!log.length) return null;

    const recent = log.slice(0, 7);
    const latest = recent[0];
    const oldest = recent[recent.length - 1];
    const trend = recent.length > 1 ? latest.kg - oldest.kg : null;
    const trendStr = trend !== null
      ? ` (${trend >= 0 ? "+" : ""}${trend.toFixed(1)}kg over ${recent.length} readings)`
      : "";
    return `Weight log: latest ${latest.kg}kg on ${latest.date}${trendStr}`;
  } catch {
    return null;
  }
}

async function getFastingContext() {
  try {
    const state = await loadFastingState();
    if (!state.fastingStart) return null;

    const startMs = new Date(state.fastingStart).getTime();
    const elapsedH = (Date.now() - startMs) / 3600000;
    const remaining = Math.max(0, state.goalHours - elapsedH);
    return `Fasting: currently fasting — ${elapsedH.toFixed(1)}h elapsed of ${state.goalHours}h goal, ${remaining.toFixed(1)}h remaining. Avoid suggesting food until the fast ends.`;
  } catch {
    return null;
  }
}

async function getGoalContext() {
  try {
    const goal = await getPrimaryGoal();
    if (!goal) {
      return "No primary goal set yet.";
    }
    const progress = calculateGoalProgress(goal);
    const actions = await buildDailyGoalActions(todayKey());
    const lines = [
      `Primary goal: ${goal.title}`,
      ` Domain: ${goal.domain}`,
      goal.why ? ` Why: ${goal.why}` : null,
      goal.targetDate ? ` Target date: ${goal.targetDate}` : null,
      ` Progress: ${progress.percent}% complete`,
      progress.daysRemaining != null
        ? ` Days remaining: ${progress.daysRemaining}`
        : null,
      progress.status === "behind" || progress.status === "ahead"
        ? ` Pace: ${progress.status}${progress.expectedPercent != null ? ` (about ${progress.expectedPercent}% expected by now)` : ""}`
        : null,
      progress.finance ? ` Money: ${progress.detail}` : null,
      goal.weeklyFocus ? ` Weekly focus: ${goal.weeklyFocus}` : null,
    ].filter(Boolean);
    if (actions.length) {
      lines.push(
        ` Today's goal actions: ${actions
          .slice(0, 5)
          .map((a) => `${a.completed ? "done" : "open"} - ${a.title}`)
          .join("; ")}`
      );
    }
    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getReadinessContext() {
  try {
    const readiness = await buildReadinessScore();
    if (!readiness) return null;
    const weakest = [...(readiness.factors || [])]
      .sort((a, b) => Number(a.score || 0) - Number(b.score || 0))
      .slice(0, 2);
    const lines = [
      `Readiness: ${readiness.score}/100 (${readiness.label})`,
      readiness.recommendation
        ? ` Recommendation: ${readiness.recommendation}`
        : null,
    ].filter(Boolean);
    if (weakest.length) {
      lines.push(
        ` Main limiters: ${weakest
          .map((f) => `${f.name} ${f.score}/100`)
          .join(", ")}`
      );
    }
    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getTrainerMemoryContext() {
  try {
    return await buildAITrainerMemoryContext();
  } catch {
    return null;
  }
}

async function getWeeklyReviewContext() {
  try {
    const review = await buildWeeklyReview(new Date());
    if (!review) return null;
    const lines = [
      `Weekly review: ${review.score}/100 (${review.label}) for ${review.weekLabel}`,
      review.goal ? `  Primary goal: ${review.goal.title}` : null,
      `  Workouts: ${review.workout.completed}`,
      `  Cardio: ${review.cardio.minutes} minutes, ${review.cardio.distanceKm}km`,
      `  Nutrition: ${review.nutrition.loggedDays}/7 days logged, avg ${review.nutrition.avgProtein}g protein`,
      `  Sleep: avg ${review.sleep.avgHours}h across ${review.sleep.loggedDays} logged nights`,
      `  Habits: ${review.habits.completionRate}% completion`,
      `  Planner: ${review.tasks.done}/${review.tasks.total} tasks done`,
      review.nextFocus
        ? `  Next focus: ${review.nextFocus.title} — ${review.nextFocus.detail}`
        : null,
    ].filter(Boolean);
    if (review.narrative) {
      lines.push(`  Coach summary: ${review.narrative}`);
    }
    if (review.highlights?.length) {
      lines.push(`  Highlights: ${review.highlights.join("; ")}`);
    }
    if (review.risks?.length) {
      lines.push(`  Watch outs: ${review.risks.join("; ")}`);
    }
    if (review.recommendedActions?.length) {
      lines.push(`  Recommended actions: ${review.recommendedActions.join(" | ")}`);
    }
    return lines.join("\n");
  } catch {
    return null;
  }
}

// ─── Context presets per screen ───────────────────────────────────────────────

async function getNextWeekPlanContext() {
  try {
    const plan = await buildNextWeekGoalPlan({ date: new Date() });

    if (!plan?.ok) return "No next week goal plan generated yet.";

    const lines = [
      `Next week goal plan: ${plan.weekLabel}`,
      plan.goal ? `  Goal: ${plan.goal.title}` : null,
      `  Suggested tasks: ${plan.tasks.length}`,
    ].filter(Boolean);

    plan.tasks.slice(0, 8).forEach((task) => {
      lines.push(
        `  ${task.dateKey} ${task.time || ""} — ${task.title} (${task.source})`
      );
    });

    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getWeeklyReminderContext() {
  try {
    const reminder = await loadWeeklyReviewReminder();

    return reminder?.enabled
      ? `Weekly review reminder: enabled for weekday ${reminder.weekday} at ${String(reminder.hour).padStart(2, "0")}:${String(reminder.minute).padStart(2, "0")}.`
      : "Weekly review reminder: disabled.";
  } catch {
    return null;
  }
}

async function getBodyScanContext() {
  try {
    const [latest, previous] = await Promise.all([
      getLatestBodyScan(),
      getPreviousBodyScan(),
    ]);

    if (!latest) return "No body scan completed yet.";

    const comparison = compareBodyScans(latest, previous);

    const lines = [
      `Latest body scan: ${latest.date}`,
      latest.weightKg ? `  Weight: ${latest.weightKg}kg` : null,
      latest.analysis?.confidence
        ? `  Scan confidence: ${latest.analysis.confidence}`
        : null,
      latest.analysis?.bodyFatEstimateRange
        ? `  Estimated body fat range: ${latest.analysis.bodyFatEstimateRange}`
        : null,
      latest.analysis?.summary ? `  Summary: ${latest.analysis.summary}` : null,
      comparison?.hasComparison ? `  Comparison: ${comparison.summary}` : null,
      latest.analysis?.scores
        ? `  Scores: leanness ${latest.analysis.scores.leanness ?? "n/a"}, muscle ${latest.analysis.scores.muscularity ?? "n/a"}, posture ${latest.analysis.scores.posture ?? "n/a"}, symmetry ${latest.analysis.scores.symmetry ?? "n/a"}, progress ${latest.analysis.scores.progress ?? "n/a"}`
        : null,
      latest.analysis?.focusAreas?.length
        ? `  Focus areas: ${latest.analysis.focusAreas.join(", ")}`
        : null,
      latest.analysis?.recommendations?.length
        ? `  Recommendations: ${latest.analysis.recommendations.slice(0, 4).join("; ")}`
        : null,
    ].filter(Boolean);

    return lines.join("\n");
  } catch {
    return null;
  }
}

async function getCoachBrainContextSection() {
  try {
    return await getCoachBrainContext();
  } catch {
    return null;
  }
}

async function getMuscleVolumeContext() {
  try {
    const [log, plan] = await Promise.all([loadWorkoutLog(), loadWorkoutPlan().catch(() => null)]);
    const volume = formatMuscleVolumeForAI(buildMuscleVolumeReport(log, { plan }));
    // What Kirox changed in the plan on its own (so the coach can explain it, not contradict it)
    const recent = (plan?.autoCoach?.history || []).filter((h) => !h.undone).slice(0, 2);
    const auto = recent.length
      ? [
          `Kirox auto-adjusted the plan${plan?.autoCoach?.deload ? " (DELOAD WEEK in progress: fewer sets, lighter loads — encourage recovery, don't push PRs)" : ""}:`,
          ...recent.map((h) => `  Week of ${h.weekStart}: ${h.changes.join(" ")}`),
        ].join("\n")
      : null;
    return [volume, auto].filter(Boolean).join("\n") || null;
  } catch {
    return null;
  }
}

async function getAdaptiveNutritionContext() {
  try {
    const [plan, weightLog] = await Promise.all([
      loadNutritionPlan().catch(() => null),
      loadWeightLog().catch(() => []),
    ]);
    if (!plan) return null;

    // Build last-7-day log map from per-day storage
    const logsByDate = {};
    // 21 days: enough for the maintenance (expenditure) estimate in the adaptive review
    const keys = Array.from({ length: 21 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - i);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    await Promise.all(
      keys.map(async (key) => {
        try {
          const items = await loadNutritionLog(key);
          if (Array.isArray(items) && items.length) logsByDate[key] = items;
        } catch {}
      })
    );

    const review = computeAdaptiveCalorieReview(logsByDate, plan, { weightLog });
    if (!review || review.status === "no_plan") return null;
    if (review.status === "insufficient_data") {
      return `Adaptive nutrition: ${review.message}`;
    }
    return [
      "Adaptive nutrition:",
      `  Status: ${safe(review.status)}`,
      `  Avg logged: ${safe(review.avgCalories)} kcal/day over ${safe(review.loggedDays)} days`,
      `  Target: ${safe(review.targetCalories)} kcal (delta ${safe(review.delta)})`,
      review.nudge
        ? `  Suggested nudge: ${review.nudge > 0 ? "+" : ""}${review.nudge} kcal → proposed ${safe(review.proposedTarget)}`
        : "  Suggested nudge: none",
      review.weightTrendKg != null ? `  Weight trend: ${review.weightTrendKg >= 0 ? "+" : ""}${review.weightTrendKg}kg` : null,
      review.suggestion ? `  Guidance: ${review.suggestion}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  } catch {
    return null;
  }
}

const CONTEXT_LOADERS = {
  workout: [getCoachBrainContextSection, getTodayActionContext, getGoalContext, getReadinessContext, getProfileContext, getWorkoutPlanContext, getRecentWorkoutsContext, getRecentCardioContext, getSleepContext, getSupplementsContext],
  active_workout: [getCoachBrainContextSection, getProfileContext, getActiveWorkoutContext, getWorkoutPlanContext, getRecentWorkoutsContext, getRecentCardioContext, getSleepContext],
  trainer: [getCoachBrainContextSection, getTodayActionContext, getGoalContext, getReadinessContext, getTrainerMemoryContext, getWeeklyReviewContext, getMuscleVolumeContext, getAdaptiveNutritionContext, getProfileContext, getActiveWorkoutContext, getWorkoutPlanContext, getRecentWorkoutsContext, getNutritionContext, getRecentCardioContext, getSleepContext, getWeightContext, getBodyScanContext, getSupplementsContext, getFastingContext],
  cardio: [getProfileContext, getRecentWorkoutsContext, getRecentCardioContext, getSleepContext],
  nutrition: [getCoachBrainContextSection, getGoalContext, getReadinessContext, getAdaptiveNutritionContext, getProfileContext, getNutritionContext, getRecentCardioContext, getSupplementsContext, getFastingContext, getWeightContext],
  planner: [getCoachBrainContextSection, getTodayActionContext, getGoalContext, getReadinessContext, getProfileContext, getTodosContext, getWorkoutPlanContext, getRecentCardioContext, getHabitsContext],
  shopping: [getProfileContext, getNutritionContext, getSupplementsContext],
  clock: [getProfileContext, getTodosContext],
  settings: [getProfileContext],
  health: [getCoachBrainContextSection, getProfileContext, getSleepContext, getMeasurementsContext, getWeightContext, getSupplementsContext, getRecentCardioContext, getFastingContext, getBodyScanContext],
  dashboard: [getCoachBrainContextSection, getTodayActionContext, getGoalContext, getReadinessContext, getWeeklyReviewContext, getMuscleVolumeContext, getNextWeekPlanContext, getWeeklyReminderContext, getAdaptiveNutritionContext, getProfileContext, getNutritionContext, getTodosContext, getWorkoutPlanContext, getRecentCardioContext, getSleepContext, getHabitsContext, getWeightContext, getFastingContext, getBodyScanContext],
  general: [getCoachBrainContextSection, getTodayActionContext, getGoalContext, getReadinessContext, getWeeklyReviewContext, getNextWeekPlanContext, getWeeklyReminderContext, getAdaptiveNutritionContext, getProfileContext, getNutritionContext, getWorkoutPlanContext, getTodosContext, getRecentCardioContext, getSleepContext, getHabitsContext, getMeasurementsContext, getSupplementsContext, getWeightContext, getFastingContext, getBodyScanContext],
  // Dedicated richer context for the Weekly Review screen — prioritizes the coach narrative,
  // recommended actions, and plan kickoff so the AI Trainer feels like a true debrief + planning partner.
  weekly_review: [getCoachBrainContextSection, getGoalContext, getWeeklyReviewContext, getMuscleVolumeContext, getNextWeekPlanContext, getWeeklyReminderContext, getAdaptiveNutritionContext, getProfileContext, getTodosContext, getWorkoutPlanContext, getNutritionContext, getHabitsContext],
};

// ─── Main export ──────────────────────────────────────────────────────────────

export async function buildAIContext(screen = "general") {
  const loaders = CONTEXT_LOADERS[screen] ?? CONTEXT_LOADERS.general;
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const results = await Promise.allSettled(loaders.map((fn) => fn()));

  const sections = [
    `Today is ${today}.`,
    `Current Kirox screen context: ${safe(screen, "general")}.`,
  ];

  results.forEach((r) => {
    if (r.status === "fulfilled" && r.value) {
      sections.push(r.value);
    }
  });

  return sections.join("\n\n");
}
