// lib/aiActions.js
// Parses structured action commands from AI responses and executes them.
// The AI can append a JSON action block to its reply.
// This keeps the visible response readable while allowing real app mutations.

import {
    addFoodToLog,
    addWaterForDate,
    todayKey,
} from "../components/nutritionStore";
import { addTodo } from "../components/todoStore";
import {
    GOAL_DOMAINS,
    GOAL_MODULES,
    addGoal,
    getPrimaryGoal,
    updateGoal,
} from "./goalEngine";
import {
    buildNextWeekGoalPlan,
    createNextWeekGoalPlanTodos,
    summarizeGeneratedPlan,
} from "./goalPlannerEngine";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isStr(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function toStr(v, fallback = "") {
  const text = String(v ?? "").trim();
  return text || fallback;
}

function isNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function toNum(v) {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : null;
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

function cleanArray(v) {
  return arr(v)
    .map((x) => String(x ?? "").trim())
    .filter(Boolean);
}

function safeDomain(domain) {
  const value = String(domain || "general").toLowerCase().trim();
  return GOAL_DOMAINS.includes(value) ? value : "general";
}

function safeModules(modules, fallback = []) {
  const picked = cleanArray(modules)
    .map((m) => m.toLowerCase())
    .filter((m) => GOAL_MODULES.includes(m));

  return picked.length ? picked : fallback;
}

function safePriority(priority, fallback = "medium") {
  const value = String(priority || "").toLowerCase().trim();
  return ["high", "medium", "low"].includes(value) ? value : fallback;
}

function safeGoalPriority(priority, fallback = "secondary") {
  const value = String(priority || "").toLowerCase().trim();
  return ["primary", "secondary"].includes(value) ? value : fallback;
}

function safeStatus(status, fallback = "active") {
  const value = String(status || "").toLowerCase().trim();
  return ["active", "paused", "completed", "archived"].includes(value)
    ? value
    : fallback;
}

function safeMetricKey(key) {
  const value = String(key || "").trim();

  const allowed = [
    "startWeightKg",
    "currentWeightKg",
    "targetWeightKg",
    "startAmount",
    "currentAmount",
    "targetAmount",
    "current",
    "target",
    "progressPercent",
  ];

  return allowed.includes(value) ? value : "";
}

function buildGoalTaskNotes(action = {}, goal = null) {
  const lines = [
    "[Kirox Goal Task]",
    goal?.title ? `Goal: ${goal.title}` : null,
    action.reason ? `Reason: ${action.reason}` : null,
    action.notes ? `Notes: ${action.notes}` : null,
  ].filter(Boolean);

  return lines.join("\n");
}

function validateAction(action) {
  const type = String(action.type || "").toLowerCase();

  if (type === "log_food") {
    if (!isStr(action.name)) return "missing food name";

    const cal = toNum(action.calories);
    if (cal === null || cal < 0 || cal > 9999) return "invalid calories";

    for (const k of ["protein", "carbs", "fat"]) {
      const v = toNum(action[k] ?? 0);
      if (v === null || v < 0 || v > 999) return `invalid ${k}`;
    }

    const qty = toNum(action.qty ?? 1);
    if (qty === null || qty <= 0 || qty > 9999) return "invalid qty";

    return null;
  }

  if (type === "add_todo") {
    if (!isStr(action.title)) return "missing task title";
    if (action.title.length > 300) return "title too long";
    return null;
  }

  if (type === "log_water") {
    const ml = toNum(action.ml);
    if (ml === null || ml <= 0 || ml > 5000) {
      return "invalid ml, must be 1 to 5000";
    }
    return null;
  }

  if (type === "substitute_exercise") {
    const name = action.exerciseName || action.currentExercise;
    if (!isStr(name)) return "missing exerciseName";
    return null;
  }

  if (type === "add_goal") {
    if (!isStr(action.title)) return "missing goal title";
    if (action.title.length > 160) return "goal title too long";
    return null;
  }

  if (type === "update_primary_goal") {
    const hasUsefulPatch =
      isStr(action.title) ||
      isStr(action.why) ||
      isStr(action.targetDate) ||
      isStr(action.weeklyFocus) ||
      isStr(action.status) ||
      isStr(action.priority) ||
      action.metrics ||
      Array.isArray(action.blockers) ||
      Array.isArray(action.modules);

    if (!hasUsefulPatch) return "missing goal update fields";
    return null;
  }

  if (type === "set_weekly_focus") {
    if (!isStr(action.weeklyFocus)) return "missing weeklyFocus";
    if (action.weeklyFocus.length > 220) return "weeklyFocus too long";
    return null;
  }

  if (type === "set_goal_metric") {
    if (!safeMetricKey(action.metricKey)) return "invalid metricKey";
    const value = toNum(action.value);
    if (value === null || value < -999999999 || value > 999999999) {
      return "invalid metric value";
    }
    return null;
  }

  if (type === "add_goal_task") {
    if (!isStr(action.title)) return "missing goal task title";
    if (action.title.length > 300) return "goal task title too long";
    return null;
  }

  if (type === "preview_next_week_plan") {
    return null;
  }

  if (type === "create_next_week_plan") {
    return null;
  }

  if (type === "set_run_goal") {
    if (!["5k", "10k", "half", "marathon"].includes(String(action.race || "").toLowerCase())) return "invalid race";
    if (action.raceDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(action.raceDate))) return "invalid raceDate";
    const rpw = toNum(action.runsPerWeek ?? 3);
    if (rpw === null || rpw < 2 || rpw > 6) return "invalid runsPerWeek";
    return null;
  }

  if (type === "add_injury" || type === "remove_injury") {
    if (!isStr(action.label)) return "missing injury label";
    return null;
  }

  return null;
}

// ─── Action executor ──────────────────────────────────────────────────────────

/**
 * Given a structured action object from the AI, execute it and return
 * a plain-English result string to append to the AI's reply.
 */
export async function executeAIAction(action = {}, handlers = {}) {
  const type = String(action.type || "").toLowerCase();

  const validationError = validateAction(action);
  if (validationError) {
    console.log("executeAIAction rejected:", type, validationError);
    return null;
  }

  try {
    if (type === "log_food") {
      // calories/macros are totals for the whole portion; qty/amount only describes its size
      const cal = Math.round(toNum(action.calories) ?? 0);
      const portion = toNum(action.qty) ?? toNum(action.amount) ?? 1;
      const item = {
        name:     String(action.name).trim(),
        label:    String(action.name).trim(),
        amount:   portion > 0 ? portion : 1,
        unit:     String(action.unit || "serving"),
        calories: cal,
        kcal:     cal,
        macros: {
          proteinG: Math.max(0, toNum(action.protein) ?? 0),
          carbsG:   Math.max(0, toNum(action.carbs)   ?? 0),
          fatsG:    Math.max(0, toNum(action.fat)     ?? 0),
        },
        category: action.category || "other",
        tags: ["ai_added"],
      };
      const result = await addFoodToLog(todayKey(), item, 1);
      if (result?.ok) {
        return `✓ Logged ${item.name} (${item.calories} kcal) to today's food diary.`;
      }
      return `Couldn't log ${item.name}: ${result?.error || "unknown error"}`;
    }

    if (type === "add_todo") {
      await addTodo({
        title:      action.title || "Task",
        notes:      action.notes || "",
        dateKey:    action.dateKey  || todayKey(),
        time:       action.time || "",
        priority:   safePriority(action.priority, "medium"),
        recurrence: action.recurrence || { type: "none" },
        notificationsEnabled:
          action.notificationsEnabled !== undefined
            ? !!action.notificationsEnabled
            : true,
        remindMinutesBefore:
          toNum(action.remindMinutesBefore) ?? toNum(action.notifyMinutesBefore) ?? 30,
      });
      return `✓ Added task: "${action.title}"`;
    }

    if (type === "log_water") {
      const ml = Math.round(toNum(action.ml) ?? 250);
      await addWaterForDate(todayKey(), ml);
      return `✓ Logged ${ml}ml of water.`;
    }

    if (type === "substitute_exercise") {
      if (typeof handlers?.onSubstituteExercise === "function") {
        return await handlers.onSubstituteExercise(action);
      }

      const exerciseName = action.exerciseName || action.currentExercise || "this exercise";
      const alternatives = Array.isArray(action.alternatives)
        ? action.alternatives.filter(Boolean).slice(0, 3).join(", ")
        : "";

      return alternatives
        ? `Suggested swap for ${exerciseName}: ${alternatives}.`
        : `Kirox suggests swapping ${exerciseName} for a safer or more practical option.`;
    }

    // ── Goal-aware actions ─────────────────────────────────────────────────────

    if (type === "add_goal") {
      const domain = safeDomain(action.domain);

      const modules = safeModules(
        action.modules,
        domain === "health" || domain === "fitness"
          ? ["planner", "workout", "nutrition", "habits", "cardio"]
          : ["planner", "habits", "calendar", "notes"]
      );

      const goalPayload = {
        title: toStr(action.title, "New goal"),
        domain,
        why: toStr(action.why),
        targetDate: toStr(action.targetDate),
        status: safeStatus(action.status, "active"),
        priority: safeGoalPriority(action.priority, "primary"),
        modules,
        blockers: cleanArray(action.blockers),
        weeklyFocus: toStr(action.weeklyFocus),
        metrics:
          action.metrics && typeof action.metrics === "object" && !Array.isArray(action.metrics)
            ? action.metrics
            : {},
        notes: toStr(action.notes),
      };

      await addGoal(goalPayload);

      return `\u2713 Created ${goalPayload.priority} goal: "${goalPayload.title}".`;
    }

    if (type === "update_primary_goal") {
      const goal = await getPrimaryGoal();

      if (!goal) {
        return "No primary goal found. Create a primary goal first.";
      }

      const patch = {};

      if (isStr(action.title)) patch.title = toStr(action.title);
      if (isStr(action.why)) patch.why = toStr(action.why);
      if (isStr(action.targetDate)) patch.targetDate = toStr(action.targetDate);
      if (isStr(action.weeklyFocus)) patch.weeklyFocus = toStr(action.weeklyFocus);
      if (isStr(action.status)) patch.status = safeStatus(action.status, goal.status);
      if (isStr(action.priority)) patch.priority = safeGoalPriority(action.priority, goal.priority);

      if (Array.isArray(action.blockers)) {
        patch.blockers = cleanArray(action.blockers);
      }

      if (Array.isArray(action.modules)) {
        patch.modules = safeModules(action.modules, goal.modules || []);
      }

      if (
        action.metrics &&
        typeof action.metrics === "object" &&
        !Array.isArray(action.metrics)
      ) {
        patch.metrics = {
          ...(goal.metrics || {}),
          ...action.metrics,
        };
      }

      await updateGoal(goal.id, patch);

      return `\u2713 Updated primary goal: "${goal.title}".`;
    }

    if (type === "set_weekly_focus") {
      const goal = await getPrimaryGoal();

      if (!goal) {
        return "No primary goal found. Create a primary goal first.";
      }

      const weeklyFocus = toStr(action.weeklyFocus);
      await updateGoal(goal.id, { weeklyFocus });

      return `\u2713 Set this week's focus for "${goal.title}": ${weeklyFocus}`;
    }

    if (type === "set_goal_metric") {
      const goal = await getPrimaryGoal();

      if (!goal) {
        return "No primary goal found. Create a primary goal first.";
      }

      const metricKey = safeMetricKey(action.metricKey);
      const value = toNum(action.value);

      await updateGoal(goal.id, {
        metrics: {
          ...(goal.metrics || {}),
          [metricKey]: value,
        },
      });

      return `\u2713 Updated ${metricKey} for "${goal.title}" to ${value}.`;
    }

    if (type === "add_goal_task") {
      const goal = await getPrimaryGoal();

      const dateKey = action.dateKey || todayKey();

      await addTodo({
        title: toStr(action.title, "Goal task"),
        notes: buildGoalTaskNotes(action, goal),
        dateKey,
        time: toStr(action.time),
        priority: safePriority(action.priority, "medium"),
        source: "goal_ai",
        goalId: goal?.id || null,
        recurrence: action.recurrence || { type: "none" },
        notificationsEnabled:
          action.notificationsEnabled !== undefined
            ? !!action.notificationsEnabled
            : true,
        remindMinutesBefore:
          toNum(action.remindMinutesBefore) ?? toNum(action.notifyMinutesBefore) ?? 30,
      });

      return `\u2713 Added goal task: "${action.title}"${goal?.title ? ` for "${goal.title}"` : ""}.`;
    }

    if (type === "preview_next_week_plan") {
      const plan = await buildNextWeekGoalPlan({
        date: new Date(),
      });

      if (!plan.ok) {
        return plan.message || "No next week plan could be generated.";
      }

      const summary = summarizeGeneratedPlan(plan);

      return `Here is the suggested next week plan:\n\n${summary}`;
    }

    if (type === "create_next_week_plan") {
      const result = await createNextWeekGoalPlanTodos({
        date: new Date(),
      });

      if (!result.ok) {
        return result.message || "No next week plan could be created.";
      }

      return `\u2713 ${result.message}`;
    }

    if (type === "set_run_goal") {
      const { setRunGoal, RACES } = await import("./runCoach");
      const race = String(action.race).toLowerCase();
      const state = await setRunGoal({ race, raceDate: action.raceDate || null, runsPerWeek: toNum(action.runsPerWeek ?? 3) });
      const week = state?.current;
      import("./weeklyCoach").then((m) => m.refreshWeeklyReport()).catch(() => {});
      return `\u2713 Run plan set: ${RACES[race].label}${action.raceDate ? ` on ${action.raceDate}` : ""}. This week: ${week?.targetKm ?? 0} km, long run ${week?.longKm ?? 0} km. See it on the Cardio screen.`;
    }

    if (type === "add_injury") {
      const { addInjury } = await import("./injuryStore");
      const label = String(action.label).trim().slice(0, 60);
      await addInjury(label);
      try {
        const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
        queueCoachBrainRefresh(1500, "injury_added");
      } catch {}
      import("./weeklyCoach").then((m) => m.refreshWeeklyReport()).catch(() => {});
      return `\u2713 Noted: ${label}. Sessions will swap out exercises that load it, and runs will ease off until you clear it.`;
    }

    if (type === "remove_injury") {
      const { getInjuries, removeInjury } = await import("./injuryStore");
      const want = String(action.label).trim().toLowerCase();
      const list = await getInjuries();
      const match = list.find((i) => String(i.label).toLowerCase() === want)
        || list.find((i) => String(i.label).toLowerCase().includes(want) || want.includes(String(i.label).toLowerCase()));
      if (!match) return "I couldn't find that injury in your list, so nothing changed.";
      await removeInjury(match.id);
      import("./weeklyCoach").then((m) => m.refreshWeeklyReport()).catch(() => {});
      return `\u2713 Cleared: ${match.label}. Training goes back to the full plan.`;
    }

    return null;
  } catch (e) {
    console.log("executeAIAction failed:", type, e?.message || e);
    return null;
  }
}

// ─── Response parser ──────────────────────────────────────────────────────────

/**
 * Splits an AI reply into:
 *   - displayText: what the user sees (the readable reply)
 *   - actions: array of action objects to execute
 *
 * The AI is asked to optionally append:
 *   <!--ACTION {"type":"log_food","name":"Banana",...} -->
 */
export function parseAIResponse(rawText = "") {
  const actionRegex = /<!--ACTION\s+(\{[\s\S]*?\})\s*-->/g;
  const actions = [];
  let match;

  while ((match = actionRegex.exec(rawText)) !== null) {
    try {
      const obj = JSON.parse(match[1]);
      if (obj?.type) actions.push(obj);
    } catch {
      // malformed JSON from AI — ignore it
    }
  }

  const displayText = rawText.replace(actionRegex, "").trim();
  return { displayText, actions };
}

// ─── System prompt addon ──────────────────────────────────────────────────────
// Append this to CONTEXT_PROMPTS in aiHelper.js for action-aware screens:

export const ACTION_PROMPT_ADDON = `
You can optionally perform actions in the app by appending a special comment at the end of your reply.
Only do this when the user clearly wants to log, add, create, update, plan, or schedule something in Kirox.

The action comment must be valid JSON and must appear at the very end of your reply on its own line.

Existing actions:

To log food (calories, protein, carbs and fat are TOTALS for the whole portion; qty + unit describe the portion size):
<!--ACTION {"type":"log_food","name":"Chicken breast","calories":248,"protein":46,"carbs":0,"fat":5,"unit":"g","qty":150} -->
<!--ACTION {"type":"log_food","name":"Banana","calories":210,"protein":2,"carbs":54,"fat":1,"unit":"each","qty":2} -->

To add a task:
<!--ACTION {"type":"add_todo","title":"Drink 2L of water","dateKey":"2026-06-01","time":"09:00","priority":"medium"} -->

To log water:
<!--ACTION {"type":"log_water","ml":500} -->

To suggest an exercise substitution during a workout:
<!--ACTION {"type":"substitute_exercise","exerciseName":"Bench Press","alternatives":["Incline Dumbbell Press","Machine Chest Press"],"reason":"shoulder feels irritated on the barbell pattern"} -->

Goal-aware actions:

To create a new goal:
<!--ACTION {"type":"add_goal","title":"Lose 15kg","domain":"health","why":"Improve energy and confidence","targetDate":"2026-12-01","priority":"primary","modules":["planner","workout","nutrition","habits","cardio","photos","measurements"],"blockers":["evening snacking","busy schedule"],"metrics":{"startWeightKg":100,"currentWeightKg":100,"targetWeightKg":85}} -->

To set a strength goal, use metrics exerciseName + targetKg (a one-rep max); Kirox tracks the estimated max from logged sets:
<!--ACTION {"type":"add_goal","title":"Bench 100kg","domain":"fitness","targetDate":"2027-06-30","priority":"secondary","metrics":{"exerciseName":"Barbell Bench Press","targetKg":100}} -->

When a goal timeline says the date is unrealistic and the user agrees to move it, update targetDate:
<!--ACTION {"type":"update_primary_goal","targetDate":"2027-04-15"} -->

To update the user's primary goal:
<!--ACTION {"type":"update_primary_goal","weeklyFocus":"Hit protein early and complete 4 planned sessions","blockers":["late-night snacking","poor sleep"]} -->

To set this week's focus:
<!--ACTION {"type":"set_weekly_focus","weeklyFocus":"Complete 4 workouts and hit protein before dinner"} -->

To update a goal metric:
<!--ACTION {"type":"set_goal_metric","metricKey":"currentWeightKg","value":96.5} -->

Allowed metricKey values:
startWeightKg, currentWeightKg, targetWeightKg, startAmount, currentAmount, targetAmount, current, target, progressPercent

To add a goal task:
<!--ACTION {"type":"add_goal_task","title":"Plan two high-protein breakfasts","dateKey":"2026-06-02","time":"08:00","priority":"high","reason":"Protein was the main weakness in the weekly review"} -->

To preview next week's plan without adding tasks:
<!--ACTION {"type":"preview_next_week_plan"} -->

To create next week's planner tasks from the goal and weekly review:
<!--ACTION {"type":"create_next_week_plan"} -->

Coaching actions:

To set a running goal (Kirox then plans and adjusts their runs every week; race is one of 5k, 10k, half, marathon; raceDate is optional):
<!--ACTION {"type":"set_run_goal","race":"marathon","raceDate":"2027-05-01","runsPerWeek":4} -->

When the user tells you something hurts or is injured (Kirox swaps exercises that load it and eases off running):
<!--ACTION {"type":"add_injury","label":"sore left shoulder"} -->

When the user says an injury has cleared up:
<!--ACTION {"type":"remove_injury","label":"sore left shoulder"} -->

Rules:
- At most one action per reply.
- Never guess private data.
- Only create or update goals when the user clearly asks for it or gives enough detail.
- Only create next week's plan when the user clearly asks to add or build the plan.
- Only log an injury when the user says something actually hurts or is injured, not for normal muscle soreness after training. If it sounds serious (sharp pain, swelling, numbness), also tell them to see a physio or doctor.
- If unsure, explain what you would do and ask the user to confirm.
- The action comment must appear at the very end of your reply on its own line.
- Your visible reply must still make sense without the action comment.
`.trim();

export default {
  executeAIAction,
  parseAIResponse,
  ACTION_PROMPT_ADDON,
};