import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

// ─── Bootstrap ───────────────────────────────────────────────────────────────

export function setupNotifications() {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });

    if (Platform.OS === 'android') {
      Notifications.setNotificationChannelAsync('kirox_reminders', {
        name: 'Kirox Reminders',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'default',
      });
      Notifications.setNotificationChannelAsync('alarm', {
        name: 'Alarms & Timers',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 350, 150, 350, 150, 700],
        enableVibrate: true,
      });
    }
  } catch (e) {
    console.warn('[notificationService] setup failed:', e?.message || e);
  }
}

export const setupNotificationHandler = setupNotifications;

// ─── Permissions ─────────────────────────────────────────────────────────────

export async function requestPermissions() {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return true;
    const { status: next } = await Notifications.requestPermissionsAsync();
    return next === 'granted';
  } catch (e) {
    console.warn('[notificationService] requestPermissions:', e?.message || e);
    return false;
  }
}

export async function getPermissionStatus() {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status;
  } catch {
    return 'unavailable';
  }
}

export const requestNotificationPermissions = requestPermissions;
export const requestNotificationPermission = requestPermissions;

// ─── Cancel ───────────────────────────────────────────────────────────────────

export async function cancel(id) {
  if (!id) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {}
}

export async function cancelAll() {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {}
}

export const cancelReminder = cancel;
export const cancelNotification = cancel;
export const cancelAllNotifications = cancelAll;

// ─── Scheduling ───────────────────────────────────────────────────────────────

export async function scheduleOneOff({ title, body, date, data = {}, alarm = false }) {
  if (!date || date <= new Date()) return null;
  try {
    return await Notifications.scheduleNotificationAsync({
      content: {
        title, body, data, sound: true,
        ...(Platform.OS === 'android' ? { channelId: alarm ? 'alarm' : 'kirox_reminders' } : {}),
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
    });
  } catch (e) {
    console.warn('[notificationService] scheduleOneOff:', e?.message || e);
    return null;
  }
}

export async function scheduleImmediate({ title, body, data = {} }) {
  try {
    return await Notifications.scheduleNotificationAsync({
      content: {
        title, body, data, sound: true,
        ...(Platform.OS === 'android' ? { channelId: 'alarm' } : {}),
      },
      trigger: null,
    });
  } catch (e) {
    console.warn('[notificationService] scheduleImmediate:', e?.message || e);
    return null;
  }
}

export async function scheduleDaily({ title, body, hour, minute, data = {} }) {
  try {
    return await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: true, data },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
      },
    });
  } catch (e) {
    console.warn('[notificationService] scheduleDaily:', e?.message || e);
    return null;
  }
}

export const scheduleDailyReminder = scheduleDaily;

export async function scheduleWeekly({ title, body, weekday, hour, minute, data = {} }) {
  try {
    return await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: true, data },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday,
        hour,
        minute,
      },
    });
  } catch (e) {
    console.warn('[notificationService] scheduleWeekly:', e?.message || e);
    return null;
  }
}

export const scheduleNotification = scheduleOneOff;

// ─── Higher-level helpers ─────────────────────────────────────────────────────

export async function scheduleTaskReminder(task, minutesBefore = 30) {
  const granted = await requestPermissions();
  if (!granted) return null;

  const { dateKey, title, time } = task || {};
  if (!dateKey || !title) return null;

  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return null;

  let notifyDate;
  const timeMatch = String(time || '').match(/^(\d{1,2}):(\d{2})$/);
  if (timeMatch) {
    const [, h, min] = timeMatch.map(Number);
    notifyDate = new Date(y, m - 1, d, h, min - minutesBefore);
  } else {
    notifyDate = new Date(y, m - 1, d, 8, 0, 0);
  }

  return scheduleOneOff({
    title: 'Kirox reminder',
    body: title,
    date: notifyDate,
    data: { type: 'task', taskId: task.id, dateKey },
  });
}

export async function scheduleWorkoutReminder(session) {
  const granted = await requestPermissions();
  if (!granted) return null;
  if (!session?.label) return null;

  const now = new Date();
  let notifyDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 30, 0);
  const timeMatch = String(session?.time || '').match(/^(\d{1,2}):(\d{2})$/);
  if (timeMatch) {
    const [, h, min] = timeMatch.map(Number);
    notifyDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h - 1, min);
  }

  return scheduleOneOff({
    title: 'Time to train 💪',
    body: session.label,
    date: notifyDate,
    data: { type: 'workout', sessionLabel: session.label },
  });
}

export async function syncPlannerNotifications(tasks) {
  const granted = await requestPermissions();
  if (!granted) return;
  await cancelAll();

  const today = new Date();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + 14);

  const upcoming = (Array.isArray(tasks) ? tasks : []).filter((t) => {
    if (!t?.dateKey || !t?.title) return false;
    const [y, m, d] = t.dateKey.split('-').map(Number);
    const taskDate = new Date(y, m - 1, d);
    return taskDate >= today && taskDate <= cutoff;
  });

  await Promise.allSettled(upcoming.map((t) => scheduleTaskReminder(t)));
}

// ─── Constants ────────────────────────────────────────────────────────────────

export const TIMING_HOURS = {
  'Morning':        { hour: 8,  minute: 0  },
  'With breakfast': { hour: 7,  minute: 30 },
  'Pre-workout':    { hour: 17, minute: 0  },
  'Post-workout':   { hour: 18, minute: 30 },
  'With lunch':     { hour: 12, minute: 30 },
  'With dinner':    { hour: 18, minute: 30 },
  'Evening':        { hour: 19, minute: 0  },
  'Before bed':     { hour: 22, minute: 0  },
};
