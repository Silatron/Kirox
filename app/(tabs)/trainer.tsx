import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AskKirox from '../../components/AskKirox';
import { loadNutritionLog, loadNutritionPlan, todayKey } from '../../components/nutritionStore';
import { countOpenTodosForDate, loadTodos } from '../../components/todoStore';
import { loadWorkoutLog, loadWorkoutPlan } from '../../components/workoutStore';
import { useTheme } from '../../contexts/ThemeContext';
import { pickTodayAction } from '../../lib/todayActionEngine';
import { clearTodayActionCompleted, getTodayActionStatus, markTodayActionCompleted } from '../../lib/todayActionStore';

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function workoutDateKey(entry: any) {
  if (entry?.dateKey) return String(entry.dateKey);
  const raw = entry?.finishedAt || entry?.startedAt;
  if (!raw) return '';
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? localDateKey(d) : '';
}

function countSets(entry: any) {
  return Object.values(entry?.done || {}).reduce(
    (s: number, d: any) => s + Object.values(d || {}).filter(Boolean).length,
    0
  );
}

function latestWorkoutEntry(log: any[] = []) {
  return (
    [...(Array.isArray(log) ? log : [])]
      .map((entry) => {
        const key = workoutDateKey(entry);
        const stamp = new Date(entry?.finishedAt || entry?.startedAt || entry?.dateKey || key).getTime();
        return { entry, key, stamp };
      })
      .filter((x) => x.key && Number.isFinite(x.stamp))
      .sort((a, b) => b.stamp - a.stamp)[0] || null
  );
}

export default function TrainerTab() {
  const { theme } = useTheme();
  const router = useRouter();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [todayState, setTodayState] = useState({
    loading: true,
    nutritionEntries: 0,
    waterMl: 0,
    waterTarget: 3000,
    lastWorkoutDays: null as number | null,
    lastWorkoutSets: 0,
    openTodoCount: 0,
    openHabitCount: 0,
    hasWorkoutToday: false,
    readinessScore: null as number | null,
    sleepAvgHours: null as number | null,
    todaySessionLabel: '',
    proteinGapG: null as number | null,
  });
  const [actionStatus, setActionStatus] = useState({ completed: false, completedAt: '' });

  const loadTodayState = useCallback(async () => {
    const key = todayKey();
    try {
      const [nutritionLog, nutritionPlan, todos, workoutLog, workoutPlan, readiness, sleepLog, habits] = await Promise.all([
        loadNutritionLog(),
        loadNutritionPlan(),
        loadTodos(),
        loadWorkoutLog(),
        loadWorkoutPlan(),
        import('../../lib/readinessEngine').then((m) => m.buildReadinessScore()).catch(() => null),
        import('../../lib/sleepStore').then((m) => m.loadSleepLog()).catch(() => []),
        import('../../lib/habitStore').then((m) => m.loadHabits()).catch(() => []),
      ]);

      // nutritionLog API is per-day array when called with dateKey; older shape was map by key
      let todayMeals: any[] = [];
      if (Array.isArray(nutritionLog)) {
        todayMeals = nutritionLog;
      } else if (nutritionLog && typeof nutritionLog === 'object') {
        todayMeals = Array.isArray((nutritionLog as any)[key]) ? (nutritionLog as any)[key] : [];
      }
      // Prefer explicit day load for accurate counts
      try {
        const dayLog = await loadNutritionLog(key);
        if (Array.isArray(dayLog)) todayMeals = dayLog;
      } catch {}

      const waterMl = Number(nutritionPlan?.water?.[key] || 0) || 0;
      const waterTarget = Number(nutritionPlan?.waterTarget || nutritionPlan?.targets?.waterMl || 3000) || 3000;
      const latestWorkout = latestWorkoutEntry(workoutLog || []);
      const lastWorkoutDays = latestWorkout ? Math.max(0, Math.floor((Date.now() - latestWorkout.stamp) / 86400000)) : null;
      const lastWorkoutSets = latestWorkout ? countSets(latestWorkout.entry) : 0;
      const openTodoCount = countOpenTodosForDate(todos || [], key);
      const todaySession = (workoutPlan?.sessions || []).find((s: any) => Number(s?.weekday) === new Date().getDay());
      const hasWorkoutToday = !!todaySession;

      const proteinTarget = Number(nutritionPlan?.targets?.proteinG || nutritionPlan?.proteinTarget || 0) || 0;
      const proteinLogged = todayMeals.reduce((sum: number, item: any) => sum + (Number(item?.protein) || Number(item?.p) || 0), 0);
      const proteinGapG = proteinTarget > 0 ? Math.max(0, proteinTarget - proteinLogged) : null;

      let openHabitCount = 0;
      try {
        const { isDoneToday } = await import('../../lib/habitStore');
        openHabitCount = (Array.isArray(habits) ? habits : []).filter((h: any) => !isDoneToday(h)).length;
      } catch {}

      let sleepAvgHours: number | null = null;
      try {
        const { sleepStats } = await import('../../lib/sleepStore');
        const stats = sleepStats(sleepLog || []);
        sleepAvgHours = stats?.avgHours ?? null;
      } catch {}

      setTodayState({
        loading: false,
        nutritionEntries: todayMeals.length,
        waterMl,
        waterTarget,
        lastWorkoutDays,
        lastWorkoutSets,
        openTodoCount,
        openHabitCount,
        hasWorkoutToday,
        readinessScore: readiness?.score ?? null,
        sleepAvgHours,
        todaySessionLabel: String(todaySession?.label || todaySession?.title || ''),
        proteinGapG,
      });
    } catch {
      setTodayState((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  useEffect(() => {
    loadTodayState();
  }, [loadTodayState]);

  useFocusEffect(
    useCallback(() => {
      loadTodayState();
    }, [loadTodayState])
  );

  const todayAction = useMemo(() => pickTodayAction(todayState), [todayState]);

  useEffect(() => {
    let active = true;
    const key = todayKey();
    getTodayActionStatus(key, todayAction.action)
      .then((status) => {
        if (!active) return;
        setActionStatus(status);
      })
      .catch(() => {
        if (!active) return;
        setActionStatus({ completed: false, completedAt: '' });
      });
    return () => {
      active = false;
    };
  }, [todayAction.action]);

  async function markDone() {
    const key = todayKey();
    const status = await markTodayActionCompleted(key, todayAction.action);
    setActionStatus(status);
  }

  async function undoDone() {
    const key = todayKey();
    const status = await clearTodayActionCompleted(key, todayAction.action);
    setActionStatus(status);
  }

  function openAction() {
    if (todayAction.action === 'workout') {
      router.push('/(tabs)/workout');
      return;
    }
    if (todayAction.action === 'todo') {
      router.push('/calendar');
      return;
    }
    if (todayAction.action === 'habit') {
      router.push('/habits');
      return;
    }
    router.push('/nutrition');
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.kicker}>AI TRAINER</Text>
        <Text style={styles.title}>Kirox Coach</Text>
        <Text style={styles.sub}>
          Your plan, workouts, nutrition, recovery, and progress in one coaching thread.
        </Text>
      </View>

      <View style={styles.todayCard}>
        <Text style={styles.todayKicker}>WHAT SHOULD I DO TODAY?</Text>
        <Text style={styles.todayTitle}>{todayState.loading ? 'Checking your day...' : todayAction.title}</Text>
        <Text style={styles.todayBody}>
          {todayState.loading ? 'Pulling your plan, logs, and readiness signals.' : todayAction.body}
        </Text>
        <View style={styles.todayRow}>
          <TouchableOpacity style={styles.todayBtnPrimary} onPress={openAction} disabled={todayState.loading} activeOpacity={0.85}>
            <Text style={styles.todayBtnPrimaryText}>Do This Now</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.todayBtnDone, actionStatus.completed && styles.todayBtnDoneActive]}
            onPress={actionStatus.completed ? undoDone : markDone}
            disabled={todayState.loading}
            activeOpacity={0.85}
          >
            <Text style={[styles.todayBtnDoneText, actionStatus.completed && styles.todayBtnDoneTextActive]}>
              {actionStatus.completed ? 'Done Today' : 'Mark Done'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.todayBtnSecondary} onPress={loadTodayState} activeOpacity={0.85}>
            <Text style={styles.todayBtnSecondaryText}>Refresh</Text>
          </TouchableOpacity>
        </View>
        {actionStatus.completed && !!actionStatus.completedAt && (
          <Text style={styles.doneHint}>
            Completed at {new Date(actionStatus.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        )}
      </View>

      <View style={styles.chat}>
        <AskKirox context="trainer" inline />
      </View>
    </SafeAreaView>
  );
}

function makeStyles(theme: any) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.bg,
    },
    header: {
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
    },
    kicker: {
      color: theme.accent,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.8,
      marginBottom: 4,
    },
    title: {
      color: theme.text,
      fontSize: 28,
      fontWeight: '900',
      letterSpacing: -0.4,
    },
    sub: {
      color: theme.muted,
      fontSize: 13,
      fontWeight: '700',
      lineHeight: 18,
      marginTop: 4,
    },
    chat: {
      flex: 1,
    },
    todayCard: {
      marginHorizontal: 14,
      marginTop: 12,
      marginBottom: 10,
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 16,
      padding: 14,
    },
    todayKicker: {
      color: theme.accent,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 0.7,
      marginBottom: 6,
    },
    todayTitle: {
      color: theme.text,
      fontSize: 18,
      fontWeight: '900',
      marginBottom: 6,
    },
    todayBody: {
      color: theme.muted,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '700',
    },
    todayRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 12,
    },
    todayBtnPrimary: {
      flex: 1,
      backgroundColor: theme.accent,
      borderRadius: 10,
      alignItems: 'center',
      paddingVertical: 10,
    },
    todayBtnPrimaryText: {
      color: '#000',
      fontSize: 13,
      fontWeight: '900',
    },
    todayBtnSecondary: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
    },
    todayBtnSecondaryText: {
      color: theme.muted,
      fontSize: 12,
      fontWeight: '900',
    },
    todayBtnDone: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      backgroundColor: theme.cardInner,
    },
    todayBtnDoneActive: {
      borderColor: theme.green + '66',
      backgroundColor: theme.green + '22',
    },
    todayBtnDoneText: {
      color: theme.muted,
      fontSize: 12,
      fontWeight: '900',
    },
    todayBtnDoneTextActive: {
      color: theme.green,
    },
    doneHint: {
      marginTop: 8,
      color: theme.muted,
      fontSize: 11,
      fontWeight: '700',
    },
  });
}
