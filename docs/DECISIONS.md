# AppMap — Decisions Log

Decisions made where the spec was silent or ambiguous, per §15.

## D1: ESM + better-sqlite3 on Windows
**Decision:** Use `"type":"module"` in package.json. Vitest configured with `pool: 'forks'` for native addon compatibility on Windows.
**Rationale:** `better-sqlite3` is a native Node addon that doesn't work well with vitest's default worker pool in ESM mode.

## D2: Module consolidation for efficiency
**Decision:** Consolidated thin modules:
- `scope/redaction.ts` → merged into `scope/url-normalizer.ts`
- `util/hash.ts` + `util/text-normalize.ts` + `util/time.ts` + `util/errors.ts` → `util/index.ts`
- `observe/hints.ts` → merged into `observe/transient.ts` (M4)
- All 5 exporters → `report/exporters.ts` (M6)
- All repos → `store/repos/index.ts`
**Rationale:** Reduces file count without losing clarity. Each consolidated file still exports a clear typed interface.

## D3: Default fingerprint ignore selectors
**Decision:** Default ignore list in fingerprint includes: `time, [datetime], .timestamp, .clock, [aria-live="off"]`.
**Rationale:** Live clocks/timestamps are the most common source of fingerprint instability (§8.7).

## D4: Playwright route handler + redirect hops [VERIFY pending]
**Decision:** In M3, write a spike test using the fixture app (302 from port 4010 to 4011). If route handler fires per hop, use it directly. Otherwise, walk `response.request().redirectedFrom()` chain post-facto.
**Rationale:** Spec §8.2 explicitly marks this as [VERIFY].

## D5: `storageState` vs `sessionStorage`
**Decision:** Known limitation, documented in README. If app stores tokens in sessionStorage, re-login will be triggered automatically by the session guard.
**Rationale:** Playwright's `storageState` only captures cookies + localStorage, per official docs.

## D6: `pino` logger setup
**Decision:** Use `pino` with `pino-pretty` as devDependency for console output. In production, pipe logs through pino-pretty or use raw JSON.
**Rationale:** `pino` recommends transport-based pretty printing in production; inline pretty is fine for dev.

## D7: Zero-Dependency HTML5 Canvas & Local Server for Visual Studio
**Decision:** Replace external CDN graph dependencies (Vis.js) with a native, zero-dependency HTML5 Canvas rendering engine embedded directly in `report.html`, supplemented by an `appmap serve` HTTP command.
**Rationale:** Modern Chromium enforces strict unique security origin restrictions on `file:///` URLs (blocking CDN scripts, iframes, and local storage). A native canvas engine ensures 100% offline functionality, zero CORS/origin issues, and instant 60 FPS graph rendering. The `appmap serve` command (`http://localhost:4050/`) provides an optimal HTTP browsing environment.

## D8: Third-Party Ad & Telemetry Route Interception
**Decision:** Intercept and abort third-party ad, analytics, and telemetry network requests (`googlesyndication`, `doubleclick`, `google-analytics`, `facebook`, `hotjar`, etc.) at the Playwright browser context level during crawl.
**Rationale:** Heavy ad scripts cause endless DOM mutations and network requests, preventing `waitForStable` from settling and causing crawl runs to blow past reasonable limits (e.g., 4000s+ runtime and 80k+ noisy requests).

## D9: API-Relevant Network & Security Header Scoping
**Decision:** Filter endpoints recorded in SQLite `endpoints` and security audit headers to only XHR, Fetch, Document navigations, and mutative HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`). Exclude static assets (`.css`, `.woff`, `.png`, `.jpg`, `.svg`, `.ico`, `.js`).
**Rationale:** The endpoints and security tabs should provide actionable backend/API security value. Auditing font and stylesheet sub-resources produces thousands of low-value, duplicate entries.

## D10: HTML Visual Report Request Capping & Human-First BDD/Element Hierarchy
**Decision:** In the generated HTML report, network requests are capped at the latest 1,000 API-relevant records while displaying the true total recorded in SQLite. Additionally, BDD scenarios and Scope Connection chips use clean semantic page titles and element labels instead of raw state IDs (e.g. "S7") or raw tags (e.g. "a").
**Rationale:** Loading 80,000+ full HTTP request/response payloads directly into the single-file HTML report causes V8 `RangeError: Invalid string length` during export. Semantic labeling provides clear, readable journey documentation for QA and test engineers.

## D11: Strict Hard Stop for max_states Limit and On-Demand Force Stop
**Decision:** When `registry.size() >= cfg.limits.max_states`, immediately terminate the BFS exploration loop (`break`), guard `discoverState()` from admitting any new states or enqueuing elements to the frontier, and set `stop_reason = 'max_states_reached'`. Additionally, expose `POST /api/stop` to terminate the crawler process tree on demand and immediately export partial crawl results.
**Rationale:** Previously, reaching `max_states` only switched to "process remaining frontier items only" mode, but during frontier draining, actions on links landed on new states and `discoverState()` added them anyway (e.g., reaching 18/10 states, 240+ actions over 14 minutes). A hard stop guarantees that crawler exploration halts immediately upon reaching the user's defined state budget.

## D13: Hierarchical Landmark Priority for State Identity
**Decision:** `resolveStateIdentity()` uses the following priority order for selecting the anchor landmark: (1) dialog element's `data-testid` or `aria-label`, (2) heading inside a dialog, (3) active step/tab name (using raw text, NOT digit-normalized, to preserve "Step 1" vs "Step 2"), (4) container panel's `aria-label` or `data-testid`, (5) first `<h1>` heading, (6) `document.title` with generic detection fallback to route-based slug.
**Rationale:** Using raw step names (not normalized) prevents wizard steps like "Shipping" and "Payment" from collapsing into the same state. URL/route signals are preserved via route_template which is always part of `state_key`. Generic page titles like "Automation Exercise" are detected via a known-generic list and replaced by a route-derived slug (e.g. `page:contact_us`).

## D14: Generic Title Detection & Route-First Slug Fallback
**Decision:** Titles matching a known-generic set (`["home", "automation exercise", "untitled", "loading...", "app", "react app", "angular app", "vue app", ""]`) trigger `identity_weak = 1` and the `display_title` falls back to the route template converted to a human-readable slug (e.g. `/contact-us` → `Contact Us`).
**Rationale:** Many SPAs share a single `document.title` across all routes (e.g. "Automation Exercise" on every page). Using the route template as the source of truth for identity prevents all pages appearing identical in the graph canvas and BDD output.

## D15: Review Gate CLI Default and Scenario Drift Auto-Reversion (`has_changed`)
**Decision:** Test suite export (`appmap export --format playwright` / `zip`) omits `draft`, `rejected`, and `has_changed` scenarios by default, exporting only `approved` scenarios. Unapproved scenarios can be included explicitly via the `--include-draft` CLI option. When BDD suites are regenerated, each scenario's step content is hashed (`content_hash`). If an approved scenario's hash drifts upon regeneration, its review status in SQLite automatically reverts from `approved` to `has_changed` (with `needs_review` retained in SQLite CHECK constraint for backward compatibility).
**Rationale:** In automated CI/CD and AI agent pipelines, running unapproved or draft tests generates false test failures. Requiring explicit opt-in for drafts guarantees that only human-reviewed tests block production. The term `has_changed` accurately signifies that the application under test underwent automated UI drift, prompting review without misleading users into thinking manual code edits are required.

## D16: Replay Checkpoint Early Abort
**Decision:** Replay interaction steps (`ReplayStep`) in `returnToState()` validate against `expectedUrlPattern` checkpoints after both the initial navigation and each subsequent click/hover step. If the actual browser URL deviates from the expected checkpoint pattern, a `ReplayError` is immediately thrown, causing the explorer orchestrator to mark the queue item as `failed` with the deviation diagnostic and gracefully proceed to the next item.
**Rationale:** Executing blind clicks when the browser drifts to an unexpected page (e.g. redirected to login due to session expiration) creates invalid graph transitions and pollutes state discovery. Failing fast upon checkpoint deviation protects graph integrity.

## D17: Locator Ranking Inversion Fix & Scenario Key Disambiguation
**Decision:** Locator candidate queries in SQLite must use `ORDER BY rank DESC, stability_score DESC` because rank stores strategy scores where higher is better (`testid: 1.0` > `xpath: 0.5`). When generating BDD scenario keys, if multiple elements within the same state share identical action verbs and element text slugs (e.g. separate header vs sidebar navigation buttons with the same label), an `_el${id}` tiebreaker is automatically appended to preserve unique scenario identity.
**Rationale:** The previous ascending query (`ORDER BY rank ASC`) caused the executor to try XPath locators before `data-testid` or `role`. Disambiguating scenario keys by element ID eliminates silent key overrides and status collisions during scenario synchronization.

## D18: Layout Navigation Deduplication and Outcome-Aware BDD Steps
**Decision:**
1. Group detection tags `<header>`, `<nav>`, and `<aside>`/`.sidebar` containers as `layout.nav` and `layout.sidebar`. Child states (`depth > 0`) skip re-enqueuing global layout links if they have already been enqueued from the root state or an earlier state for that role.
2. In-place DOM changes (`outcome === 'inline_change'`) re-extract visible elements and enqueue newly revealed elements tagged with `inline_revealed`. BDD generator produces outcome-aware steps (asserting in-place update for `inline_change`, modal visibility for `overlay_opened`, notification visibility for `toast_shown`) instead of falsely asserting navigation to a target route.
3. Form fields plan action `fill` and generate semantic dummy values via `synthesizeInputValue()` based on tag, input type, accessible name, and validation attributes.
**Rationale:** Eliminates ~144 redundant transitions across child states, unlocks accordion exploration (e.g. sub-categories under brand/category accordions), eliminates form submit self-loops on empty inputs, and produces semantically accurate Gherkin tests.

## D20: Post-Audit Run #2 Remediation (Locator Counter Sanitization, Relative Endpoints, and Product Card Groups)
**Decision:**
1. Unified `sanitizeCatalogCounter()` into `src/util/index.ts` and integrated it into `src/extract/locators.ts` so generated Playwright ARIA role locators are cleanly decoupled from dynamic inventory counters (e.g. `role("a[name=\"POLO\"]")` instead of `role("a[name=\"(6)\nPOLO\"]")`).
2. Hardened `upsertEndpoint()` in `src/store/repos/index.ts` to automatically strip origin when saving `path_template`, preventing duplicated origin prefixes (`https://...https://...`).
3. Added product card group detection (`card.product_details` and `card.add_to_cart`) in `src/extract/groups.ts` so `repeated_group_sample: 1` prevents dozens of identical product cards from saturating the crawl frontier.
4. Updated `noding.ts` and `exporters.ts` to safely handle transitions with `element_id = null`, preventing empty-string Gherkin steps (`When the user clicks ""`) and making AI debug scenarios outcome-aware.
**Rationale:** Directly resolves data integrity, locator fragility, and budget starvation bugs identified in the Run #2 audit report.

## D21: Post-Audit Run #3 Tier 1 Remediation (Database CHECK Migration, Unpoisoned url_raw, File Inputs, and scenario_key Persistence)
**Decision:**
1. **SQLite Check Constraint Migration**: Added `'fill'` to `transitions.action` CHECK constraint in `001_init.sql` and implemented an automated table migration routine in `src/store/db.ts` to upgrade pre-existing databases without throwing `CHECK constraint failed`.
2. **Unpoisoned `url_raw` & Decoupled Path Templating**: In `src/scope/url-normalizer.ts`, path parameter substitution (`{param}`) now operates on an isolated `templatedPath` string rather than mutating `pathname` in-place. `raw_redacted` (which populates `states.url_raw`) retains the true, valid path (e.g. `/product_details/1`, `/brand_products/Polo`), preventing HTTP 404 loops during state restoration.
3. **Safe File Input Uploads**: In `src/explore/planner.ts` and `src/explore/executor.ts`, `input[type="file"]` elements bypass `.fill()` and utilize Playwright's `setInputFiles()` with an in-memory sample buffer fixture (`sample.txt`), preventing runtime Playwright errors on upload fields (e.g. Contact Us page).
4. **Deterministic `scenario_key` Write-Through**: In `src/explore/executor.ts`, `scenario_key` is computed and updated via `updateTransition()` directly after `discoverState()` yields `targetStateId`. In `src/report/noding.ts`, untagged transitions are updated in SQLite during export to guarantee cross-session Review Gate stability.
**Rationale:** Resolves P1, P2, P6, and P7 from the Run #3 audit report, unblocking form input interactions and state restoration across the crawler.

## D22: Post-Audit Run #3 Tier 2 Remediation (Brand Grid Canonicalization, Accordion Pre-Hook, Doc Throttling, and Stateless Signup Replay)
**Decision:**
1. **Brand Grid Canonicalization**: In `src/state/fingerprint.ts`, replaced repetitive product card nodes inside catalog containers with a single `canonical-product-card-list` marker before computing the DOM structure hash. Collapses brand pages with differing product quantities (6 vs 5 vs 3) into a single representative state node.
2. **Accordion Pre-Interaction Auto-Expand**: In `src/explore/executor.ts`, if a target element exists in DOM but is inside a collapsed parent (`.collapse:not(.in)`, `details:not([open])`), the executor automatically clicks the parent accordion toggle button prior to interacting with the element.
3. **Static Documentation Throttling**: In `src/extract/groups.ts`, detected accordion lists in `/test_cases` and `/api_list` as `doc.accordion`, enforcing `repeated_group_sample: 1` to prevent wasting dozens of BFS actions on static documentation toggles.
4. **Stateless /signup Restoration**: In `src/explore/restore.ts`, detected when navigating to `/signup` redirects back to `/login` (due to server requiring a prior POST body). Automatically replays the initial step-1 form submission (Name + unique Email) to return the browser to the full registration form.
**Rationale:** Directly resolves P3, P4, P5, and P8 from the Run #3 audit report, eliminating 100+ failed frontier items.

## D23: Post-Audit Run #3 Tier 3 Remediation (Transactional Macro Journeys & Heading Content Oracle)
**Decision:**
1. **Extended Macro User Journeys**: Added official test cases TC12 (Add Products in Cart), TC14 (Checkout & Place Order), and TC21 (Product Reviews) to `OFFICIAL_MACRO_TEST_CASES` in `src/report/macro-compiler.ts` to synthesize multi-step, multi-page business flows directly into executable Playwright tests.
2. **Semantic Heading & Form Assertions**: Upgraded Gherkin feature generator and step definitions in `src/report/bdd-generator.ts` with `stepThenHeadingVisible` and `stepWhenUserFills`, anchoring test validations in real page headings and interactable content rather than URL matching alone.
**Rationale:** Transforms generated test suites from basic single-action smoke checks into comprehensive business validation regression specs.

## D24: Post-Run #4 Quick Patch (Modal Dismissal, Numeric Inputs & BDD Scenario Outlines)
**Decision:**
1. **Modal Auto-Dismissal**: When an action triggers an overlay (e.g. `#cartModal`), auto-dismiss via modal close/continue buttons and cleanup stray backdrops to prevent Playwright pointer interception errors on subsequent interactions.
2. **Numeric Input Typing**: Ensure `input[type="number"]` and quantity-like fields receive numeric string values (`"2"`) and restrict search keyword regex to whole-word matches `/\b(search|query|q)\b/i`.
3. **Stateless Replay Navigation Guard**: Added `waitForURL('**/signup')` in `handleStatelessSignupReplay` to eliminate race conditions between form POST and locator extraction.
4. **BDD Scenario Outline Grouping**: Group 2 or more repetitive single-action transitions between identical states/routes into a Gherkin `Scenario Outline` with an `Examples:` table.
**Rationale:** Resolves remaining 81 frontier action failures identified in Run #4 audit and makes generated Gherkin features concise and professional.

## D25: File-Based AI Prompt Synthesizer & Strict Token-Budget Chunking
**Decision:** Export crawled application graph context as bounded, offline Markdown prompt chunks with manifest metadata (`appmap export --format ai-prompt`), enforcing `MAX_TOKENS_PER_CHUNK = 3500` (using a lightweight BPE-style token estimator).
**Rationale:** Sending entire application crawl contexts to online LLMs can cause token exhaustion, high API costs, or security leaks. Bounded offline prompt files let users run local inference on constrained hardware (e.g. GTX 1650 4GB with Ollama Phi-3 Mini / Gemma 2) or use online APIs safely without exceeding context windows.

## D26: Web Studio Synthetic Scenario Ingestion & Review Gate UX (Zero-CLI LLM Feedback)
**Decision:** Provide both CLI (`appmap import-scenarios <file.json>`) and Web Studio UI (`📥 AI Prompt ZIP` and `📤 Import Scenarios` modal in `appmap serve`) to import LLM-generated test scenarios directly into SQLite as `draft` items with `@synthetic(llm)` tags and deterministic content hashing.
**Rationale:** Allows QA and test engineers to complete the entire AI test generation lifecycle directly from the Visual Studio browser interface: download prompt package, feed to local or online LLM, drag-and-drop or paste generated JSON back into the UI, review/approve in the BDD tab, and export to Playwright.

## D27: Centralized BDD Scenario Matrix Table, JIT Client Synthesis & Semantic Locator Resolution
**Decision:**
1. **Interactive BDD Scenario Matrix Table**: Replaced the bloated, unreadable `.sc-card` text blocks in the report UI with an interactive, responsive HTML table (`#bdd-matrix-table`). Columns include ID/Key, Review Gate Status badge (`✓ Approved`, `Draft`, `🔄 Changed`, `✗ Rejected`), From State chip, Action & Trigger, Target Page chip, Type (`🤖 AI` vs `Crawled`), and Review/Action buttons (`👁️ View`, `📋 Copy`, `✓ Approve`, `✗ Reject`).
2. **Dual Run Scope (`🌐 All Run Scenarios` vs `🎯 Current State Only`)**: Introduced a global run scope toggle allowing QA engineers to inspect all 66+ deduplicated user journey edges across the entire application graph simultaneously (avoiding node isolation where leaf nodes showed 0 scenarios), while retaining node-level filtering when drilling down on a specific canvas node.
3. **JIT Client Gherkin Synthesis & Eager Bloat Elimination**: Shifted standard single-action Gherkin text synthesis from backend generation to a client-side on-demand generator (`generateGherkinSnippet()`), eliminating hundreds of kilobytes of redundant string duplication from `statesData` JSON while maintaining full backward-compatibility with multi-step `@synthetic(llm)` replays.
4. **Gherkin Inspection Modal (`#gherkin-view-modal`)**: Added a modal dialog that renders formatted Gherkin features on-demand when clicking `👁️ View`, complete with syntax coloring and one-click clipboard copying.
5. **Semantic Element Label Resolution (`resolveElementLabel`)**: Enhanced element name extraction to prioritize `e.logical_name`, `e.accessible_name`, `e.text`, `e.href_raw`, and humanized `e.element_key`, completely eliminating fallback strings like `"Interactive ELEMENT element"`.
6. **Seed Transition Auto-Backfill**: Added database backfilling for transitions with null `scenario_key` (such as the initial `entry:root:navigate` seed transition) during export and crawl phases.
**Rationale:** Resolves user feedback regarding unreadable BDD views and data bloat, providing QA teams with an executive-ready scenario matrix and instant Gherkin inspection across complex multi-page applications.

## D28: Strict Overlay Visibility, Loop Murder Elimination & Ghost Element Mitigation
**Decision:**
1. **Strict Overlay Visibility Gate (`detectOverlay`)**: Gated overlay detection in `src/observe/overlays.ts` behind strict computed visibility checks (`display !== 'none'`, `visibility !== 'hidden'`, `parseFloat(opacity) > 0`, `offsetWidth > 0`, and `offsetHeight > 0`). HTML dialogs, ARIA dialogs (`[role="dialog"]`), and Bootstrap modals that exist in the DOM from initial load with `display: none` are strictly ignored until genuinely opened.
2. **State Identity Protection (`resolveStateIdentity`)**: Enhanced landmark and identity resolution in `src/explore/discover.ts` so hidden modals (`.modal:not(.show)`, `display: none`) cannot hijack base page state identity (`kind: 'page'`), preventing sites like Demoblaze from having their root page incorrectly classified as a modal titled after hidden modal headings (e.g. `"New message"`).
3. **Elimination of "Modal Murder Loop" (`executor.ts`)**: Removed premature auto-dismissal of newly opened modals in `src/explore/executor.ts` upon transition completion. Allowed newly opened modals to remain rendered in the DOM as legitimate `kind: 'modal'` states with their interactive form inputs and submission buttons preserved for subsequent BFS exploration. Restricted background backdrop cleanup in step 1b to only trigger when the target state is a base page (`state.kind === 'page'`).
4. **Modal Replay Preservation (`returnToState` & `discoverState`)**: Configured discovered modal states with `url_restorable: 0` and auto-synthesized `restore_json` containing the parent URL navigation and trigger click. Added smart modal preservation in `returnToState()` so that if the browser is already at the target page with the modal open, redundant page reloads and re-clicks are skipped.
5. **Element Ghosting Mitigation (`extractElements`)**: Enforced a container-level check in `src/extract/elements.ts` that immediately skips any interactive element situated inside a closed or hidden modal container (`.modal:not(.show)`, `[role="dialog"][style*="display: none"]`, `aria-hidden="true"`), preventing dozens of invisible modal fields from polluting the base page frontier queue.
**Rationale:** Eliminates the 5 critical failure points identified during empirical Demoblaze.com crawling audits (Run #2 & #3), transforming AppMap into a robust crawler capable of correctly exploring SPA dialogs and modal workflows.

## D29: Universal SPA Dynamic Web Engine (Dual-Barrier Stabilization, Sub-View Fingerprinting, Modal Auth & Native Dialog Handler)
**Decision:**
1. **Dual-Barrier Stabilization (`waitForStable`)**: Inverted and synchronized stability checkpoints in `src/browser/stability.ts`. Barrier 1 waits for in-flight network activity (`networkidle`) within a designated network budget so async AJAX fetches finish receiving data. Barrier 2 immediately follows with a `MutationObserver` quiet window (400ms settle timeout), ensuring DOM hydration (such as Demoblaze `#tbodyid` product card population) is 100% complete before locator extraction begins.
2. **Query-Param Semantic Route Templating (`normalizeUrl`)**: Extended `src/scope/url-normalizer.ts` to detect functional query resource parameters (such as `?idp_=\\d+`, `?id=\\d+`, `?product_id=\\d+`) or custom regex query patterns, incorporating them into `route_template` (e.g. `/prod.html?idp_={id}`). This collapses parameterized item details into a single semantic Page node while preserving non-functional query separation.
3. **Client-Side Sub-View State Fingerprinting (`computeStateFingerprint`)**: Enhanced `src/state/fingerprint.ts` to extract active category filters and primary content card landmarks (`#tbodyid .card-title, h4`). Interactions that mutate catalog content via AJAX without changing the URL (such as clicking `Phones`, `Laptops`, `Monitors` via `byCat()`) now generate distinct state fingerprints, eliminating false self-loop discards and enabling full category sub-view exploration.
4. **Modal Auth Adapter (`FormLoginStrategy` & `LoginSelectorsSchema`)**: Added optional `login_selectors.trigger` in `src/config/schema.ts` and automated modal trigger detection in `src/auth/form-login.ts` (`#login2, #login, [data-target*="login"]`). Enables direct authentication for modern SPAs where login is initiated via a navbar modal rather than a standalone `/login` URL.
5. **Global Native Browser Dialog Interceptor**: Registered auto-accept dialog handlers in `src/browser/launcher.ts` (`page.on('dialog')` and `context.on('page')`) to prevent `alert()`, `confirm()`, and `prompt()` popups from freezing browser automation. In `src/explore/executor.ts`, native dialog text is captured and logged into `ui_observations` under `kind: 'native_dialog'`.
**Rationale:** Fully mitigates root causes 3, 4, 5, and modern web edge cases identified during the Demoblaze audit, empowering AppMap to navigate complex client-side applications autonomously.







## D30: Empirical Crawl Hardening (Modal Overlay Fingerprint Separation, Semantic Nav De-duplication Exemption, Shared Dialog Queue & Canonical Document Normalization)
**Decision:**
1. **Modal Overlay State Fingerprint Separation (`computeStateFingerprint`)**: Integrated `overlayToken` (`modal:${title}`) extraction into `src/state/fingerprint.ts`. When a visible modal/dialog is open on a page, the fingerprint hash is computed with the overlay token and prefixed with `${routeTemplate}#${overlayToken}::${structureHash}`. This guarantees that opened modals receive completely distinct fingerprints from the base page, allowing `upsertState` to correctly register them as distinct `kind: 'modal'` states with their own `restore_json` replay instructions instead of falsely collapsing them into base page `inline_change`.
2. **Bootstrap Modal CSS Toggle Await (`executor.ts`)**: In `src/explore/executor.ts`, added non-blocking `page.waitForSelector('.modal.show, .modal.in, [role="dialog"]:not([aria-hidden="true"]), dialog[open]', { state: 'visible', timeout: 600 })` before calling `detectOverlay()`. This guarantees that async CSS class toggles by client-side JavaScript frameworks finish before modal detection runs.
3. **Semantic Navigation Group Exemption (`detectGroup`)**: In `src/extract/groups.ts`, added a Semantic Navigation Guard that checks `.list-group`, `[role="tablist"]`, `.nav-pills`, `.nav-tabs`, etc. If a container has ≤ 10 items and every child item has a unique, non-generic label (e.g. `Phones`, `Laptops`, `Monitors`), `detectGroup` returns `null` (not a repeated group). This exempts category navigation filters from being sampled away by `repeated_group_sample: 1`, ensuring all category sub-views are queued and explored.
4. **Shared Per-Page Dialog Queue (`launcher.ts` & `executor.ts`)**: Replaced competing event listeners on `page.on('dialog')` with a unified shared queue `(page).__dialogQueue`. The global handler in `launcher.ts` pushes dialog details to the queue before auto-accepting, and the executor snapshots and drains newly arrived dialogs post-action. In addition, `executor.ts` normalizes URLs by stripping trailing `#` and `/` before checking for navigation, preventing anchor link clicks (`href="#"`, e.g. "Add to cart") from triggering false `navigated` outcomes instead of `inline_change`.
5. **Canonical Default Document Normalization (`normalizeUrl`)**: In `src/scope/url-normalizer.ts`, added default document canonicalization (`pathname.replace(/\/index\.html?$/i, '') || '/'`) to normalize `/index.html` to root `/`, eliminating duplicate redundant page states on identical routes.
6. **Modal Ghost Element Failure Guard (`orchestrator.ts`)**: In `src/explore/orchestrator.ts`, if an element cannot be located on the page and its element key or source state indicates a modal context, it is marked as `skipped` with note `requires_modal_context` instead of `failed`, eliminating false-positive failure noise in frontier exploration.
**Rationale:** Directly addresses the 5 residual bugs identified during empirical post-fix audit Run #4 on Demoblaze.com, providing the critical bridge between architectural intent and empirical crawler success.

## D31: Advanced Web Edge-Cases (Graph Trail Replay Engine, Combobox Composite Selection, Multi-Tab & Download Interception)
**Decision:**
1. **Multi-Step Trail Replay Engine (`restore.ts` & `discover.ts`)**:
   - In `discover.ts`, child non-restorable states (`kind !== 'page'` or `url_restorable === 0`) discovered from an existing non-restorable parent state inherit the parent's `restore_json` replay steps as a chain: `[...parentSteps, nextStep]`.
   - In `restore.ts`, implemented `findReplayTrail(db, targetStateId)` which executes a backwards BFS graph traversal starting from the target state through incoming transitions in SQLite until reaching an anchor restorable page (`url_restorable === 1`). In `returnToState()`, if `state.restore_json` is empty, `findReplayTrail()` serves as a reliable fallback replay path.
2. **Composite Action Handler for Custom Dropdowns & Comboboxes (`executor.ts` & `planner.ts`)**:
   - In `planner.ts`, added explicit support for `<select>` tags planning `{ action: 'click', reason: 'select dropdown element' }`.
   - In `executor.ts`, when interacting with native `<select>` elements, executes `targetLocator.selectOption({ index: 1 })`. When interacting with custom headless UI dropdowns (`[role="combobox"]`, `[aria-haspopup="listbox"]`, `.dropdown-toggle`, `.select2-selection`), clicks the trigger, waits for popup/listbox options (`[role="option"]`, `.dropdown-item`, `li`), and clicks the first valid selectable option.
3. **Multi-Tab & Download Event Interceptors (`launcher.ts` & `executor.ts`)**:
   - In `launcher.ts`, set `acceptDownloads: true` and attached an automatic `download` event listener that immediately cancels downloads (`dl.cancel()`) on both the primary page and newly opened popup contexts.
   - In `executor.ts`, attached a child tab listener (`context.on('page')`) during action execution. If a child tab opens (via `target="_blank"` or `window.open()`), it captures the destination URL, classifies it using `ScopeGuard`, records external URLs into SQLite `external_refs`, closes the child tab, and sets `opened_new_tab = 1` in `createTransition`.
**Rationale:** Prevents browser worker hangs caused by unhandled download streams or abandoned multi-tab popups, enables full automated exploration of rich form controls and chained nested UI states (e.g. multi-step wizards and nested modals).

