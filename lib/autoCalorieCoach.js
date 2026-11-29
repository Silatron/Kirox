// lib/autoCalorieCoach.js
// Kirox as the nutrition coach: once a week it re-checks the calorie target
// against real data (food logs + weigh-ins → actual maintenance) and changes
// the target itself, with a one-tap undo. Only data-backed changes are applied
// (method "expenditure"); intake-only reviews stay as advice.
// Pure decision logic: planCalorieChange() / applyCalorieChange() / undoCalorieChange().
// runWeeklyCalorieCoach() loads, decides, saves.

import { computeAdaptiveCalorieReview } from "./adaptiveCoach";
import { weekStartKey } from "./autoCoachPlan";

const MIN_CHANGE = 100;          // smaller gaps aren't worth changing the plan for
const MIN_DAYS_BETWEEN = 6;      // at most one change a week
const CALORIE_FLOOR = 1200;
const CARB_FLOOR_G = 80;         // below this, take the rest of a cut from fat
const FAT_FLOOR_G = 40;
const KETO_CARBS_G = 50;
const HISTORY_LIMIT = 12;

function n(v, fallback = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function clone(x) {
  return JSON.parse(JSON.stringify(x ?? null));
}

function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function planCalories(plan) {
  return n(plan?.targets?.calories, n(plan?.calories, 0));
}

function planMacros(plan) {
  const m = plan?.targets?.macros || plan?.macros || {};
  return { proteinG: n(m.proteinG), carbsG: n(m.carbsG), fatsG: n(m.fatsG) };
}

/**
 * Decide whether to change the target this week.
 * Returns { apply, reason?, from, to, nudge, summary }.
 */
export function planCalorieChange(plan, review, now = new Date()) {
  const from = planCalories(plan);
  const auto = plan?.autoCalories || {};
  const no = (reason) => ({ apply: false, reason, from, to: from, nudge: 0 });
  if (!plan || from <= 0) return no("no_plan");
  if (auto.enabled === false) return no("disabled");
  if (auto.lastRunWeek === weekStartKey(now)) return no("already");
  if (auto.lastChange?.at && (now - new Date(auto.lastChange.at)) / 86400000 < MIN_DAYS_BETWEEN) return no("too_soon");
  if (!review || review.method !== "expenditure") return no("not_enough_data");
  const nudge = n(review.nudge);
  if (Math.abs(nudge) < MIN_CHANGE) return no("on_track");
  const to = Math.max(CALORIE_FLOOR, from + nudge);
  if (to === from) return no("floor");
  const tdee = review.expenditure?.tdee ? Math.round(review.expenditure.tdee) : null;
  const summary = `Calories ${to > from ? "raised" : "lowered"} ${from.toLocaleString("en-NZ")} → ${to.toLocaleString("en-NZ")} kcal. ${
    tdee ? `Your logs and weigh-ins put real maintenance at about ${tdee.toLocaleString("en-NZ")} kcal/day, ` : ""
  }so this keeps you on pace for your goal.`;
  return { apply: true, from, to, nudge: to - from, summary };
}

/** Move a calorie change through the macros: protein fixed, carbs first, fat for the remainder or on keto. */
export function shiftMacros(macros, deltaKcal) {
  const m = { ...macros };
  const keto = n(m.carbsG) <= KETO_CARBS_G;
  if (deltaKcal >= 0) {
    if (keto) m.fatsG = Math.round(n(m.fatsG) + deltaKcal / 9);
    else m.carbsG = Math.round(n(m.carbsG) + deltaKcal / 4);
    return m;
  }
  let remaining = -deltaKcal;
  if (!keto) {
    const carbRoom = Math.max(0, n(m.carbsG) - CARB_FLOOR_G) * 4;
    const fromCarbs = Math.min(remaining, carbRoom);
    m.carbsG = Math.round(n(m.carbsG) - fromCarbs / 4);
    remaining -= fromCarbs;
  }
  if (remaining > 0) {
    const fatRoom = Math.max(0, n(m.fatsG) - FAT_FLOOR_G) * 9;
    const fromFat = Math.min(remaining, fatRoom);
    m.fatsG = Math.round(n(m.fatsG) - fromFat / 9);
    remaining -= fromFat;
  }
  if (remaining > 0 && !keto) m.carbsG = Math.max(0, Math.round(n(m.carbsG) - remaining / 4));
  return m;
}

/** Apply a decision to a plan object (pure). Always stamps lastRunWeek so it runs once a week. */
export function applyCalorieChange(plan, decision, now = new Date()) {
  const thisWeek = weekStartKey(now);
  const auto = { ...(plan?.autoCalories || {}), lastRunWeek: thisWeek };
  if (!decision?.apply) return { ...plan, autoCalories: auto };

  const delta = decision.to - decision.from;
  const snapshot = {
    calories: plan.calories,
    targets: clone(plan.targets),
    macros: clone(plan.macros),
    trainingDayCalories: plan.trainingDayCalories ?? null,
    restDayCalories: plan.restDayCalories ?? null,
    trainingDayMacros: clone(plan.trainingDayMacros),
    restDayMacros: clone(plan.restDayMacros),
  };
  const macros = shiftMacros(planMacros(plan), delta);
  const next = {
    ...plan,
    calories: decision.to,
    kcal: decision.to,
    cal: decision.to,
    macros: { ...(plan.macros || {}), ...macros },
    targets: { ...(plan.targets || {}), calories: decision.to, macros: { ...(plan.targets?.macros || {}), ...macros } },
  };
  // Training/rest days move by the same amount so the weekly average stays on target
  ["trainingDay", "restDay"].forEach((k) => {
    const cal = plan[`${k}Calories`];
    const mac = plan[`${k}Macros`];
    if (cal != null) next[`${k}Calories`] = Math.max(CALORIE_FLOOR, Math.round(n(cal) + delta));
    if (mac && typeof mac === "object") next[`${k}Macros`] = { ...mac, ...shiftMacros({ proteinG: n(mac.proteinG), carbsG: n(mac.carbsG), fatsG: n(mac.fatsG) }, delta) };
  });

  const entry = { at: now.toISOString(), weekStart: thisWeek, from: decision.from, to: decision.to, summary: decision.summary };
  next.autoCalories = {
    ...auto,
    lastChange: { ...entry, snapshot },
    history: [entry, ...(Array.isArray(auto.history) ? auto.history : [])].slice(0, HISTORY_LIMIT),
  };
  return next;
}

/** Put the plan back how it was before the last automatic change (pure). */
export function undoCalorieChange(plan) {
  const last = plan?.autoCalories?.lastChange;
  if (!last?.snapshot) return plan;
  const s = last.snapshot;
  const next = {
    ...plan,
    calories: s.calories,
    kcal: s.calories,
    cal: s.calories,
    targets: s.targets,
    macros: s.macros,
  };
  ["trainingDayCalories", "restDayCalories", "trainingDayMacros", "restDayMacros"].forEach((k) => {
    if (s[k] != null) next[k] = s[k];
  });
  const history = (plan.autoCalories.history || []).map((h) => (h.at === last.at ? { ...h, undone: true } : h));
  next.autoCalories = { ...plan.autoCalories, lastChange: null, history };
  return next;
}

/** This week's change to show, or null. */
export function currentCalorieNote(plan, now = new Date()) {
  const latest = plan?.autoCalories?.history?.[0];
  if (!latest || latest.undone || latest.weekStart !== weekStartKey(now)) return null;
  if (plan.autoCalories.seenAt === latest.at) return null;
  return { ...latest, canUndo: plan.autoCalories.lastChange?.at === latest.at };
}

async function loadLogsByDate(loadNutritionLog, days = 21, now = new Date()) {
  const out = {};
  const keys = Array.from({ length: days }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - i - 1);
    return dateKey(d);
  });
  await Promise.all(keys.map(async (k) => {
    try {
      const items = await loadNutritionLog(k);
      if (Array.isArray(items) && items.length) out[k] = items;
    } catch {}
  }));
  return out;
}

let running = null;

/** Once a week: review and, when the data supports it, change the target. Returns { ran, applied, decision }. */
export function runWeeklyCalorieCoach(now = new Date()) {
  if (!running) running = runOnce(now).finally(() => { running = null; });
  return running;
}

async function runOnce(now) {
  const { loadNutritionPlan, loadNutritionLog, saveNutritionPlan } = await import("../components/nutritionStore");
  const { loadWeightLog } = await import("./weightStore");
  const plan = await loadNutritionPlan();
  if (!plan || planCalories(plan) <= 0) return { ran: false, applied: false };
  if (plan?.autoCalories?.lastRunWeek === weekStartKey(now)) return { ran: false, applied: false };
  const [logsByDate, weightLog] = await Promise.all([loadLogsByDate(loadNutritionLog, 21, now), loadWeightLog().catch(() => [])]);
  let targetRateKgPerWeek = null;
  try {
    const { coachWeightRate } = await import("./goalTimeline");
    targetRateKgPerWeek = await coachWeightRate(now);
  } catch {}
  const review = computeAdaptiveCalorieReview(logsByDate, plan, { weightLog, targetRateKgPerWeek });
  const decision = planCalorieChange(plan, review, now);
  // Not enough data yet → try again next time the app opens, don't burn the week
  if (!decision.apply && decision.reason === "not_enough_data") return { ran: true, applied: false, decision };
  const next = applyCalorieChange(plan, decision, now);
  await saveNutritionPlan(next);
  if (decision.apply) {
    try {
      const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
      queueCoachBrainRefresh(1500, "calories_auto_adjusted");
    } catch {}
  }
  return { ran: true, applied: !!decision.apply, decision };
}

export async function undoWeeklyCalorieCoach() {
  const { loadNutritionPlan, saveNutritionPlan } = await import("../components/nutritionStore");
  const plan = await loadNutritionPlan();
  if (!plan?.autoCalories?.lastChange) return null;
  return saveNutritionPlan(undoCalorieChange(plan));
}

export async function markCalorieNoteSeen(at) {
  const { loadNutritionPlan, saveNutritionPlan } = await import("../components/nutritionStore");
  const plan = await loadNutritionPlan();
  if (!plan) return null;
  return saveNutritionPlan({ ...plan, autoCalories: { ...(plan.autoCalories || {}), seenAt: at } });
}

export default {
  planCalorieChange,
  shiftMacros,
  applyCalorieChange,
  undoCalorieChange,
  currentCalorieNote,
  runWeeklyCalorieCoach,
  undoWeeklyCalorieCoach,
  markCalorieNoteSeen,
};
