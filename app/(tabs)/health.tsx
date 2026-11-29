import { useIsFocused } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { loadCardioLog, loadCardioPrefs } from '../../components/cardio/cardioStorage';
import { DEFAULT_DASHBOARD_GOALS, normaliseDashboardGoals } from '../../components/cardio/cardioUtils';
import {
    getWaterForDate,
    loadNutritionLog,
    loadNutritionPlan,
    saveNutritionPlan,
} from '../../components/nutritionStore';
import {
    loadPlanSetup,
    loadUserProfile,
    loadWorkoutLog,
    loadWorkoutPlan,
} from '../../components/workoutStore';
import { useTheme } from '../../contexts/ThemeContext';
import { endFast, FASTING_PRESETS, loadFastingHistory, loadFastingState, startFast } from '../../lib/fastingStore';
import { loadMeasurements, logMeasurements, MEASUREMENT_FIELDS } from '../../lib/measurementsStore';
import {
    cancelReminder,
    requestNotificationPermissions,
    scheduleDailyReminder,
    setupNotificationHandler,
    TIMING_HOURS,
} from '../../lib/notificationStore';
import { deletePhoto, loadPhotos, savePhoto } from '../../lib/photoStore';
import { loadSleepLog, logSleep, QUALITY_LABELS, sleepStats } from '../../lib/sleepStore';
import {
    addSupplement,
    deleteSupplement,
    goalSuggestions,
    loadSupplements,
    TIMING_OPTIONS,
    updateSupplement,
} from '../../lib/supplementStore';
import { convertHeight, convertWeight, formatHeight, formatWeight, getUnits } from '../../lib/unitsStore';
import { loadWeightLog, logWeight } from '../../lib/weightStore';
import BackButton from '../../components/BackButton';

const AMBER = '#f59e0b';
const RED = '#ef4444';
const PURPLE = '#a78bfa';

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function navyBodyFat(sex: string, heightCm: number, waistCm: number, neckCm: number, hipsCm = 0) {
  if (!heightCm || !waistCm || !neckCm) return null;
  const isFemale = sex?.toLowerCase() === 'female';
  let bf: number;
  if (isFemale) {
    if (!hipsCm) return null;
    bf = 163.205 * Math.log10(waistCm + hipsCm - neckCm) - 97.684 * Math.log10(heightCm) - 78.387;
  } else {
    if (waistCm <= neckCm) return null;
    bf = 86.010 * Math.log10(waistCm - neckCm) - 70.041 * Math.log10(heightCm) + 36.76;
  }
  return bf > 3 && bf < 60 ? Math.round(bf * 10) / 10 : null;
}

function bfCategory(bf: number, sex: string) {
  const f = sex?.toLowerCase() === 'female';
  if (bf < (f ? 10 : 5))  return { label: 'Essential', color: '#a78bfa' };
  if (bf < (f ? 21 : 14)) return { label: 'Athlete',   color: '#10b981' };
  if (bf < (f ? 25 : 18)) return { label: 'Fitness',   color: '#60a5fa' };
  if (bf < (f ? 32 : 25)) return { label: 'Average',   color: '#f59e0b' };
  return { label: 'Above Average', color: '#ef4444' };
}

function danielsVO2max(distanceM: number, durationS: number) {
  if (distanceM < 1000 || durationS < 60) return null;
  const t = durationS / 60;
  const v = distanceM / t;
  const vo2 = -4.60 + 0.182258 * v + 0.000104 * v * v;
  const pct = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
  if (pct <= 0) return null;
  const result = vo2 / pct;
  return result > 10 && result < 90 ? Math.round(result * 10) / 10 : null;
}

function vo2Category(v: number) {
  if (v >= 55) return { label: 'Elite', color: '#a78bfa' };
  if (v >= 47) return { label: 'Excellent', color: '#10b981' };
  if (v >= 40) return { label: 'Good', color: '#60a5fa' };
  if (v >= 33) return { label: 'Average', color: '#f59e0b' };
  if (v >= 26) return { label: 'Below Average', color: '#f97316' };
  return { label: 'Poor', color: '#ef4444' };
}

function bestVO2maxFromLog(cardioLog: any[]) {
  const runs = (cardioLog || []).filter(e =>
    (e.activityId === 'run' || e.activityId === 'treadmill') &&
    Number(e.distanceM) >= 1000 && Number(e.durationS) >= 60
  );
  let best: number | null = null;
  for (const entry of runs) {
    const v = danielsVO2max(Number(entry.distanceM), Number(entry.durationS));
    if (v !== null && (best === null || v > best)) best = v;
  }
  return best;
}

function epley1RM(weight: number, reps: number) {
  if (!weight || !reps) return 0;
  if (reps === 1) return weight;
  return Math.round(weight * (1 + reps / 30));
}

function daysAgo(iso: string) {
  if (!iso) return null;
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${d}d ago`;
}

function ring(value: number, total: number, color: string, size = 64) {
  const pct = total > 0 ? Math.min(1, value / total) : 0;
  return { pct, color };
}

function ProgressBar({ value, total, color }: { value: number; total: number; color?: string }) {
  const { theme } = useTheme();
  const pct = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <View style={{ height: 4, backgroundColor: theme.cardInner, borderRadius: 2, overflow: 'hidden', marginTop: 4 }}>
      <View style={{ height: 4, borderRadius: 2, width: `${Math.round(pct * 100)}%` as any, backgroundColor: color || theme.accent }} />
    </View>
  );
}

function StatRow({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: theme.border }}>
      <Text style={{ color: theme.muted, fontSize: 14, fontWeight: '600' }}>{label}</Text>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>{value}</Text>
        {sub ? <Text style={{ color: theme.muted, fontSize: 11, marginTop: 2, textAlign: 'right' }}>{sub}</Text> : null}
      </View>
    </View>
  );
}

function SectionCard({ title, icon, children, tone }: any) {
  const { theme } = useTheme();
  const t = tone || theme.accent;
  return (
    <View style={{ backgroundColor: theme.card, borderWidth: 1, borderColor: t + '30', borderRadius: 20, overflow: 'hidden' }}>
      <LinearGradient
        colors={[t + '10', 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1.5, y: 1 }}
        style={{ padding: 16, gap: 2 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <View style={{ width: 3, height: 18, borderRadius: 2, backgroundColor: t }} />
          <Text style={{ fontSize: 18 }}>{icon}</Text>
          <Text style={{ fontSize: 14, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5, color: t }}>{title}</Text>
        </View>
        {children}
      </LinearGradient>
    </View>
  );
}

const KEY_LIFTS = ['Bench Press', 'Back Squat', 'Deadlift', 'Overhead Press (Barbell)', 'Pull-up'];

export default function HealthTab() {
  const { theme } = useTheme();
  // Re-declare from theme so inline JSX styles are dynamic
  const BG = theme.bg, CARD = theme.card, CARD2 = theme.cardInner, BORDER = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, ACCENT = theme.accent, GREEN = theme.green, CYAN = theme.cyan;

  const router = useRouter();
  const isFocused = useIsFocused();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [units, setUnits] = useState<any>({ weight: 'kg', height: 'cm' });
  const [nutPlan, setNutPlan] = useState<any>(null);
  const [nutLog, setNutLog] = useState<any[]>([]);
  const [waterMl, setWaterMl] = useState(0);
  const [workoutLog, setWorkoutLog] = useState<any[]>([]);
  const [plan, setPlan] = useState<any>(null);
  const [lifts, setLifts] = useState<{ name: string; weight: number; reps: number; est1RM: number }[]>([]);
  const [cardioLog, setCardioLog] = useState<any[]>([]);
  const [measurements, setMeasurements] = useState<any[]>([]);
  const [measModalOpen, setMeasModalOpen] = useState(false);
  const [measInputs, setMeasInputs] = useState<Record<string, string>>({});
  const [sleepLog, setSleepLog] = useState<any[]>([]);
  const [sleepModalOpen, setSleepModalOpen] = useState(false);
  const [sleepHours, setSleepHours] = useState('7.5');
  const [sleepQuality, setSleepQuality] = useState(3);
  const [photos, setPhotos] = useState<any[]>([]);
  const [fastingState, setFastingState] = useState<any>({ fastingStart: null, goalHours: 16 });
  const [fastingElapsed, setFastingElapsed] = useState(0);
  const [fastingPresetOpen, setFastingPresetOpen] = useState(false);
  const timerRef = useRef<any>(null);
  const [weightLog, setWeightLog] = useState<any[]>([]);
  const [weightModalOpen, setWeightModalOpen] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [weightSaving, setWeightSaving] = useState(false);
  const [planSetup, setPlanSetup] = useState<any>(null);
  const [fastingHistory, setFastingHistory] = useState<any[]>([]);
  const [supplements, setSupplements] = useState<any[]>([]);
  const [suppModalOpen, setSuppModalOpen] = useState(false);
  const [suppName, setSuppName] = useState('');
  const [suppType, setSuppType] = useState<'supplement'|'medication'>('supplement');
  const [suppDose, setSuppDose] = useState('');
  const [suppTiming, setSuppTiming] = useState<string[]>([]);
  const [suppNotes, setSuppNotes] = useState('');
  const [suppSaving, setSuppSaving] = useState(false);
  const [comparePhotos, setComparePhotos] = useState<string[]>([]);
  const [cardioGoals, setCardioGoals] = useState(normaliseDashboardGoals(DEFAULT_DASHBOARD_GOALS));
  const [nutGoalsOpen, setNutGoalsOpen] = useState(false);
  const [nutGoalsInput, setNutGoalsInput] = useState({ calories: '', protein: '', carbs: '', fat: '', water: '' });
  const [nutGoalsSaving, setNutGoalsSaving] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const today = todayKey();
      const [prof, u, np, nl, water, wlog, wplan, supps, wts, fasting, clog, meas, slog, ph, ps, fhist, cprefs] = await Promise.all([
        loadUserProfile(),
        getUnits(),
        loadNutritionPlan(),
        loadNutritionLog(today),
        getWaterForDate(today),
        loadWorkoutLog(),
        loadWorkoutPlan(),
        loadSupplements(),
        loadWeightLog(),
        loadFastingState(),
        loadCardioLog(),
        loadMeasurements(),
        loadSleepLog(),
        loadPhotos(),
        loadPlanSetup(),
        loadFastingHistory(),
        loadCardioPrefs().catch(() => null),
      ]);

      setProfile(prof);
      setUnits(u);
      setNutPlan(np);
      setNutLog(Array.isArray(nl) ? nl : []);
      setWaterMl(Number(water) || 0);
      setWorkoutLog(Array.isArray(wlog) ? wlog : []);
      setPlan(wplan);
      setSupplements(Array.isArray(supps) ? supps : []);
      setWeightLog(Array.isArray(wts) ? wts : []);
      if (fasting) setFastingState(fasting);
      setCardioLog(Array.isArray(clog) ? clog : []);
      setMeasurements(Array.isArray(meas) ? meas : []);
      if (cprefs?.dashboardGoals) setCardioGoals(normaliseDashboardGoals(cprefs.dashboardGoals));
      setSleepLog(Array.isArray(slog) ? slog : []);
      setPhotos(Array.isArray(ph) ? ph : []);
      setPlanSetup(ps || null);
      setFastingHistory(Array.isArray(fhist) ? fhist : []);

      // Compute best lifts from log
      const bestMap: Record<string, { weight: number; reps: number }> = {};
      const log = Array.isArray(wlog) ? wlog : [];
      for (const entry of log) {
        const exercises = entry?.session?.exercises || [];
        for (const ex of exercises) {
          const name = String(ex?.name || '').trim();
          if (!KEY_LIFTS.some(k => name.toLowerCase().includes(k.toLowerCase()))) continue;
          const sets = (entry?.sessionEdits?.[ex.id]?.sets || ex?.sets || []) as any[];
          const doneMap = entry?.done?.[ex.id] || {};
          sets.forEach((set: any, idx: number) => {
            if (!doneMap[idx]) return;
            const w = Number(String(set?.weight || '0').replace(/[^0-9.]/g, ''));
            const r = Number(String(set?.reps || '0').match(/(\d+)/)?.[1] || '0');
            if (!w) return;
            const key = name;
            const prev = bestMap[key];
            const e1 = epley1RM(w, r);
            if (!prev || e1 > epley1RM(prev.weight, prev.reps)) {
              bestMap[key] = { weight: w, reps: r };
            }
          });
        }
      }

      const liftsList = Object.entries(bestMap).map(([name, { weight, reps }]) => ({
        name,
        weight,
        reps,
        est1RM: epley1RM(weight, reps),
      })).sort((a, b) => b.est1RM - a.est1RM).slice(0, 5);

      setLifts(liftsList);
    } catch (e) {
      console.log('HealthTab load failed', e);
      setLoadError(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (isFocused) loadAll();
  }, [isFocused, loadAll]);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (fastingState?.fastingStart) {
      const tick = () => setFastingElapsed(Date.now() - new Date(fastingState.fastingStart).getTime());
      tick();
      timerRef.current = setInterval(tick, 1000);
    } else {
      setFastingElapsed(0);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [fastingState?.fastingStart]);

  const s = useMemo(() => StyleSheet.create({
    screen: { flex: 1, backgroundColor: BG },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    content: { padding: 16, paddingTop: 10, paddingBottom: 40, gap: 14 },
    title: { color: TEXT, fontSize: 34, fontWeight: '900', letterSpacing: -0.8 as any },
    subtitle: { color: MUTED, fontSize: 13, marginTop: 2, marginBottom: 6, fontWeight: '700' },
    sectionCard: { backgroundColor: CARD, borderWidth: 1, borderRadius: 18, padding: 16, gap: 2 },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
    sectionIcon: { fontSize: 18 },
    sectionTitle: { fontSize: 14, fontWeight: '900', textTransform: 'uppercase' as const, letterSpacing: 0.5 },
    statRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: BORDER },
    statLabel: { color: MUTED, fontSize: 14, fontWeight: '600' },
    statValue: { color: TEXT, fontSize: 15, fontWeight: '800' },
    statSub: { color: MUTED, fontSize: 11, marginTop: 2, textAlign: 'right' as const },
    nutRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
    nutBlock: { flex: 1, backgroundColor: CARD2, borderRadius: 12, padding: 12, alignItems: 'center' },
    nutVal: { color: TEXT, fontSize: 20, fontWeight: '900' },
    nutLabel: { color: MUTED, fontSize: 11, fontWeight: '700', marginTop: 2 },
    nutTarget: { color: MUTED, fontSize: 10, marginTop: 3 },
    linkBtn: { marginTop: 12, borderWidth: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
    linkBtnText: { fontSize: 13, fontWeight: '800' },
    liftNote: { color: MUTED, fontSize: 12, marginBottom: 8 },
    liftRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: BORDER },
    liftName: { color: TEXT, fontSize: 14, fontWeight: '700' },
    liftSub: { color: MUTED, fontSize: 12, marginTop: 2 },
    liftBadge: { backgroundColor: CARD2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center' },
    liftBadgeText: { color: CYAN, fontSize: 16, fontWeight: '900' },
    liftBadgeLabel: { color: MUTED, fontSize: 10, fontWeight: '700', marginTop: 1 },
    quickRow: { flexDirection: 'row', gap: 12 },
    quickBtn: { flex: 1, backgroundColor: CARD, borderWidth: 1, borderRadius: 16, paddingVertical: 20, alignItems: 'center', gap: 6 },
    quickIcon: { fontSize: 28 },
    quickLabel: { fontSize: 14, fontWeight: '900' },
    empty: { color: MUTED, fontSize: 13, lineHeight: 20, paddingVertical: 8 },
  }), [theme]);

  const s2 = useMemo(() => StyleSheet.create({
    muscleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
    muscleChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, borderWidth: 1, gap: 2 },
    muscleChipName: { fontSize: 12, fontWeight: '700' },
    muscleChipSets: { fontSize: 11, fontWeight: '600', opacity: 0.8 },
    vo2Bar: { height: 8, backgroundColor: BORDER, borderRadius: 4, overflow: 'hidden', marginBottom: 4 },
    vo2Fill: { height: 8, borderRadius: 4 },
    fastProgressTrack: { height: 8, backgroundColor: BORDER, borderRadius: 4, overflow: 'hidden', marginBottom: 12 },
    fastProgressFill: { height: 8, borderRadius: 4 },
    fastRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    fastTimer: { fontSize: 24, fontWeight: '900', letterSpacing: 1 },
    fastGoalLabel: { color: MUTED, fontSize: 12, marginTop: 2 },
    fastEndBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: RED + '22', borderWidth: 1, borderColor: RED + '55' },
    fastEndBtnTxt: { color: RED, fontSize: 13, fontWeight: '800' },
    fastPresets: { marginTop: 8, gap: 8 },
    fastPresetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: BORDER },
    fastPresetLabel: { color: CYAN, fontSize: 16, fontWeight: '900', width: 48 },
    fastPresetDesc: { color: MUTED, fontSize: 13, flex: 1 },
    fastStatChip: { flex: 1, backgroundColor: BG, borderRadius: 10, borderWidth: 1, borderColor: BORDER, padding: 10, alignItems: 'center' },
    fastStatVal: { fontSize: 18, fontWeight: '900' },
    fastStatLabel: { color: MUTED, fontSize: 10, fontWeight: '700', marginTop: 2 },
    chartRow: { flexDirection: 'row', alignItems: 'flex-end', height: 60, gap: 2, marginBottom: 4 },
    chartBarWrap: { flex: 1, justifyContent: 'flex-end' },
    chartBar: { width: '100%', borderRadius: 2, minHeight: 4 },
    chartMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
    chartMetaLabel: { color: MUTED, fontSize: 10 },
    chartChange: { fontSize: 13, fontWeight: '800' },
    suppRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: BORDER },
    suppName: { color: TEXT, fontSize: 14, fontWeight: '700' },
    suppMeta: { color: MUTED, fontSize: 12, marginTop: 2 },
    suppDel: { padding: 8 },
    suppDelTxt: { color: RED, fontSize: 14, fontWeight: '700' },
    suppAddBtn: { backgroundColor: CYAN + '22', borderWidth: 1, borderColor: CYAN + '55', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
    suppAddBtnTxt: { color: CYAN, fontSize: 12, fontWeight: '800' },
    suggBox: { marginTop: 16, borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 12 },
    suggTitle: { color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' as const, letterSpacing: 0.5, marginBottom: 8 },
    suggRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: BORDER },
    suggName: { color: TEXT, fontSize: 13, fontWeight: '700' },
    suggMeta: { color: CYAN, fontSize: 11, marginTop: 1 },
    suggReason: { color: MUTED, fontSize: 11, marginTop: 2, lineHeight: 15 },
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: CARD, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 40, gap: 10 },
    sheetTitle: { color: TEXT, fontSize: 18, fontWeight: '900', marginBottom: 4 },
    typeRow: { flexDirection: 'row', gap: 8 },
    typeBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: BORDER, alignItems: 'center' },
    typeBtnActive: { borderColor: CYAN, backgroundColor: CYAN + '22' },
    typeBtnTxt: { color: MUTED, fontSize: 13, fontWeight: '700' },
    typeBtnTxtActive: { color: CYAN },
    input: { backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 10, padding: 12, color: TEXT, fontSize: 14 },
    timingLabel: { color: MUTED, fontSize: 12, fontWeight: '700', marginTop: 4 },
    timingGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    timingChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: BORDER, backgroundColor: CARD2 },
    timingChipActive: { borderColor: CYAN, backgroundColor: CYAN + '22' },
    timingChipTxt: { color: MUTED, fontSize: 12, fontWeight: '600' },
    timingChipTxtActive: { color: CYAN },
    sheetBtns: { flexDirection: 'row', gap: 10, marginTop: 8 },
    cancelBtn: { flex: 1, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: BORDER, alignItems: 'center' },
    cancelBtnTxt: { color: MUTED, fontSize: 14, fontWeight: '700' },
    saveBtn: { flex: 2, paddingVertical: 14, borderRadius: 12, backgroundColor: CYAN, alignItems: 'center' },
    saveBtnDisabled: { opacity: 0.4 },
    saveBtnTxt: { color: '#000', fontSize: 14, fontWeight: '900' },
  }), [theme]);

  if (loading) {
    return (
      <SafeAreaView style={[s.screen, { backgroundColor: BG }]} edges={['top']}>
        <View style={s.center}>
          <ActivityIndicator color={ACCENT} />
        </View>
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView style={[s.screen, { backgroundColor: BG }]} edges={['top']}>
        <View style={s.center}>
          <Text style={{ color: RED, fontSize: 15, fontWeight: '700', textAlign: 'center', paddingHorizontal: 32 }}>
            Could not load health data.{'\n'}Pull down to retry.
          </Text>
          <TouchableOpacity onPress={loadAll} style={{ marginTop: 16, paddingHorizontal: 24, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: RED + '44' }}>
            <Text style={{ color: RED, fontSize: 14, fontWeight: '800' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // Nutrition totals
  const todayKcal = nutLog.reduce((a: number, f: any) => a + (Number(f?.calories) || 0), 0);
  const todayProtein = nutLog.reduce((a: number, f: any) => a + (Number(f?.macros?.proteinG || f?.macros?.p) || 0), 0);
  const targetKcal = nutPlan?.calories || 0;
  const targetProtein = nutPlan?.targets?.macros?.proteinG || nutPlan?.macros?.proteinG || 0;
  const targetWater = nutPlan?.waterTargetMl || 3000;

  // Training stats
  const thisWeekStart = new Date();
  thisWeekStart.setDate(thisWeekStart.getDate() - thisWeekStart.getDay());
  thisWeekStart.setHours(0, 0, 0, 0);
  const sessionsThisWeek = workoutLog.filter((e: any) => {
    const t = e?.finishedAt ? new Date(e.finishedAt).getTime() : 0;
    return t >= thisWeekStart.getTime();
  }).length;
  const lastSession = workoutLog[0] || null;

  // Streak — consecutive training days (matches dashboard logic)
  const streak = (() => {
    const dayKeys = new Set(
      workoutLog.map((e: any) => {
        if (e?.dateKey) return String(e.dateKey);
        const raw = e?.finishedAt || e?.startedAt;
        if (!raw) return '';
        const d = new Date(raw);
        if (!Number.isFinite(d.getTime())) return '';
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }).filter(Boolean)
    );
    let s = 0;
    const today = new Date();
    for (let i = 0; i < 365; i++) {
      const probe = new Date(today);
      probe.setDate(today.getDate() - i);
      const k = `${probe.getFullYear()}-${String(probe.getMonth() + 1).padStart(2, '0')}-${String(probe.getDate()).padStart(2, '0')}`;
      if (dayKeys.has(k)) s++;
      else if (i === 0) continue;
      else break;
    }
    return s;
  })();

  // Profile display
  const profileWeight = profile?.weight ? Number(profile.weight) : null;
  const profileHeight = profile?.height ? Number(profile.height) : null;
  const displayWeight = profileWeight ? convertWeight(profileWeight, 'kg', units.weight) : null;
  const displayHeight = profileHeight ? convertHeight(profileHeight, 'cm', units.height) : null;

  // BMI
  const bmi = profileWeight && profileHeight
    ? (profileWeight / Math.pow(profileHeight / 100, 2))
    : null;
  const bmiLabel = bmi
    ? bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy' : bmi < 30 ? 'Overweight' : 'Obese'
    : null;
  const bmiColor = bmi
    ? bmi < 18.5 ? AMBER : bmi < 25 ? GREEN : bmi < 30 ? AMBER : RED
    : MUTED;

  const goal = profile?.goal || plan?.goal || '—';
  const suggestions = goalSuggestions(goal);

  // Muscle group weekly summary
  const muscleGroupSets = (() => {
    const map: Record<string, number> = {};
    for (const entry of workoutLog) {
      const t = entry?.finishedAt ? new Date(entry.finishedAt).getTime() : 0;
      if (t < thisWeekStart.getTime()) continue;
      const exercises = entry?.session?.exercises || [];
      for (const ex of exercises) {
        const group = String(ex?.group || '').trim();
        if (!group) continue;
        const doneMap = entry?.done?.[ex?.id] || {};
        const sets = entry?.sessionEdits?.[ex?.id]?.sets || ex?.sets || [];
        const doneSets = sets.filter((_: any, i: number) => doneMap[i]).length;
        if (doneSets > 0) map[group] = (map[group] || 0) + doneSets;
      }
    }
    return map;
  })();
  const muscleGroups = Object.entries(muscleGroupSets).sort((a, b) => b[1] - a[1]);

  const GROUP_COLORS: Record<string, string> = {
    'Chest': '#3B82F6', 'Back': '#10B981', 'Shoulders': '#F59E0B',
    'Biceps': '#EC4899', 'Triceps': '#F43F5E', 'Core': '#06B6D4',
    'Legs - Quads': '#8B5CF6', 'Legs - Hamstrings': '#7C3AED',
    'Legs - Glutes': '#A78BFA', 'Legs - Calves': '#C4B5FD',
    'Conditioning': '#EF4444', 'Isometric / Rehab': '#94A3B8',
  };

  // Fasting helpers
  const fastElapsedHours = fastingElapsed / 3600000;
  const fastGoalHours = fastingState?.goalHours || 16;
  const fastPct = Math.min(1, fastElapsedHours / fastGoalHours);
  const fastDone = fastElapsedHours >= fastGoalHours;
  const fmtFastTime = (ms: number) => {
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${h}h ${String(m).padStart(2,'0')}m ${String(s).padStart(2,'0')}s`;
  };

  const handleStartFast = async (hours: number) => {
    const state = await startFast(hours);
    setFastingState(state);
    setFastingPresetOpen(false);
  };

  const handleEndFast = () => {
    Alert.alert('End fast?', `You've fasted ${fmtFastTime(fastingElapsed)}. Record and stop?`, [
      { text: 'Keep going', style: 'cancel' },
      { text: 'End fast', style: 'destructive', onPress: async () => {
        const state = await endFast(fastingState.fastingStart, fastGoalHours);
        setFastingState(state);
        const hist = await loadFastingHistory();
        setFastingHistory(Array.isArray(hist) ? hist : []);
      }},
    ]);
  };

  const handleLogWeight = async () => {
    const kg = parseFloat(weightInput.replace(',', '.'));
    if (!kg || kg < 20 || kg > 400) { Alert.alert('Invalid weight', 'Enter a weight between 20 and 400.'); return; }
    setWeightSaving(true);
    const next = await logWeight(kg);
    setWeightLog(next);
    setWeightModalOpen(false);
    setWeightInput('');
    setWeightSaving(false);
  };

  const openSuppModal = () => {
    setSuppName(''); setSuppType('supplement'); setSuppDose('');
    setSuppTiming([]); setSuppNotes(''); setSuppModalOpen(true);
  };

  const handleAddPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow photo access in your device settings.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
    if (result.canceled || !result.assets?.[0]?.uri) return;
    const next = await savePhoto(result.assets[0].uri, { weight: weightLog[0]?.kg ?? null });
    setPhotos(next);
  };

  const handleDeletePhoto = (id: string) => {
    Alert.alert('Delete photo', 'Remove this progress photo?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        const next = await deletePhoto(id);
        setPhotos(next);
      }},
    ]);
  };

  const handleLogSleep = async () => {
    const h = parseFloat(sleepHours.replace(',', '.'));
    if (isNaN(h) || h <= 0 || h > 24) {
      Alert.alert('Invalid hours', 'Enter a number between 0.5 and 24.');
      return;
    }
    const next = await logSleep({ hours: h, quality: sleepQuality });
    setSleepLog(next);
    setSleepModalOpen(false);
  };

  const handleSaveMeasurements = async () => {
    const values: Record<string, number> = {};
    MEASUREMENT_FIELDS.forEach(f => {
      const v = parseFloat(measInputs[f.key]?.replace(',', '.') || '');
      if (!isNaN(v) && v > 0 && v < 500) values[f.key] = v;
    });
    if (!Object.keys(values).length) {
      Alert.alert('Invalid measurements', 'Enter at least one valid measurement (between 1 and 500 cm).');
      return;
    }
    const next = await logMeasurements(values);
    setMeasurements(next);
    setMeasModalOpen(false);
    setMeasInputs({});
  };

  const handleSaveSupp = async () => {
    if (!suppName.trim()) return;
    setSuppSaving(true);
    const entry = await addSupplement({ name: suppName.trim(), type: suppType, dose: suppDose.trim(), timing: suppTiming as any, notes: suppNotes.trim() });
    setSupplements(prev => [...prev, entry]);
    setSuppModalOpen(false);
    setSuppSaving(false);
  };

  const handleDeleteSupp = (id: string, name: string) => {
    Alert.alert('Remove', `Remove ${name}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        const supp = supplements.find((s: any) => s.id === id);
        if (supp?.notificationId) await cancelReminder(supp.notificationId);
        await deleteSupplement(id);
        setSupplements(prev => prev.filter((s: any) => s.id !== id));
      }},
    ]);
  };

  const handleToggleReminder = async (supp: any) => {
    if (supp.notificationId) {
      await cancelReminder(supp.notificationId);
      const updated = await updateSupplement(supp.id, { notificationId: null });
      setSupplements(prev => prev.map((s: any) => s.id === supp.id ? { ...s, notificationId: null } : s));
      return;
    }
    setupNotificationHandler();
    const granted = await requestNotificationPermissions();
    if (!granted) {
      Alert.alert('Permission needed', 'Enable notifications in your device settings to set reminders.');
      return;
    }
    const timingKey = Array.isArray(supp.timing) ? supp.timing[0] : supp.timing;
    const time = (TIMING_HOURS as any)[timingKey] || { hour: 8, minute: 0 };
    const notifId = await scheduleDailyReminder({
      title: `Time for ${supp.name}`,
      body: supp.dose ? `${supp.dose}${timingKey ? ` · ${timingKey}` : ''}` : (timingKey || 'Daily reminder'),
      hour: time.hour,
      minute: time.minute,
    });
    await updateSupplement(supp.id, { notificationId: notifId });
    setSupplements(prev => prev.map((s: any) => s.id === supp.id ? { ...s, notificationId: notifId } : s));
  };

  const toggleSuppTiming = (t: string) => {
    setSuppTiming(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
  };

  const openNutGoalsModal = () => {
    setNutGoalsInput({
      calories: String(Math.round(nutPlan?.calories || nutPlan?.targets?.calories || 0) || ''),
      protein: String(Math.round(nutPlan?.macros?.proteinG || nutPlan?.targets?.macros?.proteinG || 0) || ''),
      carbs: String(Math.round(nutPlan?.macros?.carbsG || nutPlan?.targets?.macros?.carbsG || 0) || ''),
      fat: String(Math.round(nutPlan?.macros?.fatsG || nutPlan?.targets?.macros?.fatsG || 0) || ''),
      water: String(Math.round(((nutPlan?.waterTargetMl || 2000) / 1000) * 10) / 10 || '2'),
    });
    setNutGoalsOpen(true);
  };

  const saveNutGoals = async () => {
    setNutGoalsSaving(true);
    try {
      const calories = Math.round(parseFloat(nutGoalsInput.calories) || 0);
      const proteinG = Math.round(parseFloat(nutGoalsInput.protein) || 0);
      const carbsG = Math.round(parseFloat(nutGoalsInput.carbs) || 0);
      const fatsG = Math.round(parseFloat(nutGoalsInput.fat) || 0);
      const waterTargetMl = Math.round((parseFloat(nutGoalsInput.water) || 3) * 1000);
      const updated = {
        ...(nutPlan || {}),
        calories,
        waterTargetMl,
        macros: { ...(nutPlan?.macros || {}), proteinG, carbsG, fatsG },
        targets: {
          ...((nutPlan || {}).targets || {}),
          calories,
          waterTargetMl,
          macros: { proteinG, carbsG, fatsG },
        },
      };
      await saveNutritionPlan(updated);
      setNutPlan(updated);
      setNutGoalsOpen(false);
    } catch (e: any) {
      Alert.alert('Save failed', e?.message || 'Could not save nutrition goals.');
    } finally {
      setNutGoalsSaving(false);
    }
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: BG }]} edges={['top']}>
      <ScrollView contentContainerStyle={s.content}>
        <BackButton />
        <Text style={[s.title, { color: TEXT }]}>Health</Text>
        <Text style={[s.subtitle, { color: MUTED }]}>Your stats and progress at a glance</Text>

        {/* Profile Stats */}
        <SectionCard title="Your Stats" icon="👤" tone={ACCENT}>
          {displayWeight !== null && (
            <StatRow
              label="Weight"
              value={formatWeight(displayWeight, units.weight)}
            />
          )}
          {displayHeight !== null && (
            <StatRow
              label="Height"
              value={formatHeight(displayHeight, units.height)}
            />
          )}
          {bmi !== null && (
            <StatRow
              label="BMI"
              value={bmi.toFixed(1)}
              sub={bmiLabel || undefined}
            />
          )}
          {profile?.age ? (
            <StatRow label="Age" value={`${profile.age} yrs`} />
          ) : null}
          <StatRow label="Goal" value={goal} />
        </SectionCard>

        {/* Bodyweight Trend */}
        <SectionCard title="Bodyweight" icon="⚖️" tone={AMBER}>
          {weightLog.length >= 2 ? (() => {
            const pts = weightLog.slice(0, 30).reverse();
            const vals = pts.map((e: any) => e.kg);
            const min = Math.min(...vals) - 1;
            const max = Math.max(...vals) + 1;
            const range = max - min || 1;
            const first = vals[0];
            const last = vals[vals.length - 1];
            const change = last - first;
            return (
              <View>
                <View style={s2.chartRow}>
                  {pts.map((e: any, i: number) => {
                    const pct = (e.kg - min) / range;
                    return (
                      <View key={e.id} style={s2.chartBarWrap}>
                        <View style={[s2.chartBar, { height: Math.round(4 + pct * 52), backgroundColor: i === pts.length - 1 ? AMBER : AMBER + '66' }]} />
                      </View>
                    );
                  })}
                </View>
                <View style={s2.chartMeta}>
                  <Text style={s2.chartMetaLabel}>{pts[0]?.date?.slice(5)}</Text>
                  <Text style={[s2.chartChange, { color: change <= 0 ? GREEN : RED }]}>
                    {change > 0 ? '+' : ''}{change.toFixed(1)}kg
                  </Text>
                  <Text style={s2.chartMetaLabel}>{pts[pts.length - 1]?.date?.slice(5)}</Text>
                </View>
                <StatRow label="Current" value={`${last.toFixed(1)} ${units.weight}`} />
                <StatRow label="Entries" value={String(weightLog.length)} />
                {profileHeight && (() => {
                  const bmiNow = last / Math.pow(profileHeight / 100, 2);
                  const bmiFirst = first / Math.pow(profileHeight / 100, 2);
                  const bmiColor = bmiNow < 18.5 ? AMBER : bmiNow < 25 ? GREEN : bmiNow < 30 ? AMBER : RED;
                  const bmiLabel = bmiNow < 18.5 ? 'Underweight' : bmiNow < 25 ? 'Healthy' : bmiNow < 30 ? 'Overweight' : 'Obese';
                  const bmiDelta = bmiNow - bmiFirst;
                  return (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, backgroundColor: CARD2, borderRadius: 10, padding: 10 }}>
                      <Text style={{ color: bmiColor, fontSize: 26, fontWeight: '900' }}>{bmiNow.toFixed(1)}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: bmiColor, fontSize: 13, fontWeight: '800' }}>BMI · {bmiLabel}</Text>
                        {pts.length >= 2 && <Text style={{ color: MUTED, fontSize: 11 }}>{bmiDelta > 0 ? '+' : ''}{bmiDelta.toFixed(1)} since first entry</Text>}
                      </View>
                    </View>
                  );
                })()}
              </View>
            );
          })() : (
            <Text style={s.empty}>{weightLog.length === 1 ? `Current: ${weightLog[0].kg}kg — log more entries to see your trend.` : 'No weight entries yet.'}</Text>
          )}
          {(() => {
            const targetKg = planSetup?.targetWeight;
            if (!targetKg || weightLog.length === 0) return null;
            const currentKg = weightLog[0].kg;
            const startKg = weightLog.length > 1 ? weightLog[weightLog.length - 1].kg : currentKg;
            const isLoss = targetKg < startKg;
            const totalChange = Math.abs(targetKg - startKg);
            const madeSoFar = isLoss ? Math.max(0, startKg - currentKg) : Math.max(0, currentKg - startKg);
            const pct = totalChange > 0 ? Math.min(1, madeSoFar / totalChange) : 1;
            const remaining = Math.abs(currentKg - targetKg);
            const achieved = isLoss ? currentKg <= targetKg : currentKg >= targetKg;
            return (
              <View style={{ marginTop: 12 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                  <Text style={{ color: MUTED, fontSize: 12, fontWeight: '700' }}>Goal: {targetKg} kg</Text>
                  <Text style={{ color: achieved ? GREEN : AMBER, fontSize: 12, fontWeight: '800' }}>
                    {achieved ? '🎯 Achieved!' : `${remaining.toFixed(1)} kg to go`}
                  </Text>
                </View>
                <ProgressBar value={pct} total={1} color={achieved ? GREEN : AMBER} />
                <Text style={{ color: MUTED, fontSize: 11, marginTop: 4 }}>
                  {Math.round(pct * 100)}% of the way there · {isLoss ? 'fat loss' : 'weight gain'} goal
                </Text>
              </View>
            );
          })()}
          <TouchableOpacity style={[s.linkBtn, { borderColor: AMBER + '44', marginTop: 10 }]} onPress={() => { setWeightInput(weightLog[0]?.kg?.toString() || ''); setWeightModalOpen(true); }}>
            <Text style={[s.linkBtnText, { color: AMBER }]}>+ Log weight</Text>
          </TouchableOpacity>
        </SectionCard>

        {/* Body Fat % */}
        {(() => {
          const sex = profile?.sex || '';
          const heightCm = profileHeight;
          const latest = measurements[0];
          const waist = latest?.waist;
          const neck = latest?.neck;
          const hips = latest?.hips;
          const bf = heightCm && waist && neck ? navyBodyFat(sex, heightCm, waist, neck, hips) : null;
          const cat = bf !== null ? bfCategory(bf, sex) : null;
          const hasEnough = heightCm && waist && neck;
          if (!hasEnough && measurements.length === 0) return null;
          return (
            <SectionCard title="Body Fat Estimate" icon="📊" tone={CYAN}>
              {bf !== null && cat ? (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, marginBottom: 8 }}>
                    <Text style={{ color: cat.color, fontSize: 48, fontWeight: '900', lineHeight: 52 }}>{bf}%</Text>
                    <View style={{ marginBottom: 8 }}>
                      <Text style={{ color: cat.color, fontSize: 15, fontWeight: '900' }}>{cat.label}</Text>
                      <Text style={{ color: MUTED, fontSize: 12 }}>body fat</Text>
                    </View>
                  </View>
                  <View style={s2.vo2Bar}>
                    <View style={[s2.vo2Fill, { width: `${Math.min(100, Math.round(bf / 45 * 100))}%` as any, backgroundColor: cat.color }]} />
                  </View>
                  <Text style={[s.empty, { marginTop: 8 }]}>US Navy formula · waist, neck{sex?.toLowerCase() === 'female' ? ', hips' : ''}, height</Text>
                  {/* BF% historical trend */}
                  {measurements.length >= 3 && (() => {
                    const bfPoints = [...measurements].reverse().map((m: any) => ({
                      date: m.date as string,
                      bf: navyBodyFat(sex, heightCm!, m.waist, m.neck, m.hips || 0),
                    })).filter((p): p is { date: string; bf: number } => p.bf !== null);
                    if (bfPoints.length < 2) return null;
                    const vals = bfPoints.map(p => p.bf);
                    const minV = Math.min(...vals) - 0.5;
                    const maxV = Math.max(...vals) + 0.5;
                    const range = maxV - minV || 1;
                    const change = vals[vals.length - 1] - vals[0];
                    return (
                      <View style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 12 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                          <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>{bfPoints.length} readings</Text>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: change <= 0 ? GREEN : RED }}>
                            {change > 0 ? '+' : ''}{change.toFixed(1)}% since first
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 44 }}>
                          {bfPoints.map((p, i) => {
                            const pct = (p.bf - minV) / range;
                            const isLast = i === bfPoints.length - 1;
                            const c = cat?.color || CYAN;
                            return (
                              <View key={i} style={{ flex: 1, height: Math.max(4, Math.round(pct * 38)) + 4, backgroundColor: isLast ? c : c + '55', borderRadius: 3, alignSelf: 'flex-end' }} />
                            );
                          })}
                        </View>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                          <Text style={{ color: MUTED, fontSize: 9 }}>{bfPoints[0].date.slice(5)}</Text>
                          <Text style={{ color: MUTED, fontSize: 9 }}>{bfPoints[bfPoints.length - 1].date.slice(5)}</Text>
                        </View>
                      </View>
                    );
                  })()}
                </>
              ) : (
                <Text style={s.empty}>
                  {!heightCm ? 'Add height in Settings to enable this.' : 'Log waist and neck measurements (+ hips for women) to estimate body fat.'}
                </Text>
              )}
            </SectionCard>
          );
        })()}

        {/* Sleep */}
        {(() => {
          const stats = sleepStats(sleepLog);
          const last7 = sleepLog.slice(0, 7).reverse();
          const maxH = last7.length ? Math.max(...last7.map((e: any) => e.hours), 9) : 9;
          const SLEEP_Q_COLORS = ['', '#ef4444', '#f97316', '#f59e0b', '#22c55e', PURPLE];
          const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
          return (
            <SectionCard title="Sleep" icon="😴" tone={PURPLE}>
              {stats ? (
                <View>
                  <View style={{ flexDirection: 'row', gap: 16, marginBottom: 12 }}>
                    <View style={{ flex: 1, alignItems: 'center', backgroundColor: CARD2, borderRadius: 12, padding: 10 }}>
                      <Text style={{ color: PURPLE, fontSize: 28, fontWeight: '900' }}>{stats.avgHours}h</Text>
                      <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>7-day avg</Text>
                    </View>
                    <View style={{ flex: 1, alignItems: 'center', backgroundColor: CARD2, borderRadius: 12, padding: 10 }}>
                      <Text style={{ color: PURPLE, fontSize: 24, fontWeight: '900' }}>{QUALITY_LABELS[Math.round(stats.avgQuality)]?.split(' ')[0] || '—'}</Text>
                      <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>avg quality</Text>
                    </View>
                  </View>
                  {last7.length >= 2 && (
                    <View style={{ marginBottom: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 60 }}>
                        {last7.map((e: any, i: number) => {
                          const barH = Math.max(10, Math.round((e.hours / maxH) * 52));
                          const qColor = SLEEP_Q_COLORS[e.quality] || PURPLE;
                          const isToday = i === last7.length - 1;
                          return (
                            <View key={e.id} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: 60 }}>
                              <Text style={{ color: MUTED, fontSize: 8, fontWeight: '700', marginBottom: 2 }}>{e.hours}h</Text>
                              <View style={{ width: '100%', height: barH, backgroundColor: qColor + (isToday ? 'ff' : '77'), borderRadius: 4 }} />
                            </View>
                          );
                        })}
                      </View>
                      <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                        {last7.map((e: any) => {
                          const [y, mo, da] = (e.date || '').split('-').map(Number);
                          const dow = y ? new Date(y, mo - 1, da).getDay() : 0;
                          return (
                            <Text key={e.id} style={{ flex: 1, color: MUTED, fontSize: 9, fontWeight: '700', textAlign: 'center' }}>
                              {DOW[dow]}
                            </Text>
                          );
                        })}
                      </View>
                    </View>
                  )}
                  <StatRow label="Last night" value={`${sleepLog[0]?.hours}h · ${QUALITY_LABELS[sleepLog[0]?.quality] || '—'}`} />
                  {last7.length >= 3 && (() => {
                    const TARGET = 8;
                    const debt = last7.reduce((acc: number, e: any) => acc + Math.max(0, TARGET - e.hours), 0);
                    const surplus = last7.reduce((acc: number, e: any) => acc + Math.max(0, e.hours - TARGET), 0);
                    const net = Math.round((debt - surplus) * 10) / 10;
                    const color = net <= 0 ? GREEN : net < 3 ? AMBER : RED;
                    return (
                      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                        <View style={{ flex: 1, backgroundColor: CARD2, borderRadius: 10, padding: 10, alignItems: 'center' }}>
                          <Text style={{ color, fontSize: 20, fontWeight: '900' }}>{net <= 0 ? '0h' : `${net}h`}</Text>
                          <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700' }}>sleep debt</Text>
                        </View>
                        <View style={{ flex: 1, backgroundColor: CARD2, borderRadius: 10, padding: 10, alignItems: 'center' }}>
                          <Text style={{ color: PURPLE, fontSize: 20, fontWeight: '900' }}>{last7.length}/7</Text>
                          <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700' }}>days logged</Text>
                        </View>
                      </View>
                    );
                  })()}
                </View>
              ) : (
                <Text style={s.empty}>No sleep entries yet. Log last night to start tracking.</Text>
              )}
              <TouchableOpacity style={[s.linkBtn, { borderColor: PURPLE + '44', marginTop: 10 }]} onPress={() => {
                const pre = sleepLog[0];
                setSleepHours(pre ? String(pre.hours) : '7.5');
                setSleepQuality(pre?.quality ?? 3);
                setSleepModalOpen(true);
              }}>
                <Text style={[s.linkBtnText, { color: PURPLE }]}>+ Log last night</Text>
              </TouchableOpacity>
            </SectionCard>
          );
        })()}

        {/* Body Measurements */}
        <SectionCard title="Body Measurements" icon="📏" tone={PURPLE}>
          {measurements.length > 0 ? (() => {
            const latest = measurements[0];
            const prev = measurements[1];
            return (
              <View>
                {MEASUREMENT_FIELDS.filter(f => latest[f.key] != null).map(f => {
                  const delta = prev?.[f.key] != null ? latest[f.key] - prev[f.key] : null;
                  const history = measurements.map((m: any) => m[f.key]).filter((v: any) => v != null).reverse();
                  const hasSparkline = history.length >= 3;
                  const minV = hasSparkline ? Math.min(...history) - 0.5 : 0;
                  const maxV = hasSparkline ? Math.max(...history) + 0.5 : 1;
                  const range = maxV - minV || 1;
                  return (
                    <View key={f.key} style={{ marginBottom: 10 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: hasSparkline ? 4 : 0 }}>
                        <Text style={s.statLabel}>{f.label}</Text>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={s.statValue}>{latest[f.key]} {f.unit}</Text>
                          {delta !== null && <Text style={[s.statSub, { color: delta <= 0 ? GREEN : RED }]}>{delta > 0 ? '+' : ''}{delta.toFixed(1)} cm</Text>}
                        </View>
                      </View>
                      {hasSparkline && (
                        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 24 }}>
                          {history.slice(-12).map((v: number, i: number) => {
                            const pct = (v - minV) / range;
                            const isLast = i === Math.min(history.length, 12) - 1;
                            return (
                              <View key={i} style={{ flex: 1, height: Math.max(3, Math.round(pct * 20)), backgroundColor: isLast ? PURPLE : PURPLE + '55', borderRadius: 2 }} />
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })}
                <Text style={[s.empty, { marginTop: 6 }]}>Last logged: {latest.date} · {measurements.length} entr{measurements.length === 1 ? 'y' : 'ies'}</Text>
              </View>
            );
          })() : (
            <Text style={s.empty}>No measurements logged yet. Tap below to add your first.</Text>
          )}
          <TouchableOpacity style={[s.linkBtn, { borderColor: PURPLE + '44', marginTop: 10 }]} onPress={() => {
            const pre: Record<string, string> = {};
            if (measurements[0]) MEASUREMENT_FIELDS.forEach(f => { if (measurements[0][f.key]) pre[f.key] = String(measurements[0][f.key]); });
            setMeasInputs(pre);
            setMeasModalOpen(true);
          }}>
            <Text style={[s.linkBtnText, { color: PURPLE }]}>+ Log measurements</Text>
          </TouchableOpacity>
        </SectionCard>

        {/* Today's Nutrition */}
        <SectionCard title="Today's Nutrition" icon="🥗" tone={GREEN}>
          <View style={s.nutRow}>
            <View style={s.nutBlock}>
              <Text style={s.nutVal}>{Math.round(todayKcal)}</Text>
              <Text style={s.nutLabel}>kcal</Text>
              {targetKcal > 0 && (
                <>
                  <ProgressBar value={todayKcal} total={targetKcal} color={GREEN} />
                  <Text style={s.nutTarget}>of {targetKcal}</Text>
                </>
              )}
            </View>
            <View style={s.nutBlock}>
              <Text style={s.nutVal}>{Math.round(todayProtein)}g</Text>
              <Text style={s.nutLabel}>protein</Text>
              {targetProtein > 0 && (
                <>
                  <ProgressBar value={todayProtein} total={targetProtein} color={CYAN} />
                  <Text style={s.nutTarget}>of {targetProtein}g</Text>
                </>
              )}
            </View>
            <View style={s.nutBlock}>
              <Text style={s.nutVal}>{waterMl >= 1000 ? `${(waterMl / 1000).toFixed(1)}L` : `${waterMl}ml`}</Text>
              <Text style={s.nutLabel}>water</Text>
              {targetWater > 0 && (
                <>
                  <ProgressBar value={waterMl} total={targetWater} color={ACCENT} />
                  <Text style={s.nutTarget}>of {(targetWater / 1000).toFixed(1)}L</Text>
                </>
              )}
            </View>
          </View>
          <TouchableOpacity style={[s.linkBtn, { borderColor: GREEN + '44' }]} onPress={() => router.push('/nutrition')}>
            <Text style={[s.linkBtnText, { color: GREEN }]}>Open Nutrition →</Text>
          </TouchableOpacity>
        </SectionCard>

        {/* Nutrition Goals */}
        <SectionCard title="Nutrition Goals" icon="🎯" tone={GREEN}>
          {nutPlan ? (
            <>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {([
                  { label: 'Cal', value: nutPlan?.calories || nutPlan?.targets?.calories || 0, unit: 'kcal', color: theme.orange },
                  { label: 'Protein', value: nutPlan?.macros?.proteinG || 0, unit: 'g', color: CYAN },
                  { label: 'Carbs', value: nutPlan?.macros?.carbsG || 0, unit: 'g', color: GREEN },
                  { label: 'Fat', value: nutPlan?.macros?.fatsG || 0, unit: 'g', color: AMBER },
                ] as { label: string; value: number; unit: string; color: string }[]).map(({ label, value, unit, color }) => (
                  <View key={label} style={{ flex: 1, backgroundColor: color + '12', borderRadius: 12, padding: 10, alignItems: 'center', borderWidth: 1, borderColor: color + '30' }}>
                    <Text style={{ color, fontSize: 16, fontWeight: '900' }}>{Math.round(value)}</Text>
                    <Text style={{ color: MUTED, fontSize: 9, fontWeight: '700', marginTop: 1 }}>{unit}</Text>
                    <Text style={{ color: MUTED, fontSize: 9, marginTop: 1 }}>{label}</Text>
                  </View>
                ))}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: MUTED, fontSize: 12 }}>
                  Water: {((nutPlan?.waterTargetMl || 2000) / 1000).toFixed(1)}L/day
                </Text>
                <TouchableOpacity style={s2.suppAddBtn} onPress={openNutGoalsModal}>
                  <Text style={s2.suppAddBtnTxt}>Edit goals</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <Text style={s.empty}>No targets set. Tap below to configure your daily nutrition goals.</Text>
              <TouchableOpacity style={[s.linkBtn, { borderColor: GREEN + '44', marginTop: 8 }]} onPress={openNutGoalsModal}>
                <Text style={[s.linkBtnText, { color: GREEN }]}>+ Set nutrition goals</Text>
              </TouchableOpacity>
            </>
          )}
        </SectionCard>

        {/* Training Overview */}
        <SectionCard title="Training" icon="💪" tone={AMBER}>
          <StatRow label="Sessions this week" value={String(sessionsThisWeek)} />
          <StatRow label="Consecutive days" value={`${streak} day${streak !== 1 ? 's' : ''}`} />
          {lastSession && (
            <StatRow
              label="Last session"
              value={lastSession.title || lastSession.session?.label || '—'}
              sub={daysAgo(lastSession.finishedAt) || undefined}
            />
          )}
          {plan?.sessions?.length ? (
            <StatRow label="Sessions in plan" value={String(plan.sessions.length)} />
          ) : null}
          {workoutLog.length > 0 && (() => {
            const COLS = 12;
            const loggedKeys = new Set(workoutLog.map((e: any) => {
              const raw = e?.finishedAt || e?.startedAt || e?.dateKey;
              if (!raw) return '';
              const d = new Date(raw);
              return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
            }).filter(Boolean));
            const today = new Date(); today.setHours(0,0,0,0);
            const startDay = new Date(today); startDay.setDate(today.getDate() - COLS * 7 + 1);
            const cols: string[][] = [];
            for (let c = 0; c < COLS; c++) {
              const col: string[] = [];
              for (let r = 0; r < 7; r++) {
                const d = new Date(startDay); d.setDate(startDay.getDate() + c * 7 + r);
                col.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`);
              }
              cols.push(col);
            }
            const totalLogged = [...loggedKeys].filter(k => new Date(k) >= startDay).length;
            const avgPerWeek = (totalLogged / COLS).toFixed(1);
            return (
              <View style={{ marginTop: 12 }}>
                <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700', marginBottom: 8 }}>12-week frequency · avg {avgPerWeek} sessions/week</Text>
                <View style={{ flexDirection: 'row', gap: 3 }}>
                  {cols.map((col, ci) => (
                    <View key={ci} style={{ flex: 1, gap: 3 }}>
                      {col.map(dk => (
                        <View key={dk} style={{ height: 8, borderRadius: 2, backgroundColor: loggedKeys.has(dk) ? AMBER : BORDER }} />
                      ))}
                    </View>
                  ))}
                </View>
              </View>
            );
          })()}
          <TouchableOpacity style={[s.linkBtn, { borderColor: AMBER + '44', marginTop: 12 }]} onPress={() => router.push('/workout')}>
            <Text style={[s.linkBtnText, { color: AMBER }]}>Open Workout →</Text>
          </TouchableOpacity>
        </SectionCard>

        {/* Top Lifts */}
        {lifts.length > 0 && (
          <SectionCard title="Top Lifts" icon="🏆" tone={CYAN}>
            <Text style={s.liftNote}>Estimated 1RM based on best logged sets</Text>
            {lifts.map((lift, i) => (
              <View key={i} style={s.liftRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.liftName}>{lift.name}</Text>
                  <Text style={s.liftSub}>{lift.weight}kg × {lift.reps} reps</Text>
                </View>
                <View style={s.liftBadge}>
                  <Text style={s.liftBadgeText}>{lift.est1RM}kg</Text>
                  <Text style={s.liftBadgeLabel}>est. 1RM</Text>
                </View>
              </View>
            ))}
          </SectionCard>
        )}

        {/* Muscle Groups This Week */}
        <SectionCard title="Muscles This Week" icon="🗺️" tone={PURPLE}>
          {muscleGroups.length > 0 ? (
            <View style={s2.muscleGrid}>
              {muscleGroups.map(([group, sets]) => (
                <View key={group} style={[s2.muscleChip, { borderColor: (GROUP_COLORS[group] || ACCENT) + '66', backgroundColor: (GROUP_COLORS[group] || ACCENT) + '18' }]}>
                  <Text style={[s2.muscleChipName, { color: GROUP_COLORS[group] || ACCENT }]}>{group}</Text>
                  <Text style={[s2.muscleChipSets, { color: GROUP_COLORS[group] || ACCENT }]}>{sets} sets</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={s.empty}>No workouts logged this week yet.</Text>
          )}
        </SectionCard>

        {lifts.length === 0 && workoutLog.length === 0 && (
          <SectionCard title="Top Lifts" icon="🏆" tone={CYAN}>
            <Text style={s.empty}>Complete some workouts and your best lifts will appear here.</Text>
          </SectionCard>
        )}

        {/* VO2 Max Estimate */}
        {(() => {
          const vo2 = bestVO2maxFromLog(cardioLog);
          const runCount = cardioLog.filter(e => e.activityId === 'run' || e.activityId === 'treadmill').length;
          if (runCount === 0) return (
            <SectionCard title="Fitness Score (VO₂ Max)" icon="❤️" tone={RED}>
              <Text style={s.empty}>Log some runs and your estimated VO₂ max will appear here.</Text>
            </SectionCard>
          );
          const cat = vo2 ? vo2Category(vo2) : null;
          return (
            <SectionCard title="Fitness Score (VO₂ Max)" icon="❤️" tone={RED}>
              {vo2 !== null && cat ? (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, marginBottom: 8 }}>
                    <Text style={{ color: cat.color, fontSize: 48, fontWeight: '900', lineHeight: 52 }}>{vo2}</Text>
                    <View style={{ marginBottom: 8 }}>
                      <Text style={{ color: cat.color, fontSize: 15, fontWeight: '900' }}>{cat.label}</Text>
                      <Text style={{ color: MUTED, fontSize: 12 }}>mL/kg/min</Text>
                    </View>
                  </View>
                  <View style={s2.vo2Bar}>
                    <View style={[s2.vo2Fill, { width: `${Math.min(100, Math.round((vo2 - 10) / 65 * 100))}%` as any, backgroundColor: cat.color }]} />
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                    <Text style={{ color: MUTED, fontSize: 10 }}>Poor</Text>
                    <Text style={{ color: MUTED, fontSize: 10 }}>Elite</Text>
                  </View>
                  <Text style={[s.empty, { marginTop: 10 }]}>Based on your best run · Daniels formula estimate</Text>
                </>
              ) : (
                <Text style={s.empty}>Could not estimate — log at least one run over 1 km.</Text>
              )}
              <Text style={[s.empty, { marginTop: 6 }]}>{runCount} run{runCount !== 1 ? 's' : ''} logged</Text>
            </SectionCard>
          );
        })()}

        {/* Cardio This Week */}
        {(() => {
          const weekAgo = Date.now() - 7 * 86400000;
          const weekSessions = cardioLog.filter(e => new Date(e.startedAt || e.savedAt || 0).getTime() >= weekAgo);
          if (!weekSessions.length && cardioLog.length === 0) return null;
          const totalDistM = weekSessions.reduce((s, e) => s + Number(e.distanceM || 0), 0);
          const totalCal = weekSessions.reduce((s, e) => s + Number(e.calories || 0), 0);
          const runs = weekSessions.filter(e => e.activityId === 'run' || e.activityId === 'treadmill');
          const bestPaceMinKm = runs.reduce((best, e) => {
            if (!e.distanceM || !e.durationS || e.distanceM < 500) return best;
            const paceMinKm = (e.durationS / 60) / (e.distanceM / 1000);
            return best === 0 || paceMinKm < best ? paceMinKm : best;
          }, 0);
          const fmtPace = (p: number) => { const m = Math.floor(p); const s = Math.round((p - m) * 60); return `${m}:${String(s).padStart(2, '0')}/km`; };
          return (
            <SectionCard title="Cardio This Week" icon="🏃" tone={GREEN}>
              {weekSessions.length === 0 ? (
                <Text style={s.empty}>No cardio logged this week.</Text>
              ) : (
                <>
                  <StatRow label="Sessions" value={String(weekSessions.length)} />
                  {totalDistM >= 100 && <StatRow label="Distance" value={totalDistM >= 1000 ? `${(totalDistM / 1000).toFixed(1)} km` : `${Math.round(totalDistM)} m`} />}
                  {totalCal > 0 && <StatRow label="Calories burned" value={`${Math.round(totalCal)} kcal`} />}
                  {bestPaceMinKm > 0 && <StatRow label="Best pace" value={fmtPace(bestPaceMinKm)} sub="running" />}
                </>
              )}
              {(() => {
                const weekMinutes = Math.round(weekSessions.reduce((s: number, e: any) => s + Number(e.durationS || 0), 0) / 60);
                const weekDistKm = weekSessions.reduce((s: number, e: any) => s + Number(e.distanceM || 0), 0) / 1000;
                const goalRows = [
                  { label: 'Minutes', value: weekMinutes, goal: cardioGoals.weeklyGoalMinutes, color: GREEN, fmt: (v: number) => `${v}` },
                  { label: 'Distance', value: weekDistKm, goal: cardioGoals.weeklyGoalOutdoorKm, color: CYAN, fmt: (v: number) => `${v.toFixed(1)} km` },
                  { label: 'Sessions', value: weekSessions.length, goal: cardioGoals.weeklyGoalSessions, color: ACCENT, fmt: (v: number) => String(v) },
                ];
                return (
                  <View style={{ marginTop: 12, gap: 8 }}>
                    <Text style={{ color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 2 }}>Weekly Goals</Text>
                    {goalRows.map(({ label, value, goal, color, fmt }) => {
                      const pct = Math.min(1, goal > 0 ? value / goal : 0);
                      const done = pct >= 1;
                      return (
                        <View key={label}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}>
                            <Text style={{ color: done ? color : MUTED, fontSize: 12, fontWeight: '800' }}>{label}</Text>
                            <Text style={{ color: done ? color : TEXT, fontSize: 12, fontWeight: '800' }}>{fmt(value)} / {fmt(goal)}{done ? ' ✓' : ''}</Text>
                          </View>
                          <View style={{ height: 4, backgroundColor: color + '22', borderRadius: 2, overflow: 'hidden' }}>
                            <View style={{ width: `${Math.round(pct * 100)}%`, height: '100%', backgroundColor: color, borderRadius: 2 }} />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                );
              })()}
              <Text style={[s.empty, { marginTop: 10 }]}>{cardioLog.length} total sessions logged</Text>
              {cardioLog.length >= 3 && (() => {
                const WEEKS = 6;
                const now = new Date();
                const weekBars = Array.from({ length: WEEKS }, (_, wi) => {
                  const wStart = new Date(now);
                  wStart.setDate(wStart.getDate() - wStart.getDay() - (WEEKS - 1 - wi) * 7);
                  wStart.setHours(0, 0, 0, 0);
                  const wEnd = new Date(wStart); wEnd.setDate(wEnd.getDate() + 7);
                  const entries = cardioLog.filter((e: any) => {
                    const t = new Date(e.startedAt || e.savedAt || 0).getTime();
                    return t >= wStart.getTime() && t < wEnd.getTime();
                  });
                  const distKm = entries.reduce((s: number, e: any) => s + Number(e.distanceM || 0), 0) / 1000;
                  return { distKm, label: wStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), isCurrent: wi === WEEKS - 1 };
                });
                const maxDist = Math.max(...weekBars.map(w => w.distKm), 1);
                if (!weekBars.some(w => w.distKm > 0)) return null;
                return (
                  <View style={{ marginTop: 14 }}>
                    <Text style={{ color: TEXT, fontSize: 13, fontWeight: '800', marginBottom: 8 }}>Distance trend (6 weeks)</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 52 }}>
                      {weekBars.map((w, i) => (
                        <View key={i} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: 52 }}>
                          {w.distKm > 0 && <Text style={{ color: MUTED, fontSize: 7, marginBottom: 2 }}>{w.distKm.toFixed(1)}</Text>}
                          <View style={{ width: '100%', height: Math.max(3, Math.round((w.distKm / maxDist) * 42)), backgroundColor: w.isCurrent ? GREEN : GREEN + '66', borderRadius: 3 }} />
                        </View>
                      ))}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                      {weekBars.map((w, i) => (
                        <Text key={i} style={{ flex: 1, color: w.isCurrent ? TEXT : MUTED, fontSize: 8, fontWeight: '700', textAlign: 'center' }}>
                          {w.isCurrent ? 'Now' : w.label.split(' ')[0]}
                        </Text>
                      ))}
                    </View>
                  </View>
                );
              })()}
            </SectionCard>
          );
        })()}

        {/* Cardio Personal Bests */}
        {(() => {
          if (cardioLog.length < 2) return null;
          const fmtPace = (p: number) => { const m = Math.floor(p); const s = Math.round((p - m) * 60); return `${m}:${String(s).padStart(2, '0')}/km`; };
          const fmtDist = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
          const fmtDur = (s: number) => { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
          const ACTIVITY_LABELS: Record<string, string> = {
            run: 'Running', treadmill: 'Treadmill', cycle: 'Cycling', rowing: 'Rowing',
            swim: 'Swimming', stairclimber: 'Stair Climber', elliptical: 'Elliptical',
          };
          type PB = { distM: number; paceMinKm: number; durationS: number; date: string };
          const pbMap: Record<string, PB> = {};
          for (const e of cardioLog) {
            const id = String(e.activityId || 'other');
            const distM = Number(e.distanceM || 0);
            const durS = Number(e.durationS || 0);
            const date = (e.startedAt || e.savedAt || '').slice(0, 10);
            const pace = distM > 500 && durS > 0 ? (durS / 60) / (distM / 1000) : 0;
            const cur = pbMap[id];
            if (!cur) { pbMap[id] = { distM, paceMinKm: pace, durationS: durS, date }; continue; }
            if (distM > cur.distM) { pbMap[id].distM = distM; pbMap[id].date = date; }
            if (pace > 0 && (cur.paceMinKm === 0 || pace < cur.paceMinKm)) pbMap[id].paceMinKm = pace;
            if (durS > cur.durationS) pbMap[id].durationS = durS;
          }
          const entries = Object.entries(pbMap).filter(([, v]) => v.distM > 0 || v.durationS > 60);
          if (!entries.length) return null;
          return (
            <SectionCard title="Cardio Personal Bests" icon="🏅" tone={GREEN}>
              {entries.map(([id, pb]) => (
                <View key={id} style={{ marginBottom: 10 }}>
                  <Text style={{ color: TEXT, fontSize: 13, fontWeight: '800', marginBottom: 4 }}>
                    {ACTIVITY_LABELS[id] || id}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {pb.distM > 0 && (
                      <View style={s2.fastStatChip}>
                        <Text style={s2.fastStatVal}>{fmtDist(pb.distM)}</Text>
                        <Text style={s2.fastStatLabel}>best dist</Text>
                      </View>
                    )}
                    {pb.paceMinKm > 0 && (
                      <View style={s2.fastStatChip}>
                        <Text style={s2.fastStatVal}>{fmtPace(pb.paceMinKm)}</Text>
                        <Text style={s2.fastStatLabel}>best pace</Text>
                      </View>
                    )}
                    {pb.durationS > 60 && (
                      <View style={s2.fastStatChip}>
                        <Text style={s2.fastStatVal}>{fmtDur(pb.durationS)}</Text>
                        <Text style={s2.fastStatLabel}>longest</Text>
                      </View>
                    )}
                  </View>
                </View>
              ))}
            </SectionCard>
          );
        })()}

        {/* Progress Photos */}
        <SectionCard title="Progress Photos" icon="📸" tone={CYAN}>
          {photos.length > 0 ? (
            <>
              {comparePhotos.length > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <Text style={{ color: CYAN, fontSize: 12, fontWeight: '700', flex: 1 }}>
                    {comparePhotos.length === 1 ? 'Select a second photo to compare' : 'Comparing photos…'}
                  </Text>
                  <TouchableOpacity onPress={() => setComparePhotos([])}>
                    <Text style={{ color: MUTED, fontSize: 12, fontWeight: '700' }}>✕ Cancel</Text>
                  </TouchableOpacity>
                </View>
              )}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {photos.map(p => {
                    const isSelected = comparePhotos.includes(p.id);
                    return (
                      <TouchableOpacity
                        key={p.id}
                        activeOpacity={0.85}
                        onPress={() => {
                          setComparePhotos(prev => {
                            if (prev.includes(p.id)) return prev.filter(id => id !== p.id);
                            if (prev.length >= 2) return [prev[1], p.id];
                            return [...prev, p.id];
                          });
                        }}
                        onLongPress={() => handleDeletePhoto(p.id)}
                      >
                        <View style={{ position: 'relative' }}>
                          <Image
                            source={{ uri: p.uri }}
                            style={{ width: 90, height: 120, borderRadius: 10, backgroundColor: CARD2, borderWidth: isSelected ? 2 : 0, borderColor: CYAN }}
                          />
                          {isSelected && (
                            <View style={{ position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: CYAN, alignItems: 'center', justifyContent: 'center' }}>
                              <Text style={{ color: '#000', fontSize: 11, fontWeight: '900' }}>{comparePhotos.indexOf(p.id) + 1}</Text>
                            </View>
                          )}
                        </View>
                        <Text style={{ color: MUTED, fontSize: 10, textAlign: 'center', marginTop: 3 }}>{p.date}</Text>
                        {p.weight != null && (
                          <Text style={{ color: CYAN, fontSize: 10, textAlign: 'center', fontWeight: '700' }}>
                            {formatWeight(p.weight, units?.weight ?? 'kg')} {units?.weight ?? 'kg'}
                          </Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            </>
          ) : (
            <Text style={s.empty}>No photos yet. Track your body composition over time.</Text>
          )}
          <TouchableOpacity style={[s.linkBtn, { borderColor: CYAN + '44', marginTop: 4 }]} onPress={handleAddPhoto}>
            <Text style={[s.linkBtnText, { color: CYAN }]}>+ Add photo</Text>
          </TouchableOpacity>
          {photos.length > 0 && <Text style={[s.empty, { marginTop: 6 }]}>Tap to select · Long-press to delete</Text>}
        </SectionCard>

        {/* Photo Comparison Modal */}
        {comparePhotos.length === 2 && (() => {
          const p1 = photos.find(p => p.id === comparePhotos[0]);
          const p2 = photos.find(p => p.id === comparePhotos[1]);
          if (!p1 || !p2) return null;
          return (
            <Modal visible={comparePhotos.length === 2} transparent animationType="fade" onRequestClose={() => setComparePhotos([])}>
              <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
                <Text style={{ color: TEXT, fontSize: 18, fontWeight: '900', marginBottom: 16 }}>Photo Comparison</Text>
                <View style={{ flexDirection: 'row', gap: 12, width: '100%' }}>
                  {[p1, p2].map((p, i) => (
                    <View key={p.id} style={{ flex: 1, alignItems: 'center' }}>
                      <Image source={{ uri: p.uri }} style={{ width: '100%', aspectRatio: 3/4, borderRadius: 12, backgroundColor: CARD2 }} resizeMode="cover" />
                      <Text style={{ color: TEXT, fontSize: 12, fontWeight: '700', marginTop: 6 }}>{p.date}</Text>
                      {p.weight != null && (
                        <Text style={{ color: CYAN, fontSize: 12, fontWeight: '700' }}>
                          {formatWeight(p.weight, units?.weight ?? 'kg')} {units?.weight ?? 'kg'}
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
                {p1.weight != null && p2.weight != null && (() => {
                  const diff = p2.weight - p1.weight;
                  const diffFmt = `${diff > 0 ? '+' : ''}${formatWeight(Math.abs(diff), units?.weight ?? 'kg')} ${units?.weight ?? 'kg'}`;
                  return (
                    <View style={{ marginTop: 16, backgroundColor: CARD, borderRadius: 12, padding: 12, alignItems: 'center', borderWidth: 1, borderColor: BORDER }}>
                      <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>Weight change</Text>
                      <Text style={{ color: diff < 0 ? GREEN : diff > 0 ? RED : MUTED, fontSize: 20, fontWeight: '900', marginTop: 2 }}>{diff === 0 ? 'No change' : diffFmt}</Text>
                    </View>
                  );
                })()}
                <TouchableOpacity
                  style={{ marginTop: 24, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 12, paddingHorizontal: 32, paddingVertical: 12 }}
                  onPress={() => setComparePhotos([])}
                >
                  <Text style={{ color: TEXT, fontWeight: '800' }}>Close</Text>
                </TouchableOpacity>
              </View>
            </Modal>
          );
        })()}

        {/* Supplements & Medications */}
        <SectionCard title="Supplements & Medications" icon="💊" tone={CYAN}>
          {supplements.filter((sup: any) => sup.active).length > 0 ? (
            supplements.filter((sup: any) => sup.active).map((supp: any) => (
              <View key={supp.id} style={s2.suppRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s2.suppName}>{supp.name}</Text>
                  <Text style={s2.suppMeta}>
                    {supp.type === 'medication' ? '💊 Medication' : '🧪 Supplement'}
                    {supp.dose ? ` · ${supp.dose}` : ''}
                    {supp.timing?.length ? ` · ${supp.timing.join(', ')}` : ''}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => handleToggleReminder(supp)} style={s2.suppDel}>
                  <Text style={[s2.suppDelTxt, { color: supp.notificationId ? AMBER : MUTED }]}>🔔</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleDeleteSupp(supp.id, supp.name)} style={s2.suppDel}>
                  <Text style={s2.suppDelTxt}>✕</Text>
                </TouchableOpacity>
              </View>
            ))
          ) : (
            <Text style={s.empty}>No supplements or medications added yet.</Text>
          )}
          <TouchableOpacity style={[s.linkBtn, { borderColor: CYAN + '44', marginTop: 10 }]} onPress={openSuppModal}>
            <Text style={[s.linkBtnText, { color: CYAN }]}>+ Add supplement or medication</Text>
          </TouchableOpacity>

          {suggestions.length > 0 && (
            <View style={s2.suggBox}>
              <Text style={s2.suggTitle}>Suggested for your goal</Text>
              {suggestions.map((sg: any, i: number) => (
                <View key={i} style={s2.suggRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s2.suggName}>{sg.name}</Text>
                    <Text style={s2.suggMeta}>{sg.dose} · {sg.timing.join(', ')}</Text>
                    <Text style={s2.suggReason}>{sg.reason}</Text>
                  </View>
                  <TouchableOpacity
                    style={s2.suppAddBtn}
                    onPress={async () => {
                      const already = supplements.some((x: any) => x.name.toLowerCase() === sg.name.toLowerCase());
                      if (already) { Alert.alert('Already added', `${sg.name} is already in your list.`); return; }
                      const entry = await addSupplement({ name: sg.name, type: 'supplement', dose: sg.dose, timing: sg.timing, notes: sg.reason });
                      setSupplements((prev: any[]) => [...prev, entry]);
                    }}
                  >
                    <Text style={s2.suppAddBtnTxt}>Add</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </SectionCard>

        {/* Intermittent Fasting */}
        <SectionCard title="Intermittent Fasting" icon="⏱️" tone={CYAN}>
          {fastingState?.fastingStart ? (
            <View>
              <View style={s2.fastProgressTrack}>
                <View style={[s2.fastProgressFill, { width: `${Math.round(fastPct * 100)}%` as any, backgroundColor: fastDone ? GREEN : CYAN }]} />
              </View>
              <View style={s2.fastRow}>
                <View>
                  <Text style={[s2.fastTimer, { color: fastDone ? GREEN : CYAN }]}>{fmtFastTime(fastingElapsed)}</Text>
                  <Text style={s2.fastGoalLabel}>Goal: {fastGoalHours}h {fastDone ? '✅ Complete!' : `(${Math.round(fastPct * 100)}%)`}</Text>
                </View>
                <TouchableOpacity style={s2.fastEndBtn} onPress={handleEndFast}>
                  <Text style={s2.fastEndBtnTxt}>End fast</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View>
              <Text style={s.empty}>Not currently fasting.</Text>
              {fastingPresetOpen ? (
                <View style={s2.fastPresets}>
                  {FASTING_PRESETS.map(p => (
                    <TouchableOpacity key={p.label} style={s2.fastPresetRow} onPress={() => handleStartFast(p.hours)}>
                      <Text style={s2.fastPresetLabel}>{p.label}</Text>
                      <Text style={s2.fastPresetDesc}>{p.desc}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity onPress={() => setFastingPresetOpen(false)}>
                    <Text style={[s.empty, { textAlign: 'center', marginTop: 8 }]}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity style={[s.linkBtn, { borderColor: CYAN + '44', marginTop: 6 }]} onPress={() => setFastingPresetOpen(true)}>
                  <Text style={[s.linkBtnText, { color: CYAN }]}>Start a fast</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          {fastingHistory.length > 0 && (() => {
            const completed = fastingHistory.filter(f => f.completed);
            const longest = fastingHistory.reduce((mx, f) => Math.max(mx, f.durationHours || 0), 0);
            const avgH = completed.length
              ? completed.reduce((s, f) => s + f.durationHours, 0) / completed.length
              : 0;
            const last7 = fastingHistory.slice(0, 7).reverse();
            const maxH = Math.max(...last7.map(f => f.durationHours || 0), 1);
            return (
              <View style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 14 }}>
                <Text style={{ color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>
                  Fast History
                </Text>
                <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
                  <View style={s2.fastStatChip}>
                    <Text style={[s2.fastStatVal, { color: CYAN }]}>{fastingHistory.length}</Text>
                    <Text style={s2.fastStatLabel}>total fasts</Text>
                  </View>
                  <View style={s2.fastStatChip}>
                    <Text style={[s2.fastStatVal, { color: GREEN }]}>{completed.length}</Text>
                    <Text style={s2.fastStatLabel}>completed</Text>
                  </View>
                  <View style={s2.fastStatChip}>
                    <Text style={[s2.fastStatVal, { color: AMBER }]}>{longest.toFixed(1)}h</Text>
                    <Text style={s2.fastStatLabel}>longest</Text>
                  </View>
                  {avgH > 0 && (
                    <View style={s2.fastStatChip}>
                      <Text style={[s2.fastStatVal, { color: ACCENT }]}>{avgH.toFixed(1)}h</Text>
                      <Text style={s2.fastStatLabel}>avg</Text>
                    </View>
                  )}
                </View>
                {last7.length >= 2 && (
                  <View>
                    <Text style={{ color: MUTED, fontSize: 10, marginBottom: 6 }}>Last {last7.length} fasts</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 40 }}>
                      {last7.map((f, i) => {
                        const h = Math.max(0, f.durationHours || 0);
                        const barH = Math.max(3, Math.round((h / maxH) * 36));
                        return (
                          <View key={f.id || i} style={{ flex: 1, height: 40, justifyContent: 'flex-end', alignItems: 'center' }}>
                            <View style={{
                              width: '80%', height: barH, borderRadius: 3,
                              backgroundColor: f.completed ? CYAN : CYAN + '44',
                            }} />
                          </View>
                        );
                      })}
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 3 }}>
                      <Text style={{ color: MUTED, fontSize: 9 }}>{last7[0]?.start?.slice(5, 10) || ''}</Text>
                      <Text style={{ color: MUTED, fontSize: 9 }}>{last7[last7.length - 1]?.start?.slice(5, 10) || ''}</Text>
                    </View>
                  </View>
                )}
              </View>
            );
          })()}
        </SectionCard>

        {/* Quick Links */}
        <View style={s.quickRow}>
          <TouchableOpacity style={[s.quickBtn, { borderColor: GREEN + '44' }]} onPress={() => router.push('/workout')}>
            <Text style={s.quickIcon}>💪</Text>
            <Text style={[s.quickLabel, { color: GREEN }]}>Workout</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.quickBtn, { borderColor: ACCENT + '44' }]} onPress={() => router.push('/nutrition')}>
            <Text style={s.quickIcon}>🥗</Text>
            <Text style={[s.quickLabel, { color: ACCENT }]}>Nutrition</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <Modal visible={weightModalOpen} transparent animationType="slide" onRequestClose={() => setWeightModalOpen(false)}>
        <View style={s2.overlay}>
          <View style={[s2.sheet, { gap: 14, backgroundColor: CARD }]}>
            <Text style={[s2.sheetTitle, { color: TEXT }]}>Log weight</Text>
            <TextInput
              style={s2.input}
              placeholder={`Weight (${units.weight})`}
              placeholderTextColor={MUTED}
              value={weightInput}
              onChangeText={setWeightInput}
              keyboardType="decimal-pad"
              autoFocus
            />
            <View style={s2.sheetBtns}>
              <TouchableOpacity style={s2.cancelBtn} onPress={() => setWeightModalOpen(false)}>
                <Text style={s2.cancelBtnTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s2.saveBtn, weightSaving && s2.saveBtnDisabled]} onPress={handleLogWeight} disabled={weightSaving}>
                <Text style={s2.saveBtnTxt}>{weightSaving ? 'Saving…' : 'Save'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={sleepModalOpen} transparent animationType="slide" onRequestClose={() => setSleepModalOpen(false)}>
        <View style={s2.overlay}>
          <View style={[s2.sheet, { gap: 14, backgroundColor: CARD }]}>
            <Text style={[s2.sheetTitle, { color: TEXT }]}>Log sleep</Text>
            <View>
              <Text style={{ color: MUTED, fontSize: 12, fontWeight: '700', marginBottom: 4 }}>Hours slept</Text>
              <TextInput
                style={s2.input}
                placeholder="e.g. 7.5"
                placeholderTextColor={MUTED}
                value={sleepHours}
                onChangeText={setSleepHours}
                keyboardType="decimal-pad"
                autoFocus
              />
            </View>
            <View>
              <Text style={{ color: MUTED, fontSize: 12, fontWeight: '700', marginBottom: 8 }}>Quality</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[1, 2, 3, 4, 5].map(q => (
                  <TouchableOpacity
                    key={q}
                    style={{ flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: sleepQuality === q ? PURPLE : BORDER, backgroundColor: sleepQuality === q ? PURPLE + '22' : CARD2 }}
                    onPress={() => setSleepQuality(q)}
                  >
                    <Text style={{ fontSize: 20 }}>{QUALITY_LABELS[q].split(' ')[0]}</Text>
                    <Text style={{ color: sleepQuality === q ? PURPLE : MUTED, fontSize: 10, fontWeight: '700', marginTop: 2 }}>{q}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={s2.sheetBtns}>
              <TouchableOpacity style={s2.cancelBtn} onPress={() => setSleepModalOpen(false)}>
                <Text style={s2.cancelBtnTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s2.saveBtn} onPress={handleLogSleep}>
                <Text style={s2.saveBtnTxt}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={measModalOpen} transparent animationType="slide" onRequestClose={() => setMeasModalOpen(false)}>
        <View style={s2.overlay}>
          <ScrollView contentContainerStyle={[s2.sheet, { gap: 12, backgroundColor: CARD }]} keyboardShouldPersistTaps="handled">
            <Text style={[s2.sheetTitle, { color: TEXT }]}>Log measurements</Text>
            {MEASUREMENT_FIELDS.map(f => (
              <View key={f.key}>
                <Text style={{ color: MUTED, fontSize: 12, fontWeight: '700', marginBottom: 4 }}>{f.label} ({f.unit})</Text>
                <TextInput
                  style={s2.input}
                  placeholder={`e.g. 85`}
                  placeholderTextColor={MUTED}
                  value={measInputs[f.key] || ''}
                  onChangeText={v => setMeasInputs(prev => ({ ...prev, [f.key]: v }))}
                  keyboardType="decimal-pad"
                />
              </View>
            ))}
            <View style={s2.sheetBtns}>
              <TouchableOpacity style={s2.cancelBtn} onPress={() => setMeasModalOpen(false)}>
                <Text style={s2.cancelBtnTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s2.saveBtn} onPress={handleSaveMeasurements}>
                <Text style={s2.saveBtnTxt}>Save</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Nutrition Goals Modal */}
      <Modal visible={nutGoalsOpen} transparent animationType="slide" onRequestClose={() => setNutGoalsOpen(false)}>
        <View style={s2.overlay}>
          <View style={[s2.sheet, { gap: 12 }]}>
            <Text style={s2.sheetTitle}>Nutrition Goals</Text>
            {([
              { key: 'calories', label: 'Daily Calories', unit: 'kcal', hint: 'e.g. 2400' },
              { key: 'protein',  label: 'Protein',        unit: 'g/day', hint: 'e.g. 180'  },
              { key: 'carbs',    label: 'Carbohydrates',  unit: 'g/day', hint: 'e.g. 240'  },
              { key: 'fat',      label: 'Fat',            unit: 'g/day', hint: 'e.g. 80'   },
              { key: 'water',    label: 'Water',          unit: 'L/day', hint: 'e.g. 2.5'  },
            ] as { key: keyof typeof nutGoalsInput; label: string; unit: string; hint: string }[]).map(({ key, label, unit, hint }) => (
              <View key={key}>
                <Text style={s2.timingLabel}>{label} ({unit})</Text>
                <TextInput
                  style={[s2.input, { marginTop: 6 }]}
                  value={nutGoalsInput[key]}
                  onChangeText={v => setNutGoalsInput(prev => ({ ...prev, [key]: v }))}
                  keyboardType="numeric"
                  placeholder={hint}
                  placeholderTextColor={MUTED}
                  returnKeyType="next"
                />
              </View>
            ))}
            <View style={s2.sheetBtns}>
              <TouchableOpacity style={s2.cancelBtn} onPress={() => setNutGoalsOpen(false)}>
                <Text style={s2.cancelBtnTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s2.saveBtn, nutGoalsSaving && s2.saveBtnDisabled]}
                onPress={saveNutGoals}
                disabled={nutGoalsSaving}
              >
                <Text style={s2.saveBtnTxt}>{nutGoalsSaving ? 'Saving…' : 'Save Goals'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={suppModalOpen} transparent animationType="slide" onRequestClose={() => setSuppModalOpen(false)}>
        <View style={s2.overlay}>
          <View style={[s2.sheet, { backgroundColor: CARD }]}>
            <Text style={[s2.sheetTitle, { color: TEXT }]}>Add supplement / medication</Text>

            <View style={s2.typeRow}>
              {(['supplement', 'medication'] as const).map(t => (
                <TouchableOpacity key={t} style={[s2.typeBtn, suppType === t && s2.typeBtnActive]} onPress={() => setSuppType(t)}>
                  <Text style={[s2.typeBtnTxt, suppType === t && s2.typeBtnTxtActive]}>{t === 'supplement' ? '🧪 Supplement' : '💊 Medication'}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput style={s2.input} placeholder="Name (e.g. Vitamin D3, Metformin)" placeholderTextColor={MUTED} value={suppName} onChangeText={setSuppName} />
            <TextInput style={s2.input} placeholder="Dose (e.g. 2000 IU, 500mg)" placeholderTextColor={MUTED} value={suppDose} onChangeText={setSuppDose} />
            <TextInput style={s2.input} placeholder="Notes (optional)" placeholderTextColor={MUTED} value={suppNotes} onChangeText={setSuppNotes} />

            <Text style={s2.timingLabel}>When to take it</Text>
            <View style={s2.timingGrid}>
              {TIMING_OPTIONS.map(t => (
                <TouchableOpacity key={t} style={[s2.timingChip, suppTiming.includes(t) && s2.timingChipActive]} onPress={() => toggleSuppTiming(t)}>
                  <Text style={[s2.timingChipTxt, suppTiming.includes(t) && s2.timingChipTxtActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={s2.sheetBtns}>
              <TouchableOpacity style={s2.cancelBtn} onPress={() => setSuppModalOpen(false)}>
                <Text style={s2.cancelBtnTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s2.saveBtn, (!suppName.trim() || suppSaving) && s2.saveBtnDisabled]} onPress={handleSaveSupp} disabled={!suppName.trim() || suppSaving}>
                <Text style={s2.saveBtnTxt}>{suppSaving ? 'Saving…' : 'Save'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}


