import { defineConfig } from 'vite';
import { createApiHandler } from './server/server.mjs';

export default defineConfig({
  plugins: [{
    name: 'tokenseller-local-api',
    configureServer(server) {
      const api = createApiHandler();
      server.middlewares.use(api);
      server.httpServer?.once('close', api.close);
    },
  }],
});
