import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API = 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    proxy: {
      '/api': {
        target: API,
        changeOrigin: true,
        // The API refuses writes whose Origin host differs from its Host.
        configure: (proxy) =>
          proxy.on('proxyReq', (req) => req.setHeader('origin', API)),
      },
    },
  },
});
