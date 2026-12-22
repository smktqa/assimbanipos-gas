/**
 * TokoArab GAS: server gratis untuk aplikasi kasir TokoArab, memakai Google Sheets sebagai database.
 * https://github.com/smktqa/assimbanipos-gas
 * Kontrak: POST { action, token, payload } → JSON
 * DB: Google Spreadsheet (tab per entitas). ID spreadsheet di properti SCRIPT.
 * Setup & rotasi token: lihat README.md (menu TokoArab di Sheet, atau jalankan setupBackend dari editor).
 */

// Versi script ini. Aplikasi kasir membaca `api` dari action `ping` dan memberi peringatan
// bila script lebih lama dari yang dibutuhkan. Naikkan API_VERSI hanya bila kontrak berubah.
var VERSI = '1.2.0';
var API_VERSI = 1;

var SS_ID = PropertiesService.getScriptProperties().getProperty('SHEET_ID');

var TABELS = {
  Produk: ['id', 'kode', 'nama', 'kategoriId', 'stokBase', 'stokMin', 'aktif', 'updatedAt'],
  Satuan: ['id', 'produkId', 'nama', 'faktor', 'hargaBeli', 'hargaJual', 'hpp', 'urutan', 'isBase'],
  Kategori: ['id', 'nama'],
  Pelanggan: ['id', 'nama', 'telepon'],
  Akun: ['id', 'nama', 'pin', 'role', 'izin'],
  Transaksi: ['id', 'nomor', 'tipe', 'tanggal', 'pelangganId', 'kasir', 'subtotal', 'diskon', 'total', 'bayar', 'kembalian', 'metodeBayar', 'catatan', 'shiftId', 'createdAt'],
  DetailTransaksi: ['id', 'transaksiId', 'produkId', 'produkNama', 'satuanNama', 'qty', 'beratGram', 'hargaSatuan', 'hppSatuan', 'diskon', 'subtotal'],
  StokLog: ['id', 'produkId', 'produkNama', 'tanggal', 'tipe', 'qtyBase', 'saldoBase', 'referensi', 'catatan', 'createdAt'],
  Setting: ['key', 'value'],
  // shift & kas laci lintas perangkat (dashboard owner). Last-write-wins per baris via updatedAt.
  Shift: ['id', 'deviceId', 'kasirNama', 'buka', 'tutup', 'kasAwal', 'setoran', 'updatedAt'],
  KasLaci: ['key', 'tanggal', 'shiftId', 'user', 'kasAwal', 'setoran', 'updatedAt'],
};

// Kode error yang boleh dikirim ke klien apa adanya; selain ini → SERVER_ERROR (detail hanya di log).
var ERROR_AMAN = ['UNAUTHORIZED', 'UNKNOWN_ACTION', 'UNKNOWN_TABLE', 'BAD_REQUEST', 'TERLALU_BANYAK',
  'SEED_DEMO_DISABLED', 'SEED_DEMO_CONFIRMATION_REQUIRED', 'MINIMAL_1_ADMIN'];

function sanitizeError_(err) {
  var raw = String(err && err.message || err || 'SERVER_ERROR');
  for (var i = 0; i < ERROR_AMAN.length; i++) {
    if (raw.indexOf(ERROR_AMAN[i]) === 0) return ERROR_AMAN[i]; // tanpa echo input klien
  }
  if (raw.indexOf('SHEET_ID') >= 0) return 'CONFIG_ERROR';
  return 'SERVER_ERROR';
}

/** Bandingkan string tanpa berhenti di karakter pertama yang beda (constant-time-ish). */
function samaAman_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.length || a.length !== b.length) return false;
  var beda = 0;
  for (var i = 0; i < a.length; i++) beda |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return beda === 0;
}

function doPost(e) {
  try {
    var body;
    try {
      body = JSON.parse(e && e.postData && e.postData.contents);
    } catch (_) {
      body = null;
    }
    if (!body || typeof body !== 'object') return json({ ok: false, error: 'BAD_REQUEST' }, 400);
    var token = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
    if (!token || !samaAman_(String(body.token || ''), token)) {
      return json({ ok: false, error: 'UNAUTHORIZED' }, 401);
    }
    catatSync_();
    var action = body.action;
    var payload = (body.payload && typeof body.payload === 'object') ? body.payload : {};
    // getRevisi: baca ringan TANPA lock (PropertiesService atomik, ~milidetik)
    if (action === 'getRevisi') {
      return json({ ok: true, result: { revisi: getRevisi_() } });
    }
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      var result = handle(action, payload);
      return json({ ok: true, result: result });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error(String(err && err.stack || err));
    return json({ ok: false, error: sanitizeError_(err) }, 500);
  }
}

function json(data, code) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ===== revision counter (client memakai ini untuk tahu kapan perlu sync) =====

function getRevisi_() {
  return Number(PropertiesService.getScriptProperties().getProperty('REVISI') || 0);
}

function bumpRevisi_() {
  var props = PropertiesService.getScriptProperties();
  props.setProperty('REVISI', String(getRevisi_() + 1));
}

// Jam terakhir aplikasi kasir menghubungi script (untuk panel di Sheet). Ditulis paling sering
// sekali per menit supaya tidak menghabiskan kuota PropertiesService.
function catatSync_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var now = Date.now();
    if (now - Number(props.getProperty('TERAKHIR_SYNC') || 0) > 60000) {
      props.setProperty('TERAKHIR_SYNC', String(now));
    }
  } catch (_) {
    // jangan gagalkan permintaan hanya karena catatan ini
  }
}

var APPINFO_KEYS = ['tokoNama', 'alamat', 'telepon', 'footerStruk'];

function saveAppInfo(p) {
  var data = p.data || {};
  for (var i = 0; i < APPINFO_KEYS.length; i++) {
    var key = APPINFO_KEYS[i];
    if (data[key] !== undefined && data[key] !== null) {
      upsertRow_('Setting', { key: key, value: String(data[key]) });
    }
  }
  bumpRevisi_();
  return { ok: true };
}

function handle(action, p) {
  switch (action) {
    case 'ping': return { pong: true, time: Date.now(), versi: VERSI, api: API_VERSI };
    case 'getRevisi': return { revisi: getRevisi_() };
    case 'getAll': return getAll(p.table);
    case 'saveProduk': return saveProduk(p);
    case 'saveSatuan': return saveSatuan(p);
    case 'saveKategori': return saveKategori(p);
    case 'savePelanggan': return savePelanggan(p);
    case 'saveAkun': return saveAkun(p);
    case 'deleteKategori': return deleteKategori(p);
    case 'deletePelanggan': return deletePelanggan(p);
    case 'deleteAkun': return deleteAkun(p);
    case 'saveAppInfo': return saveAppInfo(p);
    case 'login': return login(p);
    case 'getAkun': return getAkun(p);
    case 'createTransaksi': return createTransaksi(p);
    case 'getTransaksi': return getTransaksi(p);
    case 'getStokLogs': return getStokLogs(p);
    case 'saveShiftKas': return saveShiftKas(p);
    case 'seedDemo': return seedDemo(p); // mati kecuali ALLOW_SEED_DEMO=true + confirm
    default: throw new Error('UNKNOWN_ACTION');
  }
}

function ss_() {
  if (!SS_ID) throw new Error('SHEET_ID belum diset di properti script');
  var s = SpreadsheetApp.openById(SS_ID);
  for (var t in TABELS) {
    if (!s.getSheetByName(t)) {
      var sh = s.insertSheet(t);
      sh.appendRow(TABELS[t]);
      if (t === 'Akun') sh.getRange('A:D').setNumberFormat('@'); // PIN teks, jangan di-coerce jadi angka
    }
  }
  return s;
}

function sheet_(name) {
  return ss_().getSheetByName(name);
}

function readAll_(name) {
  var sh = sheet_(name);
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return [];
  var cols = TABELS[name];
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var row = {};
    var empty = true;
    for (var j = 0; j < cols.length; j++) {
      row[cols[j]] = normalize_(vals[i][j]);
      if (vals[i][j] !== '' && vals[i][j] !== null) empty = false;
    }
    if (!empty) out.push(row);
  }
  return out;
}

function normalize_(v) {
  if (typeof v === 'string') v = bukaEscape_(v);
  if (typeof v === 'string' && v !== '' && !/^0\d/.test(v) && !isNaN(Number(v))) return Number(v);
  if (typeof v === 'string' && v === 'true') return true;
  if (typeof v === 'string' && v === 'false') return false;
  return v;
}

// ===== cegah formula injection (C-07) =====
// String yang diawali = + - @ TAB CR akan dieksekusi Sheets sebagai formula → beri awalan '.
// Angka murni ("-5") dibiarkan supaya tetap angka di sheet.
var AWAL_BAHAYA = /^[=+\-@\t\r]/;
var ANGKA_MURNI = /^-?\d+(\.\d+)?$/;

function escapeSel_(v) {
  if (typeof v !== 'string' || !AWAL_BAHAYA.test(v) || ANGKA_MURNI.test(v)) return v;
  return "'" + v;
}

/** Kebalikan escapeSel_: Sheets biasanya membuang ' sendiri, tapi sel format teks (@) menyimpannya. */
function bukaEscape_(v) {
  return (typeof v === 'string' && v.charAt(0) === "'" && AWAL_BAHAYA.test(v.slice(1))) ? v.slice(1) : v;
}

function kunciSel_(v) {
  return bukaEscape_(String(v));
}

function barisAman_(row, cols) {
  var out = [];
  for (var j = 0; j < cols.length; j++) {
    var v = row[cols[j]];
    out.push(escapeSel_(v === undefined || v === null ? '' : v));
  }
  return out;
}

function upsertRow_(name, row) {
  if (!row || typeof row !== 'object') throw new Error('BAD_REQUEST');
  var sh = sheet_(name);
  var cols = TABELS[name];
  var id = row.id !== undefined ? row.id : row[cols[0]];
  if (id === undefined || id === null || String(id) === '') throw new Error('BAD_REQUEST');
  var matchId = String(id);
  var target = barisAman_(row, cols);
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (kunciSel_(vals[i][0]) === matchId) {
      sh.getRange(i + 1, 1, 1, cols.length).setValues([target]);
      return 'updated';
    }
  }
  sh.appendRow(target);
  return 'inserted';
}

function deleteAllExcept_(name, ids) {
  var sh = sheet_(name);
  var vals = sh.getDataRange().getValues();
  var keep = new Set(ids.map(String));
  for (var i = vals.length - 1; i >= 1; i--) {
    if (!keep.has(kunciSel_(vals[i][0]))) sh.deleteRow(i + 1);
  }
}

function deleteRow_(name, id) {
  var sh = sheet_(name);
  var vals = sh.getDataRange().getValues();
  var match = String(id);
  for (var i = 1; i < vals.length; i++) {
    if (kunciSel_(vals[i][0]) === match) {
      sh.deleteRow(i + 1);
      return true;
    }
  }
  return false;
}

function getAll(t) {
  if (!Object.prototype.hasOwnProperty.call(TABELS, t)) throw new Error('UNKNOWN_TABLE');
  return readAll_(t);
}

// ===== master =====
function saveProduk(p) {
  upsertRow_('Produk', p.produk);
  bumpRevisi_();
  return { status: 'ok', produkId: p.produk.id };
}

function saveSatuan(p) {
  var list = p.list || [];
  for (var i = 0; i < list.length; i++) upsertRow_('Satuan', list[i]);
  bumpRevisi_();
  return { status: 'ok', count: list.length };
}

function saveKategori(p) {
  upsertRow_('Kategori', p.kategori);
  bumpRevisi_();
  return { status: 'ok', id: p.kategori.id };
}

function savePelanggan(p) {
  upsertRow_('Pelanggan', p.pelanggan);
  bumpRevisi_();
  return { status: 'ok', id: p.pelanggan.id };
}

function saveAkun(p) {
  if (!p.akun || typeof p.akun !== 'object') throw new Error('BAD_REQUEST');
  var a = {
    id: p.akun.id,
    nama: p.akun.nama,
    pin: simpanPin_(p.akun.pin),
    role: p.akun.role,
    izin: Array.isArray(p.akun.izin) ? p.akun.izin.join(',') : String(p.akun.izin || ''),
  };
  upsertRow_('Akun', a);
  bumpRevisi_();
  return { status: 'ok', id: p.akun.id };
}

// ===== PIN (format lihat spec: h1$<iter>$<salt>$<hash>, atau legacy teks) =====
// Hash disimpan apa adanya (kasir yang menghitung PBKDF2). Legacy diberi prefiks 'p'
// agar Google Sheets tidak mengubah '0000' jadi angka 0.
function simpanPin_(pin) {
  var s = pinTersimpan_(pin);
  return s.indexOf('h1$') === 0 ? s : 'p' + s;
}

/** Nilai pin tanpa prefiks 'p' dari sheet. */
function pinTersimpan_(pin) {
  return String(pin === undefined || pin === null ? '' : pin).replace(/^p/, '');
}

var LOGIN_MAKS_GAGAL = 5;
var LOGIN_JENDELA_DETIK = 15 * 60;

function kunciGagal_(nama) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(nama), Utilities.Charset.UTF_8);
  return 'login-gagal:' + Utilities.base64EncodeWebSafe(d);
}

function deleteKategori(p) {
  deleteRow_('Kategori', p.id);
  // produk yang memakai kategori → kategoriId dikosongkan
  var prods = readAll_('Produk');
  var updated = 0;
  for (var i = 0; i < prods.length; i++) {
    if (String(prods[i].kategoriId) === String(p.id)) {
      prods[i].kategoriId = '';
      prods[i].updatedAt = Date.now();
      upsertRow_('Produk', prods[i]);
      updated++;
    }
  }
  bumpRevisi_();
  return { status: 'ok', produkDikosongkan: updated };
}

function deletePelanggan(p) {
  deleteRow_('Pelanggan', p.id);
  bumpRevisi_();
  return { status: 'ok', id: p.id };
}

function deleteAkun(p) {
  var all = readAll_('Akun');
  var admins = 0;
  for (var i = 0; i < all.length; i++) {
    if (all[i].role === 'admin') admins++;
    if (String(all[i].id) === String(p.id)) {
      if (all[i].role === 'admin' && admins <= 1) throw new Error('MINIMAL_1_ADMIN');
    }
  }
  deleteRow_('Akun', p.id);
  bumpRevisi_();
  return { status: 'ok', id: p.id };
}

function login(p) {
  var nama = String(p.nama === undefined || p.nama === null ? '' : p.nama);
  var pin = String(p.pin === undefined || p.pin === null ? '' : p.pin);
  if (!nama) throw new Error('BAD_REQUEST');
  var cache = CacheService.getScriptCache();
  var kunci = kunciGagal_(nama);
  var gagal = Number(cache.get(kunci) || 0);
  if (gagal >= LOGIN_MAKS_GAGAL) throw new Error('TERLALU_BANYAK');

  var all = readAll_('Akun');
  var hashCocokNama = null;
  for (var i = 0; i < all.length; i++) {
    if (String(all[i].nama) !== nama) continue;
    var tersimpan = pinTersimpan_(all[i].pin);
    if (tersimpan.indexOf('h1$') === 0) {
      // GAS tidak sanggup PBKDF2 100k cepat → kasir yang memverifikasi (spec §3)
      if (!hashCocokNama) {
        hashCocokNama = all[i];
        hashCocokNama.pin = tersimpan;
      }
    } else if (pin && samaAman_(tersimpan, pin)) {
      cache.remove(kunci);
      return { status: 'ok', akun: all[i] };
    }
  }
  if (hashCocokNama) return { status: 'verifikasi', akun: hashCocokNama };
  // TTL tidak diperpanjang per gagal secara presisi (CacheService tanpa increment atomik), cukup untuk throttle
  cache.put(kunci, String(gagal + 1), LOGIN_JENDELA_DETIK);
  return { status: 'invalid' };
}

function getAkun(p) {
  if (p.id) {
    var all = readAll_('Akun');
    for (var i = 0; i < all.length; i++) {
      if (String(all[i].id) === String(p.id)) return all[i];
    }
    return null;
  }
  return readAll_('Akun');
}

// ===== transaksi (server adalah sumber kebenaran stok & nomor faktur) =====
function createTransaksi(p) {
  var tx = p.transaksi;
  var detail = p.detail || [];
  var stokLogs = p.stokLogs || [];
  var counter = Number(getSettingV_('noFaktur') || 0);

  if (tx) {
    if (!tx.nomor) {
      // online: server yang menetapkan nomor faktur global
      counter++;
      tx.nomor = formatNomorFaktur_(counter);
    } else {
      // offline: klien sudah menetapkan nomor; pastikan counter global tidak bentrok
      var m = String(tx.nomor).match(/(\d+)$/);
      if (m) counter = Math.max(counter, Number(m[1]));
    }
    upsertRow_('Transaksi', tx);
    for (var i = 0; i < detail.length; i++) upsertRow_('DetailTransaksi', detail[i]);
    setSettingV_('noFaktur', String(counter));
  }

  for (var j = 0; j < stokLogs.length; j++) upsertRow_('StokLog', stokLogs[j]);

  // recompute stok dari SEMUA StokLog per produk (server = sumber kebenaran),
  // sehingga aman walau 2 device menabrak pada waktu bersamaan
  var touched = {};
  for (var m2 = 0; m2 < stokLogs.length; m2++) touched[String(stokLogs[m2].produkId)] = true;
  var semuaLog = readAll_('StokLog');
  var byProduk = {};
  for (var x = 0; x < semuaLog.length; x++) {
    var l = semuaLog[x];
    (byProduk[String(l.produkId)] = byProduk[String(l.produkId)] || []).push(l);
  }
  var prods = readAll_('Produk');
  var produkMap = {};
  for (var k = 0; k < prods.length; k++) produkMap[String(prods[k].id)] = prods[k];
  for (var pid in touched) {
    var logs = byProduk[pid] || [];
    logs.sort(function (a, b) { return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0); });
    var stok = 0;
    for (var y = 0; y < logs.length; y++) {
      if (logs[y].tipe === 'SALDO_AWAL' || logs[y].tipe === 'OPNAME') stok = Number(logs[y].qtyBase || 0);
      else stok += Number(logs[y].qtyBase || 0);
    }
    var prod = produkMap[pid];
    if (prod) {
      prod.stokBase = stok;
      prod.updatedAt = Date.now();
      upsertRow_('Produk', prod);
    }
  }
  bumpRevisi_();
  return { status: 'ok', nomor: tx ? tx.nomor : null, counter: counter };
}

// ===== shift & kas laci (last-write-wins; baris lebih lama diabaikan) =====
function saveShiftKas(p) {
  var shifts = p.shifts || [];
  var kas = p.kas || [];
  var ubah = 0;
  if (shifts.length) ubah += upsertTerbaru_('Shift', shifts, 'id');
  if (kas.length) ubah += upsertTerbaru_('KasLaci', kas, 'key');
  if (ubah > 0) bumpRevisi_();
  return { status: 'ok', diubah: ubah };
}

function upsertTerbaru_(name, rows, kunci) {
  var ada = {};
  var semua = readAll_(name);
  for (var i = 0; i < semua.length; i++) ada[String(semua[i][kunci])] = Number(semua[i].updatedAt) || 0;
  var n = 0;
  for (var j = 0; j < rows.length; j++) {
    var r = rows[j];
    var k = String(r[kunci]);
    if (ada[k] !== undefined && ada[k] > (Number(r.updatedAt) || 0)) continue;
    upsertRow_(name, r);
    n++;
  }
  return n;
}

function formatNomorFaktur_(counter, tanggal) {
  var d = tanggal || new Date();
  var pad = function (n, l) { n = String(n); while (n.length < l) n = '0' + n; return n; };
  return 'TRX-' + d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + '-' + pad(counter, 4);
}

function getSettingV_(key) {
  var sh = sheet_('Setting');
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (kunciSel_(vals[i][0]) === key) return normalize_(vals[i][1]);
  }
  return undefined;
}

function setSettingV_(key, value) {
  upsertRow_('Setting', { key: key, value: value });
}

function getTransaksi(p) {
  var all = readAll_('Transaksi');
  var dari = p.dari || 0, sampai = p.sampai || Number.MAX_SAFE_INTEGER;
  var out = [];
  for (var i = 0; i < all.length; i++) {
    var t = all[i];
    if (t.tanggal >= dari && t.tanggal <= sampai && (!p.tipe || t.tipe === p.tipe)) out.push(t);
  }
  var detailAll = readAll_('DetailTransaksi');
  var detailMap = {};
  for (var j = 0; j < detailAll.length; j++) {
    var id = detailAll[j].transaksiId;
    (detailMap[id] = detailMap[id] || []).push(detailAll[j]);
  }
  return { transaksi: out, detail: detailMap };
}

function getStokLogs(p) {
  var all = readAll_('StokLog');
  if (!p.produkId) return all;
  return all.filter(function (l) { return String(l.produkId) === String(p.produkId); });
}

// ===== admin (HANYA dijalankan dari editor Apps Script) =====
function doGet() {
  // jangan pernah kembalikan token/konfigurasi lewat GET (C-01).
  // Jangan juga sajikan HtmlService di sini: halaman itu bisa memanggil panelToken() lewat google.script.run.
  return ContentService.createTextOutput('pong');
}

function buatToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

/**
 * Jalankan SEKALI dari editor (Run ▶ setupBackend): buat Spreadsheet DB + API token.
 * Token & URL sheet ditulis ke log eksekusi (hanya terlihat oleh pemilik/editor project).
 */
function setupBackend() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SHEET_ID')) {
    // Salinan template (script menempel di Sheet): pakai Sheet itu sendiri. Script mandiri: buat Sheet baru.
    var ss = sheetInduk_() || SpreadsheetApp.create('TokoArab DB');
    props.setProperty('SHEET_ID', ss.getId());
  }
  if (!props.getProperty('API_TOKEN')) {
    props.setProperty('API_TOKEN', buatToken_());
  }
  SS_ID = props.getProperty('SHEET_ID');
  ss_(); // buat tab-tab tabel
  console.log('Sheet DB: https://docs.google.com/spreadsheets/d/' + SS_ID + '/edit');
  console.log('API_TOKEN: ' + props.getProperty('API_TOKEN'));
  console.log('Lanjut: Deploy > New deployment > Web app, lalu isi URL /exec + token di aplikasi kasir.');
}

/** Sheet tempat script ini menempel, atau null untuk script mandiri. */
function sheetInduk_() {
  try {
    return SpreadsheetApp.getActiveSpreadsheet();
  } catch (_) {
    return null;
  }
}

// ===== menu "TokoArab" di Google Sheet (hanya untuk salinan template) =====

function onOpen() {
  SpreadsheetApp.getUi().createMenu('TokoArab')
    .addItem('Buka panel TokoArab', 'menuPanel')
    .addSeparator()
    .addItem('1. Siapkan database', 'menuSetup')
    .addItem('Tampilkan token', 'menuToken')
    .addItem('Ganti token (rotasi)', 'menuRotasi')
    .addSeparator()
    .addItem('Cek versi script', 'menuVersi')
    .addToUi();
}

function menuPanel() {
  var html = HtmlService.createHtmlOutputFromFile('Sidebar').setTitle('TokoArab');
  SpreadsheetApp.getUi().showSidebar(html);
}

function menuSetup() {
  setupBackend();
  SpreadsheetApp.getUi().alert('Database siap.\n\nLangkah berikut: Ekstensi > Apps Script > Terapkan > Deployment baru > Aplikasi web ' +
    '(Jalankan sebagai: Saya, Yang memiliki akses: Siapa saja). Lalu buka menu TokoArab > Tampilkan token.');
}

function menuToken() {
  var token = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  SpreadsheetApp.getUi().alert(token
    ? 'API token (rahasiakan, perlakukan seperti kata sandi):\n\n' + token
    : 'Belum ada token. Jalankan menu TokoArab > 1. Siapkan database dulu.');
}

function menuRotasi() {
  var ui = SpreadsheetApp.getUi();
  var jawab = ui.alert('Ganti token?', 'Token lama langsung tidak berlaku. Semua perangkat kasir harus diisi token baru.', ui.ButtonSet.YES_NO);
  if (jawab !== ui.Button.YES) return;
  rotasiToken();
  menuToken();
}

function menuVersi() {
  SpreadsheetApp.getUi().alert('TokoArab GAS versi ' + VERSI + ' (API ' + API_VERSI + ').\n\n' +
    'Cek versi terbaru di https://github.com/smktqa/assimbanipos-gas/releases');
}

/** Jalankan dari editor bila token bocor / ganti perangkat: token lama langsung tidak berlaku. */
function rotasiToken() {
  var token = buatToken_();
  PropertiesService.getScriptProperties().setProperty('API_TOKEN', token);
  console.log('API_TOKEN baru: ' + token);
  console.log('Perbarui token di setiap perangkat kasir (Pengaturan > Koneksi).');
}

/** Info ringkas untuk editor; tidak terekspos lewat HTTP. */
function getInfo() {
  var props = PropertiesService.getScriptProperties();
  var info = {
    versi: VERSI,
    api: API_VERSI,
    sheetId: props.getProperty('SHEET_ID') || null,
    hasToken: !!props.getProperty('API_TOKEN'),
    seedDemoAktif: props.getProperty('ALLOW_SEED_DEMO') === 'true',
  };
  console.log(JSON.stringify(info));
  return info;
}

// ===== panel samping (Sidebar.html). Hanya bisa dipanggil dari Sheet oleh orang yang bisa membukanya,
// bukan lewat web app: fungsi berakhiran _ tidak bisa dipanggil google.script.run, yang lain bisa. =====

function jumlahBaris_(s, nama) {
  var sh = s.getSheetByName(nama);
  return sh ? Math.max(0, sh.getLastRow() - 1) : 0;
}

/** URL web app /exec bila sudah di-deploy, atau null. */
function urlWebApp_() {
  try {
    var url = ScriptApp.getService().getUrl();
    return url && /\/exec$/.test(url) ? url : null;
  } catch (_) {
    return null;
  }
}

function panelStatus() {
  var props = PropertiesService.getScriptProperties();
  var sheetId = props.getProperty('SHEET_ID');
  var status = {
    versi: VERSI,
    api: API_VERSI,
    dbSiap: false,
    adaToken: !!props.getProperty('API_TOKEN'),
    urlWebApp: urlWebApp_(),
    terakhirSync: Number(props.getProperty('TERAKHIR_SYNC') || 0) || null,
    produk: null,
    transaksi: null,
  };
  if (sheetId) {
    try {
      var s = SpreadsheetApp.openById(sheetId);
      status.dbSiap = true;
      status.produk = jumlahBaris_(s, 'Produk');
      status.transaksi = jumlahBaris_(s, 'Transaksi');
    } catch (err) {
      console.error(String(err && err.stack || err));
    }
  }
  return status;
}

function panelSetup() {
  setupBackend();
  return panelStatus();
}

function panelToken() {
  return PropertiesService.getScriptProperties().getProperty('API_TOKEN') || '';
}

function panelRotasi() {
  rotasiToken();
  return panelToken();
}

// ===== update otomatis dari rilis GitHub (tombol "Update sekarang" di panel) =====
// Hanya jalan saat pemilik Sheet menekan tombol, tidak pernah sendiri. Butuh Google Apps Script API
// aktif di https://script.google.com/home/usersettings (sekali saja per akun Google).

var REPO_GITHUB = 'smktqa/assimbanipos-gas';
var URL_SETELAN_API = 'https://script.google.com/home/usersettings';
// Nama file di project Apps Script → path di repo. File lain milik pengguna tidak disentuh.
var FILE_RILIS = [
  { name: 'appsscript', type: 'JSON', path: 'src/appsscript.json' },
  { name: 'Code', type: 'SERVER_JS', path: 'src/Code.gs' },
  { name: 'Sidebar', type: 'HTML', path: 'src/Sidebar.html' },
];

function bandingVersi_(a, b) {
  var x = String(a).replace(/^v/, '').split('.'), y = String(b).replace(/^v/, '').split('.');
  for (var i = 0; i < 3; i++) {
    var d = (Number(x[i]) || 0) - (Number(y[i]) || 0);
    if (d) return d;
  }
  return 0;
}

function ambil_(url, opsi) {
  opsi = opsi || {};
  opsi.muteHttpExceptions = true;
  var res = UrlFetchApp.fetch(url, opsi);
  return { kode: res.getResponseCode(), teks: res.getContentText() };
}

function rilisTerbaru_() {
  var r = ambil_('https://api.github.com/repos/' + REPO_GITHUB + '/releases/latest',
    { headers: { Accept: 'application/vnd.github+json' } });
  if (r.kode === 404) return null;
  if (r.kode !== 200) throw new Error('Gagal membaca rilis GitHub (HTTP ' + r.kode + ').');
  var j = JSON.parse(r.teks);
  return { tag: j.tag_name, versi: String(j.tag_name).replace(/^v/, ''), url: j.html_url, catatan: j.body || '' };
}

/** Dipanggil panel: ada versi baru atau tidak. */
function panelCekUpdate() {
  var rilis = rilisTerbaru_();
  if (!rilis) return { ada: false, versiKini: VERSI, pesan: 'Belum ada rilis di GitHub.' };
  return {
    ada: bandingVersi_(rilis.versi, VERSI) > 0,
    versiKini: VERSI,
    versiBaru: rilis.versi,
    url: rilis.url,
  };
}

function apiScript_(metode, path, body) {
  var opsi = {
    method: metode,
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
  };
  if (body) opsi.payload = JSON.stringify(body);
  var r = ambil_('https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + path, opsi);
  if (r.kode === 403 && /has not been used|not enabled|disabled/i.test(r.teks)) {
    throw new Error('API_MATI');
  }
  if (r.kode < 200 || r.kode >= 300) {
    console.error('Apps Script API ' + metode + ' ' + path + ' → ' + r.kode + ': ' + r.teks);
    throw new Error('Apps Script API menolak (HTTP ' + r.kode + '). Detail ada di log eksekusi.');
  }
  return r.teks ? JSON.parse(r.teks) : {};
}

/** Deployment web app yang sedang dipakai aplikasi kasir (bukan @HEAD). */
function deploymentAktif_() {
  var daftar = (apiScript_('get', '/deployments').deployments || []).filter(function (d) {
    var web = (d.entryPoints || []).some(function (e) { return e.entryPointType === 'WEB_APP'; });
    return web && d.deploymentConfig && d.deploymentConfig.versionNumber;
  });
  if (daftar.length === 1) return daftar[0];
  var url = urlWebApp_();
  for (var i = 0; i < daftar.length; i++) {
    var cocok = (daftar[i].entryPoints || []).some(function (e) {
      return e.webApp && e.webApp.url === url;
    });
    if (cocok) return daftar[i];
  }
  if (!daftar.length) throw new Error('Belum ada deployment web app. Selesaikan langkah 2 dulu.');
  throw new Error('Ada ' + daftar.length + ' deployment web app dan tidak bisa memilih otomatis. Update manual lewat Kelola deployment.');
}

/**
 * Dipanggil panel: unduh rilis terbaru, ganti Code/Sidebar/appsscript, buat versi baru,
 * lalu arahkan deployment yang sama ke versi itu. URL web app dan token tidak berubah.
 */
function panelUpdate() {
  try {
    var rilis = rilisTerbaru_();
    if (!rilis) throw new Error('Belum ada rilis di GitHub.');
    if (bandingVersi_(rilis.versi, VERSI) <= 0) return { ok: true, sudahTerbaru: true, versi: VERSI };

    // 1. unduh dan periksa file rilis sebelum mengubah apa pun
    var baru = {};
    for (var i = 0; i < FILE_RILIS.length; i++) {
      var f = FILE_RILIS[i];
      var r = ambil_('https://raw.githubusercontent.com/' + REPO_GITHUB + '/' + encodeURIComponent(rilis.tag) + '/' + f.path);
      if (r.kode !== 200 || !r.teks) throw new Error('Gagal mengunduh ' + f.path + ' (HTTP ' + r.kode + ').');
      baru[f.name] = r.teks;
    }
    if (baru.Code.indexOf("var VERSI = '" + rilis.versi + "'") < 0) {
      throw new Error('File Code.gs di rilis ' + rilis.tag + ' tidak cocok dengan nomor versinya. Update dibatalkan.');
    }
    JSON.parse(baru.appsscript);

    // 2. ganti isi project, file lain milik pengguna dipertahankan
    var isi = apiScript_('get', '/content');
    var files = (isi.files || []).filter(function (x) {
      return !FILE_RILIS.some(function (f) { return f.name === x.name; });
    });
    for (var j = 0; j < FILE_RILIS.length; j++) {
      files.push({ name: FILE_RILIS[j].name, type: FILE_RILIS[j].type, source: baru[FILE_RILIS[j].name] });
    }
    var dep = deploymentAktif_(); // cek sebelum menulis, supaya tidak setengah jalan
    apiScript_('put', '/content', { files: files });

    // 3. versi baru + deployment yang sama → URL tetap
    var ver = apiScript_('post', '/versions', { description: 'TokoArab GAS ' + rilis.versi + ' (update dari panel)' });
    apiScript_('put', '/deployments/' + dep.deploymentId, {
      deploymentConfig: {
        scriptId: ScriptApp.getScriptId(),
        versionNumber: ver.versionNumber,
        manifestFileName: 'appsscript',
        description: 'TokoArab GAS ' + rilis.versi,
      },
    });
    console.log('Update ke ' + rilis.versi + ' selesai, versi project ' + ver.versionNumber);
    return { ok: true, versi: rilis.versi, url: rilis.url };
  } catch (err) {
    var pesan = String(err && err.message || err);
    if (pesan === 'API_MATI') {
      return { ok: false, apiMati: true, urlSetelan: URL_SETELAN_API };
    }
    console.error(String(err && err.stack || err));
    return { ok: false, pesan: pesan };
  }
}

/**
 * HAPUS data transaksi/stok/akun lalu isi data demo. Mati secara default:
 * butuh properti ALLOW_SEED_DEMO=true DAN p.confirm === 'RESET_DEMO_DATA'.
 * Hapus properti itu lagi setelah dipakai.
 */
function seedDemo(p) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('ALLOW_SEED_DEMO') !== 'true') {
    throw new Error('SEED_DEMO_DISABLED');
  }
  if (!p || p.confirm !== 'RESET_DEMO_DATA') {
    throw new Error('SEED_DEMO_CONFIRMATION_REQUIRED');
  }
  // reset penuh tabel data dinamis, lalu seed saldo awal yang benar (anchor recompute)
  var s = ss_();
  s.getSheetByName('Transaksi').clearContents();
  s.getSheetByName('DetailTransaksi').clearContents();
  s.getSheetByName('StokLog').clearContents();
  s.getSheetByName('Setting').clearContents();
  s.getSheetByName('Transaksi').appendRow(TABELS['Transaksi']);
  s.getSheetByName('DetailTransaksi').appendRow(TABELS['DetailTransaksi']);
  s.getSheetByName('StokLog').appendRow(TABELS['StokLog']);
  s.getSheetByName('Setting').appendRow(TABELS['Setting']);

  var akun = s.getSheetByName('Akun');
  akun.clearContents();
  akun.appendRow(TABELS['Akun']);
  akun.getRange('A:D').setNumberFormat('@'); // PIN teks
  var akunSeed = [
    ['akun-admin', 'Admin', 'p1234', 'admin', ''],
    ['akun-kasir1', 'Kasir 1', 'p0000', 'kasir', 'laporan'],
    ['akun-kasir2', 'Kasir 2', 'p0000', 'kasir', 'laporan'],
  ];
  akun.getRange(2, 1, akunSeed.length, 5).setValues(akunSeed);

  var prods = s.getSheetByName('Produk');
  var demo = [
    ['P001', 'AJWA1KG', 'Kurma Ajwa 1kg', '', 5000, 500, true, Date.now()],
    ['P002', 'SUKKARI', 'Kurma Sukkari 500g', '', 2000, 300, true, Date.now()],
    ['P003', 'MEDJOOL', 'Kurma Medjool 250g', '', 1000, 200, true, Date.now()],
  ];
  prods.getRange(2, 1, demo.length, 8).setValues(demo);

  var now = Date.now();
  var logs = [
    ['SL1', 'P001', 'Kurma Ajwa 1kg', now, 'SALDO_AWAL', 5000, 5000, '', '', now],
    ['SL2', 'P002', 'Kurma Sukkari 500g', now, 'SALDO_AWAL', 2000, 2000, '', '', now],
    ['SL3', 'P003', 'Kurma Medjool 250g', now, 'SALDO_AWAL', 1000, 1000, '', '', now],
  ];
  s.getSheetByName('StokLog').getRange(2, 1, logs.length, 10).setValues(logs);
  return 'reset-seeded';
}

/** Versi editor dari seedDemo (tetap butuh ALLOW_SEED_DEMO=true). */
function seedDemoDariEditor() {
  console.log(seedDemo({ confirm: 'RESET_DEMO_DATA' }));
}
