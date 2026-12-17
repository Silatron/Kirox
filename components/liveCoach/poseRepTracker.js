/**
 * poseRepTracker.js
 *
 * On-device rep counting from MediaPipe pose landmarks (33 points, normalised 0–1).
 *
 * Each lift is tracked by the joint that does the work (knee for squats, hip for
 * hinges, elbow for presses/rows/curls, shoulder for raises). A rep is one full
 * cycle: leave the start position, reach a turnaround, return to the start.
 * The start position is learned from where the athlete settles, so it works
 * whether the lift starts extended (squat, bench, curl) or flexed (deadlift
 * from the floor).
 *
 * Pure JS, no React / native imports.
 */

import { checkRep, contradicts, frameRecord, looksLike, movementFamily, repFeatures } from "../../lib/movementSignature";

const LM = {
  lShoulder: 11, rShoulder: 12,
  lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28,
};

const JOINT_POINTS = {
  knee:     [[LM.lHip, LM.lKnee, LM.lAnkle], [LM.rHip, LM.rKnee, LM.rAnkle]],
  hip:      [[LM.lShoulder, LM.lHip, LM.lKnee], [LM.rShoulder, LM.rHip, LM.rKnee]],
  elbow:    [[LM.lShoulder, LM.lElbow, LM.lWrist], [LM.rShoulder, LM.rElbow, LM.rWrist]],
  shoulder: [[LM.lHip, LM.lShoulder, LM.lElbow], [LM.rHip, LM.rShoulder, LM.rElbow]],
};

const JOINT_NAMES = Object.keys(JOINT_POINTS);

/** Minimum range of motion (degrees) for a cycle to count as a rep. */
const MIN_ROM = { knee: 35, hip: 30, elbow: 40, shoulder: 35 };

const MIN_VISIBILITY = 0.5;
const SETTLE_FRAMES = 6;
const SETTLE_SPREAD_DEG = 10;
const RETURN_FRACTION = 0.3;      // back within 30% of the ROM = returned to start
const LEAVE_FRACTION = 0.45;      // moved 45% of min ROM = left the start
const AWAY_TIMEOUT_MS = 12000;    // stuck away this long = re-learn the start
// Gone this long = walked off. Judged from the torso as well as the tracked joint, so plates
// hiding a knee at the floor or ankles cut off by the frame don't end the set mid-set.
const ABSENT_AFTER_MS = 3500;
const TORSO_POINTS = [11, 12, 23, 24]; // shoulders and hips
const PARTIAL_ROM_RATIO = 0.7;
// Someone walking past moves across the frame; a lifter stays put. A "rep" where the body slid
// sideways more than this many torso lengths isn't counted (lunges, step-ups and jumps travel, so
// they're left out of the check)
const WALK_DRIFT_TORSOS = 1.0;
const BODY_TRACK_MS = 8000;
// Pose frames kept to check each rep's movement against the exercise's signature
const FRAME_KEEP_MS = 14000;
// Wrong-movement reps this close together mean the lifter is doing a different lift
const MISMATCH_WINDOW_MS = 25000;
const MISMATCH_REPEAT_MS = 30000;
const REP_WINDOW_OUT_MS = 2000;

function clean(value = "") {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Which joint drives the rep for an exercise. Returns null for "auto", or "none" for lifts
 * pose can't count (holds, carries, cardio, calf raises, shrugs, flies) — presence only.
 * The name decides first, with plurals ("Squats", "Bicep Curls"); the muscle group is only a
 * fallback, so a word in the name like "Back" in "Back Squats" can't pick the wrong joint.
 * Order matters (e.g. "leg press" before "press").
 */
export function jointForExercise(exerciseName = "", group = "") {
  const n = clean(exerciseName);
  const g = clean(group);
  if (!n && !g) return null;
  const S = "(?:e?s)?\\b"; // optional plural, then word end
  const has = (words) => new RegExp(`\\b(?:${words})${S}`).test(n);
  if (has("rear delt|reverse fly|reverse flye")) return "shoulder";
  if (has("walking lunge|lunge")) return "knee";
  if (has("plank|wall sit|hold|isometric|dead hang|carry|carries|farmer|suitcase walk|run|running|jog|treadmill|bike|cycle|cycling|erg|row(?:ing)? machine|rower|ski erg|sled|skip|skipping|jump rope|burpee|mountain climber|jumping jack|calf raise|calf press|tibialis|shrug|fly|flye|flies|pec deck|crossover|hip abduction|abductor|adductor|banded walk|monster walk|stretch|mobility|foam roll")) return "none";
  if (has("nordic|leg press|hack squat|squat|lunge|split squat|step.?up|leg extension|leg curl|hamstring curl|pistol|sissy|box jump|wall ball|thruster")) return "knee";
  if (has("deadlift|rdl|romanian|good morning|hip thrust|glute bridge|frog pump|hinge|kettlebell swing|swing|back extension|hip extension|hyperextension|reverse hyper|pull.?through|glute kickback|donkey kick")) return "hip";
  if (has("kickback") && /\b(glute|glutes|legs|hamstrings)\b/.test(g)) return "hip";
  if (has("straight.?arm pulldown|straight.?arm pull.?down|pullover|lateral raise|side raise|front raise|y.?raise|lu raise|upright row")) return "shoulder";
  if (has("bench|press|ohp|push.?up|press.?up|dip|curl|tricep|triceps|pushdown|skull ?crusher|skull|extension|kickback|row|pull.?up|chin.?up|pulldown|pull.?down")) return "elbow";
  if (/\b(calves|calf)\b/.test(g)) return "none";
  if (/\b(quads|glutes|legs)\b/.test(g)) return "knee";
  if (/\b(hamstrings|posterior)\b/.test(g)) return "hip";
  if (/\b(biceps|triceps|arms|chest|back|lats)\b/.test(g)) return "elbow";
  if (/\b(shoulders|delts)\b/.test(g)) return "shoulder";
  return null;
}

/** One-arm / one-leg / alternating lifts: each side is tracked on its own. */
export function isUnilateralExercise(exerciseName = "") {
  return /\b(single|one|1)[ -]?(arm|leg|hand)|\b(bulgarian|split squat|lunge|step.?up|pistol|alternating|alt\.? |concentration|kickstand)/.test(clean(exerciseName));
}

function point(landmarks, idx) {
  const p = landmarks?.[idx];
  if (!p) return null;
  const x = Array.isArray(p) ? p[0] : p.x;
  const y = Array.isArray(p) ? p[1] : p.y;
  const v = Array.isArray(p) ? p[3] : (p.visibility ?? p.v);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y, v: Number.isFinite(v) ? v : 1 };
}

function torsoVisible(landmarks) {
  let seen = 0;
  for (const idx of TORSO_POINTS) {
    const p = point(landmarks, idx);
    if (p && p.v >= MIN_VISIBILITY) seen += 1;
  }
  return seen >= 2;
}

/**
 * Two reps that open a set: true when the body moved sideways from the first rep's start to the
 * second rep's end by more than a torso length (someone walking slowly past). Lifts that travel are
 * never flagged.
 */
export function repsTravelled(first, second, exerciseName = "") {
  if (travelsDuringRep(exerciseName) || !first?.body || !second?.body) return false;
  const torso = (first.body.torso + second.body.torso) / 2;
  return torso > 0 && Math.abs(second.body.toX - first.body.fromX) / torso > WALK_DRIFT_TORSOS;
}

const PART_NAMES = {
  11: "shoulders", 12: "shoulders", 13: "elbows", 14: "elbows", 15: "hands", 16: "hands",
  23: "hips", 24: "hips", 25: "knees", 26: "knees", 27: "feet", 28: "feet",
};

function inShot(p) {
  return !!p && p.v >= MIN_VISIBILITY && p.x >= -0.02 && p.x <= 1.02 && p.y >= -0.02 && p.y <= 1.02;
}

/**
 * The body part the camera needs for this lift but can't see ("feet", "hands"…), or null when
 * either side is fully in shot. Null for lifts that aren't counted from a joint, and when nobody's
 * torso is in view (that's "nobody there", not "out of shot").
 */
export function outOfShotPart(landmarks, exerciseName = "", group = "") {
  if (!Array.isArray(landmarks) || landmarks.length < 29 || !torsoVisible(landmarks)) return null;
  const joint = jointForExercise(exerciseName, group);
  if (!joint || joint === "none") return null;
  let firstMissing = null;
  for (const triple of JOINT_POINTS[joint]) {
    const missing = triple.find((idx) => !inShot(point(landmarks, idx)));
    if (missing == null) return null;
    // The end of the chain (feet, hands) is what a frame usually cuts off, so name that first
    if (firstMissing == null || triple.indexOf(missing) > triple.indexOf(firstMissing)) firstMissing = missing;
  }
  return PART_NAMES[firstMissing] || "body";
}

/** Torso centre and length (aspect-corrected), or null when the torso isn't clear. */
function bodyFrame(landmarks, aspect = 1) {
  const pts = TORSO_POINTS.map((idx) => point(landmarks, idx));
  if (pts.some((p) => !p || p.v < MIN_VISIBILITY)) return null;
  const [ls, rs, lh, rh] = pts;
  const sx = ((ls.x + rs.x) / 2) * aspect;
  const sy = (ls.y + rs.y) / 2;
  const hx = ((lh.x + rh.x) / 2) * aspect;
  const hy = (lh.y + rh.y) / 2;
  const torso = Math.hypot(sx - hx, sy - hy);
  if (!(torso > 0.02)) return null;
  return { cx: (sx + hx) / 2, torso };
}

/** Lifts where the body travels on purpose, so sideways drift doesn't mean someone else. */
export function travelsDuringRep(exerciseName = "") {
  return /\b(lunge|lunges|walking|step.?ups?|jumps?|jumping|skater|sled|carry|carries)\b/.test(clean(exerciseName));
}

/** How far the body slid sideways between two times, in torso lengths (null without enough frames). */
function sidewaysDrift(track, from, to) {
  const span = track.filter((f) => f.t >= from && f.t <= to);
  if (span.length < 3) return null;
  const xs = span.map((f) => f.cx);
  const torso = span.map((f) => f.torso).sort((a, b) => a - b)[Math.floor(span.length / 2)];
  return (Math.max(...xs) - Math.min(...xs)) / torso;
}

function angleAt(a, b, c, aspect = 1) {
  const abx = (a.x - b.x) * aspect;
  const aby = a.y - b.y;
  const cbx = (c.x - b.x) * aspect;
  const cby = c.y - b.y;
  const dot = abx * cbx + aby * cby;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (mag <= 1e-9) return null;
  const cos = Math.max(-1, Math.min(1, dot / mag));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Joint angle (degrees) from the better-visible side, averaging both when both are clear.
 * Returns { angle, visibility } or null.
 */
export function jointAngle(landmarks, joint, aspect = 1) {
  const sides = JOINT_POINTS[joint];
  if (!sides) return null;
  const reads = [];
  for (const [ia, ib, ic] of sides) {
    const a = point(landmarks, ia);
    const b = point(landmarks, ib);
    const c = point(landmarks, ic);
    if (!a || !b || !c) continue;
    const vis = Math.min(a.v, b.v, c.v);
    if (vis < MIN_VISIBILITY) continue;
    const ang = angleAt(a, b, c, aspect);
    if (ang != null) reads.push({ angle: ang, visibility: vis });
  }
  if (!reads.length) return null;
  // Weighted by visibility, so the angle doesn't jump 15-20° when the far side's visibility
  // crosses a threshold (at 45° that jump read as movement and held the set open)
  const w = reads.map((r) => Math.max(0.001, Math.min(1, (r.visibility - MIN_VISIBILITY) / 0.35)) ** 2);
  const sw = w.reduce((a, b) => a + b, 0);
  return { angle: reads.reduce((a, r, i) => a + r.angle * w[i], 0) / sw, visibility: Math.max(...reads.map((r) => r.visibility)) };
}

/** Each side's angle on its own: [{ side: 0|1, angle, visibility }]. */
function jointAngleSides(landmarks, joint, aspect = 1) {
  const sides = JOINT_POINTS[joint];
  if (!sides) return [];
  const reads = [];
  sides.forEach(([ia, ib, ic], side) => {
    const a = point(landmarks, ia);
    const b = point(landmarks, ib);
    const c = point(landmarks, ic);
    if (!a || !b || !c) return;
    const vis = Math.min(a.v, b.v, c.v);
    if (vis < MIN_VISIBILITY) return;
    const ang = angleAt(a, b, c, aspect);
    if (ang != null) reads.push({ side, angle: ang, visibility: vis });
  });
  return reads;
}

function createCycle(joint) {
  return {
    joint,
    minRom: MIN_ROM[joint] || 35,
    ema: null,
    settleBuf: [],
    baseline: null,
    state: "settling",       // settling | start | away | returning
    dir: 0,
    extreme: null,
    extremeAt: 0,
    leftStartAt: 0,
    lastAtStartAt: 0,
    prevEma: null,
    returnLow: null,
    backBest: null,
  };
}

function resetCycle(c) {
  const fresh = createCycle(c.joint);
  Object.assign(c, fresh);
}

/**
 * Feed one angle sample. Returns a rep object when a cycle completes, else null.
 */
function updateCycle(c, value, t) {
  c.prevEma = c.ema;
  c.ema = c.ema == null ? value : c.ema + 0.5 * (value - c.ema);
  const v = c.ema;

  if (c.state === "settling") {
    c.settleBuf.push(v);
    if (c.settleBuf.length > SETTLE_FRAMES) c.settleBuf.shift();
    if (c.settleBuf.length === SETTLE_FRAMES) {
      const lo = Math.min(...c.settleBuf);
      const hi = Math.max(...c.settleBuf);
      if (hi - lo <= SETTLE_SPREAD_DEG) {
        c.baseline = c.settleBuf.reduce((s, x) => s + x, 0) / c.settleBuf.length;
        c.state = "start";
        c.lastAtStartAt = t;
      }
    }
    return null;
  }

  if (c.state === "returning") {
    // Just counted a rep on the way back — wait to reach the start again,
    // or catch a touch-and-go rep that turns around short of full lockout.
    const d = v - c.baseline;
    // Furthest back toward the start so far on this return
    if (c.returnLow == null || c.dir * (v - c.returnLow) < 0) c.returnLow = v;
    if (Math.abs(d) <= c.minRom * 0.25 || -c.dir * d > 0) {
      c.state = "start";
      c.lastAtStartAt = t;
      c.returnLow = null;
      if (-c.dir * d > 0) c.baseline = v;
    } else if (c.dir * (v - c.returnLow) >= Math.max(4, c.minRom * 0.2)) {
      // A real touch-and-go turnaround, not one jittery frame on a slow way up
      // (that used to count a second rep near lockout on deep squats and full curls)
      c.returnLow = null;
      c.backBest = null;
      c.state = "away";
      c.extreme = v;
      c.extremeAt = t;
      c.leftStartAt = t;
    }
    return null;
  }

  if (c.state === "start") {
    const d = v - c.baseline;
    // Once the rep direction is known, moving further toward the start side
    // just means we hadn't reached full lockout yet — follow it.
    if (c.dir && -c.dir * d > 0) {
      c.baseline = v;
      c.lastAtStartAt = t;
      return null;
    }
    if (Math.abs(d) >= c.minRom * LEAVE_FRACTION && (!c.dir || Math.sign(d) === c.dir)) {
      c.state = "away";
      c.dir = Math.sign(d);
      c.backBest = null;
      c.extreme = v;
      c.extremeAt = t;
      c.leftStartAt = c.lastAtStartAt || t;
    } else {
      c.lastAtStartAt = t;
      // Let the start position drift slowly (re-grips, small stance changes)
      c.baseline += 0.05 * (v - c.baseline);
    }
    return null;
  }

  // away
  if (c.dir * (v - c.extreme) > 0) {
    c.extreme = v;
    c.extremeAt = t;
    c.backBest = null;
    c.progressAt = t;
  } else if (c.backBest == null || c.dir * (v - c.backBest) < 0) {
    c.progressAt = t;
    // Furthest back toward the start since the turnaround
    c.backBest = v;
  }
  const rom = Math.abs(c.extreme - c.baseline);
  const back = Math.abs(v - c.baseline);
  const crossedBack = c.dir * (v - c.baseline) < 0;
  // Constant-tension / touch-and-go reps that turn around before lockout: came back at least
  // half the range, then clearly reversed into the next rep
  const shortTurn = c.backBest != null
    && Math.abs(c.extreme - c.backBest) >= rom * 0.5
    && c.dir * (v - c.backBest) >= Math.max(4, c.minRom * 0.2);

  if (rom >= c.minRom && shortTurn && back > rom * RETURN_FRACTION) {
    const rep = {
      joint: c.joint,
      rom: Math.round(rom),
      startAngle: Math.round(c.baseline),
      turnAngle: Math.round(c.extreme),
      outMs: Math.max(0, c.extremeAt - c.leftStartAt),
      backMs: Math.max(0, t - c.extremeAt),
      at: t,
    };
    // Already heading into the next rep
    c.extreme = v;
    c.extremeAt = t;
    c.leftStartAt = t;
    c.backBest = null;
    return rep;
  }

  if (rom >= c.minRom && (back <= rom * RETURN_FRACTION || crossedBack)) {
    const rep = {
      joint: c.joint,
      rom: Math.round(rom),
      startAngle: Math.round(c.baseline),
      turnAngle: Math.round(c.extreme),
      outMs: Math.max(0, c.extremeAt - c.leftStartAt),
      backMs: Math.max(0, t - c.extremeAt),
      at: t,
    };
    c.state = "returning";
    c.returnLow = v;
    c.lastAtStartAt = t;
    return rep;
  }

  if (t - c.leftStartAt > AWAY_TIMEOUT_MS) {
    // Held away too long (walked off, changed setup) — learn the start again
    resetCycle(c);
  }
  return null;
}

function cyclePhase(c) {
  if (!c || c.state === "settling") return "setup";
  if (c.state === "start") return "top";
  if (c.state === "returning") return "concentric";
  const rom = Math.abs(c.extreme - c.baseline) || 1;
  const step = c.prevEma == null ? 0 : c.dir * (c.ema - c.prevEma);
  if (step > 1) return "eccentric";
  if (Math.abs(c.ema - c.extreme) <= rom * 0.12) return "bottom";
  return "concentric";
}

/**
 * Create a tracker for one exercise.
 * options: { minRepMs, restAfterMs }
 */
export function createPoseRepTracker(exerciseName = "", group = "", options = {}) {
  const lockedJoint = jointForExercise(exerciseName, group);
  const countable = lockedJoint !== "none";
  // One-arm / one-leg lifts: averaging both sides halves the range, and picking the clearer side
  // can follow the idle limb — so each side gets its own cycle and either one counts the rep
  const sides = countable && !!lockedJoint && isUnilateralExercise(exerciseName);
  const joints = !countable ? [] : lockedJoint ? [lockedJoint] : JOINT_NAMES;
  const cycles = {};
  if (sides) {
    cycles[`${lockedJoint}:0`] = createCycle(lockedJoint);
    cycles[`${lockedJoint}:1`] = createCycle(lockedJoint);
  } else {
    joints.forEach((j) => { cycles[j] = createCycle(j); });
  }
  return {
    exerciseName: String(exerciseName || ""),
    joint: lockedJoint,            // null until auto mode locks onto a joint; "none" = presence only
    autoJoint: !lockedJoint,
    sides,
    cycles,
    repCount: 0,
    reps: [],
    minRepMs: Number(options.minRepMs) > 0 ? Number(options.minRepMs) : 700,
    // Squats and deadlifts often reset for a few seconds between heavy reps — don't call that the end of the set
    restAfterMs: Number(options.restAfterMs) > 0 ? Number(options.restAfterMs)
      : (lockedJoint === "knee" || lockedJoint === "hip" ? 9000 : 7000),
    lastRepAt: 0,
    lastSeenAt: 0,
    lastAngle: null,
    firstMoveAt: 0,
    // Recent torso positions, to tell a lifter (stays put) from someone walking past
    bodyTrack: [],
    checkDrift: !travelsDuringRep(exerciseName),
    walkPastRejected: 0,
    // Movement signature: reps that don't move like this exercise aren't counted, and the other
    // joints are watched so a different lift (squats while bench is picked) is noticed
    family: countable ? movementFamily(exerciseName) : null,
    frames: [],
    shadows: countable && lockedJoint && movementFamily(exerciseName)
      ? Object.fromEntries(JOINT_NAMES.filter((j) => j !== lockedJoint).map((j) => [j, createCycle(j)]))
      : {},
    offPattern: [],
    rejectedReps: 0,
    lastMismatchAt: 0,
  };
}

/**
 * Feed one pose frame.
 * landmarks: array of 33 { x, y, z, visibility } (or [x, y, z, v]); empty/null = nobody visible.
 * meta: { t (ms), aspect (frame width / height) }
 */
export function updatePoseRepTracker(tracker, landmarks, meta = {}) {
  const t = Number(meta.t) || Date.now();
  const aspect = Number(meta.aspect) > 0 ? Number(meta.aspect) : 1;
  const result = {
    repCounted: false,
    repCount: tracker.repCount,
    rep: null,
    joint: tracker.joint,
    angle: null,
    movementPhase: "unknown",
    tracking: false,
    activity: getPoseActivity(tracker, t),
  };

  if (!Array.isArray(landmarks) || landmarks.length < 29) return result;

  let sawJoint = false;
  let mainKey = null;

  const body = bodyFrame(landmarks, aspect);
  if (body) {
    tracker.bodyTrack = tracker.bodyTrack || [];
    tracker.bodyTrack.push({ t, cx: body.cx, torso: body.torso });
    while (tracker.bodyTrack.length && t - tracker.bodyTrack[0].t > BODY_TRACK_MS) tracker.bodyTrack.shift();
  }
  // The body slid across the frame during this "rep": someone walking past, not a lift
  const walkedPast = (rep) => {
    if (!tracker.bodyTrack?.length) return false;
    const from = rep.at - (rep.outMs || 0) - (rep.backMs || 0);
    const drift = sidewaysDrift(tracker.bodyTrack, from, rep.at);
    // Where the body was at the start and end of the rep, so a set's first reps can be checked
    // together: a walker keeps going, a lifter comes back to the same spot
    const at = (when) => {
      let best = null;
      for (const f of tracker.bodyTrack) if (!best || Math.abs(f.t - when) < Math.abs(best.t - when)) best = f;
      return best;
    };
    const a = at(from);
    const b = at(rep.at);
    if (a && b) rep.body = { fromX: a.cx, toX: b.cx, torso: (a.torso + b.torso) / 2 };
    if (drift != null) rep.drift = Math.round(drift * 100) / 100;
    return tracker.checkDrift && drift != null && drift > WALK_DRIFT_TORSOS;
  };

  if (tracker.family) {
    const rec = frameRecord(landmarks, aspect, t);
    if (rec) {
      tracker.frames.push(rec);
      while (tracker.frames.length && t - tracker.frames[0].t > FRAME_KEEP_MS) tracker.frames.shift();
    }
  }
  // A rep's way down can start long before the rep (the joint drifted during a pause or a fidget),
  // so read from the last moment the joint was still near where the rep started
  const repWindow = (rep) => {
    const turnAt = rep.at - (rep.backMs || 0);
    let from = turnAt - (rep.outMs || 0);
    const key = rep.joint === "knee" || rep.joint === "elbow" || rep.joint === "hip" || rep.joint === "shoulder" ? rep.joint : null;
    if (key && rep.rom > 0 && (rep.outMs || 0) > REP_WINDOW_OUT_MS) {
      const nearStart = rep.startAngle - rep.rom * 0.25;
      for (let i = tracker.frames.length - 1; i >= 0; i--) {
        const f = tracker.frames[i];
        if (f.t > turnAt) continue;
        if (f.t < from) break;
        const a = rep.side != null ? f[key][rep.side] : Math.max(...f[key].filter(Number.isFinite));
        if (Number.isFinite(a) && a >= nearStart) { from = Math.max(from, f.t - 300); break; }
      }
    }
    return repFeatures(tracker.frames, from, rep.at);
  };
  // A rep that doesn't move like this exercise isn't counted. A few in a short time that clearly look
  // like another lift, or a steady run that clearly isn't this one, are reported once as a mismatch
  const noteOffPattern = (seen, reason, rep = null, feats = null) => {
    if (reason === "stepping" || seen?.key === "stepping") return;
    // Only a real attempt counts towards speaking up: a clear look-alike, or a rep with the body or
    // hands properly moving for most of a second. Tracking noise gets rejected without a word.
    const real = seen?.key || (rep && feats && (rep.outMs || 0) + (rep.backMs || 0) >= 700
      && (Math.max(feats.hipDown, feats.hipUp, feats.shDown, feats.shUp) >= 0.25 || (feats.handTravel ?? 0) >= 0.4));
    if (!real) return;
    tracker.offPattern = (tracker.offPattern || []).filter((o) => t - o.t < MISMATCH_WINDOW_MS);
    tracker.offPattern.push({ t, key: seen?.key || null, label: seen?.label || null });
    if (tracker.lastMismatchAt && t - tracker.lastMismatchAt < MISMATCH_REPEAT_MS) return;
    // Reps of the chosen lift are still counting, so these are stray movements, not the wrong lift
    if (tracker.lastRepAt && t - tracker.lastRepAt < 8000) return;
    const counts = {};
    for (const o of tracker.offPattern) if (o.key) counts[o.key] = (counts[o.key] || 0) + 1;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const sure = tracker.offPattern.length >= 3 && top && top[1] >= 2 ? tracker.offPattern.find((o) => o.key === top[0]) : null;
    // With no clear look-alike, only speak up for a steady run of reps (a set), so a drink or a
    // stretch between sets never gets called out
    const gaps = tracker.offPattern.slice(1).map((o, i) => o.t - tracker.offPattern[i].t).sort((a, b) => a - b);
    const steady = tracker.offPattern.length >= 4 && gaps[Math.floor(gaps.length / 2)] <= 5000;
    if (!sure && !steady) return;
    tracker.lastMismatchAt = t;
    result.mismatch = { reason: "movement", looksLike: sure?.label || null, key: sure?.key || null };
  };
  const offPattern = (rep) => {
    if (!tracker.family) return false;
    const feats = repWindow(rep);
    const verdict = checkRep(tracker.family, feats, { exerciseName: tracker.exerciseName, rep });
    if (verdict.ok) return false;
    tracker.rejectedReps += 1;
    if (Array.isArray(tracker.debug)) tracker.debug.push({ rep, verdict, feats });
    result.rejected = verdict.reason;
    const seen = looksLike(feats, rep);
    noteOffPattern(contradicts(tracker.family, seen) ? seen : null, verdict.reason, rep, feats);
    return true;
  };

  const countRep = (rep, joint, angle) => {
    // One-sided and alternating lifts: compare like with like (every other rep is the same leg forward)
    const n = tracker.reps.length;
    const peers = tracker.sides ? tracker.reps.filter((r, i) => (n - i) % 2 === 0) : tracker.reps;
    const best = peers.reduce((m, r) => Math.max(m, r.rom), 0);
    rep.partial = peers.length >= 1 && rep.rom < Math.max(best, rep.rom) * PARTIAL_ROM_RATIO;
    tracker.repCount += 1;
    tracker.lastRepAt = t;
    tracker.reps.push(rep);
    result.repCounted = true;
    result.rep = rep;
    result.joint = joint;
    result.angle = Math.round(angle);
  };

  if (tracker.sides) {
    // Each side on its own; the first side to finish a rep counts it (both sides of a split squat
    // finish together, so the minRepMs gap keeps that to one)
    for (const read of jointAngleSides(landmarks, tracker.joint, aspect)) {
      sawJoint = true;
      const key = `${tracker.joint}:${read.side}`;
      const cycle = tracker.cycles[key];
      if (!cycle) continue;
      const rep = updateCycle(cycle, read.angle, t);
      if (result.angle == null || cycle.state === "away") { result.angle = Math.round(read.angle); mainKey = key; }
      if (cycle.state === "away" && !tracker.firstMoveAt) tracker.firstMoveAt = t;
      if (rep && !result.repCounted && walkedPast(rep)) {
        tracker.walkPastRejected += 1;
        result.walkPast = true;
        continue;
      }
      if (rep && !result.repCounted && t - tracker.lastRepAt >= tracker.minRepMs && offPattern(rep)) continue;
      if (rep && !result.repCounted && t - tracker.lastRepAt >= tracker.minRepMs) {
        rep.side = read.side;
        countRep(rep, tracker.joint, read.angle);
        mainKey = key;
      }
    }
  } else {
    const active = tracker.joint ? [tracker.joint] : Object.keys(tracker.cycles);
    for (const joint of active) {
      const read = jointAngle(landmarks, joint, aspect);
      if (!read) continue;
      sawJoint = true;
      const cycle = tracker.cycles[joint];
      if (!cycle) continue;
      const rep = updateCycle(cycle, read.angle, t);
      if (joint === (tracker.joint || active[0])) result.angle = Math.round(read.angle);
      if (cycle.state === "away" && !tracker.firstMoveAt) tracker.firstMoveAt = t;

      if (rep && !result.repCounted) {
        if (t - tracker.lastRepAt < tracker.minRepMs) continue;
        if (walkedPast(rep)) {
          tracker.walkPastRejected += 1;
          result.walkPast = true;
          continue;
        }
        if (offPattern(rep)) continue;
        if (!tracker.joint) {
          // Auto mode: lock onto the first joint that completes a clean rep
          tracker.joint = joint;
          Object.keys(tracker.cycles).forEach((j) => { if (j !== joint) delete tracker.cycles[j]; });
        }
        countRep(rep, joint, read.angle);
      }
    }
  }

  // The other joints: a full cycle there while this exercise's joint sat still is a different lift
  for (const [joint, cycle] of Object.entries(tracker.shadows || {})) {
    const read = jointAngle(landmarks, joint, aspect);
    if (!read) continue;
    const rep = updateCycle(cycle, read.angle, t);
    if (!rep) continue;
    const from = rep.at - (rep.outMs || 0) - (rep.backMs || 0);
    if (tracker.lastRepAt >= from || result.repCounted) continue;
    const seen = looksLike(repWindow(rep), rep);
    if (contradicts(tracker.family, seen)) noteOffPattern(seen, "movement");
  }

  if (sawJoint || torsoVisible(landmarks)) tracker.lastSeenAt = t;
  if (sawJoint) result.tracking = true;
  result.repCount = tracker.repCount;
  result.joint = tracker.joint;
  const mainCycle = tracker.cycles[mainKey || tracker.joint || Object.keys(tracker.cycles)[0]];
  result.movementPhase = sawJoint ? cyclePhase(mainCycle) : "unknown";
  result.activity = getPoseActivity(tracker, t);
  return result;
}

/**
 * exercising | resting | absent — from pose alone.
 */
export function getPoseActivity(tracker, t = Date.now()) {
  if (!tracker) return "absent";
  if (!tracker.lastSeenAt || t - tracker.lastSeenAt > ABSENT_AFTER_MS) return "absent";
  const cycles = Object.values(tracker.cycles || {});
  // Mid-rep only while the rep is still going somewhere; one stray angle jump after the set
  // used to hold it open until the 12 s timeout, so the rest timer started late
  const moving = cycles.some((c) => c.state === "away" && t - (c.progressAt || c.extremeAt || 0) < 4000);
  if (moving && tracker.repCount > 0) return "exercising";
  if (tracker.lastRepAt && t - tracker.lastRepAt < restAfterMsFor(tracker)) return "exercising";
  return "resting";
}

function restAfterMsFor(tracker) {
  const reps = tracker.reps || [];
  if (reps.length < 2) return tracker.restAfterMs;
  const gaps = [];
  for (let i = 1; i < reps.length; i++) gaps.push(reps[i].at - reps[i - 1].at);
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  return Math.max(tracker.restAfterMs, Math.round(median * 2.5));
}

/** Per-set summary for logging / coaching. */
export function summarisePoseSet(tracker) {
  const reps = tracker?.reps || [];
  if (!reps.length) return { reps: 0, joint: tracker?.joint || null };
  const avg = (k) => Math.round(reps.reduce((s, r) => s + (r[k] || 0), 0) / reps.length);
  const roms = reps.map((r) => r.rom);
  const firstRom = roms[0];
  const lastRom = roms[roms.length - 1];
  return {
    reps: reps.length,
    joint: tracker.joint,
    avgRom: avg("rom"),
    bestRom: Math.max(...roms),
    partialReps: reps.filter((r) => r.partial).length,
    avgOutMs: avg("outMs"),
    avgBackMs: avg("backMs"),
    // Last rep's return phase vs the first: > 1.3 means the lifter slowed (fatigue / near failure)
    slowdown: reps.length >= 3 && reps[0].backMs > 0
      ? Math.round((reps[reps.length - 1].backMs / reps[0].backMs) * 100) / 100
      : null,
    romDrop: firstRom > 0 ? Math.round(((firstRom - lastRom) / firstRom) * 100) : 0,
  };
}

export default {
  jointForExercise,
  jointAngle,
  createPoseRepTracker,
  updatePoseRepTracker,
  getPoseActivity,
  summarisePoseSet,
};
