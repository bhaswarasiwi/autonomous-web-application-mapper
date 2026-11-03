import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, type Db } from '../../src/store/db.js';
import { exportPlaywrightSuite, exportPlaywrightZip } from '../../src/report/playwright-exporter.js';

describe('Milestone M8: Playwright Suite End-to-End Integration', () => {
  let testDir: string;
  let db: Db;
  let runId: number;

  beforeEach(() => {
    testDir = join(tmpdir(), `appmap-m8-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    const dbPath = join(testDir, 'test.db');
    db = openDb(dbPath);

    // Seed test data
    const runRes = db
      .prepare(
        `INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
         VALUES ('staging', 'https://www.saucedemo.com', 'completed', '2026-10-12T00:00:00Z', '0.1.0', '{}')`
      )
      .run();
    runId = Number(runRes.lastInsertRowid);

    const roleRes = db.prepare(`INSERT INTO roles (name) VALUES ('guest')`).run();
    const roleId = Number(roleRes.lastInsertRowid);

    const pageRes = db
      .prepare(
        `INSERT INTO pages (run_id, origin, route_template, first_seen_url, title)
         VALUES (?, 'https://www.saucedemo.com', '/', 'https://www.saucedemo.com/', 'Swag Labs Login')`
      )
      .run(runId);
    const pageId = Number(pageRes.lastInsertRowid);

    const stateRes = db
      .prepare(
        `INSERT INTO states (run_id, page_id, kind, fingerprint, content_hash, depth, title, url_raw, url_restorable, restore_json, first_role_id, created_at)
         VALUES (?, ?, 'page', 'fp_login', 'hash_login', 0, 'Login Page', 'https://www.saucedemo.com/', 1, '{}', ?, '2026-10-12T00:00:00Z')`
      )
      .run(runId, pageId, roleId);
    const stateId = Number(stateRes.lastInsertRowid);

    const elRes = db
      .prepare(
        `INSERT INTO elements (state_id, element_key, tag, role, accessible_name, text, input_type, is_destructive, is_mutating_submit)
         VALUES (?, 'el_user', 'input', 'textbox', 'Username Input', '', 'text', 0, 0)`
      )
      .run(stateId);
    const elId = Number(elRes.lastInsertRowid);

    db.prepare(
      `INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
       VALUES (?, 'testid', 'user-name', 1, 1, 0.99)`
    ).run(elId);

    // Request
    db.prepare(
      `INSERT INTO requests (run_id, role_id, method, url_template, origin, resource_type, status, has_auth_header, is_third_party, failed, observed_at)
       VALUES (?, ?, 'POST', '/api/v1/auth', 'https://www.saucedemo.com', 'fetch', 200, 0, 0, 0, '2026-10-12T00:00:00Z')`
    ).run(runId, roleId);
  });

  afterEach(() => {
    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  it('exports full standalone Playwright suite into target directory', () => {
    const outDir = join(testDir, 'generated-suite');
    const result = exportPlaywrightSuite(db, runId, outDir, 'https://www.saucedemo.com');

    expect(result.nodeCount).toBe(1);
    expect(result.files.length).toBeGreaterThan(5);

    // Verify files on disk
    expect(existsSync(join(outDir, 'pages', 'BasePage.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'pages', 'LoginPage.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'pages', 'index.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'features', 'homepage.feature'))).toBe(true);
    expect(existsSync(join(outDir, 'steps', 'common.steps.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'api', 'client.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'tests', 'api', 'section_homepage.spec.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'tests', 'api', 'journey_flow.spec.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'playwright.config.ts'))).toBe(true);
    expect(existsSync(join(outDir, 'package.json'))).toBe(true);
    expect(existsSync(join(outDir, '.github', 'workflows', 'playwright.yml'))).toBe(true);
    expect(existsSync(join(outDir, 'INSTRUCTION.md'))).toBe(true);

    const loginPageContent = readFileSync(join(outDir, 'pages', 'LoginPage.ts'), 'utf-8');
    expect(loginPageContent).toContain('export class LoginPage extends BasePage');
    expect(loginPageContent).toContain('readonly usernameInput: Locator;');
    expect(loginPageContent).toContain('async fillUsernameInput(value: string)');

    const instructionContent = readFileSync(join(outDir, 'INSTRUCTION.md'), 'utf-8');
    expect(instructionContent).toContain('npm install');
    expect(instructionContent).toContain('npx playwright install chromium');
  });

  it('exports standalone ZIP archive', () => {
    const zipPath = join(testDir, 'test-suite.zip');
    const result = exportPlaywrightZip(db, runId, zipPath, 'https://www.saucedemo.com');
    expect(result.fileCount).toBeGreaterThan(5);
    expect(existsSync(zipPath)).toBe(true);
  });
});
