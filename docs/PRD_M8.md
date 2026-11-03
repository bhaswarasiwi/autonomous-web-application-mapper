# Product Requirement Document (PRD) — Milestone M8
## Playwright Automation Suite (POM, BDD Engine & Deep API Testing)

**Project:** AppMap  
**Version:** 1.0 (Draft)  
**Status:** In Review  
**Author:** Pair Programming (User & AI)  
**Target Milestone:** M8  

---

## 1. Executive Summary & Objective

Tujuan dari Milestone M8 adalah mentransformasikan data pemetaan aplikasi web (State Machine, Elemen Interaktif, Transisi Alur, dan Network Traffic) yang dikumpulkan oleh crawler menjadi **Automation Testing Suite Playwright kelas produksi** yang:
1. **Bersih & Reusable**: Menggunakan pola **Page Object Model (POM)** yang modular, bebas dari dependensi internal AppMap sehingga dapat langsung di-copy ke repo proyek apapun.
2. **Human-in-the-Loop BDD**: Mengintegrasikan skenario Gherkin BDD, baik yang digenerate oleh crawler maupun yang sudah ada sebelumnya (*pre-existing BDD*).
3. **Deep API Testing**: Mendukung validasi komprehensif seluruh HTTP method (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`) baik per-section (isolasi fungsional) maupun cross-section (journey antar-fitur).
4. **CI/CD Ready**: Menghasilkan konfigurasi Playwright dan pipeline CI (GitHub Actions, GitLab CI) tanpa vendor lock-in.

---

## 2. Arsitektur Output Target (Generated Suite)

Output yang digenerate akan disimpan di folder mandiri (misal: `./playwright-suite/`):

```
playwright-suite/
├── pages/                          # Page Object Model (POM)
│   ├── BasePage.ts                 # Base class: goto, waitForStable, URL assertion
│   ├── LoginPage.ts                # State S1 (login form locators & methods)
│   ├── InventoryPage.ts            # State S2 (product cards, cart button)
│   └── index.ts                    # Barrel export
├── features/                       # BDD Gherkin Features
│   ├── auth.feature                # Scenarios navigasi & validasi login
│   ├── inventory.feature           # Scenarios belanja & navigasi
│   └── e2e_journey.feature         # Cross-section end-to-end user journeys
├── steps/                          # Functional Step Definitions
│   ├── auth.steps.ts               # Step defs terhubung langsung ke LoginPage
│   ├── inventory.steps.ts          # Step defs terhubung ke InventoryPage
│   └── common.steps.ts             # Generic steps (Given on page, When click, Then verify)
├── api/                            # API Testing Helpers & Clients
│   ├── client.ts                   # Playwright request context wrapper + auth injector
│   ├── endpoints/                  # Endpoint definitions per modul/section
│   │   ├── auth.api.ts             # POST /login, POST /logout
│   │   └── inventory.api.ts        # GET /items, POST /cart, DELETE /cart/:id
│   └── assertions.ts               # Reusable API status, schema, & latency assertors
├── tests/                          # Playwright Test Specs
│   ├── e2e/                        # UI Functional Tests (POM-driven)
│   │   └── checkout.spec.ts
│   └── api/                        # API Contract & Security Tests
│       ├── section_auth.spec.ts    # Per-section API test
│       └── journey_flow.spec.ts    # Cross-section data flow API test
├── fixtures/                       # Authentication & Environment Setup
│   ├── auth.fixture.ts             # storageState loader per role (guest, member, admin)
│   └── test-context.ts             # Shared state fixtures
├── playwright.config.ts            # Multi-browser & env-driven configuration
└── package.json                    # Minimal dependencies (playwright, @playwright/test)
```

---

## 3. Scope Clarification: M8 vs M9

Berdasarkan analisis kompleksitas, cakupan BDD dipisahkan secara tegas agar Milestone M8 tetap terukur dan dapat diselesaikan dengan kualitas tinggi:

- **Milestone M8 (Current Scope)**: **Generation-First Engine**
  - Generate Page Object Model (POM) classes dari state machine.
  - Generate BDD Feature baru (`.feature`) dan Step Definitions berbasis alur navigasi & transisi riil crawler.
  - Generate Domain-Only API tests (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`).
  - Template konfigurasi Playwright & CI/CD.
- **Milestone M9 (Future Scope)**: **Pre-Existing BDD Importer & Reverse Reconciler**
  - Mengimpor file `.feature` manual yang sudah ada sebelumnya.
  - Bidirectional Fuzzy Matcher (mencocokkan skenario manual ke graph crawler).
  - Gap & Drift Report (mendeteksi step manual yang broken/unreachable).

---

## 4. Domain-Only API Testing (Filter 3rd-Party & Libraries)

Salah satu masalah utama dalam automated API testing dari hasil crawler adalah **noise** dari request pihak ketiga (Google Analytics, Sentry, CDNs, Facebook Pixel, reCAPTCHA, dsb.).

### 4.1 Kebijakan Whitelist Origin & Domain
AppMap menerapkan **Strict Domain Filtering**:
- Hanya merekam dan menguji endpoint yang berada dalam:
  1. `target.allowed_origins` (dari `appmap.config.yaml`).
  2. Same Registrable Domain (domain utama dan subdomain produk, misal: `api.example.com`, `auth.example.com`).
- **Exclude Rules**:
  - Kolom `is_third_party = 1` pada database otomatis di-skip.
  - Filter regex domain eksternal: `google-analytics.com`, `googletagmanager.com`, `sentry.io`, `doubleclick.net`, `cloudflare.com`, dll.
  - Static asset requests (`.png`, `.svg`, `.css`, `.woff2`) di-skip dari API functional test.

### 4.2 Per-Section API Testing (Isolated Component / CRUD)
Fokus: Menguji kontrak, input-output, serta seluruh HTTP method pada satu resource/domain produk.
- `GET`: Mengambil daftar/detail (status `200`, validasi struktur JSON, latency `< 500ms`).
- `POST`: Membuat entitas baru (`201`/`200`, validasi payload body).
- `PUT`: Mengganti seluruh data entitas (status `200`, validasi idempotensi).
- `PATCH`: Modifikasi sebagian field (status `200`).
- `DELETE`: Menghapus entitas (`200`/`204`, diikuti `GET` ulang untuk memastikan `404 Not Found`).

### 4.3 Cross-Section API Testing (Inter-section / User Journey Flow)
Fokus: Menguji rantai data antar-modul tanpa browser (Headless API E2E), meniru alur user:
1. **Section Auth**: `POST /api/login` ➔ Ekstrak session cookie/token.
2. **Section Catalog**: `GET /api/products` ➔ Ambil `item_id`.
3. **Section Cart**: `POST /api/cart/items` ➔ Tambah barang.
4. **Section Checkout**: `POST /api/checkout` ➔ Selesaikan transaksi.

---

## 5. Arsitektur AI Loop: Model Noding & Subgraph Context Windowing

Jika ke depan AppMap mengintegrasikan AI Loop (LLM) untuk mempercantik kode atau menulis skenario bisnis yang lebih natural, terdapat risiko fatal pada proyek besar (100–1000 states): **Token Exhaustion & Lost in the Middle**.

### 5.1 Strategi "Model Noding" (Partitioning Bertingkat)
Alih-alih melempar seluruh database dump ke LLM, AppMap menerapkan **Partitioning Berbasis Node & Subgraph**:

```
[ Massive Graph: 500 States ]
            │
            ▼ Graph Cut / Modular Clustering (Rule-Based)
┌────────────────────────────────────────────────────────┐
│ Cluster A: Auth      Cluster B: Inventory   Cluster C: Checkout │
│ (States S1, S2)      (States S3..S8)        (States S9..S15)    │
└────────────────────────────────────────────────────────┘
            │
            ▼ AI sliding window: Process per cluster / per node
```

1. **Level 1 — High-Level Cluster Sitemap (Macro View)**:
   - AI hanya menerima ringkasan cluster/modul (misal: "Auth Cluster punya 2 state, terhubung ke Inventory").
   - Ukuran token: **hanya ~300 - 500 tokens**.
2. **Level 2 — Isolated Node Context (Micro View / Per-Page Prompt)**:
   - Saat AI men-generate `InventoryPage.ts`, AI **hanya** disuplai paket data titik tersebut (*Node Pack*):
     - `Node Identity`: State S3 (`/inventory`).
     - `Interactive Elements`: Input & Button di halaman tersebut dengan ranked locators.
     - `In/Out Transitions`: State asal (S1) dan state tujuan (S4).
     - `Domain APIs`: API call domain yang terpicu di state tersebut.
   - Ukuran token: **hanya ~800 - 1.500 tokens per prompt**.
3. **Hasil**:
   - Hemat token hingga **95%** dibandingkan whole-graph dumping.
   - AI menghasilkan kode yang sangat presisi, deterministik, dan tanpa halusinasi karena konteksnya fokus pada satu titik (*node*).

---

## 5. Ideal Process & Workflow

```
[ Tim QA / Dev ]
       │
       ├─ (Opsional) BDD Features yang Sudah Ada (.feature)
       │
       ▼
[ AppMap CLI / Visual Studio ]
       │
       ├─ 1. Crawl & Traffic Interception (Playwright Chromium)
       │     └─ Rekam DOM, State Machine, Locators, HTTP Requests & Headers
       │
       ├─ 2. BDD Reconciliation & Gap Analysis
       │     ├─ Cocokkan BDD existing dengan Graph Transisi
       │     └─ Tampilkan Report Drift / Alur Baru
       │
       ├─ 3. Generate Suite (appmap export --format pom)
       │     ├─ pages/* (POM Classes dengan Ranked Locators)
       │     ├─ api/* (Per-section CRUD & Cross-section Journey)
       │     ├─ steps/* (Functional Cucumber/Playwright Step Definitions)
       │     └─ playwright.config.ts & CI Workflows
       │
       ▼
[ External Test Repository / CI Pipeline ]
       │
       ├─ Human Review: Review file .feature & assertion spesifik bisnis
       └─ Run: `npx playwright test` (100% mandiri, zero AppMap dependency)
```

---

## 6. Functional Requirements (Detail Task M8)

### M8.1: POM Generator Engine (`src/export/pom-generator.ts`)
- Menerjemahkan setiap baris `states` menjadi class `Page` TypeScript.
- Menamai class berdasarkan `state.title` atau `state.route_template` (misal: `InventoryPage`).
- Meng-generate property locator berbasis prioritas:
  1. `data-testid` / `data-test`
  2. `getByRole` + `accessibleName`
  3. `getByLabel`
  4. `getByText`
  5. Scoped CSS locator
- Meng-generate action methods:
  - Input field: `async fill<FieldName>(val: string)`
  - Buttons/links: `async click<ActionName>()`
  - Navigation: `async goto()`, `async isLoaded()` (menggunakan anchor selector stabilitas tertinggi).

### M8.2: Enhanced BDD & Step Definitions (`src/export/bdd-generator.ts`)
- Menghasilkan file `.feature` dengan struktur Gherkin standar.
- Mengganti klausa teknis `Then Browser transitions to State S2` dengan assertion bisnis terukur:
  - URL check: `Then User should be on page "/inventory"`
  - Anchor check: `And Element "[data-test='inventory-container']" should be visible`
- Menghasilkan file step definitions TypeScript yang langsung mengeksekusi metode POM terkait (bebas stub error kosong).

### M8.3: Deep API Client & Test Generator (`src/export/api-generator.ts`)
- Memetakan setiap endpoint unik dari tabel `endpoints` menjadi typed function Playwright `APIRequestContext`.
- Auto-generate test spec untuk setiap method (`GET`, `POST`, `PUT`, `DELETE`).
- Menambahkan auto-assertions:
  - HTTP Status match
  - Content-Type header validation
  - Security header compliance (HSTS, CSP, X-Frame-Options)
  - Latency threshold test (misal: response < 1000ms).

### M8.4: Multi-Project Export & CI Templates
- Menyediakan flag CLI:
  ```bash
  appmap export --format pom --out ./output-suite --ci github
  ```
- Menghasilkan file pipeline:
  - `.github/workflows/playwright.yml`
  - `.gitlab-ci.yml`
- Menggunakan parameter environment (`BASE_URL`, kredensial) agar suite dapat langsung dijalankan di Dev, Staging, maupun Prod.

---

## 7. Non-Functional Requirements & Security
- **Zero Secrets**: Tidak pernah mengekspor token asli, password, atau secret keys (selalu menggunakan env var `process.env.TEST_PASSWORD`).
- **Offline / Deterministic**: Generator tidak memerlukan koneksi internet atau API eksternal.
- **Strict Typing**: Semua output POM dan API helper menggunakan TypeScript dengan strict mode (`noImplicitAny`).
- **Fast Execution**: Generator memproses 100+ state dalam waktu < 2 detik.

---

## 8. Kriteria Penerimaan (Acceptance Criteria)

1. `appmap export --format pom --out ./test-suite` menghasilkan struktur folder yang valid dan rapi.
2. Di dalam folder `./test-suite`, perintah `npx playwright test` dapat berjalan sukses (minimal untuk navigasi dasar dan API smoke test).
3. POM class memiliki typing TypeScript yang valid (`tsc --noEmit` pass tanpa error).
4. File `.feature` dapat dibaca oleh Playwright-BDD / Cucumber tanpa parsing syntax error.
5. Endpoint API yang digenerate mencakup method yang terdeteksi (`GET`, `POST`, `PUT`, `DELETE`) dan dapat dieksekusi via `request` context.
