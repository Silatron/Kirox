function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function truthy(value) {
  return !!value;
}

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

/**
 * Pick the single highest-value action for the day.
 * Optional richer signals (readiness, sleep, session label, protein) improve coaching quality.
 */
export function pickTodayAction({
  nutritionEntries = 0,
  waterMl = 0,
  waterTarget = 0,
  lastWorkoutDays = null,
  lastWorkoutSets = 0,
  openTodoCount = 0,
  openHabitCount = 0,
  hasWorkoutToday = false,
  includeFallback = true,
  readinessScore = null,
  sleepAvgHours = null,
  todaySessionLabel = "",
  proteinGapG = null,
  hour: hourOverride = null,
} = {}) {
  const hour = hourOverride == null ? new Date().getHours() : n(hourOverride, new Date().getHours());

  const entries = n(nutritionEntries);
  const water = n(waterMl);
  const target = n(waterTarget);
  const days = lastWorkoutDays == null ? null : n(lastWorkoutDays, null);
  const sets = n(lastWorkoutSets);
  const open = n(openTodoCount);
  const openHabits = n(openHabitCount);
  const workoutToday = truthy(hasWorkoutToday);
  const readiness = readinessScore == null ? null : n(readinessScore, null);
  const sleepHours = sleepAvgHours == null ? null : n(sleepAvgHours, null);
  const sessionLabel = cleanText(todaySessionLabel);
  const proteinGap = proteinGapG == null ? null : n(proteinGapG, null);
  const lowReadiness = readiness != null && readiness < 45;
  const lowSleep = sleepHours != null && sleepHours > 0 && sleepHours < 6.5;

  if (days === null) {
    return {
      title: "Let's get started",
      body: workoutToday
        ? sessionLabel
          ? `${sessionLabel} is on the plan. Log your first session to start the streak.`
          : "You have a session planned today. Log it to kick off your streak."
        : "Head to Workout and log your first session.",
      action: "workout",
      priority: "high",
      reason: "no_history",
    };
  }

  // Low readiness / sleep: de-emphasize hard training and push recovery earlier
  if ((lowReadiness || lowSleep) && days === 0 && sets >= 12) {
    return {
      title: "Prioritize recovery",
      body: lowSleep
        ? `Sleep is thin (~${sleepHours.toFixed(1)}h avg). Protein, water, and earlier bed beat more volume today.`
        : `Readiness is ${Math.round(readiness)}. Keep food and hydration tight; skip extra grind.`,
      action: "nutrition",
      priority: "high",
      reason: "recovery_guard",
    };
  }

  if (days >= 4) {
    const soft = lowReadiness || lowSleep;
    return {
      title: soft ? "Easy return session" : "Ease back in",
      body: soft
        ? `${days} days off and recovery is low. Do a short session at ~70% effort — don't max out.`
        : `${days} days since your last session. Start at 80% and rebuild momentum.`,
      action: "workout",
      priority: "high",
      reason: "training_gap",
    };
  }

  // After noon, a planned workout outranks "first meal" so training day isn't buried
  if (workoutToday && hour >= 12 && entries === 0 && days > 0) {
    return {
      title: sessionLabel ? `Train: ${sessionLabel}` : "Today's session is ready",
      body: lowReadiness
        ? "Session is on plan but readiness is low — shorten volume if you need to."
        : "Fuel lightly if needed, then get the planned session done.",
      action: "workout",
      priority: "high",
      reason: "planned_session_afternoon",
    };
  }

  if (entries === 0) {
    return {
      title: "Log your first meal",
      body: workoutToday
        ? "Fuel before or after training so the log matches real life."
        : "Nothing logged yet today. One meal keeps nutrition coaching honest.",
      action: "nutrition",
      priority: "high",
      reason: "no_meals",
    };
  }

  const threshold = hour < 12 ? 0.2 : hour < 17 ? 0.5 : 0.75;
  if (target > 0 && water < target * threshold) {
    const remaining = Math.max(0, target - water);
    return {
      title: "Drink more water",
      body: `${(remaining / 1000).toFixed(2)}L still to go today.`,
      action: "water",
      priority: "medium",
      reason: "hydration",
    };
  }

  // Evening protein gap after training
  if (proteinGap != null && proteinGap >= 25 && hour >= 16 && (days === 0 || workoutToday)) {
    return {
      title: "Close the protein gap",
      body: `About ${Math.round(proteinGap)}g protein still to hit. A solid meal or shake closes the day.`,
      action: "nutrition",
      priority: "medium",
      reason: "protein_gap",
    };
  }

  if (days === 0 && sets >= 18) {
    return {
      title: "Recover well tonight",
      body: `You pushed ${sets} sets. Prioritize protein, sleep, and hydration.`,
      action: "nutrition",
      priority: "medium",
      reason: "hard_session_recovery",
    };
  }

  if (workoutToday && days > 0) {
    return {
      title: sessionLabel ? `Train: ${sessionLabel}` : "Today's session is ready",
      body: lowReadiness
        ? "Plan is ready. Keep intensity honest — quality over hero sets."
        : "Your workout plan is waiting. Get after it.",
      action: "workout",
      priority: lowReadiness ? "medium" : "high",
      reason: "planned_session",
    };
  }

  if (open > 0) {
    return {
      title: "Clear a task",
      body: `${open} task${open !== 1 ? "s" : ""} waiting. Knock one out early.`,
      action: "todo",
      priority: "medium",
      reason: "open_todos",
    };
  }

  // Evening habit close-out when training/nutrition are already on track
  if (openHabits > 0 && hour >= 17) {
    return {
      title: openHabits === 1 ? "Close your habit" : "Close your habits",
      body: `${openHabits} habit${openHabits !== 1 ? "s" : ""} still open. A quick tick keeps streaks alive.`,
      action: "habit",
      priority: "medium",
      reason: "open_habits",
    };
  }

  if (!includeFallback) return null;

  return {
    title: "Stay consistent",
    body: "No urgent blockers. Keep nutrition and recovery tidy so tomorrow is easy.",
    action: "nutrition",
    priority: "low",
    reason: "fallback",
  };
}

/**
 * Map real app events to a today-action key that can be auto-completed.
 */
export function actionForEvent(eventType = "") {
  const t = String(eventType || "").toLowerCase();
  if (t === "workout_finished" || t === "workout") return "workout";
  if (t === "nutrition_log_saved" || t === "nutrition" || t === "meal") return "nutrition";
  if (t === "water_logged" || t === "water") return "water";
  if (t === "todo_completed" || t === "todo") return "todo";
  if (t === "habit_completed" || t === "habit") return "habit";
  return "";
}
