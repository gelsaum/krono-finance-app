import {connectionRuntime} from './integrations.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createKronoMcpServer } from './mcpApp.js';
import { constantTimeEquals, isValidVaultKey } from './vaultManager.js';

function applyCors(req, res, { allowCrossOrigin = false } = {}) {
  if (!allowCrossOrigin) return;
  const configured = process.env.KRONO_CORS_ORIGIN;
  if (configured) {
    res.setHeader('Access-Control-Allow-Origin', configured);
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Krono-Vault, X-Krono-Token, Accept, Mcp-Session-Id, Mcp-Protocol-Version'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
}

/**
 * Node HTTP middleware exposing stateless Streamable HTTP MCP at `/mcp` and `/mcp/<vault-key>`.
 */
export function createHttpMcpMiddleware({ runtime, token, mode = 'single', vaultResolver } = {}) {
  const isMulti = mode === 'multi' && Boolean(vaultResolver);
  const authToken = token !== undefined ? token : process.env.KRONO_MCP_TOKEN || null;

  return async function kronoHttpMcpMiddleware(req, res, next) {
    const pathname = (req.url || '/').split('?')[0];
    let pathKey = null;
    const isRootMcp = pathname === '/mcp' || pathname === '/mcp/';
    if (!isRootMcp) {
      const m = pathname.match(/^\/mcp\/([^/]+)\/?$/);
      if (!m) {
        if (typeof next === 'function') return await next();
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      try {
        pathKey = decodeURIComponent(m[1]);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'URL malformada.' }));
        return;
      }
    }

    const allowCrossOrigin = isMulti || Boolean(authToken) || Boolean(process.env.KRONO_CORS_ORIGIN);
    applyCors(req, res, { allowCrossOrigin });

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let targetRuntime = runtime;
    const credential=pathKey??String(req.headers.authorization||'').replace(/^Bearer +/i,'');
    if(isMulti && credential.startsWith('ki.')){
      try{
        targetRuntime=await connectionRuntime(credential,vaultResolver);
      }catch(err){
        res.writeHead(err.statusCode===401?401:503,{'Content-Type':'application/json'});
        res.end(JSON.stringify({error:'Integração indisponível. Confira o acesso no KRONO.'}));
        return;
      }
    }else if (isMulti) {
      if (pathKey !== null && !isValidVaultKey(pathKey)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Chave pessoal de sincronização inválida.' }));
        return;
      }
      try {
        targetRuntime = await vaultResolver.getRuntimeForRequest(
          req,
          pathKey !== null ? { keyOverride: pathKey } : {}
        );
      } catch (err) {
        const status = err.statusCode || 500;
        if (status >= 500) {
          console.error('[krono-http-mcp] Erro interno ao inicializar cofre:', err);
        }
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: status >= 500 ? 'Internal server error' : err.message }));
        return;
      }
    } else if (authToken) {
      const authHeader = req.headers?.authorization || '';
      const bearerVal = typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const validHeader = constantTimeEquals(bearerVal, authToken);
      const validPath = pathKey !== null && constantTimeEquals(pathKey, authToken);
      if (!validHeader && !validPath) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
    }

    const server = createKronoMcpServer(targetRuntime);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    res.on('close', () => {
      transport.close().catch(err => console.warn('[krono-http-mcp] Erro ao fechar transporte:', err?.message));
      server.close().catch(err => console.warn('[krono-http-mcp] Erro ao fechar servidor MCP:', err?.message));
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      console.error('[krono-http-mcp] Erro ao processar /mcp:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null
          })
        );
      }
    }
  };
}
