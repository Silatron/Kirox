import AsyncStorage from "@react-native-async-storage/async-storage";
import { clearCloudCaches } from "./cloudState";
import { clearCoachBrainRefreshQueue } from "./coachBrainRefreshQueue";
import {
  clearStorageUserIdCache,
  onAuthUserChanged,
} from "./storageScope";
import { supabase } from "./supabase";

/**
 * Full sign-out: ends Supabase session and drops in-memory identity caches
 * so the next account never reuses the previous user's scoped storage keys.
 */
export async function signOutKirox() {
  try {
    await supabase.auth.signOut();
  } finally {
    clearStorageUserIdCache();
    onAuthUserChanged("");
    clearCloudCaches();
    clearCoachBrainRefreshQueue();
  }
}

/**
 * Wipe all local AsyncStorage (all users on device) then sign out.
 * Prefer scoped clears for single-user reset when possible.
 */
export async function factoryResetKirox() {
  try {
    await AsyncStorage.clear();
  } catch (e) {
    console.log("factoryResetKirox AsyncStorage.clear failed", e?.message || e);
  }
  await signOutKirox();
}

/**
 * Keep storage scope + cloud caches aligned with the live auth session.
 */
export function handleAuthStateChange(event, session) {
  const userId = session?.user?.id || "";
  if (event === "SIGNED_OUT" || !session) {
    clearStorageUserIdCache();
    onAuthUserChanged("");
    clearCloudCaches();
    clearCoachBrainRefreshQueue();
    return;
  }
  if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED" || event === "INITIAL_SESSION") {
    onAuthUserChanged(userId);
  } else if (userId) {
    onAuthUserChanged(userId);
  }
}
