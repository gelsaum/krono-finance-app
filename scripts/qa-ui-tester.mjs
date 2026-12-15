import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { writeStateFileAtomic } from '../mcp/storage.js';
import { createSyncMiddleware } from '../mcp/syncServer.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'qa-screenshots');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function buildStressSeedState() {
  const now = Date.now();
  const period = new Date().toISOString().slice(0, 7);
  return {
    version: '1.5',
    exportedAt: new Date().toISOString(),
    customCurrencies: [],
    accounts: [
      { id: 'acc-atlas', name: 'Banco Atlas (PYG)', type: 'FIAT_BANK', default_currency: 'PYG', include_in_daily_balance: true, balances: { PYG: 8450000 } },
      { id: 'acc-itau', name: 'Itaú Unibanco', type: 'FIAT_BANK', default_currency: 'BRL', include_in_daily_balance: true, balances: { BRL: 4320.5 } },
      { id: 'acc-cash', name: 'Carteira Física (Cash)', type: 'CASH', default_currency: 'BRL', include_in_daily_balance: true, balances: { BRL: 420, USD: 250 } },
      { id: 'acc-binance', name: 'Binance Exchange', type: 'CRYPTO_WALLET', default_currency: 'USDT', include_in_daily_balance: true, balances: { USDT: 1450, BTC: 0.042, ETH: 0.85 } },
      { id: 'acc-card', name: 'Nubank Ultravioleta', type: 'CREDIT_CARD', default_currency: 'BRL', include_in_daily_balance: true, credit_limit: 15000, invoice_amount: 1480, due_day: 25, closing_day: 18, balances: { BRL: -1480 } }
    ],
    transactions: [
      {
        id: 'tx-long-1', tx_type: 'EXPENSE', account_from_id: 'acc-atlas', asset_from: 'PYG', amount_from: 1465000,
        category_id: 'cat-transport', tags: ['#carro', '#manutenção'],
        note: 'Manutenção Premio CC F181, Imperio Diesel (OS 442)',
        base_currency: 'PYG', base_currency_value: 1465000, tx_date: new Date(now - 3600000).toISOString(), sync_status: 'SYNCED'
      },
      {
        id: 'tx-vpn-btc', tx_type: 'EXPENSE', account_from_id: 'acc-binance', asset_from: 'BTC', amount_from: 0.0012,
        category_id: 'cat-subs', tags: ['#vpn', '#cripto'],
        note: 'Assinatura VPN Proton (Lightning)',
        base_currency: 'PYG', base_currency_value: 350749, exchange_rate_snapshot: '1 BTC = $64,250 USD (@ 7850 PYG)',
        tx_date: new Date(now - 7200000).toISOString(), sync_status: 'SYNCED'
      },
      {
        id: 'tx-swap-1', tx_type: 'SWAP', account_from_id: 'acc-cash', account_to_id: 'acc-binance',
        asset_from: 'USD', amount_from: 200, asset_to: 'USDT', amount_to: 199.5, fee_amount: 0.5,
        category_id: null, tags: ['#swap', '#binance'], note: 'Depósito e Swap P2P em USDT',
        base_currency: 'PYG', base_currency_value: 1269739, exchange_rate_snapshot: '1 USD = 5.65 BRL (Fee 0.50 USDT)',
        tx_date: new Date(now - 86400000).toISOString(), sync_status: 'SYNCED'
      },
      {
        id: 'tx-mercado', tx_type: 'EXPENSE', account_from_id: 'acc-atlas', asset_from: 'PYG', amount_from: 145000,
        category_id: 'cat-food', tags: ['#mercado', '#asuncion'], note: 'Supermercado Los Jardines',
        base_currency: 'PYG', base_currency_value: 145000, exchange_rate_snapshot: '1 USD = 7850 PYG',
        tx_date: new Date(now - 172800000).toISOString(), sync_status: 'SYNCED'
      },
      {
        id: 'tx-salary', tx_type: 'INCOME', account_to_id: 'acc-itau', asset_to: 'BRL', amount_to: 8400,
        category_id: 'cat-salary', tags: ['#salario'], note: 'Pro-labore Mensal',
        base_currency: 'PYG', base_currency_value: 9391749, tx_date: new Date(now - 259200000).toISOString(), sync_status: 'SYNCED'
      }
    ],
    fixedExpenses: [
      { id: 'fix-1', name: 'Aluguel & Condomínio', amount: 2500000, currency: 'PYG', due_day: 5, paid: false, period, category_id: 'cat-housing', occurrences: [{ period, amount: 2500000, currency: 'PYG', due_day: 5, legacy_paid_amount: 0 }] },
      { id: 'fix-dup', name: 'Internet Fibra Óptica (Duplicada)', amount: 190000, currency: 'PYG', due_day: 15, paid: false, archived: true, period, category_id: 'cat-subs', occurrences: [{ period, amount: 190000, currency: 'PYG', due_day: 15, legacy_paid_amount: 0 }] }
    ],
    categories: [
      { id: 'cat-food', name: 'Alimentação', icon: '🍔', color: '#ff7849', budget: 1800000 },
      { id: 'cat-transport', name: 'Transporte', icon: '🚗', color: '#38bdf8', budget: 1500000 },
      { id: 'cat-housing', name: 'Moradia & Contas', icon: '🏠', color: '#a855f7', budget: 3200000 },
      { id: 'cat-subs', name: 'Assinaturas', icon: '⚡', color: '#eab308', budget: 500000 },
      { id: 'cat-salary', name: 'Salário & Renda', icon: '💼', color: '#22c55e', budget: 0 }
    ],
    settings: { baseCurrency: 'PYG', includeCryptoHold: false, privacyMode: false, authEnabled: false, pinHash: null }
  };
}

function startEphemeralServer(dataFile) {
  const syncMiddleware = createSyncMiddleware({ dataFile });
  const server = http.createServer((req, res) => {
    syncMiddleware(req, res, () => {
      const rawPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/, '');
      const full = path.resolve(DIST_DIR, rel);
      if (full.startsWith(DIST_DIR) && fs.existsSync(full) && fs.statSync(full).isFile()) {
        const ext = path.extname(full).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(full).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(r => server.close(r))
  })));
}

async function collectLayoutAudit(page) {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const docOverflow = document.documentElement.scrollWidth > vw + 1;
    const header = document.querySelector('.top-header')?.getBoundingClientRect();
    const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
    const main = document.querySelector('.main-content');
    const has4ms = document.body.innerText.includes('4ms Local');

    const checkWidth = (selector, minWidth) => [...document.querySelectorAll(selector)]
      .filter(el => el.offsetParent !== null)
      .map(el => ({ text: el.textContent.trim().slice(0, 40), width: Math.round(el.getBoundingClientRect().width) }))
      .filter(r => r.width < minWidth);

    const checkClip = (itemSel, parentSel) => [...document.querySelectorAll(itemSel)]
      .filter(el => el.offsetParent !== null)
      .map(el => {
        const p = el.closest(parentSel);
        if (!p) return null;
        const er = el.getBoundingClientRect();
        const pr = p.getBoundingClientRect();
        return er.right > pr.right + 1.5 ? { text: el.textContent.trim(), overBy: +(er.right - pr.right).toFixed(1) } : null;
      })
      .filter(Boolean);

    const actionWraps = [...document.querySelectorAll('.tx-actions-hover')]
      .filter(el => el.offsetParent !== null)
      .map(row => {
        const tops = [...row.querySelectorAll('button')].map(b => Math.round(b.getBoundingClientRect().top));
        return tops.length > 1 && (Math.max(...tops) - Math.min(...tops) > 4) ? tops : null;
      })
      .filter(Boolean);

    const tallSnapshots = [...document.querySelectorAll('.tx-rate-snapshot-badge')]
      .filter(el => el.offsetParent !== null)
      .map(el => ({ text: el.textContent.trim(), height: Math.round(el.getBoundingClientRect().height) }))
      .filter(r => r.height > 44);

    return {
      vw, vh, docOverflow, has4ms,
      headerTop: header ? Math.round(header.top) : null,
      navBottomDiff: nav ? Math.round(Math.abs(nav.bottom - vh)) : null,
      mainScrollOverflow: main ? Math.round(main.scrollHeight - main.clientHeight) : null,
      narrowTxTitles: checkWidth('.tx-main-info', 135),
      narrowFixedNames: checkWidth('.fixed-item-info', 135),
      narrowAccountNames: checkWidth('.account-name-group', 135),
      clippedAmounts: [
        ...checkClip('.tx-amount', '.tx-card'),
        ...checkClip('.tx-base-val', '.tx-card'),
        ...checkClip('.safe-spend-amount', '.safe-spend-hero'),
        ...checkClip('.account-balance-val', '.account-card'),
        ...checkClip('.fixed-amount', '.fixed-expense-item')
      ],
      actionWraps,
      tallSnapshots
    };
  });
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist/ não encontrado. Execute "npm run build" antes de "npm run test:ui".');
  }
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-ui-qa-'));
  const dataFile = path.join(tmpDir, 'krono-data.json');
  await writeStateFileAtomic(dataFile, buildStressSeedState(), { dailyBackup: false });

  const server = await startEphemeralServer(dataFile);
  const browser = await chromium.launch();
  const results = [];
  const record = (id, label, pass, detail = '') => results.push({ id, label, pass, detail });

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route('**/*', route => {
      return new URL(route.request().url()).origin === server.url ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#sync-status-pill:not(.hide)', { timeout: 5000 });

    // 1. Fast Pad (390x844)
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-fastpad-mobile.png') });
    const fpAudit = await collectLayoutAudit(page);
    record('R6', 'Header/nav fixos e sem 4ms Local', !fpAudit.has4ms && fpAudit.headerTop <= 1 && fpAudit.navBottomDiff <= 2, JSON.stringify({ has4ms: fpAudit.has4ms, headerTop: fpAudit.headerTop, navBottomDiff: fpAudit.navBottomDiff }));
    record('R7', 'Fast Pad cabe sem rolagem vertical (390x844)', fpAudit.mainScrollOverflow <= 2, `scrollOverflow=${fpAudit.mainScrollOverflow}px`);

    // 2. Carteiras
    await page.click('.nav-item[data-tab="vaults"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-carteiras-mobile.png') });
    const vaultsAudit = await collectLayoutAudit(page);
    const hasCryptoReconcile = await page.locator('#crypto-accounts-list [data-reconcile]').count();
    await page.click('.curr-toggle-btn[data-curr="USD"]');
    const usdHero = await page.textContent('#vaults-hero-total');
    await page.click('.curr-toggle-btn[data-curr="PYG"]');
    record('R11', 'Carteiras: Conferir saldo em cripto + alternador de moeda', hasCryptoReconcile > 0 && usdHero.includes('$'), `cryptoReconcile=${hasCryptoReconcile}, usdHero=${usdHero}`);

    // 3. Safe-Spend + Resumo do Mês
    await page.click('.nav-item[data-tab="dashboard"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-safespend-top-mobile.png') });
    const dashTopAudit = await collectLayoutAudit(page);
    await page.evaluate(() => { const m = document.querySelector('.main-content'); m.scrollTop = m.scrollHeight; });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-safespend-reports-mobile.png') });
    const dashScrollAudit = await collectLayoutAudit(page);
    record('R6-scroll', 'Header e nav permanecem fixos após rolagem', dashScrollAudit.headerTop <= 1 && dashScrollAudit.navBottomDiff <= 2);

    // 4. Extrato
    await page.click('.nav-item[data-tab="timeline"]');
    await page.evaluate(() => { const m = document.querySelector('.main-content'); if (m) m.scrollTop = 0; });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-extrato-mobile.png') });
    const tlAudit = await collectLayoutAudit(page);
    const swapAccountText = await page.locator('.tx-card[data-type="SWAP"] .tx-account-name').first().textContent();

    // Check tight 360x800 viewport across Extrato & Safe-Spend
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(150);
    const tl360 = await collectLayoutAudit(page);
    await page.click('.nav-item[data-tab="dashboard"]');
    await page.waitForTimeout(150);
    const dash360 = await collectLayoutAudit(page);
    await page.click('.nav-item[data-tab="vaults"]');
    await page.waitForTimeout(150);
    const vaults360 = await collectLayoutAudit(page);

    await page.setViewportSize({ width: 390, height: 844 });

    const allAudits = [fpAudit, vaultsAudit, dashTopAudit, tlAudit, tl360, dash360, vaults360];
    record('R1', 'Zero estouro horizontal (390px e 360px)', allAudits.every(a => !a.docOverflow));
    record('R2', 'Títulos legíveis (>=135px, sem quebra por letra)', [...tlAudit.narrowTxTitles, ...tl360.narrowTxTitles, ...dash360.narrowFixedNames, ...vaults360.narrowAccountNames].length === 0, JSON.stringify({ tx: tl360.narrowTxTitles, fixed: dash360.narrowFixedNames, acc: vaults360.narrowAccountNames }));
    record('R3', 'Valores monetários dentro dos cards sem corte', allAudits.every(a => a.clippedAmounts.length === 0), JSON.stringify(allAudits.flatMap(a => a.clippedAmounts)));
    record('R4', 'Badges de cotação horizontais (altura <= 44px)', tlAudit.tallSnapshots.length === 0 && tl360.tallSnapshots.length === 0, JSON.stringify(tl360.tallSnapshots));
    record('R5', 'Botões de ação em linha horizontal única', tlAudit.actionWraps.length === 0 && tl360.actionWraps.length === 0);

    // 5. UX Flows (R8, R9, R10)
    await page.click('.nav-item[data-tab="fastpad"]');
    await page.click('.keypad-btn[data-key="7"]');
    await page.click('.keypad-btn[data-key="5"]');
    await page.click('.keypad-btn[data-key="000"]');
    await page.click('.category-item[data-id]');
    await page.fill('#fastpad-note-input', 'Café Teste QA');
    await page.click('#fastpad-submit-btn');
    await page.waitForTimeout(150);
    const visorAfter = await page.textContent('#visor-amount-text');
    const noteAfter = await page.inputValue('#fastpad-note-input');
    record('R8', 'Fast Pad adiciona lançamento, zera visor e limpa nota', visorAfter === '0' && noteAfter === '', `visor=${visorAfter}, note=${noteAfter}`);

    await page.click('.nav-item[data-tab="timeline"]');
    await page.fill('#timeline-search-input', '1465000');
    await page.waitForTimeout(250);
    const foundByAmount = await page.locator('.tx-card').count();
    await page.fill('#timeline-search-input', 'Café Teste QA');
    await page.waitForTimeout(250);
    const foundTestCard = await page.locator('.tx-card').count();
    await page.locator('.tx-card .tx-menu summary').first().click();
    await page.locator('.tx-card .tx-btn-mini.delete').first().click();
    await page.waitForTimeout(150);
    const afterDeleteCount = await page.locator('.tx-card').count();
    await page.fill('#timeline-search-input', '');
    await page.waitForTimeout(200);
    record('R9', 'Extrato busca texto/valor, mostra Swap Origem→Destino e exclui', foundByAmount === 1 && foundTestCard === 1 && afterDeleteCount === 0 && swapAccountText.includes('→'), `swap=${swapAccountText}`);

    await page.click('.nav-item[data-tab="dashboard"]');
    await page.waitForTimeout(150);
    await page.click('.nav-item[data-tab="payables"]');
    await page.click('[data-plan="fixed"]');
    const firstCb = page.locator('.fixed-checkbox').first();
    await firstCb.click();
    await page.waitForTimeout(150);
    const isCheckedNow = await firstCb.isChecked();
    await firstCb.click();
    await page.waitForTimeout(150);
    const isUncheckedBack = !(await firstCb.isChecked());
    const countBeforeDel = await page.locator('.fixed-expense-item').count();
    await page.locator('.fixed-btn-delete').last().click();
    await page.waitForTimeout(150);
    const countAfterDel = await page.locator('.fixed-expense-item').count();
    record('R10', 'Despesa fixa paga/estorna em 1 toque e exclui duplicada definitivamente', isCheckedNow && isUncheckedBack && countAfterDel === countBeforeDel - 1, `before=${countBeforeDel}, after=${countAfterDel}`);

    await page.click('.nav-item[data-tab="fastpad"]');
    const selectAccount = async id => {
      await page.click('#fastpad-account-pill');
      await page.click(`#account-picker-list [data-id="${id}"]`);
    };
    const openCurrencies = async () => {
      await page.click('#visor-currency-btn');
      const options = page.locator('#currency-picker-list [data-code]');
      await options.first().waitFor();
      return options.evaluateAll(items => items.map(item => item.dataset.code));
    };
    await selectAccount('acc-atlas');
    const bankCurrencies = await openCurrencies();
    await page.click('#currency-picker-sheet .sheet-close-btn');
    await selectAccount('acc-cash');
    const cashCurrencies = await openCurrencies();
    await page.click('#currency-picker-list [data-code="USD"]');
    const selectedCurrency = await page.textContent('#visor-currency-label');
    record('Moedas', 'Seletor usa as moedas da conta escolhida e preserva carteiras multimoeda',
      bankCurrencies.join() === 'PYG' && cashCurrencies.join() === 'BRL,USD' && selectedCurrency === 'USD');

    await page.click('.tx-type-btn[data-type="INCOME"]');
    await page.click('.category-item[data-id="cat-transport"]');
    await page.click('.keypad-btn[data-key="7"]');
    await page.fill('#fastpad-note-input','Receita QA');
    await page.click('#fastpad-submit-btn');
    await page.click('.nav-item[data-tab="timeline"]');
    await page.fill('#timeline-search-input','Receita QA');
    await page.waitForTimeout(250);
    record('Receita','Preserva a categoria escolhida',await page.locator('.tx-category-name').first().innerText()==='Transporte');
    await page.click('.nav-item[data-tab="dashboard"]');
    await page.click('#can-buy');
    await page.selectOption('#sim-card',{index:1});
    await page.fill('#sim-price','320');
    await page.selectOption('#sim-count','4');
    record('Simulação','Quatro parcelas e mês de fechamento',await page.locator('#sim-output .sim-line b').count()>=4);
    await page.click('#purchase-sim .sheet-close-btn');
    await page.click('.nav-item[data-tab="payables"]');
    await page.click('[data-plan="calendar"]');
    await page.click('[data-move="1"]');
    record('Agenda','Calendário navegável',await page.locator('.plan-grid button').count()>=28);
    await page.click('[data-plan="fixed"]');
    await page.click('.fixed-details-btn');
    record('Fixas','Pagamento acessível pela agenda',await page.locator('#fixed-payment-sheet').isVisible());
    await page.click('#fixed-payment-sheet .sheet-close-btn');
    await page.click('#privacy-toggle-btn');
    record('Privacidade','Oculta a soma das fixas',await page.locator('#fixed-expenses-summary-pill').evaluate(n=>getComputedStyle(n).filter.includes('blur')));

    console.log('\n=== KRONO UI/UX QA SCORECARD ===');
    let failed = 0;
    for (const r of results) {
      if (!r.pass) failed++;
      console.log(`${r.pass ? '✔ PASS' : '✖ FAIL'} [${r.id}] ${r.label}${r.detail ? ` — ${r.detail}` : ''}`);
    }
    console.log(`Screenshots salvos em: ${SCREENSHOT_DIR}`);
    assert.equal(failed, 0, `${failed} requisito(s) falharam na auditoria UI/UX.`);
  } finally {
    await browser.close();
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
