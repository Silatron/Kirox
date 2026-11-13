import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

// ─── Kirox AI threads (AsyncStorage) ─────────────────────────────────────────

const KEY = 'kirox_threads_v1';
const MSG_PREFIX = 'kirox_thread_msgs_';

function uid() {
  return `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function getThreads() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function createThread(name, icon = '💬') {
  const threads = await getThreads();
  const thread = {
    id: uid(),
    name: String(name).trim(),
    icon,
    createdAt: new Date().toISOString(),
    lastText: null,
    lastRole: null,
    lastAt: null,
  };
  await AsyncStorage.setItem(KEY, JSON.stringify([...threads, thread]));
  return thread;
}

export async function deleteThread(id) {
  const threads = await getThreads();
  await AsyncStorage.setItem(KEY, JSON.stringify(threads.filter(t => t.id !== id)));
  await AsyncStorage.removeItem(MSG_PREFIX + id);
}

export async function getThreadMessages(threadId) {
  try {
    const raw = await AsyncStorage.getItem(MSG_PREFIX + threadId);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function addThreadMessage(threadId, { role, text }) {
  const msgs = await getThreadMessages(threadId);
  const msg = { id: uid(), role, text, createdAt: new Date().toISOString() };
  await AsyncStorage.setItem(MSG_PREFIX + threadId, JSON.stringify([...msgs, msg]));

  const threads = await getThreads();
  const preview = String(text || '').slice(0, 100);
  const updated = threads.map(t =>
    t.id === threadId
      ? { ...t, lastText: preview, lastRole: role, lastAt: msg.createdAt }
      : t
  );
  await AsyncStorage.setItem(KEY, JSON.stringify(updated));
  return msg;
}

// ─── DM threads (Supabase) ────────────────────────────────────────────────────

export async function getCurrentUserId() {
  const { data } = await supabase.auth.getUser();
  return data?.user?.id ?? null;
}

export async function getCurrentUserEmail() {
  const { data } = await supabase.auth.getUser();
  return data?.user?.email ?? null;
}

// Search for another Kirox user by email.
// Returns { user_id, email } or null.
export async function searchUserByEmail(email) {
  const q = String(email || '').toLowerCase().trim();
  if (!q) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('user_id, email')
    .eq('email', q)
    .maybeSingle();
  if (error) console.warn('[threadsStore] searchUserByEmail:', error.message);
  if (error || !data) return null;
  return data;
}

// Find an existing DM thread between two users, or create one.
export async function getOrCreateDMThread(myId, theirId) {
  // Look for an existing thread that contains both participants
  const { data: all } = await supabase
    .from('dm_threads')
    .select('*')
    .contains('participant_ids', [myId]);

  if (all) {
    const existing = all.find(t =>
      t.participant_ids.includes(theirId) && t.participant_ids.length === 2
    );
    if (existing) return existing;
  }

  const { data: created, error } = await supabase
    .from('dm_threads')
    .insert({ participant_ids: [myId, theirId] })
    .select()
    .single();

  if (error) {
    console.warn('[threadsStore] getOrCreateDMThread insert failed:', error.message);
    throw new Error(error.message);
  }
  return created;
}

// List all DM threads for the current user, with the last message.
export async function getDMThreads(myId) {
  const { data, error } = await supabase
    .from('dm_threads')
    .select('*')
    .contains('participant_ids', [myId])
    .order('updated_at', { ascending: false });
  if (error) console.warn('[threadsStore] getDMThreads:', error.message);
  if (error || !data) return [];

  // Fetch last message for each thread in parallel
  const enriched = await Promise.all(
    data.map(async (thread) => {
      const { data: msgs } = await supabase
        .from('dm_messages')
        .select('text, sender_id, created_at')
        .eq('thread_id', thread.id)
        .order('created_at', { ascending: false })
        .limit(1);
      const last = msgs?.[0] ?? null;
      return { ...thread, lastMsg: last };
    })
  );
  return enriched;
}

// Get all messages for a DM thread.
export async function getDMMessages(threadId) {
  const { data, error } = await supabase
    .from('dm_messages')
    .select('*')
    .eq('thread_id', threadId)
    .order('created_at', { ascending: true });
  if (error) {
    console.warn('[threadsStore] getDMMessages:', error.message);
    return [];
  }
  return data || [];
}

// Send a message and bump updated_at on the thread.
export async function sendDMMessage(threadId, senderId, text) {
  const { data, error } = await supabase
    .from('dm_messages')
    .insert({ thread_id: threadId, sender_id: senderId, text })
    .select()
    .single();
  if (error) {
    console.warn('[threadsStore] sendDMMessage:', error.message);
    throw new Error(error.message);
  }

  const { error: updateErr } = await supabase
    .from('dm_threads')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', threadId);
  if (updateErr) console.warn('[threadsStore] sendDMMessage thread update:', updateErr.message);

  return data;
}

// Fetch profile info (email, display name from profile_json) for a user ID.
export async function getUserProfile(userId) {
  const { data } = await supabase
    .from('profiles')
    .select('email, profile_json')
    .eq('user_id', userId)
    .maybeSingle();
  if (!data) return { email: 'Unknown', displayName: 'Unknown' };
  const name =
    data.profile_json?.name ||
    data.profile_json?.displayName ||
    data.profile_json?.fullName ||
    data.email ||
    'Unknown';
  return { email: data.email, displayName: name };
}

// ─── Unread DM tracking ───────────────────────────────────────────────────────

const LAST_READ_KEY = 'kirox_messages_last_read_v1';

export async function markMessagesRead() {
  try { await AsyncStorage.setItem(LAST_READ_KEY, new Date().toISOString()); } catch {}
}

export async function getUnreadDMCount() {
  try {
    const myId = await getCurrentUserId();
    if (!myId) return 0;
    const lastRead = await AsyncStorage.getItem(LAST_READ_KEY);
    const since = lastRead || new Date(0).toISOString();
    const { count } = await supabase
      .from('dm_messages')
      .select('*', { count: 'exact', head: true })
      .neq('sender_id', myId)
      .gt('created_at', since);
    return count ?? 0;
  } catch { return 0; }
}

// Subscribe to new messages in a DM thread.
// Returns the Supabase channel; call channel.unsubscribe() to clean up.
export function subscribeToDMThread(threadId, onNewMessage) {
  const channel = supabase
    .channel(`dm:${threadId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'dm_messages', filter: `thread_id=eq.${threadId}` },
      (payload) => onNewMessage(payload.new)
    )
    .subscribe();
  return channel;
}
