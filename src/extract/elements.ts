/**
 * Extract all interactive elements from the current page state. Spec §8.4.
 */
import type { Page, Locator } from 'playwright';
import { normalizeForKey } from '../util/index.js';
import { classifyDestructive } from './destructive.js';
import { generateLocators, type LocatorCandidate } from './locators.js';
import { detectGroup } from './groups.js';
import { normalizeUrl } from '../scope/url-normalizer.js';
import type { AppConfig } from '../config/schema.js';

export interface ExtractedElement {
  elementKey: string;
  tag: string;
  role: string | null;
  accessibleName: string | null;
  text: string | null;
  inputType: string | null;
  hrefRaw: string | null;
  hrefNormalized: string | null;
  isDestructive: boolean;
  destructiveReason: string | null;
  isMutatingSubmit: boolean;
  groupKey: string | null;
  groupSize: number | null;
  attributesJson: string;
  locator: Locator;
  locatorCandidates: LocatorCandidate[];
}

const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([type="hidden"]):not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[role="button"]:not([aria-disabled="true"])',
  '[role="link"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[onclick]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export async function extractElements(
  page: Page,
  cfg: AppConfig,
): Promise<ExtractedElement[]> {
  const locators = await page.locator(INTERACTIVE_SELECTOR).all();
  const results: ExtractedElement[] = [];
  const seenKeys = new Set<string>();

  for (const loc of locators) {
    try {
      const visible = await loc.isVisible().catch(() => false);
      if (!visible) continue;

      // Filter out elements inside hidden or closed modal containers (9.1.3: Prevent Element Ghosting)
      const isInsideHiddenModal = await loc.evaluate((el: Element) => {
        const modal = el.closest('.modal, [role="dialog"], [role="alertdialog"], dialog');
        if (!modal) return false;
        if (modal.classList.contains('modal') && !modal.classList.contains('show') && !modal.classList.contains('in')) {
          return true;
        }
        if (modal.getAttribute('aria-hidden') === 'true') {
          return true;
        }
        const s = window.getComputedStyle(modal);
        if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || parseFloat(s.opacity || '1') <= 0) {
          return true;
        }
        const rect = modal.getBoundingClientRect();
        return rect.width <= 0 || rect.height <= 0;
      }).catch(() => false);
      if (isInsideHiddenModal) continue;

      const tag = await loc
        .evaluate((n: Element) => n.tagName.toLowerCase())
        .catch(() => '');
      if (!tag) continue;

      const role = await loc.getAttribute('role').catch(() => null);
      const ariaLabel = await loc.getAttribute('aria-label').catch(() => null);
      const placeholder = await loc.getAttribute('placeholder').catch(() => null);
      const nameAttr = await loc.getAttribute('name').catch(() => null);
      const idAttr = await loc.getAttribute('id').catch(() => null);
      const titleAttr = await loc.getAttribute('title').catch(() => null);
      const valueAttr = (tag === 'input' || tag === 'button') ? await loc.getAttribute('value').catch(() => null) : null;
      const innerText = await loc.innerText().catch(() => '');
      const inputType =
        tag === 'input' ? await loc.getAttribute('type').catch(() => null) : null;
      const href = tag === 'a' ? await loc.getAttribute('href').catch(() => null) : null;

      // Extract semantic accessible name or descriptive fallback
      let rawName = ariaLabel || innerText.trim() || valueAttr || placeholder || titleAttr || nameAttr || idAttr || '';
      // Strip dynamic catalog counters like "(6) POLO", "6POLO", "6 POLO", " (6)"
      rawName = rawName
        .replace(/^\(\d+\)\s*/, '')
        .replace(/^\d+\s+/, '')
        .replace(/^(\d+)(?=[A-Za-z])/, '')
        .replace(/\s*\(\d+\)$/, '')
        .trim();

      const accessibleName = rawName.slice(0, 100) || null;

      // Build unique element key
      const keyBase = `${tag}:${normalizeForKey(accessibleName ?? role ?? tag)}`;
      let elementKey = keyBase;
      let suffix = 1;
      while (seenKeys.has(elementKey)) {
        elementKey = `${keyBase}:${suffix++}`;
      }
      seenKeys.add(elementKey);

      // Normalize href
      let hrefNormalized: string | null = null;
      if (href) {
        try {
          hrefNormalized = normalizeUrl(href, page.url()).normalized;
        } catch {
          /* ignore */
        }
      }

      // Check if element is inside a dialog/modal
      const isInsideDialog = await loc.evaluate((el: Element) => {
        return !!el.closest('[role="dialog"], [role="alertdialog"], dialog, .modal');
      }).catch(() => false);

      // Destructive classification with dialog dismiss exemption
      const { isDestructive, reason: destructiveReason } = classifyDestructive(
        innerText,
        ariaLabel,
        cfg.safety.destructive_patterns_extra,
        isInsideDialog,
      );

      // Group detection
      const group = await detectGroup(loc);

      // Attributes (excluding style/class for brevity, enriched with validation metadata)
      const attrs = await loc
        .evaluate((n: Element): Record<string, string> => {
          const out: Record<string, string> = {};
          for (const attr of Array.from(n.attributes)) {
            if (attr.name !== 'style' && attr.name !== 'class') {
              out[attr.name] = attr.value.slice(0, 200);
            }
          }
          // Explicit validation metadata for BDD & form synthesis
          if (n.hasAttribute('required')) out['required'] = 'true';
          const inputEl = n as HTMLInputElement;
          if (inputEl.form) {
            const fId = inputEl.form.id || inputEl.form.getAttribute('name');
            if (fId) out['form_id'] = fId;
          }
          if (inputEl.placeholder) out['placeholder'] = inputEl.placeholder;
          if (n.hasAttribute('pattern')) out['pattern'] = n.getAttribute('pattern') || '';
          if (n.hasAttribute('minlength')) out['minlength'] = n.getAttribute('minlength') || '';
          if (n.hasAttribute('maxlength')) out['maxlength'] = n.getAttribute('maxlength') || '';
          return out;
        })
        .catch(() => ({}) as Record<string, string>);

      const isMutatingSubmit =
        (tag === 'button' && (await loc.getAttribute('type').catch(() => '')) !== 'button') ||
        (tag === 'input' && inputType === 'submit');

      const locatorCandidates = await generateLocators(page, loc, cfg.target.test_id_attribute);

      results.push({
        elementKey,
        tag,
        role,
        accessibleName,
        text: innerText.trim().slice(0, 200) || null,
        inputType,
        hrefRaw: href,
        hrefNormalized,
        isDestructive,
        destructiveReason,
        isMutatingSubmit,
        groupKey: group?.groupKey ?? null,
        groupSize: group?.groupSize ?? null,
        attributesJson: JSON.stringify(attrs),
        locator: loc,
        locatorCandidates,
      });
    } catch {
      // Skip elements that error during extraction
    }
  }

  return results;
}
