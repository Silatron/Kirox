import { migrateLegacyRaw, writeScopedRaw } from "../lib/storeUtils";

export const COACH_AUDIO_KEY = "kirox_coach_audio_settings";

const VALID_MODES = new Set(["muted", "listen_now", "rest_alerts", "safety_only", "full_coach"]);

export const DEFAULT_COACH_AUDIO_SETTINGS = {
  enabled: true,
  mode: "listen_now",
  restAlerts: true,
  safetyAlerts: true,
  speakRestStart: true,
  speakRestReady: true,
  speakNextCue: false,
  voiceRate: 0.9,
  voicePitch: 1.0,
  updatedAt: "",
};

export async function loadCoachAudioSettings() {
  try {
    const raw = await migrateLegacyRaw(COACH_AUDIO_KEY);
    if (!raw) return { ...DEFAULT_COACH_AUDIO_SETTINGS };
    const stored = JSON.parse(raw);
    const merged = { ...DEFAULT_COACH_AUDIO_SETTINGS, ...stored };
    if (!VALID_MODES.has(merged.mode)) merged.mode = "listen_now";
    return merged;
  } catch {
    return { ...DEFAULT_COACH_AUDIO_SETTINGS };
  }
}

export async function saveCoachAudioSettings(patchOrSettings) {
  try {
    const current = await loadCoachAudioSettings();
    const next = { ...current, ...patchOrSettings, updatedAt: new Date().toISOString() };
    if (!VALID_MODES.has(next.mode)) next.mode = "listen_now";
    await writeScopedRaw(COACH_AUDIO_KEY, JSON.stringify(next));
    return next;
  } catch {
    return null;
  }
}
