import { promises as fs } from 'node:fs';
import path from 'node:path';

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB

function isValidPayload(data) {
  return (
    Boolean(data) &&
    typeof data === 'object' &&
    data.version === 1 &&
    Array.isArray(data.subjects) &&
    Array.isArray(data.statuses) &&
    Array.isArray(data.slotTypes) &&
    Array.isArray(data.sessions) &&
    (data.semesters === undefined || Array.isArray(data.semesters))
  );
}

function sendJson(res, statusCode, body) {
  const json = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(json);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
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
    await fs.writeFile(tmpPath, formatted, 'utf8');
    await fs.rename(tmpPath, dataFilePath);
  };

  return async function handleAttendanceApi(req, res) {
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET') {
      try {
        const raw = await fs.readFile(dataFilePath, 'utf8');
        const data = JSON.parse(raw);
        if (!isValidPayload(data)) {
          sendJson(res, 500, { error: 'Stored attendance.json has invalid schema.' });
          return;
        }
        sendJson(res, 200, { exists: true, data });
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          sendJson(res, 200, { exists: false });
          return;
        }
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to read attendance.json',
        });
      }
      return;
    }

    if (method === 'PUT') {
      try {
        const text = await readRequestBody(req);
        const parsed = JSON.parse(text);
        if (!isValidPayload(parsed)) {
          sendJson(res, 400, { error: 'Invalid attendance backup payload.' });
          return;
        }

        const runWrite = writeChain.then(() => writeAtomic(parsed));
        writeChain = runWrite.catch(() => {});
        await runWrite;

        sendJson(res, 200, { ok: true, saved_at: new Date().toISOString() });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Failed to save attendance.json',
        });
      }
      return;
    }

    res.statusCode = 405;
    res.setHeader('Allow', 'GET, PUT');
    sendJson(res, 405, { error: 'Method not allowed' });
  };
}

