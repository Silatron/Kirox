// lib/notifications.js
// Local push notifications for Kirox using expo-notifications.
// No backend required — all notifications are scheduled on-device.
//
// Install: npx expo install expo-notifications
// iOS: add "notifications" to your app.json plugins array.

import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

// Configure how notifications appear when the app is in the foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

const CHANNEL_ID = "kirox_reminders";

// ─── Permission ───────────────────────────────────────────────────────────────

export async function requestNotificationPermission() {
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: "Kirox Reminders",
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: false,
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    if (existing === "granted") return true;

    const { status } = await Notifications.requestPermissionsAsync();
    return status === "granted";
  } catch (e) {
    console.log("notifications: permission request failed", e?.message || e);
    return false;
  }
}

export async function hasNotificationPermission() {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status === "granted";
  } catch {
    return false;
  }
}

// ─── Schedule helpers ─────────────────────────────────────────────────────────

/**
 * Schedule a single notification at a specific Date.
 * Returns the notification identifier (use it to cancel later).
 */
export async function scheduleNotification({ title, body, date, data = {} }) {
  try {
    if (!date || date <= new Date()) return null;

    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data,
        ...(Platform.OS === "android" ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: { date },
    });

    return id;
  } catch (e) {
    console.log("notifications: schedule failed", e?.message || e);
    return null;
  }
}

/**
 * Cancel a previously scheduled notification by its identifier.
 */
export async function cancelNotification(id) {
  if (!id) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch (e) {
    console.log("notifications: cancel failed", id, e?.message || e);
  }
}

/**
 * Cancel all pending notifications scheduled by Kirox.
 */
export async function cancelAllNotifications() {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch (e) {
    console.log("notifications: cancelAll failed", e?.message || e);
  }
}

// ─── Planner task notifications ───────────────────────────────────────────────

/**
 * Schedule a reminder for a planner task.
 * Fires at 08:00 on the task's dateKey, or 30 min before a specific time.
 *
 * @param {object} task — planner task with { id, title, dateKey, time }
 * @param {number} minutesBefore — how many minutes before the task time (default 30)
 * @returns {string|null} notification identifier
 */
export async function scheduleTaskReminder(task, minutesBefore = 30) {
  try {
    const granted = await hasNotificationPermission();
    if (!granted) return null;

    const { dateKey, title, time } = task || {};
    if (!dateKey || !title) return null;

    // Parse the date
    const [y, m, d] = dateKey.split("-").map(Number);
    if (!y || !m || !d) return null;

    let notifyDate;

    // If a specific time like "08:00" or "14:30" is set, notify before it
    const timeMatch = String(time || "").match(/^(\d{1,2}):(\d{2})$/);
    if (timeMatch) {
      const [, h, min] = timeMatch.map(Number);
      notifyDate = new Date(y, m - 1, d, h, min - minutesBefore);
    } else {
      // Default: notify at 08:00 on the day
      notifyDate = new Date(y, m - 1, d, 8, 0, 0);
    }

    if (notifyDate <= new Date()) return null;

    return scheduleNotification({
      title: "Kirox reminder",
      body: title,
      date: notifyDate,
      data: { type: "task", taskId: task.id, dateKey },
    });
  } catch (e) {
    console.log("notifications: scheduleTaskReminder failed", e?.message || e);
    return null;
  }
}

/**
 * Schedule a workout reminder for today's session.
 * Fires 1 hour before the session time, or at 07:30 if no time is set.
 *
 * @param {object} session — workout session with { label, time, weekday }
 */
export async function scheduleWorkoutReminder(session) {
  try {
    const granted = await hasNotificationPermission();
    if (!granted) return null;

    if (!session?.label) return null;

    const now = new Date();
    let notifyDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 30, 0);

    const timeMatch = String(session?.time || "").match(/^(\d{1,2}):(\d{2})$/);
    if (timeMatch) {
      const [, h, min] = timeMatch.map(Number);
      notifyDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h - 1, min);
    }

    if (notifyDate <= now) return null;

    return scheduleNotification({
      title: "Time to train 💪",
      body: session.label,
      date: notifyDate,
      data: { type: "workout", sessionLabel: session.label },
    });
  } catch (e) {
    console.log("notifications: scheduleWorkoutReminder failed", e?.message || e);
    return null;
  }
}

/**
 * Schedule notifications for all upcoming planner tasks.
 * Call this after saving or loading planner tasks.
 * Cancels all existing notifications first to avoid duplicates.
 *
 * @param {Array} tasks — array of planner task objects
 */
export async function syncPlannerNotifications(tasks) {
  try {
    const granted = await hasNotificationPermission();
    if (!granted) return;

    await cancelAllNotifications();

    const today = new Date();
    const todayKey =
      `${today.getFullYear()}-` +
      `${String(today.getMonth() + 1).padStart(2, "0")}-` +
      `${String(today.getDate()).padStart(2, "0")}`;

    // Only schedule for tasks in the next 14 days
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() + 14);

    const upcoming = (Array.isArray(tasks) ? tasks : []).filter((t) => {
      if (!t?.dateKey || !t?.title) return false;
      const [y, m, d] = t.dateKey.split("-").map(Number);
      const taskDate = new Date(y, m - 1, d);
      return taskDate >= today && taskDate <= cutoff;
    });

    await Promise.allSettled(upcoming.map((t) => scheduleTaskReminder(t)));
  } catch (e) {
    console.log("notifications: syncPlannerNotifications failed", e?.message || e);
  }
}