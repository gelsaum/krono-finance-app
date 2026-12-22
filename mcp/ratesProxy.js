import { parseYrendague, YRENDAGUE_URL } from '../js/utils/yrendague.js';
const CACHE_TTL_MS = 5 * 60 * 1000;

export function createRatesProxyMiddleware(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const ttlMs = options.ttlMs || CACHE_TTL_MS;
  let cachedPayload = null;
  let cachedAt = 0;
  let inflight = null;

  async function fetchYrendagueRates() {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetchImpl(YRENDAGUE_URL, {
        signal: controller?.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cachedPayload = parseYrendague(await res.json());
      cachedAt = Date.now();
      return cachedPayload;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  return async function ratesProxyMiddleware(req, res, next) {
    const pathname = (req.url || '/').split('?')[0];
    if (req.method !== 'GET' || pathname !== '/api/krono/rates/yrendague') {
      return next();
    }

    const now = Date.now();
    if (cachedPayload && now - cachedAt < ttlMs) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' });
      res.end(JSON.stringify(cachedPayload));
      return;
    }

    try {
      if (!inflight) {
        inflight = fetchYrendagueRates().finally(() => { inflight = null; });
      }
      const payload = await inflight;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' });
      res.end(JSON.stringify(payload));
    } catch {
      if (cachedPayload) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify({ ...cachedPayload, stale: true }));
        return;
      }
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'yrendague_unavailable' }));
    }
  };
}
