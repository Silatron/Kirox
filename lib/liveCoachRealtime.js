/**
 * Live Coach realtime helpers — memory brief, identity hints, session event log.
 * Keeps LiveCoachScreen thinner and makes the coach feel continuous.
 */

function cleanText(value = "") {
  return String(value ?? "").trim();
}

function normaliseName(value = "") {
  return cleanText(value).toLowerCase().replace(/\s+/g, " ");
}

function num(value, fallback = 0) {
  const parsed = Number(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Build a short coaching brief for the athlete from durable trainer memory.
 * Used for intros and AI context — compact, never throws.
 */
export function buildAthleteCoachingBrief(memory = {}, exercises = [], athleteName = "athlete") {
  try {
    const name = cleanText(athleteName) || "athlete";
    const list = Array.isArray(exercises) ? exercises : [];
    const exerciseMemory = memory?.exerciseMemory && typeof memory.exerciseMemory === "object"
      ? memory.exerciseMemory
      : {};
    const events = Array.isArray(memory?.events) ? memory.events : [];

    const liftLines = [];
    list.slice(0, 6).forEach((ex) => {
      const key = normaliseName(ex?.name);
      if (!key) return;
      const mem = exerciseMemory[key]
        || Object.values(exerciseMemory).find((m) => normaliseName(m?.exerciseName) === key);
      if (!mem) return;
      const lastW = num(mem.lastWeight, 0);
      const lastR = num(mem.lastReps, 0);
      const bestW = num(mem.bestWeight, 0);
      const cues = Object.entries(mem.commonCues || {})
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 1)
        .map(([t]) => t);
      const corrections = Object.entries(mem.commonCorrections || {})
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 1)
        .map(([t]) => t);
      const bits = [
        lastW > 0 ? `last ${lastW}kg${lastR ? `×${lastR}` : ""}` : null,
        bestW > 0 && bestW !== lastW ? `best ${bestW}kg` : null,
        cues[0] ? `cue: ${cues[0]}` : null,
        corrections[0] ? `watch: ${corrections[0]}` : null,
      ].filter(Boolean);
      if (bits.length) liftLines.push(`${ex.name}: ${bits.join(", ")}`);
    });

    const recent = events.slice(0, 4).map((e) => {
      const w = num(e.weight, 0);
      const r = num(e.reps, 0);
      const label = cleanText(e.exerciseName) || cleanText(e.type) || "set";
      return `${label}${w ? ` ${w}kg` : ""}${r ? `×${r}` : ""}${e.cue ? ` (${e.cue})` : ""}`;
    }).filter(Boolean);

    const spokenIntroExtra = liftLines[0]
      ? `I remember your recent ${liftLines[0].split(":")[0]}.`
      : recent[0]
      ? "I have your recent training history loaded."
      : "This is a fresh coaching session — I will learn your loads and form as we go.";

    return {
      athleteName: name,
      liftLines,
      recent,
      spokenIntroExtra,
      hasMemory: liftLines.length > 0 || recent.length > 0,
      contextBlock: [
        `Athlete: ${name}`,
        liftLines.length ? `Known lifts this session:\n  ${liftLines.join("\n  ")}` : "No prior lift memory for today's exercises yet.",
        recent.length ? `Recent coach events: ${recent.join(" · ")}` : null,
      ].filter(Boolean).join("\n"),
    };
  } catch {
    return {
      athleteName: cleanText(athleteName) || "athlete",
      liftLines: [],
      recent: [],
      spokenIntroExtra: "I will watch your movement and log this session live.",
      hasMemory: false,
      contextBlock: `Athlete: ${cleanText(athleteName) || "athlete"}`,
    };
  }
}

/**
 * Create a realtime session event for the coach timeline UI.
 */
export function makeSessionEvent({
  type = "info",
  title = "",
  detail = "",
  exerciseName = "",
  weight = null,
  reps = null,
  restSeconds = null,
  color = null,
} = {}) {
  return {
    id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    type: cleanText(type) || "info",
    title: cleanText(title),
    detail: cleanText(detail),
    exerciseName: cleanText(exerciseName),
    weight: weight == null || weight === "" ? null : num(weight, null),
    reps: reps == null || reps === "" ? null : num(reps, null),
    restSeconds: restSeconds == null || restSeconds === "" ? null : num(restSeconds, null),
    color: color || null,
  };
}

/**
 * Format a compact live set line for speech / UI.
 */
export function formatSetLogLine({ exerciseName = "", setIndex = 0, reps = 0, weight = 0, restSeconds = 0 } = {}) {
  const parts = [
    cleanText(exerciseName) || "Set",
    `set ${Number(setIndex) + 1}`,
    reps ? `${reps} reps` : null,
    weight ? `${weight}kg` : null,
    restSeconds ? `rest ${restSeconds}s` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

/**
 * Resolve load for a completed set without typing when possible.
 * Priority:
 *  1. User-confirmed weight
 *  2. Camera read (medium/high confidence)
 *  3. Planned set weight
 *  4. Last completed set this session (same exercise)
 *  5. Durable trainer memory last weight
 *  6. Unknown (ask)
 */
export function resolveLoggedWeight({
  plannedWeight = 0,
  cameraWeight = null,
  cameraConfidence = "none",
  userWeight = null,
  lastSessionWeight = null,
  memoryWeight = null,
  existingWeight = null,
  existingSource = "",
} = {}) {
  // Already user-confirmed on the set — keep it
  if (cleanText(existingSource) === "user") {
    const w = Number(existingWeight);
    if (Number.isFinite(w) && w > 0) {
      return { weight: w, source: "user", confidence: "confirmed", label: `${w}kg confirmed` };
    }
  }

  if (userWeight != null && Number(userWeight) > 0) {
    const w = Number(userWeight);
    return { weight: w, source: "user", confidence: "confirmed", label: `${w}kg confirmed` };
  }

  const conf = cleanText(cameraConfidence).toLowerCase();
  if (cameraWeight != null && Number(cameraWeight) > 0 && (conf === "high" || conf === "medium")) {
    const w = Number(cameraWeight);
    return {
      weight: w,
      source: "camera",
      confidence: conf,
      label: `${w}kg from camera (${conf})`,
    };
  }

  const plan = Number(plannedWeight);
  if (Number.isFinite(plan) && plan > 0) {
    return { weight: plan, source: "plan", confidence: "high", label: `${plan}kg from plan` };
  }

  // Existing non-zero weight field (typed earlier this session)
  const existing = Number(existingWeight);
  if (Number.isFinite(existing) && existing > 0) {
    return {
      weight: existing,
      source: cleanText(existingSource) || "existing",
      confidence: "medium",
      label: `${existing}kg on set`,
    };
  }

  const last = Number(lastSessionWeight);
  if (Number.isFinite(last) && last > 0) {
    return {
      weight: last,
      source: "last_set",
      confidence: "medium",
      label: `${last}kg from last set`,
    };
  }

  const mem = Number(memoryWeight);
  if (Number.isFinite(mem) && mem > 0) {
    return {
      weight: mem,
      source: "memory",
      confidence: "medium",
      label: `${mem}kg from memory`,
    };
  }

  return {
    weight: null,
    source: "unknown",
    confidence: "none",
    label: "Weight not set — tell Kirox or enter kg",
  };
}

/**
 * Find last completed weight for an exercise within the active workout.
 */
export function findLastSessionWeight(active = {}, exercise = {}, beforeSetIndex = Infinity) {
  try {
    const id = exercise?.id;
    if (!id || !active) return null;
    const edited = active?.sessionEdits?.[id]?.sets;
    const sets = Array.isArray(edited) && edited.length
      ? edited
      : Array.isArray(exercise?.sets)
        ? exercise.sets
        : [];
    const done = active?.done?.[id] || {};
    for (let i = Math.min(sets.length - 1, Number(beforeSetIndex) - 1); i >= 0; i -= 1) {
      if (!done[i] && i !== beforeSetIndex) continue;
      const s = sets[i];
      const w = Number(String(s?.completedWeight || s?.weight || "").replace(/[^0-9.]/g, ""));
      if (Number.isFinite(w) && w > 0) return w;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Read last weight from trainer memory exercise entry (by name).
 */
export function findMemoryWeight(memory = {}, exerciseName = "") {
  try {
    const key = cleanText(exerciseName).toLowerCase().replace(/\s+/g, " ");
    if (!key) return null;
    const map = memory?.exerciseMemory && typeof memory.exerciseMemory === "object"
      ? memory.exerciseMemory
      : {};
    const entry = map[key]
      || Object.values(map).find((m) => cleanText(m?.exerciseName).toLowerCase().replace(/\s+/g, " ") === key);
    const w = Number(entry?.lastWeight || entry?.bestWeight || 0);
    return Number.isFinite(w) && w > 0 ? w : null;
  } catch {
    return null;
  }
}

/**
 * Short post-set coach line from structured data (no extra model call).
 */
export function buildPostSetCoachLine({
  exerciseName = "",
  reps = null,
  weight = null,
  weightSource = "",
  weightMissing = false,
  nextFocus = "",
  formScore = null,
} = {}) {
  const bits = [];
  const name = cleanText(exerciseName) || "Set";
  const r = num(reps, null);
  const w = num(weight, null);
  if (r || w) {
    bits.push(
      [w ? `${w}kg` : null, r ? `${r} reps` : null].filter(Boolean).join(" × ")
    );
  } else {
    bits.push(name);
  }
  if (weightMissing) {
    bits.push("What weight was that?");
  } else if (weightSource && weightSource !== "user" && weightSource !== "unknown" && w) {
    bits.push(`(${weightSource})`);
  }
  if (Number(formScore) > 0 && Number(formScore) < 7) {
    bits.push("Form needs work next set.");
  }
  if (nextFocus && !weightMissing) {
    bits.push(`Focus: ${cleanText(nextFocus)}`);
  }
  return bits.filter(Boolean).join(". ");
}

export default {
  buildAthleteCoachingBrief,
  makeSessionEvent,
  formatSetLogLine,
  resolveLoggedWeight,
  findLastSessionWeight,
  findMemoryWeight,
  buildPostSetCoachLine,
};
