import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_workout_templates_v1';

export async function loadTemplates() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function saveTemplate({ name, exercises, focusGroups = [] }) {
  const templates = await loadTemplates();
  const entry = {
    id: `tmpl_${Math.random().toString(16).slice(2)}_${Date.now()}`,
    name: String(name || 'Custom Template').trim(),
    exercises: exercises || [],
    focusGroups,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...templates].slice(0, 50);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return entry;
}

export async function deleteTemplate(id) {
  const templates = await loadTemplates();
  const next = templates.filter(t => t.id !== id);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}
