// ===== 🚀 GOLD DROP BOT — entry point =====
//
// Gold Drop ONLY: Firebase pool se number + OTP, @Bigcityofferbot claim (auto).
//   npm start
// Env: BOT_TOKEN, OWNER_IDS (required). Spare account: TELEGRAM_API_ID,
// TELEGRAM_API_HASH, TELEGRAM_SESSION (Railway env me).

import 'dotenv/config';
import { installLogCapture } from './src/log.js';
import { config } from './src/config.js';
import { createBot } from './src/bot.js';
import { sourcesSummary } from './src/firebase-sources.js';
import { getProxStatus } from './src/firebase-prox.js';

installLogCapture();

if (!config.valid) {
  console.error(`[Boot] ❌ Missing env: ${config.missing.join(', ')} — .env ya Railway Variables check karo.`);
  process.exit(1);
}

console.log('[Boot] 🏙️ Gold Drop Bot (clean rewrite) — sirf Gold Drop flow, aur kuch nahi.');
console.log(`[Boot] Bot token: set · Owners: ${config.ownerIds.join(', ')} · Data dir: ${config.dataDir}`);
console.log(`[Boot] BigCityOffer bot: @${config.bigcityOfferBot}`);
if (!config.telegramApiId || !config.telegramApiHash) {
  console.log('[Boot] ⚠️ TELEGRAM_API_ID/HASH env me nahi — bot Settings → Add Telegram Account me maangega (sirf tab).');
}
if (!config.telegramSession) {
  console.log('[Boot] ⚠️ TELEGRAM_SESSION env me nahi — spare login file me save hoga; durable rakhne ke liye env var me daalo.');
}

const handle = createBot();

// Boot par asli status — seed pool + Pro-X source (koi fake count nahi:
// configured ≠ verified; health scan ke baad bhar ta hai).
try {
  const sum = sourcesSummary();
  const prox = getProxStatus();
  const h = sum.health || {};
  console.log(`[Boot] 📊 Firebase sources: ${sum.total} configured · ${h.verifiedOk || 0} verified-ok · ${h.quarantined || 0} quarantined (${h.deactivated || 0} deactivated) · ${h.unknown ?? sum.total} unknown${sum.firstTry ? ` · first-try: ${sum.firstTry.host}` : ''}${prox.configured ? ` · Pro-X: ${prox.host} (${prox.node})` : ' · Pro-X: not configured (FIREBASE_DB_URL / FIREBASE_SERVICE_ACCOUNT_JSON)'}`);
} catch {}

let stopping = false;
const shutdown = async (signal) => {
  if (stopping) return;
  stopping = true;
  console.log(`[Boot] ${signal} — band ho raha hoon…`);
  try { await handle.stop(); } catch {}
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('uncaughtException', (error) => {
  console.error(`[Boot] uncaughtException: ${String(error?.message || error).slice(0, 300)}`);
});
process.on('unhandledRejection', (reason) => {
  console.error(`[Boot] unhandledRejection: ${String(reason?.message || reason).slice(0, 300)}`);
});
