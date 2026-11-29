import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import ActiveWorkoutScreen from '../../components/ActiveWorkoutScreen';
import CardioTrackingScreen from '../../components/CardioTrackingScreen';
import WorkoutDashboard from '../../components/WorkoutDashboard';
import {
  loadActiveWorkout,
  loadWorkoutPlan,
  stagePlannedSessionForDate,
  stageSessionForActive,
} from '../../components/workoutStore';

export default function Workout() {
  const isTabFocused = useIsFocused();
  const router = useRouter();
  const params = useLocalSearchParams<{
    openActive?: string;
    stagePlan?: string;
    dateKey?: string;
    t?: string;
    openLiveCoach?: string;
    openCardio?: string;
    sessionId?: string;
  }>();
  const [showCardio, setShowCardio] = useState(false);
  const [showActive, setShowActive] = useState(false);
  const [openingFromPlanner, setOpeningFromPlanner] = useState(false);
  const [resumeMeta, setResumeMeta] = useState<{ title: string; exercises: number } | null>(null);
  const handledOpenKey = useRef('');

  const refreshResumeMeta = useCallback(async () => {
    try {
      const active = await loadActiveWorkout();
      if (active?.session?.exercises?.length) {
        setResumeMeta({
          title: String(active.title || active.session?.label || 'Active workout'),
          exercises: Array.isArray(active.session.exercises) ? active.session.exercises.length : 0,
        });
      } else {
        setResumeMeta(null);
      }
    } catch {
      setResumeMeta(null);
    }
  }, []);

  const handleStartWorkout = useCallback(async (session: any) => {
    try {
      await stageSessionForActive(session);
      setShowActive(true);
      setResumeMeta(null);
    } catch (e) {
      console.log('stageSessionForActive failed', e);
      Alert.alert('Error', 'Could not start workout session. Please try again.');
    }
  }, []);

  // When returning to the tab (not in active/cardio), offer resume if a staged session exists
  useEffect(() => {
    if (!isTabFocused || showActive || showCardio || openingFromPlanner) return;
    refreshResumeMeta();
  }, [isTabFocused, showActive, showCardio, openingFromPlanner, refreshResumeMeta]);

  // Home → "Start run": open the cardio screen
  useEffect(() => {
    if (!isTabFocused || params.openCardio !== '1') return;
    setShowCardio(true);
    try { router.replace('/(tabs)/workout'); } catch {}
  }, [isTabFocused, params.openCardio, params.t, router]);

  // Reset handler when deep-link params are cleared
  useEffect(() => {
    if (!params.openActive && !params.stagePlan && !params.openLiveCoach) {
      handledOpenKey.current = '';
    }
  }, [params.openActive, params.stagePlan, params.openLiveCoach]);

  // Planner / deep-link: stage planned session → Active Workout and/or Live Coach
  useEffect(() => {
    if (!isTabFocused) return;

    const wantActive = params.openActive === '1' || params.openActive === 'true';
    const wantStage = params.stagePlan === '1' || params.stagePlan === 'true';
    const wantLive = params.openLiveCoach === '1' || params.openLiveCoach === 'true';
    if (!wantActive && !wantStage && !wantLive) return;

    const key = `${params.openActive || ''}|${params.stagePlan || ''}|${params.openLiveCoach || ''}|${params.dateKey || ''}|${params.t || ''}`;
    if (handledOpenKey.current === key) return;
    handledOpenKey.current = key;

    let cancelled = false;

    (async () => {
      setOpeningFromPlanner(true);
      try {
        const existing = await loadActiveWorkout().catch(() => null);
        const hasActive = !!(existing?.session?.exercises?.length);

        if (wantStage || wantLive) {
          if (hasActive && !cancelled) {
            const replace = await new Promise<boolean>((resolve) => {
              Alert.alert(
                'Replace active workout?',
                'You already have a workout in progress. Start the planned session instead?',
                [
                  { text: 'Keep current', style: 'cancel', onPress: () => resolve(false) },
                  { text: 'Start planned', style: 'destructive', onPress: () => resolve(true) },
                ]
              );
            });
            if (!replace) {
              if (cancelled) return;
              setOpeningFromPlanner(false);
              if (wantLive) {
                router.replace('/livecoach');
              } else {
                setShowActive(true);
                try { router.replace('/(tabs)/workout'); } catch {}
              }
              return;
            }
          }
          // A specific session (e.g. catching up a missed one), else the one planned for the day
          const plan = params.sessionId ? await loadWorkoutPlan().catch(() => null) : null;
          const wanted = plan?.sessions?.find((s: any) => String(s?.id) === String(params.sessionId));
          if (wanted) await stageSessionForActive(wanted);
          else await stagePlannedSessionForDate(params.dateKey || null);
        } else if (!hasActive) {
          await stagePlannedSessionForDate(params.dateKey || null);
        }

        if (cancelled) return;

        setResumeMeta(null);
        setOpeningFromPlanner(false);

        if (wantLive) {
          // Stage done — open Live Coach (don't replace to workout first)
          router.replace('/livecoach');
        } else {
          setShowActive(true);
          // Clear deep-link params so re-focus doesn't re-stage
          try {
            router.replace('/(tabs)/workout');
          } catch {}
        }
      } catch (e: any) {
        console.log('open from planner failed', e);
        if (!cancelled) {
          setOpeningFromPlanner(false);
          Alert.alert(
            'Could not start workout',
            e?.message || 'No planned session found for that day.'
          );
          try {
            router.replace('/(tabs)/workout');
          } catch {}
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isTabFocused,
    params.openActive,
    params.stagePlan,
    params.openLiveCoach,
    params.dateKey,
    params.t,
    router,
  ]);

  if (openingFromPlanner) {
    return (
      <View style={{ flex: 1, backgroundColor: '#050509', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color="#60A5FA" size="large" />
        <Text style={{ color: '#8EA0BD', marginTop: 12, fontWeight: '700' }}>
          Opening planned workout…
        </Text>
      </View>
    );
  }

  if (showCardio) {
    return <CardioTrackingScreen onExit={() => setShowCardio(false)} />;
  }

  if (showActive) {
    return (
      <ActiveWorkoutScreen
        onExit={() => {
          setShowActive(false);
          refreshResumeMeta();
        }}
      />
    );
  }

  return (
    <WorkoutDashboard
      onTrackCardio={() => setShowCardio(true)}
      onStartWorkout={handleStartWorkout}
      onResumeActive={() => setShowActive(true)}
      resumeMeta={resumeMeta}
      isFocused={isTabFocused && !showCardio && !showActive}
    />
  );
}
