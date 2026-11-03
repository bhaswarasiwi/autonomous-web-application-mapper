/**
 * Detect repeated element groups (e.g. table rows, list items). Spec §8.4.
 * Returns group_key and group_size for elements that belong to a repeated group (≥2 siblings).
 *
 * Key distinction:
 *   - Structural repeats (product cards, table rows, pagination): sample with repeated_group_sample
 *   - Semantic nav controls (filter chips, category links, tabs): ALL must be explored
 *     because each produces a distinct AJAX sub-view state (Bug #2 fix — Phase 9.5.B)
 */
import type { Locator } from 'playwright';

export interface GroupInfo {
  groupKey: string;
  groupSize: number;
}

export async function detectGroup(el: Locator): Promise<GroupInfo | null> {
  return el
    .evaluate((node: Element): { groupKey: string; groupSize: number } | null => {
      // ─── SEMANTIC NAV GUARD (Bug #2 fix — Phase 9.5.B) ───────────────────────
      // Category/filter/tab links must NOT be sampled — each produces a distinct
      // AJAX sub-view state (e.g. Phones → Home[Category:Phones]).
      // Heuristic: element is inside a known filter/tab container with ≤ 10 items,
      // and each sibling item has a unique label (not generic "View", "Buy", etc.)
      const semanticNavContainers = [
        '.list-group',           // Bootstrap list-group (Demoblaze categories)
        '[role="tablist"]',      // ARIA tablist
        '[role="menubar"]',      // ARIA menubar
        '.nav-pills',            // Bootstrap nav pills
        '.nav-tabs',             // Bootstrap nav tabs
        '.filter-group',         // Generic filter container
        '.category-filter',      // Category filter
        '.facet-group',          // Search facets
        '[data-filter-group]',   // Custom filter groups
      ];
      for (const sel of semanticNavContainers) {
        const container = node.closest(sel);
        if (!container) continue;
        const items = Array.from(container.querySelectorAll('a, button, [role="tab"]'));
        // Only treat as semantic nav if: small count AND labels are unique
        if (items.length >= 2 && items.length <= 10) {
          const labels = items.map((i) => (i.textContent || '').trim().toLowerCase()).filter(Boolean);
          const uniqueLabels = new Set(labels);
          const genericLabels = new Set(['view', 'buy', 'add', 'go', 'click', 'more', 'next', 'prev']);
          const hasUniqueLabels = uniqueLabels.size === labels.length;
          const hasNonGeneric = labels.some((l) => l.length > 1 && !genericLabels.has(l));
          if (hasUniqueLabels && hasNonGeneric) {
            // Return null = NOT a repeated group → explore all items
            return null;
          }
        }
      }
      // ─── END SEMANTIC NAV GUARD ──────────────────────────────────────────────

      // 1. Check layout navigation (header / nav)
      const navContainer = node.closest('header, nav, [role="navigation"], .header-middle, .shop-menu');
      if (navContainer) {
        const interactiveLinks = navContainer.querySelectorAll('a[href], button');
        return {
          groupKey: 'layout.nav',
          groupSize: interactiveLinks.length || 1,
        };
      }

      // 2. Check layout sidebar (brand lists, categories)
      const sidebarContainer = node.closest('aside, .sidebar, .left-sidebar, .category-products, .brands-name');
      if (sidebarContainer) {
        const links = sidebarContainer.querySelectorAll('a[href], button');
        return {
          groupKey: 'layout.sidebar',
          groupSize: links.length || 1,
        };
      }

      // 2b. Check repeated product cards / catalog listings
      const card = node.closest('.product-image-wrapper, .single-products, .productinfo, .features_items .col-sm-4');
      if (card) {
        const container = card.closest('.features_items, .recommended_items, .category-tab') || card.parentElement;
        if (container) {
          const cardSiblings = container.querySelectorAll('.product-image-wrapper, .single-products, .col-sm-4');
          if (cardSiblings.length >= 2) {
            const href = node.getAttribute('href') || '';
            const isDetails = href.includes('product_details') || node.matches('a[href*="product_details"]');
            const isAddToCart = node.matches('.add-to-cart, [data-product-id]') || (node.textContent || '').toLowerCase().includes('add to cart');
            const groupKey = isDetails ? 'card.product_details' : isAddToCart ? 'card.add_to_cart' : 'card.product_action';
            return {
              groupKey,
              groupSize: cardSiblings.length,
            };
          }
        }
      }

      // 2c. Check documentation accordion lists (e.g. /test_cases, /api_list)
      const docPanel = node.closest('.panel-group, #accordian, .panel-default');
      if (docPanel) {
        const panels = docPanel.querySelectorAll('.panel, .panel-default, .panel-heading');
        if (panels.length >= 3) {
          const isDocAccordion = node.matches('[data-toggle="collapse"], a[href^="#collapse"], .panel-title a') ||
            (node.getAttribute('href') || '').startsWith('#collapse');
          if (isDocAccordion) {
            return {
              groupKey: 'doc.accordion',
              groupSize: panels.length,
            };
          }
        }
      }

      const parent = node.parentElement;
      if (!parent) return null;

      // 3. Check list item wrappers (e.g. ul > li > a)
      if (parent.tagName.toLowerCase() === 'li' && parent.parentElement) {
        const listContainer = parent.parentElement;
        const listItems = Array.from(listContainer.children).filter((c) => c.tagName.toLowerCase() === 'li');
        if (listItems.length >= 2) {
          const listTag = listContainer.tagName.toLowerCase();
          const listClass = listContainer.className?.toString().trim().split(/\s+/).slice(0, 2).join('.') ?? '';
          const groupKey = [listTag, listClass, '>li>a'].filter(Boolean).join('.');
          return { groupKey, groupSize: listItems.length };
        }
      }

      const tag = node.tagName;
      const siblings = Array.from(parent.children).filter((c) => c.tagName === tag);
      if (siblings.length < 2) return null;

      const parentTag = parent.tagName.toLowerCase();
      const parentRole = parent.getAttribute('role') ?? '';
      const parentId = parent.id ?? '';
      const parentClass =
        parent.className
          ?.toString()
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .join('.') ?? '';

      const groupKey = [parentTag, parentRole, parentId, parentClass, `>${tag.toLowerCase()}`]
        .filter(Boolean)
        .join('.');

      return { groupKey, groupSize: siblings.length };
    })
    .catch(() => null);
}
