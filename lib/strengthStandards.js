// lib/strengthStandards.js
// Strength standards and cardio benchmarks for comparison.
// Strength levels based on 1RM-to-bodyweight ratios (general population averages).
// Cardio benchmarks based on published finish-time distributions.

const LEVELS = ["Beginner", "Novice", "Intermediate", "Advanced", "Elite", "World Class"];

// Male 1RM multipliers (fraction of bodyweight)
const STRENGTH_STANDARDS_MALE = {
  // Compound upper
  "bench press":          [0.5,  0.75, 1.25, 1.5,  1.75, 2.0],
  "incline bench press":  [0.45, 0.65, 1.0,  1.3,  1.55, 1.8],
  "overhead press":       [0.35, 0.55, 0.75, 1.0,  1.2,  1.4],
  "overhead press (barbell)": [0.35, 0.55, 0.75, 1.0, 1.2, 1.4],
  "seated overhead press": [0.35, 0.55, 0.75, 1.0, 1.2, 1.4],
  "dumbbell shoulder press": [0.2, 0.35, 0.55, 0.75, 0.95, 1.1],
  // Back
  "barbell row":          [0.5,  0.75, 1.25, 1.5,  1.75, 2.0],
  "pendlay row":          [0.5,  0.75, 1.25, 1.5,  1.75, 2.0],
  "pull-up":              [0.5,  0.75, 1.0,  1.35, 1.6,  1.8],
  "chin-up":              [0.5,  0.75, 1.0,  1.35, 1.6,  1.8],
  "lat pulldown":         [0.55, 0.75, 1.1,  1.4,  1.65, 1.85],
  "deadlift":             [1.0,  1.5,  2.0,  2.5,  3.0,  3.5],
  "romanian deadlift":    [0.75, 1.2,  1.65, 2.1,  2.5,  2.85],
  // Legs
  "squat":                [0.75, 1.25, 1.75, 2.25, 2.75, 3.0],
  "squat (barbell)":      [0.75, 1.25, 1.75, 2.25, 2.75, 3.0],
  "front squat":          [0.55, 0.9,  1.35, 1.75, 2.2,  2.6],
  "leg press":            [1.5,  2.25, 3.0,  3.75, 4.5,  5.5],
  "hack squat":           [0.6,  1.0,  1.5,  2.0,  2.5,  3.0],
  "bulgarian split squat": [0.35, 0.6, 1.0,  1.4,  1.8,  2.1],
  "hip thrust":           [0.75, 1.25, 1.75, 2.25, 2.75, 3.2],
  // Arms
  "barbell curl":         [0.25, 0.4,  0.6,  0.8,  1.0,  1.2],
  "cable curl":           [0.2,  0.35, 0.5,  0.7,  0.9,  1.0],
  "skull crusher":        [0.25, 0.4,  0.6,  0.8,  1.0,  1.15],
  "close-grip bench press": [0.45, 0.65, 1.0, 1.3, 1.55, 1.8],
  // Default for unknown exercises
  "_default":             [0.4,  0.65, 0.95, 1.25, 1.6,  1.9],
};

// Female ratios are roughly 65-70% of male ratios (adjusted per exercise)
const FEMALE_RATIO = 0.67;

// World records for reference (kg, approximate)
const WORLD_RECORDS_MALE = {
  "squat":       490,  // IPF raw open
  "bench press": 355,
  "deadlift":    460,
  "overhead press": 220,
};
const WORLD_RECORDS_FEMALE = {
  "squat":       288,
  "bench press": 185,
  "deadlift":    280,
  "overhead press": 143,
};

// Cardio standards — finish times in seconds
// [Beginner, Novice, Intermediate, Advanced, Elite, World Class]
const CARDIO_STANDARDS = {
  "5k": {
    male:   [35*60, 28*60, 22*60, 18*60, 14*60, 12*60+36],
    female: [42*60, 33*60, 27*60, 22*60, 16*60, 14*60+4],
    label: "5km run",
    worldRecord: { male: "12:35 (Joshua Cheptegei, 2020)", female: "14:04 (Sifan Hassan, 2021)" },
  },
  "10k": {
    male:   [70*60, 55*60, 44*60, 36*60, 28*60, 26*60+17],
    female: [82*60, 66*60, 54*60, 45*60, 32*60, 29*60+14],
    label: "10km run",
    worldRecord: { male: "26:17 (Joshua Cheptegei, 2020)", female: "29:14 (Letesenbet Gidey, 2021)" },
  },
  "half marathon": {
    male:   [160*60, 130*60, 105*60, 85*60, 65*60, 57*60+31],
    female: [190*60, 155*60, 125*60, 100*60, 75*60, 64*60+2],
    label: "Half marathon",
    worldRecord: { male: "57:31 (Jacob Kiplimo, 2021)", female: "64:02 (Letesenbet Gidey, 2021)" },
  },
  "marathon": {
    male:   [360*60, 270*60, 225*60, 185*60, 145*60, 120*60+21],
    female: [420*60, 315*60, 265*60, 220*60, 165*60, 140*60+35],
    label: "Marathon",
    worldRecord: { male: "2:00:35 (Kelvin Kiptum, 2023)", female: "2:11:53 (Ruth Chepng'etich, 2024)" },
  },
};

function normalizeExerciseName(name) {
  return String(name || "").toLowerCase().trim()
    .replace(/\s+/g, " ")
    .replace(/\(barbell\)|\(dumbbell\)|\(cable\)/g, "").trim();
}

function findStandard(exerciseName) {
  const key = normalizeExerciseName(exerciseName);
  if (STRENGTH_STANDARDS_MALE[key]) return STRENGTH_STANDARDS_MALE[key];
  const partial = Object.keys(STRENGTH_STANDARDS_MALE).find((k) => k !== "_default" && key.includes(k));
  return partial ? STRENGTH_STANDARDS_MALE[partial] : STRENGTH_STANDARDS_MALE["_default"];
}

export function getStrengthLevel(exerciseName, estimated1RM, bodyweightKg, sex = "male") {
  if (!estimated1RM || !bodyweightKg) return null;
  const bw = Math.max(40, Number(bodyweightKg) || 80);
  const e1rm = Number(estimated1RM) || 0;
  if (e1rm <= 0) return null;

  const ratios = findStandard(exerciseName);
  const isFemale = String(sex || "").toLowerCase() === "female";
  const thresholds = ratios.map((r) => r * bw * (isFemale ? FEMALE_RATIO : 1));

  let levelIndex = -1;
  for (let i = 0; i < thresholds.length; i++) {
    if (e1rm >= thresholds[i]) levelIndex = i;
  }

  const nextThreshold = levelIndex < thresholds.length - 1 ? thresholds[levelIndex + 1] : null;
  const prevThreshold = levelIndex >= 0 ? thresholds[levelIndex] : 0;
  const progress = nextThreshold
    ? Math.min(1, (e1rm - prevThreshold) / (nextThreshold - prevThreshold))
    : 1;

  // World record reference
  const norm = normalizeExerciseName(exerciseName);
  const wrMap = isFemale ? WORLD_RECORDS_FEMALE : WORLD_RECORDS_MALE;
  const worldRecord = wrMap[norm] || null;

  return {
    levelIndex: Math.max(0, levelIndex),
    level: levelIndex >= 0 ? LEVELS[levelIndex] : "Below Beginner",
    nextLevel: levelIndex < LEVELS.length - 1 ? LEVELS[levelIndex + 1] : null,
    levels: LEVELS,
    thresholds: thresholds.map((t) => Math.round(t)),
    estimated1RM: Math.round(e1rm),
    progressToNext: Math.round(progress * 100),
    kgToNextLevel: nextThreshold ? Math.max(0, Math.round(nextThreshold - e1rm)) : 0,
    worldRecord: worldRecord ? `${worldRecord}kg (reference)` : null,
    bodyweightRatio: Math.round((e1rm / bw) * 100) / 100,
  };
}

export function getCardioLevel(distanceKey, timeSeconds, sex = "male") {
  const standard = CARDIO_STANDARDS[distanceKey?.toLowerCase()];
  if (!standard || !timeSeconds) return null;

  const thresholds = String(sex || "").toLowerCase() === "female" ? standard.female : standard.male;
  const t = Number(timeSeconds) || 0;
  if (t <= 0) return null;

  // For time-based events, lower is better, so the comparison is reversed
  let levelIndex = -1;
  for (let i = thresholds.length - 1; i >= 0; i--) {
    if (t <= thresholds[i]) levelIndex = i;
  }
  // Re-map: fastest = world class (index 5), slowest = beginner (index 0)
  // thresholds are [Beginner, ..., World Class] as max time to achieve that level
  // Actually our thresholds are times: lower index = slower time = lower level
  // User at time T achieves level i if T <= threshold[i] (for some reordering)
  // Let's recalculate properly:
  // Threshold[i] = max time to still be at level i or above (lower is better)
  // Level 5 (World Class) requires T <= thresholds[5]
  levelIndex = 0;
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (t <= thresholds[i]) { levelIndex = i; break; }
  }
  // If time is worse than beginner threshold, levelIndex = 0 but may not be beginner
  if (t > thresholds[0]) levelIndex = -1; // Below beginner

  const nextThreshold = levelIndex < thresholds.length - 1 ? thresholds[levelIndex + 1] : null;
  const wr = standard.worldRecord?.[String(sex || "").toLowerCase() === "female" ? "female" : "male"];

  return {
    levelIndex: Math.max(0, levelIndex),
    level: levelIndex >= 0 ? LEVELS[levelIndex] : "Below Beginner",
    nextLevel: levelIndex < LEVELS.length - 1 ? LEVELS[levelIndex + 1] : null,
    levels: LEVELS,
    thresholds,
    timeSeconds: t,
    formattedTime: formatTime(t),
    nextLevelTime: nextThreshold ? formatTime(nextThreshold) : null,
    secondsToNextLevel: nextThreshold ? Math.max(0, Math.round(t - nextThreshold)) : 0,
    worldRecord: wr || null,
    label: standard.label,
  };
}

export function formatTime(seconds) {
  const s = Math.round(Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function getLevelColor(level) {
  switch (level) {
    case "World Class":  return "#F59E0B";
    case "Elite":        return "#F97316";
    case "Advanced":     return "#22C55E";
    case "Intermediate": return "#60A5FA";
    case "Novice":       return "#A78BFA";
    case "Beginner":     return "#94A3B8";
    default:             return "#64748B";
  }
}

export function getLevelEmoji(level) {
  switch (level) {
    case "World Class":  return "🌍";
    case "Elite":        return "🔥";
    case "Advanced":     return "⚡";
    case "Intermediate": return "💪";
    case "Novice":       return "📈";
    case "Beginner":     return "🌱";
    default:             return "🔘";
  }
}

export const SUPPORTED_CARDIO_DISTANCES = Object.keys(CARDIO_STANDARDS);

export default {
  getStrengthLevel,
  getCardioLevel,
  formatTime,
  getLevelColor,
  getLevelEmoji,
  LEVELS,
  SUPPORTED_CARDIO_DISTANCES,
};
