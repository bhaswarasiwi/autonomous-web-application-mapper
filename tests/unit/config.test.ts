import { describe, it, expect } from 'vitest';
import { ConfigSchema } from '../../src/config/schema.js';

describe('ConfigSchema', () => {
  it('parses minimal valid config', () => {
    const result = ConfigSchema.safeParse({
      target: {
        base_url: 'https://app.example.com',
        allowed_origins: ['https://app.example.com'],
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limits.max_depth).toBe(8);
      expect(result.data.browser.headless).toBe(true);
      expect(result.data.safety.blocked_destructive).toBe(1);
    }
  });

  it('rejects missing base_url', () => {
    const result = ConfigSchema.safeParse({
      target: { allowed_origins: ['https://x.com'] },
    });
    expect(result.success).toBe(false);
  });

  it('applies defaults for all optional sections', () => {
    const result = ConfigSchema.safeParse({
      target: {
        base_url: 'https://x.com',
        allowed_origins: ['https://x.com'],
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      const d = result.data;
      expect(d.timing.action_timeout_ms).toBe(10000);
      expect(d.observe.toast_selectors_extra).toEqual([]);
      expect(d.fingerprint.ignore_selectors).toEqual([]);
      expect(d.output.save_screenshots).toBe(true);
    }
  });

  it('parses form role correctly', () => {
    const result = ConfigSchema.safeParse({
      target: {
        base_url: 'https://x.com',
        allowed_origins: ['https://x.com'],
      },
      roles: [{
        name: 'admin',
        auth: 'form',
        login_url: 'https://x.com/login',
        credentials_env: { email: 'ADMIN_EMAIL', password: 'ADMIN_PASS' },
      }],
    });
    expect(result.success).toBe(true);
  });
});
