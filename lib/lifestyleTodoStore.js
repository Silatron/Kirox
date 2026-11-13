import { loadScopedState, saveScopedState } from './storeUtils';

const KEY = 'kirox_lifestyle_todos_v1';

function uid() {
  return `lt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalize(raw) {
  return {
    id:        String(raw?.id || uid()),
    title:     String(raw?.title || '').trim(),
    done:      !!raw?.done,
    priority:  raw?.priority || 'medium',
    createdAt: raw?.createdAt || new Date().toISOString(),
    sharedWith: Array.isArray(raw?.sharedWith) ? raw.sharedWith : [],
  };
}

function unwrap(value) {
  if (Array.isArray(value)) {
    return { items: value.map(normalize), updatedAt: '' };
  }
  if (value && typeof value === 'object' && Array.isArray(value.items)) {
    return {
      items: value.items.map(normalize),
      updatedAt: String(value.updatedAt || '').trim(),
    };
  }
  return { items: [], updatedAt: '' };
}

async function read() {
  const loaded = await loadScopedState(KEY, { items: [], updatedAt: '' });
  return unwrap(loaded).items;
}

async function write(items) {
  const next = items.map(normalize);
  await saveScopedState(KEY, {
    items: next,
    updatedAt: new Date().toISOString(),
  });
  return next;
}

export const loadLifestyleTodos  = () => read();

export async function addLifestyleTodo(title, priority = 'medium') {
  const todos = await read();
  return write([...todos, normalize({ title, priority })]);
}

export async function toggleLifestyleTodo(id) {
  const todos = await read();
  return write(todos.map(t => t.id === id ? { ...t, done: !t.done } : t));
}

export async function deleteLifestyleTodo(id) {
  const todos = await read();
  return write(todos.filter(t => t.id !== id));
}

export async function updateLifestyleTodoSharing(id, sharedWith) {
  const todos = await read();
  return write(todos.map(t => t.id === id ? { ...t, sharedWith } : t));
}
