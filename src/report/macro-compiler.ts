import type { NodePack } from './noding.js';
import type { GeneratedFile } from './pom-generator.js';

export interface MacroStep {
  page?: string;
  action:
    | 'goto'
    | 'click'
    | 'fill'
    | 'assert_text'
    | 'assert_visible'
    | 'assert_url'
    | 'api_seed'
    | 'api_teardown';
  target?: string;
  value?: string;
  description?: string;
}

export interface MacroTestCase {
  id: string;
  title: string;
  description?: string;
  tags?: string[];
  preconditions?: {
    seedUser?: boolean;
    startUrl?: string;
  };
  steps: MacroStep[];
}

/**
 * Built-in official test cases (from AutomationExercise documentation /test_cases).
 * Serves as the business regression oracle that crawler transitions cannot infer alone.
 */
export const OFFICIAL_MACRO_TEST_CASES: MacroTestCase[] = [
  {
    id: 'TC1',
    title: 'Register User',
    description: 'Verify new user can register account with valid information',
    tags: ['@auth', '@regression'],
    preconditions: { startUrl: '/' },
    steps: [
      { action: 'goto', value: '/', description: 'Navigate to home page' },
      { action: 'assert_visible', target: 'body', description: 'Verify home page is loaded' },
      { action: 'click', target: 'a[href="/login"]', description: 'Click on Signup / Login button' },
      { action: 'assert_url', value: '/login', description: 'Verify landing on login page' },
      { action: 'fill', target: 'input[data-qa="signup-name"]', value: 'Test User', description: 'Enter name' },
      { action: 'fill', target: 'input[data-qa="signup-email"]', value: 'testuser_${Date.now()}@automation.local', description: 'Enter unique email' },
      { action: 'click', target: 'button[data-qa="signup-button"]', description: 'Click Signup button' },
    ],
  },
  {
    id: 'TC2',
    title: 'Login User with correct email and password',
    description: 'Verify user can log in with valid seeded credentials',
    tags: ['@auth', '@smoke'],
    preconditions: { seedUser: true, startUrl: '/login' },
    steps: [
      { action: 'goto', value: '/login', description: 'Navigate to login page' },
      { action: 'assert_url', value: '/login', description: 'Verify login page loaded' },
      { action: 'fill', target: 'input[data-qa="login-email"]', value: '${seededUser.email}', description: 'Enter correct email' },
      { action: 'fill', target: 'input[data-qa="login-password"]', value: '${seededUser.password}', description: 'Enter correct password' },
      { action: 'click', target: 'button[data-qa="login-button"]', description: 'Click Login button' },
      { action: 'assert_url', value: '/', description: 'Verify redirected to home page' },
      { action: 'assert_visible', target: 'a:has-text("Logged in as")', description: 'Verify Logged in as username is visible' },
    ],
  },
  {
    id: 'TC3',
    title: 'Login User with incorrect email and password',
    description: 'Verify error message displayed for invalid credentials',
    tags: ['@auth', '@negative'],
    preconditions: { startUrl: '/login' },
    steps: [
      { action: 'goto', value: '/login', description: 'Navigate to login page' },
      { action: 'fill', target: 'input[data-qa="login-email"]', value: 'invalid_user_999@test.local', description: 'Enter incorrect email' },
      { action: 'fill', target: 'input[data-qa="login-password"]', value: 'wrongpassword', description: 'Enter incorrect password' },
      { action: 'click', target: 'button[data-qa="login-button"]', description: 'Click Login button' },
      { action: 'assert_visible', target: 'p:has-text("Your email or password is incorrect")', description: 'Verify error is visible' },
    ],
  },
  {
    id: 'TC6',
    title: 'Contact Us Form',
    description: 'Verify contact form submission with name, email, subject and message',
    tags: ['@contact', '@regression'],
    preconditions: { startUrl: '/contact_us' },
    steps: [
      { action: 'goto', value: '/contact_us', description: 'Navigate to Contact Us page' },
      { action: 'assert_visible', target: 'h2:has-text("Get In Touch")', description: 'Verify GET IN TOUCH is visible' },
      { action: 'fill', target: 'input[data-qa="name"]', value: 'Support Tester', description: 'Enter name' },
      { action: 'fill', target: 'input[data-qa="email"]', value: 'support@test.local', description: 'Enter email' },
      { action: 'fill', target: 'input[data-qa="subject"]', value: 'Automated Query', description: 'Enter subject' },
      { action: 'fill', target: 'textarea[data-qa="message"]', value: 'This is an automated test message.', description: 'Enter message' },
      { action: 'click', target: 'input[data-qa="submit-button"]', description: 'Click Submit button' },
    ],
  },
  {
    id: 'TC8',
    title: 'Verify All Products and product detail page',
    description: 'Verify products catalog and navigate to product details',
    tags: ['@catalog', '@smoke'],
    preconditions: { startUrl: '/products' },
    steps: [
      { action: 'goto', value: '/products', description: 'Navigate to Products page' },
      { action: 'assert_url', value: '/products', description: 'Verify landed on Products page' },
      { action: 'assert_visible', target: '.features_items', description: 'Verify products list is visible' },
      { action: 'click', target: 'a[href^="/product_details/"]', description: 'Click on View Product of first product' },
      { action: 'assert_url', value: '/product_details/', description: 'Verify landed on product detail page' },
    ],
  },
  {
    id: 'TC9',
    title: 'Search Product',
    description: 'Verify searching for products displays relevant results',
    tags: ['@catalog', '@search'],
    preconditions: { startUrl: '/products' },
    steps: [
      { action: 'goto', value: '/products', description: 'Navigate to Products page' },
      { action: 'fill', target: 'input#search_product', value: 'tshirt', description: 'Enter search term' },
      { action: 'click', target: 'button#submit_search', description: 'Click search button' },
      { action: 'assert_visible', target: 'h2:has-text("Searched Products")', description: 'Verify SEARCHED PRODUCTS header' },
      { action: 'assert_visible', target: '.features_items', description: 'Verify products result items' },
    ],
  },
  {
    id: 'TC18',
    title: 'View Category Products',
    description: 'Verify category accordion opens and sub-categories are navigable',
    tags: ['@catalog', '@accordion'],
    preconditions: { startUrl: '/' },
    steps: [
      { action: 'goto', value: '/', description: 'Navigate to Home page' },
      { action: 'assert_visible', target: '.left-sidebar', description: 'Verify categories sidebar visible' },
      { action: 'click', target: 'a[href="#Women"]', description: 'Click on Women category accordion' },
      { action: 'assert_visible', target: '#Women a[href*="/category_products/"]', description: 'Verify sub-category links revealed' },
      { action: 'click', target: '#Women a[href*="/category_products/"]', description: 'Click on sub-category link' },
      { action: 'assert_url', value: '/category_products/', description: 'Verify landed on category page' },
    ],
  },
  {
    id: 'TC12',
    title: 'Add Products in Cart',
    description: 'Verify user can add products to shopping cart and view cart items',
    tags: ['@cart', '@smoke'],
    preconditions: { startUrl: '/products' },
    steps: [
      { action: 'goto', value: '/products', description: 'Navigate to Products page' },
      { action: 'assert_visible', target: '.features_items', description: 'Verify products catalog is visible' },
      { action: 'click', target: '.features_items a.add-to-cart', description: 'Click Add to Cart on first product' },
      { action: 'assert_visible', target: '.modal-content', description: 'Verify Added modal dialog is shown' },
      { action: 'click', target: 'u:has-text("View Cart"), a[href="/view_cart"]', description: 'Click View Cart button' },
      { action: 'assert_url', value: '/view_cart', description: 'Verify cart page loaded' },
      { action: 'assert_visible', target: '#cart_info_table', description: 'Verify product is displayed in cart table' },
    ],
  },
  {
    id: 'TC14',
    title: 'Place Order: Register while Checkout',
    description: 'Verify checkout flow with user registration during purchase journey',
    tags: ['@checkout', '@e2e'],
    preconditions: { startUrl: '/products' },
    steps: [
      { action: 'goto', value: '/products', description: 'Navigate to Products page' },
      { action: 'click', target: '.features_items a.add-to-cart', description: 'Add product to cart' },
      { action: 'click', target: 'u:has-text("View Cart"), a[href="/view_cart"]', description: 'Navigate to Cart' },
      { action: 'assert_url', value: '/view_cart', description: 'Verify landed on Cart page' },
      { action: 'click', target: 'a:has-text("Proceed To Checkout"), .check_out', description: 'Click Proceed to Checkout' },
      { action: 'assert_visible', target: '.modal-content, a[href="/login"]', description: 'Verify Checkout registration prompt' },
    ],
  },
  {
    id: 'TC21',
    title: 'Add review on product',
    description: 'Verify submitting customer review on product details page',
    tags: ['@product', '@review'],
    preconditions: { startUrl: '/product_details/1' },
    steps: [
      { action: 'goto', value: '/product_details/1', description: 'Navigate to Product 1 details page' },
      { action: 'assert_visible', target: 'a[href="#reviews"]', description: 'Verify Write Your Review section' },
      { action: 'fill', target: 'input#name', value: 'Quality Reviewer', description: 'Enter reviewer name' },
      { action: 'fill', target: 'input#email', value: 'reviewer@test.local', description: 'Enter reviewer email' },
      { action: 'fill', target: 'textarea#review', value: 'Excellent quality and perfect fit. Highly recommended!', description: 'Enter review text' },
      { action: 'click', target: 'button#button-review', description: 'Click Submit Review button' },
      { action: 'assert_visible', target: '.alert-success, div:has-text("Thank you for your review")', description: 'Verify review success message' },
    ],
  },
];

/**
 * Compiles a declarative MacroTestCase into an idiomatic, executable Playwright test spec.
 */
export function compileMacroToPlaywright(
  testCase: MacroTestCase,
  nodePacks: NodePack[] = [],
): string {
  const needsSeedUser = Boolean(testCase.preconditions?.seedUser);
  const fixtureArgs = needsSeedUser ? '{ page, apiHelper, seededUser }' : '{ page }';

  const hasPoms = nodePacks.length > 0;
  const pomImport = hasPoms ? `import * as Pages from '../../pages/index.js';\n` : '';

  const stepLines: string[] = [];

  for (const step of testCase.steps) {
    if (step.description) {
      stepLines.push(`    // ${step.description}`);
    }

    switch (step.action) {
      case 'goto': {
        const dest = step.value || '/';
        stepLines.push(`    await page.goto(${JSON.stringify(dest)});`);
        stepLines.push(`    await page.waitForLoadState('domcontentloaded');`);
        break;
      }
      case 'click': {
        const sel = step.target || 'button';
        stepLines.push(`    await page.locator(${JSON.stringify(sel)}).first().click();`);
        stepLines.push(`    await page.waitForLoadState('domcontentloaded');`);
        break;
      }
      case 'fill': {
        const sel = step.target || 'input';
        let valCode = JSON.stringify(step.value || '');
        if (step.value?.includes('${seededUser.')) {
          valCode = step.value.replace(/\${(seededUser\.[a-zA-Z]+)}/g, '$1');
        } else if (step.value?.includes('${Date.now()}')) {
          valCode = `\`${step.value}\``;
        }
        stepLines.push(`    await page.locator(${JSON.stringify(sel)}).first().fill(${valCode});`);
        break;
      }
      case 'assert_url': {
        const expected = step.value || '/';
        stepLines.push(`    await expect(page).toHaveURL(new RegExp(${JSON.stringify(expected)}));`);
        break;
      }
      case 'assert_visible': {
        const sel = step.target || 'body';
        stepLines.push(`    await expect(page.locator(${JSON.stringify(sel)}).first()).toBeVisible();`);
        break;
      }
      case 'assert_text': {
        const sel = step.target || 'body';
        const expected = step.value || '';
        stepLines.push(`    await expect(page.locator(${JSON.stringify(sel)}).first()).toContainText(${JSON.stringify(expected)});`);
        break;
      }
      case 'api_seed': {
        stepLines.push(`    const testUser = await apiHelper.createAccount();`);
        break;
      }
      case 'api_teardown': {
        stepLines.push(`    await apiHelper.cleanup();`);
        break;
      }
    }
    stepLines.push('');
  }

  const tagComment = testCase.tags?.length ? ` * Tags: ${testCase.tags.join(' ')}\n` : '';

  return `import { test, expect } from '../../fixtures/api-fixtures.js';
${pomImport}/**
 * ${testCase.id}: ${testCase.title}
${tagComment} * ${testCase.description || ''}
 */
test.describe('${testCase.id}: ${testCase.title}', () => {
  test('${testCase.title}', async (${fixtureArgs}) => {
${stepLines.join('\n')}
  });
});
`;
}

/**
 * Generates all official test case spec files.
 */
export function generateOfficialMacroSuite(
  nodePacks: NodePack[] = [],
  testCases: MacroTestCase[] = OFFICIAL_MACRO_TEST_CASES,
): GeneratedFile[] {
  const files: GeneratedFile[] = [];

  for (const tc of testCases) {
    const filename = `${tc.id.toLowerCase()}_${tc.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30)}.spec.ts`;
    files.push({
      path: `tests/official/${filename}`,
      content: compileMacroToPlaywright(tc, nodePacks),
    });
  }

  return files;
}
