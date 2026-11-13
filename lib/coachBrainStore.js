import { loadNutritionLog, loadNutritionPlan, todayKey } from "../components/nutritionStore";
import { loadActiveWorkout, loadUserProfile, loadWorkoutLog, loadWorkoutPlan } from "../components/workoutStore";
import { loadRecentCoachConversation } from "./coachConversationStore";
import { getPrimaryGoal } from "./goalEngine";
import { buildReadinessScore } from "./readinessEngine";
import { loadSleepLog, sleepStats } from "./sleepStore";
import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";
import { loadWeightLog } from "./weightStore";

const KEY = "kirox_coach_brain_v1";
const SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_REFRESH_HISTORY = 24;

function cleanText(value = "") {
  return String(value ?? "").trim();
}

function n(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normaliseRefreshHistory(raw = []) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => ({
      at: cleanText(item?.at),
      reason: cleanText(item?.reason),
    }))
    .filter((item) => item.at || item.reason)
    .slice(0, MAX_REFRESH_HISTORY);
}

function reasonTokens(reason = "") {
  return String(reason || "")
    .split(",")
    .map((x) => cleanText(x))
    .filter(Boolean);
}

function formatReasonToken(reason = "") {
  return cleanText(reason || "unspecified").replace(/_/g, " ");
}

export function buildCoachBrainDiagnosticsReport(snapshot = null, { maxEvents = 24 } = {}) {
  const normal = normaliseSnapshot(snapshot || {});
  const phase = cleanText(normal?.athlete?.trainingPhase).toUpperCase() || "UNKNOWN";
  const readiness = n(normal?.status?.readinessScore, 0);
  const readinessLabel = cleanText(normal?.status?.readinessLabel) || "unknown";
  const refreshedAt = cleanText(normal?.refreshMeta?.refreshedAt || normal?.updatedAt);
  const refreshedMs = new Date(refreshedAt || "").getTime();
  const snapshotAgeMinutes = Number.isFinite(refreshedMs)
    ? Math.max(0, Math.floor((Date.now() - refreshedMs) / 60000))
    : null;

  const refreshHistory = Array.isArray(normal?.refreshHistory) ? normal.refreshHistory : [];
  const eventsLast24h = refreshHistory.filter((entry) => {
    const ms = new Date(entry?.at || "").getTime();
    return Number.isFinite(ms) && (Date.now() - ms) <= 24 * 60 * 60 * 1000;
  }).length;

  const countMap = refreshHistory.reduce((acc, entry) => {
    const tokens = reasonTokens(entry?.reason);
    if (tokens.length === 0) {
      acc.unspecified = (acc.unspecified || 0) + 1;
      return acc;
    }
    tokens.forEach((token) => {
      acc[token] = (acc[token] || 0) + 1;
    });
    return acc;
  }, {});
  const refreshCounts = Object.entries(countMap)
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0));
  const topTrigger = refreshCounts[0]?.reason || "unspecified";

  const text = [
    "Kirox Coach Brain Diagnostics",
    `Generated: ${new Date().toISOString()}`,
    `Phase: ${phase}`,
    `Readiness: ${readiness}/100 (${readinessLabel})`,
    `Snapshot age minutes: ${snapshotAgeMinutes == null ? "unknown" : snapshotAgeMinutes}`,
    `Events last 24h: ${eventsLast24h}`,
    `Top trigger: ${formatReasonToken(topTrigger)}`,
    "",
    "Refresh counts:",
    ...(refreshCounts.length > 0
      ? refreshCounts.map((item) => `- ${formatReasonToken(item.reason)}: ${item.count}`)
      : ["- none"]),
    "",
    "Event log:",
    ...(refreshHistory.length > 0
      ? refreshHistory.slice(0, maxEvents).map((entry) => {
          const at = cleanText(entry?.at) || "unknown";
          const labels = reasonTokens(entry?.reason).map((token) => formatReasonToken(token));
          const reason = labels.length > 0 ? labels.join(" + ") : "unspecified";
          return `- ${at} | ${reason}`;
        })
      : ["- none"]),
  ].join("\n");

  return {
    text,
    stats: {
      snapshotAgeMinutes,
      eventsLast24h,
      topTrigger,
      refreshCounts,
    },
  };
}

function uniqueDateKeysFromWorkoutLog(log = []) {
  const keys = new Set();
  (Array.isArray(log) ? log : []).forEach((entry) => {
    const raw = entry?.dateKey || entry?.finishedAt || entry?.startedAt;
    if (!raw) return;
    const d = new Date(raw);
    if (!Number.isFinite(d.getTime())) return;
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    keys.add(`${y}-${m}-${day}`);
  });
  return [...keys];
}

function computeStreakDays(log = []) {
  const keys = new Set(uniqueDateKeysFromWorkoutLog(log));
  let streak = 0;
  const today = new Date();
  for (let i = 0; i < 60; i += 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const key = `${y}-${m}-${day}`;
    if (keys.has(key)) {
      streak += 1;
      continue;
    }
    if (i === 0) continue;
    break;
  }
  return streak;
}

function computeLastWorkoutDays(log = []) {
  const latest = [...(Array.isArray(log) ? log : [])]
    .map((entry) => {
      const raw = entry?.finishedAt || entry?.startedAt || entry?.dateKey;
      const stamp = new Date(raw || "").getTime();
      return Number.isFinite(stamp) ? stamp : 0;
    })
    .sort((a, b) => b - a)[0];
  if (!latest) return null;
  return Math.max(0, Math.floor((Date.now() - latest) / 86400000));
}

function computeWeightTrend(weightLog = []) {
  const recent = (Array.isArray(weightLog) ? weightLog : []).slice(0, 8);
  if (recent.length < 2) return null;
  const latest = n(recent[0]?.kg, NaN);
  const oldest = n(recent[recent.length - 1]?.kg, NaN);
  if (!Number.isFinite(latest) || !Number.isFinite(oldest)) return null;
  return Math.round((latest - oldest) * 10) / 10;
}

function normaliseSnapshot(raw = {}) {
  return {
    version: 1,
    updatedAt: cleanText(raw.updatedAt),
    refreshMeta: {
      refreshedAt: cleanText(raw?.refreshMeta?.refreshedAt || raw.updatedAt),
      reason: cleanText(raw?.refreshMeta?.reason),
    },
    refreshHistory: normaliseRefreshHistory(raw?.refreshHistory),
    athlete: {
      name: cleanText(raw?.athlete?.name),
      goal: cleanText(raw?.athlete?.goal),
      equipment: cleanText(raw?.athlete?.equipment),
      injuries: cleanText(raw?.athlete?.injuries),
      experience: cleanText(raw?.athlete?.experience),
      preferredCoachingStyle: cleanText(raw?.athlete?.preferredCoachingStyle),
      trainingPhase: cleanText(raw?.athlete?.trainingPhase),
      constraints: Array.isArray(raw?.athlete?.constraints)
        ? raw.athlete.constraints.map((x) => cleanText(x)).filter(Boolean).slice(0, 10)
        : [],
    },
    status: {
      readinessScore: n(raw?.status?.readinessScore, 0),
      readinessLabel: cleanText(raw?.status?.readinessLabel),
      sleepAvgHours: n(raw?.status?.sleepAvgHours, 0),
      sleepEntries: n(raw?.status?.sleepEntries, 0),
      lastWorkoutDays: raw?.status?.lastWorkoutDays == null ? null : n(raw?.status?.lastWorkoutDays, null),
      workoutStreakDays: n(raw?.status?.workoutStreakDays, 0),
      activeSessionName: cleanText(raw?.status?.activeSessionName),
    },
    trends: {
      weightTrend7: raw?.trends?.weightTrend7 == null ? null : n(raw?.trends?.weightTrend7, null),
      nutritionEntriesToday: n(raw?.trends?.nutritionEntriesToday, 0),
    },
    focus: {
      action: cleanText(raw?.focus?.action),
      title: cleanText(raw?.focus?.title),
      body: cleanText(raw?.focus?.body),
      priority: cleanText(raw?.focus?.priority),
      reason: cleanText(raw?.focus?.reason),
      completed: !!raw?.focus?.completed,
      completedAt: cleanText(raw?.focus?.completedAt),
      source: cleanText(raw?.focus?.source),
    },
    conversationMemory: {
      recentUserTopics: Array.isArray(raw?.conversationMemory?.recentUserTopics)
        ? raw.conversationMemory.recentUserTopics.map((x) => cleanText(x)).filter(Boolean).slice(0, 6)
        : [],
      recentCoachGuidance: Array.isArray(raw?.conversationMemory?.recentCoachGuidance)
        ? raw.conversationMemory.recentCoachGuidance.map((x) => cleanText(x)).filter(Boolean).slice(0, 4)
        : [],
    },
  };
}

export async function loadCoachBrainSnapshot() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    if (!raw) return null;
    return normaliseSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function saveCoachBrainSnapshot(snapshot = {}) {
  const next = normaliseSnapshot({
    ...snapshot,
    updatedAt: new Date().toISOString(),
  });
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

function summarizeConversation(turns = []) {
  const list = Array.isArray(turns) ? turns : [];
  const userTopics = list
    .filter((turn) => cleanText(turn.role).toLowerCase() === "user")
    .map((turn) => cleanText(turn.text))
    .filter(Boolean)
    .slice(0, 6)
    .map((text) => text.length > 84 ? `${text.slice(0, 84)}...` : text);

  const coachGuidance = list
    .filter((turn) => cleanText(turn.role).toLowerCase() !== "user")
    .map((turn) => cleanText(turn.text))
    .filter(Boolean)
    .slice(0, 4)
    .map((text) => text.length > 110 ? `${text.slice(0, 110)}...` : text);

  return {
    recentUserTopics: userTopics,
    recentCoachGuidance: coachGuidance,
  };
}

export async function buildCoachBrainSnapshot() {
  const dateKey = todayKey();
  const [
    profile,
    goal,
    readiness,
    sleepLog,
    workoutLog,
    activeWorkout,
    nutritionLog,
    weightLog,
    conversationTurns,
    workoutPlan,
    nutritionPlan,
  ] = await Promise.all([
    loadUserProfile().catch(() => null),
    getPrimaryGoal().catch(() => null),
    buildReadinessScore().catch(() => null),
    loadSleepLog().catch(() => []),
    loadWorkoutLog().catch(() => []),
    loadActiveWorkout().catch(() => null),
    loadNutritionLog(dateKey).catch(() => []),
    loadWeightLog().catch(() => []),
    loadRecentCoachConversation(16).catch(() => []),
    loadWorkoutPlan().catch(() => null),
    loadNutritionPlan().catch(() => null),
  ]);

  const sleep = sleepStats(sleepLog || []);
  const readinessScore = n(readiness?.score, 0);
  const trainingPhase = readinessScore >= 80
    ? "build"
    : readinessScore >= 60
      ? "progress"
      : readinessScore >= 40
        ? "maintain"
        : "deload";

  const constraints = [
    cleanText(profile?.injuries),
    cleanText(profile?.equipment ? `equipment:${profile.equipment}` : ""),
    cleanText(readiness?.recommendation ? `readiness:${readiness.recommendation}` : ""),
  ].filter(Boolean);
  const nutritionItems = Array.isArray(nutritionLog)
    ? nutritionLog
    : Array.isArray(nutritionLog?.items)
      ? nutritionLog.items
      : [];

  const lastWorkoutDays = computeLastWorkoutDays(workoutLog);
  const todaySession = (workoutPlan?.sessions || []).find(
    (s) => Number(s?.weekday) === new Date().getDay()
  );
  const waterMl = n(nutritionPlan?.water?.[dateKey], 0);
  const waterTarget = n(nutritionPlan?.waterTarget ?? nutritionPlan?.targets?.waterMl, 3000);

  let focus = {
    action: "",
    title: "",
    body: "",
    priority: "",
    reason: "",
    completed: false,
    completedAt: "",
    source: "",
  };
  try {
    const { pickTodayAction } = await import("./todayActionEngine");
    const { getTodayActionStatus } = await import("./todayActionStore");
    const action = pickTodayAction({
      nutritionEntries: nutritionItems.length,
      waterMl,
      waterTarget,
      lastWorkoutDays,
      lastWorkoutSets: 0,
      openTodoCount: 0,
      hasWorkoutToday: !!todaySession,
      includeFallback: true,
      readinessScore,
      sleepAvgHours: n(sleep?.avgHours, 0) || null,
      todaySessionLabel: cleanText(todaySession?.label || todaySession?.title),
    });
    if (action) {
      const status = await getTodayActionStatus(dateKey, action.action).catch(() => ({
        completed: false,
        completedAt: "",
        source: "",
      }));
      focus = {
        action: cleanText(action.action),
        title: cleanText(action.title),
        body: cleanText(action.body),
        priority: cleanText(action.priority),
        reason: cleanText(action.reason),
        completed: !!status.completed,
        completedAt: cleanText(status.completedAt),
        source: cleanText(status.source),
      };
    }
  } catch {
    // non-fatal
  }

  return normaliseSnapshot({
    athlete: {
      name: cleanText(profile?.name || profile?.displayName || profile?.firstName),
      goal: cleanText(goal?.title || profile?.goal),
      equipment: cleanText(profile?.equipment),
      injuries: cleanText(profile?.injuries),
      experience: cleanText(profile?.experience),
      preferredCoachingStyle: cleanText(profile?.coachingStyle || profile?.preferredCoachingStyle),
      trainingPhase,
      constraints,
    },
    status: {
      readinessScore,
      readinessLabel: cleanText(readiness?.label),
      sleepAvgHours: n(sleep?.avgHours, 0),
      sleepEntries: n(sleep?.entries, 0),
      lastWorkoutDays,
      workoutStreakDays: computeStreakDays(workoutLog),
      activeSessionName: cleanText(activeWorkout?.title || activeWorkout?.session?.label),
    },
    trends: {
      weightTrend7: computeWeightTrend(weightLog),
      nutritionEntriesToday: nutritionItems.length,
    },
    focus,
    conversationMemory: summarizeConversation(conversationTurns),
  });
}

export async function refreshCoachBrainSnapshot({ reason = "unspecified" } = {}) {
  const previous = await loadCoachBrainSnapshot().catch(() => null);
  const refreshedAt = new Date().toISOString();
  const cleanedReason = cleanText(reason);
  const nextHistory = normaliseRefreshHistory([
    { at: refreshedAt, reason: cleanedReason },
    ...(Array.isArray(previous?.refreshHistory) ? previous.refreshHistory : []),
  ]);
  const snapshot = await buildCoachBrainSnapshot();
  return saveCoachBrainSnapshot({
    ...snapshot,
    refreshMeta: {
      refreshedAt,
      reason: cleanedReason,
    },
    refreshHistory: nextHistory,
  });
}

export async function getCoachBrainContext({ forceRefresh = false } = {}) {
  let snapshot = await loadCoachBrainSnapshot();
  const updatedAtMs = snapshot?.updatedAt ? new Date(snapshot.updatedAt).getTime() : 0;
  const isStale = !updatedAtMs || (Date.now() - updatedAtMs > SNAPSHOT_TTL_MS);

  if (!snapshot || isStale || forceRefresh) {
    snapshot = await refreshCoachBrainSnapshot().catch(() => snapshot);
  }

  if (!snapshot) return null;

  const lines = ["Coach Brain:"];
  const name = cleanText(snapshot?.athlete?.name);
  const goal = cleanText(snapshot?.athlete?.goal);
  const readiness = n(snapshot?.status?.readinessScore, 0);
  const readinessLabel = cleanText(snapshot?.status?.readinessLabel);
  const sleepHours = n(snapshot?.status?.sleepAvgHours, 0);
  const streak = n(snapshot?.status?.workoutStreakDays, 0);
  const lastDays = snapshot?.status?.lastWorkoutDays;
  const sessionName = cleanText(snapshot?.status?.activeSessionName);
  const phase = cleanText(snapshot?.athlete?.trainingPhase);
  const refreshReason = cleanText(snapshot?.refreshMeta?.reason);
  const refreshedAt = cleanText(snapshot?.refreshMeta?.refreshedAt || snapshot?.updatedAt);
  const refreshHistory = Array.isArray(snapshot?.refreshHistory) ? snapshot.refreshHistory : [];

  if (name) lines.push(`  Athlete: ${name}`);
  if (goal) lines.push(`  Primary goal: ${goal}`);
  if (phase) lines.push(`  Training phase: ${phase}`);
  lines.push(`  Readiness: ${readiness}/100${readinessLabel ? ` (${readinessLabel})` : ""}`);
  if (sleepHours > 0) lines.push(`  Sleep average: ${sleepHours.toFixed(1)}h`);
  lines.push(`  Workout streak: ${streak} day(s)`);
  if (lastDays != null) lines.push(`  Last workout: ${lastDays} day(s) ago`);
  if (sessionName) lines.push(`  Active session: ${sessionName}`);
  if (refreshedAt) lines.push(`  Refreshed at: ${refreshedAt}`);
  if (refreshReason) lines.push(`  Refresh source: ${refreshReason}`);
  if (refreshHistory.length) {
    const trail = refreshHistory
      .slice(0, 8)
      .map((item) => `${cleanText(item?.reason) || "unspecified"}@${cleanText(item?.at) || "unknown"}`)
      .join(" | ");
    lines.push(`  Refresh trail: ${trail}`);
  }

  if (snapshot?.trends?.weightTrend7 != null) {
    const delta = Number(snapshot.trends.weightTrend7);
    lines.push(`  7-day weight trend: ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}kg`);
  }

  lines.push(`  Nutrition entries today: ${n(snapshot?.trends?.nutritionEntriesToday, 0)}`);

  const focusTitle = cleanText(snapshot?.focus?.title);
  const focusAction = cleanText(snapshot?.focus?.action);
  if (focusTitle || focusAction) {
    lines.push(
      `  Today focus: ${focusTitle || focusAction}` +
        (snapshot?.focus?.completed ? " (DONE)" : " (PENDING)") +
        (focusAction ? ` [${focusAction}]` : "")
    );
    if (cleanText(snapshot?.focus?.body)) lines.push(`  Focus why: ${cleanText(snapshot.focus.body)}`);
  }

  const constraints = Array.isArray(snapshot?.athlete?.constraints)
    ? snapshot.athlete.constraints
    : [];
  if (constraints.length) {
    lines.push(`  Coaching constraints: ${constraints.join(" | ")}`);
  }

  const userTopics = Array.isArray(snapshot?.conversationMemory?.recentUserTopics)
    ? snapshot.conversationMemory.recentUserTopics
    : [];
  if (userTopics.length) {
    lines.push(`  Recent athlete topics: ${userTopics.join(" | ")}`);
  }

  const coachGuidance = Array.isArray(snapshot?.conversationMemory?.recentCoachGuidance)
    ? snapshot.conversationMemory.recentCoachGuidance
    : [];
  if (coachGuidance.length) {
    lines.push(`  Recent coach guidance: ${coachGuidance.join(" | ")}`);
  }

  return lines.join("\n");
}
