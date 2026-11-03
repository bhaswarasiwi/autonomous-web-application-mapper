import type { Page } from 'playwright';

/**
 * Wait until the DOM is stable and network activity has settled.
 * Spec §8.9 & Phase 9.2.1: Dual-Barrier Stabilization (Network Barrier + Mutation Barrier)
 * 1. Network Barrier: Wait for pending in-flight requests (AJAX/Fetch) to complete.
 * 2. DOM Mutation Barrier: Wait for DOM mutation silence (400ms quiet window) so async hydration settles.
 */
export async function waitForStable(
  page: Page,
  opts: { settleMs?: number; maxWaitMs?: number } = {},
): Promise<void> {
  const settleMs = opts.settleMs ?? 400;
  const maxWaitMs = opts.maxWaitMs ?? 5000;
  const start = Date.now();

  // Barrier 1: Network In-Flight Barrier (wait for active AJAX/fetch requests to complete)
  const networkBudget = Math.min(Math.max(1000, maxWaitMs - 1000), 3000);
  await page.waitForLoadState('networkidle', { timeout: networkBudget }).catch(() => undefined);

  // Compute remaining budget for DOM mutation silence
  const elapsed = Date.now() - start;
  const remainingBudget = Math.max(500, maxWaitMs - elapsed);

  // Barrier 2: DOM Mutation Barrier (wait for DOM mutation silence after hydration)
  await page
    .evaluate(
      ({ settle, max }: { settle: number; max: number }) =>
        new Promise<void>((resolve) => {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const reset = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
              observer.disconnect();
              resolve();
            }, settle);
          };
          const observer = new MutationObserver(reset);
          observer.observe(document.body ?? document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true,
          });

          // Initial quiet timer
          timer = setTimeout(() => {
            observer.disconnect();
            resolve();
          }, settle);

          // Hard cap timeout
          setTimeout(() => {
            observer.disconnect();
            resolve();
          }, max);
        }),
      { settle: settleMs, max: remainingBudget },
    )
    .catch(() => undefined);
}
