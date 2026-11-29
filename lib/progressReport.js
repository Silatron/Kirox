// lib/progressReport.js
// The monthly progress review a PT sits down with you for, every 4 weeks:
// this month against last month for training, strength, running, body, food and
// sleep; where each goal's timeline stands; the wins; and the 1–3 things to focus
// on next month. Also a re-test checklist (weigh-ins, measurements, photo) so the
// next review has real numbers to compare.
// buildProgressReport() is pure; generateProgressReport() loads and stores.

import { buildGoalTimeline, e1rmHistory, formatDate, weightTrend } from "./goalTimeline";

const DAY = 86400000;
const PERIOD_DAYS = 28;
const KEY = "kirox_progress_reports_v1";
const KEEP = 12;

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
  const x = Number(String(v ?? "").replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : 0;
}

const r1 = (x) => Math.round(x * 10) / 10;
const signed = (x, unit = "") => `${x > 0 ? "+" : ""}${r1(x)}${unit}`;

function entryTime(e) {
  return toDate(e?.dateKey || e?.finishedAt || e?.startedAt)?.getTime() || null;
}

function inRange(t, from, to) {
  return t != null && t >= from && t < to;
}

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function paceText(sec) {
  if (!sec) return "";
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}/km`;
}

/**
 * Build the report. Pure.
 * data: { workoutLog, plan, cardioLog, weightLog, measurements, photos, logsByDate,
 *         nutritionPlan, sleepLog, checkIns, goals }
 */
export function buildProgressReport(data = {}, now = new Date()) {
  const end = new Date(now).getTime();
  const start = end - PERIOD_DAYS * DAY;
  const prevStart = start - PERIOD_DAYS * DAY;
  const wins = [];
  const focus = [];

  // ── Training ──
  const log = Array.isArray(data.workoutLog) ? data.workoutLog : [];
  const days = (from, to) => new Set(log.filter((e) => inRange(entryTime(e), from, to)).map((e) => localKey(new Date(entryTime(e))))).size;
  const sessions = days(start, end);
  const prevSessions = days(prevStart, start);
  const perWeek = (data.plan?.sessions || []).length;
  const planned = perWeek * 4;
  const adherence = planned ? Math.min(100, Math.round((sessions / planned) * 100)) : null;
  const prs = log.filter((e) => inRange(entryTime(e), start, end)).reduce((n, e) => n + (Array.isArray(e?.prs) ? e.prs.length : 0), 0);

  // Main lifts: the ones done most this month, estimated max this month vs last
  const counts = {};
  log.filter((e) => inRange(entryTime(e), start, end)).forEach((e) => (e?.session?.exercises || []).forEach((ex) => {
    if (/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase())) return;
    const k = String(ex?.name || "").trim();
    if (k) counts[k] = (counts[k] || 0) + 1;
  }));
  const lifts = Object.entries(counts)
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name]) => {
      const hist = e1rmHistory(log, name);
      const best = (from, to) => Math.max(0, ...hist.filter((p) => inRange(p.t, from, to)).map((p) => p.v));
      const now1 = best(start, end);
      const before = best(prevStart, start);
      return { name, now: now1 || null, before: before || null, change: now1 && before ? r1(now1 - before) : null };
    })
    .filter((l) => l.now);
  lifts.filter((l) => l.change >= 2.5).forEach((l) => wins.push(`${l.name} estimated max up ${l.change} kg (${l.before} → ${l.now} kg)`));
  if (prs > 0) wins.push(`${prs} personal record${prs === 1 ? "" : "s"}`);
  if (adherence != null && adherence >= 90) wins.push(`${sessions} of ${planned} planned sessions done`);
  const stalled = lifts.filter((l) => l.change != null && l.change <= 0);

  // ── Running ──
  const runs = (Array.isArray(data.cardioLog) ? data.cardioLog : [])
    .filter((e) => ["run", "treadmill"].includes(e?.activityId) && num(e?.distanceM) > 0)
    .map((e) => ({ t: toDate(e.startedAt)?.getTime(), km: num(e.distanceM) / 1000, pace: num(e.durationS) && num(e.distanceM) >= 1000 ? num(e.durationS) / (num(e.distanceM) / 1000) : null }));
  const runsNow = runs.filter((r) => inRange(r.t, start, end));
  const runsPrev = runs.filter((r) => inRange(r.t, prevStart, start));
  const running = runsNow.length || runsPrev.length ? {
    runs: runsNow.length,
    km: r1(runsNow.reduce((s, r) => s + r.km, 0)),
    prevKm: r1(runsPrev.reduce((s, r) => s + r.km, 0)),
    longest: r1(Math.max(0, ...runsNow.map((r) => r.km))),
    pace: median(runsNow.filter((r) => r.pace && r.km >= 3).map((r) => r.pace)),
    prevPace: median(runsPrev.filter((r) => r.pace && r.km >= 3).map((r) => r.pace)),
  } : null;
  if (running && running.km > running.prevKm * 1.1 && running.prevKm > 0) wins.push(`Ran ${running.km} km, up from ${running.prevKm} km`);
  if (running?.pace && running?.prevPace && running.prevPace - running.pace >= 5) wins.push(`Typical pace quicker: ${paceText(running.prevPace)} → ${paceText(running.pace)}`);

  // ── Body ──
  const weightLog = Array.isArray(data.weightLog) ? data.weightLog : [];
  const wNow = weightTrend(weightLog, new Date(end));
  const wThen = weightTrend(weightLog, new Date(start));
  const weighIns = weightLog.filter((e) => inRange(toDate(e?.date)?.getTime(), start, end)).length;
  const weightChange = wNow.current != null && wThen.current != null ? r1(wNow.current - wThen.current) : null;
  const meas = (Array.isArray(data.measurements) ? data.measurements : []).filter((m) => toDate(m?.date));
  const measNow = meas.find((m) => inRange(toDate(m.date).getTime(), start, end));
  const measBefore = meas.find((m) => toDate(m.date).getTime() < start);
  const waistChange = measNow && measBefore && num(measNow.waist) && num(measBefore.waist) ? r1(num(measNow.waist) - num(measBefore.waist)) : null;
  const photosNow = (Array.isArray(data.photos) ? data.photos : []).filter((p) => inRange(toDate(p?.date)?.getTime(), start, end)).length;

  // ── Goals ──
  const goals = (Array.isArray(data.goals) ? data.goals : []).filter((g) => g.status === "active");
  const timelines = goals.map((g) => buildGoalTimeline(g, { weightLog, workoutLog: log, now: new Date(end) })).filter(Boolean);
  const weightGoal = timelines.find((t) => t.kind === "weight");
  if (weightChange != null && weightGoal && Math.sign(weightChange) === Math.sign(weightGoal.target - weightGoal.start) && Math.abs(weightChange) >= 0.5) {
    wins.push(`${Math.abs(weightChange)} kg ${weightChange < 0 ? "down" : "up"} on the trend`);
  }
  if (waistChange != null && waistChange <= -1) wins.push(`Waist down ${Math.abs(waistChange)} cm`);

  // ── Nutrition ──
  const logsByDate = data.logsByDate || {};
  const loggedDays = Object.entries(logsByDate).filter(([k, items]) => inRange(toDate(k)?.getTime(), start, end) && Array.isArray(items) && items.length);
  const kcalDays = loggedDays.map(([, items]) => items.reduce((s, i) => s + num(i?.calories ?? i?.cal), 0)).filter((x) => x > 300);
  const proteinDays = loggedDays.map(([, items]) => items.reduce((s, i) => s + num(i?.macros?.proteinG ?? i?.protein ?? i?.p), 0));
  const kcalTarget = num(data.nutritionPlan?.targets?.calories ?? data.nutritionPlan?.calories);
  const proteinTarget = num(data.nutritionPlan?.targets?.macros?.proteinG ?? data.nutritionPlan?.macros?.proteinG);
  const nutrition = kcalTarget ? {
    daysLogged: loggedDays.length,
    avgKcal: kcalDays.length ? Math.round(kcalDays.reduce((a, b) => a + b, 0) / kcalDays.length) : null,
    kcalTarget,
    avgProtein: proteinDays.length ? Math.round(proteinDays.reduce((a, b) => a + b, 0) / proteinDays.length) : null,
    proteinTarget: proteinTarget || null,
  } : null;

  // ── Sleep and check-ins ──
  const sleep = (Array.isArray(data.sleepLog) ? data.sleepLog : []).filter((e) => inRange(toDate(e?.date)?.getTime(), start, end) && num(e?.hours) > 0);
  const sleepAvg = sleep.length >= 5 ? r1(sleep.reduce((s, e) => s + num(e.hours), 0) / sleep.length) : null;
  const checkIns = (data.checkIns?.entries || []).filter((e) => inRange(toDate(e?.at)?.getTime(), start, end));
  const toughWeeks = checkIns.filter((e) => e.answers?.feel === "too_much" || e.answers?.energy === "run_down").length;

  // ── Next month's focus (most important first, max 3) ──
  if (adherence != null && adherence < 75) {
    focus.push(`Consistency: ${sessions} of ${planned} sessions this month. Aim for at least ${Math.ceil(planned * 0.85)} next month. If ${perWeek} days a week doesn't fit your life, ask your coach for a ${Math.max(2, perWeek - 1)}-day plan.`);
  }
  if (weightGoal && (weightGoal.status === "behind" || weightGoal.status === "too_fast")) {
    focus.push(weightGoal.suggestion
      ? `${weightGoal.title}: ${weightGoal.headline} Consider moving the date to ${formatDate(weightGoal.suggestion.dateKey)}.`
      : `${weightGoal.title}: ${weightGoal.headline}`);
  }
  if (nutrition && nutrition.daysLogged < 16) focus.push(`Log food at least 5 days a week (${nutrition.daysLogged} days this month). The calorie coach can only adjust from real numbers.`);
  else if (nutrition?.avgProtein && nutrition.proteinTarget && nutrition.avgProtein < nutrition.proteinTarget * 0.85) {
    focus.push(`Protein: averaging ${nutrition.avgProtein} g against ${nutrition.proteinTarget} g. Add a protein source to every meal.`);
  }
  if (sleepAvg != null && sleepAvg < 6.5) focus.push(`Sleep: averaging ${sleepAvg} hours. Getting to 7+ will do more for recovery than anything in the gym.`);
  if (stalled.length >= 2 && (adherence == null || adherence >= 75)) focus.push(`${stalled.map((l) => l.name).slice(0, 2).join(" and ")} didn't move this month. The weekly coach changes the rep range on stalled lifts; make sure you log every set so it can see them.`);
  if (toughWeeks >= 2) focus.push(`${toughWeeks} check-ins said the week was too much or you were run down. Keep saying so in the check-in: each time, the coach lightens the following week.`);
  if (!focus.length) focus.push("Keep doing what you're doing. Next block builds a little on this one.");

  // ── Re-tests for next month's review ──
  const retests = [
    { key: "weighins", label: "Weigh in 3+ times a week", done: weighIns >= 10, detail: `${weighIns} weigh-ins this month` },
    { key: "measurements", label: "Take body measurements", done: !!measNow, detail: measNow ? `Done ${formatDate(measNow.date)}` : "Not this month" },
    { key: "photo", label: "Take a progress photo", done: photosNow > 0, detail: photosNow ? `${photosNow} this month` : "Not this month" },
  ];

  // ── Verdict ──
  const goalGood = timelines.length && timelines.every((t) => ["on_track", "ahead", "done"].includes(t.status));
  let verdict;
  if (adherence != null && adherence < 60) verdict = "tough";
  else if ((adherence == null || adherence >= 85) && (goalGood || wins.length >= 2)) verdict = "strong";
  else verdict = "solid";
  const bits = [
    planned ? `${sessions} of ${planned} sessions` : `${sessions} sessions`,
    lifts.find((l) => l.change >= 2.5) ? `${lifts.find((l) => l.change >= 2.5).name} up ${lifts.find((l) => l.change >= 2.5).change} kg` : null,
    weightChange != null && Math.abs(weightChange) >= 0.3 ? `${Math.abs(weightChange)} kg ${weightChange < 0 ? "down" : "up"}` : null,
    running?.km ? `${running.km} km run` : null,
  ].filter(Boolean);
  const headline = `${{ strong: "Strong month", solid: "Solid month", tough: "Tough month" }[verdict]}: ${bits.join(", ")}.`;

  return {
    periodStart: localKey(new Date(start)),
    periodEnd: localKey(new Date(end - DAY)),
    createdAt: new Date(now).toISOString(),
    verdict,
    headline,
    wins,
    focus: focus.slice(0, 3),
    training: { sessions, prevSessions, planned, adherence, prs, lifts },
    running,
    body: { weightNow: wNow.current, weightChange, weighIns, waistChange, photos: photosNow },
    nutrition,
    sleepAvg,
    checkIns: { count: checkIns.length, toughWeeks },
    goals: timelines,
    retests,
  };
}

// ── Storage ─────────────────────────────────────────────────────────────────

export async function loadProgressReports() {
  try {
    const { migrateLegacyRaw } = await import("./storeUtils");
    const raw = await migrateLegacyRaw(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed?.reports) ? parsed.reports : [];
  } catch {
    return [];
  }
}

/** A report is due every 4 weeks, once there's a month of history. */
export function isReportDue(reports = [], firstActivityAt = null, now = new Date()) {
  const last = reports[0];
  if (last) return (new Date(now) - new Date(last.createdAt)) / DAY >= PERIOD_DAYS;
  return !!firstActivityAt && (new Date(now) - new Date(firstActivityAt)) / DAY >= PERIOD_DAYS;
}

async function loadEverything(now) {
  const [ws, ns, { loadCardioLog }, { loadWeightLog }, { loadMeasurements }, { loadSleepLog }, { loadCheckIns }, { loadGoals }] = await Promise.all([
    import("../components/workoutStore"),
    import("../components/nutritionStore"),
    import("../components/cardio/cardioStorage"),
    import("./weightStore"),
    import("./measurementsStore"),
    import("./sleepStore"),
    import("./weeklyCheckIn"),
    import("./goalEngine"),
  ]);
  let photos = [];
  try { photos = await (await import("./photoStore")).loadPhotos(); } catch {}
  const keys = Array.from({ length: PERIOD_DAYS }, (_, i) => localKey(new Date(new Date(now).getTime() - (i + 1) * DAY)));
  const logsByDate = {};
  await Promise.all(keys.map(async (k) => {
    try { const items = await ns.loadNutritionLog(k); if (Array.isArray(items) && items.length) logsByDate[k] = items; } catch {}
  }));
  const [workoutLog, plan, cardioLog, weightLog, measurements, nutritionPlan, sleepLog, checkIns, goals] = await Promise.all([
    ws.loadWorkoutLog().catch(() => []),
    ws.loadWorkoutPlan().catch(() => null),
    loadCardioLog().catch(() => []),
    loadWeightLog().catch(() => []),
    loadMeasurements().catch(() => []),
    ns.loadNutritionPlan().catch(() => null),
    loadSleepLog().catch(() => []),
    loadCheckIns().catch(() => ({ entries: [] })),
    loadGoals().catch(() => []),
  ]);
  return { workoutLog, plan, cardioLog, weightLog, measurements, photos, logsByDate, nutritionPlan, sleepLog, checkIns, goals };
}

function firstActivity(data) {
  const times = [
    ...(data.workoutLog || []).map(entryTime),
    ...(data.weightLog || []).map((e) => toDate(e?.date)?.getTime()),
    ...(data.cardioLog || []).map((e) => toDate(e?.startedAt)?.getTime()),
  ].filter(Boolean);
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}

/**
 * Make this month's report if it's due (or `force`). `save: false` builds a preview
 * without storing it, so an early look doesn't reset the monthly schedule.
 * Returns { report, due, reports }.
 */
export async function generateProgressReport({ force = false, save = true, now = new Date() } = {}) {
  const reports = await loadProgressReports();
  const data = await loadEverything(now);
  const due = isReportDue(reports, firstActivity(data), now);
  if (!due && !force) return { report: reports[0] || null, due: false, reports };
  const report = buildProgressReport(data, now);
  if (!save) return { report: { ...report, preview: true }, due, reports };
  const next = [report, ...reports].slice(0, KEEP);
  const { writeScopedRaw } = await import("./storeUtils");
  await writeScopedRaw(KEY, JSON.stringify({ reports: next }));
  try {
    const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
    queueCoachBrainRefresh(1500, "progress_report");
  } catch {}
  return { report, due: true, reports: next };
}

/** Is a new report due? Cheap check for the Home card. */
export async function progressReportStatus(now = new Date()) {
  const reports = await loadProgressReports();
  if (reports[0] && (new Date(now) - new Date(reports[0].createdAt)) / DAY < PERIOD_DAYS) {
    return { due: false, latest: reports[0], unseen: !reports[0].seenAt };
  }
  const [{ loadWorkoutLog }, { loadWeightLog }] = await Promise.all([import("../components/workoutStore"), import("./weightStore")]);
  const data = { workoutLog: await loadWorkoutLog().catch(() => []), weightLog: await loadWeightLog().catch(() => []) };
  return { due: isReportDue(reports, firstActivity(data), now), latest: reports[0] || null, unseen: false };
}

export async function markReportSeen(createdAt) {
  const reports = await loadProgressReports();
  const next = reports.map((r) => (r.createdAt === createdAt ? { ...r, seenAt: new Date().toISOString() } : r));
  const { writeScopedRaw } = await import("./storeUtils");
  await writeScopedRaw(KEY, JSON.stringify({ reports: next }));
  return next;
}

export function formatReportForAI(report) {
  if (!report) return "";
  return [
    `Latest monthly progress report (${report.periodStart} to ${report.periodEnd}): ${report.headline}`,
    report.wins.length ? `Wins: ${report.wins.join("; ")}.` : "",
    `Next month's focus: ${report.focus.join(" | ")}`,
  ].filter(Boolean).join("\n");
}

export default { buildProgressReport, isReportDue, loadProgressReports, generateProgressReport, progressReportStatus, markReportSeen, formatReportForAI };
