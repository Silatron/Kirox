import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const STATE_KEY = 'kirox_fasting_state_v1';
const HISTORY_KEY = 'kirox_fasting_history_v1';

export const FASTING_PRESETS = [
  { label: '16:8', hours: 16, desc: 'Most popular — eat in an 8-hour window' },
  { label: '18:6', hours: 18, desc: 'More aggressive fat burn' },
  { label: '20:4', hours: 20, desc: 'Warrior diet — one main meal' },
  { label: '24h', hours: 24, desc: 'One meal a day (OMAD)' },
];

export async function loadFastingState() {
  try {
    const raw = await migrateLegacyRaw(STATE_KEY);
    return raw ? JSON.parse(raw) : { fastingStart: null, goalHours: 16 };
  } catch { return { fastingStart: null, goalHours: 16 }; }
}

export async function startFast(goalHours = 16) {
  const state = { fastingStart: new Date().toISOString(), goalHours };
  await writeScopedRaw(STATE_KEY, JSON.stringify(state));
  return state;
}

export async function endFast(fastingStart, goalHours) {
  if (fastingStart) {
    const startMs = new Date(fastingStart).getTime();
    const endMs = Date.now();
    const durationHours = (endMs - startMs) / 3600000;
    const history = await loadFastingHistory();
    const entry = {
      id: `fast_${Date.now()}`,
      start: fastingStart,
      end: new Date().toISOString(),
      goalHours,
      durationHours: Math.round(durationHours * 10) / 10,
      completed: durationHours >= goalHours,
    };
    await writeScopedRaw(HISTORY_KEY, JSON.stringify([entry, ...history].slice(0, 60)));
  }
  const state = { fastingStart: null, goalHours };
  await writeScopedRaw(STATE_KEY, JSON.stringify(state));
  return state;
}

export async function loadFastingHistory() {
  try {
    const raw = await migrateLegacyRaw(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
