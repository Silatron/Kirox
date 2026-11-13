import AsyncStorage from "@react-native-async-storage/async-storage";
import { getScopedStorageKey } from "../workoutStore";
import { DEFAULT_DASHBOARD_GOALS, DEFAULT_INTERVALS, DEFAULT_PREFS, normaliseDashboardGoals, normaliseIntervals, normalisePrefs } from "./cardioUtils";

export const CARDIO_LOG_KEY = "KIROX_CARDIO_LOG_V3";
export const CARDIO_PREFS_KEY = "KIROX_CARDIO_PREFS_V3";
export const ACTIVE_SESSION_KEY = "KIROX_ACTIVE_CARDIO_SESSION_V3";

async function loadScopedJson(keyName, fallback) {
  try {
    const key = await getScopedStorageKey(keyName);
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function saveScopedJson(keyName, value) {
  try {
    const key = await getScopedStorageKey(keyName);
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

export async function loadCardioLog() {
  const payload = await loadScopedJson(CARDIO_LOG_KEY, { items: [] });
  return Array.isArray(payload?.items) ? payload.items : [];
}

export async function saveCardioLog(items) {
  await saveScopedJson(CARDIO_LOG_KEY, {
    updatedAt: new Date().toISOString(),
    items: Array.isArray(items) ? items : [],
  });
}

export async function loadCardioPrefs() {
  const payload = await loadScopedJson(CARDIO_PREFS_KEY, {
    prefs: DEFAULT_PREFS,
    intervals: DEFAULT_INTERVALS,
    dashboardGoals: DEFAULT_DASHBOARD_GOALS,
  });
  return {
    prefs: normalisePrefs(payload?.prefs),
    intervals: normaliseIntervals(payload?.intervals),
    dashboardGoals: normaliseDashboardGoals(payload?.dashboardGoals),
  };
}

export async function saveCardioPrefs(prefs, intervals, dashboardGoals) {
  const payload = {
    updatedAt: new Date().toISOString(),
    prefs: normalisePrefs(prefs),
    intervals: normaliseIntervals(intervals),
    dashboardGoals: normaliseDashboardGoals(dashboardGoals),
  };
  await saveScopedJson(CARDIO_PREFS_KEY, payload);
  return payload;
}

export async function loadActiveSession() {
  return loadScopedJson(ACTIVE_SESSION_KEY, null);
}

export async function saveActiveSession(data) {
  await saveScopedJson(ACTIVE_SESSION_KEY, data);
}

export async function clearActiveSession() {
  try {
    const key = await getScopedStorageKey(ACTIVE_SESSION_KEY);
    await AsyncStorage.removeItem(key);
  } catch {
    // ignore
  }
}
