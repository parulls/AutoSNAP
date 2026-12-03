# Comprehensive Codebase Audit, Dynamic Business Logic Review, Architecture Assessment & Technical Debt Analysis — AutoSNAP

**Tanggal Audit:** 3 Desember 2026  
**Repository:** `C:\Magang SUMUT\AutoSNAP`  
**Branch Aktif:** `main` (HEAD `ae42e3b`, working tree memiliki uncommitted changes yang tidak diubah selama audit)  
**Target Environment:** Node.js `>=22.17.0` (diverifikasi pada Node `v24.21.0`), Next.js `16.4.5`, React `19.2.6`, NestJS `11.2.8` + Express `5.2.1`, PostgreSQL (`pg 8.23.1` / Supabase) + PGlite `0.5.11` (dev/test)  
**Sifat Audit:** Read-only investigation, static & AST analysis, dependency/schema review, dan empirical verification via isolated test harness (tanpa mengubah source code production, tanpa menjalankan migration, tanpa menambah dependency permanen).

---

## 1. Executive Summary

AutoSNAP merupakan platform pengujian otomasi SNAP BI (Standar Nasional Open API Pembayaran) yang menggabungkan empat kapabilitas utama dalam satu monorepo TypeScript: **Dev Site Client (ASPI Portal Automation & PDF Evidence)**, **Client Simulator (Direct SNAP H2H Testing)**, **API Workspace (Generic REST/SNAP Workbench + QuickJS Workspace Function Sandbox)**, serta **Master Data, User/Role RBAC, dan History Testing**.

Secara fondasi, aplikasi memiliki sejumlah praktik rekayasa yang patut diapresiasi:
- **Zero-error static baseline**: `npm run lint` (0 error, 1 warning), `npx tsc --noEmit` & `tsc -p backend/tsconfig.json --noEmit` (0 error), `npm run build` (sukses), dan `npm test` (**168/168 tests passed** dalam 248,8 detik).
- **Zero production vulnerability** pada `npm audit --omit=dev` (172 prod dependencies).
- **Security primitives yang matang** di beberapa area kritis: enkripsi AES-256-GCM dengan scrypt key derivation (`backend/src/crypto.ts`), Argon2/scrypt password hashing dengan `timingSafeEqual`, session token hashing (SHA-256) dengan cookie `HttpOnly; SameSite=Lax`, PDF provenance & fingerprint verification pada ASPI evidence (`backend/src/evidence-verification.ts`), serta isolasi eksekusi skrip pengguna via QuickJS WASM + Node `worker_threads` dengan memory/timeout guard (`backend/src/workspace-function.ts`).
- **Disiplin styling UI**: 0 inline `style={{}}` dan 0 hardcoded hex color di seluruh `app/*.tsx`.

Namun, audit mendalam yang menggabungkan review source code, AST analysis, schema diffing, dan pengujian empiris terhadap mock HTTP server serta PGlite menemukan **risiko kritis dan high-impact yang tidak terdeteksi oleh lint, TypeScript, maupun 168 automated tests yang ada**.

### Ringkasan Temuan Berdasarkan Prioritas

| Prioritas | Jumlah Temuan | Ringkasan Risiko Utama |
|---|---:|---|
| **P0 — Critical** | **3** | SSRF bypass di API Workspace & Simulator (loopback diizinkan di production + IPv4-mapped IPv6 bypass cloud metadata `::ffff:169.254.169.254`), lockout 5 percobaan OTP password reset tidak pernah aktif karena `UPDATE attempts` ikut ter-`ROLLBACK` dalam transaksi, over-exposure seluruh Master Data records pada `GET /autosnap` untuk user berhak akses rendah. |
| **P1 — High** | **8** | Silent data loss di `ApiServiceManager.save()` (menghapus `scenario.body`, `parameters`, `auth`, `signature`, `scripts`, dan me-reset `source: ""` saat edit service); generator `X-TIMESTAMP` di API Workspace di-skip permanen (`if (script.fn === "timestamp") continue`) sehingga selalu gagal 400; penghapusan setengah jalan `workspace_profiles` merusak managed signature (`profile = null`); Client Simulator diam-diam menimpa timestamp negative-test pengguna dengan `now + 2 menit`; operator khusus `api_workspace` diblokir dari `history` (403); hardcoded business logic Bank Sumut / SNAP Batubara / Balance Inquiry / `channelId "95221"`; bug deployment Vercel (`snap-spec-catalog.json` & `migrations/**` tidak ikut `includeFiles`, `pdf-browser.ts` hardcoded path Windows, Next.js proxy menghapus `User-Agent`). |
| **P2 — Medium** | **9** | God controller `backend/src/app.ts` (1.206 baris / ~50 aksi RPC) + bypass NestJS DI; 8 tabel database mati/write-only + schema drift antara `migrations/` dan `supabase/migrations/`; 5 file source code mati + dependency production `motion` tidak terpakai; duplikasi kode lintas modul (signing, timestamp, `publicRecord`/`toPublic`, `normalizeRsaPem`, `escapeLike`, 3 HTTP stack berbeda); payload `GET /autosnap` memuat seluruh records + 500 run JSON penuh; 14+ modal hand-rolled mengabaikan `AppModal` & `FormField` mati meski diwajibkan `DESIGN.md`; celah test coverage pada jalur keamanan dan negative testing. |
| **P3 — Low** | **4** | Tidak ada `README.md` di root; `.env.example` kehilangan 10+ environment variable aktual; 2 transitive vulnerability di devDependencies (`cross-spawn`, `minimatch`); 1 ESLint warning & ketidakkonsistenan minor nama field (`source` vs `valueSource`) serta batas hardcoded 5 role. |

### Penilaian Kesehatan Arsitektur

- **Kualitas Keamanan (Security Posture):** **Perlu Perbaikan Segera (P0)** — Primitive kriptografi sudah baik, tetapi celah SSRF dan OTP lockout rollback merupakan risiko produksi langsung.
- **Fleksibilitas & Configuration-Driven Design:** **Menengah-Rendah (P1)** — API Workspace dirancang generik di backend, namun editor UI dan sisa penghapusan `workspace_profiles` memutus kapabilitas dinamisnya; sementara Dev Site dan Client Simulator masih mengandung asumsi spesifik Bank Sumut / Balance Inquiry.
- **Keselarasan Frontend–Backend–Database:** **Menengah (P1/P2)** — Terdapat field/fitur yang ada di backend tetapi terhapus saat disimpan UI, serta 8 tabel migrasi lama yang tidak lagi dibaca.
- **Maintainability & Modularitas:** **Menengah (P2)** — Modul helper baru (`workspace-function`, `evidence-verification`, `history`) sudah cukup bersih, namun `backend/src/app.ts` dan beberapa halaman frontend (`client-simulator-panel.tsx`, `master-data.tsx`, `api-service-manager.tsx`) sudah melampaui batas tanggung jawab yang sehat.

---

## 2. Repository Inventory dan Architecture Overview

### 2.1 Kondisi Git & Perubahan Belum Di-Commit

- **Branch:** `main`, **HEAD:** `ae42e3b`
- **Status Working Tree:** Dirty (berisi refactor UI standarisasi dan penambahan fitur `workspace-function` milik pengguna yang belum di-commit):
  - **Dihapus (uncommitted):** `app/api-service-import-modal.tsx`, `backend/src/api-service-import.ts`, `backend/src/postman-import.ts`, beserta test impor terkait.
  - **Ditambahkan (uncommitted):** `app/action-registry.ts`, `app/form-field.tsx`, `app/json-value-table.tsx`, `app/workspace-function.tsx`, `backend/src/workspace-function.ts`, `backend/src/workspace-function-worker.ts`, `migrations/030_workspace_functions.sql`, `supabase/migrations/20261202120000_workspace_functions.sql`, serta test terkait.
  - **Dimodifikasi (uncommitted):** `DESIGN.md`, `app/globals.css`, `app/api-workspace.tsx`, `app/api-service-manager.tsx`, `backend/src/app.ts`, `backend/src/api-service.ts`, `backend/src/api-service-store.ts`, `package.json`, dll.
- Audit ini memeriksa kondisi aktual working tree dan **tidak mengubah atau me-revert satu pun file pengguna**.

### 2.2 Inventarisasi Direktori & Klasifikasi File

| Direktori / File | Jumlah | Klasifikasi | Keterangan |
|---|---:|---|---|
| `app/` | 62 file | Application Source (Frontend + Next.js Route Proxy + Static JSON Catalogs) | 49 `.tsx`, 9 `.ts`, `globals.css`, `favicon.ico`, `scenario-catalog.json`, `snap-spec-catalog.json`. |
| `backend/src/` | 58 file | Application Source (NestJS/Express Backend) | Seluruh business logic, database access, ASPI Playwright automation, Client Simulator, API Workspace, Workspace Function sandbox. |
| `backend/dist/` | Generated | Build Artifact | Output kompilasi `tsc -p backend/tsconfig.json`. Tidak diaudit sebagai source manual. |
| `.next/` | Generated | Build Artifact | Output Next.js build. |
| `migrations/` | 30 file | Database Migrations (Runtime Auto-Applied) | `001_initial.sql` s.d. `030_workspace_functions.sql`, dieksekusi oleh `DatabaseService.migrate()`. |
| `supabase/migrations/` | 30 file | Database Migrations (Supabase CLI History) | Salinan ber-timestamp untuk Supabase; ditemukan schema drift pada file `015` (lihat Temuan DB-02). |
| `tests/` | 41 file | Automated Tests & Fixtures | `node:test` suites (`.test.mjs`) + helpers/fixtures. |
| `scripts/` | 38 file | Operational / Dev / Diagnostic Scripts | Startup scripts, DB inspection, design fetch, manual test utilities. |
| `docs/` | 34 file | Documentation & Historical Specs | Dokumentasi fitur, desain, dan arsitektur historis. |
| Root config & docs | ~15 file | Project Config & Guidelines | `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vercel.ts`, `AGENTS.md`, `DESIGN.md`, `.env.example`. **Catatan: `README.md` tidak ditemukan di root.** |

### 2.3 Tech Stack & Dependency Aktual (`package.json`)

- **Frontend:** Next.js `16.4.5` (App Router, Turbopack), React `19.2.6`, React DOM `19.2.6`, Tailwind CSS `4.2.1` (`@tailwindcss/postcss`), `lucide-react ^1.82.0`, `swagger-ui-dist 5.36.0`, `motion ^14.14.0` *(tidak dipakai — lihat DC-02)*.
- **Backend:** NestJS `11.2.8` (`@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`), Express `5.2.1`, `pg 8.23.1`, `@electric-sql/pglite 0.5.11` (dev/test in-memory/file Postgres), `playwright-core 1.64.1`, `@sparticuz/chromium 153.0.0`, `quickjs-emscripten 0.32.0`, `acorn 8.16.0`, `ajv ^8.20.0`, `yaml ^2.9.1`, `archiver ^7.0.1`, `pdf-parse ^2.4.5`.
- **Tooling:** TypeScript `5.9.3`, ESLint `9.39.4` + `eslint-config-next 16.4.5`.

### 2.4 Peta Arsitektur & Relasi Modul

```text
Browser (Next.js App Router — single route "/")
 ├── app/page.tsx (Shell, Auth, Sidebar, Routing berbasis tab state, Global State)
 │    ├── Dashboard            (app/dashboard.tsx)
 │    ├── Master Data          (app/master-data.tsx, connection-form.tsx, sim-provider-detail.tsx, documentation-import.tsx)
 │    ├── Dev Site Client      (app/testing-panel.tsx, testing-shared.tsx, dev-site-link.ts)
 │    ├── Client Simulator     (app/client-simulator-panel.tsx, client-simulator-scenarios.ts)
 │    ├── API Workspace        (app/api-workspace.tsx, api-service-manager.tsx, service-scenarios.tsx,
 │    │                         workspace-scenarios.tsx, workspace-function.tsx, json-value-table.tsx)
 │    ├── History Testing      (tertanam di tiap panel & dashboard via POST getHistory / getRun)
 │    └── User & Role Mgmt     (app/user-management.tsx, role-manager.tsx)
 │
 └── app/api/autosnap/route.ts (Next.js Route Handler — Reverse Proxy ke Express/NestJS)
      ├── Local/Standalone: forward HTTP ke http://127.0.0.1:4010/autosnap
      └── Vercel Serverless: lazy-boot NestJS in-process via backend/src/vercel-handler.ts
           │
           ▼
      backend/src/app.ts (AutosnapController — Single RPC Endpoint GET/POST /autosnap)
       ├── Auth & RBAC: auth.ts, accounts.ts, roles.ts, privileges.ts, password-reset.ts, rate-limit.ts, recaptcha.ts
       ├── Master Data: records.ts, master-data-list.ts, master-data-reference.ts, documentation-reader.ts, crypto.ts
       ├── Dev Site Client: portal-engine.ts, run-engine.ts, aspi-session-manager.ts, aspi-evidence.ts,
       │                    aspi-report-navigation.ts, run-evidence.ts, evidence-verification.ts, pdf-browser.ts
       ├── Client Simulator: simulator-run.ts, simulator-signing.ts, client-simulator-scenarios.ts,
       │                     aspi-client-simulator.ts, aspi-evidence.ts
       ├── API Workspace: api-workspace.ts → api-service-store.ts, api-service.ts, api-workspace-core.ts,
       │                  workspace-function.ts (+ worker_threads: workspace-function-worker.ts)
       ├── History & Reports: history.ts, report-builder.ts, evidence-archive.ts
       └── Persistence: database.service.ts (pg.Pool / PGlite) + 30 SQL migrations
```

**Temuan Struktural Utama:** Seluruh komunikasi frontend–backend menggunakan satu pola **RPC-over-POST** (`POST /api/autosnap` dengan `{ action, ...payload }`) plus satu endpoint bootstrap `GET /api/autosnap` dan streaming evidence (`GET /api/autosnap?evidence=...`). Seluruh routing frontend dilakukan secara client-side di `app/page.tsx` melalui state `tab` tanpa sub-route Next.js.

---

## 3. Hardcoded Business Logic dan Configuration-Driven Findings

### Klasifikasi Nilai Hardcoded di AutoSNAP

| Kategori | Contoh di AutoSNAP | Penilaian |
|---|---|---|
| **Konstanta Sah / Invariant** | Algoritma standar SNAP (`RSA-SHA256`, `HMAC-SHA512`, `SHA-256` body hash), protokol HTTP methods, AES-256-GCM IV/tag length, `Asia/Jakarta` timezone untuk spesifikasi SNAP BI. | **Dipertahankan** — standar protokol & kriptografi. |
| **Configurable Value yang Masih Hardcode** | `channelId \|\| "95221"`, clock skew `+2 menit`, heuristik hostname `dev./sandbox/uat/test`, batas 5 role, nama header `EndpoinUrl`. | **Perlu dipindah ke konfigurasi / Master Data**. |
| **Hardcoded Business Logic Bermasalah** | Error string & parameter spesifik Bank Sumut/Batubara (`prefix_real = 9296`, `clientid = 51`, `h2hBatubara`), filter path `/utilities/signature-service`, special-case `BALANCE_PATH` & `scenarioId.endsWith(".2"..".5")`, seed service `"11"`. | **Harus direfaktor menjadi configuration-driven**. |
| **Credential Sensitif di Source Code** | Tidak ditemukan secret/private key/password production yang di-hardcode di source code (hanya dummy key pada file `tests/`). | **Aman**. |

---

### [HBL-01] Hardcoded Error Message, Config Values, dan Kewajiban Header Spesifik Bank Sumut / SNAP Batubara di Client Simulator
- **Kategori:** Hardcoded Business Logic  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/simulator-run.ts:224-226`, `backend/src/simulator-run.ts:193-196`  
- **Symbol:** `runClientSimulator()`
- **Kondisi Existing & Akar Masalah:**  
  Eksekusi Client Simulator mewajibkan `X-DEVICE-ID` untuk seluruh bank/provider, serta melempar pesan error yang menanamkan nilai konfigurasi internal Bank Sumut (`prefix_real = 9296`, `additionalInfo.clientid = 51`, `h2hBatubara`) langsung ke dalam source code.
- **Bukti Source Code:**
  ```ts
  // backend/src/simulator-run.ts:224-226
  if (!deviceId) throw new Error("X-DEVICE-ID wajib diisi di profil Kredensial Klien.");
  if (!channelId) throw new Error("CHANNEL-ID wajib diisi di profil Kredensial Klien.");
  if (raw.includes("9296") || ...) // pesan error menyinggung "partnerServiceId dan prefix_real = 9296, additionalInfo.clientid = 51" dan "h2hBatubara"
  ```
- **Modul Terdampak:** Client Simulator (`simulator-run.ts`, `app/client-simulator-panel.tsx`, `sim_provider` Master Data).
- **Dampak:** Menambahkan bank atau layanan selain H2H Batubara / Virtual Account yang tidak membutuhkan `X-DEVICE-ID` akan gagal; pesan error membingungkan dan membocorkan detail konfigurasi internal satu proyek.
- **Rekomendasi:** Jadikan requirement header per service/endpoint bersifat deklaratif pada konfigurasi Master Data (`requiredHeaders`), dan generikkan pesan validasi tanpa konstanta bank tertentu.

---

### [HBL-02] Hardcoded Path Matching pada Remote Signature API (`HIT_API`)
- **Kategori:** Hardcoded Business Logic  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/simulator-run.ts:91-99, 120-126`, `backend/src/simulator-signing.ts:128-135`  
- **Symbol:** `snapUtilityKind()`, `hitApiSignature()`
- **Kondisi Existing & Akar Masalah:**  
  Fungsi `snapUtilityKind()` memvalidasi URL remote signer hanya berdasarkan sufiks path literal `/utilities/signature-service`, `/signature-service`, `/utilities/signature-auth`, atau `/signature-auth`. Jika bank baru menyediakan endpoint utility signature dengan path berbeda (misal `/v1/snap/sign-service` atau `/api/sign`), eksekusi ditolak.
- **Dampak:** Penambahan bank dengan konvensi URL signer berbeda memerlukan perubahan source code backend.
- **Rekomendasi:** Gunakan peran eksplisit dari field Master Data (`signatureAccessTokenUrl` vs `signatureServiceUrl`) sebagai penentu jenis signer, bukan string matching pada path URL.

---

### [HBL-03] Hardcoded Typo Header `EndpoinUrl` & Silent Fallback Encoding pada Remote SNAP Signature di API Workspace
- **Kategori:** Hardcoded Business Logic / Integration Bug  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Sedang  
- **Lokasi:** `backend/src/api-service.ts:889-911`  
- **Symbol:** `applyRemoteSnapSignatures()`
- **Kondisi Existing & Akar Masalah:**  
  Saat API Workspace memanggil remote signature service, request header yang dikirimkan di-hardcode menggunakan nama header yang salah eja (`EndpoinUrl` — konvensi spesifik salah satu server SNAP lokal). Selain itu, jika remote signer mengembalikan HTTP 401 dengan teks `"access token invalid"`, kode melakukan **silent fallback** ke local HMAC-SHA512 dengan encoding hardcoded `"base64"`, mengabaikan konfigurasi `script.encoding` (`hex`/`base64`) maupun fakta bahwa remote signer gagal.
- **Dampak:** Remote signer dari bank lain yang mengharapkan `EndpointUrl` atau format lain akan gagal; silent fallback menyamarkan kegagalan signer dan menghasilkan digest dengan encoding yang salah saat konfigurasi memakai `hex`.
- **Rekomendasi:** Jadikan nama header mapping remote signer dapat dikonfigurasi (default standar SNAP), dan hilangkan silent fallback pada 401 — tampilkan error signer secara eksplisit atau sediakan opsi fallback eksplisit yang menghormati `profileDigest()`.

---

### [HBL-04] Hardcoded `BALANCE_PATH`, Magic Suffix `scenarioId`, dan `channelId || "95221"` di Dev Site Client
- **Kategori:** Hardcoded Business Logic  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Sedang  
- **Lokasi:** `backend/src/app.ts:900, 905, 983-1009, 1048, 1060, 1080`, `backend/src/run-engine.ts:43, 52, 68, 99`, `backend/src/connection.ts:49`, `backend/src/header-profile.ts:34`, `backend/src/portal-engine.ts:237`, `backend/src/database.service.ts:23-27, 153-163`  
- **Symbol:** `AutosnapController`, `RunEngine.execute()`, `resolveConnection()`, `DatabaseService.seed()`
- **Kondisi Existing & Akar Masalah:**  
  1. `BALANCE_PATH` dan deteksi skenario melalui `scenarioId?.endsWith(".2" | ".3" | ".4" | ".5")` menentukan mutasi request/body secara hardcode khusus Balance Inquiry.
  2. Default fallback `channelId || "95221"` tersebar di 4 file berbeda.
  3. `DatabaseService.seed()` menanamkan service code `"11"` (Balance Inquiry) secara eksplisit.
  4. `run-engine.ts:68` mengandung cabang B2B2C yang secara efektif tidak dapat dijangkau oleh konfigurasi aktif.
- **Dampak:** Menambah layanan SNAP baru di Dev Site Client (mis. Transfer Intrabank, VA Inquiry, QRIS) tidak dapat bekerja generik tanpa menambahkan cabang `if (scenarioId.endsWith(...))` baru di `app.ts` dan `run-engine.ts`.
- **Rekomendasi:** Pindahkan perilaku per-skenario (mutasi header/body, expected code, tipe token) ke metadata deklaratif di `scenario-catalog.json` / Master Data service, dan jadikan `channelId` wajib diisi pada profil tanpa fallback magic `"95221"`.

---

### [HBL-05] Hardcoded Heuristik Hostname untuk Aturan Duplicate `X-EXTERNAL-ID`
- **Kategori:** Hardcoded Business Logic  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/client-simulator-scenarios.ts:128-135` (dan cerminan frontend `app/client-simulator-scenarios.ts`)  
- **Symbol:** `duplicateExternalIdAllowed()`
- **Kondisi Existing & Akar Masalah:**  
  Fungsi memutuskan apakah skenario duplicate `X-EXTERNAL-ID` diperbolehkan dengan mencocokkan substring hostname (`dev.`, `sandbox`, `uat`, `test`) pada `baseUrl`. Jika environment testing menggunakan domain IP atau nama internal seperti `snap-sit.bank.co.id` atau `staging.example.id`, skenario ditolak.
- **Rekomendasi:** Gunakan flag eksplisit pada profil `sim_provider` / `environment` (mis. `allowDestructiveScenarios` atau `environmentType: "sandbox" | "production"`), bukan regex substring URL.

---

### [HBL-06] Verifikasi: Apakah Service API Baru (Manual) di API Workspace Bekerja Tanpa Perubahan Source Code?

**Pengujian Empiris Langsung (Mock HTTP Server `127.0.0.1` + PGlite):**  
Kami membuat sebuah Service API baru secara programatik melalui `ApiServiceStore.save()` yang sama sekali tidak ada di kode (`POST /v2/custom/{accountId}`, custom header `X-CUSTOM-KEY`, path param `accountId`, query param `currency`, generator `external_id`, serta skenario positif HTTP 201 dan negatif HTTP 400).

- **Yang BERHASIL secara generik tanpa perubahan kode:**
  - Substitusi path parameter `{accountId}` → `ACC-99`, query parameter `?currency=USD`.
  - Custom header `X-CUSTOM-KEY`, runtime override, generator `external_id` (`8c13d17f995f49678ef0259f148a43ac`), body JSON kustom.
  - Negative testing: mengirim `X-TIMESTAMP: INVALID-TS` ke endpoint yang merespons HTTP `400` dengan `expectedHttpStatus: 400` menghasilkan status **`PASSED`** (tidak salah dianggap gagal!).
  - Persistence ke `autosnap_runs` berjalan akurat.
- **Yang GAGAL (membuktikan celah besar antara backend vs UI dan refactor belum selesai):**
  1. **Melalui UI (`ApiServiceManager.save()`):** Pengguna **tidak bisa** mengonfigurasi URL parameters, auth, signature, maupun menyimpan `scenario.body` karena UI tidak mengirim field tersebut (lihat **FBD-01**).
  2. **Generator `timestamp`:** Selalu gagal 400 karena `applyScripts()` melewati `script.fn === "timestamp"` (lihat **REQ-01**).
  3. **Managed Signature (`snap_service`, `snap_access_token`, `hmac_*`):** Selalu gagal dengan `400: Isi kredensial pada Master Data service ini.` karena `api-service-store.ts:207` men-hardcode `const profile = null;` pasca-drop tabel `autosnap_workspace_profiles` (lihat **REQ-02**).
  4. **Import Postman:** Fitur import Postman (`postman-import.ts`, `api-service-import.ts`, `api-service-import-modal.tsx`) saat ini sudah dihapus pada working tree uncommitted sehingga jalur manual adalah satu-satunya mekanisme aktif.

---

## 4. Request Execution, Authentication, Access Token, dan Signature Findings

### Perbandingan Lifecycle Eksekusi Request di 3 Modul

| Tahap Lifecycle | API Workspace (`api-service-store.ts` + `api-service.ts`) | Client Simulator (`simulator-run.ts` + `simulator-signing.ts`) | Dev Site Client (`portal-engine.ts` + `run-engine.ts`) |
|---|---|---|---|
| **Sumber Konfigurasi** | `autosnap_api_services` (`config_json`) | `autosnap_records` (`sim_provider`, `endpoint`) | `autosnap_records` (`connection`, `client`, `service`, `endpoint`) |
| **Transport HTTP** | Node native `fetch()` + DNS `lookup()` (timeout 30s) | Node native `fetch()` via `httpJson()` (tanpa DNS SSRF check) | Playwright `APIRequestContext` + Browser automation ASPI |
| **Token Lifecycle** | Runtime header override / `auth` / Workspace Function (single-run, tidak di-cache lintas eksekusi) | Fetch baru `getAccessToken` pada setiap run (tidak men-cache lintas run) | Diambil oleh portal ASPI / `RunEngine` per skenario |
| **Signature Generation** | `applyScripts()` + `applyRemoteSnapSignatures()` | `getXSignatureAccessTokenFunction` / `getXSignatureServiceFunction` / `hitApiSignature` | `run-engine.ts` HMAC-SHA512 / ASPI portal |
| **Negative Test Override Safety** | **Baik** (`explicit` + `blocked` set melindungi nilai user) — namun generator `timestamp` rusak | **RUSAK** — `ensureFutureTimestamp()` diam-diam menimpa timestamp masa lalu! | **Sebagian Hardcoded** berdasarkan suffix `scenarioId` |
| **Credential Isolation** | `profile = null` (terputus); `user_id` pada `autosnap_workspace_functions` diisolasi | Semua user yang punya privilege mengakses `sim_provider` yang sama | Lease akun ASPI via `aspi-session-manager.ts` |

---

### [REQ-01] Generator `X-TIMESTAMP` di API Workspace Tidak Pernah Dijalankan (`if (script.fn === "timestamp") continue;`)
- **Kategori:** Request Execution / Business Logic Bug  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed (Empirically Tested)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/api-service.ts:219`, `backend/src/api-service.ts:774`  
- **Symbol:** `compileManagedScripts()`, `applyScripts()`
- **Kondisi Existing & Akar Masalah:**  
  `headerGenerators` mendefinisikan `"timestamp"` sebagai generator resmi (`api-service.ts:177`), dan `compileManagedScripts()` mengompilasinya menjadi `{ fn: "timestamp", header: header.name, payload: "0", sealed: "" }` (`line 219`). Namun di `applyScripts()` (`line 774`), terdapat baris `if (script.fn === "timestamp") continue;`, dan tidak ada fungsi lain di seluruh `api-service.ts` yang mengisi nilai untuk `script.fn === "timestamp"`.
- **Bukti Empiris:**  
  Menyimpan service dengan header `{ name: "X-TIMESTAMP", required: true, source: "generator", generator: "timestamp" }` lalu mengeksekusinya tanpa override langsung gagal dengan `{ error: "Header wajib (X-TIMESTAMP) belum diisi.", status: 400 }`.
- **Modul Terdampak:** API Workspace (`api-service.ts`, `api-service-store.ts`).
- **Dampak:** Fitur auto-generate `X-TIMESTAMP` di API Workspace benar-benar mati. Semua service yang mengandalkannya akan gagal 400 kecuali operator mengisi timestamp manual di setiap eksekusi.
- **Rekomendasi:** Implementasikan generasi timestamp ISO-8601 (`+07:00`) dengan dukungan offset detik (`script.payload`) di awal loop `applyScripts()` (sebelum kalkulasi `hmac_*`, `snap_access_token`, dan `snap_service` agar signature membaca `X-TIMESTAMP` final yang benar-benar dikirim), sambil tetap menghormati `skip(script.header)` untuk negative testing.

---

### [REQ-02] Penghapusan Setengah Jalan `workspace_profiles` Memutus Seluruh Managed Signature di API Workspace
- **Kategori:** Request Execution / Dead & Broken Integration  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed (Empirically Tested)** | **Risiko Regression:** Sedang  
- **Lokasi:** `migrations/029_drop_workspace_profiles.sql`, `backend/src/api-service-store.ts:207`, `backend/src/api-service.ts:235, 462-512, 758-769`, `app/api-workspace.tsx:261`  
- **Symbol:** `ApiServiceStore.execute()`, `compileManagedScripts()`, `sealServiceConfig()`, `signingMaterial()`
- **Kondisi Existing & Akar Masalah:**  
  Migration `029_drop_workspace_profiles.sql` menghapus tabel `autosnap_workspace_profiles`, dan `api-service-store.ts:207` mengunci `const profile = null;`. Namun:
  1. `compileManagedScripts()` (`api-service.ts:235`) tetap menandai script signature dengan `secretSource: "profile"` dan `sealed: ""`.
  2. `sealServiceConfig()` (`api-service.ts:462-512`) mengecek `if (credentialInput && config.credential)` yang tidak pernah tercapai karena `normalizeServiceDraft()` tidak pernah mengisi `config.credential`.
  3. Saat eksekusi, `signingMaterial()` melempar `400: Isi kredensial pada Master Data service ini.` — padahal tidak ada lagi UI maupun kolom untuk mengisi kredensial tersebut.
- **Bukti Empiris:**  
  Eksekusi service dengan `signature: { fn: "snap_service", mode: "function", encoding: "base64" }` gagal dengan `{ error: "Isi kredensial pada Master Data service ini.", status: 400 }`.
- **Modul Terdampak:** API Workspace, Master Data Service, `WorkspaceScenarios`.
- **Rekomendasi:** Tentukan satu arsitektur kredensial yang konsisten: (a) sambungkan API Workspace ke profil `sim_provider` / `credential` Master Data yang tervalidasi per-hak akses, ATAU (b) delegasikan seluruh signature ke `workspace_functions` dan hapus seluruh kode peninggalan `ProfileMaterial` / `secretSource: "profile"` / `config.credential`.

---

### [REQ-03] Client Simulator Diam-Diam Menimpa `X-TIMESTAMP` Negative Testing Pengguna
- **Kategori:** Request Execution / Business Logic Bug  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed (Empirically Tested)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/simulator-run.ts:203`, `backend/src/simulator-signing.ts:28-35`  
- **Symbol:** `runClientSimulator()`, `ensureFutureTimestamp()`
- **Kondisi Existing & Akar Masalah:**  
  `runClientSimulator()` memanggil `ensureFutureTimestamp(tsConfig, overrides.timestamp, "positive")` secara tanpa syarat, bahkan ketika pengguna sedang menjalankan skenario `CUSTOM` atau sengaja memasukkan timestamp kadaluarsa / tombol `-1 Menit` untuk negative testing. `ensureFutureTimestamp()` men-hardcode aturan clock-skew Bank Sumut (`parsed < at.getTime() + 90_000 → kembalikan now + 2 menit`).
- **Bukti Empiris:**  
  Pengujian langsung `ensureFutureTimestamp({ offsetMinutes: 2 }, "2020-01-01T00:00:00+07:00", "positive")` mengembalikan timestamp `now + 2 menit` (`Overwritten: true`), menghapus input negative test pengguna tanpa peringatan.
- **Modul Terdampak:** Client Simulator (`simulator-run.ts`, `simulator-signing.ts`, `app/client-simulator-panel.tsx`).
- **Dampak:** Negative testing untuk skenario *Expired Timestamp* / *Invalid Timestamp Window* menghasilkan false positive/hasil tidak valid karena nilai yang dikirim ke server bank bukan nilai yang diinput QA.
- **Rekomendasi:** Jangan pernah memodifikasi `overrides.timestamp` yang dimasukkan secara eksplisit oleh pengguna; aplikasikan `offsetMinutes` hanya ketika timestamp digenerate otomatis (override kosong), dan pastikan mode skenario (`"negative"` vs `"positive"`) diteruskan dengan benar.

---

### [REQ-04] Penggunaan `Workspace Function` dan Keakuratan Signature terhadap Request Final
- **Observasi Positif & Catatan:**  
  - Pada API Workspace, nilai yang dihasilkan oleh `workspace_functions` dievaluasi terlebih dahulu, lalu dimasukkan ke header sebelum request dikirim.
  - Pada `applyScripts()` (`api-service.ts:780-811`), `hmac_sha256`, `hmac_sha512`, dan `snap_service` menghitung hash dari `body ?? ""`, `url.pathname`, `method`, dan `Authorization` final yang akan dikirimkan — urutan ini sudah benar, **dengan catatan** temuan **REQ-01** (`timestamp` tidak digenerate) dan **REQ-02** (`profile = null`) diperbaiki.
  - Tidak ditemukan hidden background request, duplicate authentication call, maupun automatic HTTP retry yang tidak diminta pada API Workspace maupun Client Simulator (retry otomatis hanya ada pada unduhan ASPI evidence di `run-evidence.ts` yang memang disengaja dan terukur).

---

## 5. Duplicate Code dan Redundant Functionality

| Group ID | Nama / Pola Duplikasi | Lokasi File & Baris | Persamaan & Perbedaan | Rekomendasi Single Source of Truth | Prioritas |
|---|---|---|---|---|---|
| **DUP-01** | Sanitasi Master Data Record (`publicRecord` vs `toPublic`) | `backend/src/app.ts:56-72`<br>`backend/src/master-data-list.ts:13-29` | **100% duplikat tekstual** (masking `secretFields`, stripping `config`/`requestBody` pada `service`). | Ekspor satu fungsi `toPublicRecord()` dari `backend/src/records.ts` dan pakai di keduanya. | **P2** |
| **DUP-02** | Normalisasi PEM RSA Private Key (`normalizeRsaPem`) | `backend/src/simulator-signing.ts:47-56`<br>`backend/src/workspace-function-worker.ts:6-15` | **Duplikat tekstual identik** (wrap base64 raw menjadi `BEGIN PRIVATE KEY`). | Pindahkan ke utility kriptografi bersama `backend/src/crypto-pem.ts` (tanpa dependency NestJS agar aman di-load `worker_threads`). | **P2** |
| **DUP-03** | Escaping SQL `LIKE` (`escapeLike`) | `backend/src/history.ts:30`<br>`backend/src/master-data-list.ts:9`<br>`backend/src/list-users.ts:6` | **Duplikat tekstual identik** di 3 modul query. | Ekspor `escapeLike()` dari `backend/src/database.service.ts` (atau `sql-utils.ts`). | **P2** |
| **DUP-04** | Normalisasi Role (`normalizeRole`) | `backend/src/privileges.ts:40`<br>`backend/src/history.ts:22` | Duplikat semantik identik. | Impor `normalizeRole` dari `backend/src/privileges.ts`. | **P2** |
| **DUP-05** | Formatter Timestamp Jakarta ISO-8601 (`+07:00`) | `backend/src/run-engine.ts:20`<br>`backend/src/api-workspace-core.ts:125`<br>`backend/src/simulator-signing.ts:16`<br>`app/client-simulator-panel.tsx` (`buildTimestamp`) | 4 implementasi terpisah memformat `YYYY-MM-DDTHH:mm:ss+07:00` dengan sedikit perbedaan dukungan offset detik vs menit. | Satu modul `backend/src/snap-time.ts` untuk backend; biarkan UI preview ringan atau terima dari helper bersama. | **P2** |
| **DUP-06** | Kalkulasi Signature SNAP (`HMAC-SHA512` / `RSA-SHA256`) | `backend/src/api-service.ts:789-812`<br>`backend/src/simulator-signing.ts:64-68, 243-258`<br>`backend/src/run-engine.ts:98` | Sama-sama menghitung `HMAC-SHA512(method:path:token:sha256(body):timestamp)` dan `RSA-SHA256(clientId\|timestamp)`. Perbedaan hanya pada opsi encoding & path stripping. | Jadikan `backend/src/snap-crypto.ts` sebagai single source of truth untuk fungsi pure SNAP signing (dipakai Simulator, API Workspace, dan RunEngine). | **P2** |
| **DUP-07** | Manual Mirror Files Frontend ↔ Backend | `app/privileges.ts` ↔ `backend/src/privileges.ts`<br>`app/client-simulator-scenarios.ts` ↔ `backend/src/client-simulator-scenarios.ts`<br>`app/evidence-filename.ts` ↔ `backend/src/evidence-filename.ts` | Dipertahankan secara manual terpisah sehingga rawan drift (bukti: bug missing `api_workspace` pada `history` terduplikasi di kedua file!). | Buat folder `shared/` berisi pure TypeScript modules (zero Node/DOM deps) yang diimpor oleh `app/` dan `backend/src/`. | **P2** |
| **DUP-08** | Duplikasi Lease & ASPI DataTables Helpers | `backend/src/aspi-session-manager.ts:25-27` (`pdfAccountLease` adalah alias persis `aspiAccountLease`), dipanggil keduanya bersamaan di `run-evidence.ts:209,214`; duplikasi navigasi/paging DataTables antara `aspi-report-navigation.ts` dan `aspi-client-simulator.ts`. | `run-evidence.ts` mendaftarkan lease key yang sama dua kali. | Hapus alias redundant `pdfAccountLease` (atau bedakan key jika memang ingin isolasi) dan ekstrak helper paging DataTables ASPI bersama. | **P2** |
| **DUP-09** | 3 HTTP Execution Stack Terpisah | `ApiServiceStore` (`fetch` + SSRF DNS check), `simulator-run.ts` (`httpJson` tanpa SSRF check), `RunEngine` (Playwright `APIRequestContext`). | **Catatan proporsional (DRY):** `RunEngine` membutuhkan session cookie Playwright ASPI sehingga **jangan dipaksakan digabung**. Namun `ApiServiceStore` dan `simulator-run.ts` sebaiknya berbagi satu `safeFetch()` yang menegakkan SSRF protection, timeout, dan size limit yang seragam. | Buat satu `backend/src/safe-http.ts` untuk `ApiServiceStore` dan `simulator-run.ts`. | **P1/P2** |

---

## 6. Dead Code, Unused Files, dan Legacy Implementation

Seluruh hasil diperiksa secara manual melampaui pencarian import statis (memeriksa Next.js routing, NestJS DI, ambient `.d.ts`, `scripts/`, `tests/`, dan `package.json`).

### 6.1 File & Dependency

| Item | Klasifikasi | Bukti Penggunaan / Ketidakgunaan | Risiko Penghapusan | Prioritas |
|---|---|---|---|---|
| `app/form-field.tsx` | **Confirmed Unused** | 0 import di seluruh `app/`, `tests/`, `scripts/`. Meskipun dicantumkan sebagai komponen wajib di `DESIGN.md:254`, tidak pernah diadopsi. | Nol (atau pilih: adopsi sesuai `DESIGN.md`, jangan dibiarkan mati). | **P2** |
| `app/service-script-editor.tsx` | **Confirmed Unused** | 0 import di seluruh repository. | Nol. | **P2** |
| `app/service-script.ts` | **Confirmed Unused** | Hanya diimpor oleh `app/service-script-editor.tsx` (file mati). | Nol (hapus bersamaan dengan `service-script-editor.tsx`). | **P2** |
| `app/workspace-draft.ts` | **Confirmed Unused** | 0 import di seluruh repository (sisa desain draft lama API Workspace). | Nol. | **P2** |
| `backend/src/test-report.ts` | **Confirmed Unused** | Re-export stub 2 baris (`export * from "./report-builder"`), 0 import di `backend/src/`, `tests/`, maupun `scripts/`. | Nol. | **P3** |
| Dependency `motion@^14.14.0` (`package.json`) | **Confirmed Unused** | 0 import (`motion`, `motion/react`, `framer-motion`) di seluruh repository; terpasang sebagai **production dependency**. | Nol — justru mengurangi ukuran `node_modules` & install time. | **P2** |
| `app/swagger-ui.d.ts` | **Still Required** | Ambient declaration untuk `swagger-ui-dist`; tidak di-import eksplisit tetapi dibutuhkan `tsc`. | Tinggi jika dihapus (build gagal). | — |
| `@nestjs/platform-express`, `rxjs` | **Still Required** | Dependency runtime internal NestJS. | Tinggi jika dihapus. | — |

### 6.2 Dead Exports & Legacy Code di Dalam File Aktif

| File & Baris | Symbol / Blok | Klasifikasi | Bukti |
|---|---|---|---|
| `backend/src/api-workspace-core.ts` (~15 export) | `normalizeDraft`, `jakartaTimestamp`, `applyVariables`, `buildRequestUrl`, `buildRequestHeaders`, `applySignature`, `buildRequestBody`, `parseOpenApi`, `manualOperation`, `sensitiveVariable`, dll. | **Confirmed Unused (Production)** | Hanya sebagian kecil fungsi validasi URL/IP (`workspaceUrlIssue`, `workspaceAddressIssue`) yang dipakai di production (`api-service.ts`, `api-service-store.ts`). Sisanya peninggalan engine API Workspace v1 (periksa apakah masih diuji di `tests/` sebelum dihapus). |
| `backend/src/api-service.ts:462-512, 758-769` | `ProfileMaterial`, `StoredCredential`, blok `if (credentialInput && config.credential)` pada `sealServiceConfig()` | **Confirmed Unreachable** | `normalizeServiceDraft()` tidak pernah mengisi `config.credential`, dan `api-service-store.ts:207` mengunci `profile = null`. |
| `app/testing-shared.tsx` | `EvidenceActionButtons` | **Confirmed Unused** | 0 pemanggil di seluruh `app/` (sudah digantikan pola tombol langsung). |
| `app/credential-profile-fields.tsx` | `emptyCredential` | **Confirmed Unused** | 0 import di seluruh repository. |
| `app/dev-site-link.ts` | `parentOf` | **Confirmed Unused** | 0 import di seluruh repository. |
| `backend/src/run-engine.ts:68` | Cabang B2B2C | **Potentially Unused / Unreachable** | Konfigurasi Dev Site aktif tidak menyediakan input untuk masuk ke cabang tersebut. |
| `app/globals.css` (~15–20 class murni mati dari 47 kandidat setelah filter class dinamis) | `.primary-button`, `.danger-button`, `.progress-modal`, `.service-editor-docs`, `.service-doc-description`, `.service-response-codes`, `.script-credential`, `.scenario-header-grid`, `.w3`, `.org`, dll. | **Potentially Unused** | Tidak muncul pada markup TSX statis maupun pola template literal dinamis (`method-*`, `type-*`, `json-*`). Verifikasi ulang terhadap kelas dinamis sebelum cleanup. |

### 6.3 Tabel Database Mati & Write-Only (Lihat juga Bagian 9)

- **6 Tabel Confirmed Unused (0 referensi di seluruh `backend/src/`):** `autosnap_api_collections`, `autosnap_api_specifications`, `autosnap_api_spec_operations`, `autosnap_api_requests`, `autosnap_api_environments`, `autosnap_api_environment_variables` (seluruhnya dari `migrations/019_api_workspace.sql`).
- **2 Tabel Confirmed Write-Only / Unused:** `autosnap_api_request_history` (hanya ditulis di `api-service-store.ts:385`, **tidak pernah dibaca** oleh query mana pun!) dan `autosnap_api_test_results` (tidak pernah dibaca maupun ditulis).

---

## 7. Architecture Violations dan Code Misplacement

### [ARC-01] God Controller & Bypass NestJS Dependency Injection di `backend/src/app.ts`
- **Kategori:** Architecture Violation / God Class  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Sedang  
- **Lokasi:** `backend/src/app.ts:1-1206` (112 KB)  
- **Symbol:** `AutosnapController`
- **Kondisi Existing & Akar Masalah:**  
  Satu file controller menangani ~50 aksi RPC (`switch (action)`), manajemen sesi & cookie, rate limiting, reCAPTCHA, CRUD 9 jenis Master Data, manajemen User & Role, eksekusi Dev Site Client, orkestrasi Client Simulator, streaming Evidence PDF/ZIP, serta melakukan instansiasi manual `new ApiWorkspace(this.db)` pada setiap request alih-alih injeksi NestJS DI. Business logic (termasuk special-casing Balance Inquiry dan parsing state) bercampur langsung dengan HTTP/cookie handling dan query SQL mentah (`this.db.query(...)`).
- **Dampak:** Sulit diuji secara terisolasi, rawan efek samping lintas modul saat perubahan kecil dilakukan, dan memperbesar risiko authorization bypass karena pemeriksaan privilege tersebar manual di 50 cabang `switch`.
- **Rekomendasi (Praktis & Non-Overengineered):** Pertahankan arsitektur modular sederhana NestJS tanpa DDD berlebihan — pecah `AutosnapController` menjadi domain-scoped controllers/services yang jelas (`AuthController`, `MasterDataController`, `DevSiteController`, `ClientSimulatorController`, `ApiWorkspaceController`, `HistoryController`, `UserRoleController`) dengan NestJS Guard terpusat untuk autentikasi & pemeriksaan privilege, serta daftarkan `ApiWorkspace` sebagai NestJS `@Injectable()` provider.

---

### [ARC-02] Runtime Circular Dependency pada Modul ASPI Evidence
- **Kategori:** Architecture Violation / Circular Dependency  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/aspi-evidence.ts` ↔ `backend/src/aspi-report-navigation.ts`  
- **Kondisi Existing & Akar Masalah:**  
  Kedua file saling mengimpor di level modul (verified via AST dependency graph). Saat ini tidak crash pada runtime CommonJS karena fungsi dipanggil secara lazy setelah inisialisasi, namun rapuh terhadap perubahan urutan impor atau migrasi ESM.
- **Rekomendasi:** Ekstrak shared ASPI navigation/helper primitives ke satu file leaf `backend/src/aspi-portal-helpers.ts` yang diimpor oleh keduanya tanpa siklus balik.

---

### [ARC-03] Oversized Frontend Components yang Mencampur State, API Fetching, Form Logic, dan Presentation
- **Kategori:** Separation of Concerns Violation  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah–Sedang  
- **Lokasi:**
  - `app/client-simulator-panel.tsx` (518 baris)
  - `app/master-data.tsx` (464 baris)
  - `app/workspace-function.tsx` (431 baris)
  - `app/api-service-manager.tsx` (394 baris)
  - `app/user-management.tsx` (392 baris)
  - `app/testing-panel.tsx` (391 baris)
  - `app/page.tsx` (shell + auth + modal + global state)
- **Kondisi Existing & Akar Masalah:**  
  Komponen halaman secara langsung melakukan `fetch("/api/autosnap")`, validasi form, transformasi payload, rendering tabel, dan manajemen 2–4 modal internal sekaligus.
- **Rekomendasi:** Ekstrak domain hook (`useApiWorkspace`, `useClientSimulator`, `useMasterData`) dan pisahkan dialog/modal ke subkomponen kecil berbasis `AppModal` agar setiap komponen fokus pada satu tanggung jawab.

---

### [ARC-04] Ketidaksesuaian Penempatan & Proxy Header Loss di `app/api/autosnap/route.ts`
- **Kategori:** Architecture Boundary / Proxy Misconfiguration  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `app/api/autosnap/route.ts:27-39` ↔ `backend/src/app.ts:957`  
- **Kondisi Existing & Akar Masalah:**  
  Route proxy Next.js hanya meneruskan sebagian header (`cookie`, `content-type`, `x-forwarded-for`, dll.) dan **tidak meneruskan `User-Agent`** dari browser pengguna ke backend Express. Akibatnya `pdfCaptureProfile(req.headers["user-agent"], ...)` di `app.ts:957` selalu menerima `User-Agent: node` dan memilih profil `"chrome"` meskipun operator menggunakan Firefox atau Edge.
- **Rekomendasi:** Teruskan header `user-agent` secara eksplisit di `app/api/autosnap/route.ts`.

---

## 8. Frontend, Backend, dan Database Inconsistencies

### [FBD-01] Silent Data Loss pada `ApiServiceManager.save()` — Menghapus `scenario.body`, `parameters`, `auth`, `signature`, `scripts`, dan `source`
- **Kategori:** Frontend–Backend–Database Contract Inconsistency (Data Loss)  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Sedang  
- **Lokasi:**
  - Frontend: `app/api-service-manager.tsx:174-193, 258, 323`, `app/service-scenarios.tsx:80-94`, `app/workspace-scenarios.tsx:86`
  - Backend: `backend/src/api-service.ts:116-138, 276, 330-370`
  - Database: `autosnap_api_services.config_json` (`migrations/027_workspace_contract.sql`)

| Field / Fitur | Frontend (`ApiServiceManager` / `ScenarioForm`) | Backend (`normalizeServiceDraft` / `api-service.ts`) | Database (`autosnap_api_services.config_json`) | Dampak |
|---|---|---|---|---|
| `scenario.body` | `ScenarioForm` menginput & memvalidasi `body`; `commitScenario()` menyimpannya di state lokal; **`save()` (baris 184–190) TIDAK MENGIRIM `body: row.body`!** | `normalizeScenarios()` mendukung & menyimpan `row.body`; `WorkspaceScenarios` membacanya saat eksekusi. | Disimpan di `config_json.response.scenarios[].body`. | **Silent Data Loss:** Setiap body skenario yang dibuat pengguna langsung hilang begitu tombol Simpan diklik! |
| `config.headers[].source` | `save()` memaksa `source: ""` untuk setiap header. | `api-service.ts:122-127` menghapus managed scripts (`timestamp`, `uuid`, `external_id`, `profile` signature) jika `source === ""`. | `config_json.scripts` ikut terhapus. | Mengedit nama/deskripsi service lama secara tidak sengaja menghapus generator & signature script service tersebut. |
| `config.parameters` | Placeholder endpoint menampilkan `https://host/path/{id}` (baris 323), tetapi UI tidak menyediakan editor `parameters` dan `save()` tidak mengirimnya. | `checkEndpoint()` (`api-service.ts:420`) menolak `{id}` jika tidak didefinisikan di `parameters` (`"Endpoint berisi path parameter yang belum didefinisikan"`). | `config_json.parameters` selalu `[]` untuk service baru dari UI. | Pengguna yang mengikuti placeholder UI sendiri langsung mendapat error 400 saat menyimpan! |
| `auth`, `signature`, `scripts`, `response.expectedHttpStatus`, `response.schema`, `response.responseCodes` | Tidak tersedia di editor `ApiServiceManager` dan tidak dikirim di `save()`. | Sepenuhnya didukung di backend dan dieksekusi saat runtime. | Tersimpan di `config_json`, tetapi tidak dapat dikonfigurasi dari UI. | Ketimpangan besar antara kapabilitas backend API Workspace dan UI pengelolaannya. |
| Nama field header `source` vs `valueSource` | Mengirim `source` saat save, membaca `valueSource` dari response catalog. | Input DTO menerima `source`, output DTO mengembalikan `valueSource`. | Disimpan sebagai `valueSource`. | Menyulitkan pemeliharaan dan rawan bug mapping. |

- **Rekomendasi:** Perbaiki `ApiServiceManager.save()` untuk menyertakan `body: row.body` pada setiap skenario, pertahankan `source` / `generator` header yang ada (atau sediakan kontrol UI-nya), tambahkan editor minimal untuk `parameters` (path/query) agar konsisten dengan placeholder dan validator backend, serta seragamkan penamaan field input/output.

---

### [FBD-02] Operator Khusus `api_workspace` Diblokir Mengakses History Testing (403)
- **Kategori:** Cross-Layer Privilege Inconsistency / Business Logic Bug  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed (Empirically Tested)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/privileges.ts:74-77`, `app/privileges.ts:53-56`  
- **Symbol:** `can(user, "history", "view")`
- **Kondisi Existing & Akar Masalah:**  
  Daftar modul yang otomatis memberi akses lihat `history` hanya memeriksa `dashboard`, `dev_site`, `client_simulator`, atau `history_all` — **`api_workspace` terlupa dimasukkan**.
- **Bukti Empiris:**  
  Eksekusi langsung `can({ role: "qa_tester", privileges: ["api_workspace"] }, "api_workspace", "view")` mengembalikan `true`, sedangkan `can(..., "history", "view")` mengembalikan **`false`**, menyebabkan panel riwayat di API Workspace gagal dengan `403` untuk user yang hanya diberi hak `api_workspace`.
- **Rekomendasi:** Tambahkan pengecekan `has(user, "api_workspace")` pada `can(user, "history", "view")` di satu sumber kebenaran `privileges.ts`.

---

### [FBD-03] Menu "Ubah Password" Disembunyikan dari Non-Admin Meski Backend Mendukung Self-Service
- **Kategori:** Frontend–Backend Inconsistency  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** Frontend `app/page.tsx:86` ↔ Backend `backend/src/accounts.ts:58`  
- **Kondisi Existing & Akar Masalah:**  
  Backend `accounts.ts:58` secara eksplisit mengizinkan setiap user yang terautentikasi untuk mengganti password miliknya sendiri (`updateOwnAccount` / `changeOwnPassword`). Namun dropdown profil di `app/page.tsx:86` menyembunyikan tombol `"Ubah password"` kecuali user memiliki privilege `user_management`.
- **Dampak:** Operator/QA non-admin tidak dapat mengganti password akunnya sendiri dari UI (hanya bisa melalui alur Lupa Password / email OTP).
- **Rekomendasi:** Tampilkan aksi `"Ubah password"` untuk seluruh user yang login, terlepas dari privilege `user_management`.

---

### [FBD-04] Ketidakselarasan Payload Bootstrap `GET /autosnap` vs Consumer Frontend
- **Kategori:** Frontend–Backend Data Flow Inconsistency  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/app.ts:136-146`, `app/page.tsx`, `app/dashboard.tsx`  
- **Kondisi Existing & Akar Masalah:**  
  `GET /autosnap` mengirim hingga 500 baris penuh `autosnap_runs` (termasuk `request_json` dan `response_json` berukuran besar) ke client saat load awal, padahal Dashboard, Dev Site, Client Simulator, dan API Workspace seluruhnya mengambil data riwayat secara paginated melalui `POST getHistory`.
- **Rekomendasi:** Hapus pengiriman 500 `runs` penuh dari `GET /autosnap` (atau kirimkan hanya ringkasan angka/revision counter jika diperlukan sebagai trigger refresh).

---

## 9. Database Schema dan Data Integrity Findings

> **Catatan Transparansi Pemeriksaan Database:** Pemeriksaan dilakukan secara menyeluruh terhadap seluruh 30 file migrasi di `migrations/`, seluruh 30 file di `supabase/migrations/`, query SQL di seluruh `backend/src/`, serta verifikasi eksekusi migrasi + query aktual pada **PGlite** (PostgreSQL in-memory). Database production Supabase tidak diakses langsung sesuai batasan audit.

### [DB-01] 6 Tabel Mati & 2 Tabel Write-Only / Unused di Schema API Workspace
- **Kategori:** Schema Bloat & Dual-Write Redundancy  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `migrations/019_api_workspace.sql`, `backend/src/api-service-store.ts:385`  
- **Entitas Database:**
  - **6 Tabel Mati (0 query baca/tulis):** `autosnap_api_collections`, `autosnap_api_specifications`, `autosnap_api_spec_operations`, `autosnap_api_requests`, `autosnap_api_environments`, `autosnap_api_environment_variables`.
  - **2 Tabel Write-Only / Unused:** `autosnap_api_request_history` (hanya menerima `INSERT` duplikat di `api-service-store.ts:385`, sementara seluruh tampilan history membaca `autosnap_runs`), dan `autosnap_api_test_results` (0 baca/tulis).
- **Dampak:** Setiap eksekusi API Workspace menulis payload request/response dua kali (`autosnap_runs` dan `autosnap_api_request_history`), menggandakan biaya storage dan I/O database tanpa manfaat apa pun; 6 tabel kosong menambah kebingungan schema.
- **Rekomendasi:** Hentikan dual-write ke `autosnap_api_request_history` (jadikan `autosnap_runs` single source of truth untuk seluruh history testing), lalu jadwalkan migration baru (mis. `031_drop_legacy_workspace_tables.sql`) untuk menghapus tabel mati setelah verifikasi backup.

---

### [DB-02] Schema Drift Antara `migrations/` dan `supabase/migrations/`
- **Kategori:** Schema Drift  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `migrations/015_evidence_verification.sql` vs `supabase/migrations/20261120140000_evidence_verification.sql`  
- **Kondisi Existing & Akar Masalah:**  
  File Supabase `20261120140000_evidence_verification.sql` mendefinisikan **3 index tambahan** (`verification_idx`, `fingerprint_idx`, `backup_run_idx`), CHECK constraint, dan `ALTER TABLE autosnap_evidence_pdfs_backup ENABLE ROW LEVEL SECURITY`, yang **tidak ada** di `migrations/015_evidence_verification.sql` (CHECK constraint baru menyusul di `016`, sementara 3 index & RLS tidak pernah ditambahkan ke `migrations/`).
- **Dampak:** Environment lokal/standalone PostgreSQL dan PGlite memiliki rencana eksekusi query dan kebijakan RLS berbeda dibanding Supabase production.
- **Rekomendasi:** Tambahkan migration baru yang idempoten (`CREATE INDEX IF NOT EXISTS ...` + RLS check) untuk menyamakan kedua jalur migrasi tanpa memodifikasi file migrasi historis yang sudah dijalankan.

---

### [DB-03] Migration Non-Idempoten (`027` dan `030`)
- **Kategori:** Database Migration Reliability  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `migrations/027_workspace_contract.sql`, `migrations/030_workspace_functions.sql`  
- **Kondisi Existing & Akar Masalah:**  
  `027` memakai `CREATE TABLE` dan `DROP COLUMN` tanpa `IF [NOT] EXISTS`; `030` memakai `ADD COLUMN`, `ADD CONSTRAINT`, dan `CREATE INDEX` tanpa `IF NOT EXISTS`. Jika terjadi kegagalan parsial saat migrasi atau perbedaan tracking antara Supabase CLI dan `autosnap_migrations`, rerun migrasi akan gagal.
- **Rekomendasi:** Gunakan klausa `IF NOT EXISTS` / `DO $$ ... $$` guard pada setiap migration baru ke depan (dan perbaiki `030` sebelum di-commit/deploy).

---

### [DB-04] Dual Grant Storage, Hilangnya Foreign Key `users.role`, dan Penggunaan `TEXT` untuk Semua Timestamp
- **Kategori:** Data Integrity & Schema Design  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Sedang  
- **Lokasi:** `migrations/001_initial.sql`, `migrations/020_api_service_grants.sql`, `migrations/026_role_services.sql`, `backend/src/api-service-store.ts`  
- **Kondisi Existing & Akar Masalah:**  
  1. Hak akses service disimpan ganda di `autosnap_role_services` dan `autosnap_api_service_grants`; `api-service-store.ts` harus men-query keduanya.
  2. `autosnap_users.role` tidak memiliki `FOREIGN KEY` ke `autosnap_roles(id)`, memungkinkan orphan role bila penghapusan/update role tidak dijaga ketat di aplikasi.
  3. Seluruh kolom waktu (`created_at`, `updated_at`, `expires_at`, `used_at`) bertipe `TEXT` (kecuali `autosnap_evidence_pdfs_backup.backed_up_at` yang memakai `TIMESTAMPTZ`), bergantung sepenuhnya pada konsistensi format string UTC ISO-8601 untuk perbandingan (`<`, `>`, `ORDER BY`).
- **Rekomendasi:** Konsolidasikan tabel grant ke satu tabel (`autosnap_role_services`); tambahkan FK `autosnap_users(role) REFERENCES autosnap_roles(id)` setelah audit data orphan; untuk kolom timestamp baru gunakan `TIMESTAMPTZ` (migrasi kolom lama tidak mendesak selama seluruh backend konsisten menulis `.toISOString()`).

---

## 10. Business Logic Bugs dan Error Handling

### [BUG-01] Lockout 5 Percobaan OTP Password Reset Tidak Pernah Berfungsi (Transaction Rollback Bug)
- **Kategori:** Critical Business Logic & Security Bug  
- **Prioritas:** **P0 — Critical** | **Status Verifikasi:** **Confirmed (Empirically Tested)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/password-reset.ts:40-44`  
- **Symbol:** `resetPasswordWithOtp()`
- **Kondisi Existing & Akar Masalah:**  
  Di dalam `db.transaction(...)`, kode menjalankan `UPDATE autosnap_password_resets SET attempts = attempts + 1 WHERE id = $1`, lalu pada baris tepat di bawahnya melakukan `if (!safeEqual(...)) fail("Kode verifikasi salah.")` yang melempar exception. Karena exception dilempar dari dalam callback transaksi, `DatabaseService.transaction()` menjalankan **`ROLLBACK`**, membatalkan kenaikan `attempts`!
- **Bukti Source Code & Pengujian Empiris:**  
  Pengujian langsung 6 kali submit OTP salah berturut-turut terhadap PGlite menghasilkan:
  ```text
  SELECT attempts, used_at FROM autosnap_password_resets
  => { attempts: 0, used_at: null }
  ```
  Pengecekan `if (row.attempts >= 5)` tidak pernah terpicu. Penyerang dapat melakukan brute-force OTP tanpa batas (hanya terhambat rate limiter IP yang dapat dirotasi). `tests/password-reset.test.mjs:26` hanya menguji 1 OTP salah dan tidak pernah memverifikasi lockout!
- **Modul Terdampak:** Password Reset / Account Recovery (`backend/src/password-reset.ts`).
- **Rekomendasi:** Naikkan `attempts = attempts + 1` **di luar** transaksi yang melempar error (commit increment sebelum menolak OTP salah), atau tangani kegagalan OTP dengan return status terstruktur di dalam transaksi agar `UPDATE attempts` tetap ter-commit, lalu kembalikan error 400 setelah transaksi selesai. Tambahkan regression test untuk 5+ percobaan salah berturut-turut.

---

### [BUG-02] Swallowed Exceptions (`catch {}`) pada Execution Path Kritis
- **Kategori:** Error Handling  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/app.ts:1056, 1061`, `backend/src/server.ts:19`  
- **Kondisi Existing & Akar Masalah:**  
  Terdapat empty `catch {}` yang menelan error JSON parsing/cleanup secara diam-diam tanpa logging, sehingga kerusakan data atau kegagalan parsing sulit dilacak saat produksi.
- **Rekomendasi:** Catat error ke logger terstruktur (tanpa membocorkan secret) atau tangani jenis error spesifik secara eksplisit.

---

### [BUG-03] Pengelompokan Status Negative Testing
- **Hasil Verifikasi:**  
  - **API Workspace (`api-service-store.ts`):** Sudah benar — pengujian empiris membuktikan respons HTTP `400` pada skenario dengan `expectedHttpStatus: 400` menghasilkan status **`PASSED`** (tidak salah dianggap gagal hanya karena non-2xx).
  - **Client Simulator (`simulator-run.ts`):** Evaluasi expected HTTP/responseCode sudah mendukung negative testing, **tetapi** tercederai oleh **REQ-03** (timestamp negative test ditimpa otomatis).
  - **Dev Site Client (`run-engine.ts`):** Konsisten terhadap catalog, namun masih mengandalkan hardcoded suffix `scenarioId` (**HBL-04**).

---

## 11. Security dan Credential Management Findings

Evaluasi dilakukan mengacu pada **OWASP Secure Code Review** dan **OWASP API Security Top 10 (2023)**. Tidak ada nilai credential aktual yang dicantumkan.

### [SEC-01] SSRF Bypass Kritis: Loopback Diizinkan di Production, IPv4-Mapped IPv6 Bypass Cloud Metadata, dan Endpoint Signer / Simulator Tanpa Validasi DNS
- **Kategori:** SSRF (OWASP API7:2023)  
- **Prioritas:** **P0 — Critical** | **Status Verifikasi:** **Confirmed (Empirically Tested)** | **Risiko Regression:** Rendah–Sedang  
- **Lokasi:**
  - `backend/src/api-workspace-core.ts:162-198` (`privateAddress`, `metadataAddress`, `workspaceUrlIssue`, `workspaceAddressIssue`)
  - `backend/src/api-service.ts:896` (`applyRemoteSnapSignatures`)
  - `backend/src/api-service-store.ts:245-250` (DNS TOCTOU gap)
  - `backend/src/simulator-run.ts:138-149` (`httpJson`)
  - `backend/src/simulator-signing.ts:209, 231` (`assertSafeSignerUrl`, `hitApiSignature`)
- **Kondisi Existing & Akar Masalah:**  
  1. `privateAddress()` secara eksplisit mengembalikan **`false`** untuk `127.*`, `::1`, `0.0.0.0`, dan `::`, dan `workspaceUrlIssue()` mengizinkan `http://localhost:<port>` serta `http://127.0.0.1:<port>` **bahkan ketika `NODE_ENV=production`** dan `AUTOSNAP_WORKSPACE_ALLOW_PRIVATE` tidak diset!
  2. `metadataAddress()` dan `privateAddress()` tidak menormalisasi alamat **IPv4-mapped IPv6** (`::ffff:a.b.c.d` atau bentuk hex `::ffff:a9fe:a9fe`).
  3. `applyRemoteSnapSignatures()` (`api-service.ts:896`) memanggil `fetch(signer)` tanpa DNS lookup/validasi alamat IP.
  4. `simulator-run.ts` (`httpJson`) hanya memeriksa protokol `https:` tanpa memeriksa DNS/private IP; `assertSafeSignerUrl` hanya memeriksa string hostname dengan regex tanpa resolusi DNS.
  5. `api-service-store.ts:245-250` melakukan `dns.lookup()` lalu `fetch(url)` terpisah (rentan DNS rebinding TOCTOU).
- **Bukti Empiris (`NODE_ENV=production`, `AUTOSNAP_WORKSPACE_ALLOW_PRIVATE` unset):**
  ```text
  workspaceUrlIssue("http://localhost:4010/autosnap")  => null  (ALLOWED!)
  workspaceAddressIssue("127.0.0.1")                   => null  (ALLOWED!)
  workspaceAddressIssue("::1")                         => null  (ALLOWED!)
  workspaceAddressIssue("::ffff:169.254.169.254")      => null  (CLOUD METADATA BYPASS!)
  workspaceAddressIssue("::ffff:10.0.0.1")             => null  (PRIVATE NETWORK BYPASS!)
  ```
- **Dampak:** Pengguna terautentikasi (termasuk operator API Workspace) dapat menembak layanan internal host (termasuk backend NestJS `127.0.0.1:4010` sendiri!), internal intranet (`::ffff:10.x.x.x`), atau cloud metadata endpoint (`::ffff:169.254.169.254`) untuk mencuri IAM/cloud credentials.
- **Rekomendasi:**
  1. Blokir `127.0.0.0/8`, `::1`, `0.0.0.0/8`, `::`, `100.64.0.0/10` (CGNAT), `fc00::/7`, `fe80::/10`, `169.254.0.0/16` secara default di production; izinkan loopback **hanya** jika `AUTOSNAP_WORKSPACE_ALLOW_PRIVATE=true` (atau `NODE_ENV === "test"`).
  2. Ekstrak dan normalisasi seluruh bentuk IPv4-mapped IPv6 (`::ffff:...`, baik dotted maupun hex) menjadi IPv4 sebelum dicek `metadataAddress()` / `privateAddress()`.
  3. Terapkan `safeFetch()` yang sama pada `ApiServiceStore`, `applyRemoteSnapSignatures()`, `simulator-run.ts` (`httpJson`), dan `hitApiSignature()`, idealnya dengan custom `undici` dispatcher/lookup pin IP hasil validasi untuk menutup celah DNS rebinding, serta `redirect: "error"` atau validasi ulang setiap hop redirect.

---

### [SEC-02] Over-Exposure Master Data Records pada `GET /autosnap` (Broken Object/Property Authorization — OWASP API3:2023)
- **Kategori:** Authorization / Excessive Data Exposure  
- **Prioritas:** **P0 — Critical** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/app.ts:136-146`  
- **Symbol:** `AutosnapController.getState()`
- **Kondisi Existing & Akar Masalah:**  
  `GET /autosnap` mengembalikan **seluruh baris `autosnap_records`** (mencakup email akun ASPI `snap_user`, `sim_provider` `baseUrl`/`clientId`/`partnerId`/`deviceId`/`channelId`, `endpoint` URLs, `client`, `environment`) kepada **setiap user yang login**, meskipun user tersebut tidak memiliki privilege `master_data`, `dev_site`, maupun `client_simulator`. Filter saat ini hanya menyamarkan `secretFields` dan memotong `config`/`requestBody` pada tipe `service`.
- **Dampak:** User dengan hak akses minimal (mis. hanya `api_workspace`) menerima inventaris lengkap kredensial non-secret (`clientId`, `partnerId`, `baseUrl`, `email` akun ASPI, daftar endpoint internal bank) yang bukan ruang lingkup tugasnya.
- **Rekomendasi:** Filter `autosnap_records` di `GET /autosnap` berdasarkan privilege aktif user (mis. hanya kembalikan `sim_provider` jika user punya `master_data` atau `client_simulator`; kembalikan `snap_user`/`connection` hanya jika punya `master_data` atau `dev_site`).

---

### [SEC-03] Perbandingan `setupToken` Non-Constant-Time & Salah IP pada `verifyRecaptcha()`
- **Kategori:** Security Hardening  
- **Prioritas:** **P1 — High** (reCAPTCHA IP di Vercel) / **P3 — Low** (`!==` timing) | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/app.ts:156, 166, 721-722`  
- **Kondisi Existing & Akar Masalah:**  
  1. Baris `156, 166, 722` mengirim `req.ip` ke `verifyRecaptcha()` alih-alih `clientAddress(req)` yang sudah mem-parse `x-forwarded-for`. Di belakang proxy (Vercel/Next.js proxy), `req.ip` adalah IP proxy lokal, bukan IP klien sebenarnya, sehingga penilaian risiko reCAPTCHA tidak akurat.
  2. Baris `721` membandingkan `setupToken` dengan operator `!==` alih-alih `timingSafeEqual`.
- **Rekomendasi:** Gunakan `clientAddress(req)` untuk `verifyRecaptcha()`, dan gunakan helper `safeEqual()` (`timingSafeEqual`) untuk `setupToken`.

---

### [SEC-04] Catatan Positif Keamanan (Diverifikasi Aman)
- **SQL Injection:** Seluruh query database di `backend/src/` menggunakan parameterized query (`$1`, `$2`, ...); tidak ditemukan string interpolation input user ke dalam SQL.
- **XSS:** Tidak ditemukan `dangerouslySetInnerHTML` yang berbahaya pada komponen utama; JSON viewer dan table menggunakan rendering React aman.
- **Encryption & Redaction:** Secret di Master Data & Workspace Functions dienkripsi dengan AES-256-GCM (`backend/src/crypto.ts`), history melakukan redaction header sensitif (`Authorization`, `X-SIGNATURE`, secret headers), dan `workspace-function-worker.ts` mengisolasi eksekusi kode user dalam QuickJS WASM + `worker_threads` terpisah dengan batas memori & timeout.
- **Privilege Enforcement:** Mayoritas aksi mutasi di `backend/src/app.ts` sudah diverifikasi di backend (bukan hanya disembunyikan di UI), selain celah `GET /autosnap` (**SEC-02**).

---

## 12. Performance dan Efficiency Findings

### [PERF-01] `GET /autosnap` Memuat Seluruh Records + 500 Full Run Payloads pada Setiap Page Load
- **Kategori:** Over-Fetching / Payload Bloat  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed (Code Analysis)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/app.ts:136-146`  
- **Kondisi Existing & Akar Masalah:**  
  Setiap kali halaman dibuka atau state di-refresh, endpoint bootstrap menjalankan `SELECT * FROM autosnap_records` dan `SELECT ... FROM autosnap_runs ORDER BY created_at DESC LIMIT 500` beserta kolom `request_json` dan `response_json` utuh — padahal panel-panel utama sudah menggunakan `POST getHistory` yang terpaginasi. Jika rata-rata payload request+response 10–30 KB, satu bootstrap request bisa memindahkan 5–15 MB JSON!
- **Rekomendasi:** Hentikan pengiriman 500 `runs` pada `GET /autosnap` dan scope `records` sesuai privilege user (**SEC-02**).

---

### [PERF-02] Full-Table Scan `upgradeDevSiteModel()` Berjalan pada Setiap Cold Start Server
- **Kategori:** Cold-Start Latency & Database Overhead  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed (Code Analysis)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/database.service.ts:166-194`  
- **Symbol:** `DatabaseService.upgradeDevSiteModel()`
- **Kondisi Existing & Akar Masalah:**  
  Pada setiap inisialisasi `DatabaseService.onModuleInit()` (termasuk setiap serverless cold start di Vercel!), kode membuka transaksi dan melakukan `SELECT * FROM autosnap_records` untuk memeriksa migrasi format data lama Dev Site.
- **Rekomendasi:** Jalankan transformasi data satu kali sebagai SQL migration resmi yang tercatat di `autosnap_migrations`, atau periksa cepat dengan query ringan (`SELECT 1 FROM autosnap_records WHERE ... LIMIT 1`) sebelum membuka transaksi tulis.

---

### [PERF-03] Table-Wide Row Locking pada Update Profil / Password Pengguna
- **Kategori:** Database Contention  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed (Code Analysis)** | **Risiko Regression:** Rendah  
- **Lokasi:** `backend/src/accounts.ts:61`  
- **Kondisi Existing & Akar Masalah:**  
  `SELECT * FROM autosnap_users ORDER BY id FOR UPDATE` mengunci **seluruh baris tabel `autosnap_users`** setiap kali satu user mengubah profil atau passwordnya.
- **Rekomendasi:** Kunci hanya baris target (`WHERE id = $1 FOR UPDATE`), atau kunci subset admin saja jika sedang memvalidasi aturan "minimal satu admin aktif".

---

### [PERF-04] Monolithic CSS & Cleanup Rate-Limit pada Hot Path
- **Kategori:** Frontend Asset & DB Write Efficiency  
- **Prioritas:** **P3 — Low** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `app/globals.css` (1.745 baris / 98,7 KB), `backend/src/rate-limit.ts`  
- **Kondisi Existing:** `app/globals.css` memuat seluruh styling aplikasi + override `swagger-ui` dalam satu berkas global; `rate-limit.ts` menjalankan `DELETE` expired rows di setiap request login/reset. Keduanya bukan bottleneck mendesak pada skala saat ini (jangan premature optimization), cukup dibersihkan secara bertahap saat cleanup CSS mati dan optimasi tabel rate-limit.

---

## 13. Clean Code, Complexity, dan Maintainability Findings

- **Ukuran & Kompleksitas File:** `backend/src/app.ts` (1.206 baris) dan `backend/src/api-service.ts` (1.045 baris) adalah dua titik kompleksitas tertinggi. Khusus `api-service.ts`, ~200+ baris berasal dari peninggalan `workspace_profiles` dan kombinasi normalizer + serializer + execution engine dalam satu file.
- **Type Safety:** Tidak ditemukan pelanggaran `tsc` (0 error), penggunaan `any` sangat minimal (banyak menggunakan `unknown` + guard `asObject()`/`clip()` yang baik).
- **Ketidakkonsistenan API Internal (`P3`):**
  - Urutan parameter `ApiServiceStore` tidak seragam: `catalog(user)` vs `save(input, user)` / `execute(input, user)`.
  - Batas maksimum 5 role di-hardcode di 2 tempat (`backend/src/roles.ts:113` dan `app/role-manager.tsx:165`) tanpa konstanta bersama.
- **ESLint Warning (`P3`):** 1 warning tersisa pada `backend/src/aspi-session-manager.ts:20:70` (parameter `_environment` tidak terpakai).
- **Overengineering Check:** Secara umum codebase **tidak overengineered** — justru beberapa bagian terlalu terkonsentrasi (under-modularized seperti `app.ts`). Penambahan lapisan abstraksi harus tetap pragmatis sesuai kebutuhan modul.

---

## 14. Dependency, Configuration, dan Deployment Findings

### [DEP-01] Bug Deployment Vercel: File Runtime Hilang dari `includeFiles` & Hardcoded Path Browser Windows
- **Kategori:** Deployment Configuration Bug  
- **Prioritas:** **P1 — High** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `vercel.ts:8`, `backend/src/documentation-reader.ts:41`, `backend/src/database.service.ts:49`, `backend/src/pdf-browser.ts:46-77`  
- **Kondisi Existing & Akar Masalah:**  
  1. `vercel.ts:8` menyertakan `app/scenario-catalog.json` dan `@sparticuz/chromium/bin/**`, namun **tidak menyertakan `app/snap-spec-catalog.json`** (dibaca saat runtime oleh `documentation-reader.ts:41`) dan **tidak menyertakan `migrations/**`** (dibaca saat cold start oleh `database.service.ts:49`). Pada serverless bundle Vercel, pembacaan file yang tidak terdaftar di `includeFiles` dapat gagal dengan `ENOENT`.
  2. `backend/src/pdf-browser.ts:46-77` men-hardcode path executable Chrome/Edge Windows (`C:\Program Files\...`) tanpa fallback ke `@sparticuz/chromium` di Linux/Vercel — berbeda dengan `backend/src/aspi-session-manager.ts:101-106` yang sudah mendukung `@sparticuz/chromium`. Akibatnya capture PDF Dev Site gagal pada deployment Vercel/Linux.
- **Rekomendasi:** Tambahkan `app/snap-spec-catalog.json` dan `migrations/**` ke `vercel.ts` `includeFiles`, dan samakan resolusi executable browser di `pdf-browser.ts` dengan mekanisme `@sparticuz/chromium` di `aspi-session-manager.ts`.

---

### [DEP-02] Vulnerability pada Transitive DevDependencies & Unused Production Dependency
- **Kategori:** Dependency Hygiene & Security  
- **Prioritas:** **P2 — Medium** (unused `motion`) / **P3 — Low** (dev-only CVE) | **Status Verifikasi:** **Confirmed (`npm audit`)** | **Risiko Regression:** Rendah  
- **Bukti Tooling:**
  - `npm audit --omit=dev --json`: **0 vulnerabilities** pada 172 production dependencies.
  - `npm audit --json` (termasuk devDependencies):
    - `cross-spawn` `7.0.0–7.0.6` — **Critical** (GHSA-ghv9-86vm-4v8m / CWE-78 Windows command injection, transitive devDep).
    - `minimatch` `7.4.0–11.0.7` — **High/Moderate** (GHSA-cf2h-pxjq-68xw / GHSA-c859-jr93-m5j4, transitive devDep).
  - `motion@^14.14.0` terdaftar di `dependencies` (production) namun **0 import** di seluruh kode.
- **Rekomendasi:** Hapus `motion` dari `dependencies` (kecuali memang direncanakan segera dipakai), dan perbarui lockfile/override secara selektif untuk menambal `cross-spawn` dan `minimatch` tanpa major upgrade otomatis yang berisiko regresi.

---

### [DEP-03] Dokumentasi Setup & `.env.example` Tidak Sinkron dengan Runtime Aktual
- **Kategori:** Configuration & Documentation  
- **Prioritas:** **P3 — Low** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Nol  
- **Lokasi:** Root repository (tidak ada `README.md`), `.env.example`  
- **Kondisi Existing & Akar Masalah:**  
  1. Tidak ada `README.md` di root repository untuk onboarding developer dan panduan deployment.
  2. `.env.example` tidak mendokumentasikan 10+ environment variable aktual yang dibaca backend, antara lain: `AUTOSNAP_WORKSPACE_ALLOW_PRIVATE`, `AUTOSNAP_COOKIE_SECURE`, `AUTOSNAP_DATABASE_URL`, `AUTOSNAP_DEPLOYMENT_ROLE`, `AUTOSNAP_EDGE_PATH`, serta variabel `AUTOSNAP_PDF_*`.
- **Rekomendasi:** Lengkapi `.env.example` dengan komentar aman (tanpa nilai asli) dan tambahkan `README.md` ringkas yang merefleksikan arsitektur dan skrip operasional aktual.

---

## 15. Design System dan UI Component Findings

Berdasarkan pemeriksaan `DESIGN.md` (AutoSNAP Studio) terhadap seluruh 49 file `.tsx` dan `app/globals.css`:

### [UI-01] Adopsi `AppModal` & `FormField` Tidak Konsisten — 14+ Modal Hand-Rolled Tanpa Focus Trap
- **Kategori:** Design System Compliance & Accessibility  
- **Prioritas:** **P2 — Medium** | **Status Verifikasi:** **Confirmed** | **Risiko Regression:** Rendah  
- **Lokasi:** `app/app-modal.tsx`, `app/confirm-dialog.tsx`, `app/form-field.tsx` (0 usages) vs raw `<div className="modal-backdrop">` di: `app/page.tsx`, `app/dashboard.tsx`, `app/role-manager.tsx`, `app/user-management.tsx`, `app/master-data.tsx`, `app/connection-form.tsx`, `app/documentation-import.tsx`, `app/sim-provider-detail.tsx`, `app/client-simulator-panel.tsx`, `app/testing-panel.tsx`.
- **Kondisi Existing & Akar Masalah:**  
  `DESIGN.md` telah menstandarkan `AppModal`, `ConfirmDialog`, dan `FormField` (`DESIGN.md:254`). Namun:
  1. `AppModal` (yang sudah memiliki focus trap, Escape key handling, dan focus restoration) belum digunakan di 14+ dialog lain yang masih merender `<div className="modal-backdrop">` secara manual sehingga kehilangan aksesibilitas keyboard/focus trap.
  2. `app/form-field.tsx` telah dibuat dan didokumentasikan di `DESIGN.md`, tetapi **belum dipakai satu kali pun** di seluruh halaman.
- **Rekomendasi:** Migrasikan secara bertahap seluruh dialog raw `modal-backdrop` ke `AppModal` / `ConfirmDialog`, dan putuskan untuk mengadopsi `FormField` pada form Master Data / User / Workspace atau hapus dari `DESIGN.md` & repo jika tidak dibutuhkan.

### [UI-02] Kekuatan Design System yang Sudah Baik
- **Zero inline styles & zero hardcoded hex colors:** Seluruh `app/*.tsx` menggunakan class token dari `app/globals.css` (`0` kemunculan `style={{}}` dan `0` warna hex literal di TSX).
- **Sentralisasi ikon & aksi:** `app/action-registry.ts`, `app/table-controls.tsx`, dan `app/json-value-table.tsx` menunjukkan arah modularitas yang sangat baik dan selaras dengan `DESIGN.md`.
- **Catatan CSS:** `app/globals.css` memiliki 352 class kustom; setelah menyaring class dinamis (`method-*`, `type-*`, `json-*`, `not_executed`), tersisa ~15–20 class peninggalan (seperti `.service-editor-docs`, `.progress-modal`, `.primary-button`, `.danger-button`) yang layak diverifikasi dan dibersihkan.

---

## 16. Automated Testing dan Coverage Findings

### Hasil Baseline Pengujian

| Command | Hasil Aktual | Catatan |
|---|---|---|
| `npm run lint` | **Pass** (0 errors, 1 warning) | Warning: `_environment` unused di `backend/src/aspi-session-manager.ts:20`. |
| `npx tsc --noEmit` | **Pass** (0 errors) | Frontend + Next.js types valid. |
| `npx tsc -p backend/tsconfig.json --noEmit` | **Pass** (0 errors) | Backend types valid. |
| `npm run build` | **Pass** (Next.js compiled in 2.9s) | Routes: `/`, `/_not-found`, `/api/autosnap`. |
| `npm test` | **168 / 168 Passed** (0 fail, 0 skip, 248.8s) | Menggunakan PGlite + mock server; tanpa ketergantungan bank production. |
| Empirical Audit Harness #1 (SSRF, OTP Lockout, Privilege, Simulator Timestamp) | **4 Bug Kritis/High Terkonfirmasi** | Membuktikan SSRF bypass, OTP lockout=0 pasca 6 salah, `api_workspace` diblokir dari `history`, dan timestamp negative test tertimpa. |
| Empirical Audit Harness #2 (Dynamic Manual API Service via Mock HTTP Server) | **Partial Pass + 2 Bug Terkonfirmasi** | Positive/negative HTTP 201 & 400 + path/query/external_id/persistence lulus; generator `timestamp` gagal 400 dan managed signature gagal karena `profile = null`. |

### Kualitas Test Suite & Critical Coverage Gaps

- **Area yang sudah teruji kuat:** PDF evidence verification & fingerprint (`evidence-verification`), ASPI retry/session lease, QuickJS Workspace Function sandbox isolation, serta dasar RBAC.
- **Celah Pengujian Kritis (yang menyebabkan bug lolos meski 168/168 hijau):**
  1. **OTP 5-Attempt Lockout (`tests/password-reset.test.mjs`):** Hanya menguji 1 OTP salah — tidak pernah menguji percobaan ke-5/ke-6 sehingga bug `ROLLBACK` lolos (**BUG-01**).
  2. **SSRF Security Boundaries:** Tidak ada test untuk loopback di `NODE_ENV=production`, IPv4-mapped IPv6 (`::ffff:169.254.169.254`, `::ffff:10.0.0.1`), maupun SSRF pada remote signer & Client Simulator (**SEC-01**).
  3. **Frontend–Backend Save Round-Trip (`ApiServiceManager`):** Tidak ada contract/integration test yang mensimulasikan payload tepat yang dikirim `ApiServiceManager.save()` lalu memverifikasi `scenario.body`, `parameters`, dan `scripts` tidak hilang (**FBD-01**).
  4. **Operator-Only Privilege Matrix:** Tidak ada test yang memverifikasi user dengan **hanya** `api_workspace` dapat membaca history eksekusinya sendiri (**FBD-02**) serta tidak menerima Master Data sensitif dari `GET /autosnap` (**SEC-02**).
  5. **Client Simulator Negative Timestamp Test:** Tidak ada test yang memastikan override timestamp kadaluarsa dikirim apa adanya ke mock HTTP server (**REQ-03**).
  6. **API Workspace Timestamp Generator & Managed Signature:** Tidak ada test end-to-end untuk header `source: "generator", generator: "timestamp"` (**REQ-01**) maupun managed signature pasca penghapusan `workspace_profiles` (**REQ-02**).
  7. **Browser E2E UI Test:** Test yang ada bersifat backend/API integration test (Node `node:test`); belum ada E2E UI flow test (Playwright terhadap browser app) untuk mendeteksi bug UI seperti **FBD-01** dan **FBD-03**.

---

## 17. Audit Coverage Matrix

| Area / Modul | Direktori / File / Entitas | Status Pemeriksaan | Metode Verifikasi | Catatan |
|---|---|---|---|---|
| **Git, Config & Tooling** | `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vercel.ts`, `.env.example`, `AGENTS.md`, `DESIGN.md` | **Tested** | Manual review + `lint`, `tsc`, `build`, `npm audit` | Root `README.md` tidak ada. |
| **Backend Entry, Auth & RBAC** | `backend/src/main.ts`, `server.ts`, `vercel-handler.ts`, `app.ts`, `auth.ts`, `accounts.ts`, `roles.ts`, `privileges.ts`, `password-reset.ts`, `rate-limit.ts`, `recaptcha.ts`, `crypto.ts` | **Tested** | Full manual review + `npm test` + empirical harness (OTP lockout, RBAC matrix) | P0 ditemukan di `password-reset.ts` & `app.ts` (`GET /autosnap`). |
| **Master Data & Docs** | `backend/src/records.ts`, `master-data-list.ts`, `master-data-reference.ts`, `documentation-reader.ts`, `connection.ts`, `header-profile.ts` + `app/master-data.tsx`, `connection-form.tsx`, `sim-provider-detail.tsx`, `documentation-import.tsx` | **Reviewed** | Full backend review + frontend inspection + AST analysis | Duplikasi `publicRecord`/`toPublic`, `snap-spec-catalog.json` hilang di `vercel.ts`. |
| **API Workspace & Functions** | `backend/src/api-workspace.ts`, `api-service-store.ts`, `api-service.ts`, `api-workspace-core.ts`, `workspace-function.ts`, `workspace-function-worker.ts` + `app/api-workspace.tsx`, `api-service-manager.tsx`, `service-scenarios.tsx`, `workspace-scenarios.tsx`, `workspace-function.tsx` | **Tested** | Full manual review + Mock HTTP Server E2E harness + SSRF empirical test | P0 SSRF + P1 `save()` data loss, `timestamp` generator mati, `profile = null`. |
| **Client Simulator** | `backend/src/simulator-run.ts`, `simulator-signing.ts`, `client-simulator-scenarios.ts`, `aspi-client-simulator.ts` + `app/client-simulator-panel.tsx`, `client-simulator-scenarios.ts` | **Tested** | Full manual review + empirical test `ensureFutureTimestamp()` + `npm test` | P1 timestamp overwrite, hardcoded Bank Sumut/Batubara, SSRF check kurang. |
| **Dev Site Client & ASPI Evidence** | `backend/src/portal-engine.ts`, `run-engine.ts`, `aspi-session-manager.ts`, `aspi-evidence.ts`, `aspi-report-navigation.ts`, `run-evidence.ts`, `evidence-verification.ts`, `evidence-archive.ts`, `pdf-browser.ts`, `report-builder.ts` + `app/testing-panel.tsx`, `testing-shared.tsx` | **Partially Verified** | Full manual review + `npm test` (unit/mock) | Portal ASPI eksternal & browser PDF produksi tidak di-hit (sesuai batasan audit). |
| **History & Dashboard** | `backend/src/history.ts`, `list-users.ts` + `app/dashboard.tsx`, `app/page.tsx` | **Tested** | Manual review + empirical privilege test + `npm test` | P1 privilege bug `api_workspace` → `history`. |
| **Shared UI & Design System** | `app/globals.css`, `app/app-modal.tsx`, `confirm-dialog.tsx`, `form-field.tsx`, `action-registry.ts`, `table-controls.tsx`, `json-value-table.tsx`, `api/autosnap/route.ts` | **Reviewed** | Manual review + AST/regex CSS & inline-style scan | 14+ raw modal, `form-field.tsx` 0 usage, proxy drop `User-Agent`. |
| **Database Schema & Migrations** | `migrations/001..030` (30 files) + `supabase/migrations/` (30 files) + `backend/src/database.service.ts` | **Partially Verified** | Full SQL diff & query cross-ref + PGlite execution | Live production Supabase DB tidak diinspeksi (read-only/isolated audit). |
| **Automated Tests** | `tests/*.test.mjs` (41 files) | **Tested** | Full `npm test` execution (168/168) + assertion quality review | Celah coverage penting teridentifikasi di Bagian 16. |
| **Scripts & Docs** | `scripts/` (38 files), `docs/` (34 files) | **Partially Verified** | Inventory & cross-reference check untuk dead-code verification | Tidak dijalankan secara massal; diverifikasi agar tidak false-positive dead code. |

---

## 18. Prioritized Remediation Roadmap

Urutan pengerjaan disusun berdasarkan **risiko keamanan → keutuhan data & fungsi utama → stabilitas deployment → maintainability**, dengan memperhatikan ketergantungan antarperbaikan.

### Fase 1 — Immediate Hotfix (P0 — Critical, Target: Sebelum Rilis Berikutnya)
1. **[SEC-01] Tutup Celah SSRF di API Workspace & Simulator** (`effort: S–M`, `regression risk: rendah`):
   - Perbaiki `privateAddress()` & `metadataAddress()` di `backend/src/api-workspace-core.ts` (blokir loopback di production, normalisasi IPv4-mapped IPv6).
   - Terapkan satu helper `safeFetch()` dengan DNS validation pada `ApiServiceStore`, `applyRemoteSnapSignatures()`, `simulator-run.ts` (`httpJson`), dan `hitApiSignature()`.
   - Tambahkan unit test SSRF komprehensif (IPv4, IPv6, IPv4-mapped IPv6, loopback dev vs prod).
2. **[BUG-01] Perbaiki Rollback Counter OTP Password Reset** (`effort: S`, `regression risk: rendah`):
   - Pisahkan atau commit `UPDATE attempts = attempts + 1` sebelum melempar error di `backend/src/password-reset.ts`.
   - Tambahkan test 5+ percobaan OTP salah berturut-turut di `tests/password-reset.test.mjs`.
3. **[SEC-02] Scope `GET /autosnap` Berdasarkan Privilege User** (`effort: S`, `regression risk: rendah–sedang`):
   - Filter `autosnap_records` sesuai modul yang dimiliki user di `backend/src/app.ts:136-146`.
   - Verifikasi setiap tab frontend hanya bergantung pada record sesuai privilegenya.

### Fase 2 — Core Functional & Deployment Fixes (P1 — High)
4. **[FBD-01] Perbaiki Data Loss `ApiServiceManager.save()`** (`effort: M`, `regression risk: sedang`):
   - Kirim `body: row.body` di setiap skenario; pertahankan `source`/`generator` header; tambahkan input `parameters` minimal agar cocok dengan validasi backend.
5. **[REQ-01] Aktifkan Generator `X-TIMESTAMP` di `applyScripts()`** (`effort: S`, `regression risk: rendah`):
   - Implementasikan generasi ISO-8601 (`+07:00` + offset) sebelum tahap kalkulasi signature, tetap hormati override/blocked header.
6. **[REQ-02] Selesaikan Arsitektur Kredensial API Workspace Pasca-Drop `workspace_profiles`** (`effort: M`, `regression risk: sedang`):
   - Putuskan apakah API Workspace memakai profil Master Data (`sim_provider`) atau sepenuhnya melalui `workspace_functions`, lalu bersihkan seluruh kode `ProfileMaterial` / `config.credential` yang mati.
7. **[REQ-03] Lindungi Input Timestamp Negative Testing di Client Simulator** (`effort: S`, `regression risk: rendah`):
   - Jangan timpa `overrides.timestamp` yang eksplisit diisi pengguna di `simulator-run.ts:203`.
8. **[FBD-02 & FBD-03] Perbaiki Privilege `api_workspace` → `history` & Menu Ubah Password** (`effort: S`, `regression risk: rendah`):
   - Tambahkan `api_workspace` di `can(user, "history", "view")` dan buka tombol `"Ubah password"` di `app/page.tsx:86` untuk semua user login.
9. **[DEP-01, ARC-04, SEC-03] Perbaiki Konfigurasi Vercel, Proxy `User-Agent`, `pdf-browser.ts`, & reCAPTCHA IP** (`effort: S`, `regression risk: rendah`):
   - Tambahkan `app/snap-spec-catalog.json` & `migrations/**` ke `vercel.ts`; teruskan `User-Agent` di `app/api/autosnap/route.ts`; tambahkan fallback `@sparticuz/chromium` di `pdf-browser.ts`; pakai `clientAddress(req)` di `verifyRecaptcha()` dan `safeEqual` di `setupToken`.
10. **[HBL-01 s.d. HBL-04] Konfigurasi-Driven Refactor untuk Hardcoded Logic Bank Sumut / Balance Inquiry** (`effort: M–L`, `regression risk: sedang`):
    - Pindahkan aturan header wajib, path signer, `channelId` default, dan aturan mutasi skenario ke Master Data / katalog deklaratif.

### Fase 3 — Structural & Technical Debt Cleanup (P2 — Medium)
11. **[DB-01 s.d. DB-04] Schema Cleanup & Sinkronisasi Migrasi**:
    - Hentikan dual-write `autosnap_api_request_history`; sinkronkan index/RLS drift `015` dengan migration idempoten baru; rapikan `030` agar idempoten; jadwalkan drop 6+2 tabel mati.
12. **[DUP-01 s.d. DUP-09] Konsolidasi Single Source of Truth**:
    - Buat `shared/` untuk pure modules lintas FE/BE (`privileges`, `client-simulator-scenarios`, `evidence-filename`), dan konsolidasikan `toPublicRecord`, `normalizeRsaPem`, `escapeLike`, `snap-time`, serta `snap-crypto`.
13. **[ARC-01 & ARC-02] Pecah `backend/src/app.ts` & Putus Circular Dependency ASPI**:
    - Pecah controller berdasarkan domain modul + NestJS Auth/Privilege Guard + DI untuk `ApiWorkspace`; pisahkan leaf helper ASPI.
14. **[PERF-01 s.d. PERF-03] Optimasi Bootstrap, Cold Start, & Row Locking**:
    - Hilangkan 500 `runs` dari `GET /autosnap`; buat `upgradeDevSiteModel()` one-time; persempit `FOR UPDATE` di `accounts.ts:61`.
15. **[UI-01 & DC] Standarisasi Modal, Cleanup Dead Files & Unused `motion`**:
    - Migrasikan 14+ modal ke `AppModal`; adopsi atau hapus `app/form-field.tsx`; hapus 4 file mati lainnya + dependency `motion`.

### Fase 4 — Polish & Documentation (P3 — Low)
16. Tambahkan root `README.md`, lengkapi `.env.example`, perbaiki 1 ESLint warning di `aspi-session-manager.ts:20`, perbarui transitive devDeps (`cross-spawn`, `minimatch`), seragamkan signature method `ApiServiceStore`, dan tambahkan E2E Playwright test untuk critical UI flows.

---

## 19. Implementasi yang Sudah Baik dan Perlu Dipertahankan

Tidak semua bagian AutoSNAP bermasalah; beberapa fondasi berikut sudah dibangun dengan sangat baik dan **layak dipertahankan**:

1. **Workspace Function Sandbox (`backend/src/workspace-function.ts` & `workspace-function-worker.ts`):** Eksekusi skrip dinamis pengguna menggunakan QuickJS WASM di dalam `worker_threads` terpisah dengan batas memori, timeout, dan pembatasan akses host — keputusan arsitektur keamanan yang solid dan jauh lebih aman dibanding `vm` / `eval`.
2. **Evidence Provenance & Integrity Verification (`backend/src/evidence-verification.ts`):** Verifikasi konten PDF ASPI menggunakan fingerprint, metadata matching, dan backup table memberikan jaminan auditability yang kuat untuk dokumen bukti pengujian.
3. **Cryptographic Storage & Secret Redaction (`backend/src/crypto.ts` & `history.ts`):** AES-256-GCM dengan IV acak, password hashing kuat dengan `timingSafeEqual`, session token di-hash SHA-256 sebelum disimpan di DB, serta redaction header sensitif pada riwayat pengujian.
4. **Parameterized SQL Queries:** Konsistensi 100% dalam menggunakan bound parameters (`$1..$n`) di seluruh backend mencegah SQL injection secara sistematis.
5. **Negative Testing Semantics di API Workspace:** Penilaian status `PASSED`/`FAILED` sudah mengikuti `expectedHttpStatus` / `expectedResponseCode` yang dikonfigurasi, bukan sekadar memperlakukan HTTP 4xx/5xx sebagai kegagalan.
6. **Clean CSS Token Discipline (`app/*.tsx`):** Zero inline `style={{}}` dan zero hardcoded hex color pada TSX membuat konsistensi tema AutoSNAP Studio mudah dijaga.
7. **Isolated Test Infrastructure (PGlite + `node:test`):** 168 test dapat berjalan deterministik tanpa memerlukan koneksi database production atau bank eksternal.

---

## 20. Keterbatasan Audit dan Kesimpulan

### Keterbatasan Audit
1. **Tidak Ada Akses ke Database Production (Supabase):** Pemeriksaan schema dan integritas data dilakukan berdasarkan 60 file SQL (`migrations/` + `supabase/migrations/`), query source code, dan eksekusi nyata pada PGlite. Kemungkinan data aktual di production (mis. orphan rows atau perbedaan manual di dashboard Supabase) tidak diverifikasi langsung.
2. **Tidak Ada Pengujian Live ke Bank / Portal ASPI Eksternal:** Sesuai aturan keamanan, seluruh verifikasi eksekusi HTTP menggunakan mock HTTP server lokal dan PGlite; perilaku spesifik halaman ASPI production saat ini tidak diuji secara live.
3. **Audit UI Bersifat Statis & Struktural:** Komponen frontend, CSS, dan alur state diaudit secara menyeluruh melalui pembacaan kode dan analisis AST, namun tidak dilakukan visual/browser E2E test terhadap running dev server pada tahap ini.
4. **Working Tree Uncommitted:** Audit mencerminkan kondisi aktual working tree saat ini (termasuk penghapusan fitur Postman Import dan penambahan `workspace-function` yang belum di-commit).

### Kesimpulan Akhir

AutoSNAP memiliki fondasi teknis yang kuat — terutama pada isolasi sandbox QuickJS, verifikasi bukti PDF ASPI, kriptografi penyimpanan secret, serta test suite yang cepat dan deterministik. Namun, aplikasi **belum sepenuhnya aman untuk skala produksi multi-role maupun sepenuhnya configuration-driven** karena adanya **3 temuan P0** (celah SSRF loopback/IPv4-mapped IPv6, kegagalan lockout OTP akibat transaction rollback, dan over-exposure Master Data di `GET /autosnap`) serta **8 temuan P1** (terutama silent data loss pada `ApiServiceManager.save()`, generator `X-TIMESTAMP` yang mati, managed signature yang terputus pasca-drop `workspace_profiles`, penimpaan timestamp negative-test di Client Simulator, dan ketidaklengkapan konfigurasi Vercel).

Dengan mengeksekusi **Fase 1 (P0)** dan **Fase 2 (P1)** pada Remediation Roadmap di atas terlebih dahulu — sebelum melakukan refactoring struktural besar pada Fase 3 — AutoSNAP dapat segera menutup celah keamanan kritis, memulihkan keutuhan fitur dinamis API Workspace & Client Simulator, serta siap berkembang untuk mendukung bank dan layanan SNAP baru tanpa perubahan source code yang tidak perlu.
