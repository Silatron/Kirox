// components/todoStore.js
import { loadScopedState, saveScopedState } from "../lib/storeUtils";
import { ANYONE_ID } from "./householdStore";

export const TODO_KEY = "KIROX_TODO_V3";
const TODO_STATE_VERSION = 4;
const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const makeTodoId = () =>
  `todo_${Math.random().toString(16).slice(2)}_${Date.now()}`;

function nowIso() {
  return new Date().toISOString();
}

function wrapTodoState(items, updatedAt = nowIso()) {
  return {
    version: TODO_STATE_VERSION,
    updatedAt,
    items,
  };
}

function unwrapTodoState(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.items)) return raw.items;
  if (Array.isArray(raw?.data)) return raw.data;
  return [];
}

export function toDateKey(d) {
  try {
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return null;
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  } catch {
    return null;
  }
}

function fromDateKey(dateKey) {
  if (!dateKey) return null;
  const [y, m, d] = String(dateKey)
    .split("-")
    .map((v) => parseInt(v, 10));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function startOfWeek(dateLike) {
  const dt = dateLike instanceof Date ? new Date(dateLike) : fromDateKey(dateLike);
  if (!dt || Number.isNaN(dt.getTime())) return null;

  const out = new Date(dt);
  out.setHours(0, 0, 0, 0);

  const day = (out.getDay() + 6) % 7;
  out.setDate(out.getDate() - day);

  return out;
}

function daysBetween(aKey, bKey) {
  const a = fromDateKey(aKey);
  const b = fromDateKey(bKey);
  if (!a || !b) return NaN;
  const ms = b.getTime() - a.getTime();
  return Math.floor(ms / 86400000);
}

function weeksBetweenFromWeekStart(aKey, bKey) {
  const a = startOfWeek(aKey);
  const b = startOfWeek(bKey);
  if (!a || !b) return NaN;
  return Math.floor((b.getTime() - a.getTime()) / (7 * 86400000));
}

function monthDiff(aKey, bKey) {
  const a = fromDateKey(aKey);
  const b = fromDateKey(bKey);
  if (!a || !b) return NaN;
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

function compareDateKeys(a, b) {
  const aa = String(a || "");
  const bb = String(b || "");
  if (!aa && !bb) return 0;
  if (!aa) return 1;
  if (!bb) return -1;
  return aa.localeCompare(bb);
}

function normalizeWeekdays(input, fallbackDateKey = "") {
  const raw = Array.isArray(input)
    ? input
    : Array.isArray(input?.days)
    ? input.days
    : Array.isArray(input?.weekdays)
    ? input.weekdays
    : [];

  const cleaned = [
    ...new Set(raw.map((v) => parseInt(v, 10)).filter((n) => n >= 0 && n <= 6)),
  ].sort((a, b) => a - b);

  if (cleaned.length) return cleaned;

  const fallbackDate = fromDateKey(fallbackDateKey);
  return fallbackDate ? [fallbackDate.getDay()] : [];
}

function normalizeRecurrence(input, fallbackDateKey = "") {
  const raw = input && typeof input === "object" ? input : {};
  const typeRaw = String(raw.type || raw.pattern || raw.mode || "none").toLowerCase();
  const type = ["daily", "weekly", "monthly"].includes(typeRaw) ? typeRaw : "none";
  const interval = Math.max(1, parseInt(raw.interval, 10) || 1);
  const weekdays = type === "weekly" ? normalizeWeekdays(raw, fallbackDateKey) : [];
  return { type, interval, weekdays };
}

function normalizeCompletedDates(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  Object.entries(raw).forEach(([key, value]) => {
    const cleanKey = String(key || "").trim();
    if (!cleanKey) return;
    out[cleanKey] = typeof value === "string" && value ? value : nowIso();
  });
  return out;
}

function normalizeDateWindow(startKey, endKey) {
  const start = startKey ? String(startKey) : null;
  const end = endKey ? String(endKey) : null;
  if (!start || !end) return { startKey: start, endKey: end };
  return compareDateKeys(start, end) <= 0
    ? { startKey: start, endKey: end }
    : { startKey: end, endKey: start };
}

export function normalizeTodo(raw) {
  const createdAt = raw?.createdAt || nowIso();
  const rawDateKey = raw?.dateKey ? String(raw.dateKey) : null;
  const rawEndDateKey = raw?.endDateKey ? String(raw.endDateKey) : null;
  const { startKey, endKey } = normalizeDateWindow(rawDateKey, rawEndDateKey);
  const recurrence = normalizeRecurrence(
    raw?.recurrence,
    startKey || toDateKey(createdAt) || ""
  );

  const rawSubtasks = Array.isArray(raw?.subtasks) ? raw.subtasks : [];
  return {
    id: raw?.id || makeTodoId(),
    title: String(raw?.title || "").trim(),
    notes: String(raw?.notes || "").trim(),
    dateKey: startKey,
    endDateKey: endKey,
    createdAt,
    updatedAt: raw?.updatedAt || createdAt,
    doneAt: raw?.doneAt || null,
    assigneeId: raw?.assigneeId ? String(raw.assigneeId) : ANYONE_ID,
    itemType: ['task','todo','alarm'].includes(String(raw?.itemType||'')) ? String(raw.itemType) : (raw?.reminderTime ? 'alarm' : raw?.recurrence?.type && raw?.recurrence?.type !== 'none' ? 'todo' : 'task'),
    reminderTime: raw?.reminderTime ? String(raw.reminderTime) : null,
    schedTime: raw?.schedTime ? String(raw.schedTime) : null,
    notifId: raw?.notifId ? String(raw.notifId) : null,
    // Minutes before the item to remind (null = no reminder) and which occurrence
    // the scheduled notification is for — lets recurring items re-arm each time
    reminderOffset: Number.isFinite(Number(raw?.reminderOffset)) && raw?.reminderOffset !== null && raw?.reminderOffset !== "" ? Number(raw.reminderOffset) : null,
    notifForKey: raw?.notifForKey ? String(raw.notifForKey) : null,
    source: raw?.source ? String(raw.source) : null,
    goalId: raw?.goalId ? String(raw.goalId) : null,
    recurrence,
    completedDates: normalizeCompletedDates(raw?.completedDates),
    priority: ["low", "medium", "high"].includes(String(raw?.priority || "").toLowerCase())
      ? String(raw.priority).toLowerCase()
      : "medium",
    subtasks: rawSubtasks.map(st => ({
      id: st?.id || makeTodoId(),
      title: String(st?.title || "").trim(),
      done: !!st?.done,
    })).filter(st => st.title),
  };
}

export async function loadTodos() {
  try {
    const parsed = await loadScopedState(TODO_KEY, wrapTodoState([], ""));
    return unwrapTodoState(parsed)
      .map(normalizeTodo)
      .filter((todo) => todo.title);
  } catch (e) {
    console.log("todoStore load failed", e?.message || e);
    return [];
  }
}

export async function saveTodos(list) {
  const next = (Array.isArray(list) ? list : [])
    .map(normalizeTodo)
    .filter((todo) => todo.title)
    .map((todo) => ({ ...todo, updatedAt: nowIso() }));

  await saveScopedState(TODO_KEY, wrapTodoState(next));
  return next;
}

export function addSubtask(todos, todoId, title) {
  const clean = String(title || "").trim();
  if (!clean) return todos;
  return todos.map(t => t.id !== todoId ? t : {
    ...t,
    subtasks: [...(t.subtasks || []), { id: makeTodoId(), title: clean, done: false }],
    updatedAt: nowIso(),
  });
}

export function toggleSubtask(todos, todoId, subtaskId) {
  return todos.map(t => t.id !== todoId ? t : {
    ...t,
    subtasks: (t.subtasks || []).map(st => st.id === subtaskId ? { ...st, done: !st.done } : st),
    updatedAt: nowIso(),
  });
}

export function removeSubtask(todos, todoId, subtaskId) {
  return todos.map(t => t.id !== todoId ? t : {
    ...t,
    subtasks: (t.subtasks || []).filter(st => st.id !== subtaskId),
    updatedAt: nowIso(),
  });
}

export function isRecurringTodo(todo) {
  return normalizeRecurrence(todo?.recurrence, todo?.dateKey).type !== "none";
}

export function getTodoStartDateKey(todo) {
  return todo?.dateKey || toDateKey(todo?.createdAt) || toDateKey(new Date());
}

export function isTodoDueOnDate(todoLike, dateKey) {
  const todo = normalizeTodo(todoLike);
  const target = String(dateKey || "");
  if (!target) return false;

  const recurrence = normalizeRecurrence(
    todo.recurrence,
    todo.dateKey || getTodoStartDateKey(todo)
  );
  const startKey = getTodoStartDateKey(todo);
  if (!startKey) return false;

  if (todo.endDateKey && compareDateKeys(target, todo.endDateKey) > 0) return false;

  if (recurrence.type === "none") {
    if (!todo.dateKey) return false;
    if (!todo.endDateKey) return todo.dateKey === target;
    return compareDateKeys(todo.dateKey, target) <= 0 && compareDateKeys(target, todo.endDateKey) <= 0;
  }

  const dayGap = daysBetween(startKey, target);
  if (!Number.isFinite(dayGap) || dayGap < 0) return false;

  if (recurrence.type === "daily") {
    return dayGap % recurrence.interval === 0;
  }

  if (recurrence.type === "weekly") {
    const targetDate = fromDateKey(target);
    if (!targetDate) return false;
    const weekdays = recurrence.weekdays?.length
      ? recurrence.weekdays
      : normalizeWeekdays([], startKey);
    if (!weekdays.includes(targetDate.getDay())) return false;

    const weekGap = weeksBetweenFromWeekStart(startKey, target);
    return Number.isFinite(weekGap) && weekGap >= 0 && weekGap % recurrence.interval === 0;
  }

  if (recurrence.type === "monthly") {
    const start = fromDateKey(startKey);
    const targetDate = fromDateKey(target);
    const md = monthDiff(startKey, target);
    if (!start || !targetDate || !Number.isFinite(md) || md < 0) return false;
    return start.getDate() === targetDate.getDate() && md % recurrence.interval === 0;
  }

  return false;
}

export function isTodoDoneOnDate(todoLike, dateKey) {
  const todo = normalizeTodo(todoLike);
  if (isRecurringTodo(todo)) {
    return !!todo.completedDates?.[String(dateKey || "")];
  }
  return !!todo.doneAt;
}

export function describeTodoRecurrence(todoLike) {
  const todo = normalizeTodo(todoLike);
  const recurrence = normalizeRecurrence(
    todo.recurrence,
    todo.dateKey || getTodoStartDateKey(todo)
  );

  if (recurrence.type === "none") {
    if (todo.dateKey && todo.endDateKey) return `From ${todo.dateKey} to ${todo.endDateKey}`;
    return "One-off";
  }

  if (recurrence.type === "daily") {
    return recurrence.interval === 1 ? "Every day" : `Every ${recurrence.interval} days`;
  }

  if (recurrence.type === "weekly") {
    const weekdays = (
      recurrence.weekdays?.length
        ? recurrence.weekdays
        : normalizeWeekdays([], getTodoStartDateKey(todo))
    )
      .map((n) => WEEKDAY_LABELS[n])
      .join(", ");

    const base = recurrence.interval === 1 ? "Every week" : `Every ${recurrence.interval} weeks`;
    return weekdays ? `${base} on ${weekdays}` : base;
  }

  if (recurrence.type === "monthly") {
    return recurrence.interval === 1 ? "Every month" : `Every ${recurrence.interval} months`;
  }

  return "Recurring";
}

export function getNextTodoDateKey(todoLike, fromKey = toDateKey(new Date())) {
  const todo = normalizeTodo(todoLike);
  if (!isRecurringTodo(todo)) return todo.dateKey || null;

  const startKey = getTodoStartDateKey(todo);
  const start = fromDateKey(startKey);
  const from = fromDateKey(fromKey || startKey);
  if (!start || !from) return startKey;

  const anchor = from < start ? start : from;

  for (let i = 0; i < 730; i++) {
    const candidate = new Date(
      anchor.getFullYear(),
      anchor.getMonth(),
      anchor.getDate() + i
    );
    const candidateKey = toDateKey(candidate);
    if (isTodoDueOnDate(todo, candidateKey)) return candidateKey;
  }

  return startKey;
}

export function getTodosForDate(list, dateKey, { includeDone = true } = {}) {
  return (Array.isArray(list) ? list : [])
    .map(normalizeTodo)
    .filter((todo) => isTodoDueOnDate(todo, dateKey))
    .filter((todo) => includeDone || !isTodoDoneOnDate(todo, dateKey))
    .sort((a, b) => {
      const aDone = isTodoDoneOnDate(a, dateKey);
      const bDone = isTodoDoneOnDate(b, dateKey);
      if (aDone !== bDone) return aDone ? 1 : -1;

      const aTime = String(a.reminderTime || "").trim();
      const bTime = String(b.reminderTime || "").trim();
      const aTimed = !!aTime;
      const bTimed = !!bTime;
      if (aTimed !== bTimed) return aTimed ? -1 : 1;
      if (aTimed && bTimed && aTime !== bTime) return aTime.localeCompare(bTime);

      const p = { high: 0, medium: 1, low: 2 };
      if ((p[a.priority] ?? 1) !== (p[b.priority] ?? 1)) {
        return (p[a.priority] ?? 1) - (p[b.priority] ?? 1);
      }

      return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
    });
}

export function countOpenTodosForDate(list, dateKey) {
  return getTodosForDate(list, dateKey, { includeDone: false }).length;
}

export function countOpenTodoSeries(list) {
  return (Array.isArray(list) ? list : [])
    .map(normalizeTodo)
    .filter((todo) => (isRecurringTodo(todo) ? true : !todo.doneAt))
    .length;
}

export async function addTodo({
  id = null,
  title,
  notes = "",
  dateKey = null,
  endDateKey = null,
  assigneeId = ANYONE_ID,
  itemType = "task",
  reminderTime = null,
  schedTime = null,
  time = null,
  notifId = null,
  reminderOffset = null,
  notifForKey = null,
  source = null,
  goalId = null,
  recurrence = { type: "none", interval: 1, weekdays: [] },
  priority = "medium",
}) {
  const list = await loadTodos();
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return list;

  const window = normalizeDateWindow(dateKey, endDateKey);
  const nextRecurrence = normalizeRecurrence(
    recurrence,
    window.startKey || toDateKey(new Date())
  );

  const item = normalizeTodo({
    id: id || makeTodoId(),
    title: cleanTitle,
    notes,
    dateKey: window.startKey,
    endDateKey: window.endKey,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    doneAt: null,
    assigneeId: String(assigneeId || ANYONE_ID),
    itemType: String(itemType || 'task'),
    reminderTime: reminderTime ? String(reminderTime) : null,
    schedTime: schedTime ? String(schedTime) : time && /^\d{1,2}:\d{2}$/.test(String(time)) ? String(time) : null,
    notifId: notifId ? String(notifId) : null,
    reminderOffset,
    notifForKey,
    source,
    goalId,
    recurrence: nextRecurrence,
    completedDates: {},
    priority,
  });

  const next = [item, ...list.map(normalizeTodo)];
  return saveTodos(next);
}

export async function updateTodo(id, patch = {}) {
  const list = await loadTodos();

  const next = list.map((item) => {
    if (item.id !== id) return item;

    const window = normalizeDateWindow(
      patch?.dateKey !== undefined ? patch.dateKey : item.dateKey,
      patch?.endDateKey !== undefined ? patch.endDateKey : item.endDateKey
    );

    const merged = {
      ...item,
      ...patch,
      dateKey: window.startKey,
      endDateKey: window.endKey,
      updatedAt: nowIso(),
      recurrence: patch?.recurrence
        ? normalizeRecurrence(
            patch.recurrence,
            window.startKey || getTodoStartDateKey(item)
          )
        : item.recurrence,
      completedDates:
        patch?.completedDates && typeof patch.completedDates === "object"
          ? normalizeCompletedDates(patch.completedDates)
          : item.completedDates,
      assigneeId:
        patch?.assigneeId !== undefined
          ? String(patch.assigneeId || ANYONE_ID)
          : String(item.assigneeId || ANYONE_ID),
      reminderTime:
        patch?.reminderTime !== undefined
          ? (patch.reminderTime ? String(patch.reminderTime) : null)
          : item.reminderTime,
      notifId:
        patch?.notifId !== undefined
          ? (patch.notifId ? String(patch.notifId) : null)
          : item.notifId,
      priority:
        patch?.priority !== undefined
          ? (["low", "medium", "high"].includes(String(patch.priority).toLowerCase())
              ? String(patch.priority).toLowerCase()
              : "medium")
          : item.priority,
    };

    return normalizeTodo(merged);
  });

  return saveTodos(next);
}

export async function deleteTodo(id) {
  const list = await loadTodos();
  const next = list.filter((x) => x.id !== id).map(normalizeTodo);
  return saveTodos(next);
}

export async function toggleTodoDone(id, occurrenceDateKey = null) {
  const list = await loadTodos();
  let markedComplete = false;
  let occurrenceKey = String(occurrenceDateKey || toDateKey(new Date()) || "");

  const next = list.map((item) => {
    if (item.id !== id) return item;

    if (isRecurringTodo(item)) {
      const key = occurrenceKey;
      const completedDates = { ...(item.completedDates || {}) };

      if (completedDates[key]) {
        delete completedDates[key];
      } else if (key) {
        completedDates[key] = nowIso();
        markedComplete = true;
      }

      return normalizeTodo({ ...item, updatedAt: nowIso(), completedDates });
    }

    const wasDone = !!item.doneAt;
    const willBeDone = !wasDone;
    if (willBeDone) markedComplete = true;
    return normalizeTodo({
      ...item,
      updatedAt: nowIso(),
      doneAt: wasDone ? null : nowIso(),
    });
  });

  const saved = await saveTodos(next);
  if (markedComplete) {
    import("../lib/todayActionStore")
      .then((mod) => mod.tryAutoCompleteTodayAction("todo_completed", occurrenceKey))
      .catch(() => {});
  }
  return saved;
}

/** One-off items that ended before `todayKey` and aren't done. Recurring misses don't count. */
export function getOverdueTodos(list, todayKey = toDateKey(new Date())) {
  return (Array.isArray(list) ? list : [])
    .map(normalizeTodo)
    .filter((todo) => !isRecurringTodo(todo) && !todo.doneAt && todo.dateKey)
    .filter((todo) => compareDateKeys(todo.endDateKey || todo.dateKey, todayKey) < 0);
}

/** Move every overdue one-off item to today. Returns { moved, list }. */
export async function rollOverdueToToday(todayKey = toDateKey(new Date())) {
  const list = await loadTodos();
  const overdueIds = new Set(getOverdueTodos(list, todayKey).map((t) => t.id));
  if (!overdueIds.size) return { moved: 0, list };
  const next = list.map((todo) =>
    overdueIds.has(todo.id)
      ? normalizeTodo({ ...todo, dateKey: todayKey, endDateKey: null, notifForKey: null, updatedAt: nowIso() })
      : todo
  );
  const saved = await saveTodos(next);
  return { moved: overdueIds.size, list: saved };
}

export async function reassignTodosFromMember(memberId, nextAssigneeId = ANYONE_ID) {
  const list = await loadTodos();
  const next = list.map((item) => {
    if (String(item.assigneeId || ANYONE_ID) !== String(memberId || "")) return item;
    return normalizeTodo({
      ...item,
      updatedAt: nowIso(),
      assigneeId: String(nextAssigneeId || ANYONE_ID),
    });
  });

  return saveTodos(next);
}

export function todosForDate(list, dateKey, { includeGeneral = true } = {}) {
  const due = getTodosForDate(list, dateKey, { includeDone: true });
  if (!includeGeneral) return due;

  const inbox = (Array.isArray(list) ? list : [])
    .map(normalizeTodo)
    .filter((todo) => !todo.dateKey && !isRecurringTodo(todo));

  return [...due, ...inbox];
}
