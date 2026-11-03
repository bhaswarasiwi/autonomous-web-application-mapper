/**
 * Script injected into every page to monitor transient UI changes (toasts, tooltips, hints).
 * Spec §8.11.
 */
export const OBSERVER_INIT_SCRIPT = `
  window.__appmap_mutations = [];
  
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        for (const node of m.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node;
            const tag = el.tagName.toLowerCase();
            if (['script', 'style', 'iframe', 'noscript', 'link', 'meta'].includes(tag)) continue;
            
            const role = el.getAttribute('role');
            const text = el.innerText || '';
            const className = typeof el.className === 'string' ? el.className : '';
            
            // Only capture elements that have a role, or have text content
            if (role || text.trim().length > 0) {
              window.__appmap_mutations.push({
                tag,
                role: role || null,
                id: el.id || null,
                className: className,
                text: text.trim().slice(0, 500),
                timestamp: Date.now()
              });
            }
          }
        }
      }
    }
  });

  const startObserving = () => {
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    } else {
      setTimeout(startObserving, 50);
    }
  };
  startObserving();
`;
