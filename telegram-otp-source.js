import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
// ===== 📨 SPARE TELEGRAM ACCOUNT — MTProto CLIENT INFRA =====
//
// Hamara normal Telegraf/Bot API bot kisi doosre Telegram bot ko message
// ya callback-click nahi bhej sakta. Isliye World Bot (@SwiggyByWorldBot)
// aur Gold Drop bots (@rajafuckbot, @GoldDropAi) se baat karne ke liye ek
// SPARE Telegram user account ko MTProto (Teleproto) se connect karna
// padta hai. Yahi client/lock sab share karte hain — ek hi session par
// do client = FLOOD_WAIT/session revoke.
//
// Number + OTP ka source hamesha Firebase pool hai (firebase-numbers.js:
// listPoolNumbers / fetchOtpCandidates / waitForOtpCode). Is file me koi
// OTP-bot system nahi hai — na number claim, na OTP polling, na koi
// bot profile.
//
// Session string poore Telegram account ka access hoti hai. Ye sirf
// Render env (TELEGRAM_SESSION) ya ignored local data/telegram.session me
// rakho — GitHub/chat me kabhi mat bhejo.

import { existsSync, readFileSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import * as roster from './telegram-account-roster.js';
import { classifyTelegramError } from './telegram-account-health.js';

export const DEFAULT_TELEGRAM_LOGIN_PHONE =
  String(process.env.TELEGRAM_LOGIN_PHONE || '').trim();

function firstEnv(env, keys) {
  for (const key of keys) {
    const value = String(env?.[key] ?? '').trim();
    if (value) return value;
  }
  return '';
}

export function getTelegramSessionFilePath(env = process.env) {
  const explicit = firstEnv(env, ['TELEGRAM_SESSION_FILE', 'TG_SESSION_FILE']);
  if (explicit) return explicit;
  const dataDir = String(env?.DATA_DIR || 'data').trim() || 'data';
  return `${dataDir.replace(/\/+$/, '')}/telegram.session`;
}

export function telegramSessionTag(env = process.env) {
  try {
    const cfg = getTelegramOtpConfig(env);
    const material = String(cfg?.session || '').trim();
    if (!material) return '';
    return createHash('sha1').update(material).digest('hex').slice(0, 10);
  } catch {
    return '';
  }
}

export function getTelegramApiCredentialsFilePath(env = process.env) {
  const explicit = firstEnv(env, ['TELEGRAM_API_CREDENTIALS_FILE', 'TG_API_CREDENTIALS_FILE']);
  if (explicit) return explicit;
  const dataDir = String(env?.DATA_DIR || 'data').trim() || 'data';
  return `${dataDir.replace(/\/+$/, '')}/telegram-api.json`;
}

function readStoredTelegramApiCredentials(filePath) {
  if (!filePath) return { apiId: 0, apiHash: '' };
  try {
    if (!existsSync(filePath)) return { apiId: 0, apiHash: '' };
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    const rawId = String(parsed?.apiId ?? parsed?.api_id ?? '').trim();
    return {
      apiId: /^\d+$/.test(rawId) ? Number(rawId) : 0,
      apiHash: String(parsed?.apiHash ?? parsed?.api_hash ?? '').trim(),
    };
  } catch {
    return { apiId: 0, apiHash: '' };
  }
}

function persistPrivateFile(filePath, content) {
  if (!filePath) return false;
  const dir = dirname(filePath);
  if (dir && dir !== '.') mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(filePath, 0o600); } catch {}
  return true;
}

export function saveTelegramApiCredentials(
  { apiId, apiHash } = {},
  { env = process.env, updateProcessEnv = true } = {}
) {
  const cleanId = /^\d+$/.test(String(apiId || '').trim()) ? Number(String(apiId).trim()) : 0;
  const cleanHash = String(apiHash || '').trim();
  if (!cleanId || !cleanHash) throw new Error('Valid Telegram API ID aur API hash chahiye.');
  const filePath = getTelegramApiCredentialsFilePath(env);
  persistPrivateFile(filePath, `${JSON.stringify({ apiId: cleanId, apiHash: cleanHash }, null, 2)}\n`);
  if (updateProcessEnv) {
    process.env.TELEGRAM_API_ID = String(cleanId);
    process.env.TELEGRAM_API_HASH = cleanHash;
  }
  return { ok: true, apiId: cleanId, apiHashPresent: true, apiCredentialsFile: filePath, apiCredentialsSource: 'file' };
}

export function saveTelegramSessionString(
  session,
  { env = process.env, persist = true, updateProcessEnv = true } = {}
) {
  const clean = String(session || '').trim();
  if (!clean) throw new Error('Telegram session string khali hai — login save nahi ho paya.');
  const filePath = getTelegramSessionFilePath(env);
  const persisted = persist ? persistPrivateFile(filePath, `${clean}\n`) : false;
  if (updateProcessEnv) process.env.TELEGRAM_SESSION = clean;
  return { ok: true, sessionFile: filePath, sessionSource: persisted ? 'file' : 'memory', persisted };
}

export function getTelegramOtpConfig(env = process.env) {
  const apiIdRaw = firstEnv(env, ['TELEGRAM_API_ID', 'TG_API_ID', 'TELEGRAM_APP_ID']);
  const envApiId = /^\d+$/.test(apiIdRaw) ? Number(apiIdRaw) : 0;
  const envApiHash = firstEnv(env, ['TELEGRAM_API_HASH', 'TG_API_HASH', 'TELEGRAM_APP_HASH']);
  const apiCredentialsFile = firstEnv(env, ['TELEGRAM_API_CREDENTIALS_FILE', 'TG_API_CREDENTIALS_FILE'])
    || (env === process.env ? getTelegramApiCredentialsFilePath(env) : '');
  const storedApi = readStoredTelegramApiCredentials(apiCredentialsFile);
  const apiId = envApiId || storedApi.apiId || 0;
  const apiHash = envApiHash || storedApi.apiHash || '';
  const apiCredentialsSource = (envApiId || envApiHash)
    ? ((storedApi.apiId || storedApi.apiHash) ? 'env+file' : 'env')
    : ((storedApi.apiId || storedApi.apiHash) ? 'file' : '');

  let session = firstEnv(env, ['TELEGRAM_SESSION', 'TELEGRAM_STRING_SESSION', 'TG_SESSION']);
  let sessionSource = session ? 'env' : '';
  const sessionFile = firstEnv(env, ['TELEGRAM_SESSION_FILE', 'TG_SESSION_FILE'])
    || (env === process.env ? getTelegramSessionFilePath(env) : '');
  if (!session && sessionFile) {
    try {
      if (existsSync(sessionFile)) {
        session = readFileSync(sessionFile, 'utf8').trim();
        if (session) sessionSource = 'file';
      }
    } catch {}
  }

  // Multi-account: TELEGRAM_SESSION_2.._8 ho to healthy account chuno.
  // Ek hi session ho to roster single-slot hai — behaviour bilkul purana.
  const accounts = roster.buildRoster(env, {
    fallbackSession: session,
    fallbackApiId: apiId,
    fallbackApiHash: apiHash,
  });
  let accountSlot = 0;
  let accountTag = accounts[0]?.tag || '';
  let accountCount = accounts.length;
  if (accounts.length > 1) {
    const picked = roster.pinnedAccountSlot() >= 0 && roster.isHealthy(roster.pinnedAccountSlot())
      ? roster.pinnedAccountSlot()
      : roster.nextHealthySlot(accounts);
    accountSlot = picked >= 0 ? picked : accounts[0].slot;
    const chosen = accounts.find((a) => a.slot === accountSlot) || accounts[0];
    if (chosen?.session) {
      session = chosen.session;
      sessionSource = 'roster';
      accountTag = chosen.tag;
    }
  }

  const missing = [];
  if (!apiId) missing.push('TELEGRAM_API_ID');
  if (!apiHash) missing.push('TELEGRAM_API_HASH');
  if (!session) missing.push('TELEGRAM_SESSION');

  return {
    apiId,
    apiHash,
    apiCredentialsFile,
    apiCredentialsSource,
    apiIdPresent: apiId > 0,
    apiHashPresent: Boolean(apiHash),
    sessionPresent: Boolean(session),
    session,
    sessionFile,
    sessionSource,
    configured: missing.length === 0,
    missing,
    accountSlot,
    accountTag,
    accountCount,
    accounts,
  };
}

export function isTelegramOtpConfigured(env = process.env) {
  return getTelegramOtpConfig(env).configured;
}

// Spare-account status (sync) — number/OTP yahan se nahi aate; ye sirf
// spare Telegram account (World Bot / offer claims) ki haalat batata hai.
// Koi OTP-bot field nahi: no bot username / profile / label.
export function getTelegramOtpStatus(env = process.env) {
  try {
    const config = getTelegramOtpConfig(env);
    return {
      configured: Boolean(config.configured),
      missing: [...(config.missing || [])],
      sessionPresent: Boolean(config.sessionPresent),
      sessionSource: config.sessionSource || '',
      accountTag: config.accountTag || '',
      accountCount: config.accountCount || 0,
      connected: Boolean(providerState.connected),
      authorized: Boolean(providerState.authorized),
      me: providerState.meLabel || '',
      loginInProgress: Boolean(providerState.loginInProgress),
      lastError: providerState.lastError || '',
    };
  } catch (e) {
    return {
      configured: false, missing: [], sessionPresent: false, sessionSource: '',
      accountTag: '', accountCount: 0, connected: false, authorized: false,
      me: '', loginInProgress: false, lastError: String(e?.message || e),
    };
  }
}

export function resolveNumberSourceMode({ env = process.env, telegramSetting = false } = {}) {
  // Number/OTP source hamesha Firebase pool hai — Telegram OTP-bot system
  // hata diya gaya hai. Spare Telegram account sirf World Bot / offer
  // claims ke liye hai, number/OTP ke liye nahi.
  return 'firebase';
}

export function telegramOtpSetupHintLines(configOrEnv) {
  const config = configOrEnv && Array.isArray(configOrEnv.missing)
    ? configOrEnv
    : getTelegramOtpConfig(configOrEnv || process.env);
  return [
    `! <b>Telegram spare-account setup pending hai.</b>`,
    config.missing.length ? `› Missing: ${config.missing.map((k) => `<code>${k}</code>`).join(' · ')}` : '',
    ``,
    `› Number + OTP hamesha <b>Firebase pool</b> se aate hain — iske liye Settings → Firebase Sources check karo.`,
    `› <b>Recommended:</b> World Bot / offer claims ke liye <b>⚙️ Settings → Add Telegram Account</b> dabao aur spare/faltu account yahin login karo.`,
    `› <b>1)</b> Agar Render env me API ID/hash nahi hai, <code>my.telegram.org</code> se spare-account API app ready rakho — bot private chat me sirf wohi maangega.`,
    `› <b>2)</b> Phir spare-account phone, Telegram login code aur agar 2FA ho to password lagega. Input messages delete karne ki koshish hogi; session chat me kabhi nahi dikhegi.`,
    `› <b>Safer fallback:</b> local PC par <code>npm run telegram:login</code>, phir session ko Render <code>TELEGRAM_SESSION</code> env me daalo.`,
    `› Render free disk restart/redeploy par mit sakti hai — long-term ke liye env session zyada durable hai.`,
    ``,
    `⚠️ Session string = poora Telegram account access. GitHub/chat me mat bhejo; spare account hi use karo, main account nahi.`,
  ].filter(Boolean);
}


const SMALL_CAPS_MAP = {
  'ᴀ': 'A', 'ʙ': 'B', 'ᴄ': 'C', 'ᴅ': 'D', 'ᴇ': 'E', 'ꜰ': 'F', 'ɢ': 'G',
  'ʜ': 'H', 'ɪ': 'I', 'ᴊ': 'J', 'ᴋ': 'K', 'ʟ': 'L', 'ᴍ': 'M', 'ɴ': 'N',
  'ᴏ': 'O', 'ᴘ': 'P', 'ʀ': 'R', 'ꜱ': 'S', 'ᴛ': 'T', 'ᴜ': 'U', 'ᴠ': 'V',
  'ᴡ': 'W', 'ʏ': 'Y', 'ᴢ': 'Z',
};

export function normalizeTelegramFancyText(text = '') {
  const decomposed = String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  return [...decomposed].map((ch) => SMALL_CAPS_MAP[ch] || ch).join('');
}

export function telegramMessageText(message) {
  try { return String(message?.text || message?.message || message?.rawText || ''); } catch { return ''; }
}

export function telegramMessageId(message) {
  const raw = message?.id;
  if (typeof raw === 'bigint') return Number(raw);
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}


// ---------------------------------------------------------------------------
// Teleproto user-client singleton
// ---------------------------------------------------------------------------

let teleprotoPromise = null;
let clientPromise = null;
let clientRef = null;
let entityRef = null;
let entityCacheKey = '';
let lockTail = Promise.resolve();


const providerState = {
  connected: false,
  authorized: false,
  loginInProgress: false,
  meLabel: '',
  lastError: '',
  lastActionAt: 0,
  lastCheckedAt: 0,
};


export function isTelegramLoginInProgress() {
  return Boolean(providerState.loginInProgress);
}

export function normalizeTelegramLoginPhone(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const hadPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  if (hadPlus) return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : '';
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  // Country code ke saath diye gaye non-Indian numbers bhi E.164 me rehne do.
  if (digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return '';
}

function setLastError(error) {
  const classified = classifyTelegramError(error);
  const raw = String(error?.message || error || '').slice(0, 190);
  providerState.lastErrorCode = classified.code;
  providerState.lastErrorHint = classified.hint;
  providerState.lastErrorLabel = classified.label;
  providerState.lastError = classified.code && classified.code !== 'UNKNOWN'
    ? `${classified.label} — ${raw}`
    : raw.slice(0, 220);
}


// ---------------------------------------------------------------------------
// Generic spare-account session hook — World Bot / Gold Drop bots ISI
// client/lock par chalte hain. Ek hi session par do client =
// FLOOD_WAIT/session revoke, isliye lock shared.
// ---------------------------------------------------------------------------

export function withTelegramUserClient(fn) {
  return withTelegramLock(async () => {
    const { client, config } = await ensureClientUnlocked();
    return fn({ client, config });
  });
}

export async function telegramUserClientStatus() {
  try {
    const config = getTelegramOtpConfig();
    return {
      configured: Boolean(config.configured),
      missing: [...(config.missing || [])],
      connected: Boolean(providerState.connected),
      authorized: Boolean(providerState.authorized),
      me: providerState.meLabel || '',
      loginInProgress: Boolean(providerState.loginInProgress),
      lastError: providerState.lastError || '',
    };
  } catch (e) {
    return { configured: false, missing: [], connected: false, authorized: false, me: '', loginInProgress: false, lastError: String(e?.message || e) };
  }
}

const telegramLockCtx = new AsyncLocalStorage();
const TELEGRAM_LOCK_TOKEN = Symbol('telegram-lock-owner');
let telegramLockWaiters = 0;

export function telegramLockState() {
  return {
    inside: telegramLockCtx.getStore() === TELEGRAM_LOCK_TOKEN,
    waiters: telegramLockWaiters,
  };
}

async function withTelegramLock(fn) {
  if (telegramLockCtx.getStore() === TELEGRAM_LOCK_TOKEN) {
    // Same async context — pehle se humare paas lock hai.
    console.log('[TelegramLock] ↪︎ re-entrant call (deadlock se bachaav)');
    return fn();
  }
  const previous = lockTail.catch(() => {});
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  lockTail = previous.then(() => gate);
  telegramLockWaiters += 1;
  try {
    await previous;
  } finally {
    telegramLockWaiters = Math.max(0, telegramLockWaiters - 1);
  }
  try {
    return await telegramLockCtx.run(TELEGRAM_LOCK_TOKEN, fn);
  } finally {
    release();
  }
}

export async function _withTelegramLockForTests(fn) {
  return withTelegramLock(fn);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

async function sleepInterruptibly(ms, shouldAbort) {
  const end = Date.now() + Math.max(0, Number(ms) || 0);
  while (Date.now() < end) {
    if (typeof shouldAbort === 'function' && shouldAbort()) return;
    await sleep(Math.min(250, end - Date.now()));
  }
}

async function loadTeleproto() {
  if (!teleprotoPromise) {
    teleprotoPromise = Promise.all([
      import('teleproto'),
      import('teleproto/sessions'),
      import('teleproto/tl/generated/api.js'),
    ]).then(([main, sessions, apiMod]) => {
      // ⚡ CodeSettings patch — Telegram login code SMS par aana zaroori hai.
      // teleproto ke requestCode() me `new Api.CodeSettings({})` hardcoded hai,
      // jisse server khud delivery type (app/call/SMS) decide karta hai.
      // forceSMS sirf tab kaam karta hai jab server pehle se SMS offer karta hai.
      //
      // ⚠️ DHAYAN RAHE: TL serializer (`fieldCodec.js` → `isAbsent()`) ke karan
      // `false` bhi "absent" maanta hai boolean flag fields ke liye. Isliye
      // `allowAppHash = false` etc. set karne ka koi asar nahi — serializer
      // unhe skip karta hai. Patch sirf `appSandbox` (Bool type) par kaam karta
      // hai, jo SMS delivery se related nahi hai.
      //
      // Sahi fix: `client.invoke` ko wrap karke `SendCode` response intercept
      // karta hai. Agar code SMS nahi aaya (app/call/firebase), to forced
      // `ResendCode` se dobara SMS request karta hai. Yeh `forceSMS` se bhi
      // zyada reliable hai kyunki yeh server ki `nextType` limitation se
      // baahar nikal kar directly ResendCode bhejta hai.
      try {
        const CodeSettings = apiMod.Api?.CodeSettings;
        if (CodeSettings && !CodeSettings.__smsPatched) {
          const origCtor = CodeSettings;
          CodeSettings.__smsPatched = true;
          const patched = function CodeSettingsSmsOnly(...args) {
            const inst = new origCtor(...args);
            // TL serializer `false` ko absent maanta hai boolean flags ke liye,
            // isliye inhe explicitly set karne ka asar nahi. Par `appSandbox`
            // Bool type hai — yahan `false` serialized hota hai.
            inst.appSandbox = false;
            return inst;
          };
          patched.prototype = origCtor.prototype;
          Object.assign(patched, origCtor);
          apiMod.Api.CodeSettings = patched;
        }
      } catch {
        // Patch fail to normal flow chale — invoke wrapper forceSMS try karega
      }
      return {
        TelegramClient: main.TelegramClient,
        StringSession: sessions.StringSession,
        apiMod,
      };
    });
  }
  return teleprotoPromise;
}

export async function createTelegramUserClient(sessionString = '', config = getTelegramOtpConfig()) {
  const cfg = config && (config.apiHash !== undefined || config.apiId !== undefined)
    ? config
    : getTelegramOtpConfig(config || process.env);
  if (!cfg.apiId || !cfg.apiHash) {
    throw new Error('TELEGRAM_API_ID / TELEGRAM_API_HASH missing hai (my.telegram.org se spare account ki API app banao)');
  }
  const { TelegramClient, StringSession, apiMod } = await loadTeleproto();
  const client = new TelegramClient(new StringSession(String(sessionString || '')), cfg.apiId, cfg.apiHash, {
    connectionRetries: 3,
    requestRetries: 2,
    autoReconnect: true,
    reconnectRetries: 3,
    floodSleepThreshold: 20,
    deviceModel: 'Swiggy Fresh Spare Client',
    systemVersion: process.version,
    appVersion: '1.0.0',
    langCode: 'en',
    systemLangCode: 'en',
  });

  // ⚡ Invoke wrapper — SendCode response intercept karke SMS-only enforce karta hai.
  // teleproto ke preferSms() sirf tab kaam karta hai jab server ki `nextType`
  // SMS ho. Agar server app/call/firebase bhejta hai aur nextType SMS nahi hai,
  // to forceSMS bekaar ho jata hai. Is wrapper se hum direct ResendCode bhejte
  // hain agar SendCode ka response SMS nahi hai — server ko dobara SMS ke liye
  // force karta hai.
  const originalInvoke = client.invoke.bind(client);
  let smsForceAttempted = false;
  client.invoke = async (request) => {
    try {
      const result = await originalInvoke(request);
      // Agar yeh auth.SendCode request tha aur result SentCode hai
      if (request?.className === 'SendCode' && result) {
        const Api = apiMod?.Api;
        if (Api && result instanceof Api.auth?.SentCode) {
          const isSms = result.type instanceof Api.auth?.SentCodeTypeSms;
          if (!isSms && !smsForceAttempted) {
            smsForceAttempted = true;
            console.log('[TelegramLogin] ⚡ SendCode response SMS nahi — ResendCode se SMS enforce kar raha');
            try {
              const resendResult = await originalInvoke(new Api.auth.ResendCode({
                phoneNumber: request.phoneNumber,
                phoneCodeHash: result.phoneCodeHash,
              }));
              // ResendCode bhi SMS nahi laya to wapas original result de do
              if (resendResult instanceof Api.auth?.SentCode
                && resendResult.type instanceof Api.auth?.SentCodeTypeSms) {
                return resendResult;
              }
              console.warn('[TelegramLogin] ⚠️ ResendCode se bhi SMS nahi aaya — original result use kar raha');
            } catch (resendErr) {
              console.warn('[TelegramLogin] ⚠️ ResendCode fail:', String(resendErr?.message || resendErr).slice(0, 120));
            }
          }
        }
      }
      return result;
    } finally {
      // Next SendCode attempt pe reset karo
      if (request?.className === 'SendCode') {
        smsForceAttempted = false;
      }
    }
  };

  return client;
}

export function _isTelegramClientConnectionError(error) {
  const msg = String(error?.message || error || '');
  return /(AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED|not connected|disconnected|Connection closed|ECONNRESET|EPIPE|socket|timed?\s*out|timeout|network)/i.test(msg);
}

function invalidateClient(error) {
  if (!_isTelegramClientConnectionError(error)) return;
  clientRef = null;
  clientPromise = null;
  entityRef = null;
  entityCacheKey = '';
  providerState.connected = false;
  providerState.authorized = false;
}

function telegramClientLooksConnected(client) {
  if (!client) return false;
  try {
    if (typeof client.connected === 'boolean') return client.connected;
    if (typeof client._connected === 'boolean') return client._connected;
    if (typeof client.isConnected === 'function') return Boolean(client.isConnected());
  } catch {}
  return true;
}

export { telegramClientLooksConnected as _telegramClientLooksConnected };

async function ensureClientUnlocked() {
  if (providerState.loginInProgress) {
    throw new Error('Telegram account login chal raha hai — pehle Add Telegram Account complete ya cancel karo.');
  }
  const config = getTelegramOtpConfig();
  if (!config.configured) {
    throw new Error(`Telegram spare-account setup missing hai: ${config.missing.join(', ')}`);
  }
  if (clientRef && providerState.connected && telegramClientLooksConnected(clientRef)) return { client: clientRef, config };
  if (clientRef && !telegramClientLooksConnected(clientRef)) {
    // Render/network jhatke ke baad Teleproto socket mar sakta hai lekin
    // providerState purana connected=true dikhata rehta tha — phir har
    // claim wahi murda client use karke batch ko exhausted bana deta tha.
    clientRef = null;
    clientPromise = null;
    entityRef = null;
    entityCacheKey = '';
    providerState.connected = false;
    providerState.authorized = false;
  }
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    const client = await createTelegramUserClient(config.session, config);
    await client.connect();
    const authorized = await client.checkAuthorization();
    if (!authorized) {
      // Auth fail = ye account (session) mara hua hai — roster me mark karo
      // taaki agla kaam doosra spare account uthaye, batch na ruke.
      roster.markAccountFailure(config.accountSlot, new Error('AUTH_KEY_UNREGISTERED session authorized nahi'));
      throw new Error('Telegram session authorized nahi hai — Settings → Add Telegram Account se spare account dobara login karo (ya local fallback: npm run telegram:login)');
    }
    let meLabel = '';
    try {
      const me = await client.getMe();
      meLabel = me?.username ? `@${me.username}` : [me?.firstName, me?.lastName].filter(Boolean).join(' ');
    } catch {}
    clientRef = client;
    roster.markAccountHealthy(config.accountSlot, { me: meLabel });
    Object.assign(providerState, {
      connected: true,
      authorized: true,
      meLabel,
      accountSlot: config.accountSlot,
      accountTag: config.accountTag,
      lastError: '',
      lastCheckedAt: Date.now(),
    });
    return { client, config };
  })().catch((error) => {
    clientPromise = null;
    clientRef = null;
    entityRef = null;
    entityCacheKey = '';
    providerState.connected = false;
    providerState.authorized = false;
    setLastError(error);
    throw error;
  });
  return clientPromise;
}

// Account badalne ke liye client band karo (ek hi waqt par ek account).
async function resetClientForSlotSwitch(reason = 'account-rotate') {
  try { await clientRef?.disconnect?.(); } catch {}
  clientRef = null;
  clientPromise = null;
  entityRef = null;
  entityCacheKey = '';
  providerState.connected = false;
  providerState.authorized = false;
  providerState.lastActionAt = Date.now();
}


function telegramLoginAbortError() {
  const error = new Error('Telegram account login cancel/timeout ho gaya.');
  error.code = 'TELEGRAM_LOGIN_ABORTED';
  return error;
}

function telegramAccountLabel(user) {
  if (!user || typeof user !== 'object') return '';
  if (user.username) return `@${String(user.username).replace(/^@+/, '')}`;
  return [user.firstName, user.lastName].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
}

function normalizeTelegramFirstAndLastNames(value) {
  if (Array.isArray(value)) {
    return [String(value[0] || '').trim() || 'Telegram', String(value[1] || '').trim()];
  }
  if (value && typeof value === 'object') {
    return [
      String(value.firstName || value.first_name || value.first || '').trim() || 'Telegram',
      String(value.lastName || value.last_name || value.last || '').trim(),
    ];
  }
  const clean = String(value || '').trim();
  if (!clean) return ['Telegram', ''];
  const splitAt = clean.indexOf(' ');
  return splitAt > 0
    ? [clean.slice(0, splitAt).trim(), clean.slice(splitAt + 1).trim()]
    : [clean, ''];
}

export async function loginTelegramUserInteractive(callbacks = {}, opts = {}) {
  if (providerState.loginInProgress) {
    throw new Error('Telegram account login pehle se chal raha hai — pehle use complete ya cancel karo.');
  }
  if (typeof callbacks?.phoneNumber !== 'function' || typeof callbacks?.phoneCode !== 'function') {
    throw new Error('Telegram login ke liye phoneNumber aur phoneCode callbacks chahiye.');
  }

  providerState.loginInProgress = true;
  providerState.lastError = '';

  let loginClient = null;
  let result = null;
  const throwIfAborted = () => {
    if (typeof opts.shouldAbort === 'function' && opts.shouldAbort()) throw telegramLoginAbortError();
  };

  try {
    result = await withTelegramLock(async () => {
      await disconnectTelegramUserClient();
      throwIfAborted();

      const env = opts.env || process.env;
      let config = getTelegramOtpConfig(env);
      const providedApiId = opts.apiId !== undefined && opts.apiId !== null && String(opts.apiId).trim() !== '';
      const providedApiHash = opts.apiHash !== undefined && opts.apiHash !== null && String(opts.apiHash).trim() !== '';
      const apiId = providedApiId
        ? (/^\d+$/.test(String(opts.apiId).trim()) ? Number(String(opts.apiId).trim()) : 0)
        : config.apiId;
      const apiHash = providedApiHash ? String(opts.apiHash).trim() : config.apiHash;

      if ((providedApiId || providedApiHash) && opts.persistApiCredentials !== false) {
        saveTelegramApiCredentials(
          { apiId, apiHash },
          { env, updateProcessEnv: opts.updateProcessEnv !== false }
        );
        config = getTelegramOtpConfig(process.env);
      }

      config = {
        ...config,
        apiId: Number(apiId) || 0,
        apiHash: String(apiHash || ''),
        session: '',
        sessionPresent: false,
        configured: Boolean(apiId && apiHash),
      };
      if (!config.apiId || !config.apiHash) {
        throw new Error('TELEGRAM_API_ID / TELEGRAM_API_HASH missing hai. Add Telegram Account me my.telegram.org wali API app ki details chahiye hongi.');
      }

      loginClient = await createTelegramUserClient('', config);
      throwIfAborted();

      let loginPhone = '';
      await loginClient.start({
        // forceSMS: Telegram server SMS nahi, app/calls me code bhej sakta hai.
        // Spare account par SMS receive hona zaroori hai — force SMS karo.
        forceSMS: true,
        phoneNumber: async () => {
          throwIfAborted();
          const value = await callbacks.phoneNumber();
          throwIfAborted();
          loginPhone = normalizeTelegramLoginPhone(value);
          if (!loginPhone) {
            throw new Error('Spare Telegram account ka valid phone number chahiye (Indian 10-digit ya country code ke saath).');
          }
          return loginPhone;
        },
        phoneCode: async (...args) => {
          throwIfAborted();
          const value = await callbacks.phoneCode(...args);
          throwIfAborted();
          const code = String(value ?? '').replace(/[\s-]+/g, '').trim();
          if (!code) throw new Error('Telegram login code khali hai.');
          return code;
        },
        password: async (hint) => {
          throwIfAborted();
          if (typeof callbacks.password !== 'function') {
            throw new Error('Is spare Telegram account par 2FA ON hai — login ke liye 2FA password chahiye.');
          }
          const value = await callbacks.password(hint);
          throwIfAborted();
          const password = String(value ?? '');
          if (!password) throw new Error('Telegram 2FA password khali hai.');
          return password;
        },
        firstAndLastNames: async (...args) => {
          throwIfAborted();
          const callback = typeof callbacks.firstAndLastNames === 'function'
            ? callbacks.firstAndLastNames
            : (typeof opts.firstAndLastNames === 'function' ? opts.firstAndLastNames : null);
          const value = callback ? await callback(...args) : null;
          throwIfAborted();
          return normalizeTelegramFirstAndLastNames(value);
        },
        onError: async (error) => {
          setLastError(error);
          if (typeof opts.shouldAbort === 'function' && opts.shouldAbort()) return true;
          if (typeof callbacks.onError !== 'function') return false;
          try {
            return await callbacks.onError(error);
          } catch {
            return true;
          }
        },
      });

      throwIfAborted();
      const session = String(loginClient.session?.save?.() || '').trim();
      if (!session) throw new Error('Login ke baad Telegram session khali mili — dobara try karo.');

      let me = '';
      try { me = telegramAccountLabel(await loginClient.getMe()); } catch {}
      throwIfAborted();

      const saved = saveTelegramSessionString(session, {
        env,
        persist: opts.persistSession !== false,
        updateProcessEnv: opts.updateProcessEnv !== false,
      });

      Object.assign(providerState, {
        connected: false,
        authorized: true,
        meLabel: me,
        lastError: '',
        lastCheckedAt: Date.now(),
      });

      return {
        ok: true,
        me,
        accountLabel: me,
        phone: loginPhone,
        sessionFile: saved.sessionFile,
        sessionSource: saved.sessionSource,
        persisted: saved.persisted,
      };
    });

    return result;
  } catch (error) {
    setLastError(error);
    throw error;
  } finally {
    try { await loginClient?.disconnect?.(); } catch {}
    clientRef = null;
    clientPromise = null;
    entityRef = null;
    entityCacheKey = '';
    providerState.connected = false;
    providerState.loginInProgress = false;
    if (result) {
      providerState.authorized = true;
      providerState.meLabel = result.me || providerState.meLabel;
    } else {
      providerState.authorized = false;
    }
  }
}

export async function clearTelegramSessionString({
  env = process.env,
  deleteFile = true,
  clearProcessEnv = true,
} = {}) {
  if (providerState.loginInProgress) {
    throw new Error('Telegram account login chal raha hai — pehle use complete ya cancel karo.');
  }

  return withTelegramLock(async () => {
    const before = getTelegramOtpConfig(env);
    await disconnectTelegramUserClient();

    const sessionFile = before.sessionFile || getTelegramSessionFilePath(env);
    let removedFile = false;
    if (deleteFile && sessionFile) {
      removedFile = existsSync(sessionFile);
      try { rmSync(sessionFile, { force: true }); } catch { removedFile = false; }
      if (removedFile && existsSync(sessionFile)) removedFile = false;
    }

    const removedEnvKeys = [];
    if (clearProcessEnv) {
      for (const key of ['TELEGRAM_SESSION', 'TELEGRAM_STRING_SESSION', 'TG_SESSION']) {
        if (Object.prototype.hasOwnProperty.call(process.env, key)) {
          delete process.env[key];
          removedEnvKeys.push(key);
        }
        if (env && env !== process.env && Object.prototype.hasOwnProperty.call(env, key)) {
          delete env[key];
          if (!removedEnvKeys.includes(key)) removedEnvKeys.push(key);
        }
      }
    }

    Object.assign(providerState, {
      connected: false,
      authorized: false,
      meLabel: '',
      lastError: '',
      lastCheckedAt: Date.now(),
    });

    return {
      ok: true,
      sessionFile,
      removedFile,
      removedEnv: removedEnvKeys.length > 0,
      removedEnvKeys,
      previousSessionSource: before.sessionSource || '',
      envSessionMayReturnAfterRestart: before.sessionSource === 'env',
    };
  });
}

export async function clearTelegramApiCredentials({
  env = process.env,
  deleteFile = true,
  clearProcessEnv = true,
} = {}) {
  if (providerState.loginInProgress) {
    throw new Error('Telegram account login chal raha hai — pehle use complete ya cancel karo.');
  }

  return withTelegramLock(async () => {
    if (providerState.loginInProgress) {
      throw new Error('Telegram account login chal raha hai — pehle use complete ya cancel karo.');
    }
    const before = getTelegramOtpConfig(env);
    await disconnectTelegramUserClient();

    const apiCredentialsFile = before.apiCredentialsFile || getTelegramApiCredentialsFilePath(env);
    let removedFile = false;
    if (deleteFile && apiCredentialsFile) {
      const fileExisted = existsSync(apiCredentialsFile);
      try { rmSync(apiCredentialsFile, { force: true }); } catch {}
      if (existsSync(apiCredentialsFile)) {
        throw new Error('Telegram API credentials file remove nahi ho payi. File permissions/path check karein.');
      }
      removedFile = fileExisted;
    }

    const envKeys = [
      'TELEGRAM_API_ID', 'TG_API_ID', 'TELEGRAM_APP_ID',
      'TELEGRAM_API_HASH', 'TG_API_HASH', 'TELEGRAM_APP_HASH',
    ];
    for (let slot = 2; slot <= roster.MAX_ROSTER_ACCOUNTS; slot++) {
      envKeys.push(
        `TELEGRAM_API_ID_${slot}`, `TG_API_ID_${slot}`,
        `TELEGRAM_API_HASH_${slot}`, `TG_API_HASH_${slot}`,
      );
    }

    const removedEnvKeys = [];
    if (clearProcessEnv) {
      for (const key of envKeys) {
        if (Object.prototype.hasOwnProperty.call(process.env, key)) {
          delete process.env[key];
          removedEnvKeys.push(key);
        }
        if (env && env !== process.env && Object.prototype.hasOwnProperty.call(env, key)) {
          delete env[key];
          if (!removedEnvKeys.includes(key)) removedEnvKeys.push(key);
        }
      }
    }

    Object.assign(providerState, {
      connected: false,
      authorized: false,
      meLabel: '',
      lastError: '',
      lastCheckedAt: Date.now(),
    });

    return {
      ok: true,
      apiCredentialsFile,
      removedFile,
      removedEnv: removedEnvKeys.length > 0,
      removedEnvKeys,
      previousApiCredentialsSource: before.apiCredentialsSource || '',
      envCredentialsMayReturnAfterRestart: String(before.apiCredentialsSource || '').includes('env'),
    };
  });
}

export async function disconnectTelegramUserClient() {
  const client = clientRef;
  clientRef = null;
  clientPromise = null;
  entityRef = null;
  entityCacheKey = '';
  providerState.connected = false;
  providerState.authorized = false;
  // loginInProgress lock reset karo — purana failed/interrupted login
  // is lock ko stuck kar sakta tha, jisse spare account add hamesha block
  // ho jata tha. Disconnect ke saath lock bhi khol do.
  providerState.loginInProgress = false;
  try { await client?.disconnect?.(); } catch {}
}

export async function forceClearTelegramLoginLock() {
  await disconnectTelegramUserClient();
}

// ---------------------------------------------------------------------------
// 🔍 Account audit — har spare account ko alag-alag test karo.
//   npm run telegram:audit
// Ye batata hai kaun sa account (a) connect hota hai, (b) authorized hai,
// (c) kaun sa account (getMe) hai. Number/OTP ka audit yahan nahi hota —
// woh Firebase pool ka kaam hai.
// Yhi "kaun sa account kharab hai" ka seedha jawab hai.
// ---------------------------------------------------------------------------
export async function auditTelegramAccounts() {
  const base = getTelegramOtpConfig();
  const accounts = base.accounts || [];
  const results = [];
  if (!accounts.length) {
    return [{ slot: 0, tag: '', ok: false, stage: 'config', error: 'Koi TELEGRAM_SESSION set nahi hai' }];
  }
  for (const account of accounts) {
    roster.pinSlot(account.slot);
    await resetClientForSlotSwitch(`audit-slot-${account.slot}`);
    const row = {
      slot: account.slot,
      label: `account ${account.slot + 1}`,
      envKey: account.envKey,
      tag: account.tag,
      ok: false,
      stage: 'connect',
      me: '',
      currentPhone: '',
      buttons: [],
      error: '',
      code: '',
      hint: '',
    };
    try {
      const me = await withTelegramLock(async () => {
        const { client } = await ensureClientUnlocked();
        let label = '';
        try { label = telegramAccountLabel(await client.getMe()); } catch {}
        return label;
      });
      row.ok = true;
      row.stage = 'ready';
      row.me = me || providerState.meLabel || '';
      roster.markAccountHealthy(account.slot, { me: row.me });
    } catch (error) {
      const classified = classifyTelegramError(error);
      row.error = String(error?.message || error || '').slice(0, 200);
      row.code = classified.code;
      row.hint = classified.hint;
      row.stage = classified.kind === 'dead' || classified.kind === 'blocked' ? 'dead' : classified.kind;
      roster.markAccountFailure(account.slot, error);
    } finally {
      await resetClientForSlotSwitch(`audit-end-${account.slot}`);
    }
    results.push(row);
  }
  roster.unpinSlot();
  return results;
}

export function _resetTelegramOtpSourceForTests() {
  clientRef = null;
  clientPromise = null;
  entityRef = null;
  entityCacheKey = '';
  Object.assign(providerState, {
    connected: false,
    authorized: false,
    loginInProgress: false,
    meLabel: '',
    lastError: '',
    lastActionAt: 0,
    lastCheckedAt: 0,
  });
}

