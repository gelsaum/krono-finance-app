import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeRevision,
  listDailyBackups,
  resolveBackupDir,
  createKronoRuntime,
  readStateFile,
  withFileLock,
  writeStateFileAtomic
} from '../mcp/storage.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'krono-storage-test-'));
}

test('computeRevision ignores volatile exportedAt and key order', () => {
  const a = { version: '1.5', exportedAt: '2026-01-01T00:00:00Z', accounts: [], transactions: [], settings: { baseCurrency: 'PYG' } };
  const b = { settings: { baseCurrency: 'PYG' }, transactions: [], accounts: [], version: '1.5', exportedAt: '2026-12-06T12:00:00Z' };
  assert.equal(computeRevision(a), computeRevision(b));
});

test('readStateFile handles missing file and rejects corrupted or invalid schema', async () => {
  const dir = makeTempDir();
  try {
    const file = path.join(dir, 'krono-data.json');
    const missing = readStateFile(file);
    assert.equal(missing.exists, false);
    assert.equal(missing.state, null);

    fs.writeFileSync(file, '{invalid-json', 'utf8');
    assert.throws(() => readStateFile(file), /JSON inválido/);

    fs.writeFileSync(file, JSON.stringify({ accounts: {}, transactions: [] }), 'utf8');
    assert.throws(() => readStateFile(file), /inválido pelo schema/);

    await assert.rejects(() => writeStateFileAtomic(file, { accounts: null, transactions: [] }), /validateBackup/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('withFileLock serializes concurrent access and cleans up stale locks', async () => {
  const dir = makeTempDir();
  try {
    const file = path.join(dir, 'krono-data.json');
    const lockFile = `${file}.lock`;

    // Stale lock older than staleMs should be reclaimed automatically
    fs.writeFileSync(lockFile, '{"pid":999999}', 'utf8');
    const oldTime = new Date(Date.now() - 20_000);
    fs.utimesSync(lockFile, oldTime, oldTime);

    const events = [];
    await Promise.all([
      withFileLock(file, async () => {
        events.push('start-1');
        await new Promise(r => setTimeout(r, 40));
        events.push('end-1');
      }, { staleMs: 500 }),
      withFileLock(file, async () => {
        events.push('start-2');
        await new Promise(r => setTimeout(r, 10));
        events.push('end-2');
      }, { staleMs: 500 })
    ]);

    assert.equal(fs.existsSync(lockFile), false);
    assert.ok(
      (events[0] === 'start-1' && events[1] === 'end-1') ||
      (events[0] === 'start-2' && events[1] === 'end-2')
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two runtimes sharing one disk file stay synchronized and roll back failed writes', async () => {
  const dir = makeTempDir();
  try {
    const file = path.join(dir, 'shared.json');
    const rtA = await createKronoRuntime({ dataFile: file, offline: true });
    const rtB = await createKronoRuntime({ dataFile: file, offline: true });

    const createdAcc = await rtA.write(({ store }) => {
      return store.addAccount({ name: 'Banco Atlas', type: 'FIAT_BANK', default_currency: 'PYG', initial_balance: 500000 });
    });

    await rtA.write(({ store }) => {
      store.addTransaction({
        tx_type: 'EXPENSE',
        account_from_id: createdAcc.id,
        asset_from: 'PYG',
        amount_from: 100000,
        note: 'Mercado'
      });
    });

    const fromB = await rtB.read(({ store }) => {
      const acc = store.accounts.find(a => a.id === createdAcc.id);
      return { balance: acc.balances.PYG, txCount: store.transactions.length };
    });

    assert.equal(fromB.balance, 400000);
    assert.equal(fromB.txCount, 1);

    // Failed write must roll back both memory and disk
    await assert.rejects(() => rtA.write(({ store }) => {
      store.addTransaction({
        tx_type: 'EXPENSE',
        account_from_id: createdAcc.id,
        asset_from: 'PYG',
        amount_from: 50000
      });
      throw new Error('Falha simulada após mutação');
    }), /Falha simulada/);

    const afterRollback = await rtB.read(({ store }) => ({
      balance: store.accounts.find(a => a.id === createdAcc.id).balances.PYG,
      txCount: store.transactions.length
    }));
    assert.equal(afterRollback.balance, 400000);
    assert.equal(afterRollback.txCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('daily backup restores all currencies, obligations and records into an empty vault', async t => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source', 'state.json');
  const dest = path.join(dir, 'restored', 'state.json');
  const state = {
    version: '1.9.1', settings: { baseCurrency: 'PYG' },
    accounts: [{ id: 'a', name: 'Conta', type: 'FIAT_BANK', default_currency: 'PYG',
      balances: { PYG: 90000, BRL: 30.75, USD: 12.04 } }],
    transactions: [{ id: 't', tx_type: 'EXPENSE', account_from_id: 'a',
      amount_from: 10000, asset_from: 'PYG', tx_date: '2026-12-01T10:00:00Z' }],
    fixedExpenses: [{ id: 'f', name: 'Água', paid: false, amount: 25000, currency: 'PYG', due_day: 10 }]
  };
  const original = await writeStateFileAtomic(source, state);
  const [daily] = listDailyBackups(source);
  assert.equal(readStateFile(dest).exists, false);
  const start = performance.now();
  const backup = readStateFile(path.join(resolveBackupDir(source), daily.fileName));
  await writeStateFileAtomic(dest, backup.state, { dailyBackup: false });
  const restored = readStateFile(dest);
  assert.deepEqual(restored.state, state);
  assert.equal(restored.revision, original.revision);
  assert.deepEqual(readStateFile(source).state, state);
  t.diagnostic('Restauração local em ms: ' + (performance.now() - start).toFixed(2));
});

test('background writes keep the server-owned activity history across runtime reloads', async t => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dataFile = path.join(dir, 'account.json');
  const history = [{ actor: { id: 'a', name: 'Ana' }, action: 'delete', id: 'test' }];
  await writeStateFileAtomic(dataFile, { accounts: [], transactions: [], settings: { baseCurrency: 'PYG' }, activityLog: history });
  const rt = await createKronoRuntime({ dataFile, offline: true });
  await rt.write(({ store }) => store.evaluateNotifications(new Date()));
  assert.deepEqual(readStateFile(dataFile).state.activityLog, history);
});
