// lib/weeklyCoach.js
// One coach, one voice. Each week Kirox's separate coaching pieces run in a set
// order (running first, then lifting so it can see the running load, then
// calories), and this module turns everything they decided, plus the check-in,
// injuries and sleep, into a single weekly report: what kind of week it is, why,
// and every change in one place with its undo.
//
// Priority when signals pull different ways: safety (injuries) → recovery
// (deload, check-in, sleep) → the goal (race, calories) → progression.
//
// composeWeeklyReport() is pure. runWeeklyCoach() runs the pieces and stores the report.

const KEY = "kirox_weekly_coach_v1";
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function weekStartKey(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localKey(d);
}

function addDays(key, days) {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localKey(d);
}

/** Average hours slept over the last 7 nights (null if fewer than 3 logged). */
export function sleepAverage(sleepLog = [], now = new Date()) {
  const from = addDays(localKey(new Date(now)), -7);
  const recent = (Array.isArray(sleepLog) ? sleepLog : []).filter((e) => e?.date && e.date >= from && Number(e.hours) > 0);
  if (recent.length < 3) return null;
  return Math.round((recent.reduce((s, e) => s + Number(e.hours), 0) / recent.length) * 10) / 10;
}

/**
 * Build the week's report from what's saved. Pure.
 * signals: { now, plan, run, nutrition, injuries, injuredAreas, checkIn, sleepAvg, blockWeek }
 * Returns { weekStart, mode, headline, reasons, focus, sections: [{ key, title, lines, undo }] }.
 */
export function composeWeeklyReport(signals = {}) {
  const now = signals.now || new Date();
  const weekStart = weekStartKey(now);
  const plan = signals.plan || null;
  const auto = plan?.autoCoach || {};
  const reasons = [];
  const sections = [];

  // ── Training ──
  const strengthEntries = (auto.history || []).filter((h) => h.weekStart === weekStart && !h.undone);
  const deload = !!auto.deload && auto.deload.weekStart === weekStart;
  const checkInLighter = strengthEntries.some((h) => h.kind === "checkin" && /lighter/.test(h.changes.join(" "))) || auto.checkInHold === weekStart;
  const checkInPush = strengthEntries.some((h) => h.kind === "checkin" && /extra set/.test(h.changes.join(" ")));
  const trainingLines = strengthEntries.flatMap((h) => h.changes || []);
  if (plan?.sessions?.length) {
    if (!trainingLines.length) {
      trainingLines.push(signals.blockWeek
        ? `Week ${signals.blockWeek} of your 4-week block. Same plan: beat last week's weights or reps where you can.`
        : "Same plan as last week: beat last week's weights or reps where you can.");
    }
    const undoable = strengthEntries.length > 0 && auto.lastChange && strengthEntries.some((h) => h.at === auto.lastChange.at);
    sections.push({ key: "training", title: "Training", lines: trainingLines, undo: undoable ? "strength" : null });
  }

  // ── Injuries ──
  const injuries = Array.isArray(signals.injuries) ? signals.injuries : [];
  if (injuries.length) {
    const labels = injuries.map((i) => i.label);
    reasons.push(`your ${labels.join(" and ")}`);
    const areas = (signals.injuredAreas || []).map((a) => a.label);
    sections.push({
      key: "injuries",
      title: "Working around",
      lines: [
        areas.length
          ? `${labels.join(", ")}: exercises that load your ${areas.join(" and ")} get swapped for kinder ones when each session starts, capped at RPE 7.`
          : `${labels.join(", ")}: noted. Tell your coach where it hurts so it can swap the right exercises.`,
        "Stop any exercise that hurts. Sharp pain, swelling or no improvement in a week means see a physio.",
      ],
      undo: null,
    });
  }

  // ── Goal ──
  const goalTl = (signals.timelines || [])[0]?.timeline || null;
  if (goalTl) {
    const next = (goalTl.milestones || [])[0];
    const lines = [goalTl.headline];
    const when = new Date(`${next?.dateKey}T12:00:00`).toLocaleDateString("en-NZ", { day: "numeric", month: "short" });
    if (next && next.dateKey !== goalTl.targetDate) lines.push(`Next checkpoint: ${next.value} ${next.unit} by ${when}.`);
    sections.unshift({ key: "goal", title: goalTl.title, lines, undo: null });
  }

  // ── Running ──
  const runWeek = signals.run?.current && signals.run.current.weekStart === weekStart ? signals.run.current : null;
  if (runWeek && runWeek.phase !== "done") {
    const lines = [`${runWeek.targetKm} km across ${runWeek.sessions.length} runs, long run ${runWeek.longKm} km.`, ...(runWeek.notes || [])];
    sections.push({ key: "running", title: "Running", lines, undo: null });
  }

  // ── Nutrition ──
  const calEntry = signals.nutrition?.autoCalories?.history?.[0];
  if (calEntry && calEntry.weekStart === weekStart && !calEntry.undone) {
    const undoable = signals.nutrition.autoCalories.lastChange?.at === calEntry.at;
    sections.push({ key: "nutrition", title: "Nutrition", lines: [calEntry.summary], undo: undoable ? "calories" : null });
  }

  // ── Recovery ──
  const ci = signals.checkIn || null;
  const recoveryLines = [];
  if (ci?.answers?.energy === "run_down") {
    reasons.push("you've been run down");
    recoveryLines.push("You were run down last week: aim for 8 hours in bed. A bad night will also lighten that day's session automatically.");
  }
  if (signals.sleepAvg != null && signals.sleepAvg < 6.5) {
    reasons.push(`sleep has averaged ${signals.sleepAvg} h`);
    recoveryLines.push(`Sleep has averaged ${signals.sleepAvg} hours this past week. That's the biggest thing holding back recovery right now.`);
  }
  if (ci?.answers?.note) recoveryLines.push(`You mentioned: "${String(ci.answers.note).slice(0, 160)}". If that changes your week, tell me in chat and I'll rearrange it.`);
  if (recoveryLines.length) sections.push({ key: "recovery", title: "Recovery", lines: recoveryLines, undo: null });

  // ── What kind of week, and why (safety → recovery → goal → progression) ──
  if (checkInLighter) reasons.unshift("last week felt like too much");
  if (runWeek?.kind === "hold" && /legs were heavy/.test((runWeek.notes || []).join(" "))) reasons.push("your legs were heavy");
  let mode;
  if (deload) mode = "deload";
  else if (checkInLighter || injuries.length || runWeek?.kind === "injury" || ci?.answers?.energy === "run_down") mode = "lighter";
  else if (runWeek && (runWeek.phase === "taper" || runWeek.phase === "race")) mode = runWeek.phase;
  else if (checkInPush) mode = "push";
  else if (strengthEntries.length || runWeek?.kind === "build") mode = "build";
  else mode = "steady";

  const headlines = {
    deload: "Deload week: lighter on purpose so you come back stronger next week.",
    lighter: `Lighter week${reasons.length ? `: ${reasons[0].charAt(0).toUpperCase()}${reasons[0].slice(1)}${reasons[1] ? `, plus ${reasons[1]}` : ""}` : ""}. We build again once you're back on top of it.`,
    taper: `Taper week: ${runWeek?.weeksToRace} week${runWeek?.weeksToRace === 1 ? "" : "s"} to race day. Less work now, so you arrive fresh.`,
    race: "Race week. Short, easy runs and plenty of sleep. The work is done.",
    push: "Push week: you said it felt easy, so there's a bit more to do.",
    build: "Building week: the plan steps up a little.",
    steady: "Steady week: same plan, keep stacking good sessions.",
  };

  // One thing to focus on
  let focus;
  if (injuries.length) focus = "Train pain-free. If an exercise hurts, stop it and tell your coach.";
  else if (mode === "deload") focus = "Keep the weights light and every rep crisp. This week is about recovering, not proving anything.";
  else if (mode === "race") focus = "Sleep, eat your usual foods, and start the race slower than you want to.";
  else if (mode === "taper") focus = "Trust the training: keep runs easy and don't add extra sessions.";
  else if (signals.sleepAvg != null && signals.sleepAvg < 6.5) focus = "Get to bed 30 minutes earlier every night this week.";
  else if (runWeek) {
    const long = runWeek.sessions.find((s) => s.type === "long");
    focus = long ? `Don't miss ${DAY_NAMES[long.weekday]}'s ${long.km} km long run. It's the key session of the week.` : "Get every run done at an easy pace.";
  } else if (plan?.sessions?.length) {
    focus = plan.sessions.length === 1 ? "Get your session done and log every working set." : `Get all ${plan.sessions.length} sessions done and log every working set.`;
  } else {
    focus = "Set up a training plan so your coach has something to adjust.";
  }

  return { weekStart, mode, headline: headlines[mode], reasons, focus, sections };
}

// ── Runner (storage) ─────────────────────────────────────────────────────────

async function gatherSignals(now) {
  const [ws, ns, rc, { getInjuries }, { injuredAreas }, ci, { loadSleepLog }, acp, gt] = await Promise.all([
    import("../components/workoutStore"),
    import("../components/nutritionStore"),
    import("./runCoach"),
    import("./injuryStore"),
    import("./injuryAdjust"),
    import("./weeklyCheckIn"),
    import("./sleepStore"),
    import("./autoCoachPlan"),
    import("./goalTimeline"),
  ]);
  const [plan, log, nutrition, run, injuries, checkIns, sleepLog, timelines] = await Promise.all([
    ws.loadWorkoutPlan().catch(() => null),
    ws.loadWorkoutLog().catch(() => []),
    ns.loadNutritionPlan().catch(() => null),
    rc.loadRunCoach().catch(() => null),
    getInjuries().catch(() => []),
    ci.loadCheckIns().catch(() => ({ entries: [] })),
    loadSleepLog().catch(() => []),
    gt.loadGoalTimelines(now).catch(() => []),
  ]);
  const weekStart = weekStartKey(now);
  // The check-in that applies to this week (done Friday–Sunday last week, or Monday)
  const checkIn = (checkIns.entries || []).find((e) => addDays(e.weekStart, 7) === weekStart) || null;
  return {
    now,
    plan,
    run,
    nutrition,
    injuries,
    injuredAreas: injuredAreas(injuries),
    checkIn,
    sleepAvg: sleepAverage(sleepLog, now),
    timelines,
    blockWeek: plan?.sessions?.length ? acp.blockWeek(plan, log, now) : null,
  };
}

export async function loadWeeklyCoach() {
  try {
    const { migrateLegacyRaw } = await import("./storeUtils");
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Screens showing the report re-render when it changes
const listeners = new Set();
export function onWeeklyReportChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function saveWeeklyCoach(state) {
  const { writeScopedRaw } = await import("./storeUtils");
  await writeScopedRaw(KEY, JSON.stringify(state));
  listeners.forEach((fn) => { try { fn(state); } catch {} });
  return state;
}

/** Rebuild this week's report from what's saved (after an undo, a check-in, a new injury). */
export async function refreshWeeklyReport(now = new Date()) {
  const signals = await gatherSignals(now);
  const report = composeWeeklyReport(signals);
  const prev = await loadWeeklyCoach();
  const sameWeek = prev?.report?.weekStart === report.weekStart;
  return saveWeeklyCoach({ report, seenAt: sameWeek ? prev.seenAt || null : null, updatedAt: new Date(now).toISOString() });
}

/**
 * The weekly run, in order. Safe to call on every app open: each piece runs at most once a week.
 * Returns the stored { report, seenAt }.
 */
let running = null;
export function runWeeklyCoach(now = new Date()) {
  if (!running) running = runOnce(now).finally(() => { running = null; });
  return running;
}

async function runOnce(now) {
  const [{ runWeeklyRunCoach }, { runWeeklyAutoCoach }, { runWeeklyCalorieCoach }] = await Promise.all([
    import("./runCoach"),
    import("./autoCoachPlan"),
    import("./autoCalorieCoach"),
  ]);
  // Running first so the strength coach can see this week's running load
  await runWeeklyRunCoach(now).catch((e) => console.log("weekly run coach failed", e?.message || e));
  await runWeeklyAutoCoach(now).catch((e) => console.log("weekly strength coach failed", e?.message || e));
  await runWeeklyCalorieCoach(now).catch((e) => console.log("weekly calorie coach failed", e?.message || e));
  return refreshWeeklyReport(now);
}

export async function markWeeklyReportSeen() {
  const state = await loadWeeklyCoach();
  if (!state) return null;
  return saveWeeklyCoach({ ...state, seenAt: new Date().toISOString() });
}

/** Undo one area's change ("strength" or "calories"), then rebuild the report. */
export async function undoWeeklyChange(area) {
  if (area === "strength") {
    const { undoWeeklyAutoCoach } = await import("./autoCoachPlan");
    await undoWeeklyAutoCoach();
  } else if (area === "calories") {
    const { undoWeeklyCalorieCoach } = await import("./autoCalorieCoach");
    await undoWeeklyCalorieCoach();
  }
  return refreshWeeklyReport();
}

/** The report as plain text for the AI coach's context. */
export function formatWeeklyReportForAI(state) {
  const r = state?.report;
  if (!r) return "";
  return [
    `This week's coaching plan (${r.mode}): ${r.headline} Focus: ${r.focus}`,
    ...r.sections.map((s) => `${s.title}: ${s.lines.join(" ")}`),
  ].join("\n");
}

export default { composeWeeklyReport, sleepAverage, runWeeklyCoach, refreshWeeklyReport, loadWeeklyCoach, markWeeklyReportSeen, undoWeeklyChange, formatWeeklyReportForAI };
