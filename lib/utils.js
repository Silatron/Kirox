// lib/utils.js
// Shared utility functions used across stores and helpers.

export function n(value, fallback = 0) {
  const x = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

export function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function makeId(prefix = "id") {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now()}`;
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function safeArray(value, fallback = []) {
  return Array.isArray(value) ? value : fallback;
}

// Review + planner synthesis helpers — used to make recommended actions,
// narratives, and adaptive tasks data-rich and personalized.
export function safePercent(value, total, fallback = 0) {
  const v = Number(value);
  const t = Number(total);
  if (!t || !Number.isFinite(v)) return fallback;
  return Math.round((v / t) * 100);
}

export function formatDelta(value, unit = '', positivePrefix = '+') {
  const v = Number(value);
  if (!Number.isFinite(v)) return '';
  const prefix = v > 0 ? positivePrefix : '';
  return `${prefix}${v}${unit ? ' ' + unit : ''}`;
}

// Common date key helpers (moved from stores to reduce duplication)
export function formatDateKey(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const yyyy = String(dt.getFullYear());
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function keyToDate(key) {
  const [y, m, d] = String(key || "")
    .split("-")
    .map((x) => parseInt(x, 10));
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}