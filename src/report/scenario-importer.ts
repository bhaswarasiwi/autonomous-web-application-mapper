import { createHash } from 'node:crypto';
import type { Db } from '../store/db.js';
import type { SyntheticScenario } from './aiPromptSchema.js';

export interface ImportResult {
  runId: number;
  importedCount: number;
  updatedCount: number;
  scenarioKeys: string[];
}

export function hashSyntheticScenario(scenario: SyntheticScenario): string {
  const payload = JSON.stringify({
    name: scenario.name,
    steps: scenario.steps,
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export function importSyntheticScenarios(
  db: Db,
  runId: number,
  scenarios: SyntheticScenario[],
): ImportResult {
  const run = db.prepare('SELECT id, base_url FROM runs WHERE id = ?').get(runId) as
    | { id: number; base_url: string }
    | undefined;

  if (!run) {
    throw new Error(`Run #${runId} not found in database.`);
  }

  // Get default role
  const roleRow = db.prepare('SELECT id FROM roles ORDER BY id ASC LIMIT 1').get() as
    | { id: number }
    | undefined;
  const roleId = roleRow ? roleRow.id : 1;

  let importedCount = 0;
  let updatedCount = 0;
  const scenarioKeys: string[] = [];

  const checkExistingStmt = db.prepare(
    'SELECT id, review_status FROM transitions WHERE run_id = ? AND scenario_key = ?',
  );

  const insertStmt = db.prepare(`
    INSERT INTO transitions (
      run_id, role_id, from_state_id, to_state_id, element_id,
      action, outcome, outcome_detail, opened_new_tab,
      replay_json, url_before, url_after, http_status, duration_ms,
      scenario_key, review_status, content_hash, observed_at
    ) VALUES (
      @run_id, @role_id, @from_state_id, @to_state_id, @element_id,
      @action, @outcome, @outcome_detail, 0,
      @replay_json, @url_before, @url_after, 200, 0,
      @scenario_key, 'draft', @content_hash, @observed_at
    )
  `);

  const updateStmt = db.prepare(`
    UPDATE transitions
    SET from_state_id = @from_state_id,
        to_state_id = @to_state_id,
        element_id = @element_id,
        action = @action,
        outcome = @outcome,
        outcome_detail = @outcome_detail,
        replay_json = @replay_json,
        content_hash = @content_hash,
        observed_at = @observed_at
    WHERE id = @id
  `);

  for (const scenario of scenarios) {
    // 1. Resolve from_state_id
    let fromStateId: number | null = null;

    if (scenario.start_state_id) {
      const match = db
        .prepare('SELECT id FROM states WHERE run_id = ? AND id = ?')
        .get(runId, scenario.start_state_id) as { id: number } | undefined;
      if (match) fromStateId = match.id;
    }

    if (!fromStateId && scenario.start_route) {
      const match = db
        .prepare(
          `SELECT s.id FROM states s
           JOIN pages p ON s.page_id = p.id
           WHERE s.run_id = ? AND (p.route_template = ? OR s.url_raw = ? OR s.url_raw LIKE ?)
           ORDER BY s.id ASC LIMIT 1`,
        )
        .get(runId, scenario.start_route, scenario.start_route, `%${scenario.start_route}%`) as
        | { id: number }
        | undefined;
      if (match) fromStateId = match.id;
    }

    if (!fromStateId) {
      // Check first navigate step if present
      const navStep = scenario.steps.find((s) => s.action === 'navigate');
      if (navStep) {
        const match = db
          .prepare(
            `SELECT s.id FROM states s
             JOIN pages p ON s.page_id = p.id
             WHERE s.run_id = ? AND (p.route_template = ? OR s.url_raw = ? OR s.url_raw LIKE ?)
             ORDER BY s.id ASC LIMIT 1`,
          )
          .get(runId, navStep.target, navStep.target, `%${navStep.target}%`) as
          | { id: number }
          | undefined;
        if (match) fromStateId = match.id;
      }
    }

    if (!fromStateId) {
      // Fallback: initial state for this run
      const initial = db
        .prepare('SELECT id FROM states WHERE run_id = ? ORDER BY id ASC LIMIT 1')
        .get(runId) as { id: number } | undefined;
      if (!initial) {
        throw new Error(`Run #${runId} contains no states in database.`);
      }
      fromStateId = initial.id;
    }

    // 2. Resolve to_state_id
    let toStateId: number = fromStateId;
    const destNavStep = scenario.steps.slice(1).find((s) => s.action === 'navigate');
    if (destNavStep) {
      const match = db
        .prepare(
          `SELECT s.id FROM states s
           JOIN pages p ON s.page_id = p.id
           WHERE s.run_id = ? AND (p.route_template = ? OR s.url_raw = ? OR s.url_raw LIKE ?)
           ORDER BY s.id ASC LIMIT 1`,
        )
        .get(runId, destNavStep.target, destNavStep.target, `%${destNavStep.target}%`) as
        | { id: number }
        | undefined;
      if (match) toStateId = match.id;
    }

    // 3. Resolve primary interactive action & element
    const primaryStep =
      scenario.steps.find((s) => s.action === 'click' || s.action === 'fill' || s.action === 'hover') ||
      scenario.steps[0]!;

    let dbAction: 'click' | 'goto' | 'hover' | 'none' | 'fill' = 'click';
    if (primaryStep.action === 'click') dbAction = 'click';
    else if (primaryStep.action === 'fill') dbAction = 'fill';
    else if (primaryStep.action === 'hover') dbAction = 'hover';
    else if (primaryStep.action === 'navigate') dbAction = 'goto';
    else dbAction = 'none';

    let dbOutcome: 'navigated' | 'overlay_opened' | 'inline_change' | 'toast_shown' | 'noop' | 'external' | 'blocked' | 'error' =
      toStateId !== fromStateId ? 'navigated' : 'inline_change';

    if (primaryStep.expected_outcome) {
      const exp = primaryStep.expected_outcome.toLowerCase();
      if (exp.includes('overlay') || exp.includes('modal') || exp.includes('dialog')) {
        dbOutcome = 'overlay_opened';
      } else if (exp.includes('toast') || exp.includes('alert') || exp.includes('notification')) {
        dbOutcome = 'toast_shown';
      } else if (exp.includes('navigat')) {
        dbOutcome = 'navigated';
      }
    }

    // Try finding matching element in fromStateId
    let elementId: number | null = null;
    if (primaryStep.target) {
      const targetQuery = primaryStep.target.toLowerCase().trim();
      const matchedEl = db
        .prepare(
          `SELECT id FROM elements
           WHERE state_id = ? AND (
             LOWER(accessible_name) = ? OR
             LOWER(text) = ? OR
             LOWER(logical_name) = ? OR
             LOWER(element_key) = ? OR
             LOWER(accessible_name) LIKE ? OR
             LOWER(text) LIKE ?
           )
           LIMIT 1`,
        )
        .get(
          fromStateId,
          targetQuery,
          targetQuery,
          targetQuery,
          targetQuery,
          `%${targetQuery}%`,
          `%${targetQuery}%`,
        ) as { id: number } | undefined;

      if (matchedEl) {
        elementId = matchedEl.id;
      }
    }

    // 4. Construct scenario key and replay JSON
    const slug = scenario.name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 50);
    const scenarioKey = `synthetic:${slug}`;
    scenarioKeys.push(scenarioKey);

    const replayJson = JSON.stringify({
      synthetic: true,
      scenario_name: scenario.name,
      description: scenario.description,
      priority: scenario.priority,
      tags: scenario.tags,
      steps: scenario.steps,
    });

    const contentHash = hashSyntheticScenario(scenario);
    const now = new Date().toISOString();

    const stateRow = db.prepare('SELECT url_raw FROM states WHERE id = ?').get(fromStateId) as {
      url_raw: string;
    };
    const targetStateRow = db.prepare('SELECT url_raw FROM states WHERE id = ?').get(toStateId) as {
      url_raw: string;
    };

    const existing = checkExistingStmt.get(runId, scenarioKey) as
      | { id: number; review_status: string }
      | undefined;

    if (existing) {
      updateStmt.run({
        id: existing.id,
        from_state_id: fromStateId,
        to_state_id: toStateId,
        element_id: elementId,
        action: dbAction,
        outcome: dbOutcome,
        outcome_detail: scenario.description || `Synthetic journey: ${scenario.name}`,
        replay_json: replayJson,
        content_hash: contentHash,
        observed_at: now,
      });
      updatedCount++;
    } else {
      insertStmt.run({
        run_id: runId,
        role_id: roleId,
        from_state_id: fromStateId,
        to_state_id: toStateId,
        element_id: elementId,
        action: dbAction,
        outcome: dbOutcome,
        outcome_detail: scenario.description || `Synthetic journey: ${scenario.name}`,
        replay_json: replayJson,
        url_before: stateRow?.url_raw || run.base_url,
        url_after: targetStateRow?.url_raw || run.base_url,
        scenario_key: scenarioKey,
        content_hash: contentHash,
        observed_at: now,
      });
      importedCount++;
    }
  }

  return {
    runId,
    importedCount,
    updatedCount,
    scenarioKeys,
  };
}
