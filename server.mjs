import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAttendanceFileHandler } from './server/storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function extractHostname(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return '';
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    return closeIdx > 0 ? trimmed.slice(0, closeIdx + 1) : '';
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

export function isAllowedHostHeader(hostHeader, boundHost = HOST) {
  if (!LOOPBACK_HOSTS.has(boundHost.toLowerCase())) {
    return true;
  }
  const hostname = extractHostname(hostHeader);
  return LOOPBACK_HOSTS.has(hostname);
}

function applyStaticSecurityHeaders(res, ext, baseName) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (ext === '.html') {
    res.setHeader('Content-Security-Policy', CSP_HEADER);
  }
  if (baseName === 'sw.js' || baseName === 'registerSW.js' || baseName === 'index.html') {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
}

export async function serveStatic(reqPath, res, distDir = DIST_DIR) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath.split('?')[0]);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end('Bad Request');
    return;
  }

  const cleanRel = decodedPath.replace(/^\/+/, '');
  if (cleanRel === '_headers' || cleanRel.split('/').some((seg) => seg.startsWith('.'))) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end('Not Found');
    return;
  }

  let targetPath = path.resolve(distDir, cleanRel || 'index.html');

  // Prevent directory traversal outside dist/
  if (targetPath !== distDir && !targetPath.startsWith(distDir + path.sep)) {
    res.statusCode = 403;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end('Forbidden');
    return;
  }

  let stat;
  try {
    stat = await fs.stat(targetPath);
    if (stat.isDirectory()) {
      targetPath = path.join(targetPath, 'index.html');
      stat = await fs.stat(targetPath);
    }
  } catch {
    // SPA fallback to index.html for route navigation
    targetPath = path.join(distDir, 'index.html');
  }

  try {
    const [realDistDir, realTargetPath] = await Promise.all([
      fs.realpath(distDir),
      fs.realpath(targetPath),
    ]);
    if (
      realTargetPath !== realDistDir &&
      !realTargetPath.startsWith(realDistDir + path.sep)
    ) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end('Forbidden');
      return;
    }
    const content = await fs.readFile(realTargetPath);
    const ext = path.extname(realTargetPath).toLowerCase();
    const baseName = path.basename(realTargetPath);
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    applyStaticSecurityHeaders(res, ext, baseName);
    res.end(content);
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end('Build not found. Run "npm run build" before "npm start".');
  }
}

export function createAppServer(rootDir = __dirname, boundHost = HOST) {
  const apiHandler = createAttendanceFileHandler(rootDir);
  const distDir = path.resolve(rootDir, 'dist');

  return http.createServer(async (req, res) => {
    try {
      if (!isAllowedHostHeader(req.headers.host, boundHost)) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end('Forbidden host');
        return;
      }

      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/api/data') {
        await apiHandler(req, res);
        return;
      }
      await serveStatic(urlPath, res, distDir);
    } catch {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
      }
      if (!res.writableEnded) {
        res.end('Internal Server Error');
      }
    }
  });
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  if (!LOOPBACK_HOSTS.has(HOST.toLowerCase())) {
    console.warn(
      `[security] Binding to non-loopback HOST=${HOST} exposes unauthenticated /api/data on the network.`
    );
  }
  const server = createAppServer(__dirname, HOST);
  server.listen(PORT, HOST, () => {
    console.log(`Attendance Tracker running at http://${HOST}:${PORT}`);
    console.log(`Data file: ${path.resolve(__dirname, 'data', 'attendance.json')}`);
  });
}
