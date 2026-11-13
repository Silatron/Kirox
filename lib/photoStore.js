import * as FileSystem from 'expo-file-system/legacy';
import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_progress_photos_v1';
const DIR = FileSystem.documentDirectory + 'progress_photos/';

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
}

export async function loadPhotos() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function savePhoto(sourceUri, { notes = '', weight = null } = {}) {
  await ensureDir();
  const id = `photo_${Date.now()}`;
  const dest = `${DIR}${id}.jpg`;
  await FileSystem.copyAsync({ from: sourceUri, to: dest });
  const photos = await loadPhotos();
  const entry = {
    id,
    uri: dest,
    date: new Date().toISOString().slice(0, 10),
    notes,
    weight,
    savedAt: new Date().toISOString(),
  };
  const next = [entry, ...photos].slice(0, 100);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export async function deletePhoto(id) {
  const photos = await loadPhotos();
  const photo = photos.find(p => p.id === id);
  if (photo) {
    try { await FileSystem.deleteAsync(photo.uri, { idempotent: true }); } catch {}
  }
  const next = photos.filter(p => p.id !== id);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}
