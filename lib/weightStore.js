import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_weight_log_v1';

export async function loadWeightLog() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function logWeight(kg) {
  const now = new Date();
  // Local date — toISOString() is UTC, which files NZ mornings under yesterday
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const log = await loadWeightLog();
  const entry = { id: `w_${Date.now()}`, kg: Number(kg), date: today, loggedAt: new Date().toISOString() };
  const next = [entry, ...log.filter(e => e.date !== today)]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 365);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export async function deleteWeightEntry(id) {
  const log = await loadWeightLog();
  const next = log.filter(e => e.id !== id);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}
