import { migrateLegacyRaw, writeScopedRaw } from "../lib/storeUtils";

export const GYM_MONITOR_KEY = "kirox_gym_monitor";
const GYM_MONITOR_STATE_KEY = "kirox_gym_monitor_state";

const VALID_CAMERA_SOURCES = new Set(["device", "ip_camera"]);
const VALID_MONITORING_MODES = new Set(["silent", "listen_now", "rest_alerts", "full_coach"]);
const VALID_VISION_PROFILES = new Set(["assist", "balanced", "strict"]);

export const DEFAULT_GYM_MONITOR_SETTINGS = {
  enabled: true,
  cameraSource: "ip_camera",
  // Camera connection — configured by user in GymMonitorPanel
  ipAddress: "",
  username: "",
  password: "",
  channel: 0,
  // Operation
  monitoringMode: "listen_now",
  autoStartRest: true,
  autoLogSets: false,
  visionProfile: "balanced",
  requireBeginCommand: false,
  showPanelInWorkout: true,
  // Photos from Live Train go to the AI only after the lifter says yes on the consent screen:
  // "" = not asked yet, "yes", "no" (reps are still counted on the phone)
  photoConsent: "",
  photoConsentAt: "",
  updatedAt: "",
};

const VALID_PHOTO_CONSENT = new Set(["", "yes", "no"]);

/** True only once the lifter has agreed to Live Train photos going to the AI. */
export function photosToAiAllowed(settings) {
  return settings?.photoConsent === "yes";
}

/** Read fresh from storage, for code outside the workout screen (the AI helper's own check). */
export async function loadPhotosToAiAllowed() {
  return photosToAiAllowed(await loadGymMonitorSettings());
}

/**
 * Build a cam config object for passing to reolinkClient functions.
 * { baseUrl, username, password, channel }
 */
export function getCamConfig(settings) {
  const ip = String(settings?.ipAddress || "").trim();
  return {
    baseUrl: ip ? (ip.startsWith("http") ? ip : `http://${ip}`) : "",
    username: String(settings?.username || "").trim(),
    password: String(settings?.password || ""),
    channel: Number(settings?.channel) || 0,
  };
}

export const DEFAULT_GYM_MONITOR_STATE = {
  status: "idle",
  currentExerciseId: "",
  currentExerciseName: "",
  lastSetText: "",
  lastCue: "",
  lastAnalysisAt: "",
  restStartedAt: "",
  restSeconds: 0,
  updatedAt: "",
};

export async function loadGymMonitorSettings() {
  try {
    const raw = await migrateLegacyRaw(GYM_MONITOR_KEY);
    if (!raw) return { ...DEFAULT_GYM_MONITOR_SETTINGS };
    const stored = JSON.parse(raw);
    const merged = { ...DEFAULT_GYM_MONITOR_SETTINGS, ...stored };

    // Migrate old cameraSource values
    if (merged.cameraSource === "reolink_placeholder") merged.cameraSource = "ip_camera";
    else if (merged.cameraSource === "tablet" || !VALID_CAMERA_SOURCES.has(merged.cameraSource)) {
      merged.cameraSource = "device";
    }
    if (!VALID_MONITORING_MODES.has(merged.monitoringMode)) merged.monitoringMode = "listen_now";
    if (!VALID_VISION_PROFILES.has(merged.visionProfile)) merged.visionProfile = "balanced";
    merged.requireBeginCommand = !!merged.requireBeginCommand;
    if (!VALID_PHOTO_CONSENT.has(merged.photoConsent)) merged.photoConsent = "";

    // Migrate legacy ipCameraUrl → ipAddress if ipAddress is not yet set
    if (!merged.ipAddress && merged.ipCameraUrl) {
      try {
        const url = new URL(merged.ipCameraUrl);
        merged.ipAddress = url.hostname + (url.port ? `:${url.port}` : "");
      } catch { /* malformed legacy URL — leave blank */ }
    }

    return merged;
  } catch {
    return { ...DEFAULT_GYM_MONITOR_SETTINGS };
  }
}

export async function saveGymMonitorSettings(patchOrSettings) {
  try {
    const current = await loadGymMonitorSettings();
    const next = { ...current, ...patchOrSettings, updatedAt: new Date().toISOString() };
    if (!VALID_CAMERA_SOURCES.has(next.cameraSource)) next.cameraSource = "device";
    if (!VALID_MONITORING_MODES.has(next.monitoringMode)) next.monitoringMode = "listen_now";
    if (!VALID_VISION_PROFILES.has(next.visionProfile)) next.visionProfile = "balanced";
    next.requireBeginCommand = !!next.requireBeginCommand;
    if (!VALID_PHOTO_CONSENT.has(next.photoConsent)) next.photoConsent = "";
    await writeScopedRaw(GYM_MONITOR_KEY, JSON.stringify(next));
    return next;
  } catch {
    return null;
  }
}

export async function loadGymMonitorState() {
  try {
    const raw = await migrateLegacyRaw(GYM_MONITOR_STATE_KEY);
    if (!raw) return { ...DEFAULT_GYM_MONITOR_STATE };
    return { ...DEFAULT_GYM_MONITOR_STATE, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_GYM_MONITOR_STATE };
  }
}

export async function saveGymMonitorState(patchOrState) {
  try {
    const current = await loadGymMonitorState();
    const next = { ...current, ...patchOrState, updatedAt: new Date().toISOString() };
    await writeScopedRaw(GYM_MONITOR_STATE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return null;
  }
}

export async function clearGymMonitorState() {
  try {
    const fresh = { ...DEFAULT_GYM_MONITOR_STATE, updatedAt: new Date().toISOString() };
    await writeScopedRaw(GYM_MONITOR_STATE_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    return null;
  }
}
