import { describe, it, expect } from 'vitest';
import {
  generatePlaywrightConfig,
  generatePackageJson,
  generateTsConfig,
  generateGithubWorkflow,
  generateGitlabCi,
  generateReadme,
  generateCiSuite,
} from '../../src/report/ci-templates.js';

describe('CI Templates Generator', () => {
  it('generates playwright.config.ts with baseURL', () => {
    const config = generatePlaywrightConfig('https://www.saucedemo.com');
    expect(config).toContain('export default defineConfig(');
    expect(config).toContain('https://www.saucedemo.com');
    expect(config).toContain("testDir: './tests'");
  });

  it('generates valid standalone package.json and tsconfig.json', () => {
    const pkg = JSON.parse(generatePackageJson());
    expect(pkg.name).toBe('playwright-automation-suite');
    expect(pkg.devDependencies['@playwright/test']).toBeDefined();

    const tsconfig = JSON.parse(generateTsConfig());
    expect(tsconfig.compilerOptions.target).toBe('ES2022');
  });

  it('generates GitHub Actions and GitLab CI workflows', () => {
    const gh = generateGithubWorkflow();
    expect(gh).toContain('name: Playwright Tests');
    expect(gh).toContain('npm test');
    expect(gh).toContain('actions/upload-artifact@v4');

    const gitlab = generateGitlabCi();
    expect(gitlab).toContain('mcr.microsoft.com/playwright');
  });

  it('generates README.md and full bundle', () => {
    const readme = generateReadme('https://example.com');
    expect(readme).toContain('# Playwright Automation Suite');

    const suite = generateCiSuite('https://example.com');
    expect(suite.length).toBe(7);
    expect(suite.some((f) => f.path === '.github/workflows/playwright.yml')).toBe(true);
    expect(suite.some((f) => f.path === 'INSTRUCTION.md')).toBe(true);
  });
});
