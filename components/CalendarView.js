import { useEffect, useMemo, useRef } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useTheme } from '../contexts/ThemeContext';

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function toDate(value) {
  if (value instanceof Date) return new Date(value);
  if (typeof value === "string" && value.trim()) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date, amount) {
  const d = new Date(date);
  d.setDate(d.getDate() + amount);
  return d;
}

function formatDateKey(date) {
  const d = startOfDay(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function getStartOfWeek(date) {
  const d = startOfDay(date);
  const day = d.getDay(); // 0 = Sunday
  const diff = (day + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - diff);
  return d;
}

function getStartOfMonthGrid(date) {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  return getStartOfWeek(first);
}

function isSameDay(a, b) {
  return formatDateKey(a) === formatDateKey(b);
}

function buildMarkedLookup(markedDates) {
  if (!markedDates) return {};

  if (Array.isArray(markedDates)) {
    return markedDates.reduce((acc, value) => {
      const key = cleanText(value);
      if (key) acc[key] = { hasItems: true };
      return acc;
    }, {});
  }

  if (typeof markedDates === "object") {
    return Object.keys(markedDates).reduce((acc, key) => {
      const value = markedDates[key];
      if (value === true) {
        acc[key] = { hasItems: true };
      } else if (value && typeof value === "object") {
        acc[key] = {
          hasItems: !!value.hasItems || !!value.count || !!value.completedCount,
          count: Number.isFinite(Number(value.count)) ? Number(value.count) : 0,
          completedCount: Number.isFinite(Number(value.completedCount))
            ? Number(value.completedCount)
            : 0,
        };
      }
      return acc;
    }, {});
  }

  return {};
}

function monthTitle(date) {
  return date.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
}

export default function CalendarView({
  selectedDate,
  onSelectDate,
  markedDates = {},
  mode = "week", // "week" | "month"
  weeksToShow = 1,
  focusDateKey = "",
  showHeader = true,
  compact = false,
  accentColor,
}) {
  const { theme } = useTheme();
  const resolvedAccent = accentColor ?? theme.accent;
  const BG = theme.bg;
  const CARD = theme.card;
  const BORDER = theme.border;
  const TEXT = theme.text;
  const MUTED = theme.muted;
  const SUCCESS = theme.green;
  const TODAY = theme.orange;

  const scrollRef = useRef(null);

  const selected = useMemo(() => startOfDay(toDate(selectedDate)), [selectedDate]);
  const today = useMemo(() => startOfDay(new Date()), []);
  const selectedKey = formatDateKey(selected);
  const todayKey = formatDateKey(today);
  const marks = useMemo(() => buildMarkedLookup(markedDates), [markedDates]);

  const days = useMemo(() => {
    if (mode === "month") {
      const start = getStartOfMonthGrid(selected);
      const list = [];
      for (let i = 0; i < 42; i += 1) {
        list.push(addDays(start, i));
      }
      return list;
    }

    const start = getStartOfWeek(selected);
    const totalDays = Math.max(1, Number(weeksToShow) || 1) * 7;
    const list = [];
    for (let i = 0; i < totalDays; i += 1) {
      list.push(addDays(start, i));
    }
    return list;
  }, [mode, selected, weeksToShow]);

  useEffect(() => {
    if (!focusDateKey || mode !== "week" || !scrollRef.current) return;

    const targetIndex = days.findIndex((d) => formatDateKey(d) === focusDateKey);
    if (targetIndex < 0) return;

    const pillWidth = compact ? 60 : 68;
    const spacing = 8;
    const x = targetIndex * (pillWidth + spacing);

    setTimeout(() => {
      scrollRef.current?.scrollTo({ x, animated: true });
    }, 80);
  }, [focusDateKey, mode, days, compact]);

  const handleSelect = (date) => {
    onSelectDate?.(startOfDay(date));
  };

  const styles = useMemo(() => StyleSheet.create({
    wrapper: { backgroundColor: BG },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      marginBottom: 10,
      paddingHorizontal: 2,
    },
    headerTitle: { color: TEXT, fontSize: 16, fontWeight: "800" },
    headerSub: { color: MUTED, fontSize: 12, fontWeight: "600" },
    weekContent: { paddingVertical: 4 },
    dayPill: {
      width: 68,
      paddingVertical: 8,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: BORDER,
      backgroundColor: CARD,
      alignItems: "center",
      marginRight: 8,
    },
    dayPillCompact: { width: 60, paddingVertical: 6 },
    dayPillActive: { shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
    dayName: { color: MUTED, fontSize: 10, fontWeight: "700" },
    dayNameActive: { color: TEXT },
    numberRow: { marginTop: 4, minHeight: 24, justifyContent: "center" },
    dayNumber: { color: TEXT, fontSize: 18, fontWeight: "800" },
    dayNumberActive: { color: "#ffffff" },
    dayNumberToday: { color: TODAY },
    metaRow: {
      marginTop: 4,
      minHeight: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
    },
    dayDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: BORDER },
    dayDotActive: { backgroundColor: resolvedAccent },
    dayDotCompleted: { backgroundColor: SUCCESS },
    dayCount: { color: MUTED, fontSize: 10, fontWeight: "700", marginLeft: 4 },
    weekdayHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 8,
      paddingHorizontal: 2,
    },
    weekdayLabel: { flex: 1, textAlign: "center", color: MUTED, fontSize: 10, fontWeight: "700" },
    monthGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
    monthCell: {
      width: "13.4%",
      aspectRatio: 1,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: BORDER,
      backgroundColor: CARD,
      marginBottom: 8,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 4,
    },
    monthCellActive: { shadowOpacity: 0.28, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
    monthCellText: { color: TEXT, fontSize: 14, fontWeight: "700" },
    monthCellTextActive: { color: "#ffffff" },
    monthCellTextOutside: { color: MUTED },
    monthCellMeta: { marginTop: 4, minHeight: 12, flexDirection: "row", alignItems: "center" },
    monthCellCount: { color: MUTED, fontSize: 9, fontWeight: "700", marginLeft: 3 },
  }), [theme, resolvedAccent]);

  const renderDayPill = (date) => {
    const key = formatDateKey(date);
    const isSelected = key === selectedKey;
    const isToday = key === todayKey;
    const mark = marks[key] || {};
    const hasItems = !!mark.hasItems;
    const count = Number(mark.count) || 0;
    const completedCount = Number(mark.completedCount) || 0;

    return (
      <TouchableOpacity
        key={key}
        style={[
          styles.dayPill,
          compact && styles.dayPillCompact,
          isSelected && { borderColor: resolvedAccent, shadowColor: resolvedAccent },
          isSelected && styles.dayPillActive,
        ]}
        activeOpacity={0.85}
        onPress={() => handleSelect(date)}
      >
        <Text style={[styles.dayName, isSelected && styles.dayNameActive]}>
          {date
            .toLocaleDateString(undefined, { weekday: "short" })
            .toUpperCase()}
        </Text>

        <View style={styles.numberRow}>
          <Text
            style={[
              styles.dayNumber,
              isSelected && styles.dayNumberActive,
              isToday && !isSelected && styles.dayNumberToday,
            ]}
          >
            {date.getDate()}
          </Text>
        </View>

        <View style={styles.metaRow}>
          <View
            style={[
              styles.dayDot,
              hasItems && styles.dayDotActive,
              completedCount > 0 && styles.dayDotCompleted,
              hasItems && { backgroundColor: resolvedAccent },
              completedCount > 0 && { backgroundColor: SUCCESS },
            ]}
          />
          {(count > 0 || completedCount > 0) && (
            <Text style={styles.dayCount}>{completedCount || count}</Text>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  if (mode === "month") {
    const monthDays = days;
    const selectedMonth = selected.getMonth();

    return (
      <View style={styles.wrapper}>
        {showHeader && (
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>{monthTitle(selected)}</Text>
            <Text style={styles.headerSub}>Tap a day</Text>
          </View>
        )}

        <View style={styles.weekdayHeader}>
          {["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((label) => (
            <Text key={label} style={styles.weekdayLabel}>
              {label}
            </Text>
          ))}
        </View>

        <View style={styles.monthGrid}>
          {monthDays.map((date) => {
            const key = formatDateKey(date);
            const isSelected = key === selectedKey;
            const isToday = key === todayKey;
            const isOutsideMonth = date.getMonth() !== selectedMonth;
            const mark = marks[key] || {};
            const hasItems = !!mark.hasItems;
            const count = Number(mark.count) || 0;
            const completedCount = Number(mark.completedCount) || 0;

            return (
              <TouchableOpacity
                key={key}
                style={[
                  styles.monthCell,
                  isSelected && { borderColor: resolvedAccent },
                  isSelected && styles.monthCellActive,
                ]}
                onPress={() => handleSelect(date)}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.monthCellText,
                    isSelected && styles.monthCellTextActive,
                    isToday && !isSelected && styles.dayNumberToday,
                    isOutsideMonth && styles.monthCellTextOutside,
                  ]}
                >
                  {date.getDate()}
                </Text>

                <View style={styles.monthCellMeta}>
                  <View
                    style={[
                      styles.dayDot,
                      hasItems && { backgroundColor: resolvedAccent },
                      completedCount > 0 && { backgroundColor: SUCCESS },
                    ]}
                  />
                  {(count > 0 || completedCount > 0) && (
                    <Text style={styles.monthCellCount}>
                      {completedCount || count}
                    </Text>
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      {showHeader && (
        <View style={styles.headerRow}>
          <Text style={styles.headerTitle}>{monthTitle(selected)}</Text>
          <Text style={styles.headerSub}>Week view</Text>
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.weekContent}
      >
        {days.map(renderDayPill)}
      </ScrollView>
    </View>
  );
}

