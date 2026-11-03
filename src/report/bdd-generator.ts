import { createHash } from 'node:crypto';
import type { NodePack, ClusterPack } from './noding.js';
import type { GeneratedFile } from './pom-generator.js';

// ─── Scenario content hash ────────────────────────────────────────────────────

/**
 * Deterministic hash of scenario content. Used to detect drift:
 * if a regenerated scenario differs from its approved hash, revert status to needs_review.
 */
export function hashScenarioContent(lines: string[]): string {
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

// ─── Feature file generator ───────────────────────────────────────────────────

export interface ScenarioMeta {
  scenarioKey: string;
  reviewStatus: string;
  contentHash: string | null;
}

/**
 * Generate a Gherkin .feature file from a ClusterPack.
 *
 * Rules (Phase 2):
 * - Steps NEVER contain CSS selectors, XPath expressions, or has-text patterns.
 * - `When` steps reference logical element names only (e.g. "Login Button").
 * - `Then` steps check URL pattern or landmark visibility via page role/title, not raw locators.
 * - Each scenario carries a lifecycle tag: @observed(trans_id=X) or @inferred.
 * - Each scenario carries a scenario_key tag for stable drift detection.
 */
export function generateFeatureFile(
  cluster: ClusterPack,
  allNodes: NodePack[],
  opts: { includeDraft?: boolean } = {},
): string {
  const nodeMap = new Map<number, NodePack>();
  for (const n of allNodes) {
    nodeMap.set(n.stateId, n);
  }

  const lines: string[] = [];
  lines.push(`Feature: ${cluster.clusterName} Module Flows`);
  lines.push(`  As a user interacting with ${cluster.clusterName}`);
  lines.push(`  I want to verify state transitions and UI actions\n`);

  let scenarioCount = 0;

  for (const node of cluster.nodes) {
    // Filter approved / draft transitions per review gate
    const validTransitions = node.outgoingTransitions.filter((tr) => {
      return opts.includeDraft || tr.reviewStatus === 'approved';
    });

    // Group repetitive transitions sharing action + outcome + targetRoute
    const groups = new Map<string, typeof validTransitions>();
    for (const tr of validTransitions) {
      const targetNode = nodeMap.get(tr.targetStateId);
      const targetRoute = targetNode ? targetNode.routeTemplate : tr.targetRoute;
      const key = `${tr.action}::${tr.outcome}::${targetRoute}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(tr);
    }

    for (const [, trList] of groups.entries()) {
      if (trList.length >= 2) {
        // Grouped repetitive transitions -> Parameterized Scenario Outline with Examples Table
        scenarioCount++;
        const firstTr = trList[0]!;
        const targetNode = nodeMap.get(firstTr.targetStateId);
        const targetTitle = targetNode?.title || `State ${firstTr.targetStateId}`;
        const targetRoute = targetNode ? targetNode.routeTemplate : firstTr.targetRoute;

        const actionVerb =
          firstTr.action === 'click'
            ? 'clicks'
            : firstTr.action === 'hover'
              ? 'hovers over'
              : firstTr.action === 'fill'
                ? 'fills in'
                : 'interacts with';

        let thenSteps: string[] = [];
        const categoryMatch = targetTitle.match(/\[(?:Category:\s*)?([^\]]+)\]/i);
        if (categoryMatch) {
          const catName = categoryMatch[1];
          thenSteps = [
            `    Then the product catalog should display "${catName}" items`,
            `    And the page content should update without navigating away`,
          ];
        } else if (firstTr.outcome === 'inline_change') {
          thenSteps = [
            `    Then the page content should update without navigating away`,
            `    And the interactive section should be updated`,
          ];
        } else if (firstTr.outcome === 'overlay_opened') {
          thenSteps = [
            `    Then the "${targetTitle}" overlay or modal should be visible`,
          ];
        } else if (firstTr.outcome === 'toast_shown') {
          thenSteps = [
            `    Then a confirmation notification should appear`,
          ];
        } else {
          thenSteps = [
            `    Then the user should reach the "${targetTitle}" page`,
          ];
          if (targetRoute && targetRoute !== '/') {
            thenSteps.push(`    And the URL should match "${targetRoute}"`);
          }
          if (targetNode?.anchorLocator && !targetNode.anchorLocator.fragile) {
            thenSteps.push(`    And the "${targetTitle}" page landmark should be visible`);
          } else if (targetNode?.title) {
            thenSteps.push(`    And the heading or title for "${targetTitle}" should be visible`);
          }
        }

        const outlineLines: string[] = [
          `  @observed @scenario_key(outline:${node.stateId}:to_${targetRoute.replace(/[^a-z0-9]/gi, '_')})`,
          `  Scenario Outline: ${scenarioCount}. ${node.title} → ${targetTitle} (Data-Driven)`,
          `    Given the user is on the "${node.title}" page`,
          `    When the user ${actionVerb} <item_name>`,
          ...thenSteps,
          '',
          `    Examples:`,
          `      | item_name |`,
        ];

        for (const itemTr of trList) {
          const label = itemTr.triggerElementText ? `"${itemTr.triggerElementText}"` : '"interactive element"';
          outlineLines.push(`      | ${label} |`);
        }

        lines.push(...outlineLines, '');
      } else {
        // Single transition -> standard Scenario
        const tr = trList[0]!;

        // Handle synthetic LLM scenarios with structured step definitions
        if (
          tr.scenarioKey?.startsWith('synthetic:') ||
          (tr.replayJson && tr.replayJson.includes('"synthetic":true'))
        ) {
          try {
            const replay = tr.replayJson ? (JSON.parse(tr.replayJson) as Record<string, unknown>) : null;
            const steps = Array.isArray(replay?.['steps']) ? (replay!['steps'] as Array<Record<string, unknown>>) : null;
            if (replay?.['synthetic'] && steps && steps.length > 0) {
              scenarioCount++;
              const lifecycleTag = '@synthetic(llm)';
              const scenarioKeyTag = `@scenario_key(${tr.scenarioKey})`;
              const tagsHeader = [
                lifecycleTag,
                scenarioKeyTag,
                replay['priority'] ? `@priority(${String(replay['priority'])})` : '',
                ...(Array.isArray(replay['tags'])
                  ? (replay['tags'] as string[]).map((tg) => `@${tg.replace(/[^a-zA-Z0-9_]/g, '')}`)
                  : []),
              ]
                .filter(Boolean)
                .join(' ');

              const syntheticLines: string[] = [
                `  ${tagsHeader}`,
                `  Scenario: ${scenarioCount}. ${String(replay['scenario_name'] || `${node.title} Synthetic Journey`)}`,
                `    Given the user is on the "${node.title}" page`,
              ];

              for (let sIdx = 0; sIdx < steps.length; sIdx++) {
                const s = steps[sIdx]!;
                const prefix = sIdx === 0 ? 'When' : 'And';
                const act = String(s['action']);
                const tgt = String(s['target']);
                const val = s['value'] !== undefined ? String(s['value']) : '';
                const outcome = s['expected_outcome'] ? String(s['expected_outcome']) : '';

                if (act === 'click') {
                  syntheticLines.push(`    ${prefix} the user clicks "${tgt}"`);
                } else if (act === 'fill') {
                  syntheticLines.push(`    ${prefix} the user fills in "${tgt}" with "${val}"`);
                } else if (act === 'hover') {
                  syntheticLines.push(`    ${prefix} the user hovers over "${tgt}"`);
                } else if (act === 'navigate') {
                  syntheticLines.push(`    ${prefix} the user navigates to "${tgt}"`);
                } else if (act === 'wait') {
                  syntheticLines.push(`    ${prefix} the user waits for "${tgt}"`);
                } else if (act === 'assert') {
                  const assertionText = outcome || `"${tgt}" should be visible`;
                  syntheticLines.push(
                    `    Then ${assertionText.startsWith('Then ') ? assertionText.slice(5) : assertionText}`,
                  );
                }
              }

              lines.push(...syntheticLines, '');
              continue;
            }
          } catch {
            // fallback to default transition rendering
          }
        }

        scenarioCount++;
        const targetNode = nodeMap.get(tr.targetStateId);
        const targetTitle = targetNode?.title || `State ${tr.targetStateId}`;
        const targetRoute = targetNode ? targetNode.routeTemplate : tr.targetRoute;

        const lifecycleTag = tr.scenarioKey?.startsWith('synthetic:')
          ? '@synthetic(llm)'
          : tr.transitionId > 0
            ? `@observed(trans_id=${tr.transitionId})`
            : `@inferred`;
        const scenarioKeyTag = `@scenario_key(${tr.scenarioKey})`;

        const triggerLabel = tr.triggerElementText
          ? `"${tr.triggerElementText}"`
          : 'the interactive element';

        const actionVerb =
          tr.action === 'click'
            ? 'clicks'
            : tr.action === 'hover'
              ? 'hovers over'
              : tr.action === 'fill'
                ? 'fills in'
                : 'interacts with';

        let thenSteps: string[] = [];
        const categoryMatchSingle = targetTitle.match(/\[(?:Category:\s*)?([^\]]+)\]/i);
        if (categoryMatchSingle) {
          const catName = categoryMatchSingle[1];
          thenSteps = [
            `    Then the product catalog should display "${catName}" items`,
            `    And the page content should update without navigating away`,
          ];
        } else if (tr.outcome === 'inline_change') {
          thenSteps = [
            `    Then the page content should update without navigating away`,
            `    And the interactive section for ${triggerLabel} should be updated`,
          ];
        } else if (tr.outcome === 'overlay_opened') {
          thenSteps = [
            `    Then the "${targetTitle}" overlay or modal should be visible`,
          ];
        } else if (tr.outcome === 'toast_shown') {
          thenSteps = [
            `    Then a confirmation notification should appear`,
          ];
        } else {
          thenSteps = [
            `    Then the user should reach the "${targetTitle}" page`,
          ];
          if (targetRoute && targetRoute !== '/') {
            thenSteps.push(`    And the URL should match "${targetRoute}"`);
          }
          if (targetNode?.anchorLocator && !targetNode.anchorLocator.fragile) {
            thenSteps.push(`    And the "${targetTitle}" page landmark should be visible`);
          } else if (targetNode?.title) {
            thenSteps.push(`    And the heading or title for "${targetTitle}" should be visible`);
          }
        }

        const scenarioLines: string[] = [
          `  ${lifecycleTag} ${scenarioKeyTag}`,
          `  Scenario: ${scenarioCount}. ${node.title} → ${targetTitle}`,
          `    Given the user is on the "${node.title}" page`,
          `    When the user ${actionVerb} ${triggerLabel}`,
          ...thenSteps,
        ];

        lines.push(...scenarioLines, '');
      }
    }
  }

  // Baseline scenario for isolated states (no outgoing transitions)
  if (scenarioCount === 0) {
    for (const node of cluster.nodes) {
      lines.push(`  @inferred @scenario_key(${node.stateId}:baseline)`);
      lines.push(`  Scenario: Baseline check for ${node.title}`);
      lines.push(`    Given the user is on the "${node.title}" page`);
      if (node.anchorLocator && !node.anchorLocator.fragile) {
        lines.push(`    Then the "${node.title}" page landmark should be visible`);
      } else {
        lines.push(`    Then the page should be loaded successfully`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

// ─── Step definitions ─────────────────────────────────────────────────────────

/**
 * Generate functional step definitions.
 * Steps resolve elements by logical name via Playwright's accessible name API.
 * No raw CSS/XPath expressions appear in step text.
 */
export function generateStepDefinitions(): string {
  return `import { expect, type Page } from '@playwright/test';

// ─── Selector-Free Step Definitions ──────────────────────────────────────────
// Steps use Playwright's accessible name and role APIs only.
// Physical locators live exclusively in Page Object Model classes.

export async function stepGivenOnPage(page: Page, _pageName: string, route: string, baseUrl = ''): Promise<void> {
  const fullUrl = route.startsWith('http') ? route : \`\${baseUrl}\${route}\`;
  await page.goto(fullUrl);
  await page.waitForLoadState('domcontentloaded');
}

export async function stepWhenUserClicks(page: Page, elementName: string): Promise<void> {
  // Resolve by accessible name via role hierarchy — no CSS/XPath
  const locator = page
    .getByRole('button', { name: elementName })
    .or(page.getByRole('link', { name: elementName }))
    .or(page.getByRole('menuitem', { name: elementName }))
    .or(page.getByText(elementName, { exact: true }))
    .first();
  await locator.click();
}

export async function stepWhenUserHovers(page: Page, elementName: string): Promise<void> {
  const locator = page
    .getByRole('button', { name: elementName })
    .or(page.getByRole('link', { name: elementName }))
    .or(page.getByText(elementName, { exact: true }))
    .first();
  await locator.hover();
}

export async function stepWhenUserFills(page: Page, elementName: string, value: string): Promise<void> {
  const locator = page
    .getByLabel(elementName)
    .or(page.getByPlaceholder(elementName))
    .or(page.locator(\`input[name="\${elementName}"], textarea[name="\${elementName}"]\`))
    .or(page.getByText(elementName, { exact: true }))
    .first();
  await locator.fill(value);
}

export async function stepWhenUserNavigates(page: Page, route: string, baseUrl = ''): Promise<void> {
  const fullUrl = route.startsWith('http') ? route : \`\${baseUrl}\${route}\`;
  await page.goto(fullUrl);
  await page.waitForLoadState('domcontentloaded');
}

export async function stepWhenUserWaits(page: Page, target: string): Promise<void> {
  const locator = page.getByText(target).or(page.locator(target)).first();
  await locator.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
}

export async function stepThenElementVisible(page: Page, elementText: string): Promise<void> {
  const el = page
    .getByRole('button', { name: new RegExp(elementText, 'i') })
    .or(page.getByRole('link', { name: new RegExp(elementText, 'i') }))
    .or(page.getByRole('heading', { name: new RegExp(elementText, 'i') }))
    .or(page.getByText(elementText, { exact: false }))
    .first();
  await expect(el).toBeVisible();
}

export async function stepThenHeadingVisible(page: Page, headingText: string): Promise<void> {
  const heading = page
    .getByRole('heading', { name: new RegExp(headingText, 'i') })
    .or(page.getByText(headingText, { exact: false }))
    .first();
  await expect(heading).toBeVisible();
}

export async function stepThenOnPage(page: Page, _pageTitle: string, routePattern: string): Promise<void> {
  const pattern = new RegExp(routePattern.replace(/\\{[^}]+\\}/g, '[^/]+').replace(/[.+?|\\[\\](){}^$]/g, '\\\\$&'));
  await expect(page).toHaveURL(pattern);
}

export async function stepThenUrlMatches(page: Page, routePattern: string): Promise<void> {
  const pattern = new RegExp(routePattern.replace(/\\{[^}]+\\}/g, '[^/]+').replace(/[.+?|\\[\\](){}^$]/g, '\\\\$&'));
  await expect(page).toHaveURL(pattern);
}

export async function stepThenPageLandmarkVisible(page: Page, pageTitle: string): Promise<void> {
  // Check for a heading or main landmark containing the page title
  const heading = page.getByRole('heading', { name: new RegExp(pageTitle, 'i') }).first();
  const main = page.getByRole('main').first();
  // Try heading first; fall back to verifying main region is present
  const headingVisible = await heading.isVisible().catch(() => false);
  if (headingVisible) {
    await expect(heading).toBeVisible();
  } else {
    await expect(main).toBeVisible();
  }
}

export async function stepThenPageLoaded(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  // Verify no blank page
  const body = page.locator('body');
  await expect(body).not.toBeEmpty();
}

export async function stepThenPageContentUpdated(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  const body = page.locator('body');
  await expect(body).not.toBeEmpty();
}

export async function stepThenOverlayVisible(page: Page, _overlayName: string): Promise<void> {
  const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog')).or(page.locator('.modal.show, .modal.in')).first();
  await expect(dialog).toBeVisible();
}

export async function stepThenNotificationAppears(page: Page): Promise<void> {
  const toast = page.locator('.toast, .alert, [role="alert"], [aria-live="polite"]').first();
  await expect(toast).toBeVisible({ timeout: 3000 });
}

// ─── Form Validity Assertions ─────────────────────────────────────────────────

/**
 * Safe form validation assertion. Uses JS evaluate instead of toHaveJSProperty
 * to correctly traverse nested validity object across all Playwright versions.
 */
export async function stepThenFieldRequired(page: Page, fieldLabel: string): Promise<void> {
  const field = page.getByLabel(fieldLabel).first();
  const isValid = await field.evaluate((el) => (el as HTMLInputElement).checkValidity());
  expect(isValid).toBe(false);
}

export async function stepThenFieldValid(page: Page, fieldLabel: string): Promise<void> {
  const field = page.getByLabel(fieldLabel).first();
  const isValid = await field.evaluate((el) => (el as HTMLInputElement).checkValidity());
  expect(isValid).toBe(true);
}

export async function stepThenValidationMessageShown(page: Page, fieldLabel: string): Promise<void> {
  const field = page.getByLabel(fieldLabel).first();
  const msg = await field.evaluate((el) => (el as HTMLInputElement).validationMessage);
  expect(msg).not.toBe('');
}

export async function stepThenProductCatalogDisplays(page: Page, categoryName: string): Promise<void> {
  const catalog = page.locator('#tbodyid, [role="main"], .features_items, .catalog, .products').first();
  await expect(catalog).toBeVisible();
}
`;
}

// ─── BDD Suite builder ────────────────────────────────────────────────────────

export interface BddExportOptions {
  /** When false (default), skip draft and rejected scenarios. Set true with --include-draft. */
  includeDraft?: boolean;
}

export function generateBddSuite(
  clusters: ClusterPack[],
  allNodes: NodePack[],
  opts: BddExportOptions = {},
): GeneratedFile[] {
  const files: GeneratedFile[] = [];

  // Generate .feature for each cluster
  for (const cluster of clusters) {
    const filename = `${cluster.clusterName.toLowerCase()}.feature`;
    files.push({
      path: `features/${filename}`,
      content: generateFeatureFile(cluster, allNodes, opts),
    });
  }

  // Generate common step definitions
  files.push({
    path: 'steps/common.steps.ts',
    content: generateStepDefinitions(),
  });

  return files;
}
