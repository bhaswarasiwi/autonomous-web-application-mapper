import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import type { Db } from '../store/db.js';
import { extractNodePacks, clusterNodePacks } from './noding.js';
import { tokenCount, MAX_TOKENS_PER_CHUNK } from '../util/token.js';
import type { AiPromptManifest, AiPromptChunkMeta } from './aiPromptSchema.js';
import { createZipBuffer } from './zip-builder.js';
import type { GeneratedFile } from './pom-generator.js';

export function exportJson(db: Db, runId: number): string {
  const states = db.prepare('SELECT * FROM states WHERE run_id = ?').all(runId);
  const transitions = db.prepare('SELECT * FROM transitions WHERE run_id = ?').all(runId);
  const issues = db.prepare('SELECT * FROM issues WHERE run_id = ?').all(runId);
  return JSON.stringify({ states, transitions, issues }, null, 2);
}

export function exportMermaid(db: Db, runId: number): string {
  const transitions = db.prepare(`
    SELECT t.from_state_id, t.to_state_id, t.action, e.tag, e.text
    FROM transitions t
    LEFT JOIN elements e ON t.element_id = e.id
    WHERE t.run_id = ? AND t.to_state_id IS NOT NULL
  `).all(runId) as { from_state_id: number; to_state_id: number; action: string; tag: string | null; text: string | null }[];

  let out = 'stateDiagram-v2\n';
  const seen = new Set<string>();
  for (const t of transitions) {
    const from = `S${t.from_state_id}`;
    const to = `S${t.to_state_id}`;
    const actionLabel = t.action;
    const elLabel = t.text ? t.text.replace(/[^a-zA-Z0-9 ]/g, '').slice(0, 15) : (t.tag || 'el');
    const label = `${actionLabel} ${elLabel}`.trim();
    
    const edge = `  ${from} --> ${to} : ${label}`;
    if (!seen.has(edge)) {
      out += edge + '\n';
      seen.add(edge);
    }
  }
  return out;
}

export function exportTree(db: Db, runId: number): string {
  const pages = db.prepare(`
    SELECT p.route_template, s.id, s.title, s.url_raw 
    FROM states s
    JOIN pages p ON s.page_id = p.id
    WHERE s.run_id = ?
    ORDER BY p.route_template ASC
  `).all(runId) as { route_template: string; id: number; title: string | null; url_raw: string }[];

  const tree: Record<string, typeof pages> = {};
  for (const p of pages) {
    if (!tree[p.route_template]) tree[p.route_template] = [];
    tree[p.route_template]!.push(p);
  }

  let out = 'AppMap Route Tree\n=================\n\n';
  for (const [route, st] of Object.entries(tree)) {
    out += `├─ ${route}\n`;
    for (const s of st) {
      const title = s.title ? s.title.slice(0, 30) : 'Untitled';
      out += `│  └─ State ${s.id} (${title}) - ${s.url_raw}\n`;
    }
  }
  return out;
}

export function exportMatrix(db: Db, runId: number): string {
  const roles = db.prepare('SELECT id, name FROM roles').all() as { id: number; name: string }[];
  const states = db.prepare('SELECT id, url_raw FROM states WHERE run_id = ?').all(runId) as { id: number; url_raw: string }[];
  const access = db.prepare('SELECT state_id, role_id FROM state_access').all() as { state_id: number; role_id: number }[];

  let out = '| State ID | URL | ' + roles.map((r) => r.name).join(' | ') + ' |\n';
  out += '| --- | --- | ' + roles.map(() => '---').join(' | ') + ' |\n';

  for (const s of states) {
    const rowAcc = roles.map((r) => {
      const hasAccess = access.some((a) => a.state_id === s.id && a.role_id === r.id);
      return hasAccess ? '✅' : '❌';
    });
    out += `| S${s.id} | ${s.url_raw} | ${rowAcc.join(' | ')} |\n`;
  }
  return out;
}

export function exportContext(db: Db, runId: number): string {
  let out = `# AppMap Context for Run ${runId}\n\n`;
  out += exportTree(db, runId) + '\n';
  out += `\n## Endpoints Discovered\n`;
  
  const endpoints = db.prepare('SELECT method, path_template FROM endpoints WHERE run_id = ?').all(runId) as { method: string; path_template: string }[];
  for (const e of endpoints) {
    out += `- ${e.method} ${e.path_template}\n`;
  }
  
  // Apply token budgeting and redaction
  out = out.replace(/token|secret|password|auth_key|api_key/gi, '[REDACTED]');
  
  // Truncate to approx ~6000 tokens (roughly 24000 characters for safety)
  if (out.length > 24000) {
    out = out.slice(0, 24000) + '\n\n... [TRUNCATED DUE TO TOKEN BUDGET] ...';
  }
  
  return out;
}

// ─── AI Debug export ──────────────────────────────────────────────────────────

/**
 * Export a single Markdown document designed for AI-assisted debugging.
 *
 * Sections:
 *  1. Run summary & stats
 *  2. Graph nodes — one block per state: route, title, identity flags, elements
 *  3. Transitions / edges — compact edge list with review_status
 *  4. BDD scenarios — grouped by cluster, all statuses visible
 *  5. Identity issues — weak-identity and mismatch states flagged prominently
 *  6. API endpoints discovered
 */
export function exportAiDebug(db: Db, runId: number): string {
  // ── 1. Run summary ──────────────────────────────────────────────────────────
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as Record<string, unknown> | undefined;
  if (!run) return `# AI Debug Export\n\nRun ${runId} not found in database.\n`;

  const stateCount = (db.prepare('SELECT count(*) as c FROM states WHERE run_id = ?').get(runId) as { c: number }).c;
  const transCount = (db.prepare('SELECT count(*) as c FROM transitions WHERE run_id = ?').get(runId) as { c: number }).c;
  const endpointCount = (db.prepare('SELECT count(*) as c FROM endpoints WHERE run_id = ?').get(runId) as { c: number }).c;
  const issueCount = (db.prepare('SELECT count(*) as c FROM issues WHERE run_id = ?').get(runId) as { c: number }).c;

  const lines: string[] = [];

  lines.push(`# AppMap AI Debug Report — Run #${runId}`);
  lines.push('');
  lines.push(`> Generated: ${new Date().toISOString()}`);
  lines.push(`> Use this document to review the crawl graph, BDD scenarios, and identity issues.`);
  if (run['stop_reason'] === 'max_states_reached' || run['stop_reason'] === 'time_limit_reached') {
    lines.push(`> ⚠️ **TRUNCATED RUN WARNING**: Exploration stopped early due to \`${run['stop_reason']}\`. Not all reachable states or transitions were explored. Coverage metrics reflect a partial graph.`);
  }
  lines.push('');
  lines.push('## Run Summary');
  lines.push('');
  lines.push(`| Field | Value |`);
  lines.push(`| --- | --- |`);
  lines.push(`| Run ID | ${runId} |`);
  lines.push(`| Status | ${String(run['status'])} |`);
  lines.push(`| Base URL | ${String(run['base_url'])} |`);
  lines.push(`| Environment | ${String(run['env_name'])} |`);
  lines.push(`| Started | ${String(run['started_at'])} |`);
  lines.push(`| Finished | ${run['finished_at'] ? String(run['finished_at']) : 'N/A'} |`);
  lines.push(`| Stop Reason | ${run['stop_reason'] ? String(run['stop_reason']) : 'completed'} |`);
  lines.push(`| Truncated | ${run['stop_reason'] === 'max_states_reached' || run['stop_reason'] === 'time_limit_reached' ? `**YES** (${run['stop_reason']})` : 'No'} |`);
  lines.push(`| States | ${stateCount} |`);
  lines.push(`| Transitions | ${transCount} |`);
  lines.push(`| API Endpoints | ${endpointCount} |`);
  lines.push(`| Issues | ${issueCount} |`);
  lines.push('');

  // ── 2. Graph nodes ──────────────────────────────────────────────────────────
  const nodePacks = extractNodePacks(db, runId);
  const clusters = clusterNodePacks(nodePacks);

  lines.push('---');
  lines.push('');
  lines.push('## Graph Nodes');
  lines.push('');
  lines.push('Each node represents a unique UI state discovered during crawl.');
  lines.push('`⚠ WEAK` = no stable landmark for this state. `⚠ MISMATCH` = fingerprint drift detected.');
  lines.push('');

  // Fetch identity fields from DB (not in NodePack)
  const stateIdentityRows = db.prepare(`
    SELECT id, state_key, display_title, identity_weak, obs_count, mismatch_count
    FROM states WHERE run_id = ?
    ORDER BY id ASC
  `).all(runId) as Array<{ id: number; state_key: string | null; display_title: string | null; identity_weak: number; obs_count: number; mismatch_count: number }>;

  const identityById = new Map(stateIdentityRows.map((r) => [r.id, r]));

  for (const node of nodePacks) {
    const identity = identityById.get(node.stateId);
    const flags: string[] = [];
    if (identity?.identity_weak) flags.push('⚠ WEAK IDENTITY');
    if ((identity?.mismatch_count ?? 0) > 0) flags.push(`⚠ MISMATCH ×${identity?.mismatch_count}`);
    const flagStr = flags.length > 0 ? `  **${flags.join('  ')}**` : '';

    const stableLocator = node.anchorLocator
      ? `${node.anchorLocator.strategy}("${node.anchorLocator.expression}")${node.anchorLocator.fragile ? ' *(fragile)*' : ''}`
      : '*(none)*';

    const fragileCount = node.elements.filter((e) => e.bestLocator?.fragile).length;
    const testidCount = node.elements.filter((e) => e.bestLocatorRank === 1).length;
    const testability = node.elements.length > 0
      ? Math.round((testidCount / node.elements.length) * 100)
      : 0;

    lines.push(`### S${node.stateId}: ${node.title}${flagStr}`);
    lines.push('');
    lines.push(`- **Route:** \`${node.routeTemplate}\``);
    lines.push(`- **Kind:** ${node.kind}  |  **Depth:** ${node.depth}`);
    lines.push(`- **State Key:** \`${identity?.state_key ?? 'n/a'}\``);
    lines.push(`- **Anchor:** ${stableLocator}`);
    lines.push(`- **Testability:** ${testability}% testid coverage  (${fragileCount} fragile element${fragileCount !== 1 ? 's' : ''})`);
    lines.push(`- **Observed:** ${identity?.obs_count ?? 0} time${(identity?.obs_count ?? 0) !== 1 ? 's' : ''}`);

    if (node.elements.length > 0) {
      lines.push('');
      lines.push(`**Interactive Elements (${node.elements.length}):**`);
      lines.push('');
      lines.push('| # | Tag | Name | Best Locator | Fragile |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const el of node.elements) {
        const locStr = el.bestLocator
          ? `\`${el.bestLocator.strategy}("${el.bestLocator.expression.replace(/"/g, '\\"').slice(0, 60)}")\``
          : '*(none)*';
        const fragile = el.bestLocator?.fragile ? '⚠ yes' : 'no';
        lines.push(`| ${el.id} | \`${el.tag}\` | ${el.name} | ${locStr} | ${fragile} |`);
      }
    }

    if (node.outgoingTransitions.length > 0) {
      lines.push('');
      lines.push(`**Outgoing Transitions (${node.outgoingTransitions.length}):**`);
      for (const tr of node.outgoingTransitions) {
        const badge = tr.reviewStatus === 'approved' ? '✅'
          : tr.reviewStatus === 'has_changed' ? '🔄'
          : tr.reviewStatus === 'rejected' ? '❌'
          : '⬜'; // draft
        lines.push(`- ${badge} \`T${tr.transitionId}\` ${tr.action} **"${tr.triggerElementText}"** → S${tr.targetStateId} \`${tr.targetRoute}\` [${tr.reviewStatus}]`);
      }
    }

    lines.push('');
  }

  // ── 3. Transitions edge list ────────────────────────────────────────────────
  lines.push('---');
  lines.push('');
  lines.push('## Transitions (Edge List)');
  lines.push('');
  lines.push('Compact reference list of all edges. Legend: ✅ approved · ⬜ draft · 🔄 has_changed · ❌ rejected');
  lines.push('');
  lines.push('| T# | From | Action | Element | To | Outcome | Status |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');

  const allTransitions = db.prepare(`
    SELECT t.id, t.from_state_id, t.to_state_id, t.action, t.outcome,
           t.review_status, t.scenario_key,
           e.logical_name, e.accessible_name, e.text, e.tag
    FROM transitions t
    LEFT JOIN elements e ON t.element_id = e.id
    WHERE t.run_id = ? AND t.to_state_id IS NOT NULL
    ORDER BY t.id ASC
  `).all(runId) as Array<Record<string, unknown>>;

  for (const t of allTransitions) {
    const status = String(t['review_status'] || 'draft');
    const badge = status === 'approved' ? '✅'
      : status === 'has_changed' ? '🔄'
      : status === 'rejected' ? '❌'
      : '⬜';
    const elName = String(t['logical_name'] || t['accessible_name'] || t['text'] || t['tag'] || '-');
    lines.push(`| T${t['id']} | S${t['from_state_id']} | ${t['action']} | ${elName.slice(0, 40)} | S${t['to_state_id']} | ${t['outcome']} | ${badge} ${status} |`);
  }
  lines.push('');

  // ── 4. BDD Scenarios ────────────────────────────────────────────────────────
  lines.push('---');
  lines.push('');
  lines.push('## BDD Scenarios');
  lines.push('');
  lines.push('All scenarios from all clusters, regardless of review status.');
  lines.push('Use `--include-draft` in `export --format playwright` to include draft/changed scenarios.');
  lines.push('');

  for (const cluster of clusters) {
    lines.push(`### Cluster: ${cluster.clusterName}`);
    lines.push('');

    let scenarioIdx = 0;
    for (const node of cluster.nodes) {
      for (const tr of node.outgoingTransitions) {
        scenarioIdx++;
        const badge = tr.reviewStatus === 'approved' ? '✅ Approved'
          : tr.reviewStatus === 'has_changed' ? '🔄 Has Changed'
          : tr.reviewStatus === 'rejected' ? '❌ Rejected'
          : '⬜ Draft';

        lines.push(`#### Scenario ${scenarioIdx}: ${node.title} → T${tr.transitionId}`);
        lines.push('');
        lines.push(`**Status:** ${badge}`);
        lines.push(`**Scenario Key:** \`${tr.scenarioKey}\``);
        lines.push(`**Content Hash:** \`${tr.contentHash ?? 'none'}\``);
        lines.push('');
        lines.push('```gherkin');
        lines.push(`  @scenario_key(${tr.scenarioKey})`);
        const targetLabel = tr.triggerElementText ? `${tr.triggerElementText} → ` : '';
        lines.push(`  Scenario: ${node.title} → ${targetLabel}S${tr.targetStateId}`);
        lines.push(`    Given the user is on the "${node.title}" page`);
        if (!tr.triggerElementText || tr.triggerElementText === 'navigation_flow' || tr.action === 'goto') {
          lines.push(`    When the user navigates to "${tr.targetRoute}"`);
        } else {
          const actionVerb = tr.action === 'click' ? 'clicks' : tr.action === 'hover' ? 'hovers over' : tr.action === 'fill' ? 'fills' : 'interacts with';
          lines.push(`    When the user ${actionVerb} "${tr.triggerElementText}"`);
        }

        if (tr.outcome === 'inline_change') {
          lines.push(`    Then the page content should update without navigating away`);
        } else if (tr.outcome === 'overlay_opened') {
          lines.push(`    Then the overlay or modal should be visible`);
        } else if (tr.outcome === 'toast_shown') {
          lines.push(`    Then a confirmation notification should appear`);
        } else {
          lines.push(`    Then the user should reach a page at "${tr.targetRoute}"`);
        }
        lines.push('```');
        lines.push('');
      }
    }

    if (scenarioIdx === 0) {
      lines.push('*(No transitions in this cluster.)*');
      lines.push('');
    }
  }

  // ── 5. Identity issues ──────────────────────────────────────────────────────
  lines.push('---');
  lines.push('');
  lines.push('## Identity Issues');
  lines.push('');

  const weakStates = stateIdentityRows.filter((r) => r.identity_weak || r.mismatch_count > 0);
  if (weakStates.length === 0) {
    lines.push('✅ No identity issues found — all states have stable landmarks.');
  } else {
    lines.push(`Found **${weakStates.length}** state(s) with identity issues:`);
    lines.push('');
    lines.push('| State | State Key | Weak | Mismatches | Display Title |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const s of weakStates) {
      const node = nodePacks.find((n) => n.stateId === s.id);
      const title = node?.title ?? s.display_title ?? `S${s.id}`;
      lines.push(`| S${s.id} | \`${s.state_key ?? 'n/a'}\` | ${s.identity_weak ? '⚠ yes' : 'no'} | ${s.mismatch_count} | ${title} |`);
    }
  }
  lines.push('');

  // Aliases (renamed landmarks)
  let aliases: Array<Record<string, unknown>> = [];
  try {
    aliases = db.prepare('SELECT * FROM state_aliases WHERE run_id = ? ORDER BY id ASC').all(runId) as Array<Record<string, unknown>>;
  } catch {
    aliases = [];
  }

  if (aliases.length > 0) {
    lines.push('');
    lines.push('### State Aliases (Renamed Landmarks)');
    lines.push('');
    lines.push('| State | Old Key | New Key | Reason |');
    lines.push('| --- | --- | --- | --- |');
    for (const a of aliases) {
      lines.push(`| S${a['state_id']} | \`${a['old_key']}\` | \`${a['new_key']}\` | ${a['reason'] ?? '-'} |`);
    }
    lines.push('');
  }

  // ── 6. API Endpoints ────────────────────────────────────────────────────────
  lines.push('---');
  lines.push('');
  lines.push('## API Endpoints Discovered');
  lines.push('');

  const endpoints = db.prepare(`
    SELECT method, path_template, hit_count, status_codes_json
    FROM endpoints WHERE run_id = ?
      AND method IN ('GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS')
      AND path_template NOT LIKE '%.css%'
      AND path_template NOT LIKE '%.js%'
      AND path_template NOT LIKE '%.woff%'
      AND path_template NOT LIKE '%.png%'
      AND path_template NOT LIKE '%.jpg%'
      AND path_template NOT LIKE '%.svg%'
      AND path_template NOT LIKE '%.ico%'
      AND path_template NOT LIKE '%/static/%'
    ORDER BY hit_count DESC, path_template ASC
  `).all(runId) as Array<{ method: string; path_template: string; hit_count: number; status_codes_json: string }>;

  if (endpoints.length === 0) {
    lines.push('*(No API endpoints recorded.)*');
  } else {
    lines.push('| Method | Path Template | Hits | Status Codes |');
    lines.push('| --- | --- | --- | --- |');
    for (const ep of endpoints) {
      const codes = Object.keys(JSON.parse(ep.status_codes_json) as Record<string, number>).join(', ') || '-';
      lines.push(`| \`${ep.method}\` | \`${ep.path_template}\` | ${ep.hit_count} | ${codes} |`);
    }
  }
  lines.push('');

  // ── Footer ──────────────────────────────────────────────────────────────────
  lines.push('---');
  lines.push('');
  lines.push('*End of AI Debug Report. Paste this document into your AI assistant for review.*');
  lines.push('');

  return lines.join('\n');
}

export function exportHtml(db: Db, runId: number): string {
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as Record<string, unknown> | undefined;
  const states = db.prepare(`
    SELECT s.*, p.route_template, p.first_seen_url
    FROM states s
    JOIN pages p ON s.page_id = p.id
    WHERE s.run_id = ?
    ORDER BY s.id ASC
  `).all(runId) as Array<Record<string, unknown>>;

  const transitions = db.prepare(`
    SELECT t.*, e.tag, e.text, e.accessible_name, e.logical_name, e.element_key, e.href_raw
    FROM transitions t
    LEFT JOIN elements e ON t.element_id = e.id
    WHERE t.run_id = ?
    ORDER BY t.id ASC
  `).all(runId) as Array<Record<string, unknown>>;

  // ── Auto-backfill scenario_key for untagged transitions (e.g. seed/entry) ───
  for (const t of transitions) {
    if (!t['scenario_key']) {
      const fromId = Number(t['from_state_id']);
      const isEntry = fromId === 1 && !t['element_id'];
      const defaultKey = isEntry ? 'entry:root:navigate' : `state_${fromId}:${t['action'] || 'goto'}_step_t${t['id']}`;
      t['scenario_key'] = defaultKey;
      try {
        db.prepare('UPDATE transitions SET scenario_key = ? WHERE id = ?').run(defaultKey, Number(t['id']));
      } catch {
        /* ignore write errors on read-only DBs */
      }
    }
  }

  let allAliases: Array<Record<string, unknown>> = [];
  try {
    allAliases = db.prepare(`SELECT * FROM state_aliases WHERE run_id = ? ORDER BY id ASC`).all(runId) as Array<Record<string, unknown>>;
  } catch {
    allAliases = [];
  }

  const allElements = db.prepare(`
    SELECT e.*
    FROM elements e
    JOIN states s ON e.state_id = s.id
    WHERE s.run_id = ?
    ORDER BY e.state_id ASC, e.id ASC
  `).all(runId) as Array<Record<string, unknown>>;

  const allLocators = db.prepare(`
    SELECT l.*
    FROM locators l
    JOIN elements e ON l.element_id = e.id
    JOIN states s ON e.state_id = s.id
    WHERE s.run_id = ?
    ORDER BY l.element_id ASC, l.rank DESC, l.stability_score DESC
  `).all(runId) as Array<Record<string, unknown>>;

  const allIssues = db.prepare(`
    SELECT * FROM issues WHERE run_id = ? ORDER BY id ASC
  `).all(runId) as Array<Record<string, unknown>>;

  // P2: Only load API-relevant requests (XHR/Fetch/Document) for the HTML report.
  // Cap at 1000 most recent to prevent RangeError: Invalid string length in V8.
  const totalRequestsInDb = (db.prepare('SELECT count(*) as c FROM requests WHERE run_id = ?').get(runId) as { c: number }).c;
  const allRequests = db.prepare(`
    SELECT * FROM requests
    WHERE run_id = ?
      AND (resource_type IN ('xhr','fetch','document','other') OR method IN ('POST','PUT','PATCH','DELETE'))
    ORDER BY id DESC
    LIMIT 1000
  `).all(runId) as Array<Record<string, unknown>>;

  // P2: Only load endpoints that are NOT static assets
  const allEndpoints = db.prepare(`
    SELECT * FROM endpoints WHERE run_id = ?
      AND method IN ('GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS')
      AND path_template NOT LIKE '%.css%'
      AND path_template NOT LIKE '%.js%'
      AND path_template NOT LIKE '%.woff%'
      AND path_template NOT LIKE '%.png%'
      AND path_template NOT LIKE '%.jpg%'
      AND path_template NOT LIKE '%.svg%'
      AND path_template NOT LIKE '%.ico%'
      AND path_template NOT LIKE '%/static/%'
      AND path_template NOT LIKE '%/cdn-cgi/%'
      AND path_template NOT LIKE '%/challenge-platform/%'
      AND path_template NOT LIKE '%/beacon%'
      AND path_template NOT LIKE '%/rum%'
    ORDER BY hit_count DESC, id ASC
  `).all(runId) as Array<Record<string, unknown>>;

  // Group locators by element
  const locatorsByElement = new Map<number, Array<Record<string, unknown>>>();
  for (const loc of allLocators) {
    const elId = Number(loc['element_id']);
    if (!locatorsByElement.has(elId)) {
      locatorsByElement.set(elId, []);
    }
    locatorsByElement.get(elId)!.push(loc);
  }

  // Group elements by state
  const elementsByState = new Map<number, Array<Record<string, unknown>>>();
  for (const el of allElements) {
    const stId = Number(el['state_id']);
    if (!elementsByState.has(stId)) {
      elementsByState.set(stId, []);
    }
    elementsByState.get(stId)!.push(el);
  }

  // Group issues by state
  const issuesByState = new Map<number, Array<Record<string, unknown>>>();
  for (const iss of allIssues) {
    const stId = iss['state_id'] ? Number(iss['state_id']) : 0;
    if (!issuesByState.has(stId)) {
      issuesByState.set(stId, []);
    }
    issuesByState.get(stId)!.push(iss);
  }

  // Group requests by state
  const requestsByState = new Map<number, Array<Record<string, unknown>>>();
  for (const req of allRequests) {
    const stId = req['state_id'] ? Number(req['state_id']) : 0;
    if (!requestsByState.has(stId)) {
      requestsByState.set(stId, []);
    }
    requestsByState.get(stId)!.push(req);
  }

  // Find transition targets triggered by elements
  const targetByElement = new Map<number, { toStateId: number; action: string; outcome: string }>();
  for (const t of transitions) {
    const elId = t['element_id'] ? Number(t['element_id']) : null;
    const toId = t['to_state_id'] ? Number(t['to_state_id']) : null;
    const fromId = Number(t['from_state_id']);
    if (elId && toId && toId !== fromId) {
      targetByElement.set(elId, {
        toStateId: toId,
        action: String(t['action'] || 'click'),
        outcome: String(t['outcome'] || 'navigated'),
      });
    }
  }

  const formatRequestItem = (r: Record<string, unknown>, idx: number) => {
    let reqHeaders: Record<string, string> = {};
    let resHeaders: Record<string, string> = {};
    let securityAudit: Array<{ header: string; status: 'pass' | 'warn' | 'fail'; message: string; recommendation?: string }> = [];
    try { reqHeaders = JSON.parse(String(r['request_headers_json'] || '{}')); } catch { /* ignore */ }
    try { resHeaders = JSON.parse(String(r['response_headers_json'] || '{}')); } catch { /* ignore */ }
    try { securityAudit = JSON.parse(String(r['security_audit_json'] || '[]')); } catch { /* ignore */ }

    const method = String(r['method'] || 'GET').toUpperCase();
    const url = String(r['url_raw'] || r['url_template'] || '');
    const status = r['status'] !== null && r['status'] !== undefined ? Number(r['status']) : null;
    const durationMs = r['duration_ms'] !== null && r['duration_ms'] !== undefined ? Number(r['duration_ms']) : null;

    // Snippets
    const headerEntries = Object.entries(reqHeaders);
    const headerLines = headerEntries.length > 0
      ? '    headers: {\n' + headerEntries.slice(0, 6).map(([k, v]) => `      '${k}': '${v.replace(/'/g, "\\'")}',`).join('\n') + '\n    },'
      : '';
    const pwApiSnippet = `// Playwright API Test for ${method} ${url}\ntest('${method} ${url}', async ({ request }) => {\n  const res = await request.${method.toLowerCase()}('${url}'${headerLines ? `, {\n${headerLines}\n  }` : ''});\n  expect(res.status()).toBe(${status || 200});\n});`;

    const curlHeaders = headerEntries.slice(0, 6).map(([k, v]) => ` -H "${k}: ${v.replace(/"/g, '\\"')}"`).join('');
    const curlSnippet = `curl -X ${method} "${url}"${curlHeaders}`;

    return {
      id: Number(r['id']),
      index: idx + 1,
      transitionId: r['transition_id'] !== null && r['transition_id'] !== undefined ? Number(r['transition_id']) : null,
      stateId: r['state_id'] !== null && r['state_id'] !== undefined ? Number(r['state_id']) : null,
      method,
      url,
      origin: String(r['origin'] || ''),
      resourceType: String(r['resource_type'] || 'fetch'),
      status,
      contentType: r['content_type'] ? String(r['content_type']) : null,
      durationMs,
      hasAuthHeader: Boolean(r['has_auth_header']),
      isThirdParty: Boolean(r['is_third_party']),
      failed: Boolean(r['failed']),
      failureText: r['failure_text'] ? String(r['failure_text']) : null,
      requestHeaders: reqHeaders,
      responseHeaders: resHeaders,
      securityAudit,
      pwApiSnippet,
      curlSnippet,
    };
  };

  const allRunRequestsFormatted = allRequests.map((r, idx) => formatRequestItem(r, idx));

  const allEndpointsFormatted = allEndpoints.map((ep) => {
    let statusCodes: Record<string, number> = {};
    try {
      statusCodes = JSON.parse(String(ep['status_codes_json'] || '{}'));
    } catch {
      /* ignore */
    }
    return {
      id: Number(ep['id']),
      method: String(ep['method'] || 'GET').toUpperCase(),
      origin: String(ep['origin'] || ''),
      pathTemplate: String(ep['path_template'] || ''),
      hitCount: Number(ep['hit_count'] || 1),
      statusCodes,
      firstSeenAt: String(ep['first_seen_at'] || ''),
    };
  });

  // Pre-process states data for JavaScript
  const statesData = states.map((s) => {
    const sId = Number(s['id']);
    const rawElements = elementsByState.get(sId) || [];
    const stateIssues = issuesByState.get(sId) || [];
    const rawRequests = requestsByState.get(sId) || [];
    const stateRequests = rawRequests.map((r, idx) => formatRequestItem(r, idx));

    const elements = rawElements.map((el, idx) => {
      const elId = Number(el['id']);
      let attrs: Record<string, string> = {};
      try {
        attrs = JSON.parse(String(el['attributes_json'] || '{}'));
      } catch {
        attrs = {};
      }

      const locators = locatorsByElement.get(elId) || [];
      const bestLoc = locators[0] || null;
      const target = targetByElement.get(elId) || null;

      let pwSnippet = '';
      if (bestLoc) {
        const strat = String(bestLoc['strategy']);
        const expr = String(bestLoc['expression']);
        if (strat === 'testid') {
          pwSnippet = `page.locator('${expr}')`;
        } else if (strat === 'text' && el['text']) {
          pwSnippet = `page.getByText(${JSON.stringify(String(el['text']).trim())})`;
        } else if (strat === 'role' && el['role']) {
          const name = el['accessible_name'] ? `, { name: ${JSON.stringify(String(el['accessible_name']))} }` : '';
          pwSnippet = `page.getByRole('${el['role']}'${name})`;
        } else {
          pwSnippet = `page.locator('${expr}')`;
        }

        const tag = String(el['tag']);
        const inputType = String(el['input_type']);
        if (tag === 'input' && (inputType === 'text' || inputType === 'password' || inputType === 'email')) {
          pwSnippet = `await ${pwSnippet}.fill('test_value');`;
        } else {
          pwSnippet = `await ${pwSnippet}.click();`;
        }
      }

      return {
        id: elId,
        index: idx + 1,
        tag: el['tag'],
        role: el['role'],
        text: el['text'],
        accessibleName: el['accessible_name'],
        inputType: el['input_type'],
        logicalName: el['logical_name'] || null,
        className: attrs['class'] || '',
        placeholder: attrs['placeholder'] || '',
        idAttr: attrs['id'] || '',
        nameAttr: attrs['name'] || '',
        isDestructive: Boolean(el['is_destructive']),
        destructiveReason: el['destructive_reason'],
        bestLocator: bestLoc,
        locators,
        pwSnippet,
        target,
      };
    });

    // ── P3.1: Human-readable element label — never fall back to raw tag ────────────
    const resolveElementLabel = (t: Record<string, unknown>): string => {
      const candidates = [
        t['logical_name'],
        t['accessible_name'],
        t['text'],
        t['element_key'],
      ].map((v) => (v ? String(v).trim() : '')).filter((v) => v.length > 0 && v !== 'a' && v !== 'button' && v !== 'input' && v !== 'div' && v !== 'span');

      if (candidates.length > 0) return candidates[0]!;

      // Fall back to href target path
      const href = t['href_raw'] ? String(t['href_raw']) : '';
      if (href) {
        try {
          const path = new URL(href).pathname;
          if (path && path !== '/') return `Link to "${path}"`;
        } catch {
          if (href.startsWith('/')) return `Link to "${href}"`;
        }
      }

      // Check outcome_detail or action
      if (t['outcome_detail']) {
        return String(t['outcome_detail']).slice(0, 40);
      }

      const tag = String(t['tag'] || '').toLowerCase();
      if (tag && tag !== 'element') {
        return `${String(t['action'] || 'Action').toUpperCase()} ${tag}`;
      }
      return `${String(t['action'] || 'Action').toUpperCase()} flow`;
    };

    // ── P3.1: Semantic page name from display_title, state title, or route ─────────────────────────
    const semanticName = (displayTitle: unknown, stateTitle: unknown, routeTemplate: unknown): string => {
      if (displayTitle && String(displayTitle).trim()) {
        const dt = String(displayTitle).trim();
        if (!/^(automation exercise|app|dashboard|my app|react app|unknown)$/i.test(dt)) {
          return dt;
        }
      }
      const raw = stateTitle ? String(stateTitle).trim() : '';
      const route = routeTemplate ? String(routeTemplate) : '/';
      const cleanSeg = route === '/'
        ? 'Home Page'
        : route.replace(/^\//, '').replace(/\/\{[a-zA-Z0-9_]+\}/g, '').replace(/[/_]/g, ' ').replace(/-/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) + ' Page';

      if (!raw || raw === 'Untitled' || /^(automation exercise|app|dashboard|my app|react app|unknown)$/i.test(raw)) {
        return cleanSeg;
      }
      return raw.replace(/\s*[|–—-]\s*[A-Z].*$/, '').trim().replace(/\s+/g, ' ') || cleanSeg;
    };

    const currentPageName = semanticName(s['display_title'], s['title'], s['route_template']);

    // ── Incoming & Outgoing transitions ───────────────────────────────────────────
    const incoming = transitions
      .filter((t) => Number(t['to_state_id']) === sId)
      .map((t) => ({
        fromStateId: Number(t['from_state_id']),
        action: String(t['action']),
        text: resolveElementLabel(t),
      }));

    const outgoing = transitions
      .filter((t) => Number(t['from_state_id']) === sId && t['to_state_id'])
      .map((t) => ({
        transitionId: Number(t['id']),
        toStateId: Number(t['to_state_id']),
        action: String(t['action']),
        text: resolveElementLabel(t),
        scenarioKey: String(t['scenario_key'] || ''),
        reviewStatus: String(t['review_status'] || 'draft'),
        contentHash: t['content_hash'] ? String(t['content_hash']) : null,
        replayJson: t['replay_json'] ? String(t['replay_json']) : null,
      }));

    // ── P3.1: Deduplicate outgoing chips per target state (preserve synthetic journeys) ──
    const outgoingDedupMap = new Map<string, {
      transitionId: number;
      toStateId: number;
      action: string;
      text: string;
      scenarioKey: string;
      reviewStatus: string;
      contentHash: string | null;
      replayJson: string | null;
      count: number;
    }>();
    for (const out of outgoing) {
      const dedupKey = out.scenarioKey?.startsWith('synthetic:')
        ? `synthetic_${out.transitionId}`
        : `state_${out.toStateId}`;
      if (outgoingDedupMap.has(dedupKey)) {
        outgoingDedupMap.get(dedupKey)!.count++;
      } else {
        outgoingDedupMap.set(dedupKey, { ...out, count: 1 });
      }
    }
    const outgoingDedup = Array.from(outgoingDedupMap.values());

    // ── Deduplicate incoming chips per source state ───────────────────────────────
    const incomingDedupMap = new Map<number, { fromStateId: number; action: string; text: string; count: number }>();
    for (const inc of incoming) {
      if (incomingDedupMap.has(inc.fromStateId)) {
        incomingDedupMap.get(inc.fromStateId)!.count++;
      } else {
        incomingDedupMap.set(inc.fromStateId, { ...inc, count: 1 });
      }
    }
    const incomingDedup = Array.from(incomingDedupMap.values());

    // ── P3.1 & P2.6: BDD Metadata with semantic names and JIT-ready properties ──────
    const testScenarios = outgoingDedup.map((out, scIdx) => {
      // Resolve target state name from statesData (built so far) or fallback to route
      const targetState = states.find((ts) => Number(ts['id']) === out.toStateId);
      const targetPageName = targetState
        ? semanticName(targetState['display_title'], targetState['title'], targetState['route_template'])
        : `State ${out.toStateId}`;

      const targetUrl = targetState ? String(targetState['url_raw'] || '') : '';
      const countSuffix = out.count > 1 ? ` (×${out.count} transitions)` : '';
      const isSynthetic = Boolean(out.scenarioKey?.startsWith('synthetic:'));

      let syntheticName = '';
      if (isSynthetic && out.replayJson) {
        try {
          const replay = JSON.parse(out.replayJson) as Record<string, unknown>;
          syntheticName = String(replay['scenario_name'] || '');
        } catch {
          /* ignore */
        }
      }

      const title = isSynthetic
        ? (syntheticName ? `🤖 AI Synthetic: "${syntheticName}"` : `🤖 AI Synthetic Journey to ${targetPageName}`)
        : `Scenario ${scIdx + 1}: From "${currentPageName}" → "${targetPageName}" via ${out.action}${countSuffix}`;

      let gherkin = '';
      if (isSynthetic && out.replayJson) {
        try {
          const replay = JSON.parse(out.replayJson) as Record<string, unknown>;
          const rawSteps = Array.isArray(replay['steps']) ? replay['steps'] : [];
          const stepLines: string[] = [];
          for (let i = 0; i < rawSteps.length; i++) {
            const step = rawSteps[i] as Record<string, unknown>;
            const act = String(step['action'] || 'action');
            const target = String(step['target'] || '');
            const val = step['value'] ? String(step['value']) : '';
            const prefix = i === 0 ? 'When' : 'And';
            if (act === 'navigate' || act === 'goto') {
              stepLines.push(`  ${prefix} the user navigates to "${target}"`);
            } else if (act === 'fill' || act === 'type') {
              stepLines.push(`  ${prefix} the user fills in "${target}" with "${val}"`);
            } else if (act === 'click') {
              stepLines.push(`  ${prefix} the user clicks "${target}"`);
            } else if (act === 'assert') {
              stepLines.push(`  Then the element "${target}" should be visible`);
            } else {
              stepLines.push(`  ${prefix} the user performs ${act} on "${target}"`);
            }
          }
          gherkin = `@synthetic(llm)\nFeature: ${title}\n\nScenario: ${title}\n  Given the user is on the "${currentPageName}" page\n${stepLines.join('\n')}`;
        } catch {
          /* ignore */
        }
      }

      return {
        transitionId: out.transitionId,
        fromStateId: sId,
        fromStateTitle: currentPageName,
        toStateId: out.toStateId,
        targetPageName,
        targetUrl,
        action: out.action,
        triggerText: out.text,
        count: out.count,
        reviewStatus: out.reviewStatus || 'draft',
        scenarioKey: out.scenarioKey,
        contentHash: out.contentHash,
        isSynthetic,
        replayJson: out.replayJson,
        title,
        gherkin,
      };
    });

    return {
      id: sId,
      title: currentPageName,
      rawTitle: String(s['title'] || 'Untitled'),
      displayTitle: s['display_title'] ? String(s['display_title']) : null,
      stateKey: s['state_key'] ? String(s['state_key']) : null,
      urlRaw: String(s['url_raw'] || ''),
      routeTemplate: String(s['route_template'] || '/'),
      depth: Number(s['depth'] || 0),
      kind: String(s['kind'] || 'page'),
      semanticPageName: currentPageName,
      obsCount: Number(s['obs_count'] || 1),
      mismatchCount: Number(s['mismatch_count'] || 0),
      identityWeak: Boolean(s['identity_weak']),
      elements,
      issues: stateIssues,
      incoming: incomingDedup,
      outgoing: outgoingDedup,
      testScenarios,
      requests: stateRequests,
    };
  });

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AppMap Visual Studio & Security Analyzer - Run #${runId}</title>
  <style>
    :root {
      --bg: #090d16;
      --panel-bg: #111827;
      --card-bg: #1f2937;
      --border: #374151;
      --text: #f9fafb;
      --text-muted: #9ca3af;
      --accent: #38bdf8;
      --accent-hover: #0284c7;
      --success: #10b981;
      --warning: #f59e0b;
      --danger: #ef4444;
      --code-bg: #030712;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      overflow-x: hidden;
    }

    /* Modern Floating & Transparent Scrollbars */
    ::-webkit-scrollbar {
      width: 6px;
      height: 6px;
    }
    ::-webkit-scrollbar-track {
      background: transparent;
    }
    ::-webkit-scrollbar-thumb {
      background: rgba(156, 163, 175, 0.25);
      border-radius: 9999px;
      transition: background 0.2s;
    }
    ::-webkit-scrollbar-thumb:hover {
      background: rgba(56, 189, 248, 0.6);
    }
    * {
      scrollbar-width: thin;
      scrollbar-color: rgba(156, 163, 175, 0.25) transparent;
    }

    .app-header {
      background: var(--panel-bg);
      border-bottom: 1px solid var(--border);
      padding: 12px 20px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      position: sticky;
      top: 0;
      z-index: 100;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand h1 { font-size: 1.25rem; font-weight: 700; color: #fff; }
    .badge {
      font-size: 0.72rem;
      padding: 3px 8px;
      border-radius: 9999px;
      background: rgba(56, 189, 248, 0.2);
      color: var(--accent);
      border: 1px solid rgba(56, 189, 248, 0.3);
      font-weight: 600;
    }
    .badge-dest { background: rgba(239, 68, 68, 0.2); color: var(--danger); border-color: rgba(239, 68, 68, 0.3); }
    .badge-flow { background: rgba(16, 185, 129, 0.2); color: var(--success); border-color: rgba(16, 185, 129, 0.3); }
    .badge-warn { background: rgba(245, 158, 11, 0.2); color: var(--warning); border-color: rgba(245, 158, 11, 0.3); }

    .header-actions { display: flex; align-items: center; gap: 8px; }
    .header-stats { display: flex; gap: 10px; flex-wrap: wrap; }
    .stat-pill {
      background: var(--card-bg);
      border: 1px solid var(--border);
      padding: 5px 10px;
      border-radius: 6px;
      font-size: 0.78rem;
    }
    .stat-pill strong { color: var(--accent); }

    /* Studio Layout with Draggable Splitter */
    .studio-container {
      display: flex;
      flex-direction: row;
      height: calc(100vh - 65px);
      width: 100%;
      overflow: hidden;
      position: relative;
    }
    @media (max-width: 900px) {
      .studio-container { flex-direction: column; height: auto; }
      .panel-splitter { display: none; }
    }

    /* Diagram Pane */
    .diagram-pane {
      flex: 0 0 52%;
      min-width: 260px;
      max-width: calc(100% - 320px);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      position: relative;
      background: #040711;
      user-select: none;
    }
    .diagram-toolbar {
      padding: 10px 14px;
      background: rgba(17, 24, 39, 0.85);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      z-index: 10;
    }
    .btn-group { display: flex; gap: 6px; }
    .tool-btn {
      background: var(--card-bg);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 6px 12px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 0.78rem;
      font-weight: 600;
      transition: all 0.2s;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .tool-btn:hover { background: var(--border); color: #fff; }
    .tool-btn.active { background: var(--accent); color: #000; border-color: var(--accent); }

    #canvas-container {
      flex: 1;
      position: relative;
      overflow: hidden;
      cursor: grab;
    }
    #canvas-container.panning { cursor: grabbing; }
    #flow-canvas {
      width: 100%;
      height: 100%;
      display: block;
    }
    .diagram-hint {
      position: absolute;
      bottom: 12px;
      left: 14px;
      font-size: 0.72rem;
      color: var(--text-muted);
      background: rgba(3, 7, 18, 0.8);
      border: 1px solid rgba(55, 65, 81, 0.5);
      padding: 4px 10px;
      border-radius: 6px;
      pointer-events: none;
      z-index: 10;
    }

    /* Draggable Splitter Slider with Translucent Handle */
    .panel-splitter {
      width: 14px;
      margin: 0 -7px;
      background: transparent;
      cursor: col-resize;
      position: relative;
      z-index: 40;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
      transition: background 0.15s ease;
    }
    .panel-splitter:hover,
    .panel-splitter.dragging {
      background: rgba(56, 189, 248, 0.1);
    }
    .splitter-handle {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: rgba(17, 24, 39, 0.9);
      backdrop-filter: blur(8px);
      border: 1.5px solid rgba(56, 189, 248, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #94a3b8;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      opacity: 0.6;
    }
    .panel-splitter:hover .splitter-handle,
    .panel-splitter.dragging .splitter-handle {
      opacity: 1;
      border-color: #38bdf8;
      color: #38bdf8;
      background: #0f172a;
      box-shadow: 0 0 14px rgba(56, 189, 248, 0.6);
      transform: scale(1.15);
    }

    /* Inspector Pane with Non-Scrolling Header */
    .inspector-pane {
      flex: 1 1 0;
      min-width: 320px;
      background: var(--panel-bg);
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
    }
    .scope-banner {
      flex-shrink: 0;
      background: #0b1120;
      border-bottom: 1px solid var(--border);
      padding: 12px 16px;
    }
    .scope-title-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 6px;
    }
    .scope-title { font-size: 1.05rem; font-weight: 700; color: #fff; }
    .scope-meta { font-size: 0.76rem; color: var(--text-muted); }
    .scope-meta a { color: var(--accent); text-decoration: none; }
    
    .scope-breadcrumbs {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      margin-top: 8px;
      font-size: 0.76rem;
      flex-wrap: wrap;
      /* P3.4: Bounded height — never pushes elements table off-screen */
      max-height: 80px;
      overflow-y: auto;
      padding: 4px 6px;
      background: rgba(0, 0, 0, 0.2);
      border-radius: 6px;
      border: 1px solid rgba(255,255,255,0.04);
      scrollbar-width: thin;
      scrollbar-color: #374151 transparent;
    }
    .scope-chip {
      background: var(--card-bg);
      border: 1px solid var(--border);
      padding: 3px 8px;
      border-radius: 5px;
      cursor: pointer;
      font-size: 0.72rem;
    }
    .scope-chip:hover { border-color: var(--accent); color: #fff; }

    /* Sticky Non-Scrolling 5 Mini Tabs Bar (Responsive Pills) */
    .inspector-tabs-bar {
      flex-shrink: 0;
      background: #090d16;
      border-bottom: 1px solid var(--border);
      padding: 8px 12px;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      z-index: 20;
    }
    .it-tab {
      background: rgba(31, 41, 55, 0.65);
      border: 1px solid var(--border);
      color: var(--text-muted);
      padding: 6px 11px;
      border-radius: 6px;
      cursor: pointer;
      font-weight: 600;
      font-size: 0.76rem;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.18s ease;
      white-space: nowrap;
    }
    .it-tab:hover {
      background: rgba(55, 65, 81, 0.85);
      color: #fff;
      border-color: #4b5563;
    }
    .it-tab.active {
      background: rgba(56, 189, 248, 0.18);
      color: #38bdf8;
      border-color: rgba(56, 189, 248, 0.6);
      box-shadow: 0 0 10px rgba(56, 189, 248, 0.2);
    }
    .tab-count {
      font-size: 0.68rem;
      padding: 1px 6px;
      border-radius: 9999px;
      background: rgba(0, 0, 0, 0.5);
      color: #94a3b8;
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-family: monospace;
    }
    .it-tab.active .tab-count {
      background: rgba(56, 189, 248, 0.25);
      color: #e0f2fe;
      border-color: rgba(56, 189, 248, 0.4);
    }

    /* Content Area that Scrolls Independently */
    .tab-content-scroll {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 16px;
    }
    .tab-content { width: 100%; }

    /* Elements Table */
    .table-wrapper { overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; text-align: left; font-size: 0.8rem; }
    th { background: #090d16; color: var(--text-muted); padding: 9px 12px; font-weight: 600; border-bottom: 1px solid var(--border); }
    td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
    tr:hover td { background: rgba(255, 255, 255, 0.02); }

    .btn-seq { font-weight: 700; color: var(--accent); font-family: monospace; }
    .tag-badge { font-size: 0.7rem; font-family: monospace; padding: 1px 5px; border-radius: 4px; background: #374151; color: #e5e7eb; }
    .attr-row { font-size: 0.74rem; color: var(--text-muted); margin-top: 2px; font-family: monospace; }
    .attr-name { color: #9ca3af; }
    .attr-val { color: #d1d5db; }

    .code-box {
      background: var(--code-bg);
      border: 1px solid var(--border);
      padding: 5px 8px;
      border-radius: 5px;
      font-family: monospace;
      font-size: 0.75rem;
      color: #38bdf8;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      margin-top: 3px;
    }
    .copy-btn {
      background: #374151;
      border: none;
      color: #fff;
      font-size: 0.68rem;
      padding: 3px 8px;
      border-radius: 4px;
      cursor: pointer;
      font-weight: 600;
    }
    .copy-btn:hover { background: var(--accent-hover); }

    details { margin-top: 5px; font-size: 0.74rem; }
    summary { cursor: pointer; color: var(--accent); }
    .loc-list { margin-top: 5px; background: #090d16; border-radius: 5px; padding: 6px 8px; border: 1px solid #1f2937; }
    .loc-item { display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px solid #1f2937; font-family: monospace; }
    .loc-item:last-child { border-bottom: none; }
    .loc-strat { color: #f59e0b; font-weight: 600; }
    .loc-expr { color: #9ca3af; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    .sc-card {
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 12px;
    }
    .sc-header { font-weight: 600; color: #fff; font-size: 0.85rem; }
    .sc-code {
      background: #030712;
      border: 1px solid #1f2937;
      padding: 10px;
      border-radius: 5px;
      font-family: monospace;
      font-size: 0.78rem;
      color: #34d399;
      white-space: pre-wrap;
      line-height: 1.5;
    }

    /* Review Gate & Testability Badges */
    .badge-review {
      font-size: 0.68rem;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 9999px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .badge-review-approved {
      background: rgba(16, 185, 129, 0.18);
      color: #34d399;
      border: 1px solid rgba(16, 185, 129, 0.4);
    }
    .badge-review-draft {
      background: rgba(100, 116, 139, 0.2);
      color: #94a3b8;
      border: 1px solid rgba(100, 116, 139, 0.4);
    }
    .badge-review-has_changed {
      background: rgba(245, 158, 11, 0.2);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .badge-review-rejected {
      background: rgba(239, 68, 68, 0.2);
      color: #f87171;
      border: 1px solid rgba(239, 68, 68, 0.4);
    }
    .badge-review-synthetic {
      background: rgba(139, 92, 246, 0.22);
      color: #c4b5fd;
      border: 1px solid rgba(139, 92, 246, 0.45);
    }
    .review-action-btn {
      font-size: 0.68rem;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 4px;
      cursor: pointer;
      border: 1px solid transparent;
      transition: all 0.15s ease;
    }
    .review-action-btn.approve {
      background: rgba(16, 185, 129, 0.15);
      color: #34d399;
      border-color: rgba(16, 185, 129, 0.35);
    }
    .review-action-btn.approve:hover {
      background: rgba(16, 185, 129, 0.3);
      color: #fff;
    }
    .review-action-btn.reject {
      background: rgba(239, 68, 68, 0.15);
      color: #f87171;
      border-color: rgba(239, 68, 68, 0.35);
    }
    .review-action-btn.reject:hover {
      background: rgba(239, 68, 68, 0.3);
      color: #fff;
    }
    .filter-pill {
      font-size: 0.72rem;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 9999px;
      cursor: pointer;
      background: #111827;
      border: 1px solid #374151;
      color: #9ca3af;
      transition: all 0.15s ease;
    }
    .filter-pill:hover {
      color: #fff;
      border-color: #4b5563;
    }
    .filter-pill.active {
      background: rgba(56, 189, 248, 0.18);
      color: #38bdf8;
      border-color: rgba(56, 189, 248, 0.5);
    }

    .search-box {
      background: var(--code-bg);
      border: 1px solid var(--border);
      color: #fff;
      padding: 5px 9px;
      border-radius: 6px;
      font-size: 0.78rem;
      outline: none;
      width: 170px;
    }
    .search-box:focus { border-color: var(--accent); }

    /* API & Security Audit Styles */
    .sec-scorecard-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 10px;
      margin-bottom: 18px;
    }
    .sec-card-mini {
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      text-align: center;
    }
    .sec-card-mini .title { font-size: 0.72rem; color: var(--text-muted); font-weight: 600; }
    .sec-card-mini .val { font-size: 1.1rem; font-weight: 700; margin-top: 2px; }

    .req-card {
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 12px;
    }
    .req-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 6px;
    }
    .badge-method {
      padding: 2px 7px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 0.72rem;
      font-family: monospace;
    }
    .m-get { background: rgba(56, 189, 248, 0.2); color: #38bdf8; }
    .m-post { background: rgba(16, 185, 129, 0.2); color: #10b981; }
    .m-put { background: rgba(245, 158, 11, 0.2); color: #f59e0b; }
    .m-delete { background: rgba(239, 68, 68, 0.2); color: #ef4444; }

    .badge-status {
      padding: 2px 6px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 0.72rem;
      font-family: monospace;
    }
    .s-2xx { background: rgba(16, 185, 129, 0.2); color: #10b981; }
    .s-3xx { background: rgba(56, 189, 248, 0.2); color: #38bdf8; }
    .s-4xx { background: rgba(245, 158, 11, 0.2); color: #f59e0b; }
    .s-5xx { background: rgba(239, 68, 68, 0.2); color: #ef4444; }

    .headers-table {
      width: 100%;
      margin-top: 6px;
      font-size: 0.74rem;
      background: #030712;
      border-radius: 4px;
    }
    .headers-table td { padding: 4px 8px; border-bottom: 1px solid #1f2937; }
    .headers-table td.h-key { color: #9ca3af; font-family: monospace; width: 140px; }
    .headers-table td.h-val { color: #d1d5db; font-family: monospace; word-break: break-all; }

    /* Modal Styles */
    .modal-backdrop {
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0, 0, 0, 0.78);
      backdrop-filter: blur(6px);
      z-index: 1000;
      display: flex;
      justify-content: center;
      align-items: center;
      padding: 20px;
    }
    .modal-card {
      background: var(--panel-bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      width: 100%;
      max-width: 620px;
      padding: 24px;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
    }
    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
    }
    .close-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: 1.5rem;
      cursor: pointer;
      line-height: 1;
    }
    .close-btn:hover { color: #fff; }
    .form-group { margin-bottom: 12px; }
    .form-label { display: block; font-size: 0.78rem; font-weight: 600; color: #9ca3af; margin-bottom: 4px; }
    .form-input {
      width: 100%;
      background: #030712;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 12px;
      color: #fff;
      font-size: 0.82rem;
      outline: none;
    }
    .form-input:focus { border-color: var(--accent); }
    .terminal-box {
      background: #000;
      border: 1px solid #1f2937;
      border-radius: 6px;
      padding: 12px;
      height: 240px;
      overflow-y: auto;
      font-family: monospace;
      font-size: 0.75rem;
      color: #4ade80;
      white-space: pre-wrap;
      line-height: 1.4;
    }
    .spinner {
      width: 14px;
      height: 14px;
      border: 2px solid rgba(56, 189, 248, 0.2);
      border-top-color: #38bdf8;
      border-radius: 50%;
      display: inline-block;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <header class="app-header">
    <div class="brand">
      <h1>AppMap Visual Studio <span class="badge">Run #${runId}</span></h1>
      <span style="font-size: 0.8rem; color: var(--text-muted);">${run ? String(run['base_url'] || '') : ''}</span>
    </div>
    <div class="header-actions">
      <select id="run-switcher" class="tool-btn" style="background: var(--card-bg); color: var(--accent); cursor: pointer;" onchange="switchRun(this.value)">
        <option value="${runId}">Run #${runId} (Aktif)</option>
      </select>
      <button class="tool-btn" style="background: #2563eb; color: #fff; font-weight: 700; border-color: #3b82f6;" onclick="openNewCrawlModal()">
        🚀 New Crawl / Target
      </button>
      <button class="tool-btn" style="background: #10b981; color: #fff; font-weight: 700; border-color: #059669;" onclick="openPlaywrightRunModal()">
        ▶️ Run Playwright
      </button>
      <a id="btn-export-zip" class="tool-btn" href="/api/export/zip?run=${runId}" style="background: #0284c7; color: #fff; font-weight: 700; border-color: #0369a1; text-decoration: none; display: inline-flex; align-items: center; gap: 4px;" download title="Unduh seluruh test suite Playwright sebagai file .zip (100% standalone, tanpa node_modules)">
        📦 Export ZIP
      </a>
      <a id="btn-export-ai-prompt" class="tool-btn" href="/api/export/ai-prompt-zip?run=${runId}" style="background: #7c3aed; color: #fff; font-weight: 700; border-color: #6d28d9; text-decoration: none; display: inline-flex; align-items: center; gap: 4px;" download title="Unduh chunk prompt AI dan manifest.json sebagai .zip untuk diumpankan ke LLM lokal/online">
        📥 AI Prompt ZIP
      </a>
      <button class="tool-btn" style="background: #8b5cf6; color: #fff; font-weight: 700; border-color: #7c3aed; display: inline-flex; align-items: center; gap: 4px;" onclick="openImportScenariosModal()" title="Import skenario sintetis dari file JSON LLM langsung ke Review Gate">
        📤 Import Scenarios
      </button>
      <button class="tool-btn" style="background: rgba(239, 68, 68, 0.15); color: #f87171; border-color: rgba(239, 68, 68, 0.3);" onclick="confirmCleanDb()">
        🧹 Reset States
      </button>
    </div>
    <div class="header-stats">
      ${run?.['stop_reason'] === 'max_states_reached' || run?.['stop_reason'] === 'time_limit_reached'
        ? `<div class="stat-pill" style="background: rgba(239, 68, 68, 0.2); border: 1px solid #ef4444; color: #fca5a5;" title="Crawl was truncated: ${String(run['stop_reason'])}">⚠️ Truncated (${String(run['stop_reason'])})</div>`
        : ''}
      <div class="stat-pill">States: <strong>${states.length}</strong></div>
      <div class="stat-pill">Elements: <strong>${allElements.length}</strong></div>
      <div class="stat-pill">Transitions: <strong>${transitions.length}</strong></div>
      <div class="stat-pill">Endpoints: <strong style="color: #38bdf8;">${allEndpoints.length}</strong></div>
      <div class="stat-pill">Requests: <strong style="color: #34d399;">${allRequests.length}</strong></div>
      <div class="stat-pill">Issues: <strong style="color: ${allIssues.length > 0 ? '#ef4444' : '#10b981'};">${allIssues.length}</strong></div>
    </div>
  </header>

  <div class="studio-container" id="studio-container">
    <!-- Interactive Canvas Pane -->
    <div class="diagram-pane" id="diagram-pane">
      <div class="diagram-toolbar">
        <div class="btn-group">
          <button class="tool-btn" onclick="autoLayoutTree()">Auto Layout</button>
          <button class="tool-btn" onclick="resetView()">Reset View</button>
          <button class="tool-btn" id="btn-toggle-focus" onclick="toggleCurrentFocus()">Focus Mode</button>
        </div>
        <div class="btn-group" style="margin-left: auto;">
          <button class="tool-btn" onclick="setSplitPreset(50)" title="Split 50:50">50:50</button>
          <button class="tool-btn" onclick="setSplitPreset(35)" title="Perlebar Panel Inspector (65%)">🔍 Wide Inspector</button>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span id="focus-indicator" class="badge" style="display: none; background: rgba(245, 158, 11, 0.2); color: #f59e0b; border-color: rgba(245, 158, 11, 0.3);">
            Scope Isolated
          </span>
        </div>
      </div>

      <div id="canvas-container">
        <canvas id="flow-canvas"></canvas>
        <button class="tool-btn" onclick="openLegendModal()" style="position: absolute; bottom: 12px; right: 14px; z-index: 10; font-size: 0.72rem; background: rgba(3, 7, 18, 0.85); border: 1px solid rgba(55, 65, 81, 0.6); border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.5);">
          ℹ️ Legend Warna
        </button>
      </div>
      <div class="diagram-hint">💡 Klik node untuk Focus Mode • Klik panah untuk Detail Transisi & API • Scroll mouse untuk Zoom</div>
    </div>

    <!-- Draggable Splitter Handle ("Slider dengan Bulatan Transparan") -->
    <div class="panel-splitter" id="panel-splitter" title="Geser untuk mengatur lebar panel (Double-click untuk reset 50:50)">
      <div class="splitter-handle">
        <svg width="10" height="12" viewBox="0 0 10 12" fill="none">
          <circle cx="3" cy="3" r="1.5" fill="currentColor"/>
          <circle cx="7" cy="3" r="1.5" fill="currentColor"/>
          <circle cx="3" cy="6" r="1.5" fill="currentColor"/>
          <circle cx="7" cy="6" r="1.5" fill="currentColor"/>
          <circle cx="3" cy="9" r="1.5" fill="currentColor"/>
          <circle cx="7" cy="9" r="1.5" fill="currentColor"/>
        </svg>
      </div>
    </div>

    <!-- Inspector Pane with Fixed Header & 5 Mini Tabs -->
    <div class="inspector-pane" id="inspector-pane">
      <div class="scope-banner" id="scope-banner"></div>

      <div class="inspector-tabs-bar">
        <button class="it-tab active" id="tab-btn-elements" onclick="switchTab('elements')" title="Interactive Elements & Locators">
          <span>🎯 Elements</span>
          <span class="tab-count" id="count-elements">0</span>
        </button>
        <button class="it-tab" id="tab-btn-gherkin" onclick="switchTab('gherkin')" title="User Journey BDD Scenarios (Gherkin)">
          <span>🥒 BDD Scenarios</span>
          <span class="tab-count" id="count-gherkin">0</span>
        </button>
        <button class="it-tab" id="tab-btn-api" onclick="switchTab('api')" title="Discovered API Endpoints">
          <span>🌐 Endpoints</span>
          <span class="tab-count" id="count-api">${allEndpoints.length}</span>
        </button>
        <button class="it-tab" id="tab-btn-headers" onclick="switchTab('headers')" title="Request & Response Headers & Security Audit">
          <span>🛡️ Security</span>
          <span class="tab-count" id="count-headers">0</span>
        </button>
        <button class="it-tab" id="tab-btn-issues" onclick="switchTab('issues')" title="Issues & Health Tracker">
          <span>🐛 Issues</span>
          <span class="tab-count" id="count-issues">0</span>
        </button>
      </div>

      <div class="tab-content-scroll">
        <!-- Tab 1: Interactive Elements -->
        <div class="tab-content" id="tab-elements">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <div>
              <h3 style="font-size: 0.9rem; font-weight: 600;">Interactive Elements & Locators</h3>
              <div id="testability-badge" style="margin-top: 4px;"></div>
            </div>
            <input type="text" id="el-search" class="search-box" placeholder="Filter button, class..." oninput="handleElementSearch()">
          </div>
          <div class="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th style="width: 48px;">Seq</th>
                  <th style="width: 160px;">Element</th>
                  <th style="width: 170px;">Attributes</th>
                  <th>Automation Reference (Playwright)</th>
                  <th style="width: 120px;">Flow Target</th>
                </tr>
              </thead>
              <tbody id="elements-tbody"></tbody>
            </table>
          </div>
        </div>

        <!-- Tab 2: Gherkin BDD Scenarios -->
        <div class="tab-content" id="tab-gherkin" style="display: none;">
          <div id="gherkin-container"></div>
        </div>

        <!-- Tab 3: API Endpoints Discovered -->
        <div class="tab-content" id="tab-api" style="display: none;">
          <div id="api-container"></div>
        </div>

        <!-- Tab 4: Headers & Security Communication -->
        <div class="tab-content" id="tab-headers" style="display: none;">
          <div id="headers-container"></div>
        </div>

        <!-- Tab 5: Issues & Health -->
        <div class="tab-content" id="tab-issues" style="display: none;">
          <div id="issues-container"></div>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal Dialog: Color Legend Popup -->
  <div id="legend-modal" class="modal-backdrop" style="display: none;" onclick="closeLegendModal(event)">
    <div class="modal-card" style="max-width: 460px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <h3 style="font-size: 1.05rem; font-weight: 700; color: #fff;">ℹ️ Keterangan Warna & Alur Flow</h3>
        <button class="close-btn" onclick="closeLegendModal()">&times;</button>
      </div>
      <div style="font-size: 0.8rem; color: #cbd5e1; line-height: 1.6;">
        <p style="margin-bottom: 12px; color: var(--text-muted);">
          Diagram interaktif ini menggambarkan perpindahan state halaman dan interaksi pengguna:
        </p>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; align-items: center; gap: 10px; background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 6px; padding: 8px 10px;">
            <span style="font-size: 1.1rem; color: #38bdf8; font-weight: bold; width: 42px; text-align: center;">━━➔</span>
            <div>
              <strong style="color: #38bdf8;">Panah Biru (Outgoing)</strong>
              <div style="font-size: 0.72rem; color: #94a3b8;">Aksi keluar dari state aktif menuju halaman/state lain.</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 6px; padding: 8px 10px;">
            <span style="font-size: 1.1rem; color: #10b981; font-weight: bold; width: 42px; text-align: center;">━━➔</span>
            <div>
              <strong style="color: #10b981;">Panah Hijau (Incoming)</strong>
              <div style="font-size: 0.72rem; color: #94a3b8;">Aksi dari state lain yang bermuara ke state aktif.</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 6px; padding: 8px 10px;">
            <span style="font-size: 1.1rem; color: #f59e0b; font-weight: bold; width: 42px; text-align: center;">━━➔</span>
            <div>
              <strong style="color: #f59e0b;">Panah Amber / Emas (Terpilih)</strong>
              <div style="font-size: 0.72rem; color: #94a3b8;">Transisi yang sedang diklik & diinspeksi detailnya di Inspector.</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 10px; background: rgba(55, 65, 81, 0.3); border: 1px solid rgba(55, 65, 81, 0.5); border-radius: 6px; padding: 8px 10px;">
            <span style="font-size: 1.1rem; color: #64748b; font-weight: bold; width: 42px; text-align: center;">━━➔</span>
            <div>
              <strong style="color: #94a3b8;">Panah Abu-Abu</strong>
              <div style="font-size: 0.72rem; color: #64748b;">Transisi di luar fokus saat Focus Mode aktif.</div>
            </div>
          </div>
        </div>
        <div style="margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 0.72rem; color: #9ca3af;">
          💡 <strong>Tips Interaksi:</strong><br>
          • <strong>Klik Panah</strong>: Membuka detail aksi, URL before/after, dan API request terkait.<br>
          • <strong>Klik Node</strong>: Mengaktifkan Focus Mode untuk mengisolasi koneksi state tersebut.<br>
          • <strong>Drag Node</strong>: Menggeser posisi blok alur sesuai kenyamanan Anda.
        </div>
      </div>
      <div style="display: flex; justify-content: flex-end; margin-top: 14px;">
        <button class="tool-btn" onclick="closeLegendModal()">Tutup</button>
      </div>
    </div>
  </div>

  <!-- Modal Dialog: New Crawl Setup with Custom Headers -->
  <div id="crawl-modal" class="modal-backdrop" style="display: none;">
    <div class="modal-card" style="max-width: 700px; max-height: 90vh; overflow-y: auto;">
      <div class="modal-header">
        <h3 style="font-size: 1.1rem; font-weight: 700; color: #fff;">🚀 Setup Target & Start Crawl</h3>
        <button class="close-btn" onclick="closeCrawlModal()">&times;</button>
      </div>
      <div id="crawl-form-view">
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">
          Konfigurasikan target URL, sesi, kredensial login/signup, dan field otomasi untuk memetakan aplikasi web secara menyeluruh.
        </p>

        <!-- Session Title -->
        <div class="form-group" style="margin-bottom: 14px;">
          <label class="form-label">🏷️ Judul Sesi / Nama Proyek</label>
          <input type="text" id="session-title" class="form-input" value="Session #1" placeholder="contoh: Sprint 42 — Checkout Flow">
          <span style="font-size: 0.7rem; color: #64748b;">Digunakan sebagai label pada Run Switcher & laporan export.</span>
        </div>

        <!-- Target URL + Headers -->
        <div class="form-group">
          <label class="form-label">Target Base URL *</label>
          <input type="text" id="target-base-url" class="form-input" value="${run ? String(run['base_url'] || '') : 'https://www.saucedemo.com'}" placeholder="https://example.com">
        </div>
        <div class="form-group">
          <label class="form-label">Custom Request Headers / Auth Token (Opsional)</label>
          <textarea id="target-headers" class="form-input" style="height: 52px; font-family: monospace; font-size: 0.75rem;" placeholder="Authorization: Bearer your-api-token&#10;X-Custom-Header: value"></textarea>
          <span style="font-size: 0.7rem; color: #64748b;">Format: <code>Header-Name: Value</code> (satu per baris).</span>
        </div>

        <!-- Browser + Auth mode -->
        <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
          <div class="form-group">
            <label class="form-label">Auth Mode</label>
            <select id="target-auth-mode" class="form-input" onchange="toggleAuthFields(this.value)">
              <option value="form">Form Login (User & Password)</option>
              <option value="none">Guest / No Authentication</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Browser Mode</label>
            <select id="target-headless" class="form-input">
              <option value="true">Headless (Background)</option>
              <option value="false">Headed (Buka Jendela Browser)</option>
            </select>
          </div>
        </div>

        <!-- Login / Signup Tabs -->
        <div id="auth-credentials-row">
          <div style="display: flex; gap: 0; margin-bottom: 10px; border-bottom: 1px solid #334155;">
            <button id="tab-login-btn" onclick="switchCredTab('login')" style="padding: 6px 16px; font-size: 0.8rem; font-weight: 600; background: #2563eb; color: #fff; border: none; border-radius: 4px 4px 0 0; cursor: pointer; margin-right: 4px;">🔐 Login</button>
            <button id="tab-signup-btn" onclick="switchCredTab('signup')" style="padding: 6px 16px; font-size: 0.8rem; font-weight: 600; background: #1e293b; color: #94a3b8; border: none; border-radius: 4px 4px 0 0; cursor: pointer;">📝 Signup / Registrasi</button>
          </div>

          <!-- Login Tab -->
          <div id="tab-login" style="display: block;">
            <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label">Username / Email</label>
                <input type="text" id="target-username" class="form-input" value="${process.env['APPMAP_ADMIN_EMAIL'] || 'standard_user'}" placeholder="admin@example.com">
              </div>
              <div class="form-group">
                <label class="form-label">Password</label>
                <input type="password" id="target-password" class="form-input" value="${process.env['APPMAP_ADMIN_PASSWORD'] || 'secret_sauce'}" placeholder="••••••••">
              </div>
            </div>
            <div class="form-group" style="margin-bottom: 8px;">
              <label class="form-label">Login URL / Path (Opsional)</label>
              <input type="text" id="target-login-path" class="form-input" value="" placeholder="contoh: /login atau biarkan kosong jika sama dengan Base URL">
              <span style="font-size: 0.68rem; color: #64748b;">Jika form login berada di halaman terpisah (misal <code>/login</code> atau <code>/signin</code>), isi di sini.</span>
            </div>
            <div class="form-group" style="margin-bottom: 8px;">
              <label class="form-label" style="color: #94a3b8; font-size: 0.72rem;">💡 Scenario: Jika Login Gagal</label>
              <select id="login-fallback" class="form-input" style="font-size: 0.8rem;">
                <option value="none">Tidak ada fallback (stop jika gagal login)</option>
                <option value="goto_signup">Otomatis navigasi ke halaman Signup</option>
                <option value="retry">Retry login 1x dengan kredensial alternatif</option>
              </select>
              <span style="font-size: 0.68rem; color: #64748b;">Jika "goto_signup" dipilih, crawler akan mencoba mendaftarkan akun baru menggunakan data Signup di tab sebelah.</span>
            </div>
          </div>

          <!-- Signup Tab -->
          <div id="tab-signup" style="display: none;">
            <p style="font-size: 0.72rem; color: #64748b; margin-bottom: 10px;">Data ini digunakan saat crawl menemukan form registrasi, atau sebagai fallback jika login gagal (pilih "goto_signup" di tab Login).</p>
            <div class="form-group" style="margin-bottom: 10px;">
              <label class="form-label">Signup URL / Path (Opsional)</label>
              <input type="text" id="signup-path" class="form-input" value="" placeholder="contoh: /signup atau biarkan kosong untuk auto-detect">
            </div>

            <div class="form-row" style="display: grid; grid-template-columns: 1fr 3fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label">Sapaan</label>
                <select id="signup-title" class="form-input">
                  <option value="Mr" ${process.env['APPMAP_SIGNUP_TITLE'] === 'Mr' || !process.env['APPMAP_SIGNUP_TITLE'] ? 'selected' : ''}>Mr.</option>
                  <option value="Mrs" ${process.env['APPMAP_SIGNUP_TITLE'] === 'Mrs' ? 'selected' : ''}>Mrs.</option>
                  <option value="Ms" ${process.env['APPMAP_SIGNUP_TITLE'] === 'Ms' ? 'selected' : ''}>Ms.</option>
                  <option value="Dr" ${process.env['APPMAP_SIGNUP_TITLE'] === 'Dr' ? 'selected' : ''}>Dr.</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Nama Lengkap</label>
                <input type="text" id="signup-name" class="form-input" value="${process.env['APPMAP_SIGNUP_NAME'] || 'Test Automation User'}" placeholder="John Doe">
              </div>
            </div>

            <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label">Email Signup</label>
                <input type="email" id="signup-email" class="form-input" value="${process.env['APPMAP_SIGNUP_EMAIL'] || 'testuser@automation.local'}" placeholder="user@example.com">
              </div>
              <div class="form-group">
                <label class="form-label">Password Signup</label>
                <input type="password" id="signup-password" class="form-input" value="${process.env['APPMAP_SIGNUP_PASSWORD'] || 'AutoTest@1234!'}" placeholder="Min 8 karakter">
              </div>
            </div>

            <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label">Negara</label>
                <input type="text" id="signup-country" class="form-input" value="${process.env['APPMAP_SIGNUP_COUNTRY'] || 'Indonesia'}" placeholder="Indonesia">
              </div>
              <div class="form-group">
                <label class="form-label">Provinsi / State</label>
                <input type="text" id="signup-province" class="form-input" value="${process.env['APPMAP_SIGNUP_PROVINCE'] || 'DKI Jakarta'}" placeholder="Jawa Barat">
              </div>
              <div class="form-group">
                <label class="form-label">Kota</label>
                <input type="text" id="signup-city" class="form-input" value="${process.env['APPMAP_SIGNUP_CITY'] || 'Jakarta Selatan'}" placeholder="Bandung">
              </div>
            </div>

            <div class="form-row" style="display: grid; grid-template-columns: 2fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label">Alamat</label>
                <input type="text" id="signup-address" class="form-input" value="${process.env['APPMAP_SIGNUP_ADDRESS'] || 'Jl. Automation No. 42'}" placeholder="Jl. Sudirman No. 1">
              </div>
              <div class="form-group">
                <label class="form-label">Kode Pos</label>
                <input type="text" id="signup-postcode" class="form-input" value="${process.env['APPMAP_SIGNUP_POSTCODE'] || '12190'}" placeholder="10110">
              </div>
            </div>

            <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label">Tanggal Lahir</label>
                <input type="text" id="signup-dob" class="form-input" value="${process.env['APPMAP_SIGNUP_DOB'] || '1990-01-15'}" placeholder="YYYY-MM-DD">
              </div>
              <div class="form-group">
                <label class="form-label">Nomor Telepon</label>
                <input type="text" id="signup-phone" class="form-input" value="${process.env['APPMAP_SIGNUP_PHONE'] || '+6281234567890'}" placeholder="+628xxxx">
              </div>
            </div>

            <!-- Payment Section -->
            <div style="border: 1px solid #334155; border-radius: 6px; padding: 10px; margin-top: 6px; background: #0f172a;">
              <label class="form-label" style="color: #fbbf24; margin-bottom: 8px; display: block;">💳 Payment Test (Stripe)</label>
              <div class="form-row" style="display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 10px;">
                <div class="form-group">
                  <label class="form-label" style="font-size: 0.7rem;">Nomor Kartu</label>
                  <input type="text" id="signup-cc-number" class="form-input" value="${process.env['APPMAP_SIGNUP_CC_NUMBER'] || '4242 4242 4242 4242'}" placeholder="4242 4242 4242 4242" style="font-family: monospace;">
                </div>
                <div class="form-group">
                  <label class="form-label" style="font-size: 0.7rem;">MM/YY</label>
                  <input type="text" id="signup-cc-exp" class="form-input" value="${process.env['APPMAP_SIGNUP_CC_EXP'] || '04/2044'}" placeholder="MM/YY" style="font-family: monospace;">
                </div>
                <div class="form-group">
                  <label class="form-label" style="font-size: 0.7rem;">CVC</label>
                  <input type="text" id="signup-cc-cvc" class="form-input" value="${process.env['APPMAP_SIGNUP_CC_CVC'] || '444'}" placeholder="3-4 digit" style="font-family: monospace;">
                </div>
              </div>
              <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                <div class="form-group">
                  <label class="form-label" style="font-size: 0.7rem;">Nama di Kartu</label>
                  <input type="text" id="signup-cc-name" class="form-input" value="${process.env['APPMAP_SIGNUP_CC_NAME'] || 'Test Automation'}" placeholder="CARDHOLDER NAME">
                </div>
                <div class="form-group">
                  <label class="form-label" style="font-size: 0.7rem;">Kode Pos Billing</label>
                  <input type="text" id="signup-cc-zip" class="form-input" value="12190" placeholder="12345">
                </div>
              </div>
              <span style="font-size: 0.68rem; color: #64748b;">⚠️ Hanya untuk testing — gunakan Stripe test card. Data tidak disimpan permanen.</span>
            </div>
          </div>
        </div>

        <!-- Crawler limits -->
        <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px;">
          <div class="form-group">
            <label class="form-label">Max States (Batas Halaman)</label>
            <input type="number" id="target-max-states" class="form-input" value="20" min="1" max="500">
          </div>
          <div class="form-group">
            <label class="form-label">Max Depth (Kedalaman Klik)</label>
            <input type="number" id="target-max-depth" class="form-input" value="5" min="1" max="20">
          </div>
        </div>

        <!-- Automation Defaults (collapsible) -->
        <details style="margin-top: 10px; border: 1px solid #334155; border-radius: 6px; padding: 8px;">
          <summary style="font-size: 0.8rem; font-weight: 600; color: #94a3b8; cursor: pointer;">⚙️ Automation Defaults (Advanced)</summary>
          <div style="margin-top: 10px;">
            <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label" style="font-size: 0.72rem;">Action Timeout (ms)</label>
                <input type="number" id="cfg-action-timeout" class="form-input" value="10000" min="1000" max="60000">
              </div>
              <div class="form-group">
                <label class="form-label" style="font-size: 0.72rem;">Settle Wait (ms)</label>
                <input type="number" id="cfg-settle-ms" class="form-input" value="800" min="100" max="5000">
              </div>
              <div class="form-group">
                <label class="form-label" style="font-size: 0.72rem;">Max Run (menit)</label>
                <input type="number" id="cfg-max-minutes" class="form-input" value="60" min="5" max="360">
              </div>
            </div>
            <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
              <div class="form-group">
                <label class="form-label" style="font-size: 0.72rem;">Blokir Aksi Destruktif</label>
                <select id="cfg-blocked-destructive" class="form-input" style="font-size: 0.8rem;">
                  <option value="1" selected>Ya — Aman (Direkomendasikan)</option>
                  <option value="0">Tidak — Izinkan delete/hapus/logout</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" style="font-size: 0.72rem;">Hover Inspect per State</label>
                <input type="number" id="cfg-hover-budget" class="form-input" value="10" min="0" max="50">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" style="font-size: 0.72rem;">Seed URLs Tambahan (opsional, satu per baris)</label>
        seedUrls: (document.getElementById('cfg-seed-urls')?.value || '').split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean),
              <span style="font-size: 0.68rem; color: #64748b;">URL path relatif yang langsung masuk antrian BFS di awal crawl.</span>
            </div>
            <div class="form-group">
              <label class="form-label" style="font-size: 0.72rem;">Ignore URL Patterns (regex, opsional)</label>
        ignorePatterns: (document.getElementById('cfg-ignore-patterns')?.value || '').split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean),
            </div>
          </div>
        </details>

        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px;">
          <button class="tool-btn" onclick="closeCrawlModal()">Batal</button>
          <button class="tool-btn" style="background: #2563eb; color: #fff; font-weight: 700; border-color: #3b82f6;" onclick="startCrawlFromUI()">
            Mulai Eksplorasi ▶️
          </button>
        </div>
      </div>
      <div id="crawl-progress-view" style="display: none;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span class="spinner" id="crawl-spinner"></span>
            <span id="crawl-status-text" style="font-weight: 600; color: #38bdf8;">Eksplorasi sedang berjalan...</span>
          </div>
          <span id="crawl-elapsed" style="font-size: 0.75rem; color: #9ca3af;">0s</span>
        </div>
        <div class="terminal-box" id="terminal-box"></div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px;">
          <button id="btn-stop-crawl" class="tool-btn" style="background: #dc2626; color: #fff; font-weight: 700; border-color: #ef4444;" onclick="forceStopCrawl()">
            🛑 Force Stop (Hentikan & Simpan)
          </button>
          <button id="btn-back-crawl" class="tool-btn" style="display: none; background: #334155; color: #f1f5f9; border-color: #475569;" onclick="backToCrawlForm()">
            ⬅️ Kembali ke Pengaturan
          </button>
          <button id="btn-finish-crawl" class="tool-btn" style="display: none; background: #10b981; color: #fff; font-weight: 700;" onclick="reloadAfterCrawl()">
            🎉 Muat Graph & Hasil Baru
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal Dialog: Run Playwright Tests -->
  <div id="pw-test-modal" class="modal-backdrop" style="display: none;">
    <div class="modal-card" style="max-width: 620px;">
      <div class="modal-header">
        <h3 style="font-size: 1.1rem; font-weight: 700; color: #fff;">▶️ Run Playwright Automation Suite</h3>
        <button class="close-btn" onclick="closePlaywrightRunModal()">&times;</button>
      </div>
      <div id="pw-test-form-view">
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">
          Jalankan pengujian Playwright ter-generate secara langsung. Anda dapat memilih pengujian menyeluruh (E2E + API) atau fokus ke segmen tertentu.
        </p>
        <div class="form-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
          <div class="form-group">
            <label class="form-label">Testing Scope</label>
            <select id="pw-test-scope" class="form-input">
              <option value="all">Semua Pengujian (E2E & API)</option>
              <option value="api">Domain API Tests Only</option>
              <option value="e2e">E2E Scenarios (BDD) Only</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Browser Display</label>
            <select id="pw-test-headed" class="form-input">
              <option value="false">Headless (Latar Belakang / Cepat)</option>
              <option value="true">Headed (Buka Jendela Browser)</option>
            </select>
          </div>
        </div>
        <div style="background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 6px; padding: 10px 12px; margin-top: 6px; font-size: 0.75rem; color: #cbd5e1;">
          💡 <strong>Tips:</strong> Pengujian dijalankan di folder <code>./playwright-suite</code> menggunakan configuration & page objects hasil crawl terbaru.
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px;">
          <button class="tool-btn" onclick="closePlaywrightRunModal()">Batal</button>
          <button class="tool-btn" style="background: #10b981; color: #fff; font-weight: 700; border-color: #059669;" onclick="startPlaywrightTestFromUI()">
            Jalankan Test Sekarang ▶️
          </button>
        </div>
      </div>
      <div id="pw-test-progress-view" style="display: none;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span class="spinner" id="pw-test-spinner"></span>
            <span id="pw-test-status-text" style="font-weight: 600; color: #38bdf8;">Menjalankan pengujian Playwright...</span>
          </div>
          <span id="pw-test-elapsed" style="font-size: 0.75rem; color: #9ca3af;">0s</span>
        </div>
        <div class="terminal-box" id="pw-terminal-box"></div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px;">
          <button id="btn-close-pw-test" class="tool-btn" style="background: #2563eb; color: #fff; font-weight: 700;" onclick="closePlaywrightRunModal()">
            Selesai / Tutup
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal Dialog: Import Synthetic Scenarios (AI LLM Results Upload) -->
  <div id="import-scenarios-modal" class="modal-backdrop" style="display: none;">
    <div class="modal-card" style="max-width: 680px; max-height: 90vh; overflow-y: auto;">
      <div class="modal-header">
        <h3 style="font-size: 1.1rem; font-weight: 700; color: #fff;">📤 Import Skenario Sintetis (AI / LLM)</h3>
        <button class="close-btn" onclick="closeImportScenariosModal()">&times;</button>
      </div>
      <div id="import-form-view">
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">
          Upload file JSON hasil LLM (lokal Ollama / online Cohere / Gemini) untuk diimpor sebagai skenario <strong>Draft</strong> di Review Gate.
          Anda dapat mengubah status skenario secara manual di Tab BDD Scenarios sebelum mengekspor ke Playwright Suite.
        </p>
        <div style="margin-bottom: 14px;">
          <label class="form-label" style="font-size: 0.82rem;">Metode Input</label>
          <div style="display: flex; gap: 10px; margin-top: 6px;">
            <button class="tool-btn" id="import-mode-file" style="background: #7c3aed; color: #fff; font-weight: 600; border-color: #6d28d9;" onclick="setImportMode('file')">📁 Pilih File</button>
            <button class="tool-btn" id="import-mode-paste" style="background: var(--card-bg); color: var(--text-muted); border-color: var(--border);" onclick="setImportMode('paste')">📋 Paste JSON</button>
          </div>
        </div>
        <div id="import-file-area" style="margin-bottom: 14px;">
          <div id="import-dropzone" style="border: 2px dashed #6d28d9; border-radius: 10px; padding: 28px 18px; text-align: center; cursor: pointer; background: rgba(124, 58, 237, 0.06); transition: all 0.2s;" onclick="document.getElementById('import-file-input').click()" ondragover="event.preventDefault(); this.style.borderColor='#a78bfa'; this.style.background='rgba(124,58,237,0.15)';" ondragleave="this.style.borderColor='#6d28d9'; this.style.background='rgba(124,58,237,0.06)';" ondrop="handleImportDrop(event)">
            <div style="font-size: 2rem; margin-bottom: 6px;">📥</div>
            <div style="font-size: 0.82rem; color: #a78bfa; font-weight: 600;">Drag & drop file JSON di sini</div>
            <div style="font-size: 0.72rem; color: #64748b; margin-top: 4px;">atau klik untuk memilih file</div>
            <div id="import-file-name" style="font-size: 0.75rem; color: #10b981; margin-top: 8px; font-weight: 600;"></div>
          </div>
          <input type="file" id="import-file-input" accept=".json" style="display: none;" onchange="handleImportFileSelect(event)">
        </div>
        <div id="import-paste-area" style="display: none; margin-bottom: 14px;">
          <label class="form-label" style="font-size: 0.82rem;">Paste JSON Skenario</label>
          <textarea id="import-json-paste" class="form-input" style="height: 180px; font-family: monospace; font-size: 0.75rem; background: #0d1117; color: #c9d1d9; border-color: #30363d;" placeholder='{ "scenarios": [ { "name": "...", "steps": [...] } ] }'></textarea>
        </div>
        <div id="import-validation-msg" style="display: none; padding: 10px 14px; border-radius: 8px; font-size: 0.78rem; margin-bottom: 14px;"></div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px;">
          <button class="tool-btn" onclick="closeImportScenariosModal()">Batal</button>
          <button class="tool-btn" id="btn-submit-import" style="background: #7c3aed; color: #fff; font-weight: 700; border-color: #6d28d9;" onclick="submitImportScenarios()">
            📤 Import ke Review Gate
          </button>
        </div>
      </div>
      <div id="import-result-view" style="display: none;">
        <div id="import-result-content" style="font-size: 0.85rem; color: #e2e8f0; line-height: 1.7;"></div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px;">
          <button class="tool-btn" style="background: #10b981; color: #fff; font-weight: 700; border-color: #059669;" onclick="location.reload()">
            🎉 Muat Ulang Halaman
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal Dialog: View Gherkin BDD Scenario Detail -->
  <div id="gherkin-view-modal" class="modal-backdrop" style="display: none;">
    <div class="modal-card" style="max-width: 760px; max-height: 90vh; overflow-y: auto;">
      <div class="modal-header">
        <h3 id="gherkin-modal-title" style="font-size: 1.05rem; font-weight: 700; color: #fff;">🥒 BDD Scenario Detail</h3>
        <button class="close-btn" onclick="closeGherkinModal()">&times;</button>
      </div>
      <div style="margin-top: 10px;">
        <pre id="gherkin-modal-code" style="background: #030712; border: 1px solid #1f2937; border-radius: 8px; padding: 14px; color: #a7f3d0; font-family: monospace; font-size: 0.8rem; line-height: 1.6; white-space: pre-wrap; max-height: 480px; overflow-y: auto;"></pre>
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px;">
        <button class="tool-btn" onclick="closeGherkinModal()">Tutup</button>
        <button class="tool-btn" id="btn-copy-modal-gherkin" style="background: #10b981; color: #fff; font-weight: 700; border-color: #059669;">📋 Copy Gherkin</button>
      </div>
    </div>
  </div>

  <script>
    const statesData = ${JSON.stringify(statesData)};
    const rawTransitions = ${JSON.stringify(transitions)};
    const allRunRequests = ${JSON.stringify(allRunRequestsFormatted)};
    const allEndpointsData = ${JSON.stringify(allEndpointsFormatted)};
    const allAliasesData = ${JSON.stringify(allAliases)};
    // P2: totalRequestsInDb is the full DB count; allRunRequests is capped at 1000 API-relevant records
    const totalRequestsInDb = ${totalRequestsInDb};

    let activeStateId = statesData[0]?.id || null;
    let activeEdge = null;
    let isFocusMode = false;
    let currentTab = 'elements';
    let elSearchQuery = '';
    let showAllRequestsScope = false;
    let gherkinFilter = 'all';
    let gherkinScope = 'all';
    let gherkinSearch = '';

    // Synchronize review status overrides from localStorage if present (for offline viewing)
    try {
      statesData.forEach(s => {
        (s.testScenarios || []).forEach(sc => {
          if (sc.transitionId) {
            const saved = localStorage.getItem('appmap_review_' + sc.transitionId);
            if (saved) sc.reviewStatus = saved;
          }
        });
      });
    } catch (e) {}

    // ==========================================
    // NATIVE HTML5 CANVAS INTERACTIVE GRAPH ENGINE
    // Zero external dependencies • 100% Offline
    // ==========================================
    const canvas = document.getElementById('flow-canvas');
    const container = document.getElementById('canvas-container');
    const ctx = canvas.getContext('2d');

    let camera = { x: 0, y: 0, zoom: 1 };
    let targetCamera = null;
    let isPanning = false;
    let startPan = { x: 0, y: 0 };
    let draggedNode = null;
    let dragOffset = { x: 0, y: 0 };
    let hasDragged = false;

    // Build Graph Nodes & Edges
    const depthGroups = {};
    statesData.forEach(s => {
      const d = s.depth || 0;
      if (!depthGroups[d]) depthGroups[d] = [];
      depthGroups[d].push(s);
    });

    const graphNodes = statesData.map(s => {
      const d = s.depth || 0;
      const group = depthGroups[d] || [s];
      const idx = group.indexOf(s);
      const total = group.length;
      return {
        id: s.id,
        title: s.title || s.routeTemplate || 'Page',
        route: s.routeTemplate || '/',
        url: s.urlRaw || '',
        depth: d,
        issueCount: s.issues ? s.issues.length : 0,
        mismatchCount: s.mismatchCount || 0,
        identityWeak: Boolean(s.identityWeak),
        x: 100 + d * 270,
        y: 180 + (idx - (total - 1) / 2) * 140,
        w: 190,
        h: 62,
      };
    });

    const graphEdges = [];
    const edgeSet = new Set();
    rawTransitions.forEach(t => {
      const from = Number(t.from_state_id);
      const to = Number(t.to_state_id);
      if (to && from) {
        const action = String(t.action || 'click');
        const outcome = String(t.outcome || 'navigated');
        const elName = (t.accessible_name || t.text || t.tag || '').toString().slice(0, 22).trim();

        let routePath = '';
        if (t.url_after) {
          try {
            routePath = new URL(String(t.url_after)).pathname.slice(0, 20);
          } catch {
            routePath = String(t.url_after).slice(0, 20);
          }
        }

        const outcomeIcon = outcome === 'navigated' ? '➔' : (outcome === 'overlay_opened' ? '⬡' : (outcome === 'toast_shown' ? '💬' : '•'));
        let label = '';
        if (routePath && routePath !== '/') {
          label = outcomeIcon + ' ' + routePath;
        } else if (elName) {
          label = outcomeIcon + ' ' + elName;
        } else {
          label = outcomeIcon + ' ' + action;
        }

        const key = from + '->' + to + ':' + action + ':' + label;
        if (!edgeSet.has(key)) {
          edgeSet.add(key);
          graphEdges.push({
            from,
            to,
            label,
            action,
            outcome,
            outcomeDetail: t.outcome_detail || '',
            elName: elName || t.tag || 'Element',
            transitionId: t.id ? Number(t.id) : null,
            urlBefore: t.url_before || '',
            urlAfter: t.url_after || '',
            httpStatus: t.http_status || null,
            durationMs: t.duration_ms !== null && t.duration_ms !== undefined ? Number(t.duration_ms) : null,
          });
        }
      }
    });

    function resizeCanvas() {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = container.clientWidth * dpr;
      canvas.height = container.clientHeight * dpr;
      ctx.scale(dpr, dpr);
      renderCanvas();
    }
    window.addEventListener('resize', resizeCanvas);

    function worldToScreen(x, y) {
      return {
        x: (x - camera.x) * camera.zoom + container.clientWidth / 2,
        y: (y - camera.y) * camera.zoom + container.clientHeight / 2,
      };
    }

    function screenToWorld(sx, sy) {
      return {
        x: (sx - container.clientWidth / 2) / camera.zoom + camera.x,
        y: (sy - container.clientHeight / 2) / camera.zoom + camera.y,
      };
    }

    function autoLayoutTree() {
      Object.keys(depthGroups).forEach(dStr => {
        const d = Number(dStr);
        const group = depthGroups[d];
        const total = group.length;
        group.forEach((s, idx) => {
          const gn = graphNodes.find(n => n.id === s.id);
          if (gn) {
            gn.x = 100 + d * 270;
            gn.y = 180 + (idx - (total - 1) / 2) * 140;
          }
        });
      });
      resetView();
    }

    function resetView() {
      if (graphNodes.length === 0) return;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      graphNodes.forEach(n => {
        minX = Math.min(minX, n.x - n.w / 2);
        maxX = Math.max(maxX, n.x + n.w / 2);
        minY = Math.min(minY, n.y - n.h / 2);
        maxY = Math.max(maxY, n.y + n.h / 2);
      });
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const spanX = Math.max(maxX - minX + 100, 300);
      const spanY = Math.max(maxY - minY + 100, 300);
      const zoomX = container.clientWidth / spanX;
      const zoomY = container.clientHeight / spanY;
      targetCamera = { x: cx, y: cy, zoom: Math.min(zoomX, zoomY, 1.2) };
    }

    function renderCanvas() {
      const w = container.clientWidth;
      const h = container.clientHeight;
      ctx.clearRect(0, 0, w, h);

      // Background grid
      ctx.save();
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 1;
      const gridSize = 40 * camera.zoom;
      const offsetX = (w / 2 - camera.x * camera.zoom) % gridSize;
      const offsetY = (h / 2 - camera.y * camera.zoom) % gridSize;
      ctx.beginPath();
      for (let x = offsetX; x < w; x += gridSize) {
        ctx.moveTo(x, 0); ctx.lineTo(x, h);
      }
      for (let y = offsetY; y < h; y += gridSize) {
        ctx.moveTo(0, y); ctx.lineTo(w, y);
      }
      ctx.stroke();
      ctx.restore();

      // Scope Connectivity for Focus Mode
      const connectedNodeIds = new Set();
      if (isFocusMode && activeStateId) {
        connectedNodeIds.add(activeStateId);
        graphEdges.forEach(e => {
          if (e.from === activeStateId) connectedNodeIds.add(e.to);
          if (e.to === activeStateId) connectedNodeIds.add(e.from);
        });
      }

      // Draw Edges
      graphEdges.forEach(edge => {
        const fromNode = graphNodes.find(n => n.id === edge.from);
        const toNode = graphNodes.find(n => n.id === edge.to);
        if (!fromNode || !toNode) return;

        const p1 = worldToScreen(fromNode.x, fromNode.y);
        const p2 = worldToScreen(toNode.x, toNode.y);

        const isSelectedEdge = activeEdge && activeEdge.from === edge.from && activeEdge.to === edge.to && activeEdge.label === edge.label;

        let isEdgeActive = true;
        let edgeColor = '#475569';
        if (isSelectedEdge) {
          edgeColor = '#f59e0b';
          isEdgeActive = true;
        } else if (isFocusMode) {
          if (edge.from === activeStateId) {
            edgeColor = '#38bdf8';
          } else if (edge.to === activeStateId) {
            edgeColor = '#10b981';
          } else {
            isEdgeActive = false;
            edgeColor = 'rgba(55, 65, 81, 0.15)';
          }
        }

        ctx.save();
        ctx.strokeStyle = edgeColor;
        ctx.lineWidth = isSelectedEdge ? 3.5 : (isEdgeActive ? (isFocusMode ? 2.5 : 1.5) : 1);
        
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const curveOffset = Math.min(dist * 0.15, 30);
        const cpX = midX - (dy / dist) * curveOffset;
        const cpY = midY + (dx / dist) * curveOffset;

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.quadraticCurveTo(cpX, cpY, p2.x, p2.y);
        ctx.stroke();

        // Arrow
        const angle = Math.atan2(p2.y - cpY, p2.x - cpX);
        const arrowLen = (isSelectedEdge ? 11 : 9) * camera.zoom;
        const nodeRadius = 35 * camera.zoom;
        const targetX = p2.x - Math.cos(angle) * nodeRadius;
        const targetY = p2.y - Math.sin(angle) * nodeRadius;

        ctx.fillStyle = edgeColor;
        ctx.beginPath();
        ctx.moveTo(targetX, targetY);
        ctx.lineTo(targetX - arrowLen * Math.cos(angle - Math.PI / 6), targetY - arrowLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(targetX - arrowLen * Math.cos(angle + Math.PI / 6), targetY - arrowLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();

        // Clickable indicator dot at midpoint
        if (camera.zoom > 0.4) {
          ctx.beginPath();
          ctx.arc(cpX, cpY, (isSelectedEdge ? 6 : 3.5) * camera.zoom, 0, Math.PI * 2);
          ctx.fillStyle = isSelectedEdge ? '#fbbf24' : (isEdgeActive ? edgeColor : 'rgba(71, 85, 105, 0.4)');
          ctx.fill();
        }

        // Label on edge
        if ((isEdgeActive || isSelectedEdge) && camera.zoom > 0.48 && edge.label) {
          ctx.font = (isSelectedEdge ? 'bold ' : '') + Math.max(9.5 * camera.zoom, 8) + 'px monospace';
          ctx.fillStyle = isSelectedEdge ? '#fbbf24' : (isFocusMode ? '#e2e8f0' : '#94a3b8');
          ctx.fillText(edge.label, cpX, cpY - 6 * camera.zoom);
        }
        ctx.restore();
      });

      // Draw Nodes
      graphNodes.forEach(node => {
        const p = worldToScreen(node.x, node.y);
        const nw = node.w * camera.zoom;
        const nh = node.h * camera.zoom;
        const left = p.x - nw / 2;
        const top = p.y - nh / 2;

        const isSelf = node.id === activeStateId;
        const isNeighbor = connectedNodeIds.has(node.id);
        const isDimmed = isFocusMode && !isNeighbor;

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.15 : 1;

        // Card Background
        ctx.fillStyle = isSelf ? '#1e293b' : (node.issueCount > 0 ? '#450a0a' : '#111827');
        ctx.strokeStyle = isSelf ? '#f59e0b' : (node.issueCount > 0 ? '#ef4444' : '#38bdf8');
        ctx.lineWidth = isSelf ? 2.5 : 1.5;

        // Rounded Rect
        const r = 8 * camera.zoom;
        ctx.beginPath();
        ctx.moveTo(left + r, top);
        ctx.lineTo(left + nw - r, top);
        ctx.quadraticCurveTo(left + nw, top, left + nw, top + r);
        ctx.lineTo(left + nw, top + nh - r);
        ctx.quadraticCurveTo(left + nw, top + nh, left + nw - r, top + nh);
        ctx.lineTo(left + r, top + nh);
        ctx.quadraticCurveTo(left, top + nh, left, top + nh - r);
        ctx.lineTo(left, top + r);
        ctx.quadraticCurveTo(left, top, left + r, top);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // State Badge Pill
        ctx.fillStyle = isSelf ? '#f59e0b' : '#38bdf8';
        ctx.font = \`bold \${Math.max(11 * camera.zoom, 9)}px monospace\`;
        ctx.fillText(\`State \${node.id}\`, left + 12 * camera.zoom, top + 22 * camera.zoom);

        // Title
        ctx.fillStyle = '#ffffff';
        ctx.font = \`\${Math.max(11 * camera.zoom, 9)}px -apple-system, sans-serif\`;
        const shortTitle = node.title.length > 18 ? node.title.slice(0, 16) + '…' : node.title;
        ctx.fillText(shortTitle, left + 12 * camera.zoom, top + 42 * camera.zoom);

        // Route subtext
        ctx.fillStyle = '#9ca3af';
        ctx.font = \`\${Math.max(9 * camera.zoom, 7)}px monospace\`;
        const shortRoute = node.route.length > 22 ? node.route.slice(0, 20) + '…' : node.route;
        ctx.fillText(shortRoute, left + 12 * camera.zoom, top + 54 * camera.zoom);

        // Error indicator badge if any
        if (node.issueCount > 0) {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(left + nw - 10 * camera.zoom, top + 12 * camera.zoom, 6 * camera.zoom, 0, Math.PI * 2);
          ctx.fill();
        }

        // Mismatch or weak identity warning indicator
        if (node.mismatchCount > 0 || node.identityWeak) {
          const offX = node.issueCount > 0 ? 22 : 10;
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(left + nw - offX * camera.zoom, top + 12 * camera.zoom, 5 * camera.zoom, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      });
    }

    // Camera animation frame
    function tickAnimation() {
      if (targetCamera) {
        camera.x += (targetCamera.x - camera.x) * 0.12;
        camera.y += (targetCamera.y - camera.y) * 0.12;
        camera.zoom += (targetCamera.zoom - camera.zoom) * 0.12;
        if (Math.abs(targetCamera.x - camera.x) < 0.5 &&
            Math.abs(targetCamera.y - camera.y) < 0.5 &&
            Math.abs(targetCamera.zoom - camera.zoom) < 0.005) {
          camera.x = targetCamera.x;
          camera.y = targetCamera.y;
          camera.zoom = targetCamera.zoom;
          targetCamera = null;
        }
        renderCanvas();
      }
      requestAnimationFrame(tickAnimation);
    }
    requestAnimationFrame(tickAnimation);

    // Mouse Interactions
    container.addEventListener('mousedown', e => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);

      hasDragged = false;
      const hit = graphNodes.slice().reverse().find(n => {
        return world.x >= n.x - n.w / 2 && world.x <= n.x + n.w / 2 &&
               world.y >= n.y - n.h / 2 && world.y <= n.y + n.h / 2;
      });

      if (hit) {
        draggedNode = hit;
        dragOffset = { x: world.x - hit.x, y: world.y - hit.y };
      } else {
        isPanning = true;
        startPan = { x: e.clientX, y: e.clientY };
        container.classList.add('panning');
      }
    });

    window.addEventListener('mousemove', e => {
      if (draggedNode) {
        hasDragged = true;
        const rect = canvas.getBoundingClientRect();
        const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        draggedNode.x = world.x - dragOffset.x;
        draggedNode.y = world.y - dragOffset.y;
        renderCanvas();
      } else if (isPanning) {
        const dx = (e.clientX - startPan.x) / camera.zoom;
        const dy = (e.clientY - startPan.y) / camera.zoom;
        camera.x -= dx;
        camera.y -= dy;
        startPan = { x: e.clientX, y: e.clientY };
        renderCanvas();
      } else {
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const world = screenToWorld(sx, sy);
        const overNode = graphNodes.some(n => {
          return world.x >= n.x - n.w / 2 && world.x <= n.x + n.w / 2 &&
                 world.y >= n.y - n.h / 2 && world.y <= n.y + n.h / 2;
        });
        const overEdge = !overNode && findEdgeAtPoint(sx, sy);
        container.style.cursor = (overNode || overEdge) ? 'pointer' : 'grab';
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (draggedNode && !hasDragged) {
        activeEdge = null;
        setFocusMode(draggedNode.id);
      } else if (!hasDragged && !draggedNode) {
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const hitEdge = findEdgeAtPoint(sx, sy);
        if (hitEdge) {
          renderEdgeDetail(hitEdge);
          renderCanvas();
        } else if (activeEdge) {
          clearActiveEdge();
        }
      }
      draggedNode = null;
      isPanning = false;
      container.classList.remove('panning');
    });

    function findEdgeAtPoint(sx, sy) {
      const threshold = 18;
      for (const edge of graphEdges) {
        const fromNode = graphNodes.find(n => n.id === edge.from);
        const toNode = graphNodes.find(n => n.id === edge.to);
        if (!fromNode || !toNode) continue;

        const p1 = worldToScreen(fromNode.x, fromNode.y);
        const p2 = worldToScreen(toNode.x, toNode.y);
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist === 0) continue;
        const curveOffset = Math.min(dist * 0.15, 30);
        const cpX = midX - (dy / dist) * curveOffset;
        const cpY = midY + (dx / dist) * curveOffset;

        if (Math.hypot(sx - cpX, sy - cpY) <= threshold) {
          return edge;
        }

        const bx = 0.25 * p1.x + 0.5 * cpX + 0.25 * p2.x;
        const by = 0.25 * p1.y + 0.5 * cpY + 0.25 * p2.y;
        if (Math.hypot(sx - bx, sy - by) <= threshold) {
          return edge;
        }
      }
      return null;
    }

    function renderEdgeDetail(edge) {
      if (!edge) return;
      activeEdge = edge;

      const fromState = statesData.find(s => s.id === edge.from);
      const toState = statesData.find(s => s.id === edge.to);

      const banner = document.getElementById('scope-banner');
      banner.innerHTML = \`
        <div class="scope-title-row">
          <div>
            <div class="scope-title" style="color: #f59e0b;">
              🔗 Transition: State \${edge.from} ➔ State \${edge.to}
            </div>
            <div class="scope-meta">
              Action: <code style="color: #38bdf8;">\${escapeHtml(edge.action)}</code> |
              Outcome: <strong style="color: #34d399;">\${escapeHtml(edge.outcome)}</strong>
              \${edge.httpStatus ? ' | Status: <code>' + edge.httpStatus + '</code>' : ''}
              \${edge.durationMs !== null && edge.durationMs !== undefined ? ' | Latency: <code>' + edge.durationMs + 'ms</code>' : ''}
            </div>
          </div>
          <button class="tool-btn" onclick="clearActiveEdge()" style="background: rgba(239, 68, 68, 0.15); color: #f87171; border-color: rgba(239, 68, 68, 0.3);">
            ✕ Tutup Detail Panah
          </button>
        </div>
        <div class="scope-breadcrumbs">
          <span style="color: #64748b; font-size: 0.72rem;">Navigasi Cepat:</span>
          <span class="scope-chip" onclick="setFocusMode(\${edge.from})">
            ⬅️ State \${edge.from}: \${escapeHtml((fromState?.title || fromState?.routeTemplate || '').slice(0, 20))}
          </span>
          <span style="color: #f59e0b; font-weight: bold;">━━➔</span>
          <span class="scope-chip" onclick="setFocusMode(\${edge.to})">
            ➡️ State \${edge.to}: \${escapeHtml((toState?.title || toState?.routeTemplate || '').slice(0, 20))}
          </span>
        </div>
      \`;

      // Filter HTTP requests triggered during this transition
      const relatedRequests = allRunRequests.filter(r => edge.transitionId && r.transitionId === edge.transitionId);

      switchTab('elements');
      const tbody = document.getElementById('elements-tbody');

      let requestsHtml = '';
      if (relatedRequests.length > 0) {
        requestsHtml = \`
          <div style="margin-top: 14px;">
            <div style="font-weight: 700; color: #38bdf8; font-size: 0.8rem; margin-bottom: 8px;">
              🌐 HTTP Requests Terkait Transisi Ini (\${relatedRequests.length})
            </div>
            <div style="display: flex; flex-direction: column; gap: 8px;">
              \${relatedRequests.map(r => {
                const mClass = 'm-' + r.method.toLowerCase();
                const sClass = r.status && r.status < 300 ? 's-2xx' : (r.status && r.status < 400 ? 's-3xx' : 's-4xx');
                return \`
                  <div style="background: #030712; border: 1px solid #1f2937; border-radius: 6px; padding: 10px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                      <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="badge-method \${mClass}">\${escapeHtml(r.method)}</span>
                        <span class="badge-status \${sClass}">\${r.status || 'N/A'}</span>
                        <code style="color: #fff; font-size: 0.78rem;">\${escapeHtml(r.url)}</code>
                      </div>
                      <div style="display: flex; gap: 6px;">
                        <button class="copy-btn" onclick="copyReqCurl(\${r.id})">cURL</button>
                        <button class="copy-btn" onclick="copyReqPwApi(\${r.id})">Playwright API</button>
                      </div>
                    </div>
                    <div style="font-size: 0.72rem; color: #9ca3af; margin-top: 4px; display: flex; gap: 12px;">
                      <span>Resource: <strong>\${escapeHtml(r.resourceType)}</strong></span>
                      <span>Latency: <strong style="color: #38bdf8;">\${r.durationMs !== null ? r.durationMs + ' ms' : 'N/A'}</strong></span>
                      <span>Auth Header: <strong style="color: \${r.hasAuthHeader ? '#10b981' : '#64748b'};">\${r.hasAuthHeader ? 'Yes' : 'No'}</strong></span>
                    </div>
                  </div>
                \`;
              }).join('')}
            </div>
          </div>
        \`;
      } else {
        requestsHtml = \`
          <div style="margin-top: 14px; background: rgba(31, 41, 55, 0.4); border: 1px dashed #374151; border-radius: 6px; padding: 12px; font-size: 0.75rem; color: #9ca3af; text-align: center;">
            ℹ️ Transisi DOM Client-side murni (tidak ada request jaringan HTTP eksternal yang tercatat pada aksi ini).
          </div>
        \`;
      }

      tbody.innerHTML = \`
        <tr>
          <td colspan="5" style="padding: 16px;">
            <div style="background: #090d16; border: 1px solid #1f2937; border-radius: 8px; padding: 16px;">
              <h4 style="color: #fff; font-size: 0.9rem; font-weight: 700; margin-bottom: 12px; display: flex; align-items: center; gap: 8px;">
                <span>🎯 Informasi Transisi Alur (Edge Detail)</span>
                <span class="badge" style="background: rgba(245, 158, 11, 0.2); color: #f59e0b;">State \${edge.from} ➔ State \${edge.to}</span>
              </h4>
              <table style="width: 100%; border-collapse: collapse; font-size: 0.78rem;">
                <tr><td style="color: #9ca3af; width: 140px; padding: 6px 0; border-bottom: 1px solid #1f2937;">Trigger Element</td><td style="color: #fff; font-weight: 600; padding: 6px 0; border-bottom: 1px solid #1f2937;">\${escapeHtml(edge.elName)}</td></tr>
                <tr><td style="color: #9ca3af; padding: 6px 0; border-bottom: 1px solid #1f2937;">Action & Outcome</td><td style="color: #38bdf8; font-family: monospace; padding: 6px 0; border-bottom: 1px solid #1f2937;">\${escapeHtml(edge.action)} ➔ \${escapeHtml(edge.outcome)} \${edge.outcomeDetail ? '(' + escapeHtml(edge.outcomeDetail) + ')' : ''}</td></tr>
                <tr><td style="color: #9ca3af; padding: 6px 0; border-bottom: 1px solid #1f2937;">URL Before</td><td style="color: #94a3b8; font-family: monospace; word-break: break-all; padding: 6px 0; border-bottom: 1px solid #1f2937;">\${escapeHtml(edge.urlBefore || 'N/A')}</td></tr>
                <tr><td style="color: #9ca3af; padding: 6px 0; border-bottom: 1px solid #1f2937;">URL After</td><td style="color: #34d399; font-family: monospace; word-break: break-all; padding: 6px 0; border-bottom: 1px solid #1f2937;">\${escapeHtml(edge.urlAfter || 'N/A')}</td></tr>
                <tr><td style="color: #9ca3af; padding: 6px 0; border-bottom: 1px solid #1f2937;">HTTP Status</td><td style="color: #fff; padding: 6px 0; border-bottom: 1px solid #1f2937;">\${edge.httpStatus ? edge.httpStatus : 'Client-side'}</td></tr>
                <tr><td style="color: #9ca3af; padding: 6px 0;">Latency Transisi</td><td style="color: #38bdf8; padding: 6px 0;">\${edge.durationMs !== null && edge.durationMs !== undefined ? edge.durationMs + ' ms' : 'N/A'}</td></tr>
              </table>

              \${requestsHtml}

              <div style="margin-top: 16px; display: flex; gap: 8px;">
                <button class="tool-btn" onclick="setFocusMode(\${edge.from})">⬅️ Focus State Asal (S\${edge.from})</button>
                <button class="tool-btn" onclick="setFocusMode(\${edge.to})">➡️ Focus State Tujuan (S\${edge.to})</button>
                <button class="tool-btn" onclick="clearActiveEdge()" style="margin-left: auto;">✕ Kembali ke Daftar Elemen</button>
              </div>
            </div>
          </td>
        </tr>
      \`;

      document.getElementById('count-elements').textContent = '1 Transisi';
    }

    function clearActiveEdge() {
      activeEdge = null;
      renderCanvas();
      renderInspector();
    }

    function openLegendModal() {
      document.getElementById('legend-modal').style.display = 'flex';
    }

    function closeLegendModal(event) {
      if (!event || event.target.id === 'legend-modal' || event.target.classList.contains('close-btn') || event.target.tagName === 'BUTTON') {
        document.getElementById('legend-modal').style.display = 'none';
      }
    }

    container.addEventListener('wheel', e => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.15 : 0.85;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = screenToWorld(sx, sy);

      camera.zoom = Math.max(0.2, Math.min(3, camera.zoom * zoomFactor));

      const after = screenToWorld(sx, sy);
      camera.x += (before.x - after.x);
      camera.y += (before.y - after.y);
      renderCanvas();
    }, { passive: false });

    // Focus Mode Logic
    function setFocusMode(stateId) {
      activeStateId = stateId;
      activeEdge = null;
      isFocusMode = true;
      document.getElementById('focus-indicator').style.display = 'inline-block';
      document.getElementById('btn-toggle-focus').classList.add('active');

      const node = graphNodes.find(n => n.id === stateId);
      if (node) {
        targetCamera = { x: node.x, y: node.y, zoom: 1.25 };
      }
      renderCanvas();
      renderInspector();
    }

    function toggleCurrentFocus() {
      activeEdge = null;
      if (isFocusMode) {
        isFocusMode = false;
        document.getElementById('focus-indicator').style.display = 'none';
        document.getElementById('btn-toggle-focus').classList.remove('active');
        renderCanvas();
      } else if (activeStateId) {
        setFocusMode(activeStateId);
      }
    }

    // ==========================================
    // INSPECTOR PANEL & 5 MINI TABS LOGIC
    // ==========================================
    function switchTab(tab) {
      currentTab = tab;
      document.querySelectorAll('.it-tab').forEach(b => b.classList.remove('active'));
      const activeBtn = document.getElementById('tab-btn-' + tab);
      if (activeBtn) activeBtn.classList.add('active');

      document.getElementById('tab-elements').style.display = tab === 'elements' ? 'block' : 'none';
      document.getElementById('tab-gherkin').style.display = tab === 'gherkin' ? 'block' : 'none';
      document.getElementById('tab-api').style.display = tab === 'api' ? 'block' : 'none';
      document.getElementById('tab-headers').style.display = tab === 'headers' ? 'block' : 'none';
      document.getElementById('tab-issues').style.display = tab === 'issues' ? 'block' : 'none';
    }

    function handleElementSearch() {
      elSearchQuery = document.getElementById('el-search').value.toLowerCase();
      renderAutomationTable();
    }

    function escapeHtml(text) {
      if (!text) return '';
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function copySnippet(text, label = 'Snippet') {
      navigator.clipboard.writeText(text).then(() => {
        alert(label + ' berhasil disalin ke clipboard!');
      });
    }

    function copyGherkin(stateId, scenarioIndex) {
      const state = statesData.find(s => s.id === stateId);
      if (state && state.testScenarios && state.testScenarios[scenarioIndex]) {
        copySnippet(generateGherkinSnippet(state.testScenarios[scenarioIndex]), 'Gherkin BDD Scenario');
      }
    }

    function copyGherkinByTransitionId(transitionId) {
      const allSc = getAllRunScenarios();
      const sc = allSc.find(s => s.transitionId === transitionId);
      if (sc) {
        copySnippet(generateGherkinSnippet(sc), 'Gherkin BDD Scenario');
      }
    }

    function copyPwSnippet(elId) {
      const state = statesData.find(s => s.id === activeStateId);
      const el = state?.elements?.find(e => e.id === elId);
      if (el && el.pwSnippet) {
        copySnippet(el.pwSnippet, 'Playwright Snippet');
      }
    }

    function copyReqCurl(reqId) {
      const req = allRunRequests.find(r => r.id === reqId);
      if (req && req.curlSnippet) {
        copySnippet(req.curlSnippet, 'cURL Command');
      }
    }

    function copyReqPwApi(reqId) {
      const req = allRunRequests.find(r => r.id === reqId);
      if (req && req.pwApiSnippet) {
        copySnippet(req.pwApiSnippet, 'Playwright API Test');
      }
    }

    function renderInspector() {
      const state = statesData.find(s => s.id === activeStateId);
      if (!state) return;

      document.getElementById('count-elements').textContent = state.elements.length;
      document.getElementById('count-gherkin').textContent = gherkinScope === 'all'
        ? getAllRunScenarios().length
        : (state.testScenarios ? state.testScenarios.length : 0);
      document.getElementById('count-api').textContent = allEndpointsData.length;
      document.getElementById('count-headers').textContent = (state.requests || []).length;
      document.getElementById('count-issues').textContent = state.issues ? state.issues.length : 0;

      const banner = document.getElementById('scope-banner');

      // P3.4: Resolve target state's semantic name for chips
      const resolveStateName = (stateId) => {
        const s = statesData.find(st => st.id === stateId);
        return s ? (s.semanticPageName || s.title || ('State ' + stateId)) : ('State ' + stateId);
      };

      const incomingChips = (state.incoming || []).map(inc => {
        const pageName = resolveStateName(inc.fromStateId);
        const countBadge = inc.count > 1 ? \` <span style="background:#1e40af;color:#93c5fd;border-radius:10px;padding:0 5px;font-size:0.65rem;">x\${inc.count}</span>\` : '';
        return \`<span class="scope-chip" onclick="setFocusMode(\${inc.fromStateId})" title="From: \${escapeHtml(pageName)}">
          ⬅️ \${escapeHtml(pageName.slice(0, 22))}\${countBadge}
        </span>\`;
      }).join('');

      const outgoingChips = (state.outgoing || []).map(out => {
        const pageName = resolveStateName(out.toStateId);
        const countBadge = out.count > 1 ? \` <span style="background:#064e3b;color:#6ee7b7;border-radius:10px;padding:0 5px;font-size:0.65rem;">x\${out.count}</span>\` : '';
        return \`<span class="scope-chip" onclick="setFocusMode(\${out.toStateId})" title="To: \${escapeHtml(pageName)}">
          ➡️ \${escapeHtml(pageName.slice(0, 22))}\${countBadge}
        </span>\`;
      }).join('');

      const stateAliases = (allAliasesData || []).filter(a => a.canonical_state_id === state.id);
      const aliasInfo = stateAliases.length > 0
        ? \` | <span style="color:#a78bfa;">Aliases: \${stateAliases.map(a => escapeHtml(a.alias_key)).join(', ')}</span>\`
        : '';
      const mismatchBadge = state.mismatchCount > 0
        ? \` <span class="badge" style="background:rgba(239, 68, 68, 0.2);color:#f87171;border:1px solid rgba(239, 68, 68, 0.4);">⚠️ \${state.mismatchCount} Mismatches</span>\`
        : '';
      const identityWeakBadge = state.identityWeak
        ? \` <span class="badge" style="background:rgba(245, 158, 11, 0.2);color:#fbbf24;border:1px solid rgba(245, 158, 11, 0.4);">⚠️ Weak Identity</span>\`
        : '';

      banner.innerHTML = \`
        <div class="scope-title-row">
          <div>
            <div class="scope-title">\${escapeHtml(state.semanticPageName || state.title)} <span style="color:#64748b;font-size:0.8rem;font-weight:400;">· State \${state.id}</span>\${mismatchBadge}\${identityWeakBadge}</div>
            <div class="scope-meta">
              Route: <code style="color: #38bdf8;">\${escapeHtml(state.routeTemplate)}</code> |
              URL: <a href="\${state.urlRaw}" target="_blank">\${escapeHtml(state.urlRaw)}</a> |
              Depth: \${state.depth} |
              <span style="color:#38bdf8;">Visited: \${state.obsCount || 1}x</span>\${aliasInfo}
            </div>
          </div>
          <span class="badge badge-flow">\${state.elements.length} Elements</span>
        </div>
        <div class="scope-breadcrumbs">
          <span style="color: #64748b; font-size: 0.72rem; flex-shrink:0;">Connections:</span>
          \${incomingChips || '<span style="color: #64748b; font-size: 0.72rem;">(Entry State)</span>'}
          <span style="color: #f59e0b; font-weight: bold; flex-shrink:0;">➔ [Current] ➔</span>
          \${outgoingChips || '<span style="color: #64748b; font-size: 0.72rem;">(Terminal Leaf)</span>'}
        </div>
      \`;

      renderAutomationTable();
      renderGherkin();
      renderApiEndpoints();
      renderHeadersSecurity();
      renderIssues();
    }

    // Mini Tab 1: Interactive Elements
    function renderAutomationTable() {
      const state = statesData.find(s => s.id === activeStateId);
      if (!state) return;

      const testidCount = state.elements.filter(el => el.bestLocator && el.bestLocator.strategy === 'testid').length;
      const fragileCount = state.elements.filter(el => el.bestLocator && (el.bestLocator.strategy === 'css' || el.bestLocator.strategy === 'xpath')).length;
      const testidCoverage = state.elements.length > 0 ? Math.round((testidCount / state.elements.length) * 100) : 0;

      const tb = document.getElementById('testability-badge');
      if (tb) {
        tb.innerHTML = \`
          <div style="display:inline-flex; align-items:center; gap:6px; font-size:0.72rem;">
            <span class="badge" style="background:rgba(56, 189, 248, 0.15); color:#38bdf8; border:1px solid rgba(56, 189, 248, 0.3);">
              🎯 \${testidCoverage}% TestId Coverage (\${testidCount}/\${state.elements.length})
            </span>
            <span class="badge" style="background:\${fragileCount > 0 ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)'}; color:\${fragileCount > 0 ? '#fbbf24' : '#34d399'}; border:1px solid \${fragileCount > 0 ? 'rgba(245, 158, 11, 0.3)' : 'rgba(16, 185, 129, 0.3)'};">
              \${fragileCount > 0 ? '⚠️ ' + fragileCount + ' Fragile Selectors' : '✓ 0 Fragile Selectors'}
            </span>
          </div>
        \`;
      }

      const filtered = state.elements.filter(el => {
        if (!elSearchQuery) return true;
        const text = [el.text, el.className, el.placeholder, el.tag, el.pwSnippet].join(' ').toLowerCase();
        return text.includes(elSearchQuery);
      });

      const tbody = document.getElementById('elements-tbody');
      if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: #9ca3af; padding: 20px;">No elements match search.</td></tr>';
        return;
      }

      tbody.innerHTML = filtered.map(el => {
        let destBadge = el.isDestructive ? '<span class="badge badge-dest">Blocked: Destructive</span>' : '';
        let targetBadge = '<span style="color: #64748b;">Inline / State unchanged</span>';
        if (el.target) {
          targetBadge = \`
            <span class="badge badge-flow" style="cursor: pointer;" onclick="setFocusMode(\${el.target.toStateId})">
              ➔ S\${el.target.toStateId}
            </span>
            <div style="font-size: 0.7rem; color: #9ca3af; margin-top: 2px;">\${el.target.action} (\${el.target.outcome})</div>
          \`;
        }

        let locatorsList = '';
        if (el.locators && el.locators.length > 1) {
          locatorsList = \`
            <details>
              <summary>View all \${el.locators.length} ranked selectors</summary>
              <div class="loc-list">
                \${el.locators.map(loc => \`
                  <div class="loc-item">
                    <span class="loc-strat">\${loc.strategy}</span>
                    <span class="loc-expr" title="\${escapeHtml(loc.expression)}">\${escapeHtml(loc.expression)}</span>
                    <span style="color: #34d399;">\${loc.stability_score}</span>
                  </div>
                \`).join('')}
              </div>
            </details>
          \`;
        }

        return \`
          <tr>
            <td><span class="btn-seq">n(\${el.index})</span></td>
            <td>
              <!-- P3.3: Human-first layout: label on top, tag badge below -->
              <div style="font-weight: 600; color: #fff; font-size: 0.92rem; margin-bottom: 3px;">\${escapeHtml(el.text || el.accessibleName || el.placeholder || '(no label)')}</div>
              <div style="display:flex; align-items:center; gap:5px;">
                <span class="tag-badge" style="margin:0;">&lt;\${el.tag}&gt;</span>
                \${el.role ? \`<span style="color:#94a3b8;font-size:0.7rem;">role="\${escapeHtml(el.role)}"</span>\` : ''}
                \${el.inputType ? \`<span style="color:#64748b;font-size:0.7rem;">type="\${escapeHtml(el.inputType)}"</span>\` : ''}
              </div>
              \${destBadge}
            </td>
            <td>
              \${el.className ? \`<div class="attr-row"><span class="attr-name">class:</span> <span class="attr-val">\${escapeHtml(el.className)}</span></div>\` : ''}
              \${el.placeholder ? \`<div class="attr-row"><span class="attr-name">placeholder:</span> <span class="attr-val">\${escapeHtml(el.placeholder)}</span></div>\` : ''}
              \${el.idAttr ? \`<div class="attr-row"><span class="attr-name">id:</span> <span class="attr-val">\${escapeHtml(el.idAttr)}</span></div>\` : ''}
              \${el.nameAttr ? \`<div class="attr-row"><span class="attr-name">name:</span> <span class="attr-val">\${escapeHtml(el.nameAttr)}</span></div>\` : ''}
              \${!el.className && !el.placeholder && !el.idAttr && !el.nameAttr ? '<span style="color: #64748b;">None</span>' : ''}
            </td>
            <td>
              \${el.pwSnippet ? \`
                <div class="code-box">
                  <code>\${escapeHtml(el.pwSnippet)}</code>
                  <button class="copy-btn" onclick="copyPwSnippet(\${el.id})">Copy</button>
                </div>
              \` : '<span style="color: #64748b;">No locator</span>'}
              \${locatorsList}
            </td>
            <td>\${targetBadge}</td>
          </tr>
        \`;
      }).join('');
    }

    function getAllRunScenarios() {
      const list = [];
      const seen = new Set();
      statesData.forEach(s => {
        (s.testScenarios || []).forEach(sc => {
          const key = sc.transitionId ? 'tid_' + sc.transitionId : (sc.fromStateId + '->' + sc.toStateId + ':' + sc.action);
          if (!seen.has(key)) {
            seen.add(key);
            list.push(sc);
          }
        });
      });
      return list;
    }

    function generateGherkinSnippet(sc) {
      if (!sc) return '';
      if (sc.gherkin && sc.gherkin.trim().length > 0) return sc.gherkin;
      const targetName = sc.targetPageName || ('State ' + sc.toStateId);
      const fromName = sc.fromStateTitle || ('State ' + sc.fromStateId);
      const action = sc.action || 'click';
      const trigger = sc.triggerText || 'interactive element';
      const targetUrl = sc.targetUrl ? (' (' + sc.targetUrl + ')') : '';

      return '@automated\\n' +
        'Feature: Transition from ' + fromName + ' to ' + targetName + '\\n' +
        '  As a user interacting with the application\\n' +
        '  I want to transition from ' + fromName + ' to ' + targetName + '\\n' +
        '  So that I can access the expected workflow\\n\\n' +
        '  Scenario: ' + (sc.title || ('User performs ' + action + ' on ' + trigger)) + '\\n' +
        '    Given the user is on the "' + fromName + '" page\\n' +
        '    When the user interacts with "' + trigger + '" via ' + action + '\\n' +
        '    Then the user should transition to "' + targetName + '"' + targetUrl + '\\n';
    }

    function openGherkinModal(transitionId) {
      const allSc = getAllRunScenarios();
      const sc = allSc.find(s => s.transitionId === transitionId);
      if (!sc) return;
      const snippet = generateGherkinSnippet(sc);
      const modal = document.getElementById('gherkin-view-modal');
      const titleEl = document.getElementById('gherkin-modal-title');
      const codeEl = document.getElementById('gherkin-modal-code');
      const copyBtn = document.getElementById('btn-copy-modal-gherkin');
      if (titleEl) titleEl.textContent = '🥒 ' + (sc.title || 'BDD Scenario Detail');
      if (codeEl) codeEl.textContent = snippet;
      if (copyBtn) copyBtn.onclick = () => copySnippet(snippet, 'Gherkin BDD Scenario');
      if (modal) modal.style.display = 'flex';
    }

    function closeGherkinModal() {
      const modal = document.getElementById('gherkin-view-modal');
      if (modal) modal.style.display = 'none';
    }

    function setGherkinScope(scope) {
      gherkinScope = scope;
      const countEl = document.getElementById('count-gherkin');
      if (countEl) {
        const state = statesData.find(s => s.id === activeStateId);
        countEl.textContent = gherkinScope === 'all'
          ? getAllRunScenarios().length
          : (state?.testScenarios ? state.testScenarios.length : 0);
      }
      renderGherkin();
    }

    function handleBddSearch(query) {
      gherkinSearch = (query || '').toLowerCase().trim();
      renderGherkin();
    }

    function setGherkinFilter(filter) {
      gherkinFilter = filter;
      renderGherkin();
    }

    function updateScenarioStatus(transitionId, newStatus) {
      // 1. Update in statesData memory
      statesData.forEach(s => {
        (s.testScenarios || []).forEach(sc => {
          if (sc.transitionId === transitionId) {
            sc.reviewStatus = newStatus;
          }
        });
      });
      // 2. Persist to localStorage for offline viewing
      try {
        localStorage.setItem('appmap_review_' + transitionId, newStatus);
      } catch (e) {}
      // 3. Persist to server if active (appmap serve)
      fetch('/api/transitions/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transitionId, reviewStatus: newStatus }),
      }).catch(() => {});
      // 4. Re-render
      renderGherkin();
    }

    function approveAllVisibleScenarios() {
      const state = statesData.find(s => s.id === activeStateId);
      const baseScenarios = gherkinScope === 'all'
        ? getAllRunScenarios()
        : (state?.testScenarios || []);

      const targetScenarios = baseScenarios.filter(sc => {
        if (gherkinFilter === 'synthetic') {
          return Boolean(sc.isSynthetic || sc.scenarioKey?.startsWith('synthetic:')) && sc.reviewStatus !== 'approved';
        } else if (gherkinFilter === 'draft') {
          return (!sc.reviewStatus || sc.reviewStatus === 'draft');
        } else if (gherkinFilter === 'has_changed') {
          return (sc.reviewStatus === 'has_changed' || sc.reviewStatus === 'needs_review');
        }
        return sc.reviewStatus !== 'approved';
      });

      targetScenarios.forEach(sc => {
        if (sc.transitionId) {
          updateScenarioStatus(sc.transitionId, 'approved');
        }
      });
    }

    // Mini Tab 2: Gherkin BDD Scenarios Generator with Approval Gate & Matrix Table
    function renderGherkin() {
      const container = document.getElementById('gherkin-container');
      if (!container) return;

      const state = statesData.find(s => s.id === activeStateId);
      const allRunList = getAllRunScenarios();
      const currentList = state?.testScenarios || [];

      const baseList = gherkinScope === 'all' ? allRunList : currentList;

      // Filter by Search Query
      const searchedList = baseList.filter(sc => {
        if (!gherkinSearch) return true;
        const q = gherkinSearch;
        const hay = [
          sc.title,
          sc.fromStateTitle,
          sc.targetPageName,
          sc.action,
          sc.triggerText,
          sc.scenarioKey,
          sc.targetUrl,
          'S' + sc.fromStateId,
          'S' + sc.toStateId,
        ].join(' ').toLowerCase();
        return hay.includes(q);
      });

      const countAll = searchedList.length;
      const countApproved = searchedList.filter(sc => sc.reviewStatus === 'approved').length;
      const countDraft = searchedList.filter(sc => !sc.reviewStatus || sc.reviewStatus === 'draft').length;
      const countChanged = searchedList.filter(sc => sc.reviewStatus === 'has_changed' || sc.reviewStatus === 'needs_review').length;
      const countRejected = searchedList.filter(sc => sc.reviewStatus === 'rejected').length;
      const countSynthetic = searchedList.filter(sc => Boolean(sc.isSynthetic || sc.scenarioKey?.startsWith('synthetic:'))).length;

      const filtered = gherkinFilter === 'all'
        ? searchedList
        : (gherkinFilter === 'synthetic'
            ? searchedList.filter(sc => Boolean(sc.isSynthetic || sc.scenarioKey?.startsWith('synthetic:')))
            : (gherkinFilter === 'has_changed'
                ? searchedList.filter(sc => sc.reviewStatus === 'has_changed' || sc.reviewStatus === 'needs_review')
                : (gherkinFilter === 'draft'
                    ? searchedList.filter(sc => !sc.reviewStatus || sc.reviewStatus === 'draft')
                    : searchedList.filter(sc => sc.reviewStatus === gherkinFilter))));

      const scopeBar = \`
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:10px;">
          <div>
            <div style="display:flex; align-items:center; gap:8px;">
              <h3 style="font-size: 0.98rem; font-weight: 700; color: #fff;">🥒 User Journey BDD Scenarios (Matrix Table)</h3>
              <span class="badge" style="background:rgba(56, 189, 248, 0.15); color:#38bdf8; border:1px solid rgba(56, 189, 248, 0.3); font-size:0.7rem;">
                \${filtered.length} Displayed
              </span>
            </div>
            <div style="font-size: 0.74rem; color: var(--text-muted); margin-top:2px;">
              Matriks BDD Skenario terpusat dengan Approval Gate. Skenario berstatus <strong>Approved</strong> otomatis diekspor ke test suite Playwright.
            </div>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <div style="background:var(--card-bg); border:1px solid var(--border); border-radius:6px; padding:2px; display:inline-flex; gap:2px;">
              <button class="tool-btn" id="scope-btn-all" style="padding:4px 9px; font-size:0.73rem; \${gherkinScope === 'all' ? 'background:#2563eb; color:#fff; font-weight:700; border-color:#3b82f6;' : 'background:transparent; color:#9ca3af; border:none;'}" onclick="setGherkinScope('all')">
                🌐 All Run Scenarios (\${allRunList.length})
              </button>
              <button class="tool-btn" id="scope-btn-current" style="padding:4px 9px; font-size:0.73rem; \${gherkinScope === 'current' ? 'background:#2563eb; color:#fff; font-weight:700; border-color:#3b82f6;' : 'background:transparent; color:#9ca3af; border:none;'}" onclick="setGherkinScope('current')">
                🎯 Current State S\${activeStateId} (\${currentList.length})
              </button>
            </div>
          </div>
        </div>
      \`;

      const searchAndFilterBar = \`
        <div style="display:flex; gap:8px; margin-bottom:12px; align-items:center; flex-wrap:wrap;">
          <div style="position:relative; flex:1; min-width:220px;">
            <input type="text" id="bdd-search" class="form-input" placeholder="🔍 Cari skenario (halaman tujuan, source, trigger, action)..." value="\${escapeHtml(gherkinSearch)}" oninput="handleBddSearch(this.value)" style="padding:6px 10px; font-size:0.76rem; width:100%;">
          </div>
          <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
            <button class="filter-pill \${gherkinFilter === 'all' ? 'active' : ''}" onclick="setGherkinFilter('all')">
              All (\${countAll})
            </button>
            <button class="filter-pill \${gherkinFilter === 'approved' ? 'active' : ''}" onclick="setGherkinFilter('approved')">
              ✓ Approved (\${countApproved})
            </button>
            <button class="filter-pill \${gherkinFilter === 'draft' ? 'active' : ''}" onclick="setGherkinFilter('draft')">
              Draft (\${countDraft})
            </button>
            <button class="filter-pill \${gherkinFilter === 'has_changed' ? 'active' : ''}" onclick="setGherkinFilter('has_changed')">
              🔄 Has Changed (\${countChanged})
            </button>
            <button class="filter-pill \${gherkinFilter === 'rejected' ? 'active' : ''}" onclick="setGherkinFilter('rejected')">
              ✗ Rejected (\${countRejected})
            </button>
            \${countSynthetic > 0 ? \`
              <button class="filter-pill \${gherkinFilter === 'synthetic' ? 'active' : ''}" style="\${gherkinFilter === 'synthetic' ? 'background:#7c3aed; color:#fff; border-color:#6d28d9;' : 'border-color:rgba(124,58,237,0.4); color:#c4b5fd;'}" onclick="setGherkinFilter('synthetic')">
                🤖 AI Synthetic (\${countSynthetic})
              </button>
            \` : ''}
            \${filtered.some(sc => sc.reviewStatus !== 'approved' && sc.transitionId) ? \`
              <button class="tool-btn" style="margin-left:auto; padding:3px 10px; font-size:0.72rem; background:rgba(16,185,129,0.15); color:#34d399; border-color:rgba(16,185,129,0.4);" onclick="approveAllVisibleScenarios()" title="Approve semua skenario yang sedang tampil">
                ⚡ Approve All (\${filtered.filter(sc => sc.reviewStatus !== 'approved').length})
              </button>
            \` : ''}
          </div>
        </div>
      \`;

      let tableHtml = '';
      if (filtered.length === 0) {
        tableHtml = \`
          <div style="background: rgba(31, 41, 55, 0.4); border: 1px dashed #374151; border-radius: 8px; padding: 28px; text-align: center; color: #9ca3af; font-size: 0.8rem;">
            <div style="font-size:1.6rem; margin-bottom:6px;">🔍</div>
            <div style="font-weight:600; color:#fff;">Tidak ada skenario BDD ditemukan</div>
            <p style="font-size:0.74rem; color:#64748b; margin-top:4px;">
              \${gherkinScope === 'current' ? \`State S\${activeStateId} tidak memiliki skenario keluar (terminal leaf). Ganti ke mode <strong>"All Run Scenarios"</strong> di atas.\` : 'Tidak ada skenario yang cocok dengan kata kunci atau filter status saat ini.'}
            </p>
          </div>
        \`;
      } else {
        const rows = filtered.map(sc => {
          const status = sc.reviewStatus || 'draft';
          let statusBadge = '';
          if (status === 'approved') {
            statusBadge = '<span class="badge-review badge-review-approved" style="font-size:0.68rem; padding:2px 7px;">✓ Approved</span>';
          } else if (status === 'has_changed' || status === 'needs_review') {
            statusBadge = '<span class="badge-review badge-review-has_changed" style="font-size:0.68rem; padding:2px 7px;" title="Langkah berubah sejak approval terakhir">🔄 Changed</span>';
          } else if (status === 'rejected') {
            statusBadge = '<span class="badge-review badge-review-rejected" style="font-size:0.68rem; padding:2px 7px;">✗ Rejected</span>';
          } else {
            statusBadge = '<span class="badge-review badge-review-draft" style="font-size:0.68rem; padding:2px 7px;">Draft</span>';
          }

          const isSynthetic = Boolean(sc.isSynthetic || sc.scenarioKey?.startsWith('synthetic:'));
          const typeBadge = isSynthetic
            ? '<span class="badge" style="background:#581c87; color:#c084fc; border:1px solid #7e22ce; font-size:0.68rem;">🤖 AI</span>'
            : '<span class="badge" style="background:#134e4a; color:#2dd4bf; border:1px solid #0f766e; font-size:0.68rem;">Crawled</span>';

          const countBadge = sc.count > 1
            ? \`<span class="badge" style="background:#374151; color:#9ca3af; font-size:0.65rem; margin-left:4px;">×\${sc.count}</span>\`
            : '';

          const actionBadgeColor = sc.action === 'click' ? '#1e3a5f' : (sc.action === 'fill' ? '#14532d' : '#312e81');
          const actionTextColor = sc.action === 'click' ? '#38bdf8' : (sc.action === 'fill' ? '#4ade80' : '#a5b4fc');

          return \`
            <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.05); transition: background 0.15s;" onmouseover="this.style.background='rgba(255,255,255,0.02)'" onmouseout="this.style.background='transparent'">
              <td style="padding: 10px 8px; vertical-align: middle;">
                <span style="font-family: monospace; font-size: 0.74rem; font-weight: 700; color: #fff;">#\${sc.transitionId || '-'}</span>
                \${sc.scenarioKey ? \`<div style="font-family: monospace; font-size: 0.64rem; color: #64748b; max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="\${escapeHtml(sc.scenarioKey)}">\${escapeHtml(sc.scenarioKey)}</div>\` : ''}
              </td>
              <td style="padding: 10px 8px; vertical-align: middle;">
                \${statusBadge}
              </td>
              <td style="padding: 10px 8px; vertical-align: middle;">
                <span class="scope-chip" style="font-size: 0.72rem; padding: 2px 7px; display: inline-flex; align-items: center; gap: 4px;" onclick="setFocusMode(\${sc.fromStateId})" title="Fokus ke State S\${sc.fromStateId} di canvas">
                  <span>S\${sc.fromStateId}</span>
                  <span style="color: #cbd5e1; font-weight: 500; max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">\${escapeHtml(sc.fromStateTitle)}</span>
                </span>
              </td>
              <td style="padding: 10px 8px; vertical-align: middle;">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <span class="badge" style="background: \${actionBadgeColor}; color: \${actionTextColor}; font-size: 0.68rem; font-weight: 700; text-transform: uppercase;">\${sc.action}</span>
                  <span style="font-weight: 600; color: #fff; font-size: 0.8rem;">\${escapeHtml(sc.triggerText || '(no label)')}</span>
                  \${countBadge}
                </div>
              </td>
              <td style="padding: 10px 8px; vertical-align: middle;">
                <span class="scope-chip" style="font-size: 0.72rem; padding: 2px 7px; display: inline-flex; align-items: center; gap: 4px;" onclick="setFocusMode(\${sc.toStateId})" title="Fokus ke target State S\${sc.toStateId} di canvas">
                  <span style="color: #38bdf8;">➔ S\${sc.toStateId}</span>
                  <span style="color: #cbd5e1; font-weight: 500; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">\${escapeHtml(sc.targetPageName)}</span>
                </span>
                \${sc.targetUrl ? \`<div style="font-size: 0.66rem; color: #64748b; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="\${escapeHtml(sc.targetUrl)}">\${escapeHtml(sc.targetUrl)}</div>\` : ''}
              </td>
              <td style="padding: 10px 8px; vertical-align: middle; text-align: center;">
                \${typeBadge}
              </td>
              <td style="padding: 10px 8px; vertical-align: middle; text-align: right;">
                <div style="display: inline-flex; gap: 4px; align-items: center; justify-content: flex-end;">
                  <button class="tool-btn" style="padding: 3px 8px; font-size: 0.7rem; background: rgba(56, 189, 248, 0.12); color: #38bdf8; border-color: rgba(56, 189, 248, 0.3);" onclick="openGherkinModal(\${sc.transitionId})" title="Lihat kode Gherkin skenario ini">
                    👁️ View
                  </button>
                  <button class="copy-btn" style="padding: 3px 8px; font-size: 0.7rem;" onclick="copyGherkinByTransitionId(\${sc.transitionId})" title="Salin kode Gherkin">
                    📋
                  </button>
                  \${sc.transitionId && sc.reviewStatus !== 'approved' ? \`
                    <button class="review-action-btn approve" style="padding: 3px 7px; font-size: 0.68rem;" onclick="updateScenarioStatus(\${sc.transitionId}, 'approved')" title="Approve scenario">✓</button>
                  \` : ''}
                  \${sc.transitionId && sc.reviewStatus !== 'rejected' ? \`
                    <button class="review-action-btn reject" style="padding: 3px 7px; font-size: 0.68rem;" onclick="updateScenarioStatus(\${sc.transitionId}, 'rejected')" title="Reject scenario">✗</button>
                  \` : ''}
                </div>
              </td>
            </tr>
          \`;
        }).join('');

        tableHtml = \`
          <div class="table-wrapper" style="background: #030712; border: 1px solid var(--border); border-radius: 8px; overflow-x: auto; max-height: calc(100vh - 380px); overflow-y: auto;">
            <table class="data-table" id="bdd-matrix-table" style="width: 100%; border-collapse: collapse; text-align: left;">
              <thead>
                <tr style="background: #0d1424; border-bottom: 1px solid var(--border); color: #94a3b8; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.5px; position: sticky; top: 0; z-index: 5;">
                  <th style="padding: 9px 8px; width: 85px;">ID / Key</th>
                  <th style="padding: 9px 8px; width: 105px;">Status</th>
                  <th style="padding: 9px 8px; width: 170px;">From State</th>
                  <th style="padding: 9px 8px;">Action & Trigger</th>
                  <th style="padding: 9px 8px; width: 190px;">Target Page</th>
                  <th style="padding: 9px 8px; width: 80px; text-align: center;">Type</th>
                  <th style="padding: 9px 8px; width: 180px; text-align: right;">Review & Actions</th>
                </tr>
              </thead>
              <tbody>
                \${rows}
              </tbody>
            </table>
          </div>
        \`;
      }

      container.innerHTML = \`
        \${scopeBar}
        \${searchAndFilterBar}
        \${tableHtml}
      \`;
    }

    let apiFilterMode = 'xhr_only';

    function setApiFilterMode(mode) {
      apiFilterMode = mode;
      renderApiEndpoints();
    }

    // Mini Tab 3: API Endpoints (Discovered & Persisted in DB)
    function renderApiEndpoints() {
      const container = document.getElementById('api-container');
      if (!container) return;

      const isInfra = ep => ep.pathTemplate.includes('/cdn-cgi/') || ep.pathTemplate.includes('/challenge-platform/') || ep.pathTemplate.includes('/beacon') || ep.pathTemplate.includes('/rum');
      const cleanEndpoints = allEndpointsData.filter(ep => !isInfra(ep));
      const filteredEndpoints = apiFilterMode === 'xhr_only'
        ? cleanEndpoints.filter(ep => ep.method !== 'GET' || ep.pathTemplate.startsWith('/api') || ep.pathTemplate.includes('/api/') || ep.pathTemplate.includes('/v1/') || ep.pathTemplate.includes('/v2/'))
        : cleanEndpoints;

      const totalHits = allEndpointsData.reduce((acc, ep) => acc + ep.hitCount, 0);

      const endpointRows = filteredEndpoints.map(ep => {
        const mClass = 'm-' + ep.method.toLowerCase();
        const statusCodesText = Object.entries(ep.statusCodes || {})
          .map(([code, count]) => \`\${code} (\${count}x)\`)
          .join(', ') || '200 OK';

        return \`
          <tr>
            <td><span class="badge-method \${mClass}">\${ep.method}</span></td>
            <td>
              <code style="color: #38bdf8; font-size: 0.78rem;">\${escapeHtml(ep.pathTemplate)}</code>
              <div style="font-size: 0.7rem; color: #64748b;">\${escapeHtml(ep.origin)}</div>
            </td>
            <td><strong style="color: #fff;">\${ep.hitCount}x</strong></td>
            <td><span class="badge-status s-2xx">\${escapeHtml(statusCodesText)}</span></td>
            <td>
              <button class="copy-btn" onclick="switchTab('headers')">Detail Headers ➔</button>
            </td>
          </tr>
        \`;
      }).join('');

      container.innerHTML = \`
        <div style="margin-bottom: 14px;">
          <h3 style="font-size: 0.95rem; font-weight: 700; color: #fff;">🌐 Discovered API Endpoints</h3>
          <div style="background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 6px; padding: 10px 12px; margin-top: 8px; font-size: 0.75rem; color: #cbd5e1;">
            📌 <strong>Lokasi Penyimpanan API:</strong> Seluruh endpoint dan lalu lintas HTTP tersimpan secara persisten di database SQLite (<code>.appmap/appmap.db</code>) pada tabel <code>endpoints</code> dan <code>requests</code>. Data ini siap di-export ke format JSON, Tree, atau LLM Context Pack.
          </div>
        </div>

        <div class="sec-scorecard-grid">
          <div class="sec-card-mini">
            <div class="title">Total Unique Endpoints</div>
            <div class="val" style="color: #38bdf8;">\${allEndpointsData.length}</div>
          </div>
          <div class="sec-card-mini">
            <div class="title">Total API Calls Recorded</div>
            <div class="val" style="color: #10b981;">\${totalRequestsInDb.toLocaleString()}</div>
            <div style="font-size:0.68rem;color:#6b7280;margin-top:2px;">Showing latest \${allRunRequests.length.toLocaleString()} in report</div>
          </div>
          <div class="sec-card-mini">
            <div class="title">Tabel SQLite DB</div>
            <div class="val" style="color: #f59e0b; font-size: 0.82rem; font-family: monospace;">endpoints & requests</div>
          </div>
        </div>

        <div style="display: flex; gap: 8px; margin: 12px 0 8px 0; align-items: center;">
          <span style="font-size: 0.75rem; color: #94a3b8; font-weight: 600;">Filter View:</span>
          <button class="tool-btn" style="font-size: 0.74rem; padding: 4px 10px; background: \${apiFilterMode === 'xhr_only' ? '#2563eb' : '#1e293b'}; color: #fff; border-color: \${apiFilterMode === 'xhr_only' ? '#3b82f6' : '#334155'};" onclick="setApiFilterMode('xhr_only')">⚡ REST / Mutation Only</button>
          <button class="tool-btn" style="font-size: 0.74rem; padding: 4px 10px; background: \${apiFilterMode === 'all' ? '#2563eb' : '#1e293b'}; color: #fff; border-color: \${apiFilterMode === 'all' ? '#3b82f6' : '#334155'};" onclick="setApiFilterMode('all')">🌐 Seluruh Endpoint (\${allEndpointsData.length})</button>
        </div>

        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th style="width: 70px;">Method</th>
                <th>Endpoint Route Template</th>
                <th style="width: 80px;">Hit Count</th>
                <th style="width: 140px;">Status Codes</th>
                <th style="width: 120px;">Aksi</th>
              </tr>
            </thead>
            <tbody>
              \${endpointRows || '<tr><td colspan="5" style="text-align: center; color: #9ca3af; padding: 20px;">Tidak ada endpoint yang cocok dengan filter aktif.</td></tr>'}
            </tbody>
          </table>
        </div>
      \`;
    }

    function toggleSecScope() {
      showAllRequestsScope = !showAllRequestsScope;
      renderHeadersSecurity();
    }

    // Mini Tab 4: Headers & Security Communication
    function renderHeadersSecurity() {
      const state = statesData.find(s => s.id === activeStateId);
      const container = document.getElementById('headers-container');
      if (!container) return;

      const currentRequests = showAllRequestsScope ? allRunRequests : (state?.requests || []);

      // Calculate scorecard stats
      let passCount = 0, warnCount = 0, failCount = 0;
      currentRequests.forEach(r => {
        (r.securityAudit || []).forEach(a => {
          if (a.status === 'pass') passCount++;
          else if (a.status === 'warn') warnCount++;
          else if (a.status === 'fail') failCount++;
        });
      });

      const scopeBtnText = showAllRequestsScope
        ? 'Scope: Seluruh Run (' + totalRequestsInDb.toLocaleString() + ' request, showing ' + allRunRequests.length + ') [Klik untuk State Scope]'
        : 'Scope: State S' + (state?.id || '') + ' (' + (state?.requests?.length || 0) + ' request) [Klik untuk All Scope]';

      let requestsHtml = '';
      if (currentRequests.length === 0) {
        requestsHtml = \`
          <div style="text-align: center; color: #9ca3af; padding: 28px; background: #090d16; border: 1px solid var(--border); border-radius: 8px;">
            Belum ada HTTP request terekam khusus pada state ini.<br>
            <button class="tool-btn" style="margin-top: 10px;" onclick="toggleSecScope()">Tampilkan Seluruh Request pada Run Ini (\${totalRequestsInDb.toLocaleString()})</button>
          </div>
        \`;
      } else {
        requestsHtml = currentRequests.map(r => {
          const mClass = 'm-' + r.method.toLowerCase();
          const sClass = r.status && r.status < 300 ? 's-2xx' : (r.status && r.status < 400 ? 's-3xx' : (r.status && r.status < 500 ? 's-4xx' : 's-5xx'));

          // Security audit items list
          let auditBadges = (r.securityAudit || []).map(a => {
            const icon = a.status === 'pass' ? '✅' : (a.status === 'warning' ? '⚠️' : '❌');
            const color = a.status === 'pass' ? '#10b981' : (a.status === 'warning' ? '#f59e0b' : '#ef4444');
            return \`
              <div style="margin-top: 4px; font-size: 0.74rem; display: flex; align-items: flex-start; gap: 6px;">
                <span>\${icon}</span>
                <div>
                  <span style="font-weight: 600; color: \${color};">\${escapeHtml(a.name || a.header)}:</span>
                  <span style="color: #cbd5e1;">\${escapeHtml(a.detail || a.message || '')}</span>
                  \${a.recommendation ? \`<div style="font-size: 0.7rem; color: #94a3b8; font-style: italic;">Saran: \${escapeHtml(a.recommendation)}</div>\` : ''}
                </div>
              </div>
            \`;
          }).join('');

          // Request headers table
          const reqHeaderRows = Object.entries(r.requestHeaders || {}).map(([k, v]) => \`
            <tr><td class="h-key">\${escapeHtml(k)}</td><td class="h-val">\${escapeHtml(v)}</td></tr>
          \`).join('');

          // Response headers table
          const resHeaderRows = Object.entries(r.responseHeaders || {}).map(([k, v]) => \`
            <tr><td class="h-key">\${escapeHtml(k)}</td><td class="h-val">\${escapeHtml(v)}</td></tr>
          \`).join('');

          return \`
            <div class="req-card">
              <div class="req-header">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <span class="badge-method \${mClass}">\${r.method}</span>
                  <span class="badge-status \${sClass}">\${r.status || 'N/A'}</span>
                  <span style="font-weight: 600; color: #fff; font-size: 0.82rem; font-family: monospace; word-break: break-all;">
                    \${escapeHtml(r.url)}
                  </span>
                </div>
                <div style="display: flex; gap: 6px;">
                  <button class="copy-btn" onclick="copyReqCurl(\${r.id})">cURL</button>
                  <button class="copy-btn" onclick="copyReqPwApi(\${r.id})">Playwright API</button>
                </div>
              </div>

              <div style="font-size: 0.74rem; color: var(--text-muted); margin-bottom: 8px; display: flex; gap: 12px;">
                <span>Type: <strong style="color: #fff;">\${escapeHtml(r.resourceType)}</strong></span>
                <span>Latency: <strong style="color: #38bdf8;">\${r.durationMs !== null ? r.durationMs + ' ms' : 'N/A'}</strong></span>
                <span>Auth Header: <strong style="color: \${r.hasAuthHeader ? '#10b981' : '#64748b'};">\${r.hasAuthHeader ? 'Yes' : 'No'}</strong></span>
              </div>

              \${auditBadges ? \`
                <div style="background: #030712; border: 1px solid #1f2937; border-radius: 6px; padding: 8px 10px; margin-bottom: 8px;">
                  <div style="font-size: 0.75rem; font-weight: 700; color: #38bdf8;">Evaluasi Header Keamanan:</div>
                  \${auditBadges}
                </div>
              \` : ''}

              <details>
                <summary style="font-size: 0.75rem; font-weight: 600; color: #38bdf8;">Lihat Detail Headers (Request & Response)</summary>
                <div style="margin-top: 8px;">
                  <div style="font-size: 0.72rem; color: #9ca3af; font-weight: 700; margin-bottom: 2px;">Request Headers:</div>
                  <table class="headers-table">
                    \${reqHeaderRows || '<tr><td colspan="2" style="color: #64748b; padding: 6px;">Tidak ada header request khusus</td></tr>'}
                  </table>
                  
                  <div style="font-size: 0.72rem; color: #9ca3af; font-weight: 700; margin-top: 8px; margin-bottom: 2px;">Response Headers:</div>
                  <table class="headers-table">
                    \${resHeaderRows || '<tr><td colspan="2" style="color: #64748b; padding: 6px;">Tidak ada response header</td></tr>'}
                  </table>
                </div>
              </details>
            </div>
          \`;
        }).join('');
      }

      container.innerHTML = \`
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px;">
          <div>
            <h3 style="font-size: 0.95rem; font-weight: 700; color: #fff;">🛡️ Headers & Security Communication</h3>
            <span style="font-size: 0.75rem; color: var(--text-muted);">Detail komunikasi headers browser-server, checklist keamanan, dan API test generation.</span>
          </div>
          <button class="tool-btn" onclick="toggleSecScope()" style="font-size: 0.75rem;">\${scopeBtnText}</button>
        </div>

        <div class="sec-scorecard-grid">
          <div class="sec-card-mini">
            <div class="title">Total Requests</div>
            <div class="val" style="color: #38bdf8;">\${currentRequests.length}</div>
          </div>
          <div class="sec-card-mini">
            <div class="title">Security Passed</div>
            <div class="val" style="color: #10b981;">\${passCount}</div>
          </div>
          <div class="sec-card-mini">
            <div class="title">Warnings</div>
            <div class="val" style="color: #f59e0b;">\${warnCount}</div>
          </div>
          <div class="sec-card-mini">
            <div class="title">Missing / Failed</div>
            <div class="val" style="color: #ef4444;">\${failCount}</div>
          </div>
        </div>

        <div>
          \${requestsHtml}
        </div>
      \`;
    }

    // Mini Tab 5: Issues & Health
    function renderIssues() {
      const state = statesData.find(s => s.id === activeStateId);
      const container = document.getElementById('issues-container');
      if (!state || !state.issues || state.issues.length === 0) {
        container.innerHTML = \`
          <div style="background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 8px; padding: 20px; text-align: center;">
            <div style="font-size: 1.4rem; margin-bottom: 6px;">✅</div>
            <div style="font-weight: 600; color: #10b981;">No Errors Recorded for this State</div>
            <p style="font-size: 0.78rem; color: #9ca3af; margin-top: 4px;">State ini bersih — tidak ada HTTP 4xx/5xx, console error, page crash, maupun action failure yang terdeteksi saat eksplorasi.</p>
          </div>
        \`;
        return;
      }

      container.innerHTML = state.issues.map(iss => \`
        <div style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 8px; padding: 12px; margin-bottom: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
            <span class="badge badge-dest">\${escapeHtml(iss.type)}</span>
            <span style="font-size: 0.72rem; color: #ef4444; font-weight: bold;">\${escapeHtml(iss.severity).toUpperCase()}</span>
          </div>
          <div style="font-size: 0.82rem; color: #fff;">\${escapeHtml(iss.message)}</div>
        </div>
      \`).join('');
    }

    // ==========================================
    // UI CRAWL CONTROLLER & MODAL LOGIC
    // ==========================================
    let pollInterval = null;
    let crawlStartTime = 0;

    function openNewCrawlModal() {
      document.getElementById('crawl-modal').style.display = 'flex';
      document.getElementById('crawl-form-view').style.display = 'block';
      document.getElementById('crawl-progress-view').style.display = 'none';
      const sp = document.getElementById('crawl-spinner');
      if (sp) sp.style.display = 'inline-block';
      const st = document.getElementById('crawl-status-text');
      if (st) { st.textContent = 'Eksplorasi sedang berjalan...'; st.style.color = '#38bdf8'; }
      const bf = document.getElementById('btn-finish-crawl');
      if (bf) bf.style.display = 'none';
      const bb = document.getElementById('btn-back-crawl');
      if (bb) bb.style.display = 'none';
    }

    function backToCrawlForm() {
      if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
      document.getElementById('crawl-form-view').style.display = 'block';
      document.getElementById('crawl-progress-view').style.display = 'none';
      const sp = document.getElementById('crawl-spinner');
      if (sp) sp.style.display = 'inline-block';
      const st = document.getElementById('crawl-status-text');
      if (st) { st.textContent = 'Eksplorasi sedang berjalan...'; st.style.color = '#38bdf8'; }
      const bf = document.getElementById('btn-finish-crawl');
      if (bf) bf.style.display = 'none';
      const bb = document.getElementById('btn-back-crawl');
      if (bb) bb.style.display = 'none';
    }
    window.backToCrawlForm = backToCrawlForm;

    function closeCrawlModal() {
      if (pollInterval) clearInterval(pollInterval);
      document.getElementById('crawl-modal').style.display = 'none';
    }

    function toggleAuthFields(mode) {
      document.getElementById('auth-credentials-row').style.display = mode === 'none' ? 'none' : 'block';
    }

    function switchCredTab(tab) {
      const loginTab = document.getElementById('tab-login');
      const signupTab = document.getElementById('tab-signup');
      const loginBtn = document.getElementById('tab-login-btn');
      const signupBtn = document.getElementById('tab-signup-btn');
      if (tab === 'login') {
        loginTab.style.display = 'block';
        signupTab.style.display = 'none';
        loginBtn.style.background = '#2563eb';
        loginBtn.style.color = '#fff';
        signupBtn.style.background = '#1e293b';
        signupBtn.style.color = '#94a3b8';
      } else {
        loginTab.style.display = 'none';
        signupTab.style.display = 'block';
        signupBtn.style.background = '#2563eb';
        signupBtn.style.color = '#fff';
        loginBtn.style.background = '#1e293b';
        loginBtn.style.color = '#94a3b8';
      }
    }

    function isServerMode() {
      return window.location.protocol === 'http:' || window.location.protocol === 'https:';
    }

    async function startCrawlFromUI() {
      if (!isServerMode()) {
        alert('Fitur eksekusi langsung dari browser membutuhkan server aktif.\\n\\nSilakan jalankan di terminal:\\n  npm run dev -- serve\\nlalu buka antarmuka di: http://localhost:4050/');
        return;
      }

      const baseUrl = document.getElementById('target-base-url').value.trim();
      if (!baseUrl) {
        alert('Target Base URL wajib diisi.');
        return;
      }

      const customHeaders = document.getElementById('target-headers').value.trim();
      const authMode = document.getElementById('target-auth-mode').value;
      const headless = document.getElementById('target-headless').value === 'true';
      const username = document.getElementById('target-username').value.trim();
      const password = document.getElementById('target-password').value.trim();
      const maxStates = document.getElementById('target-max-states').value;
      const maxDepth = document.getElementById('target-max-depth').value;
      const sessionTitle = document.getElementById('session-title')?.value?.trim() || 'Session';
      const loginFallback = document.getElementById('login-fallback')?.value || 'none';
      const loginUrl = document.getElementById('target-login-path')?.value?.trim() || '';
      const signupUrl = document.getElementById('signup-path')?.value?.trim() || '';

      // Signup fields
      const signup = {
        title: document.getElementById('signup-title')?.value || 'Mr',
        name: document.getElementById('signup-name')?.value?.trim() || '',
        email: document.getElementById('signup-email')?.value?.trim() || '',
        password: document.getElementById('signup-password')?.value?.trim() || '',
        country: document.getElementById('signup-country')?.value?.trim() || '',
        province: document.getElementById('signup-province')?.value?.trim() || '',
        city: document.getElementById('signup-city')?.value?.trim() || '',
        address: document.getElementById('signup-address')?.value?.trim() || '',
        postcode: document.getElementById('signup-postcode')?.value?.trim() || '',
        dob: document.getElementById('signup-dob')?.value?.trim() || '',
        phone: document.getElementById('signup-phone')?.value?.trim() || '',
        cc_number: document.getElementById('signup-cc-number')?.value?.trim() || '',
        cc_exp: document.getElementById('signup-cc-exp')?.value?.trim() || '',
        cc_cvc: document.getElementById('signup-cc-cvc')?.value?.trim() || '',
        cc_name: document.getElementById('signup-cc-name')?.value?.trim() || '',
        cc_zip: document.getElementById('signup-cc-zip')?.value?.trim() || '',
      };

      // Advanced automation defaults
      const advanced = {
        actionTimeoutMs: Number(document.getElementById('cfg-action-timeout')?.value || 10000),
        settleMs: Number(document.getElementById('cfg-settle-ms')?.value || 800),
        maxRunMinutes: Number(document.getElementById('cfg-max-minutes')?.value || 60),
        blockedDestructive: Number(document.getElementById('cfg-blocked-destructive')?.value ?? 1),
        hoverBudget: Number(document.getElementById('cfg-hover-budget')?.value || 10),
        seedUrls: (document.getElementById('cfg-seed-urls')?.value || '').split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean),
        ignorePatterns: (document.getElementById('cfg-ignore-patterns')?.value || '').split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean),
      };

            document.getElementById('crawl-form-view').style.display = 'none';
      document.getElementById('crawl-progress-view').style.display = 'block';
      const termBox = document.getElementById('terminal-box');
      termBox.textContent = 'Mengirim konfigurasi target ke server...\\n';

      crawlStartTime = Date.now();

      try {
        const resp = await fetch('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baseUrl,
            headers: customHeaders,
            authType: authMode,
            headless,
            email: username,
            password,
            maxStates,
            maxDepth,
            sessionTitle,
            loginFallback,
            loginUrl,
            signupUrl,
            signup,
            advanced,
          }),
        });

        const data = await resp.json();
        if (!resp.ok) {
          termBox.textContent += '❌ Error: ' + (data.error || 'Gagal memulai eksplorasi') + '\\n';
          const sp = document.getElementById('crawl-spinner');
          if (sp) sp.style.display = 'none';
          const st = document.getElementById('crawl-status-text');
          if (st) { st.textContent = '❌ Gagal: ' + (data.error || 'Terjadi kesalahan'); st.style.color = '#ef4444'; }
          const bb = document.getElementById('btn-back-crawl');
          if (bb) bb.style.display = 'inline-block';
          return;
        }

        const bs = document.getElementById('btn-stop-crawl');
        if (bs) {
          bs.style.display = 'inline-block';
          bs.disabled = false;
          bs.textContent = '🛑 Force Stop (Hentikan & Simpan)';
        }
        termBox.textContent += '▶️ Eksplorasi berhasil diluncurkan di background worker!\\n';
        startLogPolling();
      } catch (err) {
        termBox.textContent += '❌ Network error: ' + String(err) + '\\n';
        const sp = document.getElementById('crawl-spinner');
        if (sp) sp.style.display = 'none';
        const st = document.getElementById('crawl-status-text');
        if (st) { st.textContent = '❌ Network Error'; st.style.color = '#ef4444'; }
        const bb = document.getElementById('btn-back-crawl');
        if (bb) bb.style.display = 'inline-block';
      }
    }

    function startLogPolling() {
      if (pollInterval) clearInterval(pollInterval);

      pollInterval = setInterval(async () => {
        try {
          const elapsedSec = Math.floor((Date.now() - crawlStartTime) / 1000);
          document.getElementById('crawl-elapsed').textContent = elapsedSec + 's';

          const r = await fetch('/api/status');
          const status = await r.json();

          const termBox = document.getElementById('terminal-box');
          termBox.textContent = (status.logs || []).join('\\n');
          termBox.scrollTop = termBox.scrollHeight;

          if (!status.running) {
            clearInterval(pollInterval);
            pollInterval = null;

            const sp = document.getElementById('crawl-spinner');
            if (sp) sp.style.display = 'none';

            const bs = document.getElementById('btn-stop-crawl');
            if (bs) bs.style.display = 'none';

            if (status.error) {
              const errDetail = status.error.length > 80 ? status.error.slice(0, 80) + '...' : status.error;
              document.getElementById('crawl-status-text').textContent = '❌ Eksplorasi Gagal: ' + errDetail;
              document.getElementById('crawl-status-text').style.color = '#ef4444';
              document.getElementById('btn-back-crawl').style.display = 'inline-block';
            } else {
              document.getElementById('crawl-status-text').textContent = '✅ Eksplorasi Berhasil Selesai!';
              document.getElementById('crawl-status-text').style.color = '#10b981';
            }
            document.getElementById('btn-finish-crawl').style.display = 'inline-block';
          }
        } catch {
          // keep polling
        }
      }, 800);
    }

    async function forceStopCrawl() {
      const btn = document.getElementById('btn-stop-crawl');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ Menghentikan...';
      }
      try {
        const resp = await fetch('/api/stop', { method: 'POST' });
        const data = await resp.json();
        const termBox = document.getElementById('terminal-box');
        if (termBox) termBox.textContent += '\\n[FORCE STOP] ' + (data.message || 'Eksplorasi dihentikan.') + '\\n';
      } catch (err) {
        alert('Gagal menghentikan eksplorasi: ' + String(err));
        if (btn) {
          btn.disabled = false;
          btn.textContent = '🛑 Force Stop (Hentikan & Simpan)';
        }
      }
    }
    window.forceStopCrawl = forceStopCrawl;

    // ==========================================
    // PLAYWRIGHT TEST RUNNER MODAL & LOGIC
    // ==========================================
    let pwTestPollInterval = null;
    let pwTestStartTime = 0;

    function openPlaywrightRunModal() {
      if (!isServerMode()) {
        alert('Fitur jalankan Playwright dari browser membutuhkan server aktif.\\n\\nSilakan jalankan di terminal:\\n  npm run dev -- serve\\nlalu buka antarmuka di: http://localhost:4050/');
        return;
      }
      document.getElementById('pw-test-modal').style.display = 'flex';
      document.getElementById('pw-test-form-view').style.display = 'block';
      document.getElementById('pw-test-progress-view').style.display = 'none';
    }

    function closePlaywrightRunModal() {
      if (pwTestPollInterval) clearInterval(pwTestPollInterval);
      document.getElementById('pw-test-modal').style.display = 'none';
    }

    async function startPlaywrightTestFromUI() {
      if (!isServerMode()) {
        alert('Fitur jalankan Playwright dari browser membutuhkan server aktif.');
        return;
      }

      const scope = document.getElementById('pw-test-scope').value;
      const headed = document.getElementById('pw-test-headed').value === 'true';

      document.getElementById('pw-test-form-view').style.display = 'none';
      document.getElementById('pw-test-progress-view').style.display = 'block';
      const termBox = document.getElementById('pw-terminal-box');
      termBox.textContent = 'Menghubungi server dan menyiapkan runner di ./playwright-suite...\\n';
      document.getElementById('pw-test-status-text').textContent = 'Menjalankan pengujian Playwright...';
      document.getElementById('pw-test-status-text').style.color = '#38bdf8';
      document.getElementById('pw-test-spinner').style.display = 'inline-block';

      pwTestStartTime = Date.now();

      try {
        const resp = await fetch('/api/test/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope, headed }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          termBox.textContent += '❌ Error: ' + (data.error || 'Gagal memulai test') + '\\n';
          document.getElementById('pw-test-spinner').style.display = 'none';
          document.getElementById('pw-test-status-text').textContent = 'Gagal Memulai';
          document.getElementById('pw-test-status-text').style.color = '#ef4444';
          return;
        }

        termBox.textContent += '▶️ Playwright runner aktif! Mengumpulkan output...\\n';
        startPwTestLogPolling();
      } catch (err) {
        termBox.textContent += '❌ Network error: ' + String(err) + '\\n';
        document.getElementById('pw-test-spinner').style.display = 'none';
      }
    }

    function startPwTestLogPolling() {
      if (pwTestPollInterval) clearInterval(pwTestPollInterval);

      pwTestPollInterval = setInterval(async () => {
        try {
          const elapsedSec = Math.floor((Date.now() - pwTestStartTime) / 1000);
          document.getElementById('pw-test-elapsed').textContent = elapsedSec + 's';

          const r = await fetch('/api/test/status');
          const status = await r.json();

          const termBox = document.getElementById('pw-terminal-box');
          termBox.textContent = (status.logs || []).join('\\n');
          termBox.scrollTop = termBox.scrollHeight;

          if (!status.running) {
            clearInterval(pwTestPollInterval);
            pwTestPollInterval = null;
            document.getElementById('pw-test-spinner').style.display = 'none';

            if (status.exitCode === 0) {
              document.getElementById('pw-test-status-text').textContent = '✅ Seluruh Test Lolos (PASSED)!';
              document.getElementById('pw-test-status-text').style.color = '#10b981';
            } else {
              document.getElementById('pw-test-status-text').textContent = '❌ Pengujian Selesai (Ada Error / Exit code ' + status.exitCode + ')';
              document.getElementById('pw-test-status-text').style.color = '#ef4444';
            }
          }
        } catch {
          // keep polling
        }
      }, 800);
    }

    function reloadAfterCrawl() {
      window.location.reload();
    }
    window.reloadAfterCrawl = reloadAfterCrawl;

    async function confirmCleanDb() {
      if (!isServerMode()) {
        alert('Fitur reset database via antarmuka web membutuhkan server aktif.\\n\\nSilakan jalankan di terminal:\\n  npm run dev -- serve\\natau jalankan perintah CLI: npm run dev -- clean');
        return;
      }

      if (!confirm('Apakah Anda yakin ingin mereset seluruh database states dan transitions?\\n\\nDatabase akan dibersihkan dan eksplorasi berikutnya akan dimulai bersih dari State 1 (S1).')) {
        return;
      }

      try {
        const resp = await fetch('/api/clean', { method: 'POST' });
        const data = await resp.json();
        if (resp.ok) {
          alert('✓ Database berhasil dibersihkan! Halaman akan direfresh.');
          window.location.reload();
        } else {
          alert('Gagal membersihkan database: ' + (data.error || 'Unknown error'));
        }
      } catch (err) {
        alert('Error: ' + String(err));
      }
    }

    function switchRun(runId) {
      if (isServerMode()) {
        window.location.href = '/?run=' + runId;
      }
    }

    // Load available runs if connected to server
    if (isServerMode()) {
      fetch('/api/runs')
        .then(r => r.json())
        .then(data => {
          if (data && data.runs && data.runs.length > 0) {
            const switcher = document.getElementById('run-switcher');
            switcher.innerHTML = data.runs.map(r => \`
              <option value="\${r.id}" \${r.id === ${runId} ? 'selected' : ''}>
                Run #\${r.id} (\${r.status} - \${r.env_name})
              </option>
            \`).join('');
          }
        })
        .catch(() => {/* ignore */});
    } // end if (isServerMode()) for run-switcher

    // ==========================================
    // DRAGGABLE PANEL SPLITTER (RESIZER SLIDER)
    // ==========================================
    const splitter = document.getElementById('panel-splitter');
    const diagramPane = document.getElementById('diagram-pane');
    const studioContainer = document.getElementById('studio-container');
    let isDraggingSplitter = false;

    if (splitter && diagramPane && studioContainer) {
      splitter.addEventListener('mousedown', (e) => {
        isDraggingSplitter = true;
        splitter.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      });

      window.addEventListener('mousemove', (e) => {
        if (!isDraggingSplitter) return;
        const rect = studioContainer.getBoundingClientRect();
        const offsetX = e.clientX - rect.left;
        const totalW = rect.width;
        const minW = 260;
        const maxW = totalW - 320;
        if (offsetX >= minW && offsetX <= maxW) {
          const pct = (offsetX / totalW) * 100;
          diagramPane.style.flex = '0 0 ' + pct + '%';
          resizeCanvas();
        }
      });

      window.addEventListener('mouseup', () => {
        if (isDraggingSplitter) {
          isDraggingSplitter = false;
          splitter.classList.remove('dragging');
          document.body.style.cursor = '';
          document.body.style.userSelect = '';
          resizeCanvas();
        }
      });

      splitter.addEventListener('dblclick', () => {
        setSplitPreset(50);
      });
    }

    function setSplitPreset(diagramPct) {
      if (diagramPane) {
        diagramPane.style.flex = '0 0 ' + diagramPct + '%';
        resizeCanvas();
      }
    }

    // ─── Import Scenarios Modal Logic ──────────────────────────────────────
    let importPendingJson = null;
    let importCurrentMode = 'file';

    function openImportScenariosModal() {
      importPendingJson = null;
      importCurrentMode = 'file';
      const modal = document.getElementById('import-scenarios-modal');
      if (modal) modal.style.display = 'flex';
      // Reset UI state
      const formView = document.getElementById('import-form-view');
      const resultView = document.getElementById('import-result-view');
      if (formView) formView.style.display = 'block';
      if (resultView) resultView.style.display = 'none';
      const fileName = document.getElementById('import-file-name');
      if (fileName) fileName.textContent = '';
      const fileInput = document.getElementById('import-file-input');
      if (fileInput) fileInput.value = '';
      const paste = document.getElementById('import-json-paste');
      if (paste) paste.value = '';
      const valMsg = document.getElementById('import-validation-msg');
      if (valMsg) { valMsg.style.display = 'none'; valMsg.textContent = ''; }
      setImportMode('file');
    }

    function closeImportScenariosModal() {
      const modal = document.getElementById('import-scenarios-modal');
      if (modal) modal.style.display = 'none';
      importPendingJson = null;
    }

    function setImportMode(mode) {
      importCurrentMode = mode;
      const fileArea = document.getElementById('import-file-area');
      const pasteArea = document.getElementById('import-paste-area');
      const btnFile = document.getElementById('import-mode-file');
      const btnPaste = document.getElementById('import-mode-paste');
      if (mode === 'file') {
        if (fileArea) fileArea.style.display = 'block';
        if (pasteArea) pasteArea.style.display = 'none';
        if (btnFile) { btnFile.style.background = '#7c3aed'; btnFile.style.color = '#fff'; btnFile.style.borderColor = '#6d28d9'; }
        if (btnPaste) { btnPaste.style.background = 'var(--card-bg)'; btnPaste.style.color = 'var(--text-muted)'; btnPaste.style.borderColor = 'var(--border)'; }
      } else {
        if (fileArea) fileArea.style.display = 'none';
        if (pasteArea) pasteArea.style.display = 'block';
        if (btnPaste) { btnPaste.style.background = '#7c3aed'; btnPaste.style.color = '#fff'; btnPaste.style.borderColor = '#6d28d9'; }
        if (btnFile) { btnFile.style.background = 'var(--card-bg)'; btnFile.style.color = 'var(--text-muted)'; btnFile.style.borderColor = 'var(--border)'; }
      }
    }

    function showImportValidation(msg, isError) {
      const el = document.getElementById('import-validation-msg');
      if (!el) return;
      el.style.display = 'block';
      el.textContent = msg;
      if (isError) {
        el.style.background = 'rgba(239,68,68,0.12)';
        el.style.color = '#f87171';
        el.style.border = '1px solid rgba(239,68,68,0.3)';
      } else {
        el.style.background = 'rgba(16,185,129,0.12)';
        el.style.color = '#34d399';
        el.style.border = '1px solid rgba(16,185,129,0.3)';
      }
    }

    function readImportFile(file) {
      if (!file) return;
      if (!file.name.endsWith('.json')) {
        showImportValidation('❌ File harus berformat .json', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = function(e) {
        try {
          const parsed = JSON.parse(e.target.result);
          importPendingJson = parsed;
          const fileName = document.getElementById('import-file-name');
          if (fileName) fileName.textContent = '✅ ' + file.name + ' (' + Math.round(file.size / 1024) + ' KB)';
          showImportValidation('✅ File JSON valid dan siap diimpor.', false);
        } catch (err) {
          importPendingJson = null;
          showImportValidation('❌ Format JSON tidak valid: ' + err.message, true);
        }
      };
      reader.readAsText(file);
    }

    function handleImportDrop(event) {
      event.preventDefault();
      event.stopPropagation();
      const dropzone = document.getElementById('import-dropzone');
      if (dropzone) { dropzone.style.borderColor = '#6d28d9'; dropzone.style.background = 'rgba(124,58,237,0.06)'; }
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) {
        readImportFile(files[0]);
      }
    }

    function handleImportFileSelect(event) {
      const files = event.target?.files;
      if (files && files.length > 0) {
        readImportFile(files[0]);
      }
    }

    async function submitImportScenarios() {
      const submitBtn = document.getElementById('btn-submit-import');
      const valMsg = document.getElementById('import-validation-msg');

      let jsonData = null;
      if (importCurrentMode === 'file') {
        jsonData = importPendingJson;
        if (!jsonData) {
          showImportValidation('❌ Belum ada file yang dipilih. Drag & drop atau pilih file JSON terlebih dahulu.', true);
          return;
        }
      } else {
        const pasteEl = document.getElementById('import-json-paste');
        const raw = pasteEl?.value?.trim();
        if (!raw) {
          showImportValidation('❌ Paste area kosong. Masukkan JSON skenario.', true);
          return;
        }
        try {
          jsonData = JSON.parse(raw);
        } catch (err) {
          showImportValidation('❌ Format JSON tidak valid: ' + err.message, true);
          return;
        }
      }

      // Disable button during upload
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = '⏳ Mengimpor...'; }
      if (valMsg) valMsg.style.display = 'none';

      try {
        const resp = await fetch('/api/scenarios/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(jsonData),
        });
        const data = await resp.json();

        const formView = document.getElementById('import-form-view');
        const resultView = document.getElementById('import-result-view');
        const resultContent = document.getElementById('import-result-content');
        if (formView) formView.style.display = 'none';
        if (resultView) resultView.style.display = 'block';

        if (resp.ok) {
          const s = data.summary || {};
          resultContent.innerHTML =
            '<div style="text-align:center; margin-bottom:16px; font-size:2.5rem;">🎉</div>' +
            '<h3 style="text-align:center; color:#34d399; font-size:1.1rem; margin-bottom:14px;">Import Berhasil!</h3>' +
            '<div style="background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.25); border-radius:10px; padding:16px; font-size:0.82rem; line-height:1.8;">' +
            '<div>📦 <strong>Total skenario:</strong> ' + (s.total ?? '?') + '</div>' +
            '<div>🆕 <strong>Baru ditambahkan:</strong> ' + (s.inserted ?? '?') + '</div>' +
            '<div>🔄 <strong>Diperbarui:</strong> ' + (s.updated ?? '?') + '</div>' +
            '<div>⚠️ <strong>Dilewati (error):</strong> ' + (s.skipped ?? '0') + '</div>' +
            '</div>' +
            '<p style="font-size:0.75rem; color:#94a3b8; margin-top:12px; text-align:center;">Skenario diimpor sebagai <strong>Draft</strong>. Approve/reject di tab BDD Scenarios sebelum export Playwright.</p>';
        } else {
          resultContent.innerHTML =
            '<div style="text-align:center; margin-bottom:16px; font-size:2.5rem;">❌</div>' +
            '<h3 style="text-align:center; color:#f87171; font-size:1.1rem; margin-bottom:14px;">Import Gagal</h3>' +
            '<div style="background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.25); border-radius:10px; padding:16px; font-size:0.82rem; color:#fca5a5;">' +
            (data.error || 'Terjadi kesalahan saat mengimpor skenario.') +
            (data.details ? '<pre style="margin-top:10px; white-space:pre-wrap; font-size:0.72rem; color:#94a3b8;">' + JSON.stringify(data.details, null, 2) + '</pre>' : '') +
            '</div>';
        }
      } catch (err) {
        showImportValidation('❌ Koneksi gagal: ' + err.message, true);
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '📤 Import ke Review Gate'; }
      }
    }

    // Initialize
    resizeCanvas();
    resetView();
    renderInspector();
  </script>
</body>
</html>`;
}

// ─── AI Prompt Export (Phase 8 Priority 1) ───────────────────────────────────

export interface ExportAiPromptResult {
  outDir: string;
  manifestPath: string;
  chunkPaths: string[];
  totalTokens: number;
  chunkCount: number;
}

export interface ExportAiPromptOptions {
  outDir?: string;
  maxTokensPerChunk?: number;
}

/**
 * Generate chunked AI prompt files and manifest for local or online LLM synthesis.
 * Respects strict token budgeting (default <= 3500 tokens/chunk) and embeds
 * comprehensive anti-hallucination constraints and target state catalogs.
 */
export function exportAiPrompt(
  db: Db,
  runId: number,
  options?: ExportAiPromptOptions,
): ExportAiPromptResult {
  const outDir = options?.outDir ?? join('.appmap', 'ai-prompt');
  const maxTokens = options?.maxTokensPerChunk ?? MAX_TOKENS_PER_CHUNK;

  mkdirSync(outDir, { recursive: true });

  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as
    | Record<string, unknown>
    | undefined;

  if (!run) {
    throw new Error(`Run ID ${runId} not found in database`);
  }

  const nodePacks = extractNodePacks(db, runId);
  const clusters = clusterNodePacks(nodePacks);

  // Fetch all endpoints
  const endpoints = db
    .prepare('SELECT method, path_template, hit_count FROM endpoints WHERE run_id = ?')
    .all(runId) as Array<{ method: string; path_template: string; hit_count: number }>;

  // Fetch form inputs with attributes
  const formElements = db
    .prepare(
      `SELECT e.id, e.state_id, e.element_key, e.tag, e.input_type, e.accessible_name, e.text, e.attributes_json
       FROM elements e
       JOIN states s ON e.state_id = s.id
       WHERE s.run_id = ? AND (e.input_type IS NOT NULL OR e.tag IN ('input', 'select', 'textarea'))`,
    )
    .all(runId) as Array<{
    id: number;
    state_id: number;
    element_key: string;
    tag: string;
    input_type: string | null;
    accessible_name: string | null;
    text: string | null;
    attributes_json: string | null;
  }>;

  const formElementsByState = new Map<number, typeof formElements>();
  for (const el of formElements) {
    if (!formElementsByState.has(el.state_id)) {
      formElementsByState.set(el.state_id, []);
    }
    formElementsByState.get(el.state_id)!.push(el);
  }

  const envName = String(run['env_name'] || 'staging');
  const baseUrl = String(run['base_url'] || 'https://example.com');

  // Base prompt template function
  function buildBasePromptHeader(partNumber: number, totalPartsPlaceholder = '{TOTAL_PARTS}'): string {
    return `# AI Scenario & Security Synthesizer — Part ${partNumber}/${totalPartsPlaceholder}

## Mission & Role
You are a Principal QA Automation Engineer and Web Application Security Analyst.
Your goal is to synthesize deterministic, high-value end-to-end user journeys, boundary validation tests, and security validation checks for the target application:
- Target Environment: \`${envName}\`
- Target Base URL: \`${baseUrl}\`
- Run Scope: Discovered UI States & Interactive Elements

## Grounding & Strict Anti-Hallucination Directives
1. **Zero Hallucination:** You MUST ONLY interact with the routes, element keys, locators, and form inputs listed in the **Discovered State Catalog** below.
2. **Never Invent Locators:** Use the provided \`Best Locator\` or accessible element names. Do NOT create hypothetical selectors or paths.
3. **Form Integrity:** When writing \`fill\` steps, use valid input types or boundary-testing edge values matching the input specifications.
4. **Action Vocabulary:** Every step's \`action\` MUST be strictly one of: \`click\`, \`fill\`, \`navigate\`, \`hover\`, \`wait\`, \`assert\`.
5. **Expected Outcomes:** Must reflect actual state changes: \`navigated\`, \`inline_change\`, \`overlay_opened\`, \`toast_shown\`.
6. **Security Flags:** Mark scenarios or steps that test injection vectors, access control, or destructive boundary safeguards with \`"security_flag": true\`.
7. **Strict JSON Output:** Respond EXCLUSIVELY with a valid JSON object matching the contract below. Do not wrap in conversational prose.

## JSON Output Contract
\`\`\`json
{
  "scenarios": [
    {
      "name": "Scenario Title (e.g. Negative Login: Empty Password Submission)",
      "description": "Explains the business journey or security risk tested",
      "priority": "critical | high | medium | low",
      "tags": ["auth", "boundary", "security", "smoke"],
      "start_route": "/login",
      "steps": [
        {
          "action": "navigate",
          "target": "/login",
          "expected_outcome": "navigated"
        },
        {
          "action": "fill",
          "target": "email",
          "value": "user@example.com",
          "expected_outcome": "inline_change"
        },
        {
          "action": "click",
          "target": "login_submit_button",
          "expected_outcome": "inline_change",
          "security_flag": false
        },
        {
          "action": "assert",
          "target": "Password is required",
          "expected_outcome": "Password is required visible"
        }
      ]
    }
  ]
}
\`\`\`

---

## Discovered State Catalog
`;
  }

  // Generate markdown blocks for each state
  interface StateBlock {
    stateId: number;
    routeTemplate: string;
    markdown: string;
    tokenCount: number;
  }

  const stateBlocks: StateBlock[] = [];

  for (const cluster of clusters) {
    for (const node of cluster.nodes) {
      const forms = formElementsByState.get(node.stateId) || [];
      const lines: string[] = [];

      lines.push(`### State S${node.stateId}: ${node.title}`);
      lines.push(`- **Route Template:** \`${node.routeTemplate}\``);
      lines.push(`- **Kind:** ${node.kind} | **Depth:** ${node.depth}`);
      if (node.anchorLocator) {
        lines.push(
          `- **Anchor Locator:** \`${node.anchorLocator.strategy}("${node.anchorLocator.expression}")\``,
        );
      }

      if (forms.length > 0) {
        lines.push(`- **Form Input Elements (${forms.length}):**`);
        for (const f of forms) {
          let extra = '';
          if (f.attributes_json) {
            try {
              const attrs = JSON.parse(f.attributes_json) as Record<string, unknown>;
              const details: string[] = [];
              if (attrs['required']) details.push('required');
              if (attrs['pattern']) details.push(`pattern="${String(attrs['pattern'])}"`);
              if (attrs['minlength']) details.push(`minlength=${String(attrs['minlength'])}`);
              if (attrs['maxlength']) details.push(`maxlength=${String(attrs['maxlength'])}`);
              if (attrs['placeholder']) details.push(`placeholder="${String(attrs['placeholder'])}"`);
              if (details.length > 0) extra = ` [${details.join(', ')}]`;
            } catch {
              // Ignore parse error
            }
          }
          const label = f.accessible_name || f.text || f.element_key;
          lines.push(
            `  - \`${f.tag}\` (type: \`${f.input_type || 'text'}\`, name: "${label}")${extra}`,
          );
        }
      }

      if (node.elements.length > 0) {
        lines.push(`- **Interactive Triggers (${node.elements.length}):**`);
        for (const el of node.elements.slice(0, 15)) {
          const loc = el.bestLocator
            ? `\`${el.bestLocator.strategy}("${el.bestLocator.expression.slice(0, 50)}")\``
            : '*(none)*';
          lines.push(`  - [${el.tag}] "${el.name}" → ${loc}`);
        }
        if (node.elements.length > 15) {
          lines.push(`  - *(...and ${node.elements.length - 15} more interactive elements)*`);
        }
      }

      if (node.outgoingTransitions.length > 0) {
        lines.push(`- **Observed Transitions (${node.outgoingTransitions.length}):**`);
        for (const tr of node.outgoingTransitions) {
          lines.push(
            `  - \`${tr.action}\` on "${tr.triggerElementText}" → S${tr.targetStateId} \`${tr.targetRoute}\` (${tr.reviewStatus})`,
          );
        }
      }

      lines.push('');
      const md = lines.join('\n');
      stateBlocks.push({
        stateId: node.stateId,
        routeTemplate: node.routeTemplate,
        markdown: md,
        tokenCount: tokenCount(md),
      });
    }
  }

  // Endpoints summary block
  let endpointsBlock = '';
  if (endpoints.length > 0) {
    const epLines: string[] = [
      '---',
      '',
      '## Observed API Endpoints (Network Interception)',
      '',
    ];
    for (const ep of endpoints.slice(0, 20)) {
      epLines.push(`- \`${ep.method}\` \`${ep.path_template}\` (hits: ${ep.hit_count})`);
    }
    epLines.push('');
    endpointsBlock = epLines.join('\n');
  }

  // Perform token-budget chunking
  interface ChunkDraft {
    blocks: StateBlock[];
    routes: Set<string>;
    tokens: number;
  }

  const chunkDrafts: ChunkDraft[] = [];
  let currentChunk: ChunkDraft = {
    blocks: [],
    routes: new Set<string>(),
    tokens: 0,
  };

  const dummyHeaderTokens = tokenCount(buildBasePromptHeader(1, '99'));

  for (const block of stateBlocks) {
    const projectedTokens = currentChunk.tokens + block.tokenCount;
    // Check if adding this block exceeds limit (taking header overhead into account)
    if (currentChunk.blocks.length > 0 && projectedTokens + dummyHeaderTokens > maxTokens) {
      chunkDrafts.push(currentChunk);
      currentChunk = {
        blocks: [],
        routes: new Set<string>(),
        tokens: 0,
      };
    }

    currentChunk.blocks.push(block);
    currentChunk.routes.add(block.routeTemplate);
    currentChunk.tokens += block.tokenCount;
  }

  if (currentChunk.blocks.length > 0) {
    chunkDrafts.push(currentChunk);
  }

  if (chunkDrafts.length === 0) {
    // If no states discovered, produce at least one minimal chunk
    chunkDrafts.push({
      blocks: [],
      routes: new Set<string>(['/']),
      tokens: 0,
    });
  }

  const totalParts = chunkDrafts.length;
  const chunkMetas: AiPromptChunkMeta[] = [];
  const chunkPaths: string[] = [];
  let totalTokensAcrossAllChunks = 0;

  for (let i = 0; i < chunkDrafts.length; i++) {
    const partNum = i + 1;
    const draft = chunkDrafts[i]!;
    const filename = `ai-prompt-part-${partNum}.md`;
    const fullPath = join(outDir, filename);

    let content = buildBasePromptHeader(partNum, String(totalParts));
    for (const b of draft.blocks) {
      content += b.markdown + '\n';
    }

    // Append endpoints to the last part
    if (i === chunkDrafts.length - 1 && endpointsBlock) {
      content += endpointsBlock;
    }

    const chunkTokens = tokenCount(content);
    totalTokensAcrossAllChunks += chunkTokens;

    writeFileSync(fullPath, content, 'utf-8');
    chunkPaths.push(fullPath);

    chunkMetas.push({
      filename,
      tokenCount: chunkTokens,
      targetRoutes: Array.from(draft.routes),
      stateCount: draft.blocks.length,
    });
  }

  // Write manifest.json
  const manifest: AiPromptManifest = {
    runId,
    generatedAt: new Date().toISOString(),
    totalTokens: totalTokensAcrossAllChunks,
    chunkCount: totalParts,
    chunks: chunkMetas,
  };

  const manifestPath = join(outDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

  return {
    outDir,
    manifestPath,
    chunkPaths,
    totalTokens: totalTokensAcrossAllChunks,
    chunkCount: totalParts,
  };
}

/**
 * Generate an in-memory ZIP buffer containing all AI prompt chunk files and manifest.json.
 * Ready for direct download via the Visual Studio web UI or API.
 */
export function buildAiPromptZipBuffer(
  db: Db,
  runId: number,
  options?: ExportAiPromptOptions,
): Buffer {
  const result = exportAiPrompt(db, runId, options);
  const files: GeneratedFile[] = [];

  if (existsSync(result.manifestPath)) {
    files.push({
      path: 'manifest.json',
      content: readFileSync(result.manifestPath, 'utf-8'),
    });
  }

  for (const cPath of result.chunkPaths) {
    if (existsSync(cPath)) {
      files.push({
        path: basename(cPath),
        content: readFileSync(cPath, 'utf-8'),
      });
    }
  }

  return createZipBuffer(files);
}

