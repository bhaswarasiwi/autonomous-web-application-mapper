import type { BrowserContext, Request, Response } from 'playwright';
import { normalizeUrl } from '../scope/url-normalizer.js';
import type { AppConfig } from '../config/schema.js';

export interface SecurityAuditItem {
  name: string;
  header: string;
  status: 'pass' | 'warning' | 'fail';
  value: string | null;
  detail: string;
  recommendation?: string;
}

export interface RecordedRequest {
  method: string;
  url: string;
  urlTemplate: string;
  origin: string;
  resourceType: string;
  status: number | null;
  contentType: string | null;
  hasAuthHeader: boolean;
  isThirdParty: boolean;
  failed: boolean;
  failureText: string | null;
  durationMs: number | null;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  securityAudit: SecurityAuditItem[];
  observedAt: string;
  /** P2: true when this request should be recorded in the endpoints table (XHR/Fetch/Document, in-scope, non-static) */
  isApiRelevant: boolean;
}

export interface NetworkRecorder {
  readonly requests: RecordedRequest[];
  detach(): void;
  drain(): RecordedRequest[];
}

const SECRET_HEADER_PATTERNS = /auth|token|cookie|key|secret|password|session/i;

/** Static file path or extension patterns to exclude from endpoint recording */
const STATIC_ASSET_PATTERN =
  /(\/static\/|\/assets\/|\/media\/|\/images?\/|\/css\/|\/fonts?\/|\/scripts?\/|\.(css|js|mjs|jsx|ts|tsx|woff2?|ttf|eot|otf|png|jpe?g|gif|webp|svg|ico|bmp|mp4|mp3|ogg|wav|pdf|zip|gz|tar))([?#].*)?$/i;

/** Infrastructure, CDN, and browser telemetry endpoints to always exclude from API recording */
const INFRA_PATH_PATTERN =
  /(\/cdn-cgi\/|\/challenge-platform\/|\/beacon(\/|$)|__cf_bm|\/telemetry(\/|$)|\/rum(\/|$))/i;

/** Resource types that are NEVER APIs */
const STATIC_RESOURCE_TYPES = new Set(['stylesheet', 'image', 'media', 'font', 'manifest', 'texttrack']);

/** P2: Resource types relevant for Backend API / endpoint recording */
const API_RESOURCE_TYPES = new Set(['xhr', 'fetch', 'document', 'other']);

/** P2: HTTP methods that mutate state — always record regardless of resource type */
const MUTATIVE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * P2: Determine if a request/response is relevant for endpoint and security recording.
 * Excludes static assets, CDN infrastructure, and third-party analytics to keep data focused on backend APIs.
 */
function isRelevantForEndpointRecording(
  method: string,
  url: string,
  resourceType: string,
  isThirdParty: boolean,
): boolean {
  // Strictly skip static resource types, static asset patterns, and CDN/infra telemetry
  if (STATIC_RESOURCE_TYPES.has(resourceType)) return false;
  if (STATIC_ASSET_PATTERN.test(url)) return false;
  if (INFRA_PATH_PATTERN.test(url)) return false;

  // Include mutative in-scope API calls
  if (MUTATIVE_METHODS.has(method.toUpperCase())) return !isThirdParty;

  // Skip non-API resource types
  if (!API_RESOURCE_TYPES.has(resourceType)) return false;

  // Skip third-party requests (analytics, CDN fonts, external embeds)
  if (isThirdParty) return false;
  return true;
}

/**
 * P2: Determine if a response should receive a security header audit.
 * Only relevant for: main document responses and in-scope XHR/Fetch API calls.
 */
function shouldAuditSecurity(resourceType: string, isThirdParty: boolean, url?: string): boolean {
  if (isThirdParty) return false;
  if (url && INFRA_PATH_PATTERN.test(url)) return false;
  return resourceType === 'document' || resourceType === 'xhr' || resourceType === 'fetch';
}

export function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SECRET_HEADER_PATTERNS.test(k)) {
      result[k] = '[REDACTED]';
    } else {
      result[k] = v;
    }
  }
  return result;
}

export function auditSecurityHeaders(headers: Record<string, string>): SecurityAuditItem[] {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    lower[k.toLowerCase()] = v;
  }

  const items: SecurityAuditItem[] = [];

  // 1. Content-Security-Policy (CSP)
  const csp = lower['content-security-policy'];
  if (csp) {
    items.push({
      name: 'Content Security Policy (CSP)',
      header: 'content-security-policy',
      status: 'pass',
      value: csp,
      detail: 'CSP aktif melindungi dari injeksi XSS dan data exfiltration.',
    });
  } else {
    items.push({
      name: 'Content Security Policy (CSP)',
      header: 'content-security-policy',
      status: 'warning',
      value: null,
      detail: 'Header CSP tidak ditemukan. Rentan terhadap serangan Cross-Site Scripting (XSS).',
      recommendation: "Set 'Content-Security-Policy: default-src \\'self\\''",
    });
  }

  // 2. Strict-Transport-Security (HSTS)
  const hsts = lower['strict-transport-security'];
  if (hsts) {
    items.push({
      name: 'HSTS (HTTP Strict Transport Security)',
      header: 'strict-transport-security',
      status: 'pass',
      value: hsts,
      detail: 'HSTS aktif memastikan koneksi selalu melalui HTTPS aman.',
    });
  } else {
    items.push({
      name: 'HSTS (HTTP Strict Transport Security)',
      header: 'strict-transport-security',
      status: 'warning',
      value: null,
      detail: 'Header HSTS tidak ditemukan. Rentan terhadap Man-in-the-Middle (MitM) SSL stripping.',
      recommendation: "Set 'Strict-Transport-Security: max-age=31536000; includeSubDomains'",
    });
  }

  // 3. X-Content-Type-Options
  const xcto = lower['x-content-type-options'];
  if (xcto && xcto.toLowerCase().includes('nosniff')) {
    items.push({
      name: 'X-Content-Type-Options',
      header: 'x-content-type-options',
      status: 'pass',
      value: xcto,
      detail: 'MIME-sniffing dinonaktifkan (nosniff) mencegah eksekusi resource palsu.',
    });
  } else {
    items.push({
      name: 'X-Content-Type-Options',
      header: 'x-content-type-options',
      status: 'fail',
      value: xcto ?? null,
      detail: 'MIME-type sniffing tidak dinonaktifkan. Browser dapat salah mengartikan payload.',
      recommendation: "Set 'X-Content-Type-Options: nosniff'",
    });
  }

  // 4. X-Frame-Options
  const xfo = lower['x-frame-options'];
  if (xfo && (xfo.toLowerCase().includes('deny') || xfo.toLowerCase().includes('sameorigin'))) {
    items.push({
      name: 'X-Frame-Options (Clickjacking Protection)',
      header: 'x-frame-options',
      status: 'pass',
      value: xfo,
      detail: `Frame embedding dibatasi (${xfo}) untuk mencegah Clickjacking.`,
    });
  } else {
    items.push({
      name: 'X-Frame-Options (Clickjacking Protection)',
      header: 'x-frame-options',
      status: 'warning',
      value: xfo ?? null,
      detail: 'Header X-Frame-Options tidak membatasi framing. Halaman berisiko Clickjacking.',
      recommendation: "Set 'X-Frame-Options: SAMEORIGIN'",
    });
  }

  // 5. Access-Control-Allow-Origin (CORS)
  const cors = lower['access-control-allow-origin'];
  if (cors) {
    if (cors === '*') {
      items.push({
        name: 'CORS Access-Control-Allow-Origin',
        header: 'access-control-allow-origin',
        status: 'warning',
        value: cors,
        detail: 'CORS menggunakan wildcard (*). Siapapun origin dapat membaca respons API.',
      });
    } else {
      items.push({
        name: 'CORS Access-Control-Allow-Origin',
        header: 'access-control-allow-origin',
        status: 'pass',
        value: cors,
        detail: `CORS dibatasi ke origin spesifik: ${cors}`,
      });
    }
  }

  return items;
}

export function attachNetworkRecorder(
  context: BrowserContext,
  cfg: AppConfig,
): NetworkRecorder {
  const requests: RecordedRequest[] = [];
  const pending = new Map<Request, number>();
  const allowedOrigins = new Set(cfg.target.allowed_origins);

  function originOf(url: string): string {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  }

  const onRequest = (req: Request) => {
    pending.set(req, Date.now());
  };

  const onResponse = (res: Response) => {
    const req = res.request();
    const start = pending.get(req);
    pending.delete(req);

    const rawUrl = req.url();
    let urlTemplate = rawUrl;
    let origin = originOf(rawUrl);

    try {
      const norm = normalizeUrl(rawUrl, cfg.target.base_url);
      urlTemplate = norm.normalized;
      origin = norm.origin;
    } catch {
      /* keep raw fallback */
    }

    const reqHeaders = sanitizeHeaders(req.headers());
    const resHeaders = res.headers();
    const hasAuthHeader = 'authorization' in reqHeaders || 'x-auth-token' in reqHeaders;
    const contentType = resHeaders['content-type'] ?? null;
    const resourceType = req.resourceType();
    const isThirdParty = !!origin && !allowedOrigins.has(origin);

    // P2: Only audit security headers for document + in-scope XHR/Fetch responses
    const securityAudit = shouldAuditSecurity(resourceType, isThirdParty, rawUrl)
      ? auditSecurityHeaders(resHeaders)
      : [];

    // P2: Mark whether this request qualifies for the endpoints table
    const isApiRelevant = isRelevantForEndpointRecording(req.method(), rawUrl, resourceType, isThirdParty);

    requests.push({
      method: req.method(),
      url: rawUrl,
      urlTemplate,
      origin,
      resourceType,
      status: res.status(),
      contentType,
      hasAuthHeader,
      isThirdParty,
      failed: false,
      failureText: null,
      durationMs: start != null ? Date.now() - start : null,
      requestHeaders: reqHeaders,
      responseHeaders: resHeaders,
      securityAudit,
      observedAt: new Date().toISOString(),
      isApiRelevant,
    });
  };

  const onRequestFailed = (req: Request) => {
    const start = pending.get(req);
    pending.delete(req);
    const rawUrl = req.url();
    const origin = originOf(rawUrl);
    const reqHeaders = sanitizeHeaders(req.headers());
    const resourceType = req.resourceType();
    const isThirdParty = !!origin && !allowedOrigins.has(origin);

    requests.push({
      method: req.method(),
      url: rawUrl,
      urlTemplate: rawUrl,
      origin,
      resourceType,
      status: null,
      contentType: null,
      hasAuthHeader: false,
      isThirdParty,
      failed: true,
      failureText: req.failure()?.errorText ?? 'unknown',
      durationMs: start != null ? Date.now() - start : null,
      requestHeaders: reqHeaders,
      responseHeaders: {},
      securityAudit: [],
      observedAt: new Date().toISOString(),
      isApiRelevant: false,
    });
  };

  context.on('request', onRequest);
  context.on('response', onResponse);
  context.on('requestfailed', onRequestFailed);

  return {
    requests,
    detach() {
      context.off('request', onRequest);
      context.off('response', onResponse);
      context.off('requestfailed', onRequestFailed);
    },
    drain() {
      return requests.splice(0);
    },
  };
}
