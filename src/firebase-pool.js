// ===== 📱 FIREBASE POOL — number pool + pool cursor =====
//
// Pool = clients node (device profiles) + legacy numbers node fallback.
// Parser device ke mobNo / mobile / number / sims[].phoneNumber padhta hai.
// Diagnostics: har load ke baad counts + reject wajah + unread phone-like
// FIELD NAMES only — phone values kabhi log nahi hote.
//
// LIVE PROBE (2026-12-05, 100 sources): ~1/3 sources Firebase 423
// "database has been deactivated" dete hain (permanent — 24h quarantine,
// scan me skip). Sirf ~2% sources ke clients me phone fields hain
// (mobNo/mobile/number — parser inhe padhta hai; koi entry sirf
// msisdn/phoneNumber jaisi extra field nahi rakhti, isliye parser
// extension ki zaroorat nahi). Baaki devices sirf metadata hain —
// 0 numbers = asli data, fake nahi. sms/user_data ke number SMS
// counterparty/destination hain, device ka apna number nahi — pool
// number ke liye use nahi hote.
//
// Pool cursor: run-scoped — saare run sources order me try hote hain.
// Jis source se number mila, cursor wahin rukta hai (OTP polling usi
// source se hoti hai). Sirf first-try source padhna purana bug tha —
// yahan kabhi nahi hota.

import { fbGet, sourceHost } from './firebase-rest.js';
import { listRunSources, recordSourceResult, listQuarantinedSources } from './firebase-sources.js';
import { isPhoneUsed } from './store.js';
import { normalizePoolPhone } from './phone-utils.js';
import { proxRunSource, listProxPoolNumbers } from './firebase-prox.js';

// phone-utils se re-export (purane imports chalte rahen).
export { normalizePoolPhone };

export function isValidPoolPhone(phone) {
  return /^[6789]\d{9}$/.test(String(phone || ''));
}

// ---- legacy numbers node parser ----
function poolEntryFrom(childKey, value) {
  let phone = null;
  let status = '';
  let label = '';
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    phone = normalizePoolPhone(
      value.number ?? value.phone ?? value.mobile ?? value.num ?? value.msisdn ?? value.value,
    );
    status = String(value.status ?? value.state ?? '').trim();
    label = String(value.label ?? value.name ?? '').trim();
  } else if (typeof value === 'string' || typeof value === 'number') {
    phone = normalizePoolPhone(value);
  }
  if (!phone) phone = normalizePoolPhone(childKey);
  if (!phone) return null;
  return { phone, status, label, childKey: String(childKey), deviceId: '', noPatch: false };
}

export function parseLegacyPool(raw) {
  if (raw === null || raw === undefined) return [];
  const out = [];
  const seen = new Set();
  const push = (entry) => {
    if (entry && !seen.has(entry.phone)) {
      seen.add(entry.phone);
      out.push(entry);
    }
  };
  if (Array.isArray(raw)) {
    raw.forEach((item, idx) => push(poolEntryFrom(idx, item)));
  } else if (typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) push(poolEntryFrom(key, value));
  }
  return out;
}

// ---- clients node parser ----
const PHONE_LIKE_FIELD = /phone|mobile|mob|msisdn|tel|sim|number|contact/i;
const READ_CLIENT_PHONE_FIELDS = new Set(['mobno', 'mobile', 'number', 'sims']);

let lastClientsParseDiag = null;
export function getLastClientsParseDiagnostics() {
  if (!lastClientsParseDiag) return null;
  return {
    ...lastClientsParseDiag,
    rejectReasons: { ...lastClientsParseDiag.rejectReasons },
    unreadPhoneFields: [...lastClientsParseDiag.unreadPhoneFields],
  };
}

function onlineStateFromValue(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (['true', '1', 'online', 'active', 'connected', 'available', 'alive', 'on', 'yes', 'y'].includes(v)) return true;
  if (['false', '0', 'offline', 'inactive', 'disconnected', 'unavailable', 'dead', 'off', 'no', 'n'].includes(v)) return false;
  return null;
}

export function clientOnlineState(client) {
  if (!client || typeof client !== 'object') return null;
  const fields = ['online', 'isOnline', 'connected', 'isConnected', 'active', 'isActive', 'presence', 'status', 'state'];
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(client, field)) continue;
    const state = onlineStateFromValue(client[field]);
    if (state !== null) return state;
  }
  return null;
}

export function parseClientsPool(raw) {
  const diag = {
    devices: 0,
    parsed: 0,
    rejectReasons: { noPhoneField: 0, normalizationFail: 0, nonObjectEntry: 0, clientsIsArray: 0 },
    unreadPhoneFields: [],
    simsNotArray: 0,
  };
  const unread = new Set();
  const finish = (out) => {
    diag.parsed = out.length;
    diag.unreadPhoneFields = [...unread];
    lastClientsParseDiag = diag;
    return out;
  };
  if (!raw || typeof raw !== 'object') return finish([]);
  if (Array.isArray(raw)) {
    diag.devices = raw.length;
    diag.rejectReasons.clientsIsArray = raw.length;
    return finish([]);
  }
  const out = [];
  const seen = new Set();
  for (const [deviceId, c] of Object.entries(raw)) {
    if (!c || typeof c !== 'object') { diag.rejectReasons.nonObjectEntry += 1; continue; }
    diag.devices += 1;
    const label = String(c.modelName || c.service_provider || '').trim();
    const onlineState = clientOnlineState(c);
    const online = onlineState === null ? undefined : onlineState;
    const joined = String(c.joined || '').trim();
    const candidates = [c.mobNo, c.mobile, c.number, ...(Array.isArray(c.sims) ? c.sims.map((s) => s?.phoneNumber) : [])];
    // Sirf FIELD KA NAAM log hota hai, value kabhi nahi.
    for (const key of Object.keys(c)) {
      const low = String(key).toLowerCase();
      if (PHONE_LIKE_FIELD.test(key) && !READ_CLIENT_PHONE_FIELDS.has(low) && unread.size < 10) unread.add(key);
    }
    if (c.sims !== undefined && c.sims !== null && !Array.isArray(c.sims)) diag.simsNotArray += 1;
    const hasCandidate = candidates.some((v) => v !== null && v !== undefined && String(v).trim() !== '');
    const beforeCount = out.length;
    const localSeen = new Set();
    for (const rawNum of candidates) {
      const phone = normalizePoolPhone(rawNum);
      if (!phone || localSeen.has(phone)) continue;
      localSeen.add(phone);
      if (seen.has(phone)) continue;
      seen.add(phone);
      out.push({
        phone,
        deviceId: String(c.deviceId || deviceId),
        online,
        label,
        joined,
        status: '',
        childKey: String(deviceId),
        noPatch: true,
      });
    }
    if (out.length === beforeCount) {
      if (!hasCandidate) diag.rejectReasons.noPhoneField += 1;
      else diag.rejectReasons.normalizationFail += 1;
    }
  }
  return finish(out);
}

// ---- per-source pool load (source explicit — koi global nahi) ----
let lastPoolDiag = null;
export function getLastPoolDiagnostics() {
  if (!lastPoolDiag) return null;
  return {
    ...lastPoolDiag,
    rejectReasons: { ...(lastPoolDiag.rejectReasons || {}) },
    unreadPhoneFields: [...(lastPoolDiag.unreadPhoneFields || [])],
  };
}

// phone → deviceIds index (OTP ke liye) — aakhri loaded source ka.
let indexCache = { at: 0, byPhone: new Map(), sourceId: '' };

export function findDeviceIdsForPhone(phone) {
  const cached = indexCache.byPhone.get(phone);
  const fresh = Date.now() - indexCache.at < 5 * 60_000;
  return cached && fresh ? [...cached] : [];
}

export function poolIndexSourceId() {
  return indexCache.sourceId;
}

export async function listPoolNumbers(source, { timeoutMs = 30_000 } = {}) {
  if (!source?.url) throw new Error('Firebase source URL missing hai.');
  const diag = {
    sourceHost: sourceHost(source),
    sourceId: source.id || '',
    clientsFetched: 0,
    clientsIsArray: false,
    clientsParsed: 0,
    fellBackToLegacy: false,
    legacyFetched: 0,
    legacyParsed: 0,
    rejectReasons: {},
    unreadPhoneFields: [],
    simsNotArray: 0,
    nonObjectEntries: 0,
    error: '',
  };
  const finish = (pool) => { lastPoolDiag = diag; return pool; };

  // Pro-X source — service-account auth se numbers node padho.
  if (source?.kind === 'prox') {
    try {
      const { pool, diag: pdiag } = await listProxPoolNumbers({ timeoutMs });
      diag.prox = true;
      diag.sourceHost = pdiag.host || sourceHost(source);
      diag.legacyFetched = pdiag.entries;
      diag.legacyParsed = pdiag.parsed;
      diag.skippedUsed = pdiag.skippedUsed || 0;
      diag.error = pdiag.error || '';
      rebuildIndex(pool, source.id);
      // Load safal = healthy — pool khali ho to bhi fail nahi. Khali
      // source ko fail ginna (pehle: ok = pool.length > 0) use 30-min
      // quarantine me daal deta tha, jabki wo load ho raha tha.
      recordSourceResult(source.id, { ok: true });
      return finish(pool);
    } catch (e) {
      diag.prox = true;
      diag.error = String(e?.message || e).slice(0, 160);
      lastPoolDiag = diag;
      recordSourceResult(source.id, { ok: false, error: diag.error });
      throw e;
    }
  }

  const clientsPath = source.clientsPath || 'clients';
  const legacyPath = source.numbersPath || 'numbers';
  const forcedLegacy = Boolean(source.numbersPath);

  if (!forcedLegacy) {
    let raw = null;
    try {
      raw = await fbGet(source, clientsPath, {}, timeoutMs, { retries: 1 });
    } catch (e) {
      // Sirf asal 404 par legacy fallback; timeout/network/401/423 ko
      // chhupa kar "pool khali" mat banao — caller ko exact wajah mile.
      if (!/Firebase 404\b/.test(String(e?.message || ''))) {
        diag.error = String(e?.message || e).slice(0, 160);
        lastPoolDiag = diag;
        recordSourceResult(source.id, { ok: false, error: diag.error });
        throw e;
      }
      raw = null;
    }
    if (raw && typeof raw === 'object') {
      diag.clientsFetched = Array.isArray(raw) ? raw.length : Object.keys(raw).length;
      diag.clientsIsArray = Array.isArray(raw);
      const pool = parseClientsPool(raw);
      diag.clientsParsed = pool.length;
      const cd = getLastClientsParseDiagnostics();
      if (cd) {
        diag.rejectReasons = cd.rejectReasons;
        diag.unreadPhoneFields = cd.unreadPhoneFields;
        diag.simsNotArray = cd.simsNotArray;
        diag.nonObjectEntries = cd.rejectReasons.nonObjectEntry || 0;
      }
      if (pool.length) {
        rebuildIndex(pool, source.id);
        recordSourceResult(source.id, { ok: true });
        return finish(pool);
      }
    }
    diag.fellBackToLegacy = true;
  }

  let legacyRaw;
  try {
    legacyRaw = await fbGet(source, legacyPath, {}, timeoutMs, { retries: 1 });
  } catch (e) {
    diag.error = String(e?.message || e).slice(0, 160);
    lastPoolDiag = diag;
    recordSourceResult(source.id, { ok: false, error: diag.error });
    throw e;
  }
  diag.legacyFetched = Array.isArray(legacyRaw) ? legacyRaw.length : (legacyRaw && typeof legacyRaw === 'object' ? Object.keys(legacyRaw).length : 0);
  const pool = parseLegacyPool(legacyRaw);
  diag.legacyParsed = pool.length;
  rebuildIndex(pool, source.id);
  // Load safal = healthy — pool khali ho to bhi fail nahi (upar prox
  // branch jaisa). Khali source ko fail ginna use bekaar quarantine
  // karta tha aur run list chhoti kar deta tha.
  recordSourceResult(source.id, { ok: true });
  return finish(pool);
}

function rebuildIndex(pool, sourceId) {
  const byPhone = new Map();
  for (const entry of pool) {
    if (!entry.deviceId) continue;
    if (!byPhone.has(entry.phone)) byPhone.set(entry.phone, new Set());
    byPhone.get(entry.phone).add(entry.deviceId);
  }
  indexCache = { at: Date.now(), byPhone, sourceId: sourceId || '' };
}

// ---- pool cursor: saare run sources, just-added pehle ----
// Pro-X source (env se) sabse pehle — video flow me Pro X Panel ke numbers
// pehle aate hain. Wahi URL URL-pool me bhi ho to ek baar hi aata hai
// (Pro-X path auth ke saath padhta hai, isliye wahi jeetta hai).
export function runSourcesWithProx() {
  const base = listRunSources();
  const prox = proxRunSource();
  if (!prox) return base;
  const proxKey = String(prox.url || '').toLowerCase();
  const rest = base.filter((s) => String(s?.url || '').toLowerCase() !== proxKey);
  return [prox, ...rest];
}

export function createPoolCursor(sources = null, { firstIds = [] } = {}) {
  const ordered = Array.isArray(sources) && sources.length ? sources : runSourcesWithProx();
  const first = [];
  const rest = [];
  const firstSet = new Set(firstIds || []);
  for (const src of ordered) {
    if (firstSet.has(src.id)) first.push(src);
    else rest.push(src);
  }
  return { sources: [...first, ...rest], index: 0 };
}

export function logPoolDiag(label) {
  try {
    const d = getLastPoolDiagnostics();
    if (!d) return;
    if (d.prox) {
      console.log(
        `[GoldDrop] Pool ${label}: prox ${d.legacyFetched} → ${d.legacyParsed} numbers`
        + (d.skippedUsed ? ` · used-skip:${d.skippedUsed}` : '')
        + (d.error ? ` · err: ${d.error.slice(0, 120)}` : ''),
      );
      return;
    }
    const rejects = Object.entries(d.rejectReasons || {}).filter(([, n]) => n > 0).map(([k, n]) => `${k}:${n}`).join(', ');
    console.log(
      `[GoldDrop] Pool ${label}: clients ${d.clientsFetched} → ${d.clientsParsed} numbers`
      + (d.fellBackToLegacy ? ` · legacy ${d.legacyFetched} → ${d.legacyParsed}` : '')
      + (rejects ? ` · reject {${rejects}}` : '')
      + (d.unreadPhoneFields?.length ? ` · unread fields: ${d.unreadPhoneFields.join(', ')}` : '')
      + (d.simsNotArray ? ` · sims-not-array:${d.simsNotArray}` : ''),
    );
  } catch {}
}

// Cursor ke sources ko order me try karo. Jis source se number mila,
// cursor wahin rukta hai — OTP polling usi source se hoti hai.
// Returns { phone, source } — source OTP provider ko milega.
export async function getNextNumber({ excludePhones = [], poolCursor = null, timeoutMs = 30_000, shouldAbort = null } = {}) {
  const excluded = new Set((excludePhones || []).map((p) => String(p).replace(/\D/g, '').slice(-10)));
  const pickFromPool = (pool) => (pool || []).find((e) => {
    const phone = String(e?.phone || '').replace(/\D/g, '').slice(-10);
    return isValidPoolPhone(phone) && !excluded.has(phone) && !isPhoneUsed(phone);
  });

  // Cursor nahi to sirf first-try source (purana single-source behaviour —
  // sirf diagnostics/checker ke liye; claim loop hamesha cursor banata hai).
  if (!poolCursor || !Array.isArray(poolCursor.sources) || !poolCursor.sources.length) {
    const sources = listRunSources();
    if (!sources.length) throw new Error('Firebase pool me koi source nahi hai — Settings → Firebase Sources me add karo.');
    const src = sources[0];
    const pool = await listPoolNumbers(src, { timeoutMs });
    logPoolDiag(`first-try (${sourceHost(src)})`);
    const entry = pickFromPool(pool);
    if (!entry) throw new Error('Firebase pool me koi fresh number nahi mila');
    return { phone: String(entry.phone).replace(/\D/g, '').slice(-10), source: src };
  }

  const runSources = poolCursor.sources;
  let loadedAny = false;
  let lastError = '';
  let tried = 0;
  for (; poolCursor.index < runSources.length; poolCursor.index += 1) {
    if (typeof shouldAbort === 'function' && shouldAbort()) {
      throw new Error('aborted');
    }
    const src = runSources[poolCursor.index];
    const label = `source ${poolCursor.index + 1}/${runSources.length} (${src?.name || sourceHost(src) || 'unknown'})`;
    try {
      const pool = await listPoolNumbers(src, { timeoutMs });
      loadedAny = true;
      tried += 1;
      logPoolDiag(label);
      const entry = pickFromPool(pool);
      if (entry) {
        console.log(`[GoldDrop] Pool ${label}: number mila — OTP polling isi source se hogi.`);
        return { phone: String(entry.phone).replace(/\D/g, '').slice(-10), source: src };
      }
    } catch (e) {
      if (/aborted/i.test(String(e?.message || ''))) throw e;
      lastError = String(e?.message || e);
      tried += 1;
      console.warn(`[GoldDrop] Pool ${label} fail: ${lastError.slice(0, 160)}`);
    }
  }
  console.warn(`[GoldDrop] Pool scan khatam: ${tried} source(s) try kiye, ${listQuarantinedSources().length} quarantined-skip, koi usable number nahi mila.`);
  if (!loadedAny && lastError) throw new Error(lastError);
  throw new Error('Firebase pool me koi fresh number nahi mila');
}

// ---- devices view (clients node) ----
// Online/offline ka faisla purane bot ke _clientOnlineState jaisa hai
// (firebase-numbers.js): fields online/isOnline/connected/isConnected/
// active/isActive/presence/status/state, boolean/number/string values.
// Status na mile to null = "unknown" — kabhi zabardasti offline nahi.
// Phone value kabhi return/log nahi hoti — sirf count.
export function parseDevices(raw) {
  const devices = [];
  const diag = { devices: 0, withPhone: 0, withoutPhone: 0, nonObject: 0 };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { devices, diag };
  for (const [key, c] of Object.entries(raw)) {
    if (!c || typeof c !== 'object') { diag.nonObject += 1; continue; }
    diag.devices += 1;
    const deviceId = String(c.deviceId || key);
    const label = String(c.modelName || c.service_provider || '').trim();
    const online = clientOnlineState(c);
    const candidates = [c.mobNo, c.mobile, c.number, ...(Array.isArray(c.sims) ? c.sims.map((s) => s?.phoneNumber) : [])];
    const phones = new Set();
    for (const v of candidates) {
      const p = normalizePoolPhone(v);
      if (p) phones.add(p);
    }
    if (phones.size) diag.withPhone += 1;
    else diag.withoutPhone += 1;
    devices.push({ deviceId, label, online, phoneCount: phones.size, joined: String(c.joined || '').trim() });
  }
  const rank = (d) => (d.online === true ? 2 : d.online === false ? 0 : 1);
  devices.sort((a, b) => rank(b) - rank(a) || String(a.label || a.deviceId).localeCompare(String(b.label || b.deviceId)));
  return { devices, diag };
}

export async function listSourceDevices(source, { timeoutMs = 15_000 } = {}) {
  if (!source?.url) throw new Error('Firebase source URL missing hai.');
  // Pro-X source me devices nahi hote — ye numbers node hai.
  if (source.kind === 'prox') {
    return { devices: [], total: 0, online: 0, offline: 0, unknown: 0, proxNumbersNode: true, error: '' };
  }
  const raw = await fbGet(source, source.clientsPath || 'clients', {}, timeoutMs, { retries: 1 });
  const { devices, diag } = parseDevices(raw);
  const online = devices.filter((d) => d.online === true).length;
  const offline = devices.filter((d) => d.online === false).length;
  return {
    devices,
    total: devices.length,
    online,
    offline,
    unknown: devices.length - online - offline,
    proxNumbersNode: false,
    error: '',
    diag,
  };
}

// ---- All Numbers: saare run sources se asli numbers, ek list ----
// Claim loop jaisa hi order (cursor order — Pro-X pehle, phir just-added,
// phir baaki). Concurrency limit ke saath scan (965 sources sequential
// bahut slow hote). Phone value kabhi log nahi hoti.
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function listAllNumbers({ timeoutMs = 10_000, firstIds = [], shouldAbort = null, maxNumbers = 500, concurrency = 6 } = {}) {
  const cursor = createPoolCursor(null, { firstIds });
  const sources = cursor.sources;
  // Quarantine wale sources fetch HI nahi hote — perSource me skip entry
  // (fetch kiye bina), taaki diagnostics me dikhe kitne skip hue.
  const scannedIds = new Set(sources.map((s) => s.id));
  const skippedEntries = listQuarantinedSources()
    .filter((q) => !scannedIds.has(q.id))
    .map((q) => ({
      id: q.id,
      name: q.name || q.host,
      host: q.host,
      fetched: 0,
      parsed: 0,
      skipped: true,
      error: q.deactivated
        ? 'quarantined — Firebase 423 deactivated'
        : 'quarantined — fail ke baad skip',
    }));
  const perSource = new Array(sources.length + skippedEntries.length);
  for (let i = 0; i < skippedEntries.length; i += 1) perSource[sources.length + i] = skippedEntries[i];
  const seen = new Set();
  const numbers = [];
  let lastError = '';
  const aborted = () => Boolean(typeof shouldAbort === 'function' && shouldAbort());
  if (aborted()) throw new Error('aborted');
  await mapLimit(sources, concurrency, async (src, idx) => {
    if (aborted()) { perSource[idx] = { id: src.id, name: src.name || sourceHost(src), host: sourceHost(src), fetched: 0, parsed: 0, error: 'aborted' }; return; }
    try {
      const pool = await listPoolNumbers(src, { timeoutMs });
      perSource[idx] = { id: src.id, name: src.name || sourceHost(src), host: sourceHost(src), fetched: pool.length, parsed: pool.length, error: '' };
      for (const e of pool) {
        if (seen.has(e.phone)) continue;
        seen.add(e.phone);
        numbers.push({
          phone: String(e.phone),
          sourceId: src.id,
          sourceName: src.name || sourceHost(src),
          sourceHost: sourceHost(src),
          status: String(e.status || ''),
          fresh: !isPhoneUsed(e.phone) && String(e.status || '').toLowerCase() !== 'used',
        });
      }
    } catch (e) {
      if (/aborted/i.test(String(e?.message || ''))) {
        perSource[idx] = { id: src.id, name: src.name || sourceHost(src), host: sourceHost(src), fetched: 0, parsed: 0, error: 'aborted' };
        return;
      }
      lastError = String(e?.message || e);
      perSource[idx] = { id: src.id, name: src.name || sourceHost(src), host: sourceHost(src), fetched: 0, parsed: 0, error: lastError.slice(0, 120) };
    }
  });
  if (aborted()) throw new Error('aborted');
  if (!numbers.length && perSource.every((p) => p && p.error)) {
    throw new Error(lastError || 'Firebase pool me koi fresh number nahi mila');
  }
  const truncated = numbers.length > maxNumbers;
  const shown = truncated ? numbers.slice(0, maxNumbers) : numbers;
  return {
    numbers: shown,
    perSource,
    total: numbers.length,
    freshCount: shown.filter((n) => n.fresh).length,
    usedCount: shown.filter((n) => !n.fresh).length,
    truncated,
    scanned: sources.length,
    skipped: skippedEntries.length,
  };
}
