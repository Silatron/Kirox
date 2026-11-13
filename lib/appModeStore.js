import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

const APP_MODE_KEY = "kirox_app_mode_v1";

const DEFAULT_APP_MODE = {
  gymModeEnabled: false,
  updatedAt: "",
};

function asBool(value, fallback = false) {
  if (typeof value === "boolean") return value;
  return fallback;
}

export function getDefaultAppMode() {
  return { ...DEFAULT_APP_MODE };
}

export async function loadAppMode() {
  try {
    const raw = await migrateLegacyRaw(APP_MODE_KEY);
    if (!raw) return getDefaultAppMode();
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_APP_MODE,
      ...parsed,
      gymModeEnabled: asBool(parsed?.gymModeEnabled, false),
    };
  } catch {
    return getDefaultAppMode();
  }
}

export async function saveAppMode(patch = {}) {
  const current = await loadAppMode();
  const next = {
    ...current,
    ...patch,
    gymModeEnabled: asBool(patch?.gymModeEnabled, current.gymModeEnabled),
    updatedAt: new Date().toISOString(),
  };
  await writeScopedRaw(APP_MODE_KEY, JSON.stringify(next));
  return next;
}
