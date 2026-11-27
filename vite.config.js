import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { distributionLicenses } from './scripts/distribution-licenses.mjs';

export default defineConfig({
  plugins: [react(), distributionLicenses()],
  clearScreen: false,
  // YAML initializes its schema request bridge before loading its service.
  worker: { format: 'es' },
  server: { host: '127.0.0.1', port: 1420, strictPort: true,
    // Native builds create HTML assets under target; they must not reload the
    // frontend while a document is being edited or inspected.
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    target: ['es2021', 'chrome105', 'safari14'],
    manifest: true,
    rollupOptions: {
      output: {
        // Do not move the shared dynamic-import helper into a language chunk:
        // an eager user of that helper would also eagerly import the language.
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes('vite/preload-helper')) return 'resource-loader';
          if (!id.includes('/monaco-editor/esm/vs/')) return;
          const syntax = id.match(/\/basic-languages\/([^/]+)\//);
          if (syntax) return `syntax-${syntax[1]}`;
          const service = id.match(/\/language\/(json|typescript|html|css)\//);
          if (service) return `language-${service[1]}`;
          return 'editor-core';
        },
      },
    },
  },
});
