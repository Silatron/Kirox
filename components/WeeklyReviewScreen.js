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
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import {
    buildNextWeekGoalPlan,
    createNextWeekGoalPlanTodos,
} from "../lib/goalPlannerEngine";
import { buildWeeklyReview } from "../lib/weeklyReviewEngine";
import {
    disableWeeklyReviewReminder,
    enableWeeklyReviewReminder,
    loadWeeklyReviewReminder,
    sendTestWeeklyReviewReminder,
} from "../lib/weeklyReviewReminder";
import AskKirox from "./AskKirox";

function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function scoreColor(theme, score) {
  const s = n(score, 0);
  if (s >= 85) return theme.green || "#22C55E";
  if (s >= 70) return theme.accent || "#60A5FA";
  if (s >= 55) return theme.orange || "#F59E0B";
  return theme.red || "#EF4444";
}

function MetricCard({ label, value, sub, color, styles }) {
  return (
    <View style={styles.metricCard}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, color ? { color } : null]}>{value}</Text>
      {!!sub && <Text style={styles.metricSub}>{sub}</Text>}
    </View>
  );
}

function TextList({ items, empty, styles, dotColor }) {
  const list = Array.isArray(items) ? items : [];

  if (!list.length) {
    return <Text style={styles.mutedText}>{empty}</Text>;
  }

  return (
    <View style={{ gap: 8 }}>
      {list.map((item, index) => (
        <View key={`${item}_${index}`} style={styles.listRow}>
          <View style={[styles.dot, dotColor ? { backgroundColor: dotColor } : null]} />
          <Text style={styles.listText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

function MiniBar({ label, value, max = 100, color, styles, theme }) {
  const pct = Math.max(
    0,
    Math.min(100, max ? (Number(value || 0) / max) * 100 : 0)
  );

  return (
    <View style={styles.miniBarRow}>
      <View style={styles.miniBarHead}>
        <Text style={styles.miniBarLabel}>{label}</Text>
        <Text style={styles.miniBarValue}>{value}</Text>
      </View>
      <View style={styles.miniBarTrack}>
        <View
          style={[
            styles.miniBarFill,
            { width: `${pct}%`, backgroundColor: color || theme.accent },
          ]}
        />
      </View>
    </View>
  );
}

export default function WeeklyReviewScreen({ onBack, onOpenPlanner, onOpenGoals }) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [review, setReview] = useState(null);
  const [buildingPlan, setBuildingPlan] = useState(false);
  const [reminder, setReminder] = useState(null);
  const [reminderBusy, setReminderBusy] = useState(false);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safe: {
          flex: 1,
          backgroundColor: theme.bg,
        },
        content: {
          padding: 16,
          paddingBottom: 32,
          gap: 14,
        },
        header: {
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
        },
        title: {
          color: theme.text,
          fontSize: 30,
          fontWeight: "900",
          letterSpacing: -0.8,
        },
        subtitle: {
          color: theme.muted,
          fontSize: 13,
          fontWeight: "700",
          marginTop: 4,
        },
        backBtn: {
          paddingHorizontal: 12,
          paddingVertical: 9,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.card,
        },
        backBtnText: {
          color: theme.text,
          fontSize: 13,
          fontWeight: "900",
        },
        card: {
          backgroundColor: theme.card,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 22,
          padding: 16,
          gap: 10,
        },
        heroCard: {
          backgroundColor: theme.card,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 24,
          padding: 18,
          gap: 12,
        },
        sectionLabel: {
          color: theme.muted,
          fontSize: 11,
          fontWeight: "900",
          textTransform: "uppercase",
          letterSpacing: 0.7,
        },
        heroRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 14,
        },
        scoreCircle: {
          width: 94,
          height: 94,
          borderRadius: 47,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 2,
        },
        scoreValue: {
          fontSize: 34,
          fontWeight: "900",
          letterSpacing: -1,
        },
        scoreSmall: {
          color: theme.muted,
          fontSize: 11,
          fontWeight: "900",
        },
        heroTitle: {
          color: theme.text,
          fontSize: 22,
          fontWeight: "900",
          letterSpacing: -0.5,
        },
        heroSub: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 19,
          marginTop: 4,
          fontWeight: "650",
        },
        goalText: {
          color: theme.text,
          fontSize: 15,
          fontWeight: "850",
        },
        mutedText: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 19,
        },
        metricGrid: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 10,
        },
        metricCard: {
          width: "48%",
          backgroundColor: theme.cardInner || theme.card,
          borderColor: theme.border,
          borderWidth: 1,
          borderRadius: 18,
          padding: 13,
          gap: 4,
        },
        metricLabel: {
          color: theme.muted,
          fontSize: 11,
          fontWeight: "900",
          textTransform: "uppercase",
        },
        metricValue: {
          color: theme.text,
          fontSize: 24,
          fontWeight: "900",
          letterSpacing: -0.5,
        },
        metricSub: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 17,
        },
        listRow: {
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 9,
        },
        dot: {
          width: 7,
          height: 7,
          borderRadius: 4,
          backgroundColor: theme.accent,
          marginTop: 6,
        },
        listText: {
          flex: 1,
          color: theme.text,
          fontSize: 13,
          lineHeight: 19,
          fontWeight: "700",
        },
        focusTitle: {
          color: theme.text,
          fontSize: 18,
          fontWeight: "900",
        },
        focusDetail: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 20,
        },
        miniBarRow: {
          gap: 6,
        },
        miniBarHead: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        },
        miniBarLabel: {
          color: theme.text,
          fontSize: 13,
          fontWeight: "800",
        },
        miniBarValue: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "900",
        },
        miniBarTrack: {
          height: 8,
          borderRadius: 999,
          backgroundColor: theme.border,
          overflow: "hidden",
        },
        miniBarFill: {
          height: "100%",
          borderRadius: 999,
        },
        btnRow: {
          flexDirection: "row",
          gap: 10,
        },
        secondaryBtn: {
          flex: 1,
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          borderRadius: 14,
          paddingVertical: 12,
          alignItems: "center",
        },
        secondaryBtnText: {
          color: theme.text,
          fontWeight: "900",
          fontSize: 13,
        },
        loadingWrap: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
        },
      }),
    [theme]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [result, reminderState] = await Promise.all([
        buildWeeklyReview(new Date()),
        loadWeeklyReviewReminder(),
      ]);

      setReview(result);
      setReminder(reminderState);
    } catch (e) {
      console.log("WeeklyReviewScreen load failed", e?.message || e);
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
        review,
      });

      if (!preview.ok) {
        Alert.alert("No plan created", preview.message || "Create a primary goal first.");
        return;
      }

      const taskLines = preview.tasks
        .slice(0, 8)
        .map((task) => `• ${task.dateKey} ${task.time || ""} — ${task.title}`)
        .join("\n");

      const narrativePreview = review?.narrative ? `\n\n${review.narrative.substring(0, 140)}${review.narrative.length > 140 ? "..." : ""}` : "";

      let nutritionNote = "";
      if (review?.nutrition && review.nutrition.targetProtein > 0) {
        const deficit = review.nutrition.targetProtein - review.nutrition.avgProtein;
        if (deficit > 20) {
          nutritionNote = `\n\nNutrition alert from review: Avg protein ${review.nutrition.avgProtein}g vs target ${review.nutrition.targetProtein}g (${review.nutrition.proteinHitDays} hits). Plan will include high-protein anchors and shopping tasks.`;
        }
      }

      Alert.alert(
        "Create next week plan?",
        `${preview.message}\n\n${taskLines}${
          preview.tasks.length > 8 ? `\n\n+${preview.tasks.length - 8} more task(s)` : ""
        }${narrativePreview}${nutritionNote}`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Add to Planner",
            onPress: async () => {
              try {
                setBuildingPlan(true);

                const result = await createNextWeekGoalPlanTodos({
                  date: new Date(),
                  review,
                });

                const narrativeLine = review?.narrative ? `\n\n${review.narrative.slice(0, 160)}${review.narrative.length > 160 ? "…" : ""}` : "";
                Alert.alert(
                  "Planner updated",
                  (result.message || `Added ${result.createdCount || 0} task(s).`) + narrativeLine
                );
              } catch (e) {
                Alert.alert("Could not create plan", e?.message || "Something went wrong.");
              } finally {
                setBuildingPlan(false);
              }
            },
          },
        ]
      );
    } catch (e) {
      Alert.alert("Could not build plan", e?.message || "Something went wrong.");
    } finally {
      setBuildingPlan(false);
    }
  }, [buildingPlan, review]);

  const handleToggleWeeklyReminder = useCallback(async () => {
    if (reminderBusy) return;

    try {
      setReminderBusy(true);

      const result = reminder?.enabled
        ? await disableWeeklyReviewReminder()
        : await enableWeeklyReviewReminder({
            weekday: 1,
            hour: 17,
            minute: 30,
          });

      setReminder(result.state || null);

      Alert.alert(
        result.enabled ? "Reminder enabled" : "Reminder disabled",
        result.message || "Weekly review reminder updated."
      );
    } catch (e) {
      Alert.alert("Reminder error", e?.message || "Could not update reminder.");
    } finally {
      setReminderBusy(false);
    }
  }, [reminder, reminderBusy]);

  const handleSendTestReminder = useCallback(async () => {
    if (reminderBusy) return;

    try {
      setReminderBusy(true);
      const result = await sendTestWeeklyReviewReminder();

      Alert.alert(
        result.ok ? "Test sent" : "Could not send test",
        result.message || "Test reminder finished."
      );
    } catch (e) {
      Alert.alert("Reminder error", e?.message || "Could not send test reminder.");
    } finally {
      setReminderBusy(false);
    }
  }, [reminderBusy]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={theme.accent} />
        </View>
      </SafeAreaView>
    );
  }

  const color = scoreColor(theme, review?.score || 0);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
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
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Weekly Review</Text>
            <Text style={styles.subtitle}>{review?.weekLabel || "This week"}</Text>
          </View>
          {onBack ? (
            <TouchableOpacity style={styles.backBtn} onPress={onBack}>
              <Text style={styles.backBtnText}>Back</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.heroCard}>
          <Text style={styles.sectionLabel}>Kirox review</Text>
          <View style={styles.heroRow}>
            <View
              style={[
                styles.scoreCircle,
                { borderColor: color, backgroundColor: `${color}18` },
              ]}
            >
              <Text style={[styles.scoreValue, { color }]}>
                {review?.score ?? "--"}
              </Text>
              <Text style={styles.scoreSmall}>/100</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>{review?.label || "Review"}</Text>
              <Text style={styles.heroSub}>
                {review?.goal
                  ? `Primary goal: ${review.goal.title}`
                  : "No primary goal set yet. Add one so Kirox can judge the week properly."}
              </Text>
              {review?.goalProgress ? (
                <Text style={[styles.goalText, { marginTop: 8 }]}>
                  Goal progress: {review.goalProgress.percent}% complete
                </Text>
              ) : null}
              {review?.nutrition && review.nutrition.targetProtein > 0 && (
                <Text style={[styles.goalText, { marginTop: 6, fontSize: 13 }]}>
                  Nutrition: {review.nutrition.proteinHitDays}/7 protein hits • avg {review.nutrition.avgProtein}g (target ~{review.nutrition.targetProtein}g)
                  {review.nutrition.proteinHitDays < 4 ? " — boost for better recovery & calorie control" : ""}
                </Text>
              )}
            </View>
          </View>
        </View>

        <View style={styles.metricGrid}>
          <MetricCard
            label="Workouts"
            value={String(review?.workout?.completed ?? 0)}
            sub={`${review?.workout?.volume ?? 0}kg volume`}
            styles={styles}
          />
          <MetricCard
            label="Protein"
            value={`${review?.nutrition?.avgProtein ?? 0}g`}
            sub={`${review?.nutrition?.proteinHitDays ?? 0} days hit`}
            styles={styles}
          />
          <MetricCard
            label="Cardio"
            value={`${review?.cardio?.minutes ?? 0}m`}
            sub={`${review?.cardio?.distanceKm ?? 0} km`}
            styles={styles}
          />
          <MetricCard
            label="Sleep"
            value={`${review?.sleep?.avgHours ?? 0}h`}
            sub={`${review?.sleep?.loggedDays ?? 0} nights logged`}
            styles={styles}
          />
          <MetricCard
            label="Habits"
            value={`${review?.habits?.completionRate ?? 0}%`}
            sub={`${review?.habits?.completions ?? 0}/${review?.habits?.possible ?? 0} done`}
            styles={styles}
          />
          <MetricCard
            label="Planner"
            value={`${review?.tasks?.completionRate ?? 0}%`}
            sub={`${review?.tasks?.done ?? 0}/${review?.tasks?.total ?? 0} tasks`}
            styles={styles}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Highlights</Text>
          <TextList
            items={review?.highlights}
            empty="No major highlights yet. Log more data this week and Kirox will have more to celebrate."
            styles={styles}
            dotColor={theme.green}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Watch outs</Text>
          <TextList
            items={review?.risks}
            empty="No major red flags this week."
            styles={styles}
            dotColor={theme.orange || theme.red}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>AI Coach Debrief</Text>
          <Text style={styles.mutedText} numberOfLines={3}>
            {review?.narrative || "No narrative available."}
          </Text>
          <Text style={styles.sectionLabel}>Next week focus</Text>
          <Text style={styles.focusTitle}>
            {review?.nextFocus?.title || "Stay the course"}
          </Text>
          <Text style={styles.focusDetail}>
            {review?.nextFocus?.detail ||
              "Keep the main structure and make one small improvement."}
          </Text>
          <TextList
            items={review?.recommendedActions}
            empty="No recommended actions yet."
            styles={styles}
            dotColor={theme.accent}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Week pattern</Text>
          <MiniBar
            label="Nutrition logging"
            value={review?.nutrition?.loggedDays ?? 0}
            max={7}
            color={theme.green}
            styles={styles}
            theme={theme}
          />
          <MiniBar
            label="Protein hit days"
            value={review?.nutrition?.proteinHitDays ?? 0}
            max={7}
            color={theme.accent}
            styles={styles}
            theme={theme}
          />
          <MiniBar
            label="Habit completion"
            value={review?.habits?.completionRate ?? 0}
            max={100}
            color={theme.orange || theme.accent}
            styles={styles}
            theme={theme}
          />
          <MiniBar
            label="Planner completion"
            value={review?.tasks?.completionRate ?? 0}
            max={100}
            color={theme.purple || theme.accent}
            styles={styles}
            theme={theme}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Ask Kirox</Text>
          <Text style={styles.mutedText}>
            Ask what to change next week, what slipped, or how to improve the
            score.
          </Text>
          <AskKirox
            context="weekly_review"
            triggerLabel="Ask about this review"
            appSummary={review?.narrative || review?.summaryText || ""}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Plan next week</Text>
          <Text style={styles.mutedText}>
            Kirox uses the full review (score, narrative, focus, actions) to generate a personalized plan.
          </Text>

          <TouchableOpacity
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: theme.accent,
                borderColor: theme.accent,
              },
            ]}
            onPress={handleCreateNextWeekPlan}
            disabled={buildingPlan}
          >
            <Text style={[styles.secondaryBtnText, { color: "#fff" }]}>
              {buildingPlan ? "Building plan..." : "Create next week plan"}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Weekly review reminder</Text>

          <Text style={styles.mutedText}>
            {reminder?.enabled
              ? "Kirox will remind you every Sunday at 17:30 to review the week and build the next plan."
              : "Turn this on so Kirox reminds you to review the week and generate next week's plan."}
          </Text>

          <View style={styles.btnRow}>
            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                reminder?.enabled
                  ? {
                      borderColor: theme.red,
                      backgroundColor: `${theme.red}18`,
                    }
                  : {
                      backgroundColor: theme.accent,
                      borderColor: theme.accent,
                    },
              ]}
              onPress={handleToggleWeeklyReminder}
              disabled={reminderBusy}
            >
              <Text
                style={[
                  styles.secondaryBtnText,
                  reminder?.enabled ? { color: theme.red } : { color: "#fff" },
                ]}
              >
                {reminderBusy
                  ? "Updating..."
                  : reminder?.enabled
                  ? "Turn off reminder"
                  : "Turn on Sunday reminder"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleSendTestReminder}
              disabled={reminderBusy}
            >
              <Text style={styles.secondaryBtnText}>Test</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.btnRow}>
          <TouchableOpacity style={styles.secondaryBtn} onPress={onOpenPlanner}>
            <Text style={styles.secondaryBtnText}>Open Planner</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={onOpenGoals}>
            <Text style={styles.secondaryBtnText}>Goals</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
