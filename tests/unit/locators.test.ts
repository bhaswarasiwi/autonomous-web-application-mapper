import { describe, it, expect } from 'vitest';
import { getStrategyScore, type LocatorStrategy } from '../../src/extract/locators.js';
import { openDb } from '../../src/store/db.js';
import { getLocatorsForElement, upsertLocator } from '../../src/store/repos/index.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';

describe('getStrategyScore', () => {
  it('testid has score 1.0', () => {
    expect(getStrategyScore('testid')).toBe(1.0);
  });

  it('role has score 0.9', () => {
    expect(getStrategyScore('role')).toBe(0.9);
  });

  it('label has score 0.85', () => {
    expect(getStrategyScore('label')).toBe(0.85);
  });

  it('placeholder has score 0.8', () => {
    expect(getStrategyScore('placeholder')).toBe(0.8);
  });

  it('text has score 0.7', () => {
    expect(getStrategyScore('text')).toBe(0.7);
  });

  it('css has score 0.6', () => {
    expect(getStrategyScore('css')).toBe(0.6);
  });

  it('xpath has score 0.5', () => {
    expect(getStrategyScore('xpath')).toBe(0.5);
  });

  it('strategies are ranked in descending order', () => {
    const ordered: LocatorStrategy[] = [
      'testid', 'role', 'label', 'placeholder', 'text', 'css', 'xpath',
    ];
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(getStrategyScore(ordered[i]!)).toBeGreaterThan(
        getStrategyScore(ordered[i + 1]!),
      );
    }
  });

  it('getLocatorsForElement orders highest rank (testid) before lowest rank (xpath)', () => {
    const testDir = join(tmpdir(), `test-loc-rank-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    const db = openDb(join(testDir, 'test.db'));

    db.exec(`
      INSERT INTO runs (id, env_name, base_url, status, started_at, tool_version, config_json)
      VALUES (1, 'staging', 'http://example.com', 'running', '2024-01-01', '0.1.0', '{}');
      INSERT INTO pages (id, run_id, origin, route_template, first_seen_url)
      VALUES (1, 1, 'http://example.com', '/', 'http://example.com');
      INSERT INTO roles (id, name) VALUES (1, 'guest');
      INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth, title, url_raw, url_restorable, restore_json, first_role_id, created_at)
      VALUES (1, 1, 1, 'page', 'fp', 'ch', 0, 'Home', 'http://example.com', 1, '[]', 1, '2024-01-01');
      INSERT INTO elements (id, state_id, element_key, tag) VALUES (1, 1, 'btn_login', 'button');
    `);

    // Insert xpath (rank 0.5) first, then testid (rank 1.0)
    upsertLocator(db, {
      element_id: 1,
      strategy: 'xpath',
      expression: '//button[@id="login"]',
      rank: 0.5,
      unique_in_state: 1,
      stability_score: 0.5,
    });

    upsertLocator(db, {
      element_id: 1,
      strategy: 'testid',
      expression: 'login-btn',
      rank: 1.0,
      unique_in_state: 1,
      stability_score: 0.95,
    });

    upsertLocator(db, {
      element_id: 1,
      strategy: 'text',
      expression: 'Log In',
      rank: 0.7,
      unique_in_state: 1,
      stability_score: 0.7,
    });

    const locs = getLocatorsForElement(db, 1);
    expect(locs.length).toBe(3);
    expect(locs[0]?.strategy).toBe('testid');
    expect(locs[0]?.rank).toBe(1.0);
    expect(locs[1]?.strategy).toBe('text');
    expect(locs[1]?.rank).toBe(0.7);
    expect(locs[2]?.strategy).toBe('xpath');
    expect(locs[2]?.rank).toBe(0.5);

    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });
});
