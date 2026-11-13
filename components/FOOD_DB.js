// components/FOOD_DB.js
// Static-safe food DB for Snack / Expo.
// Merges seed foods + full core pack + gym pack (NZ-friendly, Expo-safe static imports).

import { FOOD_DB_CORE } from "./fooddb/core";
import { FOOD_DB_GYM } from "./fooddb/gym";

const CORE_FOODS = [
  {
    id: "chicken_breast",
    name: "Chicken Breast",
    category: "protein",
    unit: "g",
    per100: { kcal: 165, p: 31, c: 0, f: 3.6 },
    tags: ["protein", "meat", "chicken"],
  },
  {
    id: "lean_beef_mince",
    name: "Lean Beef Mince",
    category: "protein",
    unit: "g",
    per100: { kcal: 170, p: 26, c: 0, f: 7 },
    tags: ["protein", "meat"],
  },
  {
    id: "firm_tofu",
    name: "Firm Tofu",
    category: "protein",
    unit: "g",
    per100: { kcal: 145, p: 15, c: 3, f: 8 },
    tags: ["protein", "vegan", "meat free"],
  },
  {
    id: "greek_yogurt",
    name: "Greek Yogurt",
    category: "dairy",
    unit: "g",
    per100: { kcal: 97, p: 9.5, c: 3.8, f: 5 },
    tags: ["protein", "snack"],
  },
  {
    id: "protein_bar",
    name: "Protein Bar",
    category: "snack",
    unit: "each",
    perServing: { grams: 60, kcal: 200, p: 20, c: 17, f: 7 },
    tags: ["protein", "snack"],
  },
  {
    id: "mars_bar",
    name: "Mars Bar",
    category: "snack",
    unit: "each",
    perServing: { grams: 53, kcal: 228, p: 2, c: 35, f: 8.5 },
    tags: ["chocolate", "high sugar"],
  },
  {
    id: "rice_cooked",
    name: "Rice (Cooked)",
    category: "carb",
    unit: "g",
    per100: { kcal: 130, p: 2.7, c: 28, f: 0.3 },
    tags: ["carb"],
  },
  {
    id: "oats",
    name: "Oats",
    category: "carb",
    unit: "g",
    per100: { kcal: 389, p: 16.9, c: 66.3, f: 6.9 },
    tags: ["carb", "breakfast"],
  },
  {
    id: "banana",
    name: "Banana",
    category: "fruit",
    unit: "each",
    perServing: { grams: 118, kcal: 105, p: 1.3, c: 27, f: 0.3 },
    tags: ["fruit", "snack"],
  },
  {
    id: "broccoli",
    name: "Broccoli",
    category: "veg",
    unit: "g",
    per100: { kcal: 35, p: 2.8, c: 7, f: 0.4, fiber: 3 },
    tags: ["veg"],
  },
  {
    id: "creatine",
    name: "Creatine Monohydrate",
    category: "supplement",
    unit: "scoop",
    perServing: { grams: 5, kcal: 0, p: 0, c: 0, f: 0 },
    tags: ["supplement"],
  },
  {
    id: "whey_protein",
    name: "Whey Protein",
    category: "supplement",
    unit: "scoop",
    perServing: { grams: 30, kcal: 120, p: 24, c: 3, f: 2 },
    tags: ["supplement", "protein"],
  },
  {
    id: "coke_zero",
    name: "Coke Zero",
    category: "drink",
    unit: "bottle",
    perServing: { grams: 600, kcal: 1, p: 0, c: 0, f: 0 },
    tags: ["sugar free", "drink"],
  },
];

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[’']/g, "'");
}

function round1(v) {
  return Math.round((n(v, 0) + Number.EPSILON) * 10) / 10;
}

function normalizeNutrition(input = {}) {
  const kcal = round1(input.kcal ?? input.calories ?? input.cal ?? 0);
  const proteinG = round1(input.proteinG ?? input.protein ?? input.p ?? 0);
  const carbsG = round1(input.carbsG ?? input.carbs ?? input.c ?? 0);
  const fatsG = round1(
    input.fatsG ?? input.fatG ?? input.fats ?? input.fat ?? input.f ?? 0
  );
  const fiberG = round1(input.fiberG ?? input.fiber ?? 0);
  const sugarG = round1(input.sugarG ?? input.sugar ?? 0);

  return {
    kcal,
    calories: kcal,
    cal: kcal,
    p: proteinG,
    c: carbsG,
    f: fatsG,
    fiber: fiberG,
    sugar: sugarG,
    proteinG,
    carbsG,
    fatsG,
    fiberG,
    sugarG,
  };
}

function normalizeServingBlock(block = {}) {
  return {
    grams: round1(block.grams ?? 0),
    ...normalizeNutrition(block),
  };
}

export function normalizeFoodItem(food = {}) {
  return {
    ...food,
    id: cleanText(food.id) || `food_${Math.random().toString(36).slice(2, 9)}`,
    name: cleanText(food.name, "Food"),
    category: cleanText(food.category, "other"),
    unit: cleanText(food.unit, "g"),
    brand: cleanText(food.brand),
    tags: Array.isArray(food.tags)
      ? food.tags.map((t) => cleanText(t)).filter(Boolean)
      : [],
    per100: food.per100 ? normalizeNutrition(food.per100) : null,
    perServing: food.perServing ? normalizeServingBlock(food.perServing) : null,
  };
}

function mergeFoodCatalog() {
  const byId = new Map();
  // Prefer rich pack data over the small CORE_FOODS seed when IDs collide
  [...CORE_FOODS, ...(FOOD_DB_CORE || []), ...(FOOD_DB_GYM || [])].forEach((raw) => {
    const item = normalizeFoodItem(raw);
    if (!item?.id) return;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      return;
    }
    // Merge tags / keep richer nutrition block
    byId.set(item.id, {
      ...existing,
      ...item,
      tags: Array.from(new Set([...(existing.tags || []), ...(item.tags || [])])),
      per100: item.per100 || existing.per100,
      perServing: item.perServing || existing.perServing,
    });
  });
  return Array.from(byId.values());
}

let _FOOD_DB = mergeFoodCatalog();

export function getFoodDb() {
  return _FOOD_DB;
}

// Kept args for backwards compatibility with older callers.
export async function ensureFoodPacksLoaded(_packs = []) {
  if (!_FOOD_DB?.length) _FOOD_DB = mergeFoodCatalog();
  return _FOOD_DB;
}

export function getFoodById(id) {
  const target = norm(id);
  return _FOOD_DB.find((item) => norm(item.id) === target) || null;
}

export function searchFoods(query, opts = {}) {
  const { tagsAny = [], tagsAll = [], limit = 50 } = opts;
  const q = norm(query || "");

  const list = _FOOD_DB.filter((it) => {
    const tags = (it.tags || []).map(norm);

    if (tagsAny.length && !tagsAny.some((t) => tags.includes(norm(t)))) {
      return false;
    }

    if (tagsAll.length && !tagsAll.every((t) => tags.includes(norm(t)))) {
      return false;
    }

    if (!q) return true;

    const hay = [
      it.name,
      it.brand || "",
      it.category || "",
      it.id || "",
      ...(it.tags || []),
    ]
      .filter(Boolean)
      .map(norm)
      .join(" ");

    return hay.includes(q);
  });

  return list.slice(0, limit);
}

export function calcFromFood({ food, grams = 0, qty = 1 } = {}) {
  if (!food) return emptyNutrition();

  const item = normalizeFoodItem(food);

  const treatAsServing =
    item.unit === "serving" ||
    item.unit === "scoop" ||
    item.unit === "each" ||
    item.unit === "bottle" ||
    !!item.perServing;

  if (treatAsServing) {
    const ps = item.perServing || {};
    const mult = Math.max(0, n(qty, 1));

    return normalizeNutrition({
      kcal: ps.kcal * mult,
      p: ps.p * mult,
      c: ps.c * mult,
      f: ps.f * mult,
      fiber: ps.fiber * mult,
      sugar: ps.sugar * mult,
    });
  }

  const per100 = item.per100 || {};
  const mult = Math.max(0, n(grams, 0)) / 100;

  return normalizeNutrition({
    kcal: per100.kcal * mult,
    p: per100.p * mult,
    c: per100.c * mult,
    f: per100.f * mult,
    fiber: per100.fiber * mult,
    sugar: per100.sugar * mult,
  });
}

export function netCarbsOf(nutrition) {
  const normalized = normalizeNutrition(nutrition);
  return round1(Math.max(0, normalized.carbsG - normalized.fiberG));
}

export function emptyNutrition() {
  return normalizeNutrition({
    kcal: 0,
    p: 0,
    c: 0,
    f: 0,
    fiber: 0,
    sugar: 0,
  });
}