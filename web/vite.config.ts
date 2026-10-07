import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// Playwright points preview at its own API on a seeded database (tech.md §14 v4).
const apiOrigin = process.env.API_ORIGIN ?? 'http://localhost:8080';
const proxy = {
  '/api': { target: apiOrigin, ws: true },
  '/healthz': { target: apiOrigin },
};

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      // Registration lives in src/push/registration.ts so the update prompt controls it.
      injectRegister: false,
      // public/manifest.webmanifest is the single source for the manifest.
      manifest: false,
      injectManifest: {
        // Shell, fonts, icons and sound only. /api never lands in dist, so it is never precached.
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,webmanifest,wav}'],
        // iOS reads its launch screen once, at install; a megabyte of them would slow the worker install.
        globIgnores: ['splash/**'],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    // Listen on the LAN so a phone can open /kitchen-sink from the dev machine.
    host: true,
    proxy,
    fs: {
      // Shared fixtures live in ../contracts.
      allow: ['..'],
    },
  },
  preview: {
    proxy,
  },
  build: {
    assetsDir: 'assets',
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['src/**/*.test.tsx'],
        },
      },
    ],
  },
});
