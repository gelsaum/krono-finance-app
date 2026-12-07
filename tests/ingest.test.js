import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  isBankFeeDescription,
  parseNotificationPayload,
  parseStatementText,
  reconcileBatch
} from '../js/utils/statementParser.js';
import { createIngestMiddleware } from '../mcp/ingestServer.js';
import { createKronoRuntime } from '../mcp/storage.js';

test('parseNotificationPayload extracts Google Wallet PYG and BRL payments', () => {
  const accounts = [
    { id: 'acc-atlas', name: 'Banco Atlas (PYG)', type: 'FIAT_BANK', default_currency: 'PYG', balances: { PYG: 1000000 } },
    { id: 'acc-card', name: 'Nubank Ultravioleta', type: 'CREDIT_CARD', default_currency: 'BRL', invoice_amount: 0, balances: { BRL: 0 } }
  ];

  const gpayPyg = parseNotificationPayload({
    app: 'Google Wallet',
    title: 'Pagaste Gs. 45.000',
    text: 'Compra en Supermercado Stock con Google Pay',
    accounts
  });
  assert.equal(gpayPyg.tx_type, 'EXPENSE');
  assert.equal(gpayPyg.amount, 45000);
  assert.equal(gpayPyg.currency, 'PYG');
  assert.ok(gpayPyg.tags.includes('#gpay'));

  const gpayBrl = parseNotificationPayload({
    app: 'Carteira do Google',
    title: 'Nubank Ultravioleta',
    text: 'Você pagou R$ 89,90 em Farmacia Droga Raia',
    accounts
  });
  assert.equal(gpayBrl.amount, 89.9);
  assert.equal(gpayBrl.currency, 'BRL');
  assert.equal(gpayBrl.account_id, 'acc-card');
});

test('CSV and OFX parsers detect hidden bank/card maintenance fees and reconcile without duplicates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-ingest-test-'));
  const dataFile = path.join(dir, 'krono-data.json');

  try {
    const rt = await createKronoRuntime({ dataFile, offline: true });
    const card = await rt.write(({ store }) =>
      store.addAccount({ name: 'Cartão Atlas', type: 'CREDIT_CARD', default_currency: 'PYG', initial_balance: 0 })
    );

    // Pre-existing purchase logged via Google Pay
    await rt.write(({ store }) =>
      store.addTransaction({
        tx_type: 'EXPENSE',
        account_from_id: card.id,
        asset_from: 'PYG',
        amount_from: 145000,
        note: 'Supermercado Los Jardines',
        tx_date: '2026-12-06T12:00:00Z',
        source: 'macrodroid',
        tags: ['#gpay']
      })
    );

    const csv = [
      'Data;Descrição;Valor',
      '06/12/2026;SUPERMERCADO LOS JARDINES;-145000',
      '06/12/2026;Manutenção mensal cartão;-35000',
      '06/12/2026;Estorno taxa;-0'
    ].join('\n');

    const items = parseStatementText(csv, { defaultCurrency: 'PYG' });
    assert.equal(items.length, 2);
    assert.equal(isBankFeeDescription('Manutenção mensal cartão'), true);

    const dry = await rt.read(({ store }) =>
      reconcileBatch(store, items, { accountId: card.id, dryRun: true })
    );
    assert.equal(dry.newCount, 1);
    assert.equal(dry.duplicateCount, 1);
    assert.equal(dry.feeCount, 1);
    assert.equal(dry.toImport[0].note, 'Manutenção mensal cartão');

    const committed = await rt.write(({ store }) =>
      reconcileBatch(store, dry.toImport, { accountId: card.id, dryRun: false })
    );
    assert.equal(committed.created.length, 1);

    // OFX check
    const ofx = `
      <OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>PYG<BANKTRANLIST>
      <STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206120000<TRNAMT>-50000<FITID>FIT-999<NAME>Comisión Tarjeta
      </BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
    `;
    const ofxItems = parseStatementText(ofx, { format: 'ofx', defaultCurrency: 'PYG' });
    assert.equal(ofxItems.length, 1);
    assert.equal(ofxItems[0].external_id, 'FIT-999');
    assert.equal(ofxItems[0].isFee, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP /api/krono/ingest ingests MacroDroid webhook and deduplicates Gmail repeat', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-http-ingest-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const runtime = await createKronoRuntime({ dataFile, offline: true });
  const middleware = createIngestMiddleware({ runtime, token: 'tok-123' });
  const server = http.createServer((req, res) => middleware(req, res, () => { res.writeHead(404); res.end(); }));

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Unauthorized rejected
    const unauth = await fetch(`${baseUrl}/api/krono/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Pagaste Gs. 20.000 em Café' })
    });
    assert.equal(unauth.status, 401);

    // MacroDroid Google Wallet push succeeds
    const first = await fetch(`${baseUrl}/api/krono/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Krono-Token': 'tok-123' },
      body: JSON.stringify({
        source: 'macrodroid',
        app: 'Google Wallet',
        title: 'Pagaste Gs. 25.000',
        text: 'Compra en Biggie Express'
      })
    });
    assert.equal(first.status, 200);
    const body1 = await first.json();
    assert.equal(body1.status, 'created');

    // Same purchase arriving via Gmail later is detected as duplicate
    const second = await fetch(`${baseUrl}/api/krono/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-123' },
      body: JSON.stringify({
        source: 'gmail',
        external_id: 'gmail-msg-01',
        title: 'Comprovante de compra',
        text: 'Compra aprovada de Gs. 25.000 em Biggie Express'
      })
    });
    assert.equal(second.status, 200);
    const body2 = await second.json();
    assert.equal(body2.status, 'duplicate');
  } finally {
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
