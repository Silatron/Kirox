// components/nutritionEngine.js
// Kirox Nutrition Engine v10.0 — NZ meal plans + gains-first coaching

import {
    buildNutritionCoaching,
    buildNzMealPlan,
} from "./nutritionMealPlan";

export const NUTRITION_VERSION = "10.0";
export const DEFAULT_WATER_TARGET_ML = 3000;

function n(v, fallback = 0) {
  if (v == null) return fallback;
  const s = String(v).trim().replace(",", ".");
  if (!s) return fallback;
  const x = Number(s);
  return Number.isFinite(x) ? x : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cleanGoal(goal) {
  const g = String(goal || "").toLowerCase();
  if (g.includes("pregnan")) return "Pregnancy";
  if (g.includes("recomp")) return "Body Recomp";
  // Dual fat loss + muscle goal → body recomposition
  const hasFat = g.includes("fat") || g.includes("loss") || g.includes("cut");
  const hasMuscle = g.includes("build") || g.includes("muscle") || g.includes("bulk");
  if (hasFat && hasMuscle) return "Body Recomp";
  if (hasFat) return "Fat loss";
  if (hasMuscle) return "Build muscle";
  if (g.includes("endur")) return "Endurance";
  if (g.includes("strength")) return "Strength";
  return "Maintenance";
}

function cleanDietStyle(dietStyle) {
  const s = String(dietStyle || "").toLowerCase();
  if (s.includes("vegan")) return "Vegan";
  if (s.includes("veget")) return "Vegetarian";
  if (s.includes("keto")) return "Keto";
  if (s.includes("low")) return "Low Carb";
  if (s.includes("high")) return "High Carb";
  if (s.includes("gluten")) return "Gluten Free";
  if (s.includes("dairy")) return "Dairy Free";
  return "Balanced";
}

function calculateBMR({ sex, weightKg, heightCm, age }) {
  const w = Math.max(40, n(weightKg, 80));
  const h = Math.max(140, n(heightCm, 175));
  const a = Math.max(16, Math.min(80, n(age, 30)));
  const isFemale = String(sex || "").toLowerCase() === "female";
  return Math.round(10 * w + 6.25 * h - 5 * a + (isFemale ? -161 : 5));
}

function getActivityMultiplier(activity, trainingDays) {
  const days = Array.isArray(trainingDays) ? trainingDays.length : n(trainingDays, 4);
  const activityStr = String(activity || "").toLowerCase();
  if (activityStr.includes("sedentary")) return { multiplier: 1.2, label: "Sedentary" };
  if (activityStr.includes("light")) return { multiplier: 1.375, label: "Lightly active" };
  if (activityStr.includes("very active")) return { multiplier: 1.725, label: "Very active" };
  if (activityStr.includes("active")) return { multiplier: 1.55, label: "Active" };
  if (days <= 1) return { multiplier: 1.2, label: "Sedentary" };
  if (days <= 2) return { multiplier: 1.375, label: "Lightly active" };
  if (days <= 4) return { multiplier: 1.55, label: "Moderately active" };
  if (days <= 5) return { multiplier: 1.65, label: "Active" };
  return { multiplier: 1.725, label: "Very active" };
}

function calculateTDEE({ sex, weightKg, heightCm, age, activity, trainingDays }) {
  const bmr = calculateBMR({ sex, weightKg, heightCm, age });
  const { multiplier, label } = getActivityMultiplier(activity, trainingDays);
  const tdee = Math.round(bmr * multiplier);
  return { bmr, tdee, multiplier, activityLabel: label };
}

function applyGoalAdjustment({ tdee, goal, pregnancyTrimester }) {
  const clean = cleanGoal(goal);
  switch (clean) {
    case "Fat loss": {
      // ~20% deficit (300–750 kcal): a flat 500 is too aggressive for small people
      // and too timid for large ones. Never above TDEE, never below 1200 kcal.
      const deficit = Math.round(clamp(tdee * 0.2, 300, 750) / 10) * 10;
      const calories = clamp(tdee - deficit, 1200, tdee);
      const kgPerWeek = Math.round(((tdee - calories) * 7 / 7700) * 10) / 10;
      return { calories, adjustment: calories - tdee, weeklyChange: `-${kgPerWeek}kg per week (approx)` };
    }
    case "Body Recomp":
      // Small deficit — enough to slowly lose fat without impeding muscle protein synthesis
      return { calories: Math.max(1200, tdee - 200), adjustment: -200, weeklyChange: "Slow recomposition — lose fat while building muscle" };
    case "Build muscle":
      return { calories: tdee + 250, adjustment: 250, weeklyChange: "+0.25kg per week" };
    case "Strength":
      return { calories: tdee + 150, adjustment: 150, weeklyChange: "Stable weight, strength focus" };
    case "Endurance":
      return { calories: tdee + 200, adjustment: 200, weeklyChange: "Stable weight, performance focus" };
    case "Pregnancy": {
      // ACOG: +0 kcal T1, +340 kcal T2, +450 kcal T3
      const tri = Number(pregnancyTrimester) || 2;
      const bump = tri === 1 ? 0 : tri === 3 ? 450 : 340;
      const raw = tdee + bump;
      const pregnancyCal = clamp(raw, 1800, 2500);
      return { calories: pregnancyCal, adjustment: bump, weeklyChange: `Trimester ${tri} — supporting healthy weight gain` };
    }
    default:
      return { calories: tdee, adjustment: 0, weeklyChange: "Stable weight" };
  }
}

function deriveMacros({ weightKg, heightCm, calories, goal, dietStyle, highProtein = true, trainingDays = 4, weeklyCardioMinutes = 90 }) {
  const w = Math.max(40, n(weightKg, 80));
  // Protein is set from a reference weight (capped at BMI 25 when height is known)
  // so heavier users don't get 300g+ targets based on total body weight.
  const h = n(heightCm, 0);
  const proteinRefKg = h >= 140 ? Math.min(w, Math.round(25 * (h / 100) ** 2)) : w;
  const clean = cleanGoal(goal);
  const style = cleanDietStyle(dietStyle);
  const days = Array.isArray(trainingDays) ? trainingDays.length : n(trainingDays, 4);
  const cardioMinutes = n(weeklyCardioMinutes, 90);

  let proteinPerKg = 1.9;
  if (clean === "Fat loss") proteinPerKg = highProtein ? 2.5 : 2.3;
  if (clean === "Body Recomp") proteinPerKg = highProtein ? 2.6 : 2.4;
  if (clean === "Strength") proteinPerKg = highProtein ? 2.3 : 2.1;
  if (clean === "Build muscle") proteinPerKg = highProtein ? 2.4 : 2.2;
  if (clean === "Endurance") proteinPerKg = highProtein ? 2.1 : 1.9;
  if (clean === "Pregnancy") proteinPerKg = 1.8;
  if (style === "Vegetarian" || style === "Vegan") proteinPerKg += 0.1;
  if (style === "Keto") proteinPerKg = Math.min(proteinPerKg, 2.0);

  const proteinG = Math.round(proteinRefKg * proteinPerKg);
  const proteinCal = proteinG * 4;

  let fatRatio = 0.25;
  if (clean === "Build muscle") fatRatio = 0.22;
  if (clean === "Body Recomp") fatRatio = 0.23;
  if (clean === "Endurance") fatRatio = 0.2;
  if (style === "Low Carb") fatRatio = 0.32;
  if (style === "High Carb") fatRatio = 0.20;
  if (style === "Keto") fatRatio = 0.55;

  let fatsG = Math.round((calories * fatRatio) / 9);
  let carbsG = Math.round(Math.max(80, calories - proteinCal - fatsG * 9) / 4);

  let carbFloor = 120;
  if (clean === "Build muscle") carbFloor = Math.round(Math.max(150, w * 2 + days * 12));
  if (clean === "Body Recomp") carbFloor = Math.round(Math.max(130, w * 1.6 + days * 10));
  if (clean === "Strength") carbFloor = Math.round(Math.max(140, w * 1.8 + days * 10));
  if (clean === "Endurance") carbFloor = Math.round(Math.max(180, w * 2.5 + Math.max(0, cardioMinutes - 90) * 0.25));
  if (clean === "Fat loss") carbFloor = Math.round(Math.max(100, w * 1.2 + days * 6));
  if (style === "High Carb") carbFloor += 35;
  if (style === "Low Carb") carbFloor = Math.min(carbFloor, Math.round(Math.max(90, w * 1.2)));
  if (style === "Keto") carbFloor = 40;

  if (style !== "Keto" && carbsG < carbFloor) {
    const minFatG = Math.max(Math.round(w * 0.6), 40);
    while (carbsG < carbFloor && fatsG > minFatG) {
      fatsG -= 1;
      carbsG = Math.round(Math.max(80, calories - proteinCal - fatsG * 9) / 4);
    }
  }

  // Keto: carbs are capped and the remaining energy goes to fat
  if (style === "Keto" && carbsG > carbFloor) {
    carbsG = carbFloor;
    fatsG = Math.max(0, Math.round((calories - proteinCal - carbsG * 4) / 9));
  }

  const fiberG = style === "Keto" ? 25 : style === "Vegan" || style === "Vegetarian" ? 35 : 30;
  return { proteinG, carbsG, fatsG, fatG: fatsG, fiberG, sugarG: 0 };
}

function estimateWaterTargetMl({ weightKg, trainingDays, goal }) {
  const w = Math.max(40, n(weightKg, 80));
  const clean = cleanGoal(goal);
  const days = Array.isArray(trainingDays) ? trainingDays.length : n(trainingDays, 4);
  let water = w * 35;
  if (days >= 3) water += 500;
  if (days >= 5) water += 300;
  if (clean === "Endurance") water += 500;
  if (clean === "Fat loss") water += 200;
  return clamp(Math.round(water / 250) * 250, 3000, 5000);
}

function buildRecipesAndMeals({ targets, preferences = {}, profile = {} } = {}) {
  const style = preferences.dietStyle || profile?.dietStyle || "";
  return buildNzMealPlan({
    targets,
    preferences: {
      ...preferences,
      dietStyle: style || preferences.dietStyle,
    },
  });
}

export function generateNutritionPlan(inputs = {}) {
  // Allow weekly review to reinforce fat-loss framing when adherence is low
  if (inputs.review && inputs.review.score < 60) {
    inputs = { ...inputs };
    if (inputs.goal && cleanGoal(inputs.goal).includes("loss")) {
      inputs.goal = "Fat loss";
    }
  }
  const { bmr, tdee, multiplier, activityLabel } = calculateTDEE({
    sex: inputs.sex,
    weightKg: inputs.weightKg,
    heightCm: inputs.heightCm,
    age: inputs.age,
    activity: inputs.activity,
    trainingDays: inputs.trainingDays,
  });

  let { calories: targetCalories, adjustment, weeklyChange } = applyGoalAdjustment({
    tdee,
    goal: inputs.goal,
    pregnancyTrimester: inputs.pregnancyTrimester,
  });

  const adaptiveNudge = n(inputs.adaptiveCalorieNudge, 0);
  if (adaptiveNudge !== 0) {
    targetCalories = clamp(targetCalories + adaptiveNudge, 1200, tdee + 600);
    adjustment = (adjustment || 0) + adaptiveNudge;
  }

  const dietStyle = cleanDietStyle(inputs.dietStyle);
  const autoMeatFree = dietStyle === "Vegan" || dietStyle === "Vegetarian";
  const goalClean = cleanGoal(inputs.goal);

  const macros = deriveMacros({
    weightKg: inputs.weightKg,
    heightCm: inputs.heightCm,
    calories: targetCalories,
    goal: inputs.goal,
    dietStyle,
    highProtein: inputs.highProtein,
    trainingDays: inputs.trainingDays,
    weeklyCardioMinutes: inputs.weeklyCardioMinutes,
  });

  const waterTargetMl = n(inputs.waterTargetMl, estimateWaterTargetMl({
    weightKg: inputs.weightKg,
    trainingDays: inputs.trainingDays,
    goal: inputs.goal,
  }));

  const preferences = {
    budgetMode: !!inputs.budgetMode,
    easyMeals: inputs.easyMeals !== false,
    highProtein: inputs.highProtein !== false,
    glutenFree: !!inputs.glutenFree || dietStyle === "Gluten Free",
    dairyFree: !!inputs.dairyFree || dietStyle === "Dairy Free" || dietStyle === "Vegan",
    meatFree: !!inputs.meatFree || autoMeatFree,
    dietStyle,
    varietyLevel: inputs.varietyLevel || "Balanced",
    weeklyCalorieTarget: targetCalories * 7,
    weeklyProteinTarget: macros.proteinG * 7,
    weeklyCardioMinutes: n(inputs.weeklyCardioMinutes, 90),
    mealTiming: inputs.mealTiming || "Auto (4 meals)",
    mealSize: inputs.mealSize || "Balanced",
    prepStyle: inputs.prepStyle || (inputs.easyMeals !== false ? "Quick" : "Balanced"),
  };

  // Carb cycling that averages out to the daily target over the week:
  // more carbs on training days, fewer on rest days (keto stays flat)
  const daysPerWeek = clamp(Array.isArray(inputs.trainingDays) ? inputs.trainingDays.length : n(inputs.trainingDays, 4), 0, 7);
  const carbShift = dietStyle === "Keto" || daysPerWeek === 0 || daysPerWeek === 7 ? 0 : 0.2;
  const trainingCarbFactor = 1 + carbShift * (7 - daysPerWeek) / 7;
  const restCarbFactor = 1 - carbShift * daysPerWeek / 7;
  const trainingDayMacros = {
    proteinG: macros.proteinG,
    carbsG: Math.round(macros.carbsG * trainingCarbFactor),
    fatsG: macros.fatsG,
    fiberG: macros.fiberG,
    sugarG: macros.sugarG,
  };
  const restDayMacros = {
    proteinG: macros.proteinG,
    carbsG: Math.round(macros.carbsG * restCarbFactor),
    fatsG: macros.fatsG,
    fiberG: macros.fiberG,
    sugarG: macros.sugarG,
  };
  const trainingDayCalories = Math.round(
    macros.proteinG * 4 + trainingDayMacros.carbsG * 4 + trainingDayMacros.fatsG * 9
  );
  const restDayCalories = Math.round(
    macros.proteinG * 4 + restDayMacros.carbsG * 4 + restDayMacros.fatsG * 9
  );

  const { meals, recipes, groceryList } = buildRecipesAndMeals({
    targets: { calories: targetCalories, macros },
    preferences,
    profile: inputs,
  });

  const proteinPct = Math.round(((macros.proteinG * 4) / Math.max(1, targetCalories)) * 100);
  const carbsPct = Math.round(((macros.carbsG * 4) / Math.max(1, targetCalories)) * 100);
  const fatsPct = Math.round(((macros.fatsG * 9) / Math.max(1, targetCalories)) * 100);

  const coaching = buildNutritionCoaching({
    goal: goalClean,
    calories: targetCalories,
    macros,
    mealCount: meals.length || 4,
    trainingDays: inputs.trainingDays,
    waterTargetMl,
    dietStyle,
    preferences,
    trainingDayCalories,
    restDayCalories,
  });

  const trainingHint = coaching.summary;

  return {
    version: NUTRITION_VERSION,
    goal: goalClean,
    calories: targetCalories,
    kcal: targetCalories,
    cal: targetCalories,
    waterTargetMl,
    macros: {
      ...macros,
      p: macros.proteinG,
      c: macros.carbsG,
      f: macros.fatsG,
      fiber: macros.fiberG,
      sugar: macros.sugarG,
    },
    trainingDayMacros,
    restDayMacros,
    trainingDayCalories,
    restDayCalories,
    meals,
    recipes,
    groceryList: groceryList || [],
    coaching,
    preferences,
    targets: {
      calories: targetCalories,
      kcal: targetCalories,
      cal: targetCalories,
      waterTargetMl,
      macros: {
        ...macros,
        p: macros.proteinG,
        c: macros.carbsG,
        f: macros.fatsG,
      },
    },
    explanation: {
      bmr,
      tdee,
      activityLabel,
      activityMultiplier: multiplier,
      calorieAdjustment: adjustment,
      weeklyChange,
      summary: `BMR ${bmr} kcal → maintenance ${tdee} kcal (${activityLabel}) → target ${targetCalories} kcal. Macros: ${macros.proteinG}g protein (${proteinPct}%), ${macros.carbsG}g carbs (${carbsPct}%), ${macros.fatsG}g fats (${fatsPct}%). ${trainingHint}`,
      trainingHint,
      coachingHeadline: coaching.headline,
      perMealProtein: coaching.perMealProtein,
      priorityActions: coaching.priorityActions,
    },
    meta: {
      maintenanceCalories: tdee,
      bmr,
      goal: goalClean,
      dietStyle,
      activity: inputs.activity || "Moderate",
      weeklyChange,
      adaptiveCalorieNudge: adaptiveNudge || 0,
      mealPlanVersion: "nz_v10",
    },
    createdAt: new Date().toISOString(),
  };
}
