// Home → Today: what the coach has you doing today. The session's exercises
// (with any injury swaps already applied), a missed session to catch up,
// and today's run from the run coach.
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MAX_ROWS = 6;

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isWorking(ex) {
  return !/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase());
}

function setLine(ex) {
  const sets = Array.isArray(ex?.sets) ? ex.sets : [];
  if (!sets.length) return "";
  const reps = String(sets[0]?.reps || "").trim();
  const weight = String(sets[0]?.weight || "").trim();
  return [`${sets.length} × ${reps || "?"}`, weight && Number(weight) > 0 ? `${weight} kg` : null].filter(Boolean).join(" · ");
}

async function loadToday() {
  const [ws, { getInjuries }, rc, { loadCardioLog }, { planCatchUp }, { applyInjuriesToSession }] = await Promise.all([
    import("../workoutStore"),
    import("../../lib/injuryStore"),
    import("../../lib/runCoach"),
    import("../cardio/cardioStorage"),
    import("../../lib/missedSessions"),
    import("../../lib/injuryAdjust"),
  ]);
  const [plan, log, injuries, run, cardio] = await Promise.all([
    ws.loadWorkoutPlan().catch(() => null),
    ws.loadWorkoutLog().catch(() => []),
    getInjuries().catch(() => []),
    rc.loadRunCoach().catch(() => null),
    loadCardioLog().catch(() => []),
  ]);
  const now = new Date();
  const today = localKey(now);
  const sessions = Array.isArray(plan?.sessions) ? plan.sessions : [];
  let session = sessions.find((s) => Number(s?.weekday) === now.getDay()) || null;
  let catchUp = null;
  try { catchUp = planCatchUp(plan, log, now); } catch {}
  let isCatchUp = false;
  if (catchUp?.kind === "do_today" && catchUp.primary?.session) {
    session = catchUp.primary.session;
    isCatchUp = true;
  }
  const trainedToday = (Array.isArray(log) ? log : []).some((e) => (e?.dateKey || "").slice(0, 10) === today);
  const preview = session ? applyInjuriesToSession(session, injuries).session : null;

  let runToday = null;
  if (run?.current) {
    const progress = rc.weekProgress(run.current, rc.normaliseRuns(cardio), now);
    runToday = progress.sessions.find((s) => s.dateKey === today) || null;
  }

  // Next planned session, for rest days
  let next = null;
  for (let i = 1; i <= 7 && !next; i += 1) {
    const wd = (now.getDay() + i) % 7;
    const s = sessions.find((x) => Number(x?.weekday) === wd);
    if (s) next = { label: s.label, day: i === 1 ? "tomorrow" : DAY_NAMES[wd] };
  }
  return { session: preview, isCatchUp, catchUp, trainedToday, runToday, next, hasPlan: sessions.length > 0 };
}

export default function TodayCoachCard({ onStartWorkout, onLiveCoach, onStartRun, onOpenWorkout }) {
  const { theme } = useTheme();
  const [data, setData] = useState(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      loadToday().then((d) => { if (alive) setData(d); }).catch(() => {});
      return () => { alive = false; };
    }, [])
  );

  if (!data || (!data.hasPlan && !data.runToday)) return null;
  const { session, isCatchUp, catchUp, trainedToday, runToday, next } = data;
  const rows = (session?.exercises || []).filter(isWorking);
  const shown = rows.slice(0, MAX_ROWS);
  const showCatchUpNote = catchUp && !isCatchUp && catchUp.kind !== "do_today";
  const green = theme.green;

  const btn = (label, onPress, primary, icon) => (
    <TouchableOpacity
      key={label}
      onPress={onPress}
      activeOpacity={0.85}
      style={{
        flexGrow: 1,
        flexBasis: "45%",
        borderRadius: 12,
        paddingVertical: 12,
        alignItems: "center",
        backgroundColor: primary ? green : theme.cardInner,
        borderWidth: primary ? 0 : 1,
        borderColor: theme.accent + "66",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {icon ? <Ionicons name={icon} size={15} color={primary ? "#000" : theme.accent} /> : null}
        <Text style={{ color: primary ? "#000" : theme.accent, fontWeight: "900", fontSize: 13 }} numberOfLines={1}>{label}</Text>
      </View>
    </TouchableOpacity>
  );

  return (
    <View style={{ borderRadius: 18, borderWidth: 1, borderColor: green + "44", backgroundColor: green + "10", padding: 16, marginBottom: 12, gap: 10 }}>
      {session ? (
        <>
          <View>
            <Text style={{ color: isCatchUp ? theme.orange : green, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 4 }}>
              {isCatchUp ? "CATCH-UP SESSION" : trainedToday ? "TRAINED TODAY · PLANNED" : "TODAY'S SESSION"}
            </Text>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: "900" }}>{String(session.label || "Workout")}</Text>
            {isCatchUp ? <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 18, marginTop: 4 }}>{catchUp.message}</Text> : null}
          </View>
          {shown.length ? (
            <View style={{ gap: 6 }}>
              {shown.map((ex, i) => (
                <View key={`${ex.name}_${i}`} style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontSize: 14, fontWeight: "700" }} numberOfLines={1}>{ex.name}</Text>
                    {ex.swappedFrom ? (
                      <Text style={{ color: theme.orange, fontSize: 11, fontWeight: "700" }} numberOfLines={1}>Instead of {ex.swappedFrom}, for your injury</Text>
                    ) : null}
                  </View>
                  <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700" }}>{setLine(ex)}</Text>
                </View>
              ))}
              {rows.length > shown.length ? (
                <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700" }}>+{rows.length - shown.length} more</Text>
              ) : null}
            </View>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {btn(trainedToday ? "Train again" : "Start workout", () => onStartWorkout?.(isCatchUp ? session.id : null), true, "play")}
            {btn("Live Coach", () => onLiveCoach?.(), false, "mic-outline")}
          </View>
        </>
      ) : (
        <View>
          <Text style={{ color: green, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 4 }}>REST DAY</Text>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>No lifting today</Text>
          {next ? <Text style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}>Next: {next.label} {next.day}</Text> : null}
        </View>
      )}

      {showCatchUpNote ? (
        <TouchableOpacity onPress={() => onOpenWorkout?.()} activeOpacity={0.85} style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10 }}>
          <Text style={{ color: theme.orange, fontSize: 11, fontWeight: "900", letterSpacing: 0.6, marginBottom: 2 }}>CATCH-UP</Text>
          <Text style={{ color: theme.text, fontSize: 13, lineHeight: 18 }}>{catchUp.message}</Text>
        </TouchableOpacity>
      ) : null}

      {runToday ? (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10, gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: theme.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 2 }}>TODAY'S RUN</Text>
              <Text style={{ color: theme.text, fontSize: 15, fontWeight: "800" }}>{runToday.title} · {runToday.km} km</Text>
              <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 17, marginTop: 2 }}>{runToday.detail}</Text>
            </View>
            {runToday.status === "done" ? <Text style={{ color: green, fontWeight: "900", fontSize: 12 }}>Done ✓</Text> : null}
          </View>
          {runToday.status !== "done" ? (
            <View style={{ flexDirection: "row" }}>{btn("Start run", () => onStartRun?.(), !session, "walk-outline")}</View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
