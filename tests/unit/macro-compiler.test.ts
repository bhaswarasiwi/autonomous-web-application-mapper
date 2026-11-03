import { describe, it, expect } from 'vitest';
import {
  compileMacroToPlaywright,
  generateOfficialMacroSuite,
  OFFICIAL_MACRO_TEST_CASES,
  type MacroTestCase,
} from '../../src/report/macro-compiler.js';

describe('Macro DSL Compiler', () => {
  it('provides built-in official test cases covering auth, catalog, and forms', () => {
    expect(OFFICIAL_MACRO_TEST_CASES.length).toBeGreaterThanOrEqual(6);
    const ids = OFFICIAL_MACRO_TEST_CASES.map((tc) => tc.id);
    expect(ids).toContain('TC1');
    expect(ids).toContain('TC2');
    expect(ids).toContain('TC3');
    expect(ids).toContain('TC6');
    expect(ids).toContain('TC8');
    expect(ids).toContain('TC9');
    expect(ids).toContain('TC18');
    expect(ids).toContain('TC12');
    expect(ids).toContain('TC14');
    expect(ids).toContain('TC21');
  });

  it('compiles a seeded auth macro test case into an executable Playwright spec', () => {
    const tc2 = OFFICIAL_MACRO_TEST_CASES.find((tc) => tc.id === 'TC2')!;
    const spec = compileMacroToPlaywright(tc2);

    expect(spec).toContain("import { test, expect } from '../../fixtures/api-fixtures.js';");
    expect(spec).toContain("test.describe('TC2: Login User with correct email and password'");
    expect(spec).toContain('async ({ page, apiHelper, seededUser }) => {');
    expect(spec).toContain('await page.goto("/login");');
    expect(spec).toContain('await page.locator("input[data-qa=\\"login-email\\"]").first().fill(seededUser.email);');
    expect(spec).toContain('await page.locator("input[data-qa=\\"login-password\\"]").first().fill(seededUser.password);');
    expect(spec).toContain('await page.locator("button[data-qa=\\"login-button\\"]").first().click();');
    expect(spec).toContain('await expect(page).toHaveURL(new RegExp("/"));');
    expect(spec).toContain('await expect(page.locator("a:has-text(\\"Logged in as\\")").first()).toBeVisible();');
  });

  it('compiles an unseeded catalog macro into a clean Playwright spec', () => {
    const customMacro: MacroTestCase = {
      id: 'TC_CUSTOM',
      title: 'Search and Filter Flow',
      tags: ['@smoke'],
      preconditions: { startUrl: '/products' },
      steps: [
        { action: 'goto', value: '/products', description: 'Go to products' },
        { action: 'fill', target: '#search', value: 'jeans', description: 'Search jeans' },
        { action: 'click', target: '#submit', description: 'Submit' },
        { action: 'assert_visible', target: '.results', description: 'Verify results visible' },
        { action: 'assert_text', target: '.header', value: 'Search Results', description: 'Verify header' },
      ],
    };

    const spec = compileMacroToPlaywright(customMacro);
    expect(spec).toContain('async ({ page }) => {');
    expect(spec).toContain('await page.goto("/products");');
    expect(spec).toContain('await page.locator("#search").first().fill("jeans");');
    expect(spec).toContain('await page.locator("#submit").first().click();');
    expect(spec).toContain('await expect(page.locator(".results").first()).toBeVisible();');
    expect(spec).toContain('await expect(page.locator(".header").first()).toContainText("Search Results");');
  });

  it('generates full official macro suite files bundle', () => {
    const suite = generateOfficialMacroSuite();
    expect(suite.length).toBe(OFFICIAL_MACRO_TEST_CASES.length);
    expect(suite[0]?.path).toMatch(/^tests\/official\/tc1_/);
    expect(suite[1]?.path).toMatch(/^tests\/official\/tc2_/);
  });
});
