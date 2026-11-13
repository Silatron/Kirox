import { queueCoachBrainRefresh } from "./coachBrainRefreshQueue";
import { actionForEvent } from "./todayActionEngine";
import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

const KEY = "kirox_today_action_status_v1";
/** Drop completion rows older than this so the map stays bounded. */
const RETAIN_DAYS = 14;

export const EMPTY_TODAY_ACTION_STATUS = Object.freeze({
  completed: false,
  completedAt: "",
  source: "",
});

/** Serialize read-modify-write so concurrent mark/clear don't clobber each other. */
let writeChain = Promise.resolve();

function normaliseMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw;
}

function statusKey(dateKey, action) {
  const dk = String(dateKey || "").trim();
  const act = String(action || "").trim();
  if (!dk || !act) return "";
  return `${dk}::${act}`;
}

function parseDateKey(dateKey) {
  const m = String(dateKey || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(d.getTime()) ? d : null;
}

function pruneOldEntries(map, retainDays = RETAIN_DAYS) {
  const next = normaliseMap(map);
  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - retainDays);

  for (const key of Object.keys(next)) {
    const datePart = key.split("::")[0];
    const d = parseDateKey(datePart);
    if (!d || d < cutoff) delete next[key];
  }
  return next;
}

export async function loadTodayActionStatusMap() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    if (!raw) return {};
    return pruneOldEntries(normaliseMap(JSON.parse(raw)));
  } catch {
    return {};
  }
}

export async function saveTodayActionStatusMap(map = {}) {
  const next = pruneOldEntries(normaliseMap(map));
  try {
    await writeScopedRaw(KEY, JSON.stringify(next));
  } catch {
    // Keep callers usable offline / on storage failure.
  }
  return next;
}

function withWriteLock(fn) {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function getTodayActionStatus(dateKey, action) {
  const key = statusKey(dateKey, action);
  if (!key) return { ...EMPTY_TODAY_ACTION_STATUS };

  const map = await loadTodayActionStatusMap();
  const entry = map[key];
  if (!entry) return { ...EMPTY_TODAY_ACTION_STATUS };
  return {
    completed: !!entry.completed,
    completedAt: String(entry.completedAt || ""),
    source: String(entry.source || ""),
  };
}

export async function markTodayActionCompleted(dateKey, action, { source = "manual" } = {}) {
  return withWriteLock(async () => {
    const key = statusKey(dateKey, action);
    if (!key) return { ...EMPTY_TODAY_ACTION_STATUS };

    const map = await loadTodayActionStatusMap();
    const existing = map[key];
    // Don't overwrite an earlier completion with a noisier auto source
    if (existing?.completed && source !== "manual") {
      return {
        completed: true,
        completedAt: String(existing.completedAt || ""),
        source: String(existing.source || "auto"),
      };
    }

    map[key] = {
      completed: true,
      completedAt: existing?.completedAt || new Date().toISOString(),
      source: String(source || "manual"),
    };
    await saveTodayActionStatusMap(map);
    queueCoachBrainRefresh(900, source === "manual" ? "today_action_completed" : "today_action_auto_completed");
    return map[key];
  });
}

export async function clearTodayActionCompleted(dateKey, action) {
  return withWriteLock(async () => {
    const key = statusKey(dateKey, action);
    if (!key) return { ...EMPTY_TODAY_ACTION_STATUS };

    const map = await loadTodayActionStatusMap();
    delete map[key];
    await saveTodayActionStatusMap(map);
    queueCoachBrainRefresh(900, "today_action_cleared");
    return { ...EMPTY_TODAY_ACTION_STATUS };
  });
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Auto-complete a matching today-action when real user activity happens
 * (workout finished, meal logged, water logged). Manual Mark Done still works.
 */
export async function tryAutoCompleteTodayAction(eventType, dateKey = "") {
  const action = actionForEvent(eventType);
  if (!action) return null;
  const dk = String(dateKey || "").trim() || localDateKey();
  return markTodayActionCompleted(dk, action, { source: `auto:${eventType}` });
}
