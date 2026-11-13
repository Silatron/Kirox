export const ACTIVITY_TYPES = [
  { id: "run", label: "Run", short: "RUN", mode: "gps", display: "pace", calFactor: 60 },
  { id: "walk", label: "Walk", short: "WALK", mode: "gps", display: "pace", calFactor: 25 },
  { id: "bike", label: "Bike", short: "BIKE", mode: "gps", display: "speed", calFactor: 40 },
  { id: "treadmill", label: "Treadmill", short: "TM", mode: "machine", display: "pace", calFactor: 45 },
  { id: "rower", label: "Rower", short: "ROW", mode: "machine", display: "split500", calFactor: 55 },
  { id: "skierg", label: "SkiErg", short: "SKI", mode: "machine", display: "split500", calFactor: 58 },
  { id: "stair", label: "Stair Climber", short: "STAIR", mode: "machine", display: "floors", calFactor: 50 },
  { id: "other", label: "Other", short: "OTHER", mode: "machine", display: "pace", calFactor: 35 },
];

export const DEFAULT_PREFS = {
  distanceCueMeters: 1000,
  timeCueSeconds: 0,
  vibrateOnCue: true,
  audioCues: true,
  showCueFeed: true,
  includeAverageMetric: true,
  includeCurrentMetric: true,
  includeCalories: true,
  displayLiveMap: true,
  displayAverageMetric: true,
  displayCurrentMetric: true,
  displaySplitTable: true,
  displayElevation: true,
  displayCalories: true,
};

export const DEFAULT_INTERVALS = {
  enabled: false,
  rounds: 8,
  workSec: 60,
  restSec: 60,
};

export const DEFAULT_DASHBOARD_GOALS = {
  weeklyGoalMinutes: 90,
  weeklyGoalOutdoorKm: 12,
  weeklyGoalSessions: 3,
};

export const PACE_ZONES = [
  { name: "Recovery", minPace: 7.0, maxPace: 99 },
  { name: "Aerobic", minPace: 5.5, maxPace: 7.0 },
  { name: "Tempo", minPace: 4.5, maxPace: 5.5 },
  { name: "Threshold", minPace: 3.8, maxPace: 4.5 },
  { name: "VO2", minPace: 0, maxPace: 3.8 },
];

export function num(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

export function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function makeId(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2)}_${Date.now()}`;
}

export function pad2(n) {
  return String(Math.floor(n)).padStart(2, "0");
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(r)}` : `${pad2(m)}:${pad2(r)}`;
}

export function formatSpeed(mps) {
  return mps ? (mps * 3.6).toFixed(1) : "0.0";
}

export function formatPace(mps) {
  if (!mps || mps < 0.1) return "--:--";
  const minPerKm = 1000 / 60 / mps;
  const mins = Math.floor(minPerKm);
  const secs = Math.round((minPerKm - mins) * 60);
  return `${mins}:${pad2(secs)}`;
}

export function formatSplit500(mps) {
  if (!mps || mps < 0.1) return "--:--";
  const secPer500 = 500 / mps;
  const mins = Math.floor(secPer500 / 60);
  const secs = Math.round(secPer500 % 60);
  return `${mins}:${pad2(secs)}`;
}

export function formatDist(m) {
  if ((m || 0) < 1000) return `${Math.round(m || 0)}m`;
  return `${((m || 0) / 1000).toFixed(2)}km`;
}

export function distKm(m) {
  return ((m || 0) / 1000).toFixed(2);
}

export function friendlyDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function computeAvgSpeed(distanceM, durationS) {
  if (!distanceM || !durationS) return 0;
  return distanceM / durationS;
}

export function haversine(a, b) {
  if (!a || !b) return 0;
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export function resolveActivity(id) {
  return ACTIVITY_TYPES.find((a) => a.id === cleanText(id).toLowerCase()) || ACTIVITY_TYPES[0];
}

export function estimateCal(activityId, distanceM, durationS, bodyKg = 75, floors = 0) {
  const activity = resolveActivity(activityId);
  const hours = (durationS || 0) / 3600;
  const base = ((activity?.calFactor || 40) / 10) * bodyKg * hours;
  const stairBoost = activity.id === "stair" ? Number(floors || 0) * 0.9 : 0;
  const distanceBoost = activity.display === "split500" ? Number(distanceM || 0) / 1000 : 0;
  return Math.round(base + stairBoost + distanceBoost * 4);
}

export function getAverageMetric(activity, avgSpeed, elapsed, floors) {
  if (activity.display === "speed") return `${formatSpeed(avgSpeed)} km/h`;
  if (activity.display === "split500") return `${formatSplit500(avgSpeed)}/500m`;
  if (activity.display === "floors") {
    const rate = elapsed > 0 ? ((Number(floors || 0) / elapsed) * 60).toFixed(1) : "0.0";
    return `${rate} f/min`;
  }
  return `${formatPace(avgSpeed)}/km`;
}

export function getCurrentMetric(activity, speed) {
  if (activity.display === "speed") return `${formatSpeed(speed)} km/h`;
  if (activity.display === "split500") return `${formatSplit500(speed)}/500m`;
  if (activity.display === "floors") return `${formatSpeed(speed)} km/h`;
  return `${formatPace(speed)}/km`;
}

export function getPaceZone(mps) {
  if (!mps || mps < 0.1) return null;
  const minPerKm = 1000 / 60 / mps;
  return PACE_ZONES.find((z) => minPerKm >= z.minPace && minPerKm < z.maxPace) || PACE_ZONES[0];
}

export function getPaceColor(mps) {
  if (!mps || mps < 0.2) return '#6B7280';
  const minPerKm = 1000 / 60 / mps;
  if (minPerKm > 7.0) return '#94A3B8'; // Recovery / walk
  if (minPerKm > 5.5) return '#22C55E'; // Easy aerobic
  if (minPerKm > 4.5) return '#3B82F6'; // Tempo
  if (minPerKm > 3.8) return '#F59E0B'; // Threshold
  return '#EF4444';                       // VO2 max
}

export function normalisePrefs(raw) {
  const safe = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    distanceCueMeters: [0, 250, 500, 1000, 2000].includes(Number(safe.distanceCueMeters))
      ? Number(safe.distanceCueMeters)
      : DEFAULT_PREFS.distanceCueMeters,
    timeCueSeconds: [0, 300, 600, 900].includes(Number(safe.timeCueSeconds))
      ? Number(safe.timeCueSeconds)
      : DEFAULT_PREFS.timeCueSeconds,
    vibrateOnCue: safe.vibrateOnCue !== undefined ? !!safe.vibrateOnCue : DEFAULT_PREFS.vibrateOnCue,
    audioCues: safe.audioCues !== undefined ? !!safe.audioCues : DEFAULT_PREFS.audioCues,
    showCueFeed: safe.showCueFeed !== undefined ? !!safe.showCueFeed : DEFAULT_PREFS.showCueFeed,
    includeAverageMetric:
      safe.includeAverageMetric !== undefined
        ? !!safe.includeAverageMetric
        : DEFAULT_PREFS.includeAverageMetric,
    includeCurrentMetric:
      safe.includeCurrentMetric !== undefined
        ? !!safe.includeCurrentMetric
        : DEFAULT_PREFS.includeCurrentMetric,
    includeCalories: safe.includeCalories !== undefined ? !!safe.includeCalories : DEFAULT_PREFS.includeCalories,
    displayLiveMap: safe.displayLiveMap !== undefined ? !!safe.displayLiveMap : DEFAULT_PREFS.displayLiveMap,
    displayAverageMetric:
      safe.displayAverageMetric !== undefined
        ? !!safe.displayAverageMetric
        : DEFAULT_PREFS.displayAverageMetric,
    displayCurrentMetric:
      safe.displayCurrentMetric !== undefined
        ? !!safe.displayCurrentMetric
        : DEFAULT_PREFS.displayCurrentMetric,
    displaySplitTable:
      safe.displaySplitTable !== undefined
        ? !!safe.displaySplitTable
        : DEFAULT_PREFS.displaySplitTable,
    displayElevation: safe.displayElevation !== undefined ? !!safe.displayElevation : DEFAULT_PREFS.displayElevation,
    displayCalories: safe.displayCalories !== undefined ? !!safe.displayCalories : DEFAULT_PREFS.displayCalories,
  };
}

export function normaliseIntervals(raw) {
  const safe = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    enabled: safe.enabled !== undefined ? !!safe.enabled : DEFAULT_INTERVALS.enabled,
    rounds: clamp(Math.round(num(safe.rounds, DEFAULT_INTERVALS.rounds)), 1, 30),
    workSec: clamp(Math.round(num(safe.workSec, DEFAULT_INTERVALS.workSec)), 10, 3600),
    restSec: clamp(Math.round(num(safe.restSec, DEFAULT_INTERVALS.restSec)), 0, 1800),
  };
}


export function normaliseDashboardGoals(raw) {
  const safe = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    weeklyGoalMinutes: clamp(Math.round(num(safe.weeklyGoalMinutes, DEFAULT_DASHBOARD_GOALS.weeklyGoalMinutes)), 30, 1440),
    weeklyGoalOutdoorKm: clamp(Math.round(num(safe.weeklyGoalOutdoorKm, DEFAULT_DASHBOARD_GOALS.weeklyGoalOutdoorKm)), 1, 200),
    weeklyGoalSessions: clamp(Math.round(num(safe.weeklyGoalSessions, DEFAULT_DASHBOARD_GOALS.weeklyGoalSessions)), 1, 14),
  };
}

export function buildActivitySummary(entry) {
  const activity = resolveActivity(entry.activityId);
  if (activity.id === "stair") {
    return {
      label: activity.label,
      short: activity.short,
      quantityShort: `${entry.floors || 0} floors`,
      avgMetric: getAverageMetric(activity, entry.avgSpeedMps || 0, entry.durationS || 0, entry.floors || 0),
    };
  }
  return {
    label: activity.label,
    short: activity.short,
    quantityShort: `${distKm(entry.distanceM || 0)} km`,
    avgMetric: getAverageMetric(activity, entry.avgSpeedMps || 0, entry.durationS || 0, entry.floors || 0),
  };
}


export function getGpsTrackingConfig(activityId) {
  const activity = resolveActivity(activityId);
  const isBike = activity.id === "bike";
  const isWalk = activity.id === "walk";
  return {
    maxAccuracy: isBike ? 65 : isWalk ? 50 : 45,
    minStep: isBike ? 4 : 2,
    maxStep: isBike ? 250 : 120,
    dedupeGap: isBike ? 4 : 2,
    staleAfterMs: isBike ? 12000 : 10000,
    maxDerivedSpeed: isBike ? 22 : isWalk ? 4 : 9,
  };
}

export function dedupeRoutePoints(points = [], minGapMeters = 5) {
  const out = [];
  let last = null;
  for (const point of points) {
    if (!point?.latitude || !point?.longitude) continue;
    if (!last || haversine(last, point) >= minGapMeters) {
      out.push(point);
      last = point;
    }
  }
  return out;
}

// Removes duplicate GPS fixes that were recorded by both the foreground watcher
// and the background task at the same moment (same timestamp ± windowMs).
export function dedupeByTimestamp(points = [], windowMs = 1500) {
  const seen = new Set();
  return points.filter((p) => {
    if (!p?.latitude || !p?.longitude) return false;
    const bucket = Math.round((p.timestamp || 0) / windowMs);
    if (seen.has(bucket)) return false;
    seen.add(bucket);
    return true;
  });
}

export function calculateRouteDistance(points = [], options = {}) {
  const maxAccuracy = Number(options.maxAccuracy || 20);
  const minStep = Number(options.minStep || 3);
  const maxStep = Number(options.maxStep || 200);
  let total = 0;
  let last = null;
  for (const point of points) {
    if (!point?.latitude || !point?.longitude) continue;
    if (point.accuracy && point.accuracy > maxAccuracy) continue;
    if (!last) {
      last = point;
      continue;
    }
    const d = haversine(last, point);
    if (d >= minStep && d <= maxStep) total += d;
    last = point;
  }
  return Math.round(total);
}

export function calculateRouteElevationGain(points = [], minRise = 1.5) {
  let gain = 0;
  let lastAlt = null;
  for (const point of points) {
    const alt = Number(point?.altitude);
    if (!Number.isFinite(alt)) continue;
    if (lastAlt != null && alt > lastAlt + minRise) {
      gain += alt - lastAlt;
    }
    lastAlt = alt;
  }
  return Math.round(gain);
}

export function safeDateKey(dateLike) {
  return new Date(dateLike).toISOString().slice(0, 10);
}

export function buildWeekSummary(history) {
  const today = new Date();
  const start = new Date(today);
  const day = start.getDay();
  const diff = day === 0 ? 6 : day - 1;
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - diff);
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    const entries = history.filter((item) => safeDateKey(item.startedAt || Date.now()) === key);
    const distance = entries.reduce((sum, item) => sum + Number(item.distanceM || 0), 0);
    const time = entries.reduce((sum, item) => sum + Number(item.durationS || 0), 0);
    days.push({
      key,
      label: d.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2),
      isToday: key === new Date().toISOString().slice(0, 10),
      entries,
      distance,
      time,
    });
  }
  const weekEntries = days.flatMap((d) => d.entries);
  const outdoorDistance = weekEntries.filter((item) => resolveActivity(item.activityId).mode === "gps").reduce((sum, item) => sum + Number(item.distanceM || 0), 0);
  return {
    days,
    totals: {
      distance: weekEntries.reduce((sum, item) => sum + Number(item.distanceM || 0), 0),
      outdoorDistance,
      time: weekEntries.reduce((sum, item) => sum + Number(item.durationS || 0), 0),
      calories: weekEntries.reduce((sum, item) => sum + Number(item.calories || 0), 0),
      sessions: weekEntries.length,
      indoorSessions: weekEntries.filter((item) => resolveActivity(item.activityId).mode === "machine").length,
    },
  };
}

function deriveSessionPaceSeconds(entry) {
  if (!entry || !entry.distanceM || !entry.durationS) return null;
  return entry.durationS / Math.max(1, entry.distanceM / 1000);
}

export function buildBestEfforts(history) {
  const gps = history.filter((item) => Number(item.distanceM || 0) > 0 && Number(item.durationS || 0) > 0 && resolveActivity(item.activityId).mode === "gps");
  const treadmills = history.filter((item) => item.activityId === "treadmill" && Number(item.distanceM || 0) > 0);
  const rowers = history.filter((item) => item.activityId === "rower" && Number(item.distanceM || 0) >= 500);

  const fastestKmSession = gps
    .filter((item) => Number(item.distanceM || 0) >= 900 && Number(item.distanceM || 0) <= 1500)
    .reduce((best, item) => {
      const pace = deriveSessionPaceSeconds(item);
      return !best || pace < best.pace ? { pace, item } : best;
    }, null);

  const fastest5k = gps
    .filter((item) => Number(item.distanceM || 0) >= 5000)
    .reduce((best, item) => {
      const pace = deriveSessionPaceSeconds(item);
      return !best || pace < best.pace ? { pace, item } : best;
    }, null);

  const longest = gps.length
    ? gps.reduce((best, item) => ((item.distanceM || 0) > (best.distanceM || 0) ? item : best), gps[0])
    : null;

  const bestTreadmill = treadmills.reduce((best, item) => {
    const pace = deriveSessionPaceSeconds(item);
    return !best || pace < best.pace ? { pace, item } : best;
  }, null);

  const best500Row = rowers.reduce((best, item) => {
    const split = ((item.durationS || 0) / Math.max(1, item.distanceM || 0)) * 500;
    return !best || split < best.split ? { split, item } : best;
  }, null);

  return [
    { label: "1 km", value: fastestKmSession ? `${formatDuration(fastestKmSession.item.durationS)}` : "--" },
    { label: "5 km pace", value: fastest5k ? `${formatPace(1000 / fastest5k.pace)}/km` : "--" },
    { label: "Longest", value: longest ? `${distKm(longest.distanceM)} km` : "--" },
    { label: "Best TM", value: bestTreadmill ? `${formatPace(1000 / bestTreadmill.pace)}/km` : "--" },
    { label: "Best 500m", value: best500Row ? `${formatDuration(best500Row.split)}` : "--" },
  ];
}

export function buildCoachInsight(history, weekSummary) {
  const totals = weekSummary?.totals || { sessions: 0, distance: 0, time: 0 };
  if (!history.length) {
    return "No cardio logged yet. Start with one session and Kirox will begin building patterns, best efforts, and pace trends.";
  }
  if (totals.sessions === 0) {
    return "No cardio completed this week. A 25 to 35 minute easy session would rebuild momentum fast.";
  }
  if (totals.sessions === 1) {
    return "You have one cardio session this week. Two more would give you a much stronger base and more reliable pace trends.";
  }
  const lastThree = history.slice(0, 3);
  const avgPaceSeconds = lastThree
    .filter((item) => item.distanceM > 0)
    .map((item) => item.durationS / Math.max(1, item.distanceM / 1000));
  if (avgPaceSeconds.length >= 2) {
    const latest = avgPaceSeconds[0];
    const previous = avgPaceSeconds.slice(1).reduce((a, b) => a + b, 0) / (avgPaceSeconds.length - 1);
    if (latest < previous - 10) {
      return "Your last cardio session was quicker than your recent average. An easier recovery effort next would help lock in that progress.";
    }
    if (latest > previous + 10) {
      return "Your latest session faded a bit versus your recent average. A steadier zone 2 session would probably sharpen things up.";
    }
  }
  return "Your cardio is ticking along well. A repeat route or a paced progression run would be the smartest next step.";
}

export function buildProgressSeries(history, weeks = 6, mode = "time") {
  const result = [];
  const today = new Date();
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const start = new Date(today);
    start.setHours(0, 0, 0, 0);
    const day = start.getDay();
    const diff = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - diff - i * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 7);
    const items = history.filter((item) => {
      const t = new Date(item.startedAt).getTime();
      return t >= start.getTime() && t < end.getTime();
    });
    const distance = items.reduce((sum, item) => sum + Number(item.distanceM || 0), 0);
    const time = items.reduce((sum, item) => sum + Number(item.durationS || 0), 0);
    const sessions = items.length;
    const paces = items.filter((item) => item.distanceM > 0).map((item) => item.durationS / Math.max(1, item.distanceM / 1000));
    const pace = paces.length ? paces.reduce((a, b) => a + b, 0) / paces.length : 0;
    let value = 0;
    let formatted = "--";
    if (mode === "distance") {
      value = Number((distance / 1000).toFixed(1));
      formatted = value.toFixed(1);
    } else if (mode === "sessions") {
      value = sessions;
      formatted = String(sessions);
    } else if (mode === "pace") {
      value = pace ? Number((1 / pace).toFixed(4)) : 0;
      formatted = pace ? `${formatDuration(pace)}/km` : "--";
    } else {
      value = Number((time / 60).toFixed(1));
      formatted = `${Math.round(time / 60)}`;
    }
    result.push({
      label: start.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
      value,
      formatted,
    });
  }
  return result;
}

export function buildStreak(history) {
  if (!history.length) return 0;
  const uniqueDays = Array.from(new Set(history.map((item) => safeDateKey(item.startedAt || Date.now())))).sort().reverse();
  let streak = 0;
  let cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  for (const key of uniqueDays) {
    if (key === cursor.toISOString().slice(0, 10)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else if (streak === 0) {
      cursor.setDate(cursor.getDate() - 1);
      if (key === cursor.toISOString().slice(0, 10)) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return streak;
}
