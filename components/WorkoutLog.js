import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useTheme } from "../contexts/ThemeContext";
import { rpeSessionSummary } from "../lib/adaptiveCoach";
import WorkoutProgressCharts from "./WorkoutProgressCharts";
import {
  loadActiveWorkout,
  loadWorkoutLog,
  loadWorkoutPlan,
  rescheduleWorkoutSession,
  stageSessionForActive,
  startActiveWorkoutFromLogEntry,
} from "./workoutStore";

// Semantic colours â€” fixed per purpose
const GREEN  = "#10b981";
const PURPLE = "#8b5cf6";
const AMBER  = "#f59e0b";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const cleanText = (v) => String(v ?? "").trim();

const formatDuration = (startIso, endIso) => {
  if (!startIso || !endIso) return "-";
  const s = Math.max(
    0,
    Math.floor((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000)
  );
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};

const estimate1RM = (weight, reps) => {
  const w = parseFloat(String(weight || "")) || 0;
  const r = parseInt(String(reps || "")) || 0;
  if (!w || r <= 0) return 0;
  if (r === 1) return w;
  return Math.round(w * (1 + r / 30));
};

const calcSessionVolume = (entry) => {
  const exercises = getSafeExercises(entry);
  return exercises.reduce((total, ex) => {
    const sets = getLoggedSets(entry, ex);
    return total + sets.reduce((sum, s) => {
      const w = parseFloat(String(s?.weight || "")) || 0;
      const r = parseInt(String(s?.reps || "")) || 0;
      return sum + w * r;
    }, 0);
  }, 0);
};

const calcExerciseVolume = (sets = []) =>
  sets.reduce((sum, s) => {
    const w = parseFloat(String(s?.weight || "")) || 0;
    const r = parseInt(String(s?.reps || "")) || 0;
    return sum + w * r;
  }, 0);

const daysAgo = (iso) => {
  if (!iso) return "-";
  const diff = Date.now() - new Date(iso).getTime();
  const d = Math.floor(diff / 86400000);
  if (d <= 0) return "Today";
  if (d === 1) return "Yesterday";
  return `${d} days ago`;
};

const buildGuideUrl = (exerciseName) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${exerciseName} exercise how to`
  )}`;


function getTrueDoneIndexes(doneMap = {}) {
  return Object.keys(doneMap)
    .filter((key) => !!doneMap[key])
    .map((key) => parseInt(key, 10))
    .filter((n) => Number.isFinite(n));
}

function getLoggedSets(entry, exercise) {
  if (!exercise) return [];
  const edited = entry?.sessionEdits?.[exercise.id]?.sets;
  const base = Array.isArray(edited) ? edited : exercise?.sets || [];
  const doneIndexes = getTrueDoneIndexes(entry?.done?.[exercise.id] || {});

  if (doneIndexes.length) {
    return doneIndexes.map((idx) => base[idx]).filter(Boolean);
  }

  return base;
}

function getSafeExercises(entry) {
  const raw = Array.isArray(entry?.session?.exercises) ? entry.session.exercises : [];
  return raw
    .filter(Boolean)
    .map((exercise, index) => ({
      ...exercise,
      id: cleanText(exercise?.id) || `ex_${index + 1}`,
      name: cleanText(exercise?.name) || `Exercise ${index + 1}`,
      group: cleanText(exercise?.group) || "General",
      sets: Array.isArray(exercise?.sets) ? exercise.sets : [],
    }));
}

function buildExerciseRecordMap(logs = []) {
  const map = {};

  (Array.isArray(logs) ? logs : []).forEach((entry) => {
    const exercises = getSafeExercises(entry);

    exercises.forEach((exercise) => {
      const name = cleanText(exercise?.name);
      if (!name) return;

      const key = name.toLowerCase();
      const sets = getLoggedSets(entry, exercise);
      const volume = sets.reduce((sum, s) => {
        const reps = parseInt(String(s?.reps || "").split("-")[0], 10);
        return sum + (Number(s?.weight || 0) || 0) * (Number.isFinite(reps) ? reps : 0);
      }, 0);

      const bestWeight = sets.reduce((max, s) => Math.max(max, Number(s?.weight || 0) || 0), 0);
      const bestReps = sets.reduce((max, s) => {
        const reps = parseInt(String(s?.reps || "").split("-")[0], 10);
        return Math.max(max, Number.isFinite(reps) ? reps : 0);
      }, 0);

      if (!map[key]) {
        map[key] = {
          name,
          appearances: 1,
          bestWeight,
          bestReps,
          bestVolume: volume,
          lastDate: entry?.finishedAt || entry?.startedAt || "",
          lastSets: sets,
          lastNotes: cleanText(entry?.notes),
        };
        return;
      }

      const current = map[key];
      current.appearances += 1;
      current.bestWeight = Math.max(current.bestWeight, bestWeight);
      current.bestReps = Math.max(current.bestReps, bestReps);
      current.bestVolume = Math.max(current.bestVolume, volume);

      const currentDate = new Date(current.lastDate || 0).getTime();
      const entryDate = new Date(entry?.finishedAt || entry?.startedAt || 0).getTime();
      if (entryDate > currentDate) {
        current.lastDate = entry?.finishedAt || entry?.startedAt || current.lastDate;
        current.lastSets = sets;
        current.lastNotes = cleanText(entry?.notes);
      }
    });
  });

  return map;
}


export default function WorkoutLog({
  onActiveWorkoutStarted,
  onOpenBuilder,
  isFocused,
}) {
  const [items, setItems] = useState([]);
  const [plan, setPlan] = useState(null);
  const [activeWorkout, setActiveWorkout] = useState(null);
  const [expandedId, setExpandedId] = useState("");
  const [rescheduleSession, setRescheduleSession] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [logTab, setLogTab] = useState("log"); // "log" | "progress"

  const { theme } = useTheme();

  const tabStyles = useMemo(() => StyleSheet.create({
    row: { flexDirection: "row", marginHorizontal: 14, marginTop: 10, marginBottom: 4, backgroundColor: theme.cardInner, borderRadius: 12, borderWidth: 1, borderColor: theme.border, padding: 4 },
    btn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: "center" },
    btnActive: { backgroundColor: theme.accent },
    txt: { color: theme.muted, fontWeight: "700", fontSize: 13 },
    txtActive: { color: "#fff", fontWeight: "900" },
  }), [theme]);

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.bg },
    topRow: { padding: 14, borderBottomWidth: 1, borderBottomColor: theme.border, flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: theme.cardInner, gap: 12 },
    title: { color: theme.text, fontWeight: "900", fontSize: 18 },
    sub: { color: theme.muted, marginTop: 4, fontWeight: "700", fontSize: 12 },
    topActions: { flexDirection: "row", gap: 10 },
    card: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 20, padding: 16, marginBottom: 14 },
    activeCard: { borderColor: "rgba(16,185,129,0.45)" },
    programHeader: { flexDirection: "row", alignItems: "flex-start", marginBottom: 12 },
    statusBadge: { backgroundColor: "rgba(245,158,11,0.15)", borderWidth: 1, borderColor: AMBER, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
    statusBadgeText: { color: AMBER, fontWeight: "900", fontSize: 11 },
    todayCard: { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 16, padding: 14, marginBottom: 12 },
    todayLabel: { color: theme.accent, fontWeight: "900", fontSize: 11, marginBottom: 6 },
    todayName: { color: theme.text, fontWeight: "900", fontSize: 18 },
    todayMeta: { color: theme.muted, marginTop: 4, fontWeight: "700" },
    startPlanBtn: { marginTop: 12, backgroundColor: GREEN, paddingVertical: 14, borderRadius: 12, alignItems: "center" },
    startPlanBtnText: { color: "#022c22", fontWeight: "900", fontSize: 14 },
    sectionMini: { color: theme.muted, fontSize: 11, fontWeight: "800", marginBottom: 8, marginTop: 2 },
    sessionRow: { flexDirection: "row", alignItems: "center", backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 14, padding: 12, marginBottom: 10 },
    sessionRowName: { color: theme.text, fontWeight: "800", fontSize: 14 },
    sessionRowSub: { color: theme.muted, marginTop: 3, fontSize: 12, fontWeight: "700" },
    smallStartBtn: { backgroundColor: theme.accent, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, marginLeft: 10 },
    smallStartBtnText: { color: "#fff", fontWeight: "900", fontSize: 12 },
    historyTop: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    cardTitle: { color: theme.text, fontWeight: "900", fontSize: 17 },
    muted: { color: theme.muted, marginTop: 6, fontWeight: "700" },
    metaLine: { color: theme.muted, marginTop: 4, fontWeight: "700", fontSize: 12 },
    noteCard: { backgroundColor: theme.cardInner, borderRadius: 12, borderWidth: 1, borderColor: theme.border, padding: 12, marginTop: 12 },
    noteText: { color: theme.text, fontSize: 13, lineHeight: 19 },
    ghostBtn: { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12 },
    ghostText: { color: theme.text, fontWeight: "900" },
    repeatBtn: { backgroundColor: theme.accent, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
    repeatBtnText: { color: "#fff", fontWeight: "900", fontSize: 13 },
    btnPrimary: { backgroundColor: theme.accent, paddingVertical: 12, borderRadius: 14, alignItems: "center", marginTop: 10 },
    btnPrimaryText: { color: "#fff", fontWeight: "900" },
    quickStats: { flexDirection: "row", gap: 10, marginTop: 12 },
    statChip: { flex: 1, backgroundColor: theme.cardInner, padding: 12, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: theme.border },
    statChipVal: { color: theme.text, fontWeight: "900", fontSize: 16 },
    statChipLabel: { color: theme.muted, fontSize: 11, fontWeight: "700", marginTop: 2 },
    expandBtn: { marginTop: 12, backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, paddingVertical: 12, borderRadius: 12, alignItems: "center" },
    expandBtnText: { color: theme.text, fontWeight: "800", fontSize: 13 },
    exerciseCard: { backgroundColor: theme.cardInner, borderRadius: 18, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: theme.border },
    exerciseHeader: { flexDirection: "row", alignItems: "flex-start", marginBottom: 8 },
    exerciseName: { color: theme.text, fontWeight: "900", fontSize: 15 },
    exerciseMeta: { color: theme.muted, fontWeight: "700", fontSize: 12, marginTop: 3 },
    guideBtn: { backgroundColor: PURPLE, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, marginLeft: 10 },
    guideBtnText: { color: "#fff", fontWeight: "900", fontSize: 12 },
    prBadge: { flexDirection: "row", alignItems: "center", backgroundColor: AMBER + "22", borderWidth: 1, borderColor: AMBER + "66", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, marginTop: 4, alignSelf: "flex-start" },
    prBadgeText: { color: AMBER, fontWeight: "900", fontSize: 10 },
    setTable: { borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: theme.border, marginBottom: 10 },
    setTableHead: { flexDirection: "row", backgroundColor: theme.bg, paddingVertical: 6, paddingHorizontal: 10 },
    setTableHeadText: { color: theme.muted, fontWeight: "900", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.5 },
    setTableRow: { flexDirection: "row", paddingVertical: 10, paddingHorizontal: 10, borderTopWidth: 1, borderTopColor: theme.border },
    setTableRowAlt: { backgroundColor: theme.bg + "66" },
    setNum: { width: 28, color: theme.muted, fontWeight: "900", fontSize: 13, textAlign: "center" },
    setTypeBadge: { fontSize: 8, fontWeight: "900" },
    setPrev: { flex: 1, color: theme.muted, fontWeight: "700", fontSize: 12, paddingLeft: 4 },
    setWeight: { width: 52, color: theme.text, fontWeight: "900", fontSize: 14, textAlign: "right" },
    setReps: { width: 44, color: theme.text, fontWeight: "900", fontSize: 14, textAlign: "right", paddingLeft: 4 },
    exFooter: { flexDirection: "row", gap: 8, marginTop: 4 },
    exChip: { backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
    exChipText: { color: theme.muted, fontWeight: "700", fontSize: 11 },
    exChipVal: { color: theme.text, fontWeight: "900", fontSize: 12 },
    smallRescheduleBtn: { backgroundColor: theme.accent + "1e", borderWidth: 1, borderColor: theme.accent + "59", paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10 },
    smallRescheduleBtnText: { color: theme.accent, fontWeight: "800", fontSize: 12 },
    modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.82)", justifyContent: "flex-end" },
    modalCard: { backgroundColor: theme.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: theme.border, padding: 20, paddingBottom: 34 },
    modalTitle: { color: theme.text, fontSize: 22, fontWeight: "900", marginBottom: 6 },
    modalSub: { color: theme.muted, fontSize: 13, fontWeight: "700", marginBottom: 16, lineHeight: 19 },
    dayPickerBtn: { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 8, alignItems: "center" },
    dayPickerBtnActive: { borderColor: theme.accent, backgroundColor: theme.accent + "1e" },
    dayPickerBtnText: { color: theme.text, fontWeight: "800", fontSize: 15 },
    dayPickerBtnTextActive: { color: theme.accent },
    modalCancelBtn: { marginTop: 8, backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 14, paddingVertical: 14, alignItems: "center" },
    modalCancelBtnText: { color: theme.muted, fontWeight: "800", fontSize: 14 },
  }), [theme]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const [log, currentPlan, currentActive] = await Promise.all([
        loadWorkoutLog(),
        loadWorkoutPlan(),
        loadActiveWorkout(),
      ]);
      setItems(Array.isArray(log) ? log : []);
      setPlan(currentPlan || null);
      setActiveWorkout(currentActive || null);
    } catch (e) {
      console.log("WorkoutLog refresh failed", e);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (isFocused) refresh();
  }, [isFocused, refresh]);

  const exerciseRecords = useMemo(() => buildExerciseRecordMap(items), [items]);

  const todayDow = new Date().getDay();

  const todaySession = useMemo(() => {
    if (!plan?.sessions?.length) return null;
    return plan.sessions.find((s) => s.weekday === todayDow) || plan.sessions[0] || null;
  }, [plan, todayDow]);

  const otherSessions = useMemo(() => {
    if (!plan?.sessions?.length) return [];
    return plan.sessions.filter((s) => s.id !== todaySession?.id);
  }, [plan, todaySession]);

  const continueOrReplace = (onReplace) => {
    if (!activeWorkout) {
      onReplace?.();
      return;
    }

    Alert.alert(
      "Resume current workout?",
      `You already have \"${activeWorkout?.title || activeWorkout?.session?.label || "Workout"}\" in progress.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Resume current",
          onPress: () => onActiveWorkoutStarted?.(),
        },
        {
          text: "Replace",
          style: "destructive",
          onPress: () => onReplace?.(),
        },
      ]
    );
  };

  const startFromLog = async (entry) => {
    continueOrReplace(async () => {
      try {
        await startActiveWorkoutFromLogEntry(entry);
        await refresh();
        onActiveWorkoutStarted?.();
      } catch (e) {
        console.log("startFromLog failed", e);
      }
    });
  };

  const startFromPlan = async (session) => {
    continueOrReplace(async () => {
      try {
        await stageSessionForActive(session);
        await refresh();
        onActiveWorkoutStarted?.();
      } catch (e) {
        console.log("startFromPlan failed", e);
      }
    });
  };

  const toggleExpanded = (id) => {
    setExpandedId((prev) => (prev === id ? "" : id));
  };

  try {
    return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Workout Log</Text>
          <Text style={styles.sub}>Start today's session, resume an active workout, or review history</Text>
        </View>

        <View style={styles.topActions}>
          <TouchableOpacity style={styles.ghostBtn} onPress={onOpenBuilder}>
            <Text style={styles.ghostText}>Program</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.ghostBtn} onPress={refresh}>
            <Text style={styles.ghostText}>Refresh</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Tab switcher */}
      <View style={tabStyles.row}>
        <TouchableOpacity
          style={[tabStyles.btn, logTab === "log" && tabStyles.btnActive]}
          onPress={() => setLogTab("log")}
        >
          <Text style={[tabStyles.txt, logTab === "log" && tabStyles.txtActive]}>
            Log
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[tabStyles.btn, logTab === "progress" && tabStyles.btnActive]}
          onPress={() => setLogTab("progress")}
        >
          <Text style={[tabStyles.txt, logTab === "progress" && tabStyles.txtActive]}>
            Progress
          </Text>
        </TouchableOpacity>
      </View>

      {logTab === "progress" ? (
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }}>
          <WorkoutProgressCharts entries={items} />
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 14, paddingBottom: 40 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.accent} />
          }
        >
          {activeWorkout ? (
            <View style={[styles.card, styles.activeCard]}>
              <View style={styles.programHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Active workout in progress</Text>
                  <Text style={styles.muted}>
                    {activeWorkout?.title || activeWorkout?.session?.label || "Workout"}
                  </Text>
                </View>
                <View style={[styles.statusBadge, { borderColor: GREEN, backgroundColor: "rgba(16,185,129,0.15)" }]}>
                  <Text style={[styles.statusBadgeText, { color: GREEN }]}>LIVE</Text>
                </View>
              </View>

              <Text style={styles.metaLine}>
                {(activeWorkout?.session?.exercises || []).length} exercises · started {daysAgo(activeWorkout?.startedAt)}
              </Text>

              <TouchableOpacity style={styles.startPlanBtn} onPress={() => onActiveWorkoutStarted?.()}>
                <Text style={styles.startPlanBtnText}>▶ Resume Workout</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {plan?.sessions?.length ? (
            <View style={styles.card}>
              <View style={styles.programHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{plan.title || "Current Program"}</Text>
                  <Text style={styles.muted}>
                    {plan.splitStyle || "Custom"} · {plan.sessions.length} sessions
                  </Text>
                </View>

                <View style={styles.statusBadge}>
                  <Text style={styles.statusBadgeText}>{plan.aiGenerated ? "AI" : "Local"}</Text>
                </View>
              </View>

              {todaySession ? (
                <View style={styles.todayCard}>
                  <Text style={styles.todayLabel}>TODAY'S SESSION</Text>
                  <Text style={styles.todayName}>{todaySession.label}</Text>
                  <Text style={styles.todayMeta}>
                    {WEEKDAYS[todaySession.weekday] || "Flexible"} · {todaySession.exercises?.length || 0} exercises
                    {todaySession.time ? ` · ${todaySession.time}` : ""}
                  </Text>

                  <TouchableOpacity style={styles.startPlanBtn} onPress={() => startFromPlan(todaySession)}>
                    <Text style={styles.startPlanBtnText}>▶ Start Workout</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {otherSessions.length ? (
                <>
                  <Text style={styles.sectionMini}>OTHER SESSIONS</Text>
                  {otherSessions.map((session) => (
                    <View key={session.id} style={styles.sessionRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.sessionRowName}>{session.label}</Text>
                        <Text style={styles.sessionRowSub}>
                          {WEEKDAYS[session.weekday] || "Flexible"} · {session.exercises?.length || 0} exercises
                          {session.time ? ` · ${session.time}` : ""}
                        </Text>
                      </View>

                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <TouchableOpacity
                          style={styles.smallRescheduleBtn}
                          onPress={() => setRescheduleSession(session)}
                        >
                          <Text style={styles.smallRescheduleBtnText}>Move</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.smallStartBtn} onPress={() => startFromPlan(session)}>
                          <Text style={styles.smallStartBtnText}>Start</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </>
              ) : null}
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>No workout program yet</Text>
              <Text style={styles.muted}>
                Build your program from Settings, then your startable sessions will appear here.
              </Text>

              <TouchableOpacity style={[styles.btnPrimary, { marginTop: 14 }]} onPress={onOpenBuilder}>
                <Text style={styles.btnPrimaryText}>Set up your program</Text>
              </TouchableOpacity>
            </View>
          )}

          {!items.length ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>No workout history yet</Text>
              <Text style={styles.muted}>
                Once you finish a session, your history will appear below.
              </Text>
            </View>
          ) : null}

          {items.map((entry) => {
            const expanded = expandedId === entry.id;
            const exercises = getSafeExercises(entry);
            const setsTotal = Object.values(entry?.done || {}).reduce(
              (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
              0
            );

            return (
              <View key={entry.id} style={styles.card}>
                <View style={styles.historyTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{entry.title || "Workout"}</Text>
                    <Text style={styles.muted}>
                      {daysAgo(entry.finishedAt)} · {formatDuration(entry.startedAt, entry.finishedAt)}
                    </Text>
                    <Text style={styles.metaLine}>
                      {exercises.length} exercises · {setsTotal} sets logged
                    </Text>
                  </View>

                  <TouchableOpacity style={styles.repeatBtn} onPress={() => startFromLog(entry)}>
                    <Text style={styles.repeatBtnText}>↻ Repeat</Text>
                  </TouchableOpacity>
                </View>

                {entry.notes ? (
                  <View style={styles.noteCard}>
                    <Text style={styles.noteText}>{entry.notes}</Text>
                  </View>
                ) : null}

                {(() => {
                  const vol = calcSessionVolume(entry);
                  const rpe = rpeSessionSummary(entry);
                  return (
                    <View style={styles.quickStats}>
                      <StatChip label="Exercises" value={String(exercises.length)} />
                      <StatChip label="Sets" value={String(setsTotal)} />
                      {vol > 0
                        ? <StatChip label="Volume" value={vol >= 1000 ? `${(vol / 1000).toFixed(1)}t` : `${vol}kg`} />
                        : entry?.gps?.distanceMeters
                          ? <StatChip label="Distance" value={`${(entry.gps.distanceMeters / 1000).toFixed(2)}km`} />
                          : null
                      }
                      {rpe ? <StatChip label="RPE" value={`${rpe.avg}`} /> : null}
                    </View>
                  );
                })()}

                <TouchableOpacity style={styles.expandBtn} onPress={() => toggleExpanded(entry.id)}>
                  <Text style={styles.expandBtnText}>
                    {expanded ? "Hide exercise breakdown" : "Show exercise breakdown"}
                  </Text>
                </TouchableOpacity>

                {expanded ? (
                  <View style={{ marginTop: 12 }}>
                    {exercises.map((exercise, index) => {
                      const exerciseName = cleanText(exercise?.name) || `Exercise ${index + 1}`;
                      const exerciseGroup = cleanText(exercise?.group) || "General";
                      const sets = getLoggedSets(entry, exercise);
                      const record = exerciseRecords[exerciseName.toLowerCase()];

                      const exVolume = calcExerciseVolume(sets);
                      const bestWeight = sets.reduce((m, s) => Math.max(m, parseFloat(String(s?.weight || "")) || 0), 0);
                      const bestSet = sets.reduce((best, s) => {
                        const w = parseFloat(String(s?.weight || "")) || 0;
                        const r = parseInt(String(s?.reps || "")) || 0;
                        const orm = estimate1RM(w, r);
                        return orm > (best.orm || 0) ? { w, r, orm } : best;
                      }, {});
                      const isPR = record?.bestWeight > 0 && bestWeight >= record.bestWeight;
                      const prevSets = record?.lastSets || [];
                      const hasWeights = sets.some(s => parseFloat(String(s?.weight || "")) > 0);

                      return (
                        <View key={`${entry.id}_${exercise.id}_${index}`} style={styles.exerciseCard}>
                          <View style={styles.exerciseHeader}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.exerciseName}>{exerciseName}</Text>
                              <Text style={styles.exerciseMeta}>{exerciseGroup}</Text>
                              {isPR && (
                                <View style={styles.prBadge}>
                                  <Text style={styles.prBadgeText}>🏆 PERSONAL BEST</Text>
                                </View>
                              )}
                            </View>
                            <TouchableOpacity
                              style={styles.guideBtn}
                              onPress={() => Linking.openURL(buildGuideUrl(exerciseName))}
                            >
                              <Text style={styles.guideBtnText}>Guide</Text>
                            </TouchableOpacity>
                          </View>

                          {sets.length > 0 ? (
                            <View style={styles.setTable}>
                              <View style={styles.setTableHead}>
                                <Text style={[styles.setTableHeadText, { width: 28 }]}>SET</Text>
                                {hasWeights && prevSets.length > 0 && (
                                  <Text style={[styles.setTableHeadText, { flex: 1, paddingLeft: 4 }]}>PREV</Text>
                                )}
                                {hasWeights && (
                                  <Text style={[styles.setTableHeadText, { width: 52, textAlign: "right" }]}>KG</Text>
                                )}
                                <Text style={[styles.setTableHeadText, { width: 44, textAlign: "right", paddingLeft: 4 }]}>REPS</Text>
                              </View>

                              {sets.map((s, si) => {
                                const w = parseFloat(String(s?.weight || "")) || 0;
                                const r = s?.reps || "—";
                                const prev = prevSets[si];
                                const prevW = prev ? parseFloat(String(prev?.weight || "")) || 0 : 0;
                                const prevR = prev?.reps;
                                const setType = s?.type || "";
                                const isDropSet = setType === "drop";
                                const isSS = setType === "superset";
                                return (
                                  <View key={si} style={[styles.setTableRow, si % 2 === 1 && styles.setTableRowAlt]}>
                                    <Text style={[styles.setNum, isDropSet && { color: AMBER }, isSS && { color: GREEN }]}>
                                      {isDropSet ? "DS" : isSS ? "SS" : si + 1}
                                    </Text>
                                    {hasWeights && prevSets.length > 0 && (
                                      <Text style={styles.setPrev}>
                                        {prev ? (prevW > 0 ? `${prevW}×${prevR}` : `${prevR} reps`) : "—"}
                                      </Text>
                                    )}
                                    {hasWeights && (
                                      <Text style={[styles.setWeight, w > 0 && isPR && si === sets.length - 1 && { color: AMBER }]}>
                                        {w > 0 ? w : "—"}
                                      </Text>
                                    )}
                                    <Text style={styles.setReps}>{r}</Text>
                                  </View>
                                );
                              })}
                            </View>
                          ) : (
                            <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 8 }}>No sets logged</Text>
                          )}

                          <View style={styles.exFooter}>
                            {exVolume > 0 && (
                              <View style={styles.exChip}>
                                <Text style={styles.exChipText}>Volume</Text>
                                <Text style={styles.exChipVal}>{exVolume >= 1000 ? `${(exVolume / 1000).toFixed(1)}t` : `${exVolume}kg`}</Text>
                              </View>
                            )}
                            {bestSet.orm > 0 && (
                              <View style={styles.exChip}>
                                <Text style={styles.exChipText}>Est. 1RM</Text>
                                <Text style={styles.exChipVal}>{bestSet.orm}kg</Text>
                              </View>
                            )}
                            {record?.bestWeight > 0 && (
                              <View style={styles.exChip}>
                                <Text style={styles.exChipText}>All-time best</Text>
                                <Text style={styles.exChipVal}>{record.bestWeight}kg</Text>
                              </View>
                            )}
                          </View>

                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      )}

      <Modal
        visible={!!rescheduleSession}
        transparent
        animationType="slide"
        onRequestClose={() => setRescheduleSession(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Reschedule Session</Text>
            <Text style={styles.modalSub}>
              {`Move "${rescheduleSession?.label}" to a new day. Updates your plan and planner.`}
            </Text>

            {WEEKDAYS.map((dayName, idx) => (
              <TouchableOpacity
                key={idx}
                style={[
                  styles.dayPickerBtn,
                  rescheduleSession?.weekday === idx && styles.dayPickerBtnActive,
                ]}
                onPress={async () => {
                  try {
                    await rescheduleWorkoutSession(rescheduleSession.id, idx);
                    await refresh();
                  } catch (e) {
                    Alert.alert("Reschedule failed", e?.message || String(e));
                  }
                  setRescheduleSession(null);
                }}
              >
                <Text
                  style={[
                    styles.dayPickerBtnText,
                    rescheduleSession?.weekday === idx && styles.dayPickerBtnTextActive,
                  ]}
                >
                  {dayName}
                  {rescheduleSession?.weekday === idx ? " (current)" : ""}
                </Text>
              </TouchableOpacity>
            ))}

            <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setRescheduleSession(null)}>
              <Text style={styles.modalCancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
    );
  } catch (e) {
    console.log("WorkoutLog render failed", e);
    return (
      <View style={[styles.container, { padding: 16, justifyContent: "center" }]}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Workout log hit a bad data edge</Text>
          <Text style={styles.muted}>Your workout can still be saved. Tap refresh to reload the log safely.</Text>
          <TouchableOpacity style={[styles.btnPrimary, { marginTop: 14 }]} onPress={refresh}>
            <Text style={styles.btnPrimaryText}>Refresh workout log</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
}

function StatChip({ label, value }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.cardInner, padding: 12, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: theme.border }}>
      <Text style={{ color: theme.text, fontWeight: "900", fontSize: 16 }}>{value}</Text>
      <Text style={{ color: theme.muted, fontSize: 11, fontWeight: "700", marginTop: 2 }}>{label}</Text>
    </View>
  );
}
