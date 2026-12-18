import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalCloudPreviewServer } from './local-cloud-preview.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('local-cloud-preview Node 18 Worker & D1 shim', () => {
  it('compiles worker/index.ts, serves dist/, signs up two users, syncs attendance, and runs Rooms end-to-end', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dayroll-cloud-preview-'));
    tempDirs.push(tmpDir);
    const dbFile = path.join(tmpDir, 'local-cloud-db.json');

    const { server } = await createLocalCloudPreviewServer({
      dbFilePath: dbFile,
      authSecret: 'local-test-secret-with-more-than-32-chars',
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Static HTML / SPA fallback served with security headers
      const htmlRes = await fetch(`${baseUrl}/`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('x-frame-options')).toBe('DENY');

      // Signup Alice & Bob
      const signupAlice = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          username: 'alice',
          password: 'password123',
          displayName: 'Alice',
        }),
      });
      const signupAliceText = await signupAlice.text();
      expect(signupAlice.status, signupAliceText).toBe(201);
      const aliceCookie = (signupAlice.headers.get('set-cookie') || '').split(';')[0];
      expect(aliceCookie).toContain('att_session=');

      const signupBob = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          username: 'bob',
          password: 'password123',
          displayName: 'Bob',
        }),
      });
      expect(signupBob.status).toBe(201);
      const bobCookie = (signupBob.headers.get('set-cookie') || '').split(';')[0];
      const bobAuthJson = (await signupBob.json()) as { user: { id: string } };

      // Alice saves a subject + session via /api/data
      const putAliceData = await fetch(`${baseUrl}/api/data`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          version: 1,
          exported_at: '2026-12-17T18:00:00.000Z',
          subjects: [
            {
              id: 'sub-dbms',
              name: 'DBMS',
              color: '#4285f4',
              disabled_mode: 'none',
              disabled_from: null,
              created_at: 1,
            },
          ],
          statuses: [
            {
              id: 'st-p',
              label: 'Present',
              category: 'ATTENDED',
              color: '#0b8043',
              created_at: 1,
            },
          ],
          slotTypes: [],
          sessions: [
            {
              id: 'sess-1',
              date: '2026-12-14',
              start_time: '10:30',
              end_time: '11:30',
              subject_id: 'sub-dbms',
              status_id: 'st-p',
              points: 1,
              created_at: 1,
              updated_at: 100,
            },
          ],
        }),
      });
      expect(putAliceData.status).toBe(200);

      // Alice creates a room
      const createRoom = await fetch(`${baseUrl}/api/rooms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          name: 'Sem 6 Preview',
          icon: 'mdi:school',
          iconColor: '#1a73e8',
        }),
      });
      expect(createRoom.status).toBe(201);
      const { room } = (await createRoom.json()) as {
        room: { id: string; code: string; icon?: string | null; iconColor?: string | null };
      };
      expect(room.icon).toBe('mdi:school');
      expect(room.iconColor).toBe('#1a73e8');

      // Unauthenticated visitor can load Discord-style room invite preview via compiled Worker
      const guestInviteRes = await fetch(`${baseUrl}/api/rooms/invite/${room.code}`);
      expect(guestInviteRes.status).toBe(200);
      const guestInvite = (await guestInviteRes.json()) as {
        room: { id: string | null; name: string; icon?: string | null; memberCount: number };
        inviter: { displayName: string; username: string; avatarUrl?: string | null };
        viewer: { authenticated: boolean; membershipStatus: string };
      };
      expect(guestInvite.room.id).toBeNull();
      expect(guestInvite.room.name).toBe('Sem 6 Preview');
      expect(guestInvite.room.icon).toBe('mdi:school');
      expect(guestInvite.room.memberCount).toBe(1);
      expect(guestInvite.inviter.username).toBe('alice');
      expect(guestInvite.inviter.avatarUrl).toBeNull();
      expect(guestInvite.viewer.authenticated).toBe(false);
      expect(guestInvite.viewer.membershipStatus).toBe('none');

      // Bob joins with code
      const joinBob = await fetch(`${baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: bobCookie,
        },
        body: JSON.stringify({ code: room.code }),
      });
      expect(joinBob.status).toBe(201);

      // Alice approves Bob
      const acceptBob = await fetch(
        `${baseUrl}/api/rooms/${room.id}/requests/${bobAuthJson.user.id}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: baseUrl,
            Cookie: aliceCookie,
          },
          body: JSON.stringify({ action: 'accept' }),
        }
      );
      expect(acceptBob.status).toBe(200);

      // Bob fetches room details, inherits DBMS, and gets suggestion in feed
      const detailRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
        headers: { Cookie: bobCookie },
      });
      expect(detailRes.status).toBe(200);
      const detail = (await detailRes.json()) as {
        room: { icon?: string | null; iconColor?: string | null };
        members: Array<{ user: { id: string }; subjects: Array<{ id: string; name: string }> }>;
      };
      expect(detail.room.icon).toBe('mdi:school');
      expect(detail.room.iconColor).toBe('#1a73e8');
      const aliceMember = detail.members.find((m) => m.subjects.length > 0)!;
      expect(aliceMember.subjects[0].name).toBe('DBMS');

      const saveInh = await fetch(`${baseUrl}/api/rooms/${room.id}/inheritances`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: bobCookie,
        },
        body: JSON.stringify({
          items: [
            {
              sourceUserId: aliceMember.user.id,
              sourceSubjectId: 'sub-dbms',
              sourceSubjectName: 'DBMS',
              localSubjectId: 'bob-local-dbms',
            },
          ],
        }),
      });
      expect(saveInh.status).toBe(200);

      const feedRes = await fetch(`${baseUrl}/api/rooms/feed`, {
        headers: { Cookie: bobCookie },
      });
      expect(feedRes.status).toBe(200);
      const feed = (await feedRes.json()) as {
        suggestions: Array<{ sourceSubjectName: string; start_time: string }>;
      };
      expect(feed.suggestions).toHaveLength(1);
      expect(feed.suggestions[0]).toMatchObject({
        sourceSubjectName: 'DBMS',
        start_time: '10:30',
      });

      // Stale If-Match triggers 409 Conflict via local D1 shim
      const stalePut = await fetch(`${baseUrl}/api/data`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: aliceCookie,
          'If-Match': '"2000-01-01T00:00:00.000Z"',
        },
        body: JSON.stringify({
          version: 1,
          subjects: [],
          statuses: [],
          slotTypes: [],
          sessions: [],
        }),
      });
      expect(stalePut.status).toBe(409);

      // Alice creates, updates, views publicly as Bob, and revokes a setup share link
      const createShareRes = await fetch(`${baseUrl}/api/shares/mine`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          ttlHours: 168,
          payload: {
            version: 1,
            title: 'Sem 8 Pack',
            subjects: [
              { id: 'sub-1', name: 'DBMS', color: '#1a73e8', semester_id: null },
            ],
            settings: { target_percentage: 80 },
          },
        }),
      });
      expect(createShareRes.status).toBe(200);
      const createShareJson = (await createShareRes.json()) as {
        active: { code: string; title: string | null };
      };
      expect(createShareJson.active.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

      const publicShareRes = await fetch(
        `${baseUrl}/api/shares/${encodeURIComponent(createShareJson.active.code)}`
      );
      expect(publicShareRes.status).toBe(200);
      const publicShareJson = (await publicShareRes.json()) as {
        share: { title: string; counts: { subjects: number } };
        sender: { username: string; avatarUrl: string | null };
      };
      expect(publicShareJson.share.title).toBe('Sem 8 Pack');
      expect(publicShareJson.share.counts.subjects).toBe(1);
      expect(publicShareJson.sender.username).toBe('alice');
      expect(publicShareJson.sender.avatarUrl).toBeNull();

      const revokeShareRes = await fetch(`${baseUrl}/api/shares/mine`, {
        method: 'DELETE',
        headers: { Origin: baseUrl, Cookie: aliceCookie },
      });
      expect(revokeShareRes.status).toBe(200);
      const afterRevokeRes = await fetch(
        `${baseUrl}/api/shares/${encodeURIComponent(createShareJson.active.code)}`
      );
      expect(afterRevokeRes.status).toBe(404);

      // Non-loopback Host header is rejected with 403 (prevents HTTPS open redirect)
      const evilHostRes = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            path: '/',
            method: 'GET',
            headers: { Host: 'evil.example' },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () =>
              resolve({
                statusCode: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
          }
        );
        req.on('error', reject);
        req.end();
      });
      expect(evilHostRes.statusCode).toBe(403);
      expect(evilHostRes.body).toBe('Forbidden host');

      // userinfo@evil Host header cannot bypass loopback check to trigger open redirect
      const userinfoHostRes = await new Promise<{ statusCode: number; body: string }>(
        (resolve, reject) => {
          const req = http.request(
            {
              host: '127.0.0.1',
              port,
              path: '/',
              method: 'GET',
              headers: { Host: `localhost:${port}@evil.example` },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (c) => chunks.push(c));
              res.on('end', () =>
                resolve({
                  statusCode: res.statusCode ?? 0,
                  body: Buffer.concat(chunks).toString('utf8'),
                })
              );
            }
          );
          req.on('error', reject);
          req.end();
        }
      );
      expect(userinfoHostRes.statusCode).toBe(403);
      expect(userinfoHostRes.body).toBe('Forbidden host');

      // Oversized body (> 10 MB Content-Length) rejected with 413 before buffering
      const tooLargeRes = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            path: '/api/data',
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Origin: baseUrl,
              Cookie: aliceCookie,
              'Content-Length': String(11 * 1024 * 1024),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () =>
              resolve({
                statusCode: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
          }
        );
        req.on('error', reject);
        req.end('{}');
      });
      expect(tooLargeRes.statusCode).toBe(413);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
