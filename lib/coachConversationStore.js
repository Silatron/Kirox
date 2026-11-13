import { migrateLegacyRaw, writeScopedRaw } from "./storeUtils";

const KEY = "kirox_coach_conversation_v1";
const MAX_TURNS = 320;

function cleanText(value = "") {
  return String(value ?? "").trim();
}

function normaliseTurn(raw = {}) {
  return {
    id: cleanText(raw.id) || `ct_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: cleanText(raw.at) || new Date().toISOString(),
    role: cleanText(raw.role) || "user",
    context: cleanText(raw.context) || "general",
    text: cleanText(raw.text),
  };
}

export async function loadCoachConversationTurns() {
  try {
    const raw = await migrateLegacyRaw(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normaliseTurn(item)).filter((item) => item.text).slice(0, MAX_TURNS);
  } catch {
    return [];
  }
}

async function saveCoachConversationTurns(turns = []) {
  const next = (Array.isArray(turns) ? turns : [])
    .map((item) => normaliseTurn(item))
    .filter((item) => item.text)
    .slice(0, MAX_TURNS);
  await writeScopedRaw(KEY, JSON.stringify(next));
  return next;
}

export async function rememberCoachConversationTurn(turn = {}) {
  const text = cleanText(turn?.text);
  if (!text) return null;
  const current = await loadCoachConversationTurns();
  const next = [
    normaliseTurn(turn),
    ...current,
  ].slice(0, MAX_TURNS);
  await saveCoachConversationTurns(next);
  return next[0];
}

export async function loadRecentCoachConversation(limit = 8, context = "") {
  const turns = await loadCoachConversationTurns();
  const cleanContext = cleanText(context).toLowerCase();
  const filtered = cleanContext
    ? turns.filter((turn) => cleanText(turn.context).toLowerCase() === cleanContext)
    : turns;
  return filtered.slice(0, Math.max(1, Number(limit) || 8));
}
