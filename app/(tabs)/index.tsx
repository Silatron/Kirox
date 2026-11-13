import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Animated,
    Dimensions,
    Modal,
    RefreshControl,
    ScrollView,
    Share,
    StyleSheet,
    Switch,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import {
    addWaterForDate,
    getWaterForDate,
    loadNutritionLog,
    loadNutritionPlan,
    todayKey,
} from "../../components/nutritionStore";
import { countOpenTodosForDate, loadTodos } from "../../components/todoStore";
import { loadPlannerTasks, loadWorkoutLog, loadWorkoutPlan, WEEKDAYS } from "../../components/workoutStore";
import { useTheme } from "../../contexts/ThemeContext";
import { ACHIEVEMENTS, checkAndUnlock } from "../../lib/achievementsStore";
import { refreshCoachBrainNow } from "../../lib/coachBrainRefreshQueue";
import { buildCoachBrainDiagnosticsReport, loadCoachBrainSnapshot } from "../../lib/coachBrainStore";
import { computeStreak, isDoneToday, loadHabits, toggleHabitToday } from "../../lib/habitStore";
import { loadProfile } from "../../lib/profileStore";
import { DEFAULT_SECTION_PREFS, loadSectionPrefs, saveSectionPrefs } from "../../lib/sectionPrefsStore";
import { loadSleepLog } from "../../lib/sleepStore";
import { pickTodayAction } from "../../lib/todayActionEngine";
import { getTodayActionStatus } from "../../lib/todayActionStore";
import { runWeeklyAutoCoach } from "../../lib/autoCoachPlan";
import { runWeeklyCalorieCoach } from "../../lib/autoCalorieCoach";
import GoalsCard from "../../components/home/GoalsCard";
import KIcon from "../../components/ui/KIcon";

const SECTION_LABELS: Record<string, string> = {
  morning:      'Morning Briefing',
  review:       'Weekly Review',
  bodyscan:     'Body Scan',
  readiness:    'Readiness',
  today:        'Today',
  goals:        'Goals & Money',
  habits:       'Habits',
  week:         'This Week',
  water:        'Water',
  achievements: 'Achievements',
  coachbrain:   'Coach Brain',
  coach:        'AI Trainer',
};
const DEFAULT_ORDER = ['coachbrain', 'coach', 'today', 'goals', 'week', 'water', 'review', 'readiness', 'morning', 'bodyscan', 'achievements', 'habits'];
const ORDER_KEY = 'kirox_dash_order_v1';

function normaliseDashOrder(saved: string[] = []) {
  const input = Array.isArray(saved) ? saved : [];
  const known = new Set(DEFAULT_ORDER);
  const base = input.filter((key) => known.has(key));
  // New sections slot in after the section they follow by default, not at the very end
  DEFAULT_ORDER.forEach((key, idx) => {
    if (base.includes(key)) return;
    const prev = DEFAULT_ORDER[idx - 1];
    const at = prev ? base.indexOf(prev) : -1;
    if (at >= 0) base.splice(at + 1, 0, key);
    else base.push(key);
  });
  return base;
}

function SkeletonBlock({ height = 100, style }: { height?: number; style?: any }) {
  const { theme } = useTheme();
  const anim = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 0.7, duration: 900, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0.35, duration: 900, useNativeDriver: true }),
      ])
    ).start();
  }, [anim]);
  return (
    <Animated.View style={[{ height, borderRadius: 20, backgroundColor: theme.card, opacity: anim, marginBottom: 10 }, style]} />
  );
}

let _dashLastLoadTs = 0;
const DASH_FOCUS_TTL = 5_000;

const TILE_GAP = 10;
const SCREEN_W = Dimensions.get("window").width;
const TILE_W = Math.floor((SCREEN_W - 40 - TILE_GAP) / 2);

const ALARM_KEYS = [
  "planner_alarms_v2", "kirox_alarms_v1", "kirox_clock_alarms_v1",
  "KIROX_CLOCK_ALARMS_V1", "clock_alarms", "KIROX_CLOCK_STATE_V1",
];

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

function formatDate(date = new Date()) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long", day: "numeric", month: "long",
  }).format(date);
}

function todayWeekday() { return new Date().getDay(); }

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatRefreshReason(reason: any) {
  const first = String(reason || "").split(",").map((x) => x.trim()).filter(Boolean)[0] || "unspecified";
  return first.replace(/_/g, " ");
}

function formatRefreshTrail(history: any[] = []) {
  const list = Array.isArray(history) ? history : [];
  return list
    .slice(0, 3)
    .map((item) => {
      const reason = formatRefreshReason(item?.reason || "unspecified");
      const at = String(item?.at || "");
      const time = at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "--:--";
      return `${reason} ${time}`;
    })
    .join(" • ");
}

function refreshReasonTokens(reason: any) {
  return String(reason || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

function formatReasonList(reason: any) {
  const tokens = refreshReasonTokens(reason);
  if (!tokens.length) return "unspecified";
  return tokens.map((token) => formatRefreshReason(token)).join(" + ");
}

function safeArray(v: any) { return Array.isArray(v) ? v : []; }

function daysAgo(value: any) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor((Date.now() - ms) / 86400000)) : null;
}

function countSets(entry: any) {
  return Object.values(entry?.done || {}).reduce(
    (s: number, d: any) => s + Object.values(d || {}).filter(Boolean).length, 0
  );
}

function workoutDateKey(entry: any) {
  if (entry?.dateKey) return String(entry.dateKey);
  const raw = entry?.finishedAt || entry?.startedAt;
  if (!raw) return "";
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? localDateKey(d) : "";
}

function trainingStreak(log: any[]) {
  const keys = new Set(safeArray(log).map(workoutDateKey).filter(Boolean));
  let streak = 0;
  const today = new Date();
  for (let i = 0; i < 30; i++) {
    const probe = new Date(today);
    probe.setDate(today.getDate() - i);
    if (keys.has(localDateKey(probe))) streak++;
    else if (i === 0) continue;
    else break;
  }
  return streak;
}

function workoutDaysInWeek(log: any[]) {
  const cutoff = Date.now() - 6 * 86400000;
  const keys = new Set<string>();
  safeArray(log).forEach((e: any) => {
    const t = new Date(e?.finishedAt || e?.startedAt || e?.dateKey).getTime();
    if (Number.isFinite(t) && t >= cutoff) {
      const k = workoutDateKey(e);
      if (k) keys.add(k);
    }
  });
  return keys.size;
}

function workoutDaysInRange(log: any[], fromDaysAgo: number, toDaysAgo: number) {
  const now = Date.now();
  const earliest = now - toDaysAgo * 86400000;
  const latest = now - fromDaysAgo * 86400000;
  const keys = new Set<string>();
  safeArray(log).forEach((e: any) => {
    const t = new Date(e?.finishedAt || e?.startedAt || e?.dateKey).getTime();
    if (Number.isFinite(t) && t >= earliest && t <= latest) {
      const k = workoutDateKey(e);
      if (k) keys.add(k);
    }
  });
  return keys.size;
}

function readinessScore({ waterMl, waterTarget, lastWorkoutDays, nutritionEntries, habits, sleepH }: any) {
  let s = 0;
  s += waterTarget > 0 ? Math.min(20, Math.round((waterMl / waterTarget) * 20)) : 10;
  if (lastWorkoutDays === null) s += 14;
  else if (lastWorkoutDays === 0) s += 4;
  else if (lastWorkoutDays === 1) s += 12;
  else if (lastWorkoutDays === 2) s += 17;
  else s += 20;
  if (nutritionEntries >= 3) s += 20;
  else if (nutritionEntries >= 1) s += 11;
  if (sleepH == null) s += 10;
  else if (sleepH >= 8) s += 20;
  else if (sleepH >= 7) s += 16;
  else if (sleepH >= 6) s += 10;
  else s += 4;
  const hl = Array.isArray(habits) ? habits : [];
  if (hl.length === 0) s += 10;
  else s += Math.round((hl.filter(isDoneToday).length / hl.length) * 20);
  return Math.min(100, Math.max(0, s));
}


function readinessLabel(score: number) {
  if (score >= 80) return "Primed";
  if (score >= 65) return "Good";
  if (score >= 50) return "Fair";
  if (score >= 35) return "Low";
  return "Rest up";
}

function readinessColor(score: number, theme: any) {
  if (score >= 80) return theme.green;
  if (score >= 60) return theme.cyan;
  if (score >= 40) return theme.orange;
  return theme.red;
}

function readinessBreakdown({ waterMl, waterTarget, lastWorkoutDays, nutritionEntries, habits, sleepH }: any) {
  const waterScore = waterTarget > 0 ? Math.min(20, Math.round((waterMl / waterTarget) * 20)) : 10;
  let workoutScore = 0;
  if (lastWorkoutDays === null) workoutScore = 14;
  else if (lastWorkoutDays === 0) workoutScore = 4;
  else if (lastWorkoutDays === 1) workoutScore = 12;
  else if (lastWorkoutDays === 2) workoutScore = 17;
  else workoutScore = 20;
  const nutritionScore = nutritionEntries >= 3 ? 20 : nutritionEntries >= 1 ? 11 : 0;
  let sleepScore = 0;
  if (sleepH == null) sleepScore = 10;
  else if (sleepH >= 8) sleepScore = 20;
  else if (sleepH >= 7) sleepScore = 16;
  else if (sleepH >= 6) sleepScore = 10;
  else sleepScore = 4;
  const hl = Array.isArray(habits) ? habits : [];
  const habitScore = hl.length === 0 ? 10 : Math.round((hl.filter(isDoneToday).length / hl.length) * 20);
  return [
    { key: 'water',   icon: '💧', label: 'Water',    score: waterScore },
    { key: 'train',   icon: '🏋', label: 'Training', score: workoutScore },
    { key: 'food',    icon: '🍽', label: 'Food',     score: nutritionScore },
    { key: 'sleep',   icon: '😴', label: 'Sleep',    score: sleepScore },
    { key: 'habits',  icon: '✓',  label: 'Habits',   score: habitScore },
  ];
}

function extractAlarms(raw: any) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.alarms)) return raw.alarms;
  if (Array.isArray(raw?.items)) return raw.items;
  return [];
}

function getWeatherEmoji(code?: number) {
  // Ionicons names (rendered with KIcon) — a consistent line style instead of emoji
  if (code == null) return 'thermometer-outline';
  if (code === 0) return 'sunny-outline';
  if (code <= 2) return 'partly-sunny-outline';
  if (code === 3) return 'cloud-outline';
  if (code <= 49) return 'cloudy-outline';
  if (code <= 69) return 'rainy-outline';
  if (code <= 79) return 'snow-outline';
  if (code <= 82) return 'rainy-outline';
  if (code <= 86) return 'snow-outline';
  if (code <= 99) return 'thunderstorm-outline';
  return 'thermometer-outline';
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new Error("timeout")), ms))]);
}

// ─── Stat Tile ────────────────────────────────────────────────────────────────

function StatTile({ label, value, sub, progress, color, onPress, noProgress }: any) {
  const { theme } = useTheme();
  const pct = progress != null ? Math.min(1, Math.max(0, progress)) : 0;
  return (
    <TouchableOpacity
      style={[tile.wrap, { width: TILE_W, backgroundColor: theme.card, borderColor: color + '30', overflow: 'hidden' }]}
      onPress={onPress}
      activeOpacity={onPress ? 0.85 : 1}
    >
      <LinearGradient
        colors={[color + '18', 'transparent']}
        style={StyleSheet.absoluteFill}
        start={{ x: 0, y: 0 }}
        end={{ x: 1.5, y: 1.5 }}
      />
      <View style={[tile.colorStrip, { backgroundColor: color }]} />
      <Text style={[tile.label, { color: theme.muted }]}>{label}</Text>
      {typeof value === 'string' && /^[a-z-]+-outline$/.test(value)
        ? <KIcon name={value} size={24} color={color} style={{ marginVertical: 2 }} />
        : <Text style={[tile.value, { color: color }]}>{value}</Text>}
      <Text style={[tile.sub, { color: theme.subtle }]}>{sub}</Text>
      {!noProgress && (
        <View style={[tile.bar, { backgroundColor: color + "20" }]}>
          <View style={{ width: `${Math.round(pct * 100)}%` as any, height: "100%", backgroundColor: color, borderRadius: 3 }} />
        </View>
      )}
    </TouchableOpacity>
  );
}

const tile = StyleSheet.create({
  wrap: { borderRadius: 22, borderWidth: 1, padding: 16, minHeight: 130, overflow: 'hidden' },
  colorStrip: { height: 4, borderRadius: 2, marginBottom: 12 },
  label: { fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 },
  value: { fontSize: 30, fontWeight: "900", lineHeight: 34 },
  sub: { fontSize: 12, fontWeight: "700", marginTop: 5, marginBottom: 10 },
  bar: { height: 5, borderRadius: 3, overflow: "hidden" },
});

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function DashboardScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [habits, setHabits] = useState<any[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [snap, setSnap] = useState({
    openTodoCount: 0,
    todaySession: null as any,
    weekSessions: [] as any[],
    nutritionEntries: 0,
    caloriesLogged: 0,
    caloriesTarget: 0,
    waterMl: 0,
    waterTarget: 3000,
    proteinLogged: 0,
    proteinTarget: 0,
    lastWorkoutDays: null as number | null,
    lastWorkoutSets: 0,
    streak: 0,
    sessionsThisWeek: 0,
    sessionsLastWeek: 0,
    workoutCount: 0,
    sleepH: null as number | null,
    manualTasksCount: 0,
    completedWeekdays: [] as number[],
  });
  const [achievements, setAchievements] = useState<any[]>([]);
  const [newAchievement, setNewAchievement] = useState<any>(null);
  const [profile, setProfile] = useState<any>({ name: '', bio: '', avatarUrl: null });
  const [dataReady, setDataReady] = useState(false);
  const [dashOrder, setDashOrder] = useState<string[]>(DEFAULT_ORDER);
  const [customiseVisible, setCustomiseVisible] = useState(false);
  const [sectionPrefs, setSectionPrefs] = useState({ ...DEFAULT_SECTION_PREFS });
  const [weather, setWeather] = useState<any>(null);
  const [weatherLocation, setWeatherLocation] = useState('Current Location');
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [coachBrain, setCoachBrain] = useState<any>(null);
  const [coachBrainRefreshing, setCoachBrainRefreshing] = useState(false);
  const [showCoachBrainDiagnostics, setShowCoachBrainDiagnostics] = useState(false);
  const [copiedDiagnosticsAt, setCopiedDiagnosticsAt] = useState(0);
  const [todayActionStatus, setTodayActionStatus] = useState<{ completed: boolean; completedAt: string }>({ completed: false, completedAt: '' });

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const dk = todayKey();
      const [plan, wlog, nlog, nplan, water, todos, ptasks, hlist, slog, coachBrainSnapshot] = await withTimeout(
        Promise.all([
          loadWorkoutPlan(), loadWorkoutLog(), loadNutritionLog(dk),
          loadNutritionPlan(), getWaterForDate(dk), loadTodos(),
          loadPlannerTasks(), loadHabits(), loadSleepLog(), loadCoachBrainSnapshot(),
        ]), 10000
      );
      setHabits(Array.isArray(hlist) ? hlist : []);

      const sessions = safeArray(plan?.sessions);
      const todaySession = sessions.find((s: any) => Number(s?.weekday) === todayWeekday()) || null;
      const weekSessions = sessions.sort((a: any, b: any) => Number(a?.weekday || 0) - Number(b?.weekday || 0));

      const logArr = safeArray(nlog);
      const caloriesLogged = Math.round(logArr.reduce((s: number, i: any) => s + Number(i?.calories || i?.kcal || i?.cal || 0), 0));
      const proteinLogged = Math.round(logArr.reduce((s: number, i: any) => s + Number(i?.macros?.proteinG || i?.macros?.p || i?.protein || i?.p || 0), 0));
      const caloriesTarget = Math.round(nplan?.calories ?? nplan?.targets?.calories ?? 0);
      const proteinTarget = Math.round(nplan?.macros?.proteinG ?? nplan?.targets?.macros?.proteinG ?? 0);

      const recentWorkout = safeArray(wlog)
        .sort((a: any, b: any) => new Date(b?.finishedAt || 0).getTime() - new Date(a?.finishedAt || 0).getTime())[0] || null;
      const lastWorkoutDays = daysAgo(recentWorkout?.finishedAt || recentWorkout?.startedAt);
      const lastWorkoutSets = countSets(recentWorkout);
      const streak = trainingStreak(wlog);
      const sessionsThisWeek = workoutDaysInWeek(wlog);
      const sessionsLastWeek = workoutDaysInRange(wlog, 7, 14);
      const workoutCount = safeArray(wlog).length;

      const yk = localDateKey(new Date(Date.now() - 86400000));
      const sleepEntry = safeArray(slog).find((s: any) => s.dateKey === yk || s.dateKey === dk);
      const sleepH: number | null = sleepEntry?.hours ?? null;

      const openTodoCount = countOpenTodosForDate(todos, dk);
      const manualTasksCount = safeArray(ptasks).filter((t: any) => t?.dateKey === dk && t?.source !== "plan_auto").length;
      const suggestedAction = pickTodayAction({
        nutritionEntries: logArr.length,
        waterMl: Number(water || 0),
        waterTarget: Number(nplan?.waterTargetMl || nplan?.waterTarget || nplan?.targets?.waterMl || 3000),
        lastWorkoutDays,
        lastWorkoutSets,
        openTodoCount,
        hasWorkoutToday: !!todaySession,
        includeFallback: false,
        readinessScore: coachBrainSnapshot?.status?.readinessScore ?? null,
        sleepAvgHours: coachBrainSnapshot?.status?.sleepAvgHours ?? sleepH,
        todaySessionLabel: String(todaySession?.label || todaySession?.title || ''),
        proteinGapG: proteinTarget > 0 ? Math.max(0, proteinTarget - proteinLogged) : null,
      });
      const actionStatus = suggestedAction
        ? await getTodayActionStatus(dk, suggestedAction.action).catch(() => ({ completed: false, completedAt: '' }))
        : { completed: false, completedAt: '' };
      setTodayActionStatus(actionStatus);
      setCoachBrain(coachBrainSnapshot || null);

      const weekStart = new Date(); weekStart.setDate(weekStart.getDate() - weekStart.getDay()); weekStart.setHours(0, 0, 0, 0);
      const completedWeekdays: number[] = [];
      safeArray(wlog).forEach((e: any) => {
        const d = new Date(e?.finishedAt || e?.startedAt || e?.dateKey);
        if (d >= weekStart) { const wd = d.getDay(); if (!completedWeekdays.includes(wd)) completedWeekdays.push(wd); }
      });

      setSnap({
        openTodoCount, todaySession, weekSessions,
        nutritionEntries: logArr.length, caloriesLogged, caloriesTarget,
        waterMl: Number(water || 0), waterTarget: Number(nplan?.waterTargetMl || 3000),
        proteinLogged, proteinTarget,
        lastWorkoutDays, lastWorkoutSets, streak, sessionsThisWeek, sessionsLastWeek, workoutCount, sleepH, manualTasksCount, completedWeekdays,
      });
      void (async () => {
        try {
          const maxHabitStreak = safeArray(hlist).length > 0
            ? Math.max(0, ...safeArray(hlist).map((h: any) => computeStreak(h) || 0))
            : 0;
          const rScore = readinessScore({
            waterMl: Number(water || 0),
            waterTarget: Number(nplan?.waterTargetMl || 3000),
            lastWorkoutDays,
            nutritionEntries: logArr.length,
            habits: Array.isArray(hlist) ? hlist : [],
            sleepH,
          });
          const { newly, all } = await checkAndUnlock({ workoutCount, maxHabitStreak, trainingStreakDays: streak, readinessScore: rScore });
          setAchievements(all);
          if (newly.length > 0) setNewAchievement(newly[0]);
        } catch {}
      })();
    } catch {
      setLoadError("Could not load data. Pull down to retry.");
    }
    _dashLastLoadTs = Date.now();
    setDataReady(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Date.now() - _dashLastLoadTs < DASH_FOCUS_TTL) return;
      _dashLastLoadTs = Date.now();
      load();
    }, [load])
  );

  const loadWeather = useCallback(async () => {
    setWeatherLoading(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { setWeatherLoading(false); return; }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude: lat, longitude: lon } = loc.coords;
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`
      );
      const data = await res.json();
      setWeather({ current: { temperature_2m: data.current?.temperature_2m, weathercode: data.current?.weather_code } });
      try {
        const [place] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lon });
        if (place) setWeatherLocation(place.city || place.district || place.region || 'Current Location');
      } catch {}
    } catch {}
    setWeatherLoading(false);
  }, []);

  useEffect(() => {
    // Weekly automatic plan coaching (deloads, set changes) — once a week, silent here
    runWeeklyAutoCoach().catch(() => {});
    runWeeklyCalorieCoach().catch(() => {});
    loadProfile().then(p => setProfile(p)).catch(() => {});
    AsyncStorage.getItem(ORDER_KEY).then(v => {
      if (!v) return;
      const parsed = JSON.parse(v);
      const next = normaliseDashOrder(parsed);
      setDashOrder(next);
      AsyncStorage.setItem(ORDER_KEY, JSON.stringify(next));
    }).catch(() => {});
    loadSectionPrefs().then(setSectionPrefs).catch(() => {});
    loadWeather();
  }, [loadWeather]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setSuggestionDismissed(false);
    _dashLastLoadTs = Date.now();
    await load();
    setRefreshing(false);
  }, [load]);

  const handleManualCoachBrainRefresh = useCallback(async () => {
    if (coachBrainRefreshing) return;
    setCoachBrainRefreshing(true);
    try {
      await refreshCoachBrainNow("manual_dashboard_refresh");
      await load();
    } catch {}
    setCoachBrainRefreshing(false);
  }, [coachBrainRefreshing, load]);

  const moveSection = (key: string, dir: 1 | -1) => {
    setDashOrder(order => {
      const idx = order.indexOf(key);
      const swap = idx + dir;
      if (swap < 0 || swap >= order.length) return order;
      const next = [...order];
      [next[idx], next[swap]] = [next[swap], next[idx]];
      AsyncStorage.setItem(ORDER_KEY, JSON.stringify(next));
      return next;
    });
  };

  const handleAddWater = async (ml: number) => {
    const dk = todayKey();
    await addWaterForDate(dk, ml);
    const updated = await getWaterForDate(dk);
    setSnap(p => ({ ...p, waterMl: Number(updated || 0) }));
  };

  const handleToggleHabit = async (id: string) => {
    const next = await toggleHabitToday(id);
    setHabits(next);
  };

  useEffect(() => {
    if (!newAchievement) return;
    const t = setTimeout(() => setNewAchievement(null), 5000);
    return () => clearTimeout(t);
  }, [newAchievement]);

  const score = useMemo(() => readinessScore({
    waterMl: snap.waterMl, waterTarget: snap.waterTarget,
    lastWorkoutDays: snap.lastWorkoutDays,
    nutritionEntries: snap.nutritionEntries,
    habits, sleepH: snap.sleepH,
  }), [snap, habits]);

  const breakdown = useMemo(() => readinessBreakdown({
    waterMl: snap.waterMl, waterTarget: snap.waterTarget,
    lastWorkoutDays: snap.lastWorkoutDays,
    nutritionEntries: snap.nutritionEntries,
    habits, sleepH: snap.sleepH,
  }), [snap, habits]);

  const rColor = readinessColor(score, theme);

  const suggestion = useMemo(() => pickTodayAction({
    nutritionEntries: snap.nutritionEntries,
    waterMl: snap.waterMl, waterTarget: snap.waterTarget,
    lastWorkoutDays: snap.lastWorkoutDays,
    lastWorkoutSets: snap.lastWorkoutSets,
    openTodoCount: snap.openTodoCount,
    hasWorkoutToday: !!snap.todaySession,
    includeFallback: false,
    readinessScore: coachBrain?.status?.readinessScore ?? null,
    sleepAvgHours: coachBrain?.status?.sleepAvgHours ?? snap.sleepH,
    todaySessionLabel: String(snap.todaySession?.label || snap.todaySession?.title || ''),
    proteinGapG: snap.proteinTarget > 0 ? Math.max(0, Number(snap.proteinTarget) - Number(snap.proteinLogged || 0)) : null,
  }), [snap, coachBrain]);

  const s = useMemo(() => makeStyles(theme), [theme]);

  return (
    <>
      <StatusBar style={theme.statusBar} />
      <ScrollView
        style={[s.screen]}
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.muted} />}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Header row ── */}
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.greeting}>{greeting()}</Text>
            <Text style={s.date}>{formatDate()}</Text>
            {(weather || weatherLoading) && (
              <TouchableOpacity onPress={loadWeather} activeOpacity={0.7} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 }}>
                <KIcon name={getWeatherEmoji(weather?.current?.weathercode)} size={15} color={theme.muted} />
                <Text style={[s.weatherInline, { color: theme.muted }]}>
                  {weatherLoading ? 'Updating…' : `${Math.round(weather?.current?.temperature_2m ?? 0)}° · ${weatherLocation}`}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TouchableOpacity onPress={() => setCustomiseVisible(true)} activeOpacity={0.8} style={s.avatarBtn}>
              <View style={[s.kiroxIconWrap, { backgroundColor: theme.cardInner, borderColor: theme.border }]}>
                <Ionicons name="reorder-three-outline" size={24} color={theme.muted} />
              </View>
              <Text style={[s.avatarHint, { color: theme.muted }]}>Layout</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.navigate('/settings')} activeOpacity={0.8} style={s.avatarBtn}>
              <View style={[s.kiroxIconWrap, { backgroundColor: theme.accentSoft, borderColor: theme.accent + "55" }]}>
                <Ionicons name="settings-outline" size={24} color={theme.accent} />
              </View>
              <Text style={[s.avatarHint, { color: theme.muted }]}>Settings</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Profile card ── */}
        <TouchableOpacity
          style={[s.profileCard, { backgroundColor: theme.card, borderColor: theme.accent + '25' }]}
          onPress={() => router.push('/profile')}
          activeOpacity={0.9}
        >
          <LinearGradient
            colors={[theme.accent + '0D', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1.5, y: 1.5 }}
            style={StyleSheet.absoluteFill}
          />
          {/* Avatar + info */}
          <View style={s.profileTop}>
            <LinearGradient colors={['#818cf8', '#60A5FA', '#34d399']} style={s.profileRing} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
              <View style={[s.profileAvatarInner, { borderColor: theme.card }]}>
                {profile.avatarUrl
                  ? <Image source={{ uri: profile.avatarUrl }} style={s.profileAvatarImg} contentFit="cover" />
                  : <LinearGradient colors={['#6366f1', '#a78bfa']} style={s.profileAvatarGrad}>
                      <Text style={s.profileAvatarInitials}>
                        {(() => {
                          const str = String(profile.name || 'Me').trim().split(/[\s@._-]+/).filter(Boolean);
                          return str.length >= 2 ? (str[0][0] + str[1][0]).toUpperCase() : String(profile.name || 'Me').slice(0, 2).toUpperCase();
                        })()}
                      </Text>
                    </LinearGradient>
                }
              </View>
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <Text style={[s.profileName, { color: theme.text }]}>{profile.name || 'My Profile'}</Text>
              {!!profile.bio && (
                <Text style={[s.profileBio, { color: theme.muted }]} numberOfLines={1}>{profile.bio}</Text>
              )}
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.muted} />
          </View>

          <View style={s.profileStatGrid}>
            <View style={[s.profileStatItem, { backgroundColor: theme.cardInner, borderColor: theme.border }]}>
              <Text style={[s.profileStatVal, { color: dataReady && snap.sessionsThisWeek > 0 ? theme.green : theme.muted }]}>
                {dataReady ? String(snap.sessionsThisWeek) : '—'}
              </Text>
              <Text style={[s.profileStatLbl, { color: theme.muted }]}>workouts</Text>
            </View>
            <View style={[s.profileStatItem, { backgroundColor: theme.cardInner, borderColor: theme.border }]}>
              <Text style={[s.profileStatVal, { color: dataReady && habits.length > 0 ? theme.accent : theme.muted }]}>
                {dataReady && habits.length > 0 ? `${habits.filter(isDoneToday).length}/${habits.length}` : '—'}
              </Text>
              <Text style={[s.profileStatLbl, { color: theme.muted }]}>habits</Text>
            </View>
            <View style={[s.profileStatItem, { backgroundColor: theme.cardInner, borderColor: theme.border }]}>
              <Text style={[s.profileStatVal, { color: dataReady && snap.streak > 0 ? theme.orange : theme.muted }]}>
                {dataReady ? String(snap.streak) : '—'}
              </Text>
              <Text style={[s.profileStatLbl, { color: theme.muted }]}>streak</Text>
            </View>
          </View>
        </TouchableOpacity>


        {!!loadError && (
          <View style={[s.errorBanner, { borderColor: theme.red + "55", backgroundColor: theme.red + "18" }]}>
            <Text style={[s.errorTxt, { color: theme.red }]}>⚠ {loadError}</Text>
          </View>
        )}

        {/* ── Skeleton while loading ── */}
        {!dataReady && (
          <>
            <SkeletonBlock height={148} />
            <SkeletonBlock height={96} />
            <SkeletonBlock height={96} />
            <SkeletonBlock height={160} />
          </>
        )}

        {newAchievement && (
          <TouchableOpacity
            style={[s.achievementToast, { borderColor: theme.green + "55", backgroundColor: theme.green + "15" }]}
            onPress={() => setNewAchievement(null)}
            activeOpacity={0.9}
          >
            <Text style={s.achievementToastIcon}>{newAchievement.icon}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[s.achievementToastLabel, { color: theme.green }]}>Achievement Unlocked</Text>
              <Text style={[s.achievementToastTitle, { color: theme.text }]}>{newAchievement.title}</Text>
              <Text style={[s.achievementToastDesc, { color: theme.muted }]}>{newAchievement.desc}</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* ── Ordered sections ── */}
        {dataReady && dashOrder.map(key => {
          switch (key) {

            case 'coachbrain': {
              const phase = String(coachBrain?.athlete?.trainingPhase || '').toUpperCase();
              const brainReadiness = Number(coachBrain?.status?.readinessScore || score || 0);
              const brainLabel = String(coachBrain?.status?.readinessLabel || readinessLabel(score));
              const constraints = Array.isArray(coachBrain?.athlete?.constraints) ? coachBrain.athlete.constraints : [];
              const refreshHistory = Array.isArray(coachBrain?.refreshHistory) ? coachBrain.refreshHistory : [];
              const refreshReason = formatRefreshReason(coachBrain?.refreshMeta?.reason);
              const refreshAt = String(coachBrain?.refreshMeta?.refreshedAt || coachBrain?.updatedAt || '');
              const refreshTrail = formatRefreshTrail(refreshHistory || []);
              const diagnosticsReport = buildCoachBrainDiagnosticsReport(coachBrain, { maxEvents: 24 });
              const diagnosticsExportText = diagnosticsReport.text;
              const snapshotAgeMin = diagnosticsReport?.stats?.snapshotAgeMinutes;
              const eventsLast24h = Number(diagnosticsReport?.stats?.eventsLast24h || 0);
              const topTrigger = String(diagnosticsReport?.stats?.topTrigger || "unspecified");
              const refreshCountRows = Array.isArray(diagnosticsReport?.stats?.refreshCounts)
                ? diagnosticsReport.stats.refreshCounts
                : [];
              const staleness = snapshotAgeMin == null
                ? { label: 'Unknown', color: theme.muted }
                : snapshotAgeMin <= 30
                  ? { label: 'Fresh', color: theme.green }
                  : snapshotAgeMin <= 180
                    ? { label: 'Aging', color: theme.orange }
                    : { label: 'Stale', color: theme.red };
              const copiedRecently = (Date.now() - copiedDiagnosticsAt) < 2500;
              const shareDiagnostics = async () => {
                try {
                  await Share.share({
                    title: "Kirox Coach Brain Diagnostics",
                    message: diagnosticsExportText,
                  });
                } catch {}
              };
              const copyDiagnostics = async () => {
                try {
                  await Clipboard.setStringAsync(diagnosticsExportText);
                  setCopiedDiagnosticsAt(Date.now());
                } catch {}
              };
              if (!coachBrain && !suggestion) return null;
              return (
                <View key="coachbrain">
                  <View style={s.sectionTitleRow}>
                    <Text style={[s.sectionTitle, { color: theme.text }]}>Coach Brain</Text>
                  </View>
                  <View style={[s.card, { borderColor: theme.accent + "33", overflow: "hidden", padding: 0 }]}> 
                    <LinearGradient
                      colors={[theme.accent + '10', theme.card]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={{ padding: 16 }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                        <Text style={[s.kicker, { color: theme.accent, marginBottom: 0 }]}>ATHLETE MODEL</Text>
                        <TouchableOpacity
                          onPress={handleManualCoachBrainRefresh}
                          disabled={coachBrainRefreshing}
                          style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: theme.accent + '44', backgroundColor: theme.accentSoft }}
                          activeOpacity={0.85}
                        >
                          <Text style={{ color: theme.accent, fontSize: 11, fontWeight: '800' }}>
                            {coachBrainRefreshing ? 'Refreshing...' : 'Refresh'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={[s.suggTitle, { color: theme.text, marginBottom: 2 }]}> 
                        {phase ? `${phase} phase` : 'Adaptive coaching'}
                      </Text>
                      <Text style={[s.suggBody, { color: theme.muted, marginBottom: 10 }]}> 
                        Readiness {brainReadiness}/100 ({brainLabel || 'unknown'}). {suggestion ? `Today: ${suggestion.title}.` : 'No immediate action recommendation.'}
                      </Text>
                      {constraints.length > 0 && (
                        <Text style={[s.profileBio, { color: theme.muted, marginBottom: 8 }]}> 
                          Constraint: {String(constraints[0])}
                        </Text>
                      )}
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={[s.profileStatLbl, { color: todayActionStatus.completed ? theme.green : theme.orange }]}> 
                          Today Action {todayActionStatus.completed ? 'DONE' : 'PENDING'}
                        </Text>
                        {!!todayActionStatus.completedAt && (
                          <Text style={[s.profileBio, { color: theme.muted }]}> 
                            {new Date(todayActionStatus.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </Text>
                        )}
                      </View>
                      <Text style={[s.profileBio, { color: theme.muted, marginTop: 8, marginBottom: 0 }]}> 
                        Updated {refreshAt ? new Date(refreshAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'} via {refreshReason}
                      </Text>
                      {!!refreshTrail && (
                        <Text style={[s.profileBio, { color: theme.muted, marginTop: 6, marginBottom: 0 }]}> 
                          Recent: {refreshTrail}
                        </Text>
                      )}
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                        <TouchableOpacity
                          onPress={() => setShowCoachBrainDiagnostics((v) => !v)}
                          activeOpacity={0.85}
                          style={{ alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: theme.borderStrong, backgroundColor: theme.cardInner, paddingHorizontal: 10, paddingVertical: 5 }}
                        >
                          <Text style={{ color: theme.muted, fontSize: 11, fontWeight: '800' }}>
                            {showCoachBrainDiagnostics ? 'Hide Diagnostics' : 'Show Diagnostics'}
                          </Text>
                        </TouchableOpacity>
                        {showCoachBrainDiagnostics && (
                          <>
                            <TouchableOpacity
                              onPress={shareDiagnostics}
                              activeOpacity={0.85}
                              style={{ alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: theme.accent + '44', backgroundColor: theme.accentSoft, paddingHorizontal: 10, paddingVertical: 5 }}
                            >
                              <Text style={{ color: theme.accent, fontSize: 11, fontWeight: '800' }}>Share Snapshot</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={copyDiagnostics}
                              activeOpacity={0.85}
                              style={{ alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: theme.borderStrong, backgroundColor: theme.cardInner, paddingHorizontal: 10, paddingVertical: 5 }}
                            >
                                  <Text style={{ color: copiedRecently ? theme.green : theme.muted, fontSize: 11, fontWeight: '800' }}>{copiedRecently ? 'Copied' : 'Copy Text'}</Text>
                            </TouchableOpacity>
                          </>
                        )}
                      </View>

                      {showCoachBrainDiagnostics && (
                        <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10, gap: 8 }}>
                          <Text style={[s.profileBio, { color: theme.muted, marginBottom: 0 }]}> 
                                Snapshot age: {snapshotAgeMin == null ? '--' : `${snapshotAgeMin}m`} • 24h events: {eventsLast24h} • Top trigger: {formatReasonList(topTrigger)}
                              </Text>
                              <Text style={[s.profileBio, { color: staleness.color, marginBottom: 0 }]}> 
                                Staleness health: {staleness.label}
                          </Text>
                          <Text style={[s.kicker, { color: theme.muted, marginBottom: 0 }]}>REFRESH COUNTS</Text>
                              {refreshCountRows.length > 0 ? refreshCountRows.map((item: any) => (
                                <Text key={String(item.reason)} style={[s.profileBio, { color: theme.muted, marginBottom: 0 }]}> 
                                  {formatReasonList(item.reason)}: {item.count}
                            </Text>
                          )) : (
                            <Text style={[s.profileBio, { color: theme.muted, marginBottom: 0 }]}>No refresh events yet.</Text>
                          )}

                          <Text style={[s.kicker, { color: theme.muted, marginBottom: 0, marginTop: 4 }]}>EVENT LOG</Text>
                          {refreshHistory.length > 0 ? refreshHistory.slice(0, 12).map((entry: any, idx: number) => {
                            const at = String(entry?.at || '');
                            const stamp = at
                              ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                              : '--';
                            return (
                              <Text key={`${at}_${idx}`} style={[s.profileBio, { color: theme.muted, marginBottom: 0 }]}> 
                                {stamp} - {formatReasonList(entry?.reason || 'unspecified')}
                              </Text>
                            );
                          }) : (
                            <Text style={[s.profileBio, { color: theme.muted, marginBottom: 0 }]}>No refresh history available.</Text>
                          )}
                        </View>
                      )}
                    </LinearGradient>
                  </View>
                </View>
              );
            }

            case 'goals': return <GoalsCard key="goals" />;

            case 'morning': return (
              <TouchableOpacity
                key="morning"
                style={[s.featureCard, { borderColor: theme.accent + '30' }]}
                onPress={() => router.push('/morning')}
                activeOpacity={0.88}
              >
                <LinearGradient
                  colors={[theme.accent + '1A', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1.4, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={s.featureRow}>
                  <View style={[s.featureIconBubble, { backgroundColor: theme.accent + '22', borderColor: theme.accent + '44' }]}>
                    <KIcon name="sunny-outline" size={26} color={theme.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.featureLabel, { color: theme.accent }]}>MORNING BRIEFING</Text>
                    <Text style={[s.featureHeading, { color: theme.text }]}>Daily Goals & Mission</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={theme.muted} />
                </View>
                <View style={s.featurePillRow}>
                  <View style={[s.featurePill, { backgroundColor: theme.cardInner }]}>
                    <Text style={[s.featurePillVal, { color: readinessColor(score, theme) }]}>{dataReady ? score : '—'}</Text>
                    <Text style={[s.featurePillLbl, { color: theme.muted }]}>readiness</Text>
                  </View>
                  <View style={[s.featurePill, { backgroundColor: theme.cardInner }]}>
                    <Text style={[s.featurePillVal, { color: theme.text }]}>{dataReady ? snap.openTodoCount : '—'}</Text>
                    <Text style={[s.featurePillLbl, { color: theme.muted }]}>tasks today</Text>
                  </View>
                  <View style={[s.featurePill, { backgroundColor: theme.cardInner }]}>
                    <Text style={[s.featurePillVal, { color: snap.streak > 0 ? theme.orange : theme.muted }]}>{dataReady ? snap.streak : '—'}</Text>
                    <Text style={[s.featurePillLbl, { color: theme.muted }]}>day streak</Text>
                  </View>
                </View>
              </TouchableOpacity>
            );

            case 'review': return (
              <TouchableOpacity
                key="review"
                style={[s.featureCard, { borderColor: (theme.purple || theme.accent) + '40' }]}
                onPress={() => router.push('/review')}
                activeOpacity={0.88}
              >
                <LinearGradient
                  colors={[(theme.purple || theme.accent) + '18', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1.4, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={s.featureRow}>
                  <View style={[s.featureIconBubble, { backgroundColor: (theme.purple || theme.accent) + '20', borderColor: (theme.purple || theme.accent) + '44' }]}>
                    <KIcon name="stats-chart-outline" size={26} color={theme.purple || theme.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.featureLabel, { color: theme.purple || theme.accent }]}>WEEKLY REVIEW</Text>
                    <Text style={[s.featureHeading, { color: theme.text }]}>Week Score & Next Focus</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={theme.muted} />
                </View>
                <View style={s.featurePillRow}>
                  <View style={[s.featurePill, { backgroundColor: theme.cardInner }]}>
                    <Text style={[s.featurePillVal, { color: theme.text }]}>{dataReady ? snap.sessionsThisWeek : '—'}</Text>
                    <Text style={[s.featurePillLbl, { color: theme.muted }]}>this week</Text>
                  </View>
                  <View style={[s.featurePill, { backgroundColor: theme.cardInner }]}>
                    <Text style={[s.featurePillVal, { color: theme.text }]}>{dataReady ? snap.sessionsLastWeek : '—'}</Text>
                    <Text style={[s.featurePillLbl, { color: theme.muted }]}>last week</Text>
                  </View>
                  <View style={[s.featurePill, { backgroundColor: theme.cardInner }]}>
                    <Text style={[s.featurePillVal, { color: !dataReady ? theme.muted : snap.sessionsThisWeek > snap.sessionsLastWeek ? theme.green : snap.sessionsThisWeek < snap.sessionsLastWeek ? theme.red : theme.muted }]}>
                      {!dataReady ? '—' : snap.sessionsThisWeek > snap.sessionsLastWeek ? '↑' : snap.sessionsThisWeek < snap.sessionsLastWeek ? '↓' : '→'}
                    </Text>
                    <Text style={[s.featurePillLbl, { color: theme.muted }]}>trend</Text>
                  </View>
                </View>
              </TouchableOpacity>
            );

            case 'bodyscan': return (
              <TouchableOpacity
                key="bodyscan"
                style={[s.featureCard, { borderColor: theme.green + '40' }]}
                onPress={() => router.push('/bodyscan')}
                activeOpacity={0.88}
              >
                <LinearGradient
                  colors={[theme.green + '18', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1.4, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={[s.featureRow, { marginBottom: 0 }]}>
                  <View style={[s.featureIconBubble, { backgroundColor: theme.green + '20', borderColor: theme.green + '40' }]}>
                    <KIcon name="body-outline" size={26} color={theme.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.featureLabel, { color: theme.green }]}>BODY SCAN</Text>
                    <Text style={[s.featureHeading, { color: theme.text }]}>Visual Progress Scan</Text>
                    <Text style={[s.featureSub, { color: theme.muted }]}>AI analysis · Front, side & back</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={theme.muted} />
                </View>
              </TouchableOpacity>
            );

            case 'readiness': return (
              <View key="readiness" style={[s.card, { borderColor: rColor + "55", overflow: 'hidden', padding: 0 }]}>
                <LinearGradient
                  colors={[rColor + '22', rColor + '08', theme.card]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1.4, y: 1 }}
                  style={{ padding: 16 }}
                >
                  <View style={s.readinessRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.kicker, { color: rColor }]}>READINESS</Text>
                      <Text style={[s.readinessTitle, { color: theme.text }]}>{readinessLabel(score)}</Text>
                      <Text style={{ color: theme.muted, fontSize: 12, fontWeight: '600', marginTop: 3 }}>Today&apos;s score</Text>
                    </View>
                    <View style={[s.readinessRing, { borderColor: rColor, backgroundColor: rColor + '15' }]}>
                      <Text style={[s.readinessScore, { color: rColor }]}>{score}</Text>
                      <Text style={{ color: rColor, fontSize: 10, fontWeight: '800', opacity: 0.65 }}>/100</Text>
                    </View>
                  </View>
                  <View style={[s.progressTrack, { backgroundColor: theme.cardInner }]}>
                    <LinearGradient
                      colors={[rColor + 'bb', rColor]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ width: `${score}%` as any, height: "100%", borderRadius: 4 }}
                    />
                  </View>
                  <View style={s.breakdownRow}>
                    {breakdown.map(item => (
                      <View key={item.key} style={s.breakdownItem}>
                        <KIcon name={item.icon} size={16} color={theme.muted} />
                        <View style={[s.breakdownBar, { backgroundColor: theme.cardInner }]}>
                          <View style={{ width: `${Math.round((item.score / 20) * 100)}%` as any, height: '100%', backgroundColor: rColor + 'aa', borderRadius: 2 }} />
                        </View>
                        <Text style={[s.breakdownLabel, { color: theme.subtle }]}>{item.label}</Text>
                      </View>
                    ))}
                  </View>
                  <View style={s.pillRow}>
                    <View style={[s.pill, { backgroundColor: theme.cardInner }]}>
                      <Text style={[s.pillVal, { color: theme.text }]}>{snap.streak}</Text>
                      <Text style={[s.pillLbl, { color: theme.muted }]}>streak</Text>
                    </View>
                    <View style={[s.pill, { backgroundColor: theme.cardInner }]}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                        <Text style={[s.pillVal, { color: theme.text }]}>{snap.sessionsThisWeek}</Text>
                        {(snap.sessionsThisWeek > 0 || snap.sessionsLastWeek > 0) && (
                          <Text style={{ fontSize: 12, fontWeight: "900", color: snap.sessionsThisWeek > snap.sessionsLastWeek ? theme.green : snap.sessionsThisWeek < snap.sessionsLastWeek ? theme.red : theme.muted }}>
                            {snap.sessionsThisWeek > snap.sessionsLastWeek ? "↑" : snap.sessionsThisWeek < snap.sessionsLastWeek ? "↓" : "→"}
                          </Text>
                        )}
                      </View>
                      <Text style={[s.pillLbl, { color: theme.muted }]}>this week</Text>
                    </View>
                    <View style={[s.pill, { backgroundColor: theme.cardInner }]}>
                      <Text style={[s.pillVal, { color: snap.sleepH != null && snap.sleepH < 6 ? theme.red : theme.text }]}>
                        {snap.sleepH != null ? `${snap.sleepH}h` : "—"}
                      </Text>
                      <Text style={[s.pillLbl, { color: theme.muted }]}>sleep</Text>
                    </View>
                  </View>
                </LinearGradient>
              </View>
            );

            case 'today': {
              const todayTiles = [
                sectionPrefs.showNutrition && <StatTile key="cal" label="Calories" value={snap.caloriesLogged > 0 ? snap.caloriesLogged.toLocaleString() : "0"} sub={snap.caloriesTarget > 0 ? `/ ${snap.caloriesTarget.toLocaleString()} kcal` : "kcal logged"} progress={snap.caloriesTarget > 0 ? snap.caloriesLogged / snap.caloriesTarget : null} color={theme.orange} noProgress={snap.caloriesTarget === 0} onPress={() => router.push("/nutrition")} />,
                sectionPrefs.showWater     && <StatTile key="wat" label="Water" value={`${(snap.waterMl / 1000).toFixed(2)}L`} sub={`/ ${(snap.waterTarget / 1000).toFixed(1)}L target`} progress={snap.waterMl / snap.waterTarget} color={theme.cyan} onPress={() => router.push("/nutrition")} />,
                sectionPrefs.showNutrition && <StatTile key="pro" label="Protein" value={`${snap.proteinLogged}g`} sub={snap.proteinTarget > 0 ? `/ ${snap.proteinTarget}g target` : "logged"} progress={snap.proteinTarget > 0 ? snap.proteinLogged / snap.proteinTarget : null} color={theme.accent} noProgress={snap.proteinTarget === 0} onPress={() => router.push("/nutrition")} />,
                sectionPrefs.showWorkout   && <StatTile key="wrk" label="Workout" value={snap.todaySession ? String(snap.todaySession.label || "Session").slice(0, 9) : "Rest"} sub={snap.todaySession ? `${snap.todaySession.exercises?.length ?? 0} exercises` : snap.lastWorkoutDays != null ? `Last: ${snap.lastWorkoutDays}d ago` : "Ready to start!"} progress={null} color={theme.green} noProgress onPress={() => router.push("/(tabs)/workout")} />,
                sectionPrefs.showHabits    && <StatTile key="hab" label="Habits" value={habits.length > 0 ? `${habits.filter(isDoneToday).length}/${habits.length}` : "—"} sub="done today" progress={habits.length > 0 ? habits.filter(isDoneToday).length / habits.length : null} color={theme.purple} noProgress={habits.length === 0} onPress={() => router.push("/lifestyle")} />,
                <StatTile key="tsk" label="Tasks" value={String(snap.openTodoCount + snap.manualTasksCount)} sub="open today" progress={null} color={theme.pink} noProgress onPress={() => router.push("/calendar")} />,
                <StatTile key="lvc" label="Live Coach" value="mic-outline" sub="Hands-free coaching" progress={null} color={theme.purple} noProgress onPress={() => router.push("/livecoach")} />,
              ].filter(Boolean) as React.ReactElement[];
              const tileRows: React.ReactElement[][] = [];
              for (let i = 0; i < todayTiles.length; i += 2) tileRows.push(todayTiles.slice(i, i + 2));
              if (todayTiles.length === 0 && !snap.todaySession) return null;
              const trainedToday = snap.lastWorkoutDays === 0;
              const session = snap.todaySession;
              return (
                <View key="today">
                  <View style={s.sectionTitleRow}>
                    <Text style={[s.sectionTitle, { color: theme.text }]}>Today</Text>
                  </View>
                  {sectionPrefs.showWorkout && session && (
                    <View style={[s.card, { borderColor: theme.green + "44", backgroundColor: theme.green + "10", marginBottom: 12 }]}>
                      <Text style={{ color: theme.green, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 4 }}>
                        {trainedToday ? "TRAINED TODAY · PLANNED" : "TODAY'S SESSION"}
                      </Text>
                      <Text style={{ color: theme.text, fontSize: 18, fontWeight: "900", marginBottom: 4 }}>
                        {String(session.label || "Workout")}
                      </Text>
                      <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600", marginBottom: 12 }}>
                        {[
                          session.exercises?.length ? `${session.exercises.length} exercises` : null,
                          session.focus || null,
                          trainedToday ? "Already logged — you can still re-run or open Live Coach" : "Not logged yet",
                        ].filter(Boolean).join(" · ")}
                      </Text>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <TouchableOpacity
                          style={{ flex: 1, backgroundColor: theme.green, borderRadius: 12, paddingVertical: 12, alignItems: "center" }}
                          activeOpacity={0.85}
                          onPress={() =>
                            router.push({
                              pathname: "/(tabs)/workout",
                              params: {
                                stagePlan: "1",
                                openActive: "1",
                                t: String(Date.now()),
                              },
                            })
                          }
                        >
                          <Text style={{ color: "#000", fontWeight: "900", fontSize: 13 }}>
                            {trainedToday ? "▶ Train again" : "▶ Start workout"}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={{
                            flex: 1,
                            backgroundColor: theme.cardInner,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: theme.accent + "66",
                            paddingVertical: 12,
                            alignItems: "center",
                          }}
                          activeOpacity={0.85}
                          onPress={() =>
                            router.push({
                              pathname: "/(tabs)/workout",
                              params: {
                                stagePlan: "1",
                                openLiveCoach: "1",
                                t: String(Date.now()),
                              },
                            })
                          }
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <KIcon name="mic-outline" size={15} color={theme.accent} />
                            <Text style={{ color: theme.accent, fontWeight: "900", fontSize: 13 }}>Live Coach</Text>
                          </View>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                  {tileRows.map((row, i) => (
                    <View key={i} style={s.tileRow}>{row}</View>
                  ))}
                </View>
              );
            }

            case 'habits': return (!sectionPrefs.showHabits || habits.length === 0) ? null : (
              <View key="habits">
                <View style={s.sectionTitleRow}>
                  <Text style={[s.sectionTitle, { color: theme.text }]}>Habits</Text>
                </View>
                <View style={s.habitsWrap}>
                  {habits.map(h => {
                    const done = isDoneToday(h);
                    const streak = computeStreak(h);
                    return (
                      <TouchableOpacity key={h.id} style={[s.habitRow, { backgroundColor: theme.card, borderColor: done ? h.color + "55" : theme.border }]} onPress={() => handleToggleHabit(h.id)} activeOpacity={0.85}>
                        <View style={[s.habitIcon, { backgroundColor: h.color + "22" }]}><Text style={{ fontSize: 18 }}>{h.icon}</Text></View>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.habitName, { color: done ? theme.subtle : theme.text, textDecorationLine: done ? "line-through" : "none" }]}>{h.name}</Text>
                          {streak > 0 && <Text style={[s.habitStreak, { color: h.color }]}>{streak} day streak</Text>}
                        </View>
                        <View style={[s.habitCheck, { borderColor: done ? h.color : theme.border, backgroundColor: done ? h.color : "transparent" }]}>
                          {done && <Text style={s.habitCheckMark}>✓</Text>}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            );

            case 'week': return !sectionPrefs.showWorkout ? null : (
              <View key="week">
                <View style={s.sectionTitleRow}>
                  <Text style={[s.sectionTitle, { color: theme.text }]}>This Week</Text>
                </View>
                <View style={[s.card, { flexDirection: "row", gap: 4, paddingHorizontal: 10, paddingVertical: 12 }]}>
                  {(() => {
                    const todayIdx = todayWeekday();
                    return Array.from({ length: 7 }, (_, offset) => {
                      const origIdx = (todayIdx + offset) % 7;
                      const day = WEEKDAYS[origIdx];
                      const match = snap.weekSessions.find((s: any) => Number(s?.weekday) === origIdx);
                      const isToday = offset === 0;
                      const isNext = offset === 1;
                      const isDone = snap.completedWeekdays.includes(origIdx);
                      return (
                        <View key={day} style={[s.dayChip, { backgroundColor: theme.cardInner, borderColor: theme.border }, isToday && { borderColor: theme.accent, backgroundColor: theme.accentSoft }, isNext && { borderColor: theme.borderStrong }, !!match && !isDone && { borderColor: theme.green + "44", backgroundColor: theme.green + "10" }, isDone && { borderColor: theme.green + "88", backgroundColor: theme.green + "20" }]}>
                          <Text style={[s.dayLabel, { color: isToday ? theme.accent : isDone ? theme.green : theme.muted }]}>{isToday ? "NOW" : day}</Text>
                          <Text style={[s.dayValue, { color: match ? theme.text : theme.subtle }]}>{isDone ? "✓" : match ? String(match.label || "W").slice(0, 5) : "—"}</Text>
                        </View>
                      );
                    });
                  })()}
                </View>
              </View>
            );

            case 'water': return !sectionPrefs.showWater ? null : (
              <View key="water" style={[s.card, { marginTop: 12, overflow: 'hidden', padding: 0 }]}>
                <LinearGradient
                  colors={[theme.cyan + '12', theme.card]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{ padding: 14 }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                    <Text style={[s.kicker, { color: theme.cyan }]}>WATER</Text>
                    <Text style={{ color: theme.cyan, fontSize: 13, fontWeight: '900' }}>
                      {(snap.waterMl / 1000).toFixed(2)}L <Text style={{ color: theme.muted, fontWeight: '600' }}>/ {(snap.waterTarget / 1000).toFixed(1)}L</Text>
                    </Text>
                  </View>
                  <View style={{ height: 4, backgroundColor: theme.cardInner, borderRadius: 2, overflow: 'hidden', marginBottom: 12 }}>
                    <LinearGradient
                      colors={[theme.cyan + 'bb', theme.cyan]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ width: `${Math.min(100, Math.round((snap.waterMl / snap.waterTarget) * 100))}%` as any, height: '100%', borderRadius: 2 }}
                    />
                  </View>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {[250, 500, 750, 1000].map(ml => (
                      <TouchableOpacity key={ml} style={[s.waterBtn, { backgroundColor: theme.cyan + "15", borderColor: theme.cyan + "40" }]} onPress={() => handleAddWater(ml)} activeOpacity={0.8}>
                        <Text style={[s.waterBtnTxt, { color: theme.cyan }]}>+{ml < 1000 ? `${ml}ml` : "1L"}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </LinearGradient>
              </View>
            );

            case 'achievements': return achievements.length === 0 ? null : (
              <View key="achievements">
                <View style={s.sectionTitleRow}>
                  <Text style={[s.sectionTitle, { color: theme.text }]}>Achievements</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {(ACHIEVEMENTS as any[]).filter(a => achievements.find((u: any) => u.id === a.id)).map((a: any) => (
                      <View key={a.id} style={[s.achievementBadge, { backgroundColor: theme.card, borderColor: theme.border }]}>
                        <Text style={s.achievementBadgeIcon}>{a.icon}</Text>
                        <Text style={[s.achievementBadgeName, { color: theme.text }]}>{a.title}</Text>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              </View>
            );

            case 'coach': return !(suggestion && !suggestionDismissed) ? null : (
              <View key="coach">
                <View style={s.sectionTitleRow}>
                  <Text style={[s.sectionTitle, { color: theme.text }]}>Coach</Text>
                </View>
                <View style={[s.card, { borderColor: theme.accent + "33", overflow: 'hidden', padding: 0 }]}>
                  <LinearGradient
                    colors={[theme.accent + '10', theme.card]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={{ padding: 16 }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 6 }}>
                      <Text style={[s.kicker, { color: theme.accent, flex: 1 }]}>KIROX COACH</Text>
                      <TouchableOpacity onPress={() => setSuggestionDismissed(true)} hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}>
                        <Text style={{ color: theme.muted, fontSize: 14, fontWeight: "700" }}>✕</Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={() => {
                        if (suggestion.action === "nutrition" || suggestion.action === "water") {
                          router.push("/nutrition");
                        } else if (suggestion.action === "workout") {
                          router.push({
                            pathname: "/(tabs)/workout",
                            params: snap.todaySession
                              ? { stagePlan: "1", openActive: "1", t: String(Date.now()) }
                              : {},
                          });
                        } else if (suggestion.action === "todo") {
                          router.push("/calendar");
                        }
                      }}
                    >
                      <Text style={[s.suggTitle, { color: theme.text }]}>{suggestion.title}</Text>
                      <Text style={[s.suggBody, { color: theme.muted }]}>{suggestion.body}</Text>
                      <View style={[s.suggPill, { backgroundColor: theme.accentSoft, borderColor: theme.borderStrong }]}>
                        <Text style={[s.suggPillTxt, { color: theme.accent }]}>
                          {suggestion.action === "water"
                            ? "Open Nutrition →"
                            : suggestion.action === "workout"
                            ? (snap.todaySession ? "Start today's session →" : "Open Workout →")
                            : suggestion.action === "todo"
                            ? "Open Planner →"
                            : "Open Nutrition →"}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  </LinearGradient>
                </View>
              </View>
            );

            default: return null;
          }
        })}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ── Customise layout modal ── */}
      <Modal visible={customiseVisible} transparent animationType="slide">
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' }}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => setCustomiseVisible(false)} />
          <View style={[s.customiseSheet, { backgroundColor: theme.card, borderColor: theme.border, maxHeight: '85%' }]}>
            <View style={s.customisePill} />
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
              <Text style={[s.customiseTitle, { color: theme.text }]}>Customise Dashboard</Text>
              <TouchableOpacity style={[s.customiseDone, { backgroundColor: theme.accentSoft, borderColor: theme.accent + '50' }]} onPress={() => setCustomiseVisible(false)}>
                <Text style={[{ color: theme.accent, fontSize: 13, fontWeight: '800' }]}>Done</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
            {/* Section toggles */}
            <Text style={[s.customiseSectionLabel, { color: theme.muted }]}>Show / hide sections</Text>
            {([
              { key: 'showNutrition', label: 'Nutrition',      hint: 'Calories & protein tracking' },
              { key: 'showWater',     label: 'Water tracking', hint: 'Water tile & widget' },
              { key: 'showWorkout',   label: 'Workouts',       hint: 'Workout tile & weekly plan' },
              { key: 'showHabits',    label: 'Habits',         hint: 'Habits tile & checklist' },
            ] as { key: keyof typeof sectionPrefs; label: string; hint: string }[]).map(({ key, label, hint }) => (
              <View key={key} style={[s.customiseRow, { borderColor: theme.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.customiseRowLabel, { color: theme.text }]}>{label}</Text>
                  <Text style={{ color: theme.muted, fontSize: 11, marginTop: 1 }}>{hint}</Text>
                </View>
                <Switch
                  value={sectionPrefs[key]}
                  onValueChange={async (val) => {
                    const next = { ...sectionPrefs, [key]: val };
                    setSectionPrefs(next);
                    await saveSectionPrefs(next);
                  }}
                  trackColor={{ false: theme.border, true: theme.accent + '88' }}
                  thumbColor={sectionPrefs[key] ? theme.accent : theme.muted}
                />
              </View>
            ))}

            {/* Section order */}
            <Text style={[s.customiseSectionLabel, { color: theme.muted, marginTop: 14 }]}>Section order</Text>
            {dashOrder.map((key, idx) => (
              <View key={key} style={[s.customiseRow, { borderColor: theme.border }]}>
                <Text style={[s.customiseRowIcon]}>≡</Text>
                <Text style={[s.customiseRowLabel, { color: theme.text }]}>{SECTION_LABELS[key] ?? key}</Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity style={[s.customiseArrow, { opacity: idx === 0 ? 0.2 : 1, backgroundColor: theme.cardInner }]} onPress={() => moveSection(key, -1)} disabled={idx === 0}>
                    <Text style={{ color: theme.text, fontSize: 14, fontWeight: '900' }}>↑</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.customiseArrow, { opacity: idx === dashOrder.length - 1 ? 0.2 : 1, backgroundColor: theme.cardInner }]} onPress={() => moveSection(key, 1)} disabled={idx === dashOrder.length - 1}>
                    <Text style={{ color: theme.text, fontSize: 14, fontWeight: '900' }}>↓</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

    </>
  );
}

function makeStyles(theme: any) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.bg },
    content: { paddingHorizontal: 20, paddingTop: 56, paddingBottom: 120 },

    header: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 },
    greeting: { color: theme.muted, fontSize: 13, fontWeight: "700", letterSpacing: 0.3, marginBottom: 2 },
    date: { color: theme.text, fontSize: 28, fontWeight: "900", letterSpacing: -0.8 as any },
    weatherInline: { fontSize: 12, fontWeight: "700" },
    avatarBtn: { alignItems: "center", gap: 2 },
    avatarHint: { fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5 },
    kiroxIconWrap: { width: 48, height: 48, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },

    errorBanner: { borderRadius: 12, borderWidth: 1, padding: 12, marginBottom: 12 },
    errorTxt: { fontSize: 13, fontWeight: "700" },

    card: { backgroundColor: theme.card, borderRadius: 22, borderWidth: 1, borderColor: theme.border, padding: 16, marginBottom: 12 },

    kicker: { fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 4 },

    readinessRow: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
    readinessTitle: { fontSize: 22, fontWeight: "900" },
    readinessRing: { width: 80, height: 80, borderRadius: 40, borderWidth: 3, alignItems: "center", justifyContent: "center" },
    readinessScore: { fontSize: 30, fontWeight: "900", lineHeight: 34 },
    progressTrack: { height: 8, borderRadius: 4, overflow: "hidden", marginBottom: 14 },
    pillRow: { flexDirection: "row", gap: 8 },
    pill: { flex: 1, borderRadius: 12, paddingVertical: 10, alignItems: "center" },
    pillVal: { fontSize: 16, fontWeight: "900" },
    pillLbl: { fontSize: 10, fontWeight: "700", marginTop: 2 },

    sectionTitleRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, marginBottom: 12, marginTop: 8, paddingLeft: 12, borderLeftWidth: 3, borderLeftColor: theme.accent },
    sectionAccent: { width: 3, height: 18, borderRadius: 2 },
    sectionTitle: { fontSize: 20, fontWeight: "900", letterSpacing: -0.3 as any },

    tileRow: { flexDirection: "row", gap: TILE_GAP, marginBottom: TILE_GAP },

    habitsWrap: { gap: 10 },
    habitRow: { flexDirection: "row", alignItems: "center", borderRadius: 18, borderWidth: 1, padding: 14, gap: 14 },
    habitIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
    habitName: { fontSize: 15, fontWeight: "800" },
    habitStreak: { fontSize: 11, fontWeight: "700", marginTop: 3 },
    habitCheck: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, alignItems: "center", justifyContent: "center" },
    habitCheckMark: { color: "#fff", fontSize: 15, fontWeight: "900" },

    dayChip: { flex: 1, borderRadius: 10, borderWidth: 1, paddingVertical: 9, alignItems: "center" },
    dayLabel: { fontSize: 10, fontWeight: "900", marginBottom: 3 },
    dayValue: { fontSize: 10, fontWeight: "800", textAlign: "center" },

    waterBtn: { flex: 1, borderRadius: 10, borderWidth: 1, paddingVertical: 10, alignItems: "center" },
    waterBtnTxt: { fontSize: 12, fontWeight: "900" },

    suggTitle: { fontSize: 18, fontWeight: "900", marginBottom: 4 },
    suggBody: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
    suggPill: { alignSelf: "flex-start", borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
    suggPillTxt: { fontSize: 12, fontWeight: "800" },

    breakdownRow: { flexDirection: "row", gap: 8, marginBottom: 14, marginTop: 4 },
    breakdownItem: { flex: 1, alignItems: "center", gap: 4 },
    breakdownIcon: { fontSize: 13 },
    breakdownBar: { width: "100%", height: 5, borderRadius: 3, overflow: "hidden" },
    breakdownLabel: { fontSize: 8, fontWeight: "700", textAlign: "center" as const },

    achievementToast: { flexDirection: "row", alignItems: "center", borderRadius: 16, borderWidth: 1, padding: 14, marginBottom: 12, gap: 12 },
    achievementToastIcon: { fontSize: 24 },
    achievementToastLabel: { fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 2 },
    achievementToastTitle: { fontSize: 16, fontWeight: "900" },
    achievementToastDesc: { fontSize: 12, marginTop: 2 },
    achievementBadge: { borderRadius: 14, borderWidth: 1, padding: 12, alignItems: "center", gap: 4, minWidth: 72 },
    achievementBadgeIcon: { fontSize: 22 },
    achievementBadgeName: { fontSize: 10, fontWeight: "800", textAlign: "center" },


    unreadDot:      { position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#ef4444', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3, borderWidth: 2, borderColor: theme.bg },
    unreadDotText:  { color: '#fff', fontSize: 9, fontWeight: '900' },
    unreadBanner:   { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 10 },
    unreadBannerText: { flex: 1, fontSize: 13, fontWeight: '800' },

    customiseSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, padding: 20, paddingBottom: 40 },
    customisePill:  { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', alignSelf: 'center', marginBottom: 16 },
    customiseTitle: { fontSize: 18, fontWeight: '900', flex: 1 },
    customiseSectionLabel: { fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 },
    customiseDone:  { borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 7 },
    customiseRow:   { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1 },
    customiseRowIcon: { color: '#475569', fontSize: 18, width: 20, textAlign: 'center' },
    customiseRowLabel: { flex: 1, fontSize: 15, fontWeight: '700' },
    customiseArrow: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },

    // Profile card
    profileCard:         { borderRadius: 20, borderWidth: 1, padding: 14, marginBottom: 14, overflow: 'hidden' },
    profileTop:          { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
    profileRing:         { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
    profileAvatarInner:  { width: 52, height: 52, borderRadius: 26, overflow: 'hidden', borderWidth: 2 },
    profileAvatarImg:    { width: 52, height: 52 },
    profileAvatarGrad:   { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
    profileAvatarInitials:{ color: '#fff', fontSize: 18, fontWeight: '900' },
    profileName:         { fontSize: 16, fontWeight: '900', marginBottom: 2 },
    profileBio:          { fontSize: 12, marginBottom: 5 },
    profileStats:        { flexDirection: 'row', alignItems: 'center' },
    profileStatVal:      { fontSize: 22, fontWeight: '900' },
    profileStatLbl:      { fontSize: 11, fontWeight: '800', textTransform: 'uppercase' as const, letterSpacing: 0.4 },
    profileLatestPost:   { height: 160, borderRadius: 12, overflow: 'hidden', backgroundColor: '#0d1117', position: 'relative' },
    profilePostPlay:     { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 6, width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
    profileLatestMeta:   { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 10, gap: 2 },
    profileLatestLoc:    { color: 'rgba(255,255,255,0.75)', fontSize: 10, fontWeight: '700' },
    profileLatestCaption:{ color: '#fff', fontSize: 11, fontWeight: '700' },

    // Feature entry cards
    featureCard:       { backgroundColor: theme.card, borderRadius: 22, borderWidth: 1, borderColor: theme.border, padding: 16, marginBottom: 12, overflow: 'hidden' },
    featureRow:        { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, marginBottom: 14 },
    featureIconBubble: { width: 52, height: 52, borderRadius: 16, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 1 },
    featureEmoji:      { fontSize: 26 },
    featureLabel:      { fontSize: 10, fontWeight: '900', textTransform: 'uppercase' as const, letterSpacing: 0.8, marginBottom: 3 },
    featureHeading:    { fontSize: 17, fontWeight: '900', letterSpacing: -0.3 as any, lineHeight: 22 },
    featureSub:        { fontSize: 12, fontWeight: '600', marginTop: 3, lineHeight: 17 },
    featurePillRow:    { flexDirection: 'row' as const, gap: 8 },
    featurePill:       { flex: 1, borderRadius: 12, paddingVertical: 9, alignItems: 'center' as const, gap: 2 },
    featurePillVal:    { fontSize: 18, fontWeight: '900' },
    featurePillLbl:    { fontSize: 10, fontWeight: '700' },

    // Profile stat grid
    profileStatGrid:   { flexDirection: 'row' as const, gap: 8, marginTop: 4 },
    profileStatItem:   { flex: 1, borderRadius: 14, borderWidth: 1, paddingVertical: 12, alignItems: 'center' as const, gap: 2 },
  });
}
