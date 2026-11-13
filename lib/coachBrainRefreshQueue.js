let refreshTimer = null;
let refreshInFlight = false;
let queuedReasons = [];

const DEFAULT_DELAY_MS = 1800;
const DEFAULT_REASON = "unspecified";

function pushReason(reason = DEFAULT_REASON) {
  const next = String(reason || "").trim() || DEFAULT_REASON;
  if (!queuedReasons.includes(next)) queuedReasons.push(next);
}

function drainReasons() {
  if (!queuedReasons.length) return DEFAULT_REASON;
  const merged = queuedReasons.join(",");
  queuedReasons = [];
  return merged;
}

async function runRefresh(reason = DEFAULT_REASON) {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    const mod = await import("./coachBrainStore");
    if (typeof mod?.refreshCoachBrainSnapshot === "function") {
      await mod.refreshCoachBrainSnapshot({ reason });
    }
  } catch {
    // Non-blocking by design.
  } finally {
    refreshInFlight = false;
  }
}

export function queueCoachBrainRefresh(delayMs = DEFAULT_DELAY_MS, reason = DEFAULT_REASON) {
  pushReason(reason);
  if (refreshTimer) {
    clearTimeout(refreshTimer);
  }
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    runRefresh(drainReasons());
  }, Math.max(0, Number(delayMs) || DEFAULT_DELAY_MS));
}

export function refreshCoachBrainNow(reason = "manual") {
  pushReason(reason);
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  return runRefresh(drainReasons());
}

/** Cancel pending debounced refresh (call on sign-out). */
export function clearCoachBrainRefreshQueue() {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  queuedReasons = [];
  refreshInFlight = false;
}
