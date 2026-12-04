import { normalizeFancyText, normalizeSearchText } from './text-utils.js';

export function normalizeIndianMobileNumber(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || !/^\+?[\d\s-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return null;
}

export function normalizePhone10(value = '') {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) return digits;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) return digits.slice(2);
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function extractPhoneFromSegment(segment = '') {
  const normalized = normalizeFancyText(segment);
  const match = normalized.match(/(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/);
  return match ? normalizeIndianMobileNumber(match[0]) : null;
}

function extractPhone(text = '') {
  const normalized = normalizeFancyText(text);
  const lines = normalized.split(/\r?\n/);
  for (const line of lines) {
    if (!/\bnumber\b/i.test(normalizeSearchText(line))) continue;
    const afterLabel = line.includes(':') ? line.slice(line.indexOf(':') + 1) : line;
    const phone = extractPhoneFromSegment(afterLabel) || extractPhoneFromSegment(line);
    if (phone) return phone;
  }
  for (const line of lines) {
    const s = normalizeSearchText(line);
    if (/\bid\b/.test(s)) continue;
    const phone = extractPhoneFromSegment(line);
    if (phone) return phone;
  }
  const withoutIdLines = lines
    .filter((line) => !/^\s*(?:telegram\s*)?id\b/i.test(normalizeSearchText(line)))
    .join('\n');
  return extractPhoneFromSegment(withoutIdLines);
}

function labelledValue(text, label) {
  const lines = normalizeFancyText(text).split(/\r?\n/);
  for (const line of lines) {
    if (!normalizeSearchText(line).includes(label)) continue;
    if (!line.includes(':')) continue;
    return line.slice(line.indexOf(':') + 1).trim();
  }
  return '';
}

function parseForwarderDateTime(raw = '') {
  const m = String(raw || '').match(/(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\s*\|\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return 0;
  let [, d, mo, y, h, mi, ap] = m;
  let hour = Number(h);
  if (ap) {
    const up = ap.toUpperCase();
    if (up === 'PM' && hour < 12) hour += 12;
    if (up === 'AM' && hour === 12) hour = 0;
  }
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), hour, Number(mi)) - (5.5 * 3600_000);
  return Number.isFinite(ms) ? ms : 0;
}

// ── OTP sender pehchaan ────────────────────────────────────────────────────
// Panel SMS me sender tag hota hai: `[CP-blnkit-S]`, `[AX-blnkit-S]`,
// `[SWIGGY]`, `[TOING]`. Real duniya me typo bahut aata hai — `blnkit`
// (i missing) owner ne khud bheja. Isliye exact match nahi, chhoti edit
// distance par match karte hain, warna wo OTP chup-chaap drop ho jata hai.
function lettersOnly(value = '') {
  return String(value || '').toLowerCase().replace(/[^a-z]/g, '');
}

function editDistance(a = '', b = '') {
  const s1 = String(a); const s2 = String(b);
  if (s1 === s2) return 0;
  const m = s1.length; const n = s2.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    const cur = [i];
    for (let j = 1; j <= n; j += 1) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (s1[i - 1] === s2[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[n];
}

// Token me se sender brand nikaalo: `CP-blnkit-S` -> 'blnkit'
function senderTokens(value = '') {
  return String(value || '')
    .split(/[^A-Za-z]+/)
    .map(lettersOnly)
    .filter((t) => t.length >= 4);
}

export function isBlinkitSender(value = '') {
  for (const token of senderTokens(value)) {
    // b-l-n-k-i-t (6) / b-l-n-k-t (5, do letters chhoot gaye) tak allow
    if (token.includes('bln') || token.includes('blink')) return true;
    if (token.length >= 5 && token.length <= 10 && editDistance(token, 'blinkit') <= 2) return true;
  }
  return false;
}

export function isToingSender(value = '') {
  for (const token of senderTokens(value)) {
    if (token.includes('toing') || token.includes('swiggy') || token.includes('swgtns')) return true;
    if (token.length >= 5 && token.length <= 10 && editDistance(token, 'toing') <= 2) return true;
  }
  return false;
}

export function isZeptoSender(value = '') {
  for (const token of senderTokens(value)) {
    if (token.includes('zept') || token.includes('zpto') || token.includes('zpto')) return true;
    if (token.length >= 4 && token.length <= 10 && editDistance(token, 'zepto') <= 2) return true;
  }
  return false;
}

export function isKnownOtpSender(value = '') {
  return isToingSender(value) || isBlinkitSender(value) || isZeptoSender(value);
}

// Provider ka OTP kitne digit ka hota hai.
//   toing / swiggy -> 6 (fixed)
//   blinkit        -> 4-6 (owner ke real Blinkit SMS 4 digit ke hain)
//   zepto          -> 6 (owner ka asli Zepto card: "OTP: 055902")
//   ⚠️ Zepto ko 4-6 mat karo. Prod log me 4-digit "OTP 0412" accept hua aur
//   verify fail — wo Blinkit ka card tha jo Zepto flow me ghus gaya.
// ⚠️ Ye check kabhi bhi hardcoded `^\d{6}$` nahi hona chahiye — Blinkit ke
// valid 4-digit OTP ko "timeout" maan ke number 10m cooldown par daal deta tha
// (bot ne 2.3s me "OTP nahi aaya" bol diya, jabki OTP aa chuka tha).
export function otpLengthRange(provider = '') {
  const p = normalizeFancyText(String(provider || '')).toLowerCase();
  // Sirf Blinkit 4-digit bhejta hai. Zepto/Toing/Swiggy 6-digit.
  if (p.includes('blinkit')) return { min: 4, max: 6 };
  return { min: 6, max: 6 };
}

// ── Provider ka apna brand ────────────────────────────────────────────────
// Prod bug (Zepto ON): Blinkit panel ka card `[CP-blnkit-S] OTP: 0412` Zepto
// number par bhej diya gaya -> "Failed to verify OTP" har slot par.
// Matlab: active provider ka OTP sirf usi brand ke sender se lena chahiye;
// doosre known brand ke sender us flow me bilkul accept nahi hone chahiye.
export function senderBrand(value = '') {
  if (isBlinkitSender(value)) return 'blinkit';
  if (isZeptoSender(value)) return 'zepto';
  if (isToingSender(value)) return 'toing';
  return '';
}

// Active provider ke liye ye sender bilkul galat brand ka hai?
// Unknown sender ('' brand) ko galat nahi maanenge — kai panel brand nahi
// likhte, unka OTP phir bhi valid ho sakta hai.
export function isForeignProviderSender(senderText = '', provider = '') {
  const brand = senderBrand(senderText);
  if (!brand) return false;
  const p = normalizeFancyText(String(provider || '')).toLowerCase();
  const want = p.includes('blinkit') ? 'blinkit'
    : p.includes('zepto') ? 'zepto'
      : (p.includes('toing') || p.includes('swiggy') ? 'toing' : '');
  if (!want) return false;
  return brand !== want;
}

export function isValidOtpCode(code, provider = '') {
  const digits = String(code ?? '').replace(/\D/g, '');
  if (!digits) return false;
  const { min, max } = otpLengthRange(provider);
  if (digits.length < min || digits.length > max) return false;
  if (/^(?:19|20)\d{2}$/.test(digits)) return false;
  return digits === String(code ?? '').trim();
}

const isYearLike = (digits = '') => /^(?:19|20)\d{2}$/.test(String(digits));

// Sender ke hisaab se OTP ki length:
//   Toing / Swiggy -> 6 digit (fixed)
//   Blinkit        -> 4-6 digit (owner ke real SMS 4 digit ke hain: "OTP: 5363")
//   Zepto          -> 4-6 digit (Blinkit jaisa hi)
//   unknown        -> 4-8 (sirf keyword ke paas, warna false positive)
export function extractCodeNearSender(text = '', sender = '') {
  const src = normalizeFancyText(String(text || ''));
  if (!src) return '';
  const shortForm = isBlinkitSender(sender) || isZeptoSender(sender);
  const blinkit = shortForm; // backward-compatible local name
  const range = shortForm ? '{4,6}' : '{6}';
  // Grouped digits seedha capture karo. Pehle `(?:\d[\s-]?){n}` se trailing
  // space bhi capture ho jata tha -> "483920 " ki length 7 -> reject.
  const re = new RegExp(
    `(?:otp|passcode|code|pin)\\s*(?:is|:|-|—|=)?\\s*(\\d${range}(?:[\\s-]\\d+)*)`,
    'i',
  );
  const m = src.match(re);
  if (m) {
    const digits = String(m[1]).replace(/\D/g, '');
    const min = blinkit ? 4 : 6;
    if (digits.length >= min && digits.length <= 6 && !isYearLike(digits)) return digits;
  }
  return '';
}

function extractSixDigitCode(text = '', sender = '') {
  const src = normalizeFancyText(String(text || ''));
  // Sender known hai to uske digit-length par hi match karo (Blinkit = 4 digit).
  const near = extractCodeNearSender(src, sender);
  if (near) return near;

  const blinkit = isBlinkitSender(sender) || isZeptoSender(sender);
  const len = blinkit ? '{4,6}' : '{6}';
  const m = src.match(new RegExp(`(?:swiggy|swgtns|toing|blinkit|blnkit|zepto)[\\s\\S]{0,80}?"\\b(\\d${len})\\b`, 'i'))
    || src.match(new RegExp(`\\b(\\d${len})\\b[\\s\\S]{0,60}?(?:swiggy|swgtns|toing|blinkit|blnkit|zepto|otp|verification|login)`, 'i'));
  if (m && !isYearLike(m[1])) return m[1];
  return '';
}

export function extractLooseOtpCode(text = '', { sender = '' } = {}) {
  const src = normalizeFancyText(String(text ?? ''));
  if (!src) return '';
  if (!/(otp|verif|passcode|\bcode\b|\bpin\b|\bsms\b)/i.test(src)) return '';

  // Sender ke hisaab se length: Blinkit 4-6, warna 6 (Toing). Ye function
  // pehle hard-coded 6-digit tha — isliye Blinkit ke 4-digit OTP kabhi
  // match nahi karte the.
  const widest = isBlinkitSender(sender) ? { min: 4, max: 6 } : { min: 6, max: 6 };
  const brand = isBlinkitSender(src) ? { min: 4, max: 6 } : widest;
  const usable = (value = '', range = brand) => {
    const digits = String(value).replace(/\D/g, '');
    if (digits.length < range.min || digits.length > range.max) return '';
    if (/^(19|20)\d{2}$/.test(digits)) return '';
    return digits;
  };

  // 1. "OTP: 5363" / "code is 5363"
  const labeled = /(?:otp|passcode|\bcode\b|\bpin\b)\s*(?:is|:|-|—|=)?\s*((?:\d[\s\-]?){4,8})(?!\d)/gi;
  let m;
  while ((m = labeled.exec(src))) {
    const digits = usable(m[1]);
    if (digits) return digits;
  }
  // 2. "536 3" / "53-63"
  for (const range of [{ min: 4, max: 6 }, { min: 6, max: 6 }]) {
    const spaced = /(?<!\d)(\d{2,3})[\s\-](\d{2,4})(?!\d)/g;
    while ((m = spaced.exec(src))) {
      const digits = usable(`${m[1]}${m[2]}`, range);
      if (digits) return digits;
    }
  }
  // 3. "5363 is your Blinkit OTP"
  const leading = /(?<!\d)(\d{4,6})(?!\d)\s*(?:is\s+)?(?:your\s+)?(?:swiggy|swgtns|toing|blinkit|blnkit\s+)?(?:otp|code|pin)/i;
  m = src.match(leading);
  if (m) {
    const digits = usable(m[1]);
    if (digits) return digits;
  }
  // 4. Sirf digits — is case me 4-digit tabhi lo jab sender Blinkit ho,
  //    warna random "2026" saal OTP ban jayega.
  for (const range of [{ min: 6, max: 6 }, { min: 4, max: 4 }]) {
    if (range.min === 4 && !isBlinkitSender(sender) && !isBlinkitSender(src)) continue;
    const plain = src.match(new RegExp(`(?<!\\d)\\d{${range.min}}(?!\\d)`, 'g')) || [];
    for (const value of plain) {
      const digits = usable(value, range);
      if (digits) return digits;
    }
  }
  return '';
}

export function parseOtpCardText(text = '') {
  const normalized = normalizeFancyText(text);
  const phone = extractPhone(normalized);
  const statusRaw = labelledValue(normalized, 'status');
  const status = (statusRaw.match(/[A-Za-z]+/) || [''])[0].toUpperCase();
  const deviceRaw = labelledValue(normalized, 'device') || labelledValue(normalized, 'finder key');
  const device = (deviceRaw.match(/[A-Za-z0-9._-]+/) || [''])[0];

  const cleanSender = (v = '') => String(v || '')
    .split(/\s*(?:\||→|=>|-{2,}|OTP\b)/i)[0]
    .trim()
    .replace(/^[{([<>\s]+|[\]})<>\s,;:]+$/g, '')
    .slice(0, 80);

  const senderMatch = normalized.match(/LAST\s+SMS\s*(?:[:\-]\s*)?[\[({\u003e]\s*([^\]\)}\n\u003c]+)\s*[\])}]/i)
    || normalized.match(/LAST\s+SMS\s*(?:FROM\s*)?[:\-]\s*([A-Za-z0-9][A-Za-z0-9 ._-]{1,79})/i)
    || normalized.match(/(?:^|\n)\s*(?:SENDER|FROM)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 ._-]{1,79})/i)
    || normalized.match(/[\[({\u003e]\s*([A-Z0-9._-]*(?:SWIGGY|SWI-GY|SWGTNS|TOING|BLINKIT|BLNKIT)[A-Z0-9._-]*)\s*[\])}]/i)
    // Sender tag strict patterns se chhoot sakta hai (typo, fancy text). Fallback:
    // jo bhi bracket tag ho, brand-match karo.
    || normalized.match(/[\[({\u003e]\s*([A-Za-z0-9._-]{2,40})\s*[\])}]/);
  let sender = senderMatch ? cleanSender(senderMatch[1]) : '';
  if (!isKnownOtpSender(sender)) {
    // Bracket tag ka brand guess — `CP-blnkit-S` jaisa typo bhi pakdo
    for (const m2 of normalized.matchAll(/[\[({\u003e]\s*([A-Za-z0-9._-]{2,40})\s*[\])}]/g)) {
      if (isKnownOtpSender(m2[1])) { sender = cleanSender(m2[1]); break; }
    }
  }

  // ⚠️ CODE SENDER SE PEHLE — Blinkit 4-digit OTP bhejta hai ("OTP: 5363"),
  // Toing 6-digit. Pehle yahan hard-coded \d{6} tha, isliye Blinkit ke saare
  // OTP chup-chaap drop ho rahe the (bot "unable to process").
  let code = extractCodeNearSender(normalized, sender);
  if (!code) code = extractSixDigitCode(normalized, sender);

  const rawTime = (normalized.match(/(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4}\s*\|\s*\d{1,2}:\d{2}\s*(?:AM|PM)?)/i) || [])[1] || '';
  const smsTimeMs = rawTime ? parseForwarderDateTime(rawTime) : 0;
  const signature = code ? [sender, code, smsTimeMs || rawTime, phone || ''].join('|') : '';

  return {
    phone,
    status,
    device,
    sender,
    code,
    rawTime,
    smsTimeMs,
    signature,
    normalizedText: normalized,
  };
}

export function candidateIsNew(candidate = {}, baseline = {}) {
  const ids = baseline?.ids instanceof Set ? baseline.ids : new Set(baseline?.ids || []);
  const codes = baseline?.codes instanceof Set ? baseline.codes : new Set(baseline?.codes || []);
  const rejectedCodes = baseline?.rejectedCodes instanceof Set
    ? baseline.rejectedCodes
    : new Set(baseline?.rejectedCodes || []);
  const maxMsgId = Number(baseline?.messageId) || 0;
  const afterMs = Number(baseline?.afterMs || baseline?.ts) || 0;

  if (!candidate?.parsed?.code) return false;
  if (rejectedCodes.has(String(candidate.parsed.code))) return false;
  if (candidate.idKey && ids.has(candidate.idKey)) return false;

  // Brand-new message id posted after watermark -> definitely fresh!
  if (maxMsgId > 0 && Number(candidate.messageId) > maxMsgId) {
    return true;
  }

  // Existing message edited after watermark -> fresh if code changed or timestamp newer
  const candTs = Number(candidate.ts) || 0;
  const smsTs = Number(candidate.parsed?.smsTimeMs) || 0;
  const effectiveTs = Math.max(candTs, smsTs);

  // Allow 1.5s clock skew on Telegram server timestamps
  if (afterMs > 0 && effectiveTs > 0 && effectiveTs >= afterMs - 1_500) {
    if (!codes.has(candidate.parsed.code)) return true;
    // Same code repeated ONLY if it's genuinely a new edit/signature not in baseline ids
    return !ids.has(candidate.idKey);
  }

  // Code never seen in baseline at all -> fresh
  if (!codes.has(candidate.parsed.code)) {
    return afterMs <= 0 || effectiveTs === 0 || effectiveTs >= afterMs - 5_000;
  }

  return false;
}
