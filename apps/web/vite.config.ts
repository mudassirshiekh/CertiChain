import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: app deploys don't invalidate cached libraries
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          // Module ids always use forward slashes, even on Windows
          if (/\/node_modules\/(react|react-dom|scheduler|react-router)\//.test(id)) return 'react';
          if (/\/node_modules\/(@radix-ui|radix-ui)\//.test(id)) return 'radix';
          if (/\/node_modules\/(recharts|d3-[a-z]+|victory-vendor)\//.test(id)) return 'charts';
          return 'vendor';
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin API in dev so auth cookies work without CORS friction
    // API_PROXY_TARGET lets the E2E stack point at its own API port
    proxy: { '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:4000' },
  },
});
