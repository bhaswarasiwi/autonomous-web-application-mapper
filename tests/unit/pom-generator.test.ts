import { describe, it, expect } from 'vitest';
import {
  sanitizeIdentifier,
  toMethodName,
  locatorToCode,
  generateBasePage,
  generatePageClass,
  generatePomSuite,
} from '../../src/report/pom-generator.js';
import type { NodePack } from '../../src/report/noding.js';

describe('POM Generator: Helpers', () => {
  it('sanitizes identifiers into valid camelCase variables', () => {
    expect(sanitizeIdentifier('Username Input')).toBe('usernameInput');
    expect(sanitizeIdentifier('login-button')).toBe('loginButton');
    expect(sanitizeIdentifier('123item')).toBe('item123item');
    expect(sanitizeIdentifier('   ')).toBe('item');
  });

  it('strips dynamic catalog counters from identifiers', () => {
    expect(sanitizeIdentifier('(6) POLO')).toBe('polo');
    expect(sanitizeIdentifier('(6)Polo')).toBe('polo');
    expect(sanitizeIdentifier('6 POLO')).toBe('polo');
    expect(sanitizeIdentifier('(5) H&M')).toBe('hM');
    expect(sanitizeIdentifier('3 MAST HARBOUR')).toBe('mastHarbour');
    expect(sanitizeIdentifier('Babyhug (4)')).toBe('babyhug');
  });

  it('builds clean method names', () => {
    expect(toMethodName('fill', 'Username')).toBe('fillUsername');
    expect(toMethodName('click', 'Submit Button')).toBe('clickSubmitButton');
  });

  it('formats locator expressions to Playwright syntax', () => {
    expect(locatorToCode('testid', 'login-btn')).toContain('this.page.locator("login-btn")');
    expect(locatorToCode('text', 'Submit')).toContain('this.page.getByText("Submit")');
    expect(locatorToCode('label', 'Password')).toContain('this.page.getByLabel("Password")');
  });
});

describe('POM Generator: Page Generation', () => {
  const samplePack: NodePack = {
    stateId: 1,
    className: 'LoginPage',
    title: 'Login',
    routeTemplate: '/login',
    urlRaw: 'https://example.com/login',
    depth: 0,
    kind: 'page',
    anchorLocator: { strategy: 'testid', expression: 'login-logo', stabilityScore: 0.99, fragile: false },
    elements: [
      {
        id: 1,
        tag: 'input',
        role: 'textbox',
        name: 'Username',
        logicalName: 'Username',
        inputType: 'text',
        isDestructive: false,
        bestLocatorRank: 1,
        bestLocator: { strategy: 'testid', expression: 'user-name', stabilityScore: 0.9, fragile: false },
      },
      {
        id: 2,
        tag: 'button',
        role: 'button',
        name: 'Login Button',
        logicalName: 'Login Button',
        inputType: null,
        isDestructive: false,
        bestLocatorRank: 1,
        bestLocator: { strategy: 'testid', expression: 'login-button', stabilityScore: 0.95, fragile: false },
      },
    ],
    outgoingTransitions: [],
    incomingTransitions: [],
    domainApis: [],
  };

  it('generates BasePage class with core methods', () => {
    const baseCode = generateBasePage();
    expect(baseCode).toContain('export abstract class BasePage');
    expect(baseCode).toContain('abstract isLoaded(): Promise<void>;');
    expect(baseCode).toContain('async goto(');
  });

  it('generates complete typed Page class from NodePack', () => {
    const pageCode = generatePageClass(samplePack);
    expect(pageCode).toContain('export class LoginPage extends BasePage');
    expect(pageCode).toContain('readonly username: Locator;');
    expect(pageCode).toContain('readonly loginButton: Locator;');
    expect(pageCode).toContain('await expect(this.page.locator("login-logo")).toBeVisible({ timeout: this.defaultTimeout });');
    expect(pageCode).toContain('async fillUsername(value: string): Promise<void>');
    expect(pageCode).toContain('async assertValidUsername(expectValid: boolean): Promise<void>');
    expect(pageCode).toContain('async clickLoginButton(): Promise<void>');
    expect(pageCode).toContain('async navigateTo(): Promise<void>');
  });

  it('annotates fragile locators with @fragile comment and computes testability score', () => {
    const packWithFragile: NodePack = {
      ...samplePack,
      elements: [
        {
          id: 3,
          tag: 'button',
          role: 'button',
          name: 'Fallback Button',
          logicalName: 'Fallback Button',
          inputType: null,
          isDestructive: false,
          bestLocatorRank: 5,
          bestLocator: { strategy: 'text', expression: 'Click Me', stabilityScore: 0.6, fragile: true },
        },
      ],
    };

    const code = generatePageClass(packWithFragile);
    expect(code).toContain('// @fragile – no data-testid found');
    expect(code).toContain('Testability score: 0%');
  });

  it('annotates anonymous elements with @untestable and suppresses action methods for layout divs', () => {
    const packWithAnon: NodePack = {
      ...samplePack,
      elements: [
        {
          id: 99,
          tag: 'div',
          role: null,
          name: 'div_99',
          logicalName: 'div_99',
          inputType: null,
          isDestructive: false,
          bestLocatorRank: 6,
          bestLocator: { strategy: 'css', expression: 'div > div', stabilityScore: 0.3, fragile: true },
          isAnonymous: true,
        },
      ],
    };

    const code = generatePageClass(packWithAnon);
    expect(code).toContain('// @untestable – anonymous element without stable accessible name or testid');
    expect(code).not.toContain('async clickDiv99');
    expect(code).toContain('1 anonymous element(s) flagged @untestable');
  });

  it('generates suite bundle with pages/index.ts barrel export', () => {
    const suite = generatePomSuite([samplePack]);
    expect(suite.length).toBe(3); // BasePage, LoginPage, index.ts
    const indexFile = suite.find((f) => f.path === 'pages/index.ts');
    expect(indexFile?.content).toContain("export { LoginPage } from './LoginPage.js';");
    expect(indexFile?.content).toContain("export { BasePage } from './BasePage.js';");
  });
});
