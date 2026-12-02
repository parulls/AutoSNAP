# Refinement AutoSNAP, 1–2 Desember 2026

Checkout awal berada di `main`, sama dengan `origin/main` pada `921dda4`. Working tree bersih. Aplikasi memakai Next.js 16.4.5, React 19.2.6, NestJS 11.2.8 dan PostgreSQL. Pengujian database lokal memakai PGlite. Antarmuka tetap memakai komponen dan token AutoSNAP Studio. Tidak ada dependensi baru.

## Dari Master Data sampai hasil pengujian

| Alur | Penyimpanan dan pemeriksaan |
|---|---|
| Service API Workspace | Master Data dan impor Postman menghasilkan satu operasi per `autosnap_api_services`. Konfigurasi JSONB berisi definisi header, parameter, body, autentikasi, signing dan skenario. |
| User Management | Akun AutoSNAP digunakan untuk login. Role, privilege modul, grant per akun dan grant per role menentukan siapa yang boleh mengakses atau menjalankan service. User SNAP adalah kredensial portal yang berbeda. |
| Eksekusi Workspace | Frontend mengirim service ID, scenario ID dan nilai runtime ke proxy Next. Nest memeriksa akses dan status aktif. Backend memilih ekspektasi dari skenario tersimpan, merakit request, menerapkan signing, memeriksa tujuan jaringan, mengirim HTTP dan membandingkan hasil. |
| Dev Site Client | Endpoint induk dan konfigurasi service terkait berada di `autosnap_records`. Parser dokumentasi mengisi metadata operasi yang dapat ditinjau operator. Detail membaca hasil yang sudah tersimpan. |
| Client Simulator | Penyedia, kredensial signing, service dan User SNAP dipakai untuk menjalankan alur simulator. Kunci Function menggunakan PEM multiline. Hit API memakai field kunci autentikasi tersendiri. |
| History dan Dashboard | Workspace, Dev Site dan simulator menulis hasil sesuai mode masing-masing ke `autosnap_runs`. Workspace juga menulis pertukaran tersanitasi ke `autosnap_api_request_history` dalam transaksi yang sama. Dashboard dan History membaca status hasil yang disimpan. |

## Perubahan dan akar masalah

| Bagian | Temuan dan implementasi |
|---|---|
| Kontrak service | Editor, dokumentasi, impor, katalog dan SQL masih membaca kategori serta deskripsi tingkat service. Keduanya dikeluarkan dari kontrak aktif. Deskripsi header dan skenario masih memiliki fungsi. |
| Body request | Daftar field wajib dan identitas hanya menambah konfigurasi pada template. Jenis dan template kini langsung tersedia. Request JSON divalidasi sintaksnya dan dikirim sebagai teks yang diberikan, termasuk properti kosong, null, false, 0 atau yang sengaja dihilangkan. Gunakan raw untuk mengirim JSON yang sengaja rusak. Validasi field dan schema response tetap tersedia untuk kontrak response. |
| Postman | Form dan backend membaca satu collection. Folder dan autentikasi turunan diproses oleh parser. URL, header, query, body dan signing menggunakan variabel collection yang tersedia. Pola signing SNAP yang dikenali dipetakan ke implementasi backend. Referensi environment yang tidak dapat dipenuhi memerlukan konfigurasi ulang. Variabel yang belum terisi dilaporkan, atau operasi dilewati jika definisinya tidak dapat divalidasi. Body urlencoded menjadi raw dengan content type yang sesuai. Importer memberikan peringatan saat melewati multipart. |
| User SNAP | `displayUsername` dahulu dipakai untuk label pilihan simulator. Identitas portal menggunakan email dan memiliki fallback untuk baris lama. Form pembuatan mewajibkan nama, email dan password. Edit mempertahankan ciphertext ketika password dikosongkan. Nama digunakan pada pilihan operator. Akun aplikasi di User Management tetap memiliki username. |
| Detail Dev Site Endpoint | Entry pilihan ringkas mengembalikan `data: {}`. Detail mengambil record service lengkap yang terkait melalui `parentId` dan sudah tersedia di state. Tombol muncul bila terdapat konfigurasi dokumentasi tersimpan. Modal menampilkan sumber, parameter, request schema, contoh body dan response per status sejauh tersedia. Teks dirender oleh React. Membuka detail tidak melakukan fetch eksternal. Konfigurasi yang ditinjau operator dapat berbeda dari versi terbaru di portal. Ringkasan dan contoh yang tidak disimpan oleh parser tidak direkonstruksi. |
| Layout | Header modal sebelumnya melekat ke tepi atas. Judul, grup keterangan dan tombol kini sejajar di tengah. Judul Request Header dikelompokkan dengan helper. Accordion menggunakan aliran vertikal agar keberadaan body, parameter dan hasil tidak memaksa panel berbagi baris grid. Panel mempunyai state independen, input dapat menyusut dan nilai panjang dapat membungkus. Tabel Response Header mempertahankan baris duplikat. |
| Label | Badge Workspace menampilkan status backend secara langsung. Tanda hubung pada label aplikasi dan pesan progres buatan AutoSNAP memakai karakter ASCII. Perubahan dilakukan pada literal sumber. Input pengguna, script, respons asli dan catatan historis tidak melewati transformasi karakter. |

## Token dan batas akses

Sebelumnya `ApiServiceStore.execute` membentuk `visibleBody` dari objek yang telah melewati redaction untuk penyimpanan. Viewer menampilkan hasil tersebut apa adanya. Kini pemeriksaan grant service, privilege Workspace dan status aktif dilakukan sebelum pengiriman. Privilege tambahan **Lihat kredensial pada response langsung API Workspace** menentukan siapa yang menerima body aktual dari eksekusinya. Admin memperoleh privilege ini melalui aturan peran yang ada. Akun lain dapat diberi privilege tersebut melalui pengelolaan akses. Memberikan akses History semua pengguna tidak memberi akses ke body aktual.

1. Definisikan header **Authorization** untuk service. Pada service impor dengan Bearer auth, field juga tersedia dari konfigurasi autentikasi.
2. Di API Workspace, buka skenario. Untuk service Bearer, isi **Bearer dummy-snap-token** dengan mengganti token dummy menggunakan token uji yang sah. Kolom runtime tidak melakukan substitusi `{{accessToken}}`. Token dapat diberikan oleh petugas yang berwenang atau diambil dari Response Body service token jika operator memiliki akses yang sesuai.
3. Jalankan skenario. Backend memprioritaskan override untuk eksekusi ini. Mengosongkan nilai menghilangkan header. Pada default rahasia gunakan **Kosongkan untuk request ini**. Reset mengembalikan bawaan. Workspace tidak menjalankan service token lain secara otomatis.
4. Pada hasil eksekusi, tab Response Body dan tombol salin menggunakan body yang sama. Untuk akun dengan akses biasa, viewer memberi keterangan ketika body disamarkan. Body teks bebas dan string JSON tunggal disamarkan dalam representasi terproteksi karena nilainya dapat berupa token tanpa nama field. Pengambilan body untuk viewer dibatasi 1 MB dan pemotongan ditandai.

Nilai header sensitif bawaan skenario baru disimpan dengan AES-256-GCM. API konfigurasi hanya mengembalikan penanda bahwa nilai telah diisi. History menyimpan identitas dan ekspektasi skenario. Nilai runtime, header sensitif, dan token yang dikenali disensor sebelum penyimpanan. Bukti Workspace menggunakan history tersebut. Log diagnostik eksekusi mencatat host, durasi, dan jenis kesalahan. Response langsung dikirim dengan `Cache-Control: no-store`.

## Database dan rilis

Migration `027_workspace_contract.sql` dan salinan di `supabase/migrations/20261201120000_workspace_contract.sql` memiliki isi identik. Sebelum melepas kolom aktif, migration menyalin metadata lama yang terisi dan aturan body ke `autosnap_workspace_metadata_archive`. Tabel arsip memakai RLS dan akses PUBLIC dicabut. Migration memperbarui indeks daftar service serta menghapus nilai header skenario dari snapshot History lama. ID service, grant, template, kontrak response dan status run tetap dapat digunakan. Fixture migrasi mencakup baris yang sudah berisi data.

Database produksi belum diubah. Untuk rilis terkoordinasi, hentikan instance aplikasi lama yang masih membutuhkan kolom kategori dan deskripsi sebelum menjalankan migration. Gunakan backup dan alur migration Supabase proyek. Setelah backend dibangun, `node scripts/seal-workspace-scenarios.mjs` menghitung service lama yang masih menyimpan default header sensitif dalam bentuk lama. Mode `--apply` memerlukan `DATABASE_URL` dan `AUTOSNAP_ENCRYPTION_KEY` deployment. Pembaruan membandingkan konfigurasi yang dibaca dengan nilai saat penulisan agar edit bersamaan tetap terjaga. Jalankan ulang bila ada konflik. Menyimpan ulang service melalui editor juga mengenkripsi default tersebut. Proses produksi dan pemeriksaan backup produksi berada di luar pengujian lokal ini.

## Komponen terkait

- Workspace dan Master Data menggunakan `app/api-service-manager.tsx`, `app/api-workspace.tsx`, `app/api-service-import-modal.tsx`, `app/api-service-documentation.tsx`, `app/swagger-operation.tsx`, `app/service-scenarios.tsx` dan `app/workspace-scenarios.tsx`.
- Detail endpoint dan kredensial User SNAP menggunakan `app/master-data.tsx`, `app/endpoint-documentation.tsx`, `app/client-simulator-panel.tsx`, `backend/src/app.ts` dan `backend/src/master-data-list.ts`.
- Request builder, penyimpanan dan importer menggunakan `backend/src/api-service.ts`, `backend/src/api-service-store.ts`, `backend/src/api-service-import.ts` dan `backend/src/postman-import.ts`. Privilege backend dan daftar pilihan frontend diperbarui bersama.
- Styling bersama berada di `app/globals.css`. File tampilan dan produsen pesan progres lainnya hanya menerima penyesuaian literal pada bagian yang menampilkan tanda hubung.
- Regresi diperiksa melalui `tests/api-service.test.mjs`, `tests/api-workspace-ui.test.mjs`, `tests/devsite.test.mjs` dan `tests/client-simulator-ui.test.mjs`, bersama suite proyek.

## Bukti visual

Chrome headless dan Playwright menggunakan fixture sintetis dengan build Next produksi. Pasangan berikut diambil pada viewport 1100 × 800. Beberapa modal baseline tertangkap ketika animasi pembukaan masih berjalan.

| Layar | Sebelum | Sesudah |
|---|---|---|
| Editor service | [Editor lama](before-editor.png) | [Editor baru](after-editor.png) |
| Kunci Signature Authentication | [Textarea lama](before-signature.png) | [Input satu baris](after-signature.png) |

Pemeriksaan juga mencakup [body pada edit service](after-edit-body.png), [form skenario](after-scenario.png), [impor collection](after-import.png), [User SNAP](after-user.png), [detail endpoint](after-endpoint.png) dan [hasil HTTP](result-panel.png). Dua panel dapat dibuka bersamaan. Pemeriksaan overflow pada lebar 390, 1100 dan 1366 piksel mencakup [nama tanpa spasi yang panjang](mobile-title.png). Screenshot dan pengujian menggunakan data dummy.

## Verifikasi database dan batas pemeriksaan

Selain suite PGlite, migration dan utilitas penyegelan diuji pada cluster PostgreSQL lokal sementara. Fixture berisi service dengan kategori, deskripsi dan default Authorization lama. Nilai arsip cocok, preview menemukan satu baris, apply mengenkripsi baris tersebut dan dekripsi mengembalikan nilai dummy semula. Apply kedua menemukan nol perubahan. Cluster lokal dihentikan setelah pengujian.

Data User SNAP lama dapat memiliki alias login atau label tampilan. Kontrak baca menyajikan email, memakai fallback identitas lama bila diperlukan, dan menyingkirkan label tampilan dari data publik. Ketika record disimpan kembali, backend menormalisasi email dan melepaskan properti lama. Tidak ada penghapusan massal terhadap akun SNAP lama.

**Temuan lanjutan, prioritas sedang.** RPC state awal masih mengambil daftar master secara luas untuk beberapa layar. Perubahan ini membatasi config dokumentasi service dan contoh request Dev Site menurut privilege. Inventarisasi kebutuhan record per modul diperlukan sebelum mempersempit seluruh state, khususnya untuk menjaga dropdown simulator dan rekonsiliasi history. Pemeriksaan kali ini memakai fixture lokal. Konfigurasi RLS, proxy log dan data deployment aktual memerlukan verifikasi tersendiri pada saat rilis.

## Hasil verifikasi

| Pemeriksaan | Baseline 1 Desember | Setelah implementasi |
|---|---|---|
| Lint | 0 error, 1 warning | 0 error, 1 warning yang sama untuk parameter `_environment` di `backend/src/aspi-session-manager.ts:20` |
| TypeScript | Diperiksa dalam build | `tsc --noEmit --incremental false` dan kompilasi backend berhasil |
| Build produksi | NestJS dan Next.js berhasil | NestJS dan Next.js berhasil |
| Suite otomatis | 160 lulus, 0 gagal, 0 dilewati | 163 lulus, 0 gagal, 0 dilewati pada 1 Desember dan pada verifikasi ulang 2 Desember |

Verifikasi 2 Desember menggunakan working tree yang juga memuat edit terbaru pada form impor dokumentasi, CSS bersama, dan helper Authorization. Build produksi dan suite lengkap dijalankan melalui `npm test`. Pemeriksaan Playwright tambahan pada tiga lebar viewport juga lulus, dan seluruh 11 tautan screenshot dalam laporan ini tersedia.

Pada endpoint HTTP lokal, request pertama membawa `Bearer dummy-default`. Request kedua membawa `Bearer dummy-manual`. Setelah operator mengosongkan nilai, endpoint menerima request tanpa Authorization. Untuk Expected HTTP 401, actual 401 tercatat PASSED dan actual 200 tercatat FAILED. Pengujian juga memeriksa status yang tersimpan di database dan penolakan bagi akun tanpa grant.

Pemeriksaan keamanan menjalankan RPC unduhan bukti dan membuka ZIP hasilnya. Token dummy yang terlihat pada response langsung pemilik yang berwenang disamarkan di `response.json`, termasuk salinannya pada field pesan. Kedua tabel history serta tabel audit diperiksa untuk token tersebut. Permintaan ZIP oleh akun lain tanpa hak lintas pengguna ditolak.

Selama pengujian, pemisahan nilai header dari snapshot History sempat menghilangkan deskripsi skenario. Implementasi akhir mempertahankan deskripsi beserta ekspektasinya. Pengujian browser juga menemukan nama aksesibel textarea Template berubah saat editor membuka kembali nilai yang sudah terisi. Editor sekarang menggunakan nama aksesibel yang stabil pada kedua kondisi.
