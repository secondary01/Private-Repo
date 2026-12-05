// ===== 📱 PHONE HELPERS — Indian mobile numbers =====

export function normalizeIndianMobileNumber(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || !/^\+?[\d\s-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return null;
}

// Pool parser wala normalizer — 0-prefix aur 91-prefix bhi samet ta hai.
export function normalizePoolPhone(value) {
  const norm = normalizeIndianMobileNumber(value);
  if (norm) return norm;
  const digits = String(value ?? '').replace(/\D/g, '');
  if (/^0[6-9]\d{9}$/.test(digits)) return digits.slice(1);
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return null;
}

// Sirf tab number nikalo jab poora message hi number ho — address, URL,
// JSON ya sentence se digits kabhi mat nikalo.
export function extractStandaloneMobileNumber(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (trimmed.length < 10 || trimmed.length > 18) return null;
  if (/https?:\/\/|swig\.gy|swiggy|goo\.gl|maps|cart|flat|house|floor|road|nagar|colony|sector|[{[\]@\\/a-z]/i.test(trimmed)) {
    return null;
  }
  const match = trimmed.match(/^(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5})$/);
  if (!match) return null;
  return normalizeIndianMobileNumber(trimmed);
}
