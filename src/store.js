// ===== 💾 STORE — ek JSON file (data/db.json), atomic write =====
//
// Koi database nahi (better-sqlite3 nahi — Railway build simple rahe).
// Sources, first-try, health, stats aur used-phones ledger yahin rehte
// hain. File 0600 hoti hai; write tmp + rename se atomic hai.
// Railway free disk restart par mit sakti hai — isliye TELEGRAM_SESSION
// env var hi session ka durable ghar hai (telegram-account.js dekho).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { OWNER_FIREBASE_URLS } from './seed-sources.js';

export const STORE_VERSION = 1;
export const SEED_VERSION = 4;
export const USED_PHONE_COOLDOWN_MS = 30 * 24 * 3600 * 1000; // 30 din

const DEFAULT_SOURCE_PATHS = {
  clientsPath: 'clients',
  messagesPath: 'messages',
  numbersPath: '',
  smsPath: 'sms',
  otpPath: 'otp',
};

let storePath = '';
let state = null;

export function storeFilePath(dataDir = 'data') {
  return join(String(dataDir || 'data').replace(/\/+$/, ''), 'db.json');
}

function freshState() {
  return {
    version: STORE_VERSION,
    seedVersion: 0,
    sources: [],
    activeId: '',
    deletedUrls: [],
    cleared: false,
    health: {},
    stats: {
      claimsProcessed: 0,
      claimsDone: 0,
      rewardsWon: 0,
      lastReward: '',
      lastRunAt: 0,
      lastError: '',
    },
    usedPhones: {},
  };
}

function normalizeSource(raw, idx = 0) {
  const url = String(raw?.url || '').trim().replace(/\/+$/, '');
  if (!url) return null;
  return {
    id: String(raw?.id || `src_${idx + 1}_${Date.now().toString(36)}`),
    name: String(raw?.name || '').trim().slice(0, 40) || url.replace('https://', '').split('.')[0],
    url,
    auth: String(raw?.auth || '').trim(),
    ...DEFAULT_SOURCE_PATHS,
    ...(raw?.clientsPath ? { clientsPath: String(raw.clientsPath).trim() } : {}),
    ...(raw?.messagesPath ? { messagesPath: String(raw.messagesPath).trim() } : {}),
    ...(raw?.numbersPath ? { numbersPath: String(raw.numbersPath).trim() } : {}),
    ...(raw?.smsPath ? { smsPath: String(raw.smsPath).trim() } : {}),
    ...(raw?.otpPath ? { otpPath: String(raw.otpPath).trim() } : {}),
  };
}

function seedSources() {
  const list = [];
  const seen = new Set();
  for (const url of OWNER_FIREBASE_URLS || []) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const src = normalizeSource({ url: clean }, list.length);
    if (src) list.push(src);
  }
  return list;
}

export function loadStore(dataDir = 'data') {
  storePath = storeFilePath(dataDir);
  const dir = dirname(storePath);
  if (dir && dir !== '.') mkdirSync(dir, { recursive: true, mode: 0o700 });
  let parsed = null;
  try {
    if (existsSync(storePath)) parsed = JSON.parse(readFileSync(storePath, 'utf8'));
  } catch {
    parsed = null;
  }
  state = freshState();
  if (parsed && typeof parsed === 'object') {
    Object.assign(state, parsed);
    if (!Array.isArray(state.sources)) state.sources = [];
    if (!state.stats || typeof state.stats !== 'object') state.stats = freshState().stats;
    if (!state.health || typeof state.health !== 'object') state.health = {};
    if (!state.usedPhones || typeof state.usedPhones !== 'object') state.usedPhones = {};
    if (!Array.isArray(state.deletedUrls)) state.deletedUrls = [];
    state.sources = state.sources.map((s, i) => normalizeSource(s, i)).filter(Boolean);
  }
  // Pehli baar: seed list se sources bharo (user ne "delete all" kiya ho to nahi).
  if (!state.cleared && state.sources.length === 0 && state.seedVersion < SEED_VERSION) {
    state.sources = seedSources();
    state.seedVersion = SEED_VERSION;
    if (state.sources.length) state.activeId = state.sources[0].id;
    saveStore();
  }
  // Deleted yaad rakho — seeding dobara deleted URL wapas na laaye.
  if (state.deletedUrls.length && state.sources.length) {
    const deleted = new Set(state.deletedUrls.map((u) => String(u).toLowerCase()));
    state.sources = state.sources.filter((s) => !deleted.has(s.url.toLowerCase()));
    if (state.sources.length && !state.sources.some((s) => s.id === state.activeId)) {
      state.activeId = state.sources[0].id;
    }
  }
  pruneUsedPhones();
  return state;
}

export function getStore() {
  if (!state) return loadStore();
  return state;
}

export function saveStore() {
  if (!state) return false;
  if (!storePath) storePath = storeFilePath('data');
  const tmp = `${storePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch {}
  renameSync(tmp, storePath);
  try { chmodSync(storePath, 0o600); } catch {}
  return true;
}

// ---- used phones (30-day cooldown ledger) ----
export function pruneUsedPhones(now = Date.now()) {
  if (!state) return;
  const cutoff = now - USED_PHONE_COOLDOWN_MS;
  let changed = false;
  for (const [phone, ts] of Object.entries(state.usedPhones || {})) {
    if (!Number(ts) || ts < cutoff) {
      delete state.usedPhones[phone];
      changed = true;
    }
  }
  if (changed) saveStore();
}

export function isPhoneUsed(phone, now = Date.now()) {
  if (!state) return false;
  const ts = Number(state.usedPhones?.[String(phone)] || 0);
  return ts > 0 && ts > now - USED_PHONE_COOLDOWN_MS;
}

export function markPhoneUsed(phone, now = Date.now()) {
  if (!state) return;
  state.usedPhones[String(phone)] = now;
  saveStore();
}

// ---- stats ----
export function recordClaimResult({ ok = false, rewardWon = false, reward = '', error = '' } = {}) {
  if (!state) return;
  state.stats.claimsProcessed += 1;
  if (ok) state.stats.claimsDone += 1;
  if (rewardWon) state.stats.rewardsWon += 1;
  if (reward) state.stats.lastReward = String(reward).slice(0, 120);
  state.stats.lastRunAt = Date.now();
  if (error) state.stats.lastError = String(error).slice(0, 200);
  saveStore();
}

export function getStats() {
  return { ...(getStore().stats || {}) };
}
