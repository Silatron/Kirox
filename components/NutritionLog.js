import * as ImagePicker from "expo-image-picker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Svg, { Circle } from "react-native-svg";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTheme } from "../contexts/ThemeContext";
import {
    ActivityIndicator,
    Alert,
    Modal,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { computeAdaptiveCalorieReview } from "../lib/adaptiveCoach";
import { currentCalorieNote, markCalorieNoteSeen, runWeeklyCalorieCoach, undoWeeklyCalorieCoach } from "../lib/autoCalorieCoach";
import { countRecentWeighIns, getWeighInReminder, setWeighInReminder } from "../lib/weighInReminder";
import { loadWeightLog } from "../lib/weightStore";
import AskKirox from "./AskKirox";
import BarcodeScanner from "./BarcodeScanner";
import CoachBriefCard from "./CoachBriefCard";
import { cancel as cancelNotif, requestNotificationPermissions, scheduleDaily } from "../lib/notificationService";
import NutritionFoodLibrary from "./NutritionFoodLibrary";
import { scanFoodFromImage, scanMealFromImage, estimateMacrosFromText } from "./aiHelper";
import MealScanSheet from "./MealScanSheet";
import {
    addFoodToLog,
    addPantryItem,
    addRecipe,
    addSavedMeal,
    addWaterForDate,
    buildMealFromFoods,
    clearNutritionPlan,
    computeNutritionStreak,
    getFoodAlternatives,
    getWaterForDate,
    loadFavoriteFoods,
    loadNutritionLog,
    loadNutritionPlan,
    loadPantry,
    loadRecipes,
    loadSavedMeals,
    lookupFoodByBarcode,
    removePantryItem,
    saveNutritionLog,
    saveNutritionPlan,
    suggestMealsFromPantry,
    todayKey,
    getDailyNutritionTotals,
    getNutritionSummaryForWeek
} from "./nutritionStore";

const MEAL_REMINDER_KEY = "kirox_meal_reminders_v1";

async function loadMealReminderIds() {
  try { const r = await AsyncStorage.getItem(MEAL_REMINDER_KEY); return r ? JSON.parse(r) : {}; } catch { return {}; }
}
async function saveMealReminderIds(map) {
  await AsyncStorage.setItem(MEAL_REMINDER_KEY, JSON.stringify(map));
}
function parseMealTime(timeStr) {
  const m = String(timeStr || "").match(/^(\d{1,2}):(\d{2})/);
  return m ? { hour: parseInt(m[1], 10), minute: parseInt(m[2], 10) } : null;
}

const TABS = ["Dashboard", "Log", "Plan", "Pantry", "Recipes", "Library"];

function n(v, fallback = 0) {
  if (v == null) return fallback;
  const s = String(v).trim().replace(",", ".");
  if (!s) return fallback;
  const x = Number(s);
  return Number.isFinite(x) ? x : fallback;
}

function formatAmount(item) {
  if (!item) return "";
  const raw = n(item.amount, 0);
  const amt = Math.round(raw * 10) / 10;
  const amtInt = Math.round(raw);
  if (item.unit === "scoop") return `${amt} scoop${amt === 1 ? "" : "s"}`;
  if (item.unit === "each" || item.unit === "bottle") return `${amt} ${item.unit}`;
  if (item.unit === "serving") return `${amt} serving${amt === 1 ? "" : "s"}`;
  if (item.unit === "whole") return `${amtInt}`;
  if (item.unit === "cloves") return `${amtInt} clove${amtInt === 1 ? "" : "s"}`;
  if (item.unit === "ml") return `${amtInt}ml`;
  return `${amtInt}g`;
}

function clamp(x, min, max) {
  return Math.max(min, Math.min(max, x));
}

function pct(value, total) {
  if (!Number.isFinite(Number(total)) || Number(total) <= 0) return 0;
  return Math.max(0, Math.round((Number(value) / Number(total)) * 100));
}

function macroCalories(label, grams) {
  const isFat = String(label || "").toLowerCase().startsWith("fat");
  return Math.round(n(grams) * (isFat ? 9 : 4));
}

function formatRemaining(amount, unit = "g") {
  const rounded = Math.round(amount);
  if (rounded > 0) return `${rounded}${unit} left`;
  if (rounded < 0) return `${Math.abs(rounded)}${unit} over`;
  return "On target";
}

function buildNutritionMove({ remainingCalories, remainingProtein, remainingCarbs, remainingFats, totals = {}, targets = {} }) {
  // Enhanced for more "AI" feel using actual logged vs target data
  const proteinGap = remainingProtein || (targets.proteinG || 150) - (totals.p || 0);
  const carbGap = remainingCarbs || (targets.carbsG || 200) - (totals.c || 0);
  const fatGap = remainingFats || (targets.fatsG || 70) - (totals.f || 0);
  const calGap = remainingCalories || (targets.calories || 2000) - (totals.cal || 0);

  if (proteinGap >= 35 && carbGap >= 40) {
    return {
      title: "Protein + carb top-up",
      body: `You still need ~${Math.round(proteinGap)}g protein and carbs for recovery. Prioritise lean protein with easy carbs.`,
      ideas: ["Chicken and rice", "Protein shake + banana", "Greek yoghurt + oats"],
    };
  }
  if (proteinGap >= 30) {
    return {
      title: "Hit protein first",
      body: `Protein gap is ${Math.round(proteinGap)}g. Close that before extra snacks to protect muscle and hit goals.`,
      ideas: ["Greek yoghurt bowl", "Eggs on toast", "Tuna salad"],
    };
  }
  if (carbGap >= 45) {
    return {
      title: "Fuel performance",
      body: `Carbs lagging by ~${Math.round(carbGap)}g. Add clean carbs to support energy and recovery.`,
      ideas: ["Oats with fruit", "Rice or potato with dinner", "Sweet potato"],
    };
  }
  if (fatGap >= 15 && calGap >= 250) {
    return {
      title: "Round out the day",
      body: `Room for ~${Math.round(fatGap)}g fats and ${Math.round(calGap)} kcal. Balanced meal with healthy fats.`,
      ideas: ["Salmon and potatoes", "Wrap with avocado", "Nuts + cheese"],
    };
  }
  return {
    title: "Stay tidy",
    body: `Close to target (gap ~${Math.round(calGap)} kcal). Keep next meal light, balanced, protein-led.`,
    ideas: ["Cottage cheese and berries", "Small shake", "Veggie omelette"],
  };
}

function buildMealTimingGuide({ plan, log, remainingProtein, remainingCarbs }) {
  const meals = Array.isArray(plan?.meals) ? plan.meals : [];
  if (!meals.length) return null;

  const normalizeMealText = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  const loggedMealIds = new Set((Array.isArray(log) ? log : []).map((item) => String(item?.mealId || "")).filter(Boolean));
  const loggedTokens = new Set();

  (Array.isArray(log) ? log : []).forEach((item) => {
    [item?.label, item?.name, ...(Array.isArray(item?.items) ? item.items.map((food) => food?.name) : [])]
      .map(normalizeMealText)
      .filter(Boolean)
      .forEach((token) => loggedTokens.add(token));
  });

  const states = meals.map((meal) => {
    const label = String(meal?.label || "Meal").trim();
    const mealLabel = normalizeMealText(label);
    const optionNames = (Array.isArray(meal?.options) ? meal.options : [])
      .map((option) => normalizeMealText(option?.name))
      .filter(Boolean);

    const logged =
      loggedMealIds.has(String(meal?.id || "")) ||
      loggedTokens.has(mealLabel) ||
      [...loggedTokens].some((token) => token.includes(mealLabel) || mealLabel.includes(token) || optionNames.some((name) => token.includes(name) || name.includes(token)));

    return {
      id: meal?.id,
      label,
      time: String(meal?.time || "").trim(),
      logged,
    };
  });

  const nextPending = states.find((item) => !item.logged) || null;

  if (!nextPending) {
    return {
      headline: "Meal structure is covered",
      body: "You have already logged each main meal slot today. Keep any extras protein-led and controlled.",
      states,
    };
  }

  const proteinGap = Math.max(0, Math.round(remainingProtein));
  const carbGap = Math.max(0, Math.round(remainingCarbs));
  const focus = proteinGap >= 30
    ? `You still need about ${proteinGap}g of protein, so make the next meal protein-first.`
    : carbGap >= 40
    ? `Carbs are the bigger gap now, so pair the next meal with an easy carb source.`
    : "Keep the next meal balanced and easy to stick to.";

  const nextMealFull = meals.find((m) => String(m?.id) === String(nextPending.id)) || null;

  return {
    headline: `${nextPending.label}${nextPending.time ? ` around ${nextPending.time}` : ""}`,
    body: focus,
    states,
    nextMealId: nextPending.id || null,
    nextMeal: nextMealFull,
  };
}

function pickBestFitMeal({ plan, savedMeals, pantryIdeas, totals, calories, targetP, targetC, targetF, selections }) {
  const candidates = [];

  (plan?.meals || []).forEach((meal) => {
    const optIdx = selections?.[meal.id] ?? clamp(n(meal?.selectedOptionIndex, 0), 0, Math.max(0, (meal?.options?.length || 1) - 1));
    const option = getSelectedOption(meal, optIdx);
    if (!option) return;
    candidates.push({
      source: "planned",
      sourceLabel: meal?.label || "Planned meal",
      name: option?.name || meal?.label || "Meal",
      calories: n(option?.calories),
      macros: option?.macros || {},
      meal,
      optionIndex: optIdx,
    });
  });

  (savedMeals || []).forEach((meal) => {
    candidates.push({
      source: "saved",
      sourceLabel: "Saved meal",
      name: meal?.name || meal?.label || "Meal",
      calories: n(meal?.calories),
      macros: meal?.macros || {},
      entry: meal,
    });
  });

  (pantryIdeas || []).forEach((meal) => {
    candidates.push({
      source: "pantry",
      sourceLabel: "Pantry idea",
      name: meal?.name || "Meal",
      calories: n(meal?.calories),
      macros: meal?.macros || {},
      entry: meal,
    });
  });

  const remainingProtein = Math.max(0, targetP - n(totals?.p));
  const remainingCarbs = Math.max(0, targetC - n(totals?.c));
  const remainingFats = Math.max(0, targetF - n(totals?.f));
  const remainingCalories = Math.max(0, calories - n(totals?.cal));

  return candidates
    .map((candidate) => {
      const protein = n(candidate?.macros?.proteinG);
      const carbs = n(candidate?.macros?.carbsG);
      const fats = n(candidate?.macros?.fatsG);
      const kcal = n(candidate?.calories);

      let score = 0;
      score += Math.min(protein, Math.max(remainingProtein, 20)) * 3;
      score += Math.min(carbs, Math.max(remainingCarbs, 20)) * 1.4;
      score += Math.min(fats, Math.max(remainingFats, 8)) * 0.8;
      score += remainingCalories > 0 ? Math.min(kcal, Math.max(remainingCalories, 200)) / 20 : -kcal / 60;
      if (remainingProtein >= 25 && protein < 15) score -= 15;

      return { ...candidate, score };
    })
    .sort((a, b) => b.score - a.score)[0] || null;
}

function getSelectedOption(meal, idxOverride) {
  const idx = typeof idxOverride === "number" ? idxOverride : clamp(n(meal?.selectedOptionIndex, 0), 0, Math.max(0, (meal?.options?.length || 1) - 1));
  return meal?.options?.[idx] || meal?.options?.[0] || null;
}


function MacroRing({ size = 78, thickness = 8, progress = 0, color = "#3b82f6", logged, target, label }) {
  const { theme } = useTheme();
  const r = (size - thickness) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.min(1, Math.max(0, progress)));
  return (
    <View style={{ alignItems: "center", gap: 5 }}>
      <View style={{ width: size, height: size }}>
        <Svg width={size} height={size} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={color + "33"} strokeWidth={thickness} fill="none" />
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={thickness} fill="none"
            strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round" />
        </Svg>
        <View style={{ position: "absolute", width: size, height: size, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: "900", lineHeight: 18 }}>{logged}</Text>
          <Text style={{ color: theme.muted, fontSize: 8, fontWeight: "700" }}>/{target}g</Text>
        </View>
      </View>
      <Text style={{ color, fontSize: 10, fontWeight: "800", letterSpacing: 0.4 }}>{label.toUpperCase()}</Text>
    </View>
  );
}

export default function NutritionLog({ onAdd, isFocused }) {
  const { theme } = useTheme();
  const BG = theme.bg, CARD = theme.card, HEADER = theme.cardInner, TEXT = theme.text;
  const MUTED = theme.muted, ACCENT = theme.accent, GREEN = theme.green;
  const AMBER = theme.orange, STROKE = theme.border, RED = theme.red;

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: BG },
    floatLog: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: CARD,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: STROKE,
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: -4 },
      elevation: 12,
    },
    macroRingRow: { flexDirection: "row", gap: 10, alignItems: "center" },
    emptyScreen: { flex: 1, backgroundColor: BG, alignItems: "center", justifyContent: "center", padding: 32 },
    emptyIcon: { fontSize: 56, marginBottom: 16 },
    emptyTitle: { color: TEXT, fontSize: 20, fontWeight: "900", marginBottom: 8 },
    emptyHint: { color: MUTED, fontSize: 14, textAlign: "center", marginBottom: 24, lineHeight: 22 },
    buildBtn: { backgroundColor: ACCENT, paddingVertical: 16, paddingHorizontal: 32, borderRadius: 12 },
    buildBtnText: { color: "#fff", fontWeight: "900", fontSize: 16 },
    summaryCard: { backgroundColor: CARD, margin: 16, borderRadius: 20, padding: 20, borderWidth: 1, borderColor: STROKE },
    summaryTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 },
    summaryCalories: { color: TEXT, fontSize: 36, fontWeight: "900" },
    summaryLabel: { color: MUTED, fontSize: 13, fontWeight: "700", marginTop: 2 },
    progressBg: { height: 6, backgroundColor: HEADER, borderRadius: 3, overflow: "hidden", marginBottom: 6 },
    progressFill: { height: "100%", borderRadius: 3 },
    progressPct: { color: MUTED, fontSize: 12, fontWeight: "700", marginBottom: 10 },
    summaryHint: { color: TEXT, fontSize: 12, lineHeight: 18, marginBottom: 12 },
    deficitLine: { color: TEXT, fontSize: 13, fontWeight: "800", marginTop: 4 },
    lossEst: { color: MUTED, fontSize: 11, marginTop: 2 },
    waterCard: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: HEADER, borderRadius: 12, padding: 12 },
    macroGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10, marginBottom: 2 },
    nextMoveCard: { backgroundColor: "rgba(59,130,246,0.10)", borderRadius: 12, borderWidth: 1, borderColor: "rgba(59,130,246,0.25)", padding: 12, marginTop: 12 },
    nextMoveKicker: { color: "#93c5fd", fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 },
    nextMoveTitle: { color: TEXT, fontSize: 15, fontWeight: "900", marginBottom: 4 },
    nextMoveBody: { color: MUTED, fontSize: 12, lineHeight: 18 },
    nextMoveIdeasRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
    nextMoveIdeaChip: { backgroundColor: HEADER, borderRadius: 999, borderWidth: 1, borderColor: STROKE, paddingHorizontal: 10, paddingVertical: 6 },
    nextMoveIdeaText: { color: TEXT, fontSize: 11, fontWeight: "700" },
    timingStatusRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
    timingChip: { backgroundColor: HEADER, borderRadius: 999, borderWidth: 1, borderColor: STROKE, paddingHorizontal: 10, paddingVertical: 6 },
    timingChipDone: { backgroundColor: GREEN + "18", borderColor: GREEN + "44" },
    timingChipText: { color: TEXT, fontSize: 11, fontWeight: "700" },
    timingChipTextDone: { color: GREEN },
    bestFitCard: { marginTop: 12, backgroundColor: HEADER, borderRadius: 12, borderWidth: 1, borderColor: STROKE, padding: 12, flexDirection: "row", alignItems: "center" },
    bestFitKicker: { color: "#93c5fd", fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 },
    bestFitTitle: { color: TEXT, fontSize: 14, fontWeight: "900" },
    bestFitMeta: { color: TEXT, fontSize: 12, fontWeight: "700", marginTop: 4 },
    bestFitHint: { color: MUTED, fontSize: 11, marginTop: 4 },
    bestFitBtn: { backgroundColor: ACCENT, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
    bestFitBtnText: { color: "#fff", fontWeight: "900" },
    macroDetailCard: { flex: 1, minWidth: 100, backgroundColor: HEADER, borderWidth: 1, borderColor: STROKE, borderRadius: 12, padding: 10 },
    macroDetailTitle: { fontSize: 11, fontWeight: "900", textTransform: "uppercase", marginBottom: 4 },
    macroDetailMain: { color: TEXT, fontSize: 13, fontWeight: "800" },
    macroDetailSub: { color: MUTED, fontSize: 11, marginTop: 3, lineHeight: 16 },
    waterText: { color: "#60a5fa", fontWeight: "800", fontSize: 15 },
    waterBtn: { backgroundColor: ACCENT, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
    waterBtnText: { color: "#fff", fontWeight: "800", fontSize: 13 },
    quickActionRow: { flexDirection: "row", gap: 8, marginTop: 12 },
    quickActionBtn: { flex: 1, backgroundColor: HEADER, borderRadius: 10, borderWidth: 1, borderColor: STROKE, alignItems: "center", paddingVertical: 10 },
    quickActionText: { color: TEXT, fontWeight: "800", fontSize: 12 },
    scanPrimaryBtn: { backgroundColor: "rgba(59,130,246,0.16)", borderColor: ACCENT },
    scanPrimaryText: { color: "#bfdbfe", fontSize: 13 },
    scanHelperText: { color: MUTED, fontSize: 12, lineHeight: 18, marginTop: 8 },
    scanHero: { flexDirection: "row", alignItems: "center", backgroundColor: "rgba(59,130,246,0.08)", borderRadius: 18, borderWidth: 1, borderColor: "rgba(59,130,246,0.2)", padding: 16, marginBottom: 14 },
    scanHeroLeft: { flex: 1 },
    scanHeroTitle: { color: TEXT, fontSize: 17, fontWeight: "900", marginBottom: 2 },
    scanHeroSub: { color: MUTED, fontSize: 12, marginBottom: 12 },
    scanHeroBtns: { flexDirection: "row", gap: 8 },
    scanHeroBtn: { flex: 1, backgroundColor: HEADER, borderRadius: 12, borderWidth: 1, borderColor: STROKE, alignItems: "center", paddingVertical: 8 },
    scanHeroBtnTxt: { fontSize: 20 },
    scanHeroBtnLabel: { color: MUTED, fontSize: 10, fontWeight: "800", marginTop: 2 },
    scanHeroIcon: { width: 60, alignItems: "center", justifyContent: "center" },
    tabRow: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
    tabBtn: { flexGrow: 1, flexBasis: "30%", alignItems: "center", backgroundColor: HEADER, borderWidth: 1, borderColor: STROKE, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 10 },
    tabBtnOn: { backgroundColor: "rgba(59,130,246,0.15)", borderColor: ACCENT },
    tabBtnText: { color: MUTED, fontSize: 12, fontWeight: "800" },
    tabBtnTextOn: { color: TEXT },
    sectionCard: { backgroundColor: CARD, marginHorizontal: 16, marginBottom: 12, borderRadius: 16, borderWidth: 1, borderColor: STROKE, padding: 14 },
    sectionTitle: { color: TEXT, fontWeight: "900", fontSize: 16, marginBottom: 8 },
    sectionTitleLoose: { color: MUTED, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5, marginHorizontal: 16, marginBottom: 10 },
    sectionBody: { color: MUTED, fontSize: 13, lineHeight: 20 },
    sectionHint: { color: AMBER, fontSize: 12, marginTop: 8, lineHeight: 18 },
    sectionHintAlt: { color: "#93c5fd", fontSize: 12, marginTop: 6, lineHeight: 18 },
    prefRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: HEADER, borderRadius: 12, borderWidth: 1, borderColor: STROKE, paddingHorizontal: 12, paddingVertical: 12, marginTop: 8 },
    prefLabel: { color: TEXT, fontWeight: "700" },
    prefValue: { color: MUTED, fontWeight: "800" },
    mealCard: { backgroundColor: CARD, marginHorizontal: 16, marginBottom: 12, borderRadius: 16, borderWidth: 1, borderColor: STROKE },
    mealHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", padding: 16, paddingBottom: 10, backgroundColor: HEADER },
    mealLabel: { color: MUTED, fontSize: 11, fontWeight: "800", textTransform: "uppercase", marginBottom: 4 },
    mealName: { color: TEXT, fontSize: 16, fontWeight: "900" },
    mealSub: { color: MUTED, fontSize: 12, marginTop: 4 },
    mealCal: { color: GREEN, fontSize: 13, fontWeight: "700" },
    ingredientRow: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: STROKE },
    ingredientName: { color: TEXT, fontSize: 14, fontWeight: "600", flex: 1 },
    ingredientQty: { color: MUTED, fontSize: 14, fontWeight: "700" },
    macroStrip: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4, flexWrap: "wrap" },
    macroStripText: { color: MUTED, fontSize: 12, fontWeight: "700" },
    macroStripDot: { color: STROKE, fontWeight: "900", marginHorizontal: 6 },
    mealMacroHint: { color: "#93c5fd", fontSize: 11, fontWeight: "700", paddingHorizontal: 16, paddingBottom: 8, lineHeight: 16 },
    actionRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
    logRow: { paddingHorizontal: 12, paddingBottom: 12, paddingTop: 4, flexDirection: "row", gap: 8 },
    swapRow: { flexDirection: "row", alignItems: "center" },
    swapBtn: { width: 32, height: 32, backgroundColor: HEADER, borderRadius: 8, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: STROKE },
    swapArrow: { color: TEXT, fontSize: 18, fontWeight: "900" },
    swapPage: { color: MUTED, fontSize: 12, fontWeight: "700", marginHorizontal: 8 },
    actionBtns: { flexDirection: "row", alignItems: "center", gap: 8 },
    altBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: "rgba(245,158,11,0.35)", backgroundColor: "rgba(245,158,11,0.10)" },
    altBtnText: { color: AMBER, fontWeight: "800", fontSize: 13 },
    recipeBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: STROKE, backgroundColor: HEADER },
    recipeBtnText: { color: MUTED, fontWeight: "700", fontSize: 13 },
    eatBtn: { backgroundColor: GREEN, paddingVertical: 14, borderRadius: 10, alignItems: "center", width: "100%", flex: 1 },
    eatBtnText: { color: "#000", fontWeight: "900", fontSize: 15 },
    undoBtn: { backgroundColor: HEADER, paddingVertical: 14, borderRadius: 10, borderWidth: 1, borderColor: STROKE, alignItems: "center", width: "100%", flex: 1 },
    undoBtnText: { color: MUTED, fontWeight: "700", fontSize: 13 },
    resetBtn: { marginTop: 10, padding: 14, backgroundColor: HEADER, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: STROKE },
    resetBtnText: { color: MUTED, fontWeight: "700", fontSize: 14 },
    logCard: { backgroundColor: CARD, marginHorizontal: 16, marginBottom: 10, borderRadius: 14, borderWidth: 1, borderColor: STROKE, padding: 14, flexDirection: "row", gap: 10, alignItems: "center" },
    logTitle: { color: TEXT, fontWeight: "900", fontSize: 14 },
    logMeta: { color: MUTED, fontSize: 12, marginTop: 4 },
    logDeleteBtn: { backgroundColor: HEADER, borderRadius: 10, borderWidth: 1, borderColor: STROKE, paddingHorizontal: 12, paddingVertical: 10 },
    logDeleteText: { color: RED, fontWeight: "800" },
    ideaCard: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: HEADER, borderRadius: 12, borderWidth: 1, borderColor: STROKE, padding: 12, marginTop: 8 },
    ideaTitle: { color: TEXT, fontWeight: "800" },
    ideaMeta: { color: MUTED, fontSize: 12, marginTop: 4, lineHeight: 18 },
    ideaBtn: { backgroundColor: ACCENT, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
    ideaBtnText: { color: "#fff", fontWeight: "800", fontSize: 12 },
    recipeCard: { backgroundColor: CARD, marginHorizontal: 16, marginBottom: 10, borderRadius: 14, borderWidth: 1, borderColor: STROKE, padding: 14 },
    recipeTitle: { color: TEXT, fontWeight: "900", fontSize: 15 },
    recipeMeta: { color: MUTED, fontSize: 12, marginTop: 6, lineHeight: 18 },
    modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.84)", justifyContent: "center", padding: 20 },
    modalCard: { backgroundColor: CARD, borderRadius: 20, borderWidth: 1, borderColor: STROKE, padding: 18, maxHeight: "90%" },
    modalTitle: { color: TEXT, fontSize: 18, fontWeight: "900", textAlign: "center" },
    modalSub: { color: MUTED, fontSize: 12, fontWeight: "700", textAlign: "center", marginTop: 4, marginBottom: 12 },
    modalSection: { color: ACCENT, fontSize: 12, fontWeight: "800", textTransform: "uppercase", marginTop: 8, marginBottom: 8 },
    modalText: { color: TEXT, fontSize: 13, lineHeight: 20, marginBottom: 6 },
    closeBtn: { marginTop: 14, backgroundColor: ACCENT, borderRadius: 12, paddingVertical: 12, alignItems: "center" },
    closeBtnText: { color: "#fff", fontWeight: "800" },
    altCard: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: STROKE, borderRadius: 14, padding: 12, marginBottom: 10, backgroundColor: HEADER },
    altCardTitle: { color: TEXT, fontWeight: "900", fontSize: 14 },
    altCardWhy: { color: MUTED, fontSize: 12, lineHeight: 17, marginTop: 4 },
    altCardMeta: { color: AMBER, fontSize: 12, fontWeight: "700", marginTop: 6 },
    logAltBtn: { backgroundColor: GREEN, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
    logAltBtnText: { color: "#022c22", fontWeight: "900" },
    scanButtonRow: { flexDirection: "row", gap: 10, marginBottom: 12, flexWrap: "wrap" },
    scanModeBtn: { flex: 1, minWidth: 120, backgroundColor: HEADER, borderWidth: 1, borderColor: STROKE, borderRadius: 10, alignItems: "center", paddingVertical: 10, paddingHorizontal: 8 },
    scanModeBtnText: { color: TEXT, fontWeight: "800" },
    scanModeHint: { color: MUTED, fontSize: 11, marginTop: 4, textAlign: "center" },
    barcodeInput: { backgroundColor: HEADER, borderWidth: 1, borderColor: STROKE, borderRadius: 12, color: TEXT, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 10 },
    lookupBtn: { backgroundColor: "rgba(59,130,246,0.14)", borderWidth: 1, borderColor: "rgba(59,130,246,0.35)", borderRadius: 10, alignItems: "center", paddingVertical: 11, marginBottom: 12 },
    lookupBtnText: { color: "#93c5fd", fontWeight: "800" },
    scanBusyRow: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "center", marginBottom: 12 },
    scanBusyText: { color: MUTED, fontWeight: "700" },
    scanResultCard: { borderWidth: 1, borderColor: STROKE, backgroundColor: HEADER, borderRadius: 14, padding: 14 },
    scanResultTitle: { color: TEXT, fontWeight: "900", fontSize: 16 },
    scanResultMeta: { color: GREEN, fontWeight: "800", marginTop: 6 },
    scanResultNote: { color: MUTED, fontSize: 12, lineHeight: 18, marginTop: 6 },
    scanResultActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 12 },
    reminderToggle: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: CARD, borderRadius: 12, borderWidth: 1, borderColor: STROKE, paddingHorizontal: 14, paddingVertical: 12, marginHorizontal: 16, marginBottom: 8 },
    reminderToggleText: { color: TEXT, fontWeight: "700", fontSize: 13 },
    reminderCard: { backgroundColor: CARD, borderRadius: 14, borderWidth: 1, borderColor: STROKE, padding: 14, marginHorizontal: 16, marginBottom: 12 },
    reminderRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: STROKE },
  }), [theme]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [plan, setPlan] = useState(null);
  const [log, setLog] = useState([]);
  const [water, setWater] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState("Dashboard");
const [selections, setSelections] = useState({});
  const [savedMeals, setSavedMeals] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [pantry, setPantry] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [recipeModal, setRecipeModal] = useState(false);
  const [activeRecipe, setActiveRecipe] = useState(null);
  const [altModal, setAltModal] = useState(false);
  const [activeAlt, setActiveAlt] = useState(null);
  const [scanModal, setScanModal] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const [liveScannerOpen, setLiveScannerOpen] = useState(false);
  const [recipeBuilderOpen, setRecipeBuilderOpen] = useState(false);
  const [recipeMethod, setRecipeMethod] = useState("");
  const [recipeMealName, setRecipeMealName] = useState("");
  const [mealScanSheet, setMealScanSheet] = useState(false);
  const [mealScanResult, setMealScanResult] = useState(null);
  const [mealScanImageUri, setMealScanImageUri] = useState(null);

  const [recentLog, setRecentLog] = useState([]);
  const [quickAddText, setQuickAddText] = useState("");
  const [quickAddBusy, setQuickAddBusy] = useState(false);
  const [quickAddResult, setQuickAddResult] = useState(null);
  const [mealReminderIds, setMealReminderIds] = useState({});
  const [mealRemindersOpen, setMealRemindersOpen] = useState(false);
  const [nutritionStreak, setNutritionStreak] = useState(0);
  const [weeklyKcal, setWeeklyKcal] = useState([]);
  const [logsByDate, setLogsByDate] = useState({});
  const [weightLog, setWeightLog] = useState([]);
  const [weighInReminder, setWeighInReminderState] = useState({ enabled: false });

  const loadData = useCallback(async () => {
    setRefreshing(true);
    setLoadError(false);
    try {
      const today = todayKey();
      const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
      const last7Keys = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(); d.setDate(d.getDate() - i);
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      }).reverse();
      // Weekly calorie coach runs first so the plan shown already has this week's target
      await runWeeklyCalorieCoach().catch((e) => console.log("calorie coach failed", e?.message || e));
      const [weights, weighIn] = await Promise.all([
        loadWeightLog().catch(() => []),
        getWeighInReminder().catch(() => ({ enabled: false })),
      ]);
      setWeightLog(Array.isArray(weights) ? weights : []);
      setWeighInReminderState(weighIn);
      const [p, dayLog, w, pantryItems, saved, savedRecipes, favoriteFoods, prevLog, mealRemIds, streak, ...weekLogs] = await Promise.all([
        loadNutritionPlan(),
        loadNutritionLog(today),
        getWaterForDate(today),
        loadPantry(),
        loadSavedMeals(),
        loadRecipes(),
        loadFavoriteFoods(),
        loadNutritionLog(yesterday),
        loadMealReminderIds(),
        computeNutritionStreak(),
        ...last7Keys.map(k => loadNutritionLog(k)),
      ]);
      setPlan(p);
      setLog(dayLog);
      setRecentLog(Array.isArray(prevLog) ? prevLog : []);
      setMealReminderIds(mealRemIds || {});
      setNutritionStreak(streak || 0);
      setWeeklyKcal(last7Keys.map((dk, i) => ({
        date: dk,
        dow: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(dk + 'T12:00:00').getDay()],
        kcal: (Array.isArray(weekLogs[i]) ? weekLogs[i] : []).reduce((s, item) => s + n(item?.calories || item?.kcal || 0), 0),
        isToday: dk === today,
      })));
      const byDate = {};
      last7Keys.forEach((dk, i) => { byDate[dk] = Array.isArray(weekLogs[i]) ? weekLogs[i] : []; });
      // Days 8–21 too, so the review can work out real maintenance (same data the calorie coach uses)
      const olderKeys = Array.from({ length: 14 }, (_, i) => {
        const d = new Date(); d.setDate(d.getDate() - 7 - i);
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      });
      const olderLogs = await Promise.all(olderKeys.map((k) => loadNutritionLog(k).catch(() => [])));
      olderKeys.forEach((dk, i) => { if (Array.isArray(olderLogs[i]) && olderLogs[i].length) byDate[dk] = olderLogs[i]; });
      setLogsByDate(byDate);
      setWater(w);
      setPantry(pantryItems);
      setSavedMeals(saved);
      setRecipes(savedRecipes.length ? savedRecipes : p?.recipes || []);
      setFavorites(favoriteFoods);
    } catch (e) {
      console.log("NutritionLog load error:", e);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (isFocused) loadData();
  }, [isFocused, loadData]);

  const persistLog = async (nextLog) => {
    const res = await saveNutritionLog(todayKey(), nextLog);
    if (!res?.ok) {
      Alert.alert("Save failed", res?.error || "Unknown error");
      return false;
    }
    setLog(nextLog);
    return true;
  };

  const handleEat = async (meal, optionIndex) => {
    const option = getSelectedOption(meal, optionIndex);
    if (!option) return;
    const entry = {
      mealId: meal.id,
      optionId: option.id,
      label: meal.label,
      name: option.name,
      calories: option.calories,
      macros: option.macros,
      items: option.items,
      recipe: option.recipe,
      loggedAt: new Date().toISOString(),
      instanceId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    };
    await persistLog([...log, entry]);
  };

  /** One-tap log of the next pending meal slot from the coach card / meal timing. */
  const handleLogNextMeal = async () => {
    const meal = mealTiming?.nextMeal;
    if (!meal) {
      Alert.alert("All meals logged", "Every planned meal slot is already logged today.");
      return;
    }
    const optIdx =
      selections[meal.id] ??
      clamp(n(meal?.selectedOptionIndex, 0), 0, Math.max(0, (meal.options?.length || 1) - 1));
    const option = getSelectedOption(meal, optIdx);
    if (!option) {
      Alert.alert("No option", "This meal slot has no food option to log.");
      return;
    }
    await handleEat(meal, optIdx);
    Alert.alert("Logged", `${meal.label}: ${option.name} · ${option.calories || 0} kcal`);
  };

  const handleUndo = async (instanceId) => {
    const next = log.filter((item) => item.instanceId !== instanceId);
    await persistLog(next);
  };

  const handleWater = async (ml = 250) => {
    const res = await addWaterForDate(todayKey(), ml);
    if (!res?.ok) return Alert.alert("Water failed", res?.error || "Unknown error");
    setWater(res.water);
  };

  const openUnifiedScan = () => {
    setScanResult(null);
    setBarcodeInput("");
    setScanModal(true);
  };

  const openLiveFoodScanner = () => {
    setScanModal(false);
    setLiveScannerOpen(true);
  };

  const handleResetPlan = () => {
    Alert.alert("Reset nutrition plan?", "This will clear your current plan.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Reset",
        style: "destructive",
        onPress: async () => {
          const res = await clearNutritionPlan();
          if (!res?.ok) return Alert.alert("Reset failed", "Could not clear the nutrition plan.");
          setPlan(null);
        },
      },
    ]);
  };

  const swapOption = (mealId, dir) => {
    setSelections((prev) => {
      const meal = plan?.meals?.find((m) => String(m.id) === String(mealId));
      const count = meal?.options?.length || 1;
      const current = prev[mealId] ?? clamp(n(meal?.selectedOptionIndex, 0), 0, Math.max(0, count - 1));
      let next = current + dir;
      if (next < 0) next = count - 1;
      if (next >= count) next = 0;
      return { ...prev, [mealId]: next };
    });
  };

  const saveCurrentMealAsFavorite = async (meal, optionIndex) => {
    const option = getSelectedOption(meal, optionIndex);
    if (!option) return;
    const mealObj = buildMealFromFoods(option.name, option.items || []);
    const res = await addSavedMeal({ ...mealObj, name: option.name, label: option.name });
    if (res?.ok) {
      Alert.alert("Saved", `${option.name} added to saved meals.`);
      await loadData();
    }
  };

  const openAlternatives = (title, subject) => {
    setActiveAlt({ title, source: subject, options: getFoodAlternatives(subject, plan?.preferences || {}) });
    setAltModal(true);
  };

  const quickLogAlternative = async (item) => {
    const res = await addFoodToLog(todayKey(), item, 1);
    if (!res?.ok) return Alert.alert("Could not log alternative", "Please try again.");
    setAltModal(false);
    await loadData();
  };

  const lookupBarcode = async () => {
    const hit = await lookupFoodByBarcode(barcodeInput);
    if (!hit) return Alert.alert("Not found", "That barcode is not in the local quick database yet.");
    setScanResult(hit);
  };

  const openImageScan = async (useCamera = false) => {
    try {
      setScanBusy(true);
      const permission = useCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permission?.status !== "granted") {
        Alert.alert("Permission needed", useCamera ? "Camera access is required." : "Photo library access is required.");
        return;
      }
      const picker = useCamera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
      const result = await picker({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.8, base64: true });
      if (result?.canceled) return;
      const asset = result?.assets?.[0];
      if (!asset?.base64) return Alert.alert("Scan failed", "No image data was returned.");
      // Use full meal analysis for photo logging
      const mealResult = await scanMealFromImage({ base64: asset.base64, mimeType: asset.mimeType || "image/jpeg" });
      setMealScanResult(mealResult);
      setMealScanImageUri(asset.uri || null);
      setMealScanSheet(true);
    } catch (e) {
      Alert.alert("Scan failed", e?.message || "Could not analyse the food image.");
    } finally {
      setScanBusy(false);
    }
  };

  const quickLogScanned = async () => {
    if (!scanResult) return;
    const servingQty = n(scanResult?.amount, 0);
    const qty = servingQty > 0 ? servingQty : 1;
    const res = await addFoodToLog(todayKey(), scanResult, qty);
    if (!res?.ok) return Alert.alert("Could not log scan", "Please try again.");
    setScanResult(null);
    setBarcodeInput("");
    setScanModal(false);
    await loadData();
  };

  const handleMealScanLog = async (items) => {
    setMealScanSheet(false);
    setMealScanResult(null);
    setMealScanImageUri(null);
    const today = todayKey();
    for (const item of items) {
      await addFoodToLog(today, item, 1);
    }
    await loadData();
  };

  const handleQuickAdd = async () => {
    const desc = quickAddText.trim();
    if (!desc) return;
    setQuickAddBusy(true);
    try {
      const result = await estimateMacrosFromText(desc);
      if (!result?.items?.length) {
        Alert.alert("Couldn't estimate", "Try describing the food more specifically, e.g. '150g chicken breast'.");
        return;
      }
      setQuickAddResult(result);
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not estimate macros.");
    } finally {
      setQuickAddBusy(false);
    }
  };

  const confirmQuickAdd = async () => {
    if (!quickAddResult?.items?.length) return;
    const today = todayKey();
    for (const item of quickAddResult.items) {
      await addFoodToLog(today, item, 1);
    }
    setQuickAddText("");
    setQuickAddResult(null);
    await loadData();
  };

  const handleRemovePantry = async (itemId) => {
    await removePantryItem(itemId);
    await loadData();
  };

  const addScannedToPantry = async () => {
    if (!scanResult) return;
    const res = await addPantryItem(scanResult, 1);
    if (!res?.ok) return Alert.alert("Could not add to pantry", "Please try again.");
    setScanResult(null);
    setScanModal(false);
    await loadData();
  };

  const pantryIdeas = useMemo(() => suggestMealsFromPantry(pantry, plan?.preferences || {}), [pantry, plan]);

  const calorieReview = useMemo(
    () => computeAdaptiveCalorieReview(logsByDate, plan || {}, { weightLog }),
    [logsByDate, plan, weightLog]
  );
  const calorieNote = useMemo(() => currentCalorieNote(plan), [plan]);
  const recentWeighIns = useMemo(() => countRecentWeighIns(weightLog, 14), [weightLog]);

  const handleUndoCalorieChange = async () => {
    const res = await undoWeeklyCalorieCoach();
    if (res?.ok) setPlan(res.plan);
  };
  const handleCalorieNoteSeen = async () => {
    if (!calorieNote) return;
    const res = await markCalorieNoteSeen(calorieNote.at);
    if (res?.ok) setPlan(res.plan);
  };
  const handleToggleWeighInReminder = async () => {
    const res = await setWeighInReminder(!weighInReminder.enabled);
    if (res?.ok) setWeighInReminderState(res.state);
    else if (res?.reason === "permission") Alert.alert("Permission needed", "Enable notifications in device settings.");
    else Alert.alert("Couldn't set reminder", "Please try again.");
  };

  const calories = plan?.targets?.calories || 2000;
  const targetP = plan?.targets?.macros?.proteinG || 150;
  const targetC = plan?.targets?.macros?.carbsG || 200;
  const targetF = plan?.targets?.macros?.fatsG || 60;
  const waterTarget = plan?.waterTargetMl || 3000;

  const totals = useMemo(
    () =>
      log.reduce(
        (acc, item) => {
          acc.cal += n(item?.calories);
          acc.p += n(item?.macros?.proteinG);
          acc.c += n(item?.macros?.carbsG);
          acc.f += n(item?.macros?.fatsG);
          return acc;
        },
        { cal: 0, p: 0, c: 0, f: 0 }
      ),
    [log]
  );

  const calPct = calories > 0 ? Math.min(100, Math.round((totals.cal / calories) * 100)) : 0;
  // Used by the summary card (these were referenced but never defined)
  const dailyTotals = {
    calories: Math.round(totals.cal),
    proteinG: Math.round(totals.p),
    carbsG: Math.round(totals.c),
    fatsG: Math.round(totals.f),
  };
  const loggedPastDays = (weeklyKcal || []).filter((d) => !d.isToday && n(d.kcal) > 0);
  const weekSummary = loggedPastDays.length
    ? {
        avgCalories: Math.round(loggedPastDays.reduce((s, d) => s + n(d.kcal), 0) / loggedPastDays.length),
        daysLogged: loggedPastDays.length,
      }
    : null;
  const planForLog = plan;
  const maintenanceKcal = n(plan?.explanation?.tdee, 0);
  const waterPct = Math.min(100, Math.round((water / waterTarget) * 100));
  const remainingCaloriesText = formatRemaining(calories - totals.cal, " kcal");
  const proteinPerKg = n(plan?.profile?.weightKg, 0) > 0 ? (targetP / n(plan?.profile?.weightKg, 1)).toFixed(1) : null;
  const macroBreakdown = [
    {
      key: "Protein",
      color: "#3b82f6",
      eatenG: Math.round(totals.p),
      targetG: targetP,
      remaining: formatRemaining(targetP - totals.p),
      pctReached: pct(totals.p, targetP),
      targetSplit: pct(targetP * 4, calories),
      intakeSplit: pct(macroCalories("protein", totals.p), totals.cal),
    },
    {
      key: "Carbs",
      color: "#f97316",
      eatenG: Math.round(totals.c),
      targetG: targetC,
      remaining: formatRemaining(targetC - totals.c),
      pctReached: pct(totals.c, targetC),
      targetSplit: pct(targetC * 4, calories),
      intakeSplit: pct(macroCalories("carbs", totals.c), totals.cal),
    },
    {
      key: "Fats",
      color: "#a855f7",
      eatenG: Math.round(totals.f),
      targetG: targetF,
      remaining: formatRemaining(targetF - totals.f),
      pctReached: pct(totals.f, targetF),
      targetSplit: pct(targetF * 9, calories),
      intakeSplit: pct(macroCalories("fats", totals.f), totals.cal),
    },
  ];
  const nutritionMove = buildNutritionMove({
    remainingCalories: calories - totals.cal,
    remainingProtein: targetP - totals.p,
    remainingCarbs: targetC - totals.c,
    remainingFats: targetF - totals.f,
    totals,
    targets: { proteinG: targetP, carbsG: targetC, fatsG: targetF, calories },
  });
  const mealTiming = buildMealTimingGuide({
    plan,
    log,
    remainingProtein: targetP - totals.p,
    remainingCarbs: targetC - totals.c,
  });
  const hour = new Date().getHours();
  const timeOfDayHint =
    hour < 11 ? "Morning — prioritise protein at breakfast."
    : hour < 15 ? "Midday — lock a solid lunch before grazing."
    : hour < 19 ? "Afternoon — protein snack if dinner is late."
    : "Evening — close remaining protein without blowing calories.";
  const appSummary = `Calories ${Math.round(totals.cal)}/${calories} (${remainingCaloriesText}). Protein ${Math.round(totals.p)}/${targetP}g. Carbs ${Math.round(totals.c)}/${targetC}g. Fats ${Math.round(totals.f)}/${targetF}g. Water ${(water / 1000).toFixed(2)}/${(waterTarget / 1000).toFixed(1)}L. Next best move: ${nutritionMove.title}. ${nutritionMove.body}${mealTiming ? ` Next meal slot: ${mealTiming.headline}. ${mealTiming.body}` : ""} ${timeOfDayHint}`;

  const updatePlanPreference = async (key, value) => {
    if (!plan) return;
    const next = {
      ...plan,
      preferences: {
        ...(plan.preferences || {}),
        [key]: value,
      },
    };
    const res = await saveNutritionPlan(next);
    if (res?.ok) setPlan(res.plan);
  };

  const handleToggleMealReminder = async (meal) => {
    const key = String(meal?.id || `${meal?.label || ""}_${meal?.time || ""}`);
    if (!key) return;
    const existing = mealReminderIds[key];
    if (existing) {
      await cancelNotif(existing);
      const next = { ...mealReminderIds };
      delete next[key];
      await saveMealReminderIds(next);
      setMealReminderIds(next);
      return;
    }
    const granted = await requestNotificationPermissions();
    if (!granted) {
      Alert.alert("Permission needed", "Enable notifications in device settings.");
      return;
    }
    const time = parseMealTime(meal?.time);
    if (!time) {
      Alert.alert("No time set", `${meal.label} has no scheduled time. Set a time in your nutrition plan to enable reminders.`);
      return;
    }
    const notifId = await scheduleDaily({
      title: `🍽 Time for ${meal.label}`,
      body: meal.options?.[0]?.name ? `Suggestion: ${meal.options[0].name}` : "Check your nutrition plan.",
      hour: time.hour,
      minute: time.minute,
    });
    const next = { ...mealReminderIds, [key]: notifId };
    await saveMealReminderIds(next);
    setMealReminderIds(next);
  };

  const createRecipeFromPantryIdea = async (meal) => {
    const title = meal?.name || recipeMealName || "Pantry Recipe";
    const ingredients = (meal?.items || []).map((item) => `${item.name} ${formatAmount(item)}`);
    const method = recipeMethod
      ? recipeMethod.split(/\n+/).filter(Boolean)
      : ["Prep your ingredients.", "Cook protein and carb base.", "Combine and season to taste."];
    const res = await addRecipe({ title, ingredients, method, calories: meal?.calories || 0, macros: meal?.macros || {}, tags: ["pantry", "generated"] });
    if (res?.ok) {
      setRecipeBuilderOpen(false);
      setRecipeMethod("");
      setRecipeMealName("");
      await loadData();
      Alert.alert("Recipe saved", `${title} added to recipes.`);
    }
  };

  if (loading) {
    return (
      <View style={styles.emptyScreen}>
        <ActivityIndicator color={ACCENT} />
        <Text style={styles.emptyHint}>Loading nutrition…</Text>
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.emptyScreen}>
        <Text style={{ color: RED, fontWeight: '700', textAlign: 'center', paddingHorizontal: 32 }}>
          Could not load nutrition data.{'\n'}Pull down to retry.
        </Text>
        <TouchableOpacity onPress={loadData} style={{ marginTop: 16, paddingHorizontal: 24, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: RED + '44' }}>
          <Text style={{ color: RED, fontWeight: '800' }}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!plan) {
    return (
      <View style={styles.emptyScreen}>
        <Text style={styles.emptyIcon}>🥗</Text>
        <Text style={styles.emptyTitle}>No nutrition plan yet</Text>
        <Text style={styles.emptyHint}>Build one first, then this becomes your daily nutrition hub.</Text>
        <TouchableOpacity style={styles.buildBtn} onPress={onAdd}>
          <Text style={styles.buildBtnText}>Build My Plan</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ paddingBottom: 80 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadData} tintColor={ACCENT} />}
      >
        <View style={styles.summaryCard}>
          <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.summaryCalories}>{dailyTotals ? Math.round(dailyTotals.calories) : Math.round(totals.cal)}</Text>
              <Text style={styles.summaryLabel}>of {calories} kcal target today</Text>
              {dailyTotals && plan?.targets?.calories && (
                <Text style={styles.deficitLine}>
                  {dailyTotals.calories > plan.targets.calories 
                    ? `+${dailyTotals.calories - plan.targets.calories} kcal surplus` 
                    : `-${plan.targets.calories - dailyTotals.calories} kcal deficit`}
                </Text>
              )}
            </View>
            <View style={styles.macroRingRow}>
              {macroBreakdown.map((m) => (
                <MacroRing key={m.key} size={64} thickness={6} progress={m.pctReached / 100}
                  color={m.color} logged={m.eatenG} target={m.targetG} label={m.key} />
              ))}
            </View>
          </View>
          <View style={styles.progressBg}><View style={[styles.progressFill, { width: `${Math.min(calPct, 100)}%`, backgroundColor: calPct >= 100 ? GREEN : ACCENT }]} /></View>
          <Text style={styles.progressPct}>{calPct}% of daily goal • {remainingCaloriesText}</Text>
          {weekSummary && maintenanceKcal > 0 && (
            <Text style={styles.lossEst}>
              {weekSummary.avgCalories < maintenanceKcal
                ? `At this week's average (${weekSummary.avgCalories} kcal/day over ${weekSummary.daysLogged} logged day${weekSummary.daysLogged === 1 ? "" : "s"}) you'd lose about ${Math.round(((maintenanceKcal - weekSummary.avgCalories) * 7 / 7700) * 10) / 10} kg a week.`
                : `This week's average (${weekSummary.avgCalories} kcal/day) is at or above your estimated maintenance of ${maintenanceKcal} kcal.`}
            </Text>
          )}
          {totals.cal > 0 && (() => {
            const pCal = Math.round(totals.p * 4);
            const cCal = Math.round(totals.c * 4);
            const fCal = Math.round(totals.f * 9);
            const total = pCal + cCal + fCal || 1;
            const pPct = Math.round(pCal / total * 100);
            const cPct = Math.round(cCal / total * 100);
            const fPct = 100 - pPct - cPct;
            return (
              <View style={{ marginTop: 10 }}>
                <View style={{ flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', gap: 1 }}>
                  <View style={{ flex: pPct, backgroundColor: '#3b82f6' }} />
                  <View style={{ flex: cPct, backgroundColor: '#f97316' }} />
                  <View style={{ flex: Math.max(0, fPct), backgroundColor: '#a855f7' }} />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                  <Text style={{ color: '#3b82f6', fontSize: 10, fontWeight: '800' }}>P {pPct}%</Text>
                  <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700' }}>macro split</Text>
                  <Text style={{ color: '#f97316', fontSize: 10, fontWeight: '800' }}>C {cPct}%</Text>
                  <Text style={{ color: '#a855f7', fontSize: 10, fontWeight: '800' }}>F {Math.max(0, fPct)}%</Text>
                </View>
              </View>
            );
          })()}
          <View style={styles.waterCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.waterText}>💧 {(water / 1000).toFixed(1)}L / {(waterTarget / 1000).toFixed(1)}L</Text>
              <View style={[styles.progressBg, { marginTop: 10, marginBottom: 0 }]}><View style={[styles.progressFill, { width: `${waterPct}%`, backgroundColor: waterPct >= 100 ? GREEN : "#60a5fa" }]} /></View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {[250, 500, 750].map(ml => (
              <TouchableOpacity key={ml} style={[styles.waterBtn, { flex: 1, alignItems: 'center' }]} onPress={() => handleWater(ml)}>
                <Text style={styles.waterBtnText}>+{ml}ml</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Ease of use: show gathered info and calorie tracking explanation */}
        {plan && dailyTotals && (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>How calories & loss are tracked</Text>
            <Text style={styles.sectionBody}>
              Gathered from your profile: BMR (basal calories), TDEE (maintenance with activity), goal-based target.
              {"\n"}Logged: every food/water item contributes calories/macros via normalized data.
              {"\n"}Deficit = target - logged. Weekly loss est. = total deficit / 7700 kcal per kg fat.
              {"\n"}Today: {dailyTotals.calories} kcal logged → {dailyTotals.calories > (plan.targets?.calories || 0) ? 'surplus' : 'deficit'} of {Math.abs(dailyTotals.calories - (plan.targets?.calories || 0))} kcal.
            </Text>
          </View>
        )}

        <View style={styles.tabRow}>
          {TABS.map((tab) => (
            <TouchableOpacity key={tab} style={[styles.tabBtn, activeTab === tab && styles.tabBtnOn]} onPress={() => setActiveTab(tab)}>
              <Text style={[styles.tabBtnText, activeTab === tab && styles.tabBtnTextOn]} numberOfLines={1}>{tab}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {activeTab === "Dashboard" && (
          <>
            {/* ── Calorie hero ── */}
            <View style={[styles.sectionCard, { padding: 20 }]}>
              <Text style={{ color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 8 }}>Today's calories</Text>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginBottom: 10 }}>
                <Text style={{ color: TEXT, fontSize: 52, fontWeight: '900', lineHeight: 56 }}>
                  {Math.round(totals.cal).toLocaleString()}
                </Text>
                <Text style={{ color: MUTED, fontSize: 17, fontWeight: '700', marginBottom: 9, marginLeft: 8 }}>
                  / {calories.toLocaleString()}
                </Text>
              </View>
              <View style={{ height: 7, backgroundColor: HEADER, borderRadius: 4, overflow: 'hidden', marginBottom: 10 }}>
                <View style={{ width: `${Math.min(100, calPct)}%`, height: '100%', backgroundColor: calPct > 105 ? RED : calPct >= 90 ? GREEN : ACCENT, borderRadius: 4 }} />
              </View>
              <Text style={{ color: calPct > 100 ? RED : MUTED, fontSize: 13, fontWeight: '700' }}>{remainingCaloriesText}</Text>

              {/* Visual weekly calorie loss bars - easy to scan deficit trend */}
              {weeklyKcal && weeklyKcal.length > 0 && planForLog?.targets?.calories && (
                <View style={{ marginTop: 12 }}>
                  <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700', marginBottom: 4 }}>This week deficit bars (taller = more calorie loss potential)</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 50, gap: 3 }}>
                    {weeklyKcal.map((day, idx) => {
                      const dayTarget = planForLog.targets.calories || 2000;
                      const deficit = Math.max(0, dayTarget - (day.kcal || 0));
                      const barH = Math.min(48, Math.max(3, Math.round((deficit / 600) * 48)));
                      return (
                        <View key={idx} style={{ flex: 1, alignItems: 'center' }}>
                          <View style={{ width: 14, height: barH, backgroundColor: deficit > 400 ? GREEN : AMBER, borderRadius: 2 }} />
                          <Text style={{ color: MUTED, fontSize: 8, marginTop: 2 }}>{day.dow[0]}</Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>

            {/* ── Macro rings ── */}
            <View style={[styles.sectionCard, { padding: 20 }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-start' }}>
                {macroBreakdown.map((macro) => (
                  <View key={macro.key} style={{ alignItems: 'center', gap: 8 }}>
                    <MacroRing size={88} thickness={9} progress={macro.pctReached / 100}
                      color={macro.color} logged={macro.eatenG} target={macro.targetG} label={macro.key} />
                    <Text style={{ color: macro.pctReached >= 100 ? macro.color : MUTED, fontSize: 11, fontWeight: '700' }}>
                      {macro.remaining}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            {/* ── Today's log ── */}
            {log.length > 0 && (
              <View style={styles.sectionCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
                  <Text style={[styles.sectionTitle, { flex: 1, marginBottom: 0 }]}>Logged today</Text>
                  <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>{log.length} item{log.length !== 1 ? 's' : ''}</Text>
                </View>
                {log.map(entry => (
                  <View key={entry.instanceId} style={[styles.logCard, { marginHorizontal: 0, marginBottom: 6 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.logTitle}>{entry.name || entry.label}</Text>
                      <Text style={styles.logMeta}>{Math.round(entry.calories || 0)} kcal · P {Math.round(entry?.macros?.proteinG || 0)} · C {Math.round(entry?.macros?.carbsG || 0)} · F {Math.round(entry?.macros?.fatsG || 0)}</Text>
                    </View>
                    <TouchableOpacity style={styles.logDeleteBtn} onPress={() => handleUndo(entry.instanceId)}>
                      <Text style={styles.logDeleteText}>Undo</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {/* ── Next best move + one-tap log ── */}
            <CoachBriefCard
              kicker="Kirox coach · nutrition"
              title={nutritionMove.title}
              body={`${nutritionMove.body}\n${timeOfDayHint}`}
              color={ACCENT}
              stats={[
                { label: "P left", value: formatRemaining(targetP - totals.p), color: "#3b82f6" },
                { label: "C left", value: formatRemaining(targetC - totals.c), color: "#f97316" },
                { label: "F left", value: formatRemaining(targetF - totals.f), color: "#a855f7" },
                { label: "Kcal", value: remainingCaloriesText.replace(" left", "").replace(" over", "↑"), color: ACCENT },
              ]}
              actions={[
                mealTiming?.nextMeal
                  ? {
                      label: `Log ${mealTiming.nextMeal.label || "next meal"}`,
                      primary: true,
                      onPress: handleLogNextMeal,
                    }
                  : {
                      label: "All meals logged",
                      primary: true,
                      disabled: true,
                      onPress: () => {},
                    },
                {
                  label: "Open plan",
                  onPress: () => setActiveTab("Plan"),
                },
                {
                  label: "Scan food",
                  onPress: openUnifiedScan,
                },
              ]}
            />
            <View style={[styles.sectionCard, { marginTop: -4 }]}>
              <Text style={[styles.sectionTitle, { marginBottom: 8 }]}>Quick ideas</Text>
              <View style={styles.nextMoveIdeasRow}>
                {nutritionMove.ideas.map((idea) => (
                  <View key={idea} style={styles.nextMoveIdeaChip}>
                    <Text style={styles.nextMoveIdeaText}>{idea}</Text>
                  </View>
                ))}
              </View>
            </View>

            {/* ── Meal timing from plan ── */}
            {mealTiming && (
              <View style={[styles.sectionCard, { borderColor: GREEN + "33", backgroundColor: GREEN + "08" }]}>
                <Text style={[styles.nextMoveKicker, { color: GREEN }]}>Meal timing</Text>
                <Text style={styles.nextMoveTitle}>{mealTiming.headline}</Text>
                <Text style={styles.nextMoveBody}>{mealTiming.body}</Text>
                {Array.isArray(mealTiming.states) && mealTiming.states.length > 0 && (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
                    {mealTiming.states.map((slot) => (
                      <TouchableOpacity
                        key={slot.id || slot.label}
                        disabled={!!slot.logged || !mealTiming.nextMeal || String(slot.id) !== String(mealTiming.nextMealId)}
                        onPress={handleLogNextMeal}
                        style={{
                          backgroundColor: slot.logged ? GREEN + "22" : HEADER,
                          borderColor: slot.logged ? GREEN + "55" : STROKE,
                          borderWidth: 1,
                          borderRadius: 10,
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          opacity: !slot.logged && String(slot.id) === String(mealTiming.nextMealId) ? 1 : slot.logged ? 1 : 0.7,
                        }}
                      >
                        <Text style={{ color: slot.logged ? GREEN : TEXT, fontSize: 12, fontWeight: "800" }}>
                          {slot.logged ? "✓ " : String(slot.id) === String(mealTiming.nextMealId) ? "➜ " : "○ "}
                          {slot.label}
                        </Text>
                        {!!slot.time && (
                          <Text style={{ color: MUTED, fontSize: 10, fontWeight: "700", marginTop: 2 }}>{slot.time}</Text>
                        )}
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {!!mealTiming.nextMeal && (
                  <TouchableOpacity
                    style={{
                      marginTop: 12,
                      backgroundColor: GREEN,
                      borderRadius: 12,
                      paddingVertical: 12,
                      alignItems: "center",
                    }}
                    onPress={handleLogNextMeal}
                    activeOpacity={0.85}
                  >
                    <Text style={{ color: "#000", fontWeight: "900", fontSize: 14 }}>
                      Log {mealTiming.nextMeal.label} now
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* ── Streak ── */}
            {nutritionStreak > 0 && (
              <View style={[styles.sectionCard, { flexDirection: 'row', alignItems: 'center', gap: 14 }]}>
                <Text style={{ fontSize: 32 }}>🔥</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sectionTitle, { marginBottom: 2 }]}>{nutritionStreak} day logging streak</Text>
                  <Text style={styles.sectionBody}>Keep logging daily to extend your streak.</Text>
                </View>
              </View>
            )}

            {/* ── 7-day chart ── */}
            {weeklyKcal.some(d => d.kcal > 0) && (() => {
              const maxK = Math.max(...weeklyKcal.map(d => d.kcal), calories || 1);
              return (
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionTitle}>7-Day Calories</Text>
                  <Text style={[styles.sectionBody, { marginBottom: 10 }]}>Daily intake vs {calories} kcal target</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 60 }}>
                    {weeklyKcal.map((day) => {
                      const barH = day.kcal > 0 ? Math.max(4, Math.round((day.kcal / maxK) * 52)) : 3;
                      const overTarget = calories > 0 && day.kcal > calories;
                      const color = overTarget ? '#f97316' : day.isToday ? ACCENT : ACCENT + '77';
                      return (
                        <View key={day.date} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: 60 }}>
                          {day.kcal > 0 && <Text style={{ color: MUTED, fontSize: 7, fontWeight: '700', marginBottom: 2 }}>{day.kcal >= 1000 ? `${(day.kcal/1000).toFixed(1)}k` : day.kcal}</Text>}
                          <View style={{ width: '100%', height: barH, backgroundColor: color, borderRadius: 3 }} />
                        </View>
                      );
                    })}
                  </View>
                  {calories > 0 && <View style={{ height: 1, backgroundColor: GREEN + '55', marginTop: 2 }} />}
                  <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                    {weeklyKcal.map(day => (
                      <Text key={day.date} style={{ flex: 1, color: day.isToday ? TEXT : MUTED, fontSize: 9, fontWeight: '700', textAlign: 'center' }}>{day.dow}</Text>
                    ))}
                  </View>
                </View>
              );
            })()}

            {/* ── Automatic calorie change this week ── */}
            {calorieNote && (
              <View style={[styles.sectionCard, { borderColor: '#A78BFA55', backgroundColor: 'rgba(167,139,250,0.07)' }]}>
                <Text style={{ color: '#A78BFA', fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Coach updated your calories</Text>
                <Text style={[styles.sectionBody, { marginBottom: 10 }]}>{calorieNote.summary}</Text>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity style={[styles.resetBtn, { flex: 1, marginTop: 0 }]} onPress={handleCalorieNoteSeen}><Text style={styles.resetBtnText}>Got it</Text></TouchableOpacity>
                  {calorieNote.canUndo && (
                    <TouchableOpacity style={[styles.resetBtn, { flex: 1, marginTop: 0 }]} onPress={handleUndoCalorieChange}><Text style={styles.resetBtnText}>Undo</Text></TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {/* ── Morning weigh-ins feed the calorie coach ── */}
            {plan && (!weighInReminder.enabled || recentWeighIns < 4) && (
              <View style={[styles.sectionCard, { borderColor: '#60A5FA33', backgroundColor: 'rgba(96,165,250,0.05)' }]}>
                <Text style={{ color: '#60A5FA', fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>Weigh-ins</Text>
                <Text style={[styles.sectionBody, { marginBottom: 8 }]}>
                  {recentWeighIns} weigh-in{recentWeighIns === 1 ? "" : "s"} in the last 2 weeks. With 3–4 a week, Kirox can work out your real maintenance and adjust your calories for you.
                </Text>
                <TouchableOpacity style={[styles.resetBtn, { marginTop: 0 }]} onPress={handleToggleWeighInReminder}>
                  <Text style={styles.resetBtnText}>{weighInReminder.enabled ? "🔔 7:00am reminder on — tap to turn off" : "🔔 Remind me every morning at 7:00"}</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* ── Adaptive calorie review ── */}
            {calorieReview && calorieReview.status !== "no_plan" && calorieReview.status !== "insufficient_data" && (
              <View style={[styles.sectionCard, { borderColor: calorieReview.status === "on_track" ? '#22C55E44' : calorieReview.urgency === "high" ? '#EF444444' : '#F59E0B44', backgroundColor: calorieReview.status === "on_track" ? 'rgba(34,197,94,0.06)' : calorieReview.urgency === "high" ? 'rgba(239,68,68,0.06)' : 'rgba(245,158,11,0.06)' }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Text style={{ color: calorieReview.status === "on_track" ? '#22C55E' : calorieReview.urgency === "high" ? '#EF4444' : '#F59E0B', fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    7-Day Calorie Review
                  </Text>
                  <View style={{ flex: 1, height: 1, backgroundColor: calorieReview.status === "on_track" ? '#22C55E33' : '#F59E0B33' }} />
                  <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>{calorieReview.loggedDays}d logged</Text>
                </View>
                <Text style={[styles.sectionBody, { marginBottom: 6 }]}>{calorieReview.suggestion}</Text>
                {calorieReview.proposedTarget && (
                  <Text style={{ color: MUTED, fontSize: 11 }}>
                    {calorieReview.method === "expenditure" ? "Next weekly check will move your target to " : "Suggested target: "}
                    <Text style={{ color: TEXT, fontWeight: '700' }}>{calorieReview.proposedTarget} kcal</Text>
                    {calorieReview.method === "expenditure" ? " automatically." : ""}
                  </Text>
                )}
              </View>
            )}
            {calorieReview?.status === "insufficient_data" && calorieReview.loggedDays > 0 && (
              <View style={[styles.sectionCard, { borderColor: '#60A5FA33', backgroundColor: 'rgba(96,165,250,0.05)' }]}>
                <Text style={{ color: '#60A5FA', fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>Calorie Coaching</Text>
                <Text style={styles.sectionBody}>{calorieReview.message}</Text>
              </View>
            )}

            {/* ── Pantry ideas ── */}
            {pantryIdeas.length > 0 && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>Pantry ideas</Text>
                {pantryIdeas.map((meal) => (
                  <View key={meal.id} style={styles.ideaCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ideaTitle}>{meal.name}</Text>
                      <Text style={styles.ideaMeta}>{meal.calories} kcal · P {Math.round(meal.macros?.proteinG || 0)} · C {Math.round(meal.macros?.carbsG || 0)} · F {Math.round(meal.macros?.fatsG || 0)}</Text>
                    </View>
                    <TouchableOpacity style={styles.ideaBtn} onPress={() => addSavedMeal(meal).then(loadData)}><Text style={styles.ideaBtnText}>Save</Text></TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {/* ── Favourites ── */}
            {favorites.length > 0 && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>Favourite foods</Text>
                {favorites.slice(0, 5).map((food, i) => (
                  <View key={food.id || i} style={[styles.ideaCard, { marginTop: i === 0 ? 0 : 8 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ideaTitle}>{food.name}</Text>
                      <Text style={styles.ideaMeta}>{Math.round(food.calories || 0)} kcal · P {Math.round(food.macros?.proteinG || 0)} · C {Math.round(food.macros?.carbsG || 0)} · F {Math.round(food.macros?.fatsG || 0)}</Text>
                    </View>
                    <TouchableOpacity style={styles.ideaBtn} onPress={async () => { await addFoodToLog(todayKey(), food, food?.per100 ? (food.amount || 100) : 1); await loadData(); }}>
                      <Text style={styles.ideaBtnText}>Log</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {activeTab === "Plan" && (
          <>
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Macro targets</Text>
              <Text style={styles.sectionBody}>{calories} kcal per day from about {plan?.meta?.maintenanceCalories || plan?.explanation?.tdee || calories} kcal maintenance.</Text>
              <Text style={styles.sectionHint}>{proteinPerKg ? `Protein ${targetP}g/day (${proteinPerKg}g/kg)` : `Protein ${targetP}g/day`} • Carbs {targetC}g/day • Fats {targetF}g/day</Text>
              <Text style={styles.sectionHintAlt}>Target split: {pct(targetP * 4, calories)}% protein • {pct(targetC * 4, calories)}% carbs • {pct(targetF * 9, calories)}% fats</Text>
              {plan?.explanation?.trainingHint ? <Text style={styles.sectionHintAlt}>{plan.explanation.trainingHint}</Text> : null}
            </View>
            {(() => {
              const tdm = plan?.trainingDayMacros;
              const rdm = plan?.restDayMacros;
              const trainC = tdm ? tdm.carbsG : Math.round(targetC * 1.2);
              const trainF = tdm ? tdm.fatsG : targetF;
              const trainKcal = tdm ? plan.trainingDayCalories : Math.round(targetP * 4 + trainC * 4 + trainF * 9);
              const restC = rdm ? rdm.carbsG : Math.round(targetC * 0.8);
              const restF = rdm ? rdm.fatsG : Math.round(targetF * 1.05);
              const restKcal = rdm ? plan.restDayCalories : Math.round(targetP * 4 + restC * 4 + restF * 9);
              return (
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionTitle}>Training vs rest day</Text>
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                    <View style={{ flex: 1, backgroundColor: 'rgba(96,165,250,0.08)', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#60A5FA33' }}>
                      <Text style={{ color: '#60A5FA', fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Training day</Text>
                      <Text style={{ color: TEXT, fontSize: 16, fontWeight: '800', marginBottom: 2 }}>{trainKcal} kcal</Text>
                      <Text style={{ color: MUTED, fontSize: 11 }}>P {targetP}g · C {trainC}g · F {trainF}g</Text>
                    </View>
                    <View style={{ flex: 1, backgroundColor: 'rgba(148,163,184,0.06)', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#94A3B833' }}>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Rest day</Text>
                      <Text style={{ color: TEXT, fontSize: 16, fontWeight: '800', marginBottom: 2 }}>{restKcal} kcal</Text>
                      <Text style={{ color: MUTED, fontSize: 11 }}>P {targetP}g · C {restC}g · F {restF}g</Text>
                    </View>
                  </View>
                  <Text style={[styles.sectionHintAlt, { marginTop: 8 }]}>Higher carbs on training days fuel performance. Lower carbs on rest days improve fat adaptation.</Text>
                </View>
              );
            })()}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Plan preferences</Text>
              {[
                ["budgetMode", "Budget friendly"],
                ["easyMeals", "Easy meals"],
                ["highProtein", "High protein"],
                ["glutenFree", "Gluten free"],
                ["dairyFree", "Dairy free"],
                ["meatFree", "Meat free"],
              ].map(([key, label]) => (
                <TouchableOpacity key={key} style={styles.prefRow} onPress={() => updatePlanPreference(key, !plan?.preferences?.[key])}>
                  <Text style={styles.prefLabel}>{label}</Text>
                  <Text style={[styles.prefValue, plan?.preferences?.[key] && { color: GREEN }]}>{plan?.preferences?.[key] ? "On" : "Off"}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={styles.resetBtn} onPress={onAdd}><Text style={styles.resetBtnText}>🔧 Rebuild / amend plan</Text></TouchableOpacity>
              <TouchableOpacity style={styles.resetBtn} onPress={handleResetPlan}><Text style={styles.resetBtnText}>🗑 Reset nutrition plan</Text></TouchableOpacity>
            </View>
            {plan?.meals?.length > 0 && (
              <>
                <TouchableOpacity
                  style={styles.reminderToggle}
                  onPress={() => setMealRemindersOpen(o => !o)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.reminderToggleText}>
                    🔔 Meal Reminders {Object.keys(mealReminderIds).length > 0 ? `(${Object.keys(mealReminderIds).length} active)` : ""}
                  </Text>
                  <Text style={{ color: MUTED, fontSize: 12 }}>{mealRemindersOpen ? "▲" : "▼"}</Text>
                </TouchableOpacity>
                {mealRemindersOpen && (
                  <View style={styles.reminderCard}>
                    <Text style={[styles.sectionBody, { marginBottom: 10 }]}>
                      Tap a meal to toggle a daily reminder at its scheduled time.
                    </Text>
                    {plan.meals.map((meal) => {
                      const key = String(meal?.id || `${meal?.label || ""}_${meal?.time || ""}`);
                      const active = !!mealReminderIds[key];
                      return (
                        <TouchableOpacity
                          key={key}
                          style={styles.reminderRow}
                          onPress={() => handleToggleMealReminder(meal)}
                          activeOpacity={0.75}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.logTitle, { fontSize: 14 }]}>{meal.label}</Text>
                            <Text style={{ color: MUTED, fontSize: 12, marginTop: 2 }}>
                              {meal.time ? `Daily at ${meal.time}` : "No time set"}
                            </Text>
                          </View>
                          <Text style={{ color: active ? AMBER : MUTED, fontSize: 18 }}>{active ? "🔔" : "🔕"}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </>
            )}
            <Text style={styles.sectionTitleLoose}>Planned meals</Text>
            {(plan.meals || []).map((meal) => {
              const optIdx = selections[meal.id] ?? clamp(n(meal.selectedOptionIndex, 0), 0, Math.max(0, (meal.options?.length || 1) - 1));
              const option = getSelectedOption(meal, optIdx);
              return (
                <View key={meal.id} style={styles.mealCard}>
                  <View style={styles.mealHeader}><View style={{ flex: 1 }}><Text style={styles.mealLabel}>{meal.label}</Text><Text style={styles.mealName}>{option?.name}</Text><Text style={styles.mealSub}>{meal.time}</Text></View><Text style={styles.mealCal}>{option?.calories || 0} kcal</Text></View>
                  {(option?.items || []).map((item, i) => <View key={i} style={styles.ingredientRow}><Text style={styles.ingredientName}>{item.name}</Text><Text style={styles.ingredientQty}>{formatAmount(item)}</Text></View>)}
                  <View style={styles.macroStrip}><Text style={styles.macroStripText}>Protein {option?.macros?.proteinG || 0}g</Text><Text style={styles.macroStripDot}>·</Text><Text style={styles.macroStripText}>Carbs {option?.macros?.carbsG || 0}g</Text><Text style={styles.macroStripDot}>·</Text><Text style={styles.macroStripText}>Fats {option?.macros?.fatsG || 0}g</Text></View>
                  <Text style={styles.mealMacroHint}>This meal covers {pct(option?.calories || 0, calories)}% of daily calories • P {pct(option?.macros?.proteinG || 0, targetP)}% • C {pct(option?.macros?.carbsG || 0, targetC)}% • F {pct(option?.macros?.fatsG || 0, targetF)}%</Text>
                  <View style={styles.actionRow}><View style={styles.swapRow}><TouchableOpacity onPress={() => swapOption(meal.id, -1)} style={styles.swapBtn}><Text style={styles.swapArrow}>‹</Text></TouchableOpacity><Text style={styles.swapPage}>{optIdx + 1}/{meal.options?.length || 1}</Text><TouchableOpacity onPress={() => swapOption(meal.id, 1)} style={styles.swapBtn}><Text style={styles.swapArrow}>›</Text></TouchableOpacity></View><View style={styles.actionBtns}><TouchableOpacity style={styles.altBtn} onPress={() => openAlternatives(option?.name, { ...option, items: option?.items })}><Text style={styles.altBtnText}>Swap</Text></TouchableOpacity><TouchableOpacity style={styles.recipeBtn} onPress={() => { setActiveRecipe({ meal, option }); setRecipeModal(true); }}><Text style={styles.recipeBtnText}>Recipe</Text></TouchableOpacity></View></View>
                  <TouchableOpacity style={[styles.undoBtn, { marginHorizontal: 12, marginBottom: 12 }]} onPress={() => saveCurrentMealAsFavorite(meal, optIdx)}><Text style={styles.undoBtnText}>Save as favourite</Text></TouchableOpacity>
                </View>
              );
            })}
          </>
        )}

        {activeTab === "Log" && (
          <>
            {/* ── Compact scan strip ── */}
            <View style={[styles.sectionCard, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 }]}>
              <Text style={{ color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5, marginRight: 2 }}>Add</Text>
              {scanBusy ? (
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color={ACCENT} />
                  <Text style={{ color: ACCENT, fontSize: 12, fontWeight: '700' }}>Analysing…</Text>
                </View>
              ) : (
                <>
                  <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={() => openImageScan(true)}>
                    <Text style={styles.scanHeroBtnTxt}>📸</Text>
                    <Text style={styles.scanHeroBtnLabel}>Camera</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={() => openImageScan(false)}>
                    <Text style={styles.scanHeroBtnTxt}>🖼️</Text>
                    <Text style={styles.scanHeroBtnLabel}>Library</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={openLiveFoodScanner}>
                    <Text style={styles.scanHeroBtnTxt}>📹</Text>
                    <Text style={styles.scanHeroBtnLabel}>Live</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={openUnifiedScan}>
                    <Text style={styles.scanHeroBtnTxt}>🔢</Text>
                    <Text style={styles.scanHeroBtnLabel}>Barcode</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

            {/* ── AI quick-add ── */}
            <View style={[styles.sectionCard, { padding: 14 }]}>
              <Text style={{ color: MUTED, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>Quick Add</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  style={{ flex: 1, backgroundColor: HEADER, borderRadius: 10, borderWidth: 1, borderColor: STROKE, color: TEXT, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, fontWeight: '600' }}
                  placeholder="e.g. 150g chicken and rice"
                  placeholderTextColor={MUTED}
                  value={quickAddText}
                  onChangeText={setQuickAddText}
                  onSubmitEditing={handleQuickAdd}
                  returnKeyType="go"
                  editable={!quickAddBusy}
                />
                <TouchableOpacity
                  style={{ backgroundColor: ACCENT, borderRadius: 10, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', opacity: (quickAddBusy || !quickAddText.trim()) ? 0.5 : 1 }}
                  onPress={handleQuickAdd}
                  disabled={quickAddBusy || !quickAddText.trim()}
                >
                  {quickAddBusy
                    ? <ActivityIndicator size="small" color="#fff" />
                    : <Text style={{ color: '#fff', fontWeight: '900', fontSize: 13 }}>Go</Text>}
                </TouchableOpacity>
              </View>

              {!!quickAddResult && (
                <View style={{ marginTop: 12 }}>
                  {quickAddResult.items.map((item, i) => (
                    <View key={i} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: i < quickAddResult.items.length - 1 ? 1 : 0, borderBottomColor: STROKE }}>
                      <Text style={{ color: TEXT, fontWeight: '700', flex: 1, marginRight: 8 }}>{item.name}</Text>
                      <Text style={{ color: MUTED, fontSize: 12 }}>{item.calories} kcal · P{Math.round(item.macros.proteinG)} C{Math.round(item.macros.carbsG)} F{Math.round(item.macros.fatsG)}</Text>
                    </View>
                  ))}
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                    <TouchableOpacity
                      style={{ flex: 1, backgroundColor: GREEN, borderRadius: 10, paddingVertical: 12, alignItems: 'center' }}
                      onPress={confirmQuickAdd}
                    >
                      <Text style={{ color: '#000', fontWeight: '900', fontSize: 14 }}>Log {quickAddResult.totalCalories} kcal</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{ paddingHorizontal: 16, backgroundColor: HEADER, borderRadius: 10, borderWidth: 1, borderColor: STROKE, alignItems: 'center', justifyContent: 'center' }}
                      onPress={() => { setQuickAddResult(null); setQuickAddText(""); }}
                    >
                      <Text style={{ color: MUTED, fontWeight: '700' }}>Clear</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {/* ── Today's plan — one tap to log ── */}
            {plan?.meals?.length > 0 && (
              <>
                <Text style={styles.sectionTitleLoose}>Today's plan</Text>
                {plan.meals.map((meal) => {
                  const optIdx = selections[meal.id] ?? clamp(n(meal.selectedOptionIndex, 0), 0, Math.max(0, (meal.options?.length || 1) - 1));
                  const option = getSelectedOption(meal, optIdx);
                  const isLogged = log.some(e => e.mealId === meal.id);
                  return (
                    <View key={meal.id} style={[styles.mealCard, isLogged && { borderColor: GREEN + '66' }]}>
                      {isLogged && <View style={{ height: 3, backgroundColor: GREEN, borderTopLeftRadius: 14, borderTopRightRadius: 14 }} />}
                      <View style={styles.mealHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.mealLabel}>{meal.label}{meal.time ? ` · ${meal.time}` : ''}</Text>
                          <Text style={styles.mealName}>{option?.name}</Text>
                        </View>
                        <Text style={styles.mealCal}>{option?.calories || 0} kcal</Text>
                      </View>
                      {(option?.items || []).length > 0 && (
                        <>
                          {(option.items).map((item, i) => (
                            <View key={i} style={styles.ingredientRow}>
                              <Text style={styles.ingredientName}>{item.name}</Text>
                              <Text style={styles.ingredientQty}>{formatAmount(item)}</Text>
                            </View>
                          ))}
                          <View style={styles.macroStrip}>
                            <Text style={styles.macroStripText}>P {option?.macros?.proteinG || 0}g</Text>
                            <Text style={styles.macroStripDot}>·</Text>
                            <Text style={styles.macroStripText}>C {option?.macros?.carbsG || 0}g</Text>
                            <Text style={styles.macroStripDot}>·</Text>
                            <Text style={styles.macroStripText}>F {option?.macros?.fatsG || 0}g</Text>
                          </View>
                        </>
                      )}
                      <View style={styles.actionRow}>
                        <View style={styles.swapRow}>
                          <TouchableOpacity onPress={() => swapOption(meal.id, -1)} style={styles.swapBtn}><Text style={styles.swapArrow}>‹</Text></TouchableOpacity>
                          <Text style={styles.swapPage}>{optIdx + 1}/{meal.options?.length || 1}</Text>
                          <TouchableOpacity onPress={() => swapOption(meal.id, 1)} style={styles.swapBtn}><Text style={styles.swapArrow}>›</Text></TouchableOpacity>
                        </View>
                        <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginLeft: 8 }}>
                          {isLogged ? (
                            <>
                              <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: GREEN + '18', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: GREEN + '44' }}>
                                <Text style={{ color: GREEN, fontWeight: '900', fontSize: 13 }}>✓ Logged</Text>
                              </View>
                              <TouchableOpacity
                                style={[styles.undoBtn, { paddingHorizontal: 14, paddingVertical: 10 }]}
                                onPress={() => {
                                  const last = [...log].reverse().find(e => e.mealId === meal.id);
                                  if (last) handleUndo(last.instanceId);
                                }}
                              >
                                <Text style={styles.undoBtnText}>Undo</Text>
                              </TouchableOpacity>
                            </>
                          ) : (
                            <TouchableOpacity style={styles.eatBtn} onPress={() => handleEat(meal, optIdx)}>
                              <Text style={styles.eatBtnText}>Log It</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    </View>
                  );
                })}
              </>
            )}

            {/* ── Logged today ── */}
            <Text style={styles.sectionTitleLoose}>Logged today</Text>
            {log.length ? (() => {
              const mealSlot = (entry) => {
                const ts = entry?.loggedAt ? new Date(entry.loggedAt) : null;
                if (!ts || isNaN(ts.getTime())) return 'Snacks';
                const h = ts.getHours();
                if (h >= 4 && h < 11) return 'Breakfast';
                if (h >= 11 && h < 15) return 'Lunch';
                if (h >= 17 && h < 22) return 'Dinner';
                return 'Snacks';
              };
              const SLOT_ORDER = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
              const SLOT_ICONS = { Breakfast: '🌅', Lunch: '☀️', Dinner: '🌙', Snacks: '🍎' };
              const SLOT_COLOR = { Breakfast: '#f59e0b', Lunch: '#3b82f6', Dinner: '#a855f7', Snacks: '#10b981' };
              const grouped = {};
              log.forEach(e => { const s = mealSlot(e); (grouped[s] = grouped[s] || []).push(e); });
              const hasGroups = Object.keys(grouped).length > 1 || !grouped['Snacks'] || log.some(e => e.loggedAt);
              return (
                <>
                  {(hasGroups ? SLOT_ORDER : ['Snacks']).filter(slot => grouped[slot]?.length).map(slot => {
                    const items = grouped[slot];
                    const slotKcal = items.reduce((s, e) => s + Math.round(e.calories || 0), 0);
                    const color = SLOT_COLOR[slot];
                    return (
                      <View key={slot}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, marginBottom: 6, marginTop: 4 }}>
                          <Text style={{ color, fontSize: 12, fontWeight: '900' }}>{SLOT_ICONS[slot]} {slot}</Text>
                          <Text style={{ color: MUTED, fontSize: 11, fontWeight: '700' }}>{slotKcal} kcal</Text>
                        </View>
                        {items.map((entry) => (
                          <View key={entry.instanceId} style={styles.logCard}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.logTitle}>{entry.name || entry.label}</Text>
                              <Text style={styles.logMeta}>{Math.round(entry.calories || 0)} kcal · P {Math.round(entry?.macros?.proteinG || 0)} · C {Math.round(entry?.macros?.carbsG || 0)} · F {Math.round(entry?.macros?.fatsG || 0)}</Text>
                            </View>
                            <TouchableOpacity style={styles.logDeleteBtn} onPress={() => handleUndo(entry.instanceId)}><Text style={styles.logDeleteText}>Undo</Text></TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    );
                  })}
                </>
              );
            })() : <View style={styles.sectionCard}><Text style={styles.sectionBody}>Nothing logged yet today.</Text></View>}

            {/* ── Quick add ── */}
            {recentLog.length > 0 && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>Repeat from yesterday</Text>
                {recentLog.slice(0, 4).map((entry, i) => (
                  <View key={entry.instanceId || i} style={styles.ideaCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ideaTitle}>{entry.name || entry.label}</Text>
                      <Text style={styles.ideaMeta}>{Math.round(entry.calories || 0)} kcal · P {Math.round(entry?.macros?.proteinG || 0)} · C {Math.round(entry?.macros?.carbsG || 0)} · F {Math.round(entry?.macros?.fatsG || 0)}</Text>
                    </View>
                    <TouchableOpacity style={styles.ideaBtn} onPress={async () => {
                      const clone = { ...entry, instanceId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, loggedAt: new Date().toISOString() };
                      await persistLog([...log, clone]);
                    }}>
                      <Text style={styles.ideaBtnText}>+ Add</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
            {!!savedMeals.length && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>Saved meals</Text>
                {savedMeals.slice(0, 6).map((meal) => (
                  <View key={meal.id} style={styles.ideaCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ideaTitle}>{meal.name}</Text>
                      <Text style={styles.ideaMeta}>{meal.calories} kcal · P {Math.round(meal.macros?.proteinG || 0)} · C {Math.round(meal.macros?.carbsG || 0)} · F {Math.round(meal.macros?.fatsG || 0)}</Text>
                    </View>
                    <TouchableOpacity style={styles.ideaBtn} onPress={async () => { await addFoodToLog(todayKey(), meal, 1); await loadData(); }}><Text style={styles.ideaBtnText}>Log</Text></TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {activeTab === "Pantry" && (
          <>
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Pantry</Text>
              <Text style={styles.sectionBody}>{pantry.length ? `${pantry.length} pantry items saved.` : "No pantry items yet. Add foods from scans or the food library."}</Text>
            </View>
            {pantry.map((item) => (
              <View key={item.id} style={styles.logCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.logTitle}>{item.name}</Text>
                  <Text style={styles.logMeta}>{item.pantryQty || item.amount} {item.pantryUnit || item.unit}</Text>
                </View>
                <TouchableOpacity style={styles.logDeleteBtn} onPress={() => handleRemovePantry(item.id)}>
                  <Text style={styles.logDeleteText}>Remove</Text>
                </TouchableOpacity>
              </View>
            ))}
            {!!pantryIdeas.length && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>Build from what you have</Text>
                {pantryIdeas.map((meal) => (
                  <View key={meal.id} style={styles.ideaCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ideaTitle}>{meal.name}</Text>
                      <Text style={styles.ideaMeta}>{meal.items.map((x) => x.name).join(" · ")}</Text>
                    </View>
                    <TouchableOpacity style={styles.ideaBtn} onPress={() => { setRecipeMealName(meal.name); createRecipeFromPantryIdea(meal); }}><Text style={styles.ideaBtnText}>Recipe</Text></TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {activeTab === "Recipes" && (
          <>
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Recipes</Text>
              <Text style={styles.sectionBody}>{recipes.length ? `${recipes.length} recipes ready.` : "No recipes yet."}</Text>
              <TouchableOpacity style={styles.quickActionBtn} onPress={() => setRecipeBuilderOpen(true)}><Text style={styles.quickActionText}>+ New recipe</Text></TouchableOpacity>
            </View>
            {(recipes || []).map((recipe) => (
              <View key={recipe.id} style={styles.recipeCard}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recipeTitle}>{recipe.title}</Text>
                    <Text style={styles.recipeMeta}>{Math.round(recipe.calories || 0)} kcal · P {Math.round(recipe?.macros?.proteinG || 0)} · C {Math.round(recipe?.macros?.carbsG || 0)} · F {Math.round(recipe?.macros?.fatsG || 0)}</Text>
                    <Text style={styles.recipeMeta}>{(recipe.ingredients || []).slice(0, 3).join(" • ")}</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.ideaBtn}
                    onPress={async () => {
                      await addFoodToLog(todayKey(), { name: recipe.title, calories: recipe.calories, macros: recipe.macros }, 1);
                      await loadData();
                    }}
                  >
                    <Text style={styles.ideaBtnText}>Log</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </>
        )}

        {activeTab === "Library" && <View style={{ minHeight: 600 }}><NutritionFoodLibrary onLogged={loadData} /></View>}

        <View style={{ marginHorizontal: 16 }}>
          <AskKirox context="nutrition" appSummary={appSummary} triggerLabel="🤖 Ask Kirox" />
        </View>
      </ScrollView>

      {/* ── Floating log panel (Dashboard only) ── */}
      {activeTab === "Dashboard" && (
        <View style={styles.floatLog}>
          {/* Scan strip */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: STROKE }}>
            <Text style={{ color: MUTED, fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5, marginRight: 2 }}>Add</Text>
            {scanBusy ? (
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator size="small" color={ACCENT} />
                <Text style={{ color: ACCENT, fontSize: 12, fontWeight: '700' }}>Analysing…</Text>
              </View>
            ) : (
              <>
                <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={() => openImageScan(true)}>
                  <Text style={styles.scanHeroBtnTxt}>📸</Text>
                  <Text style={styles.scanHeroBtnLabel}>Camera</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={() => openImageScan(false)}>
                  <Text style={styles.scanHeroBtnTxt}>🖼️</Text>
                  <Text style={styles.scanHeroBtnLabel}>Library</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={openLiveFoodScanner}>
                  <Text style={styles.scanHeroBtnTxt}>📹</Text>
                  <Text style={styles.scanHeroBtnLabel}>Live</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.scanHeroBtn, { flex: 1 }]} onPress={openUnifiedScan}>
                  <Text style={styles.scanHeroBtnTxt}>🔢</Text>
                  <Text style={styles.scanHeroBtnLabel}>Barcode</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

        </View>
      )}

      <BarcodeScanner
        visible={liveScannerOpen}
        onClose={() => setLiveScannerOpen(false)}
        onFoodFound={async (food) => {
          const result = await addFoodToLog(todayKey(), food, food.amount || 1);
          if (!result?.ok) return Alert.alert("Log failed", result?.error || "Could not log this food.");
          setLiveScannerOpen(false);
          await loadData();
        }}
      />

      <MealScanSheet
        visible={mealScanSheet}
        imageUri={mealScanImageUri}
        result={mealScanResult}
        onLog={handleMealScanLog}
        onDismiss={() => { setMealScanSheet(false); setMealScanResult(null); setMealScanImageUri(null); }}
      />

      <Modal visible={recipeModal} transparent animationType="slide" onRequestClose={() => setRecipeModal(false)}>
        <View style={styles.modalOverlay}><View style={styles.modalCard}><Text style={styles.modalTitle}>{activeRecipe?.option?.name || "Recipe"}</Text><Text style={styles.modalSub}>{activeRecipe?.meal?.label || ""} {activeRecipe?.meal?.time ? `• ${activeRecipe.meal.time}` : ""}</Text><ScrollView style={{ maxHeight: 420 }}><Text style={styles.modalSection}>Ingredients</Text>{(activeRecipe?.option?.items || []).map((item, idx) => <Text key={`${item?.name || "item"}_${idx}`} style={styles.modalText}>• {item?.name} {formatAmount(item)}</Text>)}<Text style={styles.modalSection}>Method</Text>{(activeRecipe?.option?.recipe || []).length ? activeRecipe.option.recipe.map((step, idx) => <Text key={`step_${idx}`} style={styles.modalText}>{idx + 1}. {step}</Text>) : <Text style={styles.modalText}>No recipe saved for this option.</Text>}</ScrollView><TouchableOpacity style={styles.closeBtn} onPress={() => setRecipeModal(false)}><Text style={styles.closeBtnText}>Close</Text></TouchableOpacity></View></View>
      </Modal>

      <Modal visible={altModal} transparent animationType="slide" onRequestClose={() => setAltModal(false)}>
        <View style={styles.modalOverlay}><View style={styles.modalCard}><Text style={styles.modalTitle}>Alternatives for {activeAlt?.title || "this food"}</Text><Text style={styles.modalSub}>Smarter, easier, or dietary-friendly swaps.</Text><ScrollView style={{ maxHeight: 420 }}>{(activeAlt?.options || []).map((item) => (<View key={item.id} style={styles.altCard}><View style={{ flex: 1 }}><Text style={styles.altCardTitle}>{item.name}</Text><Text style={styles.altCardWhy}>{item.reason}</Text><Text style={styles.altCardMeta}>{Math.round(item.calories)} kcal · P {Math.round(item.macros?.proteinG || 0)} · C {Math.round(item.macros?.carbsG || 0)} · F {Math.round(item.macros?.fatsG || 0)}</Text></View><TouchableOpacity style={styles.logAltBtn} onPress={() => quickLogAlternative(item)}><Text style={styles.logAltBtnText}>Log</Text></TouchableOpacity></View>))}</ScrollView><TouchableOpacity style={styles.closeBtn} onPress={() => setAltModal(false)}><Text style={styles.closeBtnText}>Close</Text></TouchableOpacity></View></View>
      </Modal>

      <Modal visible={scanModal} transparent animationType="slide" onRequestClose={() => setScanModal(false)}>
        <View style={styles.modalOverlay}><View style={styles.modalCard}><Text style={styles.modalTitle}>Scan food</Text><Text style={styles.modalSub}>Use one scan flow for everything: live camera for instant reads, a single photo for AI estimation, or barcode lookup for packaged foods.</Text><View style={styles.scanButtonRow}><TouchableOpacity style={styles.scanModeBtn} onPress={openLiveFoodScanner} disabled={scanBusy}><Text style={styles.scanModeBtnText}>📹 Live camera</Text><Text style={styles.scanModeHint}>Point at the item or label</Text></TouchableOpacity><TouchableOpacity style={styles.scanModeBtn} onPress={() => openImageScan(true)} disabled={scanBusy}><Text style={styles.scanModeBtnText}>📸 Take photo</Text><Text style={styles.scanModeHint}>Snap one clear image</Text></TouchableOpacity><TouchableOpacity style={styles.scanModeBtn} onPress={() => openImageScan(false)} disabled={scanBusy}><Text style={styles.scanModeBtnText}>🖼️ Photo library</Text><Text style={styles.scanModeHint}>Use an existing image</Text></TouchableOpacity></View><TextInput style={styles.barcodeInput} value={barcodeInput} onChangeText={setBarcodeInput} placeholder="Type or paste barcode" placeholderTextColor={MUTED} keyboardType="number-pad" /><TouchableOpacity style={styles.lookupBtn} onPress={lookupBarcode}><Text style={styles.lookupBtnText}>Lookup Barcode</Text></TouchableOpacity>{scanBusy ? <View style={styles.scanBusyRow}><ActivityIndicator color={ACCENT} /><Text style={styles.scanBusyText}>Kirox is reading the label…</Text></View> : null}{scanResult ? <View style={styles.scanResultCard}><Text style={styles.scanResultTitle}>{scanResult.brand ? `${scanResult.brand} ` : ""}{scanResult.name}</Text><Text style={styles.scanResultMeta}>{Math.round(scanResult.calories || 0)} kcal · P {Math.round(scanResult.macros?.proteinG || 0)} · C {Math.round(scanResult.macros?.carbsG || 0)} · F {Math.round(scanResult.macros?.fatsG || 0)}</Text>{scanResult.notes ? <Text style={styles.scanResultNote}>{scanResult.notes}</Text> : null}<View style={styles.scanResultActions}><TouchableOpacity style={styles.altBtn} onPress={() => openAlternatives(scanResult.name, scanResult)}><Text style={styles.altBtnText}>Alternatives</Text></TouchableOpacity><TouchableOpacity style={styles.altBtn} onPress={addScannedToPantry}><Text style={styles.altBtnText}>Pantry</Text></TouchableOpacity><TouchableOpacity style={styles.eatBtn} onPress={quickLogScanned}><Text style={styles.eatBtnText}>Log Scan</Text></TouchableOpacity></View></View> : null}<TouchableOpacity style={styles.closeBtn} onPress={() => setScanModal(false)}><Text style={styles.closeBtnText}>Close</Text></TouchableOpacity></View></View>
      </Modal>

      <Modal visible={recipeBuilderOpen} transparent animationType="slide" onRequestClose={() => setRecipeBuilderOpen(false)}>
        <View style={styles.modalOverlay}><View style={styles.modalCard}><Text style={styles.modalTitle}>New Recipe</Text><TextInput style={styles.barcodeInput} value={recipeMealName} onChangeText={setRecipeMealName} placeholder="Recipe title" placeholderTextColor={MUTED} /><TextInput style={[styles.barcodeInput, { minHeight: 110, textAlignVertical: "top" }]} multiline value={recipeMethod} onChangeText={setRecipeMethod} placeholder="Method, one step per line" placeholderTextColor={MUTED} /><TouchableOpacity style={styles.eatBtn} onPress={() => createRecipeFromPantryIdea({ name: recipeMealName, calories: 0, macros: {}, items: [] })}><Text style={styles.eatBtnText}>Save Recipe</Text></TouchableOpacity><TouchableOpacity style={styles.closeBtn} onPress={() => setRecipeBuilderOpen(false)}><Text style={styles.closeBtnText}>Close</Text></TouchableOpacity></View></View>
      </Modal>
    </View>
  );
}

