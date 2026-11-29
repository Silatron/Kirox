import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
    Alert,
    Linking,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { useTheme } from "../contexts/ThemeContext";
import { askCoach } from "./aiHelper";
import CoachBriefCard from "./CoachBriefCard";
import { loadWorkoutLog, loadWorkoutPlan, loadUserProfile, loadPlanSetup } from "./workoutStore";
import { EXERCISE_LIBRARY } from "./exerciseLibrary";
import { getStrengthLevel, getLevelColor, getLevelEmoji } from "../lib/strengthStandards";
import StrengthProfileScreen from "./StrengthProfileScreen";
import { getCurrentMesocycleWeek, getPeriodizationGuidance } from "../lib/periodizationEngine";
import { getInjuries, addInjury, removeInjury } from "../lib/injuryStore";
import { loadTemplates, saveTemplate, deleteTemplate } from "../lib/templateStore";
import MuscleMapSvg from "./MuscleMapSvg";
import MuscleVolumeCard from "./MuscleVolumeCard";
import { buildMuscleVolumeReport } from "../lib/muscleVolume";
import { blockWeek, currentAutoCoachNote, markAutoCoachSeen, runWeeklyAutoCoach, undoWeeklyAutoCoach } from "../lib/autoCoachPlan";
import { planCatchUp } from "../lib/missedSessions";
import { cancelReminder, requestNotificationPermissions, scheduleWeekly } from "../lib/notificationService";
import AsyncStorage from "@react-native-async-storage/async-storage";

const REMINDER_KEY = "kirox_workout_reminders_v1";
const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function loadReminderIds() {
  try { const r = await AsyncStorage.getItem(REMINDER_KEY); return r ? JSON.parse(r) : {}; } catch { return {}; }
}
async function saveReminderIds(map) {
  await AsyncStorage.setItem(REMINDER_KEY, JSON.stringify(map));
}


const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const hhmmss = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const r = t % 60;
  return h ? `${h}h ${m}m` : `${m}m ${r}s`;
};

function daysSince(isoString) {
  if (!isoString) return null;
  const diff = Date.now() - new Date(isoString).getTime();
  const d = Math.floor(diff / 86400000);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  return `${d} days ago`;
}

function openGuide(ex) {
  const url =
    ex?.guideUrl ||
    `https://www.youtube.com/results?search_query=${encodeURIComponent(
      `${ex?.name || "exercise"} exercise proper form`
    )}`;

  Linking.openURL(url).catch((e) => console.log("Guide open failed", e));
}

function num(v, fallback = 0) {
  const x = Number(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(x) ? x : fallback;
}

function repCount(v) {
  const match = String(v ?? "").match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function getEntrySets(entry, exercise) {
  const editedSets = entry?.sessionEdits?.[exercise?.id]?.sets;
  return Array.isArray(editedSets) && editedSets.length ? editedSets : Array.isArray(exercise?.sets) ? exercise.sets : [];
}

function estimateSessionKcal(entry, bodyKg = 80) {
  if (!entry) return null;
  const startedAt = entry.startedAt ? new Date(entry.startedAt).getTime() : 0;
  const finishedAt = entry.finishedAt ? new Date(entry.finishedAt).getTime() : 0;
  const durationH = startedAt && finishedAt ? (finishedAt - startedAt) / 3600000 : 0;
  const setsTotal = Object.values(entry.done || {}).reduce((a, d) => a + Object.keys(d || {}).length, 0);
  if (durationH > 0) {
    const met = setsTotal > 15 ? 5 : setsTotal > 8 ? 4 : 3.5;
    return Math.round(met * bodyKg * durationH);
  }
  if (setsTotal > 0) return Math.round(setsTotal * bodyKg * 0.065);
  return null;
}

function computeTrainingStreak(log = []) {
  const days = new Set(
    (Array.isArray(log) ? log : [])
      .filter(e => e?.dateKey)
      .map(e => e.dateKey)
  );
  let streak = 0;
  const d = new Date();
  while (streak < 365) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!days.has(k)) break;
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function buildWeeklyVolume(log = [], weeks = 6) {
  const result = [];
  const now = new Date();

  for (let i = weeks - 1; i >= 0; i--) {
    const weekStart = new Date(now);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay() - i * 7);
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 7);

    let volume = 0;
    let sessions = 0;

    (Array.isArray(log) ? log : []).forEach((entry) => {
      const t = entry?.finishedAt ? new Date(entry.finishedAt).getTime() : 0;
      if (t < weekStart.getTime() || t >= weekEnd.getTime()) return;
      sessions++;
      const exercises = entry?.session?.exercises || [];
      exercises.forEach((ex) => {
        const sets = getEntrySets(entry, ex);
        const doneMap = entry?.done?.[ex?.id] || {};
        sets.forEach((set, idx) => {
          if (!doneMap[idx]) return;
          const w = num(set?.weight) || 0;
          const r = repCount(set?.reps) || 1;
          volume += w * r;
        });
      });
    });

    const label = weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    result.push({ label, volume, sessions, isCurrentWeek: i === 0 });
  }
  return result;
}

function buildExerciseHistory(log = [], exerciseName) {
  const results = [];
  const sorted = [...(Array.isArray(log) ? log : [])].sort(
    (a, b) => new Date(a?.finishedAt || 0).getTime() - new Date(b?.finishedAt || 0).getTime()
  );
  for (const entry of sorted) {
    const exercises = Array.isArray(entry?.session?.exercises) ? entry.session.exercises : [];
    const dateKey = entry?.dateKey || entry?.finishedAt?.slice(0, 10) || '';
    for (const ex of exercises) {
      if (String(ex?.name || '').trim() !== exerciseName) continue;
      const sets = getEntrySets(entry, ex);
      const doneMap = entry?.done?.[ex?.id] || {};
      const hasDoneMap = Object.keys(doneMap).length > 0;
      let best = 0;
      sets.forEach((set, idx) => {
        if (hasDoneMap && !doneMap[idx]) return;
        const w = num(set?.weight);
        if (w > best) best = w;
      });
      if (best > 0) results.push({ date: dateKey, weight: best });
    }
  }
  return results;
}

function buildPersonalRecords(log = []) {
  const best = new Map();

  (Array.isArray(log) ? log : []).forEach((entry) => {
    const exercises = Array.isArray(entry?.session?.exercises) ? entry.session.exercises : [];
    const dateKey = entry?.dateKey || entry?.finishedAt?.slice(0, 10) || "";

    exercises.forEach((exercise) => {
      const name = String(exercise?.name || "").trim();
      if (!name) return;

      const sets = getEntrySets(entry, exercise);
      const doneMap = entry?.done?.[exercise?.id] || {};
      const hasDoneMap = Object.keys(doneMap).length > 0;

      sets.forEach((set, idx) => {
        if (hasDoneMap && !doneMap[idx]) return;
        const weight = num(set?.weight);
        const reps = repCount(set?.reps);
        if (!weight) return;
        const score = weight * Math.max(1, reps);
        const existing = best.get(name);
        if (!existing || score > existing.score) {
          best.set(name, { weight, reps, score, date: dateKey });
        }
      });
    });
  });

  return Array.from(best.entries())
    .map(([name, { weight, reps, date }]) => ({ name, weight, reps, date }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

function buildTrendHighlights(log = []) {
  const byExercise = new Map();

  (Array.isArray(log) ? log : []).forEach((entry) => {
    const exercises = Array.isArray(entry?.session?.exercises) ? entry.session.exercises : [];

    exercises.forEach((exercise) => {
      const name = String(exercise?.name || "").trim();
      if (!name) return;

      const current = byExercise.get(name) || [];
      if (current.length >= 2) return;

      const doneMap = entry?.done?.[exercise?.id] || {};
      const hasDoneMap = Object.keys(doneMap).length > 0;
      const best = getEntrySets(entry, exercise).reduce(
        (acc, setLike, idx) => {
          if (hasDoneMap && !doneMap[idx]) return acc;
          const weight = num(setLike?.weight);
          const reps = repCount(setLike?.reps);
          const score = weight * Math.max(1, reps);
          if (score > acc.score) return { score, weight, reps };
          return acc;
        },
        { score: 0, weight: 0, reps: 0 }
      );

      if (best.score > 0) {
        current.push(best);
        byExercise.set(name, current);
      }
    });
  });

  return Array.from(byExercise.entries())
    .map(([name, values]) => {
      if (values.length < 2) return null;
      const [latest, previous] = values;
      const delta = latest.score - previous.score;
      const deltaPct = previous.score > 0 ? Math.round((delta / previous.score) * 100) : 0;
      return {
        name,
        direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
        deltaPct: Math.abs(deltaPct),
        summary: `${latest.weight}kg × ${latest.reps}`,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const rank = { up: 0, flat: 1, down: 2 };
      return (rank[a.direction] ?? 9) - (rank[b.direction] ?? 9);
    })
    .slice(0, 3);
}

function QuickBuildModal({ open, tab, setTab, input, setInput, building, theme: t, onClose, onStart, onAskKirox }) {
  const BG = t.bg, CARD = t.card, INPUT = t.cardInner, BORDER = t.border;
  const TEXT = t.text, MUTED = t.muted, PRIMARY = t.accent, GREEN = t.green, AMBER = t.orange;
  const [previewSession, setPreviewSession] = useState(null);

  const handlePickGroup = (group) => {
    const session = buildQuickSession(group.muscles, group.label);
    setPreviewSession(session);
  };

  const handleKiroxBuild = async () => {
    if (!input.trim()) return;
    const session = await onAskKirox(input.trim());
    if (session) setPreviewSession(session);
  };

  if (!open) return null;

  if (previewSession) {
    return (
      <Modal visible transparent animationType="slide" onRequestClose={() => setPreviewSession(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: CARD, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, maxHeight: '85%' }}>
            <Text style={{ color: TEXT, fontSize: 22, fontWeight: '900', marginBottom: 2 }}>{previewSession.label}</Text>
            <Text style={{ color: MUTED, fontSize: 13, marginBottom: 16 }}>{previewSession.focus} · {previewSession.exercises?.length} exercises</Text>
            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 320 }}>
              {(previewSession.exercises || []).map((ex, i) => (
                <View key={ex.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: BORDER }}>
                  <Text style={{ color: PRIMARY, fontSize: 13, fontWeight: '900', width: 22, textAlign: 'right', paddingTop: 2 }}>{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: TEXT, fontSize: 14, fontWeight: '800' }}>{ex.name}</Text>
                    <Text style={{ color: MUTED, fontSize: 12, marginTop: 2 }}>{ex.group} · {ex.sets?.length || 3} sets × {ex.sets?.[0]?.reps || 10} reps</Text>
                  </View>
                </View>
              ))}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <TouchableOpacity style={{ flex: 1, backgroundColor: INPUT, borderRadius: 12, paddingVertical: 14, alignItems: 'center', borderWidth: 1, borderColor: BORDER }} onPress={() => setPreviewSession(null)}>
                <Text style={{ color: TEXT, fontWeight: '800' }}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={{ flex: 2, backgroundColor: GREEN, borderRadius: 12, paddingVertical: 14, alignItems: 'center' }} onPress={() => onStart(previewSession)}>
                <Text style={{ color: '#000', fontWeight: '900', fontSize: 15 }}>Start Session</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: CARD, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
            <Text style={{ color: TEXT, fontSize: 20, fontWeight: '900', flex: 1 }}>Quick Build</Text>
            <TouchableOpacity onPress={onClose}><Text style={{ color: MUTED, fontSize: 20, padding: 4 }}>✕</Text></TouchableOpacity>
          </View>

          <View style={{ flexDirection: 'row', backgroundColor: INPUT, borderRadius: 12, padding: 3, marginBottom: 18 }}>
            {[['pick', 'Pick muscles'], ['kirox', 'Tell Kirox']].map(([key, label]) => (
              <TouchableOpacity key={key} onPress={() => setTab(key)} style={{ flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center', backgroundColor: tab === key ? PRIMARY : 'transparent' }}>
                <Text style={{ color: tab === key ? '#fff' : MUTED, fontWeight: '800', fontSize: 13 }}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {tab === 'pick' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 }}>
              {QUICK_GROUPS.map((g) => (
                <TouchableOpacity key={g.label} onPress={() => handlePickGroup(g)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: INPUT, borderRadius: 999, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 14, paddingVertical: 10 }}>
                  <Text style={{ fontSize: 16 }}>{g.emoji}</Text>
                  <Text style={{ color: TEXT, fontWeight: '800', fontSize: 13 }}>{g.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <View style={{ gap: 12, paddingBottom: 8 }}>
              <TextInput
                value={input}
                onChangeText={setInput}
                placeholder='e.g. "Arms and shoulders today"'
                placeholderTextColor={MUTED}
                style={{ backgroundColor: INPUT, borderRadius: 12, color: TEXT, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, borderWidth: 1, borderColor: BORDER }}
                returnKeyType="done"
                onSubmitEditing={handleKiroxBuild}
              />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {['Arms & Shoulders', 'Chest & Triceps', 'Back & Biceps', 'Legs', 'Full Body', 'Core'].map(s => (
                  <TouchableOpacity key={s} onPress={() => setInput(s)} style={{ backgroundColor: PRIMARY + '18', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: PRIMARY + '44' }}>
                    <Text style={{ color: PRIMARY, fontSize: 12, fontWeight: '800' }}>{s}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                onPress={handleKiroxBuild}
                disabled={!input.trim() || building}
                style={{ backgroundColor: building ? MUTED : GREEN, borderRadius: 12, paddingVertical: 14, alignItems: 'center' }}
              >
                <Text style={{ color: '#000', fontWeight: '900', fontSize: 15 }}>{building ? 'Building…' : 'Build Session'}</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const QUICK_GROUPS = [
  { label: 'Arms', muscles: ['Biceps', 'Triceps'], emoji: '💪' },
  { label: 'Chest', muscles: ['Chest', 'Triceps'], emoji: '🏋️' },
  { label: 'Back', muscles: ['Back', 'Biceps'], emoji: '🔙' },
  { label: 'Legs', muscles: ['Legs - Quads', 'Legs - Hamstrings', 'Legs - Glutes'], emoji: '🦵' },
  { label: 'Shoulders', muscles: ['Shoulders'], emoji: '🔝' },
  { label: 'Core', muscles: ['Core'], emoji: '🎯' },
  { label: 'Full Body', muscles: ['Chest', 'Back', 'Legs - Quads', 'Shoulders', 'Core'], emoji: '⚡' },
  { label: 'Push', muscles: ['Chest', 'Shoulders', 'Triceps'], emoji: '🚀' },
  { label: 'Pull', muscles: ['Back', 'Biceps'], emoji: '🪝' },
];

function collectSessionLoadHints(session) {
  const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
  return exercises
    .map((ex) => {
      const firstSet = Array.isArray(ex?.sets) ? ex.sets[0] : null;
      const weight = String(firstSet?.weight || firstSet?.completedWeight || "").trim();
      const note = String(ex?.progressionNote || "").trim();
      if (!weight && !note) return null;
      return {
        name: String(ex?.name || "Exercise").trim(),
        weight,
        note,
        setCount: Array.isArray(ex?.sets) ? ex.sets.length : 0,
      };
    })
    .filter(Boolean);
}

function buildCoachTodayBrief({
  trainingStreak = 0,
  lastLog = null,
  activeSession = null,
  trendHighlights = [],
  deloadRecommended = false,
  weeklyVolume = [],
} = {}) {
  const sessionLabel = activeSession?.label || "today's session";
  const exerciseCount = activeSession?.exercises?.length || 0;
  const up = (Array.isArray(trendHighlights) ? trendHighlights : []).find((t) => t.direction === "up");
  const down = (Array.isArray(trendHighlights) ? trendHighlights : []).find((t) => t.direction === "down");
  const thisWeek = Array.isArray(weeklyVolume) ? weeklyVolume[weeklyVolume.length - 1] : null;
  const sessionsThisWeek = Number(thisWeek?.sessions) || 0;
  const loadHints = collectSessionLoadHints(activeSession);
  const progressionCount = loadHints.filter((h) => h.note).length;
  const seededLoads = loadHints.filter((h) => h.weight).length;

  let headline = "Ready to train";
  let body = exerciseCount
    ? `${sessionLabel} · ${exerciseCount} exercises. Warm up, then log every working set.`
    : "No lifts queued — pick a template or rebuild your plan.";
  let priority = "train";

  if (deloadRecommended) {
    headline = "Deload bias this week";
    body = "Volume has been high. Keep loads controlled, cut junk sets, and prioritise clean reps.";
    priority = "recover";
  } else if (progressionCount > 0) {
    headline = "Plan loads updated";
    body = `${progressionCount} lift${progressionCount === 1 ? "" : "s"} in ${sessionLabel} were auto-progressed from your last session. Start honest and own the new targets.`;
    priority = "progress";
  } else if (trainingStreak >= 5) {
    headline = `${trainingStreak}-day streak — protect it`;
    body = `Complete ${sessionLabel} with quality form. Live Coach can count reps and cue technique.`;
    priority = "streak";
  } else if (down) {
    headline = "Fix the weak link";
    body = `${down.name} is trending down (${down.summary}). Own technique and honest loads today.`;
    priority = "fix";
  } else if (up) {
    headline = "Ride the momentum";
    body = `${up.name} is up ${up.deltaPct}%. Keep progressing without ego loading.`;
    priority = "progress";
  } else if (sessionsThisWeek === 0 && exerciseCount > 0) {
    headline = "First session of the week";
    body = seededLoads
      ? `Start with ${sessionLabel}. Working weights are prefilled from history — confirm they still feel right.`
      : `Start with ${sessionLabel}. Log weights accurately so AI coaching can adapt.`;
    priority = "start";
  } else if (lastLog) {
    const ago = daysSince(lastLog.finishedAt);
    headline = `Last trained ${ago}`;
    body = exerciseCount
      ? `Today: ${sessionLabel}${seededLoads ? " · loads ready from history" : ""}. Use Live Coach if you want hands-free set logging.`
      : "Recovery day is fine — light walk or mobility still counts.";
  }

  return {
    headline,
    body,
    priority,
    sessionLabel,
    exerciseCount,
    loadHints,
    progressionCount,
    seededLoads,
  };
}

function buildQuickSession(muscles, label) {
  const all = EXERCISE_LIBRARY ? Object.values(EXERCISE_LIBRARY).flat() : [];
  const picked = [];
  const seen = new Set();
  for (const m of muscles) {
    const forGroup = all.filter(e => e.group === m && !seen.has(e.name));
    const take = forGroup.sort(() => Math.random() - 0.5).slice(0, Math.max(2, Math.ceil(12 / muscles.length)));
    take.forEach(e => { seen.add(e.name); picked.push(e); });
  }
  picked.sort(() => Math.random() - 0.5);
  return {
    label: label + ' (Quick)',
    focus: muscles.join(' · '),
    weekday: new Date().getDay(),
    exercises: picked.slice(0, 8).map(e => ({
      id: Math.random().toString(36).slice(2),
      name: e.name,
      group: e.group,
      sets: [{ reps: 10, weight: '' }, { reps: 10, weight: '' }, { reps: 10, weight: '' }],
    })),
  };
}

export default function WorkoutDashboard({
  onStartWorkout,
  onTrackCardio,
  onResumeActive,
  resumeMeta = null,
  isFocused,
}) {
  const router = useRouter();
  const { theme } = useTheme();
  const BG = theme.bg, CARD = theme.card, INPUT = theme.cardInner, BORDER = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, PRIMARY = theme.accent, GREEN = theme.green, AMBER = theme.orange;

  const styles = useMemo(() => StyleSheet.create({
container: { flex: 1, backgroundColor: BG },
  center: { flex: 1, backgroundColor: BG, alignItems: "center", justifyContent: "center" },

  header: {
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 16,
    backgroundColor: CARD,
    borderBottomWidth: 1,
    borderColor: BORDER,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerTitle: { color: TEXT, fontSize: 24, fontWeight: "900" },
  headerSub: { color: MUTED, fontSize: 13, marginTop: 2 },
  backChoiceBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: INPUT,
    borderWidth: 1,
    borderColor: BORDER,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  backChoiceText: { color: TEXT, fontSize: 18, fontWeight: "900" },

  minimalShell: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  minimalEyebrow: {
    color: PRIMARY,
    fontSize: 12,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 10,
    textAlign: "center",
  },
  minimalTitle: {
    color: TEXT,
    fontSize: 30,
    fontWeight: "900",
    textAlign: "center",
    marginBottom: 8,
  },
  minimalSub: {
    color: MUTED,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 22,
  },
  optionCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 22,
    paddingVertical: 24,
    paddingHorizontal: 18,
    alignItems: "center",
    marginBottom: 14,
  },
  optionCardPrimary: {
    borderColor: PRIMARY + "55",
  },
  optionIcon: { fontSize: 30, marginBottom: 10 },
  optionTitle: { color: TEXT, fontSize: 22, fontWeight: "900", marginBottom: 6 },
  optionHint: { color: MUTED, fontSize: 13, fontWeight: "700", textAlign: "center" },

  quickActionsRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 16,
  },
  quickPrimaryCard: {
    flex: 1.4,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 20,
    padding: 18,
  },
  quickPrimaryEmoji: { fontSize: 28, marginBottom: 10 },
  quickPrimaryTitle: { color: TEXT, fontSize: 18, fontWeight: "900", marginBottom: 6 },
  quickPrimarySub: { color: MUTED, fontSize: 13, lineHeight: 20 },
  quickSideCol: {
    flex: 1,
    gap: 12,
  },
  quickSideBtn: {
    flex: 1,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    padding: 14,
  },
  quickSideBtnText: { color: TEXT, fontWeight: "800", fontSize: 13, textAlign: "center" },

  tabs: {
    flexDirection: "row",
    backgroundColor: CARD,
    borderBottomWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    overflow: "hidden",
    marginBottom: 16,
  },
  tab: { flex: 1, paddingVertical: 14, alignItems: "center" },
  tabActive: { borderBottomWidth: 2, borderBottomColor: PRIMARY },
  tabText: { color: MUTED, fontWeight: "700", fontSize: 13 },
  tabTextActive: { color: TEXT },

  emptyCard: {
    alignItems: "center",
    padding: 40,
    backgroundColor: CARD,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BORDER,
  },
  emptyIcon: { fontSize: 48, marginBottom: 16 },
  emptyTitle: { color: TEXT, fontSize: 18, fontWeight: "900", marginBottom: 8 },
  emptyHint: { color: MUTED, fontSize: 14, textAlign: "center", marginBottom: 24, lineHeight: 22 },
  buildBtn: {
    backgroundColor: PRIMARY,
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 12,
    marginBottom: 10,
    width: "100%",
    alignItems: "center",
  },
  buildBtnText: { color: "#fff", fontWeight: "900", fontSize: 15 },
  manualBtn: { paddingVertical: 12, width: "100%", alignItems: "center" },
  manualBtnText: { color: MUTED, fontWeight: "700" },

  heroCard: {
    backgroundColor: CARD,
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: BORDER,
  },
  heroBadge: {
    alignSelf: "flex-start",
    backgroundColor: "rgba(59,130,246,0.15)",
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
  },
  heroBadgeText: { color: PRIMARY, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  heroName: { color: TEXT, fontSize: 26, fontWeight: "900", marginBottom: 4 },
  heroFocus: { color: AMBER, fontSize: 13, fontWeight: "800", marginBottom: 6 },
  fallbackNote: { color: AMBER, fontSize: 11, fontWeight: "700", marginBottom: 8, opacity: 0.8 },
  heroSub: { color: MUTED, fontSize: 14, fontWeight: "600", marginBottom: 14 },

  lastSessionRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: INPUT,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    gap: 8,
  },
  lastSessionLabel: { color: MUTED, fontSize: 13, fontWeight: "700" },
  lastSessionValue: { color: TEXT, fontSize: 13, fontWeight: "700" },
  coachCard: {
    backgroundColor: "rgba(96,165,250,0.08)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(96,165,250,0.28)",
    padding: 16,
    marginBottom: 14,
  },
  coachKicker: {
    color: PRIMARY,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: 6,
  },
  coachHeadline: { color: TEXT, fontSize: 16, fontWeight: "900", marginBottom: 6 },
  coachBody: { color: MUTED, fontSize: 13, lineHeight: 19, fontWeight: "600", marginBottom: 12 },
  coachActions: { flexDirection: "row", gap: 8 },
  coachPrimaryBtn: {
    flex: 1,
    backgroundColor: PRIMARY,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  coachPrimaryText: { color: "#000", fontSize: 13, fontWeight: "900" },
  coachSecondaryBtn: {
    flex: 1,
    backgroundColor: INPUT,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BORDER,
    paddingVertical: 12,
    alignItems: "center",
  },
  coachSecondaryText: { color: TEXT, fontSize: 13, fontWeight: "800" },
  startRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  liveCoachBtn: {
    flex: 1,
    backgroundColor: INPUT,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: PRIMARY + "55",
    paddingVertical: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  liveCoachBtnText: { color: PRIMARY, fontSize: 13, fontWeight: "900" },
  momentumCard: {
    backgroundColor: INPUT,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  momentumTitle: { color: TEXT, fontSize: 13, fontWeight: "900", marginBottom: 8 },
  momentumRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: BORDER,
  },
  momentumName: { color: TEXT, fontSize: 13, fontWeight: "800" },
  momentumSub: { color: MUTED, fontSize: 11, marginTop: 2 },
  momentumDelta: { fontSize: 12, fontWeight: "900" },

  exercisePreview: {
    backgroundColor: INPUT,
    borderRadius: 12,
    padding: 14,
    marginBottom: 20,
  },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  previewNum: { color: MUTED, fontSize: 13, fontWeight: "800", width: 24 },
  previewName: { color: TEXT, fontSize: 14, fontWeight: "700" },
  previewGroup: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 2 },
  previewSets: { color: MUTED, fontSize: 13, fontWeight: "700", marginLeft: 8 },
  previewMore: { color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 8, textAlign: "center" },

  startBtn: {
    backgroundColor: GREEN,
    paddingVertical: 20,
    borderRadius: 14,
    alignItems: "center",
    marginBottom: 12,
  },
  startBtnText: { color: "#022c22", fontWeight: "900", fontSize: 18, letterSpacing: 1 },
  previewBtn: { alignItems: "center", paddingVertical: 8 },
  previewBtnText: { color: MUTED, fontWeight: "700", fontSize: 13 },

  restCard: {
    alignItems: "center",
    padding: 40,
    backgroundColor: CARD,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BORDER,
    marginBottom: 16,
  },
  restIcon: { fontSize: 48, marginBottom: 12 },
  restTitle: { color: TEXT, fontSize: 22, fontWeight: "900", marginBottom: 8 },
  restHint: { color: MUTED, fontSize: 14, textAlign: "center", lineHeight: 22, marginBottom: 20 },
  doAnywayBtn: {
    backgroundColor: INPUT,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  doAnywayText: { color: TEXT, fontWeight: "700" },

  sectionLabel: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 10,
    marginTop: 4,
  },

  sessionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: CARD,
    padding: 16,
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  sessionRowName: { color: TEXT, fontWeight: "800", fontSize: 15 },
  sessionRowSub: { color: MUTED, fontSize: 12, marginTop: 4 },
  sessionRowArrow: { color: PRIMARY, fontSize: 18, fontWeight: "900" },

  historyCard: {
    backgroundColor: CARD,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: BORDER,
  },
  historyTop: { flexDirection: "row", alignItems: "flex-start", marginBottom: 12 },
  historyTitle: { color: TEXT, fontSize: 16, fontWeight: "800" },
  historyDate: { color: MUTED, fontSize: 12, marginTop: 4 },
  repeatBtn: {
    backgroundColor: INPUT,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  repeatBtnText: { color: TEXT, fontWeight: "700", fontSize: 13 },
  historyStats: { flexDirection: "row", gap: 10 },
  historySummary: { color: TEXT, fontSize: 13, lineHeight: 19, marginTop: 12 },
  statChip: { flex: 1, backgroundColor: INPUT, padding: 12, borderRadius: 10, alignItems: "center" },
  statChipVal: { color: TEXT, fontWeight: "900", fontSize: 16 },
  statChipLabel: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 2 },
  historyNotes: { color: MUTED, fontStyle: "italic", fontSize: 13, marginTop: 12 },

  planInfoCard: {
    backgroundColor: CARD,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: BORDER,
  },
  planTitle: { color: TEXT, fontSize: 18, fontWeight: "900" },
  planSub: { color: MUTED, fontSize: 13, marginTop: 4 },

  programSession: {
    backgroundColor: CARD,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: BORDER,
  },
  programSessionHeader: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  programSessionDay: { color: PRIMARY, fontWeight: "900", fontSize: 12, width: 36 },
  programSessionName: { color: TEXT, fontWeight: "800", fontSize: 15 },
  programSessionFocus: { color: AMBER, fontSize: 12, fontWeight: "700", marginTop: 2 },
  programStartBtn: {
    backgroundColor: INPUT,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginLeft: 10,
  },
  programStartBtnText: { color: TEXT, fontWeight: "700", fontSize: 13 },
  programExRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: BORDER,
  },
  programExNum: { color: MUTED, fontSize: 12, fontWeight: "700", width: 24 },
  programExName: { color: TEXT, fontSize: 13, fontWeight: "600" },
  programExGroup: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 2 },
  guideBtn: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    marginLeft: 10,
  },
  guideBtnText: { color: PRIMARY, fontWeight: "800", fontSize: 12 },

  editBtns: { flexDirection: "row", gap: 10, marginTop: 4 },
  editBtn: { flex: 1, backgroundColor: PRIMARY, padding: 14, borderRadius: 12, alignItems: "center" },
  editBtnText: { color: "#fff", fontWeight: "800" },
  editBtnGhost: { backgroundColor: INPUT, borderWidth: 1, borderColor: BORDER },
  editBtnGhostText: { color: TEXT, fontWeight: "700" },

  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.85)", justifyContent: "flex-end" },
  modalCard: {
    backgroundColor: CARD,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 24,
    paddingBottom: 40,
    borderWidth: 1,
    borderColor: BORDER,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  modalTitle: { color: TEXT, fontSize: 20, fontWeight: "900" },
  modalSub: { color: AMBER, fontSize: 13, fontWeight: "700", marginTop: 4 },
  modalClose: { color: MUTED, fontSize: 22, fontWeight: "300" },
  modalExRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
    gap: 12,
  },
  modalExNum: { color: MUTED, fontSize: 14, fontWeight: "800", width: 24, marginTop: 2 },
  modalExName: { color: TEXT, fontSize: 15, fontWeight: "800", marginBottom: 4 },
  modalExSets: { color: MUTED, fontSize: 13 },
  modalExGroup: { color: AMBER, fontSize: 12, fontWeight: "700", marginTop: 4 },
  modalGuideBtn: {
    backgroundColor: INPUT,
    borderWidth: 1,
    borderColor: BORDER,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  modalGuideBtnText: { color: TEXT, fontWeight: "800", fontSize: 12 },
  modalStartBtn: {
    backgroundColor: GREEN,
    padding: 18,
    borderRadius: 14,
    alignItems: "center",
    marginTop: 20,
  },
  modalStartBtnText: { color: "#022c22", fontWeight: "900", fontSize: 17 },

  modalSwapBtn: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
  },
  modalSwapBtnText: { color: PRIMARY, fontWeight: "800", fontSize: 11 },
  modalExSwapped: { color: GREEN, fontSize: 11, fontWeight: "700", marginTop: 2 },

  swapOption: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  swapOptionActive: { backgroundColor: "rgba(59,130,246,0.08)", borderRadius: 8, paddingHorizontal: 8 },
  swapOptionName: { color: TEXT, fontSize: 14, fontWeight: "700" },
  swapOptionMeta: { color: MUTED, fontSize: 12, marginTop: 2 },

  injuryToggle: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: CARD,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  injuryToggleText: { color: TEXT, fontWeight: "700", fontSize: 13 },
  injuryToggleArrow: { color: MUTED, fontSize: 12 },
  injuryCard: {
    backgroundColor: CARD,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: BORDER,
  },
  injuryEmpty: { color: MUTED, fontSize: 13, marginBottom: 12 },
  injuryRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  injuryLabel: { flex: 1, color: TEXT, fontSize: 14, fontWeight: "600" },
  injuryRemove: { color: MUTED, fontSize: 16, paddingHorizontal: 8 },
  injuryInputRow: { flexDirection: "row", gap: 10, marginTop: 12 },
  injuryInput: {
    flex: 1,
    backgroundColor: INPUT,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: TEXT,
    fontSize: 14,
  },
  injuryAddBtn: {
    backgroundColor: PRIMARY,
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  injuryAddBtnText: { color: "#fff", fontWeight: "800", fontSize: 14 },

  volChartRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
    height: 110,
    marginTop: 4,
  },
  volBarWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 3,
  },
  volBarVal: {
    color: MUTED,
    fontSize: 9,
    fontWeight: "800",
    textAlign: "center",
    minHeight: 12,
  },
  volBarTrack: {
    width: "100%",
    height: 72,
    justifyContent: "flex-end",
    alignItems: "center",
  },
  volBarFill: {
    width: "80%",
    borderRadius: 4,
    minHeight: 4,
  },
  volBarLabel: {
    color: MUTED,
    fontSize: 9,
    fontWeight: "800",
    textAlign: "center",
  },
  volBarSessions: {
    color: MUTED,
    fontSize: 8,
    opacity: 0.6,
  },
  volTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 2,
  },
  volTrendPill: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  volTrendText: {
    fontSize: 11,
    fontWeight: "900",
  },

  recordRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: CARD,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  recordName: { color: TEXT, fontWeight: "800", fontSize: 14 },
  recordDate: { color: MUTED, fontSize: 11, marginTop: 3 },
  recordBadge: { alignItems: "flex-end" },
  recordKg: { color: AMBER, fontWeight: "900", fontSize: 22 },
  recordUnit: { fontSize: 13 },
  recordReps: { color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 2 },
  }), [theme]);

  const [quickBuildOpen, setQuickBuildOpen] = useState(false);
  const [quickTab, setQuickTab] = useState('pick'); // 'pick' | 'kirox'
  const [quickInput, setQuickInput] = useState('');
  const [quickBuilding, setQuickBuilding] = useState(false);
  const [selectedDow, setSelectedDow] = useState(null); // null = today

  const [plan, setPlan] = useState(null);
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSession, setPreviewSession] = useState(null);
  const [sessionSwaps, setSessionSwaps] = useState({});
  const [swapModal, setSwapModal] = useState(null);
  const [activeTab, setActiveTab] = useState("today");
  const [viewMode, setViewMode] = useState("chooser");
  const [injuries, setInjuries] = useState([]);
  const [injuryInput, setInjuryInput] = useState("");
  const [injuriesOpen, setInjuriesOpen] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateSource, setTemplateSource] = useState(null);
  const [reminderIds, setReminderIds] = useState({});
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [detailEntry, setDetailEntry] = useState(null);
  const [deloadDismissed, setDeloadDismissed] = useState(false);
  const [strengthProfileOpen, setStrengthProfileOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      // Kirox coaches the plan itself: weekly deloads + set changes (runs once a week)
      await runWeeklyAutoCoach().catch((e) => console.log("auto coach failed", e?.message || e));
      const [p, l, inj, tmpl, remIds, prof, deloadTs, planSetup] = await Promise.all([
        loadWorkoutPlan(), loadWorkoutLog(), getInjuries(), loadTemplates(),
        loadReminderIds(), loadUserProfile(),
        AsyncStorage.getItem("kirox_deload_dismissed_v1").catch(() => null),
        loadPlanSetup(),
      ]);
      setPlan(p || null);
      setLog(Array.isArray(l) ? l : []);
      setInjuries(Array.isArray(inj) ? inj : []);
      setTemplates(Array.isArray(tmpl) ? tmpl : []);
      setReminderIds(remIds || {});
      setProfile({ ...(prof || {}), ...(planSetup ? { weight: planSetup.weight, sex: planSetup.sex, age: planSetup.age } : {}) });
      const ts = Number(deloadTs || 0);
      setDeloadDismissed(ts > 0 && Date.now() - ts < 7 * 86400000);
    } catch (e) {
      console.log("WorkoutDashboard load error", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isFocused) loadData();
  }, [isFocused, loadData]);

  const todayDow = new Date().getDay();
  const activeDow = selectedDow ?? todayDow;

  const todaySession = useMemo(() => {
    if (!plan?.sessions?.length) return null;
    return plan.sessions.find((s) => s.weekday === todayDow) || plan.sessions[0] || null;
  }, [plan, todayDow]);

  const activeSession = useMemo(() => {
    if (!plan?.sessions?.length) return todaySession;
    return plan.sessions.find((s) => s.weekday === activeDow) || todaySession;
  }, [plan, activeDow, todaySession]);

  const lastLog = useMemo(() => {
    const session = activeSession;
    if (!session) return log[0] || null;
    return (
      (log || []).find(
        (l) => l.title === session.label || l.session?.label === session.label
      ) || null
    );
  }, [log, activeSession]);

  const trendHighlights = useMemo(() => buildTrendHighlights(log), [log]);
  const personalRecords = useMemo(() => buildPersonalRecords(log), [log]);
  const weeklyVolume = useMemo(() => buildWeeklyVolume(log), [log]);
  const trainingStreak = useMemo(() => computeTrainingStreak(log), [log]);

  const deloadRecommended = useMemo(() => {
    // The weekly coach schedules deloads itself; this older rule only applies when it's switched off
    if (plan?.autoCoach?.enabled !== false) return false;
    const completed = weeklyVolume.filter((w) => !w.isCurrentWeek);
    if (completed.length < 3) return false;
    const last3 = completed.slice(-3);
    return last3.every((w) => w.sessions >= 3);
  }, [weeklyVolume, plan]);

  const coachBrief = useMemo(
    () =>
      buildCoachTodayBrief({
        trainingStreak,
        lastLog,
        activeSession,
        trendHighlights,
        deloadRecommended,
        weeklyVolume,
      }),
    [trainingStreak, lastLog, activeSession, trendHighlights, deloadRecommended, weeklyVolume]
  );

  const periodizationPhase = useMemo(() => {
    if (log.length < 3) return null;
    // Same block week the weekly coach uses, so the two never disagree about deloads
    const week = plan?.sessions?.length && plan?.autoCoach?.enabled !== false ? blockWeek(plan, log) : getCurrentMesocycleWeek(log);
    return getPeriodizationGuidance(week);
  }, [log, plan]);

  // This week's automatic plan change (shown until seen or undone)
  const autoCoachNote = useMemo(() => currentAutoCoachNote(plan), [plan]);
  const [catchUpDismissed, setCatchUpDismissed] = useState(null);
  useEffect(() => {
    AsyncStorage.getItem("kirox_catchup_dismissed_v1").then(setCatchUpDismissed).catch(() => {});
  }, []);
  const catchUp = useMemo(() => {
    try { return planCatchUp(plan, log); } catch { return null; }
  }, [plan, log]);
  const dismissCatchUp = () => {
    if (!catchUp) return;
    setCatchUpDismissed(catchUp.key);
    AsyncStorage.setItem("kirox_catchup_dismissed_v1", catchUp.key).catch(() => {});
  };

  // Weekly hard sets per muscle vs growth landmarks
  const muscleVolumeReport = useMemo(() => buildMuscleVolumeReport(log, { plan }), [log, plan]);

  const muscleGroupSets = useMemo(() => {
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());
    weekStart.setHours(0, 0, 0, 0);
    const map = {};
    (Array.isArray(log) ? log : []).forEach((entry) => {
      const t = entry?.finishedAt ? new Date(entry.finishedAt).getTime() : 0;
      if (t < weekStart.getTime()) return;
      const exercises = entry?.session?.exercises || [];
      exercises.forEach((ex) => {
        const group = String(ex?.group || "").trim();
        if (!group) return;
        const doneMap = entry?.done?.[ex?.id] || {};
        const sets = entry?.sessionEdits?.[ex?.id]?.sets || ex?.sets || [];
        const doneSets = sets.filter((_, i) => doneMap[i]).length;
        if (doneSets > 0) map[group] = (map[group] || 0) + doneSets;
      });
    });
    return map;
  }, [log]);

  const openPreview = (session) => {
    setPreviewSession(session);
    setSessionSwaps({});
    setPreviewOpen(true);
  };

  const handleAddInjury = async () => {
    const trimmed = injuryInput.trim();
    if (!trimmed) return;
    const next = await addInjury(trimmed);
    setInjuries(next);
    setInjuryInput("");
  };

  const handleRemoveInjury = async (id) => {
    const next = await removeInjury(id);
    setInjuries(next);
  };

  const openSwap = (ex, idx) => {
    const group = ex?.group;
    const options = group ? (EXERCISE_LIBRARY[group] || []) : [];
    setSwapModal({ ex, idx, options });
  };

  const applySwap = (newEx) => {
    setSessionSwaps(prev => ({ ...prev, [swapModal.idx]: newEx }));
    setSwapModal(null);
  };

  const getEffectiveExercises = () => {
    if (!previewSession?.exercises) return [];
    return previewSession.exercises.map((ex, i) => sessionSwaps[i] || ex);
  };

  const handleToggleReminder = async (session) => {
    const key = session.id;
    const existing = reminderIds[key];
    if (existing) {
      await cancelReminder(existing);
      const next = { ...reminderIds };
      delete next[key];
      await saveReminderIds(next);
      setReminderIds(next);
      return;
    }
    const granted = await requestNotificationPermissions();
    if (!granted) {
      Alert.alert("Permission needed", "Enable notifications in device settings.");
      return;
    }
    // weekday: expo uses 1=Sunday … 7=Saturday
    const expoWeekday = (Number(session.weekday) + 1) % 8 || 1;
    const notifId = await scheduleWeekly({
      title: `Time to train — ${session.label}`,
      body: `${session.exercises?.length || 0} exercises ready. Let's go.`,
      weekday: expoWeekday,
      hour: 17,
      minute: 0,
    });
    const next = { ...reminderIds, [key]: notifId };
    await saveReminderIds(next);
    setReminderIds(next);
  };

  const openSaveTemplate = (session) => {
    setTemplateSource(session);
    setTemplateName(session?.label || 'Custom Template');
    setSaveTemplateOpen(true);
  };

  const handleSaveTemplate = async () => {
    if (!templateSource) return;
    const entry = await saveTemplate({
      name: templateName || templateSource.label || 'Custom Template',
      exercises: templateSource.exercises || [],
      focusGroups: templateSource.focusGroups || [],
    });
    const updated = await loadTemplates();
    setTemplates(updated);
    setSaveTemplateOpen(false);
    setTemplateSource(null);
  };

  const handleDeleteTemplate = async (id) => {
    const next = await deleteTemplate(id);
    setTemplates(next);
  };

  const handleLaunchCardio = (type = "Running") => {
    if (typeof onTrackCardio === "function") {
      onTrackCardio(type);
      return;
    }
    console.log("onTrackCardio not provided");
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={{ color: MUTED }}>Loading...</Text>
      </View>
    );
  }

  if (viewMode === "chooser") {
    return (
      <View style={styles.container}>
        <View style={styles.minimalShell}>
          <Text style={styles.minimalEyebrow}>Workout</Text>
          <Text style={styles.minimalTitle}>Choose your session</Text>
          <Text style={styles.minimalSub}>
            Keep it simple. Pick weights or cardio.
          </Text>

          <TouchableOpacity
            style={[styles.optionCard, styles.optionCardPrimary]}
            onPress={() => setViewMode("workout")}
            activeOpacity={0.85}
          >
            <Text style={styles.optionIcon}>💪</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>Train</Text>
              <Text style={styles.optionHint}>
                {activeSession?.label || (plan ? "Open workout" : "View workout setup")}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.optionCard}
            onPress={() => handleLaunchCardio("Running")}
            activeOpacity={0.85}
          >
            <Text style={styles.optionIcon}>🏃</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>Cardio</Text>
              <Text style={styles.optionHint}>Open the cardio tracker</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.optionCard, { borderColor: GREEN + '55', backgroundColor: GREEN + '0D' }]}
            onPress={() => { setQuickTab('pick'); setQuickInput(''); setQuickBuildOpen(true); }}
            activeOpacity={0.85}
          >
            <Text style={styles.optionIcon}>⚡</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.optionTitle, { color: GREEN }]}>Quick Build</Text>
              <Text style={styles.optionHint}>Pick muscles or tell Kirox</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.optionCard, { borderColor: AMBER + '55', backgroundColor: AMBER + '0D' }]}
            onPress={() => setStrengthProfileOpen(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.optionIcon}>🏆</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.optionTitle, { color: AMBER }]}>Strength Profile</Text>
              <Text style={styles.optionHint}>PBs · level comparison · age group</Text>
            </View>
          </TouchableOpacity>
        </View>

        <StrengthProfileScreen visible={strengthProfileOpen} onClose={() => setStrengthProfileOpen(false)} />

        <QuickBuildModal
          open={quickBuildOpen}
          tab={quickTab}
          setTab={setQuickTab}
          input={quickInput}
          setInput={setQuickInput}
          building={quickBuilding}
          theme={{ BG, CARD, INPUT, BORDER, TEXT, MUTED, PRIMARY, GREEN, AMBER }}
          onClose={() => setQuickBuildOpen(false)}
          onStart={async (session) => {
            setQuickBuildOpen(false);
            onStartWorkout(session);
          }}
          onAskKirox={async (text) => {
            setQuickBuilding(true);
            try {
              const muscles = text.toLowerCase();
              let matched = QUICK_GROUPS.filter(g =>
                g.label.toLowerCase().split(/[\s&,]+/).some(w => muscles.includes(w)) ||
                g.muscles.some(m => muscles.includes(m.toLowerCase().split(/[\s-]/)[0]))
              );
              if (!matched.length) matched = [QUICK_GROUPS[0]];
              const allMuscles = [...new Set(matched.flatMap(g => g.muscles))];
              const session = buildQuickSession(allMuscles, matched.map(g => g.label).join(' & '));
              return session;
            } finally {
              setQuickBuilding(false);
            }
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backChoiceBtn} onPress={() => setViewMode("chooser")}>
          <Text style={styles.backChoiceText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Train</Text>
          <Text style={styles.headerSub}>
            {new Date().toLocaleDateString(undefined, {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </Text>
        </View>
        {trainingStreak > 0 && (
          <View style={{ alignItems: 'center', backgroundColor: GREEN + "22", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: GREEN + "44" }}>
            <Text style={{ color: GREEN, fontSize: 18, fontWeight: "900" }}>🔥 {trainingStreak}</Text>
            <Text style={{ color: GREEN, fontSize: 10, fontWeight: "700" }}>day streak</Text>
          </View>
        )}
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
        <View style={styles.tabs}>
          <TouchableOpacity
            style={[styles.tab, activeTab === "today" && styles.tabActive]}
            onPress={() => setActiveTab("today")}
          >
            <Text style={[styles.tabText, activeTab === "today" && styles.tabTextActive]}>
              Today
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === "history" && styles.tabActive]}
            onPress={() => setActiveTab("history")}
          >
            <Text style={[styles.tabText, activeTab === "history" && styles.tabTextActive]}>
              History
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === "templates" && styles.tabActive]}
            onPress={() => setActiveTab("templates")}
          >
            <Text style={[styles.tabText, activeTab === "templates" && styles.tabTextActive]}>
              Templates
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === "records" && styles.tabActive]}
            onPress={() => setActiveTab("records")}
          >
            <Text style={[styles.tabText, activeTab === "records" && styles.tabTextActive]}>
              Records
            </Text>
          </TouchableOpacity>

        </View>

        {activeTab === "today" && (
          <>
            {!!resumeMeta && typeof onResumeActive === "function" && (
              <TouchableOpacity
                style={{
                  backgroundColor: GREEN + "18",
                  borderWidth: 1,
                  borderColor: GREEN + "55",
                  borderRadius: 16,
                  padding: 14,
                  marginBottom: 14,
                }}
                onPress={onResumeActive}
                activeOpacity={0.85}
              >
                <Text style={{ color: GREEN, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 4 }}>
                  WORKOUT IN PROGRESS
                </Text>
                <Text style={{ color: TEXT, fontSize: 16, fontWeight: "900", marginBottom: 4 }}>
                  {resumeMeta.title}
                </Text>
                <Text style={{ color: MUTED, fontSize: 13, fontWeight: "600", marginBottom: 10 }}>
                  {resumeMeta.exercises > 0
                    ? `${resumeMeta.exercises} exercises staged · tap to continue logging`
                    : "Tap to continue logging"}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View style={{ flex: 1, backgroundColor: GREEN, borderRadius: 12, paddingVertical: 11, alignItems: "center" }}>
                    <Text style={{ color: "#000", fontWeight: "900", fontSize: 13 }}>Resume workout</Text>
                  </View>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      backgroundColor: INPUT,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: PRIMARY + "55",
                      paddingVertical: 11,
                      alignItems: "center",
                    }}
                    onPress={() => router.push("/livecoach")}
                    activeOpacity={0.85}
                  >
                    <Text style={{ color: PRIMARY, fontWeight: "900", fontSize: 13 }}>Live Coach</Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            )}

            {!!catchUp && catchUpDismissed !== catchUp.key && (
              <View style={{ backgroundColor: AMBER + "14", borderWidth: 1, borderColor: AMBER + "55", borderRadius: 14, padding: 14, marginBottom: 14, gap: 8 }}>
                <Text style={{ color: AMBER, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>
                  {catchUp.kind === "let_go" ? "Coach: reset the week" : "Coach: catch-up"}
                </Text>
                <Text style={{ color: TEXT, fontSize: 13, fontWeight: "700", lineHeight: 19 }}>{catchUp.message}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 2 }}>
                  {catchUp.primary && typeof onStartWorkout === "function" ? (
                    <TouchableOpacity
                      onPress={() => { dismissCatchUp(); onStartWorkout(catchUp.primary.session); }}
                      style={{ backgroundColor: AMBER, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16 }}
                    >
                      <Text style={{ color: "#fff", fontSize: 13, fontWeight: "900" }}>{catchUp.primary.label}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {catchUp.secondary && typeof onStartWorkout === "function" ? (
                    <TouchableOpacity
                      onPress={() => { dismissCatchUp(); onStartWorkout(catchUp.secondary.session); }}
                      style={{ borderWidth: 1, borderColor: AMBER + "66", borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16 }}
                    >
                      <Text style={{ color: AMBER, fontSize: 13, fontWeight: "800" }}>{catchUp.secondary.label}</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    onPress={dismissCatchUp}
                    style={{ borderWidth: 1, borderColor: BORDER, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16 }}
                  >
                    <Text style={{ color: MUTED, fontSize: 13, fontWeight: "800" }}>{catchUp.primary ? "Not today" : "Got it"}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {!!autoCoachNote && (
              <View style={{ backgroundColor: PRIMARY + "14", borderWidth: 1, borderColor: PRIMARY + "55", borderRadius: 14, padding: 14, marginBottom: 14, gap: 8 }}>
                <Text style={{ color: PRIMARY, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>
                  {autoCoachNote.kind === "deload" ? "Coach: deload week" : autoCoachNote.kind === "end_deload" ? "Coach: back to full training" : "Coach updated your plan"}
                </Text>
                {autoCoachNote.changes.map((c, i) => (
                  <Text key={i} style={{ color: TEXT, fontSize: 13, fontWeight: "700", lineHeight: 19 }}>• {c}</Text>
                ))}
                <View style={{ flexDirection: "row", gap: 10, marginTop: 2 }}>
                  <TouchableOpacity
                    onPress={() => markAutoCoachSeen(autoCoachNote.at).then(loadData)}
                    style={{ backgroundColor: PRIMARY, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16 }}
                  >
                    <Text style={{ color: "#fff", fontSize: 13, fontWeight: "900" }}>Got it</Text>
                  </TouchableOpacity>
                  {autoCoachNote.canUndo && (
                    <TouchableOpacity
                      onPress={() => undoWeeklyAutoCoach().then(loadData)}
                      style={{ borderWidth: 1, borderColor: BORDER, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16 }}
                    >
                      <Text style={{ color: MUTED, fontSize: 13, fontWeight: "800" }}>Undo</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {deloadRecommended && !deloadDismissed && !plan?.autoCoach?.deload && (
              <TouchableOpacity
                style={{ backgroundColor: AMBER + "18", borderWidth: 1, borderColor: AMBER + "55", borderRadius: 14, padding: 14, marginBottom: 14, flexDirection: "row", alignItems: "flex-start", gap: 10 }}
                activeOpacity={0.85}
                onPress={() => AsyncStorage.setItem("kirox_deload_dismissed_v1", String(Date.now())).then(() => setDeloadDismissed(true))}
              >
                <Text style={{ fontSize: 20 }}>⚡</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: AMBER, fontSize: 14, fontWeight: "900", marginBottom: 3 }}>Deload week suggested</Text>
                  <Text style={{ color: TEXT, fontSize: 12, lineHeight: 17 }}>You've trained 3+ sessions per week for 3 consecutive weeks. A lighter week now will improve long-term progress and reduce injury risk.</Text>
                  <Text style={{ color: MUTED, fontSize: 11, marginTop: 6, fontWeight: "700" }}>Tap to dismiss for this week</Text>
                </View>
              </TouchableOpacity>
            )}

            {periodizationPhase && (
              <View style={{ backgroundColor: periodizationPhase.color + "12", borderWidth: 1, borderColor: periodizationPhase.color + "40", borderRadius: 14, padding: 14, marginBottom: 14 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8 }}>
                  <View style={{ backgroundColor: periodizationPhase.color + "25", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: periodizationPhase.color + "55" }}>
                    <Text style={{ color: periodizationPhase.color, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 }}>
                      Week {periodizationPhase.week} of 4 · {periodizationPhase.phase}
                    </Text>
                  </View>
                  <Text style={{ color: periodizationPhase.color, fontSize: 12, fontWeight: "800" }}>{periodizationPhase.rpeTarget}</Text>
                </View>
                <Text style={{ color: TEXT, fontSize: 13, fontWeight: "800", marginBottom: 4 }}>{periodizationPhase.headline}</Text>
                <Text style={{ color: MUTED, fontSize: 12, lineHeight: 17 }}>{periodizationPhase.detail}</Text>
              </View>
            )}

            {/* AI coach brief — personalised from log + plan */}
            <CoachBriefCard
              kicker="Kirox coach · train"
              title={coachBrief.headline}
              body={coachBrief.body}
              color={PRIMARY}
              actions={[
                ...(activeSession
                  ? [{ label: "Start session", primary: true, onPress: () => onStartWorkout(activeSession) }]
                  : []),
                {
                  label: "Live Coach",
                  onPress: async () => {
                    // Prefer existing in-progress workout so we don't wipe logged sets.
                    if (resumeMeta) {
                      router.push("/livecoach");
                      return;
                    }
                    // Stage today's planned session so Live Coach has exercises/sets.
                    if (activeSession && typeof onStartWorkout === "function") {
                      try {
                        await Promise.resolve(onStartWorkout(activeSession));
                      } catch {}
                      router.push("/livecoach");
                      return;
                    }
                    router.push({
                      pathname: "/(tabs)/workout",
                      params: {
                        stagePlan: "1",
                        openLiveCoach: "1",
                        t: String(Date.now()),
                      },
                    });
                  },
                },
                ...(typeof onTrackCardio === "function"
                  ? [{ label: "Cardio", onPress: onTrackCardio }]
                  : []),
              ]}
            />

            <TouchableOpacity
              style={styles.injuryToggle}
              onPress={() => setInjuriesOpen(o => !o)}
              activeOpacity={0.8}
            >
              <Text style={styles.injuryToggleText}>
                🩹 Injuries & Limitations {injuries.length > 0 ? `(${injuries.length})` : ""}
              </Text>
              <Text style={styles.injuryToggleArrow}>{injuriesOpen ? "▲" : "▼"}</Text>
            </TouchableOpacity>

            {injuriesOpen && (
              <View style={styles.injuryCard}>
                {injuries.length === 0 ? (
                  <Text style={styles.injuryEmpty}>No injuries logged. Add any limitations below.</Text>
                ) : (
                  injuries.map(inj => (
                    <View key={inj.id} style={styles.injuryRow}>
                      <Text style={styles.injuryLabel}>{inj.label}</Text>
                      <TouchableOpacity onPress={() => handleRemoveInjury(inj.id)}>
                        <Text style={styles.injuryRemove}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ))
                )}
                <View style={styles.injuryInputRow}>
                  <TextInput
                    style={styles.injuryInput}
                    value={injuryInput}
                    onChangeText={setInjuryInput}
                    placeholder="e.g. Left knee, Lower back…"
                    placeholderTextColor={MUTED}
                    returnKeyType="done"
                    onSubmitEditing={handleAddInjury}
                  />
                  <TouchableOpacity style={styles.injuryAddBtn} onPress={handleAddInjury}>
                    <Text style={styles.injuryAddBtnText}>Add</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {(() => {
              const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
              const weekStart = new Date();
              weekStart.setDate(weekStart.getDate() - weekStart.getDay());
              weekStart.setHours(0, 0, 0, 0);
              const loggedDays = new Set(
                (Array.isArray(log) ? log : []).filter(e => {
                  const t = e?.finishedAt ? new Date(e.finishedAt).getTime() : 0;
                  return t >= weekStart.getTime();
                }).map(e => e?.dateKey || e?.finishedAt?.slice(0, 10) || '')
              );
              return (
                <View style={{ marginBottom: 14 }}>
                  <View style={{ flexDirection: 'row', gap: 4, marginBottom: 6 }}>
                    {DOW.map((label, i) => {
                      const d = new Date(weekStart);
                      d.setDate(d.getDate() + i);
                      const dk = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
                      const isToday = i === todayDow;
                      const isSelected = i === activeDow;
                      const logged = loggedDays.has(dk);
                      const planned = plan?.sessions?.some(s => s.weekday === i);
                      const isPast = d < new Date(new Date().setHours(0,0,0,0));
                      return (
                        <TouchableOpacity key={i} onPress={() => setSelectedDow(i === todayDow && selectedDow === null ? null : i === todayDow ? null : i)} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                          <Text style={{ color: isSelected ? TEXT : MUTED, fontSize: 10, fontWeight: '800' }}>{label}</Text>
                          <View style={{
                            width: 30, height: 30, borderRadius: 15,
                            backgroundColor: logged ? GREEN : isSelected ? PRIMARY + '33' : planned && !isPast ? PRIMARY + '18' : 'transparent',
                            borderWidth: isSelected ? 2 : 1.5,
                            borderColor: logged ? GREEN : isSelected ? PRIMARY : isToday ? PRIMARY + '66' : BORDER,
                            alignItems: 'center', justifyContent: 'center',
                          }}>
                            {logged && <Text style={{ color: '#fff', fontSize: 12, fontWeight: '900' }}>✓</Text>}
                            {!logged && planned && <Text style={{ color: isSelected ? PRIMARY : MUTED, fontSize: 10 }}>·</Text>}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {selectedDow !== null && selectedDow !== todayDow && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: PRIMARY + '14', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 }}>
                      <Text style={{ color: PRIMARY, fontSize: 12, fontWeight: '800', flex: 1 }}>
                        {DOW_LABELS[selectedDow]}'s session — tap today to return
                      </Text>
                      <TouchableOpacity onPress={() => setSelectedDow(null)}>
                        <Text style={{ color: PRIMARY, fontSize: 14, fontWeight: '900' }}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            })()}

            {plan?.sessions?.length > 0 && (() => {
              const thisWeekStart = new Date();
              thisWeekStart.setDate(thisWeekStart.getDate() - thisWeekStart.getDay());
              thisWeekStart.setHours(0,0,0,0);
              const plannedThisWeek = plan.sessions.filter(s => {
                const d = new Date(thisWeekStart);
                d.setDate(d.getDate() + s.weekday);
                return d <= new Date();
              }).length;
              const doneThisWeek = new Set(
                (Array.isArray(log) ? log : []).filter(e => {
                  const t = e?.finishedAt ? new Date(e.finishedAt).getTime() : 0;
                  return t >= thisWeekStart.getTime();
                }).map(e => e?.dateKey || e?.finishedAt?.slice(0,10) || '')
              ).size;
              if (!plannedThisWeek) return null;
              const pct = Math.round(doneThisWeek / plannedThisWeek * 100);
              const color = pct >= 100 ? GREEN : pct >= 50 ? AMBER : MUTED;
              return (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14, paddingHorizontal: 2 }}>
                  <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: BORDER }}>
                    <View style={{ width: `${Math.min(100, pct)}%`, height: '100%', backgroundColor: color, borderRadius: 2 }} />
                  </View>
                  <Text style={{ color, fontSize: 12, fontWeight: '800' }}>{doneThisWeek}/{plannedThisWeek} sessions</Text>
                </View>
              );
            })()}

            {(() => {
              const thisWeekStart = new Date();
              thisWeekStart.setDate(thisWeekStart.getDate() - thisWeekStart.getDay());
              thisWeekStart.setHours(0, 0, 0, 0);
              const muscleMap = {};
              const GROUP_COLORS = {
                'Chest': '#3b82f6', 'Back': '#10b981', 'Shoulders': '#f59e0b',
                'Biceps': '#ec4899', 'Triceps': '#f43f5e', 'Core': '#06b6d4',
                'Legs - Quads': '#8b5cf6', 'Legs - Hamstrings': '#7c3aed',
                'Legs - Glutes': '#a78bfa', 'Legs - Calves': '#c4b5fd',
                'Conditioning': '#ef4444', 'Isometric / Rehab': '#94a3b8',
              };
              (Array.isArray(log) ? log : []).forEach(entry => {
                const t = entry?.finishedAt ? new Date(entry.finishedAt).getTime() : 0;
                if (t < thisWeekStart.getTime()) return;
                (entry?.session?.exercises || []).forEach(ex => {
                  const group = String(ex?.group || '').trim();
                  if (!group) return;
                  const doneMap = entry?.done?.[ex?.id] || {};
                  const sets = entry?.sessionEdits?.[ex?.id]?.sets || ex?.sets || [];
                  const doneSets = sets.filter((_, i) => doneMap[i]).length;
                  if (doneSets > 0) muscleMap[group] = (muscleMap[group] || 0) + doneSets;
                });
              });
              const groups = Object.entries(muscleMap).sort((a, b) => b[1] - a[1]);
              if (!groups.length) return null;
              return (
                <View style={{ marginBottom: 14 }}>
                  <Text style={{ color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>Muscles This Week</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {groups.map(([group, sets]) => {
                      const color = GROUP_COLORS[group] || PRIMARY;
                      return (
                        <View key={group} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: color + '18', borderWidth: 1, borderColor: color + '44', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 }}>
                          <Text style={{ color, fontSize: 11, fontWeight: '900' }}>{group}</Text>
                          <Text style={{ color: color + 'aa', fontSize: 10, fontWeight: '700' }}>{sets}s</Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })()}

            {!plan ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyIcon}>💪</Text>
                <Text style={styles.emptyTitle}>No program set up</Text>
                <Text style={styles.emptyHint}>
                  Set up or rebuild your program from Settings, then come back here to train.
                </Text>
              </View>
            ) : activeSession ? (
              <>
                <View style={styles.heroCard}>
                  <View style={styles.heroBadge}>
                    <Text style={styles.heroBadgeText}>TODAY&apos;S WORKOUT</Text>
                  </View>

                  {!plan?.sessions?.find((s) => s.weekday === todayDow) && (
                    <Text style={styles.fallbackNote}>No session scheduled today — showing {activeSession.label}</Text>
                  )}

                  <Text style={styles.heroName}>{activeSession.label}</Text>
                  {activeSession.focus ? (
                    <Text style={styles.heroFocus}>{activeSession.focus}</Text>
                  ) : null}
                  <Text style={styles.heroSub}>
                    {activeSession.exercises?.length || 0} exercises
                    {lastLog ? `  ·  Last: ${daysSince(lastLog.finishedAt)}` : "  ·  First run"}
                  </Text>

                  {lastLog && (
                    <View style={styles.lastSessionRow}>
                      <Text style={styles.lastSessionLabel}>📊 Last session:</Text>
                      <Text style={styles.lastSessionValue}>
                        {hhmmss(
                          (new Date(lastLog.finishedAt) - new Date(lastLog.startedAt)) / 1000
                        )}
                        {Object.keys(lastLog.done || {}).length > 0
                          ? `  ·  ${Object.values(lastLog.done).reduce(
                              (a, d) => a + Object.keys(d || {}).length,
                              0
                            )} sets`
                          : ""}
                      </Text>
                    </View>
                  )}

                  <View style={[styles.momentumCard, { paddingBottom: 4 }]}>
                    <Text style={styles.momentumTitle}>Muscles Trained This Week</Text>
                    <MuscleMapSvg
                      muscleGroupSets={muscleGroupSets}
                      sex={profile?.sex?.toLowerCase() === "female" ? "female" : "male"}
                    />
                  </View>

                  {muscleVolumeReport?.hasData && (
                    <View style={styles.momentumCard}>
                      <Text style={styles.momentumTitle}>Weekly Sets per Muscle</Text>
                      <MuscleVolumeCard report={muscleVolumeReport} />
                    </View>
                  )}

                  {deloadRecommended && !deloadDismissed && (
                    <View style={[styles.momentumCard, { borderColor: AMBER + "55", borderWidth: 1 }]}>
                      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
                        <Text style={{ fontSize: 22 }}>🔄</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.momentumTitle, { color: AMBER }]}>Deload week suggested</Text>
                          <Text style={{ color: MUTED, fontSize: 13, lineHeight: 19, marginTop: 4 }}>
                            You have trained 3+ sessions per week for the last 3 weeks. A lighter week now will boost recovery and long-term progress.
                          </Text>
                        </View>
                        <TouchableOpacity onPress={async () => {
                          await AsyncStorage.setItem("kirox_deload_dismissed_v1", String(Date.now()));
                          setDeloadDismissed(true);
                        }}>
                          <Text style={{ color: MUTED, fontSize: 18, padding: 4 }}>✕</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {trendHighlights.length ? (
                    <View style={styles.momentumCard}>
                      <Text style={styles.momentumTitle}>Momentum</Text>
                      {trendHighlights.map((item) => (
                        <View key={item.name} style={styles.momentumRow}>
                          <View style={{ flex: 1, paddingRight: 10 }}>
                            <Text style={styles.momentumName}>{item.name}</Text>
                            <Text style={styles.momentumSub}>{item.summary}</Text>
                          </View>
                          <Text
                            style={[
                              styles.momentumDelta,
                              item.direction === "up"
                                ? { color: GREEN }
                                : item.direction === "down"
                                ? { color: AMBER }
                                : { color: MUTED },
                            ]}
                          >
                            {item.direction === "up"
                              ? `↑ ${item.deltaPct}%`
                              : item.direction === "down"
                              ? `↓ ${item.deltaPct}%`
                              : "→ steady"}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {coachBrief.progressionCount > 0 && (
                    <View style={[styles.momentumCard, { borderColor: GREEN + "55", borderWidth: 1, marginBottom: 12 }]}>
                      <Text style={[styles.momentumTitle, { color: GREEN }]}>Progression applied</Text>
                      {(coachBrief.loadHints || [])
                        .filter((h) => h.note)
                        .slice(0, 4)
                        .map((h) => (
                          <View key={h.name} style={styles.momentumRow}>
                            <View style={{ flex: 1, paddingRight: 10 }}>
                              <Text style={styles.momentumName}>{h.name}</Text>
                              <Text style={styles.momentumSub}>{h.note}</Text>
                            </View>
                            {!!h.weight && (
                              <Text style={[styles.momentumDelta, { color: GREEN }]}>{h.weight}kg</Text>
                            )}
                          </View>
                        ))}
                    </View>
                  )}

                  <View style={styles.exercisePreview}>
                    {(activeSession.exercises || []).slice(0, 5).map((ex, i) => {
                      const firstSet = Array.isArray(ex?.sets) ? ex.sets[0] : null;
                      const weight = String(firstSet?.weight || firstSet?.completedWeight || "").trim();
                      const reps = String(firstSet?.reps || firstSet?.targetReps || "").trim();
                      return (
                        <View key={i} style={styles.previewRow}>
                          <Text style={styles.previewNum}>{i + 1}</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.previewName}>{ex.name}</Text>
                            {!!ex.group && <Text style={styles.previewGroup}>{ex.group}</Text>}
                            {!!ex.progressionNote && (
                              <Text style={{ color: GREEN, fontSize: 11, fontWeight: "700", marginTop: 2 }}>
                                {ex.progressionNote}
                              </Text>
                            )}
                          </View>
                          <View style={{ alignItems: "flex-end" }}>
                            <Text style={styles.previewSets}>{ex.sets?.length || "—"} sets</Text>
                            {(weight || reps) ? (
                              <Text style={{ color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 2 }}>
                                {[weight ? `${weight}kg` : null, reps || null].filter(Boolean).join(" · ")}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      );
                    })}

                    {(activeSession.exercises?.length || 0) > 5 && (
                      <Text style={styles.previewMore}>
                        +{activeSession.exercises.length - 5} more exercises
                      </Text>
                    )}
                  </View>

                  <View style={styles.startRow}>
                    <TouchableOpacity
                      style={[styles.startBtn, { flex: 1.4, marginTop: 0 }]}
                      onPress={() => onStartWorkout(activeSession)}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.startBtnText}>▶ START</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.liveCoachBtn}
                      onPress={async () => {
                        try {
                          await Promise.resolve(onStartWorkout(activeSession));
                        } catch {}
                        router.push("/livecoach");
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.liveCoachBtnText}>🎙 Live Coach</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity style={styles.previewBtn} onPress={() => openPreview(activeSession)}>
                    <Text style={styles.previewBtnText}>See full session and exercise guides</Text>
                  </TouchableOpacity>
                </View>

                {plan?.sessions?.length > 0 && (
                  <>
                    <TouchableOpacity
                      style={styles.injuryToggle}
                      onPress={() => setRemindersOpen(o => !o)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.injuryToggleText}>
                        🔔 Workout Reminders {Object.keys(reminderIds).length > 0 ? `(${Object.keys(reminderIds).length} active)` : ""}
                      </Text>
                      <Text style={styles.injuryToggleArrow}>{remindersOpen ? "▲" : "▼"}</Text>
                    </TouchableOpacity>
                    {remindersOpen && (
                      <View style={[styles.injuryCard, { marginBottom: 14 }]}>
                        <Text style={styles.injuryEmpty}>Tap a session to toggle a weekly reminder at 5 PM.</Text>
                        {plan.sessions.map(session => {
                          const active = !!reminderIds[session.id];
                          return (
                            <TouchableOpacity key={session.id} style={styles.injuryRow} onPress={() => handleToggleReminder(session)}>
                              <Text style={[styles.injuryLabel, active && { color: AMBER }]}>
                                {DOW_LABELS[session.weekday] || "—"} · {session.label}
                              </Text>
                              <Text style={{ color: active ? AMBER : MUTED, fontSize: 18 }}>{active ? "🔔" : "🔕"}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </>
                )}

                {plan?.sessions?.length > 1 && (
                  <>
                    <Text style={styles.sectionLabel}>OTHER SESSIONS</Text>
                    {(plan.sessions || [])
                      .filter((s) => s.id !== activeSession?.id)
                      .map((session) => (
                        <TouchableOpacity
                          key={session.id}
                          style={styles.sessionRow}
                          onPress={() => openPreview(session)}
                          activeOpacity={0.75}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.sessionRowName}>{session.label}</Text>
                            <Text style={styles.sessionRowSub}>
                              {WEEKDAYS[session.weekday] || "Flexible"} · {session.exercises?.length || 0} exercises
                            </Text>
                          </View>
                          <Text style={styles.sessionRowArrow}>›</Text>
                        </TouchableOpacity>
                      ))}
                  </>
                )}
              </>
            ) : (
              <View style={styles.restCard}>
                <Text style={styles.restIcon}>😴</Text>
                <Text style={styles.restTitle}>Rest Day</Text>
                <Text style={styles.restHint}>
                  No session is scheduled for today. Recovery still counts.
                </Text>
                {plan?.sessions?.length > 0 && (
                  <TouchableOpacity
                    style={styles.doAnywayBtn}
                    onPress={() => openPreview(plan.sessions[0])}
                  >
                    <Text style={styles.doAnywayText}>Browse next session →</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

          {trendHighlights.length > 0 && (
            <View style={{ marginTop: 6 }}>
              <Text style={[styles.sectionLabel, { marginBottom: 10 }]}>EXERCISE TRENDS</Text>
              {trendHighlights.map((t) => {
                const color = t.direction === "up" ? GREEN : t.direction === "down" ? AMBER : MUTED;
                const arrow = t.direction === "up" ? "↑" : t.direction === "down" ? "↓" : "→";
                return (
                  <View key={t.name} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: BORDER }}>
                    <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: color + "22", alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color, fontSize: 14, fontWeight: "900" }}>{arrow}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: TEXT, fontSize: 13, fontWeight: "800" }}>{t.name}</Text>
                      <Text style={{ color: MUTED, fontSize: 11 }}>{t.summary}</Text>
                    </View>
                    {t.deltaPct > 0 && (
                      <Text style={{ color, fontSize: 12, fontWeight: "900" }}>
                        {t.direction === "up" ? "+" : "-"}{t.deltaPct}%
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          </>
        )}

        {activeTab === "templates" && (
          <>
            {templates.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyIcon}>📋</Text>
                <Text style={styles.emptyTitle}>No templates saved</Text>
                <Text style={styles.emptyHint}>
                  Open any session preview and tap "Save as Template" to store it for quick reuse.
                </Text>
              </View>
            ) : (
              templates.map(tmpl => (
                <View key={tmpl.id} style={styles.historyCard}>
                  <View style={styles.historyTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.historyTitle}>{tmpl.name}</Text>
                      <Text style={styles.historyDate}>
                        {tmpl.exercises?.length || 0} exercises
                        {tmpl.focusGroups?.length ? `  ·  ${tmpl.focusGroups.join(', ')}` : ''}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.repeatBtn}
                      onPress={() => {
                        const fakeSession = { id: tmpl.id, label: tmpl.name, exercises: tmpl.exercises, focusGroups: tmpl.focusGroups };
                        openPreview(fakeSession);
                      }}
                    >
                      <Text style={styles.repeatBtnText}>▶ Start</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.historyStats}>
                    {(tmpl.exercises || []).slice(0, 3).map((ex, i) => (
                      <View key={i} style={[styles.statChip, { alignItems: 'flex-start' }]}>
                        <Text style={[styles.statChipVal, { fontSize: 13 }]} numberOfLines={1}>{ex.name}</Text>
                        <Text style={styles.statChipLabel}>{ex.group || '—'}</Text>
                      </View>
                    ))}
                  </View>
                  <TouchableOpacity
                    style={{ alignItems: 'center', paddingTop: 12 }}
                    onPress={() => handleDeleteTemplate(tmpl.id)}
                  >
                    <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '700' }}>Delete Template</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </>
        )}

        {activeTab === "history" && (
          <>
            {weeklyVolume.some((w) => w.volume > 0) && (() => {
              const maxVol = Math.max(...weeklyVolume.map((w) => w.volume), 1);
              return (
                <View style={[styles.historyCard, { marginBottom: 16 }]}>
                  <View style={styles.volTitleRow}>
                    <Text style={styles.momentumTitle}>Weekly Training Volume</Text>
                    {(() => {
                      const prev = weeklyVolume.length >= 3 ? weeklyVolume[weeklyVolume.length - 3] : null;
                      const last = weeklyVolume.length >= 2 ? weeklyVolume[weeklyVolume.length - 2] : null;
                      if (!prev || !last || prev.volume === 0 || last.volume === 0) return null;
                      const pct = Math.round(((last.volume - prev.volume) / prev.volume) * 100);
                      const up = pct >= 0;
                      return (
                        <View style={[styles.volTrendPill, { backgroundColor: (up ? GREEN : "#ef4444") + "22", borderColor: (up ? GREEN : "#ef4444") + "55" }]}>
                          <Text style={[styles.volTrendText, { color: up ? GREEN : "#ef4444" }]}>{up ? "↑" : "↓"} {Math.abs(pct)}%</Text>
                        </View>
                      );
                    })()}
                  </View>
                  <Text style={[styles.historyDate, { marginBottom: 12 }]}>Total kg lifted per week (sets × reps × weight)</Text>
                  <View style={styles.volChartRow}>
                    {weeklyVolume.map((week) => {
                      const barPct = maxVol > 0 ? week.volume / maxVol : 0;
                      const barH = Math.max(4, Math.round(barPct * 72));
                      return (
                        <View key={week.label} style={styles.volBarWrap}>
                          <Text style={styles.volBarVal}>
                            {week.volume >= 1000 ? `${(week.volume / 1000).toFixed(1)}k` : week.volume > 0 ? String(Math.round(week.volume)) : ""}
                          </Text>
                          <View style={styles.volBarTrack}>
                            <View style={[
                              styles.volBarFill,
                              { height: barH, backgroundColor: week.isCurrentWeek ? GREEN : PRIMARY + "99" }
                            ]} />
                          </View>
                          <Text style={[styles.volBarLabel, week.isCurrentWeek && { color: GREEN }]}>
                            {week.isCurrentWeek ? "Now" : week.label.split(" ")[0]}
                          </Text>
                          {week.sessions > 0 && (
                            <Text style={styles.volBarSessions}>{week.sessions}s</Text>
                          )}
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })()}

            {log.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyIcon}>📋</Text>
                <Text style={styles.emptyTitle}>No sessions logged yet</Text>
                <Text style={styles.emptyHint}>
                  Finish an active workout and it will land here.
                </Text>
              </View>
            ) : (
              log.map((entry, i) => {
                const duration =
                  entry.startedAt && entry.finishedAt
                    ? (new Date(entry.finishedAt) - new Date(entry.startedAt)) / 1000
                    : null;

                const setsTotal = Object.values(entry.done || {}).reduce(
                  (a, d) => a + Object.keys(d || {}).length,
                  0
                );

                return (
                  <TouchableOpacity key={entry.id || i} style={styles.historyCard} onPress={() => setDetailEntry(entry)} activeOpacity={0.85}>
                    <View style={styles.historyTop}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.historyTitle}>
                          {entry.title || entry.session?.label || "Workout"}
                        </Text>
                        <Text style={styles.historyDate}>{daysSince(entry.finishedAt)}</Text>
                      </View>
                      {entry.session ? (
                        <TouchableOpacity
                          style={styles.repeatBtn}
                          onPress={() => onStartWorkout(entry.session)}
                        >
                          <Text style={styles.repeatBtnText}>↻ Repeat</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>

                    <View style={styles.historyStats}>
                      {duration ? <StatChip label="Duration" value={hhmmss(duration)} /> : null}
                      <StatChip label="Sets" value={setsTotal || "—"} />
                      <StatChip
                        label="Exercises"
                        value={entry.session?.exercises?.length || "—"}
                      />
                      {(() => {
                        const kcal = estimateSessionKcal(entry, profile?.weight ? Number(profile.weight) : 80);
                        return kcal ? <StatChip label="~kcal" value={kcal} /> : null;
                      })()}
                    </View>

                    {entry.coachSummary ? (
                      <Text style={styles.historySummary}>{entry.coachSummary}</Text>
                    ) : null}

                    {entry.notes ? (
                      <Text style={styles.historyNotes}>{'\u201C'}{entry.notes}{'\u201D'}</Text>
                    ) : null}
                    <Text style={{ color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 8 }}>Tap to see full breakdown</Text>
                  </TouchableOpacity>
                );
              })
            )}
          </>
        )}

        {activeTab === "records" && (
          <>
            {personalRecords.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyIcon}>🏆</Text>
                <Text style={styles.emptyTitle}>No records yet</Text>
                <Text style={styles.emptyHint}>
                  Complete workouts and your all-time bests will appear here — one record per exercise.
                </Text>
              </View>
            ) : (
              <>
                <Text style={[styles.sectionLabel, { marginBottom: 12 }]}>
                  {personalRecords.length} exercise{personalRecords.length !== 1 ? "s" : ""} tracked
                </Text>
                {personalRecords.map((rec) => {
                  const history = buildExerciseHistory(log, rec.name);
                  const maxW = history.length ? Math.max(...history.map(h => h.weight)) : rec.weight;
                  const minW = history.length ? Math.min(...history.map(h => h.weight)) : rec.weight;
                  const range = maxW - minW || 1;
                  const est1RM = rec.reps === 1 ? rec.weight : Math.round(rec.weight * (1 + rec.reps / 30));
                  const bw = Number(profile?.weight || profile?.weightKg || 80);
                  const sex = profile?.sex || "male";
                  const standard = getStrengthLevel(rec.name, est1RM, bw, sex);
                  const lvlColor = standard ? getLevelColor(standard.level) : PRIMARY;
                  const lvlEmoji = standard ? getLevelEmoji(standard.level) : "";

                  return (
                    <View key={rec.name} style={[styles.recordRow, { flexDirection: 'column', alignItems: 'stretch', gap: 8 }]}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.recordName}>{rec.name}</Text>
                          {rec.date ? <Text style={styles.recordDate}>Set {daysSince(rec.date + "T00:00:00")}</Text> : null}
                        </View>
                        <View style={styles.recordBadge}>
                          <Text style={styles.recordKg}>{rec.weight}<Text style={styles.recordUnit}>kg</Text></Text>
                          <Text style={styles.recordReps}>× {rec.reps} · ~{est1RM}kg 1RM</Text>
                        </View>
                      </View>

                      {standard && (
                        <View style={{ gap: 6 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={{ fontSize: 14 }}>{lvlEmoji}</Text>
                              <Text style={{ color: lvlColor, fontSize: 13, fontWeight: '900' }}>{standard.level}</Text>
                              {standard.bodyweightRatio > 0 && (
                                <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>· {standard.bodyweightRatio}× BW</Text>
                              )}
                            </View>
                            {standard.nextLevel && (
                              <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>
                                +{standard.kgToNextLevel}kg → {standard.nextLevel}
                              </Text>
                            )}
                          </View>

                          <View style={{ height: 6, backgroundColor: BG, borderRadius: 3, overflow: 'hidden', flexDirection: 'row' }}>
                            {standard.thresholds.map((thresh, ti) => {
                              const isReached = est1RM >= thresh;
                              const segColor = getLevelColor(standard.levels[ti]);
                              return (
                                <View
                                  key={ti}
                                  style={{
                                    flex: 1,
                                    height: 6,
                                    backgroundColor: isReached ? segColor : segColor + "30",
                                    borderRadius: 1,
                                    marginRight: ti < standard.thresholds.length - 1 ? 2 : 0,
                                  }}
                                />
                              );
                            })}
                          </View>

                          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                            {standard.thresholds.slice(0, 6).map((thresh, ti) => (
                              <Text key={ti} style={{ color: est1RM >= thresh ? getLevelColor(standard.levels[ti]) : MUTED, fontSize: 9, fontWeight: '800' }}>
                                {thresh}kg
                              </Text>
                            ))}
                          </View>

                          {standard.worldRecord && (
                            <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700' }}>
                              Ref benchmark: {standard.worldRecord}
                            </Text>
                          )}
                        </View>
                      )}

                      {history.length >= 3 && (
                        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 28 }}>
                          {history.slice(-10).map((h, i) => {
                            const pct = (h.weight - minW) / range;
                            const isLast = i === Math.min(history.length, 10) - 1;
                            return (
                              <View key={i} style={{ flex: 1, height: Math.max(4, Math.round(4 + pct * 22)), backgroundColor: isLast ? GREEN : PRIMARY + "88", borderRadius: 2 }} />
                            );
                          })}
                          <Text style={{ color: MUTED, fontSize: 9, alignSelf: 'flex-end', marginLeft: 4 }}>{history.length} sessions</Text>
                        </View>
                      )}
                    </View>
                  );
                })}
              </>
            )}
          </>
        )}

      </ScrollView>

      <Modal visible={!!swapModal} transparent animationType="slide" onRequestClose={() => setSwapModal(null)}>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.modalTitle}>Swap Exercise</Text>
                <Text style={styles.modalSub}>{swapModal?.ex?.group}</Text>
              </View>
              <TouchableOpacity onPress={() => setSwapModal(null)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 430 }}>
              {(swapModal?.options || []).map((opt, i) => {
                const isActive = opt.name === swapModal?.ex?.name;
                return (
                  <TouchableOpacity
                    key={i}
                    style={[styles.swapOption, isActive && styles.swapOptionActive]}
                    onPress={() => applySwap(opt)}
                    activeOpacity={0.75}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.swapOptionName, isActive && { color: PRIMARY }]}>{opt.name}</Text>
                      <Text style={styles.swapOptionMeta}>{opt.equipment?.join(", ")}</Text>
                    </View>
                    {isActive && <Text style={{ color: PRIMARY, fontSize: 13, fontWeight: "700" }}>current</Text>}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal visible={previewOpen} transparent animationType="slide" onRequestClose={() => setPreviewOpen(false)}>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.modalTitle}>{previewSession?.label}</Text>
                {!!previewSession?.focus && (
                  <Text style={styles.modalSub}>{previewSession.focus}</Text>
                )}
              </View>
              <TouchableOpacity onPress={() => setPreviewOpen(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 430 }}>
              {getEffectiveExercises().map((ex, i) => (
                <View key={i} style={styles.modalExRow}>
                  <Text style={styles.modalExNum}>{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.modalExName}>{ex.name}</Text>
                    <Text style={styles.modalExSets}>
                      {ex.sets?.length || "—"} sets · {ex.sets?.[0]?.reps || "—"} reps · {ex.sets?.[0]?.rest || 90}s rest
                    </Text>
                    {!!ex.group && <Text style={styles.modalExGroup}>{ex.group}</Text>}
                    {sessionSwaps[i] && <Text style={styles.modalExSwapped}>⇄ Swapped</Text>}
                  </View>
                  <View style={{ gap: 6 }}>
                    <TouchableOpacity style={styles.modalGuideBtn} onPress={() => openGuide(ex)}>
                      <Text style={styles.modalGuideBtnText}>Guide</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.modalSwapBtn} onPress={() => openSwap(ex, i)}>
                      <Text style={styles.modalSwapBtnText}>⇄ Swap</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </ScrollView>

            <TouchableOpacity
              style={styles.modalStartBtn}
              onPress={() => {
                setPreviewOpen(false);
                const effective = getEffectiveExercises();
                const sessionToStart = Object.keys(sessionSwaps).length > 0
                  ? { ...previewSession, exercises: effective }
                  : previewSession;
                onStartWorkout(sessionToStart);
              }}
            >
              <Text style={styles.modalStartBtnText}>▶ Start This Workout</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ alignItems: 'center', paddingTop: 14 }}
              onPress={() => {
                setPreviewOpen(false);
                const effective = getEffectiveExercises();
                const src = Object.keys(sessionSwaps).length > 0
                  ? { ...previewSession, exercises: effective }
                  : previewSession;
                openSaveTemplate(src);
              }}
            >
              <Text style={{ color: PRIMARY, fontSize: 14, fontWeight: '700' }}>💾 Save as Template</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={!!detailEntry} transparent animationType="slide" onRequestClose={() => setDetailEntry(null)}>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.modalTitle}>{detailEntry?.title || detailEntry?.session?.label || "Workout"}</Text>
                <Text style={styles.modalSub}>{daysSince(detailEntry?.finishedAt)}</Text>
              </View>
              <TouchableOpacity onPress={() => setDetailEntry(null)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 460 }}>
              {(detailEntry?.session?.exercises || []).map((ex, ei) => {
                const sets = getEntrySets(detailEntry, ex);
                const doneMap = detailEntry?.done?.[ex?.id] || {};
                const editedSets = detailEntry?.sessionEdits?.[ex?.id]?.sets;
                const actualSets = Array.isArray(editedSets) && editedSets.length ? editedSets : sets;
                const doneSets = actualSets.filter((_, i) => doneMap[i]);
                if (!doneSets.length) return null;
                return (
                  <View key={ex.id || ei} style={{ marginBottom: 14 }}>
                    <Text style={[styles.modalExName, { marginBottom: 6 }]}>{ex.name}</Text>
                    {doneSets.map((set, si) => (
                      <View key={si} style={{ flexDirection: "row", gap: 8, marginBottom: 3, paddingLeft: 8 }}>
                        <Text style={{ color: MUTED, fontSize: 12, width: 20 }}>{si + 1}.</Text>
                        <Text style={{ color: TEXT, fontSize: 13, fontWeight: "700" }}>
                          {num(set.weight) ? `${num(set.weight)}kg` : "BW"}
                          {set.reps ? ` × ${set.reps}` : ""}
                        </Text>
                        {set.rest ? <Text style={{ color: MUTED, fontSize: 12 }}>{set.rest}s rest</Text> : null}
                      </View>
                    ))}
                  </View>
                );
              })}
            </ScrollView>
            {detailEntry?.session && (
              <TouchableOpacity
                style={[styles.startBtn, { marginTop: 12 }]}
                onPress={() => { setDetailEntry(null); onStartWorkout(detailEntry.session); }}
              >
                <Text style={styles.startBtnText}>↻ Repeat this workout</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={saveTemplateOpen} transparent animationType="fade" onRequestClose={() => setSaveTemplateOpen(false)}>
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { paddingBottom: 28 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Save Template</Text>
              <TouchableOpacity onPress={() => setSaveTemplateOpen(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.injuryInput}
              value={templateName}
              onChangeText={setTemplateName}
              placeholder="Template name…"
              placeholderTextColor={MUTED}
              returnKeyType="done"
              onSubmitEditing={handleSaveTemplate}
              autoFocus
            />
            <TouchableOpacity style={[styles.startBtn, { marginTop: 16, paddingVertical: 16 }]} onPress={handleSaveTemplate}>
              <Text style={styles.startBtnText}>Save</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function StatChip({ label, value }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.cardInner, padding: 12, borderRadius: 10, alignItems: "center" }}>
      <Text style={{ color: theme.text, fontWeight: "900", fontSize: 16 }}>{value}</Text>
      <Text style={{ color: theme.muted, fontSize: 11, fontWeight: "700", marginTop: 2 }}>{label}</Text>
    </View>
  );
}
