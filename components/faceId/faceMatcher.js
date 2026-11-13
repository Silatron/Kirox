/**
 * faceMatcher.js
 *
 * Matches a 128-number face code against enrolled members, on the device.
 * Pure JS — no React / native imports.
 *
 * Distances are Euclidean between face-api descriptors:
 *   < 0.40  very likely the same person
 *   < 0.50  same person (our default threshold — stricter than face-api's 0.6)
 *   > 0.60  different people
 */

export const DEFAULT_MATCH_THRESHOLD = 0.5;
export const DEFAULT_MATCH_MARGIN = 0.06;      // best must beat the next person by this much
export const MAX_DESCRIPTORS_PER_MEMBER = 5;

export function faceDistance(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/** Usable descriptors for a member (array of 128-number arrays). */
export function memberDescriptors(member) {
  const list = Array.isArray(member?.faceDescriptors) ? member.faceDescriptors : [];
  return list.filter((d) => Array.isArray(d) && d.length === 128);
}

/**
 * Best match for one face code.
 * Returns { member, distance, secondDistance, confident } or null when nobody is close enough.
 */
export function matchFace(descriptor, members = [], options = {}) {
  const threshold = Number(options.threshold) > 0 ? Number(options.threshold) : DEFAULT_MATCH_THRESHOLD;
  const margin = Number(options.margin) >= 0 ? Number(options.margin) : DEFAULT_MATCH_MARGIN;

  let best = null;
  let second = Infinity;
  for (const member of members) {
    const descs = memberDescriptors(member);
    if (!descs.length || !member?.faceConsentAt) continue;
    const d = Math.min(...descs.map((x) => faceDistance(descriptor, x)));
    if (!best || d < best.distance) {
      if (best) second = Math.min(second, best.distance);
      best = { member, distance: d };
    } else if (d < second) {
      second = d;
    }
  }
  if (!best || best.distance > threshold) return null;
  const clear = second - best.distance >= margin;
  return {
    member: best.member,
    distance: Math.round(best.distance * 1000) / 1000,
    secondDistance: Number.isFinite(second) ? Math.round(second * 1000) / 1000 : null,
    confident: clear,
  };
}

/**
 * Requires the same person to be matched in several recent frames before
 * checking them in — one lucky frame is never enough.
 */
export function createMatchVoter({ needed = 2, windowMs = 5000 } = {}) {
  let votes = [];
  return {
    add(match, t = Date.now()) {
      votes = votes.filter((v) => t - v.t <= windowMs);
      if (!match?.confident) return null;
      votes.push({ id: match.member.id, t });
      const count = votes.filter((v) => v.id === match.member.id).length;
      if (count >= needed) {
        votes = [];
        return match;
      }
      return null;
    },
    reset() { votes = []; },
  };
}

/**
 * Pick the best enrolment code from several captures: the face must be the
 * only (or clearly largest) face and big enough in the frame.
 */
export function pickEnrolmentFace(faces = []) {
  if (!Array.isArray(faces) || !faces.length) return { error: "No face found. Look straight at the camera in good light." };
  const sorted = [...faces].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  const main = sorted[0];
  if (sorted[1] && sorted[1].box.w * sorted[1].box.h > main.box.w * main.box.h * 0.6) {
    return { error: "More than one face in view. Only the member should be in the photo." };
  }
  if (main.box.w < 0.08) return { error: "Face is too small. Move closer to the camera." };
  if (main.score < 0.7) return { error: "Face isn't clear enough. Try again facing the camera." };
  return { face: main };
}

/** Add a new code to a member's set, keeping the most recent few. */
export function addDescriptor(existing = [], descriptor) {
  const list = (Array.isArray(existing) ? existing : []).filter((d) => Array.isArray(d) && d.length === 128);
  return [...list, descriptor].slice(-MAX_DESCRIPTORS_PER_MEMBER);
}

export default {
  faceDistance,
  matchFace,
  createMatchVoter,
  pickEnrolmentFace,
  addDescriptor,
  memberDescriptors,
};
