import type { Connect } from 'vite';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { createAttendanceFileHandler } from './server/storage.mjs';

function attachApiMiddleware(
  middlewares: Connect.Server,
  handler: ReturnType<typeof createAttendanceFileHandler>
) {
  middlewares.use('/api/data', (req, res, next) => {
    if (req.url && req.url !== '/' && !req.url.startsWith('/?')) {
      next();
      return;
    }
    void handler(req, res);
  });
}

function localJsonStoragePlugin(): Plugin {
  const handler = createAttendanceFileHandler(process.cwd());
  return {
    name: 'local-json-storage',
    configureServer(server) {
      attachApiMiddleware(server.middlewares, handler);
    },
    configurePreviewServer(server) {
      attachApiMiddleware(server.middlewares, handler);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    localJsonStoragePlugin(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'icon.svg',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-192x192-maskable.png',
        'pwa-512x512-maskable.png',
        'theme-init.js',
      ],
      manifest: {
        name: 'Dayroll',
        short_name: 'Dayroll',
        description: 'Flexible horizontal calendar attendance tracker',
        theme_color: '#131314',
        background_color: '#131314',
        display: 'standalone',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-192x192-maskable.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'pwa-512x512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^\/api\//,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
});

