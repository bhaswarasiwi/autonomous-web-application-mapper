import type { BrowserContext } from 'playwright';
import { ScopeGuard } from '../scope/scope-guard.js';
import type { AppConfig } from '../config/schema.js';

/**
 * Abort out-of-scope main-frame navigations and call onExternal for recording.
 * Sub-resource requests from third-party origins are allowed (recorded separately).
 * Spec §8.2
 */
export function attachNavigationGuard(
  context: BrowserContext,
  cfg: AppConfig,
  onExternal?: (url: string) => void,
): void {
  const guard = new ScopeGuard(cfg);

  context.route('**', async (route) => {
    const req = route.request();
    const url = req.url();
    const resourceType = req.resourceType();
    const isNav = req.isNavigationRequest();

    // Only gate main-frame document navigations
    if (resourceType === 'document' && isNav) {
      const result = guard.classify(url, {
        resourceType,
        isMainFrame: true,
        isNavigationRequest: isNav,
      });

      if (result !== 'in_scope') {
        onExternal?.(url);
        await route.abort('blockedbyclient').catch(() => undefined);
        return;
      }
    }

    await route.continue().catch(() => undefined);
  });
}
