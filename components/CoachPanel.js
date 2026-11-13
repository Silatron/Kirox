import { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from '../contexts/ThemeContext';

// Semantic status colours — fixed per purpose, not theme-dependent
const GREEN  = "#10b981";
const AMBER  = "#f59e0b";
const RED    = "#ef4444";
const BLUE   = "#3b82f6";
const MUTED_STATUS = "#94a3b8";

const STATUS_CONFIG = {
  progressing:    { color: GREEN,        icon: "↑",  label: "Progressing" },
  fatigue_rising: { color: AMBER,        icon: "⚡", label: "Fatigue rising" },
  under_target:   { color: RED,          icon: "↓",  label: "Under target" },
  high_fatigue:   { color: RED,          icon: "⚠",  label: "High fatigue" },
  on_track:       { color: BLUE,         icon: "✓",  label: "On track" },
  waiting_input:  { color: MUTED_STATUS, icon: "…",  label: "Waiting" },
};

const NEED_CONFIG = {
  high:     { color: RED,   label: "High need" },
  moderate: { color: AMBER, label: "Moderate need" },
  low:      { color: GREEN, label: "Low need" },
};

function FatigueBar({ score }) {
  const { theme } = useTheme();
  const color = score >= 70 ? RED : score >= 40 ? AMBER : GREEN;
  return (
    <View style={{ height: 3, backgroundColor: theme.border, borderRadius: 2, overflow: "hidden" }}>
      <View style={{ height: "100%", borderRadius: 2, width: `${score}%`, backgroundColor: color }} />
    </View>
  );
}

function formatPrimaryAction(action = {}) {
  if (!action?.type) return "";
  if (action.type === "hold") return "Next set: keep the same load and try to beat the reps";
  if (action.type === "weight" && action.mode === "increase") return `Next set: add ${action.amountKg}kg if execution stays clean`;
  if (action.type === "weight" && action.mode === "decrease") return `Next set: drop ${action.amountKg}kg and clean up reps`;
  if (action.type === "weight" && action.mode === "hold_or_increase") {
    const base = action.targetWeightKg ? `${action.targetWeightKg}kg` : "this load";
    return `Next set: hold ${base}, then add ${action.amountKg}kg only if it still moves well`;
  }
  if (action.type === "target") {
    const weightPart = action.targetWeightKg ? `${action.targetWeightKg}kg` : "the same load";
    const repsPart = action.targetReps ? ` for ${action.targetReps} reps` : "";
    return `Next set: repeat ${weightPart}${repsPart}`;
  }
  if (action.type === "rest") return `Rest a bit longer: add ${action.secondsToAdd}s`;
  if (action.type === "volume") return "If quality keeps dropping, cut the final set";
  return "";
}

export function getCoachActionButtonLabel(action = {}) {
  if (!action?.type) return "";
  if (action.type === "weight" && action.mode === "increase") return `Apply +${action.amountKg}kg`;
  if (action.type === "weight" && action.mode === "decrease") return `Drop ${action.amountKg}kg`;
  if (action.type === "weight" && action.mode === "hold_or_increase") return action.targetWeightKg ? `Fill ${action.targetWeightKg}kg` : "Fill next set";
  if (action.type === "target") return "Auto-fill next set";
  if (action.type === "rest") return `Add ${action.secondsToAdd || 15}s rest`;
  if (action.type === "volume") return "Trim final set";
  if (action.type === "hold") return "Hold this load";
  return "";
}

export default function CoachPanel({ coach, onApplyAction }) {
  const { theme } = useTheme();
  const styles = useMemo(() => StyleSheet.create({
    card: { marginTop: 12, backgroundColor: theme.cardInner, borderWidth: 1, borderRadius: 14, padding: 13, gap: 10 },
    headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    statusBadge: { flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
    statusIcon: { fontSize: 12, fontWeight: "900" },
    statusLabel: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5 },
    fatigueText: { color: theme.muted, fontSize: 12, fontWeight: "700" },
    fatigueLevel: { fontWeight: "900" },
    headerMeta: { alignItems: "flex-end", gap: 6 },
    needBadge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 },
    needBadgeText: { fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.4 },
    messageBlock: { gap: 4 },
    messageLineFirst: { color: theme.text, fontSize: 14, fontWeight: "800", lineHeight: 20 },
    messageLine: { color: theme.muted, fontSize: 13, fontWeight: "600", lineHeight: 19 },
    actionRow: { borderTopWidth: 1, paddingTop: 8, marginTop: 2 },
    actionText: { fontSize: 13, fontWeight: "800" },
    actionButton: { alignSelf: "flex-start", marginTop: 10, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10 },
    actionButtonText: { color: "#fff", fontSize: 12, fontWeight: "900" },
    secondaryRow: { borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 8, gap: 4 },
    secondaryLabel: { color: theme.muted, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 },
    secondaryText: { color: theme.text, fontSize: 12, fontWeight: "700", lineHeight: 18 },
  }), [theme]);

  if (!coach) return null;

  const cfg = STATUS_CONFIG[coach.status] || STATUS_CONFIG["on_track"];
  const fatigueScore = coach?.fatigue?.score ?? 0;
  const fatigueLevel = coach?.fatigue?.level || "low";
  const needLevel = coach?.needLevel || (fatigueScore >= 70 ? "high" : fatigueScore >= 40 ? "moderate" : "low");
  const needCfg = NEED_CONFIG[needLevel] || NEED_CONFIG.low;
  const primaryActionText = formatPrimaryAction(coach.action);
  const primaryButtonText = getCoachActionButtonLabel(coach.action);

  const sentences = (coach.message || "")
    .split(". ")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.endsWith(".") ? s : `${s}.`));

  return (
    <View style={[styles.card, { borderColor: cfg.color + "55" }]}>
      <View style={styles.headerRow}>
        <View style={[styles.statusBadge, { backgroundColor: cfg.color + "18", borderColor: cfg.color + "44" }]}>
          <Text style={[styles.statusIcon, { color: cfg.color }]}>{cfg.icon}</Text>
          <Text style={[styles.statusLabel, { color: cfg.color }]}>{cfg.label}</Text>
        </View>
        <View style={styles.headerMeta}>
          <Text style={styles.fatigueText}>
            Fatigue <Text style={[styles.fatigueLevel, { color: fatigueScore >= 70 ? RED : fatigueScore >= 40 ? AMBER : GREEN }]}>{fatigueLevel}</Text>
          </Text>
          <View style={[styles.needBadge, { backgroundColor: needCfg.color + "18", borderColor: needCfg.color + "44" }]}>
            <Text style={[styles.needBadgeText, { color: needCfg.color }]}>{coach?.needLabel || needCfg.label}</Text>
          </View>
        </View>
      </View>

      <FatigueBar score={fatigueScore} />

      <View style={styles.messageBlock}>
        {sentences.map((line, i) => (
          <Text key={i} style={[styles.messageLine, i === 0 && styles.messageLineFirst]}>{line}</Text>
        ))}
      </View>

      {primaryActionText ? (
        <View style={[styles.actionRow, { borderColor: cfg.color + "33" }]}>
          <Text style={[styles.actionText, { color: cfg.color }]}>{primaryActionText}</Text>
          {primaryButtonText && typeof onApplyAction === "function" ? (
            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionButton, { backgroundColor: cfg.color }]}
              onPress={() => onApplyAction(coach.action)}
            >
              <Text style={styles.actionButtonText}>{primaryButtonText}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {coach.secondaryAction?.detail ? (
        <View style={styles.secondaryRow}>
          <Text style={styles.secondaryLabel}>Optional:</Text>
          <Text style={styles.secondaryText}>{coach.secondaryAction.detail}</Text>
        </View>
      ) : null}
    </View>
  );
}
