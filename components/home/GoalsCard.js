// components/home/GoalsCard.js
// Home card for goals and money: the primary goal's progress and pace, the next
// money goal if there is one, and quick ways into Goals and "Bring in from AI".

import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import { calculateGoalProgress, loadGoals } from "../../lib/goalEngine";
import { loadWeightLog } from "../../lib/weightStore";
import KIcon from "../ui/KIcon";

const DOMAIN_ICON = {
  health: "heart-outline",
  fitness: "barbell-outline",
  finance: "wallet-outline",
  project: "construct-outline",
  learning: "book-outline",
  business: "briefcase-outline",
  family: "people-outline",
  general: "flag-outline",
};

function paceText(progress) {
  if (progress.status === "behind") return { text: "Behind pace", tone: "red" };
  if (progress.status === "ahead") return { text: "Ahead of pace", tone: "green" };
  if (progress.status === "overdue") return { text: "Past target date", tone: "red" };
  if (progress.status === "complete") return { text: "Complete", tone: "green" };
  return { text: progress.daysRemaining != null ? `${progress.daysRemaining} days left` : "On track", tone: "muted" };
}

function GoalRow({ goal, latestWeightKg, theme, onPress }) {
  const progress = calculateGoalProgress(goal, { latestWeightKg });
  const pace = paceText(progress);
  const toneColor = pace.tone === "red" ? theme.red : pace.tone === "green" ? theme.green : theme.muted;
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.85} style={styles.row}>
      <KIcon name={DOMAIN_ICON[goal.domain] || "flag-outline"} size={18} color={theme.accent} badge />
      <View style={{ flex: 1 }}>
        <View style={styles.rowTop}>
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>{goal.title}</Text>
          <Text style={[styles.pct, { color: theme.text }]}>{progress.percent}%</Text>
        </View>
        <View style={[styles.track, { backgroundColor: theme.cardInner }]}>
          <View style={[styles.fill, { width: `${Math.max(2, progress.percent)}%`, backgroundColor: theme.accent }]} />
        </View>
        <Text style={[styles.meta, { color: toneColor }]} numberOfLines={2}>
          {pace.text}
          {progress.finance && progress.finance.perWeek != null ? `  ·  $${progress.finance.perWeek.toLocaleString("en-NZ")}/week needed` : ""}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export default function GoalsCard() {
  const { theme } = useTheme();
  const router = useRouter();
  const [goals, setGoals] = useState([]);
  const [latestWeightKg, setLatestWeightKg] = useState(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      Promise.all([loadGoals().catch(() => []), loadWeightLog().catch(() => [])]).then(([g, w]) => {
        if (!alive) return;
        setGoals(Array.isArray(g) ? g : []);
        setLatestWeightKg(Array.isArray(w) && w[0]?.kg ? Number(w[0].kg) : null);
      });
      return () => { alive = false; };
    }, [])
  );

  const active = goals.filter((g) => g.status === "active");
  const primary = active.find((g) => g.priority === "primary") || active[0] || null;
  const money = active.find((g) => g.domain === "finance" && g.id !== primary?.id) || null;

  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.accent + "30" }]}>
      <LinearGradient colors={[theme.accent + "14", "transparent"]} start={{ x: 0, y: 0 }} end={{ x: 1.3, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.head}>
        <Text style={[styles.label, { color: theme.accent }]}>GOALS & MONEY</Text>
        <TouchableOpacity onPress={() => router.push("/goals")} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={styles.headLink}>
          <Text style={[styles.headLinkText, { color: theme.muted }]}>All goals</Text>
          <Ionicons name="chevron-forward" size={16} color={theme.muted} />
        </TouchableOpacity>
      </View>

      {primary ? (
        <>
          <GoalRow goal={primary} latestWeightKg={latestWeightKg} theme={theme} onPress={() => router.push("/goals")} />
          {money ? <GoalRow goal={money} latestWeightKg={latestWeightKg} theme={theme} onPress={() => router.push("/goals")} /> : null}
        </>
      ) : (
        <TouchableOpacity onPress={() => router.push("/goals")} activeOpacity={0.85} style={styles.row}>
          <KIcon name="flag-outline" size={18} color={theme.accent} badge />
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: theme.text }]}>Set your first goal</Text>
            <Text style={[styles.meta, { color: theme.muted }]}>Health, fitness or money — Kirox plans your week around it.</Text>
          </View>
        </TouchableOpacity>
      )}

      <View style={styles.actions}>
        <TouchableOpacity onPress={() => router.push("/goals")} activeOpacity={0.85} style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.cardInner }]}>
          <KIcon name="add" size={16} color={theme.text} />
          <Text style={[styles.btnText, { color: theme.text }]}>New goal</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push("/import")} activeOpacity={0.85} style={[styles.btn, { borderColor: theme.accent + "55", backgroundColor: theme.accent + "18" }]}>
          <KIcon name="sparkles-outline" size={16} color={theme.accent} />
          <Text style={[styles.btnText, { color: theme.accent }]}>Bring in from AI</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderWidth: 1, padding: 16, marginBottom: 12, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  label: { fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  headLink: { flexDirection: "row", alignItems: "center", gap: 2 },
  headLinkText: { fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 },
  rowTop: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  title: { fontSize: 15, fontWeight: "800", flex: 1 },
  pct: { fontSize: 15, fontWeight: "900" },
  track: { height: 6, borderRadius: 3, marginTop: 7, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  meta: { fontSize: 12, fontWeight: "600", marginTop: 6 },
  actions: { flexDirection: "row", gap: 10 },
  btn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 14, borderWidth: 1 },
  btnText: { fontSize: 13, fontWeight: "800" },
});
