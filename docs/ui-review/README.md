# Audit dan modernisasi AutoSNAP Studio

1 Desember 2026 · Next.js 16.4.5, React 19.2.6, NestJS 11 · branch `main`

Pengujian SNAP bermula dari konfigurasi yang dimiliki atau diberikan kepada operator. Nilai bisnis Dashboard terletak pada kemampuan menelusuri hasil ke skenario, HTTP, dan bukti yang sesuai. Perubahan ini memberi tempat berbeda kepada pemilihan konfigurasi, eksekusi, dan pembacaan hasil.

## Alur aplikasi

| Modul | Masukan dan alur | Penyimpanan dan kontrol akses |
| --- | --- | --- |
| Master Data | Admin mengelola akun SNAP, Dev Site, endpoint, penyedia simulator, dan service Workspace. Dokumentasi dapat diimpor dan ditinjau sebelum dipakai. | Konfigurasi Dev Site dan simulator menggunakan `autosnap_records` dan relasi induk. Managed service menyimpan konfigurasi dan skenario di `autosnap_api_services`. |
| User Management | Peran menghubungkan pengguna dengan menu dan service. Sidebar membaca privilege yang diberikan. | Nest memeriksa privilege, peran dan grant saat menjalankan aksi. Tabel role, user, role service, dan grant menyimpan hubungan ini. Tiga peran sistem dihitung dalam batas lima peran. |
| API Workspace | Operator memilih service dan skenario. Browser mengirim ID service, ID skenario, perubahan header, parameter, dan body. Server memuat konfigurasi, membentuk URL, mengisi nilai, menjalankan fungsi signing yang sesuai, lalu mengirim request. | Server memeriksa grant dan status aktif. Validasi menggunakan respons aktual sebelum penyensoran. Run bersama dan exchange yang sudah disensor ditulis dalam satu transaksi. Ukuran dan waktu yang ditampilkan berasal dari eksekusi. |
| Dev Site Client | Pilihan akun SNAP, Dev Site, endpoint, dan konfigurasi service menentukan workflow akses token, signature, pengiriman, evaluasi, dan pengambilan PDF resmi. | Run merekam operator, progres, hasil, dan referensi bukti. Lease akun mencegah pemakaian bersamaan untuk otomasi portal. |
| Client Simulator | Penyedia menentukan service, konfigurasi signing, dan skenario yang tersedia. Operator menjalankan skenario dan dapat membuka hasil serta bukti dari riwayat. | Run simulator masuk ke riwayat bersama dengan mode tersendiri. Pengambilan ulang bukti mengikuti mekanisme run dan lease yang sudah ada. |
| History Testing dan Dashboard | Filter periode WIB, modul, status, dan cakupan operator diteruskan ke `getHistory`. Dashboard membawa rentang dan filter ke modul asal. | Ringkasan, daftar, jumlah total, dan bukti berasal dari backend. Akses riwayat seluruh pengguna diperiksa terpisah dari akses menjalankan modul. |

Frontend memanggil route Next `/api/autosnap`. Route membatasi ukuran body, meneruskan sesi, dan menghubungi Nest melalui konfigurasi server. Schema produksi mengikuti migrasi Supabase. Suite lokal memakai mirror SQL dan PGlite. Tidak ada migrasi yang diterapkan ke database bersama.

## Temuan dan implementasi

| Temuan pada baseline | Perubahan |
| --- | --- |
| Sembilan kartu Dashboard memberi bobot yang sama pada tujuan modul dan status hasil. Nilai awal tampak seperti hitungan nol. | Jumlah pengujian per modul menjadi tiga kartu sesuai akses. Enam status menjadi filter tersendiri. Tanda pisah menunjukkan ringkasan yang belum tersedia. Tautan ke modul menghormati privilege. |
| Warna kontrol dan editor berulang di CSS. Sidebar ponsel mengambil lebar editor dan daftar service memiliki tinggi minimum walaupun isinya pendek. | Token warna semantik, tipografi, radius, elevasi, ukuran, dan motion dipusatkan dalam CSS. Navigasi ponsel menjadi baris atas. Katalog dan editor menumpuk pada viewport sempit. |
| Draft skenario hilang saat beralih ke History. Backend menerima parameter tetapi editor skenario belum mengirimkannya. | Tab request menyajikan Params, Authorization, Headers, Body, Script, dan Settings. Draft tetap tersedia selama service yang sama terbuka. Pengiriman memakai kontrak `workspaceExecute` yang sudah ada. |
| Viewer membaca salinan header mentah walaupun jalur History menyensor header. | Browser menerima baris header dan body yang mengikuti penyensoran exchange. Header berulang dipertahankan sebagai baris terpisah. Test memeriksa respons sampai ke payload yang diterima browser. |
| Tombol Kembali berupa ikon tanpa nama. Beberapa handler Escape dapat aktif bersamaan pada dialog bertumpuk. | Tombol Kembali mendapat nama aksesibel. Lapisan aktif menangani Tab dan Escape, mematuhi kondisi busy dan mengembalikan fokus ke pemicu. Dialog bersama mempunyai ID judul unik. |
| Daftar memuat dengan sedikit konteks. Master Data memiliki dukungan urutan server yang belum tersedia di toolbar. | Tabel bersama menampilkan skeleton, pesan kosong, dan error. Urutan nama maupun pembaruan berlaku untuk seluruh hasil sebelum pagination. |
| Panel Dev Site menampilkan pesan kosong dalam objek JSON sehingga menyerupai respons API. | Panel kosong memberi satu petunjuk. JSON dan angka hasil ditampilkan sesudah tersedia run. Jenis pengujian wajib berada bersama pilihan utama. |
| Pembuatan peran belum membatasi jumlah role. | Transaksi pembuatan mengunci baris peran sistem sebelum menghitung dan menulis. UI menjelaskan batas ketika tercapai. Peran yang sudah ada tetap dapat diedit. |

Pemilihan palet dan ukuran kontrol mempertahankan AutoSNAP Studio. Prinsip yang diambil dari referensi adalah pemisahan navigasi dari data, kontras permukaan, dan kejelasan aksi keyboard. [Stripe Dashboard](https://docs.stripe.com/dashboard/basics) · [Linear](https://linear.app/docs/display-options) · [Vercel Geist](https://vercel.com/geist/introduction) · [Raycast List](https://developers.raycast.com/api-reference/user-interface/list) · [Supabase Tables](https://supabase.com/docs/guides/database/tables)

Susunan respons mengelompokkan body, header, waktu, dan ukuran. Tombol ikon memiliki nama tindakan. Tab editor mendukung panah, Home, dan End. [Postman](https://learning.postman.com/docs/use/send-requests/response-data/responses/) · [GitHub Primer](https://primer.style/product/components/icon-button/accessibility/) · [WAI-ARIA Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)

## Pemeriksaan

| Pemeriksaan | Baseline | Setelah implementasi |
| --- | --- | --- |
| Build backend dan Next production | Lulus | Lulus |
| TypeScript | Lulus melalui build | Lulus melalui build dan `tsc --noEmit --incremental false` |
| ESLint | 5 error Hooks, 1 warning parameter tidak terpakai | 0 error, 1 warning lama pada `_environment` di `aspi-session-manager.ts` |
| Automated tests | 158 lulus, 1 gagal, 0 dilewati | 160 lulus, 0 gagal, 0 dilewati |
| axe-core pada enam tampilan utama | Tidak diukur | 0 pelanggaran terdeteksi pada 12 kombinasi tampilan desktop dan ponsel dengan axe-core 4.11.4 dan tag WCAG A/AA yang dipilih |
| Layout sesudah perubahan | Screenshot pembanding tersedia di bawah | Keenam modul diperiksa pada lebar 320, 390, 768, 1100, dan 1920 px. Lebar konten utama tidak melebihi viewport panel pada seluruh 30 kombinasi. |

Audit ponsel pertama menemukan area gulir tabel History belum bisa difokuskan di Dashboard, Dev Site Client dan Client Simulator. Area riwayat kini memiliki nama dan fokus keyboard. Sesudah koreksi fokus terakhir, build produksi, empat test regresi UI, serta audit desktop dan ponsel dijalankan ulang dan lulus.

Kegagalan test awal berasal dari assertion label skenario token tidak valid di `master-data-list.test.mjs`. UI menyebut *Access Token*. Assertion sekarang memeriksa pasangan label aktual dan nilai opsi. Tambahan pengujian mencakup persaingan dua pembuatan role pada slot terakhir, fokus dialog bertumpuk, navigasi keyboard, parameter dan body yang benar-benar terkirim, persistensi draft antar-tab, serta penyensoran pada respons langsung.

## Perbandingan visual

Screenshot menggunakan build produksi lokal, Chrome headless, skala yang sama untuk setiap pasangan, dan fixture sintetis. Mayoritas daftar sengaja kosong untuk membandingkan state awal operator. Screenshot desktop menggunakan 1440 × 900 dan screenshot ponsel menggunakan 390 × 844.

| Tampilan | Sebelum | Sesudah |
| --- | --- | --- |
| Dashboard | [Sebelum](before/dashboard.png) | [Sesudah](after/dashboard.png) |
| API Workspace | [Sebelum](before/workspace.png) | [Sesudah](after/workspace.png) |
| Master Data | [Sebelum](before/master-data.png) | [Sesudah](after/master-data.png) |
| User Management | [Sebelum](before/users.png) | [Sesudah](after/users.png) |
| Dev Site Client | [Sebelum](before/dev-site.png) | [Sesudah](after/dev-site.png) |
| Client Simulator | [Sebelum](before/simulator.png) | [Sesudah](after/simulator.png) |
| Dashboard ponsel | [Sebelum](before/dashboard-mobile.png) | [Sesudah](after/dashboard-mobile.png) |
| API Workspace ponsel | [Sebelum](before/workspace-mobile.png) | [Sesudah](after/workspace-mobile.png) |

Alur tambahan menggunakan skenario negatif dengan target HTTP 403. Viewer memperlihatkan status lulus saat respons memenuhi ekspektasi tersebut. [Editor skenario bertingkat](after/scenario-dialog.png) · [Request dan hasil pada layar lebar](after/workspace-response.png)

## Berkas yang disentuh dalam pekerjaan ini

| Area | Berkas |
| --- | --- |
| Sistem desain dan komponen | `DESIGN.md`, `app/globals.css`, `app/button.tsx`, `app/icon-button.tsx`, `app/copy-button.tsx`, `app/tabs.tsx`, `app/app-modal.tsx`, `app/modal-back.tsx`, `app/data-table.tsx` |
| Navigasi, Dashboard, dan riwayat | `app/page.tsx`, `app/dashboard.tsx`, `app/use-history.ts` |
| Workspace dan konfigurasi service | `app/api-workspace.tsx`, `app/workspace-scenarios.tsx`, `app/api-service-manager.tsx`, `app/api-service-documentation.tsx`, `backend/src/api-service-store.ts` |
| Administrasi dan pengujian | `app/master-data.tsx`, `app/user-management.tsx`, `app/role-manager.tsx`, `app/testing-panel.tsx`, `app/client-simulator-panel.tsx`, `app/testing-shared.tsx`, `app/testing-progress.tsx`, `backend/src/roles.ts` |
| Test dan dokumentasi | `tests/accounts.test.mjs`, `tests/api-service.test.mjs`, `tests/api-workspace-ui.test.mjs`, `tests/master-data-list.test.mjs`, `docs/data-sources.md`, `docs/api-service-workspace.md`, `docs/ui-review/` |

Baseline berasal dari working tree yang sudah berisi 14 berkas terlacak dengan perubahan lokal dan satu komponen skenario baru. Sebagian berkas di tabel sudah memiliki perubahan pengguna saat audit dimulai.

## Temuan terpisah dan batas verifikasi

**Nilai bawaan skenario perlu penanganan khusus sebelum menyimpan kredensial asli di sana.** Model konfigurasi yang ada menyediakan penyimpanan terenkripsi untuk secret header service, tetapi nilai bawaan header per skenario memakai peta nilai terpisah. Peta ini dapat ikut dalam katalog operator dan snapshot skenario di History. Penyensoran respons langsung tidak mengubah penyimpanan konfigurasi tersebut. Gunakan nilai uji sintetis di field bawaan skenario sampai jalur penyimpanan, pengeditan, dan pembacaan data lama ditangani bersama.

Pemeriksaan visual memakai fixture dan pengujian integrasi lokal. Login portal ASPI aktual, waktu unduh PDF pada beban produksi, jaringan bank dan perilaku Supabase bersama belum diverifikasi. Pemeriksaan aksesibilitas mencakup enam modul pada desktop dan ponsel serta alur keyboard terpilih. Pengujian pembaca layar manual dan pemeriksaan seluruh variasi data tetap berada di luar cakupan hasil axe tersebut.
