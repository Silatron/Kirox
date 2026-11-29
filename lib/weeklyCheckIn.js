// lib/weeklyCheckIn.js
// The weekly check-in: a few quick questions at the end of the week, and Kirox
// adjusts like a PT would after hearing how it went.
//   • Training felt like too much (or you're run down after a hard week) → next
//     week is lighter and nothing gets added.
//   • Too easy and feeling great → a set added where you're furthest below a
//     good growth range.
//   • Legs heavy for running → the run plan repeats the week instead of building.
//   • Hungry and struggling on a fat-loss target → calories up 100.
//   • New pain → logged as an injury (sessions and runs work around it);
//     injuries that are better → cleared.
// decideCheckIn() is pure; applyCheckIn() saves the changes. Changes to the plan
// and calories use the same one-tap undo as the weekly coach.

import { LANDMARKS, MUSCLES } from "./muscleVolume";

const KEY = "kirox_weekly_checkin_v1";
const HISTORY_LIMIT = 26;
const MAX_TRIMS = 6;
const CUT_GOAL = /lose|cut|fat|lean|shred|weight loss/i;

export const QUESTIONS = {
  feel: { label: "How did training feel this week?", options: [["too_easy", "Too easy"], ["right", "About right"], ["hard", "Hard but good"], ["too_much", "Too much"]] },
  energy: { label: "Energy and recovery?", options: [["great", "Great"], ["ok", "OK"], ["run_down", "Run down"]] },
  legs: { label: "How are your legs for running?", options: [["fresh", "Fresh"], ["fine", "Fine"], ["heavy", "Heavy"]] },
  food: { label: "Sticking to your food targets?", options: [["easy", "Easy"], ["ok", "OK"], ["struggling", "Hungry or struggling"]] },
  pain: { label: "Any new pain or niggles?", options: [["none", "No"], ["yes", "Yes"]] },
};

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function weekStartKey(date) {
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

function clone(x) {
  return JSON.parse(JSON.stringify(x ?? null));
}

function isWorkingExercise(ex) {
  return !/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase());
}

/**
 * Which week a check-in now would be about: Friday–Sunday → this week, Monday → last week.
 * Other days → null (not open). Returns { reviewWeek, appliesTo }.
 */
export function checkInWindow(now = new Date()) {
  const day = new Date(now).getDay();
  const thisWeek = weekStartKey(now);
  if (day === 5 || day === 6 || day === 0) return { reviewWeek: thisWeek, appliesTo: addDays(thisWeek, 7) };
  if (day === 1) return { reviewWeek: addDays(thisWeek, -7), appliesTo: thisWeek };
  return null;
}

export function isCheckInDue(state, now = new Date()) {
  const win = checkInWindow(now);
  if (!win) return false;
  return !(state?.entries || []).some((e) => e.weekStart === win.reviewWeek);
}

/**
 * What the answers mean. Pure.
 * ctx: { hasPlan, hasRunPlan, hasNutrition, cutting, injuries: [{id,label}] }
 * answers: { feel, energy, legs, food, pain, painLabel, better: [injuryIds], note }
 */
export function decideCheckIn(answers = {}, ctx = {}) {
  const out = { strength: null, run: null, caloriesDelta: 0, addInjury: null, clearInjuries: [], advice: [] };
  const { feel, energy, legs, food, pain } = answers;

  if (ctx.hasPlan) {
    if (feel === "too_much" || (energy === "run_down" && feel === "hard")) out.strength = "lighter";
    else if (feel === "too_easy" && energy !== "run_down") out.strength = "push";
  }
  if (ctx.hasRunPlan && (legs === "heavy" || feel === "too_much")) out.run = "hold";
  if (ctx.hasNutrition && food === "struggling") {
    if (ctx.cutting) out.caloriesDelta = 100;
    else out.advice.push("Food's been a struggle: build each meal around protein and veg first, and keep easy options in the house.");
  }
  if (pain === "yes" && String(answers.painLabel || "").trim()) out.addInjury = String(answers.painLabel).trim().slice(0, 60);
  const known = new Set((ctx.injuries || []).map((i) => i.id));
  out.clearInjuries = (Array.isArray(answers.better) ? answers.better : []).filter((id) => known.has(id));

  if (energy === "run_down") out.advice.push("Run down: aim for 8 hours in bed this week. Kirox will also lighten a session on its own after a bad night.");
  if (feel === "too_easy" && energy === "run_down") out.advice.push("Training felt easy but you're run down, so the plan stays as it is. Recovery first, then we push.");
  if (!out.strength && (feel === "right" || feel === "hard")) out.advice.push(feel === "hard" ? "Hard but good is exactly where progress happens. Same again next week." : "About right: the plan keeps building as normal.");
  return out;
}

/** One set off each working exercise with 4+ sets (biggest first). Pure. */
export function lighterSessions(sessions) {
  const next = clone(sessions || []);
  const spots = [];
  next.forEach((s, si) => (s.exercises || []).forEach((ex, ei) => {
    if (isWorkingExercise(ex) && (ex.sets || []).length >= 4) spots.push({ si, ei, n: ex.sets.length });
  }));
  spots.sort((a, b) => b.n - a.n);
  const trimmed = [];
  const restore = [];
  spots.slice(0, MAX_TRIMS).forEach(({ si, ei }) => {
    const ex = next[si].exercises[ei];
    ex.sets = ex.sets.slice(0, -1);
    trimmed.push(`${ex.name} (${next[si].label})`);
    restore.push({ sessionId: next[si].id || null, sessionLabel: next[si].label, exerciseName: ex.name });
  });
  return { sessions: next, trimmed, restore };
}

/** A set added for up to 2 muscles furthest below their growth range. Pure. */
export function harderSessions(sessions, plannedWeeklySets, primaryMuscleOf) {
  const next = clone(sessions || []);
  const planned = plannedWeeklySets({ sessions: next });
  const gaps = MUSCLES
    .map((m) => ({ m, gap: LANDMARKS[m].mavLow - (planned[m] || 0) }))
    .filter((g) => g.gap > 0)
    .sort((a, b) => b.gap - a.gap);
  const added = [];
  for (const { m } of gaps) {
    if (added.length >= 2) break;
    let best = null;
    next.forEach((s, si) => (s.exercises || []).forEach((ex, ei) => {
      if (!isWorkingExercise(ex) || primaryMuscleOf(ex) !== m || (ex.sets || []).length >= 6) return;
      if (!best || ex.sets.length < best.n) best = { si, ei, n: ex.sets.length };
    }));
    if (!best) continue;
    const ex = next[best.si].exercises[best.ei];
    const last = ex.sets[ex.sets.length - 1] || {};
    ex.sets = [...ex.sets, { ...last, completedReps: undefined, completedWeight: undefined }];
    added.push(`${ex.name} (${next[best.si].label}) for ${m.toLowerCase()}`);
  }
  return { sessions: next, added };
}

// ── Storage ─────────────────────────────────────────────────────────────────

export async function loadCheckIns() {
  try {
    const { migrateLegacyRaw } = await import("./storeUtils");
    const raw = await migrateLegacyRaw(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && Array.isArray(parsed.entries) ? parsed : { entries: [] };
  } catch {
    return { entries: [] };
  }
}

async function saveCheckIns(state) {
  const { writeScopedRaw } = await import("./storeUtils");
  await writeScopedRaw(KEY, JSON.stringify(state));
}

/** Context for the questions: which ones apply, and the current injuries. */
export async function loadCheckInContext() {
  const [{ loadWorkoutPlan }, { loadNutritionPlan }, { loadRunCoach }, { getInjuries }] = await Promise.all([
    import("../components/workoutStore"),
    import("../components/nutritionStore"),
    import("./runCoach"),
    import("./injuryStore"),
  ]);
  const [plan, nplan, run, injuries] = await Promise.all([
    loadWorkoutPlan().catch(() => null),
    loadNutritionPlan().catch(() => null),
    loadRunCoach().catch(() => null),
    getInjuries().catch(() => []),
  ]);
  const calories = Number(nplan?.targets?.calories ?? nplan?.calories ?? 0);
  const goalText = `${nplan?.goal || ""} ${nplan?.goalType || ""} ${nplan?.targets?.goal || ""}`;
  return {
    hasPlan: !!plan?.sessions?.length,
    hasRunPlan: !!run?.goal && run?.current?.phase !== "done",
    hasNutrition: calories > 0,
    cutting: CUT_GOAL.test(goalText),
    injuries: Array.isArray(injuries) ? injuries : [],
  };
}

/** Save the check-in and make the changes. Returns { changes: [string], advice: [string] }. */
export async function applyCheckIn(answers = {}, now = new Date()) {
  const win = checkInWindow(now) || { reviewWeek: weekStartKey(now), appliesTo: addDays(weekStartKey(now), 7) };
  const ctx = await loadCheckInContext();
  const d = decideCheckIn(answers, ctx);
  const changes = [];

  // Strength plan
  if (d.strength) {
    try {
      const { loadWorkoutPlan, saveWorkoutPlan } = await import("../components/workoutStore");
      const plan = await loadWorkoutPlan();
      if (plan?.sessions?.length) {
        let sessions = null;
        let line = "";
        let restore = null;
        if (d.strength === "lighter") {
          const r = lighterSessions(plan.sessions);
          if (r.trimmed.length) {
            sessions = r.sessions;
            restore = r.restore;
            line = `You said the week was too much, so next week is lighter: one set less on ${r.trimmed.join(", ")}. They come back the week after.`;
          } else {
            line = "You said the week was too much. Your sessions are already lean, so the coach won't add anything next week.";
          }
        } else {
          const { plannedWeeklySets } = await import("./autoCoachPlan");
          const { muscleForExerciseName, muscleForGroup } = await import("./muscleVolume");
          const r = harderSessions(plan.sessions, plannedWeeklySets, (ex) => muscleForGroup(ex?.group) || muscleForExerciseName(ex?.name));
          if (r.added.length) {
            sessions = r.sessions;
            line = `Too easy and feeling great, so there's more to do: one extra set of ${r.added.join(" and ")}.`;
          } else {
            line = "Too easy: keep adding weight when you hit the top of your rep range. Your volume is already in a good place.";
          }
        }
        const auto = plan.autoCoach || {};
        // Dated to the week it changes, so that week's coach report includes it
        const entry = sessions ? { weekStart: win.appliesTo, kind: "checkin", changes: [line], at: new Date(now).toISOString() } : null;
        await saveWorkoutPlan({
          ...plan,
          sessions: sessions || plan.sessions,
          autoCoach: {
            ...auto,
            ...(d.strength === "lighter" ? { checkInHold: win.appliesTo, ...(restore ? { checkInLighter: { weekStart: win.appliesTo, restore } } : {}) } : {}),
            lastChange: entry ? { ...entry, prevSessions: clone(plan.sessions), prevDeload: auto.deload || null } : auto.lastChange || null,
            history: entry ? [entry, ...(auto.history || [])].slice(0, 12) : auto.history || [],
          },
        });
        changes.push(line);
      }
    } catch (e) {
      console.log("check-in strength change failed", e?.message || e);
    }
  }

  // Run plan
  if (d.run) {
    try {
      const rc = await import("./runCoach");
      const state = await rc.loadRunCoach();
      if (state?.goal) {
        const checkIn = { appliesTo: win.appliesTo, legs: answers.legs || null, feel: answers.feel || null };
        let next = { ...state, checkIn };
        // Already planning the week it applies to (a Monday check-in) → re-plan it now
        if (state.current?.weekStart === win.appliesTo) {
          const inputs = await rc.loadRunInputs();
          const current = rc.planRunWeek({ goal: state.goal, history: state.history || [], ...inputs, checkIn, now });
          next = { ...next, current };
        }
        await rc.saveRunCoachState(next);
        changes.push(answers.legs === "heavy"
          ? "Legs heavy, so next week's runs repeat this week's distances instead of building."
          : "Training felt like too much, so next week's runs hold steady instead of building.");
      }
    } catch (e) {
      console.log("check-in run change failed", e?.message || e);
    }
  }

  // Calories
  if (d.caloriesDelta) {
    try {
      const [{ loadNutritionPlan, saveNutritionPlan }, { applyCalorieChange }] = await Promise.all([
        import("../components/nutritionStore"),
        import("./autoCalorieCoach"),
      ]);
      const nplan = await loadNutritionPlan();
      const from = Math.round(Number(nplan?.targets?.calories ?? nplan?.calories ?? 0));
      if (from > 0) {
        const to = from + d.caloriesDelta;
        const summary = `Calories ${from.toLocaleString("en-NZ")} → ${to.toLocaleString("en-NZ")} kcal. You said you've been hungry and struggling, and a slightly smaller deficit you can stick to beats a bigger one you can't.`;
        await saveNutritionPlan(applyCalorieChange(nplan, { apply: true, from, to, summary }, now));
        changes.push(summary);
      }
    } catch (e) {
      console.log("check-in calorie change failed", e?.message || e);
    }
  }

  // Injuries
  try {
    const { addInjury, removeInjury } = await import("./injuryStore");
    for (const id of d.clearInjuries) {
      const label = ctx.injuries.find((i) => i.id === id)?.label;
      await removeInjury(id);
      if (label) changes.push(`Cleared ${label}: sessions and runs go back to normal for it.`);
    }
    if (d.addInjury) {
      await addInjury(d.addInjury);
      changes.push(`Logged ${d.addInjury}: exercises that load it get swapped when a session starts, and runs ease off until it's better. If it's sharp, swollen or not improving, see a physio.`);
    }
  } catch (e) {
    console.log("check-in injury change failed", e?.message || e);
  }

  const state = await loadCheckIns();
  const entry = {
    weekStart: win.reviewWeek,
    at: new Date(now).toISOString(),
    answers: { ...answers },
    changes,
    advice: d.advice,
  };
  await saveCheckIns({ entries: [entry, ...state.entries.filter((e) => e.weekStart !== win.reviewWeek)].slice(0, HISTORY_LIMIT) });
  try {
    const { queueCoachBrainRefresh } = await import("./coachBrainRefreshQueue");
    queueCoachBrainRefresh(1500, "weekly_checkin");
  } catch {}
  return { changes, advice: d.advice };
}

/** Latest check-in for the AI coach's context. */
export function formatCheckInForAI(state) {
  const e = state?.entries?.[0];
  if (!e) return "";
  const a = e.answers || {};
  const label = (q, v) => QUESTIONS[q]?.options.find(([k]) => k === v)?.[1];
  const parts = [
    a.feel && `training ${label("feel", a.feel)}`,
    a.energy && `energy ${label("energy", a.energy)}`,
    a.legs && `legs ${label("legs", a.legs)}`,
    a.food && `food ${label("food", a.food)}`,
    a.pain === "yes" && a.painLabel ? `new pain: ${a.painLabel}` : null,
  ].filter(Boolean);
  return [
    `Weekly check-in (week of ${e.weekStart}): ${parts.join(", ") || "no answers"}.${a.note ? ` They said: "${String(a.note).slice(0, 200)}"` : ""}`,
    e.changes?.length ? `Kirox changed: ${e.changes.join(" ")}` : "",
  ].filter(Boolean).join("\n");
}

export default { QUESTIONS, checkInWindow, isCheckInDue, decideCheckIn, lighterSessions, harderSessions, loadCheckIns, loadCheckInContext, applyCheckIn, formatCheckInForAI };
