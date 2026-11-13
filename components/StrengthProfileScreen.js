import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useTheme } from "../contexts/ThemeContext";
import { loadWorkoutLog, loadPlanSetup } from "./workoutStore";
import { loadWeightLog } from "../lib/weightStore";
import { getStrengthLevel, getLevelColor, getLevelEmoji, LEVELS } from "../lib/strengthStandards";

// Epley formula for estimated 1RM
function estimate1RM(weightKg, reps) {
  if (!weightKg || !reps) return 0;
  if (reps === 1) return weightKg;
  return Math.round(weightKg * (1 + reps / 30));
}

// Age-based adjustment multiplier for strength standards
// Thresholds shift upward as age increases (older athletes need less to hit same relative level)
function ageMultiplier(age) {
  if (!age || age < 30) return 1.0;
  if (age < 35) return 0.97;
  if (age < 40) return 0.94;
  if (age < 45) return 0.90;
  if (age < 50) return 0.86;
  if (age < 55) return 0.80;
  if (age < 60) return 0.74;
  return 0.68;
}

function ageGroup(age) {
  if (!age) return null;
  if (age < 20) return "Under 20";
  if (age < 30) return "20–29";
  if (age < 40) return "30–39";
  if (age < 50) return "40–49";
  if (age < 60) return "50–59";
  return "60+";
}

function normalizeName(n) {
  return String(n || "").toLowerCase().trim().replace(/\s+/g, " ");
}

async function buildPBMap() {
  const log = await loadWorkoutLog();
  const pbMap = new Map();

  log.forEach((entry) => {
    const exercises = Array.isArray(entry?.session?.exercises) ? entry.session.exercises : [];
    const doneOuter = entry?.done || {};

    exercises.forEach((exercise) => {
      const name = exercise?.name;
      if (!name) return;
      const key = normalizeName(name);
      const sets = Array.isArray(exercise.sets) ? exercise.sets : [];
      const doneMap = doneOuter[exercise.id] || {};

      sets.forEach((set, idx) => {
        if (!doneMap[idx]) return;
        const w = parseFloat(set?.weight) || 0;
        const r = parseInt(set?.reps) || 0;
        if (!w || !r) return;
        const e1rm = estimate1RM(w, r);

        const existing = pbMap.get(key);
        if (!existing || e1rm > existing.e1rm) {
          pbMap.set(key, {
            exerciseName: name,
            group: exercise.group || "",
            bestWeight: w,
            bestReps: r,
            e1rm,
            dateKey: entry.dateKey || "",
          });
        }
      });
    });
  });

  return pbMap;
}

const LEVEL_COLORS = {
  "World Class":  "#F59E0B",
  "Elite":        "#F97316",
  "Advanced":     "#22C55E",
  "Intermediate": "#60A5FA",
  "Novice":       "#A78BFA",
  "Beginner":     "#94A3B8",
  "Below Beginner": "#475569",
};

function LevelBar({ thresholds, e1rm, bodyweightKg, ageMult, sex }) {
  const adjustedThresholds = thresholds.map(t => Math.round(t * ageMult));
  const maxThreshold = adjustedThresholds[adjustedThresholds.length - 1];
  const clampedE1rm = Math.min(e1rm, maxThreshold * 1.05);

  return (
    <View style={{ marginTop: 10 }}>
      <View style={{ flexDirection: "row", height: 6, borderRadius: 4, overflow: "hidden", backgroundColor: "#1e293b" }}>
        {LEVELS.map((lvl, i) => {
          const start = i === 0 ? 0 : adjustedThresholds[i - 1];
          const end   = adjustedThresholds[i];
          const segWidth = ((end - start) / maxThreshold) * 100;
          const filled = clampedE1rm >= end ? 1 : clampedE1rm > start ? (clampedE1rm - start) / (end - start) : 0;
          return (
            <View key={lvl} style={{ width: `${segWidth}%`, backgroundColor: "#1e293b" }}>
              <View style={{
                width: `${Math.min(100, filled * 100)}%`,
                height: "100%",
                backgroundColor: LEVEL_COLORS[lvl],
                opacity: filled > 0 ? 1 : 0.18,
              }} />
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
        {LEVELS.map((lvl) => (
          <Text key={lvl} style={{ fontSize: 7, color: LEVEL_COLORS[lvl], fontWeight: "800", opacity: 0.75 }}>
            {lvl.split(" ")[0].toUpperCase()}
          </Text>
        ))}
      </View>
    </View>
  );
}

export default function StrengthProfileScreen({ visible, onClose }) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [pbs, setPbs] = useState([]);
  const [bodyweightKg, setBodyweightKg] = useState(80);
  const [sex, setSex] = useState("male");
  const [age, setAge] = useState(null);
  const [filter, setFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pbMap, setup, weightLog] = await Promise.all([
        buildPBMap(),
        loadPlanSetup(),
        loadWeightLog(),
      ]);

      // Resolve bodyweight
      const wkg = weightLog?.[0]?.kg || parseFloat(setup?.weight) || 80;
      const userSex = String(setup?.sex || "male").toLowerCase();
      let userAge = null;
      if (setup?.dob) {
        userAge = Math.floor((Date.now() - new Date(setup.dob).getTime()) / (1000 * 60 * 60 * 24 * 365.25));
      } else if (setup?.age) {
        userAge = parseInt(setup.age);
      }

      setBodyweightKg(wkg);
      setSex(userSex);
      setAge(userAge);

      const list = Array.from(pbMap.values())
        .map((pb) => {
          const level = getStrengthLevel(pb.exerciseName, pb.e1rm, wkg, userSex);
          return { ...pb, level };
        })
        .filter((pb) => pb.e1rm > 0)
        .sort((a, b) => {
          const la = a.level?.levelIndex ?? -1;
          const lb = b.level?.levelIndex ?? -1;
          return lb - la;
        });

      setPbs(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const ageMult = ageMultiplier(age);
  const ageLabel = age ? ageGroup(age) : null;

  const groups = useMemo(() => {
    const seen = new Set();
    pbs.forEach(pb => { if (pb.group) seen.add(pb.group); });
    return ["all", ...Array.from(seen).sort()];
  }, [pbs]);

  const displayed = filter === "all" ? pbs : pbs.filter(pb => pb.group === filter);

  const BG = theme.bg, CARD = theme.card, CARD2 = theme.cardInner, BORDER = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, PRIMARY = theme.accent, GREEN = theme.green;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: BG }}>
        {/* Header */}
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingTop: 18, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: BORDER }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: TEXT, fontSize: 22, fontWeight: "900" }}>Strength Profile</Text>
            <Text style={{ color: MUTED, fontSize: 13, fontWeight: "700", marginTop: 2 }}>
              {ageLabel ? `Age group: ${ageLabel}  ·  ` : ""}{bodyweightKg}kg bodyweight  ·  {sex === "female" ? "Female" : "Male"} standards
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: CARD2 }}>
            <Text style={{ color: MUTED, fontWeight: "800" }}>Close</Text>
          </TouchableOpacity>
        </View>

        {/* Age adjustment notice */}
        {age && ageMult < 1 && (
          <View style={{ marginHorizontal: 16, marginTop: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: PRIMARY + "15", borderWidth: 1, borderColor: PRIMARY + "40" }}>
            <Text style={{ color: PRIMARY, fontSize: 12, fontWeight: "700" }}>
              Age-adjusted standards for {ageLabel} — thresholds scaled to {Math.round(ageMult * 100)}% of open standards. Your lifts are rated fairly for your age group.
            </Text>
          </View>
        )}

        {/* Group filter */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44, marginTop: 10 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: "center" }}>
          {groups.map(g => (
            <TouchableOpacity
              key={g}
              onPress={() => setFilter(g)}
              style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: filter === g ? PRIMARY : BORDER, backgroundColor: filter === g ? PRIMARY + "20" : "transparent" }}
            >
              <Text style={{ color: filter === g ? PRIMARY : MUTED, fontSize: 12, fontWeight: "800", textTransform: "capitalize" }}>{g}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {loading ? (
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
            <ActivityIndicator size="large" color={PRIMARY} />
            <Text style={{ color: MUTED, marginTop: 12, fontWeight: "700" }}>Loading your records…</Text>
          </View>
        ) : displayed.length === 0 ? (
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 32 }}>
            <Text style={{ fontSize: 40, marginBottom: 12 }}>🏋️</Text>
            <Text style={{ color: TEXT, fontSize: 18, fontWeight: "900", textAlign: "center" }}>No records yet</Text>
            <Text style={{ color: MUTED, fontSize: 14, fontWeight: "600", textAlign: "center", marginTop: 8 }}>Complete workouts to build your strength profile.</Text>
          </View>
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
            {displayed.map((pb, i) => {
              const lv = pb.level;
              const lvColor = lv ? getLevelColor(lv.level) : "#64748B";
              const lvEmoji = lv ? getLevelEmoji(lv.level) : "🔘";
              const adjThresholds = lv ? lv.thresholds.map(t => Math.round(t * ageMult)) : [];
              const kgToNext = lv && lv.kgToNextLevel > 0 ? Math.round(lv.kgToNextLevel * ageMult) : 0;

              return (
                <View key={`${pb.exerciseName}_${i}`} style={{ backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: BORDER, padding: 16 }}>
                  {/* Exercise name + level badge */}
                  <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" }}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <Text style={{ color: TEXT, fontSize: 16, fontWeight: "900" }}>{pb.exerciseName}</Text>
                      {!!pb.group && <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 2 }}>{pb.group}</Text>}
                    </View>
                    {lv && (
                      <View style={{ alignItems: "center", backgroundColor: lvColor + "20", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: lvColor + "55" }}>
                        <Text style={{ fontSize: 16 }}>{lvEmoji}</Text>
                        <Text style={{ color: lvColor, fontSize: 10, fontWeight: "900", marginTop: 2 }}>{lv.level.toUpperCase()}</Text>
                      </View>
                    )}
                  </View>

                  {/* PB numbers */}
                  <View style={{ flexDirection: "row", gap: 16, marginTop: 12 }}>
                    <View style={{ backgroundColor: CARD2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flex: 1, alignItems: "center" }}>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", letterSpacing: 0.8 }}>BEST SET</Text>
                      <Text style={{ color: TEXT, fontSize: 18, fontWeight: "900", marginTop: 3 }}>{pb.bestWeight}kg × {pb.bestReps}</Text>
                    </View>
                    <View style={{ backgroundColor: CARD2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flex: 1, alignItems: "center" }}>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", letterSpacing: 0.8 }}>EST. 1RM</Text>
                      <Text style={{ color: PRIMARY, fontSize: 18, fontWeight: "900", marginTop: 3 }}>{pb.e1rm}kg</Text>
                    </View>
                    {lv && (
                      <View style={{ backgroundColor: CARD2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flex: 1, alignItems: "center" }}>
                        <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", letterSpacing: 0.8 }}>BW RATIO</Text>
                        <Text style={{ color: GREEN, fontSize: 18, fontWeight: "900", marginTop: 3 }}>{lv.bodyweightRatio}×</Text>
                      </View>
                    )}
                  </View>

                  {/* Level progress bar */}
                  {lv && adjThresholds.length > 0 && (
                    <LevelBar thresholds={adjThresholds} e1rm={pb.e1rm} ageMult={ageMult} />
                  )}

                  {/* Next level call-to-action */}
                  {lv && lv.nextLevel && kgToNext > 0 && (
                    <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 8 }}>
                      <Text style={{ color: lvColor }}>{kgToNext}kg</Text> more to reach <Text style={{ color: TEXT }}>{lv.nextLevel}</Text>
                      {ageLabel ? ` (${ageLabel} adjusted)` : ""}
                    </Text>
                  )}

                  {!!lv?.worldRecord && (
                    <Text style={{ color: MUTED, fontSize: 11, fontWeight: "600", marginTop: 5, opacity: 0.6 }}>
                      Reference benchmark: {lv.worldRecord}
                    </Text>
                  )}
                </View>
              );
            })}
            <View style={{ height: 40 }} />
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}
