// lib/aiImport.js
// "Bring in from Claude or Grok": talk something through in another AI app,
// then paste its answer here and Kirox fills it in.
//   1. buildExternalPrompt() — a prompt to paste into Claude/Grok first: who you
//      are in Kirox right now, and the exact format Kirox can read back.
//   2. extractActions(text) — reads that format from a pasted reply.
//      (No format found → the import screen asks Gemini to convert the text.)
//   3. applyActions(actions) — writes them into Kirox (goals, tasks, food, water,
//      a full workout plan, nutrition targets).

import { executeAIAction } from "./aiActions";

const SUPPORTED = new Set([
  "create_workout_plan",
  "set_nutrition_targets",
  "add_goal",
  "update_primary_goal",
  "set_weekly_focus",
  "set_goal_metric",
  "add_todo",
  "add_goal_task",
  "log_food",
  "log_water",
  "set_run_goal",
  "add_injury",
  "remove_injury",
]);

const MAX_ACTIONS = 40;

// The action types and fields Kirox can read. Shared by the paste-out prompt and the in-app converter.
export const IMPORT_ACTION_SCHEMA = `
Allowed action types (leave out any field you don't know):
- create_workout_plan: title, sessions (each: label, weekday, exercises (each: name, sets, reps, weight, rest)). This REPLACES my whole training plan, so include every session of the week. weekday: 0=Sun, 1=Mon … 6=Sat. weight in kg (0 for bodyweight). rest in seconds. Runs and other cardio go in as an exercise, e.g. {"name":"Easy run","sets":1,"reps":"8 km"}.
- set_nutrition_targets: calories, proteinG, carbsG, fatsG (daily targets).
- add_goal: title, domain (one of health, fitness, finance, project, learning, business, family, general), why, targetDate, priority ("primary" or "secondary"), metrics (optional, e.g. startWeightKg, currentWeightKg, targetWeightKg; or exerciseName and targetKg for a strength goal; or currentAmount, targetAmount).
- set_weekly_focus: weeklyFocus (one short sentence).
- add_todo: title, dateKey, time (24-hour HH:MM), priority (low, medium or high).
- log_food: name, calories, protein, carbs, fat, unit, qty. Numbers are totals for that portion.
- log_water: ml.
- set_run_goal: race (one of 5k, 10k, half, marathon), raceDate (optional), runsPerWeek (2 to 6). Kirox then plans my runs each week and adjusts them.
- add_injury: label (e.g. "sore left knee"). Only for real pain or injury.

Dates are YYYY-MM-DD. Every action needs a "type" field. Valid JSON only: no comments, no trailing commas.

Format example only. The values are made up and are NOT about me:
\`\`\`kirox
[
  {"type":"set_weekly_focus","weeklyFocus":"Example: three easy runs this week"},
  {"type":"add_todo","title":"Example task","dateKey":"2027-01-10","time":"07:00","priority":"medium"}
]
\`\`\`
`.trim();

export const IMPORT_FORMAT_GUIDE = `
How to send changes back to Kirox:
Talk it through with me first, and ask me questions if you need to. Don't send any changes until I've said I'm happy with them. Then end that reply with ONE code block labelled kirox, holding a JSON array of only the changes we agreed. Kirox reads that block and ignores everything else.

${IMPORT_ACTION_SCHEMA}
`.trim();

function str(v, fallback = "") {
  const t = String(v ?? "").trim();
  return t || fallback;
}

function num(v, fallback = null) {
  const x = Number(String(v ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) && String(v ?? "").trim() !== "" ? x : fallback;
}

function asList(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.actions)) return parsed.actions;
  if (parsed && typeof parsed === "object" && parsed.type) return [parsed];
  return [];
}

function tryJson(text) {
  try { return JSON.parse(String(text).trim()); } catch { return null; }
}

/** Actions found in pasted text: ```kirox blocks, <!--ACTION --> comments, or a bare JSON array. */
export function extractActions(text = "") {
  const raw = String(text || "");
  const out = [];
  const fenceRe = /```(?:kirox|json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRe.exec(raw)) !== null) {
    out.push(...asList(tryJson(m[1])));
  }
  const commentRe = /<!--ACTION\s+(\{[\s\S]*?\})\s*-->/g;
  while ((m = commentRe.exec(raw)) !== null) {
    out.push(...asList(tryJson(m[1])));
  }
  if (!out.length) {
    const first = raw.indexOf("[");
    const last = raw.lastIndexOf("]");
    if (first >= 0 && last > first) out.push(...asList(tryJson(raw.slice(first, last + 1))));
  }
  return out
    .filter((a) => a && typeof a === "object" && SUPPORTED.has(String(a.type || "").toLowerCase()))
    // Skip the format example from Kirox's own prompt if it was pasted back in
    .filter((a) => !/^example\b/i.test(String(a.title || a.weeklyFocus || "")))
    .map((a) => ({ ...a, type: String(a.type).toLowerCase() }))
    .slice(0, MAX_ACTIONS);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** { icon, title, detail } for the preview list. */
export function describeAction(a = {}) {
  switch (a.type) {
    case "create_workout_plan": {
      const sessions = Array.isArray(a.sessions) ? a.sessions : [];
      const days = sessions.map((s) => WEEKDAYS[Number(s?.weekday)] || s?.label).filter(Boolean).join(", ");
      const exCount = sessions.reduce((n, s) => n + (Array.isArray(s?.exercises) ? s.exercises.length : 0), 0);
      return { icon: "barbell-outline", title: `New workout plan: ${str(a.title, "Imported plan")}`, detail: `${sessions.length} sessions (${days}) · ${exCount} exercises. Replaces your current plan.` };
    }
    case "set_nutrition_targets":
      return { icon: "nutrition-outline", title: `Nutrition targets: ${num(a.calories, "?")} kcal`, detail: `Protein ${num(a.proteinG, "?")} g · Carbs ${num(a.carbsG, "?")} g · Fat ${num(a.fatsG, "?")} g` };
    case "add_goal":
      return { icon: a.domain === "finance" ? "wallet-outline" : "flag-outline", title: `New goal: ${str(a.title)}`, detail: [a.domain, a.targetDate ? `by ${a.targetDate}` : "", a.priority === "primary" ? "primary" : ""].filter(Boolean).join(" · ") };
    case "update_primary_goal":
      return { icon: "flag-outline", title: "Update primary goal", detail: str(a.weeklyFocus || a.why || a.title, "Details from the conversation") };
    case "set_weekly_focus":
      return { icon: "compass-outline", title: "This week's focus", detail: str(a.weeklyFocus) };
    case "set_goal_metric":
      return { icon: "trending-up-outline", title: `Goal number: ${str(a.metricKey)}`, detail: String(a.value ?? "") };
    case "add_todo":
    case "add_goal_task":
      return { icon: "list-outline", title: `Task: ${str(a.title)}`, detail: [a.dateKey, a.time].filter(Boolean).join(" at ") || "Today" };
    case "log_food":
      return { icon: "restaurant-outline", title: `Log food: ${str(a.name)}`, detail: `${num(a.calories, 0)} kcal · P ${num(a.protein, 0)} g` };
    case "log_water":
      return { icon: "water-outline", title: `Log water: ${num(a.ml, 0)} ml`, detail: "Today" };
    case "set_run_goal":
      return { icon: "walk-outline", title: `Run goal: ${str(a.race)}`, detail: [a.raceDate ? `race ${a.raceDate}` : "", `${num(a.runsPerWeek, 3)} runs a week`].filter(Boolean).join(" · ") };
    case "add_injury":
      return { icon: "bandage-outline", title: `Note injury: ${str(a.label)}`, detail: "Sessions and runs adjust around it" };
    case "remove_injury":
      return { icon: "bandage-outline", title: `Clear injury: ${str(a.label)}`, detail: "Back to the full plan" };
    default:
      return { icon: "sparkles-outline", title: a.type, detail: "" };
  }
}

/** Plan object Kirox's workout store understands, from an imported plan action. */
export function workoutPlanFromAction(a = {}) {
  const sessions = (Array.isArray(a.sessions) ? a.sessions : []).map((s, i) => ({
    label: str(s?.label, `Day ${i + 1}`),
    weekday: Number.isFinite(Number(s?.weekday)) ? Math.max(0, Math.min(6, Number(s.weekday))) : [1, 3, 5, 2, 4, 6, 0][i % 7],
    focus: str(s?.focus),
    exercises: (Array.isArray(s?.exercises) ? s.exercises : [])
      .filter((ex) => str(ex?.name))
      .map((ex) => {
        const count = Math.max(1, Math.min(10, Math.round(num(ex?.sets, 3))));
        const weight = num(ex?.weight, null);
        const rest = num(ex?.rest, null);
        return {
          name: str(ex.name),
          group: str(ex?.group),
          phase: str(ex?.phase, "main"),
          sets: Array.from({ length: count }, () => ({
            reps: str(ex?.reps, "8-12"),
            weight: weight != null && weight > 0 ? String(weight) : "",
            ...(rest != null ? { rest } : {}),
            targetRpe: str(ex?.rpe),
          })),
        };
      }),
  })).filter((s) => s.exercises.length);
  return {
    title: str(a.title, "Imported plan"),
    planName: str(a.title, "Imported plan"),
    splitStyle: "Custom",
    daysPerWeek: sessions.length,
    sessions,
    source: "ai_import",
    aiGenerated: true,
    createdAt: new Date().toISOString(),
  };
}

async function applyOne(a) {
  if (a.type === "create_workout_plan") {
    const plan = workoutPlanFromAction(a);
    if (!plan.sessions.length) return { ok: false, message: "The plan had no exercises." };
    const { loadWorkoutPlan, saveWorkoutPlan } = await import("../components/workoutStore");
    const previous = await loadWorkoutPlan().catch(() => null);
    // Keep the old plan so it can be restored, and start the coach's block fresh
    await saveWorkoutPlan({ ...plan, previousPlan: previous ? { ...previous, previousPlan: undefined } : null });
    return { ok: true, message: `Workout plan "${plan.title}" saved (${plan.sessions.length} sessions).` };
  }
  if (a.type === "set_nutrition_targets") {
    const calories = num(a.calories, null);
    if (!calories || calories < 1000 || calories > 6000) return { ok: false, message: "Calories looked wrong, so nothing changed." };
    const { loadNutritionPlan, saveNutritionPlan } = await import("../components/nutritionStore");
    const plan = (await loadNutritionPlan().catch(() => null)) || {};
    const macros = {
      ...(plan.targets?.macros || plan.macros || {}),
      ...(num(a.proteinG) != null ? { proteinG: num(a.proteinG) } : {}),
      ...(num(a.carbsG) != null ? { carbsG: num(a.carbsG) } : {}),
      ...(num(a.fatsG) != null ? { fatsG: num(a.fatsG) } : {}),
    };
    // Training/rest-day splits were worked out for the old target — drop them rather than show stale numbers
    const res = await saveNutritionPlan({
      ...plan,
      calories,
      macros,
      targets: { ...(plan.targets || {}), calories, macros },
      trainingDayCalories: null,
      restDayCalories: null,
      trainingDayMacros: null,
      restDayMacros: null,
      source: plan.source || "ai_import",
    });
    return res?.ok ? { ok: true, message: `Nutrition targets set to ${calories} kcal.` } : { ok: false, message: "Couldn't save nutrition targets." };
  }
  const message = await executeAIAction(a);
  return message ? { ok: !/^couldn't|^could not|failed/i.test(message), message } : { ok: false, message: "Kirox couldn't read that one." };
}

/** Apply actions in order. Returns [{ action, ok, message }]. */
export async function applyActions(actions = []) {
  const results = [];
  for (const action of actions) {
    try {
      const r = await applyOne(action);
      results.push({ action, ...r });
    } catch (e) {
      results.push({ action, ok: false, message: String(e?.message || e) });
    }
  }
  try {
    const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
    queueCoachBrainRefresh(1500, "ai_import");
  } catch {}
  return results;
}

/** The prompt to paste into Claude or Grok first: what Kirox knows + the format to answer in. */
export async function buildExternalPrompt(topic = "") {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const lines = [
    "I use an app called Kirox for training, nutrition, goals and planning.",
    `Today is ${WEEKDAYS[now.getDay()]} ${today}. Here's where I'm at right now:`,
  ];
  try {
    const { getPrimaryGoal, loadGoals } = await import("./goalEngine");
    const goals = (await loadGoals()).filter((g) => g.status === "active");
    const primary = await getPrimaryGoal();
    if (primary) lines.push(`- Main goal: ${primary.title}${primary.targetDate ? ` (by ${primary.targetDate})` : ""}`);
    goals.filter((g) => g.id !== primary?.id).slice(0, 3).forEach((g) => lines.push(`- Other goal: ${g.title}`));
  } catch {}
  try {
    const { loadWorkoutPlan } = await import("../components/workoutStore");
    const plan = await loadWorkoutPlan();
    if (plan?.sessions?.length) {
      lines.push(`- Training: ${plan.title} — ${plan.sessions.map((s) => `${WEEKDAYS[s.weekday] || ""} ${s.label}`.trim()).join(", ")}`);
    }
  } catch {}
  try {
    const { loadNutritionPlan } = await import("../components/nutritionStore");
    const n = await loadNutritionPlan();
    const t = n?.targets;
    if (t?.calories) lines.push(`- Nutrition: ${t.calories} kcal, protein ${t.macros?.proteinG || "?"} g`);
  } catch {}
  try {
    const { loadWeightLog } = await import("./weightStore");
    const w = await loadWeightLog();
    if (w?.[0]?.kg) lines.push(`- Latest weight: ${w[0].kg} kg (${w[0].date})`);
  } catch {}
  lines.push("");
  lines.push(IMPORT_FORMAT_GUIDE);
  lines.push("");
  lines.push(topic ? `What I want to talk through: ${topic}` : "Start by asking me what I'd like to talk through.");
  return lines.join("\n");
}

export default { IMPORT_ACTION_SCHEMA, IMPORT_FORMAT_GUIDE, extractActions, describeAction, workoutPlanFromAction, applyActions, buildExternalPrompt };
