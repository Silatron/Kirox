import { addTodo, loadTodos } from "../components/todoStore";
import { getPrimaryGoal } from "./goalEngine";
import { describeFinancePlan, financePlan, formatMoney } from "./goalMath";
import { buildWeeklyReview, buildReviewNarrative, buildReviewDrivenTasks as buildReviewDrivenTasksFromEngine } from "./weeklyReviewEngine";

const GENERATED_TAG = "[Kirox Goal Plan]";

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

function startOfNextWeek(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);

  const day = d.getDay(); // 0 = Sunday
  const daysUntilNextMonday = day === 0 ? 1 : 8 - day;

  d.setDate(d.getDate() + daysUntilNextMonday);
  return d;
}

function buildNextWeekDays(date = new Date()) {
  const start = startOfNextWeek(date);

  return Array.from({ length: 7 }, (_, index) => {
    const d = addDays(start, index);

    return {
      index,
      date: d,
      dateKey: toDateKey(d),
      label: d.toLocaleDateString(undefined, { weekday: "long" }),
      shortLabel: d.toLocaleDateString(undefined, { weekday: "short" }),
    };
  });
}

function weekLabel(days = []) {
  if (!days.length) return "Next week";

  const first = days[0].date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });

  const last = days[days.length - 1].date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });

  return `${first} to ${last}`;
}

function normaliseTitle(title = "") {
  return String(title || "")
    .toLowerCase()
    .replace(GENERATED_TAG.toLowerCase(), "")
    .replace(/\s+/g, " ")
    .trim();
}

function hasExistingTodo(todos = [], title, dateKey) {
  const target = normaliseTitle(title);

  return arr(todos).some((todo) => {
    const sameDate = cleanText(todo?.dateKey) === dateKey;
    const sameTitle = normaliseTitle(todo?.title) === target;
    return sameDate && sameTitle;
  });
}

function priorityForSource(source) {
  switch (source) {
    case "sleep":
    case "nutrition":
    case "workout":
      return "high";
    case "planner":
    case "project":
    case "business":
    case "finance":
      return "high";
    case "cardio":
    case "habits":
      return "medium";
    default:
      return "medium";
  }
}

function defaultTimeForSource(source, fallback = "09:00") {
  switch (source) {
    case "sleep":
      return "21:00";
    case "nutrition":
      return "08:00";
    case "workout":
      return "17:30";
    case "cardio":
      return "07:30";
    case "planner":
      return "08:30";
    case "habits":
      return "19:00";
    case "finance":
      return "12:30";
    case "learning":
      return "19:30";
    case "business":
      return "09:30";
    case "project":
      return "18:30";
    case "family":
      return "17:00";
    default:
      return fallback;
  }
}

function makeTask({
  day,
  title,
  notes = "",
  source = "planner",
  priority = null,
  time = null,
  goal = null,
}) {
  return {
    id: `generated_${source}_${day.dateKey}_${Math.random().toString(36).slice(2, 7)}`,
    title: cleanText(title, "Goal task"),
    notes: [
      GENERATED_TAG,
      goal?.title ? `Goal: ${goal.title}` : null,
      notes ? `Notes: ${notes}` : null,
    ]
      .filter(Boolean)
      .join("\n"),
    dateKey: day.dateKey,
    time: time || defaultTimeForSource(source),
    priority: priority || priorityForSource(source),
    source: `goal_${source}`,
    goalId: goal?.id || null,
    recurrence: { type: "none" },
    notificationsEnabled: true,
    remindMinutesBefore: 30,
  };
}

function addUniqueTask(tasks, task) {
  const key = `${task.dateKey}_${normaliseTitle(task.title)}`;

  if (tasks.some((item) => `${item.dateKey}_${normaliseTitle(item.title)}` === key)) {
    return tasks;
  }

  return [...tasks, task];
}

function addRecommendedActionTasks(tasks, review, goal, days) {
  const recommended = arr(review?.recommendedActions).slice(0, 3);
  const nextFocus = review?.nextFocus || {};
  const source = cleanText(nextFocus.source, "planner");

  const slots = [0, 2, 4];

  recommended.forEach((action, index) => {
    const day = days[slots[index] ?? index];

    tasks = addUniqueTask(
      tasks,
      makeTask({
        day,
        source,
        goal,
        title: action,
        notes: `Weekly review (score ${review?.score || "--"}): ${cleanText(nextFocus.title, "Next week focus")}. ${cleanText(nextFocus.detail)}${review?.narrative ? `\n\n${review.narrative.substring(0, 180)}` : ""}`,
      })
    );
  });

  return tasks;
}

function buildHealthFitnessTasks({ tasks, goal, review, days }) {
  const modules = arr(goal?.modules);
  const nextFocus = review?.nextFocus || {};
  const source = cleanText(nextFocus.source);

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[0],
      goal,
      source: "planner",
      priority: "high",
      time: "08:00",
      title: "Set this week's health plan",
      notes: "Confirm training days, food plan, shopping needs and the one thing that matters most this week.",
    })
  );

  if (modules.includes("nutrition")) {
    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[0],
        goal,
        source: "nutrition",
        priority: source === "nutrition" ? "high" : "medium",
        time: "08:15",
        title: "Plan two high-protein meals",
        notes: "Choose meals that make protein easy before the evening scramble starts.",
      })
    );

    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[1],
        goal,
        source: "shopping",
        priority: "medium",
        time: "17:00",
        title: "Add protein staples to shopping list",
        notes: "Greek yoghurt, cottage cheese, chicken, tuna, eggs, protein shakes, or whatever fits the plan.",
      })
    );

    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[3],
        goal,
        source: "nutrition",
        priority: "medium",
        time: "12:00",
        title: "Midweek protein check",
        notes: "Check whether protein is being hit before dinner. Adjust snacks if needed.",
      })
    );
  }

  if (modules.includes("workout")) {
    const workoutTarget = review?.workout?.completed <= 2 ? "Schedule 3 workouts" : "Schedule workouts";

    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[0],
        goal,
        source: "workout",
        priority: "high",
        time: "17:30",
        title: workoutTarget,
        notes: "Put the sessions into the week before the week starts stealing time.",
      })
    );

    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[2],
        goal,
        source: "workout",
        priority: "medium",
        time: "17:30",
        title: "Complete midweek training session",
        notes: "Use readiness to adjust intensity. Do not skip automatically unless recovery is genuinely low.",
      })
    );
  }

  if (modules.includes("cardio")) {
    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[1],
        goal,
        source: "cardio",
        priority: "medium",
        time: "07:30",
        title: "20-minute easy walk or cardio",
        notes: "Keep it easy. This is for momentum and recovery, not punishment.",
      })
    );

    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[5],
        goal,
        source: "cardio",
        priority: "medium",
        time: "09:00",
        title: "Second easy cardio session",
        notes: "Repeat a route if possible so Kirox can compare progress properly.",
      })
    );
  }

  if (modules.includes("habits")) {
    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[0],
        goal,
        source: "habits",
        priority: "medium",
        time: "19:00",
        title: "Pick one keystone habit for the week",
        notes: "One habit done daily beats five habits half-done.",
      })
    );
  }

  if (modules.includes("measurements") || modules.includes("photos")) {
    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[6],
        goal,
        source: "measurements",
        priority: "medium",
        time: "08:30",
        title: "Log weekly progress check",
        notes: "Weight, measurements and progress photo if useful. Same lighting, same angle, no drama.",
      })
    );
  }

  if (source === "sleep") {
    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[0],
        goal,
        source: "sleep",
        priority: "high",
        time: "21:00",
        title: "Set a fixed bedtime for three nights",
        notes: "Weekly review identified sleep as the main limiter. Protect bedtime like an appointment.",
      })
    );
  }

  return tasks;
}

function buildFinanceTasks({ tasks, goal, review, days }) {
  // Use the goal's real numbers: what's left, what's needed per week, and the pace so far
  const fp = financePlan(goal);
  const save = fp?.direction !== "pay_down";
  const weekly = fp?.perWeek != null ? formatMoney(fp.perWeek) : null;
  const summary = fp ? describeFinancePlan(fp) : "";

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[0],
      goal,
      source: "finance",
      priority: "high",
      time: "12:30",
      title: weekly
        ? `${save ? "Transfer" : "Pay"} ${weekly} toward ${cleanText(goal?.title, "your money goal")}`
        : "Review money goal progress",
      notes: weekly
        ? `${summary}. Do it on payday or first thing this week so it actually happens.`
        : "Add a target amount and date to the goal so Kirox can work out the weekly amount.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[2],
      goal,
      source: "finance",
      priority: fp?.onPace === false ? "high" : "medium",
      time: "12:30",
      title: fp?.onPace === false ? "Find one cost to cut or one extra income action" : "Complete one savings or income action",
      notes: fp?.onPace === false
        ? `Behind pace: ${summary}. Cancel a subscription, sell one thing, or pick up an extra shift.`
        : "Transfer money, reduce one cost, follow up one invoice, or create one income opportunity.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[6],
      goal,
      source: "finance",
      priority: "medium",
      time: "17:00",
      title: "Update your balance in Goals",
      notes: "Enter today's balance on the goal card so Kirox can track your real pace.",
    })
  );

  return tasks;
}

function buildProjectTasks({ tasks, goal, review, days }) {
  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[0],
      goal,
      source: goal.domain === "business" ? "business" : "project",
      priority: "high",
      time: "08:30",
      title: "Choose the week's main milestone",
      notes: "Pick one outcome that would make the week a win.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[1],
      goal,
      source: goal.domain === "business" ? "business" : "project",
      priority: "high",
      time: "18:30",
      title: "Complete first milestone action",
      notes: "Small, concrete, finishable. No fog-machine task titles.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[3],
      goal,
      source: goal.domain === "business" ? "business" : "project",
      priority: "high",
      time: "18:30",
      title: "Complete second milestone action",
      notes: "Move the project forward before the weekend steals the tools.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[6],
      goal,
      source: goal.domain === "business" ? "business" : "project",
      priority: "medium",
      time: "16:00",
      title: "Review project progress",
      notes: "Record what moved, what blocked progress, and what next week needs.",
    })
  );

  return tasks;
}

function buildLearningTasks({ tasks, goal, review, days }) {
  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[0],
      goal,
      source: "learning",
      priority: "high",
      time: "19:30",
      title: "Choose this week's learning target",
      notes: "Pick one skill, chapter, lesson, tutorial, or practice target.",
    })
  );

  [1, 3, 5].forEach((dayIndex) => {
    tasks = addUniqueTask(
      tasks,
      makeTask({
        day: days[dayIndex],
        goal,
        source: "learning",
        priority: "medium",
        time: "19:30",
        title: "Complete focused learning block",
        notes: "Keep it short enough to actually finish. 20 to 40 minutes is plenty.",
      })
    );
  });

  return tasks;
}

function buildFamilyTasks({ tasks, goal, review, days }) {
  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[0],
      goal,
      source: "family",
      priority: "high",
      time: "17:00",
      title: "Plan family week priorities",
      notes: "Check calendar, shopping, appointments and any household pressure points.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[2],
      goal,
      source: "family",
      priority: "medium",
      time: "17:30",
      title: "Clear one household admin task",
      notes: "One small admin task done midweek prevents the Sunday pile-up.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[6],
      goal,
      source: "family",
      priority: "medium",
      time: "16:30",
      title: "Reset for next week",
      notes: "Calendar, food, bags, uniforms, appointments, shopping. Future-you gets a gift.",
    })
  );

  return tasks;
}

function buildGeneralTasks({ tasks, goal, review, days }) {
  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[0],
      goal,
      source: "planner",
      priority: "high",
      time: "08:30",
      title: "Choose one weekly priority",
      notes: "One clear target for the week. Keep it blunt and useful.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[3],
      goal,
      source: "planner",
      priority: "medium",
      time: "12:30",
      title: "Midweek goal check",
      notes: "Check whether the week is still pointed at the goal.",
    })
  );

  tasks = addUniqueTask(
    tasks,
    makeTask({
      day: days[6],
      goal,
      source: "planner",
      priority: "medium",
      time: "16:30",
      title: "Review the week",
      notes: "Record what worked, what slipped and what next week needs.",
    })
  );

  return tasks;
}

function buildDomainTasks({ tasks, goal, review, days }) {
  switch (goal?.domain) {
    case "health":
    case "fitness":
      return buildHealthFitnessTasks({ tasks, goal, review, days });

    case "finance":
      return buildFinanceTasks({ tasks, goal, review, days });

    case "project":
    case "business":
      return buildProjectTasks({ tasks, goal, review, days });

    case "learning":
      return buildLearningTasks({ tasks, goal, review, days });

    case "family":
      return buildFamilyTasks({ tasks, goal, review, days });

    default:
      return buildGeneralTasks({ tasks, goal, review, days });
  }
}

function buildWeeklyReviewTask(tasks, goal, review, days) {
  return addUniqueTask(
    tasks,
    makeTask({
      day: days[6],
      goal,
      source: "planner",
      priority: "medium",
      time: "17:30",
      title: "Run Kirox weekly review",
      notes: `Check progress (last score ${review?.score || "--"}), update next focus and generate plan.\n${review?.narrative ? review.narrative.substring(0, 200) : "Use the review to turn insights into action."}`,
    })
  );
}

// Note: buildReviewDrivenTasks is now primarily provided by weeklyReviewEngine.js
// for richer, narrative-aware task suggestions from the AI review.
// The planner merges it with domain templates.

export async function buildNextWeekGoalPlan({ date = new Date(), review = null, goal = null } = {}) {
  const days = buildNextWeekDays(date);
  const primaryGoal = goal || review?.goal || (await getPrimaryGoal());
  const weeklyReview = review || (await buildWeeklyReview(date));

  if (!primaryGoal) {
    return {
      ok: false,
      reason: "no_primary_goal",
      weekStart: days[0]?.dateKey,
      weekEnd: days[6]?.dateKey,
      weekLabel: weekLabel(days),
      goal: null,
      tasks: [],
      message: "Create a primary goal first, then Kirox can build the next week plan.",
    };
  }

  let tasks = [];

  tasks = buildDomainTasks({
    tasks,
    goal: primaryGoal,
    review: weeklyReview,
    days,
  });

  // Use the engine's buildReviewDrivenTasks (powered by recommendedActions, narrative, score, risks, nextFocus)
  // for smart, review-aware tasks. Merge with domain templates.
  // This removes previous duplication and ensures best data flow from AI review.
  const engineDriven = buildReviewDrivenTasksFromEngine(weeklyReview, primaryGoal) || [];
  engineDriven.forEach((d, idx) => {
    const day = days[idx % days.length];
    const fullTask = makeTask({
      day,
      goal: primaryGoal,
      source: d.source || "weekly_review",
      priority: d.priority || "medium",
      title: d.title,
      notes: `${d.notes || ""}${weeklyReview.narrative ? `\n\n${weeklyReview.narrative.substring(0, 220)}${weeklyReview.narrative.length > 220 ? "..." : ""}` : ""}`,
    });
    tasks = addUniqueTask(tasks, fullTask);
  });

  tasks = addRecommendedActionTasks(tasks, weeklyReview, primaryGoal, days);
  tasks = buildWeeklyReviewTask(tasks, primaryGoal, weeklyReview, days);

  return {
    ok: true,
    weekStart: days[0].dateKey,
    weekEnd: days[6].dateKey,
    weekLabel: weekLabel(days),
    goal: primaryGoal,
    review: weeklyReview,
    tasks,
    message: `Built ${tasks.length} suggested tasks for ${weekLabel(days)}.`,
  };
}

export async function createNextWeekGoalPlanTodos(options = {}) {
  const plan = await buildNextWeekGoalPlan(options);

  if (!plan.ok) {
    return {
      ...plan,
      created: [],
      skipped: [],
      createdCount: 0,
      skippedCount: 0,
    };
  }

  const existingTodos = await loadTodos();
  const created = [];
  const skipped = [];

  for (const task of plan.tasks) {
    if (hasExistingTodo(existingTodos, task.title, task.dateKey)) {
      skipped.push({
        ...task,
        reason: "duplicate",
      });
      continue;
    }

    try {
      await addTodo({
        title: task.title,
        notes: task.notes,
        dateKey: task.dateKey,
        time: task.time,
        priority: task.priority,
        source: task.source,
        goalId: task.goalId,
        recurrence: task.recurrence || { type: "none" },
        notificationsEnabled: task.notificationsEnabled,
        remindMinutesBefore: task.remindMinutesBefore,
        // Only the high-priority goal tasks get a phone reminder, so the week isn't noisy
        reminderOffset: task.notificationsEnabled && task.priority === "high" ? (task.remindMinutesBefore ?? 30) : null,
      });

      created.push(task);
    } catch (e) {
      skipped.push({
        ...task,
        reason: e?.message || "add_failed",
      });
    }
  }

  return {
    ...plan,
    created,
    skipped,
    createdCount: created.length,
    skippedCount: skipped.length,
    message: `Added ${created.length} task(s) to Planner for ${plan.weekLabel}. ${
      skipped.length ? `${skipped.length} skipped.` : ""
    }`,
  };
}

export function summarizeGeneratedPlan(plan) {
  if (!plan?.ok) return plan?.message || "No plan generated.";

  const byDay = {};

  arr(plan.tasks).forEach((task) => {
    if (!byDay[task.dateKey]) byDay[task.dateKey] = [];
    byDay[task.dateKey].push(task);
  });

  return Object.entries(byDay)
    .map(([dateKey, tasks]) => {
      const items = tasks.map((task) => `- ${task.time || "Anytime"} ${task.title}`).join("\n");
      return `${dateKey}\n${items}`;
    })
    .join("\n\n");
}

export const buildReviewDrivenTasks = buildReviewDrivenTasksFromEngine;

export default {
  buildNextWeekGoalPlan,
  createNextWeekGoalPlanTodos,
  summarizeGeneratedPlan,
};
