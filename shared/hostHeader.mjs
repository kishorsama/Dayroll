export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Extracts and validates the normalized hostname from an HTTP Host header,
 * rejecting userinfo (`@`), paths, queries, whitespace, or malformed syntax.
 */
export function extractValidatedHostname(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return '';
  const trimmed = hostHeader.trim();
  if (!trimmed || /[\s@/\\?#]/.test(trimmed)) return '';
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash ||
      !parsed.hostname
    ) {
      return '';
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Validates that an incoming Host header is well-formed and permitted for the bound address.
 */
export function isAllowedHostHeader(hostHeader, boundHost = '127.0.0.1') {
  const hostname = extractValidatedHostname(hostHeader);
  if (!hostname) {
    return false;
  }
  const normalizedBound = String(boundHost || '').trim().toLowerCase();
  if (LOOPBACK_HOSTS.has(normalizedBound)) {
    return LOOPBACK_HOSTS.has(hostname);
  }
  if (
    normalizedBound === '0.0.0.0' ||
    normalizedBound === '::' ||
    normalizedBound === '[::]'
  ) {
    return true;
  }
  return hostname === normalizedBound || hostname === `[${normalizedBound}]`;
}
