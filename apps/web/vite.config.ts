import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

// DEV_ALLOWED_HOSTS may come from the shell or from apps/web/.env.local (public values only)
const devHosts = (
  process.env.DEV_ALLOWED_HOSTS ?? loadEnv('development', process.cwd(), '').DEV_ALLOWED_HOSTS
)
  ?.split(',')
  .map((h) => h.trim())
  .filter(Boolean);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // No manual vendor chunks: grouping all libraries together pulled on-demand ones (charts, PDF
  // reading, MetaMask Connect) into the first load. Vite's own splitting follows the lazy imports.
  // Pre-bundle the MetaMask Connect fallback (loaded on demand) so its first use doesn't reload the page
  optimizeDeps: { include: ['@metamask/connect-evm'] },
  server: {
    port: 5173,
    strictPort: true,
    // HTTPS dev tunnel (e.g. DEV_ALLOWED_HOSTS=my-tunnel.example.com npm run dev). Vite refuses unknown hosts.
    // The tunnel's origin must also be listed in the API's WEB_ORIGIN. See docs/implementation/progress.md.
    allowedHosts: devHosts,
    // Same-origin API in dev so auth cookies work without CORS friction
    // API_PROXY_TARGET lets the E2E stack point at its own API port
    proxy: { '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:4000' },
  },
});
