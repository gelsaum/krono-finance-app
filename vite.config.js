import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { createIngestMiddleware } from './mcp/ingestServer.js';
import { createKronoRuntime } from './mcp/storage.js';
import { createSyncMiddleware } from './mcp/syncServer.js';
import { createRatesProxyMiddleware } from './mcp/ratesProxy.js';
import { createGoogleAuthMiddleware } from './mcp/googleAuth.js';

function kronoLocalSync() {
  let runtimePromise = null;
  const getRuntime = () => (runtimePromise ||= createKronoRuntime());
  const ingestMiddleware = createIngestMiddleware({ getRuntime });
  const syncMiddleware = createSyncMiddleware();
  const ratesProxyMiddleware = createRatesProxyMiddleware();
  const googleAuthMiddleware = createGoogleAuthMiddleware();
  return {
    name: 'krono-local-sync',
    configureServer(server) {
      server.middlewares.use(googleAuthMiddleware);
      server.middlewares.use(ingestMiddleware);
      server.middlewares.use(syncMiddleware);
      server.middlewares.use(ratesProxyMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(googleAuthMiddleware);
      server.middlewares.use(ingestMiddleware);
      server.middlewares.use(syncMiddleware);
      server.middlewares.use(ratesProxyMiddleware);
    }
  };
}

function offlineApp() {
  return {
    name: 'krono-offline-app',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const bundleFiles = Object.keys(bundle);
      const files = [
        ...bundleFiles,
        ...(bundleFiles.includes('index.html') ? [] : ['index.html']),
        'manifest.webmanifest',
        'icons/krono-192.png',
        'icons/krono-512.png',
        'icons/krono-maskable-192.png',
        'icons/krono-maskable.png',
        'icons/apple-180.png',
        'icons/favicon-32.png',
        'icons/krono.svg'
      ];
      const template = readFileSync(new URL('./build/sw-template.js', import.meta.url), 'utf8');
      const hash = createHash('sha256').update(template);
      for (const output of Object.values(bundle)) hash.update(output.type === 'chunk' ? output.code : output.source);
      for (const file of files.filter(file => !bundle[file])) {
        const assetUrl = file === 'index.html'
          ? new URL('./index.html', import.meta.url)
          : new URL('./public/' + file, import.meta.url);
        hash.update(readFileSync(assetUrl));
      }
      const source = template.replace('__CORE_FILES__', JSON.stringify(files)).replace('__VERSION__', hash.digest('hex').slice(0, 16));
      this.emitFile({type: 'asset', fileName: 'sw.js', source});
    }
  };
}
export default defineConfig({
  base: './',
  plugins: [kronoLocalSync(), offlineApp()],
  server: {port: 3000, host: process.env.HOST || '127.0.0.1', open: false}
});
