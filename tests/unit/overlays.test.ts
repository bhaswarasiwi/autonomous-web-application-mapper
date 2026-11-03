import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { detectOverlay } from '../../src/observe/overlays.js';
import { resolveStateIdentity } from '../../src/explore/discover.js';
import { extractElements } from '../../src/extract/elements.js';
import { ConfigSchema } from '../../src/config/schema.js';

const mockCfg = ConfigSchema.parse({
  target: {
    base_url: 'http://localhost:4010',
    allowed_origins: ['http://localhost:4010'],
  },
});

describe('Phase 9 Priority 1: Strict Overlay Visibility & Ghost Element Elimination', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
  });

  afterAll(async () => {
    await page.close().catch(() => {});
    await browser.close().catch(() => {});
  });

  it('detectOverlay returns null when bootstrap modal exists in DOM but is hidden (display: none)', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Test Page</title></head>
        <body>
          <h1>Welcome to Store</h1>
          <button id="login2">Log in</button>
          <!-- Hidden Bootstrap 4 Modal -->
          <div class="modal fade" id="logInModal" tabindex="-1" role="dialog" aria-labelledby="logInModalLabel" aria-hidden="true" style="display: none;">
            <div class="modal-dialog" role="document">
              <div class="modal-content">
                <div class="modal-header">
                  <h5 class="modal-title" id="logInModalLabel">Log in</h5>
                </div>
                <div class="modal-body">
                  <input type="text" id="loginusername" placeholder="Username">
                  <input type="password" id="loginpassword" placeholder="Password">
                </div>
                <div class="modal-footer">
                  <button type="button" class="btn btn-secondary" data-dismiss="modal">Close</button>
                  <button type="button" class="btn btn-primary" onclick="logIn()">Log in</button>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `);

    const overlay = await detectOverlay(page, mockCfg);
    expect(overlay).toBeNull();
  });

  it('detectOverlay returns overlay when modal is visibly displayed (display: block, offsetWidth > 0)', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Test Page</title></head>
        <body>
          <h1>Welcome to Store</h1>
          <!-- Visible Bootstrap 4 Modal -->
          <div class="modal show in" id="logInModal" tabindex="-1" role="dialog" style="display: block; position: fixed; top: 100px; left: 100px; width: 500px; height: 350px;">
            <div class="modal-dialog" role="document">
              <div class="modal-content">
                <div class="modal-header">
                  <h5 class="modal-title">Log in</h5>
                </div>
                <div class="modal-body">
                  <input type="text" id="loginusername">
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `);

    const overlay = await detectOverlay(page, mockCfg);
    expect(overlay).not.toBeNull();
    expect(overlay?.kind).toBe('modal');
    expect(overlay?.rootSelector).toBe('#logInModal');
  });

  it('detectOverlay returns null when modal has visibility: hidden or opacity: 0', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Test Page</title></head>
        <body>
          <div class="modal" id="hidden1" role="dialog" style="display: block; visibility: hidden; width: 400px; height: 300px;">
            <h5>Modal 1</h5>
          </div>
          <div class="modal" id="hidden2" role="dialog" style="display: block; opacity: 0; width: 400px; height: 300px;">
            <h5>Modal 2</h5>
          </div>
        </body>
      </html>
    `);

    const overlay = await detectOverlay(page, mockCfg);
    expect(overlay).toBeNull();
  });

  it('resolveStateIdentity classifies page as page (not modal) when modal is hidden', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Demoblaze Store</title></head>
        <body>
          <h1 class="title">Product Catalog</h1>
          <!-- Hidden Bootstrap modal that previously hijacked state title and kind -->
          <div class="modal fade" id="exampleModal" role="dialog" style="display: none;">
            <h5 class="modal-title">New message</h5>
          </div>
        </body>
      </html>
    `);

    const identity = await resolveStateIdentity(page, '/', mockCfg);
    expect(identity.kind).toBe('page');
    expect(identity.displayTitle).toBe('Product Catalog');
  });

  it('resolveStateIdentity classifies page as modal when modal is actually visible', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Demoblaze Store</title></head>
        <body>
          <div class="modal show in" id="logInModal" role="dialog" style="display: block; width: 500px; height: 400px;">
            <h5 class="modal-title">User Authentication</h5>
          </div>
        </body>
      </html>
    `);

    const identity = await resolveStateIdentity(page, '/', mockCfg);
    expect(identity.kind).toBe('modal');
    expect(identity.displayTitle).toBe('User Authentication');
  });

  it('extractElements filters out elements inside hidden modal containers (no element ghosting)', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Store Home</title></head>
        <body>
          <nav>
            <a href="/">Home</a>
            <button id="loginBtn">Open Login</button>
          </nav>
          <!-- Hidden modal containing ghost elements -->
          <div class="modal fade" id="logInModal" role="dialog" aria-hidden="true" style="display: none;">
            <input type="text" id="loginusername" placeholder="Username">
            <input type="password" id="loginpassword" placeholder="Password">
            <button id="submitLogin">Log in</button>
          </div>
        </body>
      </html>
    `);

    const elements = await extractElements(page, mockCfg);
    const elementKeys = elements.map((e) => e.elementKey);
    const accessibleNames = elements.map((e) => e.accessibleName);

    // Should contain nav elements
    expect(accessibleNames).toContain('Home');
    expect(accessibleNames).toContain('Open Login');

    // Should NOT contain ghost elements from closed modal
    expect(accessibleNames).not.toContain('Username');
    expect(accessibleNames).not.toContain('Password');
    expect(accessibleNames).not.toContain('Log in');
    expect(elementKeys.some((k) => k.includes('loginusername'))).toBe(false);
  });

  it('extractElements extracts modal elements when the modal is open and visible', async () => {
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head><title>Store Home</title></head>
        <body>
          <div class="modal show in" id="logInModal" role="dialog" style="display: block; width: 500px; height: 400px;">
            <input type="text" id="loginusername" placeholder="Username" style="display: block; width: 200px; height: 30px;">
            <button id="submitLogin" style="display: block; width: 100px; height: 30px;">Log in</button>
          </div>
        </body>
      </html>
    `);

    const elements = await extractElements(page, mockCfg);
    const accessibleNames = elements.map((e) => e.accessibleName);

    expect(accessibleNames).toContain('Username');
    expect(accessibleNames).toContain('Log in');
  });
});
