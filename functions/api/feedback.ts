import {
  authenticateSession,
  buildRateLimitKeys,
  checkRateLimits,
  ensureFeedbackTable,
  getClientIp,
  getSigningSecret,
  isJsonContentType,
  jsonResponse,
  readTextWithLimit,
  recordRateLimitFailure,
  type AuthUser,
  type CloudEnv,
} from './auth';

export type FeedbackCategory = 'bug' | 'feature' | 'other';

const ALLOWED_CATEGORIES = new Set<FeedbackCategory>(['bug', 'feature', 'other']);
const MAX_FEEDBACK_BODY_BYTES = 8 * 1024;
const MIN_MESSAGE_LENGTH = 3;
export const MAX_FEEDBACK_MESSAGE_LENGTH = 1500;
const MAX_CONTEXT_LENGTH = 400;

export const FEEDBACK_RATE_LIMIT_WINDOW_SECONDS = 24 * 60 * 60;
export const FEEDBACK_RATE_LIMIT_USER_MAX = 5;
const FEEDBACK_RATE_LIMIT_IP_MAX = 15;
const DISCORD_TIMEOUT_MS = 4000;

const CATEGORY_META: Record<FeedbackCategory, { label: string; color: number }> = {
  bug: { label: 'Bug Report', color: 0xea4335 },
  feature: { label: 'Feature Idea', color: 0x1a73e8 },
  other: { label: 'General Feedback', color: 0x5f6368 },
};

function sanitizeContext(rawContext: unknown): string | null {
  if (!rawContext || typeof rawContext !== 'object' || Array.isArray(rawContext)) {
    return null;
  }
  const src = rawContext as Record<string, unknown>;
  const cleaned: Record<string, string | boolean> = {};
  for (const key of ['path', 'viewport', 'displayMode', 'platform', 'appVersion'] as const) {
    const value = src[key];
    if (typeof value === 'string') {
      const trimmed = value.trim().slice(0, 80);
      if (trimmed) cleaned[key] = trimmed;
    }
  }
  if (typeof src.standalone === 'boolean') {
    cleaned.standalone = src.standalone;
  }
  if (Object.keys(cleaned).length === 0) {
    return null;
  }
  const serialized = JSON.stringify(cleaned);
  return serialized.length <= MAX_CONTEXT_LENGTH
    ? serialized
    : serialized.slice(0, MAX_CONTEXT_LENGTH);
}

const DISCORD_WEBHOOK_HOSTS = new Set(['discord.com', 'discordapp.com']);
const DISCORD_WEBHOOK_PATH_RE = /^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/;

function getValidDiscordWebhookUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!DISCORD_WEBHOOK_HOSTS.has(parsed.hostname)) return null;
    if (parsed.port || parsed.username || parsed.password) return null;
    if (!DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)) return null;
    if (parsed.hash) return null;
    let hasInvalidParam = false;
    parsed.searchParams.forEach((value, key) => {
      if (key !== 'thread_id' || !/^\d+$/.test(value)) {
        hasInvalidParam = true;
      }
    });
    if (hasInvalidParam) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function sendDiscordFeedbackPing(
  webhookUrl: string,
  payload: {
    id: string;
    category: FeedbackCategory;
    message: string;
    user: AuthUser;
    appContext: string | null;
    createdAt: string;
  }
): Promise<boolean> {
  const meta = CATEGORY_META[payload.category];
  const userLabel =
    payload.user.displayName && payload.user.displayName !== payload.user.username
      ? `${payload.user.displayName} (@${payload.user.username})`
      : `@${payload.user.username}`;

  const fields = [
    { name: 'User', value: userLabel.slice(0, 120), inline: true },
    { name: 'Feedback ID', value: `\`${payload.id}\``, inline: true },
  ];
  if (payload.appContext) {
    fields.push({
      name: 'App Context',
      value: `\`${payload.appContext.slice(0, 250)}\``,
      inline: false,
    });
  }

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), DISCORD_TIMEOUT_MS)
    : null;

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: meta.label,
            description: payload.message,
            color: meta.color,
            fields,
            footer: { text: 'Dayroll Feedback' },
            timestamp: payload.createdAt,
          },
        ],
      }),
      signal: controller?.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Handles authenticated feedback submissions: enforces per-account rate limits,
 * persists feedback in Cloudflare D1, and optionally pings a Discord webhook.
 */
export async function handleFeedbackRequest(
  request: Request,
  env?: CloudEnv
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
  }

  if (!env?.DB) {
    return jsonResponse({ error: 'Cloudflare D1 binding "DB" is not configured.' }, 503);
  }
  if (!getSigningSecret(env)) {
    return jsonResponse(
      { error: 'Server secret "AUTH_SECRET" (min 32 chars) is not configured.' },
      503
    );
  }

  const user = await authenticateSession(request, env);
  if (!user) {
    return jsonResponse({ error: 'Sign in to Cloud Sync to send feedback.' }, 401);
  }

  await ensureFeedbackTable(env.DB);

  const clientIp = getClientIp(request);
  const userRateKey = `feedback:u:${user.id}`;
  const rateKeys = buildRateLimitKeys('feedback', clientIp, user.id);
  const blockedFor = await checkRateLimits(env.DB, rateKeys);
  if (blockedFor !== null) {
    return jsonResponse(
      {
        error: 'Daily feedback limit reached (5 per 24 hours). Please try again later.',
      },
      429,
      { 'Retry-After': String(Math.max(1, blockedFor)) }
    );
  }

  if (!isJsonContentType(request)) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }

  const rawBody = await readTextWithLimit(request, MAX_FEEDBACK_BODY_BYTES);
  if ('tooLarge' in rawBody) {
    return jsonResponse({ error: 'Request payload is too large.' }, 413);
  }
  if ('readError' in rawBody) {
    return jsonResponse({ error: 'Invalid request body.' }, 400);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody.text);
  } catch {
    return jsonResponse({ error: 'Request body must be valid JSON.' }, 400);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return jsonResponse({ error: 'Feedback payload must be a JSON object.' }, 400);
  }

  const body = parsed as Record<string, unknown>;
  const category =
    typeof body.category === 'string' && ALLOWED_CATEGORIES.has(body.category as FeedbackCategory)
      ? (body.category as FeedbackCategory)
      : null;

  if (!category) {
    return jsonResponse({ error: 'Feedback category must be bug, feature, or other.' }, 400);
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length < MIN_MESSAGE_LENGTH) {
    return jsonResponse(
      { error: `Please enter at least ${MIN_MESSAGE_LENGTH} characters.` },
      400
    );
  }
  if (message.length > MAX_FEEDBACK_MESSAGE_LENGTH) {
    return jsonResponse(
      { error: `Feedback must be ${MAX_FEEDBACK_MESSAGE_LENGTH} characters or fewer.` },
      400
    );
  }

  const appContext = sanitizeContext(body.context);
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await env.DB
    .prepare(
      `INSERT INTO user_feedback (id, user_id, username, category, message, app_context, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'new', ?)`
    )
    .bind(id, user.id, user.username, category, message, appContext, createdAt)
    .run();

  await recordRateLimitFailure(
    env.DB,
    userRateKey,
    FEEDBACK_RATE_LIMIT_USER_MAX,
    FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
    FEEDBACK_RATE_LIMIT_WINDOW_SECONDS
  );
  if (clientIp) {
    await recordRateLimitFailure(
      env.DB,
      `feedback:ip:${clientIp}`,
      FEEDBACK_RATE_LIMIT_IP_MAX,
      FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
      FEEDBACK_RATE_LIMIT_WINDOW_SECONDS
    );
  }

  const webhookUrl = getValidDiscordWebhookUrl(env.DISCORD_FEEDBACK_WEBHOOK);
  const discordNotified = webhookUrl
    ? await sendDiscordFeedbackPing(webhookUrl, {
        id,
        category,
        message,
        user,
        appContext,
        createdAt,
      })
    : false;

  return jsonResponse(
    {
      ok: true,
      id,
      created_at: createdAt,
      discordNotified,
    },
    201
  );
}

