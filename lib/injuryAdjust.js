// lib/injuryAdjust.js
// Kirox works around a logged injury the way a PT would: exercises that load
// the sore area are swapped for kinder options when a session starts, jumps are
// dropped, and everything else stays. Pure JS — workoutStore applies it, and the
// person can still train the original session before their first set.

// Body areas, matched against what the person typed ("sore left knee", "tweaked lower back")
export const AREAS = [
  { key: "shoulder", label: "shoulder", match: /shoulder|rotator|delt|ac joint|labrum/i },
  { key: "elbow", label: "elbow", match: /elbow|tennis elbow|golfer/i },
  { key: "wrist", label: "wrist", match: /wrist|hand|thumb/i },
  { key: "lower_back", label: "lower back", match: /lower back|low back|lumbar|disc|sciatic|\bback\b|spine/i },
  { key: "neck", label: "neck", match: /neck|cervical|trap/i },
  { key: "hip", label: "hip", match: /\bhip|groin|adductor/i },
  { key: "knee", label: "knee", match: /knee|patell|acl|mcl|meniscus|it band|itb/i },
  { key: "hamstring", label: "hamstring", match: /hamstring/i },
  { key: "ankle", label: "ankle/foot", match: /ankle|achilles|foot|feet|plantar|heel|calf|shin/i },
];

// For each area: lifts that load it, and kinder swaps (first one not already in the session wins).
// drop: true removes the exercise instead (jumps and other impact work).
const RULES = {
  shoulder: [
    { match: /overhead press|military press|shoulder press|push press|ohp|arnold|behind.?the.?neck|z press/i, swaps: [["Landmine Press", "Shoulders"], ["Cable Lateral Raise", "Shoulders"]] },
    { match: /(barbell )?bench press|incline (barbell )?press|floor press/i, swaps: [["Neutral-Grip Dumbbell Press", "Chest"], ["Machine Chest Press", "Chest"]] },
    { match: /\bdips?\b/i, swaps: [["Cable Pushdown", "Triceps"]] },
    { match: /upright row/i, swaps: [["Cable Lateral Raise", "Shoulders"]] },
    { match: /snatch|jerk|clean and press/i, swaps: [["Trap Bar Deadlift", "Back"]] },
    { match: /pull.?ups?|chin.?ups?/i, swaps: [["Neutral-Grip Lat Pulldown", "Back"]] },
  ],
  elbow: [
    { match: /skull ?crusher|lying (tricep|triceps) extension|french press/i, swaps: [["Rope Pushdown", "Triceps"]] },
    { match: /close.?grip bench/i, swaps: [["Rope Pushdown", "Triceps"]] },
    { match: /(barbell|ez.?bar|preacher) curl/i, swaps: [["Hammer Curl", "Biceps"]] },
    { match: /chin.?ups?/i, swaps: [["Neutral-Grip Lat Pulldown", "Back"]] },
  ],
  wrist: [
    { match: /front squat/i, swaps: [["Goblet Squat", "Quads"], ["Leg Press", "Quads"]] },
    { match: /(barbell|ez.?bar) curl/i, swaps: [["Hammer Curl", "Biceps"]] },
    { match: /push.?ups?/i, swaps: [["Machine Chest Press", "Chest"]] },
    { match: /clean/i, swaps: [["Trap Bar Deadlift", "Back"]] },
  ],
  lower_back: [
    { match: /romanian deadlift|\brdl\b|stiff.?leg/i, swaps: [["Lying Leg Curl", "Hamstrings"], ["Hip Thrust", "Glutes"]] },
    { match: /deadlift|good morning|rack pull/i, unless: /trap/i, swaps: [["Hip Thrust", "Glutes"], ["Lying Leg Curl", "Hamstrings"]] },
    { match: /(barbell |bent.?over |pendlay |t.?bar )row/i, swaps: [["Chest-Supported Row", "Back"], ["Seated Cable Row", "Back"]] },
    { match: /squat/i, unless: /goblet|split|hack|box|bulgarian/i, swaps: [["Leg Press", "Quads"], ["Hack Squat", "Quads"]] },
    { match: /overhead press|military press|push press/i, swaps: [["Seated Dumbbell Shoulder Press", "Shoulders"]] },
    { match: /kettlebell swing/i, swaps: [["Hip Thrust", "Glutes"]] },
  ],
  neck: [
    { match: /shrug/i, swaps: [["Face Pull", "Shoulders"]] },
    { match: /upright row|behind.?the.?neck/i, swaps: [["Cable Lateral Raise", "Shoulders"]] },
    { match: /back squat/i, swaps: [["Leg Press", "Quads"]] },
  ],
  hip: [
    { match: /lunge|split squat|step.?ups?/i, swaps: [["Leg Press", "Quads"], ["Leg Extension", "Quads"]] },
    { match: /sumo deadlift|adductor/i, swaps: [["Lying Leg Curl", "Hamstrings"]] },
    { match: /squat/i, unless: /goblet|hack|split|bulgarian/i, swaps: [["Leg Press", "Quads"]] },
  ],
  knee: [
    { match: /lunge|split squat|bulgarian|step.?ups?|pistol/i, swaps: [["Glute Bridge", "Glutes"], ["Lying Leg Curl", "Hamstrings"]] },
    { match: /squat/i, unless: /^box squat$/i, swaps: [["Box Squat", "Quads"], ["Leg Press", "Quads"]], note: "to a pain-free depth" },
    { match: /leg extension/i, swaps: [["Lying Leg Curl", "Hamstrings"]] },
    { match: /jump|plyo|bound|burpee|skipping/i, drop: true },
  ],
  hamstring: [
    { match: /romanian deadlift|\brdl\b|stiff.?leg|good morning|nordic/i, swaps: [["Glute Bridge", "Glutes"], ["Hip Thrust", "Glutes"]] },
    { match: /deadlift/i, swaps: [["Hip Thrust", "Glutes"], ["Leg Press", "Quads"]] },
    { match: /sprint/i, drop: true },
  ],
  ankle: [
    { match: /standing calf raise|calf raise(?!.*seated)/i, swaps: [["Seated Calf Raise", "Calves"]] },
    { match: /lunge|step.?ups?|split squat/i, swaps: [["Leg Press", "Quads"]] },
    { match: /jump|plyo|bound|burpee|skipping|sprint|box jump/i, drop: true },
  ],
};

const RPE_CAP = 7;

function isWorkingExercise(ex) {
  return !/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase());
}

/** Which areas the person's injury notes point at (deduped). */
export function injuredAreas(injuries = []) {
  const out = [];
  (Array.isArray(injuries) ? injuries : []).forEach((i) => {
    const text = String(i?.label ?? i ?? "");
    AREAS.forEach((a) => {
      if (a.match.test(text) && !out.some((o) => o.key === a.key)) out.push({ ...a, from: text });
    });
  });
  return out;
}

/**
 * Swap or drop exercises that load an injured area. Pure.
 * Returns { session, changes: [{ from, to, area, dropped }] }.
 */
export function applyInjuriesToSession(session, injuries = []) {
  const areas = injuredAreas(injuries);
  if (!session || !areas.length) return { session, changes: [] };
  const names = new Set((session.exercises || []).map((ex) => String(ex?.name || "").toLowerCase()));
  const changes = [];
  const exercises = [];

  (session.exercises || []).forEach((ex) => {
    if (!isWorkingExercise(ex)) { exercises.push(ex); return; }
    const name = String(ex?.name || "");
    let hit = null;
    for (const area of areas) {
      const rule = (RULES[area.key] || []).find((r) => r.match.test(name) && !(r.unless && r.unless.test(name)));
      if (rule) { hit = { area, rule }; break; }
    }
    if (!hit) { exercises.push(ex); return; }

    if (hit.rule.drop) {
      changes.push({ from: name, to: null, area: hit.area.label, dropped: true });
      return;
    }
    const pick = hit.rule.swaps.find(([n]) => !names.has(n.toLowerCase()));
    if (!pick) {
      // Nothing kinder left to swap to: keep it, but lighter and capped
      exercises.push({
        ...ex,
        sets: (ex.sets || []).map((s) => ({ ...s, targetRpe: String(RPE_CAP) })),
        coachNote: `Easy on your ${hit.area.label}: stop at RPE ${RPE_CAP}, and stop the exercise if it hurts.`,
      });
      changes.push({ from: name, to: name, area: hit.area.label, capped: true });
      return;
    }
    const [toName, toGroup] = pick;
    names.add(toName.toLowerCase());
    exercises.push({
      ...ex,
      // Keep the id (sets and timers are keyed by it); drop the library link so details aren't the old lift's
      libraryId: undefined,
      name: toName,
      group: toGroup || ex.group,
      swappedFrom: name,
      coachNote: `Swapped from ${name} for your ${hit.area.label}${hit.rule.note ? `, ${hit.rule.note}` : ""}. Pick a weight that feels pain-free.`,
      // The old exercise's weight doesn't carry over to a different lift
      sets: (ex.sets || []).map((s) => ({ ...s, weight: "", completedWeight: undefined, completedReps: undefined, targetRpe: String(RPE_CAP) })),
    });
    changes.push({ from: name, to: toName, area: hit.area.label });
  });

  return { session: { ...session, exercises }, changes };
}

/** "For your sore knee: Back Squat → Leg Press, Walking Lunge → Glute Bridge, Box Jump dropped." */
export function describeInjuryChanges(changes = [], injuries = []) {
  if (!changes.length) return "";
  const what = changes.map((c) => (c.dropped ? `${c.from} dropped` : c.capped ? `${c.from} kept but lighter` : `${c.from} → ${c.to}`));
  const labels = [...new Set((Array.isArray(injuries) ? injuries : []).map((i) => String(i?.label ?? i ?? "")).filter(Boolean))];
  const forWhat = labels.length ? `For your ${labels.join(" and ")}` : "To protect your injury";
  return `${forWhat}: ${what.join(", ")}. If anything still hurts, stop that exercise.`;
}

export default { AREAS, injuredAreas, applyInjuriesToSession, describeInjuryChanges };
