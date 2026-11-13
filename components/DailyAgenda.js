import { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { loadCardioLog } from "./cardio/cardioStorage";
import CoachBriefCard from "./CoachBriefCard";
import { getWaterForDate, loadNutritionLog } from "./nutritionStore";
import {
  getTodosForDate,
  isTodoDoneOnDate,
  isTodoDueOnDate,
  loadTodos,
  toDateKey,
  toggleTodoDone,
} from "./todoStore";
import { loadWorkoutLog } from "./workoutStore";

// ── Palette ──────────────────────────────────────────────────────────────────
const BG     = "#050509";
const CARD   = "#0d1b2e";
const BORDER = "#1a2744";
const TEXT   = "#EAF2FF";
const MUTED  = "#64748b";
const ACCENT = "#60A5FA";
const GREEN  = "#22c55e";
const AMBER  = "#f59e0b";
const RED    = "#ef4444";
const PURPLE = "#a78bfa";

const ACTIVITY_LABELS = {
  run: "Run", walk: "Walk", bike: "Cycle",
  treadmill: "Treadmill", rower: "Rowing",
  skierg: "SkiErg", stair: "Stair Climber", other: "Cardio",
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function toKey(date) {
  if (!date) return toDateKey(new Date());
  try { return toDateKey(date instanceof Date ? date : new Date(date)); }
  catch { return toDateKey(new Date()); }
}

function todayDk() { return toDateKey(new Date()); }

function fmtDuration(seconds) {
  if (!seconds || seconds < 5) return null;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

function fmtDistance(meters) {
  if (!meters || meters <= 0) return null;
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} m`;
}

function priorityColor(p) {
  if (p === "high") return RED;
  if (p === "low") return GREEN;
  return AMBER;
}

// First letter or emoji to use as avatar
function avatarLetter(title) {
  return String(title || "?").trim().charAt(0).toUpperCase();
}

// ── Sub-components ────────────────────────────────────────────────────────────

function Avatar({ letter, color }) {
  return (
    <View style={[styles.avatar, { backgroundColor: color + "33", borderColor: color + "66" }]}>
      <Text style={[styles.avatarText, { color }]}>{letter}</Text>
    </View>
  );
}

function TimeBadge({ label, color }) {
  return (
    <View style={[styles.timeBadge, { backgroundColor: color + "22", borderColor: color + "55" }]}>
      <Text style={[styles.timeBadgeText, { color }]}>{label}</Text>
    </View>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

const DailyAgenda = forwardRef(function DailyAgenda({ selectedDate }, ref) {
  const [loading, setLoading] = useState(true);
  const [todos, setTodos] = useState([]);
  const [allTodos, setAllTodos] = useState([]);
  const [cardio, setCardio] = useState([]);
  const [workouts, setWorkouts] = useState([]);
  const [nutrition, setNutrition] = useState({ items: [], calories: 0, protein: 0, carbs: 0, fats: 0, waterMl: 0 });

  const dk = toKey(selectedDate);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rawTodos, allCardio, allWorkouts, foodItems, waterMl] = await Promise.all([
        loadTodos(),
        loadCardioLog(),
        loadWorkoutLog(),
        loadNutritionLog(dk),
        getWaterForDate(dk),
      ]);

      setAllTodos(rawTodos);
      setTodos(getTodosForDate(rawTodos, dk));

      setCardio(allCardio.filter((s) => {
        if (!s?.startedAt) return false;
        try { return toDateKey(new Date(s.startedAt)) === dk; } catch { return false; }
      }));

      setWorkouts(allWorkouts.filter((w) => {
        const wk = w?.dateKey || (w?.startedAt ? toDateKey(new Date(w.startedAt)) : null);
        return wk === dk;
      }));

      const totals = (Array.isArray(foodItems) ? foodItems : []).reduce(
        (acc, item) => ({
          calories: acc.calories + Number(item?.calories ?? item?.kcal ?? item?.cal ?? 0),
          protein:  acc.protein  + Number(item?.macros?.proteinG ?? 0),
          carbs:    acc.carbs    + Number(item?.macros?.carbsG   ?? 0),
          fats:     acc.fats     + Number(item?.macros?.fatsG    ?? 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fats: 0 }
      );

      setNutrition({ items: Array.isArray(foodItems) ? foodItems : [], waterMl: Number(waterMl) || 0, ...totals });
    } catch (e) {
      console.log("DailyAgenda load error", e?.message || e);
    } finally {
      setLoading(false);
    }
  }, [dk]);

  useEffect(() => { load(); }, [load]);
  useImperativeHandle(ref, () => ({ reload: load }), [load]);

  const handleToggle = useCallback(async (id) => {
    await toggleTodoDone(id, dk);
    const updated = await loadTodos();
    setAllTodos(updated);
    setTodos(getTodosForDate(updated, dk));
  }, [dk]);

  // Overdue: undone single-day todos due before today
  const isViewingToday = dk === todayDk();
  const overdueCount = isViewingToday
    ? allTodos.filter((todo) => {
        const dueKey = todo.dateKey;
        if (!dueKey || dueKey >= dk) return false;
        return !isTodoDoneOnDate(todo, dueKey) && isTodoDueOnDate(todo, dueKey);
      }).length
    : 0;

  if (loading) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator color={ACCENT} size="small" />
      </View>
    );
  }

  const hasNutrition = nutrition.items.length > 0 || nutrition.waterMl > 0;
  const isEmpty = todos.length === 0 && cardio.length === 0 && workouts.length === 0 && !hasNutrition;
  const doneTasks = todos.filter((t) => isTodoDoneOnDate(t, dk)).length;
  const openTasks = Math.max(0, todos.length - doneTasks);
  const coachLine = (() => {
    if (overdueCount > 0) {
      return {
        title: `${overdueCount} overdue task${overdueCount === 1 ? "" : "s"}`,
        body: "Clear the highest-priority overdue item first, then protect today's plan.",
        color: RED,
      };
    }
    if (workouts.length === 0 && isViewingToday && openTasks > 0) {
      return {
        title: "Training + tasks",
        body: `${openTasks} open task${openTasks === 1 ? "" : "s"}. Train if scheduled, then knock out one high-priority task.`,
        color: AMBER,
      };
    }
    if (workouts.length > 0 && nutrition.calories === 0 && isViewingToday) {
      return {
        title: "Fuel the session",
        body: "Workout logged with no food yet. Hit protein soon to support recovery.",
        color: PURPLE,
      };
    }
    if (hasNutrition && openTasks === 0 && workouts.length > 0) {
      return {
        title: "Day looks complete",
        body: `${Math.round(nutrition.calories)} kcal · ${workouts.length} workout${workouts.length === 1 ? "" : "s"} · tasks clear.`,
        color: GREEN,
      };
    }
    if (isEmpty) {
      return {
        title: "Blank slate",
        body: "Add one task or train — a light plan beats an empty day.",
        color: ACCENT,
      };
    }
    return {
      title: "Today's balance",
      body: [
        openTasks > 0 ? `${openTasks} task${openTasks === 1 ? "" : "s"} open` : "Tasks clear",
        workouts.length ? `${workouts.length} workout` : "No workout logged",
        nutrition.calories > 0 ? `${Math.round(nutrition.calories)} kcal` : "Nutrition not logged",
      ].join(" · "),
      color: ACCENT,
    };
  })();

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Day coach brief */}
      <CoachBriefCard
        kicker="Day brief"
        title={coachLine.title}
        body={coachLine.body}
        color={coachLine.color}
        stats={[
          { label: "tasks", value: `${doneTasks}/${todos.length || 0}` },
          { label: "workouts", value: String(workouts.length) },
          { label: "cardio", value: String(cardio.length) },
          { label: "kcal", value: nutrition.calories > 0 ? String(Math.round(nutrition.calories)) : "—" },
        ]}
      />

      {/* Overdue banner */}
      {overdueCount > 0 && (
        <TouchableOpacity style={styles.overdueBanner} activeOpacity={0.8}>
          <Text style={styles.overdueText}>
            {overdueCount} task{overdueCount !== 1 ? "s" : ""} overdue
          </Text>
          <Text style={styles.overdueArrow}>→</Text>
        </TouchableOpacity>
      )}

      {/* Empty state */}
      {isEmpty && (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyIcon}>📅</Text>
          <Text style={styles.emptyTitle}>Nothing here</Text>
          <Text style={styles.emptyHint}>Tap + to add a task</Text>
        </View>
      )}

      {/* ── Tasks ── */}
      {todos.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Tasks</Text>
          {todos.map((todo) => {
            const done = isTodoDoneOnDate(todo, dk);
            const pColor = done ? MUTED : priorityColor(todo.priority);
            const letter = avatarLetter(todo.title);
            const isRecurring = todo.recurrence?.type !== "none";
            return (
              <TouchableOpacity
                key={todo.id}
                style={[styles.card, done && styles.cardDone]}
                onPress={() => handleToggle(todo.id)}
                activeOpacity={0.7}
              >
                {/* Left: avatar or checkmark */}
                <View style={[styles.avatar, { backgroundColor: pColor + "22", borderColor: pColor + "55" }]}>
                  {done
                    ? <Text style={[styles.avatarText, { color: GREEN }]}>✓</Text>
                    : <Text style={[styles.avatarText, { color: pColor }]}>{letter}</Text>
                  }
                </View>

                {/* Middle: title + subtitle */}
                <View style={styles.cardBody}>
                  <Text style={[styles.cardTitle, done && styles.cardTitleDone]} numberOfLines={2}>
                    {todo.title}
                  </Text>
                  {todo.notes ? (
                    <Text style={styles.cardSub} numberOfLines={1}>{todo.notes}</Text>
                  ) : null}
                </View>

                {/* Right: badge */}
                <View style={styles.badgeCol}>
                  {isRecurring && (
                    <TimeBadge label="Recurring" color={ACCENT} />
                  )}
                  {todo.priority === "high" && !done && (
                    <TimeBadge label="High" color={RED} />
                  )}
                  {todo.priority === "low" && !done && (
                    <TimeBadge label="Low" color={GREEN} />
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* ── Workouts ── */}
      {workouts.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Workouts</Text>
          {workouts.map((w) => {
            const title = w?.session?.label || w?.title || "Workout";
            const sets = w?.session?.exercises?.reduce((n, ex) => n + (ex?.sets?.length || 0), 0) || null;
            let dur = null;
            if (w.startedAt && w.finishedAt) {
              dur = fmtDuration((new Date(w.finishedAt) - new Date(w.startedAt)) / 1000);
            }
            return (
              <View key={w.id} style={styles.card}>
                <Avatar letter="🏋" color={AMBER} />
                <View style={styles.cardBody}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{title}</Text>
                  {sets ? <Text style={styles.cardSub}>{sets} sets completed</Text> : null}
                </View>
                <View style={styles.badgeCol}>
                  {dur && <TimeBadge label={dur} color={AMBER} />}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* ── Cardio ── */}
      {cardio.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Cardio</Text>
          {cardio.map((s) => {
            const label = ACTIVITY_LABELS[s.activityId] || "Cardio";
            const dur = fmtDuration(s.durationS);
            const dist = fmtDistance(s.distanceM);
            const sub = [dist, s.calories > 0 ? `${Math.round(s.calories)} kcal` : null].filter(Boolean).join(" · ");
            return (
              <View key={s.id || s.startedAt} style={styles.card}>
                <Avatar letter="🏃" color={GREEN} />
                <View style={styles.cardBody}>
                  <Text style={styles.cardTitle}>{label}</Text>
                  {sub ? <Text style={styles.cardSub}>{sub}</Text> : null}
                </View>
                <View style={styles.badgeCol}>
                  {dur && <TimeBadge label={dur} color={GREEN} />}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* ── Nutrition ── */}
      {hasNutrition && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Nutrition</Text>
          <View style={styles.card}>
            <Avatar letter="🍽" color={PURPLE} />
            <View style={styles.cardBody}>
              <Text style={styles.cardTitle}>
                {nutrition.items.length} item{nutrition.items.length !== 1 ? "s" : ""} logged
              </Text>
              {nutrition.waterMl > 0 && (
                <Text style={styles.cardSub}>
                  💧 {nutrition.waterMl >= 1000 ? `${(nutrition.waterMl / 1000).toFixed(1)} L` : `${nutrition.waterMl} mL`} water
                </Text>
              )}
            </View>
            <View style={styles.badgeCol}>
              {nutrition.calories > 0 && (
                <TimeBadge label={`${Math.round(nutrition.calories)} kcal`} color={PURPLE} />
              )}
            </View>
          </View>

          {/* Macro row */}
          {nutrition.calories > 0 && (
            <View style={styles.macroCard}>
              {[
                { label: "Protein", value: `${Math.round(nutrition.protein)}g`, color: ACCENT },
                { label: "Carbs",   value: `${Math.round(nutrition.carbs)}g`,   color: AMBER },
                { label: "Fats",    value: `${Math.round(nutrition.fats)}g`,    color: GREEN },
              ].map((m) => (
                <View key={m.label} style={styles.macroCell}>
                  <Text style={[styles.macroVal, { color: m.color }]}>{m.value}</Text>
                  <Text style={styles.macroLbl}>{m.label}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      <View style={{ height: 100 }} />
    </ScrollView>
  );
});

export default DailyAgenda;

const styles = StyleSheet.create({
  loadingWrap: { flex: 1, backgroundColor: BG, justifyContent: "center", alignItems: "center" },
  scroll: { flex: 1, backgroundColor: BG },
  content: { paddingHorizontal: 14, paddingTop: 14 },

  coachBrief: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
  },
  coachBriefKicker: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1,
    marginBottom: 4,
  },
  coachBriefTitle: {
    color: TEXT,
    fontSize: 16,
    fontWeight: "900",
    marginBottom: 4,
  },
  coachBriefBody: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600",
    marginBottom: 12,
  },
  coachStatRow: {
    flexDirection: "row",
    gap: 8,
  },
  coachStat: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.22)",
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: "center",
  },
  coachStatVal: {
    color: TEXT,
    fontSize: 14,
    fontWeight: "900",
  },
  coachStatLbl: {
    color: MUTED,
    fontSize: 9,
    fontWeight: "800",
    marginTop: 2,
    textTransform: "uppercase",
  },

  // Overdue banner
  overdueBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: RED + "18",
    borderWidth: 1,
    borderColor: RED + "44",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 14,
  },
  overdueText: { color: RED, fontSize: 13, fontWeight: "700" },
  overdueArrow: { color: RED, fontSize: 16, fontWeight: "700" },

  // Empty
  emptyWrap: { alignItems: "center", paddingTop: 56, gap: 8 },
  emptyIcon: { fontSize: 40 },
  emptyTitle: { color: TEXT, fontSize: 15, fontWeight: "700" },
  emptyHint: { color: MUTED, fontSize: 13 },

  // Section
  section: { marginBottom: 8 },
  sectionHeader: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    marginBottom: 8,
    marginTop: 10,
    paddingLeft: 2,
  },

  // Card row
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    gap: 10,
  },
  cardDone: { opacity: 0.55 },

  // Avatar circle
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
  },
  avatarText: { fontSize: 17, fontWeight: "700" },

  // Body
  cardBody: { flex: 1, gap: 3 },
  cardTitle: { color: TEXT, fontSize: 14, fontWeight: "700", lineHeight: 19 },
  cardTitleDone: { color: MUTED, textDecorationLine: "line-through" },
  cardSub: { color: MUTED, fontSize: 12, fontWeight: "500" },

  // Badge column
  badgeCol: { alignItems: "flex-end", gap: 4, flexShrink: 0 },

  // Time badge pill
  timeBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  timeBadgeText: { fontSize: 11, fontWeight: "700" },

  // Macro summary
  macroCard: {
    flexDirection: "row",
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  macroCell: { flex: 1, alignItems: "center" },
  macroVal: { fontSize: 15, fontWeight: "800" },
  macroLbl: { color: MUTED, fontSize: 10, fontWeight: "600", marginTop: 2, textTransform: "uppercase" },
});
