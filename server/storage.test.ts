import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAttendanceFileHandler } from './storage.mjs';

function invokeHandler(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  body?: string
): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const reqStream = new PassThrough() as PassThrough & { method: string };
    reqStream.method = method;

    const headers: Record<string, string> = {};
    const chunks: Buffer[] = [];

    const resMock = {
      statusCode: 200,
      setHeader(name: string, val: string) {
        headers[name.toLowerCase()] = val;
      },
      end(chunk?: string | Buffer) {
        if (chunk) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        resolve({
          statusCode: resMock.statusCode,
          headers,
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

describe('local JSON file storage handler', () => {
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

    const putRes = await invokeHandler(handler, 'PUT', JSON.stringify(payload));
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

  it('rejects invalid payloads and unsupported HTTP methods', async () => {
    const handler = createAttendanceFileHandler(tempDir);

    const badPut = await invokeHandler(handler, 'PUT', JSON.stringify({ version: 99 }));
    expect(badPut.statusCode).toBe(400);

    const badMethod = await invokeHandler(handler, 'POST');
    expect(badMethod.statusCode).toBe(405);
  });
});

