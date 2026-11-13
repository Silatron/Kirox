import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_habits_v1';

export const HABIT_ICONS = ['💧', '🏃', '🧘', '📖', '😴', '🥗', '💊', '🚶', '🎯', '✍️', '🧹', '🍎'];
export const HABIT_COLORS = ['#60a5fa', '#10b981', '#a78bfa', '#f59e0b', '#f97316', '#ef4444', '#06b6d4', '#84cc16'];

export const STREAK_MILESTONES = [
  { days: 100, badge: '🥇', label: '100-day legend' },
  { days: 30,  badge: '🥈', label: '30-day streak' },
  { days: 7,   badge: '🥉', label: '7-day streak' },
];

export function streakBadge(streak) {
  for (const m of STREAK_MILESTONES) {
    if (streak >= m.days) return m.badge;
  }
  return null;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function loadHabits() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

async function saveHabits(habits) {
  await writeScopedRaw(KEY, JSON.stringify(habits));
}

export async function addHabit({ name, icon = '🎯', color = '#60a5fa' }) {
  const habits = await loadHabits();
  const entry = {
    id: `habit_${Math.random().toString(16).slice(2)}_${Date.now()}`,
    name: String(name || '').trim(),
    icon,
    color,
    completions: [],
    createdAt: new Date().toISOString(),
  };
  const next = [...habits, entry];
  await saveHabits(next);
  return next;
}

export async function toggleHabitToday(id) {
  const habits = await loadHabits();
  const today = todayKey();
  let markedComplete = false;
  const next = habits.map(h => {
    if (h.id !== id) return h;
    const done = (h.completions || []).includes(today);
    if (!done) markedComplete = true;
    return {
      ...h,
      completions: done
        ? h.completions.filter(d => d !== today)
        : [today, ...(h.completions || [])].slice(0, 365),
    };
  });
  await saveHabits(next);

  // When all habits are done today (or the last open one was just ticked), close habit focus
  if (markedComplete) {
    const allDone = next.length > 0 && next.every((h) => (h.completions || []).includes(today));
    if (allDone) {
      import('./todayActionStore')
        .then((mod) => mod.tryAutoCompleteTodayAction('habit_completed', today))
        .catch(() => {});
    }
  }
  return next;
}

export async function deleteHabit(id) {
  const habits = await loadHabits();
  const next = habits.filter(h => h.id !== id);
  await saveHabits(next);
  return next;
}

export function computeStreak(habit) {
  const completions = new Set(habit.completions || []);
  let streak = 0;
  const d = new Date();
  // count from today backwards
  for (let i = 0; i < 365; i++) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!completions.has(key)) break;
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

export function isDoneToday(habit) {
  return (habit.completions || []).includes(todayKey());
}

export function isDoneOnDate(habit, dateKey) {
  return (habit.completions || []).includes(dateKey);
}

export async function setHabitReminder(id, reminderTime, reminderNotifId) {
  const habits = await loadHabits();
  const next = habits.map(h => h.id === id
    ? { ...h, reminderTime, reminderNotifId: reminderNotifId ?? null }
    : h
  );
  await saveHabits(next);
  return next;
}
