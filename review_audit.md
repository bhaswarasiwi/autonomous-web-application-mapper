# AppMap — Technical Audit & Improvement Plan (Run #2 & Run #3)

> **Dokumen Audit & Pelan Perbaikan Komprehensif**  
> **Target:** https://automationexercise.com/  
> **Terakhir Diperbarui:** 24 Oktober 2026 (Pasca Run #3 "Full Crawler")  
> **Perspektif Audit:** QA Lead · Principal Software Engineer · System & Data Auditor  

---

## 1. Executive Summary: Run #2 vs Run #3

| Metrik Evaluasi | Run #2 ("Test #1") | Run #3 ("Full Crawler") | Perubahan / Evaluasi |
|---|:---:|:---:|---|
| **Waktu Eksekusi** | 6 menit (00:47 → 00:53) | 25 menit (01:31 → 01:56) | Eksplorasi 4.1× lebih lama |
| **Stop Reason** | `max_states_reached` (10) | `completed` (natural finish) | Berhasil menuntaskan antrean |
| **States Ditemukan** | 10 state | **19 state** | +90% cakupan state |
| **Transisi Terekam** | 20 transisi (hanya dari S19) | **102 transisi** (dari 9 halaman) | +410% kedalaman interaksi |
| **Halaman Terjelajah** | 9 route template | 10 route template | Mencapai `/product_details` |
| **Locator Counter Sanitization** | Gagal (`(6)\nPOLO`) | **100% Bersih (`POLO`)** | ✅ Masalah locator teratasi |
| **Endpoint Origin Duplication** | Duplikat (`https://...https://...`) | **100% Bersih (Path Relatif)** | ✅ Masalah endpoint teratasi |
| **Frontier Items Failed** | 0 item tercatat | **104 item failed** | ⚠️ Anomali kritis baru |
| **Aksi Form (`fill`)** | 0 aksi | 0 aksi (28 kali crash DB) | 🔴 Blocker kritis |
| **Skor Kelayakan BDD** | **3/10 (Belum Layak)** | **5/10 (Parsial / Belum Layak)** | Butuh perbaikan Tier 1 & 2 |

---

## 2. Pemetaan Masalah Pasca Run #3 (Problem Mapping)

Berdasarkan analisis log, database SQLite, dan Gherkin output dari Run #3, berikut pemetaan 8 masalah utama:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                              PETA MASALAH RUN #3                                       │
├────────────────────────────────┬───────────────────────────┬───────────────────────────┤
│ Domain / Area                  │ Problem Signature         │ Dampak Utama              │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 1. Database Schema             │ CHECK constraint failed   │ 28 form fill crash,       │
│    (Database Blocker)          │ action IN ('click', ...)  │ 0 alur bisnis login/order │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 2. URL Normalization           │ Pathname teracuni literal │ Navigasi 404 pada detail, │
│    (State Restoration)         │ '{param}' di url_raw      │ S45 dead island           │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 3. State Restoration           │ GET /signup redirect      │ 15 field form hilang saat │
│    (Stateless POST Trap)       │ ke /login (no session)    │ dieksekusi di State 30    │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 4. DOM Fingerprint             │ Variasi jumlah kartu      │ 9 state kembar untuk satu │
│    (Graph Over-fragmentation)  │ produk beda per brand     │ template brand_products   │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 5. Dynamic DOM Dependency      │ Accordion tertutup saat   │ 75 frontier gagal dengan  │
│    (Transient Elements)        │ page reload di Home       │ "Element not located"     │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 6. Playwright Form Engine      │ input[type="file"]        │ Crash pada form submit    │
│    (Input Type Mismatch)       │ di-fill alih-alih upload  │ di Contact Us             │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 7. BDD Semantic & Value        │ 37 klik accordion dok     │ 36% skenario Gherkin      │
│    (Scenario Quality)          │ di test_cases & api_list  │ hanya uji Bootstrap teks  │
├────────────────────────────────┼───────────────────────────┼───────────────────────────┤
│ 8. Review Gate Persistence     │ scenario_key bernilai     │ Review gate status tidak  │
│    (Data Continuity)           │ NULL di DB transitions    │ persisten antar sesi      │
└────────────────────────────────┴───────────────────────────┴───────────────────────────┘
```

---

## 3. Detail Bedah Masalah Kritis

### P1. SQLite CHECK Constraint Memblokir Aksi `fill` (Database Blocker)
* **Lokasi:** `src/store/migrations/001_init.sql` (tabel `transitions`).
* **Bukti Empiris:**
  `Error: CHECK constraint failed: action IN ('click','goto','hover','none')` (28 kali).
* **Mekanisme:** Crawler merencanakan `action = 'fill'` untuk mengisi input (email, password, search, subject, message). Saat `createTransition()` dipanggil, SQLite menolak record karena enum constraint di DDL tabel hanya mengizinkan `click`, `goto`, `hover`, dan `none`.
* **Dampak:** Seluruh input form di situs **gagal diisi dan gagal disubmit**. Tidak ada alur login valid, registrasi, kontak, maupun search yang terbentuk.

### P2. Racun Literal `{param}` pada `url_raw` (Broken Restoration)
* **Lokasi:** `src/scope/url-normalizer.ts:67`.
* **Bukti Empiris:**
  `states.url_raw` pada State 45 tersimpan sebagai:
  `https://automationexercise.com/product_details/{param}`
  Di tabel `endpoints` tercatat:
  `GET https://automationexercise.com /product_details/%7Bparam%7D (7 hits, Status: 404)`
* **Mekanisme:** Fungsi `normalizeUrl()` memutasi variabel `pathname` in-place menjadi `/{param}`. Kolom `raw_redacted` (yang disimpan sebagai `url_raw` untuk navigasi balik) ikut memuat string literal `{param}`. Ketika crawler me-reload halaman detail produk, browser diarahkan ke URL 404, menyebabkan 7 aksi di halaman produk gagal total.

### P3. Over-Fragmentasi Graph Brand (9 State untuk 1 Template)
* **Lokasi:** `src/state/fingerprint.ts`.
* **Bukti Empiris:** Ditemukan 9 state berbeda untuk `/brand_products/{param}` (S37, S38, S39, S40, S41, S42, S43, S44, S47).
* **Mekanisme:** `computeStateFingerprint()` menghitung tag HTML di container produk. Karena katalog Polo berisi 6 produk, H&M berisi 5, dan Mast & Harbour berisi 3, struktur DOM tree memiliki jumlah node yang berbeda. Ini menghasilkan 9 fingerprint unik meskipun halaman dan fungsinya identik.

### P4. Jebakan Stateless `/signup` (Prerequisite POST Requirement)
* **Lokasi:** `src/explore/restore.ts` & `src/explore/discover.ts`.
* **Bukti Empiris:** 15 item frontier di State 30 gagal dengan error `Element could not be located`.
* **Mekanisme:** Halaman `/signup` tidak bisa dibuka langsung via GET URL. Aplikasi target memerlukan data sesi dari step 1 (`POST /signup` dari halaman login). Navigasi langsung membuat server me-redirect browser kembali ke `/login`, sehingga elemen pendaftaran tidak pernah ditemukan.

### P5. Dependency Elemen Accordion yang Tertutup (Transient Visibility)
* **Lokasi:** `src/explore/discover.ts` & `src/explore/restore.ts`.
* **Bukti Empiris:** 6 sub-link kategori (`a:dress`, `a:tops`, `a:saree`, dll.) berstatus `failed`.
* **Mekanisme:** Elemen ini diekstrak saat accordion dibuka (`inline_revealed`). Ketika giliran aksi dieksekusi di antrean BFS, browser membuka ulang beranda via `page.goto('/')` di mana accordion dalam keadaan default tertutup (`collapse`). Elemen berada di DOM namun tersembunyi, sehingga Playwright gagal melakukan interaksi.

### P6. Playwright Crash pada `<input type="file">`
* **Lokasi:** `src/explore/executor.ts:65`.
* **Bukti Empiris:**
  `Error: locator.fill: Error: Input of type "file" cannot be filled`
* **Mekanisme:** Planner memperlakukan input file sebagai text input biasa dan memanggil `.fill()`. Playwright menolak aksi `.fill()` pada elemen input file.

### P7. `scenario_key` Tidak Tersimpan di Database
* **Lokasi:** `src/report/noding.ts` & `src/explore/executor.ts`.
* **Bukti Empiris:** `SELECT scenario_key FROM transitions` menghasilkan `NULL` pada 100% baris.
* **Mekanisme:** Scenario key hanya dihitung pada tahap ekspor laporan (`buildScenarioKey`), tidak pernah di-persist ke tabel `transitions.scenario_key`. Ini merusak sinkronisasi review status (`approved`, `has_changed`) antar-run.

---

## 4. Urutan Prioritas Rencana Perbaikan (Improvement Plan)

Untuk mentransformasikan AppMap dari level *smoke tester* menjadi *robust behavioral test engine*, perbaikan dibagi ke dalam 3 tier berurutan:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        ROADMAP PERBAIKAN                               │
├────────────────────────────────────────────────────────────────────────┤
│ TIER 1: CRITICAL BUG FIXES & ENGINE UNBLOCKERS                         │
│ • Patch DB Check Constraint: allow 'fill' action in SQLite & migrate   │
│ • Fix url_raw Parameter Poisoning in url-normalizer.ts                 │
│ • Fix input[type="file"] handling in planner & executor                │
│ • Persist scenario_key to transitions table on crawl (post-discover)   │
├────────────────────────────────────────────────────────────────────────┤
│ TIER 2: TOPOLOGY HARMONIZATION & ROBUST RESTORATION                    │
│ • Brand Grid Normalization in DOM Fingerprinting                       │
│ • State Restoration Pre-action Hook (Auto-expand Accordion in executor)│
│ • Documentation Accordion Sampling Throttling                          │
│ • Session-Aware State Restoration for /signup (Resolve P4 POST Trap)   │
├────────────────────────────────────────────────────────────────────────┤
│ TIER 3: BUSINESS FLOW COMPILATION & HIGH-VALUE BDD                     │
│ • Multi-Step Business Scenario Compiler (Macro Integration)            │
│ • Content & Heading Assertions in BDD Generator                        │
│ • Review Gate State Sync across CLI & UI                               │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 5. Rincian Teknis Implementasi Per Tier

### 🎯 Tier 1: Critical Bug Fixes & Engine Unblockers (Prioritas Tertinggi)

#### 1.1 Patch DB Check Constraint untuk Aksi `fill`
* **File:** `src/store/migrations/001_init.sql` & `src/store/db.ts`
* **Tindakan:**
  Ubah constraint tabel `transitions`:
  ```sql
  CHECK (action IN ('click','goto','hover','none','fill'))
  ```
  Sediakan migrasi aman di `db.ts` untuk database yang sudah berjalan tanpa perlu menghapus file SQLite.

#### 1.2 Perbaiki Parameter Poisoning pada `url_raw`
* **File:** `src/scope/url-normalizer.ts`
* **Tindakan:**
  Jangan memutasi variabel `pathname` asli. Pisahkan secara tegas:
  - `pathname`: Tetap memuat path aktual (`/product_details/1`).
  - `route_template`: Memuat path berpola (`/product_details/{param}`).
  - `raw_redacted`: Dibangun dari `origin + pathname + redactedSearch`.
  Dengan ini, `states.url_raw` akan selalu valid dan tidak menembak 404 saat direstorasi.

#### 1.3 Penanganan Khusus Input Tipe File
* **File:** `src/explore/planner.ts` & `src/explore/executor.ts`
* **Tindakan:**
  Pada `planner.ts`, tandai input dengan `input_type === 'file'`. Di `executor.ts`, lewati aksi `.fill()` atau panggil `setInputFiles()` dengan dummy fixture file temporer.

#### 1.4 Persistensi `scenario_key` ke Database
* **File:** `src/explore/executor.ts` & `src/report/noding.ts`
* **Tindakan:**
  Hitung dan simpan `scenario_key` secara tepat di `executor.ts` segera setelah `targetStateId` berhasil ditentukan dari `discoverState()`, lalu panggil `updateTransition()` agar data scenario key dan review gate tersimpan persisten ke SQLite tanpa race condition.

---

### 🎯 Tier 2: Topology Harmonization & Robust Restoration

#### 2.1 Normalisasi Kartu Produk pada Fingerprint DOM
* **File:** `src/state/fingerprint.ts`
* **Tindakan:**
  Di fungsi `getStructure()`, deteksi kontainer kartu produk (`.features_items .col-sm-4`, `.product-image-wrapper`). Ganti daftar berulang tersebut menjadi satu representasi kanonikal tunggal (`product_card_list`), sehingga jumlah produk yang berbeda (6 vs 5 vs 3) menghasilkan fingerprint yang sama. Seluruh 9 state brand akan runtuh secara harmonis menjadi **1 state representatif**.

#### 2.2 Pre-Interaction Hook untuk Elemen Accordion (`inline_revealed`)
* **File:** `src/explore/executor.ts`
* **Tindakan:**
  Ketika elemen target hendak dieksekusi di `executor.ts`, jika elemen berstatus `note: inline_revealed` atau berada di dalam ancestor container yang sedang collapsed (`.collapse:not(.in)`), lakukan auto-expand pada parent accordion toggle sebelum memanggil `.click()`.

#### 2.3 Throttling Accordion Dokumentasi Statis
* **File:** `src/extract/groups.ts`
* **Tindakan:**
  Kelompokkan accordion pada `/test_cases` dan `/api_list` sebagai `doc.accordion`. Dengan `repeated_group_sample: 1`, crawler hanya akan mengekstrak 1 sampel dokumentasi, menghemat 35+ aksi untuk dialokasikan ke alur bisnis transaksi.

#### 2.4 Session-Aware State Restoration untuk `/signup` (Resolve P4)
* **File:** `src/explore/restore.ts` & `src/explore/discover.ts`
* **Tindakan:**
  Identifikasi halaman stateless POST trap seperti `/signup` (di mana direct GET selalu redirect ke `/login`). Atur `url_restorable: 0` dan rekam sequence replay dari halaman `/login` (isi form pendaftaran awal step-1) ke dalam `restore_json`, sehingga browser dapat kembali ke form pendaftaran lengkap tanpa terlempar kembali ke `/login`.

---

### 🎯 Tier 3: Business Flow Compilation & High-Value BDD

#### 3.1 Multi-Step Flow Synthesis
* **File:** `src/report/macro-compiler.ts` & `src/report/bdd-generator.ts`
* **Tindakan:**
  Kompilasi rantai transisi yang berhasil dieksekusi menjadi skenario multi-step:
  - *Register & Verification Flow* (TC1)
  - *Login, Cart & Checkout Flow* (TC14/15/16)
  - *Search & Verify Results Flow* (TC9)

#### 3.2 Asersi Konten & Heading (Content Oracle)
* **File:** `src/report/bdd-generator.ts`
* **Tindakan:**
  Tambahkan step asersi konten di samping asersi URL:
  `Then the heading "ALL PRODUCTS" should be visible`
  `And the product list should contain items`

---

## 6. Target Metrik Pasca Perbaikan

Setelah perbaikan Tier 1 & Tier 2 diterapkan:
* **Frontier Failures:** Turun dari **104 menjadi < 5**.
* **Form Submissions:** Berhasil mengeksekusi minimal **10+ alur `fill`**.
* **State Brand Products:** Runtuh dari **9 state menjadi 1 state**.
* **Coverage Detail Produk (S45):** 100% pulih dari error 404 dan memiliki transisi keluar (Add to Cart, Quantity, Review).
* **Nilai BDD:** Berisi skenario validasi bisnis nyata, bukan sekadar klik tautan statis.

---

## 7. Evaluasi Pasca Run #4 & Rencana Tindak Lanjut

### 7.1 Hasil Empiris Run #4 ("Restest Crawler P2")
* **Aksi `fill` Form:** 33 aksi sukses dieksekusi (unblocked 100%).
* **Transisi:** Meningkat dari 102 menjadi 170 transisi.
* **Frontier Selesai:** 169 item sukses.
* **Cakupan Route:** 11 route template penuh terpetakan (Products, Product Details, Category Products, Cart, Login, Signup, Contact Us).

### 7.2 Catatan Kritis Sisa & Rekomendasi
1. **Modal Auto-Dismiss:** `#cartModal` ("Added to cart") memblokir klik background Playwright (`intercepts pointer events`). Perlu auto-dismiss setelah tercatat.
2. **Regex Type Number:** Regex `/q/i` mencocokkan kata `quantity` sehingga terisi string `"shirt"`. Perlu diprioritaskan tipe `number`.
3. **Stateless Signup Replay:** Menambahkan `waitForURL('**/signup')` untuk mencegah race condition restorasi.
4. **BDD Scenario Outline:** Menyatukan skenario berulang (misal klik brand) ke dalam format Data-Driven Gherkin (`Scenario Outline` + `Examples:` table).
5. **Kesiapan AI Loop (Phase 8):** Fondasi topologi dan interaksi form sudah matang untuk diserahkan ke Option C (File-Based AI Prompt Synthesizer).

---

## 8. Audit Ekosistem SPA & Dynamic Web: Studi Kasus Demoblaze.com

> **Target Evaluasi:** https://demoblaze.com/  
> **Tanggal Audit:** 25 Oktober 2026  
> **Karakter Arsitektur Target:** Single Page Application (SPA / CSR) berbasis jQuery, Bootstrap 4, dan REST API backend (`https://api.demoblaze.com/`).

### 8.1 Evaluasi Empiris: Hasil Riil vs Ekspektasi Ideal

Berdasarkan investigasi data SQLite pada Run #2 (`Demoblaze`) dan Run #3 (`Demo blaze test`):

| Metrik Evaluasi | Hasil Riil AppMap (Run #2 & #3) | Ekspektasi Ideal Senior QA / Security | Kesenjangan (Gap Analysis) |
|---|:---:|:---:|---|
| **Total States Tertangkap** | **4 States** (`/`, `/index.html`, `/cart.html`, `/prod.html`) | **12 – 15 States Semantik** | **-70% Data Loss** (Modal dan Sub-kategori hilang total) |
| **Total Transisi / Skenario** | **32 Transisi** (Mayoritas noisy duplicate) | **25 – 40 Skenario BDD Terstruktur** | Rendah: 25 klik produk repetitif ke state yang sama |
| **Modal / Dialog States** | **0 State Modal** | **5 State Modal** (Contact, About, Login, Signup, Order) | **100% Modal Gagal Tertangkap** sebagai state |
| **AJAX Category States** | **0 State** (Phones, Laptops, Monitors dianggap 1 state) | **3 State Semantik** (Katalog terfilter kategori) | Buta mutasi DOM dinamis (CSR Blindness) |
| **Checkout & Order Flow** | **0 Skenario** | **1 End-to-End Journey** (Cart ➔ Order Modal ➔ SweetAlert) | Alur transaksi e-commerce terputus total |
| **Frontier Items Failed** | **16 Elemen Failed** (Error: `Could not be located`) | **0 Failed Action** | Elemen di dalam modal diklik saat modal tertutup |
| **Autentikasi (Admin/User)** | **FAILED** (`AuthError: Cannot locate email`) | **SUCCESS** via Bootstrap Modal `#logInModal` | Crawler mengira login adalah URL `/login` (bias MPA) |

---

### 8.2 Analisis Mendalam: 5 Titik Kritis Cacat Arsitektur

#### 1. False-Positive Dialog Detection & "The Modal Murder Loop"
* **Lokasi:** `src/observe/overlays.ts:18` & `src/explore/executor.ts:282`
* **Mekanisme Cacat:**
  `detectOverlay()` memanggil `document.querySelectorAll('[role="dialog"]')` tanpa memverifikasi apakah elemen tersebut terlihat (`offsetWidth > 0`, `display !== 'none'`).
  Pada Bootstrap (termasuk Demoblaze), semua modal (`#exampleModal`, `#signInModal`, `#logInModal`, `#videoModal`, `#orderModal`) sudah ada di dalam DOM HTML sejak awal dengan `display: none`.
* **Dampak:**
  1. `detectOverlay()` mengklaim ada overlay terbuka pada **setiap aksi dan setiap halaman**.
  2. Seluruh 32 transisi dicap sebagai `outcome: 'overlay_opened'`.
  3. Hook auto-dismiss di `executor.ts` langsung mengeksekusi `m.style.display = 'none'` untuk menutup modal. Ketika tombol "Log in" atau "Contact" benar-benar diklik, modal yang baru muncul **langsung dibunuh dan ditutup paksa** sebelum crawler sempat mengekstrak isian di dalamnya.

#### 2. Element Ghosting (Ekstraksi Elemen Tersembunyi)
* **Lokasi:** `src/extract/elements.ts` & `src/explore/discover.ts`
* **Mekanisme Cacat:** Input di dalam modal tersembunyi (`#loginusername`, `#loginpassword`, `button:send message`) terambil saat inisialisasi Home Page dan dimasukkan ke antrean `frontier` milik State Home Page.
* **Dampak:** Ketika antrean giliran dieksekusi dari Home Page (di mana modal dalam kondisi tertutup), Playwright gagal menemukan elemen, menghasilkan 16 issue failed: `"Element could not be located on the page during execution"`.

#### 3. Buta Terhadap State Semantik AJAX / Client-Side Routing
* **Lokasi:** `src/state/fingerprint.ts` & `src/scope/url-normalizer.ts`
* **Mekanisme Cacat:** Kategori produk (`Phones`, `Laptops`, `Monitors`) di Demoblaze menggunakan `href="#"` dengan event `onclick="byCat('phone')"`. Saat diklik, AJAX memperbarui kartu di `#tbodyid` tanpa mengubah URL. Karena struktur tag HTML katalog tetap sama (`col-lg-4 card`), fingerprint menganggap state tidak berubah sama sekali (`S22 ➔ S22 self-loop`).
* **Dampak:** Skenario filter kategori produk hilang total dari graph.

#### 4. Race Condition "Hydration / Async Fetch"
* **Lokasi:** `src/explore/restore.ts` & `src/browser/stability.ts`
* **Mekanisme Cacat:** Demoblaze menyajikan container kosong `<div id="tbodyid"></div>` pada load awal; produk baru diisi oleh response AJAX dari `api.demoblaze.com`. Saat `networkidle` timeout, crawler mundur ke `domcontentloaded` dan langsung mengekstrak elemen ketika produk belum dirender (Run 3 menangkap 0 produk).
* **Dampak:** Hasil crawling menjadi non-deterministik dan fluktuatif antar-run.

#### 5. Bias Form Login MPA vs SPA Modal Login
* **Lokasi:** `src/auth/form-login.ts`
* **Mekanisme Cacat:** Modul login mengasumsikan pola MPA: mengunjungi URL form login (misal `/login`) dan mencari input email. Di Demoblaze, login adalah interaksi modal SPA: klik tombol navbar `#login2` ➔ tunggu `#logInModal` ➔ isi `#loginusername` & `#loginpassword` ➔ submit.
* **Dampak:** Muncul `AuthError: Cannot locate email/username field on login page`.

---

### 8.3 Katalog Edge Cases Web Modern & Rencana Mitigasi Universal

Selain AJAX rendering dan modal tersembunyi, riset sistem mengidentifikasi 10 arsitektur web modern yang wajib dimitigasi agar AppMap menjadi engine pemetaan universal kelas AI:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                   KATALOG EDGE CASES ARSITEKTUR WEB MODERN                             │
├────┬─────────────────────────────┬────────────────────────────────┬────────────────────┤
│ No │ Tipe Arsitektur Web         │ Resiko Kegagalan Crawler       │ Solusi Ideal       │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 1  │ Multi-Step Wizard           │ Step 3 tidak punya URL direct; │ Shortest-Path      │
│    │ (Checkout, Onboarding, KYC) │ reload 302 kembali ke Step 1   │ Replay Trail       │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 2  │ Virtualized Lists           │ Elemen di luar viewport di-    │ Scroll Budget +    │
│    │ (react-window, Infinite)    │ unmount dari DOM (detached)    │ Virtual Detector   │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 3  │ Shadow DOM / Web Components │ querySelector biasa tidak bisa │ Playwright Native  │
│    │ (Lit, Micro-frontends)      │ menembus shadowRoot            │ Pierce Selectors   │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 4  │ Custom Combobox / Radix UI  │ Opsi pilihan belum ada di DOM  │ Composite Action   │
│    │ (Headless Dropdowns)        │ sebelum trigger diklik         │ (Click-Wait-Select)│
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 5  │ Native Browser Dialogs      │ alert(), confirm(), prompt()   │ Global Page Dialog │
│    │ (Demoblaze alert added)     │ membekukan (freeze) browser    │ Listener (Auto-OK) │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 6  │ Multi-Tab & OAuth SSO       │ target="_blank" buka tab baru; │ Context Page Event │
│    │ (Google Login, Stripe Host) │ crawler tersesat keluar scope  │ Guard + Auto-Close │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 7  │ Dependent Form Validation   │ Tombol Submit disabled sampai  │ Smart Form Unit    │
│    │ (Client-side regex/rules)   │ seluruh required input valid   │ Sequencing         │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 8  │ Realtime WebSocket Noise    │ Counter lonceng / live ticker  │ Dynamic Attribute  │
│    │ (Live updates / Timestamp)  │ memicu State Explosion palsu   │ Masking            │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 9  │ File Downloads / Blob URL   │ Klik picu download, bukan DOM  │ Page Download      │
│    │ (Export CSV, Invoice PDF)   │ change; crawler timeout        │ Listener & Cancel  │
├────┼─────────────────────────────┼────────────────────────────────┼────────────────────┤
│ 10 │ WAF Rate-Limit & Bot Traps  │ Crawl terlalu cepat memicu IP  │ Human Pacing &     │
│    │ (Cloudflare, PerimeterX)    │ ban (HTTP 429) / CAPTCHA loop  │ Challenge Handler  │
└────┴─────────────────────────────┴────────────────────────────────┴────────────────────┘
```

---

### 8.4 Matriks Dampak: QA Automation vs Security Testing

| Kategori Edge Case | Dampak pada QA Automation (Playwright/BDD) | Dampak pada Security Testing (AppSec) |
| :--- | :--- | :--- |
| **Multi-Step Wizard** | Test runner gagal di Step 2; alur checkout transaksi 0% | Melewatkan celah **IDOR / Parameter Tampering** pada endpoint payment |
| **Shadow DOM / Modals** | Input login/registrasi tidak ditemukan; script flakiness | Melewatkan field injection (**XSS, SQLi**) pada form modal |
| **Custom Combobox** | Form tidak bisa disubmit; skenario BDD terputus | Melewatkan validasi tipe data terlarang pada API payload |
| **Realtime Noise** | Skenario BDD rapuh karena selector drift akibat counter | Muncul false-positive security report karena duplikasi state |
| **Multi-Tab / OAuth** | Test runner kehilangan fokus window dan hang | Melewatkan celah **Open Redirect** atau **OAuth Hijacking** |

