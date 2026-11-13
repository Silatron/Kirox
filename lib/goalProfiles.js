export const GOAL_PROFILES = {
  "Build muscle": {
    key: "hypertrophy",
    label: "Build muscle",
    repDropTolerance: 0.3,
    extraRestThreshold: 0.22,
    increaseWeightThreshold: 1.05,
    reduceWeightThreshold: 0.72,
    defaultRestAdd: 30,
    fatiguePerSet: 8,
  },

  Strength: {
    key: "strength",
    label: "Strength",
    repDropTolerance: 0.22,
    extraRestThreshold: 0.18,
    increaseWeightThreshold: 1.03,
    reduceWeightThreshold: 0.78,
    defaultRestAdd: 45,
    fatiguePerSet: 7,
  },

  Endurance: {
    key: "endurance",
    label: "Endurance",
    repDropTolerance: 0.4,
    extraRestThreshold: 0.3,
    increaseWeightThreshold: 1.1,
    reduceWeightThreshold: 0.65,
    defaultRestAdd: 20,
    fatiguePerSet: 6,
  },

  "Zone 2": {
    key: "zone2",
    label: "Zone 2",
    repDropTolerance: 0.5,
    extraRestThreshold: 0.35,
    increaseWeightThreshold: 1.15,
    reduceWeightThreshold: 0.6,
    defaultRestAdd: 15,
    fatiguePerSet: 5,
  },
};

export function getGoalProfile(goal) {
  return GOAL_PROFILES[goal] || GOAL_PROFILES["Build muscle"];
}