// components/MuscleVolumeCard.js
// Weekly hard sets per muscle vs. growth landmarks (see lib/muscleVolume.js).

import { Text, View } from "react-native";
import { useTheme } from "../contexts/ThemeContext";

const STATUS_COLOR_KEY = {
  low: "orange",
  maintenance: "muted",
  productive: "green",
  high: "cyan",
  too_much: "red",
};

export default function MuscleVolumeCard({ report }) {
  const { theme } = useTheme();
  if (!report?.hasData) return null;

  const rows = report.muscles.filter((m) => m.relevant || m.thisWeek > 0 || m.lastWeek > 0);

  return (
    <View style={{ gap: 10 }}>
      {report.flags.length > 0 && (
        <View style={{ gap: 6 }}>
          {report.flags.map((f) => (
            <View
              key={f.muscle + f.kind}
              style={{
                flexDirection: "row",
                gap: 8,
                alignItems: "flex-start",
                backgroundColor: theme.cardInner,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: (f.kind === "too_much" ? theme.red : theme.orange) + "55",
                padding: 10,
              }}
            >
              <Text style={{ fontSize: 14 }}>{f.kind === "too_much" ? "⚠️" : "📈"}</Text>
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: "700", flex: 1, lineHeight: 17 }}>{f.message}</Text>
            </View>
          ))}
        </View>
      )}

      {rows.map((m) => {
        const lm = m.landmarks;
        const scale = lm.mrv * 1.1;
        const pct = (v) => `${Math.min(100, Math.max(0, (v / scale) * 100))}%`;
        const color = theme[STATUS_COLOR_KEY[m.status]] || theme.muted;
        return (
          <View key={m.muscle} style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
              <Text style={{ color: theme.text, fontSize: 13, fontWeight: "800" }}>{m.muscle}</Text>
              <Text style={{ color: theme.muted, fontSize: 11, fontWeight: "700" }}>
                This week {m.thisWeek} · last {m.lastWeek}{" "}
                <Text style={{ color, fontWeight: "900" }}>{m.statusLabel}</Text>
              </Text>
            </View>
            <View style={{ height: 10, borderRadius: 5, backgroundColor: theme.cardInner, overflow: "hidden" }}>
              {/* productive range */}
              <View
                style={{
                  position: "absolute", top: 0, bottom: 0,
                  left: pct(lm.mavLow), width: pct(lm.mavHigh - lm.mavLow),
                  backgroundColor: (theme.green || "#22C55E") + "33",
                }}
              />
              {/* this week so far */}
              <View style={{ position: "absolute", top: 2, bottom: 2, left: 0, width: pct(m.thisWeek), borderRadius: 4, backgroundColor: theme.accent }} />
              {/* last week marker */}
              {m.lastWeek > 0 && (
                <View style={{ position: "absolute", top: 0, bottom: 0, left: pct(m.lastWeek), width: 2, backgroundColor: theme.text }} />
              )}
            </View>
          </View>
        );
      })}

      <Text style={{ color: theme.muted, fontSize: 10, lineHeight: 14 }}>
        Bar = this week&apos;s hard sets · line = last week · green zone = productive range. Compound lifts add half a set to helper muscles.
      </Text>
    </View>
  );
}
