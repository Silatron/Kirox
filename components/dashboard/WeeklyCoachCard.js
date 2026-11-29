// Home → "Your coach this week": the one place the coach explains the week.
// Full report until you've read it, then a one-line summary you can tap to reopen.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import { loadWeeklyCoach, markWeeklyReportSeen, onWeeklyReportChange, runWeeklyCoach, undoWeeklyChange } from "../../lib/weeklyCoach";

const MODE_LABEL = {
  deload: "Deload week",
  lighter: "Lighter week",
  taper: "Taper week",
  race: "Race week",
  push: "Push week",
  build: "Building week",
  steady: "Steady week",
};

export default function WeeklyCoachCard() {
  const { theme } = useTheme();
  const router = useRouter();
  const [state, setState] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [undoing, setUndoing] = useState("");

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      // Runs the week's coaching once (cheap after that) and returns the report
      runWeeklyCoach()
        .catch(() => loadWeeklyCoach())
        .then((s) => { if (alive && s) setState(s); });
      return () => { alive = false; };
    }, [])
  );

  useEffect(() => onWeeklyReportChange((s) => setState(s)), []);

  const report = state?.report;
  if (!report) return null;
  const seen = !!state.seenAt;
  const open = !seen || expanded;
  const modeColor = report.mode === "deload" || report.mode === "lighter" ? theme.orange : report.mode === "push" || report.mode === "build" ? theme.green : theme.accent;

  const undo = async (area) => {
    setUndoing(area);
    try { setState(await undoWeeklyChange(area)); } catch {} finally { setUndoing(""); }
  };

  if (!open) {
    return (
      <TouchableOpacity
        onPress={() => setExpanded(true)}
        activeOpacity={0.85}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, borderWidth: 1, borderColor: modeColor + "44", backgroundColor: modeColor + "10", paddingVertical: 10, paddingHorizontal: 14, marginBottom: 12 }}
      >
        <Text style={{ color: modeColor, fontSize: 11, fontWeight: "900", letterSpacing: 0.6 }}>{(MODE_LABEL[report.mode] || "This week").toUpperCase()}</Text>
        <Text style={{ color: theme.muted, fontSize: 13, flex: 1 }} numberOfLines={1}>{report.focus}</Text>
        <Text style={{ color: theme.accent, fontSize: 12, fontWeight: "800" }}>View</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={{ borderRadius: 18, borderWidth: 1, borderColor: modeColor + "55", backgroundColor: modeColor + "10", padding: 16, marginBottom: 12, gap: 12 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ color: modeColor, fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>YOUR COACH THIS WEEK</Text>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "900", lineHeight: 22 }}>{report.headline}</Text>
      </View>

      <View style={{ backgroundColor: theme.cardInner, borderRadius: 12, borderWidth: 1, borderColor: theme.border, padding: 12 }}>
        <Text style={{ color: theme.muted, fontSize: 10, fontWeight: "900", letterSpacing: 0.8, marginBottom: 4 }}>FOCUS</Text>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: "700", lineHeight: 20 }}>{report.focus}</Text>
      </View>

      {report.sections.map((sec) => (
        <View key={sec.key} style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: "900" }}>{sec.title}</Text>
            {sec.key === "goal" ? (
              <TouchableOpacity onPress={() => router.push("/progress")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={{ color: theme.accent, fontSize: 12, fontWeight: "800" }}>Timeline →</Text>
              </TouchableOpacity>
            ) : null}
            {sec.undo ? (
              <TouchableOpacity onPress={() => undo(sec.undo)} disabled={!!undoing} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                {undoing === sec.undo ? <ActivityIndicator size="small" color={theme.muted} /> : <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "800" }}>Undo</Text>}
              </TouchableOpacity>
            ) : null}
          </View>
          {sec.lines.map((line, i) => (
            <Text key={i} style={{ color: theme.muted, fontSize: 13, lineHeight: 19 }}>• {line}</Text>
          ))}
        </View>
      ))}

      <TouchableOpacity
        onPress={() => {
          setExpanded(false);
          if (!seen) markWeeklyReportSeen().then((s) => s && setState(s)).catch(() => {});
        }}
        style={{ alignSelf: "flex-start", borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16, backgroundColor: modeColor }}
      >
        <Text style={{ color: "#fff", fontWeight: "900", fontSize: 13 }}>{seen ? "Close" : "Got it"}</Text>
      </TouchableOpacity>
    </View>
  );
}
