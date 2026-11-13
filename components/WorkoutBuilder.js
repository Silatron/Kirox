import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { generateWorkout, suggestExercisesFromEquipmentPhoto } from "./aiHelper";
import { flattenExerciseLibrary } from "./exerciseLibrary";
import {
  approveAndScheduleCurrentPlan,
  loadWorkoutLog,
  saveWorkoutPlan,
} from "./workoutStore";
import { loadProfile } from "../lib/profileStore";
import { buildAITrainerMemoryContext } from "../lib/aiTrainerMemoryStore";

// ─── Theme ────────────────────────────────────────────────────────────────────
const BG = "#050B14";
const CARD = "#0B1420";
const CARD2 = "#0f1b2d";
const STR = "#1e293b";
const TEXT = "#EAF2FF";
const MUTED = "#5F7694";
const ACC = "#1f6feb";
const GREEN = "#22c55e";
const RED = "#ef4444";
const WARN = "#f59e0b";

// ─── Options ──────────────────────────────────────────────────────────────────
const GOALS = [
  { id: "Build Muscle", icon: "💪", desc: "Add size and strength" },
  { id: "Lose Fat", icon: "🔥", desc: "Burn fat, preserve muscle" },
  { id: "Strength", icon: "🏋️", desc: "Max power and 1RMs" },
  { id: "General Health", icon: "❤️", desc: "Move well, feel good" },
  { id: "Athletic", icon: "⚡", desc: "Speed, power, conditioning" },
];

const EXPERIENCE = [
  { id: "Beginner", desc: "Under 1 year consistent training" },
  { id: "Intermediate", desc: "1–3 years, know the lifts" },
  { id: "Advanced", desc: "3+ years, track everything" },
];

const EQUIPMENT_OPTS = [
  { id: "Full Gym", icon: "🏛️", desc: "Machines, cables, barbells" },
  { id: "Home + Dumbbells", icon: "🏠", desc: "Dumbbells, bench, maybe a bar" },
  { id: "Barbell + Rack", icon: "🔩", desc: "Power rack, barbell, plates" },
  { id: "Bodyweight Only", icon: "🧘", desc: "No equipment needed" },
];

const SPLITS_BY_DAYS = {
  3: ["Full Body"],
  4: ["Upper / Lower", "Full Body", "Push / Pull / Legs"],
  5: ["Upper / Lower", "Push / Pull / Legs", "Full Body"],
  6: ["Push / Pull / Legs", "Upper / Lower", "Bro Split"],
};

const MUSCLE_GROUPS = [
  "Chest",
  "Back",
  "Shoulders",
  "Biceps",
  "Triceps",
  "Legs - Quads",
  "Legs - Hamstrings",
  "Legs - Glutes",
  "Core",
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
function uid(prefix = "x") {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now()}`;
}

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function cleanText(v, fallback = "") {
  return String(v ?? "").trim() || fallback;
}

function slug(v) {
  return String(v || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function makeSet(reps = "8-12", rest = 75, extras = {}) {
  return {
    reps: String(reps),
    rest: Number(rest) || 75,
    weight: extras.weight || "",
    tut: extras.tut || "3-1-1",
    targetRpe: extras.targetRpe || "RPE 7-8",
    intent: extras.intent || "Finish with 1-3 reps in reserve while keeping tempo honest.",
  };
}

function goalSetScheme(goal = "Build Muscle", isCompound = true) {
  const g = String(goal || "").toLowerCase();
  if (g.includes("strength")) {
    return isCompound
      ? { reps: "3-5", rest: 180, tut: "2-0-1", targetRpe: "RPE 8-9", sets: 4 }
      : { reps: "6-10", rest: 90, tut: "2-0-1", targetRpe: "RPE 7-8", sets: 3 };
  }
  if (g.includes("fat") || g.includes("lose")) {
    return isCompound
      ? { reps: "10-15", rest: 60, tut: "2-0-2", targetRpe: "RPE 7-8", sets: 3 }
      : { reps: "12-20", rest: 45, tut: "2-0-2", targetRpe: "RPE 7-8", sets: 3 };
  }
  if (g.includes("athletic") || g.includes("endur")) {
    return isCompound
      ? { reps: "6-10", rest: 90, tut: "2-0-1", targetRpe: "RPE 7-8", sets: 3 }
      : { reps: "10-15", rest: 60, tut: "2-0-2", targetRpe: "RPE 6-7", sets: 3 };
  }
  if (g.includes("health")) {
    return isCompound
      ? { reps: "8-12", rest: 90, tut: "3-1-1", targetRpe: "RPE 6-7", sets: 3 }
      : { reps: "10-15", rest: 60, tut: "2-1-1", targetRpe: "RPE 6-7", sets: 2 };
  }
  // Build muscle / default hypertrophy
  return isCompound
    ? { reps: "6-12", rest: 90, tut: "3-1-1", targetRpe: "RPE 7-8", sets: 4 }
    : { reps: "8-15", rest: 60, tut: "3-1-1", targetRpe: "RPE 7-8", sets: 3 };
}

function isCompoundName(name = "") {
  return /(squat|deadlift|bench|row|press|pull-up|chin|lunge|hip thrust|rdl|romanian)/i.test(
    String(name || "")
  );
}

function applyGoalSets(exercise, goal) {
  const scheme = goalSetScheme(goal, isCompoundName(exercise?.name) || exercise?.phase === "main");
  const sets = Array.from({ length: scheme.sets }, (_, i) =>
    makeSet(scheme.reps, scheme.rest - Math.min(i * 10, 30), {
      tut: scheme.tut,
      targetRpe: scheme.targetRpe,
      weight: exercise?.sets?.[i]?.weight || "",
      intent:
        i === scheme.sets - 1
          ? "Final working set — push toward top of rep range with clean form."
          : "Working set with 1-3 reps in reserve.",
    })
  );
  return { ...exercise, sets };
}

/** Map full-gym template names onto equipment-appropriate alternatives. */
const EQUIPMENT_EXERCISE_SWAPS = {
  "Bodyweight Only": {
    "Back Squat": { name: "Bodyweight Squat", group: "Legs - Quads" },
    "Leg Press": { name: "Split Squat", group: "Legs - Quads" },
    "Hack Squat": { name: "Bulgarian Split Squat", group: "Legs - Quads" },
    "Bench Press": { name: "Push-up", group: "Chest" },
    "Incline Dumbbell Press": { name: "Feet-Elevated Push-up", group: "Chest" },
    "Dumbbell Shoulder Press": { name: "Pike Push-up", group: "Shoulders" },
    "Barbell Row": { name: "Inverted Row", group: "Back" },
    "Lat Pulldown": { name: "Pull-up", group: "Back" },
    "Seated Cable Row": { name: "Doorway Row", group: "Back" },
    "Romanian Deadlift": { name: "Single-leg RDL (bodyweight)", group: "Legs - Hamstrings" },
    Deadlift: { name: "Hip Hinge Good Morning", group: "Legs - Hamstrings" },
    "Triceps Pressdown": { name: "Diamond Push-up", group: "Triceps" },
    "Overhead Tricep Extension": { name: "Close-grip Push-up", group: "Triceps" },
    "Cable Curl": { name: "Towel Curl Iso", group: "Biceps" },
    "Dumbbell Curl": { name: "Chin-up Hold", group: "Biceps" },
    "Hammer Curl": { name: "Towel Curl Iso", group: "Biceps" },
    "Lateral Raise": { name: "Arm Circles / Y-Raise", group: "Shoulders" },
    "Cable Fly": { name: "Wide Push-up", group: "Chest" },
    "Leg Curl": { name: "Glute Bridge March", group: "Legs - Hamstrings" },
    "Leg Extension": { name: "Sissy Squat / Wall Sit", group: "Legs - Quads" },
    "Walking Lunges": { name: "Walking Lunge (bodyweight)", group: "Legs - Glutes" },
    "Standing Calf Raise": { name: "Single-leg Calf Raise", group: "Legs - Calves" },
    "Hip Thrust": { name: "Glute Bridge", group: "Legs - Glutes" },
  },
  "Home + Dumbbells": {
    "Back Squat": { name: "Goblet Squat", group: "Legs - Quads" },
    "Leg Press": { name: "Bulgarian Split Squat", group: "Legs - Quads" },
    "Hack Squat": { name: "Dumbbell Front Squat", group: "Legs - Quads" },
    "Bench Press": { name: "Dumbbell Bench Press", group: "Chest" },
    "Barbell Row": { name: "Dumbbell Row", group: "Back" },
    "Lat Pulldown": { name: "Dumbbell Pullover", group: "Back" },
    "Seated Cable Row": { name: "Two-Arm Dumbbell Row", group: "Back" },
    "Romanian Deadlift": { name: "Dumbbell RDL", group: "Legs - Hamstrings" },
    Deadlift: { name: "Dumbbell Deadlift", group: "Legs - Hamstrings" },
    "Triceps Pressdown": { name: "Dumbbell Kickback", group: "Triceps" },
    "Cable Curl": { name: "Dumbbell Curl", group: "Biceps" },
    "Cable Fly": { name: "Dumbbell Fly", group: "Chest" },
    "Leg Curl": { name: "Dumbbell Hamstring Curl", group: "Legs - Hamstrings" },
    "Leg Extension": { name: "Goblet Squat Pulse", group: "Legs - Quads" },
    "Cable Crunch": { name: "Weighted Crunch", group: "Core" },
    "Face Pull": { name: "Band / Dumbbell Face Pull", group: "Shoulders" },
  },
  "Barbell + Rack": {
    "Leg Press": { name: "Front Squat", group: "Legs - Quads" },
    "Hack Squat": { name: "Back Squat", group: "Legs - Quads" },
    "Lat Pulldown": { name: "Pull-up", group: "Back" },
    "Seated Cable Row": { name: "Barbell Row", group: "Back" },
    "Incline Dumbbell Press": { name: "Incline Barbell Press", group: "Chest" },
    "Dumbbell Shoulder Press": { name: "Overhead Press", group: "Shoulders" },
    "Triceps Pressdown": { name: "Close-grip Bench Press", group: "Triceps" },
    "Cable Curl": { name: "Barbell Curl", group: "Biceps" },
    "Cable Fly": { name: "Dumbbell Fly", group: "Chest" },
    "Leg Curl": { name: "Romanian Deadlift", group: "Legs - Hamstrings" },
    "Leg Extension": { name: "Pause Squat", group: "Legs - Quads" },
    "Cable Crunch": { name: "Hanging Knee Raise", group: "Core" },
    "Lateral Raise": { name: "Upright Row / Lateral Raise", group: "Shoulders" },
  },
};

function adaptExerciseForEquipment(exercise, equipment) {
  const swaps = EQUIPMENT_EXERCISE_SWAPS[equipment];
  if (!swaps) return exercise;
  const swap = swaps[exercise?.name];
  if (!swap) return exercise;
  return makeExercise(swap.name, swap.group || exercise.group);
}

function epley1RM(weight, reps) {
  const w = n(weight, 0);
  const r = Math.max(1, Math.min(12, n(reps, 0)));
  if (w <= 0 || r <= 0) return 0;
  if (r === 1) return w;
  return Math.round((w * (1 + r / 30)) * 2) / 2;
}

function normalizeLiftKey(name = "") {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Best estimated 1RMs from recent logs for AI load prescription. */
function extractLoadBaselines(log = []) {
  const best = {};
  (Array.isArray(log) ? log : []).forEach((entry) => {
    const exercises = entry?.session?.exercises || [];
    const done = entry?.done || {};
    const edits = entry?.sessionEdits || {};
    exercises.forEach((ex) => {
      const name = cleanText(ex?.name);
      if (!name) return;
      const key = normalizeLiftKey(name);
      if (!key) return;
      const sets = edits[ex.id]?.sets || ex.sets || [];
      const doneMap = done[ex.id] || {};
      sets.forEach((set, idx) => {
        if (doneMap[idx] === false) return;
        const weight = n(set?.completedWeight ?? set?.weight, 0);
        const repsRaw = String(set?.completedReps ?? set?.reps ?? "");
        const reps = n(repsRaw.includes("-") ? repsRaw.split("-")[0] : repsRaw, 0);
        const est = epley1RM(weight, reps);
        if (est > (best[key] || 0)) best[key] = est;
      });
    });
  });
  return best;
}

function seedWeightsFromBaselines(plan, baselines = {}) {
  if (!plan?.sessions?.length || !baselines || !Object.keys(baselines).length) return plan;
  const findBase = (name) => {
    const key = normalizeLiftKey(name);
    if (!key) return 0;
    if (baselines[key]) return baselines[key];
    // Prefer exact-ish contains matches of 2+ tokens; avoid single-token false positives
    const hit = Object.keys(baselines).find((k) => {
      if (key === k) return true;
      if (key.includes(k) && k.split(" ").length >= 2) return true;
      if (k.includes(key) && key.split(" ").length >= 2) return true;
      return false;
    });
    return hit ? baselines[hit] : 0;
  };

  return {
    ...plan,
    sessions: plan.sessions.map((sess) => ({
      ...sess,
      exercises: (sess.exercises || []).map((ex) => {
        const rm = findBase(ex.name);
        if (!rm) return ex;
        // Working load ~70% 1RM for hypertrophy-style starts
        const working = Math.round((rm * 0.7) / 2.5) * 2.5;
        if (working <= 0) return ex;
        return {
          ...ex,
          sets: (ex.sets || []).map((s) =>
            cleanText(s?.weight) ? s : { ...s, weight: `${working}` }
          ),
        };
      }),
    })),
  };
}

function localCueForGroup(group = "General") {
  const g = String(group).toLowerCase();
  if (g.includes("chest")) return "Set shoulders down and back, pause briefly in the stretched position, then press without losing rib position.";
  if (g.includes("back")) return "Start each rep by moving the shoulder blade, then drive the elbow; do not turn it into a biceps pull.";
  if (g.includes("quad") || g.includes("leg")) return "Brace before the descent, keep knee tracking clean, and own the bottom position before driving up.";
  if (g.includes("hamstring") || g.includes("glute")) return "Hinge from the hips, keep tension through the hamstrings, and finish with glutes rather than low back.";
  if (g.includes("shoulder")) return "Keep ribs stacked over pelvis and move through the shoulder, not the lower back.";
  if (g.includes("biceps") || g.includes("triceps")) return "Lock the upper arm in place and make the target muscle move the load, not momentum.";
  if (g.includes("core")) return "Exhale into the brace and keep pelvis/ribs stacked through the entire rep.";
  return "Use the largest pain-free range you can control and stop the set when position breaks.";
}

function summarizeRecentTraining(log = []) {
  return (Array.isArray(log) ? log : []).slice(0, 8).map((entry) => {
    const exercises = entry?.session?.exercises || [];
    const doneSets = Object.values(entry?.done || {}).reduce(
      (sum, doneMap) => sum + Object.values(doneMap || {}).filter(Boolean).length,
      0
    );
    return {
      title: entry?.title || entry?.session?.label || "Workout",
      dateKey: entry?.dateKey || "",
      exercises: exercises.map((ex) => ex.name).filter(Boolean).slice(0, 8),
      doneSets,
      prs: Array.isArray(entry?.prs) ? entry.prs.slice(0, 4) : [],
      coachSummary: entry?.coachSummary || "",
    };
  });
}

function makeExercise(name, group) {
  const cue = localCueForGroup(group);
  return {
    id: uid(slug(name)),
    name,
    group: group || "General",
    phase: "main",
    purpose: `High-value ${group || "general"} movement selected to drive the session goal without adding filler volume.`,
    guideTitle: `${name} guide`,
    guideUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(
      name + " proper form"
    )}`,
    instructions: `${cue} Leave 1-2 reps in reserve on the first set, then push the final set toward the top of the rep range.`,
    progression: "When all sets hit the top of the rep range at RPE 8 or lower, add 2.5kg next time and restart near the bottom of the range.",
    regression: "Reduce load by 10-15% or swap to a machine/cable version if form or joints complain.",
    substitution: "Use the closest machine, cable, dumbbell, or bodyweight pattern that trains the same joint action pain-free.",
    coachingFocus: cue,
    sets: [makeSet("8-12", 90), makeSet("8-12", 75), makeSet("10-12", 60)],
  };
}

function withTimeout(promise, ms, label = "Operation timed out") {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(label)), ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() =>
    clearTimeout(timeoutId)
  );
}

// ─── Local fallback templates ─────────────────────────────────────────────────
const LOCAL_TEMPLATES = {
  "Full Body": [
    {
      label: "Full Body A",
      focus: "Full Body",
      exercises: [
        makeExercise("Back Squat", "Legs - Quads"),
        makeExercise("Bench Press", "Chest"),
        makeExercise("Barbell Row", "Back"),
        makeExercise("Romanian Deadlift", "Legs - Hamstrings"),
        makeExercise("Lateral Raise", "Shoulders"),
        makeExercise("Plank", "Core"),
      ],
    },
    {
      label: "Full Body B",
      focus: "Full Body",
      exercises: [
        makeExercise("Leg Press", "Legs - Quads"),
        makeExercise("Incline Dumbbell Press", "Chest"),
        makeExercise("Lat Pulldown", "Back"),
        makeExercise("Dumbbell Shoulder Press", "Shoulders"),
        makeExercise("Cable Curl", "Biceps"),
        makeExercise("Triceps Pressdown", "Triceps"),
      ],
    },
    {
      label: "Full Body C",
      focus: "Full Body",
      exercises: [
        makeExercise("Deadlift", "Legs - Hamstrings"),
        makeExercise("Dips (Chest focus)", "Chest"),
        makeExercise("Seated Cable Row", "Back"),
        makeExercise("Face Pull", "Shoulders"),
        makeExercise("Hammer Curl", "Biceps"),
        makeExercise("Ab Wheel Rollout", "Core"),
      ],
    },
  ],
  "Upper / Lower": [
    {
      label: "Upper A",
      focus: "Upper",
      exercises: [
        makeExercise("Bench Press", "Chest"),
        makeExercise("Incline Dumbbell Press", "Chest"),
        makeExercise("Barbell Row", "Back"),
        makeExercise("Lat Pulldown", "Back"),
        makeExercise("Lateral Raise", "Shoulders"),
        makeExercise("Triceps Pressdown", "Triceps"),
      ],
    },
    {
      label: "Lower A",
      focus: "Lower",
      exercises: [
        makeExercise("Back Squat", "Legs - Quads"),
        makeExercise("Romanian Deadlift", "Legs - Hamstrings"),
        makeExercise("Leg Press", "Legs - Quads"),
        makeExercise("Leg Curl", "Legs - Hamstrings"),
        makeExercise("Walking Lunges", "Legs - Glutes"),
        makeExercise("Standing Calf Raise", "Legs - Calves"),
      ],
    },
    {
      label: "Upper B",
      focus: "Upper",
      exercises: [
        makeExercise("Dumbbell Shoulder Press", "Shoulders"),
        makeExercise("Cable Fly", "Chest"),
        makeExercise("Seated Cable Row", "Back"),
        makeExercise("Pull-up", "Back"),
        makeExercise("Cable Curl", "Biceps"),
        makeExercise("Overhead Tricep Extension", "Triceps"),
      ],
    },
    {
      label: "Lower B",
      focus: "Lower",
      exercises: [
        makeExercise("Deadlift", "Legs - Hamstrings"),
        makeExercise("Hack Squat", "Legs - Quads"),
        makeExercise("Hip Thrust", "Legs - Glutes"),
        makeExercise("Leg Extension", "Legs - Quads"),
        makeExercise("Seated Calf Raise", "Legs - Calves"),
        makeExercise("Cable Crunch", "Core"),
      ],
    },
  ],
  "Push / Pull / Legs": [
    {
      label: "Push",
      focus: "Chest / Shoulders / Triceps",
      exercises: [
        makeExercise("Bench Press", "Chest"),
        makeExercise("Incline Dumbbell Press", "Chest"),
        makeExercise("Dumbbell Shoulder Press", "Shoulders"),
        makeExercise("Lateral Raise", "Shoulders"),
        makeExercise("Triceps Pressdown", "Triceps"),
        makeExercise("Overhead Tricep Extension", "Triceps"),
      ],
    },
    {
      label: "Pull",
      focus: "Back / Biceps",
      exercises: [
        makeExercise("Barbell Row", "Back"),
        makeExercise("Lat Pulldown", "Back"),
        makeExercise("Seated Cable Row", "Back"),
        makeExercise("Face Pull", "Shoulders"),
        makeExercise("Dumbbell Curl", "Biceps"),
        makeExercise("Hammer Curl", "Biceps"),
      ],
    },
    {
      label: "Legs",
      focus: "Legs",
      exercises: [
        makeExercise("Back Squat", "Legs - Quads"),
        makeExercise("Romanian Deadlift", "Legs - Hamstrings"),
        makeExercise("Leg Press", "Legs - Quads"),
        makeExercise("Leg Curl", "Legs - Hamstrings"),
        makeExercise("Walking Lunges", "Legs - Glutes"),
        makeExercise("Standing Calf Raise", "Legs - Calves"),
      ],
    },
  ],
  "Bro Split": [
    {
      label: "Chest + Triceps",
      focus: "Chest",
      exercises: [
        makeExercise("Bench Press", "Chest"),
        makeExercise("Incline Dumbbell Press", "Chest"),
        makeExercise("Cable Fly", "Chest"),
        makeExercise("Triceps Pressdown", "Triceps"),
        makeExercise("Overhead Tricep Extension", "Triceps"),
      ],
    },
    {
      label: "Back + Biceps",
      focus: "Back",
      exercises: [
        makeExercise("Barbell Row", "Back"),
        makeExercise("Lat Pulldown", "Back"),
        makeExercise("Seated Cable Row", "Back"),
        makeExercise("Dumbbell Curl", "Biceps"),
        makeExercise("Hammer Curl", "Biceps"),
      ],
    },
    {
      label: "Legs",
      focus: "Legs",
      exercises: [
        makeExercise("Back Squat", "Legs - Quads"),
        makeExercise("Romanian Deadlift", "Legs - Hamstrings"),
        makeExercise("Leg Press", "Legs - Quads"),
        makeExercise("Leg Curl", "Legs - Hamstrings"),
        makeExercise("Standing Calf Raise", "Legs - Calves"),
      ],
    },
    {
      label: "Shoulders + Core",
      focus: "Shoulders",
      exercises: [
        makeExercise("Dumbbell Shoulder Press", "Shoulders"),
        makeExercise("Lateral Raise", "Shoulders"),
        makeExercise("Rear Delt Fly", "Shoulders"),
        makeExercise("Face Pull", "Shoulders"),
        makeExercise("Cable Crunch", "Core"),
      ],
    },
    {
      label: "Arms",
      focus: "Arms",
      exercises: [
        makeExercise("Barbell Curl", "Biceps"),
        makeExercise("Incline Dumbbell Curl", "Biceps"),
        makeExercise("Triceps Pressdown", "Triceps"),
        makeExercise("Overhead Tricep Extension", "Triceps"),
        makeExercise("Hammer Curl", "Biceps"),
      ],
    },
  ],
};

function buildLocalPlan({ goal, days, split, injuries, equipment = "Full Gym", baselines = {} }) {
  const templates = LOCAL_TEMPLATES[split] || LOCAL_TEMPLATES["Upper / Lower"];
  const sessions = [];

  for (let i = 0; i < days; i++) {
    const src = templates[i % templates.length];
    sessions.push({
      id: uid("sess"),
      label: src.label,
      focus: src.focus,
      focusGroups: [src.focus].filter(Boolean),
      intent: `${src.label} prioritises ${src.focus} work for ${goal}, with enough structure for the AI coach to track effort and progression.`,
      warmup: "5 minutes easy cardio, then 2 ramp-up sets for the first compound movement.",
      coachingNotes: "Watch tempo, range of motion, bracing, and whether the final reps stay inside the target RPE.",
      weekday: [1, 2, 3, 4, 5, 6, 0][i] ?? 1,
      exercises: src.exercises.map((ex) => {
        const adapted = adaptExerciseForEquipment(ex, equipment);
        const withGoal = applyGoalSets(adapted, goal);
        return {
          ...withGoal,
          id: uid(slug(withGoal.name)),
          sets: withGoal.sets.map((s) => ({ ...s })),
        };
      }),
    });
  }

  const plan = {
    id: uid("plan"),
    title: `${goal} · ${split}`,
    planName: `${goal} · ${split}`,
    splitStyle: split,
    daysPerWeek: days,
    aiGenerated: false,
    notes: injuries || "",
    startDate: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sessions,
  };
  return seedWeightsFromBaselines(plan, baselines);
}

// Ease of use helper: quick start using recent data + adaptive mesocycle
async function quickStartFromRecent(profile = {}, recentPlan = null) {
  try {
    const { buildNextMesocyclePlan, loadWorkoutPlan, getWorkoutsForDateRange } = await import("./workoutStore");
    const plan = recentPlan || await loadWorkoutPlan();
    if (plan) {
      const adapted = await buildNextMesocyclePlan(plan, { useReview: true });
      return adapted;
    }
  } catch {}
  return null;
}

function normalizePlan(raw, meta = {}, baselines = {}) {
  // generateWorkout already store-normalises; keep AI metadata and fill gaps only
  const sessions = (raw?.sessions || [])
    .map((sess, i) => ({
      id: sess.id || uid("sess"),
      label: sess.label || `Session ${i + 1}`,
      focus: sess.focus || "",
      intent: sess.intent || sess.rationale || "",
      warmup: sess.warmup || "",
      coachingNotes: sess.coachingNotes || "",
      focusGroups: Array.isArray(sess.focusGroups) ? sess.focusGroups : [],
      weekday: typeof sess.weekday === "number" ? sess.weekday : [1, 2, 3, 4, 5, 6, 0][i] ?? 1,
      exercises: (sess.exercises || [])
        .map((ex, j) => ({
          id: ex.id || uid(slug(ex.name || "ex")),
          name: ex.name || `Exercise ${j + 1}`,
          group: ex.group || "General",
          phase: ex.phase || "main",
          purpose: ex.purpose || ex.rationale || "",
          guideTitle: ex.guideTitle || `${ex.name} guide`,
          guideUrl:
            ex.guideUrl ||
            `https://www.youtube.com/results?search_query=${encodeURIComponent(
              (ex.name || "") + " proper form"
            )}`,
          instructions: ex.instructions || "Use controlled reps and good form.",
          progression: ex.progression || "",
          regression: ex.regression || "",
          substitution: ex.substitution || "",
          coachingFocus: ex.coachingFocus || ex.formCue || "",
          sets: (ex.sets?.length ? ex.sets : [makeSet()]).map((s) => ({
            reps: s.reps || "8-12",
            rest: Number(s.rest) || 75,
            weight: s.weight || "",
            tut: s.tut || "",
            targetRpe: s.targetRpe || s.rpeTarget || "",
            intent: s.intent || "",
          })),
        }))
        .filter((ex) => ex.name),
    }))
    .filter((s) => s.exercises.length > 0);

  if (!sessions.length) throw new Error("No valid sessions in AI response");

  const plan = {
    ...raw,
    id: raw?.id || uid("plan"),
    title: raw?.title || raw?.planName || `${meta.goal} Plan`,
    planName: raw?.planName || raw?.title || `${meta.goal} Plan`,
    splitStyle: raw?.splitStyle || meta.split,
    daysPerWeek: Number(raw?.daysPerWeek) || meta.days || sessions.length,
    aiGenerated: raw?.aiGenerated !== false,
    notes: cleanText(raw?.notes) || meta.injuries || "",
    planSummary: raw?.planSummary || "",
    progressionModel: raw?.progressionModel || "",
    recoveryRules: Array.isArray(raw?.recoveryRules) ? raw.recoveryRules : [],
    startDate: raw?.startDate || new Date().toISOString(),
    createdAt: raw?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sessions,
  };
  return seedWeightsFromBaselines(plan, baselines);
}

// ─── Sub-components ───────────────────────────────────────────────────────────
function StepDots({ step, total }) {
  return (
    <View style={s.dots}>
      {Array.from({ length: total }).map((_, i) => (
        <View
          key={i}
          style={[s.dot, i === step && s.dotActive, i < step && s.dotDone]}
        />
      ))}
    </View>
  );
}

function Chip({ label, sub, icon, selected, onPress, wide }) {
  return (
    <TouchableOpacity
      style={[s.chip, selected && s.chipSel, wide && s.chipWide]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      {icon ? <Text style={s.chipIcon}>{icon}</Text> : null}
      <Text style={[s.chipLabel, selected && s.chipLabelSel]}>{label}</Text>
      {sub ? <Text style={s.chipSub}>{sub}</Text> : null}
    </TouchableOpacity>
  );
}

function ExercisePicker({ visible, onClose, onPick }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(null);
  const all = useMemo(() => flattenExerciseLibrary(), []);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((ex) => {
      if (group && ex.group !== group) return false;
      if (!q) return true;
      return ex.name.toLowerCase().includes(q);
    });
  }, [all, query, group]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={s.pickerRoot}>
        <View style={s.pickerHeader}>
          <Text style={s.pickerTitle}>Pick an Exercise</Text>
          <TouchableOpacity onPress={onClose} style={s.pickerClose}>
            <Text style={{ color: MUTED, fontWeight: "700" }}>Cancel</Text>
          </TouchableOpacity>
        </View>

        <TextInput
          style={s.pickerSearch}
          placeholder="Search exercises..."
          placeholderTextColor={MUTED}
          value={query}
          onChangeText={setQuery}
          autoFocus
        />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={s.pickerGroupBar}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}
        >
          {[null, ...MUSCLE_GROUPS].map((g) => (
            <TouchableOpacity
              key={g || "all"}
              style={[s.groupChip, group === g && s.groupChipSel]}
              onPress={() => setGroup(g)}
            >
              <Text style={[s.groupChipTxt, group === g && s.groupChipTxtSel]}>
                {g || "All"}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView contentContainerStyle={s.pickerList}>
          {filtered.slice(0, 80).map((ex) => (
            <TouchableOpacity
              key={ex.name}
              style={s.pickerItem}
              onPress={() => {
                onPick(ex);
                onClose();
              }}
            >
              <Text style={s.pickerItemName}>{ex.name}</Text>
              <Text style={s.pickerItemGroup}>{ex.group}</Text>
            </TouchableOpacity>
          ))}
          {!filtered.length && (
            <Text style={[s.muted, { padding: 24, textAlign: "center" }]}>
              No exercises found
            </Text>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
const TOTAL_STEPS = 5;

export default function WorkoutBuilder({ onBack, onApproved }) {
  // Wizard
  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState("Build Muscle");
  const [experience, setExperience] = useState("Intermediate");
  const [equipment, setEquipment] = useState("Full Gym");
  const [days, setDays] = useState(4);
  const [split, setSplit] = useState("Upper / Lower");
  const [injuries, setInjuries] = useState("");
  const [coachBrief, setCoachBrief] = useState("");
  const [focusAreas, setFocusAreas] = useState([]);

  // Generation
  const [generating, setGenerating] = useState(false);
  const [genStatus, setGenStatus] = useState("");

  // Editor
  const [plan, setPlan] = useState(null);
  const [activeSessionIdx, setActiveSessionIdx] = useState(0);
  const [saving, setSaving] = useState(false);

  // Exercise picker
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerSessionId, setPickerSessionId] = useState(null);
  const [pickerReplaceIdx, setPickerReplaceIdx] = useState(null);

  const [equipmentPhoto, setEquipmentPhoto] = useState("");
  const [equipmentVision, setEquipmentVision] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  // Profile-driven smart defaults for ease of use
  useEffect(() => {
    loadProfile().then((profile) => {
      if (profile) {
        if (profile.trainingDays) {
          const d = Math.max(3, Math.min(6, n(profile.trainingDays, 4)));
          setDays(d);
          suggestSplit(d);
        }
        if (profile.goal) {
          const g = cleanText(profile.goal);
          if (g) setGoal(g.includes("muscle") ? "Build Muscle" : g.includes("fat") ? "Lose Fat" : g);
        }
      }
    }).catch(() => {});
  }, []);

  const toggleFocus = (g) =>
    setFocusAreas((prev) =>
      prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]
    );

  const suggestSplit = (d) => {
    const opts = SPLITS_BY_DAYS[d] || SPLITS_BY_DAYS[4];
    setSplit(opts[0]);
  };



const pickEquipmentPhoto = async (useCamera = false) => {
  try {
    setPhotoBusy(true);
    const permission = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (permission?.status !== "granted") {
      Alert.alert(
        "Permission needed",
        useCamera ? "Camera access is required." : "Photo library access is required."
      );
      return;
    }

    const picker = useCamera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
    const result = await picker({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
      base64: true,
    });

    if (result?.canceled) return;
    const asset = result?.assets?.[0];
    if (!asset?.base64) {
      Alert.alert("No image data", "Please try another photo.");
      return;
    }

    setEquipmentPhoto(asset.uri || "");
    setEquipmentVision(null);
    const vision = await withTimeout(
      suggestExercisesFromEquipmentPhoto({
        base64: asset.base64,
        mimeType: asset.mimeType || "image/jpeg",
        equipment,
        goal,
        experience,
      }),
      20000,
      "Equipment scan timed out"
    );
    setEquipmentVision(vision);
  } catch (e) {
    console.log("Equipment photo scan failed", e);
    Alert.alert("Photo scan failed", e?.message || "Could not analyse that equipment photo.");
  } finally {
    setPhotoBusy(false);
  }
};

const addSuggestedExerciseToSession = (sessId, suggestion) => {
  if (!suggestion?.name) return;
  const newEx = makeExercise(suggestion.name, suggestion.group || "General");
  mutatePlan((prev) => ({
    sessions: prev.sessions.map((sess) =>
      sess.id !== sessId
        ? sess
        : {
            ...sess,
            exercises: [...sess.exercises, newEx],
          }
    ),
  }));
};

  const handleGenerate = async () => {
    setGenerating(true);
    setGenStatus("Sending to AI...");

    try {
      const [savedProfile, workoutLog, trainerMemory] = await Promise.all([
        loadProfile().catch(() => null),
        loadWorkoutLog().catch(() => []),
        buildAITrainerMemoryContext().catch(() => ""),
      ]);
      const loadBaselines = extractLoadBaselines(workoutLog);
      let weeklyReviewBrief = "";
      try {
        const { buildWeeklyReview } = await import("../lib/weeklyReviewEngine");
        const review = await buildWeeklyReview(new Date());
        if (review) {
          weeklyReviewBrief = [
            `Score ${review.score}/100 (${review.label})`,
            review.nextFocus?.title ? `Next focus: ${review.nextFocus.title}` : "",
            review.workout?.completed != null ? `Workouts done: ${review.workout.completed}` : "",
            review.nutrition?.avgProtein != null
              ? `Avg protein: ${review.nutrition.avgProtein}g`
              : "",
            Array.isArray(review.risks) && review.risks.length
              ? `Risks: ${review.risks.slice(0, 3).join("; ")}`
              : "",
          ]
            .filter(Boolean)
            .join(". ");
        }
      } catch {}
      const profile = {
        name: savedProfile?.name || "",
        bio: savedProfile?.bio || "",
        sex: savedProfile?.sex || "",
        age: savedProfile?.age || "",
        weight: savedProfile?.weightKg || savedProfile?.weight || "",
        savedProfile,
        recentTraining: summarizeRecentTraining(workoutLog),
        trainerMemory,
        oneRepMaxes: loadBaselines,
        weeklyReview: weeklyReviewBrief,
        goal,
        experience,
        equipment,
        days,
        trainingDays: days,
        split,
        injuries: injuries.trim() || "None",
        coachBrief: coachBrief.trim(),
        focusAreas: focusAreas.length ? focusAreas : ["Balanced"],
        trainingStyle:
          goal === "Strength"
            ? "Strength"
            : goal === "General Health"
            ? "Balanced"
            : "Hypertrophy",
        sessionMinutes: experience === "Beginner" ? 45 : 60,
        recovery: experience === "Beginner" ? "Extra rest needed" : "Average",
        qualityStandard: "High-value personal trainer plan. No generic filler.",
        equipmentPhotoDetected: equipmentVision?.detectedEquipment || [],
        equipmentSuggestedExercises: (equipmentVision?.suggestedExercises || []).map((x) => x.name),
        equipmentPhotoNotes: equipmentVision?.notes || "",
      };

      setGenStatus("Building your plan...");
      // AI plan JSON is large — allow enough time (inner Gemini timeout + buffer)
      const aiResult = await withTimeout(
        generateWorkout(profile),
        55000,
        "AI generation timed out"
      );
      setGenStatus("Finalising...");
      const newPlan = normalizePlan(aiResult, { goal, split, days, injuries }, loadBaselines);
      setPlan(newPlan);
      setActiveSessionIdx(0);
    } catch (err) {
      console.log("AI generate failed:", err?.message);
      setGenStatus("Building library plan...");
      try {
        const { buildLibraryBackedPlan } = await import("./workoutStore");
        let review = null;
        try {
          const { buildWeeklyReview } = await import("../lib/weeklyReviewEngine");
          review = await buildWeeklyReview(new Date());
        } catch {}
        const log = await loadWorkoutLog().catch(() => []);
        const loadBaselines = extractLoadBaselines(log);
        // Map estimated 1RMs into PB map (working seed uses 85% of best later)
        const recentPBMap = {};
        Object.entries(loadBaselines).forEach(([name, rm]) => {
          recentPBMap[name] = Math.round(Number(rm) * 0.9 * 4) / 4;
        });
        const libraryPlan = await buildLibraryBackedPlan({
          goal,
          days,
          split,
          equipment,
          injuries,
          focusAreas,
          recentPBMap,
          review,
        });
        setPlan(
          seedWeightsFromBaselines(
            {
              ...libraryPlan,
              aiGenerated: false,
              source: libraryPlan?.source || "library_backed",
            },
            loadBaselines
          )
        );
        setActiveSessionIdx(0);
        Alert.alert(
          "AI Unavailable",
          "Loaded an equipment-matched plan from your exercise library, recent loads, and weekly review. Edit freely before approving."
        );
      } catch (fallbackErr) {
        console.log("Library fallback failed:", fallbackErr?.message);
        await new Promise((r) => setTimeout(r, 200));
        const log = await loadWorkoutLog().catch(() => []);
        const loadBaselines = extractLoadBaselines(log);
        const fb = buildLocalPlan({
          goal,
          days,
          split,
          injuries,
          equipment,
          baselines: loadBaselines,
        });
        setPlan(fb);
        setActiveSessionIdx(0);
        Alert.alert(
          "AI Unavailable",
          "A template fallback plan has been loaded. You can edit it before approving."
        );
      }
    } finally {
      setGenerating(false);
      setGenStatus("");
    }
  };

  const handleAdaptExisting = async () => {
    setGenerating(true);
    setGenStatus("Adapting from your current plan...");
    try {
      const adapted = await withTimeout(quickStartFromRecent(), 15000, "Adapt timed out");
      if (!adapted?.sessions?.length) {
        Alert.alert("No plan to adapt", "Build a new plan first, or approve one so Kirox can adapt the next mesocycle.");
        return;
      }
      let loadBaselines = {};
      try {
        const log = await loadWorkoutLog().catch(() => []);
        loadBaselines = extractLoadBaselines(log);
      } catch {}
      setPlan(
        seedWeightsFromBaselines(
          {
            ...adapted,
            aiGenerated: false,
            title: adapted.title || `${goal} · Adapted`,
            planName: adapted.planName || adapted.title || `${goal} · Adapted`,
          },
          loadBaselines
        )
      );
      setActiveSessionIdx(0);
    } catch (e) {
      Alert.alert("Adapt failed", e?.message || "Could not adapt your current plan.");
    } finally {
      setGenerating(false);
      setGenStatus("");
    }
  };

  const mutatePlan = (fn) => {
    setPlan((prev) => ({ ...prev, ...fn(prev) }));
  };

  const updateSet = (sessId, exId, si, field, value) => {
    mutatePlan((prev) => ({
      sessions: prev.sessions.map((sess) =>
        sess.id !== sessId
          ? sess
          : {
              ...sess,
              exercises: sess.exercises.map((ex) =>
                ex.id !== exId
                  ? ex
                  : {
                      ...ex,
                      sets: ex.sets.map((set, i) =>
                        i !== si
                          ? set
                          : {
                              ...set,
                              [field]: field === "rest" ? value.replace(/\D/g, "") : value,
                            }
                      ),
                    }
              ),
            }
      ),
    }));
  };

  const addSet = (sessId, exId) => {
    mutatePlan((prev) => ({
      sessions: prev.sessions.map((sess) =>
        sess.id !== sessId
          ? sess
          : {
              ...sess,
              exercises: sess.exercises.map((ex) =>
                ex.id !== exId
                  ? ex
                  : {
                      ...ex,
                      sets: [...ex.sets, { ...(ex.sets[ex.sets.length - 1] || makeSet()) }],
                    }
              ),
            }
      ),
    }));
  };

  const removeSet = (sessId, exId, si) => {
    mutatePlan((prev) => ({
      sessions: prev.sessions.map((sess) =>
        sess.id !== sessId
          ? sess
          : {
              ...sess,
              exercises: sess.exercises.map((ex) =>
                ex.id !== exId || ex.sets.length <= 1
                  ? ex
                  : {
                      ...ex,
                      sets: ex.sets.filter((_, i) => i !== si),
                    }
              ),
            }
      ),
    }));
  };

  const removeExercise = (sessId, exId) => {
    mutatePlan((prev) => ({
      sessions: prev.sessions.map((sess) =>
        sess.id !== sessId
          ? sess
          : {
              ...sess,
              exercises: sess.exercises.filter((ex) => ex.id !== exId),
            }
      ),
    }));
  };

  const openPicker = (sessId, replaceIdx = null) => {
    setPickerSessionId(sessId);
    setPickerReplaceIdx(replaceIdx);
    setPickerVisible(true);
  };

  const onPickExercise = (picked) => {
    const newEx = makeExercise(picked.name, picked.group);
    mutatePlan((prev) => ({
      sessions: prev.sessions.map((sess) =>
        sess.id !== pickerSessionId
          ? sess
          : {
              ...sess,
              exercises:
                pickerReplaceIdx === null
                  ? [...sess.exercises, newEx]
                  : sess.exercises.map((ex, i) => (i === pickerReplaceIdx ? newEx : ex)),
            }
      ),
    }));
  };

  const handleApprove = async () => {
    if (!plan?.sessions?.length || saving) return;

    setSaving(true);

    try {
      await withTimeout(saveWorkoutPlan(plan), 12000, "Saving plan timed out");

      try {
        await withTimeout(
          approveAndScheduleCurrentPlan({ startDate: new Date().toISOString() }),
          12000,
          "Scheduling timed out"
        );
      } catch (scheduleErr) {
        console.log("Schedule non-fatal:", scheduleErr?.message || scheduleErr);
      }

      onApproved?.();
    } catch (e) {
      console.log("Approve error:", e?.message || e);
      Alert.alert("Error", "Could not activate the plan. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (generating) {
    return (
      <SafeAreaView style={[s.root, s.center]}>
        <Text style={{ fontSize: 52, marginBottom: 20 }}>🏋️</Text>
        <ActivityIndicator color={ACC} size="large" />
        <Text style={[s.heading, { marginTop: 20, textAlign: "center" }]}>
          Building your plan
        </Text>
        <Text style={[s.muted, { textAlign: "center", marginTop: 8 }]}>
          {genStatus}
        </Text>
        <Text style={[s.muted, { textAlign: "center", marginTop: 6, fontSize: 12 }]}>
          {goal} · {split} · {days} days · {experience}
        </Text>
      </SafeAreaView>
    );
  }

  if (plan) {
    const sess = plan.sessions[activeSessionIdx] || plan.sessions[0];

    return (
      <SafeAreaView style={s.root}>
        <ExercisePicker
          visible={pickerVisible}
          onClose={() => setPickerVisible(false)}
          onPick={onPickExercise}
        />

        <View style={s.header}>
          <TouchableOpacity
            onPress={() => {
              setPlan(null);
              setStep(0);
            }}
            style={s.hBtn}
          >
            <Text style={s.hBtnTxt}>← Rebuild</Text>
          </TouchableOpacity>
          <Text style={s.hTitle}>Review & Edit</Text>
          <View style={{ width: 70 }} />
        </View>

        <View style={s.metaBar}>
          <Text style={s.metaTitle}>{plan.title}</Text>
          <Text style={s.metaSub}>
            {plan.splitStyle} · {plan.daysPerWeek} days ·{" "}
            <Text style={{ color: plan.aiGenerated ? ACC : WARN }}>
              {plan.aiGenerated ? "✦ AI generated" : "⚡ Fallback plan"}
            </Text>
          </Text>
        </View>

        {equipmentVision?.suggestedExercises?.length ? (
          <View style={s.visionCard}>
            <Text style={s.visionTitle}>AI equipment suggestions</Text>
            <Text style={s.visionSub}>
              {equipmentVision?.detectedEquipment?.length
                ? `Detected: ${equipmentVision.detectedEquipment.join(", ")}`
                : "Kirox found a few exercises that match your setup."}
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.visionChipRow}>
              {(equipmentVision.suggestedExercises || []).map((suggestion, idx) => (
                <TouchableOpacity
                  key={`${suggestion.name}_${idx}`}
                  style={s.visionChip}
                  onPress={() => addSuggestedExerciseToSession(sess.id, suggestion)}
                >
                  <Text style={s.visionChipTitle}>+ {suggestion.name}</Text>
                  <Text style={s.visionChipSub}>{suggestion.group || "General"}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={s.tabBar}
          contentContainerStyle={s.tabBarContent}
        >
          {plan.sessions.map((se, i) => (
            <TouchableOpacity
              key={se.id}
              style={[s.tab, activeSessionIdx === i && s.tabActive]}
              onPress={() => setActiveSessionIdx(i)}
            >
              <Text style={[s.tabTxt, activeSessionIdx === i && s.tabTxtActive]}>
                {se.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView contentContainerStyle={s.edPad} showsVerticalScrollIndicator={false}>
          <Text style={[s.muted, { marginBottom: 14, fontSize: 12 }]}>
            Tap an exercise name to swap it. Use ✕ to remove it. Add sets with +.
          </Text>

          {(sess?.intent || sess?.warmup || sess?.coachingNotes) ? (
            <View style={s.sessionCoachCard}>
              {!!sess?.intent && (
                <>
                  <Text style={s.coachMiniLabel}>SESSION INTENT</Text>
                  <Text style={s.coachMiniText}>{sess.intent}</Text>
                </>
              )}
              {!!sess?.warmup && (
                <>
                  <Text style={s.coachMiniLabel}>WARMUP</Text>
                  <Text style={s.coachMiniText}>{sess.warmup}</Text>
                </>
              )}
              {!!sess?.coachingNotes && (
                <>
                  <Text style={s.coachMiniLabel}>AI COACH WATCHES</Text>
                  <Text style={s.coachMiniText}>{sess.coachingNotes}</Text>
                </>
              )}
            </View>
          ) : null}

          {(sess?.exercises || []).map((ex, exIdx) => (
            <View key={ex.id} style={s.exCard}>
              <View style={s.exHeader}>
                <TouchableOpacity style={{ flex: 1 }} onPress={() => openPicker(sess.id, exIdx)}>
                  <Text style={s.exName}>
                    {ex.name} <Text style={{ color: ACC, fontSize: 12 }}>↔ swap</Text>
                  </Text>
                  <Text style={s.exGroup}>{ex.group}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() =>
                    Alert.alert("Remove exercise?", ex.name, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Remove",
                        style: "destructive",
                        onPress: () => removeExercise(sess.id, ex.id),
                      },
                    ])
                  }
                  style={s.removeBtn}
                >
                  <Text style={{ color: RED, fontWeight: "900", fontSize: 16 }}>✕</Text>
                </TouchableOpacity>
              </View>

              {(ex.purpose || ex.coachingFocus || ex.progression || ex.regression || ex.substitution) ? (
                <View style={s.exerciseCoachBox}>
                  {!!ex.purpose && <Text style={s.exerciseCoachText}><Text style={s.exerciseCoachLabel}>Why: </Text>{ex.purpose}</Text>}
                  {!!ex.coachingFocus && <Text style={s.exerciseCoachText}><Text style={s.exerciseCoachLabel}>Live cue: </Text>{ex.coachingFocus}</Text>}
                  {!!ex.progression && <Text style={s.exerciseCoachText}><Text style={s.exerciseCoachLabel}>Progress: </Text>{ex.progression}</Text>}
                  {!!ex.regression && <Text style={s.exerciseCoachText}><Text style={s.exerciseCoachLabel}>Regress: </Text>{ex.regression}</Text>}
                  {!!ex.substitution && <Text style={s.exerciseCoachText}><Text style={s.exerciseCoachLabel}>Swap: </Text>{ex.substitution}</Text>}
                </View>
              ) : null}

              <View style={s.setHeader}>
                <Text style={[s.colH, { flex: 0.5 }]}>#</Text>
                <Text style={s.colH}>Reps</Text>
                <Text style={s.colH}>Rest (s)</Text>
                <Text style={s.colH}>Weight</Text>
                <Text style={s.colH}>Tempo</Text>
                <Text style={[s.colH, { flex: 0.5 }]}> </Text>
              </View>

              {ex.sets.map((set, si) => (
                <View key={si} style={s.setRow}>
                  <Text style={[s.setNum, { flex: 0.5 }]}>{si + 1}</Text>

                  <TextInput
                    style={s.setInput}
                    value={String(set.reps)}
                    onChangeText={(v) => updateSet(sess.id, ex.id, si, "reps", v)}
                    placeholder="8-12"
                    placeholderTextColor={MUTED}
                  />

                  <TextInput
                    style={s.setInput}
                    value={String(set.rest)}
                    onChangeText={(v) => updateSet(sess.id, ex.id, si, "rest", v)}
                    keyboardType="numeric"
                    placeholder="75"
                    placeholderTextColor={MUTED}
                  />

                  <TextInput
                    style={s.setInput}
                    value={String(set.weight)}
                    onChangeText={(v) => updateSet(sess.id, ex.id, si, "weight", v)}
                    placeholder="kg"
                    placeholderTextColor={MUTED}
                  />

                  <TextInput
                    style={s.setInput}
                    value={String(set.tut || "2-1-2")}
                    onChangeText={(v) => updateSet(sess.id, ex.id, si, "tut", v)}
                    placeholder="2-1-2"
                    placeholderTextColor={MUTED}
                  />

                  <TouchableOpacity
                    onPress={() => removeSet(sess.id, ex.id, si)}
                    disabled={ex.sets.length <= 1}
                    style={[s.setIconBtn, { flex: 0.5 }]}
                  >
                    <Text
                      style={{
                        color: ex.sets.length <= 1 ? STR : RED,
                        fontSize: 18,
                        fontWeight: "900",
                      }}
                    >
                      −
                    </Text>
                  </TouchableOpacity>
                </View>
              ))}

              <TouchableOpacity style={s.addSetBtn} onPress={() => addSet(sess.id, ex.id)}>
                <Text style={s.addSetTxt}>+ Add set</Text>
              </TouchableOpacity>
            </View>
          ))}

          <TouchableOpacity style={s.addExBtn} onPress={() => openPicker(sess.id, null)}>
            <Text style={s.addExTxt}>+ Add Exercise to {sess?.label}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.approveBtn, saving && s.btnDisabled]}
            onPress={handleApprove}
            disabled={saving}
          >
            {saving ? (
              <View style={s.row}>
                <ActivityIndicator color="#fff" />
                <Text style={s.approveTxt}>Activating...</Text>
              </View>
            ) : (
              <Text style={s.approveTxt}>✓ Approve & Activate Plan</Text>
            )}
          </TouchableOpacity>

          <View style={{ height: 50 }} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const canNext =
    step === 0
      ? !!goal
      : step === 1
      ? !!experience
      : step === 2
      ? !!equipment
      : step === 3
      ? days >= 3 && !!split
      : true;

  const goNext = () => (step < TOTAL_STEPS - 1 ? setStep((p) => p + 1) : handleGenerate());
  const goBack = () => (step === 0 ? onBack?.() : setStep((p) => p - 1));

  const renderStep = () => {
    switch (step) {
      case 0:
        return (
          <>
            <Text style={s.stepQ}>What is your primary goal?</Text>
            <Text style={s.stepHint}>This shapes exercise selection and rep ranges.</Text>
            <View style={s.chips}>
              {GOALS.map((g) => (
                <Chip
                  key={g.id}
                  wide
                  icon={g.icon}
                  label={g.id}
                  sub={g.desc}
                  selected={goal === g.id}
                  onPress={() => setGoal(g.id)}
                />
              ))}
            </View>
          </>
        );
      case 1:
        return (
          <>
            <Text style={s.stepQ}>Experience level?</Text>
            <Text style={s.stepHint}>
              Affects volume, rest periods, and exercise complexity.
            </Text>
            <View style={s.chips}>
              {EXPERIENCE.map((e) => (
                <Chip
                  key={e.id}
                  wide
                  label={e.id}
                  sub={e.desc}
                  selected={experience === e.id}
                  onPress={() => setExperience(e.id)}
                />
              ))}
            </View>
          </>
        );
      case 2:
        return (
          <>
            <Text style={s.stepQ}>What equipment do you have?</Text>
            <Text style={s.stepHint}>Exercises will be matched to your setup.</Text>
            <View style={s.chips}>
              {EQUIPMENT_OPTS.map((e) => (
                <Chip
                  key={e.id}
                  wide
                  icon={e.icon}
                  label={e.id}
                  sub={e.desc}
                  selected={equipment === e.id}
                  onPress={() => setEquipment(e.id)}
                />
              ))}
            </View>

            <View style={s.photoCard}>
              <Text style={s.photoTitle}>Upload your equipment photo</Text>
              <Text style={s.photoSub}>Kirox can look at your setup and suggest exercises before the plan is generated.</Text>

              <View style={s.photoBtnRow}>
                <TouchableOpacity style={s.photoBtn} onPress={() => pickEquipmentPhoto(true)} disabled={photoBusy}>
                  <Text style={s.photoBtnText}>📸 Camera</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.photoBtn} onPress={() => pickEquipmentPhoto(false)} disabled={photoBusy}>
                  <Text style={s.photoBtnText}>{photoBusy ? "Scanning..." : "🖼️ Library"}</Text>
                </TouchableOpacity>
              </View>

              {equipmentPhoto ? <Image source={{ uri: equipmentPhoto }} style={s.photoPreview} resizeMode="cover" /> : null}

              {equipmentVision?.detectedEquipment?.length ? (
                <Text style={s.detectedLine}>Detected: {equipmentVision.detectedEquipment.join(", ")}</Text>
              ) : null}

              {(equipmentVision?.suggestedExercises || []).length ? (
                <View style={s.suggestWrap}>
                  {(equipmentVision.suggestedExercises || []).map((suggestion, idx) => (
                    <View key={`${suggestion.name}_${idx}`} style={s.suggestChip}>
                      <Text style={s.suggestChipTitle}>{suggestion.name}</Text>
                      <Text style={s.suggestChipSub}>{suggestion.group || "General"}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          </>
        );
      case 3:
        return (
          <>
            <Text style={s.stepQ}>Schedule</Text>
            <Text style={s.stepHint}>How many days per week can you train?</Text>
            <View style={s.chips}>
              {[3, 4, 5, 6].map((d) => (
                <Chip
                  key={d}
                  label={`${d} days`}
                  selected={days === d}
                  onPress={() => {
                    setDays(d);
                    suggestSplit(d);
                  }}
                />
              ))}
            </View>
            <Text style={[s.fieldLabel, { marginTop: 20 }]}>Training split</Text>
            <View style={s.chips}>
              {(SPLITS_BY_DAYS[days] || SPLITS_BY_DAYS[4]).map((sp) => (
                <Chip
                  key={sp}
                  wide
                  label={sp}
                  selected={split === sp}
                  onPress={() => setSplit(sp)}
                />
              ))}
            </View>
          </>
        );
      case 4:
        return (
          <>
            <Text style={s.stepQ}>Focus areas & limitations</Text>
            <Text style={s.stepHint}>
              Optional — but the more detail you give, the better.
            </Text>
            <Text style={[s.fieldLabel, { marginTop: 12 }]}>
              Coach brief
            </Text>
            <TextInput
              style={s.textArea}
              placeholder="Tell Kirox the real story: weak points, schedule, lifts you love or hate, what failed before, sport demands, recovery, sleep, motivation..."
              placeholderTextColor={MUTED}
              multiline
              value={coachBrief}
              onChangeText={setCoachBrief}
            />
            <Text style={[s.fieldLabel, { marginTop: 16 }]}>
              Injuries / things to avoid
            </Text>
            <TextInput
              style={s.textArea}
              placeholder="e.g. bad left shoulder, no running, skip barbell squats, home gym only..."
              placeholderTextColor={MUTED}
              multiline
              value={injuries}
              onChangeText={setInjuries}
            />
            <Text style={[s.fieldLabel, { marginTop: 16 }]}>
              Priority muscle groups (optional)
            </Text>
            <View style={s.chips}>
              {MUSCLE_GROUPS.map((g) => (
                <Chip
                  key={g}
                  label={g}
                  selected={focusAreas.includes(g)}
                  onPress={() => toggleFocus(g)}
                />
              ))}
            </View>
          </>
        );
      default:
        return null;
    }
  };

  return (
    <SafeAreaView style={s.root}>
      <View style={s.header}>
        <TouchableOpacity onPress={goBack} style={s.hBtn}>
          <Text style={s.hBtnTxt}>‹ Back</Text>
        </TouchableOpacity>
        <Text style={s.hTitle}>Workout Builder</Text>
        <View style={{ width: 70 }} />
      </View>

      <StepDots step={step} total={TOTAL_STEPS} />

      <ScrollView contentContainerStyle={s.wizPad} showsVerticalScrollIndicator={false}>
        {step > 0 && (
          <View style={s.summaryBar}>
            <Text style={s.summaryChip}>{goal}</Text>
            {step > 1 && <Text style={s.summaryChip}>{experience}</Text>}
            {step > 2 && <Text style={s.summaryChip}>{equipment}</Text>}
            {step > 3 && (
              <Text style={s.summaryChip}>
                {days}d · {split}
              </Text>
            )}
          </View>
        )}

        {renderStep()}

        <TouchableOpacity
          style={[s.nextBtn, !canNext && s.btnDisabled]}
          onPress={goNext}
          disabled={!canNext}
        >
          <Text style={s.nextBtnTxt}>
            {step < TOTAL_STEPS - 1 ? "Next →" : "Generate My Plan ✨"}
          </Text>
        </TouchableOpacity>

        {/* Adapt current plan using weekly review volume/focus instead of a full AI rebuild */}
        {step === TOTAL_STEPS - 1 && (
          <TouchableOpacity
            style={[s.secondaryBtn, { marginTop: 10 }]}
            onPress={handleAdaptExisting}
            disabled={generating}
          >
            <Text style={s.secondaryBtnText}>
              ⚡ Adapt Current Plan (weekly review)
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  center: { justifyContent: "center", alignItems: "center" },
  heading: { color: TEXT, fontSize: 22, fontWeight: "900" },
  muted: { color: MUTED, fontSize: 13 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: STR,
  },
  hTitle: { color: TEXT, fontWeight: "900", fontSize: 15 },
  hBtn: { width: 70 },
  hBtnTxt: { color: MUTED, fontWeight: "700", fontSize: 14 },

  dots: {
    flexDirection: "row",
    justifyContent: "center",
    paddingVertical: 14,
    gap: 6,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: STR },
  dotActive: { backgroundColor: ACC, width: 24 },
  dotDone: { backgroundColor: GREEN },

  wizPad: { padding: 20, paddingBottom: 50 },
  stepQ: { color: TEXT, fontSize: 22, fontWeight: "900", marginBottom: 6 },
  stepHint: { color: MUTED, fontSize: 13, marginBottom: 16 },
  fieldLabel: {
    color: MUTED,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    marginBottom: 8,
  },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 4 },
  chip: {
    borderWidth: 1,
    borderColor: STR,
    backgroundColor: CARD,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    minWidth: "45%",
    alignItems: "center",
  },
  chipWide: { width: "100%" },
  chipSel: { borderColor: ACC, backgroundColor: "rgba(31,111,235,0.18)" },
  chipIcon: { fontSize: 20, marginBottom: 4 },
  chipLabel: { color: MUTED, fontWeight: "700", fontSize: 14, textAlign: "center" },
  chipLabelSel: { color: TEXT },
  chipSub: { color: MUTED, fontSize: 11, textAlign: "center", marginTop: 2 },

  summaryBar: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 16 },
  summaryChip: {
    backgroundColor: CARD2,
    borderWidth: 1,
    borderColor: STR,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
    color: TEXT,
    fontSize: 12,
    fontWeight: "700",
  },

  textArea: {
    backgroundColor: CARD,
    color: TEXT,
    padding: 14,
    borderRadius: 12,
    minHeight: 90,
    textAlignVertical: "top",
    borderWidth: 1,
    borderColor: STR,
    fontSize: 14,
  },



photoCard: {
  marginTop: 14,
  backgroundColor: CARD,
  borderWidth: 1,
  borderColor: STR,
  borderRadius: 16,
  padding: 14,
},
photoTitle: { color: TEXT, fontWeight: "900", fontSize: 15 },
photoSub: { color: MUTED, fontSize: 12, lineHeight: 18, marginTop: 4 },
photoBtnRow: { flexDirection: "row", gap: 10, marginTop: 12 },
photoBtn: {
  flex: 1,
  backgroundColor: CARD2,
  borderWidth: 1,
  borderColor: STR,
  borderRadius: 12,
  alignItems: "center",
  paddingVertical: 11,
},
photoBtnText: { color: TEXT, fontWeight: "800" },
photoPreview: { width: "100%", height: 180, borderRadius: 12, marginTop: 12, backgroundColor: CARD2 },
detectedLine: { color: ACC, fontWeight: "700", marginTop: 10, fontSize: 12 },
suggestWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
suggestChip: {
  backgroundColor: CARD2,
  borderWidth: 1,
  borderColor: STR,
  borderRadius: 12,
  paddingHorizontal: 10,
  paddingVertical: 8,
},
suggestChipTitle: { color: TEXT, fontWeight: "800", fontSize: 12 },
suggestChipSub: { color: MUTED, fontSize: 11, marginTop: 2 },

visionCard: {
  marginHorizontal: 16,
  marginTop: 12,
  marginBottom: 6,
  backgroundColor: CARD,
  borderWidth: 1,
  borderColor: STR,
  borderRadius: 16,
  padding: 14,
},
visionTitle: { color: TEXT, fontWeight: "900", fontSize: 15 },
visionSub: { color: MUTED, fontSize: 12, lineHeight: 18, marginTop: 4 },
visionChipRow: { gap: 8, paddingTop: 10, paddingBottom: 2 },
visionChip: {
  width: 140,
  backgroundColor: CARD2,
  borderWidth: 1,
  borderColor: STR,
  borderRadius: 12,
  padding: 10,
  marginRight: 8,
},
visionChipTitle: { color: TEXT, fontWeight: "800", fontSize: 12 },
visionChipSub: { color: ACC, fontSize: 11, marginTop: 4 },

  nextBtn: {
    backgroundColor: ACC,
    padding: 18,
    borderRadius: 14,
    alignItems: "center",
    marginTop: 28,
  },
  nextBtnTxt: { color: "#fff", fontWeight: "900", fontSize: 16 },
  secondaryBtn: {
    backgroundColor: CARD2,
    padding: 14,
    borderRadius: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: STR,
  },
  secondaryBtnText: { color: TEXT, fontWeight: "800", fontSize: 13 },
  btnDisabled: { opacity: 0.4 },

  // Editor
  metaBar: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: STR,
  },
  metaTitle: { color: TEXT, fontSize: 17, fontWeight: "900", marginBottom: 2 },
  metaSub: { color: MUTED, fontSize: 12 },

  tabBar: { maxHeight: 52, borderBottomWidth: 1, borderBottomColor: STR },
  tabBarContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    alignItems: "center",
  },
  tab: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STR,
  },
  tabActive: { borderColor: ACC, backgroundColor: "rgba(31,111,235,0.18)" },
  tabTxt: { color: MUTED, fontWeight: "700", fontSize: 13 },
  tabTxtActive: { color: TEXT },

  edPad: { padding: 14, paddingBottom: 40 },

  sessionCoachCard: {
    backgroundColor: CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ACC + "44",
    padding: 14,
    marginBottom: 14,
    gap: 6,
  },
  coachMiniLabel: {
    color: ACC,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.7,
    marginTop: 4,
  },
  coachMiniText: { color: TEXT, fontSize: 13, lineHeight: 19, fontWeight: "600" },

  exCard: {
    backgroundColor: CARD,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: STR,
  },
  exHeader: { flexDirection: "row", alignItems: "flex-start", marginBottom: 10 },
  exName: { color: TEXT, fontSize: 15, fontWeight: "800" },
  exGroup: { color: MUTED, fontSize: 11, marginTop: 2 },
  removeBtn: { paddingLeft: 12, paddingTop: 2 },
  exerciseCoachBox: {
    backgroundColor: BG,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: STR,
    padding: 10,
    marginBottom: 10,
    gap: 4,
  },
  exerciseCoachText: { color: MUTED, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  exerciseCoachLabel: { color: TEXT, fontWeight: "900" },

  setHeader: { flexDirection: "row", marginBottom: 6 },
  colH: { flex: 1, color: MUTED, fontSize: 11, fontWeight: "700", textAlign: "center" },
  setRow: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  setNum: { flex: 1, color: MUTED, fontWeight: "700", textAlign: "center", fontSize: 13 },
  setInput: {
    flex: 1,
    backgroundColor: BG,
    color: TEXT,
    textAlign: "center",
    padding: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: STR,
    marginHorizontal: 3,
    fontSize: 13,
  },
  setIconBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
  },

  addSetBtn: { alignSelf: "flex-start", paddingVertical: 6, paddingHorizontal: 8, marginTop: 2 },
  addSetTxt: { color: ACC, fontWeight: "700", fontSize: 13 },

  addExBtn: {
    borderWidth: 1,
    borderColor: ACC,
    borderStyle: "dashed",
    borderRadius: 12,
    padding: 16,
    alignItems: "center",
    marginBottom: 18,
  },
  addExTxt: { color: ACC, fontWeight: "700", fontSize: 14 },

  approveBtn: {
    backgroundColor: GREEN,
    padding: 18,
    borderRadius: 14,
    alignItems: "center",
  },
  approveTxt: { color: "#fff", fontWeight: "900", fontSize: 16, marginLeft: 8 },

  // Picker modal
  pickerRoot: { flex: 1, backgroundColor: BG },
  pickerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: STR,
  },
  pickerTitle: { color: TEXT, fontSize: 17, fontWeight: "900" },
  pickerClose: { padding: 6 },
  pickerSearch: {
    margin: 12,
    backgroundColor: CARD,
    color: TEXT,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STR,
    fontSize: 14,
  },
  pickerGroupBar: { maxHeight: 48 },
  groupChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STR,
  },
  groupChipSel: { borderColor: ACC, backgroundColor: "rgba(31,111,235,0.18)" },
  groupChipTxt: { color: MUTED, fontWeight: "700", fontSize: 13 },
  groupChipTxtSel: { color: TEXT },
  pickerList: { paddingHorizontal: 14, paddingBottom: 40 },
  pickerItem: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: STR },
  pickerItemName: { color: TEXT, fontWeight: "700", fontSize: 15 },
  pickerItemGroup: { color: MUTED, fontSize: 12, marginTop: 2 },
});
