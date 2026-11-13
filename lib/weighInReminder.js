// lib/weighInReminder.js
// Daily morning weigh-in reminder. The calorie coach needs a few weigh-ins a
// week to work out real maintenance, so this keeps the data coming in.

import { cancel, requestPermissions, scheduleDaily } from "./notificationService";
import { loadScopedState, saveScopedState } from "./storeUtils";

const KEY = "kirox_weighin_reminder_v1";
const DEFAULT_TIME = { hour: 7, minute: 0 };

export async function getWeighInReminder() {
  const state = await loadScopedState(KEY, null).catch(() => null);
  return state && typeof state === "object" ? state : { enabled: false, notifId: null, ...DEFAULT_TIME };
}

export async function setWeighInReminder(enabled, time = DEFAULT_TIME) {
  const current = await getWeighInReminder();
  if (current.notifId) await cancel(current.notifId);
  if (!enabled) {
    const next = { ...current, enabled: false, notifId: null };
    await saveScopedState(KEY, next);
    return { ok: true, state: next };
  }
  const granted = await requestPermissions();
  if (!granted) return { ok: false, reason: "permission" };
  const hour = Number.isFinite(time?.hour) ? time.hour : DEFAULT_TIME.hour;
  const minute = Number.isFinite(time?.minute) ? time.minute : DEFAULT_TIME.minute;
  const notifId = await scheduleDaily({
    title: "⚖️ Morning weigh-in",
    body: "After the toilet, before food or water. Kirox uses it to keep your calories right.",
    hour,
    minute,
    data: { route: "/health" },
  });
  if (!notifId) return { ok: false, reason: "schedule_failed" };
  const next = { enabled: true, notifId, hour, minute };
  await saveScopedState(KEY, next);
  return { ok: true, state: next };
}

/** Weigh-ins in the last `days` days (local dates). */
export function countRecentWeighIns(weightLog = [], days = 14, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - days);
  return (Array.isArray(weightLog) ? weightLog : []).filter((w) => {
    const d = w?.date ? new Date(`${w.date}T12:00:00`) : null;
    return d && d >= cutoff && Number(w?.kg) > 0;
  }).length;
}

export default { getWeighInReminder, setWeighInReminder, countRecentWeighIns };
