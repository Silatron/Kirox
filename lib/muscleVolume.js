// lib/muscleVolume.js
// Weekly hard sets per muscle group, with indirect work from compound lifts
// (bench → triceps, rows → biceps, squats → glutes …) and volume landmarks:
//   MEV  – minimum that reliably drives growth
//   MAV  – productive range for most lifters
//   MRV  – above this, recovery usually falls behind
// Numbers are typical intermediate-lifter landmarks (sets/week), not hard rules.

export const MUSCLES = ["Chest", "Back", "Shoulders", "Biceps", "Triceps", "Quads", "Hamstrings", "Glutes", "Calves", "Core"];

export const LANDMARKS = {
  Chest:      { mev: 8,  mavLow: 12, mavHigh: 20, mrv: 22 },
  Back:       { mev: 10, mavLow: 14, mavHigh: 22, mrv: 25 },
  Shoulders:  { mev: 6,  mavLow: 12, mavHigh: 20, mrv: 24 },
  Biceps:     { mev: 6,  mavLow: 10, mavHigh: 18, mrv: 22 },
  Triceps:    { mev: 6,  mavLow: 10, mavHigh: 16, mrv: 20 },
  Quads:      { mev: 8,  mavLow: 12, mavHigh: 18, mrv: 20 },
  Hamstrings: { mev: 6,  mavLow: 10, mavHigh: 16, mrv: 20 },
  Glutes:     { mev: 4,  mavLow: 8,  mavHigh: 14, mrv: 18 },
  Calves:     { mev: 6,  mavLow: 10, mavHigh: 16, mrv: 20 },
  Core:       { mev: 4,  mavLow: 8,  mavHigh: 18, mrv: 25 },
};

// Muscles that matter for almost everyone — only these get "too low" warnings
// unless the person's plan trains the muscle directly.
const CORE_MUSCLES = new Set(["Chest", "Back", "Shoulders", "Quads", "Hamstrings"]);

function clean(v) {
  return String(v ?? "").trim().toLowerCase();
}

/** Library / plan group label → canonical muscle (or null for conditioning, rehab, …). */
export function muscleForGroup(group = "") {
  const g = clean(group);
  if (!g) return null;
  if (/chest|pec/.test(g)) return "Chest";
  if (/back|lat|trap/.test(g)) return "Back";
  if (/shoulder|delt/.test(g)) return "Shoulders";
  if (/bicep/.test(g)) return "Biceps";
  if (/tricep/.test(g)) return "Triceps";
  if (/quad/.test(g)) return "Quads";
  if (/hamstring/.test(g)) return "Hamstrings";
  if (/glute/.test(g)) return "Glutes";
  if (/calf|calves/.test(g)) return "Calves";
  if (/core|abs|abdominal|oblique/.test(g)) return "Core";
  return null;
}

/** Best guess from the exercise name when the group is missing or vague ("Legs", "Full body"). */
export function muscleForExerciseName(name = "") {
  const x = clean(name);
  if (!x) return null;
  if (/calf|calves/.test(x)) return "Calves";
  if (/(leg|hamstring) curl|nordic|good morning|romanian|\brdl\b|stiff.?leg/.test(x)) return "Hamstrings";
  if (/hip thrust|glute|kickback|abduct/.test(x)) return "Glutes";
  if (/squat|leg press|lunge|split squat|step.?up|leg extension|hack/.test(x)) return "Quads";
  if (/deadlift/.test(x)) return "Hamstrings";
  if (/bench|chest|push.?up|press.?up|fly|flye|pec|dip/.test(x)) return "Chest";
  if (/row|pull.?up|chin.?up|pulldown|pull.?down|lat\b|face pull|shrug/.test(x)) return "Back";
  if (/overhead|shoulder|ohp|military|lateral|front raise|rear delt|arnold|upright/.test(x)) return "Shoulders";
  if (/curl/.test(x)) return "Biceps";
  if (/tricep|pushdown|skull|close.?grip|extension|kickback/.test(x)) return "Triceps";
  if (/plank|crunch|sit.?up|ab |abs|core|leg raise|pallof|dead bug|russian twist|hollow/.test(x)) return "Core";
  return null;
}

/** Secondary muscles a compound lift trains, counted as half a set each. */
export function secondaryMuscles(name = "", primary = null) {
  const x = clean(name);
  const out = [];
  const add = (m) => { if (m !== primary && !out.includes(m)) out.push(m); };
  if (/bench|push.?up|press.?up|dip|chest press|floor press/.test(x)) { add("Triceps"); add("Shoulders"); }
  if (/overhead|shoulder press|ohp|military|push press|arnold/.test(x)) add("Triceps");
  if (/row|pull.?up|chin.?up|pulldown|pull.?down/.test(x)) add("Biceps");
  if (/squat|leg press|lunge|split squat|step.?up|hack/.test(x)) add("Glutes");
  if (/deadlift|romanian|\brdl\b|good morning|hip thrust/.test(x)) { add("Glutes"); add("Hamstrings"); }
  if (/deadlift/.test(x) && !/romanian|stiff/.test(x)) add("Back");
  return out;
}

function weekStartMonday(date = new Date()) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d;
}

function entryTime(entry) {
  if (entry?.finishedAt) return new Date(entry.finishedAt).getTime();
  if (entry?.dateKey) return new Date(`${entry.dateKey}T12:00:00`).getTime();
  return 0;
}

function completedSetCount(entry, exercise) {
  const doneMap = entry?.done?.[exercise?.id] || {};
  const sets = entry?.sessionEdits?.[exercise?.id]?.sets || exercise?.sets || [];
  return sets.filter((_, i) => doneMap[i]).length;
}

/**
 * Hard sets per muscle for workouts finished in [from, to).
 * Returns { Chest: { direct, indirect, total }, … } — total = direct + 0.5 × indirect.
 */
export function countMuscleSets(log = [], from, to) {
  const out = {};
  MUSCLES.forEach((m) => { out[m] = { direct: 0, indirect: 0, total: 0 }; });
  const fromT = from ? new Date(from).getTime() : -Infinity;
  const toT = to ? new Date(to).getTime() : Infinity;

  (Array.isArray(log) ? log : []).forEach((entry) => {
    const t = entryTime(entry);
    if (!(t >= fromT && t < toT)) return;
    (entry?.session?.exercises || []).forEach((ex) => {
      const sets = completedSetCount(entry, ex);
      if (!sets) return;
      const primary = muscleForGroup(ex?.group) || muscleForExerciseName(ex?.name);
      if (!primary) return;
      out[primary].direct += sets;
      secondaryMuscles(ex?.name, primary).forEach((m) => { out[m].indirect += sets; });
    });
  });

  MUSCLES.forEach((m) => {
    out[m].total = Math.round((out[m].direct + out[m].indirect * 0.5) * 10) / 10;
  });
  return out;
}

/** Muscles the current plan trains directly (so we only nag about relevant ones). */
export function plannedMuscles(plan) {
  const set = new Set();
  (plan?.sessions || []).forEach((s) => (s?.exercises || []).forEach((ex) => {
    const m = muscleForGroup(ex?.group) || muscleForExerciseName(ex?.name);
    if (m) set.add(m);
  }));
  return set;
}

function statusFor(total, lm) {
  if (total >= lm.mrv) return "too_much";
  if (total > lm.mavHigh) return "high";
  if (total >= lm.mavLow) return "productive";
  if (total >= lm.mev) return "maintenance";
  return "low";
}

const STATUS_LABEL = {
  low: "Too little",
  maintenance: "Maintaining",
  productive: "Growing",
  high: "High",
  too_much: "Too much",
};

/**
 * Weekly muscle volume report.
 * Judges the last complete week (Mon–Sun) and shows this week's progress so far.
 * options: { plan, now }
 */
export function buildMuscleVolumeReport(log = [], options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const thisWeekStart = weekStartMonday(now);
  const lastWeekStart = new Date(thisWeekStart);
  lastWeekStart.setDate(lastWeekStart.getDate() - 7);
  const fourWeeksStart = new Date(thisWeekStart);
  fourWeeksStart.setDate(fourWeeksStart.getDate() - 28);

  const thisWeek = countMuscleSets(log, thisWeekStart, null);
  const lastWeek = countMuscleSets(log, lastWeekStart, thisWeekStart);
  const fourWeeks = countMuscleSets(log, fourWeeksStart, thisWeekStart);
  const planned = plannedMuscles(options.plan);
  const anyTrainingLastWeek = MUSCLES.some((m) => lastWeek[m].direct > 0);
  // Average only over weeks the person actually trained (new users have < 4 weeks)
  let trainedWeeks = 0;
  for (let w = 1; w <= 4; w++) {
    const start = new Date(thisWeekStart);
    start.setDate(start.getDate() - 7 * w);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const counts = countMuscleSets(log, start, end);
    if (MUSCLES.some((m) => counts[m].direct > 0)) trainedWeeks += 1;
  }

  const muscles = MUSCLES.map((m) => {
    const lm = LANDMARKS[m];
    const last = lastWeek[m].total;
    const avg4 = Math.round((fourWeeks[m].total / Math.max(1, trainedWeeks)) * 10) / 10;
    const status = statusFor(last, lm);
    const relevant = planned.has(m) || CORE_MUSCLES.has(m) || lastWeek[m].direct > 0;
    return {
      muscle: m,
      thisWeek: thisWeek[m].total,
      thisWeekDirect: thisWeek[m].direct,
      lastWeek: last,
      fourWeekAvg: avg4,
      landmarks: lm,
      status,
      statusLabel: STATUS_LABEL[status],
      relevant,
    };
  });

  const flags = [];
  if (anyTrainingLastWeek) {
    muscles.forEach((x) => {
      if (!x.relevant) return;
      if (x.status === "low") {
        const add = Math.max(2, Math.ceil(x.landmarks.mev - x.lastWeek));
        flags.push({
          muscle: x.muscle,
          kind: "low",
          message: `${x.muscle}: ${x.lastWeek} sets last week — add about ${add} to reach the ${x.landmarks.mev}+ needed for growth.`,
        });
      } else if (x.status === "too_much") {
        flags.push({
          muscle: x.muscle,
          kind: "too_much",
          message: `${x.muscle}: ${x.lastWeek} sets last week is more than most people recover from (${x.landmarks.mrv}+). Trim to ${x.landmarks.mavHigh} unless it's a planned overreach.`,
        });
      }
    });
  }

  // Most important first, and only a few at a time so it stays actionable
  flags.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "too_much" ? -1 : 1;
    const ma = muscles.find((x) => x.muscle === a.muscle);
    const mb = muscles.find((x) => x.muscle === b.muscle);
    return (ma.lastWeek / ma.landmarks.mev) - (mb.lastWeek / mb.landmarks.mev);
  });

  return {
    weekStart: thisWeekStart.toISOString().slice(0, 10),
    muscles,
    flags: flags.slice(0, 3),
    allFlags: flags,
    hasData: anyTrainingLastWeek || MUSCLES.some((m) => thisWeek[m].direct > 0),
  };
}

/** Short text block for the AI coach. */
export function formatMuscleVolumeForAI(report) {
  if (!report?.hasData) return null;
  const rows = report.muscles
    .filter((m) => m.relevant || m.lastWeek > 0 || m.thisWeek > 0)
    .map((m) => `  ${m.muscle}: last week ${m.lastWeek} sets (${m.statusLabel}; minimum ${m.landmarks.mev}, productive ${m.landmarks.mavLow}-${m.landmarks.mavHigh}, max ~${m.landmarks.mrv}), this week so far ${m.thisWeek}, 4-week avg ${m.fourWeekAvg}`);
  return [
    "Weekly hard sets per muscle (compound lifts count half a set for helper muscles):",
    ...rows,
    report.flags.length ? `  Flags: ${report.flags.map((f) => f.message).join(" ")}` : "  Flags: none",
  ].join("\n");
}

export default {
  MUSCLES,
  LANDMARKS,
  muscleForGroup,
  muscleForExerciseName,
  secondaryMuscles,
  countMuscleSets,
  plannedMuscles,
  buildMuscleVolumeReport,
  formatMuscleVolumeForAI,
};
