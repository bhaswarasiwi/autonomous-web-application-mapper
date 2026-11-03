/**
 * Generate ranked locator candidates for an interactive element. Spec §8.5.
 * Ranking: testid(1.0) > role(0.9) > label(0.85) > placeholder(0.8) > text(0.7) > css(0.6) > xpath(0.5)
 */
import type { Page, Locator } from 'playwright';
import { sanitizeCatalogCounter } from '../util/index.js';

export type LocatorStrategy =
  | 'testid'
  | 'role'
  | 'label'
  | 'placeholder'
  | 'text'
  | 'css'
  | 'xpath';

export interface LocatorCandidate {
  strategy: LocatorStrategy;
  expression: string;
  stabilityScore: number;
  uniqueInState: boolean;
}

const STRATEGY_SCORES: Record<LocatorStrategy, number> = {
  testid: 1.0,
  role: 0.9,
  label: 0.85,
  placeholder: 0.8,
  text: 0.7,
  css: 0.6,
  xpath: 0.5,
};

export function getStrategyScore(strategy: LocatorStrategy): number {
  return STRATEGY_SCORES[strategy];
}

export async function generateLocators(
  page: Page,
  el: Locator,
  customTestIdAttr?: string,
): Promise<LocatorCandidate[]> {
  const candidates: LocatorCandidate[] = [];

  // 1. Configured test id attribute + standard data-testid / data-qa / data-cy / data-test
  const testIdAttrs = customTestIdAttr
    ? [customTestIdAttr, 'data-testid', 'data-qa', 'data-cy', 'data-test']
    : ['data-testid', 'data-qa', 'data-cy', 'data-test'];
  const uniqueAttrs = [...new Set(testIdAttrs)];

  for (const attr of uniqueAttrs) {
    const val = await el.getAttribute(attr).catch(() => null);
    if (val) {
      const expr = `[${attr}="${val}"]`;
      const count = await page.locator(expr).count().catch(() => 0);
      candidates.push({
        strategy: 'testid',
        expression: expr,
        stabilityScore: count === 1 ? 1.0 : 0.85,
        uniqueInState: count === 1,
      });
      break;
    }
  }

  // 2. ARIA role + accessible name
  const tag = await el.evaluate((n: Element) => n.tagName.toLowerCase()).catch(() => '');
  const ariaLabel = await el.getAttribute('aria-label').catch(() => null);
  const innerText = await el.innerText().catch(() => '');
  const rawText = ariaLabel || innerText;
  const cleanName = sanitizeCatalogCounter(rawText);
  const name = cleanName.trim().slice(0, 50).replace(/"/g, "'");

  if (name) {
    const roleAttr = await el.getAttribute('role').catch(() => null);
    const roleStr = roleAttr || tag;
    if (roleStr) {
      candidates.push({
        strategy: 'role',
        expression: `${roleStr}[name="${name}"]`,
        stabilityScore: 0.9,
        uniqueInState: true,
      });
    }
  }

  // 3. label[for=id]
  const inputId = await el.getAttribute('id').catch(() => null);
  if (inputId) {
    const labelCount = await page.locator(`label[for="${inputId}"]`).count().catch(() => 0);
    if (labelCount > 0) {
      const labelText = await page
        .locator(`label[for="${inputId}"]`)
        .first()
        .innerText()
        .catch(() => '');
      if (labelText.trim()) {
        candidates.push({
          strategy: 'label',
          expression: `label="${labelText.trim().slice(0, 50)}"`,
          stabilityScore: 0.85,
          uniqueInState: true,
        });
      }
    }
  }

  // 4. placeholder
  const placeholder = await el.getAttribute('placeholder').catch(() => null);
  if (placeholder) {
    const count = await page
      .locator(`[placeholder="${placeholder}"]`)
      .count()
      .catch(() => 0);
    candidates.push({
      strategy: 'placeholder',
      expression: `placeholder="${placeholder.slice(0, 50)}"`,
      stabilityScore: 0.8,
      uniqueInState: count === 1,
    });
  }

  // 5. visible text
  const text = innerText.trim();
  if (text && text.length <= 50 && !text.includes('\n')) {
    const count = await page.locator(`text="${text}"`).count().catch(() => 0);
    candidates.push({
      strategy: 'text',
      expression: `text="${text}"`,
      stabilityScore: 0.7,
      uniqueInState: count === 1,
    });
  }

  // 6. CSS selector (fallback)
  const css = await el
    .evaluate((node: Element): string => {
      const parts: string[] = [];
      let cur: Element | null = node;
      while (cur && cur !== document.documentElement && parts.length < 4) {
        let part = cur.tagName.toLowerCase();
        if (cur.id) {
          part += `#${cur.id}`;
          parts.unshift(part);
          break;
        }
        const cls = cur.className?.toString().trim().split(/\s+/).slice(0, 2).join('.');
        if (cls) part += `.${cls}`;
        const parent = cur.parentElement;
        if (parent) {
          const sameTag = Array.from(parent.children).filter(
            (c) => c.tagName === cur!.tagName,
          );
          if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
        }
        parts.unshift(part);
        cur = cur.parentElement;
      }
      return parts.join(' > ');
    })
    .catch(() => '');

  if (css) {
    const count = await page.locator(css).count().catch(() => 0);
    candidates.push({
      strategy: 'css',
      expression: css,
      stabilityScore: 0.6,
      uniqueInState: count === 1,
    });
  }

  // Sort: unique first, then by score
  candidates.sort((a, b) => {
    if (a.uniqueInState !== b.uniqueInState) return a.uniqueInState ? -1 : 1;
    return b.stabilityScore - a.stabilityScore;
  });

  return candidates.slice(0, 5);
}
