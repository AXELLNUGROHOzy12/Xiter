/**
 * wa-bot.js — Menghubungkan nomor bot ke WhatsApp memakai Baileys,
 * lalu dipakai server.js untuk mengirim kode verifikasi ke pembeli.
 *
 * Cara pairing (tanpa scan QR):
 * 1. Set BOT_NUMBER di .env, contoh: 6281234567890 (nomor WA yang jadi "bot")
 * 2. Jalankan: node server.js
 * 3. Tunggu di terminal muncul kode pairing 8 digit
 * 4. Di HP nomor bot: buka WhatsApp > Perangkat Tertaut > Tautkan Perangkat
 *    > Tautkan dengan nomor telepon > masukkan kode itu
 * 5. Setelah tertaut, sesi tersimpan di folder ./wa-session — tidak perlu
 *    pairing ulang selama file itu tidak dihapus.
 */

const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');

let sock = null;
let ready = false;
let mintaPairingSudahJalan = false;

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./wa-session');

  sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
    browser: ['XiterCsx Store', 'Chrome', '1.0']
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'open') {
      ready = true;
      console.log('✅ Bot WhatsApp terhubung dan siap kirim kode verifikasi.');
    }

    if (connection === 'close') {
      ready = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      if (loggedOut) {
        console.log('⚠️  Bot ter-logout dari WhatsApp. Hapus folder ./wa-session lalu jalankan ulang untuk pairing baru.');
      } else {
        console.log('Koneksi bot terputus, mencoba menyambung ulang...');
        startBot();
      }
    }
  });

  // Kalau device belum pernah terdaftar/pairing, minta kode pairing otomatis
  if (!state.creds.registered && !mintaPairingSudahJalan) {
    mintaPairingSudahJalan = true;
    const nomorBot = process.env.BOT_NUMBER;

    if (!nomorBot) {
      console.log('⚠️  Set BOT_NUMBER di file .env (contoh: 6281234567890) supaya bot bisa minta kode pairing.');
    } else {
      setTimeout(async () => {
        try {
          const kode = await sock.requestPairingCode(nomorBot.replace(/\D/g, ''));
          console.log('=======================================');
          console.log('   KODE PAIRING WHATSAPP:', kode);
          console.log('   Buka WhatsApp di HP nomor bot >');
          console.log('   Perangkat Tertaut > Tautkan dengan nomor telepon');
          console.log('   lalu masukkan kode di atas.');
          console.log('=======================================');
        } catch (e) {
          console.log('Gagal meminta kode pairing:', e.message);
        }
      }, 3000);
    }
  }

  return sock;
}

async function kirimPesan(nomorTujuan, teks) {
  if (!ready || !sock) {
    throw new Error('Bot WhatsApp belum terhubung.');
  }
  const nomorBersih = nomorTujuan.replace(/\D/g, '');
  const jid = `${nomorBersih}@s.whatsapp.net`;
  await sock.sendMessage(jid, { text: teks });
}

function isBotReady() {
  return ready;
}

module.exports = { startBot, kirimPesan, isBotReady };
