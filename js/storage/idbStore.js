import { storagePrefix } from './space.js';
/* ==========================================================================
   INDEXEDDB PERSISTENCE LAYER (STATE & LOCAL BACKUPS)
   ========================================================================== */

const DB_NAME = storagePrefix + 'krono_db';
const DB_VERSION = 1;
const STORE_STATE = 'state';
const STORE_BACKUPS = 'backups';

let dbPromise = null;

export function isIdbAvailable() {
  return typeof indexedDB !== 'undefined';
}

function openDb() {
  if (!isIdbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function idbGetState() {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_STATE, 'readonly');
    const req = tx.objectStore(STORE_STATE).get('krono_state_v2');
    req.onsuccess = () => resolve(req.result?.payload ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPutState(payload) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_STATE, 'readwrite');
    tx.objectStore(STORE_STATE).put({
      id: 'krono_state_v2',
      payload,
      updatedAt: new Date().toISOString()
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function idbGetBackups() {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BACKUPS, 'readonly');
    const req = tx.objectStore(STORE_BACKUPS).getAll();
    req.onsuccess = () => {
      const items = Array.isArray(req.result) ? req.result : [];
      items.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function idbReplaceBackups(list) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BACKUPS, 'readwrite');
    const store = tx.objectStore(STORE_BACKUPS);
    store.clear();
    for (const item of list) {
      if (item && item.id) store.put(item);
    }
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export async function idbPutBackup(entry, maxItems = 30) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BACKUPS, 'readwrite');
    const backups = tx.objectStore(STORE_BACKUPS);
    backups.put(entry);
    const request = backups.getAll();
    request.onsuccess = () => {
      const sorted = request.result.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      for (const item of sorted.slice(maxItems)) backups.delete(item.id);
    };
    tx.oncomplete = () => resolve(true);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}
