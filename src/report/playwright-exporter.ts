import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Db } from '../store/db.js';
import { extractNodePacks, clusterNodePacks, type NodePack, type ClusterPack } from './noding.js';
import { generatePomSuite, type GeneratedFile } from './pom-generator.js';
import { generateBddSuite, hashScenarioContent } from './bdd-generator.js';
import { generateApiSuite } from './api-generator.js';
import { generateOfficialMacroSuite } from './macro-compiler.js';
import { generateCiSuite } from './ci-templates.js';
import { createZipBuffer, writeZipFile } from './zip-builder.js';
import { getRun } from '../store/repos/index.js';

export interface PlaywrightSuiteOptions {
  /** If true, include draft and rejected scenarios. Defaults to false (only approved). */
  includeDraft?: boolean;
}

export interface PlaywrightExportResult {
  outDir: string;
  files: GeneratedFile[];
  nodeCount: number;
  clusterCount: number;
  apiCount: number;
}

/**
 * Reconcile scenario keys, content hashes, and review status.
 *
 * Rules:
 * - Each transition receives a deterministic scenario_key (stateKey:action_slug).
 * - A content hash is computed from the Gherkin scenario steps.
 * - Auto-reversion: If a scenario was previously marked 'approved', but its newly
 *   computed content hash differs from the stored content hash (meaning UI or step logic drifted),
 *   it automatically reverts to 'needs_review'.
 */
export function reconcileReviewStatuses(db: Db, _runId: number, nodes: NodePack[]): void {
  const nodeMap = new Map<number, NodePack>();
  for (const n of nodes) {
    nodeMap.set(n.stateId, n);
  }

  const updateStmt = db.prepare(`
    UPDATE transitions 
    SET scenario_key = ?, content_hash = ?, review_status = ?
    WHERE id = ?
  `);

  for (const node of nodes) {
    for (const tr of node.outgoingTransitions) {
      const targetNode = nodeMap.get(tr.targetStateId);
      const targetTitle = targetNode?.title || `State ${tr.targetStateId}`;
      const targetRoute = targetNode ? targetNode.routeTemplate : tr.targetRoute;

      // Construct canonical scenario steps for hash calculation
      const triggerLabel = tr.triggerElementText ? `"${tr.triggerElementText}"` : 'the interactive element';
      const actionVerb = tr.action === 'click' ? 'clicks' : tr.action === 'hover' ? 'hovers over' : 'interacts with';

      let thenSteps: string[];
      if (tr.outcome === 'inline_change') {
        thenSteps = [
          `Then the page content should update without navigating away`,
          `And the interactive section for ${triggerLabel} should be updated`,
        ];
      } else if (tr.outcome === 'overlay_opened') {
        thenSteps = [
          `Then the "${targetTitle}" overlay or modal should be visible`,
        ];
      } else if (tr.outcome === 'toast_shown') {
        thenSteps = [
          `Then a confirmation notification should appear`,
        ];
      } else {
        thenSteps = [
          `Then the user should reach the "${targetTitle}" page`,
        ];
        if (targetRoute && targetRoute !== '/') {
          thenSteps.push(`And the URL should match "${targetRoute}"`);
        }
        if (targetNode?.anchorLocator && !targetNode.anchorLocator.fragile) {
          thenSteps.push(`And the "${targetTitle}" page landmark should be visible`);
        }
      }

      const lines = [
        `Given the user is on the "${node.title}" page`,
        `When the user ${actionVerb} ${triggerLabel}`,
        ...thenSteps,
      ];

      let newHash = hashScenarioContent(lines);
      if (
        tr.scenarioKey?.startsWith('synthetic:') ||
        (tr.replayJson && tr.replayJson.includes('"synthetic":true'))
      ) {
        try {
          const replay = tr.replayJson ? (JSON.parse(tr.replayJson) as Record<string, unknown>) : null;
          if (replay?.['synthetic'] && Array.isArray(replay['steps'])) {
            const payload = JSON.stringify({
              name: replay['scenario_name'],
              steps: replay['steps'],
            });
            newHash = createHash('sha256').update(payload).digest('hex').slice(0, 16);
          }
        } catch {
          // fallback to default hash
        }
      }

      // Fetch persisted status and hash
      const current = db
        .prepare('SELECT scenario_key, review_status, content_hash FROM transitions WHERE id = ?')
        .get(tr.transitionId) as { scenario_key: string | null; review_status: string; content_hash: string | null } | undefined;

      if (!current) continue;

      let newStatus = current.review_status;
      // Auto-revert to has_changed if approved scenario drifted
      if (current.review_status === 'approved' && current.content_hash && current.content_hash !== newHash) {
        newStatus = 'has_changed';
      }

      const scenarioKey = current.scenario_key || tr.scenarioKey;
      updateStmt.run(scenarioKey, newHash, newStatus, tr.transitionId);

      // Update in-memory transition so downstream generation sees the reconciled values
      tr.scenarioKey = scenarioKey;
      tr.contentHash = newHash;
      tr.reviewStatus = newStatus;
    }
  }
}

export function buildPlaywrightSuite(
  db: Db,
  runId: number,
  baseUrl = 'https://example.com',
  options: PlaywrightSuiteOptions = {},
): { files: GeneratedFile[]; nodes: NodePack[]; clusters: ClusterPack[] } {
  // 1. Model Noding & Clustering
  const nodes = extractNodePacks(db, runId);
  const clusters = clusterNodePacks(nodes);

  // 2. Reconcile review status, scenario keys, and hash drift
  reconcileReviewStatuses(db, runId, nodes);

  // Extract configured test_id_attribute
  const run = getRun(db, runId);
  let testIdAttr = 'data-testid';
  if (run?.config_json) {
    try {
      const cfg = JSON.parse(run.config_json);
      if (cfg?.target?.test_id_attribute) {
        testIdAttr = cfg.target.test_id_attribute;
      }
    } catch {
      /* fallback */
    }
  }

  // 3. Generate all components
  const pomFiles = generatePomSuite(nodes);
  const bddFiles = generateBddSuite(clusters, nodes, { includeDraft: options.includeDraft ?? false });
  const apiFiles = generateApiSuite(clusters, nodes);
  const macroFiles = generateOfficialMacroSuite(nodes);
  const ciFiles = generateCiSuite(baseUrl, testIdAttr);

  const allFiles = [...pomFiles, ...bddFiles, ...apiFiles, ...macroFiles, ...ciFiles];
  return { files: allFiles, nodes, clusters };
}

export function writePlaywrightSuiteToDisk(
  outDir: string,
  files: GeneratedFile[]
): void {
  const absOutDir = resolve(outDir);
  mkdirSync(absOutDir, { recursive: true });

  for (const f of files) {
    const fullPath = resolve(absOutDir, f.path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, f.content, 'utf-8');
  }
}

export function exportPlaywrightSuite(
  db: Db,
  runId: number,
  targetDir = './playwright-suite',
  baseUrl = 'https://example.com',
  options: PlaywrightSuiteOptions = {},
): PlaywrightExportResult {
  const { files, nodes, clusters } = buildPlaywrightSuite(db, runId, baseUrl, options);
  writePlaywrightSuiteToDisk(targetDir, files);

  const totalApis = nodes.reduce((acc, n) => acc + n.domainApis.length, 0);

  return {
    outDir: resolve(targetDir),
    files,
    nodeCount: nodes.length,
    clusterCount: clusters.length,
    apiCount: totalApis,
  };
}

export function buildPlaywrightZipBuffer(
  db: Db,
  runId: number,
  baseUrl = 'https://example.com',
  options: PlaywrightSuiteOptions = {},
): Buffer {
  const { files } = buildPlaywrightSuite(db, runId, baseUrl, options);
  return createZipBuffer(files);
}

export function exportPlaywrightZip(
  db: Db,
  runId: number,
  targetZipPath = './playwright-suite.zip',
  baseUrl = 'https://example.com',
  options: PlaywrightSuiteOptions = {},
): { zipPath: string; fileCount: number } {
  const { files } = buildPlaywrightSuite(db, runId, baseUrl, options);
  writeZipFile(targetZipPath, files);
  return {
    zipPath: resolve(targetZipPath),
    fileCount: files.length,
  };
}
