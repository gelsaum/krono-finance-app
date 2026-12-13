import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { createKronoRuntime, resolveDataFilePath } from './storage.js';

export const VAULT_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;
const MAX_CACHED_RUNTIMES = 50;

/**
 * Validates that a personal vault key contains only safe URL/header characters.
 */
export function isValidVaultKey(key) {
  return typeof key === 'string' && VAULT_KEY_RE.test(key.trim());
}

/**
 * Extracts a validated personal vault key from request headers.
 */
export function extractVaultKey(req, pathKey) {
  const headers = req?.headers || {};
  const candidates = [
    pathKey,
    headers['x-krono-vault'],
    headers['x-krono-token']
  ];
  const auth = headers.authorization || '';
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    candidates.push(auth.slice(7));
  }
  // Never choose a vault based on header order when two credentials disagree.
  const keys = candidates.filter(value => value !== undefined);
  if (!keys.length || !keys.every(isValidVaultKey)) return null;
  const key = keys[0].trim();
  return keys.every(value => constantTimeEquals(value.trim(), key)) ? key : null;
}

/**
 * Computes a deterministic 32-char directory identifier from a vault key.
 */
export function hashVaultKey(key) {
  return createHash('sha256').update(String(key)).digest('hex').slice(0, 32);
}

export function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const da = createHash('sha256').update(a).digest();
  const db = createHash('sha256').update(b).digest();
  return timingSafeEqual(da, db);
}

/**
 * Creates a request-to-vault resolver supporting 'single' and isolated 'multi' modes.
 */
export function createVaultResolver({ mode = 'single', dataFile, vaultsDir, ownerKey } = {}) {
  const resolvedMode = mode === 'multi' ? 'multi' : 'single';
  const primaryDataFile = resolveDataFilePath(dataFile);
  const resolvedVaultsDir = vaultsDir
    ? resolveDataFilePath(vaultsDir)
    : path.join(path.dirname(primaryDataFile), 'vaults');
  const resolvedOwnerKey = typeof ownerKey === 'string' && ownerKey.trim() ? ownerKey.trim() : null;
  const runtimeCache = new Map();

  function resolveFileForRequest(req, options = {}) {
    if (resolvedMode === 'single') {
      return {
        ok: true,
        mode: 'single',
        vaultId: 'default',
        filePath: primaryDataFile
      };
    }

    const key = extractVaultKey(req, options?.keyOverride);
    if (!key) {
      return {
        ok: false,
        mode: 'multi',
        status: 401,
        error: 'Chave pessoal de sincronização obrigatória (X-Krono-Vault, Bearer ou URL /mcp/<chave>).'
      };
    }

    if (resolvedOwnerKey && constantTimeEquals(key, resolvedOwnerKey)) {
      return {
        ok: true,
        mode: 'multi',
        vaultId: 'owner',
        filePath: primaryDataFile
      };
    }

    const vaultId = hashVaultKey(key);
    const filePath = path.resolve(resolvedVaultsDir, vaultId, 'krono-data.json');
    if (!filePath.startsWith(resolvedVaultsDir + path.sep)) {
      return {
        ok: false,
        mode: 'multi',
        status: 401,
        error: 'Chave pessoal inválida.'
      };
    }

    return {
      ok: true,
      mode: 'multi',
      vaultId,
      filePath
    };
  }

  async function getRuntimeForRequest(req, options = {}) {
    const resolved = resolveFileForRequest(req, options);
    if (!resolved.ok) {
      const err = new Error(resolved.error);
      err.statusCode = resolved.status;
      throw err;
    }

    if (runtimeCache.has(resolved.filePath)) {
      const cached = runtimeCache.get(resolved.filePath);
      runtimeCache.delete(resolved.filePath);
      runtimeCache.set(resolved.filePath, cached);
      return await cached;
    }

    const promise = createKronoRuntime({ dataFile: resolved.filePath }).catch(err => {
      if (runtimeCache.get(resolved.filePath) === promise) {
        runtimeCache.delete(resolved.filePath);
      }
      throw err;
    });
    runtimeCache.set(resolved.filePath, promise);
    if (runtimeCache.size > MAX_CACHED_RUNTIMES) {
      const oldestKey = runtimeCache.keys().next().value;
      if (oldestKey) runtimeCache.delete(oldestKey);
    }
    return await promise;
  }

  return {
    mode: resolvedMode,
    primaryDataFile,
    vaultsDir: resolvedVaultsDir,
    resolveFileForRequest,
    getRuntimeForRequest
  };
}
