import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

const KEY = "kirox_achievements_v1";

export const ACHIEVEMENTS = [
  { id: "first_workout",     icon: "🏋",  title: "First Rep",       desc: "Logged your first workout" },
  { id: "workout_10",        icon: "💪",  title: "10 Sessions",     desc: "Logged 10 workouts" },
  { id: "workout_50",        icon: "🔥",  title: "50 Sessions",     desc: "Logged 50 workouts" },
  { id: "habit_streak_7",    icon: "⚡",  title: "Week Warrior",    desc: "7-day habit streak" },
  { id: "habit_streak_30",   icon: "🌟",  title: "Habit Master",    desc: "30-day habit streak" },
  { id: "training_streak_7", icon: "🏆",  title: "Training Week",   desc: "7 consecutive training days" },
  { id: "readiness_90",      icon: "✨",  title: "Peak State",      desc: "Reached 90+ readiness" },
];

export async function loadAchievements() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function checkAndUnlock({ workoutCount, maxHabitStreak, trainingStreakDays, readinessScore }) {
  try {
    const list = await loadAchievements();
    const unlocked = new Set(list.map(a => a.id));
    const checks = [
      [workoutCount >= 1,        "first_workout"],
      [workoutCount >= 10,       "workout_10"],
      [workoutCount >= 50,       "workout_50"],
      [maxHabitStreak >= 7,      "habit_streak_7"],
      [maxHabitStreak >= 30,     "habit_streak_30"],
      [trainingStreakDays >= 7,  "training_streak_7"],
      [readinessScore >= 90,     "readiness_90"],
    ];
    const newly = [];
    for (const [condition, id] of checks) {
      if (condition && !unlocked.has(id)) {
        list.push({ id, unlockedAt: new Date().toISOString() });
        const def = ACHIEVEMENTS.find(a => a.id === id);
        if (def) newly.push(def);
      }
    }
    if (newly.length > 0) await writeScopedRaw(KEY, JSON.stringify(list));
    return { newly, all: list };
  } catch { return { newly: [], all: [] }; }
}
