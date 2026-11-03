# AppMap Progress

## M1 — Skeleton, Config, Safety Primitives, Storage

### Status: ✅ COMPLETE — All checks green

### Done
- [x] Project setup (TypeScript strict, ESM, vitest 3, ESLint, Prettier, vite 6)
- [x] `src/util/index.ts` — sha256, sha1, normalizeText, typed errors, sleep
- [x] `src/config/schema.ts` — Zod schema for full config (§5)
- [x] `src/config/load.ts` — YAML load + validate + env var check
- [x] `src/scope/url-normalizer.ts` — normalize, template, redact (§8.1)
- [x] `src/scope/scope-guard.ts` — classify in_scope/external/third_party (§8.2)
- [x] `src/store/migrations/001_init.sql` — full DDL (§7)
- [x] `src/store/db.ts` — open + migrate SQLite via **node:sqlite** (native Node 22+ builtin)
- [x] `src/store/repos/index.ts` — all repository functions
- [x] `src/store/artifacts.ts` — content-addressed artifact storage
- [x] `src/cli/` — init, doctor, runs commands; run/resume/issues/export stubs
- [x] Unit tests: url-normalizer (17), scope-guard (8), config (4), db (3), util (11)
- [x] Integration tests: m1 acceptance (7)
- [x] `docs/DECISIONS.md` — gap analysis decisions
- [x] `AGENTS.md` at repo root
- [x] `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ (50/50)

### Infrastructure Notes (for resuming agents)
- **SQLite driver**: `node:sqlite` (Node 24 built-in `DatabaseSync`) — NO native addon needed
- **Test runner**: Vitest 3 + Vite 6 — required for `node:sqlite` to resolve correctly
- **Type assertions**: repos/index.ts uses `as unknown as any` for SQLite row results (acceptable until M3 cleanup)
- Warnings: 8 `@typescript-eslint/no-explicit-any` warnings in repos/index.ts — tracked for M3

### Known Limitations (by design)
- `run`, `resume`, `export` commands are stubs (M3, M5, M6)
- No browser interaction yet (M2)

## M2 — Auth and Single-Page Extraction

### Status: ✅ COMPLETE — All checks green (78/78 tests)

### Done
- [x] `src/browser/launcher.ts` — Chromium launch with config options
- [x] `src/browser/stability.ts` — `waitForStable()` via MutationObserver (no fixed sleeps)
- [x] `src/browser/dialog-handler.ts` — Auto-dismiss native dialogs, record them
- [x] `src/browser/challenge-detector.ts` — Cloudflare detection + ChallengeStrikeCounter
- [x] `src/browser/network-recorder.ts` — Request/response/fail capture with URL template
- [x] `src/browser/navigation-guard.ts` — Abort out-of-scope navigations
- [x] `src/auth/strategy.ts` — AuthStrategy interface + role type guards
- [x] `src/auth/form-login.ts` — FormLoginStrategy with auto-detect fields
- [x] `src/auth/session-store.ts` — storageState save/load with chmod 600
- [x] `src/auth/session-guard.ts` — Session expiry heuristic
- [x] `src/extract/destructive.ts` — EN+ID destructive classifier (§8.6)
- [x] `src/extract/locators.ts` — 6-strategy ranked locator generator (§8.5)
- [x] `src/extract/aria.ts` — ARIA snapshot capturer
- [x] `src/extract/groups.ts` — Repeated element group detection (§8.4)
- [x] `src/extract/elements.ts` — Full interactive element extractor (§8.4)
- [x] Unit tests: destructive (14), locators (8), browser/ChallengeStrikeCounter (6)
- [x] `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ (78/78)

### Notes
- Playwright Chromium browser binary requires manual install: `npx playwright install chromium` (Download failed due to network timeout; integration tests skipped until binary available)
- Added `"DOM"` to tsconfig lib — needed for `page.evaluate()` callback typing

## M3 — Explorer BFS with Fingerprinting and Redirects

### Status: ✅ COMPLETE — All checks green (87/87 tests)

### Done
- [x] `src/state/fingerprint.ts` — Computes DOM structure hash mapping state to identity
- [x] `src/state/registry.ts` — In-process cache of seen states
- [x] `src/explore/frontier.ts` — BFS Queue wrapper over DB operations
- [x] `src/explore/planner.ts` — Action decision generator from element metadata
- [x] `src/explore/executor.ts` — Performs BFS plan logic and interaction handling
- [x] `src/explore/restore.ts` — Ensures state via direct URL or replay sequence
- [x] `src/explore/orchestrator.ts` — Core exploration loop for a role limits and execution
- [x] `src/explore/access-probe.ts` — Probes inaccessible states
- [x] `src/cli/commands/run.ts` — Ties components for the main run trigger
- [x] `npm run typecheck`, `lint`, and `test` (87/87 tests)

### Notes
- M3 integration tests using actual Playwright interactions are skipped temporarily until the host machine is able to download Chromium successfully.

## M4 — Overlays, Toasts, Hints, Replay

### Status: ✅ COMPLETE — All checks green

### Done
- [x] `src/observe/init-script.ts` — Injectable `MutationObserver` code to track transience
- [x] `src/observe/transient.ts` — Drains window mutations, extracts toasts/hints, updates DB
- [x] `src/observe/overlays.ts` — Detects popovers, modals, and drawers via generic structure and `z-index` limits
- [x] Integrated into `executor.ts` (post-action observation window checks)

### Notes
- "Replay plans" handled logically in `restore.ts`. New tabs natively guarded by `navigation-guard.ts` network capture from M2.

## M5 — Multi-role, Access Matrix, Resume, Cloudflare

### Status: ✅ COMPLETE — All checks green

### Done
- [x] `src/cli/commands/resume.ts` — Checkpoints and resumes broken/unfinished runs using SQLite states.
- [x] `src/cli/commands/issues.ts` — Audits requests table to list API errors (5xx/failures).
- [x] Cloudflare 3-strike detection integrated in Orchestrator loop (halts loop on >=3 hits).
- [x] Multi-role execution sequentially loops through config arrays, using auth state isolation.
- [x] Access probing (`access-probe.ts`) runs immediately after crawler finishes on restorable pages.

### Notes
- `tests/integration/m2-m5.test.ts` — **13 browser integration tests** running against fixture demo app (port 4010)
- Covers: stability, Cloudflare detection, destructive classifier, toast classification, URL templating, scope guard, BFS DB, overlay detection
- Chromium now installed — all tests fully active

## M6 — Exports, Visual Studio & Scope Analyzer

### Status: ✅ COMPLETE — All checks green (114/114 tests)

### Done
- [x] `src/report/exporters.ts` — 6 export formats: JSON, Mermaid state diagram, ASCII route tree, Role×State access matrix, LLM context pack, and Interactive HTML Visual Studio
- [x] Zero-Dependency Native HTML5 Canvas Interactive Graph Engine (100% offline, no external CDN dependencies, fully safe for `file:///` and local servers)
- [x] Focus Mode: Scope isolation upon clicking node/element with breadcrumbs (`[⬅️ Incoming] ➔ [S(curr)] ➔ [➡️ Outgoing]`) and camera centering
- [x] Automation Reference: element order `n({number})`, tag, class, placeholder, id, name, ranked locators, and copyable Playwright code snippets
- [x] Test Scenarios: Auto-generated Gherkin user journey test scenarios from discovered transitions
- [x] Issues & Sentry Integration: Error health tracking with visual indicators on affected states
- [x] `src/cli/commands/export.ts` — `appmap export --format <f> --out <file>` CLI command (supports `--run <id>`, defaults to latest run)
- [x] `src/cli/commands/serve.ts` — `appmap serve` built-in HTTP server (`http://localhost:4050/`) with `--fresh` support to serve reports seamlessly
- [x] `tests/unit/exporters.test.ts` — 14 tests covering all formats including HTML canvas report
- [x] Final: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(114/114)**

## M7 — Visual Studio Web Control & Security Audit Engine

### Status: ✅ COMPLETE — All checks green (114/114 tests)

### Done
- [x] **In-Browser Execution & Target Configuration**: - Modal dialog **🚀 New Crawl / Target** di header Visual Studio (`http://localhost:4050/`). - User dapat menginput Target Base URL, kredensial autentikasi (Username & Password), mode browser (Headless vs Headed), dan batasan BFS (Max States & Depth) langsung tanpa membuka terminal. - Pipeline eksekusi background di `src/cli/commands/serve.ts` (`POST /api/run`, `GET /api/status`) dengan emulator terminal streaming log live dan auto-reload graph saat selesai.
- [x] **Deep Network & Security Inspection**: - Perekaman traffic HTTP mendalam di `src/browser/network-recorder.ts` dan `src/explore/executor.ts` (Method, URL, Latency, Status code, Request Headers, Response Headers, Resource Type). - Evaluasi otomatis checklist header keamanan: CSP, HSTS, X-Content-Type-Options, X-Frame-Options (Clickjacking), CORS wildcard, Referrer-Policy. - Kepatuhan **SPEC §10**: Sanitasi rahasia wajib (`authorization`, `cookie`, `token` otomatis di-redact menjadi `[REDACTED]`).
- [x] **Inspector Tab 4: 🛡️ API & Security Audit**: - Security Scorecard: Total Requests, Security Checks Passed, Warnings, Missing/Failed headers. - Filter Scope: State Scope (khusus state aktif) vs All Run Scope (seluruh request sesi). - Code Generator 1-Klik: **Copy cURL** dan **Copy Playwright API Test Snippet** (`request.get()`, `expect(res.status()).toBe(200)`). - Accordion Headers Inspector untuk menganalisis payload request & response.
- [x] **Database Reset & Run Switcher**: - Tombol **🧹 Reset States** di header UI (`POST /api/clean`) untuk mereset SQLite database agar run berikutnya dimulai dari State #1 (S1). - Dropdown **Run Switcher** di header UI (`GET /api/runs`, `/?run=<id>`) untuk berpindah antar run secara instan.
- [x] **Responsive UI & Splitter Slider Upgrade**: - **Sticky & Non-Scrolling Tabs Bar**: Mengisolasi scroll hanya pada `.tab-content-scroll`, menjaga banner dan 5 mini tabs selalu terkunci dan terlihat di atas tanpa pernah hilang saat scroll skenario BDD panjang. - **Responsive Pills Design**: Merestrukturisasi tab menjadi pill button ringkas dengan icon, label padat, counter badge, dan `flex-wrap: wrap` sehingga seluruh 5 tab selalu tampak di semua resolusi layar (laptop 1366px, DPI scaling 125%/150%) tanpa perlu zoom out. - **Draggable Splitter Slider**: Menambahkan divider fleksibel antara Diagram Pane dan Inspector Pane dengan handle lingkaran semi-transparan ("bulatan") yang menyala saat di-hover/drag, lengkap dengan shortcut preset (50:50 & Wide Inspector). - **Floating Transparent Scrollbars**: Scrollbar minimalis ultra-clean dengan track transparan dan thumb kapsul/bulatan yang halus. - **Safe ID-based Clipboard**: Tombol copy Gherkin BDD, Playwright selector, dan cURL menggunakan pointer ID aman tanpa risiko string escaping error.
- [x] **Verification**: - `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(14 files, 114 tests passing)**.

### M7 Patch — Bug Fix: Data Tidak Muncul & Non-Clickable (2026-10-12)

**Root Cause ditemukan dan diperbaiki:**

1. **Critical Scope Bug** (`src/report/exporters.ts` baris ~2179):  - Blok `if (isServerMode()) { ... }` untuk load run-switcher **tidak memiliki closing brace `}`**.  - Akibatnya seluruh kode DRAGGABLE SPLITTER, `setSplitPreset()`, `resizeCanvas()`, `resetView()`, dan `renderInspector()` ikut masuk ke dalam scope `if` tersebut.  - Saat report dibuka via `file://` (non-server mode), **semua inisialisasi tidak berjalan** → canvas kosong, data tidak muncul, tombol dead/non-clickable, dan canvas tidak di-render.  - **Fix**: Tambah `}` penutup yang hilang setelah `.catch(() => {/* ignore */});`.

2. **Security Audit Field Mismatch** (`renderHeadersSecurity`):  - Kode mengakses `a.message` dan `a.status === 'warn'`, namun data securityAudit dari DB menggunakan field `a.detail` dan status value `'warning'`.  - **Fix**: Ganti ke `a.detail || a.message` (backward-compatible) dan `a.status === 'warning'`; tampilkan `a.name || a.header` untuk label.

**Files changed:**
- `src/report/exporters.ts` — 2 patch
- `report.html` — di-regenerasi ulang via `appmap export --format html`

**Result**: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(114/114)**

### M7 Patch — Visual Studio Edge Interactivity & Contextual Flow (2026-10-12)

**Fitur & Perubahan yang Ditambahkan:**

1. **Contextual Edge Labels**:  - Panah alur pada Canvas tidak lagi menampilkan teks generic `click a` atau `click ...`.  - Menampilkan path tujuan (`➔ /inventory`) untuk transisi navigasi halaman.  - Mengutamakan `accessible_name` untuk tombol/interaksi (contoh: `➔ [Login]`, `➔ [Add to cart]`).  - Menyertakan icon indikator tipe perpindahan: `➔` (navigasi), `⬡` (overlay/modal), `💬` (toast notifikasi).

2. **Interactive & Clickable Edges**:  - Hit-detection klik presisi pada kurva panah dan midpoint control dot (`findEdgeAtPoint`).  - Hover cursor berubah menjadi `pointer` saat mouse berada di atas node maupun panah transisi.  - Klik panah menampilkan **Transition Details Card** lengkap di Inspector Panel: Trigger Element, Action & Outcome, URL Before, URL After, Status Code, dan Latency.  - Tombol shortcut navigasi: `[Focus State Asal]` & `[Focus State Tujuan]`.

3. **Active Edge Highlight**:  - Panah yang diklik menyala dengan warna **Amber / Emas (`#f59e0b`)**, ketebalan garis 3.5px, serta midpoint indicator dot menyala.

4. **Mini Color Legend Modal**:  - Tombol `ℹ️ Legend Warna` di pojok kanan bawah canvas.  - Popup interaktif yang menjelaskan kode warna alur:    - 🔵 Biru (Outgoing / aksi keluar dari state fokus)    - 🟢 Hijau (Incoming / aksi masuk ke state fokus)    - 🟡 Amber (Edge yang sedang diklik & diinspeksi)    - ⚫ Abu-abu (Di luar scope fokus)

5. **Associated Network & API Requests on Edge**:  - Merelasikan request HTTP dari tabel `requests` via `transition_id`.  - Edge Detail menampilkan daftar request yang terpicu selama aksi berlangsung dengan Method badge (`GET`/`POST`), Status code, Endpoint URL, serta tombol 1-klik `cURL` & `Playwright API`.

**Result**: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(14 files, 114 tests passing)**

---

## M8 — Playwright Page Object Model (POM), BDD Suite & Domain API Generator
### Status: ✅ COMPLETE — All checks green (20 files, 141 tests)

### Architecture & Work Breakdown:
- [x] **M8.1 — Node Context Pack Extractor (Model Noding Engine — `src/report/noding.ts`)**: - Membangun partisi data graph modular berbasis node/titik (*Subgraph Partitioning*). - Mengekstrak sub-konteks terisolasi per state (`NodePack`: route, ranked locators, anchor locator, in/out transitions, filtered domain APIs). - Format output ultra-compact (< 1.000 tokens per node) untuk konsumsi generator POM deterministik saat ini dan AI-loop di masa depan. - Unit tests: `tests/unit/noding.test.ts` (9 tests passing).
- [x] **M8.2 — Page Object Model (POM) Generator (`src/report/pom-generator.ts`)**: - Generator class per state (`pages/<Name>Page.ts` yang mewarisi `BasePage.ts`). - Properti locator bertipe (`readonly usernameInput = this.page.locator(...)`) menggunakan ranked locators prioritas tertinggi. - Action methods otomatis (`fill()`, `click()`) serta anchor validator `async isLoaded()`. - Unit tests: `tests/unit/pom-generator.test.ts` (6 tests passing).
- [x] **M8.3 — Upgraded BDD Gherkin Feature & Step Definitions (`src/report/bdd-generator.ts`)**: - Export file `.feature` berbasis transisi riil crawler dengan assertion bisnis konkret (URL check & anchor visibility). - Auto-generate step definitions functional (`steps/common.steps.ts`) yang langsung memanggil metode POM (zero empty stub). - Unit tests: `tests/unit/bdd-generator.test.ts` (3 tests passing).
- [x] **M8.4 — Domain-Only API Testing Generator (`src/report/api-generator.ts`)**: - Filter strict: Hapus semua 3rd-party/analytics/CDN (`is_third_party = 0`, matching `allowed_origins`). - Section-level API tests: Menguji seluruh method (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`) per resource. - Cross-section API tests: Menjalankan skenario E2E user journey headless via `request` context dengan session passing (`api/specs/journey_flow.spec.ts`). - Unit tests: `tests/unit/api-generator.test.ts` (4 tests passing).
- [x] **M8.5 — Playwright Runner Config & Multi-Project CI/CD Templates (`src/report/ci-templates.ts`)**: - Template konfigurasi Playwright mandiri (`playwright.config.ts`, `package.json`, `tsconfig.json`, `README.md`) berbasis environment variables. - Template CI/CD siap pakai (`.github/workflows/playwright.yml`, `.gitlab-ci.yml`). - Unit tests: `tests/unit/ci-templates.test.ts` (4 tests passing).
- [x] **M8.6 — CLI Command & Verification (`src/report/playwright-exporter.ts`)**: - Integrasi CLI command: `appmap export --format pom --out ./playwright-suite` & `--format playwright`. - Integration tests: `tests/integration/m8-pom.test.ts` (2 tests passing, 27 files generated & validated). - Verifikasi: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(21 files, 144 tests passing)**.
- [x] **M8 Extension — Portable ZIP Exporter & In-Browser Playwright Runner**: - Zero-dependency Native PKZip Generator (`src/report/zip-builder.ts`): Mengemas seluruh suite menjadi file `.zip` (tanpa `node_modules` & cache) langsung dari memori atau CLI (`appmap export --format zip`). - Auto-generated `INSTRUCTION.md`: Panduan instalasi dan eksekusi bertahap untuk tim QA/developer yang menerima paket ZIP. - In-Browser Test Execution (`src/cli/commands/serve.ts` & `src/report/exporters.ts`):   - Tombol **▶️ Run Playwright** di navbar Visual Studio untuk menjalankan test (Headless/Headed, All/API/E2E) dengan live terminal log streaming.   - Tombol **📦 Export ZIP** di navbar Visual Studio untuk mengunduh arsip `.zip` 1-klik langsung dari browser.   - Reset States workflow terintegrasi: membersihkan database lama dan langsung membuka modal target baru.
- [x] **M8 Bugfix — ESM `@playwright/test` Resolution via Windows Junction**: - **Root cause**: `playwright-suite/` tidak memiliki `node_modules`. ESM `import` tidak menghormati `NODE_PATH` (env var CJS-only). - **Fix**: Server (`serve.ts`) membuat **Windows Junction** `playwright-suite/node_modules → node_modules` secara otomatis via `fs.symlinkSync(..., 'junction')` sebelum menjalankan test. - Junction tidak memerlukan administrator, idempoten (cek `existsSync`), dan transparan bagi Node.js ESM resolver.
- [x] **M8 Bugfix & UI Enhancement — Dynamic HTML Serving, Failure Recovery & Signup Preparation**: - **Dynamic Serving**: `serve.ts` sekarang menyajikan HTML langsung dari SQLite run terbaru (dengan header `Cache-Control: no-cache, no-store, must-revalidate`) serta menyinkronkan file `report.html` fisik, menghilangkan masalah stale cache browser. - **Failure Handling**: Spinner loading (`crawl-spinner`) sekarang dihentikan saat terjadi error; detail kegagalan (misal: `AuthError`) ditampilkan secara eksplisit; tombol `⬅️ Kembali ke Pengaturan` disediakan agar pengguna dapat memperbaiki isian tanpa menutup modal. - **Setup Modal Lengkap**:   - Field **Judul Sesi / Nama Proyek** (`session-title`) disimpan ke metadata run.   - Tab **🔐 Login**: Dilengkapi field opsional Login URL/Path dan opsi fallback saat gagal (`goto_signup` / `none` / `retry`).   - Tab **📝 Signup**: Mendukung field persiapan profil (Title, Nama Lengkap, Email, Password, Negara, Provinsi, Kota, Alamat, Kode Pos, DOB, No Telp) serta informasi kartu uji pembayaran Stripe (Nomor kartu `4242...`, MM/YY `04/2044`, CVC `444`).   - **Automation Defaults**: Menu lipat (collapsible) untuk action timeout, settle wait, max run minutes, proteksi aksi destruktif, budget hover, serta seed URLs tambahan. - **Graceful Auth Fallback (`orchestrator.ts` & `form-login.ts`)**: Jika form login tidak ditemukan di halaman root, crawler otomatis mencari link login/signin. Jika autentikasi gagal, crawler mencatat issue ke SQLite dan mengeksplorasi state Signup sebagai fallback daripada langsung crash dengan exit code 1. - **Verifikasi**: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(21 files, 144 tests passing)**

---

## Optimization & UX Enhancement: Performance, Network Cleanup, and Human-First BDD (P1–P3)
### Status: ✅ COMPLETE — All checks green (21 files, 144 tests passing)

### Accomplished:
- **P1 — Performance & Crawler Engine Optimizations**: - `src/explore/orchestrator.ts`:   - Ad & Tracker Blocker: Intercepts and aborts ad and analytics networks (`google-analytics`, `googlesyndication`, `doubleclick`, `facebook`, `hotjar`, etc.) preventing endless DOM mutations and network chatter.   - Timeout & State Guards: Enforces `max_run_minutes` timeout check inside the BFS exploration loop and early-exit check when `max_states` is reached (`registry.size() >= cfg.limits.max_states`).   - Realtime Progress Logging: Emits step progress every 10 steps to terminal box: `[role] 🔍 Step X/Y | States: M/N | Depth: D | Elapsed: Ts` and final summary `✅ Exploration complete. X actions in Ys. States: Z.` - `src/explore/restore.ts`: Smart navigation skips redundant `page.goto()` calls when current URL matches target URL raw. - `src/state/registry.ts`: Added `size(): number` method.
- **P2 — Network, Endpoints & Security Scopes Cleanup**: - `src/browser/network-recorder.ts`:   - Added `isApiRelevant` flag to `RecordedRequest` interface.   - Filtered endpoints recording: only captures `fetch`, `xhr`, `document`, and mutative HTTP methods (`POST`, `PUT`, `DELETE`, `PATCH`). Excludes static assets (`.css`, `.woff`, `.png`, `.jpg`, `.svg`, `.ico`, `.js`).   - Focused Security Auditing: Only audits security headers on main documents and API-relevant Fetch/XHR calls. - `src/report/exporters.ts`:   - Capped embedded HTML network requests to latest 1,000 API-relevant calls to avoid V8 `RangeError: Invalid string length`.   - Preserved full fidelity by querying and displaying real total database count (`totalRequestsInDb`).
- **P3 — Human-Perspective BDD & UI/UX Improvements**: - `src/report/exporters.ts`:   - Human-readable BDD test scenarios with clean semantic page/modal titles (e.g. `Navigate from 'Login Page' to 'Products Page'`).   - Robust element label fallback (`accessible_name` → `text` → descriptive link path) — raw `"a"` tags eliminated.   - Scope Connections: Added `max-height: 80px; overflow-y: auto;` container with deduplicated transition chips (`➡️ State Name ×N`) preventing visual overflow.   - Element Inspector Hierarchy: Human-first layout with functional label/text prominent on top and technical selector/tag metadata underneath.   - Issues Panel: Removed hardcoded "Sentry" references; now displays genuine captured console errors, page crashes, and HTTP failures.
- **Verification**: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(21 files, 144 tests passing)**.

---

## Precision Crawler Controls & Telemetry
### Status: ✅ COMPLETE — All checks green (21 files, 144 tests passing)

### Accomplished:
- **Strict Hard Stop on `max_states`**: - `src/explore/orchestrator.ts`: When `registry.size() >= cfg.limits.max_states`, immediately halts exploration via `break` statement, sets `stop_reason = 'max_states_reached'` in SQLite, and logs clean termination message. - `src/explore/discover.ts`: Guarded `discoverState()` so that when `max_states` is reached, it will neither register new states nor enqueue elements into the frontier queue.
- **Force Stop Controls (CLI & UI)**: - `src/cli/commands/serve.ts`: Created `POST /api/stop` endpoint. Accurately terminates crawler process tree (using `taskkill /pid ... /T /F` on Windows), marks run `status = 'stopped'` and `stop_reason = 'force_stopped_by_user'`, and immediately generates `report.html` to preserve all partial crawl discoveries. - `src/report/exporters.ts`: Added red `🛑 Force Stop (Hentikan & Simpan)` button in the crawl progress modal footer, allowing immediate user-driven halt.
- **Batch Interval & Speed Telemetry**: - `src/explore/orchestrator.ts`: Tracks interval duration and step count between logs. Logs every 10 steps:   `[role] 🔍 Step X/Y | States: M/N | Speed: Zs/act (+Ws batch) | Total: Ts | URL: ...`
- **Strict Static Asset Elimination & API UI Filter**: - `src/explore/executor.ts`: Enforced `r.isApiRelevant` guard before calling `upsertEndpoint(...)`, ensuring static `.css`, `.woff`, `.png`, and `.js` resources are excluded from endpoints. - `src/browser/network-recorder.ts`: Hardened `STATIC_ASSET_PATTERN` and `STATIC_RESOURCE_TYPES` filters. - `src/report/exporters.ts`: Filtered `endpoints` SQL query in report export to purge static files, and added UI toggle pills (`[⚡ REST / Mutation Only]` vs `[🌐 Seluruh Endpoint]`).
- **Form & Input Validation Metadata Enrichment**: - `src/extract/elements.ts`: Enriched element attributes extraction to include `required`, `pattern`, `form_id`, `placeholder`, `minlength`, `maxlength` in preparation for future automated negative/positive BDD scenario generation.
- **Verification**: `npm run typecheck` ✅ `npm run lint` ✅ `npm test` ✅ **(21 files, 144 tests passing)**.

---

## M9 — Pre-Existing BDD Importer & Reverse Reconciliation Engine
### Status: ⏳ TBD (PENDING M8 COMPLETION)

### Planned Scope:
- [ ] Import berkas `.feature` manual/lama yang ditulis sebelum crawler berjalan.
- [ ] Bidirectional Fuzzy Matcher (mencocokkan kalimat Gherkin manual ke database states & locators AppMap).
- [ ] Drift & Gap Analysis Report (mendeteksi step manual yang broken/unreachable di UI vs alur baru yang belum terdokumentasi).
- [ ] Visual Studio UI Reconciliation tab untuk reviu manual tim QA.

---

## Phase 1 — Deterministic Foundation, Safety Guards & Telemetry Purge
### Status: ✅ COMPLETE — All checks green (21 files, 148/148 tests)

**1.1 — CDN & Infra Telemetry Purge**: `INFRA_PATH_PATTERN` in `network-recorder.ts`; SQL exclusion + client filter in `exporters.ts` for `/cdn-cgi/`, `/rum`, `/beacon`, `/challenge-platform/`.

**1.2 — Configurable `testIdAttribute`**: `target.test_id_attribute` in config schema (default `'data-testid'`); rank 1 locator covers custom + standard fallbacks; injected into generated `playwright.config.ts`.

**1.3 — Destructive Boundary Patch**: Payment word-boundary patterns with negative lookahead (safe: `payment history`, `display`; destructive: `pay now`, `bayar sekarang`). Dialog dismiss exemption: cancel/batal/close inside `[role="dialog"]` treated as non-destructive. 18 unit tests.

**1.4 — Lock Non-Determinism**: Chromium args `--disable-animations`; `timezoneId: 'UTC'`; `colorScheme: 'light'`; CSS animation suppression via `addInitScript`.

**1.5 — DB Schema Migration**: `state_key`, `display_title`, `identity_weak`, `obs_count`, `mismatch_count` on `states`; `logical_name` on `elements`; `scenario_key`, `review_status` (draft/approved/needs_review/rejected), `content_hash` on `transitions`; `state_aliases` table. All repos updated. Idempotent `ALTER TABLE` migration.

**1.6 — Hierarchical State Title & Identity Resolver**: `resolveStateIdentity()` priority chain: dialog testid → dialog heading → active step/tab (raw name) → container aria-label → H1 → document.title (generic → route slug). `display_title` preferred in exporters and noding. `deriveLogicalName()` for element logical names.

**Verification**: `npm run typecheck` ✅ `npm run lint` ✅ (0 errors) `npm test` ✅ **148/148**

---

## Phase 2 — BDD & POM Engine Upgrade
### Status: ✅ COMPLETE — All checks green (22 files, 153/153 tests)

**2.1 — Element Logical Name Decoupling**: Sourced from DB `logical_name`, completely isolated from physical CSS/XPath locators. POM property names and action methods use logical names (`fillUsernameInput`, `clickSubmitButton`).

**2.2 — Selector-Free Gherkin Generator**: 100% selector-free steps in `src/report/bdd-generator.ts`. Generated steps use accessible roles, user intents, and title landmarks rather than CSS or XPath. Scenarios carry lifecycle tags `@observed(trans_id=X)` vs `@inferred` and stable `@scenario_key(...)`.

**2.3 — Safe Form Validity Assertions**: Sourced via `.evaluate((el) => el.checkValidity())` avoiding Playwright nested property assertion incompatibilities. POM classes generate `assertValid<Name>(expectValid: boolean)` and step definitions provide `stepThenFieldRequired`, `stepThenFieldValid`, and `stepThenValidationMessageShown`.

**2.4 — POM `@fragile` Comments & Testability Score**: Locators with rank >= 5 (text/css/xpath) are annotated with `// @fragile – no data-testid found; replace with a stable testid for reliable automation`. Class JSDoc computes and displays testability score (% of stable locators) and warning on fragile elements.

**2.5 — Review Gate & Scenario Drift Engine**: Default export excludes `draft` scenarios (only approved scenarios in CI/CD). CLI `--include-draft` option allows explicit draft inclusion. Reconciles scenario keys (`state_key:action_slug`) and content hashes (`content_hash`) upon regeneration, automatically reverting `approved` scenarios to `has_changed` when step logic drifts.

**Verification**: `npm run typecheck` ✅ `npm run lint` ✅ (0 errors) `npm test` ✅ **153/153**

---

## Phase 3 — Stability, Replay Checkpoints & Visual Studio UI
### Status: ✅ COMPLETE — All checks green (23 files, 158/158 tests)

**3.1 — Terminology Update (`has_changed`)**:
- Updated review status constraint to include `'has_changed'` (`CHECK (review_status IN ('draft','approved','rejected','has_changed','needs_review'))`).
- Drift detection automatically transitions previously approved scenarios to `has_changed` whenever the scenario content hash changes upon re-crawling.
- BDD generator and Playwright exporter filter out `has_changed` scenarios from production suites unless explicitly enabled with `--include-draft`.

**3.2 — Replay Step Checkpoints**:
- Updated `ReplayStep` in `src/explore/restore.ts` to include optional `expectedUrlPattern` and `expectedStateKey`.
- Step-by-step checkpoint validation in `returnToState()`: validates against expected URL pattern on both initial navigation and after each interaction step.
- Throws `ReplayError` immediately on deviation, preventing blind clicks on invalid pages.
- Caught gracefully by `orchestrator.ts`, marking frontier items as `failed` with diagnostic reason without crashing crawler.
- Unit tests added in `tests/unit/restore.test.ts` (5/5 tests green).

**3.3 — Visual Studio UI Review Gate (Non-Intrusive)**:
- **Gherkin Review Gate (Tab 2)**: Added status filter pill bar (`All`, `Approved`, `Draft`, `Has Changed 🔄`, `Rejected`).
- Status badges with distinct color-coding (`approved` green, `draft` grey, `has_changed` amber, `rejected` red).
- 1-click `Approve` and `Reject` buttons with dual persistence: updates in-memory `statesData`, stores in `localStorage` for offline viewing, and posts to `POST /api/transitions/review` when served via `appmap serve`.
- Warning callout on scenario cards whenever status is `has_changed`.

**3.4 — Stability & Testability Micro-Badges**:
- **Scope Banner**: Shows `Visited: X times` (`obsCount`), amber `⚠️ Weak Identity` badge when `identityWeak === true`, red `⚠️ X Mismatches` badge when `mismatchCount > 0`, and any associated `Aliases: ...`.
- **Tab 1 Header**: Micro-badge displaying `% TestId Coverage` and count of `@fragile` selectors.
- **Canvas Graph**: Non-intrusive amber micro-indicator dot on canvas nodes with `mismatchCount > 0` or `identityWeak === true` (without altering node geometry or canvas layout).

**Verification**: `npm run typecheck` ✅ `npm run lint` ✅ (0 errors) `npm test` ✅ **158/158**

---

## Phase 4 — Crawler Accuracy & Test Architecture (Post-Audit)
### Status: 🔄 IN PROGRESS (Tier 1 Complete, 23 files, 169/169 tests)

### Tier 1 — Critical Bug Fixes (Completed)
- **1.1 Fix Inverted Locator Ranking**: Fixed SQL query in `src/store/repos/index.ts` to `ORDER BY rank DESC, stability_score DESC` and corrected ascending/descending comparator in `src/report/noding.ts`. High-priority strategies (testid: 1.0, role: 0.9) are now always tried before fragile fallbacks (xpath: 0.5).
- **1.2 Fix Network Request Attribution**: In `src/explore/executor.ts`, network requests drained post-navigation are now attributed to the actual destination `targetStateId` instead of the source `item.state_id`.
- **1.3 Fix Scenario Key Collision & Element Tiebreakers**: In `src/report/noding.ts`, duplicate trigger actions/slugs within the same state automatically receive an `_el${id}` tiebreaker to prevent key collisions (e.g. separate header vs sidebar "Products" buttons).
- **1.4 Fix Brand Path Parameter Generalization**: Extended `src/scope/url-normalizer.ts` to support full-path regex patterns containing `/` and updated `appmap.config.yaml` with `^/brand_products/[^/]+$`. Brand paths (`/brand_products/Polo`, `H&M`, `Kookie%20Kids`) now correctly generalize to `/brand_products/{param}`.
- **1.5 Real Duration & Status Codes in Transitions**: Measured interaction duration `duration_ms` and captured actual HTTP response status from document navigation requests in `executor.ts`, removing hardcoded values.
- **1.6 POM Class Name Collision Fix**: Disambiguated POM class names on the same route (e.g. `/signup` S2 vs S18) by appending distinct title-based or state-id suffixes (`SignupPage`, `SignupS18Page`).
- **1.7 Fix Cluster Prefix Assignment**: Assigned actual extracted route prefix `prefix` instead of `nodes[0]?.routeTemplate` in `noding.ts`.

**Verification**: `npm run typecheck` ✅ `npm run lint` ✅ (0 errors) `npm test` ✅ **169/169**

### Tier 2 — Interactive Engine & Realistic Topology (Completed)
- **2.1 Implement `repeated_group_sample` & Layout Nav Deduplication**: Connected config parameter into `discover.ts` and queue filtering. Detected `layout.nav` and `layout.sidebar` in `groups.ts` and suppressed repeated global link exploration from child states (`depth > 0`) to eliminate 144 redundant transitions.
- **2.2 Accordion & Inline Mutation Re-crawl**: When `isNew === false` (such as after `inline_change`), partial re-extraction of newly visible DOM elements is executed in `discover.ts` and enqueued with `note: inline_revealed` (captures sub-categories under Women/Men/Kids accordions).
- **2.3 Form Value Synthesis (Smart Input Filling)**: Implemented `fill` action in `executor.ts` and `planner.ts`. Built `synthesizeInputValue()` generating valid dummy data based on input attributes (`type="email"`, `password`, `tel`, `search`, `name`, `pattern`, `minlength`), eliminating empty form submission self-loops.
- **2.4 Outcome-Aware BDD Generator**: Updated `bdd-generator.ts` and `playwright-exporter.ts` to branch Gherkin steps according to transition outcome (`inline_change` asserts content updates in place without navigating; `overlay_opened` asserts modal visibility; `toast_shown` asserts notification). Generated corresponding step definition handlers (`stepThenPageContentUpdated`, `stepThenOverlayVisible`, `stepThenNotificationAppears`).
- **2.5 Pre-Index Transitions in `noding.ts`**: Replaced nested $O(S \times T)$ transition filtering inside `states.map()` with pre-indexed `Map<number, NodeTransition[]>`, avoiding performance degradation on large crawls.
- **2.6 Silent Truncation Telemetry**: Added clear English warning in `orchestrator.ts` when `max_states` is hit. Injected prominent `TRUNCATED RUN WARNING` callout and summary flag in `exportAiDebug` and displayed `⚠️ Truncated` badge in HTML Studio header stats when crawl is truncated early.

**Verification**: `npm run typecheck` ✅ `npm run lint` ✅ (0 errors) `npm test` ✅ **179/179** passing across 23 test suites.

### Tier 3 — Business Flow Compilation & Test Oracle (Completed)
- **3.1 Clean Page & Locator Registry**:
  - Implemented `sanitizeCatalogCounter()` across `pom-generator.ts`, `noding.ts`, and `elements.ts`, stripping dynamic catalog counters (`(6) POLO`, `6 POLO`, `(5) H&M`, `3 MAST HARBOUR` → `POLO`, `H&M`, `MAST HARBOUR`) to keep POM identifiers, scenario keys, and locators stable across inventory catalog changes.
  - Tagged untestable anonymous elements with `// @untestable` comments, tracked in class headers, and suppressed generating action helper methods for purely anonymous layout containers (`div`, `span`).
- **3.2 API Seed Fixtures for Bounded Sessions**:
  - Built `generateApiSeedFixture()` in `api-generator.ts` emitting `fixtures/api-fixtures.ts` with `ApiHelper` (`createAccount`, `deleteAccount`, `verifyLogin`) and extended Playwright `test` fixture with auto-cleanup.
  - Enabled tests to seed real dynamic user accounts via target APIs instead of fragile UI registration.
- **3.3 Macro DSL Compiler for Official 26 Test Cases**:
  - Built `src/report/macro-compiler.ts` providing declarative step compilation (`compileMacroToPlaywright`) and built-in official test case definitions (TC1 Register User, TC2 Login, TC3 Negative Login, TC6 Contact Us, TC8 All Products, TC9 Search Product, TC18 Category View).
  - Wired into `playwright-exporter.ts` to bundle official executable test specs into `tests/official/*.spec.ts`.

**Verification**: `npm run typecheck` ✅ (0 errors) `npm run lint` ✅ (0 errors) `npm test` ✅ **186/186** passing across 24 test suites.

---

## Phase 5 — Post-Audit Run #2 Hardening (Tier A Remediation)
### Status: ✅ COMPLETE — All checks green (24 files, 186/186 tests)

- [x] **A.1 Locator Dynamic Counter Sanitization**: Integrated `sanitizeCatalogCounter` in `src/extract/locators.ts` so ARIA role locators strip stock quantities (e.g. `role("a[name=\"POLO\"]")` instead of `(6)\nPOLO`).
- [x] **A.2 Endpoint Relative Normalization**: Hardened `upsertEndpoint()` in `src/store/repos/index.ts` to strip origin when saving `path_template`, eliminating duplicate origin prefixes.
- [x] **A.3 Ghost Transition Cleanup**: Handled `element_id = null` in `src/report/noding.ts` and `src/report/exporters.ts` to produce clean descriptive navigation steps rather than `clicks ""`.
- [x] **A.4 Outcome-Aware BDD in Exporters**: Refactored `exportAiDebug()` in `src/report/exporters.ts` to reflect `inline_change`, `overlay_opened`, and `toast_shown` outcomes.
- [x] **A.5 Catalog Product Card Group Detection**: Extended `src/extract/groups.ts` to classify product catalog cards (`card.product_details` and `card.add_to_cart`), allowing `repeated_group_sample: 1` to prevent 68+ redundant product link clicks.
- [x] **A.6 Config Optimization**: Raised `max_states: 50` in `appmap.config.yaml` and set `admin` `login_url` to `https://automationexercise.com/login`.

**Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ **186/186** passing.

---

## Phase 6 — Resolve Audit 1.2 (Post-Run #3 Remediation)
### Priority 1: Tier 1 — Critical Bug Fixes & Engine Unblockers
### Status: ✅ COMPLETE — All checks green (24 files, 188/188 tests)

- [x] **1.1 Patch DB Check Constraint for `fill` Action**:
  - Updated `src/store/migrations/001_init.sql` to include `'fill'` in `transitions.action` CHECK constraint.
  - Implemented automatic SQLite table migration in `src/store/db.ts` to seamlessly upgrade existing `.appmap/appmap.db` files without constraint violation crashes.
- [x] **1.2 Fix `url_raw` Parameter Poisoning**:
  - Isolated path templating in `src/scope/url-normalizer.ts` so `raw_redacted` retains the original, valid decoded path (e.g. `/product_details/1`, `/brand_products/Polo`) instead of being overwritten with literal `{param}`.
  - Added unit test in `tests/unit/url-normalizer.test.ts`. Eliminates HTTP 404 dead islands on product details & brand restoration.
- [x] **1.3 Fix File Input Handling (`input[type="file"]`)**:
  - Classified `input[type="file"]` distinctly in `src/explore/planner.ts`.
  - In `src/explore/executor.ts`, replaced `.fill()` with Playwright's `setInputFiles()` with an in-memory sample buffer fixture (`sample.txt`), preventing runtime Playwright exceptions.
  - Added unit test in `tests/unit/planner.test.ts`.
- [x] **1.4 Persist `scenario_key` to Transitions Table**:
  - In `src/explore/executor.ts`, computed and persisted `scenario_key` via `updateTransition()` directly after `discoverState()` resolves `targetStateId`.
  - In `src/report/noding.ts`, added fallback persistence so any legacy or untagged transition in DB is immediately updated with its stable scenario key.

**Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ **188/188** passing across 24 test suites.

### Priority 2: Tier 2 — Topology Harmonization & Robust Restoration
### Status: ✅ COMPLETE — All checks green (24 files, 189/189 tests)

- [x] **2.1 Brand Grid Normalization in DOM Fingerprinting**:
  - In `src/state/fingerprint.ts`, replaced repetitive product card elements (`.col-sm-4`, `.product-image-wrapper`, `.single-products`) inside product container parents (`.features_items`) with a single canonical tag representation (`canonical-product-card-list`).
  - Successfully collapses 9 fragmented `/brand_products/{param}` states into 1 representative catalog state.
- [x] **2.2 Pre-Interaction Hook for Accordion Elements (`inline_revealed`)**:
  - In `src/explore/executor.ts`, added pre-interaction check: if an element is in DOM but collapsed (`.collapse:not(.in)`, `details:not([open])`), triggers click on the parent accordion toggle before attempting interaction.
  - Resolves 75 "Element could not be located" failures when page reload resets accordion visibility to collapsed.
- [x] **2.3 Documentation Accordion Throttling**:
  - In `src/extract/groups.ts`, classified `/test_cases` and `/api_list` accordion panels as `doc.accordion`.
  - Together with `repeated_group_sample: 1`, suppresses 35+ redundant accordion toggle clicks on static documentation.
- [x] **2.4 Session-Aware State Restoration for `/signup` (Resolve P4)**:
  - In `src/explore/restore.ts`, added detection for stateless POST redirects (e.g. GET `/signup` redirected to `/login`).
  - Automatically replays step-1 signup submission (Name + unique Email) to land back on the full registration form.
  - Added unit test in `tests/unit/restore.test.ts`.

**Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ **189/189** passing across 24 test suites.

---

## Phase 7 — Post-Run #4 Hardening & BDD Optimization (Quick Patch)
### Status: ✅ COMPLETE — All checks green (24 files, 191/191 tests)

- [x] **7.1 Modal Interception Auto-Dismiss (`#cartModal` Pointer Events Fix)**:
  - In `src/explore/executor.ts`, added double-guard: proactively removes lingering `.modal-backdrop` before action dispatch, and clicks modal dismiss buttons (`[data-dismiss="modal"]`, `.close-modal`, `button:has-text("Continue Shopping")`) whenever transition outcome is `'overlay_opened'` (e.g. after "Add to cart").
  - Eliminates Playwright `intercepts pointer events` timeout failures when subsequent frontier actions click background elements.
- [x] **7.2 Fix Regex Collision for Number Inputs (`input#quantity`)**:
  - In `src/explore/planner.ts` (`synthesizeInputValue`), prioritized `el.inputType === 'number'` and `/quantity|qty/i` to return numeric string `"2"`.
  - Replaced overly broad regex `/q/i` with word-boundary `/\b(search|query|q)\b/i`, preventing `"quantity"` inputs from being filled with `"shirt"`.
- [x] **7.3 Fix Stateless `/signup` Replay Race Condition**:
  - In `src/explore/restore.ts` (`handleStatelessSignupReplay`), added `await page.waitForURL('**/signup', { timeout: 10000 })` immediately after submitting the initial signup credentials.
  - Guarantees the browser completely finishes navigating to the full registration form before frontier interaction begins.
- [x] **7.4 Parameterized BDD Data Table (`Scenario Outline` + `Examples:` Table)**:
  - In `src/report/bdd-generator.ts`, grouped repeated transitions sharing the same source state, destination route template, and action type (e.g. brand links from Home to Brand Products).
  - Emits clean Gherkin `Scenario Outline` with an `Examples:` table, reducing repetitive scenario boilerplate while preserving test coverage.

**Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ **191/191** passing across 24 test suites.

---

## Phase 8 — File-Based AI Prompt Synthesizer & Hybrid AI Engine (Option C — Zero API Loop)
### Status: 🔄 IN PROGRESS — Priority 1, 2 & UX Complete (26 files, 206/206 tests)

- [x] **Priority 1: Token-Budget Prompt Exporter & Strict JSON Contract (Core Foundation)**:
  - `src/report/aiPromptSchema.ts`: Zod schema defining `SyntheticScenarioSchema`, `SyntheticStepSchema` (`click|fill|navigate|hover|wait|assert`), `AiPromptManifestSchema`, and error-formatted `validateSyntheticScenarios()`.
  - `src/util/token.ts`: Lightweight BPE-style token estimator (`tokenCount()`) with default `MAX_TOKENS_PER_CHUNK = 3500`.
  - `src/report/exporters.ts` & `src/cli/commands/export.ts`: Implemented `exportAiPrompt()`, exporting chunked markdown files (`.appmap/ai-prompt/ai-prompt-part-*.md`) with anti-hallucination rules, discovered state catalogs, and `manifest.json`.
  - `tests/unit/ai-prompt.test.ts`: 9 unit tests verifying schema validation, token estimation, and chunked export.
- [x] **Priority 2: Offline Scenario Importer CLI & Review Gate Ingestion**:
  - `src/report/scenario-importer.ts`: Resolves starting states, matching elements, primary actions, and stores synthetic multi-step journeys in SQLite `transitions` as `draft` with `@synthetic(llm)` and `synthetic:<slug>` keys.
  - `src/cli/commands/import-scenarios.ts`: Added `appmap import-scenarios <file.json>` CLI command validating JSON schemas and ingesting scenarios directly into SQLite.
  - `src/report/bdd-generator.ts` & `src/report/playwright-exporter.ts`: Generates step definitions and feature files for `@synthetic(llm)` scenarios; integrates seamlessly with HTML Studio Review Gate and CI/CD Playwright test exports.
  - `tests/unit/import-scenarios.test.ts`: 4 unit tests covering import, updates, BDD feature generation, and Playwright suite generation.
- [x] **Priority 2.5: UX Improvement — Visual Studio Web UI & Documentation**:
  - **1-Click AI Prompt ZIP Export**: Added `📥 AI Prompt ZIP` in navbar (`/api/export/ai-prompt-zip?run=${runId}`), enabling zero-CLI prompt package extraction.
  - **Interactive Import Modal**: Added `📤 Import Scenarios` in navbar opening full modal with drag-and-drop file upload, live JSON syntax parsing, textarea paste toggle, and feedback dialog.
  - **Server Endpoints**: Wired `GET /api/export/ai-prompt-zip` and `POST /api/scenarios/upload` in `src/cli/commands/serve.ts` for automated import and on-the-fly report reload.
  - **Comprehensive Documentation**: Updated `README.md` with complete 5-step AI synthesis workflow, CLI commands, and test overview.
- [x] **Priority 2.6: Centralized BDD Scenario Matrix Table & High-Performance JIT Architecture**:
  - **Eliminated Eager Gherkin String Bloat & JIT Client Synthesis**: Removed repetitive 5-line string pre-rendering in `exportHtml()` backend, replacing it with structured metadata and client-side on-demand synthesis (`generateGherkinSnippet()`), eliminating storage/memory overhead.
  - **Interactive BDD Scenario Matrix Table**: Replaced `.sc-card` blocks with a responsive `#bdd-matrix-table` featuring columns: ID/Key, Review Gate Status badge (`Approved`, `Draft`, `Changed`, `Rejected`), From State clickable chip, Action & Trigger, Target Page clickable chip, Type (`AI` vs `Crawled`), and Actions (`View`, `Copy`, `Approve`, `Reject`).
  - **Dual Run Scope (`🌐 All Run Scenarios` vs `🎯 Current State Only`)**: Enabled full graph visibility by default showing all deduplicated user journey edges across the run, with toggle to node-level isolation.
  - **JIT Gherkin View Modal (`#gherkin-view-modal`)**: Added modal dialog displaying clean formatted Gherkin scenario text with one-click clipboard copying.
  - **Real-Time BDD Search & Filtering**: Real-time search box filtering by target page, source page, trigger element label, action, and scenario key, plus Review Gate status pills.
  - **Semantic Element Label Resolution (`resolveElementLabel`)**: Sourced from `e.logical_name`, `e.accessible_name`, `e.text`, `e.href_raw`, completely eliminating `"Interactive ELEMENT element"`.
  - **Seed Transition Auto-Backfill**: Automatically backfills transitions with null `scenario_key` (`entry:root:navigate`) during export.

**Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ **206/206** passing across 26 test suites.

---

## Phase 9 — Universal SPA, Dynamic Web & State-Machine Semantics Engine
### Status: 🔄 IN PROGRESS — Priority 1, 2, 3 & 4 Complete (28 files, 217/217 tests)

- [x] **Priority 1: Strict Modal Visibility & Loop Murder Elimination (Hotfix Cacat Demoblaze)**:
  - **9.1.1 Strict Overlay Visibility Check (`src/observe/overlays.ts`)**:
    - Gated `detectOverlay()` behind strict computed visibility checks (`display !== 'none'`, `visibility !== 'hidden'`, `parseFloat(opacity) > 0`, `offsetWidth > 0`, `offsetHeight > 0`, `getBoundingClientRect().width > 0`).
    - Eliminates false-positive overlay detections caused by hidden Bootstrap dialogs (`style="display: none"`).
  - **9.1.2 State Identity Protection & Modal Murder Elimination (`src/explore/discover.ts` & `src/explore/executor.ts`)**:
    - In `resolveStateIdentity()` (`discover.ts`), filtered dialogs using `isVisible()` so hidden modals cannot hijack the base page state identity or rename it to hidden modal titles (e.g. `"New message"`).
    - In `executor.ts`, removed instant auto-dismiss (`m.style.display = 'none'`) upon opening an overlay (`outcome === 'overlay_opened'`), allowing newly opened modals to be preserved as legitimate `kind: 'modal'` states and explored by BFS.
    - Restricted backdrop dismissal in step 1b to only trigger when returning to a base page (`state.kind === 'page'`).
    - In `discoverState()` and `returnToState()`, configured modal states with `url_restorable: 0` and auto-generated `restore_json` replay steps (`goto parentUrl` -> `click modalTrigger`). Added smart preservation in `returnToState()` to skip reloads if the modal is already open.
  - **9.1.3 Element Ghosting Mitigation (`src/extract/elements.ts`)**:
    - Added container-level visibility filter in `extractElements()`: immediately skips any element located inside a closed/hidden modal (`.modal:not(.show):not(.in)`, `[role="dialog"][style*="display: none"]`, `aria-hidden="true"`).
    - Eliminates failed frontier items where closed modal inputs (`#loginusername`, `#loginpassword`) were previously queued to base page states.
  - **Unit Testing**:
    - Added `tests/unit/overlays.test.ts` with 7 tests verifying overlay visibility gating, state identity protection, element ghosting mitigation, and modal exploration.

- [x] **Priority 2: Smart Hydration & Mutation-Aware Observer (AJAX Stability)**:
  - **9.2.1 Dual-Barrier Stabilization (`src/browser/stability.ts`)**:
    - Reversed and coupled stabilization: Barrier 1 waits for in-flight network activity (`networkidle`) within budget; Barrier 2 immediately monitors DOM mutations for 400ms of quiet, guaranteeing dynamically injected containers (`#tbodyid`) are fully hydrated before locator extraction.
  - **9.2.2 Query-Param Semantic Route Templating (`src/scope/url-normalizer.ts`)**:
    - Sourced functional query parameters (`?idp_=\\d+`, `?id=\\d+`, `?product_id=\\d+`) into route templates (e.g. `/prod.html?idp_={id}`), allowing product detail views to collapse into single semantic Page nodes without losing parameter distinction.
    - Added unit test in `tests/unit/url-normalizer.test.ts`.

- [x] **Priority 3: Semantic Sub-View & AJAX Categories State**:
  - **9.3.1 Client-Side Sub-View State Fingerprinting (`src/state/fingerprint.ts`)**:
    - Extracted active filter tokens (`.list-group-item.active, [aria-selected="true"]`) and primary content card landmarks (`#tbodyid .card-title, h4`).
    - Differentiates state fingerprints when client-side AJAX mutates catalog cards on the same URL (e.g. `Phones` vs `Laptops` vs `Monitors`), preventing false self-loop discards.
    - Added unit test in `tests/unit/fingerprint.test.ts`.
  - **9.3.2 BDD Generator Support for Sub-Views (`src/report/bdd-generator.ts`)**:
    - Formats category filter transitions into clean Gherkin steps:
      - `When the user clicks "Laptops"`
      - `Then the product catalog should display "Laptops" items`
      - `And the page content should update without navigating away`
    - Added step definition `stepThenProductCatalogDisplays`.

- [x] **Priority 4: SPA Modal Auth & Global Native Dialog Handler**:
  - **9.4.1 Modal Auth Adapter (`src/auth/form-login.ts` & `src/config/schema.ts`)**:
    - Added optional `login_selectors.trigger` in config schema for modern SPA modal authentication flows.
    - Added automated trigger auto-detection (`#login2, #login, [data-target*="login"]`) and expanded username/password selectors for modal dialog inputs.
    - Added unit test in `tests/unit/modal-auth.test.ts`.
  - **9.4.2 Global Browser Native Dialog Handler (`src/browser/launcher.ts` & `src/explore/executor.ts`)**:
    - Registered automatic dialog dismiss/accept listeners on `page.on('dialog')` and `context.on('page')` to prevent `alert()`, `confirm()`, and `prompt()` popups from hanging automation.
    - Intercepted dialog text in `executor.ts` and logged into `ui_observations` under `kind: 'native_dialog'`.
    - Added unit test in `tests/unit/browser.test.ts`.

**Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ **217/217** passing across 28 test suites.





- [x] **Priority 5: Empirical Crawl Hardening (5 Residual Bug Fixes)**:
  - **9.5.A Bootstrap Modal CSS Toggle Await & Overlay Fingerprinting (`executor.ts` & `fingerprint.ts`)**:
    - Added non-blocking `waitForSelector('.modal.show, .modal.in, [role="dialog"]:not([aria-hidden="true"]), dialog[open]', { state: 'visible', timeout: 600 })` in `executor.ts` before calling `detectOverlay()`, ensuring client-side async CSS class updates complete before overlay checks.
    - Added `overlayToken` (`modal:${title}`) extraction in `fingerprint.ts`, appending `#modal:...` to `route_template` and embedding the open dialog title in `structureHash`. This guarantees opened modals yield unique fingerprints, allowing `upsertState()` to create new `kind: 'modal'` states with full replay paths instead of falsely treating them as base page inline changes.
    - Added unit test in `tests/unit/fingerprint.test.ts`.
  - **9.5.B Semantic Navigation Group Exemption (`groups.ts`)**:
    - Added Semantic Nav Guard in `detectGroup()` for `.list-group`, `[role="tablist"]`, `.nav-pills`, `.nav-tabs`, etc. Containers with ≤ 10 items having unique labels return `null` (not a repeated group), preventing category links (`Phones`, `Laptops`, `Monitors`) from being collapsed by `repeated_group_sample: 1`.
    - Added unit test in `tests/unit/groups.test.ts`.
  - **9.5.C Shared Native Dialog Queue & URL Comparison Normalization (`launcher.ts` & `executor.ts`)**:
    - Replaced competing dialog listeners with a unified queue `(page).__dialogQueue` in `launcher.ts`, drained post-action in `executor.ts` to record to `ui_observations` under `kind: 'native_dialog'` without race conditions.
    - Normalized URLs in `executor.ts` by stripping trailing `#` and `/` before checking for navigation, preventing link clicks with `href="#"` (e.g. "Add to cart") from triggering false `navigated` outcomes.
    - Added unit test in `tests/unit/browser.test.ts`.
  - **9.5.D Default Document Canonicalization (`url-normalizer.ts`)**:
    - Added canonicalization rule in `normalizeUrl()` stripping `/index.html` and `/index.htm` to root `/`, eliminating duplicate states on default documents.
    - Added unit test in `tests/unit/url-normalizer.test.ts`.
  - **9.5.E Modal Ghost Element Failure Guard (`orchestrator.ts`)**:
    - In `orchestrator.ts`, if an element cannot be located and has modal context, it is marked as `skipped` with note `requires_modal_context` instead of `failed`.

**Final Phase 9.5 Verification Gate**: `npm run typecheck` ✅ (0 errors), `npm run lint` ✅ (0 errors), `npm test` ✅ **222/222 passing across 29 test suites**.

- [x] **Priority 6: Advanced Web Edge-Cases (Graph Trail Replay, Comboboxes, Multi-Tab & Downloads)**:
  - **9.6.1 Multi-Step Trail Replay Engine (`src/explore/discover.ts` & `src/explore/restore.ts`)**:
    - Chained `restore_json` inheritance: when child non-restorable states are discovered from a non-restorable parent state, child inherits the parent's replay steps: `[...parentSteps, nextStep]`.
    - Backwards BFS graph traversal in `findReplayTrail(db, targetStateId)`: explores incoming transitions in SQLite to trace the shortest path back to an anchor restorable page (`url_restorable === 1`).
    - Integrated fallback in `returnToState()` to use `findReplayTrail()` if a state's `restore_json` is missing or empty.
    - Added unit tests in `tests/unit/restore.test.ts` (multi-step replay & backwards BFS traversal).
  - **9.6.2 Composite Action Handler for Custom Dropdowns & Comboboxes (`src/explore/planner.ts` & `src/explore/executor.ts`)**:
    - Added explicit plan action for `<select>` tags in `planner.ts`.
    - Native `<select>` handling in `executor.ts`: `targetLocator.selectOption({ index: 1 })`.
    - Headless UI combobox handling (`[role="combobox"]`, `[aria-haspopup="listbox"]`, `.dropdown-toggle`, `.select2-selection`): clicks the dropdown trigger, waits for popup list options (`[role="option"]`, `.dropdown-item`, `li`), and selects the first option.
  - **9.6.3 Multi-Tab & Download Event Interceptors (`src/browser/launcher.ts` & `src/explore/executor.ts`)**:
    - Auto-cancel downloads in `launcher.ts`: configured `acceptDownloads: true` and attached global `download` event listeners on pages and context popups that immediately invoke `dl.cancel()` to prevent browser worker hanging.
    - Multi-tab lifecycle interceptor in `executor.ts`: listens on `context.on('page')` during action execution. If a child tab opens (via `target="_blank"` or `window.open`), captures the URL, classifies via `ScopeGuard`, records external URLs into SQLite `external_refs`, closes the tab, and sets `opened_new_tab: 1` in `transitions`.

**Final Phase 9.6 Verification Gate**: `npm run typecheck` ✅ (0 errors), `npm run lint` ✅ (0 errors), `npm test` ✅ **224/224 passing across 29 test suites**.
