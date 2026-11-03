import type { GeneratedFile } from './pom-generator.js';

export function generatePlaywrightConfig(
  baseUrl = 'https://example.com',
  testIdAttribute = 'data-testid',
): string {
  return `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ['html', { open: 'never' }],
    ['list']
  ],
  use: {
    baseURL: process.env.BASE_URL || ${JSON.stringify(baseUrl)},
    testIdAttribute: ${JSON.stringify(testIdAttribute)},
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'api',
      testMatch: /tests\\/api\\/.*\\.spec\\.ts/,
    },
  ],
});
`;
}

export function generatePackageJson(): string {
  return JSON.stringify(
    {
      name: 'playwright-automation-suite',
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        test: 'playwright test',
        'test:headed': 'playwright test --headed',
        'test:ui': 'playwright test --ui',
        'test:api': 'playwright test tests/api',
        'test:e2e': 'playwright test tests/e2e',
        report: 'playwright show-report',
      },
      devDependencies: {
        '@playwright/test': '^1.44.0',
        typescript: '^5.4.5',
      },
    },
    null,
    2
  ) + '\n';
}

export function generateTsConfig(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'Node16',
        moduleResolution: 'Node16',
        lib: ['ES2022', 'DOM'],
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
      },
      include: ['pages/**/*.ts', 'api/**/*.ts', 'tests/**/*.ts', 'steps/**/*.ts', 'playwright.config.ts'],
    },
    null,
    2
  ) + '\n';
}

export function generateGithubWorkflow(): string {
  return `name: Playwright Tests

on:
  push:
    branches: [ main, master ]
  pull_request:
    branches: [ main, master ]

jobs:
  test:
    timeout-minutes: 30
    runs-on: ubuntu-latest
    steps:
    - uses: actions/checkout@v4
    - uses: actions/setup-node@v4
      with:
        node-version: 20
        cache: 'npm'
    - name: Install dependencies
      run: npm ci
    - name: Install Playwright Browsers
      run: npx playwright install --with-deps chromium
    - name: Run Playwright tests
      run: npm test
      env:
        BASE_URL: \${{ secrets.BASE_URL }}
        TEST_PASSWORD: \${{ secrets.TEST_PASSWORD }}
    - uses: actions/upload-artifact@v4
      if: always()
      with:
        name: playwright-report
        path: playwright-report/
        retention-days: 14
`;
}

export function generateGitlabCi(): string {
  return `stages:
  - test

playwright:
  stage: test
  image: mcr.microsoft.com/playwright:v1.44.0-jammy
  script:
    - npm ci
    - npm test
  artifacts:
    when: always
    paths:
      - playwright-report/
    expire_in: 2 weeks
`;
}

export function generateInstructionMd(baseUrl = 'https://example.com'): string {
  return `# 🚀 Panduan Instalasi & Penggunaan Test Suite Playwright

Paket ini dibuat secara otomatis oleh **AppMap** sebagai test suite mandiri (*standalone & portable*). Seluruh Page Object Model (POM), skenario BDD Gherkin, dan API tests sudah dirakit siap pakai.

---

## 📋 1. Prasyarat Sistem
- **Node.js**: Versi 18.x atau 20.x ke atas.
- **NPM**: Versi 9.x ke atas.

---

## ⚙️ 2. Langkah Instalasi (Hanya 2 Perintah)

Buka terminal pada direktori ini, lalu jalankan:

\`\`\`bash
# 1. Pasang dependensi (@playwright/test & typescript)
npm install

# 2. Unduh browser Chromium Playwright
npx playwright install chromium
\`\`\`

*(Catatan: Jika berjalan di Linux CI atau server tanpa GUI, gunakan \`npx playwright install --with-deps chromium\`)*

---

## 🧪 3. Cara Menjalankan Pengujian

| Kebutuhan | Perintah Terminal | Keterangan |
| :--- | :--- | :--- |
| **Jalankan Semua Test** | \`npm test\` | Berjalan di latar belakang (Headless) |
| **Mode Browser Terlihat** | \`npm run test:headed\` | Jendela browser Chromium akan terbuka saat tes berjalan |
| **Interactive Test Runner** | \`npm run test:ui\` | Membuka antarmuka interaktif resmi Playwright |
| **Uji Khusus API** | \`npm run test:api\` | Menjalankan seluruh spesifikasi API domain |
| **Buka HTML Report** | \`npm run report\` | Membuka laporan hasil pengujian interaktif |

---

## 🌐 4. Mengubah Target URL & Environment

Secara default, tes ditargetkan ke:
\`\`\`
${baseUrl}
\`\`\`

Jika Anda ingin mengganti target URL (misalnya dari Staging ke Production) tanpa mengubah kode:
- **Windows (PowerShell)**:
  \`\`\`powershell
  $env:BASE_URL="https://prod.mycorp.id"; npm test
  \`\`\`
- **Linux / macOS (Bash)**:
  \`\`\`bash
  BASE_URL="https://prod.mycorp.id" npm test
  \`\`\`

---

## 📁 5. Struktur Berkas yang Diekstrak

\`\`\`text
├── pages/                   # Page Object Model (POM) per halaman
│   ├── BasePage.ts          # Kelas induk Playwright dengan helper & anchor
│   └── *Page.ts             # Locator bertipe & action method per state
├── steps/                   # Definisi langkah (Step definitions BDD)
│   └── common.steps.ts      # Mapping otomatis Gherkin ke metode POM
├── tests/                   # Kumpulan skenario pengujian
│   ├── *.feature            # Skenario BDD Gherkin per alur transisi
│   └── api/specs/           # Automated API specs (GET, POST, PUT, DELETE)
├── api/                     # Wrapper Client API
│   └── client.ts            # Client HTTP bawaan Playwright
├── .github/workflows/       # CI/CD otomatis untuk GitHub Actions
├── .gitlab-ci.yml           # CI/CD otomatis untuk GitLab CI
├── playwright.config.ts     # Konfigurasi runner Playwright
├── package.json             # Manifest script & dependencies
└── INSTRUCTION.md           # Panduan ini
\`\`\`

---

## 🔄 6. Cara Pindah ke Project Baru
1. Ekstrak file zip ini ke repositori project baru Anda.
2. Tidak ada ketergantungan ke folder crawl AppMap sebelumnya (100% independen).
3. Anda dapat langsung menambahkan skenario custom di folder \`tests/\` atau menyesuaikan Page Objects di \`pages/\`.
`;
}

export function generateReadme(baseUrl = 'https://example.com'): string {
  return `# Playwright Automation Suite

Generated automatically by **AppMap**. 100% standalone and portable.

## Quickstart

\`\`\`bash
# 1. Install dependencies
npm install

# 2. Install Playwright browser
npx playwright install chromium

# 3. Run all tests
npm test

# 4. Run API tests only
npm run test:api

# 5. View test report
npm run report
\`\`\`

## Configuration
- Target Base URL: \`${baseUrl}\` (override via \`BASE_URL\` environment variable).
- CI/CD ready: includes GitHub Actions (\`.github/workflows/playwright.yml\`) and GitLab CI (\`.gitlab-ci.yml\`).
- Detailed setup instructions: see **INSTRUCTION.md**.
`;
}

export function generateCiSuite(
  baseUrl = 'https://example.com',
  testIdAttribute = 'data-testid',
): GeneratedFile[] {
  return [
    { path: 'playwright.config.ts', content: generatePlaywrightConfig(baseUrl, testIdAttribute) },
    { path: 'package.json', content: generatePackageJson() },
    { path: 'tsconfig.json', content: generateTsConfig() },
    { path: '.github/workflows/playwright.yml', content: generateGithubWorkflow() },
    { path: '.gitlab-ci.yml', content: generateGitlabCi() },
    { path: 'README.md', content: generateReadme(baseUrl) },
    { path: 'INSTRUCTION.md', content: generateInstructionMd(baseUrl) },
  ];
}

