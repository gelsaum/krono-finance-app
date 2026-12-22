import * as postgres from './postgres.js';
import { recordChanges } from '../js/utils/ledgerInsights.js';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateBackup } from '../js/utils/backup.js';

const DEFAULT_STALE_LOCK_MS = 10_000;
const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_RETRY_DELAY_MS = 25;

let modulesPromise = null;
let memoryStorage = null;
let activeOwner = null;
let activeRevision = null;
let runtimeMutexChain = Promise.resolve();

function withRuntimeMutex(fn) {
  const run = runtimeMutexChain.then(fn, fn);
  runtimeMutexChain = run.then(() => undefined, () => undefined);
  return run;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function canonicalize(value, depth = 0) {
  if (depth > 32) {
    throw new Error('Profundidade máxima de JSON excedida.');
  }
  if (Array.isArray(value)) {
    return value.map(item => canonicalize(item, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const sorted = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const entry = value[key];
      if (entry !== undefined) {
        sorted[key] = canonicalize(entry, depth + 1);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Resolves the Krono JSON state file path, expanding leading `~`.
 */
export function resolveDataFilePath(customPath) {
  const raw = customPath || process.env.KRONO_DATA_FILE || path.join(os.homedir(), '.krono', 'krono-data.json');
  const trimmed = String(raw).trim();
  if (trimmed === '~') {
    return os.homedir();
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

/**
 * Computes a deterministic SHA-256 revision hash ignoring volatile `exportedAt`.
 */
export function computeRevision(stateObj) {
  if (!stateObj || typeof stateObj !== 'object') {
    throw new Error('Estado inválido para cálculo de revisão.');
  }
  const { exportedAt: _ignored, ...stable } = stateObj;
  const canonical = JSON.stringify(canonicalize(stable));
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Reads and validates the Krono JSON state file from disk.
 */
export function readStateFile(filePath) {
  const resolved = resolveDataFilePath(filePath);
  let raw;
  let stat;
  try {
    raw = fs.readFileSync(resolved, 'utf8');
    stat = fs.statSync(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false, state: null, revision: null, mtimeMs: 0, filePath: resolved };
    }
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Arquivo de dados Krono corrompido (JSON inválido) em ${resolved}: ${err.message}`);
  }

  if (!validateBackup(parsed)) {
    throw new Error(`Arquivo de dados Krono inválido pelo schema em ${resolved}.`);
  }

  return {
    exists: true,
    state: parsed,
    revision: computeRevision(parsed),
    mtimeMs: stat.mtimeMs,
    filePath: resolved
  };
}

export async function readLedger(file){
  if(!postgres.usePG)return readStateFile(file);
  const filePath=resolveDataFilePath(file);
  const row=await postgres.fetchLedger(filePath);
  if(!row){
    if(fs.existsSync(filePath))throw Error('Migração incompleta. Cofre ausente no PostgreSQL.');
    return {exists:false,state:null,revision:null,mtimeMs:0,filePath};
  }
  if(!validateBackup(row.payload)||computeRevision(row.payload)!==row.revision)throw Error('Cofre inconsistente no PostgreSQL.');
  return {exists:true,state:row.payload,revision:row.revision,mtimeMs:row.updated_at.getTime(),filePath};
}

const DAILY_BACKUP_RE = /^krono-(\d{4}-\d{2}-\d{2})\.json$/;

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveBackupDir(filePath) {
  return path.join(path.dirname(resolveDataFilePath(filePath)), 'backups');
}

async function atomicWriteRaw(targetPath, payload) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const tmpPath = path.join(
    dir,
    `${path.basename(targetPath)}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`
  );

  try {
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmpPath, targetPath);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (err && (err.code === 'EPERM' || err.code === 'EBUSY') && attempt < 4) {
          await sleep(20 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
    if (lastError) {
      throw lastError;
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

/**
 * Lists daily snapshot backup files sorted newest-first.
 */
export function listDailyBackups(filePath) {
  const backupDir = resolveBackupDir(filePath);
  if (!fs.existsSync(backupDir)) {
    return [];
  }
  const rows = [];
  for (const name of fs.readdirSync(backupDir)) {
    const match = DAILY_BACKUP_RE.exec(name);
    if (!match) continue;
    const full = path.join(backupDir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      rows.push({
        fileName: name,
        dateKey: match[1],
        size: stat.size,
        updatedAt: stat.mtime.toISOString()
      });
    } catch {
      // ignore transient stat error
    }
  }
  return rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

/**
 * Saves an atomic daily snapshot (`backups/krono-YYYY-MM-DD.json`) and prunes older snapshots.
 */
export async function saveDailyBackup(filePath, stateObj, { date = new Date(), maxDays = 30 } = {}) {
  if (!validateBackup(stateObj)) {
    throw new Error('Estado inválido para backup diário.');
  }
  const backupDir = resolveBackupDir(filePath);
  const dateKey = localDateKey(date);
  const fileName = `krono-${dateKey}.json`;
  const targetPath = path.join(backupDir, fileName);
  const payload = JSON.stringify(stateObj, null, 2) + '\n';

  await atomicWriteRaw(targetPath, payload);

  if(process.env.KRONO_BACKUP_DIR){
    const folder=createHash('sha256').update(path.resolve(filePath)).digest('hex');
    await atomicWriteRaw(path.join(process.env.KRONO_BACKUP_DIR,folder,fileName),payload);
  }
  const all = listDailyBackups(filePath);
  for (const old of all.slice(Math.max(1, maxDays))) {
    try {
      fs.unlinkSync(path.join(backupDir, old.fileName));
    } catch {
      // ignore prune error
    }
  }

  return { fileName, filePath: targetPath, dateKey };
}

/**
 * Atomically writes and validates a Krono JSON state file on disk.
 */
export async function writeStateFileAtomic(filePath, stateObj, options = {}) {
  const resolved = resolveDataFilePath(filePath);
  if (!validateBackup(stateObj)) {
    throw new Error('Estado inválido: rejeitado por validateBackup antes da gravação.');
  }

  const payload = JSON.stringify(stateObj, null, 2) + '\n';
  if(postgres.usePG){
    fs.mkdirSync(path.dirname(resolved),{recursive:true,mode:0o700});
    await postgres.putLedger(resolved,stateObj,computeRevision(stateObj));
  }else await atomicWriteRaw(resolved, payload);

  if (options.dailyBackup !== false) {
    try {
      await saveDailyBackup(resolved, stateObj);
    } catch (err) {
      console.error('[krono-storage] Falha ao salvar backup diário:', err);
    }
  }

  const stat = postgres.usePG?{mtimeMs:Date.now()}:fs.statSync(resolved);
  return {
    state: stateObj,
    revision: computeRevision(stateObj),
    mtimeMs: stat.mtimeMs,
    filePath: resolved
  };
}

/**
 * Executes `fn` while holding an exclusive cross-process lockfile.
 */
export async function withFileLock(filePath, fn, options = {}) {
  const resolved = resolveDataFilePath(filePath);
  if(postgres.usePG && (path.basename(resolved)==='krono-data.json'||resolved===resolveDataFilePath()))return postgres.transaction(resolved,fn);
  const lockPath = `${resolved}.lock`;
  const staleMs = options.staleMs ?? DEFAULT_STALE_LOCK_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });

  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (!acquired) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') {
        throw err;
      }
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch (statErr) {
        if (statErr && statErr.code === 'ENOENT') {
          continue;
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timeout aguardando lock do arquivo ${resolved}.`);
      }
      await sleep(retryDelayMs);
    }
  }

  try {
    return await fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore lock cleanup failure
    }
  }
}

function installGlobalShims({ offline }) {
  if (!memoryStorage) {
    const map = new Map();
    memoryStorage = {
      _map: map,
      getItem(key) {
        return map.has(key) ? map.get(key) : null;
      },
      setItem(key, value) {
        map.set(key, String(value));
      },
      removeItem(key) {
        map.delete(key);
      },
      clear() {
        map.clear();
      }
    };
  }

  if (typeof globalThis.localStorage === 'undefined') {
    globalThis.localStorage = memoryStorage;
  }

  if (offline || process.env.KRONO_OFFLINE === '1') {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true
    });
  }
}

async function loadKronoModules({ offline }) {
  installGlobalShims({ offline });
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import('../js/store.js'),
      import('../js/rates.js'),
      import('../js/nlp.js')
    ]).then(([storeMod, ratesMod, nlpMod]) => ({
      store: storeMod.store,
      ratesEngine: ratesMod.ratesEngine,
      NLPParser: nlpMod.NLPParser
    }));
  }
  return modulesPromise;
}

/**
 * Creates a synchronized Krono runtime bound to a single JSON file on disk.
 */
export async function createKronoRuntime({ dataFile, offline = false } = {}) {
  const resolvedDataFile = resolveDataFilePath(dataFile);
  const { store, ratesEngine, NLPParser } = await loadKronoModules({ offline });
  const ownerToken = Symbol(resolvedDataFile);

  let lastRevision = null;
  let initializedClean = false;

  function resetSingletonsBeforeImport() {
    if (globalThis.localStorage === memoryStorage) {
      memoryStorage.clear();
    }
    store.accounts = [];
    store.transactions = [];
    store.trash = [];
    store.goals = [];
    store.properties = [];
    store.activity = [];
    store.fixedExpenses = [];
    store.categories = [];
    store.customCurrencies = [];
    store.settings = {
      baseCurrency: 'PYG',
      includeCryptoHold: false,
      privacyMode: false,
      authEnabled: false,
      pinHash: null,
      bankProfiles: []
    };
    ratesEngine.customCryptoPrices = {};
  }

  function resetSingletonsForEmptyVault() {
    if (globalThis.localStorage === memoryStorage) {
      memoryStorage.clear();
    }
    store.resetData();
    store.clearAllData('PYG');
    store.settings = {
      baseCurrency: 'PYG',
      includeCryptoHold: false,
      privacyMode: false,
      authEnabled: false,
      pinHash: null,
      bankProfiles: []
    };
    ratesEngine.customCryptoPrices = {};
  }

  async function syncFromDisk() {
    const disk = await readLedger(resolvedDataFile);
    if (disk.exists) {
      const needsLoad = activeOwner !== ownerToken || disk.revision !== activeRevision || disk.revision !== lastRevision;
      if (needsLoad) {
        resetSingletonsBeforeImport();
        const ok = store.importJSON(JSON.stringify(disk.state));
        if (!ok) {
          throw new Error(`Falha ao importar estado válido de ${resolvedDataFile}.`);
        }
        if (!disk.state.fixedExpenses) store.fixedExpenses = [];
        if (!disk.state.categories) store.categories = [];
        lastRevision = disk.revision;
        activeOwner = ownerToken;
        activeRevision = disk.revision;
        initializedClean = false;
      }
      return disk;
    }

    if (activeOwner !== ownerToken || !initializedClean) {
      resetSingletonsForEmptyVault();
      lastRevision = null;
      activeOwner = ownerToken;
      activeRevision = null;
      initializedClean = true;
    }
    return disk;
  }

  return {
    dataFile: resolvedDataFile,

    async getRevision() {
      const disk = await readLedger(resolvedDataFile);
      return { exists: disk.exists, revision: disk.revision, filePath: resolvedDataFile };
    },

    async read(fn) {
      return await withRuntimeMutex(async () => {
        await syncFromDisk();
        return await fn({ store, ratesEngine, NLPParser, dataFile: resolvedDataFile });
      });
    },

    async write(fn, { skipUnchanged = false, actor = 'API', via = 'API', guard, receipt, preview, approve, details } = {}) {
      return await withRuntimeMutex(() =>
        withFileLock(resolvedDataFile, async () => {
          const disk=await syncFromDisk();
          guard?.();
          const receipts=Array.isArray(disk.state?.mcpReceipts)?disk.state.mcpReceipts:[];
          const found=receipt&&!preview&&receipts.find(row=>row.id===receipt.id);
          if(found){
            if(found.fingerprint!==receipt.fingerprint)throw Error('operation_id já utilizado com outros dados.');
            return {already_applied:true,transaction_ids:found.created,at:found.at};
          }
          const beforeJson = store.exportJSON();
          try {
            const last=receipt&&receipts.find(r=>r.connection===receipt.connection&&r.created.length);
            const result = await fn({ store, ratesEngine, NLPParser, dataFile: resolvedDataFile, last });
            const nextState = JSON.parse(store.exportJSON());
            if (skipUnchanged && computeRevision(nextState) === computeRevision(JSON.parse(beforeJson))) {
              return result;
            }
            const before=JSON.parse(beforeJson);
            if(receipts.length)nextState.mcpReceipts=receipts;
            if(receipt){
              const prior=new Map(before.transactions.map(t=>[t.id,t]));
              const created=nextState.transactions.filter(t=>!prior.has(t.id));
              const remaining=new Set(nextState.transactions.map(t=>t.id));
              const removed=before.transactions.filter(t=>!remaining.has(t.id));
              const changed=nextState.transactions.filter(t=>prior.has(t.id)&&JSON.stringify(prior.get(t.id))!==JSON.stringify(t));
              const describe=t=>{
                const account=id=>before.accounts.find(a=>a.id===id)?.name||id;
                const category=before.categories?.find(r=>r.id===t.category_id)?.name;
                const property=before.properties?.find(r=>r.id===t.asset_id)?.name;
                return [t.note,category,property,t.account_from_id&&('-'+t.amount_from+' '+t.asset_from+' · '+account(t.account_from_id)),
                  t.account_to_id&&('+'+t.amount_to+' '+t.asset_to+' · '+account(t.account_to_id)),t.fee_amount&&('Tarifa '+t.fee_amount)].filter(Boolean).join(' | ');
              };
              const summary=[...created.map(t=>'Criar · '+describe(t)),...removed.map(t=>'Excluir · '+describe(t)),
                ...changed.map(t=>'Editar · '+describe(prior.get(t.id))+' → '+describe(t)),details()].join('\n');
              const repeated=receipts.some(r=>r.fingerprint===receipt.fingerprint&&Date.now()-r.at<180000);
              if(summary.length>16000&&!preview)throw Error('Divida o pedido em lotes menores para revisão.');
              if(preview || (approve&&!(await approve(disk.revision,summary,repeated)))){
                activeOwner=null;
                return preview?{preview:true,summary,possible_duplicate:repeated}:
                  {awaiting_approval:true,summary,possible_duplicate:repeated,instructions:'Nada gravado. Aprove em Configurações → Integrações e IA e repita com o mesmo operation_id em até 10 minutos.'};
              }
              guard?.();
              nextState.mcpReceipts=[{...receipt,created:created.map(t=>t.id),at:Date.now()},...receipts].slice(0,1000);
            }
            recordChanges(before,nextState,actor,randomUUID,via);
            const written = await writeStateFileAtomic(resolvedDataFile, nextState);
            store.activity=nextState.activity;
            store.transactions=nextState.transactions;
            lastRevision = written.revision;
            activeOwner = ownerToken;
            activeRevision = written.revision;
            initializedClean = false;
            return result;
          } catch (err) {
            activeOwner=null;
            try {
              store.importJSON(beforeJson);
            } catch {
              // best-effort rollback
            }
            throw err;
          }
        })
      );
    }
  };
}
