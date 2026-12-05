// ===== 🔗 FIREBASE SOURCES — pool ke saare DBs ka list =====
//
// Saare saved sources pool me hain. "First-try" sirf run order hai —
// pehle kaun sa DB try hoga. Koi source disable nahi hota; hatana ho to
// Delete karo. Just-added source agle run me SABSE PEHLE try hota hai.
//
// Health: fail hone wala source quarantine me jata hai aur run/scan se
// SKIP hota hai (sirf aakhir me nahi — dobara fetch hi nahi hota).
// Aam fail (network/timeout): 2 fails ke baad 30 min quarantine.
// Firebase 423 "database has been deactivated": PERMANENT band — pehle
// fail par hi 24 ghante quarantine (live probe: ~1/3 sources 423 dete
// hain; har scan me unhe dobara fetch karna time barbaad hai).
// Quarantine kabhi pool khali nahi karta — sab quarantine ho to fallback
// se saare sources phir try hote hain.

import { getStore, saveStore } from './store.js';
import { fbGet, sourceHost } from './firebase-rest.js';
import { getProxStatus } from './firebase-prox.js';

export const MAX_BULK_FIREBASE_SOURCES = 1000;
const HEALTH_QUARANTINE_MS = 30 * 60 * 1000;
// Firebase 423 "database has been deactivated" — DB band ho chuka hai,
// wapas aane ki ummeed nahi. Har scan me dobara check karna bekar hai.
const DEACTIVATED_QUARANTINE_MS = 24 * 60 * 60 * 1000;

export function isDeactivatedError(error) {
  return /423|deactivated/i.test(String(error || ''));
}

export function normalizeSourceUrl(url) {
  return String(url || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function validateSourceInput({ name, url, auth }) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.firebaseio\.com$/i.test(cleanUrl)
    && !/^https:\/\/[a-z0-9.-]+\.firebasedatabase\.app$/i.test(cleanUrl)) {
    return { ok: false, error: 'URL valid Firebase Realtime DB hona chahiye — jaise https://xxxx-default-rtdb.firebaseio.com/' };
  }
  return {
    ok: true,
    src: {
      name: String(name || '').trim().slice(0, 40) || cleanUrl.replace('https://', '').split('.')[0],
      url: cleanUrl,
      auth: String(auth || '').trim(),
    },
  };
}

// Ek hi message me multiple Firebase URLs:
//   • har line me ek URL
//   • comma / semicolon / space se alag kai URLs
//   • bare hostname (https:// khud lag jayega)
//   • har URL ke saath optional auth: <url> | <DB_AUTH_secret>
// Invalid tukde report hote hain — auth secret kabhi report me nahi aata.
export function parseFirebaseSourceBulkInput(text = '') {
  const hostRe = () => /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:firebaseio\.com|firebasedatabase\.app)(?=$|[\s\/|,;\)\]\}>"'\?#!]|\.(?=$|[\s,;\)\]\}>"']))/gi;
  const segments = [];
  for (const chunk of String(text || '').split(/[\r\n,;]+/)) {
    if (!chunk.trim()) continue;
    const matches = [...chunk.matchAll(hostRe())];
    if (matches.length <= 1) {
      segments.push(chunk);
      continue;
    }
    matches.forEach((match, i) => {
      segments.push(chunk.slice(match.index, matches[i + 1]?.index ?? chunk.length));
    });
  }
  const entries = [];
  const invalid = [];
  for (const rawSegment of segments) {
    const segment = String(rawSegment || '').trim();
    if (!segment) continue;
    const match = hostRe().exec(segment);
    if (!match) {
      invalid.push({ input: segment.split('|')[0].trim().slice(0, 100), error: 'valid Firebase Realtime DB URL nahi mila' });
      continue;
    }
    const rawUrl = match[0];
    const url = (/^https?:\/\//i.test(rawUrl)
      ? rawUrl.replace(/^http:\/\//i, 'https://')
      : `https://${rawUrl}`).replace(/\/+$/, '');
    const remainder = segment.slice(match.index + rawUrl.length);
    const pipeIdx = remainder.indexOf('|');
    let auth = '';
    if (pipeIdx !== -1) {
      auth = remainder.slice(pipeIdx + 1).trim()
        .replace(/^auth\s*[:=]\s*/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();
    } else {
      const queryAuth = remainder.match(/[?&]auth=([^&\s,;]+)/i);
      if (queryAuth) {
        try { auth = decodeURIComponent(queryAuth[1]); } catch { auth = queryAuth[1]; }
      }
    }
    entries.push({ url, auth });
  }
  return { entries, invalid };
}

export function listSources() {
  const state = getStore();
  return [...(state.sources || [])];
}

export function getSource(id) {
  return listSources().find((s) => s.id === id) || null;
}

export function getFirstTrySource() {
  const state = getStore();
  return (state.sources || []).find((s) => s.id === state.activeId)
    || (state.sources || [])[0]
    || null;
}

// Run order: first-try pehle, phir baaki list order me. Jo DB fail /
// quarantine me hai wo aakhir me jata hai (order badalta hai, list nahi).
// Duplicate URL ek hi baar aata hai.
// opts.excludeQuarantined: quarantine wale sources run list se BAHAR
// (scan me fetch hi nahi honge) — listRunSources ye use karta hai.
export function orderSourcesForRun(sources = [], activeId = '', opts = {}) {
  const present = (Array.isArray(sources) ? sources : []).filter((s) => s && String(s.url || '').trim());
  const primary = present.find((s) => s.id === activeId)
    || present.find((s) => s.primary === true)
    || present[0]
    || null;
  const ordered = primary ? [primary, ...present.filter((s) => s !== primary)] : present;
  const healthMap = opts.health || getStore().health || {};
  const now = Date.now();
  const isQuarantined = (s) => {
    const h = healthMap?.[s.id];
    return h && typeof h === 'object' && Number(h.quarantinedUntil) > now;
  };
  const usable = opts.excludeQuarantined ? ordered.filter((s) => !isQuarantined(s)) : ordered;
  const rankOf = (s) => {
    const h = healthMap?.[s.id];
    if (!h || typeof h !== 'object') return 1;
    if (Number(h.quarantinedUntil) > now) return 2;
    if (Number(h.lastOkAt) > 0) return 0;
    return 1;
  };
  const ranked = usable
    .map((s, i) => ({ s, i, rank: rankOf(s) }))
    .sort((a, b) => (a.rank - b.rank) || (a.i - b.i))
    .map((x) => x.s);
  const seenUrls = new Set();
  return ranked
    .filter((s) => {
      const key = normalizeSourceUrl(s.url);
      if (!key || seenUrls.has(key)) return false;
      seenUrls.add(key);
      return true;
    })
    .map((s, idx) => ({ ...s, primary: idx === 0 }));
}

// Run ke liye sources: quarantine wale SKIP (fetch hi nahi honge).
// Agar sabhi quarantine me hon to fallback — saare phir try hote hain,
// taaki quarantine kabhi pool khali na kare.
export function listRunSources() {
  const state = getStore();
  const usable = orderSourcesForRun(state.sources, state.activeId, { excludeQuarantined: true });
  if (usable.length) return usable;
  return orderSourcesForRun(state.sources, state.activeId);
}

// Abhi quarantine me hain (run/scan se skip): id, naam, host, kab tak,
// deactivated hai ya aam fail, aakhri error — diagnostics ke liye.
export function listQuarantinedSources() {
  const state = getStore();
  const healthMap = state.health || {};
  const now = Date.now();
  return (state.sources || [])
    .filter((s) => {
      const h = healthMap[s.id];
      return h && typeof h === 'object' && Number(h.quarantinedUntil) > now;
    })
    .map((s) => {
      const h = healthMap[s.id];
      return {
        id: s.id,
        name: s.name || '',
        host: sourceHost(s),
        quarantinedUntil: Number(h.quarantinedUntil) || 0,
        deactivated: Boolean(h.deactivated),
        lastError: String(h.lastError || '').slice(0, 160),
      };
    });
}

export function recordSourceResult(id, { ok = false, error = '', ms = 0 } = {}) {
  const state = getStore();
  const h = state.health[id] || { fails: 0, lastOkAt: 0, quarantinedUntil: 0, lastError: '' };
  if (ok) {
    h.fails = 0;
    h.lastOkAt = Date.now();
    h.quarantinedUntil = 0;
    h.lastError = '';
    h.deactivated = false;
    h.lastMs = ms;
  } else {
    h.fails = (Number(h.fails) || 0) + 1;
    h.lastError = String(error || '').slice(0, 160);
    // 423 deactivated = permanent band: pehle fail par hi 24h quarantine.
    if (isDeactivatedError(error)) {
      h.deactivated = true;
      h.quarantinedUntil = Date.now() + DEACTIVATED_QUARANTINE_MS;
    } else if (h.fails >= 2) {
      h.quarantinedUntil = Date.now() + HEALTH_QUARANTINE_MS;
    }
  }
  state.health[id] = h;
  saveStore();
  return h;
}

export function addSourcesBulk(input, { setFirstAsPrimary = false } = {}) {
  const state = getStore();
  let parsed = { entries: [], invalid: [] };
  if (typeof input === 'string') {
    parsed = parseFirebaseSourceBulkInput(input);
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'string') {
        const one = parseFirebaseSourceBulkInput(item);
        parsed.entries.push(...one.entries);
        parsed.invalid.push(...one.invalid);
      } else if (item && typeof item === 'object') {
        parsed.entries.push(item);
      }
    }
  }
  const added = [];
  const skipped = [];
  const existingUrls = new Set((state.sources || []).map((s) => normalizeSourceUrl(s.url)));
  for (const entry of parsed.entries.slice(0, MAX_BULK_FIREBASE_SOURCES)) {
    const check = validateSourceInput(entry);
    if (!check.ok) {
      parsed.invalid.push({ input: String(entry?.url || '').slice(0, 100), error: check.error });
      continue;
    }
    const key = normalizeSourceUrl(check.src.url);
    if (existingUrls.has(key)) {
      skipped.push(check.src.url);
      continue;
    }
    existingUrls.add(key);
    const src = {
      id: `src_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      ...check.src,
      clientsPath: 'clients',
      messagesPath: 'messages',
      numbersPath: '',
      smsPath: 'sms',
      otpPath: 'otp',
    };
    state.sources.push(src);
    added.push(src);
  }
  if (added.length && setFirstAsPrimary) state.activeId = added[0].id;
  if (state.cleared && added.length) state.cleared = false;
  saveStore();
  return { ok: true, added, skipped, invalid: parsed.invalid };
}

export function setFirstTrySource(id) {
  const state = getStore();
  const src = (state.sources || []).find((s) => s.id === id);
  if (!src) return { ok: false, error: 'Source nahi mila.' };
  state.activeId = id;
  saveStore();
  return { ok: true, source: src };
}

export function removeSource(id) {
  const state = getStore();
  const idx = (state.sources || []).findIndex((s) => s.id === id);
  if (idx === -1) return { ok: false, error: 'Source nahi mila.' };
  if (state.sources.length === 1) return { ok: false, error: 'Aakhri source delete nahi ho sakta — pehle naya add karein.' };
  const [removed] = state.sources.splice(idx, 1);
  if (removed?.url) {
    const key = normalizeSourceUrl(removed.url);
    if (key && !state.deletedUrls.includes(key)) state.deletedUrls.push(key);
  }
  if (state.health && removed?.id) delete state.health[removed.id];
  if (state.activeId === id) {
    state.activeId = state.sources[0] ? state.sources[0].id : '';
  }
  saveStore();
  return { ok: true };
}

export function removeAllSources() {
  const state = getStore();
  const urls = new Set((state.sources || []).map((s) => normalizeSourceUrl(s.url)));
  const removed = state.sources.length;
  state.sources = [];
  state.health = {};
  state.activeId = '';
  state.deletedUrls = [...new Set([...(state.deletedUrls || []), ...urls])].filter(Boolean);
  state.cleared = true;
  saveStore();
  return { ok: true, removed };
}

// Naya source add karte hi turant test — user ko feedback mile.
export async function verifySource(id) {
  const src = getSource(id);
  if (!src) return { ok: false, error: 'Source nahi mila.' };
  const t0 = Date.now();
  try {
    const data = await fbGet(src, '', { shallow: 'true' }, 10_000);
    const ms = Date.now() - t0;
    const topKeys = data && typeof data === 'object' ? Object.keys(data).slice(0, 8) : [];
    recordSourceResult(id, { ok: true, ms });
    return { ok: true, ms, topKeys, host: sourceHost(src) };
  } catch (e) {
    const err = String(e?.message || e).slice(0, 160);
    recordSourceResult(id, { ok: false, error: err });
    return { ok: false, error: err, host: sourceHost(src) };
  }
}

export function sourcesSummary() {
  const state = getStore();
  const list = state.sources || [];
  const prox = getProxStatus();
  const first = getFirstTrySource();
  // Health counts — "ACTIVE" bolna galat hai jab tak verify na ho:
  // verifiedOk = kabhi load hua; quarantined = fail ke baad skip;
  // unknown = abhi try hi nahi hua (boot ke baad sab unknown hote hain).
  const healthMap = state.health || {};
  const now = Date.now();
  let quarantined = 0;
  let deactivated = 0;
  let verifiedOk = 0;
  for (const s of list) {
    const h = healthMap[s.id];
    if (!h || typeof h !== 'object') continue;
    if (Number(h.quarantinedUntil) > now) {
      quarantined += 1;
      if (h.deactivated) deactivated += 1;
    } else if (Number(h.lastOkAt) > 0) {
      verifiedOk += 1;
    }
  }
  const health = {
    quarantined,
    deactivated,
    verifiedOk,
    unknown: list.length - quarantined - verifiedOk,
  };
  return {
    total: list.length + (prox.configured ? 1 : 0),
    health,
    firstTry: first
      ? { id: first.id, name: first.name, host: sourceHost(first) }
      : (prox.configured ? { id: 'prox', name: 'Pro-X', host: prox.host } : null),
    cleared: Boolean(state.cleared),
    prox: { configured: prox.configured, host: prox.host, node: prox.node },
  };
}

// Chat me paste ki gayi Firebase URLs pehchano — bina add flow khole bhi
// paste karne se add ho jayein (user ki maang: chat me daal ke add karo).
export function textHasFirebaseUrls(text = '') {
  const { entries } = parseFirebaseSourceBulkInput(text);
  return entries.length > 0;
}
