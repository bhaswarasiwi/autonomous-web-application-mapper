import type { Page } from 'playwright';

const CHALLENGE_SELECTORS = [
  '#cf-challenge-running',
  '#challenge-form',
  '.cf-browser-verification',
  '#challenge-stage',
];

const CHALLENGE_URL_RE = /\/cdn-cgi\/challenge-platform\//;
const CHALLENGE_TITLE_RE = /just a moment|attention required|checking your browser/i;

export interface ChallengeResult {
  detected: boolean;
  reason?: string;
}

export async function detectChallenge(page: Page): Promise<ChallengeResult> {
  const url = page.url();
  if (CHALLENGE_URL_RE.test(url)) {
    return { detected: true, reason: `URL matches challenge pattern: ${url}` };
  }

  const title = await page.title().catch(() => '');
  if (CHALLENGE_TITLE_RE.test(title)) {
    return { detected: true, reason: `Page title suggests challenge: "${title}"` };
  }

  for (const sel of CHALLENGE_SELECTORS) {
    const visible = await page
      .locator(sel)
      .first()
      .isVisible()
      .catch(() => false);
    if (visible) {
      return { detected: true, reason: `Cloudflare selector visible: ${sel}` };
    }
  }

  return { detected: false };
}

export class ChallengeStrikeCounter {
  private strikes = 0;

  constructor(private readonly maxStrikes = 3) {}

  record(): void {
    this.strikes++;
  }

  get count(): number {
    return this.strikes;
  }

  get exceeded(): boolean {
    return this.strikes >= this.maxStrikes;
  }

  reset(): void {
    this.strikes = 0;
  }
}
