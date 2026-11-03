import { describe, it, expect } from 'vitest';
import { computeStateFingerprint } from '../../src/state/fingerprint.js';
import { ConfigSchema } from '../../src/config/schema.js';
import { chromium, type Page } from 'playwright';

describe('computeStateFingerprint', () => {
  it('calls page.title and page.evaluate', async () => {
    let evaluateCalled = false;
    const mockPage = {
      title: async () => 'Test Page',
      evaluate: async () => {
        evaluateCalled = true;
        return { structure: 'body[div,p]', subViewToken: '' }; // mock dom structure
      },
    } as unknown as Page;

    const mockCfg = {
      fingerprint: { ignore_selectors: [], extra_selectors: [] },
    } as any;

    const res = await computeStateFingerprint(mockPage, '/test/{id}', mockCfg);

    expect(evaluateCalled).toBe(true);
    expect(res.fingerprint).toContain('/test/{id}::'); // route_template prefix
    expect(res.contentHash).toHaveLength(64); // sha256 length
  });

  it('produces distinct fingerprints when catalog items change via AJAX on identical URL (Phase 9.3.1)', async () => {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const cfg = ConfigSchema.parse({
      target: { base_url: 'http://localhost:4010', allowed_origins: ['http://localhost:4010'] },
    });
    try {
      // Sub-view 1: Phones
      await page.setContent(`
        <div id="tbodyid">
          <div class="col-lg-4"><h4 class="card-title">Samsung galaxy s6</h4></div>
          <div class="col-lg-4"><h4 class="card-title">Nokia lumia 1520</h4></div>
        </div>
      `);
      const fp1 = await computeStateFingerprint(page, '/', cfg);

      // Sub-view 2: Laptops
      await page.setContent(`
        <div id="tbodyid">
          <div class="col-lg-4"><h4 class="card-title">Sony vaio i5</h4></div>
          <div class="col-lg-4"><h4 class="card-title">Sony vaio i7</h4></div>
        </div>
      `);
      const fp2 = await computeStateFingerprint(page, '/', cfg);

      expect(fp1.fingerprint).not.toBe(fp2.fingerprint);
    } finally {
      await page.close();
      await browser.close();
    }
  });

  it('produces distinct fingerprint when modal overlay is open on identical base URL (Phase 9.5.A)', async () => {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const cfg = ConfigSchema.parse({
      target: { base_url: 'http://localhost:4010', allowed_origins: ['http://localhost:4010'] },
    });
    try {
      // Base page: modal closed
      await page.setContent(`
        <nav><a href="#login" id="login2">Log in</a></nav>
        <div class="modal fade" id="logInModal" style="display: none;">
          <div class="modal-dialog"><h5 class="modal-title">Log in</h5></div>
        </div>
      `);
      const fpClosed = await computeStateFingerprint(page, '/', cfg);

      // Modal open (Bootstrap .show or inline display: block)
      await page.setContent(`
        <nav><a href="#login" id="login2">Log in</a></nav>
        <div class="modal fade show" id="logInModal" role="dialog" style="display: block; opacity: 1;">
          <div class="modal-dialog"><h5 class="modal-title">Log in</h5></div>
        </div>
      `);
      const fpOpen = await computeStateFingerprint(page, '/', cfg);

      expect(fpOpen.fingerprint).not.toBe(fpClosed.fingerprint);
      expect(fpOpen.fingerprint).toContain('modal:log_in');
    } finally {
      await page.close();
      await browser.close();
    }
  });
});
