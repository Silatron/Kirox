// SDK 54: the old file API lives under /legacy (the main import throws on these calls)
import * as FileSystem from "expo-file-system/legacy";
import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

const KEY = "kirox_gym_members_v1";
const DIR = FileSystem.documentDirectory + "gym_members/";

function makeId() {
  return `member_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanDescriptors(list) {
  return (Array.isArray(list) ? list : [])
    .filter((d) => Array.isArray(d) && d.length === 128 && d.every((x) => Number.isFinite(x)))
    .slice(-5);
}

function normalise(raw = {}) {
  return {
    id: raw.id || makeId(),
    name: String(raw.name || "Member").trim(),
    faceUri: raw.faceUri || null,
    faceBase64: raw.faceBase64 || null,
    // On-device face codes (no photo needed once these exist) + when the member agreed
    faceDescriptors: cleanDescriptors(raw.faceDescriptors),
    faceConsentAt: raw.faceConsentAt || null,
    notes: String(raw.notes || "").trim(),
    supabaseUserId: raw.supabaseUserId || null,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
}

async function saveFacePhoto(memberId, sourceUri) {
  await ensureDir();
  const dest = `${DIR}${memberId}_face.jpg`;
  await FileSystem.copyAsync({ from: sourceUri, to: dest });
  return dest;
}

export async function loadGymMembers() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    if (!raw) return [];
    return JSON.parse(raw).map(normalise);
  } catch {
    return [];
  }
}

async function saveAll(members) {
  await writeScopedRaw(KEY, JSON.stringify(members.map(normalise)));
  return members;
}

export async function createGymMember({ name, faceUri, notes = "", supabaseUserId = null, faceDescriptors = null, faceConsentAt = null } = {}) {
  const id = makeId();
  let persistedUri = null;
  let base64 = null;
  const codes = cleanDescriptors(faceDescriptors);
  if (codes.length) {
    // Face codes only — the photo isn't kept
    const member = normalise({ id, name, notes, supabaseUserId, faceDescriptors: codes, faceConsentAt: faceConsentAt || new Date().toISOString() });
    const existing = await loadGymMembers();
    await saveAll([member, ...existing]);
    return member;
  }
  if (faceUri) {
    persistedUri = await saveFacePhoto(id, faceUri);
    base64 = await FileSystem.readAsStringAsync(persistedUri, { encoding: FileSystem.EncodingType.Base64 }).catch(() => null);
  }
  const member = normalise({ id, name, faceUri: persistedUri, faceBase64: base64, notes, supabaseUserId });
  const existing = await loadGymMembers();
  await saveAll([member, ...existing]);
  return member;
}

export async function updateGymMember(id, patch = {}) {
  const members = await loadGymMembers();
  let updated = null;
  const next = await Promise.all(members.map(async m => {
    if (m.id !== id) return m;
    let faceUri = m.faceUri;
    let base64 = m.faceBase64;
    if (patch.faceUri && patch.faceUri !== m.faceUri) {
      faceUri = await saveFacePhoto(id, patch.faceUri);
      base64 = await FileSystem.readAsStringAsync(faceUri, { encoding: FileSystem.EncodingType.Base64 }).catch(() => null);
    }
    updated = normalise({ ...m, ...patch, id, faceUri, faceBase64: base64, updatedAt: new Date().toISOString() });
    return updated;
  }));
  await saveAll(next);
  return updated;
}

/**
 * Store a member's face codes and drop any recognition photo.
 * descriptors: array of 128-number arrays (most recent kept, max 5).
 */
export async function setMemberFace(id, { descriptors = [], consentAt = null } = {}) {
  const members = await loadGymMembers();
  let updated = null;
  const next = await Promise.all(members.map(async (m) => {
    if (m.id !== id) return m;
    if (m.faceUri) await FileSystem.deleteAsync(m.faceUri, { idempotent: true }).catch(() => {});
    updated = normalise({
      ...m,
      faceUri: null,
      faceBase64: null,
      faceDescriptors: cleanDescriptors(descriptors),
      faceConsentAt: consentAt || m.faceConsentAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return updated;
  }));
  await saveAll(next);
  return updated;
}

/** Remove a member's face data entirely (they opted out). */
export async function clearMemberFace(id) {
  const members = await loadGymMembers();
  const next = await Promise.all(members.map(async (m) => {
    if (m.id !== id) return m;
    if (m.faceUri) await FileSystem.deleteAsync(m.faceUri, { idempotent: true }).catch(() => {});
    return normalise({ ...m, faceUri: null, faceBase64: null, faceDescriptors: [], faceConsentAt: null, updatedAt: new Date().toISOString() });
  }));
  await saveAll(next);
}

/** Read a stored recognition photo as base64 (used once to convert old members to face codes). */
export async function readMemberPhotoBase64(member) {
  if (member?.faceBase64) return member.faceBase64;
  if (!member?.faceUri) return null;
  return FileSystem.readAsStringAsync(member.faceUri, { encoding: FileSystem.EncodingType.Base64 }).catch(() => null);
}

/**
 * Merge members who set up face check-in from their own phone (Supabase) into
 * the kiosk's local list. Cloud members are kept as `cloud_<userId>`; anyone who
 * opted out or left the gym is removed. Locally-registered members are untouched.
 */
export async function syncCloudMembers(cloudMembers = []) {
  const existing = await loadGymMembers();
  const local = existing.filter((m) => !String(m.id).startsWith("cloud_"));
  const prevCloud = new Map(existing.filter((m) => String(m.id).startsWith("cloud_")).map((m) => [m.id, m]));
  const cloud = (Array.isArray(cloudMembers) ? cloudMembers : [])
    .filter((c) => c?.supabaseUserId && c.faceConsentAt && cleanDescriptors(c.faceDescriptors).length)
    .map((c) => {
      const id = `cloud_${c.supabaseUserId}`;
      const prev = prevCloud.get(id);
      return normalise({
        ...(prev || {}),
        id,
        name: c.name,
        supabaseUserId: c.supabaseUserId,
        faceDescriptors: c.faceDescriptors,
        faceConsentAt: c.faceConsentAt,
        notes: "Set up from the member's phone",
        createdAt: prev?.createdAt,
        updatedAt: new Date().toISOString(),
      });
    });
  const next = [...local, ...cloud];
  await saveAll(next);
  return next.map(normalise);
}

export async function deleteGymMember(id) {
  const members = await loadGymMembers();
  const member = members.find(m => m.id === id);
  if (member?.faceUri) await FileSystem.deleteAsync(member.faceUri, { idempotent: true });
  await saveAll(members.filter(m => m.id !== id));
}

export function getTimeGreeting() {
  const h = new Date().getHours();
  if (h < 12) return "Morning";
  if (h < 17) return "Afternoon";
  return "Evening";
}
