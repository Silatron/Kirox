import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_section_prefs_v1';

export const DEFAULT_SECTION_PREFS = {
  showNutrition: true,
  showWater:     true,
  showWorkout:   true,
  showHabits:    false,
};

export async function loadSectionPrefs() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    if (!raw) return { ...DEFAULT_SECTION_PREFS };
    return { ...DEFAULT_SECTION_PREFS, ...JSON.parse(raw) };
  } catch { return { ...DEFAULT_SECTION_PREFS }; }
}

export async function saveSectionPrefs(prefs) {
  await writeScopedRaw(KEY, JSON.stringify(prefs));
  return prefs;
}
