/**
 * M2–M5 Browser Integration Tests
 * Uses the fixture demo app (port 4010/4011) + real Chromium.
 * Spec §12.2
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers } from '../../fixtures/demo-app/server.js';
import { chromium, type Browser, type Page } from 'playwright';
import { loadConfig } from '../../src/config/load.js';
import { openDb } from '../../src/store/db.js';
import { join } from 'node:path';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { normalizeUrl } from '../../src/scope/url-normalizer.js';
import { ScopeGuard } from '../../src/scope/scope-guard.js';
import { classifyDestructive } from '../../src/extract/destructive.js';
import { detectChallenge } from '../../src/browser/challenge-detector.js';
import { classifyMutation } from '../../src/observe/transient.js';
import { waitForStable } from '../../src/browser/stability.js';
import type { AppConfig } from '../../src/config/schema.js';

// ─── Setup ────────────────────────────────────────────────────────────────────

let serverStop: () => Promise<void>;
let browser: Browser;
let page: Page;
let testDir: string;
let cfgPath: string;
let cfg: AppConfig;

const BASE = 'http://localhost:4010';

beforeAll(async () => {
  // Start fixture servers
  const servers = startServers(4010, 4011);
  serverStop = servers.stop;

  // Create temp config
  testDir = join(tmpdir(), `m2-integration-${Date.now()}`);
  mkdirSync(testDir, { recursive: true });
  cfgPath = join(testDir, 'appmap.config.yaml');
  writeFileSync(cfgPath, `
target:
  env_name: test
  base_url: http://localhost:4010
  allowed_origins:
    - http://localhost:4010
roles:
  - name: guest
    auth: none
    seed_urls:
      - /
safety:
  blocked_destructive: 1
`);

  process.env['APPMAP_TEST_ADMIN_EMAIL'] = 'admin@test.local';
  process.env['APPMAP_TEST_ADMIN_PASSWORD'] = 'testpassword123';

  cfg = loadConfig(cfgPath);

  // Launch browser
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
  });
  page = await context.newPage();
});

afterAll(async () => {
  await browser.close();
  await serverStop();
  rmSync(testDir, { recursive: true, force: true });
});

// ─── M2: Browser + Stability ──────────────────────────────────────────────────

describe('M2: browser stability', () => {
  it('waitForStable resolves on a static page', async () => {
    await page.goto(`${BASE}/`);
    // Should resolve without throwing
    await expect(
      waitForStable(page, { settleMs: 200, maxWaitMs: 3000 })
    ).resolves.toBeUndefined();
  });

  it('page loads home and has navigation links', async () => {
    await page.goto(`${BASE}/`);
    const links = await page.locator('a').allTextContents();
    expect(links).toContain('Login');
    expect(links).toContain('Dashboard');
  });
});

// ─── M2: Cloudflare challenge detection ───────────────────────────────────────

describe('M2: challenge detector', () => {
  it('detects Cloudflare challenge page', async () => {
    await page.goto(`${BASE}/challenge`);
    const result = await detectChallenge(page);
    expect(result.detected).toBe(true);
  });

  it('does not flag normal pages', async () => {
    await page.goto(`${BASE}/`);
    const result = await detectChallenge(page);
    expect(result.detected).toBe(false);
  });
});

// ─── M2: Destructive classifier ───────────────────────────────────────────────

describe('M2: destructive classifier on live page', () => {
  it('flags "Delete all users" button as destructive', async () => {
    // Navigate to a page that has a destructive button
    // (simulate admin session by injecting cookie)
    await page.context().addCookies([
      { name: 'session', value: 'admin-session-token', domain: 'localhost', path: '/' },
    ]);
    await page.goto(`${BASE}/admin/users`);
    const btnText = await page.locator('button').first().innerText();
    const result = classifyDestructive(btnText, null);
    expect(result.isDestructive).toBe(true);
  });
});

// ─── M2: Transient mutation classifier ───────────────────────────────────────

describe('M2: transient mutation classifier', () => {
  it('classifies role=alert element as toast', () => {
    const mutation = {
      tag: 'div',
      role: 'alert',
      id: null,
      className: '',
      text: 'Item saved successfully',
      timestamp: Date.now(),
    };
    const obs = classifyMutation(mutation, cfg);
    expect(obs?.kind).toBe('toast');
    expect(obs?.severity).toBe('success');
  });

  it('ignores empty text mutations', () => {
    const mutation = {
      tag: 'div',
      role: 'alert',
      id: null,
      className: '',
      text: '',
      timestamp: Date.now(),
    };
    const obs = classifyMutation(mutation, cfg);
    expect(obs).toBeNull();
  });
});

// ─── M3: URL normalizer on live URLs ─────────────────────────────────────────

describe('M3: URL normalizer on fixture routes', () => {
  it('templates /orders/5 → /orders/{id}', () => {
    const result = normalizeUrl('http://localhost:4010/orders/5', BASE);
    expect(result.route_template).toBe('/orders/{id}');
  });

  it('same route_template for different order IDs', () => {
    const r1 = normalizeUrl('http://localhost:4010/orders/1', BASE);
    const r2 = normalizeUrl('http://localhost:4010/orders/99', BASE);
    expect(r1.route_template).toBe(r2.route_template);
  });
});

// ─── M3: Scope guard on fixture ───────────────────────────────────────────────

describe('M3: scope guard with fixture', () => {
  const guard = () =>
    new ScopeGuard({
      target: {
        base_url: BASE,
        allowed_origins: [BASE],
        passthrough_origins: [],
        ignore_url_patterns: [],
        hash_routing: false,
        path_param_patterns: [],
        env_name: 'test',
      },
    } as unknown as AppConfig);

  it('classifies localhost:4010 as in_scope', () => {
    const g = guard();
    expect(
      g.classify(`${BASE}/dashboard`, { resourceType: 'document', isMainFrame: true, isNavigationRequest: true })
    ).toBe('in_scope');
  });

  it('classifies localhost:4011 as external', () => {
    const g = guard();
    expect(
      g.classify('http://localhost:4011/', { resourceType: 'document', isMainFrame: true, isNavigationRequest: true })
    ).toBe('external');
  });
});

// ─── M3: BFS + DB integration ────────────────────────────────────────────────

describe('M3: BFS DB integration', () => {
  it('opens DB, seeds a run, and queries frontier', () => {
    const db = openDb(join(testDir, 'bfs-test.db'));
    db.exec(`
      INSERT INTO runs (id, env_name, base_url, status, started_at, tool_version, config_json)
      VALUES (1, 'test', '${BASE}', 'running', datetime('now'), '0.1.0', '{}');
      INSERT INTO roles (id, name) VALUES (1, 'guest');
      INSERT INTO pages (id, run_id, origin, route_template, first_seen_url)
      VALUES (1, 1, '${BASE}', '/', '${BASE}/');
      INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth,
        url_raw, url_restorable, restore_json, first_role_id, created_at)
      VALUES (1, 1, 1, 'page', 'fp-home', 'ch-home', 0, '${BASE}/', 1, '[]', 1, datetime('now'));
      INSERT INTO elements (id, state_id, element_key, tag, is_destructive, is_mutating_submit)
      VALUES (1, 1, 'a:login', 'a', 0, 0);
      INSERT INTO frontier (run_id, role_id, state_id, element_id, depth, plan, status, updated_at)
      VALUES (1, 1, 1, 1, 0, 'click', 'pending', datetime('now'));
    `);

    const pending = db.prepare(`
      SELECT * FROM frontier WHERE run_id = 1 AND status = 'pending' ORDER BY depth ASC LIMIT 1
    `).get() as { id: number; depth: number } | undefined;

    expect(pending).toBeDefined();
    expect(pending!.depth).toBe(0);
    db.close();
  });
});

// ─── M4: Overlay detection on live page ──────────────────────────────────────

describe('M4: overlay detector — no overlay on normal pages', async () => {
  it('returns null when no overlay present', async () => {
    await page.goto(`${BASE}/`);
    // Import dynamically to avoid circular issues in test context
    const { detectOverlay } = await import('../../src/observe/overlays.js');
    const overlay = await detectOverlay(page, cfg);
    expect(overlay).toBeNull();
  });
});
