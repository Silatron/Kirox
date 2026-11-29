import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { useTheme } from "../contexts/ThemeContext";
import {
    buildDailyGoalActions,
    calculateGoalProgress,
    getPrimaryGoal,
} from "../lib/goalEngine";
import {
    buildNextWeekGoalPlan,
    createNextWeekGoalPlanTodos,
} from "../lib/goalPlannerEngine";
import { buildReadinessScore } from "../lib/readinessEngine";
import { buildWeeklyReview } from "../lib/weeklyReviewEngine";
import { loadWeightLog } from "../lib/weightStore";
import AskKirox from "./AskKirox";
import { todayKey } from "./nutritionStore";
import BackButton from "./BackButton";

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readinessColor(theme, score) {
  const s = n(score, 0);
  if (s >= 78) return theme.green || "#22C55E";
  if (s >= 65) return theme.orange || "#F59E0B";
  return theme.red || "#EF4444";
}

function weekScoreColor(theme, score) {
  const s = n(score, 0);

  if (s >= 85) return theme.green || "#22C55E";
  if (s >= 70) return theme.accent || "#60A5FA";
  if (s >= 55) return theme.orange || "#F59E0B";
  return theme.red || "#EF4444";
}

function domainIcon(domain) {
  switch (domain) {
    case "health": return "🫀";
    case "fitness": return "🏋️";
    case "finance": return "💰";
    case "project": return "🧱";
    case "learning": return "📚";
    case "business": return "🚀";
    case "family": return "👨‍👩‍👦";
    default: return "🎯";
  }
}

function actionIcon(source) {
  switch (source) {
    case "workout": return "🏋️";
    case "nutrition": return "🥗";
    case "cardio": return "🚶";
    case "habits": return "⚡";
    case "planner": return "📅";
    case "shopping": return "🛒";
    case "finance": return "💰";
    case "learning": return "📚";
    case "business": return "🚀";
    case "project": return "🧱";
    default: return "•";
  }
}

function priorityLabel(priority) {
  if (priority === "high") return "High";
  if (priority === "low") return "Low";
  return "Medium";
}

async function getLatestWeightKg() {
  try {
    const log = await loadWeightLog();
    if (Array.isArray(log) && log.length && log[0]?.kg) {
      return Number(log[0].kg);
    }
  } catch {}
  return null;
}

function ProgressBar({ percent, color, theme }) {
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <View
      style={{
        height: 8,
        borderRadius: 999,
        backgroundColor: theme.border,
        overflow: "hidden",
        marginTop: 10,
      }}
    >
      <View
        style={{
          height: "100%",
          width: `${pct}%`,
          borderRadius: 999,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

function EmptyGoalCard({ styles, theme, onOpenGoalDetails }) {
  return (
    <View style={styles.card}>
      <Text style={styles.sectionLabel}>Primary goal</Text>
      <Text style={styles.emptyTitle}>No primary goal yet</Text>
      <Text style={styles.emptyText}>
        Create one main goal and Kirox can turn the rest of the app into a
        daily mission.
      </Text>
      <TouchableOpacity
        style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
        onPress={onOpenGoalDetails}
        activeOpacity={0.9}
      >
        <Text style={styles.primaryBtnText}>Create goal</Text>
      </TouchableOpacity>
    </View>
  );
}

function MissionRow({ action, styles, theme }) {
  const done = !!action.completed;
  const color =
    action.priority === "high"
      ? theme.accent
      : action.priority === "low"
      ? theme.muted
      : theme.orange || theme.accent;
  return (
    <View style={[styles.actionRow, done && styles.actionDone]}>
      <View
        style={[
          styles.actionCheck,
          {
            borderColor: done ? theme.green : color,
            backgroundColor: done ? `${theme.green}22` : "transparent",
          },
        ]}
      >
        <Text style={[styles.actionCheckText, { color: done ? theme.green : color }]}>
          {done ? "✓" : actionIcon(action.source)}
        </Text>
      </View>
      <View style={{ flex: 1 }}>
        <View style={styles.actionTopLine}>
          <Text style={[styles.actionTitle, done && { color: theme.muted }]}>
            {action.title}
          </Text>
          <Text style={[styles.priorityText, { color }]}>
            {priorityLabel(action.priority)}
          </Text>
        </View>
        {!!action.detail && (
          <Text style={styles.actionDetail} numberOfLines={2}>
            {action.detail}
          </Text>
        )}
      </View>
    </View>
  );
}

export default function MorningBriefing({
  onOpenPlanner,
  onOpenGoalDetails,
  onOpenProgress,
  compact = false,
}) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [goal, setGoal] = useState(null);
  const [progress, setProgress] = useState(null);
  const [actions, setActions] = useState([]);
  const [readiness, setReadiness] = useState(null);
  const [weeklyReview, setWeeklyReview] = useState(null);
  const [buildingPlan, setBuildingPlan] = useState(false);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: {
          flex: 1,
          backgroundColor: theme.bg,
        },
        content: {
          padding: compact ? 12 : 16,
          paddingBottom: 28,
          gap: 14,
        },
        headerRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 2,
        },
        title: {
          color: theme.text,
          fontSize: compact ? 24 : 30,
          fontWeight: "900",
          letterSpacing: -0.8,
        },
        dateText: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "700",
          marginTop: 3,
        },
        card: {
          backgroundColor: theme.card,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 24,
          padding: 18,
          gap: 10,
          overflow: "hidden",
        },
        sectionLabel: {
          color: theme.accent,
          fontSize: 11,
          fontWeight: "900",
          textTransform: "uppercase",
          letterSpacing: 0.7,
        },
        goalTop: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
        goalIcon: {
          width: 44,
          height: 44,
          borderRadius: 14,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: `${theme.accent}22`,
          borderWidth: 1,
          borderColor: `${theme.accent}55`,
        },
        goalIconText: {
          fontSize: 23,
        },
        goalTitle: {
          color: theme.text,
          fontSize: 20,
          fontWeight: "900",
          letterSpacing: -0.4,
        },
        goalMeta: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "700",
          marginTop: 2,
        },
        progressText: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "800",
        },
        progressDetail: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 18,
        },
        twoCol: {
          flexDirection: "row",
          gap: 12,
        },
        miniCard: {
          flex: 1,
          backgroundColor: theme.cardInner || theme.card,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 20,
          padding: 14,
          gap: 6,
          overflow: "hidden",
        },
        readinessScore: {
          fontSize: 36,
          fontWeight: "900",
          letterSpacing: -1,
        },
        readinessLabel: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "900",
        },
        readinessHint: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 17,
        },
        actionRow: {
          flexDirection: "row",
          gap: 12,
          alignItems: "flex-start",
          backgroundColor: theme.cardInner || theme.card,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 16,
          padding: 12,
        },
        actionDone: {
          opacity: 0.75,
        },
        actionCheck: {
          width: 34,
          height: 34,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
        },
        actionCheckText: {
          fontSize: 15,
          fontWeight: "900",
        },
        actionTopLine: {
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 8,
        },
        actionTitle: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "800",
          flex: 1,
          lineHeight: 19,
        },
        actionDetail: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 17,
          marginTop: 3,
        },
        priorityText: {
          fontSize: 10,
          fontWeight: "900",
          textTransform: "uppercase",
        },
        coachText: {
          color: theme.text,
          fontSize: 15,
          lineHeight: 23,
          fontWeight: "600",
        },
        btnRow: {
          flexDirection: "row",
          gap: 10,
          marginTop: 4,
        },
        primaryBtn: {
          borderRadius: 14,
          paddingHorizontal: 14,
          paddingVertical: 11,
          alignItems: "center",
          justifyContent: "center",
        },
        primaryBtnText: {
          color: "#fff",
          fontWeight: "900",
          fontSize: 13,
        },
        secondaryBtn: {
          flex: 1,
          borderRadius: 14,
          paddingHorizontal: 14,
          paddingVertical: 11,
          borderWidth: 1,
          borderColor: theme.border,
          alignItems: "center",
          justifyContent: "center",
        },
        secondaryBtnText: {
          color: theme.text,
          fontWeight: "800",
          fontSize: 13,
        },
        emptyTitle: {
          color: theme.text,
          fontSize: 18,
          fontWeight: "900",
        },
        emptyText: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 19,
        },
        loadingWrap: {
          padding: 30,
          alignItems: "center",
          justifyContent: "center",
        },
        reviewRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 14,
        },
        reviewScoreCircle: {
          width: 74,
          height: 74,
          borderRadius: 37,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 2,
        },
        reviewScoreNum: {
          fontSize: 25,
          fontWeight: "900",
          letterSpacing: -0.8,
        },
        reviewScoreSmall: {
          color: theme.muted,
          fontSize: 10,
          fontWeight: "900",
        },
        reviewTitle: {
          color: theme.text,
          fontSize: 17,
          fontWeight: "900",
        },
        reviewSub: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 18,
          marginTop: 3,
          fontWeight: "650",
        },
        focusBox: {
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          borderRadius: 16,
          padding: 12,
          gap: 4,
        },
        focusLabel: {
          color: theme.muted,
          fontSize: 10,
          fontWeight: "900",
          textTransform: "uppercase",
          letterSpacing: 0.6,
        },
        focusText: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "850",
          lineHeight: 19,
        },
        focusDetail: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 18,
        },
        fullAccentBtn: {
          borderRadius: 14,
          paddingHorizontal: 14,
          paddingVertical: 12,
          alignItems: "center",
          justifyContent: "center",
        },
        fullAccentBtnText: {
          color: "#fff",
          fontWeight: "900",
          fontSize: 13,
        },
      }),
    [theme, compact]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [
        primaryGoal,
        readinessScore,
        dailyActions,
        latestWeightKg,
        weekReview,
      ] = await Promise.all([
        getPrimaryGoal().catch(() => null),
        buildReadinessScore().catch(() => null),
        buildDailyGoalActions(todayKey()).catch(() => []),
        getLatestWeightKg().catch(() => null),
        buildWeeklyReview(new Date()).catch(() => null),
      ]);
      setGoal(primaryGoal);
      setReadiness(readinessScore);
      setActions(dailyActions ?? []);
      setWeeklyReview(weekReview);
      if (primaryGoal) {
        setProgress(calculateGoalProgress(primaryGoal, { latestWeightKg }));
      } else {
        setProgress(null);
      }
    } catch (e) {
      console.log("MorningBriefing load failed", e?.message || e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const handleCreateNextWeekPlan = useCallback(async () => {
    if (buildingPlan) return;

    try {
      setBuildingPlan(true);

      const preview = await buildNextWeekGoalPlan({
        date: new Date(),
        review: weeklyReview,
        goal,
      });

      if (!preview.ok) {
        Alert.alert(
          "No plan created",
          preview.message || "Create a primary goal first."
        );
        return;
      }

      const taskLines = preview.tasks
        .slice(0, 7)
        .map((task) => `\u2022 ${task.dateKey} ${task.time || ""} \u2014 ${task.title}`)
        .join("\n");

      Alert.alert(
        "Create next week plan?",
        `${preview.message}\n\n${taskLines}${
          preview.tasks.length > 7
            ? `\n\n+${preview.tasks.length - 7} more task(s)`
            : ""
        }`,
        [
          {
            text: "Cancel",
            style: "cancel",
            onPress: () => setBuildingPlan(false),
          },
          {
            text: "Add to Planner",
            onPress: async () => {
              try {
                const result = await createNextWeekGoalPlanTodos({
                  date: new Date(),
                  review: weeklyReview,
                  goal,
                });

                Alert.alert(
                  "Planner updated",
                  result.message ||
                    `Added ${result.createdCount || 0} task(s).`
                );

                await load();
              } catch (e) {
                Alert.alert(
                  "Could not create plan",
                  e?.message || "Something went wrong."
                );
              } finally {
                setBuildingPlan(false);
              }
            },
          },
        ]
      );
    } catch (e) {
      Alert.alert(
        "Could not build plan",
        e?.message || "Something went wrong."
      );
      setBuildingPlan(false);
    }
  }, [buildingPlan, weeklyReview, goal, load]);

  const dateLabel = useMemo(() => {
    return new Date().toLocaleDateString(undefined, {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  }, []);

  const readyColor = readinessColor(theme, readiness?.score || 0);

  if (loading) {
    return (
      <View style={[styles.wrap, styles.loadingWrap]}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.wrap}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={theme.accent}
        />
      }
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <View>
          <BackButton />
          <Text style={styles.title}>Morning Briefing</Text>
          <Text style={styles.dateText}>{dateLabel}</Text>
        </View>
      </View>

      {!goal ? (
        <EmptyGoalCard
          styles={styles}
          theme={theme}
          onOpenGoalDetails={onOpenGoalDetails}
        />
      ) : (
      <View style={[styles.card, { borderColor: theme.accent + '55' }]}>
        <LinearGradient
          colors={[theme.accent + '10', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Text style={styles.sectionLabel}>Primary goal</Text>
          <View style={styles.goalTop}>
            <View style={styles.goalIcon}>
              <Text style={styles.goalIconText}>{domainIcon(goal.domain)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.goalTitle}>{goal.title}</Text>
              <Text style={styles.goalMeta}>
                {cleanText(goal.domain, "general").toUpperCase()}
                {goal.targetDate ? ` · Target ${goal.targetDate}` : ""}
              </Text>
            </View>
          </View>
          <View>
            <Text style={styles.progressText}>
              {progress?.label || "0% complete"}
            </Text>
            <ProgressBar
              percent={progress?.percent || 0}
              color={theme.accent}
              theme={theme}
            />
            <Text style={styles.progressDetail}>
              {progress?.detail ||
                "Progress will improve as Kirox gets more data."}
              {progress?.daysRemaining != null
                ? ` ${progress.daysRemaining} day(s) remaining.`
                : ""}
            </Text>
          </View>
        </View>
      )}

      <View style={styles.twoCol}>
        <View style={[styles.miniCard, { borderColor: readyColor + '55' }]}>
          <LinearGradient
            colors={[readyColor + '18', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Text style={styles.sectionLabel}>Readiness</Text>
          <Text style={[styles.readinessScore, { color: readyColor }]}>
            {readiness?.score ?? "--"}
          </Text>
          <Text style={styles.readinessLabel}>
            {readiness?.label || "Unknown"}
          </Text>
        </View>
        <View style={[styles.miniCard, { borderColor: theme.accent + '44' }]}>
          <LinearGradient
            colors={[theme.accent + '12', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Text style={styles.sectionLabel}>Focus</Text>
          <Text style={styles.readinessLabel}>
            {actions?.[0]?.title || "Choose one useful action"}
          </Text>
          <Text style={styles.readinessHint} numberOfLines={3}>
            {actions?.[0]?.detail ||
              "Kirox will build this from your goal, planner and health data."}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>This week</Text>

        {weeklyReview ? (
          <>
            <View style={styles.reviewRow}>
              <View
                style={[
                  styles.reviewScoreCircle,
                  {
                    borderColor: weekScoreColor(theme, weeklyReview.score),
                    backgroundColor: `${weekScoreColor(theme, weeklyReview.score)}18`,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.reviewScoreNum,
                    { color: weekScoreColor(theme, weeklyReview.score) },
                  ]}
                >
                  {weeklyReview.score}
                </Text>
                <Text style={styles.reviewScoreSmall}>/100</Text>
              </View>

              <View style={{ flex: 1 }}>
                <Text style={styles.reviewTitle}>
                  {weeklyReview.label || "Weekly review"}
                </Text>

                <Text style={styles.reviewSub}>
                  {weeklyReview.weekLabel || "This week"} \u00b7{" "}
                  {weeklyReview.workout?.completed || 0} workout
                  {(weeklyReview.workout?.completed || 0) === 1 ? "" : "s"} \u00b7{" "}
                  {weeklyReview.nutrition?.loggedDays || 0}/7 food days logged
                </Text>

                {weeklyReview.goalProgress ? (
                  <Text style={styles.reviewSub}>
                    Goal progress: {weeklyReview.goalProgress.percent}% complete
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={styles.focusBox}>
              <Text style={styles.focusLabel}>Next focus</Text>
              <Text style={styles.focusText}>
                {weeklyReview.nextFocus?.title || "Stay the course"}
              </Text>
              <Text style={styles.focusDetail}>
                {weeklyReview.nextFocus?.detail ||
                  "Keep the main structure and make one small improvement."}
              </Text>
            </View>

            {weeklyReview.risks?.length ? (
              <View style={styles.focusBox}>
                <Text style={styles.focusLabel}>Watch out</Text>
                <Text style={styles.focusDetail}>
                  {weeklyReview.risks.slice(0, 2).join(" ")}
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[
                styles.fullAccentBtn,
                {
                  backgroundColor: theme.accent,
                  opacity: buildingPlan ? 0.7 : 1,
                },
              ]}
              onPress={handleCreateNextWeekPlan}
              disabled={buildingPlan}
              activeOpacity={0.9}
            >
              <Text style={styles.fullAccentBtnText}>
                {buildingPlan ? "Building plan..." : "Create next week plan"}
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          <Text style={styles.readinessHint}>
            Weekly review will appear once Kirox has enough activity, nutrition,
            planner or habit data.
          </Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>Today's mission</Text>
        {actions.length ? (
          actions.map((action) => (
            <MissionRow
              key={action.id}
              action={action}
              styles={styles}
              theme={theme}
            />
          ))
        ) : (
          <Text style={styles.readinessHint}>
            No mission actions yet. Create a goal or add something to today's
            planner.
          </Text>
        )}
        <View style={styles.btnRow}>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={onOpenPlanner}
            activeOpacity={0.9}
          >
            <Text style={styles.secondaryBtnText}>Open Planner</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={onOpenProgress}
            activeOpacity={0.9}
          >
            <Text style={styles.secondaryBtnText}>Progress</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={[styles.card, { borderColor: theme.accent + '44' }]}>
        <LinearGradient
          colors={[theme.accent + '0E', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Text style={styles.sectionLabel}>Kirox coach</Text>
        <Text style={styles.coachText}>
          {readiness?.recommendation ||
            weeklyReview?.nextFocus?.detail ||
            "Set your primary goal and Kirox will turn your day into a plan."}
        </Text>
        <AskKirox context="dashboard" triggerLabel="Ask Kirox" appSummary="" />
      </View>
    </ScrollView>
  );
}
