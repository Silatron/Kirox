import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_notes_v1';

export async function loadNotes() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : { text: '', updatedAt: null };
  } catch {
    return { text: '', updatedAt: null };
  }
}

export async function saveNotes(text) {
  try {
    await writeScopedRaw(KEY, JSON.stringify({ text, updatedAt: new Date().toISOString() }));
  } catch {}
}
