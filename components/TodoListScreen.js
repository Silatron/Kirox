import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import DateTimePickerModal from "react-native-modal-datetime-picker";
import {
  ANYONE_ID,
  getAssignablePeople,
  getCurrentMember,
  memberColorFromList,
  memberNameFromList,
} from "./householdStore";
import { cancel as cancelReminderNotif, requestPermissions as requestNotifPermissions, scheduleOneOff } from "../lib/notificationService";

// Expo Go on Android can't fully schedule notifications (was referenced but never defined)
let expoNotificationsSupported = true;
try {
  const Constants = require("expo-constants").default;
  expoNotificationsSupported = !(Platform.OS === "android" && Constants?.executionEnvironment === "storeClient");
} catch {}
import {
  addTodo,
  countOpenTodoSeries,
  deleteTodo,
  describeTodoRecurrence,
  getNextTodoDateKey,
  isRecurringTodo,
  isTodoDoneOnDate,
  isTodoDueOnDate,
  loadTodos,
  toDateKey,
  toggleTodoDone,
  updateTodo,
} from "./todoStore";
import BackButton from "./BackButton";

const BG = "#070C12";
const CARD = "#0f1623";
const STROKE = "#1e293b";
const TEXT = "#f1f5f9";
const MUTED = "#64748b";
const ACCENT = "#3b82f6";
const GOOD = "#10b981";
const WARN = "#f59e0b";
const BAD = "#f87171";
const PURPLE = "#8b5cf6";

async function scheduleReminderNotification(todo, dateKey, reminderTime) {
  if (!dateKey || !reminderTime) return null;
  const [h, m] = reminderTime.split(":").map(Number);
  const [y, mo, d] = dateKey.split("-").map(Number);
  const date = new Date(y, mo - 1, d, h, m, 0);
  return scheduleOneOff({
    title: "Kirox Reminder",
    body: todo.title || "You have a task due",
    date,
  });
}

async function cancelReminderNotification(notifId) {
  await cancelReminderNotif(notifId);
}

const WEEKDAYS = [
  { id: 0, label: "Sun" },
  { id: 1, label: "Mon" },
  { id: 2, label: "Tue" },
  { id: 3, label: "Wed" },
  { id: 4, label: "Thu" },
  { id: 5, label: "Fri" },
  { id: 6, label: "Sat" },
];

const RECURRENCE_OPTIONS = [
  { key: "none", label: "One-off" },
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
];

const PRIORITY_OPTIONS = [
  { key: "high", label: "High", color: BAD },
  { key: "medium", label: "Medium", color: WARN },
  { key: "low", label: "Low", color: GOOD },
];

const keyToDate = (k) => {
  try {
    const [y, m, d] = String(k).split("-");
    return new Date(y, m - 1, d);
  } catch {
    return new Date();
  }
};

const formatNZ = (k) => {
  try {
    return keyToDate(k).toLocaleDateString(undefined, {
      weekday: "short",
      day: "2-digit",
      month: "short",
    });
  } catch {
    return String(k || "");
  }
};

const todayKey = () => toDateKey(new Date());
const tomorrowKey = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return toDateKey(d);
};
const nextWeekKey = () => {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return toDateKey(d);
};

function reminderTimeToDate(timeStr) {
  const [h, m] = (timeStr || "08:00").split(":").map(Number);
  const d = new Date();
  d.setHours(h || 8, m || 0, 0, 0);
  return d;
}

function getTodoDisplayDate(todo, focusDateKey) {
  if (focusDateKey && isTodoDueOnDate(todo, focusDateKey)) return focusDateKey;
  return getNextTodoDateKey(todo, focusDateKey || todayKey()) || todo?.dateKey || "";
}

function getScheduleLabel(todo, displayDateKey) {
  if (!todo?.dateKey && !isRecurringTodo(todo)) return "Inbox";
  const recurrenceText = describeTodoRecurrence(todo);
  if (!displayDateKey) return recurrenceText;
  if (isRecurringTodo(todo)) {
    return `${formatNZ(displayDateKey)} · ${recurrenceText}${todo?.endDateKey ? ` · until ${formatNZ(todo.endDateKey)}` : ""}`;
  }
  if (todo?.dateKey && todo?.endDateKey && todo.dateKey !== todo.endDateKey) {
    return `${formatNZ(todo.dateKey)} → ${formatNZ(todo.endDateKey)}`;
  }
  return formatNZ(displayDateKey);
}

function weekdayFromDateKey(dateKey) {
  try {
    const dt = keyToDate(dateKey || todayKey());
    return dt.getDay();
  } catch {
    return new Date().getDay();
  }
}

function buildRecurrencePreview({
  dateKey,
  recurrenceType,
  recurrenceInterval,
  recurrenceWeekdays,
}) {
  return describeTodoRecurrence({
    dateKey: dateKey || todayKey(),
    recurrence: {
      type: recurrenceType,
      interval: recurrenceInterval,
      weekdays: recurrenceWeekdays,
    },
  });
}

function groupScheduledTodos(list, focusDateKey) {
  const groups = [];
  const map = new Map();
  (Array.isArray(list) ? list : []).forEach((todo) => {
    const key = getTodoDisplayDate(todo, focusDateKey) || todo?.dateKey || "No date";
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(todo);
  });

  [...map.keys()]
    .sort((a, b) => String(a).localeCompare(String(b)))
    .forEach((key) => groups.push({ key, items: map.get(key) || [] }));

  return groups;
}

export default function TodoListScreen({ isFocused = true, focusDateKey = "" }) {
  const [todos, setTodos] = useState([]);
  const [filter, setFilter] = useState(focusDateKey ? "scheduled" : "inbox");
  const [quick, setQuick] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [endPickerOpen, setEndPickerOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [dateKey, setDateKey] = useState("");
  const [endDateKey, setEndDateKey] = useState("");
  const [recurrenceType, setRecurrenceType] = useState("none");
  const [recurrenceInterval, setRecurrenceInterval] = useState(1);
  const [recurrenceWeekdays, setRecurrenceWeekdays] = useState([]);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [reminderTime, setReminderTime] = useState("08:00");
  const [reminderPickerOpen, setReminderPickerOpen] = useState(false);
  const [priority, setPriority] = useState("medium");
  const [assignees, setAssignees] = useState([]);
  const [currentMemberId, setCurrentMemberId] = useState(ANYONE_ID);
  const [assigneeId, setAssigneeId] = useState(ANYONE_ID);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (focusDateKey) setFilter("scheduled");
  }, [focusDateKey]);

  const refreshAssignees = useCallback(async () => {
    try {
      const [people, currentMember] = await Promise.all([
        getAssignablePeople(),
        getCurrentMember(),
      ]);
      const safePeople = Array.isArray(people) && people.length
        ? people
        : [{ id: ANYONE_ID, name: "Anyone", color: MUTED }];

      setAssignees(safePeople);
      setCurrentMemberId(currentMember?.id || ANYONE_ID);
    } catch (e) {
      console.log("TODO household refresh error", e?.message || e);
      setAssignees([{ id: ANYONE_ID, name: "Anyone", color: MUTED }]);
      setCurrentMemberId(ANYONE_ID);
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await loadTodos();
      setTodos(Array.isArray(list) ? list : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isFocused) {
      refresh();
      refreshAssignees();
    }
  }, [isFocused, refresh, refreshAssignees]);

  const resetEditor = useCallback(() => {
    const baseDateKey = focusDateKey || "";
    setEditingId("");
    setTitle("");
    setNotes("");
    setDateKey(baseDateKey);
    setEndDateKey("");
    setRecurrenceType("none");
    setRecurrenceInterval(1);
    setRecurrenceWeekdays(baseDateKey ? [weekdayFromDateKey(baseDateKey)] : []);
    setAssigneeId(currentMemberId || ANYONE_ID);
    setReminderEnabled(false);
    setReminderTime("08:00");
    setPriority("medium");
  }, [focusDateKey, currentMemberId]);

  const openCreate = useCallback(() => {
    resetEditor();
    setModalOpen(true);
  }, [resetEditor]);

  const openEdit = useCallback(
    (todo) => {
      const loadedDateKey = String(todo?.dateKey || "");
      const loadedType = String(todo?.recurrence?.type || "none");
      const loadedInterval = Math.max(1, parseInt(todo?.recurrence?.interval, 10) || 1);
      const loadedWeekdays = Array.isArray(todo?.recurrence?.weekdays)
        ? todo.recurrence.weekdays
            .map((n) => parseInt(n, 10))
            .filter((n) => n >= 0 && n <= 6)
        : [];

      setEditingId(String(todo?.id || ""));
      setTitle(String(todo?.title || ""));
      setNotes(String(todo?.notes || ""));
      setDateKey(loadedDateKey);
      setEndDateKey(String(todo?.endDateKey || ""));
      setRecurrenceType(loadedType);
      setRecurrenceInterval(loadedInterval);
      setRecurrenceWeekdays(
        loadedType === "weekly"
          ? loadedWeekdays.length
            ? [...new Set(loadedWeekdays)].sort((a, b) => a - b)
            : [weekdayFromDateKey(loadedDateKey || focusDateKey || todayKey())]
          : []
      );

      setAssigneeId(String(todo?.assigneeId || currentMemberId || ANYONE_ID));
      setReminderEnabled(!!todo?.reminderTime);
      setReminderTime(todo?.reminderTime || "08:00");
      setPriority(String(todo?.priority || "medium"));
      setModalOpen(true);
    },
    [focusDateKey, currentMemberId]
  );

  const handleQuickAdd = async () => {
    if (!quick.trim()) return;
    await addTodo({
      title: quick.trim(),
      dateKey: null,
      notes: "",
      assigneeId: currentMemberId || ANYONE_ID,
      recurrence: { type: "none", interval: 1, weekdays: [] },
    });
    setQuick("");
    refresh();
  };

  const handleSave = async () => {
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return;

    const needsDate = recurrenceType !== "none";
    const finalDateKey = dateKey || (needsDate ? focusDateKey || todayKey() : null);
    const finalEndDateKey = endDateKey || null;
    const finalWeekdays =
      recurrenceType === "weekly"
        ? recurrenceWeekdays.length
          ? recurrenceWeekdays
          : [weekdayFromDateKey(finalDateKey || todayKey())]
        : [];

    const finalReminderTime = reminderEnabled && finalDateKey ? reminderTime : null;

    if (editingId) {
      const existing = todos.find((t) => t.id === editingId);
      if (existing?.notifId) await cancelReminderNotification(existing.notifId);
    }

    let notifId = null;
    if (finalReminderTime && finalDateKey) {
      const granted = await requestNotifPermissions();
      if (granted) {
        const tempTodo = { title: cleanTitle };
        notifId = await scheduleReminderNotification(tempTodo, finalDateKey, finalReminderTime);
      }
    }

    const payload = {
      title: cleanTitle,
      notes,
      dateKey: finalDateKey,
      endDateKey: finalEndDateKey,
      assigneeId: assigneeId || currentMemberId || ANYONE_ID,
      reminderTime: finalReminderTime,
      notifId,
      priority,
      recurrence: {
        type: recurrenceType,
        interval: Math.max(1, recurrenceInterval || 1),
        weekdays: finalWeekdays,
      },
    };

    if (editingId) {
      await updateTodo(editingId, payload);
    } else {
      await addTodo(payload);
    }

    setModalOpen(false);
    resetEditor();
    refresh();
  };

  const handleToggle = async (todo, displayDateKey) => {
    await toggleTodoDone(todo.id, displayDateKey || todayKey());
    refresh();
  };

  const handleDelete = async (id) => {
    const target = todos.find((t) => t.id === id);
    if (target?.notifId) await cancelReminderNotification(target.notifId);
    await deleteTodo(id);
    refresh();
  };

  const inbox = useMemo(
    () => todos.filter((todo) => !todo.doneAt && !todo.dateKey && !isRecurringTodo(todo)),
    [todos]
  );

  const scheduled = useMemo(() => {
    const list = todos.filter((todo) => {
      if (isRecurringTodo(todo)) return true;
      if (todo.doneAt) return false;
      return !!todo.dateKey;
    });

    return list.sort((a, b) => {
      const aDue = getTodoDisplayDate(a, focusDateKey);
      const bDue = getTodoDisplayDate(b, focusDateKey);
      return String(aDue || "9999-99-99").localeCompare(String(bDue || "9999-99-99"));
    });
  }, [todos, focusDateKey]);

  const done = useMemo(() => {
    const refDate = focusDateKey || todayKey();
    return todos.filter((todo) => {
      if (isRecurringTodo(todo)) return isTodoDoneOnDate(todo, refDate);
      return !!todo.doneAt;
    });
  }, [todos, focusDateKey]);

  const activeList = useMemo(() => {
    if (filter === "inbox") return inbox;
    if (filter === "done") return done;
    if (!focusDateKey) return scheduled;

    const focused = scheduled.filter((todo) => isTodoDueOnDate(todo, focusDateKey));
    const others = scheduled.filter((todo) => !isTodoDueOnDate(todo, focusDateKey));
    return [...focused, ...others];
  }, [filter, inbox, done, scheduled, focusDateKey]);

  const scheduledGroups = useMemo(
    () => groupScheduledTodos(activeList, focusDateKey),
    [activeList, focusDateKey]
  );

  const tabs = [
    { id: "inbox", label: "Inbox", count: inbox.length },
    { id: "scheduled", label: "Scheduled", count: scheduled.length },
    { id: "done", label: "Done", count: done.length },
  ];

  const recurrencePreview = buildRecurrencePreview({
    dateKey: dateKey || focusDateKey || todayKey(),
    recurrenceType,
    recurrenceInterval,
    recurrenceWeekdays,
  });

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View>
          <BackButton />
          <Text style={styles.title}>To Do</Text>
          <Text style={styles.subtitle}>
            {loading ? "Loading tasks..." : `${countOpenTodoSeries(todos)} open · recurring supported`}
          </Text>
        </View>
        <TouchableOpacity onPress={openCreate} style={styles.addBtn}>
          <Text style={styles.addBtnTxt}>+ Add</Text>
        </TouchableOpacity>
      </View>

      {focusDateKey ? (
        <View style={styles.focusBanner}>
          <Text style={styles.focusBannerText}>
            Focus day: {formatNZ(focusDateKey)}. Recurring items due that day also show here.
          </Text>
        </View>
      ) : null}

      <View style={styles.quickRow}>
        <TextInput
          style={styles.quickInput}
          placeholder="Quick add to Inbox…"
          placeholderTextColor={MUTED}
          value={quick}
          onChangeText={setQuick}
          onSubmitEditing={handleQuickAdd}
          returnKeyType="done"
        />
        {!!quick.trim() && (
          <TouchableOpacity style={styles.quickAddBtn} onPress={handleQuickAdd}>
            <Text style={styles.quickAddBtnTxt}>Add</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.tabs}>
        {tabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              onPress={() => setFilter(tab.id)}
              style={[styles.tab, active && styles.tabActive]}
            >
              <Text style={[styles.tabTxt, active && styles.tabTxtActive]}>{tab.label}</Text>
              {tab.count > 0 ? (
                <View style={[styles.badge, active && styles.badgeActive]}>
                  <Text style={[styles.badgeTxt, active && styles.badgeTxtActive]}>
                    {tab.count}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <View style={styles.loadingState}>
          <ActivityIndicator color={ACCENT} size="large" />
          <Text style={styles.loadingText}>Loading your tasks...</Text>
        </View>
      ) : null}

      {!loading && activeList.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyIcon}>
            {filter === "done" ? "✅" : filter === "scheduled" ? "📅" : "📥"}
          </Text>
          <Text style={styles.emptyTitle}>
            {filter === "done"
              ? "No completed items"
              : filter === "scheduled"
              ? "Nothing scheduled yet"
              : "Inbox is clear"}
          </Text>
          <Text style={styles.emptyHint}>
            {filter === "scheduled"
              ? "Assign a start day and optional end day, then add reminders or recurring rules."
              : filter === "done"
              ? "Completed one-offs and finished recurring occurrences show here."
              : "Quick-add creates an inbox item. Use + Add for dates, reminders, assignee, and recurring rules."}
          </Text>
        </View>
      ) : null}

      {!loading ? (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
        >
          {filter === "scheduled"
            ? scheduledGroups.map((group) => (
                <View key={group.key} style={{ marginBottom: 16 }}>
                  <Text style={styles.groupTitle}>{formatNZ(group.key)}</Text>
                  {group.items.map((todo) => {
                    const displayDateKey = getTodoDisplayDate(todo, focusDateKey);
                    const doneForDisplay = isRecurringTodo(todo)
                      ? isTodoDoneOnDate(todo, displayDateKey || focusDateKey || todayKey())
                      : !!todo.doneAt;
                    const personName = memberNameFromList(todo?.assigneeId || ANYONE_ID, assignees);
                    const personColor = memberColorFromList(todo?.assigneeId || ANYONE_ID, assignees);
                    const priorityColor = PRIORITY_OPTIONS.find((p) => p.key === todo.priority)?.color || WARN;
                    return (
                      <View key={todo.id} style={[styles.card, doneForDisplay && styles.cardDone]}>
                        <TouchableOpacity
                          onPress={() => handleToggle(todo, displayDateKey)}
                          style={[styles.check, doneForDisplay && styles.checkOn]}
                        >
                          {doneForDisplay ? <Text style={styles.checkText}>✓</Text> : null}
                        </TouchableOpacity>

                        <View style={{ flex: 1 }}>
                          <Text style={[styles.taskTitle, doneForDisplay && styles.textDone]} numberOfLines={2}>
                            {todo.title}
                          </Text>
                          {!!todo.notes ? <Text style={styles.notesText}>{todo.notes}</Text> : null}

                          <View style={styles.metaRow}>
                            <Text style={[styles.dateTag, !todo.dateKey && !isRecurringTodo(todo) && styles.inboxTag]}>
                              {getScheduleLabel(todo, displayDateKey)}{todo.reminderTime ? ` 🔔 ${todo.reminderTime}` : ""}
                            </Text>

                            <View style={[styles.priorityPill, { borderColor: `${priorityColor}66` }]}>
                              <View style={[styles.priorityDot, { backgroundColor: priorityColor }]} />
                              <Text style={styles.assigneePillText}>{todo.priority}</Text>
                            </View>

                            <View style={[styles.assigneePill, { borderColor: `${personColor}66` }]}>
                              <View style={[styles.assigneeDot, { backgroundColor: personColor }]} />
                              <Text style={styles.assigneePillText}>{personName}</Text>
                            </View>
                          </View>
                        </View>

                        <View style={styles.cardActions}>
                          <TouchableOpacity onPress={() => openEdit(todo)} style={styles.editBtn}>
                            <Text style={styles.editBtnText}>Edit</Text>
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => handleDelete(todo.id)} style={styles.deleteBtn}>
                            <Text style={styles.deleteBtnText}>✕</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ))
            : activeList.map((todo) => {
                const displayDateKey = getTodoDisplayDate(todo, focusDateKey);
                const doneForDisplay = isRecurringTodo(todo)
                  ? isTodoDoneOnDate(todo, displayDateKey || focusDateKey || todayKey())
                  : !!todo.doneAt;

                const personName = memberNameFromList(todo?.assigneeId || ANYONE_ID, assignees);
                const personColor = memberColorFromList(todo?.assigneeId || ANYONE_ID, assignees);
                const priorityColor = PRIORITY_OPTIONS.find((p) => p.key === todo.priority)?.color || WARN;

                return (
                  <View key={todo.id} style={[styles.card, doneForDisplay && styles.cardDone]}>
                    <TouchableOpacity
                      onPress={() => handleToggle(todo, displayDateKey)}
                      style={[styles.check, doneForDisplay && styles.checkOn]}
                    >
                      {doneForDisplay ? <Text style={styles.checkText}>✓</Text> : null}
                    </TouchableOpacity>

                    <View style={{ flex: 1 }}>
                      <Text style={[styles.taskTitle, doneForDisplay && styles.textDone]} numberOfLines={2}>
                        {todo.title}
                      </Text>
                      {!!todo.notes ? <Text style={styles.notesText}>{todo.notes}</Text> : null}

                      <View style={styles.metaRow}>
                        <Text style={[styles.dateTag, !todo.dateKey && !isRecurringTodo(todo) && styles.inboxTag]}>
                          {getScheduleLabel(todo, displayDateKey)}{todo.reminderTime ? ` 🔔 ${todo.reminderTime}` : ""}
                        </Text>

                        <View style={[styles.priorityPill, { borderColor: `${priorityColor}66` }]}>
                          <View style={[styles.priorityDot, { backgroundColor: priorityColor }]} />
                          <Text style={styles.assigneePillText}>{todo.priority}</Text>
                        </View>

                        <View style={[styles.assigneePill, { borderColor: `${personColor}66` }]}>
                          <View style={[styles.assigneeDot, { backgroundColor: personColor }]} />
                          <Text style={styles.assigneePillText}>{personName}</Text>
                        </View>
                      </View>
                    </View>

                    <View style={styles.cardActions}>
                      <TouchableOpacity onPress={() => openEdit(todo)} style={styles.editBtn}>
                        <Text style={styles.editBtnText}>Edit</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDelete(todo.id)} style={styles.deleteBtn}>
                        <Text style={styles.deleteBtnText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
        </ScrollView>
      ) : null}

      <Modal
        visible={modalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setModalOpen(false)}
      >
        <View style={styles.modalBg}>
          <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>{editingId ? "Edit To Do" : "New To Do"}</Text>

              <TextInput
                style={styles.input}
                placeholder="What needs to be done?"
                placeholderTextColor={MUTED}
                value={title}
                onChangeText={setTitle}
                autoFocus
              />

              <TextInput
                style={[styles.input, styles.notesInput]}
                placeholder="Optional notes"
                placeholderTextColor={MUTED}
                value={notes}
                onChangeText={setNotes}
                multiline
              />

              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>Priority</Text>
                <View style={styles.priorityRow}>
                  {PRIORITY_OPTIONS.map((option) => {
                    const active = priority === option.key;
                    return (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.priorityBtn, active && styles.priorityBtnActive]}
                        onPress={() => setPriority(option.key)}
                      >
                        <View style={[styles.priorityDot, { backgroundColor: option.color }]} />
                        <Text style={[styles.priorityBtnTxt, active && styles.priorityBtnTxtActive]}>
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>Assign to</Text>
                <View style={styles.assigneeWrap}>
                  {assignees.map((person) => {
                    const active = assigneeId === person.id;
                    return (
                      <TouchableOpacity
                        key={person.id}
                        style={[styles.assigneeBtn, active && styles.assigneeBtnActive]}
                        onPress={() => setAssigneeId(person.id)}
                      >
                        <View style={[styles.assigneeDot, { backgroundColor: person.color || MUTED }]} />
                        <Text style={[styles.assigneeBtnTxt, active && styles.assigneeBtnTxtActive]}>
                          {person.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>Start day</Text>
                <View style={styles.quickDateRow}>
                  <TouchableOpacity style={styles.quickDateBtn} onPress={() => setDateKey(todayKey())}>
                    <Text style={styles.quickDateBtnText}>Today</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.quickDateBtn} onPress={() => setDateKey(tomorrowKey())}>
                    <Text style={styles.quickDateBtnText}>Tomorrow</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.quickDateBtn} onPress={() => setDateKey(nextWeekKey())}>
                    <Text style={styles.quickDateBtnText}>Next week</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.dateToggleBtns}>
                  <TouchableOpacity
                    style={[styles.dateToggleBtn, !dateKey && styles.dateToggleBtnActive]}
                    onPress={() => {
                      setDateKey("");
                      setEndDateKey("");
                    }}
                  >
                    <Text style={[styles.dateToggleBtnTxt, !dateKey && styles.dateToggleBtnTxtActive]}>
                      Inbox
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.dateToggleBtn, !!dateKey && styles.dateToggleBtnActive]}
                    onPress={() => setPickerOpen(true)}
                  >
                    <Text style={[styles.dateToggleBtnTxt, !!dateKey && styles.dateToggleBtnTxtActive]}>
                      {dateKey ? formatNZ(dateKey) : "Pick day"}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>Optional end day</Text>
                <View style={styles.dateToggleBtns}>
                  <TouchableOpacity
                    style={[styles.dateToggleBtn, !endDateKey && styles.dateToggleBtnActive]}
                    onPress={() => setEndDateKey("")}
                  >
                    <Text style={[styles.dateToggleBtnTxt, !endDateKey && styles.dateToggleBtnTxtActive]}>
                      None
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.dateToggleBtn, !!endDateKey && styles.dateToggleBtnActive]}
                    onPress={() => setEndPickerOpen(true)}
                  >
                    <Text style={[styles.dateToggleBtnTxt, !!endDateKey && styles.dateToggleBtnTxtActive]}>
                      {endDateKey ? formatNZ(endDateKey) : "Pick end"}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.helperText}>
                  Use this for multi-day tasks, or to stop a recurring task after a certain date.
                </Text>
              </View>

              {!!dateKey && (
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionLabel}>Reminder</Text>
                  <View style={styles.reminderRow}>
                    <TouchableOpacity
                      style={[styles.recurBtn, reminderEnabled && styles.recurBtnActive]}
                      onPress={() => setReminderEnabled((v) => !v)}
                    >
                      <Text style={[styles.recurBtnTxt, reminderEnabled && styles.recurBtnTxtActive]}>
                        {reminderEnabled ? "🔔 On" : "🔕 Off"}
                      </Text>
                    </TouchableOpacity>
                    {reminderEnabled && (
                      <TouchableOpacity
                        style={[styles.recurBtn, styles.recurBtnActive]}
                        onPress={() => setReminderPickerOpen(true)}
                      >
                        <Text style={styles.recurBtnTxtActive}>{reminderTime}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  {reminderEnabled && !expoNotificationsSupported ? (
                    <Text style={styles.helperText}>
                      Notification scheduling is limited in Expo Go on Android. Use a dev build for full reminder testing.
                    </Text>
                  ) : null}
                </View>
              )}

              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>Recurring</Text>
                <View style={styles.recurRow}>
                  {RECURRENCE_OPTIONS.map((option) => {
                    const active = recurrenceType === option.key;
                    return (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.recurBtn, active && styles.recurBtnActive]}
                        onPress={() => {
                          const nextDateKey = dateKey || focusDateKey || todayKey();
                          setRecurrenceType(option.key);
                          if (option.key !== "none" && !dateKey) {
                            setDateKey(nextDateKey);
                          }
                          if (option.key === "weekly") {
                            setRecurrenceWeekdays((prev) =>
                              prev.length ? prev : [weekdayFromDateKey(nextDateKey)]
                            );
                          }
                          if (option.key !== "weekly") {
                            setRecurrenceWeekdays([]);
                          }
                        }}
                      >
                        <Text style={[styles.recurBtnTxt, active && styles.recurBtnTxtActive]}>
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {recurrenceType !== "none" ? (
                  <View style={styles.intervalBox}>
                    <Text style={styles.sectionLabelTight}>Repeat every</Text>
                    <View style={styles.intervalRow}>
                      <TouchableOpacity
                        style={styles.intervalStepBtn}
                        onPress={() => setRecurrenceInterval((n) => Math.max(1, n - 1))}
                      >
                        <Text style={styles.intervalStepBtnTxt}>−</Text>
                      </TouchableOpacity>
                      <TextInput
                        style={styles.intervalInput}
                        value={String(recurrenceInterval)}
                        onChangeText={(v) => {
                          const next = parseInt(String(v).replace(/[^0-9]/g, ""), 10);
                          setRecurrenceInterval(Number.isFinite(next) && next > 0 ? next : 1);
                        }}
                        keyboardType="numeric"
                      />
                      <TouchableOpacity
                        style={styles.intervalStepBtn}
                        onPress={() => setRecurrenceInterval((n) => Math.min(52, n + 1))}
                      >
                        <Text style={styles.intervalStepBtnTxt}>+</Text>
                      </TouchableOpacity>
                      <Text style={styles.intervalUnitText}>
                        {recurrenceType === "daily"
                          ? recurrenceInterval === 1
                            ? "day"
                            : "days"
                          : recurrenceType === "weekly"
                          ? recurrenceInterval === 1
                            ? "week"
                            : "weeks"
                          : recurrenceInterval === 1
                          ? "month"
                          : "months"}
                      </Text>
                    </View>
                  </View>
                ) : null}

                {recurrenceType === "weekly" ? (
                  <View style={styles.weekdayBox}>
                    <Text style={styles.sectionLabelTight}>Show on these days</Text>
                    <View style={styles.weekdayRow}>
                      {WEEKDAYS.map((day) => {
                        const active = recurrenceWeekdays.includes(day.id);
                        return (
                          <TouchableOpacity
                            key={day.id}
                            style={[styles.weekdayBtn, active && styles.weekdayBtnActive]}
                            onPress={() => {
                              setRecurrenceWeekdays((prev) => {
                                const has = prev.includes(day.id);
                                if (has) {
                                  const next = prev.filter((x) => x !== day.id);
                                  return next.length ? next : [day.id];
                                }
                                return [...prev, day.id].sort((a, b) => a - b);
                              });
                            }}
                          >
                            <Text style={[styles.weekdayBtnTxt, active && styles.weekdayBtnTxtActive]}>
                              {day.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                <Text style={styles.helperText}>
                  {recurrenceType === "none"
                    ? "One-off task. It can still have a start day and optional end day."
                    : `${recurrencePreview} from ${formatNZ(dateKey || focusDateKey || todayKey())}${endDateKey ? ` until ${formatNZ(endDateKey)}` : ""}.`}
                </Text>
              </View>

              <View style={styles.modalBtns}>
                <TouchableOpacity
                  onPress={() => {
                    setModalOpen(false);
                    resetEditor();
                  }}
                >
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleSave}
                  style={[styles.saveBtn, !title.trim() && { opacity: 0.4 }]}
                  disabled={!title.trim()}
                >
                  <Text style={styles.saveBtnText}>{editingId ? "Update" : "Save"}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      <DateTimePickerModal
        isVisible={reminderPickerOpen}
        mode="time"
        date={reminderTimeToDate(reminderTime)}
        onConfirm={(d) => {
          const h = String(d.getHours()).padStart(2, "0");
          const m = String(d.getMinutes()).padStart(2, "0");
          setReminderTime(`${h}:${m}`);
          setReminderPickerOpen(false);
        }}
        onCancel={() => setReminderPickerOpen(false)}
      />

      <DateTimePickerModal
        isVisible={pickerOpen}
        mode="date"
        minimumDate={new Date()}
        onConfirm={(d) => {
          const nextDateKey = toDateKey(d);
          setDateKey(nextDateKey);
          if (!endDateKey) setEndDateKey("");
          if (recurrenceType === "weekly" && !recurrenceWeekdays.length) {
            setRecurrenceWeekdays([weekdayFromDateKey(nextDateKey)]);
          }
          setPickerOpen(false);
        }}
        onCancel={() => setPickerOpen(false)}
      />

      <DateTimePickerModal
        isVisible={endPickerOpen}
        mode="date"
        minimumDate={dateKey ? keyToDate(dateKey) : new Date()}
        onConfirm={(d) => {
          const nextDateKey = toDateKey(d);
          setEndDateKey(nextDateKey);
          setEndPickerOpen(false);
        }}
        onCancel={() => setEndPickerOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },
  header: {
    padding: 16,
    paddingTop: (Platform.OS === "android" ? (StatusBar.currentHeight || 0) : 44) + 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 1,
    borderColor: STROKE,
  },
  title: { color: TEXT, fontSize: 24, fontWeight: "900" },
  subtitle: { color: MUTED, fontSize: 12, marginTop: 2 },
  addBtn: { backgroundColor: ACCENT, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  addBtnTxt: { color: "#fff", fontWeight: "900" },
  focusBanner: {
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: "rgba(59,130,246,0.12)",
    borderColor: "rgba(59,130,246,0.35)",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  focusBannerText: { color: "#93c5fd", fontWeight: "700", fontSize: 12 },
  quickRow: {
    flexDirection: "row",
    alignItems: "center",
    margin: 16,
    marginBottom: 0,
    gap: 10,
  },
  quickInput: {
    flex: 1,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 12,
    padding: 12,
    color: TEXT,
    fontSize: 14,
  },
  quickAddBtn: { backgroundColor: ACCENT, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 10 },
  quickAddBtnTxt: { color: "#fff", fontWeight: "900", fontSize: 13 },
  tabs: { flexDirection: "row", padding: 16, gap: 8 },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: STROKE,
  },
  tabActive: { backgroundColor: "rgba(59,130,246,0.15)", borderColor: ACCENT },
  tabTxt: { color: MUTED, fontSize: 13, fontWeight: "700" },
  tabTxtActive: { color: ACCENT },
  badge: { backgroundColor: STROKE, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
  badgeActive: { backgroundColor: "rgba(59,130,246,0.3)" },
  badgeTxt: { color: MUTED, fontSize: 11, fontWeight: "900" },
  badgeTxtActive: { color: ACCENT },
  loadingState: { alignItems: "center", paddingTop: 60, gap: 12 },
  loadingText: { color: MUTED, fontSize: 14, fontWeight: "700" },
  emptyState: { alignItems: "center", padding: 40, paddingTop: 60 },
  emptyIcon: { fontSize: 44, marginBottom: 14 },
  emptyTitle: { color: TEXT, fontSize: 16, fontWeight: "800", marginBottom: 8 },
  emptyHint: { color: MUTED, fontSize: 14, textAlign: "center", lineHeight: 22 },
  groupTitle: {
    color: TEXT,
    fontSize: 13,
    fontWeight: "900",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: CARD,
    padding: 14,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: STROKE,
    gap: 12,
  },
  cardDone: { opacity: 0.52 },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: MUTED,
    alignItems: "center",
    justifyContent: "center",
  },
  checkOn: { backgroundColor: GOOD, borderColor: GOOD },
  checkText: { color: BG, fontWeight: "900", fontSize: 12 },
  taskTitle: { color: TEXT, fontWeight: "700", fontSize: 14 },
  textDone: { textDecorationLine: "line-through", color: MUTED },
  notesText: { color: MUTED, fontSize: 12, marginTop: 4 },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  dateTag: { color: WARN, fontSize: 12, fontWeight: "600" },
  inboxTag: { color: MUTED },
  assigneePill: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: "#0b1220",
  },
  priorityPill: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: "#0b1220",
  },
  assigneePillText: { color: TEXT, fontSize: 11, fontWeight: "800" },
  assigneeDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  priorityDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  cardActions: { alignItems: "flex-end", justifyContent: "center", gap: 10 },
  editBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  editBtnText: { color: ACCENT, fontWeight: "800", fontSize: 12 },
  deleteBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  deleteBtnText: { color: BAD, fontSize: 16, fontWeight: "900" },
  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.8)", justifyContent: "flex-end" },
  modalScroll: { flexGrow: 1, justifyContent: "flex-end" },
  modalCard: {
    backgroundColor: CARD,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
    borderWidth: 1,
    borderColor: STROKE,
  },
  modalTitle: { color: TEXT, fontSize: 18, fontWeight: "900", marginBottom: 16 },
  input: {
    backgroundColor: BG,
    color: TEXT,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STROKE,
    marginBottom: 14,
    fontSize: 14,
  },
  notesInput: { minHeight: 78, textAlignVertical: "top" },
  sectionBlock: { marginBottom: 18 },
  sectionLabel: { color: MUTED, fontSize: 12, fontWeight: "700", marginBottom: 8 },
  sectionLabelTight: { color: MUTED, fontSize: 12, fontWeight: "700", marginBottom: 6 },
  assigneeWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  assigneeBtn: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: STROKE,
    backgroundColor: BG,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  assigneeBtnActive: { borderColor: ACCENT, backgroundColor: "rgba(59,130,246,0.12)" },
  assigneeBtnTxt: { color: MUTED, fontWeight: "800", fontSize: 12 },
  assigneeBtnTxtActive: { color: TEXT },
  priorityRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  priorityBtn: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: STROKE,
    backgroundColor: BG,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  priorityBtnActive: { borderColor: PURPLE, backgroundColor: "rgba(139,92,246,0.12)" },
  priorityBtnTxt: { color: MUTED, fontWeight: "800", fontSize: 12 },
  priorityBtnTxtActive: { color: TEXT },
  quickDateRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  quickDateBtn: {
    flex: 1,
    backgroundColor: BG,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 10,
  },
  quickDateBtnText: { color: TEXT, fontWeight: "800", fontSize: 12 },
  dateToggleBtns: { flexDirection: "row", gap: 10 },
  dateToggleBtn: {
    flex: 1,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: STROKE,
    alignItems: "center",
  },
  dateToggleBtnActive: { borderColor: ACCENT, backgroundColor: "rgba(59,130,246,0.1)" },
  dateToggleBtnTxt: { color: MUTED, fontWeight: "700", fontSize: 13 },
  dateToggleBtnTxtActive: { color: TEXT },
  recurRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  recurBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 10,
    backgroundColor: BG,
  },
  recurBtnActive: { borderColor: ACCENT, backgroundColor: "rgba(59,130,246,0.12)" },
  recurBtnTxt: { color: MUTED, fontWeight: "700", fontSize: 12 },
  recurBtnTxtActive: { color: TEXT },
  intervalBox: { marginTop: 12 },
  intervalRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  intervalStepBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: STROKE,
    backgroundColor: BG,
    alignItems: "center",
    justifyContent: "center",
  },
  intervalStepBtnTxt: { color: TEXT, fontWeight: "900", fontSize: 18 },
  intervalInput: {
    width: 58,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: STROKE,
    backgroundColor: BG,
    color: TEXT,
    textAlign: "center",
    fontWeight: "800",
  },
  intervalUnitText: { color: TEXT, fontWeight: "700", fontSize: 13 },
  weekdayBox: { marginTop: 14 },
  weekdayRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  weekdayBtn: {
    minWidth: 50,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 10,
    backgroundColor: BG,
    alignItems: "center",
  },
  weekdayBtnActive: { borderColor: ACCENT, backgroundColor: "rgba(59,130,246,0.14)" },
  weekdayBtnTxt: { color: MUTED, fontWeight: "800", fontSize: 12 },
  weekdayBtnTxtActive: { color: TEXT },
  helperText: { color: MUTED, fontSize: 12, marginTop: 10, lineHeight: 18 },
  reminderRow: { flexDirection: "row", gap: 10, flexWrap: "wrap" },
  modalBtns: { flexDirection: "row", justifyContent: "flex-end", gap: 20, alignItems: "center" },
  cancelText: { color: MUTED, fontWeight: "bold" },
  saveBtn: { backgroundColor: ACCENT, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 },
  saveBtnText: { color: "white", fontWeight: "bold" },
});
