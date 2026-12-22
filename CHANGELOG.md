# Catatan perubahan

Format versi: `MAYOR.MINOR.PATCH`. Angka `API` hanya naik bila aplikasi kasir butuh perubahan di script.
Bila aplikasi menampilkan peringatan "script GAS perlu diperbarui", ikuti [Cara update](README.md#cara-update).

## 1.2.0 (API 1)

- Tombol **Update sekarang** di panel: mengunduh rilis terbaru dari GitHub, mengganti `Code.gs`, `Sidebar.html`, dan `appsscript.json`, lalu menerbitkan versi baru di deployment yang sama (URL dan token tetap). Butuh Google Apps Script API aktif sekali per akun.
- `appsscript.json` kini mencantumkan izin secara eksplisit, termasuk akses internet dan Apps Script API untuk update otomatis.
- **Cek update** kini dijalankan oleh script, bukan browser.
- Panduan [Cara update](README.md#cara-update) dibagi menjadi otomatis dan manual.
- Update dari 1.0.0 atau 1.1.0 harus manual sekali (ganti `Code.gs`, `Sidebar`, dan `appsscript.json`). Setelah itu cukup pakai tombol.

## 1.1.0 (API 1)

- Panel samping **TokoArab** di Google Sheet (menu **TokoArab > Buka panel TokoArab**): panduan setup langkah demi langkah yang tercentang otomatis, tombol **Salin token** dan salin URL web app, status (versi, sync terakhir, jumlah produk dan transaksi), **Ganti token** dengan konfirmasi, dan **Cek update**.
- Script mencatat jam terakhir aplikasi kasir menghubunginya (paling sering sekali per menit) untuk ditampilkan di panel.
- Tidak ada perubahan kontrak API; aplikasi kasir tidak perlu diubah. Saat update, tambahkan file `Sidebar.html`.

## 1.0.0 (API 1)

- Rilis pertama sebagai repo terpisah, diambil dari folder `gasserver` di aplikasi TokoArab.
- Perbaikan keamanan: token tidak pernah dikirim lewat URL, batas percobaan login, cegah formula injection, `seedDemo` mati secara default.
- Menu **TokoArab** di Google Sheet untuk setup, tampilkan token, dan rotasi token tanpa membuka editor.
- `ping` membalas `versi` dan `api` supaya aplikasi bisa memeriksa kecocokan versi.
