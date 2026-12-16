/**
 * Exercise-specific coaching rules and tempo policy for Live Coach / AI PT.
 * Safe defaults when no rule matches — never throw on missing data.
 */

function cleanText(value = "") {
  return String(value ?? "").trim();
}

function cleanLower(value = "") {
  return cleanText(value).toLowerCase().replace(/\s+/g, " ");
}

function compactList(values = [], limit = 4) {
  const items = (Array.isArray(values) ? values : [])
    .map((v) => cleanText(v))
    .filter(Boolean)
    .slice(0, limit);
  return items;
}

/** @typedef {{ id: string, aliases: string[], label: string, groupHints: string[], tempo: { eccentric: string, pause: string, concentric: string, label: string }, formCues: string[], commonFaults: string[], nextSetAdvice: string[], escalation: Record<string, string>, primaryCue: string }} ExerciseRule */

/** @type {ExerciseRule[]} */
const EXERCISE_RULES = [
  {
    id: "bench_press",
    aliases: [
      "bench press",
      "barbell bench",
      "flat bench",
      "chest press",
      "db bench",
      "dumbbell bench",
      "incline bench",
      "decline bench",
    ],
    label: "Bench press",
    groupHints: ["chest"],
    tempo: {
      eccentric: "2s controlled lower",
      pause: "brief stable pause on chest if needed",
      concentric: "strong press",
      label: "2-0-1 (controlled lower, strong press)",
    },
    formCues: [
      "Retract scapula and keep upper back tight",
      "Lower with control — no bouncing off the chest",
      "Drive feet and press the bar in a slight arc",
      "Keep wrists stacked over elbows",
    ],
    commonFaults: [
      "bouncing bar off chest",
      "flared elbows under load",
      "losing shoulder blade contact",
      "uneven lockout",
      "hips lifting off the bench",
    ],
    nextSetAdvice: [
      "If the bar bounces, pause lightly on the chest before pressing",
      "If elbows flare hard, tuck slightly and keep wrists over elbows",
      "If one side leads, slow the lower and match both sides",
    ],
    escalation: {
      bouncing: "Stop the bounce. Touch chest, pause one count, then press.",
      elbows: "Tuck elbows slightly and stack wrists over elbows every rep.",
      hips: "Plant feet and keep glutes on the bench — no hip drive.",
      uneven: "Slow the eccentric and match both arms through lockout.",
    },
    primaryCue: "Controlled lower, stable chest touch, strong press — no bounce.",
  },
  {
    id: "deadlift",
    aliases: [
      "deadlift",
      "conventional deadlift",
      "sumo deadlift",
      "romanian deadlift",
      "rdl",
      "trap bar deadlift",
      "hex bar deadlift",
    ],
    label: "Deadlift",
    groupHints: ["back", "hamstrings", "legs", "posterior"],
    tempo: {
      eccentric: "controlled lower / hinge",
      pause: "reset brace at the floor if form breaks",
      concentric: "smooth pull — no yank",
      label: "Brace → smooth pull → controlled reset",
    },
    formCues: [
      "Brace hard before every pull",
      "Bar close to the body, neutral spine",
      "Push the floor away — don't yank the bar",
      "Lock hips and shoulders together at the top",
      "Reset if the hinge shape breaks",
    ],
    commonFaults: [
      "rounding the lower back",
      "jerking the bar off the floor",
      "hips shooting up first",
      "bouncing reps",
      "overextending at lockout",
    ],
    nextSetAdvice: [
      "If the back rounds, lower the load and re-brace before the pull",
      "If hips rise first, set tension and drive legs harder off the floor",
      "If bouncing, reset each rep from a dead stop",
    ],
    escalation: {
      rounding: "Drop ego load. Neutral spine and hard brace before every rep.",
      yank: "Take the slack out of the bar, then pull smooth.",
      hips: "Keep chest and hips rising together — push the floor.",
      bounce: "Dead stop each rep. No bounce off the floor.",
    },
    primaryCue: "Brace first, pull smooth, neutral spine — no bounce.",
  },
  {
    id: "squat",
    aliases: [
      "squat",
      "back squat",
      "front squat",
      "goblet squat",
      "hack squat",
      "leg press",
      "safety bar squat",
      "box squat",
    ],
    label: "Squat",
    groupHints: ["legs", "quads", "glutes"],
    tempo: {
      eccentric: "2s controlled descent",
      pause: "tension at the bottom — no bounce",
      concentric: "strong drive up",
      label: "2-0-1 (controlled descent, strong drive)",
    },
    formCues: [
      "Brace and keep ribs stacked over hips",
      "Control the descent to your depth target",
      "Knees track over mid-foot / middle toes",
      "Drive up without folding forward",
    ],
    commonFaults: [
      "knees caving in",
      "bouncing out of the hole",
      "heels lifting",
      "excessive forward lean",
      "cutting depth short",
    ],
    nextSetAdvice: [
      "If knees cave, push knees out over toes and slow the bottom",
      "If bouncing, pause lightly in the hole then drive",
      "If depth is short, reduce load and own full range",
    ],
    escalation: {
      knees: "Push knees out over toes every rep — no cave.",
      bounce: "Own the bottom. Pause one count, then drive.",
      lean: "Brace harder and keep chest tall through the drive.",
      depth: "Hit depth first. Load comes second.",
    },
    primaryCue: "Controlled descent, hit depth, knees track, strong drive up.",
  },
  {
    id: "row",
    aliases: [
      "row",
      "dumbbell row",
      "db row",
      "barbell row",
      "bent over row",
      "cable row",
      "seated row",
      "chest supported row",
      "pendlay row",
      "t-bar row",
    ],
    label: "Row",
    groupHints: ["back"],
    tempo: {
      eccentric: "controlled lower",
      pause: "1s squeeze at the top",
      concentric: "elbows drive back",
      label: "1-1-2 (pull, pause, controlled lower)",
    },
    formCues: [
      "Drive elbows, not hands",
      "Pause and squeeze at the top",
      "Control the lower — no dropping",
      "Keep torso quiet — no twist or heave",
    ],
    commonFaults: [
      "torso twisting",
      "using momentum / heaving",
      "short range of motion",
      "dropping the eccentric",
      "shrugging instead of rowing",
    ],
    nextSetAdvice: [
      "If the torso twists, reduce load and pin the ribcage",
      "If no pause at the top, own a one-count squeeze",
      "If the lower is sloppy, slow the eccentric to two seconds",
    ],
    escalation: {
      twist: "Freeze the torso. Elbows only — no rotation.",
      momentum: "Stop the heave. Strict pull, pause, controlled lower.",
      range: "Full stretch at the bottom, full squeeze at the top.",
      shrug: "Pull elbows back into the hip pocket, not up to the ears.",
    },
    primaryCue: "Pause at the top, control the lower, no torso twist.",
  },
  {
    id: "pull_up",
    aliases: [
      "pull-up",
      "pull up",
      "pullup",
      "chin-up",
      "chin up",
      "chinup",
      "lat pulldown",
      "assisted pull-up",
      "band pull-up",
    ],
    label: "Pull-up / pulldown",
    groupHints: ["back", "lats"],
    tempo: {
      eccentric: "2–3s controlled lower",
      pause: "optional brief hang / stretch at bottom",
      concentric: "full pull to chin/chest",
      label: "1-0-3 (full pull, slow lower)",
    },
    formCues: [
      "Full range — chin over bar or full stretch at bottom",
      "Control the lower — no free fall",
      "Avoid kipping or swinging",
      "Pack the shoulders before the pull",
    ],
    commonFaults: [
      "swinging / kipping",
      "half reps",
      "dropping through the eccentric",
      "shrugging at the top",
      "excessive lean back on pulldown",
    ],
    nextSetAdvice: [
      "If swinging, pause dead hang and pull strict",
      "If range is short, own full lower before the next pull",
      "If the eccentric is fast, take three seconds on the way down",
    ],
    escalation: {
      swing: "Kill the swing. Dead hang, strict pull only.",
      half: "Full lower every rep — no short stroke.",
      drop: "Three-second lower. Own the eccentric.",
    },
    primaryCue: "Full range, controlled lower, no swinging.",
  },
  {
    id: "overhead_press",
    aliases: [
      "overhead press",
      "shoulder press",
      "military press",
      "ohp",
      "strict press",
      "dumbbell shoulder press",
      "db shoulder press",
      "seated press",
      "push press",
    ],
    label: "Shoulder / overhead press",
    groupHints: ["shoulders"],
    tempo: {
      eccentric: "controlled lower to shoulders",
      pause: "brief settle if needed — no bounce",
      concentric: "drive up with intent",
      label: "1-0-2 (strong press, controlled lower)",
    },
    formCues: [
      "Ribs down — brace before the press",
      "Bar path close to the face / ears",
      "No excessive lean or hip drive (unless push press)",
      "Lock out stacked over mid-foot",
    ],
    commonFaults: [
      "excessive back lean",
      "flaring ribs",
      "pressing out in front",
      "shrugging into the neck",
      "bouncing out of the bottom",
    ],
    nextSetAdvice: [
      "If leaning hard, reduce load and keep ribs stacked",
      "If the path drifts forward, think 'up and slightly back'",
      "If bouncing, settle briefly at the shoulders then press",
    ],
    escalation: {
      lean: "Ribs down, glutes tight — no backbend press.",
      path: "Keep the bar close to the face and finish over mid-foot.",
      shrug: "Press the weight, don't shrug into your ears.",
    },
    primaryCue: "Ribs down, controlled path, strong press — no excessive lean.",
  },
  {
    id: "rdl_hinge",
    aliases: ["hip hinge", "good morning", "single leg rdl", "single-leg rdl"],
    label: "Hip hinge",
    groupHints: ["hamstrings", "glutes", "posterior"],
    tempo: {
      eccentric: "2–3s hinge",
      pause: "stretch tension at end range",
      concentric: "drive hips through",
      label: "3-1-1 (slow hinge, squeeze top)",
    },
    formCues: [
      "Soft knees, hinge at the hips",
      "Feel the hamstring stretch before reversing",
      "Neutral spine throughout",
      "Squeeze glutes to stand tall",
    ],
    commonFaults: [
      "rounding the back",
      "bending the knees too much",
      "cutting the stretch short",
      "hyperextending at the top",
    ],
    nextSetAdvice: [
      "If the back rounds, shorten range and brace harder",
      "If the stretch is missing, push hips further back",
    ],
    escalation: {
      rounding: "Neutral spine first. Shorten range until shape holds.",
    },
    primaryCue: "Hinge slow, keep spine neutral, squeeze glutes at the top.",
  },
  {
    id: "lunge",
    aliases: [
      "lunge",
      "walking lunge",
      "reverse lunge",
      "bulgarian split squat",
      "split squat",
      "step up",
      "step-up",
    ],
    label: "Lunge / split squat",
    groupHints: ["legs", "quads", "glutes"],
    tempo: {
      eccentric: "2s controlled lower",
      pause: "optional brief bottom pause",
      concentric: "drive through front foot",
      label: "2-0-1",
    },
    formCues: [
      "Front knee tracks over mid-foot",
      "Torso tall, brace core",
      "Control the lower — no collapse",
      "Drive through the front heel/mid-foot",
    ],
    commonFaults: [
      "front knee caving",
      "falling forward",
      "short range",
      "pushing mostly off the back foot",
    ],
    nextSetAdvice: [
      "If the front knee caves, slow the descent and push knee out",
      "If balance fails, shorten stride slightly and brace harder",
    ],
    escalation: {
      knees: "Front knee tracks mid-foot — no cave inward.",
      balance: "Shorter steps, harder brace, own the bottom.",
    },
    primaryCue: "Controlled lower, knee tracks, drive through the front foot.",
  },
  {
    id: "curl",
    aliases: [
      "curl",
      "bicep curl",
      "biceps curl",
      "hammer curl",
      "preacher curl",
      "cable curl",
    ],
    label: "Curl",
    groupHints: ["biceps", "arms"],
    tempo: {
      eccentric: "2–3s lower",
      pause: "brief squeeze at top",
      concentric: "controlled flex",
      label: "1-1-3",
    },
    formCues: [
      "Elbows pinned — no swinging",
      "Full supination or intended grip",
      "Slow the negative",
      "Avoid shoulder shrug",
    ],
    commonFaults: ["swinging body", "partial range", "elbows drifting forward", "dropping the eccentric"],
    nextSetAdvice: [
      "If swinging, reduce load and pin elbows",
      "If range is short, full stretch at the bottom",
    ],
    escalation: {
      swing: "Strict curl only. Elbows glued to your sides.",
    },
    primaryCue: "No swing. Squeeze at the top, slow the lower.",
  },
  {
    id: "tricep_extension",
    aliases: [
      "tricep extension",
      "triceps extension",
      "skull crusher",
      "overhead extension",
      "pushdown",
      "tricep pushdown",
      "cable pushdown",
      "close grip bench",
      "close-grip bench",
    ],
    label: "Tricep extension",
    groupHints: ["triceps", "arms"],
    tempo: {
      eccentric: "2s lower",
      pause: "optional stretch at end range",
      concentric: "full lockout without snap",
      label: "1-0-2",
    },
    formCues: [
      "Elbows stable — no flaring wild",
      "Full lockout without slamming joints",
      "Control the return phase",
    ],
    commonFaults: ["elbows flaring", "using momentum", "short lockout", "snapping lockout"],
    nextSetAdvice: [
      "If elbows wander, lighten load and pin upper arms",
      "If lockout snaps, finish strong but controlled",
    ],
    escalation: {
      elbows: "Pin upper arms. Only the forearms move.",
    },
    primaryCue: "Elbows stable, full lockout, slow the return.",
  },
  {
    id: "lateral_raise",
    aliases: ["lateral raise", "side raise", "side lateral", "cable lateral"],
    label: "Lateral raise",
    groupHints: ["shoulders"],
    tempo: {
      eccentric: "2s lower",
      pause: "brief peak contraction optional",
      concentric: "smooth raise to just below shoulder height",
      label: "1-0-2",
    },
    formCues: [
      "Lead with elbows, slight soft elbows",
      "No swinging or shrugging",
      "Stop near shoulder height — don't dump into traps",
    ],
    commonFaults: ["swinging", "shrugging traps", "raising too high", "bending too deep at elbows"],
    nextSetAdvice: [
      "If swinging, cut load in half and raise strictly",
      "If traps take over, think 'elbows out' not 'hands up'",
    ],
    escalation: {
      swing: "Strict raises only. Soft elbows, no heave.",
    },
    primaryCue: "Elbows lead, no swing, control the lower.",
  },
];

const GROUP_FALLBACKS = {
  chest: {
    tempoLabel: "2-0-1 controlled press",
    primaryCue: "Lower under control, then press with intent while keeping shoulders stable.",
    formCues: ["Control the eccentric", "Stable scapula", "Full useful range"],
    commonFaults: ["bouncing", "partial range", "unstable shoulders"],
  },
  back: {
    tempoLabel: "1-1-2 pull and control",
    primaryCue: "Pause on contraction and control the return to keep tension on the target muscle.",
    formCues: ["Initiate with the back", "Squeeze at peak", "Control the lower"],
    commonFaults: ["momentum", "short range", "torso swing"],
  },
  shoulders: {
    tempoLabel: "smooth raise / controlled lower",
    primaryCue: "Move smoothly, avoid momentum, and control the lowering phase.",
    formCues: ["No heaving", "Controlled path", "Ribs down when pressing"],
    commonFaults: ["momentum", "excessive lean", "shrugging"],
  },
  legs: {
    tempoLabel: "2-0-1 controlled descent",
    primaryCue: "Use a controlled descent and avoid bouncing out of the bottom position.",
    formCues: ["Brace", "Depth with control", "Knees track"],
    commonFaults: ["bounce", "knee cave", "cutting depth"],
  },
  quads: {
    tempoLabel: "2-0-1",
    primaryCue: "Control the descent, own the bottom, drive up without collapsing.",
    formCues: ["Brace", "Knee tracking", "Full useful range"],
    commonFaults: ["knee cave", "bounce", "forward collapse"],
  },
  hamstrings: {
    tempoLabel: "3-1-1 hinge",
    primaryCue: "Hinge slowly, feel the stretch, then drive hips through.",
    formCues: ["Hip hinge", "Neutral spine", "Controlled reverse"],
    commonFaults: ["rounding", "short range"],
  },
  glutes: {
    tempoLabel: "controlled + full extension",
    primaryCue: "Full hip extension at the top with a hard squeeze — control the return.",
    formCues: ["Full lockout of hips", "Control the negative"],
    commonFaults: ["short lockout", "lumbar overextension"],
  },
  triceps: {
    tempoLabel: "1-0-2",
    primaryCue: "Keep elbows stable and slow the return phase on each rep.",
    formCues: ["Stable elbows", "Full lockout without snap"],
    commonFaults: ["elbow flare", "momentum"],
  },
  biceps: {
    tempoLabel: "1-1-3",
    primaryCue: "Avoid swinging and lower slowly to keep tension on the biceps.",
    formCues: ["Elbows pinned", "Slow negative"],
    commonFaults: ["swinging", "partial range"],
  },
  arms: {
    tempoLabel: "controlled isolation",
    primaryCue: "Strict path, full range, slow the eccentric.",
    formCues: ["No momentum", "Full range"],
    commonFaults: ["swinging", "short range"],
  },
  core: {
    tempoLabel: "controlled + hold",
    primaryCue: "Exhale on effort, keep ribs down, and own the end range.",
    formCues: ["Posterior tilt / ribs down", "No lumbar yank"],
    commonFaults: ["lumbar extension", "rushing"],
  },
};

const GENERAL_DEFAULT = {
  id: "general",
  label: "General",
  source: "general",
  tempo: {
    eccentric: "controlled eccentric",
    pause: "no bounce between phases",
    concentric: "smooth concentric",
    label: "Controlled tempo — no rush",
  },
  formCues: [
    "Control the eccentric",
    "Full useful range of motion",
    "Brace before each hard effort",
  ],
  commonFaults: ["rushing reps", "partial range", "losing brace"],
  nextSetAdvice: [
    "Slow the eccentric and own the hardest part of the rep",
    "If form breaks, reduce load before chasing more reps",
  ],
  escalation: {
    rush: "Cut speed. Own every phase of the rep.",
    form: "Reset setup. Quality reps only.",
  },
  primaryCue: "Controlled eccentric — no rushing the transition between reps.",
};

function scoreAliasMatch(name, alias) {
  if (!name || !alias) return 0;
  if (name === alias) return 100;
  if (name.includes(alias)) return 50 + Math.min(alias.length, 40);
  // token overlap for multi-word aliases
  const nameTokens = name.split(" ");
  const aliasTokens = alias.split(" ").filter(Boolean);
  if (!aliasTokens.length) return 0;
  const hits = aliasTokens.filter((t) => nameTokens.includes(t)).length;
  if (hits === aliasTokens.length) return 40 + hits * 5;
  if (hits > 0 && hits >= Math.ceil(aliasTokens.length / 2)) return 20 + hits * 3;
  return 0;
}

/**
 * Resolve the best exercise rule for a name/group.
 * Always returns a usable rule object (never null).
 */
export function getExerciseRule(exerciseName = "", group = "") {
  const name = cleanLower(exerciseName);
  const groupText = cleanLower(group);

  let best = null;
  let bestScore = 0;
  for (const rule of EXERCISE_RULES) {
    let score = 0;
    for (const alias of rule.aliases || []) {
      score = Math.max(score, scoreAliasMatch(name, cleanLower(alias)));
    }
    if (score > bestScore) {
      bestScore = score;
      best = rule;
    }
  }

  if (best && bestScore >= 20) {
    return {
      ...best,
      source: "exercise_rule",
      matchedScore: bestScore,
    };
  }

  const groupKey = Object.keys(GROUP_FALLBACKS).find((key) => groupText.includes(key));
  if (groupKey) {
    const fb = GROUP_FALLBACKS[groupKey];
    return {
      id: `group_${groupKey}`,
      label: `${groupKey.charAt(0).toUpperCase()}${groupKey.slice(1)} pattern`,
      aliases: [],
      groupHints: [groupKey],
      tempo: {
        eccentric: "controlled eccentric",
        pause: "no bounce",
        concentric: "smooth concentric",
        label: fb.tempoLabel,
      },
      formCues: fb.formCues,
      commonFaults: fb.commonFaults,
      nextSetAdvice: [
        "Prioritize form over load if the last set broke down",
        "Keep tempo honest on the eccentric",
      ],
      escalation: {
        form: "Reset technique before adding load.",
      },
      primaryCue: fb.primaryCue,
      source: "group_fallback",
      matchedScore: 10,
    };
  }

  return {
    ...GENERAL_DEFAULT,
    aliases: [],
    groupHints: [],
    matchedScore: 0,
  };
}

/** Backward-compatible tempo policy shape used by Live Coach. */
export function getTempoPolicy(exerciseName = "", group = "") {
  const rule = getExerciseRule(exerciseName, group);
  return {
    id: rule.id,
    label: rule.label,
    cue: rule.primaryCue || rule.tempo?.label || GENERAL_DEFAULT.primaryCue,
    tempoLabel: rule.tempo?.label || GENERAL_DEFAULT.tempo.label,
    source: rule.source || "general",
  };
}

/**
 * Build a compact live-coaching policy for the current set.
 * @param {object} opts
 * @param {string} opts.exerciseName
 * @param {string} [opts.group]
 * @param {string} [opts.planFocus] planned coachingFocus from workout plan
 * @param {string[]} [opts.recentIssues] recent fault strings from this session
 * @param {object} [opts.faultCounts] map of faultKey -> count
 */
export function buildLiveCoachPolicy({
  exerciseName = "",
  group = "",
  planFocus = "",
  recentIssues = [],
  faultCounts = {},
} = {}) {
  const rule = getExerciseRule(exerciseName, group);
  const plan = cleanText(planFocus);
  const issues = compactList(recentIssues, 3);
  const counts = faultCounts && typeof faultCounts === "object" ? faultCounts : {};

  const escalated = [];
  Object.entries(counts).forEach(([key, count]) => {
    const n = Number(count) || 0;
    if (n < 2) return;
    const msg = rule.escalation?.[key];
    if (msg) escalated.push({ key, count: n, message: msg });
  });

  // Also escalate if the same free-text issue appears twice
  const issueFreq = {};
  issues.forEach((issue) => {
    const k = cleanLower(issue);
    if (!k) return;
    issueFreq[k] = (issueFreq[k] || 0) + 1;
  });
  Object.entries(issueFreq).forEach(([issue, count]) => {
    if (count < 2) return;
    if (escalated.some((e) => cleanLower(e.message).includes(issue) || issue.includes(cleanLower(e.message)))) return;
    escalated.push({
      key: issue.slice(0, 24),
      count,
      message: `Same issue again (${count}x): ${issue}. Fix this before adding load.`,
    });
  });

  const primaryFocus = plan || rule.primaryCue || GENERAL_DEFAULT.primaryCue;
  const liveCue = escalated[0]?.message
    || issues[0]
    || primaryFocus;

  const nextSetRecommendation = escalated[0]?.message
    || (issues[0]
      ? `Next set focus: ${issues[0]}`
      : (rule.nextSetAdvice?.[0] || "Own tempo and full range on the next set."));

  return {
    ruleId: rule.id,
    label: rule.label,
    source: rule.source,
    tempoLabel: rule.tempo?.label || GENERAL_DEFAULT.tempo.label,
    tempoDetail: rule.tempo || GENERAL_DEFAULT.tempo,
    primaryFocus,
    formCues: compactList(rule.formCues, 4),
    commonFaults: compactList(rule.commonFaults, 5),
    liveCue,
    nextSetRecommendation,
    lastIssue: issues[0] || "",
    escalated: escalated.slice(0, 2),
    isEscalated: escalated.length > 0,
  };
}

/**
 * Map free-text form feedback onto known fault keys for a rule.
 * Used for escalation tracking across sets.
 */
export function detectFaultKeys(rule, textBlob = "") {
  const blob = cleanLower(textBlob);
  if (!blob || !rule) return [];

  const keys = [];
  // Whole words only ("round" must not match "ground"), and a clause that praises the point
  // ("good depth", "nice and controlled, no bouncing") isn't a fault
  const clauses = blob.split(/[.;!?,\n]+| but | and then /).map((c) => c.trim()).filter(Boolean);
  const PRAISE = /\b(good|great|nice|solid|excellent|perfect|clean|well done|spot on|on point)\b/;
  const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const add = (key, patterns) => {
    const hit = clauses.some((clause) => patterns.some((p) => {
      const m = new RegExp(`\\b${escape(p)}`).exec(clause);
      if (!m) return false;
      return !PRAISE.test(clause.slice(0, m.index + p.length + 12));
    }));
    if (hit) keys.push(key);
  };

  // Generic + rule-aware patterns
  add("bouncing", ["bounce", "bouncing", "rebound"]);
  add("elbows", ["elbow flare", "flared elbow", "elbows flare", "elbows flaring"]);
  add("hips", ["hip drive", "hips lift", "butt off", "hips shooting", "hips rise"]);
  add("uneven", ["uneven", "one side", "asymmetric"]);
  add("rounding", ["round", "rounding", "flexion under load"]);
  add("yank", ["yank", "jerk", "ripping the bar"]);
  add("knees", ["knee cave", "knees cave", "valgus", "knees caving"]);
  add("bounce", ["bounce", "bouncing"]);
  add("lean", ["excessive lean", "leaning back", "backbend", "overextend"]);
  add("depth", ["depth", "half squat", "not deep", "cut short", "partial"]);
  add("twist", ["twist", "rotation", "torso swing", "heaving"]);
  add("momentum", ["momentum", "swinging", "heave", "kip"]);
  add("range", ["short range", "partial rep", "half rep", "incomplete rom"]);
  add("shrug", ["shrug", "traps taking"]);
  add("swing", ["swing", "kipping", "kip"]);
  add("half", ["half rep", "partial", "short stroke"]);
  add("drop", ["dropping", "free fall", "uncontrolled lower"]);
  add("path", ["bar path", "pressing forward", "path drifts"]);
  add("rush", ["rush", "too fast", "speeding"]);
  add("form", ["form break", "technique broke", "broke down"]);

  // Prefer keys that exist in this rule's escalation map
  const allowed = rule.escalation && typeof rule.escalation === "object"
    ? Object.keys(rule.escalation)
    : keys;
  const filtered = keys.filter((k) => allowed.includes(k));
  return [...new Set(filtered.length ? filtered : keys)].slice(0, 4);
}

/**
 * Update a session fault map after a set. Pure function.
 * @returns {{ faultCounts: object, recentIssues: string[] }}
 */
export function recordSetFaults(sessionFaults = {}, {
  exerciseId = "",
  exerciseName = "",
  group = "",
  corrections = [],
  overall = "",
  nextSetCue = "",
} = {}) {
  const key = cleanText(exerciseId) || cleanLower(exerciseName) || "unknown";
  const prev = sessionFaults[key] || { recentIssues: [], faultCounts: {} };
  const rule = getExerciseRule(exerciseName, group);
  // Only the corrections count as faults; the overall line and the next-set cue often repeat
  // the rule's own cue or praise a point ("Good depth"), which used to be counted as the fault
  const correctionList = (Array.isArray(corrections) ? corrections : []).filter(Boolean);
  const detected = detectFaultKeys(rule, correctionList.join(". "));

  const faultCounts = { ...(prev.faultCounts || {}) };
  detected.forEach((k) => {
    faultCounts[k] = (Number(faultCounts[k]) || 0) + 1;
  });
  // A set reviewed with nothing to correct eases every fault back down, so one issue
  // doesn't nag for the rest of the session
  if (!correctionList.length) {
    Object.keys(faultCounts).forEach((k) => {
      faultCounts[k] = Math.max(0, (Number(faultCounts[k]) || 0) - 1);
    });
  }

  const newIssues = compactList(
    [
      ...(Array.isArray(corrections) ? corrections : []),
      nextSetCue,
    ].filter(Boolean),
    3
  );

  const recentIssues = [...newIssues, ...(prev.recentIssues || [])]
    .map((x) => cleanText(x))
    .filter(Boolean)
    .slice(0, 6);

  return {
    ...sessionFaults,
    [key]: {
      recentIssues,
      faultCounts,
      lastUpdatedAt: Date.now(),
      clearedByUser: false,
      seededFromMemory: !!prev.seededFromMemory,
      // Seen on camera this session (seeded-from-memory entries are not)
      observed: true,
    },
  };
}

/**
 * Clear escalation / issues for one exercise (user says form looked fine).
 * Pure function — returns a new sessionFaults map.
 */
export function clearExerciseFaults(sessionFaults = {}, {
  exerciseId = "",
  exerciseName = "",
} = {}) {
  const key = cleanText(exerciseId) || cleanLower(exerciseName);
  if (!key) return { ...(sessionFaults || {}) };
  const next = { ...(sessionFaults || {}) };
  const cleared = {
    recentIssues: [],
    faultCounts: {},
    lastUpdatedAt: Date.now(),
    clearedAt: Date.now(),
    clearedByUser: true,
    seededFromMemory: false,
    observed: false,
  };
  next[key] = cleared;
  const nameKey = cleanLower(exerciseName);
  if (nameKey && nameKey !== key) {
    next[nameKey] = { ...cleared };
  }
  return next;
}

/**
 * Seed session faults from durable trainer memory for the session's exercises.
 * Does not overwrite existing non-empty fault state or user-cleared entries.
 * memory.exerciseMemory is keyed by normalised exercise name.
 */
export function seedSessionFaultsFromMemory(sessionFaults = {}, exercises = [], exerciseMemory = {}) {
  const next = { ...(sessionFaults || {}) };
  const list = Array.isArray(exercises) ? exercises : [];
  const mem = exerciseMemory && typeof exerciseMemory === "object" ? exerciseMemory : {};

  list.forEach((exercise) => {
    const idKey = cleanText(exercise?.id);
    const nameKey = cleanLower(exercise?.name);
    if (!idKey && !nameKey) return;

    const existing = (idKey && next[idKey]) || (nameKey && next[nameKey]) || null;
    const hasExisting =
      existing
      && (
        (Array.isArray(existing.recentIssues) && existing.recentIssues.length > 0)
        || (existing.faultCounts && Object.keys(existing.faultCounts).some((k) => Number(existing.faultCounts[k]) > 0))
      );
    if (hasExisting || existing?.clearedByUser) return;

    const memEntry = (nameKey && mem[nameKey])
      || Object.values(mem).find((item) => cleanLower(item?.exerciseName) === nameKey)
      || null;
    if (!memEntry) return;

    const topCorrections = Object.entries(memEntry.commonCorrections || {})
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 3)
      .map(([text]) => cleanText(text))
      .filter(Boolean);
    const topCues = Object.entries(memEntry.commonCues || {})
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 2)
      .map(([text]) => cleanText(text))
      .filter(Boolean);

    if (!topCorrections.length && !topCues.length) return;

    // Past sessions are background only: no fault counts carried over, so nothing escalates today
    // until the camera actually sees it again
    const seeded = {
      recentIssues: compactList([...topCorrections, ...topCues], 4),
      faultCounts: {},
      lastUpdatedAt: Date.now(),
      seededFromMemory: true,
      clearedByUser: false,
      observed: false,
    };

    if (idKey) next[idKey] = seeded;
    if (nameKey && nameKey !== idKey) next[nameKey] = { ...seeded };
  });

  return next;
}

/**
 * Compact debrief-friendly summary of session form issues.
 */
export function buildSessionFaultSummary(sessionFaults = {}, exercises = []) {
  const faults = sessionFaults && typeof sessionFaults === "object" ? sessionFaults : {};
  const list = Array.isArray(exercises) ? exercises : [];
  const items = [];
  const seen = new Set();

  list.forEach((exercise) => {
    const idKey = cleanText(exercise?.id);
    const nameKey = cleanLower(exercise?.name);
    const state = (idKey && faults[idKey]) || (nameKey && faults[nameKey]) || null;
    if (!state) return;
    if (state.clearedByUser && !(state.recentIssues || []).length) return;
    // Only report issues actually seen this session — not ones carried over from memory
    if (!state.observed) return;

    const issues = compactList(state.recentIssues || [], 2);
    const countEntries = Object.entries(state.faultCounts || {})
      .filter(([, n]) => Number(n) > 0)
      .sort((a, b) => Number(b[1]) - Number(a[1]));
    const isEscalated = countEntries.some(([, n]) => Number(n) >= 2) || issues.length >= 2;
    if (!issues.length && !countEntries.length) return;

    const policy = buildLiveCoachPolicy({
      exerciseName: exercise?.name || "",
      group: exercise?.group || "",
      planFocus: exercise?.coachingFocus || "",
      recentIssues: issues,
      faultCounts: state.faultCounts || {},
    });

    const mark = idKey || nameKey;
    if (mark) seen.add(mark);
    if (nameKey) seen.add(nameKey);

    items.push({
      exerciseId: idKey,
      exerciseName: exercise?.name || "Exercise",
      issues,
      isEscalated,
      nextFocus: policy.nextSetRecommendation || issues[0] || policy.primaryFocus,
      tempoLabel: policy.tempoLabel,
      seededFromMemory: !!state.seededFromMemory,
    });
  });

  Object.entries(faults).forEach(([key, state]) => {
    if (seen.has(key) || seen.has(cleanLower(key))) return;
    if (!state?.observed) return;
    const issues = compactList(state?.recentIssues || [], 2);
    if (!issues.length) return;
    items.push({
      exerciseId: key,
      exerciseName: key,
      issues,
      isEscalated: Object.values(state?.faultCounts || {}).some((n) => Number(n) >= 2),
      nextFocus: issues[0],
      tempoLabel: "",
      seededFromMemory: !!state?.seededFromMemory,
    });
  });

  const carryForward = items
    .filter((i) => i.isEscalated || i.issues.length)
    .slice(0, 5)
    .map((i) => `${i.exerciseName}: ${i.nextFocus}`);

  return {
    items,
    carryForward,
    escalatedCount: items.filter((i) => i.isEscalated).length,
    issueExerciseCount: items.length,
    summaryLine: carryForward.length
      ? `Form focus next time — ${carryForward.slice(0, 2).join(" · ")}`
      : "",
  };
}

/**
 * Compact multi-line block for AI system context.
 */
export function formatExerciseRuleForAI(exerciseName = "", group = "", extras = {}) {
  try {
    const policy = buildLiveCoachPolicy({
      exerciseName,
      group,
      planFocus: extras.planFocus || "",
      recentIssues: extras.recentIssues || [],
      faultCounts: extras.faultCounts || {},
    });

    const lines = [
      `Exercise coaching rule: ${policy.label} (${policy.source})`,
      `  Target tempo: ${policy.tempoLabel}`,
      `  Coaching focus: ${policy.primaryFocus}`,
      policy.formCues.length ? `  Key cues: ${policy.formCues.join("; ")}` : null,
      policy.commonFaults.length ? `  Watch for: ${policy.commonFaults.join("; ")}` : null,
      policy.lastIssue ? `  Last set issue: ${policy.lastIssue}` : null,
      policy.isEscalated ? `  Escalation: ${policy.escalated.map((e) => e.message).join(" | ")}` : null,
      extras.seededFromMemory ? "  Note: focus seeded from prior session memory" : null,
      `  Next-set recommendation: ${policy.nextSetRecommendation}`,
    ];

    if (extras.plannedWeight || extras.plannedReps) {
      lines.push(
        `  Planned load/reps: ${extras.plannedWeight ? `${extras.plannedWeight}kg` : "?"} × ${extras.plannedReps || "?"}`
      );
    }
    if (extras.previousSetSummary) {
      lines.push(`  Previous set: ${extras.previousSetSummary}`);
    }

    return lines.filter(Boolean).join("\n");
  } catch {
    return `Exercise coaching rule: general defaults for ${cleanText(exerciseName) || "current lift"}`;
  }
}

export function listExerciseRuleIds() {
  return EXERCISE_RULES.map((r) => r.id);
}

export default {
  getExerciseRule,
  getTempoPolicy,
  buildLiveCoachPolicy,
  detectFaultKeys,
  recordSetFaults,
  clearExerciseFaults,
  seedSessionFaultsFromMemory,
  buildSessionFaultSummary,
  formatExerciseRuleForAI,
  listExerciseRuleIds,
};
