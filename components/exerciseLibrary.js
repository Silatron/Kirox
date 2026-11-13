// components/exerciseLibrary.js
// Equipment is an ARRAY so an exercise can appear in multiple filters:
// ["home","gym"], ["bodyweight","home"], etc.

export const EQUIPMENT_OPTIONS = ["gym", "home", "bodyweight"];

export const EXERCISE_GROUPS = [
  "Chest",
  "Back",
  "Shoulders",
  "Biceps",
  "Triceps",
  "Legs - Quads",
  "Legs - Hamstrings",
  "Legs - Glutes",
  "Legs - Calves",
  "Core",
  "Conditioning",
  "Isometric / Rehab",
];

const E = (name, group, equipment, tags = []) => ({
  name,
  group,
  equipment: Array.isArray(equipment) ? equipment : [equipment],
  tags: Array.isArray(tags) ? tags : [],
});

// ---------------------------
// LIBRARY (expand anytime)
// ---------------------------
export const EXERCISE_LIBRARY = {
  "Chest": [
    E("Bench Press", "Chest", ["home", "gym"], ["barbell"]),
    E("Incline Bench Press", "Chest", ["home", "gym"], ["barbell"]),
    E("Decline Bench Press", "Chest", ["gym"], ["barbell"]),
    E("Dumbbell Bench Press", "Chest", ["home", "gym"], ["dumbbell"]),
    E("Incline Dumbbell Press", "Chest", ["home", "gym"], ["dumbbell"]),
    E("Floor Press (Barbell)", "Chest", ["home", "gym"], ["barbell"]),
    E("Floor Press (Dumbbell)", "Chest", ["home", "gym"], ["dumbbell"]),
    E("Push-up", "Chest", ["bodyweight"], []),
    E("Weighted Push-up", "Chest", ["home", "gym"], ["bodyweight", "weighted"]),
    E("Ring Push-up", "Chest", ["bodyweight"], ["rings"]),
    E("Chest Fly (Dumbbell)", "Chest", ["home", "gym"], ["dumbbell"]),
    E("Cable Fly", "Chest", ["gym"], ["cable"]),
    E("Pec Deck", "Chest", ["gym"], ["machine"]),
    E("Machine Chest Press", "Chest", ["gym"], ["machine"]),
    E("Dips (Chest focus)", "Chest", ["bodyweight", "home", "gym"], ["bodyweight"]),
  ],

  "Back": [
    E("Pull-up", "Back", ["bodyweight", "home", "gym"], ["bodyweight"]),
    E("Chin-up", "Back", ["bodyweight", "home", "gym"], ["bodyweight"]),
    E("Neutral-Grip Pull-up", "Back", ["bodyweight", "home", "gym"], ["bodyweight"]),
    E("Lat Pulldown", "Back", ["gym"], ["cable"]),
    E("Single-Arm Lat Pulldown", "Back", ["gym"], ["cable", "unilateral"]),
    E("Seated Cable Row", "Back", ["gym"], ["cable"]),
    E("Chest-Supported Row (Machine)", "Back", ["gym"], ["machine"]),
    E("Barbell Row", "Back", ["home", "gym"], ["barbell"]),
    E("Pendlay Row", "Back", ["home", "gym"], ["barbell"]),
    E("One-Arm Dumbbell Row", "Back", ["home", "gym"], ["dumbbell", "unilateral"]),
    E("Meadows Row (Landmine)", "Back", ["home", "gym"], ["landmine", "unilateral"]),
    E("T-Bar Row", "Back", ["gym"], ["machine"]),
    E("Straight-Arm Pulldown", "Back", ["gym"], ["cable"]),
    E("Face Pull", "Back", ["gym"], ["cable", "rehab"]),
    E("Rear Delt Cable Row", "Back", ["gym"], ["cable"]),
    E("Inverted Row", "Back", ["bodyweight", "home", "gym"], ["bodyweight"]),
  ],

  "Shoulders": [
    E("Overhead Press (Barbell)", "Shoulders", ["home", "gym"], ["barbell"]),
    E("Seated Overhead Press", "Shoulders", ["home", "gym"], ["barbell"]),
    E("Dumbbell Shoulder Press", "Shoulders", ["home", "gym"], ["dumbbell"]),
    E("Arnold Press", "Shoulders", ["home", "gym"], ["dumbbell"]),
    E("Lateral Raise (DB)", "Shoulders", ["home", "gym"], ["dumbbell"]),
    E("Lateral Raise (Cable)", "Shoulders", ["gym"], ["cable"]),
    E("Single-Arm Cable Lateral Raise", "Shoulders", ["gym"], ["cable", "unilateral"]),
    E("Rear Delt Fly (DB)", "Shoulders", ["home", "gym"], ["dumbbell"]),
    E("Reverse Pec Deck", "Shoulders", ["gym"], ["machine"]),
    E("Front Raise (DB)", "Shoulders", ["home", "gym"], ["dumbbell"]),
    E("Upright Row (Barbell)", "Shoulders", ["home", "gym"], ["barbell"]),
    E("Scaption Raise", "Shoulders", ["home", "gym"], ["rehab"]),
    E("Y-T-W Raises", "Shoulders", ["bodyweight", "home"], ["rehab"]),
  ],

  "Biceps": [
    E("Barbell Curl", "Biceps", ["home", "gym"], ["barbell"]),
    E("EZ-Bar Curl", "Biceps", ["home", "gym"], ["barbell"]),
    E("Dumbbell Curl", "Biceps", ["home", "gym"], ["dumbbell"]),
    E("Alternating DB Curl", "Biceps", ["home", "gym"], ["dumbbell", "unilateral"]),
    E("Hammer Curl", "Biceps", ["home", "gym"], ["dumbbell"]),
    E("Incline Dumbbell Curl", "Biceps", ["home", "gym"], ["dumbbell"]),
    E("Concentration Curl", "Biceps", ["home", "gym"], ["dumbbell", "unilateral"]),
    E("Cable Curl", "Biceps", ["gym"], ["cable"]),
    E("Rope Hammer Curl (Cable)", "Biceps", ["gym"], ["cable"]),
    E("Preacher Curl (Machine)", "Biceps", ["gym"], ["machine"]),
    E("Chin-up (Biceps focus)", "Biceps", ["bodyweight", "home", "gym"], ["bodyweight"]),
  ],

  "Triceps": [
    E("Close-Grip Bench Press", "Triceps", ["home", "gym"], ["barbell"]),
    E("Dips", "Triceps", ["bodyweight", "home", "gym"], ["bodyweight"]),
    E("Weighted Dips", "Triceps", ["home", "gym"], ["bodyweight", "weighted"]),
    E("Skull Crushers (EZ-Bar)", "Triceps", ["home", "gym"], ["barbell"]),
    E("Dumbbell Skull Crushers", "Triceps", ["home", "gym"], ["dumbbell"]),
    E("Overhead Triceps Extension (DB)", "Triceps", ["home", "gym"], ["dumbbell"]),
    E("Triceps Pushdown (Cable)", "Triceps", ["gym"], ["cable"]),
    E("Overhead Cable Extension", "Triceps", ["gym"], ["cable"]),
    E("Single-Arm Cable Pushdown", "Triceps", ["gym"], ["cable", "unilateral"]),
    E("Machine Dip", "Triceps", ["gym"], ["machine"]),
    E("Diamond Push-up", "Triceps", ["bodyweight"], ["bodyweight"]),
  ],

  "Legs - Quads": [
    E("Back Squat", "Legs - Quads", ["home", "gym"], ["barbell"]),
    E("Front Squat", "Legs - Quads", ["home", "gym"], ["barbell"]),
    E("Box Squat", "Legs - Quads", ["home", "gym"], ["barbell"]),
    E("Goblet Squat", "Legs - Quads", ["home", "gym"], ["dumbbell"]),
    E("Bulgarian Split Squat", "Legs - Quads", ["home", "gym"], ["unilateral"]),
    E("Split Squat", "Legs - Quads", ["home", "gym"], ["unilateral"]),
    E("Step-up", "Legs - Quads", ["home", "gym"], ["unilateral"]),
    E("Walking Lunge", "Legs - Quads", ["home", "gym"], ["unilateral"]),
    E("Reverse Lunge", "Legs - Quads", ["home", "gym"], ["unilateral"]),
    E("Leg Press", "Legs - Quads", ["gym"], ["machine"]),
    E("Hack Squat", "Legs - Quads", ["gym"], ["machine"]),
    E("Leg Extension", "Legs - Quads", ["gym"], ["machine"]),
    E("Wall Sit", "Legs - Quads", ["bodyweight"], ["isometric"]),
  ],

  "Legs - Hamstrings": [
    E("Romanian Deadlift", "Legs - Hamstrings", ["home", "gym"], ["barbell"]),
    E("Stiff-Leg Deadlift", "Legs - Hamstrings", ["home", "gym"], ["barbell"]),
    E("Good Morning", "Legs - Hamstrings", ["home", "gym"], ["barbell"]),
    E("Single-Leg RDL (DB)", "Legs - Hamstrings", ["home", "gym"], ["unilateral", "dumbbell"]),
    E("Hamstring Curl (Machine)", "Legs - Hamstrings", ["gym"], ["machine"]),
    E("Seated Leg Curl", "Legs - Hamstrings", ["gym"], ["machine"]),
    E("Nordic Curl", "Legs - Hamstrings", ["bodyweight"], ["bodyweight"]),
    E("Sliding Hamstring Curl", "Legs - Hamstrings", ["bodyweight", "home"], ["bodyweight"]),
    E("Hip Hinge Isometric Hold", "Legs - Hamstrings", ["bodyweight", "home"], ["isometric"]),
  ],

  "Legs - Glutes": [
    E("Hip Thrust (Barbell)", "Legs - Glutes", ["home", "gym"], ["barbell"]),
    E("Glute Bridge (Barbell)", "Legs - Glutes", ["home", "gym"], ["barbell"]),
    E("Glute Bridge (Bodyweight)", "Legs - Glutes", ["bodyweight"], ["bodyweight"]),
    E("Single-Leg Glute Bridge", "Legs - Glutes", ["bodyweight"], ["unilateral"]),
    E("Cable Kickback", "Legs - Glutes", ["gym"], ["cable", "unilateral"]),
    E("Hip Abduction (Machine)", "Legs - Glutes", ["gym"], ["machine"]),
    E("Banded Lateral Walk", "Legs - Glutes", ["home", "gym"], ["band"]),
    E("Frog Pumps", "Legs - Glutes", ["bodyweight"], ["bodyweight"]),
    E("Step-up (Glute focus)", "Legs - Glutes", ["home", "gym"], ["unilateral"]),
  ],

  "Legs - Calves": [
    E("Standing Calf Raise", "Legs - Calves", ["bodyweight", "home", "gym"], []),
    E("Single-Leg Calf Raise", "Legs - Calves", ["bodyweight", "home", "gym"], ["unilateral"]),
    E("Seated Calf Raise", "Legs - Calves", ["gym"], ["machine"]),
    E("Donkey Calf Raise", "Legs - Calves", ["gym"], ["machine"]),
    E("Tibialis Raise", "Legs - Calves", ["bodyweight", "home"], ["rehab"]),
  ],

  "Core": [
    E("Plank", "Core", ["bodyweight"], ["isometric"]),
    E("Side Plank", "Core", ["bodyweight"], ["isometric", "unilateral"]),
    E("Dead Bug", "Core", ["bodyweight"], ["rehab"]),
    E("Bird Dog", "Core", ["bodyweight"], ["rehab"]),
    E("Hanging Leg Raise", "Core", ["gym", "home"], []),
    E("Knee Raise", "Core", ["gym", "home"], []),
    E("Cable Crunch", "Core", ["gym"], ["cable"]),
    E("Pallof Press", "Core", ["gym", "home"], ["anti-rotation", "cable/band"]),
    E("Ab Wheel Rollout", "Core", ["home", "gym"], []),
    E("Suitcase Carry", "Core", ["home", "gym"], ["unilateral"]),
  ],

  "Conditioning": [
    E("Rowing (Erg)", "Conditioning", ["gym"], ["cardio"]),
    E("Assault Bike", "Conditioning", ["gym"], ["cardio"]),
    E("Treadmill Incline Walk", "Conditioning", ["gym"], ["cardio"]),
    E("Running", "Conditioning", ["bodyweight"], ["cardio"]),
    E("Skipping Rope", "Conditioning", ["home", "gym"], ["cardio"]),
    E("Farmer Carry", "Conditioning", ["home", "gym"], []),
    E("Sled Push", "Conditioning", ["gym"], []),
    E("Burpees", "Conditioning", ["bodyweight"], ["bodyweight"]),
    E("Mountain Climbers", "Conditioning", ["bodyweight"], ["bodyweight"]),
  ],

  "Isometric / Rehab": [
    E("Wall Sit", "Isometric / Rehab", ["bodyweight"], ["isometric"]),
    E("Spanish Squat Hold", "Isometric / Rehab", ["home", "gym"], ["isometric", "band"]),
    E("Copenhagen Plank", "Isometric / Rehab", ["bodyweight"], ["isometric"]),
    E("Scapular Pull-up", "Isometric / Rehab", ["bodyweight", "home", "gym"], ["rehab"]),
    E("Scapular Push-up", "Isometric / Rehab", ["bodyweight"], ["rehab"]),
    E("Band Pull-Apart", "Isometric / Rehab", ["home", "gym"], ["band", "rehab"]),
    E("Shoulder External Rotation", "Isometric / Rehab", ["home", "gym"], ["band", "rehab"]),
    E("Glute Bridge Hold", "Isometric / Rehab", ["bodyweight"], ["isometric"]),
    E("Calf Raise Isometric Hold", "Isometric / Rehab", ["bodyweight"], ["isometric"]),
  ],
};

// ---------------------------
// FLATTEN for pick lists / search
// ---------------------------
// Difficulty metadata: exercises not listed default to "Intermediate"
const BEGINNER_EXERCISES = new Set([
  "Push-up","Wall Sit","Plank","Goblet Squat","Step-up","Walking Lunge","Leg Extension",
  "Leg Press","Machine Chest Press","Pec Deck","Lat Pulldown","Chest-Supported Row (Machine)",
  "Machine Dip","Preacher Curl (Machine)","Reverse Pec Deck","Seated Overhead Press",
  "Dumbbell Shoulder Press","Dumbbell Curl","Alternating DB Curl","Hammer Curl",
  "Triceps Pushdown (Cable)","Single-Arm Cable Pushdown","Cable Curl","Hip Thrust",
  "Calf Raise (Machine)","Seated Calf Raise","Dead Bug","Bird Dog","Glute Bridge",
  "Pallof Press","Hanging Knee Raise","Side Plank","Farmer's Carry",
  "Inverted Row","Face Pull","Rear Delt Fly (DB)","Lateral Raise (DB)",
  "Lateral Raise (Cable)","Front Raise (DB)",
]);

const ADVANCED_EXERCISES = new Set([
  "Bulgarian Split Squat","Romanian Deadlift","Deadlift","Nordic Curl","Pistol Squat",
  "Skull Crushers (EZ-Bar)","Dumbbell Skull Crushers","Ring Push-up","Weighted Push-up",
  "Weighted Dips","Pull-up","Chin-up","Neutral-Grip Pull-up","Pendlay Row",
  "Meadows Row (Landmine)","Single-Leg RDL (DB)","Stiff-Leg Deadlift","Good Morning",
  "Barbell Row","Overhead Press (Barbell)","Front Squat","Hack Squat",
  "Back Squat","Box Squat","Hip Hinge Isometric Hold","Dragon Flag",
  "Toes-to-Bar","L-Sit","Ab Wheel Rollout","Hanging Leg Raise","Cable Crunch",
  "Archer Push-up","Pike Push-up","Explosive Push-up",
]);

export function getExerciseDifficulty(name) {
  if (BEGINNER_EXERCISES.has(name)) return "Beginner";
  if (ADVANCED_EXERCISES.has(name)) return "Advanced";
  return "Intermediate";
}

export const DIFFICULTY_LEVELS = ["Beginner", "Intermediate", "Advanced"];

export function flattenExerciseLibrary() {
  const out = [];
  Object.keys(EXERCISE_LIBRARY).forEach((group) => {
    (EXERCISE_LIBRARY[group] || []).forEach((ex) => {
      out.push({
        group,
        name: ex.name,
        equipment: Array.isArray(ex.equipment) ? ex.equipment : [ex.equipment],
        tags: Array.isArray(ex.tags) ? ex.tags : [],
        difficulty: getExerciseDifficulty(ex.name),
      });
    });
  });
  return out;
}

// ---------------------------
// SEARCH / FILTER
// query: string
// options: { group?: string|null, equipment?: "gym"|"home"|"bodyweight"|null, tag?: string|null }
// ---------------------------
export function searchExercises(query = "", { group = null, equipment = null, tag = null } = {}) {
  const q = String(query || "").trim().toLowerCase();
  const list = flattenExerciseLibrary();

  return list.filter((x) => {
    if (group && x.group !== group) return false;

    // equipment is now an ARRAY
    if (equipment && !(x.equipment || []).includes(equipment)) return false;

    if (tag) {
      const t = String(tag).toLowerCase();
      const tags = (x.tags || []).map((z) => String(z).toLowerCase());
      if (!tags.includes(t)) return false;
    }

    if (!q) return true;

    const name = String(x.name || "").toLowerCase();
    const tagsText = (x.tags || []).join(" ").toLowerCase();

    return name.includes(q) || tagsText.includes(q);
  });
}