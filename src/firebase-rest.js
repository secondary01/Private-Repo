// ===== 🔥 FIREBASE REST — Realtime DB ko seedha REST se padho =====
//
// Koi firebase-admin nahi (bhaari dependency, phone par install atak
// jata hai). Sirf global fetch: {url}/{path}.json?auth=...
// Firebase kabhi HTTP error ke saath, aur kabhi 200 ke saath bhi,
// {"error": "..."} bhejta hai — use data samajh kar pool ko 0 mat banao;
// asal error ko error hi rakho taaki caller agla source try kar sake.

const cleanPath = (path) => String(path || '').replace(/^\/+/, '').replace(/\/+$/, '');

export function cleanFirebasePath(path) {
  return cleanPath(path);
}

export function firebaseErrorMessage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const keys = Object.keys(value);
  if (!keys.length || !keys.every((k) => ['error', 'code', 'status'].includes(k))) return '';
  return typeof value.error === 'string' ? value.error.trim() : '';
}

function isTransientError(err, status = 0) {
  if (status === 429 || (status >= 500 && status <= 599)) return true;
  if (status >= 400 && status < 500) return false;
  if (/Firebase (4\d\d|error)\b/.test(String(err?.message || ''))) return false;
  return true;
}

export function buildFirebaseUrl(source, path, params = {}) {
  const base = String(source?.url || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Firebase source URL missing hai.');
  const p = cleanPath(path);
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue;
    qs.set(k, String(v));
  }
  const auth = String(source?.auth || '').trim();
  if (auth) qs.set('auth', auth);
  const q = qs.toString();
  return `${base}/${p ? `${p}.json` : '.json'}${q ? `?${q}` : ''}`;
}

// source = { url, auth } — koi global "current source" nahi; har call me
// source explicit milta hai (purane code ka hidden _source global bug ka
// kaaran tha — dobara nahi).
export async function fbGet(source, path, params = {}, timeoutMs = 30_000, { retries = 0, retryDelayMs = 300 } = {}) {
  const maxAttempts = 1 + Math.max(0, Number(retries) || 0);
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let status = 0;
    try {
      const res = await fetch(buildFirebaseUrl(source, path, params), {
        signal: AbortSignal.timeout(Math.max(1_000, Number(timeoutMs) || 30_000)),
      });
      status = res.status;
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const hint = (res.status === 401 || res.status === 400)
          ? ' — Firebase URL/auth check karein'
          : '';
        throw new Error(`Firebase ${res.status} (GET ${cleanPath(path)})${hint} ${txt.slice(0, 120)}`);
      }
      const data = await res.json();
      const firebaseError = firebaseErrorMessage(data);
      if (firebaseError) {
        throw new Error(`Firebase error (GET ${cleanPath(path)}): ${firebaseError.slice(0, 160)}`);
      }
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientError(err, status)) throw err;
      await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
    }
  }
  throw lastErr;
}

export function sourceHost(source) {
  try {
    return new URL(String(source?.url || '')).hostname;
  } catch {
    return '';
  }
}
