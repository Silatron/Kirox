import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppState,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  Vibration,
  View,
} from "react-native";
import { requestPermissions, scheduleImmediate } from "../lib/notificationService";
import BackButton from "./BackButton";

const BG = "#070C12";
const PANEL = "#0B1622";
const CARD = "#0B1420";
const BORDER = "#172334";
const TEXT = "#EAF2FF";
const MUTED = "#5F7694";
const ACCENT = "#1f6feb";
const GREEN = "#34D399";
const DANGER = "#ef4444";
const AMBER = "#F59E0B";

export const ALARMS_KEY = "planner_alarms_v2";
const CLOCK_RUNTIME_KEY = "clock_runtime_v2";
const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const WEEKDAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

function pad2(n) {
  return String(Math.max(0, Number(n) || 0)).padStart(2, "0");
}

function formatDateKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function keyToDate(key) {
  const [y, m, d] = String(key || "")
    .split("-")
    .map((x) => parseInt(x, 10));
  return new Date(y || 2000, (m || 1) - 1, d || 1);
}

function monthLabel(d) {
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function addMonths(date, n) {
  return new Date(date.getFullYear(), date.getMonth() + n, 1);
}

function buildMonthGrid(monthDate) {
  const first = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
  const last = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);
  const monIndex = (jsDay) => (jsDay + 6) % 7;

  const start = new Date(first);
  start.setDate(first.getDate() - monIndex(first.getDay()));

  const end = new Date(last);
  end.setDate(last.getDate() + (6 - monIndex(last.getDay())));

  const weeks = [];
  const cursor = new Date(start);

  while (cursor <= end) {
    const week = [];
    for (let i = 0; i < 7; i += 1) {
      week.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }

  return weeks;
}

function normalizeAlarm(raw) {
  const repeatMode = ["once", "daily", "weekly"].includes(raw?.repeatMode)
    ? raw.repeatMode
    : "once";

  const weeklyDays = Array.isArray(raw?.weeklyDays)
    ? raw.weeklyDays.filter((d) => WEEKDAYS.includes(d))
    : [];

  return {
    id: String(raw?.id || Date.now()),
    label: String(raw?.label || "Alarm").trim() || "Alarm",
    hour: Math.max(0, Math.min(23, parseInt(raw?.hour, 10) || 0)),
    minute: Math.max(0, Math.min(59, parseInt(raw?.minute, 10) || 0)),
    enabled: raw?.enabled !== false,
    repeatMode,
    dateKey: repeatMode === "once" ? String(raw?.dateKey || formatDateKey(new Date())) : null,
    weeklyDays: repeatMode === "weekly" ? weeklyDays : [],
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

function formatStopwatch(ms) {
  const safe = Math.max(0, Math.floor(ms || 0));
  const m = Math.floor(safe / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const ds = Math.floor((safe % 1000) / 10);
  return `${pad2(m)}:${pad2(s)}.${pad2(ds)}`;
}

function formatTimer(totalSec) {
  const t = Math.max(0, Math.floor(totalSec || 0));
  const hh = Math.floor(t / 3600);
  const mm = Math.floor((t % 3600) / 60);
  const ss = t % 60;
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

function normalizeRuntime(raw) {
  const safe = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const timer = safe.timer && typeof safe.timer === "object" ? safe.timer : {};
  const stopwatch = safe.stopwatch && typeof safe.stopwatch === "object" ? safe.stopwatch : {};

  return {
    timer: {
      presetH: Math.max(0, Math.min(23, parseInt(timer.presetH, 10) || 0)),
      presetM: Math.max(0, Math.min(59, parseInt(timer.presetM, 10) || 5)),
      presetS: Math.max(0, Math.min(59, parseInt(timer.presetS, 10) || 0)),
      running: !!timer.running,
      endAtMs: Number.isFinite(Number(timer.endAtMs)) ? Number(timer.endAtMs) : null,
      remainingSec: Math.max(0, parseInt(timer.remainingSec, 10) || 0),
      finishedAtMs: Number.isFinite(Number(timer.finishedAtMs)) ? Number(timer.finishedAtMs) : null,
    },
    stopwatch: {
      running: !!stopwatch.running,
      startedAtMs: Number.isFinite(Number(stopwatch.startedAtMs))
        ? Number(stopwatch.startedAtMs)
        : null,
      accumulatedMs: Math.max(
        0,
        Number.isFinite(Number(stopwatch.accumulatedMs))
          ? Number(stopwatch.accumulatedMs)
          : 0
      ),
      laps: Array.isArray(stopwatch.laps)
        ? stopwatch.laps.map((x) => Math.max(0, Number(x) || 0))
        : [],
    },
  };
}

async function notifyWithSound(title, body) {
  await scheduleImmediate({ title, body });
}

async function loadJson(key, fallback) {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function saveJson(key, value) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

// Legacy keys that may hold alarm data from earlier versions of the app.
const LEGACY_ALARM_KEYS = [
  "kirox_alarms_v1",
  "kirox_clock_alarms_v1",
  "KIROX_CLOCK_ALARMS_V1",
  "clock_alarms",
  "KIROX_CLOCK_STATE_V1",
];

async function migrateAlarms() {
  for (const key of LEGACY_ALARM_KEYS) {
    try {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.alarms)
        ? parsed.alarms
        : Array.isArray(parsed?.items)
        ? parsed.items
        : null;
      if (arr && arr.length) {
        await saveJson(ALARMS_KEY, arr.map(normalizeAlarm));
        // Clean up all legacy keys once migrated
        await Promise.all(LEGACY_ALARM_KEYS.map((k) => AsyncStorage.removeItem(k)));
        return arr.map(normalizeAlarm);
      }
    } catch {}
  }
  return null;
}

async function loadAlarms() {
  const parsed = await loadJson(ALARMS_KEY, null);
  if (Array.isArray(parsed) && parsed.length) {
    return parsed.map(normalizeAlarm);
  }
  // No alarms in canonical key — check if a migration is needed
  const migrated = await migrateAlarms();
  if (migrated) return migrated;
  return [];
}

async function saveAlarms(list) {
  const next = (Array.isArray(list) ? list : [])
    .map(normalizeAlarm)
    .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  await saveJson(ALARMS_KEY, next);
  return next;
}

async function loadRuntime() {
  const parsed = await loadJson(CLOCK_RUNTIME_KEY, null);
  const state = normalizeRuntime(parsed);

  if (state.timer.running && state.timer.endAtMs && Date.now() >= state.timer.endAtMs) {
    return {
      ...state,
      timer: {
        ...state.timer,
        running: false,
        endAtMs: null,
        remainingSec: 0,
        finishedAtMs: state.timer.endAtMs,
      },
    };
  }

  return state;
}

async function saveRuntime(runtime) {
  await saveJson(CLOCK_RUNTIME_KEY, normalizeRuntime(runtime));
}

function isAlarmDue(alarm, now) {
  if (!alarm?.enabled) return false;
  if (Number(alarm.hour) !== now.getHours() || Number(alarm.minute) !== now.getMinutes()) {
    return false;
  }

  if (alarm.repeatMode === "daily") return true;

  if (alarm.repeatMode === "weekly") {
    const jsDay = now.getDay();
    const code =
      jsDay === 0
        ? "SUN"
        : jsDay === 1
        ? "MON"
        : jsDay === 2
        ? "TUE"
        : jsDay === 3
        ? "WED"
        : jsDay === 4
        ? "THU"
        : jsDay === 5
        ? "FRI"
        : "SAT";

    return Array.isArray(alarm.weeklyDays) && alarm.weeklyDays.includes(code);
  }

  return alarm.dateKey === formatDateKey(now);
}

function WeekdayIndicator({ alarm }) {
  if (alarm.repeatMode === "once") {
    return <Text style={styles.wdTextOneOff}>{alarm.dateKey || "One-off"}</Text>;
  }

  if (alarm.repeatMode === "daily") {
    return <Text style={styles.wdTextDaily}>Every day</Text>;
  }

  return (
    <View style={styles.wdRowContainer}>
      {WEEKDAYS.map((d, i) => {
        const active = (alarm.weeklyDays || []).includes(d);
        return (
          <Text key={d} style={[styles.wdLetter, active && styles.wdLetterActive]}>
            {WEEKDAY_LETTERS[i]}
          </Text>
        );
      })}
    </View>
  );
}

function MonthGrid({ monthDate, selectedKey, onPick }) {
  const weeks = buildMonthGrid(monthDate);
  const curMonth = monthDate.getMonth();
  const todayKey = formatDateKey(new Date());

  return (
    <View>
      <View style={styles.calHeaderRow}>
        {WEEKDAYS.map((l) => (
          <Text key={l} style={styles.calDow}>
            {l}
          </Text>
        ))}
      </View>

      {weeks.map((week, wi) => (
        <View key={`wk_${wi}`} style={styles.calWeekRow}>
          {week.map((dd) => {
            const dk = formatDateKey(dd);
            const inMonth = dd.getMonth() === curMonth;
            const isSel = dk === selectedKey;
            const isToday = dk === todayKey;

            return (
              <TouchableOpacity
                key={dk}
                style={[
                  styles.calCell,
                  !inMonth && styles.calCellOff,
                  isSel && styles.calCellSel,
                  isToday && styles.calCellToday,
                ]}
                onPress={() => onPick(dk)}
              >
                <Text
                  style={[
                    styles.calCellText,
                    !inMonth && styles.calCellTextOff,
                    isSel && styles.calCellTextSel,
                    isToday && styles.calCellTextToday,
                  ]}
                >
                  {dd.getDate()}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function AlarmSection({ alarms, onSaveAlarms }) {
  const todayKey = useMemo(() => formatDateKey(new Date()), []);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [label, setLabel] = useState("");
  const [hour, setHour] = useState(6);
  const [minute, setMinute] = useState(0);
  const [repeatMode, setRepeatMode] = useState("once");
  const [dateKey, setDateKey] = useState(todayKey);
  const [weeklyDays, setWeeklyDays] = useState(["MON", "TUE", "WED", "THU", "FRI"]);
  const [calOpen, setCalOpen] = useState(false);
  const [calMonthDate, setCalMonthDate] = useState(
    new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  );

  const sortedAlarms = useMemo(
    () => [...alarms].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)),
    [alarms]
  );

  const openEditor = (alarm = null) => {
    setEditingId(alarm ? alarm.id : null);
    setLabel(alarm ? alarm.label : "");
    setHour(alarm ? alarm.hour : 6);
    setMinute(alarm ? alarm.minute : 0);
    setRepeatMode(alarm ? alarm.repeatMode : "once");
    setDateKey(alarm?.dateKey || todayKey);
    setWeeklyDays(alarm?.weeklyDays || ["MON", "TUE", "WED", "THU", "FRI"]);
    setModalVisible(true);
  };

  const handleSave = async () => {
    const nextAlarm = normalizeAlarm({
      id: editingId || String(Date.now()),
      label: label.trim() || "Alarm",
      hour,
      minute,
      enabled: true,
      repeatMode,
      dateKey: repeatMode === "once" ? dateKey : null,
      weeklyDays: repeatMode === "weekly" ? weeklyDays : [],
      updatedAt: new Date().toISOString(),
    });

    const next = editingId
      ? alarms.map((a) => (a.id === editingId ? nextAlarm : a))
      : [...alarms, nextAlarm];

    await onSaveAlarms(next);
    setModalVisible(false);
  };

  const handleDelete = async (id) => {
    await onSaveAlarms(alarms.filter((a) => a.id !== id));
    setModalVisible(false);
  };

  const toggleEnabled = async (id, enabled) => {
    await onSaveAlarms(alarms.map((a) => (a.id === id ? { ...a, enabled } : a)));
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>Alarms</Text>
        <TouchableOpacity style={styles.addBtn} onPress={() => openEditor(null)}>
          <Text style={styles.addBtnText}>+</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 100 }}>
        {sortedAlarms.length === 0 ? <Text style={styles.empty}>No alarms set.</Text> : null}

        {sortedAlarms.map((a) => (
          <TouchableOpacity
            key={a.id}
            style={[styles.alarmCardList, !a.enabled && styles.alarmCardOff]}
            onPress={() => openEditor(a)}
          >
            <View style={styles.alarmHeader}>
              <Text style={[styles.alarmLabel, !a.enabled && styles.textOff]}>{a.label}</Text>
              <TouchableOpacity onPress={() => handleDelete(a.id)}>
                <Text style={styles.deleteIcon}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.alarmBody}>
              <Text style={[styles.alarmTimeBig, !a.enabled && styles.textOff]}>
                {pad2(a.hour)}:{pad2(a.minute)}
              </Text>
            </View>

            <View style={styles.alarmFooter}>
              <WeekdayIndicator alarm={a} />
              <Switch
                value={a.enabled !== false}
                onValueChange={(v) => toggleEnabled(a.id, v)}
                trackColor={{ true: ACCENT, false: BORDER }}
                thumbColor="#fff"
              />
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{editingId ? "Edit Alarm" : "New Alarm"}</Text>

            <View style={styles.timeRow}>
              <TouchableOpacity style={styles.timeBtn} onPress={() => setHour((h) => (h + 1) % 24)}>
                <Text style={styles.timeBtnText}>▲</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.timeBtn}
                onPress={() => setMinute((m) => (m + 5) % 60)}
              >
                <Text style={styles.timeBtnText}>▲</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.timeRow}>
              <Text style={styles.timeValue}>{pad2(hour)}</Text>
              <Text style={styles.timeSeparator}>:</Text>
              <Text style={styles.timeValue}>{pad2(minute)}</Text>
            </View>

            <View style={styles.timeRow}>
              <TouchableOpacity
                style={styles.timeBtn}
                onPress={() => setHour((h) => (h - 1 + 24) % 24)}
              >
                <Text style={styles.timeBtnText}>▼</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.timeBtn}
                onPress={() => setMinute((m) => (m - 5 + 60) % 60)}
              >
                <Text style={styles.timeBtnText}>▼</Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              value={label}
              onChangeText={setLabel}
              placeholder="Label"
              placeholderTextColor={MUTED}
            />

            <View style={styles.repeatRow}>
              {["once", "daily", "weekly"].map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[styles.repeatPill, repeatMode === m && styles.repeatPillOn]}
                  onPress={() => setRepeatMode(m)}
                >
                  <Text
                    style={[styles.repeatPillText, repeatMode === m && styles.repeatPillTextOn]}
                  >
                    {m.charAt(0).toUpperCase() + m.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {repeatMode === "once" ? (
              <TouchableOpacity style={styles.pickBtn} onPress={() => setCalOpen(true)}>
                <Text style={styles.pickBtnText}>Date: {dateKey}</Text>
              </TouchableOpacity>
            ) : null}

            {repeatMode === "weekly" ? (
              <View style={styles.weekdayRow}>
                {WEEKDAYS.map((wd) => {
                  const on = weeklyDays.includes(wd);
                  return (
                    <TouchableOpacity
                      key={wd}
                      style={[styles.wdPill, on && styles.wdPillOn]}
                      onPress={() =>
                        setWeeklyDays((prev) =>
                          prev.includes(wd) ? prev.filter((x) => x !== wd) : [...prev, wd]
                        )
                      }
                    >
                      <Text style={[styles.wdText, on && styles.wdTextOn]}>{wd}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.buttonRow}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setModalVisible(false)}>
                <Text style={styles.secondaryBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.primaryBtn} onPress={handleSave}>
                <Text style={styles.primaryBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={calOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCalOpen(false)}
      >
        <View style={styles.modalBack}>
          <View style={styles.pickerCard}>
            <View style={styles.calNav}>
              <TouchableOpacity onPress={() => setCalMonthDate(addMonths(calMonthDate, -1))}>
                <Text style={styles.calNavBtnText}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.calNavTitle}>{monthLabel(calMonthDate)}</Text>
              <TouchableOpacity onPress={() => setCalMonthDate(addMonths(calMonthDate, 1))}>
                <Text style={styles.calNavBtnText}>›</Text>
              </TouchableOpacity>
            </View>

            <MonthGrid
              monthDate={calMonthDate}
              selectedKey={dateKey}
              onPick={(dk) => {
                setDateKey(dk);
                setCalOpen(false);
              }}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

function StopwatchSection({ displayMs, running, laps, onStartStop, onLap, onReset }) {
  return (
    <View style={styles.centerStage}>
      <Text style={styles.timerBigText}>{formatStopwatch(displayMs)}</Text>

      <View style={styles.timerControls}>
        <TouchableOpacity
          style={styles.controlBtnSecondary}
          onPress={running ? onLap : onReset}
        >
          <Text style={styles.controlBtnText}>{running ? "Lap" : "Reset"}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.controlBtnPrimary, running && { backgroundColor: DANGER }]}
          onPress={onStartStop}
        >
          <Text style={styles.controlBtnText}>{running ? "Stop" : "Start"}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={{ width: "100%", marginTop: 20 }}>
        {laps.map((l, i) => (
          <View key={`lap_${i}`} style={styles.lapRow}>
            <Text style={styles.lapIndex}>Lap {laps.length - i}</Text>
            <Text style={styles.lapTime}>{formatStopwatch(l)}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function TimerSection({ timer, remainingSec, running, onSetPreset, onStartPause, onReset }) {
  return (
    <View style={styles.centerStage}>
      {remainingSec > 0 || running ? (
        <Text style={styles.timerBigText}>{formatTimer(remainingSec)}</Text>
      ) : (
        <View style={styles.pickerRow}>
          <TextInput
            style={styles.timeInput}
            value={String(timer.presetH)}
            onChangeText={(t) =>
              onSetPreset("presetH", Math.max(0, Math.min(23, parseInt(t || "0", 10) || 0)))
            }
            keyboardType="numeric"
          />
          <Text style={styles.pickerSep}>:</Text>
          <TextInput
            style={styles.timeInput}
            value={String(timer.presetM)}
            onChangeText={(t) =>
              onSetPreset("presetM", Math.max(0, Math.min(59, parseInt(t || "0", 10) || 0)))
            }
            keyboardType="numeric"
          />
          <Text style={styles.pickerSep}>:</Text>
          <TextInput
            style={styles.timeInput}
            value={String(timer.presetS)}
            onChangeText={(t) =>
              onSetPreset("presetS", Math.max(0, Math.min(59, parseInt(t || "0", 10) || 0)))
            }
            keyboardType="numeric"
          />
        </View>
      )}

      <Text style={styles.timerHint}>
        This timer keeps accurate time even if you leave the tab or minimise the app.
      </Text>

      <View style={styles.timerControls}>
        <TouchableOpacity style={styles.controlBtnSecondary} onPress={onReset}>
          <Text style={styles.controlBtnText}>Reset</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.controlBtnPrimary, running && { backgroundColor: DANGER }]}
          onPress={onStartPause}
        >
          <Text style={styles.controlBtnText}>{running ? "Pause" : "Start"}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export default function ClockScreen() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState("ALARM");
  const [alarms, setAlarms] = useState([]);
  const [runtime, setRuntime] = useState(() => normalizeRuntime(null));
  const [nowMs, setNowMs] = useState(Date.now());
  const [ready, setReady] = useState(false);
  const [ringingAlarm, setRingingAlarm] = useState(null);
  const appStateRef = useRef(AppState.currentState);
  const firedAlarmKeysRef = useRef({});

  useEffect(() => {
    let alive = true;

    (async () => {
      await requestPermissions();
      const [loadedAlarms, loadedRuntime] = await Promise.all([loadAlarms(), loadRuntime()]);
      if (!alive) return;
      setAlarms(loadedAlarms);
      setRuntime(loadedRuntime);
      setReady(true);
      setNowMs(Date.now());
    })();

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    saveRuntime(runtime);
  }, [runtime, ready]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;

      if (prev.match(/inactive|background/) && nextState === "active") {
        setNowMs(Date.now());
      }
    });

    return () => sub.remove();
  }, []);

  const timerRunning = runtime.timer.running;
  const stopwatchRunning = runtime.stopwatch.running;

  useEffect(() => {
    if (!timerRunning && !stopwatchRunning) return;
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [timerRunning, stopwatchRunning]);

  const remainingSec = useMemo(() => {
    if (runtime.timer.running && runtime.timer.endAtMs) {
      return Math.max(0, Math.ceil((runtime.timer.endAtMs - nowMs) / 1000));
    }
    return Math.max(0, runtime.timer.remainingSec || 0);
  }, [runtime.timer.running, runtime.timer.endAtMs, runtime.timer.remainingSec, nowMs]);

  const stopwatchDisplayMs = useMemo(() => {
    if (runtime.stopwatch.running && runtime.stopwatch.startedAtMs) {
      return runtime.stopwatch.accumulatedMs + Math.max(0, nowMs - runtime.stopwatch.startedAtMs);
    }
    return runtime.stopwatch.accumulatedMs;
  }, [
    runtime.stopwatch.running,
    runtime.stopwatch.startedAtMs,
    runtime.stopwatch.accumulatedMs,
    nowMs,
  ]);

  useEffect(() => {
    if (!runtime.timer.running || !runtime.timer.endAtMs) return;
    if (nowMs < runtime.timer.endAtMs) return;

    setRuntime((prev) => ({
      ...prev,
      timer: {
        ...prev.timer,
        running: false,
        endAtMs: null,
        remainingSec: 0,
        finishedAtMs: Date.now(),
      },
    }));

    Vibration.vibrate([0, 350, 150, 350, 150, 700]);
    notifyWithSound("Timer finished", "Your countdown is complete.");
  }, [nowMs, runtime.timer.running, runtime.timer.endAtMs]);

  useEffect(() => {
    const checkDue = async () => {
      const now = new Date();
      const minuteKey = `${formatDateKey(now)}_${pad2(now.getHours())}_${pad2(now.getMinutes())}`;

      for (const alarm of alarms) {
        if (!isAlarmDue(alarm, now)) continue;

        const fireKey = `${alarm.id}_${minuteKey}`;
        if (firedAlarmKeysRef.current[fireKey]) continue;

        firedAlarmKeysRef.current[fireKey] = true;
        Vibration.vibrate([0, 350, 150, 350, 150, 700]);
        notifyWithSound(alarm.label || "Alarm", `${pad2(alarm.hour)}:${pad2(alarm.minute)}`);
        setRingingAlarm(alarm);

        if (alarm.repeatMode === "once") {
          const next = alarms.map((a) => (a.id === alarm.id ? { ...a, enabled: false } : a));
          const saved = await saveAlarms(next);
          setAlarms(saved);
        }

        break;
      }

      const keys = Object.keys(firedAlarmKeysRef.current);
      if (keys.length > 60) {
        const tail = keys.slice(-30);
        const trimmed = {};
        tail.forEach((k) => {
          trimmed[k] = true;
        });
        firedAlarmKeysRef.current = trimmed;
      }
    };

    const id = setInterval(checkDue, 1000);
    checkDue();
    return () => clearInterval(id);
  }, [alarms]);

  const handleSaveAlarms = async (next) => {
    const saved = await saveAlarms(next);
    setAlarms(saved);
  };

  const handleSnooze = async () => {
    if (!ringingAlarm) return;

    const base = new Date();
    base.setMinutes(base.getMinutes() + 5);

    const snoozeAlarm = normalizeAlarm({
      id: String(Date.now()),
      label: `${ringingAlarm.label} (Snooze)`,
      hour: base.getHours(),
      minute: base.getMinutes(),
      enabled: true,
      repeatMode: "once",
      dateKey: formatDateKey(base),
      weeklyDays: [],
      updatedAt: new Date().toISOString(),
    });

    await handleSaveAlarms([...alarms, snoozeAlarm]);
    setRingingAlarm(null);
  };

  const setTimerPreset = (key, value) => {
    setRuntime((prev) => ({
      ...prev,
      timer: {
        ...prev.timer,
        [key]: value,
      },
    }));
  };

  const toggleTimer = () => {
    setRuntime((prev) => {
      const currentRemaining =
        prev.timer.running && prev.timer.endAtMs
          ? Math.max(0, Math.ceil((prev.timer.endAtMs - Date.now()) / 1000))
          : prev.timer.remainingSec;

      if (prev.timer.running) {
        return {
          ...prev,
          timer: {
            ...prev.timer,
            running: false,
            endAtMs: null,
            remainingSec: currentRemaining,
          },
        };
      }

      const presetTotal =
        prev.timer.presetH * 3600 + prev.timer.presetM * 60 + prev.timer.presetS;
      const base = currentRemaining > 0 ? currentRemaining : presetTotal;
      if (base <= 0) return prev;

      return {
        ...prev,
        timer: {
          ...prev.timer,
          running: true,
          endAtMs: Date.now() + base * 1000,
          remainingSec: base,
          finishedAtMs: null,
        },
      };
    });
  };

  const resetTimer = () => {
    setRuntime((prev) => ({
      ...prev,
      timer: {
        ...prev.timer,
        running: false,
        endAtMs: null,
        remainingSec: 0,
        finishedAtMs: null,
      },
    }));
  };

  const toggleStopwatch = () => {
    setRuntime((prev) => {
      if (prev.stopwatch.running) {
        const extra = prev.stopwatch.startedAtMs
          ? Math.max(0, Date.now() - prev.stopwatch.startedAtMs)
          : 0;

        return {
          ...prev,
          stopwatch: {
            ...prev.stopwatch,
            running: false,
            startedAtMs: null,
            accumulatedMs: prev.stopwatch.accumulatedMs + extra,
          },
        };
      }

      return {
        ...prev,
        stopwatch: {
          ...prev.stopwatch,
          running: true,
          startedAtMs: Date.now(),
        },
      };
    });
  };

  const lapStopwatch = () => {
    setRuntime((prev) => {
      if (!prev.stopwatch.running) return prev;

      const display =
        prev.stopwatch.accumulatedMs +
        (prev.stopwatch.startedAtMs ? Math.max(0, Date.now() - prev.stopwatch.startedAtMs) : 0);

      return {
        ...prev,
        stopwatch: {
          ...prev.stopwatch,
          laps: [display, ...prev.stopwatch.laps],
        },
      };
    });
  };

  const resetStopwatch = () => {
    setRuntime((prev) => ({
      ...prev,
      stopwatch: {
        running: false,
        startedAtMs: null,
        accumulatedMs: 0,
        laps: [],
      },
    }));
  };

  return (
    <View style={styles.screen}>
      <View style={{ flex: 1, padding: 16, paddingTop: (Platform.OS === "android" ? (StatusBar.currentHeight || 0) : 44) + 8 }}>
        <BackButton />
        {tab === "ALARM" ? (
          <AlarmSection alarms={alarms} onSaveAlarms={handleSaveAlarms} />
        ) : null}

        {tab === "STOPWATCH" ? (
          <StopwatchSection
            displayMs={stopwatchDisplayMs}
            running={runtime.stopwatch.running}
            laps={runtime.stopwatch.laps}
            onStartStop={toggleStopwatch}
            onLap={lapStopwatch}
            onReset={resetStopwatch}
          />
        ) : null}

        {tab === "TIMER" ? (
          <TimerSection
            timer={runtime.timer}
            remainingSec={remainingSec}
            running={runtime.timer.running}
            onSetPreset={setTimerPreset}
            onStartPause={toggleTimer}
            onReset={resetTimer}
          />
        ) : null}
      </View>

      <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <TouchableOpacity style={styles.tabBtn} onPress={() => setTab("ALARM")}>
          <Text style={[styles.tabLabel, tab === "ALARM" && styles.tabActive]}>Alarm</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabBtn} onPress={() => setTab("STOPWATCH")}>
          <Text style={[styles.tabLabel, tab === "STOPWATCH" && styles.tabActive]}>
            Stopwatch
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabBtn} onPress={() => setTab("TIMER")}>
          <Text style={[styles.tabLabel, tab === "TIMER" && styles.tabActive]}>Timer</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={!!ringingAlarm}
        transparent
        animationType="fade"
        onRequestClose={() => setRingingAlarm(null)}
      >
        <View style={styles.modalBg}>
          <View style={styles.ringCard}>
            <Text style={styles.ringTag}>ALARM</Text>
            <Text style={styles.ringTitle}>{ringingAlarm?.label || "Alarm"}</Text>
            <Text style={styles.ringSub}>
              {ringingAlarm ? `${pad2(ringingAlarm.hour)}:${pad2(ringingAlarm.minute)}` : ""}
            </Text>

            <View style={styles.buttonRow}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setRingingAlarm(null)}>
                <Text style={styles.secondaryBtnText}>Dismiss</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.primaryBtn} onPress={handleSnooze}>
                <Text style={styles.primaryBtnText}>Snooze 5m</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },

  tabBar: {
    flexDirection: "row",
    backgroundColor: PANEL,
    borderTopWidth: 1,
    borderColor: BORDER,
    paddingTop: 12,
  },
  tabBtn: { flex: 1, alignItems: "center", minHeight: 44, justifyContent: "center" },
  tabLabel: { color: MUTED, fontWeight: "700" },
  tabActive: { color: ACCENT },

  sectionTitle: { color: TEXT, fontSize: 24, fontWeight: "900" },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#1e293b",
    alignItems: "center",
    justifyContent: "center",
  },
  addBtnText: { fontSize: 24, color: ACCENT },
  empty: { color: MUTED, textAlign: "center", marginTop: 40, fontStyle: "italic" },

  alarmCardList: {
    backgroundColor: CARD,
    borderRadius: 24,
    padding: 20,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: BORDER,
  },
  alarmCardOff: { opacity: 0.6 },
  alarmHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  alarmLabel: { color: ACCENT, fontSize: 14, fontWeight: "600" },
  textOff: { color: MUTED },
  deleteIcon: { color: DANGER, fontWeight: "900" },
  alarmBody: { flexDirection: "row", alignItems: "baseline", marginBottom: 14 },
  alarmTimeBig: { color: TEXT, fontSize: 48, fontWeight: "300" },
  alarmFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },

  wdRowContainer: { flexDirection: "row", gap: 8 },
  wdLetter: { color: MUTED, fontSize: 13, fontWeight: "700" },
  wdLetterActive: { color: ACCENT },
  wdTextOneOff: { color: MUTED, fontSize: 13, fontWeight: "500" },
  wdTextDaily: { color: ACCENT, fontSize: 13, fontWeight: "500" },

  modalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.8)",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    backgroundColor: CARD,
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: BORDER,
  },
  modalTitle: {
    color: TEXT,
    fontSize: 20,
    fontWeight: "900",
    marginBottom: 20,
    textAlign: "center",
  },

  timeRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 10,
    marginBottom: 10,
  },
  timeValue: { fontSize: 40, color: TEXT, fontWeight: "300" },
  timeSeparator: { fontSize: 40, color: MUTED, marginBottom: 8 },
  timeBtn: { padding: 10 },
  timeBtnText: { color: ACCENT, fontSize: 24 },

  input: {
    backgroundColor: BG,
    padding: 14,
    borderRadius: 12,
    color: TEXT,
    borderWidth: 1,
    borderColor: BORDER,
    marginBottom: 20,
  },

  repeatRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  repeatPill: {
    flex: 1,
    backgroundColor: "#0F1B2A",
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    paddingVertical: 10,
    alignItems: "center",
  },
  repeatPillOn: { borderColor: GREEN, backgroundColor: "rgba(52, 211, 153, 0.1)" },
  repeatPillText: { color: MUTED, fontWeight: "700", fontSize: 12 },
  repeatPillTextOn: { color: GREEN },

  pickBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0F1B2A",
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    paddingVertical: 10,
    marginBottom: 8,
  },
  pickBtnText: { color: TEXT, fontWeight: "700" },

  buttonRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 10,
  },
  primaryBtn: {
    backgroundColor: ACCENT,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 999,
  },
  primaryBtnText: { color: "white", fontWeight: "700" },
  secondaryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BORDER,
  },
  secondaryBtnText: { color: TEXT, fontWeight: "700" },

  centerStage: {
    flex: 1,
    alignItems: "center",
    paddingTop: 40,
  },
  timerBigText: {
    fontSize: 60,
    fontWeight: "200",
    color: TEXT,
    fontVariant: ["tabular-nums"],
  },
  timerHint: {
    color: MUTED,
    marginTop: 12,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 18,
    paddingHorizontal: 20,
  },
  timerControls: { flexDirection: "row", gap: 40, marginTop: 40 },
  controlBtnPrimary: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: "#1e3a8a",
    alignItems: "center",
    justifyContent: "center",
  },
  controlBtnSecondary: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: "#1e293b",
    alignItems: "center",
    justifyContent: "center",
  },
  controlBtnText: { color: TEXT, fontWeight: "700" },

  lapRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: "#1e293b",
  },
  lapIndex: { color: MUTED, fontWeight: "700" },
  lapTime: { color: TEXT },

  pickerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  pickerSep: { fontSize: 30, color: MUTED },
  timeInput: {
    fontSize: 40,
    color: TEXT,
    textAlign: "center",
    width: 80,
    borderBottomWidth: 1,
    borderColor: BORDER,
  },

  modalBack: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    alignItems: "center",
    justifyContent: "center",
    padding: 14,
  },
  pickerCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: PANEL,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 24,
    padding: 16,
  },
  calNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
    backgroundColor: "#0F1B2A",
    borderRadius: 16,
    padding: 4,
  },
  calNavBtnText: { color: TEXT, fontWeight: "700", fontSize: 20, padding: 10 },
  calNavTitle: { color: TEXT, fontWeight: "700" },
  calHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  calDow: {
    width: "14.28%",
    textAlign: "center",
    color: MUTED,
    fontWeight: "700",
    fontSize: 11,
  },
  calWeekRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  calCell: {
    width: "14.28%",
    aspectRatio: 1,
    borderRadius: 99,
    alignItems: "center",
    justifyContent: "center",
  },
  calCellOff: { opacity: 0.3 },
  calCellSel: { backgroundColor: ACCENT },
  calCellToday: { borderWidth: 1, borderColor: ACCENT },
  calCellText: { color: TEXT, fontWeight: "600" },
  calCellTextOff: { color: MUTED },
  calCellTextSel: { color: "white" },
  calCellTextToday: { color: ACCENT },

  weekdayRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 10,
    justifyContent: "center",
  },
  wdPill: {
    backgroundColor: "#0F1B2A",
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 999,
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  wdPillOn: { borderColor: GREEN, backgroundColor: "rgba(52, 211, 153, 0.1)" },
  wdText: { color: MUTED, fontWeight: "900", fontSize: 11 },
  wdTextOn: { color: GREEN },

  ringCard: {
    backgroundColor: CARD,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 24,
    alignItems: "center",
  },
  ringTag: {
    color: AMBER,
    fontWeight: "900",
    fontSize: 12,
    letterSpacing: 1.2,
    marginBottom: 8,
  },
  ringTitle: {
    color: TEXT,
    fontSize: 28,
    fontWeight: "900",
    textAlign: "center",
  },
  ringSub: {
    color: MUTED,
    fontSize: 16,
    fontWeight: "700",
    marginTop: 6,
    marginBottom: 12,
  },
});