// ===== 🆕 SWIGGY FRESH BOT — ek START, baaki sab khud =====
//
// Ye STANDALONE bot hai (alag project, alag DB):
//   /start → ▶️ START BATCH · ⏹ STOP · 📊 STATUS · ⚙️ SETTINGS
//
// Ek START ke baad ye apne aap chalta hai:
//   1️⃣ Firebase pool (clients/) se number uthata — online devices pehle
//   2️⃣ Swiggy OTP bhejta hai → isi Firebase (messages/) se live poll karke
//      OTP padh kar khud paste karta hai
//   3️⃣ 🆕 naya number = register + session save
//      ♻️ purana number = login → delete account → usi number se fresh login
//   4️⃣ charges/order/wallet block = SKIP · rate-limit = auto backoff ·
//      WAF challenge = auto token-refresh + retry (batch nahi rukta) ·
//      STOP dabane par ruk jata hai
//
// ⚙️ SETTINGS — user ki azadi (env chhedni ki zaroorat nahi):
//   • 🔥 Firebase Sources — multiple DB ek saath add; sab Delete tak ACTIVE
//   • 🎯 Target / ⏱ Max time / 🚦 Gap / ⏳ OTP wait — sab yahin se
//
// Setup (sirf 2 cheezein):
//   .env → BOT_TOKEN=<BotFather ka token>   (AUTOPILOT_BOT_TOKEN bhi chalega)
//          OWNER_IDS=<aapka Telegram id>    (warna store boss + fallback)
//   FIREBASE_DB_URL ki zaroorat NAHI — default hi ranked #1 Firebase hai.
//
// Chalao:  node fresh-bot.js   (ya npm start)

import dotenv from 'dotenv';
dotenv.config();

// OTP + numbers dono ISI Firebase se aate hain (premium/firebase koi third source nahi)
process.env.FIREBASE_DB_URL ||= 'https://tata-1d605-default-rtdb.firebaseio.com/';

// Dynamic import — defaults set karne KE BAAD hi modules load ho, warna
// firebase-numbers.js env ko call-time par hi padhta hai, phir bhi safe side.
const { Telegraf } = await import('telegraf');
const {
  isBoss,
  addBoss,
  hydrateAccountsFromCloudVault,
  hydrateFromLinkedDb,
  getDbLinkStatus,
  startLinkedDbRetry,
  seedUsedNumbersFromSeedFile,
  trimExpiredUsedNumbers,
  getUsedNumbersSummary,
  getSessionExportJson,
  getDb,
  saveDb,
  syncCloudVaultNow,
  findAccountKeyByPhone,
} = await import('./store.js');
const {
  startAutopilot,
  requestAutopilotStop,
  requestAutopilotSkipCurrent,
  getAutopilotSnapshot,
  isAutopilotRunning,
  formatPoolStatus,
  formatFirebaseSourceStatus,
  formatNumberSourceStatus,
  formatScanCandidateStates,
  poolExhaustedReasonText,
  formatCompactAutopilotCard,
  numberDecisionWindowMs,
  setAutopilotNeverStop,
} = await import('./autopilot-engine.js');
const { isFirebaseConfigured, firebaseSetupHintLines, listPoolNumbers, fetchOtpCandidates, snapshotSeenOtpState, _countDeviceOnlineStates, getLastPoolDiagnostics } = await import('./firebase-numbers.js');
const { findFreshGoldDropReward } = await import('./gold-drop-rewards.js');
const telegramOtp = await import('./telegram-otp-source.js');
const { classifyTelegramError } = await import('./telegram-account-health.js');
const zeptoPro = await import('./zepto-pro-engine.js');
const swiggyWeb = await import('./swiggy-web-engine.js');
const blinkitPro = await import('./blinkit-pro-engine.js');
const { GoldDropClient, isGoldDropDailyOtpLimit, isGoldDropInvalidOtp, isGoldDropSecurityCheck, goldDropEmailForMobile } = await import('./gold-drop-client.js');
// Checker is optional at startup: a missing checker dependency must not take
// the entire bot down. Surface a clear error only when the checker is used.
async function loadGoldDropChecker() {
  try { return await import('./gold-drop-checker.js'); }
  catch (error) {
    console.error('[GoldDrop] Checker module unavailable:', error?.code || 'import error');
    throw new Error('Code checker dependency missing ya broken hai; sahi build redeploy karein.');
  }
}
const { readFile } = await import('node:fs/promises');
let goldDropRunning = false;
let goldDropRun = null;
const sources = await import('./firebase-sources.js');
const startPresets = await import('./start-source-presets.js');
const shopStock = await import('./shop-bot-stock.js');
const bs = await import('./bot-settings.js');
const proxyPool = await import('./proxy-pool.js');
const {
  getChromeStatus,
  findChromePath,
  getSwiggyAccountJwtSessionInfo,
  refreshSavedSwiggySession,
  SWIGGY_LONG_SESSION_MIN_MS,
} = await import('./swiggy-bridge.js');
const wafPool = await import('./waf-pool.js');
const { esc, section, sectionStamp, sub, field, mono, statusCard, details, stamp } = await import('./rich-text.js');
const { createServer } = await import('node:http');
const { startKeepAlive } = await import('./keep-alive.js');
const instanceInfo = await import('./instance-info.js');
const instanceShard = await import('./instance-shard.js');
const worldBot = await import('./swiggy-world-bot.js');
// 🔗 Gold Drop bot (@rajafuckbot) se jodne wala bridge — MANUAL CLAIM (3x
// FLOW) me number + OTP Firebase pool se aate hain; spare Telegram account
// sirf @rajafuckbot se baat karta hai.
const goldDropBridge = await import('./gold-drop-bridge.js');
// 🤖 Gold Drop AI bot (@GoldDropAi — "It's ✌️ Life") se jodne wala bridge —
// CLAIM REWARD flow me number aur OTP dono Firebase pool se aate hain.
const goldDropAiBridge = await import('./golddropai-bridge.js');
// 🏙️ Big City Offer bot (@Bigcityofferbot — official Gold Drop bot, owner ke
// screen recording wala flow) se jodne wala bridge — CLAIM REWARD → number →
// OTP (device SMS se) → claim; TODAY LIMIT par Change Number se agla number.
const bigCityOfferBridge = await import('./bigcityoffer-bridge.js');

// ---------------------------------------------------------------------------
// Process guards — ek stray async error poore bot ko NA maare.
// (Pehle: koi bhi unhandled rejection/handler error = process band, aur
// user ko sirf "bot work nahi kar raha" dikhta tha, wajah kabhi nahi.)
// ---------------------------------------------------------------------------
process.on('unhandledRejection', (err) => {
  console.error('[FreshBot] unhandledRejection (bot chalta rahega):', err?.stack || err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[FreshBot] uncaughtException (bot chalta rahega):', err?.stack || err?.message || err);
});

// ---------------------------------------------------------------------------
// ❤️ Runtime health + Render keep-alive
// Health server bot launch se pehle shuru hota hai taaki Render ko port
// foran mile. /health hamesha process-liveness batata hai; /health/ready
// tabhi 200 deta hai jab Telegram polling asal me launch ho gayi ho.
// ---------------------------------------------------------------------------
const runtimeHealth = {
  bootAt: Date.now(),
  telegramReady: false,
  telegramReadyAt: 0,
  telegramUsername: '',
  telegramApiOkAt: 0,
  telegramApiFailures: 0,
  lastTelegramError: '',
  telegramUpdates: 0,
  lastTelegramUpdateAt: 0,
  healthRequests: 0,
  lastHealthRequestAt: 0,
};
let healthServer = null;
let keepAliveHandle = null;
let telegramWatchdogTimer = null;

function buildHealthPayload() {
  let snap = {};
  try { snap = getAutopilotSnapshot(); } catch {}
  return {
    ok: true,
    ready: runtimeHealth.telegramReady,
    service: 'swiggy-fresh-bot',
    instance: instanceInfo.getInstanceLabel(),
    shard: instanceShard.shardSummary(),
    now: new Date().toISOString(),
    uptimeSec: Math.floor((Date.now() - runtimeHealth.bootAt) / 1000),
    batchRunning: Boolean(snap.running),
    processed: snap.processed ?? 0,
    freshThisRun: snap.fresh ?? 0,
    activeWorkers: snap.activeWorkers ?? 0,
    concurrency: snap.concurrency ?? 1,
    telegram: {
      ready: runtimeHealth.telegramReady,
      username: runtimeHealth.telegramUsername || '',
      apiOkAt: runtimeHealth.telegramApiOkAt || 0,
      apiFailures: runtimeHealth.telegramApiFailures || 0,
      lastError: runtimeHealth.lastTelegramError || '',
      sessionTag: (() => { try { return telegramOtp.telegramSessionTag(); } catch { return ''; } })(),
      updates: runtimeHealth.telegramUpdates || 0,
      lastUpdateAt: runtimeHealth.lastTelegramUpdateAt || 0,
    },
    keepAlive: keepAliveHandle?.getState?.() || { enabled: false, reason: 'not-started' },
    healthRequests: runtimeHealth.healthRequests,
  };
}

function startHealthServer() {
  if (healthServer || !process.env.PORT) return null;
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.warn(`[FreshBot] Health server start nahi hua — PORT galat hai: ${process.env.PORT}`);
    return null;
  }

  healthServer = createServer((req, res) => {
    runtimeHealth.healthRequests++;
    runtimeHealth.lastHealthRequestAt = Date.now();

    let pathname = '/';
    try { pathname = new URL(req.url || '/', 'http://localhost').pathname; } catch {}
    const readyPath = pathname === '/health/ready' || pathname === '/ready';
    const healthPath = pathname === '/' || pathname === '/health' || pathname === '/health/live' || pathname === '/ping' || readyPath;
    const payload = buildHealthPayload();
    if (readyPath) payload.ok = runtimeHealth.telegramReady;

    const status = !healthPath ? 404 : (readyPath && !runtimeHealth.telegramReady ? 503 : 200);
    const body = JSON.stringify(healthPath ? payload : { ok: false, error: 'not found' });
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  healthServer.on('error', (e) => {
    console.warn('[FreshBot] Health server error:', e?.message || e);
  });
  healthServer.listen(port, '0.0.0.0', () => {
    console.log(`[FreshBot] Health server port ${port} par sun raha hai — GET /health (live) · GET /health/ready (Telegram ready).`);
    if (!keepAliveHandle) {
      keepAliveHandle = startKeepAlive();
    }
  });
  return healthServer;
}

// ---------------------------------------------------------------------------
// Config + owner gate
// ---------------------------------------------------------------------------
const TOKEN = String(process.env.BOT_TOKEN || process.env.AUTOPILOT_BOT_TOKEN || '').trim();

function ownerIds() {
  const raw = String(process.env.OWNER_IDS || process.env.AUTOPILOT_OWNER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (raw.length) return new Set(raw);
  return null; // fallback: store bossIds + known owner
}

function isOwner(userId) {
  const uid = String(userId);
  // Env OWNER_IDS set ho to usme bhi check karo
  const ids = ownerIds();
  if (ids && ids.has(uid)) return true;
  // DB bossIds me bhi check karo — approve karke bossIds me daala jata hai,
  // env set hone par bhi owner banne ke liye dono path chalna chahiye.
  try { if (isBoss(Number(userId))) return true; } catch {}
  try { if (isBoss(uid)) return true; } catch {}
  return uid === '5393396812';
}

// ---------------------------------------------------------------------------
// ✅ Approved users — owner ka rule: approve hone par user OWNER ban jata hai.
//   Naya user /start dabayega → "Ask admin for approval" card → owner ke paas
//   Approve ✅ / Deny ❌ buttons → approve hone par user ID bossIds me save hoti
//   hai → user pura owner ban jata hai (koi filter nahi, sab features accessible,
//   dusre users ke liye bhi approve/deny kar sakta hai). Owner kabhi bhi list se
//   hata sakta hai.
// ---------------------------------------------------------------------------
function approvedUserIds() {
  const db = getDb();
  if (!Array.isArray(db.config.approvedUserIds)) db.config.approvedUserIds = [];
  return db.config.approvedUserIds;
}
function isApprovedUser(userId) {
  return approvedUserIds().map(String).includes(String(userId));
}
function grantApprovedUser(userId) {
  const uid = String(userId);
  // Approve → user OWNER ban jaye — bossIds me daal do taaki pura access ho
  // (koi filter nahi, dusre users approve bhi kar sakta hai).
  try { addBoss(Number(uid)); } catch {}
  // Purani approvedUserIds list me bhi rakh do (backward compat / revoke ke liye)
  const list = approvedUserIds();
  if (!list.map(String).includes(uid)) {
    list.push(uid);
    saveDb(getDb());
    // Approval TURANT vault me bhi — Render restart/deploy par approval na ude
    // (warna approved user ka /start phir se owner ko request bhejta tha).
    try { syncCloudVaultNow(getDb()).catch(() => {}); } catch {}
  }
}
function revokeApprovedUser(userId) {
  const db = getDb();
  const uid = String(userId);
  // Owner status wapas le — bossIds se hatao
  if (Array.isArray(db.config.bossIds)) {
    const numId = Number(uid);
    const bidx = db.config.bossIds.map(Number).indexOf(numId);
    if (bidx >= 0) db.config.bossIds.splice(bidx, 1);
  }
  // Purani approvedUserIds list se bhi hatao
  const list = approvedUserIds();
  const idx = list.map(String).indexOf(uid);
  if (idx >= 0) {
    list.splice(idx, 1);
    saveDb(db);
    try { syncCloudVaultNow(db).catch(() => {}); } catch {}
  }
}
// Access = owner YA approved user. Saare gates isi se guzarte hain.
function hasAccess(userId) {
  return isOwner(userId) || isApprovedUser(userId);
}

// Pending approval requests — spam rokne ke liye 10 min me ek hi request.
const approvalRequests = new Map(); // uid -> requestedAt
const APPROVAL_REREQUEST_MS = 10 * 60 * 1000;

async function askAdminForApproval(ctx) {
  const uid = String(ctx.from?.id || '');
  if (!uid) return;
  const name = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || 'User';
  const uname = ctx.from?.username ? `@${ctx.from.username}` : '—';
  const last = Number(approvalRequests.get(uid) || 0);
  const alreadyPending = last && Date.now() - last < APPROVAL_REREQUEST_MS;

  await ctx.reply(section('⏳ ASK ADMIN FOR APPROVAL', [
    `Aapki Telegram ID: <code>${esc(uid)}</code>`,
    alreadyPending
      ? 'Aapki access request pehle hi admin ko bheji ja chuki hai — approve hote hi bot chal jayega.'
      : 'Access request admin ko bhej di gayi hai. ✅ Approve hote hi aap bot ke saare features (🛒 Zepto Pro samet) use kar paoge.',
  ].join('\n'))).catch(() => {});

  if (alreadyPending) return;
  approvalRequests.set(uid, Date.now());

  // Saare owners ko approval card bhejo (Approve / Deny buttons ke saath).
  const ids = ownerIds();
  const ownerList = ids ? [...ids] : ['5393396812'];
  const text = section('🛂 ACCESS REQUEST — APPROVAL CHAHIYE', [
    `👤 Naam: <b>${esc(name)}</b>`,
    `🆔 ID: <code>${esc(uid)}</code>`,
    `🔗 Username: ${esc(uname)}`,
    '',
    sub('Approve karne par ye user FULL OWNER ban jayega — sab features, dusre users approve/deny sab kar sakega. Access kabhi bhi wapas li ja sakti hai.'),
  ].join('\n'));
  const rows = [[
    { text: '✅ Approve', callback_data: `ap_appr_ok_${uid}`, style: 'success' },
    { text: '❌ Deny', callback_data: `ap_appr_no_${uid}`, style: 'danger' },
  ]];
  for (const ownerId of ownerList) {
    await bot.telegram.sendMessage(ownerId, text, kb(rows)).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------
const kb = (rows) => ({ parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: rows } });

// ⌨️ Hardcoded custom buttons — neeche wala reply keyboard (GoldDrop/GDX style).
// Telegram me ek message par ek hi reply_markup hota hai, isliye ye keyboard
// /start par inline card se alag message ke saath bheja jata hai; ek baar
// bhejne ke baad chat me bana rehta hai (is_persistent).
const replyKb = () => ({ reply_markup: {
  keyboard: [
    [{ text: '📊 Status' }, { text: '▶️ Start All' }],
    [{ text: '🔗 Links' }, { text: '📋 Logs' }],
    [{ text: '🎯 Hits' }, { text: '⚙️ Settings' }],
    [{ text: '⏹ Stop All' }, { text: '🌐 Proxy' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: 'Menu se chuno…',
} });

// ---------------------------------------------------------------------------
// 🔍 Pro-X V3 Numbers/OTP — panel ke API endpoints se seedha (koi helper bot
// nahi). Token sirf env se: PROX_DASHBOARD_TOKEN
// (fallback DASHBOARD_TOKEN). Token na ho ya endpoint fail ho to card me
// imaandari se error dikhta hai — kabhi fake number/OTP nahi.
// ---------------------------------------------------------------------------
const PROX_BASE_URL = (process.env.PROX_BASE_URL || 'https://prox-panel-v3.onrender.com').replace(/\/+$/, '');
const proxToken = () => process.env.PROX_DASHBOARD_TOKEN || process.env.DASHBOARD_TOKEN || '';

async function proxGet(path) {
  const token = proxToken();
  if (!token) return { ok: false, error: 'token_missing' };
  try {
    const res = await fetch(`${PROX_BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* non-JSON body */ }
    if (!res.ok) return { ok: false, error: `http_${res.status}`, status: res.status, data };
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

// Endpoint ka response shape fixed nahi hai — array ya {numbers|items|data|results|phones}
function proxNumbersList(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const k of ['numbers', 'items', 'data', 'results', 'phones']) {
      if (Array.isArray(data[k])) return data[k];
    }
  }
  return [];
}

function proxNumberText(n) {
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (n && typeof n === 'object') return String(n.number || n.phone || n.mobile || n.msisdn || n.id || '');
  return '';
}

function proxOtpText(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (typeof data === 'object') return String(data.otp || data.code || data.latest_otp || data.message || data.sms || '');
  return '';
}

function proxNumbersRows() {
  return [
    [{ text: '🔄 Refresh', callback_data: 'prox_refresh', style: 'success' }],
    [{ text: '↩️ Back', callback_data: 'ap_home', style: 'primary' }],
  ];
}

async function proxNumbersCard() {
  if (!proxToken()) {
    return {
      text: section('🔍 PRO-X V3 NUMBERS', [
        '⚠️ <b>Pro-X v3 token set nahi hai</b>',
        'Railway me <code>PROX_DASHBOARD_TOKEN</code> env var set karo (Pro-X v3 panel ka dashboard token), phir Refresh dabao.',
      ].join('\n')),
      rows: proxNumbersRows(),
    };
  }
  const lines = [];
  const nums = await proxGet('/api/v1/numbers');
  if (!nums.ok) {
    lines.push(`❌ Numbers endpoint error: <code>${esc(nums.error)}</code>${nums.status ? ` (HTTP ${nums.status})` : ''}`);
  } else {
    const list = proxNumbersList(nums.data).map(proxNumberText).filter(Boolean);
    lines.push(`📱 Numbers: <b>${list.length}</b> (Pro-X v3 • /api/v1/numbers • live)`);
    list.slice(0, 10).forEach((n) => lines.push(`• <code>${esc(n)}</code>`));
    if (list.length > 10) lines.push(`…aur ${list.length - 10} numbers`);
    if (!list.length) lines.push('(list khaali hai ya response format samajh nahi aaya)');
  }
  const otp = await proxGet('/api/v1/otp/latest');
  if (!otp.ok) {
    lines.push(`❌ OTP endpoint error: <code>${esc(otp.error)}</code>${otp.status ? ` (HTTP ${otp.status})` : ''}`);
  } else {
    const code = proxOtpText(otp.data);
    lines.push(code
      ? `🔑 Latest OTP: <code>${esc(code)}</code> (Pro-X v3 • /api/v1/otp/latest • live)`
      : '🔑 Latest OTP: — (koi OTP nahi mila)');
  }
  lines.push('', sub('Source: Pro-X v3 API endpoints.'));
  return { text: section('🔍 PRO-X V3 NUMBERS', lines.join('\n')), rows: proxNumbersRows() };
}

function fmtDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

// Number/OTP source hamesha Firebase pool hai — Telegram OTP-bot source
// hata diya gaya. Ye helpers ab hamesha Firebase batate hain (baaki code
// inhe hi poochhta hai, isliye naam wahi rakhe hain).
function telegramSettingEnabled() {
  return false;
}

function resolvedNumberSourceMode() {
  return 'firebase';
}

function isTelegramNumberSource() {
  return false;
}

function telegramProviderStatus() {
  try { return telegramOtp.getTelegramOtpStatus?.() || {}; } catch { return {}; }
}

function normalizedTelegramSnapshot(snap = {}) {
  const status = telegramProviderStatus();
  const mode = snap.sourceMode || resolvedNumberSourceMode();
  const runningSnapshot = snap.sourceMode && mode === 'telegram' && snap.startedAt;
  if (mode !== 'telegram') return snap;
  return {
    ...snap,
    sourceMode: 'telegram',
    telegramBotUsername: snap.telegramBotUsername || status.botUsername || '',
    telegramConfigured: runningSnapshot || snap.telegramConfigured !== undefined
      ? Boolean(snap.telegramConfigured ?? status.configured)
      : Boolean(status.configured),
    telegramConnected: runningSnapshot || snap.telegramConnected !== undefined
      ? Boolean(snap.telegramConnected ?? status.connected)
      : Boolean(status.connected),
    telegramAuthorized: runningSnapshot || snap.telegramAuthorized !== undefined
      ? Boolean(snap.telegramAuthorized ?? status.authorized)
      : Boolean(status.authorized),
    telegramLoginInProgress: Boolean(snap.telegramLoginInProgress || status.loginInProgress),
    telegramMissing: [...(snap.telegramMissing?.length ? snap.telegramMissing : (status.missing || []))],
    telegramCurrentPhone: snap.telegramCurrentPhone || snap.current?.phone || status.currentPhone || '',
    telegramClaimed: Number(snap.telegramClaimed) || 0,
    telegramRejected: Number(snap.telegramRejected) || 0,
    telegramScreenButtons: [...(snap.telegramScreenButtons?.length ? snap.telegramScreenButtons : (status.lastScreenButtons || []))],
    telegramLastClickedButton: snap.telegramLastClickedButton || status.lastClickedButton || '',
    telegramLastClickedRole: snap.telegramLastClickedRole || status.lastClickedRole || '',
    telegramCallbackMessage: snap.telegramCallbackMessage || status.lastCallbackMessage || '',
    telegramClaimPhase: snap.telegramClaimPhase || status.claimPhase || '',
    telegramLastActionAt: Number(snap.telegramLastActionAt || status.lastActionAt) || 0,
  };
}

function numberSourceLine(snap = getAutopilotSnapshot()) {
  return field('🔥 Firebase', formatFirebaseSourceStatus(normalizedTelegramSnapshot(snap)));
}

function activeSourceLine() {
  try {
    const src = sources.getActiveSource();
    if (!src) return field('🔥 Firebase', '— (koi source nahi)');
    const list = sources.listSources();
    let health = null;
    try { health = sources.sourceHealthSummary(list); } catch {}
    return field('🔥 Firebase', `${esc(src.name)} first-try  ·  ${list.length} ACTIVE source${list.length === 1 ? '' : 's'}${health ? ` · 🩺 live ${health.live} / quarantine ${health.quarantined}` : ''}`);
  } catch {
    return field('🔥 Firebase', '—');
  }
}

function startCard() {
  const snap = getAutopilotSnapshot();
  if (snap.running) return runningCard(snap);
  if (snap.finishedAt) return summaryCard(snap);
  const target = Number(bs.getSetting('target')) || 100;
  const maxMin = Number(bs.getSetting('maxMinutes')) || 120;
  const engineWorld = bs.getSetting('accountEngine') === 'worldbot';
  return statusCard(instanceInfo.instanceTitle('🆕 Swiggy Fresh Bot'), [
    field('Status', 'READY — START ka wait'),
    activeSourceLine(),
    `🌍 <b>Engine:</b> ${engineWorld ? mono(`WORLD BOT @${worldBot.worldBotUsername()}`) : mono('CHROMIUM')}`,
    `🎯 <b>Batch:</b> ${mono(`${target} fresh`)} · ${mono(`${maxMin} min`)} · never-stop ${mono(bs.getSetting('autoContinue') ? 'ON' : 'OFF')}`,
    `🧭 <b>Flow:</b> ${mono(engineWorld
      ? 'LOGIN › OTP › JSON'
      : 'POOL › OTP › INBOX › VERIFY › ADDR › FRESH')}`, 
    ``,
    '<b>Next:</b> START dabao → source chuno → batch chalu.',
  ].filter(Boolean));
}

function runningCard(snap, stageText = '') {
  return formatCompactAutopilotCard(normalizedTelegramSnapshot(snap), { stageText });
}

function summaryCard(snap) {
  return formatCompactAutopilotCard(normalizedTelegramSnapshot(snap), { final: !snap.running });
}

const startRows = () => [
  [{ text: '🟡 Gold Drop offer', callback_data: 'gold_drop_offer' }],
  [{ text: '🎟 Code checker', callback_data: 'gold_checker_open' }],
  [{ text: '🔍 Pro-X V3 Numbers', callback_data: 'prox_numbers' }],
  [{ text: '▶️ START BATCH', callback_data: 'ap_start', style: 'success' }],
  [{ text: '📊 Status', callback_data: 'ap_status' }, { text: '⚙️ Settings', callback_data: 'ap_settings' }],
];
const stopRows = () => [
  [
    { text: '⏭ SKIP NUMBER', callback_data: 'ap_skip_current', style: 'primary' },
    { text: '⏹ STOP BATCH', callback_data: 'ap_stop', style: 'danger' },
  ],
  [{ text: '📊 Status', callback_data: 'ap_status' }, { text: '⚙️ Settings', callback_data: 'ap_settings' }],
];
const idleRows = () => [
  [{ text: '🟡 Gold Drop offer', callback_data: 'gold_drop_offer' }],
  [{ text: '🎟 Code checker', callback_data: 'gold_checker_open' }],
  [{ text: '🔍 Pro-X V3 Numbers', callback_data: 'prox_numbers' }],
  [{ text: '▶️ START BATCH', callback_data: 'ap_start', style: 'success' }],
  [{ text: '📊 Status', callback_data: 'ap_status' }, { text: '⚙️ Settings', callback_data: 'ap_settings' }],
];

// ---------------------------------------------------------------------------
// ⚙️ SETTINGS — Firebase sources + batch knobs (user ki azadi, env nahi)
// ---------------------------------------------------------------------------
function settingsCard() {
  const ps = proxyPool.proxySummary();
  const engineWorld = bs.getSetting('accountEngine') === 'worldbot';
  const proxyLine = ps.direct
    ? 'DIRECT (no proxy)'
    : (ps.enabled ? `${ps.enabledCount}/${ps.total} ON · ${ps.rotation}` : 'OFF — batch ruk sakta hai');
  return section('⚙️ Settings', [
    field('Target', `${bs.getSetting('target')} fresh`),
    field('Lanes', `${bs.getSetting('concurrency')} parallel`),
    field('Time', `${bs.getSetting('maxMinutes')} min`),
    field('Gap', bs.fmtSetting('gapMs')),
    field('Never-stop', bs.getSetting('autoContinue') ? 'ON' : 'OFF'),
    field('Offline', bs.getSetting('allowOffline') ? 'ON' : 'OFF'),
    ``,
    field('Source', 'Firebase pool'),
    field('Engine', engineWorld ? `Swiggy World @${worldBot.worldBotUsername()}` : 'Chromium (direct)'),
    engineWorld ? '' : field('Proxies', proxyLine),
    field('OTP wait', bs.fmtSetting('otpWaitMs')),
    ``,
    details([
      activeSourceLine(),
      numberSourceLine(),
      sub('Sab kuch yahin se badlo — .env chhedne ki zaroorat nahi.'),
    ], { title: 'Source detail' }),
  ].filter(Boolean).join('\n'));
}

const settingsRows = () => {
  const engineWorld = bs.getSetting('accountEngine') === 'worldbot';
  const proxySummary = proxyPool.proxySummary();
  return [
    [
      { text: `🎯 Target: ${bs.getSetting('target')}`, callback_data: 'ap_pick_target' },
      { text: `⚡ Lanes: ${bs.getSetting('concurrency')}`, callback_data: 'ap_pick_parallel' },
    ],
    [
      { text: `⏱ Max: ${bs.getSetting('maxMinutes')}m`, callback_data: 'ap_pick_time' },
      { text: `🚦 Gap: ${bs.fmtSetting('gapMs')}`, callback_data: 'ap_pick_gap' },
    ],
    [
      { text: `🔁 Never-stop: ${bs.getSetting('autoContinue') ? 'ON' : 'OFF'}`, callback_data: 'ap_toggle_neverstop', style: 'success' },
      { text: `📴 Offline: ${bs.getSetting('allowOffline') ? 'ON' : 'OFF'}`, callback_data: 'ap_toggle_offline' },
    ],
    // 🛡️ NoCaptchaAI — Gold Drop security check (Turnstile) auto-solve key
    [{ text: `🛡️ NoCaptchaAI: ${bs.fmtSetting('nocapApiKey')}`, callback_data: 'ap_nocap_key', style: 'primary' }],
    [
      { text: '🔥 Firebase Sources', callback_data: 'ap_sources', style: 'primary' },
      // 🌍 World Bot / Toing Pro / Zepto Pro / Blinkit Pro mode me proxy ka koi button/wording nahi.
      ...(['worldbot', 'toing_pro', 'zepto_pro', 'swiggy_pro', 'blinkit_pro'].includes(bs.getSetting('accountEngine')) ? [] : [{
        text: proxySummary.direct ? '🔀 Proxies: DIRECT' : `🔀 Proxies: ${proxySummary.enabledCount}`,
        callback_data: 'ap_proxies',
        style: 'primary',
      }]),
    ],
    // 👤 Owner: "firebase + chromium" aur "firebase + swiggy world" — dono options
    // ek hi screen par, jo chalu hai us par ✓.
    [
      {
        text: `${engineWorld ? '' : '✓ '}🧩 Chromium`,
        callback_data: 'ap_engine_chromium',
        style: engineWorld ? 'primary' : 'success',
      },
      {
        text: `${engineWorld ? '✓ ' : ''}🌍 World Bot`,
        callback_data: 'ap_engine_worldbot',
        style: 'primary',
      },
    ],
    [{ text: '👤 Add Telegram Account', callback_data: 'ap_telegram_account', style: 'success' }],
    [{ text: '🔑 Telegram API ID / Hash', callback_data: 'ap_telegram_api_settings', style: 'primary' }],
    [
      { text: '📦 Shop Stock', callback_data: 'ap_shop_stock', style: 'success' },
      { text: '🔎 World screen', callback_data: 'ap_world_probe' },
    ],
    [
      { text: '🩺 Diagnose', callback_data: 'ap_diag' },
      { text: '🗑 Remove Telegram', callback_data: 'ap_remove_telegram', style: 'danger' },
    ],
    // 🧙‍♂️ Quick Setup wizard — ek tap me saara setup (engine + Firebase source + proxy + start)
    [{ text: '🧙‍♂️ Quick Setup', callback_data: 'ap_setup_wizard', style: 'success' }],
    [{ text: '↩️ Back', callback_data: 'ap_home', style: 'primary' }],
  ];
};

// ---------------------------------------------------------------------------
// 🔀 PROXIES — "rukna hi na pare" ka tod. Multiple proxies = multiple IPs.
//   Ek IP blocked → bot TURANT doosri IP (zero wait).
// ---------------------------------------------------------------------------
function proxiesCard() {
  const list = proxyPool.listProxies();
  const ps = proxyPool.proxySummary();
  const rows = list.map((p) => [
    {
      text: `${p.enabled ? (p.cooldownLeftMs > 0 ? '🟡' : '▫️') : '🚫'} ${p.label}${p.tokenReady ? ' 🔑' : ''}`,
      callback_data: `ap_px_${p.id}`,
    },
  ]);
  rows.push([{ text: '🌐 Free Proxies Lao (auto)', callback_data: 'ap_px_free', style: 'success' }]);
  rows.push([{ text: '➕ Add Proxy (khud ki)', callback_data: 'ap_px_add' }]);
  rows.push([{ text: `🌐 Free Auto: ${ps.autoFree ? 'ON' : 'OFF'}`, callback_data: 'ap_px_autotoggle' }]);
  rows.push([{ text: ps.enabled ? '⏸ Pause Rotation' : '▶️ Enable Rotation', callback_data: 'ap_px_rot' }]);
  rows.push([{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]);
  return {
    text: section('🔀 Proxies', [
      field('Status', ps.enabled ? `ON (${ps.enabledCount}/${ps.total})` : 'OFF'),
      field('Rotation', ps.rotation),
      field('Free auto', `${ps.autoFree ? 'ON' : 'OFF'}${ps.autoCount ? ` · ${ps.autoCount} auto (${ps.autoClean || 0} clean${ps.autoChallenged ? ` · ${ps.autoChallenged} 🛡 WAF-ready` : ''})` : ''}`),
      ``,
      list.length
        ? list.map((p) =>
            `${p.enabled ? (p.cooldownLeftMs > 0 ? `🟡 ${Math.ceil(p.cooldownLeftMs / 1000)}s` : '▫️') : '🚫'} <b>${esc(p.label)}</b>${p.quality === 'challenged' ? ' 🛡' : ''}${p.tokenReady ? ' 🔑' : ''} · ${p.hits || 0} hits`
          ).join('\n')
        : sub('Koi proxy nahi — sab kuch EK IP se ja raha hai (rukne ka khatra).'),
      ``,
      sub('🌐 Free Proxies dabao — sirf Swiggy par zinda proxies rakhega. Ek IP block → turant doosri IP.'),
    ].join('\n')),
    rows,
  };
}

function proxyDetailCard(pxId) {
  const p = proxyPool.listProxies().find((x) => x.id === pxId);
  if (!p) return { text: '❌ Proxy nahi mila.', rows: [[{ text: '↩️ Proxies', callback_data: 'ap_proxies' }]] };
  return {
    text: section(`🔀 ${esc(p.label)}`, [
      `URL: <code>${esc(p.url.replace(/\/\/[^@]*@/, '//***:***@'))}</code>`,
      `Status: ${p.enabled ? '▫️ enabled' : '🚫 disabled'}${p.cooldownLeftMs > 0 ? ` · 🟡 WAF cooldown ${Math.ceil(p.cooldownLeftMs / 1000)}s` : ''}`,
      p.auto ? `🌐 Free auto proxy${p.country ? ` · ${esc(p.country)}` : ''}${p.latencyMs ? ` · ⚡ ${p.latencyMs}ms (last check)` : ''}${p.quality === 'challenged' ? ' · 🛡 Swiggy WAF challenge deta hai — browser token solve karke chalegi' : ' · ✅ clean'} — marne par khud replace ho jayegi` : '',
      `WAF token: ${p.tokenReady ? '🔑 ready (per-proxy)' : '— (demand par banega)'}`,
      `Hits: ${p.hits || 0} · errors: ${p.consecutiveErrors || 0}`,
      ``,
      sub('Ye proxy OFF ho to bot seedha aapke IP se karega (ruk sakta hai).'),
    ].join('\n')),
    rows: [
      [{ text: p.enabled ? '🚫 Disable' : '▫️ Enable', callback_data: `ap_px_toggle_${p.id}` }],
      [{ text: '🗑 Delete', callback_data: `ap_px_del_${p.id}`, style: 'danger' }],
      [{ text: '↩️ Proxies', callback_data: 'ap_proxies', style: 'primary' }],
    ],
  };
}

const SOURCES_PER_PAGE = 10;

function sourcePageFor(sourceId) {
  const idx = sources.listSources().findIndex((s) => s.id === sourceId);
  return idx < 0 ? 0 : Math.floor(idx / SOURCES_PER_PAGE);
}

function sourcesCard(requestedPage = 0) {
  const list = sources.listSources();
  const totalPages = Math.max(1, Math.ceil(list.length / SOURCES_PER_PAGE));
  const page = Math.min(Math.max(0, Number(requestedPage) || 0), totalPages - 1);
  const start = page * SOURCES_PER_PAGE;
  const pageItems = list.slice(start, start + SOURCES_PER_PAGE);
  const primary = list.find((s) => s.primary);
  let health = null;
  try { health = sources.sourceHealthSummary(list); } catch {}

  const rows = pageItems.map((s) => [
    {
      text: `✅ ${s.name} (ACTIVE)${s.primary ? ' ⭐' : ''}`,
      callback_data: `ap_src_${s.id}`,
    },
  ]);
  if (totalPages > 1) {
    const nav = [];
    if (page > 0) nav.push({ text: '◀️ Prev', callback_data: `ap_sources_p${page - 1}` });
    nav.push({ text: `${page + 1}/${totalPages}`, callback_data: `ap_sources_p${page}` });
    if (page < totalPages - 1) nav.push({ text: 'Next ▶️', callback_data: `ap_sources_p${page + 1}` });
    rows.push(nav);
  }
  rows.push([{ text: '➕ Add Firebase (Bulk)', callback_data: 'ap_src_add', style: 'success' }]);
  rows.push([{ text: '⬇️ Download TXT', callback_data: 'ap_src_download' }, { text: '⬆️ Upload TXT', callback_data: 'ap_src_upload' }]);
  rows.push([{ text: '🗑 Delete All Firebase', callback_data: 'ap_src_delete_all', style: 'danger' }]);
  rows.push([{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]);

  return {
    text: section('🔥 Firebase Sources', [
      field('Total', `${list.length} ACTIVE · page ${page + 1}/${totalPages}`),
      field('First try', primary ? primary.name : '—'),
      health ? field('Health', `live ${health.live} · untried ${health.neverTried} · quarantine ${health.quarantined}`) : '',
      list.length ? '' : sub('Abhi koi Firebase add nahi — Add Firebase se naya DB daalo.'),
      ``,
      ...pageItems.map((s, i) =>
        `${start + i + 1}. ✅ <b>${esc(s.name)}</b>${s.primary ? ' ⭐' : ''} — <code>${esc(s.url.replace('https://', ''))}</code>${s.auth ? ' 🔑' : ''}`
      ),
      ``,
      details([
        'Saare added Firebase hamesha ACTIVE hain — disable/switch-off nahi hota; sirf Delete se hatt-ta hai.',
        'Batch ek waqt me ek DB current rakhta hai taaki number ka OTP usi DB se mile; khali/error/exhaust ho to agli ACTIVE DB isi batch me auto-try hoti hai.',
        'Dead DB 30 min ke liye quarantine ho jata hai.',
        'Source tap karke: first-try / verify / delete.',
      ], { title: 'Kaise kaam karta hai' }),
    ].filter(Boolean).join('\n')),
    rows,
  };
}

function sourceDetailCard(srcId) {
  const s = sources.getSource(srcId);
  if (!s) return { text: '❌ Source nahi mila.', rows: [[{ text: '↩️ Sources', callback_data: 'ap_sources' }]] };
  return {
    text: section(`🔥 ${esc(s.name)}`, [
      `URL: <code>${esc(s.url)}</code>`,
      s.auth ? 'Auth: 🔑 set hai' : 'Auth: nahi (open rules)',
      `Paths: clients=<code>${esc(s.clientsPath)}</code> · messages=<code>${esc(s.messagesPath)}</code>`,
      `Status: ✅ <b>ACTIVE</b> — Delete tak hamesha active rahega`,
      s.primary ? '⭐ Batch is source ko sabse pehle try karega (baaki sab bhi ACTIVE hain).' : 'Batch order me ye source bhi ACTIVE pool me shamil hai.',
      ``,
      sub('Verify = test ki DB reachable hai (shallow root read).'),
    ].join('\n')),
    rows: [
      ...(s.primary ? [] : [[{ text: '⭐ Pehle Try Karo', callback_data: `ap_src_use_${s.id}`, style: 'success' }]]),
      [{ text: '🧪 Verify', callback_data: `ap_src_verify_${s.id}` }],
      [{ text: '🗑 Delete', callback_data: `ap_src_del_${s.id}`, style: 'danger' }],
      [{ text: '↩️ Sources', callback_data: `ap_sources_p${sourcePageFor(s.id)}`, style: 'primary' }],
    ],
  };
}

const pickRows = (prefix, opts, extra = []) => [
  opts.map((o) => ({ text: String(o.label), callback_data: `${prefix}${o.v}` })),
  ...extra,
  [{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }],
];

const TARGET_PRESETS = [10, 25, 50, 100, 200, 500].map((v) => ({ label: `${v}`, v }));
const PARALLEL_PRESETS = [1, 3, 5, 10].map((v) => ({ label: `${v}`, v }));
const TIME_PRESETS = [15, 30, 60, 120, 240, 480].map((v) => ({ label: `${v}m`, v }));
const GAP_PRESETS = [
  { label: '0s', v: 0 }, { label: '5s', v: 5000 }, { label: '15s', v: 15000 },
  { label: '30s', v: 30000 }, { label: '60s', v: 60000 },
];
// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
if (!TOKEN) {
  console.error('❌ BOT_TOKEN nahi mila. .env me daalo:  BOT_TOKEN=<BotFather token>');
  process.exit(1);
}

// handlerTimeout: 0 GHALT tha — Telegraf me 0 = "0ms me timeout" (har handler
// turant maar jaata tha). Default 90s rakhte hain; batch background me chalta
// hai isliye handlers fast hi rehte hain.
const bot = new Telegraf(TOKEN);

// ⚠️ SABSE BADA FIX: pehle bot.catch hi nahi tha. Telegraf ka default error
// handler error ko WAPAS throw karta hai → polling loop reject →
// bot.launch() reject → process.exit(1). Matlab EK bhi handler me kahin
// chhota sa error (message edit fail, Firebase slow, kuch bhi) = POORA BOT
// BAND. Ab error log hoga, bot chalta rahega.
bot.catch((err, ctx) => {
  console.error(`[FreshBot] handler error (update ${ctx?.update?.update_id ?? '?'}):`, err?.stack || err?.message || err);
  // User ko bhi bata do ke kuch gadbad hui (chup rehne se "bot dead hai" lagta hai).
  // try/catch zaroori hai: message-update par answerCbQuery sync throw karta
  // hai — error-handler khud throw kare to bot wapas marr jayega.
  try { ctx?.reply?.('⚠️ Ek error aayi hai — console me details hain. /start dubara dabao, bot chal raha hai.')?.catch?.(() => {}); } catch {}
  try { ctx?.answerCbQuery?.('⚠️ Error — /start dubara dabao')?.catch?.(() => {}); } catch {}
});

// Polling asal me updates de rahi hai ya nahi — /health par dikhega.
bot.use(async (ctx, next) => {
  runtimeHealth.telegramUpdates++;
  runtimeHealth.lastTelegramUpdateAt = Date.now();
  // The Telegram OTP provider has shared active-profile state. Do not let
  // another menu action change it while a Gold Drop entry is in progress.
  if (goldDropRunning && ctx.callbackQuery && ctx.callbackQuery.data !== 'gold_drop_stop') {
    await ctx.answerCbQuery('Gold Drop chal raha hai; result ka wait karein.', { show_alert: true }).catch(() => {});
    return;
  }
  return next();
});

// Render Web Service par port sab se pehle kholo. Pehle health server
// cloud-vault hydrate ke baad banta tha; ab deploy/cold-start par Render
// aur bahar wale cron ko foran /health mil jayega.
startHealthServer();

const gate = async (ctx) => {
  const uid = ctx.from?.id;
  if (!hasAccess(uid)) {
    await ctx.answerCbQuery?.('⏳ Ask admin for approval', { show_alert: true }).catch(() => {});
    await askAdminForApproval(ctx);
    return false;
  }
  return true;
};

// Transient network jhatke (ENOTFOUND/fetch failed/5xx) par 3 try — pehle
// ek hi failure me progress message chup-chaap drop ho jata tha (log me
// "live send: getaddrinfo ENOTFOUND api.telegram.org"), aur owner ko batch
// ka haal hi nahi milta tha.
const sendLive = async (chatId, text, rows) => {
  const payload = () => bot.telegram.sendMessage(chatId, text, kb(rows || idleRows()));
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await payload();
      return;
    } catch (e) {
      const msg = String(e?.message || e);
      const transient = tgCode(e) >= 500 || tgCode(e) === 429 ||
        /ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|fetch|network|socket|timed? ?out/i.test(msg);
      if (!transient || attempt === 3) {
        console.warn(`[FreshBot] live send (try ${attempt}/3):`, msg);
        return;
      }
      await sleepMs(attempt * 1_500);
    }
  }
};

// Document send kisi transient Telegram/network wajah se fail ho jaye to
// fresh JSON phir bhi chat me poora bhejna hai. Text ko HTML-escape ke baad
// ki lambai dekh kar tukdon me kaato taaki har message Telegram limit me rahe.
function splitJsonForTelegram(jsonText, maxEscapedLength = 2400) {
  const text = String(jsonText || '');
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + maxEscapedLength);
    while (end > start && esc(text.slice(start, end)).length > maxEscapedLength) end -= 1;
    if (end === start) end = Math.min(text.length, start + 1);
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks.length ? chunks : [''];
}

function formatSessionRemaining(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value)) return '';
  if (value <= 0) return 'EXPIRED';
  const minutes = Math.max(1, Math.round(value / 60_000));
  if (minutes < 60) return `~${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `~${hours}h`;
  return `~${Math.round(hours / 24)}d`;
}

function sessionLifeLine(exportData = {}) {
  try {
    const info = getSwiggyAccountJwtSessionInfo(exportData);
    if (info.expiresAtMs) {
      const left = formatSessionRemaining(info.remainingMs);
      return info.remainingMs >= SWIGGY_LONG_SESSION_MIN_MS
        ? `⏳ Session: ${mono(`${left} LEFT`)}`
        : `⚠️ Short session: ${mono(`${left} LEFT`)} — /session par refresh hoga`;
    }
    if (info.hasSessionTid) return `⏳ Session: ${mono('WEB SESSION SAVED')}`;
  } catch {}
  return '';
}

// Fresh JSON ki asal delivery — Autopilot ke instant send aur owner ke
// /session resend command dono yahi use karte hain. Document 3 baar try;
// phir bhi fail ho to poora JSON code-block hissoun me.
// 📄 `jsonText`/`fileName` diye jaate hain to BILKUL wahi text/file jaati hai
// (World-bot pipeline khud "starting se ending tak" ki file banati hai —
// Task T). Warna purana rasta: DB se export karke pretty JSON.
async function deliverSessionJson(chatId, { phone, accountKey, kind, account, note = '', jsonText: rawJsonText = '', fileName = '', buffer: givenBuffer = null, source = '' } = {}) {
  if (!chatId) return false;
  const typeText = kind === 'fresh_after_delete'
    ? '♻️ Delete + Fresh'
    : kind === 'resend_refreshed'
      ? '♻️ Session Refresh'
      : kind === 'resend'
        ? '↩️ Dobara Bheja'
        : '🆕 Naya Fresh';
  const baseCaption = [
    `✅ <b>Fresh Session Ready</b> — ${typeText}`,
    `📱 ${mono(phone || '')} · 👤 ${mono(accountKey || '')}`,
  ].join('\n');

  const givenText = String(rawJsonText || '').trim();
  let exportData = null;
  try { exportData = getSessionExportJson(accountKey, account); } catch {}
  if (!givenText && !exportData) {
    await bot.telegram.sendMessage(chatId,
      `${baseCaption}\n\n<i>(JSON export nahi mil paya — session bot DB me saved hai)</i>`,
      { parse_mode: 'HTML' }).catch(() => {});
    return false;
  }
  const addressLine = exportData?.remoteAddressStatus === 'added' && exportData?.remoteAddressId
    ? `🏠 Address: ${mono(`ADDED · ${exportData.remoteAddressId}`)}`
    : exportData?.remoteAddressStatus
      ? `🏠 Address: ${mono('NOT ADDED')} — wajah JSON me hai`
      : '';
  const caption = [
    baseCaption,
    exportData ? sessionLifeLine(exportData) : '',
    addressLine,
    note ? esc(String(note).slice(0, 220)) : '',
  ].filter(Boolean).join('\n');

  const jsonText = givenText || JSON.stringify(exportData, null, 2);
  const filename = String(fileName || '').trim() || `${phone || accountKey || 'session'}.json`;
  // 📎 World Bot ke "Export Login JSON" document ke asli bytes — diye ho to
  // bilkul wahi file jaati hai (owner Part 43: document, text nahi).
  const docBuffer = Buffer.isBuffer(givenBuffer) && givenBuffer.length ? givenBuffer : null;
  if (source === 'export-document' && docBuffer) {
    console.log(`[FreshBot] 📎 session file bot ke export document se: ${filename} (${docBuffer.length} bytes)`);
  }
  const sent = await sendSessionFile(chatId, { jsonText, filename, caption, buffer: docBuffer });
  if (sent.ok) return true;

  // Document attach nahi hua. Pehle owner ne bola tha "JSON turant chat me" —
  // lekin raw JSON ke 4 tukde bikhar kar aana padhne layak nahi tha. Isliye
  // ab saaf message + retry ka rasta, aur text-fallback sirf opt-in.
  console.warn(`[FreshBot] session file attach fail: ${sent.error || 'unknown'}`);
  const reason = esc(String(sent.error || 'unknown error').slice(0, 160));
  if (String(process.env.JSON_TEXT_FALLBACK || '') === '1') {
    const chunks = splitJsonForTelegram(jsonText);
    let okChunks = 0;
    for (let i = 0; i < chunks.length; i++) {
      const heading = i === 0
        ? `${caption}\n\n<i>File attach fail (${reason}) — JSON neeche ${chunks.length} hissoun me.</i>`
        : `<b>${esc(filename)}</b> — hissa ${i + 1}/${chunks.length}`;
      const msg = await bot.telegram.sendMessage(chatId, `${heading}\n\n<pre>${esc(chunks[i])}</pre>`, { parse_mode: 'HTML' })
        .catch((e) => { console.warn(`[FreshBot] session JSON chunk ${i + 1}/${chunks.length}:`, e?.message); return null; });
      if (msg) okChunks++;
    }
    return okChunks === chunks.length;
  }

  await bot.telegram.sendMessage(chatId, [
    `⚠️ <b>Session ban gaya, par .json file attach nahi hui</b>`,
    `📱 ${mono(phone || '')} · 👤 ${mono(accountKey || '')}`,
    `<i>Telegram error: ${reason}</i>`,
    ``,
    `<b>JSON lo:</b> /session ${esc(phone || accountKey || '')}`,
    '<i>(session bot DB me safe hai — kuch loss nahi hua)</i>',
  ].join('\n'), { parse_mode: 'HTML' }).catch(() => {});
  return false;
}

// -----------------------------------------------------------------------------
// .json file delivery — teen payload shapes + plain-caption retry.
// Pehle sirf ek shape try hoti thi; wo fail hote hi JSON text ke 4 tukde
// chat me bikhar jate the ("JSON hissa 3/4"). Ab har shape try hoti hai aur
// aakhri fallback saaf message hai (raw text nahi, jab tak
// JSON_TEXT_FALLBACK=1 na ho).
// -----------------------------------------------------------------------------
async function sendSessionFile(chatId, { jsonText = '', filename = 'session.json', caption = '', buffer: givenBuffer = null } = {}) {
  const buffer = Buffer.isBuffer(givenBuffer) && givenBuffer.length
    ? givenBuffer
    : Buffer.from(String(jsonText || ''), 'utf8');
  const attempts = [
    { label: 'source+filename', doc: { source: buffer, filename }, extra: {} },
    { label: 'buffer+filename', doc: buffer, extra: { filename } },
    { label: 'value+filename', doc: { value: buffer, filename }, extra: {} },
  ];
  let lastError = '';
  for (const attempt of attempts) {
    for (const withHtml of [true, false]) {
      try {
        await bot.telegram.sendDocument(chatId, attempt.doc, {
          ...attempt.extra,
          ...(caption ? { caption, ...(withHtml ? { parse_mode: 'HTML' } : {}) } : {}),
        });
        return { ok: true, shape: attempt.label, html: withHtml };
      } catch (e) {
        lastError = `${attempt.label}${withHtml ? ' (html)' : ' (plain)'}: ${String(e?.message || e).slice(0, 160)}`;
        console.warn(`[FreshBot] sendDocument ${lastError}`);
      }
    }
  }
  return { ok: false, error: lastError };
}

// ---------------------------------------------------------------------------
// 🚀 START → source chuno
// Owner ka rule: START dabane par source chuno — number + OTP hamesha
// Firebase pool se. Isi screen par "Delete All Firebase" bhi hai taaki
// purani 400+ list ek tap me saaf ho jaye.
// ---------------------------------------------------------------------------
// Owner ka rule: START par sirf source buttons — Firebase + Chromium,
// Firebase + Swiggy World, ya Pro Web flows. Main screen saaf rahe aur
// galti se galat source na chale.
function activeStartPresetId() {
  const engine = bs.getSetting('accountEngine');
  if (engine === 'toing_pro') return 'toing_pro';
  if (engine === 'zepto_pro') return 'zepto_pro';
  if (engine === 'swiggy_pro') return 'swiggy_pro';
  if (engine === 'blinkit_pro') return 'blinkit_pro';
  // 👤 Owner ke options: Firebase + Chromium ya Firebase + Swiggy World.
  return engine === 'worldbot' ? 'world' : 'otp_chromium';
}

function startSourceChoiceRows() {
  const active = activeStartPresetId();
  const presetRow = (id, style = 'success') => {
    const preset = startPresets.getStartSourcePreset(id);
    if (!preset) return null;
    return [{
      text: `🔥 ${preset.label}${active === id ? ' ✓' : ''}`,
      callback_data: `ap_start_go_${id}`,
      style: preset.accountEngine === 'worldbot' ? 'primary' : style,
    }];
  };
  return [
    [{ text: `🍔 SWIGGY PRO SIGNUP`, callback_data: 'ap_start_swiggy_pro', style: 'primary' }],
    [{ text: `🛒 ZEPTO PRO SIGNUP`, callback_data: 'ap_start_zepto_pro', style: 'primary' }],
    [{ text: `⚡ BLINKIT PRO SIGNUP`, callback_data: 'ap_start_blinkit_pro', style: 'primary' }],
    [{ text: `🌐 TOING PRO WEB SIGNUP`, callback_data: 'ap_start_toing_pro', style: 'primary' }],
    // 👤 Owner: "firebase + chromium" aur "firebase + swiggy world" — do saaf option.
    presetRow('otp_chromium'),
    presetRow('otp_world'),
    presetRow('world'),
    [{ text: '🗑 Delete All Firebase', callback_data: 'ap_src_delete_all', style: 'danger' }],
    [{ text: '↩️ Back', callback_data: 'ap_home' }],
  ].filter(Boolean);
}

function startSourceCard() {
  const fbCount = (() => { try { return sources.listSources().length; } catch { return 0; } })();
  const active = activeStartPresetId();
  const presetLines = startPresets.listStartSourcePresets().flatMap((preset) => [
    `${active === preset.id ? '👉' : '•'} <b>${preset.label}</b>${active === preset.id ? ' ✓' : ''}`,
    ...preset.lines.map((line) => sub(line)),
    '',
  ]);
  const activePreset = active ? startPresets.getStartSourcePreset(active) : null;
  return section('🚀 Batch Source', [
    field('Selected', activePreset ? activePreset.shortLabel : 'Firebase only'),
    field('Firebase', `${fbCount} source`),
    field('OTP wait', `${bs.fmtSetting('otpTimeoutMs')} · na aaye to number skip`),
    field('Shop stock', `${shopStock.shopStockStatus().pending}/10 — 10 par JSON files`),
    ``,
    sub('Neeche ek option chuno — wahi is batch ka source lock hoga.'),
    details(presetLines, { title: 'Options detail' }),
  ].filter(Boolean).join('\n'));
}

async function showStartSourcePicker(ctx) {
  if (!(await gate(ctx))) return;
  if (isAutopilotRunning()) {
    // message-update (reply keyboard) par answerCbQuery sync throw karta hai.
    if (ctx.callbackQuery) await ctx.answerCbQuery('Pehle se chal raha hai!', { show_alert: true }).catch(() => {});
    else await ctx.reply('▶️ Batch pehle se chal raha hai!', kb(stopRows())).catch(() => {});
    return;
  }
  if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
  const text = startSourceCard();
  const rows = startSourceChoiceRows();
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
}

async function launchBatch(ctx, opts = {}) {
  // Pehle yahan owner-gate tha hi nahi — koi bhi START daba kar batch chala
  // sakta tha (bot username janna hi kaafi tha).
  if (!(await gate(ctx))) return;
  if (goldDropRunning) {
    await ctx.answerCbQuery('Gold Drop chal raha hai; pehle uska result aane dein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('Pehle se chal raha hai!').catch(() => {});
    return;
  }

  // START picker se aaya source: settings yahin lock karo taaki engine,
  // pipeline aur UI — teeno ek hi source par rahein.
  const rawChoice = String(opts.source || '').trim().toLowerCase();
  // 🚀 START preset: ek tap me account-engine set ho jata hai; number/OTP
  // source hamesha Firebase pool hi rehta hai.
  const preset = startPresets.getStartSourcePreset(rawChoice);
  if (preset) {
    const patch = startPresets.startSourcePresetSettings(preset) || {};
    for (const [key, value] of Object.entries(patch)) {
      try { bs.setSetting(key, value); } catch {}
    }
    console.log(`[FreshBot] 🚀 START preset: ${startPresets.startSourcePresetLine(preset)}`);
  }

  // 🌍 World Bot mode me number/OTP Firebase pool se aate hain, lekin
  // @SwiggyByworldBot ke buttons click karne ke liye wahi spare Telegram
  // account chahiye.
  const worldBotEngine = bs.getSetting('accountEngine') === 'worldbot';
  if (worldBotEngine) {
    // ⚠️ Ye status function ASYNC hai — await ke bina Promise milta tha,
    // isliye `tg.configured` hamesha undefined nikalti thi aur login hone ke
    // baad bhi START "spare Telegram account chahiye" bolta reh jata tha.
    let tg = {};
    try { tg = await telegramOtp.telegramUserClientStatus(); } catch {}
    if (telegramLoginFlow || tg.loginInProgress) {
      await ctx.answerCbQuery('⏳ Telegram login chal raha hai — pehle complete karo.', { show_alert: true }).catch(() => {});
      await ctx.reply(telegramAccountCard(), kb(telegramLoginRows())).catch(() => {});
      return;
    }
    if (!tg.configured) {
      await ctx.answerCbQuery('👤 World Bot ke liye spare Telegram account chahiye!', { show_alert: true }).catch(() => {});
      await ctx.reply(
        section('👤 World Bot — Telegram Account Required', [
          `🌍 <code>@${esc(worldBot.worldBotUsername())}</code> ke buttons click karne ke liye wahi spare Telegram user session chahiye.`,
          '',
          ...telegramOtp.telegramOtpSetupHintLines(),
        ].join('\n')),
        kb([
          [{ text: '👤 Add Telegram Account', callback_data: 'ap_telegram_account', style: 'success' }],
          [{ text: '⚙️ Settings', callback_data: 'ap_settings', style: 'primary' }],
        ])
      ).catch(() => {});
      return;
    }
  }

  if (!isFirebaseConfigured()) {
    await ctx.answerCbQuery('⚙️ Firebase config pending!', { show_alert: true }).catch(() => {});
    await ctx.reply(section('⚙️ Firebase Setup Pending', firebaseSetupHintLines().join('\n')),
      kb([[{ text: '🏠 Menu', callback_data: 'ap_home', style: 'primary' }]])).catch(() => {});
    return;
  }
  await ctx.answerCbQuery('🚀 Autopilot start…').catch(() => {});
  await ctx.editMessageText(startCard(), kb(stopRows())).catch(() => {});

  // Live card: pehle usi message ko edit karo (jo START par tha), warna naya message
  let lastText = '';
  let lastRowsKey = '';
  const fallback = { chatId: ctx.chat?.id, seq: 0 };
  const ui = {
    async update(text, rows) {
      const rowsKey = JSON.stringify(rows);
      if (text === lastText && rowsKey === lastRowsKey) return;
      lastText = text;
      lastRowsKey = rowsKey;
      try {
        await ctx.editMessageText(text, kb(rows));
      } catch (e) {
        const msg = String(e?.message || '');
        if (/message is not modified/i.test(msg)) return;
        // edit fail (purana message/delete) → naya message bhej do
        if (fallback.chatId) {
          fallback.seq += 1;
          await sendLive(fallback.chatId, text, rows);
        }
      }
    },

    // 📤 Fresh session bante HI uska JSON isi chat me FILE bana kar bhej do
    // (boss ki demand: "jaise koi bhi fresh JSON mile, same time par chat
    // me send karna hai"). Batch ka end/summary ka wait bilkul nahi.
    // Return true/false — pipeline isi ka intezaar karke logout karti hai.
    async sendSession(payload = {}) {
      return deliverSessionJson(ctx.chat?.id || fallback.chatId, payload);
    },
  };

  // Source hamesha Firebase pool hai — is run ka source yahin lock kar do.
  const lockedSourceMode = 'firebase';
  startAutopilot({
    userId: String(ctx.from.id),
    telegramSetting: false,
    // Is run ka source yahin lock kar do. Stale env ya beech-run setting is
    // batch ko Firebase se hata nahi sakti.
    sourceMode: lockedSourceMode,
    numberSource: lockedSourceMode,
    source: lockedSourceMode,
    // Engine choice isi batch ke liye lock — preset/Settings jo kehta hai wahi.
    accountEngine: ['worldbot', 'toing_pro', 'zepto_pro', 'swiggy_pro', 'blinkit_pro'].includes(bs.getSetting('accountEngine')) ? bs.getSetting('accountEngine') : 'direct',
    ui,
  }).catch((e) => console.error('[FreshBot] autopilot:', e?.stack || e?.message));
}

bot.start(async (ctx) => {
  if (!hasAccess(ctx.from?.id)) {
    // Naya user → "Ask admin for approval" flow (owner ko Approve/Deny card).
    await askAdminForApproval(ctx);
    return;
  }
  await ctx.reply(startCard(), kb(isAutopilotRunning() ? stopRows() : startRows())).catch(() => {});
  // Neeche wala hardcoded reply keyboard — inline card ke saath ek hi
  // message par nahi ja sakta, isliye alag message.
  await ctx.reply('👇 Menu neeche hai — button dabao:', replyKb()).catch(() => {});
});

// 🛂 Access request — sirf OWNER approve/deny kar sakta hai.
bot.action(/^ap_appr_ok_(\d+)$/, async (ctx) => {
  if (!isOwner(ctx.from?.id)) {
    await ctx.answerCbQuery('⛔ Sirf admin approve kar sakta hai.', { show_alert: true }).catch(() => {});
    return;
  }
  const uid = ctx.match[1];
  grantApprovedUser(uid);
  approvalRequests.delete(uid);
  await ctx.answerCbQuery('✅ Approved!').catch(() => {});
  await ctx.editMessageText(section('🛂 ACCESS REQUEST — ✅ APPROVED', [
    `User <code>${esc(uid)}</code> ab FULL OWNER ban gaya hai — sab features + dusre users approve/deny.`,
    '',
    sub('Access wapas lene ho to /revoke ' + uid + ' bhejein.'),
  ].join('\n'))).catch(() => {});
  // ✅ Approve hote hi user ko seedha welcome CARD bhejo — dubara /start maangne
  // ki zaroorat nahi. Pehle TG account add kare, phir START → Swiggy/Zepto.
  const tgReady = (() => { try { return Boolean(telegramProviderStatus()?.sessionPresent); } catch { return false; } })();
  const welcomeRows = [
    ...(tgReady ? [] : [[{ text: '👤 Add Telegram Account (pehle ye)', callback_data: 'ap_telegram_login_start', style: 'success' }]]),
    [{ text: '▶️ START — 🍔 Swiggy / 🛒 Zepto Pro', callback_data: 'ap_start', style: 'success' }],
    [{ text: '📊 Status', callback_data: 'ap_status' }, { text: '⚙️ Settings', callback_data: 'ap_settings' }],
  ];
  await bot.telegram.sendMessage(uid, section('✅ OWNER ACCESS 🎉', [
    'Admin ne aapko FULL OWNER bana diya hai!',
    'Ab aap bot ke sab features use kar sakte ho — koi restriction nahi.',
    'Aap dusre users ke access requests bhi approve/deny kar sakte ho.',
    '',
    tgReady
      ? '1️⃣ Neeche <b>▶️ START</b> dabao → 🍔 Swiggy ya 🛒 Zepto chuno'
      : '1️⃣ Pehle <b>👤 Add Telegram Account</b> dabao — spare account login karo (number pre-selected milega, ✅ dabana bas)',
    '2️⃣ Phir <b>source</b> chuno (number + OTP Firebase pool se)',
    '3️⃣ Batch chalu — fresh session JSON yahin chat me aayega',
  ].join('\n')), kb(welcomeRows)).catch(() => {});
});

bot.action(/^ap_appr_no_(\d+)$/, async (ctx) => {
  if (!isOwner(ctx.from?.id)) {
    await ctx.answerCbQuery('⛔ Sirf admin decide kar sakta hai.', { show_alert: true }).catch(() => {});
    return;
  }
  const uid = ctx.match[1];
  revokeApprovedUser(uid);
  approvalRequests.delete(uid);
  await ctx.answerCbQuery('❌ Denied').catch(() => {});
  await ctx.editMessageText(section('🛂 ACCESS REQUEST — ❌ DENIED', [
    `User <code>${esc(uid)}</code> ko access nahi di gayi.`,
  ].join('\n'))).catch(() => {});
  await bot.telegram.sendMessage(uid, section('❌ ACCESS DENIED', [
    'Admin ne abhi access approve nahi ki. Baad me dobara /start karke request bhej sakte ho.',
  ].join('\n'))).catch(() => {});
});

// /revoke <id> — owner approved user ka access wapas le sakta hai.
bot.command('revoke', async (ctx) => {
  if (!isOwner(ctx.from?.id)) return;
  const uid = String(ctx.message?.text || '').split(/\s+/)[1] || '';
  if (!/^\d+$/.test(uid)) {
    await ctx.reply('Use: <code>/revoke 123456789</code>', { parse_mode: 'HTML' }).catch(() => {});
    return;
  }
  revokeApprovedUser(uid);
  await ctx.reply(`🚫 Access revoked: <code>${esc(uid)}</code>`, { parse_mode: 'HTML' }).catch(() => {});
});

bot.help((ctx) => ctx.reply([
  '<b>Commands</b>',
  '/start — menu',
  '/status — batch status',
  '/diag — health check',
  '/session &lt;number&gt; — fresh JSON',
  '/world — World Bot screen check',
  '/shopstock — shop bot stock',
].join('\n'), { parse_mode: 'HTML' }).catch(() => {}));

// ---------------------------------------------------------------------------
// 🩺 /diag — "bot work nahi kar raha" ka jawab ek tap me.
// Firebase reachable? Pool me numbers? Chrome mila? WAF token? Sab check.
// ---------------------------------------------------------------------------
async function diagCard() {
  const lines = [];
  // 🌍 World Bot engine: proxy/Chrome/WAF-token lafz hi nahi dikhne chahiye
  // (owner ka rule) — is mode me ye cheezein exist hi nahi karti.
  const diagWorld = bs.getSetting('accountEngine') === 'worldbot';
  lines.push(field('Node', process.version));
  {
    const shard = instanceShard.shardSummary();
    lines.push(field('🏷 Instance', shard.enabled
      ? `${shard.label} · shard ${shard.share}`
      : `${shard.label} · akela (INSTANCE_COUNT nahi)`));
    if (shard.enabled) {
      lines.push(field('🧩 Shard', `${shard.count} shard · ye #${shard.index + 1}`));
    }
  }
  lines.push(field('⏰ Uptime', fmtDuration(Date.now() - runtimeHealth.bootAt)));
  // 💾 Database — data durable hai ya nahi (restart = data loss?). Ye line
  // hi sabse zaroori hai: iske bina owner ko pata hi nahi chalta ki DB
  // linked hai ya nahi (aur isiliye data chup-chaap chala jaata tha).
  try {
    const dbs = getDbLinkStatus();
    if (dbs.linked) {
      const age = dbs.lastPushAt
        ? `${Math.max(0, Math.round((Date.now() - dbs.lastPushAt) / 1000))}s pehle`
        : 'abhi push nahi hua';
      const mark = dbs.pushBlocked ? '⛔' : (dbs.lastPushOk ? '✅' : '⚠️');
      const detail = dbs.pushBlocked
        ? `${mark} ${dbs.driver} · ${dbs.target} — push blocked: ${dbs.blockedReason}`
        : `${mark} ${dbs.driver} · ${dbs.target} · ${dbs.lastPushOk ? `last push ${age}` : (dbs.lastError ? `last push fail: ${String(dbs.lastError).slice(0, 70)}` : 'push pending')}`;
      lines.push(field('💾 Database', detail));
      if (dbs.pendingOutbox) lines.push(sub('⚠️ Ek pending push hai (outbox) — retry chal raha hai.'));
    } else {
      lines.push(field('💾 Database', `⚠️ LINKED NAHI — sirf local file (restart = data loss)`));
      lines.push(sub(dbs.blockedReason || 'GITHUB_VAULT_TOKEN (+VAULT_ENCRYPTION_KEY) ya KV_REST_URL/TOKEN set karo'));
    }
  } catch { lines.push(field('💾 Database', '—')); }
  // 📋 Used numbers — OTP consume hone wale numbers ka blocklist (cooldown).
  try {
    const used = getUsedNumbersSummary();
    lines.push(field('📋 Used numbers', `${used.total} ledger · ${used.blocked} blocked (${used.cooldownDays}d cooldown) · ${used.permanent} permanent`));
    lines.push(sub('Blocked number ka OTP dobara nahi lita — cooldown ke baad unlock ho jata hai.'));
  } catch { lines.push(field('📋 Used numbers', '—')); }
  {
    const ka = keepAliveHandle?.getState?.() || { enabled: false, reason: 'not-started' };
    const lastOk = ka.lastSuccessAt
      ? `${fmtDuration(Date.now() - ka.lastSuccessAt)} pehle OK`
      : 'abhi pehla ping baqi';
    lines.push(field('❤️ Keep-alive', ka.enabled
      ? `✅ ON · ${Math.round((ka.intervalMs || 300000) / 60000)} min · ${lastOk}${ka.lastError ? ` · err: ${esc(String(ka.lastError).slice(0, 60))}` : ''}`
      : `❌ OFF — KEEP_ALIVE_URL set karo`));
  }
  lines.push(field('📡 FresBot Bot API', runtimeHealth.telegramReady
    ? `✅ ready${runtimeHealth.telegramUsername ? ` (@${esc(runtimeHealth.telegramUsername)})` : ''}`
    : `❌ ready nahi${runtimeHealth.lastTelegramError ? ` — ${esc(String(runtimeHealth.lastTelegramError).slice(0, 100))}` : ''}`));
  // Chrome + WAF token — sirf direct-API engine ke liye (World Bot me nahi).
  if (!diagWorld) {
    try {
      const c = getChromeStatus();
      lines.push(field('🌐 Chrome', c.found ? `✅ mila — <code>${esc(c.path)}</code>${c.headless ? ' (headless)' : ''}` : '❌ NAHI mila — Chrome install karo ya .env me PUPPETEER_EXECUTABLE_PATH do'));
    } catch { lines.push(field('🌐 Chrome', '—')); }
    try {
      wafPool.loadFromDb?.(); // db.json me saved token bhi dikhe (warna hamesha "nahi hai" lagega)
      const w = wafPool.getSummary();
      lines.push(field('🛡 WAF token', w.hasToken ? `✅ hai (${w.tokenAgeMin}m purana, ${esc(w.source)})` : (w.stale ? '⚠️ expired — start par naya banega' : '— start par banega')));
    } catch { lines.push(field('🛡 WAF token', '—')); }
  }
  // 🔥 Firebase — number/OTP source hamesha Firebase pool hai.

  // Firebase (active source verify = shallow root read, halka test)
  try {
    const src = sources.getActiveSource();
    if (src) {
      const t0 = Date.now();
      const v = await sources.verifySource(src.id);
      lines.push(field('🔥 Firebase', v.ok
        ? `✅ reachable ${Date.now() - t0}ms — ${esc(src.name)}`
        : `❌ ${esc(v.error || 'unreachable')} — URL/auth/rules check karo`));
    } else {
      lines.push(field('🔥 Firebase', '❌ koi active source nahi (⚙️ Settings → Firebase Sources)'));
    }
  } catch (e) { lines.push(field('🔥 Firebase', `❌ ${esc(String(e?.message || e).slice(0, 120))}`)); }
  // Pool count (asli test — thoda slow ho sakta hai, isliye alag try).
  // Batch chal raha ho to yahan ACTIVE dobara apply NAHI karte: engine
  // kisi fallback source par ho sakta hai aur uske OTP usi DB me aayenge.
  try {
    const runSnap = getAutopilotSnapshot();
    if (runSnap.running) {
      lines.push(field('📱 Number pool', `● batch chal raha hai — ${esc(formatNumberSourceStatus(runSnap))}: ${esc(formatPoolStatus(runSnap))}`));
    } else {
      sources.applyActiveSource();
      const pool = await listPoolNumbers();
      const deviceStates = _countDeviceOnlineStates(pool);
      const fallbackCount = Math.max(0, sources.listRunSources().length - 1);
      lines.push(field('📱 Number pool', pool.length
        ? `✅ ${pool.length} numbers · online ${deviceStates.online} · unknown ${deviceStates.unknown} · offline ${deviceStates.offline}`
        : `⚠️ 0 numbers — clients/paths check karo${fallbackCount ? ` · baaki ${fallbackCount} source auto-try` : ''}`));
    }
  } catch (e) {
    let fallbackNote = '';
    try {
      const fallbackCount = Math.max(0, sources.listRunSources().length - 1);
      if (fallbackCount) fallbackNote = ` · batch me baaki ${fallbackCount} ACTIVE source(s) auto-try honge`;
    } catch {}
    lines.push(field('📱 Number pool', `❌ First-try ACTIVE source: ${esc(String(e?.message || e).slice(0, 140))}${fallbackNote}`));
  }
  // Device last-seen gate
  {
    const w = Number(process.env.PREMIUM_DEVICE_ACTIVE_WINDOW_MS);
    const wMs = Number.isFinite(w) && w > 0 ? w : 60_000;
    lines.push(field('📟 Device gate', `last activity ≤${Math.round(wMs / 1000)}s (PREMIUM_DEVICE_ACTIVE_WINDOW_MS)`));
  }
  // Proxies — sirf direct-API engine me (World Bot me proxy hoti hi nahi).
  if (!diagWorld) {
    try {
      const ps = proxyPool.proxySummary();
      if (ps.direct) {
        lines.push(field('🔀 Proxies', `${mono('DIRECT MODE')} — 1 IP · 1 lane`));
      } else {
        lines.push(field('🔀 Proxies', ps.enabled ? `✅ ${ps.enabledCount}/${ps.total} ON` : '⚠️ OFF (ek hi IP — rukna pad sakta hai)'));
      }
    } catch { lines.push(field('🔀 Proxies', '—')); }
  }
  // Ek number = ek hi baar (owner rule): number park/queue nahi hota.
  try {
    const win = Math.round(numberDecisionWindowMs() / 1000);
    lines.push(field('⛔ Number rule', `${mono('1 NUMBER = 1 BAAR')} — ${win}s me attempt start, warna chhod do`));
  } catch { lines.push(field('⛔ Number rule', 'ek number = ek hi baar')); }
  // 🌍 Account engine — kaun Swiggy account bana raha hai.
  try {
    const engine = bs.getSetting('accountEngine') === 'worldbot' ? 'worldbot' : 'direct';
    const wbStatus = worldBot.getWorldBotStatus();
    let tg = {};
    try { tg = await telegramOtp.telegramUserClientStatus(); } catch {}
    const wbLine = wbStatus?.phase && wbStatus.phase !== 'idle'
      ? ` · last phase: ${wbStatus.phase}${wbStatus.lastAction ? ` (${wbStatus.lastAction})` : ''}`
      : '';
    lines.push(field('🌍 Account engine', engine === 'worldbot'
      ? `${mono('WORLD BOT')} @${esc(worldBot.worldBotUsername())} · spare TG ${tg.configured ? '✅' : '❌'}${esc(wbLine)}`
      : `${mono('DIRECT API')} — bridge + proxy/WAF solver`));
  } catch { lines.push(field('🌍 Account engine', '—')); }
  // 🔁 Never-stop + auto-resume — batch rukne na rukne ka sach.
  try {
    const resume = bs.getAutopilotResume();
    const ns = bs.getSetting('autoContinue') ? 'ON' : 'OFF';
    const resumeLine = resume?.wanted
      ? `auto-resume armed (${String(resume.lastEndReason || 'restart')})`
      : 'auto-resume idle';
    lines.push(field('🔁 Never-stop', bs.getSetting('autoContinue')
      ? `${mono(ns)} — self-recover, sirf TARGET/STOP end · ${esc(resumeLine)}`
      : `⚠️ ${mono(ns)} — safety stops batch band kar sakte hain · ${esc(resumeLine)}`));
  } catch { lines.push(field('🔁 Never-stop', '—')); }
  const snap = getAutopilotSnapshot();
  if (Number(snap.consumedNumbers)) {
    lines.push(field('🔒 Consumed', `${mono(String(snap.consumedNumbers))} number lock — dobara try nahi`));
  }
  lines.push(field('▶️ Batch', snap.running ? `● RUNNING — ${snap.fresh}/${snap.target} fresh` : (snap.finishedAt ? `⏹ last: ${snap.fresh} fresh · ${esc(snap.stopReason || 'done')}${snap.lastError ? ` · last error: ${esc(String(snap.lastError).slice(0, 100))}` : ''}` : 'ready')));
  return section('🩺 Diagnose', [
    ...lines,
    '',
    details([
      'Jahan ❌ hai wahi problem hai. Sab ✅ ho aur batch phir bhi fail ho to console logs dekho — har number ka exact reason wahan hai.',
      'DIRECT MODE: proxy fetch/WAF-solve ka time bachta hai, par Swiggy per-IP rate-limit seedha lagti hai.',
    ], { title: 'Fix hints' }),
  ].join('\n'));
}

bot.command('diag', async (ctx) => {
  if (!hasAccess(ctx.from?.id)) return;
  const wait = await ctx.reply('🩺 Check kar raha hoon… (pool test me ~15s lag sakta hai)').catch(() => null);
  const text = await diagCard();
  if (wait) {
    await ctx.telegram.editMessageText(ctx.chat.id, wait.message_id, undefined, text, kb(idleRows())).catch(async () => {
      await ctx.reply(text, kb(idleRows())).catch(() => {});
    });
  } else {
    await ctx.reply(text, kb(idleRows())).catch(() => {});
  }
});

bot.command('status', async (ctx) => {
  if (!hasAccess(ctx.from?.id)) return;
  const snap = getAutopilotSnapshot();
  await ctx.reply(snap.running || snap.finishedAt ? summaryCard(snap) : startCard(),
    kb(snap.running ? stopRows() : idleRows())).catch(() => {});
});

// Owner saved session ka latest JSON manga sakta hai:
// /session 9876543210  ya  /session acc_9876543210
// Short/expired JWT par pehle wahi saved account bina naya OTP liye
// Android chkout / web _session_tid se refresh hota hai; phir updated
// JSON bhejta hai. Isiliye 2–3 ghante baad naya number/account banane ki
// zaroorat nahi — pehle /session se refreshed JSON lo.
bot.command('session', async (ctx) => {
  if (!hasAccess(ctx.from?.id)) return;
  const query = String(ctx.message?.text || '').trim().split(/\s+/)[1] || '';
  if (!query) {
    await ctx.reply('Usage: <code>/session 9876543210</code> ya <code>/session acc_9876543210</code>', { parse_mode: 'HTML' }).catch(() => {});
    return;
  }

  const accounts = getDb()?.config?.accounts || {};
  const digits = query.replace(/\D/g, '');
  const phone10 = digits.length >= 10 ? digits.slice(-10) : '';
  const accountKey = accounts[query]
    ? query
    : phone10 && accounts[`acc_${phone10}`]
      ? `acc_${phone10}`
      : phone10
        ? findAccountKeyByPhone(accounts, phone10)
        : null;
  const account = accountKey ? accounts[accountKey] : null;
  if (!accountKey || !account) {
    await ctx.reply(`❌ Session nahi mila: <code>${esc(query)}</code>`, { parse_mode: 'HTML' }).catch(() => {});
    return;
  }

  const phone = String(account.phone || account.mobile || phone10 || '').replace(/\D/g, '').slice(-10);
  let liveAccount = account;
  let deliveryKind = 'resend';
  let deliveryNote = '';
  try {
    const info = getSwiggyAccountJwtSessionInfo(account);
    const needsRefresh = Boolean(
      !info.expiresAtMs
      || info.isExpired
      || info.remainingMs < SWIGGY_LONG_SESSION_MIN_MS
    );
    if (needsRefresh && isAutopilotRunning()) {
      deliveryNote = 'Batch chal raha hai — saved JSON bheja. Batch rukne ke baad /session dobara chalane par refresh hoga.';
    } else if (needsRefresh) {
      await ctx.reply('♻️ Saved Swiggy session refresh karke latest JSON bhej raha hoon…', { parse_mode: 'HTML' }).catch(() => {});
      const refreshed = await refreshSavedSwiggySession(accountKey, { timeoutMs: 5_000 });
      if (refreshed?.ok) {
        liveAccount = getDb()?.config?.accounts?.[accountKey] || refreshed.account || account;
        deliveryKind = 'resend_refreshed';
        deliveryNote = refreshed.longLived
          ? 'Session refresh ho gaya — ye updated JSON use karo.'
          : 'Session rotate ho gaya, lekin Swiggy ne is baar bhi short-life token diya. Expire par /session se phir refresh hoga.';
      } else {
        deliveryNote = refreshed?.authRejected
          ? 'Refresh fail: Swiggy ne saved session expired/revoked mana. Purana saved JSON bhej raha hoon; asal zinda session ke liye naya OTP login lagega.'
          : 'Refresh abhi fail hua — saved purana JSON bhej raha hoon.';
      }
    }
  } catch (e) {
    console.warn('[FreshBot] /session refresh:', e?.message || e);
    deliveryNote = 'Refresh fail hua — saved purana JSON bhej raha hoon.';
  }

  const delivered = await deliverSessionJson(ctx.chat?.id, {
    phone,
    accountKey,
    kind: deliveryKind,
    account: liveAccount,
    note: deliveryNote,
  });
  if (!delivered && getSessionExportJson(accountKey, liveAccount)) {
    await ctx.reply('⚠️ JSON phir bhi poora send nahi ho paya — thodi der baad /session dobara try karo.', { parse_mode: 'HTML' }).catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// 🔥 GOLD DROP — number + OTP sirf Firebase pool se (OTP bot system khatam).
//   • Number: listPoolNumbers() se pehla unused valid number.
//   • OTP: fetchOtpCandidates() poll karke 6-digit code (Swiggy sender ko
//     chhod kar — Gold Drop ka OTP kisi aur sender se aata hai).
//   • Reward SMS: fetchOtpCandidates() ke body par extractGoldDropReward().
// Spare Telegram account sirf @rajafuckbot / @GoldDropAi se baat karne ke
// liye use hota hai (bridge modules ke andar) — number/OTP ke liye nahi.
// ---------------------------------------------------------------------------
// Gold Drop number pick — pehle sirf first-try source dekhta tha, isliye
// ek khaali Default DB par poora run ruk jata tha ("koi fresh number nahi
// mila"). Ab run-scoped cursor se saare run sources (listRunSources order)
// try hote hain — batch ke loadInitialPool jaisa. Jis source se number
// mila, wahi source applied rehta hai (OTP polling usi DB se hoti hai);
// run khatam hone par startGoldDropRun ke finally me first-try wapas apply
// hota hai. poolCursor na mile to purana single-source behaviour (bridges /
// code-checker wahi use karte hain — unka behaviour nahi badla).
async function getNextFirebasePoolNumber(excludePhones = [], poolCursor = null) {
  const excluded = new Set((excludePhones || []).map((p) => String(p).replace(/\D/g, '').slice(-10)));
  const pickFromPool = (pool) => (pool || []).find((e) => {
    const phone = String(e?.phone || '').replace(/\D/g, '').slice(-10);
    return /^[6789]\d{9}$/.test(phone) && !excluded.has(phone);
  });
  // Har source ke baad ek line: kitne devices mile, kitne number bane, kyun
  // reject hue (field names + counts only — phone values kabhi log nahi).
  const logPoolDiag = (label) => {
    try {
      const d = getLastPoolDiagnostics();
      if (!d) return;
      const rejects = Object.entries(d.rejectReasons || {}).filter(([, n]) => n > 0).map(([k, n]) => `${k}:${n}`).join(', ');
      console.log(
        `[GoldDrop] Pool ${label}: clients ${d.clientsFetched} → ${d.clientsParsed} numbers`
        + (d.fellBackToLegacy ? ` · legacy ${d.legacyFetched} → ${d.legacyParsed}` : '')
        + (rejects ? ` · reject {${rejects}}` : '')
        + (d.unreadPhoneFields?.length ? ` · unread fields: ${d.unreadPhoneFields.join(', ')}` : '')
        + (d.simsNotArray ? ` · sims-not-array:${d.simsNotArray}` : '')
      );
    } catch {}
  };
  if (!poolCursor || !Array.isArray(poolCursor.sources) || !poolCursor.sources.length) {
    const pool = await listPoolNumbers();
    logPoolDiag('first-try');
    const entry = pickFromPool(pool);
    if (!entry) throw new Error('Firebase pool me koi fresh number nahi mila');
    return { phone: String(entry.phone).replace(/\D/g, '').slice(-10) };
  }
  const runSources = poolCursor.sources;
  let loadedAny = false;
  let lastError = '';
  let tried = 0;
  for (; poolCursor.index < runSources.length; poolCursor.index++) {
    const src = runSources[poolCursor.index];
    const host = (() => { try { return new URL(String(src?.url || '')).hostname; } catch { return ''; } })();
    const label = `source ${poolCursor.index + 1}/${runSources.length} (${src?.name || host || 'unknown'})`;
    try {
      sources.applySourceForRun(src);
      const pool = await listPoolNumbers();
      loadedAny = true;
      tried++;
      logPoolDiag(label);
      const entry = pickFromPool(pool);
      if (entry) {
        console.log(`[GoldDrop] Pool ${label}: number mila — OTP polling isi source se hogi.`);
        return { phone: String(entry.phone).replace(/\D/g, '').slice(-10) };
      }
    } catch (e) {
      lastError = String(e?.message || e);
      tried++;
      console.warn(`[GoldDrop] Pool ${label} fail: ${lastError.slice(0, 160)}`);
    }
  }
  console.warn(`[GoldDrop] Pool scan khatam: ${tried} source(s) try kiye, koi usable number nahi mila.`);
  if (!loadedAny && lastError) throw new Error(lastError);
  throw new Error('Firebase pool me koi fresh number nahi mila');
}

// Firebase inbox se Gold Drop OTP (6-digit, Swiggy sender ko chhod kar).
// Baseline = pehle se dekhe gaye candidates (snapshotSeenOtpState).
async function waitForFirebaseOtpCode(phone, { baseline = null, timeoutMs = 30_000, shouldAbort = null } = {}) {
  const deadline = Date.now() + Math.max(1_000, Number(timeoutMs) || 30_000);
  const seen = baseline && baseline.ids instanceof Set ? baseline.ids : new Set();
  const seenCodes = baseline && baseline.codes instanceof Set ? baseline.codes : new Set();
  const aborted = () => Boolean(typeof shouldAbort === 'function' && shouldAbort());
  if (aborted()) return { code: '', aborted: true };
  for (;;) {
    try {
      const cands = await fetchOtpCandidates(phone);
      const fresh = (cands || [])
        .filter((c) => !seen.has(c.idKey) && !seenCodes.has(c.code))
        .filter((c) => /^\d{6}$/.test(String(c.code || '')))
        .filter((c) => !/swiggy|swgtns/i.test(`${c.body || ''} ${c.meta || ''}`))
        .sort((a, b) => (b.ts || 0) - (a.ts || 0));
      if (fresh.length) return { code: fresh[0].code, via: fresh[0].via, ts: fresh[0].ts, idKey: fresh[0].idKey };
    } catch {
      // poll error = ek round skip, agla poll phir try karega
    }
    if (aborted()) return { code: '', aborted: true };
    if (Date.now() >= deadline) return { code: '' };
    await new Promise((r) => setTimeout(r, 1500));
    if (aborted()) return { code: '', aborted: true };
  }
}

// Firebase inbox se Gold Drop reward SMS ("reward code XXXXXX").
// Baseline = pehle ke message bodies (dobara deliver na ho).
async function waitForFirebaseGoldDropReward(phone, { baseline = [], deliveredCodes = [], timeoutMs = 10_000 } = {}) {
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  const baselineTexts = Array.isArray(baseline) ? baseline.map(String) : [];
  const delivered = new Set(deliveredCodes || []);
  for (;;) {
    try {
      const cands = await fetchOtpCandidates(phone);
      const messages = (cands || []).map((c) => ({ id: c.idKey, text: c.body || '' }));
      const reward = findFreshGoldDropReward(messages, {
        phone,
        baseline: baselineTexts,
        deliveredCodes: [...delivered],
        cardPhoneOf: () => phone,
      });
      if (reward) return reward;
    } catch {}
    if (Date.now() >= deadline) return '';
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Gold Drop: Firebase pool se number/OTP, phir reward target aur ek live card.
bot.action('gold_drop_offer', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (pending.get(String(ctx.from.id))?.action === 'gold_drop_target') pending.delete(String(ctx.from.id));
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(section('🟡 Gold Drop Gold Dhamaka', [
    field('Name', 'Rahul Kumar'),
    field('Email', 'itsnoob012+<6 mobile digits>@gmail.com'),
    field('PIN code', '509412'),
    field('Batch code', 'KKD2LS01261026'),
    '',
    'Registration link kholkar details bharein aur apne eligible pack ki photo upload karein.',
    'Number + OTP Firebase pool se aayenge; target chunein. Aapki di hui pack photo aur terms acceptance use hongi.',
    'Offer ki eligibility aur terms website par verify karein; reward guaranteed nahi hai.',
  ].join('\n')), kb([
    [{ text: '🔥 Firebase pool se shuru karo', callback_data: 'gold_drop_start', style: 'success' }],
    [{ text: '🔗 @rajafuckbot 3x claim (auto)', callback_data: 'gold_drop_bridge_open' }],
    [{ text: '🤖 @GoldDropAi claim (auto)', callback_data: 'golddropai_bridge_open' }],
    [{ text: '🏙️ @Bigcityofferbot claim (auto)', callback_data: 'bigcityoffer_bridge_open' }],
    [{ text: '🌐 Registration kholen', url: 'https://golddropgolddhamaka.com/register' }],
    [{ text: '🏠 Home', callback_data: 'ap_home' }],
  ])).catch(() => {});
});

// Voucher checker: only the official form is used; the site performs its own
// Turnstile check. User explicitly accepts the redemption site's terms.
bot.action('gold_checker_open', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein kholen.', { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(section('🎟 Gold Drop code checker', [
    'Codes check karne ke liye official site par GET OTP submit hoga; OTP verify nahi hoga.',
    'Har code ke liye Firebase pool ka number use hoga. Website ke security check ke bina submit nahi hoga.',
    'Start dabane se aap redemption website ki terms accept karte hain.',
  ].join('\n')), kb([
    [{ text: '🔥 Firebase pool se check karo', callback_data: 'gold_checker_start', style: 'success' }],
    [{ text: '📄 Terms padhein', url: 'https://www.golddropwins.com/terms-and-conditions' }],
    [{ text: '🏠 Home', callback_data: 'ap_home' }],
  ])).catch(() => {});
});

bot.action('gold_checker_start', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein kholen.', { show_alert: true }).catch(() => {});
  if (goldDropRunning || isAutopilotRunning()) return ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
  if (!isFirebaseConfigured()) return ctx.answerCbQuery('Pehle Firebase configure karein (Settings → Firebase Sources).', { show_alert: true }).catch(() => {});
  pending.set(String(ctx.from.id), { action: 'gold_checker_codes' });
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply('🎟 Ab codes paste karein ya .txt file bhejein (maximum 100, ek code per line).').catch(() => {});
});

async function startGoldChecker(ctx, codes) {
  if (goldDropRunning || isAutopilotRunning()) throw new Error('Ek run pehle se chal raha hai.');
  if (!isFirebaseConfigured()) throw new Error('Firebase configure nahi hai.');
  goldDropRunning = true;
  const run = { owner: String(ctx.from.id), chatId: ctx.chat.id, stop: false };
  goldDropRun = run;
  let browser;
  let card;
  let done = 0;
  const usedPhones = new Set();
  try {
    card = await ctx.reply('🎟 Code checker shuru ho raha hai…', kb([[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]]));
    const update = async text => ctx.telegram.editMessageText(run.chatId, card.message_id, undefined,
      section('🎟 Code checker', [field('Progress', `${done} / ${codes.length}`), field('Status', text)].join('\n')),
      kb([[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(() => {});
    const { launchGoldDropChecker, checkGoldDropCode } = await loadGoldDropChecker();
    browser = await launchGoldDropChecker(findChromePath());
    for (const code of codes) {
      if (run.stop) break;
      await update('Firebase pool se number le raha hoon');
      const entry = await getNextFirebasePoolNumber([...usedPhones]);
      if (run.stop) break;
      const mobile = String(entry?.phone || '').replace(/\D/g, '').slice(-10);
      if (!/^[6789]\d{9}$/.test(mobile) || usedPhones.has(mobile)) throw new Error('Firebase pool se naya valid number nahi mila');
      usedPhones.add(mobile);
      await update('Official form check ho raha hai');
      const result = await checkGoldDropCode(browser, { code, name: 'Rahul Kumar', mobile });
      done++;
      await ctx.telegram.sendMessage(run.chatId, `${code} · ${mobile}\n${result.status}: ${result.message}`);
      if (result.status === 'security_check' || result.status === 'unknown') break;
    }
    await ctx.telegram.editMessageText(run.chatId, card.message_id, undefined,
      section('🎟 Code checker', [field('Progress', `${done} / ${codes.length}`), field('Status', run.stop ? 'Stopped' : done === codes.length ? 'Complete' : 'Ruka — last result dekhein')].join('\n')),
      kb([[{ text: '🏠 Home', callback_data: 'ap_home' }]])).catch(() => {});
  } catch (error) {
    if (card) await ctx.telegram.editMessageText(run.chatId, card.message_id, undefined, `⚠️ Code checker ruka: ${String(error?.message || 'Unknown error').slice(0, 180)}`, kb([[{ text: '🏠 Home', callback_data: 'ap_home' }]])).catch(() => {});
    else await ctx.reply('⚠️ Code checker shuru nahi ho saka.').catch(() => {});
  } finally {
    if (browser) await browser.close().catch(() => {});
    goldDropRun = null;
    goldDropRunning = false;
  }
}

// Firebase pool se number/OTP — pehle target chuno, phir run shuru.
bot.action('gold_drop_start', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') {
    await ctx.answerCbQuery('Gold Drop sirf private chat mein chalayein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (goldDropRunning || isAutopilotRunning()) {
    await ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  await ctx.editMessageText(section('🎯 Gold Drop target', [
    'Kitne reward SMS chahiye? Target poora hote hi run rukega.',
    'Har entry ke liye offer ki eligibility aur terms follow karein.',
  ].join('\n')), kb([
    [1, 5, 10, 25].map(n => ({ text: String(n), callback_data: `gold_drop_go_${n}` })),
    [{ text: '✏️ Custom target', callback_data: 'gold_drop_custom' }],
    [{ text: '↩️ Back', callback_data: 'gold_drop_offer' }],
  ])).catch(() => {});
});

bot.action('gold_drop_custom', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein chunein.', { show_alert: true }).catch(() => {});
  pending.set(String(ctx.from.id), { action: 'gold_drop_target' });
  await ctx.answerCbQuery().catch(() => {});
  await ctx.editMessageText('🎯 Gold Drop target bhejein: 1 se 100 tak ka number.', kb([
    [{ text: '↩️ Cancel', callback_data: 'gold_drop_offer' }],
  ])).catch(() => {});
});

bot.action('gold_drop_stop', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!goldDropRun || String(ctx.from.id) !== goldDropRun.owner || ctx.chat?.id !== goldDropRun.chatId) {
    await ctx.answerCbQuery('Koi Gold Drop run nahi chal raha.', { show_alert: true }).catch(() => {});
    return;
  }
  goldDropRun.stop = true;
  await ctx.answerCbQuery('Stop requested; current safe step ke baad rukega.').catch(() => {});
});

// 🔗 Gold Drop bot (@rajafuckbot) se jodna — PURA AUTO: number Firebase
// pool se khud aayega, @rajafuckbot pe khud bhej jayega, 3x claims khud
// chalenge, OTP khud type ho. Pehle kitne numbers process karni hain
// (target) chuno.
bot.action('gold_drop_bridge_open', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') {
    await ctx.answerCbQuery('Gold Drop bridge sirf private chat mein chalayein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (goldDropRunning || isAutopilotRunning()) {
    await ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
    return;
  }
  if (!telegramOtp.isTelegramOtpConfigured()) {
    await ctx.answerCbQuery('Pehle Telegram OTP account configure karein.', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(section('🔗 Gold Drop Bridge — @rajafuckbot (Auto)', [
    'Swiggy waisa fully-auto: number Firebase pool se khud aayega, @rajafuckbot pe khud bhej jayega, claim 1→2→3 aur OTP sab khud.',
    'Kisi bhi number/OTP copy-paste nahi karna.',
    'Kitne numbers process karni hain? Har number ke liye claim 1→2→3 khud chalega.',
  ].join('\n')), kb([
    [1, 5, 10, 25].map(n => ({ text: String(n), callback_data: `gold_drop_bridge_go_${n}` })),
    [{ text: '✏️ Custom target', callback_data: 'gold_drop_bridge_custom' }],
    [{ text: '↩️ Back', callback_data: 'gold_drop_offer' }],
    [{ text: '🏠 Home', callback_data: 'ap_home' }],
  ])).catch(() => {});
});

bot.action(/^gold_drop_bridge_go_(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein chunein.', { show_alert: true }).catch(() => {});
  if (goldDropRunning || isAutopilotRunning()) return ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
  if (!telegramOtp.isTelegramOtpConfigured()) return ctx.answerCbQuery('Pehle Telegram OTP account configure karein.', { show_alert: true }).catch(() => {});
  pending.delete(String(ctx.from.id));
  await ctx.answerCbQuery().catch(() => {});
  const target = Number(ctx.match[1]);
  const card = await ctx.reply('🤖 @rajafuckbot auto claim shuru ho raha hai…', kb([[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(() => null);
  await startGoldDropBridgeAuto(ctx, target, card?.message_id).catch(error => {
    console.error('[GoldDropBridge] auto run error:', error?.stack || error);
  });
});

bot.action('gold_drop_bridge_custom', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein chunein.', { show_alert: true }).catch(() => {});
  pending.set(String(ctx.from.id), { action: 'gold_drop_bridge_target' });
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply('🎯 Auto target bhejo: 1 se 100 tak ka number.', kb([
    [{ text: '↩️ Cancel', callback_data: 'gold_drop_bridge_open' }],
  ])).catch(() => {});
});

async function startGoldDropBridgeAuto(ctx, target, cardMessageId) {
  if (goldDropRunning || isAutopilotRunning()) throw new Error('Ek run pehle se chal raha hai.');
  if (!telegramOtp.isTelegramOtpConfigured()) throw new Error('Pehle Telegram OTP account configure karein.');
  if (!Number.isInteger(target) || target < 1 || target > 100) throw new Error('Target 1 se 100 ke beech hona chahiye.');
  const run = { owner: String(ctx.from.id), chatId: ctx.chat.id, target, count: 0, stop: false, stage: 'Shuru ho raha hai', phone: '', claims: 0, rewards: 0 };
  goldDropRunning = true;
  goldDropRun = run;
  const render = async (html, finished = false) => {
    run.stage = html;
    await ctx.telegram.editMessageText(run.chatId, cardMessageId, undefined, html, kb(
      finished
        ? [[{ text: '🏠 Home', callback_data: 'ap_home' }]]
        : [[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(error => {
      console.warn('[GoldDropBridge] Card update failed:', error?.message || error);
    });
  };
  const checkStop = () => { if (run.stop) throw new Error('STOP requested'); };
  // OTP provider — Firebase pool: baseline snapshot ke baad 6-digit code ka
  // intezaar (Swiggy sender ko chhod kar).
  const makeOtpProvider = (phone) => async (otpCtx = {}) => {
    if (run.stop) return { code: '', aborted: true };
    return waitForFirebaseOtpCode(phone, {
      baseline: otpCtx?.watermark || null,
      timeoutMs: 30_000,
      shouldAbort: () => run.stop,
    });
  };
  try {
    await render(section('🤖 Gold Drop Bridge — Auto', [
      field('Source', 'Firebase pool'),
      field('Target', `${target} numbers`),
      field('Status', 'Shuru ho raha hai…'),
    ].join('\n')));
    const result = await goldDropBridge.runGoldDropAutoClaims({
      target,
      // 1) number Firebase pool se auto-fetch.
      getNextNumber: ({ excludePhones }) => getNextFirebasePoolNumber(excludePhones || []),
      // 2) us number ka 3x claim @rajafuckbot par khud chalo.
      runClaim: (phone, { report, shouldAbort }) => goldDropBridge.runGoldDropManualClaim({
        phone,
        otpProvider: makeOtpProvider(phone),
        otpWatermark: () => snapshotSeenOtpState(phone),
        report,
        shouldAbort,
      }),
      report: html => render(html),
      shouldAbort: () => run.stop,
    });
    checkStop();
    run.count = result?.processed || 0;
    run.claims = result?.claimsTotal || 0;
    run.rewards = result?.rewardsTotal || 0;
    if (result?.ok) {
      await ctx.telegram.sendMessage(run.chatId, section('✅ Gold Drop Bridge — Auto Khatam', [
        `🔥 <b>Firebase pool</b> · @rajafuckbot`,
        `📊 Numbers processed: <b>${result.processed}/${result.target}</b>`,
        `✅ Claims completed: <b>${result.claimsTotal}</b>`,
        `🎁 Rewards won: <b>${result.rewardsTotal}</b>`,
        result.stopped ? '⏹ STOP request ke baad ruka.' : '',
      ].filter(Boolean).join('\n')), kb([[{ text: '🔗 Aur run', callback_data: 'gold_drop_bridge_open' }, { text: '🏠 Home', callback_data: 'ap_home' }]])).catch(() => {});
      await render(section('✅ Gold Drop Bridge — Khatam', [
        field('Processed', `${result.processed}/${result.target}`),
        field('Claims', String(result.claimsTotal)),
        field('Rewards', String(result.rewardsTotal)),
      ].join('\n')), true);
    } else {
      await render(section('⚠️ Gold Drop Bridge — Ruka', [
        field('Processed', String(result?.processed || 0)),
        field('Reason', esc(String(result?.lastError || 'unknown error').slice(0, 160))),
        'Firebase pool se valid number na milne ya error ke baad ruka — dobara shuru karein.',
      ].join('\n')), true);
    }
  } catch (error) {
    if (render) await render(section('⚠️ Gold Drop Bridge — Error', [
      field('Error', esc(String(error?.message || 'Unknown error').slice(0, 180))),
    ].join('\n')), true).catch(() => {});
  } finally {
    goldDropRun = null;
    goldDropRunning = false;
  }
}

// 🤖 Gold Drop AI bot (@GoldDropAi — "It's ✌️ Life") se jodna — PURA AUTO:
// number Firebase pool se khud aayega, @GoldDropAi pe khud bhej jayega, OTP
// khud type ho, ek number khatam to agla. Start dabate hi turant shuru —
// koi target nahi, bas number count, STOP pe hi rukna (owner rule).
bot.action('golddropai_bridge_open', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') {
    await ctx.answerCbQuery('Gold Drop AI bridge sirf private chat mein chalayein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (goldDropRunning || isAutopilotRunning()) {
    await ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
    return;
  }
  if (!telegramOtp.isTelegramOtpConfigured()) {
    await ctx.answerCbQuery('Pehle Telegram OTP account configure karein.', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(section('🤖 Gold Drop AI Bridge — @GoldDropAi (Auto)', [
    'Swiggy waisa fully-auto: number Firebase pool se khud aayega, @GoldDropAi pe khud bhej jayega, OTP khud type ho jayega.',
    'Har number ke liye: CLAIM REWARD → number → OTP → result — ek number khatam ho to agla number turant.',
    'Kisi bhi number/OTP copy-paste nahi karna.',
  ].join('\n')), kb([
    [{ text: '▶️ Auto claim shuru karo', callback_data: 'golddropai_bridge_start', style: 'success' }],
    [{ text: '↩️ Back', callback_data: 'gold_drop_offer' }],
    [{ text: '🏠 Home', callback_data: 'ap_home' }],
  ])).catch(() => {});
});

bot.action('golddropai_bridge_start', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein chunein.', { show_alert: true }).catch(() => {});
  if (goldDropRunning || isAutopilotRunning()) return ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
  if (!telegramOtp.isTelegramOtpConfigured()) return ctx.answerCbQuery('Pehle Telegram OTP account configure karein.', { show_alert: true }).catch(() => {});
  // 🛑 Owner rule: ek target/cap nahi poocha jata. Start dabate hi turant
  // auto run shuru — bas number count chalega, STOP pe hi rukna.
  pending.delete(String(ctx.from.id));
  await ctx.answerCbQuery().catch(() => {});
  const card = await ctx.reply('🧬 @GoldDropAi auto claim shuru ho raha hai…', kb([[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(() => null);
  await startGoldDropAiBridgeAuto(ctx, card?.message_id).catch(error => {
    console.error('[GoldDropAiBridge] auto run error:', error?.stack || error);
  });
});

// NOTE: Target/cap picker REMOVED — owner rule: koi target count nahi
// poocha jata, bas number count chalega aur STOP pe hi run rukega.
// Start dabate hi directly startGoldDropAiBridgeAuto chalta hai (opar).

async function startGoldDropAiBridgeAuto(ctx, cardMessageId) {
  if (goldDropRunning || isAutopilotRunning()) throw new Error('Ek run pehle se chal raha hai.');
  if (!telegramOtp.isTelegramOtpConfigured()) throw new Error('Pehle Telegram OTP account configure karein.');
  // 🛑 Owner rule: koi target/cap nahi. Bas number count chalega, STOP pe hi rukna.
  const run = { owner: String(ctx.from.id), chatId: ctx.chat.id, count: 0, stop: false, stage: 'Shuru ho raha hai', phone: '', claims: 0, rewards: 0 };
  goldDropRunning = true;
  goldDropRun = run;
  const render = async (html, finished = false) => {
    run.stage = html;
    await ctx.telegram.editMessageText(run.chatId, cardMessageId, undefined, html, kb(
      finished
        ? [[{ text: '🏠 Home', callback_data: 'ap_home' }]]
        : [[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(error => {
      console.warn('[GoldDropAiBridge] Card update failed:', error?.message || error);
    });
  };
  const checkStop = () => { if (run.stop) throw new Error('STOP requested'); };
  // OTP provider — Firebase pool: baseline snapshot ke baad 6-digit code ka
  // intezaar (Swiggy sender ko chhod kar).
  const makeOtpProvider = (phone) => async (otpCtx = {}) => {
    if (run.stop) return { code: '', aborted: true };
    return waitForFirebaseOtpCode(phone, {
      baseline: otpCtx?.watermark || null,
      timeoutMs: 30_000,
      shouldAbort: () => run.stop,
    });
  };
  try {
    await render(section('🤖 Gold Drop AI Bridge — Auto', [
      field('Source', 'Firebase pool'),
      field('Status', 'Shuru ho raha hai…'),
    ].filter(Boolean).join('\n')));
    const result = await goldDropAiBridge.runGoldDropAiAutoClaims({
      // 1) number Firebase pool se auto-fetch.
      getNextNumber: ({ excludePhones }) => getNextFirebasePoolNumber(excludePhones || []),
      // 2) us number ka claim @GoldDropAi par khud chalo.
      runClaim: (phone, { report, shouldAbort }) => goldDropAiBridge.runGoldDropAiClaim({
        phone,
        otpProvider: makeOtpProvider(phone),
        otpWatermark: () => snapshotSeenOtpState(phone),
        report,
        shouldAbort,
      }),
      report: html => render(html),
      shouldAbort: () => run.stop,
    });
    checkStop();
    run.count = result?.processed || 0;
    run.claims = result?.claimsTotal || 0;
    run.rewards = result?.rewardsTotal || 0;
    if (result?.ok) {
      await ctx.telegram.sendMessage(run.chatId, section('✅ Gold Drop AI Bridge — Auto Khatam', [
        `🔥 <b>Firebase pool</b> · @GoldDropAi`,
        `📊 Numbers processed: <b>${result.processed}</b>`,
        `✅ Claims completed: <b>${result.claimsTotal}</b>`,
        `🎁 Rewards won: <b>${result.rewardsTotal}</b>`,
        result.stopped ? '⏹ STOP request ke baad ruka.' : '',
      ].filter(Boolean).join('\n')), kb([[{ text: '🔗 Aur run', callback_data: 'golddropai_bridge_open' }, { text: '🏠 Home', callback_data: 'ap_home' }]])).catch(() => {});
      await render(section('✅ Gold Drop AI Bridge — Khatam', [
        field('Processed', String(result.processed)),
        field('Claims', String(result.claimsTotal)),
        field('Rewards', String(result.rewardsTotal)),
        result.stopped ? field('Stop reason', 'STOP') : '',
      ].filter(Boolean).join('\n')), true);
    } else {
      await render(section('⚠️ Gold Drop AI Bridge — Ruka', [
        field('Processed', String(result?.processed || 0)),
        field('Reason', esc(String(result?.lastError || 'unknown error').slice(0, 160))),
        'Firebase pool se valid number na milne ya error ke baad ruka — dobara shuru karein.',
      ].join('\n')), true);
    }
  } catch (error) {
    if (render) await render(section('⚠️ Gold Drop AI Bridge — Error', [
      field('Error', esc(String(error?.message || 'Unknown error').slice(0, 180))),
    ].join('\n')), true).catch(() => {});
  } finally {
    goldDropRun = null;
    goldDropRunning = false;
  }
}

// 🏙️ Big City Offer bot (@Bigcityofferbot — official Gold Drop bot, owner ke
// screen recording wala flow) se jodna — PURA AUTO: number Firebase pool se
// khud aayega, @Bigcityofferbot pe khud bhej jayega, OTP (device SMS se)
// khud type ho jayega, TODAY LIMIT par Change Number se agla number turant.
// Start dabate hi turant shuru — koi target nahi, bas number count,
// STOP pe hi rukna (owner rule).
bot.action('bigcityoffer_bridge_open', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') {
    await ctx.answerCbQuery('Big City Offer bridge sirf private chat mein chalayein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (goldDropRunning || isAutopilotRunning()) {
    await ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
    return;
  }
  if (!telegramOtp.isTelegramOtpConfigured()) {
    await ctx.answerCbQuery('Pehle Telegram OTP account configure karein.', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(section('🏙️ Big City Offer Bridge — @Bigcityofferbot (Auto)', [
    'Owner ke video wala fully-auto flow: number Firebase pool se khud aayega, @Bigcityofferbot pe khud bhej jayega, OTP (device ke SMS se) khud type ho jayega.',
    'Har number ke liye: CLAIM REWARD → number → OTP → result — TODAY LIMIT aaye to Change Number se agla number turant, ek number khatam ho to agla number turant.',
    'Kisi bhi number/OTP copy-paste nahi karna.',
  ].join('\n')), kb([
    [{ text: '▶️ Auto claim shuru karo', callback_data: 'bigcityoffer_bridge_start', style: 'success' }],
    [{ text: '↩️ Back', callback_data: 'gold_drop_offer' }],
    [{ text: '🏠 Home', callback_data: 'ap_home' }],
  ])).catch(() => {});
});

bot.action('bigcityoffer_bridge_start', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein chunein.', { show_alert: true }).catch(() => {});
  if (goldDropRunning || isAutopilotRunning()) return ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
  if (!telegramOtp.isTelegramOtpConfigured()) return ctx.answerCbQuery('Pehle Telegram OTP account configure karein.', { show_alert: true }).catch(() => {});
  // 🛑 Owner rule: ek target/cap nahi poocha jata. Start dabate hi turant
  // auto run shuru — bas number count chalega, STOP pe hi rukna.
  pending.delete(String(ctx.from.id));
  await ctx.answerCbQuery().catch(() => {});
  const card = await ctx.reply('🏙️ @Bigcityofferbot auto claim shuru ho raha hai…', kb([[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(() => null);
  await startBigCityOfferBridgeAuto(ctx, card?.message_id).catch(error => {
    console.error('[BigCityOfferBridge] auto run error:', error?.stack || error);
  });
});

// NOTE: Target/cap picker nahi — owner rule: koi target count nahi poocha
// jata, bas number count chalega aur STOP pe hi run rukega.
// Start dabate hi directly startBigCityOfferBridgeAuto chalta hai (opar).

async function startBigCityOfferBridgeAuto(ctx, cardMessageId) {
  if (goldDropRunning || isAutopilotRunning()) throw new Error('Ek run pehle se chal raha hai.');
  if (!telegramOtp.isTelegramOtpConfigured()) throw new Error('Pehle Telegram OTP account configure karein.');
  // 🛑 Owner rule: koi target/cap nahi. Bas number count chalega, STOP pe hi rukna.
  const run = { owner: String(ctx.from.id), chatId: ctx.chat.id, count: 0, stop: false, stage: 'Shuru ho raha hai', phone: '', claims: 0, rewards: 0 };
  goldDropRunning = true;
  goldDropRun = run;
  const render = async (html, finished = false) => {
    run.stage = html;
    await ctx.telegram.editMessageText(run.chatId, cardMessageId, undefined, html, kb(
      finished
        ? [[{ text: '🏠 Home', callback_data: 'ap_home' }]]
        : [[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(error => {
      console.warn('[BigCityOfferBridge] Card update failed:', error?.message || error);
    });
  };
  const checkStop = () => { if (run.stop) throw new Error('STOP requested'); };
  // OTP provider — Firebase pool: baseline snapshot ke baad 6-digit code ka
  // intezaar (Swiggy sender ko chhod kar). Budget 60s (doosre bridges me
  // 30s) — device ke SMS ko aane me time lag sakta hai, aur OTP step
  // mandatory hai: code aaye bina claim aage nahi badhta.
  const makeOtpProvider = (phone) => async (otpCtx = {}) => {
    if (run.stop) return { code: '', aborted: true };
    return waitForFirebaseOtpCode(phone, {
      baseline: otpCtx?.watermark || null,
      timeoutMs: 60_000,
      shouldAbort: () => run.stop,
    });
  };
  try {
    await render(section('🏙️ Big City Offer Bridge — Auto', [
      field('Source', 'Firebase pool'),
      field('Status', 'Shuru ho raha hai…'),
    ].filter(Boolean).join('\n')));
    const result = await bigCityOfferBridge.runBigCityOfferAutoClaims({
      // 1) number Firebase pool se auto-fetch.
      getNextNumber: ({ excludePhones }) => getNextFirebasePoolNumber(excludePhones || []),
      // 2) us number ka claim @Bigcityofferbot par khud chalo.
      runClaim: (phone, { report, shouldAbort }) => bigCityOfferBridge.runBigCityOfferClaim({
        phone,
        otpProvider: makeOtpProvider(phone),
        otpWatermark: () => snapshotSeenOtpState(phone),
        report,
        shouldAbort,
      }),
      report: html => render(html),
      shouldAbort: () => run.stop,
    });
    checkStop();
    run.count = result?.processed || 0;
    run.claims = result?.claimsTotal || 0;
    run.rewards = result?.rewardsTotal || 0;
    if (result?.ok) {
      await ctx.telegram.sendMessage(run.chatId, section('✅ Big City Offer Bridge — Auto Khatam', [
        `🔥 <b>Firebase pool</b> · @Bigcityofferbot`,
        `📊 Numbers processed: <b>${result.processed}</b>`,
        `✅ Claims completed: <b>${result.claimsTotal}</b>`,
        `🎁 Rewards won: <b>${result.rewardsTotal}</b>`,
        result.stopped ? '⏹ STOP request ke baad ruka.' : '',
      ].filter(Boolean).join('\n')), kb([[{ text: '🔗 Aur run', callback_data: 'bigcityoffer_bridge_open' }, { text: '🏠 Home', callback_data: 'ap_home' }]])).catch(() => {});
      await render(section('✅ Big City Offer Bridge — Khatam', [
        field('Processed', String(result.processed)),
        field('Claims', String(result.claimsTotal)),
        field('Rewards', String(result.rewardsTotal)),
        result.stopped ? field('Stop reason', 'STOP') : '',
      ].filter(Boolean).join('\n')), true);
    } else {
      await render(section('⚠️ Big City Offer Bridge — Ruka', [
        field('Processed', String(result?.processed || 0)),
        field('Reason', esc(String(result?.lastError || 'unknown error').slice(0, 160))),
        'Firebase pool se valid number na milne ya error ke baad ruka — dobara shuru karein.',
      ].join('\n')), true);
    }
  } catch (error) {
    if (render) await render(section('⚠️ Big City Offer Bridge — Error', [
      field('Error', esc(String(error?.message || 'Unknown error').slice(0, 180))),
    ].join('\n')), true).catch(() => {});
  } finally {
    goldDropRun = null;
    goldDropRunning = false;
  }
}

async function startGoldDropRun(ctx, target, cardMessageId) {
  if (goldDropRunning || isAutopilotRunning()) throw new Error('Ek run pehle se chal raha hai.');
  if (!isFirebaseConfigured()) throw new Error('Firebase configure nahi hai.');
  if (!Number.isInteger(target) || target < 1 || target > 100) throw new Error('Target 1 se 100 ke beech hona chahiye.');
  const run = { owner: String(ctx.from.id), chatId: ctx.chat.id, target, count: 0, stop: false, stage: 'Shuru ho raha hai', phone: '', codes: new Set(), exhaustedPhones: new Set() };
  goldDropRunning = true;
  goldDropRun = run;
  // Gold Drop pool scan: saare run sources try honge (first-try pehle).
  // Cursor run-scoped hai — jis source se number mila, wahi applied rehta
  // hai taaki OTP polling usi DB se ho; khatam hone par finally me
  // first-try wapas apply hota hai.
  let poolCursor = null;
  try {
    const runSources = sources.listRunSources();
    if (Array.isArray(runSources) && runSources.length) {
      poolCursor = { sources: runSources, index: 0 };
      console.log(`[GoldDrop] Pool scan: ${runSources.length} Firebase source(s) try karenge (pehla: ${runSources[0]?.name || 'first-try'}).`);
    }
  } catch (e) {
    console.warn('[GoldDrop] listRunSources fail — single-source mode:', e?.message || e);
    poolCursor = null;
  }
  const render = async (stage, finished = false, securityCheck = false) => {
    run.stage = stage;
    const text = section('🟡 Gold Drop', [
      field('Source', 'Firebase pool'),
      field('Reward SMS', `${run.count} / ${target}`),
      field('Number', run.phone || '—'),
      field('Status', stage),
    ].join('\n'));
    const rows = finished
      ? [
        ...(securityCheck ? [[{ text: '🌐 Official site kholen', url: 'https://golddropgolddhamaka.com/register' }]] : []),
        [{ text: '🏠 Home', callback_data: 'ap_home' }],
      ]
      : [[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]];
    await ctx.telegram.editMessageText(run.chatId, cardMessageId, undefined, text, kb(rows)).catch(error => {
      console.warn('[GoldDrop] Card update failed:', error?.message || error);
    });
  };
  const checkStop = () => { if (run.stop) throw new Error('STOP requested'); };
  // Keep the public operation name only; never log challenge tokens or cookies.
  let goldDropApiStep = '';
  // DIRECT API (drop.py method): POST /api/users {} se userKey+dataKey → HMAC
  // signed token hi site ka security proof hai → register multipart (data+img)
  // → verify-otp JSON. Koi browser/stealth launch NAHI — "browser atak gaya"
  // wali problem hi khatam. Koi security rejection aaye to turant loud error.
  const getGoldDropDriver = async () => new GoldDropClient({
    nocapApiKey: bs.getSetting('nocapApiKey'),
    onStatus: text => render(text).catch(() => {}),
  });
  try {
    const image = await readFile(new URL('./assets/gold-drop-pack.jpg', import.meta.url));
    while (run.count < target && !run.stop) {
      run.phone = '';
      await render('Firebase pool se number le raha hoon');
      const entry = await getNextFirebasePoolNumber([...run.exhaustedPhones], poolCursor);
      checkStop();
      const phone = String(entry?.phone || '').replace(/\D/g, '').slice(-10);
      if (!/^[6789]\d{9}$/.test(phone)) throw new Error('Firebase pool se valid mobile nahi mila');
      if (run.exhaustedPhones.has(phone)) throw new Error('Firebase pool ne exhausted number dobara diya');
      run.phone = phone;
      // Never reuse any number in this run, including successful or timed-out entries.
      run.exhaustedPhones.add(phone);
      await render('Registration taiyar ho raha hai');
      const driver = await getGoldDropDriver();
      goldDropApiStep = 'session';
      try {
        await driver.bootstrap();
      } catch (error) {
        if (!isGoldDropDailyOtpLimit(error)) throw error;
        checkStop();
        await render('OTP daily limit — next number');
        continue;
      }
      const otpBaseline = await snapshotSeenOtpState(phone);
      // Capture before registration: reward SMS can arrive on the edited card
      // before verifyOtp returns (or even before its verification call).
      const rewardBaseline = (await fetchOtpCandidates(phone).catch(() => [])).map((c) => c.body || '').filter(Boolean);
      checkStop();
      goldDropApiStep = 'registration';
      const email = goldDropEmailForMobile('itsnoob012@gmail.com', phone);
      try {
        await driver.register({ name: 'Rahul Kumar', mobile: phone, email, pincode: '509412', code: 'KKD2LS01261026', image });
      } catch (error) {
        if (!isGoldDropDailyOtpLimit(error)) throw error;
        run.exhaustedPhones.add(phone);
        checkStop();
        await render('OTP daily limit — next number');
        continue;
      }
      checkStop();
      await render('OTP ke liye refresh');
      const otp = await waitForFirebaseOtpCode(phone, {
        baseline: otpBaseline, timeoutMs: 30000, shouldAbort: () => run.stop,
      });
      checkStop();
      if (!otp.code) {
        // Firebase inbox me 30s tak OTP na aaye to number skip — reward SMS
        // phir bhi check karo (OTP ke bina bhi reward aa sakta hai).
        const earlyReward = await waitForFirebaseGoldDropReward(phone, { baseline: rewardBaseline, deliveredCodes: run.codes, timeoutMs: 0 });
        if (earlyReward) {
          await ctx.telegram.sendMessage(run.chatId, earlyReward.sms);
          run.codes.add(earlyReward.code);
          run.count++;
          await render('Reward SMS bheja');
        } else {
            await render('OTP nahi mila — next number');
        }
        continue;
      }
      checkStop();
      await render('OTP verify ho raha hai');
      goldDropApiStep = 'OTP verification';
      let otpRejected = false;
      try {
        await driver.verifyOtp(otp.code);
      } catch (error) {
        if (!isGoldDropInvalidOtp(error) && !isGoldDropDailyOtpLimit(error)) throw error;
        otpRejected = true;
      }
      // Scan even after a known verification rejection: the reward may already
      // be on the card. A rejected OTP doesn't trigger a new refresh wait.
      await render(otpRejected ? 'OTP reject — reward inbox check' : 'Reward SMS ke liye 7 second refresh');
      const reward = await waitForFirebaseGoldDropReward(phone, { baseline: rewardBaseline, deliveredCodes: run.codes, timeoutMs: otpRejected ? 0 : 7000 });
      if (!reward) {
        await render('Reward SMS nahi mila — next number');
        continue;
      }
      if (run.codes.has(reward.code)) {
        await render('Duplicate reward SMS — next number');
        continue;
      }
      // Only count a new reward after its actual SMS is delivered successfully.
      await ctx.telegram.sendMessage(run.chatId, reward.sms);
      run.codes.add(reward.code);
      run.count++;
      await render(run.stop ? 'Stop requested' : 'Reward SMS bheja');
    }
    await render(run.stop ? '⏹ Stopped' : '✅ Target complete', true);
  } catch (error) {
    const securityCheck = !run.stop && isGoldDropSecurityCheck(error);
    const status = run.stop ? '⏹ Stopped' : securityCheck
      ? `⚠️ Website security check (${goldDropApiStep || 'unknown step'}). Official site par khud complete karein; automatic run ruka hai.`
      : `⚠️ Ruka: ${String(error?.message || 'Unknown error').slice(0, 160)}`;
    await render(status, true, securityCheck);
  } finally {
    try { sources.applyActiveSource(); } catch {} // first-try source wapas
    goldDropRun = null;
    goldDropRunning = false;
  }
}

bot.action(/^gold_drop_go_(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  if (ctx.chat?.type !== 'private') return ctx.answerCbQuery('Private chat mein chunein.', { show_alert: true }).catch(() => {});
  if (goldDropRunning || isAutopilotRunning()) return ctx.answerCbQuery('Ek run pehle se chal raha hai.', { show_alert: true }).catch(() => {});
  if (!isFirebaseConfigured()) return ctx.answerCbQuery('Pehle Firebase configure karein (Settings → Firebase Sources).', { show_alert: true }).catch(() => {});
  const target = Number(ctx.match[1]);
  if (!Number.isInteger(target) || target < 1 || target > 100) return ctx.answerCbQuery('Target 1–100 hona chahiye.', { show_alert: true }).catch(() => {});
  const cardId = ctx.callbackQuery.message.message_id;
  // startGoldDropRun sets the running flag synchronously, before the callback is acknowledged.
  const task = startGoldDropRun(ctx, target, cardId);
  await ctx.answerCbQuery('Gold Drop shuru').catch(() => {});
  task.catch(error => console.error('[GoldDrop] start:', error?.message || error));
});

// START → pehle source chuno (number + OTP hamesha Firebase pool se).
bot.action('ap_start', showStartSourcePicker);
// Engine ke rows premium callback names bhi bhejta hai — same kaam, same handler
bot.action('prem_batch_start', showStartSourcePicker);

// 🌐 Toing Pro Web flow: Firebase pool se number + OTP, Toing Pro Web se account
bot.action('ap_start_toing_pro', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('Pehle se chal raha hai!', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  const text = section('🌐 TOING PRO WEB SIGNUP', [
    'Toing Pro Web flow (storelex.store/toing_web API):',
    '• Mobile check (New user vs Existing user)',
    '• OTP Gateway trigger',
    '• Auto OTP verify & Session export (.json)',
    '',
    sub('Number + OTP Firebase pool se aayenge.'),
  ].join('\n'));
  const rows = [
    [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_toing_pro', style: 'success' }],
    [{ text: '↩️ Back', callback_data: 'ap_start' }],
  ];
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});

// 🛒 Zepto Pro flow (storelex.store/zzbot): key check karo (na ho to capture),
// phir Firebase pool se batch start karo.
async function showZeptoProScreen(ctx) {
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('Pehle se chal raha hai!', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  const keySet = zeptoPro.isZeptoKeySet();
  const lines = [
    'Zepto Pro flow (storelex.store/zzbot API):',
    '• OTP trigger (mobile)',
    '• Auto OTP verify & Session export (.json)',
    '',
    keySet
      ? '🔑 Access Key: <b>set ✅</b>'
      : '🔑 Access Key: <b>set nahi hai ⚠️</b> — pehle <b>🔑 Set Access Key</b> dabao aur apni zzbot key bhejo (key bot ke apne Telegram se milegi).',
    '',
    ...(keySet ? [sub('Number + OTP Firebase pool se aayenge.')] : []),
  ];
  const rows = [
    [{ text: keySet ? '🔑 Zepto Key (set ✅)' : '🔑 Set Access Key', callback_data: 'ap_zepto_key', style: keySet ? 'success' : 'danger' }],
    ...(keySet ? [
      [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_zepto_pro', style: 'success' }],
    ] : []),
    [{ text: '↩️ Back', callback_data: 'ap_start' }],
  ];
  const text = section('🛒 ZEPTO PRO SIGNUP', lines.join('\n'));
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
}

// 🍔 Swiggy Pro flow (storelex.store/swiggy_web): key check karo (na ho to capture),
// phir Firebase pool se batch start karo. Registered number = fauran skip.
async function showSwiggyProScreen(ctx) {
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('Pehle se chal raha hai!', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  const keySet = swiggyWeb.isSwiggyWebKeySet();
  const lines = [
    'Swiggy Pro flow (storelex.store/swiggy_web API):',
    '• Mobile check — <b>already registered = fauran SKIP ⏭</b>',
    '• OTP trigger → auto verify → Session export (.json)',
    '',
    keySet
      ? '🔑 Access Key: <b>set ✅</b>'
      : '🔑 Access Key: <b>set nahi hai ⚠️</b> — pehle <b>🔑 Set Access Key</b> dabao aur apni SWG- key bhejo (key Swiggy Pro ke apne Telegram bot se milegi).',
    '',
    ...(keySet ? [sub('Number + OTP Firebase pool se aayenge.')] : []),
  ];
  const rows = [
    [{ text: keySet ? '🔑 Swiggy Key (set ✅)' : '🔑 Set Access Key', callback_data: 'ap_swiggy_key', style: keySet ? 'success' : 'danger' }],
    ...(keySet ? [
      [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_swiggy_pro', style: 'success' }],
    ] : []),
    [{ text: '↩️ Back', callback_data: 'ap_start' }],
  ];
  const text = section('🍔 SWIGGY PRO SIGNUP', lines.join('\n'));
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
}

// ⚡ Blinkit Pro flow (storelex.store/webapp): key check karo (na ho to capture),
// phir Firebase pool se batch start karo.
async function showBlinkitProScreen(ctx) {
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('Pehle se chal raha hai!', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  const keySet = blinkitPro.isBlinkitKeySet();
  const lines = [
    'Blinkit Pro flow (storelex.store/webapp API):',
    '• Access key preflight (validate_key)',
    '• OTP trigger (mobile) → auto verify → Session export (.json)',
    '',
    keySet
      ? '🔑 Access Key: <b>set ✅</b>'
      : '🔑 Access Key: <b>set nahi hai ⚠️</b> — pehle <b>🔑 Set Access Key</b> dabao aur apni BLKP key bhejo (key Blinkit Pro ke apne Telegram bot / mini app se milegi).',
    '',
    ...(keySet ? [sub('Number + OTP Firebase pool se aayenge.')] : []),
  ];
  const rows = [
    [{ text: keySet ? '🔑 Blinkit Key (set ✅)' : '🔑 Set Access Key', callback_data: 'ap_blinkit_key', style: keySet ? 'success' : 'danger' }],
    ...(keySet ? [
      [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_blinkit_pro', style: 'success' }],
    ] : []),
    [{ text: '↩️ Back', callback_data: 'ap_start' }],
  ];
  const text = section('⚡ BLINKIT PRO SIGNUP', lines.join('\n'));
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
}

bot.action('ap_start_swiggy_pro', async (ctx) => {
  if (!(await gate(ctx))) return;
  await showSwiggyProScreen(ctx);
});

// 🔑 Swiggy key capture — key private chat me text se aati hai aur message
// turant delete ho jaata hai (secret chat me pada na rahe).
bot.action('ap_swiggy_key', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'swiggy_web_access_key' });
  const text = section('🔑 SWIGGY PRO ACCESS KEY', [
    'Apni Swiggy Pro access key (<code>SWG-...</code>) <b>is chat me reply</b> karke bhejo.',
    '',
    '• Key Swiggy Pro ke apne Telegram bot / mini app se milti hai',
    '• Bhejte hi ye message delete ho jayega (secret safe rahega)',
    '• Key sirf local vault me save hoti hai, kahin bheji nahi jaati',
  ].join('\n'));
  const rows = [[{ text: '↩️ Cancel', callback_data: 'ap_start_swiggy_pro', style: 'primary' }]];
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});

bot.action('ap_start_zepto_pro', async (ctx) => {
  if (!(await gate(ctx))) return;
  await showZeptoProScreen(ctx);
});

// 🔑 Zepto key capture — key private chat me text se aati hai aur message
// turant delete ho jaata hai (secret chat me pada na rahe).
bot.action('ap_zepto_key', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'zepto_access_key' });
  const text = section('🔑 ZEPTO PRO ACCESS KEY', [
    'Apni Zepto Pro (zzbot) access key <b>is chat me reply</b> karke bhejo.',
    '',
    '• Key zzbot ke apne Telegram bot / mini app se milti hai',
    '• Bhejte hi ye message delete ho jayega (secret safe rahega)',
    '• Key sirf local vault me save hoti hai, kahin bheji nahi jaati',
  ].join('\n'));
  const rows = [[{ text: '↩️ Cancel', callback_data: 'ap_start_zepto_pro', style: 'primary' }]];
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});

bot.action('ap_start_blinkit_pro', async (ctx) => {
  if (!(await gate(ctx))) return;
  await showBlinkitProScreen(ctx);
});

// 🔑 Blinkit key capture — key private chat me text se aati hai aur message
// turant delete ho jaata hai (secret chat me pada na rahe).
bot.action('ap_blinkit_key', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'blinkit_access_key' });
  const text = section('🔑 BLINKIT PRO ACCESS KEY', [
    'Apni Blinkit Pro (webapp) access key (<code>BLKP-...</code>) <b>is chat me reply</b> karke bhejo.',
    '',
    '• Key Blinkit Pro ke apne Telegram bot / mini app se milti hai',
    '• Bhejte hi ye message delete ho jayega (secret safe rahega)',
    '• Key sirf local vault me save hoti hai, kahin bheji nahi jaati',
  ].join('\n'));
  const rows = [[{ text: '↩️ Cancel', callback_data: 'ap_start_blinkit_pro', style: 'primary' }]];
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});

bot.action(new RegExp(`^ap_start_go_(${[...startPresets.START_SOURCE_PRESET_IDS, ...startPresets.LEGACY_START_SOURCE_PRESET_IDS, 'firebase'].join('|')})$`), async (ctx) => {
  await launchBatch(ctx, { source: ctx.match[1] });
});

// 🗑 Delete All Firebase — pehle confirm, phir poori list saaf + delete-memory
// (restart par seeding wapas na laaye). Batch chal raha ho to pehle STOP.
bot.action('ap_src_delete_all', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (await blockSourceChangeWhileRunning(ctx)) return;
  const count = (() => { try { return sources.listSources().length; } catch { return 0; } })();
  await ctx.answerCbQuery().catch(() => {});
  const text = section('🗑 Delete All Firebase?', [
    `Abhi <b>${count} ACTIVE Firebase</b> sources hain.`,
    ``,
    `› Sab delete ho jayenge aur <b>Firebase mode OFF</b> rahega.`,
    `› Delete yaad rahega — restart/redeploy par seeding inhe wapas <b>nahi</b> laayegi.`,
    ``,
    sub('Wapas chahiye to naya DB add karo (Settings → Firebase Sources → Add Firebase).'),
  ].join('\n'));
  const rows = [
    [{ text: `🗑 Haan, Sab Delete Karo (${count})`, callback_data: 'ap_src_delete_all_yes', style: 'danger' }],
    [{ text: '↩️ Cancel', callback_data: 'ap_start', style: 'primary' }],
  ];
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});

bot.action('ap_src_delete_all_yes', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (await blockSourceChangeWhileRunning(ctx)) return;
  let result = { removed: 0, remembered: 0 };
  try { result = sources.removeAllSources(); } catch (e) { console.warn('[FreshBot] delete all firebase:', e?.message || e); }
  try { sources.applyActiveSource(); } catch {}
  await ctx.answerCbQuery(`🗑 ${result.removed} Firebase delete ho gaye`).catch(() => {});
  const text = section('🗑 Firebase Saaf', [
    `✅ <b>${result.removed}</b> sources delete — ab Firebase mode OFF hai.`,
    `🧠 ${result.remembered || result.removed} URLs yaad rakhi gayi — restart par wapas nahi aayengi.`,
    ``,
    `🔥 Number/OTP source hamesha Firebase pool hi hai — isse woh nahi badalta.`,
    sub('Naya DB add karte hi Firebase dobara chalu ho jayega.'),
  ].join('\n'));
  const rows = [
    [{ text: '▶️ START', callback_data: 'ap_start', style: 'success' }],
    [{ text: '🔥 Firebase Sources', callback_data: 'ap_sources', style: 'primary' }],
  ];
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});

async function showStop(ctx) {
  if (!(await gate(ctx))) return;
  const stopped = requestAutopilotStop('manual');
  if (ctx.callbackQuery) await ctx.answerCbQuery(stopped ? '⏹ STOP signal bhej diya…' : 'Kuch chal nahi raha.').catch(() => {});
  const stopText = stopped
    ? '⏹ <b>Stop ho raha hai…</b> current number complete hoke ruk jayega.'
    : 'Kuch chal nahi raha.';
  await ctx.editMessageText(stopText, kb(idleRows()))
    .catch(async () => { await ctx.reply(stopText, kb(idleRows())).catch(() => {}); });
}
bot.action('ap_stop', showStop);
bot.action('prem_batch_stop', async (ctx) => {
  if (!(await gate(ctx))) return;
  const stopped = requestAutopilotStop('manual');
  await ctx.answerCbQuery(stopped ? '⏹ STOP signal bhej diya…' : 'Kuch chal nahi raha.').catch(() => {});
});

async function skipCurrentNumber(ctx) {
  if (!(await gate(ctx))) return;
  const result = requestAutopilotSkipCurrent('manual');
  if (!result?.ok) {
    await ctx.answerCbQuery(
      result?.reason === 'no-current-number'
        ? 'Abhi koi current number active nahi hai.'
        : 'Batch chal nahi raha — SKIP nahi ho sakta.',
      { show_alert: true }
    ).catch(() => {});
    return;
  }
  await ctx.answerCbQuery(
    result.already
      ? `⏭ ${result.phone} par SKIP pehle se laga hai…`
      : `⏭ ${result.phone} SKIP ho raha hai — NEW NUMBER aayega`
  ).catch(() => {});
  const snap = getAutopilotSnapshot();
  if (snap.running && ctx.callbackQuery?.message) {
    await ctx.editMessageText(runningCard(snap), kb(stopRows())).catch(() => {});
  }
}
bot.action('ap_skip_current', skipCurrentNumber);
bot.action('prem_batch_skip_current', skipCurrentNumber);

async function showStatus(ctx) {
  if (!(await gate(ctx))) return;
  if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
  const snap = getAutopilotSnapshot();
  const text = snap.running ? runningCard(snap) : (snap.finishedAt ? summaryCard(snap) : startCard());
  await ctx.editMessageText(text, kb(snap.running ? stopRows() : idleRows()))
    .catch(async () => { await ctx.reply(text, kb(snap.running ? stopRows() : idleRows())).catch(() => {}); });
}
bot.action('ap_status', showStatus);
bot.action('prem_batch_status', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const snap = getAutopilotSnapshot();
  const text = snap.running ? runningCard(snap) : (snap.finishedAt ? summaryCard(snap) : startCard());
  await ctx.reply(text, kb(snap.running ? stopRows() : idleRows())).catch(() => {});
});

// Engine ke rows me Main Menu / Get Number buttons bhi aate hain — yahan bas menu dikhao
bot.action('ap_home', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const text = startCard();
  await ctx.editMessageText(text, kb(isAutopilotRunning() ? stopRows() : startRows()))
    .catch(async () => { await ctx.reply(text, kb(isAutopilotRunning() ? stopRows() : startRows())).catch(() => {}); });
  // Neeche wala hardcoded reply keyboard dobara bhejo (hide hua ho to wapas aaye).
  await ctx.reply('👇 Menu neeche hai — button dabao:', replyKb()).catch(() => {});
});

// 🔍 Pro-X V3 Numbers/OTP — endpoints se live fetch, Refresh se dobara.
bot.action(['prox_numbers', 'prox_refresh'], async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const { text, rows } = await proxNumbersCard();
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
});
bot.action(['boss_panel_home', 'prem_get_number'], async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery('Is bot me sirf BATCH hai — START dabao. ✅', { show_alert: false }).catch(() => {});
  const text = startCard();
  await ctx.editMessageText(text, kb(isAutopilotRunning() ? stopRows() : startRows()))
    .catch(async () => { await ctx.reply(text, kb(isAutopilotRunning() ? stopRows() : startRows())).catch(() => {}); });
});

// ---------------------------------------------------------------------------
// ⚙️ Settings handlers — sources + knobs (kuch bhi text-input wait-state me)
// ---------------------------------------------------------------------------
const pending = new Map(); // uid → { action, srcId? } — text input ka wait-state

// ---------------------------------------------------------------------------
// 👤 Add Telegram Account — owner ki private chat ke andar spare-account login
// Ek waqt me sirf ek flow. Har input promise Teleproto ke auth callbacks ko
// jata hai; session/API hash/code/password chat me kabhi echo nahi hote.
// ---------------------------------------------------------------------------
const TELEGRAM_LOGIN_INPUT_TIMEOUT_MS = 10 * 60_000;
let telegramLoginFlow = null;

function telegramLoginAbortError(message = 'Telegram account login cancel/timeout ho gaya.') {
  const err = new Error(message);
  err.code = 'TELEGRAM_LOGIN_ABORTED';
  return err;
}

function telegramLoginStageLabel(stage) {
  return {
    starting: 'shuru ho raha hai',
    api_id: 'API ID ka wait',
    api_hash: 'API hash ka wait',
    connecting: 'connect ho raha hai',
    phone: 'phone ka wait',
    phone_choice: 'number choice ka wait',
    code: 'login code ka wait',
    password: '2FA password ka wait',
    name: 'naam ka wait',
    verifying: 'spare account check',
  }[stage] || 'login chal raha hai';
}

function telegramLoginRows() {
  return [[
    { text: '✖️ Cancel Login', callback_data: 'ap_telegram_login_cancel', style: 'danger' },
    { text: '⚙️ Settings', callback_data: 'ap_settings', style: 'primary' },
  ]];
}

function maskTelegramLoginPhone(phone = '') {
  const clean = String(phone || '').trim();
  if (!clean) return '';
  if (clean.length <= 6) return '••••';
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`;
}

function shortTelegramLoginError(error) {
  const raw = String(error?.message || error || 'Unknown error')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  try {
    const classified = classifyTelegramError(error);
    if (classified && classified.code && classified.code !== 'UNKNOWN') {
      const detail = [classified.label, classified.hint].filter(Boolean).join(' — ');
      if (detail) return `${raw} · ${detail}`.slice(0, 300);
    }
  } catch {
    // classifyTelegramError khud fail ho to raw message hi dikhao
  }
  return raw;
}

function clearTelegramLoginWait(flow) {
  if (flow?.timer) clearTimeout(flow.timer);
  if (flow) {
    flow.timer = null;
    flow.resolveInput = null;
    flow.rejectInput = null;
    const st = pending.get(flow.ownerId);
    if (st?.action === 'telegram_login' && st.flowId === flow.id) pending.delete(flow.ownerId);
  }
}

function finishTelegramLoginFlow(flow) {
  if (!flow) return;
  clearTelegramLoginWait(flow);
  flow.apiHash = '';
  flow.done = true;
  if (telegramLoginFlow === flow) telegramLoginFlow = null;
}

function cancelTelegramLoginFlow(reason = 'cancel') {
  const flow = telegramLoginFlow;
  if (!flow) return false;
  flow.cancelled = true;
  flow.cancelReason = reason;
  const reject = flow.rejectInput;
  clearTelegramLoginWait(flow);
  if (reject) {
    reject(telegramLoginAbortError(
      reason === 'timeout'
        ? 'Telegram login input ka time khatam ho gaya.'
        : 'Telegram account login cancel ho gaya.'
    ));
  }
  return true;
}

async function sendTelegramLoginMessage(flow, text, rows = telegramLoginRows()) {
  if (!flow?.chatId) return null;
  return bot.telegram.sendMessage(flow.chatId, text, kb(rows)).catch((e) => {
    console.warn('[FreshBot] Telegram login prompt send:', e?.message || e);
    return null;
  });
}

async function waitForTelegramLoginInput(flow, stage, prompt, rows = telegramLoginRows()) {
  if (!flow || flow.cancelled || telegramLoginFlow !== flow) throw telegramLoginAbortError();
  if (flow.resolveInput) throw new Error('Telegram login input pehle se pending hai.');

  flow.stage = stage;
  let resolveInput;
  let rejectInput;
  const inputPromise = new Promise((resolve, reject) => {
    resolveInput = resolve;
    rejectInput = reject;
  });
  flow.resolveInput = resolveInput;
  flow.rejectInput = rejectInput;
  pending.set(flow.ownerId, { action: 'telegram_login', flowId: flow.id, stage });
  flow.timer = setTimeout(() => {
    const reject = flow.rejectInput;
    flow.cancelled = true;
    flow.cancelReason = 'timeout';
    clearTelegramLoginWait(flow);
    reject?.(telegramLoginAbortError('Telegram login input ka time khatam ho gaya.'));
  }, TELEGRAM_LOGIN_INPUT_TIMEOUT_MS);
  flow.timer.unref?.();

  const sent = await sendTelegramLoginMessage(flow, prompt, rows);
  if (!sent && flow.resolveInput === resolveInput) {
    clearTelegramLoginWait(flow);
    throw new Error('Telegram login prompt nahi bhej paya — bot chat check karke dobara try karo.');
  }
  return inputPromise;
}

async function askTelegramLoginValue(flow, stage, prompt, validate) {
  for (;;) {
    let raw;
    try {
      raw = await waitForTelegramLoginInput(flow, stage, prompt);
    } catch (err) {
      // waitForTelegramLoginInput throw karta hai (abort/timeout/prompt-fail) —
      // loop nahi, seedha upar propagate karo taki runTelegramLoginFlow catch
      // block error dikha sake aur flow clean-up ho sake.
      throw err;
    }
    const checked = validate(raw);
    if (checked?.ok) return checked.value;
    await sendTelegramLoginMessage(flow, section('⚠️ Input Sahi Nahi', [
      esc(checked?.error || 'Dobara sahi value bhejo.'),
      ``,
      sub('Sahi value dubara bhejo, ya Cancel dabao.'),
    ].join('\n')));
  }
}

function telegramAccountCard() {
  const status = telegramProviderStatus();
  const flow = telegramLoginFlow;
  const ready = Boolean(status.apiIdPresent && status.apiHashPresent && status.sessionPresent);
  return section('👤 Telegram Account', [
    field('Status', (flow || status.loginInProgress) ? '⏳ LOGIN CHAL RAHA' : (ready ? 'READY' : 'SETUP PENDING')),
    field('API ID', status.apiIdPresent ? '✅ saved' : '❌ missing'),
    field('API hash', status.apiHashPresent ? '✅ saved' : '❌ missing'),
    field('Credential source', status.apiCredentialsSource || 'not set'),
    field('Session', status.sessionPresent ? '✅ saved' : '❌ login nahi'),
    status.me ? field('Account', status.me) : '',
    flow ? field('Stage', telegramLoginStageLabel(flow.stage)) : '',
    status.loginInProgress && !flow ? field('Stage', 'provider me login chal raha hai') : '',
    ``,
    sub('Sirf spare account. Session chat me kabhi nahi dikhegi; API hash bhi kabhi display nahi hota.'),
  ].filter(Boolean).join('\n'));
}

function telegramApiCredentialsCard() {
  const status = telegramProviderStatus();
  return section('🔑 Telegram API Credentials', [
    field('API ID', status.apiIdPresent ? '✅ saved' : '❌ not set'),
    field('API hash', status.apiHashPresent ? '✅ saved (hidden)' : '❌ not set'),
    field('Source', status.apiCredentialsSource || 'none — setup will ask for your own values'),
    field('Telegram session', status.sessionPresent ? '✅ retained' : 'not set'),
    ``,
    sub('Values are not bundled in source. New API ID/hash are requested during the private Add Telegram Account flow and stored in a 0600 file.'),
  ].join('\n'));
}

async function requirePrivateTelegramChat(ctx, actionLabel = 'Telegram account action') {
  if (ctx.chat?.type === 'private') return true;
  await ctx.answerCbQuery(`${actionLabel} sirf bot ki private chat me hoga.`, { show_alert: true }).catch(() => {});
  return false;
}

async function runTelegramLoginFlow(flow) {
  try {
    const initialStatus = telegramProviderStatus();
    if (!initialStatus.apiIdPresent) {
      flow.apiId = await askTelegramLoginValue(
        flow,
        'api_id',
        section('👤 Telegram Setup · 1/2', [
          field('Status', 'API ID saved nahi'),
          field('Chahiye', 'numeric API ID'),
          field('Kahan se', 'my.telegram.org → API development tools'),
          ``,
          '<b>Send:</b> API ID yahan bhejo (sirf digits).',
          sub('Input delete hoga. Sirf spare account.'),
        ].join('\n')),
        (raw) => {
          const value = String(raw || '').trim();
          return /^\d{3,15}$/.test(value)
            ? { ok: true, value }
            : { ok: false, error: 'API ID sirf digits me bhejo (my.telegram.org wali numeric ID).' };
        }
      );
    }
    if (!initialStatus.apiHashPresent) {
      flow.apiHash = await askTelegramLoginValue(
        flow,
        'api_hash',
        section('👤 Telegram Setup · 2/2', [
          field('Chahiye', 'API hash'),
          field('App', 'wahi API app (my.telegram.org)'),
          ``,
          '<b>Send:</b> API hash yahan bhejo.',
          sub('Hash chat me dobara nahi dikhega; input delete hoga.'),
        ].join('\n')),
        (raw) => {
          const value = String(raw || '').trim().replace(/^['"]+|['"]+$/g, '');
          return value.length >= 16 && !/\s/.test(value)
            ? { ok: true, value }
            : { ok: false, error: 'API hash sahi nahi laga — spaces ke bina poora hash bhejo.' };
        }
      );
    }

    flow.stage = 'connecting';
    await sendTelegramLoginMessage(flow, section('🔐 Telegram Login', [
      field('Flow', 'phone → login code'),
      `Spare account se connect kar raha hoon…`,
      ``,
      sub('Code/password message milte hi delete hoga.'),
    ].join('\n')));

    const result = await telegramOtp.loginTelegramUserInteractive({
      phoneNumber: async () => {
        // 👤 Owner ka rule: pre-selected spare number hamesha ready rahe;
        // "Change Number" dabane par hi apna number poochha jayega.
        // START se jo number chal raha hai usi number se bhi login ho sake.
        let defPhone = String(telegramOtp.DEFAULT_TELEGRAM_LOGIN_PHONE || '').trim();
        if (!defPhone) {
          // START batch chal raha hai to uska current number pre-select karo —
          // same number se Telegram spare account login turant ho sake.
          try {
            const snap = getAutopilotSnapshot();
            const activePhone = snap?.activeNumbers?.[0]?.phone
              || snap?.current?.phone
              || snap?.telegramCurrentPhone
              || '';
            if (activePhone) defPhone = String(activePhone).trim();
          } catch {}
        }
        if (defPhone) {
          const choice = await waitForTelegramLoginInput(flow, 'phone_choice', section('📱 Telegram Login Number', [
            field('Pre-selected', maskTelegramLoginPhone(defPhone)),
            ``,
            '<b>✅ Isi number se login</b> dabao — kuch type karne ki zaroorat nahi.',
            sub('Apna dusra spare number use karna ho to 📱 Change Number dabao.'),
          ].join('\n')), [
            [{ text: `✅ Isi number se login (${maskTelegramLoginPhone(defPhone)})`, callback_data: 'ap_tglogin_default', style: 'success' }],
            [{ text: '📱 Change Number', callback_data: 'ap_tglogin_change', style: 'primary' }],
            ...telegramLoginRows(),
          ]);
          if (String(choice || '').trim() === '__default__') {
            flow.phone = defPhone;
            await sendTelegramLoginMessage(flow, section('📱 Telegram Login Number', [
              field('Number', maskTelegramLoginPhone(defPhone)),
              sub('Login code isi number par jayega — code aate hi yahan bhejna.'),
            ].join('\n')));
            return defPhone;
          }
          // '__change__' — neeche apna number poochha jayega.
          // Button ke bajaye koi seedha number type kar de to use hi use karo.
          const typed = telegramOtp.normalizeTelegramLoginPhone?.(choice) || '';
          if (String(choice || '').trim() !== '__change__' && typed) {
            flow.phone = typed;
            return typed;
          }
        }
        const phone = await askTelegramLoginValue(
          flow,
          'phone',
          section('📱 Spare Telegram Number', [
            field('Chahiye', 'spare account ka phone'),
            field('Format', '+91XXXXXXXXXX ya 10-digit'),
            ``,
            '<b>Send:</b> phone number yahan bhejo.',
          ].join('\n')),
          (raw) => {
            const value = telegramOtp.normalizeTelegramLoginPhone?.(raw) || '';
            return value
              ? { ok: true, value }
              : { ok: false, error: 'Valid phone bhejo — Indian 10-digit ya country code ke saath.' };
          }
        );
        flow.phone = phone;
        return phone;
      },
      phoneCode: async (isCodeViaApp, info) => {
        const delivery = String(info?.type || (isCodeViaApp ? 'Telegram app' : 'SMS/call'));
        return askTelegramLoginValue(
          flow,
          'code',
          section('🔑 Telegram Login Code', [
            field('Delivery', delivery),
            ``,
            '<b>Send:</b> Telegram ka login code yahan bhejo.',
            sub('Ye Gold Drop OTP nahi — spare Telegram account ka login code hai.'),
          ].join('\n')),
          (raw) => {
            const value = String(raw || '').replace(/[\s-]+/g, '').trim();
            return value && value.length <= 20
              ? { ok: true, value }
              : { ok: false, error: 'Login code khali ya bahut lamba hai — sahi code dobara bhejo.' };
          }
        );
      },
      password: async (hint) => askTelegramLoginValue(
        flow,
        'password',
        section('🔐 Telegram 2FA Password', [
          field('Status', 'two-step verification ON'),
          hint ? field('Hint', String(hint).slice(0, 80)) : '',
          ``,
          '<b>Send:</b> 2FA password yahan bhejo.',
        ].filter(Boolean).join('\n')),
        (raw) => {
          const value = String(raw ?? '');
          return value.length > 0
            ? { ok: true, value }
            : { ok: false, error: '2FA password khali hai — password dobara bhejo.' };
        }
      ),
      firstAndLastNames: async () => askTelegramLoginValue(
        flow,
        'name',
        section('👤 Naya Telegram Account', [
          field('Status', 'is number par account registered nahi'),
          ``,
          '<b>Send:</b> display name bhejo (jaise Spare Account).',
          sub('Naya account nahi banana? Cancel dabao.'),
        ].join('\n')),
        (raw) => {
          const value = String(raw || '').trim();
          return value
            ? { ok: true, value }
            : { ok: false, error: 'Display name khali hai — naam dobara bhejo.' };
        }
      ),
      onError: async (error) => {
        if (flow.cancelled) return true;
        const message = shortTelegramLoginError(error);
        let unrecoverable = false;
        try {
          const classified = classifyTelegramError(error);
          unrecoverable = Boolean(classified?.fatal);
        } catch {
          // classify fail to purana regex fallback
          unrecoverable = /API_ID_INVALID|API_HASH_INVALID|PHONE_NUMBER_BANNED|FLOOD_WAIT|AUTH_KEY_(UNREGISTERED|DUPLICATED)|USER_DEACTIVATED|PHONE_NUMBER_INVALID/i.test(message);
        }
        await sendTelegramLoginMessage(flow, section(
          unrecoverable ? '❌ Telegram Login Ruk Gaya' : '⚠️ Telegram Ne Retry Manga',
          [
            esc(message),
            ``,
            sub(unrecoverable
              ? 'Details check karke Add Telegram Account dobara start karo.'
              : 'Galat code/password ho to agla prompt aayega — sahi value wahan bhejo.'),
          ].join('\n')
        )).catch(() => {});
        return unrecoverable;
      },
    }, {
      apiId: flow.apiId || undefined,
      apiHash: flow.apiHash || undefined,
      shouldAbort: () => Boolean(flow.cancelled || telegramLoginFlow !== flow),
    });

    if (flow.cancelled) throw telegramLoginAbortError();
    flow.apiHash = '';

    flow.stage = 'verifying';
    let verifyLine = 'Spare account save ho gaya — START se Firebase batch chala sakte ho.';
    try {
      const verify = await telegramOtp.telegramUserClientStatus();
      verifyLine = verify?.configured
        ? `Spare account ready${verify.me ? ` · ${verify.me}` : ''} — START se Firebase batch chala sakte ho.`
        : 'Spare account save ho gaya — START se Firebase batch chala sakte ho.';
    } catch (e) {
      verifyLine = `Login saved hai — spare account status check nahi ho paya (${shortTelegramLoginError(e)}).`;
    }

    await sendTelegramLoginMessage(flow, section('✅ Telegram Account Add Ho Gaya', [
      field('Account', esc(result.me || result.accountLabel || maskTelegramLoginPhone(result.phone || flow.phone) || 'saved')),
      field('Number source', '🔥 Firebase pool'),
      field('Spare account', esc(verifyLine)),
      field('Session', '🔐 secure saved — chat me kabhi nahi dikhegi'),
      field('World Bot', `✅ isi account se @${esc(worldBot.worldBotUsername())} ke buttons click honge`),
      field('Shop Bot stock', `✅ isi account se @${esc(shopStock.shopBotConfig().username)} ko JSON files jayengi`),
      ``,
      sub('Ek spare account hi kaafi hai. Ab START dabao.'),
    ].join('\n')), settingsRows());
  } catch (error) {
    const aborted = flow.cancelled || error?.code === 'TELEGRAM_LOGIN_ABORTED' || /AUTH_USER_CANCEL|cancel\/timeout/i.test(String(error?.message || ''));
    if (!flow.done) {
      let detail = shortTelegramLoginError(error);
      // Fatal errors me user ko clear hint milni chahiye — classify se le lo.
      if (!aborted) {
        try {
          const classified = classifyTelegramError(error);
          if (classified?.hint) {
            detail = `${detail}\n\n💡 ${classified.hint}`.slice(0, 400);
          }
        } catch {
          // classify fail to existing detail hi rakh do
        }
      }
      await sendTelegramLoginMessage(flow, section(
        aborted ? '✖️ Telegram Login Cancel' : '❌ Telegram Login Fail',
        [
          esc(aborted
            ? 'Login flow band kar diya gaya hai. Partial session save nahi hui.'
            : detail),
          ``,
          sub('Settings → Add Telegram Account se dobara try kar sakte ho.'),
        ].join('\n')
      ), settingsRows()).catch(() => {});
    }
    if (!aborted) console.warn('[FreshBot] Telegram account login fail:', shortTelegramLoginError(error));
  } finally {
    finishTelegramLoginFlow(flow);
  }
}

async function startTelegramLoginFlow(ctx) {
  if (!(await requirePrivateTelegramChat(ctx, 'Add Telegram Account'))) return;
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('⏳ Batch chal raha hai — pehle STOP karo, phir Telegram account add karo.', { show_alert: true }).catch(() => {});
    return;
  }
  if (telegramLoginFlow) {
    await ctx.answerCbQuery(`⏳ Login pehle se chal raha hai: ${telegramLoginStageLabel(telegramLoginFlow.stage)}`, { show_alert: true }).catch(() => {});
    await editOrSend(ctx, telegramAccountCard(), telegramLoginRows());
    return;
  }
  const status = telegramProviderStatus();
  if (status.loginInProgress) {
    // Stuck lock — purana failed/interrupted login lock reset karke naya
    // login start karo, na ki block karo. Spare account add hamesha chale.
    try { await telegramOtp.forceClearTelegramLoginLock?.(); } catch {}
    await ctx.answerCbQuery('🔄 Purani login lock reset karke naya login shuru kar raha hoon…', { show_alert: true }).catch(() => {});
  }

  const flow = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    ownerId: String(ctx.from.id),
    chatId: ctx.chat.id,
    stage: 'starting',
    startedAt: Date.now(),
    cancelled: false,
    cancelReason: '',
    done: false,
    deleteWarned: false,
    apiId: '',
    apiHash: '',
    phone: '',
    resolveInput: null,
    rejectInput: null,
    timer: null,
  };
  telegramLoginFlow = flow;
  await ctx.answerCbQuery('👤 Telegram login shuru…').catch(() => {});
  await editOrSend(ctx, section('👤 Add Telegram Account', [
    field('Saved session', status.sessionPresent ? '⚠️ replace hoga' : '— koi nahi'),
    field('Kahan', 'is private chat me'),
    ``,
    '<b>Next:</b> har prompt par value bhejo — rokne ke liye Cancel.',
    sub('Session chat me kabhi nahi dikhegi; main account mat use karo.'),
  ].filter(Boolean).join('\n')), telegramLoginRows());
  runTelegramLoginFlow(flow).catch((e) => console.error('[FreshBot] telegram login runner:', e?.stack || e?.message || e));
}

const editOrSend = async (ctx, text, rows) => {
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
};

async function showSettings(ctx) {
  if (!(await gate(ctx))) return;
  if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
}
bot.action('ap_settings', showSettings);

async function showDiag(ctx) {
  if (!(await gate(ctx))) return;
  if (ctx.callbackQuery) await ctx.answerCbQuery('🩺 Checking…').catch(() => {});
  await editOrSend(ctx, '🩺 Check kar raha hoon… (pool test me ~15s lag sakta hai)', [[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]);
  const text = await diagCard();
  await editOrSend(ctx, text, [[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]);
}
bot.action('ap_diag', showDiag);

async function showSources(ctx) {
  if (!(await gate(ctx))) return;
  if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
  const { text, rows } = sourcesCard();
  await editOrSend(ctx, text, rows);
}
bot.action('ap_sources', showSources);

bot.action(/^ap_sources_p(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const { text, rows } = sourcesCard(Number(ctx.match[1]));
  await editOrSend(ctx, text, rows);
});

// Source detail — regex har naye source id tak match karega
bot.action(/^ap_src_(?!add$)([a-f0-9-]{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const { text, rows } = sourceDetailCard(ctx.match[1]);
  await editOrSend(ctx, text, rows);
});

async function blockSourceChangeWhileRunning(ctx) {
  if (!isAutopilotRunning()) return false;
  await ctx.answerCbQuery(
    '⏳ Batch chal raha hai — pehle STOP karein. Beech me Firebase badalna OTP ko galat DB par bhej dega.',
    { show_alert: true }
  ).catch(() => {});
  return true;
}

bot.action(/^ap_src_use_([a-f0-9-]{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  if (await blockSourceChangeWhileRunning(ctx)) return;
  const r = sources.setActiveSource(ctx.match[1]);
  await ctx.answerCbQuery(
    r.ok ? '⭐ First-try set — saare Firebase ACTIVE hi rahenge.' : `❌ ${r.error}`,
    !r.ok && { show_alert: true }
  ).catch(() => {});
  const { text, rows } = r.ok ? sourcesCard(sourcePageFor(ctx.match[1])) : sourceDetailCard(ctx.match[1]);
  await editOrSend(ctx, text, rows);
});

// Purane keyboards me Disable button ho sakta hai. Naye rule me ye kabhi
// source ko off nahi karega — hatana ho to sirf Delete.
bot.action(/^ap_src_toggle_([a-f0-9-]{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = sources.toggleSource(ctx.match[1]);
  await ctx.answerCbQuery(
    r.ok ? '✅ Ye Firebase hamesha ACTIVE rahega — hatana ho to Delete karein.' : `❌ ${r.error}`,
    { show_alert: true }
  ).catch(() => {});
  const { text, rows } = sourceDetailCard(ctx.match[1]);
  await editOrSend(ctx, text, rows);
});

bot.action(/^ap_src_verify_(.{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery('🧪 Testing…').catch(() => {});
  const id = ctx.match[1];
  const r = await sources.verifySource(id);
  const s = sources.getSource(id);
  const name = s ? esc(s.name) : id;
  const text = r.ok
    ? section('🧪 Verify — OK', [
        `<b>${name}</b>: reachable in ${r.ms}ms.`,
        r.topKeys?.length ? `Top keys: <code>${esc(r.topKeys.join(', '))}</code>` : 'Root khali hai.',
      ].join('\n'))
    : section('🧪 Verify — FAILED', [
        `<b>${name}</b>: ${esc(r.error)}`,
        sub('URL/auth/rules check karein.'),
      ].join('\n'));
  await editOrSend(ctx, text, [
    [{ text: '↩️ Source', callback_data: `ap_src_${id}` }],
  ]);
});

bot.action(/^ap_src_del_(.{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  if (await blockSourceChangeWhileRunning(ctx)) return;
  const r = sources.removeSource(ctx.match[1]);
  await ctx.answerCbQuery(r.ok ? '🗑 Delete ho gaya.' : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  sources.applyActiveSource();
  const { text, rows } = sourcesCard(sourcePageFor(sources.getActiveSource()?.id));
  await editOrSend(ctx, text, rows);
});

// ➕ Add Firebase — ek ya bahut saare URLs ek hi message me.
// Har add hote hi ACTIVE ho jayega aur Delete tak ACTIVE rahega.
bot.action('ap_src_add', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (await blockSourceChangeWhileRunning(ctx)) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'add_source' });
  await editOrSend(ctx, section('➕ Add Firebase — Bulk Bhi Chalega', [
    `Ab <b>ek ya bahut saare Firebase URL ek saath bhejo</b> — har line me ek,`,
    `ya comma se alag karke:`,
    `<code>https://one-default-rtdb.firebaseio.com/</code>`,
    `<code>https://two-default-rtdb.firebaseio.com/</code>`,
    `<code>https://three-default-rtdb.firebaseio.com/</code>`,
    ``,
    `Kisi URL ko auth lage to usi line par pipe ke saath:`,
    `<code>&lt;url&gt; | &lt;DB_AUTH_secret&gt;</code>`,
    ``,
    `✅ Add hote hi <b>saare ACTIVE</b> ho jayenge aur Delete tak ACTIVE rahenge.`,
    `📦 Ek message me <b>${sources.MAX_BULK_FIREBASE_SOURCES}</b> tak URLs. Duplicate khud skip.`,
    sub('Ye list cloud vault me bhi save hoti hai — Render restart/redeploy par gayab nahi hogi. Cancel ke liye /start dabao.'),
  ].join('\n')), [[{ text: '↩️ Cancel', callback_data: 'ap_sources', style: 'primary' }]]);
});

// ⬇️ Download TXT — saare ACTIVE Firebase URLs ek .txt file me.
// Auth wali line pipe format me likhi jati hai, taaki wahi file wapas
// Upload TXT se daalne par auth bhi wapas aa jaye. File sirf owner ko
// uske private chat me milti hai; secrets chat text me kabhi nahi likhe jate.
bot.action('ap_src_download', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const list = sources.listSources();
  if (!list.length) {
    await ctx.answerCbQuery('Koi Firebase add nahi hai.', { show_alert: true }).catch(() => {});
    return;
  }
  const txt = list.map((s) => (s.auth ? `${s.url} | ${s.auth}` : s.url)).join('\n') + '\n';
  const r = await sendSessionFile(ctx.chat.id, {
    jsonText: txt,
    filename: 'firebase-sources.txt',
    caption: `🔥 Firebase Sources — ${list.length} ACTIVE`,
  });
  if (!r.ok) await ctx.reply('⚠️ TXT file nahi bhej paya — dobara try karein.').catch(() => {});
});

// ⬆️ Upload TXT — TXT file bhejo ya URLs chat me type karo, dono chalega.
// Dono raaste ek hi pending action ('add_source') par aate hain, isliye
// file wala raasta document handler me aur manual text wala raasta text
// handler me same bulk-add flow se guzarta hai.
bot.action('ap_src_upload', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (await blockSourceChangeWhileRunning(ctx)) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'add_source' });
  await editOrSend(ctx, section('⬆️ Upload TXT Firebase', [
    `<b>TXT file bhejo</b> ya <b>URLs yahan chat me type karo</b> — dono se add ho jayega:`,
    ``,
    `• <b>TXT file:</b> har line pe ek Firebase URL — <code>https://xyz-default-rtdb.firebaseio.com/</code>`,
    `• <b>Chat me:</b> ek ya bahut saare URLs ek saath type karo`,
    `• Auth lage to usi line par pipe ke saath: <code>&lt;url&gt; | &lt;secret&gt;</code>`,
    ``,
    `✅ Add hote hi <b>saare ACTIVE</b> ho jayenge. Duplicate khud skip.`,
    sub('Cancel ke liye /start dabao.'),
  ].join('\n')), [[{ text: '↩️ Cancel', callback_data: 'ap_sources', style: 'primary' }]]);
});

// ---------------------------------------------------------------------------
// 🔀 Proxy handlers — add (text input) / toggle / delete / rotation on-off
// ---------------------------------------------------------------------------
async function showProxies(ctx) {
  if (!(await gate(ctx))) return;
  if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
  // 🌍 World Bot mode: proxy pool ka concept nahi — sirf saaf jawab.
  if (bs.getSetting('accountEngine') === 'worldbot') {
    await editOrSend(ctx, section('🌍 World Bot ON', [
      '› Login, OTP aur account banane ka kaam Swiggy World Bot ke andar hota hai.',
      '',
      sub('Engine badalna ho to Settings → 🌍 Account engine.'),
    ].join('\n')), [[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]);
    return;
  }
  const { text, rows } = proxiesCard();
  await editOrSend(ctx, text, rows);
}
bot.action('ap_proxies', showProxies);

bot.action(/^ap_px_(?!add$|rot$|free$|autotoggle$)([a-f0-9-]{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const { text, rows } = proxyDetailCard(ctx.match[1]);
  await editOrSend(ctx, text, rows);
});

bot.action(/^ap_px_toggle_([a-f0-9-]{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = proxyPool.toggleProxy(ctx.match[1]);
  await ctx.answerCbQuery(r.ok ? (r.enabled ? '▫️ Enabled' : '🚫 Disabled') : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  const { text, rows } = proxiesCard();
  await editOrSend(ctx, text, rows);
});

bot.action(/^ap_px_del_([a-f0-9-]{1,10})$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = proxyPool.removeProxy(ctx.match[1]);
  await ctx.answerCbQuery(r.ok ? '🗑 Delete ho gaya.' : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  const { text, rows } = proxiesCard();
  await editOrSend(ctx, text, rows);
});

bot.action('ap_px_rot', async (ctx) => {
  if (!(await gate(ctx))) return;
  const cur = proxyPool.proxySummary().enabled;
  const r = proxyPool.setPoolEnabled(!cur);
  await ctx.answerCbQuery(r.ok ? (r.enabled ? '▶️ Rotation ON' : '⏸ Rotation OFF') : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  const { text, rows } = proxiesCard();
  await editOrSend(ctx, text, rows);
});

// 🌐 Free Proxies Lao — kai public lists se la kar pehle generic HTTPS,
// phir seedha Swiggy par test. Clean pehle; WAF-challenged lekin reachable
// proxies bhi fallback tier me pool me rehti hain (token solve se chalti hain).
bot.action('ap_px_free', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery('🌐 Free proxies dhoondh raha hoon…').catch(() => {});
  const backRows = [[{ text: '↩️ Proxies', callback_data: 'ap_proxies', style: 'primary' }]];
  await editOrSend(ctx, section('🌐 Free Proxies La Raha Hoon', [
    '› Kai public free lists se candidates la raha hoon…',
    '› Har ek ko pehle HTTPS, phir <b>seedha Swiggy par test</b> kar raha hoon…',
    '',
    sub('Zinda proxies kam milen to 1–2 minute lag sakte hain. Progress yahi card par dikhega.'),
  ].join('\n')), backRows);
  let finished = false;
  let lastProgressAt = 0;
  let progressPromise = Promise.resolve();
  try {
    const r = await proxyPool.refreshFreeProxies({
      want: 30,
      onProgress: ({ checked = 0, clean = 0, challenged = 0, total = 0 } = {}) => {
        const now = Date.now();
        if (finished || now - lastProgressAt < 10_000) return;
        lastProgressAt = now;
        progressPromise = editOrSend(ctx, section('🌐 Free Proxies Test Ho Rahi Hain', [
          `🧪 Parkhin: <b>${checked}${total ? `/${total}` : ''}</b>`,
          `✅ Clean mili: <b>${clean}</b>`,
          `🛡 Swiggy-reachable (WAF challenge): <b>${challenged}</b>`,
          '',
          sub('Clean 30 milte hi ruk jaunga; warna deadline tak best fallback bhi jama karunga.'),
        ].join('\n')), backRows).catch(() => {});
      },
    });
    finished = true;
    await progressPromise.catch(() => {});
    const ps = proxyPool.proxySummary();
    const reasons = (r?.stats?.reasons || []).slice(0, 3)
      .map((x) => `${x.reason}×${x.count}`).join(', ');
    await editOrSend(ctx, section('🌐 Free Proxies — Result', [
      r?.added
        ? `✅ <b>${r.added} proxies</b> pool me daal di — ${r.keptClean || 0} clean + ${r.keptChallenged || 0} 🛡 WAF-ready.`
        : `⚠️ Is baar koi bhi proxy Swiggy tak nahi pohanchi. Thodi der baad phir dabana — free proxies aati-jaati rehti hain.`,
      `📥 Sources: <b>${r?.sourcesOk || 0}/${r?.sourcesTotal || 0}</b> · candidates: <b>${r?.candidates || 0}</b> · parkhin: <b>${r?.checked || 0}</b>`,
      `🔀 Pool ab: <b>${ps.enabledCount}/${ps.total} ON</b> (${ps.autoCount} auto) — ${esc(ps.rotation)}`,
      reasons ? sub(`Dead ki top wajuhat: ${esc(reasons)}`) : '',
      '',
      sub('Clean proxies pehle use hongi; 🛡 wali par browser WAF token solve hoga. Mari hui auto proxies agle refresh par khud nikal jayengi.'),
    ].filter(Boolean).join('\n')), backRows);
  } catch (e) {
    finished = true;
    await progressPromise.catch(() => {});
    await editOrSend(ctx, section('🌐 Free Proxies — Fail', [
      `❌ <code>${esc(String(e?.message || e).slice(0, 200))}</code>`,
      sub('Kuch list sources down ho sakte hain — thodi der baad phir try karo, ya apni proxy ➕ se add kar do.'),
    ].join('\n')), backRows);
  }
});

// 🌐 Auto-fetch on/off (batch-start par khud laana)
bot.action('ap_px_autotoggle', async (ctx) => {
  if (!(await gate(ctx))) return;
  const cur = proxyPool.proxySummary().autoFree;
  const r = proxyPool.setAutoFree(!cur);
  await ctx.answerCbQuery(r.autoFree ? '🌐 Free auto-fetch ON' : '🌐 Free auto-fetch OFF').catch(() => {});
  const { text, rows } = proxiesCard();
  await editOrSend(ctx, text, rows);
});

// ➕ Add Proxy — bot proxy string text me maangta hai
bot.action('ap_px_add', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'add_proxy' });
  await editOrSend(ctx, section('➕ Add Proxy', [
    `Ab <b>proxy bhejo</b>. Formats:`,
    `<code>host:port</code>`,
    `<code>http://user:pass@host:port</code>`,
    `<code>socks5://host:port</code>`,
    ``,
    `Ek saath bahut saare bhejne ho to line me (comma):`,
    `<code>host1:port1, host2:port2</code>`,
    ``,
    sub('Add hote hi rotation ON — bot turant nayi IP se traffic bhejega.'),
  ].join('\n')), [[{ text: '↩️ Cancel', callback_data: 'ap_proxies', style: 'primary' }]]);
});

// ===== 🛡️ NOCAPTCHAAI KEY — Gold Drop security check auto-solve =====
// NoCaptchaAI key ka live balance/status — key set karte hi confirm.
async function nocapBalanceLine(key) {
  try {
    const res = await fetch(`https://api.nocaptchaai.com/balance?apiKey=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (String(data?.status || '').toLowerCase() !== 'ok') {
      return { ok: false, text: String(data?.error || data?.msg || `HTTP ${res.status}`).slice(0, 120) };
    }
    const plan = data.plan || {};
    const extra = plan.dailyLimit ? ` · aaj ${plan.dailyLimitUsed}/${plan.dailyLimit} used` : '';
    return { ok: true, text: `balance $${data.balance}${extra}` };
  } catch (error) {
    return { ok: null, text: String(error?.message || error).slice(0, 120) };
  }
}

bot.action('ap_nocap_key', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'nocap_api_key' });
  await editOrSend(ctx, section('🛡️ NoCaptchaAI Key', [
    `Abhi: <b>${esc(bs.fmtSetting('nocapApiKey'))}</b>`,
    ``,
    'Ye key Gold Drop ka <b>security check (Cloudflare Turnstile)</b> auto-solve karti hai — "1 min wait, retry" wala phase nahi aata.',
    'Key yahan se lo: nocaptchaai.com → sign up → API key (<code>nocap_...</code> se shuru).',
    ``,
    'Ab <b>nayi key bhejo</b> (<code>nocap_...</code>):',
    '• <code>off</code> = auto-solve band',
    '• <code>default</code> = built-in key par wapas',
    ``,
    sub('Key wala message bot turant delete kar dega (secret). Balance check karke confirm hoga ki key kaam kar rahi hai.'),
  ].join('\n')), [[{ text: '↩️ Cancel', callback_data: 'ap_settings', style: 'primary' }]]);
});

// ===== 🧙‍♂️ QUICK SETUP WIZARD — ek tap me saara setup =====
//   1) Account engine: Chromium vs Swiggy World Bot
//   2) Number + OTP: hamesha Firebase pool
//   3) Proxy: with or without (agar with to URL paste karo)
//   4) Confirm: saara setup dikhao → Start / Cancel

function setupWizardCard(st) {
  const c = st.choices || {};
  const engineLabel = c.accountEngine === 'worldbot' ? '🌍 Swiggy World Bot' : '🧩 Chromium (Direct API)';
  const proxyLabel = c.proxy === 'yes' ? '✅ With Proxy' : '❌ Without Proxy (Direct)';
  const proxyDetail = c.proxyUrl ? ` · <code>${esc(c.proxyUrl.replace(/\/\/[^@]*@/, '//***:***@'))}</code>` : '';

  const lines = [
    '🧙‍♂️ <b>Quick Setup — sab kuch ek saath</b>',
    '',
    `1️⃣ Account Engine: <b>${engineLabel}</b>`,
    `2️⃣ Number + OTP: <b>🔥 Firebase pool</b>`,
    `3️⃣ Proxy: <b>${proxyLabel}</b>${proxyDetail}`,
    '',
  ];

  const rows = [];
  const stage = st.stage;

  if (stage === 'engine') {
    lines.push('Kaunsa Swiggy account engine chahiye?');
    rows.push([
      { text: '🧩 Chromium (Direct API)', callback_data: 'ap_setup_engine_direct', style: 'success' },
      { text: '🌍 Swiggy World Bot', callback_data: 'ap_setup_engine_worldbot', style: 'primary' },
    ]);
  } else if (stage === 'proxy_choice') {
    lines.push('Proxy use karna hai?');
    rows.push([
      { text: '✅ Haan — apna proxy URL paanga', callback_data: 'ap_setup_proxy_yes', style: 'success' },
      { text: '❌ Nahi — direct (bina proxy)', callback_data: 'ap_setup_proxy_no', style: 'primary' },
    ]);
  } else if (stage === 'confirm') {
    lines.push('Sab set hai. Start dabao taaki batch shuru ho, ya Cancel karke wapas jao.');
    rows.push([
      { text: '🚀 START BATCH', callback_data: 'ap_setup_confirm_start', style: 'success' },
      { text: '❌ Cancel', callback_data: 'ap_setup_confirm_cancel', style: 'danger' },
    ]);
  }

  rows.push([{ text: '↩️ Back', callback_data: 'ap_settings', style: 'primary' }]);

  return { text: lines.join('\n'), rows };
}

// Start wizard
bot.action('ap_setup_wizard', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'setup_wizard', stage: 'engine', choices: {} });
  const card = setupWizardCard(pending.get(String(ctx.from.id)));
  await editOrSend(ctx, card.text, card.rows);
});

// Engine choice
bot.action('ap_setup_engine_direct', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const st = pending.get(String(ctx.from.id));
  if (!st || st.action !== 'setup_wizard') return;
  st.choices.accountEngine = 'direct';
  st.stage = 'proxy_choice';
  pending.set(String(ctx.from.id), st);
  const card = setupWizardCard(st);
  await editOrSend(ctx, card.text, card.rows);
});

bot.action('ap_setup_engine_worldbot', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const st = pending.get(String(ctx.from.id));
  if (!st || st.action !== 'setup_wizard') return;
  st.choices.accountEngine = 'worldbot';
  st.stage = 'proxy_choice';
  pending.set(String(ctx.from.id), st);
  const card = setupWizardCard(st);
  await editOrSend(ctx, card.text, card.rows);
});

// Proxy choice — yes -> paste URL
bot.action('ap_setup_proxy_yes', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const st = pending.get(String(ctx.from.id));
  if (!st || st.action !== 'setup_wizard') return;
  st.choices.proxy = 'yes';
  st.stage = 'proxy_paste';
  pending.set(String(ctx.from.id), st);
  await editOrSend(ctx, section('🌐 Proxy Paste', [
    `Ab <b>proxy URL bhejo</b>. Format:`,
    `<code>http://user:pass@host:port</code>`,
    '',
    `Jaise:`,
    `<code>http://myuser:mypass@proxy.example.com:8080</code>`,
    '',
    sub('Add hote hi rotation ON ho jayegi. Cancel se wapas settings par.'),
  ].join('\n')), [[{ text: '❌ Cancel', callback_data: 'ap_setup_confirm_cancel', style: 'danger' }]]);
});

// Proxy choice — no -> skip to confirm
bot.action('ap_setup_proxy_no', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  const st = pending.get(String(ctx.from.id));
  if (!st || st.action !== 'setup_wizard') return;
  st.choices.proxy = 'no';
  st.stage = 'confirm';
  pending.set(String(ctx.from.id), st);
  const card = setupWizardCard(st);
  await editOrSend(ctx, card.text, card.rows);
});

// Confirm — apply settings and start batch
bot.action('ap_setup_confirm_start', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('Pehle se chal raha hai!', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery('🚀 Setup apply kar raha hoon…').catch(() => {});
  const st = pending.get(String(ctx.from.id));
  if (!st || st.action !== 'setup_wizard') return;
  const c = st.choices || {};

  // Apply all settings (number/OTP source hamesha Firebase pool hai)
  try { bs.setSetting('accountEngine', c.accountEngine === 'worldbot' ? 'worldbot' : 'direct'); } catch {}

  // Source preset based on engine
  const sourcePreset = c.accountEngine === 'worldbot' ? 'world' : 'otp_chromium';

  pending.delete(String(ctx.from.id));

  // Launch via existing launchBatch (validates prereqs, starts autopilot)
  await launchBatch(ctx, { source: sourcePreset });
});

// Cancel wizard
bot.action('ap_setup_confirm_cancel', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery('Cancel kar diya.').catch(() => {});
  pending.delete(String(ctx.from.id));
  await editOrSend(ctx, settingsCard(), settingsRows());
});

// 🎯/⏱/🚦 pickers
bot.action('ap_pick_target', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  await editOrSend(ctx, section('🎯 Target — kitne fresh sessions?', [
    `Abhi: <b>${bs.getSetting('target')}</b>`,
    ``,
    sub('Ya koi bhi number likh kar bhejo (1–5000), jaise: 150'),
  ].join('\n')), pickRows('ap_set_target_', TARGET_PRESETS, [[{ text: '✏️ Custom number', callback_data: 'ap_custom_target' }]]));
});

bot.action(/^ap_set_target_(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = bs.setSetting('target', Number(ctx.match[1]));
  await ctx.answerCbQuery(r.ok ? `🎯 Target = ${r.value}` : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
});

bot.action('ap_custom_target', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  pending.set(String(ctx.from.id), { action: 'custom_target' });
  await editOrSend(ctx, section('✏️ Custom Target', [
    `Kitne fresh sessions chahiye? <b>Number likh kar bhejo</b> (1–5000):`,
    `Jaise: <code>150</code>`,
  ].join('\n')), [[{ text: '↩️ Cancel', callback_data: 'ap_settings', style: 'primary' }]]);
});

bot.action('ap_pick_parallel', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  await editOrSend(ctx, section('⚡ Parallel Lanes — ek saath kitne numbers?', [
    `Abhi: <b>${bs.getSetting('concurrency')}</b> lanes`,
    ``,
    sub('Har active lane alag number + alag proxy/IP legi. Jitni usable IPs hongi utni lanes asal me chalengi; proxy na ho to direct sirf 1 lane hogi.'),
  ].join('\n')), pickRows('ap_set_parallel_', PARALLEL_PRESETS));
});

bot.action(/^ap_set_parallel_(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = bs.setSetting('concurrency', Number(ctx.match[1]));
  await ctx.answerCbQuery(r.ok ? `⚡ Parallel = ${r.value} lanes` : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
});

bot.action('ap_pick_time', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  await editOrSend(ctx, section('⏱ Max Time — kitne minute chale?', [
    `Abhi: <b>${bs.getSetting('maxMinutes')}</b> min`,
  ].join('\n')), pickRows('ap_set_time_', TIME_PRESETS));
});

bot.action(/^ap_set_time_(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = bs.setSetting('maxMinutes', Number(ctx.match[1]));
  await ctx.answerCbQuery(r.ok ? `⏱ Max = ${r.value} min` : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
});

bot.action('ap_pick_gap', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  await editOrSend(ctx, section('🚦 Gap — do numbers ke beech kitna rukna?', [
    `Abhi: <b>${bs.fmtSetting('gapMs')}</b>`,
    ``,
    sub('Kam gap = jaldi, zyada gap = Swiggy kam chances dega.'),
  ].join('\n')), pickRows('ap_set_gap_', GAP_PRESETS));
});

bot.action(/^ap_set_gap_(\d+)$/, async (ctx) => {
  if (!(await gate(ctx))) return;
  const r = bs.setSetting('gapMs', Number(ctx.match[1]));
  await ctx.answerCbQuery(r.ok ? `🚦 Gap = ${bs.fmtSetting('gapMs')}` : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
});

// 🔁 NEVER-STOP — owner ka rule: "batch na ruke". ON hone par engine time
// cap, fail-streak, rate-limit flood, WAF/403 storm aur khali pool par batch
// khatam nahi karta; sirf TARGET ya manual STOP end karte hain.
bot.action('ap_toggle_neverstop', async (ctx) => {
  if (!(await gate(ctx))) return;
  const cur = bs.getSetting('autoContinue');
  const r = bs.setSetting('autoContinue', !cur);
  if (r.ok) {
    if (isAutopilotRunning()) {
      // Chalte batch me setting turant apply kar do — restart ki zaroorat nahi.
      try { setAutopilotNeverStop(r.value !== false); } catch {}
    }
  }
  await ctx.answerCbQuery(r.ok
    ? (r.value ? '🔁 Never-stop ON — batch ab khud aage badhega' : '🔁 Never-stop OFF — purana safety-stop behaviour')
    : `❌ ${r.error}`, { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
});

// 🌍 ACCOUNT ENGINE — direct API (proxy + WAF solver) ya Swiggy World Bot
// (@SwiggyByWorldBot ke buttons click; koi proxy nahi). Batch chalte waqt
// badalna allowed nahi — warna aadha batch ek engine par, aadha doosre par.
// 👤 Owner ke do saaf options (Settings me do buttons):
//   🧩 FIREBASE + CHROMIUM      → number/OTP Firebase pool se, account Chromium bridge se
//   🌍 FIREBASE + SWIGGY WORLD  → number/OTP Firebase pool se, account World Bot se
// Engine badalne par number-source ko chhedte nahi — Firebase pool hi rehta hai.
async function applyAccountEngineChoice(ctx, next) {
  if (!(await gate(ctx))) return;
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('⏳ Batch chal raha hai — pehle STOP karo, phir engine badlo.', { show_alert: true }).catch(() => {});
    return;
  }
  const want = next === 'worldbot' ? 'worldbot' : 'direct';
  const already = bs.getSetting('accountEngine') === want;
  const r = bs.setSetting('accountEngine', want);
  if (!r.ok) {
    await ctx.answerCbQuery(`❌ ${r.error}`, { show_alert: true }).catch(() => {});
    return;
  }
  let note = want === 'worldbot'
    ? '🌍 FIREBASE + SWIGGY WORLD ON — number/OTP Firebase pool se, account @' + worldBot.worldBotUsername() + ' ke buttons se.'
    : '🧩 FIREBASE + CHROMIUM ON — number/OTP Firebase pool se, account is bot ke apne Swiggy bridge (Chromium) se.';
  if (already) note = `${note} (pehle se yahi chalu hai)`;
  if (want === 'worldbot') {
    let st = {};
    try { st = await telegramOtp.telegramUserClientStatus(); } catch {}
    if (!st.configured) {
      note = '⚠️ Swiggy World ke liye spare Telegram account chahiye — Settings → Add Telegram Account karo. (Abhi ke liye 🧩 FIREBASE + CHROMIUM chalega.)';
    }
  }
  await ctx.answerCbQuery(note, { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
}

bot.action('ap_engine_chromium', async (ctx) => {
  await ctx.answerCbQuery('🧩 Firebase + Chromium').catch(() => {});
  await applyAccountEngineChoice(ctx, 'direct');
});

bot.action('ap_engine_worldbot', async (ctx) => {
  await ctx.answerCbQuery('🌍 Firebase + Swiggy World').catch(() => {});
  await applyAccountEngineChoice(ctx, 'worldbot');
});

// Purana button (kisi purane message me pada ho to bhi kaam kare): flip.
bot.action('ap_toggle_engine', async (ctx) => {
  const cur = (() => { try { return bs.getSetting('accountEngine') === 'worldbot' ? 'worldbot' : 'direct'; } catch { return 'direct'; } })();
  await applyAccountEngineChoice(ctx, cur === 'worldbot' ? 'direct' : 'worldbot');
});

// 🔎 World Bot screen check — bot ke latest buttons/text dikhata hai, taaki
// flow kahan atka ye turant pata chale (bina batch start kiye).
async function worldProbeCard() {
  const cfg = worldBot.worldBotConfig();
  const probe = await worldBot.probeWorldBot({ limit: 4, config: cfg });
  if (!probe.ok) {
    return section('🌍 World Bot — Check Fail', [
      `🤖 Bot: <code>@${esc(cfg.username)}</code>`,
      `❌ <code>${esc(String(probe.reason || 'unknown').slice(0, 220))}</code>`,
      '',
      sub('Spare Telegram account configured hona chahiye (Settings → 👤 Add Telegram Account). Session sirf ek jagah chale — doosri copy band rakho.'),
    ].join('\n'));
  }
  const lines = [
    `🤖 <b>Bot:</b> <code>@${esc(cfg.username)}</code> · engine: <b>${esc(bs.fmtSetting('accountEngine'))}</b>`,
    '',
  ];
  for (const screen of probe.screens.slice(0, 3)) {
    lines.push(`› <i>${esc(screen.text || '(text nahi)')}</i>`);
    if (screen.buttons.length) lines.push(`   ⌨️ ${screen.buttons.map((b) => mono(esc(String(b).slice(0, 28)))).join(' · ')}`);
    lines.push('');
  }
  // Batch ke andar bot ne jo screens dikhayi (phase ke saath) — isse pata
  // chalta hai bot kis step par kya keh raha hai (create/delete/logout/JSON).
  const status = worldBot.getWorldBotStatus();
  const recent = Array.isArray(status.recentScreens) ? status.recentScreens.slice(0, 5) : [];
  if (recent.length) {
    // 5 screens card ko lamba karti thi — ab collapsible block me (kholne par
    // poora detail, band hone par card saaf).
    const stepLines = [];
    for (const step of recent) {
      const when = stamp(step.at ? new Date(step.at) : new Date());
      stepLines.push(`› <code>${esc(String(step.phase || '').slice(0, 22))}</code> ${esc(when)} — <i>${esc(String(step.text || '(text nahi)').slice(0, 140))}</i>`);
      if (step.buttons?.length) stepLines.push(`   ⌨️ ${step.buttons.slice(0, 6).map((b) => mono(esc(String(b).slice(0, 24)))).join(' · ')}`);
    }
    lines.push(details(stepLines, { title: `📜 Batch ke andar ke ${recent.length} steps` }), '');
  }
  if (status.lastError) lines.push(`⚠️ Last error: <code>${esc(String(status.lastError).slice(0, 160))}</code>`, '');
  lines.push(sub('Ye wahi screen hai jis par batch click karega. Buttons na dikhein to bot me /start bhej kar dobara check karo.'));
  return sectionStamp('🌍 World Bot — Live Screen', lines.join('\n'), new Date());
}

bot.action('ap_world_probe', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery('🔎 World Bot screen dekh raha hoon…').catch(() => {});
  await editOrSend(ctx, await worldProbeCard(), [[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]);
});

// ---------------------------------------------------------------------------
// 📦 SHOP BOT STOCK — har fresh JSON @its_shop_bot ke stock me
// Owner ka rule: 10 poore hone par wahi 10 JSON files (zip NAHI) bhejo,
// minimum 10 aur maximum bhi 10. Shop bot unhe Swiggy/Twing product me daalta
// hai. Ye screen queue/status dikhati hai aur "abhi bhejo" ka option deti hai.
// ---------------------------------------------------------------------------
function shopStockCard() {
  const st = shopStock.shopStockStatus();
  const when = st.lastSentAt ? new Date(st.lastSentAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '';
  return section('📦 Shop Bot Stock', [
    `${st.enabled ? '✅' : '🚫'} Bot: <code>@${esc(st.username)}</code> · batch <b>${st.batchSize}</b> JSON files`,
    `› Queue: <b>${st.pending}/${st.batchSize}</b>${st.needed ? ` — ${st.needed} aur aate hi apne aap chala jayega` : ' — bhejne wala hai'}`,
    `› Ab tak bheje: <b>${st.sent}</b>${when ? ` · last batch ${esc(when)}` : ''}`,
    st.lastError ? `⚠️ Last error: <code>${esc(st.lastError)}</code>` : '',
    '',
    sub('Har fresh Swiggy session ka JSON yahin queue hota hai. Bhejte waqt ZIP nahi hota — ek-ek .json file hi jaati hai, taaki shop bot use seedha stock me daal de.'),
  ].filter(Boolean).join('\n'));
}

function shopStockRows() {
  const st = shopStock.shopStockStatus();
  return [
    [{ text: st.pending ? `📤 Abhi Bhejo (${st.pending})` : '📤 Abhi Bhejo (queue khali)', callback_data: 'ap_shop_flush', style: 'success' }],
    [{ text: '⚙️ Settings', callback_data: 'ap_settings', style: 'primary' }],
  ];
}

async function showShopStock(ctx) {
  const text = shopStockCard();
  const rows = shopStockRows();
  await ctx.editMessageText(text, kb(rows))
    .catch(async () => { await ctx.reply(text, kb(rows)).catch(() => {}); });
}

bot.command(['shopstock', 'shopbot', 'stock'], async (ctx) => {
  if (!hasAccess(ctx.from?.id)) return;
  const text = shopStockCard();
  const rows = shopStockRows();
  await ctx.reply(text, kb(rows)).catch(() => {});
});

bot.action('ap_shop_stock', async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.answerCbQuery().catch(() => {});
  await showShopStock(ctx);
});

bot.action('ap_shop_flush', async (ctx) => {
  if (!(await gate(ctx))) return;
  const st = shopStock.shopStockStatus();
  if (!st.pending) {
    await ctx.answerCbQuery('Queue khali hai — pehle 10 fresh aane do.', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery('📤 Bhej raha hoon…').catch(() => {});
  const res = await shopStock.flushShopStock({ force: true });
  const msg = res.ok
    ? `📤 ${res.sent} JSON files @${st.username} ko bhej di`
    : `⚠️ ${res.sent || 0} gaye, baaki queue me safe: ${res.error || res.kind || 'fail'}`;
  await ctx.answerCbQuery(msg.slice(0, 190), { show_alert: !res.ok }).catch(() => {});
  await showShopStock(ctx);
});

bot.command('world', async (ctx) => {
  if (!hasAccess(ctx.from?.id)) return;
  const wait = await ctx.reply('🌍 World Bot se baat kar raha hoon…').catch(() => null);
  const text = await worldProbeCard();
  const rows = [[{ text: '⚙️ Settings', callback_data: 'ap_settings', style: 'primary' }]];
  if (wait) {
    await ctx.telegram.editMessageText(ctx.chat.id, wait.message_id, undefined, text, kb(rows)).catch(async () => {
      await ctx.reply(text, kb(rows)).catch(() => {});
    });
  } else {
    await ctx.reply(text, kb(rows)).catch(() => {});
  }
});

bot.action('ap_toggle_offline', async (ctx) => {
  if (!(await gate(ctx))) return;
  const cur = bs.getSetting('allowOffline');
  const r = bs.setSetting('allowOffline', !cur);
  await ctx.answerCbQuery(r.ok ? `📴 Offline = ${r.value ? 'ON' : 'OFF'}` : `❌ ${r.error}`, !r.ok && { show_alert: true }).catch(() => {});
  await editOrSend(ctx, settingsCard(), settingsRows());
});

// ---------------------------------------------------------------------------
// 📨 Telegram spare-account settings — login/remove
// ---------------------------------------------------------------------------
bot.action('ap_telegram_api_settings', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!(await requirePrivateTelegramChat(ctx, 'Telegram API settings'))) return;
  await ctx.answerCbQuery().catch(() => {});
  const status = telegramProviderStatus();
  await editOrSend(ctx, telegramApiCredentialsCard(), [
    [{ text: '🔁 Reset / Replace API ID & Hash', callback_data: 'ap_telegram_api_reset', style: 'primary' }],
    [{ text: status.sessionPresent ? '👤 Login / Reauthorize Account' : '👤 Add Telegram Account', callback_data: 'ap_telegram_login_start', style: 'success' }],
    [{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }],
  ]);
});

bot.action('ap_telegram_api_reset', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!(await requirePrivateTelegramChat(ctx, 'Telegram API reset'))) return;
  if (goldDropRunning || isAutopilotRunning()) {
    await ctx.answerCbQuery('⏳ Pehle active run ko stop/finish karein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (telegramLoginFlow || telegramProviderStatus().loginInProgress) {
    await ctx.answerCbQuery('⏳ Telegram login chal raha hai — reset se pehle complete/cancel karein.', { show_alert: true }).catch(() => {});
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  const status = telegramProviderStatus();
  await editOrSend(ctx, section('🔁 Replace Telegram API ID / Hash?', [
    field('API ID', status.apiIdPresent ? 'saved' : 'not set'),
    field('API hash', status.apiHashPresent ? 'saved (hidden)' : 'not set'),
    field('Telegram session', status.sessionPresent ? 'will be kept' : 'not set'),
    ``,
    'Reset will remove the saved API credentials and clear them from this running process.',
    'After that, Add Telegram Account will ask for your own API ID and hash again.',
    ``,
    sub('If TELEGRAM_API_ID / TELEGRAM_API_HASH are set in the hosting dashboard or .env, remove them there too; environment values can return after restart.'),
  ].join('\n')), [
    [{ text: '🧹 Remove credentials', callback_data: 'ap_telegram_api_reset_confirm', style: 'danger' }],
    [{ text: '↩️ Keep credentials', callback_data: 'ap_telegram_api_settings', style: 'primary' }],
  ]);
});

bot.action('ap_telegram_api_reset_confirm', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!(await requirePrivateTelegramChat(ctx, 'Telegram API reset'))) return;
  if (goldDropRunning || isAutopilotRunning()) {
    await ctx.answerCbQuery('⏳ Pehle active run ko stop/finish karein.', { show_alert: true }).catch(() => {});
    return;
  }
  if (telegramLoginFlow || telegramProviderStatus().loginInProgress) {
    await ctx.answerCbQuery('⏳ Telegram login chal raha hai — reset se pehle complete/cancel karein.', { show_alert: true }).catch(() => {});
    return;
  }
  try {
    const result = await telegramOtp.clearTelegramApiCredentials();
    await ctx.answerCbQuery('🔑 API credentials reset ho gaye.').catch(() => {});
    await editOrSend(ctx, section('✅ Telegram API Credentials Reset', [
      field('Saved file', result.removedFile ? 'deleted' : 'not present'),
      field('Current process', result.removedEnv ? 'credential env values cleared' : 'no credential env values'),
      field('Telegram session', telegramProviderStatus().sessionPresent ? 'retained' : 'not set'),
      result.envCredentialsMayReturnAfterRestart
        ? '⚠️ Host environment / .env se API keys restart par wapas aa sakti hain — wahan se bhi remove karein.'
        : '',
      ``,
      sub('Next: Add Telegram Account / Login dabao. Private setup chat me new API ID aur hash maange jayenge; hash display nahi hoga.'),
    ].filter(Boolean).join('\n')), [
      [{ text: '👤 Add / Login Telegram Account', callback_data: 'ap_telegram_login_start', style: 'success' }],
      [{ text: '🔑 API Settings', callback_data: 'ap_telegram_api_settings', style: 'primary' }],
      [{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }],
    ]);
  } catch (error) {
    await ctx.answerCbQuery('❌ API credentials reset fail hua.', { show_alert: true }).catch(() => {});
    await editOrSend(ctx, section('❌ Telegram API Reset Fail', [
      esc(shortTelegramLoginError(error)),
      '',
      sub('Login chal raha ho to pehle complete/cancel karein, phir dobara try karein.'),
    ].join('\n')), [
      [{ text: '🔑 API Settings', callback_data: 'ap_telegram_api_settings', style: 'primary' }],
      [{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }],
    ]);
  }
});

bot.action('ap_telegram_account', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!(await requirePrivateTelegramChat(ctx, 'Add Telegram Account'))) return;
  const status = telegramProviderStatus();
  if (telegramLoginFlow || status.loginInProgress) {
    await ctx.answerCbQuery('⏳ Telegram login pehle se chal raha hai.').catch(() => {});
    await editOrSend(ctx, telegramAccountCard(), telegramLoginRows());
    return;
  }
  if (status.sessionPresent) {
    await ctx.answerCbQuery('👤 Telegram account saved hai.').catch(() => {});
    await editOrSend(ctx, telegramAccountCard(), [
      [{ text: status.apiIdPresent && status.apiHashPresent ? '🔁 Dusra Account Login' : '🔑 API setup + Login', callback_data: 'ap_telegram_login_start', style: 'success' }],
      [{ text: '🔑 Replace API ID / Hash', callback_data: 'ap_telegram_api_reset', style: 'primary' }],
      [
        { text: '🗑 Remove', callback_data: 'ap_remove_telegram', style: 'danger' },
        { text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' },
      ],
    ]);
    return;
  }
  await startTelegramLoginFlow(ctx);
});

bot.action('ap_telegram_login_start', async (ctx) => {
  if (!(await gate(ctx))) return;
  await startTelegramLoginFlow(ctx);
});

// 📱 Telegram login — pre-selected number choice buttons.
// "✅ Isi number se login" → built-in spare number se seedha login.
// "📱 Change Number" → apna spare number type karne ka prompt aayega.
async function resolveTelegramLoginPhoneChoice(ctx, token) {
  const flow = telegramLoginFlow;
  if (!flow || flow.ownerId !== String(ctx.from?.id)) {
    await ctx.answerCbQuery('Koi Telegram login flow chal nahi raha.', { show_alert: true }).catch(() => {});
    return;
  }
  if (flow.stage !== 'phone_choice' || !flow.resolveInput) {
    await ctx.answerCbQuery('Abhi number-choice step nahi hai.', { show_alert: true }).catch(() => {});
    return;
  }
  const resolve = flow.resolveInput;
  clearTelegramLoginWait(flow);
  await ctx.answerCbQuery(token === '__default__' ? '✅ Pre-selected number se login…' : '📱 Apna number bhejo').catch(() => {});
  resolve(token);
}

bot.action('ap_tglogin_default', async (ctx) => {
  await resolveTelegramLoginPhoneChoice(ctx, '__default__');
});

bot.action('ap_tglogin_change', async (ctx) => {
  await resolveTelegramLoginPhoneChoice(ctx, '__change__');
});

bot.action('ap_telegram_login_cancel', async (ctx) => {
  if (!(await gate(ctx))) return;
  const flow = telegramLoginFlow;
  if (!flow || flow.ownerId !== String(ctx.from.id)) {
    await ctx.answerCbQuery('Koi Telegram login flow chal nahi raha.').catch(() => {});
    await editOrSend(ctx, settingsCard(), settingsRows());
    return;
  }
  const wasWaiting = Boolean(flow.rejectInput);
  cancelTelegramLoginFlow('cancel');
  await ctx.answerCbQuery(wasWaiting ? '✖️ Telegram login cancel kar diya.' : '✖️ Cancel request bhej di — current step rukte hi flow band hoga.').catch(() => {});
  await editOrSend(ctx, section('✖️ Telegram Login Cancel', [
    `Login flow band ho raha hai. Partial session save nahi hogi.`,
    ``,
    sub('Dobara start karne ke liye Settings → Add Telegram Account dabao.'),
  ].join('\n')), settingsRows());
});

bot.action('ap_remove_telegram', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!(await requirePrivateTelegramChat(ctx, 'Remove Telegram Account'))) return;
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('⏳ Batch chal raha hai — pehle STOP karo.', { show_alert: true }).catch(() => {});
    return;
  }
  if (telegramLoginFlow || telegramProviderStatus().loginInProgress) {
    await ctx.answerCbQuery('⏳ Telegram login chal raha hai — pehle use cancel karo.', { show_alert: true }).catch(() => {});
    await editOrSend(ctx, telegramAccountCard(), telegramLoginRows());
    return;
  }
  await ctx.answerCbQuery().catch(() => {});
  await editOrSend(ctx, section('🗑 Remove Telegram Account?', [
    telegramAccountCard(),
    ``,
    field('Effect', 'saved session delete (spare account)'),
    field('Account', 'Telegram account khud delete nahi hoga'),
    ``,
    sub('TELEGRAM_SESSION env me bhi ho to restart par wapas aa sakti hai — wahan se bhi hatao.'),
  ].join('\n')), [
    [{ text: '🗑 Haan, Remove Kar Do', callback_data: 'ap_remove_telegram_confirm', style: 'danger' }],
    [{ text: '↩️ Cancel', callback_data: 'ap_settings', style: 'primary' }],
  ]);
});

bot.action('ap_remove_telegram_confirm', async (ctx) => {
  if (!(await gate(ctx))) return;
  if (!(await requirePrivateTelegramChat(ctx, 'Remove Telegram Account'))) return;
  if (isAutopilotRunning()) {
    await ctx.answerCbQuery('⏳ Batch chal raha hai — pehle STOP karo.', { show_alert: true }).catch(() => {});
    return;
  }
  if (telegramLoginFlow || telegramProviderStatus().loginInProgress) {
    await ctx.answerCbQuery('⏳ Telegram login chal raha hai — pehle use cancel karo.', { show_alert: true }).catch(() => {});
    return;
  }
  try {
    const r = await telegramOtp.clearTelegramSessionString();
    await ctx.answerCbQuery('🗑 Telegram account remove ho gaya.').catch(() => {});
    await editOrSend(ctx, section('🗑 Telegram Account Removed', [
      field('Saved session file', r.removedFile ? '✅ delete ho gaya' : 'file nahi mili / already clear'),
      field('Process env', r.removedEnv ? '✅ current process se clear' : 'env session current process me nahi thi'),
      r.envSessionMayReturnAfterRestart
        ? `⚠️ Session pehle env source se aayi thi — restart ke baad wapas na aaye, Render env <code>TELEGRAM_SESSION</code> bhi remove karo.`
        : '',
      ``,
      sub('Dobara use karna ho to Settings → Add Telegram Account se spare account login karo.'),
    ].filter(Boolean).join('\n')), settingsRows());
  } catch (e) {
    await ctx.answerCbQuery('❌ Telegram account remove fail', { show_alert: true }).catch(() => {});
    await editOrSend(ctx, section('❌ Remove Telegram Fail', [
      esc(shortTelegramLoginError(e)),
    ].join('\n')), settingsRows());
  }
});

// ---------------------------------------------------------------------------
// Text input — add-source URL / custom target (wait-state)
// ---------------------------------------------------------------------------
// Bulk Firebase add ka shared flow — manual chat text aur Upload TXT file
// dono yahin se guzarte hain, taaki result message aur verify logic ek jaisa rahe.
async function handleAddSourcesInput(ctx, inputText) {
  const batchRunning = isAutopilotRunning();
  const r = sources.addSourcesBulk(inputText, {
    // Manual add ki purani aadat: naye group ka pehla URL first-try bane.
    // Is se baaki sources inactive nahi hote — sab ACTIVE pool me rehte hain.
    setFirstAsPrimary: !batchRunning,
    applyReader: !batchRunning,
  });

  const lines = [];
  if (r.added.length) {
    lines.push(`✅ <b>${r.added.length} Firebase add ho gaye — sab ACTIVE.</b>`);
    lines.push(...r.added.slice(0, 8).map((s) => `• <b>${esc(s.name)}</b> — <code>${esc(s.url.replace('https://', ''))}</code>`));
    if (r.added.length > 8) lines.push(`• …aur <b>${r.added.length - 8}</b> Firebase`);
  }
  if (r.duplicates.length) {
    lines.push(`↻ <b>${r.duplicates.length}</b> duplicate skip — woh pehle se ACTIVE thay.`);
  }
  if (r.invalid.length) {
    lines.push(`⚠️ <b>${r.invalid.length}</b> entry add nahi hui:`);
    lines.push(...r.invalid.slice(0, 3).map((x) => `• ${esc(x.error)}${x.input ? ` — <code>${esc(String(x.input).slice(0, 70))}</code>` : ''}`));
    if (r.invalid.length > 3) lines.push(`• …aur ${r.invalid.length - 3} invalid entries`);
  }
  if (!r.added.length && !r.duplicates.length && !r.invalid.length) {
    lines.push('❌ Koi Firebase URL nahi mila. Ek URL per line ya comma se alag karke bhejo.');
  }
  lines.push(`🔥 Total ab: <b>${r.total} ACTIVE Firebase</b> — Delete karne tak sab active rahenge.`);
  if (batchRunning && r.added.length) {
    lines.push('⏳ Batch chal raha hai — naye Firebase saved ACTIVE hain, lekin current OTP flow disturb kiye bina agle batch ke ACTIVE pool me aayenge.');
  }

  // Ek hi naya source ho to purani tarah turant verify bhi kar do. Bulk
  // me 50+ DBs ko ek-ek test karne se bot be-wajah atak sakta hai; woh
  // sab ACTIVE save ho chuke hain aur detail card se Verify ho sakte hain.
  if (r.added.length === 1) {
    const v = await sources.verifySource(r.added[0].id);
    lines.push(v.ok
      ? `🧪 Verify: reachable in ${v.ms}ms${v.topKeys?.length ? ` · keys: <code>${esc(v.topKeys.join(', '))}</code>` : ''}`
      : `⚠️ Verify fail: ${esc(v.error)} — source phir bhi ACTIVE save hai; URL/auth check kar sakte ho.`);
  } else if (r.added.length > 1) {
    lines.push('🧪 Bulk auto-verify skip kiya taaki add turant complete ho — kisi source ko tap karke Verify kar sakte ho.');
  }

  await ctx.reply(
    section(r.added.length ? '🔥 Firebase Sources Added' : '🔥 Firebase Add Result', lines.join('\n')),
    kb([[{ text: '↩️ Sources', callback_data: 'ap_sources', style: 'primary' }]])
  ).catch(() => {});
  return r;
}

bot.on('document', async (ctx) => {
  const uid = String(ctx.from?.id);
  if (!hasAccess(ctx.from?.id) || ctx.chat?.type !== 'private') return;
  const st = pending.get(uid);
  // Upload TXT raasta — TXT file se URLs auto-collect karo.
  if (st?.action === 'add_source') {
    const doc = ctx.message?.document;
    if (!/\.txt$/i.test(doc?.file_name || '') || !doc?.file_size || doc.file_size > 512 * 1024) {
      await ctx.reply('Sirf 512 KB tak ki .txt file bhejein.').catch(() => {});
      return;
    }
    try {
      const url = await ctx.telegram.getFileLink(doc.file_id);
      const response = await fetch(String(url), { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('File download failed');
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 512 * 1024) throw new Error('File badi hai');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
      pending.delete(uid);
      await handleAddSourcesInput(ctx, text);
    } catch {
      // The Telegram file URL embeds the bot token: never echo the underlying error.
      await ctx.reply('File nahi padh paya. Valid UTF-8 .txt bhejein.').catch(() => {});
    }
    return;
  }
  if (st?.action !== 'gold_checker_codes') return;
  const doc = ctx.message?.document;
  if (!/\.txt$/i.test(doc?.file_name || '') || !doc?.file_size || doc.file_size > 128 * 1024) {
    await ctx.reply('Sirf 128 KB tak ki .txt file bhejein.').catch(() => {});
    return;
  }
  try {
    const url = await ctx.telegram.getFileLink(doc.file_id);
    const response = await fetch(String(url), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('File download failed');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 128 * 1024) throw new Error('File badi hai');
    const { parseWinningCodes } = await loadGoldDropChecker();
    const codes = parseWinningCodes(new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''));
    pending.delete(uid);
    startGoldChecker(ctx, codes).catch(() => ctx.reply('⚠️ Code checker shuru nahi ho saka.').catch(() => {}));
  } catch {
    // The Telegram file URL embeds the bot token: never echo the underlying error.
    await ctx.reply('File nahi padh paaya ya checker available nahi hai. Valid UTF-8 .txt bhejein aur build check karein.').catch(() => {});
  }
});

bot.on('text', async (ctx) => {
  const uid = String(ctx.from?.id);
  if (!hasAccess(ctx.from?.id)) {
    // Pehle ye SILENTLY ignore hota tha — user ko "broken" lagta tha (koi
    // jawab hi nahi). Ab har message par approval card milta hai (anti-spam
    // ke saath: 10 min me ek hi request owner ko jaati hai).
    await askAdminForApproval(ctx);
    return;
  }
  // ⌨️ Reply-keyboard buttons (hardcoded custom buttons) — plain text aate
  // hain. Pending-input check se PEHLE route karo taaki button hamesha kaam
  // kare; baaki text neeche pending handlers ko jaata hai.
  const kbText = String(ctx.message?.text || '').trim();
  if (kbText === '📊 Status') { await showStatus(ctx); return; }
  if (kbText === '▶️ Start All') { await showStartSourcePicker(ctx); return; }
  if (kbText === '⏹ Stop All') { await showStop(ctx); return; }
  if (kbText === '🔗 Links') { await showSources(ctx); return; }
  if (kbText === '🎯 Hits') { await showProxies(ctx); return; }
  if (kbText === '⚙️ Settings') { await showSettings(ctx); return; }
  if (kbText === '🌐 Proxy') { await showProxies(ctx); return; }
  if (kbText === '📋 Logs') { await showDiag(ctx); return; }

  const st = pending.get(uid);
  if (!st) return;
  const rawMessageText = String(ctx.message?.text || '');
  const txt = rawMessageText.trim();

  if (st.action === 'swiggy_web_access_key') {
    pending.delete(uid);
    const input = txt.trim();
    // Key wala message chat se turant hatao (secret).
    try {
      if (ctx.chat?.id && ctx.message?.message_id) {
        await bot.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id);
      }
    } catch {}
    const low = input.toLowerCase();
    const backKb = kb([[{ text: '↩️ Swiggy Pro', callback_data: 'ap_start_swiggy_pro', style: 'primary' }]]);
    if (low === 'cancel') {
      await ctx.reply(section('🍔 Swiggy Pro Key', 'Key set nahi ki gayi — cancel kar diya.'), backKb).catch(() => {});
      return;
    }
    if (low === 'reset') {
      bs.clearSetting('swiggyWebAccessKey');
      await ctx.reply(section('🍔 Swiggy Pro Key', 'Saved key hata di ✅ — ab <b>SWIGGY_WEB_ACCESS_KEY</b> env (ya nayi key) use hogi.'), backKb).catch(() => {});
      return;
    }
    if (input.length < 6 || input.length > 128 || /\s/.test(input)) {
      await ctx.reply(section('❌ Key Invalid', 'Key 6–128 chars honi chahiye, bina space ke. Sahi key bhejo, <code>reset</code> likh kar saved key hatao, ya <code>cancel</code> likho.'), backKb).catch(() => {});
      return;
    }
    const setRes = bs.setSetting('swiggyWebAccessKey', input);
    if (setRes && setRes.ok === false) {
      await ctx.reply(section('❌ Key Save Nahi Hui', esc(String(setRes.error || 'unknown error'))), backKb).catch(() => {});
      return;
    }
    const keyTail = input.slice(-4);
    await ctx.reply(section('🍔 SWIGGY PRO KEY SAVE ✅', [
      `Key save ho gayi (…${esc(keyTail)}) — ab Swiggy Pro signup chal sakta hai.`,
      '',
      'Ab Firebase pool se batch start karo:',
    ].join('\n')), kb([
      [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_swiggy_pro', style: 'success' }],
      [{ text: '↩️ Swiggy Pro', callback_data: 'ap_start_swiggy_pro', style: 'primary' }],
    ])).catch(() => {});
    return;
  }

  if (st.action === 'zepto_access_key') {
    pending.delete(uid);
    const input = txt.trim();
    // Key wala message chat se turant hatao (secret).
    try {
      if (ctx.chat?.id && ctx.message?.message_id) {
        await bot.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id);
      }
    } catch {}
    const low = input.toLowerCase();
    const backKb = kb([[{ text: '↩️ Zepto Pro', callback_data: 'ap_start_zepto_pro', style: 'primary' }]]);
    if (low === 'cancel') {
      await ctx.reply(section('🛒 Zepto Pro Key', 'Key set nahi ki gayi — cancel kar diya.'), backKb).catch(() => {});
      return;
    }
    if (low === 'reset') {
      bs.clearSetting('zeptoAccessKey');
      await ctx.reply(section('🛒 Zepto Pro Key', 'Saved key hata di ✅ — ab built-in default key (ya ZEPTO_ACCESS_KEY env) use hogi.'), backKb).catch(() => {});
      return;
    }
    if (input.length < 6 || input.length > 128 || /\s/.test(input)) {
      await ctx.reply(section('❌ Key Invalid', 'Key 6–128 chars honi chahiye, bina space ke. Sahi key bhejo, <code>reset</code> likh kar saved key hatao, ya <code>cancel</code> likho.'), backKb).catch(() => {});
      return;
    }
    const setRes = bs.setSetting('zeptoAccessKey', input);
    if (setRes && setRes.ok === false) {
      await ctx.reply(section('❌ Key Save Nahi Hui', esc(String(setRes.error || 'unknown error'))), backKb).catch(() => {});
      return;
    }
    const keyTail = input.slice(-4);
    await ctx.reply(section('🛒 ZEPTO PRO KEY SAVE ✅', [
      `Key save ho gayi (…${esc(keyTail)}) — ab Zepto Pro signup chal sakta hai.`,
      '',
      'Ab Firebase pool se batch start karo:',
    ].join('\n')), kb([
      [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_zepto_pro', style: 'success' }],
      [{ text: '↩️ Zepto Pro', callback_data: 'ap_start_zepto_pro', style: 'primary' }],
    ])).catch(() => {});
    return;
  }

  if (st.action === 'blinkit_access_key') {
    pending.delete(uid);
    const input = txt.trim();
    // Key wala message chat se turant hatao (secret).
    try {
      if (ctx.chat?.id && ctx.message?.message_id) {
        await bot.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id);
      }
    } catch {}
    const low = input.toLowerCase();
    const backKb = kb([[{ text: '↩️ Blinkit Pro', callback_data: 'ap_start_blinkit_pro', style: 'primary' }]]);
    if (low === 'cancel') {
      await ctx.reply(section('⚡ Blinkit Pro Key', 'Key set nahi ki gayi — cancel kar diya.'), backKb).catch(() => {});
      return;
    }
    if (low === 'reset') {
      bs.clearSetting('blinkitAccessKey');
      await ctx.reply(section('⚡ Blinkit Pro Key', 'Saved key hata di ✅ — ab built-in default key (ya BLINKIT_ACCESS_KEY env) use hogi.'), backKb).catch(() => {});
      return;
    }
    if (input.length < 6 || input.length > 128 || /\s/.test(input)) {
      await ctx.reply(section('❌ Key Invalid', 'Key 6–128 chars honi chahiye, bina space ke. Sahi key bhejo, <code>reset</code> likh kar saved key hatao, ya <code>cancel</code> likho.'), backKb).catch(() => {});
      return;
    }
    const setRes = bs.setSetting('blinkitAccessKey', input);
    if (setRes && setRes.ok === false) {
      await ctx.reply(section('❌ Key Save Nahi Hui', esc(String(setRes.error || 'unknown error'))), backKb).catch(() => {});
      return;
    }
    const keyTail = input.slice(-4);
    await ctx.reply(section('⚡ BLINKIT PRO KEY SAVE ✅', [
      `Key save ho gayi (…${esc(keyTail)}) — ab Blinkit Pro signup chal sakta hai.`,
      '',
      'Ab Firebase pool se batch start karo:',
    ].join('\n')), kb([
      [{ text: '▶️ Firebase pool se start karo', callback_data: 'ap_start_go_blinkit_pro', style: 'success' }],
      [{ text: '↩️ Blinkit Pro', callback_data: 'ap_start_blinkit_pro', style: 'primary' }],
    ])).catch(() => {});
    return;
  }

  if (st.action === 'gold_checker_codes') {
    if (ctx.chat?.type !== 'private') return;
    try {
      const { parseWinningCodes } = await loadGoldDropChecker();
      const codes = parseWinningCodes(txt);
      pending.delete(uid);
      startGoldChecker(ctx, codes).catch(() => ctx.reply('⚠️ Code checker shuru nahi ho saka.').catch(() => {}));
    } catch (error) {
      await ctx.reply(`⚠️ ${String(error?.message || 'Invalid codes')}`).catch(() => {});
    }
    return;
  }

  if (st.action === 'nocap_api_key') {
    pending.delete(uid);
    const input = txt.trim();
    // Key wala message chat se turant hatao (secret).
    try {
      if (ctx.chat?.id && ctx.message?.message_id) {
        await bot.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id);
      }
    } catch {}
    const low = input.toLowerCase();
    if (low === 'default' || low === 'auto' || low === 'reset') {
      bs.clearSetting('nocapApiKey');
      await ctx.reply(
        section('🛡️ NoCaptchaAI Key', 'Built-in key par wapas ✅ — security check auto-solve chalu rahega.'),
        kb([[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]),
      ).catch(() => {});
      return;
    }
    if (low === 'off') {
      bs.setSetting('nocapApiKey', 'off');
      await ctx.reply(
        section('🛡️ NoCaptchaAI Key', 'Auto-solve <b>OFF</b> kar diya — security check ka purana passive wait chalega.'),
        kb([[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]),
      ).catch(() => {});
      return;
    }
    if (!/^nocap_[A-Za-z0-9]{10,}$/.test(input)) {
      await ctx.reply(
        section('❌ NoCaptchaAI Key Invalid', 'Key <code>nocap_...</code> se shuru hoti hai (nocaptchaai.com → API key). Sahi key bhejo, ya <code>default</code> / <code>off</code> likho.'),
        kb([[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]),
      ).catch(() => {});
      return;
    }
    bs.setSetting('nocapApiKey', input);
    const bal = await nocapBalanceLine(input);
    const lines = ['Key save ✅ — agle Gold Drop launch se yehi key use hogi.', ''];
    if (bal.ok === false) {
      lines.push(`⚠️ Balance check: ${esc(bal.text)} — key save ho gayi hai, par NoCaptchaAI ne use accept nahi kiya. Key dobara check karo.`);
    } else if (bal.ok === null) {
      lines.push(`⚠️ Balance check abhi nahi ho paya (${esc(bal.text)}) — key save hai; Gold Drop launch log me status dikh jayega.`);
    } else {
      lines.push(`✅ NoCaptchaAI confirm: <b>${esc(bal.text)}</b>`);
    }
    await ctx.reply(
      section('🛡️ NoCaptchaAI Key Set', lines.join('\n')),
      kb([[{ text: '↩️ Settings', callback_data: 'ap_settings', style: 'primary' }]]),
    ).catch(() => {});
    return;
  }

  if (st.action === 'gold_drop_target') {
    if (ctx.chat?.type !== 'private') return;
    if (!/^[0-9]+$/.test(txt) || Number(txt) < 1 || Number(txt) > 100) {
      await ctx.reply('Target 1 se 100 tak ka poora number bhejein.').catch(() => {});
      return;
    }
    if (goldDropRunning || isAutopilotRunning() || !isFirebaseConfigured()) {
      pending.delete(uid);
      await ctx.reply('Run chal raha hai ya Firebase configure nahi hai.').catch(() => {});
      return;
    }
    pending.delete(uid);
    const card = await ctx.reply('🟡 Gold Drop shuru ho raha hai…');
    startGoldDropRun(ctx, Number(txt), card.message_id).catch(error => {
      ctx.telegram.editMessageText(ctx.chat.id, card.message_id, undefined, `⚠️ ${String(error?.message || 'Run start failed')}`).catch(() => {});
    });
    return;
  }

  if (st.action === 'gold_drop_bridge_target') {
    pending.delete(uid);
    // Target wala message chat se turant hatao.
    try {
      if (ctx.chat?.id && ctx.message?.message_id) {
        await bot.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id);
      }
    } catch {}
    const target = Number(String(txt).replace(/\D/g, ''));
    if (!Number.isInteger(target) || target < 1 || target > 100) {
      await ctx.reply(section('❌ Target Invalid', 'Target 1 se 100 ke beech ka integer hona chahiye.'), kb([
        [{ text: '🔗 Dobara shuru', callback_data: 'gold_drop_bridge_open' }],
        [{ text: '🏠 Home', callback_data: 'ap_home' }],
      ])).catch(() => {});
      return;
    }
    try {
      const card = await ctx.reply('🤖 @rajafuckbot auto claim shuru ho raha hai…', kb([[{ text: '⏹ STOP', callback_data: 'gold_drop_stop' }]])).catch(() => null);
      await startGoldDropBridgeAuto(ctx, target, card?.message_id).catch(error => {
        console.error('[GoldDropBridge] auto run error:', error?.stack || error);
      });
    } catch (error) {
      await ctx.reply(section('⚠️ Gold Drop Bridge', `Shuru nahi ho saka: ${esc(String(error?.message || 'Unknown error').slice(0, 160))}`), kb([[{ text: '🏠 Home', callback_data: 'ap_home' }]])).catch(() => {});
    }
    return;
  }

  // golddropai_bridge_target / capinput handlers REMOVED — owner rule
  // ke mutabik target/cap picker nahi hai, source chune se directly run shuru.

  if (st.action === 'telegram_login') {
    const flow = telegramLoginFlow;
    // Sensitive login inputs sabse pehle chat se delete karne ki koshish karo.
    let deleted = false;
    try {
      if (ctx.chat?.id && ctx.message?.message_id) {
        await bot.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id);
        deleted = true;
      }
    } catch {}

    if (!flow || flow.id !== st.flowId || flow.ownerId !== uid || flow.stage !== st.stage) {
      pending.delete(uid);
      await ctx.reply('⌛ Ye Telegram login step khatam ho gaya hai. Settings → Add Telegram Account se dobara shuru karo.', kb(settingsRows())).catch(() => {});
      return;
    }
    if (ctx.chat?.type !== 'private' || String(ctx.chat.id) !== String(flow.chatId)) {
      await ctx.reply('🔒 Telegram login input sirf usi private chat se bhejo jahan Add Telegram Account start kiya tha.').catch(() => {});
      return;
    }
    if (!deleted && !flow.deleteWarned) {
      flow.deleteWarned = true;
      await ctx.reply('⚠️ Input message auto-delete nahi ho paya — security ke liye use khud delete kar do.').catch(() => {});
    }
    if (/^\/cancel(?:@\w+)?$/i.test(txt)) {
      cancelTelegramLoginFlow('cancel');
      await ctx.reply('✖️ Telegram login cancel request mil gayi.', kb(settingsRows())).catch(() => {});
      return;
    }

    const resolve = flow.resolveInput;
    clearTelegramLoginWait(flow);
    if (!resolve) {
      await ctx.reply('⏳ Login processor abhi ready nahi hai — agla prompt aaye tab dobara bhejo.').catch(() => {});
      return;
    }
    // Password me leading/trailing spaces bhi ho sakte hain; baaki stages apne
    // validators me normalization karte hain. Isliye raw value resolve hoti hai.
    resolve(st.stage === 'password' ? rawMessageText : txt);
    return;
  }

  if (st.action === 'add_source') {
    pending.delete(uid);
    // Manual chat-text raasta — TXT file wala raasta document handler se
    // aata hai; dono handleAddSourcesInput se ek jaisa result dete hain.
    await handleAddSourcesInput(ctx, txt);
    return;
  }

  if (st.action === 'add_proxy') {
    pending.delete(uid);
    // Comma / newline se alag karke ek saath bahut saare add
    const parts = txt.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
    const added = [];
    const errs = [];
    for (const raw of parts) {
      const r = proxyPool.addProxy(raw);
      if (r.ok) added.push(r.proxy.label);
      else errs.push(`${raw.slice(0, 30)}: ${r.error}`);
    }
    const lines = [];
    if (added.length) lines.push(`✅ <b>${added.length}</b> proxy add: <code>${esc(added.join(', '))}</code>`);
    if (errs.length) lines.push(`⚠️ ${errs.slice(0, 3).map(esc).join('\n')}`);
    lines.push('', sub('Ab bot nayi-nayi IPs se traffic bhejega — rukna bilkul band.'));
    await ctx.reply(section('🔀 Proxy Pool Updated', lines.join('\n')), kb([[{ text: '↩️ Proxies', callback_data: 'ap_proxies', style: 'primary' }]])).catch(() => {});
    return;
  }

  if (st.action === 'setup_wizard_proxy') {
    const wizardSt = pending.get(uid);
    pending.delete(uid);
    if (!wizardSt || wizardSt.action !== 'setup_wizard') return;
    const parts = txt.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
    const added = [];
    const errs = [];
    for (const raw of parts) {
      const r = proxyPool.addProxy(raw);
      if (r.ok) added.push(r.proxy.label);
      else errs.push(`${raw.slice(0, 30)}: ${r.error}`);
    }
    if (added.length === 0) {
      // Invalid proxy — ask again
      pending.set(uid, { action: 'setup_wizard_proxy', stage: 'proxy_paste', choices: wizardSt.choices });
      await ctx.reply(section('❌ Proxy Invalid', [
        errs.slice(0, 3).map((e) => `• ${esc(e)}`).join('\n'),
        '',
        'Dobara proxy URL bhejo (format: <code>http://user:pass@host:port</code>), ya Cancel karo.',
      ].join('\n')), [[{ text: '❌ Cancel', callback_data: 'ap_setup_confirm_cancel', style: 'danger' }]]).catch(() => {});
      return;
    }
    // Save proxy info and move to confirm
    wizardSt.choices.proxyUrl = parts[0];
    wizardSt.choices.proxy = 'yes';
    wizardSt.stage = 'confirm';
    pending.set(uid, wizardSt);
    const card = setupWizardCard(wizardSt);
    await ctx.reply(card.text, kb(card.rows)).catch(() => {});
    return;
  }

  if (st.action === 'custom_target') {
    pending.delete(uid);
    const n = Number(txt.replace(/\D/g, ''));
    const r = bs.setSetting('target', n);
    if (!r.ok) {
      await ctx.reply(`❌ ${r.error}`).catch(() => {});
      return;
    }
    await ctx.reply(`🎯 Target = ${r.value} fresh sessions ✅`, kb([[{ text: '⚙️ Settings', callback_data: 'ap_settings', style: 'primary' }]])).catch(() => {});
    return;
  }

  pending.delete(uid);
});

// Unhandled engine callback kahin na phase — catch-all answer
bot.on('callback_query', async (ctx) => {
  if (!hasAccess(ctx.from?.id)) return;
  await ctx.answerCbQuery().catch(() => {});
});

// ---------------------------------------------------------------------------
// 🚀 Launch — preflight + retry ke saath.
// PEHLE KE BUGS:
//  1) Ek hi network jhatka (TLS disconnect waghera) = "launch failed" bolkar
//     bot seedha band. Ab getMe preflight 6 baar retry karega.
//  2) 401/409 par wajah samajh hi nahi aati thi. Ab saaf bataega:
//       401 = BOT_TOKEN galat/revoke ho chuka
//       409 = isi token se DOOSRI copy pehle se chal rahi hai
//  3) SIGINT/SIGTERM handlers `await bot.launch()` ke BAAD lage the — launch
//     wala promise bot band hone par hi resolve hota hai, matlab handlers
//     kabhi register hi nahi hote the. Ab pehle lagte hain.
// ---------------------------------------------------------------------------
let shuttingDown = false;
const shutdown = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[FreshBot] ${signal} mila — batch rok kar band kar raha hoon…`);
  runtimeHealth.telegramReady = false;
  try { requestAutopilotStop(signal); } catch {}
  try { keepAliveHandle?.stop?.(); } catch {}
  try { if (telegramWatchdogTimer) clearInterval(telegramWatchdogTimer); } catch {}
  try { bot.stop(signal); } catch {}
  try { healthServer?.close?.(); } catch {}
  setTimeout(() => process.exit(0), 1500).unref?.();
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

// Startup self-check — console me pehli nazar me sab dikh jaye
{
  const nodeMajor = Number(String(process.versions.node).split('.')[0]) || 0;
  console.log(`[FreshBot] 🏷 Instance: ${instanceInfo.getInstanceLabel()}${instanceInfo.isSecondaryInstance() ? ' (doosra bot — INSTANCE_LABEL env se)' : ''}`);
  {
    const shard = instanceShard.shardSummary();
    if (shard.enabled) {
      console.log(`[FreshBot] 🧩 Shard: pool/proxies ko ${shard.count} hisson me baanta — ye hissa ${shard.share} (INSTANCE_COUNT=${shard.count}, INSTANCE_INDEX=${shard.index})`);
    } else if (instanceInfo.isSecondaryInstance()) {
      console.warn('[FreshBot] ⚠️ INSTANCE_LABEL set hai par INSTANCE_COUNT nahi — agar kai bots ek hi Firebase pool/proxy par chal rahe hain to wo ek doosre se ladenge (same numbers, same IPs, same OTP). Fix: har instance me INSTANCE_COUNT=<kul bots> daalo (e.g. 4).');
    }
  }
  {
    try {
      const tag = telegramOtp.telegramSessionTag();
      if (tag) console.log(`[FreshBot] 🔑 Telegram session tag: ${tag} — DOOSRE bot par bhi yahi tag dikhe to wo ek hi spare account hai (OTP races + session conflict). Har bot ka apna account chahiye.`);
    } catch {}
  }
  console.log(`[FreshBot] Node ${process.version}${nodeMajor < 20 ? '  ⚠️ Node 20+ chahiye — nodejs.org se update karo, warna kuch bhi kabhi bhi toot sakta hai!' : ''}`);
  try {
    const c = getChromeStatus();
    console.log(c.found
      ? `[FreshBot] Chrome ✅ ${c.path}${c.headless ? ' (headless)' : ''}`
      : '[FreshBot] Chrome ❌ nahi mila — WAF solver nahi chalega. Chrome install karo ya .env me PUPPETEER_EXECUTABLE_PATH do. (Bot phir bhi chalega, /diag dekho.)');
  } catch {}
  console.log(`[FreshBot] Firebase ${isFirebaseConfigured() ? '✅ configured' : '❌ config nahi — FIREBASE_DB_URL / Settings → Firebase Sources'}`);
  console.log(`[FreshBot] Owner gate: ${ownerIds() ? 'OWNER_IDS (.env)' : 'store bossIds + default (OWNER_IDS khali hai)'}`);
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const tgCode = (e) => Number(e?.code ?? e?.response?.error_code ?? 0) || 0;
const isNetErr = (e) => /fetch|network|socket|TLS|ECONN|ETIMEDOUT|EAI_AGAIN|timed? ?out|disconnected/i.test(`${e?.name || ''} ${e?.message || ''}`);

// ---------------------------------------------------------------------------
// 🔒 Ek hi instance — dobara "409: Conflict: terminated by other getUpdates
// request" wala crash rokne ke liye. Ek lock file (data/bot.lock) batati hai
// ki isi machine par pehle se ek copy chal rahi hai. Purani copy band ho chuki
// hai to stale lock khud hata kar aage badh jaate hain.
// ---------------------------------------------------------------------------
async function acquireInstanceLock() {
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const dir = process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
    fs.mkdirSync(dir, { recursive: true });
    const lock = path.join(dir, 'bot.lock');
    if (fs.existsSync(lock)) {
      const pid = parseInt(String(fs.readFileSync(lock, 'utf8')).trim(), 10);
      if (pid && pid !== process.pid) {
        let alive = true;
        try { process.kill(pid, 0); } catch (e) { alive = e?.code === 'EPERM'; }
        if (alive) return { ok: false, pid, lock };
      }
      fs.unlinkSync(lock); // stale lock (purani copy mar chuki hai)
    }
    fs.writeFileSync(lock, String(process.pid));
    const mine = String(process.pid);
    process.on('exit', () => {
      try {
        if (String(fs.readFileSync(lock, 'utf8')).trim() === mine) fs.unlinkSync(lock);
      } catch {}
    });
    return { ok: true, lock };
  } catch {
    return { ok: true }; // lock na bane to bot band mat karo
  }
}

const lockState = await acquireInstanceLock();
if (!lockState.ok) {
  console.error(`❌ Isi machine par bot ALREADY chal raha hai (PID ${lockState.pid}).`);
  console.error('   Ek token = ek copy. Purani copy band karo (Ctrl+C wale terminal ya us service ko),');
  console.error('   phir npm start. Do copy ek saath = Telegram 409 Conflict.');
  process.exit(1);
}

// Token + internet pehle test karo (getMe) — network par retry, token galat
// ho to turant saaf wajah. Bina is test ke bot chup-chaap "launch failed"
// bolkar mar jata tha.
// getMe ka HARD timeout. Telegraf/undici kabhi kabhi reply ke intezaar me
// latak jate hain (Render par dekha gaya: /health par 200, ready:false, aur
// process na aage badha na restart hua). Isliye har network call khud band
// karo — hang = fail, phir normal retry.
const TELEGRAM_CALL_TIMEOUT_MS = Number(process.env.TELEGRAM_CALL_TIMEOUT_MS) || 20_000;
function withTelegramTimeout(promise, label = 'telegram call', ms = TELEGRAM_CALL_TIMEOUT_MS) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout (${Math.round(ms / 1000)}s)`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, guard]).finally(() => { if (timer) clearTimeout(timer); });
}

async function preflight() {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const me = await withTelegramTimeout(bot.telegram.getMe(), 'getMe');
      runtimeHealth.telegramUsername = me.username || '';
      runtimeHealth.telegramApiOkAt = Date.now();
      runtimeHealth.telegramApiFailures = 0;
      runtimeHealth.lastTelegramError = '';
      console.log(`[FreshBot] Telegram ✅ @${me.username} (id ${me.id})`);
      // Agar is token par kahin webhook laga ho (purana server, ya token
      // leak hone par kisi aur ne lagaya ho) to polling 409 marega aur bot
      // kabhi chalega hi nahi — isliye shuru me webhook saaf kar do.
      await withTelegramTimeout(bot.telegram.deleteWebhook({ drop_pending_updates: true }), 'deleteWebhook')
        .catch((e) => console.warn('[FreshBot] deleteWebhook skip:', e?.message || e));
      return me;
    } catch (e) {
      runtimeHealth.telegramApiFailures++;
      runtimeHealth.lastTelegramError = String(e?.message || e || '').slice(0, 180);
      const code = tgCode(e);
      if (code === 401) {
        console.error('❌ BOT_TOKEN galat hai ya revoke ho chuka hai (Telegram 401).');
        console.error('   Fix: Telegram me @BotFather → /mybots → apna bot → API Token → naya token lo,');
        console.error('   .env ki BOT_TOKEN= wali line me naya token daalo, phir npm start.');
        process.exit(1);
      }
      const waitSec = Math.min(3 * 2 ** (attempt - 1), 30);
      const retryable = isNetErr(e) || code === 429 || code >= 500 || code === 0;
      console.error(`[FreshBot] Telegram se connect nahi hua (try ${attempt}/6): ${e?.message || e}`);
      if (!retryable || attempt === 6) {
        console.error('❌ Internet/Telegram tak pahunch hi nahi paya. Net check karo (VPN/firewall?), phir npm start.');
        process.exit(1);
      }
      console.log(`[FreshBot] ${waitSec}s ruk kar dobara try…`);
      await sleepMs(waitSec * 1000);
    }
  }
}

// Telegram API/polling atak jaye to health server akele 200 deta rahega
// aur user ko lagega cron kaam kar raha hai lekin bot jawab nahi de raha.
// Watchdog har 2 minute me halka getMe check karta hai; lagatar 3 fail
// par process exit kar deta hai taaki Render fresh instance/polling start
// kare. Ek-aadh network jhatke par restart nahi hota.
function startTelegramWatchdog() {
  if (telegramWatchdogTimer) return;
  telegramWatchdogTimer = setInterval(async () => {
    if (shuttingDown || !runtimeHealth.telegramReady) return;
    try {
      const me = await withTelegramTimeout(bot.telegram.getMe(), 'getMe (watchdog)', 15_000);
      runtimeHealth.telegramUsername = me?.username || runtimeHealth.telegramUsername;
      runtimeHealth.telegramApiOkAt = Date.now();
      runtimeHealth.telegramApiFailures = 0;
      runtimeHealth.lastTelegramError = '';
    } catch (e) {
      const code = tgCode(e);
      runtimeHealth.telegramApiFailures++;
      runtimeHealth.lastTelegramError = String(e?.message || e || '').slice(0, 180);
      console.warn(`[FreshBot] Telegram watchdog fail ${runtimeHealth.telegramApiFailures}/3: ${runtimeHealth.lastTelegramError}`);
      if (code === 401 || runtimeHealth.telegramApiFailures >= 3) {
        if (isAutopilotRunning()) {
          // Active batch ko Telegram UI/API ke jhatke par force-stop mat
          // karo. Swiggy ka kaam process ke andar jaari reh sakta
          // hai; restart sirf batch khatam honay ke baad watchdog karega.
          runtimeHealth.telegramApiFailures = 2;
          console.error('[FreshBot] Telegram API fail hai, lekin batch chal raha hai — restart batch ke baad tak deferred.');
          return;
        }
        console.error('[FreshBot] Telegram API lagatar fail hai — Render restart ke liye process exit kar raha hoon.');
        try { requestAutopilotStop('telegram-watchdog'); } catch {}
        process.exit(1);
      }
    }
  }, 2 * 60_000);
  telegramWatchdogTimer.unref?.();
}

// ---------------------------------------------------------------------------
// ☁️ Cloud-vault hydrate (Render ke liye khaas zaroori) — bina persistent
// disk ke har deploy/restart par data/db.json fresh banta hai aur saare
// saved accounts chale jate. Vault configured ho (GITHUB_VAULT_TOKEN +
// VAULT_ENCRYPTION_KEY) to accounts GitHub vault se wapas aa jate hain.
// Pehle ye function store me tha lekin bot ise KABHI bulata hi nahi tha.
// 12s timeout: vault slow/fail ho to bot startup atke nahi.
// ---------------------------------------------------------------------------
try {
  const hydrated = await Promise.race([
    hydrateAccountsFromCloudVault(),
    sleepMs(12_000).then(() => null),
  ]);
  if (hydrated) console.log(`[FreshBot] Cloud vault hydrate: ${hydrated.restored}/${hydrated.total} accounts wapas aaye.`);
} catch (e) {
  console.warn('[FreshBot] Cloud vault hydrate skipped:', e?.message || e);
}

// ---------------------------------------------------------------------------
// 💾 LINKED DATABASE hydrate — DB ko durable store se bind karo.
//
// Render free disk / GitHub Actions runner par `data/db.json` har restart
// par mit jata hai (accounts, settings, number-ledger, Firebase source list).
// Isi liye DB ka linked store (GitHub vault / Vercel KV / DB_STORE) se boot
// par sab kuch wapas aata hai.
//
// ⚠️ 12s timeout ke baad bhi local db ko khaali chhodkar aage nahi badhte —
// pehle ka behaviour me timeout par bot khali db par chalta tha aur pehli
// push se remote DB WIPE ho jata tha (asli data loss).
// ---------------------------------------------------------------------------
try {
  const linkStatus0 = getDbLinkStatus();
  if (linkStatus0.linked) {
    const linked = await Promise.race([
      hydrateFromLinkedDb(),
      sleepMs(20_000).then(() => null),
    ]);
    if (linked) {
      console.log(`[FreshBot] 💾 Linked DB (${linkStatus0.driver}) hydrate: ${linked.restored}/${linked.total} accounts wapas aaye.`);
    } else {
      console.warn(`[FreshBot] 💾 Linked DB (${linkStatus0.driver}) hydrate timeout — remote data merge push se protect rahega.`);
    }
  } else {
    console.warn('[FreshBot] ⚠️ DB LINKED nahi hai — accounts/settings sirf local file me hain (restart = data loss). `npm run doctor` dekho.');
  }
} catch (e) {
  console.warn('[FreshBot] Linked DB hydrate skipped:', e?.message || e);
}

// Failed push ko retry (outbox + 60s tick) — network jhatke me data mat lo.
try { startLinkedDbRetry(); } catch {}

// ---------------------------------------------------------------------------
// 📋 Used-numbers seed — owner ki list (seed/used-numbers.json) ka import.
//
// Ye numbers cooldown window tak block hote hain (OTP dobara nahi lena).
// Har instance par boot par lagta hai, taaki Render/GH Actions dono par
// wahi list ho. 30 din baad unlock ho jate hain (seed window expire).
// ---------------------------------------------------------------------------
try {
  const seeded = seedUsedNumbersFromSeedFile();
  if (seeded?.present) {
    console.log(
      `[FreshBot] 📋 Used-numbers seed: ${seeded.added} naye block, ${seeded.kept} pehle se block, ` +
      `${seeded.skipped} skip · ledger ${seeded.total} numbers${seeded.seedActive ? '' : ' (seed window expire — naye add nahi hue)'}`
    );
  } else {
    console.warn(`[FreshBot] 📋 Used-numbers seed: file nahi mili (${seeded?.file || 'seed/used-numbers.json'})`);
  }
} catch (e) {
  console.warn('[FreshBot] Used-numbers seed skipped:', e?.message || e);
}

// Expire ho chuke ledger entries hata do (ledger bounded rahe, vault file
// chhoti rahe — warna 10k+ numbers par GitHub ka 1MB limit toot jata).
try {
  const trimmed = trimExpiredUsedNumbers();
  if (trimmed.removed > 0) {
    console.log(`[FreshBot] 🧹 Ledger trim: ${trimmed.removed} expire entries hataye (ab ${trimmed.remaining}).`);
  }
} catch (e) {
  console.warn('[FreshBot] Ledger trim skipped:', e?.message || e);
}

// Number/OTP source hamesha Firebase pool hai (OTP bot system hata diya
// gaya) — boot par koi bot apply nahi hota.
console.log('[FreshBot] 🔥 Number/OTP source: Firebase (pool)');

// Vault se owner ki Firebase list wapas aayi ho to reader par turant lagao —
// warna first-try purani env DB reh jati hai aur 400+ saved sources bekaar.
try {
  const applied = sources.applyActiveSource();
  const all = sources.listSources();
  console.log(`[FreshBot] 🔥 Firebase sources ready: ${all.length} ACTIVE · first-try ${applied?.name || 'env'}`);
} catch (e) {
  console.warn('[FreshBot] Firebase sources apply skipped:', e?.message || e);
}

// Health server upar bot bante hi start ho chuka hai (Render ko port
// foran chahiye hota hai) — yahan dobara start nahi karna.
await preflight();

// 409 = doosri copy chal rahi hai. Kabhi kabhi wo copy abhi mar rahi/Restart
// ho rahi hoti hai — aise me 1-2 try me yehi instance aage aa jata hai.
// Persistent conflict ho to saaf wajah ke saath band (retry se fayda nahi).
//
// ⚠️ Loop ka control `await bot.launch()` se hi — kabhi onLaunch callback se
// nahi. Telegraf me wo callback getMe ke BAAD aur polling se PEHLE chalta hai,
// to usse flag set karne par pehle hi 409 aane par bhi loop soch kar band ho
// jata tha (process chup-chaap exit 0, koi message nahi).
//
// "Live" ka confirmation bhi asal me hi: 409 aam taur par 1-2s me aa jata
// hai, isliye har attempt ke 6s baad bina ruke = polling stable. Health
// readiness/watchdog bhi isi stable point par ON hoti hai.
let liveTimer = null;
const armLiveConfirm = (attempt) => {
  if (liveTimer) clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    runtimeHealth.telegramReady = true;
    runtimeHealth.telegramReadyAt = Date.now();
    startTelegramWatchdog();
    console.log('✅ Bot LIVE — Telegram polling stable (koi conflict nahi).');
    console.log('🆕 Swiggy Fresh Bot chal raha hai — START dabao, phone chhod ke aa jao. (/diag = health check)');
  }, 6_000);
  liveTimer.unref?.();
};
const disarmLiveConfirm = () => { if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; } };

// ---------------------------------------------------------------------------
// 🔁 AUTO-RESUME — Render deploy/restart, GitHub-Actions runner badalna ya
// process crash ke baad WAHI batch khud wapas shuru ho. Flag db (data/db.json)
// aur cloud vault dono me hota hai; manual STOP aur target pura hone par
// engine khud flag clear kar deta hai, isliye ye kabhi apne aap repeat nahi
// hota. Ye hi us "batch ruk gaya" ka tod hai jo restart par hota tha.
// ---------------------------------------------------------------------------
function createHeadlessUi(chatId) {
  let msgId = 0;
  let lastAt = 0;
  let lastText = '';
  return {
    async update(text, rows) {
      const now = Date.now();
      if (!text || text === lastText) return;
      // Flood se bachao: live card sirf ~15s me ek baar; final summary
      // ("BATCH KHATAM") hamesha jaati hai.
      const isFinal = /BATCH KHATAM/.test(text);
      if (!isFinal && now - lastAt < 15_000) return;
      lastAt = now;
      lastText = text;
      const extra = kb(Array.isArray(rows) ? rows : []);
      if (msgId) {
        try { await bot.telegram.editMessageText(chatId, msgId, undefined, text, extra); return; } catch {}
      }
      try {
        const m = await bot.telegram.sendMessage(chatId, text, extra);
        msgId = m?.message_id || 0;
      } catch {}
    },
    async sendSession(payload) {
      return deliverSessionJson(chatId, payload);
    },
  };
}

async function maybeAutoResumeBatch() {
  try {
    if (shuttingDown || isAutopilotRunning()) return;
    if (bs.getSetting('autoContinue') === false) return; // Never-stop OFF = koi auto start nahi
    const resume = bs.getAutopilotResume();
    if (!resume?.wanted) return;
    const savedAt = Number(resume.savedAt || resume.startedAt || 0);
    if (!savedAt || Date.now() - savedAt > 12 * 60 * 60_000) {
      bs.clearAutopilotResume();
      return;
    }
    const ids = ownerIds();
    const chatId = ids ? [...ids][0] : '5393396812';
    if (!chatId) return;
    const ui = createHeadlessUi(chatId);
    const mins = Math.max(1, Math.round((Date.now() - savedAt) / 60_000));
    console.log(`[FreshBot] 🔁 Auto-resume — pichhla batch ${mins} min pehle "${resume.lastEndReason || 'restart'}" par ruka tha; wapas shuru.`);
    await bot.telegram.sendMessage(chatId, section('🔁 Batch Auto-Resume', [
      `› Bot restart hua (${mins} min pehle), lekin batch adhura tha — ab <b>khud wapas</b> shuru kar raha hoon.`,
      `› Pichhla end: <code>${esc(String(resume.lastEndReason || 'restart'))}</code> · target ${Number(resume.target) || 0} fresh · source Firebase pool`,
      `› Live card /status par milega. Band karna ho to ⏹ STOP dabao.`,
      sub('Auto-resume Settings → 🔁 Never-stop se off hota hai.'),
    ].join('\n')), kb([
      [{ text: '📊 Status', callback_data: 'ap_status' }, { text: '⏹ STOP BATCH', callback_data: 'ap_stop', style: 'danger' }],
    ])).catch(() => {});
    void startAutopilot({
      userId: String(chatId),
      // Auto-resume bhi hamesha Firebase pool se (purana saved sourceMode
      // 'telegram' ho to bhi ignore — OTP bot system khatam hai).
      sourceMode: 'firebase',
      numberSource: 'firebase',
      source: 'firebase',
      target: Number(resume.target) || undefined,
      ui,
      autoResumedAt: Date.now(),
    }).catch((e) => console.error('[FreshBot] auto-resume:', e?.stack || e?.message));
  } catch (e) {
    console.warn('[FreshBot] auto-resume check:', e?.message || e);
  }
}

// Telegram ready hone ke ~25s baad ek hi baar check (polling ke saath parallel).
setTimeout(() => { void maybeAutoResumeBatch(); }, 25_000).unref?.();

// 📋 Bot commands register karo taaki Telegram clients me chaar-bindi wala
// commands menu button dikhe (is ke bina button aata hi nahi).
bot.telegram.setMyCommands([
  { command: 'start', description: 'Open the main menu' },
  { command: 'status', description: 'Show batch status' },
  { command: 'diag', description: 'Run a health check' },
  { command: 'session', description: 'Show fresh JSON for a number' },
  { command: 'world', description: 'Check the World Bot screen' },
  { command: 'shopstock', description: 'Show shop bot stock' },
  { command: 'help', description: 'Help and commands' },
  { command: 'revoke', description: 'Revoke a user (owner only)' },
]).then(() => console.log('[FreshBot] bot commands registered'))
  .catch((e) => console.warn('[FreshBot] setMyCommands failed:', e?.message || e));

let conflictAttempts = 0;
let transientLaunchAttempts = 0;
for (let attempt = 1; ; attempt++) {
  armLiveConfirm(attempt);
  try {
    await bot.launch({ dropPendingUpdates: true }, () => {
      console.log(`🔄 Telegram connect ho raha hai (attempt ${attempt})…`);
    });
    // Yahan tab aate hain jab launch resolve ho (yaani polling stop ho chuki —
    // shutdown already chal raha hoga). Dobara launch ki zaroorat nahi.
    disarmLiveConfirm();
    runtimeHealth.telegramReady = false;
    break;
  } catch (e) {
    disarmLiveConfirm();
    runtimeHealth.telegramReady = false;
    runtimeHealth.telegramApiFailures++;
    runtimeHealth.lastTelegramError = String(e?.message || e || '').slice(0, 180);
    const code = tgCode(e);
    if (shuttingDown) break;
    const batchRunning = (() => { try { return isAutopilotRunning(); } catch { return false; } })();
    if (code === 409) {
      conflictAttempts += 1;
      if (conflictAttempts < 4 || batchRunning) {
        console.error(`[FreshBot] 409 Conflict (try ${conflictAttempts}) — doosri copy abhi band ho rahi hogi; webhook saaf karke 15s baad dobara…`);
        try { bot.stop('retry-409'); } catch {}
        await bot.telegram.deleteWebhook({ drop_pending_updates: true }).catch(() => {});
        await sleepMs(15_000);
        continue;
      }
    }
    if (code === 401 && batchRunning) {
      console.error('[FreshBot] Telegram 401 aaya, lekin batch chal raha hai — process ko force-stop nahi kar raha; 30s baad polling retry.');
      await sleepMs(30_000);
      continue;
    }
    if (code !== 401 && code !== 409) {
      transientLaunchAttempts += 1;
      if (batchRunning || transientLaunchAttempts <= 12) {
        const waitMs = Math.min(30_000, 5_000 * (2 ** Math.min(3, transientLaunchAttempts - 1)));
        console.error(`[FreshBot] Telegram launch temporary fail (try ${transientLaunchAttempts}) — ${Math.round(waitMs / 1000)}s baad retry. Batch force-stop nahi hoga.`);
        try { bot.stop('retry-launch'); } catch {}
        await sleepMs(waitMs);
        continue;
      }
    }
    if (code === 409) {
      console.error('❌ Telegram 409 Conflict — isi BOT_TOKEN se bot ki DOOSRI copy pehle se chal rahi hai.');
      console.error('   Fix: purani copy band karo (doosra terminal/server/PC jahan bot chal raha ho),');
      console.error('   phir yahan npm start. Ek token = ek hi copy ek waqt par.');
      console.error('   (Agar bot Render par bhi chalta hai to wahan aur yahan se EK HI jagah chalao.)');
    } else if (code === 401) {
      console.error('❌ Telegram 401 — BOT_TOKEN revoke/galat. @BotFather se naya token lekar .env me daalo.');
    } else {
      console.error('[FreshBot] launch failed:', e?.stack || e?.message || e);
    }
    process.exit(1);
  }
}
