# Service API Workspace

Dokumen ini mencatat model Service API Workspace yang digunakan AutoSNAP. Setiap entri mempunyai ID tetap dan bertipe Service HTTP atau Function. Impor membaca request dan variabel dari satu Postman Collection.

## Struktur form

| Kelompok | Field | Wajib | Dikelola | Fungsi |
|---|---|---:|---|---|
| Informasi | Nama | Ya | Admin | Nama service pada katalog dan history. |
| Endpoint | Method | Ya | Admin | GET, POST, PUT, PATCH, atau DELETE. |
| Endpoint | Endpoint | Ya | Admin | URL final; tidak memakai environment terpisah. |
| Header | Nama dan nilai | Sesuai konfigurasi | Admin/user | Definisi header dan deskripsi berada pada service. Nilai bawaan per skenario dapat diganti saat pengujian. Header sensitif disimpan terenkripsi. |
| Parameter | Nama, lokasi, tipe | Sesuai konfigurasi | Admin/user | Query atau path parameter. Tipe: string, number, integer, boolean. |
| Body | Jenis dan template | Sesuai konfigurasi | Admin/user | Template JSON atau raw dapat diganti per eksekusi. Mode none menghilangkan body. |
| Auth | No Auth/Basic/Bearer/API Key/Custom | Sesuai jenis | Admin | Rahasia konfigurasi tersimpan terenkripsi. Operator dapat mengubah header saat menjalankan skenario. |
| Script | Before Request dan After Response | Tidak | Admin | Teks script Postman. Before Request menyimpan pre-request script. getXSignatureService() dan getXSignatureAccessToken() dijalankan sebagai function SNAP. After Response membaca have.status() dan responseCode. |
| Setting | Expected HTTP/response code/schema | Tidak | Admin | Membentuk hasil validasi response aktual. |
| Setting | Daftar response code | Tidak | Admin | Katalog HTTP status, business response code, message, dan keterangan sesuai spec penyedia. |

Operator dapat mengganti header, parameter yang dapat diedit, dan body pada skenario. Hak menjalankan service ditentukan oleh peran di Kelola Role, atau grant akun yang sudah ada, lalu diperiksa ulang di backend. Peran Admin dapat menjalankan seluruh service. Menyimpan peran yang memiliki menu API Workspace mengganti grant anggota peran itu. Peran tanpa menu itu tidak menghapus grant yang sudah ada. Service lama yang memiliki grant dapat dijalankan oleh penerima grant tersebut.

## Function JavaScript Dinamis

Di Master Data → API Workspace, klik **+** lalu pilih **Service HTTP** atau **Function JavaScript**. Pilihan tersebut membuka form untuk jenis entri yang dipilih. Entri dibuat saat **Simpan** ditekan.

Function bersifat sepenuhnya dinamis tanpa fungsi bisnis bawaan yang dikoding keras. Anda dapat mengisi **Deskripsi** Function (tampil pada Detail Function dan di API Workspace) agar penguji memahami tujuan dan format input/output. Di tab **Parameter**, Anda dapat menambah 0 sampai 24 parameter (dengan tombol ikon `+`), atau langsung menulis variabel di **Body Function** yang dilengkapi penanda nomor baris. Setiap parameter memiliki opsi **Wajib / Opsional** serta ikon mata **Status Tampil** (`Tampil` / `Sembunyi`) untuk mengatur apakah parameter ditampilkan di tab Request pada modul API Workspace. Parameter wajib yang disembunyikan harus diisi nilainya di Master Data; parameter wajib yang ditampilkan harus diisi saat menjalankan Function di API Workspace.

Hasil eksekusi Function menampilkan **Response JSON** di bagian atas diikuti tabel **Key / Tipe / Value / Aksi** dengan tombol ikon salin dan hapus, dan tidak membebani form Service HTTP saat pengguna berpindah entri. Katalog Workspace mengelompokkan entri dalam dropdown **Function** dan **Service** yang dapat dibuka saat dibutuhkan.

**Body Function** berisi isi logika JavaScript secara langsung tanpa pembuka `function nama() { }`. Anda bebas menulis logika apa saja (perhitungan matematika, pembentukan timestamp, validasi, signing, atau format payload) dan memakai beberapa pernyataan `return`. Nilai yang dikembalikan mengikuti isi function: teks, angka, boolean, array, atau objek dengan beberapa field (termasuk penanda error).

Untuk operasi kriptografi, encoding, UUID, dan logging di sandbox terisolasi, tersedia primitif standar berikut:
- `crypto.sign(algorithm, privateKeyPem, data, encoding)` — mendukung `RSA-SHA256` (`SHA256withRSA`), `RSA-SHA384`, `RSA-SHA512`; encoding `"base64"` (default) atau `"hex"`.
- `crypto.hmac(algorithm, secret, data, encoding)` — mendukung `sha256`, `sha384`, `sha512`; encoding `"base64"` (default) atau `"hex"`.
- `crypto.digest(algorithm, data, encoding)` — mendukung `sha256`, `sha384`, `sha512`; encoding `"base64"` (default) atau `"hex"`.
- `crypto.randomUUID()` — menghasilkan UUID v4 acak.
- `crypto.encode(text, fromEncoding, toEncoding)` — konversi antara `utf8`, `hex`, `base64`, dan `base64url`.
- `console.log(...)` — mencatat log eksekusi (otomatis disamarkan jika memuat nilai parameter rahasia).

Backend menyimpan nilai parameter terenkripsi dan membacanya saat eksekusi. Nilai biasa dapat diedit di Master Data. Untuk mengganti kredensial yang ditandai **Nilai tersimpan**, ketik nilai baru. Untuk menghapusnya, pilih **Kosongkan**. Parameter rahasia dapat diperiksa di dalam logika dan diteruskan ke `crypto.*`, namun hasil return, pesan error, dan log dilarang membocorkan isi kredensial tersebut. Letakkan private key pada parameter karena pengguna yang mendapat akses dapat membaca Body Function.

1. Buat Function JavaScript di Master Data → API Workspace sesuai kebutuhan (misalnya fungsi perhitungan, generator signature Access Token, atau generator signature Service).
2. Di API Workspace pilih Function. Parameter yang sudah diisi di Master Data dipakai langsung; lengkapi parameter yang masih kosong bila diperlukan.
3. Jalankan Function. Hasil lengkap serta masing-masing field objek (misalnya `xTimestamp` dan `xSignatureAccessToken`) langsung tampil dan dapat disalin ke header Service HTTP selama halaman Workspace terbuka.
4. Pilih **Hapus hasil** untuk mengosongkan hasil di halaman. Eksekusi Function dicatat pada audit menggunakan ID entri. History Testing mencatat request HTTP yang dijalankan operator.

## Alur antar modul

| Modul | Data dan tanggung jawab |
|---|---|
| Master Data | Service API Workspace menyimpan satu operasi per record di `autosnap_api_services`. Penyedia simulator serta relasi Dev Site, endpoint, service dan template memakai `autosnap_records`. |
| User Management | Kelola User mengubah akun. Kelola Role memetakan menu dan service. Akses service akun adalah gabungan grant di `autosnap_api_service_grants` dan service peran di `autosnap_role_services`. |
| API Workspace | Proxy Next.js meneruskan RPC ke NestJS. Backend memeriksa grant entri, menerapkan input editable, membentuk signature, mengirim HTTP, lalu memvalidasi response. |
| Client Simulator dan Dev Site Client | Kedua modul memakai konfigurasi master masing-masing. Run dapat melibatkan sesi portal ASPI, progress dan pengumpulan PDF resmi. |
| History Testing dan Dashboard | Ketiga jalur menulis ke `autosnap_runs` dengan mode masing-masing. Workspace juga mencatat pertukaran yang disensor di `autosnap_api_request_history`. Filter operator menentukan hasil yang terlihat. |

## Susunan layar

| Layar | Urutan yang dipakai |
|---|---|
| Editor service | Nama, method, dan endpoint. Tab Request Header, Request Body dan Skenario memuat definisi yang bisa diedit. |
| Form pengujian | Pilih service. Skenario tampil tertutup; membukanya menampilkan deskripsi dan ekspektasi. Isi data wajib, lalu buka override bila diperlukan. Di samping response ada penanda PASSED, FAILED, COMPLETED, atau AUTOMATION_ERROR. |
| Penyedia simulator | Pilih mode signature. Mode Function menampilkan PEM selebar form. Mode Hit API menampilkan endpoint di samping pemilih mode dan private key di bawahnya. Layar sempit menggunakan satu kolom. |
| Dokumentasi | Swagger UI ada di API Workspace, bukan di Master Data. Tab Response merinci kondisi dan ekspektasi. Tombol Gunakan skenario memilih skenario di Workspace. |

## Baseline sebelum perubahan

Pada checkout awal, lint dan production build berhasil. Suite awal meluluskan 147 dari 151 tes. Empat kegagalan yang dicatat adalah urutan pilihan Lainnya pada Client Simulator, locator tombol Tutup yang ambigu pada detail Dev Site dan dialog timeout History, serta tanda baca pada nama layanan Transfer to OTC di katalog. Setelah locator History dapat melanjutkan, pemeriksaan teks status timeout juga menemukan perbedaan label.

## Impor Postman dan kunci RSA

Pilih satu file collection JSON. Isi variabel di tingkat collection sebelum impor. Variabel yang belum terisi menghasilkan peringatan atau request dilewati jika URL atau template tidak dapat divalidasi. Script Postman tidak dieksekusi.

Bank Sumut tidak menerima RSA yang dihitung sendiri untuk Access Token. Service Access Token meminta `X-SIGNATURE` ke `/snapgov/api/v1.0.0/utilities/signature-auth` dengan private key penyedia dan `X-CLIENT-KEY` yang sama dengan Client ID penyedia. Create VA, Update VA, dan Inquiry VA meminta signature ke `/snapgov/api/v1.0.0/utilities/signature-service`. `X-PARTNER-ID` pada service itu harus sama dengan Partner ID penyedia. Signature yang ditempel sekali di header akan ditolak begitu `X-TIMESTAMP` berganti.

Untuk signing hasil impor, isi variabel kunci privat pada collection yang akan diimpor. Importer menerima PEM multiline. Backend memeriksa kunci privat RSA PKCS#1 atau PKCS#8, menangani pemisah baris literal `\\n` serta PEM lama yang kehilangan baris saat ditempel ke input satu baris. Key kosong saat edit mempertahankan ciphertext tersimpan. Untuk HMAC service, importer memakai path relatif dari variabel `endPointUrl` ketika collection menandatangani path tersebut. Prefix path pada base URL tetap menjadi bagian URL tujuan. Metadata prefix diperoleh saat impor. Service yang diimpor dengan versi lama dapat diimpor kembali dan diverifikasi sebelum mengganti grant. Export yang berisi nilai variabel kosong memerlukan pengisian credential dahulu.

## Riwayat pengiriman dan versi edit

Workspace membuat ID eksekusi untuk setiap pengiriman. Backend mencatat ID sebelum memanggil service. Bila koneksi terputus, gunakan **Periksa hasil tersimpan** atau cari ID itu pada History. Status **Hasil belum terkonfirmasi** berarti hasil akhir belum tercatat. Cocokkan ID dan catatan penerima sebelum memutuskan untuk mengirim transaksi baru. Eksekusi ulang dengan ID yang sama ditolak dengan HTTP 409.

Untuk memperbarui service melalui RPC, kirim `expectedVersion` dari `updatedAt` yang dikembalikan oleh `workspaceAdminList` atau penyimpanan sebelumnya. Jika mendapat HTTP 409, baca versi terbaru dan tinjau perubahan sebelum menyimpan kembali. Pembuatan service baru tidak memerlukan versi.

## Skenario dan hasil langsung

Daftar Request Header pada detail service dan tab Request mengikuti nama, ejaan, urutan, sifat (**Wajib / Opsional**), dan **Status Tampil** (`Tampil` / `Sembunyi`) pada Master Data. Header yang disembunyikan tetap dikirim mengikuti nilai bawaan Master Data/skenario dan tidak dapat ditimpa dari tab Request. Header yang ditandai **Wajib** menampilkan peringatan/alert jika nilainya belum diisi saat menjalankan request (kecuali dikosongkan secara eksplisit untuk pengujian negatif). Header HTTP untuk mengirim body JSON dapat dibentuk saat pengiriman. Service Bearer lama yang menyimpan autentikasi di luar daftar header menyediakan kolom access token tersendiri.

Simpan nama dan Expected HTTP untuk setiap skenario. Header skenario dapat memiliki nilai bawaan. Nilai yang diketik saat eksekusi berlaku untuk request itu saja. Untuk Authorization, contoh yang dapat langsung digunakan adalah **Bearer dummy-snap-token**. Memilih **Kosongkan untuk request ini** atau menghapus nilai yang diketik mengirim request tanpa header tersebut. Reset mengembalikan nilai bawaan. Workspace tidak mengambil token otomatis dari service lain.

Buka Response Body pada hasil skenario. Privilege **Lihat kredensial pada response langsung API Workspace** mengizinkan operator melihat dan menyalin body aktual pada eksekusi miliknya, setelah pemeriksaan akses Workspace dan service. Admin memiliki privilege ini. Pada akun biasa, respons tersanitasi diberi keterangan saat isinya disamarkan. Body yang melampaui batas 1 MB memiliki penanda pemotongan. Kedua tabel history menyimpan hasil yang sudah disensor. Unduhan bukti bersumber dari history.

Status skenario mengikuti perbandingan HTTP. Expected 401 dan actual 401 menghasilkan **PASSED**, sedangkan actual 200 menghasilkan **FAILED**. Gangguan transport menghasilkan **AUTOMATION_ERROR**. Pada service lama tanpa skenario, response yang diterima berstatus **COMPLETED** dan pemeriksaan kontrak tersimpan terpisah.

## Pola dokumentasi SNAP

Portal resmi SNAP ASPI versi 1.0.2 mengelompokkan dokumentasi per layanan menjadi Overview, Guides/spesifikasi parameter, Code Snippets, dan Response Code. AutoSNAP menerapkan pola yang sama secara ringkas pada tombol **Dokumentasi** setiap service:

| Bagian AutoSNAP | Sumber data | Tujuan |
|---|---|---|
| Swagger UI | Dokumen OpenAPI 3.1 dari konfigurasi service | Menampilkan operasi, parameter, contoh request, dan response per HTTP. Pengiriman request menggunakan tombol Kirim di Workspace. |
| Overview | Nama, code, method, endpoint, auth | Menjelaskan identitas dan path layanan. |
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
| Auth | Bearer Token yang diisi saat pengujian |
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
| `Authorization` | Bearer Token | Diisi operator saat pengujian |

### Request body

| JSON path | Contoh aman | Hasil impor |
|---|---|---|
| `partnerServiceId` | `9296` | Nilai awal berasal dari `prefixVa`. |
| `virtualAccountName` | `Nama Wajib Pajak` | Dapat diubah user. |
| `virtualAccountEmail` | `user@example.test` | Dapat diubah user. |
| `virtualAccountPhone` | `081234567890` | Dapat diubah user. |
| `billDetails[0].billAmount.value` | `100000.00` | Dapat diubah user. |
| `billDetails[0].billAmount.currency` | `IDR` | Dapat diubah user. |
| `virtualAccountTrxType` | `C` | Dapat diubah user. |
| `expiredDate` | `2026-12-20T23:59:59+07:00` | Dapat diubah user. |
| `additionalInfo.clientid` | `51` | Nilai awal berasal dari `clientIdGov`. |
| `additionalInfo.prefix_real` | `9296` | Nilai awal berasal dari `prefixReal`. |
| `additionalInfo.masa_bayar` | `2026-11` | Dapat diubah user. |
| `additionalInfo.nik` | `1200000000000000` | Dapat diubah user. |
| `additionalInfo.mata_anggaran` | `41011200100001` | Dapat diubah user. |
| `additionalInfo.denda` | `0` | Dapat diubah user. |
| `additionalInfo.customer_address` | `-` | Dapat diubah user. |
| `additionalInfo.keterangan` | `Pajak Bumi dan Bangunan` | Dapat diubah user. |

Nilai template menjadi titik awal pengujian. Operator dapat mengubah tipe, mengosongkan nilai atau menghapus properti sebelum mengirim request.

## Alur eksekusi

1. Admin membuat service atau mengimpor Postman. Setiap request disimpan sebagai service terpisah.
2. Admin meninjau endpoint, field editable, credential, function, dan ekspektasi response. Lengkapi nilai yang dibutuhkan sebelum menjalankan request.
3. Di User Management, Admin memilih menu API Workspace dan service yang diizinkan pada peran, lalu menetapkan peran pada pengguna. Backend memeriksa akses service saat menyusun katalog dan saat mengeksekusi request.
4. Petugas memilih service, membaca Dokumentasi, dan mengisi field yang diizinkan.
5. Backend memuat konfigurasi asli, memeriksa grant entri, menggabungkan input yang diizinkan, membentuk signature, lalu mengirim request aktual.
6. Backend memvalidasi response aktual dan menyimpan salinan tersanitasi ke History Testing. Respons langsung mengikuti privilege operator.

## Diagnosis koneksi

Kegagalan sebelum HTTP disimpan bersama kode transport yang aman, misalnya `UND_ERR_CONNECT_TIMEOUT`, `ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, atau error sertifikat TLS. History juga menyimpan alamat IP hasil DNS, timestamp yang dikirim, offset timestamp, content type, dan ukuran request. Nilai client key, private key, signature, token, serta body tidak ditambahkan ke metadata diagnosis.

`UND_ERR_CONNECT_TIMEOUT` berarti backend belum berhasil membuka koneksi TCP/TLS ke server tujuan. Pemeriksaan berikutnya adalah public egress IP backend, allowlist firewall, VPN/routing, dan status listener port tujuan. Error header, body, atau signature baru dapat dianalisis setelah server mengembalikan status HTTP.
