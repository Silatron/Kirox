// lib/plannerReminders.js
// Keeps planner reminders honest:
//   • recurring items re-arm for their next occurrence (a phone notification only fires once)
//   • finished or deleted one-off items stop reminding
//   • moved items remind at their new time
// Call syncTodoReminders(todos) whenever the planner loads or an item changes.

import * as Notifications from "expo-notifications";
import { getNextTodoDateKey, isRecurringTodo, isTodoDoneOnDate, loadTodos, saveTodos, toDateKey } from "../components/todoStore";

const LOOKAHEAD_OCCURRENCES = 30;

function fireDateFor(todo, dateKey) {
  const [y, m, d] = String(dateKey || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  const time = String(todo?.reminderTime || todo?.schedTime || "09:00");
  const [h, min] = time.split(":").map(Number);
  const at = new Date(y, m - 1, d, Number.isFinite(h) ? h : 9, Number.isFinite(min) ? min : 0, 0);
  return new Date(at.getTime() - (Number(todo?.reminderOffset) || 0) * 60000);
}

/** The occurrence a reminder should be armed for next, or null. Pure. */
export function nextReminderTarget(todo, now = new Date()) {
  if (todo?.reminderOffset == null) return null;
  if (!isRecurringTodo(todo)) {
    if (!todo?.dateKey || isTodoDoneOnDate(todo, todo.dateKey)) return null;
    const fireAt = fireDateFor(todo, todo.dateKey);
    return fireAt && fireAt > now ? { dateKey: todo.dateKey, fireAt } : null;
  }
  let from = toDateKey(now);
  for (let i = 0; i < LOOKAHEAD_OCCURRENCES; i += 1) {
    const key = getNextTodoDateKey(todo, from);
    if (!key || key < from) return null;
    const fireAt = fireDateFor(todo, key);
    if (fireAt && fireAt > now && !isTodoDoneOnDate(todo, key)) return { dateKey: key, fireAt };
    const [y, m, d] = key.split("-").map(Number);
    from = toDateKey(new Date(y, m - 1, d + 1));
  }
  return null;
}

async function cancelQuietly(id) {
  if (!id) return;
  try { await Notifications.cancelScheduledNotificationAsync(id); } catch {}
}

async function schedule(todo, target) {
  try {
    return await Notifications.scheduleNotificationAsync({
      content: { title: "⏰ Reminder", body: todo.title, sound: true, data: { todoId: todo.id, dateKey: target.dateKey } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: target.fireAt },
    });
  } catch {
    return null;
  }
}

/**
 * Bring scheduled notifications in line with the todo list. Saves any changes.
 * Returns the number of todos whose reminder changed.
 */
export async function syncTodoReminders(todos = null, now = new Date()) {
  const list = Array.isArray(todos) ? todos : await loadTodos();
  const patches = {};
  for (const todo of list) {
    const legacy = todo.reminderOffset == null;
    if (legacy) {
      // Older items have a notification but no offset: just silence finished one-offs
      if (todo.notifId && !isRecurringTodo(todo) && isTodoDoneOnDate(todo, todo.dateKey)) {
        await cancelQuietly(todo.notifId);
        patches[todo.id] = { notifId: null, notifForKey: null };
      }
      continue;
    }
    const target = nextReminderTarget(todo, now);
    if (target && todo.notifId && todo.notifForKey === target.dateKey) continue; // already armed
    if (!target && !todo.notifId) continue;
    await cancelQuietly(todo.notifId);
    const notifId = target ? await schedule(todo, target) : null;
    patches[todo.id] = { notifId, notifForKey: notifId ? target.dateKey : null };
  }
  const ids = Object.keys(patches);
  if (!ids.length) return 0;
  // Re-read before writing so an edit made meanwhile isn't lost
  const fresh = await loadTodos();
  await saveTodos(fresh.map((t) => (patches[t.id] ? { ...t, ...patches[t.id] } : t)));
  return ids.length;
}

export default { nextReminderTarget, syncTodoReminders };
