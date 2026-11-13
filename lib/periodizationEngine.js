// lib/periodizationEngine.js
// 4-week linear mesocycle: weeks 1-3 accumulation, week 4 deload

const PHASE_KEY = "kirox_mesocycle_v1";
const MESOCYCLE_WEEKS = 4;
const DELOAD_WEEK = 4;
const DELOAD_VOLUME_RATIO = 0.4;

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim());
  return Number.isFinite(x) ? x : fallback;
}

function isoWeekStart(dateLike) {
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return null;
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d.getTime();
}

/**
 * Week of the 4-week block (1–4).
 * Pass the workout log (entries with dateKey / finishedAt) to count real training
 * weeks — weeks with no sessions (holidays, illness) don't advance the block.
 * A plain number is still accepted (old behaviour: every 3 sessions = 1 week).
 */
export function getCurrentMesocycleWeek(sessionCountOrLog) {
  if (Array.isArray(sessionCountOrLog)) {
    const weeks = new Set();
    sessionCountOrLog.forEach((entry) => {
      const when = entry?.dateKey ? `${entry.dateKey}T12:00:00` : entry?.finishedAt || entry?.startedAt;
      const wk = when ? isoWeekStart(when) : null;
      if (wk != null) weeks.add(wk);
    });
    const trainedWeeks = Math.max(1, weeks.size);
    return ((trainedWeeks - 1) % MESOCYCLE_WEEKS) + 1;
  }
  const count = Math.max(0, n(sessionCountOrLog, 0));
  const weekInCycle = (Math.floor(count / 3) % MESOCYCLE_WEEKS) + 1;
  return Math.min(weekInCycle, MESOCYCLE_WEEKS);
}

export function getPhaseForWeek(week) {
  if (week >= DELOAD_WEEK) return "deload";
  if (week === 3) return "intensification";
  if (week === 2) return "accumulation_high";
  return "accumulation";
}

export function getVolumeMultiplier(week) {
  const phase = getPhaseForWeek(week);
  switch (phase) {
    case "deload":          return DELOAD_VOLUME_RATIO;
    case "intensification": return 0.9;
    case "accumulation_high": return 1.1;
    default:                return 1.0;
  }
}

export function getIntensityMultiplier(week) {
  const phase = getPhaseForWeek(week);
  switch (phase) {
    case "deload":          return 0.7;
    case "intensification": return 1.05;
    case "accumulation_high": return 1.0;
    default:                return 0.95;
  }
}

export function getRepRange(baseRepRange, week) {
  const phase = getPhaseForWeek(week);
  const [lo, hi] = String(baseRepRange || "8-12").split("-").map(Number);
  const baseLo = Number.isFinite(lo) ? lo : 8;
  const baseHi = Number.isFinite(hi) ? hi : 12;

  switch (phase) {
    case "deload":
      return `${baseLo + 2}-${baseHi + 2}`;
    case "intensification":
      return `${Math.max(1, baseLo - 2)}-${Math.max(1, baseHi - 2)}`;
    case "accumulation_high":
      return `${baseLo}-${baseHi + 1}`;
    default:
      return `${baseLo}-${baseHi}`;
  }
}

export function getPeriodizationGuidance(week) {
  const phase = getPhaseForWeek(week);
  switch (phase) {
    case "deload":
      return {
        phase: "Deload",
        week,
        volumeMultiplier: DELOAD_VOLUME_RATIO,
        intensityMultiplier: 0.7,
        headline: "Deload week — recover and reset",
        detail: "Reduce sets by 40% and drop weight by 20-30%. Focus on technique and full range of motion. This week builds the foundation for the next block.",
        rpeTarget: "RPE 5-6",
        rirTarget: "4-5 RIR",
        color: "#60A5FA",
      };
    case "intensification":
      return {
        phase: "Intensification",
        week,
        volumeMultiplier: 0.9,
        intensityMultiplier: 1.05,
        headline: "Peak week — push intensity",
        detail: "Slightly fewer sets but heavier loads than previous weeks. Aim for RPE 8-9 on main lifts. This is where strength peaks.",
        rpeTarget: "RPE 8-9",
        rirTarget: "1-2 RIR",
        color: "#F97316",
      };
    case "accumulation_high":
      return {
        phase: "Accumulation (High)",
        week,
        volumeMultiplier: 1.1,
        intensityMultiplier: 1.0,
        headline: "High volume week — build work capacity",
        detail: "Maximum volume week. Add 1 extra set per exercise versus last week. Keep rest periods consistent. RPE 7-8 is the target.",
        rpeTarget: "RPE 7-8",
        rirTarget: "2-3 RIR",
        color: "#22C55E",
      };
    default:
      return {
        phase: "Accumulation",
        week,
        volumeMultiplier: 1.0,
        intensityMultiplier: 0.95,
        headline: "Foundation week — establish baseline",
        detail: "Standard volume. Focus on technique and hitting target rep ranges. Aim for RPE 6-7 — you should have 3+ reps in reserve on most sets.",
        rpeTarget: "RPE 6-7",
        rirTarget: "3-4 RIR",
        color: "#A78BFA",
      };
  }
}

export function adjustSetsForPhase(sets = [], week) {
  const vm = getVolumeMultiplier(week);
  const targetCount = Math.max(1, Math.round(sets.length * vm));
  if (targetCount === sets.length) return sets;
  if (targetCount < sets.length) return sets.slice(0, targetCount);
  const extra = sets[sets.length - 1] || sets[0];
  return [...sets, ...Array(targetCount - sets.length).fill(extra)];
}

export function rpeLabel(rpe) {
  const r = n(rpe, 0);
  if (r <= 0) return "";
  if (r >= 10) return "Max effort";
  if (r >= 9) return "1 rep left";
  if (r >= 8) return "2 reps left";
  if (r >= 7) return "3 reps left";
  if (r >= 6) return "4 reps left";
  return "Easy";
}

export function rpeColor(rpe) {
  const r = n(rpe, 0);
  if (r >= 10) return "#EF4444";
  if (r >= 9)  return "#F97316";
  if (r >= 8)  return "#F59E0B";
  if (r >= 7)  return "#22C55E";
  if (r >= 6)  return "#60A5FA";
  return "#94A3B8";
}

export default {
  getCurrentMesocycleWeek,
  getPhaseForWeek,
  getVolumeMultiplier,
  getIntensityMultiplier,
  getRepRange,
  getPeriodizationGuidance,
  adjustSetsForPhase,
  rpeLabel,
  rpeColor,
};
