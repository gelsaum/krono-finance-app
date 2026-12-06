import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeRevision,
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
