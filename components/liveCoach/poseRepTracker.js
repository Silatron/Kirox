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

function clean(value = "") {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Which joint drives the rep for an exercise. Returns null for "auto".
 * Order matters (e.g. "leg press" before "press").
 */
export function jointForExercise(exerciseName = "", group = "") {
  const n = `${clean(exerciseName)} ${clean(group)}`;
  if (!n.trim()) return null;
  if (/\b(leg press|hack squat|squat|lunge|split squat|step.?up|leg extension|leg curl|hamstring curl|pistol|sissy|box jump)\b/.test(n)) return "knee";
  if (/\b(deadlift|rdl|romanian|good morning|hip thrust|glute bridge|hinge|kettlebell swing|swing|back extension|hyperextension|pull.?through)\b/.test(n)) return "hip";
  if (/\b(lateral raise|side raise|front raise|rear delt|reverse fly|y.?raise|lu raise)\b/.test(n)) return "shoulder";
  if (/\b(bench|press|ohp|push.?up|press.?up|dip|curl|tricep|triceps|pushdown|skull|extension|kickback|row|pull.?up|chin.?up|pulldown|pull.?down)\b/.test(n)) return "elbow";
  if (/\b(quads|glutes|legs)\b/.test(n)) return "knee";
  if (/\b(hamstrings|posterior)\b/.test(n)) return "hip";
  if (/\b(biceps|triceps|arms|chest|back|lats)\b/.test(n)) return "elbow";
  if (/\b(shoulders|delts)\b/.test(n)) return "shoulder";
  return null;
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
  if (reads.length === 2 && Math.min(reads[0].visibility, reads[1].visibility) >= 0.7) {
    return { angle: (reads[0].angle + reads[1].angle) / 2, visibility: Math.min(reads[0].visibility, reads[1].visibility) };
  }
  return reads.sort((x, y) => y.visibility - x.visibility)[0];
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
  }
  const rom = Math.abs(c.extreme - c.baseline);
  const back = Math.abs(v - c.baseline);
  const crossedBack = c.dir * (v - c.baseline) < 0;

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
  const joints = lockedJoint ? [lockedJoint] : JOINT_NAMES;
  const cycles = {};
  joints.forEach((j) => { cycles[j] = createCycle(j); });
  return {
    exerciseName: String(exerciseName || ""),
    joint: lockedJoint,            // null until auto mode locks onto a joint
    autoJoint: !lockedJoint,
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

  const active = tracker.joint ? [tracker.joint] : Object.keys(tracker.cycles);
  let sawJoint = false;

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
      if (!tracker.joint) {
        // Auto mode: lock onto the first joint that completes a clean rep
        tracker.joint = joint;
        Object.keys(tracker.cycles).forEach((j) => { if (j !== joint) delete tracker.cycles[j]; });
      }
      const best = tracker.reps.reduce((m, r) => Math.max(m, r.rom), 0);
      rep.partial = tracker.reps.length >= 1 && rep.rom < Math.max(best, rep.rom) * PARTIAL_ROM_RATIO;
      tracker.repCount += 1;
      tracker.lastRepAt = t;
      tracker.reps.push(rep);
      result.repCounted = true;
      result.rep = rep;
      result.joint = joint;
      result.angle = Math.round(read.angle);
    }
  }

  if (sawJoint || torsoVisible(landmarks)) tracker.lastSeenAt = t;
  if (sawJoint) result.tracking = true;
  result.repCount = tracker.repCount;
  result.joint = tracker.joint;
  const mainCycle = tracker.cycles[tracker.joint || Object.keys(tracker.cycles)[0]];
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
  const moving = cycles.some((c) => c.state === "away");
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
