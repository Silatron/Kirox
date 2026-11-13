/**
 * Shared coach brief card used across Workout, Nutrition, and Planner.
 */
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../contexts/ThemeContext";

export default function CoachBriefCard({
  kicker = "Kirox coach",
  title = "",
  body = "",
  color = null,
  stats = [],
  actions = [],
  style,
}) {
  const { theme } = useTheme();
  const accent = color || theme.accent;
  const TEXT = theme.text;
  const MUTED = theme.muted;
  const CARD2 = theme.cardInner;
  const BORDER = theme.border;

  return (
    <View
      style={[
        styles.card,
        {
          borderColor: accent + "44",
          backgroundColor: accent + "12",
        },
        style,
      ]}
    >
      {!!kicker && (
        <Text style={[styles.kicker, { color: accent }]}>{kicker}</Text>
      )}
      {!!title && (
        <Text style={[styles.title, { color: TEXT }]}>{title}</Text>
      )}
      {!!body && (
        <Text style={[styles.body, { color: MUTED }]}>{body}</Text>
      )}

      {Array.isArray(stats) && stats.length > 0 && (
        <View style={styles.statRow}>
          {stats.map((stat) => (
            <View
              key={stat.label}
              style={[
                styles.stat,
                { backgroundColor: "rgba(0,0,0,0.22)", borderColor: BORDER },
              ]}
            >
              <Text style={[styles.statVal, { color: stat.color || TEXT }]}>
                {stat.value}
              </Text>
              <Text style={[styles.statLbl, { color: MUTED }]}>{stat.label}</Text>
            </View>
          ))}
        </View>
      )}

      {Array.isArray(actions) && actions.length > 0 && (
        <View style={styles.actionRow}>
          {actions.map((action, idx) => {
            const primary = !!action.primary || idx === 0;
            return (
              <TouchableOpacity
                key={action.label}
                style={[
                  styles.actionBtn,
                  primary
                    ? { backgroundColor: accent }
                    : {
                        backgroundColor: CARD2,
                        borderWidth: 1,
                        borderColor: BORDER,
                      },
                ]}
                onPress={action.onPress}
                activeOpacity={0.85}
                disabled={!!action.disabled}
              >
                <Text
                  style={[
                    styles.actionText,
                    { color: primary ? "#000" : TEXT },
                    action.disabled && { opacity: 0.45 },
                  ]}
                  numberOfLines={1}
                >
                  {action.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  kicker: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: 5,
  },
  title: {
    fontSize: 16,
    fontWeight: "900",
    marginBottom: 4,
  },
  body: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "600",
    marginBottom: 10,
  },
  statRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 4,
  },
  stat: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    alignItems: "center",
  },
  statVal: {
    fontSize: 14,
    fontWeight: "900",
  },
  statLbl: {
    fontSize: 9,
    fontWeight: "800",
    marginTop: 2,
    textTransform: "uppercase",
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  actionBtn: {
    flexGrow: 1,
    minWidth: "30%",
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 10,
    alignItems: "center",
  },
  actionText: {
    fontSize: 12,
    fontWeight: "900",
  },
});
