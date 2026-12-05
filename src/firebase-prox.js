// ===== 🔥 PRO-X FIREBASE — Pro-X v3 (backend/routes/numbers.py) ka Firebase-connect part =====
//
// Pro-X v3 panel ka Numbers pool: ek Firebase Realtime DB, service-account
// se OAuth2 access token (RS256 JWT), REST se padho. Yahan Node me port hai —
// Node ke built-in crypto se JWT sign hota hai, koi firebase-admin nahi,
// koi Playwright/Chromium nahi, sab background/API.
//
// Env (optional — na ho to Pro-X source inactive, URL pool waise hi chalega):
//   FIREBASE_DB_URL              e.g. https://my-project-default-rtdb.firebaseio.com
//   FIREBASE_SERVICE_ACCOUNT_JSON  poora service-account JSON
//   NUMBERS_FIREBASE_NODE        pool node (default "prox_numbers")
//
// Pool schema (numbers.py jaisa, <node>/ ke andar):
//   <10-digit-number>/ {
//     "number": "9876543210", "status": "new" | "active" | "used",
//     "added_at": "<ISO-8601>", "last_otp": "123456" | "",
//     "last_otp_at": "<ISO-8601>" | "", "last_otp_sender": "GOLDRP" | ""
//   }
// OTP node ke last_otp se aata hai (numbers.py ka "firebase" source) —
// panel ka SMS store yahan nahi hai, isliye panel fallback nahi.
// Read-only integration: node me kabhi PATCH/DELETE nahi.

import { createSign, constants } from 'node:crypto';
import { normalizePoolPhone } from './phone-utils.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TOKEN_SCOPE = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const FB_HOST_RE = /(?:firebaseio\.com|firebasedatabase\.app)$/i;
export const PROX_DEFAULT_NODE = 'prox_numbers';

function cleanNodeName(raw) {
  const node = String(raw || '').replace(/[^A-Za-z0-9_/-]/g, '').replace(/^\/+/, '').replace(/\/+$/, '');
  return node || PROX_DEFAULT_NODE;
}

function parseProxConfig(rawUrl, rawSa, rawNode) {
  const node = cleanNodeName(rawNode);
  const notConfigured = { configured: false, dbUrl: '', host: '', serviceAccount: null, node };
  const dbUrl = String(rawUrl || '').trim().replace(/\/+$/, '');
  const saRaw = String(rawSa || '').trim();
  if (!dbUrl || !saRaw) return notConfigured;
  let host = '';
  try { host = new URL(dbUrl).hostname.toLowerCase(); } catch { return notConfigured; }
  if (!host || !FB_HOST_RE.test(host)) return notConfigured;
  let sa = null;
  try { sa = JSON.parse(saRaw); } catch { return notConfigured; }
  if (!sa || typeof sa !== 'object' || Array.isArray(sa) || !sa.client_email || !sa.private_key) return notConfigured;
  return { configured: true, dbUrl, host, serviceAccount: sa, node };
}

// Env badle to dobara parse ho (memo key = raw env strings).
let cachedProxConfig = { key: '', value: null };
export function getProxConfig(envObj = process.env) {
  const rawUrl = String(envObj?.FIREBASE_DB_URL ?? '').trim();
  const rawSa = String(envObj?.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  const rawNode = String(envObj?.NUMBERS_FIREBASE_NODE ?? '').trim();
  const key = `${rawUrl}\n${rawSa}\n${rawNode}`;
  if (cachedProxConfig.key === key && cachedProxConfig.value) return cachedProxConfig.value;
  const value = parseProxConfig(rawUrl, rawSa, rawNode);
  cachedProxConfig = { key, value };
  return value;
}

// Diagnostics ke liye — kabhi secret/number nahi.
export function getProxStatus(envObj = process.env) {
  const cfg = getProxConfig(envObj);
  return { configured: cfg.configured, host: cfg.host || '', node: cfg.node };
}

function b64url(data) {
  return Buffer.from(data).toString('base64url');
}

// numbers.py ke _access_token jaisa JWT: header + claims, RS256 sign.
export function signJwtForServiceAccount(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const header = { alg: 'RS256', typ: 'JWT', kid: String(sa?.private_key_id || '') };
  const claims = {
    iss: sa.client_email,
    scope: TOKEN_SCOPE,
    aud: TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600,
  };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signer = createSign('RSA-SHA256');
  signer.update(input);
  const sig = signer.sign({ key: sa.private_key, padding: constants.RSA_PKCS1_PADDING });
  return `${input}.${b64url(sig)}`;
}

// Service-account token cache — numbers.py ke _TOKEN jaisa.
let tokenCache = { key: '', accessToken: '', expiresAt: 0 };
export function clearProxTokenCache() {
  tokenCache = { key: '', accessToken: '', expiresAt: 0 };
}

export async function getProxAccessToken(cfg, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!cfg?.configured) throw new Error('Pro-X Firebase not configured (FIREBASE_DB_URL / FIREBASE_SERVICE_ACCOUNT_JSON).');
  const cacheKey = `${cfg.serviceAccount.client_email}:${cfg.dbUrl}`;
  const nowSec = Math.floor(Date.now() / 1000);
  if (tokenCache.key === cacheKey && tokenCache.accessToken && tokenCache.expiresAt > nowSec + 60) {
    return tokenCache.accessToken;
  }
  const jwt = signJwtForServiceAccount(cfg.serviceAccount, nowSec);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: jwt,
  });
  let res;
  try {
    res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(Math.max(5_000, Number(opts.timeoutMs) || 15_000)),
    });
  } catch (e) {
    throw new Error(`Google OAuth2 token endpoint unreachable: ${String(e?.message || e).slice(0, 120)}`);
  }
  if (!res.ok) {
    throw new Error('Firebase service-account rejected by Google OAuth2 (client_email / private_key check karo)');
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  const token = data?.access_token;
  const expiresIn = Number(data?.expires_in || 3600);
  if (!token) throw new Error('Unexpected response from Google OAuth2 token endpoint');
  tokenCache = { key: cacheKey, accessToken: token, expiresAt: nowSec + Math.max(60, expiresIn - 60) };
  return token;
}

function proxUrl(cfg, path) {
  const base = String(cfg.dbUrl).replace(/\/+$/, '');
  const clean = String(path || '').replace(/^\/+/, '').replace(/\/+$/, '');
  return `${base}/${clean ? `${clean}.json` : '.json'}`;
}

// Authed REST GET. 401/403 par token clear + ek baar fresh token se retry.
export async function proxGet(cfg, path, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const timeoutMs = Math.max(2_000, Number(opts.timeoutMs) || 20_000);
  const attempt = async (token) => {
    const url = `${proxUrl(cfg, path)}?access_token=${encodeURIComponent(token)}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Firebase ${res.status} (GET ${String(path || '').replace(/^\/+/, '')}) ${txt.slice(0, 120)}`);
    }
    const data = await res.json();
    if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.error === 'string' && Object.keys(data).every((k) => ['error', 'code', 'status'].includes(k))) {
      throw new Error(`Firebase error (GET ${String(path || '').replace(/^\/+/, '')}): ${data.error.slice(0, 160)}`);
    }
    return data;
  };
  try {
    return await attempt(await getProxAccessToken(cfg, opts));
  } catch (e) {
    if (!/Firebase 401\b|Firebase 403\b/.test(String(e?.message || ''))) throw e;
    clearProxTokenCache();
    return attempt(await getProxAccessToken(cfg, opts));
  }
}

// Pro-X node parse — numbers.py ke numbers_list jaisa, par 'used' skip.
export function parseProxPool(raw) {
  const diag = { entries: 0, parsed: 0, skippedUsed: 0, skippedInvalid: 0 };
  const out = [];
  const seen = new Set();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { pool: out, diag };
  for (const [key, value] of Object.entries(raw)) {
    diag.entries += 1;
    if (!value || typeof value !== 'object' || Array.isArray(value)) { diag.skippedInvalid += 1; continue; }
    const phone = normalizePoolPhone(value.number ?? key);
    if (!phone) { diag.skippedInvalid += 1; continue; }
    const status = String(value.status ?? '').trim().toLowerCase();
    if (status === 'used') { diag.skippedUsed += 1; continue; }
    if (seen.has(phone)) continue;
    seen.add(phone);
    out.push({
      phone,
      deviceId: '',
      status,
      label: '',
      childKey: String(key),
      noPatch: false,
      proxLastOtp: String(value.last_otp ?? '').replace(/\D/g, ''),
      proxLastOtpAt: String(value.last_otp_at ?? ''),
      proxLastOtpSender: String(value.last_otp_sender ?? ''),
    });
  }
  diag.parsed = out.length;
  return { pool: out, diag };
}

export async function listProxPoolNumbers(opts = {}) {
  const cfg = getProxConfig(opts.env);
  if (!cfg.configured) {
    return { pool: [], diag: { entries: 0, parsed: 0, skippedUsed: 0, skippedInvalid: 0, error: 'Pro-X Firebase not configured' } };
  }
  const raw = await proxGet(cfg, cfg.node, opts);
  const { pool, diag } = parseProxPool(raw);
  return { pool, diag: { ...diag, host: cfg.host, node: cfg.node } };
}

// Pool cursor ke liye source object (env-based, store me nahi).
export function proxRunSource(envObj = process.env) {
  const cfg = getProxConfig(envObj);
  if (!cfg.configured) return null;
  return {
    id: 'prox',
    name: 'Pro-X',
    url: cfg.dbUrl,
    kind: 'prox',
    auth: '',
    clientsPath: '',
    messagesPath: '',
    numbersPath: cfg.node,
    smsPath: '',
    otpPath: '',
  };
}

function parseProxTs(t) {
  if (t === null || t === undefined || t === '') return null;
  if (typeof t === 'number' && Number.isFinite(t)) {
    if (t > 1e12) return t;
    if (t > 1e9) return t * 1000;
    return null;
  }
  const s = String(t).trim();
  if (/^\d+$/.test(s)) return parseProxTs(Number(s));
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}

// OTP node ke last_otp se — numbers.py ka "firebase" OTP source.
// idKey me timestamp hota hai taaki naya OTP (naya last_otp_at) watermark
// se alag pehchana jaye; same code dobara kabhi accept nahi hota.
export async function fetchProxOtpCandidates(phone, opts = {}) {
  const cfg = getProxConfig(opts.env);
  if (!cfg.configured) return [];
  const norm = normalizePoolPhone(phone);
  if (!norm) return [];
  let entry = null;
  try {
    entry = await proxGet(cfg, `${cfg.node}/${norm}`, opts);
  } catch {
    return [];
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  const code = String(entry.last_otp ?? '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(code)) return [];
  const ts = parseProxTs(entry.last_otp_at);
  return [{
    idKey: `prox:${norm}:${ts || code}`,
    code,
    ts,
    body: '',
    via: 'prox',
    meta: String(entry.last_otp_sender || ''),
  }];
}
