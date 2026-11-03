import { describe, it, expect, vi } from 'vitest';
import { returnToState, type ReplayStep } from '../../src/explore/restore.js';
import { ReplayError } from '../../src/util/index.js';
import type { StateRow } from '../../src/store/repos/index.js';
import { ConfigSchema } from '../../src/config/schema.js';
import type { Page } from 'playwright';

const mockCfg = ConfigSchema.parse({
  target: {
    base_url: 'http://localhost:4010',
    allowed_origins: ['http://localhost:4010'],
  },
});

function createMockPage(initialUrl: string) {
  let currentUrl = initialUrl;
  return {
    url: vi.fn(() => currentUrl),
    goto: vi.fn(async (url: string) => {
      currentUrl = url;
    }),
    waitForLoadState: vi.fn(async () => {}),
    locator: vi.fn(() => ({
      first: vi.fn(() => ({
        click: vi.fn(async () => {}),
        hover: vi.fn(async () => {}),
      })),
    })),
    evaluate: vi.fn(async () => 0),
    waitForTimeout: vi.fn(async () => {}),
    // Helper to simulate page navigation during click
    _setCurrentUrl: (url: string) => {
      currentUrl = url;
    },
  } as unknown as Page & { _setCurrentUrl: (u: string) => void };
}

describe('returnToState', () => {
  it('navigates directly for url_restorable states', async () => {
    const page = createMockPage('http://localhost:4010/initial');
    const state: StateRow = {
      id: 1,
      run_id: 1,
      page_id: 1,
      parent_state_id: null,
      kind: 'page',
      fingerprint: 'fp1',
      content_hash: 'hash1',
      depth: 0,
      title: 'Home',
      url_raw: 'http://localhost:4010/dashboard',
      root_locator: null,
      url_restorable: 1,
      restore_json: '[]',
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: null,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await returnToState(page, state, mockCfg);
    expect(page.goto).toHaveBeenCalledWith('http://localhost:4010/dashboard', expect.any(Object));
  });

  it('skips reload if already at target restorable URL', async () => {
    const page = createMockPage('http://localhost:4010/dashboard');
    const state: StateRow = {
      id: 1,
      run_id: 1,
      page_id: 1,
      parent_state_id: null,
      kind: 'page',
      fingerprint: 'fp1',
      content_hash: 'hash1',
      depth: 0,
      title: 'Home',
      url_raw: 'http://localhost:4010/dashboard/',
      root_locator: null,
      url_restorable: 1,
      restore_json: '[]',
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: null,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await returnToState(page, state, mockCfg);
    expect(page.goto).not.toHaveBeenCalled();
  });

  it('replays steps successfully when checkpoints match', async () => {
    const page = createMockPage('http://localhost:4010');
    const steps: ReplayStep[] = [
      { locatorExpr: 'http://localhost:4010/items', action: 'goto', expectedUrlPattern: '/items' },
      { locatorExpr: '#open-modal', action: 'click', expectedUrlPattern: '/items' },
    ];
    const state: StateRow = {
      id: 2,
      run_id: 1,
      page_id: 1,
      parent_state_id: 1,
      kind: 'modal',
      fingerprint: 'fp2',
      content_hash: 'hash2',
      depth: 1,
      title: 'Item Modal',
      url_raw: 'http://localhost:4010/items',
      root_locator: '#modal',
      url_restorable: 0,
      restore_json: JSON.stringify(steps),
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: 1,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await returnToState(page, state, mockCfg);
    expect(page.goto).toHaveBeenCalledWith('http://localhost:4010/items', expect.any(Object));
  });

  it('aborts and throws ReplayError if start checkpoint deviates', async () => {
    const page = createMockPage('http://localhost:4010');
    // Simulate navigation landing on /login instead of /items (e.g. session expired)
    page.goto = vi.fn(async () => {
      (page as unknown as { _setCurrentUrl: (u: string) => void })._setCurrentUrl('http://localhost:4010/login');
    });

    const steps: ReplayStep[] = [
      { locatorExpr: 'http://localhost:4010/items', action: 'goto', expectedUrlPattern: '/items' },
      { locatorExpr: '#open-modal', action: 'click' },
    ];
    const state: StateRow = {
      id: 2,
      run_id: 1,
      page_id: 1,
      parent_state_id: 1,
      kind: 'modal',
      fingerprint: 'fp2',
      content_hash: 'hash2',
      depth: 1,
      title: 'Item Modal',
      url_raw: 'http://localhost:4010/items',
      root_locator: '#modal',
      url_restorable: 0,
      restore_json: JSON.stringify(steps),
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: 1,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await expect(returnToState(page, state, mockCfg)).rejects.toThrow(ReplayError);
  });

  it('aborts and throws ReplayError if step checkpoint deviates', async () => {
    const page = createMockPage('http://localhost:4010');
    page.goto = vi.fn(async () => {
      (page as unknown as { _setCurrentUrl: (u: string) => void })._setCurrentUrl('http://localhost:4010/items');
    });

    const steps: ReplayStep[] = [
      { locatorExpr: 'http://localhost:4010/items', action: 'goto', expectedUrlPattern: '/items' },
      {
        locatorExpr: '#open-modal',
        action: 'click',
        // Expected URL pattern is /items, but simulate deviation to /unexpected
        expectedUrlPattern: '^http://localhost:4010/expected-checkpoint$',
      },
    ];
    const state: StateRow = {
      id: 2,
      run_id: 1,
      page_id: 1,
      parent_state_id: 1,
      kind: 'modal',
      fingerprint: 'fp2',
      content_hash: 'hash2',
      depth: 1,
      title: 'Item Modal',
      url_raw: 'http://localhost:4010/items',
      root_locator: '#modal',
      url_restorable: 0,
      restore_json: JSON.stringify(steps),
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: 1,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await expect(returnToState(page, state, mockCfg)).rejects.toThrow(
      /Replay checkpoint deviated at step 1/,
    );
  });

  it('triggers signup replay when redirected away from /signup to /login', async () => {
    const page = createMockPage('http://localhost:4010');
    page.goto = vi.fn(async () => {
      page._setCurrentUrl('http://localhost:4010/login');
    });
    const state: StateRow = {
      id: 30,
      run_id: 1,
      page_id: 2,
      parent_state_id: 1,
      kind: 'page',
      fingerprint: 'fp_signup',
      content_hash: 'hash_signup',
      depth: 1,
      title: 'Signup',
      url_raw: 'http://localhost:4010/signup',
      root_locator: null,
      url_restorable: 1,
      restore_json: '[]',
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: 1,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await returnToState(page, state, mockCfg);
    expect(page.goto).toHaveBeenCalledWith('http://localhost:4010/signup', expect.any(Object));
  });

  it('replays multi-step chained sequence for nested states (Phase 9.6.1)', async () => {
    const page = createMockPage('http://localhost:4010');
    page.goto = vi.fn(async () => {
      page._setCurrentUrl('http://localhost:4010/cart');
    });

    const clickCalls: string[] = [];
    page.locator = vi.fn((expr: string) => ({
      first: vi.fn(() => ({
        click: vi.fn(async () => {
          clickCalls.push(expr);
        }),
        hover: vi.fn(async () => {}),
      })),
    })) as unknown as Page['locator'];

    const multiSteps: ReplayStep[] = [
      { locatorExpr: 'http://localhost:4010/cart', action: 'goto' },
      { locatorExpr: '#place-order-btn', action: 'click' },
      { locatorExpr: '#confirm-checkout-btn', action: 'click' },
    ];

    const nestedState: StateRow = {
      id: 5,
      run_id: 1,
      page_id: 2,
      parent_state_id: 4,
      kind: 'modal',
      fingerprint: 'fp_confirm',
      content_hash: 'hash_confirm',
      depth: 2,
      title: 'Checkout Confirmation',
      url_raw: 'http://localhost:4010/cart',
      root_locator: '#confirm-modal',
      url_restorable: 0,
      restore_json: JSON.stringify(multiSteps),
      aria_path: null,
      html_path: null,
      screenshot_path: null,
      discovered_via_transition_id: 12,
      first_role_id: 1,
      created_at: new Date().toISOString(),
    };

    await returnToState(page, nestedState, mockCfg);
    expect(page.goto).toHaveBeenCalledWith('http://localhost:4010/cart', expect.any(Object));
    expect(clickCalls).toEqual(['#place-order-btn', '#confirm-checkout-btn']);
  });

  it('findReplayTrail traverses graph backwards to restorable anchor state (Phase 9.6.1)', async () => {
    const { openDb } = await import('../../src/store/db.js');
    const { findReplayTrail } = await import('../../src/explore/restore.js');
    const { mkdirSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');

    const tempDir = join(tmpdir(), `appmap-trail-${Date.now()}`);
    mkdirSync(tempDir, { recursive: true });
    const db = openDb(join(tempDir, 'trail.db'));

    try {
      db.exec(`
        INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
        VALUES ('test', 'http://localhost:4010', 'running', '2026-10-27', '1.0', '{}');
        INSERT INTO roles (name) VALUES ('guest');
        INSERT INTO pages (run_id, origin, route_template, first_seen_url)
        VALUES (1, 'http://localhost:4010', '/', 'http://localhost:4010/');

        -- State 1: Anchor page (url_restorable = 1)
        INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth, url_raw, url_restorable, restore_json, first_role_id, created_at)
        VALUES (1, 1, 1, 'page', 'fp_home', 'h1', 0, 'http://localhost:4010/', 1, '[]', 1, '2026-10-27');

        -- State 2: Modal (url_restorable = 0)
        INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth, url_raw, url_restorable, restore_json, first_role_id, created_at)
        VALUES (2, 1, 1, 'modal', 'fp_m1', 'h2', 1, 'http://localhost:4010/', 0, '[]', 1, '2026-10-27');

        -- State 3: Sub-modal / wizard step 2 (url_restorable = 0)
        INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth, url_raw, url_restorable, restore_json, first_role_id, created_at)
        VALUES (3, 1, 1, 'modal', 'fp_m2', 'h3', 2, 'http://localhost:4010/', 0, '[]', 1, '2026-10-27');

        -- Elements and locators for transitions
        INSERT INTO elements (id, state_id, element_key, tag, is_destructive, is_mutating_submit)
        VALUES (101, 1, 'btn:modal1', 'button', 0, 0);
        INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
        VALUES (101, 'css', '#open-modal1', 1, 1, 0.9);

        INSERT INTO elements (id, state_id, element_key, tag, is_destructive, is_mutating_submit)
        VALUES (102, 2, 'btn:modal2', 'button', 0, 0);
        INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
        VALUES (102, 'css', '#open-step2', 1, 1, 0.9);

        -- Transitions: State 1 -> State 2 via element 101, State 2 -> State 3 via element 102
        INSERT INTO transitions (id, run_id, role_id, from_state_id, to_state_id, element_id, action, outcome, replay_json, observed_at)
        VALUES (1, 1, 1, 1, 2, 101, 'click', 'overlay_opened', '[]', '2026-10-27');
        INSERT INTO transitions (id, run_id, role_id, from_state_id, to_state_id, element_id, action, outcome, replay_json, observed_at)
        VALUES (2, 1, 1, 2, 3, 102, 'click', 'overlay_opened', '[]', '2026-10-27');
      `);

      const trail = findReplayTrail(db, 3);
      expect(trail).not.toBeNull();
      expect(trail).toEqual([
        { action: 'goto', locatorExpr: 'http://localhost:4010/' },
        { action: 'click', locatorExpr: '#open-modal1' },
        { action: 'click', locatorExpr: '#open-step2' },
      ]);
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
