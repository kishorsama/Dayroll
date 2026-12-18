import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAllowedHostHeader, serveStatic } from '../server.mjs';
import { createAttendanceFileHandler } from './storage.mjs';

function invokeHandler(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  body?: string,
  headers: Record<string, string> = {}
): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const reqStream = new PassThrough() as PassThrough & {
      method: string;
      headers: Record<string, string>;
    };
    reqStream.method = method;
    reqStream.headers = headers;

    const resHeaders: Record<string, string> = {};
    const chunks: Buffer[] = [];

    const resMock = {
      statusCode: 200,
      setHeader(name: string, val: string) {
        resHeaders[name.toLowerCase()] = val;
      },
      end(chunk?: string | Buffer, cb?: () => void) {
        if (chunk) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        cb?.();
        resolve({
          statusCode: resMock.statusCode,
          headers: resHeaders,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      },
    } as unknown as ServerResponse;

    handler(reqStream as unknown as IncomingMessage, resMock).catch(reject);

    if (body !== undefined) {
      reqStream.write(body);
    }
    reqStream.end();
  });
}

describe('local JSON file storage handler & static server hardening', () => {
  let tempDir = '';

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'attendance-storage-test-'));
  });

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('returns exists: false before any file is written, then persists and reads back valid payloads', async () => {
    const handler = createAttendanceFileHandler(tempDir);

    const initial = await invokeHandler(handler, 'GET');
    expect(initial.statusCode).toBe(200);
    expect(JSON.parse(initial.body)).toEqual({ exists: false });

    const payload = {
      version: 1,
      exported_at: '2026-12-16T10:00:00.000Z',
      subjects: [
        { id: 's1', name: 'DBMS', disabled_mode: 'none', disabled_from: null, created_at: 1 },
      ],
      statuses: [
        { id: 'st1', label: 'P', category: 'ATTENDED', color: '#0b8043', created_at: 1 },
      ],
      slotTypes: [],
      sessions: [
        {
          id: 'sess1',
          date: '2026-12-16',
          start_time: '09:00',
          end_time: '10:00',
          subject_id: 's1',
          status_id: 'st1',
          points: 1,
          created_at: 1,
          updated_at: 1,
        },
      ],
    };

    const putRes = await invokeHandler(handler, 'PUT', JSON.stringify(payload), {
      host: '127.0.0.1:4173',
      origin: 'http://127.0.0.1:4173',
      'content-type': 'application/json',
    });
    expect(putRes.statusCode).toBe(200);
    expect(JSON.parse(putRes.body).ok).toBe(true);

    // Verify file exists on disk with pretty formatting and no leftover temp files
    const dataDirFiles = await fs.readdir(path.join(tempDir, 'data'));
    expect(dataDirFiles).toEqual(['attendance.json']);

    const afterPut = await invokeHandler(handler, 'GET');
    expect(afterPut.statusCode).toBe(200);
    const parsedAfter = JSON.parse(afterPut.body);
    expect(parsedAfter.exists).toBe(true);
    expect(parsedAfter.data.sessions).toHaveLength(1);
    expect(parsedAfter.data.subjects[0].name).toBe('DBMS');
  });

  it('rejects cross-origin requests, invalid schemas, oversized bodies (413), and unsupported methods', async () => {
    const handler = createAttendanceFileHandler(tempDir);

    const crossOrigin = await invokeHandler(handler, 'PUT', '{}', {
      host: '127.0.0.1:4173',
      origin: 'https://evil.example',
      'content-type': 'application/json',
    });
    expect(crossOrigin.statusCode).toBe(403);

    // Fail-closed when PUT lacks Origin, Referer, and Sec-Fetch-Site: same-origin
    const missingProvenancePut = await invokeHandler(handler, 'PUT', '{}', {
      host: '127.0.0.1:4173',
      'content-type': 'application/json',
    });
    expect(missingProvenancePut.statusCode).toBe(403);

    // Scheme mismatch on same host is rejected
    const wrongSchemePut = await invokeHandler(handler, 'PUT', '{}', {
      host: '127.0.0.1:4173',
      origin: 'https://127.0.0.1:4173',
      'content-type': 'application/json',
    });
    expect(wrongSchemePut.statusCode).toBe(403);

    // Missing Content-Type on PUT is rejected with 415
    const missingCt = await invokeHandler(handler, 'PUT', '{}', {
      host: '127.0.0.1:4173',
      origin: 'http://127.0.0.1:4173',
    });
    expect(missingCt.statusCode).toBe(415);

    const badCt = await invokeHandler(handler, 'PUT', '{}', {
      host: '127.0.0.1:4173',
      origin: 'http://127.0.0.1:4173',
      'content-type': 'text/plain',
    });
    expect(badCt.statusCode).toBe(415);

    const badPut = await invokeHandler(
      handler,
      'PUT',
      JSON.stringify({ version: 99 }),
      {
        host: '127.0.0.1:4173',
        origin: 'http://127.0.0.1:4173',
        'content-type': 'application/json',
      }
    );
    expect(badPut.statusCode).toBe(400);

    const oversized = await invokeHandler(handler, 'PUT', '{}', {
      host: '127.0.0.1:4173',
      origin: 'http://127.0.0.1:4173',
      'content-type': 'application/json',
      'content-length': String(12 * 1024 * 1024),
    });
    expect(oversized.statusCode).toBe(413);

    const badMethod = await invokeHandler(handler, 'POST');
    expect(badMethod.statusCode).toBe(405);
  });

  it('guards static server against malformed URI crashes, DNS rebinding hosts, and attaches CSP headers', async () => {
    // DNS rebinding & Host parser-differential checks
    expect(isAllowedHostHeader('127.0.0.1:4173', '127.0.0.1')).toBe(true);
    expect(isAllowedHostHeader('localhost:4173', '127.0.0.1')).toBe(true);
    expect(isAllowedHostHeader('[::1]:4173', '127.0.0.1')).toBe(true);
    expect(isAllowedHostHeader('evil.example:4173', '127.0.0.1')).toBe(false);
    expect(isAllowedHostHeader('localhost:4173@evil.example', '127.0.0.1')).toBe(false);
    expect(isAllowedHostHeader('localhost:4173/evil', '127.0.0.1')).toBe(false);
    expect(isAllowedHostHeader('localhost:4173@evil.example', '0.0.0.0')).toBe(false);
    expect(isAllowedHostHeader('192.168.1.5:4173', '0.0.0.0')).toBe(true);
    expect(isAllowedHostHeader('evil.example:4173', 'app.internal')).toBe(false);
    expect(isAllowedHostHeader('app.internal:4173', 'app.internal')).toBe(true);

    const distDir = path.join(tempDir, 'dist');
    await fs.mkdir(distDir, { recursive: true });
    await fs.writeFile(path.join(distDir, 'index.html'), '<html><body>OK</body></html>');
    await fs.writeFile(path.join(distDir, '_headers'), '/*\n  X-Frame-Options: DENY\n');

    const runStatic = async (reqPath: string) => {
      const headers: Record<string, string> = {};
      const chunks: Buffer[] = [];
      let statusCode = 200;
      const resMock = {
        get statusCode() {
          return statusCode;
        },
        set statusCode(code: number) {
          statusCode = code;
        },
        setHeader(name: string, val: string) {
          headers[name.toLowerCase()] = val;
        },
        end(chunk?: string | Buffer) {
          if (chunk) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        },
      } as unknown as ServerResponse;

      await serveStatic(reqPath, resMock, distDir);
      return { statusCode, headers, body: Buffer.concat(chunks).toString('utf8') };
    };

    // Malformed percent encoding returns 400 cleanly instead of throwing URIError
    const badUri = await runStatic('/%E0%A4%A');
    expect(badUri.statusCode).toBe(400);

    // _headers metadata file is not served publicly
    const metaFile = await runStatic('/_headers');
    expect(metaFile.statusCode).toBe(404);

    // HTML includes CSP and security headers
    const html = await runStatic('/');
    expect(html.statusCode).toBe(200);
    expect(html.headers['content-security-policy']).toContain("script-src 'self'");
    expect(html.headers['x-frame-options']).toBe('DENY');
    expect(html.headers['x-content-type-options']).toBe('nosniff');
  });
});
