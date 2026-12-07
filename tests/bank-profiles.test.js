import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectBankProfile, getAllBankProfiles, normalizeBankProfile } from '../js/utils/bankProfiles.js';
import { isBancardCardStatement, parseStatementWithProfile, reconcileBatch } from '../js/utils/statementParser.js';
import { createKronoRuntime } from '../mcp/storage.js';

const ACCOUNTS = [
  { id: 'acc-atlas', name: 'Banco Atlas (PYG)', type: 'FIAT_BANK', default_currency: 'PYG', archived: false, balances: { PYG: 8450000 } },
  { id: 'acc-atlas-card', name: 'Cartão Banco Atlas', type: 'CREDIT_CARD', default_currency: 'PYG', archived: false, invoice_amount: 0, balances: { PYG: 0 } },
  { id: 'acc-gnb', name: 'Banco GNB Paraguay', type: 'FIAT_BANK', default_currency: 'PYG', archived: false, balances: { PYG: 3200000 } },
  { id: 'acc-gnb-card', name: 'Tarjeta GNB Visa', type: 'CREDIT_CARD', default_currency: 'PYG', archived: false, invoice_amount: 0, balances: { PYG: 0 } }
];

test('detectBankProfile recognizes Banco Atlas, Banco GNB (account vs card) and custom profiles', () => {
  const atlasAcc = detectBankProfile(
    'BANCO ATLAS S.A.\nEXTRACTO DE CUENTA CAJA DE AHORRO\nPeriodo: 01/11/2026 al 30/11/2026',
    { fileName: 'extracto_atlas.pdf', accounts: ACCOUNTS }
  );
  assert.equal(atlasAcc.profile.id, 'banco-atlas-account');
  assert.equal(atlasAcc.suggestedAccountId, 'acc-atlas');
  assert.equal(atlasAcc.confidence, 'high');

  const gnbCard = detectBankProfile(
    'BANCO GNB PARAGUAY S.A.\nESTADO DE CUENTA TARJETA DE CREDITO VISA\nLimite de Credito: 15.000.000',
    { fileName: 'fatura_gnb.pdf', accounts: ACCOUNTS }
  );
  assert.equal(gnbCard.profile.id, 'banco-gnb-card');
  assert.equal(gnbCard.suggestedAccountId, 'acc-gnb-card');

  const customContinental = normalizeBankProfile({
    name: 'Banco Continental PY',
    matchKeywords: 'banco continental, continental s.a',
    defaultAccountId: 'acc-gnb',
    defaultCurrency: 'PYG',
    statementKind: 'BANK_ACCOUNT'
  });
  const all = getAllBankProfiles([customContinental]);
  assert.equal(all[0].id, customContinental.id);

  const detectedCustom = detectBankProfile(
    'BANCO CONTINENTAL S.A.E.C.A.\nEXTRACTO DE CUENTA CORRIENTE\n01/12/2026 Compra POS 120.000',
    { customProfiles: [customContinental], accounts: ACCOUNTS }
  );
  assert.equal(detectedCustom.profile.id, customContinental.id);
  assert.equal(detectedCustom.suggestedAccountId, 'acc-gnb');
});

test('parseStatementWithProfile parses Banco Atlas & GNB PDF rows using running-balance delta and reconciles hidden fees', async () => {
  const atlasPdfText = [
    'BANCO ATLAS S.A. - EXTRACTO DE CUENTA EN GUARANIES',
    'Periodo: 01/12/2026 - 31/12/2026',
    'SALDO ANTERIOR 5.000.000',
    '05/12/2026\tCOMPRA POS SUPERMERCADO STOCK\t150.000\t4.850.000',
    '06/12/2026\tTRANSF SIPAP RECIBIDA CLIENTE\t1.000.000\t5.850.000',
    '07/12/2026\tMANTENIMIENTO DE CUENTA MENSUAL\t35.000\t5.815.000',
    'SALDO ACTUAL 5.815.000'
  ].join('\n');

  const parsed = parseStatementWithProfile(atlasPdfText, { accounts: ACCOUNTS, fileName: 'atlas_dic.pdf' });
  assert.equal(parsed.format, 'pdf_text');
  assert.equal(parsed.detectedProfile.id, 'banco-atlas-account');
  assert.equal(parsed.items.length, 3);

  assert.equal(parsed.items[0].tx_type, 'EXPENSE');
  assert.equal(parsed.items[0].amount, 150000);
  assert.equal(parsed.items[1].tx_type, 'INCOME');
  assert.equal(parsed.items[1].amount, 1000000);
  assert.equal(parsed.items[2].tx_type, 'EXPENSE');
  assert.equal(parsed.items[2].amount, 35000);
  assert.equal(parsed.items[2].isFee, true);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-bank-profile-'));
  const dataFile = path.join(dir, 'krono-data.json');
  try {
    const rt = await createKronoRuntime({ dataFile, offline: true });
    const atlas = await rt.write(({ store }) =>
      store.addAccount({ name: 'Banco Atlas (PYG)', type: 'FIAT_BANK', default_currency: 'PYG', initial_balance: 5000000 })
    );
    // Simulate existing Google Pay entry matching 150.000 Stock on 05/12/2026
    await rt.write(({ store }) =>
      store.addTransaction({
        tx_type: 'EXPENSE',
        account_from_id: atlas.id,
        asset_from: 'PYG',
        amount_from: 150000,
        note: 'Supermercado Stock',
        tx_date: '2026-12-05T15:00:00Z',
        source: 'macrodroid',
        tags: ['#gpay']
      })
    );

    const dry = await rt.read(({ store }) => reconcileBatch(store, parsed.items, { accountId: atlas.id, dryRun: true }));
    assert.equal(dry.duplicateCount, 1);
    assert.equal(dry.newCount, 2);
    assert.equal(dry.feeCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseStatementWithProfile handles PDF column X-coordinates and Spanish card invoice lines', () => {
  const structuredLines = [
    {
      text: 'Fecha\tConcepto\tDebito\tCredito\tSaldo',
      cells: [
        { text: 'Fecha', x: 30, width: 30 },
        { text: 'Concepto', x: 90, width: 60 },
        { text: 'Debito', x: 280, width: 40 },
        { text: 'Credito', x: 360, width: 45 },
        { text: 'Saldo', x: 450, width: 40 }
      ]
    },
    {
      text: '05 DIC 2026\tCAFETERIA JUAN VALDEZ\t45.000\t1.955.000',
      cells: [
        { text: '05 DIC 2026', x: 30, width: 55 },
        { text: 'CAFETERIA JUAN VALDEZ', x: 90, width: 120 },
        { text: '45.000', x: 282, width: 35 },
        { text: '1.955.000', x: 448, width: 50 }
      ]
    },
    {
      text: '06 DIC 2026\tDEPOSITO EN EFECTIVO\t500.000\t2.455.000',
      cells: [
        { text: '06 DIC 2026', x: 30, width: 55 },
        { text: 'DEPOSITO EN EFECTIVO', x: 90, width: 120 },
        { text: '500.000', x: 362, width: 40 },
        { text: '2.455.000', x: 448, width: 50 }
      ]
    }
  ];
  const gnbText = 'BANCO GNB PARAGUAY S.A.\nEXTRACTO DE CUENTA\n' + structuredLines.map(l => l.text).join('\n');
  const gnbParsed = parseStatementWithProfile(gnbText, { structuredLines, accounts: ACCOUNTS });
  assert.equal(gnbParsed.detectedProfile.id, 'banco-gnb-account');
  assert.equal(gnbParsed.items.length, 2);
  assert.equal(gnbParsed.items[0].tx_type, 'EXPENSE');
  assert.equal(gnbParsed.items[0].amount, 45000);
  assert.equal(new Date(gnbParsed.items[0].tx_date).getMonth(), 11); // December (0-indexed)
  assert.equal(gnbParsed.items[1].tx_type, 'INCOME');
  assert.equal(gnbParsed.items[1].amount, 500000);

  const cardText = [
    'BANCO GNB PARAGUAY - TARJETA DE CREDITO VISA',
    'SALDO ANTERIOR 200.000',
    '02/12/2026 SU PAGO EN EFECTIVO 200.000',
    '04/12/2026 FARMACIA PUNTO FARMA 85.000',
    '06/12/2026 SEGURO TARJETA 18.000',
    'PAGO MINIMO 50.000'
  ].join('\n');
  const cardParsed = parseStatementWithProfile(cardText, { accounts: ACCOUNTS });
  assert.equal(cardParsed.detectedProfile.id, 'banco-gnb-card');
  assert.equal(cardParsed.items.length, 2);
  assert.equal(cardParsed.items[0].note, 'FARMACIA PUNTO FARMA');
  assert.equal(cardParsed.items[0].tx_type, 'EXPENSE');
  assert.equal(cardParsed.items[0].amount, 85000);
  assert.equal(cardParsed.items[1].isFee, true);
  assert.equal(cardParsed.items[1].amount, 18000);
});

test('parses real Banco Atlas VISA CLASICA SOL Bancard statement even without logo text', () => {
  const atlasPdfText = [
    'TARJETA\t4043 8400 0000 0001\tVISA CLASICA SOL',
    'VENCIMIENTO\tDiciembre/2026\tRESUMEN ESTADO FINANCIERO',
    '1 2 3 4 5\tDeuda Anterior\t1.417.256',
    '6 7 8 9 10 11 12\t(-) Pagos\t-600.000',
    'LINEA DE CREDITO\t10.200.000\t(=) DEUDA TOTAL\t2.310.800',
    'FEC. OPERACION\tFEC. PROCESO\tN° CUPON\tDETALLE\tFIN.\tI.V.A.\tMONTO',
    'PAGOS',
    '05/11/26\t05/11/26\t25003\tSU PAGO, GRACIAS.\t-600.000',
    'COMPRAS EN PARAGUAY',
    '05/10/26\t23/10/26\t5760183222\tTIMIO TPAGO\t02/02\tNO\t88.815',
    '05/10/26\t23/10/26\t5760183222\tINTERES CUOTA\t02/02\tNO\t10%\t1.316',
    '24/10/26\t26/10/26\t5809139522\tSIDNEY\t23.000',
    '29/10/26\t29/10/26\t5822266739\tPETROBRAS ARUANA\t350.000',
    '29/10/26\t29/10/26\t5822520281\tPETROBRAS SDG\t6.000',
    '29/10/26\t29/10/26\t5823252147\tFARMA 7\t44.000',
    '13/11/26\t13/11/26\t5866521595\tCOMERCIAL TRES HERMANOS S.R.L.\t1.000.000',
    '13/11/26\t13/11/26\t23001\tREINT SUPERMERCADO\t-105.000',
    '13/11/26\t16/11/26\t3207732\tPANADERIA SIDNEY\t33.000',
    'CARGOS',
    '23/11/26\t23/11/26\t63002\tMantenim.Mensual\tNO\t10%\t15.000',
    '23/11/26\t23/11/26\t4002\tSeg.de canc.Deuda\tNO\t10%\t8.066'
  ].join('\n');

  const res = parseStatementWithProfile(atlasPdfText, { accounts: ACCOUNTS });
  assert.equal(res.detectedProfile.id, 'banco-atlas-card');
  assert.equal(res.suggestedAccountId, 'acc-atlas-card');
  assert.equal(res.items.length, 11);

  const timio = res.items[0];
  assert.equal(timio.note, 'TIMIO TPAGO (02/02)');
  assert.equal(timio.amount, 88815);
  assert.equal(timio.tx_type, 'EXPENSE');
  assert.equal(new Date(timio.tx_date).getMonth(), 9); // October processing date (23/10/26)

  const interes = res.items[1];
  assert.equal(interes.note, 'INTERES CUOTA (02/02)');
  assert.equal(interes.amount, 1316);
  assert.equal(interes.isFee, true);

  const reint = res.items.find(x => x.note.includes('REINT SUPERMERCADO'));
  assert.equal(reint.tx_type, 'INCOME');
  assert.equal(reint.amount, 105000);
  assert.ok(reint.tags.includes('#reintegro'));

  const charges = res.items.filter(x => x.isFee);
  assert.equal(charges.length, 3); // INTERES CUOTA + Mantenim.Mensual + Seg.de canc.Deuda
  assert.equal(res.items[9].note, 'Mantenim.Mensual');
  assert.equal(res.items[10].note, 'Seg.de canc.Deuda');
});

test('parses real Banco GNB MASTERCARD CLASICA Bancard statement with 2-line foreign rows and installments', () => {
  const gnbPdfText = [
    'PUNTOS REWARDS\tSaldo de Puntos\t1.141,43',
    'TARJETA\t5177 8900 0000 0002\tMASTERCARD CLASICA',
    'RESUMEN ESTADO FINANCIERO\tDEUDA TOTAL\t5.632.520',
    'FEC. OPERACION\tFEC. PROCESO\tN° CUPON\tDETALLE\tFIN.\tI.V.A.\tMONTO',
    'COMPRA LOCAL',
    '28/03/26\t27/10/26\t5261311092\tCASA NISSEI-HIJAZI\t08/12\tNO\t126.677',
    '28/03/26\t27/10/26\t5260715054\tCELL SHOP INFANTIL\t08/12\tNO\t344.713',
    '05/10/26\t27/10/26\t5760170131\tTIMIOPAY03\t02/02\tNO\t88.825',
    '05/10/26\t27/10/26\t5760170131\tINTERES CUOTA\t02/02\tNO\t10%\t1.317',
    '27/10/26\t27/10/26\t5816059173\tNANDUTI RESTAURANT\t86.000',
    '28/10/26\t28/10/26\t5820051813\tFCIA.PUNTO FARMA-P173\t612.600',
    '01/11/26\t02/11/26\t901846\tGMAX SUPERMERCADO\t134.313',
    '01/11/26\t02/11/26\t5831554596\tSUP.LIDER\t20.315',
    '04/11/26\t04/11/26\t5841185600\tCOMERCIAL TRES HERMANOS S.R.L.\t80.700',
    '06/11/26\t09/11/26\t117223\tBR HERNANDARIAS\t300.000',
    '11/11/26\t11/11/26\t5860998568\tAUTOSERV.FRANCO-NE II\t21.000',
    '17/11/26\t17/11/26\t5877426576\tFCIA.PUNTO FARMA-P173\t194.200',
    '21/11/26\t23/11/26\t5887631406\tSIDNEY\t5.000',
    'COMPRA EN EL EXTERIOR',
    '02/11/26\t02/11/26\t1101583\tGOOGLE *Monster Hunter',
    'LOC.: MOUNTAIN VIEW\tLIQ.MARCA GS:\t5000,00\tCOTIZ.:\t6.020,00\t5.117',
    '02/11/26\t02/11/26\t1101583\tIVA LEY 6380-S.DIGITAL\tNO\t512',
    '02/11/26\t02/11/26\t28001\tCompras Exterior\tNO\t10%\t51',
    '16/11/26\t17/11/26\t101757\tGOOGLE *GOOGLE*ONE 01M',
    'LOC.: MOUNTAIN VIEW\tLIQ.MARCA GS:\t150000,00\tCOTIZ.:\t6.320,00\t152.564',
    '17/11/26\t17/11/26\t28001\tCompras Exterior\tNO\t10%\t1.525',
    'PAGOS',
    '05/11/26\t05/11/26\t25003\tSU PAGO, GRACIAS.\t-1.000.000',
    'CARGOS',
    '25/11/26\t25/11/26\t17002\tMantenim.Mensual\tNO\t10%\t15.000',
    '25/11/26\t25/11/26\t4002\tSeg.de canc.Deuda\tNO\t10%\t19.770'
  ].join('\n');

  const res = parseStatementWithProfile(gnbPdfText, { accounts: ACCOUNTS });
  assert.equal(res.detectedProfile.id, 'banco-gnb-card');
  assert.equal(res.suggestedAccountId, 'acc-gnb-card');
  assert.equal(res.items.length, 20);

  const nissei = res.items[0];
  assert.equal(nissei.note, 'CASA NISSEI-HIJAZI (08/12)');
  assert.equal(nissei.amount, 126677);
  assert.equal(new Date(nissei.tx_date).getMonth(), 9); // Oct (27/10/26) instead of March!

  const monster = res.items.find(x => x.note.includes('Monster Hunter'));
  assert.equal(monster.amount, 5117);
  assert.equal(monster.tx_type, 'EXPENSE');

  const googleOne = res.items.find(x => x.note.includes('GOOGLE*ONE'));
  assert.equal(googleOne.amount, 152564);

  const ivaLey = res.items.find(x => x.note.includes('IVA LEY 6380'));
  assert.equal(ivaLey.amount, 512);
  assert.equal(ivaLey.isFee, true);

  const exteriorFees = res.items.filter(x => x.note === 'Compras Exterior');
  assert.equal(exteriorFees.length, 2);
  assert.equal(exteriorFees[0].amount, 51);
  assert.equal(exteriorFees[0].isFee, true);
  assert.equal(exteriorFees[1].amount, 1525);
});

test('parses Banco GNB Cuenta Corriente multi-column PDF (inline structured + plain text)', () => {
  const expected = [
    ['INCOME', 3500000, 'Pagos — Sueldo'],
    ['EXPENSE', 25000, 'Pago QR SPI Enviado'],
    ['EXPENSE', 1000000, 'Banca Movil- Pago Tarj.Créd'],
    ['EXPENSE', 2475000, 'Transferencia enviada SPI'],
    ['INCOME', 494000, 'Dep.Efectivo-GNB Easy Cash'],
    ['INCOME', 25000, 'Dep.Efectivo-GNB Easy Cash'],
    ['EXPENSE', 519000, 'Transferencia enviada SPI']
  ];

  // 1. Plain-text representation (without structured cell coordinates)
  const plainText = [
    'Mcal. López esquina Torreani Viera.\tEstado de Cuenta:\tCuenta Corriente Payroll',
    'www.bancognb.com.py\tMes:\tNoviembre/2026',
    '01/11/26\t30/11/26',
    'Línea de sobregiro:\t200.000\tTAN:->\t0,00',
    'MOVIMIENTOS DE CUENTA',
    'Descripción de la Transacción\tReferencia\tDébitos\tCréditos\tSaldo Diario',
    'Saldo Anterior\t0',
    '5/11\t5/11\tPagos\tSueldo\t0,00\t3.500.000\t3.500.000',
    '5/11\t5/11\tPago QR SPI Enviado\t25.000\t0,00\t3.475.000',
    '5/11\t5/11\tBanca Movil- Pago Tarj.Créd\t9000000001\t1.000.000\t0,00\t2.475.000',
    '5/11\t5/11\tTransferencia enviada SPI\t2.475.000\t0,00\t0',
    '21/11\t23/11\tDep.Efectivo-GNB Easy Cash\t900001\t0,00\t494.000\t494.000',
    '21/11\t23/11\tDep.Efectivo-GNB Easy Cash\t900002\t0,00\t25.000\t519.000',
    '22/11\t23/11\tTransferencia enviada SPI\t519.000\t0,00\t0',
    'DB:\t4\tCR:\t3\t0\t4.019.000\t4.019.000\t0'
  ].join('\n');

  const plainRes = parseStatementWithProfile(plainText, { accounts: ACCOUNTS, fileName: 'Extracto_00000000001_2026-11.pdf' });
  assert.equal(plainRes.detectedProfile.id, 'banco-gnb-account');
  assert.equal(plainRes.suggestedAccountId, 'acc-gnb');
  assert.equal(plainRes.items.length, 7);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(plainRes.items[i].tx_type, expected[i][0]);
    assert.equal(plainRes.items[i].amount, expected[i][1]);
  }

  // 2. Structured cell coordinates for synthetic multi-column GNB statement
  const structuredLines = [
    { text: '01/11/26\t30/11/26', cells: [{ text: '01/11/26', x: 52, width: 32 }, { text: '30/11/26', x: 116, width: 32 }] },
    {
      text: 'Descripción de la Transacción\tReferencia\tDébitos\tCréditos\tSaldo Diario',
      cells: [
        { text: 'Descripción de la Transacción', x: 100, width: 110 },
        { text: 'Referencia', x: 262, width: 38 },
        { text: 'Débitos', x: 366, width: 28 },
        { text: 'Créditos', x: 445, width: 30 },
        { text: 'Saldo Diario', x: 523, width: 44 }
      ]
    },
    { text: 'Saldo Anterior\t0', cells: [{ text: 'Saldo Anterior', x: 431, width: 52 }, { text: '0', x: 585, width: 6 }] },
    {
      text: '5/11\t5/11\tPagos\tSueldo\t0,00\t3.500.000\t3.500.000',
      cells: [
        { text: '5/11', x: 35, width: 16 }, { text: '5/11', x: 67, width: 16 },
        { text: 'Pagos', x: 91, width: 24 }, { text: 'Sueldo', x: 225, width: 26 },
        { text: '0,00', x: 403, width: 16 }, { text: '3.500.000', x: 464, width: 36 }, { text: '3.500.000', x: 553, width: 36 }
      ]
    },
    {
      text: '5/11\t5/11\tPago QR SPI Enviado\t25.000\t0,00\t3.475.000',
      cells: [
        { text: '5/11', x: 35, width: 16 }, { text: '5/11', x: 67, width: 16 },
        { text: 'Pago QR SPI Enviado', x: 91, width: 80 },
        { text: '25.000', x: 395, width: 24 }, { text: '0,00', x: 484, width: 16 }, { text: '3.475.000', x: 553, width: 36 }
      ]
    },
    {
      text: '5/11\t5/11\tBanca Movil- Pago Tarj.Créd\t9000000001\t1.000.000\t0,00\t2.475.000',
      cells: [
        { text: '5/11', x: 35, width: 16 }, { text: '5/11', x: 67, width: 16 },
        { text: 'Banca Movil- Pago Tarj.Créd', x: 91, width: 102 }, { text: '9000000001', x: 225, width: 42 },
        { text: '1.000.000', x: 383, width: 36 }, { text: '0,00', x: 484, width: 16 }, { text: '2.475.000', x: 553, width: 36 }
      ]
    },
    {
      text: '5/11\t5/11\tTransferencia enviada SPI\t2.475.000\t0,00\t0',
      cells: [
        { text: '5/11', x: 35, width: 16 }, { text: '5/11', x: 67, width: 16 },
        { text: 'Transferencia enviada SPI', x: 91, width: 96 },
        { text: '2.475.000', x: 383, width: 36 }, { text: '0,00', x: 484, width: 16 }, { text: '0', x: 585, width: 6 }
      ]
    },
    {
      text: '21/11\t23/11\tDep.Efectivo-GNB Easy Cash\t900001\t0,00\t494.000\t494.000',
      cells: [
        { text: '21/11', x: 33, width: 20 }, { text: '23/11', x: 65, width: 20 },
        { text: 'Dep.Efectivo-GNB Easy Cash', x: 91, width: 106 }, { text: '900001', x: 225, width: 28 },
        { text: '0,00', x: 403, width: 16 }, { text: '494.000', x: 471, width: 28 }, { text: '494.000', x: 560, width: 28 }
      ]
    },
    {
      text: '21/11\t23/11\tDep.Efectivo-GNB Easy Cash\t900002\t0,00\t25.000\t519.000',
      cells: [
        { text: '21/11', x: 33, width: 20 }, { text: '23/11', x: 65, width: 20 },
        { text: 'Dep.Efectivo-GNB Easy Cash', x: 91, width: 106 }, { text: '900002', x: 225, width: 28 },
        { text: '0,00', x: 403, width: 16 }, { text: '25.000', x: 476, width: 24 }, { text: '519.000', x: 560, width: 28 }
      ]
    },
    {
      text: '22/11\t23/11\tTransferencia enviada SPI\t519.000\t0,00\t0',
      cells: [
        { text: '22/11', x: 33, width: 20 }, { text: '23/11', x: 65, width: 20 },
        { text: 'Transferencia enviada SPI', x: 91, width: 96 },
        { text: '519.000', x: 390, width: 28 }, { text: '0,00', x: 484, width: 16 }, { text: '0', x: 585, width: 6 }
      ]
    },
    { text: 'DB:\t4\tCR:\t3\t0\t4.019.000\t4.019.000\t0', cells: [{ text: 'DB:', x: 48, width: 14 }, { text: '4.019.000', x: 383, width: 36 }] }
  ];

  const structRes = parseStatementWithProfile(plainText, {
    structuredLines,
    accounts: ACCOUNTS,
    fileName: 'Extracto_00000000001_2026-11.pdf'
  });
  assert.equal(structRes.detectedProfile.id, 'banco-gnb-account');
  assert.equal(structRes.suggestedAccountId, 'acc-gnb');
  assert.equal(structRes.items.length, 7);

  let totalDebit = 0;
  let totalCredit = 0;
  for (let i = 0; i < expected.length; i++) {
    assert.equal(structRes.items[i].tx_type, expected[i][0]);
    assert.equal(structRes.items[i].amount, expected[i][1]);
    assert.equal(structRes.items[i].note, expected[i][2]);
    if (structRes.items[i].tx_type === 'EXPENSE') totalDebit += structRes.items[i].amount;
    else totalCredit += structRes.items[i].amount;
  }
  assert.equal(totalDebit, 4019000);
  assert.equal(totalCredit, 4019000);
});

test('parser security and accuracy guards (no BRL on Real, pre-table Saldo, installment external_id, ReDoS bound, explicit accountId)', () => {
  // 1. Merchant named "SUPERMERCADO REAL" on PYG statement stays PYG (not BRL)
  const realMerchant = parseStatementWithProfile([
    'BANCO ATLAS S.A. - EXTRACTO DE CUENTA EN GUARANIES',
    'SALDO ANTERIOR 1.000.000',
    '10/11/2026 SUPERMERCADO REAL 150.000 850.000'
  ].join('\n'), { accounts: ACCOUNTS });
  assert.equal(realMerchant.items.length, 1);
  assert.equal(realMerchant.items[0].currency, 'PYG');
  assert.equal(realMerchant.items[0].tx_type, 'EXPENSE');

  // 2. "Saldo Anterior" cell row before column header never locks out Débito/Crédito columns
  const preSaldoLines = [
    { text: 'Saldo Anterior\t500.000', cells: [{ text: 'Saldo Anterior', x: 100, width: 60 }, { text: '500.000', x: 450, width: 40 }] },
    {
      text: 'Fecha\tDescripción\tDébito\tCrédito\tSaldo',
      cells: [
        { text: 'Fecha', x: 30, width: 30 },
        { text: 'Descripción', x: 90, width: 60 },
        { text: 'Débito', x: 280, width: 40 },
        { text: 'Crédito', x: 360, width: 40 },
        { text: 'Saldo', x: 450, width: 40 }
      ]
    },
    {
      text: '12/11/2026\tCompra Farmacia\t80.000\t420.000',
      cells: [
        { text: '12/11/2026', x: 30, width: 50 },
        { text: 'Compra Farmacia', x: 90, width: 80 },
        { text: '80.000', x: 282, width: 35 },
        { text: '420.000', x: 450, width: 40 }
      ]
    }
  ];
  const preSaldoParsed = parseStatementWithProfile(preSaldoLines.map(l => l.text).join('\n'), { structuredLines: preSaldoLines, accounts: ACCOUNTS });
  assert.equal(preSaldoParsed.items.length, 1);
  assert.equal(preSaldoParsed.items[0].amount, 80000);
  assert.equal(preSaldoParsed.items[0].tx_type, 'EXPENSE');

  // 3. Bancard installments 01/12 and 02/12 get distinct external_id values
  const inst1 = parseStatementWithProfile([
    'TARJETA\t5177 8900 0000 0002\tMASTERCARD CLASICA',
    'FEC. OPERACION\tFEC. PROCESO\tN° CUPON\tDETALLE\tFIN.\tI.V.A.\tMONTO',
    '28/03/26\t27/09/26\t5261311092\tCASA NISSEI\t01/12\tNO\t126.677'
  ].join('\n'), { accounts: ACCOUNTS });
  const inst2 = parseStatementWithProfile([
    'TARJETA\t5177 8900 0000 0002\tMASTERCARD CLASICA',
    'FEC. OPERACION\tFEC. PROCESO\tN° CUPON\tDETALLE\tFIN.\tI.V.A.\tMONTO',
    '28/03/26\t27/10/26\t5261311092\tCASA NISSEI\t02/12\tNO\t126.677'
  ].join('\n'), { accounts: ACCOUNTS });
  assert.notEqual(inst1.items[0].external_id, inst2.items[0].external_id);

  // 4. ReDoS guard: 30k repeated newline+space input finishes under 50ms
  const start = performance.now();
  assert.equal(isBancardCardStatement('\n '.repeat(30000) + 'x'), false);
  assert.ok(performance.now() - start < 50);

  // 5. Explicit nonexistent accountId throws instead of falling back to another account
  assert.throws(
    () => reconcileBatch({ accounts: ACCOUNTS, transactions: [], categories: [] }, inst1.items, { accountId: 'acc-does-not-exist' }),
    /Conta ativa não encontrada/
  );
});
