// Run coach on the Cardio screen: set a race goal, see this week's runs,
// and what the coach changed and why.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  RACES,
  clearRunGoal,
  feedbackForLatestRun,
  loadRunCoach,
  normaliseRuns,
  runWeeklyRunCoach,
  setRunGoal,
  weekProgress,
} from "../../lib/runCoach";
import { ACCENT, AMBER, BG, CARD_2, GREEN, MUTED, RED, STROKE, TEXT } from "./cardioTheme";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const STATUS = {
  done: { label: "Done", color: GREEN },
  short: { label: "Short", color: AMBER },
  missed: { label: "Missed", color: RED },
  today: { label: "Today", color: ACCENT },
  upcoming: { label: "", color: MUTED },
};

function Chip({ label, on, onPress }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={{ flexGrow: 1, flexBasis: "22%", alignItems: "center", paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: on ? ACCENT : STROKE, backgroundColor: on ? "rgba(96,165,250,0.15)" : BG }}
    >
      <Text style={{ color: on ? TEXT : MUTED, fontWeight: "800", fontSize: 13 }} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function RunCoachCard({ styles, history = [], onStartRun }) {
  const [state, setState] = useState(undefined);
  const [setupOpen, setSetupOpen] = useState(false);
  const [race, setRace] = useState("10k");
  const [raceDate, setRaceDate] = useState("");
  const [runsPerWeek, setRunsPerWeek] = useState(3);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    const r = await runWeeklyRunCoach().catch(() => null);
    setState(r?.state ?? (await loadRunCoach()));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const runs = useMemo(() => normaliseRuns(history), [history]);
  const progress = useMemo(() => (state?.current ? weekProgress(state.current, runs) : null), [state, runs]);
  const feedback = useMemo(() => (state?.current ? feedbackForLatestRun(state.current, runs) : null), [state, runs]);

  const openSetup = () => {
    if (state?.goal) {
      setRace(state.goal.race);
      setRaceDate(state.goal.raceDate || "");
      setRunsPerWeek(state.goal.runsPerWeek || 3);
    }
    setSetupOpen(true);
  };

  const save = async () => {
    const date = raceDate.trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      Alert.alert("Check the date", "Use the format YYYY-MM-DD, e.g. 2027-05-01. Or leave it blank to just build up.");
      return;
    }
    setSaving(true);
    try {
      const next = await setRunGoal({ race, raceDate: date || null, runsPerWeek });
      setState(next);
      setSetupOpen(false);
    } catch {
      Alert.alert("Couldn't save", "Something went wrong saving your run goal. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const stop = () => {
    Alert.alert("Stop the run plan?", "Your logged runs stay. The coach just stops planning your week.", [
      { text: "Cancel", style: "cancel" },
      { text: "Stop plan", style: "destructive", onPress: async () => { await clearRunGoal(); setState(null); setSetupOpen(false); } },
    ]);
  };

  if (state === undefined) return null;

  if (!state?.goal || setupOpen) {
    return (
      <View style={styles.sectionCard}>
        <View style={styles.sectionRowHeader}>
          <Text style={styles.sectionTitle}>Run coach</Text>
          {state?.goal ? (
            <TouchableOpacity onPress={() => setSetupOpen(false)}><Text style={[styles.sectionTiny, { color: ACCENT }]}>Cancel</Text></TouchableOpacity>
          ) : null}
        </View>
        {!state?.goal ? (
          <Text style={{ color: MUTED, fontSize: 13, lineHeight: 19, marginBottom: 12 }}>
            Pick a goal and Kirox plans your runs each week, then adjusts them from what you actually run. It builds steadily, steps back every 4th week, and keeps hard runs away from your leg days.
          </Text>
        ) : null}
        <Text style={styles.selectorTitle}>Goal</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {Object.entries(RACES).map(([key, r]) => (
            <Chip key={key} label={key === "half" ? "Half" : r.label} on={race === key} onPress={() => setRace(key)} />
          ))}
        </View>
        <Text style={styles.selectorTitle}>Runs per week</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {[2, 3, 4, 5].map((n) => <Chip key={n} label={String(n)} on={runsPerWeek === n} onPress={() => setRunsPerWeek(n)} />)}
        </View>
        <Text style={styles.selectorTitle}>Race date (optional)</Text>
        <TextInput
          style={styles.formInput}
          value={raceDate}
          onChangeText={setRaceDate}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={MUTED}
          autoCapitalize="none"
          keyboardType="numbers-and-punctuation"
        />
        <TouchableOpacity style={styles.startOutdoorBtn} onPress={save} disabled={saving} activeOpacity={0.9}>
          <Text style={styles.startOutdoorText}>{saving ? "Planning…" : state?.goal ? "Update plan" : "Plan my runs"}</Text>
        </TouchableOpacity>
        {state?.goal ? (
          <TouchableOpacity onPress={stop} style={{ alignItems: "center", paddingTop: 12 }}>
            <Text style={{ color: RED, fontWeight: "700", fontSize: 13 }}>Stop run plan</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  const week = state.current;
  const cfg = RACES[state.goal.race] || RACES["10k"];
  const today = progress?.sessions.find((s) => s.status === "today");
  const heading = week.phase === "done"
    ? "Race done"
    : week.weeksToRace != null
      ? `${cfg.label} · ${week.weeksToRace === 0 ? "race week" : `${week.weeksToRace} week${week.weeksToRace === 1 ? "" : "s"} to go`}`
      : `${cfg.label} build`;
  const pct = week.targetKm > 0 ? Math.min(1, (progress?.doneKm || 0) / week.targetKm) : 0;

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Run coach</Text>
        <TouchableOpacity onPress={openSetup}><Text style={[styles.sectionTiny, { color: ACCENT }]}>Edit goal</Text></TouchableOpacity>
      </View>
      <Text style={{ color: TEXT, fontWeight: "900", fontSize: 16 }}>{heading}</Text>
      {week.phase !== "done" ? (
        <>
          <Text style={{ color: MUTED, fontSize: 13, marginTop: 2 }}>
            This week: {progress?.doneKm || 0} of {week.targetKm} km · long run {week.longKm} km
          </Text>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: BG, marginTop: 8, marginBottom: 12, overflow: "hidden" }}>
            <View style={{ width: `${Math.round(pct * 100)}%`, height: 6, backgroundColor: GREEN }} />
          </View>
        </>
      ) : null}

      {feedback ? (
        <View style={{ backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 12, padding: 12, marginBottom: 10 }}>
          <Text style={{ color: TEXT, fontSize: 13, lineHeight: 19 }}>{feedback}</Text>
        </View>
      ) : null}

      {(progress?.sessions || []).map((s) => {
        const st = STATUS[s.status] || STATUS.upcoming;
        return (
          <View key={`${s.dateKey}-${s.type}`} style={{ flexDirection: "row", gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: STROKE }}>
            <Text style={{ color: MUTED, fontWeight: "800", fontSize: 12, width: 34, paddingTop: 2 }}>{DAY[s.weekday]}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: TEXT, fontWeight: "800", fontSize: 14, flexShrink: 1 }}>{s.title} · {s.km} km</Text>
                {st.label ? <Text style={{ color: st.color, fontWeight: "800", fontSize: 12 }}>{s.actualKm != null ? `${st.label} ${s.actualKm} km` : st.label}</Text> : null}
              </View>
              <Text style={{ color: MUTED, fontSize: 12, lineHeight: 17, marginTop: 2 }}>{s.detail}</Text>
            </View>
          </View>
        );
      })}

      {(week.notes || []).length ? (
        <View style={{ borderTopWidth: 1, borderTopColor: STROKE, paddingTop: 10, marginTop: 2, gap: 6 }}>
          <Text style={styles.selectorTitle}>Coach notes</Text>
          {week.notes.map((n, i) => (
            <Text key={i} style={{ color: TEXT, fontSize: 13, lineHeight: 19 }}>{n}</Text>
          ))}
        </View>
      ) : null}

      {today && typeof onStartRun === "function" ? (
        <TouchableOpacity style={[styles.startOutdoorBtn, { marginTop: 12 }]} onPress={onStartRun} activeOpacity={0.9}>
          <Text style={styles.startOutdoorText}>Start today's {today.title.toLowerCase()}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
