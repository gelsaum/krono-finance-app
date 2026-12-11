/* ==========================================================================
   CAMBIOS CHACO RATES PROXY (CACHED BUY/SELL FOR PARAGUAY)
   ========================================================================== */

const CHACO_API_URL = 'https://www.cambioschaco.com.py/api/branch_office/1/exchange';
const CACHE_TTL_MS = 20 * 60 * 1000;

export function createRatesProxyMiddleware(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const ttlMs = options.ttlMs || CACHE_TTL_MS;
  let cachedPayload = null;
  let cachedAt = 0;
  let inflight = null;

  async function fetchChacoRates() {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetchImpl(CHACO_API_URL, {
        signal: controller?.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
      const pairs = {};
      for (const item of items) {
        const iso = String(item?.isoCode || item?.currency || '').toUpperCase();
        const buy = Number(item?.purchasePrice ?? item?.buy);
        const sell = Number(item?.salePrice ?? item?.sell);
        if ((iso === 'USD' || iso === 'BRL') && Number.isFinite(buy) && Number.isFinite(sell) && buy > 0 && sell > 0) {
          pairs[`${iso}_PYG`] = {
            buy,
            sell,
            mid: Math.round((buy + sell) / 2),
            source: 'cambios_chaco'
          };
        }
      }
      if (!pairs.USD_PYG) throw new Error('USD_PYG not found in Cambios Chaco payload');
      cachedPayload = {
        source: 'cambios_chaco',
        updatedAt: new Date().toISOString(),
        pairs
      };
      cachedAt = Date.now();
      return cachedPayload;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  return async function ratesProxyMiddleware(req, res, next) {
    const pathname = (req.url || '/').split('?')[0];
    if (req.method !== 'GET' || pathname !== '/api/krono/rates/chaco') {
      return next();
    }

    const now = Date.now();
    if (cachedPayload && now - cachedAt < ttlMs) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      res.end(JSON.stringify(cachedPayload));
      return;
    }

    try {
      if (!inflight) {
        inflight = fetchChacoRates().finally(() => { inflight = null; });
      }
      const payload = await inflight;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      res.end(JSON.stringify(payload));
    } catch {
      if (cachedPayload) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify({ ...cachedPayload, stale: true }));
        return;
      }
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'chaco_unavailable' }));
    }
  };
}
