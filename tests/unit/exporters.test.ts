import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, rmSync } from 'node:fs';
import { openDb } from '../../src/store/db.js';
import type { Db } from '../../src/store/db.js';
import {
  exportJson,
  exportMermaid,
  exportTree,
  exportMatrix,
  exportContext,
  exportAiDebug,
  exportHtml,
} from '../../src/report/exporters.js';

let db: Db;
let testDir: string;

function seedDb(db: Db): { runId: number } {
  db.exec(`
    INSERT INTO runs (id, env_name, base_url, status, started_at, tool_version, config_json)
    VALUES (1, 'staging', 'http://example.com', 'completed', '2024-01-01T00:00:00Z', '0.1.0', '{}');

    INSERT INTO roles (id, name) VALUES (1, 'guest'), (2, 'admin');

    INSERT INTO pages (id, run_id, origin, route_template, first_seen_url)
    VALUES (1, 1, 'http://example.com', '/dashboard', 'http://example.com/dashboard');

    INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth,
      title, url_raw, url_restorable, restore_json, first_role_id, created_at)
    VALUES
      (1, 1, 1, 'page', 'fp1', 'ch1', 0, 'Dashboard', 'http://example.com/', 1, '[]', 1, '2024-01-01'),
      (2, 1, 1, 'page', 'fp2', 'ch2', 1, 'Settings', 'http://example.com/settings', 1, '[]', 1, '2024-01-01');

    INSERT INTO state_access (state_id, role_id, first_seen_at) VALUES
      (1, 1, '2024-01-01'), (1, 2, '2024-01-01'), (2, 2, '2024-01-01');

    INSERT INTO elements (id, state_id, element_key, tag, is_destructive, is_mutating_submit)
    VALUES (1, 1, 'a:settings', 'a', 0, 0);

    INSERT INTO transitions (id, run_id, role_id, from_state_id, to_state_id, element_id,
      action, outcome, opened_new_tab, replay_json, observed_at)
    VALUES (1, 1, 1, 1, 2, 1, 'click', 'navigated', 0, '[]', '2024-01-01');

    INSERT INTO endpoints (id, run_id, method, origin, path_template, hit_count, status_codes_json, first_seen_at)
    VALUES (1, 1, 'GET', 'http://example.com', '/api/v1/users', 5, '{"200":5}', '2024-01-01');

    INSERT INTO issues (id, run_id, type, severity, message, needs_manual_recheck, created_at)
    VALUES (1, 1, 'http_5xx', 'high', 'Server error on /api', 1, '2024-01-01');
  `);
  return { runId: 1 };
}

beforeEach(() => {
  testDir = join(tmpdir(), `exporter-test-${Date.now()}`);
  mkdirSync(testDir, { recursive: true });
  db = openDb(join(testDir, 'test.db'));
});

afterEach(() => {
  db.close();
  rmSync(testDir, { recursive: true, force: true });
});

describe('exportJson', () => {
  it('returns valid JSON with states, transitions, issues', () => {
    const { runId } = seedDb(db);
    const json = exportJson(db, runId);
    const parsed = JSON.parse(json);
    expect(parsed.states).toHaveLength(2);
    expect(parsed.transitions).toHaveLength(1);
    expect(parsed.issues).toHaveLength(1);
  });

  it('returns empty arrays for unknown run', () => {
    const json = exportJson(db, 9999);
    const parsed = JSON.parse(json);
    expect(parsed.states).toHaveLength(0);
    expect(parsed.transitions).toHaveLength(0);
  });
});

describe('exportMermaid', () => {
  it('starts with stateDiagram-v2', () => {
    const { runId } = seedDb(db);
    const out = exportMermaid(db, runId);
    expect(out).toMatch(/^stateDiagram-v2/);
  });

  it('contains transition edge', () => {
    const { runId } = seedDb(db);
    const out = exportMermaid(db, runId);
    expect(out).toContain('S1 --> S2');
  });

  it('deduplicates edges', () => {
    const { runId } = seedDb(db);
    // Add duplicate transition
    db.exec(`INSERT INTO transitions (run_id, role_id, from_state_id, to_state_id, element_id,
      action, outcome, opened_new_tab, replay_json, observed_at)
    VALUES (1, 1, 1, 2, 1, 'click', 'navigated', 0, '[]', '2024-01-01');`);
    const out = exportMermaid(db, runId);
    const matches = (out.match(/S1 --> S2/g) || []).length;
    expect(matches).toBe(1);
  });
});

describe('exportTree', () => {
  it('groups states by route template', () => {
    const { runId } = seedDb(db);
    const out = exportTree(db, runId);
    expect(out).toContain('/dashboard');
    expect(out).toContain('State 1');
    expect(out).toContain('State 2');
  });
});

describe('exportMatrix', () => {
  it('contains role names in header', () => {
    const { runId } = seedDb(db);
    const out = exportMatrix(db, runId);
    expect(out).toContain('guest');
    expect(out).toContain('admin');
  });

  it('marks accessible states with checkmark', () => {
    const { runId } = seedDb(db);
    const out = exportMatrix(db, runId);
    expect(out).toContain('✅');
  });

  it('marks inaccessible states with X', () => {
    const { runId } = seedDb(db);
    const out = exportMatrix(db, runId);
    expect(out).toContain('❌');
  });
});

describe('exportContext', () => {
  it('contains run ID', () => {
    const { runId } = seedDb(db);
    const out = exportContext(db, runId);
    expect(out).toContain('Run 1');
  });

  it('contains API endpoints', () => {
    const { runId } = seedDb(db);
    const out = exportContext(db, runId);
    expect(out).toContain('/api/v1/users');
  });

  it('does not exceed 24000 chars (token budget)', () => {
    const { runId } = seedDb(db);
    const out = exportContext(db, runId);
    expect(out.length).toBeLessThanOrEqual(24050);
  });

  it('redacts sensitive keywords', () => {
    const { runId } = seedDb(db);
    // Inject a state with a "token" in URL to test redaction
    db.exec(`UPDATE states SET url_raw = 'http://example.com/reset?token=abc123' WHERE id = 1`);
    const out = exportContext(db, runId);
    expect(out).not.toContain('token=abc123');
    expect(out).toContain('[REDACTED]');
  });
});

describe('exportAiDebug', () => {
  it('returns not-found message for unknown run', () => {
    const out = exportAiDebug(db, 9999);
    expect(out).toContain('not found');
  });

  it('includes run summary table with run ID', () => {
    const { runId } = seedDb(db);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('## Run Summary');
    expect(out).toContain('Run #1');
  });

  it('includes graph nodes section with state titles', () => {
    const { runId } = seedDb(db);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('## Graph Nodes');
    expect(out).toContain('Dashboard');
  });

  it('includes transitions edge list', () => {
    const { runId } = seedDb(db);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('## Transitions (Edge List)');
    expect(out).toContain('S1');
    expect(out).toContain('S2');
  });

  it('includes BDD scenarios section', () => {
    const { runId } = seedDb(db);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('## BDD Scenarios');
  });

  it('includes identity issues section', () => {
    const { runId } = seedDb(db);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('## Identity Issues');
  });

  it('includes API endpoints section', () => {
    const { runId } = seedDb(db);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('## API Endpoints Discovered');
    expect(out).toContain('/api/v1/users');
  });

  it('renders prominent warning when run is truncated due to max_states_reached', () => {
    const { runId } = seedDb(db);
    db.prepare(`UPDATE runs SET stop_reason = 'max_states_reached' WHERE id = ?`).run(runId);
    const out = exportAiDebug(db, runId);
    expect(out).toContain('TRUNCATED RUN WARNING');
    expect(out).toContain('| Truncated | **YES** (max_states_reached) |');
  });
});

describe('exportHtml', () => {
  it('generates valid HTML document with interactive graph and states', () => {
    const { runId } = seedDb(db);
    const out = exportHtml(db, runId);
    expect(out).toContain('<!DOCTYPE html>');
    expect(out).toContain('AppMap Visual Studio');
    expect(out).toContain('flow-canvas');
    expect(out).toContain('Dashboard');
  });

  it('displays truncation badge when run hit max_states_reached', () => {
    const { runId } = seedDb(db);
    db.prepare(`UPDATE runs SET stop_reason = 'max_states_reached' WHERE id = ?`).run(runId);
    const out = exportHtml(db, runId);
    expect(out).toContain('⚠️ Truncated (max_states_reached)');
  });

  it('includes AI Prompt ZIP and Import Scenarios buttons in navbar', () => {
    const { runId } = seedDb(db);
    const out = exportHtml(db, runId);
    expect(out).toContain('id="btn-export-ai-prompt"');
    expect(out).toContain('/api/export/ai-prompt-zip?run=1');
    expect(out).toContain('openImportScenariosModal()');
    expect(out).toContain('import-scenarios-modal');
  });

  it('renders synthetic scenarios with multi-step Gherkin and synthetic badge', () => {
    const { runId } = seedDb(db);
    const syntheticReplay = JSON.stringify({
      synthetic: true,
      scenario_name: 'AI Test User Updates Profile',
      steps: [
        { action: 'navigate', target: '/settings' },
        { action: 'fill', target: 'username-input', value: 'john_doe' },
        { action: 'click', target: 'btn-save' },
        { action: 'assert', target: 'success-toast' },
      ],
    });

    db.prepare(`
      INSERT INTO transitions (id, run_id, role_id, from_state_id, to_state_id, action, outcome, opened_new_tab, replay_json, scenario_key, review_status, observed_at)
      VALUES (99, 1, 1, 1, 2, 'click', 'navigated', 0, ?, 'synthetic:ai_profile_update', 'draft', '2024-01-01')
    `).run(syntheticReplay);

    const out = exportHtml(db, runId);
    expect(out).toContain('AI Test User Updates Profile');
    expect(out).toContain('@synthetic(llm)');
    expect(out).toContain('the user fills in \\"username-input\\" with \\"john_doe\\"');
    expect(out).toContain('Then the element \\"success-toast\\" should be visible');
  });
});
