import { describe, it, expect } from 'vitest';
import { detectGroup } from '../../src/extract/groups.js';
import { ChallengeStrikeCounter } from '../../src/browser/challenge-detector.js';

// detectGroup requires a real Playwright Locator (browser-only),
// so we test the module export and the pure ChallengeStrikeCounter logic here.

describe('detectGroup exports', () => {
  it('is a function', () => {
    expect(typeof detectGroup).toBe('function');
  });
});

describe('ChallengeStrikeCounter', () => {
  it('starts at 0 strikes', () => {
    const counter = new ChallengeStrikeCounter();
    expect(counter.count).toBe(0);
    expect(counter.exceeded).toBe(false);
  });

  it('records strikes', () => {
    const counter = new ChallengeStrikeCounter(3);
    counter.record();
    counter.record();
    expect(counter.count).toBe(2);
    expect(counter.exceeded).toBe(false);
  });

  it('exceeds after maxStrikes', () => {
    const counter = new ChallengeStrikeCounter(3);
    counter.record();
    counter.record();
    counter.record();
    expect(counter.exceeded).toBe(true);
  });

  it('custom maxStrikes', () => {
    const counter = new ChallengeStrikeCounter(1);
    counter.record();
    expect(counter.exceeded).toBe(true);
  });

  it('resets correctly', () => {
    const counter = new ChallengeStrikeCounter(3);
    counter.record();
    counter.record();
    counter.reset();
    expect(counter.count).toBe(0);
    expect(counter.exceeded).toBe(false);
  });
});

describe('launchBrowser with Global Native Dialog Handler (Phase 9.4.2)', () => {
  it('automatically accepts native alert without hanging execution', async () => {
    const { launchBrowser, closeBrowser } = await import('../../src/browser/launcher.js');
    const { ConfigSchema } = await import('../../src/config/schema.js');
    const cfg = ConfigSchema.parse({
      target: { base_url: 'http://localhost:4010', allowed_origins: ['http://localhost:4010'] },
      browser: { headless: true },
    });
    const result = await launchBrowser(cfg);
    try {
      await result.page.setContent(`
        <button id="alertBtn" onclick="alert('Product added.')">Add to Cart</button>
      `);
      // Clicking the button triggers window.alert. Without a dialog listener, page action or evaluate would hang.
      await result.page.click('#alertBtn');
      const queue = ((result.page as unknown as Record<string, unknown>).__dialogQueue as Array<{ message: string; type: string }> | undefined) ?? [];
      expect(queue.length).toBeGreaterThanOrEqual(1);
      expect(queue[0]?.message).toBe('Product added.');
    } finally {
      await closeBrowser(result);
    }
  });
});
