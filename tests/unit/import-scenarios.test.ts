import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, type Db } from '../../src/store/db.js';
import { importSyntheticScenarios } from '../../src/report/scenario-importer.js';
import type { SyntheticScenario } from '../../src/report/aiPromptSchema.js';
import { extractNodePacks, clusterNodePacks } from '../../src/report/noding.js';
import { generateBddSuite } from '../../src/report/bdd-generator.js';
import { buildPlaywrightSuite } from '../../src/report/playwright-exporter.js';

describe('Scenario Importer & Review Gate Ingestion (Phase 8 Priority 2)', () => {
  let db: Db;
  let testDir: string;
  let runId: number;
  let stateId: number;

  beforeEach(() => {
    testDir = join(tmpdir(), `appmap-importer-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    db = openDb(join(testDir, 'test.db'));

    const runRes = db
      .prepare(
        `INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
         VALUES ('staging', 'https://example.com', 'completed', '2026-10-24T12:00:00Z', '0.1.0', '{}')`,
      )
      .run();
    runId = Number(runRes.lastInsertRowid);

    const roleRes = db.prepare(`INSERT INTO roles (name) VALUES ('guest')`).run();
    const roleId = Number(roleRes.lastInsertRowid);

    const pageRes = db
      .prepare(
        `INSERT INTO pages (run_id, origin, route_template, first_seen_url, title)
         VALUES (?, 'https://example.com', '/login', 'https://example.com/login', 'Login Page')`,
      )
      .run(runId);
    const pageId = Number(pageRes.lastInsertRowid);

    const stateRes = db
      .prepare(
        `INSERT INTO states (run_id, page_id, kind, fingerprint, content_hash, depth, title, url_raw, url_restorable, restore_json, first_role_id, created_at)
         VALUES (?, ?, 'page', 'fp-login', 'ch-login', 1, 'Login Page', 'https://example.com/login', 1, '{}', ?, '2026-10-24T12:00:00Z')`,
      )
      .run(runId, pageId, roleId);
    stateId = Number(stateRes.lastInsertRowid);

    // Insert form fields and button
    const emailEl = db
      .prepare(
        `INSERT INTO elements (state_id, element_key, tag, accessible_name, text, input_type, attributes_json)
         VALUES (?, 'input_email', 'input', 'Email Address', '', 'email', '{"name":"email","required":true}')`,
      )
      .run(stateId);
    const emailElId = Number(emailEl.lastInsertRowid);

    db.prepare(
      `INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
       VALUES (?, 'label', 'Email Address', 3, 1, 0.85)`,
    ).run(emailElId);

    const btnEl = db
      .prepare(
        `INSERT INTO elements (state_id, element_key, tag, accessible_name, text, input_type, attributes_json)
         VALUES (?, 'btn_login', 'button', 'Login Button', 'Login', NULL, '{"type":"submit"}')`,
      )
      .run(stateId);
    const btnElId = Number(btnEl.lastInsertRowid);

    db.prepare(
      `INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
       VALUES (?, 'role', 'button[name="Login"]', 2, 1, 0.9)`,
    ).run(btnElId);
  });

  afterEach(() => {
    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  it('ingests synthetic scenarios into SQLite transitions with draft status and synthetic key', () => {
    const syntheticScenarios: SyntheticScenario[] = [
      {
        name: 'Negative Login: Empty Password',
        description: 'Verify login fails with warning when password is not supplied',
        priority: 'high',
        tags: ['auth', 'negative', 'security'],
        start_route: '/login',
        steps: [
          {
            action: 'navigate',
            target: '/login',
            expected_outcome: 'navigated',
          },
          {
            action: 'fill',
            target: 'Email Address',
            value: 'attacker@example.com',
            expected_outcome: 'inline_change',
          },
          {
            action: 'click',
            target: 'Login Button',
            expected_outcome: 'inline_change',
            security_flag: true,
          },
          {
            action: 'assert',
            target: 'Password is required',
            expected_outcome: 'Password is required visible',
          },
        ],
      },
    ];

    const result = importSyntheticScenarios(db, runId, syntheticScenarios);
    expect(result.importedCount).toBe(1);
    expect(result.updatedCount).toBe(0);
    expect(result.scenarioKeys[0]).toContain('synthetic:negative_login_empty_password');

    // Verify row in transitions table
    const transition = db
      .prepare('SELECT * FROM transitions WHERE run_id = ? AND scenario_key = ?')
      .get(runId, result.scenarioKeys[0]!) as Record<string, unknown>;

    expect(transition).toBeDefined();
    expect(transition['review_status']).toBe('draft');
    expect(transition['action']).toBe('fill'); // primary interactive action
    expect(transition['from_state_id']).toBe(stateId);

    const replay = JSON.parse(String(transition['replay_json']));
    expect(replay.synthetic).toBe(true);
    expect(replay.steps).toHaveLength(4);
  });

  it('updates existing synthetic scenario when re-imported', () => {
    const initialScenario: SyntheticScenario[] = [
      {
        name: 'Re-import Test Scenario',
        priority: 'medium',
        tags: ['test'],
        start_route: '/login',
        steps: [
          {
            action: 'click',
            target: 'Login Button',
          },
        ],
      },
    ];

    const res1 = importSyntheticScenarios(db, runId, initialScenario);
    expect(res1.importedCount).toBe(1);

    const updatedScenario: SyntheticScenario[] = [
      {
        name: 'Re-import Test Scenario',
        description: 'Updated description',
        priority: 'high',
        tags: ['test', 'updated'],
        start_route: '/login',
        steps: [
          {
            action: 'click',
            target: 'Login Button',
            expected_outcome: 'toast_shown',
          },
        ],
      },
    ];

    const res2 = importSyntheticScenarios(db, runId, updatedScenario);
    expect(res2.importedCount).toBe(0);
    expect(res2.updatedCount).toBe(1);

    const transition = db
      .prepare('SELECT * FROM transitions WHERE run_id = ? AND scenario_key = ?')
      .get(runId, res2.scenarioKeys[0]!) as Record<string, unknown>;

    expect(transition['outcome']).toBe('toast_shown');
  });

  it('renders synthetic scenarios with @synthetic(llm) tag in BDD generator', () => {
    const scenario: SyntheticScenario = {
      name: 'SQL Injection Boundary Check',
      description: 'Test SQL payload in login form',
      priority: 'critical',
      tags: ['security', 'sqli'],
      start_route: '/login',
      steps: [
        {
          action: 'fill',
          target: 'Email Address',
          value: "' OR '1'='1",
        },
        {
          action: 'click',
          target: 'Login Button',
        },
        {
          action: 'assert',
          target: 'Invalid credentials',
          expected_outcome: 'Invalid credentials should be visible',
        },
      ],
    };

    importSyntheticScenarios(db, runId, [scenario]);

    const nodePacks = extractNodePacks(db, runId);
    const clusters = clusterNodePacks(nodePacks);

    // 1. By default (includeDraft: false), draft synthetic scenario should not be exported
    const defaultSuite = generateBddSuite(clusters, nodePacks, { includeDraft: false });
    const defaultContent = defaultSuite.find((f) => f.path.endsWith('.feature'))?.content || '';
    expect(defaultContent).not.toContain('@synthetic(llm)');

    // 2. With includeDraft: true, draft synthetic scenario IS exported
    const draftSuite = generateBddSuite(clusters, nodePacks, { includeDraft: true });
    const draftContent = draftSuite.find((f) => f.path.endsWith('.feature'))?.content || '';
    expect(draftContent).toContain('@synthetic(llm)');
    expect(draftContent).toContain('SQL Injection Boundary Check');
    expect(draftContent).toContain('When the user fills in "Email Address" with "\' OR \'1\'=\'1"');
    expect(draftContent).toContain('And the user clicks "Login Button"');
    expect(draftContent).toContain('Then Invalid credentials should be visible');

    // 3. When approved via Review Gate, it is exported even when includeDraft: false
    db.prepare("UPDATE transitions SET review_status = 'approved' WHERE run_id = ?").run(runId);
    const approvedPacks = extractNodePacks(db, runId);
    const approvedClusters = clusterNodePacks(approvedPacks);
    const approvedSuite = generateBddSuite(approvedClusters, approvedPacks, { includeDraft: false });
    const approvedContent = approvedSuite.find((f) => f.path.endsWith('.feature'))?.content || '';
    expect(approvedContent).toContain('@synthetic(llm)');
    expect(approvedContent).toContain('SQL Injection Boundary Check');
  });

  it('compiles approved synthetic scenarios into Playwright test suite', () => {
    const scenario: SyntheticScenario = {
      name: 'Approved Synthetic Journey',
      priority: 'high',
      tags: ['journey'],
      start_route: '/login',
      steps: [
        {
          action: 'fill',
          target: 'Email Address',
          value: 'approved@example.com',
        },
        {
          action: 'click',
          target: 'Login Button',
        },
      ],
    };

    importSyntheticScenarios(db, runId, [scenario]);
    db.prepare("UPDATE transitions SET review_status = 'approved' WHERE run_id = ?").run(runId);

    const result = buildPlaywrightSuite(db, runId, 'https://example.com', { includeDraft: false });
    expect(result.files.length).toBeGreaterThan(0);
    const featureFile = result.files.find((f) => f.path.endsWith('.feature'));
    expect(featureFile).toBeDefined();
    expect(featureFile?.content).toContain('@synthetic(llm)');
    expect(featureFile?.content).toContain('Approved Synthetic Journey');
  });
});
