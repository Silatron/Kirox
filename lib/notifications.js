import AsyncStorage from "@react-native-async-storage/async-storage";

const NOTIFICATION_CACHE_KEY = "KIROX_NOTIFICATION_SYNC_V1";

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeTask(task = {}) {
  return {
    id: cleanText(task?.id),
    title: cleanText(task?.title || task?.label, "Task"),
    dateKey: cleanText(task?.dateKey),
    time: cleanText(task?.time),
    remindMinutesBefore: n(
      task?.remindMinutesBefore,
      n(task?.notifyMinutesBefore, 0)
    ),
    notificationsEnabled:
      task?.notificationsEnabled !== undefined
        ? !!task.notificationsEnabled
        : task?.reminderEnabled !== undefined
        ? !!task.reminderEnabled
        : true,
    source: cleanText(task?.source),
    status: cleanText(task?.status),
  };
}

function canNotifyForTask(task = {}) {
  const t = normalizeTask(task);

  if (!t.id) return false;
  if (!t.notificationsEnabled) return false;
  if (!t.dateKey) return false;
  if (!t.time) return false;

  const loweredTime = t.time.toLowerCase();
  if (
    !loweredTime ||
    loweredTime === "anytime" ||
    loweredTime === "none" ||
    loweredTime === "tbc"
  ) {
    return false;
  }

  return true;
}

function buildLocalNotificationRecord(task = {}) {
  const t = normalizeTask(task);

  return {
    id: t.id,
    title: t.title,
    dateKey: t.dateKey,
    time: t.time,
    remindMinutesBefore: t.remindMinutesBefore,
    notificationsEnabled: t.notificationsEnabled,
    source: t.source,
    status: t.status,
    scheduledAt: nowIso(),
    provider: "local-fallback",
  };
}

async function saveCache(records = []) {
  try {
    await AsyncStorage.setItem(
      NOTIFICATION_CACHE_KEY,
      JSON.stringify({
        updatedAt: nowIso(),
        items: safeArray(records),
      })
    );
    return true;
  } catch (e) {
    console.log("notifications saveCache error", e?.message || e);
    return false;
  }
}

async function loadCache() {
  try {
    const raw = await AsyncStorage.getItem(NOTIFICATION_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.items)) return parsed.items;

    return [];
  } catch (e) {
    console.log("notifications loadCache error", e?.message || e);
    return [];
  }
}

export async function requestNotificationPermission() {
  // Compatibility fallback only.
  // This keeps the app running even when expo-notifications is not installed.
  return {
    ok: true,
    granted: false,
    status: "unavailable",
    provider: "local-fallback",
    message:
      "Notification package is not installed. App boot continues without native notifications.",
  };
}

export async function schedulePlannerNotification(task = {}) {
  if (!canNotifyForTask(task)) {
    return {
      ok: false,
      scheduled: false,
      reason: "task_not_eligible",
      taskId: cleanText(task?.id),
    };
  }

  const current = await loadCache();
  const record = buildLocalNotificationRecord(task);

  const next = [
    ...current.filter((x) => cleanText(x?.id) !== record.id),
    record,
  ];

  await saveCache(next);

  return {
    ok: true,
    scheduled: true,
    taskId: record.id,
    provider: "local-fallback",
    record,
  };
}

export async function cancelPlannerNotification(taskId = "") {
  const id = cleanText(taskId);
  if (!id) {
    return { ok: false, cancelled: false, reason: "missing_task_id" };
  }

  const current = await loadCache();
  const next = current.filter((x) => cleanText(x?.id) !== id);
  await saveCache(next);

  return {
    ok: true,
    cancelled: true,
    taskId: id,
    provider: "local-fallback",
  };
}

export async function cancelAllPlannerNotifications() {
  await saveCache([]);
  return {
    ok: true,
    cancelled: true,
    provider: "local-fallback",
  };
}

export async function getScheduledPlannerNotifications() {
  const items = await loadCache();
  return safeArray(items);
}

export async function syncPlannerNotifications(tasks = []) {
  const eligible = safeArray(tasks)
    .map(normalizeTask)
    .filter(canNotifyForTask)
    .map(buildLocalNotificationRecord);

  await saveCache(eligible);

  return {
    ok: true,
    provider: "local-fallback",
    count: eligible.length,
    items: eligible,
    message:
      "Native notifications are not installed, so reminders are cached locally only.",
  };
}

export async function debugNotificationState() {
  const items = await loadCache();
  return {
    ok: true,
    provider: "local-fallback",
    count: items.length,
    items,
  };
}