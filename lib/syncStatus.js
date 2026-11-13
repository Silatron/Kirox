import { useEffect, useState } from "react";

const DEFAULT_STATUS = {
  state: "local",
  label: "Local only",
  message: "Changes are being kept on this device.",
  updatedAt: null,
};

let currentStatus = { ...DEFAULT_STATUS };
let activeSyncOps = 0;
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => {
    try {
      listener(currentStatus);
    } catch {}
  });
}

function setStatus(partial = {}) {
  currentStatus = {
    ...currentStatus,
    ...partial,
    updatedAt: new Date().toISOString(),
  };
  emit();
  return currentStatus;
}

function finishOneSync() {
  activeSyncOps = Math.max(0, activeSyncOps - 1);
}

function describeProblem(error) {
  const raw = String(error?.message || error || "").trim();
  const lower = raw.toLowerCase();

  if (lower.includes("no signed-in user")) {
    return {
      state: "local",
      label: "Local only",
      message: "Saved on this device. Sign in to back everything up to the cloud.",
    };
  }

  if (
    lower.includes("network") ||
    lower.includes("fetch") ||
    lower.includes("offline") ||
    lower.includes("timeout") ||
    lower.includes("timed out")
  ) {
    return {
      state: "offline",
      label: "Offline",
      message: "Saved locally for now. Cloud sync will retry when your connection comes back.",
    };
  }

  return {
    state: "error",
    label: "Sync issue",
    message: "Saved locally, but cloud sync hit a problem. Your data is still on this device.",
  };
}

export function startSync(message = "Syncing with cloud…") {
  activeSyncOps += 1;
  return setStatus({
    state: "syncing",
    label: "Syncing",
    message,
  });
}

export function markSynced(message = "Changes saved to cloud.") {
  finishOneSync();
  return setStatus({
    state: "synced",
    label: "Synced",
    message,
  });
}

export function markLocalOnly(message = "Changes are saved on this device.") {
  finishOneSync();
  return setStatus({
    state: "local",
    label: "Local only",
    message,
  });
}

export function markSyncProblem(error) {
  finishOneSync();
  return setStatus(describeProblem(error));
}

export function getSyncStatusSnapshot() {
  return currentStatus;
}

export function subscribeSyncStatus(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);

  try {
    listener(currentStatus);
  } catch {}

  return () => {
    listeners.delete(listener);
  };
}

export function useSyncStatus() {
  const [status, setStatus] = useState(currentStatus);

  useEffect(() => subscribeSyncStatus(setStatus), []);

  return status;
}
