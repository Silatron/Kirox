import { loadCloudState, saveCloudState } from './cloudState';
import { supabase } from './supabase';

const CONTACTS_KEY = 'kirox_contacts_v1';

// contact shape: { userId, email, displayName, addedAt, accessLevel }
// accessLevel: 'full' | 'shopping' | 'tasks'

export async function loadContacts() {
  try {
    const data = await loadCloudState(CONTACTS_KEY);
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

export async function saveContacts(contacts) {
  await saveCloudState(CONTACTS_KEY, contacts);
}

export async function addContact({ userId, email, displayName, accessLevel = 'full' }) {
  const contacts = await loadContacts();
  if (contacts.some(c => c.userId === userId)) return contacts;
  const next = [...contacts, { userId, email, displayName, addedAt: new Date().toISOString(), accessLevel }];
  await saveContacts(next);
  return next;
}

export async function updateContactAccess(userId, accessLevel) {
  const contacts = await loadContacts();
  const next = contacts.map(c => c.userId === userId ? { ...c, accessLevel } : c);
  await saveContacts(next);
  return next;
}

export async function removeContact(userId) {
  const contacts = await loadContacts();
  const next = contacts.filter(c => c.userId !== userId);
  await saveContacts(next);
  return next;
}

// ── Friend requests (Supabase) ────────────────────────────────────────────────

export async function sendFriendRequest({ toUserId, toEmail, accessLevel = 'full', fromName = '', fromEmail = '' }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');

  const { error } = await supabase.from('friend_requests').upsert({
    from_user_id: user.id,
    to_user_id:   toUserId,
    status:       'pending',
    access_level: accessLevel,
    from_name:    fromName,
    from_email:   fromEmail || user.email || '',
  }, { onConflict: 'from_user_id,to_user_id' });

  if (error) throw new Error(error.message);
}

export async function loadPendingRequests() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from('friend_requests')
    .select('*')
    .eq('to_user_id', user.id)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) return [];
  return data ?? [];
}

export async function loadSentRequests() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from('friend_requests')
    .select('*')
    .eq('from_user_id', user.id)
    .order('created_at', { ascending: false });
  if (error) return [];
  return data ?? [];
}

export async function acceptFriendRequest(request) {
  const { error } = await supabase
    .from('friend_requests')
    .update({ status: 'accepted' })
    .eq('id', request.id);
  if (error) throw new Error(error.message);

  return addContact({
    userId:      request.from_user_id,
    email:       request.from_email || '',
    displayName: request.from_name  || request.from_email || 'Kirox user',
    accessLevel: request.access_level || 'full',
  });
}

export async function declineFriendRequest(requestId) {
  const { error } = await supabase
    .from('friend_requests')
    .update({ status: 'declined' })
    .eq('id', requestId);
  if (error) throw new Error(error.message);
}

export async function updateContactName(userId, displayName) {
  const contacts = await loadContacts();
  const next = contacts.map(c => c.userId === userId ? { ...c, displayName } : c);
  await saveContacts(next);
  return next;
}

export async function updateContactIcon(userId, icon) {
  const contacts = await loadContacts();
  const next = contacts.map(c => c.userId === userId ? { ...c, icon } : c);
  await saveContacts(next);
  return next;
}

export const ACCESS_LEVELS = [
  { id: 'full',     label: 'Everything',         desc: 'Planner, shopping & tasks', icon: '🔓' },
  { id: 'planner',  label: 'Planner & tasks',    desc: 'Calendar and task sharing',  icon: '📅' },
  { id: 'shopping', label: 'Shopping only',       desc: 'Shared shopping list only',  icon: '🛒' },
  { id: 'tasks',    label: 'Tasks only',          desc: 'Task assignment only',        icon: '✅' },
];
