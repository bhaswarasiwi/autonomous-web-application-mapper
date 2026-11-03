import type { Page } from 'playwright';
import type { Db } from '../store/db.js';
import type { AppConfig } from '../config/schema.js';
import { extractElements } from '../extract/elements.js';
import { computeStateFingerprint } from '../state/fingerprint.js';
import { planAction } from './planner.js';
import { upsertPage, upsertState, addStateAccess, upsertElement, upsertLocator, enqueueFrontier, updateTransition, getState, getLocatorsForElement } from '../store/repos/index.js';
import { normalizeUrl } from '../scope/url-normalizer.js';
import { ScopeGuard } from '../scope/scope-guard.js';
import { StateRegistry } from '../state/registry.js';

export interface StateIdentity {
  kind: 'page' | 'modal' | 'drawer' | 'popover';
  stateKey: string;
  displayTitle: string;
  identityWeak: number;
}

export async function resolveStateIdentity(
  page: Page,
  routeTemplate: string,
  cfg: AppConfig,
): Promise<StateIdentity> {
  const result = await page.evaluate((customTestIdAttr) => {
    const cleanText = (t: string) => t.trim().replace(/\s+/g, ' ').slice(0, 50);
    const toSlug = (t: string) => t.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s-]+/g, '_').slice(0, 35);

    const isVisible = (el: Element | null): boolean => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (parseFloat(style.opacity || '1') <= 0) return false;
      if (el.offsetWidth <= 0 || el.offsetHeight <= 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    // 1. Check for visible modal/dialog overlay (Strict Visibility - 9.1.1)
    const dialogs = Array.from(
      document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], .modal.show, .modal.in')
    ).filter(isVisible);
    const dialog = dialogs.length > 0 ? (dialogs[dialogs.length - 1] as HTMLElement) : null;
    if (dialog) {
      const testid = dialog.getAttribute(customTestIdAttr || 'data-testid') || dialog.getAttribute('data-qa');
      const ariaLabel = dialog.getAttribute('aria-label');
      if (testid || ariaLabel) {
        const title = cleanText(ariaLabel || testid || 'Dialog');
        return { kind: 'modal' as const, displayTitle: title, landmarkSlug: toSlug(title), isWeak: false };
      }
      const heading = dialog.querySelector('h1, h2, h3, .modal-title, [role="heading"]');
      if (heading && heading.textContent?.trim()) {
        const title = cleanText(heading.textContent);
        return { kind: 'modal' as const, displayTitle: title, landmarkSlug: toSlug(title), isWeak: false };
      }
      return { kind: 'modal' as const, displayTitle: 'Modal Dialog', landmarkSlug: 'modal_dialog', isWeak: true };
    }

    // 2. Check active step / tab (Preserving digit step numbers, e.g. "Step 1", "Step 2")
    const activeStep = document.querySelector('[aria-selected="true"], [aria-current="step"], [aria-current="page"], .step.active, .nav-tabs .active');
    if (activeStep && activeStep.textContent?.trim()) {
      const stepText = cleanText(activeStep.textContent);
      if (stepText.length >= 2 && !/^(home|index)$/i.test(stepText)) {
        return { kind: 'page' as const, displayTitle: stepText, landmarkSlug: toSlug(stepText), isWeak: false };
      }
    }

    // 2b. Check active category / filter sub-view (Phase 9.3.1)
    const activeFilter = document.querySelector('.list-group-item.active, [data-toggle="tab"].active, .filter-item.active, .nav-pills .active');
    if (activeFilter && activeFilter.textContent?.trim()) {
      const filterText = cleanText(activeFilter.textContent);
      if (filterText.length >= 2 && !/^(all|home|index|categories)$/i.test(filterText)) {
        return { kind: 'page' as const, displayTitle: `Catalog [Category: ${filterText}]`, landmarkSlug: `category_${toSlug(filterText)}`, isWeak: false };
      }
    }

    // 3. Check container aria-label / testid
    const main = document.querySelector('main, [role="main"], section[aria-label]');
    if (main) {
      const testid = main.getAttribute(customTestIdAttr || 'data-testid') || main.getAttribute('data-qa');
      const ariaLabel = main.getAttribute('aria-label');
      if (ariaLabel || testid) {
        const title = cleanText(ariaLabel || testid || '');
        if (title) return { kind: 'page' as const, displayTitle: title, landmarkSlug: toSlug(title), isWeak: false };
      }
    }

    // 4. Check primary heading in page
    const primaryHeading = document.querySelector('h1, [role="heading"][aria-level="1"], h2.title, .heading');
    if (primaryHeading && primaryHeading.textContent?.trim()) {
      const text = cleanText(primaryHeading.textContent);
      if (text.length > 2) {
        return { kind: 'page' as const, displayTitle: text, landmarkSlug: toSlug(text), isWeak: false };
      }
    }

    // Fallback: document.title
    const docTitle = document.title ? cleanText(document.title) : '';
    return { kind: 'page' as const, displayTitle: docTitle, landmarkSlug: toSlug(docTitle), isWeak: true };
  }, cfg.target.test_id_attribute).catch(() => ({ kind: 'page' as const, displayTitle: '', landmarkSlug: '', isWeak: true }));

  // Route-First Fallback if title is weak or generic (e.g. "Automation Exercise" or empty)
  const isGeneric = !result.displayTitle || /^(automation exercise|app|dashboard|my app|react app|unknown)$/i.test(result.displayTitle);
  let displayTitle = result.displayTitle;
  let landmarkSlug = result.landmarkSlug;
  let identityWeak = result.isWeak ? 1 : 0;

  if (isGeneric) {
    identityWeak = 1;
    if (routeTemplate === '/' || !routeTemplate) {
      displayTitle = 'Home Page';
      landmarkSlug = 'home';
    } else {
      const cleanSeg = routeTemplate
        .replace(/^\//, '')
        .replace(/\/\{[a-zA-Z0-9_]+\}/g, '')
        .replace(/[/_]/g, ' ')
        .replace(/-/g, ' ')
        .trim();
      displayTitle = cleanSeg.replace(/\b\w/g, (c) => c.toUpperCase()) + ' Page';
      landmarkSlug = cleanSeg.toLowerCase().replace(/\s+/g, '_') || 'page';
    }
  }

  const cleanRouteSlug = (routeTemplate === '/' ? 'root' : routeTemplate.replace(/^\//, '').replace(/\/\{[a-zA-Z0-9_]+\}/g, '').replace(/[/_]/g, '_')) || 'root';
  const stateKey = `${result.kind}:${cleanRouteSlug}:${landmarkSlug || 'default'}`;

  return {
    kind: result.kind,
    stateKey,
    displayTitle,
    identityWeak,
  };
}

export function deriveLogicalName(el: { accessibleName: string | null; text: string | null; tag: string; role: string | null; inputType: string | null }): string {
  let raw = (el.accessibleName || el.text || '').trim();
  // Strip catalog counters: "(6) ", "6 ", "6POLO", " (6)"
  raw = raw
    .replace(/^\(\d+\)\s*/, '')
    .replace(/^\d+\s+/, '')
    .replace(/^(\d+)(?=[A-Za-z])/, '')
    .replace(/\s*\(\d+\)$/, '')
    .trim();
  const base = raw
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '_')
    .slice(0, 30);
  const suffix = el.inputType ? `_${el.inputType}` : (el.role ? `_${el.role}` : `_${el.tag}`);
  return base ? `${base}${suffix}` : `element${suffix}`;
}

/**
 * Discovers the current page state, extracts elements, plans actions, and enqueues them.
 * Returns the state ID.
 */
export async function discoverState(
  page: Page,
  db: Db,
  cfg: AppConfig,
  runId: number,
  roleId: number,
  depth: number,
  registry: StateRegistry,
  parentStateId: number | null = null,
  fromTransitionId: number | null = null,
): Promise<number | null> {
  const url = page.url();
  const guard = new ScopeGuard(cfg);
  
  if (guard.classify(url, { resourceType: 'document', isMainFrame: true, isNavigationRequest: true }) !== 'in_scope') {
    return null; // Out of scope
  }

  const norm = normalizeUrl(url, cfg.target.base_url, {
    hashRouting: cfg.target.hash_routing,
    pathParamPatterns: cfg.target.path_param_patterns,
  });

  // Strict Hierarchical Title & Identity Resolver
  const identity = await resolveStateIdentity(page, norm.route_template, cfg);
  
  // 1. Fingerprint
  const fp = await computeStateFingerprint(page, norm.route_template, cfg);

  // Hard quota guard: if max_states reached and this is a new unseen state, do not register or enqueue
  if (!registry.has(fp.fingerprint) && registry.size() >= cfg.limits.max_states) {
    return null;
  }

  // Upsert Page
  const { id: pageId } = upsertPage(db, {
    run_id: runId,
    origin: norm.origin,
    route_template: norm.route_template,
    module: null,
    first_seen_url: norm.normalized,
    title: identity.displayTitle,
  });

  // Upsert State with deterministic key and display title
  const isUrlRestorable = identity.kind === 'page' ? 1 : 0;
  let restoreJson = '[]';
  const rootLocator: string | null = null;

  if (identity.kind !== 'page') {
    // If this is a modal/overlay discovered from an action on parent state, construct restore_json
    // Phase 9.6.1: Multi-Step Trail Replay Chaining: inherit parent replay steps if parent itself is non-restorable
    if (parentStateId && fromTransitionId) {
      const parentState = getState(db, parentStateId);
      const trans = db.prepare('SELECT element_id, action FROM transitions WHERE id = ?').get(fromTransitionId) as { element_id: number | null; action: string } | undefined;
      if (parentState && trans && trans.element_id) {
        const locators = getLocatorsForElement(db, trans.element_id);
        const triggerExpr = locators[0]?.expression;
        if (triggerExpr) {
          let baseSteps: Array<{ action: 'click' | 'hover' | 'goto'; locatorExpr: string }> = [];
          if (parentState.url_restorable === 0 && parentState.restore_json && parentState.restore_json !== '[]') {
            try {
              baseSteps = JSON.parse(parentState.restore_json);
            } catch {
              baseSteps = [{ action: 'goto', locatorExpr: parentState.url_raw }];
            }
          } else {
            baseSteps = [{ action: 'goto', locatorExpr: parentState.url_raw }];
          }

          const nextStep: { action: 'click' | 'hover'; locatorExpr: string } = {
            action: trans.action === 'hover' ? 'hover' : 'click',
            locatorExpr: triggerExpr,
          };

          restoreJson = JSON.stringify([...baseSteps, nextStep]);
        }
      }
    }
  }

  const { id: stateId, isNew } = upsertState(db, {
    run_id: runId,
    page_id: pageId,
    parent_state_id: parentStateId,
    kind: identity.kind,
    fingerprint: fp.fingerprint,
    content_hash: fp.contentHash,
    depth: depth,
    title: identity.displayTitle,
    url_raw: norm.raw_redacted,
    root_locator: rootLocator,
    url_restorable: isUrlRestorable,
    restore_json: restoreJson,
    aria_path: null,
    html_path: null,
    screenshot_path: null,
    discovered_via_transition_id: fromTransitionId,
    first_role_id: roleId,
    state_key: identity.stateKey,
    display_title: identity.displayTitle,
    identity_weak: identity.identityWeak,
    obs_count: 1,
    mismatch_count: 0,
    created_at: new Date().toISOString(),
  });

  addStateAccess(db, stateId, roleId);
  registry.add(fp.fingerprint);

  if (fromTransitionId) {
    updateTransition(db, fromTransitionId, {
      to_state_id: stateId,
      url_after: norm.raw_redacted,
    });
  }

  // If we've already seen this state, re-crawl to detect newly revealed elements (e.g. accordion/inline mutations)
  if (!isNew) {
    const { getStrategyScore } = await import('../extract/locators.js');
    const currentElements = await extractElements(page, cfg);

    const existingKeys = new Set(
      (db.prepare('SELECT element_key FROM elements WHERE state_id = ?').all(stateId) as Array<{ element_key: string }>).map((r) => r.element_key),
    );

    for (const el of currentElements) {
      if (!existingKeys.has(el.elementKey)) {
        // Element was not previously visible in this state (e.g. accordion sub-item)
        const { id: elementId } = upsertElement(db, {
          state_id: stateId,
          element_key: el.elementKey,
          tag: el.tag,
          role: el.role,
          accessible_name: el.accessibleName,
          text: el.text,
          input_type: el.inputType,
          href_raw: el.hrefRaw,
          href_normalized: el.hrefNormalized,
          hint_text: null,
          hint_source: null,
          is_destructive: el.isDestructive ? 1 : 0,
          destructive_reason: el.destructiveReason,
          is_mutating_submit: el.isMutatingSubmit ? 1 : 0,
          group_key: el.groupKey,
          group_size: el.groupSize,
          attributes_json: el.attributesJson,
          logical_name: deriveLogicalName(el),
        });

        for (const loc of el.locatorCandidates) {
          upsertLocator(db, {
            element_id: elementId,
            strategy: loc.strategy,
            expression: loc.expression,
            rank: getStrategyScore(loc.strategy),
            unique_in_state: loc.uniqueInState ? 1 : 0,
            stability_score: loc.stabilityScore,
          });
        }

        const plan = planAction(el, cfg);
        if (plan.action !== 'none') {
          enqueueFrontier(db, {
            run_id: runId,
            role_id: roleId,
            state_id: stateId,
            element_id: elementId,
            depth: depth,
            plan: plan.action,
            status: 'pending',
            note: 'inline_revealed',
          });
        }
      }
    }

    return stateId;
  }

  // 2. Extract elements
  const { getStrategyScore } = await import('../extract/locators.js');
  const elements = await extractElements(page, cfg);
  const groupCountsInState = new Map<string, number>();
  const repeatedLimit = cfg.limits.repeated_group_sample || 1;

  // 3. Plan & Enqueue
  for (const el of elements) {
    const { id: elementId } = upsertElement(db, {
      state_id: stateId,
      element_key: el.elementKey,
      tag: el.tag,
      role: el.role,
      accessible_name: el.accessibleName,
      text: el.text,
      input_type: el.inputType,
      href_raw: el.hrefRaw,
      href_normalized: el.hrefNormalized,
      hint_text: null,
      hint_source: null,
      is_destructive: el.isDestructive ? 1 : 0,
      destructive_reason: el.destructiveReason,
      is_mutating_submit: el.isMutatingSubmit ? 1 : 0,
      group_key: el.groupKey,
      group_size: el.groupSize,
      attributes_json: el.attributesJson,
      logical_name: deriveLogicalName(el),
    });

    for (const loc of el.locatorCandidates) {
      upsertLocator(db, {
        element_id: elementId,
        strategy: loc.strategy,
        expression: loc.expression,
        rank: getStrategyScore(loc.strategy),
        unique_in_state: loc.uniqueInState ? 1 : 0,
        stability_score: loc.stabilityScore,
      });
    }

    // 2.1: repeated_group_sample and layout nav deduplication
    // Avoid re-enqueuing global layout navigation links (header / nav / sidebar) from child states
    if ((el.groupKey === 'layout.nav' || el.groupKey === 'layout.sidebar') && depth > 0) {
      const alreadyEnqueued = db
        .prepare(`
          SELECT 1 FROM frontier f
          JOIN elements e ON f.element_id = e.id
          WHERE f.run_id = ? AND f.role_id = ? AND (e.element_key = ? OR (e.href_normalized = ? AND e.href_normalized IS NOT NULL))
          LIMIT 1
        `)
        .get(runId, roleId, el.elementKey, el.hrefNormalized);
      if (alreadyEnqueued) {
        continue;
      }
    }

    // Enforce repeated group sample budget within state (e.g. max 1 item for long product lists)
    if (el.groupKey && !el.groupKey.startsWith('layout.')) {
      const currentCount = groupCountsInState.get(el.groupKey) || 0;
      if (currentCount >= repeatedLimit) {
        continue;
      }
      groupCountsInState.set(el.groupKey, currentCount + 1);
    }

    const plan = planAction(el, cfg);
    if (plan.action !== 'none') {
      enqueueFrontier(db, {
        run_id: runId,
        role_id: roleId,
        state_id: stateId,
        element_id: elementId,
        depth: depth,
        plan: plan.action,
        status: 'pending',
        note: null,
      });
    }
  }

  return stateId;
}
