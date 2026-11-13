// lib/storeUtils.js
// Shared scoped-storage + cloud-sync helpers used by every data store.
// Safer conflict resolution, legacy migration, and fewer accidental overwrites.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getScopedStorageKey } from "./storageScope";
import { deleteCloudState, loadCloudState, saveCloudState } from "./cloudState";
import {
    markLocalOnly,
    markSynced,
    markSyncProblem,
    startSync,
} from "./syncStatus";
import { isPlainObject } from "./utils";

function getUpdatedAt(value) {
  if (Array.isArray(value) || !isPlainObject(value)) return "";
  return String(value?.updatedAt || "").trim();
}

function isMeaningfullyEmpty(value) {
  if (value == null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) return Object.keys(value).length === 0;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

function valuesEqual(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function isLocalOnlyIssue(error) {
  return /no signed-in user/i.test(String(error?.message || error || ""));
}

function pickNewer(cloud, local) {
  const cloudTime = getUpdatedAt(cloud);
  const localTime = getUpdatedAt(local);

  if (cloudTime && localTime) {
    return cloudTime >= localTime ? cloud : local;
  }

  if (cloudTime && !localTime) return cloud;
  if (!cloudTime && localTime) return local;

  // Legacy values without timestamps.
  // Prefer whichever side actually contains data. If both contain data but we
  // still cannot compare freshness, prefer local so we do not clobber a device's
  // more recent offline edits with stale cloud state.
  const cloudEmpty = isMeaningfullyEmpty(cloud);
  const localEmpty = isMeaningfullyEmpty(local);

  if (cloudEmpty && !localEmpty) return local;
  if (!cloudEmpty && localEmpty) return cloud;
  if (valuesEqual(cloud, local)) return local;
  return local ?? cloud;
}

export async function readScopedRaw(stateKey) {
  const scopedKey = await getScopedStorageKey(stateKey);
  return AsyncStorage.getItem(scopedKey);
}

export async function writeScopedRaw(stateKey, raw) {
  const scopedKey = await getScopedStorageKey(stateKey);
  if (raw == null) {
    await AsyncStorage.removeItem(scopedKey);
    return;
  }
  await AsyncStorage.setItem(scopedKey, raw);
}

export async function migrateLegacyRaw(stateKey) {
  const scopedRaw = await readScopedRaw(stateKey);
  if (scopedRaw != null) return scopedRaw;

  const legacyRaw = await AsyncStorage.getItem(stateKey);
  if (legacyRaw != null) {
    await writeScopedRaw(stateKey, legacyRaw);
    await AsyncStorage.removeItem(stateKey);
  }
  return legacyRaw;
}

export async function loadScopedState(stateKey, fallback = null) {
  let localRaw = null;

  try {
    localRaw = await migrateLegacyRaw(stateKey);
  } catch (e) {
    markSyncProblem(e);
    console.log("storeUtils local load failed", stateKey, e?.message || e);
  }

  let localParsed = fallback;
  try {
    localParsed = localRaw != null ? JSON.parse(localRaw) : fallback;
  } catch (e) {
    markSyncProblem(e);
    console.log("storeUtils local parse failed", stateKey, e?.message || e);
  }

  try {
    startSync("Checking cloud save…");
    const cloudValue = await loadCloudState(stateKey);

    if (cloudValue != null) {
      const winner = pickNewer(cloudValue, localParsed);
      await writeScopedRaw(stateKey, JSON.stringify(winner));
      markSynced("Cloud backup is up to date.");

      if (!valuesEqual(winner, cloudValue) && winner != null) {
        startSync("Syncing latest changes…");
        saveCloudState(stateKey, winner)
          .then(() => markSynced("Latest changes synced to cloud."))
          .catch((error) => {
            if (isLocalOnlyIssue(error)) markLocalOnly("Saved on this device only.");
            else markSyncProblem(error);
          });
      }

      return winner;
    }

    if (localRaw != null && localParsed != null) {
      startSync("Backing up local changes…");
      saveCloudState(stateKey, localParsed)
        .then(() => markSynced("Local changes backed up to cloud."))
        .catch((error) => {
          if (isLocalOnlyIssue(error)) markLocalOnly("Saved on this device only.");
          else markSyncProblem(error);
        });
    } else {
      markLocalOnly("Working locally on this device.");
    }
  } catch (e) {
    if (isLocalOnlyIssue(e)) {
      markLocalOnly("Saved on this device only.");
    } else {
      markSyncProblem(e);
    }
    console.log("storeUtils cloud sync failed", stateKey, e?.message || e);
  }

  return localParsed;
}

export async function saveScopedState(stateKey, value) {
  try {
    await writeScopedRaw(stateKey, JSON.stringify(value));
  } catch (e) {
    markSyncProblem(e);
    console.log("storeUtils local save failed", stateKey, e?.message || e);
  }

  try {
    startSync("Saving changes to cloud…");
    await saveCloudState(stateKey, value);
    markSynced("Changes saved to cloud.");
  } catch (e) {
    if (isLocalOnlyIssue(e)) {
      markLocalOnly("Changes saved on this device.");
    } else {
      markSyncProblem(e);
    }
    console.log("storeUtils cloud save failed", stateKey, e?.message || e);
  }

  return value;
}

export async function deleteScopedState(stateKey) {
  try {
    await writeScopedRaw(stateKey, null);
  } catch (e) {
    markSyncProblem(e);
    console.log("storeUtils local delete failed", stateKey, e?.message || e);
  }

  try {
    startSync("Removing cloud backup…");
    await deleteCloudState(stateKey);
    markSynced("Cloud backup updated.");
  } catch (e) {
    if (isLocalOnlyIssue(e)) {
      markLocalOnly("Removed locally on this device.");
    } else {
      markSyncProblem(e);
    }
    console.log("storeUtils cloud delete failed", stateKey, e?.message || e);
  }
}