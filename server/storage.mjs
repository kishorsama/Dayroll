import { promises as fs } from 'node:fs';
import path from 'node:path';
import { MAX_BACKUP_BYTES, sanitizeBackupPayload } from '../shared/backupPayload.mjs';

class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
  }
}

class RequestReadError extends Error {
  constructor() {
    super('Failed to read request body');
  }
}

function sendJson(res, statusCode, body, onFinish) {
  const json = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.end(json, onFinish);
}

function isMatchingLocalOrigin(rawUrl, host, expectedProtocol) {
  if (!host) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.host.toLowerCase() === host.toLowerCase() &&
      parsed.protocol === expectedProtocol
    );
  } catch {
    return false;
  }
}

function isSameOriginLocalRequest(req) {
  const method = (req?.method || 'GET').toUpperCase();
  const isSafe = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const headers = req?.headers;
  if (!headers) return isSafe;

  const fetchSite = String(headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    return false;
  }

  const host = headers.host ? String(headers.host).trim() : '';
  const origin = headers.origin ? String(headers.origin).trim() : '';
  const expectedProtocol = req?.socket?.encrypted ? 'https:' : 'http:';

  if (origin) {
    return isMatchingLocalOrigin(origin, host, expectedProtocol);
  }

  if (isSafe) {
    return true;
  }

  // Unsupported methods without explicit cross-origin headers fall through to 405
  if (method !== 'PUT') {
    return true;
  }

  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }

  const referer = headers.referer ? String(headers.referer).trim() : '';
  if (referer) {
    return isMatchingLocalOrigin(referer, host, expectedProtocol);
  }

  return fetchSite === 'same-origin' && Boolean(host);
}

function readRequestBody(req) {
  const lenHeader = req?.headers?.['content-length'];
  if (lenHeader !== undefined) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > MAX_BACKUP_BYTES) {
      return Promise.reject(new PayloadTooLargeError());
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BACKUP_BYTES) {
        settled = true;
        chunks.length = 0;
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => {
      if (settled) return;
      settled = true;
      reject(new RequestReadError());
    });
  });
}

/**
 * Creates a Connect/Node HTTP handler for GET & PUT on the local attendance JSON file.
 */
export function createAttendanceFileHandler(rootDir) {
  const dataFilePath = path.resolve(rootDir, 'data', 'attendance.json');
  let writeChain = Promise.resolve();

  const writeAtomic = async (payload) => {
    const dir = path.dirname(dataFilePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = path.join(
      dir,
      `attendance.json.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
    );
    const formatted = JSON.stringify(payload, null, 2) + '\n';
    try {
      await fs.writeFile(tmpPath, formatted, 'utf8');
      await fs.rename(tmpPath, dataFilePath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
  };

  return async function handleAttendanceApi(req, res) {
    if (!isSameOriginLocalRequest(req)) {
      sendJson(res, 403, { error: 'Forbidden cross-origin request.' });
      return;
    }

    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET') {
      try {
        const raw = await fs.readFile(dataFilePath, 'utf8');
        const sanitized = sanitizeBackupPayload(JSON.parse(raw));
        if (!sanitized) {
          sendJson(res, 500, { error: 'Stored attendance.json has invalid schema.' });
          return;
        }
        sendJson(res, 200, { exists: true, data: sanitized });
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          sendJson(res, 200, { exists: false });
          return;
        }
        sendJson(res, 500, { error: 'Failed to read attendance.json.' });
      }
      return;
    }

    if (method === 'PUT') {
      const contentType = req?.headers?.['content-type'];
      const mediaType = contentType
        ? String(contentType).split(';')[0].trim().toLowerCase()
        : '';
      if (mediaType !== 'application/json') {
        sendJson(res, 415, { error: 'Content-Type must be application/json.' });
        return;
      }

      let text;
      try {
        text = await readRequestBody(req);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          res.setHeader('Connection', 'close');
          sendJson(
            res,
            413,
            { error: 'Payload too large (10 MB limit).' },
            () => {
              if (typeof req.destroy === 'function') req.destroy();
            }
          );
          return;
        }
        sendJson(res, 400, { error: 'Failed to read request body.' });
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON payload.' });
        return;
      }

      const sanitized = sanitizeBackupPayload(parsed);
      if (!sanitized) {
        sendJson(res, 400, { error: 'Invalid attendance backup payload.' });
        return;
      }

      try {
        const runWrite = writeChain.then(() => writeAtomic(sanitized));
        writeChain = runWrite.catch(() => {});
        await runWrite;

        sendJson(res, 200, { ok: true, saved_at: new Date().toISOString() });
      } catch {
        sendJson(res, 500, { error: 'Failed to save attendance.json.' });
      }
      return;
    }

    res.statusCode = 405;
    res.setHeader('Allow', 'GET, PUT');
    sendJson(res, 405, { error: 'Method not allowed' });
  };
}
