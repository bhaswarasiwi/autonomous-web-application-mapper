import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { detectGroup } from '../../src/extract/groups.js';

describe('detectGroup', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
  });

  afterAll(async () => {
    await page.close();
    await browser.close();
  });

  it('exempts semantic category navigation links from group sampling (Bug #2 / Phase 9.5.B)', async () => {
    await page.setContent(`
      <div class="list-group">
        <a href="#" class="list-group-item">CATEGORIES</a>
        <a href="#" class="list-group-item">Phones</a>
        <a href="#" class="list-group-item">Laptops</a>
        <a href="#" class="list-group-item">Monitors</a>
      </div>
    `);

    const phoneLink = page.locator('a:has-text("Phones")');
    const groupInfo = await detectGroup(phoneLink);

    // Semantic category nav should NOT be classified as a repeated group (groupInfo === null)
    // so every category gets explored rather than sampled away.
    expect(groupInfo).toBeNull();
  });

  it('detects layout navigation in header/nav', async () => {
    await page.setContent(`
      <nav>
        <a href="/">Home</a>
        <a href="/cart">Cart</a>
        <a href="/contact">Contact</a>
      </nav>
    `);

    const homeLink = page.locator('a:has-text("Home")');
    const groupInfo = await detectGroup(homeLink);

    expect(groupInfo).not.toBeNull();
    expect(groupInfo?.groupKey).toBe('layout.nav');
    expect(groupInfo?.groupSize).toBe(3);
  });

  it('detects product cards as repeated groups', async () => {
    await page.setContent(`
      <div class="features_items">
        <div class="col-sm-4">
          <div class="product-image-wrapper">
            <a href="/product_details/1">View Details</a>
          </div>
        </div>
        <div class="col-sm-4">
          <div class="product-image-wrapper">
            <a href="/product_details/2">View Details</a>
          </div>
        </div>
      </div>
    `);

    const productLink = page.locator('a:has-text("View Details")').first();
    const groupInfo = await detectGroup(productLink);

    expect(groupInfo).not.toBeNull();
    expect(groupInfo?.groupKey).toBe('card.product_details');
    expect(groupInfo?.groupSize).toBeGreaterThanOrEqual(2);
  });
});
