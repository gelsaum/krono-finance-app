import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { idbGetBackups, idbGetState, idbPutBackup, idbPutState, idbReplaceBackups, isIdbAvailable } from '../js/storage/idbStore.js';

test('IndexedDB falls back cleanly when unavailable', async () => {
  assert.equal(isIdbAvailable(), false);
  assert.equal(await idbGetState(), null);
  assert.equal(await idbPutState('snapshot'), false);
  assert.deepEqual(await idbGetBackups(), []);
  assert.equal(await idbPutBackup({ id: 'first' }), false);
  assert.equal(await idbReplaceBackups([]), false);
});

test('IndexedDB migrates legacy data, retains simultaneous backups and recovers the protected vault', async t => {
  const memory = new Map();
  globalThis.indexedDB = new IDBFactory();
  globalThis.localStorage = {
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: key => memory.delete(key)
  };
  t.after(() => {
    delete globalThis.indexedDB;
    delete globalThis.localStorage;
  });
  const { store } = await import('../js/store.js');
  store.clearAllData('PYG');
  const original = memory.get('krono_state_v2');
  const recovery = (id, at) => ({ id, at, label: id, data: original });
  const legacy = recovery('legacy', '2026-12-08T15:00:00Z');
  memory.set('krono_local_backups', JSON.stringify([legacy]));
  await store.initIndexedDB();
  assert.equal(await idbGetState(), original);
  assert.deepEqual(await idbGetBackups(), [legacy]);

  const earlier = recovery('earlier', '2026-12-09T15:00:00Z');
  const later = recovery('later', '2026-12-10T15:00:00Z');
  await Promise.all([idbPutBackup(later), idbPutBackup(earlier)]);
  assert.deepEqual(await idbGetBackups(), [later, earlier, legacy]);
  const newest = recovery('newest', '2026-12-11T15:00:00Z');
  await idbPutBackup(newest, 3);
  assert.deepEqual(await idbGetBackups(), [newest, later, earlier]);

  const protectedStore = new store.constructor();
  await protectedStore.initIndexedDB();
  await protectedStore.setPin('4826');
  assert.deepEqual(await idbGetBackups(), []);
  assert.equal(JSON.parse(await idbGetState()).__krono_encrypted__, true);
  memory.delete('krono_state_v2');
  const restarted = new store.constructor();
  await restarted.initIndexedDB();
  assert.equal(restarted.isAuthRequired(), true);
  assert.equal(await restarted.verifyPin('4826'), true);
  assert.deepEqual(restarted.getLocalBackups(), [newest, later, earlier]);
});
