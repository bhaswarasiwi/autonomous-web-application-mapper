import type { Page } from 'playwright';
import type { AppConfig } from '../config/schema.js';
import { getState, getLocatorsForElement, type StateRow } from '../store/repos/index.js';
import type { Db } from '../store/db.js';
import { waitForStable } from '../browser/stability.js';
import { ReplayError } from '../util/index.js';

export interface ReplayStep {
  locatorExpr: string;
  action: 'click' | 'hover' | 'goto';
  expectedUrlPattern?: string;
  expectedStateKey?: string;
}

/**
 * Phase 9.6.1: Backwards graph traversal to find the shortest directed replay trail
 * from an anchor restorable page (url_restorable = 1) to the target non-restorable state.
 */
export function findReplayTrail(db: Db, targetStateId: number): ReplayStep[] | null {
  const targetState = getState(db, targetStateId);
  if (!targetState) return null;
  if (targetState.url_restorable === 1) {
    return [{ action: 'goto', locatorExpr: targetState.url_raw }];
  }

  interface PathNode {
    stateId: number;
    path: Array<{ action: 'click' | 'hover'; locatorExpr: string }>;
  }

  const queue: PathNode[] = [{ stateId: targetStateId, path: [] }];
  const visited = new Set<number>([targetStateId]);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const state = getState(db, current.stateId);
    if (!state) continue;

    if (state.url_restorable === 1) {
      return [
        { action: 'goto', locatorExpr: state.url_raw },
        ...current.path,
      ];
    }

    const incoming = db
      .prepare(
        `SELECT from_state_id, action, element_id 
         FROM transitions 
         WHERE to_state_id = ? AND element_id IS NOT NULL 
         ORDER BY id DESC`
      )
      .all(current.stateId) as Array<{ from_state_id: number; action: string; element_id: number }>;

    for (const trans of incoming) {
      if (visited.has(trans.from_state_id)) continue;
      visited.add(trans.from_state_id);

      const locators = getLocatorsForElement(db, trans.element_id);
      const triggerExpr = locators[0]?.expression;
      if (!triggerExpr) continue;

      const stepAction: 'click' | 'hover' = trans.action === 'hover' ? 'hover' : 'click';
      queue.push({
        stateId: trans.from_state_id,
        path: [{ action: stepAction, locatorExpr: triggerExpr }, ...current.path],
      });
    }
  }

  return null;
}

async function handleStatelessSignupReplay(page: Page, cfg: AppConfig): Promise<boolean> {
  try {
    const signupForm = page
      .locator(
        'form:has-text("Signup"), form:has-text("Sign up"), form:has-text("New User"), .signup-form form, [data-qa*="signup" i]',
      )
      .first();
    if (await signupForm.isVisible({ timeout: 2000 }).catch(() => false)) {
      const nameInput = signupForm
        .locator('input[placeholder*="name" i], input[name*="name" i], [data-qa*="name" i]')
        .first();
      const emailInput = signupForm
        .locator('input[type="email"], input[name*="email" i], input[placeholder*="email" i], [data-qa*="email" i]')
        .first();
      const submitBtn = signupForm
        .locator(
          'button[type="submit"], input[type="submit"], button:has-text("Signup"), button:has-text("Register"), [data-qa*="button" i]',
        )
        .first();

      if (
        (await nameInput.isVisible({ timeout: 1000 }).catch(() => false)) &&
        (await emailInput.isVisible({ timeout: 1000 }).catch(() => false)) &&
        (await submitBtn.isVisible({ timeout: 1000 }).catch(() => false))
      ) {
        const signupName = process.env['APPMAP_SIGNUP_NAME'] || 'Test Automation User';
        const baseEmail = process.env['APPMAP_SIGNUP_EMAIL'] || 'testuser@automation.local';
        const signupEmail = baseEmail.includes('@')
          ? baseEmail.replace('@', `+${Date.now()}@`)
          : `${baseEmail}+${Date.now()}@test.local`;

        await nameInput.fill(signupName);
        await emailInput.fill(signupEmail);
        await submitBtn.click();
        await page.waitForURL('**/signup', { timeout: 10000 }).catch(() => null);
        await waitForStable(page, {
          settleMs: cfg.timing.settle_ms,
          maxWaitMs: cfg.timing.stable_max_wait_ms,
        });
        return true;
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

/**
 * Return the browser to a specific state. Spec §8.10.
 * If url_restorable === 1, we just navigate.
 * Otherwise, we navigate to the base URL and replay the interaction steps with checkpoint verification.
 */
export async function returnToState(
  page: Page,
  state: StateRow,
  cfg: AppConfig,
  db?: Db,
): Promise<void> {
  if (state.url_restorable) {
    // P1: Smart navigation — skip reload if browser is already at the target URL
    const currentUrl = page.url();
    const normalizedCurrent = currentUrl.replace(/\/$/, '');
    const normalizedTarget = state.url_raw.replace(/\/$/, '');

    if (normalizedCurrent !== normalizedTarget) {
      await page.goto(state.url_raw, { timeout: cfg.timing.navigation_timeout_ms }).catch((e) => {
        throw new ReplayError(`Failed to navigate to restorable URL ${state.url_raw}: ${String(e)}`);
      });
      await waitForStable(page, {
        settleMs: cfg.timing.settle_ms,
        maxWaitMs: cfg.timing.stable_max_wait_ms,
      });

      // Detect stateless POST trap (e.g. server redirects /signup to /login on direct GET)
      const afterGotoUrl = page.url().replace(/\/$/, '');
      if (afterGotoUrl !== normalizedTarget && normalizedTarget.endsWith('/signup')) {
        await handleStatelessSignupReplay(page, cfg);
      }
    }
    return;
  }

  // Non-URL states (e.g., modals, popovers, multi-step wizards) require replay.
  let steps: ReplayStep[] = [];
  try {
    steps = JSON.parse(state.restore_json) as ReplayStep[];
  } catch {
    steps = [];
  }

  // Phase 9.6.1: Fallback to dynamic graph trail replay if restore_json is empty or invalid
  if (steps.length === 0 && db) {
    const trail = findReplayTrail(db, state.id);
    if (trail && trail.length > 0) {
      steps = trail;
    }
  }

  if (steps.length === 0) {
    throw new ReplayError('Empty replay steps for non-restorable state');
  }

  // Check if browser is already at this modal state (smart modal preservation - 9.1.2)
  const first = steps[0];
  if (first && first.action === 'goto') {
    const normalizedTarget = first.locatorExpr.replace(/\/$/, '');
    const normalizedCurrent = page.url().replace(/\/$/, '');
    if (normalizedCurrent === normalizedTarget) {
      const isModalAlreadyOpen = await page.evaluate(() => {
        const isVisible = (el: Element | null): boolean => {
          if (!el || !(el instanceof HTMLElement)) return false;
          const s = window.getComputedStyle(el);
          return s.display !== 'none' && s.visibility !== 'hidden' && s.visibility !== 'collapse' && parseFloat(s.opacity || '1') > 0 && el.offsetWidth > 0 && el.offsetHeight > 0;
        };
        return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], .modal.show, .modal.in')).some(isVisible);
      }).catch(() => false);

      if (isModalAlreadyOpen) {
        // Modal is already open and ready on the current page
        return;
      }
    }
  }

  // Navigate to initial state for replay (assumes first step is always goto)
  if (!first || first.action !== 'goto') {
    throw new ReplayError('Replay steps must start with a goto action');
  }

  await page.goto(first.locatorExpr, { timeout: cfg.timing.navigation_timeout_ms }).catch((e) => {
    throw new ReplayError(`Replay start navigation failed: ${String(e)}`);
  });
  await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });

  // Checkpoint validation for starting step
  if (first.expectedUrlPattern) {
    const currentUrl = page.url();
    const pattern = new RegExp(first.expectedUrlPattern);
    if (!pattern.test(currentUrl)) {
      throw new ReplayError(
        `Replay start checkpoint deviated: expected URL matching '${first.expectedUrlPattern}', but actual URL is '${currentUrl}'`,
      );
    }
  }

  // Replay remaining steps with step-by-step checkpoint verification
  for (let i = 1; i < steps.length; i++) {
    const step = steps[i]!;
    try {
      const loc = page.locator(step.locatorExpr).first();
      if (step.action === 'click') {
        await loc.click({ timeout: cfg.timing.action_timeout_ms });
      } else if (step.action === 'hover') {
        await loc.hover({ timeout: cfg.timing.action_timeout_ms });
      }
      await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });

      // Step checkpoint validation
      if (step.expectedUrlPattern) {
        const currentUrl = page.url();
        const pattern = new RegExp(step.expectedUrlPattern);
        if (!pattern.test(currentUrl)) {
          throw new ReplayError(
            `Replay checkpoint deviated at step ${i}: expected URL matching '${step.expectedUrlPattern}', but actual URL is '${currentUrl}'`,
          );
        }
      }
    } catch (e) {
      if (e instanceof ReplayError) throw e;
      throw new ReplayError(`Replay step ${i} failed (${step.action} on ${step.locatorExpr}): ${String(e)}`);
    }
  }
}
