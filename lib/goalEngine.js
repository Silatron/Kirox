import { loadCardioLog } from "../components/cardio/cardioStorage";
import {
  loadNutritionLog,
  loadNutritionPlan,
  todayKey,
} from "../components/nutritionStore";
import { getTodosForDate, loadTodos } from "../components/todoStore";
import { loadWorkoutLog, loadWorkoutPlan } from "../components/workoutStore";
import { loadHabits, isDoneToday } from "./habitStore";
import { describeFinancePlan, financePlan, formatMoney, goalPace } from "./goalMath";
import { loadScopedState, saveScopedState } from "./storeUtils";

export const GOALS_KEY = "kirox_goals_v1";
export const GOAL_DOMAINS = [
  "health",
  "fitness",
  "finance",
  "project",
  "learning",
  "business",
  "family",
  "general",
];
export const GOAL_MODULES = [
  "planner",
  "workout",
  "nutrition",
  "habits",
  "shopping",
  "calendar",
  "photos",
  "measurements",
  "cardio",
  "notes",
];

function uid(prefix = "goal") {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now()}`;
}

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function n(value, fallback = 0) {
  if (value == null || String(value).trim() === "") return fallback;
  const parsed = Number(String(value).trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function unique(values = []) {
  return Array.from(new Set(values.filter(Boolean)));
}

function makeAction({
  goalId,
  source = "planner",
  title,
  detail = "",
  priority = "medium",
  completed = false,
}) {
  return {
    id: `act_${source}_${goalId}_${Math.random().toString(36).slice(2, 7)}`,
    goalId,
    source,
    title: cleanText(title, "Action"),
    detail: cleanText(detail),
    priority: ["high", "medium", "low"].includes(priority) ? priority : "medium",
    completed: !!completed,
    createdAt: nowIso(),
  };
}

function dateFromKey(dateKey) {
  const [y, m, d] = String(dateKey || "").split("-").map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

function daysBetween(startKey, endKey) {
  const start = dateFromKey(startKey);
  const end = dateFromKey(endKey);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

function defaultModulesForDomain(domain) {
  switch (domain) {
    case "health":
      return ["planner", "nutrition", "workout", "habits", "cardio", "photos", "measurements"];
    case "fitness":
      return ["planner", "workout", "nutrition", "cardio", "habits"];
    case "finance":
      return ["planner", "habits", "calendar", "notes"];
    case "project":
    case "business":
    case "learning":
      return ["planner", "calendar", "habits", "notes"];
    case "family":
      return ["planner", "calendar", "shopping", "habits"];
    default:
      return ["planner", "habits", "calendar", "notes"];
  }
}

function normalizeGoal(raw = {}) {
  const domainRaw = cleanText(raw.domain).toLowerCase();
  const domain = GOAL_DOMAINS.includes(domainRaw) ? domainRaw : "general";
  const modules = unique(
    arr(raw.modules).length
      ? raw.modules
          .map((m) => cleanText(m).toLowerCase())
          .filter((m) => GOAL_MODULES.includes(m))
      : defaultModulesForDomain(domain)
  );
  const createdAt = cleanText(raw.createdAt) || nowIso();
  return {
    id: cleanText(raw.id) || uid("goal"),
    title: cleanText(raw.title, "Untitled goal"),
    domain,
    why: cleanText(raw.why),
    targetDate: cleanText(raw.targetDate),
    status: ["active", "paused", "completed", "archived"].includes(
      cleanText(raw.status).toLowerCase()
    )
      ? cleanText(raw.status).toLowerCase()
      : "active",
    priority: ["primary", "secondary"].includes(cleanText(raw.priority).toLowerCase())
      ? cleanText(raw.priority).toLowerCase()
      : "secondary",
    metrics:
      raw.metrics && typeof raw.metrics === "object" && !Array.isArray(raw.metrics)
        ? raw.metrics
        : {},
    modules,
    blockers: arr(raw.blockers).map((x) => cleanText(x)).filter(Boolean),
    weeklyFocus: cleanText(raw.weeklyFocus),
    dailyActions: arr(raw.dailyActions),
    notes: cleanText(raw.notes),
    createdAt,
    updatedAt: cleanText(raw.updatedAt) || createdAt,
  };
}

function unwrapGoals(value) {
  if (Array.isArray(value)) {
    return { items: value.map(normalizeGoal), updatedAt: "" };
  }
  if (value && typeof value === "object" && Array.isArray(value.items)) {
    return {
      items: value.items.map(normalizeGoal),
      updatedAt: cleanText(value.updatedAt),
    };
  }
  return { items: [], updatedAt: "" };
}

export async function loadGoals() {
  const loaded = await loadScopedState(GOALS_KEY, { items: [], updatedAt: "" });
  return unwrapGoals(loaded).items;
}

export async function saveGoals(goals) {
  let next = arr(goals).map(normalizeGoal);
  let primarySeen = false;
  next = next.map((goal) => {
    if (goal.status !== "active" || goal.priority !== "primary") return goal;
    if (!primarySeen) {
      primarySeen = true;
      return goal;
    }
    return { ...goal, priority: "secondary", updatedAt: nowIso() };
  });
  await saveScopedState(GOALS_KEY, {
    items: next,
    updatedAt: nowIso(),
  });
  return next;
}

export async function addGoal(goal) {
  const current = await loadGoals();
  const nextGoal = normalizeGoal({
    ...goal,
    id: goal?.id || uid("goal"),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  const existing =
    nextGoal.priority === "primary"
      ? current.map((g) =>
          g.status === "active" ? { ...g, priority: "secondary" } : g
        )
      : current;
  return saveGoals([nextGoal, ...existing]);
}

export async function updateGoal(id, patch = {}) {
  const goalId = cleanText(id);
  const current = await loadGoals();
  let found = false;
  const next = current.map((goal) => {
    if (goal.id !== goalId) return goal;
    found = true;
    return normalizeGoal({ ...goal, ...patch, id: goal.id, updatedAt: nowIso() });
  });
  if (!found) return current;
  return saveGoals(next);
}

export async function deleteGoal(id) {
  const goalId = cleanText(id);
  const current = await loadGoals();
  return saveGoals(current.filter((goal) => goal.id !== goalId));
}

export async function getPrimaryGoal() {
  const goals = await loadGoals();
  return (
    goals.find((goal) => goal.status === "active" && goal.priority === "primary") ||
    goals.find((goal) => goal.status === "active") ||
    null
  );
}

function progressFromPair(start, current, target) {
  const s = n(start, null);
  const c = n(current, null);
  const t = n(target, null);
  if (s === null || c === null || t === null || s === t) return null;
  const total = t - s;
  const moved = c - s;
  return clamp(Math.round((moved / total) * 100));
}

export function calculateGoalProgress(goal, appData = {}) {
  if (!goal) {
    return {
      percent: 0,
      label: "No goal",
      detail: "Set a primary goal to unlock progress tracking.",
      daysRemaining: null,
      status: "empty",
    };
  }
  const g = normalizeGoal(goal);
  const metrics = g.metrics || {};
  let percent = null;
  let detail = "";

  if (g.domain === "health" || g.domain === "fitness") {
    percent = progressFromPair(
      metrics.startWeightKg,
      appData.latestWeightKg ?? metrics.currentWeightKg,
      metrics.targetWeightKg
    );
    if (percent !== null) {
      detail = "Based on current weight versus target weight.";
    }
  }

  let finance = null;
  if (percent === null && g.domain === "finance") {
    finance = financePlan(
      appData.currentAmount != null ? { ...g, metrics: { ...metrics, currentAmount: appData.currentAmount } } : g
    );
    if (finance) {
      percent = progressFromPair(finance.start, finance.current, finance.target);
      if (percent === null && finance.remaining === 0) percent = 100;
      detail = describeFinancePlan(finance);
    }
  }

  if (percent === null && metrics.progressPercent != null) {
    percent = clamp(Math.round(n(metrics.progressPercent, 0)));
    detail = "Based on manual progress.";
  }

  if (percent === null && metrics.current != null && metrics.target != null) {
    const current = n(metrics.current, 0);
    const target = n(metrics.target, 0);
    if (target > 0) {
      percent = clamp(Math.round((current / target) * 100));
      detail = "Based on current versus target metric.";
    }
  }

  const today = todayKey();
  const daysRemaining = g.targetDate ? daysBetween(today, g.targetDate) : null;
  const safePercent = percent === null ? 0 : clamp(percent);

  // Pace: money goals use the real saving rate when there is one, others compare
  // progress with how far through the timeline we are
  const pace = percent === null ? { status: null } : goalPace({ createdAt: g.createdAt, targetDate: g.targetDate, percent: safePercent });
  let paceStatus = pace.status;
  if (finance?.onPace === true) paceStatus = paceStatus === "ahead" ? "ahead" : "on_track";
  else if (finance?.onPace === false) paceStatus = "behind";

  let status = "on_track";
  if (g.status === "completed" || safePercent >= 100) status = "complete";
  else if (daysRemaining !== null && daysRemaining < 0) status = "overdue";
  else if (paceStatus === "behind") status = "behind";
  else if (paceStatus === "ahead") status = "ahead";
  else if (safePercent <= 0) status = "starting";

  return {
    percent: safePercent,
    label: `${safePercent}% complete`,
    detail: detail || "Progress will improve as Kirox gets more data.",
    daysRemaining,
    status,
    expectedPercent: pace.expectedPercent ?? null,
    finance,
  };
}

async function safeLoad(label, loader, fallback) {
  try {
    return await loader();
  } catch (e) {
    console.log(`[goalEngine] ${label} failed`, e?.message || e);
    return fallback;
  }
}

function sessionForDate(plan, dateKey) {
  const sessions = arr(plan?.sessions);
  if (!sessions.length) return null;
  const day = dateFromKey(dateKey).getDay();
  return sessions.find((session) => Number(session?.weekday) === day) || null;
}

function workoutDoneForDate(workoutLog, dateKey) {
  return arr(workoutLog).some((entry) => {
    const key =
      cleanText(entry?.dateKey) ||
      cleanText(entry?.startedAt).slice(0, 10) ||
      cleanText(entry?.finishedAt).slice(0, 10);
    return key === dateKey;
  });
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

function isSameDate(value, dateKey) {
  if (!value || !dateKey) return false;
  return String(value).slice(0, 10) === dateKey;
}

async function buildHealthFitnessActions(goal, dateKey) {
  const [workoutPlan, workoutLog, nutritionPlan, nutritionLog, habits, cardioLog] =
    await Promise.all([
      safeLoad("loadWorkoutPlan", loadWorkoutPlan, null),
      safeLoad("loadWorkoutLog", loadWorkoutLog, []),
      safeLoad("loadNutritionPlan", loadNutritionPlan, null),
      safeLoad("loadNutritionLog", () => loadNutritionLog(dateKey), []),
      safeLoad("loadHabits", loadHabits, []),
      safeLoad("loadCardioLog", loadCardioLog, []),
    ]);

  const actions = [];

  if (goal.modules.includes("workout")) {
    const session = sessionForDate(workoutPlan, dateKey);
    const completed = workoutDoneForDate(workoutLog, dateKey);
    if (session) {
      actions.push(
        makeAction({
          goalId: goal.id,
          source: "workout",
          priority: "high",
          completed,
          title: completed
            ? `${session.label || "Workout"} completed`
            : `Complete ${session.label || "today's workout"}`,
          detail: session.focus ? `Focus: ${session.focus}` : "",
        })
      );
    } else if (!completed) {
      actions.push(
        makeAction({
          goalId: goal.id,
          source: "workout",
          priority: "medium",
          title: "Move for 20 minutes",
          detail: "No planned lifting session today, so keep momentum with light movement.",
        })
      );
    }
  }

  if (goal.modules.includes("nutrition")) {
    const totals = nutritionTotals(nutritionLog);
    const targetProtein = n(
      nutritionPlan?.targets?.macros?.proteinG,
      n(nutritionPlan?.macros?.proteinG, n(nutritionPlan?.macros?.p, 0))
    );
    const targetCalories = n(
      nutritionPlan?.targets?.calories,
      n(nutritionPlan?.calories, n(nutritionPlan?.kcal, 0))
    );
    if (targetProtein > 0) {
      const completed = totals.protein >= targetProtein * 0.9;
      actions.push(
        makeAction({
          goalId: goal.id,
          source: "nutrition",
          priority: "high",
          completed,
          title: completed
            ? `Protein target hit: ${Math.round(totals.protein)}g`
            : `Hit ${Math.round(targetProtein)}g protein`,
          detail: `${Math.round(totals.protein)}g logged so far${
            targetCalories
              ? `, ${Math.round(totals.calories)}/${Math.round(targetCalories)} kcal`
              : ""
          }.`,
        })
      );
    } else {
      actions.push(
        makeAction({
          goalId: goal.id,
          source: "nutrition",
          priority: "medium",
          completed: arr(nutritionLog).length > 0,
          title:
            arr(nutritionLog).length > 0 ? "Food logged today" : "Log your first meal",
          detail: "Nutrition targets will improve once a plan is set.",
        })
      );
    }
  }

  if (goal.modules.includes("habits")) {
    const habitList = arr(habits);
    const pending = habitList.filter((habit) => !isDoneToday(habit));
    if (habitList.length) {
      actions.push(
        makeAction({
          goalId: goal.id,
          source: "habits",
          priority: pending.length ? "medium" : "low",
          completed: pending.length === 0,
          title: pending.length
            ? `Complete habit: ${pending[0].name}`
            : "Habits complete",
          detail: `${habitList.length - pending.length}/${habitList.length} habits done today.`,
        })
      );
    }
  }

  if (goal.modules.includes("cardio")) {
    const todayCardio = arr(cardioLog).filter((entry) =>
      isSameDate(entry?.startedAt || entry?.dateKey, dateKey)
    );
    const cardioMinutes = todayCardio.reduce(
      (sum, entry) => sum + Math.round(n(entry?.durationS) / 60),
      0
    );
    actions.push(
      makeAction({
        goalId: goal.id,
        source: "cardio",
        priority: "medium",
        completed: cardioMinutes >= 20,
        title:
          cardioMinutes >= 20
            ? `${cardioMinutes} min cardio logged`
            : "Get 20 minutes easy cardio or steps",
        detail: cardioMinutes
          ? `${cardioMinutes} minutes logged today.`
          : "A walk is enough if recovery is low.",
      })
    );
  }

  return actions;
}

async function buildPlannerActions(goal, dateKey) {
  const todos = await safeLoad("loadTodos", loadTodos, []);
  const todayTodos = getTodosForDate(todos, dateKey, { includeDone: true });
  const openTodos = todayTodos.filter(
    (todo) => !(todo.doneAt || todo.completedDates?.[dateKey] || todo.done)
  );
  if (openTodos.length) {
    const picked =
      openTodos.find((todo) => todo.priority === "high") || openTodos[0];
    return [
      makeAction({
        goalId: goal.id,
        source: "planner",
        priority: picked.priority || "medium",
        completed: false,
        title: picked.title,
        detail: picked.notes || "Pulled from today's planner.",
      }),
    ];
  }
  return [
    makeAction({
      goalId: goal.id,
      source: "planner",
      priority: "medium",
      completed: false,
      title: `Choose one next step for ${goal.title}`,
      detail: "No goal task is scheduled today. Add one concrete action.",
    }),
  ];
}

function genericAction(goal) {
  switch (goal.domain) {
    case "finance":
      return makeAction({
        goalId: goal.id,
        source: "finance",
        priority: "medium",
        title: "Review money progress",
        detail: "Check the next action that moves this financial goal forward.",
      });
    case "learning":
      return makeAction({
        goalId: goal.id,
        source: "learning",
        priority: "medium",
        title: "Do one focused learning block",
        detail: "Keep it small enough to complete today.",
      });
    case "business":
      return makeAction({
        goalId: goal.id,
        source: "business",
        priority: "medium",
        title: "Complete one business-building action",
        detail: "One useful call, email, decision, build task, or sale action.",
      });
    case "project":
      return makeAction({
        goalId: goal.id,
        source: "project",
        priority: "medium",
        title: "Complete one project milestone task",
        detail: "Pick the action that removes the most friction.",
      });
    case "family":
      return makeAction({
        goalId: goal.id,
        source: "family",
        priority: "medium",
        title: "Handle one family or household priority",
        detail: "Small admin done daily prevents pile-ups.",
      });
    default:
      return makeAction({
        goalId: goal.id,
        source: "planner",
        priority: "medium",
        title: `Move ${goal.title} forward`,
        detail: "One clear action is enough for today.",
      });
  }
}

export async function buildDailyGoalActions(dateKey = todayKey()) {
  const goal = await getPrimaryGoal();
  if (!goal) return [];
  const g = normalizeGoal(goal);
  const actions = [];

  if (g.domain === "health" || g.domain === "fitness") {
    actions.push(...(await buildHealthFitnessActions(g, dateKey)));
  }

  if (g.modules.includes("planner") || !actions.length) {
    actions.push(...(await buildPlannerActions(g, dateKey)));
  }

  if (g.domain === "finance") {
    const fp = financePlan(g);
    if (fp && fp.remaining > 0) {
      const stale = fp.daysSinceUpdate == null || fp.daysSinceUpdate >= 7;
      actions.unshift(
        stale
          ? makeAction({
              goalId: g.id,
              source: "finance",
              priority: "high",
              title: `Update your ${g.title} balance`,
              detail: `Last updated ${fp.lastUpdated || "never"}. Kirox needs a current number to keep your pace right.`,
            })
          : makeAction({
              goalId: g.id,
              source: "finance",
              priority: fp.onPace === false ? "high" : "medium",
              title: fp.perWeek != null
                ? `${fp.direction === "save" ? "Set aside" : "Pay"} ${formatMoney(fp.perWeek)} this week`
                : `Move ${g.title} forward`,
              detail: describeFinancePlan(fp),
            })
      );
    }
  }

  if (!actions.length) actions.push(genericAction(g));

  const rank = { high: 0, medium: 1, low: 2 };
  return actions
    .filter((action) => !!action?.title)
    .sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1))
    .slice(0, 6);
}

export async function ensureStarterGoalFromOnboarding(draft = {}) {
  const current = await loadGoals();
  if (current.some((goal) => goal.status === "active")) return current;
  const title = cleanText(
    draft.primaryGoal || draft.goal || draft.title,
    "Build a better routine"
  );
  const domain = cleanText(
    draft.domain,
    /weight|fat|muscle|fitness|health/i.test(title) ? "health" : "general"
  );
  return addGoal({
    title,
    domain,
    why: cleanText(draft.why),
    targetDate: cleanText(draft.targetDate),
    priority: "primary",
    status: "active",
    metrics: draft.metrics || {},
    blockers: arr(draft.blockers),
  });
}

export default {
  GOALS_KEY,
  GOAL_DOMAINS,
  GOAL_MODULES,
  loadGoals,
  saveGoals,
  addGoal,
  updateGoal,
  deleteGoal,
  getPrimaryGoal,
  buildDailyGoalActions,
  calculateGoalProgress,
  ensureStarterGoalFromOnboarding,
};
