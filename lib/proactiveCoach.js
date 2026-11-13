// lib/proactiveCoach.js
// Proactive AI coaching engine — analyzes patterns, fires smart push notifications.
// Rule-based pattern analysis (fast, offline) + optional Gemini personalisation.

import * as BackgroundFetch from "expo-background-fetch";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { supabase } from "./supabase";
import { loadNutritionLog, loadNutritionPlan } from "../components/nutritionStore";
import { loadTodos } from "../components/todoStore";
import { loadWorkoutLog, loadWorkoutPlan, loadUserProfile } from "../components/workoutStore";
import { loadCardioLog } from "../components/cardio/cardioStorage";
import { loadHabits, isDoneToday, computeStreak } from "./habitStore";
import { loadSleepLog, sleepStats } from "./sleepStore";
import { loadWeightLog } from "./weightStore";
import { loadFastingState } from "./fastingStore";

const TASK_NAME = "KIROX_PROACTIVE_COACH";
const COACH_NOTIF_KEY = "kirox_coach_last_notif_v1";

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function n(v, fallback = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function hourNow() {
  return new Date().getHours();
}

function dayOfWeek() {
  return new Date().getDay(); // 0=Sun
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ── Pattern analysis ──────────────────────────────────────────────────────────

async function gatherPatterns() {
  const today = todayKey();
  const hour = hourNow();

  const [log, plan, workoutLog, workoutPlan, habits, sleepLog, weightLog, fastingState, todos] = await Promise.all([
    loadNutritionLog(today).catch(() => []),
    loadNutritionPlan().catch(() => null),
    loadWorkoutLog().catch(() => []),
    loadWorkoutPlan().catch(() => null),
    loadHabits().catch(() => []),
    loadSleepLog().catch(() => []),
    loadWeightLog().catch(() => []),
    loadFastingState().catch(() => null),
    loadTodos().catch(() => []),
  ]);

  // Nutrition
  const todayLog = Array.isArray(log) ? log : [];
  const totalKcal = todayLog.reduce((s, e) => s + n(e.calories), 0);
  const totalProtein = todayLog.reduce((s, e) => s + n(e?.macros?.proteinG), 0);
  const targetKcal = n(plan?.calories || plan?.kcal, 0);
  const targetProtein = n(plan?.macros?.proteinG, 0);
  const nutritionLogged = todayLog.length > 0;
  const proteinGap = Math.max(0, targetProtein - totalProtein);
  const kcalGap = Math.max(0, targetKcal - totalKcal);
  const kcalOver = Math.max(0, totalKcal - targetKcal);

  // Workout
  const wLog = Array.isArray(workoutLog) ? workoutLog : [];
  const workedOutToday = wLog.some((e) => String(e?.dateKey || "").startsWith(today));
  const lastWorkout = wLog.slice().sort((a, b) => String(b?.dateKey || "") < String(a?.dateKey || "") ? -1 : 1)[0];
  const daysSinceWorkout = lastWorkout?.dateKey
    ? Math.round((Date.now() - new Date(lastWorkout.dateKey).getTime()) / 864e5)
    : null;

  const sessions = Array.isArray(workoutPlan?.sessions) ? workoutPlan.sessions : [];
  const todaySession = sessions.find((s) => Number(s?.weekday) === dayOfWeek());
  const isWorkoutDay = !!todaySession;
  const tomorrowSession = sessions.find((s) => Number(s?.weekday) === (dayOfWeek() + 1) % 7);

  // Sleep
  const recentSleep = Array.isArray(sleepLog) ? sleepLog.slice(-7) : [];
  const avgSleepH = recentSleep.length
    ? recentSleep.reduce((s, e) => s + n(e?.durationH || e?.duration, 0), 0) / recentSleep.length
    : 0;
  const lastSleep = recentSleep[recentSleep.length - 1];
  const lastSleepH = n(lastSleep?.durationH || lastSleep?.duration, 0);
  const poorSleep = lastSleepH > 0 && lastSleepH < 6.5;
  const chronicallyPoorSleep = avgSleepH > 0 && avgSleepH < 6.5;

  // Habits
  const habitList = Array.isArray(habits) ? habits : [];
  const doneHabits = habitList.filter(isDoneToday);
  const undoneHabits = habitList.filter((h) => !isDoneToday(h));
  const bestStreak = habitList.length ? Math.max(...habitList.map(computeStreak)) : 0;
  const atRiskHabit = undoneHabits.find((h) => computeStreak(h) >= 3);

  // Fasting
  const fasting = fastingState?.active;
  const fastingHours = fasting
    ? Math.round((Date.now() - new Date(fastingState.startedAt || 0).getTime()) / 3600000)
    : 0;

  // Weight trend
  const wLog2 = Array.isArray(weightLog) ? weightLog.slice(-14) : [];
  const weightTrend =
    wLog2.length >= 2
      ? n(wLog2[wLog2.length - 1]?.kg, 0) - n(wLog2[0]?.kg, 0)
      : 0;

  // Tasks due today
  const todayTasks = Array.isArray(todos)
    ? todos.filter((t) => t?.dateKey === today && t?.itemType !== "alarm" && !t?.doneAt)
    : [];

  // Align with Today Action engine so pushes match trainer card
  let todayAction = null;
  let todayActionDone = false;
  try {
    const { pickTodayAction } = await import("./todayActionEngine");
    const { getTodayActionStatus } = await import("./todayActionStore");
    const lastSets = (() => {
      try {
        const entry = lastWorkout;
        if (!entry) return 0;
        return Object.values(entry?.done || {}).reduce(
          (sum, m) => sum + Object.values(m || {}).filter(Boolean).length,
          0
        );
      } catch {
        return 0;
      }
    })();
    todayAction = pickTodayAction({
      nutritionEntries: todayLog.length,
      waterMl: n(plan?.water?.[today], 0),
      waterTarget: n(plan?.waterTarget ?? plan?.targets?.waterMl, 3000),
      lastWorkoutDays: daysSinceWorkout,
      lastWorkoutSets: lastSets,
      openTodoCount: todayTasks.length,
      hasWorkoutToday: isWorkoutDay,
      includeFallback: true,
      sleepAvgHours: avgSleepH || null,
      todaySessionLabel: todaySession?.label || todaySession?.title || "",
      proteinGapG: proteinGap > 0 ? proteinGap : null,
    });
    if (todayAction?.action) {
      const status = await getTodayActionStatus(today, todayAction.action).catch(() => null);
      todayActionDone = !!status?.completed;
    }
  } catch {
    todayAction = null;
    todayActionDone = false;
  }

  return {
    hour,
    today,
    nutrition: { logged: nutritionLogged, totalKcal, totalProtein, targetKcal, targetProtein, proteinGap, kcalGap, kcalOver },
    workout: { workedOutToday, daysSinceWorkout, isWorkoutDay, todaySession, tomorrowSession, lastWorkout },
    sleep: { avgSleepH, lastSleepH, poorSleep, chronicallyPoorSleep },
    habits: { total: habitList.length, done: doneHabits.length, undone: undoneHabits, atRiskHabit, bestStreak },
    fasting: { active: fasting, hours: fastingHours, goal: n(fastingState?.goalHours, 16) },
    weight: { trend: weightTrend },
    tasks: { todayCount: todayTasks.length },
    todayAction,
    todayActionDone,
  };
}

// ── Insight selection ─────────────────────────────────────────────────────────

function insightFromTodayAction(action) {
  if (!action?.action || !action?.title) return null;
  const route =
    action.action === "workout"
      ? "workout"
      : action.action === "todo"
        ? "planner"
        : "nutrition";
  return {
    priority: action.priority === "high" ? 11 : action.priority === "medium" ? 8 : 5,
    title: action.title,
    body: action.body || "Open Kirox and take the next best step.",
    action: action.action,
    route,
    source: "today_action",
  };
}

function pickInsight(p) {
  const { hour, nutrition, workout, sleep, habits, fasting, tasks, todayAction, todayActionDone } = p;
  const isMorning = hour >= 6 && hour < 11;
  const isMidday = hour >= 11 && hour < 15;
  const isEvening = hour >= 17 && hour < 22;

  const insights = [];

  // Align pushes with the same Today Action the trainer card uses
  if (todayAction && !todayActionDone) {
    const aligned = insightFromTodayAction(todayAction);
    if (aligned) insights.push(aligned);
  }

  // New user — never logged a workout
  if (workout.daysSinceWorkout === null && !workout.workedOutToday) {
    insights.push({
      priority: 10,
      title: "Welcome to Kirox 👋",
      body: workout.isWorkoutDay
        ? `You have ${workout.todaySession?.label || "a session"} on your plan today. Tap Workout to log it and get started.`
        : "You haven't logged a workout yet. Head to the Workout tab to start your first session.",
    });
  }

  // Critical: long rest break (existing users only)
  if (workout.daysSinceWorkout !== null && workout.daysSinceWorkout >= 5 && !workout.workedOutToday) {
    insights.push({
      priority: 10,
      title: "Time to move",
      body: `It's been ${workout.daysSinceWorkout} days since your last workout. Even a short session today will rebuild momentum.`,
    });
  }

  // Workout day — not done yet and it's morning/midday
  if (workout.isWorkoutDay && !workout.workedOutToday && (isMorning || isMidday)) {
    const label = workout.todaySession?.label || "your session";
    insights.push({
      priority: 9,
      title: `${WEEKDAY_NAMES[new Date().getDay()]} is a training day`,
      body: `You have ${label} on your plan. Log your session to keep your streak alive.`,
    });
  }

  // Post-workout protein push
  if (workout.workedOutToday && nutrition.proteinGap > 20 && isEvening) {
    insights.push({
      priority: 9,
      title: "Recovery window open",
      body: `You trained today — but you're ${Math.round(nutrition.proteinGap)}g short on protein. Hit that target before bed.`,
    });
  }

  // Poor sleep before a workout day
  if (sleep.poorSleep && workout.isWorkoutDay && !workout.workedOutToday) {
    insights.push({
      priority: 8,
      title: "Low sleep alert",
      body: `Last night was only ${sleep.lastSleepH.toFixed(1)}h. Warm up properly before ${workout.todaySession?.label || "training"} and don't push max intensity.`,
    });
  }

  // Chroncially poor sleep
  if (sleep.chronicallyPoorSleep && isEvening) {
    insights.push({
      priority: 7,
      title: "Sleep is holding you back",
      body: `Your average over the past week is ${sleep.avgSleepH.toFixed(1)}h. Sleep is where gains are made — aim for 8h tonight.`,
    });
  }

  // Nutrition not logged and it's late morning
  if (!nutrition.logged && isMidday) {
    insights.push({
      priority: 7,
      title: "Nothing logged yet",
      body: "You haven't tracked food today. Log your meals to hit your targets and stay on plan.",
    });
  }

  // Evening protein gap
  if (nutrition.logged && nutrition.proteinGap > 30 && isEvening) {
    insights.push({
      priority: 7,
      title: `${Math.round(nutrition.proteinGap)}g protein gap`,
      body: `You're behind on protein. A shake, Greek yogurt, or cottage cheese would close the gap before end of day.`,
    });
  }

  // Over calories
  if (nutrition.kcalOver > 200 && isEvening) {
    insights.push({
      priority: 6,
      title: "Calorie target hit",
      body: `You're ${Math.round(nutrition.kcalOver)} kcal over target today. Stick to water and light options for the rest of the evening.`,
    });
  }

  // Habit streak at risk
  if (habits.atRiskHabit && hour >= 18) {
    const h = habits.atRiskHabit;
    const streak = computeStreak(h);
    insights.push({
      priority: 8,
      title: `Streak at risk: ${h.name}`,
      body: `You're on a ${streak}-day streak. Mark it done before midnight to keep it going.`,
    });
  }

  // Morning: tomorrow has a workout
  if (isMorning && workout.tomorrowSession && !nutrition.logged) {
    insights.push({
      priority: 5,
      title: "Tomorrow is a training day",
      body: `${workout.tomorrowSession.label || "Workout"} is on your plan. Hit your nutrition targets today to fuel it.`,
    });
  }

  // Fasting progress
  if (fasting.active && fasting.hours >= fasting.goal - 1) {
    insights.push({
      priority: 6,
      title: "Fast almost complete",
      body: `You're ${fasting.hours}h into your fast — only ${Math.max(0, fasting.goal - fasting.hours)}h to go. Stay hydrated.`,
    });
  }

  // Tasks overdue
  if (tasks.todayCount >= 3 && isMorning) {
    insights.push({
      priority: 5,
      title: `${tasks.todayCount} tasks today`,
      body: "You have a full day planned. Check the Planner to prioritise your time.",
    });
  }

  // Good morning warmup
  if (isMorning && nutrition.targetKcal > 0 && !nutrition.logged) {
    const label = workout.todaySession?.label;
    insights.push({
      priority: 4,
      title: "Good morning",
      body: label
        ? `${label} is on the plan today. Fuel up — your target is ${Math.round(nutrition.targetKcal)} kcal.`
        : `Your calorie target today is ${Math.round(nutrition.targetKcal)} kcal. Log your breakfast to start tracking.`,
    });
  }

  // Sort by priority, return top insight
  insights.sort((a, b) => b.priority - a.priority);
  return insights[0] || null;
}

// ── Gemini personalisation ────────────────────────────────────────────────────
// Takes the rule-chosen insight and the full data context, asks Gemini to write
// a genuinely personal, non-generic coach message. Falls back to the template.

async function personaliseInsight(insight, patterns) {
  try {
    const ENDPOINT = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/gemini-proxy`;
    const { nutrition, workout, sleep, habits, weight } = patterns;

    const contextLines = [
      nutrition.totalKcal > 0 && `Nutrition today: ${Math.round(nutrition.totalKcal)} kcal eaten (target ${Math.round(nutrition.targetKcal)}), ${Math.round(nutrition.totalProtein)}g protein (target ${Math.round(nutrition.targetProtein)}g)`,
      workout.workedOutToday && `Worked out today: yes`,
      workout.daysSinceWorkout !== null && `Days since last workout: ${workout.daysSinceWorkout}`,
      workout.isWorkoutDay && `Today is a planned training day: ${workout.todaySession?.label || "session"}`,
      sleep.lastSleepH > 0 && `Last night's sleep: ${sleep.lastSleepH.toFixed(1)}h`,
      sleep.avgSleepH > 0 && `7-day avg sleep: ${sleep.avgSleepH.toFixed(1)}h`,
      habits.total > 0 && `Habits: ${habits.done}/${habits.total} done today`,
      habits.atRiskHabit && `Habit streak at risk: ${habits.atRiskHabit.name}`,
      weight.trend !== 0 && `Weight trend (14d): ${weight.trend > 0 ? "+" : ""}${weight.trend.toFixed(1)}kg`,
    ].filter(Boolean).join("\n");

    const prompt = `You are Kirox, a smart personal fitness coach. Write a SHORT push notification (max 2 sentences, max 160 characters total) based on the following situation.

Situation: ${insight.title}
Key data:
${contextLines}

Rules:
- Be direct and specific — use the actual numbers from the data
- Sound like a knowledgeable human coach, not an app
- Do NOT use generic phrases like "great job", "stay consistent", "listen to your body"
- Do NOT use emojis
- Start with the most important fact, then give one concrete action
- Return ONLY the notification body text, nothing else`;

    const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const headers = {
      "Content-Type": "application/json",
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "You are Kirox, a direct and knowledgeable personal fitness coach. Write short push notification messages that sound human, use real data, and give one concrete action." }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 80 },
      }),
    });
    clearTimeout(timeoutId);
    if (!res.ok) return insight;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim();
    if (!text || text.length < 10) return insight;
    return { ...insight, body: text };
  } catch {
    return insight;
  }
}

// ── Deduplication ─────────────────────────────────────────────────────────────

async function shouldFireNotification() {
  try {
    const raw = await import("@react-native-async-storage/async-storage").then((m) => m.default.getItem(COACH_NOTIF_KEY));
    if (!raw) return true;
    const { lastFired, lastKey } = JSON.parse(raw);
    const today = todayKey();
    const lastDate = String(lastFired || "").slice(0, 10);
    const hour = hourNow();

    // Morning window (6-11): fire once per day if last key was not "morning_${today}"
    if (hour >= 6 && hour < 11) return lastKey !== `morning_${today}`;
    // Evening window (17-21): fire once per day
    if (hour >= 17 && hour < 21) return lastKey !== `evening_${today}`;
    // Midday window (11-15): only if nothing logged yet
    if (hour >= 11 && hour < 15) return lastKey !== `midday_${today}`;

    return false;
  } catch {
    return true;
  }
}

async function markFired() {
  try {
    const AsyncStorage = (await import("@react-native-async-storage/async-storage")).default;
    const hour = hourNow();
    const today = todayKey();
    const window = hour < 11 ? "morning" : hour < 15 ? "midday" : "evening";
    await AsyncStorage.setItem(COACH_NOTIF_KEY, JSON.stringify({ lastFired: new Date().toISOString(), lastKey: `${window}_${today}` }));
  } catch {}
}

// ── Push notification ─────────────────────────────────────────────────────────

async function sendCoachNotification({ title, body }) {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: `Kirox · ${title}`,
      body,
      sound: true,
      data: { source: "proactive_coach" },
    },
    trigger: null,
  });
}

// ── Main entry point ──────────────────────────────────────────────────────────

export async function runProactiveCoachCheck({ force = false } = {}) {
  try {
    if (!force) {
      const ok = await shouldFireNotification();
      if (!ok) return null;
    }

    const patterns = await gatherPatterns();
    // pickInsight already suppresses completed Today Actions and can fall back
    // to secondary rules (protein, sleep, habits, etc.).
    const rawInsight = pickInsight(patterns);
    if (!rawInsight) return null;

    const insight = await personaliseInsight(rawInsight, patterns);
    await sendCoachNotification(insight);
    await markFired();
    return insight;
  } catch (e) {
    console.log("[ProactiveCoach] error:", e?.message);
    return null;
  }
}

// ── Background task registration ──────────────────────────────────────────────

export function defineProactiveTask() {
  if (TaskManager.isTaskDefined(TASK_NAME)) return;
  TaskManager.defineTask(TASK_NAME, async () => {
    try {
      await runProactiveCoachCheck();
      return BackgroundFetch.BackgroundFetchResult.NewData;
    } catch {
      return BackgroundFetch.BackgroundFetchResult.Failed;
    }
  });
}

export async function registerProactiveSchedule() {
  try {
    const status = await BackgroundFetch.getStatusAsync();
    if (
      status === BackgroundFetch.BackgroundFetchStatus.Restricted ||
      status === BackgroundFetch.BackgroundFetchStatus.Denied
    ) return;

    await BackgroundFetch.registerTaskAsync(TASK_NAME, {
      minimumInterval: 60 * 60 * 3, // minimum 3 hours between background runs
      stopOnTerminate: false,
      startOnBoot: true,
    });
  } catch (e) {
    console.log("[ProactiveCoach] registerSchedule error:", e?.message);
  }
}

// Call both at startup
export async function initProactiveCoach() {
  defineProactiveTask();
  await registerProactiveSchedule();
}
