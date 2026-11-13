import { queueCoachBrainRefresh } from './coachBrainRefreshQueue';
import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_body_measurements_v1';

export const MEASUREMENT_FIELDS = [
  { key: 'chest',      label: 'Chest',       unit: 'cm' },
  { key: 'waist',      label: 'Waist',       unit: 'cm' },
  { key: 'hips',       label: 'Hips',        unit: 'cm' },
  { key: 'leftArm',    label: 'Left Arm',    unit: 'cm' },
  { key: 'rightArm',   label: 'Right Arm',   unit: 'cm' },
  { key: 'thighs',     label: 'Thighs',      unit: 'cm' },
  { key: 'neck',       label: 'Neck',        unit: 'cm' },
];

export async function loadMeasurements() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function logMeasurements(values) {
  const existing = await loadMeasurements();
  const today = new Date().toISOString().slice(0, 10);
  const entry = {
    id: `meas_${Date.now()}`,
    date: today,
    ...values,
    loggedAt: new Date().toISOString(),
  };
  const without = existing.filter(e => e.date !== today);
  const next = [entry, ...without].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 365);
  await writeScopedRaw(KEY, JSON.stringify(next));
  queueCoachBrainRefresh(1200, 'measurements_logged');
  return next;
}

export async function deleteMeasurement(id) {
  const existing = await loadMeasurements();
  const next = existing.filter(e => e.id !== id);
  await writeScopedRaw(KEY, JSON.stringify(next));
  queueCoachBrainRefresh(1200, 'measurement_deleted');
  return next;
}
