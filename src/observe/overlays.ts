import type { Page } from 'playwright';
import type { AppConfig } from '../config/schema.js';

export interface OverlayInfo {
  kind: 'modal' | 'drawer' | 'popover';
  rootSelector: string;
}

/**
 * Heuristics to detect if the page currently has an overlay (modal, drawer, popover) open.
 * Spec §8.7 and §8.10.
 * Priority 9.1.1: Strict visibility check — only visible elements are detected as overlays.
 */
export async function detectOverlay(page: Page, cfg: AppConfig): Promise<OverlayInfo | null> {
  const customSelectors = cfg.observe.overlay_selectors_extra;
  
  const overlay = await page.evaluate((extraSelectors: string[]) => {
    const isVisible = (el: Element | null): boolean => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (parseFloat(style.opacity || '1') <= 0) return false;
      if (el.offsetWidth <= 0 || el.offsetHeight <= 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    // 1. Standard ARIA roles & HTML dialog element & Bootstrap visible modals
    const dialogs = Array.from(
      document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], .modal.show, .modal.in')
    ).filter(isVisible);

    if (dialogs.length > 0) {
      // Find the topmost or most recent visible dialog
      const target = dialogs[dialogs.length - 1] as HTMLElement;
      // Heuristic for kind based on position/size
      const rect = target.getBoundingClientRect();
      let kind: 'modal' | 'drawer' | 'popover' = 'modal';
      
      if (rect.height >= window.innerHeight * 0.9 && rect.width < window.innerWidth * 0.5) {
        kind = 'drawer';
      } else if (rect.width < 400 && rect.height < 400) {
        kind = 'popover';
      }
      
      const role = target.getAttribute('role');
      const rootSelector = target.id
        ? `#${target.id}`
        : (role ? `[role="${role}"]` : (target.className ? `.${target.className.trim().split(/\s+/)[0]}` : 'dialog'));

      return { kind, rootSelector };
    }

    // 2. Extra selectors from config
    for (const sel of extraSelectors) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) {
        return { kind: 'modal' as const, rootSelector: sel };
      }
    }

    // 3. Fallback heuristic: high z-index, fixed position, covers large area, and MUST BE VISIBLE
    const elements = Array.from(document.querySelectorAll('div, section, aside'));
    for (const el of elements.reverse()) {
      if (!isVisible(el)) continue;
      const style = window.getComputedStyle(el);
      if (style.position === 'fixed' || style.position === 'absolute') {
        const zIndex = parseInt(style.zIndex, 10);
        if (zIndex > 10) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 200 && rect.height > 100) {
             const sel = el.id ? `#${el.id}` : (el.className ? `.${el.className.split(' ')[0]}` : el.tagName.toLowerCase());
             return { kind: 'modal' as const, rootSelector: sel };
          }
        }
      }
    }

    return null;
  }, customSelectors).catch(() => null);

  return overlay;
}
