import { supabase } from './supabase';
import { loadContacts } from './contactsStore';

async function myUserId() {
  const { data } = await supabase.auth.getUser();
  return data?.user?.id ?? null;
}

// Returns the subset of userIds whose contact record grants the required access type.
// 'planner'  → full or tasks
// 'shopping' → full or shopping
async function filterByAccess(userIds, type) {
  if (!userIds?.length) return [];
  try {
    const contacts = await loadContacts();
    const allowed = new Set(
      contacts
        .filter(c => {
          const lvl = c.accessLevel || 'full';
          if (type === 'shopping') return lvl === 'full' || lvl === 'shopping';
          if (type === 'planner')  return lvl === 'full' || lvl === 'planner';
          // tasks
          return lvl === 'full' || lvl === 'planner' || lvl === 'tasks';
        })
        .map(c => c.userId)
    );
    return userIds.filter(id => allowed.has(id));
  } catch {
    return userIds;
  }
}

// ── Planner items ─────────────────────────────────────────────────────────────

export async function sharePlannerItem(item, sharedWithUserIds) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const allowed = await filterByAccess(sharedWithUserIds, 'planner');
  const { error } = await supabase.from('shared_planner_items').upsert({
    id:          item.id,
    owner_id:    uid,
    shared_with: allowed,
    title:       item.title,
    date_key:    item.dateKey ?? null,
    item_type:   item.itemType ?? 'item',
    sched_time:  item.schedTime ?? null,
    priority:    item.priority ?? 'medium',
    recurrence:  item.recurrence ?? { type: 'none', interval: 1, weekdays: [] },
    done_by:     [],
    updated_at:  new Date().toISOString(),
  }, { onConflict: 'id' });
  if (error) throw error;
}

export async function updateSharedPlannerItemSharing(itemId, sharedWithUserIds) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  if (sharedWithUserIds.length === 0) {
    const { error } = await supabase.from('shared_planner_items').delete().eq('id', itemId).eq('owner_id', uid);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('shared_planner_items')
      .update({ shared_with: sharedWithUserIds, updated_at: new Date().toISOString() })
      .eq('id', itemId).eq('owner_id', uid);
    if (error) throw error;
  }
}

export async function loadSharedWithMePlannerItems() {
  const uid = await myUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('shared_planner_items')
    .select('*')
    .contains('shared_with', [uid]);
  if (error) return [];
  return data ?? [];
}

export async function loadMySharedPlannerItems() {
  const uid = await myUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('shared_planner_items')
    .select('*')
    .eq('owner_id', uid);
  if (error) return [];
  return data ?? [];
}

export async function toggleSharedPlannerItemDone(itemId, currentDoneBy) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const newDoneBy = Array.isArray(currentDoneBy) && currentDoneBy.includes(uid)
    ? currentDoneBy.filter(id => id !== uid)
    : [...(currentDoneBy || []), uid];
  const { error } = await supabase.from('shared_planner_items')
    .update({ done_by: newDoneBy, updated_at: new Date().toISOString() })
    .eq('id', itemId);
  if (error) throw error;
  return newDoneBy;
}

// ── Lifestyle todos ───────────────────────────────────────────────────────────

export async function shareLifestyleTodo(todo, sharedWithUserIds) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const allowed = await filterByAccess(sharedWithUserIds, 'tasks');
  const { error } = await supabase.from('shared_lifestyle_todos').upsert({
    id:          todo.id,
    owner_id:    uid,
    shared_with: allowed,
    title:       todo.title,
    done_by:     [],
    updated_at:  new Date().toISOString(),
  }, { onConflict: 'id' });
  if (error) throw error;
}

export async function unshareLifestyleTodo(todoId) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('shared_lifestyle_todos').delete().eq('id', todoId).eq('owner_id', uid);
  if (error) throw error;
}

export async function loadSharedWithMeLifestyleTodos() {
  const uid = await myUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('shared_lifestyle_todos')
    .select('*')
    .contains('shared_with', [uid]);
  if (error) return [];
  return data ?? [];
}

export async function toggleSharedLifestyleTodoDone(todoId, currentDoneBy) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const newDoneBy = Array.isArray(currentDoneBy) && currentDoneBy.includes(uid)
    ? currentDoneBy.filter(id => id !== uid)
    : [...(currentDoneBy || []), uid];
  const { error } = await supabase.from('shared_lifestyle_todos')
    .update({ done_by: newDoneBy, updated_at: new Date().toISOString() })
    .eq('id', todoId);
  if (error) throw error;
  return newDoneBy;
}

// ── Shopping lists ────────────────────────────────────────────────────────────

export async function shareMyShoppingList(items, sharedWithUserIds) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const allowed = await filterByAccess(sharedWithUserIds, 'shopping');
  const { data: existing } = await supabase
    .from('shared_shopping_lists')
    .select('id')
    .eq('owner_id', uid)
    .maybeSingle();
  if (existing) {
    const { error } = await supabase.from('shared_shopping_lists')
      .update({ items, shared_with: allowed, updated_at: new Date().toISOString() })
      .eq('id', existing.id).eq('owner_id', uid);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('shared_shopping_lists')
      .insert({ owner_id: uid, shared_with: allowed, items, updated_at: new Date().toISOString() });
    if (error) throw error;
  }
}

export async function loadSharedWithMeShoppingLists() {
  const uid = await myUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('shared_shopping_lists')
    .select('*')
    .contains('shared_with', [uid]);
  if (error) return [];
  return data ?? [];
}

export async function updateSharedShoppingListItems(listId, items) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('shared_shopping_lists')
    .update({ items, updated_at: new Date().toISOString() })
    .eq('id', listId).eq('owner_id', uid);
  if (error) throw error;
}

export async function stopSharingMyShoppingList() {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  const { error } = await supabase.from('shared_shopping_lists').delete().eq('owner_id', uid);
  if (error) throw error;
}

// ── Realtime subscriptions ────────────────────────────────────────────────────

export function subscribeToPlannerItemChanges(callback) {
  return supabase.channel('shared_planner_items_rt')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_planner_items' }, callback)
    .subscribe();
}

export function subscribeToLifestyleTodoChanges(callback) {
  return supabase.channel('shared_lifestyle_todos_rt')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_lifestyle_todos' }, callback)
    .subscribe();
}

export function subscribeToShoppingListChanges(callback) {
  return supabase.channel('shared_shopping_lists_rt')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_shopping_lists' }, callback)
    .subscribe();
}
