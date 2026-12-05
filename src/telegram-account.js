// ===== 📨 SPARE TELEGRAM ACCOUNT — MTProto user client =====
//
// Hamara normal Bot API bot kisi doosre Telegram bot ko message ya
// button-click nahi bhej sakta. Isliye @Bigcityofferbot se baat karne ke
// liye ek SPARE Telegram user account ko MTProto (teleproto) se connect
// karna padta hai. Yahi client/lock sab share karte hain — ek hi session
// par do client = FLOOD_WAIT / session revoke.
//
// Session string = poora Telegram account access. Ye sirf Railway env
// (TELEGRAM_SESSION) ya ignored local data/telegram.session me rakho —
// GitHub/chat me kabhi mat bhejo (sirf owner ki private chat me, uske
// apne tap par, copy karne ke liye dikhai ja sakti hai).
//
// API ID/hash: env FIRST (TELEGRAM_API_ID / TELEGRAM_API_HASH). Env me set
// ho to bot chat me ye KABHI nahi maangega — purana bug (hint text me
// "will be asked" likha rehta tha) yahan nahi hai.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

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

export function saveTelegramApiCredentials({ apiId, apiHash } = {}, { env = process.env } = {}) {
  const cleanId = /^\d+$/.test(String(apiId || '').trim()) ? Number(String(apiId).trim()) : 0;
  const cleanHash = String(apiHash || '').trim();
  if (!cleanId || !cleanHash) throw new Error('Valid Telegram API ID aur API hash chahiye.');
  const filePath = getTelegramApiCredentialsFilePath(env);
  persistPrivateFile(filePath, `${JSON.stringify({ apiId: cleanId, apiHash: cleanHash }, null, 2)}\n`);
  process.env.TELEGRAM_API_ID = String(cleanId);
  process.env.TELEGRAM_API_HASH = cleanHash;
  return { ok: true, apiId: cleanId, apiHashPresent: true, apiCredentialsFile: filePath, apiCredentialsSource: 'file' };
}

export function saveTelegramSessionString(session, { env = process.env, persist = true } = {}) {
  const clean = String(session || '').trim();
  if (!clean) throw new Error('Telegram session string khali hai — login save nahi ho paya.');
  const filePath = getTelegramSessionFilePath(env);
  const persisted = persist ? persistPrivateFile(filePath, `${clean}\n`) : false;
  process.env.TELEGRAM_SESSION = clean;
  return { ok: true, sessionFile: filePath, sessionSource: persisted ? 'file' : 'memory', persisted };
}

// Session ka tag (sha1 ke pehle 10 chars) — log/diagnose ke liye, bina
// session dikhaye.
export function telegramSessionTag(env = process.env) {
  try {
    const cfg = getTelegramConfig(env);
    const material = String(cfg?.session || '').trim();
    if (!material) return '';
    return createHash('sha1').update(material).digest('hex').slice(0, 10);
  } catch {
    return '';
  }
}

export function getTelegramConfig(env = process.env) {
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
  };
}

export function isTelegramConfigured(env = process.env) {
  return getTelegramConfig(env).configured;
}

// Env-aware hint lines — API ID/hash env me set ho to kabhi "will be
// asked" mat likho (purana bug). Sirf jo missing hai wahi batao.
export function telegramSetupHintLines(configOrEnv) {
  const config = configOrEnv && Array.isArray(configOrEnv.missing)
    ? configOrEnv
    : getTelegramConfig(configOrEnv || process.env);
  const lines = [];
  if (config.missing.length) {
    lines.push('! <b>Telegram spare-account setup pending hai.</b>');
    lines.push(`› Missing: ${config.missing.map((k) => `<code>${k}</code>`).join(' · ')}`);
    lines.push('');
  }
  if (config.apiIdPresent && config.apiHashPresent) {
    lines.push(`› API ID/hash <b>env me set hain</b> (source: ${config.apiCredentialsSource || 'env'}) — bot ye dobara nahi maangega.`);
  } else {
    lines.push('› API ID/hash env me nahi hain — <code>my.telegram.org</code> se spare-account API app banao; bot private chat me sirf tab maangega jab env me na ho.');
  }
  lines.push('› Number + OTP hamesha <b>Firebase pool</b> se aate hain — spare account sirf @Bigcityofferbot se baat karne ke liye hai.');
  lines.push('› Login me chahiye: spare-account phone number, Telegram login code, aur 2FA ho to password. Input messages delete karne ki koshish hogi; session chat me kabhi nahi dikhegi.');
  lines.push('› <b>Durable session:</b> login ke baad session file me save hoti hai — Railway pe har deploy ke baad dobara login na karna pade, isliye session ko <code>TELEGRAM_SESSION</code> env var me daalo (Settings → Telegram Account → Session copy karo).');
  lines.push('');
  lines.push('⚠️ Session string = poora Telegram account access. GitHub/chat me mat bhejo; spare account hi use karo, main account nahi.');
  return lines;
}

// ---------------------------------------------------------------------------
// Teleproto user-client singleton + lock
// ---------------------------------------------------------------------------
let teleprotoPromise = null;
let clientPromise = null;
let clientRef = null;
let lockTail = Promise.resolve();
const telegramLockCtx = new AsyncLocalStorage();
const TELEGRAM_LOCK_TOKEN = Symbol('telegram-lock-owner');
let telegramLockWaiters = 0;

const providerState = {
  connected: false,
  authorized: false,
  loginInProgress: false,
  meLabel: '',
  lastError: '',
  lastCheckedAt: 0,
};

export function getTelegramStatus(env = process.env) {
  try {
    const config = getTelegramConfig(env);
    return {
      configured: Boolean(config.configured),
      missing: [...(config.missing || [])],
      apiIdPresent: Boolean(config.apiIdPresent),
      apiHashPresent: Boolean(config.apiHashPresent),
      apiCredentialsSource: config.apiCredentialsSource || '',
      sessionPresent: Boolean(config.sessionPresent),
      sessionSource: config.sessionSource || '',
      sessionTag: telegramSessionTag(env),
      connected: Boolean(providerState.connected),
      authorized: Boolean(providerState.authorized),
      me: providerState.meLabel || '',
      loginInProgress: Boolean(providerState.loginInProgress),
      lastError: providerState.lastError || '',
    };
  } catch (e) {
    return {
      configured: false, missing: [], apiIdPresent: false, apiHashPresent: false,
      apiCredentialsSource: '', sessionPresent: false, sessionSource: '', sessionTag: '',
      connected: false, authorized: false, me: '', loginInProgress: false,
      lastError: String(e?.message || e),
    };
  }
}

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
  if (digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return '';
}

async function withTelegramLock(fn) {
  if (telegramLockCtx.getStore() === TELEGRAM_LOCK_TOKEN) return fn();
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

export function telegramLockState() {
  return { inside: telegramLockCtx.getStore() === TELEGRAM_LOCK_TOKEN, waiters: telegramLockWaiters };
}

async function loadTeleproto() {
  if (!teleprotoPromise) {
    teleprotoPromise = Promise.all([
      import('teleproto'),
      import('teleproto/sessions'),
    ]).then(([main, sessions]) => ({
      TelegramClient: main.TelegramClient,
      StringSession: sessions.StringSession,
    }));
  }
  return teleprotoPromise;
}

export async function createTelegramUserClient(sessionString = '', config = getTelegramConfig()) {
  const cfg = config && (config.apiHash !== undefined || config.apiId !== undefined)
    ? config
    : getTelegramConfig(config || process.env);
  if (!cfg.apiId || !cfg.apiHash) {
    throw new Error('TELEGRAM_API_ID / TELEGRAM_API_HASH missing hai (my.telegram.org se spare account ki API app banao)');
  }
  const { TelegramClient, StringSession } = await loadTeleproto();
  const client = new TelegramClient(new StringSession(String(sessionString || '')), cfg.apiId, cfg.apiHash, {
    connectionRetries: 3,
    requestRetries: 2,
    autoReconnect: true,
    reconnectRetries: 3,
    floodSleepThreshold: 20,
    deviceModel: 'Gold Drop Spare Client',
    systemVersion: process.version,
    appVersion: '1.0.0',
    langCode: 'en',
    systemLangCode: 'en',
  });
  return client;
}

function isConnectionError(error) {
  return /(AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED|not connected|disconnected|Connection closed|ECONNRESET|EPIPE|socket|timed?\s*out|timeout|network)/i
    .test(String(error?.message || error || ''));
}

function clientLooksConnected(client) {
  if (!client) return false;
  try {
    if (typeof client.connected === 'boolean') return client.connected;
    if (typeof client._connected === 'boolean') return client._connected;
    if (typeof client.isConnected === 'function') return Boolean(client.isConnected());
  } catch {}
  return true;
}

async function ensureClientUnlocked() {
  if (providerState.loginInProgress) {
    throw new Error('Telegram account login chal raha hai — pehle Add Telegram Account complete ya cancel karo.');
  }
  const config = getTelegramConfig();
  if (!config.configured) {
    throw new Error(`Telegram spare-account setup missing hai: ${config.missing.join(', ')}`);
  }
  if (clientRef && providerState.connected && clientLooksConnected(clientRef)) return { client: clientRef, config };
  if (clientRef && !clientLooksConnected(clientRef)) {
    clientRef = null;
    clientPromise = null;
    providerState.connected = false;
    providerState.authorized = false;
  }
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    const client = await createTelegramUserClient(config.session, config);
    await client.connect();
    const authorized = await client.checkAuthorization();
    if (!authorized) {
      throw new Error('Telegram session authorized nahi hai — Settings → Add Telegram Account se spare account dobara login karo');
    }
    let meLabel = '';
    try {
      const me = await client.getMe();
      meLabel = me?.username ? `@${me.username}` : [me?.firstName, me?.lastName].filter(Boolean).join(' ');
    } catch {}
    clientRef = client;
    Object.assign(providerState, {
      connected: true, authorized: true, meLabel, lastError: '', lastCheckedAt: Date.now(),
    });
    return { client, config };
  })().catch((error) => {
    clientPromise = null;
    clientRef = null;
    providerState.connected = false;
    providerState.authorized = false;
    providerState.lastError = String(error?.message || error).slice(0, 220);
    throw error;
  });
  return clientPromise;
}

export async function withTelegramUserClient(fn) {
  return withTelegramLock(async () => {
    const { client, config } = await ensureClientUnlocked();
    return fn({ client, config });
  });
}

export async function disconnectTelegramUserClient() {
  const client = clientRef;
  clientRef = null;
  clientPromise = null;
  providerState.connected = false;
  providerState.authorized = false;
  providerState.loginInProgress = false;
  try { await client?.disconnect?.(); } catch {}
}

// ---- interactive login (bot chat se) ----
// callbacks: phoneNumber() → string, phoneCode() → string,
// password(hint) → string (2FA ho to), firstAndLastNames() → [first, last].
// API ID/hash sirf tab liye jate hain jab env/file me na ho (opts.apiId/apiHash).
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
    if (typeof opts.shouldAbort === 'function' && opts.shouldAbort()) {
      const e = new Error('Telegram account login cancel/timeout ho gaya.');
      e.code = 'TELEGRAM_LOGIN_ABORTED';
      throw e;
    }
  };
  try {
    result = await withTelegramLock(async () => {
      await disconnectTelegramUserClient();
      throwIfAborted();
      const env = opts.env || process.env;
      let config = getTelegramConfig(env);
      const providedApiId = opts.apiId !== undefined && opts.apiId !== null && String(opts.apiId).trim() !== '';
      const providedApiHash = opts.apiHash !== undefined && opts.apiHash !== null && String(opts.apiHash).trim() !== '';
      const apiId = providedApiId
        ? (/^\d+$/.test(String(opts.apiId).trim()) ? Number(String(opts.apiId).trim()) : 0)
        : config.apiId;
      const apiHash = providedApiHash ? String(opts.apiHash).trim() : config.apiHash;
      if ((providedApiId || providedApiHash) && opts.persistApiCredentials !== false) {
        saveTelegramApiCredentials({ apiId, apiHash }, { env });
        config = getTelegramConfig(process.env);
      }
      const loginConfig = { ...config, apiId: Number(apiId) || 0, apiHash: String(apiHash || '') };
      if (!loginConfig.apiId || !loginConfig.apiHash) {
        throw new Error('TELEGRAM_API_ID / TELEGRAM_API_HASH missing hai. Add Telegram Account me my.telegram.org wali API app ki details chahiye hongi.');
      }
      loginClient = await createTelegramUserClient('', loginConfig);
      throwIfAborted();

      let loginPhone = '';
      await loginClient.start({
        forceSMS: true,
        phoneNumber: async () => {
          throwIfAborted();
          const value = await callbacks.phoneNumber();
          throwIfAborted();
          loginPhone = normalizeTelegramLoginPhone(value);
          if (!loginPhone) throw new Error('Spare Telegram account ka valid phone number chahiye (Indian 10-digit ya country code ke saath).');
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
          const callback = typeof callbacks.firstAndLastNames === 'function' ? callbacks.firstAndLastNames : null;
          const value = callback ? await callback(...args) : null;
          throwIfAborted();
          if (Array.isArray(value)) return [String(value[0] || '').trim() || 'Telegram', String(value[1] || '').trim()];
          const clean = String(value || '').trim();
          if (!clean) return ['Telegram', ''];
          const splitAt = clean.indexOf(' ');
          return splitAt > 0 ? [clean.slice(0, splitAt).trim(), clean.slice(splitAt + 1).trim()] : [clean, ''];
        },
        onError: async (error) => {
          providerState.lastError = String(error?.message || error).slice(0, 220);
          if (typeof opts.shouldAbort === 'function' && opts.shouldAbort()) return true;
          if (typeof callbacks.onError !== 'function') return false;
          try { return await callbacks.onError(error); } catch { return true; }
        },
      });

      throwIfAborted();
      const session = String(loginClient.session?.save?.() || '').trim();
      if (!session) throw new Error('Login ke baad Telegram session khali mili — dobara try karo.');
      let me = '';
      try {
        const user = await loginClient.getMe();
        me = user?.username ? `@${user.username}` : [user?.firstName, user?.lastName].filter(Boolean).join(' ');
      } catch {}
      throwIfAborted();
      const saved = saveTelegramSessionString(session, { env, persist: opts.persistSession !== false });
      Object.assign(providerState, {
        connected: false, authorized: true, meLabel: me, lastError: '', lastCheckedAt: Date.now(),
      });
      return {
        ok: true, me, phone: loginPhone, sessionFile: saved.sessionFile,
        sessionSource: saved.sessionSource, persisted: saved.persisted, session,
      };
    });
    return result;
  } catch (error) {
    providerState.lastError = String(error?.message || error).slice(0, 220);
    throw error;
  } finally {
    try { await loginClient?.disconnect?.(); } catch {}
    clientRef = null;
    clientPromise = null;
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

export async function clearTelegramSession({ env = process.env } = {}) {
  if (providerState.loginInProgress) {
    throw new Error('Telegram account login chal raha hai — pehle use complete ya cancel karo.');
  }
  return withTelegramLock(async () => {
    const before = getTelegramConfig(env);
    await disconnectTelegramUserClient();
    const sessionFile = before.sessionFile || getTelegramSessionFilePath(env);
    let removedFile = false;
    if (sessionFile) {
      removedFile = existsSync(sessionFile);
      try { rmSync(sessionFile, { force: true }); } catch { removedFile = false; }
      if (removedFile && existsSync(sessionFile)) removedFile = false;
    }
    const removedEnvKeys = [];
    for (const key of ['TELEGRAM_SESSION', 'TELEGRAM_STRING_SESSION', 'TG_SESSION']) {
      if (Object.prototype.hasOwnProperty.call(process.env, key)) {
        delete process.env[key];
        removedEnvKeys.push(key);
      }
    }
    Object.assign(providerState, {
      connected: false, authorized: false, meLabel: '', lastError: '', lastCheckedAt: Date.now(),
    });
    return {
      ok: true, sessionFile, removedFile, removedEnv: removedEnvKeys.length > 0,
      removedEnvKeys, previousSessionSource: before.sessionSource || '',
      envSessionMayReturnAfterRestart: before.sessionSource === 'env',
    };
  });
}

export function _resetTelegramAccountForTests() {
  clientRef = null;
  clientPromise = null;
  Object.assign(providerState, {
    connected: false, authorized: false, loginInProgress: false,
    meLabel: '', lastError: '', lastCheckedAt: 0,
  });
}
