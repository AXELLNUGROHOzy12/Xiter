# XITERCSX STORE — Backend

Backend untuk situs XITERCSX STORE. Menangani:
- Kelola kupon (tambah, ubah, hapus, batas pemakaian/limit)
- Verifikasi nomor WhatsApp pembeli lewat kode OTP 4 digit (dikirim oleh bot WA milik toko)
- Endpoint keep-alive

Dirancang untuk dijalankan di server sendiri (PC/VPS di jaringan lokal),
lalu diekspos ke internet lewat **Cloudflare Tunnel** kapan pun kamu siap.

## 1. Instalasi

```bash
npm install
cp .env.example .env
```

Edit `.env`:
```
PORT=3001
ADMIN_KEY=bikin-key-rahasia-sendiri
BOT_NUMBER=6281234567890   # nomor WA yang jadi bot pengirim kode
```

## 2. Menjalankan & pairing bot WhatsApp

```bash
node server.js
```

Karena belum pernah login, di terminal akan muncul **kode pairing 8 digit**
seperti ini:

```
=======================================
   KODE PAIRING WHATSAPP: ABCD1234
   Buka WhatsApp di HP nomor bot >
   Perangkat Tertaut > Tautkan dengan nomor telepon
   lalu masukkan kode di atas.
=======================================
```

Langkah di HP (nomor yang kamu isi di `BOT_NUMBER`):
1. Buka WhatsApp → titik tiga (⋮) atau Setelan → **Perangkat Tertaut**
2. Ketuk **Tautkan Perangkat**
3. Pilih **Tautkan dengan nomor telepon** (bukan scan QR)
4. Masukkan kode 8 digit dari terminal

Setelah berhasil, sesi tersimpan di folder `wa-session/` — kamu **tidak
perlu pairing ulang** setiap kali server restart, selama folder itu tidak
dihapus. Kalau suatu saat bot ter-logout, hapus folder `wa-session/` lalu
jalankan ulang untuk pairing baru.

> ⚠️ Gunakan nomor WA khusus untuk bot (bukan nomor pribadi utama kamu),
> karena nomor ini akan otomatis mengirim pesan lewat program, bukan manual.

## 3. Endpoint Kupon

| Method | Endpoint | Fungsi | Butuh API key |
|---|---|---|:---:|
| GET | `/api/coupons` | Lihat semua kupon | ✅ |
| POST | `/api/coupons` | Tambah kupon `{kode, tipe, nilai, minHarga, limit}` | ✅ |
| PUT | `/api/coupons/:kode` | Update kupon (misal ubah limit) | ✅ |
| DELETE | `/api/coupons/:kode` | Hapus kupon | ✅ |
| POST | `/api/coupons/validate` | Cek kupon `{kode, harga}` — dipakai frontend | ❌ |
| POST | `/api/coupons/:kode/pakai` | Tambah hitungan pemakaian +1 | ❌ |

`tipe` adalah `"persen"` (nilai 10 = 10%) atau `"flat"` (nilai = potongan rupiah).
`limit: null` berarti tanpa batas pemakaian.

Contoh tambah kupon lewat curl:
```bash
curl -X POST http://localhost:3001/api/coupons \
  -H "Content-Type: application/json" \
  -H "x-api-key: key-rahasia-kamu" \
  -d '{"kode":"NEWBIE20","tipe":"persen","nilai":20,"minHarga":5000,"limit":30}'
```

## 4. Endpoint Verifikasi Nomor WA

| Method | Endpoint | Fungsi |
|---|---|---|
| POST | `/api/verify/kirim` | `{nomor}` → kirim kode OTP 4 digit ke WA nomor itu |
| POST | `/api/verify/cek` | `{nomor, kode}` → cocokkan kode |
| GET | `/api/verify/status?nomor=` | Cek apakah nomor sudah terverifikasi |

Aturan bawaan:
- Kode berlaku **5 menit**
- Jeda **60 detik** sebelum boleh minta kirim ulang ke nomor yang sama
- Maksimal **5 kali** percobaan kode salah sebelum harus kirim ulang
- Kode disimpan di memori server (hilang saat restart — memang sengaja,
  OTP tidak perlu disimpan permanen)

## 5. Frontend & backend jadi satu server

`server.js` sudah menyajikan file di folder `public/` sebagai halaman
web. Jadi begitu kamu jalankan `node server.js`, buka saja:

```
http://localhost:3001
```

Halaman XITERCSX STORE (`public/index.html`) langsung muncul, dan
otomatis terhubung ke backend-nya sendiri (satu alamat, satu port) —
tidak perlu server terpisah untuk frontend.

Menu pengaturan tersembunyi (tombol ⋮, sandi `xitercsx`) tetap ada kalau
suatu saat kamu mau override alamat backend secara manual (misalnya kalau
frontend & backend dipisah lagi di masa depan), tapi untuk kondisi biasa
tidak perlu diisi apa-apa.

## 6. Cloudflare Tunnel (opsional, buat nanti)

Kalau nanti siap expose ke internet:
```bash
cloudflared tunnel --url http://localhost:3001
```
Cloudflare akan kasih link publik (`https://xxxx.trycloudflare.com`) yang
diarahkan ke server lokal kamu. Tinggal masukkan link itu ke pengaturan
frontend seperti langkah nomor 5.
