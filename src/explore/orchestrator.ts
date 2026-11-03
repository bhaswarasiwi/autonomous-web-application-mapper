import type { Page, BrowserContext } from 'playwright';
import type { Db } from '../store/db.js';
import type { AppConfig, RoleConfig } from '../config/schema.js';
import { FrontierQueue } from './frontier.js';
import { processItem } from './executor.js';
import { FormLoginStrategy } from '../auth/form-login.js';
import type { AuthStrategy } from '../auth/strategy.js';
import { ActionError, ReplayError } from '../util/index.js';
import { detectChallenge, ChallengeStrikeCounter } from '../browser/challenge-detector.js';
import { waitForStable } from '../browser/stability.js';
import { StateRegistry } from '../state/registry.js';
import { attachNetworkRecorder } from '../browser/network-recorder.js';
import { createRequest, upsertEndpoint, getState } from '../store/repos/index.js';

/** Known ad/tracker/telemetry domains to block during crawl for performance. */
const AD_TRACKER_PATTERN =
  /(googlesyndication|doubleclick|adservice\.google|google-analytics|googletagmanager|googletagservices|adnxs\.com|facebook\.net|fbcdn\.net|clarity\.ms|hotjar\.com|sentry\.io|newrelic\.com|nr-data\.net|segment\.io|amplitude\.com|mixpanel\.com|optimizely\.com|quantserve\.com|scorecardresearch\.com|chartbeat\.com|taboola\.com|outbrain\.com)/i;

/**
 * Attach route handler to abort known ad/tracker/telemetry third-party requests.
 * This dramatically reduces page settle time by cutting unnecessary network traffic.
 */
async function blockAdTrackers(context: BrowserContext): Promise<void> {
  await context.route(AD_TRACKER_PATTERN, (route) => {
    route.abort('blockedbyclient').catch(() => null);
  });
}

export function createAuthStrategy(role: RoleConfig, cfg: AppConfig): AuthStrategy | null {
  if (role.auth === 'none') return null;
  return new FormLoginStrategy(role, cfg);
}

/**
 * Main exploration loop for a single role. Spec §8.9
 */
export async function runRole(
  role: RoleConfig,
  page: Page,
  db: Db,
  runId: number,
  roleId: number,
  cfg: AppConfig,
): Promise<void> {
  const auth = createAuthStrategy(role, cfg);
  const strikeCounter = new ChallengeStrikeCounter(3);
  const recorder = attachNetworkRecorder(page.context(), cfg);

  // P1: Block ad/tracker domains for performance improvement
  await blockAdTrackers(page.context());

  // P1: Track run start time for max_run_minutes enforcement
  const startTime = Date.now();
  const maxRunMs = cfg.limits.max_run_minutes * 60 * 1000;

  const frontier = new FrontierQueue(db);
  const registry = new StateRegistry();
  const { discoverState } = await import('./discover.js');


  const drainRequests = (stateId: number | null, transId: number | null = null) => {
    const drained = recorder.drain();
    for (const r of drained) {
      createRequest(db, {
        run_id: runId,
        role_id: roleId,
        transition_id: transId,
        state_id: stateId,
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
        upsertEndpoint(db, runId, r.method, r.origin, r.urlTemplate, r.status);
      }
    }
  };

  if (auth && role.auth === 'form') {
    // 1. Visit and discover pre-login state (login page)
    console.log(`[${role.name}] Discovering login page at ${role.login_url}...`);
    await page.goto(role.login_url, { timeout: cfg.timing.navigation_timeout_ms }).catch(() => null);
    await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });
    const preLoginStateId = await discoverState(page, db, cfg, runId, roleId, 0, registry);

    // 2. Perform authentication
    console.log(`[${role.name}] Performing login...`);
    let loginSuccess = false;
    try {
      loginSuccess = await auth.login(page, page.context());
    } catch (err: unknown) {
      console.warn(`[${role.name}] Form login failed: ${String(err)}`);
      const { createIssue } = await import('../store/repos/index.js');
      createIssue(db, {
        run_id: runId,
        role_id: roleId,
        state_id: preLoginStateId ?? null,
        transition_id: null,
        type: 'action_failed',
        severity: 'high',
        message: `Login failed for role ${role.name}: ${String(err)}`,
        evidence_json: JSON.stringify({ login_url: role.login_url, current_url: page.url() }),
        screenshot_path: null,
        needs_manual_recheck: 1,
      });
    }

    if (!loginSuccess) {
      console.warn(`[${role.name}] Login not successful. Attempting Signup page discovery as fallback...`);
      let navigatedToSignup = false;
      let transitionDetail = 'Navigated to Signup/Registration page';

      // 1. Check for inline Signup form on the current page (e.g. Name + Email submission on /login)
      try {
        const signupForm = page.locator('form:has-text("Signup"), form:has-text("Sign up"), form:has-text("New User"), .signup-form form, [data-qa*="signup" i]').first();
        if (await signupForm.isVisible({ timeout: 1500 }).catch(() => false)) {
          const nameInput = signupForm.locator('input[placeholder*="name" i], input[name*="name" i], [data-qa*="name" i]').first();
          const emailInput = signupForm.locator('input[type="email"], input[name*="email" i], input[placeholder*="email" i], [data-qa*="email" i]').first();
          const submitBtn = signupForm.locator('button[type="submit"], input[type="submit"], button:has-text("Signup"), button:has-text("Register"), [data-qa*="button" i]').first();

          if (await nameInput.isVisible({ timeout: 1000 }).catch(() => false) &&
              await emailInput.isVisible({ timeout: 1000 }).catch(() => false) &&
              await submitBtn.isVisible({ timeout: 1000 }).catch(() => false)) {

            const signupName = process.env['APPMAP_SIGNUP_NAME'] || 'Test Automation User';
            const baseEmail = process.env['APPMAP_SIGNUP_EMAIL'] || 'testuser@automation.local';
            const signupEmail = baseEmail.includes('@')
              ? baseEmail.replace('@', `+${Date.now()}@`)
              : `${baseEmail}+${Date.now()}@test.local`;

            console.log(`[${role.name}] Found inline signup form on login page. Auto-filling name (${signupName}) and email (${signupEmail})...`);
            await nameInput.fill(signupName);
            await emailInput.fill(signupEmail);
            await submitBtn.click();
            await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });

            console.log(`[${role.name}] Submitted inline signup form, landed on: ${page.url()}`);
            navigatedToSignup = true;
            transitionDetail = 'Submitted initial signup (Name + Email) on login page';
          }
        }
      } catch (err: unknown) {
        console.warn(`[${role.name}] Inline signup submission failed: ${String(err)}`);
      }

      // 2. If not navigated via inline form, look for signup navigation links
      if (!navigatedToSignup) {
        const signupLinks = [
          'a[href*="signup" i]',
          'a[href*="register" i]',
          'a:has-text("Signup")',
          'a:has-text("Sign up")',
          'a:has-text("Register")',
          'a:has-text("Daftar")',
          'a:has-text("New User")',
        ];
        for (const sel of signupLinks) {
          try {
            const loc = page.locator(sel).first();
            if (await loc.isVisible({ timeout: 1000 })) {
              console.log(`[${role.name}] Found signup navigation link (${sel}), exploring signup state...`);
              await loc.click();
              await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });
              navigatedToSignup = true;
              break;
            }
          } catch {
            /* ignore */
          }
        }
      }

      // 3. If no link, check standard signup URLs
      if (!navigatedToSignup) {
        for (const path of ['/signup', '/register']) {
          try {
            const signupUrl = new URL(path, cfg.target.base_url).toString();
            const res = await page.goto(signupUrl, { timeout: 10000 }).catch(() => null);
            if (res && res.status() < 400) {
              await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });
              navigatedToSignup = true;
              break;
            }
          } catch {
            /* ignore */
          }
        }
      }

      if (navigatedToSignup) {
        const signupStateId = await discoverState(
          page,
          db,
          cfg,
          runId,
          roleId,
          1,
          registry,
          preLoginStateId,
        );
        console.log(`[${role.name}] Discovered Signup state (ID: ${signupStateId}, URL: ${page.url()})`);
        if (preLoginStateId && signupStateId && preLoginStateId !== signupStateId) {
          const { createTransition } = await import('../store/repos/index.js');
          const { nowIso } = await import('../util/index.js');
          createTransition(db, {
            run_id: runId,
            role_id: roleId,
            from_state_id: preLoginStateId,
            to_state_id: signupStateId,
            element_id: null,
            action: 'click',
            outcome: 'navigated',
            outcome_detail: transitionDetail,
            opened_new_tab: 0,
            replay_json: '[]',
            url_before: role.login_url,
            url_after: page.url(),
            http_status: 200,
            duration_ms: 0,
            observed_at: nowIso(),
          });
        }
        drainRequests(signupStateId);
      }
    } else {
      console.log(`[${role.name}] Login successful. Landed on: ${page.url()}`);

      // 3. Discover post-login landing page
      const postLoginStateId = await discoverState(
        page,
        db,
        cfg,
        runId,
        roleId,
        preLoginStateId ? 1 : 0,
        registry,
        preLoginStateId,
      );

      // 4. Record transition connecting login state to landing state
      if (preLoginStateId && postLoginStateId && preLoginStateId !== postLoginStateId) {
        const { createTransition } = await import('../store/repos/index.js');
        const { nowIso } = await import('../util/index.js');
        createTransition(db, {
          run_id: runId,
          role_id: roleId,
          from_state_id: preLoginStateId,
          to_state_id: postLoginStateId,
          element_id: null,
          action: 'click',
          outcome: 'navigated',
          outcome_detail: 'Form login authenticated',
          opened_new_tab: 0,
          replay_json: '[]',
          url_before: role.login_url,
          url_after: page.url(),
          http_status: 200,
          duration_ms: 0,
          observed_at: nowIso(),
        });
      }
      drainRequests(postLoginStateId);
    }
  } else if (auth) {
    console.log(`[${role.name}] Performing login...`);
    const success = await auth.login(page, page.context());
    if (!success) throw new Error(`Login failed for role ${role.name}`);
    console.log(`[${role.name}] Login successful. Landed on: ${page.url()}`);

    // Discover the post-login landing page
    const postLoginStateId = await discoverState(page, db, cfg, runId, roleId, 0, registry);
    drainRequests(postLoginStateId);
  }

  let processedCount = 0;
  let lastLogTime = startTime;
  let lastLogStep = 0;
  const maxActions = cfg.limits.max_actions_per_state * cfg.limits.max_states;

  // 1. Bootstrap: Discover seed URLs
  for (const seed of role.seed_urls) {
    if (auth && (seed === '/' || seed === '')) {
      // Already discovered post-login landing page above, avoid bouncing back to login page
      continue;
    }
    try {
      const targetUrl = new URL(seed, cfg.target.base_url).toString();
      console.log(`[${role.name}] Visiting seed URL: ${targetUrl}`);
      await page.goto(targetUrl, { timeout: cfg.timing.navigation_timeout_ms });
      await waitForStable(page, { settleMs: cfg.timing.settle_ms, maxWaitMs: cfg.timing.stable_max_wait_ms });

      const seedStateId = await discoverState(page, db, cfg, runId, roleId, 0, registry);
      drainRequests(seedStateId);
    } catch (e) {
      console.warn(`[${role.name}] Failed to discover seed URL ${seed}:`, e);
    }
  }

  // 2. Main exploration loop
  while (processedCount < maxActions) {
    // P1: max_run_minutes timeout guard
    const elapsedMs = Date.now() - startTime;
    if (elapsedMs >= maxRunMs) {
      const elapsedMin = Math.round(elapsedMs / 60000);
      console.log(`[${role.name}] ⏱ Time limit reached (${elapsedMin}/${cfg.limits.max_run_minutes} min). Terminating exploration gracefully.`);
      db.prepare(`UPDATE runs SET stop_reason = 'time_limit_reached' WHERE id = ? AND stop_reason IS NULL`).run(runId);
      break;
    }

    // Strict max_states Hard Stop — stop exploration immediately once limit is reached
    const currentStateCount = registry.size();
    if (currentStateCount >= cfg.limits.max_states) {
      console.log(`[${role.name}] ⚠️ max_states limit (${cfg.limits.max_states}) reached (${currentStateCount} states). Halting exploration.`);
      db.prepare(`UPDATE runs SET stop_reason = 'max_states_reached' WHERE id = ? AND stop_reason IS NULL`).run(runId);
      break;
    }

    const item = frontier.next(runId, roleId);
    if (!item) break; // Queue empty

    if (item.depth > cfg.limits.max_depth) {
      frontier.mark(item.id, 'skipped', 'max depth exceeded');
      continue;
    }

    // Realtime step progress logging with speed telemetry (every 10 steps)
    if (processedCount % 10 === 0) {
      const now = Date.now();
      const totalElapsedSec = Math.round((now - startTime) / 1000);
      const totalMin = Math.floor(totalElapsedSec / 60);
      const totalSec = totalElapsedSec % 60;
      const totalLabel = totalMin > 0 ? `${totalMin}m${totalSec}s` : `${totalSec}s`;

      const stepDelta = (processedCount + 1) - lastLogStep;
      const batchMs = now - lastLogTime;
      const batchSec = Math.round(batchMs / 1000);
      const speedPerAct = (stepDelta > 0 && batchMs > 0)
        ? (batchMs / 1000 / stepDelta).toFixed(1)
        : '0.0';

      lastLogTime = now;
      lastLogStep = processedCount + 1;

      console.log(
        `[${role.name}] 🔍 Step ${processedCount + 1}/${maxActions} | States: ${currentStateCount}/${cfg.limits.max_states} | Speed: ${speedPerAct}s/act (+${batchSec}s batch) | Total: ${totalLabel} | URL: ${page.url().replace(/^https?:\/\/[^/]+/, '')}`,
      );
    }

    // M5: Cloudflare check
    const challenge = await detectChallenge(page);
    if (challenge.detected) {
      strikeCounter.record();
      if (strikeCounter.exceeded) {
         throw new Error('Cloudflare challenge detected 3 times. Stopping execution as per safety rules.');
      }
      frontier.mark(item.id, 'skipped', `cloudflare challenge: ${challenge.reason}`);
      continue;
    } else {
      strikeCounter.reset();
    }

    try {
      if (auth) {
        const valid = await auth.isSessionValid(page);
        if (!valid) {
          await auth.login(page, page.context());
        }
      }

      await processItem(item, page, db, cfg, registry, recorder);
      frontier.mark(item.id, 'done');
    } catch (e) {
      const errMsg = e instanceof ActionError || e instanceof ReplayError ? e.message : String(e);
      let status: 'failed' | 'skipped' = 'failed';
      let note = errMsg;

      // Bug 9.5.E: If element could not be located on the page and is associated with a modal context,
      // mark it as 'skipped' with note 'requires_modal_context' instead of 'failed'.
      if (errMsg.includes('could not be located')) {
        const el = db.prepare('SELECT element_key FROM elements WHERE id = ?').get(item.element_id) as { element_key: string } | undefined;
        const st = getState(db, item.state_id);
        const isModalContext = (st && st.kind !== 'page') || /modal|login|signup|signin|examplemodal|videomodal/i.test(el?.element_key || '');
        if (isModalContext) {
          status = 'skipped';
          note = 'requires_modal_context';
        }
      }

      frontier.mark(item.id, status, note);
    }

    processedCount++;
  }

  const totalElapsedSec = Math.round((Date.now() - startTime) / 1000);
  console.log(
    `[${role.name}] ✅ Exploration complete. ${processedCount} actions processed in ${totalElapsedSec}s. States discovered: ${registry.size()}.`,
  );

  recorder.detach();
}

