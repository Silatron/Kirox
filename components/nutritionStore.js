import { queueCoachBrainRefresh } from "../lib/coachBrainRefreshQueue";
import {
    deleteScopedState,
    loadScopedState,
    saveScopedState,
} from "../lib/storeUtils";
import { formatDateKey, keyToDate } from "../lib/utils";
import { calcFromFood, getFoodDb, normalizeFoodItem } from "./FOOD_DB";

export const REAL_PLAN_KEY = "kirox_nutrition_plan_v2";
export const LOG_PREFIX = "nutrition_log_";
export const WATER_PREFIX = "water_log_";
export const PANTRY_KEY = "kirox_nutrition_pantry_v1";
export const SAVED_MEALS_KEY = "kirox_saved_meals_v1";
export const FAVORITES_KEY = "kirox_nutrition_favorites_v1";
export const RECIPES_KEY = "kirox_nutrition_recipes_v1";
export const SETTINGS_KEY = "kirox_nutrition_settings_v1";
export const DEFAULT_WATER_TARGET_ML = 3000;

const BARCODE_OVERRIDES = {
  "9300675000315": {
    name: "Coke Zero",
    brand: "Coca-Cola",
    amount: 1,
    unit: "bottle",
    perServing: { kcal: 1, p: 0, c: 0, f: 0 },
    category: "drink",
    tags: ["sugar free", "zero sugar"],
  },
  "5000159484695": {
    name: "Mars Bar",
    brand: "Mars",
    amount: 1,
    unit: "each",
    perServing: { kcal: 228, p: 2, c: 35, f: 8.5 },
    category: "snack",
    tags: ["chocolate", "high sugar"],
  },
  "9415007000016": {
    name: "Chicken Breast",
    brand: "Generic",
    amount: 150,
    unit: "g",
    per100: { kcal: 165, p: 30.7, c: 0, f: 3.6 },
    category: "protein",
    tags: ["meat", "chicken"],
  },
  "9400553000159": {
    name: "Firm Tofu",
    brand: "Generic",
    amount: 150,
    unit: "g",
    per100: { kcal: 120, p: 14.7, c: 2.7, f: 6.7 },
    category: "protein",
    tags: ["vegan", "meat free"],
  },
};

function n(v, fallback = 0) {
  if (v == null) return fallback;
  const s = String(v).trim().replace(",", ".");
  if (!s) return fallback;
  const x = Number(s);
  return Number.isFinite(x) ? x : fallback;
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}_${Date.now()}`;
}

export function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function normalizeMacros(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    proteinG: n(source.proteinG, n(source.protein, n(source.p, 0))),
    carbsG: n(source.carbsG, n(source.carbs, n(source.c, 0))),
    fatsG: n(source.fatsG, n(source.fatG, n(source.fats, n(source.fat, n(source.f, 0))))),
    fiberG: n(source.fiberG, n(source.fiber, 0)),
    sugarG: n(source.sugarG, n(source.sugar, 0)),
  };
}

export function toLegacyMacros(macros = {}) {
  const m = normalizeMacros(macros);
  return {
    p: m.proteinG,
    c: m.carbsG,
    f: m.fatsG,
    fiber: m.fiberG,
    sugar: m.sugarG,
  };
}

export function normalizeLoggedFood(foodItem = {}) {
  const macros = normalizeMacros(foodItem?.macros || foodItem);
  const calories = n(foodItem?.calories, n(foodItem?.kcal, n(foodItem?.cal, 0)));
  const quantity = Math.max(0.01, n(foodItem?.quantity, n(foodItem?.amount, 1)));

  return {
    ...foodItem,
    id: cleanText(foodItem?.id) || uid("food"),
    name: cleanText(foodItem?.name || foodItem?.label, "Food"),
    label: cleanText(foodItem?.label || foodItem?.name, "Food"),
    brand: cleanText(foodItem?.brand),
    category: cleanText(foodItem?.category, "other"),
    amount: quantity,
    quantity,
    unit: cleanText(foodItem?.unit, "each"),
    calories,
    kcal: calories,
    cal: calories,
    macros,
    tags: asArray(foodItem?.tags).map((x) => cleanText(x)).filter(Boolean),
    notes: cleanText(foodItem?.notes),
    loggedAt: cleanText(foodItem?.loggedAt) || nowIso(),
  };
}

function recoverAmount(item) {
  const unit = cleanText(item?.unit, "g");
  if (unit === "ml") return 200;
  if (unit === "each" || unit === "whole" || unit === "cloves" || unit === "bottle" || unit === "scoop") return 1;
  return 100;
}

function normalizeMealOption(option = {}, idx = 0) {
  const items = asArray(option?.items).map((raw) => {
    const item = normalizeLoggedFood(raw);
    if (item.amount <= 0.01) {
      item.amount = recoverAmount(raw);
      item.quantity = item.amount;
    }
    return item;
  });
  const macros = normalizeMacros(option?.macros || {});
  const calories = n(option?.calories, n(option?.kcal, n(option?.cal, 0)));
  return {
    ...option,
    id: cleanText(option?.id) || `meal_option_${idx + 1}`,
    name: cleanText(option?.name || option?.title, `Option ${idx + 1}`),
    title: cleanText(option?.title || option?.name, `Option ${idx + 1}`),
    items,
    recipe: asArray(option?.recipe),
    calories,
    kcal: calories,
    cal: calories,
    macros,
    tags: asArray(option?.tags).map((x) => cleanText(x)).filter(Boolean),
    coachNote: cleanText(option?.coachNote),
    targetCalories: n(option?.targetCalories, 0) || undefined,
    targetProteinG: n(option?.targetProteinG, 0) || undefined,
  };
}

function normalizePlanMeals(meals = []) {
  return asArray(meals).map((meal, idx) => {
    const options = asArray(meal?.options).map((option, optionIdx) => normalizeMealOption(option, optionIdx));
    const selectedOptionIndex = Math.max(0, Math.min(options.length - 1, Math.round(n(meal?.selectedOptionIndex, 0))));
    const selected = options[selectedOptionIndex] || options[0] || null;
    return {
      ...meal,
      id: cleanText(meal?.id) || `meal_${idx + 1}`,
      label: cleanText(meal?.label || meal?.title || meal?.name, `Meal ${idx + 1}`),
      title: cleanText(meal?.title || meal?.label || meal?.name, `Meal ${idx + 1}`),
      name: cleanText(meal?.name || meal?.label || meal?.title, `Meal ${idx + 1}`),
      time: cleanText(meal?.time),
      selectedOptionIndex,
      options,
      items: selected?.items || [],
      macros: normalizeMacros(meal?.macros || selected?.macros || {}),
      calories: n(meal?.calories, selected?.calories || 0),
      mealType: cleanText(meal?.mealType || meal?.type, "meal"),
      targetCalories: n(meal?.targetCalories, selected?.targetCalories || 0) || undefined,
      targetProteinG: n(meal?.targetProteinG, selected?.targetProteinG || 0) || undefined,
      coachTip: cleanText(meal?.coachTip || selected?.coachNote),
    };
  });
}

export function normalizeNutritionPlan(plan = {}) {
  const safePlan = plan && typeof plan === "object" ? plan : {};
  const rootMacros = normalizeMacros(safePlan?.macros || safePlan?.targets?.macros || {});
  const targetMacros = normalizeMacros(safePlan?.targets?.macros || rootMacros);
  const calories = n(safePlan?.calories, n(safePlan?.targets?.calories, 0));
  const waterTargetMl = n(safePlan?.waterTargetMl, n(safePlan?.targets?.waterTargetMl, DEFAULT_WATER_TARGET_ML));
  return {
    ...safePlan,
    updatedAt: cleanText(safePlan?.updatedAt) || nowIso(),
    calories,
    kcal: calories,
    cal: calories,
    waterTargetMl,
    macros: rootMacros,
    meals: normalizePlanMeals(safePlan?.meals),
    recipes: asArray(safePlan?.recipes),
    groceryList: asArray(safePlan?.groceryList),
    coaching: safePlan?.coaching && typeof safePlan.coaching === "object" ? safePlan.coaching : null,
    preferences: {
      budgetMode: !!safePlan?.preferences?.budgetMode,
      easyMeals: safePlan?.preferences?.easyMeals !== false,
      highProtein: safePlan?.preferences?.highProtein !== false,
      glutenFree: !!safePlan?.preferences?.glutenFree,
      dairyFree: !!safePlan?.preferences?.dairyFree,
      meatFree: !!safePlan?.preferences?.meatFree,
      dietStyle: cleanText(safePlan?.preferences?.dietStyle || safePlan?.meta?.dietStyle, "Balanced"),
      mealTiming: cleanText(safePlan?.preferences?.mealTiming, "4 meals"),
      varietyLevel: cleanText(safePlan?.preferences?.varietyLevel, "Balanced"),
      weeklyCalorieTarget: n(safePlan?.preferences?.weeklyCalorieTarget, 0),
      weeklyProteinTarget: n(safePlan?.preferences?.weeklyProteinTarget, 0),
      weeklyCardioMinutes: n(safePlan?.preferences?.weeklyCardioMinutes, 90),
    },
    targets: {
      ...(safePlan?.targets || {}),
      calories,
      waterTargetMl,
      macros: targetMacros,
    },
  };
}

function scaleFoodItem(foodItem, qty = 1) {
  const safeQty = Math.max(0.01, n(qty, 1));
  const base = normalizeLoggedFood(foodItem);
  // Database foods carry per100 / perServing blocks; AI, scanned, manual and
  // already-logged items carry their own calories for the portion described.
  const hasPer100 = !!foodItem?.per100 && (base.unit === "g" || base.unit === "ml");
  const hasPerServing = !!foodItem?.perServing;

  let macros;
  let calories;
  let amount = safeQty;

  if (hasPer100) {
    const computed = calcFromFood({ food: { ...foodItem, unit: "g", perServing: null }, grams: safeQty, qty: 1 });
    macros = normalizeMacros(computed);
    calories = n(computed?.kcal, n(computed?.calories, 0));
  } else if (hasPerServing) {
    const computed = calcFromFood({ food: foodItem, qty: safeQty, grams: 0 });
    macros = normalizeMacros(computed);
    calories = n(computed?.kcal, n(computed?.calories, 0));
  } else {
    // qty is a multiplier of the stated portion
    amount = Number((base.amount * safeQty).toFixed(2));
    macros = {
      proteinG: Number((base.macros.proteinG * safeQty).toFixed(2)),
      carbsG: Number((base.macros.carbsG * safeQty).toFixed(2)),
      fatsG: Number((base.macros.fatsG * safeQty).toFixed(2)),
      fiberG: Number((base.macros.fiberG * safeQty).toFixed(2)),
      sugarG: Number((base.macros.sugarG * safeQty).toFixed(2)),
    };
    calories = Number((base.calories * safeQty).toFixed(2));
  }

  return normalizeLoggedFood({
    ...base,
    amount,
    quantity: amount,
    calories,
    kcal: calories,
    cal: calories,
    macros,
  });
}

function buildAlternative(name, reason, payload = {}) {
  return normalizeLoggedFood({
    ...payload,
    id: payload?.id || uid("alt"),
    name,
    label: name,
    reason,
    amount: n(payload?.amount, 1),
    quantity: n(payload?.quantity, n(payload?.amount, 1)),
    unit: cleanText(payload?.unit, "each"),
    calories: n(payload?.calories, 0),
    macros: normalizeMacros(payload?.macros || {}),
    category: cleanText(payload?.category, "other"),
    tags: asArray(payload?.tags),
  });
}

export function getFoodAlternatives(subject, filters = {}) {
  const joined = [
    subject?.name || subject?.label || "",
    ...asArray(subject?.items).map((x) => x?.name || ""),
    ...asArray(subject?.tags),
    subject?.category || "",
  ]
    .join(" ")
    .toLowerCase();

  let pool = [];

  if (/(mars|snickers|twix|chocolate|candy|lolly|bar|dessert|sugary|high sugar|soft drink|cola)/.test(joined)) {
    pool = [
      buildAlternative("Protein Bar", "Higher protein, steadier snack option", {
        amount: 1,
        unit: "each",
        calories: 200,
        macros: { proteinG: 20, carbsG: 17, fatsG: 7 },
        category: "snack",
        tags: ["high protein"],
      }),
      buildAlternative("Greek Yogurt + Berries", "Sweeter feel without the sugar crash", {
        amount: 1,
        unit: "serving",
        calories: 180,
        macros: { proteinG: 17, carbsG: 15, fatsG: 4 },
        category: "snack",
        tags: ["lower sugar"],
      }),
      buildAlternative("Rice Cakes + Cottage Cheese", "Crunchy, lighter, and protein-friendly", {
        amount: 1,
        unit: "serving",
        calories: 155,
        macros: { proteinG: 13, carbsG: 17, fatsG: 3 },
        category: "snack",
        tags: ["budget"],
      }),
    ];
  } else if (/(chicken|beef|steak|meat|mince|pork|turkey|ham)/.test(joined)) {
    pool = [
      buildAlternative("Firm Tofu", "Meat-free protein swap that works in most meals", {
        amount: 150,
        unit: "g",
        calories: 180,
        macros: { proteinG: 22, carbsG: 4, fatsG: 10 },
        category: "protein",
        tags: ["meat free", "vegan"],
      }),
      buildAlternative("Tempeh", "Higher protein plant option with a firmer bite", {
        amount: 150,
        unit: "g",
        calories: 290,
        macros: { proteinG: 28, carbsG: 14, fatsG: 12 },
        category: "protein",
        tags: ["meat free", "vegan"],
      }),
      buildAlternative("Turkey Mince", "Lean meat option if you still want animal protein", {
        amount: 150,
        unit: "g",
        calories: 210,
        macros: { proteinG: 32, carbsG: 0, fatsG: 8 },
        category: "protein",
        tags: ["high protein"],
      }),
    ];
  } else if (/(bread|wrap|pasta|wheat|flour)/.test(joined)) {
    pool = [
      buildAlternative("Gluten Free Wrap", "Easier gluten-free swap", {
        amount: 1,
        unit: "each",
        calories: 140,
        macros: { proteinG: 4, carbsG: 23, fatsG: 3 },
        category: "carb",
        tags: ["gluten free"],
      }),
      buildAlternative("Rice", "Simple gluten-free carb base", {
        amount: 150,
        unit: "g",
        calories: 195,
        macros: { proteinG: 4, carbsG: 42, fatsG: 0.5 },
        category: "carb",
        tags: ["gluten free", "budget"],
      }),
      buildAlternative("Potato", "Cheap carb option that suits most meals", {
        amount: 250,
        unit: "g",
        calories: 190,
        macros: { proteinG: 5, carbsG: 42, fatsG: 0 },
        category: "carb",
        tags: ["gluten free", "budget"],
      }),
    ];
  } else if (/(milk|yogurt|ice cream|dairy|cheese)/.test(joined)) {
    pool = [
      buildAlternative("Unsweetened Soy Yogurt", "Dairy-free lower sugar option", {
        amount: 1,
        unit: "serving",
        calories: 120,
        macros: { proteinG: 8, carbsG: 6, fatsG: 5 },
        category: "snack",
        tags: ["dairy free"],
      }),
      buildAlternative("Protein Yogurt", "Higher protein dairy option", {
        amount: 1,
        unit: "serving",
        calories: 145,
        macros: { proteinG: 17, carbsG: 10, fatsG: 3 },
        category: "snack",
        tags: ["high protein"],
      }),
      buildAlternative("Coconut Yogurt Unsweetened", "Plant-based option for a softer swap", {
        amount: 1,
        unit: "serving",
        calories: 130,
        macros: { proteinG: 2, carbsG: 6, fatsG: 11 },
        category: "snack",
        tags: ["dairy free", "vegan"],
      }),
    ];
  } else {
    pool = [
      buildAlternative("Protein Yogurt", "Easy higher-protein default swap", {
        amount: 1,
        unit: "serving",
        calories: 145,
        macros: { proteinG: 17, carbsG: 10, fatsG: 3 },
        category: "snack",
        tags: ["high protein"],
      }),
      buildAlternative("Fruit + Nuts", "Simple whole-food alternative", {
        amount: 1,
        unit: "serving",
        calories: 190,
        macros: { proteinG: 6, carbsG: 18, fatsG: 10 },
        category: "snack",
        tags: ["budget"],
      }),
      buildAlternative("Tofu Bowl Add-On", "Flexible meat-free protein add-in", {
        amount: 120,
        unit: "g",
        calories: 145,
        macros: { proteinG: 18, carbsG: 3, fatsG: 8 },
        category: "protein",
        tags: ["meat free"],
      }),
    ];
  }

  if (filters?.glutenFree) pool = pool.filter((item) => !item.tags.includes("contains gluten") && (item.tags.includes("gluten free") || item.category !== "carb"));
  if (filters?.meatFree) pool = pool.filter((item) => item.tags.includes("meat free") || item.tags.includes("vegan") || !/(chicken|beef|turkey|ham)/i.test(item.name));
  if (filters?.dairyFree) pool = pool.filter((item) => item.tags.includes("dairy free") || !/(yogurt|cheese|milk)/i.test(item.name));
  if (filters?.highProtein) pool = pool.sort((a, b) => b.macros.proteinG - a.macros.proteinG);
  return pool;
}

const BARCODE_CACHE_KEY = "kirox_barcode_cache_v1";

async function getBarcodeCache() {
  return await safeLoad(BARCODE_CACHE_KEY, {});
}

function mapOffProduct(code, product) {
  const nu = product?.nutriments || {};
  const kcal100 = n(nu["energy-kcal_100g"], nu["energy-kcal"] > 0 ? nu["energy-kcal"] : (n(nu["energy_100g"]) / 4.184));
  return {
    name: cleanText(product?.product_name || product?.product_name_en, "Unknown Food"),
    brand: cleanText(product?.brands),
    amount: 100,
    unit: "g",
    per100: {
      kcal: Math.round(kcal100 * 10) / 10,
      p: Math.round(n(nu["proteins_100g"]) * 10) / 10,
      c: Math.round(n(nu["carbohydrates_100g"]) * 10) / 10,
      f: Math.round(n(nu["fat_100g"]) * 10) / 10,
      fiber: Math.round(n(nu["fiber_100g"]) * 10) / 10,
      sugar: Math.round(n(nu["sugars_100g"]) * 10) / 10,
    },
    category: "other",
    tags: [],
  };
}

export async function lookupFoodByBarcode(barcode) {
  const code = String(barcode || "").replace(/\D/g, "");
  if (!code) return null;

  const override = BARCODE_OVERRIDES[code];
  if (override) return normalizeLoggedFood({ ...override, barcode: code });

  const cache = await getBarcodeCache();
  if (cache[code]) return normalizeLoggedFood({ ...cache[code], barcode: code });

  try {
    const resp = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_en,brands,nutriments`
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data?.status !== 1 || !data?.product) return null;

    const mapped = mapOffProduct(code, data.product);
    const nextCache = { ...cache, [code]: mapped };
    safeSave(BARCODE_CACHE_KEY, nextCache).catch(() => {});
    return normalizeLoggedFood({ ...mapped, barcode: code });
  } catch {
    return null;
  }
}

async function safeLoad(key, fallback) {
  try {
    const value = await loadScopedState(key, fallback);
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}

async function safeSave(key, value) {
  try {
    await saveScopedState(key, value);
    return true;
  } catch {
    return false;
  }
}

export async function loadNutritionPlan() {
  try {
    const parsed = await loadScopedState(REAL_PLAN_KEY, null);
    return parsed ? normalizeNutritionPlan(parsed) : null;
  } catch {
    return null;
  }
}

export async function saveNutritionPlan(plan) {
  try {
    const normalized = normalizeNutritionPlan({ ...(plan || {}), updatedAt: nowIso() });
    await saveScopedState(REAL_PLAN_KEY, normalized);
    return { ok: true, plan: normalized };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export async function clearNutritionPlan() {
  try {
    await deleteScopedState(REAL_PLAN_KEY);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function loadNutritionLog(dateKey = todayKey()) {
  const key = LOG_PREFIX + dateKey;
  const parsed = await safeLoad(key, { items: [] });
  const items = Array.isArray(parsed) ? parsed : asArray(parsed?.items);
  return items.map(normalizeLoggedFood);
}

export async function saveNutritionLog(dateKey = todayKey(), items = []) {
  const key = LOG_PREFIX + dateKey;
  const normalized = asArray(items).map(normalizeLoggedFood);
  const payload = { items: normalized, updatedAt: nowIso() };
  const ok = await safeSave(key, payload);
  if (ok && normalized.length > 0) markNutritionDayLogged(dateKey).catch(() => {});
  if (ok) {
    queueCoachBrainRefresh(1200, "nutrition_log_saved");
    if (normalized.length > 0) {
      import("../lib/todayActionStore")
        .then((mod) => mod.tryAutoCompleteTodayAction("nutrition_log_saved", dateKey))
        .catch(() => {});
    }
  }
  return ok ? { ok: true, items: normalized } : { ok: false, error: "Could not save nutrition log" };
}

export async function addFoodToLog(dateKey, foodItem, qty = 1) {
  const logDateKey = dateKey || todayKey();
  const current = await loadNutritionLog(logDateKey);
  const entry = scaleFoodItem(foodItem, qty);
  const next = [...current, { ...entry, instanceId: uid("log") }];
  const result = await saveNutritionLog(logDateKey, next);
  return { ...result, item: entry, items: next };
}

export async function removeFoodFromLog(dateKey, instanceId) {
  const items = await loadNutritionLog(dateKey);
  const next = items.filter((item) => item.instanceId !== instanceId);
  return await saveNutritionLog(dateKey, next);
}

export async function getWaterForDate(dateKey = todayKey()) {
  const value = await safeLoad(WATER_PREFIX + dateKey, 0);
  if (value && typeof value === "object") return n(value?.water, 0);
  return n(value, 0);
}

export async function addWaterForDate(dateKey = todayKey(), ml = 250) {
  const current = await getWaterForDate(dateKey);
  const next = current + Math.max(0, n(ml, 250));
  await safeSave(WATER_PREFIX + dateKey, { water: next, updatedAt: nowIso() });
  queueCoachBrainRefresh(1400, "water_logged");
  // Auto-complete water action only once today's time-of-day target is met
  try {
    const plan = await loadNutritionPlan().catch(() => null);
    const target = n(plan?.waterTarget ?? plan?.targets?.waterMl, 3000);
    const hour = new Date().getHours();
    const threshold = hour < 12 ? 0.2 : hour < 17 ? 0.5 : 0.75;
    if (target > 0 && next >= target * threshold) {
      import("../lib/todayActionStore")
        .then((mod) => mod.tryAutoCompleteTodayAction("water_logged", dateKey))
        .catch(() => {});
    }
  } catch {}
  return { ok: true, water: next };
}

export async function loadPantry() {
  const data = await safeLoad(PANTRY_KEY, { items: [] });
  return asArray(data?.items).map((item) => ({
    ...normalizeLoggedFood(item),
    pantryQty: n(item?.pantryQty, n(item?.amount, 1)),
    pantryUnit: cleanText(item?.pantryUnit || item?.unit, item?.unit || "each"),
    updatedAt: cleanText(item?.updatedAt) || nowIso(),
  }));
}

export async function savePantry(items = []) {
  const payload = {
    items: asArray(items).map((item) => ({
      ...normalizeLoggedFood(item),
      pantryQty: n(item?.pantryQty, n(item?.amount, 1)),
      pantryUnit: cleanText(item?.pantryUnit || item?.unit, item?.unit || "each"),
      updatedAt: cleanText(item?.updatedAt) || nowIso(),
    })),
    updatedAt: nowIso(),
  };
  const ok = await safeSave(PANTRY_KEY, payload);
  return ok ? { ok: true, items: payload.items } : { ok: false, error: "Could not save pantry" };
}

export async function addPantryItem(foodItem, pantryQty = 1) {
  const current = await loadPantry();
  const normalized = normalizeLoggedFood(foodItem);
  const key = cleanText(normalized.name).toLowerCase();
  const existing = current.find((item) => cleanText(item.name).toLowerCase() === key);
  let next;
  if (existing) {
    next = current.map((item) =>
      cleanText(item.name).toLowerCase() !== key
        ? item
        : {
            ...item,
            pantryQty: Number((n(item.pantryQty, 0) + n(pantryQty, 1)).toFixed(2)),
            updatedAt: nowIso(),
          }
    );
  } else {
    next = [...current, { ...normalized, pantryQty: Math.max(0.01, n(pantryQty, 1)), pantryUnit: normalized.unit, updatedAt: nowIso() }];
  }
  return await savePantry(next);
}

export async function updatePantryItem(itemId, patch = {}) {
  const current = await loadPantry();
  const next = current.map((item) =>
    item.id !== itemId
      ? item
      : {
          ...item,
          ...patch,
          pantryQty: Math.max(0, n(patch?.pantryQty, item.pantryQty)),
          updatedAt: nowIso(),
        }
  );
  return await savePantry(next);
}

export async function removePantryItem(itemId) {
  const current = await loadPantry();
  const next = current.filter((item) => item.id !== itemId);
  return await savePantry(next);
}

export async function loadSavedMeals() {
  const data = await safeLoad(SAVED_MEALS_KEY, { items: [] });
  return asArray(data?.items);
}

export async function saveSavedMeals(items = []) {
  const payload = { items: asArray(items), updatedAt: nowIso() };
  const ok = await safeSave(SAVED_MEALS_KEY, payload);
  return ok ? { ok: true, items: payload.items } : { ok: false, error: "Could not save meals" };
}

export async function addSavedMeal(meal) {
  const current = await loadSavedMeals();
  const normalized = {
    ...meal,
    id: cleanText(meal?.id) || uid("saved_meal"),
    name: cleanText(meal?.name || meal?.label, "Saved Meal"),
    items: asArray(meal?.items).map(normalizeLoggedFood),
    macros: normalizeMacros(meal?.macros || {}),
    calories: n(meal?.calories, 0),
    createdAt: cleanText(meal?.createdAt) || nowIso(),
  };
  return await saveSavedMeals([normalized, ...current]);
}

export async function loadFavoriteFoods() {
  const data = await safeLoad(FAVORITES_KEY, { items: [] });
  return asArray(data?.items).map(normalizeLoggedFood);
}

export async function saveFavoriteFoods(items = []) {
  const payload = { items: asArray(items).map(normalizeLoggedFood), updatedAt: nowIso() };
  const ok = await safeSave(FAVORITES_KEY, payload);
  return ok ? { ok: true, items: payload.items } : { ok: false, error: "Could not save favorites" };
}

export async function toggleFavoriteFood(foodItem) {
  const current = await loadFavoriteFoods();
  const normalized = normalizeLoggedFood(foodItem);
  const exists = current.some((item) => cleanText(item.name).toLowerCase() === cleanText(normalized.name).toLowerCase());
  const next = exists
    ? current.filter((item) => cleanText(item.name).toLowerCase() !== cleanText(normalized.name).toLowerCase())
    : [normalized, ...current];
  return await saveFavoriteFoods(next);
}

export async function loadRecipes() {
  const data = await safeLoad(RECIPES_KEY, { items: [] });
  return asArray(data?.items);
}

export async function saveRecipes(items = []) {
  const payload = { items: asArray(items), updatedAt: nowIso() };
  const ok = await safeSave(RECIPES_KEY, payload);
  return ok ? { ok: true, items: payload.items } : { ok: false, error: "Could not save recipes" };
}

export async function addRecipe(recipe) {
  const current = await loadRecipes();
  const normalized = {
    ...recipe,
    id: cleanText(recipe?.id) || uid("recipe"),
    title: cleanText(recipe?.title || recipe?.name, "Recipe"),
    ingredients: asArray(recipe?.ingredients),
    method: asArray(recipe?.method),
    tags: asArray(recipe?.tags),
    macros: normalizeMacros(recipe?.macros || {}),
    calories: n(recipe?.calories, 0),
    createdAt: cleanText(recipe?.createdAt) || nowIso(),
  };
  return await saveRecipes([normalized, ...current]);
}

export async function loadNutritionSettings() {
  const data = await safeLoad(SETTINGS_KEY, {
    weeklyTargets: { calories: 0, proteinG: 0, cardioMinutes: 90 },
    dietary: { budgetMode: false, easyMeals: true, highProtein: true, glutenFree: false, dairyFree: false, meatFree: false },
  });
  return data;
}

export async function saveNutritionSettings(settings = {}) {
  const next = {
    ...(await loadNutritionSettings()),
    ...(settings || {}),
    updatedAt: nowIso(),
  };
  const ok = await safeSave(SETTINGS_KEY, next);
  return ok ? { ok: true, settings: next } : { ok: false, error: "Could not save nutrition settings" };
}

export function buildMealFromFoods(name, foods = []) {
  const items = asArray(foods).map(normalizeLoggedFood);
  const totals = items.reduce(
    (acc, item) => {
      acc.calories += n(item.calories, 0);
      acc.proteinG += n(item.macros?.proteinG, 0);
      acc.carbsG += n(item.macros?.carbsG, 0);
      acc.fatsG += n(item.macros?.fatsG, 0);
      return acc;
    },
    { calories: 0, proteinG: 0, carbsG: 0, fatsG: 0 }
  );
  return {
    id: uid("meal"),
    name: cleanText(name, "Custom Meal"),
    items,
    calories: Math.round(totals.calories),
    macros: totals,
    createdAt: nowIso(),
  };
}

export function suggestMealsFromPantry(pantry = [], prefs = {}) {
  const items = asArray(pantry);
  if (!items.length) return [];
  const proteins = items.filter((x) => /protein|meat|vegan|tofu|egg|dairy/i.test(`${x.category} ${(x.tags || []).join(" ")} ${x.name}`));
  const carbs = items.filter((x) => /carb|rice|oats|potato|wrap|bread|fruit/i.test(`${x.category} ${(x.tags || []).join(" ")} ${x.name}`));
  const veg = items.filter((x) => /veg|vegetable|salad|broccoli|spinach|capsicum|tomato/i.test(`${x.category} ${(x.tags || []).join(" ")} ${x.name}`));
  const fats = items.filter((x) => /fat|nut|avocado|peanut|oil|cheese/i.test(`${x.category} ${(x.tags || []).join(" ")} ${x.name}`));

  const ideas = [];
  if (proteins[0] && carbs[0]) {
    ideas.push(buildMealFromFoods("Protein + Carb Bowl", [proteins[0], carbs[0], ...(veg[0] ? [veg[0]] : [])]));
  }
  if (prefs?.easyMeals !== false && proteins[1]) {
    ideas.push(buildMealFromFoods("Quick Protein Snack", [proteins[1], ...(carbs[1] ? [carbs[1]] : [])]));
  }
  if (prefs?.budgetMode && proteins[0]) {
    ideas.push(buildMealFromFoods("Budget Prep Box", [proteins[0], ...(carbs[0] ? [carbs[0]] : []), ...(veg[0] ? [veg[0]] : [])]));
  }
  if (fats[0] && proteins[0]) {
    ideas.push(buildMealFromFoods("Higher Satiety Plate", [proteins[0], fats[0], ...(veg[0] ? [veg[0]] : [])]));
  }
  return ideas.slice(0, 6);
}

const NUTRITION_STREAK_KEY = "kirox_nutrition_streak_v1";

export async function markNutritionDayLogged(dk = todayKey()) {
  const days = await safeLoad(NUTRITION_STREAK_KEY, []);
  const arr = Array.isArray(days) ? days : [];
  if (!arr.includes(dk)) await safeSave(NUTRITION_STREAK_KEY, [...arr, dk]);
}

export async function computeNutritionStreak() {
  const days = await safeLoad(NUTRITION_STREAK_KEY, []);
  const set = new Set(Array.isArray(days) ? days : []);
  let streak = 0;
  const d = new Date();
  while (streak < 365) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!set.has(k)) break;
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

export function searchLocalFoods(query = "", opts = {}) {
  const all = getFoodDb ? getFoodDb() : [];
  const q = cleanText(query).toLowerCase();
  let items = all;
  if (q) {
    items = items.filter((item) => `${item.name} ${item.category} ${(item.tags || []).join(" ")}`.toLowerCase().includes(q));
  }
  if (opts?.tagsAny?.length) {
    items = items.filter((item) => opts.tagsAny.some((tag) => (item.tags || []).map((x) => String(x).toLowerCase()).includes(String(tag).toLowerCase())));
  }
  return items.map(normalizeFoodItem);
}

// New aggregate helpers for better data access (addresses limited querying in nutrition)
export async function getDailyNutritionTotals(dateKey = todayKey()) {
  const items = await loadNutritionLog(dateKey);
  const water = await getWaterForDate(dateKey);
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fats = 0;
  // Logged entries already store totals for the portion eaten
  asArray(items).forEach((item) => {
    const base = normalizeLoggedFood(item);
    calories += n(base.calories);
    protein += n(base.macros.proteinG);
    carbs += n(base.macros.carbsG);
    fats += n(base.macros.fatsG);
  });
  return {
    dateKey,
    calories: Math.round(calories),
    proteinG: Math.round(protein),
    carbsG: Math.round(carbs),
    fatsG: Math.round(fats),
    waterMl: n(water, 0),
    loggedItems: asArray(items).length,
  };
}

export async function getNutritionSummaryForWeek(startDateKey, endDateKey) {
  const summaries = [];
  let totalCals = 0;
  let totalProtein = 0;
  let daysLogged = 0;
  const start = keyToDate(startDateKey);
  const end = keyToDate(endDateKey);
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const dk = formatDateKey(d);
    const day = await getDailyNutritionTotals(dk);
    summaries.push(day);
    if (day.loggedItems > 0) {
      daysLogged++;
      totalCals += day.calories;
      totalProtein += day.proteinG;
    }
  }
  return {
    startDateKey,
    endDateKey,
    daysLogged,
    avgCalories: daysLogged ? Math.round(totalCals / daysLogged) : 0,
    avgProteinG: daysLogged ? Math.round(totalProtein / daysLogged) : 0,
    dailySummaries: summaries,
  };
}

export async function getNutritionSummaryForRange(startDateKey, endDateKey) {
  return getNutritionSummaryForWeek(startDateKey, endDateKey); // alias for flexibility
}
