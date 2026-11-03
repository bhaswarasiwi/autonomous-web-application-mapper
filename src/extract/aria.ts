import type { Page } from 'playwright';

/** Capture a simplified ARIA-style snapshot of the page body. Stored as artifact. */
export async function captureAriaSnapshot(page: Page): Promise<string> {
  return page
    .evaluate((): string => {
      function serialize(node: Element, depth: number): string {
        const indent = '  '.repeat(depth);
        const tag = node.tagName.toLowerCase();
        if (node.getAttribute('aria-hidden') === 'true') return '';

        const role = node.getAttribute('role') ?? '';
        const label =
          node.getAttribute('aria-label') ||
          (node as HTMLElement).innerText?.trim().slice(0, 80) ||
          '';

        let line = `${indent}<${tag}`;
        if (role) line += ` role="${role}"`;
        if (label) line += ` name="${label.replace(/"/g, "'")}"`;
        line += '>';

        const children = Array.from(node.children)
          .map((c) => serialize(c, depth + 1))
          .filter(Boolean)
          .join('\n');

        if (children) return `${line}\n${children}\n${indent}</${tag}>`;
        return `${line}</${tag}>`;
      }
      return serialize(document.body, 0);
    })
    .catch(() => '');
}
