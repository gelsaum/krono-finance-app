// Redirect stdout console logs to stderr so MCP JSON-RPC frames on stdout are never corrupted.
console.log = (...args) => console.error(...args);

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createKronoMcpServer } from './mcpApp.js';
import { createKronoRuntime } from './storage.js';

async function main() {
  const runtime = await createKronoRuntime();
  const server = createKronoMcpServer(runtime);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[krono-mcp] Servidor stdio pronto. Dados: ${runtime.dataFile}`);
}

main().catch(err => {
  console.error('[krono-mcp] Erro fatal na inicialização:', err);
  process.exit(1);
});
