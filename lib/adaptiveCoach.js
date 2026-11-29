// lib/adaptiveCoach.js
// Weekly calorie review: compares logged intake vs target over the past 7 days
// and surfaces a ±100 kcal nudge when a consistent trend is detected.

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim());
  return Number.isFinite(x) ? x : fallback;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function daysAgoKey(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const KCAL_PER_KG = 7700;

function dayNumber(dateKey) {
  const m = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
}

/** Least-squares slope (kg per day) of weigh-ins: [{ day, kg }] */
function weightSlopePerDay(points) {
  if (points.length < 2) return null;
  const mx = points.reduce((s, p) => s + p.day, 0) / points.length;
  const my = points.reduce((s, p) => s + p.kg, 0) / points.length;
  let num = 0;
  let den = 0;
  points.forEach((p) => { num += (p.day - mx) * (p.kg - my); den += (p.day - mx) ** 2; });
  return den > 0 ? num / den : null;
}

/** Goal → target rate of change (kg per week). null when unknown. */
export function goalRateKgPerWeek(goal = "") {
  const g = String(goal || "").toLowerCase();
  // Plans saved before goals were stored only have text like "-0.5kg per week (approx)"
  const explicit = g.match(/([+-]\d+(?:\.\d+)?)\s*kg\s*per\s*week/);
  if (explicit) return Number(explicit[1]);
  if (/recomp/.test(g)) return -0.15;
  if (/fat|loss|cut|lean/.test(g)) return -0.5;
  if (/muscle|bulk|gain|build/.test(g)) return 0.25;
  if (/maint|strength|endurance|performance|health|stable/.test(g)) return 0;
  return null;
}

/**
 * Real-world maintenance estimate from what was eaten and how weight moved
 * (energy balance): maintenance ≈ average intake − (weight change × 7700 kcal/kg).
 * Uses only "complete" logging days (≥ half the target) so forgotten logs don't
 * look like starvation. Needs ≥ 8 complete days and ≥ 3 weigh-ins spanning ≥ 7 days.
 */
export function estimateExpenditure(logsByDate = {}, weightLog = [], { targetCalories = 2000, windowDays = 21, today = null } = {}) {
  const todayKeyStr = today || todayKey();
  const todayNum = dayNumber(todayKeyStr);
  const minComplete = Math.max(800, n(targetCalories, 2000) * 0.5);

  const days = Object.keys(logsByDate || {})
    .map((k) => ({ k, d: dayNumber(k) }))
    .filter((x) => x.d != null && x.d < todayNum && todayNum - x.d <= windowDays)
    .map(({ k, d }) => {
      const items = Array.isArray(logsByDate[k]) ? logsByDate[k] : [];
      const kcal = items.reduce((sum, it) => sum + n(it?.calories, n(it?.cal, 0)), 0);
      return { d, kcal };
    })
    .filter((x) => x.kcal >= minComplete);
  if (days.length < 8) return null;

  const firstDay = Math.min(...days.map((x) => x.d));
  const weights = (Array.isArray(weightLog) ? weightLog : [])
    .map((w) => ({ day: dayNumber(w?.date), kg: n(w?.kg, NaN) }))
    .filter((w) => w.day != null && Number.isFinite(w.kg) && w.kg > 20 && w.day >= firstDay - 3 && w.day <= todayNum);
  if (weights.length < 3) return null;
  const span = Math.max(...weights.map((w) => w.day)) - Math.min(...weights.map((w) => w.day));
  if (span < 7) return null;

  const slope = weightSlopePerDay(weights);
  if (slope == null) return null;
  const avgIntake = days.reduce((s, x) => s + x.kcal, 0) / days.length;
  const tdee = Math.round((avgIntake - slope * KCAL_PER_KG) / 10) * 10;
  if (tdee < 1200 || tdee > 6000) return null;

  return {
    tdee,
    avgIntake: Math.round(avgIntake),
    kgPerWeek: Math.round(slope * 7 * 100) / 100,
    completeDays: days.length,
    weighIns: weights.length,
    confidence: days.length >= 14 && weights.length >= 6 && span >= 14 ? "high" : "medium",
  };
}

// logsByDate: { "2026-05-01": [{ calories, macros },...], ... }
// plan: { calories, trainingDayCalories, restDayCalories, macros }
// options.weightLog: [{ kg, date }, ...] newest-first preferred
export function computeAdaptiveCalorieReview(logsByDate = {}, plan = {}, options = {}) {
  const targetCal = n(plan?.calories, n(plan?.targets?.calories, 2000));
  if (targetCal <= 0) return { status: "no_plan" };

  const last7Keys = Array.from({ length: 7 }, (_, i) => daysAgoKey(i));
  const today = todayKey();

  const loggedDays = last7Keys
    .filter((k) => k !== today) // exclude today — incomplete
    .map((k) => {
      const items = Array.isArray(logsByDate[k]) ? logsByDate[k] : [];
      if (!items.length) return null;
      const totalCal = items.reduce((sum, item) => sum + n(item?.calories, n(item?.cal, 0)), 0);
      return { dateKey: k, calories: Math.round(totalCal) };
    })
    .filter(Boolean);

  if (loggedDays.length < 3) {
    return {
      status: "insufficient_data",
      loggedDays: loggedDays.length,
      message: `Log at least 3 days of meals to unlock adaptive calorie coaching. You have ${loggedDays.length} day${loggedDays.length === 1 ? "" : "s"} logged.`,
    };
  }

  const avgCalories = Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / loggedDays.length);
  const delta = avgCalories - targetCal;
  const absDelta = Math.abs(delta);

  // Weight trend: fitted change over the last 14 days when weigh-ins have dates,
  // otherwise newest vs older entry (daily water swings make two-point comparisons noisy)
  let weightTrendKg = null;
  const weightLog = Array.isArray(options?.weightLog) ? options.weightLog : [];
  const todayNum = dayNumber(today);
  const recentWeights = weightLog
    .map((w) => ({ day: dayNumber(w?.date), kg: n(w?.kg, NaN) }))
    .filter((w) => w.day != null && Number.isFinite(w.kg) && todayNum - w.day <= 14);
  const recentSlope = recentWeights.length >= 3 ? weightSlopePerDay(recentWeights) : null;
  if (recentSlope != null) {
    const span = Math.max(...recentWeights.map((w) => w.day)) - Math.min(...recentWeights.map((w) => w.day));
    weightTrendKg = Math.round(recentSlope * span * 10) / 10;
  } else if (weightLog.length >= 2) {
    const latest = n(weightLog[0]?.kg, NaN);
    const older = n(weightLog[Math.min(weightLog.length - 1, 6)]?.kg, NaN);
    if (Number.isFinite(latest) && Number.isFinite(older)) {
      weightTrendKg = Math.round((latest - older) * 10) / 10;
    }
  }

  let status, suggestion, nudge, urgency;

  if (absDelta <= 150) {
    status = "on_track";
    suggestion = `You're averaging ${avgCalories} kcal/day over the past ${loggedDays.length} days — right on your ${targetCal} kcal target. Keep it up.`;
    nudge = 0;
    urgency = "low";
  } else if (delta > 150) {
    status = "over";
    nudge = delta > 400 ? -200 : -100;
    urgency = absDelta > 400 ? "high" : "medium";
    // If weight is rising while over target, nudge a bit harder for fat-loss goals
    if (weightTrendKg != null && weightTrendKg >= 0.3 && /fat|cut|loss/i.test(String(plan?.goal || ""))) {
      nudge = Math.min(nudge, -150);
    }
    suggestion = `You're averaging ${avgCalories} kcal/day — about ${absDelta} kcal above your ${targetCal} kcal target. Consider trimming ${Math.abs(nudge)} kcal: swap one higher-fat snack for protein yogurt or reduce your largest meal slightly.`;
  } else {
    status = "under";
    nudge = delta < -400 ? 200 : 100;
    urgency = absDelta > 400 ? "high" : "medium";
    // If weight is dropping fast while under, prioritize food
    if (weightTrendKg != null && weightTrendKg <= -0.4) {
      nudge = Math.max(nudge, 150);
    }
    suggestion = `You're averaging ${avgCalories} kcal/day — about ${absDelta} kcal below your ${targetCal} kcal target. Consider adding ${nudge} kcal: an extra protein snack or slightly larger lunch keeps muscle and energy intact.`;
  }

  if (weightTrendKg != null) {
    const trendText = weightTrendKg >= 0 ? `+${weightTrendKg}` : `${weightTrendKg}`;
    suggestion = `${suggestion} Scale trend: ${trendText}kg over recent weigh-ins.`;
  }

  // Better signal when there's enough data: what maintenance really is for this person,
  // and the target that delivers their goal rate. Overrides the intake-vs-target nudge.
  const expenditure = estimateExpenditure(logsByDate, weightLog, { targetCalories: targetCal, today });
  const goal = plan?.goal || plan?.profile?.goal || options?.goal || plan?.explanation?.weeklyChange || "";
  // A goal with a deadline sets the pace (lib/goalTimeline); otherwise guess from the goal's wording
  const timelineRate = Number(options?.targetRateKgPerWeek);
  const rate = options?.targetRateKgPerWeek != null && Number.isFinite(timelineRate) ? timelineRate : goalRateKgPerWeek(goal);
  let method = "intake";
  if (expenditure && rate != null) {
    method = "expenditure";
    const ideal = Math.max(1200, Math.round((expenditure.tdee + (rate * KCAL_PER_KG) / 7) / 50) * 50);
    const gap = ideal - targetCal;
    const fmt = (x) => Math.round(x).toLocaleString("en-NZ");
    const rateText = expenditure.kgPerWeek === 0 ? "holding steady"
      : expenditure.kgPerWeek < 0 ? `losing ${Math.abs(expenditure.kgPerWeek)} kg/week` : `gaining ${expenditure.kgPerWeek} kg/week`;
    const goalText = rate === 0 ? "hold your weight" : rate < 0 ? `lose about ${Math.abs(rate)} kg/week` : `gain about ${rate} kg/week`;
    const intakeGap = expenditure.avgIntake - targetCal;
    const adherence = Math.abs(intakeGap) > 150
      ? ` You've averaged ${fmt(expenditure.avgIntake)} kcal on logged days — ${Math.abs(Math.round(intakeGap / 10) * 10)} ${intakeGap > 0 ? "over" : "under"} target, so sticking closer to it matters as much as the number.`
      : "";
    const basis = `From ${expenditure.completeDays} days of food logs and ${expenditure.weighIns} weigh-ins, your real maintenance is about ${fmt(expenditure.tdee)} kcal/day (you're ${rateText}).`;
    if (Math.abs(gap) < 100) {
      status = "on_track";
      nudge = 0;
      urgency = "low";
      suggestion = `${basis} Your ${fmt(targetCal)} kcal target is right to ${goalText} — keep going.${adherence}`;
    } else {
      nudge = Math.max(-250, Math.min(250, Math.round(gap / 50) * 50));
      status = nudge > 0 ? "under" : "over";
      urgency = Math.abs(gap) > 300 ? "high" : "medium";
      suggestion = `${basis} To ${goalText}, aim for about ${fmt(ideal)} kcal — ${nudge > 0 ? "raise" : "lower"} your target by ${Math.abs(nudge)} kcal now${Math.abs(gap) > 250 ? " and re-check next week" : ""}.${adherence}`;
    }
  }

  return {
    status,
    avgCalories,
    targetCalories: targetCal,
    delta,
    nudge,
    urgency,
    loggedDays: loggedDays.length,
    suggestion,
    proposedTarget: nudge !== 0 ? targetCal + nudge : null,
    weightTrendKg,
    method,
    expenditure,
  };
}

// Compute average RPE from a finished workout log entry
export function computeSessionRPE(logEntry) {
  const exercises = logEntry?.session?.exercises || [];
  const edits = logEntry?.sessionEdits || {};
  const done = logEntry?.done || {};
  const rpeValues = [];

  exercises.forEach((ex) => {
    const sets = edits[ex.id]?.sets || ex?.sets || [];
    const doneMap = done[ex.id] || {};
    sets.forEach((s, i) => {
      if (!doneMap[i]) return;
      const rpe = Number(s?.rpe) || 0;
      if (rpe >= 1 && rpe <= 10) rpeValues.push(rpe);
    });
  });

  if (!rpeValues.length) return null;
  return Math.round((rpeValues.reduce((a, b) => a + b, 0) / rpeValues.length) * 10) / 10;
}

// Summarise RPE data for a session for display
export function rpeSessionSummary(logEntry) {
  const avg = computeSessionRPE(logEntry);
  if (!avg) return null;
  let label;
  if (avg >= 9.5) label = "Max effort";
  else if (avg >= 8.5) label = "Very hard";
  else if (avg >= 7.5) label = "Hard";
  else if (avg >= 6.5) label = "Moderate";
  else label = "Easy";
  return { avg, label };
}

export default {
  computeAdaptiveCalorieReview,
  estimateExpenditure,
  goalRateKgPerWeek,
  computeSessionRPE,
  rpeSessionSummary,
};
