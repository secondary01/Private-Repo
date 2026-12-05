// ===== 🔐 FIREBASE OTP — SMS inbox se code (Gold Drop claim ke liye) =====
//
// OTP device ke messages node (messages/<deviceId>) se aata hai.
// Watermark: number bhejne se THIK PEHLE inbox ka snapshot lo — uske
// baad aaya code hi is claim ka naya OTP hai. Purana code kabhi dobara
// nahi jata. OTP value kabhi log nahi hoti — sirf "code mila / nahi mila".
// Gold Drop claim ka OTP Swiggy sender ka nahi hota, isliye Swiggy wale
// messages ko candidate se bahar rakho (galat OTP type hone se bacho).

import { fbGet } from './firebase-rest.js';
import { findDeviceIdsForPhone, normalizePoolPhone } from './firebase-pool.js';
import { fetchProxOtpCandidates } from './firebase-prox.js';

const seg = (part) => encodeURIComponent(String(part));

function messageBodyOf(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    return String(v.body ?? v.message ?? v.text ?? v.sms ?? v.msg ?? v.content ?? v.otpMessage ?? '');
  }
  return '';
}

export function parseTs(t) {
  if (t === null || t === undefined || t === '') return null;
  if (typeof t === 'number' && Number.isFinite(t)) {
    if (t > 1e12) return t;
    if (t > 1e9) return t * 1000;
    return null;
  }
  const s = String(t).trim();
  if (/^\d+$/.test(s)) return parseTs(Number(s));
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseForwarderDateTime(t) {
  if (t === null || t === undefined || t === '') return null;
  if (typeof t === 'number') return parseTs(t);
  const s = String(t).trim();
  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})\s*\|\s*(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return parseTs(s);
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  let hh = Number(m[4]);
  const mm = Number(m[5]);
  const ap = String(m[6] || '').toLowerCase();
  if (ap === 'pm' && hh < 12) hh += 12;
  if (ap === 'am' && hh === 12) hh = 0;
  if (day > 31 || month > 12 || hh > 23 || mm > 59) return null;
  // Forwarder phones IST par hain → UTC epoch me badlo.
  return Date.UTC(year, month - 1, day, hh, mm) - (5.5 * 3600 * 1000);
}

function messageTsOf(v) {
  if (!v || typeof v !== 'object') return null;
  const dt = parseForwarderDateTime(v.dateTime);
  if (dt) return dt;
  const t = v.date ?? v.timestamp ?? v.time ?? v.createdAt ?? v.created_at ?? v.at ?? v.ts ?? v.sentAt;
  return parseTs(t);
}

// Standalone 6-digit code — pehle OTP-context line, phir koi bhi line.
export function extractSixDigitCode(text) {
  const src = String(text ?? '');
  if (!src) return '';
  const pick6 = (s) => (s.match(/(?<!\d)\d{6}(?!\d)/) || [])[0] || '';
  const six = pick6(src);
  return six;
}

function candidateFrom(idKey, v, via, meta = '') {
  const body = messageBodyOf(v);
  const code = extractSixDigitCode(body);
  if (!code) return null;
  return { idKey, code, ts: messageTsOf(v), body, meta, via };
}

function phoneVariants(phone) {
  return [phone, `91${phone}`, `+91${phone}`, `0${phone}`];
}

function looksLikeMessageNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const keys = Object.keys(node);
  return keys.some((k) => ['body', 'message', 'text', 'sms', 'msg', 'content', 'otpMessage'].includes(k))
    || keys.some((k) => ['date', 'timestamp', 'time', 'createdAt', 'at', 'ts', 'sentAt', 'dateTime'].includes(k));
}

// source explicit — jis source se number mila, OTP bhi usi se aayega.
// Pro-X source ka OTP uske numbers node ke last_otp se aata hai.
export async function fetchOtpCandidates(phone, source, opts = {}) {
  if (source?.kind === 'prox') return fetchProxOtpCandidates(phone, opts);
  const out = [];
  if (!source?.url) return out;
  const messagesPath = String(source.messagesPath || 'messages').replace(/^\/+/, '').replace(/\/+$/, '');
  const timeoutMs = Math.max(2_000, Number(opts.timeoutMs) || 8_000);
  const limitToLast = Math.max(5, Number(opts.limitToLast) || 25);

  // 1) PRIMARY — device messages node
  const deviceIds = Array.isArray(opts.deviceIds) && opts.deviceIds.length
    ? opts.deviceIds
    : findDeviceIdsForPhone(phone);
  let anyDeviceNodeFound = false;
  if (deviceIds.length) {
    const deviceNodes = await Promise.all(deviceIds.map(async (deviceId) => {
      try {
        return [deviceId, await fbGet(source, `${messagesPath}/${seg(deviceId)}`, { orderBy: '"$key"', limitToLast }, timeoutMs)];
      } catch { return [deviceId, null]; }
    }));
    for (const [deviceId, node] of deviceNodes) {
      if (!node) continue;
      anyDeviceNodeFound = true;
      const entries = Array.isArray(node)
        ? node.map((m, i) => [i, m])
        : (typeof node === 'object' ? Object.entries(node) : []);
      for (const [k, m] of entries) {
        const sender = m && typeof m === 'object' ? String(m.sender || '') : '';
        const c = candidateFrom(`messages/${deviceId}/${k}`, m, 'device', sender);
        if (c) out.push(c);
      }
    }
    if (anyDeviceNodeFound) return out;
  }

  // 2) FAST PATH (otp/<number>) + 3) LEGACY sms/<number>
  const otpPath = String(source.otpPath || 'otp').replace(/^\/+/, '').replace(/\/+$/, '');
  const smsPath = String(source.smsPath || 'sms').replace(/^\/+/, '').replace(/\/+$/, '');
  const variants = phoneVariants(phone);
  const [otpNodes, smsNodes] = await Promise.all([
    Promise.all(variants.map(async (variant) => {
      try { return [variant, await fbGet(source, `${otpPath}/${seg(variant)}`, {}, timeoutMs)]; } catch { return [variant, null]; }
    })),
    Promise.all(variants.map(async (variant) => {
      try { return [variant, await fbGet(source, `${smsPath}/${seg(variant)}`, {}, timeoutMs)]; } catch { return [variant, null]; }
    })),
  ]);
  for (const [variant, node] of otpNodes) {
    if (node === null || node === undefined) continue;
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      const inner = node.code ?? node.otp ?? node.value ?? null;
      if (inner !== null && inner !== undefined) {
        const c = candidateFrom(`otp:${variant}`, inner, 'otp');
        if (c) out.push(c);
      } else {
        for (const [k, v] of Object.entries(node)) {
          const c = candidateFrom(`otp:${variant}/${k}`, v, 'otp');
          if (c) out.push(c);
        }
      }
    } else {
      const c = candidateFrom(`otp:${variant}`, node, 'otp');
      if (c) out.push(c);
    }
  }
  for (const [variant, node] of smsNodes) {
    if (node === null || node === undefined) continue;
    if (Array.isArray(node)) {
      node.forEach((m, i) => {
        const sender = m && typeof m === 'object' ? String(m.sender || '') : '';
        const c = candidateFrom(`sms/${variant}/${i}`, m, 'sms', sender);
        if (c) out.push(c);
      });
    } else if (typeof node === 'object') {
      if (looksLikeMessageNode(node)) {
        const c = candidateFrom(`sms/${variant}`, node, 'sms', String(node.sender || ''));
        if (c) out.push(c);
      } else {
        for (const [k, v] of Object.entries(node)) {
          const c = candidateFrom(`sms/${variant}/${k}`, v, 'sms', v && typeof v === 'object' ? String(v.sender || '') : '');
          if (c) out.push(c);
        }
      }
    } else {
      const c = candidateFrom(`sms/${variant}`, node, 'sms');
      if (c) out.push(c);
    }
  }

  // 4) LEGACY flat fallback — { pushId: { phone, body, date } }
  if (!out.length) {
    let flat = null;
    try { flat = await fbGet(source, smsPath, {}, timeoutMs); } catch { flat = null; }
    const entries = Array.isArray(flat)
      ? flat.map((m, i) => [i, m])
      : (flat && typeof flat === 'object' ? Object.entries(flat) : []);
    for (const [k, v] of entries) {
      if (!v || typeof v !== 'object') continue;
      const entryPhone = normalizePoolPhone(v.phone ?? v.number ?? v.from ?? v.sender ?? v.address ?? v.msisdn ?? v.mobile);
      if (!entryPhone || entryPhone !== phone) continue;
      const c = candidateFrom(`sms/${k}`, v, 'sms', String(v.sender || ''));
      if (c) out.push(c);
    }
  }
  return out;
}

// OTP dispatch se PEHLE inbox ka snapshot — purane codes kabhi accept na hon.
// { ids: Set<idKey>, codes: Set<6-digit> }
export async function snapshotSeenOtpState(phone, source, opts = {}) {
  try {
    const cands = await fetchOtpCandidates(phone, source, opts);
    return {
      ids: new Set(cands.map((c) => c.idKey)),
      codes: new Set(cands.map((c) => c.code)),
    };
  } catch {
    return { ids: new Set(), codes: new Set() };
  }
}

const isSwiggyCandidate = (c) => /swiggy|swgtns/i.test(`${c.body || ''} ${c.meta || ''}`);

// Gold Drop OTP ka wait — number bhejne ke baad call karo.
// baseline = snapshotSeenOtpState (number bhejne se pehle). Swiggy sender
// ke codes kabhi nahi (galat OTP se bacho). Milne par {code,...} warna {code:''}.
export async function waitForOtpCode(phone, source, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs ?? 60_000);
  const pollMs = Number(opts.pollMs ?? 1_500);
  const baseline = opts.baseline || null;
  const seen = baseline && baseline.ids instanceof Set ? baseline.ids : new Set();
  const seenCodes = baseline && baseline.codes instanceof Set ? baseline.codes : new Set();
  const shouldAbort = typeof opts.shouldAbort === 'function' ? opts.shouldAbort : null;
  const aborted = () => Boolean(shouldAbort && shouldAbort());
  const deadline = Date.now() + Math.max(1_000, timeoutMs);
  if (aborted()) return { code: '', aborted: true };
  for (;;) {
    try {
      const cands = await fetchOtpCandidates(phone, source, { deviceIds: opts.deviceIds });
      const fresh = (cands || [])
        .filter((c) => !seen.has(c.idKey) && !seenCodes.has(c.code))
        .filter((c) => /^\d{6}$/.test(String(c.code || '')))
        .filter((c) => !isSwiggyCandidate(c))
        .sort((a, b) => (b.ts || 0) - (a.ts || 0));
      if (fresh.length) return { code: fresh[0].code, via: fresh[0].via, ts: fresh[0].ts, idKey: fresh[0].idKey };
    } catch {
      // poll error = ek round skip, agla poll phir try karega
    }
    if (aborted()) return { code: '', aborted: true };
    if (Date.now() >= deadline) return { code: '' };
    await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
    if (aborted()) return { code: '', aborted: true };
  }
}

// Bridge ke liye provider factory — number + source milte hi provider banao.
// usage: const provider = makeOtpProvider(phone, source, { timeoutMs: 60000 });
//        const otp = await provider({ watermark });
export function makeOtpProvider(phone, source, opts = {}) {
  return async (otpCtx = {}) => {
    const res = await waitForOtpCode(phone, source, {
      timeoutMs: opts.timeoutMs ?? 60_000,
      pollMs: opts.pollMs ?? 1_500,
      baseline: otpCtx.watermark || null,
      shouldAbort: otpCtx.shouldAbort || opts.shouldAbort || null,
      deviceIds: opts.deviceIds,
    });
    if (res?.aborted) return { code: '', aborted: true };
    if (res?.code) return { code: res.code, via: res.via };
    return { code: '', error: 'Firebase SMS inbox me code nahi mila (60s budget khatam)' };
  };
}

// Bridge ke liye watermark factory — number bhejne se THIK PEHLE call karo.
export function makeOtpWatermark(phone, source, opts = {}) {
  return async () => snapshotSeenOtpState(phone, source, opts);
}
