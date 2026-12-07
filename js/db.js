// Stockage local (IndexedDB) : activités + paires clé/valeur (réglages, profil, objectifs, commentaires…).
const DB_NAME = 'coach-tri';
export const demoMode = new URLSearchParams(globalThis.location?.search).get('demo') === '1';
const demoValues = new Map();
const demoActivities = new Map();
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('activities', { keyPath: 'id' }).createIndex('date', 'date');
      db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const result = fn(s);
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
  }));
}

/** Clés partagées entre appareils (voir sync.js) : chaque écriture est horodatée. */
export const SYNC_KEYS = ['profile', 'goals', 'comments', 'reviews', 'overrides', 'wellness', 'garminMetrics', 'chat', 'weekPlans'];

export const kv = demoMode ? {
  get: async (key, fallback = null) => structuredClone(demoValues.get(key) ?? fallback),
  set: async (key, value) => { demoValues.set(key, structuredClone(value)); },
  del: async (key) => { demoValues.delete(key); },
} : {
  get: (key, fallback = null) => tx('kv', 'readonly', (s) => s.get(key)).then((v) => v ?? fallback),
  set: (key, value, { at } = {}) => tx('kv', 'readwrite', (s) => {
    s.put(value, key);
    if (SYNC_KEYS.includes(key)) {
      const r = s.get('syncMeta');
      r.onsuccess = () => s.put({ ...(r.result || {}), [key]: at ?? Date.now() }, 'syncMeta');
    }
  }),
  del: (key) => tx('kv', 'readwrite', (s) => { s.delete(key); }),
};

function sortedActivities(list) { return list.sort((a, b) => a.start.localeCompare(b.start)); }

export const activities = demoMode ? {
  all: async () => sortedActivities(structuredClone([...demoActivities.values()])),
  putMany: async (list) => { for (const a of list) demoActivities.set(a.id, structuredClone(a)); },
  clear: async () => { demoActivities.clear(); },
} : {
  all: () => tx('activities', 'readonly', (s) => s.getAll()).then(sortedActivities),
  putMany: (list) => tx('activities', 'readwrite', (s) => { for (const a of list) s.put(a); }),
  clear: () => tx('activities', 'readwrite', (s) => { s.clear(); }),
};

const KV_KEYS = ['settings', 'profile', 'goals', 'comments', 'reviews', 'overrides', 'wellness', 'garminMetrics', 'chat', 'weekPlans', 'lastSync'];

/** Sauvegarde complète (sans les jetons Strava). */
export async function exportAll() {
  const data = { version: 1, exportedAt: new Date().toISOString(), kv: {}, activities: await activities.all() };
  for (const k of KV_KEYS) data.kv[k] = await kv.get(k);
  return data;
}

export async function importAll(data) {
  if (!data || data.version !== 1) throw new Error('Fichier de sauvegarde non reconnu.');
  for (const k of KV_KEYS) if (data.kv?.[k] != null) await kv.set(k, data.kv[k]);
  await activities.putMany(data.activities || []);
}

export async function resetAll() {
  await activities.clear();
  for (const k of [...KV_KEYS, 'strava', 'syncMeta', 'lastDataSync']) await kv.del(k);
}
