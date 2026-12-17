import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as FileSystem from "expo-file-system/legacy";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import * as KeepAwake from "expo-keep-awake";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../contexts/ThemeContext";
import {
    ActivityIndicator,
    Alert,
    AppState,
    KeyboardAvoidingView,
    Linking,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { evaluateSet } from "../lib/coachEngine";
import { loadSeededSessionFaults, rememberTrainerEvent, buildTrainerSessionDebrief } from "../lib/aiTrainerMemoryStore";
import {
    buildLiveCoachPolicy,
    buildSessionFaultSummary,
    clearExerciseFaults,
    getExerciseRule,
    recordSetFaults,
} from "../lib/exerciseRules";
import {
    progressionBadge,
    suggestFromSnapshot
} from "../lib/progressionEngine";
import { rpeColor, rpeLabel } from "../lib/periodizationEngine";
import { buildWeeklyReview } from "../lib/weeklyReviewEngine";
import { useSyncStatus } from "../lib/syncStatus";
import { parseAIResponse } from "../lib/aiActions";
import { analyzeFormFromVideo, analyzeFormFromImage, classifyGymActivity, askCoach, getSetCoaching, identifyLoadFromImage } from "./aiHelper";
import {
  configureForExercise,
  createRepCounter,
  getMovementPhaseLabel,
  getPoseSetSummary,
  getRepCount,
  dropFirstPoseRep,
  dropPutDownPoseRep,
  isPoseLive,
  processObservation,
  processPoseLandmarks,
  resetRepCounter,
} from "./liveCoach/repCounterEngine";
import { isUnilateralExercise, outOfShotPart, repsTravelled } from "./liveCoach/poseRepTracker";
import { contradicts, movementFamily } from "../lib/movementSignature";
import {
  findLastSessionWeight,
  findMemoryWeight,
  resolveLoggedWeight,
} from "../lib/liveCoachRealtime";
import { loadAITrainerMemory } from "../lib/aiTrainerMemoryStore";
import AskKirox from "./AskKirox";
import CoachPanel, { getCoachActionButtonLabel } from "./CoachPanel";
import { flattenExerciseLibrary } from "./exerciseLibrary";
import {
    clearActiveWorkout,
    finishActiveWorkout,
    getExerciseSnapshot,
    loadActiveWorkout,
    loadPlanSetup,
    loadWorkoutPlan,
    saveActiveWorkout,
    saveWorkoutPlan,
} from "./workoutStore";

import Svg, { Circle, Line, Rect } from "react-native-svg";
import { loadCoachAudioSettings, saveCoachAudioSettings } from "./coachAudioStore";
import { speakInSetCue, speakRestStarted, speakRestReady, speakRestWarning, speakListenNow, speakFormCue, speakSafetyDebrief, stopCoachSpeech } from "./coachAudioEngine";
import { createLiveSetCoach, isEccentricFirst, isWarmupSet, loadReadVerdict, onLiveRep, summariseLiveSet, planNextSetLoad, adaptRemainingSets } from "../lib/liveSetCoach";
import { getRangeHistory, loadRangeBaselines, recordRangeSet } from "./rangeBaselineStore";
import { createFormFrameBuffer, resetFormFrames, pruneFormFrames, addFormFrame, pickFormFrames, describeFrame, describeMeasuredSet, keepCountedRepFrames, needsSideOnCamera } from "../lib/formFrames";
import { loadGymMonitorSettings, saveGymMonitorSettings, loadGymMonitorState, saveGymMonitorState, clearGymMonitorState } from "./gymMonitorStore";
import GymMonitorPanel from "./GymMonitorPanel";
import { reolinkSnap, reolinkLogin } from "../lib/reolinkClient";
import { getCamConfig, photosToAiAllowed } from "./gymMonitorStore";
import PhotoConsentModal from "./PhotoConsentModal";

async function videoUriToBase64(uri) {
  const b64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  if (!b64) throw new Error("Could not read video file");
  return b64;
}

async function fetchIpCameraSnapshot(url) {
  if (!url) throw new Error("No IP camera URL set.");
  // Download the snapshot to a temp file then read as base64
  const dest = FileSystem.cacheDirectory + "kirox_cam_snap.jpg";
  const result = await FileSystem.downloadAsync(url, dest);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Camera returned HTTP ${result.status}`);
  }
  const b64 = await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
  if (!b64) throw new Error("Empty snapshot from camera.");
  return { base64: b64, mimeType: "image/jpeg" };
}


// Camera presence cue: body must be tracked this long before "ready", and gone this long to re-arm
const PRESENCE_LOCK_MS = 800;
const PRESENCE_REARM_MS = 4000;
// Part of the body cut off by the frame this long, while setting up, gets one "step back" line
const OUT_OF_SHOT_MS = 2500;

function uid(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now()}`;
}

function cleanText(v) {
  return String(v ?? "").trim();
}

function formatLoadValue(value) {
  const num = Number(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  if (!Number.isFinite(num)) return "";
  if (Math.abs(num - Math.round(num)) < 0.001) return String(Math.round(num));
  return String(Math.round(num * 100) / 100)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*[1-9])0+$/, "$1");
}

const DEFAULT_TEMPO = "2-1-2";

// Convert a rep range like "8-12" to its midpoint as a specific number string
function parseRepTarget(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const rangeParts = s.match(/^(\d+)\s*[-–]\s*(\d+)/);
  if (rangeParts) {
    return String(Math.round((Number(rangeParts[1]) + Number(rangeParts[2])) / 2));
  }
  const numOnly = s.match(/^(\d+)/);
  if (numOnly) return numOnly[1];
  return "10";
}

function makeSet(reps = 10, rest = 75) {
  return {
    reps: String(reps),
    rest: Number(rest) || 75,
    weight: "",
    tut: DEFAULT_TEMPO,
  };
}

function makeExercise(name, group = "General") {
  return {
    id: uid("ex"),
    name,
    group,
    phase: "main",
    guideTitle: `${name} guide`,
    guideUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(
      `${name} proper form`
    )}`,
    instructions: "Controlled reps. Good form. Leave 1 to 2 reps in reserve.",
    sets: [makeSet(10, 90), makeSet(10, 75), makeSet(10, 60)],
  };
}

const SET_LOG_FIELDS = [
  "plannedReps", "plannedWeight", "completedReps", "completedWeight", "liveEngineReps",
  "repsSource", "rpeSource", "weightSource", "weightConfidence", "weightLabel",
];

// A new set copied from a finished one starts with the plan only, not the old set's log
function planOnly(setLike) {
  const copy = { ...(setLike || {}) };
  for (const key of SET_LOG_FIELDS) delete copy[key];
  return copy;
}

function normaliseSet(setLike, idx = 0) {
  const base = {
    reps: parseRepTarget(setLike?.reps),
    rest: Number.isFinite(Number(setLike?.rest))
      ? Number(setLike.rest)
      : idx === 0
      ? 90
      : 75,
    weight: cleanText(setLike?.weight) || "",
    tut: cleanText(setLike?.tut) || DEFAULT_TEMPO,
    rpe: Number(setLike?.rpe) || 0,
  };
  if (setLike?.type) base.type = setLike.type;
  // Keep what was logged and where the weight came from — dropping these let a camera reading
  // overwrite a typed weight and made the coach read the plan instead of what was done
  for (const key of SET_LOG_FIELDS) {
    if (setLike?.[key] !== undefined && setLike?.[key] !== null && setLike?.[key] !== "") base[key] = setLike[key];
  }
  return base;
}

// ── Exercise group SVG icons ──────────────────────────────────────────────────

function MuscleGroupIcon({ group, color = "#60a5fa", size = 28 }) {
  const g = String(group || "").toLowerCase();
  const c = color;
  const sw = 2.2;

  // Bench Press — Chest
  if (g.includes("chest")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Line x1="7" y1="11" x2="33" y2="11" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Rect x="3" y="8" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Rect x="32" y="8" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Line x1="16" y1="23" x2="16" y2="11" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="24" y1="23" x2="24" y2="11" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="9" y1="23" x2="28" y2="23" stroke={c} strokeWidth={sw + 0.5} strokeLinecap="round" />
        <Circle cx="33" cy="24" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="7" y1="28" x2="28" y2="28" stroke={c} strokeWidth="3" strokeLinecap="round" />
        <Line x1="9" y1="23" x2="6" y2="33" stroke={c} strokeWidth="1.8" strokeLinecap="round" />
        <Line x1="13" y1="23" x2="10" y2="33" stroke={c} strokeWidth="1.8" strokeLinecap="round" />
      </Svg>
    );
  }

  // Squat — all leg groups
  if (g.includes("leg") || g.includes("quad") || g.includes("hamstring") || g.includes("glute") || g.includes("calf") || g.includes("calve")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Line x1="5" y1="14" x2="35" y2="14" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Rect x="1" y="11" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Rect x="34" y="11" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Circle cx="20" cy="7" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="20" y1="14" x2="17" y2="24" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="17" y1="24" x2="9" y2="33" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="17" y1="24" x2="25" y2="33" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="9" y1="33" x2="13" y2="39" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="25" y1="33" x2="21" y2="39" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </Svg>
    );
  }

  // Dumbbell Curl — Biceps
  if (g.includes("bicep")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Circle cx="20" cy="5" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="20" y1="9" x2="20" y2="27" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="14" x2="13" y2="23" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="13" y1="23" x2="18" y2="13" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="15" y1="11" x2="21" y2="11" stroke={c} strokeWidth="3" strokeLinecap="round" />
        <Line x1="14" y1="9" x2="14" y2="13" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
        <Line x1="22" y1="9" x2="22" y2="13" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
        <Line x1="20" y1="14" x2="27" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="27" y1="22" x2="27" y2="30" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="27" x2="16" y2="38" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="27" x2="24" y2="38" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </Svg>
    );
  }

  // Overhead Tricep Extension — Triceps
  if (g.includes("tricep")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Circle cx="20" cy="6" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="20" y1="10" x2="20" y2="27" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="14" x2="20" y2="4" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="4" x2="14" y2="12" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="4" x2="26" y2="12" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="11" y1="4" x2="29" y2="4" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="27" x2="16" y2="38" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="27" x2="24" y2="38" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </Svg>
    );
  }

  // Barbell Row — Back
  if (g.includes("back")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Circle cx="35" cy="10" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="31" y1="13" x2="10" y2="25" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="25" y1="18" x2="25" y2="30" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="18" y1="22" x2="18" y2="34" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="11" y1="32" x2="30" y2="32" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Rect x="7" y="29" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Rect x="29" y="29" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Line x1="10" y1="25" x2="7" y2="38" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="13" y1="24" x2="14" y2="37" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </Svg>
    );
  }

  // Overhead Press — Shoulders
  if (g.includes("shoulder")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Line x1="5" y1="5" x2="35" y2="5" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Rect x="1" y="2" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Rect x="34" y="2" width="5" height="6" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
        <Circle cx="20" cy="13" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="20" y1="17" x2="11" y2="5" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="17" x2="29" y2="5" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="17" x2="20" y2="31" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="31" x2="16" y2="39" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="20" y1="31" x2="24" y2="39" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </Svg>
    );
  }

  // Plank — Core
  if (g.includes("core")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Circle cx="34" cy="16" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="30" y1="19" x2="30" y2="24" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="6" y1="24" x2="30" y2="24" stroke={c} strokeWidth={sw + 0.5} strokeLinecap="round" />
        <Line x1="23" y1="24" x2="21" y2="30" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="15" y1="24" x2="13" y2="30" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="6" y1="24" x2="4" y2="29" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="9" y1="24" x2="7" y2="29" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="3" y1="30" x2="37" y2="30" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 3" />
      </Svg>
    );
  }

  // Running — Conditioning
  if (g.includes("condition")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Circle cx="28" cy="5" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="28" y1="9" x2="24" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="26" y1="14" x2="32" y2="20" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="26" y1="14" x2="18" y2="10" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="24" y1="22" x2="33" y2="28" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="33" y1="28" x2="37" y2="35" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="24" y1="22" x2="16" y2="28" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="16" y1="28" x2="12" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </Svg>
    );
  }

  // Glute Bridge — Isometric / Rehab
  if (g.includes("isometric") || g.includes("rehab")) {
    return (
      <Svg width={size} height={size} viewBox="0 0 40 40">
        <Circle cx="6" cy="20" r="4" stroke={c} strokeWidth="1.8" fill="none" />
        <Line x1="8" y1="22" x2="12" y2="30" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="11" y1="22" x2="15" y2="30" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="12" y1="30" x2="30" y2="24" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="30" y1="24" x2="34" y2="34" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="30" y1="24" x2="26" y2="34" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="4" y1="36" x2="36" y2="36" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 3" />
      </Svg>
    );
  }

  // Deadlift — General / fallback
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40">
      <Line x1="4" y1="22" x2="36" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      <Rect x="1" y="18" width="4" height="8" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
      <Rect x="35" y="18" width="4" height="8" rx="1" stroke={c} strokeWidth="1.5" fill="none" />
      <Circle cx="20" cy="5" r="4" stroke={c} strokeWidth="1.8" fill="none" />
      <Line x1="20" y1="9" x2="20" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      <Line x1="20" y1="15" x2="14" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      <Line x1="20" y1="15" x2="26" y2="22" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      <Line x1="20" y1="22" x2="16" y2="35" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      <Line x1="20" y1="22" x2="24" y2="35" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      <Line x1="14" y1="35" x2="19" y2="35" stroke={c} strokeWidth="2" strokeLinecap="round" />
      <Line x1="22" y1="35" x2="27" y2="35" stroke={c} strokeWidth="2" strokeLinecap="round" />
    </Svg>
  );
}

// ── Exercise info: muscle group config and form tips ──────────────────────────

const MUSCLE_CONFIG = {
  "Chest":              { color: "#e11d48", bg: "#1c0a10", icon: "💪" },
  "Back":               { color: "#2563eb", bg: "#070f1c", icon: "🔙" },
  "Shoulders":          { color: "#7c3aed", bg: "#0e0818", icon: "🎯" },
  "Biceps":             { color: "#0891b2", bg: "#050f14", icon: "💪" },
  "Triceps":            { color: "#0d9488", bg: "#050f0e", icon: "📐" },
  "Legs - Quads":       { color: "#16a34a", bg: "#061209", icon: "🦵" },
  "Legs - Hamstrings":  { color: "#15803d", bg: "#061209", icon: "🦵" },
  "Legs - Glutes":      { color: "#ca8a04", bg: "#140f02", icon: "🍑" },
  "Legs - Calves":      { color: "#65a30d", bg: "#0a1002", icon: "🦶" },
  "Core":               { color: "#ea580c", bg: "#150803", icon: "⚡" },
  "Conditioning":       { color: "#dc2626", bg: "#150303", icon: "🔥" },
  "Isometric / Rehab":  { color: "#6366f1", bg: "#0b0c1c", icon: "🩺" },
  "General":            { color: "#3b82f6", bg: "#070f1c", icon: "🏋️" },
};

function getMuscleConfig(group) {
  return MUSCLE_CONFIG[group] || MUSCLE_CONFIG["General"];
}

// Form tips for common exercises. Falls back to generic group tips.
const EXERCISE_TIPS = {
  // ── Chest ──
  "bench press":            ["Keep shoulder blades pinched and pushed into the bench", "Bar touches lower chest, not neck — elbows at ~75° to torso", "Drive feet into the floor and maintain a slight arch in lower back"],
  "incline bench press":    ["Set the bench to 30–45° — higher angles shift stress to front delts", "Control the eccentric (lower in 2–3 sec) for more muscle stimulus", "Keep wrists stacked over elbows throughout the movement"],
  "incline dumbbell press": ["Let dumbbells flare slightly at the bottom for full stretch", "Press to a slight peak contraction — don't bang dumbbells together", "Keep core braced and lower back gently touching the bench"],
  "push-up":                ["Body forms a rigid plank — no sagging hips or piked hips", "Lower until chest is 1cm from the floor for full range", "Spread fingers wide for wrist stability and push the floor away"],
  "dips (chest focus)":     ["Lean slightly forward to target chest over triceps", "Lower until shoulder is just below elbow — go slow on the way down", "Flare elbows slightly outward at the bottom"],
  "pec deck":               ["Elbows at shoulder height — don't let them drop", "Feel a stretch in the chest at the open position", "Squeeze and hold at peak contraction for 1 sec"],

  // ── Back ──
  "pull-up":                ["Start from a dead hang — full arm extension", "Lead with your elbows pulling down and back, not just arms pulling", "Chin clears the bar — don't crane your neck to cheat the rep"],
  "lat pulldown":           ["Pull to upper chest, not behind the neck", "Initiate with elbows driving down, not with biceps", "Control the upward phase — 2 sec up, pause at full arm extension"],
  "seated cable row":       ["Sit tall — don't rock back and forward to move the weight", "Drive elbows past hips, squeeze shoulder blades together at the end", "Return to a full stretch — let shoulders protract forward"],
  "barbell row":            ["Hinge at the hips — torso 45–70° to the floor, not vertical", "Bar stays close to the body and rows to lower abdomen", "Brace core throughout — don't round the lower back"],
  "deadlift":               ["Push the floor away — think leg press, not picking something up", "Bar stays in contact with legs from floor to lockout", "Lock hips and knees at the same time — don't hyperextend the back"],
  "one-arm dumbbell row":   ["Fully extend arm at the bottom for a lat stretch", "Row elbow to hip pocket — don't flare elbow out to the side", "Keep hips square — don't rotate to use momentum"],
  "face pull":              ["Set cable at upper chest or face height", "Pull to forehead/ears — elbows high and wide throughout", "At peak, rotate hands up (external rotation) for shoulder health"],

  // ── Shoulders ──
  "overhead press (barbell)": ["Press the bar in a vertical line — let your head move back to allow this", "Brace core and squeeze glutes to protect the lower back", "Lock out fully at the top — don't half-rep this movement"],
  "dumbbell shoulder press":  ["Start with dumbbells at ear level, palms forward or neutral", "Press vertically — slight inward arc at the top", "Lower slowly — 2 sec descent builds more muscle"],
  "lateral raise (db)":       ["Lead with elbows, not wrists — imagine pouring a jug of water", "Stop when arms are parallel to floor — going higher is traps, not delts", "Control the descent — this is where side delts grow most"],
  "lateral raise (cable)":    ["Cable provides constant tension — better than DBs for peak contraction", "Slight lean away from the cable to increase range of motion", "Pause at the top for maximum lateral delt activation"],
  "front raise (db)":         ["Stop at shoulder height — going higher is unnecessary and risky", "Keep a slight bend in the elbow throughout", "Alternate arms to allow partial recovery between reps"],
  "rear delt fly (db)":       ["Hinge until torso is near horizontal to feel it in rear delts", "Elbows have a slight bend — this is a rear delt exercise, not triceps", "Initiate with shoulder blades retracting, not just swinging arms up"],

  // ── Biceps ──
  "cable curl":             ["Stand close to cable to maximise tension at the top position", "Elbows stay pinned to your sides throughout the movement", "Supinate (rotate wrists out) at the top for peak contraction"],
  "barbell curl":           ["Don't swing — if you need momentum, drop the weight", "Elbows travel slightly forward at the top for full contraction", "Slow eccentric (3 sec lower) is where growth happens"],
  "hammer curl":            ["Neutral grip targets brachialis and brachioradialis", "Can be done alternating or simultaneously", "Full range — arm almost fully extended at the bottom"],
  "incline dumbbell curl":  ["Incline forces a stretch at the bottom — critical for long head growth", "Don't let elbows swing forward — keep them pointing down", "Curl slowly — use the stretch position for maximum stimulus"],

  // ── Triceps ──
  "cable triceps pushdown": ["Keep elbows tucked into sides throughout", "Fully extend and lock out at the bottom — squeeze for 1 sec", "Don't lean forward excessively — this shifts load to chest"],
  "skull crusher":          ["Lower bar to forehead or slightly above for full range", "Keep upper arms vertical — only forearms move", "Use an EZ-bar to reduce wrist strain"],
  "dips (triceps)":         ["Stay upright — leaning forward shifts to chest", "Lock out fully at the top for tricep activation", "Control the descent — 2 sec down"],
  "close-grip bench press": ["Grip shoulder-width (not too narrow — reduces shoulder stress)", "Tuck elbows at about 45° — not fully flared or fully tucked", "Bar touches lower chest, similar to regular bench"],

  // ── Quads / Legs ──
  "squat":                  ["Knees track over toes — push them out, don't let them cave", "Sit into the squat — hips below parallel for full quads", "Keep chest up, core braced — don't good-morning the weight up"],
  "squat (barbell)":        ["Knees track over toes — push them out, don't let them cave", "Sit into the squat — hips below parallel for full quads", "Keep chest up, core braced — don't good-morning the weight up"],
  "leg press":              ["Feet at shoulder width — vary placement to target different areas", "Full range: lower until knees are at 90° or just past", "Don't lock knees out completely at the top"],
  "hack squat":             ["Feet slightly forward on the plate for more quad emphasis", "Full depth — thighs at or past parallel", "Keep lower back pressed into the pad throughout"],
  "bulgarian split squat":  ["Rear foot elevated on a bench — front foot far enough forward so shin stays vertical", "Lower until rear knee nearly touches the floor", "Drive through the heel of the front foot to stand"],
  "leg extension":          ["Full extension at the top — squeeze quads for 1 sec", "Control the descent — this is the growth phase", "Don't use momentum — slow and deliberate reps"],

  // ── Hamstrings / Glutes ──
  "romanian deadlift":      ["Hinge at hips — push hips back, don't squat down", "Keep back flat and bar close to legs throughout", "Lower until you feel a hamstring stretch — usually mid-shin level"],
  "hamstring curl":         ["Fully extend at the bottom for a complete hamstring stretch", "Curl heel to glute — don't stop short", "Hold at peak contraction for 1 sec before lowering"],
  "hip thrust":             ["Drive through heels, not through balls of feet", "Squeeze glutes hard at the top — full hip extension", "Keep chin tucked so you don't hyperextend the neck"],
  "good morning":           ["Hinge the hips back — this is a hamstring/hinge exercise", "Maintain a neutral spine — any rounding under load is dangerous", "Stop when back is parallel to floor — don't go lower"],

  // ── Core ──
  "plank":                  ["Body forms a rigid plank from head to heels — no sagging", "Breathe — don't hold your breath for the entire duration", "Squeeze glutes and quads, not just core"],
  "cable crunch":           ["Pull from your abs — don't pull with arms or neck", "Round the spine as you crunch — maximum contraction", "Resist the weight on the way up — slow eccentric"],
  "hanging knee raise":     ["Start from a dead hang before each rep", "Pull knees to chest, using your abs — not hip flexors alone", "Lower slowly — the eccentric is where core strength builds"],

  // ── Default by group ──
  "_chest":      ["Keep shoulder blades retracted and depressed throughout", "Control the eccentric phase — 2 sec down minimum", "Full range of motion — stretch at the bottom, squeeze at the top"],
  "_back":       ["Pull with your elbows, not your hands — feel the lats working", "Initiate the movement by depressing your shoulder blades", "Full stretch at the start position before each rep"],
  "_shoulders":  ["Avoid shrugging — keep shoulders down and away from ears", "Control the descent — don't let gravity do the work", "Stop before you feel shoulder impingement — quality over load"],
  "_legs":       ["Drive through full foot — heel and ball of foot engaged", "Knees stay in line with toes throughout the movement", "Full depth when possible — partial reps limit muscle activation"],
  "_core":       ["Brace your core before and throughout every rep", "Exhale on exertion — don't hold your breath", "Quality over quantity — feel the muscle working"],
  "_general":    ["Full range of motion for maximum muscle stimulus", "Control the eccentric (lowering) — at least 2 seconds", "Leave 1–2 reps in reserve to maintain good form"],
};

function getExerciseTips(name, group) {
  try {
    const rule = getExerciseRule(name, group);
    if (rule?.formCues?.length && (rule.source === "exercise_rule" || rule.source === "group_fallback")) {
      return rule.formCues.slice(0, 4);
    }
  } catch {
    // fall through to static tips
  }
  const key = String(name || "").toLowerCase().trim();
  if (EXERCISE_TIPS[key]) return EXERCISE_TIPS[key];
  // Try partial match
  const partialKey = Object.keys(EXERCISE_TIPS).find((k) => k.startsWith("_") === false && key.includes(k));
  if (partialKey) return EXERCISE_TIPS[partialKey];
  // Fall back to group tips
  const groupLower = String(group || "").toLowerCase();
  if (groupLower.includes("chest")) return EXERCISE_TIPS["_chest"];
  if (groupLower.includes("back")) return EXERCISE_TIPS["_back"];
  if (groupLower.includes("shoulder")) return EXERCISE_TIPS["_shoulders"];
  if (groupLower.includes("leg") || groupLower.includes("quad") || groupLower.includes("glute") || groupLower.includes("ham") || groupLower.includes("calf")) return EXERCISE_TIPS["_legs"];
  if (groupLower.includes("core")) return EXERCISE_TIPS["_core"];
  return EXERCISE_TIPS["_general"];
}

function getPolicyForExercise(exercise, faultState = null) {
  try {
    return buildLiveCoachPolicy({
      exerciseName: exercise?.name || "",
      group: exercise?.group || "",
      planFocus: exercise?.coachingFocus || exercise?.instructions || "",
      recentIssues: faultState?.recentIssues || [],
      faultCounts: faultState?.faultCounts || {},
    });
  } catch {
    return null;
  }
}

function ExerciseInfoCard({ exercise, coachPolicy = null }) {
  const { theme } = useTheme();
  const cfg = getMuscleConfig(exercise?.group || "General");
  const tips = getExerciseTips(exercise?.name, exercise?.group);
  const policy = coachPolicy || getPolicyForExercise(exercise);
  const tempoLabel = policy?.tempoLabel || "";
  const focusLine = policy?.primaryFocus || exercise?.coachingFocus || "";
  const ei = useMemo(() => StyleSheet.create({
    card:      { borderWidth: 1, borderRadius: 16, marginBottom: 12, overflow: "hidden" },
    header:    { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderBottomWidth: 1 },
    iconWrap:  { width: 48, height: 48, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
    icon:      { fontSize: 22 },
    name:      { fontSize: 17, fontWeight: "900", letterSpacing: -0.3 },
    group:     { color: theme.muted, fontSize: 12, fontWeight: "700", marginTop: 2 },
    tempo:     { color: theme.accent, fontSize: 11, fontWeight: "800", marginTop: 4 },
    focusBox:  { marginHorizontal: 14, marginTop: 10, marginBottom: 2, padding: 10, borderRadius: 12, borderWidth: 1, backgroundColor: theme.cardInner },
    focusLabel:{ fontSize: 9, fontWeight: "900", letterSpacing: 1, textTransform: "uppercase", marginBottom: 4, color: theme.accent },
    focusText: { color: theme.text, fontSize: 13, fontWeight: "700", lineHeight: 18 },
    tips:      { paddingHorizontal: 14, paddingVertical: 12 },
    tipsTitle: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 8 },
    tipRow:    { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 6 },
    tipDot:    { width: 5, height: 5, borderRadius: 3, marginTop: 6, flexShrink: 0 },
    tipText:   { color: theme.text, fontSize: 13, lineHeight: 19, flex: 1 },
  }), [theme]);
  return (
    <View style={[ei.card, { borderColor: cfg.color + "44", backgroundColor: cfg.bg }]}>
      <View style={[ei.header, { borderBottomColor: cfg.color + "33" }]}>
        <View style={[ei.iconWrap, { backgroundColor: cfg.color + "22", borderColor: cfg.color + "44" }]}>
          <MuscleGroupIcon group={exercise?.group} color={cfg.color} size={26} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[ei.name, { color: cfg.color }]}>{exercise?.name}</Text>
          <Text style={ei.group}>{exercise?.group || "General"}{policy?.label ? ` · ${policy.label}` : ""}</Text>
          {!!tempoLabel && <Text style={ei.tempo}>Tempo {tempoLabel}</Text>}
        </View>
      </View>
      {!!focusLine && (
        <View style={[ei.focusBox, { borderColor: cfg.color + "33" }]}>
          <Text style={ei.focusLabel}>Coaching focus</Text>
          <Text style={ei.focusText} numberOfLines={3}>{focusLine}</Text>
        </View>
      )}
      <View style={ei.tips}>
        <Text style={[ei.tipsTitle, { color: cfg.color + "cc" }]}>Form cues</Text>
        {tips.map((tip, i) => (
          <View key={i} style={ei.tipRow}>
            <View style={[ei.tipDot, { backgroundColor: cfg.color }]} />
            <Text style={ei.tipText}>{tip}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function getDisplaySets(active, exercise) {
  const edited = active?.sessionEdits?.[exercise.id]?.sets;
  const source = Array.isArray(edited) && edited.length ? edited : exercise?.sets || [];
  return source.map((s, idx) => normaliseSet(s, idx));
}

function parseRepLow(text) {
  const first = parseInt(String(text || "").split("-")[0], 10);
  return Number.isFinite(first) ? first : 10;
}

function normaliseTempo(value) {
  const raw = cleanText(value).replace(/\s+/g, "");
  if (!raw) return DEFAULT_TEMPO;
  if (/^\d+-\d+-\d+$/.test(raw)) return raw;
  if (/^\d+$/.test(raw)) return raw;
  return DEFAULT_TEMPO;
}

function estimateTutFromSet(setLike) {
  return normaliseTempo(setLike?.tut);
}

function getTempoSummary(sets = []) {
  const tempos = [...new Set((Array.isArray(sets) ? sets : []).map((s) => estimateTutFromSet(s)).filter(Boolean))];
  if (!tempos.length) return DEFAULT_TEMPO;
  if (tempos.length === 1) return tempos[0];
  return `${tempos[0]}+`;
}

function formatSeconds(total) {
  const sec = Math.max(0, Number(total) || 0);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function haversineMeters(a, b) {
  if (!a || !b) return 0;
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad((b.latitude || 0) - (a.latitude || 0));
  const dLon = toRad((b.longitude || 0) - (a.longitude || 0));
  const lat1 = toRad(a.latitude || 0);
  const lat2 = toRad(b.latitude || 0);

  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(lat1) * Math.cos(lat2);

  const c = 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  return R * c;
}

function reindexDoneMap(doneMap, removedIndex) {
  const next = {};
  Object.keys(doneMap || {}).forEach((key) => {
    if (!doneMap[key]) return;
    const idx = Number(key);
    if (!Number.isFinite(idx)) return;
    if (idx < removedIndex) next[idx] = true;
    if (idx > removedIndex) next[idx - 1] = true;
  });
  return next;
}

function moveItem(arr, fromIndex, toIndex) {
  const next = [...arr];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

function getSnapshotSets(snapshot) {
  const sets = Array.isArray(snapshot?.lastSession?.sets) ? snapshot.lastSession.sets : [];
  const doneMap = snapshot?.lastSession?.done || {};
  const completed = sets.filter((_, idx) => !!doneMap[idx]);
  const source = completed.length ? completed : sets;
  return source.map((setLike, idx) => normaliseSet(setLike, idx));
}

function numberOf(v) {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// The first number only: numberOf("8-12") reads 812
function firstNumber(v) {
  const m = String(v ?? "").match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

/** Holds are done for time, so the coach says seconds, not reps. */
function isTimedHold(name = "") {
  return /\b(planks?|holds?|wall sits?|hangs?|hollow|l-?sits?)\b/i.test(String(name || ""));
}

/** "Last time: 100 kilos for 8, 7 and 6." from the last session's logged sets at its top weight. */
function lastTimeLine(snapshot, name = "") {
  const raw = Array.isArray(snapshot?.lastSession?.sets) ? snapshot.lastSession.sets : [];
  const done = snapshot?.lastSession?.done || {};
  const sets = raw
    .filter((_, i) => !!done[i])
    .map((x) => ({ w: firstNumber(x?.completedWeight || x?.weight), r: Math.round(firstNumber(x?.completedReps || x?.reps)) }))
    .filter((x) => x.r > 0);
  if (!sets.length) return "";
  const top = Math.max(...sets.map((x) => x.w));
  const reps = sets.filter((x) => x.w === top).map((x) => x.r).slice(0, 4);
  const list = reps.length > 1 ? `${reps.slice(0, -1).join(", ")} and ${reps[reps.length - 1]}` : `${reps[0]}`;
  const unit = isTimedHold(name) ? "seconds" : "reps";
  return top > 0 ? `Last time: ${top} kilos for ${list}${unit === "seconds" ? " seconds" : ""}.` : `Last time: ${list} ${unit}.`;
}

/** Bodyweight lifts and holds have no weight to ask about. */
function isBodyweightOrHold(name = "") {
  return /\b(planks?|holds?|wall sits?|carry|carries|farmer|hangs?|push.?ups?|press.?ups?|pull.?ups?|chin.?ups?|dips?|air squats?|bodyweight|burpees?|sit.?ups?|crunch(es)?|mountain climbers?|jumping jacks?|bird dogs?|dead bugs?|hollow|superman)\b/i.test(String(name || ""));
}

function buildExerciseSummary(snapshot, goal = "Build muscle") {
  const suggestion = suggestFromSnapshot(snapshot, goal);
  if (suggestion?.note) return suggestion.note;

  const pb = snapshot?.personalBest || {};
  const parts = [];

  if (pb?.bestWeight) {
    parts.push(`PB ${pb.bestWeight}kg${pb.bestRepsAtBestWeight ? ` x ${pb.bestRepsAtBestWeight}` : ""}`);
  }

  if (snapshot?.lastSession?.finishedAt) {
    parts.push(`Last ${new Date(snapshot.lastSession.finishedAt).toLocaleDateString(undefined)}`);
  }

  return parts.join("  •  ") || "No previous history yet";
}

function getSyncTone(status = {}, { muted = '#64748B', accent = '#60A5FA' } = {}) {
  const GREEN_S = '#22C55E', AMBER_S = '#FB923C', RED_S = '#EF4444';
  switch (status?.state) {
    case "syncing":
      return { color: accent,  bg: accent  + "18", label: "Syncing" };
    case "synced":
      return { color: GREEN_S, bg: GREEN_S + "18", label: "Synced" };
    case "offline":
      return { color: AMBER_S, bg: AMBER_S + "18", label: "Offline" };
    case "error":
      return { color: RED_S,   bg: RED_S   + "18", label: "Sync issue" };
    default:
      return { color: muted,   bg: muted   + "14", label: "Local only" };
  }
}

function buildWorkoutCompletionSummary(active, goal = "Build muscle") {
  const exercises = Array.isArray(active?.session?.exercises) ? active.session.exercises : [];
  const done = active?.done || {};
  const completedSets = Object.values(done).reduce(
    (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
    0
  );
  const totalSets = exercises.reduce((sum, exercise) => sum + getDisplaySets(active, exercise).length, 0);
  const completedExercises = exercises.filter((exercise) => {
    const target = getDisplaySets(active, exercise).length;
    const doneCount = Object.values(done?.[exercise.id] || {}).filter(Boolean).length;
    return target > 0 && doneCount >= target;
  }).length;

  const elapsedSec = Number(active?.ui?.sessionTimer?.elapsed || 0);
  const minutes = Math.max(1, Math.round(elapsedSec / 60));

  let bestSet = null;
  exercises.forEach((exercise) => {
    const sets = getDisplaySets(active, exercise);
    const doneMap = done?.[exercise.id] || {};

    sets.forEach((setLike, idx) => {
      if (!doneMap[idx]) return;
      const reps = Number(parseRepTarget(setLike?.reps));
      const weight = Number(String(setLike?.weight || "").replace(/[^0-9.]/g, ""));
      const score = Math.max(1, Number.isFinite(reps) ? reps : 0) * Math.max(1, Number.isFinite(weight) ? weight : 1);

      if (!bestSet || score > bestSet.score) {
        bestSet = {
          name: exercise?.name || "Exercise",
          reps: Number.isFinite(reps) ? reps : 0,
          weight: Number.isFinite(weight) ? weight : 0,
          score,
        };
      }
    });
  });

  const bestSetLine = bestSet
    ? bestSet.weight > 0
      ? `Best set: ${bestSet.name} ${bestSet.weight}kg × ${bestSet.reps}.`
      : `Best set: ${bestSet.name} × ${bestSet.reps} reps.`
    : completedSets > 0
    ? `You logged ${completedSets} working sets across ${exercises.length} exercises.`
    : "No sets were marked complete in this session.";

  const completionLine = totalSets > 0 && completedSets < totalSets
    ? `You finished ${completedSets}/${totalSets} planned sets.`
    : `You completed ${completedExercises}/${exercises.length || 1} exercises and kept the session moving well.`;

  const goalLower = String(goal || "").toLowerCase();
  const recoveryLine = completedSets >= 18 || minutes >= 75
    ? "Recovery focus: get a decent protein and carb meal in, rehydrate well, and keep tomorrow lighter if you still feel flat."
    : goalLower.includes("fat")
    ? "Recovery focus: hit protein first, keep the next meal lean, and get a short walk in later today."
    : goalLower.includes("strength")
    ? "Recovery focus: fuel up, rest hard, and aim to beat one main set next session."
    : "Recovery focus: get protein in soon and be ready to progress one lift next time.";

  const summaryText = `${completionLine} ${bestSetLine} ${recoveryLine}`.trim();
  const alertText = `${minutes} min logged.\n\n${completionLine}\n${bestSetLine}\n${recoveryLine}`;

  return { summaryText, alertText };
}

function ExercisePicker({ visible, onClose, onPick, mode = "add" }) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const allExercises = useMemo(() => flattenExerciseLibrary(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allExercises.slice(0, 120);
    return allExercises
      .filter((ex) => {
        const name = String(ex?.name || "").toLowerCase();
        const group = String(ex?.group || "").toLowerCase();
        const tags = Array.isArray(ex?.tags) ? ex.tags.join(" ").toLowerCase() : "";
        return name.includes(q) || group.includes(q) || tags.includes(q);
      })
      .slice(0, 120);
  }, [allExercises, query]);

  const ps = useMemo(() => StyleSheet.create({
    root:      { flex: 1, backgroundColor: theme.bg },
    header:    { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: theme.border },
    title:     { color: theme.text, fontSize: 18, fontWeight: "900" },
    close:     { padding: 6 },
    closeText: { color: theme.muted, fontWeight: "700" },
    search:    { margin: 12, backgroundColor: theme.card, color: theme.text, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: theme.border },
    list:      { paddingHorizontal: 14, paddingBottom: 30 },
    item:        { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 14, padding: 14, marginBottom: 10 },
    itemRow:     { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
    itemName:    { color: theme.text, fontWeight: "800", fontSize: 15, flex: 1, marginRight: 8 },
    itemGroup:   { color: theme.muted, fontSize: 12 },
    itemMeta:    { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, flexWrap: "wrap" },
    diffChip:    { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1 },
    diffChipText:{ fontSize: 10, fontWeight: "800" },
    eqChip:      { backgroundColor: theme.cardInner, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderColor: theme.border },
    eqChipText:  { color: theme.muted, fontSize: 10, fontWeight: "700" },
    empty:       { color: theme.muted, textAlign: "center", marginTop: 30 },
  }), [theme]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={ps.root}>
        <View style={ps.header}>
          <Text style={ps.title}>{mode === "replace" ? "Swap Exercise" : "Add Exercise"}</Text>
          <TouchableOpacity onPress={onClose} style={ps.close}>
            <Text style={ps.closeText}>Close</Text>
          </TouchableOpacity>
        </View>

        <TextInput
          style={ps.search}
          placeholder="Search exercises..."
          placeholderTextColor={theme.muted}
          value={query}
          onChangeText={setQuery}
          autoFocus
        />

        <ScrollView
          contentContainerStyle={ps.list}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {filtered.map((ex, i) => {
            const diff = ex?.difficulty || "Intermediate";
            const diffColor = diff === "Beginner" ? "#22C55E" : diff === "Advanced" ? "#F97316" : "#60A5FA";
            const equip = Array.isArray(ex?.equipment) ? ex.equipment : [];
            return (
              <TouchableOpacity
                key={`${ex?.name || "ex"}_${i}`}
                style={ps.item}
                onPress={() => { onPick(ex); setQuery(""); onClose(); }}
              >
                <View style={ps.itemRow}>
                  <Text style={ps.itemName}>{ex?.name || "Exercise"}</Text>
                  <View style={[ps.diffChip, { backgroundColor: diffColor + "20", borderColor: diffColor + "50" }]}>
                    <Text style={[ps.diffChipText, { color: diffColor }]}>{diff}</Text>
                  </View>
                </View>
                <Text style={ps.itemGroup}>{ex?.group || "General"}</Text>
                {equip.length > 0 && (
                  <View style={ps.itemMeta}>
                    {equip.map((eq) => (
                      <View key={eq} style={ps.eqChip}>
                        <Text style={ps.eqChipText}>{eq}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </TouchableOpacity>
            );
          })}

          {!filtered.length ? <Text style={ps.empty}>No exercises found</Text> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function getLastCompletedSetText(exercise, sets, doneMap) {
  const doneIndices = Object.keys(doneMap || {})
    .map(Number)
    .filter((i) => doneMap[i])
    .sort((a, b) => b - a);
  if (!doneIndices.length) return "";
  const s = sets[doneIndices[0]];
  if (!s) return "";
  // Prefer live-engine / completed reps over planned target
  const reps = parseInt(s.completedReps || s.liveEngineReps || s.reps, 10) || 0;
  const weight = parseFloat(String(s.completedWeight || s.weight || "").replace(/[^0-9.]/g, "")) || 0;
  if (weight > 0) {
    const label = String(s.weight || "").toLowerCase().includes("db") || String(s.weight || "").toLowerCase().includes("dumbbell")
      ? `${weight} kilos dumbbells`
      : `${weight} kilos`;
    return `${label} by ${reps}`;
  }
  return reps > 0 ? `${reps} reps` : "";
}

function firstIncompleteSetIndex(sets = [], doneMap = {}) {
  for (let i = 0; i < sets.length; i += 1) {
    if (!doneMap[i]) return i;
  }
  return -1;
}

function isExerciseOpen(active, exercise) {
  if (!exercise?.id || active?.skipped?.[exercise.id]) return false;
  const targetSets = getDisplaySets(active, exercise).length;
  const doneCount = Object.values(active?.done?.[exercise.id] || {}).filter(Boolean).length;
  return doneCount < targetSets;
}

/** The exercise being trained now: the one picked with "Do now" / camera switch, else the first unfinished, unskipped one. */
function findCurrentExerciseIndex(active) {
  const exercises = active?.session?.exercises || [];
  const focusId = active?.ui?.focusExerciseId;
  const focusIdx = focusId ? exercises.findIndex((ex) => ex.id === focusId && isExerciseOpen(active, ex)) : -1;
  return focusIdx >= 0 ? focusIdx : exercises.findIndex((ex) => isExerciseOpen(active, ex));
}

function findNextOpenExercise(active, currentId) {
  const exercises = active?.session?.exercises || [];
  const idx = exercises.findIndex((ex) => ex.id === currentId);
  const after = exercises.slice(idx + 1).find((ex) => isExerciseOpen(active, ex));
  return after || exercises.slice(0, Math.max(0, idx)).find((ex) => isExerciseOpen(active, ex)) || null;
}

function getLatestCueForExercise(exerciseId, techniqueReviews, gymMonitorState, policyCue = "") {
  const review = techniqueReviews?.[exerciseId];
  if (review?.nextSetCue) return review.nextSetCue;
  if (review?.corrections?.[0]) return review.corrections[0];
  if (policyCue) return policyCue;
  if (gymMonitorState?.currentExerciseId === exerciseId && gymMonitorState?.lastCue) {
    return gymMonitorState.lastCue;
  }
  return gymMonitorState?.lastCue || "";
}

export default function ActiveWorkoutScreen({ onExit }) {
  const { theme, themeId } = useTheme();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  // Shadow module-level constants so inline JSX styles respond to theme
  const BG = theme.bg, CARD = theme.card, CARD2 = theme.cardInner, BORDER = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, GREEN = theme.green, PRIMARY = theme.accent;
  const RED = theme.red, AMBER = theme.orange;

  const styles = useMemo(() => StyleSheet.create({
  container: { flex: 1, backgroundColor: BG },
  scroll: { padding: 14, paddingBottom: 90 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: BG },
  prevHint: { color: PRIMARY, fontSize: 10, fontWeight: "700", textAlign: "center", marginTop: -2, marginBottom: 6, opacity: 0.7, letterSpacing: 0.3 },
  exVolTotal: { color: PRIMARY, fontSize: 11, fontWeight: "800", textAlign: "right", marginBottom: 4, opacity: 0.85 },
  prBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: AMBER + "22", borderWidth: 1, borderColor: AMBER + "66" },
  prBadgeText: { color: AMBER, fontSize: 11, fontWeight: "900" },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
    backgroundColor: CARD2,
  },

  headerBtn: { minWidth: 64, paddingVertical: 8 },
  headerBtnText: { color: MUTED, fontWeight: "800", fontSize: 14 },
  headerCenter: { flex: 1, alignItems: "center" },
  title: { color: TEXT, fontSize: 20, fontWeight: "900" },
  subTitle: { color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 2 },

  finishMiniBtn: {
    backgroundColor: GREEN,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  finishMiniText: { color: "#022c22", fontWeight: "900", fontSize: 13 },

  heroCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
  },

  timer: { color: PRIMARY, fontSize: 46, fontWeight: "900", textAlign: "center" },
  focusCard: {
    marginTop: 14,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: PRIMARY + "33",
    borderRadius: 16,
    padding: 12,
  },
  focusTopRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  focusEyebrow: {
    color: PRIMARY,
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  focusTitle: { color: TEXT, fontSize: 18, fontWeight: "900" },
  focusMeta: { color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 4, lineHeight: 18 },
  focusPercentPill: {
    minWidth: 58,
    backgroundColor: PRIMARY + "18",
    borderWidth: 1,
    borderColor: PRIMARY + "44",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: "center",
  },
  focusPercentText: { color: PRIMARY, fontSize: 17, fontWeight: "900" },
  focusProgressTrack: {
    height: 8,
    backgroundColor: BORDER,
    borderRadius: 999,
    overflow: "hidden",
    marginTop: 12,
  },
  focusProgressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: GREEN,
  },
  distance: { color: GREEN, fontSize: 24, fontWeight: "800", textAlign: "center", marginTop: 6 },

  heroStats: { flexDirection: "row", gap: 10, marginTop: 16 },

  heroPill: {
    flex: 1,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: "center",
  },
  heroPillLabel: { color: MUTED, fontSize: 11, fontWeight: "700" },
  heroPillValue: { color: TEXT, fontSize: 18, fontWeight: "900", marginTop: 4 },

  restModalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  restModalSheet: {
    backgroundColor: CARD,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 40,
    borderTopWidth: 1,
    borderTopColor: BORDER,
  },
  restModalHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  restModalExName: {
    color: TEXT,
    fontSize: 20,
    fontWeight: "900",
  },
  restModalSubtitle: {
    color: MUTED,
    fontSize: 13,
    fontWeight: "700",
    marginTop: 2,
  },
  soundBtn: {
    padding: 6,
  },
  soundBtnText: {
    fontSize: 24,
  },
  restModalBarTrack: {
    height: 6,
    backgroundColor: BORDER,
    borderRadius: 3,
    overflow: "hidden",
    marginBottom: 20,
  },
  restModalBarFill: {
    height: 6,
    borderRadius: 3,
  },
  restModalTimer: {
    color: PRIMARY,
    fontSize: 72,
    fontWeight: "900",
    textAlign: "center",
    lineHeight: 80,
    marginBottom: 24,
  },
  restModalControls: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 12,
    marginBottom: 20,
  },
  restModalBtn: {
    paddingVertical: 12,
    paddingHorizontal: 22,
    backgroundColor: CARD2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
  },
  restModalBtnText: {
    color: TEXT,
    fontWeight: "800",
    fontSize: 15,
  },
  restModalCoach: {
    marginTop: 4,
    marginBottom: 8,
  },

  aiCoachCard: {
    backgroundColor: CARD2,
    borderRadius: 16,
    padding: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: PRIMARY + "33",
  },
  aiCoachLabel: {
    color: PRIMARY,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    marginBottom: 8,
  },
  aiCoachFeedback: {
    color: TEXT,
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 22,
  },
  aiCoachNote: {
    color: MUTED,
    fontSize: 13,
    fontWeight: "700",
    marginTop: 6,
    lineHeight: 18,
  },
  aiApplyBtn: {
    marginTop: 14,
    backgroundColor: PRIMARY + "20",
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: PRIMARY + "55",
    alignItems: "center",
  },
  aiApplyBtnText: {
    color: PRIMARY,
    fontSize: 14,
    fontWeight: "900",
  },
  aiModifyBtn: {
    marginTop: 10,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    alignItems: "center",
  },
  aiModifyBtnText: {
    fontSize: 14,
    fontWeight: "900",
  },
  formCueBlock: {
    backgroundColor: AMBER + "1A",
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: AMBER + "55",
  },
  formCueLabel: {
    color: AMBER,
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1.6,
    textTransform: "uppercase",
    marginBottom: 5,
  },
  formCueTip: {
    color: TEXT,
    fontSize: 15,
    fontWeight: "800",
    lineHeight: 22,
  },
  recordRestBtn: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: PRIMARY + "55",
    backgroundColor: PRIMARY + "10",
  },
  recordRestBtnText: {
    color: PRIMARY,
    fontSize: 14,
    fontWeight: "900",
    letterSpacing: 0.2,
  },

  restChatSection: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: BORDER,
    paddingTop: 12,
  },
  restChatScroll: {
    maxHeight: 180,
    marginBottom: 10,
  },
  restChatBubble: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 8,
    maxWidth: "90%",
  },
  restChatUser: {
    backgroundColor: "#1e3a5f",
    alignSelf: "flex-end",
  },
  restChatModel: {
    backgroundColor: CARD2,
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: BORDER,
  },
  restChatText: {
    color: TEXT,
    fontSize: 14,
    lineHeight: 20,
  },
  restChatInputRow: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
  },
  restChatInput: {
    flex: 1,
    backgroundColor: CARD2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: TEXT,
    fontSize: 14,
  },
  restChatSend: {
    width: 46,
    height: 46,
    backgroundColor: PRIMARY,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  restChatSendText: {
    color: "#fff",
    fontSize: 20,
    fontWeight: "900",
  },

  restPanel: {
    backgroundColor: CARD2,
    borderTopWidth: 1,
    borderTopColor: BORDER,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
  },
  restPanelTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  restPanelLabel: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  restPanelTimer: {
    color: PRIMARY,
    fontSize: 40,
    fontWeight: "900",
    lineHeight: 46,
  },
  restPanelControls: {
    flexDirection: "row",
    gap: 8,
  },
  restAdjBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    backgroundColor: CARD,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  restAdjText: {
    color: TEXT,
    fontWeight: "800",
    fontSize: 13,
  },

  heroSkipRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  heroActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
    gap: 10,
  },
  heroInsightCard: {
    marginTop: 12,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: PRIMARY + "33",
    borderRadius: 14,
    padding: 12,
  },
  heroInsightLabel: {
    color: PRIMARY,
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  heroInsightText: {
    color: TEXT,
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 19,
  },
  heroInsightMeta: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 8,
  },
  heroInsightFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  syncMiniPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  syncMiniDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  syncMiniText: {
    fontSize: 11,
    fontWeight: "900",
  },

  secondaryActionBtn: {
    flex: 1,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  secondaryActionText: { color: PRIMARY, fontWeight: "900" },

  notesCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 18,
    padding: 14,
    marginBottom: 14,
  },
  notesLabel: { color: TEXT, fontWeight: "800", marginBottom: 8 },
  notesInput: {
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 12,
    color: TEXT,
    minHeight: 80,
    padding: 12,
    textAlignVertical: "top",
  },

  exerciseCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 18,
    padding: 14,
    marginBottom: 12,
  },
  exerciseCardCurrent: {
    borderColor: PRIMARY + "66",
    shadowColor: PRIMARY,
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  exerciseHeader: { flexDirection: "row", alignItems: "center" },
  exerciseNameRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  exerciseName: { color: TEXT, fontSize: 16, fontWeight: "900" },
  exerciseMeta: { color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 4 },
  currentBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: PRIMARY + "20",
    borderWidth: 1,
    borderColor: PRIMARY + "40",
  },
  currentBadgeText: { color: PRIMARY, fontSize: 10, fontWeight: "900", textTransform: "uppercase" },

  exerciseTopActions: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: 10 },
  expandHint: { color: MUTED, fontWeight: "800", fontSize: 12 },

  miniActionBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  miniActionText: { color: TEXT, fontWeight: "900" },

  removeExerciseBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  removeExerciseText: { color: RED, fontWeight: "900", fontSize: 16 },

  historyStrip: {
    marginTop: 14,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  historyStripTitle: { color: TEXT, fontWeight: "900", fontSize: 13 },
  historyStripText: { color: MUTED, fontSize: 12, lineHeight: 18, fontWeight: "700" },

  smallInfoBtn: {
    backgroundColor: "rgba(59,130,246,0.15)",
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.35)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  smallInfoBtnText: { color: "#93c5fd", fontWeight: "900", fontSize: 12 },

  setHeader: { flexDirection: "row", marginTop: 16, marginBottom: 8 },
  colHead: { flex: 1, color: MUTED, fontSize: 10, fontWeight: "900", textAlign: "center", textTransform: "uppercase", letterSpacing: 0.6 },

  setRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
    gap: 8,
    position: "relative",
  },
  setRowDone: { opacity: 0.72 },

  rpeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 5,
    marginBottom: 10,
    paddingLeft: 26,
  },
  rpeLabel: {
    color: MUTED,
    fontSize: 10,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginRight: 2,
  },
  rpeChip: {
    width: 30,
    height: 26,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  rpeChipText: {
    fontSize: 12,
    fontWeight: "900",
  },
  setNum: {
    color: MUTED,
    fontWeight: "900",
    fontSize: 16,
    textAlign: "center",
  },
  setNumBtn: {
    flex: 0.5,
    height: 52,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  doneBtn: {
    height: 52,
    borderRadius: 12,
    backgroundColor: CARD2,
    alignItems: "center",
    justifyContent: "center",
  },
  doneBtnOn: { backgroundColor: GREEN },
  doneBtnText: { color: MUTED, fontWeight: "900", fontSize: 13 },
  doneBtnTextOn: { color: "#fff", fontWeight: "900", fontSize: 15 },

  setInput: {
    height: 52,
    backgroundColor: CARD2,
    borderRadius: 12,
    color: TEXT,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },

  exerciseActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 8,
    marginTop: 12,
  },
  secondaryToolsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: BORDER,
  },
  addSetBtn: {
    minWidth: 82,
    paddingVertical: 9,
    paddingHorizontal: 12,
    backgroundColor: PRIMARY + "22",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: PRIMARY + "44",
    alignItems: "center",
    justifyContent: "center",
  },
  addSetText: { color: PRIMARY, fontWeight: "800", fontSize: 12, textAlign: "center" },
  actionChipPrimary: {
    minWidth: 82,
    paddingVertical: 9,
    paddingHorizontal: 12,
    backgroundColor: PRIMARY + "18",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: PRIMARY + "44",
    alignItems: "center",
    justifyContent: "center",
  },
  actionChipPrimaryText: { color: PRIMARY, fontWeight: "900", fontSize: 12, textAlign: "center" },
  actionChip: {
    minWidth: 82,
    paddingVertical: 9,
    paddingHorizontal: 12,
    backgroundColor: CARD2,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  actionChipText: { color: MUTED, fontWeight: "800", fontSize: 12, textAlign: "center" },
  actionChipDisabled: { opacity: 0.45 },
  actionChipDanger: {
    borderColor: RED + "55",
    backgroundColor: RED + "10",
  },
  actionChipDangerText: { color: RED, fontWeight: "900", fontSize: 12 },

  addExerciseBtn: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: PRIMARY,
    borderStyle: "dashed",
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 4,
  },
  addExerciseText: { color: PRIMARY, fontWeight: "900", fontSize: 15 },

  finishBtn: {
    backgroundColor: GREEN,
    padding: 18,
    borderRadius: 14,
    alignItems: "center",
    marginTop: 16,
  },
  finishText: { color: "#022c22", fontWeight: "900", fontSize: 17 },

  btn: { backgroundColor: "#1e293b", padding: 14, borderRadius: 10, marginTop: 20 },
  btnText: { color: TEXT, fontWeight: "700" },

  pickerRoot: { flex: 1, backgroundColor: BG },
  pickerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
  },
  pickerTitle: { color: TEXT, fontSize: 18, fontWeight: "900" },
  pickerClose: { padding: 6 },
  pickerCloseText: { color: MUTED, fontWeight: "700" },
  pickerSearch: {
    margin: 12,
    backgroundColor: CARD,
    color: TEXT,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BORDER,
  },
  pickerList: { paddingHorizontal: 14, paddingBottom: 30 },
  pickerItem: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  pickerItemName: { color: TEXT, fontWeight: "800", fontSize: 15 },
  pickerItemGroup: { color: MUTED, fontSize: 12, marginTop: 4 },
  emptyPicker: { color: MUTED, textAlign: "center", marginTop: 30 },

  techniqueCard: {
    marginTop: 12,
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
  },
  techniqueHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  techniqueTitle: {
    fontSize: 13,
    fontWeight: "900",
    flex: 1,
  },
  techniqueScoreBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  techniqueScore: {
    fontSize: 12,
    fontWeight: "900",
  },
  techniqueSafetyFlag: {
    color: RED,
    fontSize: 12,
    fontWeight: "900",
  },
  techniqueOverall: {
    color: TEXT,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600",
    marginBottom: 10,
  },
  techniqueSection: {
    marginBottom: 8,
    gap: 4,
  },
  techniquePositive: {
    color: GREEN,
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 18,
  },
  techniqueCorrection: {
    color: AMBER,
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 18,
  },
  techniqueCueRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: BORDER,
  },
  techniqueCueLabel: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
  },
  techniqueCue: {
    color: PRIMARY,
    fontSize: 12,
    fontWeight: "900",
    flex: 1,
  },
  techniqueAnalyzing: {
    color: MUTED,
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 8,
  },
  techniqueRecordAgain: {
    marginTop: 10,
    alignSelf: "flex-end",
  },
  techniqueRecordAgainText: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
  },

  interExZone: {
    marginVertical: 4,
    borderRadius: 12,
    overflow: "hidden",
  },
  interExZoneActive: {
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: PRIMARY + "44",
    borderRadius: 14,
    marginVertical: 8,
  },
  interExTimerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
  },
  interExLabel: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  interExTimer: {
    color: PRIMARY,
    fontSize: 36,
    fontWeight: "900",
  },
  interExControls: {
    flexDirection: "row",
    gap: 8,
  },
  interExBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: CARD,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER,
  },
  interExBtnText: {
    color: TEXT,
    fontWeight: "800",
    fontSize: 13,
  },
  interExDone: {
    padding: 14,
    alignItems: "center",
  },
  interExDoneText: {
    color: GREEN,
    fontWeight: "900",
    fontSize: 14,
  },
  interExIdle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 10,
  },
  interExIdleText: {
    color: MUTED,
    fontSize: 13,
    fontWeight: "700",
  },
  interExIdleArrow: {
    color: MUTED,
    fontSize: 11,
  },

  // ── Exercise info card ───────────────────────────────────────────────────
  exInfoCard: {
    borderWidth: 1,
    borderRadius: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  exInfoHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  exInfoIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  exInfoIcon: {
    fontSize: 22,
  },
  exInfoName: {
    fontSize: 17,
    fontWeight: "900",
    letterSpacing: -0.3,
  },
  exInfoGroup: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 2,
  },
  exInfoTips: {
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  exInfoTipsTitle: {
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  exInfoTipRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginBottom: 6,
  },
  exInfoTipDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginTop: 6,
    flexShrink: 0,
  },
  exInfoTipText: {
    color: TEXT,
    fontSize: 13,
    lineHeight: 19,
    flex: 1,
    opacity: 0.85,
  },
}), [theme]);

  const [active, setActive] = useState(null);
  const [originalPlan, setOriginalPlan] = useState(null);
  const [selectedSets, setSelectedSets] = useState({});
  const [notes, setNotes] = useState("");
  const [distanceM, setDistanceM] = useState(0);
  const [recentReviewSummary, setRecentReviewSummary] = useState(""); // for smarter AI coaching from weekly review
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerMode, setPickerMode] = useState("add");
  const [replaceTargetId, setReplaceTargetId] = useState("");
  const [restRemaining, setRestRemaining] = useState(0);
  const [expandedId, setExpandedId] = useState("");
  const [showExtraToolsId, setShowExtraToolsId] = useState("");
  const [loading, setLoading] = useState(true);
  const [finishing, setFinishing] = useState(false);
  const [completionData, setCompletionData] = useState(null); // shown in post-workout modal
  const [snapshots, setSnapshots] = useState({});
  const [planGoal, setPlanGoal] = useState("Build muscle");
  const [coachAdvice, setCoachAdvice] = useState({});
  const [aiSetCoach, setAiSetCoach] = useState({});
  const [aiSetLoading, setAiSetLoading] = useState({});
  const [activeRestSetIndex, setActiveRestSetIndex] = useState(0);
  const [techniqueReviews, setTechniqueReviews] = useState({});
  const [sessionFaults, setSessionFaults] = useState({});
  const syncStatus = useSyncStatus();
  const [videoAnalyzing, setVideoAnalyzingState] = useState({});
  const setVideoAnalyzing = (updater) => {
    setVideoAnalyzingState((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      videoAnalyzingRef.current = next;
      return next;
    });
  };
  const sessionFaultsRef = useRef({});
  const [activeRestExerciseId, setActiveRestExerciseId] = useState("");
  const [restModalVisible, setRestModalVisible] = useState(false);
  // Bumped every time a rest starts, so the countdown restarts even if the rest sheet never closed
  const [restToken, setRestToken] = useState(0);
  const [restTotal, setRestTotal] = useState(75);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [interExTimer, setInterExTimer] = useState(null); // { exerciseId, endsAtMs }
  const [restChatHistory, setRestChatHistory] = useState([]);
  const [restAskText, setRestAskText] = useState("");
  const [restAsking, setRestAsking] = useState(false);
  const [coachAudioSettings, setCoachAudioSettings] = useState(null);
  const [gymMonitorSettings, setGymMonitorSettings] = useState(null);
  const [gymMonitorState, setGymMonitorState] = useState(null);
  const [monitorPanelOpen, setMonitorPanelOpen] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [monitorPhase, setMonitorPhase] = useState("idle"); // "idle"|"exercising"|"resting"
  const [autoRestActive, setAutoRestActive] = useState(false);
  const [autoRestRemaining, setAutoRestRemaining] = useState(0);
  const [liveMonitorReps, setLiveMonitorReps] = useState(0);
  const [liveMonitorPhaseLabel, setLiveMonitorPhaseLabel] = useState("Ready");
  // On-device body tracking + camera weight read
  const [poseStatus, setPoseStatus] = useState(null); // { stage, message, delegate }
  const [poseSetSummary, setPoseSetSummary] = useState(null);
  const [photoConsentOpen, setPhotoConsentOpen] = useState(false);
  const [cameraLoad, setCameraLoad] = useState(null); // identifyLoadFromImage result + { exerciseId, setIndex }
  const cameraLoadRef = useRef(null);
  const loadIdBusyRef = useRef(false);
  const poseUiAtRef = useRef(0);
  const poseHandlerRef = useRef(null);
  const onPoseFrameRef = useRef((frame) => poseHandlerRef.current?.(frame));
  const liveSetCoachRef = useRef(null);   // in-set voice coaching state for the current set
  const liveSetResultRef = useRef(null);  // { exerciseId, rpe, summary, at } from the set that just ended
  const presenceRef = useRef({ seenSince: 0, goneSince: 0, announced: false });
  const cameraRef = useRef(null);
  const watchIntervalRef = useRef(null);
  const watchTickRef = useRef(null);
  // Bumped on every start/stop so an in-flight camera check from an old loop is dropped
  const watchGenRef = useRef(0);
  // First pose rep while resting — only becomes a set once a second rep follows
  const pendingFirstRepRef = useRef(null);
  const warmupSetRef = useRef(null);       // exercise id while a camera set started as a warm-up is going
  const warmupHintSaidRef = useRef(false); // "Warming up first? Tap Warm-up…", once a session
  const absentCountRef = useRef(0);
  // Delayed coach actions (form snapshot, weight prompt) — cleared when the session ends
  const coachTimeoutsRef = useRef([]);
  const markSetBusyRef = useRef(new Set());
  const loadRaisedRef = useRef(new Set());
  // Exercises already offered "Add 2.5 kg" this session (offered once, not every set)
  const loadOfferedRef = useRef(new Set());
  // What "Ready" says when this rest ends: the next exercise after a last set, or "Last set"
  const restReadyPlanRef = useRef(null);
  // Lifts with a form safety flag this session: no weight increases
  const safetyHoldRef = useRef(new Set());
  const prSaidRef = useRef({}); // exerciseId -> { w, r } of the last best the coach called out
  const weightAskedRef = useRef(new Set()); // exercises the coach already asked "what weight was that?"
  const sessionOverRef = useRef(false); // Finish pressed or screen closed: the coach stops talking
  const poseLossSaidRef = useRef(""); // body tracking loss already said
  const resumedAtRef = useRef(0); // when the app last came back to the front
  // Frames grabbed during the set for the form check, and the set they were handed off from
  const formFramesRef = useRef(createFormFrameBuffer());
  const formFrameBusyRef = useRef(0);
  const pendingTopFrameRef = useRef(null);
  const unclearStreakRef = useRef(0);
  const saidPlacementRef = useRef(false);
  const formFrameRepRef = useRef(0);
  const setFramesRef = useRef(null);       // { exerciseId, frames, reps, joint, at }
  const sideOnHintRef = useRef(new Set()); // exercises the "film side-on" hint was spoken for
  const outOfShotRef = useRef({ part: null, since: 0, said: new Set() }); // "your feet are out of shot", once per exercise
  const mismatchSaidRef = useRef(new Set()); // "that doesn't look like bench press", once per exercise
  const setCoachHistoryRef = useRef({});     // per exercise: which in-set lines were said, across sets
  const [loadOffer, setLoadOffer] = useState(null); // { exerciseId, setIndex, deltaKg, nextWeight }
  const dismissRestModalRef = useRef(null);
  const watchFailuresRef = useRef(0);
  const lastCameraSwitchRef = useRef("");
  const watchBusyRef = useRef(false);
  const monitorPhaseRef = useRef("idle");
  const consecutiveRestCountRef = useRef(0);
  const repCounterRef = useRef(createRepCounter(""));
  const watchIntervalMsRef = useRef(6000);
  const completingVisionSetRef = useRef(false);
  const autoRestIntervalRef = useRef(null);
  const autoRestRemainingRef = useRef(0);
  const videoAnalyzingRef = useRef({});
  const currentExerciseRef = useRef(null);
  const reolinkCaptureTokenRef = useRef(null);
  const restChatScrollRef = useRef(null);
  const lastSpokenRestKeyRef = useRef("");
  const lastSpokenReadyKeyRef = useRef("");
  const restEndsAtRef = useRef(null);
  const restStartedAtRef = useRef(null);
  const lastActualRestSecondsRef = useRef(null);
  const interExEndsAtRef = useRef(null);
  const interExTimerRef = useRef(null);
  const scrollRef = useRef(null);
  const exercisePositionsRef = useRef({});

  const locationWatcher = useRef(null);
  const lastCoordsRef = useRef(null);
  const sessionTimerRef = useRef(null);
  const restTimerRef = useRef(null);
  const activeRef = useRef(null);
  const finishingRef = useRef(false);
  const libraryExercises = useMemo(() => flattenExerciseLibrary(), []);

  const getFaultState = (exercise) => {
    const key = exercise?.id || String(exercise?.name || "").toLowerCase();
    return sessionFaultsRef.current[key] || sessionFaults[key] || { recentIssues: [], faultCounts: {} };
  };

  const persistSessionFaults = (nextFaults) => {
    sessionFaultsRef.current = nextFaults;
    setSessionFaults(nextFaults);
    // Keep fault map on the active workout so reload mid-session preserves escalation
    patchActive((prev) => ({
      ...prev,
      sessionFaults: nextFaults,
    })).catch(() => {});
  };

  const recordFeedbackFaults = (exercise, feedback = {}) => {
    if (!exercise) return getFaultState(exercise);
    try {
      const nextFaults = recordSetFaults(sessionFaultsRef.current, {
        exerciseId: exercise.id,
        exerciseName: exercise.name || "",
        group: exercise.group || "",
        corrections: feedback?.corrections || [],
        overall: feedback?.overall || feedback?.feedback || "",
        // A clean set's "chase ten" is a target, not a fault: only a correction's cue counts as an issue
        nextSetCue: (feedback?.corrections || []).filter(Boolean).length ? (feedback?.nextSetCue || feedback?.formCue || "") : "",
      });
      persistSessionFaults(nextFaults);
      return nextFaults[exercise.id] || nextFaults[String(exercise.name || "").toLowerCase()] || { recentIssues: [], faultCounts: {} };
    } catch {
      return getFaultState(exercise);
    }
  };

  const clearFormFocusForExercise = (exercise) => {
    if (!exercise) return;
    try {
      const nextFaults = clearExerciseFaults(sessionFaultsRef.current, {
        exerciseId: exercise.id,
        exerciseName: exercise.name || "",
      });
      persistSessionFaults(nextFaults);
      setTechniqueReviews((prev) => {
        if (!prev?.[exercise.id]) return prev;
        const policy = getPolicyForExercise(exercise, { recentIssues: [], faultCounts: {} });
        return {
          ...prev,
          [exercise.id]: {
            ...prev[exercise.id],
            corrections: [],
            nextSetCue: policy?.primaryFocus || prev[exercise.id].nextSetCue || "",
            escalated: false,
          },
        };
      });
      rememberTrainerEvent({
        type: "form_cleared",
        workoutTitle: activeRef.current?.title || activeRef.current?.session?.label || "",
        exerciseName: exercise.name,
        // Clearing means "nothing to fix" — don't save the planned focus as a cue for next time
        cue: "",
        source: "user_clear",
      }).catch(() => {});
    } catch {
      // ignore
    }
  };

  const buildSetCoachingPayload = (exercise, {
    sets,
    nextDoneMap,
    setIndex,
    snapshot,
    nextExForAI,
  }) => {
    const faultState = getFaultState(exercise);
    const policy = getPolicyForExercise(exercise, faultState);
    return {
      goal: planGoal,
      exerciseName: exercise.name || "",
      exerciseGroup: exercise.group || "",
      exercisePurpose: exercise.purpose || "",
      exerciseInstructions: exercise.instructions || "",
      exerciseProgression: exercise.progression || "",
      exerciseCoachingFocus: exercise.coachingFocus || policy?.primaryFocus || "",
      allSets: sets.map((s, i) => ({
        weight: s.completedWeight || s.weight || "",
        reps: s.completedReps || s.liveEngineReps || s.reps || "",
        rpe: Number(s.rpe) || 0,
        done: !!nextDoneMap[i],
      })),
      planSets: (exercise.sets || []).map((s) => ({
        reps: s.reps || "",
        weight: s.weight || "",
      })),
      currentSetIndex: setIndex,
      lastSessionSets: Array.isArray(snapshot?.lastSession?.sets)
        ? snapshot.lastSession.sets.filter((_, i) => !!snapshot?.lastSession?.done?.[i])
        : [],
      sessionHistory: Array.isArray(snapshot?.history)
        ? snapshot.history.slice(-4).map((session) => ({
            dateKey: session.dateKey || "",
            sets: Array.isArray(session.sets) ? session.sets : [],
            done: session.done || {},
          }))
        : [],
      nextExerciseName: nextExForAI?.name || null,
      themeId,
      reviewSummary: recentReviewSummary,
      recentIssues: faultState.recentIssues || [],
      faultCounts: faultState.faultCounts || {},
      _policy: policy,
    };
  };

  // Readiness lightened today's session — switch back to the full plan (before any set is ticked)
  const handleTrainAsPlanned = () => {
    const anyDone = Object.values(activeRef.current?.done || {}).some((m) => Object.values(m || {}).some(Boolean));
    if (anyDone) {
      Alert.alert("Already started", "You've ticked sets already, so today stays as the lighter session.");
      return;
    }
    patchActive((prev) => {
      const original = prev?.readinessAdjust?.original;
      if (!original) return prev;
      return {
        ...prev,
        session: original,
        sessionEdits: {},
        readinessAdjust: { ...prev.readinessAdjust, original: null, restored: true },
      };
    });
  };
  const handleDismissReadiness = () => {
    patchActive((prev) => (prev?.readinessAdjust ? { ...prev, readinessAdjust: { ...prev.readinessAdjust, dismissed: true } } : prev));
  };

  // Work out the new state now (not inside a queued setActive updater, which React may run later),
  // so callers can read what changed — e.g. whether a set was ticked on — straight after this returns
  const patchActive = async (updater) => {
    const base = activeRef.current;
    if (!base) return;
    const next = updater(base);
    activeRef.current = next;
    if (!finishingRef.current) {
      saveActiveWorkout(next).catch((e) => console.log("saveActiveWorkout failed", e));
    }
    setActive((prev) => {
      if (!prev) return prev;
      if (prev === base) return next;
      const merged = updater(prev);
      activeRef.current = merged;
      return merged;
    });
  };

  const scrollToExerciseStart = (exerciseId, animated = true) => {
    if (!exerciseId) return;
    requestAnimationFrame(() => {
      const y = exercisePositionsRef.current?.[exerciseId];
      if (typeof y === "number") {
        scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated });
      }
    });
  };

  useEffect(() => {
    (async () => {
      try {
        const data = await loadActiveWorkout();
        if (data) {
          activeRef.current = data;
          setActive(data);
          setNotes(cleanText(data?.notes));
          setDistanceM(Number(data?.gpsLive?.distanceMeters) || 0);
          let storedFaults = data?.sessionFaults && typeof data.sessionFaults === "object"
            ? data.sessionFaults
            : {};
          try {
            storedFaults = await loadSeededSessionFaults(
              data?.session?.exercises || [],
              storedFaults
            );
          } catch {
            // keep stored
          }
          sessionFaultsRef.current = storedFaults;
          setSessionFaults(storedFaults);
          if (JSON.stringify(data?.sessionFaults || {}) !== JSON.stringify(storedFaults)) {
            const withFaults = { ...data, sessionFaults: storedFaults };
            activeRef.current = withFaults;
            setActive(withFaults);
            saveActiveWorkout(withFaults).catch(() => {});
          }
          const firstEx = data?.session?.exercises?.[0];
          if (firstEx?.id) setExpandedId(firstEx.id);
          setOriginalPlan({
            exerciseIds: (data.session?.exercises || []).map(e => e.id),
            exerciseSets: Object.fromEntries(
              (data.session?.exercises || []).map(e => [e.id, (e.sets || []).length])
            ),
          });
          // Restore rest timer after remount / process resume
          const restTimer = data?.ui?.timers?.rest;
          if (restTimer?.endsAt) {
            const endsAt = Number(restTimer.endsAt);
            const remaining = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
            if (remaining > 0) {
              restEndsAtRef.current = endsAt;
              restStartedAtRef.current = Number(restTimer.startedAt) || Date.now() - ((Number(restTimer.totalSeconds) || remaining) - remaining) * 1000;
              setRestRemaining(remaining);
              setRestTotal(Number(restTimer.totalSeconds) || remaining);
              setActiveRestExerciseId(restTimer.exerciseId || null);
              setRestModalVisible(true);
              setRestToken((n) => n + 1);
            } else if (restTimer.startedAt) {
              // Rest already finished while away — still feed real rest into next set coach
              lastActualRestSecondsRef.current = Math.max(
                1,
                Math.round((Date.now() - Number(restTimer.startedAt)) / 1000)
              );
            }
          }
        }
      } catch (e) {
        console.log("loadActiveWorkout failed", e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    loadPlanSetup()
      .then((s) => { if (s?.goal) setPlanGoal(s.goal); })
      .catch(() => {});
  }, []);

  // Load recent review summary for AI context (nutrition, recovery, focus) to make coaching smarter and personalized
  useEffect(() => {
    (async () => {
      try {
        const rev = await buildWeeklyReview(new Date());
        if (rev) {
          const sum = rev.narrative || rev.summaryText || "";
          setRecentReviewSummary(sum.substring(0, 220));
        }
      } catch {}
    })();
  }, []);

  useEffect(() => {
    loadCoachAudioSettings().then(setCoachAudioSettings).catch(() => {});
    loadRangeBaselines().catch(() => {});
    loadGymMonitorSettings().then((s) => {
      setGymMonitorSettings(s);
      // If monitoring was left enabled from a previous session, restart watch loop once camera is ready
    }).catch(() => {});
    loadGymMonitorState().then(setGymMonitorState).catch(() => {});
    // Cleanup: clear intervals on unmount using refs directly (functions defined later)
    return () => {
      // Screen closed: a form check or AI reply still in flight mustn't start talking afterwards
      sessionOverRef.current = true;
      watchGenRef.current += 1;
      clearInterval(watchIntervalRef.current);
      clearInterval(autoRestIntervalRef.current);
      coachTimeoutsRef.current.forEach(clearTimeout);
      coachTimeoutsRef.current = [];
      stopCoachSpeech();
    };
  }, []);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  // Before any Live Train photo goes to the AI: asked once, the first time Live Train is on
  useEffect(() => {
    if (gymMonitorSettings?.enabled && gymMonitorSettings?.photoConsent === "") setPhotoConsentOpen(true);
  }, [gymMonitorSettings?.enabled, gymMonitorSettings?.photoConsent]);

  const answerPhotoConsent = async (allow) => {
    setPhotoConsentOpen(false);
    const patch = { photoConsent: allow ? "yes" : "no", photoConsentAt: new Date().toISOString() };
    const saved = await saveGymMonitorSettings(patch).catch(() => null);
    setGymMonitorSettings((prev) => saved || { ...(prev || {}), ...patch });
  };

  // Phone on a stand: don't let the screen lock mid-workout while the camera coach is on —
  // a locked screen pauses the camera and body tracking
  useEffect(() => {
    if (!gymMonitorSettings?.enabled) return;
    const tag = "kirox-live-train";
    KeepAwake.activateKeepAwakeAsync(tag).catch(() => {});
    return () => { KeepAwake.deactivateKeepAwake(tag).catch(() => {}); };
  }, [gymMonitorSettings?.enabled]);

  // Start/stop the camera watch loop based on monitoring enabled + source readiness
  useEffect(() => {
    const isIpCam = gymMonitorSettings?.cameraSource === "ip_camera";
    // The camera settings store the address as ipAddress (ipCameraUrl is the old field)
    const sourceReady = isIpCam ? !!getCamConfig(gymMonitorSettings).baseUrl : cameraReady;
    // New camera details: log in again on the next snapshot
    reolinkCaptureTokenRef.current = null;
    if (gymMonitorSettings?.enabled && sourceReady) {
      startWatchLoop();
    } else {
      stopWatchLoop();
    }
    return stopWatchLoop;
  }, [gymMonitorSettings?.enabled, gymMonitorSettings?.cameraSource, gymMonitorSettings?.ipAddress, gymMonitorSettings?.username, gymMonitorSettings?.password, gymMonitorSettings?.channel, cameraReady]);

  // Phone locked or app switched: stop the AI checks (the camera is off anyway), and on return bring
  // the camera and body tracking back instead of leaving a dead or frozen picture
  useEffect(() => {
    if (!gymMonitorSettings?.enabled) return undefined;
    const sub = AppState?.addEventListener?.("change", (nextState) => {
      if (finishingRef.current || sessionOverRef.current) return;
      const isIpCam = gymMonitorSettings?.cameraSource === "ip_camera";
      if (nextState === "background") {
        stopWatchLoop();
        return;
      }
      if (nextState !== "active") return;
      resumedAtRef.current = Date.now();
      if (!isIpCam) {
        cameraRef.current?.resume?.();
        setPoseStatus((prev) => (prev?.stage === "error" || prev?.stage === "camera_lost" ? null : prev));
      }
      const sourceReady = isIpCam ? !!getCamConfig(gymMonitorSettings).baseUrl : cameraReady;
      if (sourceReady && !watchIntervalRef.current) startWatchLoop();
    });
    return () => sub?.remove?.();
  }, [gymMonitorSettings?.enabled, gymMonitorSettings?.cameraSource, gymMonitorSettings?.ipAddress, cameraReady]);

  useEffect(() => {
    if (!expandedId) return;
    const timer = setTimeout(() => {
      scrollToExerciseStart(expandedId);
    }, 80);

    return () => clearTimeout(timer);
  }, [expandedId]);

  useEffect(() => {
    if (!active?.startedAt) return;

    sessionTimerRef.current = setInterval(() => {
      setActive((prev) => {
        if (!prev?.startedAt) return prev;
        const elapsed = Math.floor((Date.now() - new Date(prev.startedAt).getTime()) / 1000);
        return {
          ...prev,
          ui: {
            ...(prev.ui || {}),
            sessionTimer: {
              ...(prev.ui?.sessionTimer || {}),
              elapsed,
              running: true,
            },
          },
        };
      });
    }, 1000);

    return () => clearInterval(sessionTimerRef.current);
  }, [!!active]);

  useEffect(() => {
    if (!active) return;
    const elapsed = active.ui?.sessionTimer?.elapsed || 0;
    if (!finishingRef.current && elapsed > 0 && elapsed % 15 === 0) {
      saveActiveWorkout({
        ...active,
        notes,
        gpsLive: { distanceMeters: distanceM },
      }).catch((e) => console.log("autosaveActiveWorkout failed", e));
    }
  }, [active?.ui?.sessionTimer?.elapsed, notes, distanceM, active]);

  useEffect(() => {
    const sub = AppState?.addEventListener?.("change", (nextState) => {
      if (!finishingRef.current && nextState !== "active" && active) {
        saveActiveWorkout({
          ...active,
          notes,
          gpsLive: { distanceMeters: distanceM },
        }).catch(() => {});
      }
      if (nextState === "active") {
        if (restEndsAtRef.current) {
          setRestRemaining(Math.max(0, Math.round((restEndsAtRef.current - Date.now()) / 1000)));
        }
        if (interExEndsAtRef.current) {
          const rem = Math.max(0, Math.round((interExEndsAtRef.current - Date.now()) / 1000));
          setInterExTimer((p) => p ? { ...p, remaining: rem } : p);
        }
      }
    });

    return () => sub?.remove?.();
  }, [active, notes, distanceM]);

  useEffect(() => {
    if (!restModalVisible) {
      clearInterval(restTimerRef.current);
      return;
    }

    restTimerRef.current = setInterval(() => {
      if (!restEndsAtRef.current) return;
      const remaining = Math.max(0, Math.round((restEndsAtRef.current - Date.now()) / 1000));
      setRestRemaining(remaining);
      if (remaining <= 0) {
        // Capture real rest length when timer expires (user may leave modal open)
        if (restStartedAtRef.current) {
          lastActualRestSecondsRef.current = Math.max(
            1,
            Math.round((Date.now() - restStartedAtRef.current) / 1000)
          );
        }
        clearInterval(restTimerRef.current);
      }
    }, 250);

    return () => clearInterval(restTimerRef.current);
  }, [restModalVisible, restToken]);

  // Rest finished: announce once per rest, then close the sheet.
  // (gymMonitorState changes constantly — read it via ref so it doesn't re-trigger the voice.)
  const gymMonitorStateRef = useRef(null);
  gymMonitorStateRef.current = gymMonitorState;
  const techniqueReviewsRef = useRef({});
  techniqueReviewsRef.current = techniqueReviews;
  const lastSpokenWarnKeyRef = useRef("");
  // "Ten seconds" before the rest ends, so you're at the bar when it says go
  useEffect(() => {
    // <= 10, not === 10: a tick can skip a second when the phone is busy
    if (!(restRemaining > 0 && restRemaining <= 10) || !activeRestExerciseId || !(restTotal >= 40)) return;
    if (restReadyPlanRef.current?.silent) return;
    // Keyed to the rest's start, so a +15 s after "Go" doesn't say it again
    const warnKey = `${activeRestExerciseId}_${restStartedAtRef.current || restToken}`;
    if (!soundEnabled || lastSpokenWarnKeyRef.current === warnKey) return;
    lastSpokenWarnKeyRef.current = warnKey;
    speakRestWarning("Ten seconds.").catch(() => {});
  }, [restRemaining, activeRestExerciseId, soundEnabled, restToken, restTotal]);
  useEffect(() => {
    if (restRemaining <= 0 && activeRestExerciseId) {
      const readyKey = `${activeRestExerciseId}_${restToken}`;
      if (soundEnabled && lastSpokenReadyKeyRef.current !== readyKey) {
        lastSpokenReadyKeyRef.current = readyKey;
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        // The coach's own focus cue from watching that set ("Knees out"), not a stock cue for the lift
        const plan = restReadyPlanRef.current?.exerciseId === activeRestExerciseId ? restReadyPlanRef.current : null;
        restReadyPlanRef.current = null;
        // The cue was given in the debrief and is said again early in the set, so "Ready" is just ready.
        // After the last exercise there is nothing to get ready for.
        if (!plan?.silent && !sessionOverRef.current) {
          if (plan?.sideOnFor) sideOnHintRef.current.add(plan.sideOnFor);
          speakRestReady("", { text: plan?.text || "" }).catch(() => {});
        }
      }
      const t = setTimeout(() => {
        setActiveRestExerciseId("");
        setRestModalVisible(false);
      }, 2500);
      return () => clearTimeout(t);
    }
  }, [restRemaining, activeRestExerciseId, soundEnabled, restToken]);

  useEffect(() => {
    if (!interExTimer || !interExEndsAtRef.current) {
      clearInterval(interExTimerRef.current);
      return;
    }
    interExTimerRef.current = setInterval(() => {
      if (!interExEndsAtRef.current) { clearInterval(interExTimerRef.current); return; }
      const remaining = Math.max(0, Math.round((interExEndsAtRef.current - Date.now()) / 1000));
      setInterExTimer((prev) => {
        if (!prev) return null;
        if (remaining <= 0) clearInterval(interExTimerRef.current);
        return { ...prev, remaining };
      });
    }, 250);
    return () => clearInterval(interExTimerRef.current);
  }, [interExTimer?.exerciseId, interExTimer?.token]);

  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted") return;

        locationWatcher.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 5,
            timeInterval: 4000,
          },
          (loc) => {
            const coords = loc?.coords;
            if (!coords) return;

            if (lastCoordsRef.current) {
              const delta = haversineMeters(lastCoordsRef.current, coords);
              if (delta > 0 && delta < 1000) {
                setDistanceM((prev) => prev + delta);
              }
            }

            lastCoordsRef.current = coords;
          }
        );
      } catch (e) {
        console.log("GPS start failed", e);
      }
    })();

    return () => {
      locationWatcher.current?.remove?.();
    };
  }, []);

  const exerciseNamesKey = useMemo(
    () =>
      (active?.session?.exercises || [])
        .map((ex) => cleanText(ex?.name).toLowerCase())
        .filter(Boolean)
        .join("|"),
    [active?.session?.exercises]
  );

  useEffect(() => {
    let mounted = true;

    (async () => {
      const names = [...new Set(exerciseNamesKey.split("|").filter(Boolean))];
      if (!names.length) {
        if (mounted) setSnapshots({});
        return;
      }

      const results = await Promise.all(
        names.map(async (name) => {
          try {
            const snapshot = await getExerciseSnapshot(name);
            return [name, snapshot];
          } catch {
            return [name, null];
          }
        })
      );

      if (!mounted) return;
      setSnapshots(Object.fromEntries(results));
    })();

    return () => {
      mounted = false;
    };
  }, [exerciseNamesKey]);

  const getCoachForExercise = (exerciseId) => {
    return coachAdvice?.[exerciseId] || null;
  };

  const getRecommendedRestSeconds = (setLike, coachResult) => {
    const baseRest = Math.max(30, Number(setLike?.rest) || 75);
    const coachExtra = coachResult?.action?.type === "rest"
      ? Math.max(0, Number(coachResult?.action?.secondsToAdd) || 0)
      : 0;
    const fatigueBump = coachExtra ? 0 : (coachResult?.fatigue?.score || 0) >= 60 ? 15 : 0;
    return Math.min(240, baseRest + coachExtra + fatigueBump);
  };

  /**
   * Write live-engine reps + best-known weight onto a set.
   * Weight cascade: camera (caller) → plan → last set → memory → existing field.
   */
  const applyEngineRepsToSet = async (exercise, setIndex, {
    source = "live_engine",
    cameraWeight = null,
    cameraConfidence = "none",
  } = {}) => {
    if (!exercise?.id || setIndex < 0) return { applied: false, reps: 0, weight: null };

    const engineReps = getRepCount(repCounterRef.current);
    const counterName = cleanText(repCounterRef.current?.exerciseName).toLowerCase();
    const exName = cleanText(exercise?.name).toLowerCase();
    const counterMatches = !counterName || !exName || counterName === exName;

    const curr = activeRef.current;
    if (!curr) return { applied: false, reps: 0, weight: null };
    const baseSets = getDisplaySets(curr, exercise);
    const currentSet = baseSets[setIndex];
    if (!currentSet) return { applied: false, reps: 0, weight: null };

    // Resolve weight even if engine has 0 reps (manual mark-done with plan weight)
    let memoryWeight = null;
    try {
      const mem = await loadAITrainerMemory();
      memoryWeight = findMemoryWeight(mem, exercise.name);
    } catch {
      memoryWeight = null;
    }
    const lastSessionWeight = findLastSessionWeight(curr, exercise, setIndex);
    const plannedWeight = parseFloat(String(currentSet.weight || "").replace(/[^0-9.]/g, "")) || 0;
    // Camera weight read at set start — only used automatically when it was a clear read
    let camWeight = cameraWeight;
    let camConfidence = cameraConfidence;
    const camLoad = cameraLoadRef.current;
    if (camWeight == null && camLoad?.autoAccept && camLoad.exerciseId === exercise.id && camLoad.setIndex === setIndex) {
      camWeight = camLoad.weightKg;
      camConfidence = camLoad.confidence;
    }
    const load = resolveLoggedWeight({
      plannedWeight,
      cameraWeight: camWeight,
      cameraConfidence: camConfidence,
      lastSessionWeight,
      memoryWeight,
      existingWeight: currentSet.completedWeight || currentSet.weight,
      existingSource: currentSet.weightSource || "",
    });

    const applyReps = counterMatches && engineReps > 0;
    const applyWeight = load.weight != null && Number(load.weight) > 0
      && cleanText(currentSet.weightSource) !== "user";

    if (!applyReps && !applyWeight) {
      return { applied: false, reps: 0, weight: null, load: null };
    }

    const nextSets = baseSets.map((s, i) => {
      if (i !== setIndex) return s;
      const next = { ...s };
      if (applyReps) {
        next.plannedReps = s.plannedReps || s.reps || "";
        next.completedReps = engineReps;
        next.liveEngineReps = engineReps;
        next.reps = String(engineReps);
        next.repsSource = source;
        const live = liveSetResultRef.current;
        if (live?.rpe && live.exerciseId === exercise.id && Date.now() - live.at < 120000 && !(Number(s.rpe) > 0)) {
          next.rpe = live.rpe;
          next.rpeSource = "camera";
        }
      }
      if (applyWeight) {
        next.plannedWeight = s.plannedWeight || s.weight || "";
        next.completedWeight = load.weight;
        next.weight = String(load.weight);
        next.weightSource = load.source;
        next.weightConfidence = load.confidence;
        next.weightLabel = load.label;
      }
      return next;
    });

    await patchActive((prev) => ({
      ...prev,
      sessionEdits: {
        ...(prev.sessionEdits || {}),
        [exercise.id]: {
          ...(prev.sessionEdits?.[exercise.id] || {}),
          sets: nextSets,
        },
      },
    }));

    if (applyReps) setLiveMonitorReps(engineReps);
    return {
      applied: true,
      reps: applyReps ? engineReps : 0,
      weight: applyWeight ? load.weight : null,
      load: applyWeight ? load : null,
      sets: nextSets,
    };
  };

  const markSetDone = async (exercise, setIndex, options = {}) => {
    const { fromVision = false } = options;
    // One toggle per set at a time: a double tap, or a tap while the camera is logging the same set,
    // would otherwise tick it and untick it again
    const busyKey = `${exercise?.id}:${setIndex}`;
    if (markSetBusyRef.current.has(busyKey)) return;
    const wasDone = !!(activeRef.current || active)?.done?.[exercise?.id]?.[setIndex];
    // The camera only ever ticks sets on
    if (fromVision && wasDone) return;
    markSetBusyRef.current.add(busyKey);
    try {
    let sets = getDisplaySets(activeRef.current || active, exercise);
    let setLike = sets[setIndex];
    let toggledOn = false;
    let nextDoneMap = {};

    // Auto-log live engine count before marking complete (not when unticking — that would write the
    // current set's live count onto an earlier set)
    if (!wasDone) handOffSetFrames(exercise);
    if (!wasDone && !fromVision) {
      // Ticked by hand mid-set: the live coach's read of this set is the one to use, and the camera
      // should treat the lifter as resting so it doesn't end the same set again
      const liveCoach = liveSetCoachRef.current;
      if (liveCoach && currentExerciseRef.current?.id === exercise.id) {
        // Ticked as a working set, whatever the Warm-up button said when the set started
        liveCoach.warmup = false;
        warmupSetRef.current = null;
        const liveResult = summariseLiveSet(liveCoach);
        const tickJoint = repCounterRef.current?.pose?.joint;
        if (liveResult?.rangeEntry && tickJoint) recordRangeSet(exercise.name, tickJoint, liveResult.rangeEntry).catch(() => {});
        liveSetCoachRef.current = null;
        liveSetResultRef.current = liveResult?.summary ? { ...liveResult, exerciseId: exercise.id, at: Date.now() } : null;
      }
      if (monitorPhaseRef.current === "exercising") {
        monitorPhaseRef.current = "resting";
        setMonitorPhase("resting");
      }
    }
    const engineApply = wasDone
      ? { applied: false, reps: 0 }
      : await applyEngineRepsToSet(exercise, setIndex, {
        source: fromVision ? "live_engine_vision" : "live_engine",
      });
    if (engineApply.applied && engineApply.sets) {
      sets = engineApply.sets;
      setLike = sets[setIndex] || setLike;
    }
    if (engineApply.reps > 0) {
      // Reps are now on this set — start the next set's count from zero
      const poseWasLive = isPoseLive(repCounterRef.current);
      resetRepCounter(repCounterRef.current, exercise.name || "");
      configureForExercise(repCounterRef.current, exercise.name || "");
      if (poseWasLive) {
        monitorPhaseRef.current = "resting";
        setMonitorPhase("resting");
      }
    }
    // An accepted camera read has now been applied; an unconfirmed one stays up so it can still be confirmed
    if (cameraLoadRef.current?.autoAccept && cameraLoadRef.current?.exerciseId === exercise.id && cameraLoadRef.current?.setIndex === setIndex) {
      cameraLoadRef.current = null;
      setCameraLoad(null);
    }

    await patchActive((prev) => {
      const currentDone = { ...(prev.done?.[exercise.id] || {}) };
      const alreadyDone = !!currentDone[setIndex];
      toggledOn = !alreadyDone;

      if (alreadyDone) {
        delete currentDone[setIndex];
      } else {
        currentDone[setIndex] = true;
      }

      nextDoneMap = currentDone;

      return {
        ...prev,
        done: {
          ...(prev.done || {}),
          [exercise.id]: currentDone,
        },
        // A working set is done, so warm-ups for this exercise are over
        ...(!alreadyDone && prev.warmupMode?.[exercise.id]
          ? { warmupMode: { ...prev.warmupMode, [exercise.id]: false } }
          : {}),
      };
    });
    // The toggle itself is done; the coaching below can take a while and shouldn't block an untick
    markSetBusyRef.current.delete(busyKey);

    if (toggledOn) {
      const snapshot = snapshots[cleanText(exercise?.name).toLowerCase()] || null;
      let coachResult = null;

      try {
        const orderedExercises = activeRef.current?.session?.exercises || active?.session?.exercises || [];
        const currentIndex = orderedExercises.findIndex((ex) => ex.id === exercise.id);
        const nextExercise = currentIndex >= 0 ? orderedExercises[currentIndex + 1] : null;

        coachResult = evaluateSet({
          goal: planGoal,
          exercise,
          sets,
          doneMap: nextDoneMap,
          setIndex,
          snapshot,
          nextExercise,
          actualRestSeconds: lastActualRestSecondsRef.current,
        });

        setCoachAdvice((prev) => ({
          ...prev,
          [exercise.id]: {
            ...coachResult,
            recommendedRestSeconds: getRecommendedRestSeconds(setLike, coachResult),
          },
        }));
      } catch (e) {
        console.log("evaluateSet failed", e);
      }

      // Adapt the rest of this exercise to how that set went — no tap needed when training hands-free
      let nextSetLine = "";
      const setsDoneNow = Object.keys(nextDoneMap).filter((k) => nextDoneMap[k]).length;
      const isLastSet = setsDoneNow >= sets.length;
      // The next exercise still to do (skipped or reordered ones count), not just the next in the list
      const followingExercise = isLastSet ? findNextOpenExercise(activeRef.current || active, exercise.id) : null;
      const sessionDone = isLastSet && !followingExercise;
      let prLine = "";
      const freshLive = (() => {
        const lv = liveSetResultRef.current;
        return lv && lv.exerciseId === exercise.id && Date.now() - lv.at < 120000 ? lv : null;
      })();
      try {
        const loggedSet = sets[setIndex] || {};
        const camRpe = freshLive?.rpe || null;
        const loggedWeight = loggedSet.completedWeight || loggedSet.weight;
        const loadPlan = planNextSetLoad({
          loggedWeight,
          loggedReps: loggedSet.completedReps || loggedSet.reps,
          targetReps: loggedSet.plannedReps || exercise.sets?.[setIndex]?.reps || "",
          // What the lifter typed beats the camera's guess
          rpe: (Number(loggedSet.rpe) > 0 ? Number(loggedSet.rpe) : null) || camRpe,
          coachAction: coachResult?.action || null,
          exerciseName: exercise.name || "",
        });
        // Short reps mean the weight isn't owned yet: no increase after a set with partials, or reps
        // shallower than the lifter's usual range
        if (freshLive?.partials > 0 || freshLive?.shallow > 0) {
          if (loadPlan.deltaKg > 0) loadPlan.deltaKg = 0;
          loadPlan.suggestKg = 0;
        }
        // A form safety flag on this lift holds the weight for the rest of the session
        if (safetyHoldRef.current.has(exercise.id)) {
          if (loadPlan.deltaKg > 0) loadPlan.deltaKg = 0;
          loadPlan.suggestKg = 0;
        }
        // At most one automatic increase per exercise per session: a camera effort read can call a hard
        // set easy, and raising after every set lets the weight creep up set after set
        if (loadPlan.deltaKg > 0) {
          if (loadRaisedRef.current.has(exercise.id)) loadPlan.deltaKg = 0;
          else loadRaisedRef.current.add(exercise.id);
        }
        const adapted = adaptRemainingSets(sets, nextDoneMap, setIndex, { loggedWeight, deltaKg: loadPlan.deltaKg });
        if (adapted.changed) {
          sets = adapted.sets;
          await patchActive((prev) => ({
            ...prev,
            sessionEdits: {
              ...(prev.sessionEdits || {}),
              [exercise.id]: { ...(prev.sessionEdits?.[exercise.id] || {}), sets: adapted.sets },
            },
          }));
        }
        if (adapted.nextWeight != null && loadPlan.deltaKg !== 0) {
          nextSetLine = `Next set ${adapted.nextWeight} kilos, ${loadPlan.reason}.`;
        }
        // Bar speed says it was easy, but that's an estimate: offer the increase, don't make it.
        // Once per exercise, and not after the last set (there's no next set to put it on).
        setLoadOffer(null);
        if (loadPlan.suggestKg > 0 && !isLastSet && !loadRaisedRef.current.has(exercise.id) && !loadOfferedRef.current.has(exercise.id)) {
          loadOfferedRef.current.add(exercise.id);
          setLoadOffer({ exerciseId: exercise.id, setIndex, deltaKg: loadPlan.suggestKg, loggedWeight });
          nextSetLine = `Want more? Tap Add for ${loadPlan.suggestKg} kilos, or I'll keep it at ${numberOf(loggedWeight)}.`;
        }
        // A best at this weight, or a heavier weight than ever, is worth saying
        const pb = snapshot?.personalBest || {};
        const lw = firstNumber(loggedWeight);
        const lr = Math.round(firstNumber(loggedSet.completedReps || loggedSet.reps));
        const pbW = firstNumber(pb.bestWeight);
        const pbR = firstNumber(pb.bestRepsAtBestWeight);
        // Said once per new best: the same weight and reps again on the next set isn't news
        const said = prSaidRef.current[exercise.id];
        const beatsSaid = !said || lw > said.w || (lw === said.w && lr > said.r);
        if (lw > 0 && lr > 0 && pbW > 0 && beatsSaid) {
          if (lw > pbW) prLine = `That's the heaviest you've done this. ${lw} kilos.`;
          else if (lw === pbW && pbR > 0 && lr > pbR) prLine = `That's a PR. ${lr} at ${lw}, ${lr - pbR === 1 ? "one more than ever" : "your best yet"}.`;
          if (prLine) prSaidRef.current[exercise.id] = { w: lw, r: lr };
        }
      } catch (e) {
        console.log("adaptRemainingSets failed", e);
      }

      // Fire async AI set coaching (exercise-rule + fault escalation aware)
      const aiKey = `${exercise.id}_${setIndex}`;
      setActiveRestSetIndex(setIndex);
      setAiSetLoading((prev) => ({ ...prev, [aiKey]: true }));
      const orderedExs = activeRef.current?.session?.exercises || active?.session?.exercises || [];
      const currExIdx = orderedExs.findIndex((ex) => ex.id === exercise.id);
      const nextExForAI = currExIdx >= 0 ? orderedExs[currExIdx + 1] : null;
      const coachingPayload = buildSetCoachingPayload(exercise, {
        sets,
        nextDoneMap,
        setIndex,
        snapshot,
        nextExForAI,
      });
      const { _policy: setPolicy, ...setCoachingArgs } = coachingPayload;
      getSetCoaching(setCoachingArgs)
        .then((result) => {
          if (!result) return;
          // Prefer AI form cue; fall back to exercise policy / escalation
          const formCue = result.formCue
            || setPolicy?.nextSetRecommendation
            || setPolicy?.liveCue
            || "";
          const enriched = {
            ...result,
            formCue,
            tempoLabel: setPolicy?.tempoLabel || "",
            lastIssue: setPolicy?.lastIssue || "",
            escalated: !!setPolicy?.isEscalated,
          };
          // This coaching is worked out from the numbers, not from the camera,
          // so it is shown as a cue but never recorded as a form fault.
          setAiSetCoach((prev) => ({ ...prev, [aiKey]: enriched }));
        })
        .catch(() => {})
        .finally(() => setAiSetLoading((prev) => ({ ...prev, [aiKey]: false })));

      const rest = getRecommendedRestSeconds(setLike, coachResult);
      const startedAt = Date.now();
      const endsAt = startedAt + rest * 1000;
      restStartedAtRef.current = startedAt;
      restEndsAtRef.current = endsAt;
      setRestRemaining(rest);
      setRestTotal(rest);
      setActiveRestExerciseId(exercise.id);
      setRestChatHistory([]);
      setRestAskText("");
      setRestModalVisible(true);
      setRestToken((n) => n + 1);
      // Persist rest so leave/resume keeps the countdown
      patchActive((prev) => ({
        ...prev,
        ui: {
          ...(prev.ui || {}),
          timers: {
            ...(prev.ui?.timers || {}),
            rest: {
              exerciseId: exercise.id,
              setIndex,
              startedAt,
              endsAt,
              totalSeconds: rest,
            },
          },
        },
      })).catch(() => {});

      // Gym Monitor: save rest state and speak if enabled
      const _gmPolicyCue = setPolicy?.liveCue || setPolicy?.nextSetRecommendation || "";
      const _gmCue = getLatestCueForExercise(exercise.id, techniqueReviews, gymMonitorState, _gmPolicyCue);
      const weightBit = engineApply.weight
        ? `${engineApply.weight}kg`
        : "";
      const repsBit = engineApply.reps
        ? `${engineApply.reps} rep${engineApply.reps === 1 ? "" : "s"}`
        : "";
      const liveLine = [weightBit, repsBit].filter(Boolean).join(" × ")
        || (engineApply.applied ? "set logged" : "");
      const _gmSetText = getLastCompletedSetText(exercise, sets, nextDoneMap)
        || (liveLine ? `${exercise.name || "Set"} · ${liveLine}` : "");
      const _gmRestState = {
        status: "resting",
        currentExerciseId: exercise.id,
        currentExerciseName: exercise.name || "",
        lastSetText: _gmSetText,
        lastCue: _gmCue,
        liveReps: engineApply.reps || getRepCount(repCounterRef.current),
        liveWeight: engineApply.weight || null,
        restStartedAt: new Date().toISOString(),
        restSeconds: rest,
      };
      saveGymMonitorState(_gmRestState).then((saved) => {
        if (saved) setGymMonitorState((prev) => ({ ...(prev || {}), ..._gmRestState }));
      }).catch(() => {});
      const _restKey = `${exercise.id}_${setIndex}`;
      if (lastSpokenRestKeyRef.current !== _restKey && gymMonitorSettings?.enabled) {
        lastSpokenRestKeyRef.current = _restKey;
        const holdSecs = isTimedHold(exercise.name) && engineApply.reps
          ? `${engineApply.reps} second${engineApply.reps === 1 ? "" : "s"}`
          : "";
        const lead = freshLive?.summary
          ? freshLive.summary
          : ((holdSecs || repsBit) ? `${holdSecs || repsBit}${weightBit ? ` at ${engineApply.weight} kilos` : ""} logged.` : "");
        let after = [prLine, nextSetLine].filter(Boolean).join(" ");
        if (isLastSet) {
          // A coach closes the exercise and says what's next, with the weight and where to film it
          const exName = String(exercise.name || "That").trim();
          if (followingExercise) {
            const nxSets = getDisplaySets(activeRef.current || active, followingExercise);
            const first = nxSets[0] || {};
            const nw = firstNumber(first.weight);
            const nr = String(first.reps || "").trim();
            const nxHold = isTimedHold(followingExercise.name);
            const nxSnap = snapshots[cleanText(followingExercise?.name).toLowerCase()] || null;
            const sideOn = needsSideOnCamera(followingExercise.name) && gymMonitorSettings?.cameraSource !== "ip_camera"
              && !sideOnHintRef.current.has(followingExercise.id);
            after = [
              prLine,
              `That's ${exName} done.`,
              `Next up, ${followingExercise.name}${nxSets.length && nr ? `, ${nxSets.length} sets of ${nr}${nxHold ? " seconds" : ""}` : ""}${nw > 0 ? ` at ${nw} kilos` : ""}.`,
              lastTimeLine(nxSnap, followingExercise.name),
            ].filter(Boolean).join(" ");
            // The side-on tip comes with "Ready", when the lifter is setting up for it
            restReadyPlanRef.current = {
              exerciseId: exercise.id,
              text: `${followingExercise.name}${nw > 0 ? `. ${nw} kilos` : ""}${nr ? `, ${nr} ${nxHold ? "seconds" : "reps"}` : ""}. ${sideOn ? "Turn the phone side-on for this one, then go" : "Go when you're ready"}`,
              sideOnFor: sideOn ? followingExercise.id : "",
            };
          } else {
            after = [prLine, `That's ${exName} done, and that's the last exercise. Well worked.`].filter(Boolean).join(" ");
            // Nothing left to rest for: no countdown talk, no "Ready"
            restReadyPlanRef.current = { exerciseId: exercise.id, text: "", silent: true };
          }
        } else {
          restReadyPlanRef.current = setsDoneNow === sets.length - 1
            ? { exerciseId: exercise.id, text: "Ready. Last set" }
            : null;
        }
        // The next set's cue comes from the form debrief a moment later, not here
        speakRestStarted(rest, "", lead, after, { noRest: sessionDone }).catch(() => {});
      }

      // Gym Monitor: auto-capture form snapshot when set is logged (captureAndAnalyze checks the
      // right camera itself — cameraReady is the phone camera only, so Reolink sets were skipped)
      if (gymMonitorSettings?.enabled) {
        // No photo to wait for any more (the frames were taken during the set): start straight away
        coachTimeoutsRef.current.push(setTimeout(() => {
          if (finishingRef.current) return;
          captureAndAnalyze(exercise, sets, nextDoneMap, {
            completedReps: engineApply.applied ? engineApply.reps : undefined,
            setIndex,
            isLastSet,
            loadDecision: nextSetLine,
          });
        }, 0));
      }

      // Reset engine for the next set of this lift
      if (engineApply.applied) {
        resetRepCounter(repCounterRef.current, exercise.name || "");
        configureForExercise(repCounterRef.current, exercise.name || "");
        setLiveMonitorReps(0);
        setLiveMonitorPhaseLabel("Ready");
      }

      // If weight is still unknown after cascade, nudge once via rest speech
      if (!engineApply.weight && gymMonitorSettings?.enabled && !isBodyweightOrHold(exercise.name) && !weightAskedRef.current.has(exercise.id)) {
        const setAfter = (engineApply.sets || sets)?.[setIndex];
        const hasW = parseFloat(String(setAfter?.completedWeight || setAfter?.weight || "").replace(/[^0-9.]/g, "")) > 0;
        if (!hasW) {
          // Once per exercise: asking after every set gets old fast
          weightAskedRef.current.add(exercise.id);
          coachTimeoutsRef.current.push(setTimeout(() => {
            if (finishingRef.current || sessionOverRef.current) return;
            // Queued: waits for the rest read-out to finish instead of cutting it off
            speakListenNow({
              cue: "What weight was that? Type it on the set and I'll track it",
              queue: true,
            }).catch(() => {});
          }, 2500));
        }
      }

      const doneSetsCount = Object.keys(nextDoneMap).filter((k) => nextDoneMap[k]).length;
      if (doneSetsCount >= sets.length && followingExercise?.id) {
        const interExerciseRest = (coachResult?.fatigue?.score || 0) >= 70 ? 150 : 120;
        startInterExerciseRest(exercise.id, interExerciseRest);
        setExpandedId(followingExercise.id);
      }
    } else {
      setActiveRestExerciseId("");
      setCoachAdvice((prev) => ({
        ...prev,
        [exercise.id]: null,
      }));
    }
    } finally {
      markSetBusyRef.current.delete(busyKey);
    }
  };

  const markSetsDone = async (exerciseArg, setIndicesArg) => {
    const exercise = exerciseArg;
    // Sets already ticked (by the camera while these were selected) aren't logged twice
    const doneBefore = (activeRef.current || active)?.done?.[exercise?.id] || {};
    const setIndices = (setIndicesArg || []).filter((idx) => !doneBefore[idx]);
    if (!setIndices.length) {
      setSelectedSets(prev => { const next = { ...prev }; delete next[exercise.id]; return next; });
      return;
    }
    // A plan made for an earlier rest ("Ready. Last set") doesn't belong to this one
    restReadyPlanRef.current = null;
    liveSetCoachRef.current = null;
    liveSetResultRef.current = null;
    if (monitorPhaseRef.current === "exercising") {
      monitorPhaseRef.current = "resting";
      setMonitorPhase("resting");
    }

    // Apply live engine count to the last selected set (most recent effort)
    const setIndex = setIndices[setIndices.length - 1];
    const engineApply = await applyEngineRepsToSet(exercise, setIndex, { source: "live_engine" });
    let sets = getDisplaySets(activeRef.current || active, exercise);
    if (engineApply.applied && engineApply.sets) sets = engineApply.sets;

    let nextDoneMap = {};

    await patchActive((prev) => {
      const currentDone = { ...(prev.done?.[exercise.id] || {}) };
      setIndices.forEach(idx => { currentDone[idx] = true; });
      nextDoneMap = currentDone;
      return {
        ...prev,
        done: { ...(prev.done || {}), [exercise.id]: currentDone },
      };
    });

    setSelectedSets(prev => { const next = { ...prev }; delete next[exercise.id]; return next; });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    // Use the last selected set as the representative for coaching
    const setLike = sets[setIndex] || sets[sets.length - 1] || {};
    const snapshot = snapshots[cleanText(exercise?.name).toLowerCase()] || null;
    let coachResult = null;

    try {
      const orderedExercises = activeRef.current?.session?.exercises || active?.session?.exercises || [];
      const currentIndex = orderedExercises.findIndex((ex) => ex.id === exercise.id);
      const nextExercise = currentIndex >= 0 ? orderedExercises[currentIndex + 1] : null;
      coachResult = evaluateSet({
        goal: planGoal,
        exercise,
        sets,
        doneMap: nextDoneMap,
        setIndex,
        snapshot,
        nextExercise,
      });
      setCoachAdvice((prev) => ({
        ...prev,
        [exercise.id]: {
          ...coachResult,
          recommendedRestSeconds: getRecommendedRestSeconds(setLike, coachResult),
        },
      }));
    } catch (e) {
      console.log("evaluateSet failed in markSetsDone", e);
    }

    // Fire async AI set coaching (exercise-rule + fault escalation aware)
    const aiKey = `${exercise.id}_${setIndex}`;
    setActiveRestSetIndex(setIndex);
    setAiSetLoading((prev) => ({ ...prev, [aiKey]: true }));
    const orderedExs = activeRef.current?.session?.exercises || active?.session?.exercises || [];
    const currExIdx = orderedExs.findIndex((ex) => ex.id === exercise.id);
    const nextExForAI = currExIdx >= 0 ? orderedExs[currExIdx + 1] : null;
    const coachingPayload = buildSetCoachingPayload(exercise, {
      sets,
      nextDoneMap,
      setIndex,
      snapshot,
      nextExForAI,
    });
    const { _policy: setPolicy, ...setCoachingArgs } = coachingPayload;
    getSetCoaching(setCoachingArgs)
      .then((result) => {
        if (!result) return;
        const formCue = result.formCue
          || setPolicy?.nextSetRecommendation
          || setPolicy?.liveCue
          || "";
        const enriched = {
          ...result,
          formCue,
          tempoLabel: setPolicy?.tempoLabel || "",
          lastIssue: setPolicy?.lastIssue || "",
          escalated: !!setPolicy?.isEscalated,
        };
        // Numbers-only coaching: shown as a cue, never recorded as a form fault
        setAiSetCoach((prev) => ({ ...prev, [aiKey]: enriched }));
      })
      .catch(() => {})
      .finally(() => setAiSetLoading((prev) => ({ ...prev, [aiKey]: false })));

    // Start rest timer and open modal
    const rest = getRecommendedRestSeconds(setLike, coachResult);
    restStartedAtRef.current = Date.now();
    restEndsAtRef.current = Date.now() + rest * 1000;
    setRestRemaining(rest);
    setRestTotal(rest);
    setActiveRestExerciseId(exercise.id);
    setRestChatHistory([]);
    setRestAskText("");
    setRestModalVisible(true);
    setRestToken((n) => n + 1);

    // Gym Monitor: save rest state and speak if enabled
    const _gmsPolicyCue = setPolicy?.liveCue || setPolicy?.nextSetRecommendation || "";
    const _gmsCue = getLatestCueForExercise(exercise.id, techniqueReviews, gymMonitorState, _gmsPolicyCue);
    const gmsLive = [
      engineApply.weight ? `${engineApply.weight}kg` : null,
      engineApply.reps ? `${engineApply.reps} reps` : null,
    ].filter(Boolean).join(" × ");
    const _gmsSetText = getLastCompletedSetText(exercise, sets, nextDoneMap)
      || (gmsLive ? `${exercise.name || "Set"} · ${gmsLive}` : "");
    const _gmsRestState = {
      status: "resting",
      currentExerciseId: exercise.id,
      currentExerciseName: exercise.name || "",
      liveReps: engineApply.reps || getRepCount(repCounterRef.current),
      liveWeight: engineApply.weight || null,
      lastSetText: _gmsSetText,
      lastCue: _gmsCue,
      restStartedAt: new Date().toISOString(),
      restSeconds: rest,
    };
    saveGymMonitorState(_gmsRestState).then((saved) => {
      if (saved) setGymMonitorState((prev) => ({ ...(prev || {}), ..._gmsRestState }));
    }).catch(() => {});
    const _gmsRestKey = `${exercise.id}_${setIndex}`;
    if (lastSpokenRestKeyRef.current !== _gmsRestKey && gymMonitorSettings?.enabled) {
      lastSpokenRestKeyRef.current = _gmsRestKey;
      speakRestStarted(rest, _gmsCue).catch(() => {});
    }

    // If all sets done, start inter-exercise rest and scroll to next exercise
    const doneSetsCount = Object.keys(nextDoneMap).filter((k) => nextDoneMap[k]).length;
    if (doneSetsCount >= sets.length) {
      const nextEx = findNextOpenExercise(activeRef.current || active, exercise.id);
      if (nextEx?.id) {
        const interExerciseRest = (coachResult?.fatigue?.score || 0) >= 70 ? 150 : 120;
        startInterExerciseRest(exercise.id, interExerciseRest);
        setExpandedId(nextEx.id);
      }
    }
  };

  const applyAiSuggestion = async (weight, reps) => {
    const exercise = exercises.find((ex) => ex.id === activeRestExerciseId);
    if (!exercise) return;
    const sets = getDisplaySets(active, exercise);
    const nextIdx = activeRestSetIndex + 1;
    if (nextIdx >= sets.length) return;
    if (active?.done?.[exercise.id]?.[nextIdx]) return;
    if (weight != null) await updateSetField(exercise, nextIdx, "weight", String(weight));
    if (reps != null) await updateSetField(exercise, nextIdx, "reps", String(reps));
    dismissRestModal();
  };

  const updateSetField = async (exercise, setIndex, field, value) => {
    const baseSets = getDisplaySets(activeRef.current || active, exercise);
    const nextSets = baseSets.map((s, i) => {
      if (i !== setIndex) return s;
      const next = {
        ...s,
        [field]: field === "rest" ? value.replace(/[^0-9]/g, "") : field === "tut" ? value.replace(/[^0-9\-]/g, "") : value,
        // A typed weight is the athlete's call: auto-adjust and camera reads leave it alone
        ...(field === "weight" && String(value).trim()
          ? { weightSource: "user", weightConfidence: "confirmed", weightLabel: `${String(value).trim()}kg` }
          : {}),
      };
      // History, PRs and progression read completedReps/completedWeight first, so a hand fix to a
      // logged set (e.g. a camera count) has to land there too
      const typed = parseFloat(String(value).replace(/[^0-9.]/g, ""));
      if (field === "reps" && s.completedReps != null) {
        next.completedReps = Number.isFinite(typed) ? Math.round(typed) : null;
        next.liveEngineReps = null;
        next.repsSource = "user";
      }
      if (field === "weight" && s.completedWeight != null) {
        next.completedWeight = Number.isFinite(typed) ? typed : null;
      }
      return next;
    });

    await patchActive((prev) => ({
      ...prev,
      sessionEdits: {
        ...(prev.sessionEdits || {}),
        [exercise.id]: {
          ...(prev.sessionEdits?.[exercise.id] || {}),
          sets: nextSets,
        },
      },
    }));
  };

  const addSet = async (exercise) => {
    const baseSets = getDisplaySets(active, exercise);
    const copy = planOnly(baseSets[baseSets.length - 1] || makeSet());
    const nextSets = [...baseSets, copy];

    await patchActive((prev) => ({
      ...prev,
      sessionEdits: {
        ...(prev.sessionEdits || {}),
        [exercise.id]: {
          ...(prev.sessionEdits?.[exercise.id] || {}),
          sets: nextSets,
        },
      },
    }));
  };

  const addCoachSet = async (exercise, weight, reps, type = "") => {
    const baseSets = getDisplaySets(active, exercise);
    const copy = planOnly(baseSets[baseSets.length - 1] || makeSet());
    const newSet = { ...copy, weight: String(weight || ""), reps: String(reps || copy.reps) };
    if (type) newSet.type = type;
    const nextSets = [...baseSets, newSet];
    await patchActive((prev) => ({
      ...prev,
      sessionEdits: {
        ...(prev.sessionEdits || {}),
        [exercise.id]: {
          ...(prev.sessionEdits?.[exercise.id] || {}),
          sets: nextSets,
        },
      },
    }));
    dismissRestModal();
  };

  const removeSet = async (exercise, setIndex) => {
    const baseSets = getDisplaySets(active, exercise);
    if (baseSets.length <= 1) return;

    const nextSets = baseSets.filter((_, i) => i !== setIndex);

    await patchActive((prev) => {
      const nextDone = reindexDoneMap(prev.done?.[exercise.id] || {}, setIndex);

      return {
        ...prev,
        sessionEdits: {
          ...(prev.sessionEdits || {}),
          [exercise.id]: {
            ...(prev.sessionEdits?.[exercise.id] || {}),
            sets: nextSets,
          },
        },
        done: {
          ...(prev.done || {}),
          [exercise.id]: nextDone,
        },
      };
    });
  };

  const addOrReplaceExercise = async (picked, options = {}) => {
    const effectiveMode = options.mode || pickerMode;
    const targetId = options.replaceTargetId || replaceTargetId;

    if (effectiveMode === "replace" && targetId) {
      const newExercise = makeExercise(picked?.name || "Exercise", picked?.group || "General");

      await patchActive((prev) => {
        const nextEdits = { ...(prev.sessionEdits || {}) };
        const nextDone = { ...(prev.done || {}) };
        delete nextEdits[targetId];
        delete nextDone[targetId];

        return {
          ...prev,
          session: {
            ...(prev.session || {}),
            exercises: (prev.session?.exercises || []).map((ex) =>
              ex.id === targetId ? newExercise : ex
            ),
          },
          sessionEdits: nextEdits,
          done: nextDone,
        };
      });

      setCoachAdvice((prev) => {
        const next = { ...(prev || {}) };
        delete next[targetId];
        return next;
      });

      setExpandedId(newExercise.id);
      setReplaceTargetId("");
      setPickerMode("add");
      return;
    }

    const newExercise = makeExercise(picked?.name || "Exercise", picked?.group || "General");

    await patchActive((prev) => ({
      ...prev,
      session: {
        ...(prev.session || {}),
        exercises: [...(prev.session?.exercises || []), newExercise],
      },
    }));

    setExpandedId(newExercise.id);
    setPickerMode("add");
  };

  // Train this exercise now (also un-skips it). Reps already counted stay with the set in progress.
  const focusExercise = async (exerciseId) => {
    if (!exerciseId) return;
    await patchActive((prev) => {
      const skipped = { ...(prev.skipped || {}) };
      delete skipped[exerciseId];
      return { ...prev, skipped, ui: { ...(prev.ui || {}), focusExerciseId: exerciseId } };
    });
    setExpandedId(exerciseId);
  };

  // Skip the rest of an exercise without deleting what was logged; it can be resumed with "Do now".
  const skipExercise = async (exerciseId) => {
    const curr = activeRef.current;
    const exercise = (curr?.session?.exercises || []).find((ex) => ex.id === exerciseId);
    if (!exercise) return;
    let nextEx = null;
    await patchActive((prev) => {
      const ui = { ...(prev.ui || {}) };
      if (ui.focusExerciseId === exerciseId) delete ui.focusExerciseId;
      const next = { ...prev, skipped: { ...(prev.skipped || {}), [exerciseId]: true }, ui };
      nextEx = findNextOpenExercise(next, exerciseId);
      return next;
    });
    stopAutoRest();
    resetRepCounter(repCounterRef.current, nextEx?.name || "");
    configureForExercise(repCounterRef.current, nextEx?.name || "");
    liveSetCoachRef.current = null;
    monitorPhaseRef.current = "resting";
    setMonitorPhase("resting");
    setLiveMonitorReps(0);
    if (nextEx?.id) setExpandedId(nextEx.id);
    Haptics.selectionAsync().catch(() => {});
    speakInSetCue(`Skipped ${exercise.name}.${nextEx ? ` Next: ${nextEx.name}.` : ""}`, "cue").catch(() => {});
  };

  // Camera saw a different planned exercise than the current one (e.g. rows instead of pulldowns)
  const handleCameraExerciseSwitch = (detectedName) => {
    const list = activeRef.current?.session?.exercises || [];
    const match = list.find((e) => cleanText(e.name).toLowerCase() === cleanText(detectedName).toLowerCase());
    if (!match || match.id === currentExerciseRef.current?.id) return;
    // Only to an exercise that still has sets to do (switching to a finished one lost the reps and
    // ticked the old exercise's set), and at most once per set
    const curr = activeRef.current;
    if (!curr || firstIncompleteSetIndex(getDisplaySets(curr, match), curr.done?.[match.id] || {}) < 0) return;
    const setKey = `${monitorPhaseRef.current}:${restToken}`;
    if (lastCameraSwitchRef.current === setKey) return false;
    lastCameraSwitchRef.current = setKey;
    // Keep reps counted so far and credit them to the exercise actually being done
    if (repCounterRef.current) repCounterRef.current.exerciseName = match.name || "";
    currentExerciseRef.current = match;
    focusExercise(match.id);
    speakInSetCue(`Looks like ${match.name}. Switching to it.`, "cue").catch(() => {});
    return true;
  };

  // The movement doesn't match the chosen exercise, so those reps aren't counted. When it clearly
  // looks like one other exercise in today's plan, switch to it; otherwise say so, once per exercise
  const handleMovementMismatch = (ex, mismatch) => {
    if (!ex || !mismatch || sessionOverRef.current || !gymMonitorSettings?.enabled) return;
    const said = mismatchSaidRef.current;
    if (said.has(ex.id)) return;
    said.add(ex.id);
    const curr = activeRef.current;
    const list = curr?.session?.exercises || [];
    const open = list.filter((e) => e.id !== ex.id && curr && firstIncompleteSetIndex(getDisplaySets(curr, e), curr.done?.[e.id] || {}) >= 0);
    // The same kind of lift first (squats: Back Squat), then a close relative (squats: Leg Press)
    const exact = mismatch.key ? open.filter((e) => movementFamily(e.name || "") === mismatch.key) : [];
    const close = mismatch.key ? open.filter((e) => { const fam = movementFamily(e.name || ""); return fam && !contradicts(fam, { key: mismatch.key }); }) : [];
    const fits = exact.length ? exact : close;
    if (fits.length === 1 && handleCameraExerciseSwitch(fits[0].name)) return;
    speakInSetCue(
      mismatch.looksLike
        ? `That doesn't look like ${ex.name} to me. It looks more like ${mismatch.looksLike}, so I'm not counting it. Pick the exercise you're doing and I'll count it.`
        : `That doesn't look like ${ex.name} to me, so I'm not counting it. If it is, turn side-on to the phone so I can see the movement.`,
      "cue"
    ).catch(() => {});
  };

  const confirmRemoveExercise = (exerciseId) => {
    Alert.alert("Remove exercise?", "This will remove the exercise and its logged sets from the active session.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          await patchActive((prev) => {
            const nextEdits = { ...(prev.sessionEdits || {}) };
            const nextDone = { ...(prev.done || {}) };
            delete nextEdits[exerciseId];
            delete nextDone[exerciseId];

            return {
              ...prev,
              session: {
                ...(prev.session || {}),
                exercises: (prev.session?.exercises || []).filter((ex) => ex.id !== exerciseId),
              },
              sessionEdits: nextEdits,
              done: nextDone,
            };
          });

          setCoachAdvice((prev) => {
            const next = { ...(prev || {}) };
            delete next[exerciseId];
            return next;
          });

          if (expandedId === exerciseId) setExpandedId("");
        },
      },
    ]);
  };

  const moveExercise = async (exerciseId, direction) => {
    await patchActive((prev) => {
      const list = [...(prev.session?.exercises || [])];
      const index = list.findIndex((ex) => ex.id === exerciseId);
      if (index < 0) return prev;
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= list.length) return prev;

      return {
        ...prev,
        session: {
          ...(prev.session || {}),
          exercises: moveItem(list, index, targetIndex),
        },
      };
    });
  };

  const applyPreviousSets = async (exercise) => {
    const key = cleanText(exercise?.name).toLowerCase();
    const snapshot = snapshots[key];
    const previousSets = getSnapshotSets(snapshot);
    if (!previousSets.length) return;

    await patchActive((prev) => ({
      ...prev,
      sessionEdits: {
        ...(prev.sessionEdits || {}),
        [exercise.id]: {
          ...(prev.sessionEdits?.[exercise.id] || {}),
          sets: previousSets,
        },
      },
      done: {
        ...(prev.done || {}),
        [exercise.id]: {},
      },
    }));

    setCoachAdvice((prev) => ({
      ...prev,
      [exercise.id]: null,
    }));
  };

  const applyCoachAction = async (exercise, coach, rawAction = null) => {
    const action = rawAction || coach?.action || null;
    if (!exercise?.id || !action?.type) return;

    if (action.type === "rest") {
      const seconds = Math.max(15, Number(action.secondsToAdd || coach?.recommendedRestSeconds || 30));
      restStartedAtRef.current = Date.now();
      restEndsAtRef.current = Date.now() + seconds * 1000;
      setRestRemaining(seconds);
      setRestTotal(seconds);
      setActiveRestExerciseId(exercise.id);
      setRestModalVisible(true);
      setRestToken((n) => n + 1);
      Haptics.selectionAsync().catch(() => {});
      return;
    }

    const liveActive = activeRef.current || active;
    const doneMap = liveActive?.done?.[exercise.id] || {};
    const sets = getDisplaySets(liveActive, exercise);
    if (!sets.length) return;

    if (action.type === "volume") {
      const removableIndex = [...sets.keys()].reverse().find((idx) => !doneMap[idx]);
      if (typeof removableIndex === "number" && sets.length > 1) {
        await removeSet(exercise, removableIndex);
        Haptics.selectionAsync().catch(() => {});
      }
      return;
    }

    const nextSetIndex = sets.findIndex((_, idx) => !doneMap[idx]);
    const targetSetIndex = nextSetIndex >= 0 ? nextSetIndex : Math.max(0, sets.length - 1);
    const baseSet = sets[targetSetIndex] || {};
    const previousSet = sets[Math.max(0, targetSetIndex - 1)] || {};

    let nextWeight = formatLoadValue(baseSet?.weight) || formatLoadValue(previousSet?.weight);
    let nextReps = String(baseSet?.reps || previousSet?.reps || "");

    if (action.type === "weight") {
      const seedWeight = Number(
        formatLoadValue(action.targetWeightKg) ||
        formatLoadValue(baseSet?.weight) ||
        formatLoadValue(previousSet?.weight) ||
        0
      );
      const delta = Math.abs(Number(action.amountKg || 0)) || 2.5;

      if (action.mode === "increase") {
        nextWeight = formatLoadValue(seedWeight + delta);
      } else if (action.mode === "decrease") {
        nextWeight = formatLoadValue(Math.max(0, seedWeight - delta));
      } else {
        nextWeight = formatLoadValue(action.targetWeightKg || seedWeight || nextWeight);
      }

      if (action.targetReps != null) {
        nextReps = String(action.targetReps);
      }
    }

    if (action.type === "target") {
      if (action.targetWeightKg != null) nextWeight = formatLoadValue(action.targetWeightKg);
      if (action.targetReps != null) nextReps = String(action.targetReps);
    }

    await patchActive((prev) => {
      const currentSets = getDisplaySets(prev, exercise);
      const updatedSets = currentSets.map((setLike, idx) =>
        idx !== targetSetIndex
          ? setLike
          : {
              ...setLike,
              weight: nextWeight || setLike.weight,
              reps: nextReps || setLike.reps,
            }
      );

      return {
        ...prev,
        sessionEdits: {
          ...(prev.sessionEdits || {}),
          [exercise.id]: {
            ...(prev.sessionEdits?.[exercise.id] || {}),
            sets: updatedSets,
          },
        },
      };
    });

    setExpandedId(exercise.id);
    scrollToExerciseStart(exercise.id);
    Haptics.selectionAsync().catch(() => {});
  };

  const leaveWorkout = () => {
    Alert.alert("Leave workout?", "Your session can stay active so you can resume it later.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Save & Exit",
        onPress: async () => {
          if (active) {
            await saveActiveWorkout({
              ...active,
              notes,
              gpsLive: { distanceMeters: distanceM },
            });
          }
          onExit?.();
        },
      },
      {
        text: "Discard",
        style: "destructive",
        onPress: async () => {
          await clearActiveWorkout();
          onExit?.();
        },
      },
    ]);
  };

  const detectPlanChanges = () => {
    if (!originalPlan) return false;
    const currentExercises = active?.session?.exercises || [];
    const currentIds = currentExercises.map(e => e.id);
    if (currentIds.length !== originalPlan.exerciseIds.length) return true;
    if (currentIds.some(id => !originalPlan.exerciseIds.includes(id))) return true;
    const edits = active?.sessionEdits || {};
    return Object.keys(edits).some(id => {
      const editedSets = edits[id]?.sets;
      if (!Array.isArray(editedSets)) return false;
      const origCount = originalPlan.exerciseSets[id];
      if (origCount == null) return true;
      return editedSets.length !== origCount;
    });
  };

  const doFinishSession = async () => {
    if (!activeRef.current || finishing) return;
    setFinishing(true);
    finishingRef.current = true;
    // Coach goes quiet: no more camera checks, rest timers or cues once the session ends
    stopWatchLoop();
    clearInterval(autoRestIntervalRef.current);
    coachTimeoutsRef.current.forEach(clearTimeout);
    coachTimeoutsRef.current = [];
    stopCoachSpeech();

    try {
      clearInterval(sessionTimerRef.current);
      clearInterval(restTimerRef.current);
      locationWatcher.current?.remove?.();

      const finalActive = {
        ...(activeRef.current || active),
        notes,
        gpsLive: { distanceMeters: distanceM },
        sessionFaults: sessionFaultsRef.current || activeRef.current?.sessionFaults || {},
      };

      await saveActiveWorkout(finalActive);

      const gps =
        distanceM > 0
          ? {
              distanceMeters: distanceM,
            }
          : null;

      const wrapUp = buildWorkoutCompletionSummary(finalActive, planGoal);
      const trainerDebrief = buildTrainerSessionDebrief(finalActive);
      const faultSummary = buildSessionFaultSummary(
        finalActive.sessionFaults || {},
        finalActive?.session?.exercises || []
      );
      const coachSummary = [wrapUp.summaryText, trainerDebrief.summaryText, faultSummary.summaryLine]
        .filter(Boolean)
        .join(" ");
      const result = await finishActiveWorkout({
        notes,
        gps,
        coachSummary,
        activeOverride: finalActive,
      });

      if (result?.ok) {
        activeRef.current = null;
        finishingRef.current = false;
        setActive(null);
        clearGymMonitorState().catch(() => {});
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        // Show post-workout completion modal
        const exercises = finalActive?.session?.exercises || [];
        const doneOuter = finalActive?.done || {};
        const totalSets = exercises.reduce((sum, ex) => {
          return sum + Object.values(doneOuter[ex.id] || {}).filter(Boolean).length;
        }, 0);
        const durationSecs = finalActive?.ui?.sessionTimer?.elapsed || 0;
        const mins = Math.floor(durationSecs / 60);
        const autoCaption = [
          `${exercises.length} exercise${exercises.length !== 1 ? "s" : ""}  ·  ${totalSets} sets${mins > 0 ? `  ·  ${mins}m` : ""}`,
          ...(result.prs || []).map(p => `🏆 ${p.exerciseName} ${p.new1RM}kg est. 1RM${p.gain > 0 ? ` (+${p.gain}kg)` : ""}`),
          wrapUp.alertText || "",
        ].filter(Boolean).join("\n");
        const progressionNotes = (result?.progressionPlan?.sessions || [])
          .flatMap((sess) => (sess?.exercises || []).map((ex) => ex?.progressionNote).filter(Boolean))
          .slice(0, 6);
        const progressionCaption = progressionNotes.length
          ? `\n📈 Plan updated:\n${progressionNotes.map((n) => `• ${n}`).join("\n")}`
          : "";
        setCompletionData({
          prs: result.prs || [],
          exercises,
          totalSets,
          durationMins: mins,
          autoCaption: `${autoCaption}${progressionCaption}`,
          label: finalActive?.session?.label || finalActive?.title || "Workout",
          formFocus: trainerDebrief.formFocus || faultSummary.carryForward || [],
          formFocusItems: trainerDebrief.formFocusItems || faultSummary.items || [],
          nextTime: [
            ...(trainerDebrief.nextTime || []),
            ...progressionNotes.map((n) => `Progression: ${n}`),
          ].slice(0, 8),
          averageFormScore: trainerDebrief.averageFormScore,
          escalatedFormCount: trainerDebrief.escalatedFormCount || faultSummary.escalatedCount || 0,
          progressionNotes,
        });
        return;
      }

      finishingRef.current = false;
      Alert.alert("Finish failed", "The workout could not be finalised.");
    } catch (e) {
      finishingRef.current = false;
      Alert.alert("Finish failed", e?.message || String(e));
    } finally {
      setFinishing(false);
    }
  };

  const finishSession = () => {
    if (!activeRef.current || finishing) return;
    if (detectPlanChanges()) {
      Alert.alert(
        "Plan changes detected",
        "You modified the workout plan during this session. What would you like to do?",
        [
          {
            text: "Keep new plan",
            onPress: async () => {
              try {
                const plan = await loadWorkoutPlan();
                if (plan?.sessions && active?.sessionId) {
                  const updatedSessions = plan.sessions.map(s => {
                    if (s.id !== active.sessionId) return s;
                    const edits = active.sessionEdits || {};
                    const updatedExercises = (active.session?.exercises || []).map(ex => {
                      const editedSets = edits[ex.id]?.sets;
                      return editedSets ? { ...ex, sets: editedSets } : ex;
                    });
                    return { ...s, exercises: updatedExercises };
                  });
                  await saveWorkoutPlan({ ...plan, sessions: updatedSessions });
                }
              } catch (e) {
                console.log("savePlanChanges failed", e);
              }
              doFinishSession();
            },
          },
          { text: "Just log this", onPress: doFinishSession },
          { text: "Cancel", style: "cancel" },
        ]
      );
      return;
    }
    doFinishSession();
  };

  const startInterExerciseRest = (exerciseId, seconds = 120) => {
    clearInterval(interExTimerRef.current);
    interExEndsAtRef.current = Date.now() + seconds * 1000;
    // A new token restarts the countdown even when an old timer is still showing at zero
    setInterExTimer({ exerciseId, remaining: seconds, token: Date.now() });
  };

  // ── Unified frame capture — works for both device camera and Reolink IP camera ──────
  const captureFrame = async ({ quality = 0.35, label = "snap" } = {}) => {
    const source = gymMonitorSettings?.cameraSource || "device";
    if (source === "ip_camera") {
      const camCfg = getCamConfig(gymMonitorSettings);
      if (!reolinkCaptureTokenRef.current) {
        reolinkCaptureTokenRef.current = await reolinkLogin(camCfg);
      }
      const snapOpts = { small: label === "watch" };
      try {
        return await reolinkSnap(reolinkCaptureTokenRef.current, camCfg, label, snapOpts);
      } catch (e) {
        if (e?.message === "auth_expired") {
          reolinkCaptureTokenRef.current = await reolinkLogin(camCfg);
          return await reolinkSnap(reolinkCaptureTokenRef.current, camCfg, label, snapOpts);
        }
        throw e;
      }
    }
    if (!cameraRef.current || !cameraReady) throw new Error("Device camera not ready.");
    const photo = await cameraRef.current.takePictureAsync({
      base64: true,
      quality,
      skipProcessing: true,
      shutterSound: false,
    });
    if (!photo?.base64) throw new Error("No image returned from camera.");
    return { base64: photo.base64, mimeType: "image/jpeg" };
  };

  // ── Form frames — grabbed during the set, judged after it ──────────────────
  // Phone camera with body tracking: the frame from the far end of each rep (fetched from the camera's
  // short history once the rep is counted, so it's the real bottom), and the start position once.
  const captureSetFrame = (exercise, rep, position, info = {}) => {
    if (!exercise?.id) return;
    if (gymMonitorSettings?.cameraSource === "ip_camera") return;
    // Frames are only taken to be sent for the form check
    if (!photosToAiAllowed(gymMonitorSettings)) return;
    const cam = cameraRef.current;
    if (!cam || !cameraReady) return;
    if (formFrameBusyRef.current >= 2) return;
    const atT = Number(info.t);
    const grab = Number.isFinite(atT) && cam.captureAtAsync
      ? cam.captureAtAsync({ t: atT, quality: 0.65 })
      : cam.takePictureAsync
        ? cam.takePictureAsync({ quality: 0.6, maxWidth: 480, base64: true, skipProcessing: true, shutterSound: false })
        : null;
    if (!grab) return;
    formFrameBusyRef.current += 1;
    grab
      .then((photo) => {
        if (!photo?.base64 || currentExerciseRef.current?.id !== exercise.id) return;
        addFormFrame(formFramesRef.current, {
          base64: photo.base64,
          mimeType: "image/jpeg",
          rep,
          position,
          exerciseId: exercise.id,
          joint: info.joint || "",
          angle: Number.isFinite(info.angle) ? info.angle : null,
          eccentricFirst: isEccentricFirst(exercise.name || ""),
          at: Date.now(),
        });
      })
      .catch(() => {})
      .finally(() => { formFrameBusyRef.current = Math.max(0, formFrameBusyRef.current - 1); });
  };

  // The far end of a counted rep: its turnaround moment, one frame earlier for the smoothing lag
  const captureRepFrame = (exercise, repNo, rep) => {
    if (!gymMonitorSettings?.enabled || !rep || !Number.isFinite(rep.at)) return;
    captureSetFrame(exercise, repNo, "end", {
      t: rep.at - (rep.backMs || 0) - 60,
      joint: rep.joint,
      angle: rep.turnAngle,
    });
  };

  // When a set is logged: take its frames and what body tracking measured, before the counter resets
  const handOffSetFrames = (exercise) => {
    if (!exercise?.id) return;
    const poseReps = (repCounterRef.current?.pose?.reps || []).map((r) => ({
      rom: r.rom, outMs: r.outMs, backMs: r.backMs, partial: !!r.partial, side: r.side,
    }));
    // Frames from reps that didn't count (setup, a fidget, putting the weights down) aren't shown
    if (poseReps.length) keepCountedRepFrames(formFramesRef.current, poseReps.length);
    setFramesRef.current = {
      exerciseId: exercise.id,
      frames: pickFormFrames(formFramesRef.current, { exerciseId: exercise.id }),
      reps: poseReps,
      joint: repCounterRef.current?.pose?.joint || "",
      at: Date.now(),
    };
    resetFormFrames(formFramesRef.current);
    formFrameRepRef.current = 0;
    pendingTopFrameRef.current = null;
  };

  const takeSetFrames = (exercise) => {
    const h = setFramesRef.current;
    setFramesRef.current = null;
    if (!h || h.exerciseId !== exercise?.id || Date.now() - h.at > 180000) return null;
    return h;
  };

  // ── Auto rest timer (camera-triggered) ─────────────────────────────────────
  const startAutoRest = (seconds) => {
    // The rest sheet is already counting this rest — a second timer would say "rest over" twice
    if (restEndsAtRef.current && restEndsAtRef.current > Date.now()) return;
    clearInterval(autoRestIntervalRef.current);
    autoRestRemainingRef.current = seconds;
    setAutoRestActive(true);
    setAutoRestRemaining(seconds);
    autoRestIntervalRef.current = setInterval(() => {
      autoRestRemainingRef.current -= 1;
      setAutoRestRemaining(autoRestRemainingRef.current);
      if (autoRestRemainingRef.current <= 0) {
        clearInterval(autoRestIntervalRef.current);
        setAutoRestActive(false);
        speakRestReady("").catch(() => {});
      }
    }, 1000);
  };

  const stopAutoRest = () => {
    clearInterval(autoRestIntervalRef.current);
    setAutoRestActive(false);
    setAutoRestRemaining(0);
  };

  // The lifter accepted the offered increase on the rest screen
  const acceptLoadOffer = async () => {
    const offer = loadOffer;
    setLoadOffer(null);
    if (!offer) return;
    const ex = (activeRef.current?.session?.exercises || []).find((e) => e.id === offer.exerciseId);
    if (!ex || !activeRef.current) return;
    const sets = getDisplaySets(activeRef.current, ex);
    const doneMap = activeRef.current.done?.[ex.id] || {};
    const adapted = adaptRemainingSets(sets, doneMap, offer.setIndex, { loggedWeight: offer.loggedWeight, deltaKg: offer.deltaKg });
    loadRaisedRef.current.add(ex.id);
    if (!adapted.changed) return;
    await patchActive((prev) => ({
      ...prev,
      sessionEdits: {
        ...(prev.sessionEdits || {}),
        [ex.id]: { ...(prev.sessionEdits?.[ex.id] || {}), sets: adapted.sets },
      },
    }));
  };

  // The next set has started: close the rest sheet so it doesn't cover the screen or say "Ready" mid-set
  const closeRestForNewSet = () => {
    stopAutoRest();
    setLoadOffer(null);
    if (restEndsAtRef.current) dismissRestModalRef.current?.();
  };

  // ── Camera watch loop — set start/end + mid-set rep engine ─────────────────
  const startWatchLoop = (overrideMs = 0) => {
    clearInterval(watchIntervalRef.current);
    watchGenRef.current += 1;
    const gen = watchGenRef.current;
    const intervalMs = overrideMs || (monitorPhaseRef.current === "exercising" ? 2800 : 6000);
    watchIntervalMsRef.current = intervalMs;

    // The interval calls the latest render's tick, so settings, camera readiness and the session
    // aren't frozen at the moment the loop started
    watchIntervalRef.current = setInterval(() => { watchTickRef.current?.(gen); }, intervalMs);
  };

  const watchTick = async (gen) => {
    // Every watch check sends a photo to the AI
    if (!photosToAiAllowed(gymMonitorSettings)) return;
    const isIpCam = gymMonitorSettings?.cameraSource === "ip_camera";
    if (!isIpCam && (!cameraRef.current || !cameraReady)) return;
    if (isIpCam && !getCamConfig(gymMonitorSettings).baseUrl) return;
    if (watchBusyRef.current) return;
    // On-device body tracking is live — it handles reps and set start/end
    if (!isIpCam && isPoseLive(repCounterRef.current)) return;
    watchBusyRef.current = true;
    try {
      const { base64, mimeType } = await captureFrame({ label: "watch" });

      const watchEx = currentExerciseRef.current;
      const watchFaults = watchEx ? getFaultState(watchEx) : { recentIssues: [], faultCounts: {} };
      const watchPolicy = watchEx ? getPolicyForExercise(watchEx, watchFaults) : null;
      const activity = await classifyGymActivity({
        base64,
        mimeType,
        exerciseName: watchEx?.name || "",
        exerciseGroup: watchEx?.group || "",
        coachingFocus: watchPolicy?.liveCue || watchEx?.coachingFocus || "",
        recentIssues: watchFaults.recentIssues || [],
        faultCounts: watchFaults.faultCounts || {},
      });
      // Loop was stopped or restarted (or the workout finished) while we waited on the AI
      if (gen !== watchGenRef.current || finishingRef.current || sessionOverRef.current) return;
      if (activity.failed) throw new Error("No answer from the camera coach");
      const phase = activity.phase;

      const prev = monitorPhaseRef.current;

      // Answered: back to the normal pace if failures had slowed the loop down
      if (watchFailuresRef.current >= 3) {
        watchFailuresRef.current = 0;
        startWatchLoop();
        return;
      }
      watchFailuresRef.current = 0;

      // Nobody in view for a while: check every 15 s instead of every 6 s (each check is an AI call)
      if (phase === "absent") absentCountRef.current += 1;
      if (phase === "absent" && prev !== "exercising") {
        if (absentCountRef.current >= 3 && watchIntervalMsRef.current !== 15000) {
          watchIntervalMsRef.current = 15000;
          startWatchLoop(15000);
          return;
        }
      } else if (phase === "exercising" || phase === "resting") {
        absentCountRef.current = 0;
        if (watchIntervalMsRef.current === 15000 && phase === "resting") {
          watchIntervalMsRef.current = 6000;
          startWatchLoop(6000);
          return;
        }
      }

      // Mid-set rep engine (same as Live Coach)
      const repResult = processObservation(repCounterRef.current, {
        phase,
        movementPhase: activity.movementPhase || "unknown",
        confidence: activity.confidence,
        repEstimate: activity.repEstimate,
        nowMs: Date.now(),
      });
      if (phase === "exercising" || prev === "exercising") {
        setLiveMonitorReps(repResult.repCount);
        setLiveMonitorPhaseLabel(getMovementPhaseLabel(repCounterRef.current));
        if (repResult.repCounted || repResult.fusedEstimate) {
          saveGymMonitorState({
            liveReps: repResult.repCount,
            livePhase: getMovementPhaseLabel(repCounterRef.current),
            currentExerciseId: watchEx?.id || "",
            currentExerciseName: watchEx?.name || "",
            lastAnalysisAt: new Date().toISOString(),
          }).then((s) => {
            if (s) setGymMonitorState((p) => ({ ...(p || {}), ...s, liveReps: repResult.repCount }));
          }).catch(() => {});
        }
      }

      if (phase === "exercising") {
        consecutiveRestCountRef.current = 0;
        // The frames the camera grabs mid-set are the ones the form check looks at
        if (prev !== "exercising") resetFormFrames(formFramesRef.current);
        if (watchEx?.id) {
          addFormFrame(formFramesRef.current, {
            base64,
            mimeType: mimeType || "image/jpeg",
            rep: repResult.repCount || 0,
            position: "mid",
            exerciseId: watchEx.id,
            at: Date.now(),
          });
        }
        if (prev !== "exercising") {
          monitorPhaseRef.current = "exercising";
          setMonitorPhase("exercising");
          closeRestForNewSet();
          // Arm rep counter for this lift
          const name = watchEx?.name || "";
          resetRepCounter(repCounterRef.current, name);
          configureForExercise(repCounterRef.current, name);
          setLiveMonitorReps(0);
          setLiveMonitorPhaseLabel("Ready");
          // Faster mid-set scans
          if (watchIntervalMsRef.current !== 2800) {
            watchIntervalMsRef.current = 2800;
            startWatchLoop();
            return;
          }
        }
      } else if (phase === "resting" || (phase === "absent" && prev === "exercising" && absentCountRef.current >= 3)) {
        // Walked off mid-set (3 frames with nobody in view) ends the set too, instead of
        // staying "exercising" and checking every 2.8 s until someone is seen resting
        consecutiveRestCountRef.current = phase === "absent" ? 2 : consecutiveRestCountRef.current + 1;
        // Require 2 consecutive resting frames to avoid false positives
        if (consecutiveRestCountRef.current >= 2 && prev === "exercising") {
          monitorPhaseRef.current = "resting";
          setMonitorPhase("resting");
          const engineReps = getRepCount(repCounterRef.current);
          const ex = currentExerciseRef.current;
          const curr = activeRef.current;

          // Auto-log the incomplete set with live engine reps when vision ends the set
          if (ex && curr && engineReps > 0) {
            const exSets = getDisplaySets(curr, ex);
            const doneMap = curr.done?.[ex.id] || {};
            const incompleteIdx = firstIncompleteSetIndex(exSets, doneMap);
            if (incompleteIdx >= 0 && !completingVisionSetRef.current) {
              completingVisionSetRef.current = true;
              markSetDone(ex, incompleteIdx, { fromVision: true })
                .catch(() => {})
                .finally(() => {
                  completingVisionSetRef.current = false;
                });
              // markSetDone already handles rest modal + form capture
              if (watchIntervalMsRef.current !== 6000) {
                watchIntervalMsRef.current = 6000;
                startWatchLoop();
              }
              return;
            }
          }

          const exSetsForRest = curr && ex
            ? getDisplaySets(curr, ex)
            : [];
          const restSec = Math.max(30, Number(exSetsForRest[0]?.rest) || 90);
          const setText = engineReps > 0
            ? `${watchEx?.name || "Set"} · ${engineReps} reps (live count)`
            : "";
          startAutoRest(restSec);
          // Nothing was ticked here (no reps counted, or no open set left), so don't say "Set logged"
          speakRestStarted(
            restSec,
            "",
            engineReps > 0 ? `${engineReps} rep${engineReps === 1 ? "" : "s"} counted, but there's no open set to log them on.` : "",
            "",
            { logged: false }
          ).catch(() => {});
          saveGymMonitorState({
            status: "resting",
            liveReps: engineReps,
            lastSetText: setText,
            currentExerciseId: watchEx?.id || "",
            currentExerciseName: watchEx?.name || "",
            restSeconds: restSec,
          }).catch(() => {});
          // Form check from the frames grabbed during the set
          if (ex && curr) {
            handOffSetFrames(ex);
            const exSets = getDisplaySets(curr, ex);
            const doneMap = curr.done?.[ex.id] || {};
            captureAndAnalyze(ex, exSets, doneMap, {
              completedReps: engineReps > 0 ? engineReps : undefined,
            });
          }
          // Back to idle scan rate
          if (watchIntervalMsRef.current !== 6000) {
            watchIntervalMsRef.current = 6000;
            startWatchLoop();
            return;
          }
        }
      } else if (phase === "absent") {
        // Person left frame — pause monitoring quietly
      }
    } catch {
      // No answer (offline, signed out, AI limit reached): after 3 in a row, slow right down and say so
      // once, instead of calling every few seconds for the rest of the session
      watchFailuresRef.current += 1;
      if (watchFailuresRef.current === 3 && gen === watchGenRef.current && !finishingRef.current) {
        speakInSetCue("I can't reach the camera coach right now. Log your sets by hand.", "cue").catch(() => {});
        watchBusyRef.current = false;
        startWatchLoop(45000);
        return;
      }
    } finally {
      watchBusyRef.current = false;
    }
  };
  watchTickRef.current = watchTick;

  const stopWatchLoop = () => {
    watchGenRef.current += 1;
    clearInterval(watchIntervalRef.current);
    watchIntervalRef.current = null;
    watchBusyRef.current = false;
  };

  // ── Camera weight read (plates / dumbbell markings) ─────────────────────────
  const identifyLoadForSet = async (exercise) => {
    if (!exercise?.id || loadIdBusyRef.current || !photosToAiAllowed(gymMonitorSettings)) return;
    const curr = activeRef.current;
    if (!curr) return;
    const sets = getDisplaySets(curr, exercise);
    const setIndex = firstIncompleteSetIndex(sets, curr.done?.[exercise.id] || {});
    const setLike = sets[setIndex];
    if (setIndex < 0 || !setLike || cleanText(setLike.weightSource) === "user") return;

    loadIdBusyRef.current = true;
    try {
      const { base64, mimeType } = await captureFrame({ quality: 0.85, label: "load" });
      const plannedWeightKg = parseFloat(String(setLike.plannedWeight || setLike.weight || "").replace(/[^0-9.]/g, "")) || null;
      const result = await identifyLoadFromImage({ base64, mimeType, exerciseName: exercise.name, plannedWeightKg });
      if (result?.weightKg == null) {
        cameraLoadRef.current = null;
        setCameraLoad(null);
        return;
      }
      const entry = { ...result, exerciseId: exercise.id, exerciseName: exercise.name, setIndex, plannedWeightKg, at: Date.now() };
      cameraLoadRef.current = entry;
      setCameraLoad(entry);
    } catch {
      // camera busy / offline — weight falls back to plan / manual entry
    } finally {
      loadIdBusyRef.current = false;
    }
  };

  const confirmCameraLoad = async (weightKg) => {
    const entry = cameraLoadRef.current;
    const w = Number(weightKg);
    if (!entry || !(w > 0)) return;
    const exercise = (activeRef.current?.session?.exercises || []).find((ex) => ex.id === entry.exerciseId);
    if (exercise) {
      await patchActive((prev) => ({
        ...prev,
        sessionEdits: {
          ...(prev.sessionEdits || {}),
          [exercise.id]: {
            ...(prev.sessionEdits?.[exercise.id] || {}),
            sets: getDisplaySets(prev, exercise).map((s, i) =>
              i !== entry.setIndex
                ? s
                : {
                    ...s,
                    plannedWeight: s.plannedWeight || s.weight || "",
                    weight: String(w),
                    ...(prev.done?.[exercise.id]?.[i] ? { completedWeight: w } : {}),
                    weightSource: "user",
                    weightConfidence: "confirmed",
                    weightLabel: `${w}kg confirmed`,
                  }
            ),
          },
        },
      }));
    }
    cameraLoadRef.current = null;
    setCameraLoad(null);
  };

  const dismissCameraLoad = () => {
    cameraLoadRef.current = null;
    setCameraLoad(null);
  };

  // ── On-device body tracking (PoseCameraView) ────────────────────────────────
  // One short "ready" cue when the camera first locks on to you, instead of
  // nagging while you set up. Re-arms after you've been out of view a few seconds.
  // holdBack: in view but part of the body is cut off, so "Got you" waits until all of them is in shot
  const announcePresence = (visible, t, holdBack = false) => {
    const p = presenceRef.current;
    if (visible) {
      p.goneSince = 0;
      if (!p.seenSince) p.seenSince = t;
      if (!p.announced && !holdBack && t - p.seenSince >= PRESENCE_LOCK_MS && monitorPhaseRef.current !== "exercising") {
        p.announced = true;
        // Walking back into view mid-rest, or just after "Ready": the rest timer and "Ready" were the cue,
        // and "Got you" on top would cut them off
        if (restEndsAtRef.current && restEndsAtRef.current + 8000 > Date.now()) return;
        if (sessionOverRef.current) return;
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        // Hinges only show side-on: from the front the hip angle barely moves and no reps count
        const ex = currentExerciseRef.current;
        if (ex?.id && needsSideOnCamera(ex.name) && !sideOnHintRef.current.has(ex.id)) {
          sideOnHintRef.current.add(ex.id);
          speakInSetCue("Got you. For this one, turn the phone side-on so I can see your hips.", "cue").catch(() => {});
        } else if (ex?.id && !warmupHintSaidRef.current && !activeRef.current?.warmupMode?.[ex.id]
          && !Object.values(activeRef.current?.done || {}).some((m) => Object.values(m || {}).some(Boolean))
          && !Object.values(activeRef.current?.warmups || {}).some((list) => list?.length)) {
          // First set of the session: ramp-up sets would otherwise be logged as working sets
          warmupHintSaidRef.current = true;
          speakInSetCue("Got you. Warming up first? Tap Warm-up so I keep those sets off your working sets.", "cue").catch(() => {});
        } else {
          speakInSetCue("Got you. Start when you're ready.", "cue").catch(() => {});
        }
      }
    } else {
      p.seenSince = 0;
      if (!p.goneSince) p.goneSince = t;
      if (p.announced && t - p.goneSince >= PRESENCE_REARM_MS) p.announced = false;
    }
  };

  // Feet, knees or hands cut off by the frame give silent bad counts: said once per exercise while
  // setting up, never mid-set
  const warnOutOfShot = (ex, part, t) => {
    const o = outOfShotRef.current;
    if (!part || monitorPhaseRef.current === "exercising") {
      o.part = null;
      o.since = 0;
      return;
    }
    if (o.part !== part) {
      o.part = part;
      o.since = t;
      return;
    }
    if (t - o.since < OUT_OF_SHOT_MS || o.said.has(ex.id)) return;
    if (sessionOverRef.current || !gymMonitorSettings?.enabled) return;
    o.said.add(ex.id);
    // This line stands in for "Got you"
    presenceRef.current.announced = true;
    speakInSetCue(
      part === "body"
        ? "You're partly out of shot. Move the phone back a bit so I can see all of you."
        : `Your ${part} are out of shot. Move the phone back a bit so I can see all of you.`,
      "cue"
    ).catch(() => {});
  };

  // Body tracking dropping out is said once, so the lifter knows reps aren't being counted
  const handlePoseStatus = (st) => {
    setPoseStatus(st);
    const stage = st?.stage || "";
    if (stage === "ready" || stage === "camera_ready") {
      if (poseLossSaidRef.current === "camera_lost") poseLossSaidRef.current = "";
      return;
    }
    if (stage !== "error" && stage !== "camera_lost") return;
    if (!gymMonitorSettings?.enabled || finishingRef.current || sessionOverRef.current) return;
    // Coming back to the app restarts the camera: that blip isn't worth a word
    if (stage === "camera_lost" && (AppState.currentState !== "active" || Date.now() - resumedAtRef.current < 8000)) return;
    if (poseLossSaidRef.current === stage || poseLossSaidRef.current === "error") return;
    poseLossSaidRef.current = stage;
    speakInSetCue(
      stage === "camera_lost"
        ? "The camera dropped out. I'm reconnecting, so tick sets by hand until I'm back."
        : "Body tracking has stopped, so I can't count reps. Tick your sets by hand.",
      "cue"
    ).catch(() => {});
  };

  // ── Warm-up sets ────────────────────────────────────────────────────────────
  // Kept on their own list, not on the working sets, so they don't count toward PRs, weight changes,
  // the form check, the debrief or "last set". A set is a warm-up when the Warm-up button is on, or
  // when the camera clearly read a weight well under the plan before any working set.
  const workingSetsDone = (exId) => Object.values(activeRef.current?.done?.[exId] || {}).some(Boolean);

  const setWarmupMode = (exId, on) => patchActive((prev) => ({
    ...prev,
    warmupMode: { ...(prev.warmupMode || {}), [exId]: !!on },
  })).catch(() => {});

  // The camera's clear weight read for this set against the plan ("light", "working" or null)
  const cameraLoadVerdict = (exId) => {
    const c = cameraLoadRef.current;
    return c && c.exerciseId === exId ? loadReadVerdict(c) : null;
  };

  const finishWarmupSet = (ex, reps, { auto = false } = {}) => {
    const c = cameraLoadRef.current;
    const weight = c?.exerciseId === ex.id && c.confidence === "high" && Number(c.weightKg) > 0 ? Number(c.weightKg) : null;
    const earlier = (activeRef.current?.warmups?.[ex.id] || []).length;
    patchActive((prev) => ({
      ...prev,
      warmups: {
        ...(prev.warmups || {}),
        [ex.id]: [...(prev.warmups?.[ex.id] || []), { reps, weight, auto, at: Date.now() }],
      },
    })).catch(() => {});
    // The light read belongs to the warm-up, not to set 1
    cameraLoadRef.current = null;
    setCameraLoad(null);
    liveSetResultRef.current = null;
    // Warm-up frames aren't sent for a form check
    resetFormFrames(formFramesRef.current);
    formFrameRepRef.current = 0;
    const restSec = 60;
    startAutoRest(restSec);
    const lead = auto
      ? `${reps} rep${reps === 1 ? "" : "s"} at ${weight} kilos. That's light for today, so I've kept it as a warm-up.`
      : `Warm-up done, ${reps} rep${reps === 1 ? "" : "s"}.`;
    // Said from the second warm-up on, so the button isn't left on into the working sets
    const tail = !auto && earlier >= 1 ? "Turn warm-up off when you start your working sets." : "";
    speakRestStarted(restSec, "", lead, tail, { logged: false }).catch(() => {});
    resetRepCounter(repCounterRef.current, ex.name || "");
    configureForExercise(repCounterRef.current, ex.name || "");
  };

  const finishPoseSet = () => {
    monitorPhaseRef.current = "resting";
    setMonitorPhase("resting");
    const counter = repCounterRef.current;
    // Putting the weight down to the floor isn't a rep
    dropPutDownPoseRep(counter);
    const engineReps = getRepCount(counter);
    const summary = getPoseSetSummary(counter);
    const ex = currentExerciseRef.current;
    const curr = activeRef.current;
    const joint = counter?.pose?.joint || null;
    // Warm-up or working set: the button, checked against the camera's weight read when there is one
    const startedAsWarmup = !!ex && warmupSetRef.current === ex.id;
    warmupSetRef.current = null;
    const verdict = ex ? cameraLoadVerdict(ex.id) : null;
    const asWarmup = !!ex && !!curr && isWarmupSet({
      warmupButton: startedAsWarmup,
      verdict,
      workingSetsDone: workingSetsDone(ex.id),
      reps: engineReps,
    });
    // Warm-up button left on, but the weight is the working weight: working sets have started
    if (startedAsWarmup && !asWarmup && ex) setWarmupMode(ex.id, false);
    const coachState = liveSetCoachRef.current;
    if (coachState) coachState.warmup = asWarmup;
    const liveResult = coachState ? summariseLiveSet(coachState) : null;
    liveSetCoachRef.current = null;
    liveSetResultRef.current = liveResult && ex ? { ...liveResult, exerciseId: ex.id, at: Date.now() } : null;
    if (summary?.reps) setPoseSetSummary({ ...summary, exerciseName: counter.exerciseName, rpe: liveResult?.rpe || null });

    if (asWarmup) {
      finishWarmupSet(ex, engineReps, { auto: !startedAsWarmup });
      return;
    }
    // Learn the lifter's usual range from their working sets
    if (ex && engineReps > 0 && liveResult?.rangeEntry && joint) recordRangeSet(ex.name, joint, liveResult.rangeEntry).catch(() => {});

    if (ex && curr && engineReps > 0) {
      const exSets = getDisplaySets(curr, ex);
      const incompleteIdx = firstIncompleteSetIndex(exSets, curr.done?.[ex.id] || {});
      if (incompleteIdx >= 0 && !completingVisionSetRef.current) {
        completingVisionSetRef.current = true;
        // markSetDone logs the engine reps + camera weight and starts rest / form review
        markSetDone(ex, incompleteIdx, { fromVision: true })
          .catch(() => {})
          .finally(() => {
            completingVisionSetRef.current = false;
            resetRepCounter(repCounterRef.current, ex.name || "");
            configureForExercise(repCounterRef.current, ex.name || "");
          });
        return;
      }
    }

    const exSetsForRest = curr && ex ? getDisplaySets(curr, ex) : [];
    const restSec = Math.max(30, Number(exSetsForRest[0]?.rest) || 90);
    startAutoRest(restSec);
    // Reaching here means no set was ticked
    speakRestStarted(
      restSec,
      "",
      engineReps > 0 ? `${engineReps} rep${engineReps === 1 ? "" : "s"} counted, but there's no open set to log them on.` : "",
      "",
      { logged: false }
    ).catch(() => {});
    resetRepCounter(counter, ex?.name || "");
    configureForExercise(counter, ex?.name || "");
  };

  // Re-bound every render so it always sees current state; the camera calls it via onPoseFrameRef
  poseHandlerRef.current = ({ landmarks, t, aspect }) => {
    const ex = currentExerciseRef.current;
    if (!ex || finishingRef.current) return;
    const inView = Array.isArray(landmarks) && landmarks.length > 0;
    const cutOff = inView ? outOfShotPart(landmarks, ex.name || "", ex.group || "") : null;
    warnOutOfShot(ex, cutOff, t);
    announcePresence(inView, t, !!cutOff && !outOfShotRef.current.said.has(ex.id));
    const counter = repCounterRef.current;
    if (cleanText(counter.exerciseName).toLowerCase() !== cleanText(ex.name).toLowerCase()) {
      resetRepCounter(counter, ex.name || "");
      configureForExercise(counter, ex.name || "");
    }
    if (completingVisionSetRef.current) return;

    const r = processPoseLandmarks(counter, landmarks, { nowMs: t, aspect, group: ex.group || "" });
    if (r.mismatch) handleMovementMismatch(ex, r.mismatch);
    const inSet = monitorPhaseRef.current === "exercising";

    // Form frames: the start position once, the first time the lifter is back there after rep 2
    const topWait = pendingTopFrameRef.current;
    if (topWait && topWait.exerciseId === ex.id && r.movementPhase === "top" && gymMonitorSettings?.enabled) {
      pendingTopFrameRef.current = null;
      captureSetFrame(ex, topWait.rep, "top", { t, joint: topWait.joint, angle: topWait.angle });
    }

    // One rep on its own (sitting on the bench, a sip of water, picking up the phone) isn't a set:
    // hold it until a second rep follows, and drop it if the lifter settles or walks off first
    if (!inSet && r.repCounted && r.repCount < 2) {
      pendingFirstRepRef.current = r.rep || null;
      captureRepFrame(ex, 1, r.rep);
      return;
    }
    if (!inSet && !r.repCounted && r.repCount > 0 && (r.activity === "resting" || r.activity === "absent")) {
      pendingFirstRepRef.current = null;
      resetFormFrames(formFramesRef.current);
      formFrameRepRef.current = 0;
      resetRepCounter(counter, ex.name || "");
      configureForExercise(counter, ex.name || "");
      return;
    }

    // A second "rep" that looks nothing like the held first one (different range, different turnaround)
    // means the first was setup or a fidget: drop it and hold this one instead
    const held = pendingFirstRepRef.current;
    if (!inSet && r.repCounted && held && r.rep) {
      const romRatio = Math.min(held.rom, r.rep.rom) / Math.max(held.rom, r.rep.rom, 1);
      // Alternating lunges and split squats: the tracked knee bends less when the other leg is forward,
      // so only a big range mismatch means a fidget there
      const oneSided = isUnilateralExercise(ex.name || "");
      // Someone walking slowly past: the body keeps moving sideways from one "rep" to the next
      const looksDifferent = repsTravelled(held, r.rep, ex.name || "") || (oneSided
        ? romRatio < 0.5
        : romRatio < 0.65 || Math.abs((held.turnAngle ?? 0) - (r.rep.turnAngle ?? 0)) > 20);
      if (looksDifferent) {
        dropFirstPoseRep(counter);
        pendingFirstRepRef.current = r.rep;
        // The fidget's frames go; this rep becomes rep 1
        resetFormFrames(formFramesRef.current);
        captureRepFrame(ex, 1, r.rep);
        return;
      }
    }

    // Set start: second counted rep
    if (r.repCounted && !inSet) {
      monitorPhaseRef.current = "exercising";
      setMonitorPhase("exercising");
      consecutiveRestCountRef.current = 0;
      closeRestForNewSet();
      setPoseSetSummary(null);
      // Keep the held first rep's frames, drop anything older
      pruneFormFrames(formFramesRef.current, 20000);
      identifyLoadForSet(ex);
      const currSets = activeRef.current ? getDisplaySets(activeRef.current, ex) : [];
      const idx = firstIncompleteSetIndex(currSets, activeRef.current?.done?.[ex.id] || {});
      const setLike = currSets[idx] || currSets[0] || {};
      if (!setCoachHistoryRef.current[ex.id]) setCoachHistoryRef.current[ex.id] = {};
      // The last set's effort read belongs to that set, not this one
      liveSetResultRef.current = null;
      // The lifter has started: rest talk still playing would bury the counts
      stopCoachSpeech();
      // The plan's own range ("8-12"), not its midpoint, so the coach can coach the range
      const rawPlanReps = cleanText(ex.sets?.[idx]?.reps);
      const shownReps = String(setLike.plannedReps || setLike.reps || "");
      const coachTarget = rawPlanReps && parseRepTarget(rawPlanReps) === shownReps ? rawPlanReps : shownReps;
      // Warm-up button on and no working set yet: counted and kept safe, but no targets or pushes
      const warmup = !!activeRef.current?.warmupMode?.[ex.id] && !workingSetsDone(ex.id);
      warmupSetRef.current = warmup ? ex.id : null;
      liveSetCoachRef.current = createLiveSetCoach({
        exerciseName: ex.name,
        warmup,
        // This lifter's past working sets, so a shallow set isn't called full range
        rangeHistory: getRangeHistory(ex.name, r.rep?.joint || counter.pose?.joint),
        unilateral: isUnilateralExercise(ex.name || ""),
        targetReps: coachTarget,
        mode: coachAudioSettings?.mode || "listen_now",
        // Last set's cue from the form check, said once early in this set
        focusCue: techniqueReviews[ex.id]?.nextSetCue || "",
        history: setCoachHistoryRef.current[ex.id],
        // Last open set of this exercise, and the most reps done today at this weight or more
        lastSet: idx >= 0 && currSets.slice(idx + 1).every((_, j) => !!activeRef.current?.done?.[ex.id]?.[idx + 1 + j]),
        bestReps: currSets.reduce((best, st, i) => {
          if (i === idx || !activeRef.current?.done?.[ex.id]?.[i]) return best;
          if (numberOf(st.completedWeight || st.weight) < numberOf(setLike.weight)) return best;
          return Math.max(best, Math.round(numberOf(st.completedReps || st.reps)));
        }, 0),
      });
      // Feed the held first rep so effort and tempo estimates include it
      if (pendingFirstRepRef.current) onLiveRep(liveSetCoachRef.current, pendingFirstRepRef.current, 1);
      pendingFirstRepRef.current = null;
    }

    if (r.repCounted) {
      setLiveMonitorReps(r.repCount);
      Haptics.selectionAsync().catch(() => {});
      captureRepFrame(ex, r.repCount, r.rep);
      if (r.repCount === 2 && r.rep) {
        pendingTopFrameRef.current = { exerciseId: ex.id, rep: 2, joint: r.rep.joint, angle: r.rep.startAngle };
      }
      // Coach the set as it happens: counts, range targets, depth, tempo, grinding reps
      if (liveSetCoachRef.current && r.rep) {
        const cue = onLiveRep(liveSetCoachRef.current, r.rep, r.repCount);
        if (cue.say) speakInSetCue(cue.say, cue.priority).catch(() => {});
      }
    }
    if (r.repCounted || t - poseUiAtRef.current > 250) {
      poseUiAtRef.current = t;
      setLiveMonitorPhaseLabel(getMovementPhaseLabel(counter));
    }

    // Set end: settled at the start position or walked away after reps
    if (monitorPhaseRef.current === "exercising" && r.repCount > 0 && (r.activity === "resting" || r.activity === "absent")) {
      finishPoseSet();
    }
  };

  // extras.manual: the lifter pressed the button, so one photo now is what they asked for.
  // Otherwise form is only judged from frames taken during the set; no frames, no verdict.
  const captureAndAnalyze = async (exercise, sets, doneMap, extras = {}) => {
    if (videoAnalyzingRef.current[exercise.id]) return;
    if (!photosToAiAllowed(gymMonitorSettings)) {
      // Pressed by hand: show what saying yes means. Otherwise the set's frames just aren't sent
      if (extras.manual) setPhotoConsentOpen(true);
      else takeSetFrames(exercise);
      return;
    }
    const isIpCam = gymMonitorSettings?.cameraSource === "ip_camera";
    const handoff = extras.manual ? null : takeSetFrames(exercise);
    const setFrames = handoff?.frames || [];
    if (!extras.manual && !setFrames.length) return;
    if (extras.manual) {
      if (!isIpCam && (!cameraRef.current || !cameraReady)) return;
      if (isIpCam && !getCamConfig(gymMonitorSettings).baseUrl) return;
    }

    setVideoAnalyzing((prev) => ({ ...prev, [exercise.id]: true }));
    try {
      let photo = null;
      if (extras.manual) {
        photo = await captureFrame({ quality: 0.7, label: "form" });
        if (!photo?.base64) throw new Error("Camera did not return an image.");
      }

      const lastDoneIndex = Math.max(
        ...Object.keys(doneMap || {}).map(Number).filter((n) => doneMap[n])
      );
      const lastSet = sets[isFinite(lastDoneIndex) ? lastDoneIndex : sets.length - 1] || {};
      const faultState = getFaultState(exercise);
      const policy = getPolicyForExercise(exercise, faultState);
      const engineReps = getRepCount(repCounterRef.current);
      const completedReps = extras.completedReps
        || lastSet.completedReps
        || lastSet.liveEngineReps
        || (engineReps > 0 ? engineReps : undefined)
        || lastSet.reps;
      const live = liveSetResultRef.current;
      // Where this set sits, so the debrief can compare and doesn't push "next set" after the last one
      const setNo = Number.isFinite(extras.setIndex) ? extras.setIndex + 1 : (isFinite(lastDoneIndex) ? lastDoneIndex + 1 : null);
      const prevIdx = setNo ? setNo - 2 : -1;
      const prevSet = prevIdx >= 0 && doneMap?.[prevIdx] ? sets[prevIdx] || null : null;
      const prevReview = techniqueReviewsRef.current?.[exercise.id] || null;
      const measured = describeMeasuredSet({
        reps: handoff?.reps || [],
        joint: handoff?.joint || "",
        eccentricFirst: isEccentricFirst(exercise.name),
        rir: live?.exerciseId === exercise.id && Number.isFinite(live?.rir) ? live.rir : null,
      });

      const feedback = await analyzeFormFromImage({
        ...(photo
          ? { base64: photo.base64, mimeType: photo.mimeType || "image/jpeg" }
          : { frames: setFrames.map((f) => ({ base64: f.base64, mimeType: f.mimeType, label: describeFrame(f) })) }),
        measured,
        exerciseName: exercise.name,
        exerciseGroup: exercise.group || "",
        coachingFocus: exercise.coachingFocus || policy?.primaryFocus || "",
        recentIssues: faultState.recentIssues || [],
        faultCounts: faultState.faultCounts || {},
        setData: {
          weight: lastSet.completedWeight || lastSet.weight,
          reps: lastSet.plannedReps || lastSet.reps,
          completedReps,
        },
        setContext: {
          setNo,
          setsTotal: sets.length,
          isLastSet: extras.isLastSet ?? (setNo != null && setNo >= sets.length),
          previousSetReps: prevSet ? prevSet.completedReps || prevSet.reps : null,
          previousSetWeight: prevSet ? prevSet.completedWeight || prevSet.weight : null,
          loadDecision: extras.loadDecision || "",
          previousDebrief: prevReview && !extras.manual
            ? { say: prevReview.spoken || "", fault: prevReview.corrections?.[0] || "", nextSetCue: prevReview.nextSetCue || "" }
            : null,
        },
      });

      // Nobody clearly doing a rep in view: say nothing, record nothing. Twice in a row on the phone
      // usually means the camera can't see the lifter properly: say so once.
      if (feedback.unclear) {
        if (!extras.manual && !isIpCam) {
          unclearStreakRef.current += 1;
          if (unclearStreakRef.current >= 2 && !saidPlacementRef.current && monitorPhaseRef.current !== "exercising") {
            saidPlacementRef.current = true;
            speakFormCue("I couldn't see those reps well enough to judge form. Put the phone 2 to 3 metres away with your whole body in shot").catch(() => {});
          }
        }
        return;
      }
      unclearStreakRef.current = 0;

      const nextFaults = recordFeedbackFaults(exercise, feedback);
      const policyAfter = getPolicyForExercise(exercise, nextFaults);
      const enriched = {
        ...feedback,
        // The cue to carry into the next set is the coach's own, from what it saw
        nextSetCue: feedback.nextSetCue || "",
        tempoNote: feedback.tempoNote || policyAfter?.tempoLabel || policy?.tempoLabel || "",
        escalated: !!policyAfter?.isEscalated,
      };
      setTechniqueReviews((prev) => ({ ...prev, [exercise.id]: enriched }));

      const _cue = enriched.nextSetCue || enriched.corrections?.[0] || "";
      const _state = {
        lastCue: _cue,
        lastAnalysisAt: new Date().toISOString(),
        currentExerciseId: exercise.id,
        currentExerciseName: exercise.name || "",
      };
      saveGymMonitorState(_state).then((s) => {
        if (s) setGymMonitorState((prev) => ({ ...(prev || {}), ..._state }));
      }).catch(() => {});

      // A fault or a safety flag means the set didn't look easy: take back any "add weight" offer.
      // A safety flag also holds the weight on this lift for the rest of the session.
      if (enriched.safetyFlag || (enriched.corrections || []).filter(Boolean).length) {
        setLoadOffer((prev) => (prev?.exerciseId === exercise.id ? null : prev));
      }
      let holdLine = "";
      if (enriched.safetyFlag) {
        safetyHoldRef.current.add(exercise.id);
        // If this set already raised the weight for the next one, put it back: the hold has to mean it
        const heldKg = firstNumber(lastSet.completedWeight || lastSet.weight);
        holdLine = heldKg > 0 ? `Stay at ${heldKg} kilos.` : "Hold the weight there for now.";
        if (heldKg > 0) {
          const curr = activeRef.current || active;
          const doneNow = curr?.done?.[exercise.id] || {};
          const nowSets = getDisplaySets(curr, exercise);
          let reverted = false;
          const held = nowSets.map((st, i) => {
            if (doneNow[i] || cleanText(st.weightSource) === "user" || firstNumber(st.weight) <= heldKg) return st;
            reverted = true;
            return { ...st, weight: String(heldKg) };
          });
          if (reverted) {
            await patchActive((prev) => ({
              ...prev,
              sessionEdits: {
                ...(prev.sessionEdits || {}),
                [exercise.id]: { ...(prev.sessionEdits?.[exercise.id] || {}), sets: held },
              },
            }));
          }
        }
      }

      // Remembered for next session's form focus
      rememberTrainerEvent({
        type: "set_observation",
        workoutTitle: activeRef.current?.title || activeRef.current?.session?.label || "",
        exerciseName: exercise.name,
        setIndex: setNo ? setNo - 1 : 0,
        weight: lastSet.completedWeight || lastSet.weight,
        reps: completedReps,
        formScore: enriched.score || 0,
        cue: (enriched.corrections || []).filter(Boolean).length ? enriched.nextSetCue || "" : "",
        correction: enriched.corrections?.[0] || "",
        source: "live_form_check",
      }).catch(() => {});

      // A slow reply can land after the next set has started: don't talk over it. (After the last set
      // the screen has already moved to the next exercise, and that set's debrief still matters.)
      const stillResting = monitorPhaseRef.current !== "exercising";
      const debrief = enriched.spoken || _cue;
      if (debrief && gymMonitorSettings?.enabled && !finishingRef.current && !sessionOverRef.current && stillResting) {
        // The hold goes first so it can't be the part that gets cut off
        if (enriched.safetyFlag) speakSafetyDebrief(`${holdLine} ${String(debrief).trim()}`).catch(() => {});
        else speakFormCue(debrief).catch(() => {});
      }
    } catch (e) {
      // Silent fail — camera may not be ready or frame was unusable
    } finally {
      setVideoAnalyzing((prev) => ({ ...prev, [exercise.id]: false }));
    }
  };

  // Keep recordAndAnalyze for the rest-modal manual flow (video)
  const recordAndAnalyze = async (exercise, sets, doneMap) => {
    if (!photosToAiAllowed(gymMonitorSettings)) {
      setPhotoConsentOpen(true);
      return;
    }
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Camera access needed", "Allow camera access in Settings to record your technique.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: "videos",
      videoMaxDuration: 20,
      allowsEditing: false,
      quality: 0.4,
    });
    if (result.canceled) return;
    const asset = result.assets?.[0];
    const uri = asset?.uri;
    if (!uri) return;
    if ((asset?.fileSize || 0) > 15 * 1024 * 1024) {
      Alert.alert("Clip too large", "Keep clips under 15 seconds.");
      return;
    }
    setVideoAnalyzing((prev) => ({ ...prev, [exercise.id]: true }));
    try {
      const base64 = await videoUriToBase64(uri);
      const lastDoneIndex = Math.max(...Object.keys(doneMap || {}).map(Number).filter((n) => doneMap[n]));
      const lastSet = sets[isFinite(lastDoneIndex) ? lastDoneIndex : sets.length - 1] || {};
      const faultState = getFaultState(exercise);
      const policy = getPolicyForExercise(exercise, faultState);
      const feedback = await analyzeFormFromVideo({
        base64,
        mimeType: asset?.mimeType || "video/mp4",
        exerciseName: exercise.name,
        exerciseGroup: exercise.group || "",
        coachingFocus: exercise.coachingFocus || policy?.primaryFocus || "",
        recentIssues: faultState.recentIssues || [],
        faultCounts: faultState.faultCounts || {},
        setData: { weight: lastSet.weight, reps: lastSet.reps },
      });
      const nextFaults = recordFeedbackFaults(exercise, feedback);
      const policyAfter = getPolicyForExercise(exercise, nextFaults);
      const enriched = {
        ...feedback,
        nextSetCue: feedback.nextSetCue
          || policyAfter?.nextSetRecommendation
          || policy?.nextSetRecommendation
          || "",
        tempoNote: feedback.tempoNote || policyAfter?.tempoLabel || policy?.tempoLabel || "",
        escalated: !!policyAfter?.isEscalated,
      };
      setTechniqueReviews((prev) => ({ ...prev, [exercise.id]: enriched }));
      const _cue = enriched.nextSetCue || enriched.corrections?.[0] || enriched.overall || "";
      saveGymMonitorState({ lastCue: _cue, lastAnalysisAt: new Date().toISOString() }).catch(() => {});
      if (_cue && gymMonitorSettings?.enabled) speakFormCue(_cue).catch(() => {});
    } catch (e) {
      Alert.alert("Analysis failed", e?.message || "Could not analyze clip.");
    } finally {
      setVideoAnalyzing((prev) => ({ ...prev, [exercise.id]: false }));
    }
  };

  const startReplaceExercise = (exerciseId) => {
    setReplaceTargetId(exerciseId);
    setPickerMode("replace");
    setPickerVisible(true);
  };

  const aiSummary = useMemo(() => {
    const exercises = active?.session?.exercises || [];
    const completedSets = Object.values(active?.done || {}).reduce(
      (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
      0
    );
    const focusEx = currentExerciseRef.current
      || exercises.find((ex) => {
        const sets = getDisplaySets(active, ex);
        const done = Object.values(active?.done?.[ex.id] || {}).filter(Boolean).length;
        return done < sets.length;
      })
      || null;
    let ruleLine = "";
    if (focusEx) {
      try {
        const faultState = sessionFaults[focusEx.id] || { recentIssues: [], faultCounts: {} };
        const policy = getPolicyForExercise(focusEx, faultState);
        if (policy) {
          ruleLine = [
            `Current lift coaching: ${policy.label} · tempo ${policy.tempoLabel}`,
            `Focus: ${policy.liveCue || policy.primaryFocus}`,
            policy.lastIssue ? `Last issue: ${policy.lastIssue}` : "",
            policy.nextSetRecommendation ? `Next set: ${policy.nextSetRecommendation}` : "",
          ].filter(Boolean).join(" | ");
        }
      } catch {
        ruleLine = "";
      }
    }

    return [
      `Active workout: ${active?.session?.label || active?.title || "Workout"}`,
      `Exercises: ${exercises.map((ex) => ex.name).join(", ") || "None"}`,
      `Completed sets: ${completedSets}`,
      `Elapsed: ${formatSeconds(active?.ui?.sessionTimer?.elapsed || 0)}`,
      `Distance: ${(distanceM / 1000).toFixed(2)} km`,
      `Rest timer: ${restRemaining > 0 ? formatSeconds(restRemaining) : "Ready"}`,
      ruleLine,
      notes ? `Session notes: ${notes}` : "",
      recentReviewSummary ? `Recent review context: ${recentReviewSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }, [active, distanceM, notes, restRemaining, recentReviewSummary, sessionFaults]);

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={{ color: MUTED }}>Loading active workout...</Text>
      </View>
    );
  }

  if (!active) {
    // Finishing clears the active workout, so the summary has to show from here
    if (completionData) {
      return (
        <View style={styles.center}>
          <WorkoutCompleteModal
            data={completionData}
            onDone={() => { setCompletionData(null); onExit?.(); }}
          />
        </View>
      );
    }
    return (
      <View style={styles.center}>
        <Text style={{ color: MUTED }}>No active workout found.</Text>
        <TouchableOpacity style={styles.btn} onPress={onExit}>
          <Text style={styles.btnText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const exercises = active.session?.exercises || [];
  const elapsed = active.ui?.sessionTimer?.elapsed || 0;
  const completedSets = Object.values(active.done || {}).reduce(
    (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
    0
  );
  const totalTargetSets = exercises.reduce((sum, exercise) => sum + getDisplaySets(active, exercise).length, 0);
  const currentExerciseIndexRaw = findCurrentExerciseIndex(active);
  const currentExerciseIndex = currentExerciseIndexRaw >= 0 ? currentExerciseIndexRaw : Math.max(0, exercises.length - 1);
  const currentExercise = exercises[currentExerciseIndex] || null;
  currentExerciseRef.current = currentExercise;
  const nextExercise = findNextOpenExercise(active, currentExercise?.id);
  const completionRatio = totalTargetSets > 0 ? completedSets / totalTargetSets : 0;
  const currentSnapshot = currentExercise ? snapshots[cleanText(currentExercise.name).toLowerCase()] : null;
  const currentSuggestion = currentExercise ? suggestFromSnapshot(currentSnapshot, planGoal) : null;
  const currentCoach = currentExercise ? getCoachForExercise(currentExercise.id) : null;
  const currentCoachCta = currentCoach ? getCoachActionButtonLabel(currentCoach.action) : "";
  const syncTone = getSyncTone(syncStatus, { muted: theme.muted, accent: theme.accent });
  const heroInsightText = currentCoach?.message || currentSuggestion?.note || (currentExercise
    ? `Live coaching is ready for ${currentExercise.name}. Open it below for progression help, swaps, and form review.`
    : "Kirox is ready to guide the next best move in this session.");

  const restExercise = (active.session?.exercises || []).find((ex) => ex.id === activeRestExerciseId);
  const restCoach = coachAdvice?.[activeRestExerciseId] || null;
  const restProgress = restTotal > 0 ? Math.max(0, restRemaining / restTotal) : 0;
  const dismissRestModal = () => {
    if (restStartedAtRef.current) {
      lastActualRestSecondsRef.current = Math.max(
        1,
        Math.round((Date.now() - restStartedAtRef.current) / 1000)
      );
    }
    restEndsAtRef.current = null;
    restStartedAtRef.current = null;
    setRestModalVisible(false);
    setRestRemaining(0);
    setActiveRestExerciseId("");
    setRestChatHistory([]);
    setRestAskText("");
    // Clear persisted rest so a later remount doesn't reopen a finished timer
    patchActive((prev) => {
      if (!prev) return prev;
      const timers = { ...(prev.ui?.timers || {}) };
      delete timers.rest;
      return { ...prev, ui: { ...(prev.ui || {}), timers } };
    }).catch(() => {});
    if (gymMonitorSettings?.enabled) {
      saveGymMonitorState({ status: "watching" }).then((s) => {
        if (s) setGymMonitorState((p) => ({ ...(p || {}), status: "watching" }));
      }).catch(() => {});
    }
  };

  dismissRestModalRef.current = dismissRestModal;

  const handleRestAsk = async () => {
    const text = restAskText.trim();
    if (!text || restAsking) return;
    const userMsg = { role: "user", text };
    const nextHistory = [...restChatHistory, userMsg];
    setRestChatHistory(nextHistory);
    setRestAskText("");
    setRestAsking(true);
    try {
      const exName = restExercise?.name || "current exercise";
      const coachMsg = restCoach?.message || "";
      // The sets so far, so "should I go heavier?" can be answered from what was actually lifted
      const restSets = restExercise ? getDisplaySets(activeRef.current || active, restExercise) : [];
      const restDone = (activeRef.current || active)?.done?.[restExercise?.id] || {};
      const setLines = restSets.map((st, i) => {
        const w = st.completedWeight ?? st.weight;
        const r = st.completedReps ?? st.reps;
        return `Set ${i + 1}: ${restDone[i] ? "done" : "planned"} ${r || "?"} reps at ${w || "?"} kg${Number(st.rpe) > 0 ? `, RPE ${st.rpe}` : ""}`;
      });
      const review = restExercise ? techniqueReviews?.[restExercise.id] : null;
      const summary = [
        `Exercise: ${exName} (${restExercise?.group || ""})`,
        `Rest remaining: ${restRemaining}s of ${restTotal}s`,
        ...setLines,
        review?.nextSetCue || review?.corrections?.[0] ? `Last form note: ${review.nextSetCue || review.corrections[0]}` : "",
        coachMsg ? `Coach note: ${coachMsg}` : "",
        `Session: ${active.session?.label || ""}`,
      ].filter(Boolean).join("\n");
      const reply = await askCoach(nextHistory, "active_workout", summary);
      // This chat can't carry out app actions; don't show their raw markers as text
      const { displayText } = parseAIResponse(reply);
      setRestChatHistory(prev => [...prev, { role: "model", text: displayText || reply }]);
      setTimeout(() => restChatScrollRef.current?.scrollToEnd({ animated: true }), 100);
    } catch {
      setRestChatHistory(prev => [...prev, { role: "model", text: "Couldn't reach the coach right now. Try again." }]);
    }
    setRestAsking(false);
  };

  const handleAIExerciseSubstitution = async (action = {}) => {
    const targetName = cleanText(action.exerciseName || action.currentExercise || "").toLowerCase();
    const targetExercise =
      exercises.find((exercise) => cleanText(exercise?.name).toLowerCase() === targetName) ||
      currentExercise ||
      exercises[0] ||
      null;

    if (!targetExercise?.id) {
      return "I could not identify which exercise to swap in this session.";
    }

    const alternatives = Array.isArray(action.alternatives) ? action.alternatives.filter(Boolean) : [];
    const reason = cleanText(action.reason, "Kirox recommends a safer or more practical substitute right now.");

    const suggestedMatch = alternatives
      .map((name) => {
        const wanted = cleanText(name).toLowerCase();
        return libraryExercises.find((item) => {
          const itemName = cleanText(item?.name).toLowerCase();
          return itemName === wanted || itemName.includes(wanted) || wanted.includes(itemName);
        });
      })
      .find(Boolean);

    if (suggestedMatch) {
      Alert.alert(
        "Swap exercise?",
        `${reason}\n\nSuggested replacement: ${suggestedMatch.name}`,
        [
          { text: "Keep current", style: "cancel" },
          {
            text: "Choose other",
            onPress: () => startReplaceExercise(targetExercise.id),
          },
          {
            text: `Use ${suggestedMatch.name}`,
            onPress: async () => {
              await addOrReplaceExercise(suggestedMatch, {
                mode: "replace",
                replaceTargetId: targetExercise.id,
              });
            },
          },
        ]
      );

      return `✓ Swap ready for ${targetExercise.name}. Suggested option: ${suggestedMatch.name}.`;
    }

    startReplaceExercise(targetExercise.id);
    Alert.alert(
      "Choose a substitute",
      `${reason}${alternatives.length ? `\n\nGood options: ${alternatives.join(", ")}` : ""}`
    );
    return `✓ Opened the exercise picker to replace ${targetExercise.name}.`;
  };

  return (
    <SafeAreaView style={styles.container}>

      <Modal visible={restModalVisible} transparent animationType="slide" onRequestClose={dismissRestModal}>
        <KeyboardAvoidingView
          style={styles.restModalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={styles.restModalSheet}>
            <View style={styles.restModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.restModalExName}>{restExercise?.name || "Rest"}</Text>
                <Text style={styles.restModalSubtitle}>Set complete — recover</Text>
              </View>
              <TouchableOpacity onPress={() => setSoundEnabled((p) => !p)} style={styles.soundBtn}>
                <Text style={styles.soundBtnText}>{soundEnabled ? "🔔" : "🔕"}</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.restModalBarTrack}>
              <View style={[styles.restModalBarFill, {
                width: `${restProgress * 100}%`,
                backgroundColor: restRemaining <= 10 ? RED : PRIMARY,
              }]} />
            </View>

            <Text style={[
              styles.restModalTimer,
              restRemaining <= 10 && restRemaining > 0 && { color: RED },
              restRemaining <= 0 && { color: GREEN },
            ]}>
              {restRemaining > 0 ? formatSeconds(restRemaining) : "Go!"}
            </Text>

            <View style={styles.restModalControls}>
              <TouchableOpacity style={styles.restModalBtn} onPress={() => {
                if (restEndsAtRef.current) restEndsAtRef.current = Math.max(Date.now(), restEndsAtRef.current - 15000);
                setRestRemaining((p) => Math.max(0, p - 15));
              }}>
                <Text style={styles.restModalBtnText}>−15s</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.restModalBtn} onPress={() => {
                if (restRemaining <= 0) {
                  // The countdown already stopped at "Go!", so start a fresh 15 s one
                  restEndsAtRef.current = Date.now() + 15000;
                  setRestRemaining(15);
                  setRestToken((n) => n + 1);
                  return;
                }
                if (restEndsAtRef.current) restEndsAtRef.current = restEndsAtRef.current + 15000;
                setRestRemaining((p) => p + 15);
              }}>
                <Text style={styles.restModalBtnText}>+15s</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.restModalBtn, { borderColor: AMBER + "66" }]} onPress={dismissRestModal}>
                <Text style={[styles.restModalBtnText, { color: AMBER }]}>Skip</Text>
              </TouchableOpacity>
            </View>

            {/* Offered increase: bar speed said it was easy, the lifter decides */}
            {!!loadOffer && loadOffer.exerciseId === activeRestExerciseId && (
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                <TouchableOpacity
                  style={[styles.restModalBtn, { flex: 2, borderColor: GREEN + "88", backgroundColor: GREEN + "15" }]}
                  onPress={acceptLoadOffer}
                >
                  <Text style={[styles.restModalBtnText, { color: GREEN }]}>Add {loadOffer.deltaKg} kg</Text>
                  <Text style={{ color: MUTED, fontSize: 10, textAlign: "center", marginTop: 2 }}>it was still moving fast</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.restModalBtn, { flex: 1 }]} onPress={() => setLoadOffer(null)}>
                  <Text style={styles.restModalBtnText}>Keep weight</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Manual drop set / superset buttons */}
            {!!restExercise && (() => {
              const sets = getDisplaySets(active, restExercise);
              const lastSet = sets[activeRestSetIndex] || sets[sets.length - 1];
              const rawWeight = Number(lastSet?.weight || 0);
              if (!rawWeight) return null;
              const dropWeight = Math.round(rawWeight * 0.8 / 2.5) * 2.5 || Math.round(rawWeight * 0.8);
              const dropReps = lastSet?.reps || "10";
              return (
                <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                  <TouchableOpacity
                    style={[styles.restModalBtn, { flex: 1, borderColor: AMBER + "88" }]}
                    onPress={() => addCoachSet(restExercise, dropWeight, dropReps, 'drop')}
                  >
                    <Text style={[styles.restModalBtnText, { color: AMBER }]}>🔻 Drop Set</Text>
                    <Text style={{ color: MUTED, fontSize: 10, textAlign: "center", marginTop: 2 }}>{dropWeight}kg × {dropReps}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.restModalBtn, { flex: 1, borderColor: GREEN + "88" }]}
                    onPress={async () => {
                      await updateSetField(restExercise, activeRestSetIndex, 'type', 'superset');
                      dismissRestModal();
                    }}
                  >
                    <Text style={[styles.restModalBtnText, { color: GREEN }]}>⚡ Superset</Text>
                    <Text style={{ color: MUTED, fontSize: 10, textAlign: "center", marginTop: 2 }}>skip rest now</Text>
                  </TouchableOpacity>
                </View>
              );
            })()}

            {/* AI live coaching card */}
            {(() => {
              const aiKey = `${activeRestExerciseId}_${activeRestSetIndex}`;
              const aiResult = aiSetCoach[aiKey];
              const aiLoading = !!aiSetLoading[aiKey];
              if (!aiLoading && !aiResult?.feedback && !restCoach) return null;
              return (
                <View style={styles.aiCoachCard}>
                  {aiLoading ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <ActivityIndicator size="small" color={PRIMARY} />
                      <Text style={{ color: MUTED, fontSize: 13, fontWeight: "700" }}>Kirox is reading your set…</Text>
                    </View>
                  ) : aiResult?.feedback ? (
                    <>
                      {!!(aiResult.tempoLabel || restExercise) && (() => {
                        const faultState = restExercise ? getFaultState(restExercise) : null;
                        const policy = restExercise ? getPolicyForExercise(restExercise, faultState) : null;
                        const tempo = aiResult.tempoLabel || policy?.tempoLabel || "";
                        const lastIssue = aiResult.lastIssue || policy?.lastIssue || "";
                        if (!tempo && !lastIssue && !aiResult.escalated) return null;
                        return (
                          <View style={{ marginBottom: 10, gap: 6 }}>
                            {!!tempo && (
                              <Text style={{ color: MUTED, fontSize: 12, fontWeight: "800" }}>
                                Tempo · {tempo}
                              </Text>
                            )}
                            {!!lastIssue && (
                              <Text style={{ color: AMBER, fontSize: 12, fontWeight: "800" }} numberOfLines={2}>
                                Last issue · {lastIssue}
                              </Text>
                            )}
                            {!!aiResult.escalated && (
                              <Text style={{ color: AMBER, fontSize: 11, fontWeight: "900" }}>
                                Repeat fault — coaching tightened for this lift
                              </Text>
                            )}
                          </View>
                        );
                      })()}
                      {!!aiResult.formCue && (
                        <View style={styles.formCueBlock}>
                          <Text style={styles.formCueLabel}>NEXT SET — FOCUS ON</Text>
                          <Text style={styles.formCueTip}>{aiResult.formCue}</Text>
                        </View>
                      )}
                      {!!restExercise && !!(aiResult.formCue || aiResult.escalated || aiResult.lastIssue) && (
                        <TouchableOpacity
                          style={{
                            marginTop: 10,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: GREEN + "55",
                            backgroundColor: GREEN + "15",
                            paddingVertical: 11,
                            alignItems: "center",
                          }}
                          onPress={() => clearFormFocusForExercise(restExercise)}
                          activeOpacity={0.85}
                        >
                          <Text style={{ color: GREEN, fontSize: 12, fontWeight: "900" }}>
                            Form looked fine — clear focus
                          </Text>
                        </TouchableOpacity>
                      )}
                      <Text style={[styles.aiCoachLabel, { marginTop: aiResult.formCue ? 12 : 0 }]}>KIROX</Text>
                      <Text style={styles.aiCoachFeedback}>{aiResult.feedback}</Text>
                      {!!aiResult.note && (
                        <Text style={styles.aiCoachNote}>{aiResult.note}</Text>
                      )}
                      {!!aiResult.supersetSuggestion && (
                        <Text style={[styles.aiCoachNote, { color: AMBER }]}>{aiResult.supersetSuggestion}</Text>
                      )}
                      {(aiResult.nextWeight != null || aiResult.nextReps != null) && (
                        <TouchableOpacity
                          style={styles.aiApplyBtn}
                          onPress={() => applyAiSuggestion(aiResult.nextWeight, aiResult.nextReps)}
                        >
                          <Text style={styles.aiApplyBtnText}>
                            Apply next set:{" "}
                            {[
                              aiResult.nextWeight != null ? `${aiResult.nextWeight}kg` : null,
                              aiResult.nextReps != null ? `× ${aiResult.nextReps}` : null,
                            ].filter(Boolean).join(" ")}
                          </Text>
                        </TouchableOpacity>
                      )}
                      {!!aiResult.recoveryNote && (
                        <Text style={[styles.aiCoachNote, { color: PRIMARY, marginTop: 6 }]}>
                          💡 {aiResult.recoveryNote}
                        </Text>
                      )}

                      {/* Ease of use: quick weight adjust for current set */}
                      <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                        {[-5, -2.5, 2.5, 5].map((delta) => (
                          <TouchableOpacity
                            key={delta}
                            style={[styles.aiModifyBtn, { flex: 1 }]}
                            onPress={async () => {
                              if (!restExercise?.id) return;
                              const setIndex = activeRestSetIndex || 0;
                              const baseSets = getDisplaySets(activeRef.current || active, restExercise);
                              const currentW = parseFloat(baseSets?.[setIndex]?.weight || 0) || 0;
                              const newW = Math.max(0, Math.round((currentW + delta) / 2.5) * 2.5);
                              const nextSets = (baseSets || []).map((setLike, idx) =>
                                idx === setIndex ? { ...setLike, weight: String(newW) } : setLike
                              );
                              await patchActive((prev) => {
                                return {
                                  ...prev,
                                  sessionEdits: {
                                    ...(prev.sessionEdits || {}),
                                    [restExercise.id]: {
                                      ...(prev.sessionEdits?.[restExercise.id] || {}),
                                      sets: nextSets,
                                    },
                                  },
                                };
                              });
                            }}
                          >
                            <Text style={styles.aiModifyBtnText}>{delta > 0 ? "+" : ""}{delta}kg</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      {!!aiResult.addSet && (
                        <TouchableOpacity
                          style={[styles.aiModifyBtn, { borderColor: GREEN + "66", backgroundColor: GREEN + "15" }]}
                          onPress={() => addCoachSet(restExercise, aiResult.addSet.weight, aiResult.addSet.reps)}
                        >
                          <Text style={[styles.aiModifyBtnText, { color: GREEN }]}>
                            ➕  Add set — {aiResult.addSet.weight}kg × {aiResult.addSet.reps} reps
                          </Text>
                        </TouchableOpacity>
                      )}
                      {!!aiResult.dropset && (
                        <TouchableOpacity
                          style={[styles.aiModifyBtn, { borderColor: AMBER + "66", backgroundColor: AMBER + "15" }]}
                          onPress={() => addCoachSet(restExercise, aiResult.dropset.weight, aiResult.dropset.reps)}
                        >
                          <Text style={[styles.aiModifyBtnText, { color: AMBER }]}>
                            🔻  Drop set — {aiResult.dropset.weight}kg × {aiResult.dropset.reps} reps
                          </Text>
                        </TouchableOpacity>
                      )}
                    </>
                  ) : restCoach ? (
                    <CoachPanel coach={restCoach} />
                  ) : null}
                </View>
              );
            })()}

            {/* Record button — always visible during rest */}
            {!!restExercise && (
              <TouchableOpacity
                style={styles.recordRestBtn}
                onPress={() => recordAndAnalyze(
                  restExercise,
                  getDisplaySets(active, restExercise),
                  active.done?.[restExercise.id] || {}
                )}
                disabled={!!videoAnalyzing[restExercise.id]}
              >
                <Text style={styles.recordRestBtnText}>
                  {videoAnalyzing[restExercise.id] ? "Reviewing clip…" : "📹  Record set — get form feedback (up to 90s)"}
                </Text>
              </TouchableOpacity>
            )}

            {/* Technique review result — shown inline so user doesn't need to dismiss modal */}
            {(() => {
              const review = restExercise ? techniqueReviews[restExercise.id] : null;
              if (!review) return null;
              const scoreColor = review.score >= 8 ? GREEN : review.score >= 6 ? AMBER : RED;
              return (
                <View style={[styles.aiCoachCard, { borderColor: scoreColor + "55", marginTop: 10 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <Text style={[styles.aiCoachLabel, { color: scoreColor }]}>
                      {review.fromFrames ? `FORM · FROM ${review.fromFrames} FRAMES MID-SET` : "FORM REVIEW"}
                    </Text>
                    <View style={[styles.techniqueScoreBadge, { backgroundColor: scoreColor + "22", borderColor: scoreColor + "66" }]}>
                      <Text style={[styles.techniqueScore, { color: scoreColor }]}>{review.score}/10</Text>
                    </View>
                  </View>
                  <Text style={styles.aiCoachFeedback}>{review.spoken || review.overall}</Text>
                  {!!review.spoken && !!review.overall && review.overall !== review.spoken && (
                    <Text style={{ color: MUTED, fontSize: 12, marginTop: 6 }}>Seen: {review.overall}</Text>
                  )}
                  {review.corrections.length > 0 && (
                    <View style={{ marginTop: 8 }}>
                      {review.corrections.map((c, i) => (
                        <Text key={i} style={[styles.aiCoachNote, { color: AMBER }]}>→ {c}</Text>
                      ))}
                    </View>
                  )}
                  {!!review.tempoNote && (
                    <Text style={{ color: MUTED, fontSize: 12, fontWeight: "800", marginTop: 8 }}>
                      Tempo · {review.tempoNote}
                    </Text>
                  )}
                  {!!review.nextSetCue && (
                    <View style={[styles.formCueBlock, { marginTop: 10 }]}>
                      <Text style={styles.formCueLabel}>NEXT SET — FOCUS ON</Text>
                      <Text style={styles.formCueTip}>{review.nextSetCue}</Text>
                    </View>
                  )}
                  {!!review.escalated && (
                    <Text style={{ color: AMBER, fontSize: 11, fontWeight: "900", marginTop: 8 }}>
                      Repeat fault — coaching tightened for this lift
                    </Text>
                  )}
                  {review.safetyFlag && (
                    <Text style={[styles.techniqueSafetyFlag, { marginTop: 8 }]}>⚠ Safety concern noted</Text>
                  )}
                </View>
              );
            })()}

            <View style={styles.restChatSection}>
              {restChatHistory.length > 0 && (
                <ScrollView
                  ref={restChatScrollRef}
                  style={styles.restChatScroll}
                  onContentSizeChange={() => restChatScrollRef.current?.scrollToEnd({ animated: false })}
                  keyboardShouldPersistTaps="handled"
                >
                  {restChatHistory.map((msg, i) => (
                    <View
                      key={i}
                      style={[
                        styles.restChatBubble,
                        msg.role === "user" ? styles.restChatUser : styles.restChatModel,
                      ]}
                    >
                      <Text style={styles.restChatText}>{msg.text}</Text>
                    </View>
                  ))}
                </ScrollView>
              )}

              <View style={styles.restChatInputRow}>
                <TextInput
                  style={styles.restChatInput}
                  value={restAskText}
                  onChangeText={setRestAskText}
                  placeholder="Ask Kirox anything…"
                  placeholderTextColor={MUTED}
                  returnKeyType="send"
                  onSubmitEditing={handleRestAsk}
                  editable={!restAsking}
                  multiline={false}
                />
                <TouchableOpacity
                  style={[styles.restChatSend, restAsking && { opacity: 0.5 }]}
                  onPress={handleRestAsk}
                  disabled={restAsking}
                >
                  <Text style={styles.restChatSendText}>{restAsking ? "…" : "↑"}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ExercisePicker
        visible={pickerVisible}
        mode={pickerMode}
        onClose={() => {
          setPickerVisible(false);
          setPickerMode("add");
          setReplaceTargetId("");
        }}
        onPick={addOrReplaceExercise}
      />

      <View style={styles.header}>
        <TouchableOpacity onPress={leaveWorkout} style={styles.headerBtn}>
          <Text style={styles.headerBtnText}>Back</Text>
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={styles.title}>{active.session?.label || "Workout"}</Text>
          <Text style={styles.subTitle}>
            {exercises.length} exercises  ·  {completedSets} sets done
          </Text>
        </View>

        <TouchableOpacity
          onPress={finishSession}
          style={[styles.finishMiniBtn, finishing && { opacity: 0.7 }]}
          disabled={finishing}
        >
          <Text style={styles.finishMiniText}>{finishing ? "Saving..." : "Finish"}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {active.readinessAdjust?.level && !active.readinessAdjust.restored && !active.readinessAdjust.dismissed ? (
          <View style={{ marginBottom: 12, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: theme.orange + "66", backgroundColor: theme.orange + "14" }}>
            <Text style={{ color: theme.orange, fontSize: 11, fontWeight: "900", letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 6 }}>Coach adjusted today</Text>
            <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{active.readinessAdjust.message}</Text>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
              <TouchableOpacity onPress={handleDismissReadiness} style={{ flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: "center", backgroundColor: theme.orange }}>
                <Text style={{ color: "#fff", fontWeight: "900" }}>Sounds good</Text>
              </TouchableOpacity>
              {active.readinessAdjust.original && completedSets === 0 ? (
                <TouchableOpacity onPress={handleTrainAsPlanned} style={{ flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: theme.orange + "66" }}>
                  <Text style={{ color: theme.orange, fontWeight: "900" }}>Train as planned</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : null}
        <View style={styles.heroCard}>
          <Text style={styles.timer}>{formatSeconds(elapsed)}</Text>

          <View style={styles.focusCard}>
            <View style={styles.focusTopRow}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.focusEyebrow}>Current exercise</Text>
                <Text style={styles.focusTitle}>{currentExercise?.name || "Workout in progress"}</Text>
                <Text style={styles.focusMeta}>
                  {currentExercise ? `Exercise ${currentExerciseIndex + 1} of ${exercises.length}` : `${exercises.length} exercises`}
                  {nextExercise ? `  ·  Next: ${nextExercise.name}` : "  ·  Finish strong"}
                </Text>
              </View>
              <View style={styles.focusPercentPill}>
                <Text style={styles.focusPercentText}>{Math.round(completionRatio * 100)}%</Text>
              </View>
            </View>

            <View style={styles.focusProgressTrack}>
              <View
                style={[
                  styles.focusProgressFill,
                  { width: `${Math.max(0, Math.min(100, completionRatio * 100))}%` },
                ]}
              />
            </View>
          </View>

          <View style={styles.heroStats}>
            <View style={styles.heroPill}>
              <Text style={styles.heroPillLabel}>Exercises</Text>
              <Text style={styles.heroPillValue}>{exercises.length}</Text>
            </View>
            <View style={styles.heroPill}>
              <Text style={styles.heroPillLabel}>Sets done</Text>
              <Text style={styles.heroPillValue}>{completedSets}</Text>
            </View>
            <View style={styles.heroPill}>
              <Text style={styles.heroPillLabel}>Rest</Text>
              <Text style={[styles.heroPillValue, restRemaining > 0 && { color: AMBER }]}>
                {restRemaining > 0 ? formatSeconds(restRemaining) : "Ready"}
              </Text>
            </View>
          </View>

          <View style={styles.heroInsightCard}>
            <Text style={styles.heroInsightLabel}>Kirox focus</Text>
            <Text style={styles.heroInsightText}>{heroInsightText}</Text>
            <View style={styles.heroInsightFooter}>
              {currentExercise ? (
                <Text style={[styles.heroInsightMeta, { flex: 1 }]}>Current: {currentExercise.name}{nextExercise ? `  ·  Next: ${nextExercise.name}` : ""}</Text>
              ) : <View style={{ flex: 1 }} />}
              <View style={[styles.syncMiniPill, { borderColor: syncTone.color + "44", backgroundColor: syncTone.bg }]}>
                <View style={[styles.syncMiniDot, { backgroundColor: syncTone.color }]} />
                <Text style={[styles.syncMiniText, { color: syncTone.color }]}>{syncTone.label}</Text>
              </View>
            </View>
          </View>

          {currentExercise ? (
            <View style={styles.heroSkipRow}>
              <TouchableOpacity style={[styles.actionChip, { flex: 1 }]} onPress={() => skipExercise(currentExercise.id)}>
                <Text style={styles.actionChipText}>Skip exercise</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionChipPrimary, { flex: 1 }]} onPress={() => startReplaceExercise(currentExercise.id)}>
                <Text style={styles.actionChipPrimaryText}>Swap exercise</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={styles.heroActionRow}>
            {currentExercise && currentCoachCta ? (
              <TouchableOpacity
                style={styles.heroCoachBtn}
                onPress={() => applyCoachAction(currentExercise, currentCoach, currentCoach?.action)}
                activeOpacity={0.85}
              >
                <Text style={styles.heroCoachBtnText}>{currentCoachCta}</Text>
              </TouchableOpacity>
            ) : null}
            <AskKirox
              context="active_workout"
              appSummary={aiSummary}
              triggerLabel="Live coach"
              actionHandlers={{ onSubstituteExercise: handleAIExerciseSubstitution }}
            />
          </View>
        </View>

        {/* ── Kirox Gym Monitor Panel ───────────────────────────────────── */}
        <GymMonitorPanel
          theme={theme}
          gymMonitorSettings={gymMonitorSettings}
          setGymMonitorSettings={setGymMonitorSettings}
          gymMonitorState={gymMonitorState}
          setGymMonitorState={setGymMonitorState}
          coachAudioSettings={coachAudioSettings}
          setCoachAudioSettings={setCoachAudioSettings}
          currentExerciseName={currentExercise?.name || ""}
          restRemaining={restRemaining}
          open={monitorPanelOpen}
          onToggleOpen={() => setMonitorPanelOpen((p) => !p)}
          cameraRef={cameraRef}
          cameraReady={cameraReady}
          setCameraReady={setCameraReady}
          cameraPermission={cameraPermission}
          requestCameraPermission={requestCameraPermission}
          isAnalyzing={currentExercise ? !!videoAnalyzing[currentExercise.id] : false}
          latestReview={currentExercise ? (techniqueReviews[currentExercise.id] || null) : null}
          monitorPhase={monitorPhase}
          autoRestActive={autoRestActive}
          autoRestRemaining={autoRestRemaining}
          liveReps={liveMonitorReps}
          livePhaseLabel={liveMonitorPhaseLabel}
          onPose={onPoseFrameRef.current}
          poseStatus={poseStatus}
          onPoseStatus={handlePoseStatus}
          poseSetSummary={poseSetSummary}
          cameraLoad={cameraLoad}
          onConfirmCameraLoad={confirmCameraLoad}
          onDismissCameraLoad={dismissCameraLoad}
          onReviewPhotoConsent={() => setPhotoConsentOpen(true)}
          onSnapshotNow={currentExercise ? () => {
            const sets = getDisplaySets(active, currentExercise);
            const doneMap = active.done?.[currentExercise.id] || {};
            captureAndAnalyze(currentExercise, sets, doneMap, { manual: true });
          } : null}
          sessionExercises={exercises.map(e => ({ id: e.id, name: e.name }))}
          onExerciseSwitch={handleCameraExerciseSwitch}
        />
        <PhotoConsentModal
          visible={photoConsentOpen}
          theme={theme}
          isIpCamera={gymMonitorSettings?.cameraSource === "ip_camera"}
          onAllow={() => answerPhotoConsent(true)}
          onDecline={() => answerPhotoConsent(false)}
        />

        {exercises.map((exercise, exIndex) => {
          const sets = getDisplaySets(active, exercise);
          const doneMap = active.done?.[exercise.id] || {};
          const isExpanded = expandedId === exercise.id;
          const snapshot = snapshots[cleanText(exercise.name).toLowerCase()];
          const suggestion = suggestFromSnapshot(snapshot, planGoal);
          const badge = progressionBadge(suggestion);
          const coach = getCoachForExercise(exercise.id);

          const isPR = (() => {
            const pbW = parseFloat(String(snapshot?.personalBest?.bestWeight || 0)) || 0;
            const pbR = parseInt(String(snapshot?.personalBest?.bestRepsAtBestWeight || 0)) || 1;
            const pbScore = pbW * Math.max(pbR, 1);
            if (pbScore <= 0) return false;
            return sets.some((s, i) => {
              if (!doneMap[i]) return false;
              const w = parseFloat(String(s.completedWeight ?? s.weight)) || 0;
              const r = parseInt(String(s.completedReps ?? s.reps)) || 0;
              return w * r > pbScore;
            });
          })();

          const isLast = exIndex === exercises.length - 1;
          const iexActive = interExTimer?.exerciseId === exercise.id;
          const isCurrentExercise = currentExercise?.id === exercise.id;

          return (
            <View
              key={exercise.id || `${exercise.name}_${exIndex}`}
              onLayout={(event) => {
                exercisePositionsRef.current[exercise.id] = event.nativeEvent.layout.y;
              }}
            >
              <View style={[styles.exerciseCard, isCurrentExercise && styles.exerciseCardCurrent]}>
              <TouchableOpacity
                style={styles.exerciseHeader}
                onPress={() => setExpandedId((prev) => (prev === exercise.id ? "" : exercise.id))}
              >
                <View style={{ flex: 1 }}>
                  <View style={styles.exerciseNameRow}>
                    <Text style={styles.exerciseName}>{exercise.name}</Text>
                    {isCurrentExercise ? (
                      <View style={styles.currentBadge}>
                        <Text style={styles.currentBadgeText}>Current</Text>
                      </View>
                    ) : null}
                    {Object.keys(doneMap).length > 0 && (
                      <View style={{
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: 10,
                        backgroundColor: Object.keys(doneMap).length >= sets.length ? GREEN + "33" : PRIMARY + "22",
                        borderWidth: 1,
                        borderColor: Object.keys(doneMap).length >= sets.length ? GREEN + "66" : PRIMARY + "44",
                      }}>
                        <Text style={{
                          fontSize: 11,
                          fontWeight: "700",
                          color: Object.keys(doneMap).length >= sets.length ? GREEN : PRIMARY,
                        }}>
                          {Object.keys(doneMap).length}/{sets.length}
                        </Text>
                      </View>
                    )}
                    {isPR && (
                      <View style={styles.prBadge}>
                        <Text style={styles.prBadgeText}>🏆 PR</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.exerciseMeta}>
                    {exercise.group || "General"}  ·  {sets.length} sets  ·  {sets[0]?.reps || "10"} reps
                    {(() => {
                      const w = String(sets[0]?.completedWeight || sets[0]?.weight || "").trim();
                      return w ? `  ·  ${w}kg` : "";
                    })()}
                  </Text>
                  {!!exercise.progressionNote && (
                    <Text style={{ color: GREEN, fontSize: 11, fontWeight: "700", marginTop: 3 }}>
                      {exercise.progressionNote}
                    </Text>
                  )}
                  {typeof suggestion === "string" && suggestion.trim() ? (
                    <Text style={{ color: MUTED, fontSize: 11, marginTop: 2 }} numberOfLines={2}>
                      {suggestion}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.exerciseTopActions}>
                  <Text style={styles.expandHint}>{isExpanded ? "Hide" : "Open"}</Text>
                </View>
              </TouchableOpacity>

              {isExpanded ? (
                <>
                  <ExerciseInfoCard
                    exercise={exercise}
                    coachPolicy={getPolicyForExercise(exercise, getFaultState(exercise))}
                  />

                  <View style={styles.historyStrip}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
                        <Text style={styles.historyStripTitle}>
                          {badge ? "Next target" : "Previous numbers"}
                        </Text>
                        {badge ? (
                          <View style={{
                            marginLeft: 8,
                            paddingHorizontal: 8,
                            paddingVertical: 2,
                            borderRadius: 8,
                            backgroundColor: badge.color + "22",
                            borderWidth: 1,
                            borderColor: badge.color + "55",
                          }}>
                            <Text style={{ color: badge.color, fontSize: 11, fontWeight: "800" }}>
                              {badge.label}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.historyStripText}>
                        {buildExerciseSummary(snapshot, planGoal)}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={[styles.smallInfoBtn, !getSnapshotSets(snapshot).length && { opacity: 0.45 }]}
                      onPress={() => applyPreviousSets(exercise)}
                      disabled={!getSnapshotSets(snapshot).length}
                    >
                      <Text style={styles.smallInfoBtnText}>Use last sets</Text>
                    </TouchableOpacity>
                  </View>

                  <CoachPanel coach={coach} onApplyAction={(action) => applyCoachAction(exercise, coach, action)} />

                  {(() => {
                    const review = techniqueReviews[exercise.id];
                    const analyzing = videoAnalyzing[exercise.id];
                    if (!review && !analyzing) return null;
                    if (analyzing) {
                      return (
                        <View style={styles.techniqueCard}>
                          <ActivityIndicator color={PRIMARY} size="small" />
                          <Text style={styles.techniqueAnalyzing}>Analysing your technique...</Text>
                        </View>
                      );
                    }
                    const scoreColor = review.score >= 8 ? GREEN : review.score >= 6 ? AMBER : RED;
                    return (
                      <View style={[styles.techniqueCard, { borderColor: scoreColor + "55" }]}>
                        <View style={styles.techniqueHeader}>
                          <Text style={[styles.techniqueTitle, { color: scoreColor }]}>
                            Form Review
                          </Text>
                          <View style={[styles.techniqueScoreBadge, { backgroundColor: scoreColor + "22", borderColor: scoreColor + "66" }]}>
                            <Text style={[styles.techniqueScore, { color: scoreColor }]}>{review.score}/10</Text>
                          </View>
                          {review.safetyFlag && (
                            <Text style={styles.techniqueSafetyFlag}>⚠ Safety</Text>
                          )}
                        </View>
                        <Text style={styles.techniqueOverall}>{review.overall}</Text>
                        {review.positives.length > 0 && (
                          <View style={styles.techniqueSection}>
                            {review.positives.map((p, i) => (
                              <Text key={i} style={styles.techniquePositive}>✓ {p}</Text>
                            ))}
                          </View>
                        )}
                        {review.corrections.length > 0 && (
                          <View style={styles.techniqueSection}>
                            {review.corrections.map((c, i) => (
                              <Text key={i} style={styles.techniqueCorrection}>→ {c}</Text>
                            ))}
                          </View>
                        )}
                        {!!review.tempoNote && (
                          <Text style={{ color: MUTED, fontSize: 12, fontWeight: "800", marginTop: 6 }}>
                            Tempo · {review.tempoNote}
                          </Text>
                        )}
                        {!!review.nextSetCue && (
                          <View style={styles.techniqueCueRow}>
                            <Text style={styles.techniqueCueLabel}>Next set: </Text>
                            <Text style={styles.techniqueCue}>{review.nextSetCue}</Text>
                          </View>
                        )}
                        {!!review.escalated && (
                          <Text style={{ color: AMBER, fontSize: 11, fontWeight: "900", marginTop: 6 }}>
                            Repeat fault — coaching tightened
                          </Text>
                        )}
                        {(review.escalated || !!(review.corrections || []).length || !!review.nextSetCue) && (
                          <TouchableOpacity
                            style={{
                              marginTop: 8,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: GREEN + "55",
                              backgroundColor: GREEN + "12",
                              paddingVertical: 9,
                              alignItems: "center",
                            }}
                            onPress={() => clearFormFocusForExercise(exercise)}
                            activeOpacity={0.85}
                          >
                            <Text style={{ color: GREEN, fontSize: 12, fontWeight: "900" }}>
                              Form looked fine — clear focus
                            </Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.techniqueRecordAgain}
                          onPress={() => recordAndAnalyze(exercise, sets, doneMap)}
                        >
                          <Text style={styles.techniqueRecordAgainText}>Record another set</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })()}


                  {(active.warmups?.[exercise.id] || []).length > 0 && (
                    <Text style={{ color: MUTED, fontSize: 12, fontWeight: "800", marginBottom: 6 }}>
                      Warm-ups · {(active.warmups[exercise.id] || []).map((w) => (w.weight ? `${w.weight}kg × ${w.reps}` : `${w.reps} reps`)).join(" · ")}
                    </Text>
                  )}

                  <View style={styles.setHeader}>
                    <Text style={[styles.colHead, { flex: 0.5 }]}>TAP</Text>
                    <Text style={[styles.colHead, { flex: 1.4 }]}>KG</Text>
                    <Text style={[styles.colHead, { flex: 1 }]}>Reps</Text>
                    <Text style={[styles.colHead, { flex: 0.7 }]}> </Text>
                  </View>

                  {(() => {
                    const vol = sets.reduce((sum, s, i) => doneMap[i] ? sum + (parseFloat(s.weight) || 0) * (parseInt(s.reps) || 0) : sum, 0);
                    if (vol <= 0) return null;
                    return <Text style={styles.exVolTotal}>{vol.toLocaleString()} kg total</Text>;
                  })()}

                  {sets.map((setLike, setIndex) => {
                    const isDone = !!doneMap[setIndex];
                    const canAutoComplete = !isDone &&
                      String(setLike.weight).trim() !== "" &&
                      String(setLike.reps).trim() !== "";
                    const prevSets = getSnapshotSets(snapshot);
                    const prevSet = prevSets[setIndex];
                    const prevWeight = prevSet ? (parseFloat(String(prevSet.weight || "")) || 0) : 0;
                    const prevReps = prevSet ? String(prevSet.reps || "").trim() : "";
                    const hasPrev = prevWeight > 0 && prevReps && !isDone;

                    const currentRpe = Number(setLike.rpe) || 0;
                    const isSelected = (selectedSets[exercise.id] || []).includes(setIndex);
                    const setType = setLike.type || "";

                    return (
                      <View key={`${exercise.id}_${setIndex}`}>
                        <View style={[styles.setRow, isDone && styles.setRowDone]}>
                          <TouchableOpacity
                            style={[
                              styles.setNumBtn,
                              isSelected && { backgroundColor: PRIMARY + "33", borderColor: PRIMARY + "88", borderWidth: 1 },
                            ]}
                            onPress={() => {
                              if (isDone) return;
                              setSelectedSets(prev => {
                                const existing = [...(prev[exercise.id] || [])];
                                const idx = existing.indexOf(setIndex);
                                if (idx >= 0) existing.splice(idx, 1);
                                else existing.push(setIndex);
                                return { ...prev, [exercise.id]: existing };
                              });
                            }}
                          >
                            {setType === 'drop' ? (
                              <Text style={{ color: AMBER, fontSize: 8, fontWeight: "900", textAlign: "center", lineHeight: 11 }}>DROP{'\n'}{setIndex + 1}</Text>
                            ) : setType === 'superset' ? (
                              <Text style={{ color: GREEN, fontSize: 8, fontWeight: "900", textAlign: "center", lineHeight: 11 }}>SS{'\n'}{setIndex + 1}</Text>
                            ) : (
                              <Text style={styles.setNum}>{setIndex + 1}</Text>
                            )}
                          </TouchableOpacity>

                          {isDone && (setLike.liveEngineReps || setLike.repsSource?.startsWith?.("live_engine") || setLike.weightSource) ? (
                            <View style={{
                              position: "absolute",
                              top: -6,
                              right: 8,
                              zIndex: 2,
                              backgroundColor: GREEN + "22",
                              borderColor: GREEN + "66",
                              borderWidth: 1,
                              borderRadius: 8,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              maxWidth: "70%",
                            }}>
                              <Text style={{ color: GREEN, fontSize: 9, fontWeight: "900" }} numberOfLines={1}>
                                {[
                                  (setLike.completedWeight || setLike.weight)
                                    ? `${setLike.completedWeight || setLike.weight}kg`
                                    : null,
                                  (setLike.completedReps || setLike.liveEngineReps)
                                    ? `${setLike.completedReps || setLike.liveEngineReps}r`
                                    : null,
                                  setLike.weightSource && setLike.weightSource !== "user"
                                    ? setLike.weightSource
                                    : (setLike.repsSource?.startsWith?.("live_engine") ? "live" : null),
                                ].filter(Boolean).join(" · ")}
                              </Text>
                            </View>
                          ) : null}

                          <TextInput
                            style={[styles.setInput, { flex: 1.4 }]}
                            value={String(setLike.weight)}
                            onChangeText={(v) => updateSetField(exercise, setIndex, "weight", v)}
                            placeholder={hasPrev ? `${prevWeight}` : "kg"}
                            keyboardType="decimal-pad"
                            placeholderTextColor={hasPrev ? PRIMARY + "88" : MUTED}
                            returnKeyType="next"
                            onSubmitEditing={() => {
                              if (!isDone && String(setLike.reps).trim()) {
                                markSetDone(exercise, setIndex);
                              }
                            }}
                          />

                          <TextInput
                            style={[styles.setInput, { flex: 1 }]}
                            value={String(setLike.reps)}
                            onChangeText={(v) => updateSetField(exercise, setIndex, "reps", v.replace(/[^0-9]/g, ""))}
                            placeholder={hasPrev ? `${prevReps}` : "reps"}
                            placeholderTextColor={hasPrev ? PRIMARY + "88" : MUTED}
                            keyboardType="number-pad"
                            returnKeyType="done"
                            onSubmitEditing={() => {
                              if (canAutoComplete) markSetDone(exercise, setIndex);
                            }}
                          />

                          <TouchableOpacity
                            style={[styles.doneBtn, isDone && styles.doneBtnOn, { flex: 0.7 }]}
                            onPress={() => markSetDone(exercise, setIndex)}
                          >
                            <Text style={[styles.doneBtnText, isDone && styles.doneBtnTextOn]}>
                              {isDone ? "✓" : "Done"}
                            </Text>
                          </TouchableOpacity>
                        </View>
                        {isDone && (
                          <View style={styles.rpeRow}>
                            <Text style={styles.rpeLabel}>RPE</Text>
                            {[6, 7, 8, 9, 10].map((val) => {
                              const selected = currentRpe === val;
                              const chipColor = rpeColor(val);
                              return (
                                <TouchableOpacity
                                  key={val}
                                  style={[
                                    styles.rpeChip,
                                    {
                                      borderColor: chipColor + (selected ? "ff" : "55"),
                                      backgroundColor: selected ? chipColor + "33" : "transparent",
                                    },
                                  ]}
                                  onPress={() => updateSetField(exercise, setIndex, "rpe", selected ? 0 : val)}
                                  hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                                >
                                  <Text style={[styles.rpeChipText, { color: selected ? chipColor : MUTED }]}>{val}</Text>
                                </TouchableOpacity>
                              );
                            })}
                            {currentRpe > 0 && (
                              <Text style={{ color: rpeColor(currentRpe), fontSize: 11, fontWeight: "700", marginLeft: 4 }}>
                                {rpeLabel(currentRpe)}
                              </Text>
                            )}
                          </View>
                        )}
                        {hasPrev && !isDone && (
                          <TouchableOpacity
                            onPress={() => {
                              updateSetField(exercise, setIndex, "weight", String(prevWeight));
                              updateSetField(exercise, setIndex, "reps", String(prevReps));
                            }}
                            hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                          >
                            <Text style={styles.prevHint}>↓ {prevWeight}kg × {prevReps}</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })}

                  {(selectedSets[exercise.id] || []).length > 0 && (
                    <TouchableOpacity
                      style={[styles.addSetBtn, { backgroundColor: GREEN + "22", borderColor: GREEN + "55", marginBottom: 8 }]}
                      onPress={() => markSetsDone(exercise, selectedSets[exercise.id] || [])}
                    >
                      <Text style={[styles.addSetText, { color: GREEN }]}>
                        ✓ Complete {(selectedSets[exercise.id] || []).length} set{(selectedSets[exercise.id] || []).length > 1 ? "s" : ""}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <View style={styles.exerciseActions}>
                    <TouchableOpacity style={styles.addSetBtn} onPress={() => addSet(exercise)}>
                      <Text style={styles.addSetText}>+ Set</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.actionChipPrimary} onPress={() => startReplaceExercise(exercise.id)}>
                      <Text style={styles.actionChipPrimaryText}>Swap</Text>
                    </TouchableOpacity>
                    {!Object.values(doneMap || {}).some(Boolean) ? (
                      <TouchableOpacity
                        style={[styles.actionChip, active.warmupMode?.[exercise.id] && { borderColor: AMBER + "88", backgroundColor: AMBER + "22" }]}
                        onPress={() => setWarmupMode(exercise.id, !active.warmupMode?.[exercise.id])}
                      >
                        <Text style={[styles.actionChipText, active.warmupMode?.[exercise.id] && { color: AMBER }]}>
                          {active.warmupMode?.[exercise.id] ? "Warm-up on" : "Warm-up"}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                    {!isCurrentExercise && (active.skipped?.[exercise.id] || isExerciseOpen(active, exercise)) ? (
                      <TouchableOpacity style={styles.actionChipPrimary} onPress={() => focusExercise(exercise.id)}>
                        <Text style={styles.actionChipPrimaryText}>{active.skipped?.[exercise.id] ? "Resume" : "Do now"}</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={styles.actionChip}
                      onPress={() => setShowExtraToolsId((prev) => (prev === exercise.id ? "" : exercise.id))}
                    >
                      <Text style={styles.actionChipText}>{showExtraToolsId === exercise.id ? "Less" : "More"}</Text>
                    </TouchableOpacity>
                  </View>

                  {showExtraToolsId === exercise.id ? (
                    <View style={styles.secondaryToolsRow}>
                      {sets.length > 1 ? (
                        <TouchableOpacity style={styles.actionChip} onPress={() => removeSet(exercise, sets.length - 1)}>
                          <Text style={styles.actionChipText}>− Set</Text>
                        </TouchableOpacity>
                      ) : null}
                      {!!exercise.guideUrl && (
                        <TouchableOpacity style={styles.actionChip} onPress={() => Linking.openURL(exercise.guideUrl)}>
                          <Text style={styles.actionChipText}>Guide</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={[styles.actionChip, { borderColor: PRIMARY + "55" }]}
                        onPress={() => recordAndAnalyze(exercise, sets, doneMap)}
                        disabled={!!videoAnalyzing[exercise.id]}
                      >
                        <Text style={[styles.actionChipText, { color: PRIMARY }]}>
                          {videoAnalyzing[exercise.id] ? "..." : "Record"}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.actionChip, exIndex === 0 && styles.actionChipDisabled]}
                        onPress={() => moveExercise(exercise.id, -1)}
                        disabled={exIndex === 0}
                      >
                        <Text style={styles.actionChipText}>Up</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.actionChip, isLast && styles.actionChipDisabled]}
                        onPress={() => moveExercise(exercise.id, 1)}
                        disabled={isLast}
                      >
                        <Text style={styles.actionChipText}>Down</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.actionChip, styles.actionChipDanger]} onPress={() => confirmRemoveExercise(exercise.id)}>
                        <Text style={styles.actionChipDangerText}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </>
              ) : null}
              </View>

            {!isLast && (
              <View style={[styles.interExZone, iexActive && styles.interExZoneActive]}>
                {iexActive && interExTimer.remaining > 0 ? (
                  <>
                    <View style={styles.interExTimerRow}>
                      <View>
                        <Text style={styles.interExLabel}>Between exercises</Text>
                        <Text style={[
                          styles.interExTimer,
                          interExTimer.remaining <= 10 && { color: RED },
                        ]}>
                          {formatSeconds(interExTimer.remaining)}
                        </Text>
                      </View>
                      <View style={styles.interExControls}>
                        <TouchableOpacity
                          style={styles.interExBtn}
                          onPress={() => {
                            if (interExEndsAtRef.current) interExEndsAtRef.current = Math.max(Date.now(), interExEndsAtRef.current - 15000);
                            setInterExTimer((p) => p && { ...p, remaining: Math.max(0, p.remaining - 15) });
                          }}
                        >
                          <Text style={styles.interExBtnText}>−15s</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.interExBtn}
                          onPress={() => {
                            if (interExEndsAtRef.current) interExEndsAtRef.current = interExEndsAtRef.current + 15000;
                            setInterExTimer((p) => p && { ...p, remaining: p.remaining + 15 });
                          }}
                        >
                          <Text style={styles.interExBtnText}>+15s</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.interExBtn, { borderColor: GREEN + "66" }]}
                          onPress={() => { interExEndsAtRef.current = null; setInterExTimer(null); }}
                        >
                          <Text style={[styles.interExBtnText, { color: GREEN }]}>Go</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </>
                ) : iexActive && interExTimer.remaining <= 0 ? (
                  <TouchableOpacity style={styles.interExDone} onPress={() => { interExEndsAtRef.current = null; setInterExTimer(null); }}>
                    <Text style={styles.interExDoneText}>Ready — tap to continue</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={styles.interExIdle}
                    onPress={() => startInterExerciseRest(exercise.id, 120)}
                  >
                    <Text style={styles.interExIdleText}>Rest 2:00</Text>
                    <Text style={styles.interExIdleArrow}>▶</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
            </View>
          );
        })}

        <TouchableOpacity
          style={styles.addExerciseBtn}
          onPress={() => {
            setPickerMode("add");
            setPickerVisible(true);
          }}
        >
          <Text style={styles.addExerciseText}>+ Add Exercise</Text>
        </TouchableOpacity>

        <View style={styles.notesCard}>
          <Text style={styles.notesLabel}>Session Notes</Text>
          <TextInput
            style={styles.notesInput}
            value={notes}
            onChangeText={setNotes}
            placeholder="Notes, cues, pain points, PRs..."
            placeholderTextColor={MUTED}
            multiline
          />
        </View>

        <TouchableOpacity
          style={[styles.finishBtn, finishing && { opacity: 0.7 }]}
          onPress={finishSession}
          disabled={finishing}
        >
          <Text style={styles.finishText}>{finishing ? "Finishing..." : "Finish Workout"}</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ── Workout completion modal ───────────────────────────────────────── */}
      {completionData && (
        <WorkoutCompleteModal
          data={completionData}
          onDone={() => { setCompletionData(null); onExit?.(); }}
        />
      )}

    </SafeAreaView>
  );
}

function WorkoutCompleteModal({ data, onDone }) {
  const { theme } = useTheme();
  const router = useRouter();
  const BG = theme.bg, CARD = theme.card, BORDER = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, GREEN = theme.green, AMBER = theme.orange;

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onDone}>
      <View style={{ flex: 1, backgroundColor: BG }}>
        <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">

          {/* Header */}
          <View style={{ alignItems: "center", paddingVertical: 16 }}>
            <Text style={{ fontSize: 48 }}>{data.prs.length > 0 ? "🏆" : "💪"}</Text>
            <Text style={{ color: TEXT, fontSize: 26, fontWeight: "900", marginTop: 8 }}>
              {data.prs.length > 0 ? "New Personal Record!" : "Workout Complete!"}
            </Text>
            <Text style={{ color: MUTED, fontSize: 15, fontWeight: "700", marginTop: 4 }}>{data.label}</Text>
          </View>

          {/* Stats row */}
          <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
            {[
              { label: "EXERCISES", value: String(data.exercises.length) },
              { label: "SETS", value: String(data.totalSets) },
              ...(data.durationMins > 0 ? [{ label: "DURATION", value: `${data.durationMins}m` }] : []),
            ].map(({ label, value }) => (
              <View key={label} style={{ flex: 1, backgroundColor: CARD, borderRadius: 12, borderWidth: 1, borderColor: BORDER, paddingVertical: 12, alignItems: "center" }}>
                <Text style={{ color: MUTED, fontSize: 9, fontWeight: "900", letterSpacing: 1 }}>{label}</Text>
                <Text style={{ color: TEXT, fontSize: 22, fontWeight: "900", marginTop: 4 }}>{value}</Text>
              </View>
            ))}
          </View>

          {/* PRs */}
          {data.prs.length > 0 && (
            <View style={{ marginTop: 14, backgroundColor: AMBER + "15", borderRadius: 14, borderWidth: 1, borderColor: AMBER + "44", padding: 14 }}>
              <Text style={{ color: AMBER, fontSize: 11, fontWeight: "900", letterSpacing: 1, marginBottom: 8 }}>PERSONAL RECORDS</Text>
              {data.prs.map((pr, i) => (
                <Text key={i} style={{ color: TEXT, fontSize: 14, fontWeight: "700", marginBottom: 4 }}>
                  🏆 {pr.exerciseName}  —  {pr.new1RM}kg est. 1RM{pr.gain > 0 ? `  (+${pr.gain}kg)` : ""}
                </Text>
              ))}
            </View>
          )}

          {/* Form focus carry-forward from this session */}
          {!!(data.formFocus?.length || data.nextTime?.length) && (
            <View style={{ marginTop: 14, backgroundColor: CARD, borderRadius: 14, borderWidth: 1, borderColor: BORDER, padding: 14 }}>
              <Text style={{ color: AMBER, fontSize: 11, fontWeight: "900", letterSpacing: 1, marginBottom: 8 }}>
                FORM FOCUS NEXT TIME
              </Text>
              {(data.formFocus || []).slice(0, 4).map((item, i) => (
                <Text key={`ff-${i}`} style={{ color: TEXT, fontSize: 13, fontWeight: "700", marginBottom: 5, lineHeight: 18 }}>
                  · {item}
                </Text>
              ))}
              {data.escalatedFormCount > 0 && (
                <Text style={{ color: AMBER, fontSize: 12, fontWeight: "800", marginTop: 4 }}>
                  {data.escalatedFormCount} lift(s) had repeating form issues.
                </Text>
              )}
              {data.averageFormScore != null && (
                <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 6 }}>
                  Average form {data.averageFormScore}/10
                </Text>
              )}
              {(data.nextTime || []).slice(0, 2).map((item, i) => (
                <Text key={`nt-${i}`} style={{ color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 6, lineHeight: 17 }}>
                  Next: {item}
                </Text>
              ))}
            </View>
          )}

          {/* Post-workout nutrition nudge */}
          <TouchableOpacity
            style={{ marginTop: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: GREEN + "15", borderRadius: 14, borderWidth: 1, borderColor: GREEN + "44", paddingVertical: 16 }}
            onPress={() => { onDone(); router.push("/(tabs)/nutrition"); }}
          >
            <Text style={{ fontSize: 20 }}>🥗</Text>
            <Text style={{ color: GREEN, fontSize: 15, fontWeight: "900" }}>Log post-workout meal</Text>
          </TouchableOpacity>

          {/* Done button */}
          <TouchableOpacity
            style={{ marginTop: 10, backgroundColor: CARD, borderRadius: 14, borderWidth: 1, borderColor: BORDER, paddingVertical: 16, alignItems: "center" }}
            onPress={onDone}
          >
            <Text style={{ color: MUTED, fontSize: 15, fontWeight: "700" }}>Done</Text>
          </TouchableOpacity>

          <View style={{ height: 40 }} />
        </ScrollView>
      </View>
    </Modal>
  );
}

