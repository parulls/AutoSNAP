# Tinjauan alur pengujian AutoSNAP

2 Desember 2026. Tinjauan ini menelusuri perilaku pada working tree lokal. Temuan di bawah menjelaskan kondisi pemicu dan dampak yang mungkin terjadi. Tidak ada data insiden produksi dalam pemeriksaan ini.

## Tindak lanjut implementasi

Temuan pada bagian per modul di bawah merekam kondisi sebelum perbaikan. Perubahan berikut diterapkan pada working tree dan diuji menggunakan data lokal.

| Area | Perilaku setelah perbaikan |
|---|---|
| Dashboard dan History | Hasil disimpan bersama identitas filter. Pergantian periode, pengguna, status, atau halaman langsung melepas hasil sebelumnya. Refresh pada filter yang sama dapat mempertahankan baris terakhir. Agregat dan daftar pada satu respons dibaca dalam transaksi PostgreSQL dengan snapshot yang sama. |
| Dev Site Client | Parameter operasi memperbarui definisi pada level path untuk lokasi dan nama yang sama. Dua lokasi berbeda bisa memakai nama yang sama. Form mengirim identitas lokasi hingga pengisian kontrol Swagger dan verifikasi request aktual. Payload lama dengan nama unik tetap diterima. |
| Client Simulator | Kegagalan polling beruntun memunculkan status koneksi dan waktu pembaruan terakhir bila tersedia. Setelah eksekusi atau pengambilan bukti selesai, kegagalan refresh dapat dipulihkan dengan membaca ID run melalui **Muat ulang hasil**. |
| API Workspace | ID eksekusi disimpan sebelum signing eksternal dan pengiriman. Selama hasil akhir belum tersimpan, History menampilkan **Hasil belum terkonfirmasi**. Dua pengiriman dengan ID sama menghasilkan satu pengiriman ke tujuan. Jika koneksi terputus, operator dapat memeriksa hasil berdasarkan ID dan mencocokkannya dengan catatan penerima. |
| Master Data service dan pemilihan grant | Pencarian admin menerapkan filter di database sebelum pagination. Pemilih grant dapat mencari seluruh daftar nama service dan mempertahankan pilihan saat berpindah halaman. Edit service membawa versi yang diterima saat membuka editor. Versi yang kedaluwarsa atau hilang menghasilkan HTTP 409. |
| User Management | Perubahan akun, privilege dan grant terkait diselesaikan bersama. Pembaruan definisi role dan penerapannya ke anggota juga menggunakan satu transaksi. Jika daftar peran gagal dimuat, halaman mempertahankan daftar terakhir dan menyediakan aksi muat ulang. |

## Alur dari konfigurasi sampai hasil

| Modul | Data dan keputusan yang dipakai |
|---|---|
| Master Data | User SNAP menyimpan identitas yang digunakan di portal. Dev Site Client menghubungkan user, environment, dan client pemilik kredensial. Endpoint dan service terkait menentukan method, path, parameter, body, alur autentikasi, serta hasil yang diharapkan. Data ini berada di `autosnap_records`. |
| Dev Site Client | Operator memilih User SNAP, Dev Site Client, endpoint, dan skenario. Backend memeriksa keterkaitan record, menyelesaikan nilai parameter, menjalankan tahap autentikasi yang diperlukan, lalu menguji operasi melalui portal. Hasil HTTP, status pengujian, progres, dan bukti PDF memiliki siklus penyimpanan masing-masing. |
| Client Simulator | Provider memasok identitas kanal, perangkat, dan kredensial. Service serta skenario menentukan operasi, input, dan ekspektasi. Backend membentuk signature dengan nilai yang dipakai pada pengiriman. Identitas aktivitas portal menghubungkan bukti dengan run. |
| API Workspace | Definisi service dan skenario ada di `autosnap_api_services`. Hak menu dan grant menentukan siapa yang dapat menjalankan service. Tab Request mengirim ID skenario, perubahan nilai header, parameter, dan body melalui `/api/autosnap`. Backend NestJS memeriksa akses, menyusun request, menandatangani bila dikonfigurasi, mengirim, dan merekam hasil. |
| History dan Dashboard | Hasil ketiga jalur bertemu di `autosnap_runs`. Workspace juga mencatat detail di `autosnap_api_request_history`. Dashboard meminta baris, ringkasan status, dan agregat operator dari History sesuai periode, filter, dan cakupan akses. |
| User Management | Akun operator AutoSNAP berbeda dari User SNAP untuk portal. Role, privilege menu, grant service, dan izin melihat riwayat pengguna lain menentukan akses yang berbeda. Backend memeriksa izin pada aksi yang diminta. |

Rujukan alur tersedia pada [controller](../backend/src/app.ts), [resolver Dev Site](../backend/src/endpoint-resolver.ts), [eksekusi simulator](../backend/src/simulator-run.ts), [penyimpanan Workspace](../backend/src/api-service-store.ts), dan [query History](../backend/src/history.ts).

## Dashboard

**Filter baru dapat menampilkan baris lama.** Ketika periode, operator, atau status berubah, `useHistory` tetap mengembalikan `result.data` terakhir selama permintaan berjalan. Jika pemuatan gagal, hook menyimpan data sebelumnya bersama error dan kunci filter baru. Dashboard memeriksa kesiapan ringkasan untuk angka kartu, tetapi tabel membaca `history.runs` langsung. Operator bisa membuka detail run dari periode sebelumnya setelah memilih periode baru. Solusinya adalah mengikat tabel, angka, dan pagination ke kunci filter yang sama. Jika ingin mempertahankan tabel saat refresh, tampilkan data lama hanya untuk filter yang sama. Uji dengan dua periode yang hasilnya berbeda dan respons kedua yang terlambat atau gagal. [Hook History](../app/use-history.ts) · [Dashboard](../app/dashboard.tsx)

**Angka dan daftar dapat berbeda saat ada run baru.** Backend mengambil baris, total, dan agregat operator lewat perintah SQL terpisah. Pada PostgreSQL dengan penulisan bersamaan, satu pembacaan dapat melihat commit yang belum terlihat oleh pembacaan lain. Bila ketepatan antarangka dibutuhkan, gunakan satu snapshot baca untuk respons Dashboard atau satu query agregasi. Uji dengan penyelesaian run bersamaan dengan refresh. [Agregasi History](../backend/src/history.ts)

## Dev Site Client

**Impor dapat menolak parameter OpenAPI yang sah.** Importer menggabungkan parameter level path dan operasi dengan menambahkan kedua daftar. Validator kemudian menolak nama yang berulang tanpa membedakan lokasinya. Akibatnya, definisi operasi yang memperbarui parameter dari path, atau memiliki header dan query dengan nama sama, dapat gagal sebelum operator bisa menguji endpoint. Solusinya adalah menggabungkan definisi menggunakan pasangan lokasi dan nama, dengan definisi operasi mengambil prioritas. Identitas yang sama perlu dipakai pada form, payload, dan pembentukan URL/header agar kedua nilai tetap terpisah. Uji kedua kasus dengan nilai yang berbeda. [Importer](../backend/src/swagger-import.ts) · [Validator](../backend/src/endpoint-config.ts) · [Pengisian parameter](../app/testing-panel.tsx)

## Client Simulator

**Pengujian sudah selesai tetapi panel dapat menampilkan error pemuatan sebagai error pengujian.** Setelah backend mengembalikan ID dan status, panel mengatur hasil lalu memanggil `reload()` dalam blok penanganan error yang sama. Jika hanya refresh tersebut yang gagal, langkah untuk memperbarui History terlewati dan operator melihat pesan error. Mengulang pengiriman dapat menghasilkan transaksi tambahan. Pisahkan status eksekusi dari status sinkronisasi tampilan. Pertahankan ID run dan sediakan aksi untuk mengambil hasilnya kembali. Uji dengan respons eksekusi sukses diikuti kegagalan pemuatan state. [Alur eksekusi panel](../app/client-simulator-panel.tsx)

**Progres yang terputus tidak dapat dibedakan dari tahap yang lambat.** Polling memaklumi error awal saat record progres belum tersedia, tetapi juga menelan kegagalan berikutnya. Setelah beberapa pembacaan gagal, layar dapat terus menampilkan tahap terakhir tanpa informasi tentang kesegaran data. Tampilkan waktu pembaruan terakhir dan status gangguan setelah kegagalan berturut-turut. Pemulihan cukup membaca progres untuk ID yang sama. [Polling progres dan bukti](../app/client-simulator-panel.tsx)

## API Workspace

**Request dapat diterima tujuan sebelum History tersimpan.** ID run dibuat sebelum pengiriman, tetapi kedua record History baru dibuat setelah respons atau error transport. Jika proses berhenti di antaranya, tujuan sudah mungkin menjalankan operasi sementara operator belum memiliki bukti lokal untuk memutuskan apakah aman mencoba lagi. Simpan identitas run dan status awal secara durabel sebelum mengirim. Perbarui record itu setelah respons, sediakan status hasil belum diketahui dan rekonsiliasi berdasarkan ID. Uji dengan simulasi kegagalan penyimpanan setelah penerima lokal mengonfirmasi request. [Eksekusi dan pencatatan](../backend/src/api-service-store.ts)

**Dua admin dapat saling menimpa konfigurasi.** Penyimpanan membaca konfigurasi terdahulu lalu memperbarui keseluruhan JSON berdasarkan ID. Jika dua sesi mengedit versi yang sama, penyimpanan terakhir dapat menghilangkan perubahan header atau skenario yang baru disimpan sesi pertama. Sertakan versi saat membuka editor, periksa versi pada UPDATE, dan kembalikan konflik agar operator dapat memuat serta membandingkan perubahan. [Penyimpanan service](../backend/src/api-service-store.ts)

**Pencarian admin dan pemilihan grant terpotong pada 300 service.** Daftar administrasi mengambil 300 nama pertama sebelum menerapkan pencarian dan status dalam memori. Pemilih grant juga membatasi daftar awal. Akibatnya, service yang ada dapat sulit ditemukan dan diberikan kepada pengguna walau namanya diketik tepat. Terapkan filter di SQL sebelum limit, tambahkan pagination dengan pengurutan stabil, dan tampilkan grant yang sudah dipilih walau berada di halaman lain. Uji dengan sedikitnya 301 service. [Daftar administrasi dan grant](../backend/src/api-service-store.ts)

## User Management

**Perubahan akses dapat tersimpan sebagian.** Penggantian role memperbarui akun kemudian menulis grant service dalam transaksi tersendiri. Pengeditan role juga menyelesaikan transaksi definisinya sebelum memperbarui anggota satu per satu. Jika sinkronisasi berhenti di tengah, menu dan grant efektif bisa mencerminkan versi berbeda. Dampaknya penting saat mencabut akses karena katalog memperhitungkan grant langsung dan grant dari role. Terapkan satu batas transaksi untuk perubahan yang perlu konsisten, atau gunakan satu sumber penentuan grant efektif dan rekonsiliasi terukur untuk data turunannya. Uji rollback saat pembaruan grant atau anggota kedua gagal, lalu periksa akses eksekusi yang benar-benar diberikan backend. [Role dan sinkronisasi anggota](../backend/src/roles.ts) · [Grant dan katalog](../backend/src/api-service-store.ts)

**Kegagalan memuat role terlihat seperti hanya dua role yang tersedia.** Saat permintaan daftar role gagal, halaman mengosongkan daftar lalu filter menampilkan Admin dan Petugas. Operator kehilangan pilihan role khusus tanpa penjelasan. Pertahankan daftar terakhir jika tersedia dan berikan status gagal beserta aksi muat ulang. Uji dengan role khusus yang sebelumnya berhasil dimuat. [Filter pengguna](../app/user-management.tsx)
