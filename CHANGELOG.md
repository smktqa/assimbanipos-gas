# Catatan perubahan

Format versi: `MAYOR.MINOR.PATCH`. Angka `API` hanya naik bila aplikasi kasir butuh perubahan di script.
Bila aplikasi menampilkan peringatan "script GAS perlu diperbarui", ikuti [Cara update](README.md#cara-update).

## 1.0.0 (API 1)

- Rilis pertama sebagai repo terpisah, diambil dari folder `gasserver` di aplikasi TokoArab.
- Perbaikan keamanan: token tidak pernah dikirim lewat URL, batas percobaan login, cegah formula injection, `seedDemo` mati secara default.
- Menu **TokoArab** di Google Sheet untuk setup, tampilkan token, dan rotasi token tanpa membuka editor.
- `ping` membalas `versi` dan `api` supaya aplikasi bisa memeriksa kecocokan versi.
