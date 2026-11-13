import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import {
    GOAL_DOMAINS,
    GOAL_MODULES,
    addGoal,
    calculateGoalProgress,
    deleteGoal,
    loadGoals,
    updateGoal,
} from "../lib/goalEngine";
import { loadWeightLog } from "../lib/weightStore";
import { formatMoney, parseAmount, withBalanceUpdate } from "../lib/goalMath";
import KIcon from "./ui/KIcon";

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function n(value, fallback = 0) {
  const parsed = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function addMonths(months = 6) {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

function domainLabel(domain) {
  switch (domain) {
    case "health": return "Health";
    case "fitness": return "Fitness";
    case "finance": return "Finance";
    case "project": return "Project";
    case "learning": return "Learning";
    case "business": return "Business";
    case "family": return "Family";
    default: return "General";
  }
}

function domainIcon(domain) {
  switch (domain) {
    case "health": return "heart-outline";
    case "fitness": return "barbell-outline";
    case "finance": return "wallet-outline";
    case "project": return "construct-outline";
    case "learning": return "book-outline";
    case "business": return "briefcase-outline";
    case "family": return "people-outline";
    default: return "flag-outline";
  }
}

function moduleLabel(module) {
  switch (module) {
    case "planner": return "Planner";
    case "workout": return "Workouts";
    case "nutrition": return "Nutrition";
    case "habits": return "Habits";
    case "shopping": return "Shopping";
    case "calendar": return "Calendar";
    case "photos": return "Photos";
    case "measurements": return "Measurements";
    case "cardio": return "Cardio";
    case "notes": return "Notes";
    default: return module;
  }
}

function defaultModulesForDomain(domain) {
  switch (domain) {
    case "health":
      return ["planner", "nutrition", "workout", "habits", "cardio", "photos", "measurements"];
    case "fitness":
      return ["planner", "workout", "nutrition", "cardio", "habits"];
    case "finance":
      return ["planner", "habits", "calendar", "notes"];
    case "project":
    case "business":
    case "learning":
      return ["planner", "calendar", "habits", "notes"];
    case "family":
      return ["planner", "calendar", "shopping", "habits"];
    default:
      return ["planner", "habits", "calendar", "notes"];
  }
}

async function getLatestWeightKg() {
  try {
    const log = await loadWeightLog();
    if (Array.isArray(log) && log.length && log[0]?.kg) return Number(log[0].kg);
  } catch {}
  return null;
}

function GoalCard({
  goal,
  onEdit,
  onPrimary,
  onPause,
  onComplete,
  onDelete,
  styles,
  theme,
  latestWeightKg,
  onUpdateBalance,
}) {
  const progress = calculateGoalProgress(goal, { latestWeightKg });
  const isPrimary = goal.priority === "primary" && goal.status === "active";
  const [balanceText, setBalanceText] = useState("");
  const paceTone =
    progress.status === "behind" || progress.status === "overdue"
      ? theme.red
      : progress.status === "ahead" || progress.status === "complete"
      ? theme.green || theme.accent
      : theme.muted;
  const paceLabel = {
    behind: "Behind pace",
    ahead: "Ahead of pace",
    overdue: "Past target date",
    complete: "Complete",
  }[progress.status];
  const saveBalance = () => {
    const value = parseAmount(balanceText);
    if (value == null) {
      Alert.alert("Enter an amount", "For example 2500 or $2,500.");
      return;
    }
    onUpdateBalance?.(goal, value);
    setBalanceText("");
  };
  return (
    <View style={[styles.goalCard, isPrimary && styles.goalCardPrimary]}>
      <View style={styles.goalTopRow}>
        <View style={styles.goalIcon}>
          <KIcon name={domainIcon(goal.domain)} size={22} color={theme.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={styles.goalTitleRow}>
            <Text style={styles.goalTitle}>{goal.title}</Text>
            {isPrimary ? (
              <View style={styles.primaryBadge}>
                <Text style={styles.primaryBadgeText}>Primary</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.goalMeta}>
            {domainLabel(goal.domain)} · {goal.status}
            {goal.targetDate ? ` · Target ${goal.targetDate}` : ""}
          </Text>
        </View>
      </View>
      {!!goal.why && <Text style={styles.goalWhy}>{goal.why}</Text>}
      <View style={styles.progressWrap}>
        <View style={styles.progressHead}>
          <Text style={styles.progressText}>{progress.label}</Text>
          {progress.daysRemaining != null ? (
            <Text style={styles.progressDays}>{progress.daysRemaining} days left</Text>
          ) : null}
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress.percent}%` }]} />
        </View>
        <Text style={styles.progressDetail}>{progress.detail}</Text>
        {paceLabel ? (
          <Text style={[styles.progressDetail, { color: paceTone, fontWeight: "800", marginTop: 4 }]}>
            {paceLabel}
            {progress.expectedPercent != null && progress.status !== "complete"
              ? ` · about ${progress.expectedPercent}% expected by now`
              : ""}
          </Text>
        ) : null}
        {goal.domain === "finance" && goal.status === "active" && onUpdateBalance ? (
          <View style={{ flexDirection: "row", gap: 8, marginTop: 10, alignItems: "center" }}>
            <TextInput
              value={balanceText}
              onChangeText={setBalanceText}
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              keyboardType="decimal-pad"
              placeholder={
                progress.finance
                  ? `Balance now (was ${formatMoney(progress.finance.current)})`
                  : "Balance now"
              }
              placeholderTextColor={theme.muted}
              returnKeyType="done"
              onSubmitEditing={saveBalance}
            />
            <TouchableOpacity style={styles.smallBtn} onPress={saveBalance}>
              <Text style={styles.smallBtnText}>Update</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
      {Array.isArray(goal.modules) && goal.modules.length ? (
        <View style={styles.moduleWrap}>
          {goal.modules.slice(0, 6).map((module) => (
            <View key={module} style={styles.modulePill}>
              <Text style={styles.modulePillText}>{moduleLabel(module)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.cardActions}>
        {!isPrimary && goal.status === "active" ? (
          <TouchableOpacity style={styles.smallBtn} onPress={() => onPrimary(goal)}>
            <Text style={styles.smallBtnText}>Make primary</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.smallBtn} onPress={() => onEdit(goal)}>
          <Text style={styles.smallBtnText}>Edit</Text>
        </TouchableOpacity>
        {goal.status === "active" ? (
          <TouchableOpacity style={styles.smallBtn} onPress={() => onPause(goal)}>
            <Text style={styles.smallBtnText}>Pause</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.smallBtn} onPress={() => onPrimary(goal)}>
            <Text style={styles.smallBtnText}>Activate</Text>
          </TouchableOpacity>
        )}
        {goal.status !== "completed" ? (
          <TouchableOpacity style={styles.smallBtn} onPress={() => onComplete(goal)}>
            <Text style={styles.smallBtnText}>Complete</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[styles.smallBtn, styles.deleteBtn]}
          onPress={() => onDelete(goal)}
        >
          <Text style={[styles.smallBtnText, { color: theme.red }]}>Delete</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function GoalEditorModal({ visible, goal, onClose, onSave, styles, theme }) {
  const editing = !!goal?.id;
  const [title, setTitle] = useState("");
  const [domain, setDomain] = useState("general");
  const [why, setWhy] = useState("");
  const [targetDate, setTargetDate] = useState(addMonths(6));
  const [priority, setPriority] = useState("primary");
  const [modules, setModules] = useState(defaultModulesForDomain("general"));
  const [weeklyFocus, setWeeklyFocus] = useState("");
  const [blockersText, setBlockersText] = useState("");
  const [startWeightKg, setStartWeightKg] = useState("");
  const [currentWeightKg, setCurrentWeightKg] = useState("");
  const [targetWeightKg, setTargetWeightKg] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [currentAmount, setCurrentAmount] = useState("");

  useEffect(() => {
    if (!visible) return;
    const g = goal || {};
    setTitle(cleanText(g.title));
    setDomain(cleanText(g.domain, "general"));
    setWhy(cleanText(g.why));
    setTargetDate(cleanText(g.targetDate, addMonths(6)));
    setPriority(cleanText(g.priority, "primary"));
    setModules(
      Array.isArray(g.modules) && g.modules.length
        ? g.modules
        : defaultModulesForDomain(cleanText(g.domain, "general"))
    );
    setWeeklyFocus(cleanText(g.weeklyFocus));
    setBlockersText(Array.isArray(g.blockers) ? g.blockers.join(", ") : "");
    setStartWeightKg(g.metrics?.startWeightKg != null ? String(g.metrics.startWeightKg) : "");
    setCurrentWeightKg(
      g.metrics?.currentWeightKg != null ? String(g.metrics.currentWeightKg) : ""
    );
    setTargetWeightKg(
      g.metrics?.targetWeightKg != null ? String(g.metrics.targetWeightKg) : ""
    );
    setTargetAmount(g.metrics?.targetAmount != null ? String(g.metrics.targetAmount) : "");
    setCurrentAmount(g.metrics?.currentAmount != null ? String(g.metrics.currentAmount) : "");
  }, [visible, goal]);

  const pickDomain = (nextDomain) => {
    setDomain(nextDomain);
    if (!editing) {
      setModules(defaultModulesForDomain(nextDomain));
    }
  };

  const toggleModule = (module) => {
    setModules((prev) => {
      if (prev.includes(module)) return prev.filter((m) => m !== module);
      return [...prev, module];
    });
  };

  const handleSave = () => {
    if (!title.trim()) {
      Alert.alert("Goal needs a title", "Give the goal a clear name first.");
      return;
    }
    // Keep what's already stored (balance history, manual progress) and change only what was edited
    let metrics = { ...(goal?.metrics || {}) };
    if (domain === "health" || domain === "fitness") {
      if (startWeightKg) metrics.startWeightKg = n(startWeightKg);
      if (currentWeightKg) metrics.currentWeightKg = n(currentWeightKg);
      if (targetWeightKg) metrics.targetWeightKg = n(targetWeightKg);
    }
    if (domain === "finance") {
      const target = parseAmount(targetAmount);
      const current = parseAmount(currentAmount);
      if (targetAmount && target == null) {
        Alert.alert("Check the target", "Enter the target as a number, e.g. 10000 or $10,000.");
        return;
      }
      if (target != null) metrics.targetAmount = target;
      if (current != null && current !== parseAmount(goal?.metrics?.currentAmount)) {
        metrics = withBalanceUpdate(metrics, current);
      }
      if (metrics.startAmount == null && current != null) {
        // Saving starts from what you have now; paying down a debt starts from what you owe
        metrics.startAmount = target != null && target < current ? current : 0;
      }
    }
    onSave({
      ...(goal || {}),
      title: title.trim(),
      domain,
      why: why.trim(),
      targetDate: targetDate.trim(),
      priority,
      status: goal?.status || "active",
      modules,
      weeklyFocus: weeklyFocus.trim(),
      blockers: blockersText
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
      metrics,
    });
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalKeyboard}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>{editing ? "Edit goal" : "Create goal"}</Text>
                <Text style={styles.modalSub}>Build the thing Kirox will plan around.</Text>
              </View>
              <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 20 }}
            >
              <Text style={styles.inputLabel}>Goal title</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                style={styles.input}
                placeholder="Lose 15kg, build container house, save $10k..."
                placeholderTextColor={theme.muted}
              />
              <Text style={styles.inputLabel}>Why does this matter?</Text>
              <TextInput
                value={why}
                onChangeText={setWhy}
                style={[styles.input, styles.textArea]}
                placeholder="Energy, confidence, family, business, money, health..."
                placeholderTextColor={theme.muted}
                multiline
              />
              <Text style={styles.inputLabel}>Goal type</Text>
              <View style={styles.chipWrap}>
                {GOAL_DOMAINS.map((d) => {
                  const active = domain === d;
                  return (
                    <TouchableOpacity
                      key={d}
                      style={[styles.chip, active && styles.chipActive, { flexDirection: "row", alignItems: "center", gap: 6 }]}
                      onPress={() => pickDomain(d)}
                    >
                      <KIcon name={domainIcon(d)} size={14} color={active ? theme.accent : theme.muted} />
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {domainLabel(d)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.rowTwo}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Target date</Text>
                  <TextInput
                    value={targetDate}
                    onChangeText={setTargetDate}
                    style={styles.input}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={theme.muted}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Priority</Text>
                  <View style={styles.segmentRow}>
                    {["primary", "secondary"].map((p) => {
                      const active = priority === p;
                      return (
                        <TouchableOpacity
                          key={p}
                          style={[styles.segment, active && styles.segmentActive]}
                          onPress={() => setPriority(p)}
                        >
                          <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                            {p}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>
              {(domain === "health" || domain === "fitness") && (
                <View style={styles.metricBox}>
                  <Text style={styles.metricTitle}>Health metrics</Text>
                  <View style={styles.rowThree}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.inputLabel}>Start kg</Text>
                      <TextInput
                        value={startWeightKg}
                        onChangeText={setStartWeightKg}
                        style={styles.input}
                        keyboardType="decimal-pad"
                        placeholder="100"
                        placeholderTextColor={theme.muted}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.inputLabel}>Current kg</Text>
                      <TextInput
                        value={currentWeightKg}
                        onChangeText={setCurrentWeightKg}
                        style={styles.input}
                        keyboardType="decimal-pad"
                        placeholder="96"
                        placeholderTextColor={theme.muted}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.inputLabel}>Target kg</Text>
                      <TextInput
                        value={targetWeightKg}
                        onChangeText={setTargetWeightKg}
                        style={styles.input}
                        keyboardType="decimal-pad"
                        placeholder="85"
                        placeholderTextColor={theme.muted}
                      />
                    </View>
                  </View>
                </View>
              )}
              {domain === "finance" && (
                <View style={styles.metricBox}>
                  <Text style={styles.metricTitle}>Finance metrics</Text>
                  <View style={styles.rowTwo}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.inputLabel}>Balance now</Text>
                      <TextInput
                        value={currentAmount}
                        onChangeText={setCurrentAmount}
                        style={styles.input}
                        keyboardType="decimal-pad"
                        placeholder="1000"
                        placeholderTextColor={theme.muted}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.inputLabel}>Target</Text>
                      <TextInput
                        value={targetAmount}
                        onChangeText={setTargetAmount}
                        style={styles.input}
                        keyboardType="decimal-pad"
                        placeholder="10000"
                        placeholderTextColor={theme.muted}
                      />
                    </View>
                  </View>
                  <Text style={[styles.inputLabel, { marginTop: 6, textTransform: "none", fontWeight: "600", letterSpacing: 0 }]}>
                    Saving: balance now and the amount you want. Paying off a debt: what you owe now, and 0 as the target. Update the balance from the goal card and Kirox tracks your pace.
                  </Text>
                </View>
              )}
              <Text style={styles.inputLabel}>Kirox modules for this goal</Text>
              <View style={styles.chipWrap}>
                {GOAL_MODULES.map((module) => {
                  const active = modules.includes(module);
                  return (
                    <TouchableOpacity
                      key={module}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => toggleModule(module)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {moduleLabel(module)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={styles.inputLabel}>Weekly focus</Text>
              <TextInput
                value={weeklyFocus}
                onChangeText={setWeeklyFocus}
                style={styles.input}
                placeholder="Hit protein, complete 4 workouts, finish the next milestone..."
                placeholderTextColor={theme.muted}
              />
              <Text style={styles.inputLabel}>Blockers</Text>
              <TextInput
                value={blockersText}
                onChangeText={setBlockersText}
                style={styles.input}
                placeholder="Evening snacking, busy schedule, lack of time..."
                placeholderTextColor={theme.muted}
              />
            </ScrollView>
            <View style={styles.modalFooter}>
              <TouchableOpacity style={styles.footerBtnSecondary} onPress={onClose}>
                <Text style={styles.footerBtnSecondaryText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.footerBtnPrimary} onPress={handleSave}>
                <Text style={styles.footerBtnPrimaryText}>Save goal</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

export default function GoalSetupScreen({ onBack }) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [goals, setGoals] = useState([]);
  const [latestWeightKg, setLatestWeightKg] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState(null);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safe: {
          flex: 1,
          backgroundColor: theme.bg,
        },
        content: {
          padding: 16,
          paddingBottom: 34,
        },
        header: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 16,
        },
        backBtn: {
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.border,
        },
        backBtnText: {
          color: theme.text,
          fontWeight: "800",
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
          fontWeight: "650",
          marginTop: 4,
          lineHeight: 19,
        },
        addBtn: {
          backgroundColor: theme.accent,
          paddingHorizontal: 14,
          paddingVertical: 11,
          borderRadius: 14,
        },
        addBtnText: {
          color: "#fff",
          fontWeight: "900",
        },
        explainer: {
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 22,
          padding: 16,
          marginBottom: 14,
        },
        explainerTitle: {
          color: theme.text,
          fontSize: 17,
          fontWeight: "900",
        },
        explainerText: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 20,
          marginTop: 6,
        },
        goalCard: {
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 22,
          padding: 16,
          marginBottom: 14,
          gap: 10,
        },
        goalCardPrimary: {
          borderColor: theme.accent,
        },
        goalTopRow: {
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
          fontSize: 22,
        },
        goalTitleRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        },
        goalTitle: {
          color: theme.text,
          fontSize: 18,
          fontWeight: "900",
          flex: 1,
        },
        goalMeta: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "700",
          marginTop: 3,
          textTransform: "capitalize",
        },
        primaryBadge: {
          backgroundColor: `${theme.accent}22`,
          borderColor: `${theme.accent}55`,
          borderWidth: 1,
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 999,
        },
        primaryBadgeText: {
          color: theme.accent,
          fontSize: 10,
          fontWeight: "900",
          textTransform: "uppercase",
        },
        goalWhy: {
          color: theme.text,
          fontSize: 13,
          lineHeight: 20,
          fontWeight: "650",
        },
        progressWrap: {
          gap: 6,
        },
        progressHead: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        },
        progressText: {
          color: theme.text,
          fontSize: 13,
          fontWeight: "900",
        },
        progressDays: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "750",
        },
        progressTrack: {
          height: 8,
          borderRadius: 999,
          overflow: "hidden",
          backgroundColor: theme.border,
        },
        progressFill: {
          height: "100%",
          backgroundColor: theme.accent,
          borderRadius: 999,
        },
        progressDetail: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 17,
        },
        moduleWrap: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 6,
        },
        modulePill: {
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          paddingHorizontal: 9,
          paddingVertical: 5,
          borderRadius: 999,
        },
        modulePillText: {
          color: theme.muted,
          fontSize: 11,
          fontWeight: "800",
        },
        cardActions: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
          marginTop: 2,
        },
        smallBtn: {
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 10,
          paddingHorizontal: 10,
          paddingVertical: 8,
          backgroundColor: theme.cardInner || theme.card,
        },
        deleteBtn: {
          borderColor: `${theme.red}55`,
        },
        smallBtnText: {
          color: theme.text,
          fontSize: 12,
          fontWeight: "850",
        },
        emptyCard: {
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 22,
          padding: 20,
          alignItems: "center",
          gap: 10,
        },
        emptyIcon: {
          fontSize: 36,
        },
        emptyTitle: {
          color: theme.text,
          fontSize: 20,
          fontWeight: "900",
        },
        emptyText: {
          color: theme.muted,
          fontSize: 13,
          textAlign: "center",
          lineHeight: 20,
        },
        modalOverlay: {
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.72)",
          justifyContent: "flex-end",
        },
        modalKeyboard: {
          flex: 1,
          justifyContent: "flex-end",
        },
        modalCard: {
          maxHeight: "94%",
          backgroundColor: theme.bg,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          borderWidth: 1,
          borderColor: theme.border,
          padding: 16,
        },
        modalHeader: {
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          marginBottom: 14,
        },
        modalTitle: {
          color: theme.text,
          fontSize: 24,
          fontWeight: "900",
          letterSpacing: -0.5,
        },
        modalSub: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "700",
          marginTop: 3,
        },
        closeBtn: {
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
        },
        closeBtnText: {
          color: theme.text,
          fontWeight: "900",
        },
        inputLabel: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "900",
          textTransform: "uppercase",
          letterSpacing: 0.5,
          marginBottom: 7,
          marginTop: 12,
        },
        input: {
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 14,
          paddingHorizontal: 13,
          paddingVertical: 12,
          color: theme.text,
          fontSize: 14,
          fontWeight: "700",
        },
        textArea: {
          minHeight: 78,
          textAlignVertical: "top",
        },
        chipWrap: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
        },
        chip: {
          borderRadius: 999,
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.card,
          paddingHorizontal: 11,
          paddingVertical: 9,
        },
        chipActive: {
          backgroundColor: `${theme.accent}22`,
          borderColor: theme.accent,
        },
        chipText: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "850",
        },
        chipTextActive: {
          color: theme.text,
        },
        rowTwo: {
          flexDirection: "row",
          gap: 10,
        },
        rowThree: {
          flexDirection: "row",
          gap: 8,
        },
        segmentRow: {
          flexDirection: "row",
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 14,
          overflow: "hidden",
          backgroundColor: theme.card,
        },
        segment: {
          flex: 1,
          paddingVertical: 12,
          alignItems: "center",
        },
        segmentActive: {
          backgroundColor: theme.accent,
        },
        segmentText: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "900",
          textTransform: "capitalize",
        },
        segmentTextActive: {
          color: "#fff",
        },
        metricBox: {
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          borderRadius: 18,
          padding: 12,
          marginTop: 12,
        },
        metricTitle: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "900",
          marginBottom: 2,
        },
        modalFooter: {
          flexDirection: "row",
          gap: 10,
          paddingTop: 12,
          borderTopWidth: 1,
          borderTopColor: theme.border,
        },
        footerBtnSecondary: {
          flex: 1,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 14,
          paddingVertical: 13,
          alignItems: "center",
        },
        footerBtnSecondaryText: {
          color: theme.text,
          fontWeight: "900",
        },
        footerBtnPrimary: {
          flex: 1,
          backgroundColor: theme.accent,
          borderRadius: 14,
          paddingVertical: 13,
          alignItems: "center",
        },
        footerBtnPrimaryText: {
          color: "#fff",
          fontWeight: "900",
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
      const [loadedGoals, weight] = await Promise.all([loadGoals(), getLatestWeightKg()]);
      setGoals(loadedGoals);
      setLatestWeightKg(weight);
    } catch (e) {
      console.log("GoalSetupScreen load failed", e?.message || e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingGoal(null);
    setEditorOpen(true);
  };

  const openEdit = (goal) => {
    setEditingGoal(goal);
    setEditorOpen(true);
  };

  const handleSave = async (payload) => {
    try {
      if (payload.id) {
        await updateGoal(payload.id, payload);
      } else {
        await addGoal(payload);
      }
      setEditorOpen(false);
      setEditingGoal(null);
      await load();
    } catch (e) {
      Alert.alert("Could not save goal", e?.message || "Something went wrong.");
    }
  };

  const handlePrimary = async (goal) => {
    await updateGoal(goal.id, {
      status: "active",
      priority: "primary",
      updatedAt: new Date().toISOString(),
    });
    await load();
  };

  const handleUpdateBalance = async (goal, amount) => {
    try {
      await updateGoal(goal.id, { metrics: withBalanceUpdate(goal.metrics || {}, amount) });
      await load();
    } catch (e) {
      Alert.alert("Could not update", e?.message || "Something went wrong.");
    }
  };

  const handlePause = async (goal) => {
    await updateGoal(goal.id, {
      status: "paused",
      priority: goal.priority === "primary" ? "secondary" : goal.priority,
    });
    await load();
  };

  const handleComplete = async (goal) => {
    await updateGoal(goal.id, {
      status: "completed",
      priority: "secondary",
      metrics: { ...(goal.metrics || {}), progressPercent: 100 },
    });
    await load();
  };

  const handleDelete = (goal) => {
    Alert.alert("Delete goal?", `This will remove "${goal.title}".`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await deleteGoal(goal.id);
          await load();
        },
      },
    ]);
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={theme.accent} />
        </View>
      </SafeAreaView>
    );
  }

  const activeGoals = goals.filter((goal) => goal.status === "active");
  const otherGoals = goals.filter((goal) => goal.status !== "active");

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            {onBack ? (
              <TouchableOpacity style={styles.backBtn} onPress={onBack}>
                <Text style={styles.backBtnText}>Back</Text>
              </TouchableOpacity>
            ) : null}
            <Text style={[styles.title, { marginTop: onBack ? 12 : 0 }]}>Goals</Text>
            <Text style={styles.subtitle}>
              Goals are the brain of Kirox. They decide what your briefing, planner, coaching and
              tracking should care about.
            </Text>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={openCreate}>
            <Text style={styles.addBtnText}>+ Goal</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.explainer}>
          <Text style={styles.explainerTitle}>Personal OS mode</Text>
          <Text style={styles.explainerText}>
            Set one primary goal. Kirox will use it to build your daily mission, readiness advice
            and weekly reviews. Other goals can stay secondary.
          </Text>
        </View>
        {goals.length === 0 ? (
          <View style={styles.emptyCard}>
            <KIcon name="flag-outline" size={40} color={theme.accent} style={{ marginBottom: 10 }} />
            <Text style={styles.emptyTitle}>No goals yet</Text>
            <Text style={styles.emptyText}>
              Create your first goal and Kirox can start turning the app into a plan, not just a
              pile of tools.
            </Text>
            <TouchableOpacity style={styles.addBtn} onPress={openCreate}>
              <Text style={styles.addBtnText}>Create first goal</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {activeGoals.map((goal) => (
              <GoalCard
                key={goal.id}
                goal={goal}
                latestWeightKg={latestWeightKg}
                onUpdateBalance={handleUpdateBalance}
                onEdit={openEdit}
                onPrimary={handlePrimary}
                onPause={handlePause}
                onComplete={handleComplete}
                onDelete={handleDelete}
                styles={styles}
                theme={theme}
              />
            ))}
            {otherGoals.length ? (
              <>
                <Text style={[styles.subtitle, { marginTop: 12, marginBottom: 10 }]}>
                  Paused, completed and archived goals
                </Text>
                {otherGoals.map((goal) => (
                  <GoalCard
                    key={goal.id}
                    goal={goal}
                    latestWeightKg={latestWeightKg}
                    onEdit={openEdit}
                    onPrimary={handlePrimary}
                    onPause={handlePause}
                    onComplete={handleComplete}
                    onDelete={handleDelete}
                    styles={styles}
                    theme={theme}
                  />
                ))}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
      <GoalEditorModal
        visible={editorOpen}
        goal={editingGoal}
        onClose={() => {
          setEditorOpen(false);
          setEditingGoal(null);
        }}
        onSave={handleSave}
        styles={styles}
        theme={theme}
      />
    </SafeAreaView>
  );
}
