import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";

const PLANNER_STORAGE_KEY = "KIROX_PLANNER_SAFE_V1";
const PLANNER_DAY_COUNT = 120;
const SAVE_DEBOUNCE_MS = 220;
const DAY_SCROLL_TOP = 64;

const COLORS = {
  BG: "#050509",
  CARD: "#0B1220",
  CARD2: "#101A2C",
  CARD3: "#0A1422",
  STROKE: "#1E293B",
  TEXT: "#F8FAFC",
  MUTED: "#64748B",
  ACCENT: "#3B82F6",
  ACCENT_SOFT: "rgba(59,130,246,0.14)",
  GREEN: "#10B981",
  RED: "#F87171",
  PURPLE: "#A78BFA",
  PINK: "#EC4899",
  CYAN: "#06B6D4",
  AMBER: "#F59E0B",
};

const CALENDAR_WEEKHEADERS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTH_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function pad2(n) {
  return String(n).padStart(2, "0");
}

function startOfDay(dateLike) {
  const d = new Date(dateLike);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(dateLike, days) {
  const d = startOfDay(dateLike);
  d.setDate(d.getDate() + days);
  return d;
}

function dateKeyFromDate(date) {
  const d = startOfDay(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dateFromDateKey(dateKey) {
  const parts = String(dateKey || "").split("-");
  if (parts.length !== 3) return startOfDay(new Date());
  const [y, m, d] = parts.map((n) => parseInt(n, 10));
  if (!y || !m || !d) return startOfDay(new Date());
  return new Date(y, m - 1, d);
}

function formatFullDate(dateKey) {
  return dateFromDateKey(dateKey).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function isSameDateKey(a, b) {
  return String(a || "") === String(b || "");
}

function isSameMonth(a, b) {
  const ad = startOfDay(a);
  const bd = startOfDay(b);
  return ad.getFullYear() === bd.getFullYear() && ad.getMonth() === bd.getMonth();
}

function generateId() {
  return `task_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function validAlarm(text) {
  if (!String(text || "").trim()) return true;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(text).trim());
}

function buildUpcomingDays(count = PLANNER_DAY_COUNT) {
  const out = [];
  const base = startOfDay(new Date());

  for (let i = 0; i < count; i++) {
    const d = addDays(base, i);
    out.push({
      key: dateKeyFromDate(d),
      date: d,
      dayShort: d.toLocaleDateString(undefined, { weekday: "short" }).toUpperCase(),
      monthShort: d.toLocaleDateString(undefined, { month: "short" }).toUpperCase(),
      monthLong: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
      dateNum: d.getDate(),
      fullLabel: d.toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
      isToday: i === 0,
      monthKey: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
    });
  }

  return out;
}

function buildYearList(centerYear) {
  const currentYear = new Date().getFullYear();
  const start = currentYear;
  const end = Math.max(currentYear + 10, centerYear + 4);
  return Array.from({ length: end - start + 1 }).map((_, idx) => start + idx);
}

function normalizePlannerItem(raw) {
  return {
    id: String(raw?.id || generateId()),
    dateKey: String(raw?.dateKey || "").trim(),
    title: String(raw?.title || "").trim(),
    notes: String(raw?.notes || "").trim(),
    alarmTime: String(raw?.alarmTime || "").trim(),
    done: !!raw?.done,
    createdAt: raw?.createdAt || new Date().toISOString(),
    updatedAt: raw?.updatedAt || null,
  };
}

function buildPlannerFocusText(itemsForDay, isToday) {
  const list = Array.isArray(itemsForDay) ? itemsForDay : [];
  const pending = list.filter((item) => !item.done);

  if (!list.length) {
    return isToday
      ? "Keep today simple: add the one task that matters most and knock it out early."
      : "Nothing is locked in for this day yet. Add training, food prep, or errands now.";
  }

  if (!pending.length) {
    return "Everything for this day is checked off. Use it for recovery or plan the next step.";
  }

  const first = pending[0];
  return isToday
    ? `Start with ${first.title} and keep the rest of the day light until that is done.`
    : `Main focus for this day: ${first.title}.`;
}

function filterPlannerItems(items, viewFilter) {
  const list = Array.isArray(items) ? items : [];
  if (viewFilter === "open") return list.filter((item) => !item.done);
  if (viewFilter === "alarms") return list.filter((item) => !!item.alarmTime);
  if (viewFilter === "done") return list.filter((item) => !!item.done);
  return list;
}

async function loadPlannerSafe() {
  try {
    const raw = await AsyncStorage.getItem(PLANNER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizePlannerItem) : [];
  } catch (e) {
    console.log("Planner safe load failed", e?.message || e);
    return [];
  }
}

async function savePlannerSafe(items) {
  try {
    await AsyncStorage.setItem(
      PLANNER_STORAGE_KEY,
      JSON.stringify((Array.isArray(items) ? items : []).map(normalizePlannerItem))
    );
  } catch (e) {
    console.log("Planner safe save failed", e?.message || e);
  }
}

function getCalendarCells(monthDate) {
  const monthStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
  const mondayIndex = (monthStart.getDay() + 6) % 7;
  const gridStart = addDays(monthStart, -mondayIndex);

  return Array.from({ length: 42 }).map((_, idx) => {
    const date = addDays(gridStart, idx);
    return {
      date,
      key: dateKeyFromDate(date),
      inCurrentMonth: isSameMonth(date, monthDate),
      isToday: isSameDateKey(dateKeyFromDate(date), dateKeyFromDate(new Date())),
    };
  });
}

function CalendarPickerModal({
  visible,
  valueDateKey,
  onClose,
  onConfirm,
  title = "Choose Date",
}) {
  const todayKey = dateKeyFromDate(new Date());
  const todayDate = dateFromDateKey(todayKey);
  const currentMonthStart = new Date(
    todayDate.getFullYear(),
    todayDate.getMonth(),
    1
  );

  const [visibleMonth, setVisibleMonth] = useState(
    dateFromDateKey(valueDateKey || todayKey)
  );
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [yearPickerOpen, setYearPickerOpen] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const nextDate = dateFromDateKey(valueDateKey || todayKey);
    const safeDate = nextDate < todayDate ? todayDate : nextDate;
    setVisibleMonth(safeDate);
    setMonthPickerOpen(false);
    setYearPickerOpen(false);
  }, [visible, valueDateKey, todayKey, todayDate]);

  const visibleMonthStart = new Date(
    visibleMonth.getFullYear(),
    visibleMonth.getMonth(),
    1
  );

  const canGoPrevMonth = visibleMonthStart > currentMonthStart;
  const cells = useMemo(() => getCalendarCells(visibleMonth), [visibleMonth]);

  const selectedKeyRaw = String(valueDateKey || "");
  const selectedKey =
    selectedKeyRaw && dateFromDateKey(selectedKeyRaw) >= todayDate
      ? selectedKeyRaw
      : todayKey;

  const selectedDate = dateFromDateKey(selectedKey);
  const yearOptions = useMemo(
    () => buildYearList(visibleMonth.getFullYear()),
    [visibleMonth]
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.calendarOverlay}>
        <View style={styles.calendarCard}>
          <View style={styles.calendarTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.calendarTitle}>{title}</Text>
              <Text style={styles.calendarSelectedLabel}>
                {formatFullDate(selectedKey)}
              </Text>
            </View>

            <TouchableOpacity style={styles.calendarCloseBtn} onPress={onClose}>
              <Text style={styles.calendarCloseText}>✕</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.calendarMonthBar}>
            <TouchableOpacity
              style={[
                styles.calendarNavBtn,
                !canGoPrevMonth && styles.calendarNavBtnDisabled,
              ]}
              disabled={!canGoPrevMonth}
              onPress={() => {
                if (!canGoPrevMonth) return;
                setVisibleMonth(
                  new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1)
                );
              }}
            >
              <Text
                style={[
                  styles.calendarNavText,
                  !canGoPrevMonth && styles.calendarNavTextDisabled,
                ]}
              >
                ‹
              </Text>
            </TouchableOpacity>

            <View style={styles.calendarJumpWrap}>
              <TouchableOpacity
                style={[
                  styles.calendarJumpBtn,
                  monthPickerOpen && styles.calendarJumpBtnActive,
                ]}
                onPress={() => {
                  setMonthPickerOpen((v) => !v);
                  setYearPickerOpen(false);
                }}
              >
                <Text style={styles.calendarJumpBtnText}>
                  {MONTH_LABELS[visibleMonth.getMonth()]}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.calendarJumpBtn,
                  yearPickerOpen && styles.calendarJumpBtnActive,
                ]}
                onPress={() => {
                  setYearPickerOpen((v) => !v);
                  setMonthPickerOpen(false);
                }}
              >
                <Text style={styles.calendarJumpBtnText}>
                  {visibleMonth.getFullYear()}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.calendarNavBtn}
              onPress={() => {
                setVisibleMonth(
                  new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1)
                );
              }}
            >
              <Text style={styles.calendarNavText}>›</Text>
            </TouchableOpacity>
          </View>

          {monthPickerOpen ? (
            <View style={styles.jumpPanel}>
              <Text style={styles.jumpPanelTitle}>Choose month</Text>
              <View style={styles.monthGrid}>
                {MONTH_LABELS.map((monthLabel, monthIndex) => {
                  const active = visibleMonth.getMonth() === monthIndex;
                  const isPastMonth =
                    visibleMonth.getFullYear() === todayDate.getFullYear() &&
                    monthIndex < todayDate.getMonth();

                  return (
                    <TouchableOpacity
                      key={monthLabel}
                      style={styles.monthCell}
                      disabled={isPastMonth}
                      onPress={() => {
                        if (isPastMonth) return;
                        setVisibleMonth(
                          new Date(visibleMonth.getFullYear(), monthIndex, 1)
                        );
                        setMonthPickerOpen(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.monthCellText,
                          active && styles.monthCellTextActive,
                          isPastMonth && styles.monthCellTextDisabled,
                        ]}
                      >
                        {monthLabel.slice(0, 3)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ) : null}

          {yearPickerOpen ? (
            <View style={styles.jumpPanel}>
              <Text style={styles.jumpPanelTitle}>Choose year</Text>
              <ScrollView style={styles.yearScroll} showsVerticalScrollIndicator={false}>
                <View style={styles.yearGrid}>
                  {yearOptions.map((year) => {
                    const active = visibleMonth.getFullYear() === year;
                    return (
                      <TouchableOpacity
                        key={year}
                        style={styles.yearCell}
                        onPress={() => {
                          const month =
                            year === todayDate.getFullYear() &&
                            visibleMonth.getMonth() < todayDate.getMonth()
                              ? todayDate.getMonth()
                              : visibleMonth.getMonth();

                          setVisibleMonth(new Date(year, month, 1));
                          setYearPickerOpen(false);
                        }}
                      >
                        <Text
                          style={[
                            styles.yearCellText,
                            active && styles.yearCellTextActive,
                          ]}
                        >
                          {year}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.calendarWeekHeaderRow}>
            {CALENDAR_WEEKHEADERS.map((label) => (
              <Text key={label} style={styles.calendarWeekHeaderText}>
                {label}
              </Text>
            ))}
          </View>

          <View style={styles.calendarGrid}>
            {cells.map((cell) => {
              const isSelected = isSameDateKey(cell.key, selectedKey);
              const isPast = cell.date < todayDate;

              return (
                <TouchableOpacity
                  key={cell.key}
                  disabled={isPast}
                  style={[
                    styles.calendarDayCell,
                    !cell.inCurrentMonth && styles.calendarDayCellOutside,
                    cell.isToday && styles.calendarDayCellToday,
                    isSelected && styles.calendarDayCellSelected,
                    isPast && styles.calendarDayCellDisabled,
                  ]}
                  onPress={() => {
                    if (isPast) return;
                    onConfirm?.(cell.key);
                  }}
                >
                  <Text
                    style={[
                      styles.calendarDayText,
                      !cell.inCurrentMonth && styles.calendarDayTextOutside,
                      cell.isToday && styles.calendarDayTextToday,
                      isSelected && styles.calendarDayTextSelected,
                      isPast && styles.calendarDayTextDisabled,
                    ]}
                  >
                    {cell.date.getDate()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.calendarFooter}>
            <TouchableOpacity
              style={styles.calendarFooterGhostBtn}
              onPress={() => {
                setVisibleMonth(todayDate);
                onConfirm?.(todayKey);
              }}
            >
              <Text style={styles.calendarFooterGhostText}>Today</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.calendarFooterPrimaryBtn}
              onPress={() => onConfirm?.(dateKeyFromDate(selectedDate))}
            >
              <Text style={styles.calendarFooterPrimaryText}>Use Date</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const PlannerTaskCard = memo(function PlannerTaskCard({ item, highlighted, onToggleDone, onEdit, onDelete, onLongPress }) {
  const isAlarm = !!item.alarmTime;
  const isTodo = /todo|shopping|grocery/i.test(String(item.title || "") + " " + String(item.notes || ""));
  const accentColor = item.done ? COLORS.MUTED : isAlarm ? COLORS.PURPLE : isTodo ? COLORS.PINK : COLORS.ACCENT;
  const badgeLabel = item.done ? "Done" : isAlarm ? "Alarm" : isTodo ? "Todo" : "Task";

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onLongPress={onLongPress}
      delayLongPress={400}
      style={[styles.taskCard, { borderLeftColor: accentColor }, highlighted && styles.focusedTaskCard]}
    >
      <View style={styles.taskTimeRail}>
        <Text style={[styles.taskTimeText, { color: accentColor }, item.done && styles.taskTimeTextDone]}>
          {item.alarmTime || "Any time"}
        </Text>
        <View style={[styles.taskTimeLine, { backgroundColor: accentColor }, item.done && styles.taskTimeLineDone]} />
      </View>

      <TouchableOpacity
        style={[styles.checkBtn, item.done && styles.checkBtnDone, !item.done && { borderColor: accentColor }]}
        onPress={onToggleDone}
      >
        {item.done ? <Text style={styles.checkMark}>✓</Text> : null}
      </TouchableOpacity>

      <View style={{ flex: 1 }}>
        <View style={styles.taskTitleTopRow}>
          <Text style={[styles.taskTitle, item.done && styles.taskTitleDone]}>
            {item.title}
          </Text>
          <View style={[styles.taskTypePill, { borderColor: `${accentColor}55`, backgroundColor: `${accentColor}18` }]}>
            <Text style={[styles.taskTypePillText, { color: accentColor }]}>{badgeLabel}</Text>
          </View>
        </View>

        {!!item.notes ? <Text style={styles.taskNotes}>{item.notes}</Text> : null}
      </View>

      <View style={styles.actionsCol}>
        <TouchableOpacity style={styles.actionBtn} onPress={onEdit}>
          <Text style={styles.actionText}>Edit</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionBtn, styles.deleteBtn]}
          onPress={onDelete}
        >
          <Text style={[styles.actionText, styles.deleteText]}>Delete</Text>
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );
});

export default function PlannerScreen({
  isFocused,
  focusDateKey = "",
  focusItemId = "",
}) {
  const days = useMemo(() => buildUpcomingDays(PLANNER_DAY_COUNT), []);
  const todayKey = days[0]?.key || dateKeyFromDate(new Date());

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [viewFilter, setViewFilter] = useState("all");

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [draftDateKey, setDraftDateKey] = useState(todayKey);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftAlarm, setDraftAlarm] = useState("");
  const [error, setError] = useState("");

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickDateKey, setQuickDateKey] = useState(todayKey);
  const [quickError, setQuickError] = useState("");

  const [quickCalendarOpen, setQuickCalendarOpen] = useState(false);
  const [editorCalendarOpen, setEditorCalendarOpen] = useState(false);
  const [highlightItemId, setHighlightItemId] = useState("");

  // Move item between days
  const [movingItem, setMovingItem] = useState(null); // { item, sourceKey }

  const listRef = useRef(null);
  const saveTimerRef = useRef(null);
  const latestItemsRef = useRef([]);

  const flushPersist = useCallback(async (sourceItems) => {
    const normalized = (Array.isArray(sourceItems) ? sourceItems : []).map(
      normalizePlannerItem
    );
    latestItemsRef.current = normalized;
    await savePlannerSafe(normalized);
  }, []);

  const queuePersist = useCallback(
    (nextItems, saveImmediate = false) => {
      const normalized = (Array.isArray(nextItems) ? nextItems : []).map(
        normalizePlannerItem
      );

      latestItemsRef.current = normalized;
      setItems(normalized);

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      if (saveImmediate) {
        flushPersist(normalized);
        return normalized;
      }

      saveTimerRef.current = setTimeout(() => {
        flushPersist(latestItemsRef.current);
        saveTimerRef.current = null;
      }, SAVE_DEBOUNCE_MS);

      return normalized;
    },
    [flushPersist]
  );

  const moveItemToDay = useCallback((itemId, targetDateKey) => {
    const updated = items.map((x) =>
      x.id === itemId ? { ...x, dateKey: targetDateKey, updatedAt: new Date().toISOString() } : x
    );
    queuePersist(updated, true);
    setMovingItem(null);
    setSelectedDateKey(targetDateKey);
  }, [items, queuePersist]);

  useEffect(() => {
    let alive = true;

    (async () => {
      const loaded = await loadPlannerSafe();
      if (!alive) return;
      latestItemsRef.current = loaded;
      setItems(loaded);
      setLoading(false);
    })();

    return () => {
      alive = false;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        flushPersist(latestItemsRef.current);
      }
    };
  }, [flushPersist]);

  const itemsByDate = useMemo(() => {
    const map = new Map();

    items.forEach((item) => {
      if (!map.has(item.dateKey)) map.set(item.dateKey, []);
      map.get(item.dateKey).push(item);
    });

    map.forEach((list, key) => {
      map.set(
        key,
        [...list].sort((a, b) => {
          if (a.done !== b.done) return a.done ? 1 : -1;
          if (!!a.alarmTime !== !!b.alarmTime) return a.alarmTime ? -1 : 1;
          return String(a.alarmTime || "").localeCompare(String(b.alarmTime || ""));
        })
      );
    });

    return map;
  }, [items]);

  const taskCountByDate = useMemo(() => {
    const map = new Map();
    items.forEach((item) => {
      map.set(item.dateKey, (map.get(item.dateKey) || 0) + 1);
    });
    return map;
  }, [items]);

  // Week heatmap: Mon–Sun of the current week
  const weekStrip = useMemo(() => {
    const today = startOfDay(new Date());
    const jsDay = today.getDay(); // 0=Sun
    const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
    return Array.from({ length: 7 }).map((_, i) => {
      const d = addDays(today, mondayOffset + i);
      const key = dateKeyFromDate(d);
      const dayItems = itemsByDate.get(key) || [];
      const total = dayItems.length;
      const done = dayItems.filter((x) => x.done).length;
      const allDone = total > 0 && done === total;
      const isToday = key === dateKeyFromDate(today);
      return { key, d, label: d.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 1), dateNum: d.getDate(), total, done, allDone, isToday, isPast: d < today };
    });
  }, [items, itemsByDate]);

  const weekTotal = weekStrip.reduce((s, d) => s + d.total, 0);
  const weekDone = weekStrip.reduce((s, d) => s + d.done, 0);

  const getItemsForDay = useCallback(
    (dateKey) => itemsByDate.get(dateKey) || [],
    [itemsByDate]
  );

  const getTaskCount = useCallback(
    (dateKey) => taskCountByDate.get(dateKey) || 0,
    [taskCountByDate]
  );

  const daysWithMonth = useMemo(() => {
    let lastMonthKey = "";
    return days.map((day) => {
      const showMonth = day.monthKey !== lastMonthKey;
      if (showMonth) lastMonthKey = day.monthKey;
      return { ...day, showMonth };
    });
  }, [days]);

  const dayIndexByKey = useMemo(() => {
    const map = new Map();
    daysWithMonth.forEach((day, index) => {
      map.set(day.key, index);
    });
    return map;
  }, [daysWithMonth]);

  const scrollToDay = useCallback(
    (dateKey, animated = true) => {
      const index = dayIndexByKey.get(dateKey);
      if (typeof index !== "number" || !listRef.current?.scrollToIndex) return;

      const runScroll = () => {
        listRef.current?.scrollToIndex({
          index,
          animated,
          viewPosition: 0,
          viewOffset: DAY_SCROLL_TOP,
        });
      };

      requestAnimationFrame(runScroll);
      setTimeout(runScroll, 90);
    },
    [dayIndexByKey]
  );

  const selectDay = useCallback(
    (dateKey, options = {}) => {
      const shouldScroll = !!options.scroll;
      setSelectedDateKey(dateKey);
      setQuickDateKey(dateKey);

      if (shouldScroll) {
        scrollToDay(dateKey, true);
      }
    },
    [scrollToDay]
  );

  useEffect(() => {
    if (!isFocused || !focusDateKey) return;

    selectDay(focusDateKey, { scroll: true });

    if (focusItemId) {
      setHighlightItemId(String(focusItemId));
      const timer = setTimeout(() => setHighlightItemId(""), 3000);
      return () => clearTimeout(timer);
    }
  }, [focusDateKey, focusItemId, isFocused, selectDay]);

  useEffect(() => {
    setQuickDateKey(selectedDateKey || todayKey);
  }, [selectedDateKey, todayKey]);

  const goToToday = useCallback(() => {
    selectDay(todayKey, { scroll: true });
  }, [selectDay, todayKey]);

  const selectedDayItems = useMemo(
    () => getItemsForDay(selectedDateKey),
    [getItemsForDay, selectedDateKey]
  );
  const selectedFilteredItems = useMemo(
    () => filterPlannerItems(selectedDayItems, viewFilter),
    [selectedDayItems, viewFilter]
  );
  const selectedDoneCount = selectedDayItems.filter((item) => item.done).length;
  const selectedPendingCount = selectedDayItems.length - selectedDoneCount;
  const selectedAlarmCount = selectedDayItems.filter((item) => !!item.alarmTime).length;
  const plannerFocusText = buildPlannerFocusText(selectedDayItems, selectedDateKey === todayKey);
  const nextAlarmItem = useMemo(() => {
    return [...selectedDayItems]
      .filter((item) => !item.done && !!item.alarmTime)
      .sort((a, b) => String(a.alarmTime || "").localeCompare(String(b.alarmTime || "")))[0] || null;
  }, [selectedDayItems]);
  const completionRate = selectedDayItems.length
    ? Math.round((selectedDoneCount / selectedDayItems.length) * 100)
    : 0;

  const addTemplateItem = useCallback((title) => {
    const dateKey = selectedDateKey || todayKey;
    const nextItems = [
      normalizePlannerItem({
        id: generateId(),
        dateKey,
        title,
        notes: "",
        alarmTime: "",
        done: false,
        createdAt: new Date().toISOString(),
      }),
      ...items,
    ];

    queuePersist(nextItems, false);
    selectDay(dateKey, { scroll: true });
  }, [items, queuePersist, selectDay, selectedDateKey, todayKey]);

  const openAdd = useCallback((dateKey) => {
    setEditingId(null);
    setDraftDateKey(dateKey);
    setDraftTitle("");
    setDraftNotes("");
    setDraftAlarm("");
    setError("");
    setEditorOpen(true);
  }, []);

  const openEdit = useCallback((item) => {
    setEditingId(item.id);
    setDraftDateKey(item.dateKey);
    setDraftTitle(item.title || "");
    setDraftNotes(item.notes || "");
    setDraftAlarm(item.alarmTime || "");
    setError("");
    setEditorOpen(true);
  }, []);

  const closeEditor = useCallback(() => {
    setEditorOpen(false);
    setEditingId(null);
    setDraftTitle("");
    setDraftNotes("");
    setDraftAlarm("");
    setError("");
  }, []);

  const saveQuickItem = useCallback(() => {
    const title = quickTitle.trim();
    const dateKey = String(quickDateKey || "").trim();

    if (!title) {
      setQuickError("Enter a task title.");
      return;
    }

    if (!dateKey) {
      setQuickError("Choose a date.");
      return;
    }

    queuePersist(
      [
        normalizePlannerItem({
          id: generateId(),
          dateKey,
          title,
          notes: "",
          alarmTime: "",
          done: false,
          createdAt: new Date().toISOString(),
        }),
        ...items,
      ],
      false
    );

    setQuickTitle("");
    setQuickError("");
    setQuickAddOpen(false);
    selectDay(dateKey, { scroll: true });
  }, [items, quickDateKey, quickTitle, queuePersist, selectDay]);

  const saveItem = useCallback(() => {
    const title = draftTitle.trim();
    const notes = draftNotes.trim();
    const alarmTime = draftAlarm.trim();

    if (!title) {
      setError("Please enter a task title.");
      return;
    }

    if (!validAlarm(alarmTime)) {
      setError("Alarm must be 24hr format like 07:30.");
      return;
    }

    const baseItem = {
      dateKey: draftDateKey,
      title,
      notes: notes || "",
      alarmTime: alarmTime || "",
      updatedAt: new Date().toISOString(),
    };

    const nextItems = editingId
      ? items.map((x) =>
          x.id === editingId ? normalizePlannerItem({ ...x, ...baseItem }) : x
        )
      : [
          normalizePlannerItem({
            id: generateId(),
            ...baseItem,
            done: false,
            createdAt: new Date().toISOString(),
          }),
          ...items,
        ];

    queuePersist(nextItems, false);
    selectDay(draftDateKey, { scroll: true });
    closeEditor();
  }, [
    closeEditor,
    draftAlarm,
    draftDateKey,
    draftNotes,
    draftTitle,
    editingId,
    items,
    queuePersist,
    selectDay,
  ]);

  const toggleDone = useCallback(
    (id) => {
      const next = items.map((x) =>
        x.id === id ? { ...x, done: !x.done, updatedAt: new Date().toISOString() } : x
      );
      queuePersist(next, false);
    },
    [items, queuePersist]
  );

  const removeItem = useCallback(
    (id) => {
      Alert.alert("Delete task", "This cannot be undone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            queuePersist(items.filter((x) => x.id !== id), false);
          },
        },
      ]);
    },
    [items, queuePersist]
  );

  const renderDayRow = useCallback(
    ({ item: day }) => {
      const active = day.key === selectedDateKey;
      const fullDayItems = getItemsForDay(day.key);
      const dayItems = active ? filterPlannerItems(fullDayItems, viewFilter) : [];
      const taskCount = fullDayItems.length;
      const openCount = fullDayItems.filter((entry) => !entry.done).length;
      const alarmCount = fullDayItems.filter((entry) => !!entry.alarmTime).length;

      return (
        <View>
          {day.showMonth ? (
            <Text style={styles.monthDivider}>{day.monthLong.toUpperCase()}</Text>
          ) : null}

          <View
            style={[
              styles.dayRowCard,
              day.isToday && styles.dayRowCardToday,
              active && styles.dayRowCardSelected,
            ]}
          >
            <View style={styles.dayRowHeader}>
              <TouchableOpacity
                style={styles.dayMainTap}
                activeOpacity={0.85}
                onPress={() => selectDay(day.key, { scroll: true })}
              >
                <View style={[styles.dayBadge, active && styles.dayBadgeSelected]}>
                  <Text
                    style={[
                      styles.dayBadgeTop,
                      active && styles.dayBadgeTopSelected,
                    ]}
                  >
                    {day.isToday ? "TODAY" : day.dayShort}
                  </Text>
                  <Text
                    style={[
                      styles.dayBadgeNum,
                      active && styles.dayBadgeNumSelected,
                    ]}
                  >
                    {day.dateNum}
                  </Text>
                  <Text
                    style={[
                      styles.dayBadgeMonth,
                      active && styles.dayBadgeMonthSelected,
                    ]}
                  >
                    {day.monthShort}
                  </Text>
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={[styles.dayTitle, active && styles.dayTitleSelected]}>
                    {day.fullLabel}
                  </Text>
                  <Text style={[styles.daySub, active && styles.daySubSelected]}>
                    {taskCount > 0
                      ? `${openCount} open • ${alarmCount} alarm${alarmCount === 1 ? "" : "s"}`
                      : "Nothing planned"}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.addBtn, active && styles.addBtnSelected]}
                onPress={() => {
                  selectDay(day.key, { scroll: true });
                  openAdd(day.key);
                }}
              >
                <Text style={styles.addBtnText}>+ Task</Text>
              </TouchableOpacity>
            </View>

            {active ? (
              dayItems.length === 0 ? (
                <TouchableOpacity
                  style={styles.emptyDayState}
                  onPress={() => openAdd(day.key)}
                >
                  <Text style={styles.emptyDayText}>
                    {taskCount === 0 ? "+ Tap to add a task for this day" : `No items match the ${viewFilter} filter for this day`}
                  </Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.taskStack}>
                  {dayItems.map((plannerItem) => (
                    <PlannerTaskCard
                      key={plannerItem.id}
                      item={plannerItem}
                      highlighted={plannerItem.id === highlightItemId}
                      onToggleDone={() => toggleDone(plannerItem.id)}
                      onEdit={() => openEdit(plannerItem)}
                      onDelete={() => removeItem(plannerItem.id)}
                      onLongPress={() => setMovingItem({ item: plannerItem, sourceKey: day.key })}
                    />
                  ))}

                  <TouchableOpacity
                    style={styles.inlineAddBtn}
                    onPress={() => openAdd(day.key)}
                  >
                    <Text style={styles.inlineAddBtnText}>+ Add a task</Text>
                  </TouchableOpacity>
                </View>
              )
            ) : null}
          </View>
        </View>
      );
    },
    [
      getItemsForDay,
      getTaskCount,
      highlightItemId,
      movingItem,
      openAdd,
      openEdit,
      removeItem,
      selectDay,
      selectedDateKey,
      toggleDone,
      viewFilter,
    ]
  );

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={COLORS.ACCENT} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.innerWrap}>
        <View style={styles.headerWrap}>
          <View style={styles.headerCard}>
            <View style={styles.headerTop}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.headerTitle}>Planner</Text>
                <Text style={styles.headerSub}>Plan training, meals, errands, and the next few days clearly.</Text>
              </View>

              <TouchableOpacity style={styles.todayBtn} onPress={goToToday}>
                <Text style={styles.todayBtnText}>Today</Text>
              </TouchableOpacity>
            </View>

            {/* This-week heatmap */}
            <View style={{ marginBottom: 14 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <Text style={{ color: COLORS.MUTED, fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 }}>This week</Text>
                {weekTotal > 0 && (
                  <Text style={{ color: weekDone === weekTotal ? COLORS.GREEN : COLORS.MUTED, fontSize: 10, fontWeight: "900" }}>
                    {weekDone}/{weekTotal} tasks done
                  </Text>
                )}
              </View>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {weekStrip.map((day) => {
                  const hasItems = day.total > 0;
                  const bg = day.allDone ? COLORS.GREEN : day.total > 0 ? COLORS.ACCENT : COLORS.CARD3;
                  const isSelected = day.key === selectedDateKey;
                  return (
                    <TouchableOpacity
                      key={day.key}
                      style={{ flex: 1, alignItems: "center", gap: 4 }}
                      onPress={() => selectDay(day.key, { scroll: true })}
                      activeOpacity={0.75}
                    >
                      <Text style={{ color: day.isToday ? COLORS.ACCENT : COLORS.MUTED, fontSize: 9, fontWeight: "900" }}>{day.label}</Text>
                      <View style={{
                        width: 32, height: 32, borderRadius: 16,
                        backgroundColor: bg + (hasItems ? "cc" : "55"),
                        borderWidth: isSelected ? 2 : day.isToday ? 1.5 : 0,
                        borderColor: isSelected ? COLORS.TEXT : COLORS.ACCENT,
                        alignItems: "center", justifyContent: "center",
                      }}>
                        <Text style={{ color: hasItems ? "#fff" : COLORS.MUTED, fontSize: 12, fontWeight: "900" }}>
                          {hasItems ? (day.allDone ? "✓" : String(day.total)) : day.dateNum}
                        </Text>
                      </View>
                      {day.total > 0 && day.done > 0 && !day.allDone && (
                        <View style={{ width: 28, height: 3, borderRadius: 2, backgroundColor: COLORS.CARD3, overflow: "hidden" }}>
                          <View style={{ width: `${Math.round(day.done / day.total * 100)}%`, height: "100%", backgroundColor: COLORS.GREEN }} />
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.focusCard}>
              <Text style={styles.focusCardLabel}>Day focus</Text>
              <Text style={styles.focusCardText}>{plannerFocusText}</Text>

              {selectedDayItems.length > 0 && (
                <View style={{ marginTop: 10, marginBottom: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 5 }}>
                    <Text style={{ color: COLORS.MUTED, fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.4 }}>Progress</Text>
                    <Text style={{ color: COLORS.TEXT, fontSize: 12, fontWeight: "900" }}>{completionRate}%</Text>
                  </View>
                  <View style={{ height: 6, backgroundColor: COLORS.CARD3, borderRadius: 3, overflow: "hidden" }}>
                    <View style={{ width: `${completionRate}%`, height: "100%", backgroundColor: completionRate === 100 ? COLORS.GREEN : COLORS.ACCENT, borderRadius: 3 }} />
                  </View>
                </View>
              )}
              <View style={styles.focusMetaRow}>
                <View style={[styles.focusMetaChip, { flex: 0, paddingHorizontal: 14 }]}>
                  <Text style={styles.focusMetaLabel}>To do</Text>
                  <Text style={styles.focusMetaValue}>{selectedPendingCount}</Text>
                </View>
                <View style={[styles.focusMetaChip, { flex: 0, paddingHorizontal: 14 }]}>
                  <Text style={styles.focusMetaLabel}>Done</Text>
                  <Text style={[styles.focusMetaValue, { color: COLORS.GREEN }]}>{selectedDoneCount}</Text>
                </View>
                <View style={[styles.focusMetaChip, nextAlarmItem && styles.focusMetaChipAlarm]}>
                  <Text style={styles.focusMetaLabel}>Next alarm</Text>
                  <Text style={[styles.focusMetaValue, nextAlarmItem && styles.focusMetaValueAlarm]} numberOfLines={1}>
                    {nextAlarmItem ? `${nextAlarmItem.alarmTime} ${nextAlarmItem.title}` : "None set"}
                  </Text>
                </View>
              </View>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll} contentContainerStyle={styles.filterRow}>
              {[
                { id: "all", label: `All (${selectedDayItems.length})` },
                { id: "open", label: `Open (${selectedPendingCount})` },
                { id: "alarms", label: `Alarms (${selectedAlarmCount})` },
                { id: "done", label: `Done (${selectedDoneCount})` },
              ].map((filter) => {
                const active = viewFilter === filter.id;
                return (
                  <TouchableOpacity
                    key={filter.id}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() => setViewFilter(filter.id)}
                  >
                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>{filter.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.templateRow}>
              {[
                "Workout",
                "Meal prep",
                "Grocery run",
                "Recovery walk",
              ].map((template) => (
                <TouchableOpacity
                  key={template}
                  style={styles.templateChip}
                  onPress={() => addTemplateItem(template)}
                >
                  <Text style={styles.templateChipText}>{template}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.quickAddShell}>
              <TouchableOpacity
                style={[
                  styles.quickAddHeader,
                  quickAddOpen && styles.quickAddHeaderOpen,
                ]}
                activeOpacity={0.88}
                onPress={() => setQuickAddOpen((v) => !v)}
              >
                <View style={styles.quickAddHeaderTextWrap}>
                  <Text style={styles.quickAddTitle}>Quick Add</Text>
                  <Text style={styles.quickAddSub}>
                    {quickAddOpen ? "Add a planner task" : "Tap to add a task"}
                  </Text>
                </View>

                <View style={styles.quickAddToggleBtn}>
                  <Text style={styles.quickAddToggleText}>
                    {quickAddOpen ? "−" : "+"}
                  </Text>
                </View>
              </TouchableOpacity>

              {quickAddOpen ? (
                <View style={styles.quickAddBody}>
                  {!!quickError ? <Text style={styles.quickError}>{quickError}</Text> : null}

                  <TextInput
                    style={styles.quickInput}
                    value={quickTitle}
                    onChangeText={(v) => {
                      setQuickTitle(v);
                      if (quickError) setQuickError("");
                    }}
                    placeholder="Add a task..."
                    placeholderTextColor={COLORS.MUTED}
                    onSubmitEditing={saveQuickItem}
                    returnKeyType="done"
                    autoFocus
                  />

                  <View style={styles.quickActionRow}>
                    <TouchableOpacity
                      style={styles.quickDateBtn}
                      onPress={() => setQuickCalendarOpen(true)}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.quickDateBtnLabel}>Date</Text>
                      <Text style={styles.quickDateBtnText} numberOfLines={1}>
                        {formatFullDate(quickDateKey)}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.quickGhostBtn}
                      onPress={() => {
                        setQuickTitle("");
                        setQuickError("");
                        setQuickAddOpen(false);
                      }}
                    >
                      <Text style={styles.quickGhostBtnText}>Cancel</Text>
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.quickSaveBtn} onPress={saveQuickItem}>
                      <Text style={styles.quickSaveBtnText}>+ Add</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        <View style={styles.listWrap}>
          <FlatList
            ref={listRef}
            data={daysWithMonth}
            keyExtractor={(item) => item.key}
            renderItem={renderDayRow}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={5}
            removeClippedSubviews={Platform.OS === "android"}
            getItemLayout={(_, index) => ({ length: 88, offset: 88 * index, index })}
            onScrollToIndexFailed={(info) => {
              const fallbackOffset = Math.max(
                0,
                info.averageItemLength * info.index - DAY_SCROLL_TOP
              );

              listRef.current?.scrollToOffset({
                offset: fallbackOffset,
                animated: false,
              });

              setTimeout(() => {
                listRef.current?.scrollToIndex({
                  index: info.index,
                  animated: true,
                  viewPosition: 0,
                  viewOffset: DAY_SCROLL_TOP,
                });
              }, 80);
            }}
          />
        </View>
      </View>

      <Modal
        visible={editorOpen}
        transparent
        animationType="slide"
        onRequestClose={closeEditor}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.modalBg}
        >
          <ScrollView
            contentContainerStyle={{ flexGrow: 1, justifyContent: "flex-end" }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>
                {editingId ? "Edit Task" : "Add Task"}
              </Text>
              <Text style={styles.modalSub}>{formatFullDate(draftDateKey)}</Text>

              {!!error ? <Text style={styles.errorText}>{error}</Text> : null}

              <Text style={styles.inputLabel}>Task title</Text>
              <TextInput
                style={styles.input}
                value={draftTitle}
                onChangeText={setDraftTitle}
                placeholder="e.g. Call the bank"
                placeholderTextColor={COLORS.MUTED}
              />

              <Text style={styles.inputLabel}>Date</Text>
              <TouchableOpacity
                style={styles.dateFieldBtn}
                onPress={() => setEditorCalendarOpen(true)}
                activeOpacity={0.85}
              >
                <Text style={styles.dateFieldBtnLabel}>Scheduled day</Text>
                <Text style={styles.dateFieldBtnText}>{formatFullDate(draftDateKey)}</Text>
              </TouchableOpacity>

              <Text style={styles.inputLabel}>Notes</Text>
              <TextInput
                style={styles.inputMulti}
                value={draftNotes}
                onChangeText={setDraftNotes}
                placeholder="Extra details..."
                placeholderTextColor={COLORS.MUTED}
                multiline
              />

              <Text style={styles.inputLabel}>Alarm time (optional)</Text>
              <TextInput
                style={styles.input}
                value={draftAlarm}
                onChangeText={setDraftAlarm}
                placeholder="HH:MM"
                placeholderTextColor={COLORS.MUTED}
              />

              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.modalGhostBtn} onPress={closeEditor}>
                  <Text style={styles.modalGhostText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.modalSaveBtn} onPress={saveItem}>
                  <Text style={styles.modalSaveText}>
                    {editingId ? "Save Changes" : "Add Task"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      <CalendarPickerModal
        visible={quickCalendarOpen}
        valueDateKey={quickDateKey}
        title="Choose Date"
        onClose={() => setQuickCalendarOpen(false)}
        onConfirm={(nextKey) => {
          setQuickCalendarOpen(false);
          selectDay(nextKey, { scroll: true });
        }}
      />

      <CalendarPickerModal
        visible={editorCalendarOpen}
        valueDateKey={draftDateKey}
        title="Choose Task Date"
        onClose={() => setEditorCalendarOpen(false)}
        onConfirm={(nextKey) => {
          setDraftDateKey(nextKey);
          setEditorCalendarOpen(false);
        }}
      />

      {/* Move-to-day overlay */}
      <Modal
        visible={!!movingItem}
        transparent
        animationType="slide"
        onRequestClose={() => setMovingItem(null)}
      >
        <View style={styles.moveOverlayBackdrop}>
          <View style={styles.moveOverlaySheet}>
            <View style={styles.moveOverlayHandle} />
            <Text style={styles.moveOverlayTitle}>Move "{movingItem?.item?.title}"</Text>
            <Text style={styles.moveOverlaySub}>Choose a new day</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.moveDayRow}>
              {days.slice(0, 14).map((day) => {
                const isSrc = day.key === movingItem?.sourceKey;
                return (
                  <TouchableOpacity
                    key={day.key}
                    style={[styles.moveDayChip, isSrc && styles.moveDayChipSrc]}
                    onPress={() => moveItemToDay(movingItem.item.id, day.key)}
                    activeOpacity={0.75}
                    disabled={isSrc}
                  >
                    <Text style={[styles.moveDayChipTop, isSrc && styles.moveDayChipTopSrc]}>{day.dayShort}</Text>
                    <Text style={[styles.moveDayChipNum, isSrc && styles.moveDayChipNumSrc]}>{day.dateNum}</Text>
                    <Text style={styles.moveDayChipMon}>{day.monthShort}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity style={styles.moveCancelBtn} onPress={() => setMovingItem(null)}>
              <Text style={styles.moveCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.BG,
  },
  innerWrap: {
    flex: 1,
    paddingHorizontal: 12,
    paddingTop: 2,
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: COLORS.BG,
    justifyContent: "center",
    alignItems: "center",
  },

  headerWrap: {
    paddingBottom: 8,
  },
  listWrap: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
  },

  headerCard: {
    backgroundColor: COLORS.CARD,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 24,
    padding: 18,
  },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 14,
  },
  headerTitle: {
    color: COLORS.TEXT,
    fontSize: 25,
    fontWeight: "900",
  },
  headerSub: {
    color: COLORS.MUTED,
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
    maxWidth: 255,
  },
  todayBtn: {
    backgroundColor: COLORS.ACCENT_SOFT,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.35)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  todayBtnText: {
    color: COLORS.ACCENT,
    fontWeight: "800",
    fontSize: 13,
  },

  summaryStrip: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  summaryTile: {
    flex: 1,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
  },
  summaryTileValue: {
    color: COLORS.TEXT,
    fontSize: 18,
    fontWeight: "900",
  },
  summaryTileLabel: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "800",
    marginTop: 3,
    textTransform: "uppercase",
  },
  focusCard: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  focusCardLabel: {
    color: COLORS.ACCENT,
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  focusCardText: {
    color: COLORS.TEXT,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "700",
  },
  focusMetaRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
  },
  focusMetaChip: {
    flex: 1,
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  focusMetaChipAlarm: {
    borderColor: "rgba(167,139,250,0.35)",
    backgroundColor: "rgba(167,139,250,0.08)",
  },
  focusMetaLabel: {
    color: COLORS.MUTED,
    fontSize: 10,
    fontWeight: "900",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  focusMetaValue: {
    color: COLORS.TEXT,
    fontSize: 13,
    fontWeight: "900",
  },
  focusMetaValueAlarm: {
    color: COLORS.PURPLE,
  },
  filterScroll: {
    marginBottom: 12,
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  filterChip: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  filterChipActive: {
    borderColor: COLORS.ACCENT,
    backgroundColor: COLORS.ACCENT_SOFT,
  },
  filterChipText: {
    color: COLORS.TEXT,
    fontSize: 12,
    fontWeight: "800",
  },
  filterChipTextActive: {
    color: COLORS.ACCENT,
  },
  templateRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  templateChip: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  templateChipText: {
    color: COLORS.TEXT,
    fontSize: 12,
    fontWeight: "800",
  },
  quickAddShell: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 18,
    overflow: "hidden",
  },
  quickAddHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  quickAddHeaderOpen: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.STROKE,
  },
  quickAddHeaderTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  quickAddTitle: {
    color: COLORS.TEXT,
    fontSize: 16,
    fontWeight: "900",
  },
  quickAddSub: {
    color: COLORS.MUTED,
    fontSize: 12,
    marginTop: 4,
    lineHeight: 17,
  },
  quickAddToggleBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
  },
  quickAddToggleText: {
    color: COLORS.ACCENT,
    fontSize: 22,
    fontWeight: "900",
    lineHeight: 24,
  },
  quickAddBody: {
    padding: 14,
  },
  quickError: {
    color: COLORS.RED,
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 8,
  },
  quickInput: {
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    color: COLORS.TEXT,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 10,
  },
  quickActionRow: {
    flexDirection: "row",
    alignItems: "stretch",
  },
  quickDateBtn: {
    flex: 1,
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginRight: 10,
    justifyContent: "center",
  },
  quickDateBtnLabel: {
    color: COLORS.MUTED,
    fontSize: 10,
    fontWeight: "900",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  quickDateBtnText: {
    color: COLORS.TEXT,
    fontSize: 13,
    fontWeight: "800",
  },
  quickGhostBtn: {
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    marginRight: 10,
  },
  quickGhostBtnText: {
    color: COLORS.MUTED,
    fontWeight: "800",
    fontSize: 13,
  },
  quickSaveBtn: {
    minWidth: 90,
    backgroundColor: COLORS.ACCENT,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  quickSaveBtnText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 14,
  },

  monthDivider: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.7,
    marginBottom: 8,
    marginTop: 6,
    paddingHorizontal: 4,
  },

  dayRowCard: {
    backgroundColor: COLORS.CARD,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 22,
    padding: 14,
    marginBottom: 12,
  },
  dayRowCardToday: {
    borderColor: "rgba(59,130,246,0.40)",
  },
  dayRowCardSelected: {
    borderColor: COLORS.ACCENT,
    backgroundColor: "#0C1628",
  },

  dayRowHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  dayMainTap: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  dayBadge: {
    width: 74,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 18,
    paddingVertical: 10,
    alignItems: "center",
    marginRight: 12,
  },
  dayBadgeSelected: {
    borderColor: COLORS.ACCENT,
    backgroundColor: "rgba(59,130,246,0.15)",
  },
  dayBadgeTop: {
    color: COLORS.MUTED,
    fontSize: 10,
    fontWeight: "900",
    marginBottom: 4,
  },
  dayBadgeTopSelected: {
    color: "#CFE0FF",
  },
  dayBadgeNum: {
    color: COLORS.TEXT,
    fontSize: 24,
    fontWeight: "900",
    lineHeight: 28,
  },
  dayBadgeNumSelected: {
    color: "#FFFFFF",
  },
  dayBadgeMonth: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "800",
    marginTop: 3,
  },
  dayBadgeMonthSelected: {
    color: "#CFE0FF",
  },

  dayTitle: {
    color: COLORS.TEXT,
    fontSize: 18,
    fontWeight: "900",
  },
  dayTitleSelected: {
    color: "#FFFFFF",
  },
  daySub: {
    color: COLORS.MUTED,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 4,
  },
  daySubSelected: {
    color: "#B9D4FF",
  },

  addBtn: {
    backgroundColor: COLORS.ACCENT,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    marginLeft: 12,
  },
  addBtnSelected: {
    backgroundColor: "#4A8AF8",
  },
  addBtnText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 13,
  },

  emptyDayState: {
    marginTop: 12,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 14,
  },
  emptyDayText: {
    color: COLORS.MUTED,
    fontSize: 13,
    fontWeight: "700",
  },

  taskStack: {
    marginTop: 12,
  },
  taskCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderLeftWidth: 3,
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
  },
  taskTimeRail: {
    width: 76,
    alignItems: "flex-start",
    marginRight: 10,
    paddingTop: 2,
  },
  taskTimeText: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "900",
  },
  taskTimeTextOn: {
    color: COLORS.AMBER,
  },
  taskTimeTextDone: {
    color: COLORS.MUTED,
  },
  taskTimeLine: {
    width: 2,
    height: 26,
    borderRadius: 99,
    backgroundColor: COLORS.STROKE,
    marginTop: 6,
    marginLeft: 2,
  },
  taskTimeLineOn: {
    backgroundColor: COLORS.AMBER,
  },
  taskTimeLineDone: {
    backgroundColor: COLORS.MUTED,
  },

  checkBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: COLORS.MUTED,
    marginRight: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  checkBtnDone: {
    backgroundColor: COLORS.GREEN,
    borderColor: COLORS.GREEN,
  },
  checkMark: {
    color: "#032412",
    fontSize: 15,
    fontWeight: "900",
  },

  taskTitleTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  taskTitle: {
    color: COLORS.TEXT,
    fontSize: 15,
    fontWeight: "800",
    flex: 1,
  },
  taskTitleDone: {
    color: COLORS.MUTED,
    textDecorationLine: "line-through",
  },
  taskTypePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  taskTypePillText: {
    fontSize: 10,
    fontWeight: "900",
  },
  taskNotes: {
    color: COLORS.MUTED,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
  },

  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    marginTop: 10,
  },
  metaPill: {
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
    marginBottom: 6,
  },
  metaPillAlarm: {
    borderColor: "rgba(245,158,11,0.30)",
  },
  metaPillText: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "800",
  },

  actionsCol: {
    marginLeft: 12,
  },
  actionBtn: {
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  actionText: {
    color: COLORS.TEXT,
    fontSize: 12,
    fontWeight: "800",
  },
  deleteBtn: {
    borderColor: "rgba(248,113,113,0.28)",
  },
  deleteText: {
    color: COLORS.RED,
  },

  modalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.82)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: COLORS.CARD,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  modalTitle: {
    color: COLORS.TEXT,
    fontSize: 22,
    fontWeight: "900",
  },
  modalSub: {
    color: COLORS.MUTED,
    fontSize: 13,
    marginTop: 6,
    marginBottom: 14,
    fontWeight: "700",
  },
  errorText: {
    color: COLORS.RED,
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 10,
  },

  inputLabel: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
    marginTop: 10,
  },
  input: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    color: COLORS.TEXT,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    fontWeight: "700",
  },
  inputMulti: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    color: COLORS.TEXT,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    fontWeight: "700",
    minHeight: 92,
    textAlignVertical: "top",
  },
  dateFieldBtn: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  dateFieldBtnLabel: {
    color: COLORS.MUTED,
    fontSize: 10,
    fontWeight: "900",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  dateFieldBtnText: {
    color: COLORS.TEXT,
    fontSize: 14,
    fontWeight: "800",
  },

  modalActions: {
    flexDirection: "row",
    marginTop: 18,
  },
  modalGhostBtn: {
    flex: 1,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: "center",
    marginRight: 10,
  },
  modalGhostText: {
    color: COLORS.MUTED,
    fontWeight: "800",
    fontSize: 14,
  },
  modalSaveBtn: {
    flex: 1,
    backgroundColor: COLORS.ACCENT,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: "center",
  },
  modalSaveText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 14,
  },

  inlineAddBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
    borderStyle: "dashed",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  inlineAddBtnText: {
    color: COLORS.ACCENT,
    fontWeight: "800",
    fontSize: 13,
  },

  focusedTaskCard: {
    borderColor: COLORS.ACCENT,
    shadowColor: COLORS.ACCENT,
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 3,
  },

  calendarOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.78)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  calendarCard: {
    width: "100%",
    maxWidth: 430,
    backgroundColor: COLORS.CARD,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 24,
    padding: 16,
  },
  calendarTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 14,
  },
  calendarTitle: {
    color: COLORS.TEXT,
    fontSize: 20,
    fontWeight: "900",
  },
  calendarSelectedLabel: {
    color: COLORS.MUTED,
    fontSize: 13,
    marginTop: 4,
    fontWeight: "700",
  },
  calendarCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 12,
  },
  calendarCloseText: {
    color: COLORS.TEXT,
    fontWeight: "900",
    fontSize: 14,
  },
  calendarMonthBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  calendarNavBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    alignItems: "center",
    justifyContent: "center",
  },
  calendarNavBtnDisabled: {
    opacity: 0.35,
  },
  calendarNavText: {
    color: COLORS.TEXT,
    fontSize: 22,
    fontWeight: "800",
    lineHeight: 24,
  },
  calendarNavTextDisabled: {
    color: COLORS.MUTED,
  },
  calendarJumpWrap: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  calendarJumpBtn: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginHorizontal: 4,
  },
  calendarJumpBtnActive: {
    borderColor: COLORS.ACCENT,
    backgroundColor: COLORS.ACCENT_SOFT,
  },
  calendarJumpBtnText: {
    color: COLORS.TEXT,
    fontSize: 14,
    fontWeight: "800",
  },
  jumpPanel: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
  },
  jumpPanelTitle: {
    color: COLORS.MUTED,
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    marginBottom: 10,
  },
  monthGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  monthCell: {
    width: "25%",
    padding: 6,
  },
  monthCellText: {
    textAlign: "center",
    color: COLORS.TEXT,
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    paddingVertical: 12,
    fontWeight: "800",
    fontSize: 13,
  },
  monthCellTextActive: {
    backgroundColor: COLORS.ACCENT,
    borderColor: COLORS.ACCENT,
    color: "#fff",
  },
  monthCellTextDisabled: {
    backgroundColor: COLORS.CARD2,
    borderColor: COLORS.STROKE,
    color: COLORS.MUTED,
    opacity: 0.35,
  },
  yearScroll: {
    maxHeight: 220,
  },
  yearGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  yearCell: {
    width: "33.3333%",
    padding: 6,
  },
  yearCellText: {
    textAlign: "center",
    color: COLORS.TEXT,
    backgroundColor: COLORS.CARD3,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 12,
    paddingVertical: 12,
    fontWeight: "800",
    fontSize: 13,
  },
  yearCellTextActive: {
    backgroundColor: COLORS.ACCENT,
    borderColor: COLORS.ACCENT,
    color: "#fff",
  },
  calendarWeekHeaderRow: {
    flexDirection: "row",
    marginBottom: 8,
  },
  calendarWeekHeaderText: {
    flex: 1,
    textAlign: "center",
    color: COLORS.MUTED,
    fontSize: 12,
    fontWeight: "900",
  },
  calendarGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  calendarDayCell: {
    width: "14.2857%",
    aspectRatio: 1,
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  calendarDayCellOutside: {
    opacity: 0.35,
  },
  calendarDayCellToday: {
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.45)",
    backgroundColor: "rgba(59,130,246,0.08)",
  },
  calendarDayCellSelected: {
    backgroundColor: COLORS.ACCENT,
  },
  calendarDayCellDisabled: {
    opacity: 0.25,
  },
  calendarDayText: {
    color: COLORS.TEXT,
    fontSize: 15,
    fontWeight: "800",
  },
  calendarDayTextOutside: {
    color: COLORS.MUTED,
  },
  calendarDayTextToday: {
    color: "#B9D4FF",
  },
  calendarDayTextSelected: {
    color: "#FFFFFF",
    fontWeight: "900",
  },
  calendarDayTextDisabled: {
    color: COLORS.MUTED,
  },
  calendarFooter: {
    flexDirection: "row",
    marginTop: 16,
  },
  calendarFooterGhostBtn: {
    flex: 1,
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginRight: 10,
  },
  calendarFooterGhostText: {
    color: COLORS.MUTED,
    fontWeight: "800",
    fontSize: 14,
  },
  calendarFooterPrimaryBtn: {
    flex: 1,
    backgroundColor: COLORS.ACCENT,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
  },
  calendarFooterPrimaryText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 14,
  },
  dragHandle: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
    opacity: 0.35,
  },
  dragHandleText: {
    color: COLORS.MUTED,
    fontSize: 16,
  },
  moveOverlayBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "flex-end",
  },
  moveOverlaySheet: {
    backgroundColor: COLORS.CARD,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 20,
    paddingBottom: 36,
    borderTopWidth: 1,
    borderColor: COLORS.STROKE,
  },
  moveOverlayHandle: {
    width: 40,
    height: 4,
    backgroundColor: COLORS.STROKE,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 18,
  },
  moveOverlayTitle: {
    color: COLORS.TEXT,
    fontSize: 17,
    fontWeight: "900",
    marginBottom: 4,
  },
  moveOverlaySub: {
    color: COLORS.MUTED,
    fontSize: 13,
    marginBottom: 16,
  },
  moveDayRow: {
    gap: 10,
    paddingRight: 8,
    paddingBottom: 4,
  },
  moveDayChip: {
    backgroundColor: COLORS.CARD2,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: "center",
    minWidth: 62,
  },
  moveDayChipSrc: {
    borderColor: COLORS.MUTED,
    opacity: 0.4,
  },
  moveDayChipTop: {
    color: COLORS.MUTED,
    fontSize: 10,
    fontWeight: "800",
    marginBottom: 2,
  },
  moveDayChipTopSrc: {
    color: COLORS.ACCENT,
  },
  moveDayChipNum: {
    color: COLORS.TEXT,
    fontSize: 22,
    fontWeight: "900",
    lineHeight: 26,
  },
  moveDayChipNumSrc: {
    color: COLORS.ACCENT,
  },
  moveDayChipMon: {
    color: COLORS.MUTED,
    fontSize: 10,
    fontWeight: "700",
    marginTop: 2,
  },
  moveCancelBtn: {
    marginTop: 18,
    alignItems: "center",
    paddingVertical: 14,
    backgroundColor: COLORS.CARD2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.STROKE,
  },
  moveCancelText: {
    color: COLORS.MUTED,
    fontSize: 14,
    fontWeight: "800",
  },
});