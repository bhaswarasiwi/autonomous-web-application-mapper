import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, type Db } from '../../src/store/db.js';
import { buildPlaywrightSuite, reconcileReviewStatuses } from '../../src/report/playwright-exporter.js';
import { extractNodePacks } from '../../src/report/noding.js';

describe('Review Gate & Scenario Drift Engine', () => {
  let testDir: string;
  let db: Db;
  let runId: number;
  let s1Id: number;
  let s2Id: number;
  let trId: number;

  beforeEach(() => {
    testDir = join(tmpdir(), `appmap-review-gate-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    db = openDb(join(testDir, 'test.db'));

    // 1. Run & Role
    const runRes = db
      .prepare(
        `INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
         VALUES ('staging', 'https://example.com', 'completed', '2026-10-15T00:00:00Z', '0.1.0', '{}')`
      )
      .run();
    runId = Number(runRes.lastInsertRowid);

    const roleRes = db.prepare(`INSERT INTO roles (name) VALUES ('guest')`).run();
    const roleId = Number(roleRes.lastInsertRowid);

    // 2. Pages
    const p1 = db
      .prepare(`INSERT INTO pages (run_id, origin, route_template, first_seen_url, title) VALUES (?, 'https://example.com', '/login', '/login', 'Login')`)
      .run(runId);
    const p2 = db
      .prepare(`INSERT INTO pages (run_id, origin, route_template, first_seen_url, title) VALUES (?, 'https://example.com', '/dashboard', '/dashboard', 'Dashboard')`)
      .run(runId);

    // 3. States with state_key
    const s1 = db
      .prepare(
        `INSERT INTO states (run_id, page_id, kind, fingerprint, content_hash, depth, title, display_title, state_key, url_raw, url_restorable, restore_json, first_role_id, created_at)
         VALUES (?, ?, 'page', 'fp1', 'hash1', 0, 'Login', 'Login Page', 'page:login', 'https://example.com/login', 1, '{}', ?, '2026-10-15T00:00:00Z')`
      )
      .run(runId, Number(p1.lastInsertRowid), roleId);
    s1Id = Number(s1.lastInsertRowid);

    const s2 = db
      .prepare(
        `INSERT INTO states (run_id, page_id, kind, fingerprint, content_hash, depth, title, display_title, state_key, url_raw, url_restorable, restore_json, first_role_id, created_at)
         VALUES (?, ?, 'page', 'fp2', 'hash2', 1, 'Dashboard', 'Dashboard Page', 'page:dashboard', 'https://example.com/dashboard', 1, '{}', ?, '2026-10-15T00:00:00Z')`
      )
      .run(runId, Number(p2.lastInsertRowid), roleId);
    s2Id = Number(s2.lastInsertRowid);

    // 4. Element with logical_name
    const el = db
      .prepare(
        `INSERT INTO elements (state_id, element_key, tag, role, accessible_name, logical_name, text, is_destructive)
         VALUES (?, 'btn_login', 'button', 'button', 'Sign In', 'Sign In Button', 'Sign In', 0)`
      )
      .run(s1Id);
    const elId = Number(el.lastInsertRowid);

    // 5. Transition with initial 'draft' review status
    const tr = db
      .prepare(
        `INSERT INTO transitions (run_id, role_id, from_state_id, to_state_id, element_id, action, outcome, replay_json, observed_at, review_status)
         VALUES (?, ?, ?, ?, ?, 'click', 'navigated', '{}', '2026-10-15T00:00:00Z', 'draft')`
      )
      .run(runId, roleId, s1Id, s2Id, elId);
    trId = Number(tr.lastInsertRowid);
  });

  afterEach(() => {
    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  it('assigns stable scenarioKey and contentHash upon reconciliation', () => {
    const nodes = extractNodePacks(db, runId);
    reconcileReviewStatuses(db, runId, nodes);

    const row = db
      .prepare('SELECT scenario_key, content_hash, review_status FROM transitions WHERE id = ?')
      .get(trId) as { scenario_key: string; content_hash: string; review_status: string };

    expect(row.scenario_key).toBe('page:login:click_sign_in_button');
    expect(row.content_hash).toBeDefined();
    expect(row.content_hash.length).toBeGreaterThan(6);
    expect(row.review_status).toBe('draft');
  });

  it('auto-reverts approved status to needs_review when scenario content changes', () => {
    const nodes = extractNodePacks(db, runId);
    reconcileReviewStatuses(db, runId, nodes);

    // User approves the scenario
    db.prepare(`UPDATE transitions SET review_status = 'approved' WHERE id = ?`).run(trId);

    // Simulate UI change: element logical name changes from "Sign In Button" to "Submit Login"
    const elId = db.prepare('SELECT element_id FROM transitions WHERE id = ?').get(trId) as { element_id: number };
    db.prepare(`UPDATE elements SET logical_name = 'Submit Login' WHERE id = ?`).run(elId.element_id);

    // Regenerate / Reconcile
    const reNodes = extractNodePacks(db, runId);
    reconcileReviewStatuses(db, runId, reNodes);

    const updated = db
      .prepare('SELECT review_status, content_hash FROM transitions WHERE id = ?')
      .get(trId) as { review_status: string; content_hash: string };

    expect(updated.review_status).toBe('has_changed');
  });

  it('omits draft scenarios by default in buildPlaywrightSuite, but includes them with includeDraft = true', () => {
    // 1. By default, with review_status = 'draft', the transition is not in .feature file
    const defaultSuite = buildPlaywrightSuite(db, runId, 'https://example.com', { includeDraft: false });
    const featureFile = defaultSuite.files.find((f) => f.path.endsWith('.feature'));
    expect(featureFile).toBeDefined();
    expect(featureFile?.content).not.toContain('Sign In Button');

    // 2. With includeDraft: true, the draft scenario is exported
    const draftSuite = buildPlaywrightSuite(db, runId, 'https://example.com', { includeDraft: true });
    const draftFeature = draftSuite.files.find((f) => f.path.endsWith('.feature'));
    expect(draftFeature?.content).toContain('Sign In Button');

    // 3. When approved, it is exported by default
    db.prepare(`UPDATE transitions SET review_status = 'approved' WHERE id = ?`).run(trId);
    const approvedSuite = buildPlaywrightSuite(db, runId, 'https://example.com');
    const approvedFeature = approvedSuite.files.find((f) => f.path.endsWith('.feature'));
    expect(approvedFeature?.content).toContain('Sign In Button');
  });

  it('disambiguates duplicate scenario keys with element id tiebreaker', () => {
    // Insert a second element and transition with the identical logical_name ("Sign In Button")
    const el2 = db
      .prepare(`INSERT INTO elements (state_id, element_key, tag, logical_name) VALUES (1, 'btn_login_2', 'button', 'Sign In Button')`)
      .run();
    const el2Id = Number(el2.lastInsertRowid);

    const tr2 = db
      .prepare(`INSERT INTO transitions (run_id, role_id, from_state_id, to_state_id, element_id, action, outcome, replay_json, observed_at)
        VALUES (?, 1, 1, 2, ?, 'click', 'navigated', '[]', '2024-01-01T00:00:00Z')`)
      .run(runId, el2Id);
    const tr2Id = Number(tr2.lastInsertRowid);

    const nodes = extractNodePacks(db, runId);
    const node1 = nodes.find((n) => n.stateId === 1);
    expect(node1).toBeDefined();

    const t1 = node1?.outgoingTransitions.find((t) => t.transitionId === trId);
    const t2 = node1?.outgoingTransitions.find((t) => t.transitionId === tr2Id);

    expect(t1?.scenarioKey).toBe(`page:login:click_sign_in_button_el1`);
    expect(t2?.scenarioKey).toBe(`page:login:click_sign_in_button_el${el2Id}`);
    expect(t1?.scenarioKey).not.toBe(t2?.scenarioKey);
  });
});
