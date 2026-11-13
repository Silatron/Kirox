// lib/bodyScanStore.js
// Stores body scan records and local progress photos.
// Photos stay local on-device by default because they are sensitive.

import * as FileSystem from "expo-file-system/legacy";
import { queueCoachBrainRefresh } from "./coachBrainRefreshQueue";
import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

export const BODY_SCANS_KEY = "kirox_body_scans_v1";
const BODY_SCAN_DIR = FileSystem.documentDirectory + "body_scans/";

function nowIso() {
  return new Date().toISOString();
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function n(value, fallback = null) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function makeId() {
  return `scan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(BODY_SCAN_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(BODY_SCAN_DIR, { intermediates: true });
  }
}

async function copyPhoto(sourceUri, scanId, angle) {
  if (!sourceUri) return null;

  await ensureDir();

  const safeAngle = cleanText(angle, "photo").toLowerCase();
  const dest = `${BODY_SCAN_DIR}${scanId}_${safeAngle}.jpg`;

  await FileSystem.copyAsync({
    from: sourceUri,
    to: dest,
  });

  return dest;
}

function normaliseAnalysis(analysis = {}) {
  const scores = analysis?.scores || {};

  return {
    confidence: cleanText(analysis.confidence, "medium"),
    summary: cleanText(analysis.summary),
    bodyFatEstimateRange: cleanText(analysis.bodyFatEstimateRange),
    visualChange: cleanText(analysis.visualChange),
    strengths: arr(analysis.strengths).map(String).filter(Boolean),
    focusAreas: arr(analysis.focusAreas).map(String).filter(Boolean),
    postureNotes: arr(analysis.postureNotes).map(String).filter(Boolean),
    muscleBalanceNotes: arr(analysis.muscleBalanceNotes).map(String).filter(Boolean),
    fatDistributionNotes: arr(analysis.fatDistributionNotes).map(String).filter(Boolean),
    recommendations: arr(analysis.recommendations).map(String).filter(Boolean),
    cautions: arr(analysis.cautions).map(String).filter(Boolean),
    scores: {
      leanness: n(scores.leanness, null),
      muscularity: n(scores.muscularity, null),
      posture: n(scores.posture, null),
      symmetry: n(scores.symmetry, null),
      progress: n(scores.progress, null),
    },
    raw: analysis.raw || null,
  };
}

function normaliseScan(raw = {}) {
  return {
    id: cleanText(raw.id) || makeId(),
    date: cleanText(raw.date, todayKey()),
    savedAt: cleanText(raw.savedAt, nowIso()),
    updatedAt: cleanText(raw.updatedAt, raw.savedAt || nowIso()),

    weightKg: n(raw.weightKg, null),
    notes: cleanText(raw.notes),

    photos: {
      front: cleanText(raw?.photos?.front),
      side: cleanText(raw?.photos?.side),
      back: cleanText(raw?.photos?.back),
    },

    measurements:
      raw.measurements && typeof raw.measurements === "object" && !Array.isArray(raw.measurements)
        ? raw.measurements
        : {},

    analysis: raw.analysis ? normaliseAnalysis(raw.analysis) : null,

    meta: {
      appVersion: cleanText(raw?.meta?.appVersion),
      analysisProvider: cleanText(raw?.meta?.analysisProvider),
      model: cleanText(raw?.meta?.model),
      consentedToAiAnalysis: !!raw?.meta?.consentedToAiAnalysis,
    },
  };
}

export async function loadBodyScans() {
  try {
    const raw = await migrateLegacyRaw(BODY_SCANS_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return arr(parsed)
      .map(normaliseScan)
      .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  } catch {
    return [];
  }
}

async function saveAll(scans) {
  const next = arr(scans)
    .map(normaliseScan)
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))
    .slice(0, 200);

  await writeScopedRaw(BODY_SCANS_KEY, JSON.stringify(next));
  return next;
}

export async function createBodyScan({
  frontUri,
  sideUri,
  backUri,
  weightKg = null,
  measurements = {},
  notes = "",
  analysis = null,
  meta = {},
} = {}) {
  const id = makeId();

  const [front, side, back] = await Promise.all([
    copyPhoto(frontUri, id, "front"),
    copyPhoto(sideUri, id, "side"),
    copyPhoto(backUri, id, "back"),
  ]);

  const scan = normaliseScan({
    id,
    date: todayKey(),
    savedAt: nowIso(),
    updatedAt: nowIso(),
    weightKg,
    notes,
    photos: {
      front,
      side,
      back,
    },
    measurements,
    analysis,
    meta,
  });

  const existing = await loadBodyScans();
  const next = await saveAll([scan, ...existing]);
  queueCoachBrainRefresh(1400, "body_scan_created");
  return next;
}

export async function updateBodyScan(id, patch = {}) {
  const scans = await loadBodyScans();

  const next = scans.map((scan) => {
    if (scan.id !== id) return scan;

    return normaliseScan({
      ...scan,
      ...patch,
      id: scan.id,
      photos: {
        ...(scan.photos || {}),
        ...(patch.photos || {}),
      },
      measurements: {
        ...(scan.measurements || {}),
        ...(patch.measurements || {}),
      },
      meta: {
        ...(scan.meta || {}),
        ...(patch.meta || {}),
      },
      updatedAt: nowIso(),
    });
  });

  const saved = await saveAll(next);
  queueCoachBrainRefresh(1400, "body_scan_updated");
  return saved;
}

export async function deleteBodyScan(id) {
  const scans = await loadBodyScans();
  const scan = scans.find((item) => item.id === id);

  if (scan?.photos) {
    await Promise.allSettled(
      Object.values(scan.photos)
        .filter(Boolean)
        .map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }))
    );
  }

  const saved = await saveAll(scans.filter((item) => item.id !== id));
  queueCoachBrainRefresh(1400, "body_scan_deleted");
  return saved;
}

export async function getLatestBodyScan() {
  const scans = await loadBodyScans();
  return scans[0] || null;
}

export async function getPreviousBodyScan(scanId = null) {
  const scans = await loadBodyScans();

  if (!scanId) return scans[1] || null;

  const index = scans.findIndex((scan) => scan.id === scanId);
  return index >= 0 ? scans[index + 1] || null : null;
}

export default {
  BODY_SCANS_KEY,
  loadBodyScans,
  createBodyScan,
  updateBodyScan,
  deleteBodyScan,
  getLatestBodyScan,
  getPreviousBodyScan,
};
