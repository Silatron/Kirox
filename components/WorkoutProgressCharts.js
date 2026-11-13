import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

const BG = "#08111F";
const CARD = "#0D1728";
const BORDER = "rgba(148,163,184,0.14)";
const TEXT = "#E5EEFf";
const MUTED = "#8FA2BF";
const ACCENT = "#60A5FA";
const GREEN = "#22C55E";
const ORANGE = "#FB923C";
const PURPLE = "#A78BFA";

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function safeArray(v) {
  return Array.isArray(v) ? v : [];
}

function formatDateLabel(dateKey) {
  if (!dateKey) return "";
  try {
    const d = new Date(dateKey);
    if (Number.isNaN(d.getTime())) return String(dateKey);
    return new Intl.DateTimeFormat(undefined, {
      day: "numeric",
      month: "short",
    }).format(d);
  } catch {
    return String(dateKey);
  }
}

function parseDurationMinutes(entry = {}) {
  const started = entry?.startedAt ? new Date(entry.startedAt) : null;
  const finished = entry?.finishedAt ? new Date(entry.finishedAt) : null;

  if (
    started &&
    finished &&
    !Number.isNaN(started.getTime()) &&
    !Number.isNaN(finished.getTime())
  ) {
    const mins = Math.round((finished.getTime() - started.getTime()) / 60000);
    return Math.max(0, mins);
  }

  return n(entry?.durationMin, n(entry?.durationMins, n(entry?.duration, 0)));
}

function getSetsFromExercise(exercise = {}, entry = {}) {
  const exerciseId = exercise?.id;
  const editedSets = exerciseId
    ? entry?.sessionEdits?.[exerciseId]?.sets
    : null;

  if (Array.isArray(editedSets) && editedSets.length) return editedSets;
  return safeArray(exercise?.sets);
}

function getDoneMapForExercise(exercise = {}, entry = {}) {
  return entry?.done?.[exercise?.id] || {};
}

function parseReps(repsValue) {
  const text = cleanText(repsValue);
  if (!text) return 0;

  const range = text.match(/(\d+)\s*-\s*(\d+)/);
  if (range) return n(range[2], 0);

  return n(text, 0);
}

function computeEntryVolume(entry = {}) {
  const exercises = safeArray(entry?.session?.exercises);
  let total = 0;

  exercises.forEach((exercise) => {
    const sets = getSetsFromExercise(exercise, entry);
    const doneMap = getDoneMapForExercise(exercise, entry);

    sets.forEach((set, idx) => {
      if (Object.keys(doneMap).length && !doneMap[idx]) return;

      const weight = n(set?.weight, 0);
      const reps = n(set?.completedReps, parseReps(set?.reps));
      total += weight * reps;
    });
  });

  return Math.round(total);
}

function computeExerciseCount(entry = {}) {
  return safeArray(entry?.session?.exercises).length;
}

function normalizeEntries(props = {}) {
  const candidates = [
    props.entries,
    props.history,
    props.log,
    props.logs,
    props.workoutLog,
    props.data,
    props.items,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }

  return [];
}

function buildChartBars(entries = []) {
  const latest = safeArray(entries).slice(0, 8).reverse();

  const volumeSeries = latest.map((entry) => ({
    key: entry?.id || `${entry?.dateKey || ""}_${Math.random()}`,
    label: formatDateLabel(entry?.dateKey),
    value: computeEntryVolume(entry),
  }));

  const durationSeries = latest.map((entry) => ({
    key: `${entry?.id || entry?.dateKey || "x"}_dur`,
    label: formatDateLabel(entry?.dateKey),
    value: parseDurationMinutes(entry),
  }));

  const exerciseSeries = latest.map((entry) => ({
    key: `${entry?.id || entry?.dateKey || "x"}_ex`,
    label: formatDateLabel(entry?.dateKey),
    value: computeExerciseCount(entry),
  }));

  return {
    volumeSeries,
    durationSeries,
    exerciseSeries,
  };
}

function StatCard({ label, value, sub, accent = ACCENT }) {
  return (
    <View style={styles.statCard}>
      <Text style={[styles.statLabel, { color: accent }]}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
      {!!sub && <Text style={styles.statSub}>{sub}</Text>}
    </View>
  );
}

function MiniBarChart({ title, series = [], color = ACCENT, suffix = "" }) {
  const maxValue = Math.max(1, ...series.map((x) => n(x?.value, 0)));

  return (
    <View style={styles.chartCard}>
      <Text style={styles.chartTitle}>{title}</Text>

      {series.length ? (
        <View style={styles.barRow}>
          {series.map((item) => {
            const value = n(item?.value, 0);
            const height = Math.max(10, Math.round((value / maxValue) * 110));

            return (
              <View key={item.key} style={styles.barCol}>
                <Text style={styles.barTopText}>
                  {value}
                  {suffix}
                </Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        height,
                        backgroundColor: color,
                      },
                    ]}
                  />
                </View>
                <Text style={styles.barLabel}>{item?.label || "—"}</Text>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={styles.emptyText}>Not enough data yet.</Text>
      )}
    </View>
  );
}

export function buildWorkoutProgressSummary(entries = []) {
  const list = safeArray(entries);

  const totalSessions = list.length;
  const totalVolume = list.reduce((sum, entry) => sum + computeEntryVolume(entry), 0);
  const avgDuration =
    totalSessions > 0
      ? Math.round(
          list.reduce((sum, entry) => sum + parseDurationMinutes(entry), 0) /
            totalSessions
        )
      : 0;

  const avgExercises =
    totalSessions > 0
      ? (
          list.reduce((sum, entry) => sum + computeExerciseCount(entry), 0) /
          totalSessions
        ).toFixed(1)
      : "0.0";

  return {
    totalSessions,
    totalVolume,
    avgDuration,
    avgExercises,
  };
}

export default function WorkoutProgressCharts(props) {
  const entries = useMemo(() => normalizeEntries(props), [props]);

  const summary = useMemo(() => buildWorkoutProgressSummary(entries), [entries]);
  const charts = useMemo(() => buildChartBars(entries), [entries]);

  return (
    <View style={[styles.wrap, props?.style]}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>
          {props?.title || "Workout Progress"}
        </Text>
        <Text style={styles.headerSub}>
          {summary.totalSessions
            ? `${summary.totalSessions} sessions`
            : "No logged sessions yet"}
        </Text>
      </View>

      <View style={styles.statsGrid}>
        <StatCard
          label="Sessions"
          value={String(summary.totalSessions)}
          sub="Logged workouts"
          accent={ACCENT}
        />
        <StatCard
          label="Volume"
          value={String(summary.totalVolume)}
          sub="Estimated load"
          accent={GREEN}
        />
        <StatCard
          label="Avg Time"
          value={`${summary.avgDuration}m`}
          sub="Per session"
          accent={ORANGE}
        />
        <StatCard
          label="Avg Exercises"
          value={String(summary.avgExercises)}
          sub="Per session"
          accent={PURPLE}
        />
      </View>

      <MiniBarChart
        title="Volume Trend"
        series={charts.volumeSeries}
        color={GREEN}
      />

      <MiniBarChart
        title="Duration Trend"
        series={charts.durationSeries}
        color={ORANGE}
        suffix="m"
      />

      <MiniBarChart
        title="Exercise Count"
        series={charts.exerciseSeries}
        color={ACCENT}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 14,
    gap: 12,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
  },
  headerTitle: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "900",
  },
  headerSub: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
  },

  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  statCard: {
    flexGrow: 1,
    minWidth: 150,
    backgroundColor: CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 14,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 0.8,
    marginBottom: 8,
    textTransform: "uppercase",
  },
  statValue: {
    color: "#FFFFFF",
    fontSize: 24,
    fontWeight: "900",
    marginBottom: 4,
  },
  statSub: {
    color: MUTED,
    fontSize: 12,
    lineHeight: 16,
  },

  chartCard: {
    backgroundColor: CARD,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 14,
  },
  chartTitle: {
    color: TEXT,
    fontSize: 14,
    fontWeight: "900",
    marginBottom: 12,
  },

  barRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 8,
  },
  barCol: {
    flex: 1,
    alignItems: "center",
  },
  barTopText: {
    color: MUTED,
    fontSize: 10,
    fontWeight: "800",
    marginBottom: 6,
    minHeight: 14,
  },
  barTrack: {
    width: "100%",
    height: 118,
    borderRadius: 12,
    backgroundColor: BG,
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.08)",
    justifyContent: "flex-end",
    padding: 4,
  },
  barFill: {
    width: "100%",
    borderRadius: 8,
    minHeight: 10,
  },
  barLabel: {
    color: MUTED,
    fontSize: 10,
    fontWeight: "800",
    marginTop: 8,
    textAlign: "center",
  },

  emptyText: {
    color: MUTED,
    fontSize: 13,
    fontStyle: "italic",
  },
});