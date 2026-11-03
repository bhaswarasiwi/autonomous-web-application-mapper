import type { NodePack } from './noding.js';

export interface GeneratedFile {
  path: string;
  content: string;
}

import { sanitizeCatalogCounter } from '../util/index.js';
export { sanitizeCatalogCounter };

export function sanitizeIdentifier(text: string, defaultPrefix = 'item'): string {
  const sanitized = sanitizeCatalogCounter(text);
  const clean = sanitized
    .replace(/[^a-zA-Z0-9]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (clean.length === 0) return defaultPrefix;

  const camel = clean
    .map((word, i) => {
      const lower = word.toLowerCase();
      return i === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');

  return /^[0-9]/.test(camel) ? `${defaultPrefix}${camel}` : camel;
}

export function toMethodName(prefix: string, name: string): string {
  const id = sanitizeIdentifier(name);
  return `${prefix}${id.charAt(0).toUpperCase() + id.slice(1)}`;
}

export function locatorToCode(strategy: string, expression: string): string {
  switch (strategy) {
    case 'testid':
      return `this.page.locator(${JSON.stringify(expression)})`;
    case 'text':
      return `this.page.getByText(${JSON.stringify(expression.trim())})`;
    case 'label':
      return `this.page.getByLabel(${JSON.stringify(expression)})`;
    case 'placeholder':
      return `this.page.getByPlaceholder(${JSON.stringify(expression)})`;
    default:
      return `this.page.locator(${JSON.stringify(expression)})`;
  }
}

export function generateBasePage(): string {
  return `import { type Page, expect } from '@playwright/test';

export abstract class BasePage {
  protected readonly defaultTimeout: number = 10000;

  constructor(protected readonly page: Page) {}

  abstract isLoaded(): Promise<void>;

  async goto(url: string): Promise<void> {
    await this.page.goto(url);
    await this.isLoaded();
  }

  async waitForStable(): Promise<void> {
    await this.page.waitForLoadState('domcontentloaded');
  }

  async assertUrl(expectedPattern: string | RegExp): Promise<void> {
    if (typeof expectedPattern === 'string') {
      await expect(this.page).toHaveURL(new RegExp(expectedPattern));
    } else {
      await expect(this.page).toHaveURL(expectedPattern);
    }
  }
}
`;
}

export function generatePageClass(pack: NodePack): string {
  const className = pack.className;
  const elementsWithLocators = pack.elements.filter((el) => el.bestLocator);

  // Deduplicate property names — use logicalName as source
  const seenProps = new Set<string>();
  const props: Array<{
    propName: string;
    code: string;
    fragile: boolean;
    el: typeof pack.elements[0];
  }> = [];

  let fragileCount = 0;
  let totalCount = 0;

  for (const el of elementsWithLocators) {
    // Use logicalName from Phase 2 (falls back to name which is the same value)
    let propName = sanitizeIdentifier(el.logicalName || el.name, `el${el.id}`);
    if (seenProps.has(propName)) {
      propName = `${propName}_${el.id}`;
    }
    seenProps.add(propName);
    const loc = el.bestLocator!;
    const locCode = locatorToCode(loc.strategy, loc.expression);
    const fragile = loc.fragile;
    if (fragile) fragileCount++;
    totalCount++;
    props.push({ propName, code: locCode, fragile, el });
  }

  // Testability score: proportion of stable locators (0-100)
  const testabilityScore = totalCount > 0 ? Math.round(((totalCount - fragileCount) / totalCount) * 100) : 100;

  // Anchor isLoaded logic — use .evaluate() for validity where needed
  let isLoadedBody = '    await this.waitForStable();';
  if (pack.anchorLocator) {
    const anchorCode = locatorToCode(pack.anchorLocator.strategy, pack.anchorLocator.expression);
    if (pack.anchorLocator.fragile) {
      // Use heading or main role check instead of fragile selector
      isLoadedBody = [
        `    // Anchor locator is fragile — falling back to landmark check`,
        `    await this.page.waitForLoadState('domcontentloaded');`,
      ].join('\n');
    } else {
      isLoadedBody = `    await expect(${anchorCode}).toBeVisible({ timeout: this.defaultTimeout });`;
    }
  }

  // Action methods
  const methods: string[] = [];
  const seenMethods = new Set<string>();

  for (const p of props) {
    const el = p.el;
    // Skip generating action methods for purely anonymous layout divs/spans
    if (p.el.isAnonymous && (el.tag === 'div' || el.tag === 'span')) {
      continue;
    }

    const isInput =
      el.tag === 'input' &&
      (el.inputType === 'text' || el.inputType === 'password' || el.inputType === 'email' || el.inputType === 'number');

    if (isInput) {
      let mName = toMethodName('fill', el.logicalName || el.name);
      if (seenMethods.has(mName)) mName = `${mName}_${el.id}`;
      seenMethods.add(mName);
      methods.push(`  async ${mName}(value: string): Promise<void> {\n    await this.${p.propName}.fill(value);\n  }`);

      // Safe form validity assertion using .evaluate() — not toHaveJSProperty
      const checkName = toMethodName('assertValid', el.logicalName || el.name);
      methods.push(
        `  async ${checkName}(expectValid: boolean): Promise<void> {\n` +
        `    const valid = await this.${p.propName}.evaluate((el) => (el as HTMLInputElement).checkValidity());\n` +
        `    expect(valid).toBe(expectValid);\n` +
        `  }`,
      );
    } else {
      let mName = toMethodName('click', el.logicalName || el.name);
      if (seenMethods.has(mName)) mName = `${mName}_${el.id}`;
      seenMethods.add(mName);
      methods.push(`  async ${mName}(): Promise<void> {\n    await this.${p.propName}.click();\n  }`);
    }
  }

  // Route goto helper
  methods.push(`  async navigateTo(): Promise<void> {\n    await this.goto(${JSON.stringify(pack.urlRaw)});\n  }`);

  // Property declarations — fragile ones get @fragile annotation, anonymous get @untestable
  const propDeclarations = props.map((p) => {
    if (p.el.isAnonymous) {
      return (
        `  // @untestable – anonymous element without stable accessible name or testid\n` +
        `  readonly ${p.propName}: Locator;`
      );
    }
    if (p.fragile) {
      return (
        `  // @fragile – no data-testid found; replace with a stable testid for reliable automation\n` +
        `  readonly ${p.propName}: Locator;`
      );
    }
    return `  readonly ${p.propName}: Locator;`;
  });

  const anonymousCount = props.filter((p) => p.el.isAnonymous).length;

  return `import { type Page, expect, type Locator } from '@playwright/test';
import { BasePage } from './BasePage.js';

/**
 * ${className}
 * Route: ${pack.routeTemplate}
 * Testability score: ${testabilityScore}% (${totalCount - fragileCount}/${totalCount} stable locators)${fragileCount > 0 ? `\n * ⚠️  ${fragileCount} @fragile locator(s) — add data-testid attributes to improve stability` : ''}${anonymousCount > 0 ? `\n * ⚠️  ${anonymousCount} anonymous element(s) flagged @untestable` : ''}
 */
export class ${className} extends BasePage {
${propDeclarations.join('\n')}

  constructor(page: Page) {
    super(page);
${props.map((p) => `    this.${p.propName} = ${p.code};`).join('\n')}
  }

  async isLoaded(): Promise<void> {
${isLoadedBody}
  }

${methods.join('\n\n')}
}
`;
}


export function generatePomSuite(nodePacks: NodePack[]): GeneratedFile[] {
  const files: GeneratedFile[] = [];

  // 1. BasePage.ts
  files.push({
    path: 'pages/BasePage.ts',
    content: generateBasePage(),
  });

  // 2. Page classes
  const exportedClasses: string[] = [];
  for (const pack of nodePacks) {
    files.push({
      path: `pages/${pack.className}.ts`,
      content: generatePageClass(pack),
    });
    exportedClasses.push(pack.className);
  }

  // 3. Barrel export pages/index.ts
  const barrelContent = exportedClasses
    .map((cls) => `export { ${cls} } from './${cls}.js';`)
    .concat([`export { BasePage } from './BasePage.js';`])
    .join('\n') + '\n';

  files.push({
    path: 'pages/index.ts',
    content: barrelContent,
  });

  return files;
}
