// lib/formFrames.js
// Frames kept from the middle of a set for the form check, so form is judged from the reps
// themselves (the bottom of each rep, and lockout) rather than one photo taken after the set.
// Pure helpers: the screen owns the buffer and does the capturing.

const KEEP_FIRST = 2;
const KEEP_LATEST = 4;

export function createFormFrameBuffer() {
  return { frames: [] };
}

export function resetFormFrames(buf) {
  if (buf) buf.frames = [];
}

/** Drop frames older than maxAgeMs (e.g. from before the set started). */
export function pruneFormFrames(buf, maxAgeMs, now = Date.now()) {
  if (!buf) return;
  buf.frames = buf.frames.filter((f) => now - (f.at || 0) <= maxAgeMs);
}

/**
 * frame: { base64, mimeType, rep, position: "end" | "top" | "mid", exerciseId, at }
 * Keeps the first two frames of the set (fresh reps) and the latest four (where fatigue shows).
 */
export function addFormFrame(buf, frame) {
  if (!buf || !frame?.base64) return;
  buf.frames.push(frame);
  // The one start-position frame is kept apart, so long sets don't trim it away
  const tops = buf.frames.filter((f) => f.position === "top");
  const reps = buf.frames.filter((f) => f.position !== "top");
  const max = KEEP_FIRST + KEEP_LATEST;
  if (reps.length > max) reps.splice(KEEP_FIRST, reps.length - max);
  buf.frames = [...reps, ...tops.slice(-1)].sort((a, b) => (a.at || 0) - (b.at || 0));
}

/**
 * Up to `max` frames for the AI: an early rep, a middle one and the last one, plus one lockout
 * frame when there is one. Oldest first.
 */
export function pickFormFrames(buf, { exerciseId = null, max = 3 } = {}) {
  const all = (buf?.frames || []).filter((f) => !exerciseId || f.exerciseId === exerciseId);
  const top = all.find((f) => f.position === "top") || null;
  const rest = all.filter((f) => f !== top);
  let picked;
  if (rest.length <= max) picked = rest;
  else picked = [rest[0], rest[Math.floor((rest.length - 1) / 2)], rest[rest.length - 1]].slice(0, max);
  const out = top ? [...picked, top] : picked;
  return out.sort((a, b) => (a.at || 0) - (b.at || 0));
}

/** Keep only frames from reps that were finally counted (drops setup, fidget and put-down frames). */
export function keepCountedRepFrames(buf, repCount) {
  if (!buf) return;
  const n = Number(repCount) || 0;
  buf.frames = buf.frames.filter((f) => f.position === "mid" || (Number(f.rep) >= 1 && Number(f.rep) <= n));
}

const JOINT_NAME = { knee: "knee", hip: "hip", elbow: "elbow", shoulder: "shoulder" };

/**
 * frame.position "end" is the far end of the rep, "top" the start position. What those are depends
 * on the lift: on squats and bench the far end is the bottom; on curls, rows, raises, overhead press
 * and deadlifts from the floor it's the fully worked position.
 */
export function describeFrame(frame) {
  const rep = Number(frame?.rep) > 0 ? `rep ${frame.rep}` : "during the set";
  const joint = JOINT_NAME[frame?.joint] || "";
  const angle = Number.isFinite(frame?.angle) && joint ? ` (${joint} angle about ${Math.round(frame.angle)}°)` : "";
  if (frame?.position === "end") {
    return frame?.eccentricFirst === false
      ? `${rep}, at the end of the lifting phase: fully pressed, pulled, curled, raised or stood up${angle}`
      : `${rep}, at the bottom of the rep, its deepest point${angle}`;
  }
  if (frame?.position === "top") {
    return frame?.eccentricFirst === false
      ? `${rep}, back at the start position${angle}`
      : `${rep}, back at the top / lockout${angle}`;
  }
  return `${rep}, mid-set`;
}

function secs(ms) {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}

/**
 * Plain lines describing what body tracking measured on the set, for the AI prompt.
 * reps: [{ rom, outMs, backMs, partial, side }]; eccentricFirst: lowering happens first (squat, bench).
 */
export function describeMeasuredSet({ reps = [], joint = "", eccentricFirst = false, rir = null } = {}) {
  if (!Array.isArray(reps) || !reps.length) return [];
  const lines = [];
  const jointName = { knee: "knee", hip: "hip", elbow: "elbow", shoulder: "shoulder" }[joint] || "main joint";
  lines.push(`Reps tracked: ${reps.length}.`);
  lines.push(`Range of motion per rep (${jointName} angle, degrees): ${reps.map((r) => Math.round(r.rom || 0)).join(", ")}.`);
  const partial = reps.map((r, i) => (r.partial ? i + 1 : 0)).filter(Boolean);
  if (partial.length) lines.push(`Reps clearly short of the set's best range: ${partial.join(", ")}.`);
  const lift = reps.map((r) => (eccentricFirst ? r.backMs : r.outMs) || 0);
  const lower = reps.map((r) => (eccentricFirst ? r.outMs : r.backMs) || 0);
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  lines.push(`Average lifting phase ${secs(avg(lift))}, lowering phase ${secs(avg(lower))}.`);
  const valid = lift.filter((x) => x > 150);
  if (valid.length >= 3) {
    const fastest = Math.min(...valid);
    const last = lift[lift.length - 1];
    if (fastest > 0 && last > 0) lines.push(`Last rep's lifting phase took ${(last / fastest).toFixed(1)}x as long as the fastest rep.`);
  }
  const fastLower = lower.filter((x) => x > 0 && x < 600).length;
  if (fastLower >= 2) lines.push(`${fastLower} reps were lowered in under 0.6 s.`);
  const sides = reps.filter((r) => r.side === 0 || r.side === 1);
  if (sides.length >= 4) {
    const s0 = sides.filter((r) => r.side === 0).length;
    lines.push(`One-sided lift: ${s0} reps on one side, ${sides.length - s0} on the other.`);
  }
  if (Number.isFinite(rir)) lines.push(`Speed-based estimate of reps left in the tank at the end: about ${rir} (an estimate, not measured).`);
  return lines;
}

/** Hinges the phone can't see from the front: the hip angle only shows side-on. */
const SIDE_ON = /\b(dead ?lifts?|rdls?|romanian|stiff.?leg|good mornings?|hip thrusts?|glute bridges?|bridges?|kettlebell swings?|kb swings?|swings?|pull.?throughs?|hip hinges?|back extensions?|hyperextensions?)\b/i;

export function needsSideOnCamera(exerciseName = "") {
  return SIDE_ON.test(String(exerciseName || ""));
}

export default {
  createFormFrameBuffer,
  resetFormFrames,
  pruneFormFrames,
  addFormFrame,
  pickFormFrames,
  describeFrame,
  keepCountedRepFrames,
  describeMeasuredSet,
  needsSideOnCamera,
};
