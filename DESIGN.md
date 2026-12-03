---
name: AutoSNAP
description: Internal Bank SUMUT console for SNAP API testing.
colors:
  primary: "#495bc1"
  primary-hover: "#3648a7"
  primary-soft: "#edf0ff"
  accent: "#6cbdf1"
  nav-active: "#303c65"
  background: "#f4f6fa"
  surface: "#ffffff"
  surface-hover: "#eef2f8"
  inset: "#f7f9fc"
  row: "#e9edf3"
  sidebar: "#151c30"
  sidebar-hover: "#263149"
  text-primary: "#19243a"
  text-secondary: "#52637a"
  text-disabled: "#626f82"
  button-ink: "#35445b"
  slate-mid: "#52637a"
  border: "#dce2ec"
  control-border: "#8391a5"
  success: "#167348"
  danger: "#ba3545"
  skipped: "#52637a"
  focus: "#455ec2"
  scrim: "#0f172a80"
  passed-bg: "#edf8f1"
  passed-text: "#167348"
  passed-border: "#bbf7d0"
  failed-bg: "#fff1f2"
  failed-text: "#ba3545"
  failed-border: "#fecaca"
  warning-bg: "#fff7e9"
  warning-text: "#995519"
  warning-border: "#fde68a"
  info-bg: "#eef5ff"
  info-text: "#285a9e"
  info-border: "#bfdbfe"
typography:
  display:
    fontFamily: "Inter, Segoe UI, Arial, sans-serif"
    fontSize: "30px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "normal"
    fontFeature: "tabular-nums"
  headline:
    fontFamily: "Inter, Segoe UI, Arial, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.6px"
  title:
    fontFamily: "Inter, Segoe UI, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.25px"
  body:
    fontFamily: "Inter, Segoe UI, Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  label:
    fontFamily: "Inter, Segoe UI, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "normal"
  code:
    fontFamily: "Consolas, \"Courier New\", monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: "normal"
rounded:
  sm: "5px"
  nav: "7px"
  md: "8px"
  panel: "14px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  label-gap: "6px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.button-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-text:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "5px 10px"
    height: "32px"
  button-text-hover:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary-hover}"
    rounded: "{rounded.md}"
    padding: "5px 10px"
    height: "32px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.panel}"
    padding: "16px"
  nav-item:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.control-border}"
    rounded: "{rounded.nav}"
    padding: "11px 12px"
  nav-item-active:
    backgroundColor: "{colors.nav-active}"
    textColor: "{colors.surface}"
    rounded: "{rounded.nav}"
    padding: "11px 12px"
  status-badge:
    backgroundColor: "{colors.inset}"
    textColor: "{colors.slate-mid}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-passed:
    backgroundColor: "{colors.passed-bg}"
    textColor: "{colors.passed-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-failed:
    backgroundColor: "{colors.failed-bg}"
    textColor: "{colors.failed-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-warning:
    backgroundColor: "{colors.warning-bg}"
    textColor: "{colors.warning-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-running:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.info-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  tab:
    textColor: "{colors.text-secondary}"
    padding: "10px 1px 12px"
  tab-active:
    textColor: "{colors.primary}"
    padding: "10px 1px 12px"
---

# AutoSNAP Studio

AutoSNAP adalah konsol kerja pengujian SNAP Bank SUMUT. Operator memilih konfigurasi, memeriksa request, menjalankan skenario, lalu meninjau respons dan bukti. Kepadatan informasi mengikuti pekerjaan tersebut. Token yang digunakan aplikasi berada di `app/globals.css` dan dimuat sekali melalui root layout.

## Warna, tipografi, dan permukaan

| Elemen | Penggunaan |
| --- | --- |
| Indigo | Aksi utama, pilihan aktif, tautan, dan fokus keyboard. Aksen biru muda menandai tujuan aktif pada sidebar gelap. |
| Warna hasil | Hijau untuk lulus, merah untuk gagal, amber untuk perhatian, dan biru untuk informasi. Sertakan teks status atau ikon. |
| Teks | `--font-ui` untuk navigasi dan formulir, `--font-code` untuk endpoint, method, JSON, dan log. Angka metrik memakai numeral tabular. |
| Bidang kontrol | Tinggi dasar 36 px, radius 8 px, jarak label 6 px. Tampilkan bintang pada field wajib. Field bersyarat berada di kelompok wajib ketika kondisinya berlaku. |
| Panel | Kanvas abu kebiruan, permukaan putih, radius 14 px, dan `--shadow-card`. Menu menggunakan `--shadow-popover`, dialog menggunakan `--shadow-modal`. |
| Spasi | Skala 4, 8, 12, 16, 20, dan 24 px. Padding kolom utama menyesuaikan lebar viewport. |

## Navigasi dan data

Sidebar berukuran 232 px dan dapat diringkas menjadi 72 px. Pada lebar 760 px ke bawah, tujuan yang diizinkan tampil dalam baris ikon di atas konten. Setiap ikon memiliki nama aksesibel. Profil menampilkan identitas dan menyediakan tindakan akun.

Dashboard menampilkan jumlah pengujian per modul dan filter hasil untuk periode terpilih. Saat ringkasan belum tersedia, tampilkan tanda pisah. Riwayat dan tautan ke modul mengikuti privilege pengguna.

Tabel menyediakan gulir horizontal di dalam panel. `DataTable` menampilkan skeleton saat daftar pertama dimuat, lalu menampilkan data, pesan kosong, atau kesalahan. Untuk daftar yang dipaginasi server, urutkan sebelum membagi halaman.

## Editor pengujian

Katalog service dan editor berada berdampingan pada layar lebar. Di bawah 1001 px, katalog berada di atas editor. Method dan endpoint ditampilkan sekali. Setiap skenario adalah panel yang dapat dibuka. Header di tab request hanya parameter yang diisi pada Master Data: nama dan deskripsi. Nilainya diisi pada skenario atau pada pengujian itu. Bila belum ada parameter, tab request tidak menampilkan request header. Parameter URL muncul bila service memilikinya, dan body muncul bila service mengirim body. Perubahan pada panel hanya berlaku untuk eksekusi itu.

Ringkasan respons berisi hasil, waktu, dan ukuran. Perbandingan Expected HTTP dan Actual HTTP muncul bila hasil tidak sesuai. Tab header menampilkan pasangan key/value. Tab body menampilkan JSON yang diformat atau teks mentah serta kontrol salin. Bila ruang editor cukup lebar, request dan hasil berada berdampingan.

## Bahasa visual

Kanvas kerja memakai aurora indigo dan cyan yang lembut plus titik teknis beropacity rendah. Kartu putih tetap buram agar teks teknis mudah dibaca. Highlight dalam dan bayangan dua lapis memisahkan permukaan: kontrol memakai `--shadow-sm`, panel memakai `--shadow-card`, menu memakai `--shadow-popover`, dialog memakai `--shadow-modal`. Blur hanya pada dialog dan chip profil, bukan pada seluruh halaman.

Tombol utama memakai gradien indigo ke violet (`--gradient-primary`), highlight dalam, bayangan berwarna (`--shadow-primary`), hover lift, dan sapuan cahaya hanya saat hover (`--motion-shine`). Tombol sekunder (`--gradient-secondary`) lebih tenang tetapi tetap terangkat halus. Tombol bahaya (`--gradient-danger`) memakai warna semantik danger tanpa menyaingi aksi utama. Status sibuk menampilkan spinner terpusat tanpa mengubah dimensi tombol, dan status disabled menonaktifkan seluruh efek hover maupun klik.

Kartu skenario mengambil warna dari Expected HTTP: 2xx emerald, 3xx biru, 4xx amber, 5xx rose. Garis kiri dan chip nomor mengikuti warna itu. Hover dan panel terbuka hanya mengubah bayangan dan border. Saat skenario sedang dikirim, garis kiri berdenyut. Badge PASSED atau FAILED tetap status canonical dan terpisah dari warna ekspektasi. Hasil lulus memakai wash emerald, hasil gagal memakai wash rose.

Method HTTP ditampilkan sebagai chip kecil. Editor JSON memakai permukaan kode yang sedikit lebih dalam dari form.

## Sistem tombol, icon button, dan action registry

Seluruh tombol menggunakan dua komponen dasar yang membaca token CSS dari `app/globals.css` dan peta semantik tunggal dari `app/action-registry.ts`:

- **`Button` (`app/button.tsx`)**: untuk aksi berlabel teks seperti `Simpan`, `Batal`, `Konfirmasi`, `Tutup`, `Baca dokumentasi`, `Proses Ulang Bukti`. Mendukung `variant` (`primary`, `secondary`, `danger`, `text`), `size` (`md` = 36 px, `sm` = 32 px), dan `busy` (menampilkan `.button-spinner` tanpa layout shift).
- **`IconButton` (`app/icon-button.tsx`)**: untuk aksi ikon tunggal dengan tooltip kontekstual (`title`) dan `aria-label` wajib. Mendukung `size` (`md` = 36×36 px untuk toolbar & aksi form utama; `sm` = 32×32 px untuk baris tabel & kontrol inline) serta `busy` (ikon diganti spinner terpusat di tempat dengan dimensi tetap).
- **Hierarki tombol modal**: `Batal` dan `Tutup` selalu menggunakan `variant="secondary"`. Aksi simpan/lanjut menggunakan `variant="primary"`. Aksi hapus/keluar/hentikan menggunakan `variant="danger"`.

### Standar ikonografi & aksi icon-only (`app/action-registry.ts`)

Seluruh aksi **Tambah**, **Jalankan / Run / Execute**, **Reset**, **Refresh**, **Clear / Kosongkan**, **Edit**, **Detail**, **Copy**, dan **Hapus** menggunakan `IconButton` dengan standar ikon dan tone yang seragam di seluruh modul:

| Fungsi / Action | Ikon (`lucide-react`) | Tone default | Catatan semantik |
| --- | --- | --- | --- |
| `add` (Tambah / Buat) | `Plus` | `primary` | Icon-only di seluruh modul; wajib tooltip kontekstual (mis. `Tambah Skenario`, `Tambah User SNAP`). |
| `run` (Jalankan / Execute) | `Play` | `primary` | Icon-only; saat `busy` ikon berubah ke spinner terpusat tanpa pergeseran layout. |
| `reset` (Reset ke nilai awal) | `Undo2` | `default` | Mengembalikan input/form/body ke nilai bawaan. Berbeda dari Refresh dan Clear. |
| `refresh` (Muat ulang data) | `RefreshCw` | `default` | Mengambil ulang data terbaru dari server. |
| `clear` (Kosongkan nilai) | `Eraser` | `default` | Mengosongkan nilai input/header tertentu. |
| `edit` | `Pencil` | `default` | Membuka editor item. |
| `detail` | `Eye` | `default` | Membuka ringkasan/detail item atau hasil pengujian. |
| `copy` | `Copy` | `default` | Menyalin teks/nilai/JSON ke clipboard. |
| `delete` (Hapus) | `Trash2` | `danger` | Aksi destruktif dengan konfirmasi. |
| `config` (Konfigurasi) | `Settings2` | `default` | Pengaturan/konfigurasi tambahan. |
| `import` / `export` / `download` | `Upload` / `Download` | `default` | Impor/ekspor/unduh berkas atau bukti PDF. |
| `link` / `unlink` | `Link2` / `Unlink2` | `default` / `success` | Menautkan atau melepas tautan antar entitas. |

## Ukuran input dan layout formulir proporsional

Gunakan kelas utilitas layout `.form-field` di `app/globals.css` agar lebar input selalu proporsional terhadap karakteristik data:

| Kelas / Ukuran | Maksimum / Perilaku | Contoh penggunaan |
| --- | --- | --- |
| `field-compact` / `compact` | `max-width: 12rem` | Expected HTTP, CHANNEL-ID, kode OTP, angka pendek, jenis body. |
| `field-standard` / `standard` | `max-width: 26rem` | Nama, email, Client ID, username, peran. |
| `field-wide` / `wide` | Penuh 2 kolom grid (`1 / -1`) | Endpoint URL, Base URL, Access Token, daftar pilihan panjang. |
| `.form-row-method-url` | Grid `minmax(7.5rem, 9rem) minmax(0, 1fr)` | Pasangan HTTP Method + Endpoint URL dalam satu baris. |
| `.form-row-name-code` | Grid `minmax(0, 1fr) minmax(8.5rem, 11.5rem)` | Pasangan Nama/Client ID + kode pendek (Expected HTTP, Method, CHANNEL-ID). |
| `.form-row-compact-3` | Grid 3 kolom seimbang (`repeat(3, minmax(0, 1fr))`) | Tiga field pendek sejajar (mis. CHANNEL-ID, Expected HTTP, SNAP Code; atau RSA/HMAC/Offset). |
| `.field-input-row` | Flex baris tunggal `input + IconButton(sm)` | Input dengan aksi cepat `clear` (Eraser) atau `copy` sejajar tepat di samping kanan. |

Pada layar `<= 760px`, seluruh baris grid multi-kolom otomatis runtuh menjadi satu kolom penuh tanpa overflow horizontal.

## Efek yang tidak dipakai

Jangan memakai animasi looping saat aplikasi diam, neon penuh, glass pada seluruh layout, atau glow yang menggantikan focus ring. `prefers-reduced-motion` mematikan sapuan tombol, angkat hover, buka dialog, dan denyut skenario. Jangan menumpuk kartu di dalam kartu.

## Interaksi dan aksesibilitas

- Gunakan `Button` untuk aksi berlabel dan `IconButton` untuk aksi ikon tunggal. Status sibuk mempertahankan ukuran tombol dan mengunci interaksi. `IconButton` wajib memiliki label aksesibel (`aria-label`) dan tooltip (`title`) yang menjelaskan konteks tindakan.
- Tab aktif memiliki garis bawah. Tombol panah berpindah tab, Home dan End memilih ujung daftar. Panel skenario yang ditutup menggunakan `inert`.
- Pada dialog, header dan footer tetap terlihat saat body bergulir. Bila modal tidak memiliki deskripsi, judul modal terpusat vertikal dan sejajar dengan `.modal-back` (36×36 px) serta `.close-button` (36×36 px). Fokus keyboard berada pada lapisan aktif dan kembali ke pemicu setelah ditutup. Tombol Kembali mengikuti aturan busy dan konfirmasi milik form.
- Gunakan pantulan singkat pada hover tombol utama. Hormati `prefers-reduced-motion`. Simpan kesalahan dalam konteks tindakan agar operator dapat memperbaiki inputnya.
