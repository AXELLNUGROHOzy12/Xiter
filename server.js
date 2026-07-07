/**
 * XITERCSX STORE — Backend
 * Fitur: kelola kupon (tambah/limit/hapus), verifikasi nomor WhatsApp via OTP,
 * dan endpoint keep-alive.
 *
 * Jalankan: node server.js
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { startBot, kirimPesan, isBotReady } = require('./wa-bot');

const app = express();
const PORT = process.env.PORT || 3001;
const ADMIN_KEY = process.env.ADMIN_KEY || 'ganti-key-ini';
const COUPON_DB = path.join(__dirname, 'data', 'coupons.json');

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- helper baca/tulis data kupon ----------
function bacaKupon() {
  return JSON.parse(fs.readFileSync(COUPON_DB, 'utf-8'));
}
function tulisKupon(data) {
  fs.writeFileSync(COUPON_DB, JSON.stringify(data, null, 2), 'utf-8');
}

// ---------- middleware admin ----------
function cekAdmin(req, res, next) {
  if (req.header('x-api-key') !== ADMIN_KEY) {
    return res.status(401).json({ error: 'API key salah atau tidak ada.' });
  }
  next();
}

// ================= ENDPOINT KEEP-ALIVE =================
app.get('/ping', (req, res) => {
  res.status(200).send('OK - XITERCSX backend hidup, ' + new Date().toISOString());
});

// ================= ENDPOINT KUPON =================

// Lihat semua kupon (admin)
app.get('/api/coupons', cekAdmin, (req, res) => {
  res.json(bacaKupon());
});

// Tambah kupon baru (admin)
app.post('/api/coupons', cekAdmin, (req, res) => {
  const { kode, tipe, nilai, minHarga = 0, limit = null } = req.body;

  if (!kode || !tipe || nilai == null) {
    return res.status(400).json({ error: 'Field wajib: kode, tipe (persen/flat), nilai.' });
  }
  if (!['persen', 'flat'].includes(tipe)) {
    return res.status(400).json({ error: "tipe harus 'persen' atau 'flat'." });
  }

  const data = bacaKupon();
  const kodeUpper = kode.trim().toUpperCase();
  if (data.some(k => k.kode === kodeUpper)) {
    return res.status(409).json({ error: 'Kode kupon sudah ada.' });
  }

  const kuponBaru = {
    kode: kodeUpper,
    tipe,
    nilai,
    minHarga,
    limit,          // null = tanpa batas
    terpakai: 0,
    aktif: true
  };
  data.push(kuponBaru);
  tulisKupon(data);
  res.status(201).json(kuponBaru);
});

// Update kupon (admin) — misal ganti limit, nilai, atau nonaktifkan
app.put('/api/coupons/:kode', cekAdmin, (req, res) => {
  const data = bacaKupon();
  const idx = data.findIndex(k => k.kode === req.params.kode.toUpperCase());
  if (idx === -1) return res.status(404).json({ error: 'Kupon tidak ditemukan.' });

  data[idx] = { ...data[idx], ...req.body, kode: data[idx].kode };
  tulisKupon(data);
  res.json(data[idx]);
});

// Hapus kupon (admin)
app.delete('/api/coupons/:kode', cekAdmin, (req, res) => {
  const data = bacaKupon();
  const idx = data.findIndex(k => k.kode === req.params.kode.toUpperCase());
  if (idx === -1) return res.status(404).json({ error: 'Kupon tidak ditemukan.' });

  const dihapus = data.splice(idx, 1);
  tulisKupon(data);
  res.json({ pesan: 'Kupon dihapus.', kupon: dihapus[0] });
});

// Validasi kupon (dipanggil dari frontend saat pembeli mengetik kode) — publik
app.post('/api/coupons/validate', (req, res) => {
  const { kode, harga } = req.body;
  if (!kode || harga == null) {
    return res.status(400).json({ valid: false, alasan: 'Kirim kode dan harga.' });
  }

  const data = bacaKupon();
  const kupon = data.find(k => k.kode === kode.trim().toUpperCase());

  if (!kupon) return res.json({ valid: false, alasan: 'Kupon tidak ditemukan.' });
  if (!kupon.aktif) return res.json({ valid: false, alasan: 'Kupon sudah tidak aktif.' });
  if (kupon.limit != null && kupon.terpakai >= kupon.limit) {
    return res.json({ valid: false, alasan: 'Kuota kupon sudah habis.' });
  }
  if (harga < kupon.minHarga) {
    return res.json({ valid: false, alasan: `Minimal belanja Rp ${kupon.minHarga.toLocaleString('id-ID')}.` });
  }

  let hargaAkhir = kupon.tipe === 'persen'
    ? harga - (harga * (kupon.nilai / 100))
    : harga - kupon.nilai;
  if (hargaAkhir < 0) hargaAkhir = 0;

  res.json({ valid: true, hargaAkhir: Math.round(hargaAkhir), potongan: Math.round(harga - hargaAkhir) });
});

// Tandai kupon terpakai (dipanggil sesaat sebelum checkout final) — publik
app.post('/api/coupons/:kode/pakai', (req, res) => {
  const data = bacaKupon();
  const idx = data.findIndex(k => k.kode === req.params.kode.toUpperCase());
  if (idx === -1) return res.status(404).json({ error: 'Kupon tidak ditemukan.' });

  const kupon = data[idx];
  if (kupon.limit != null && kupon.terpakai >= kupon.limit) {
    return res.status(409).json({ error: 'Kuota kupon sudah habis.' });
  }

  kupon.terpakai += 1;
  tulisKupon(data);
  res.json(kupon);
});

// ================= ENDPOINT VERIFIKASI NOMOR WA =================

// Penyimpanan kode verifikasi sementara di memori (hilang kalau server restart — ini memang seharusnya, kode OTP tidak perlu awet)
const kodeVerifikasi = new Map(); // nomor -> { kode, expiresAt, attempts, terkirimPada }

const MASA_BERLAKU_MS = 5 * 60 * 1000; // 5 menit
const COOLDOWN_MS = 60 * 1000;         // 60 detik antar pengiriman
const MAX_PERCOBAAN = 5;

function nomorValid(nomor) {
  return /^62\d{8,13}$/.test(nomor);
}

// Kirim kode OTP ke WhatsApp pembeli
app.post('/api/verify/kirim', async (req, res) => {
  const { nomor } = req.body;

  if (!nomor || !nomorValid(nomor)) {
    return res.status(400).json({ ok: false, error: 'Format nomor salah. Gunakan 62xxxxxxxxxx.' });
  }
  if (!isBotReady()) {
    return res.status(503).json({ ok: false, error: 'Bot WhatsApp belum terhubung, coba lagi sebentar.' });
  }

  const existing = kodeVerifikasi.get(nomor);
  if (existing && Date.now() - existing.terkirimPada < COOLDOWN_MS) {
    const sisa = Math.ceil((COOLDOWN_MS - (Date.now() - existing.terkirimPada)) / 1000);
    return res.status(429).json({ ok: false, error: `Tunggu ${sisa} detik sebelum kirim ulang.` });
  }

  const kode = String(Math.floor(1000 + Math.random() * 9000));

  try {
    await kirimPesan(nomor, `Kode verifikasi XITERCSX kamu: *${kode}*\n\nBerlaku 5 menit. Jangan berikan kode ini ke siapa pun, termasuk yang mengaku admin.`);
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'Gagal mengirim pesan WhatsApp: ' + e.message });
  }

  kodeVerifikasi.set(nomor, {
    kode,
    expiresAt: Date.now() + MASA_BERLAKU_MS,
    attempts: 0,
    terkirimPada: Date.now(),
    verified: false
  });

  res.json({ ok: true, pesan: 'Kode verifikasi telah dikirim ke WhatsApp kamu.' });
});

// Cek kode OTP yang dimasukkan pembeli
app.post('/api/verify/cek', (req, res) => {
  const { nomor, kode } = req.body;
  if (!nomor || !kode) {
    return res.status(400).json({ ok: false, error: 'Kirim nomor dan kode.' });
  }

  const entry = kodeVerifikasi.get(nomor);
  if (!entry) {
    return res.json({ ok: false, error: 'Belum ada kode dikirim untuk nomor ini.' });
  }
  if (Date.now() > entry.expiresAt) {
    kodeVerifikasi.delete(nomor);
    return res.json({ ok: false, error: 'Kode sudah kedaluwarsa, kirim ulang kode.' });
  }
  if (entry.attempts >= MAX_PERCOBAAN) {
    kodeVerifikasi.delete(nomor);
    return res.json({ ok: false, error: 'Terlalu banyak percobaan salah, kirim ulang kode.' });
  }

  entry.attempts += 1;

  if (entry.kode !== String(kode).trim()) {
    return res.json({ ok: false, error: 'Kode salah.' });
  }

  entry.verified = true;
  res.json({ ok: true, pesan: 'Nomor berhasil diverifikasi.' });
});

// Cek status verifikasi nomor (dipakai frontend sebelum checkout final)
app.get('/api/verify/status', (req, res) => {
  const { nomor } = req.query;
  const entry = kodeVerifikasi.get(nomor);
  res.json({ verified: !!(entry && entry.verified && Date.now() <= entry.expiresAt) });
});

// ================= START =================
app.listen(PORT, () => {
  console.log(`XITERCSX backend jalan di http://localhost:${PORT}`);
  console.log(ADMIN_KEY === 'ganti-key-ini'
    ? '⚠️  ADMIN_KEY masih default, segera ganti di .env'
    : 'ADMIN_KEY sudah diatur.');
});

startBot().catch(e => console.log('Gagal memulai bot WhatsApp:', e.message));
