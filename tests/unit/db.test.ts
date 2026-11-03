import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDb, getSchemaVersion } from '../../src/store/db.js';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

let testDir: string;

beforeEach(() => {
  testDir = join(tmpdir(), `appmap-test-${Date.now()}`);
  mkdirSync(testDir, { recursive: true });
});

afterEach(() => {
  rmSync(testDir, { recursive: true, force: true });
});

describe('openDb', () => {
  it('migrates from empty and sets schema_version', () => {
    const db = openDb(join(testDir, 'test.db'));
    const version = getSchemaVersion(db);
    expect(version).toBe('1');
    db.close();
  });

  it('is idempotent — running twice does not error', () => {
    const dbPath = join(testDir, 'test.db');
    const db1 = openDb(dbPath);
    db1.close();
    const db2 = openDb(dbPath);
    expect(getSchemaVersion(db2)).toBe('1');
    db2.close();
  });

  it('allows fill action in transitions table', () => {
    const db = openDb(join(testDir, 'fill.db'));
    // Insert run, role, state, transition with action='fill'
    db.exec(`
      INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
      VALUES ('test', 'http://test', 'running', '2026-10-24', '1.0', '{}');
      INSERT INTO roles (name) VALUES ('guest');
      INSERT INTO pages (run_id, origin, route_template, first_seen_url)
      VALUES (1, 'http://test', '/', 'http://test/');
      INSERT INTO states (run_id, page_id, kind, fingerprint, content_hash, depth, url_raw, restore_json, first_role_id, created_at)
      VALUES (1, 1, 'page', 'fp1', 'ch1', 0, 'http://test/', '[]', 1, '2026-10-24');
      INSERT INTO transitions (run_id, role_id, from_state_id, action, outcome, replay_json, observed_at)
      VALUES (1, 1, 1, 'fill', 'inline_change', '[]', '2026-10-24');
    `);
    const row = db.prepare('SELECT action FROM transitions WHERE id = 1').get() as { action: string };
    expect(row.action).toBe('fill');
    db.close();
  });
});
