import {
    cancel,
    requestPermissions,
    scheduleImmediate,
    scheduleWeekly,
} from "./notificationService";
import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";
import { buildWeeklyReview } from "./weeklyReviewEngine";

const WEEKLY_REVIEW_REMINDER_KEY = "kirox_weekly_review_reminder_v1";

const DEFAULT_REMINDER = {
  enabled: false,
  weekday: 1, // Expo weekly trigger: 1 = Sunday
  hour: 17,
  minute: 30,
  notificationId: null,
  updatedAt: null,
};

function nowIso() {
  return new Date().toISOString();
}

function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normaliseReminder(raw = {}) {
  return {
    ...DEFAULT_REMINDER,
    ...(raw && typeof raw === "object" ? raw : {}),
    enabled: !!raw?.enabled,
    weekday: Math.min(7, Math.max(1, Math.round(n(raw?.weekday, DEFAULT_REMINDER.weekday)))),
    hour: Math.min(23, Math.max(0, Math.round(n(raw?.hour, DEFAULT_REMINDER.hour)))),
    minute: Math.min(59, Math.max(0, Math.round(n(raw?.minute, DEFAULT_REMINDER.minute)))),
    notificationId: raw?.notificationId || null,
    updatedAt: raw?.updatedAt || null,
  };
}

async function saveReminderState(state) {
  const next = normaliseReminder({
    ...state,
    updatedAt: nowIso(),
  });

  await writeScopedRaw(WEEKLY_REVIEW_REMINDER_KEY, JSON.stringify(next));
  return next;
}

export async function loadWeeklyReviewReminder() {
  try {
    const raw = await migrateLegacyRaw(WEEKLY_REVIEW_REMINDER_KEY);
    if (!raw) return DEFAULT_REMINDER;
    return normaliseReminder(JSON.parse(raw));
  } catch {
    return DEFAULT_REMINDER;
  }
}

function weekdayName(weekday) {
  const names = {
    1: "Sunday",
    2: "Monday",
    3: "Tuesday",
    4: "Wednesday",
    5: "Thursday",
    6: "Friday",
    7: "Saturday",
  };

  return names[weekday] || "Sunday";
}

function timeLabel(hour, minute) {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

async function buildWeeklyReviewNotificationBody() {
  try {
    const review = await buildWeeklyReview(new Date());

    if (!review) {
      return "Run your weekly review and let Kirox build next week's plan.";
    }

    const focus = review?.nextFocus?.title
      ? ` Focus: ${review.nextFocus.title}.`
      : "";

    return `Week score ${review.score}/100.${focus} Tap to review and plan next week.`;
  } catch {
    return "Run your weekly review and let Kirox build next week's plan.";
  }
}

export async function enableWeeklyReviewReminder({
  weekday = DEFAULT_REMINDER.weekday,
  hour = DEFAULT_REMINDER.hour,
  minute = DEFAULT_REMINDER.minute,
} = {}) {
  const granted = await requestPermissions();

  if (!granted) {
    return {
      ok: false,
      enabled: false,
      reason: "permission_denied",
      message: "Notification permission was not granted.",
    };
  }

  const current = await loadWeeklyReviewReminder();

  if (current.notificationId) {
    await cancel(current.notificationId);
  }

  const body = await buildWeeklyReviewNotificationBody();

  const notificationId = await scheduleWeekly({
    title: "Kirox weekly review",
    body,
    weekday,
    hour,
    minute,
    data: {
      type: "weekly_review",
      target: "WeeklyReview",
      source: "weekly_review_reminder",
    },
  });

  const next = await saveReminderState({
    enabled: !!notificationId,
    weekday,
    hour,
    minute,
    notificationId,
  });

  return {
    ok: !!notificationId,
    enabled: !!notificationId,
    state: next,
    message: notificationId
      ? `Weekly review reminder set for ${weekdayName(next.weekday)} at ${timeLabel(next.hour, next.minute)}.`
      : "Could not schedule weekly review reminder.",
  };
}

export async function disableWeeklyReviewReminder() {
  const current = await loadWeeklyReviewReminder();

  if (current.notificationId) {
    await cancel(current.notificationId);
  }

  const next = await saveReminderState({
    ...current,
    enabled: false,
    notificationId: null,
  });

  return {
    ok: true,
    enabled: false,
    state: next,
    message: "Weekly review reminder disabled.",
  };
}

export async function rescheduleWeeklyReviewReminder() {
  const current = await loadWeeklyReviewReminder();

  if (!current.enabled) {
    return {
      ok: true,
      enabled: false,
      state: current,
      message: "Weekly review reminder is disabled.",
    };
  }

  return enableWeeklyReviewReminder({
    weekday: current.weekday,
    hour: current.hour,
    minute: current.minute,
  });
}

export async function initWeeklyReviewReminder() {
  try {
    const current = await loadWeeklyReviewReminder();

    if (!current.enabled) return current;

    // Keeps the reminder healthy after app updates or notification resets.
    const result = await rescheduleWeeklyReviewReminder();
    return result.state || current;
  } catch {
    return DEFAULT_REMINDER;
  }
}

export async function sendTestWeeklyReviewReminder() {
  const granted = await requestPermissions();

  if (!granted) {
    return {
      ok: false,
      reason: "permission_denied",
      message: "Notification permission was not granted.",
    };
  }

  const body = await buildWeeklyReviewNotificationBody();

  const id = await scheduleImmediate({
    title: "Kirox weekly review",
    body,
    data: {
      type: "weekly_review",
      target: "WeeklyReview",
      source: "weekly_review_test",
    },
  });

  return {
    ok: !!id,
    notificationId: id,
    message: id ? "Test weekly review reminder sent." : "Could not send test reminder.",
  };
}

export default {
  loadWeeklyReviewReminder,
  enableWeeklyReviewReminder,
  disableWeeklyReviewReminder,
  rescheduleWeeklyReviewReminder,
  initWeeklyReviewReminder,
  sendTestWeeklyReviewReminder,
};
