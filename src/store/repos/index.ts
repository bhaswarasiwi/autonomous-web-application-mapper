import type { Db } from '../db.js';
import { nowIso } from '../../util/index.js';

// ─── Runs ─────────────────────────────────────────────────────────────────────

export interface RunRow {
  id: number;
  env_name: string;
  base_url: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  app_version: string | null;
  tool_version: string;
  config_json: string;
  stop_reason: string | null;
}

export function createRun(
  db: Db,
  data: Omit<RunRow, 'id' | 'finished_at' | 'app_version' | 'stop_reason'>,
): number {
  const result = db
    .prepare(
      `INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
       VALUES (@env_name, @base_url, @status, @started_at, @tool_version, @config_json)`,
    )
    .run(data);
  return result.lastInsertRowid as number;
}

export function updateRun(
  db: Db,
  id: number,
  data: Partial<Pick<RunRow, 'status' | 'finished_at' | 'stop_reason' | 'app_version'>>,
): void {
  const fields = Object.entries(data)
    .map(([k]) => `${k} = @${k}`)
    .join(', ');
  db.prepare(`UPDATE runs SET ${fields} WHERE id = @id`).run({ ...data, id });
}

export function listRuns(db: Db): RunRow[] {
  return db.prepare('SELECT * FROM runs ORDER BY id DESC').all()  as unknown as any;
}

export function getRun(db: Db, id: number): RunRow | undefined {
  return db.prepare('SELECT * FROM runs WHERE id = ?').get(id)  as any;
}

export function getLatestRun(db: Db): RunRow | undefined {
  return db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').get()  as any;
}

// ─── Roles ────────────────────────────────────────────────────────────────────

export function upsertRole(db: Db, name: string): number {
  db.prepare('INSERT OR IGNORE INTO roles (name) VALUES (?)').run(name);
  const row = db.prepare('SELECT id FROM roles WHERE name = ?').get(name) as { id: number };
  return row.id;
}

export function getRoleByName(db: Db, name: string): { id: number; name: string } | undefined {
  return db.prepare('SELECT * FROM roles WHERE name = ?').get(name) as
    | { id: number; name: string }
    | undefined;
}

// ─── Pages ────────────────────────────────────────────────────────────────────

export interface PageRow {
  id: number;
  run_id: number;
  origin: string;
  route_template: string;
  module: string | null;
  first_seen_url: string;
  title: string | null;
}

export function upsertPage(
  db: Db,
  data: Omit<PageRow, 'id'>,
): { id: number; isNew: boolean } {
  const existing = db
    .prepare('SELECT id FROM pages WHERE run_id = ? AND origin = ? AND route_template = ?')
    .get(data.run_id, data.origin, data.route_template) as { id: number } | undefined;
  if (existing) return { id: existing.id, isNew: false };
  const result = db
    .prepare(
      `INSERT INTO pages (run_id, origin, route_template, module, first_seen_url, title)
       VALUES (@run_id, @origin, @route_template, @module, @first_seen_url, @title)`,
    )
    .run(data);
  return { id: result.lastInsertRowid as number, isNew: true };
}

// ─── States ───────────────────────────────────────────────────────────────────

export interface StateRow {
  id: number;
  run_id: number;
  page_id: number;
  parent_state_id: number | null;
  kind: string;
  fingerprint: string;
  content_hash: string;
  depth: number;
  title: string | null;
  url_raw: string;
  root_locator: string | null;
  url_restorable: number;
  restore_json: string;
  aria_path: string | null;
  html_path: string | null;
  screenshot_path: string | null;
  discovered_via_transition_id: number | null;
  first_role_id: number;
  state_key?: string | null;
  display_title?: string | null;
  identity_weak?: number;
  obs_count?: number;
  mismatch_count?: number;
  created_at: string;
}

export function upsertState(
  db: Db,
  data: Omit<StateRow, 'id'>,
): { id: number; isNew: boolean } {
  const existing = db
    .prepare('SELECT id, content_hash FROM states WHERE run_id = ? AND fingerprint = ?')
    .get(data.run_id, data.fingerprint) as { id: number; content_hash: string } | undefined;
  if (existing) {
    const isMismatch = data.content_hash && data.content_hash !== existing.content_hash ? 1 : 0;
    try {
      db.prepare('UPDATE states SET obs_count = obs_count + 1, mismatch_count = mismatch_count + ? WHERE id = ?')
        .run(isMismatch, existing.id);
    } catch {
      /* ignore if column doesn't exist yet */
    }
    return { id: existing.id, isNew: false };
  }
  const result = db
    .prepare(
      `INSERT INTO states
        (run_id, page_id, parent_state_id, kind, fingerprint, content_hash, depth, title,
         url_raw, root_locator, url_restorable, restore_json, aria_path, html_path,
         screenshot_path, discovered_via_transition_id, first_role_id, state_key,
         display_title, identity_weak, obs_count, mismatch_count, created_at)
       VALUES
        (@run_id, @page_id, @parent_state_id, @kind, @fingerprint, @content_hash, @depth, @title,
         @url_raw, @root_locator, @url_restorable, @restore_json, @aria_path, @html_path,
         @screenshot_path, @discovered_via_transition_id, @first_role_id, @state_key,
         @display_title, @identity_weak, @obs_count, @mismatch_count, @created_at)`,
    )
    .run({
      state_key: null,
      display_title: null,
      identity_weak: 0,
      obs_count: 1,
      mismatch_count: 0,
      ...data,
    });
  return { id: result.lastInsertRowid as number, isNew: true };
}

export function updateState(
  db: Db,
  id: number,
  data: Partial<Pick<StateRow, 'aria_path' | 'html_path' | 'screenshot_path' | 'restore_json' | 'url_restorable'>>,
): void {
  const fields = Object.entries(data)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => `${k} = @${k}`)
    .join(', ');
  if (!fields) return;
  db.prepare(`UPDATE states SET ${fields} WHERE id = @id`).run({ ...data, id });
}

export function getState(db: Db, id: number): StateRow | undefined {
  return db.prepare('SELECT * FROM states WHERE id = ?').get(id)  as any;
}

export function getStateByFingerprint(
  db: Db,
  runId: number,
  fingerprint: string,
): StateRow | undefined {
  return db
    .prepare('SELECT * FROM states WHERE run_id = ? AND fingerprint = ?')
    .get(runId, fingerprint) as unknown as any | undefined;
}

export function addStateAccess(db: Db, stateId: number, roleId: number): void {
  db
    .prepare(
      'INSERT OR IGNORE INTO state_access (state_id, role_id, first_seen_at) VALUES (?, ?, ?)',
    )
    .run(stateId, roleId, nowIso());
}

// ─── Elements ─────────────────────────────────────────────────────────────────

export interface ElementRow {
  id: number;
  state_id: number;
  element_key: string;
  tag: string;
  role: string | null;
  accessible_name: string | null;
  text: string | null;
  input_type: string | null;
  href_raw: string | null;
  href_normalized: string | null;
  hint_text: string | null;
  hint_source: string | null;
  is_destructive: number;
  destructive_reason: string | null;
  is_mutating_submit: number;
  group_key: string | null;
  group_size: number | null;
  attributes_json: string | null;
  logical_name?: string | null;
}

export function upsertElement(db: Db, data: Omit<ElementRow, 'id'>): { id: number; isNew: boolean } {
  const existing = db
    .prepare('SELECT id FROM elements WHERE state_id = ? AND element_key = ?')
    .get(data.state_id, data.element_key) as { id: number } | undefined;
  if (existing) return { id: existing.id, isNew: false };
  const result = db
    .prepare(
      `INSERT INTO elements
        (state_id, element_key, tag, role, accessible_name, text, input_type,
         href_raw, href_normalized, hint_text, hint_source, is_destructive,
         destructive_reason, is_mutating_submit, group_key, group_size, attributes_json, logical_name)
       VALUES
        (@state_id, @element_key, @tag, @role, @accessible_name, @text, @input_type,
         @href_raw, @href_normalized, @hint_text, @hint_source, @is_destructive,
         @destructive_reason, @is_mutating_submit, @group_key, @group_size, @attributes_json, @logical_name)`,
    )
    .run({ logical_name: null, ...data });
  return { id: result.lastInsertRowid as number, isNew: true };
}

export function updateElementHint(
  db: Db,
  id: number,
  hintText: string,
  hintSource: string,
): void {
  db
    .prepare('UPDATE elements SET hint_text = ?, hint_source = ? WHERE id = ?')
    .run(hintText, hintSource, id);
}

export function upsertElementAccess(
  db: Db,
  elementId: number,
  roleId: number,
  visible: number,
  enabled: number,
): void {
  db
    .prepare(
      `INSERT INTO element_access (element_id, role_id, visible, enabled) VALUES (?, ?, ?, ?)
       ON CONFLICT (element_id, role_id) DO UPDATE SET visible = excluded.visible, enabled = excluded.enabled`,
    )
    .run(elementId, roleId, visible, enabled);
}

// ─── Locators ─────────────────────────────────────────────────────────────────

export interface LocatorRow {
  id: number;
  element_id: number;
  strategy: string;
  expression: string;
  rank: number;
  unique_in_state: number;
  stability_score: number;
}

export function upsertLocator(db: Db, data: Omit<LocatorRow, 'id'>): number {
  const result = db
    .prepare(
      `INSERT INTO locators (element_id, strategy, expression, rank, unique_in_state, stability_score)
       VALUES (@element_id, @strategy, @expression, @rank, @unique_in_state, @stability_score)
       ON CONFLICT (element_id, strategy, expression) DO UPDATE
         SET rank = excluded.rank,
             unique_in_state = excluded.unique_in_state,
             stability_score = excluded.stability_score`,
    )
    .run(data);
  return result.lastInsertRowid as number;
}

export function getLocatorsForElement(db: Db, elementId: number): LocatorRow[] {
  return db
    .prepare('SELECT * FROM locators WHERE element_id = ? ORDER BY rank DESC, stability_score DESC')
    .all(elementId) as unknown as any;
}

// ─── Transitions ──────────────────────────────────────────────────────────────

export interface TransitionRow {
  id: number;
  run_id: number;
  role_id: number;
  from_state_id: number;
  to_state_id: number | null;
  element_id: number | null;
  action: string;
  outcome: string;
  outcome_detail: string | null;
  opened_new_tab: number;
  replay_json: string;
  url_before: string | null;
  url_after: string | null;
  http_status: number | null;
  duration_ms: number | null;
  scenario_key?: string | null;
  review_status?: string;
  content_hash?: string | null;
  observed_at: string;
}

export function createTransition(db: Db, data: Omit<TransitionRow, 'id'>): number {
  const result = db
    .prepare(
      `INSERT INTO transitions
        (run_id, role_id, from_state_id, to_state_id, element_id, action, outcome,
         outcome_detail, opened_new_tab, replay_json, url_before, url_after,
         http_status, duration_ms, scenario_key, review_status, content_hash, observed_at)
       VALUES
        (@run_id, @role_id, @from_state_id, @to_state_id, @element_id, @action, @outcome,
         @outcome_detail, @opened_new_tab, @replay_json, @url_before, @url_after,
         @http_status, @duration_ms, @scenario_key, @review_status, @content_hash, @observed_at)`,
    )
    .run({
      scenario_key: null,
      review_status: 'draft',
      content_hash: null,
      ...data,
    });
  return result.lastInsertRowid as number;
}

export function recordStateAlias(
  db: Db,
  runId: number,
  oldStateKey: string,
  newStateKey: string,
): void {
  try {
    db.prepare(
      `INSERT INTO state_aliases (run_id, old_state_key, new_state_key, created_at)
       VALUES (?, ?, ?, ?)`
    ).run(runId, oldStateKey, newStateKey, nowIso());
  } catch {
    /* ignore */
  }
}

export function updateTransition(
  db: Db,
  id: number,
  data: Partial<Pick<TransitionRow, 'outcome' | 'outcome_detail' | 'to_state_id' | 'url_after' | 'http_status' | 'duration_ms' | 'opened_new_tab' | 'scenario_key' | 'review_status' | 'content_hash'>>,
): void {
  const fields = Object.entries(data)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => `${k} = @${k}`)
    .join(', ');
  if (!fields) return;
  db.prepare(`UPDATE transitions SET ${fields} WHERE id = @id`).run({ ...data, id });
}

export function updateTransitionReviewStatus(
  db: Db,
  transitionId: number,
  reviewStatus: 'draft' | 'approved' | 'rejected' | 'has_changed' | 'needs_review',
): void {
  db.prepare('UPDATE transitions SET review_status = ? WHERE id = ?').run(reviewStatus, transitionId);
}

// ─── Frontier ─────────────────────────────────────────────────────────────────

export interface FrontierRow {
  id: number;
  run_id: number;
  role_id: number;
  state_id: number;
  element_id: number;
  depth: number;
  plan: string;
  status: string;
  attempts: number;
  note: string | null;
  updated_at: string;
}

export function enqueueFrontier(
  db: Db,
  data: Omit<FrontierRow, 'id' | 'attempts' | 'updated_at'>,
): void {
  db
    .prepare(
      `INSERT OR IGNORE INTO frontier
        (run_id, role_id, state_id, element_id, depth, plan, status, note, updated_at)
       VALUES (@run_id, @role_id, @state_id, @element_id, @depth, @plan, @status, @note, @updated_at)`,
    )
    .run({ ...data, updated_at: nowIso() });
}

export function nextFrontierItem(
  db: Db,
  runId: number,
  roleId: number,
): FrontierRow | undefined {
  return db
    .prepare(
      `SELECT * FROM frontier
       WHERE run_id = ? AND role_id = ? AND status = 'pending'
       ORDER BY depth ASC, id ASC
       LIMIT 1`,
    )
    .get(runId, roleId) as unknown as any | undefined;
}

export function markFrontierItem(
  db: Db,
  id: number,
  status: 'in_progress' | 'done' | 'skipped' | 'failed',
  note?: string,
): void {
  db
    .prepare(
      `UPDATE frontier SET status = ?, note = ?, updated_at = ?,
       attempts = attempts + CASE WHEN ? = 'in_progress' THEN 1 ELSE 0 END
       WHERE id = ?`,
    )
    .run(status, note ?? null, nowIso(), status, id);
}

export function resetInProgressFrontier(db: Db, runId: number): void {
  db
    .prepare(
      `UPDATE frontier SET status = 'pending', updated_at = ? WHERE run_id = ? AND status = 'in_progress'`,
    )
    .run(nowIso(), runId);
}

export function getFrontierCounts(db: Db, runId: number): Record<string, number> {
  const rows = db
    .prepare(`SELECT status, COUNT(*) as count FROM frontier WHERE run_id = ? GROUP BY status`)
    .all(runId) as Array<{ status: string; count: number }>;
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

// ─── Issues ───────────────────────────────────────────────────────────────────

export interface IssueRow {
  id: number;
  run_id: number;
  role_id: number | null;
  state_id: number | null;
  transition_id: number | null;
  type: string;
  severity: string;
  message: string;
  evidence_json: string | null;
  screenshot_path: string | null;
  needs_manual_recheck: number;
  created_at: string;
}

export function createIssue(db: Db, data: Omit<IssueRow, 'id' | 'created_at'>): number {
  const result = db
    .prepare(
      `INSERT INTO issues
        (run_id, role_id, state_id, transition_id, type, severity, message,
         evidence_json, screenshot_path, needs_manual_recheck, created_at)
       VALUES
        (@run_id, @role_id, @state_id, @transition_id, @type, @severity, @message,
         @evidence_json, @screenshot_path, @needs_manual_recheck, @created_at)`,
    )
    .run({ ...data, created_at: nowIso() });
  return result.lastInsertRowid as number;
}

export function listIssues(
  db: Db,
  runId: number,
  filters: { recheckOnly?: boolean; type?: string } = {},
): IssueRow[] {
  let sql = 'SELECT * FROM issues WHERE run_id = ?';
  const params: (string | number | null)[] = [runId];
  if (filters.recheckOnly) { sql += ' AND needs_manual_recheck = 1'; }
  if (filters.type) { sql += ' AND type = ?'; params.push(filters.type); }
  sql += ' ORDER BY id ASC';
  return db.prepare(sql).all(...params) as unknown as unknown as any;
}

// ─── Requests & Endpoints ─────────────────────────────────────────────────────

export function createRequest(
  db: Db,
  data: {
    run_id: number; role_id: number; transition_id: number | null; state_id: number | null;
    method: string; url_template: string; origin: string; resource_type: string;
    status: number | null; content_type: string | null; has_auth_header: number;
    is_third_party: number; failed: number; failure_text: string | null;
    duration_ms: number | null; observed_at: string;
    url_raw?: string | null;
    request_headers_json?: string | null;
    response_headers_json?: string | null;
    security_audit_json?: string | null;
  },
): number {
  const payload = {
    url_raw: null,
    request_headers_json: null,
    response_headers_json: null,
    security_audit_json: null,
    ...data,
  };
  const result = db
    .prepare(
      `INSERT INTO requests
        (run_id, role_id, transition_id, state_id, method, url_template, origin,
         resource_type, status, content_type, has_auth_header, is_third_party,
         failed, failure_text, duration_ms, observed_at, url_raw, request_headers_json,
         response_headers_json, security_audit_json)
       VALUES
        (@run_id, @role_id, @transition_id, @state_id, @method, @url_template, @origin,
         @resource_type, @status, @content_type, @has_auth_header, @is_third_party,
         @failed, @failure_text, @duration_ms, @observed_at, @url_raw, @request_headers_json,
         @response_headers_json, @security_audit_json)`,
    )
    .run(payload);
  return result.lastInsertRowid as number;
}

export function upsertEndpoint(
  db: Db,
  runId: number,
  method: string,
  origin: string,
  pathTemplate: string,
  status: number | null,
): number {
  // Normalize pathTemplate to relative path (strip origin if absolute)
  let cleanPath = pathTemplate;
  try {
    if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
      const parsed = new URL(cleanPath);
      cleanPath = parsed.pathname + (parsed.search || '');
    }
  } catch {
    /* fallback to raw */
  }

  db
    .prepare(
      `INSERT INTO endpoints (run_id, method, origin, path_template, hit_count, status_codes_json, first_seen_at)
       VALUES (?, ?, ?, ?, 1, '{}', ?)
       ON CONFLICT (run_id, method, origin, path_template) DO UPDATE
         SET hit_count = hit_count + 1`,
    )
    .run(runId, method, origin, cleanPath, nowIso());

  if (status !== null) {
    const row = db
      .prepare('SELECT id, status_codes_json FROM endpoints WHERE run_id = ? AND method = ? AND origin = ? AND path_template = ?')
      .get(runId, method, origin, cleanPath) as { id: number; status_codes_json: string };
    const codes = JSON.parse(row.status_codes_json) as Record<string, number>;
    codes[String(status)] = (codes[String(status)] ?? 0) + 1;
    db.prepare('UPDATE endpoints SET status_codes_json = ? WHERE id = ?').run(JSON.stringify(codes), row.id);
    return row.id;
  }

  const row = db
    .prepare('SELECT id FROM endpoints WHERE run_id = ? AND method = ? AND origin = ? AND path_template = ?')
    .get(runId, method, origin, cleanPath) as { id: number };
  return row.id;
}

// ─── Redirects ────────────────────────────────────────────────────────────────

export function createRedirect(
  db: Db,
  data: {
    run_id: number; transition_id: number | null; state_id: number | null;
    probe_id: number | null; hop_index: number; url_raw: string; url_normalized: string;
    status_code: number | null; kind: 'http' | 'js' | 'meta'; in_scope: number;
  },
): void {
  db
    .prepare(
      `INSERT INTO redirects
        (run_id, transition_id, state_id, probe_id, hop_index, url_raw, url_normalized, status_code, kind, in_scope)
       VALUES
        (@run_id, @transition_id, @state_id, @probe_id, @hop_index, @url_raw, @url_normalized, @status_code, @kind, @in_scope)`,
    )
    .run(data);
}

// ─── UI Observations ──────────────────────────────────────────────────────────

export function createUiObservation(
  db: Db,
  data: {
    run_id: number; transition_id: number | null; state_id: number | null;
    element_id: number | null; kind: string; severity: string | null;
    text_normalized: string; text_raw: string | null; role_attr: string | null;
    visible_ms: number | null; observed_at: string;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO ui_observations
        (run_id, transition_id, state_id, element_id, kind, severity,
         text_normalized, text_raw, role_attr, visible_ms, observed_at)
       VALUES
        (@run_id, @transition_id, @state_id, @element_id, @kind, @severity,
         @text_normalized, @text_raw, @role_attr, @visible_ms, @observed_at)`,
    )
    .run(data);
  return result.lastInsertRowid as number;
}

// ─── External refs ────────────────────────────────────────────────────────────

export function createExternalRef(
  db: Db,
  data: {
    run_id: number; from_state_id: number | null; element_id: number | null;
    transition_id: number | null; url_raw: string; origin: string;
    reason: 'out_of_scope_link' | 'out_of_scope_redirect' | 'other_env_host';
    observed_at: string;
  },
): void {
  db
    .prepare(
      `INSERT INTO external_refs
        (run_id, from_state_id, element_id, transition_id, url_raw, origin, reason, observed_at)
       VALUES
        (@run_id, @from_state_id, @element_id, @transition_id, @url_raw, @origin, @reason, @observed_at)`,
    )
    .run(data);
}

// ─── Access probes ────────────────────────────────────────────────────────────

export function upsertAccessProbe(
  db: Db,
  data: {
    run_id: number; page_id: number; role_id: number; url_used: string;
    final_url: string | null; http_status: number | null; outcome: string; observed_at: string;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO access_probes
        (run_id, page_id, role_id, url_used, final_url, http_status, outcome, observed_at)
       VALUES
        (@run_id, @page_id, @role_id, @url_used, @final_url, @http_status, @outcome, @observed_at)
       ON CONFLICT (run_id, page_id, role_id) DO UPDATE
         SET final_url = excluded.final_url,
             http_status = excluded.http_status,
             outcome = excluded.outcome,
             observed_at = excluded.observed_at`,
    )
    .run(data);
  return result.lastInsertRowid as number;
}
