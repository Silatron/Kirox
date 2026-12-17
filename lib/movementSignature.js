/**
 * movementSignature.js
 *
 * Tells whether a rep the pose tracker found is the exercise the lifter picked, and what it looks
 * like when it isn't. A joint bending and straightening isn't enough: a squat, a deadlift and a
 * march on the spot all bend the knee. Each exercise family has a signature that holds from the
 * front, at 45° and side-on: which way up the body is, whether the hips or shoulders travel,
 * where the hands are, whether the feet stay planted and whether the legs work together.
 *
 * A rep is only turned down on a clear contradiction. When a feature can't be measured from this
 * camera angle (a hidden ankle, a foreshortened torso) that check is skipped, so real reps aren't
 * lost to a doubtful reading.
 *
 * Pure JS, no React / native imports.
 */

const VIS = 0.5;
const IDX = {
  lS: 11, rS: 12, lE: 13, rE: 14, lW: 15, rW: 16, lH: 23, rH: 24, lK: 25, rK: 26, lA: 27, rA: 28,
};

function clean(value = "") {
  return String(value ?? "").trim().toLowerCase();
}

function pt(landmarks, idx, aspect) {
  const p = landmarks?.[idx];
  if (!p) return null;
  const x = Array.isArray(p) ? p[0] : p.x;
  const y = Array.isArray(p) ? p[1] : p.y;
  const v = Array.isArray(p) ? p[3] : (p.visibility ?? p.v);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Number.isFinite(v) && v < VIS) return null;
  return { x: x * aspect, y };
}

const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a || b || null);

/**
 * Which signature an exercise should show. Names decide (order matters: "leg curl" before "curl",
 * "shoulder press" before "press"); null = no signature, every rep counts as before.
 */
export function movementFamily(exerciseName = "") {
  const n = clean(exerciseName);
  if (!n) return null;
  const has = (words) => new RegExp(`\\b(?:${words})(?:e?s)?\\b`).test(n);
  if (has("leg press|leg extension|leg curl|hamstring curl|lying curl|seated curl|nordic|hack squat|pendulum squat|belt squat|sissy")) return "legMachine";
  if (has("split squat|bulgarian|lunge|step.?up|pistol|skater|cossack")) return "lunge";
  if (has("hip thrust|glute bridge|bridge|frog pump")) return "bridge";
  if (has("good morning")) return "goodMorning";
  if (has("deadlift|rdl|romanian|stiff.?leg|rack pull|kettlebell swing|swing|pull.?through")) return "hinge";
  if (has("squat|thruster|wall ball")) return "squat";
  if (has("push.?up|press.?up")) return "pushup";
  if (has("dip")) return "dip";
  if (has("pull.?up|chin.?up|muscle.?up")) return "hang";
  if (has("pulldown|pull.?down")) return /straight.?arm/.test(n) ? null : "pulldown";
  if (has("skull ?crusher|lying tricep|lying extension|french press")) return "lyingPress";
  if (has("overhead press|ohp|shoulder press|military press|push press|arnold press|strict press|z press|landmine press")) return "overhead";
  if (has("overhead (?:tricep|triceps|extension)|tricep overhead|french")) return "overheadExt";
  if (has("bench|floor press|chest press|incline press|decline press|dumbbell press|db press")) return /machine|seated|cable/.test(n) ? "seatedPress" : "lyingPress";
  if (has("upright row")) return "uprightRow";
  if (has("lateral raise|side raise|front raise|y.?raise|lu raise")) return "raise";
  if (has("pushdown|push.?down|tricep extension|triceps extension|kickback")) return "tricepDown";
  if (has("curl")) return "curl";
  if (has("row")) return /\b(seal|chest.?supported|inverted|machine|seated|cable)\b/.test(n) ? "rowAny" : "row";
  return null;
}

/** A barbell squat holds the bar at the shoulders; dumbbell and machine variants don't. */
function handsAtShoulders(exerciseName = "") {
  const n = clean(exerciseName);
  if (/\b(dumbbell|db|kettlebell|kb|trap|hex|belt|zercher|landmine|jefferson|smith)\b/.test(n)) return false;
  return /\b(squat|thruster|wall ball)\b/.test(n);
}

/** Good mornings and hinges with the bar on the back: no hanging-hands check. */
function handsHang(exerciseName = "") {
  const n = clean(exerciseName);
  return /\b(deadlift|rdl|romanian|stiff.?leg|rack pull)\b/.test(n) && !/\b(landmine|cable)\b/.test(n);
}

function angleAt(a, b, c) {
  if (!a || !b || !c) return null;
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (mag <= 1e-9) return null;
  return (Math.acos(Math.max(-1, Math.min(1, (abx * cbx + aby * cby) / mag))) * 180) / Math.PI;
}

/** One compact record per pose frame, kept by the tracker for a few seconds. */
export function frameRecord(landmarks, aspect = 1, t = 0) {
  const P = {};
  for (const [k, i] of Object.entries(IDX)) P[k] = pt(landmarks, i, aspect);
  const sc = mid(P.lS, P.rS);
  const hc = mid(P.lH, P.rH);
  if (!sc || !hc) return null;
  const T = Math.hypot(sc.x - hc.x, sc.y - hc.y);
  const W = P.lS && P.rS ? Math.hypot(P.lS.x - P.rS.x, P.lS.y - P.rS.y) : null;
  const pair = (fn) => [fn("l"), fn("r")];
  return {
    t,
    sc,
    hc,
    T,
    W,
    ankles: pair((s) => P[`${s}A`]),
    knees: pair((s) => P[`${s}K`]),
    wrists: pair((s) => P[`${s}W`]),
    knee: pair((s) => angleAt(P[`${s}H`], P[`${s}K`], P[`${s}A`])),
    elbow: pair((s) => angleAt(P[`${s}S`], P[`${s}E`], P[`${s}W`])),
    shoulder: pair((s) => angleAt(P[`${s}H`], P[`${s}S`], P[`${s}E`])),
    hip: pair((s) => angleAt(P[`${s}S`], P[`${s}H`], P[`${s}K`])),
  };
}

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const range = (xs) => {
  const s = xs.filter(Number.isFinite);
  return s.length >= 3 ? Math.max(...s) - Math.min(...s) : null;
};
/** Moving median over 5 frames: pose jitter on a hidden limb isn't movement. */
function smooth(xs) {
  return xs.map((_, i) => median(xs.slice(Math.max(0, i - 2), i + 3)));
}
/** Spread of a series between its 10th and 90th percentile, after smoothing. */
function spread(xs) {
  const s = smooth(xs).filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length < 3) return null;
  return s[Math.floor(s.length * 0.9 - 1e-9)] - s[Math.floor(s.length * 0.1)];
}

/** Torso lean in the picture: 0 = upright, 90 = lying flat side-on. */
function tilt(f) {
  return (Math.atan2(Math.abs(f.sc.x - f.hc.x), f.hc.y - f.sc.y) * 180) / Math.PI;
}

const splitStance = (f) => (f.kneeGap != null && f.kneeGap >= 0.6) || (f.stanceDy != null && (f.stanceDy >= 0.65 || f.stanceDx >= 1.3));
const levelStance = (f) => f.kneeGap != null && f.kneeGap < 0.3 && !(f.stanceDx != null && f.stanceDx >= 1.3);

function posture(f, scale) {
  const a = tilt(f);
  // Lying seen from the feet or head end: the torso looks short next to the shoulders
  const short = f.W && f.W > scale * 0.45 ? f.T / f.W : null;
  if (a > 55 || (short != null && short < 0.5)) return "flat";
  if (a < 35 && (short == null || short > 1.0)) return "upright";
  return "unclear";
}

function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  const xs = [];
  const ys = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) { xs.push(a[i]); ys.push(b[i]); }
  if (xs.length < 8) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/**
 * What the body did between two times. Distances are in body lengths (torso, or 1.3 shoulder
 * widths when the torso is foreshortened), so they read the same near or far from the camera.
 */
export function repFeatures(frames = [], from = 0, to = Infinity) {
  const span = frames.filter((f) => f && f.t >= from - 150 && f.t <= to + 50);
  if (span.length < 6) return null;
  const scale = median(span.map((f) => Math.max(f.T, (f.W || 0) * 1.3)));
  if (!(scale > 0.02)) return null;
  const first = span.slice(0, Math.max(2, Math.floor(span.length * 0.1)));
  const start = {
    hy: median(first.map((f) => f.hc.y)),
    sy: median(first.map((f) => f.sc.y)),
    T: median(first.map((f) => f.T)),
  };
  const ys = (k) => smooth(span.map((f) => f[k].y)).filter(Number.isFinite);
  const hipDown = (Math.max(...ys("hc")) - start.hy) / scale;
  const hipUp = (start.hy - Math.min(...ys("hc"))) / scale;
  const shDown = (Math.max(...ys("sc")) - start.sy) / scale;
  const shUp = (start.sy - Math.min(...ys("sc"))) / scale;

  // Feet: how far each visible ankle moved, and the most either one lifted
  let footMove = null;
  let footLift = null;
  for (const side of [0, 1]) {
    const pts = span.map((f) => f.ankles[side]);
    if (pts.filter(Boolean).length < span.length * 0.6) continue;
    const xs = pts.map((p) => (p ? p.x : null));
    const ysA = smooth(pts.map((p) => (p ? p.y : null)));
    footMove = Math.max(footMove ?? 0, Math.hypot(spread(xs) ?? 0, spread(ysA) ?? 0) / scale);
    const base = median(ysA.slice(0, 5));
    const low = ysA.filter(Number.isFinite).sort((a, b) => a - b);
    footLift = Math.max(footLift ?? 0, (base - low[Math.floor(low.length * 0.08)]) / scale);
  }

  // Legs working together (squat) or taking turns (walking, marching)
  const kl = smooth(span.map((f) => f.knee[0]));
  const kr = smooth(span.map((f) => f.knee[1]));
  const kneeRom = [range(kl), range(kr)];
  const kneeCorr = correlation(kl, kr);
  const kneesAlternate = kneeCorr != null && kneeCorr < -0.2 && kneeRom.every((r) => r != null && r > 15);
  const kneesTogether = kneeCorr != null && kneeCorr > 0.5 && kneeRom.every((r) => r != null && r > 15);

  // Hands relative to the shoulders (+ = above), at the start and at their highest
  const wristRel = (f) => {
    const ws = f.wrists.filter(Boolean);
    if (!ws.length) return null;
    return (f.sc.y - ws.reduce((s, w) => s + w.y, 0) / ws.length) / scale;
  };
  const rels = smooth(span.map(wristRel));
  const startHands = median(first.map(wristRel));
  const handsTop = rels.some(Number.isFinite) ? Math.max(...rels.filter(Number.isFinite)) : null;
  const handsLow = rels.some(Number.isFinite) ? Math.min(...rels.filter(Number.isFinite)) : null;
  // Highest the hands got around the rep, with some time either side: a press's lockout can fall
  // just outside a rep that the tracker timed from the bottom
  const pad = Math.min(1200, Math.max(600, (to - from) * 0.5));
  const near = smooth(frames.filter((f) => f && f.t >= from - pad && f.t <= to + pad).map(wristRel)).filter(Number.isFinite);
  const handsReach = near.length ? Math.max(...near) : handsTop;
  const handsAboveShare = rels.filter(Number.isFinite).length
    ? rels.filter((r) => Number.isFinite(r) && r > 0.1).length / rels.filter(Number.isFinite).length
    : null;
  // How far the hands moved up and down in the picture
  const wy = span.map((f) => {
    const ws = f.wrists.filter(Boolean);
    return ws.length ? ws.reduce((s, w) => s + w.y, 0) / ws.length : null;
  });
  const handTravel = spread(wy) != null ? spread(wy) / scale : null;
  // Longest time the hands sat still at their highest point: a held phone or bottle, not a rep
  let topHoldMs = null;
  const wys = smooth(wy);
  const top = Math.min(...wys.filter(Number.isFinite));
  if (Number.isFinite(top) && (range(wys) ?? 0) / scale >= 0.2) {
    topHoldMs = 0;
    let runFrom = null;
    span.forEach((f, i) => {
      const near = Number.isFinite(wys[i]) && wys[i] - top <= scale * 0.08;
      if (near && runFrom == null) runFrom = f.t;
      if (near) topHoldMs = Math.max(topHoldMs, f.t - runFrom);
      else runFrom = null;
    });
  }

  const tilts = span.map(tilt);
  const startTilt = median(first.map(tilt));
  const tiltChange = Math.max(...tilts) - startTilt;
  const shrink = start.T > 0 ? Math.min(...span.map((f) => f.T)) / start.T : null;
  const startPosture = posture({ ...first[0], sc: { x: median(first.map((f) => f.sc.x)), y: start.sy }, hc: { x: median(first.map((f) => f.hc.x)), y: start.hy }, T: start.T, W: median(first.map((f) => f.W)) }, scale);

  // Stance: how far apart the feet are, side to side (x) and front to back (y, as the far foot
  // sits higher in the picture). A split stance reads clearly apart; a squat stance level.
  const both = first.filter((f) => f.ankles[0] && f.ankles[1]);
  const stanceDx = both.length >= first.length * 0.6 && both.length ? Math.abs(median(both.map((f) => f.ankles[0].x - f.ankles[1].x))) / scale : null;
  const stanceDy = both.length >= first.length * 0.6 && both.length ? Math.abs(median(both.map((f) => f.ankles[0].y - f.ankles[1].y))) / scale : null;

  // Knee heights at the bottom: level in a squat, far apart in a split squat (back knee near the
  // floor, front knee up by the hip). Reads from any camera height, unlike the feet.
  const kg = smooth(span.map((f) => (f.knees[0] && f.knees[1] ? Math.abs(f.knees[0].y - f.knees[1].y) / scale : null)));
  const kneeGap = kg.filter(Number.isFinite).length >= span.length * 0.6 ? Math.max(...kg.filter(Number.isFinite)) : null;

  const sideRom = (k) => {
    const r = [range(smooth(span.map((f) => f[k][0]))), range(smooth(span.map((f) => f[k][1])))].filter((v) => v != null);
    return r.length ? Math.max(...r) : null;
  };

  return {
    scale,
    posture: startPosture,
    facing: start.T > 0 ? median(first.map((f) => f.W)) / start.T : null,
    kneeGap,
    stanceDx,
    stanceDy,
    startTilt,
    tiltChange,
    shrink,
    hipDown,
    hipUp,
    shDown,
    shUp,
    footMove,
    footLift,
    kneesAlternate,
    kneesTogether,
    kneeRom: sideRom("knee"),
    hipRom: sideRom("hip"),
    elbowRom: sideRom("elbow"),
    shoulderRom: sideRom("shoulder"),
    startHands,
    handsTop,
    handsLow,
    handsAboveShare,
    handsReach,
    handTravel,
    topHoldMs,
  };
}

const planted = (f, limit = 0.45) => f.footMove == null || f.footMove <= limit;
const notStepping = (f) => !f.kneesAlternate && (f.footLift == null || f.footLift < 0.3) && planted(f, 0.55);

/**
 * Does this rep fit the exercise? { ok, reason } — reason "stepping" for walking or marching about,
 * "movement" for a different lift. Unknown families always pass.
 */
export function checkRep(family, f, { exerciseName = "", rep = null } = {}) {
  if (!family || !f) return { ok: true };
  const fail = (reason) => ({ ok: false, reason });
  const upright = f.posture === "upright";
  const flat = f.posture === "flat";
  // Arms held still at the top for seconds: checking a phone or drinking, not a rep
  if (["curl", "raise", "uprightRow", "row", "rowAny"].includes(family) && f.topHoldMs != null && f.topHoldMs > 2500) return fail("movement");
  switch (family) {
    case "squat":
      if (!notStepping(f)) return fail("stepping");
      if (flat) return fail("movement");
      if (f.hipDown < 0.25) return fail("movement");
      if (f.shDown > 0.3 && f.hipDown / f.shDown < 0.3) return fail("movement"); // a hinge
      // Bar on the back but hands hanging low and the hips hardly dropping: a deadlift. Hands alone
      // aren't trusted (a hidden wrist can be placed at the hip)
      if (handsAtShoulders(exerciseName) && f.startHands != null && f.startHands < -0.55 && f.shDown > 0 && f.hipDown / f.shDown < 0.6) return fail("movement");
      if (splitStance(f)) return fail("movement"); // one foot forward: a split squat or lunge
      return { ok: true };
    case "hinge":
    case "goodMorning":
      if (!notStepping(f)) return fail("stepping");
      if (flat) return fail("movement");
      if (f.tiltChange < 18 && (f.shrink == null || f.shrink > 0.88)) return fail("movement");
      if (family === "hinge" && handsHang(exerciseName) && f.startHands != null && f.startHands > -0.5) return fail("movement");
      if (f.hipUp >= 0.2 && f.shUp < f.hipUp * 0.5) return fail("movement"); // hips driving up, shoulders still: a hip thrust
      return { ok: true };
    case "lunge": {
      // Walking, reverse and alternating lunges step on every rep, so only the drop is checked
      const steps = /walk|revers|alternat|step|skater|cossack|pistol|lateral|side|curtsy/.test(String(exerciseName).toLowerCase());
      if (Math.max(f.hipDown, f.hipUp) < 0.18) return fail(f.footLift > 0.15 ? "stepping" : "movement");
      if (steps) return { ok: true };
      if (f.kneesAlternate) return fail("stepping");
      if (levelStance(f)) return fail("movement"); // feet side by side: a squat
      return { ok: true };
    }
    case "legMachine":
      if (f.kneesAlternate && !/single|one/.test(clean(exerciseName))) return fail("stepping");
      if (upright && f.hipDown > 0.35) return fail("movement"); // squatting, not on the machine
      return { ok: true };
    case "bridge":
      if (!notStepping(f)) return fail("stepping");
      if (upright && f.hipDown > 0.2) return fail("movement");
      if (f.hipUp < 0.1 && f.hipDown < 0.1) return fail("movement");
      return { ok: true };
    case "lyingPress":
      if (f.footMove != null && f.footMove > 0.7 && !flat) return fail("stepping");
      if (f.handsReach != null && f.handsReach < 0.3) return fail("movement"); // hands never above the shoulders: a row or push-up
      if (upright) return fail("movement");
      if (f.hipDown > 0.3 || f.shDown > 0.3) return fail("movement"); // body moving, not the bar: push-ups
      return { ok: true };
    case "pushup":
      if (upright) return fail("movement");
      if (Math.max(f.shDown, f.shUp) < 0.1) return fail("movement"); // body still, hands moving: a press
      if (f.handsLow != null && f.handsLow > 0.3) return fail("movement"); // hands stay up off the floor: a press
      return { ok: true };
    case "overhead":
      if (!notStepping(f)) return fail("stepping");
      if (flat) return fail("movement");
      if (f.handsReach != null && f.handsReach < (/landmine/.test(String(exerciseName).toLowerCase()) ? 0.45 : 0.55)) return fail("movement"); // hands not overhead
      if (f.hipDown > 0.45) return fail("movement"); // a thruster or squat
      return { ok: true };
    case "seatedPress":
      if (!notStepping(f)) return fail("stepping");
      return { ok: true };
    case "curl":
      if (!notStepping(f)) return fail("stepping");
      if (flat) return fail("movement");
      if (f.handsTop != null && f.handsTop > 0.25) return fail("movement"); // overhead or to the face
      if (f.shoulderRom != null && f.shoulderRom > 45) return fail("movement"); // upper arm swinging up
      if (f.hipDown > 0.25) return fail("movement");
      if (rep && rep.joint === "elbow" && rep.startAngle < 120 && rep.turnAngle > rep.startAngle) return fail("movement"); // straightening from bent: a pushdown
      return { ok: true };
    case "tricepDown":
      if (!notStepping(f)) return fail("stepping");
      if (flat) return fail("movement");
      if (f.handsTop != null && f.handsTop > 0.25) return fail("movement");
      if (rep && rep.joint === "elbow" && rep.startAngle > 140 && rep.turnAngle < rep.startAngle) return fail("movement"); // bending from straight: a curl
      return { ok: true };
    case "overheadExt":
      if (!notStepping(f)) return fail("stepping");
      if (f.handsTop != null && f.handsTop < 0.3) return fail("movement");
      return { ok: true };
    case "row":
      if (!notStepping(f)) return fail("stepping");
      if (f.handsTop != null && f.handsTop > 0.25) return fail("movement");
      if (upright && f.facing != null && f.facing < 0.65 && f.startTilt < 15 && f.tiltChange < 15) return fail("movement"); // side on and standing tall: curls, not a bent-over row
      return { ok: true };
    case "rowAny":
    case "uprightRow":
      if (!notStepping(f)) return fail("stepping");
      if (f.handsTop != null && f.handsTop > 0.5) return fail("movement");
      return { ok: true };
    case "raise":
      if (!notStepping(f)) return fail("stepping");
      if (f.handsTop != null && f.handsTop > 0.6) return fail("movement"); // all the way overhead
      return { ok: true };
    case "hang":
      if (f.handsAboveShare != null && f.handsAboveShare < 0.6) return fail("movement");
      if (f.shUp < 0.15) return fail("movement"); // body not rising: a pulldown, curl or squat
      if (f.kneeRom != null && f.kneeRom > 60 && f.hipDown > 0.3) return fail("movement"); // legs doing the work: a squat
      return { ok: true };
    case "pulldown":
      if (f.handsAboveShare != null && f.handsAboveShare < 0.35 && (f.handsTop ?? 0) < 0.3) return fail("movement");
      return { ok: true };
    case "dip":
      if (flat) return fail("movement");
      if (Math.max(f.shUp, f.shDown) < 0.15) return fail("movement");
      return { ok: true };
    default:
      return { ok: true };
  }
}

const LABELS = {
  squat: "squats",
  lunge: "split squats",
  hinge: "deadlifts",
  lyingPress: "bench press",
  pushup: "push-ups",
  overhead: "an overhead press",
  curl: "curls",
  row: "rows",
  hang: "pull-ups",
  bridge: "hip thrusts",
};

/** Families that count the same movement, so a "looks like" between them isn't a mismatch. */
const SAME = {
  squat: ["squat", "legMachine"],
  lunge: ["lunge"],
  hinge: ["hinge", "goodMorning", "rowAny"],
  lyingPress: ["lyingPress", "seatedPress", "pushup"],
  pushup: ["pushup", "lyingPress", "dip"],
  overhead: ["overhead", "seatedPress", "overheadExt", "raise", "pulldown"],
  curl: ["curl", "rowAny", "uprightRow", "tricepDown"],
  row: ["row", "rowAny", "hinge"],
  hang: ["hang", "pulldown"],
  bridge: ["bridge", "hinge", "legMachine"],
};

/**
 * What a rep looks like when it's clear: { key, label } or null. Only calls it when the
 * signature is unmistakable; anything in between stays null so the coach never guesses out loud.
 */
export function looksLike(f, rep = null) {
  if (!f) return null;
  if (f.kneesAlternate || (f.footMove != null && f.footMove > 0.7 && f.hipDown < 0.2)) return { key: "stepping", label: null };
  const upright = f.posture === "upright";
  const flat = f.posture === "flat";
  const joint = rep?.joint;
  if (upright && planted(f) && f.hipDown >= 0.4 && f.shDown > 0 && f.hipDown / f.shDown >= 0.72 && (f.startHands == null || f.startHands > -0.5)) {
    return splitStance(f) ? { key: "lunge", label: LABELS.lunge } : { key: "squat", label: LABELS.squat };
  }
  if (upright && planted(f) && f.tiltChange >= 40 && f.shDown >= 0.5 && f.hipDown / f.shDown <= 0.5 && f.startHands != null && f.startHands < -0.7) return { key: "hinge", label: LABELS.hinge };
  if (flat && f.hipUp >= 0.2 && f.shDown < 0.15 && (joint === "hip" || joint === "knee" || !joint)) return { key: "bridge", label: LABELS.bridge };
  if (flat && (f.elbowRom ?? 0) >= 45 && Math.max(f.shDown, f.shUp) >= 0.2 && f.hipDown < 0.6) return { key: "pushup", label: LABELS.pushup };
  if (flat && (f.elbowRom ?? 0) >= 45 && f.shDown < 0.1 && f.hipDown < 0.1 && (f.handTravel ?? 0) >= 0.3) return { key: "lyingPress", label: LABELS.lyingPress };
  if (!upright) return null;
  if (f.handsAboveShare != null && f.handsAboveShare > 0.8 && f.shUp >= 0.3) return { key: "hang", label: LABELS.hang };
  if ((f.elbowRom ?? 0) >= 50 && f.handsTop != null && f.handsTop >= 0.7 && f.hipDown < 0.3 && f.startHands != null && f.startHands < 0.5) return { key: "overhead", label: LABELS.overhead };
  if ((f.elbowRom ?? 0) >= 60 && f.handsTop != null && f.handsTop < 0.15 && (f.shoulderRom ?? 0) <= 30 && f.hipDown < 0.15 && f.startTilt < 20
    && rep && rep.joint === "elbow" && rep.startAngle >= 140 && rep.turnAngle < rep.startAngle) return { key: "curl", label: LABELS.curl };
  return null;
}

/** True when what the rep looks like is a different lift from the one picked. */
export function contradicts(family, seen) {
  if (!family || !seen?.key || seen.key === "stepping") return false;
  return !(SAME[seen.key] || [seen.key]).includes(family);
}

export default { movementFamily, frameRecord, repFeatures, checkRep, looksLike, contradicts };
