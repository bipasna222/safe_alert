import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * In development the dashboard and the API share one origin: `/api` is proxied to the backend.
 * Same origin means the HttpOnly refresh cookie (SameSite=Strict, Path=/api/v1/auth) just works
 * and no CORS is involved. In production serve the built files and the API behind one domain.
 */
export default defineConfig({
  // Sub-path when hosted under one (GitHub Pages: /<repo>/<app>/); '/' otherwise.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.VITE_DEV_API_TARGET ?? 'http://localhost:4000', changeOrigin: false } },
  },
  build: { sourcemap: false },
});
