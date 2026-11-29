// lib/goalTimeline.js
// Goal timelines the way a PT would run them: what pace the deadline needs,
// what pace you're actually on (from the trend, not one weigh-in), when you'll
// get there at this rate, monthly checkpoints, and what to do if it doesn't add up.
//   • Weight goals (lose or gain): needed kg/week vs your fitted trend, capped at
//     a safe pace (≤1% of bodyweight a week losing, ≤0.5% gaining). The calorie
//     coach aims for this rate instead of guessing from the goal's wording.
//   • Strength goals (an exercise + target kg): estimated max trend from your sessions.
// Pure: buildGoalTimeline() does the maths; loaders at the bottom.

const DAY = 86400000;
const MAX_MILESTONES = 12;

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toDate(v) {
  if (!v) return null;
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00`) : new Date(s);
  return Number.isFinite(d.getTime()) ? d : null;
}

function num(v) {
  if (v == null || String(v).trim() === "") return null;
  const x = Number(String(v).replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : null;
}

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;

export function formatDate(d) {
  const date = d instanceof Date ? d : toDate(d);
  if (!date) return "";
  return date.toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" });
}

/** Least-squares slope (units per day) of [{ t: ms, v }]. */
function slopePerDay(points) {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.t / DAY);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = points.reduce((a, p) => a + p.v, 0) / points.length;
  let nume = 0;
  let den = 0;
  points.forEach((p, i) => { nume += (xs[i] - mx) * (p.v - my); den += (xs[i] - mx) ** 2; });
  return den > 0 ? nume / den : null;
}

/**
 * Weight trend from weigh-ins: current (fitted line at today, smooths daily water
 * swings) and rate in kg/week over the last `days`. Needs ≥ 3 weigh-ins over ≥ 10 days.
 */
export function weightTrend(weightLog = [], now = new Date(), days = 28) {
  const end = new Date(now).getTime();
  const pts = (Array.isArray(weightLog) ? weightLog : [])
    .map((e) => ({ t: toDate(e?.date)?.getTime(), v: num(e?.kg) }))
    .filter((p) => p.t && p.v && p.t <= end + DAY && p.t >= end - days * DAY)
    .sort((a, b) => a.t - b.t);
  const latest = pts.length ? pts[pts.length - 1].v : null;
  if (pts.length < 3 || (pts[pts.length - 1].t - pts[0].t) / DAY < 10) {
    return { current: latest, ratePerWeek: null, points: pts.length };
  }
  const slope = slopePerDay(pts);
  const mt = pts.reduce((a, p) => a + p.t, 0) / pts.length;
  const mv = pts.reduce((a, p) => a + p.v, 0) / pts.length;
  const current = mv + slope * ((end - mt) / DAY);
  return { current: r1(current), ratePerWeek: r2(slope * 7), points: pts.length };
}

/** Best estimated 1RM per session for an exercise, oldest first: [{ t, v }]. */
export function e1rmHistory(workoutLog = [], exerciseName = "") {
  const want = String(exerciseName || "").trim().toLowerCase();
  if (!want) return [];
  const out = [];
  (Array.isArray(workoutLog) ? workoutLog : []).forEach((entry) => {
    const when = toDate(entry?.dateKey || entry?.finishedAt || entry?.startedAt);
    if (!when) return;
    let best = 0;
    (entry?.session?.exercises || []).forEach((ex) => {
      if (String(ex?.name || "").trim().toLowerCase() !== want) return;
      const sets = entry?.sessionEdits?.[ex.id]?.sets || ex.sets || [];
      const done = entry?.done?.[ex.id] || {};
      sets.forEach((s, i) => {
        if (Object.keys(done).length && !done[i]) return;
        const w = num(s?.completedWeight ?? s?.weight);
        const reps = num(s?.completedReps ?? s?.reps);
        if (!w || !reps || reps > 12) return;
        best = Math.max(best, reps === 1 ? w : w * (1 + reps / 30));
      });
    });
    if (best > 0) out.push({ t: when.getTime(), v: r1(best) });
  });
  return out.sort((a, b) => a.t - b.t);
}

function milestones(fromValue, toValue, now, targetDate, unit) {
  const out = [];
  const start = new Date(now);
  const end = targetDate;
  const span = end - start;
  if (span <= 0) return out;
  const d = new Date(start.getFullYear(), start.getMonth() + 1, 0, 12); // end of this month
  while (d < end && out.length < MAX_MILESTONES - 1) {
    if ((d - start) / DAY >= 10 && (end - d) / DAY >= 10) {
      const frac = (d - start) / span;
      out.push({ dateKey: localKey(d), value: r1(fromValue + (toValue - fromValue) * frac), unit });
    }
    d.setMonth(d.getMonth() + 2, 0);
  }
  out.push({ dateKey: localKey(end), value: r1(toValue), unit });
  return out;
}

/**
 * Timeline for one goal. Pure. Returns null for goals with nothing measurable.
 * { kind, title, unit, start, current, target, targetDate, weeksLeft, neededPerWeek,
 *   actualPerWeek, safePerWeek, coachRatePerWeek, projectedDate, status, headline,
 *   lines: [], milestones: [], suggestion }
 * status: "done" | "ahead" | "on_track" | "behind" | "too_fast" | "overdue" | "no_date" | "early"
 */
export function buildGoalTimeline(goal, { weightLog = [], workoutLog = [], now = new Date() } = {}) {
  if (!goal || goal.status === "completed" || goal.status === "archived") return null;
  const m = goal.metrics || {};
  const targetDate = toDate(goal.targetDate);
  const nowD = new Date(now);
  const weeksLeft = targetDate ? (targetDate - nowD) / (7 * DAY) : null;

  // ── Weight goals ──
  if (num(m.targetWeightKg) != null) {
    const trend = weightTrend(weightLog, nowD);
    const target = num(m.targetWeightKg);
    const current = trend.current ?? num(m.currentWeightKg) ?? num(m.startWeightKg);
    if (current == null) return null;
    const start = num(m.startWeightKg) ?? current;
    const direction = target < start ? -1 : 1;
    const remaining = r1(target - current);
    const done = direction < 0 ? current <= target : current >= target;
    const safePerWeek = r2(direction < 0 ? -0.01 * current : 0.005 * current);
    const minUseful = direction < 0 ? -0.25 : 0.1;
    const actual = trend.ratePerWeek;
    const actualRightWay = actual != null && Math.sign(actual) === direction && Math.abs(actual) >= 0.05;
    const verb = direction < 0 ? "lose" : "gain";
    const ing = direction < 0 ? "losing" : "gaining";
    const res = {
      kind: "weight", title: goal.title, unit: "kg", start, current: r1(current), target,
      targetDate: targetDate ? localKey(targetDate) : null, weeksLeft: weeksLeft != null ? r1(weeksLeft) : null,
      actualPerWeek: actual, safePerWeek, neededPerWeek: null, coachRatePerWeek: null, projectedDate: null,
      status: "early", headline: "", lines: [], milestones: [], suggestion: null,
    };
    if (done) {
      res.status = "done";
      res.headline = `Goal reached: ${r1(current)} kg against a target of ${target} kg.`;
      res.lines.push("Time to hold it for a few weeks at maintenance, then set the next goal.");
      res.coachRatePerWeek = 0;
      return res;
    }
    const actualText = actual == null
      ? "Not enough weigh-ins yet to see your trend (3+ over 10 days)."
      : actualRightWay ? `You're ${ing} ${Math.abs(actual)} kg a week.` : `Your weight is ${Math.abs(actual) < 0.05 ? "holding steady" : `moving the wrong way (${actual > 0 ? "+" : ""}${actual} kg a week)`}.`;
    if (actualRightWay) {
      const weeks = Math.abs(remaining / actual);
      res.projectedDate = localKey(new Date(nowD.getTime() + weeks * 7 * DAY));
    }

    if (!targetDate) {
      res.status = "no_date";
      res.coachRatePerWeek = r2(direction < 0 ? Math.max(-0.5, safePerWeek) : Math.min(0.25, safePerWeek));
      res.headline = `${Math.abs(remaining)} kg to ${verb}. ${actualText}`;
      if (res.projectedDate) res.lines.push(`At this rate you'll reach ${target} kg around ${formatDate(res.projectedDate)}.`);
      res.lines.push("Set a target date and Kirox will plan the pace and monthly checkpoints.");
      return res;
    }
    if (weeksLeft <= 0) {
      res.status = "overdue";
      res.coachRatePerWeek = r2(direction < 0 ? Math.max(-0.5, safePerWeek) : Math.min(0.25, safePerWeek));
      res.headline = `The target date has passed with ${Math.abs(remaining)} kg still to ${verb}.`;
      if (res.projectedDate) res.suggestion = { type: "move_date", dateKey: res.projectedDate, why: "when you'll get there at your current pace" };
      res.lines.push(actualText);
      return res;
    }

    const needed = r2(remaining / weeksLeft);
    res.neededPerWeek = needed;
    const tooFast = Math.abs(needed) > Math.abs(safePerWeek);
    // The rate the calorie coach aims for: what the date needs, never faster than safe, never pointlessly slow
    const coach = direction < 0 ? Math.max(safePerWeek, Math.min(needed, minUseful)) : Math.min(safePerWeek, Math.max(needed, minUseful));
    res.coachRatePerWeek = r2(coach);
    res.milestones = milestones(current, target, nowD, targetDate, "kg");
    res.lines.push(`To reach ${target} kg by ${formatDate(targetDate)} you need to ${verb} ${Math.abs(needed)} kg a week. ${actualText}`);

    if (tooFast) {
      res.status = "too_fast";
      const safeWeeks = Math.abs(remaining / safePerWeek);
      const safeDate = localKey(new Date(nowD.getTime() + safeWeeks * 7 * DAY));
      res.headline = `${formatDate(targetDate)} would need ${Math.abs(needed)} kg a week. That's faster than is safe, so Kirox aims for ${Math.abs(r2(coach))} kg a week.`;
      res.suggestion = { type: "move_date", dateKey: safeDate, why: "the earliest date at a safe pace" };
      res.lines.push(`At a safe pace you'd get there around ${formatDate(safeDate)}.`);
      return res;
    }
    if (!actualRightWay || actual == null) {
      res.status = actual == null ? "early" : "behind";
      res.headline = actual == null
        ? `Aim to ${verb} ${Math.abs(needed)} kg a week. Weigh in 3+ times a week so Kirox can see your trend.`
        : `Behind: you need to ${verb} ${Math.abs(needed)} kg a week and you're not moving yet.`;
      return res;
    }
    const slackDays = (targetDate - toDate(res.projectedDate)) / DAY;
    if (slackDays >= 14) res.status = "ahead";
    else if (slackDays >= -14) res.status = "on_track";
    else res.status = "behind";
    res.headline = {
      ahead: `Ahead of schedule: at this rate you'll reach ${target} kg around ${formatDate(res.projectedDate)}.`,
      on_track: `On track for ${target} kg by ${formatDate(targetDate)}.`,
      behind: `Behind: at this rate you'd reach ${target} kg around ${formatDate(res.projectedDate)}, after your ${formatDate(targetDate)} target.`,
    }[res.status];
    if (res.status === "behind") {
      const slower = Math.abs(needed) - Math.abs(actual);
      res.lines.push(`Closing the gap means about ${Math.round((slower * 7700) / 7 / 10) * 10} kcal a day ${direction < 0 ? "less" : "more"} than you're averaging now. The calorie coach will move your target to match.`);
      if (Math.abs(remaining / actual) > weeksLeft + 6) res.suggestion = { type: "move_date", dateKey: res.projectedDate, why: "when you'll get there at your current pace" };
    }
    return res;
  }

  // ── Strength goals (exercise + target kg as a one-rep max) ──
  const exerciseName = m.exerciseName || m.exercise;
  const targetKg = num(m.targetKg ?? m.target1RM);
  if (exerciseName && targetKg) {
    const hist = e1rmHistory(workoutLog, exerciseName);
    const recent = hist.filter((p) => p.t >= nowD.getTime() - 56 * DAY);
    const current = recent.length ? Math.max(...recent.slice(-3).map((p) => p.v)) : num(m.current);
    const res = {
      kind: "strength", title: goal.title, unit: "kg", start: hist[0]?.v ?? current, current, target: targetKg,
      targetDate: targetDate ? localKey(targetDate) : null, weeksLeft: weeksLeft != null ? r1(weeksLeft) : null,
      actualPerWeek: null, neededPerWeek: null, safePerWeek: null, coachRatePerWeek: null, projectedDate: null,
      status: "early", headline: "", lines: [], milestones: [], suggestion: null,
    };
    if (current == null) {
      res.headline = `Log some ${exerciseName} sets and Kirox will track your estimated max towards ${targetKg} kg.`;
      return res;
    }
    if (current >= targetKg) {
      res.status = "done";
      res.headline = `${exerciseName}: estimated max ${current} kg. Goal reached.`;
      return res;
    }
    const slope = recent.length >= 4 ? slopePerDay(recent) : null;
    res.actualPerWeek = slope != null ? r2(slope * 7) : null;
    if (res.actualPerWeek > 0.05) res.projectedDate = localKey(new Date(nowD.getTime() + ((targetKg - current) / res.actualPerWeek) * 7 * DAY));
    if (targetDate && weeksLeft > 0) {
      res.neededPerWeek = r2((targetKg - current) / weeksLeft);
      res.milestones = milestones(current, targetKg, nowD, targetDate, "kg");
    }
    const rateText = res.actualPerWeek == null ? "Not enough recent sessions to see a trend yet." : res.actualPerWeek > 0.05 ? `Gaining about ${res.actualPerWeek} kg a week on your estimated max.` : "Your estimated max has flattened out.";
    res.lines.push(`${exerciseName}: estimated max ${current} kg, ${r1(targetKg - current)} kg to go. ${rateText}`);
    if (!targetDate) res.status = res.projectedDate ? "no_date" : "early";
    else if (weeksLeft <= 0) res.status = "overdue";
    else if (!res.projectedDate) res.status = res.actualPerWeek == null ? "early" : "behind";
    else {
      const slack = (targetDate - toDate(res.projectedDate)) / DAY;
      res.status = slack >= 14 ? "ahead" : slack >= -14 ? "on_track" : "behind";
    }
    res.headline = {
      done: res.headline,
      ahead: `Ahead: ${exerciseName} should hit ${targetKg} kg around ${formatDate(res.projectedDate)}.`,
      on_track: `On track for a ${targetKg} kg ${exerciseName} by ${formatDate(targetDate)}.`,
      behind: res.projectedDate ? `Behind: at this rate ${targetKg} kg comes around ${formatDate(res.projectedDate)}.` : `Behind: ${exerciseName} has stalled. The coach changes the rep range when a lift stalls.`,
      overdue: `The target date has passed: ${current} of ${targetKg} kg.`,
      no_date: `At this rate you'll hit ${targetKg} kg around ${formatDate(res.projectedDate)}.`,
      early: `${r1(targetKg - current)} kg to go on ${exerciseName}.`,
    }[res.status];
    if (res.status === "behind" && res.projectedDate) res.suggestion = { type: "move_date", dateKey: res.projectedDate, why: "when you'll get there at your current pace" };
    return res;
  }

  return null;
}

// ── Loaders ─────────────────────────────────────────────────────────────────

/** Timelines for every active goal that has something measurable. */
export async function loadGoalTimelines(now = new Date()) {
  const [{ loadGoals }, { loadWeightLog }, { loadWorkoutLog }] = await Promise.all([
    import("./goalEngine"),
    import("./weightStore"),
    import("../components/workoutStore"),
  ]);
  const [goals, weightLog, workoutLog] = await Promise.all([
    loadGoals().catch(() => []),
    loadWeightLog().catch(() => []),
    loadWorkoutLog().catch(() => []),
  ]);
  return (Array.isArray(goals) ? goals : [])
    .filter((g) => g.status === "active")
    .map((g) => ({ goal: g, timeline: buildGoalTimeline(g, { weightLog, workoutLog, now }) }))
    .filter((x) => x.timeline)
    .sort((a, b) => (a.goal.priority === "primary" ? -1 : 0) - (b.goal.priority === "primary" ? -1 : 0));
}

/** The kg/week the calorie coach should aim for, from the primary weight goal (null if none). */
export async function coachWeightRate(now = new Date()) {
  try {
    const list = await loadGoalTimelines(now);
    const w = list.find((x) => x.timeline.kind === "weight");
    return w ? w.timeline.coachRatePerWeek : null;
  } catch {
    return null;
  }
}

export function formatTimelinesForAI(list = []) {
  return list.map(({ timeline: t }) => `Goal "${t.title}" timeline (${t.status}): ${t.headline} ${t.lines.join(" ")}${t.suggestion ? ` Suggest moving the date to ${t.suggestion.dateKey} (${t.suggestion.why}).` : ""}`).join("\n");
}

export default { weightTrend, e1rmHistory, buildGoalTimeline, loadGoalTimelines, coachWeightRate, formatTimelinesForAI, formatDate };
