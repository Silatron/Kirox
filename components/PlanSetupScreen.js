// components/PlanSetupScreen.js
// FULL MODULE
// Account-safe plan setup screen
// - saves plan setup through workoutStore
// - loads user profile through workoutStore
// - saves nutrition through nutritionStore
// - saves generated shopping items through shoppingStore
// - can run in combined mode or nutrition-only mode
// - includes Kirox Coach Brief AI-style interpretation layer

import AsyncStorage from "@react-native-async-storage/async-storage";
import { StatusBar } from "expo-status-bar";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    Modal,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import { addHabit, loadHabits } from "../lib/habitStore";
import { supabase } from "../lib/supabase";
import { generateWorkout } from "./aiHelper";
import { generateNutritionPlan } from "./nutritionEngine";
import { saveNutritionPlan } from "./nutritionStore";
import { loadShoppingItems, saveShoppingItems } from "./shoppingStore";
import { buildAITrainerMemoryContext } from "../lib/aiTrainerMemoryStore";
import {
    loadPlanSetup,
    loadUserProfile,
    loadWorkoutLog,
    savePlanSetup,
    saveUserProfile,
    saveWorkoutPlan,
} from "./workoutStore";

const StylesCtx = createContext({});

function nameFromEmail(emailStr = "") {
  const local = (emailStr || "").split("@")[0] || "";
  return local
    .replace(/[._\-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

const REMINDERS_PREF_KEY = "kirox_reminders_enabled_v1";

const BARRIERS_OPTIONS = [
  "Calorie counting was too tedious",
  "Lost motivation after 2 weeks",
  "Had no clear plan to follow",
  "Too busy — no time to meal prep",
  "Didn't know what to eat",
  "Gym felt intimidating",
  "Previous injuries slowed me down",
  "Medical conditions made it hard",
  "Emotional or stress eating",
  "Couldn't accurately track food",
  "Results were too slow",
  "Restrictive diets made me miserable",
];

const WEIGHT_LOSS_RATES = [
  {
    id: "0.25",
    label: "Steady",
    kg: "0.25 kg / week",
    deficit: "~275 kcal/day deficit",
    desc: "Best if you've struggled to stick to diets before. Less hunger, easier to maintain.",
    rec: false,
  },
  {
    id: "0.5",
    label: "Recommended",
    kg: "0.5 kg / week",
    deficit: "~550 kcal/day deficit",
    desc: "The gold standard. Fast enough to see results, slow enough to keep muscle and energy.",
    rec: true,
  },
  {
    id: "1.0",
    label: "Aggressive",
    kg: "1 kg / week",
    deficit: "~1,100 kcal/day deficit",
    desc: "Only sustainable short-term. Risk of muscle loss and energy crashes if you train regularly.",
    rec: false,
  },
];

const WEIGHT_LOSS_MEDS = [
  "Ozempic (Semaglutide)",
  "Wegovy (Semaglutide)",
  "Mounjaro (Tirzepatide)",
  "Saxenda (Liraglutide)",
  "Phentermine",
  "Orlistat (Xenical)",
  "Other prescription",
];

const COMMON_SUPPLEMENTS = [
  "Whey Protein",
  "Creatine",
  "Pre-workout / Caffeine",
  "Multivitamin",
  "Omega-3 / Fish Oil",
  "Vitamin D",
  "Magnesium",
  "Melatonin",
  "Collagen",
  "Probiotics",
  "Greens Powder",
  "None currently",
];

const SUGGESTED_HABITS = [
  { icon: "💧", name: "Drink 3L water", color: "#38bdf8" },
  { icon: "😴", name: "8+ hours sleep", color: "#a78bfa" },
  { icon: "🚶", name: "10,000 steps", color: "#22c55e" },
  { icon: "🥗", name: "Vegetables with every meal", color: "#4ade80" },
  { icon: "🍽️", name: "Log every meal", color: "#60a5fa" },
  { icon: "📵", name: "Phone off by 10pm", color: "#f59e0b" },
  { icon: "🧘", name: "5 min meditation", color: "#c084fc" },
  { icon: "🚫", name: "No alcohol", color: "#fb923c" },
  { icon: "❄️", name: "Cold shower", color: "#67e8f9" },
  { icon: "💊", name: "Take supplements", color: "#86efac" },
  { icon: "📖", name: "Read 10 minutes", color: "#fbbf24" },
  { icon: "🏃", name: "Daily cardio", color: "#f87171" },
];

const SPECIFIC_GOAL_PRESETS = [
  { id: "general", label: "General fitness", icon: "🏃" },
  { id: "bodybuilder", label: "Bodybuilder", icon: "🏆" },
  { id: "powerlifter", label: "Powerlifter", icon: "🏋️" },
  { id: "wrestler", label: "Wrestler / Combat", icon: "🥊" },
  { id: "athlete", label: "Athlete / Sport", icon: "⚡" },
  { id: "runner", label: "Runner / Endurance", icon: "🏅" },
  { id: "crossfit", label: "CrossFit / Functional", icon: "🔥" },
  { id: "physique", label: "Men's Physique / Bikini", icon: "💎" },
  { id: "custom", label: "Something else", icon: "✏️" },
];

const PED_ADVICE = {
  bodybuilder: {
    title: "Performance & recovery",
    text: "Advanced bodybuilders often explore performance and recovery strategies beyond training and nutrition. Kirox does not provide advice on any specific substances or compounds. Speak with a qualified sports medicine doctor or endocrinologist. Kirox can support the foundations that matter most: progressive training, protein targets, sleep, and recovery.",
  },
  powerlifter: {
    title: "Performance & recovery",
    text: "Powerlifters benefit enormously from well-structured periodisation, adequate protein, and sleep. Evidence-backed supplements like creatine, caffeine, and beta-alanine have strong track records. For any questions about medical or hormonal support, speak with a qualified sports medicine professional.",
  },
  wrestler: {
    title: "Weight management & recovery",
    text: "Combat sports demand smart weight management without compromising strength or health. Kirox can help you manage weight through nutrition timing, hydration, and training load. For any questions about medical support or recovery protocols, consult a qualified sports medicine doctor.",
  },
  physique: {
    title: "Competition prep",
    text: "Physique and bikini prep is demanding. Kirox can support your nutrition targets, training structure, and recovery tracking. For any questions about medical or hormonal health during a prep, speak with a qualified sports medicine professional or dietitian.",
  },
};

const STEPS_COMBINED = [
  "welcome",
  "goal",
  "goaldetail",
  "body",
  "training",
  "weightrate",
  "supplements",
  "nutrition",
  "habits",
  "reminders",
  "finish",
];
const STEPS_NUTRITION = ["welcome", "goal", "goaldetail", "body", "supplements", "nutrition", "habits", "reminders", "finish"];

const GOAL_OPTIONS = [
  "Fat loss",
  "Body Recomp",
  "Maintenance",
  "Build muscle",
  "Strength",
  "Endurance",
  "Pregnancy",
];

const KEY_LIFTS = [
  { key: "bench",    label: "Bench Press",     icon: "🏋️" },
  { key: "squat",    label: "Squat",            icon: "🦵" },
  { key: "deadlift", label: "Deadlift",         icon: "💀" },
  { key: "ohp",      label: "Overhead Press",   icon: "🙌" },
  { key: "row",      label: "Barbell Row",      icon: "🚣" },
];

const TRIMESTER_OPTIONS = ["1st trimester", "2nd trimester", "3rd trimester"];

const SEX_OPTIONS = ["Male", "Female", "Other"];
const ACTIVITY_OPTIONS = [
  "Sedentary",
  "Light",
  "Moderate",
  "Active",
  "Very active",
];

const TRAINING_SPLITS = [
  "Full Body",
  "Upper / Lower",
  "Push / Pull / Legs",
  "Bro Split",
  "Custom",
];

const EQUIPMENT_OPTIONS = [
  "Full gym",
  "Home gym",
  "Dumbbells",
  "Barbell",
  "Bodyweight",
];

const DIET_OPTIONS = [
  "Balanced",
  "High Protein",
  "Keto",
  "Low Carb",
  "Vegetarian",
  "Vegan",
];

const MEAL_TIMING_OPTIONS = ["Auto (4 meals)", "3 Meals", "4 Meals", "5 Meals"];
const MEAL_SIZE_OPTIONS = ["Balanced", "Larger meals", "Smaller meals"];
const PREP_STYLE_OPTIONS = ["Balanced", "Quick & easy", "Meal prep"];
const BUDGET_OPTIONS = ["Low", "Moderate", "Higher"];

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function slug(s) {
  return String(s || "item")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function makeId(prefix = "id") {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now()}`;
}

function uniqueList(items) {
  return [...new Set((Array.isArray(items) ? items : []).filter(Boolean))];
}

function hasAny(text, terms) {
  const source = String(text || "").toLowerCase();
  return (Array.isArray(terms) ? terms : []).some((term) =>
    source.includes(String(term).toLowerCase())
  );
}

function makeSet(reps, rest = 75) {
  return { reps, rest, weight: "", tut: "" };
}

function makeEx(name, group, sets, phase = "main") {
  return {
    id: slug(name),
    name,
    group,
    phase,
    guideTitle: `${name} guide`,
    guideUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(
      `${name} proper form`
    )}`,
    instructions:
      "Controlled reps. Full range where appropriate. Stop 1 to 2 reps short of failure unless noted.",
    sets,
  };
}

function normalizeTrainingDays(raw) {
  return clamp(n(raw, 4), 3, 6);
}

function buildCoachInsight({
  goal = "",
  trainingDays = 4,
  split = "",
  equipment = "",
  dietStyle = "",
  mealTiming = "",
  prepStyle = "",
  budget = "",
  allergies = "",
  aiBrief = "",
  nutritionOnly = false,
}) {
  const brief = cleanText(aiBrief);
  if (!brief) {
    return {
      summary: "",
      priorities: [],
      constraints: [],
      warnings: [],
      planDirection: null,
    };
  }

  const lower = brief.toLowerCase();

  const wantsMuscle =
    hasAny(lower, ["muscle", "hypertrophy", "bulk", "size"]) ||
    String(goal).toLowerCase() === "build muscle";

  const wantsRun =
    hasAny(lower, ["5k", "5km", "run", "running", "jog"]) ||
    String(goal).toLowerCase() === "endurance";

  const wantsFatLoss =
    hasAny(lower, [
      "fat loss",
      "lose fat",
      "lean out",
      "cut",
      "weight loss",
      "drop weight",
    ]) || String(goal).toLowerCase() === "fat loss";

  const wantsStrength =
    hasAny(lower, [
      "strength",
      "stronger",
      "bench",
      "squat",
      "deadlift",
      "powerlifting",
    ]) || String(goal).toLowerCase() === "strength";

  const travels = hasAny(lower, [
    "travel",
    "travelling",
    "traveling",
    "trip",
    "away",
    "hotel",
    "airbnb",
    "road",
  ]);

  const wantsBodyweight = hasAny(lower, [
    "bodyweight",
    "body weight",
    "no equipment",
    "hotel room",
    "minimal equipment",
  ]);

  const wantsGym = hasAny(lower, ["gym"]) || equipment === "Full gym";
  const wantsHome = hasAny(lower, ["home", "at home"]) || equipment === "Home gym";

  const wantsShortSessions =
    hasAny(lower, ["short", "quick", "time poor", "busy"]) ||
    /30 ?min|35 ?min|40 ?min|45 ?min/.test(lower);

  const wantsHybrid = wantsMuscle && wantsRun;

  const primaryGoal = wantsHybrid
    ? "Hybrid muscle gain and 5km performance"
    : wantsMuscle
    ? "Build muscle"
    : wantsFatLoss
    ? "Fat loss"
    : wantsStrength
    ? "Strength"
    : wantsRun
    ? "5km / endurance improvement"
    : cleanText(goal, "General fitness");

  const secondaryGoals = uniqueList([
    wantsHybrid ? "Protect recovery between lifting and running" : "",
    travels ? "Travel flexibility" : "",
    wantsBodyweight ? "Bodyweight fallback sessions" : "",
    wantsShortSessions ? "Concise high-value sessions" : "",
    wantsStrength && wantsFatLoss ? "Keep strength while dieting" : "",
    wantsHome && wantsGym ? "Blend gym and home options" : "",
  ]);

  const constraints = uniqueList([
    travels ? "Frequent travel" : "",
    wantsBodyweight ? "Needs bodyweight fallback options" : "",
    wantsGym && (travels || wantsHome || wantsBodyweight)
      ? "Needs both gym and flexible non-gym options"
      : "",
    wantsShortSessions ? "Limited session length" : "",
    cleanText(allergies).toLowerCase() &&
    cleanText(allergies).toLowerCase() !== "none"
      ? `Nutrition exclusions: ${cleanText(allergies)}`
      : "",
    budget === "Low" ? "Budget-conscious nutrition" : "",
    prepStyle === "Quick & easy" ? "Meals need to be quick and practical" : "",
  ]);

  const priorities = uniqueList([
    wantsHybrid ? "Balance strength work with running progress" : "",
    wantsMuscle ? "Keep progressive overload for key lifts" : "",
    wantsRun ? "Protect key run sessions from leg fatigue" : "",
    travels ? "Include travel-ready fallback sessions" : "",
    wantsBodyweight ? "Provide bodyweight alternatives when equipment is limited" : "",
    wantsShortSessions ? "Keep sessions efficient and focused" : "",
    dietStyle === "High Protein" ? "Bias meals toward higher protein" : "",
  ]);

  const warnings = uniqueList([
    wantsHybrid
      ? "Pushing muscle gain and 5km speed at the same time needs careful recovery."
      : "",
    wantsFatLoss && wantsMuscle
      ? "Fat loss and muscle gain together usually work best at a slower recomposition pace."
      : "",
    normalizeTrainingDays(trainingDays) <= 3 && wantsHybrid
      ? "A hybrid goal on low training frequency needs tight prioritisation."
      : "",
    wantsShortSessions && String(split) === "Bro Split"
      ? "A bro split can become inefficient if sessions need to stay short."
      : "",
  ]);

  const planDirection = {
    primaryGoal,
    secondaryGoals,
    trainingStyle: travels || wantsBodyweight
      ? "Hybrid gym plus travel/bodyweight"
      : wantsRun
      ? "Strength plus running"
      : nutritionOnly
      ? "Nutrition-first"
      : cleanText(split, "General split"),
    travelMode: travels ? "Frequent travel fallback required" : "Standard",
    preferredSplit:
      wantsShortSessions && normalizeTrainingDays(trainingDays) >= 4
        ? "Flexible upper/lower or full body"
        : cleanText(split, "Flexible"),
    cardioFocus: wantsRun
      ? "5km improvement"
      : String(goal) === "Endurance"
      ? "Endurance support"
      : "General conditioning",
    recoveryNeeds: uniqueList([
      wantsHybrid ? "Keep heavy lower body away from key run days" : "",
      wantsShortSessions ? "Use efficient sessions and avoid junk volume" : "",
      travels ? "Swap to fallback sessions instead of missing whole weeks" : "",
      wantsBodyweight ? "Use unilateral and tempo work when loading is limited" : "",
    ]),
    nutritionBias: wantsRun && wantsMuscle
      ? "Moderate surplus or recomposition with carbs around run days"
      : wantsFatLoss
      ? "Deficit with high protein"
      : wantsMuscle
      ? "Small surplus with high protein"
      : "Balanced intake",
  };

  const summaryParts = uniqueList([
    wantsHybrid ? "build muscle while improving 5km performance" : "",
    !wantsHybrid && wantsMuscle ? "build muscle" : "",
    !wantsHybrid && wantsRun ? "improve running performance" : "",
    wantsFatLoss ? "manage body composition" : "",
    travels ? "handle frequent travel" : "",
    wantsBodyweight ? "include bodyweight fallback work" : "",
    wantsShortSessions ? "keep sessions concise" : "",
  ]);

  const summary =
    summaryParts.length > 0
      ? `Kirox reads this as a plan that should ${summaryParts.join(", ")}.`
      : `Kirox reads this as a ${primaryGoal.toLowerCase()} setup with extra real-world constraints.`;

  return {
    summary,
    priorities,
    constraints,
    warnings,
    planDirection,
  };
}

// Mifflin-St Jeor BMR (matches nutritionEngine)
function calcBMR({ sex, age, height, weight }) {
  const w = Math.max(40, n(weight, 80));
  const h = Math.max(140, n(height, 175));
  const a = Math.max(16, Math.min(80, n(age, 30)));
  const isFemale = String(sex || "").toLowerCase() === "female";
  return Math.round(10 * w + 6.25 * h - 5 * a + (isFemale ? -161 : 5));
}

const ACTIVITY_MULTIPLIERS = {
  Sedentary: 1.2,
  Light: 1.375,
  Moderate: 1.55,
  Active: 1.65,
  "Very active": 1.725,
};

function buildStepInsight({ step, goal, sex, age, height, weight, activity, trainingDays, dietStyle, targetWeight, timeframeWeeks, pregnancyTrimester }) {
  const bmr = calcBMR({ sex, age, height, weight });
  const multiplier = ACTIVITY_MULTIPLIERS[activity] || 1.55;
  const tdee = Math.round(bmr * multiplier);
  const isFemale = String(sex || "").toLowerCase() === "female";
  const isPregnancy = goal === "Pregnancy";
  const w = Math.max(40, n(weight, 80));

  if (step === "goal") {
    const lines = [];
    if (goal === "Body Recomp") {
      lines.push("Body recomp = lose fat AND build muscle simultaneously.");
      lines.push("Small 200 kcal deficit keeps fat loss going without tanking performance.");
      lines.push("Protein is set very high (2.6g/kg) — this is what makes recomp possible.");
      lines.push("Slower than pure fat loss, but you end up leaner AND stronger.");
    } else if (goal === "Fat loss") {
      lines.push("A 500 kcal daily deficit = ~0.5kg lost per week.");
      lines.push("High protein (2.4g/kg) protects muscle during a cut.");
      if (n(targetWeight) > 0 && n(weight) > 0) {
        const tolose = Math.max(0, n(weight) - n(targetWeight));
        if (tolose > 0) {
          const weeks = Math.round(tolose / 0.5);
          lines.push(`To lose ${tolose.toFixed(1)}kg at this pace: ~${weeks} weeks.`);
        }
      }
    } else if (goal === "Build muscle") {
      lines.push("A 250 kcal surplus supports muscle growth with minimal fat gain.");
      lines.push("Protein target: 2.2g/kg body weight daily.");
    } else if (goal === "Strength") {
      lines.push("Slight surplus (+150 kcal) fuels performance without unnecessary bulk.");
      lines.push("Focus: compound lifts, progressive overload, adequate recovery.");
    } else if (goal === "Pregnancy") {
      const tri = Number(pregnancyTrimester) || 2;
      const bump = tri === 1 ? 0 : tri === 3 ? 450 : 340;
      lines.push(`Trimester ${tri}: +${bump} kcal above maintenance — ${bump === 0 ? "no extra calories needed yet" : "supporting baby growth"}.`);
      lines.push("Priority: folate, iron, calcium, DHA, and consistent protein.");
      lines.push("Avoid: raw fish, undercooked meat, soft cheeses, raw eggs, alcohol.");
    } else if (goal === "Endurance") {
      lines.push("Carbohydrates are your primary fuel — keep them high around sessions.");
      lines.push("Maintain TDEE or a small surplus (+200 kcal) for performance.");
    } else if (goal === "Maintenance") {
      lines.push("Eat at TDEE to sustain your current weight and performance.");
    }
    if (n(timeframeWeeks) > 0 && goal !== "Maintenance" && goal !== "Pregnancy") {
      lines.push(`SMART timeline: ${n(timeframeWeeks)} weeks — review progress every 4 weeks.`);
    }
    return { title: "What this means", lines };
  }

  if (step === "body") {
    const goalAdj = goal === "Fat loss" ? -500
      : goal === "Body Recomp" ? -200
      : goal === "Build muscle" ? 250
      : goal === "Strength" ? 150
      : goal === "Pregnancy" ? (Number(pregnancyTrimester) === 1 ? 0 : Number(pregnancyTrimester) === 3 ? 450 : 340)
      : goal === "Endurance" ? 200
      : 0;
    const target = Math.max(1500, tdee + goalAdj);
    const proteinG = Math.round(w * (goal === "Fat loss" ? 2.4 : goal === "Body Recomp" ? 2.6 : 2.2));
    const lines = [
      `BMR: ${bmr} kcal/day — calories your body burns at rest`,
      `TDEE: ${tdee} kcal/day — total daily energy expenditure`,
      `Target: ${target} kcal/day (${goalAdj >= 0 ? "+" : ""}${goalAdj} for ${goal})`,
      `Protein target: ~${proteinG}g/day (${goal === "Fat loss" ? "2.4" : "2.2"}g/kg)`,
    ];
    if (isFemale && !isPregnancy) lines.push("Women typically have lower TDEE due to body composition differences — your plan is calibrated accordingly.");
    if (isPregnancy) lines.push("Pregnancy calories are above your pre-pregnancy TDEE.");
    return { title: "Your calorie picture", lines };
  }

  if (step === "training") {
    const days = n(trainingDays, 4);
    const lines = [];
    if (isPregnancy) {
      lines.push("Low-impact training recommended: walking, swimming, prenatal yoga, light resistance.");
      lines.push("Avoid heavy loaded spinal compression and contact sports.");
      lines.push("Listen to your body — if something feels wrong, stop.");
    } else if (goal === "Body Recomp") {
      lines.push(`${days} days/week: resistance training is your #1 tool for recomp — cardio is secondary.`);
      lines.push("Progressive overload is still mandatory. Don't go lighter just because calories are lower.");
      lines.push("Track weights each session — if you're not progressing, something in nutrition or sleep is off.");
    } else if (goal === "Fat loss") {
      lines.push(`${days} days/week: blend strength + 1-2 cardio sessions for best fat loss results.`);
      lines.push("Strength training preserves muscle in a calorie deficit.");
    } else if (goal === "Build muscle") {
      lines.push(`${days} days/week: focus on compound lifts with progressive overload.`);
      lines.push("Rest 48h between sessions hitting the same muscle group.");
    } else {
      lines.push(`${days} days/week of structured training — rest and recovery are part of the plan.`);
    }
    return { title: "Training guidance", lines };
  }

  if (step === "nutrition") {
    const proteinG = Math.round(w * (goal === "Fat loss" ? 2.4 : 1.8));
    const lines = [];
    if (isPregnancy) {
      lines.push("Key nutrients: folate (600mcg), iron (27mg), calcium (1000mg), DHA (200mg), vitamin D.");
      lines.push("Eat 3 balanced meals + 2 snacks to manage nausea and energy.");
      lines.push(`Protein: ~${proteinG}g/day supports baby's growth.`);
    } else {
      lines.push(`High Protein means 2.2–2.4g/kg — roughly ${proteinG}g/day for your weight.`);
      if (goal === "Fat loss") lines.push("Protein keeps you fuller longer and preserves muscle.");
      if (dietStyle === "Keto") lines.push("Keto: very low carb (<50g/day), high fat. Electrolytes are important.");
      if (dietStyle === "Vegan") lines.push("Vegan: complement plant proteins and monitor B12, iron, and zinc.");
    }
    return { title: "Nutrition focus", lines };
  }

  return null;
}

function getMealOptionNames(mealLabel, goal, dietStyle) {
  const g = (goal || "").toLowerCase();
  const d = (dietStyle || "").toLowerCase();
  const isKeto = d.includes("keto");
  const isVegan = d.includes("vegan") || d.includes("plant");
  const isBulk = g.includes("muscle") || g.includes("bulk");
  const isCut = g.includes("fat") || g.includes("cut") || g.includes("weight loss");
  const label = (mealLabel || "").toLowerCase();

  if (label.includes("breakfast") || label.includes("morning")) {
    if (isKeto) return ["Bacon & Egg Plate", "Smoked Salmon & Eggs", "Cheese Omelette"];
    if (isVegan) return ["Peanut Butter Overnight Oats", "Avocado Toast", "Tofu Scramble"];
    if (isBulk) return ["Peanut Butter Oats", "Eggs on Toast", "Yogurt & Oats Bowl"];
    return ["Overnight Oats", "Scrambled Eggs on Toast", "Egg White Omelette"];
  }
  if (label.includes("lunch")) {
    if (isKeto) return ["Chicken Salad", "Tuna & Avocado Bowl", "Beef & Zucchini"];
    if (isVegan) return ["Chickpea Rice Bowl", "Lentil Pitta", "Tofu Stir Fry"];
    if (isBulk) return ["Chicken & Rice", "Bolognese Pasta", "Salmon & Sweet Potato"];
    return ["Chicken Rice Bowl", "Tuna Pitta", "Turkey & Sweet Potato"];
  }
  if (label.includes("dinner")) {
    if (isKeto) return ["Salmon & Asparagus", "Garlic Chicken & Broccoli", "Steak & Spinach"];
    if (isVegan) return ["Tofu & Sweet Potato", "Chickpea Rice Bowl", "Tempeh & Quinoa"];
    if (isBulk) return ["Bolognese Pasta", "Chicken & Rice", "Salmon & Sweet Potato"];
    if (isCut) return ["White Fish & Veg", "Chicken Salad", "Prawn Stir Fry"];
    return ["Salmon & Sweet Potato", "Chicken & Roasted Veg", "Beef Pasta"];
  }
  // Snack
  if (isKeto) return ["Cheese & Nuts", "Boiled Eggs", "Turkey & Nuts"];
  if (isVegan) return ["Rice Cakes & Peanut Butter", "Edamame & Nuts", "Apple & Almond Butter"];
  if (isBulk) return ["Yogurt & Banana", "Protein & Oat Cakes", "Cottage Cheese & Berries"];
  return ["Yogurt & Nuts", "Eggs & Oat Cakes", "Apple & Peanut Butter"];
}

function getMealFoods(mealLabel, goal, dietStyle, optionIndex = 0) {
  const g = (goal || "").toLowerCase();
  const d = (dietStyle || "").toLowerCase();
  const isKeto = d.includes("keto");
  const isVegan = d.includes("vegan") || d.includes("plant");
  const isBulk = g.includes("muscle") || g.includes("bulk");
  const isCut = g.includes("fat") || g.includes("cut") || g.includes("weight loss");
  const label = (mealLabel || "").toLowerCase();
  const idx = optionIndex % 3;

  if (label.includes("breakfast") || label.includes("break-fast") || label.includes("morning")) {
    if (isKeto) {
      if (idx === 0) return [
        { name: "Eggs", amount: 3, unit: "whole" },
        { name: "Bacon or turkey rashers", amount: 60, unit: "g" },
        { name: "Avocado", amount: 0.5, unit: "whole" },
        { name: "Spinach", amount: 40, unit: "g" },
      ];
      if (idx === 1) return [
        { name: "Eggs", amount: 3, unit: "whole" },
        { name: "Smoked salmon", amount: 80, unit: "g" },
        { name: "Cream cheese", amount: 30, unit: "g" },
        { name: "Spinach", amount: 40, unit: "g" },
      ];
      return [
        { name: "Eggs", amount: 4, unit: "whole" },
        { name: "Cheddar cheese", amount: 30, unit: "g" },
        { name: "Mushrooms", amount: 80, unit: "g" },
        { name: "Butter", amount: 10, unit: "g" },
      ];
    }
    if (isVegan) {
      if (idx === 0) return [
        { name: "Oats", amount: 80, unit: "g" },
        { name: "Soy milk", amount: 200, unit: "ml" },
        { name: "Banana", amount: 1, unit: "whole" },
        { name: "Peanut butter", amount: 20, unit: "g" },
      ];
      if (idx === 1) return [
        { name: "Wholegrain bread", amount: 2, unit: "whole" },
        { name: "Avocado", amount: 0.5, unit: "whole" },
        { name: "Cherry tomatoes", amount: 80, unit: "g" },
        { name: "Lemon juice", amount: 10, unit: "ml" },
      ];
      return [
        { name: "Firm tofu", amount: 200, unit: "g" },
        { name: "Spinach", amount: 40, unit: "g" },
        { name: "Mushrooms", amount: 80, unit: "g" },
        { name: "Olive oil", amount: 5, unit: "ml" },
      ];
    }
    if (isBulk) {
      if (idx === 0) return [
        { name: "Oats", amount: 100, unit: "g" },
        { name: "Whole milk", amount: 250, unit: "ml" },
        { name: "Banana", amount: 1, unit: "whole" },
        { name: "Peanut butter", amount: 25, unit: "g" },
      ];
      if (idx === 1) return [
        { name: "Eggs", amount: 4, unit: "whole" },
        { name: "Wholegrain toast", amount: 2, unit: "whole" },
        { name: "Butter", amount: 10, unit: "g" },
        { name: "Spinach", amount: 40, unit: "g" },
      ];
      return [
        { name: "Greek yogurt (full fat)", amount: 200, unit: "g" },
        { name: "Oats", amount: 60, unit: "g" },
        { name: "Banana", amount: 1, unit: "whole" },
        { name: "Honey", amount: 15, unit: "g" },
      ];
    }
    // Default balanced
    if (idx === 0) return [
      { name: "Oats", amount: 80, unit: "g" },
      { name: "Low-fat milk", amount: 200, unit: "ml" },
      { name: "Blueberries", amount: 80, unit: "g" },
    ];
    if (idx === 1) return [
      { name: "Eggs", amount: 3, unit: "whole" },
      { name: "Wholegrain toast", amount: 1, unit: "whole" },
      { name: "Spinach", amount: 40, unit: "g" },
      { name: "Olive oil", amount: 5, unit: "ml" },
    ];
    return [
      { name: "Egg whites", amount: 5, unit: "whole" },
      { name: "Mushrooms", amount: 80, unit: "g" },
      { name: "Spinach", amount: 40, unit: "g" },
      { name: "Olive oil", amount: 5, unit: "ml" },
    ];
  }

  if (label.includes("lunch")) {
    if (isKeto) {
      if (idx === 0) return [
        { name: "Chicken breast", amount: 150, unit: "g" },
        { name: "Mixed salad leaves", amount: 80, unit: "g" },
        { name: "Olive oil", amount: 15, unit: "ml" },
        { name: "Feta cheese", amount: 30, unit: "g" },
      ];
      if (idx === 1) return [
        { name: "Tuna in spring water", amount: 150, unit: "g" },
        { name: "Avocado", amount: 0.5, unit: "whole" },
        { name: "Cucumber", amount: 100, unit: "g" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
      return [
        { name: "Beef mince (lean)", amount: 150, unit: "g" },
        { name: "Zucchini", amount: 120, unit: "g" },
        { name: "Cheddar cheese", amount: 30, unit: "g" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
    }
    if (isVegan) {
      if (idx === 0) return [
        { name: "Chickpeas", amount: 120, unit: "g" },
        { name: "Brown rice", amount: 80, unit: "g" },
        { name: "Broccoli", amount: 100, unit: "g" },
        { name: "Soy sauce", amount: 10, unit: "ml" },
      ];
      if (idx === 1) return [
        { name: "Lentils", amount: 120, unit: "g" },
        { name: "Spinach", amount: 80, unit: "g" },
        { name: "Wholegrain pitta", amount: 1, unit: "whole" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
      return [
        { name: "Tofu", amount: 180, unit: "g" },
        { name: "Stir-fry vegetables", amount: 150, unit: "g" },
        { name: "Brown rice", amount: 80, unit: "g" },
        { name: "Soy sauce", amount: 10, unit: "ml" },
      ];
    }
    if (isBulk) {
      if (idx === 0) return [
        { name: "Chicken breast", amount: 200, unit: "g" },
        { name: "White rice", amount: 150, unit: "g" },
        { name: "Broccoli", amount: 100, unit: "g" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
      if (idx === 1) return [
        { name: "Beef mince (lean)", amount: 200, unit: "g" },
        { name: "Pasta", amount: 120, unit: "g" },
        { name: "Tomato passata", amount: 150, unit: "ml" },
        { name: "Parmesan", amount: 20, unit: "g" },
      ];
      return [
        { name: "Salmon fillet", amount: 180, unit: "g" },
        { name: "Sweet potato", amount: 150, unit: "g" },
        { name: "Green beans", amount: 100, unit: "g" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
    }
    if (idx === 0) return [
      { name: "Chicken breast", amount: 150, unit: "g" },
      { name: "Brown rice", amount: 100, unit: "g" },
      { name: "Mixed vegetables", amount: 120, unit: "g" },
      { name: "Olive oil", amount: 8, unit: "ml" },
    ];
    if (idx === 1) return [
      { name: "Tuna in spring water", amount: 130, unit: "g" },
      { name: "Wholegrain pitta", amount: 1, unit: "whole" },
      { name: "Mixed salad leaves", amount: 60, unit: "g" },
      { name: "Olive oil", amount: 8, unit: "ml" },
    ];
    return [
      { name: "Turkey mince", amount: 150, unit: "g" },
      { name: "Sweet potato", amount: 120, unit: "g" },
      { name: "Broccoli", amount: 100, unit: "g" },
      { name: "Olive oil", amount: 8, unit: "ml" },
    ];
  }

  if (label.includes("dinner")) {
    if (isKeto) {
      if (idx === 0) return [
        { name: "Salmon fillet", amount: 180, unit: "g" },
        { name: "Asparagus", amount: 120, unit: "g" },
        { name: "Butter", amount: 15, unit: "g" },
        { name: "Garlic", amount: 2, unit: "cloves" },
      ];
      if (idx === 1) return [
        { name: "Chicken thighs", amount: 200, unit: "g" },
        { name: "Broccoli", amount: 120, unit: "g" },
        { name: "Olive oil", amount: 15, unit: "ml" },
        { name: "Garlic", amount: 2, unit: "cloves" },
      ];
      return [
        { name: "Beef steak", amount: 200, unit: "g" },
        { name: "Spinach", amount: 80, unit: "g" },
        { name: "Mushrooms", amount: 100, unit: "g" },
        { name: "Butter", amount: 15, unit: "g" },
      ];
    }
    if (isVegan) {
      if (idx === 0) return [
        { name: "Tofu", amount: 200, unit: "g" },
        { name: "Sweet potato", amount: 150, unit: "g" },
        { name: "Spinach", amount: 80, unit: "g" },
        { name: "Coconut oil", amount: 10, unit: "ml" },
      ];
      if (idx === 1) return [
        { name: "Chickpeas", amount: 150, unit: "g" },
        { name: "Brown rice", amount: 100, unit: "g" },
        { name: "Roasted vegetables", amount: 150, unit: "g" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
      return [
        { name: "Tempeh", amount: 180, unit: "g" },
        { name: "Quinoa", amount: 80, unit: "g" },
        { name: "Stir-fry vegetables", amount: 150, unit: "g" },
        { name: "Soy sauce", amount: 10, unit: "ml" },
      ];
    }
    if (isBulk) {
      if (idx === 0) return [
        { name: "Beef mince (lean)", amount: 200, unit: "g" },
        { name: "Pasta", amount: 120, unit: "g" },
        { name: "Tomato passata", amount: 150, unit: "ml" },
        { name: "Parmesan", amount: 20, unit: "g" },
      ];
      if (idx === 1) return [
        { name: "Chicken breast", amount: 220, unit: "g" },
        { name: "White rice", amount: 150, unit: "g" },
        { name: "Broccoli", amount: 100, unit: "g" },
        { name: "Olive oil", amount: 15, unit: "ml" },
      ];
      return [
        { name: "Salmon fillet", amount: 200, unit: "g" },
        { name: "Sweet potato", amount: 180, unit: "g" },
        { name: "Green beans", amount: 100, unit: "g" },
        { name: "Olive oil", amount: 10, unit: "ml" },
      ];
    }
    if (isCut) {
      if (idx === 0) return [
        { name: "White fish fillet", amount: 180, unit: "g" },
        { name: "Zucchini", amount: 150, unit: "g" },
        { name: "Cherry tomatoes", amount: 80, unit: "g" },
        { name: "Olive oil", amount: 8, unit: "ml" },
      ];
      if (idx === 1) return [
        { name: "Chicken breast", amount: 160, unit: "g" },
        { name: "Mixed salad leaves", amount: 80, unit: "g" },
        { name: "Broccoli", amount: 120, unit: "g" },
        { name: "Olive oil", amount: 8, unit: "ml" },
      ];
      return [
        { name: "Prawns", amount: 180, unit: "g" },
        { name: "Stir-fry vegetables", amount: 150, unit: "g" },
        { name: "Brown rice", amount: 80, unit: "g" },
        { name: "Soy sauce", amount: 10, unit: "ml" },
      ];
    }
    if (idx === 0) return [
      { name: "Salmon fillet", amount: 180, unit: "g" },
      { name: "Sweet potato", amount: 130, unit: "g" },
      { name: "Green beans", amount: 100, unit: "g" },
      { name: "Olive oil", amount: 10, unit: "ml" },
    ];
    if (idx === 1) return [
      { name: "Chicken breast", amount: 180, unit: "g" },
      { name: "Brown rice", amount: 100, unit: "g" },
      { name: "Roasted vegetables", amount: 150, unit: "g" },
      { name: "Olive oil", amount: 10, unit: "ml" },
    ];
    return [
      { name: "Beef mince (lean)", amount: 160, unit: "g" },
      { name: "Pasta", amount: 100, unit: "g" },
      { name: "Tomato passata", amount: 150, unit: "ml" },
      { name: "Spinach", amount: 40, unit: "g" },
    ];
  }

  // Snack
  if (isKeto) {
    if (idx === 0) return [
      { name: "Almonds", amount: 30, unit: "g" },
      { name: "Cheddar cheese", amount: 30, unit: "g" },
    ];
    if (idx === 1) return [
      { name: "Boiled eggs", amount: 2, unit: "whole" },
      { name: "Cucumber", amount: 80, unit: "g" },
    ];
    return [
      { name: "Macadamia nuts", amount: 30, unit: "g" },
      { name: "Deli turkey", amount: 60, unit: "g" },
    ];
  }
  if (isVegan) {
    if (idx === 0) return [
      { name: "Rice cakes", amount: 2, unit: "whole" },
      { name: "Peanut butter", amount: 20, unit: "g" },
    ];
    if (idx === 1) return [
      { name: "Edamame", amount: 100, unit: "g" },
      { name: "Mixed nuts", amount: 20, unit: "g" },
    ];
    return [
      { name: "Apple", amount: 1, unit: "whole" },
      { name: "Almond butter", amount: 20, unit: "g" },
    ];
  }
  if (isBulk) {
    if (idx === 0) return [
      { name: "Greek yogurt (full fat)", amount: 200, unit: "g" },
      { name: "Banana", amount: 1, unit: "whole" },
      { name: "Honey", amount: 10, unit: "g" },
    ];
    if (idx === 1) return [
      { name: "Whey protein", amount: 30, unit: "g" },
      { name: "Oat cakes", amount: 3, unit: "whole" },
      { name: "Peanut butter", amount: 20, unit: "g" },
    ];
    return [
      { name: "Cottage cheese", amount: 200, unit: "g" },
      { name: "Mixed berries", amount: 80, unit: "g" },
      { name: "Walnuts", amount: 20, unit: "g" },
    ];
  }
  if (idx === 0) return [
    { name: "Greek yogurt", amount: 150, unit: "g" },
    { name: "Mixed nuts", amount: 25, unit: "g" },
  ];
  if (idx === 1) return [
    { name: "Boiled eggs", amount: 2, unit: "whole" },
    { name: "Oat cakes", amount: 2, unit: "whole" },
  ];
  return [
    { name: "Apple", amount: 1, unit: "whole" },
    { name: "Peanut butter", amount: 20, unit: "g" },
  ];
}

function guessShopping(name) {
  const value = String(name || "").toLowerCase();
  if (
    /chicken|beef|tuna|salmon|egg|whey|protein|turkey|mince|steak|tofu|lamb|pork|fish/.test(
      value
    )
  )
    return "protein";
  if (
    /broccoli|spinach|kale|carrot|tomato|lettuce|cucumber|onion|garlic|pepper|zucchini|mushroom|apple|banana|berry|fruit|veg|salad|beans|asparagus|lemon/.test(
      value
    )
  )
    return "produce";
  if (/milk|cheese|yogurt|butter|cream|cottage|feta/.test(value))
    return "dairy";
  if (/rice|bread|pasta|oat|potato|quinoa|wrap|tortilla|cereal|flour/.test(value))
    return "carbs";
  if (/nut|almond|cashew|peanut|bar|cracker|chip|seed/.test(value))
    return "snacks";
  return "other";
}

function formatShoppingText(name, amount, unit) {
  const rounded = Math.ceil(Number(amount) || 0);

  if (unit === "whole" || unit === "cloves") {
    return `${name} (${rounded}×)`;
  }

  return `${name} (${rounded}${unit || ""})`;
}

async function generateShoppingListFromPlan(plan, days = 7) {
  const meals = Array.isArray(plan?.meals) ? plan.meals : [];
  const goal = plan?.meta?.goal || "";
  const dietStyle = plan?.meta?.dietStyle || "";
  const map = {};

  meals.forEach((meal) => {
    const options = Array.isArray(meal?.options) ? meal.options : [];
    const selectedIndex = clamp(
      n(meal?.selectedOptionIndex, 0),
      0,
      Math.max(0, options.length - 1)
    );
    const selectedOption = options[selectedIndex];

    const foods =
      (Array.isArray(selectedOption?.items) && selectedOption.items.length
        ? selectedOption.items
        : Array.isArray(meal?.items) && meal.items.length
        ? meal.items
        : getMealFoods(meal?.label, goal, dietStyle)) || [];

    foods.forEach((food) => {
      const name = cleanText(food?.name);
      if (!name) return;

      const amount = n(food?.amount, 1) * days;
      const unit = cleanText(food?.unit, "each");
      const key = name.toLowerCase();

      if (!map[key]) {
        map[key] = { name, unit, totalAmount: amount };
      } else {
        map[key].totalAmount += amount;
      }
    });
  });

  const shoppingItems = Object.values(map).map((food) => ({
    id: `shop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text: formatShoppingText(food.name, food.totalAmount, food.unit),
    category: guessShopping(food.name),
    done: false,
    addedAt: new Date().toISOString(),
    source: "nutrition_plan",
  }));

  const existing = await loadShoppingItems();
  const kept = Array.isArray(existing)
    ? existing.filter((it) => it?.source !== "nutrition_plan")
    : [];

  const next = [...kept, ...shoppingItems];
  await saveShoppingItems(next);
  return next.length;
}

function buildNutritionPlanForStorage(
  engineResult,
  {
    goal = "",
    dietStyle = "Balanced",
    mealTiming = "Standard",
    mealSize = "Balanced",
    prepStyle = "Balanced",
    budget = "Moderate",
    allergies = "None",
    trainingDays = 4,
    sex = "Male",
    age = 28,
    weight = 80,
    height = 175,
    activity = "Moderate",
    aiBrief = "",
    aiSummary = "",
    aiPriorities = [],
    aiConstraints = [],
    aiWarnings = [],
    aiPlanDirection = null,
  } = {}
) {
  const calories = engineResult?.calories || 2000;
  const macros = {
    proteinG: n(engineResult?.macros?.proteinG, 150),
    carbsG: n(engineResult?.macros?.carbsG, 200),
    fatsG: n(engineResult?.macros?.fatsG, 65),
  };

  const mealCount =
    mealTiming === "3 Meals"
      ? 3
      : mealTiming === "5 Meals"
      ? 5
      : mealTiming === "4 Meals"
      ? 4
      : 4; // "Auto (4 meals)" or legacy "Standard" both default to 4

  const labels =
    mealCount === 3
      ? ["Breakfast", "Lunch", "Dinner"]
      : mealCount === 5
      ? ["Breakfast", "Snack 1", "Lunch", "Snack 2", "Dinner"]
      : ["Breakfast", "Lunch", "Snack", "Dinner"];

  const perMealCalories = Math.round(calories / mealCount);
  const perMealProtein = Math.round(macros.proteinG / mealCount);
  const perMealCarbs = Math.round(macros.carbsG / mealCount);
  const perMealFats = Math.round(macros.fatsG / mealCount);

  // Realistic calorie splits per meal label
  function getMealSplit(label) {
    const l = (label || "").toLowerCase();
    if (l.includes("breakfast")) return 0.25;
    if (l.includes("lunch")) return 0.30;
    if (l.includes("dinner")) return 0.35;
    if (l.includes("snack")) return 0.10;
    return 1 / mealCount;
  }

  const meals = labels.map((label, idx) => {
    const split = getMealSplit(label);
    const mealCal = Math.round(calories * split);
    const mealProtein = Math.round(macros.proteinG * split);
    const mealCarbs = Math.round(macros.carbsG * split);
    const mealFats = Math.round(macros.fatsG * split);

    const optionNames = getMealOptionNames(label, goal, dietStyle);

    const options = [0, 1, 2].map((optIdx) => ({
      id: `${slug(label)}_option_${optIdx + 1}`,
      name: optionNames[optIdx] || `${label} ${String.fromCharCode(65 + optIdx)}`,
      items: getMealFoods(label, goal, dietStyle, optIdx),
      calories: mealCal,
      macros: { proteinG: mealProtein, carbsG: mealCarbs, fatsG: mealFats },
    }));

    return {
      id: `${slug(label)}_${idx + 1}`,
      label,
      time:
        idx === 0
          ? "07:00"
          : idx === 1 && mealCount >= 4
          ? "12:00"
          : idx === mealCount - 1
          ? "19:00"
          : "15:30",
      options,
      selectedOptionIndex: 0,
      items: options[0].items,
      calories: options[0].calories,
      macros: options[0].macros,
    };
  });

  return {
    id: makeId("nutrition_plan"),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    calories,
    macros,
    waterTargetMl: 3000,
    meals,
    targets: {
      calories,
      waterTargetMl: 3000,
      macros,
    },
    meta: {
      goal,
      dietStyle,
      mealTiming,
      mealSize,
      prepStyle,
      budget,
      allergies,
      trainingDays,
      sex,
      age,
      weight,
      height,
      activity,
      engineVersion: cleanText(engineResult?.version, "7.0"),
      aiBrief,
      aiSummary,
      aiPriorities,
      aiConstraints,
      aiWarnings,
      aiPlanDirection,
    },
  };
}

function buildFallbackWorkoutPlan({
  goal,
  split,
  trainingDays,
  equipment,
  name,
  coachInsight,
}) {
  const days = normalizeTrainingDays(trainingDays);

  const templates = {
    "Full Body": [
      {
        label: "Full Body A",
        exercises: [
          makeEx("Squat", "Legs - Quads", [makeSet("6-8", 120), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Bench Press", "Chest", [makeSet("6-8", 120), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Lat Pulldown", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Romanian Deadlift", "Legs - Hamstrings", [makeSet("8-10", 105), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Cable Crunch", "Core", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
        ],
      },
      {
        label: "Full Body B",
        exercises: [
          makeEx("Leg Press", "Legs - Quads", [makeSet("8-10", 105), makeSet("10-12"), makeSet("12-15")]),
          makeEx("Incline Dumbbell Press", "Chest", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Seated Cable Row", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Dumbbell Shoulder Press", "Shoulders", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Hanging Knee Raise", "Core", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
        ],
      },
      {
        label: "Full Body C",
        exercises: [
          makeEx("Hack Squat", "Legs - Quads", [makeSet("8-10", 105), makeSet("10-12"), makeSet("12-15")]),
          makeEx("Machine Chest Press", "Chest", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Chest Supported Row", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Hamstring Curl", "Legs - Hamstrings", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Plank", "Core", [makeSet("45-60 sec", 45), makeSet("45-60 sec"), makeSet("60-75 sec")]),
        ],
      },
    ],
    "Upper / Lower": [
      {
        label: "Upper A",
        exercises: [
          makeEx("Bench Press", "Chest", [makeSet("6-8", 120), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Lat Pulldown", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Incline Dumbbell Press", "Chest", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Seated Row", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("12-15")]),
          makeEx("Lateral Raise", "Shoulders", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
          makeEx("Cable Triceps Pushdown", "Triceps", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Cable Curl", "Biceps", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
        ],
      },
      {
        label: "Lower A",
        exercises: [
          makeEx("Squat", "Legs - Quads", [makeSet("6-8", 120), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Romanian Deadlift", "Legs - Hamstrings", [makeSet("8-10", 105), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Leg Press", "Legs - Quads", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Hamstring Curl", "Legs - Hamstrings", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Calf Raise", "Legs - Calves", [makeSet("12-15", 45), makeSet("15-20"), makeSet("15-20")]),
          makeEx("Cable Crunch", "Core", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
        ],
      },
      {
        label: "Upper B",
        exercises: [
          makeEx("Overhead Press", "Shoulders", [makeSet("6-8", 105), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Chest Supported Row", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Machine Chest Press", "Chest", [makeSet("8-10"), makeSet("10-12"), makeSet("12-15")]),
          makeEx("Pull-Ups / Assisted Pull-Ups", "Back", [makeSet("6-8", 90), makeSet("8-10"), makeSet("8-10")]),
          makeEx("Rear Delt Fly", "Shoulders", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
          makeEx("Skull Crusher", "Triceps", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Hammer Curl", "Biceps", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
        ],
      },
      {
        label: "Lower B",
        exercises: [
          makeEx("Deadlift", "Legs - Hamstrings", [makeSet("4-6", 150), makeSet("5-6", 150), makeSet("6-8", 120)]),
          makeEx("Bulgarian Split Squat", "Legs - Quads", [makeSet("8-10", 75), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Hip Thrust", "Legs - Glutes", [makeSet("8-10", 90), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Leg Extension", "Legs - Quads", [makeSet("12-15"), makeSet("12-15"), makeSet("15-20")]),
          makeEx("Seated Calf Raise", "Legs - Calves", [makeSet("12-15", 45), makeSet("15-20"), makeSet("15-20")]),
          makeEx("Hanging Knee Raise", "Core", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
        ],
      },
    ],
    "Push / Pull / Legs": [
      {
        label: "Push",
        exercises: [
          makeEx("Bench Press", "Chest", [makeSet("6-8", 120), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Incline Dumbbell Press", "Chest", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Overhead Press", "Shoulders", [makeSet("6-8", 105), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Lateral Raise", "Shoulders", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
          makeEx("Cable Triceps Pushdown", "Triceps", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
        ],
      },
      {
        label: "Pull",
        exercises: [
          makeEx("Deadlift", "Back", [makeSet("4-6", 150), makeSet("5-6", 150), makeSet("6-8", 120)]),
          makeEx("Lat Pulldown", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Seated Row", "Back", [makeSet("8-10"), makeSet("10-12"), makeSet("12-15")]),
          makeEx("Rear Delt Fly", "Shoulders", [makeSet("12-15", 45), makeSet("12-15"), makeSet("15-20")]),
          makeEx("Cable Curl", "Biceps", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
        ],
      },
      {
        label: "Legs",
        exercises: [
          makeEx("Squat", "Legs - Quads", [makeSet("6-8", 120), makeSet("8-10"), makeSet("10-12")]),
          makeEx("Romanian Deadlift", "Legs - Hamstrings", [makeSet("8-10", 105), makeSet("10-12"), makeSet("10-12")]),
          makeEx("Leg Press", "Legs - Quads", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Hamstring Curl", "Legs - Hamstrings", [makeSet("10-12"), makeSet("12-15"), makeSet("12-15")]),
          makeEx("Calf Raise", "Legs - Calves", [makeSet("12-15", 45), makeSet("15-20"), makeSet("15-20")]),
        ],
      },
    ],
  };

  const splitKey = TRAINING_SPLITS.includes(split) ? split : "Upper / Lower";
  const base = templates[splitKey] || templates["Upper / Lower"];

  const sessionNotes = uniqueList([
    `Goal: ${goal} · Equipment: ${equipment}`,
    cleanText(coachInsight?.summary),
    ...(Array.isArray(coachInsight?.priorities) ? coachInsight.priorities : []),
  ]).join(" · ");

  const sessionOrder = Array.from({ length: days }).map((_, idx) => {
    const template = base[idx % base.length];
    return {
      id: `${slug(template.label)}_${idx + 1}`,
      label: template.label,
      weekday: [1, 2, 3, 4, 5, 6][idx % 6],
      time: "Anytime",
      exercises: template.exercises,
      notes: sessionNotes,
    };
  });

  return {
    id: makeId("workout_plan"),
    title: `${name || "Kirox"} · ${goal || "Training"} Plan`,
    planName: `${goal || "Training"} Plan`,
    splitStyle: splitKey,
    daysPerWeek: days,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sessions: sessionOrder,
    meta: {
      goal,
      split: splitKey,
      equipment,
      coachInsight,
    },
  };
}

function StepTitle({ title, subtitle }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginBottom: 18 }}>
      <Text style={{ color: theme.text, fontSize: 22, fontWeight: "900", marginBottom: 6 }}>{title}</Text>
      {!!subtitle ? <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 18 }}>{subtitle}</Text> : null}
    </View>
  );
}

function Label({ children }) {
  const { theme } = useTheme();
  return (
    <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 18, marginBottom: 8 }}>
      {children}
    </Text>
  );
}

function FieldInput({
  value,
  onChange,
  placeholder,
  keyboardType = "default",
  multiline = false,
}) {
  const { theme } = useTheme();
  return (
    <TextInput
      style={[{
        backgroundColor: theme.card,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
        color: theme.text,
        fontSize: 14,
        marginBottom: 4,
      }, multiline && { minHeight: 110 }]}
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={theme.muted}
      keyboardType={keyboardType}
      multiline={multiline}
      textAlignVertical={multiline ? "top" : "center"}
    />
  );
}

function Row({ children, wrap = false }) {
  const styles = useContext(StylesCtx);
  return <View style={[styles.row, wrap && styles.rowWrap]}>{children}</View>;
}

function Chip({ label, selected, onPress }) {
  const styles = useContext(StylesCtx);
  return (
    <TouchableOpacity
      style={[styles.chip, selected && styles.chipSelected]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function SummaryRow({ label, value }) {
  const styles = useContext(StylesCtx);
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

function LiveInsightCard({ title, lines }) {
  const styles = useContext(StylesCtx);
  if (!lines || !lines.length) return null;
  return (
    <View style={styles.liveInsightCard}>
      <Text style={styles.liveInsightTitle}>💡 {title}</Text>
      {lines.map((line, i) => (
        <Text key={i} style={styles.liveInsightLine}>· {line}</Text>
      ))}
    </View>
  );
}

function InsightSection({ title, items, tone = "default" }) {
  const styles = useContext(StylesCtx);
  const colors =
    tone === "warning"
      ? { border: "rgba(245,158,11,0.28)", bg: "rgba(245,158,11,0.10)", text: "#FBBF24" }
      : tone === "constraint"
      ? { border: "rgba(239,68,68,0.22)", bg: "rgba(239,68,68,0.10)", text: "#FCA5A5" }
      : { border: "rgba(59,130,246,0.22)", bg: "rgba(59,130,246,0.10)", text: "#BFDBFE" };

  if (!Array.isArray(items) || !items.length) return null;

  return (
    <View style={styles.insightBlock}>
      <Text style={styles.insightBlockTitle}>{title}</Text>
      <View style={styles.insightChipWrap}>
        {items.map((item, idx) => (
          <View
            key={`${title}_${idx}`}
            style={[
              styles.insightMiniChip,
              { borderColor: colors.border, backgroundColor: colors.bg },
            ]}
          >
            <Text style={[styles.insightMiniChipText, { color: colors.text }]}>
              {item}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export default function PlanSetupScreen({ mode = "combined", onDone, initialState = null, initialStep = null }) {
  const { theme } = useTheme();
  const BG = theme.bg, CARD = theme.card, CARD_2 = theme.cardInner, STROKE = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, ACCENT = theme.accent;
  const GREEN = theme.green, RED = theme.red, AMBER = theme.orange;

  const styles = useMemo(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: STROKE,
  },
  headerTitle: {
    color: TEXT,
    fontWeight: "900",
    fontSize: 16,
  },
  headerStep: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "700",
    marginTop: 1,
  },
  backBtn: { width: 60 },
  backText: {
    color: MUTED,
    fontWeight: "700",
  },

  progressWrap: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
  },
  progressDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: STROKE,
  },
  progressDotActive: {
    width: 24,
    backgroundColor: ACCENT,
  },
  progressDotDone: {
    backgroundColor: GREEN,
  },

  scroll: {
    padding: 20,
    paddingBottom: 40,
  },

  loadingWrap: {
    paddingTop: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    color: MUTED,
    marginTop: 12,
    fontSize: 14,
    fontWeight: "700",
  },

  stepTitle: {
    color: TEXT,
    fontSize: 22,
    fontWeight: "900",
    marginBottom: 6,
  },
  stepSub: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 18,
  },

  label: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 18,
    marginBottom: 8,
  },

  row: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 4,
  },
  rowWrap: {
    flexWrap: "wrap",
  },

  chip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
  },
  chipSelected: {
    borderColor: ACCENT,
    backgroundColor: "rgba(59,130,246,0.15)",
  },
  chipText: {
    color: MUTED,
    fontWeight: "700",
    fontSize: 13,
  },
  chipTextSelected: {
    color: TEXT,
  },

  input: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: TEXT,
    fontSize: 14,
    marginBottom: 4,
  },
  inputMulti: {
    minHeight: 110,
  },

  summaryCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 16,
    padding: 14,
    marginTop: 8,
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#142132",
  },
  summaryLabel: {
    color: MUTED,
    fontSize: 13,
    fontWeight: "700",
  },
  summaryValue: {
    color: TEXT,
    fontSize: 13,
    fontWeight: "800",
    maxWidth: "55%",
    textAlign: "right",
  },

  exampleCard: {
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 16,
    padding: 14,
    marginTop: 16,
  },
  exampleTitle: {
    color: TEXT,
    fontSize: 14,
    fontWeight: "900",
    marginBottom: 8,
  },
  exampleText: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 4,
  },

  insightCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 18,
    padding: 16,
    marginTop: 18,
  },
  insightTitle: {
    color: TEXT,
    fontSize: 16,
    fontWeight: "900",
    marginBottom: 8,
  },
  insightSummary: {
    color: "#BFDBFE",
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 12,
  },
  insightBlock: {
    marginTop: 12,
  },
  insightBlockTitle: {
    color: TEXT,
    fontSize: 13,
    fontWeight: "800",
    marginBottom: 8,
  },
  insightChipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  insightMiniChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  insightMiniChipText: {
    fontSize: 12,
    fontWeight: "800",
  },

  insightEmptyCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 16,
    padding: 16,
    marginTop: 18,
  },
  insightEmptyTitle: {
    color: TEXT,
    fontSize: 15,
    fontWeight: "800",
    marginBottom: 6,
  },
  insightEmptyText: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 18,
  },

  settingsMiniCard: {
    backgroundColor: CARD_2,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: STROKE,
    padding: 14,
    marginTop: 12,
  },
  settingsMiniTitle: {
    color: ACCENT,
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 6,
  },
  settingsMiniBody: {
    color: MUTED,
    fontSize: 12,
    lineHeight: 18,
  },

  error: {
    color: RED,
    fontSize: 13,
    marginTop: 12,
    textAlign: "center",
  },

  nextBtn: {
    backgroundColor: ACCENT,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 28,
  },
  nextBtnDisabled: {
    opacity: 0.5,
  },
  nextText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 16,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.85)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: CARD,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: STROKE,
    padding: 24,
    paddingBottom: 36,
  },
  modalTitle: {
    color: TEXT,
    fontSize: 22,
    fontWeight: "900",
    marginBottom: 8,
  },
  modalSub: {
    color: MUTED,
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 20,
    lineHeight: 20,
  },
  shopDayBtn: {
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 18,
    marginBottom: 10,
    minHeight: 72,
    justifyContent: "center",
  },
  shopDayBtnTitle: {
    color: TEXT,
    fontWeight: "900",
    fontSize: 17,
    marginBottom: 3,
  },
  shopDayBtnSub: {
    color: MUTED,
    fontWeight: "700",
    fontSize: 13,
  },
  skipShopBtn: {
    marginTop: 8,
    paddingVertical: 14,
    alignItems: "center",
  },
  skipShopText: {
    color: MUTED,
    fontWeight: "800",
    fontSize: 14,
  },

  editJumpBtn: {
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.35)",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: "rgba(59,130,246,0.10)",
  },
  editJumpText: {
    color: ACCENT,
    fontSize: 11,
    fontWeight: "800",
  },

  // Welcome step
  welcomeCard: {
    backgroundColor: "rgba(59,130,246,0.08)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.22)",
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
    marginTop: 4,
  },
  welcomeCardTitle: {
    color: "#EAF2FF",
    fontSize: 15,
    fontWeight: "900",
    marginBottom: 8,
  },
  welcomeCardText: {
    color: "#93C5FD",
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 12,
  },
  welcomePoints: { gap: 6 },
  welcomePoint: { color: "#CBD5E1", fontSize: 13, lineHeight: 20 },

  barrierGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 4,
  },
  barrierChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
  },
  barrierChipOn: {
    borderColor: ACCENT,
    backgroundColor: "rgba(59,130,246,0.15)",
  },
  barrierChipTxt: { color: MUTED, fontSize: 12, fontWeight: "700" },
  barrierChipTxtOn: { color: "#EAF2FF" },

  // Weight rate step
  tdeeCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    alignItems: "center",
  },
  tdeeLabel: { color: MUTED, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 },
  tdeeNum: { color: "#EAF2FF", fontSize: 28, fontWeight: "900" },
  tdeeSub: { color: MUTED, fontSize: 12, marginTop: 4, textAlign: "center" },

  rateCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
  },
  rateCardOn: {
    borderColor: ACCENT,
    backgroundColor: "rgba(59,130,246,0.1)",
  },
  rateCardTop: { flexDirection: "row", alignItems: "flex-start", marginBottom: 4 },
  rateLabel: { color: MUTED, fontSize: 13, fontWeight: "800" },
  rateKg: { color: "#EAF2FF", fontSize: 18, fontWeight: "900" },
  rateDeficit: { color: MUTED, fontSize: 12, fontWeight: "700", marginBottom: 6 },
  rateDesc: { color: MUTED, fontSize: 12, lineHeight: 18 },
  rateCheck: { color: ACCENT, fontSize: 18, fontWeight: "900", marginLeft: 8 },
  recBadge: {
    backgroundColor: "rgba(16,185,129,0.15)",
    borderWidth: 1,
    borderColor: "rgba(16,185,129,0.35)",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginRight: 6,
  },
  recBadgeTxt: { color: GREEN, fontSize: 11, fontWeight: "800" },

  // Supplements step
  supplementNote: {
    backgroundColor: "rgba(59,130,246,0.06)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.18)",
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
  },
  supplementNoteText: { color: "#93C5FD", fontSize: 12, lineHeight: 18 },

  // Habits step
  habitsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 4,
  },
  habitCard: {
    width: "47%",
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 14,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  habitIcon: { fontSize: 20 },
  habitName: { color: MUTED, fontSize: 12, fontWeight: "700", flex: 1 },
  habitCheck: { fontSize: 14, fontWeight: "900" },

  // Reminders step
  reminderToggleCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
    gap: 12,
  },
  reminderToggleTitle: { color: "#EAF2FF", fontSize: 15, fontWeight: "900", marginBottom: 3 },
  reminderToggleSub: { color: MUTED, fontSize: 12, lineHeight: 17 },
  reminderExamplesTitle: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  reminderExample: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    gap: 10,
  },
  reminderExampleIcon: { fontSize: 18 },
  reminderExampleText: { color: "#CBD5E1", fontSize: 12, lineHeight: 18, flex: 1 },

  // Goal detail step
  presetGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 4,
  },
  presetCard: {
    width: "47%",
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 14,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  presetCardOn: {
    borderColor: ACCENT,
    backgroundColor: "rgba(59,130,246,0.12)",
  },
  presetIcon: { fontSize: 20 },
  presetLabel: { color: MUTED, fontSize: 12, fontWeight: "700", flex: 1 },
  presetCheck: { color: ACCENT, fontSize: 14, fontWeight: "900" },

  pedCard: {
    marginTop: 16,
    backgroundColor: "rgba(245,158,11,0.07)",
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.25)",
    borderRadius: 16,
    padding: 16,
  },
  pedTitle: {
    color: AMBER,
    fontSize: 13,
    fontWeight: "900",
    marginBottom: 8,
  },
  pedText: {
    color: "#FDE68A",
    fontSize: 12,
    lineHeight: 19,
  },
  liveInsightCard: {
    marginTop: 20,
    backgroundColor: "rgba(59,130,246,0.08)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.22)",
    borderRadius: 14,
    padding: 14,
  },
  liveInsightTitle: {
    color: ACCENT,
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  liveInsightLine: {
    color: TEXT,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 4,
  },
}), [theme]);

  const nutritionOnly = mode === "nutrition";
  const steps = nutritionOnly ? STEPS_NUTRITION : STEPS_COMBINED;

  const [stepIndex, setStepIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadingSetup, setLoadingSetup] = useState(true);
  const [error, setError] = useState("");

  const [userName, setUserName] = useState("");
  const [authEmail, setAuthEmail] = useState("");

  const [goal, setGoal] = useState("Build muscle");
  const [sex, setSex] = useState("Male");
  const [age, setAge] = useState("28");
  const [height, setHeight] = useState("175");
  const [weight, setWeight] = useState("80");
  const [activity, setActivity] = useState("Moderate");

  // SMART goal fields
  const [targetWeight, setTargetWeight] = useState("");
  const [timeframeWeeks, setTimeframeWeeks] = useState("");
  const [pregnancyTrimester, setPregnancyTrimester] = useState("2");

  const [trainingDays, setTrainingDays] = useState("4");
  const [split, setSplit] = useState("Upper / Lower");
  const [equipment, setEquipment] = useState("Full gym");
  const [oneRepMaxes, setOneRepMaxes] = useState({ bench: "", squat: "", deadlift: "", ohp: "", row: "" });

  const [dietStyle, setDietStyle] = useState("Balanced");
  const [mealTiming, setMealTiming] = useState("Standard");
  const [mealSize, setMealSize] = useState("Balanced");
  const [prepStyle, setPrepStyle] = useState("Balanced");
  const [budget, setBudget] = useState("Moderate");
  const [allergies, setAllergies] = useState("");

  const [aiBrief, setAiBrief] = useState("");

  const [specificGoalPreset, setSpecificGoalPreset] = useState("general");
  const [specificGoalText, setSpecificGoalText] = useState("");

  const [barriers, setBarriers] = useState([]);
  const [lossRateKg, setLossRateKg] = useState("0.5");
  const [weightLossMeds, setWeightLossMeds] = useState([]);
  const [otherSupplements, setOtherSupplements] = useState([]);
  const [habitsToAdd, setHabitsToAdd] = useState([]);
  const [customHabits, setCustomHabits] = useState([]);
  const [customHabitInput, setCustomHabitInput] = useState("");
  const [remindersEnabled, setRemindersEnabled] = useState(true);
  const [bodyScan, setBodyScan] = useState({ front: null, side: null, back: null, completedAt: null });

  const [pendingPlan, setPendingPlan] = useState(null);
  const [shopModalOpen, setShopModalOpen] = useState(false);
  const [shopBusyDays, setShopBusyDays] = useState(0);
  const prefillAppliedRef = useRef(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const e = data?.user?.email || "";
      if (e) {
        setAuthEmail(e);
        setUserName((prev) => prev || nameFromEmail(e));
      }
    });
  }, []);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const saved = await loadPlanSetup();

        if (!alive) return;

        if (saved) {
          setGoal(cleanText(saved.goal, "Build muscle"));
          setSex(cleanText(saved.sex, "Male"));
          setAge(String(saved.age ?? "28"));
          setHeight(String(saved.height ?? "175"));
          setWeight(String(saved.weight ?? "80"));
          setActivity(cleanText(saved.activity, "Moderate"));
          setTrainingDays(String(saved.trainingDays ?? "4"));
          setSplit(cleanText(saved.split, "Upper / Lower"));
          setEquipment(cleanText(saved.equipment, "Full gym"));
          setDietStyle(cleanText(saved.dietStyle, "Balanced"));
          setMealTiming(cleanText(saved.mealTiming, "Standard"));
          setMealSize(cleanText(saved.mealSize, "Balanced"));
          setPrepStyle(cleanText(saved.prepStyle, "Balanced"));
          setBudget(cleanText(saved.budget, "Moderate"));
          setAllergies(cleanText(saved.allergies, ""));
          setAiBrief(cleanText(saved.aiBrief, ""));
          if (saved.targetWeight) setTargetWeight(String(saved.targetWeight));
          if (saved.timeframeWeeks) setTimeframeWeeks(String(saved.timeframeWeeks));
          if (saved.pregnancyTrimester) setPregnancyTrimester(String(saved.pregnancyTrimester));
          if (saved.specificGoalPreset) setSpecificGoalPreset(saved.specificGoalPreset);
          if (saved.specificGoalText) setSpecificGoalText(saved.specificGoalText);
          if (Array.isArray(saved.barriers)) setBarriers(saved.barriers);
          if (saved.lossRateKg) setLossRateKg(String(saved.lossRateKg));
          if (Array.isArray(saved.weightLossMeds)) setWeightLossMeds(saved.weightLossMeds);
          if (Array.isArray(saved.otherSupplements)) setOtherSupplements(saved.otherSupplements);
          if (Array.isArray(saved.habitsToAdd)) setHabitsToAdd(saved.habitsToAdd);
          if (typeof saved.remindersEnabled === "boolean") setRemindersEnabled(saved.remindersEnabled);
          if (saved.oneRepMaxes && typeof saved.oneRepMaxes === "object") setOneRepMaxes({ bench: "", squat: "", deadlift: "", ohp: "", row: "", ...saved.oneRepMaxes });
          if (saved.bodyScan && typeof saved.bodyScan === "object") setBodyScan({ front: null, side: null, back: null, completedAt: null, ...saved.bodyScan });
        }
      } catch (e) {
        console.log("PlanSetup loadPlanSetup failed", e?.message || e);
      } finally {
        if (alive) setLoadingSetup(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (loadingSetup || prefillAppliedRef.current || !initialState || typeof initialState !== 'object') return;

    prefillAppliedRef.current = true;

    if (initialState.userName) setUserName(String(initialState.userName));
    if (initialState.authEmail) setAuthEmail(String(initialState.authEmail));
    if (initialState.goal) setGoal(cleanText(initialState.goal, "Build muscle"));
    if (initialState.sex) setSex(cleanText(initialState.sex, "Male"));
    if (initialState.age != null) setAge(String(initialState.age));
    if (initialState.height != null) setHeight(String(initialState.height));
    if (initialState.weight != null) setWeight(String(initialState.weight));
    if (initialState.activity) setActivity(cleanText(initialState.activity, "Moderate"));
    if (initialState.trainingDays != null) setTrainingDays(String(initialState.trainingDays));
    if (initialState.split) setSplit(cleanText(initialState.split, "Upper / Lower"));
    if (initialState.equipment) setEquipment(cleanText(initialState.equipment, "Full gym"));
    if (initialState.dietStyle) setDietStyle(cleanText(initialState.dietStyle, "Balanced"));
    if (initialState.mealTiming) setMealTiming(cleanText(initialState.mealTiming, "Standard"));
    if (initialState.mealSize) setMealSize(cleanText(initialState.mealSize, "Balanced"));
    if (initialState.prepStyle) setPrepStyle(cleanText(initialState.prepStyle, "Balanced"));
    if (initialState.budget) setBudget(cleanText(initialState.budget, "Moderate"));
    if (initialState.allergies != null) setAllergies(cleanText(initialState.allergies, ""));
    if (initialState.aiBrief != null) setAiBrief(cleanText(initialState.aiBrief, ""));
    if (initialState.targetWeight != null) setTargetWeight(String(initialState.targetWeight));
    if (initialState.timeframeWeeks != null) setTimeframeWeeks(String(initialState.timeframeWeeks));
    if (initialState.pregnancyTrimester != null) setPregnancyTrimester(String(initialState.pregnancyTrimester));
    if (initialState.specificGoalPreset) setSpecificGoalPreset(String(initialState.specificGoalPreset));
    if (initialState.specificGoalText != null) setSpecificGoalText(cleanText(initialState.specificGoalText));
    if (Array.isArray(initialState.barriers)) setBarriers(initialState.barriers.filter(Boolean));
    if (initialState.lossRateKg != null) setLossRateKg(String(initialState.lossRateKg));
    if (Array.isArray(initialState.weightLossMeds)) setWeightLossMeds(initialState.weightLossMeds);
    if (Array.isArray(initialState.otherSupplements)) setOtherSupplements(initialState.otherSupplements);
    if (Array.isArray(initialState.habitsToAdd)) setHabitsToAdd(initialState.habitsToAdd);
    if (typeof initialState.remindersEnabled === 'boolean') setRemindersEnabled(initialState.remindersEnabled);
    if (initialState.oneRepMaxes && typeof initialState.oneRepMaxes === 'object') {
      setOneRepMaxes({ bench: "", squat: "", deadlift: "", ohp: "", row: "", ...initialState.oneRepMaxes });
    }
    if (initialState.bodyScan && typeof initialState.bodyScan === 'object') {
      setBodyScan({ front: null, side: null, back: null, completedAt: null, ...initialState.bodyScan });
    }

    if (initialStep) {
      const idx = steps.indexOf(initialStep);
      if (idx >= 0) setStepIndex(idx);
    }
  }, [initialState, initialStep, loadingSetup, steps]);

  const coachInsight = useMemo(
    () =>
      buildCoachInsight({
        goal,
        trainingDays,
        split,
        equipment,
        dietStyle,
        mealTiming,
        prepStyle,
        budget,
        allergies,
        aiBrief: goal === "Pregnancy"
          ? `${cleanText(aiBrief)} Pregnancy ${pregnancyTrimester === "1" ? "1st" : pregnancyTrimester === "3" ? "3rd" : "2nd"} trimester. Low-impact prenatal training. High folate, iron, calcium, DHA. Avoid raw fish, undercooked meat, alcohol, soft cheeses.`
          : aiBrief,
        nutritionOnly,
      }),
    [
      goal,
      trainingDays,
      split,
      equipment,
      dietStyle,
      mealTiming,
      prepStyle,
      budget,
      allergies,
      aiBrief,
      pregnancyTrimester,
      nutritionOnly,
    ]
  );

  const isLast = stepIndex === steps.length - 1;
  const currentStep = steps[stepIndex];

  const headerTitle = useMemo(() => {
    return nutritionOnly ? "Nutrition Setup" : "Plan Setup";
  }, [nutritionOnly]);

  const validateStep = () => {
    if (currentStep === "body") {
      if (!n(age) || !n(height) || !n(weight)) {
        setError("Please enter age, height, and weight.");
        return false;
      }
    }

    if (currentStep === "training" && !nutritionOnly) {
      if (!n(trainingDays)) {
        setError("Please choose training days.");
        return false;
      }
    }

    setError("");
    return true;
  };

  const saveCurrentSetup = async () => {
    const payload = {
      goal,
      sex,
      age: n(age, 28),
      height: n(height, 175),
      weight: n(weight, 80),
      activity,
      trainingDays: normalizeTrainingDays(trainingDays),
      split,
      equipment,
      dietStyle,
      mealTiming,
      mealSize,
      prepStyle,
      budget,
      allergies: cleanText(allergies, "None"),
      aiBrief: [cleanText(specificGoalText), cleanText(aiBrief)].filter(Boolean).join(" "),
      aiSummary: cleanText(coachInsight.summary),
      aiPriorities: coachInsight.priorities,
      aiConstraints: coachInsight.constraints,
      aiWarnings: coachInsight.warnings,
      aiPlanDirection: coachInsight.planDirection,
      // SMART goal fields
      targetWeight: n(targetWeight, 0) || null,
      timeframeWeeks: n(timeframeWeeks, 0) || null,
      pregnancyTrimester: goal === "Pregnancy" ? n(pregnancyTrimester, 2) : null,
      // new onboarding fields
      specificGoalPreset,
      specificGoalText: cleanText(specificGoalText),
      barriers,
      lossRateKg,
      weightLossMeds,
      otherSupplements,
      habitsToAdd,
      remindersEnabled,
      oneRepMaxes,
      bodyScan,
      updatedAt: new Date().toISOString(),
    };

    await savePlanSetup(payload);

    const resolvedName = userName.trim() || nameFromEmail(authEmail) || "Kirox User";
    await saveUserProfile({ name: resolvedName, email: authEmail || undefined, updatedAt: new Date().toISOString() }, { syncCloud: true });

    return payload;
  };

  const handleShoppingChoice = async (days) => {
    try {
      setShopBusyDays(days);

      if (days > 0 && pendingPlan) {
        const count = await generateShoppingListFromPlan(pendingPlan, days);
        setShopModalOpen(false);
        onDone?.({
          ok: true,
          nutritionPlan: pendingPlan,
          shoppingItemsAdded: count,
        });
        return;
      }

      setShopModalOpen(false);
      onDone?.({
        ok: true,
        nutritionPlan: pendingPlan,
        shoppingItemsAdded: 0,
      });
    } catch (e) {
      setError(String(e?.message || e || "Could not generate shopping list."));
    } finally {
      setShopBusyDays(0);
    }
  };

  const handleFinish = async () => {
    try {
      setBusy(true);
      setError("");

      const savedSetup = await saveCurrentSetup();
      const profile = await loadUserProfile({ preferCloud: true });
      const personName = cleanText(profile?.name, "Kirox User");

      let savedWorkoutPlan = null;

      if (!nutritionOnly) {
        try {
          const [workoutLog, trainerMemory] = await Promise.all([
            loadWorkoutLog().catch(() => []),
            buildAITrainerMemoryContext().catch(() => ""),
          ]);
          const recentTraining = (Array.isArray(workoutLog) ? workoutLog : []).slice(0, 8).map((entry) => {
            const exercises = entry?.session?.exercises || [];
            const doneSets = Object.values(entry?.done || {}).reduce(
              (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
              0
            );
            return {
              title: entry?.title || entry?.session?.label || "Workout",
              dateKey: entry?.dateKey || "",
              exercises: exercises.map((ex) => ex.name).filter(Boolean).slice(0, 8),
              doneSets,
              prs: Array.isArray(entry?.prs) ? entry.prs.slice(0, 4) : [],
              coachSummary: entry?.coachSummary || "",
            };
          });

          const aiPayload = {
            name: personName,
            goal: savedSetup.goal,
            sex: savedSetup.sex,
            age: savedSetup.age,
            height: savedSetup.height,
            weight: savedSetup.weight,
            activity: savedSetup.activity,
            trainingDays: savedSetup.trainingDays,
            split: savedSetup.split,
            equipment: savedSetup.equipment,
            injuries: savedSetup.injuries || savedSetup.injuryNotes || "None",
            experience: savedSetup.experience || "",
            coachBrief: savedSetup.aiBrief,
            coachSummary: savedSetup.aiSummary,
            coachPriorities: savedSetup.aiPriorities,
            coachConstraints: savedSetup.aiConstraints,
            coachWarnings: savedSetup.aiWarnings,
            coachPlanDirection: savedSetup.aiPlanDirection,
            oneRepMaxes: savedSetup.oneRepMaxes || {},
            recentTraining,
            trainerMemory,
            qualityStandard: "High-value personal trainer plan. No generic filler. Seed realistic working weights when history exists.",
          };

          const aiPlan = await generateWorkout(aiPayload);

          if (aiPlan && typeof aiPlan === "object") {
            savedWorkoutPlan = await saveWorkoutPlan({
              ...aiPlan,
              updatedAt: new Date().toISOString(),
              meta: {
                ...(aiPlan.meta || {}),
                coachBrief: savedSetup.aiBrief,
                coachSummary: savedSetup.aiSummary,
                coachPriorities: savedSetup.aiPriorities,
                coachConstraints: savedSetup.aiConstraints,
                coachWarnings: savedSetup.aiWarnings,
                coachPlanDirection: savedSetup.aiPlanDirection,
              },
            });
          } else {
            throw new Error("AI workout response was empty.");
          }
        } catch (e) {
          console.log("Workout AI failed, using fallback plan", e?.message || e);

          const fallbackPlan = buildFallbackWorkoutPlan({
            goal: savedSetup.goal,
            split: savedSetup.split,
            trainingDays: savedSetup.trainingDays,
            equipment: savedSetup.equipment,
            name: personName,
            coachInsight,
          });

          savedWorkoutPlan = await saveWorkoutPlan(fallbackPlan);
        }
      }

      const nutritionEngineResult = generateNutritionPlan({
        sex: savedSetup.sex,
        age: savedSetup.age,
        weightKg: savedSetup.weight,
        heightCm: savedSetup.height,
        activity: savedSetup.activity,
        goal: savedSetup.goal,
        trainingDays: savedSetup.trainingDays,
        dietStyle: savedSetup.dietStyle,
        pregnancyTrimester: savedSetup.pregnancyTrimester,
      });

      // Override calorie deficit based on user-chosen loss rate
      if (savedSetup.goal === "Fat loss" && savedSetup.lossRateKg) {
        const deficitMap = { "0.25": 275, "0.5": 550, "1.0": 1100 };
        const chosenDeficit = deficitMap[savedSetup.lossRateKg];
        if (chosenDeficit != null) {
          const bmr = calcBMR({ sex: savedSetup.sex, age: savedSetup.age, height: savedSetup.height, weight: savedSetup.weight });
          const mult = ACTIVITY_MULTIPLIERS[savedSetup.activity] || 1.55;
          const tdee = Math.round(bmr * mult);
          nutritionEngineResult.calories = Math.max(1400, tdee - chosenDeficit);
        }
      }

      // Auto-add selected habits
      if (savedSetup.habitsToAdd && savedSetup.habitsToAdd.length > 0) {
        try {
          const existing = await loadHabits();
          const existingNames = new Set((existing || []).map((h) => String(h.name || "").toLowerCase()));
          for (const habitName of savedSetup.habitsToAdd) {
            if (!existingNames.has(String(habitName).toLowerCase())) {
              const match = SUGGESTED_HABITS.find((h) => h.name === habitName);
              await addHabit({ name: habitName, icon: match?.icon || "🎯", color: match?.color || "#60a5fa" });
            }
          }
        } catch (e) {
          console.log("Failed to auto-add habits", e?.message || e);
        }
      }

      // Save reminders preference
      try {
        await AsyncStorage.setItem(REMINDERS_PREF_KEY, JSON.stringify(savedSetup.remindersEnabled));
      } catch (e) {
        console.log("Failed to save reminders pref", e?.message || e);
      }

      const nutritionPlan = buildNutritionPlanForStorage(nutritionEngineResult, {
        goal: savedSetup.goal,
        dietStyle: savedSetup.dietStyle,
        mealTiming: savedSetup.mealTiming,
        mealSize: savedSetup.mealSize,
        prepStyle: savedSetup.prepStyle,
        budget: savedSetup.budget,
        allergies: savedSetup.allergies,
        trainingDays: savedSetup.trainingDays,
        sex: savedSetup.sex,
        age: savedSetup.age,
        weight: savedSetup.weight,
        height: savedSetup.height,
        activity: savedSetup.activity,
        aiBrief: savedSetup.aiBrief,
        aiSummary: savedSetup.aiSummary,
        aiPriorities: savedSetup.aiPriorities,
        aiConstraints: savedSetup.aiConstraints,
        aiWarnings: savedSetup.aiWarnings,
        aiPlanDirection: savedSetup.aiPlanDirection,
      });

      const nutritionResult = await saveNutritionPlan(nutritionPlan);
      const finalNutritionPlan = nutritionResult?.plan || nutritionPlan;

      setPendingPlan(finalNutritionPlan);
      setShopModalOpen(true);

      if (nutritionOnly && !savedWorkoutPlan) {
        return;
      }
    } catch (e) {
      setError(String(e?.message || e || "Could not build plan."));
    } finally {
      setBusy(false);
    }
  };

  const goNext = async () => {
    if (!validateStep()) return;

    if (isLast) {
      await handleFinish();
      return;
    }

    const nextIdx = stepIndex + 1;
    const nextStep = steps[nextIdx];
    if (nextStep === "weightrate" && goal !== "Fat loss") {
      setStepIndex(Math.min(nextIdx + 1, steps.length - 1));
    } else {
      setStepIndex(nextIdx);
    }
  };

  const goBack = () => {
    if (stepIndex === 0) {
      onDone?.({ ok: false, reason: "cancelled" });
      return;
    }

    const prevIdx = stepIndex - 1;
    const prevStep = steps[prevIdx];
    if (prevStep === "weightrate" && goal !== "Fat loss") {
      setStepIndex(Math.max(prevIdx - 1, 0));
    } else {
      setStepIndex(prevIdx);
    }
  };

  const renderStep = () => {
    const stepInsight = buildStepInsight({
      step: currentStep,
      goal, sex, age, height, weight, activity, trainingDays, dietStyle,
      targetWeight, timeframeWeeks, pregnancyTrimester,
    });

    if (currentStep === "welcome") {
      const toggleBarrier = (b) => setBarriers((prev) =>
        prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]
      );
      return (
        <>
          <StepTitle
            title="What's held you back?"
            subtitle="Be honest — Kirox uses this to make sure it actually works for you this time."
          />

          <Label>What should Kirox call you?</Label>
          <FieldInput
            value={userName}
            onChange={setUserName}
            placeholder="Your name"
          />

          <View style={styles.welcomeCard}>
            <Text style={styles.welcomeCardTitle}>⚡ Your AI-powered Personal OS</Text>
            <Text style={styles.welcomeCardText}>
              Most apps just track things. Kirox is your Personal Operating System — it turns your goals into a real plan, your plan into daily actions, and your actions into visible results.
            </Text>
            <View style={styles.welcomePoints}>
              <Text style={styles.welcomePoint}>🎯 Goals → personalised plan built in minutes</Text>
              <Text style={styles.welcomePoint}>📋 Plan → daily actions, workouts, and meals</Text>
              <Text style={styles.welcomePoint}>📈 Actions → tracked results and coach feedback</Text>
              <Text style={styles.welcomePoint}>🔄 Results → plan adapts so progress never stalls</Text>
            </View>
          </View>

          <Label>What stopped you before? (select all that apply)</Label>
          <View style={styles.barrierGrid}>
            {BARRIERS_OPTIONS.map((b) => {
              const on = barriers.includes(b);
              return (
                <TouchableOpacity
                  key={b}
                  style={[styles.barrierChip, on && styles.barrierChipOn]}
                  onPress={() => toggleBarrier(b)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.barrierChipTxt, on && styles.barrierChipTxtOn]}>{b}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      );
    }

    if (currentStep === "weightrate") {
      if (goal !== "Fat loss") {
        return (
          <>
            <StepTitle
              title="Weight loss rate"
              subtitle="Not applicable to your current goal — tap Next to continue."
            />
          </>
        );
      }
      const bmr = calcBMR({ sex, age, height, weight });
      const mult = ACTIVITY_MULTIPLIERS[activity] || 1.55;
      const tdee = Math.round(bmr * mult);
      return (
        <>
          <StepTitle
            title="How fast do you want to lose?"
            subtitle="Pick a pace that suits your lifestyle. Slower = easier to maintain."
          />

          <View style={styles.tdeeCard}>
            <Text style={styles.tdeeLabel}>Your estimated TDEE</Text>
            <Text style={styles.tdeeNum}>{tdee} kcal/day</Text>
            <Text style={styles.tdeeSub}>Total daily energy expenditure at your activity level.</Text>
          </View>

          {WEIGHT_LOSS_RATES.map((rate) => {
            const on = lossRateKg === rate.id;
            const targetCal = Math.max(1400, tdee - parseInt(rate.deficit));
            return (
              <TouchableOpacity
                key={rate.id}
                style={[styles.rateCard, on && styles.rateCardOn]}
                onPress={() => setLossRateKg(rate.id)}
                activeOpacity={0.85}
              >
                <View style={styles.rateCardTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rateLabel, on && { color: "#EAF2FF" }]}>{rate.label}</Text>
                    <Text style={[styles.rateKg, on && { color: ACCENT }]}>{rate.kg}</Text>
                  </View>
                  {rate.rec && (
                    <View style={styles.recBadge}>
                      <Text style={styles.recBadgeTxt}>★ Recommended</Text>
                    </View>
                  )}
                  {on && <Text style={styles.rateCheck}>✓</Text>}
                </View>
                <Text style={[styles.rateDeficit, on && { color: "#93C5FD" }]}>{rate.deficit} → ~{Math.max(1400, tdee - (rate.id === "0.25" ? 275 : rate.id === "0.5" ? 550 : 1100))} kcal/day target</Text>
                <Text style={[styles.rateDesc, on && { color: "#CBD5E1" }]}>{rate.desc}</Text>
              </TouchableOpacity>
            );
          })}
        </>
      );
    }

    if (currentStep === "supplements") {
      const toggleMed = (v) => setWeightLossMeds((prev) =>
        prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v]
      );
      const toggleSup = (v) => setOtherSupplements((prev) =>
        prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v]
      );
      return (
        <>
          <StepTitle
            title="Medications & supplements"
            subtitle="This helps Kirox calibrate your calorie and nutrition targets accurately."
          />

          <Label>Weight loss medication (if any)</Label>
          <View style={styles.barrierGrid}>
            {WEIGHT_LOSS_MEDS.map((v) => {
              const on = weightLossMeds.includes(v);
              return (
                <TouchableOpacity
                  key={v}
                  style={[styles.barrierChip, on && styles.barrierChipOn]}
                  onPress={() => toggleMed(v)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.barrierChipTxt, on && styles.barrierChipTxtOn]}>{v}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Label>Other supplements</Label>
          <View style={styles.barrierGrid}>
            {COMMON_SUPPLEMENTS.map((v) => {
              const on = otherSupplements.includes(v);
              return (
                <TouchableOpacity
                  key={v}
                  style={[styles.barrierChip, on && styles.barrierChipOn]}
                  onPress={() => toggleSup(v)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.barrierChipTxt, on && styles.barrierChipTxtOn]}>{v}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.supplementNote}>
            <Text style={styles.supplementNoteText}>
              💊 GLP-1 medications (Ozempic, Mounjaro) suppress appetite and may require lower calorie targets. Kirox will factor this in.
            </Text>
          </View>
        </>
      );
    }

    if (currentStep === "habits") {
      const toggleHabit = (name) => setHabitsToAdd((prev) =>
        prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
      );
      const removeCustom = (name) => {
        setCustomHabits((prev) => prev.filter((h) => h.name !== name));
        setHabitsToAdd((prev) => prev.filter((x) => x !== name));
      };
      const addCustomHabit = () => {
        const name = customHabitInput.trim();
        if (!name || customHabits.find((h) => h.name === name) || SUGGESTED_HABITS.find((h) => h.name === name)) return;
        const newHabit = { icon: "🎯", name, color: "#60a5fa" };
        setCustomHabits((prev) => [...prev, newHabit]);
        setHabitsToAdd((prev) => [...prev, name]);
        setCustomHabitInput("");
      };
      const allHabits = [...SUGGESTED_HABITS, ...customHabits];
      return (
        <>
          <StepTitle
            title="Daily habits"
            subtitle="Select from the list or add your own. All selected habits are tracked daily."
          />

          <View style={styles.habitsGrid}>
            {allHabits.map((h) => {
              const on = habitsToAdd.includes(h.name);
              const isCustom = !!customHabits.find((c) => c.name === h.name);
              return (
                <TouchableOpacity
                  key={h.name}
                  style={[styles.habitCard, on && { borderColor: h.color, backgroundColor: `${h.color}18` }]}
                  onPress={() => toggleHabit(h.name)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.habitIcon}>{h.icon}</Text>
                  <Text style={[styles.habitName, on && { color: "#EAF2FF" }]}>{h.name}</Text>
                  {on && !isCustom && <Text style={[styles.habitCheck, { color: h.color }]}>✓</Text>}
                  {isCustom && (
                    <TouchableOpacity
                      onPress={() => removeCustom(h.name)}
                      hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                      style={{ position: "absolute", top: 6, right: 6 }}
                    >
                      <Text style={{ color: "#ef4444", fontSize: 12, fontWeight: "900" }}>✕</Text>
                    </TouchableOpacity>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={{ flexDirection: "row", gap: 8, marginTop: 12, alignItems: "center" }}>
            <TextInput
              style={[styles.input, { flex: 1, borderRadius: 12, paddingVertical: 10 }]}
              placeholder="Add your own habit…"
              placeholderTextColor="#475569"
              value={customHabitInput}
              onChangeText={setCustomHabitInput}
              onSubmitEditing={addCustomHabit}
              returnKeyType="done"
            />
            <TouchableOpacity
              style={{ backgroundColor: ACCENT, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11 }}
              onPress={addCustomHabit}
              activeOpacity={0.8}
            >
              <Text style={{ color: "#fff", fontWeight: "900", fontSize: 14 }}>Add</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.supplementNote}>
            <Text style={styles.supplementNoteText}>
              ✅ Selected habits are tracked daily in your Habits section. You can edit or add more any time from the Lifestyle tab.
            </Text>
          </View>
        </>
      );
    }

    if (currentStep === "reminders") {
      return (
        <>
          <StepTitle
            title="Smart coaching alerts"
            subtitle="Kirox sends proactive nudges based on your actual data — not generic reminders."
          />

          <View style={styles.reminderToggleCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.reminderToggleTitle}>Enable coaching alerts</Text>
              <Text style={styles.reminderToggleSub}>Smart, non-repetitive notifications based on your patterns.</Text>
            </View>
            <Switch
              value={remindersEnabled}
              onValueChange={setRemindersEnabled}
              trackColor={{ false: STROKE, true: "rgba(59,130,246,0.5)" }}
              thumbColor={remindersEnabled ? ACCENT : MUTED}
            />
          </View>

          <Text style={styles.reminderExamplesTitle}>Examples of what Kirox will send you</Text>

          {[
            { icon: "🍽️", text: "You haven't logged lunch — you're 600 kcal under your target today." },
            { icon: "💪", text: "It's been 4 days since your last workout. Your next session is Upper A." },
            { icon: "😴", text: "You've averaged 6.2h sleep this week. That's hurting your recovery." },
            { icon: "🔥", text: "You're in a 3-day calorie streak. Keep it going — you're ahead of target." },
            { icon: "💧", text: "You've only hit your water target 2 of the last 7 days." },
          ].map((ex, i) => (
            <View key={i} style={styles.reminderExample}>
              <Text style={styles.reminderExampleIcon}>{ex.icon}</Text>
              <Text style={styles.reminderExampleText}>{ex.text}</Text>
            </View>
          ))}

          <View style={styles.supplementNote}>
            <Text style={styles.supplementNoteText}>
              🔔 You can turn alerts on or off anytime in Settings → Notifications.
            </Text>
          </View>
        </>
      );
    }

    if (currentStep === "goaldetail") {
      const pedAdvice = PED_ADVICE[specificGoalPreset];
      const needsCustomText = specificGoalPreset === "custom" || specificGoalPreset === "athlete" || specificGoalPreset === "crossfit";
      return (
        <>
          <StepTitle
            title="Tell us your specific goal"
            subtitle="The more specific you are, the better Kirox can tailor your plan."
          />

          <Label>I&apos;m training for…</Label>
          <View style={styles.presetGrid}>
            {SPECIFIC_GOAL_PRESETS.map((p) => {
              const on = specificGoalPreset === p.id;
              return (
                <TouchableOpacity
                  key={p.id}
                  style={[styles.presetCard, on && styles.presetCardOn]}
                  onPress={() => setSpecificGoalPreset(p.id)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.presetIcon}>{p.icon}</Text>
                  <Text style={[styles.presetLabel, on && { color: "#EAF2FF" }]}>{p.label}</Text>
                  {on && <Text style={styles.presetCheck}>✓</Text>}
                </TouchableOpacity>
              );
            })}
          </View>

          <Label>Describe your goal in your own words (optional)</Label>
          <FieldInput
            value={specificGoalText}
            onChange={setSpecificGoalText}
            placeholder={
              specificGoalPreset === "wrestler"
                ? "e.g. I compete at 80kg and need to cut 5kg before fights while keeping strength..."
                : specificGoalPreset === "bodybuilder"
                ? "e.g. I want to compete in men's physique by October, currently 15% body fat..."
                : specificGoalPreset === "powerlifter"
                ? "e.g. Training for an IPF meet in 6 months, targeting a 500kg total..."
                : "e.g. I want to run a sub-4hr marathon while maintaining muscle..."
            }
            multiline
          />

          {!!pedAdvice && (
            <View style={styles.pedCard}>
              <Text style={styles.pedTitle}>⚡ {pedAdvice.title}</Text>
              <Text style={styles.pedText}>{pedAdvice.text}</Text>
            </View>
          )}

          {!pedAdvice && specificGoalPreset !== "general" && (
            <View style={styles.welcomeCard}>
              <Text style={styles.welcomeCardTitle}>🎯 Kirox will build around your sport</Text>
              <Text style={styles.welcomeCardText}>
                Your training split, volume, and nutrition will be adjusted to suit your specific goal. The more detail you add above, the more precise the plan.
              </Text>
            </View>
          )}
        </>
      );
    }

    if (currentStep === "goal") {
      const isPreg = goal === "Pregnancy";
      const hasSMARTWeight = goal === "Fat loss" || goal === "Build muscle";
      return (
        <>
          <StepTitle
            title="What are we aiming for?"
            subtitle="This shapes your workout, nutrition, and calorie targets."
          />

          <Label>Primary goal</Label>
          <Row wrap>
            {GOAL_OPTIONS.map((v) => (
              <Chip key={v} label={v} selected={goal === v} onPress={() => setGoal(v)} />
            ))}
          </Row>

          {isPreg ? (
            <>
              <Label>Trimester</Label>
              <Row wrap>
                {TRIMESTER_OPTIONS.map((v, i) => (
                  <Chip key={v} label={v} selected={pregnancyTrimester === String(i + 1)} onPress={() => setPregnancyTrimester(String(i + 1))} />
                ))}
              </Row>
            </>
          ) : null}

          {hasSMARTWeight ? (
            <>
              <Label>SMART goal — target weight (kg, optional)</Label>
              <FieldInput value={targetWeight} onChange={setTargetWeight} keyboardType="decimal-pad" placeholder={goal === "Fat loss" ? "e.g. 75 (your goal weight)" : "e.g. 90 (target weight)"} />
              <Label>Timeframe (weeks, optional)</Label>
              <FieldInput value={timeframeWeeks} onChange={setTimeframeWeeks} keyboardType="numeric" placeholder="e.g. 16" />
            </>
          ) : null}

          <LiveInsightCard title={stepInsight?.title} lines={stepInsight?.lines} />
        </>
      );
    }

    if (currentStep === "body") {
      return (
        <>
          <StepTitle
            title="Body details"
            subtitle="Used to calculate your BMR, TDEE, and calorie targets."
          />

          <Label>Sex</Label>
          <Row wrap>
            {SEX_OPTIONS.map((v) => (
              <Chip key={v} label={v} selected={sex === v} onPress={() => setSex(v)} />
            ))}
          </Row>

          <Label>Age</Label>
          <FieldInput value={age} onChange={setAge} keyboardType="numeric" placeholder="Age" />

          <Label>Height (cm)</Label>
          <FieldInput
            value={height}
            onChange={setHeight}
            keyboardType="numeric"
            placeholder="Height in cm"
          />

          <Label>Current weight (kg)</Label>
          <FieldInput
            value={weight}
            onChange={setWeight}
            keyboardType="numeric"
            placeholder="Weight in kg"
          />

          <Label>Activity level</Label>
          <Row wrap>
            {ACTIVITY_OPTIONS.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={activity === v}
                onPress={() => setActivity(v)}
              />
            ))}
          </Row>

          <LiveInsightCard title={stepInsight?.title} lines={stepInsight?.lines} />
        </>
      );
    }

    if (currentStep === "training") {
      const isPreg = goal === "Pregnancy";
      return (
        <>
          <StepTitle
            title="Training setup"
            subtitle={isPreg ? "Safe prenatal training preferences." : "This shapes the structure of your weekly plan."}
          />

          <Label>Training days per week</Label>
          <Row wrap>
            {(isPreg ? ["2", "3", "4"] : ["3", "4", "5", "6"]).map((v) => (
              <Chip
                key={v}
                label={`${v} days`}
                selected={trainingDays === v}
                onPress={() => setTrainingDays(v)}
              />
            ))}
          </Row>

          {!isPreg ? (
            <>
              <Label>Split</Label>
              <Row wrap>
                {TRAINING_SPLITS.map((v) => (
                  <Chip key={v} label={v} selected={split === v} onPress={() => setSplit(v)} />
                ))}
              </Row>
            </>
          ) : null}

          <Label>Equipment</Label>
          <Row wrap>
            {(isPreg ? ["Full gym", "Home gym", "Bodyweight"] : EQUIPMENT_OPTIONS).map((v) => (
              <Chip
                key={v}
                label={v}
                selected={equipment === v}
                onPress={() => setEquipment(v)}
              />
            ))}
          </Row>

          {!isPreg && (equipment === "Full gym" || equipment === "Home gym" || equipment === "Barbell") && (
            <>
              <Label>1RM Baseline (kg) — optional but makes your plan way more accurate</Label>
              <View style={{ backgroundColor: styles.card?.backgroundColor || '#091427', borderRadius: 14, padding: 14, marginBottom: 8, gap: 10 }}>
                <Text style={{ color: styles.muted?.color || '#8EA0BD', fontSize: 12, lineHeight: 17, marginBottom: 4 }}>
                  Enter your 1-rep max for each lift you know. Skip any you have not tested — the AI will use RPE-based loading instead. Epley formula: weight × (1 + reps/30) gives your estimated 1RM.
                </Text>
                {KEY_LIFTS.map(({ key, label, icon }) => (
                  <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text style={{ fontSize: 20, width: 28 }}>{icon}</Text>
                    <Text style={{ color: styles.text?.color || '#EAF2FF', fontSize: 14, fontWeight: '700', flex: 1 }}>{label}</Text>
                    <TextInput
                      style={{
                        backgroundColor: styles.bg?.backgroundColor || '#050509',
                        color: styles.text?.color || '#EAF2FF',
                        borderRadius: 10, borderWidth: 1,
                        borderColor: oneRepMaxes[key] ? '#60A5FA' : (styles.border?.borderColor || 'rgba(148,163,184,0.12)'),
                        paddingHorizontal: 12, paddingVertical: 8,
                        width: 90, textAlign: 'center', fontSize: 15, fontWeight: '800',
                      }}
                      placeholder="0 kg"
                      placeholderTextColor={styles.muted?.color || '#8EA0BD'}
                      keyboardType="numeric"
                      value={oneRepMaxes[key]}
                      onChangeText={(v) => setOneRepMaxes(prev => ({ ...prev, [key]: v }))}
                    />
                  </View>
                ))}
              </View>
            </>
          )}

          <LiveInsightCard title={stepInsight?.title} lines={stepInsight?.lines} />
        </>
      );
    }

    if (currentStep === "nutrition") {
      return (
        <>
          <StepTitle
            title="Nutrition setup"
            subtitle="This shapes meal structure, style, and shopping list generation."
          />

          <Label>Diet style</Label>
          <Row wrap>
            {DIET_OPTIONS.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={dietStyle === v}
                onPress={() => setDietStyle(v)}
              />
            ))}
          </Row>

          <Label>Meal timing</Label>
          <Row wrap>
            {MEAL_TIMING_OPTIONS.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={mealTiming === v}
                onPress={() => setMealTiming(v)}
              />
            ))}
          </Row>

          <Label>Meal size</Label>
          <Row wrap>
            {MEAL_SIZE_OPTIONS.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={mealSize === v}
                onPress={() => setMealSize(v)}
              />
            ))}
          </Row>

          <Label>Prep style</Label>
          <Row wrap>
            {PREP_STYLE_OPTIONS.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={prepStyle === v}
                onPress={() => setPrepStyle(v)}
              />
            ))}
          </Row>

          <Label>Budget</Label>
          <Row wrap>
            {BUDGET_OPTIONS.map((v) => (
              <Chip
                key={v}
                label={v}
                selected={budget === v}
                onPress={() => setBudget(v)}
              />
            ))}
          </Row>

          <Label>Allergies / avoid (optional)</Label>
          <FieldInput
            value={allergies}
            onChange={setAllergies}
            placeholder={goal === "Pregnancy" ? "e.g. shellfish, gluten, or any foods you're avoiding..." : "e.g. dairy, shellfish, gluten..."}
            multiline
          />

          <LiveInsightCard title={stepInsight?.title} lines={stepInsight?.lines} />
        </>
      );
    }

    if (currentStep === "coach") {
      return (
        <>
          <StepTitle
            title="Tell Kirox exactly what you want"
            subtitle="Use normal setup fields for the hard rules, then add the nuance here."
          />

          <Label>Coach brief</Label>
          <FieldInput
            value={aiBrief}
            onChange={setAiBrief}
            placeholder="e.g. Gain muscle while training for a 5km. I travel a lot and need a mix of gym workouts and bodyweight sessions while I’m away."
            multiline
          />

          <View style={styles.exampleCard}>
            <Text style={styles.exampleTitle}>Examples</Text>
            <Text style={styles.exampleText}>
              • Gain muscle while training for a 5km
            </Text>
            <Text style={styles.exampleText}>
              • I travel a lot and need gym plus hotel/bodyweight options
            </Text>
            <Text style={styles.exampleText}>
              • Keep sessions short on weekdays and longer on weekends
            </Text>
            <Text style={styles.exampleText}>
              • I want fat loss but still want to keep strength on bench and squat
            </Text>
          </View>

          {!!coachInsight.summary ? (
            <View style={styles.insightCard}>
              <Text style={styles.insightTitle}>What Kirox heard</Text>
              <Text style={styles.insightSummary}>{coachInsight.summary}</Text>

              {coachInsight.planDirection ? (
                <View style={styles.summaryCard}>
                  <SummaryRow
                    label="Primary goal"
                    value={coachInsight.planDirection.primaryGoal}
                  />
                  <SummaryRow
                    label="Training style"
                    value={coachInsight.planDirection.trainingStyle}
                  />
                  <SummaryRow
                    label="Preferred split"
                    value={coachInsight.planDirection.preferredSplit}
                  />
                  <SummaryRow
                    label="Cardio focus"
                    value={coachInsight.planDirection.cardioFocus}
                  />
                  <SummaryRow
                    label="Nutrition bias"
                    value={coachInsight.planDirection.nutritionBias}
                  />
                </View>
              ) : null}

              <InsightSection title="Priorities" items={coachInsight.priorities} />
              <InsightSection
                title="Constraints"
                items={coachInsight.constraints}
                tone="constraint"
              />
              <InsightSection
                title="Warnings"
                items={coachInsight.warnings}
                tone="warning"
              />
            </View>
          ) : (
            <View style={styles.insightEmptyCard}>
              <Text style={styles.insightEmptyTitle}>No coach brief yet</Text>
              <Text style={styles.insightEmptyText}>
                Add your plain-English brief and Kirox will turn it into plan direction.
              </Text>
            </View>
          )}
        </>
      );
    }

    if (currentStep === "finish") {
      const jumpToStep = (stepName) => {
        const idx = steps.indexOf(stepName);
        if (idx >= 0) setStepIndex(idx);
      };
      const EditBtn = ({ stepName }) => (
        <TouchableOpacity onPress={() => jumpToStep(stepName)} style={styles.editJumpBtn}>
          <Text style={styles.editJumpText}>Edit</Text>
        </TouchableOpacity>
      );

      return (
        <>
          <StepTitle
            title="Ready to build"
            subtitle={
              nutritionOnly
                ? "Kirox will build your nutrition plan and offer a shopping list."
                : "Kirox will build your workout plan, nutrition plan, and shopping list."
            }
          />

          <View style={styles.summaryCard}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Goal</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={styles.summaryValue}>{goal}</Text>
                <EditBtn stepName="goal" />
              </View>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Body</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={styles.summaryValue}>{weight}kg · {height}cm · {age}y</Text>
                <EditBtn stepName="body" />
              </View>
            </View>
            {!nutritionOnly ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Training</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={styles.summaryValue}>{normalizeTrainingDays(trainingDays)}d · {split}</Text>
                  <EditBtn stepName="training" />
                </View>
              </View>
            ) : null}
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Nutrition</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={styles.summaryValue}>{dietStyle} · {mealTiming}</Text>
                <EditBtn stepName="nutrition" />
              </View>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Coach brief</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={styles.summaryValue}>{cleanText(aiBrief) ? "Added" : "None"}</Text>
                <EditBtn stepName="coach" />
              </View>
            </View>
          </View>

          {!!coachInsight.summary ? (
            <View style={styles.settingsMiniCard}>
              <Text style={styles.settingsMiniTitle}>Kirox direction</Text>
              <Text style={styles.settingsMiniBody}>{coachInsight.summary}</Text>
            </View>
          ) : null}
        </>
      );
    }

    return null;
  };

  return (
    <StylesCtx.Provider value={styles}>
    <SafeAreaView style={styles.root} edges={['top']}>
      <StatusBar style="light" />

      <View style={styles.header}>
        <TouchableOpacity onPress={goBack} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>

        <View style={{ alignItems: "center" }}>
          <Text style={styles.headerTitle}>{headerTitle}</Text>
          <Text style={styles.headerStep}>{stepIndex + 1} / {steps.length}</Text>
        </View>

        <View style={{ width: 60 }} />
      </View>

      <View style={styles.progressWrap}>
        {steps.map((_, idx) => (
          <View
            key={idx}
            style={[
              styles.progressDot,
              idx < stepIndex && styles.progressDotDone,
              idx === stepIndex && styles.progressDotActive,
            ]}
          />
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {loadingSetup ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={ACCENT} />
            <Text style={styles.loadingText}>Loading saved setup…</Text>
          </View>
        ) : (
          <>
            {renderStep()}

            {!!error ? <Text style={styles.error}>{error}</Text> : null}

            <TouchableOpacity
              style={[styles.nextBtn, busy && styles.nextBtnDisabled]}
              onPress={goNext}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.nextText}>
                  {isLast ? "✨ Build My Plan" : "Next →"}
                </Text>
              )}
            </TouchableOpacity>
          </>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      <Modal
        visible={shopModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (shopBusyDays) return;
          setShopModalOpen(false);
          onDone?.({ ok: true, nutritionPlan: pendingPlan });
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Generate Shopping List</Text>
            <Text style={styles.modalSub}>
              Your nutrition plan is ready. Automatically populate your shopping
              list with the ingredients you need.
            </Text>

            {[3, 5, 7, 14].map((d) => {
              const isBusyDay = shopBusyDays === d;

              return (
                <TouchableOpacity
                  key={d}
                  style={[styles.shopDayBtn, isBusyDay && { opacity: 0.7 }]}
                  disabled={!!shopBusyDays}
                  onPress={() => handleShoppingChoice(d)}
                >
                  {isBusyDay ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Text style={styles.shopDayBtnTitle}>{d} days</Text>
                      <Text style={styles.shopDayBtnSub}>
                        {d === 3
                          ? "Quick top-up run"
                          : d === 5
                          ? "Work week shop"
                          : d === 7
                          ? "Full week — most popular"
                          : "Two-week bulk buy"}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity
              style={styles.skipShopBtn}
              disabled={!!shopBusyDays}
              onPress={() => handleShoppingChoice(0)}
            >
              <Text style={styles.skipShopText}>Skip, I will shop manually</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
    </StylesCtx.Provider>
  );
}

