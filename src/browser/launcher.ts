import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { AppConfig } from '../config/schema.js';

export interface LaunchResult {
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export async function launchBrowser(
  cfg: AppConfig,
  storageStatePath?: string,
): Promise<LaunchResult> {
  const browser = await chromium.launch({
    headless: cfg.browser.headless,
    slowMo: cfg.browser.slow_mo_ms,
    args: [
      '--disable-animations',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });

  const contextOptions: Parameters<Browser['newContext']>[0] = {
    viewport: cfg.browser.viewport,
    locale: cfg.browser.locale,
    timezoneId: 'UTC',
    colorScheme: 'light',
    acceptDownloads: true,
    ignoreHTTPSErrors: false,
    javaScriptEnabled: true,
  };

  if (cfg.browser.extra_http_headers && Object.keys(cfg.browser.extra_http_headers).length > 0) {
    contextOptions.extraHTTPHeaders = cfg.browser.extra_http_headers;
  }

  if (storageStatePath) {
    contextOptions.storageState = storageStatePath;
  }

  const context = await browser.newContext(contextOptions);

  // Suppress CSS animations and transitions for stable DOM fingerprinting
  await context.addInitScript(() => {
    try {
      const injectNoAnim = () => {
        if (!document.head) return;
        const style = document.createElement('style');
        style.textContent = `
          *, *::before, *::after {
            animation: none !important;
            transition: none !important;
            caret-color: transparent !important;
          }
        `;
        document.head.appendChild(style);
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectNoAnim, { once: true });
      } else {
        injectNoAnim();
      }
    } catch { /* ignore init script injection errors */ }
  });

  // Inject MutationObserver script for M4
  const { OBSERVER_INIT_SCRIPT } = await import('../observe/init-script.js');
  await context.addInitScript(OBSERVER_INIT_SCRIPT);

  const page = await context.newPage();

  // Global Native Dialog Handler (Phase 9.4.2 / Bug #3 fix Phase 9.5.C)
  // Auto-accept alerts/confirms/prompts AND write to per-page __dialogQueue
  // so executor.ts can drain the queue for ui_observations without race conditions.
  const attachDialogHandler = (p: Page) => {
    p.on('dialog', async (d) => {
      // Push to queue BEFORE accepting so executor can drain it
      const queue = ((p as unknown as Record<string, unknown>).__dialogQueue ??= []) as Array<{ message: string; type: string }>;
      queue.push({ message: d.message(), type: d.type() });
      await d.accept().catch(() => null);
    });
  };

  // Phase 9.6.3: Auto-cancel downloads to prevent worker freeze / disk clutter
  const attachDownloadHandler = (p: Page) => {
    p.on('download', async (dl) => {
      await dl.cancel().catch(() => {});
    });
  };

  context.on('page', (p) => {
    attachDialogHandler(p);
    attachDownloadHandler(p);
  });
  attachDialogHandler(page);
  attachDownloadHandler(page);

  return { browser, context, page };
}

export async function closeBrowser(result: Pick<LaunchResult, 'browser'>): Promise<void> {
  await result.browser.close();
}
