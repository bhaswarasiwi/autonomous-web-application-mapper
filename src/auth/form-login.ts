import type { BrowserContext, Page } from 'playwright';
import type { AppConfig, RoleConfig } from '../config/schema.js';
import { AuthError } from '../util/index.js';
import { waitForStable } from '../browser/stability.js';
import { saveSession } from './session-store.js';
import type { AuthStrategy } from './strategy.js';

type FormRole = Extract<RoleConfig, { auth: 'form' }>;

// Auto-detect selectors in priority order
const USERNAME_SELECTORS = [
  'input#loginusername',
  'input#username',
  'input[type="email"]',
  'input[name="email"]',
  'input[name="username"]',
  'input[name*="user" i]',
  'input[id*="user" i]',
  'input[id*="email" i]',
  'input[placeholder*="email" i]',
  'input[placeholder*="user" i]',
  'input[autocomplete="username"]',
  'input[autocomplete="email"]',
  'input[type="text"]', // Fallback terakhir untuk input teks pertama
];

const PASSWORD_SELECTORS = [
  'input#loginpassword',
  'input[type="password"]',
  'input[name="password"]',
  'input[id*="password" i]',
  'input[placeholder*="password" i]',
];

const SUBMIT_SELECTORS = [
  'button[onclick*="logIn" i]',
  'button[onclick*="login" i]',
  'button[onclick*="signin" i]',
  'button[type="submit"]',
  'input[type="submit"]',
  'button:has-text("Login")',
  'button:has-text("Sign in")',
  'button:has-text("Log in")',
  'button:has-text("Masuk")',
  'button:has-text("Submit")',
  'input[name*="login" i]',
  'input[id*="login" i]',
  'button[id*="login" i]',
];

export class FormLoginStrategy implements AuthStrategy {
  constructor(
    private readonly role: FormRole,
    private readonly cfg: AppConfig,
  ) {}

  async login(page: Page, context: BrowserContext): Promise<boolean> {
    const emailOrUsername = process.env[this.role.credentials_env.email];
    const password = process.env[this.role.credentials_env.password];

    if (!emailOrUsername || !password) {
      throw new AuthError(
        `Missing env vars ${this.role.credentials_env.email} / ${this.role.credentials_env.password}`,
      );
    }

    // Auto-accept native browser alerts (e.g. wrong password or success alerts)
    page.on('dialog', async (dialog) => {
      await dialog.accept().catch(() => null);
    });

    await page.goto(this.role.login_url, {
      timeout: this.cfg.timing.navigation_timeout_ms,
    });
    await waitForStable(page, {
      settleMs: this.cfg.timing.settle_ms,
      maxWaitMs: this.cfg.timing.stable_max_wait_ms,
    });

    // Check if an explicit modal trigger selector is configured (Phase 9.4.1)
    if (this.role.login_selectors.trigger) {
      const trig = page.locator(this.role.login_selectors.trigger).first();
      if (await trig.isVisible({ timeout: 3000 }).catch(() => false)) {
        await trig.click();
        await waitForStable(page, {
          settleMs: this.cfg.timing.settle_ms,
          maxWaitMs: this.cfg.timing.stable_max_wait_ms,
        });
      }
    }

    let userSel =
      this.role.login_selectors.email ?? (await this.autoDetect(page, USERNAME_SELECTORS));
    let pwSel =
      this.role.login_selectors.password ?? (await this.autoDetect(page, PASSWORD_SELECTORS));

    // If login fields are not found directly, check if landing page has a Login/Sign-in link or modal trigger
    if (!pwSel) {
      const loginLinks = [
        '#login2',
        '#login',
        '[data-target*="login" i]',
        '[data-target*="signin" i]',
        'a[href*="/login" i]',
        'a[href*="signin" i]',
        'button:has-text("Log in")',
        'button:has-text("Login")',
        'button:has-text("Sign in")',
        'a:has-text("Signup / Login")',
        'a:has-text("Sign in")',
        'a:has-text("Log in")',
        'a:has-text("Login")',
        'a:has-text("Masuk")',
      ];
      for (const sel of loginLinks) {
        try {
          const loc = page.locator(sel).first();
          if (await loc.isVisible({ timeout: 1000 })) {
            await loc.click();
            await waitForStable(page, {
              settleMs: this.cfg.timing.settle_ms,
              maxWaitMs: this.cfg.timing.stable_max_wait_ms,
            });
            userSel = this.role.login_selectors.email ?? (await this.autoDetect(page, USERNAME_SELECTORS));
            pwSel = this.role.login_selectors.password ?? (await this.autoDetect(page, PASSWORD_SELECTORS));
            if (pwSel) break;
          }
        } catch {
          // continue
        }
      }
    }

    if (!userSel) throw new AuthError('Cannot locate email/username field on login page');
    if (!pwSel) throw new AuthError('Cannot locate password field on login page');

    const submitSel =
      this.role.login_selectors.submit ?? (await this.autoDetect(page, SUBMIT_SELECTORS));
    if (!submitSel) throw new AuthError('Cannot locate submit button on login page');

    await page.fill(userSel, emailOrUsername);
    await page.fill(pwSel, password);
    await page.click(submitSel);

    await waitForStable(page, {
      settleMs: this.cfg.timing.settle_ms,
      maxWaitMs: this.cfg.timing.stable_max_wait_ms,
    });

    const valid = await this.isSessionValid(page);
    if (!valid) return false;

    await saveSession(context, this.cfg.output.dir, this.cfg.target.env_name, this.role.name);
    return true;
  }

  async isSessionValid(page: Page): Promise<boolean> {
    const success = this.role.success;

    if (success.url_not_matches) {
      const pattern = new RegExp(success.url_not_matches);
      if (pattern.test(page.url())) return false;
    }

    if (success.selector) {
      const found = await page.locator(success.selector).first().isVisible().catch(() => false);
      if (!found) return false;
    }

    return true;
  }

  private async autoDetect(page: Page, selectors: string[]): Promise<string | null> {
    for (const sel of selectors) {
      try {
        const visible = await page.locator(sel).first().isVisible({ timeout: 1000 });
        if (visible) return sel;
      } catch {
        /* try next */
      }
    }
    return null;
  }
}
