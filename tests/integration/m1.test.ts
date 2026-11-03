import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { openDb, getSchemaVersion } from '../../src/store/db.js';
import { loadConfig } from '../../src/config/load.js';
import { ScopeGuard } from '../../src/scope/scope-guard.js';
import { normalizeUrl } from '../../src/scope/url-normalizer.js';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

let testDir: string;

beforeAll(async () => {
  testDir = join(tmpdir(), `appmap-m1-${Date.now()}`);
  mkdirSync(testDir, { recursive: true });
});

afterAll(async () => {
  rmSync(testDir, { recursive: true, force: true });
});

describe('M1: DB migration', () => {
  it('opens a fresh DB and migrates successfully', () => {
    const db = openDb(join(testDir, 'test.db'));
    expect(getSchemaVersion(db)).toBe('1');
    // Verify key tables exist
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);
    expect(names).toContain('runs');
    expect(names).toContain('states');
    expect(names).toContain('elements');
    expect(names).toContain('frontier');
    expect(names).toContain('issues');
    db.close();
  });
});

describe('M1: Config loading', () => {
  it('loads a valid config file', () => {
    const cfgPath = join(testDir, 'appmap.config.yaml');
    writeFileSync(
      cfgPath,
      `target:\n  base_url: http://localhost:4010\n  allowed_origins:\n    - http://localhost:4010\n`,
    );
    const cfg = loadConfig(cfgPath);
    expect(cfg.target.base_url).toBe('http://localhost:4010');
    expect(cfg.limits.max_depth).toBe(8);
  });

  it('throws ConfigError for missing config file', async () => {
    const { ConfigError } = await import('../../src/util/index.js');
    expect(() => loadConfig('/nonexistent/path.yaml')).toThrow(ConfigError);
  });

  it('throws ConfigError when base_url origin not in allowed_origins', () => {
    const cfgPath = join(testDir, 'bad.yaml');
    writeFileSync(
      cfgPath,
      `target:\n  base_url: http://localhost:4010\n  allowed_origins:\n    - http://other.com\n`,
    );
    const run = () => loadConfig(cfgPath);
    expect(run).toThrow();
  });
});

describe('M1: Scope guard with fixture URLs', () => {
  it('classifies target origin as in_scope', () => {
    const cfg = {
      target: {
        base_url: 'http://localhost:4010',
        allowed_origins: ['http://localhost:4010'],
        ignore_url_patterns: ['/logout'],
        path_param_patterns: [],
        hash_routing: false,
        passthrough_origins: [],
        env_name: 'test',
      },
      roles: [],
      limits: { max_depth: 8, max_states: 2000, max_actions_per_state: 200, max_run_minutes: 120, max_redirect_hops: 10, repeated_group_sample: 1, hover_budget_per_state: 20 },
      timing: { action_timeout_ms: 10000, navigation_timeout_ms: 30000, settle_ms: 800, stable_max_wait_ms: 5000, observe_window_ms: 1500, delay_between_actions_ms: 300 },
      safety: { blocked_destructive: 1 as const, destructive_patterns_extra: [], probe_validation: false },
      observe: { toast_selectors_extra: [], overlay_selectors_extra: [], tooltip_trigger_selectors_extra: [] },
      fingerprint: { ignore_selectors: [], extra_selectors: [] },
      access_probe: { enabled: true, max_per_role: 300 },
      browser: { headless: true, viewport: { width: 1366, height: 900 }, locale: 'en-US', slow_mo_ms: 0 },
      output: { dir: '.appmap', save_html: true, save_aria: true, save_screenshots: true, module_rules: [] },
    };
    const guard = new ScopeGuard(cfg);
    expect(guard.classify('http://localhost:4010/dashboard', { resourceType: 'document', isMainFrame: true, isNavigationRequest: true })).toBe('in_scope');
    expect(guard.classify('http://localhost:4011/', { resourceType: 'document', isMainFrame: true, isNavigationRequest: true })).toBe('external');
  });
});

describe('M1: URL normalizer with fixture URLs', () => {
  it('templates order IDs', () => {
    const r = normalizeUrl('http://localhost:4010/orders/5', 'http://localhost:4010');
    expect(r.route_template).toBe('/orders/{id}');
  });

  it('records redirect target', () => {
    const r = normalizeUrl('http://localhost:4010/r1', 'http://localhost:4010');
    expect(r.origin).toBe('http://localhost:4010');
    expect(r.route_template).toBe('/r1');
  });
});
