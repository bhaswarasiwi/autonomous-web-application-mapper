/**
 * URL normalization, templating, and redaction.
 * Spec §8.1
 */

const TRACKING_KEYS = /^(utm_|fbclid|gclid|mc_|_ga)/i;
const SECRET_KEYS = /token|key|secret|sig(nature)?|auth|code|password|session|jwt/i;

// Patterns for path parameter detection
const DIGIT_ONLY = /^\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const HEX_LONG = /^[0-9a-f]{16,}$/i;
const BASE64URL_LONG = /^[A-Za-z0-9_-]{20,}$/;

export interface NormalizedUrl {
  raw_redacted: string;
  origin: string;
  route_template: string;
  query_keys: string[];
  normalized: string;
}

export function normalizeUrl(
  input: string,
  base: string,
  opts: { hashRouting?: boolean; pathParamPatterns?: string[] } = {},
): NormalizedUrl {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    throw new Error(`Invalid URL: "${input}" (base: "${base}"`);
  }

  // 1. Lowercase scheme+host, drop default ports
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === 'https:' && url.port === '443') ||
      (url.protocol === 'http:' && url.port === '80')) {
    url.port = '';
  }

  // 2. Handle hash routing
  let pathname = url.pathname;
  if (opts.hashRouting && url.hash.startsWith('#/')) {
    pathname = url.hash.slice(1);
    url.hash = '';
  } else {
    url.hash = '';
  }

  // 3. Normalize pathname
  pathname = decodeUnreserved(pathname)
    .replace(/\/+/g, '/')
    .replace(/\/+$/, '') || '/';

  // 3b. Bug #4 fix: Canonicalize default document (index.html → /)
  // Prevents /index.html and / from being registered as separate states
  pathname = pathname.replace(/\/index\.html?$/i, '') || '/';

  // 4. Route template: replace dynamic segments
  let templatedPath = pathname;
  const customPatterns = (opts.pathParamPatterns ?? []).map((p) => new RegExp(p));

  // 4a. Apply full-path custom patterns that contain '/' (e.g. ^/brand_products/[^/]+$)
  for (const p of customPatterns) {
    if (p.source.includes('/')) {
      const match = templatedPath.match(p);
      if (match) {
        if (match[1]) {
          templatedPath = templatedPath.replace(match[1], '{param}');
        } else {
          templatedPath = templatedPath.replace(/\/([^/]+)$/, '/{param}');
        }
      }
    }
  }

  // 4b. Apply segment-level patterns
  const segPatterns = customPatterns.filter((p) => !p.source.includes('/'));
  const basePathTemplate = templatedPath
    .split('/')
    .map((seg) => {
      if (!seg) return seg;
      if (seg === '{param}') return seg;
      if (DIGIT_ONLY.test(seg)) return '{id}';
      if (UUID.test(seg)) return '{id}';
      if (ULID.test(seg)) return '{id}';
      if (HEX_LONG.test(seg)) return '{token}';
      if (BASE64URL_LONG.test(seg)) return '{token}';
      for (const p of segPatterns) if (p.test(seg)) return '{param}';
      return seg;
    })
    .join('/');

  // 4c. Apply query-param semantic route templating (Phase 9.2.2)
  const functionalQueryEntries: string[] = [];
  for (const [k, v] of url.searchParams) {
    if (TRACKING_KEYS.test(k) || SECRET_KEYS.test(k)) continue;
    const queryPair = `${k}=${v}`;
    const customMatch = customPatterns.some((p) => p.test(queryPair) || p.test(`?${queryPair}`) || p.test(`&${queryPair}`));
    const isFunctionalId = /^(idp_|id|item_id|product_id|prod_id)$/i.test(k) && (DIGIT_ONLY.test(v) || UUID.test(v) || ULID.test(v));
    if (customMatch || isFunctionalId) {
      const templateVal = DIGIT_ONLY.test(v) || UUID.test(v) || ULID.test(v) ? '{id}' : '{param}';
      functionalQueryEntries.push(`${k}=${templateVal}`);
    }
  }

  const route_template = functionalQueryEntries.length > 0
    ? `${basePathTemplate}?${functionalQueryEntries.sort().join('&')}`
    : basePathTemplate;

  // 5. Query: sort, remove tracking
  const sortedKeys: string[] = [];
  const params = new URLSearchParams();
  const allKeys = [...url.searchParams.keys()].filter(
    (k) => !TRACKING_KEYS.test(k),
  ).sort();
  for (const k of allKeys) {
    const v = url.searchParams.get(k) ?? '';
    params.set(k, v);
    sortedKeys.push(k);
  }

  const origin = `${url.protocol}//${url.host}`;

  // 6. normalized: origin + route_template + remaining query keys with values masked
  const otherKeys = sortedKeys.filter((k) => !functionalQueryEntries.some((fq) => fq.startsWith(`${k}=`)));
  const otherMasked = otherKeys.length
    ? (route_template.includes('?') ? '&' : '?') + otherKeys.map((k) => `${k}={v}`).join('&')
    : '';
  const normalized = `${origin}${route_template}${otherMasked}`;

  // 7. raw_redacted: redact secret query values
  const redactedParams = new URLSearchParams();
  for (const [k, v] of url.searchParams) {
    if (TRACKING_KEYS.test(k)) continue;
    redactedParams.set(k, SECRET_KEYS.test(k) ? '[REDACTED]' : v);
  }
  const redactedSearch = redactedParams.size > 0 ? '?' + redactedParams.toString() : '';
  const raw_redacted = `${origin}${pathname}${redactedSearch}`;

  return { raw_redacted, origin, route_template, query_keys: sortedKeys, normalized };
}

/** Redact secret key values from any URL string */
export function redactUrl(input: string): string {
  try {
    const url = new URL(input);
    const out = new URLSearchParams();
    for (const [k, v] of url.searchParams) {
      out.set(k, SECRET_KEYS.test(k) ? '[REDACTED]' : v);
    }
    url.search = out.size > 0 ? out.toString() : '';
    return url.toString();
  } catch {
    return input; // not a valid URL, return as-is
  }
}

/** Redact long opaque tokens from evidence strings */
export function redactEvidence(text: string): string {
  return text.replace(/[A-Za-z0-9_-]{24,}/g, '[REDACTED]');
}

function decodeUnreserved(s: string): string {
  // Decode unreserved chars: A-Z a-z 0-9 - _ . ~
  return s.replace(/%([0-9A-F]{2})/gi, (_, hex) => {
    const code = parseInt(hex, 16);
    if (
      (code >= 65 && code <= 90) || // A-Z
      (code >= 97 && code <= 122) || // a-z
      (code >= 48 && code <= 57) || // 0-9
      code === 45 || code === 95 || code === 46 || code === 126 // - _ . ~
    ) {
      return String.fromCharCode(code);
    }
    return `%${hex.toUpperCase()}`;
  });
}
