import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_sleep_log_v1';

export const QUALITY_LABELS = ['', '😫 Terrible', '😕 Poor', '😐 OK', '😊 Good', '😴 Great'];

export async function loadSleepLog() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function logSleep({ hours, quality = 3 }) {
  const log = await loadSleepLog();
  const now = new Date();
  // Local date — toISOString() is UTC, which files NZ mornings under yesterday
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const entry = {
    id: `sleep_${Date.now()}`,
    date: today,
    hours: Math.round(hours * 10) / 10,
    quality: Math.max(1, Math.min(5, Math.round(quality))),
    loggedAt: new Date().toISOString(),
  };
  const without = log.filter(e => e.date !== today);
  const next = [entry, ...without].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 90);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export async function deleteSleepEntry(id) {
  const log = await loadSleepLog();
  const next = log.filter(e => e.id !== id);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export function sleepStats(log = []) {
  const week = log.slice(0, 7);
  if (!week.length) return null;
  const avgHours = week.reduce((s, e) => s + e.hours, 0) / week.length;
  const avgQuality = week.reduce((s, e) => s + e.quality, 0) / week.length;
  return {
    avgHours: Math.round(avgHours * 10) / 10,
    avgQuality: Math.round(avgQuality * 10) / 10,
    entries: week.length,
  };
}
