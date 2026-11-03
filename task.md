# AppMap — Optimization & UX Enhancement Tasks

## Completed Milestones
- [x] **P1: Crawler Engine Baseline** (Ad interception, initial timeout guards, smart navigation)
- [x] **P2: Network & Security Scopes** (API-relevant scoping, request cap 1,000 for HTML)
- [x] **P3: UX Baseline** (Human-first element layout, Scope Connections overflow fix)
- [x] **Precision Crawler Controls & Telemetry**
  - [x] Strict hard stop on `max_states` (immediate BFS break + registry guard)
  - [x] Force stop button & backend process killer (`POST /api/stop` + instant report export)
  - [x] Batch interval duration & action speed telemetry in live logs
  - [x] Static asset exclusion from `endpoints` + API filter toggle pills
  - [x] Form input validation metadata enrichment (`required`, `pattern`, `minlength`, etc.)
- [x] **Phase 1 — Deterministic Foundation, Safety Guards & Telemetry Purge**
  - [x] **1. CDN & Infrastructure Telemetry Purge** — `INFRA_PATH_PATTERN` in `network-recorder.ts`; SQL exclusion + client filter in `exporters.ts`
  - [x] **2. Configurable `testIdAttribute`** — `target.test_id_attribute` schema default `'data-testid'`; passed to locator rank 1; injected into generated `playwright.config.ts`
  - [x] **3. Destructive Boundary Patch** — Payment patterns + Indonesian localization; dialog dismiss exemption for cancel/batal/close inside `[role="dialog"]`
  - [x] **4. Lock Non-Determinism Sources** — Chromium args: `--disable-animations`; `timezoneId: 'UTC'`; CSS animation suppression via `addInitScript`
  - [x] **5. DB Schema Migration** — `state_key`, `display_title`, `identity_weak`, `obs_count`, `mismatch_count` on `states`; `logical_name` on `elements`; `scenario_key`, `review_status`, `content_hash` on `transitions`; `state_aliases` table; repos updated
  - [x] **6. Hierarchical State Title & Identity Resolver** — `resolveStateIdentity()` in `discover.ts` with landmark priority chain; `display_title` preferred in `exporters.ts` and `noding.ts`
  - [x] **Verification**: `typecheck` ✅ `lint` ✅ (0 errors) `test` ✅ 148/148
- [x] **Phase 2 — BDD & POM Engine Upgrade**
  - [x] **2.1 — Element Logical Name Decoupling**: Sourced from DB `logical_name`, isolated from physical CSS/XPath locators. POM property names and methods use logical names.
  - [x] **2.2 — Selector-Free Gherkin Generator**: 100% selector-free steps in `bdd-generator.ts`. Generated steps use accessible roles and title landmarks. Added lifecycle tags `@observed(trans_id=X)` vs `@inferred` and `@scenario_key(...)`.
  - [x] **2.3 — Safe Form Validity Assertions**: Sourced via `.evaluate((el) => el.checkValidity())` avoiding Playwright version nesting issues. Added `assertValid<Name>()` in POM and `stepThenFieldRequired`, `stepThenFieldValid`, `stepThenValidationMessageShown` in step definitions.
  - [x] **2.4 — POM `@fragile` Comments & Testability Score**: Locators with rank >= 5 (text/css/xpath) annotated with `// @fragile – no data-testid found`. Class header displays testability score (% of stable locators) and stability warning.
  - [x] **2.5 — Review Gate & Scenario Drift Engine**: Default export excludes `draft` scenarios (only approved scenarios in CI/CD). CLI `--include-draft` flag allows draft export. Auto-reversion from `approved` to `has_changed` when scenario `content_hash` drifts upon regeneration.
  - [x] **Verification**: `typecheck` ✅ `lint` ✅ (0 errors) `test` ✅ 153/153
- [x] **Phase 3 — Stability, Replay Checkpoints & Visual Studio UI**
  - [x] **Pre-Flight: Database & Pipeline Alignment**:
    - [x] `review_status` CHECK constraint & TypeScript types aligned to support `'has_changed'`.
    - [x] Export `review_status`, `scenario_key`, `obs_count`, `mismatch_count`, and `allAliases` in HTML report payload.
  - [x] **3.1 — Interactive Review Gate UI in Visual Studio (Non-Intrusive)**:
    - [x] Status Pill Badges (`Draft`, `Approved`, `Has Changed` 🔄, `Rejected`) on BDD Scenario Cards.
    - [x] 1-click status actions on Scenario Cards (`Approve`, `Reject`).
    - [x] Status filter pill bar: `All`, `Approved`, `Draft`, `Has Changed 🔄`, `Rejected`.
    - [x] Dual persistence: live backend API (`POST /api/transitions/review`) + `localStorage` fallback for standalone offline `file:///report.html`.
  - [x] **3.2 — Replay Checkpoints (Verified Navigation Path)**:
    - [x] `expectedUrlPattern` validation in `restore.ts` after navigation and after each interaction step.
    - [x] Immediate `ReplayError` thrown on deviation to prevent blind clicks; caught by orchestrator to skip gracefully.
    - [x] Unit tests in `tests/unit/restore.test.ts` (5/5 tests passing).
  - [x] **3.3 — Stability & Testability Metrics Display**:
    - [x] Micro-badge on Scope Banner displaying `Visited: X times`, `⚠️ Weak Identity`, and `⚠️ Mismatches`.
    - [x] Amber micro-indicator dot on canvas nodes with `mismatchCount > 0` or `identityWeak === true` (zero disruption to node geometry or canvas layout).
    - [x] Tab 1 Testability Score micro-badge: `% TestId Coverage` and count of `@fragile` selectors.
  - [x] **3.4 — Alias & Identity Resolution History**:
    - [x] Surfaced `state_aliases` in State Scope Banner when landmarks are renamed to preserve historical continuity.
  - [x] **Verification**: `typecheck` ✅ `lint` ✅ (0 errors) `test` ✅ 158/158

- [x] **AI Debug Export (`--format ai-debug`)**
  - [x] `exportAiDebug()` in `src/report/exporters.ts` — single Markdown output with 6 sections: Run Summary, Graph Nodes, Transitions Edge List, BDD Scenarios, Identity Issues, API Endpoints.
  - [x] Wired into `src/cli/commands/export.ts` as `--format ai-debug`.
  - [x] 7 unit tests added to `tests/unit/exporters.test.ts`.
  - [x] README documented with usage examples and section breakdown.
  - [x] **Verification**: `typecheck` ✅ `lint` ✅ (0 errors) `test` ✅ 165/165

---

## Active Milestone: Phase 4 — Crawler Accuracy & Test Architecture (Post-Audit)

### 🎯 Priority 1: Tier 1 — Critical Bug Fixes (Zero Risk & Engine Correctness)
- [x] **1.1 Fix Inverted Locator Ranking**:
  - [x] Fix `src/store/repos/index.ts`: updated query to `ORDER BY rank DESC, stability_score DESC` so testid/role are tried before XPath.
  - [x] Fix `src/report/noding.ts`: fixed ascending/descending comparator so best locator is correctly identified as rank 1.0 (testid).
- [x] **1.2 Fix Network Request Attribution**:
  - [x] In `src/explore/executor.ts`, record network requests with the actual destination `targetStateId` after navigation rather than the source `item.state_id`.
- [x] **1.3 Fix Scenario Key Collision & Element Tiebreakers**:
  - [x] Included `element_id` tiebreaker in `buildScenarioKey()` in `noding.ts` when duplicate actions/slugs occur in the same state.
  - [x] Ensured key uniqueness across elements in the same state without breaking existing single-action keys.
- [x] **1.4 Fix Brand Path Parameter Generalization**:
  - [x] Enhanced `src/scope/url-normalizer.ts` to support full-path regex patterns containing `/`.
  - [x] Updated `appmap.config.yaml` to include prefix-bound regex: `^/brand_products/[^/]+$` and `^/product_details/\\d+$`.
  - [x] Verified brand paths collapse into parameterized `{param}` route templates.
- [x] **1.5 Real Duration & Status Codes in Transitions**:
  - [x] Measured actual interaction duration (`duration_ms`) in `executor.ts`.
  - [x] Captured real HTTP response status from document navigation requests instead of hardcoding `200`.
- [x] **1.6 POM Class Name Collision Fix**:
  - [x] Differentiated classes on same route (e.g. `/signup` S2 vs S18) by appending disambiguator suffix (`SignupS18Page` or title-based slug).
- [x] **1.7 Fix Cluster Prefix Assignment**:
  - [x] Assigned actual extracted route prefix `prefix` instead of `nodes[0]?.routeTemplate` in `noding.ts`.
- [x] **Tier 1 Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ (169/169 passing).

### 🎯 Priority 2: Tier 2 — Interactive Engine & Topologi Realistis
- [x] **2.1 Implement `repeated_group_sample`**:
  - [x] Connected config parameter into `discover.ts` and queue filtering.
  - [x] Detected `layout.nav` and `layout.sidebar` in `groups.ts` and suppressed repeated global link exploration from child states (`depth > 0`) to eliminate 144 redundant transitions.
- [x] **2.2 Accordion & Inline Mutation Re-crawl**:
  - [x] When `isNew === false` (such as after `inline_change`), partial re-extraction of newly visible DOM elements is executed in `discover.ts`.
  - [x] Enqueued newly revealed elements (e.g. sub-categories under Women/Men/Kids accordion) tagged with `inline_revealed`.
- [x] **2.3 Form Value Synthesis (Smart Input Filling)**:
  - [x] Implemented `fill` action in `executor.ts` and `planner.ts`.
  - [x] Implemented `synthesizeInputValue` generating valid dummy data based on input attributes (`type="email"`, `password`, `tel`, `search`, `name`, `pattern`, `minlength`).
  - [x] Eliminated empty form submission self-loops.
- [x] **2.4 Outcome-Aware BDD Generator**:
  - [x] Updated `bdd-generator.ts` and `playwright-exporter.ts` to branch Gherkin steps according to transition outcome (`inline_change` asserts content updates in place; `overlay_opened` asserts modal visibility; `toast_shown` asserts notification).
  - [x] Generated corresponding step definition handlers (`stepThenPageContentUpdated`, `stepThenOverlayVisible`, `stepThenNotificationAppears`).
- [x] **2.5 Pre-Index Transitions in `noding.ts`**:
  - [x] Replaced `transitions.filter()` inside `states.map()` with pre-indexed `Map<number, NodeTransition[]>`, optimizing complexity from $O(S \times T)$ to $O(S + T)$.
- [x] **2.6 Silent Truncation Telemetry**:
  - [x] Emitted clear English warning in `orchestrator.ts` when `max_states` is hit.
  - [x] Added prominent `TRUNCATED RUN WARNING` callout and summary flag in `exportAiDebug`.
  - [x] Displayed `⚠️ Truncated` badge in HTML Studio header stats when crawl is truncated early.
- [x] **Tier 2 Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ (179/179 passing).

### 🎯 Priority 3: Tier 3 — Business Flow Compilation & Test Oracle
- [x] **3.1 Clean Page & Locator Registry**:
  - [x] Sanitized catalog counters across element names, locators, and scenario keys (`(6) POLO` / `6 POLO` → `Polo`).
  - [x] Disqualified untestable anonymous elements (`click_el`, nameless `<div>`s) with `@untestable` comments and suppressed action methods for structural containers.
  - [x] Generated clean, descriptive POM methods and testability score annotations.
- [x] **3.2 API Seed Fixtures for Bounded Sessions**:
  - [x] Built reusable Playwright test fixtures calling target application APIs (`POST /api/createAccount`, `DELETE /api/deleteAccount`, `POST /api/verifyLogin`).
  - [x] Implemented deterministic user setup and teardown for isolated, repeat-safe test execution without manual UI registration.
- [x] **3.3 Macro DSL Compiler for Official 26 Test Cases**:
  - [x] Implemented declarative compiler mapping business flows into executable Playwright BDD specs.
  - [x] Provided official business scenarios (e.g. TC1 Register User, TC2 Login, TC3 Negative Login, TC6 Contact Us, TC8 All Products, TC9 Search Product, TC18 View Category Products) using POM and API fixtures.
- [x] **Tier 3 Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ (186/186 passing).

### 🎯 Priority 3.5: Post-Audit Run #2 Hardening (Tier A Fixes)
- [x] **A.1 Sanitize Dynamic Counter in Role Locators**: Integrated `sanitizeCatalogCounter()` into `src/extract/locators.ts` so `role("a[name=\"POLO\"]")` is produced instead of raw `(6)\nPOLO`.
- [x] **A.2 Endpoint Relative Normalization**: Hardened `upsertEndpoint()` in `src/store/repos/index.ts` to strip origin when saving `path_template`, eliminating duplicate origin prefixes.
- [x] **A.3 Ghost Transition Cleanup**: Handled `element_id = null` in `src/report/noding.ts` and `src/report/exporters.ts` to produce clean descriptive navigation steps rather than `clicks ""`.
- [x] **A.4 Outcome-Aware BDD in Exporters**: Refactored `exportAiDebug()` in `src/report/exporters.ts` to reflect `inline_change`, `overlay_opened`, and `toast_shown` outcomes.
- [x] **A.5 Catalog Product Card Group Detection**: Extended `src/extract/groups.ts` to classify product catalog cards (`card.product_details` and `card.add_to_cart`), allowing `repeated_group_sample: 1` to prevent 68+ redundant product link clicks.
- [x] **A.6 Config Optimization**: Raised `max_states: 50` in `appmap.config.yaml` and set `admin` `login_url` to `https://automationexercise.com/login`.
- [x] **Verification**: `npm run typecheck` ✅ (0 errors), `npm run lint` ✅ (0 errors), `npm test` ✅ (186/186 passing).

---

## 🚀 Active Milestone: Phase 6 — Resolve Audit 1.2 (Post-Run #3 Remediation)

### 🔴 Priority 1: Tier 1 — Critical Bug Fixes & Engine Unblockers (Must Fix First)
- [x] **1.1 Patch DB Check Constraint for `fill` Action**:
  - [x] Update `src/store/migrations/001_init.sql`: update `transitions.action` CHECK constraint to include `'fill'` (`CHECK (action IN ('click','goto','hover','none','fill'))`).
  - [x] Add graceful SQLite table recreation / schema migration in `src/store/db.ts` to support existing `.appmap/appmap.db` without crashing on `'fill'`.
  - [x] Verify form transitions can be persisted without SQLite constraint violations.
- [x] **1.2 Fix `url_raw` Parameter Poisoning**:
  - [x] In `src/scope/url-normalizer.ts`, isolate path template replacement from actual `pathname`.
  - [x] Ensure `raw_redacted` retains actual valid path (e.g. `/product_details/1`, `/brand_products/Polo`) while `route_template` receives parameterized `{param}`.
  - [x] Eliminate HTTP 404 loops when restoring `/product_details/{param}` and brand pages in `restore.ts`.
- [x] **1.3 Fix File Input Handling (`input[type="file"]`)**:
  - [x] In `src/explore/planner.ts`, classify `input[type="file"]` distinctly from text fields.
  - [x] In `src/explore/executor.ts`, skip calling `.fill()` on file inputs (or attach a dummy fixture via `setInputFiles()`), preventing Playwright exceptions.
- [x] **1.4 Persist `scenario_key` to Transitions Table**:
  - [x] In `src/explore/executor.ts` (post-`discoverState`), calculate and update `transitions.scenario_key` once `targetStateId` is defined.
  - [x] Ensure Review Gate status and scenario identity remain durable across crawls.
- [x] **Tier 1 Verification**: `npm run typecheck` ✅, `npm run lint` ✅, `npm test` ✅ (188/188 passing).

### 🟡 Priority 2: Tier 2 — Topology Harmonization & Robust Restoration
- [x] **2.1 Brand Grid Normalization in DOM Fingerprinting**:
  - [x] In `src/state/fingerprint.ts`, normalize repetitive product cards (`.features_items .col-sm-4`, `.product-image-wrapper`, `.single-products`) into a single canonical tag representation (`product_card_list`).
  - [x] Collapse 9 identical `/brand_products/{param}` states into 1 representative state in the graph.
- [x] **2.2 Pre-Interaction Hook for Accordion Elements (`inline_revealed`)**:
  - [x] In `src/explore/executor.ts`, detect if a target element is inside a collapsed container (`.collapse:not(.in)` or Bootstrap accordion).
  - [x] Auto-expand parent accordion before attempting click, resolving 75 "Element could not be located" failures.
- [x] **2.3 Documentation Accordion Throttling**:
  - [x] In `src/extract/groups.ts`, classify `/test_cases` and `/api_list` accordion links as `doc.accordion`.
  - [x] Enforce `repeated_group_sample: 1` on static documentation to save 35+ redundant actions.
- [x] **2.4 Session-Aware State Restoration for `/signup` (Resolve P4)**:
  - [x] In `src/explore/restore.ts`, handle stateless POST traps like `/signup` which redirect to `/login` on direct GET.
  - [x] Auto-replay initial signup step-1 form (`name` + `email` fill -> click Signup) when directed back to `/login`, resolving 15 registration form failures.
- [x] **Tier 2 Verification**: `npm run typecheck` ✅, `npm run lint` ✅, `npm test` ✅ (189/189 passing).

### 🟢 Priority 3: Tier 3 — Business Flow Compilation & High-Value BDD
- [x] **3.1 Multi-Step Business Flow Compiler**:
  - [x] In `src/report/macro-compiler.ts` and `src/report/bdd-generator.ts`, chain observed actions into cohesive user journeys (Register User TC1, Login TC2/TC3, Contact Us TC6, Products TC8/TC9, Category TC18, Add to Cart TC12, Checkout TC14, Reviews TC21).
- [x] **3.2 Content & Heading Assertions (Content Oracle)**:
  - [x] Upgrade BDD generator steps to assert page landmark headings and content visibility beyond pure URL matching (`stepThenHeadingVisible`, `stepWhenUserFills`).
- [x] **Tier 3 Verification**: `npm run typecheck` ✅, `npm run lint` ✅, `npm test` ✅ (189/189 passing).

---

## 🚀 Active Milestone: Phase 7 — Post-Run #4 Hardening & BDD Optimization (Quick Patch)

### 🎯 Scope: Mechanical Bug Fixes & BDD Scenario Deduplication (Estimated: ~5-10 min)
- [x] **7.1 Modal Interception Auto-Dismiss (`#cartModal` Pointer Events Fix)**:
  - [x] In `src/explore/executor.ts`, detect active modal overlays (`.modal.show`, `#cartModal`) after transition and clean up lingering backdrops before subsequent actions.
  - [x] Automatically click dismiss trigger (`[data-dismiss="modal"]`, `.close-modal`, `button:has-text("Continue Shopping")`) so viewport remains unblocked.
  - [x] Eliminates ~15 `intercepts pointer events` timeout failures when clicking background elements.
- [x] **7.2 Fix Regex Collision for Number Inputs (`input#quantity`)**:
  - [x] In `src/explore/planner.ts` (`synthesizeInputValue`), elevated `el.inputType === 'number'` and `/quantity|qty/i` to the top priority (returning `"2"`).
  - [x] Replaced loose `/q/i` with word-boundary `/\b(search|query|q)\b/i` so words containing 'q' (e.g. `quantity`) are not filled with `"shirt"`.
  - [x] Eliminates `Error: Cannot type text into input[type=number]`.
- [x] **7.3 Fix Stateless `/signup` Replay Race Condition**:
  - [x] In `src/explore/restore.ts` (`handleStatelessSignupReplay`), added `await page.waitForURL('**/signup', { timeout: 10000 })` after submitting initial signup credentials.
  - [x] Guarantees browser actually lands on the full registration form before the executor queries locators.
- [x] **7.4 Parameterized BDD Data Table (`Scenario Outline` + `Examples:` Table)**:
  - [x] In `src/report/bdd-generator.ts`, grouped repetitive transitions sharing the same source state, destination route template, and action type (e.g. brand links from Home to Brand Products).
  - [x] Emits clean Gherkin `Scenario Outline` with an `Examples:` table instead of dozens of duplicated individual scenarios.
- [x] **Phase 7 Verification**: `npm run typecheck` ✅, `npm run lint` ✅, `npm test` ✅ (191/191 passing).

---

## 🚀 Active Milestone: Phase 8 — File-Based AI Prompt Synthesizer & Hybrid AI Engine (Option C — Zero API Loop)

### 🎯 Overview & Architectural Boundaries
- **Zero API Leak by Default**: Offline file-based prompt generation with strict token-budget chunking (`.appmap/ai-prompt-part-*.md` + `manifest.json`).
- **Hardware Optimization**: Tailored for NVIDIA GTX 1650 (3.9 GB dedicated VRAM, 8 GB shared memory) using 4-bit Quantization (QLoRA / GGUF) and focused Small Language Models (Phi-3 Mini 4K / Gemma 2 2B) to minimize hallucination.
- **Generous Online Fallbacks**: Optional adapters for Cohere (`command-r-plus`, 128k context) and Gemini 1.5 Flash (1M context) exceeding standard token limitations.
- **Review Gate Ingestion**: Schema-validated JSON import (`appmap import-scenarios`) directly into SQLite `transitions` as `draft` for human sign-off in Visual Studio HTML Studio.

---

### 🔴 Priority 1: Token-Budget Prompt Exporter & Strict JSON Contract (Core Foundation)
- [x] **1.1 Strict JSON Schema Definition & Validator (`aiPromptSchema.ts`)**:
  - [x] Defined comprehensive Zod schema for synthetic test journeys in `src/report/aiPromptSchema.ts` (scenario name, priority, tags, action type `click|fill|navigate|hover|wait|assert`, target locator/route, values, expected outcomes, security flags).
  - [x] Exported TypeScript types and `validateSyntheticScenarios()` validator function with detailed formatted error traces.
- [x] **1.2 Lightweight Token Estimator (`token.ts`)**:
  - [x] Implemented `src/util/token.ts` with accurate character/word-based token estimator (`tokenCount()`) avoiding bloated native dependencies.
  - [x] Enforced configurable chunk budget `MAX_TOKENS_PER_CHUNK` (default: 3,500 tokens for 4K context safety window).
- [x] **1.3 Chunked AI Prompt Exporter (`appmap export --format ai-prompt`)**:
  - [x] In `src/report/exporters.ts` and `src/cli/commands/export.ts`, implemented `exportAiPrompt()`.
  - [x] Extracted topology, input/form catalog with attributes, interactive triggers, API endpoints, and transitions.
  - [x] Split large payloads into bounded chunks (`.appmap/ai-prompt/ai-prompt-part-1.md`, etc.) with embedded JSON schema contract and strict anti-hallucination instructions.
  - [x] Emitted `.appmap/ai-prompt/manifest.json` detailing chunk filenames, token counts, target routes, and state counts.
- [x] **1.4 Unit Tests for Exporter & Schema**:
  - [x] Added tests in `tests/unit/ai-prompt.test.ts` verifying chunking boundaries, manifest generation, token estimation, and schema validation (9/9 passed).
- [x] **Priority 1 Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ (200/200 passing).

---

### 🟡 Priority 2: Offline Scenario Importer CLI & Review Gate Ingestion
- [x] **2.1 CLI Importer Command (`appmap import-scenarios <file.json>`)**:
  - [x] Created `src/cli/commands/import-scenarios.ts` registered in `src/cli/index.ts`.
  - [x] Parsed and validated input JSON against `aiPromptSchema`. Returns descriptive syntax/schema error traces on invalid files.
- [x] **2.2 SQLite State & Transition Ingestion**:
  - [x] Ingested valid synthetic steps into the SQLite `transitions` table linked to corresponding `states` and `elements` in `src/report/scenario-importer.ts`.
  - [x] Marked imported scenarios with `review_status: 'draft'`, deterministic content hash, and lifecycle tag `@synthetic(llm)`.
- [x] **2.3 Review Gate UI & Playwright Export Verification**:
  - [x] Verified imported draft scenarios surface immediately in HTML Visual Studio Studio with draft badge for 1-click Approve/Reject.
  - [x] Verified approved synthetic scenarios compile seamlessly into executable Playwright specs and Gherkin feature files (`tests/unit/import-scenarios.test.ts` 4/4 passed).
- [x] **Priority 2 Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors), `npm test` ✅ (204/204 passing).

---

### 🟠 Priority 2.5: UX Improvement — Web UI Buttons & README Update
- [x] **2.5.1 AI Prompt ZIP Download Button**:
  - [x] Added `📥 AI Prompt ZIP` download link in HTML Studio navbar header linking to `/api/export/ai-prompt-zip?run=${runId}`.
  - [x] Wired `GET /api/export/ai-prompt-zip` endpoint in `src/cli/commands/serve.ts` streaming ZIP buffer via `buildAiPromptZipBuffer()`.
- [x] **2.5.2 Import Scenarios Modal & BDD Review Studio Integration**:
  - [x] Added `📤 Import Scenarios` button in HTML Studio navbar triggering `openImportScenariosModal()`.
  - [x] Built full modal with drag-and-drop file zone, paste JSON textarea toggle, real-time validation, and result view.
  - [x] Wired `POST /api/scenarios/upload` endpoint in `src/cli/commands/serve.ts` for JSON validation, import, and HTML report regeneration.
  - [x] Implemented all JavaScript functions: `openImportScenariosModal()`, `closeImportScenariosModal()`, `setImportMode()`, `handleImportDrop()`, `handleImportFileSelect()`, `submitImportScenarios()`, `showImportValidation()`, `readImportFile()`.
  - [x] Enriched BDD Scenarios tab with `🤖 AI Synthetic` badges, isolated chip preservation without route collapsing, multi-step Gherkin rendering from `replay_json`, dedicated `🤖 AI Synthetic (N)` filter pill, and `⚡ Approve All Filtered` batch action.
- [x] **2.5.3 README.md & Docs Updated**:
  - [x] Added `--format ai-prompt` and `import-scenarios` CLI commands to command reference.
  - [x] Added full AI Prompt Synthesizer workflow section (5-step pipeline: Export → Feed LLM → Import → Review → Playwright).
  - [x] Updated navbar button documentation with 📥 AI Prompt ZIP and 📤 Import Scenarios.
  - [x] Documented architectural decisions D25 and D26 in `docs/DECISIONS.md`.
  - [x] Updated test count (206 tests, 26 suites) and roadmap with M8+ entry.
- [x] **UX Verification**: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors, 41 warnings), `npm test` ✅ (206/206 passing across 26 test suites).

---

### 🎯 Priority 2.6: BDD Matrix Table, JIT Synthesis & Anti-Element-Explosion (Post-Audit Action)
- [x] **2.6.1 Eliminasi Eager Gherkin String Bloat & JIT (Just-In-Time) Generator**:
  - [x] Hapus pre-rendered 5-baris string Gherkin mentah dari array `statesData` di `exportHtml()`.
  - [x] Implementasikan lightweight client-side JIT Gherkin generator yang hanya me-render kode Gherkin saat tombol "Copy" atau "View Detail" diklik.
  - [x] Menghemat ~60% ukuran payload HTML dan mencegah konsumsi RAM berlebih pada aplikasi dengan ratusan transisi.
- [x] **2.6.2 Interactive BDD Scenario Matrix Table (`All Run Scenarios` Scope)**:
  - [x] Gantikan tampilan `.sc-card` dengan **HTML Scenario Matrix Table** terstruktur (`#bdd-matrix-table`):
    - Kolom: `ID / Key`, `Status`, `From State`, `Action & Trigger`, `Target Page`, `Type (AI / Crawled)`, `Review & Actions`.
  - [x] Tambahkan toggle scope: `[ 🌐 All Run Scenarios (Global Matrix) ]` vs `[ 🎯 Current State S{id} ]`.
  - [x] Tambahkan filter status pill bar (`All`, `Approved`, `Draft`, `Has Changed`, `Rejected`, `🤖 AI Synthetic`) dan search box instan (filter berdasarkan rute, sumber, atau trigger).
  - [x] Modal preview Gherkin JIT (`#gherkin-view-modal`) dengan 1-klik copy dan syntax highlight.
- [x] **2.6.3 Semantic Element Label Resolution (`resolveElementLabel`)**:
  - [x] Sertakan `e.href_raw`, `e.logical_name`, dan `e.element_key` dalam query SQL `exportHtml()`.
  - [x] Eliminasi string degradasi `"Interactive ELEMENT element"` dan `"Interactive A element"`. Tampilkan nama semantik, teks tombol, atau target link rute.
- [x] **2.6.4 Auto-Backfill Seed Transition `scenario_key`**:
  - [x] Pastikan transisi entry/seed awal (id=1) yang memiliki `element_id = null` otomatis mendapatkan key `entry:root:navigate` di SQLite.
  - [x] Menutup sisa anomali P7 dari audit lama sehingga 100% transisi memiliki scenario key persisten.
- [x] **2.6.5 Anti-Element-Explosion & POM Pruning Architecture**:
  - [x] Evaluasi crawler-level grouping di `src/extract/groups.ts`: terapkan deduplikasi berbasis *structural equivalence* pada daftar berulang (katalog kartu produk, item pagination, table rows).
  - [x] Terapkan POM pruning: generator POM hanya membuat locator dan method untuk elemen yang memiliki relasi transisi atau berbobot interaktif nyata, mencegah ribuan baris `@fragile` locator pada halaman detail/dashboard kompleks.

---

## 🚀 Active Milestone: Phase 9 — Universal SPA, Dynamic Web & State-Machine Semantics Engine

> **Tujuan Milestone:** Mentransformasikan AppMap menjadi Autonomous State-Machine Mapper yang mampu membaca dan mengeksplorasi aplikasi web apapun secara universal (SPA, CSR/AJAX, SSR, Multi-step Wizards, Shadow DOM, hingga Micro-frontends). Terverifikasi pada pengujian target riil `demoblaze.com`.

### 🎯 Priority 1: Strict Modal Visibility & Loop Murder Elimination (Hotfix Cacat Demoblaze)
- [x] **9.1.1 Strict Overlay Visibility Check (`src/observe/overlays.ts`)**:
  - [x] Hanya akui elemen `[role="dialog"]` / `.modal` jika **benar-benar terlihat** di viewport: `display !== 'none'`, `visibility !== 'hidden'`, `parseFloat(opacity) > 0`, `offsetWidth > 0`, dan `offsetHeight > 0`.
  - [x] Mencegah Bootstrap modal yang tersembunyi sejak awal HTML (`display: none`) memicu false-positive `overlay_opened`.
- [x] **9.1.2 Eliminasi "Modal Murder Loop" di Executor (`src/explore/executor.ts`)**:
  - [x] Hentikan eksekusi auto-dismiss instan saat modal baru saja dibuka; biarkan modal terdaftar sebagai State baru bertipe `kind: 'modal'`.
  - [x] Auto-dismiss hanya dijalankan saat beralih state atau setelah seluruh frontier di dalam modal selesai dieksplorasi.
  - [x] State modal dikonfigurasi dengan `url_restorable: 0` dan auto-generated `restore_json` replay path (`goto parentUrl` ➔ `click trigger`).
  - [x] Ditambahkan smart modal preservation di `returnToState()` untuk melewati reload jika modal sudah terbuka di halaman saat ini.
- [x] **9.1.3 Eliminasi Element Ghosting pada Hidden Modals (`src/extract/elements.ts` & `src/explore/discover.ts`)**:
  - [x] Filter keluar elemen form/tombol yang berada di dalam container tersembunyi (`.modal:not(.show)`, `.modal:not(.in)`, `display: none`, `aria-hidden="true"`) saat ekstraksi halaman utama.
  - [x] Menjaga `resolveStateIdentity()` agar dialog yang tersembunyi tidak membajak identitas state halaman utama menjadi modal.
  - [x] Mencegah 16 failed frontier item yang gagal diklik dari state Home Page.
  - [x] Unit test `tests/unit/overlays.test.ts` (7/7 tests passing).

### 🎯 Priority 2: Smart Hydration & Mutation-Aware Observer (AJAX Stability)
- [x] **9.2.1 Dual-Barrier Stabilization (`src/browser/stability.ts`)**:
  - [x] Gantikan fallback `networkidle` timeout dengan **Dual-Barrier Waiter**:
    1. *Network Barrier:* Pantau pending in-flight requests hingga mencapai 0.
    2. *DOM Mutation Barrier:* Pasang `MutationObserver` untuk mendeteksi penambahan node baru (menunggu jeda hening mutasi 400ms).
  - [x] Menjamin container produk (`#tbodyid`) di Demoblaze terisi penuh sebelum ekstraksi locator dijalankan.
- [x] **9.2.2 Query-Param Semantic Route Templating (`src/scope/url-normalizer.ts`)**:
  - [x] Deteksi query parameter fungsional (misal: `?idp_=\\d+` pada detail produk) agar dapat dipetakan secara semantik ke route template `/prod.html?idp_={id}` alih-alih dibuang total.
  - [x] Unit test `tests/unit/url-normalizer.test.ts` (20/20 passing).

### 🎯 Priority 3: Semantic Sub-View & AJAX Categories State
- [x] **9.3.1 Client-Side Sub-View State Fingerprinting (`src/state/fingerprint.ts`)**:
  - [x] Tangkap interaksi yang tidak mengubah URL tetapi memicu mutasi besar pada konten utama (misal: klik kategori `Phones`, `Laptops`, `Monitors` via `byCat()`).
  - [x] Sematkan token aktif (active category / heading landmark) ke dalam fingerprint untuk menghasilkan sub-state yang valid: `Home [Category: Phones]`, `Home [Category: Laptops]`.
  - [x] Unit test `tests/unit/fingerprint.test.ts` (2/2 passing).
- [x] **9.3.2 BDD Generator Support untuk State Sub-View**:
  - [x] Hasilkan skenario Gherkin filter kategori:
    * *Given the user is on the "Home" page*
    * *When the user clicks "Laptops"*
    * *Then the product catalog should display "Laptops" items*
    * *And the page content should update without navigating away*.

### 🎯 Priority 4: SPA Modal Auth & Global Native Dialog Handler
- [x] **9.4.1 Modal Auth Adapter (`src/auth/form-login.ts` & `src/config/schema.ts`)**:
  - [x] Dukung konfigurasi login berbasis modal SPA: trigger klik tombol navbar ➔ tunggu modal muncul ➔ isi username & password ➔ submit.
  - [x] Menutup kegagalan `AuthError: Cannot locate email/username field on login page` di situs SPA seperti Demoblaze.
  - [x] Unit test `tests/unit/modal-auth.test.ts` (1/1 passing).
- [x] **9.4.2 Global Browser Native Dialog Handler (`src/browser/launcher.ts` & `src/explore/executor.ts`)**:
  - [x] Daftarkan listener `page.on('dialog')` otomatis untuk meng-handle dialog native browser (`alert()`, `confirm()`, `prompt()`, `beforeunload`).
  - [x] Mencegah browser membeku (hang) saat tombol "Add to cart" di Demoblaze memicu pop-up native `alert("Product added.")`. Catat pesan dialog ke tabel `ui_observations`.
  - [x] Unit test `tests/unit/browser.test.ts` (7/7 passing).

### 🎯 Priority 5: Empirical Validation Fixes (Audit Run #4 — CRITICAL)

> **Berdasarkan audit empiris Run #4**: Phase 9 P1-4 memperbaiki infrastruktur engine dengan benar, namun 5 bug residual mencegah modal/category state dari terdaftar. Priority 5 telah berhasil diimplementasikan dan diverifikasi 100% lulus test gate.

- [x] **9.5.A Fix Bootstrap Modal CSS Timing (`src/explore/executor.ts` & `src/state/fingerprint.ts`)** 🔴 CRITICAL:
  - [x] Di `executor.ts`, setelah `targetLocator.click()`, ditambahkan non-blocking `waitForSelector('.modal.show, .modal.in, [role="dialog"]:not([aria-hidden="true"]), dialog[open]', { state: 'visible', timeout: 600 })` sebelum `detectOverlay()` dipanggil agar async toggle class CSS Bootstrap selesai.
  - [x] Di `fingerprint.ts`, ditambahkan `overlayToken` (`modal:${title}`) yang menyematkan overlay state ke dalam `route_template#modal:...` dan `structureHash` sehingga saat modal terbuka dihasilkan fingerprint yang unik, memungkinkan modal terdaftar sebagai state tersendiri bertipe `kind: 'modal'`.
  - [x] Unit test: `tests/unit/fingerprint.test.ts` memverifikasi pembukaan modal menghasilkan fingerprint unik dari base URL yang sama.

- [x] **9.5.B Fix Category Link Group Deduplication (`src/extract/groups.ts`)** 🔴 CRITICAL:
  - [x] Di `groups.ts`, ditambahkan Semantic Nav Guard untuk container `.list-group`, `[role="tablist"]`, `.nav-pills`, dll. dengan item count ≤ 10 dan label unik.
  - [x] Mengembalikan `null` (bukan repeated group) sehingga kategori `Phones`, `Laptops`, `Monitors` tidak tereliminasi oleh `repeated_group_sample: 1` dan dieksplorasi secara lengkap.
  - [x] Unit test: `tests/unit/groups.test.ts` (3 tests passed).

- [x] **9.5.C Fix Native Dialog Race Condition (`src/browser/launcher.ts` + `src/explore/executor.ts`)** 🟡 MEDIUM:
  - [x] Di `launcher.ts`, global dialog handler menyimpan dialog ke `(page).__dialogQueue` sebelum meng-accept.
  - [x] Di `executor.ts`, executor mengambil dialog dari `__dialogQueue` tanpa race condition, dan mencatatnya ke `ui_observations`.
  - [x] Di `executor.ts`, outcome URL comparison diperbaiki dengan membersihkan trailing `#` dan `/` (`cleanCurrentUrl === cleanStateUrl`), sehingga klik link `href="#"` (seperti "Add to cart") mencatat `inline_change` dan bukan false `navigated`.

- [x] **9.5.D Normalize `index.html` Canonical URL (`src/scope/url-normalizer.ts`)** 🟡 MEDIUM:
  - [x] Di `url-normalizer.ts`, ditambahkan canonicalization `pathname.replace(/\/index\.html?$/i, '') || '/'`.
  - [x] Mencegah duplikasi state antara `/` dan `/index.html`.
  - [x] Unit test: `tests/unit/url-normalizer.test.ts` (21 tests passed).

- [x] **9.5.E Modal Ghost Element Executor Skip (`src/explore/orchestrator.ts`)** 🟡 MEDIUM:
  - [x] Di `orchestrator.ts`, jika elemen gagal dilocate dan terindikasi konteks modal (state kind != page atau element_key mengandung kata modal/login/signup), status ditandai `skipped` dengan note `requires_modal_context` alih-alih `failed`.

- [x] **9.5 Verification Gate**:
  - [x] `npm run typecheck` ✅ 0 errors
  - [x] `npm run lint` ✅ 0 errors (42 warnings pre-existing)
  - [x] `npm test` ✅ 222/222 passed across 29 test suites

### 🎯 Priority 6: Advanced Web Edge-Cases Mitigation (Completed)
- [x] **9.6.1 Multi-Step Trail Replay Engine (`src/explore/restore.ts` & `src/explore/discover.ts`)**:
  - [x] Kemampuan navigasi otomatis mengikuti directed path graph (`findReplayTrail` backwards BFS) untuk state yang tidak bisa dibuka langsung via URL.
  - [x] Chained multi-step replay inheritance (`[...parentSteps, nextStep]`) pada child non-restorable states.
  - [x] Unit test: `tests/unit/restore.test.ts` (8 tests passing).
- [x] **9.6.2 Composite Action Handler untuk Custom Dropdowns (`src/explore/planner.ts` & `src/explore/executor.ts`)**:
  - [x] Dukung `<select>` native dengan `selectOption({ index: 1 })`.
  - [x] Dukung headless UI (`[role="combobox"]`, `[aria-haspopup="listbox"]`, `.dropdown-toggle`, `.select2-selection`) dengan alur klik trigger ➔ tunggu opsi muncul ➔ pilih item pertama.
- [x] **9.6.3 Multi-Tab & Download Event Interceptors (`src/browser/launcher.ts` & `src/explore/executor.ts`)**:
  - [x] Tangkap pembukaan tab baru (`context.on('page')`), klasifikasikan via `ScopeGuard`, catat link eksternal ke `external_refs`, auto-close tab baru, dan tandai `opened_new_tab: 1` di transition.
  - [x] Auto-cancel download stream (`dl.cancel()`) pada `page.on('download')` dan context page listener agar worker browser tidak freeze.

- [x] **9.6 Verification Gate**:
  - [x] `npm run typecheck` ✅ 0 errors
  - [x] `npm run lint` ✅ 0 errors (42 warnings pre-existing)
  - [x] `npm test` ✅ 224/224 passed across 29 test suites

---

---

### 🟢 Priority 3: Local LLM Setup & LoRA Training Recipe (GTX 1650 Optimized)
- [ ] **3.1 Model Selection & Local Inference Engine**:
  - [ ] Document Ollama setup for `phi3:mini-4k` (3.8B GGUF 4-bit, ~2.3 GB footprint) and `gemma2:2b` fitting comfortably in 3.9 GB VRAM.
  - [ ] Provide PowerShell runner script (`scripts/infer-local.ps1`) to batch-feed prompt chunks to Ollama with `--format json`.
- [ ] **3.2 Domain-Specific LoRA Dataset Specification**:
  - [ ] Create dataset blueprint (`data/qa_security_dataset.sample.jsonl`) pairing AppMap crawl graphs with expert outputs across:
    - **QA Specialist**: Data-driven Scenario Outlines, boundary testing, negative validation, assertion oracles.
    - **Security Analyst**: Injection vectors, sensitive path detection, privilege boundaries, destructive action safeguards.
- [ ] **3.3 QLoRA Fine-Tuning Guide (Unsloth / PEFT 4-Bit)**:
  - [ ] Provide standalone Python fine-tuning script (`scripts/finetune_lora.py`) using 4-bit quantization and gradient checkpointing suitable for consumer GPUs.
  - [ ] Export weights strictly as `.safetensors` to prevent arbitrary code execution vulnerabilities.

---

### 🔵 Priority 4: Hybrid Fallback Providers & Security Hardening
- [ ] **4.1 Online Multi-Provider Adapter (`onlineProvider.ts`)**:
  - [ ] Implement `src/report/onlineProvider.ts` supporting **Cohere** (`command-r-plus`, 128k context) and **Gemini 1.5 Flash** (1M context) via environment variables (`AI_PROVIDER`, `COHERE_API_KEY`, `GEMINI_API_KEY`).
  - [ ] Include zero-leak telemetry: sanitizes credentials and local paths before making outbound requests.
- [ ] **4.2 Security Hardening & Local Access Controls**:
  - [ ] Local endpoint binding restriction (`127.0.0.1` only).
  - [ ] Documentation for BitLocker / folder-level encryption for `.appmap` artifacts.
  - [ ] Output sanitizer preventing prompt injection from website DOM into generated test code.

---

### 🟣 Priority 5: Verification, Documentation & Acceptance
- [ ] **5.1 End-to-End Pipeline Test**:
  - [ ] Full run: Crawl Graph -> Export AI Prompt -> Local/Fallback Inference -> Import Scenarios -> Review Gate UI -> Export Playwright Spec.
- [ ] **5.2 Documentation Updates**:
  - [ ] Create `docs/LOCAL_LLM_SETUP.md` (hardware requirements, Ollama setup, LoRA fine-tuning, security best practices).
  - [ ] Create `docs/ONLINE_LLM_COMPARISON.md` (benchmark of Cohere, Gemini Flash, Groq, DeepInfra).
  - [ ] Update `docs/PROGRESS.md` and `docs/DECISIONS.md`.
- [ ] **5.3 Test Suite Integrity**:
  - [ ] `npm run typecheck` (0 errors)
  - [ ] `npm run lint` (0 errors)
  - [ ] `npm test` (all tests passing)

---

## Verification & Acceptance
- [x] `npm run typecheck` passes with 0 errors.
- [x] `npm run lint` passes with 0 errors.
- [x] `npm test` passes 100% of test suites (224/224 across 29 test suites).
