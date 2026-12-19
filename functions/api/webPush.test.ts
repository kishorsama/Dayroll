import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CloudEnv, D1DatabaseLike, D1PreparedStatementLike } from './auth';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  createVapidAuthorizationHeader,
  encryptWebPushPayload,
  isPushConfigured,
  sanitizePushRelativeUrl,
  sendPushToUser,
  validatePushEndpoint,
  validatePushSubscriptionInput,
  type PushSubscriptionRecord,
} from './webPush';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function generateVapidEnv() {
  const keyPair = (await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const pubRaw = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('raw', keyPair.publicKey)
  );
  const pkcs8 = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
  );
  const jwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const env: CloudEnv = {
    VAPID_PUBLIC_KEY: bytesToBase64Url(pubRaw),
    VAPID_PRIVATE_KEY: bytesToBase64Url(pkcs8),
    VAPID_SUBJECT: 'mailto:admin@dayroll.example',
  };
  return { env, keyPair, rawPrivD: jwk.d! };
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(
    await globalThis.crypto.subtle.sign('HMAC', key, data as BufferSource)
  );
}

async function decryptRfc8291(
  body: Uint8Array,
  uaKeyPair: CryptoKeyPair,
  uaPublicBytes: Uint8Array,
  authSecret: Uint8Array
): Promise<string> {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(16, false);
  expect(rs).toBe(4096);
  const idlen = body[20];
  expect(idlen).toBe(65);
  const asPublicBytes = body.slice(21, 21 + idlen);
  const ciphertext = body.slice(21 + idlen);

  const asPublicKey = await globalThis.crypto.subtle.importKey(
    'raw',
    asPublicBytes as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await globalThis.crypto.subtle.deriveBits(
      { name: 'ECDH', public: asPublicKey },
      uaKeyPair.privateKey,
      256
    )
  );

  const te = new TextEncoder();
  const keyInfo = new Uint8Array(14 + uaPublicBytes.length + asPublicBytes.length);
  keyInfo.set(te.encode('WebPush: info\0'), 0);
  keyInfo.set(uaPublicBytes, 14);
  keyInfo.set(asPublicBytes, 14 + uaPublicBytes.length);

  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const ikmInput = new Uint8Array(keyInfo.length + 1);
  ikmInput.set(keyInfo, 0);
  ikmInput[keyInfo.length] = 1;
  const ikm = (await hmacSha256(prkKey, ikmInput)).slice(0, 32);

  const prk = await hmacSha256(salt, ikm);
  const cekInfo = te.encode('Content-Encoding: aes128gcm\0');
  const cekInput = new Uint8Array(cekInfo.length + 1);
  cekInput.set(cekInfo, 0);
  cekInput[cekInfo.length] = 1;
  const cek = (await hmacSha256(prk, cekInput)).slice(0, 16);

  const nonceInfo = te.encode('Content-Encoding: nonce\0');
  const nonceInput = new Uint8Array(nonceInfo.length + 1);
  nonceInput.set(nonceInfo, 0);
  nonceInput[nonceInfo.length] = 1;
  const nonce = (await hmacSha256(prk, nonceInput)).slice(0, 12);

  const cekKey = await globalThis.crypto.subtle.importKey(
    'raw',
    cek as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const decrypted = new Uint8Array(
    await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, tagLength: 128 },
      cekKey,
      ciphertext as BufferSource
    )
  );
  expect(decrypted[decrypted.length - 1]).toBe(0x02);
  return new TextDecoder().decode(decrypted.slice(0, -1));
}

describe('webPush helper', () => {
  it('enforces SSRF-safe push endpoint allowlist and valid subscription keys', () => {
    expect(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(
      'https://fcm.googleapis.com/fcm/send/abc'
    );
    expect(validatePushEndpoint('https://fcm.googleapis.com/wp/abc')).toBe(
      'https://fcm.googleapis.com/wp/abc'
    );
    expect(
      validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v1/abc')
    ).toBeTruthy();
    expect(
      validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')
    ).toBeTruthy();
    expect(validatePushEndpoint('https://web.push.apple.com/abc')).toBeTruthy();
    expect(validatePushEndpoint('https://wns2-bl2p.notify.windows.com/w/?token=x')).toBeTruthy();

    // Disallowed hosts, schemes, ports, userinfo, and non-push paths/subdomains
    expect(validatePushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBeNull();
    expect(validatePushEndpoint('https://evil.example/push')).toBeNull();
    expect(validatePushEndpoint('https://127.0.0.1/push')).toBeNull();
    expect(validatePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc')).toBeNull();
    expect(validatePushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc')).toBeNull();
    expect(validatePushEndpoint('https://fcm.googleapis.com.evil.example/push')).toBeNull();
    expect(
      validatePushEndpoint('https://fcm.googleapis.com/v1/projects/victim/messages:send')
    ).toBeNull();
    expect(
      validatePushEndpoint('https://updates.push.services.mozilla.com/other/path')
    ).toBeNull();
    expect(validatePushEndpoint('https://api.push.apple.com/3/device/abc')).toBeNull();
    expect(validatePushEndpoint('https://web.push.apple.com/abc?q=1')).toBeNull();
    expect(validatePushEndpoint('https://wns2-bl2p.notify.windows.com/w/')).toBeNull();
    expect(validatePushEndpoint('https://wns2-bl2p.notify.windows.com/other/?token=x')).toBeNull();
    expect(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/../admin')).toBeNull();

    // Relative URL sanitization blocks protocol-relative, backslash, and control chars
    expect(sanitizePushRelativeUrl('/?room=abc')).toBe('/?room=abc');
    expect(sanitizePushRelativeUrl('//evil.example/x')).toBe('/');
    expect(sanitizePushRelativeUrl('/\\evil.example/x')).toBe('/');
    expect(sanitizePushRelativeUrl('https://evil.example/x')).toBe('/');
    expect(sanitizePushRelativeUrl('/?room=a\nb')).toBe('/');
    expect(sanitizePushRelativeUrl(`/${'a'.repeat(300)}`)).toBe('/');

    const validP256dh = new Uint8Array(65);
    validP256dh[0] = 0x04;
    const validAuth = new Uint8Array(16).fill(7);

    expect(
      validatePushSubscriptionInput({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: {
          p256dh: bytesToBase64Url(validP256dh),
          auth: bytesToBase64Url(validAuth),
        },
      })
    ).toBeTruthy();

    // Wrong key lengths or prefix
    expect(
      validatePushSubscriptionInput({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: {
          p256dh: bytesToBase64Url(new Uint8Array(65)), // missing 0x04
          auth: bytesToBase64Url(validAuth),
        },
      })
    ).toBeNull();
    expect(
      validatePushSubscriptionInput({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: {
          p256dh: bytesToBase64Url(validP256dh),
          auth: bytesToBase64Url(new Uint8Array(12)), // not 16 bytes
        },
      })
    ).toBeNull();
  });

  it('encrypts payloads per RFC 8291 (aes128gcm) and signs verifiable VAPID ES256 JWTs', async () => {
    const { env, keyPair, rawPrivD } = await generateVapidEnv();
    expect(isPushConfigured(env)).toBe(true);
    expect(
      isPushConfigured({ ...env, VAPID_PRIVATE_KEY: rawPrivD })
    ).toBe(true);

    // Subscriber ECDH keypair + auth secret
    const uaKeyPair = (await globalThis.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )) as CryptoKeyPair;
    const uaPublicBytes = new Uint8Array(
      await globalThis.crypto.subtle.exportKey('raw', uaKeyPair.publicKey)
    );
    const authSecret = globalThis.crypto.getRandomValues(new Uint8Array(16));

    const payload = JSON.stringify({
      type: 'room_join_accepted',
      title: 'Request accepted',
      body: 'You joined CS101.',
      url: '/?room=r-1',
      tag: 'room:r-1:accepted',
    });

    const encrypted = await encryptWebPushPayload(
      payload,
      bytesToBase64Url(uaPublicBytes),
      bytesToBase64Url(authSecret)
    );
    const decrypted = await decryptRfc8291(encrypted, uaKeyPair, uaPublicBytes, authSecret);
    expect(decrypted).toBe(payload);

    // Reject payloads exceeding single-record RFC 8188 size (4096 - 17 = 4079 bytes)
    await expect(
      encryptWebPushPayload(
        'a'.repeat(4080),
        bytesToBase64Url(uaPublicBytes),
        bytesToBase64Url(authSecret)
      )
    ).rejects.toThrow(/single-record/i);

    // Verify both PKCS#8 and raw 32-byte private key produce valid ES256 VAPID JWTs
    for (const testEnv of [env, { ...env, VAPID_PRIVATE_KEY: rawPrivD }]) {
      const authHeader = await createVapidAuthorizationHeader(
        'https://fcm.googleapis.com/fcm/send/abc',
        testEnv,
        1_800_000_000
      );
      const match = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader);
      expect(match).toBeTruthy();
      expect(match![2]).toBe(env.VAPID_PUBLIC_KEY);
      const [hdr, claims, sig] = match![1].split('.');
      const verified = await globalThis.crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        keyPair.publicKey,
        base64UrlToBytes(sig)! as BufferSource,
        new TextEncoder().encode(`${hdr}.${claims}`)
      );
      expect(verified).toBe(true);
      const decodedClaims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(claims)!));
      expect(decodedClaims).toEqual({
        aud: 'https://fcm.googleapis.com',
        exp: 1_800_043_200,
        sub: 'mailto:admin@dayroll.example',
      });
    }
  });

  it('auto-deletes stale subscriptions returning 404 or 410', async () => {
    const { env } = await generateVapidEnv();
    const uaKeyPair = (await globalThis.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )) as CryptoKeyPair;
    const pubRaw = new Uint8Array(
      await globalThis.crypto.subtle.exportKey('raw', uaKeyPair.publicKey)
    );
    const p256dh = bytesToBase64Url(pubRaw);
    const auth = bytesToBase64Url(new Uint8Array(16).fill(3));

    const nowSec = Math.floor(Date.now() / 1000);
    const sessions = new Map<string, { id: string; user_id: string; expires_at: number }>([
      ['s-active', { id: 's-active', user_id: 'u1', expires_at: nowSec + 3600 }],
      ['s-expired', { id: 's-expired', user_id: 'u1', expires_at: nowSec - 10 }],
    ]);
    const subs = new Map<string, PushSubscriptionRecord>([
      [
        'sub-ok',
        {
          id: 'sub-ok',
          user_id: 'u1',
          session_id: 's-active',
          endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
          p256dh,
          auth,
        },
      ],
      [
        'sub-gone',
        {
          id: 'sub-gone',
          user_id: 'u1',
          session_id: null,
          endpoint: 'https://fcm.googleapis.com/fcm/send/gone',
          p256dh,
          auth,
        },
      ],
      [
        'sub-expired-sess',
        {
          id: 'sub-expired-sess',
          user_id: 'u1',
          session_id: 's-expired',
          endpoint: 'https://fcm.googleapis.com/fcm/send/expired',
          p256dh,
          auth,
        },
      ],
    ]);

    const makeStmt = (q: string, bound: unknown[] = []): D1PreparedStatementLike => ({
      bind: (...vals: unknown[]) => makeStmt(q, vals),
      async first<T>() {
        if (q.includes('FROM auth_sessions WHERE id = ? AND user_id = ?')) {
          const [sid, uid] = bound as [string, string];
          const s = sessions.get(sid);
          return (s && s.user_id === uid ? s : null) as unknown as T | null;
        }
        return null as T | null;
      },
      async all<T>() {
        if (q.includes('PRAGMA table_info(push_subscriptions)')) {
          return {
            results: [{ name: 'id' }, { name: 'session_id' }] as unknown as T[],
          };
        }
        if (q.includes('FROM push_subscriptions')) {
          return {
            results: Array.from(subs.values()).filter(
              (s) => s.user_id === bound[0]
            ) as unknown as T[],
          };
        }
        return { results: [] };
      },
      async run() {
        if (q.includes('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?')) {
          const [id, uid] = bound as [string, string];
          const existing = subs.get(id);
          if (existing && existing.user_id === uid) subs.delete(id);
        }
        return { success: true };
      },
    });
    const db: D1DatabaseLike = { prepare: (q) => makeStmt(q) };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      return new Response('ok', { status: u.endsWith('/gone') ? 410 : 201 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendPushToUser(db, env, 'u1', {
      type: 'room_join_request',
      title: 'Join request',
      body: 'Bob requested to join CS101.',
      url: '/?room=r1',
      tag: 'room:r1:request:u2',
    });

    expect(res).toEqual({ sent: 1, removed: 2 });
    expect(subs.has('sub-ok')).toBe(true);
    expect(subs.has('sub-gone')).toBe(false);
    expect(subs.has('sub-expired-sess')).toBe(false);
  });
});

