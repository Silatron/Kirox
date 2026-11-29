// Home → weekly check-in. Shows Friday to Monday until answered: a few taps,
// then Kirox says exactly what it changed for next week.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import { QUESTIONS, applyCheckIn, isCheckInDue, loadCheckInContext, loadCheckIns } from "../../lib/weeklyCheckIn";

export default function WeeklyCheckInCard() {
  const { theme } = useTheme();
  const [due, setDue] = useState(false);
  const [ctx, setCtx] = useState(null);
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState({ better: [] });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        const state = await loadCheckIns();
        if (!alive) return;
        const isDue = isCheckInDue(state);
        setDue(isDue);
        if (isDue) setCtx(await loadCheckInContext().catch(() => null));
      })().catch(() => {});
      return () => { alive = false; };
    }, [])
  );

  if (!due && !result) return null;

  const set = (k, v) => setAnswers((a) => ({ ...a, [k]: v }));
  const toggleBetter = (id) => setAnswers((a) => ({ ...a, better: a.better.includes(id) ? a.better.filter((x) => x !== id) : [...a.better, id] }));

  const visible = ["feel", "energy", ...(ctx?.hasRunPlan ? ["legs"] : []), ...(ctx?.hasNutrition ? ["food"] : []), "pain"];
  const ready = answers.feel && answers.energy && answers.pain && (answers.pain !== "yes" || String(answers.painLabel || "").trim());

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const r = await applyCheckIn(answers);
      // A Monday check-in changes this week: rebuild the coach's report
      import("../../lib/weeklyCoach").then((m) => m.refreshWeeklyReport()).catch(() => {});
      setResult(r);
      setOpen(false);
      setDue(false);
    } catch {
      setResult({ changes: [], advice: ["Couldn't save your check-in. Try again in a moment."], failed: true });
    } finally {
      setSaving(false);
    }
  };

  const chip = (q, key, label) => {
    const on = answers[q] === key;
    return (
      <TouchableOpacity
        key={key}
        onPress={() => set(q, key)}
        style={{ flexGrow: 1, flexBasis: "45%", paddingVertical: 10, paddingHorizontal: 8, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: on ? theme.accent : theme.border, backgroundColor: on ? theme.accent + "22" : theme.cardInner }}
      >
        <Text style={{ color: on ? theme.text : theme.muted, fontWeight: "800", fontSize: 13 }} numberOfLines={1}>{label}</Text>
      </TouchableOpacity>
    );
  };

  const shell = { borderRadius: 18, borderWidth: 1, borderColor: theme.accent + "55", backgroundColor: theme.accent + "10", padding: 16, marginBottom: 12, gap: 12 };

  if (result) {
    return (
      <View style={shell}>
        <Text style={{ color: theme.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>WEEKLY CHECK-IN</Text>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "900" }}>
          {result.failed ? "Check-in not saved" : result.changes.length ? "Here's what I've changed" : "Thanks. The plan stays as it is"}
        </Text>
        {[...result.changes, ...result.advice].map((line, i) => (
          <Text key={i} style={{ color: theme.text, fontSize: 13, lineHeight: 19 }}>• {line}</Text>
        ))}
        {result.changes.length ? (
          <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 17 }}>Plan and calorie changes can be undone from the Workout and Nutrition screens.</Text>
        ) : null}
        <TouchableOpacity onPress={() => setResult(null)} style={{ alignSelf: "flex-start", borderRadius: 10, paddingVertical: 9, paddingHorizontal: 16, backgroundColor: theme.accent }}>
          <Text style={{ color: "#fff", fontWeight: "900", fontSize: 13 }}>Got it</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!open) {
    return (
      <TouchableOpacity onPress={() => setOpen(true)} activeOpacity={0.85} style={shell}>
        <Text style={{ color: theme.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>WEEKLY CHECK-IN · 30 SECONDS</Text>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "900" }}>How did this week go?</Text>
        <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 18 }}>A few quick taps and your coach adjusts next week's training, runs and food to match.</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={shell}>
      <Text style={{ color: theme.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>WEEKLY CHECK-IN</Text>
      {visible.map((q) => (
        <View key={q} style={{ gap: 8 }}>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: "800" }}>{QUESTIONS[q].label}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {QUESTIONS[q].options.map(([key, label]) => chip(q, key, label))}
          </View>
          {q === "pain" && answers.pain === "yes" ? (
            <TextInput
              value={answers.painLabel || ""}
              onChangeText={(v) => set("painLabel", v)}
              placeholder="Where? e.g. sore left knee"
              placeholderTextColor={theme.muted}
              style={{ backgroundColor: theme.cardInner, borderRadius: 12, borderWidth: 1, borderColor: theme.border, color: theme.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 }}
            />
          ) : null}
        </View>
      ))}

      {ctx?.injuries?.length ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: "800" }}>Any of these better now?</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {ctx.injuries.map((inj) => {
              const on = answers.better.includes(inj.id);
              return (
                <TouchableOpacity key={inj.id} onPress={() => toggleBetter(inj.id)} style={{ paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: on ? theme.green : theme.border, backgroundColor: on ? theme.green + "22" : theme.cardInner }}>
                  <Text style={{ color: on ? theme.text : theme.muted, fontWeight: "800", fontSize: 13 }}>{on ? "✓ " : ""}{inj.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: "800" }}>Anything else for your coach? (optional)</Text>
        <TextInput
          value={answers.note || ""}
          onChangeText={(v) => set("note", v)}
          placeholder="e.g. busy week ahead, away Thursday"
          placeholderTextColor={theme.muted}
          multiline
          style={{ backgroundColor: theme.cardInner, borderRadius: 12, borderWidth: 1, borderColor: theme.border, color: theme.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, minHeight: 60, textAlignVertical: "top" }}
        />
      </View>

      <View style={{ flexDirection: "row", gap: 8 }}>
        <TouchableOpacity onPress={submit} disabled={!ready || saving} style={{ flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: "center", backgroundColor: theme.accent, opacity: ready ? 1 : 0.45 }}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "900", fontSize: 14 }}>Send to coach</Text>}
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setOpen(false)} style={{ borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center", borderWidth: 1, borderColor: theme.border }}>
          <Text style={{ color: theme.muted, fontWeight: "800", fontSize: 14 }}>Later</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
