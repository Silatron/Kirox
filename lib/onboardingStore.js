import { migrateLegacyRaw, writeScopedRaw } from './storeUtils';

const ONBOARDING_DRAFT_KEY = 'kirox_onboarding_draft_v1';

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

export async function loadOnboardingDraft() {
  try {
    const raw = await migrateLegacyRaw(ONBOARDING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveOnboardingDraft(draft) {
  const next = {
    ...(isPlainObject(draft) ? draft : {}),
    updatedAt: new Date().toISOString(),
  };
  await writeScopedRaw(ONBOARDING_DRAFT_KEY, JSON.stringify(next));
  return next;
}

export async function clearOnboardingDraft() {
  await writeScopedRaw(ONBOARDING_DRAFT_KEY, null);
}
