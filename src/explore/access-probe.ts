import type { Page } from 'playwright';
import type { Db } from '../store/db.js';
import type { AppConfig, RoleConfig } from '../config/schema.js';
import { createAuthStrategy } from './orchestrator.js';

/**
 * Access probe post-crawl. Spec §8.14.
 * Visits each state URL that the role did NOT discover itself.
 */
export async function runAccessProbes(
  role: RoleConfig,
  page: Page,
  db: Db,
  runId: number,
  roleId: number,
  cfg: AppConfig,
): Promise<void> {
  if (!cfg.access_probe.enabled || role.auth === 'none') return;

  // States discovered by other roles that have url_restorable = 1
  const targets = db.prepare(`
    SELECT s.id, s.url_raw 
    FROM states s
    LEFT JOIN state_access sa ON s.id = sa.state_id AND sa.role_id = ?
    WHERE s.run_id = ? AND s.url_restorable = 1 AND sa.state_id IS NULL
    LIMIT ?
  `).all(roleId, runId, cfg.access_probe.max_per_role) as { id: number, url_raw: string }[];

  if (targets.length === 0) return;

  const auth = createAuthStrategy(role, cfg);
  if (auth) {
    const valid = await auth.isSessionValid(page);
    if (!valid) await auth.login(page, page.context());
  }

  for (const target of targets) {
    try {
      const res = await page.goto(target.url_raw, { timeout: cfg.timing.navigation_timeout_ms });
      const status = res?.status() ?? null;
      
      db.prepare(`
        INSERT INTO access_probes (run_id, role_id, target_state_id, http_status)
        VALUES (?, ?, ?, ?)
      `).run(runId, roleId, target.id, status);
      
    } catch {
      // Ignore navigation failures during probe
    }
  }
}
