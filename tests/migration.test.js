import test from 'node:test';
import assert from 'node:assert/strict';
import { migrationState, migrationSummary, hasRecords } from '../js/utils/migration.js';

test('migration strips device data and summarizes actual balances without conversion', () => {
  const source = {
    settings: { baseCurrency: 'PYG', authEnabled: true, pinHash: 'a'.repeat(64), pinSalt: 'salt', privateKey: 'secret' },
    localRecoveryCopies: ['private'], activityLog: [{ actor: 'fake' }],
    accounts: [
      { id: 'a', type: 'CASH', name: 'A', default_currency: 'PYG', balances: { PYG: 200, BRL: 1.5 } },
      { id: 'b', type: 'FIAT_BANK', name: 'B', default_currency: 'PYG', balances: { PYG: -50 } }
    ], transactions: []
  };
  const data = migrationState(source);
  assert.deepEqual(Object.keys(data.settings), ['baseCurrency']);
  assert.equal(data.localRecoveryCopies, undefined);
  assert.equal(data.activityLog, undefined);
  assert.equal(source.settings.pinSalt, 'salt');
  assert.deepEqual(migrationSummary(data), {
    accounts: 2, transactions: 0, bills: 0, balances: [['BRL', 1.5], ['PYG', 150]]
  });
  assert.equal(hasRecords({ customCurrencies: [{ symbol: 'BNB' }] }), false);
  assert.equal(hasRecords({ activityLog: [{}] }), true);
  assert.throws(() => migrationState(null));
  assert.throws(() => migrationState({ ...source, accounts: [] }));
  assert.throws(() => migrationState({ ...source, transactions: [{}] }));
});
