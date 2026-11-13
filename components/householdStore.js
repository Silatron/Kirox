// components/householdStore.js
import { loadScopedState, saveScopedState } from "../lib/storeUtils";
import { cleanText, makeId } from "../lib/utils";
import { getWaterForDate, loadNutritionLog, loadNutritionPlan, todayKey } from "./nutritionStore";
import { loadUserProfile, loadWorkoutLog, loadWorkoutPlan } from "./workoutStore";

export const HOUSEHOLD_KEY = "KIROX_HOUSEHOLD_V1";
export const SHARED_STATS_KEY = "KIROX_SHARED_STATS_V1";
export const HOUSEHOLD_MESSAGES_KEY = "KIROX_HOUSEHOLD_MESSAGES_V1";
export const PROFILE_KEY_FALLBACK = "kirox_user_profile_v1";
export const ANYONE_ID = "anyone";
export const COACH_MEMBER_ID = "kirox_coach";

const DEFAULT_COLORS = [
  "#3B82F6",
  "#10B981",
  "#F59E0B",
  "#8B5CF6",
  "#EF4444",
  "#06B6D4",
  "#EC4899",
];

function nowIso() {
  return new Date().toISOString();
}

function getStamp(value) {
  const stamp = new Date(value || "").getTime();
  return Number.isFinite(stamp) ? stamp : 0;
}

function daysSince(value) {
  const stamp = getStamp(value);
  if (!stamp) return null;
  return Math.max(0, Math.floor((Date.now() - stamp) / 86400000));
}

function defaultColor(index = 0) {
  return DEFAULT_COLORS[index % DEFAULT_COLORS.length];
}

function bytesToHex(bytes = []) {
  return Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex = "") {
  const clean = String(hex || "").trim();
  const pairs = clean.match(/.{1,2}/g) || [];
  return Uint8Array.from(pairs.map((pair) => parseInt(pair, 16) || 0));
}

function getTextEncoder() {
  return typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
}

function getTextDecoder() {
  return typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
}

function createRandomBytes(length = 32) {
  const values = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(values);
    return values;
  }

  return Uint8Array.from(
    Array.from({ length }, () => Math.floor(Math.random() * 256))
  );
}

function normaliseMember(member, index = 0, fallbackCreatedAt = "") {
  return {
    id: cleanText(member?.id) || makeId("member"),
    name: cleanText(member?.name) || `Member ${index + 1}`,
    color: cleanText(member?.color) || defaultColor(index),
    createdAt: cleanText(member?.createdAt) || fallbackCreatedAt || nowIso(),
  };
}

function normaliseHousehold(raw, fallbackName = "Me") {
  const createdAt = cleanText(raw?.createdAt) || nowIso();
  const inputMembers =
    Array.isArray(raw?.members) && raw.members.length
      ? raw.members
      : [{ name: fallbackName }];

  const members = inputMembers.map((m, idx) => normaliseMember(m, idx, createdAt));

  let currentMemberId = cleanText(raw?.currentMemberId);
  if (!currentMemberId || !members.some((m) => m.id === currentMemberId)) {
    currentMemberId = members[0]?.id || makeId("member");
  }

  return {
    id: cleanText(raw?.id) || "household_local",
    name: cleanText(raw?.name) || "Kirox Household",
    members,
    currentMemberId,
    messageKey: cleanText(raw?.messageKey) || bytesToHex(createRandomBytes(32)),
    updatedAt: cleanText(raw?.updatedAt) || createdAt,
    createdAt,
  };
}

function touchHousehold(household, timestamp = nowIso()) {
  return {
    ...normaliseHousehold(household),
    updatedAt: timestamp,
  };
}

function normaliseAttachment(attachment, index = 0) {
  const type = cleanText(attachment?.type) || "file";
  const fallbackName = type === "image" ? `Photo ${index + 1}` : `Document ${index + 1}`;

  return {
    id: cleanText(attachment?.id) || makeId("att"),
    type,
    uri: cleanText(attachment?.uri),
    name: cleanText(attachment?.name) || fallbackName,
    mimeType: cleanText(attachment?.mimeType),
    size: Number.isFinite(Number(attachment?.size)) ? Number(attachment.size) : 0,
  };
}

function normaliseMessage(raw) {
  const readAt = cleanText(raw?.readAt);
  return {
    id: cleanText(raw?.id) || makeId("msg"),
    fromMemberId: cleanText(raw?.fromMemberId) || ANYONE_ID,
    toMemberId: cleanText(raw?.toMemberId) || ANYONE_ID,
    text: cleanText(raw?.text),
    category: cleanText(raw?.category),
    attachments: Array.isArray(raw?.attachments)
      ? raw.attachments.map(normaliseAttachment).filter((attachment) => !!attachment.uri)
      : [],
    encrypted: !!raw?.encrypted,
    cipherText: cleanText(raw?.cipherText),
    iv: cleanText(raw?.iv),
    status: cleanText(raw?.status) || (readAt ? "read" : "delivered"),
    readAt,
    createdAt: cleanText(raw?.createdAt) || nowIso(),
  };
}

function comparableHousehold(raw, fallbackName = "Me") {
  const value = normaliseHousehold(raw, fallbackName);
  return JSON.stringify({
    id: value.id,
    name: value.name,
    currentMemberId: value.currentMemberId,
    messageKey: value.messageKey,
    updatedAt: value.updatedAt,
    createdAt: value.createdAt,
    members: value.members.map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      createdAt: m.createdAt,
    })),
  });
}

function getMessageSecret(sharedSecret = "") {
  return cleanText(sharedSecret) || bytesToHex(createRandomBytes(32));
}

async function encryptMessageEnvelope(payload, sharedSecret = "") {
  const subtle = globalThis.crypto?.subtle;
  const encoder = getTextEncoder();
  const plain = JSON.stringify(payload || {});

  if (!subtle || !encoder) {
    return { encrypted: false, text: payload?.text || "", attachments: payload?.attachments || [] };
  }

  try {
    const rawKey = hexToBytes(getMessageSecret(sharedSecret));
    const cryptoKey = await subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt"]);
    const iv = createRandomBytes(12);
    const cipherBuffer = await subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, encoder.encode(plain));

    return {
      encrypted: true,
      cipherText: bytesToHex(new Uint8Array(cipherBuffer)),
      iv: bytesToHex(iv),
    };
  } catch (e) {
    console.log("householdStore encrypt fallback", e?.message || e);
    return { encrypted: false, text: payload?.text || "", attachments: payload?.attachments || [] };
  }
}

async function decryptMessageEnvelope(message, sharedSecret = "") {
  if (!message?.encrypted || !message?.cipherText || !message?.iv) {
    return {
      text: cleanText(message?.text),
      attachments: Array.isArray(message?.attachments) ? message.attachments.map(normaliseAttachment) : [],
    };
  }

  const subtle = globalThis.crypto?.subtle;
  const decoder = getTextDecoder();
  if (!subtle || !decoder) {
    return {
      text: cleanText(message?.text, "Encrypted message"),
      attachments: Array.isArray(message?.attachments) ? message.attachments.map(normaliseAttachment) : [],
    };
  }

  try {
    const rawKey = hexToBytes(getMessageSecret(sharedSecret));
    const cryptoKey = await subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
    const plainBuffer = await subtle.decrypt(
      { name: "AES-GCM", iv: hexToBytes(message.iv) },
      cryptoKey,
      hexToBytes(message.cipherText)
    );

    const parsed = JSON.parse(decoder.decode(plainBuffer));
    return {
      text: cleanText(parsed?.text),
      attachments: Array.isArray(parsed?.attachments) ? parsed.attachments.map(normaliseAttachment).filter((attachment) => !!attachment.uri) : [],
    };
  } catch (e) {
    console.log("householdStore decrypt fallback", e?.message || e);
    return {
      text: cleanText(message?.text, "Encrypted message"),
      attachments: Array.isArray(message?.attachments) ? message.attachments.map(normaliseAttachment) : [],
    };
  }
}

const COACH_TIPS = [
  "Hit protein early today so recovery is already covered before the evening.",
  "If motivation is low, start with 10 minutes. Momentum usually shows up after the warm-up.",
  "Water first, caffeine second. Hydration fixes more bad sessions than people realise.",
  "If you trained hard yesterday, keep today tidy: walk, eat well, and sleep on time.",
  "Own one main lift or one solid meal today. Small wins compound fast.",
];

export function getCoachMember() {
  return {
    id: COACH_MEMBER_ID,
    name: "Kirox Coach",
    color: "#60A5FA",
    role: "coach",
    createdAt: nowIso(),
  };
}

function pickCoachTip(seed = "") {
  const value = String(seed || todayKey());
  const total = value.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return COACH_TIPS[total % COACH_TIPS.length];
}

function sentCoachCategoryToday(messages = [], memberId = "", category = "") {
  const today = todayKey();
  return messages.some(
    (message) =>
      message.fromMemberId === COACH_MEMBER_ID &&
      message.toMemberId === memberId &&
      message.category === category &&
      String(message.createdAt || "").slice(0, 10) === today
  );
}

async function loadProfileName() {
  try {
    const profile = await loadUserProfile({ preferCloud: true });
    return cleanText(profile?.name) || "Me";
  } catch {
    return "Me";
  }
}

export async function loadHousehold() {
  try {
    const parsed = await loadScopedState(HOUSEHOLD_KEY, null);
    if (!parsed || typeof parsed !== "object") return null;
    const fallbackName = await loadProfileName();
    return normaliseHousehold(parsed, fallbackName);
  } catch {
    return null;
  }
}

export async function saveHousehold(household) {
  const fallbackName = await loadProfileName();
  const next = touchHousehold(normaliseHousehold(household, fallbackName));
  await saveScopedState(HOUSEHOLD_KEY, next);
  return next;
}

export async function ensureHousehold() {
  const existing = await loadScopedState(HOUSEHOLD_KEY, null);
  const fallbackName = await loadProfileName();
  const next = normaliseHousehold(existing, fallbackName);

  if (
    !existing ||
    comparableHousehold(existing, fallbackName) !==
      comparableHousehold(next, fallbackName)
  ) {
    await saveScopedState(HOUSEHOLD_KEY, next);
  }

  return next;
}

export async function getMembers() {
  const household = await ensureHousehold();
  return household.members || [];
}

export async function getAssignablePeople() {
  const members = await getMembers();
  return [{ id: ANYONE_ID, name: "Anyone", color: "#64748B" }, ...members];
}

export async function getCurrentMember() {
  const household = await ensureHousehold();
  return (
    household.members.find((m) => m.id === household.currentMemberId) ||
    household.members[0] ||
    null
  );
}

export async function getCurrentMemberId() {
  const member = await getCurrentMember();
  return member?.id || "member_default";
}

export async function setCurrentMember(memberId) {
  const household = await ensureHousehold();
  if (!household.members.some((m) => m.id === memberId)) return household;
  if (household.currentMemberId === memberId) return household;

  household.currentMemberId = memberId;
  return saveHousehold(household);
}

export async function addHouseholdMember(name) {
  const clean = cleanText(name);
  if (!clean) throw new Error("Please enter a member name.");

  const household = await ensureHousehold();
  const exists = household.members.some(
    (m) => m.name.toLowerCase() === clean.toLowerCase()
  );
  if (exists) throw new Error("A member with that name already exists.");

  household.members = [
    ...household.members,
    normaliseMember({ name: clean }, household.members.length, household.createdAt),
  ];

  return saveHousehold(household);
}

export async function renameHouseholdMember(memberId, nextName) {
  const clean = cleanText(nextName);
  if (!clean) throw new Error("Please enter a member name.");

  const household = await ensureHousehold();
  const target = household.members.find((m) => m.id === memberId);
  if (!target) throw new Error("That member could not be found.");

  const duplicate = household.members.some(
    (m) => m.id !== memberId && m.name.toLowerCase() === clean.toLowerCase()
  );
  if (duplicate) throw new Error("A member with that name already exists.");

  if (target.name === clean) return household;

  household.members = household.members.map((m) =>
    m.id === memberId ? { ...m, name: clean } : m
  );
  return saveHousehold(household);
}

export async function removeHouseholdMember(memberId) {
  const household = await ensureHousehold();
  if (household.members.length <= 1) {
    throw new Error("At least one member must remain.");
  }

  const exists = household.members.some((m) => m.id === memberId);
  if (!exists) return household;

  household.members = household.members.filter((m) => m.id !== memberId);

  if (!household.members.some((m) => m.id === household.currentMemberId)) {
    household.currentMemberId = household.members[0].id;
  }

  return saveHousehold(household);
}

export async function removeHouseholdMemberAndReassignTodos(
  memberId,
  replacementAssigneeId = ANYONE_ID
) {
  const household = await removeHouseholdMember(memberId);

  try {
    const { reassignTodosFromMember } = await import("./todoStore");
    if (typeof reassignTodosFromMember === "function") {
      await reassignTodosFromMember(memberId, replacementAssigneeId || ANYONE_ID);
    }
  } catch (e) {
    console.log("householdStore todo reassignment skipped", e?.message || e);
  }

  return household;
}

export async function loadSharedStats() {
  const parsed = await loadScopedState(SHARED_STATS_KEY, {});
  return parsed && typeof parsed === "object" ? parsed : {};
}

export async function saveSharedStats(stats) {
  const next =
    stats && typeof stats === "object"
      ? { ...stats, updatedAt: nowIso() }
      : { updatedAt: nowIso() };

  await saveScopedState(SHARED_STATS_KEY, next);
  return next;
}

export async function loadHouseholdMessages() {
  const household = await ensureHousehold();
  const parsed = await loadScopedState(HOUSEHOLD_MESSAGES_KEY, { items: [], updatedAt: "" });
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
  const base = items.map(normaliseMessage);

  const resolved = await Promise.all(
    base.map(async (message) => {
      const payload = await decryptMessageEnvelope(message, household?.messageKey || household?.id || "household_local");
      return {
        ...message,
        text: cleanText(payload?.text),
        attachments: Array.isArray(payload?.attachments)
          ? payload.attachments.map(normaliseAttachment).filter((attachment) => !!attachment.uri)
          : [],
      };
    })
  );

  return resolved.filter((message) => !!message.text || (Array.isArray(message.attachments) && message.attachments.length));
}

export async function saveHouseholdMessages(messages) {
  const next = Array.isArray(messages) ? messages.map(normaliseMessage) : [];
  const payload = {
    items: next,
    updatedAt: nowIso(),
  };
  await saveScopedState(HOUSEHOLD_MESSAGES_KEY, payload);
  return next;
}

export async function sendHouseholdMessage({ fromMemberId, toMemberId, text, attachments = [], category = "" }) {
  const cleanTextValue = cleanText(text);
  const cleanCategory = cleanText(category);
  const cleanAttachments = Array.isArray(attachments)
    ? attachments.map(normaliseAttachment).filter((attachment) => !!attachment.uri)
    : [];

  if (!cleanTextValue && !cleanAttachments.length) {
    throw new Error("Please enter a message, photo, or document.");
  }

  const senderId = cleanText(fromMemberId);
  const recipientId = cleanText(toMemberId);
  const household = await ensureHousehold();
  const validIds = new Set([...(household.members || []).map((m) => m.id), COACH_MEMBER_ID]);
  if (!validIds.has(senderId)) throw new Error("Sender could not be found.");
  if (!validIds.has(recipientId)) throw new Error("Recipient could not be found.");

  const existingRaw = await loadScopedState(HOUSEHOLD_MESSAGES_KEY, { items: [], updatedAt: "" });
  const existingItems = Array.isArray(existingRaw)
    ? existingRaw
    : Array.isArray(existingRaw?.items)
      ? existingRaw.items
      : [];

  const sealed = await encryptMessageEnvelope(
    { text: cleanTextValue, attachments: cleanAttachments },
    household?.messageKey || household?.id || "household_local"
  );

  const next = [
    ...existingItems.map(normaliseMessage),
    normaliseMessage({
      fromMemberId: senderId,
      toMemberId: recipientId,
      text: sealed?.encrypted ? "" : cleanTextValue,
      category: cleanCategory,
      attachments: sealed?.encrypted ? [] : cleanAttachments,
      encrypted: !!sealed?.encrypted,
      cipherText: sealed?.cipherText,
      iv: sealed?.iv,
      status: "delivered",
      readAt: "",
      createdAt: nowIso(),
    }),
  ];

  await saveHouseholdMessages(next);
  return loadHouseholdMessages();
}

export async function ensureCoachMessages(memberId = "") {
  const targetMemberId = cleanText(memberId) || (await getCurrentMemberId());
  if (!targetMemberId) {
    return loadHouseholdMessages();
  }

  const household = await ensureHousehold();
  const member = (household.members || []).find((item) => item.id === targetMemberId);
  const memberName = member?.name || "there";
  const messages = await loadHouseholdMessages();

  const thread = messages
    .filter(
      (message) =>
        (message.fromMemberId === COACH_MEMBER_ID && message.toMemberId === targetMemberId) ||
        (message.fromMemberId === targetMemberId && message.toMemberId === COACH_MEMBER_ID)
    )
    .sort((a, b) => getStamp(a?.createdAt) - getStamp(b?.createdAt));

  const lastCoachMessage = [...thread].reverse().find((message) => message.fromMemberId === COACH_MEMBER_ID);
  if (lastCoachMessage && Date.now() - getStamp(lastCoachMessage.createdAt) < 4 * 60 * 60 * 1000) {
    return messages;
  }

  let nutritionLog = [];
  let waterMl = 0;
  let nutritionPlan = null;
  let workoutPlan = null;
  let workoutLog = [];

  try {
    [nutritionLog, waterMl, nutritionPlan, workoutPlan, workoutLog] = await Promise.all([
      loadNutritionLog(todayKey()),
      getWaterForDate(todayKey()),
      loadNutritionPlan(),
      loadWorkoutPlan(),
      loadWorkoutLog(),
    ]);
  } catch (e) {
    console.log("coach reminder context fallback", e?.message || e);
  }

  const waterTargetMl = Number(nutritionPlan?.targets?.waterMl || nutritionPlan?.waterTargetMl || 2500);
  const caloriesTarget = Number(nutritionPlan?.targets?.calories || nutritionPlan?.calorieTarget || nutritionPlan?.dailyCalories || 0);
  const proteinTarget = Number(nutritionPlan?.targets?.protein || nutritionPlan?.proteinTarget || nutritionPlan?.dailyProtein || 0);
  const todaySession = Array.isArray(workoutPlan?.sessions)
    ? workoutPlan.sessions.find((session) => Number(session?.weekday) === new Date().getDay())
    : null;
  const lastWorkoutEntry = Array.isArray(workoutLog) ? workoutLog[0] : null;
  const lastWorkoutDaysAgo = daysSince(lastWorkoutEntry?.finishedAt || lastWorkoutEntry?.startedAt);

  const coachMessages = [];

  if (!thread.length) {
    coachMessages.push({
      category: "coach_welcome",
      text: `Hey ${memberName} — I can chat here with nutrition reminders, training reminders, and practical tips. Ask me what to eat, whether to train, or what to focus on today.`,
    });
  }

  if (!sentCoachCategoryToday(messages, targetMemberId, "nutrition_reminder")) {
    if (!nutritionLog.length) {
      coachMessages.push({
        category: "nutrition_reminder",
        text: `Nutrition reminder: you have not logged food yet today${caloriesTarget ? ` and your target is around ${caloriesTarget} kcal.` : "."} ${proteinTarget ? `Try to spread about ${proteinTarget}g of protein across the day and make the next meal protein-first.` : "Make the next meal protein-first and add an easy carb if you are training."}`,
      });
    } else if (waterMl < Math.max(600, waterTargetMl * 0.35)) {
      coachMessages.push({
        category: "nutrition_reminder",
        text: `Hydration reminder: you are only around ${(waterMl / 1000).toFixed(1)}L so far${waterTargetMl ? ` out of ${(waterTargetMl / 1000).toFixed(1)}L` : ""}. Get water in before the next meal or workout.`,
      });
    }
  }

  if (!sentCoachCategoryToday(messages, targetMemberId, "training_reminder")) {
    if (todaySession?.label) {
      coachMessages.push({
        category: "training_reminder",
        text: `Training reminder: ${todaySession.label} is on your plan today. Even a shorter version counts — start the first exercise and build momentum from there.`,
      });
    } else if (lastWorkoutDaysAgo != null && lastWorkoutDaysAgo >= 4) {
      coachMessages.push({
        category: "training_reminder",
        text: `Training reminder: it has been ${lastWorkoutDaysAgo} days since your last logged workout. A simple session today will help bring momentum back.`,
      });
    }
  }

  if (!sentCoachCategoryToday(messages, targetMemberId, "coach_tip")) {
    coachMessages.push({
      category: "coach_tip",
      text: `Tip: ${pickCoachTip(memberName)}`,
    });
  }

  const batch = coachMessages.slice(0, thread.length ? 1 : 2);
  for (const item of batch) {
    await sendHouseholdMessage({
      fromMemberId: COACH_MEMBER_ID,
      toMemberId: targetMemberId,
      text: item.text,
      category: item.category,
    });
  }

  return loadHouseholdMessages();
}

export async function markConversationRead(viewerMemberId, contactMemberId) {
  const viewerId = cleanText(viewerMemberId);
  const contactId = cleanText(contactMemberId);
  if (!viewerId || !contactId) {
    return loadHouseholdMessages();
  }

  const existingRaw = await loadScopedState(HOUSEHOLD_MESSAGES_KEY, { items: [], updatedAt: "" });
  const existingItems = Array.isArray(existingRaw)
    ? existingRaw
    : Array.isArray(existingRaw?.items)
      ? existingRaw.items
      : [];

  let changed = false;
  const now = nowIso();
  const next = existingItems.map((raw) => {
    const message = normaliseMessage(raw);
    if (message.toMemberId === viewerId && message.fromMemberId === contactId && !message.readAt) {
      changed = true;
      return {
        ...message,
        status: "read",
        readAt: now,
      };
    }
    return message;
  });

  if (changed) {
    await saveHouseholdMessages(next);
  }

  return loadHouseholdMessages();
}

export async function countUnreadMessages(viewerMemberId = "") {
  const viewerId = cleanText(viewerMemberId) || (await getCurrentMemberId());
  const messages = await loadHouseholdMessages();
  return messages.filter((message) => message.toMemberId === viewerId && !cleanText(message.readAt)).length;
}

export function memberNameFromList(memberId, members = []) {
  if (!memberId || memberId === ANYONE_ID) return "Anyone";
  if (memberId === COACH_MEMBER_ID) return getCoachMember().name;
  const hit = members.find((m) => m.id === memberId);
  return hit?.name || "Unknown";
}

export function memberColorFromList(memberId, members = []) {
  if (!memberId || memberId === ANYONE_ID) return "#64748B";
  if (memberId === COACH_MEMBER_ID) return getCoachMember().color;
  const hit = members.find((m) => m.id === memberId);
  return hit?.color || "#64748B";
}

export async function getMemberMap() {
  const members = await getMembers();
  return members.reduce((acc, m) => {
    acc[m.id] = m;
    return acc;
  }, {});
}

export async function getSortedMembers() {
  const members = await getMembers();
  return [...members].sort((a, b) =>
    String(a?.name || "").localeCompare(String(b?.name || ""))
  );
}