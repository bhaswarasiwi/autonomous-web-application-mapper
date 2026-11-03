import type { Page } from 'playwright';
import type { Db } from '../store/db.js';
import type { AppConfig } from '../config/schema.js';
import type { FrontierItem } from './frontier.js';
import { getState, getLocatorsForElement, type ElementRow } from '../store/repos/index.js';
import { returnToState } from './restore.js';
import { ActionError, normalizeText } from '../util/index.js';
import { waitForStable } from '../browser/stability.js';
import { drainAndRecordTransient } from '../observe/transient.js';
import { detectOverlay } from '../observe/overlays.js';
import { synthesizeInputValue } from './planner.js';

import { StateRegistry } from '../state/registry.js';
import { createTransition, updateTransition, createRequest, upsertEndpoint, createUiObservation, createExternalRef } from '../store/repos/index.js';
import type { NetworkRecorder } from '../browser/network-recorder.js';

export async function processItem(
  item: FrontierItem,
  page: Page,
  db: Db,
  cfg: AppConfig,
  registry: StateRegistry,
  recorder?: NetworkRecorder,
): Promise<void> {
  const state = getState(db, item.state_id);
  const element = db.prepare('SELECT * FROM elements WHERE id = ?').get(item.element_id) as ElementRow | undefined;
  const locators = getLocatorsForElement(db, item.element_id);

  if (!state || !element) {
    throw new ActionError('State or Element not found in database');
  }

  // 1. Ensure we are at the required state
  await returnToState(page, state, cfg, db);

  // 1b. Clean up lingering modal backdrops from previous steps that intercept pointer events (only when returning to base page)
  if (state.kind === 'page') {
    try {
      const activeModal = page.locator('.modal.show, #cartModal, .modal-backdrop').first();
      if (await activeModal.isVisible({ timeout: 200 }).catch(() => false)) {
        const dismissBtn = page.locator(
          '.modal.show [data-dismiss="modal"], .modal.show .close-modal, .modal.show button:has-text("Continue Shopping"), .modal.show .btn-success, #cartModal .close-modal'
        ).first();
        if (await dismissBtn.isVisible({ timeout: 300 }).catch(() => false)) {
          await dismissBtn.click().catch(() => null);
        } else {
          await page.evaluate(() => {
            document.querySelectorAll('.modal.show, #cartModal, .modal-backdrop').forEach((m) => {
              (m as HTMLElement).style.display = 'none';
              m.classList.remove('show', 'in');
            });
            document.body.classList.remove('modal-open');
          }).catch(() => null);
        }
      }
    } catch {
      /* ignore cleanup errors */
    }
  }

  // 2. Find the element using the best available locator
  let targetLocator = null;
  let targetExpr = '';
  // Assuming locators are returned sorted by rank (best first)
  for (const loc of locators) {
    try {
      const plLoc = page.locator(loc.expression).first();
      if (await plLoc.isVisible({ timeout: 1000 })) {
        targetLocator = plLoc;
        targetExpr = loc.expression;
        break;
      }
    } catch {
      continue; // try next locator
    }
  }

  // Pre-interaction hook for hidden / collapsed elements (e.g. accordion sub-items, details/summary, Bootstrap collapse)
  if (!targetLocator) {
    for (const loc of locators) {
      try {
        const plLoc = page.locator(loc.expression).first();
        if ((await plLoc.count()) > 0) {
          const expanded = await plLoc
            .evaluate((el) => {
              // 1. Check if inside a closed <details>
              const details = el.closest('details:not([open])') as HTMLDetailsElement | null;
              if (details) {
                details.open = true;
                return true;
              }
              // 2. Check if inside a collapsed container (.collapse:not(.in), [aria-expanded="false"])
              const collapse = el.closest(
                '.collapse, .panel-collapse, [aria-expanded="false"], [hidden]',
              ) as HTMLElement | null;
              if (
                collapse &&
                (!collapse.classList.contains('in') ||
                  collapse.getAttribute('aria-expanded') === 'false')
              ) {
                if (collapse.id) {
                  const trigger = document.querySelector(
                    `[href="#${collapse.id}"], [data-target="#${collapse.id}"]`,
                  ) as HTMLElement | null;
                  if (trigger) {
                    trigger.click();
                    return true;
                  }
                }
                collapse.classList.add('in');
                collapse.style.display = 'block';
                collapse.style.height = 'auto';
                return true;
              }
              return false;
            })
            .catch(() => false);

          if (expanded) {
            try {
              await plLoc.waitFor({ state: 'visible', timeout: 2000 });
              targetLocator = plLoc;
              targetExpr = loc.expression;
              break;
            } catch {
              // continue to next locator
            }
          }
        }
      } catch {
        continue;
      }
    }
  }

  if (!targetLocator) {
    throw new ActionError('Element could not be located on the page during execution');
  }

  // 3. Perform the planned action and measure duration
  const action = item.plan;
  const actionStart = Date.now();
  let realHttpStatus = 200;

  // Bug #3 fix (Phase 9.5.C): Drain global __dialogQueue instead of competing listener.
  // The global handler in launcher.ts pushes dialogs to page.__dialogQueue before accepting.
  // We snapshot the queue length before the action, then drain new entries after.
  const pageAny = page as unknown as Record<string, unknown>;
  const dialogQueueBefore = ((pageAny.__dialogQueue as Array<{ message: string; type: string }> | undefined) ?? []).length;

  // Phase 9.6.3: Track multi-tab / new page events during action execution
  let openedNewTab = 0;
  const context = page.context();
  const onNewPage = async (newPage: Page) => {
    openedNewTab = 1;
    try {
      await newPage.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => null);
      const newUrl = newPage.url();
      if (newUrl && newUrl !== 'about:blank') {
        const { ScopeGuard } = await import('../scope/scope-guard.js');
        const guard = new ScopeGuard(cfg);
        const classification = guard.classify(newUrl, {
          resourceType: 'document',
          isMainFrame: true,
          isNavigationRequest: true,
        });
        if (classification === 'external') {
          try {
            const urlObj = new URL(newUrl);
            createExternalRef(db, {
              run_id: item.run_id,
              from_state_id: item.state_id,
              element_id: item.element_id,
              transition_id: null,
              url_raw: newUrl,
              origin: urlObj.origin,
              reason: 'out_of_scope_link',
              observed_at: new Date().toISOString(),
            });
          } catch {
            /* ignore url parse */
          }
        }
      }
      await newPage.close().catch(() => {});
    } catch {
      await newPage.close().catch(() => {});
    }
  };
  context.on('page', onNewPage);

  try {
    if (action === 'click') {
      await targetLocator.click({ timeout: cfg.timing.action_timeout_ms });

      // Phase 9.6.2: Composite Action Handler for Custom Dropdowns & Selects
      try {
        const isDropdown = await targetLocator
          .evaluate((el) => {
            const tag = el.tagName.toLowerCase();
            if (tag === 'select') return 'select';
            const role = el.getAttribute('role');
            if (role === 'combobox') return 'combobox';
            const hasPopup = el.getAttribute('aria-haspopup');
            if (hasPopup === 'listbox' || hasPopup === 'true' || hasPopup === 'menu') return 'haspopup';
            if (el.classList.contains('dropdown-toggle') || el.classList.contains('select2-selection')) return 'dropdown';
            return null;
          })
          .catch(() => null);

        if (isDropdown === 'select') {
          await targetLocator.selectOption({ index: 1 }).catch(() => null);
        } else if (isDropdown) {
          const optionSelector = [
            '[role="listbox"] [role="option"]:not([aria-disabled="true"])',
            '[role="menu"] [role="menuitem"]:not([aria-disabled="true"])',
            '.dropdown-menu.show a:not([disabled])',
            '.dropdown-menu.show button:not([disabled])',
            '.select2-results__option[aria-selected]',
            'ul[role="listbox"] > li',
          ].join(', ');
          const option = page.locator(optionSelector).first();
          if (await option.isVisible({ timeout: 600 }).catch(() => false)) {
            await option.click({ timeout: 2000 }).catch(() => null);
          }
        }
      } catch {
        /* ignore composite selection errors */
      }
    } else if (action === 'fill') {
      if (element.input_type === 'file') {
        // Playwright throws on locator.fill() for input[type="file"]. Attach sample buffer fixture.
        await targetLocator.setInputFiles({
          name: 'sample.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('AppMap test upload'),
        }).catch(() => null);
      } else {
        const val = synthesizeInputValue({
          tag: element.tag,
          inputType: element.input_type,
          accessibleName: element.accessible_name,
          logicalName: element.logical_name,
          text: element.text,
          attributesJson: element.attributes_json,
        });
        await targetLocator.fill(val, { timeout: cfg.timing.action_timeout_ms });
      }
    } else if (action === 'hover') {
      await targetLocator.hover({ timeout: cfg.timing.action_timeout_ms });
    } else if (action === 'goto' && element.href_normalized) {
      const res = await page.goto(element.href_normalized, { timeout: cfg.timing.navigation_timeout_ms });
      if (res && res.status()) realHttpStatus = res.status();
    } else {
       throw new ActionError(`Unsupported plan action: ${action}`);
    }
  } catch (e) {
    context.off('page', onNewPage);
    throw new ActionError(`Action ${action} failed on ${targetExpr}: ${String(e)}`);
  }

  // 4. Wait for stability (observation window)
  await waitForStable(page, {
    settleMs: cfg.timing.settle_ms,
    maxWaitMs: cfg.timing.stable_max_wait_ms,
  });

  context.off('page', onNewPage);

  const durationMs = Date.now() - actionStart;

  // Bug #3 fix (Phase 9.5.C): Drain dialogs captured by global handler during this action.
  const globalQueue = (pageAny.__dialogQueue as Array<{ message: string; type: string }> | undefined) ?? [];
  const capturedDialog = globalQueue.slice(dialogQueueBefore)[0] ?? null;

  // 5. M4: Drain transient mutations (toasts, tooltips)
  await drainAndRecordTransient(page, db, item.run_id, item.state_id, null, cfg);

  // 6. M4: Check for new overlays
  // Bug #1 fix (Phase 9.5.A): Wait for modal to become visible after click.
  // Bootstrap/Material modals set .modal.show class asynchronously via JS,
  // even with CSS animations disabled the class toggle is still async.
  // We do a short non-blocking waitForSelector before detectOverlay().
  await page
    .waitForSelector(
      '.modal.show, .modal.in, [role="dialog"]:not([aria-hidden="true"]), dialog[open]',
      { state: 'visible', timeout: 600 },
    )
    .catch(() => null); // non-blocking: if no modal appears, proceed normally

  const overlay = await detectOverlay(page, cfg);
  let outcome = 'navigated';
  const cleanCurrentUrl = page.url().replace(/#.*$/, '').replace(/\/$/, '');
  const cleanStateUrl = state.url_raw.replace(/#.*$/, '').replace(/\/$/, '');
  if (overlay) {
    outcome = 'overlay_opened';
  } else if (cleanCurrentUrl === cleanStateUrl) {
    outcome = 'inline_change'; // Just clicked something but url didn't change and no overlay
  }

  // Record transition
  const transId = createTransition(db, {
    run_id: item.run_id,
    role_id: item.role_id,
    from_state_id: item.state_id,
    to_state_id: null, // Will update during discoverState
    element_id: item.element_id,
    action: action,
    outcome: outcome,
    outcome_detail: capturedDialog ? `Native Dialog: ${capturedDialog.message}` : null,
    opened_new_tab: openedNewTab,
    replay_json: '[]',
    url_before: state.url_raw,
    url_after: page.url(),
    http_status: realHttpStatus,
    duration_ms: durationMs,
    observed_at: new Date().toISOString(),
  });

  // Record native dialog to ui_observations (Phase 9.4.2 / Bug #3 fix)
  if (capturedDialog) {
    const dialogInfo = capturedDialog;
    createUiObservation(db, {
      run_id: item.run_id,
      transition_id: transId,
      state_id: item.state_id,
      element_id: item.element_id,
      kind: 'native_dialog',
      severity: /error|fail|wrong|invalid/i.test(dialogInfo.message) ? 'error' : 'info',
      text_normalized: normalizeText(dialogInfo.message, 200),
      text_raw: dialogInfo.message,
      role_attr: `native_${dialogInfo.type}`,
      visible_ms: null,
      observed_at: new Date().toISOString(),
    });
  }

  // Discover what the new page state is
  const { discoverState } = await import('./discover.js');
  const targetStateId = await discoverState(page, db, cfg, item.run_id, item.role_id, item.depth + 1, registry, item.state_id, transId);

  // Compute and persist deterministic scenario_key on the transition
  const fromStateKey = (state as unknown as { state_key?: string }).state_key || `state_${state.id}`;
  const triggerText = String(
    element.logical_name ||
    element.accessible_name ||
    element.text ||
    element.tag ||
    `element_${element.id}`
  );
  const slug = triggerText
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 40) || 'element';
  const scenarioKey = `${fromStateKey}:${action}_${slug}_el${element.id}`;

  updateTransition(db, transId, {
    to_state_id: targetStateId ?? null,
    scenario_key: scenarioKey,
  });

  // Drain and record network and API requests with destination state attribution
  if (recorder) {
    const drained = recorder.drain();
    const destinationStateId = targetStateId ?? item.state_id;

    // Check if any navigation document response arrived to refine http_status
    const docReq = drained.find((r) => r.resourceType === 'document' && r.status !== null);
    if (docReq && docReq.status) {
      realHttpStatus = docReq.status;
      updateTransition(db, transId, { http_status: realHttpStatus });
    }

    for (const r of drained) {
      createRequest(db, {
        run_id: item.run_id,
        role_id: item.role_id,
        transition_id: transId,
        state_id: destinationStateId,
        method: r.method,
        url_template: r.urlTemplate,
        origin: r.origin,
        resource_type: r.resourceType,
        status: r.status,
        content_type: r.contentType,
        has_auth_header: r.hasAuthHeader ? 1 : 0,
        is_third_party: r.isThirdParty ? 1 : 0,
        failed: r.failed ? 1 : 0,
        failure_text: r.failureText,
        duration_ms: r.durationMs,
        observed_at: r.observedAt,
        url_raw: r.url,
        request_headers_json: JSON.stringify(r.requestHeaders),
        response_headers_json: JSON.stringify(r.responseHeaders),
        security_audit_json: JSON.stringify(r.securityAudit),
      });
      if (r.status !== null && r.isApiRelevant) {
        upsertEndpoint(db, item.run_id, r.method, r.origin, r.urlTemplate, r.status);
      }
    }
  }


}
