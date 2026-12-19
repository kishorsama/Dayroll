import type { CloudEnv, D1DatabaseLike } from './auth';
import { ensurePushSubscriptionsTable } from './notificationsSchema';

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  session_id?: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface ValidatedPushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushNotificationPayload {
  type: 'room_join_request' | 'room_join_accepted' | 'room_join_rejected';
  title: string;
  body: string;
  url: string;
  tag: string;
}

interface VapidConfig {
  publicKeyBase64Url: string;
  publicKeyBytes: Uint8Array;
  privateKeyBase64Url: string;
  subject: string;
}

const MAX_ENDPOINT_LENGTH = 2048;
const PUSH_TIMEOUT_MS = 8000;
const VAPID_EXP_SECONDS = 12 * 60 * 60; // 12 hours
const RECORD_SIZE_BYTES = 4096;
const TEXT_ENCODER = new TextEncoder();

function getCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API is unavailable in this runtime.');
  }
  return globalThis.crypto;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  const cleaned = input.trim();
  if (!/^[A-Za-z0-9\-_]+={0,2}$/.test(cleaned)) return null;
  try {
    const normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const binary = atob(normalized + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const arr of arrays) total += arr.byteLength;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    merged.set(arr, offset);
    offset += arr.byteLength;
  }
  return merged;
}

const DISALLOWED_APPLE_PUSH_HOSTS = new Set([
  'api.push.apple.com',
  'gateway.push.apple.com',
  'api.sandbox.push.apple.com',
  'gateway.sandbox.push.apple.com',
]);

const MAX_PUSH_RELATIVE_URL_LENGTH = 256;

function isAllowedPushEndpointUrl(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;
  if (!pathname || pathname.includes('..') || pathname.includes('\\')) {
    return false;
  }

  if (host === 'fcm.googleapis.com') {
    return /^\/(?:fcm\/send|wp)\/[^/]+/.test(pathname);
  }
  if (host.endsWith('.push.services.mozilla.com')) {
    return /^\/wpush\/v[12]\/[^/]+/.test(pathname);
  }
  if (
    host === 'web.push.apple.com' ||
    (host.endsWith('.push.apple.com') && !DISALLOWED_APPLE_PUSH_HOSTS.has(host))
  ) {
    return parsed.search === '' && /^\/[A-Za-z0-9\-_~]+(?:\/[A-Za-z0-9\-_~]+)?$/.test(pathname);
  }
  if (host.endsWith('.notify.windows.com')) {
    return (pathname === '/w/' || pathname === '/w') && Boolean(parsed.searchParams.get('token'));
  }
  return false;
}

export function sanitizePushRelativeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_PUSH_RELATIVE_URL_LENGTH ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return '/';
  }
  try {
    const resolved = new URL(trimmed, 'https://placeholder.invalid');
    if (resolved.origin !== 'https://placeholder.invalid') {
      return '/';
    }
    return resolved.pathname + resolved.search + resolved.hash;
  } catch {
    return '/';
  }
}

export function validatePushEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ENDPOINT_LENGTH) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.port || parsed.hash) return null;
  if (!isAllowedPushEndpointUrl(parsed)) return null;
  return parsed.toString();
}

export function validatePushSubscriptionInput(
  raw: unknown
): ValidatedPushSubscriptionInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const endpoint = validatePushEndpoint(obj.endpoint);
  if (!endpoint) return null;

  const keys = obj.keys;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
  const keysObj = keys as Record<string, unknown>;
  if (typeof keysObj.p256dh !== 'string' || typeof keysObj.auth !== 'string') {
    return null;
  }

  const p256dhBytes = base64UrlToBytes(keysObj.p256dh);
  const authBytes = base64UrlToBytes(keysObj.auth);
  if (!p256dhBytes || p256dhBytes.byteLength !== 65 || p256dhBytes[0] !== 0x04) {
    return null;
  }
  if (!authBytes || authBytes.byteLength !== 16) {
    return null;
  }

  return {
    endpoint,
    p256dh: bytesToBase64Url(p256dhBytes),
    auth: bytesToBase64Url(authBytes),
  };
}

function getVapidConfig(env?: CloudEnv): VapidConfig | null {
  const pubRaw = env?.VAPID_PUBLIC_KEY?.trim();
  const privRaw = env?.VAPID_PRIVATE_KEY?.trim();
  const subjectRaw = env?.VAPID_SUBJECT?.trim();
  if (!pubRaw || !privRaw || !subjectRaw) return null;
  if (!/^mailto:.+@.+\..+$/i.test(subjectRaw) && !/^https:\/\/.+/i.test(subjectRaw)) {
    return null;
  }

  const pubBytes = base64UrlToBytes(pubRaw);
  if (!pubBytes || pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
    return null;
  }

  const privBytes = base64UrlToBytes(privRaw);
  if (!privBytes || (privBytes.byteLength !== 32 && privBytes.byteLength < 60)) {
    return null;
  }

  return {
    publicKeyBase64Url: bytesToBase64Url(pubBytes),
    publicKeyBytes: pubBytes,
    privateKeyBase64Url: bytesToBase64Url(privBytes),
    subject: subjectRaw,
  };
}

export function isPushConfigured(env?: CloudEnv): boolean {
  return getVapidConfig(env) !== null;
}

export function getVapidPublicKey(env?: CloudEnv): string | null {
  return getVapidConfig(env)?.publicKeyBase64Url ?? null;
}

async function importVapidPrivateKey(config: VapidConfig): Promise<CryptoKey> {
  const privBytes = base64UrlToBytes(config.privateKeyBase64Url);
  if (!privBytes) {
    throw new Error('Invalid VAPID private key encoding.');
  }

  const subtle = getCrypto().subtle;
  if (privBytes.byteLength === 32) {
    const x = bytesToBase64Url(config.publicKeyBytes.slice(1, 33));
    const y = bytesToBase64Url(config.publicKeyBytes.slice(33, 65));
    return subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: 'P-256',
        x,
        y,
        d: bytesToBase64Url(privBytes),
        ext: true,
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );
  }

  return subtle.importKey(
    'pkcs8',
    privBytes as BufferSource,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

export async function createVapidAuthorizationHeader(
  endpoint: string,
  env: CloudEnv,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const config = getVapidConfig(env);
  if (!config) {
    throw new Error('VAPID Web Push credentials are not configured.');
  }
  const aud = new URL(endpoint).origin;
  const header = bytesToBase64Url(
    TEXT_ENCODER.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const claims = bytesToBase64Url(
    TEXT_ENCODER.encode(
      JSON.stringify({
        aud,
        exp: nowSec + VAPID_EXP_SECONDS,
        sub: config.subject,
      })
    )
  );
  const signingInput = `${header}.${claims}`;
  const key = await importVapidPrivateKey(config);
  const sig = new Uint8Array(
    await getCrypto().subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      TEXT_ENCODER.encode(signingInput)
    )
  );
  return `vapid t=${signingInput}.${bytesToBase64Url(sig)}, k=${config.publicKeyBase64Url}`;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const subtle = getCrypto().subtle;
  const key = await subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign('HMAC', key, data as BufferSource);
  return new Uint8Array(sig);
}

async function hkdfSingleBlock(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const prk = await hmacSha256(salt, ikm);
  const okm = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return okm.slice(0, length);
}

/**
 * Encrypts a UTF-8 Web Push message body using RFC 8291 (`aes128gcm` content coding).
 */
export async function encryptWebPushPayload(
  plaintext: string,
  p256dhBase64Url: string,
  authBase64Url: string
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToBytes(p256dhBase64Url);
  const authSecret = base64UrlToBytes(authBase64Url);
  if (!uaPublicBytes || uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh key.');
  }
  if (!authSecret || authSecret.byteLength !== 16) {
    throw new Error('Invalid subscriber auth secret.');
  }

  const cryptoApi = getCrypto();
  const subtle = cryptoApi.subtle;

  const uaPublicKey = await subtle.importKey(
    'raw',
    uaPublicBytes as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const asKeyPair = (await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;
  const asPublicBytes = new Uint8Array(
    await subtle.exportKey('raw', asKeyPair.publicKey)
  );
  const ecdhSecret = new Uint8Array(
    await subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  );

  // RFC 8291 Section 3.4: derive IKM from auth_secret + ECDH shared secret
  const keyInfo = concatBytes(
    TEXT_ENCODER.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdfSingleBlock(authSecret, ecdhSecret, keyInfo, 32);

  // RFC 8188 Section 2: derive CEK and nonce from random 16-byte salt + IKM
  const salt = new Uint8Array(16);
  cryptoApi.getRandomValues(salt);
  const cek = await hkdfSingleBlock(
    salt,
    ikm,
    TEXT_ENCODER.encode('Content-Encoding: aes128gcm\0'),
    16
  );
  const nonce = await hkdfSingleBlock(
    salt,
    ikm,
    TEXT_ENCODER.encode('Content-Encoding: nonce\0'),
    12
  );

  const cekKey = await subtle.importKey(
    'raw',
    cek as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const plaintextBytes = TEXT_ENCODER.encode(plaintext);
  // RFC 8188 single record: plaintext + delimiter(1) + AES-GCM tag(16) <= rs
  if (plaintextBytes.byteLength + 1 + 16 > RECORD_SIZE_BYTES) {
    throw new Error('Web Push payload exceeds maximum single-record size.');
  }
  const padded = concatBytes(plaintextBytes, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, tagLength: 128 },
      cekKey,
      padded as BufferSource
    )
  );

  // RFC 8188 content-coding header: salt(16) || rs(4, BE) || idlen(1) || keyid(65)
  const recordHeader = new Uint8Array(16 + 4 + 1 + asPublicBytes.byteLength);
  recordHeader.set(salt, 0);
  new DataView(recordHeader.buffer).setUint32(16, RECORD_SIZE_BYTES, false);
  recordHeader[20] = asPublicBytes.byteLength;
  recordHeader.set(asPublicBytes, 21);

  return concatBytes(recordHeader, ciphertext);
}

async function fetchPushWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = PUSH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function sendPushToSubscription(
  sub: PushSubscriptionRecord,
  payload: PushNotificationPayload,
  env: CloudEnv
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  const validatedEndpoint = validatePushEndpoint(sub.endpoint);
  if (!validatedEndpoint) {
    return { ok: false, status: 0, gone: true };
  }

  const sanitizedPayload: PushNotificationPayload = {
    type: payload.type,
    title: payload.title.trim().slice(0, 80),
    body: payload.body.trim().slice(0, 180),
    url: sanitizePushRelativeUrl(payload.url),
    tag: payload.tag.trim().slice(0, 100),
  };

  const [encryptedBody, authorization] = await Promise.all([
    encryptWebPushPayload(JSON.stringify(sanitizedPayload), sub.p256dh, sub.auth),
    createVapidAuthorizationHeader(validatedEndpoint, env),
  ]);

  const res = await fetchPushWithTimeout(validatedEndpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body: encryptedBody as BodyInit,
  });

  void res.body?.cancel?.().catch(() => {});

  return {
    ok: res.ok,
    status: res.status,
    gone: res.status === 404 || res.status === 410,
  };
}

async function isLinkedSessionActive(
  db: D1DatabaseLike,
  userId: string,
  sessionId: string
): Promise<boolean> {
  const nowSec = Math.floor(Date.now() / 1000);
  const sess = await db
    .prepare('SELECT id, expires_at FROM auth_sessions WHERE id = ? AND user_id = ?')
    .bind(sessionId, userId)
    .first<{ id: string; expires_at: number }>();
  return Boolean(sess && sess.expires_at > nowSec);
}

export async function sendPushToUser(
  db: D1DatabaseLike,
  env: CloudEnv,
  userId: string,
  payload: PushNotificationPayload
): Promise<{ sent: number; removed: number }> {
  if (!isPushConfigured(env)) {
    return { sent: 0, removed: 0 };
  }

  await ensurePushSubscriptionsTable(db);
  const stmt = db
    .prepare(
      'SELECT id, user_id, session_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?'
    )
    .bind(userId);
  let rows: PushSubscriptionRecord[] = [];
  if (typeof stmt.all === 'function') {
    const res = await stmt.all<PushSubscriptionRecord>();
    rows = Array.isArray(res?.results) ? res.results : [];
  } else {
    const one = await stmt.first<PushSubscriptionRecord>();
    if (one) rows = [one];
  }

  if (rows.length === 0) {
    return { sent: 0, removed: 0 };
  }

  let sent = 0;
  let removed = 0;
  await Promise.allSettled(
    rows.map(async (sub) => {
      try {
        if (typeof sub.session_id === 'string' && sub.session_id) {
          const active = await isLinkedSessionActive(db, userId, sub.session_id);
          if (!active) {
            await db
              .prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?')
              .bind(sub.id, userId)
              .run();
            removed += 1;
            return;
          }
        }
        const result = await sendPushToSubscription(sub, payload, env);
        if (result.ok) {
          sent += 1;
        } else if (result.gone) {
          await db
            .prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?')
            .bind(sub.id, userId)
            .run();
          removed += 1;
        }
      } catch (err) {
        console.error('[push] Failed to deliver notification:', err);
      }
    })
  );

  return { sent, removed };
}

