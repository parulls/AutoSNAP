# Service API Workspace

Dokumen ini mencatat model Service API Workspace yang digunakan AutoSNAP. Satu record mewakili satu service yang dapat dijalankan. Collection dan environment Postman hanya menjadi sumber impor; keduanya tidak menjadi data runtime.

## Struktur form

| Kelompok | Field | Wajib | Dikelola | Fungsi |
|---|---|---:|---|---|
| Informasi | Nama | Ya | Admin | Nama service pada katalog dan history. |
| Informasi | Kode | Ya | Admin | Identitas unik 2–64 karakter. |
| Informasi | Kategori | Tidak | Admin | Pengelompokan service pada katalog. |
| Informasi | Deskripsi | Tidak | Admin | Ringkasan singkat untuk petugas. |
| Informasi | Aktif | Ya | Admin | Service nonaktif tidak dapat dijalankan. |
| Endpoint | Method | Ya | Admin | GET, POST, PUT, PATCH, atau DELETE. |
| Endpoint | Endpoint | Ya | Admin | URL final; tidak memakai environment terpisah. |
| Header | Nama dan nilai | Sesuai konfigurasi | Admin/user | Admin menentukan wajib, editable, dan sensitive. Nilai sensitive disimpan terenkripsi. |
| Parameter | Nama, lokasi, tipe | Sesuai konfigurasi | Admin/user | Query atau path parameter. Tipe: string, number, integer, boolean. |
| Body | Jenis dan template | Sesuai konfigurasi | Admin/user | JSON/raw request. Admin dapat menandai field wajib dan field yang tidak boleh diubah user. |
| Auth | No Auth/Basic/Bearer/API Key/Custom | Sesuai jenis | Admin | Credential tidak dikirim ke browser dan tidak dapat ditimpa user. |
| Script | Before Request dan After Response | Tidak | Admin | Teks script Postman. Before Request menyimpan pre-request script. getXSignatureService() dan getXSignatureAccessToken() dijalankan sebagai function SNAP. After Response membaca have.status() dan responseCode. |
| Setting | Expected HTTP/response code/schema | Tidak | Admin | Membentuk hasil validasi response aktual. |
| Setting | Daftar response code | Tidak | Admin | Katalog HTTP status, business response code, message, dan keterangan sesuai spec penyedia. |

Field runtime yang berlabel **Diisi user** dapat diubah saat testing. Endpoint, method, credential, field sensitif, dan field body yang dikelola Admin tidak dapat ditimpa dari browser. Hak menjalankan service ditentukan oleh peran di Kelola Role, atau grant akun yang sudah ada, lalu diperiksa ulang di backend. Peran Admin dapat menjalankan seluruh service. Menyimpan peran yang memiliki menu API Workspace mengganti grant anggota peran itu. Peran tanpa menu itu tidak menghapus grant yang sudah ada. Service yang sudah ditetapkan tetap muncul di katalog pengguna ketika nonaktif agar dokumentasinya dapat dibaca, tetapi tombol Kirim dinonaktifkan dan backend tetap menolak eksekusi.

## Alur antar modul

| Modul | Data dan tanggung jawab |
|---|---|
| Master Data | Service API Workspace menyimpan satu operasi per record di `autosnap_api_services`. Penyedia simulator serta relasi Dev Site, endpoint, service dan template memakai `autosnap_records`. |
| User Management | Kelola User mengubah akun. Kelola Role memetakan menu dan service. Akses service akun adalah gabungan grant di `autosnap_api_service_grants` dan service peran di `autosnap_role_services`. |
| API Workspace | Proxy Next.js meneruskan RPC ke NestJS. Backend memeriksa grant dan status service, menerapkan input editable, membentuk signature, mengirim HTTP, lalu memvalidasi response. |
| Client Simulator dan Dev Site Client | Kedua modul memakai konfigurasi master masing-masing. Run dapat melibatkan sesi portal ASPI, progress dan pengumpulan PDF resmi. |
| History Testing dan Dashboard | Ketiga jalur menulis ke `autosnap_runs` dengan mode masing-masing. Workspace juga mencatat pertukaran yang disensor di `autosnap_api_request_history`. Filter operator menentukan hasil yang terlihat. |

## Susunan layar

| Layar | Urutan yang dipakai |
|---|---|
| Editor service | Nama dan kode di atas method dan endpoint. Tab Params, Authorization, Headers, Body, Script, dan Setting menampung detail request. Metadata tambahan dan kontrak response dapat dibuka di Setting. |
| Form pengujian | Pilih service. Skenario tampil tertutup; membukanya menampilkan deskripsi dan ekspektasi. Isi data wajib, lalu buka override bila diperlukan. Di samping response ada penanda PASSED, FAILED, COMPLETED, atau AUTOMATION_ERROR. |
| Penyedia simulator | Pilih mode signature. Mode Function menampilkan PEM selebar form. Mode Hit API menampilkan endpoint di samping pemilih mode dan private key di bawahnya. Layar sempit menggunakan satu kolom. |
| Dokumentasi | Swagger UI ada di API Workspace, bukan di Master Data. Tab Response merinci kondisi dan ekspektasi. Tombol Gunakan skenario memilih skenario di Workspace. |

## Baseline sebelum perubahan

Pada checkout awal, lint dan production build berhasil. Suite awal meluluskan 147 dari 151 tes. Empat kegagalan yang dicatat adalah urutan pilihan Lainnya pada Client Simulator, locator tombol Tutup yang ambigu pada detail Dev Site dan dialog timeout History, serta tanda baca pada nama layanan Transfer to OTC di katalog. Setelah locator History dapat melanjutkan, pemeriksaan teks status timeout juga menemukan perbedaan label.

## Impor Postman dan kunci RSA

Pilih collection JSON asli. Bila request memakai environment, tambahkan file environment Postman pada bagian opsional. Referensi `{{nama}}` memakai nilai environment aktif di atas collection. Pembacaan eksplisit melalui `pm.collectionVariables.get` dan `pm.environment.get` pada pola signing SNAP yang dikenali memakai scope yang disebutkan. Importer memetakan operasi dan pola script yang didukung. Periksa peringatan impor untuk fitur Postman lainnya.

Bank Sumut tidak menerima RSA yang dihitung sendiri untuk Access Token. Service Access Token meminta `X-SIGNATURE` ke `/snapgov/api/v1.0.0/utilities/signature-auth` dengan private key penyedia dan `X-CLIENT-KEY` yang sama dengan Client ID penyedia. Create VA, Update VA, dan Inquiry VA meminta signature ke `/snapgov/api/v1.0.0/utilities/signature-service`. `X-PARTNER-ID` pada service itu harus sama dengan Partner ID penyedia. Signature yang ditempel sekali di header akan ditolak begitu `X-TIMESTAMP` berganti.

Masukkan kunci pada tab **Script**, di field bernama variabel signing milik collection. Editor menerima PEM multiline. Backend memeriksa kunci privat RSA PKCS#1 atau PKCS#8, menangani pemisah baris literal `\\n` serta PEM lama yang kehilangan baris saat ditempel ke input satu baris. Key kosong saat edit mempertahankan ciphertext tersimpan. Untuk HMAC service, importer memakai path relatif dari variabel `endPointUrl` ketika collection menandatangani path tersebut. Prefix path pada base URL tetap menjadi bagian URL tujuan. Metadata prefix diperoleh saat impor. Service yang diimpor dengan versi lama dapat diimpor kembali dan diverifikasi sebelum mengganti grant. Export yang berisi nilai variabel kosong memerlukan pengisian credential dahulu.

## Skenario per service

Di **Setting → Skenario pengujian**, isi nama, jenis positif/negatif, deskripsi kondisi dan input, serta expected HTTP. Tambahkan kode SNAP dan pesan persis ketika spesifikasi menentukannya. Operator membaca deskripsi lalu menyiapkan input yang diizinkan sebelum mengirim request. Semua ekspektasi diambil backend dari service yang dipilih.

Workbook `Skenario Functional Test_v.2810.xlsx` memisahkan Scenario dan Expected Result dari kolom Request, Response, Result dan Notes. Di sheet **Balance Services**, baris kasus 2.10 dan 2.11 sama-sama mencantumkan `4031105`. Pesannya masing-masing `Account Inactive` dan `Invalid Account`. Karena itu setiap skenario memiliki ID sendiri. Bentuk seperti `401xx01` mencocokkan tepat dua digit kode layanan. Untuk pemeriksaan HTTP saja, kosongkan kode dan pesan.

Service tanpa skenario memakai kontrak service semula. Response yang sampai dicatat COMPLETED. Ketika skenario tersedia, operator wajib memilihnya. Skenario yang cocok, termasuk HTTP 401 pada skenario negatif, dicatat PASSED. Yang tidak cocok dicatat FAILED. Gangguan koneksi dicatat AUTOMATION_ERROR. Skenario positif juga diperiksa terhadap schema dan field response wajib service. Skenario negatif menggunakan kontrak error pada skenario. Snapshot deskripsi dan ekspektasi tersimpan bersama hasil sehingga pengeditan service berikutnya tetap menjaga makna history lama.

## Pola dokumentasi SNAP

Portal resmi SNAP ASPI versi 1.0.2 mengelompokkan dokumentasi per layanan menjadi Overview, Guides/spesifikasi parameter, Code Snippets, dan Response Code. AutoSNAP menerapkan pola yang sama secara ringkas pada tombol **Dokumentasi** setiap service:

| Bagian AutoSNAP | Sumber data | Tujuan |
|---|---|---|
| Swagger UI | Dokumen OpenAPI 3.1 dari konfigurasi service | Menampilkan operasi, parameter, contoh request, dan response per HTTP. Pengiriman request menggunakan tombol Kirim di Workspace. |
| Overview | Nama, code, kategori, method, endpoint, auth | Menjelaskan identitas dan path layanan. |
| Request | Header, path/query parameter, body, function | Menunjukkan field wajib, sumber nilai, dan field yang boleh diubah user. |
| Response | Expected value, JSON Schema, daftar response code | Menjelaskan kontrak response dan aturan validasi. |
| Contoh | Konfigurasi request dan JSON Schema | Membentuk sample request/response tanpa membuka credential. |

Dokumentasi tidak disimpan sebagai salinan terpisah. Tampilan spec dibentuk dari konfigurasi service yang juga dipakai backend saat eksekusi, sehingga perubahan endpoint, field, auth, atau validasi langsung konsisten dengan request aktual. Credential selalu diganti placeholder. Metadata daftar response code disimpan pada JSONB konfigurasi service yang sudah ada; tidak diperlukan tabel atau migration baru.

JSON Schema response sebaiknya mengisi `type`, `required`, `properties`, `description`, dan `example`. AutoSNAP memakai data tersebut untuk tabel field dan sample response. Jika schema tidak tersedia, Admin tetap dapat mengisi field response wajib serta daftar response code dari dokumen resmi Bank SUMUT. Data dari portal ASPI menjadi acuan struktur SNAP, sedangkan nilai endpoint, field kondisional, dan kode khusus provider harus mengikuti spec Bank SUMUT yang berlaku.

## Contoh Create VA dari `SNAP Test.postman_collection(1).json`

Collection berisi empat request: Access Token, Create VA, Update VA, dan Inquiry VA. Saat diimpor, keempatnya menjadi service independen. Nilai credential tidak dicantumkan di dokumen ini.

### Konfigurasi request

| Bagian | Nilai hasil analisis |
|---|---|
| Method | `POST` |
| Endpoint | Base URL collection + `/api/v1.0.0/transfer-va/create-vagov` |
| Auth | Bearer Token (`b2bToken` pada collection; harus diisi Admin sebelum service diaktifkan) |
| Function | Timestamp +120 detik, External ID UUID, signature dari utility bank `signature-service` |
| Signature payload | `METHOD:PATH:ACCESS_TOKEN:SHA256(MINIFIED_BODY):X-TIMESTAMP` |
| Secret signature | `clientSecret`, disimpan terenkripsi |

### Header

| Header | Sumber | Akses runtime |
|---|---|---|
| `X-TIMESTAMP` | Function timestamp | Otomatis |
| `X-PARTNER-ID` | `clientId` | Dikelola Admin |
| `X-DEVICE-ID` | `deviceId` | Dikelola Admin |
| `X-SIGNATURE` | Function SNAP Service Signature | Otomatis |
| `CHANNEL-ID` | `channelId` | Dikelola Admin |
| `X-EXTERNAL-ID` | Function External ID | Otomatis |
| `Authorization` | Bearer Token | Dikelola Admin |

### Request body

| JSON path | Contoh aman | Hasil impor |
|---|---|---|
| `partnerServiceId` | `9296` | Dikelola Admin; berasal dari `prefixVa`. |
| `virtualAccountName` | `Nama Wajib Pajak` | Dapat diubah user. |
| `virtualAccountEmail` | `user@example.test` | Dapat diubah user. |
| `virtualAccountPhone` | `081234567890` | Dapat diubah user. |
| `billDetails[0].billAmount.value` | `100000.00` | Dapat diubah user. |
| `billDetails[0].billAmount.currency` | `IDR` | Dapat diubah user. |
| `virtualAccountTrxType` | `C` | Dapat diubah user. |
| `expiredDate` | `2026-12-20T23:59:59+07:00` | Dapat diubah user. |
| `additionalInfo.clientid` | `51` | Dikelola Admin; berasal dari `clientIdGov`. |
| `additionalInfo.prefix_real` | `9296` | Dikelola Admin; berasal dari `prefixReal`. |
| `additionalInfo.masa_bayar` | `2026-11` | Dapat diubah user. |
| `additionalInfo.nik` | `1200000000000000` | Dapat diubah user. |
| `additionalInfo.mata_anggaran` | `41011200100001` | Dapat diubah user. |
| `additionalInfo.denda` | `0` | Dapat diubah user. |
| `additionalInfo.customer_address` | `-` | Dapat diubah user. |
| `additionalInfo.keterangan` | `Pajak Bumi dan Bangunan` | Dapat diubah user. |

File Postman memberikan contoh nilai, tetapi tidak memuat schema atau daftar field body wajib. Karena itu importer tidak menebak status wajib. Admin harus menandai JSON path wajib berdasarkan spesifikasi resmi Bank SUMUT pada tab Body. AutoSNAP mendukung path nested seperti `additionalInfo.nik` dan `billDetails[0].billAmount.value`.

## Alur eksekusi

1. Admin membuat service atau mengimpor Postman. Setiap request disimpan sebagai service terpisah.
2. Admin meninjau endpoint, field editable, credential, function, dan ekspektasi response. Service dengan credential yang belum lengkap disimpan nonaktif.
3. Di User Management, Admin memilih menu API Workspace dan service yang diizinkan pada peran, lalu menetapkan peran pada pengguna. Backend memeriksa akses service saat menyusun katalog dan saat mengeksekusi request.
4. Petugas memilih service, membaca Dokumentasi, dan mengisi field yang diizinkan.
5. Backend memuat konfigurasi asli, memeriksa grant dan status aktif, menggabungkan input yang diizinkan, membentuk signature, lalu mengirim request aktual.
6. Response aktual divalidasi, disensor dari credential sensitif, disimpan ke History Testing, dan ditampilkan ke petugas.

## Diagnosis koneksi

Kegagalan sebelum HTTP disimpan bersama kode transport yang aman, misalnya `UND_ERR_CONNECT_TIMEOUT`, `ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, atau error sertifikat TLS. History juga menyimpan alamat IP hasil DNS, timestamp yang dikirim, offset timestamp, content type, dan ukuran request. Nilai client key, private key, signature, token, serta body tidak ditambahkan ke metadata diagnosis.

`UND_ERR_CONNECT_TIMEOUT` berarti backend belum berhasil membuka koneksi TCP/TLS ke server tujuan. Pemeriksaan berikutnya adalah public egress IP backend, allowlist firewall, VPN/routing, dan status listener port tujuan. Error header, body, atau signature baru dapat dianalisis setelah server mengembalikan status HTTP.
