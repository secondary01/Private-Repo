// ===== ⚙️ CONFIG — env vars se, koi hardcoded secret nahi =====
//
// BOT_TOKEN / OWNER_IDS: bot chalane ke liye required.
// TELEGRAM_API_ID / TELEGRAM_API_HASH: spare Telegram account (MTProto user
// client) ke liye — env me set ho to bot chat me ye KABHI nahi maangega.
// TELEGRAM_SESSION: spare account ki session string — Railway env me set
// karo taaki har deploy ke baad dobara login na karna pade.

function parseOwnerIds(raw) {
  return String(raw || '')
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function loadConfig(envObj = process.env) {
  const get = (key, dflt = '') => String(envObj?.[key] ?? dflt).trim();
  const first = (keys, dflt = '') => {
    for (const key of keys) {
      const value = get(key);
      if (value) return value;
    }
    return dflt;
  };

  const config = {
    botToken: get('BOT_TOKEN'),
    ownerIds: parseOwnerIds(get('OWNER_IDS')),
    dataDir: get('DATA_DIR', 'data') || 'data',
    // Spare Telegram account (MTProto) — env-first, file fallback
    // telegram-account.js me hota hai; yahan sirf presence dikhate hain.
    telegramApiId: first(['TELEGRAM_API_ID', 'TG_API_ID', 'TELEGRAM_APP_ID']),
    telegramApiHash: first(['TELEGRAM_API_HASH', 'TG_API_HASH', 'TELEGRAM_APP_HASH']),
    telegramSession: first(['TELEGRAM_SESSION', 'TELEGRAM_STRING_SESSION', 'TG_SESSION']),
    bigcityOfferBot: (get('BIGCITY_OFFER_BOT_USERNAME')
      || get('BIGCITYOFFER_BOT_USERNAME')
      || get('BIGCITYOFFER_BRIDGE_BOT')
      || 'Bigcityofferbot').replace(/^@+/, '') || 'Bigcityofferbot',
    firebaseDbUrl: get('FIREBASE_DB_URL'),
    firebaseDbAuth: get('FIREBASE_DB_AUTH'),
    poolSourceTimeoutMs: Math.max(5_000, Number(get('POOL_SOURCE_TIMEOUT_MS')) || 30_000),
  };

  const missing = [];
  if (!config.botToken) missing.push('BOT_TOKEN');
  if (!config.ownerIds.length) missing.push('OWNER_IDS');
  config.missing = missing;
  config.valid = missing.length === 0;
  return config;
}

export const config = loadConfig();
