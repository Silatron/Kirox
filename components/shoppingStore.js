import { loadScopedState, saveScopedState } from "../lib/storeUtils";

export const SHOPPING_KEY = "KIROX_SHOPPING_V1";
export const FREQUENCY_KEY = "KIROX_SHOP_FREQ_V1";

function normalizeQuantity(raw) {
  const n = Math.round(Number(raw || 1));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function normalizeItem(raw) {
  return {
    id:
      String(raw?.id || "").trim() ||
      `shop_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    text: String(raw?.text || "").trim(),
    category: String(raw?.category || "other").trim() || "other",
    done: !!raw?.done,
    selected: !!raw?.selected,
    source: raw?.source ? String(raw.source) : "",
    price: raw?.price ? String(raw.price) : "",
    section: raw?.section ? String(raw.section) : "",
    quantity: normalizeQuantity(raw?.quantity),
    addedAt: raw?.addedAt || new Date().toISOString(),
  };
}

function normalizeFrequencyMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  Object.entries(raw).forEach(([key, value]) => {
    const cleanKey = String(key || "").trim().toLowerCase();
    const n = Number(value);
    if (cleanKey) {
      out[cleanKey] = Number.isFinite(n) ? n : 0;
    }
  });
  return out;
}

/**
 * Shopping list envelope for pickNewer conflict resolution.
 * Legacy bare arrays are still accepted on load.
 */
function unwrapItems(value) {
  if (Array.isArray(value)) {
    return { items: value.map(normalizeItem), updatedAt: "" };
  }
  if (value && typeof value === "object" && Array.isArray(value.items)) {
    return {
      items: value.items.map(normalizeItem),
      updatedAt: String(value.updatedAt || "").trim(),
    };
  }
  return { items: [], updatedAt: "" };
}

function unwrapFrequency(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { map: {}, updatedAt: "" };
  }
  // New envelope shape
  if ("map" in value && ("updatedAt" in value || typeof value.map === "object")) {
    return {
      map: normalizeFrequencyMap(value.map),
      updatedAt: String(value.updatedAt || "").trim(),
    };
  }
  // Legacy bare frequency map
  return { map: normalizeFrequencyMap(value), updatedAt: "" };
}

export async function loadShoppingItems() {
  const loaded = await loadScopedState(SHOPPING_KEY, { items: [], updatedAt: "" });
  return unwrapItems(loaded).items;
}

export async function saveShoppingItems(items) {
  const next = Array.isArray(items) ? items.map(normalizeItem) : [];
  await saveScopedState(SHOPPING_KEY, {
    items: next,
    updatedAt: new Date().toISOString(),
  });
  return next;
}

export async function loadShoppingFrequency() {
  const loaded = await loadScopedState(FREQUENCY_KEY, { map: {}, updatedAt: "" });
  return unwrapFrequency(loaded).map;
}

export async function saveShoppingFrequency(freq) {
  const next = normalizeFrequencyMap(freq);
  await saveScopedState(FREQUENCY_KEY, {
    map: next,
    updatedAt: new Date().toISOString(),
  });
  return next;
}
