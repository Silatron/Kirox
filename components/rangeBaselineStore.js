// Each lifter's usual range of motion per exercise, learned from their own working sets
// (see usualRangeFor in lib/liveSetCoach.js). Kept on this device only.
import { readScopedRaw, writeScopedRaw } from "../lib/storeUtils";
import { addRangeEntry } from "../lib/liveSetCoach";

const RANGE_BASELINE_KEY = "kirox_range_baseline_v1";

let cache = null;

function keyFor(exerciseName = "", joint = "") {
  return `${String(exerciseName || "").trim().toLowerCase()}|${String(joint || "")}`;
}

export async function loadRangeBaselines() {
  if (cache) return cache;
  try {
    const raw = await readScopedRaw(RANGE_BASELINE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    cache = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    cache = {};
  }
  return cache;
}

/** Past sets for one exercise and tracked joint, oldest first. Empty until loadRangeBaselines resolves. */
export function getRangeHistory(exerciseName, joint) {
  return cache?.[keyFor(exerciseName, joint)] || [];
}

export async function recordRangeSet(exerciseName, joint, entry) {
  if (!entry || !exerciseName || !joint) return;
  const all = await loadRangeBaselines();
  const key = keyFor(exerciseName, joint);
  all[key] = addRangeEntry(all[key], entry);
  try {
    await writeScopedRaw(RANGE_BASELINE_KEY, JSON.stringify(all));
  } catch {
    // Kept in memory for this session; learned again next time
  }
}
