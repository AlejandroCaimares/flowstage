import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// This example lives in the Flowstage repo, so it uses the bridge from there instead of keeping a copy in public/.
const source = () => readFileSync(new URL('../../bridge/flowstage-bridge.js', import.meta.url));
const flowstageBridge = {
  name: 'flowstage-bridge',
  configureServer(server) {
    server.middlewares.use('/flowstage-bridge.js', (req, res) => {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(source());
    });
  },
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'flowstage-bridge.js', source: source() }); },
};

export default defineConfig({ plugins: [react(), flowstageBridge] });
