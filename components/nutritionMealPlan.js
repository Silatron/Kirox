// components/nutritionMealPlan.js
// NZ-friendly meal templates with real gram portions from FOOD_DB.
// Protein-first scaling so meal plans actually hit daily targets.

import { calcFromFood, getFoodById, getFoodDb } from "./FOOD_DB";
import { buildMealFromFoods, normalizeLoggedFood } from "./nutritionStore";

function n(v, fallback = 0) {
  if (v == null) return fallback;
  const x = Number(String(v).trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

/** Build a logged food portion from a catalog id + grams or qty. */
export function portionFromId(foodId, { grams, qty } = {}) {
  const food = getFoodById(foodId) || getFoodDb().find((f) => f.id === foodId);
  if (!food) return null;

  const isServing =
    food.unit === "serving" ||
    food.unit === "scoop" ||
    food.unit === "each" ||
    food.unit === "bottle" ||
    !!food.perServing;

  let amount;
  let unit;
  let computed;

  if (isServing) {
    amount = Math.max(0.25, n(qty, 1));
    unit = food.unit || "serving";
    computed = calcFromFood({ food, qty: amount, grams: 0 });
  } else {
    // Prefer explicit grams; fall back to first serving size or 100g
    const defaultServe =
      Array.isArray(food.servings) && food.servings[0]?.grams
        ? n(food.servings[0].grams, 100)
        : 100;
    amount = Math.max(5, n(grams, defaultServe));
    unit = "g";
    computed = calcFromFood({ food, grams: amount, qty: 1 });
  }

  return normalizeLoggedFood({
    id: `${food.id}_${amount}${unit}`,
    foodId: food.id,
    name: food.name,
    category: food.category || "other",
    amount,
    quantity: amount,
    unit,
    calories: computed.kcal,
    kcal: computed.kcal,
    cal: computed.kcal,
    macros: {
      proteinG: computed.proteinG,
      carbsG: computed.carbsG,
      fatsG: computed.fatsG,
      fiberG: computed.fiberG,
      sugarG: computed.sugarG,
    },
    tags: food.tags || [],
    per100: food.per100 || null,
    perServing: food.perServing || null,
  });
}

function scalePortion(item, factor) {
  const base = normalizeLoggedFood(item);
  const safe = clamp(n(factor, 1), 0.45, 2.8);
  const nextAmount = Math.max(
    base.unit === "g" ? 10 : 0.25,
    Math.round(n(base.amount, 1) * safe * (base.unit === "g" ? 1 : 4)) /
      (base.unit === "g" ? 1 : 4)
  );
  // Round grams to nearest 5 for kitchen usability
  const kitchenAmount =
    base.unit === "g" ? Math.max(10, Math.round(nextAmount / 5) * 5) : nextAmount;
  const ratio = kitchenAmount / Math.max(0.01, n(base.amount, 1));

  // Prefer recompute from catalog when possible
  if (base.foodId) {
    const rebuilt =
      base.unit === "g"
        ? portionFromId(base.foodId, { grams: kitchenAmount })
        : portionFromId(base.foodId, { qty: kitchenAmount });
    if (rebuilt) return rebuilt;
  }

  return normalizeLoggedFood({
    ...base,
    amount: kitchenAmount,
    quantity: kitchenAmount,
    calories: Math.round(n(base.calories, 0) * ratio),
    kcal: Math.round(n(base.calories, 0) * ratio),
    cal: Math.round(n(base.calories, 0) * ratio),
    macros: {
      proteinG: Math.round(n(base.macros?.proteinG, 0) * ratio * 10) / 10,
      carbsG: Math.round(n(base.macros?.carbsG, 0) * ratio * 10) / 10,
      fatsG: Math.round(n(base.macros?.fatsG, 0) * ratio * 10) / 10,
      fiberG: Math.round(n(base.macros?.fiberG, 0) * ratio * 10) / 10,
      sugarG: Math.round(n(base.macros?.sugarG, 0) * ratio * 10) / 10,
    },
  });
}

function isProteinFood(item) {
  const cat = String(item?.category || "").toLowerCase();
  const name = String(item?.name || "").toLowerCase();
  const tags = (item?.tags || []).join(" ").toLowerCase();
  if (cat === "protein" || cat === "supplement") return true;
  if (/protein|chicken|beef|turkey|fish|tuna|salmon|tofu|egg|yoghurt|yogurt|whey|cottage|prawn|venison|lamb|tempeh|lentil/.test(name)) {
    return true;
  }
  if (/protein/.test(tags)) return true;
  return n(item?.macros?.proteinG, 0) >= 12 && n(item?.macros?.proteinG, 0) >= n(item?.macros?.carbsG, 0);
}

/** Scale meal items to calorie + protein slot targets (protein first). */
export function scaleMealToTargets(items = [], targetCalories = 0, targetProteinG = 0) {
  let list = (Array.isArray(items) ? items : []).filter(Boolean).map((x) => normalizeLoggedFood(x));
  if (!list.length) return list;

  if (targetProteinG > 0) {
    const meal0 = buildMealFromFoods("tmp", list);
    const currentP = n(meal0.macros?.proteinG, 0);
    if (currentP > 0 && (currentP < targetProteinG * 0.88 || currentP > targetProteinG * 1.18)) {
      const proteins = list.filter(isProteinFood);
      const others = list.filter((i) => !isProteinFood(i));
      if (proteins.length) {
        const pMeal = buildMealFromFoods("p", proteins);
        const pNow = Math.max(1, n(pMeal.macros?.proteinG, 0));
        const desired = Math.max(targetProteinG * 0.78, targetProteinG - 8);
        const factor = clamp(desired / pNow, 0.5, 2.5);
        list = [...proteins.map((i) => scalePortion(i, factor)), ...others];
      }
    }
  }

  if (targetCalories > 0) {
    const meal = buildMealFromFoods("c", list);
    if (meal.calories > 0) {
      const factor = targetCalories / meal.calories;
      if (factor <= 0.9 || factor >= 1.1) {
        const proteinNow = n(meal.macros?.proteinG, 0);
        list = list.map((item) => {
          if (isProteinFood(item) && proteinNow >= targetProteinG * 0.9 && factor < 1) {
            return scalePortion(item, clamp(factor + 0.12, 0.7, 1.05));
          }
          if (isProteinFood(item) && proteinNow < targetProteinG * 0.9 && factor > 1) {
            return scalePortion(item, clamp(factor + 0.08, 1, 2.4));
          }
          return scalePortion(item, factor);
        });
      }
    }
  }

  return list;
}

function resolveFoods(specList = []) {
  return (Array.isArray(specList) ? specList : [])
    .map((spec) => {
      if (!spec?.id) return null;
      return portionFromId(spec.id, { grams: spec.grams, qty: spec.qty });
    })
    .filter(Boolean);
}

function matchesPrefs(template, prefs = {}) {
  if (prefs.meatFree && template.requiresMeat) return false;
  if (prefs.vegan && !template.vegan) return false;
  if (prefs.vegetarian && template.requiresMeat) return false;
  if (prefs.dairyFree && template.hasDairy) return false;
  if (prefs.glutenFree && template.hasGluten) return false;
  if (prefs.budgetMode && template.premium) return false;
  if (prefs.easyMeals !== false && template.complex) return false;
  return true;
}

/**
 * NZ supermarket-friendly meal templates.
 * Portions are starting points; scaleMealToTargets hits macros.
 */
const TEMPLATES = {
  breakfast: [
    {
      id: "protein_oats_nz",
      name: "Protein Porridge + Banana",
      vegan: false,
      hasDairy: true,
      hasGluten: true,
      requiresMeat: false,
      tags: ["easy", "budget", "high protein", "training"],
      foods: [
        { id: "oats", grams: 60 },
        { id: "whey_concentrate_scoop", qty: 1 },
        { id: "banana_raw", grams: 118 },
        { id: "milk_skim", grams: 200 },
      ],
      recipe: [
        "Cook oats with skim milk (or water) until creamy.",
        "Stir whey in off the heat so it doesn't clump.",
        "Top with sliced banana. Optional: cinnamon.",
      ],
      coachNote: "Great pre-training breakfast — carbs for fuel, 30g+ protein for MPS.",
    },
    {
      id: "greek_yog_berry",
      name: "Greek Yoghurt Berry Bowl",
      vegan: false,
      hasDairy: true,
      hasGluten: false,
      requiresMeat: false,
      tags: ["easy", "high protein", "quick"],
      foods: [
        { id: "greek_yogurt", grams: 250 },
        { id: "blueberries", grams: 80 },
        { id: "strawberries", grams: 80 },
        { id: "almonds", grams: 15 },
      ],
      recipe: [
        "Spoon Greek yoghurt into a bowl.",
        "Add berries and a small handful of almonds.",
        "Optional: drizzle of honey if carbs are needed.",
      ],
      coachNote: "High protein, low effort. Hit this early if mornings are rushed.",
    },
    {
      id: "eggs_toast",
      name: "Eggs on Wholegrain Toast",
      vegan: false,
      hasDairy: false,
      hasGluten: true,
      requiresMeat: false,
      tags: ["easy", "budget", "high protein"],
      foods: [
        { id: "egg_whole", grams: 150 },
        { id: "bread_whole", grams: 70 },
        { id: "spinach", grams: 60 },
        { id: "tomato", grams: 80 },
      ],
      recipe: [
        "Cook 3 eggs (poached, scrambled, or fried in spray oil).",
        "Toast wholegrain bread.",
        "Serve with wilted spinach and tomato.",
      ],
      coachNote: "Classic NZ breakfast. Add an extra egg white if protein is lagging.",
    },
    {
      id: "tofu_scramble",
      name: "Tofu Scramble + Toast",
      vegan: true,
      hasDairy: false,
      hasGluten: true,
      requiresMeat: false,
      tags: ["vegan", "high protein", "easy"],
      foods: [
        { id: "tofu_firm", grams: 180 },
        { id: "bread_whole", grams: 70 },
        { id: "spinach", grams: 80 },
        { id: "capsicum_red", grams: 60 },
      ],
      recipe: [
        "Crumble firm tofu into a pan with capsicum and spinach.",
        "Season with salt, pepper, turmeric/paprika.",
        "Serve on wholegrain toast.",
      ],
      coachNote: "Plant-based protein start. Pair with soy milk latte if needed for calories.",
    },
  ],
  lunch: [
    {
      id: "chicken_rice_bowl",
      name: "Chicken, Rice & Broccoli Bowl",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: true,
      tags: ["meal prep", "high protein", "budget", "training"],
      foods: [
        { id: "chicken_breast", grams: 180 },
        { id: "rice_white", grams: 200 },
        { id: "broccoli", grams: 150 },
        { id: "olive_oil", grams: 5 },
      ],
      recipe: [
        "Cook chicken breast (pan, air fryer, or oven).",
        "Microwave or cook rice; steam broccoli.",
        "Plate and season — soy sauce / chilli optional.",
      ],
      coachNote: "Default training lunch. Scale rice up on heavy lift days, down on rest days.",
    },
    {
      id: "beef_kumara_plate",
      name: "Lean Beef + Kumara Plate",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: true,
      tags: ["meal prep", "high protein", "nz"],
      foods: [
        { id: "beef_mince_lean", grams: 160 },
        { id: "kumara", grams: 200 },
        { id: "green_beans", grams: 120 },
        { id: "olive_oil", grams: 5 },
      ],
      recipe: [
        "Brown lean mince with onion/garlic if available.",
        "Bake or microwave kumara until soft.",
        "Steam green beans and plate together.",
      ],
      coachNote: "NZ staple — kumara gives steady carbs without a rice cooker.",
    },
    {
      id: "tuna_wrap",
      name: "Tuna Protein Wrap",
      vegan: false,
      hasDairy: false,
      hasGluten: true,
      requiresMeat: false,
      tags: ["easy", "portable", "budget", "high protein"],
      foods: [
        { id: "tuna_canned", grams: 120 },
        { id: "wrap", grams: 45 },
        { id: "lettuce", grams: 60 },
        { id: "tomato", grams: 80 },
        { id: "cucumber", grams: 60 },
      ],
      recipe: [
        "Drain tuna and season with pepper/lemon.",
        "Load wrap with tuna and salad veg.",
        "Roll tight — great for work or gym bag.",
      ],
      coachNote: "Fast protein on the go. Choose spring-water tuna for lower calories.",
    },
    {
      id: "tofu_rice_bowl",
      name: "Tofu Rice Bowl",
      vegan: true,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: false,
      tags: ["vegan", "meal prep", "high protein"],
      foods: [
        { id: "tofu_firm", grams: 200 },
        { id: "rice_brown", grams: 180 },
        { id: "broccoli", grams: 150 },
        { id: "soy_sauce", grams: 10 },
      ],
      recipe: [
        "Press and pan-fry tofu until golden.",
        "Serve over brown rice with steamed broccoli.",
        "Finish with soy sauce or chilli oil sparingly.",
      ],
      coachNote: "Plant bowl that still hits protein when portions are honest (~200g tofu).",
    },
    {
      id: "salmon_potato",
      name: "Salmon + Potato + Greens",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: false,
      premium: true,
      tags: ["high protein", "omega3"],
      foods: [
        { id: "salmon_fillet", grams: 150 },
        { id: "potato", grams: 200 },
        { id: "asparagus", grams: 120 },
        { id: "olive_oil", grams: 5 },
      ],
      recipe: [
        "Bake or pan-sear salmon (skin side first if present).",
        "Boil or microwave potato; steam asparagus.",
        "Plate with lemon and pepper.",
      ],
      coachNote: "Omega-3 support for recovery. Use frozen salmon fillets to keep cost down.",
    },
  ],
  dinner: [
    {
      id: "turkey_potato_veg",
      name: "Turkey, Potato & Veg",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: true,
      tags: ["high protein", "budget", "meal prep"],
      foods: [
        { id: "turkey_breast", grams: 180 },
        { id: "potato", grams: 220 },
        { id: "broccoli", grams: 150 },
        { id: "carrot", grams: 80 },
      ],
      recipe: [
        "Grill or pan-cook turkey breast.",
        "Boil potatoes; steam broccoli and carrot.",
        "Season simply — salt, pepper, herbs.",
      ],
      coachNote: "Lean evening protein. Keep fats low at dinner if cutting.",
    },
    {
      id: "stir_fry_chicken",
      name: "Chicken Stir-Fry",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: true,
      tags: ["easy", "high protein", "quick"],
      foods: [
        { id: "chicken_breast", grams: 170 },
        { id: "rice_white", grams: 180 },
        { id: "capsicum_red", grams: 80 },
        { id: "broccoli", grams: 100 },
        { id: "soy_sauce", grams: 12 },
      ],
      recipe: [
        "Stir-fry chicken until cooked through.",
        "Add veg and soy sauce; cook until crisp-tender.",
        "Serve over rice.",
      ],
      coachNote: "Fast weeknight default. Use frozen stir-fry veg to save time.",
    },
    {
      id: "white_fish_kumara",
      name: "White Fish + Kumara",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: false,
      tags: ["high protein", "nz", "easy"],
      foods: [
        { id: "white_fish", grams: 180 },
        { id: "kumara", grams: 200 },
        { id: "zucchini", grams: 120 },
        { id: "olive_oil", grams: 5 },
      ],
      recipe: [
        "Bake white fish with lemon, salt, pepper.",
        "Roast or microwave kumara.",
        "Sauté zucchini as a side.",
      ],
      coachNote: "Light dinner that still hits protein — good on rest days.",
    },
    {
      id: "lentil_veg_bowl",
      name: "Lentil & Veg Protein Bowl",
      vegan: true,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: false,
      tags: ["vegan", "budget", "high protein"],
      foods: [
        { id: "lentils", grams: 200 },
        { id: "rice_brown", grams: 150 },
        { id: "spinach", grams: 80 },
        { id: "tomato", grams: 100 },
        { id: "olive_oil", grams: 8 },
      ],
      recipe: [
        "Warm cooked lentils with spices.",
        "Serve over brown rice with spinach and tomato.",
        "Finish with a teaspoon of olive oil.",
      ],
      coachNote: "Budget plant dinner. Combine with tofu or a shake if protein still short.",
    },
    {
      id: "steak_veg",
      name: "Rump Steak + Veg",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: true,
      premium: true,
      tags: ["high protein", "strength"],
      foods: [
        { id: "beef_steak_rump", grams: 180 },
        { id: "potato", grams: 200 },
        { id: "broccoli", grams: 150 },
        { id: "butter", grams: 5 },
      ],
      recipe: [
        "Pan-sear rump steak to preferred doneness; rest 5 min.",
        "Serve with potato and steamed broccoli.",
        "Optional small knob of butter on steak.",
      ],
      coachNote: "Strength-phase dinner. Don't skip the veg volume for satiety.",
    },
  ],
  snack: [
    {
      id: "yoghurt_honey",
      name: "Greek Yoghurt Snack",
      vegan: false,
      hasDairy: true,
      hasGluten: false,
      requiresMeat: false,
      tags: ["easy", "high protein", "quick"],
      foods: [
        { id: "greek_yogurt", grams: 170 },
        { id: "honey", grams: 10 },
        { id: "blueberries", grams: 50 },
      ],
      recipe: ["Portion yoghurt.", "Add honey and berries.", "Eat cold."],
      coachNote: "Closes protein gaps between meals without much cooking.",
    },
    {
      id: "protein_shake_banana",
      name: "Whey Shake + Banana",
      vegan: false,
      hasDairy: true,
      hasGluten: false,
      requiresMeat: false,
      tags: ["easy", "high protein", "training", "quick"],
      foods: [
        { id: "whey_concentrate_scoop", qty: 1 },
        { id: "milk_skim", grams: 250 },
        { id: "banana_raw", grams: 118 },
      ],
      recipe: ["Blend or shake whey with milk.", "Eat banana on the side or blend in."],
      coachNote: "Best post-workout snack when solid food is hard. Priority = protein + carbs.",
    },
    {
      id: "cottage_style_eggs",
      name: "Hard-Boiled Eggs + Fruit",
      vegan: false,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: false,
      tags: ["easy", "budget", "high protein", "portable"],
      foods: [
        { id: "egg_whole", grams: 100 },
        { id: "apple_raw", grams: 180 },
      ],
      recipe: ["Boil eggs ahead (meal prep).", "Pack with an apple for work/gym."],
      coachNote: "Prep 6 eggs on Sunday — daily protein insurance.",
    },
    {
      id: "protein_bar_snack",
      name: "Protein Bar + Fruit",
      vegan: false,
      hasDairy: true,
      hasGluten: false,
      requiresMeat: false,
      tags: ["easy", "portable", "high protein"],
      foods: [
        { id: "protein_bar_typical", qty: 1 },
        { id: "apple_raw", grams: 150 },
      ],
      recipe: ["Grab bar and fruit.", "Use when kitchen access is zero."],
      coachNote: "Emergency option — real food first, bars as backup.",
    },
    {
      id: "hummus_veg",
      name: "Chickpea Snack Plate",
      vegan: true,
      hasDairy: false,
      hasGluten: false,
      requiresMeat: false,
      tags: ["vegan", "easy", "budget"],
      foods: [
        { id: "chickpeas", grams: 120 },
        { id: "carrot", grams: 80 },
        { id: "cucumber", grams: 80 },
      ],
      recipe: ["Rinse chickpeas; season with salt/pepper.", "Serve with cut veg."],
      coachNote: "Plant snack — add a protein shake if daily protein is still short.",
    },
  ],
};

function pickTemplates(slot, prefs, count = 2) {
  const pool = (TEMPLATES[slot] || []).filter((t) => matchesPrefs(t, prefs));
  const fallback = TEMPLATES[slot] || [];
  const source = pool.length ? pool : fallback;

  // Prefer high-protein + easy when those flags are on
  const ranked = [...source].sort((a, b) => {
    let scoreA = 0;
    let scoreB = 0;
    if (prefs.highProtein !== false) {
      if ((a.tags || []).includes("high protein")) scoreA += 2;
      if ((b.tags || []).includes("high protein")) scoreB += 2;
    }
    if (prefs.budgetMode) {
      if ((a.tags || []).includes("budget")) scoreA += 2;
      if ((b.tags || []).includes("budget")) scoreB += 2;
      if (a.premium) scoreA -= 3;
      if (b.premium) scoreB -= 3;
    }
    if (prefs.easyMeals !== false) {
      if ((a.tags || []).includes("easy") || (a.tags || []).includes("quick")) scoreA += 1;
      if ((b.tags || []).includes("easy") || (b.tags || []).includes("quick")) scoreB += 1;
    }
    if ((a.tags || []).includes("nz")) scoreA += 1;
    if ((b.tags || []).includes("nz")) scoreB += 1;
    return scoreB - scoreA;
  });

  const picked = [];
  for (const t of ranked) {
    if (picked.length >= count) break;
    picked.push(t);
  }
  // Ensure at least 1
  if (!picked.length && fallback[0]) picked.push(fallback[0]);
  return picked;
}

function makeOption(template, targetCalories, targetProteinG) {
  const rawItems = resolveFoods(template.foods);
  const items = scaleMealToTargets(rawItems, targetCalories, targetProteinG);
  const meal = buildMealFromFoods(template.name, items);
  return {
    id: template.id,
    name: template.name,
    title: template.name,
    items,
    calories: meal.calories,
    macros: meal.macros,
    recipe: template.recipe || [],
    tags: template.tags || [],
    coachNote: template.coachNote || "",
    targetCalories,
    targetProteinG,
  };
}

function mealCalorieShares(mealCount) {
  if (mealCount === 3) return [0.3, 0.35, 0.35];
  if (mealCount === 5) return [0.22, 0.1, 0.3, 0.12, 0.26];
  return [0.25, 0.3, 0.15, 0.3];
}

function mealProteinShares(mealCount) {
  if (mealCount === 3) return [0.3, 0.35, 0.35];
  if (mealCount === 5) return [0.22, 0.12, 0.28, 0.12, 0.26];
  return [0.25, 0.3, 0.15, 0.3];
}

function getMealTimings(mealTiming) {
  const t = String(mealTiming || "").toLowerCase();
  if (t.startsWith("3") || t === "3 meals") {
    return { count: 3, times: ["7:00 AM", "12:30 PM", "6:30 PM"], labels: ["Breakfast", "Lunch", "Dinner"] };
  }
  if (t.startsWith("5") || t === "5 meals") {
    return {
      count: 5,
      times: ["7:00 AM", "10:00 AM", "1:00 PM", "4:00 PM", "7:00 PM"],
      labels: ["Breakfast", "Morning Snack", "Lunch", "Afternoon Snack", "Dinner"],
    };
  }
  return {
    count: 4,
    times: ["7:00 AM", "12:30 PM", "3:30 PM", "6:30 PM"],
    labels: ["Breakfast", "Lunch", "Snack", "Dinner"],
  };
}

/**
 * Build full day meal plan with 2 options per slot, portioned to targets.
 */
export function buildNzMealPlan({ targets = {}, preferences = {} } = {}) {
  const style = String(preferences.dietStyle || "").toLowerCase();
  const prefs = {
    ...preferences,
    meatFree: !!preferences.meatFree || style.includes("vegan") || style.includes("veget"),
    vegan: style.includes("vegan"),
    vegetarian: style.includes("veget") || style.includes("vegan"),
    dairyFree: !!preferences.dairyFree || style.includes("vegan") || style.includes("dairy"),
    glutenFree: !!preferences.glutenFree || style.includes("gluten"),
    budgetMode: !!preferences.budgetMode,
    easyMeals: preferences.easyMeals !== false,
    highProtein: preferences.highProtein !== false,
  };

  const { count, times, labels } = getMealTimings(preferences.mealTiming);
  const dailyCalories = Math.max(1200, n(targets.calories, 2000));
  const dailyProtein = Math.max(80, n(targets.macros?.proteinG, n(targets.proteinG, 150)));
  const calShares = mealCalorieShares(count);
  const pShares = mealProteinShares(count);
  const slotCal = (i) => Math.round(dailyCalories * (calShares[i] || 1 / count));
  const slotP = (i) => Math.round(dailyProtein * (pShares[i] || 1 / count));

  const layout =
    count === 3
      ? ["breakfast", "lunch", "dinner"]
      : count === 5
      ? ["breakfast", "snack", "lunch", "snack", "dinner"]
      : ["breakfast", "lunch", "snack", "dinner"];

  const meals = layout.map((slot, index) => {
    const templates = pickTemplates(slot, prefs, 2);
    const options = templates.map((t) => makeOption(t, slotCal(index), slotP(index)));
    // Prefer higher protein option as default selected
    let selectedOptionIndex = 0;
    if (options.length > 1) {
      const p0 = n(options[0]?.macros?.proteinG, 0);
      const p1 = n(options[1]?.macros?.proteinG, 0);
      if (p1 > p0 + 3) selectedOptionIndex = 1;
    }
    return {
      id: `${slot}_${index}`,
      label: labels[index] || slot,
      time: times[index] || "",
      mealType: slot === "snack" ? "snack" : slot,
      selectedOptionIndex,
      targetCalories: slotCal(index),
      targetProteinG: slotP(index),
      coachTip: options[selectedOptionIndex]?.coachNote || "",
      options,
    };
  });

  const recipes = meals.flatMap((meal) =>
    meal.options.map((option) => ({
      id: `${meal.id}_${option.id}`,
      title: option.name,
      mealLabel: meal.label,
      ingredients: option.items.map((item) =>
        item.unit === "g"
          ? `${item.name} ${item.amount}g`
          : `${item.name} × ${item.amount} ${item.unit}`
      ),
      method: option.recipe,
      calories: option.calories,
      macros: option.macros,
      tags: option.tags,
      coachNote: option.coachNote,
    }))
  );

  // Simple grocery list from selected options
  const groceryMap = new Map();
  meals.forEach((meal) => {
    const opt = meal.options[meal.selectedOptionIndex] || meal.options[0];
    (opt?.items || []).forEach((item) => {
      const key = cleanText(item.name).toLowerCase();
      if (!key) return;
      const prev = groceryMap.get(key) || {
        name: item.name,
        amount: 0,
        unit: item.unit,
        category: item.category,
      };
      prev.amount += n(item.amount, 0);
      groceryMap.set(key, prev);
    });
  });
  const groceryList = Array.from(groceryMap.values()).map((g) => ({
    ...g,
    amount: g.unit === "g" ? Math.round(g.amount) : Math.round(g.amount * 10) / 10,
    display:
      g.unit === "g" ? `${g.name} — ${Math.round(g.amount)}g` : `${g.name} — ${g.amount} ${g.unit}`,
  }));

  return { meals, recipes, groceryList };
}

/**
 * Actionable coaching that travels with the plan (gains are mostly nutrition).
 */
export function buildNutritionCoaching({
  goal = "Build muscle",
  calories = 2000,
  macros = {},
  mealCount = 4,
  trainingDays = 4,
  waterTargetMl = 3000,
  dietStyle = "Balanced",
  preferences = {},
  trainingDayCalories,
  restDayCalories,
} = {}) {
  const g = String(goal || "").toLowerCase();
  const proteinG = n(macros.proteinG, 0);
  const carbsG = n(macros.carbsG, 0);
  const fatsG = n(macros.fatsG, n(macros.fatG, 0));
  const perMealProtein = Math.round(proteinG / Math.max(1, mealCount));
  const isFatLoss = g.includes("fat") || g.includes("loss") || g.includes("cut");
  const isMuscle = g.includes("muscle") || g.includes("build") || g.includes("bulk");
  const isRecomp = g.includes("recomp");
  const isStrength = g.includes("strength");
  const isEndurance = g.includes("endur");

  const principles = [
    `Hit ~${perMealProtein}g protein every meal (daily ${proteinG}g). Muscle protein synthesis needs a solid hit each sitting — not one huge dinner.`,
    `Daily target ${calories} kcal · ${proteinG}g P / ${carbsG}g C / ${fatsG}g F. Track honestly for 2 weeks before changing targets.`,
    `Water: ${Math.round(waterTargetMl / 250) * 0.25}L/day minimum. Performance and appetite control both drop when you're under-hydrated.`,
  ];

  if (isMuscle || isStrength) {
    principles.push(
      "Surplus is a tool, not a free-for-all. Keep weight gain near 0.25kg/week so most mass is muscle, not fat."
    );
  }
  if (isFatLoss || isRecomp) {
    principles.push(
      "Deficit preserves muscle only if protein and training stay high. Never cut below the floor just to see the scale move faster."
    );
  }
  if (isEndurance) {
    principles.push(
      "Carbs are training fuel. Under-fuelling long sessions wrecks recovery and next-day performance."
    );
  }

  const dailyRules = [
    `Protein first on every plate — lock in the ${perMealProtein}g, then add carbs/fats to fill the calorie budget.`,
    "Eat 80% of calories from whole foods (meat/fish/eggs/dairy or tofu, rice/potato/kumara/oats, fruit, veg). Treats fit in the remaining 20%.",
    preferences.budgetMode
      ? "Budget mode: chicken breast, eggs, mince, oats, rice, frozen veg, canned tuna, Greek yoghurt — Countdown/Pak'nSave staples."
      : "Shop the perimeter first: fresh protein, dairy, produce; then rice/oats/potato from the aisle.",
    "If you miss a meal, don't 'double up' junk later — add a whey + banana or Greek yoghurt to recover the protein gap.",
  ];

  const trainingDayAdvice = [
    `Training day ~${trainingDayCalories || Math.round(calories * 1.05)} kcal with higher carbs (~${Math.round(carbsG * 1.2)}g).`,
    "60–90 min pre-workout: protein + carbs (porridge + whey, or chicken & rice). Keep fats low so digestion is easy.",
    "Within 45–60 min post-workout: 30–40g protein + carbs (shake + banana, or full meal). This is non-negotiable for gains.",
    Number(trainingDays) >= 4
      ? "With 4+ sessions/week, put your biggest carb meals on lift days — rest days stay higher protein, slightly lower carbs."
      : "Match your bigger carb meals to training days only.",
  ];

  const restDayAdvice = [
    `Rest day ~${restDayCalories || Math.round(calories * 0.95)} kcal — keep protein at ${proteinG}g, trim starches slightly.`,
    "Don't 'earn' food with training. Rest days still need protein for repair; just less rice/kumara if fat loss is the goal.",
    "Sleep and protein beat cardio marathons for body comp on rest days.",
  ];

  const mealTimingAdvice = [
    mealCount <= 3
      ? "3 meals: each must be substantial — roughly equal protein. No tiny breakfasts."
      : mealCount >= 5
      ? "5 feedings: use snacks to hit protein without huge meals. Don't let snacks become biscuits."
      : "4 meals is the sweet spot for most lifters — breakfast, lunch, snack, dinner.",
    "Stop eating 2–3 hours before bed if reflux or sleep suffers; a casein/Greek yoghurt snack is fine if protein is short.",
  ];

  const adherenceTips = [
    "Prep 2 proteins + 1 carb + chopped veg twice a week — decisions kill adherence more than hunger.",
    "Weigh protein foods for 14 days. Eye-balling chicken is the #1 reason 'high protein' plans fail.",
    "If cravings hit at night: high-volume veg + Greek yoghurt + sugar-free cordial/Coke Zero beats a binge.",
    "Missed days happen. Resume the next meal — don't restart Monday.",
  ];

  const supplementAdvice = [
    "Creatine monohydrate 5g daily (any time) — best evidence-backed supplement for strength and lean mass.",
    "Whey is a convenience tool, not magic. Use it to hit protein when whole food is impractical.",
    "Caffeine pre-workout is fine; don't use it to mask bad sleep or under-eating.",
  ];

  let headline = "Nutrition drives most of your visible results — treat this plan like training.";
  if (isFatLoss) {
    headline = "Fat loss is mostly kitchen discipline + high protein. Training keeps the muscle.";
  } else if (isMuscle || isStrength) {
    headline = "You cannot out-train under-eating. Hit protein and calories every day for gains.";
  } else if (isRecomp) {
    headline = "Recomp is slow on purpose: high protein, small deficit, progressive training.";
  }

  const priorityActions = [
    `Log protein first today — get to ${proteinG}g.`,
    `Drink water toward ${waterTargetMl}ml.`,
    "Build plates as: protein → veg → carb → fat.",
    Number(trainingDays) > 0
      ? "On train days, never skip the post-workout protein+carb meal."
      : "Set training days so carbs can be cycled intelligently.",
  ];

  return {
    headline,
    principles,
    dailyRules,
    trainingDayAdvice,
    restDayAdvice,
    mealTimingAdvice,
    adherenceTips,
    supplementAdvice,
    priorityActions,
    perMealProtein,
    summary: `${headline} Target ${calories} kcal and ${proteinG}g protein (~${perMealProtein}g/meal across ${mealCount} meals). ${
      isFatLoss || isRecomp
        ? "Protect muscle with protein at every meal."
        : "Fuel training with carbs around sessions."
    }`,
  };
}
