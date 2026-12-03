import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dashboard lives in client/. `npm run build` writes to dist/, which the
// Express server serves. During `npm run dev` Vite proxies /api to the server.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
