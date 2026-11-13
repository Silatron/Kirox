// components/foodDatabase.js
// Compatibility adapter built from FOOD_DB.js so older imports won't explode.

import { getFoodDb } from "./FOOD_DB";

const ALL_FOODS = getFoodDb();

const calcDensityPer100 = (item) => {
  if (item?.per100) {
    return {
      p: Number(item.per100.p || 0),
      c: Number(item.per100.c || 0),
      f: Number(item.per100.f || 0),
    };
  }

  if (item?.perServing) {
    const grams = Number(item.perServing.grams || 0);
    if (grams > 0) {
      return {
        p: (Number(item.perServing.p || 0) / grams) * 100,
        c: (Number(item.perServing.c || 0) / grams) * 100,
        f: (Number(item.perServing.f || 0) / grams) * 100,
      };
    }
  }

  return { p: 0, c: 0, f: 0 };
};

const generateDatabase = () => {
  const db = {
    main_p: {},
    main_c: {},
    fats: {},
    veg: [],
    snack: [],
    breakfast: [],
  };

  (ALL_FOODS || []).forEach((item) => {
    if (!item?.name) return;

    const { p, c, f } = calcDensityPer100(item);

    if (
      item.category === "fat" ||
      item.category === "pantry" ||
      (item.category === "dairy" && f > 20)
    ) {
      db.fats[item.name] = f;
      return;
    }

    const isSupplementProtein = item.category === "supplement" && item.sub === "protein";
    if (
      item.category === "protein" ||
      (item.category === "dairy" && p > 8) ||
      isSupplementProtein
    ) {
      db.main_p[item.name] = p;
      return;
    }

    if (item.category === "carb") {
      db.main_c[item.name] = c;
      return;
    }

    if (item.category === "veg") {
      db.veg.push(item.name);
      return;
    }

    let serveAmount = 100;
    let serveUnit = "g";
    if (Array.isArray(item.servings) && item.servings.length > 0) {
      serveAmount = Number(item.servings[0].grams || 100);
      serveUnit = item.servings[0].label || "serving";
    } else if (item.perServing) {
      serveAmount = Number(item.perServing.grams || 100);
      serveUnit = item.unit || "serving";
    }

    db.snack.push({
      name: item.name,
      p: (p * serveAmount) / 100,
      c: (c * serveAmount) / 100,
      f: (f * serveAmount) / 100,
      amount: 1,
      unit: serveUnit,
    });
  });

  return db;
};

export const FOOD_DB = generateDatabase();
