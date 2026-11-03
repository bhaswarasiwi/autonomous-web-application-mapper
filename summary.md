# AppMap — Architecture & Technical Summary

> **Document Purpose**: High-level architectural overview designed for rapid comprehension by AI agents and software architects to evaluate methodologies, assess design decisions, and identify optimization opportunities.

---

## 1. System Overview
**AppMap** is an autonomous, headless web application mapper and end-to-end test synthesizer.
Given a base URL and optional credentials, it:
1. Crawls and explores web applications systematically using Breadth-First Search (BFS).
2. Computes stable state identities using structural DOM fingerprinting.
3. Maps interactive element flows into a directed graph of pages, overlays, and transitions.
4. Audits backend network traffic and OWASP security headers.
5. Automatically synthesizes full **Playwright Page Object Models (POM)**, **Gherkin BDD Feature files**, and **API Test Suites**.
6. Serves an offline, zero-dependency **Interactive Visual Studio (HTML5 Canvas)** for QA inspection and test execution.

```
[Target Web App]
       │
       ▼
[Playwright Chromium Browser] ── (Ad/Tracker Interception + Network Recorder)
       │
       ▼
[State Discovery & Fingerprinting] ── (Structural DOM Hash + Ranked Locators)
       │
       ▼
[SQLite Storage (WAL Mode)] ── (Pages, States, Transitions, Requests, Issues)
       │
       ├───────────────────────────────┬───────────────────────────────┐
       ▼                               ▼                               ▼
[Interactive Visual Studio]   [Playwright Test Suite]        [Export Artifacts]
(Offline HTML5 Canvas Graph)  (POM Classes + BDD Features)   (ZIP, Mermaid, JSON)
```

---

## 2. Technology Stack

| Layer | Technologies | Rationale |
|---|---|---|
| **Runtime & Language** | Node.js (v20+), TypeScript 5.4 (Strict Mode), ESM | Strong typing, native async/await, modern module resolution. |
| **Browser Automation** | Playwright (Chromium) | Deep network interception, multi-tab handling, CDP stability, cross-platform headless support. |
| **Database / Persistence** | SQLite via `better-sqlite3` / `node:sqlite` (WAL Mode) | Zero-setup, single-file ACID persistence, ultra-fast reads/writes during crawl loops. |
| **CLI Framework** | Commander.js, Zod (Config Validation), Pino (Logging) | Type-safe YAML configurations and standardized exit codes. |
| **Visual Studio / Report** | Zero-Dependency Native HTML5 Canvas + Vanilla JS | 100% offline, immune to CDN breakage, local `file:///` and HTTP friendly, 60 FPS rendering. |
| **Quality Gate** | Vitest 3, ESLint, TypeScript compiler (`tsc --noEmit`) | Fast parallelized unit/integration testing with zero runtime overhead. |

---

## 3. Core Methods & Algorithms

### A. State Identity & DOM Fingerprinting (`src/state/fingerprint.ts`)
* **Problem**: Dynamic values (timestamps, live counters, random IDs) make standard DOM hashing unstable.
* **Method**:
  1. Strips dynamic attributes, inline styles, scripts, and configured selectors (`time`, `.clock`, `[aria-live="off"]`).
  2. Normalizes text by collapsing whitespace and replacing digit runs with `#` (`Order 12345` ➔ `order #`).
  3. Computes a structural hash (SHA-256) of the sanitized DOM skeleton.
  4. If the hash matches an existing state, it is recognized as known; otherwise, a new State node is minted.

### B. BFS Frontier Exploration (`src/explore/frontier.ts` & `orchestrator.ts`)
* **Method**:
  * BFS Queue backed by SQLite table `frontier` (`status: pending | in_progress | done | skipped | failed`).
  * Strict limits prevent runaway crawls: `max_depth` (default 8), `max_states` (default 2000), `max_run_minutes` (default 120), and `max_actions_per_state` (default 200).
  * **Hard Stop**: Exploration immediately breaks when `registry.size() >= max_states`, avoiding over-crawling.
  * **Destructive Protection**: Safety classifier detects dangerous keywords (`delete`, `remove`, `drop`, `batal`) and blocks execution when `blocked_destructive=1`.

### C. Ranked Locator Synthesis (`src/extract/locators.ts`)
* Extracts interactive elements (`<a>`, `<button>`, `<input>`, `[role]`) and generates 6 fallback locator strategies ranked by stability:
  1. `testid` (`data-testid`, `data-cy`, `data-test`) — Rank 1 (Score: 1.0)
  2. `role` (ARIA role + accessible name) — Rank 2 (Score: 0.9)
  3. `label` (Associated `<label>` text) — Rank 3 (Score: 0.8)
  4. `placeholder` — Rank 4 (Score: 0.7)
  5. `text` (Unique visible normalized text) — Rank 5 (Score: 0.6)
  6. `css` / `xpath` — Rank 6 (Score: 0.3)

### D. Network Recording, Ad Blocking & Security Auditing (`src/browser/network-recorder.ts`)
* **Third-Party Ad & Telemetry Blocker**: Intercepts and aborts ad networks (`googlesyndication`, `doubleclick`, `google-analytics`, `facebook`, `hotjar`) to stop endless DOM mutations.
* **API Scoping**: Excludes static assets (`.css`, `.js`, fonts, images) and CDN telemetry (`/cdn-cgi/`) to focus exclusively on business REST / XHR / Fetch mutations.
* **Security Auditor**: Checks OWASP response headers (CSP, HSTS, X-Content-Type-Options, X-Frame-Options, CORS wildcard). Automatically redacts authorization headers and cookies (`SPEC §10`).

### E. Test Suite Synthesis (`src/report/`)
* **Page Object Models (`pom-generator.ts`)**: Auto-generates TypeScript classes per state (`LoginPage.ts`, `DashboardPage.ts`) with typed locators and action methods (`fill()`, `click()`, `isLoaded()`).
* **Gherkin BDD Scenarios (`bdd-generator.ts`)**: Derives user journey scenarios from recorded state transitions.
* **API Test Generator (`api-generator.ts`)**: Generates Playwright API test specs (`request.get()`, `request.post()`) for all unique in-scope endpoints.
* **Portable Packager (`zip-builder.ts`)**: Packages the entire executable Playwright test suite into a standalone `.zip` archive without dependencies on external CLI tools.

---

## 4. Database Schema Summary (SQLite)

* `runs`: Crawl session metadata, base URL, target environment, status, execution duration.
* `pages`: Unique route templates (`/orders/{id}`).
* `states`: Distinct UI screens/modals, content hashes, screenshots, HTML/ARIA snapshots.
* `elements`: Interactive elements, ranked locators, accessibility names, validation attributes.
* `transitions`: Directed graph edges (from `state_A` ➔ `state_B` via action on `element_X`).
* `requests`: Raw HTTP traffic with timing, headers, status codes, and security audit flags.
* `endpoints`: Deduplicated REST API paths and HTTP method breakdown.
* `issues`: Captured console errors, HTTP 4xx/5xx failures, and page crashes.

---

## 5. Architectural Evaluation & Potential Improvements

| Aspect | Current Implementation | Considerations / Potential Improvements |
|---|---|---|
| **State Title Extraction** | Currently uses `page.title()`. Being upgraded to Hierarchical Title (Heading H1 ➔ Route-first fallback). | Excellent for readability. Could optionally incorporate `<meta property="og:title">` or breadcrumb markup if H1 is missing. |
| **BDD Scenario Generation** | Deterministic transition replay (`Given on State A, When click X, Then land on State B`). | Can be enhanced with **Scenario Outlines** for repeated groups (e.g. products) and **Form Validation Tri-State** (happy path, empty required, invalid format). |
| **Dynamic Form Inputs** | Uses pre-configured fallback strings / default signup configs. | Could leverage lightweight heuristic or LLM-driven input generation based on input field semantics (`placeholder`, `pattern`, `name`). |
| **Graph Scale / Visualization** | Native HTML5 Canvas with Pan/Zoom & Force Simulation. | Works smoothly up to 300+ states. For massive enterprise crawls (>1,000 states), sub-graph hierarchical clustering or module partitioning is recommended. |
| **Session & Auth Guard** | Supports Form login with session auto-detection, auto-discovery of inline signup, and `storageState` persistence. | For token-based SPAs using memory or `sessionStorage`, re-login heuristic handles token expiration. |

---

## 6. How to Run & Verify
```bash
# 1. Verification Quality Gate
npm run typecheck   # TypeScript check (0 errors)
npm run lint        # ESLint check (0 errors)
npm test            # 21 test files, 144 unit & integration tests

# 2. Start Visual Studio & Crawler Server
npm run dev -- serve --port 4050
# Open http://localhost:4050 in browser
```
