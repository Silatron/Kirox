import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";

export const STORAGE_SCOPE_VERSION = "v2";
export const USER_SCOPE_PREFIX = "__kirox_user_scope__";
export const LEGACY_MIGRATION_PREFIX = "__kirox_legacy_migration__";

let cachedStorageUserId = "";
let lastKnownUserId = "";

function cleanText(v) {
  return String(v ?? "").trim();
}

export function clearStorageUserIdCache() {
  cachedStorageUserId = "";
  lastKnownUserId = "";
}

/**
 * Call when auth session user id is known (or empty on sign-out).
 * Clears the storage user cache when the identity changes so scoped
 * keys never write under a previous account.
 */
export function onAuthUserChanged(userId) {
  const next = cleanText(userId);
  if (next !== lastKnownUserId) {
    cachedStorageUserId = next;
    lastKnownUserId = next;
  } else if (next) {
    cachedStorageUserId = next;
  }
}

export async function getStorageUserId() {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const sessionUserId = cleanText(session?.user?.id);
    if (sessionUserId) {
      cachedStorageUserId = sessionUserId;
      lastKnownUserId = sessionUserId;
      return sessionUserId;
    }
  } catch (e) {
    console.log("getStorageUserId session error", e?.message || e);
  }

  try {
    const { data, error } = await supabase.auth.getUser();
    if (!error) {
      const userId = cleanText(data?.user?.id);
      if (userId) {
        cachedStorageUserId = userId;
        lastKnownUserId = userId;
        return userId;
      }
    }
  } catch (e) {
    console.log("getStorageUserId user error", e?.message || e);
  }

  return cachedStorageUserId || "anon";
}

export async function buildScopedStorageKey(baseKey) {
  const userId = await getStorageUserId();
  return `${USER_SCOPE_PREFIX}:${STORAGE_SCOPE_VERSION}:${userId}:${baseKey}`;
}

export function buildLegacyMigrationMarkerKey(baseKey) {
  return `${LEGACY_MIGRATION_PREFIX}:${STORAGE_SCOPE_VERSION}:${baseKey}`;
}

export async function getScopedStorageKey(baseKey) {
  return buildScopedStorageKey(baseKey);
}

export async function clearAllScopedStorageForCurrentUser() {
  try {
    const userId = await getStorageUserId();
    const allKeys = await AsyncStorage.getAllKeys();
    const prefix = `${USER_SCOPE_PREFIX}:${STORAGE_SCOPE_VERSION}:${userId}:`;
    const keysToRemove = allKeys.filter((key) => key.startsWith(prefix));

    if (keysToRemove.length) {
      await AsyncStorage.multiRemove(keysToRemove);
    }

    return true;
  } catch (e) {
    console.log("clearAllScopedStorageForCurrentUser failed", e?.message || e);
    return false;
  }
}
