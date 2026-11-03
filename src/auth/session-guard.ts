import type { Page } from 'playwright';

const SESSION_EXPIRED_RE = /unauthorized|session expired|please (log|sign) in/i;

/** Heuristic: detect if the session has expired (redirected to login or 401 message). */
export async function isSessionExpired(page: Page, loginUrl: string): Promise<boolean> {
  try {
    const current = new URL(page.url());
    const login = new URL(loginUrl);
    if (current.hostname === login.hostname && current.pathname === login.pathname) {
      return true;
    }
  } catch {
    /* ignore invalid URLs */
  }

  const bodyText = await page
    .evaluate(() => document.body?.innerText ?? '')
    .catch(() => '');

  return SESSION_EXPIRED_RE.test(bodyText);
}
