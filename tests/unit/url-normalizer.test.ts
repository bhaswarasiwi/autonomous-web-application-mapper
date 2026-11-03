import { describe, it, expect } from 'vitest';
import { normalizeUrl, redactUrl, redactEvidence } from '../../src/scope/url-normalizer.js';

const BASE = 'https://staging.example.com';

describe('normalizeUrl', () => {
  it('resolves relative URLs', () => {
    const r = normalizeUrl('/orders/123', BASE);
    expect(r.origin).toBe('https://staging.example.com');
    expect(r.route_template).toBe('/orders/{id}');
  });

  it('removes tracking query params', () => {
    const r = normalizeUrl(`${BASE}/page?utm_source=email&foo=bar`, BASE);
    expect(r.query_keys).toEqual(['foo']);
    expect(r.normalized).toContain('foo={v}');
    expect(r.normalized).not.toContain('utm_source');
  });

  it('templates UUID segments', () => {
    const r = normalizeUrl(`${BASE}/items/550e8400-e29b-41d4-a716-446655440000`, BASE);
    expect(r.route_template).toBe('/items/{id}');
  });

  it('templates ULID segments', () => {
    const r = normalizeUrl(`${BASE}/items/01ARZ3NDEKTSV4RRFFQ69G5FAV`, BASE);
    expect(r.route_template).toBe('/items/{id}');
  });

  it('templates hex string >= 16 chars', () => {
    const r = normalizeUrl(`${BASE}/token/abcdef1234567890`, BASE);
    expect(r.route_template).toBe('/token/{token}');
  });

  it('does NOT template ordinary slugs', () => {
    const r = normalizeUrl(`${BASE}/orders/new`, BASE);
    expect(r.route_template).toBe('/orders/new');
  });

  it('drops trailing slash except root', () => {
    const r = normalizeUrl(`${BASE}/orders/`, BASE);
    expect(r.route_template).toBe('/orders');
  });

  it('keeps root slash', () => {
    const r = normalizeUrl(BASE + '/', BASE);
    expect(r.route_template).toBe('/');
  });

  it('hash routing disabled — drops fragment', () => {
    const r = normalizeUrl(`${BASE}/page#section`, BASE, { hashRouting: false });
    expect(r.normalized).not.toContain('#');
  });

  it('hash routing enabled — uses fragment as path', () => {
    const r = normalizeUrl(`${BASE}/#/dashboard`, BASE, { hashRouting: true });
    expect(r.route_template).toBe('/dashboard');
  });

  it('redacts secret query values in raw_redacted', () => {
    const r = normalizeUrl(`${BASE}/auth?token=supersecret&page=1`, BASE);
    expect(r.raw_redacted).toContain('%5BREDACTED%5D');
    expect(r.raw_redacted).not.toContain('supersecret');
    expect(r.raw_redacted).toContain('page=1');
  });

  it('sorts query keys alphabetically', () => {
    const r = normalizeUrl(`${BASE}/page?z=1&a=2&m=3`, BASE);
    expect(r.query_keys).toEqual(['a', 'm', 'z']);
  });

  it('applies custom path_param_patterns', () => {
    const r = normalizeUrl(`${BASE}/region/us-west-1`, BASE, {
      pathParamPatterns: ['^[a-z]+-[a-z]+-\\d+$'],
    });
    expect(r.route_template).toBe('/region/{param}');
  });

  it('generalizes full-path brand patterns with spaces, ampersands and special chars', () => {
    const patterns = ['^/brand_products/[^/]+$'];
    expect(normalizeUrl(`${BASE}/brand_products/Polo`, BASE, { pathParamPatterns: patterns }).route_template).toBe('/brand_products/{param}');
    expect(normalizeUrl(`${BASE}/brand_products/H&M`, BASE, { pathParamPatterns: patterns }).route_template).toBe('/brand_products/{param}');
    expect(normalizeUrl(`${BASE}/brand_products/Kookie%20Kids`, BASE, { pathParamPatterns: patterns }).route_template).toBe('/brand_products/{param}');
    expect(normalizeUrl(`${BASE}/brand_products/Mast%20&%20Harbour`, BASE, { pathParamPatterns: patterns }).route_template).toBe('/brand_products/{param}');
    // Ensure ordinary paths are not collapsed
    expect(normalizeUrl(`${BASE}/products`, BASE, { pathParamPatterns: patterns }).route_template).toBe('/products');
  });

  it('keeps raw_redacted free of parameter poisoning ({param})', () => {
    const patterns = ['^/product_details/\\d+$', '^/brand_products/[^/]+$'];
    const p1 = normalizeUrl(`${BASE}/product_details/1`, BASE, { pathParamPatterns: patterns });
    expect(p1.route_template).toBe('/product_details/{param}');
    expect(p1.raw_redacted).toBe(`${BASE}/product_details/1`);

    const p2 = normalizeUrl(`${BASE}/brand_products/Polo`, BASE, { pathParamPatterns: patterns });
    expect(p2.route_template).toBe('/brand_products/{param}');
    expect(p2.raw_redacted).toBe(`${BASE}/brand_products/Polo`);
  });

  it('templates functional query parameter IDs (e.g. Demoblaze prod.html?idp_=1) into route_template', () => {
    const r1 = normalizeUrl('https://demoblaze.com/prod.html?idp_=1', 'https://demoblaze.com');
    expect(r1.route_template).toBe('/prod.html?idp_={id}');
    expect(r1.normalized).toBe('https://demoblaze.com/prod.html?idp_={id}');
    expect(r1.raw_redacted).toBe('https://demoblaze.com/prod.html?idp_=1');

    const r2 = normalizeUrl('https://demoblaze.com/prod.html?idp_=2', 'https://demoblaze.com');
    expect(r2.route_template).toBe('/prod.html?idp_={id}');
    expect(r2.normalized).toBe('https://demoblaze.com/prod.html?idp_={id}');
    expect(r2.raw_redacted).toBe('https://demoblaze.com/prod.html?idp_=2');
  });

  it('canonicalizes index.html to root slash (Bug #4 / Phase 9.5.D)', () => {
    const r1 = normalizeUrl('https://demoblaze.com/index.html', 'https://demoblaze.com');
    expect(r1.route_template).toBe('/');
    expect(r1.normalized).toBe('https://demoblaze.com/');

    const r2 = normalizeUrl('https://example.com/section/index.htm', 'https://example.com');
    expect(r2.route_template).toBe('/section');
  });
});

describe('redactUrl', () => {
  it('redacts secret key values', () => {
    const result = redactUrl('https://example.com/cb?code=abc123&state=xyz');
    expect(result).toContain('%5BREDACTED%5D');
    expect(result).not.toContain('abc123');
  });

  it('returns non-URL strings unchanged', () => {
    expect(redactUrl('not a url')).toBe('not a url');
  });
});

describe('redactEvidence', () => {
  it('redacts long tokens', () => {
    const result = redactEvidence('Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(result).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(result).toContain('[REDACTED]');
  });

  it('keeps short strings intact', () => {
    expect(redactEvidence('hello world abc123')).toBe('hello world abc123');
  });
});
