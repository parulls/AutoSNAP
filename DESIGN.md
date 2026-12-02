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

Tombol utama memakai gradien indigo ke violet, highlight dalam, bayangan berwarna, dan sapuan cahaya hanya saat hover. Tombol sekunder lebih tenang. Tombol bahaya tidak menyaingi aksi utama. Status sibuk tidak mengubah ukuran tombol.

Kartu skenario mengambil warna dari Expected HTTP: 2xx emerald, 3xx biru, 4xx amber, 5xx rose. Garis kiri dan chip nomor mengikuti warna itu. Hover dan panel terbuka hanya mengubah bayangan dan border. Saat skenario sedang dikirim, garis kiri berdenyut. Badge PASSED atau FAILED tetap status canonical dan terpisah dari warna ekspektasi. Hasil lulus memakai wash emerald, hasil gagal memakai wash rose.

Method HTTP ditampilkan sebagai chip kecil. Editor JSON memakai permukaan kode yang sedikit lebih dalam dari form.

## Efek yang tidak dipakai

Jangan memakai animasi looping saat aplikasi diam, neon penuh, glass pada seluruh layout, atau glow yang menggantikan focus ring. `prefers-reduced-motion` mematikan sapuan tombol, angkat hover, buka dialog, dan denyut skenario. Jangan menumpuk kartu di dalam kartu.

## Interaksi dan aksesibilitas

- Gunakan `Button` untuk proses simpan atau eksekusi. Status sibuk mempertahankan ukuran label dan mengunci tombol. `IconButton` menyediakan label aksesibel, tooltip native, dan warna aksi.
- Tab aktif memiliki garis bawah. Tombol panah berpindah tab, Home dan End memilih ujung daftar. Panel skenario yang ditutup menggunakan `inert`.
- Pada dialog, header dan footer tetap terlihat saat body bergulir. Fokus keyboard berada pada lapisan aktif dan kembali ke pemicu setelah ditutup. Tombol Kembali mengikuti aturan busy dan konfirmasi milik form.
- Gunakan pantulan singkat pada hover tombol utama. Hormati `prefers-reduced-motion`. Simpan kesalahan dalam konteks tindakan agar operator dapat memperbaiki inputnya.
