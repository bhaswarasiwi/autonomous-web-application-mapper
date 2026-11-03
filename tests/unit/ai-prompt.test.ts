import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, type Db } from '../../src/store/db.js';
import { tokenCount, MAX_TOKENS_PER_CHUNK } from '../../src/util/token.js';
import {
  validateSyntheticScenarios,
  SyntheticScenariosFileSchema,
  AiPromptManifestSchema,
} from '../../src/report/aiPromptSchema.js';
import { exportAiPrompt } from '../../src/report/exporters.js';

describe('Token Estimator (token.ts)', () => {
  it('handles empty strings and nullish values', () => {
    expect(tokenCount('')).toBe(0);
  });

  it('estimates short sentences realistically', () => {
    const text = 'Given the user is on the login page';
    const count = tokenCount(text);
    // 7 words -> approx 7-10 tokens
    expect(count).toBeGreaterThanOrEqual(7);
    expect(count).toBeLessThanOrEqual(12);
  });

  it('accounts for code, punctuation, and markdown formatting', () => {
    const text = `
    \`\`\`json
    { "action": "click", "target": "#submit" }
    \`\`\`
    `;
    const count = tokenCount(text);
    expect(count).toBeGreaterThan(10);
  });

  it('provides MAX_TOKENS_PER_CHUNK default safety budget', () => {
    expect(MAX_TOKENS_PER_CHUNK).toBe(3500);
  });
});

describe('AI Prompt Schema & Validation (aiPromptSchema.ts)', () => {
  it('validates a correct synthetic scenario JSON structure', () => {
    const validData = {
      scenarios: [
        {
          name: 'Negative Login: Empty Password Submission',
          description: 'Ensure error message is displayed when password is empty',
          priority: 'high',
          tags: ['auth', 'negative', 'smoke'],
          start_route: '/login',
          steps: [
            {
              action: 'navigate',
              target: '/login',
              expected_outcome: 'navigated',
            },
            {
              action: 'fill',
              target: 'email',
              value: 'test@example.com',
              expected_outcome: 'inline_change',
            },
            {
              action: 'click',
              target: 'login_btn',
              expected_outcome: 'inline_change',
              security_flag: false,
            },
            {
              action: 'assert',
              target: 'Password is required',
              expected_outcome: 'error visible',
            },
          ],
        },
      ],
    };

    const res = validateSyntheticScenarios(validData);
    expect(res.success).toBe(true);
    expect(res.data).toHaveLength(1);
    expect(res.data?.[0]?.name).toBe('Negative Login: Empty Password Submission');
  });

  it('accepts bare array format and transforms to scenarios array', () => {
    const arrayData = [
      {
        name: 'Bare array scenario',
        steps: [
          {
            action: 'click',
            target: 'button_ok',
          },
        ],
      },
    ];

    const parsed = SyntheticScenariosFileSchema.safeParse(arrayData);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.scenarios).toHaveLength(1);
    }
  });

  it('rejects invalid action types with descriptive error', () => {
    const invalidData = {
      scenarios: [
        {
          name: 'Bad Action Scenario',
          steps: [
            {
              action: 'invalid_action_foo',
              target: 'button',
            },
          ],
        },
      ],
    };

    const res = validateSyntheticScenarios(invalidData);
    expect(res.success).toBe(false);
    expect(res.errors).toBeDefined();
    expect(res.errors?.[0]).toContain('action');
  });

  it('rejects scenario missing required steps', () => {
    const invalidData = {
      scenarios: [
        {
          name: 'Empty Steps Scenario',
          steps: [],
        },
      ],
    };

    const res = validateSyntheticScenarios(invalidData);
    expect(res.success).toBe(false);
    expect(res.errors?.[0]).toContain('steps');
  });
});

describe('Chunked AI Prompt Exporter (exportAiPrompt)', () => {
  let db: Db;
  let testDir: string;
  let runId: number;

  beforeEach(() => {
    testDir = join(tmpdir(), `appmap-aiprompt-test-${Date.now()}`);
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

    // Create 3 pages & states
    for (let i = 1; i <= 3; i++) {
      const pageRes = db
        .prepare(
          `INSERT INTO pages (run_id, origin, route_template, first_seen_url, title)
           VALUES (?, 'https://example.com', ?, ?, ?)`,
        )
        .run(runId, `/page-${i}`, `https://example.com/page-${i}`, `Page ${i}`);
      const pageId = Number(pageRes.lastInsertRowid);

      const stateRes = db
        .prepare(
          `INSERT INTO states (run_id, page_id, kind, fingerprint, content_hash, depth, title, url_raw, url_restorable, restore_json, first_role_id, created_at)
           VALUES (?, ?, 'page', ?, ?, 1, ?, ?, 1, '{}', ?, '2026-10-24T12:00:00Z')`,
        )
        .run(runId, pageId, `fp-${i}`, `ch-${i}`, `Page ${i}`, `https://example.com/page-${i}`, roleId);
      const stateId = Number(stateRes.lastInsertRowid);

      // Add elements
      const elRes = db
        .prepare(
          `INSERT INTO elements (state_id, element_key, tag, text, input_type, attributes_json)
           VALUES (?, ?, 'button', ?, NULL, '{"data-testid":"btn-${i}"}')`,
        )
        .run(stateId, `btn_page_${i}`, `Button ${i}`);
      const elId = Number(elRes.lastInsertRowid);

      db.prepare(
        `INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
         VALUES (?, 'testid', ?, 1, 1, 1.0)`,
      ).run(elId, `btn-${i}`);
    }

    // Add API endpoint
    db.prepare(
      `INSERT INTO endpoints (run_id, method, origin, path_template, hit_count, status_codes_json, first_seen_at)
       VALUES (?, 'GET', 'https://example.com', '/api/data', 5, '{"200":5}', '2026-10-24T12:00:00Z')`,
    ).run(runId);
  });

  afterEach(() => {
    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  it('exports chunks and valid manifest within token budget', () => {
    const outDir = join(testDir, 'ai-prompt');
    const result = exportAiPrompt(db, runId, {
      outDir,
      maxTokensPerChunk: 300, // force small budget to test chunking
    });

    expect(result.chunkCount).toBeGreaterThanOrEqual(1);
    expect(result.totalTokens).toBeGreaterThan(0);
    expect(existsSync(result.manifestPath)).toBe(true);

    // Verify manifest contents against schema
    const manifestJson = JSON.parse(readFileSync(result.manifestPath, 'utf-8'));
    const manifestParsed = AiPromptManifestSchema.safeParse(manifestJson);
    expect(manifestParsed.success).toBe(true);

    // Verify chunk files exist
    for (const chunkPath of result.chunkPaths) {
      expect(existsSync(chunkPath)).toBe(true);
      const content = readFileSync(chunkPath, 'utf-8');
      expect(content).toContain('Grounding & Strict Anti-Hallucination Directives');
      expect(content).toContain('JSON Output Contract');
    }
  });
});
