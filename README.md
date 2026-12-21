# TokoArab GAS

Server **gratis** untuk aplikasi kasir [TokoArab](https://tokoarab.pages.dev/), memakai Google Sheets di akun Google Anda sendiri sebagai database. Cocok untuk pemilik toko yang terbiasa dengan Google Sheets dan mau mengurus setup sendiri.

> **Tidak mau repot?** Pakai **Paket Toko**: server, cadangan otomatis, dan dukungan sudah termasuk. Cukup masukkan kode toko di aplikasi kasir. [Lihat Paket Toko](https://tokoarab.pages.dev/)

| | TokoArab GAS (repo ini) | Paket Toko |
|---|---|---|
| Biaya | Gratis | Berlangganan |
| Setup | Sendiri, sekitar 15 menit | Masukkan kode toko |
| Data disimpan di | Google Sheet milik Anda | Server TokoArab |
| Update script | Manual, ikuti rilis | Otomatis |
| Dukungan | GitHub Issues, sukarela | Ada |

## Sebelum mulai

- Akun Google (Gmail biasa cukup).
- Aplikasi kasir TokoArab sudah terpasang.
- Satu Sheet = satu toko. Untuk cabang lain, buat salinan baru.

## Setup (cara mudah: salin template)

### 1. Salin template Google Sheet

Buka **[Template TokoArab GAS](TEMPLATE_SHEET_URL)** lalu klik **Buat salinan**. Sheet dan script-nya ikut tersalin ke Drive Anda.

<!-- ![Tombol Buat salinan](docs/gambar/01-buat-salinan.png) -->

### 2. Siapkan database

Di Sheet salinan Anda, tunggu menu **TokoArab** muncul di sebelah menu Bantuan (sekitar 5 detik), lalu klik **TokoArab > Buka panel TokoArab**. Panel di sisi kanan memandu langkah 2 sampai 5, dan tiap langkah tercentang setelah selesai. Klik **Siapkan database** di panel (atau menu **TokoArab > 1. Siapkan database**).

Google akan meminta izin karena script ini belum diverifikasi Google. Ini wajar untuk script pribadi:

1. Klik **Lanjutkan**, pilih akun Google Anda.
2. Klik **Lanjutan** (Advanced), lalu **Buka TokoArab GAS (tidak aman)**.
3. Klik **Izinkan**.

Script hanya meminta akses ke Sheet ini dan untuk menjalankan web app. Kodenya bisa Anda baca sendiri di [src/Code.gs](src/Code.gs).

<!-- ![Menu TokoArab](docs/gambar/02-menu-tokoarab.png) -->
<!-- ![Layar izin Google](docs/gambar/03-izin-google.png) -->

### 3. Deploy sebagai web app

1. Klik **Ekstensi > Apps Script**.
2. Klik **Terapkan > Deployment baru**.
3. Klik ikon roda gigi di sebelah "Pilih jenis", pilih **Aplikasi web**.
4. Isi:
   - **Jalankan sebagai:** Saya
   - **Yang memiliki akses:** Siapa saja
5. Klik **Terapkan**, lalu salin **URL aplikasi web** (berakhiran `/exec`).

"Siapa saja" wajib, karena aplikasi kasir memanggil URL ini tanpa login Google. Data tetap aman karena setiap permintaan harus membawa API token.

<!-- ![Deployment baru](docs/gambar/04-deployment-baru.png) -->
<!-- ![Pengaturan web app](docs/gambar/05-setelan-web-app.png) -->

### 4. Ambil token

Kembali ke Sheet, buka **TokoArab > Buka panel TokoArab**, lalu klik **Salin token**. Bila web app sudah di-deploy, URL `/exec` juga muncul di panel dengan tombol **Salin**. (Cara lama tetap ada: **TokoArab > Tampilkan token**.)

Perlakukan token seperti kata sandi. Siapa pun yang memegang URL dan token bisa membaca dan mengubah semua data toko.

<!-- ![Token](docs/gambar/06-token.png) -->

### 5. Hubungkan aplikasi kasir

Di aplikasi kasir: **Pengaturan > Sinkronisasi > Lanjutan: Google Apps Script Manual**. Tempel URL `/exec` dan token, lalu simpan.

<!-- ![Pengaturan aplikasi](docs/gambar/07-pengaturan-kasir.png) -->

Selesai. Jangan bagikan Sheet ini ke siapa pun; aplikasi tidak butuh Sheet dibagikan.

## Setup alternatif (tanpa template)

1. Buka <https://script.google.com> > **Proyek baru**.
2. Salin isi [src/Code.gs](src/Code.gs) ke file `Code.gs`. Panel samping hanya muncul untuk script yang menempel di Sheet; bila Anda memakainya, tambahkan juga file HTML bernama `Sidebar` berisi [src/Sidebar.html](src/Sidebar.html).
3. Di **Setelan proyek**, centang "Tampilkan file manifes appsscript.json di editor", lalu salin isi [src/appsscript.json](src/appsscript.json).
4. Pilih fungsi `setupBackend` di toolbar, klik **Jalankan**. Ini membuat Sheet `TokoArab DB` di Drive Anda dan token baru. Token tertulis di **Log eksekusi**.
5. Lanjutkan ke langkah 3 (deploy) dan 5 di atas.

Pengguna `clasp`: salin `.clasp.json.example` menjadi `.clasp.json`, isi `scriptId`, lalu `clasp push`.

## Cara update

Aplikasi kasir memeriksa versi script lewat `ping`. Anda juga bisa klik **Cek update** di panel TokoArab. Bila ada versi baru:

1. Buka [rilis terbaru](https://github.com/rifqiabd/assimbanipos-gas/releases) dan baca [CHANGELOG](CHANGELOG.md).
2. Di Sheet: **Ekstensi > Apps Script**. Ganti seluruh isi `Code.gs` dengan versi baru, simpan. Lakukan hal yang sama untuk `Sidebar.html` (buat file HTML bernama `Sidebar` bila belum ada).
3. **Terapkan > Kelola deployment**, klik ikon pensil, pilih **Versi: Versi baru**, klik **Terapkan**.

Langkah 3 penting: tanpa itu URL lama tetap menjalankan kode lama. Dengan cara ini URL tidak berubah, jadi aplikasi kasir tidak perlu diubah.

## Ganti token

Lakukan bila token bocor, perangkat hilang, atau karyawan berhenti: tombol **Ganti token** di panel TokoArab, atau menu **TokoArab > Ganti token (rotasi)** (atau jalankan `rotasiToken` di editor). Token lama langsung tidak berlaku. Isi token baru di setiap perangkat kasir.

## Keamanan

- Script berjalan sebagai Anda (pemilik Sheet). Sheet tidak perlu dan jangan dibagikan.
- Setiap permintaan harus membawa token yang benar; tanpa itu ditolak `UNAUTHORIZED`.
- `GET /exec` hanya membalas `pong`. Token tidak pernah dikirim lewat URL.
- Panel TokoArab hanya bisa dibuka dari dalam Sheet oleh orang yang punya akses ke Sheet itu, bukan lewat URL web app. Karena itu Sheet jangan dibagikan: siapa pun yang bisa mengedit Sheet bisa melihat token.
- **Cek update** di panel memeriksa GitHub langsung dari browser Anda, jadi script tidak butuh izin akses internet.
- Login gagal dibatasi: 5 kali gagal dalam 15 menit untuk nama yang sama akan dikunci sementara (`TERLALU_BANYAK`).
- PIN disimpan sebagai hash PBKDF2 yang dibuat aplikasi kasir.
- Teks yang diawali `= + - @` diberi awalan `'` sebelum ditulis ke Sheet supaya tidak dijalankan sebagai rumus.
- `seedDemo` (menghapus data dan mengisi data contoh) mati secara default. Hanya jalan bila properti script `ALLOW_SEED_DEMO=true`. Hapus properti itu lagi setelah dipakai. Data demo memakai PIN `1234`/`0000`, segera ganti.

**Upgrade dari versi lama** (sebelum repo ini ada): versi lama punya `GET /exec?setup=1` yang membocorkan token. Setelah update, **ganti token**, isi di semua kasir, dan periksa tab Sheet untuk sel berisi rumus yang tidak Anda buat (`=IMAGE`, `=HYPERLINK`, `=IMPORT...`).

## Masalah umum

| Pesan | Penyebab | Solusi |
|---|---|---|
| `UNAUTHORIZED` | Token salah atau sudah dirotasi | Salin ulang lewat **TokoArab > Tampilkan token** |
| `CONFIG_ERROR` | Database belum disiapkan | Jalankan **TokoArab > 1. Siapkan database** |
| Halaman login Google atau error HTML | Akses web app bukan "Siapa saja" | Kelola deployment, ubah akses ke **Siapa saja** |
| Perubahan script tidak berlaku | Deployment masih versi lama | Kelola deployment > Versi baru |
| `TERLALU_BANYAK` | 5 kali salah PIN | Tunggu 15 menit |
| Menu TokoArab tidak muncul | Script belum selesai dimuat | Muat ulang halaman Sheet |

Batas kuota Google Apps Script akun gratis cukup untuk satu toko kecil sampai menengah. Bila toko ramai dan sinkron sering lambat, pertimbangkan Paket Toko.

## Bantuan

Tanpa dukungan resmi. Lihat [SUPPORT.md](SUPPORT.md).

## Lisensi

Gratis dipakai dan diubah untuk toko Anda sendiri. **Dilarang dijual ulang.** Detail di [LICENSE](LICENSE).
