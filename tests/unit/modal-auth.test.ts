import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { FormLoginStrategy } from '../../src/auth/form-login.js';
import { ConfigSchema, type RoleConfig } from '../../src/config/schema.js';

describe('Phase 9 Priority 4: Modal Auth Adapter (form-login)', () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext();
    page = await context.newPage();
    process.env['APPMAP_TEST_USER'] = 'testuser';
    process.env['APPMAP_TEST_PASS'] = 'testpass';
  });

  afterAll(async () => {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  });

  it('successfully completes modal-based login flow using trigger selector', async () => {
    const cfg = ConfigSchema.parse({
      target: {
        base_url: 'http://localhost:4010',
        allowed_origins: ['http://localhost:4010'],
      },
    });

    const role: Extract<RoleConfig, { auth: 'form' }> = {
      name: 'member',
      auth: 'form',
      login_url: 'http://localhost:4010',
      credentials_env: {
        email: 'APPMAP_TEST_USER',
        password: 'APPMAP_TEST_PASS',
      },
      login_selectors: {
        trigger: '#login2',
        email: '#loginusername',
        password: '#loginpassword',
        submit: '#logInModal button.btn-primary',
      },
      success: {
        url_not_matches: null,
        selector: '#nameofuser',
      },
      seed_urls: ['/'],
    };

    // Render an SPA page with a hidden modal that opens on #login2 click
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>SPA Store</title></head>
        <body>
          <nav>
            <a href="#" id="login2" onclick="document.getElementById('logInModal').style.display='block'">Log in</a>
            <span id="nameofuser" style="display:none">Welcome testuser</span>
          </nav>
          <div id="logInModal" style="display:none">
            <input type="text" id="loginusername">
            <input type="password" id="loginpassword">
            <button class="btn-primary" onclick="handleLogin()">Log in</button>
          </div>
          <script>
            function handleLogin() {
              const u = document.getElementById('loginusername').value;
              const p = document.getElementById('loginpassword').value;
              if (u === 'testuser' && p === 'testpass') {
                document.getElementById('logInModal').style.display = 'none';
                document.getElementById('nameofuser').style.display = 'inline';
              }
            }
          </script>
        </body>
      </html>
    `);

    // Override page.goto to not navigate away from our setContent
    page.goto = async () => null as any;

    const strategy = new FormLoginStrategy(role, cfg);
    const loggedIn = await strategy.login(page, context);
    expect(loggedIn).toBe(true);

    const welcome = await page.locator('#nameofuser').isVisible();
    expect(welcome).toBe(true);
  });
});
