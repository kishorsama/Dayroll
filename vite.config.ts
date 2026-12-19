import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { Connect } from 'vite';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { createAttendanceFileHandler } from './server/storage.mjs';

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL('./package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fall back to default version string if package.json cannot be read.
  }
  return '0.0.0';
}

function resolveBuildCommit(): string {
  const envSha =
    process.env.WORKERS_CI_COMMIT_SHA ||
    process.env.CF_PAGES_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    '';
  const cleanEnv = envSha.trim();
  if (cleanEnv) {
    return cleanEnv.slice(0, 7);
  }
  try {
    return execSync('git rev-parse --short=7 HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

const appVersion = readPackageVersion();
const appCommit = resolveBuildCommit();
const appBuildDate = new Date().toISOString().slice(0, 10);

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
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_COMMIT__: JSON.stringify(appCommit),
    __APP_BUILD_DATE__: JSON.stringify(appBuildDate),
  },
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
        globIgnores: ['push-sw.js'],
        importScripts: ['/push-sw.js'],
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

