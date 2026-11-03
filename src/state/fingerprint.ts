import { normalizeText, sha1, sha256 } from '../util/index.js';
import type { AppConfig } from '../config/schema.js';
import type { Page } from 'playwright';

export interface FingerprintResult {
  fingerprint: string;
  contentHash: string;
}

const DEFAULT_IGNORE = [
  'time',
  '[datetime]',
  '.timestamp',
  '.clock',
  'iframe',
  'script',
  'style',
  'noscript',
];

export async function computeStateFingerprint(
  page: Page,
  routeTemplate: string,
  cfg: AppConfig,
): Promise<FingerprintResult> {
  const title = await page.title().catch(() => '');
  const titleNorm = normalizeText(title, 100);

  const ignoreList = [...DEFAULT_IGNORE, ...cfg.fingerprint.ignore_selectors];
  const extraInclude = cfg.fingerprint.extra_selectors;

  const domStructure = await page.evaluate(
    ({ ignore, extra }: { ignore: string[]; extra: string[] }) => {
      // Create a cloned body to mutate without affecting the real page
      const clone = document.body.cloneNode(true) as HTMLElement;

      // Remove ignored elements
      if (ignore.length > 0) {
        try {
          const toRemove = clone.querySelectorAll(ignore.join(','));
          toRemove.forEach((el) => el.remove());
        } catch { /* ignore bad selectors */ }
      }

      // Normalize repetitive product card lists to avoid state over-fragmentation (P3)
      try {
        const productWrappers = clone.querySelectorAll('.product-image-wrapper, .single-products');
        const parentContainers = new Set<Element>();
        productWrappers.forEach((pw) => {
          const container = pw.closest('.features_items') || pw.closest('.col-sm-4')?.parentElement;
          if (container) parentContainers.add(container);
        });

        parentContainers.forEach((container) => {
          const cards = Array.from(container.children).filter((child) => {
            return (
              child.classList.contains('col-sm-4') ||
              child.querySelector('.product-image-wrapper') !== null ||
              child.classList.contains('product-image-wrapper') ||
              child.classList.contains('single-products')
            );
          });
          if (cards.length > 0) {
            cards.forEach((c) => c.remove());
            const canonical = document.createElement('div');
            canonical.className = 'canonical-product-card-list';
            container.appendChild(canonical);
          }
        });
      } catch { /* ignore dom normalization errors */ }

      // Extract active sub-view token (filters, tabs, active categories, catalog cards) - Phase 9.3.1
      let subViewToken = '';
      try {
        const activeFilter = document.querySelector(
          '.list-group-item.active, [aria-selected="true"], [aria-current="page"], [aria-current="step"], .nav-pills .active, .nav-tabs .active, .filter-item.active'
        );
        if (activeFilter && activeFilter.textContent?.trim()) {
          subViewToken = `filter:${activeFilter.textContent.trim().slice(0, 30)}`;
        } else {
          // If no explicit .active class, check first 2 card titles in catalog/products container
          const cardTitles = Array.from(
            document.querySelectorAll('#tbodyid .card-title, #tbodyid h4, .catalog .card-title, .features_items h2, .product-information h2')
          )
            .slice(0, 2)
            .map((el) => el.textContent?.trim() || '')
            .filter(Boolean);
          if (cardTitles.length > 0) {
            subViewToken = `cards:${cardTitles.join('|').slice(0, 50)}`;
          }
        }
      } catch {
        /* ignore subview extraction error */
      }

      // Extract active overlay/modal token (Phase 9.5.A)
      let overlayToken = '';
      try {
        const isVisible = (el: Element | null): boolean => {
          if (!el || !(el instanceof HTMLElement)) return false;
          const s = window.getComputedStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return false;
          if (parseFloat(s.opacity || '1') <= 0) return false;
          if (el.offsetWidth <= 0 || el.offsetHeight <= 0) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const dialogs = Array.from(
          document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], .modal.show, .modal.in')
        ).filter(isVisible);
        if (dialogs.length > 0) {
          const dialog = dialogs[dialogs.length - 1] as HTMLElement;
          const heading = dialog.querySelector('h1, h2, h3, h4, h5, .modal-title, [role="heading"]');
          const title = (heading?.textContent || dialog.getAttribute('aria-label') || dialog.id || 'dialog')
            .trim()
            .toLowerCase()
            .replace(/[^\w\s-]/g, '')
            .replace(/[\s-]+/g, '_')
            .slice(0, 35);
          overlayToken = `modal:${title}`;
        }
      } catch {
        /* ignore overlay extraction error */
      }

      function getStructure(node: Element): string {
        const tag = node.tagName.toLowerCase();
        let classes = '';
        if (node.className && typeof node.className === 'string') {
          // keep up to 2 classes to stabilize
          classes = node.className.trim().split(/\s+/).slice(0, 2).join('.');
        }
        let str = classes ? `${tag}.${classes}` : tag;

        // Optionally include specific text if it matches extra selectors
        if (extra.length > 0) {
          try {
            if (node.matches(extra.join(','))) {
              str += `:${(node as HTMLElement).innerText?.slice(0, 20).trim() || ''}`;
            }
          } catch { /* ignore bad selectors */ }
        }

        const children = Array.from(node.children).map(getStructure);
        if (children.length > 0) {
          str += `[${children.join(',')}]`;
        }
        return str;
      }

      return {
        structure: getStructure(clone),
        subViewToken,
        overlayToken,
      };
    },
    { ignore: ignoreList, extra: extraInclude },
  ).catch(() => ({ structure: 'error_computing_dom', subViewToken: '', overlayToken: '' }));

  // Spec §8.7, Phase 9.3.1, & Phase 9.5.A
  // fingerprint: route_template (with overlay suffix if open) + hash(title_norm + overlayToken + subViewToken + DOM structure map)
  const overlaySuffix = domStructure.overlayToken ? `|${domStructure.overlayToken}` : '';
  const subViewSuffix = domStructure.subViewToken ? `|${domStructure.subViewToken}` : '';
  const structureHash = sha1(titleNorm + overlaySuffix + subViewSuffix + domStructure.structure);
  const prefix = domStructure.overlayToken ? `${routeTemplate}#${domStructure.overlayToken}` : routeTemplate;
  const fingerprint = `${prefix}::${structureHash}`;

  // contentHash: deeper hash including text content, for diffing
  const fullText = await page.evaluate(() => document.body.innerText).catch(() => '');
  const contentHash = sha256(fingerprint + fullText);

  return { fingerprint, contentHash };
}
