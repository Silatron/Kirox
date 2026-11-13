// lib/bodyScanEngine.js
// AI body scan analysis using front/side/back photos.
// This is fitness/progress guidance, not medical diagnosis.

import * as FileSystem from "expo-file-system/legacy";
import { loadUserProfile } from "../components/workoutStore";
import { getLatestBodyScan } from "./bodyScanStore";
import { getPrimaryGoal } from "./goalEngine";
import { loadMeasurements } from "./measurementsStore";
import { supabase } from "./supabase";
import { loadWeightLog } from "./weightStore";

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

function clampScore(value) {
  const parsed = n(value, null);
  if (parsed == null) return null;
  return Math.max(0, Math.min(100, Math.round(parsed)));
}

async function readImageBase64(uri) {
  if (!uri) return null;

  return FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
}

function getMimeType(uri = "") {
  const lower = String(uri).toLowerCase();

  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";

  return "image/jpeg";
}

function extractJson(text = "") {
  const raw = String(text || "").trim();

  try {
    return JSON.parse(raw);
  } catch {}

  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;

  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function sanitizeAnalysis(raw = {}) {
  const scores = raw?.scores || {};

  return {
    confidence: ["low", "medium", "high"].includes(cleanText(raw.confidence).toLowerCase())
      ? cleanText(raw.confidence).toLowerCase()
      : "medium",

    summary: cleanText(raw.summary, "Body scan completed."),
    bodyFatEstimateRange: cleanText(raw.bodyFatEstimateRange),
    visualChange: cleanText(raw.visualChange),

    strengths: arr(raw.strengths).map(String).filter(Boolean).slice(0, 6),
    focusAreas: arr(raw.focusAreas).map(String).filter(Boolean).slice(0, 6),
    postureNotes: arr(raw.postureNotes).map(String).filter(Boolean).slice(0, 6),
    muscleBalanceNotes: arr(raw.muscleBalanceNotes).map(String).filter(Boolean).slice(0, 6),
    fatDistributionNotes: arr(raw.fatDistributionNotes).map(String).filter(Boolean).slice(0, 6),
    recommendations: arr(raw.recommendations).map(String).filter(Boolean).slice(0, 8),

    cautions: [
      ...arr(raw.cautions).map(String).filter(Boolean),
      "This scan is visual guidance only. It is not a medical diagnosis and body fat is only an estimate.",
    ].slice(0, 8),

    scores: {
      leanness: clampScore(scores.leanness),
      muscularity: clampScore(scores.muscularity),
      posture: clampScore(scores.posture),
      symmetry: clampScore(scores.symmetry),
      progress: clampScore(scores.progress),
    },

    raw,
  };
}

function fallbackAnalysis({ hasPrevious = false } = {}) {
  return sanitizeAnalysis({
    confidence: "low",
    summary:
      "Scan saved. AI analysis was not available, but the photos can still be used for progress comparison.",
    bodyFatEstimateRange: "",
    visualChange: hasPrevious
      ? "Compare current photos with the previous scan using the progress view."
      : "This is the first scan, so future scans will create better trend data.",
    strengths: [],
    focusAreas: ["Take consistent front, side and back photos under similar lighting."],
    postureNotes: [],
    muscleBalanceNotes: [],
    fatDistributionNotes: [],
    recommendations: [
      "Use the same location, lighting and camera distance each scan.",
      "Retake scans every 2 to 4 weeks, not daily.",
      "Use measurements and weight alongside photos for better accuracy.",
    ],
    cautions: [
      "AI analysis was unavailable.",
      "Do not use visual scan output as medical advice.",
    ],
    scores: {
      leanness: null,
      muscularity: null,
      posture: null,
      symmetry: null,
      progress: hasPrevious ? 50 : null,
    },
  });
}

async function getLatestWeightKg() {
  try {
    const log = await loadWeightLog();
    if (Array.isArray(log) && log.length && log[0]?.kg) return Number(log[0].kg);
  } catch {}

  return null;
}

async function getLatestMeasurements() {
  try {
    const log = await loadMeasurements();
    return Array.isArray(log) && log.length ? log[0] : null;
  } catch {
    return null;
  }
}

function buildPrompt({ profile, goal, weightKg, measurements, previousScan, notes }) {
  return `
You are Kirox Body Scan, a fitness progress analysis assistant.

Analyse the user's front, side and back body photos for fitness progress purposes only.

Important safety and accuracy rules:
- Do not diagnose medical conditions.
- Do not claim exact body fat percentage.
- Give a broad body fat estimate range only if the images are clear enough.
- Be honest about uncertainty.
- Focus on visible fitness/progress signals: leanness, muscle development, posture cues, symmetry, and progress.
- Do not shame the user.
- Give practical next actions.
- If image quality, clothing, pose or lighting makes analysis unreliable, say so.
- Return JSON only. No markdown.

User profile:
${profile?.age ? `Age: ${profile.age}` : ""}
${profile?.sex ? `Sex: ${profile.sex}` : ""}
${profile?.heightCm ? `Height: ${profile.heightCm}cm` : ""}
${weightKg ? `Weight: ${weightKg}kg` : profile?.weightKg ? `Weight: ${profile.weightKg}kg` : ""}
${profile?.goal ? `Profile goal: ${profile.goal}` : ""}
${profile?.experience ? `Experience: ${profile.experience}` : ""}
${profile?.injuries ? `Injuries/limitations: ${profile.injuries}` : ""}

Primary goal:
${goal?.title ? goal.title : "No primary goal set"}
${goal?.why ? `Why: ${goal.why}` : ""}
${goal?.targetDate ? `Target date: ${goal.targetDate}` : ""}

Measurements:
${measurements ? JSON.stringify(measurements) : "No measurements supplied"}

Previous scan:
${
  previousScan?.analysis?.summary
    ? JSON.stringify({
        date: previousScan.date,
        weightKg: previousScan.weightKg,
        summary: previousScan.analysis.summary,
        bodyFatEstimateRange: previousScan.analysis.bodyFatEstimateRange,
        scores: previousScan.analysis.scores,
      })
    : "No previous scan available"
}

User notes:
${notes || "None"}

Return JSON with this exact shape:
{
  "confidence": "low | medium | high",
  "summary": "short useful summary",
  "bodyFatEstimateRange": "broad range such as 20-25%, or empty if not reliable",
  "visualChange": "compare to previous scan if available",
  "strengths": ["visible strength/progress points"],
  "focusAreas": ["areas to prioritise"],
  "postureNotes": ["non-diagnostic posture observations"],
  "muscleBalanceNotes": ["non-diagnostic symmetry/muscle balance observations"],
  "fatDistributionNotes": ["neutral body composition observations"],
  "recommendations": ["specific training/nutrition/recovery recommendations"],
  "cautions": ["uncertainty or image quality warnings"],
  "scores": {
    "leanness": 0-100,
    "muscularity": 0-100,
    "posture": 0-100,
    "symmetry": 0-100,
    "progress": 0-100
  }
}
`.trim();
}

async function callGeminiBodyScan({ frontUri, sideUri, backUri, prompt }) {
  const endpoint = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/gemini-proxy`;

  const [front64, side64, back64] = await Promise.all([
    readImageBase64(frontUri),
    readImageBase64(sideUri),
    readImageBase64(backUri),
  ]);

  const imageParts = [
    front64
      ? {
          inline_data: {
            mime_type: getMimeType(frontUri),
            data: front64,
          },
        }
      : null,
    side64
      ? {
          inline_data: {
            mime_type: getMimeType(sideUri),
            data: side64,
          },
        }
      : null,
    back64
      ? {
          inline_data: {
            mime_type: getMimeType(backUri),
            data: back64,
          },
        }
      : null,
  ].filter(Boolean);

  if (imageParts.length < 2) {
    throw new Error("At least front and side photos are required for a body scan.");
  }

  const {
    data: { session },
  } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));

  const headers = {
    "Content-Type": "application/json",
    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    signal: controller.signal,
    body: JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text:
              "You are Kirox Body Scan. Return safe, non-medical, fitness-progress JSON only.",
          },
        ],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, ...imageParts],
        },
      ],
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 1600,
        responseMimeType: "application/json",
      },
    }),
  });

  clearTimeout(timeoutId);

  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(`Body scan AI failed: ${res.status} ${msg}`);
  }

  const data = await res.json();

  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part?.text || "")
    .join("")
    .trim();

  const parsed = extractJson(text);

  if (!parsed) {
    throw new Error("Body scan AI returned invalid JSON.");
  }

  return parsed;
}

export async function analyseBodyScan({
  frontUri,
  sideUri,
  backUri,
  weightKg = null,
  measurements = null,
  notes = "",
  consentedToAiAnalysis = false,
} = {}) {
  const [profile, goal, latestWeight, latestMeasurements, previousScan] = await Promise.all([
    loadUserProfile().catch(() => null),
    getPrimaryGoal().catch(() => null),
    getLatestWeightKg(),
    getLatestMeasurements(),
    getLatestBodyScan().catch(() => null),
  ]);

  const scanWeight = weightKg ?? latestWeight ?? profile?.weightKg ?? null;
  const scanMeasurements = measurements || latestMeasurements || null;

  const hasPrevious = !!previousScan;

  if (!consentedToAiAnalysis) {
    return fallbackAnalysis({ hasPrevious });
  }

  const prompt = buildPrompt({
    profile,
    goal,
    weightKg: scanWeight,
    measurements: scanMeasurements,
    previousScan,
    notes,
  });

  try {
    const raw = await callGeminiBodyScan({
      frontUri,
      sideUri,
      backUri,
      prompt,
    });

    return sanitizeAnalysis(raw);
  } catch (e) {
    console.log("[bodyScanEngine] AI scan failed:", e?.message || e);
    return fallbackAnalysis({ hasPrevious });
  }
}

export function compareBodyScans(current, previous) {
  if (!current || !previous) {
    return {
      hasComparison: false,
      summary: "No previous scan available for comparison yet.",
      scoreDelta: null,
      weightDelta: null,
    };
  }

  const currentProgress = n(current?.analysis?.scores?.progress, null);
  const previousProgress = n(previous?.analysis?.scores?.progress, null);

  const scoreDelta =
    currentProgress != null && previousProgress != null
      ? Math.round(currentProgress - previousProgress)
      : null;

  const weightDelta =
    current.weightKg != null && previous.weightKg != null
      ? Math.round((n(current.weightKg) - n(previous.weightKg)) * 10) / 10
      : null;

  let summary = "Comparison available.";

  if (scoreDelta != null) {
    if (scoreDelta > 5) summary = "Visual progress appears improved since the last scan.";
    else if (scoreDelta < -5) summary = "Visual progress appears down versus the last scan.";
    else summary = "Visual progress appears broadly stable versus the last scan.";
  }

  return {
    hasComparison: true,
    summary,
    scoreDelta,
    weightDelta,
  };
}

export default {
  analyseBodyScan,
  compareBodyScans,
};
