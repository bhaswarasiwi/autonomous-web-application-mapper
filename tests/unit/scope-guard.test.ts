import { describe, it, expect } from 'vitest';
import { ScopeGuard } from '../../src/scope/scope-guard.js';
import { ConfigSchema } from '../../src/config/schema.js';

const baseConfig = ConfigSchema.parse({
  target: {
    base_url: 'https://staging.example.com',
    allowed_origins: ['https://staging.example.com'],
  },
});

const guard = new ScopeGuard(baseConfig);
const docCtx = { resourceType: 'document', isMainFrame: true, isNavigationRequest: true };
const subCtx = { resourceType: 'script', isMainFrame: false, isNavigationRequest: false };

describe('ScopeGuard.classify', () => {
  it('returns in_scope for allowed origin document', () => {
    expect(guard.classify('https://staging.example.com/orders', docCtx)).toBe('in_scope');
  });

  it('returns external for out-of-scope document', () => {
    expect(guard.classify('https://other.com/page', docCtx)).toBe('external');
  });

  it('returns third_party_resource for sub-resource to other origin', () => {
    expect(guard.classify('https://cdn.example.com/script.js', subCtx)).toBe('third_party_resource');
  });

  it('returns in_scope for sub-resource within allowed origin', () => {
    expect(guard.classify('https://staging.example.com/api/data', subCtx)).toBe('in_scope');
  });
});

describe('ScopeGuard.isIgnored', () => {
  it('matches default ignore patterns', () => {
    expect(guard.isIgnored('https://staging.example.com/logout')).toBe(true);
    expect(guard.isIgnored('https://staging.example.com/file.pdf?foo=1')).toBe(true);
  });

  it('does not ignore normal paths', () => {
    expect(guard.isIgnored('https://staging.example.com/orders')).toBe(false);
  });
});

describe('ScopeGuard.isOtherEnvHost', () => {
  it('detects same registrable domain', () => {
    expect(guard.isOtherEnvHost('https://www.example.com/page')).toBe(true);
  });

  it('does not flag completely different domain', () => {
    expect(guard.isOtherEnvHost('https://other-site.com/page')).toBe(false);
  });
});
