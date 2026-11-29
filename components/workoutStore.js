import AsyncStorage from "@react-native-async-storage/async-storage";
import { loadCloudProfile, saveCloudProfile } from "../lib/cloudProfile";
import {
    deleteCloudState,
    loadCloudState,
    saveCloudState,
} from "../lib/cloudState";
import { queueCoachBrainRefresh } from "../lib/coachBrainRefreshQueue";
import { decideNextLoad } from "../lib/loadProgression";
import { estimated1RM, parseRepsRange } from "../lib/progressionEngine";
import {
    buildLegacyMigrationMarkerKey,
    buildScopedStorageKey,
    clearAllScopedStorageForCurrentUser as clearAllScopedStorageForCurrentUserImpl,
    clearStorageUserIdCache as clearStorageUserIdCacheImpl,
    getScopedStorageKey as getScopedStorageKeyImpl,
    getStorageUserId,
} from "../lib/storageScope";
import { formatDateKey, keyToDate } from "../lib/utils";
import { buildWeeklyReview } from "../lib/weeklyReviewEngine";
import { flattenExerciseLibrary } from "./exerciseLibrary";

export const PLAN_KEY = "kirox_plan_setup";
export const WORKOUT_KEY = "kirox_workout_plan";
export const PLANNER_KEY = "kirox_planner_tasks";
export const WORKOUT_LOG_KEY = "kirox_workout_log";
export const ACTIVE_WORKOUT_KEY = "kirox_active_workout";
export const PROFILE_KEY = "kirox_user_profile_v1";
export const EXERCISE_LIBRARY_KEY = "kirox_exercise_library_v1";
export const ENGINE_STATE_KEY = "kirox_engine_state_v1";

// Re-export scope helpers so existing imports from workoutStore keep working.
export function clearStorageUserIdCache() {
  return clearStorageUserIdCacheImpl();
}

export async function getScopedStorageKey(baseKey) {
  return getScopedStorageKeyImpl(baseKey);
}

export async function clearAllScopedStorageForCurrentUser() {
  return clearAllScopedStorageForCurrentUserImpl();
}

const CLOUD_SYNC_KEYS = new Set([
  PLAN_KEY,
  WORKOUT_KEY,
  PLANNER_KEY,
  WORKOUT_LOG_KEY,
  ACTIVE_WORKOUT_KEY,
  ENGINE_STATE_KEY,
]);

export function makeId(prefix = "id") {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now()}`;
}

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function cleanText(v) {
  return String(v ?? "").trim();
}

function slugify(v) {
  return cleanText(v)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function addDays(date, amount) {
  const d = new Date(date);
  d.setDate(d.getDate() + amount);
  return d;
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfWeek(date = new Date()) {
  const d = startOfDay(date);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function buildGuideUrl(exerciseName) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${exerciseName} exercise proper form`
  )}`;
}

function buildGuideTitle(exerciseName) {
  return `${exerciseName} guide`;
}

function isPlainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function shouldCloudSync(baseKey) {
  return CLOUD_SYNC_KEYS.has(baseKey);
}

function getUpdatedAt(value) {
  if (Array.isArray(value) || !isPlainObject(value)) return "";
  return cleanText(value?.updatedAt);
}

function isMeaningfullyEmpty(value) {
  if (value == null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) return Object.keys(value).length === 0;
  if (typeof value === "string") return cleanText(value) === "";
  return false;
}

function valuesEqual(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function pickNewerState(cloud, local) {
  const cloudTime = getUpdatedAt(cloud);
  const localTime = getUpdatedAt(local);

  if (cloudTime && localTime) {
    return cloudTime >= localTime ? cloud : local;
  }

  if (cloudTime && !localTime) return cloud;
  if (!cloudTime && localTime) return local;

  const cloudEmpty = isMeaningfullyEmpty(cloud);
  const localEmpty = isMeaningfullyEmpty(local);

  if (cloudEmpty && !localEmpty) return local;
  if (!cloudEmpty && localEmpty) return cloud;
  if (valuesEqual(cloud, local)) return local;
  return local ?? cloud;
}

async function cacheScopedRaw(baseKey, raw) {
  const scopedKey = await buildScopedStorageKey(baseKey);

  if (raw == null) {
    await AsyncStorage.removeItem(scopedKey);
    return;
  }

  await AsyncStorage.setItem(scopedKey, raw);
}

async function readScopedRaw(baseKey) {
  const scopedKey = await buildScopedStorageKey(baseKey);
  return await AsyncStorage.getItem(scopedKey);
}

async function migrateLegacyKeyIfNeeded(baseKey) {
  const scopedKey = await buildScopedStorageKey(baseKey);

  const alreadyScoped = await AsyncStorage.getItem(scopedKey);
  if (alreadyScoped != null) {
    return alreadyScoped;
  }

  const markerKey = buildLegacyMigrationMarkerKey(baseKey);
  const alreadyMigrated = await AsyncStorage.getItem(markerKey);
  if (alreadyMigrated) {
    return null;
  }

  const legacyRaw = await AsyncStorage.getItem(baseKey);

  try {
    if (legacyRaw != null) {
      await AsyncStorage.setItem(scopedKey, legacyRaw);
    }

    await AsyncStorage.setItem(
      markerKey,
      JSON.stringify({
        migratedAt: new Date().toISOString(),
        baseKey,
        targetUserId: await getStorageUserId(),
        hadLegacyValue: legacyRaw != null,
      })
    );
  } catch (e) {
    console.log("migrateLegacyKeyIfNeeded failed", baseKey, e?.message || e);
  }

  return legacyRaw;
}

async function removeScopedJSON(baseKey) {
  try {
    const scopedKey = await buildScopedStorageKey(baseKey);
    await AsyncStorage.removeItem(scopedKey);

    if (shouldCloudSync(baseKey)) {
      try {
        await deleteCloudState(baseKey);
      } catch (e) {
        console.log(
          "removeScopedJSON cloud delete failed",
          baseKey,
          e?.message || e
        );
      }
    }

    return true;
  } catch (e) {
    console.log("removeScopedJSON failed", baseKey, e);
    return false;
  }
}

export function normalizeName(value = "") {
  return cleanText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isExerciseCompatible(exercise, selection = "Full gym") {
  const selected = cleanText(selection).toLowerCase();

  const equipment = Array.isArray(exercise?.equipment)
    ? exercise.equipment.map((x) => String(x).toLowerCase())
    : [];

  const tags = Array.isArray(exercise?.tags)
    ? exercise.tags.map((x) => String(x).toLowerCase())
    : [];

  const group = cleanText(exercise?.group).toLowerCase();

  const hasEq = (value) => equipment.includes(String(value).toLowerCase());
  const hasTag = (value) => tags.includes(String(value).toLowerCase());

  if (!selected) return true;

  if (selected.includes("full gym")) {
    return true;
  }

  if (selected.includes("bodyweight")) {
    return hasEq("bodyweight") || hasTag("bodyweight");
  }

  if (selected.includes("home gym")) {
    return (
      hasEq("home") ||
      hasEq("bodyweight") ||
      hasTag("bodyweight") ||
      hasTag("band") ||
      hasTag("dumbbell") ||
      hasTag("barbell")
    );
  }

  if (selected.includes("dumbbells")) {
    if (hasTag("machine")) return false;
    if (hasTag("barbell")) return false;
    return (
      hasEq("home") ||
      hasEq("bodyweight") ||
      hasTag("dumbbell") ||
      hasTag("bodyweight") ||
      group === "core"
    );
  }

  if (selected.includes("barbell")) {
    if (hasTag("machine")) return false;
    return (
      hasEq("home") ||
      hasEq("bodyweight") ||
      hasTag("barbell") ||
      hasTag("bodyweight") ||
      group === "core"
    );
  }

  return true;
}

export async function loadJSON(key, fallback = null) {
  try {
    let localRaw = await readScopedRaw(key);

    if (localRaw == null) {
      localRaw = await migrateLegacyKeyIfNeeded(key);
    }

    const localParsed = localRaw != null ? JSON.parse(localRaw) : fallback;

    if (!shouldCloudSync(key)) {
      return localParsed;
    }

    try {
      const cloudValue = await loadCloudState(key);

      if (cloudValue != null) {
        const winner = pickNewerState(cloudValue, localParsed);
        await cacheScopedRaw(key, JSON.stringify(winner));

        if (!valuesEqual(winner, cloudValue) && winner != null) {
          saveCloudState(key, winner).catch(() => {});
        }

        return winner;
      }

      if (localRaw != null && localParsed != null) {
        saveCloudState(key, localParsed).catch(() => {});
      }
    } catch (e) {
      console.log("loadJSON cloud sync failed", key, e?.message || e);
    }

    return localParsed;
  } catch (e) {
    console.log("loadJSON failed", key, e);
    return fallback;
  }
}

export async function saveJSON(key, obj) {
  try {
    const scopedKey = await buildScopedStorageKey(key);
    const raw = JSON.stringify(obj);
    await AsyncStorage.setItem(scopedKey, raw);

    if (shouldCloudSync(key)) {
      try {
        await saveCloudState(key, obj);
      } catch (e) {
        console.log("saveJSON cloud sync failed", key, e?.message || e);
      }
    }

    return true;
  } catch (e) {
    console.log("saveJSON failed", key, e);
    return false;
  }
}

export async function loadPlanSetup() {
  const setup = await loadJSON(PLAN_KEY, null);
  return isPlainObject(setup) ? setup : null;
}

export async function savePlanSetup(setup) {
  const next = {
    ...(isPlainObject(setup) ? setup : {}),
    updatedAt: new Date().toISOString(),
  };
  await saveJSON(PLAN_KEY, next);
  return next;
}

export async function loadEngineState() {
  const state = await loadJSON(ENGINE_STATE_KEY, {});
  return isPlainObject(state) ? state : {};
}

export async function saveEngineState(state) {
  const next = {
    ...(isPlainObject(state) ? state : {}),
    updatedAt: new Date().toISOString(),
  };
  await saveJSON(ENGINE_STATE_KEY, next);
  return next;
}

export async function loadUserProfile({ preferCloud = false } = {}) {
  if (preferCloud) {
    try {
      const cloudProfile = await loadCloudProfile();
      if (cloudProfile) {
        await saveJSON(PROFILE_KEY, cloudProfile);
        return cloudProfile;
      }
    } catch (e) {
      console.log("loadUserProfile cloud read failed", e?.message || e);
    }
  }

  const localProfile = await loadJSON(PROFILE_KEY, null);
  return isPlainObject(localProfile) ? localProfile : null;
}

export async function saveUserProfile(profile, { syncCloud = true } = {}) {
  const next = isPlainObject(profile) ? profile : {};
  await saveJSON(PROFILE_KEY, next);

  if (syncCloud) {
    try {
      await saveCloudProfile(next);
    } catch (e) {
      console.log("saveUserProfile cloud write failed", e?.message || e);
    }
  }

  return next;
}

export async function syncUserProfileFromCloud() {
  try {
    const cloudProfile = await loadCloudProfile();
    if (cloudProfile) {
      await saveJSON(PROFILE_KEY, cloudProfile);
      return cloudProfile;
    }
  } catch (e) {
    console.log("syncUserProfileFromCloud failed", e?.message || e);
  }

  return null;
}

export async function pushLocalUserProfileToCloud() {
  try {
    const localProfile = await loadJSON(PROFILE_KEY, null);
    if (isPlainObject(localProfile)) {
      await saveCloudProfile(localProfile);
      return localProfile;
    }
  } catch (e) {
    console.log("pushLocalUserProfileToCloud failed", e?.message || e);
  }

  return null;
}

export async function clearUserProfileLocalOnly() {
  return await removeScopedJSON(PROFILE_KEY);
}

function buildSeedLibrary() {
  const flat = flattenExerciseLibrary();

  return flat.map((item, index) => {
    const name = cleanText(item?.name) || `Exercise ${index + 1}`;
    const group = cleanText(item?.group) || "General";
    const equipment = Array.isArray(item?.equipment) ? item.equipment : [];
    const tags = Array.isArray(item?.tags) ? item.tags : [];

    return {
      id: `lib_${slugify(group)}_${slugify(name)}`,
      name,
      group,
      equipment,
      tags,
      guideTitle: buildGuideTitle(name),
      guideUrl: buildGuideUrl(name),
      thumbnailUrl: "",
      tips: [],
      meta: {
        equipment,
        tags,
      },
    };
  });
}

export async function getExerciseLibrary() {
  const lib = await loadJSON(EXERCISE_LIBRARY_KEY, null);
  return Array.isArray(lib) ? lib : [];
}

export async function seedExerciseLibraryIfEmpty() {
  const existing = await getExerciseLibrary();
  if (existing.length) return existing;

  const seed = buildSeedLibrary();
  await saveJSON(EXERCISE_LIBRARY_KEY, seed);
  return seed;
}

async function getLibraryMap() {
  const library = await seedExerciseLibraryIfEmpty();
  const map = new Map();

  library.forEach((item) => {
    map.set(normalizeName(item.name), item);
  });

  return { library, map };
}

function normaliseSet(input, fallbackIndex = 0) {
  const defaultRest =
    fallbackIndex === 0 ? 120 : fallbackIndex === 1 ? 90 : 75;

  return {
    reps: cleanText(input?.reps) || "8-12",
    rest: Number.isFinite(Number(input?.rest))
      ? clamp(Number(input.rest), 30, 300)
      : defaultRest,
    weight: cleanText(input?.weight) || "",
    tut: cleanText(input?.tut) || "",
    targetRpe: cleanText(input?.targetRpe || input?.rpeTarget) || "",
    intent: cleanText(input?.intent) || "",
  };
}

function enrichExercise(ex, libraryMap, exerciseIndex = 0) {
  const name = cleanText(ex?.name) || `Exercise ${exerciseIndex + 1}`;
  const lib = libraryMap.get(normalizeName(name));

  const setsRaw = Array.isArray(ex?.sets) ? ex.sets : [];
  const sets =
    setsRaw.length > 0
      ? setsRaw.map((s, idx) => normaliseSet(s, idx))
      : [normaliseSet({}, 0), normaliseSet({}, 1), normaliseSet({}, 2)];

  return {
    id: cleanText(ex?.id) || makeId("ex"),
    libraryId: cleanText(ex?.libraryId) || cleanText(lib?.id) || "",
    name,
    group: cleanText(ex?.group) || cleanText(lib?.group) || "General",
    phase: cleanText(ex?.phase) || "main",
    purpose: cleanText(ex?.purpose || ex?.rationale) || "",
    instructions:
      cleanText(ex?.instructions) ||
      cleanText(lib?.instructions) ||
      "Controlled reps. Full range where appropriate. Stop 1 to 2 reps short of failure unless noted.",
    progression: cleanText(ex?.progression) || "",
    regression: cleanText(ex?.regression) || "",
    substitution: cleanText(ex?.substitution) || "",
    coachingFocus: cleanText(ex?.coachingFocus || ex?.formCue) || "",
    equipment: Array.isArray(ex?.equipment)
      ? ex.equipment
      : Array.isArray(lib?.equipment)
      ? lib.equipment
      : [],
    tags: Array.isArray(ex?.tags)
      ? ex.tags
      : Array.isArray(lib?.tags)
      ? lib.tags
      : [],
    guideTitle:
      cleanText(ex?.guideTitle) ||
      cleanText(lib?.guideTitle) ||
      buildGuideTitle(name),
    guideUrl:
      cleanText(ex?.guideUrl) ||
      cleanText(lib?.guideUrl) ||
      buildGuideUrl(name),
    thumbnailUrl:
      cleanText(ex?.thumbnailUrl) ||
      cleanText(lib?.thumbnailUrl) ||
      "",
    tips: Array.isArray(ex?.tips)
      ? ex.tips
      : Array.isArray(lib?.tips)
      ? lib.tips
      : [],
    sets,
    // Coach bookkeeping for stalled lifts (rep-range change / variation swap)
    ...(ex?.stallFix && typeof ex.stallFix === "object" ? { stallFix: ex.stallFix } : {}),
  };
}

function normaliseSession(session, index, libraryMap) {
  const exercisesRaw = Array.isArray(session?.exercises) ? session.exercises : [];
  const seen = new Set();

  const exercises = exercisesRaw
    .map((ex, exerciseIndex) => enrichExercise(ex, libraryMap, exerciseIndex))
    .filter((ex) => {
      const key = normalizeName(ex.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  return {
    id: cleanText(session?.id) || makeId("sess"),
    label: cleanText(session?.label || session?.title) || `Workout ${index + 1}`,
    weekday:
      typeof session?.weekday === "number"
        ? clamp(session.weekday, 0, 6)
        : [1, 2, 3, 4, 5, 6, 0][index] ?? 1,
    time: cleanText(session?.time) || "Anytime",
    focusGroups: Array.isArray(session?.focusGroups) ? session.focusGroups : [],
    focus: cleanText(session?.focus) || "",
    intent: cleanText(session?.intent || session?.rationale) || "",
    warmup: cleanText(session?.warmup) || "",
    coachingNotes: cleanText(session?.coachingNotes) || "",
    exercises,
  };
}

export function normalizeWorkoutPlan(input, library = []) {
  if (!input) return null;

  const libraryMap = new Map();
  (library || []).forEach((item) => {
    libraryMap.set(normalizeName(item.name), item);
  });

  const rawSessions = Array.isArray(input?.sessions) ? input.sessions : [];

  return {
    ...input,
    id: cleanText(input?.id) || makeId("plan"),
    title: cleanText(input?.title || input?.planName) || "Workout Plan",
    planName: cleanText(input?.planName || input?.title) || "Workout Plan",
    splitStyle: cleanText(input?.splitStyle) || "Custom",
    daysPerWeek: Number(input?.daysPerWeek) || rawSessions.length || 4,
    sessions: rawSessions.map((session, idx) =>
      normaliseSession(session, idx, libraryMap)
    ),
    updatedAt: input?.updatedAt || new Date().toISOString(),
  };
}

export async function loadWorkoutPlan() {
  const { library } = await getLibraryMap();
  const raw = await loadJSON(WORKOUT_KEY, null);
  return raw ? normalizeWorkoutPlan(raw, library) : null;
}

export async function saveWorkoutPlan(plan) {
  const { library } = await getLibraryMap();
  const normalised = normalizeWorkoutPlan(
    {
      ...plan,
      updatedAt: new Date().toISOString(),
    },
    library
  );
  await saveJSON(WORKOUT_KEY, normalised);
  return normalised;
}

function setupEquipmentMode(rawEquipment) {
  const text = cleanText(rawEquipment).toLowerCase();

  if (text.includes("full gym")) return "full_gym";
  // "Home + Dumbbells" should prefer dumbbell/bodyweight pool before bare "home gym"
  if (text.includes("dumbbell")) return "dumbbells";
  if (text.includes("home")) return "home_gym";
  if (text.includes("barbell") || text.includes("rack")) return "barbell";
  if (text.includes("bodyweight") || text.includes("body weight")) return "bodyweight";
  return "full_gym";
}

function normalizeGoalLabel(goal = "") {
  const g = cleanText(goal).toLowerCase();
  if (g.includes("strength") || g.includes("powerlift")) return "Strength";
  if (g.includes("endur") || g.includes("cardio")) return "Endurance";
  if (g.includes("fat") || g.includes("lose") || g.includes("cut") || g.includes("weight loss")) return "Fat loss";
  if (g.includes("recomp")) return "Recomp";
  if (g.includes("athletic") || g.includes("sport")) return "Athletic";
  if (g.includes("health") || g.includes("general")) return "General Health";
  if (g.includes("muscle") || g.includes("hypertrophy") || g.includes("build") || g.includes("bulk")) {
    return "Build Muscle";
  }
  return cleanText(goal) || "Build Muscle";
}

function libraryMatchesEquipment(ex, mode) {
  return isExerciseCompatible(ex, mode.replaceAll("_", " "));
}

function matchesGroup(exercise, wantedGroup) {
  const group = cleanText(exercise?.group).toLowerCase();
  const wanted = cleanText(wantedGroup).toLowerCase();

  if (!wanted) return true;

  const aliases = {
    chest: ["chest"],
    back: ["back"],
    shoulders: ["shoulders"],
    biceps: ["biceps"],
    triceps: ["triceps"],
    quads: ["legs - quads", "quads"],
    hamstrings: ["legs - hamstrings", "hamstrings"],
    glutes: ["legs - glutes", "glutes"],
    calves: ["legs - calves", "calves"],
    legs: [
      "legs - quads",
      "legs - hamstrings",
      "legs - glutes",
      "legs - calves",
      "legs",
    ],
    core: ["core"],
    conditioning: ["conditioning"],
    rehab: ["isometric / rehab", "rehab"],
  };

  const pool = aliases[wanted] || [wanted];
  return pool.some((x) => group.includes(x));
}

function rankLibraryPick(exercise, groupIndex = 0) {
  const name = cleanText(exercise?.name).toLowerCase();
  const tags = (Array.isArray(exercise?.tags) ? exercise.tags : []).map((t) =>
    String(t).toLowerCase()
  );
  let score = Math.random() * 0.5; // light jitter so plans aren't identical every time
  if (groupIndex === 0 && /(squat|deadlift|bench|row|press|pull-up|chin-up|hip thrust)/.test(name)) {
    score += 8;
  }
  if (/(squat|deadlift|bench|row|press|pull-up|rdl|lunge)/.test(name)) score += 3;
  if (tags.includes("machine")) score -= 0.5;
  if (tags.includes("cable") && groupIndex === 0) score -= 1;
  if (/(raise|fly|curl|extension|pushdown|crunch)/.test(name) && groupIndex === 0) score -= 2;
  return score;
}

function pickExercisesFromLibrary(library, groups, equipmentMode, count = 5) {
  const picked = [];
  const used = new Set();

  const addPick = (exercise) => {
    if (!exercise) return;
    const key = normalizeName(exercise.name);
    if (used.has(key)) return;
    used.add(key);
    picked.push(exercise);
  };

  groups.forEach((group, groupIndex) => {
    const pool = library
      .filter((ex) => matchesGroup(ex, group) && libraryMatchesEquipment(ex, equipmentMode))
      .sort((a, b) => rankLibraryPick(b, groupIndex) - rankLibraryPick(a, groupIndex));
    if (pool.length) {
      // Prefer top-ranked compound; occasionally take 2nd for variety
      const top = pool.slice(0, Math.min(3, pool.length));
      addPick(top[Math.floor(Math.random() * top.length)] || pool[0]);
    }
  });

  const fallbackPool = library
    .filter((ex) => libraryMatchesEquipment(ex, equipmentMode))
    .sort((a, b) => rankLibraryPick(b, picked.length) - rankLibraryPick(a, picked.length));

  let fi = 0;
  while (picked.length < count && fi < fallbackPool.length) {
    addPick(fallbackPool[fi]);
    fi += 1;
  }

  return picked.slice(0, count);
}

function buildDefaultSetScheme(goal, isCompound = false) {
  const g = normalizeGoalLabel(goal);

  if (g === "Strength") {
    return isCompound
      ? [
          { reps: "3-5", rest: 180, weight: "", tut: "2-0-1", targetRpe: "RPE 8-9" },
          { reps: "3-5", rest: 180, weight: "", tut: "2-0-1", targetRpe: "RPE 8-9" },
          { reps: "4-6", rest: 150, weight: "", tut: "2-0-1", targetRpe: "RPE 8-9" },
          { reps: "5-6", rest: 120, weight: "", tut: "2-0-1", targetRpe: "RPE 8" },
        ]
      : [
          { reps: "6-8", rest: 90, weight: "", tut: "2-0-1", targetRpe: "RPE 7-8" },
          { reps: "8-10", rest: 75, weight: "", tut: "2-0-1", targetRpe: "RPE 7-8" },
          { reps: "8-10", rest: 75, weight: "", tut: "2-0-1", targetRpe: "RPE 7-8" },
        ];
  }

  if (g === "Endurance") {
    return [
      { reps: "12-15", rest: 60, weight: "", tut: "2-0-2", targetRpe: "RPE 6-7" },
      { reps: "12-15", rest: 60, weight: "", tut: "2-0-2", targetRpe: "RPE 6-7" },
      { reps: "15-20", rest: 45, weight: "", tut: "2-0-2", targetRpe: "RPE 6-7" },
    ];
  }

  if (g === "Fat loss") {
    return isCompound
      ? [
          { reps: "8-12", rest: 75, weight: "", tut: "2-0-2", targetRpe: "RPE 7-8" },
          { reps: "10-15", rest: 60, weight: "", tut: "2-0-2", targetRpe: "RPE 7-8" },
          { reps: "10-15", rest: 60, weight: "", tut: "2-0-2", targetRpe: "RPE 7-8" },
        ]
      : [
          { reps: "12-15", rest: 45, weight: "", tut: "2-0-2", targetRpe: "RPE 7-8" },
          { reps: "12-20", rest: 45, weight: "", tut: "2-0-2", targetRpe: "RPE 7-8" },
          { reps: "15-20", rest: 40, weight: "", tut: "2-0-2", targetRpe: "RPE 7-8" },
        ];
  }

  if (g === "General Health") {
    return isCompound
      ? [
          { reps: "8-12", rest: 90, weight: "", tut: "3-1-1", targetRpe: "RPE 6-7" },
          { reps: "8-12", rest: 75, weight: "", tut: "3-1-1", targetRpe: "RPE 6-7" },
          { reps: "10-12", rest: 75, weight: "", tut: "3-1-1", targetRpe: "RPE 6-7" },
        ]
      : [
          { reps: "10-15", rest: 60, weight: "", tut: "2-1-1", targetRpe: "RPE 6-7" },
          { reps: "10-15", rest: 60, weight: "", tut: "2-1-1", targetRpe: "RPE 6-7" },
        ];
  }

  // Build Muscle / Recomp / Athletic / default hypertrophy
  return isCompound
    ? [
        { reps: "6-8", rest: 120, weight: "", tut: "3-1-1", targetRpe: "RPE 7-8" },
        { reps: "8-10", rest: 90, weight: "", tut: "3-1-1", targetRpe: "RPE 7-8" },
        { reps: "8-10", rest: 90, weight: "", tut: "3-1-1", targetRpe: "RPE 7-8" },
        { reps: "10-12", rest: 75, weight: "", tut: "3-1-1", targetRpe: "RPE 7-9" },
      ]
    : [
        { reps: "8-12", rest: 75, weight: "", tut: "3-1-1", targetRpe: "RPE 7-8" },
        { reps: "10-12", rest: 60, weight: "", tut: "3-1-1", targetRpe: "RPE 7-8" },
        { reps: "10-15", rest: 60, weight: "", tut: "3-1-1", targetRpe: "RPE 7-8" },
      ];
}

function seedWeightOnSets(sets, weight) {
  const w = Number(weight);
  if (!Number.isFinite(w) || w <= 0) return sets;
  const text = String(Math.round(w * 4) / 4); // quarter-kg friendly
  return (Array.isArray(sets) ? sets : []).map((set) => {
    if (cleanText(set?.weight) || cleanText(set?.completedWeight)) return set;
    return { ...set, weight: text };
  });
}

function isCompoundLibraryItem(item, index = 0) {
  if (index === 0) return true;
  const name = cleanText(item?.name).toLowerCase();
  return /(squat|deadlift|bench|row|press|pull-up|chin-up|lunge|hip thrust|rdl)/.test(name);
}

function buildExerciseFromLibraryItem(item, goal, index, recentPBMap = {}) {
  const name = item?.name || `Exercise ${index + 1}`;
  const pb = recentPBMap[normalizeName(name)];
  // Working weight ~85% of best logged load for hypertrophy-friendly starts
  const seed =
    pb > 0 ? Math.max(0, Math.round(pb * 0.85 * 4) / 4) : 0;
  const sets = seedWeightOnSets(
    buildDefaultSetScheme(goal, isCompoundLibraryItem(item, index)),
    seed
  );
  return {
    id: item?.id || makeId("ex"),
    libraryId: item?.id || "",
    name,
    group: item?.group || "General",
    phase: index === 0 ? "main" : "main",
    purpose: `Selected for ${normalizeGoalLabel(goal)} using available equipment and recent loading history.`,
    equipment: Array.isArray(item?.equipment) ? item.equipment : [],
    tags: Array.isArray(item?.tags) ? item.tags : [],
    guideTitle:
      cleanText(item?.guideTitle) ||
      buildGuideTitle(name),
    guideUrl:
      cleanText(item?.guideUrl) ||
      buildGuideUrl(name),
    thumbnailUrl: cleanText(item?.thumbnailUrl) || "",
    tips: Array.isArray(item?.tips) ? item.tips : [],
    instructions:
      cleanText(item?.instructions) ||
      "Brace, control the eccentric, and stop 1–2 reps short of failure unless noted.",
    progression:
      "When all working sets hit the top of the rep range at RPE ≤8, add the smallest plate jump next session.",
    regression: "Drop load 10–15% or swap to a machine/cable version if joints complain.",
    substitution: "Use the closest equipment-matched pattern for the same muscle group.",
    coachingFocus: index === 0 ? "Own the first rep position and keep form as load rises." : "",
    sets,
  };
}

const SPLIT_TEMPLATES = {
  "Full Body": [
    { label: "Full Body A", groups: ["chest", "back", "quads", "core", "shoulders"] },
    { label: "Full Body B", groups: ["back", "hamstrings", "chest", "triceps", "core"] },
    { label: "Full Body C", groups: ["quads", "shoulders", "biceps", "glutes", "core"] },
  ],
  "Upper / Lower": [
    { label: "Upper A", groups: ["chest", "back", "shoulders", "triceps", "biceps"] },
    { label: "Lower A", groups: ["quads", "hamstrings", "glutes", "calves", "core"] },
    { label: "Upper B", groups: ["back", "chest", "shoulders", "biceps", "triceps"] },
    { label: "Lower B", groups: ["hamstrings", "quads", "glutes", "calves", "core"] },
  ],
  "Push / Pull / Legs": [
    { label: "Push", groups: ["chest", "shoulders", "triceps", "chest", "shoulders"] },
    { label: "Pull", groups: ["back", "back", "biceps", "shoulders", "core"] },
    { label: "Legs", groups: ["quads", "hamstrings", "glutes", "calves", "core"] },
    { label: "Push", groups: ["chest", "shoulders", "triceps", "chest", "shoulders"] },
    { label: "Pull", groups: ["back", "back", "biceps", "shoulders", "core"] },
    { label: "Legs", groups: ["quads", "hamstrings", "glutes", "calves", "core"] },
  ],
  "Bro Split": [
    { label: "Chest", groups: ["chest", "chest", "triceps", "shoulders", "core"] },
    { label: "Back", groups: ["back", "back", "biceps", "shoulders", "core"] },
    { label: "Shoulders", groups: ["shoulders", "shoulders", "triceps", "back", "core"] },
    { label: "Arms", groups: ["biceps", "triceps", "biceps", "triceps", "shoulders"] },
    { label: "Legs", groups: ["quads", "hamstrings", "glutes", "calves", "core"] },
  ],
  Custom: [
    { label: "Day 1", groups: ["chest", "back", "quads", "core", "shoulders"] },
    { label: "Day 2", groups: ["hamstrings", "back", "biceps", "triceps", "core"] },
    { label: "Day 3", groups: ["quads", "chest", "shoulders", "glutes", "core"] },
    { label: "Day 4", groups: ["back", "hamstrings", "biceps", "triceps", "core"] },
  ],
};

/**
 * Build an equipment-aware plan from the exercise library (offline, no AI).
 * Used by WorkoutBuilder fallback and generateDraftPlanFromSetup.
 */
export async function buildLibraryBackedPlan({
  goal = "Build Muscle",
  days = 4,
  split = "Upper / Lower",
  equipment = "Full Gym",
  injuries = "",
  notes = "",
  focusAreas = [],
  recentPBMap: providedPBMap = null,
  review = null,
} = {}) {
  const library = await seedExerciseLibraryIfEmpty();
  const equipmentMode = setupEquipmentMode(equipment);
  const safeDays = clamp(Number(days) || 4, 3, 6);
  const goalLabel = normalizeGoalLabel(goal);
  const splitLabel = cleanText(split) || "Upper / Lower";

  let recentPBMap = providedPBMap && typeof providedPBMap === "object" ? { ...providedPBMap } : {};
  if (!Object.keys(recentPBMap).length) {
    try {
      const recent = await getWorkoutsForDateRange(
        formatDateKey(addDays(new Date(), -45)),
        formatDateKey(new Date())
      );
      for (const entry of recent) {
        for (const ex of entry?.session?.exercises || []) {
          const nm = normalizeName(ex?.name);
          if (!nm || recentPBMap[nm]) continue;
          const pb = await getExercisePersonalBest(ex.name);
          if (pb?.bestWeight > 0) recentPBMap[nm] = pb.bestWeight;
        }
      }
    } catch {
      // non-fatal
    }
  }

  // Bias muscle groups from focus areas / weekly review risks
  const focusBoost = new Set(
    (Array.isArray(focusAreas) ? focusAreas : [])
      .map((x) => cleanText(x).toLowerCase())
      .filter(Boolean)
  );
  if (review?.nextFocus?.title) {
    const t = String(review.nextFocus.title).toLowerCase();
    if (t.includes("protein") || t.includes("nutrition")) {
      /* nutrition focus — no muscle bias */
    } else if (t.includes("leg") || t.includes("lower")) {
      focusBoost.add("quads");
      focusBoost.add("hamstrings");
    } else if (t.includes("upper") || t.includes("push") || t.includes("pull")) {
      focusBoost.add("chest");
      focusBoost.add("back");
    }
  }

  const baseTemplates = SPLIT_TEMPLATES[splitLabel] || SPLIT_TEMPLATES["Upper / Lower"];
  const templates = [];
  for (let i = 0; i < safeDays; i++) {
    const tpl = baseTemplates[i % baseTemplates.length];
    let groups = [...tpl.groups];
    if (focusBoost.size) {
      const boosts = [...focusBoost].slice(0, 2);
      groups = [...boosts, ...groups].slice(0, groups.length);
    }
    templates.push({ ...tpl, groups });
  }

  const sessions = templates.map((tpl, i) => {
    const count = 5 + (i % 2);
    const picks = pickExercisesFromLibrary(library, tpl.groups, equipmentMode, count);
    return {
      id: makeId("sess"),
      label: tpl.label,
      focus: tpl.label,
      focusGroups: tpl.groups.slice(0, 3),
      intent: `${tpl.label} for ${goalLabel} — library-selected for ${cleanText(equipment) || "available equipment"}.`,
      warmup: "5 minutes easy cardio, then 2 ramp-up sets on the first compound.",
      coachingNotes: injuries
        ? `Respect limitations: ${injuries}. Watch bracing and pain-free range.`
        : "Watch tempo, range of motion, bracing, and final-rep quality.",
      weekday: [1, 2, 3, 4, 5, 6, 0][i] ?? 1,
      exercises: picks.map((item, exIndex) =>
        buildExerciseFromLibraryItem(item, goalLabel, exIndex, recentPBMap)
      ),
    };
  });

  let plan = normalizeWorkoutPlan(
    {
      id: makeId("plan"),
      title: `${goalLabel} · ${splitLabel}`,
      planName: `${goalLabel} · ${splitLabel}`,
      splitStyle: splitLabel,
      daysPerWeek: safeDays,
      sessions,
      aiGenerated: false,
      notes: cleanText(notes) || cleanText(injuries) || "",
      startDate: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      source: "library_backed",
    },
    library
  );

  // Optional volume tweak from weekly review score (same spirit as mesocycle adapt)
  if (review && Number.isFinite(Number(review.score))) {
    const score = Number(review.score);
    const volumeAdj = score > 75 ? 1.1 : score < 55 ? 0.9 : 1.0;
    if (volumeAdj !== 1) {
      plan = {
        ...plan,
        notes: `${plan.notes || ""}\nLibrary plan volume adjusted ×${volumeAdj.toFixed(2)} from weekly review (${score}/100).`.trim(),
        sessions: plan.sessions.map((session) => ({
          ...session,
          exercises: (session.exercises || []).map((ex) => {
            const currentSets = Array.isArray(ex.sets) ? ex.sets.length : 3;
            const targetSets = Math.max(2, Math.min(6, Math.round(currentSets * volumeAdj)));
            if (targetSets === currentSets || !ex.sets?.length) return ex;
            const template = ex.sets;
            return {
              ...ex,
              sets: Array.from({ length: targetSets }, (_, si) => ({
                ...(template[Math.min(si, template.length - 1)] || template[0]),
              })),
            };
          }),
        })),
      };
    }
  }

  return plan;
}

export async function generateDraftPlanFromSetup({
  alsoSavePlanSetup = true,
} = {}) {
  const setup = await loadJSON(PLAN_KEY, null);
  if (!setup) throw new Error("No plan setup saved.");

  if (alsoSavePlanSetup) {
    await saveJSON(PLAN_KEY, {
      ...setup,
      updatedAt: new Date().toISOString(),
    });
  }

  let review = null;
  try {
    review = await buildWeeklyReview(new Date());
  } catch {
    review = null;
  }

  const plan = await buildLibraryBackedPlan({
    goal: setup?.goal,
    days: setup?.trainingDays,
    split: setup?.split,
    equipment: setup?.equipment,
    injuries: setup?.injuries,
    focusAreas: setup?.focusAreas,
    review,
  });

  const saved = await saveWorkoutPlan(plan);
  return { ok: true, plan: saved };
}

export async function loadPlannerTasks() {
  return await loadJSON(PLANNER_KEY, []);
}

export async function savePlannerTasks(tasks) {
  return await saveJSON(PLANNER_KEY, Array.isArray(tasks) ? tasks : []);
}

function buildPlanTaskKey(planId, sessionId, dateKey) {
  return `${planId}__${sessionId}__${dateKey}`;
}

export async function approveAndScheduleCurrentPlan({ startDate } = {}) {
  const start = startDate ? startOfDay(new Date(startDate)) : startOfDay(new Date());
  const end = addDays(start, 27);

  return autoSyncPlannerWorkoutsForRange({
    startDateKey: formatDateKey(start),
    endDateKey: formatDateKey(end),
  });
}

export async function autoSyncPlannerWorkoutsForRange({
  startDateKey,
  endDateKey,
} = {}) {
  const plan = await loadWorkoutPlan();
  if (!plan?.sessions?.length) return { ok: false, reason: "no_plan" };

  const start = startOfDay(startDateKey ? keyToDate(startDateKey) : new Date());
  const end = startOfDay(endDateKey ? keyToDate(endDateKey) : addDays(start, 30));

  const existing = await loadPlannerTasks();
  const inRange = (task) => {
    const d = keyToDate(task?.dateKey);
    return d >= start && d <= end;
  };

  const preserved = existing.filter(
    (task) => !(task?.source === "plan_auto" && inRange(task))
  );

  const generated = [];
  for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
    const weekday = d.getDay();

    plan.sessions.forEach((session) => {
      if (session.weekday !== weekday) return;

      const dateKey = formatDateKey(d);
      const taskKey = buildPlanTaskKey(plan.id, session.id, dateKey);

      generated.push({
        id: `task_${taskKey}`,
        source: "plan_auto",
        type: "workout",
        title: session.label,
        dateKey,
        time: session.time || "Anytime",
        planId: plan.id,
        sessionId: session.id,
        status: "scheduled",
        createdAt: new Date().toISOString(),
        workout: {
          isAuto: true,
        },
      });
    });
  }

  const next = [...preserved, ...generated].sort((a, b) => {
    const aKey = cleanText(a?.dateKey);
    const bKey = cleanText(b?.dateKey);
    if (aKey !== bKey) return aKey.localeCompare(bKey);

    const aTime = cleanText(a?.time || "99:99");
    const bTime = cleanText(b?.time || "99:99");
    return aTime.localeCompare(bTime);
  });

  await savePlannerTasks(next);
  return { ok: true, count: generated.length };
}

export async function loadActiveWorkout() {
  return await loadJSON(ACTIVE_WORKOUT_KEY, null);
}

/** Serialize active-workout writes so rapid set toggles don't clobber each other. */
let activeWriteChain = Promise.resolve();
let activeWriteLatest = null;

export async function saveActiveWorkout(workout) {
  activeWriteLatest = workout;
  const run = activeWriteChain.then(async () => {
    const payload = activeWriteLatest;
    if (payload == null) return null;
    return saveJSON(ACTIVE_WORKOUT_KEY, payload);
  });
  activeWriteChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function clearActiveWorkout() {
  activeWriteLatest = null;
  return await removeScopedJSON(ACTIVE_WORKOUT_KEY);
}

function cloneSessionForActive(session, libraryMap) {
  const cleanSession = normaliseSession(session, 0, libraryMap);
  return deepClone(cleanSession);
}

function applySessionEditsToSession(session, sessionEdits) {
  const next = deepClone(session);
  next.exercises = (next.exercises || []).map((ex) => {
    const editedSets = sessionEdits?.[ex.id]?.sets;
    if (Array.isArray(editedSets) && editedSets.length) {
      return {
        ...ex,
        sets: editedSets.map((s, idx) => normaliseSet(s, idx)),
      };
    }
    return ex;
  });
  return next;
}

/**
 * Prefill empty planned weights from the last logged session for each exercise.
 */
async function seedSessionFromHistory(session) {
  try {
    const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
    if (!exercises.length) return session;

    const nextExercises = [];
    for (const ex of exercises) {
      const sets = Array.isArray(ex?.sets) ? ex.sets : [];
      const hasWeight = sets.some((s) => cleanText(s?.weight) || cleanText(s?.completedWeight));
      if (hasWeight || !ex?.name) {
        nextExercises.push(ex);
        continue;
      }

      let lastWeight = 0;
      try {
        const history = await getExerciseLogHistory(ex.name);
        const last = history?.[0];
        if (last?.sets?.length) {
          const doneMap = last.done || {};
          for (let i = last.sets.length - 1; i >= 0; i -= 1) {
            if (doneMap[i] === false) continue;
            const w = parseNumeric(last.sets[i]?.completedWeight ?? last.sets[i]?.weight);
            if (w > 0) {
              lastWeight = w;
              break;
            }
          }
        }
        if (!lastWeight) {
          const pb = await getExercisePersonalBest(ex.name);
          lastWeight = Number(pb?.bestWeight) || 0;
        }
      } catch {
        lastWeight = 0;
      }

      nextExercises.push({
        ...ex,
        sets: seedWeightOnSets(sets, lastWeight > 0 ? lastWeight : 0),
      });
    }

    return { ...session, exercises: nextExercises };
  } catch {
    return session;
  }
}

/**
 * Low recovery → lighten today's session automatically (fewer sets, a bit lighter,
 * capped RPE). Returns { session, readinessAdjust } — readinessAdjust is null when
 * training as planned. The original is kept so the person can switch back.
 */
async function applyReadinessToSession(session) {
  try {
    const [{ decideSessionAdjustment, applySessionAdjustment, describeAdjustment }, { loadSleepLog }] = await Promise.all([
      import("../lib/sessionReadiness"),
      import("../lib/sleepStore"),
    ]);
    const [plan, log, sleepLog] = await Promise.all([
      loadWorkoutPlan().catch(() => null),
      loadWorkoutLog().catch(() => []),
      loadSleepLog().catch(() => []),
    ]);
    if (plan?.autoCoach?.readiness === false) return { session, readinessAdjust: null };
    const { weekStartKey } = await import("../lib/autoCoachPlan");
    const weekLighter = !!plan?.autoCoach?.checkInHold && plan.autoCoach.checkInHold === weekStartKey(new Date());
    const decision = decideSessionAdjustment({ sleepLog, workoutLog: log, deloadActive: !!plan?.autoCoach?.deload, weekLighter });
    if (decision.level === "none") return { session, readinessAdjust: null };
    const { session: lighter, changes } = applySessionAdjustment(session, decision);
    return {
      session: lighter,
      readinessAdjust: {
        level: decision.level,
        reasons: decision.reasons,
        changes,
        message: describeAdjustment(decision, changes),
        original: deepClone(session),
        appliedAt: new Date().toISOString(),
      },
    };
  } catch (e) {
    console.log("applyReadinessToSession failed", e?.message || e);
    return { session, readinessAdjust: null };
  }
}

/** Logged injuries → swap exercises that load the sore area. Returns { session, changes, message }. */
async function applyInjuriesToActiveSession(session) {
  try {
    const [{ applyInjuriesToSession, describeInjuryChanges }, { getInjuries }] = await Promise.all([
      import("../lib/injuryAdjust"),
      import("../lib/injuryStore"),
    ]);
    const injuries = await getInjuries().catch(() => []);
    if (!injuries.length) return { session, changes: [], message: "" };
    const { session: safer, changes } = applyInjuriesToSession(session, injuries);
    return { session: safer, changes, message: describeInjuryChanges(changes, injuries) };
  } catch (e) {
    console.log("applyInjuriesToActiveSession failed", e?.message || e);
    return { session, changes: [], message: "" };
  }
}

/** Switch a lightened active workout back to the full plan (only before any set is ticked). */
export async function restoreFullSessionForActive() {
  const active = await loadActiveWorkout();
  const original = active?.readinessAdjust?.original;
  if (!active || !original) return { ok: false, reason: "nothing_to_restore" };
  const anyDone = Object.values(active.done || {}).some((m) => Object.values(m || {}).some(Boolean));
  if (anyDone) return { ok: false, reason: "sets_done" };
  const next = {
    ...active,
    session: original,
    sessionEdits: {},
    readinessAdjust: { ...active.readinessAdjust, original: null, restored: true },
  };
  await saveActiveWorkout(next);
  return { ok: true, active: next };
}

async function buildActiveWorkoutFromSession(session, meta = {}) {
  const { map } = await getLibraryMap();
  let cleanSession = cloneSessionForActive(session, map);
  cleanSession = await seedSessionFromHistory(cleanSession);
  let readinessAdjust = null;
  if (meta.source !== "history") {
    const asPlanned = deepClone(cleanSession);
    const adjusted = await applyReadinessToSession(cleanSession);
    cleanSession = adjusted.session;
    readinessAdjust = adjusted.readinessAdjust;
    const injured = await applyInjuriesToActiveSession(cleanSession);
    if (injured.message) {
      cleanSession = injured.session;
      readinessAdjust = {
        ...(readinessAdjust || { level: "injury", reasons: [], changes: [], appliedAt: new Date().toISOString() }),
        message: [readinessAdjust?.message, injured.message].filter(Boolean).join("\n\n"),
        injurySwaps: injured.changes,
        // "Train as planned" goes back to the session before any coach changes
        original: asPlanned,
      };
    }
  }

  const active = {
    id: makeId("active"),
    source: meta.source || "dashboard",
    startedAt: new Date().toISOString(),
    title: cleanText(meta.title) || cleanSession.label || "Workout",
    sessionId: cleanSession.id,
    dateKey: meta.dateKey || formatDateKey(new Date()),
    linkedLogId: cleanText(meta.linkedLogId) || "",
    session: cleanSession,
    sessionEdits: {},
    done: {},
    readinessAdjust,
    notes: "",
    ui: {
      timers: {},
      sessionTimer: {
        elapsed: 0,
        running: true,
      },
      didAutoStart: true,
    },
  };

  await saveActiveWorkout(active);
  return active;
}

export async function startActiveWorkoutFromPlannerTask(task) {
  const plan = await loadWorkoutPlan();
  if (!plan?.sessions?.length) throw new Error("No workout plan found.");

  const session =
    plan.sessions.find((s) => s.id === task?.sessionId) ||
    plan.sessions.find((s) => cleanText(s.label) === cleanText(task?.title)) ||
    plan.sessions[0];

  if (!session) throw new Error("Session not found.");

  return buildActiveWorkoutFromSession(session, {
    source: "planner",
    title: task?.title || session.label,
    dateKey: task?.dateKey || formatDateKey(new Date()),
  });
}

export async function stageSessionForActive(session) {
  return buildActiveWorkoutFromSession(session, {
    source: "dashboard",
    title: session?.label || session?.title || "Quick Workout",
    dateKey: formatDateKey(new Date()),
  });
}

/**
 * Stage the program session scheduled for a calendar weekday (0=Sun … 6=Sat)
 * or for a YYYY-MM-DD dateKey. Used by the Planner "Open Workout" button.
 */
export async function stagePlannedSessionForDate(dateKeyOrWeekday = null) {
  const plan = await loadWorkoutPlan();
  if (!plan?.sessions?.length) {
    throw new Error("No workout plan found. Build a plan in Workout first.");
  }

  let weekday = null;
  if (typeof dateKeyOrWeekday === "number" && dateKeyOrWeekday >= 0 && dateKeyOrWeekday <= 6) {
    weekday = dateKeyOrWeekday;
  } else if (dateKeyOrWeekday) {
    const d = keyToDate(String(dateKeyOrWeekday)) || new Date(String(dateKeyOrWeekday) + "T00:00:00");
    if (d && Number.isFinite(d.getTime())) weekday = d.getDay();
  }
  if (weekday == null) weekday = new Date().getDay();

  const session =
    plan.sessions.find((s) => Number(s.weekday) === weekday) ||
    plan.sessions[0];

  if (!session) throw new Error("No planned session for that day.");

  // Prefer the requested calendar day when a dateKey was passed; otherwise today.
  let metaDateKey = formatDateKey(new Date());
  if (dateKeyOrWeekday && typeof dateKeyOrWeekday !== "number") {
    const parsed = keyToDate(String(dateKeyOrWeekday));
    if (parsed && Number.isFinite(parsed.getTime())) {
      metaDateKey = formatDateKey(parsed);
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateKeyOrWeekday))) {
      metaDateKey = String(dateKeyOrWeekday);
    }
  }

  return buildActiveWorkoutFromSession(session, {
    source: "planner",
    title: session.label || session.title || "Planned Workout",
    dateKey: metaDateKey,
  });
}

export async function startActiveWorkoutFromLogEntry(entry) {
  if (!entry?.session) throw new Error("Log entry has no session.");

  const mergedSession = entry?.sessionEdits
    ? applySessionEditsToSession(entry.session, entry.sessionEdits)
    : deepClone(entry.session);

  return buildActiveWorkoutFromSession(mergedSession, {
    source: "history",
    title: entry?.title || mergedSession?.label || "Repeat Workout",
    dateKey: formatDateKey(new Date()),
    linkedLogId: entry?.id || "",
  });
}

export async function loadWorkoutLog() {
  const log = await loadJSON(WORKOUT_LOG_KEY, []);
  return Array.isArray(log) ? log : [];
}

export async function appendWorkoutLog(entry) {
  const current = await loadWorkoutLog();
  const next = [entry, ...current];
  await saveJSON(WORKOUT_LOG_KEY, next);
  return next;
}

function getBestSet1RM(logEntry, exercise) {
  const sets = getEffectiveSetsForExercise(logEntry, exercise);
  const doneMap = getDoneMapForExercise(logEntry, exercise?.id);
  let best = 0;
  sets.forEach((set, idx) => {
    if (!doneMap[idx]) return;
    const w = parseNumeric(set?.completedWeight ?? set?.weight);
    const r = parseNumeric(set?.completedReps ?? parseRepsRange(set?.reps || set?.targetReps)?.max);
    if (w > 0 && r > 0) { const e = estimated1RM(w, r); if (e > best) best = e; }
  });
  return best;
}

function detectPRs(active, historicalLog) {
  const exercises = active?.session?.exercises || [];
  const prs = [];
  // Limit to recent history for performance (last ~30 entries)
  const recentLog = historicalLog.slice(0, 30);
  for (const ex of exercises) {
    const name = normalizeName(ex?.name || '');
    if (!name) continue;
    let historicalBest = 0;
    for (const entry of recentLog) {
      for (const hEx of (entry?.session?.exercises || [])) {
        if (normalizeName(hEx?.name) !== name) continue;
        const b = getBestSet1RM(entry, hEx);
        if (b > historicalBest) historicalBest = b;
      }
    }
    const currentBest = getBestSet1RM(
      { sessionEdits: active.sessionEdits || {}, done: active.done || {} },
      ex
    );
    if (currentBest > 0 && currentBest > historicalBest) {
      prs.push({
        exerciseName: ex.name,
        previous1RM: Math.round(historicalBest),
        new1RM: Math.round(currentBest),
        gain: Math.round(currentBest - historicalBest),
      });
    }
  }
  return prs;
}

/**
 * Double-progression: if working sets hit the top of the rep range, bump plan weight.
 * If clearly under the bottom, hold or drop slightly. Updates matching plan session.
 */
async function applyDoubleProgressionFromActive(active) {
  try {
    const plan = await loadWorkoutPlan();
    if (!plan?.sessions?.length || !active?.session) return null;
    // Deload week or a readiness-lightened day: lighter on purpose — don't treat
    // easy reps (or the lower loads) as a reason to change next session's weight
    if (plan?.autoCoach?.deload) return null;
    // (Injury swaps alone don't count: the other lifts were trained as normal)
    if (active?.readinessAdjust?.level && active.readinessAdjust.level !== "injury" && !active.readinessAdjust.restored) return null;

    const sessionId = cleanText(active.sessionId || active.session?.id);
    const sessionIdx = plan.sessions.findIndex(
      (s) => cleanText(s?.id) === sessionId || cleanText(s?.label) === cleanText(active.session?.label)
    );
    if (sessionIdx < 0) return null;

    const planSession = plan.sessions[sessionIdx];
    let changed = false;
    const nextExercises = (planSession.exercises || []).map((planEx) => {
      const activeEx = (active.session?.exercises || []).find(
        (e) => cleanText(e?.id) === cleanText(planEx?.id) || normalizeName(e?.name) === normalizeName(planEx?.name)
      );
      if (!activeEx) return planEx;
      // Swapped for an injury today: a different lift, so its numbers say nothing about this one
      if (activeEx.swappedFrom) return planEx;

      const doneMap = active.done?.[activeEx.id] || active.done?.[planEx.id] || {};
      const edited = active.sessionEdits?.[activeEx.id]?.sets || active.sessionEdits?.[planEx.id]?.sets;
      const liveSets = Array.isArray(edited) && edited.length ? edited : activeEx.sets || [];
      const plannedSets = Array.isArray(planEx.sets) ? planEx.sets : [];
      if (!liveSets.length || !plannedSets.length) return planEx;

      // Completed working sets → next-session load (equipment-sized steps, RPE-aware)
      const loggedSets = [];
      let repTarget = "";
      liveSets.forEach((set, idx) => {
        if (doneMap[idx] === false) return;
        // require explicit done when map exists
        if (Object.keys(doneMap).length && !doneMap[idx]) return;
        const planned = plannedSets[idx] || plannedSets[plannedSets.length - 1] || {};
        if (!repTarget) repTarget = planned?.reps || set?.reps || set?.targetReps || "";
        loggedSets.push({
          weight: set?.completedWeight ?? set?.weight,
          reps: set?.completedReps ?? set?.reps,
          rpe: set?.rpe,
        });
      });

      const decision = decideNextLoad({ sets: loggedSets, target: repTarget, exerciseName: planEx?.name || activeEx?.name });
      const scored = loggedSets.filter((s) => parseNumeric(s.weight) > 0 && parseNumeric(s.reps) > 0).length;
      if (scored < 2 || decision.action === "none" || decision.action === "hold") return planEx;

      const lastWeight = Math.max(...loggedSets.map((s) => parseNumeric(s.weight)));
      const nextWeight = decision.nextWeight;
      if (!(nextWeight >= 0) || nextWeight === lastWeight) return planEx;
      changed = true;

      const weightText = String(Math.round(nextWeight * 4) / 4);
      return {
        ...planEx,
        sets: plannedSets.map((s) => ({
          ...s,
          weight: weightText,
        })),
        progressionNote:
          nextWeight > lastWeight
            ? `Auto +${(nextWeight - lastWeight).toFixed(1)}kg after hitting rep targets`
            : `Auto −${(lastWeight - nextWeight).toFixed(1)}kg after missing rep targets`,
      };
    });

    if (!changed) return null;

    const nextSessions = plan.sessions.map((s, i) =>
      i === sessionIdx ? { ...s, exercises: nextExercises } : s
    );
    return saveWorkoutPlan({
      ...plan,
      sessions: nextSessions,
      updatedAt: new Date().toISOString(),
    });
  } catch (e) {
    console.log("applyDoubleProgressionFromActive failed", e?.message || e);
    return null;
  }
}

export async function finishActiveWorkout({ notes = "", gps = null, coachSummary = "", activeOverride = null } = {}) {
  const active = activeOverride || await loadActiveWorkout();
  if (!active) return { ok: false, reason: "no_active_workout" };

  const historicalLog = await loadWorkoutLog();
  const prs = detectPRs(active, historicalLog);

  const finishedAt = new Date().toISOString();

  const logEntry = {
    id: makeId("log"),
    source: active.source || "workout",
    title: active.title || active.session?.label || "Workout",
    dateKey: active.dateKey || formatDateKey(new Date()),
    linkedLogId: active.linkedLogId || "",
    startedAt: active.startedAt,
    finishedAt,
    session: active.session,
    sessionEdits: active.sessionEdits || {},
    done: active.done || {},
    notes: cleanText(notes || active.notes),
    coachSummary: cleanText(coachSummary || active.coachSummary),
    readinessAdjust: active.readinessAdjust
      ? { level: active.readinessAdjust.level, reasons: active.readinessAdjust.reasons, restored: !!active.readinessAdjust.restored }
      : null,
    gps: gps || null,
    prs,
  };

  await appendWorkoutLog(logEntry);
  await clearActiveWorkout();

  // Progression + coaching side effects (non-blocking for finish UX if they fail)
  let progressionPlan = null;
  try {
    progressionPlan = await applyDoubleProgressionFromActive(active);
  } catch (e) {
    console.log("progression apply failed", e?.message || e);
  }
  try {
    const { tryAutoCompleteTodayAction } = await import("../lib/todayActionStore");
    await tryAutoCompleteTodayAction("workout_finished", logEntry.dateKey);
  } catch (e) {
    console.log("today action auto-complete failed", e?.message || e);
  }

  queueCoachBrainRefresh(1200, "workout_finished");
  return { ok: true, logEntry, prs, progressionPlan };
}

function getEffectiveSetsForExercise(logEntry, exercise) {
  const editedSets = logEntry?.sessionEdits?.[exercise?.id]?.sets;
  if (Array.isArray(editedSets) && editedSets.length) return editedSets;
  return Array.isArray(exercise?.sets) ? exercise.sets : [];
}

function getDoneMapForExercise(logEntry, exerciseId) {
  return logEntry?.done?.[exerciseId] || {};
}

function parseNumeric(value) {
  // Accepts "60", "60kg", "60 kg", "60,5"
  const n = Number(String(value ?? "").trim().replace(",", ".").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export async function getExerciseLogHistory(exerciseName) {
  const log = await loadWorkoutLog();
  const wanted = normalizeName(exerciseName);

  const history = [];

  log.forEach((entry) => {
    const exercises = Array.isArray(entry?.session?.exercises)
      ? entry.session.exercises
      : [];

    exercises.forEach((exercise) => {
      if (normalizeName(exercise?.name) !== wanted) return;

      const sets = getEffectiveSetsForExercise(entry, exercise);
      const doneMap = getDoneMapForExercise(entry, exercise.id);

      history.push({
        logId: entry.id,
        title: entry.title,
        dateKey: entry.dateKey,
        startedAt: entry.startedAt,
        finishedAt: entry.finishedAt,
        notes: entry.notes || "",
        exerciseName: exercise.name,
        group: exercise.group || "",
        guideUrl: exercise.guideUrl || "",
        thumbnailUrl: exercise.thumbnailUrl || "",
        sets,
        done: doneMap,
      });
    });
  });

  return history;
}

export async function getExercisePersonalBest(exerciseName) {
  const history = await getExerciseLogHistory(exerciseName);

  let bestWeight = 0;
  let bestRepsAtBestWeight = 0;
  let bestVolume = 0;
  let bestSet = null;

  history.forEach((item) => {
    const doneMap = item.done || {};
    (item.sets || []).forEach((set, idx) => {
      if (doneMap[idx] === false) return;

      const weight = parseNumeric(set?.completedWeight ?? set?.weight);
      const repsRange = cleanText(set?.completedReps ?? set?.reps);
      const repsCandidate = parseNumeric(
        String(repsRange).includes("-")
          ? String(repsRange).split("-")[0]
          : repsRange
      );

      const volume = weight * repsCandidate;

      if (
        weight > bestWeight ||
        (weight === bestWeight && repsCandidate > bestRepsAtBestWeight)
      ) {
        bestWeight = weight;
        bestRepsAtBestWeight = repsCandidate;
        bestSet = {
          weight,
          reps: repsRange,
          dateKey: item.dateKey,
          finishedAt: item.finishedAt,
        };
      }

      if (volume > bestVolume) {
        bestVolume = volume;
      }
    });
  });

  return {
    bestWeight,
    bestRepsAtBestWeight,
    bestVolume,
    bestSet,
  };
}

export async function getExerciseSnapshot(exerciseName) {
  const { map } = await getLibraryMap();
  const lib = map.get(normalizeName(exerciseName));
  const history = await getExerciseLogHistory(exerciseName);
  const pb = await getExercisePersonalBest(exerciseName);

  return {
    exercise: lib || null,
    history,
    personalBest: pb,
    lastSession: history[0] || null,
  };
}

// New query helpers for better data access (addresses limited querying weakness)
export async function getWorkoutsForDateRange(startDateKey, endDateKey) {
  const log = await loadWorkoutLog();
  return log.filter((entry) => {
    const dk = cleanText(entry?.dateKey);
    return dk >= cleanText(startDateKey) && dk <= cleanText(endDateKey);
  });
}

export async function getWorkoutsForWeek(date = new Date()) {
  const start = startOfWeek(date);
  const end = addDays(start, 6);
  const startKey = formatDateKey(start);
  const endKey = formatDateKey(end);
  return getWorkoutsForDateRange(startKey, endKey);
}

export async function getWorkoutVolumeTrend(exerciseName, limit = 10) {
  const history = await getExerciseLogHistory(exerciseName);
  return history.slice(0, limit).map((item) => {
    const doneMap = item.done || {};
    let totalVolume = 0;
    (item.sets || []).forEach((set, idx) => {
      if (doneMap[idx]) {
        const w = parseNumeric(set?.weight);
        const r = parseNumeric(cleanText(set?.reps).split("-")[0]);
        totalVolume += w * r;
      }
    });
    return {
      dateKey: item.dateKey,
      volume: Math.round(totalVolume),
      sessionTitle: item.title,
    };
  }).reverse();
}

export async function getRecentPRs(limit = 5) {
  const log = await loadWorkoutLog();
  const prs = [];
  log.forEach((entry) => {
    if (Array.isArray(entry?.prs)) {
      entry.prs.forEach((pr) => {
        prs.push({
          ...pr,
          dateKey: entry.dateKey,
          sessionTitle: entry.title,
        });
      });
    }
  });
  return prs.slice(0, limit);
}

// Higher-level adaptive program builder (addresses program builder being mostly template-driven)
// Ties into Weekly Review for data-driven adjustments (e.g. volume based on recent performance)
export async function buildNextMesocyclePlan(currentPlan = null, options = {}) {
  const plan = currentPlan || (await loadWorkoutPlan());
  if (!plan || !Array.isArray(plan.sessions)) {
    throw new Error("No valid current plan to adapt.");
  }

  let review = null;
  if (options.useReview !== false) {
    try {
      review = await buildWeeklyReview(new Date());
    } catch (e) {
      console.log("Could not load weekly review for adaptive plan", e?.message);
    }
  }

  const newPlan = deepClone(plan);
  newPlan.updatedAt = new Date().toISOString();
  newPlan.version = (plan.version || 1) + 1;

  if (review) {
    const score = review.score || 50;
    const volumeAdj = score > 75 ? 1.1 : score < 55 ? 0.9 : 1.0;
    const focus = review.nextFocus?.title || "";
    const workoutAdherence = Number(review?.workout?.completed);
    // Soft deload if weekly training was sparse
    const adherenceAdj =
      Number.isFinite(workoutAdherence) && workoutAdherence <= 1 ? 0.85 : 1.0;
    const finalVolumeAdj = volumeAdj * adherenceAdj;

    newPlan.notes =
      cleanText(plan.notes) +
      `\n\nMesocycle v${newPlan.version} adapted from review (score ${score}, volume ×${finalVolumeAdj.toFixed(2)}). Focus: ${focus}.`;

    // Adjust volume across all sessions so the next mesocycle reflects recovery/adherence
    newPlan.sessions = newPlan.sessions.map((session) => {
      if (!Array.isArray(session?.exercises)) return session;
      return {
        ...session,
        coachingNotes: cleanText(session.coachingNotes)
          ? `${session.coachingNotes} Review focus: ${focus || "consistency"}.`
          : `Review focus: ${focus || "consistency"}.`,
        exercises: session.exercises.map((ex) => {
          const currentSets = Array.isArray(ex.sets) ? ex.sets.length : 3;
          const targetSets = Math.max(2, Math.min(6, Math.round(currentSets * finalVolumeAdj)));
          if (targetSets === currentSets) return ex;
          const template = Array.isArray(ex.sets) && ex.sets.length ? ex.sets : [{ reps: "8-12", rest: 90, weight: "" }];
          return {
            ...ex,
            sets: Array.from({ length: targetSets }, (_, i) => ({
              ...(template[Math.min(i, template.length - 1)] || template[0]),
            })),
          };
        }),
      };
    });
  } else {
    newPlan.notes = cleanText(plan.notes) + `\n\nMesocycle v${newPlan.version} (no review data used).`;
  }

  return newPlan;
}
