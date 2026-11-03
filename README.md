# AppMap — Web Application Mapper

> **Autonomous Web Application Exploration, State Graph Mapping & E2E Test Synthesizer**
>
> AppMap adalah **CLI tool canggih** berbasis browser automation (Playwright + Node.js 24) yang secara otomatis menjelajahi dan memetakan web application. Tool ini menemukan setiap halaman yang bisa diakses, elemen interaktif, transisi state, API endpoint, dan perilaku access control — serta secara otomatis menghasilkan **Playwright Page Object Model (POM)**, skenario **Gherkin BDD Feature**, dan **API Test Suites** tanpa perlu menulis script manual.

---

## ⚡ Panduan Instalasi & Setup Cepat (Mulai Dari Sini)

Ikuti langkah-langkah berikut untuk menginstall dan menjalankan AppMap di komputer lokal Anda:

### 1. Persyaratan Sistem

| Kebutuhan | Versi Minimal | Keterangan |
|---|---|---|
| **Node.js** | **≥ 24.0.0** | **Wajib**. Menggunakan modul SQLite bawaan Node (`node:sqlite`) tanpa native build tools eksternal. |
| **npm** | ≥ 10.0.0 | Paket manager bawaan Node.js |
| **Git** | Versi terbaru | Untuk version control dan clone repository |
| **OS** | Windows / Linux / macOS | Didukung penuh (Cross-platform) |

> [!IMPORTANT]
> Pastikan Node.js versi 24 sudah terpasang. Cek di terminal dengan `node -v`. Jika masih versi di bawah 24, perbarui Node.js terlebih dahulu melalui [nodejs.org](https://nodejs.org/).

---

### 2. Langkah Instalasi Step-by-Step

Jalankan perintah berikut di terminal (PowerShell / Command Prompt / Bash):

#### Langkah 1: Clone Repository & Masuk ke Direktori
```bash
git clone https://github.com/<username>/<repo-name>.git
cd "Graph Mapping"
```

#### Langkah 2: Install Dependensi Node.js
Install semua dependensi project yang terdaftar di `package.json`:
```bash
npm install
```

#### Langkah 3: Install Browser Playwright Chromium
AppMap menggunakan browser headless Chromium untuk crawling otomatis:
```bash
npx playwright install chromium
```
*(Khusus pengguna Linux: jika membutuhkan library sistem tambahan, jalankan `npx playwright install-deps chromium`).*

#### Langkah 4: Setup Environment Variables (`.env`)
Buat file konfigurasi `.env` dari template yang telah disediakan:
```bash
# Windows (PowerShell):
Copy-Item .env.example .env

# Windows (CMD):
copy .env.example .env

# Linux / macOS (Bash):
cp .env.example .env
```
Buka file `.env` dengan text editor dan sesuaikan kredensial login (email/password) dan data automation profil untuk target aplikasi web Anda.

#### Langkah 5: Setup Konfigurasi Target (`appmap.config.yaml`)
Inisialisasi file konfigurasi awal target (jika belum ada):
```bash
npm run dev -- init
```
Sesuaikan parameter target pada `appmap.config.yaml`:
- `target.base_url`: URL root web app (contoh: `https://demoblaze.com/` atau `https://your-app.com`)
- `target.allowed_origins`: Daftar origin domain yang boleh dijelajahi
- `roles`: Role pengujian (guest, admin, dll.) beserta URL dan kredensial login
- `limits`: Batasan eksplorasi (`max_states`, `max_depth`, `max_run_minutes`)

#### Langkah 6: Verifikasi Kesiapan Sistem (Preflight Doctor)
Jalankan preflight check untuk memastikan konfigurasi, env vars, Playwright Chromium, dan konektivitas ke web target sudah valid:
```bash
npm run dev -- doctor
```
Output yang diharapkan:
```text
AppMap Doctor
──────────────────────────────────────────────────
  ✓ Config: Loaded from appmap.config.yaml
  ✓ Env vars (admin): APPMAP_ADMIN_EMAIL, APPMAP_ADMIN_PASSWORD present
  ✓ Playwright Chromium: Installed and launches OK
  ✓ Connectivity: https://your-target.com/ → HTTP 200

All checks passed ✓
```

#### Langkah 7: Verifikasi Test Suite (Opsional)
Jalankan seluruh automated unit & integration test untuk memastikan seluruh engine berjalan 100%:
```bash
npm run typecheck    # Pastikan 0 errors TypeScript
npm test             # 224 tests passing across 29 test suites
```

---

### 3. Quickstart: Menjalankan Crawl Pertama Kali

Setelah instalasi selesai, Anda dapat langsung mulai menjelajahi aplikasi web:

```bash
# 1. Mulai proses crawling otomatis
npm run dev -- run

# 2. Buka Visual Studio Interaktif di browser (Canvas Graph 60 FPS + BDD Matrix)
npm run dev -- serve
# Otomatis membuka http://localhost:4050/

# 3. Export hasil crawl menjadi Playwright Test Suite mandiri (POM + BDD + API tests)
npm run dev -- export --format pom --out ./playwright-suite

# 4. Atau export standalone report HTML portabel
npm run dev -- export --format html --out report.html
```

---

## Cara Kerja

```
┌─────────────┐     YAML Config     ┌──────────────┐
│  CLI (run)  │ ──────────────────► │  Config Load │
└─────┬───────┘                     └──────┬───────┘
      │                                    │ validated AppConfig
      ▼                                    ▼
┌─────────────┐   opens page    ┌───────────────────┐
│   Browser   │ ◄─────────────  │ Playwright Launcher│
│  Chromium   │                 │  + Auth Strategy   │
└─────┬───────┘                 └───────────────────┘
      │ page object
      ▼
┌─────────────────────────────────────────────────────┐
│                    Explorer Loop                    │
│  ┌───────────┐  ┌──────────┐  ┌──────────────────┐ │
│  │ Extractor │→ │ Planner  │→ │    Executor       │ │
│  │(elements) │  │(actions) │  │(click/goto/hover) │ │
│  └───────────┘  └──────────┘  └────────┬─────────┘ │
│                                         │            │
│  ┌──────────────┐  ◄────────────────────┘            │
│  │  Fingerprint │  new state?                        │
│  │  + BFS Queue │  → record in SQLite                │
│  └──────────────┘                                    │
└─────────────────────────────────────────────────────┘
      │ all data
      ▼
┌─────────────┐
│   SQLite DB │  (.appmap/appmap.db)
└─────┬───────┘
      │
      ▼
┌─────────────┐
│   Exporter  │  → JSON / Mermaid / Tree / Matrix / Context
└─────────────┘
```

### Alur Pipeline

1. **Config validation** — Membaca `appmap.config.yaml`, validasi dengan Zod, cek env vars untuk credentials
2. **Browser launch** — Membuka headless Chromium, menyuntik MutationObserver untuk capture UI event secara live
3. **Authentication** — Form-login per role, menyimpan/memulihkan `storageState` untuk session reuse
4. **BFS Exploration** — Menemukan elemen interaktif, merencanakan aksi, mengeksekusi, mengidentifikasi state baru
5. **State fingerprinting** — Membuat ID halaman yang stabil dari struktur DOM (mengabaikan konten dinamis)
6. **Observation** — Menangkap toast, tooltip, modal, drawer, dan network request yang dipicu setiap aksi
7. **Multi-role pass** — Mengulangi eksplorasi untuk setiap role (guest, admin, member, …)
8. **Access probes** — Setelah crawl selesai, setiap role mencoba mengunjungi halaman yang tidak ditemukannya
9. **Cloudflare guard** — Otomatis berhenti jika challenge page muncul 3 kali berturut-turut
10. **Export** — Memformat data SQLite ke berbagai output yang bisa dibaca manusia maupun mesin

---

## Cara Menjalankan CLI

> **Penting:** Tool ini **tidak** dipublish ke npm registry.
> Gunakan `npm run dev -- <perintah>` untuk menjalankan langsung dari folder project.

### Pola Perintah

```
npm run dev -- <perintah> [opsi]
```

### Semua Perintah yang Tersedia

```powershell
# Buat file konfigurasi awal (appmap.config.yaml + .env.example)
npm run dev -- init

# Cek semua persyaratan terpenuhi sebelum crawl
npm run dev -- doctor

# Mulai menjelajahi web app
npm run dev -- run
npm run dev -- run --config path/to/appmap.config.yaml

# Jalankan Visual Studio di web server lokal (Otomatis membuka browser di http://localhost:4050/)
npm run dev -- serve
npm run dev -- serve --fresh          # Paksa generate ulang report terbaru sebelum menyalakan server

# Reset database & state (Memulai ulang run bersih dari Run #1 dan State #1)
npm run dev -- clean
npm run dev -- clean --all            # Bersihkan juga session dan artefak lama

# Lanjutkan run yang terganggu
npm run dev -- resume

# Lihat semua run yang pernah dilakukan
npm run dev -- runs

# Lihat masalah yang ditemukan (error HTTP, Cloudflare, dll.)
npm run dev -- issues

# Export hasil ke berbagai format
npm run dev -- export --format html --out report.html  # Visual Studio Interaktif + Focus Mode + Locators (Recommended!)
npm run dev -- export --format pom --out ./playwright-suite # Playwright Test Suite Lengkap (POM + BDD + API tests)
npm run dev -- export --format zip --out ./playwright-suite.zip # Portable Standalone ZIP Suite (exclude node_modules)
npm run dev -- export --format tree                   # Pohon rute ASCII
npm run dev -- export --format mermaid                # Diagram state (Mermaid)
npm run dev -- export --format matrix                 # Tabel Role × State
npm run dev -- export --format context                # Rangkuman singkat untuk LLM
npm run dev -- export --format ai-debug --out debug.md  # Debug report lengkap untuk AI review (graph + BDD + identity issues)
npm run dev -- export --format ai-prompt               # Token-budgeted AI prompt chunks + manifest
npm run dev -- export --format ai-prompt --out ./ai-prompt # Simpan ke folder (chunks + manifest.json)
npm run dev -- export --format json                   # Data mentah lengkap
npm run dev -- export --format json --out hasil.json  # Simpan ke file

# Import skenario sintetis dari hasil LLM (Ollama / Cohere / Gemini)
npm run dev -- import-scenarios hasil-llm.json          # Import ke latest run
npm run dev -- import-scenarios hasil-llm.json --run 3  # Import ke run tertentu
```

---

## AI Debug Export (`--format ai-debug`)

Khusus untuk keperluan **debugging dan review bersama AI assistant** (ChatGPT, Claude, Gemini, dll).

Format ini menghasilkan satu file Markdown yang mencakup seluruh hasil crawl terbaru dalam struktur yang mudah dibaca AI:

### Yang Dihasilkan

| Seksi | Isi |
|---|---|
| **Run Summary** | ID, status, URL, jumlah state/transition/endpoint |
| **Graph Nodes** | Setiap state: route, title, flag identity, daftar elemen interaktif + locator terbaik |
| **Transitions (Edge List)** | Semua edge dari–ke dalam tabel ringkas dengan review status |
| **BDD Scenarios** | Semua scenario Gherkin per cluster, termasuk `draft` dan `has_changed` |
| **Identity Issues** | State dengan `⚠ WEAK IDENTITY` atau `⚠ MISMATCH` — prioritas review |
| **API Endpoints** | Semua endpoint yang ditemukan (tanpa static asset) |

### Cara Pakai

```powershell
# Export ke file Markdown (latest run otomatis)
npm run dev -- export --format ai-debug --out debug.md

# Atau langsung print ke terminal
npm run dev -- export --format ai-debug

# Untuk run ID tertentu
npm run dev -- export --format ai-debug --run 3 --out debug-run3.md
```

Setelah file dihasilkan, paste isi `debug.md` ke AI assistant dan tanyakan hal-hal seperti:
- *"State mana yang punya identity weak dan bagaimana cara memperbaikinya?"*
- *"BDD scenario mana yang status `has_changed` dan perlu direview?"*
- *"Apakah ada pola locator fragile yang perlu diperbaiki?"*

> **Note:** File ini tidak mengandung credential atau secret — semua sudah di-redact otomatis di level DB sebelum disimpan.

---

## AI Prompt Synthesizer (`--format ai-prompt` + `import-scenarios`)

Pipeline lengkap untuk menggunakan **AI/LLM** (baik lokal Ollama maupun online Cohere/Gemini) guna menghasilkan skenario pengujian baru berdasarkan hasil crawl.

### Alur Kerja Lengkap

```
┌─────────────┐     crawl      ┌──────────┐     export     ┌──────────────────┐
│  AppMap run │ ──────────────► │ SQLite DB│ ──────────────►│ AI Prompt Chunks │
└─────────────┘                └──────────┘                │ (Markdown + JSON)│
                                                           └────────┬─────────┘
                                                                    │ feed to LLM
                                                                    ▼
                                                           ┌──────────────────┐
                                                           │  AI / LLM Engine │
                                                           │ (Ollama / Cohere)│
                                                           └────────┬─────────┘
                                                                    │ scenarios JSON
                                                                    ▼
┌─────────────┐    approve     ┌──────────┐     import     ┌──────────────────┐
│  Playwright │ ◄───────────── │ Review   │ ◄──────────────│ import-scenarios │
│  Test Suite │                │ Gate     │                │  (CLI / Web UI)  │
└─────────────┘                └──────────┘                └──────────────────┘
```

### Step 1: Export AI Prompt Chunks

```powershell
# Export ke folder (chunked markdown + manifest.json)
npm run dev -- export --format ai-prompt --out ./ai-prompt

# Atau download dari Web UI: klik 📥 AI Prompt ZIP di navbar serve
```

Output:
```
ai-prompt/
├── manifest.json              # Metadata: token count, chunk list, schema
├── chunk-001-of-003.md        # Prompt chunk dengan state + element data
├── chunk-002-of-003.md
└── chunk-003-of-003.md
```

Setiap chunk didesain ≤ 3.500 token agar aman untuk model lokal (Ollama 4K context) maupun API online.

### Step 2: Feed ke LLM

Kirim isi setiap chunk ke LLM pilihan Anda. Format output yang diharapkan (sesuai schema di `manifest.json`):

```json
{
  "scenarios": [
    {
      "name": "User navigasi ke halaman dashboard",
      "from_state": "S1",
      "to_state": "S3",
      "steps": [
        { "action": "navigate", "target": "/dashboard" },
        { "action": "click", "element_key": "btn-login", "value": null },
        { "action": "fill", "element_key": "input-email", "value": "test@example.com" },
        { "action": "assert", "element_key": "h1-title", "value": "Dashboard" }
      ]
    }
  ]
}
```

**Action types yang didukung:** `fill`, `click`, `hover`, `navigate`, `wait`, `assert`

### Step 3: Import Hasil LLM

```powershell
# Via CLI
npm run dev -- import-scenarios hasil-llm.json

# Via Web UI: klik 📤 Import Scenarios di navbar serve
# Drag & drop file JSON atau paste langsung
```

Skenario diimpor sebagai **Draft** di Review Gate. Setiap skenario otomatis mendapat tag `@synthetic(llm)` dan `scenario_key` unik untuk idempotent update.

### Step 4: Review & Approve

Buka tab **BDD Scenarios** di Visual Studio (`npm run dev -- serve`). Skenario sintetis ditandai dengan badge `🤖 Synthetic`. Approve/reject setiap skenario sebelum mengekspornya ke Playwright Test Suite.

### Step 5: Export ke Playwright

```powershell
# Setelah approve, export suite yang sudah termasuk skenario sintetis
npm run dev -- export --format pom --out ./playwright-suite
```

### Konfigurasi Token Budget

| Parameter | Default | Keterangan |
|---|---|---|
| Max tokens per chunk | 3.500 | Aman untuk model lokal 4K context |
| Token estimator | BPE heuristic | ~1.3 token per kata |
| Manifest format | JSON | Schema + chunk list + total token count |

> **Catatan:** Prompt chunks tidak mengandung credential — semua secret sudah di-redact.

---

## Langkah Penggunaan Pertama Kali

```powershell
# 1. Masuk ke folder project
cd "d:\Automation\Graph Mapping"

# 2. Buat file konfigurasi
npm run dev -- init

# 3. Edit config sesuai target web app Anda
notepad appmap.config.yaml

# 4. Buat file .env dari template dan isi kredensial login
copy .env.example .env
notepad .env

# 5. Cek semua siap
npm run dev -- doctor

# 6. Mulai crawl
npm run dev -- run

# 7. Lihat hasil
npm run dev -- export --format tree
npm run dev -- export --format matrix
npm run dev -- export --format mermaid --out diagram.md
```

---

## Opsional: Pakai sebagai Command Global

Jika ingin menjalankan `appmap` dari terminal mana saja (tanpa `npm run dev --`):

```powershell
cd "d:\Automation\Graph Mapping"

# Build TypeScript ke JavaScript
npm run build

# Daftarkan sebagai command global (sekali saja)
npm link
```

Setelah itu bisa langsung pakai dari mana saja:

```powershell
appmap init
appmap run
appmap export --format tree
```

---

## Contoh `appmap.config.yaml`

```yaml
target:
  env_name: staging
  base_url: https://your-app.example.com
  allowed_origins:
    - https://your-app.example.com

roles:
  - name: guest
    auth: none
    seed_urls:
      - /

  - name: admin
    auth: form
    login_url: https://your-app.example.com/login
    credentials_env:
      email: APPMAP_ADMIN_EMAIL
      password: APPMAP_ADMIN_PASSWORD

limits:
  max_states: 500
  max_depth: 6

safety:
  blocked_destructive: 1   # 1 = jangan pernah klik delete/hapus/logout
```

---

## Contoh `.env`

```
APPMAP_ADMIN_EMAIL=admin@your-app.com
APPMAP_ADMIN_PASSWORD=password_anda_disini
```

---

## Format Output

### `html` — AppMap Visual Studio & Scope Analyzer (Utama)

Dashboard visual interaktif berbasis **HTML5 Canvas 60 FPS Native** (Zero-Dependency, 100% Offline, aman dari batasan keamanan `file:///`).

* **Focus Mode (Scope Analyzer):** Klik node mana saja di kanvas untuk mengisolasi alur. Node lain otomatis redup (15% opacity), sedangkan panah *Incoming* dan *Outgoing* menyala terang. Kamera berpindah otomatis dengan animasi halus (*smooth glide*).
* **Scope Breadcrumb:** Menampilkan lintasan alur: `[⬅️ S1 (click)] ➔ [S2] ➔ [➡️ S3 (click)]`.
* **Tab 1: Automation Reference:**
  * Nomor urutan interaksi `n(1)`, `n(2)`, dll.
  * Tag, role, class, placeholder, id, dan name.
  * Ranked Locators (testid > role > label > placeholder > text > css).
  * Tombol 1-klik **Copy** untuk Playwright locator snippet (`await page.locator(...).click()`).
* **Tab 2: 🛡️ API & Security Audit (New in M7):**
  * **Security Posture Scorecard**: Audit kepatuhan header keamanan (CSP, HSTS, X-Content-Type-Options, X-Frame-Options Clickjacking, CORS Wildcard, Referrer-Policy).
  * **Captured Network Traffic**: Seluruh HTTP request (Method, URL, Status HTTP, Latency, Resource Type) per state maupun seluruh run.
  * **Sanitized Headers Inspector**: Analisis Request Headers (rahasia di-redact sesuai SPEC §10) dan Response Headers.
  * **Test Automation Snippet Generator**: Tombol 1-klik **Copy cURL** dan **Copy Playwright API Test** (`request.get()`, `expect(res.status()).toBe(200)`).
* **Tab 3: Test Scenarios:**
  * Auto-generated Gherkin user journey scenarios (`Given ... When ... Then ...`).
* **Tab 4: Issues & Health Monitor:**
  * Pelacak error HTTP 4xx/5xx, exception, dan console error dengan indikator visual merah pada state terdampak.

### Kontrol & Eksekusi Langsung dari Web UI (M7 & M8):
Saat menjalankan `npm run dev -- serve`, Anda dapat mengontrol crawling dan testing langsung dari browser (`http://localhost:4050/`):
* **🚀 Tombol "New Crawl / Target":** Modal input untuk mengubah target URL, kredensial login (username & password), mode Headless/Headed, dan batas kedalaman BFS tanpa perlu kembali ke terminal.
* **▶️ Tombol "Run Playwright" (New):** Menjalankan Playwright test suite langsung dari browser dengan pilihan Scope (All/API/E2E) dan mode (Headless/Headed), dilengkapi live log streaming.
* **📦 Tombol "Export ZIP" (New):** Unduh 1-klik seluruh paket Playwright Test Suite sebagai file `.zip` (bebas `node_modules` dan file temporer, dilengkapi `INSTRUCTION.md`).
* **📥 Tombol "AI Prompt ZIP" (New):** Unduh 1-klik token-budgeted prompt chunks + manifest untuk dikirim ke LLM (lokal atau online).
* **📤 Tombol "Import Scenarios" (New):** Upload file JSON hasil LLM langsung dari browser. Drag & drop atau paste JSON, validasi otomatis, import sebagai Draft di Review Gate.
* **🧹 Tombol "Reset States":** Menghapus database SQLite dan cookies lama untuk memulai kembali crawl bersih dari State #1 (S1) ketika berganti proyek target.
* **Dropdown Run Switcher:** Berganti tampilan antar run (Run #1, Run #2, dst.) secara instan.

Cara membuka:
```powershell
# 1. Jalankan via built-in web server (Sangat direkomendasikan):
npm run dev -- serve

# 2. Atau ekspor ke file dan buka langsung (double click):
npm run dev -- export --format html --out report.html
```

---

### `pom` & `zip` — Playwright Test Automation Suite (M8)

AppMap secara otomatis mengubah hasil crawl menjadi **Playwright Test Suite mandiri (*standalone & portable*)**:

```text
playwright-suite/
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
├── package.json             # Manifest script & dependencies (@playwright/test)
├── INSTRUCTION.md           # Panduan instalasi dan penggunaan cepat
└── README.md
```

#### Cara Menjalankan Suite — Dari UI Web (Direkomendasikan)
Klik tombol **`▶️ Run Playwright`** di header web UI. Server akan otomatis:
1. Menyinkronkan file suite terbaru ke `playwright-suite/`
2. Membuat **junction** `playwright-suite/node_modules → node_modules` (tanpa `npm install` ulang)
3. Menjalankan `npx playwright test` di background dengan streaming live log

#### Cara Menjalankan Suite — Dari Terminal
```powershell
# Dari root project (node_modules sudah ter-link via junction otomatis)
cd playwright-suite
npx playwright test              # Jalankan semua test (headless)
npx playwright test --headed     # Dengan browser terlihat
npx playwright test tests/api    # Khusus API tests
npx playwright test --ui         # Playwright interactive UI mode
```

> **Catatan**: `playwright-suite/node_modules` adalah **Windows Junction** ke root `node_modules`.
> Dibuat otomatis oleh server pertama kali tombol ▶️ diklik. Tidak perlu `npm install` terpisah.

#### Mengekspor Suite ke Folder/Proyek Lain (Portable ZIP)
```powershell
# Download via UI: klik 📦 Export ZIP di navbar
# Atau via CLI:
npm run dev -- export --format zip --out ./my-suite.zip
```
ZIP **tidak menyertakan** `node_modules`. Buka di folder baru, ikuti `INSTRUCTION.md` di dalamnya.

#### Alur Reset Ketika Berganti Proyek Target
1. **Arsip Proyek Lama**: Klik **`📦 Export ZIP`** agar suite proyek lama tersimpan aman.
2. **Bersihkan State**: Klik **`🧹 Reset States`** di navbar. Database SQLite & cookie lama dihapus bersih.
3. **Mulai Proyek Baru**: Klik **`🚀 New Crawl / Target`**, isi URL target baru, lalu mulai eksplorasi.
4. **Suite Otomatis Sinkron**: Setelah crawl selesai, klik **`▶️ Run Playwright`** — suite langsung menyesuaikan ke halaman dan API proyek baru.

> **Reset Junction** (hanya jika junction rusak/stale):
> ```powershell
> cmd /c "rmdir playwright-suite\node_modules"
> # Junction baru dibuat otomatis saat klik ▶️ Run Playwright berikutnya
> ```

### `tree` — Hierarki rute

```
AppMap Route Tree
=================
├─ /dashboard
│  └─ State 1 (Dashboard) - http://example.com/
├─ /settings
│  └─ State 2 (Settings) - http://example.com/settings
```

### `mermaid` — Diagram transisi state

```
stateDiagram-v2
  S1 --> S2 : click Settings
  S2 --> S3 : click Save
```

Paste ke [mermaid.live](https://mermaid.live) untuk melihat visualisasinya.

### `matrix` — Tabel akses Role × State

| State ID | URL | guest | admin |
|---|---|---|---|
| S1 | /dashboard | ✅ | ✅ |
| S2 | /admin/users | ❌ | ✅ |

### `context` — Rangkuman untuk LLM

Ringkasan kompak dari rute, endpoint, dan transisi yang ditemukan. Dirancang untuk muat dalam ~6.000 token LLM. Semua secret otomatis di-redact.

### `json` — Export data mentah

Dump lengkap tabel `states`, `transitions`, dan `issues` dalam format JSON terstruktur.

---

## Referensi Konfigurasi

| Bagian | Key | Default | Keterangan |
|---|---|---|---|
| `target` | `base_url` | *(wajib)* | URL utama yang akan di-crawl |
| `target` | `allowed_origins` | *(wajib)* | Origin yang boleh diikuti linknya |
| `target` | `hash_routing` | `false` | Aktifkan untuk SPA yang pakai `#/` routing |
| `limits` | `max_states` | `2000` | Berhenti setelah N state unik ditemukan |
| `limits` | `max_depth` | `8` | Kedalaman maksimum BFS |
| `limits` | `max_run_minutes` | `120` | Batas waktu keras dalam menit |
| `timing` | `action_timeout_ms` | `10000` | Timeout per interaksi elemen |
| `timing` | `settle_ms` | `800` | Waktu tunggu setelah setiap aksi |
| `safety` | `blocked_destructive` | `1` | `1` = tidak pernah klik delete/hapus/logout |
| `browser` | `headless` | `true` | Jalankan browser tanpa tampilan UI |
| `output` | `dir` | `./.appmap` | Folder penyimpanan DB dan artefak |

---

## Aturan Keamanan Bawaan

- **Tidak pernah mengklik aksi destruktif** (delete, remove, logout, hapus, keluar, dll.) saat `blocked_destructive = 1`
- **Tidak pernah menyimpan atau mencatat credentials** — hanya nama env var yang disimpan di config
- **Secret di URL otomatis di-redact** di semua output (`token=`, `api_key=`, dll. → `[REDACTED]`)
- **Cloudflare 3-strike halt** — berhenti otomatis sebelum memicu blokir IP
- **Scope guard** — tidak pernah mengikuti link di luar `allowed_origins`

---

## Arsitektur Source Code

```
src/
├── cli/              # CLI entry point + semua subcommand
│   └── commands/     # init, doctor, run, resume, runs, issues, export, serve, clean
├── config/           # Zod schema + YAML loader
├── scope/            # URL normaliser, scope guard
├── browser/          # Playwright launcher, stability, network recorder,
│                     #   dialog handler, challenge detector, navigation guard
├── auth/             # Auth strategy interface, form-login, session store/guard
├── extract/          # Element extractor, locators, ARIA snapshot,
│                     #   destructive classifier, group detector
├── state/            # Fingerprinting + in-memory registry
├── observe/          # MutationObserver init script, transient UI, overlays
├── explore/          # BFS frontier, planner, executor, restore, orchestrator,
│                     #   access probe
├── report/           # 6-format exporter (termasuk HTML Visual Studio)
├── store/            # SQLite (node:sqlite), migrations DDL, repo functions,
│                     #   content-addressed artifact store
└── util/             # Hashing, text normalisation, typed errors, helpers
```

---

## Development & Testing

```powershell
npm run typecheck    # Cek tipe TypeScript (0 errors)
npm run lint         # Jalankan ESLint (0 errors)
npm run test         # Jalankan semua 224 unit & integration tests
npm run test:watch   # Mode watch untuk development
npm run format       # Format kode dengan Prettier
npm run build        # Compile TypeScript → JavaScript (ke dist/)
```

### Ringkasan Test Suites (224 tests, 29 test suites)

| File Test | Tests | Kategori / Fitur yang Diuji |
|---|---|---|
| `exporters.test.ts` | 25 | HTML Canvas, Mermaid, Tree, Matrix, JSON, AI-Debug Exporters |
| `url-normalizer.test.ts` | 21 | Canonical doc normalization, param masking, query filtering |
| `destructive.test.ts` | 18 | Safety regex, payment boundaries, dialog dismiss exemptions |
| `planner.test.ts` | 14 | Form fills, `<select>`, comboboxes, click/hover actions |
| `m2-m5.test.ts` | 13 | Integration tests: auth, session store, BFS multi-role |
| `util.test.ts` | 11 | Normalizers, hashing, timing, error types |
| `noding.test.ts` | 10 | Cluster graph, state display titles, scenario key indexing |
| `pom-generator.test.ts` | 9 | TypeScript Page Object Model code generation |
| `locators.test.ts` | 9 | Ranked locators (testid > role > label > css > xpath) |
| `ai-prompt.test.ts` | 9 | Offline prompt chunker & manifest synthesizer |
| `restore.test.ts` | 8 | Checkpoint validation, multi-step chained replay, backwards BFS |
| `scope-guard.test.ts` | 8 | Origin classifications, out-of-scope & third-party rules |
| `overlays.test.ts` | 7 | Strict overlay visibility gate & modal ghost element elimination |
| `browser.test.ts` | 7 | Browser launcher, stability, global native dialog interception |
| `m1.test.ts` | 7 | Integration tests: DB migrations & schema validation |
| `bdd-generator.test.ts` | 6 | Selector-free Gherkin scenarios & outcome-aware steps |
| `api-generator.test.ts` | 5 | Domain-specific Playwright API test spec generator |
| `config.test.ts` | 4 | Zod schema validation & YAML config loading |
| `ci-templates.test.ts` | 4 | GitHub Actions & GitLab CI workflow templates |
| `macro-compiler.test.ts` | 4 | Multi-step user journey compiler |
| `import-scenarios.test.ts` | 4 | Synthetic scenario parser & Review Gate importer |
| `review-gate.test.ts` | 4 | Scenario status transitions (`draft`, `approved`, `has_changed`) |
| `fingerprint.test.ts` | 3 | DOM structure hashing, AJAX sub-views, modal overlay token |
| `groups.test.ts` | 3 | Repeated group detector & semantic navigation tab exemption |
| `frontier.test.ts` | 3 | Priority queue, depth-ordering, state deduplication |
| `db.test.ts` | 3 | SQLite WAL mode, schema versioning, and migrations |
| `zip-builder.test.ts` | 2 | Standalone ZIP test suite packager |
| `m8-pom.test.ts` | 2 | Integration test: POM generation & TypeScript compilation |
| `modal-auth.test.ts` | 1 | SPA modal trigger auto-detection & login flow |

---

## Tech Stack

| Library | Peran |
|---|---|
| **Playwright** | Browser automation |
| **node:sqlite** | SQLite built-in Node 24 (tanpa native addon) |
| **Zod** | Validasi schema konfigurasi |
| **Commander** | Parsing argumen CLI |
| **YAML** | Parsing file konfigurasi |
| **Pino** | Structured logging |
| **Vitest 3 + Vite 6** | Test runner (mendukung `node:` imports) |
| **TypeScript 5 strict** | Full strict mode, Node16 ESM |

---

## Roadmap

| Milestone | Status |
|---|---|
| M1 — Skeleton, Config, Storage | ✅ Selesai |
| M2 — Auth & Element Extraction | ✅ Selesai |
| M3 — BFS Explorer, Fingerprinting | ✅ Selesai |
| M4 — Overlays, Toasts, Replay | ✅ Selesai |
| M5 — Multi-role, Resume, Cloudflare | ✅ Selesai |
| M6 — Exports & Context Packs | ✅ Selesai |
| M7 — Visual Studio Web Control & Security Audit | ✅ Selesai |
| M8 — Playwright POM, BDD & Domain API Suite | ✅ Selesai |
| M8+ — AI Prompt Synthesizer & Hybrid Engine | ✅ Selesai (P1 & P2) |
| M9 — Pre-existing BDD Reconciliation Engine | ⏳ TBD |

---

## Lisensi

MIT
