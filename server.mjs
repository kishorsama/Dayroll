import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAttendanceFileHandler } from './server/storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';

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

const handleApi = createAttendanceFileHandler(__dirname);

async function serveStatic(reqPath, res) {
  const cleanRel = decodeURIComponent(reqPath.split('?')[0]).replace(/^\/+/, '');
  let targetPath = path.resolve(DIST_DIR, cleanRel || 'index.html');

  // Prevent directory traversal outside dist/
  if (targetPath !== DIST_DIR && !targetPath.startsWith(DIST_DIR + path.sep)) {
    res.statusCode = 403;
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
    targetPath = path.join(DIST_DIR, 'index.html');
  }

  try {
    const content = await fs.readFile(targetPath);
    const ext = path.extname(targetPath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    if (path.basename(targetPath) === 'sw.js' || path.basename(targetPath) === 'index.html') {
      res.setHeader('Cache-Control', 'no-cache');
    }
    res.end(content);
  } catch {
    res.statusCode = 404;
    res.end('Build not found. Run "npm run build" before "npm start".');
  }
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/data') {
    await handleApi(req, res);
    return;
  }
  await serveStatic(urlPath, res);
});

server.listen(PORT, HOST, () => {
  console.log(`Attendance Tracker running at http://${HOST}:${PORT}`);
  console.log(`Data file: ${path.resolve(__dirname, 'data', 'attendance.json')}`);
});

