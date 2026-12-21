// The local copy of all entries: IndexedDB on disk, an array in memory.
// Deleted entries stay as tombstones so a sync never brings them back.

import { mergeEntries } from './model.js';

let db = null;
let entries = [];
const listeners = new Set();

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('gaindrain', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('entries', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run(mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entries', mode);
    const req = fn(tx.objectStore('entries'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const save = (list) => run('readwrite', (s) => list.forEach((e) => s.put(e)));
const emit = (reason) => listeners.forEach((fn) => fn(reason));

export let ready = false;

export async function load() {
  db = await openDb();
  entries = (await run('readonly', (s) => s.getAll())) ?? [];
  ready = true;
}

/** Every entry, tombstones included. */
export const all = () => entries;

/** fn(reason): 'local' for the user's own changes (these get synced), anything else otherwise. */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function insert(entry) {
  entries = [...entries, entry];
  emit('local');
  return save([entry]);
}

export function update(id, changes) {
  const prev = entries.find((e) => e.id === id);
  if (!prev) return Promise.resolve();
  const next = { ...prev, ...changes, updatedAt: Math.max(Date.now(), prev.updatedAt + 1) };
  entries = entries.map((e) => (e === prev ? next : e));
  emit('local');
  return save([next]);
}

export const remove = (id) => update(id, { deleted: true });

/** Merge entries from Drive or an import. Resolves to the number of entries that changed. */
export async function mergeIn(incoming, reason) {
  const before = new Map(entries.map((e) => [e.id, e]));
  const merged = mergeEntries(entries, incoming);
  const changed = merged.filter((e) => before.get(e.id) !== e);
  if (!changed.length) return 0;
  entries = merged;
  emit(reason);
  await save(changed);
  return changed.length;
}
