/**
 * gymCheckInStore.js
 *
 * Supabase side of gym face check-in (tables: gyms, gym_members; functions:
 * create_gym, join_gym — see supabase/migrations/20261113_daily_ai_limit_and_gym_checkin.sql).
 *
 * Members: join a gym with its code, then save/remove their own face codes.
 * Gym owner (signed in on the kiosk): create the gym, read members' face codes.
 * Face codes are 128-number arrays made on the device — no photos are uploaded.
 */

import { supabase } from "./supabase";

function friendlyError(error, fallback) {
  const msg = String(error?.message || "");
  if (/Gym code not found/i.test(msg)) return new Error("That gym code wasn't found. Check it with your gym.");
  if (/Sign in required|JWT|not authenticated/i.test(msg)) return new Error("Sign in to Kirox first.");
  if (/relation .* does not exist|function .* does not exist|schema cache/i.test(msg)) {
    return new Error("Gym check-in isn't set up on the server yet.");
  }
  return new Error(msg || fallback);
}

async function currentUserId() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.id || null;
}

// ── Members ─────────────────────────────────────────────────────────────────

/** Gyms I've joined: [{ gymId, gymName, displayName, hasFace, faceConsentAt }] */
export async function loadMyGymMemberships() {
  const userId = await currentUserId();
  if (!userId) return [];
  const { data, error } = await supabase
    .from("gym_members")
    .select("gym_id, display_name, face_consent_at, face_descriptors, gyms(name)")
    .eq("user_id", userId);
  if (error) throw friendlyError(error, "Couldn't load your gyms.");
  return (data || []).map((row) => ({
    gymId: row.gym_id,
    gymName: row.gyms?.name || "Gym",
    displayName: row.display_name,
    hasFace: Array.isArray(row.face_descriptors) && row.face_descriptors.length > 0,
    faceCodeCount: Array.isArray(row.face_descriptors) ? row.face_descriptors.length : 0,
    faceConsentAt: row.face_consent_at,
  }));
}

export async function joinGym(joinCode, displayName) {
  const { data, error } = await supabase.rpc("join_gym", {
    p_join_code: String(joinCode || "").trim().toUpperCase(),
    p_display_name: String(displayName || "").trim() || null,
  });
  if (error) throw friendlyError(error, "Couldn't join that gym.");
  const row = Array.isArray(data) ? data[0] : data;
  return { gymId: row?.gym_id, gymName: row?.gym_name };
}

/** Save my face codes for a gym. consent must be true. */
export async function saveMyFaceCodes(gymId, descriptors = [], consent = false) {
  if (!consent) throw new Error("Consent is needed to save face check-in.");
  const userId = await currentUserId();
  if (!userId) throw new Error("Sign in to Kirox first.");
  const codes = (Array.isArray(descriptors) ? descriptors : [])
    .filter((d) => Array.isArray(d) && d.length === 128)
    .slice(-5);
  if (!codes.length) throw new Error("Take at least one face photo first.");
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("gym_members")
    .update({ face_descriptors: codes, face_consent_at: now, updated_at: now })
    .eq("gym_id", gymId)
    .eq("user_id", userId);
  if (error) throw friendlyError(error, "Couldn't save face check-in.");
}

/** Turn face check-in off for a gym (deletes my face codes there). */
export async function removeMyFaceCodes(gymId) {
  const userId = await currentUserId();
  if (!userId) return;
  const { error } = await supabase
    .from("gym_members")
    .update({ face_descriptors: null, face_consent_at: null, updated_at: new Date().toISOString() })
    .eq("gym_id", gymId)
    .eq("user_id", userId);
  if (error) throw friendlyError(error, "Couldn't remove face check-in.");
}

export async function leaveGym(gymId) {
  const userId = await currentUserId();
  if (!userId) return;
  const { error } = await supabase.from("gym_members").delete().eq("gym_id", gymId).eq("user_id", userId);
  if (error) throw friendlyError(error, "Couldn't leave that gym.");
}

// ── Gym owner (kiosk) ───────────────────────────────────────────────────────

/** The gym owned by the signed-in account, or null. */
export async function loadMyOwnedGym() {
  const userId = await currentUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from("gyms")
    .select("id, name, join_code")
    .eq("owner_id", userId)
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw friendlyError(error, "Couldn't load your gym.");
  const g = data?.[0];
  return g ? { id: g.id, name: g.name, joinCode: g.join_code } : null;
}

export async function createGym(name) {
  const { data, error } = await supabase.rpc("create_gym", { p_name: String(name || "").trim() });
  if (error) throw friendlyError(error, "Couldn't create the gym.");
  const g = Array.isArray(data) ? data[0] : data;
  return { id: g.id, name: g.name, joinCode: g.join_code };
}

/** Members of my gym who have opted in to face check-in. */
export async function loadGymFaceMembers(gymId) {
  const { data, error } = await supabase
    .from("gym_members")
    .select("user_id, display_name, face_descriptors, face_consent_at")
    .eq("gym_id", gymId)
    .not("face_descriptors", "is", null)
    .not("face_consent_at", "is", null);
  if (error) throw friendlyError(error, "Couldn't load gym members.");
  return (data || []).map((row) => ({
    supabaseUserId: row.user_id,
    name: row.display_name || "Member",
    faceDescriptors: Array.isArray(row.face_descriptors) ? row.face_descriptors : [],
    faceConsentAt: row.face_consent_at,
  }));
}

export default {
  loadMyGymMemberships,
  joinGym,
  saveMyFaceCodes,
  removeMyFaceCodes,
  leaveGym,
  loadMyOwnedGym,
  createGym,
  loadGymFaceMembers,
};
