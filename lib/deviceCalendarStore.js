import * as Calendar from 'expo-calendar';
import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const SYNC_KEY = 'kirox_device_cal_sync';
const IDS_KEY  = 'kirox_device_cal_ids';

export async function getDeviceSyncEnabled() {
  try { return (await migrateLegacyRaw(SYNC_KEY)) === 'true'; }
  catch { return false; }
}

export async function setDeviceSyncEnabled(on) {
  try { await writeScopedRaw(SYNC_KEY, on ? 'true' : 'false'); } catch {}
}

export async function requestCalendarPermission() {
  try {
    const { status } = await Calendar.requestCalendarPermissionsAsync();
    return status === 'granted';
  } catch { return false; }
}

export async function getDeviceCalendars() {
  try {
    const granted = await requestCalendarPermission();
    if (!granted) return [];
    return (await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)) || [];
  } catch { return []; }
}

export async function getSavedCalendarIds() {
  try {
    const v = await migrateLegacyRaw(IDS_KEY);
    return v ? JSON.parse(v) : null; // null = all calendars
  } catch { return null; }
}

export async function saveCalendarIds(ids) {
  try { await writeScopedRaw(IDS_KEY, JSON.stringify(ids)); } catch {}
}

export async function fetchDeviceEvents(startDate, endDate) {
  try {
    const granted = await requestCalendarPermission();
    if (!granted) return [];
    const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    const savedIds = await getSavedCalendarIds();
    const ids = savedIds
      ? cals.filter(c => savedIds.includes(c.id)).map(c => c.id)
      : cals.map(c => c.id);
    if (!ids.length) return [];
    return (await Calendar.getEventsAsync(ids, startDate, endDate)) || [];
  } catch { return []; }
}

export async function createDeviceEvent(title, date, notes = '') {
  try {
    const granted = await requestCalendarPermission();
    if (!granted) return null;
    const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    const writable = cals.filter(c => c.allowsModifications);
    if (!writable.length) return null;
    const start = new Date(date);
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    return await Calendar.createEventAsync(writable[0].id, { title, startDate: start, endDate: end, notes });
  } catch { return null; }
}
