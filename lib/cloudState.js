import { supabase } from "./supabase";

let _userCache = null;
let _userCacheTs = 0;
const USER_TTL = 10 * 60 * 1000;

const _stateCache = new Map();
const STATE_TTL = 5 * 60 * 1000;

/** Drop in-memory cloud user + state caches (call on sign-out / account switch). */
export function clearCloudCaches() {
  _userCache = null;
  _userCacheTs = 0;
  _stateCache.clear();
}

async function getCurrentUserOrThrow() {
  if (_userCache && Date.now() - _userCacheTs < USER_TTL) return _userCache;
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data?.user) throw new Error("No signed-in user.");
  if (_userCache?.id !== data.user.id) _stateCache.clear();
  _userCache = data.user;
  _userCacheTs = Date.now();
  return _userCache;
}

export async function loadCloudState(stateKey) {
  const cached = _stateCache.get(stateKey);
  if (cached && Date.now() - cached.ts < STATE_TTL) return cached.value;

  const user = await getCurrentUserOrThrow();

  const { data, error } = await supabase
    .from("user_state")
    .select("state_json")
    .eq("user_id", user.id)
    .eq("state_key", stateKey)
    .maybeSingle();

  if (error) throw error;

  const value = data?.state_json ?? null;
  _stateCache.set(stateKey, { value, ts: Date.now() });
  return value;
}

export async function saveCloudState(stateKey, value) {
  const user = await getCurrentUserOrThrow();

  const payload = {
    user_id: user.id,
    state_key: stateKey,
    state_json: value ?? {},
  };

  const { error } = await supabase
    .from("user_state")
    .upsert(payload, { onConflict: "user_id,state_key" });

  if (error) throw error;

  _stateCache.set(stateKey, { value: payload.state_json, ts: Date.now() });
  return payload.state_json;
}

export async function deleteCloudState(stateKey) {
  const user = await getCurrentUserOrThrow();

  const { error } = await supabase
    .from("user_state")
    .delete()
    .eq("user_id", user.id)
    .eq("state_key", stateKey);

  if (error) throw error;

  _stateCache.delete(stateKey);
  return true;
}
