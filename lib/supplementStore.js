import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const KEY = 'kirox_supplements_v1';

function uid() {
  return `sup_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export const TIMING_OPTIONS = [
  'Morning',
  'With breakfast',
  'Pre-workout',
  'Post-workout',
  'With lunch',
  'Afternoon',
  'With dinner',
  'Evening',
  'Before bed',
];

export async function loadSupplements() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function saveSupplements(list) {
  await writeScopedRaw(KEY, JSON.stringify(list));
}

export async function addSupplement({ name, type = 'supplement', dose = '', timing = [], notes = '' }) {
  const list = await loadSupplements();
  const entry = { id: uid(), name, type, dose, timing, notes, active: true, addedAt: new Date().toISOString() };
  await saveSupplements([...list, entry]);
  return entry;
}

export async function updateSupplement(id, changes) {
  const list = await loadSupplements();
  await saveSupplements(list.map(s => s.id === id ? { ...s, ...changes } : s));
}

export async function deleteSupplement(id) {
  const list = await loadSupplements();
  await saveSupplements(list.filter(s => s.id !== id));
}

export function goalSuggestions(goal = '') {
  const g = (goal || '').toLowerCase();
  if (g.includes('cut') || g.includes('fat') || g.includes('loss')) {
    return [
      { name: 'Caffeine', dose: '200mg', timing: ['Pre-workout'], reason: 'Supports energy in a deficit' },
      { name: 'Protein powder', dose: '25-40g', timing: ['Post-workout'], reason: 'Helps hit protein target while cutting' },
      { name: 'Creatine monohydrate', dose: '5g', timing: ['Post-workout'], reason: 'Helps preserve strength on a cut' },
    ];
  }
  if (g.includes('bulk') || g.includes('muscle') || g.includes('gain')) {
    return [
      { name: 'Creatine monohydrate', dose: '5g', timing: ['Post-workout'], reason: 'Proven for strength and lean mass' },
      { name: 'Protein powder', dose: '25-40g', timing: ['Post-workout'], reason: 'Convenient protein when appetite is high' },
      { name: 'Vitamin D', dose: '1000-2000 IU', timing: ['Morning'], reason: 'Common gap that supports training' },
    ];
  }
  return [
    { name: 'Vitamin D', dose: '1000-2000 IU', timing: ['Morning'], reason: 'Foundational support for most people' },
    { name: 'Omega-3', dose: '1-2g EPA+DHA', timing: ['With dinner'], reason: 'General health and recovery support' },
    { name: 'Creatine monohydrate', dose: '5g', timing: ['Post-workout'], reason: 'Broad training benefit with strong evidence' },
  ];
}
