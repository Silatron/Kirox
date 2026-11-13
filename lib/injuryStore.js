import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_injuries_v1';

export async function getInjuries() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function addInjury(label) {
  const current = await getInjuries();
  const trimmed = String(label || '').trim();
  if (!trimmed || current.some(i => i.label === trimmed)) return current;
  const next = [...current, { id: Date.now().toString(), label: trimmed }];
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export async function removeInjury(id) {
  const current = await getInjuries();
  const next = current.filter(i => i.id !== id);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}
