# AppMap — Review & Audit Log

---

## Audit 1: Demoblaze.com — Pre-Phase 9 (Run #2, Run #3)

### Run Summary
| Metric | Run #2 | Run #3 |
|--------|--------|--------|
| States | 4 (0 modals) | 3 (0 modals) |
| Transitions | 32 | 13 |
| Frontier Failed | 7/39 | 9/22 |
| Duration | ~6 min | ~4 min |

### Root Causes Identified
1. **Modal Murder Loop** — `detectOverlay()` on hidden Bootstrap modals (`display:none`) triggered false `overlay_opened`. Executor auto-dismissed instantly, preventing modal state registration.
2. **Element Ghosting** — Form fields inside hidden modals (login inputs, close buttons) were extracted as interactive elements from the base Home state, causing 16 failed frontier items when executor tried to click them.
3. **CSR Blindness (AJAX categories)** — Phones/Laptops/Monitors category clicks generated no distinct fingerprint; all collapsed to same Home state.
4. **Hydration Race Condition** — `networkidle` timeout was not waiting for `#tbodyid` product cards to fully AJAX-render.
5. **MPA Login Bias** — Auth form-login expected a traditional form at a login URL, not a navbar trigger → modal flow.
6. **Native Dialog Freeze** — `alert("Product added.")` from "Add to cart" froze the browser; no auto-accept handler was registered.

---

## Audit 2: Phase 9 P1-4 Empirical Validation (Run #4, 2026-10-25)

### Run Summary
| Metric | Run #4 (Post-Fix) | Expected | Delta |
|--------|------------------|----------|-------|
| States | 4 (0 modals) | ~12–15 | ❌ Under |
| Pages | 4 | ~6–8 | ❌ Under |
| Transitions | 50 | ~60–100 | ⚠️ Partial |
| Frontier Done | 50/55 | N/A | ✅ Good |
| Frontier Failed | 5 | 0 | ❌ Still failing |
| Modal States | 0 | 3–4 | ❌ Not captured |
| Sub-View States | 0 | 3 | ❌ Not captured |
| Native Dialogs | 0 observed | 1+ | ❌ Not recorded |
| UI Observations | 0 | 3+ | ❌ Not recorded |
| Issues | 0 | - | ✅ Clean |
| Duration | 6 min 21 sec | - | ✅ Stable |

### States Captured (Run #4)
| State | Kind | URL | Notes |
|-------|------|-----|-------|
| S29 | page | `https://demoblaze.com/` | Home Page (weak identity) |
| S30 | page | `https://demoblaze.com/index.html` | Index.Html Page (duplicate of S29) |
| S31 | page | `https://demoblaze.com/cart.html` | Cart page ✅ |
| S32 | page | `https://demoblaze.com/prod.html?idp_={id}` | Product detail ✅ Route-templated |

### Progress from Audit 1 → Audit 2
| Fix | Status | Evidence |
|-----|--------|----------|
| P9.1.1 Hidden modal false positive | ✅ Fixed | No overlay_opened loop |
| P9.1.3 Ghost elements from hidden modals | ⚠️ Partial | Still 5 failed login modal elements |
| P9.2.1 Dual-barrier stabilization | ✅ Working | Products fully loaded before extraction |
| P9.2.2 Query-param route templating | ✅ Working | `prod.html?idp_={id}` page created |
| P9.3.1 Category sub-view fingerprinting | ❌ NOT triggered | No Phones/Laptops/Monitors transitions at all |
| P9.4.1 Modal auth adapter | ⚠️ Not tested | No admin role configured with trigger |
| P9.4.2 Native dialog handler | ❌ NOT recorded | Add to cart returned `navigated`, 0 native_dialog rows |

---

## Root Cause Analysis — Phase 9 Residual Bugs

### Bug A: Modal not detected as `overlay_opened` → falls back to `inline_change`

**Symptom:** Clicking "Log in" or "Sign up" returns `outcome = 'inline_change'` instead of `'overlay_opened'`.

**Root Cause:** Bootstrap 3/4 modals use a CSS transition (fade animation, ~300ms). When `executor.ts` calls `detectOverlay()` immediately after `await targetLocator.click()`, the modal is still mid-animation — `.modal.show` class may not yet be applied, or `offsetWidth/offsetHeight` is still 0.

**Impact:** Modal is not registered as a new state → no modal BDD scenarios → modal elements not discovered.

**Fix Required:** Add explicit `page.waitForSelector('.modal.show, .modal.in, [role="dialog"]', { state: 'visible', timeout: 1000 })` before calling `detectOverlay()` when the click target is a known modal trigger (data-toggle, data-target, onclick with logIn/signIn).

---

### Bug B: Category clicks (Phones/Laptops/Monitors) never executed

**Symptom:** 0 transitions for "Phones", "Laptops", "Monitors" elements in Run #4.

**Root Cause:** Elements detected with `group_key = 'div.list-group.<a'`. The `repeated_group_sample: 1` logic samples only 1 item from each group. The `CATEGORIES` parent link was sampled and clicked (T249), but the individual category links (Phones, Laptops, Monitors) were deduplicated away as belonging to the same group.

**Impact:** 0 sub-view states for AJAX category filtering — the Phase 9.3 sub-view fingerprinting code is correct but never triggered.

**Fix Required:** Category/filter links must be treated as distinct interactive elements, not as a repeated group. Fix group detection in `groups.ts` to distinguish between structural repeats (product cards, table rows) vs semantic navigation controls (category filters). Category anchors inside `.list-group` should NOT be grouped together since each produces a distinct AJAX sub-view.

---

### Bug C: Native dialog from "Add to cart" NOT recorded in ui_observations

**Symptom:** T289 (`Add to cart` click) returns `outcome = 'navigated'` with `url_after = prod.html?idp_=1`. Zero `ui_observations` rows with `kind = 'native_dialog'`.

**Root Cause:** The global `page.on('dialog')` handler in `launcher.ts` auto-accepts dialogs but the per-action `dialogHandler` in `executor.ts` also registers `page.on('dialog')`. However, the `nativeDialogRef.current` may never be set if the global handler fires first and removes the event (since both listen on the same event).

**Secondary issue:** `outcome` should be `inline_change` or a new `toast_alert` outcome, not `navigated`, when the URL doesn't actually change after "Add to cart" (the page URL remains `prod.html?idp_=1`).

**Fix Required:**
1. Coordinate dialog capture: Global handler in `launcher.ts` should also write to a per-page `dialogLog` array that the executor can drain after action.
2. Outcome detection: `navigated` is incorrectly assigned because `page.url()` is still `prod.html?idp_=1` — same as `state.url_raw`. The check `page.url() === state.url_raw` then falls through to `inline_change` — but currently it seems `navigated` is being returned. Check the navigation guard.

---

### Bug D: S29 vs S30 duplicate (demoblaze.com/ vs demoblaze.com/index.html)

**Symptom:** `https://demoblaze.com/` and `https://demoblaze.com/index.html` produce two separate states (S29 and S30) despite being identical content.

**Root Cause:** URL normalizer treats `/` and `/index.html` as different route templates. Both states have the same DOM structure but different `url_raw`.

**Fix Required:** Canonical redirect detection — if two states have identical `contentHash` or extremely similar `fingerprint` structure hashes (diff < threshold), merge them as aliases. Alternatively, normalize `index.html` → `/` in `url-normalizer.ts`.

---

### Bug E: Failed frontier items from login modal elements

**Symptom:** 5 failed frontier items — `input#loginusername`, `input#loginpassword`, "Close" button (×2), "Log in" button — all fail with "Element could not be located on the page during execution."

**Root Cause:** These elements exist inside the login modal which is closed when the crawler tries to interact with them from state S29 (Home). The `isInsideHiddenModal` check in `elements.ts` may not be filtering them out because the modal may briefly be in `.show` state when extracted.

**Fix Required:** The element ghosting fix (P9.1.3) is implemented in `elements.ts` but the timing issue means the modal shows just long enough for extraction but closes before execution. Need to add a check in executor's `returnToState` that if an element's `element_key` contains modal-context, restore the modal first.

---

## Summary of Remaining Issues for Phase 9 Priority 5+

| Priority | Issue | Severity | Root Cause |
|----------|-------|----------|------------|
| **P9.5.A** | Modal detection timing (CSS animation delay) | 🔴 Critical | Bootstrap modal fade ~300ms not awaited |
| **P9.5.B** | Category link group deduplication | 🔴 Critical | `repeated_group_sample` collapses category nav |
| **P9.5.C** | Native dialog not recorded | 🟡 Medium | Global vs per-action handler race |
| **P9.5.D** | index.html vs / duplicate states | 🟡 Medium | No canonical URL merge |
| **P9.5.E** | Modal element frontier failures | 🟡 Medium | Timing-based ghost extraction |

---

## Ideal Demoblaze Coverage (Target for Full Fix)

Based on manual inspection of demoblaze.com:

| Component | Expected States | Current |
|-----------|-----------------|---------|
| Home (`/`) | 1 | ✅ 1 |
| Home [Category: Phones] | 1 | ❌ 0 |
| Home [Category: Laptops] | 1 | ❌ 0 |
| Home [Category: Monitors] | 1 | ❌ 0 |
| Product Detail (`/prod.html?idp_={id}`) | 1 | ✅ 1 |
| Cart (`/cart.html`) | 1 | ✅ 1 |
| Login Modal | 1 | ❌ 0 |
| Sign Up Modal | 1 | ❌ 0 |
| Contact Modal | 1 | ❌ 0 |
| About Us Modal | 1 | ❌ 0 |
| **TOTAL** | **10+** | **4** |

**Capture rate: 40%** (up from 40% pre-fix, structural fixes are working but timing issues prevent modal/category capture)


---

## Audit 3: Universalitas Crawler — Evaluasi & Next Targets (2026-10-26)

### Kelebihan yang Sudah Proven
| Kapabilitas | Status | Verified Di |
|---|---|---|
| SSR/MPA standard pages | ✅ | AutomationExercise |
| Static asset & CDN filtering | ✅ | AutomationExercise |
| Product catalog group dedup | ✅ | AutomationExercise |
| Query-param URL templating | ✅ | Demoblaze (idp_={id}) |
| Form synthesis (email/pass/tel) | ✅ | AutomationExercise |
| Dual-barrier DOM hydration | ✅ | Demoblaze |
| Locator strategy ranking | ✅ | Both |
| BDD Scenario + Gherkin | ✅ | Both |

### Kelemahan yang Akan Bermasalah
| Skenario | Gap | Mitigasi |
|---|---|---|
| Bootstrap/Material CSS modal | Bug #A — timing | P9.5.A fix |
| AJAX filter/category nav | Bug #B — dedup | P9.5.B fix |
| Native browser dialog | Bug #C — race | P9.5.C fix |
| SPA hash routing (`/#/page`) | Partial — `hash_routing: true` | Tested basic |
| Infinite scroll (lazy pagination) | ❌ Tidak ada scroll trigger | Future P10 |
| Shadow DOM / Web Components | ❌ `querySelector` tidak menembus | Future P10 |
| Cookie consent / GDPR banner | ⚠️ Mungkin block klik | P9.5 partially |
| Multi-step checkout/wizard | ❌ Trail replay belum ada | P9.6.1 |
| Custom dropdown (combobox) | ❌ Composite action belum ada | P9.6.2 |
| JWT token refresh mid-crawl | ⚠️ Session expiry detected, tapi tidak auto-refresh | Session guard |

### Next Test Targets (Setelah P9.5 Fixed)

| Tier | Target | Fokus Utama |
|---|---|---|
| A | demoblaze.com (re-run) | Benchmark — modal + category ≥ 10 states |
| A | the-internet.herokuapp.com | Alert/confirm, basic auth, file upload, frames |
| B | saucedemo.com | React SPA, product sort/filter, cart state |
| B | juice-shop.herokuapp.com | OWASP security, XSS vectors, auth bypass |
| B | parabank.parasoft.com | Banking form-heavy, session-aware |
| C | trytestingthis.com | Shadow DOM, custom UI components |
