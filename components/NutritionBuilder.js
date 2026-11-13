import { useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import { generateNutritionPlan } from "./nutritionEngine";
import {
    loadNutritionLog,
    loadNutritionPlan,
    saveNutritionPlan,
    saveNutritionSettings,
} from "./nutritionStore";
import { computeAdaptiveCalorieReview } from "../lib/adaptiveCoach";
import { loadProfile } from "../lib/profileStore";
import { buildWeeklyReview } from "../lib/weeklyReviewEngine";
import { loadWeightLog } from "../lib/weightStore";

const GOALS = ["Build muscle", "Fat loss", "Body Recomp", "Maintenance", "Strength", "Endurance"];
const DIET_OPTIONS = ["Balanced", "High Carb", "Low Carb", "Keto", "Vegetarian", "Vegan", "Gluten Free", "Dairy Free"];
const MEAL_COUNTS = ["3 meals", "4 meals", "5 meals"];

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

// Ease of use: clear explanation of what info is gathered and how calories are calculated
function CalorieExplainer({ weightKg, heightCm, age, sex, activity, goal, theme }) {
  const bmr = Math.round(10 * n(weightKg, 80) + 6.25 * n(heightCm, 175) - 5 * n(age, 30) + (sex === "female" ? -161 : 5));
  const mult = activity === "Sedentary" ? 1.2 : activity === "Light" ? 1.375 : activity === "Active" ? 1.55 : 1.725;
  const tdee = Math.round(bmr * mult);
  let deficit = 0;
  const g = String(goal).toLowerCase();
  if (g.includes("fat") || g.includes("loss")) deficit = 500;
  else if (g.includes("recomp")) deficit = 200;
  else if (g.includes("build") || g.includes("muscle")) deficit = -250;
  const target = Math.max(1200, tdee - deficit);
  return (
    <View style={{ backgroundColor: theme.cardInner, borderRadius: 12, padding: 12, marginTop: 12, borderWidth: 1, borderColor: theme.border }}>
      <Text style={{ color: theme.text, fontWeight: "800", marginBottom: 6 }}>How your targets are calculated</Text>
      <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 16 }}>
        We gather: weight ({weightKg}kg), height ({heightCm}cm), age ({age}), sex ({sex}), activity level, training days, and goal.
        {"\n"}BMR (Mifflin-St Jeor) ≈ {bmr} kcal. TDEE (maintenance) ≈ {tdee} kcal.
        {"\n"}For your goal we apply a ~{deficit} kcal adjustment → daily target ~{target} kcal.
        {"\n"}Deficit/surplus drives "calorie loss" (fat loss estimate: ~1kg fat ≈ 7700 kcal cumulative deficit).
      </Text>
    </View>
  );
}

function pct(value, total) {
  if (!Number.isFinite(Number(total)) || Number(total) <= 0) return 0;
  return Math.max(0, Math.round((Number(value) / Number(total)) * 100));
}

function Chip({ label, active, onPress, theme }) {
  return (
    <TouchableOpacity
      style={[
        { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
        active && { backgroundColor: theme.accentSoft, borderColor: theme.accent },
      ]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      <Text style={[{ color: theme.muted, fontSize: 12, fontWeight: "800" }, active && { color: theme.text }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function Toggle({ label, value, onPress, theme }) {
  return (
    <TouchableOpacity
      style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 13, marginTop: 10 }}
      onPress={onPress}
      activeOpacity={0.85}
    >
      <Text style={{ color: theme.text, fontWeight: "700", flex: 1, paddingRight: 10 }}>{label}</Text>
      <View style={[{ width: 50, height: 28, borderRadius: 999, backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, padding: 3 }, value && { backgroundColor: theme.accentSoft, borderColor: theme.green }]}>
        <View style={[{ width: 20, height: 20, borderRadius: 20, backgroundColor: theme.muted }, value && { backgroundColor: theme.green, alignSelf: "flex-end" }]} />
      </View>
    </TouchableOpacity>
  );
}

function InputRow({ label, value, onChangeText, keyboardType = "default", placeholder = "", theme }) {
  return (
    <View style={{ flex: 1, marginTop: 10 }}>
      <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", marginBottom: 6 }}>{label}</Text>
      <TextInput
        style={{ backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 12, color: theme.text, paddingHorizontal: 12, paddingVertical: 12, fontWeight: "700" }}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
      />
    </View>
  );
}

export default function NutritionBuilder({ onDone, onCancel }) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [existingPlan, setExistingPlan] = useState(null);
  const [heightCm, setHeightCm] = useState("178");
  const [weightKg, setWeightKg] = useState("88");
  const [age, setAge] = useState("30");
  const [sex, setSex] = useState("male");
  const [goal, setGoal] = useState("Build muscle");
  const [dietStyle, setDietStyle] = useState("Balanced");
  const [activity, setActivity] = useState("Active");
  const [trainingDays, setTrainingDays] = useState("4");
  const [mealTiming, setMealTiming] = useState("4 meals");
  const [budgetMode, setBudgetMode] = useState(true);
  const [easyMeals, setEasyMeals] = useState(true);
  const [highProtein, setHighProtein] = useState(true);
  const [glutenFree, setGlutenFree] = useState(false);
  const [dairyFree, setDairyFree] = useState(false);
  const [meatFree, setMeatFree] = useState(false);
  const [weeklyCardioMinutes, setWeeklyCardioMinutes] = useState("90");
  const [adaptiveNudge, setAdaptiveNudge] = useState(0);
  const [adaptiveHint, setAdaptiveHint] = useState("");

  const s = useMemo(() => StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.bg },
    center: { justifyContent: "center", alignItems: "center" },
    loadingText: { color: theme.muted, marginTop: 10, fontWeight: "700" },
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: theme.border },
    headerBtn: { color: theme.muted, fontWeight: "800" },
    headerTitle: { color: theme.text, fontSize: 16, fontWeight: "900" },
    currentPlanCard: { backgroundColor: theme.cardInner, borderRadius: 16, borderWidth: 1, borderColor: theme.border, padding: 14, marginBottom: 14 },
    currentPlanHint: { color: theme.muted, marginTop: 8, fontSize: 12, lineHeight: 18 },
    card: { backgroundColor: theme.card, borderRadius: 18, borderWidth: 1, borderColor: theme.border, padding: 14, marginBottom: 14 },
    cardTitle: { color: theme.text, fontSize: 16, fontWeight: "900", marginBottom: 6 },
    cardSub: { color: theme.muted, fontSize: 13, lineHeight: 18 },
    rowWrap: { flexDirection: "row", gap: 10 },
    smallLabel: { color: theme.muted, fontSize: 12, fontWeight: "700", marginTop: 12, marginBottom: 8 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    metricRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
    metricTile: { flex: 1, minWidth: 70, backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, alignItems: "center" },
    metricValue: { color: theme.text, fontWeight: "900", fontSize: 18 },
    metricLabel: { color: theme.muted, fontSize: 11, fontWeight: "700", marginTop: 4 },
    previewMacroList: { gap: 8, marginTop: 10 },
    previewMacroCard: { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12 },
    previewMacroTitle: { color: theme.accent, fontSize: 12, fontWeight: "900", textTransform: "uppercase", marginBottom: 4 },
    previewMacroMain: { color: theme.text, fontSize: 14, fontWeight: "800" },
    previewMacroSub: { color: theme.muted, fontSize: 12, marginTop: 3 },
    previewScienceBox: { backgroundColor: theme.accentSoft, borderRadius: 10, borderWidth: 1, borderColor: theme.borderStrong, padding: 12, marginTop: 10 },
    previewScienceText: { color: theme.text, fontSize: 12, lineHeight: 18 },
    previewSub: { color: theme.muted, marginTop: 10, fontSize: 12, lineHeight: 18 },
    previewNote: { color: theme.text, marginTop: 10, fontSize: 13, lineHeight: 20 },
    coachHeadline: { color: theme.accent, fontSize: 14, fontWeight: "900", lineHeight: 20, marginBottom: 8 },
    coachLine: { color: theme.text, fontSize: 12, lineHeight: 18, marginBottom: 6 },
    coachMuted: { color: theme.muted, fontSize: 12, lineHeight: 17, marginBottom: 4 },
    bullet: { color: theme.muted, fontSize: 12, lineHeight: 18, marginBottom: 4 },
    ingredient: { color: theme.muted, fontSize: 11, lineHeight: 16 },
    saveBtn: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 16, alignItems: "center", marginTop: 4 },
    saveBtnText: { color: "#fff", fontWeight: "900", fontSize: 15 },
  }), [theme]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [current, profile] = await Promise.all([
        loadNutritionPlan(),
        loadProfile().catch(() => null),
      ]);
      if (!mounted) return;
      setExistingPlan(current);

      // Prefer plan-stored profile, then user profile, then defaults
      const planProfile = current?.profile || {};
      const weight =
        planProfile.weightKg || profile?.weightKg || profile?.weight;
      const height = planProfile.heightCm || profile?.heightCm;
      const ageVal = planProfile.age || profile?.age;
      const sexVal = planProfile.sex || profile?.sex;
      if (weight) setWeightKg(String(weight));
      if (height) setHeightCm(String(height));
      if (ageVal) setAge(String(ageVal));
      if (sexVal) setSex(String(sexVal).toLowerCase());
      if (planProfile.activity) setActivity(planProfile.activity);
      if (planProfile.trainingDays) setTrainingDays(String(planProfile.trainingDays));

      if (current) {
        setGoal(current?.meta?.goal || current?.preferences?.goal || "Build muscle");
        setDietStyle(current?.meta?.dietStyle || "Balanced");
        setBudgetMode(!!current?.preferences?.budgetMode);
        setEasyMeals(current?.preferences?.easyMeals !== false);
        setHighProtein(current?.preferences?.highProtein !== false);
        setGlutenFree(!!current?.preferences?.glutenFree);
        setDairyFree(!!current?.preferences?.dairyFree);
        setMeatFree(!!current?.preferences?.meatFree);
        setWeeklyCardioMinutes(String(current?.preferences?.weeklyCardioMinutes || 90));
        if (current?.preferences?.mealTiming) setMealTiming(current.preferences.mealTiming);

        // Adaptive calorie nudge from recent food logs + weight trend + weekly review
        try {
          const logsByDate = {};
          const today = new Date();
          // 21 days so the adaptive review can estimate real maintenance from intake + weight trend
          for (let i = 1; i <= 21; i++) {
            const d = new Date(today);
            d.setDate(d.getDate() - i);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            const raw = await loadNutritionLog(key).catch(() => null);
            const items = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
            if (items.length) logsByDate[key] = items;
          }
          const weightLog = await loadWeightLog().catch(() => []);
          const calorieReview = computeAdaptiveCalorieReview(logsByDate, current, { weightLog });
          let nudge = 0;
          let hint = "";
          if (
            calorieReview?.nudge &&
            calorieReview.status !== "insufficient_data" &&
            calorieReview.status !== "no_plan"
          ) {
            nudge = calorieReview.nudge;
            hint = calorieReview.suggestion || "";
          }
          // Weekly review: if protein is consistently short, nudge calories up slightly for adherence
          try {
            const week = await buildWeeklyReview(new Date());
            const avgP = Number(week?.nutrition?.avgProtein || 0);
            const targetP = Number(
              current?.macros?.proteinG || current?.targets?.macros?.proteinG || 0
            );
            if (week && targetP > 0 && avgP > 0 && avgP < targetP * 0.75 && week.nutrition?.loggedDays >= 3) {
              nudge = Math.max(nudge, 100);
              hint = [
                hint,
                `Weekly review: avg protein ${avgP}g vs ~${targetP}g target — plan includes slightly higher calories to make protein hits realistic.`,
              ]
                .filter(Boolean)
                .join(" ");
            }
            if (week?.nextFocus?.title && /protein|nutrition|food/i.test(week.nextFocus.title)) {
              hint = [
                hint,
                `Review focus: ${week.nextFocus.title}${week.nextFocus.detail ? ` — ${week.nextFocus.detail}` : ""}.`,
              ]
                .filter(Boolean)
                .join(" ");
            }
          } catch {}
          if (nudge || hint) {
            setAdaptiveNudge(nudge);
            setAdaptiveHint(hint);
          }
        } catch {}
      }
      setLoading(false);
    })();
    return () => { mounted = false; };
  }, []);

  // Keep dietary toggles aligned with selected diet style in the live preview
  const effectiveMeatFree =
    meatFree || /vegan|veget/i.test(dietStyle);
  const effectiveDairyFree =
    dairyFree || /vegan|dairy/i.test(dietStyle);
  const effectiveGlutenFree =
    glutenFree || /gluten/i.test(dietStyle);

  const preview = useMemo(
    () =>
      generateNutritionPlan({
        sex,
        weightKg: n(weightKg, 88),
        heightCm: n(heightCm, 178),
        age: n(age, 30),
        goal,
        dietStyle,
        activity,
        trainingDays: n(trainingDays, 4),
        mealTiming,
        adaptiveCalorieNudge: adaptiveNudge,
        budgetMode,
        easyMeals,
        highProtein,
        glutenFree: effectiveGlutenFree,
        dairyFree: effectiveDairyFree,
        meatFree: effectiveMeatFree,
        weeklyCardioMinutes: n(weeklyCardioMinutes, 90),
      }),
    [sex, weightKg, heightCm, age, goal, dietStyle, activity, trainingDays, mealTiming, adaptiveNudge, budgetMode, easyMeals, highProtein, effectiveGlutenFree, effectiveDairyFree, effectiveMeatFree, weeklyCardioMinutes]
  );

  const previewMacroBreakdown = useMemo(() => {
    const mealCount = Math.max(1, preview?.meals?.length || 1);
    const totalCalories = Math.max(1, preview?.calories || 0);
    return [
      {
        key: "Protein",
        grams: Math.round(preview?.macros?.proteinG || 0),
        kcal: Math.round((preview?.macros?.proteinG || 0) * 4),
        pct: pct((preview?.macros?.proteinG || 0) * 4, totalCalories),
        perMeal: Math.round((preview?.macros?.proteinG || 0) / mealCount),
      },
      {
        key: "Carbs",
        grams: Math.round(preview?.macros?.carbsG || 0),
        kcal: Math.round((preview?.macros?.carbsG || 0) * 4),
        pct: pct((preview?.macros?.carbsG || 0) * 4, totalCalories),
        perMeal: Math.round((preview?.macros?.carbsG || 0) / mealCount),
      },
      {
        key: "Fats",
        grams: Math.round(preview?.macros?.fatsG || 0),
        kcal: Math.round((preview?.macros?.fatsG || 0) * 9),
        pct: pct((preview?.macros?.fatsG || 0) * 9, totalCalories),
        perMeal: Math.round((preview?.macros?.fatsG || 0) / mealCount),
      },
    ];
  }, [preview]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const plan = {
        ...preview,
        profile: {
          sex,
          weightKg: n(weightKg, 88),
          heightCm: n(heightCm, 178),
          age: n(age, 30),
          activity,
          trainingDays: n(trainingDays, 4),
        },
      };
      const saved = await saveNutritionPlan(plan);
      await saveNutritionSettings({
        weeklyTargets: {
          calories: saved?.plan?.preferences?.weeklyCalorieTarget || preview.preferences.weeklyCalorieTarget,
          proteinG: saved?.plan?.preferences?.weeklyProteinTarget || preview.preferences.weeklyProteinTarget,
          cardioMinutes: n(weeklyCardioMinutes, 90),
        },
        dietary: {
          budgetMode,
          easyMeals,
          highProtein,
          glutenFree: effectiveGlutenFree,
          dairyFree: effectiveDairyFree,
          meatFree: effectiveMeatFree,
        },
      });
      if (!saved?.ok) throw new Error(saved?.error || "Could not save plan");
      onDone?.({ ok: true, plan: saved.plan });
    } catch (e) {
      Alert.alert("Nutrition save failed", e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={[s.root, s.center]}>
        <ActivityIndicator color={theme.accent} />
        <Text style={s.loadingText}>Loading nutrition builder…</Text>
      </SafeAreaView>
    );
  }

  const bmr = preview?.explanation?.bmr || 0;
  const tdee = preview?.explanation?.tdee || 0;

  return (
    <SafeAreaView style={s.root}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => onCancel?.()}>
          <Text style={s.headerBtn}>Back</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>Nutrition Builder</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {existingPlan ? (
          <View style={s.currentPlanCard}>
            <Text style={s.cardTitle}>Current Plan</Text>
            <Text style={s.cardSub}>{existingPlan?.meta?.goal || "Current goal"} · {existingPlan?.calories || 0} kcal · {existingPlan?.meals?.length || 0} meals</Text>
            <Text style={s.currentPlanHint}>Amend the settings below and save to rebuild it cleanly.</Text>
          </View>
        ) : null}

        <View style={s.card}>
          <Text style={s.cardTitle}>Profile</Text>
          <View style={s.rowWrap}>
            <InputRow label="Height (cm)" value={heightCm} onChangeText={setHeightCm} keyboardType="numeric" theme={theme} />
            <InputRow label="Weight (kg)" value={weightKg} onChangeText={setWeightKg} keyboardType="numeric" theme={theme} />
          </View>
          <View style={s.rowWrap}>
            <InputRow label="Age" value={age} onChangeText={setAge} keyboardType="numeric" theme={theme} />
            <InputRow label="Training days/wk" value={trainingDays} onChangeText={setTrainingDays} keyboardType="numeric" theme={theme} />
          </View>
          <CalorieExplainer
            weightKg={weightKg}
            heightCm={heightCm}
            age={age}
            sex={sex}
            activity={activity}
            goal={goal}
            theme={theme}
          />
          <Text style={s.smallLabel}>Sex</Text>
          <View style={s.chipRow}>{["male", "female"].map((item) => <Chip key={item} label={item} active={sex === item} onPress={() => setSex(item)} theme={theme} />)}</View>
          <Text style={s.smallLabel}>Activity level</Text>
          <View style={s.chipRow}>{["Sedentary", "Light", "Active", "Very active"].map((item) => <Chip key={item} label={item} active={activity === item} onPress={() => setActivity(item)} theme={theme} />)}</View>
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>Goal and style</Text>
          <Text style={s.smallLabel}>Goal</Text>
          <View style={s.chipRow}>{GOALS.map((item) => <Chip key={item} label={item} active={goal === item} onPress={() => setGoal(item)} theme={theme} />)}</View>
          <Text style={s.smallLabel}>Diet style</Text>
          <View style={s.chipRow}>{DIET_OPTIONS.map((item) => <Chip key={item} label={item} active={dietStyle === item} onPress={() => setDietStyle(item)} theme={theme} />)}</View>
          <Text style={s.smallLabel}>Meals per day</Text>
          <View style={s.chipRow}>{MEAL_COUNTS.map((item) => <Chip key={item} label={item} active={mealTiming === item} onPress={() => setMealTiming(item)} theme={theme} />)}</View>
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>Daily-use preferences</Text>
          <Toggle label="Budget-friendly meals" value={budgetMode} onPress={() => setBudgetMode((p) => !p)} theme={theme} />
          <Toggle label="Easy meals" value={easyMeals} onPress={() => setEasyMeals((p) => !p)} theme={theme} />
          <Toggle label="High protein bias" value={highProtein} onPress={() => setHighProtein((p) => !p)} theme={theme} />
          <Toggle label="Gluten free" value={glutenFree} onPress={() => setGlutenFree((p) => !p)} theme={theme} />
          <Toggle label="Dairy free" value={dairyFree} onPress={() => setDairyFree((p) => !p)} theme={theme} />
          <Toggle label="Meat free" value={meatFree} onPress={() => setMeatFree((p) => !p)} theme={theme} />
          <InputRow label="Weekly cardio target (minutes)" value={weeklyCardioMinutes} onChangeText={setWeeklyCardioMinutes} keyboardType="numeric" theme={theme} />
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>Preview</Text>
          <View style={s.metricRow}>
            <View style={s.metricTile}><Text style={s.metricValue}>{bmr}</Text><Text style={s.metricLabel}>BMR kcal</Text></View>
            <View style={s.metricTile}><Text style={s.metricValue}>{tdee}</Text><Text style={s.metricLabel}>maintenance</Text></View>
            <View style={s.metricTile}><Text style={s.metricValue}>{preview.calories}</Text><Text style={s.metricLabel}>target kcal</Text></View>
          </View>
          <View style={s.metricRow}>
            <View style={s.metricTile}><Text style={s.metricValue}>{preview.meals.length}</Text><Text style={s.metricLabel}>meals/day</Text></View>
            <View style={s.metricTile}><Text style={s.metricValue}>{Math.round(preview.waterTargetMl / 1000 * 10) / 10}L</Text><Text style={s.metricLabel}>water/day</Text></View>
          </View>
          <View style={s.previewMacroList}>
            {previewMacroBreakdown.map((macro) => (
              <View key={macro.key} style={s.previewMacroCard}>
                <Text style={s.previewMacroTitle}>{macro.key}</Text>
                <Text style={s.previewMacroMain}>{macro.grams}g per day</Text>
                <Text style={s.previewMacroSub}>{macro.kcal} kcal · {macro.pct}% of calories · ~{macro.perMeal}g per meal</Text>
              </View>
            ))}
          </View>
          <View style={s.previewScienceBox}>
            <Text style={s.previewScienceText}>{preview.explanation.summary}</Text>
          </View>
          {adaptiveHint ? (
            <Text style={s.previewNote}>
              Adaptive coach: {adaptiveHint}
              {adaptiveNudge
                ? ` Applied ${adaptiveNudge > 0 ? "+" : ""}${adaptiveNudge} kcal to your target.`
                : ""}
            </Text>
          ) : null}
        </View>

        {/* Gains-first coaching — nutrition is most of the result */}
        {preview?.coaching ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Coach advice (nutrition = gains)</Text>
            <Text style={s.coachHeadline}>{preview.coaching.headline}</Text>
            {(preview.coaching.priorityActions || []).map((line, i) => (
              <Text key={`pa_${i}`} style={s.coachLine}>→ {line}</Text>
            ))}
            <Text style={s.smallLabel}>Non-negotiables</Text>
            {(preview.coaching.principles || []).slice(0, 4).map((line, i) => (
              <Text key={`pr_${i}`} style={s.bullet}>• {line}</Text>
            ))}
            <Text style={s.smallLabel}>Training days</Text>
            {(preview.coaching.trainingDayAdvice || []).slice(0, 3).map((line, i) => (
              <Text key={`td_${i}`} style={s.bullet}>• {line}</Text>
            ))}
            <Text style={s.smallLabel}>Rest days</Text>
            {(preview.coaching.restDayAdvice || []).slice(0, 2).map((line, i) => (
              <Text key={`rd_${i}`} style={s.bullet}>• {line}</Text>
            ))}
            <Text style={s.smallLabel}>Adherence</Text>
            {(preview.coaching.adherenceTips || []).slice(0, 3).map((line, i) => (
              <Text key={`ad_${i}`} style={s.bullet}>• {line}</Text>
            ))}
            <Text style={[s.coachMuted, { marginTop: 8 }]}>
              Train day ~{preview.trainingDayCalories} kcal · Rest day ~{preview.restDayCalories} kcal ·
              ~{preview.coaching.perMealProtein}g protein per meal
            </Text>
          </View>
        ) : null}

        {preview?.meals?.length ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Meal plan (portioned to targets)</Text>
            <Text style={s.cardSub}>
              Real NZ supermarket foods with kitchen-friendly grams. Each slot has 2 options — default is the higher-protein pick.
            </Text>
            <View style={{ marginTop: 12, gap: 10 }}>
              {preview.meals.map((meal) => {
                const opt = meal.options?.[meal.selectedOptionIndex || 0] || meal.options?.[0];
                const alt = meal.options?.find((_, idx) => idx !== (meal.selectedOptionIndex || 0));
                return (
                  <View key={meal.id} style={s.previewMacroCard}>
                    <Text style={s.previewMacroTitle}>
                      {meal.label}
                      {meal.time ? ` · ${meal.time}` : ""}
                    </Text>
                    <Text style={s.previewMacroMain}>
                      {opt?.name || "Meal"} · {opt?.calories || meal.targetCalories || 0} kcal
                    </Text>
                    <Text style={s.previewMacroSub}>
                      P {Math.round(opt?.macros?.proteinG || 0)}g
                      {meal.targetProteinG ? ` / ~${meal.targetProteinG}g` : ""}
                      {" · "}C {Math.round(opt?.macros?.carbsG || 0)}g · F{" "}
                      {Math.round(opt?.macros?.fatsG || 0)}g
                    </Text>
                    {(opt?.items || []).slice(0, 6).map((item, idx) => (
                      <Text key={`${meal.id}_ing_${idx}`} style={s.ingredient}>
                        · {item.name}{" "}
                        {item.unit === "g" ? `${Math.round(item.amount)}g` : `× ${item.amount}`}
                      </Text>
                    ))}
                    {opt?.coachNote ? (
                      <Text style={[s.coachMuted, { marginTop: 6 }]}>Tip: {opt.coachNote}</Text>
                    ) : null}
                    {alt?.name ? (
                      <Text style={[s.ingredient, { marginTop: 4 }]}>Alt: {alt.name}</Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {preview?.groceryList?.length ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Today&apos;s shop (from selected meals)</Text>
            <Text style={s.cardSub}>Rough daily amounts from the default options — scale for meal prep.</Text>
            <View style={{ marginTop: 10, gap: 4 }}>
              {preview.groceryList.slice(0, 16).map((g, i) => (
                <Text key={`g_${i}`} style={s.bullet}>
                  • {g.display || g.name}
                </Text>
              ))}
            </View>
          </View>
        ) : null}

        <TouchableOpacity style={[s.saveBtn, saving && { opacity: 0.7 }]} onPress={handleSave} disabled={saving}>
          <Text style={s.saveBtnText}>{saving ? "Saving…" : "Save Nutrition Plan"}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
