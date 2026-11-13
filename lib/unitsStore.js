import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_units_v1';
const DEFAULTS = { weight: 'kg', height: 'cm' };

export async function getUnits() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    return {
      weight: ['kg', 'lb'].includes(parsed?.weight) ? parsed.weight : DEFAULTS.weight,
      height: ['cm', 'in'].includes(parsed?.height) ? parsed.height : DEFAULTS.height,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function setUnits(units) {
  const next = {
    weight: ['kg', 'lb'].includes(units?.weight) ? units.weight : DEFAULTS.weight,
    height: ['cm', 'in'].includes(units?.height) ? units.height : DEFAULTS.height,
  };
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export function convertWeight(value, from, to) {
  const n = Number(value);
  if (!Number.isFinite(n) || from === to) return n;
  if (from === 'kg' && to === 'lb') return Math.round(n * 2.20462 * 10) / 10;
  if (from === 'lb' && to === 'kg') return Math.round((n / 2.20462) * 10) / 10;
  return n;
}

export function convertHeight(value, from, to) {
  const n = Number(value);
  if (!Number.isFinite(n) || from === to) return n;
  if (from === 'cm' && to === 'in') return Math.round((n / 2.54) * 10) / 10;
  if (from === 'in' && to === 'cm') return Math.round(n * 2.54 * 10) / 10;
  return n;
}

export function formatWeight(value, unit) {
  return `${value} ${unit}`;
}

export function formatHeight(value, unit) {
  if (unit === 'in') {
    const totalIn = Math.round(Number(value));
    const ft = Math.floor(totalIn / 12);
    const inches = totalIn % 12;
    return `${ft}'${inches}"`;
  }
  return `${value} cm`;
}
