// ===== 🚀 START SOURCE PRESETS — owner ke buttons =====
//
// Number + OTP HAMESHA Firebase pool se aate hain (OTP bot system hata diya
// gaya). Preset sirf ye tay karta hai ke Swiggy account kaun banayega:
//   • otp_chromium → number+OTP Firebase pool se, Swiggy ka kaam is bot ke
//                    apne bridge se (Chromium + proxy/WAF solver).
//   • otp_world    → number+OTP Firebase pool se, Swiggy ka kaam
//                    @SwiggyByworldBot ke buttons se.
//   • world        → number+OTP Firebase pool se, Swiggy ka kaam World Bot se.
//   • swiggy_pro / zepto_pro / blinkit_pro / toing_pro → number+OTP Firebase
//                    pool se, account us Pro Web flow se.
//
// YE FILE PURE HAI (koi network/session nahi) — isliye test karna aasan hai.

// Pickers par ye buttons dikhte hain (order yahi rehta hai).
export const START_SOURCE_PRESET_IDS = ['swiggy_pro', 'zepto_pro', 'blinkit_pro', 'toing_pro', 'otp_chromium', 'otp_world', 'world'];
// Purane OTP-bot wale id ab valid nahi hain — koi legacy list nahi rehti
// (purana button dabne par catch-all sirf acknowledge karega).
export const LEGACY_START_SOURCE_PRESET_IDS = [];

export const START_SOURCE_PRESETS = {
  // 0) 🍔 SWIGGY PRO SIGNUP — storelex.store/swiggy_web API flow
  //    (owner rule: already registered number => fauran skip)
  swiggy_pro: {
    id: 'swiggy_pro',
    label: '🍔 SWIGGY PRO SIGNUP',
    shortLabel: 'Swiggy Pro Web',
    sourceMode: 'firebase',
    accountEngine: 'swiggy_pro',
    lines: [
      '🍔 Flow: <b>Swiggy Pro</b> (storelex.store/swiggy_web API)',
      '⏭ Already registered number: <b>fauran SKIP</b>',
      '🔥 Number + OTP: <b>Firebase pool</b>',
      '⚡ OTP verify & session export (.json) automatic',
    ],
  },
  // 1) 🛒 ZEPTO PRO SIGNUP — storelex.store/zzbot API flow (OTP login + export)
  zepto_pro: {
    id: 'zepto_pro',
    label: '🛒 ZEPTO PRO SIGNUP',
    shortLabel: 'Zepto Pro Web',
    sourceMode: 'firebase',
    accountEngine: 'zepto_pro',
    lines: [
      '🛒 Flow: <b>Zepto Pro</b> (storelex.store/zzbot API)',
      '🔥 Number + OTP: <b>Firebase pool</b>',
      '⚡ OTP verify & session export (.json) automatic',
    ],
  },
  // ⚡ BLINKIT PRO SIGNUP — storelex.store/webapp API flow (OTP login + export)
  blinkit_pro: {
    id: 'blinkit_pro',
    label: '⚡ BLINKIT PRO SIGNUP',
    shortLabel: 'Blinkit Pro Web',
    sourceMode: 'firebase',
    accountEngine: 'blinkit_pro',
    lines: [
      '⚡ Flow: <b>Blinkit Pro</b> (storelex.store/webapp API)',
      '🔑 Access key preflight (validate_key) + OTP login',
      '🔥 Number + OTP: <b>Firebase pool</b>',
      '⚡ OTP verify & session export (.json) automatic',
    ],
  },
  // 1) 🌐 TOING PRO WEB SIGNUP — storelex.store/toing_web API flow
  toing_pro: {
    id: 'toing_pro',
    label: '🌐 TOING PRO WEB SIGNUP',
    shortLabel: 'Toing Pro Web',
    sourceMode: 'firebase',
    accountEngine: 'toing_pro',
    lines: [
      '🌐 Flow: <b>Toing Pro Web</b> (storelex.store API)',
      '🔥 Number + OTP: <b>Firebase pool</b>',
      '⚡ Auto new / old detection, OTP verify & session export',
    ],
  },
  // 1) 🧩 FIREBASE + CHROMIUM — number/OTP Firebase pool se, account is bot
  //    ke apne Swiggy bridge (Chromium) se. Yehi fallback hai: World Bot na
  //    chale to batch isi se chalta rahega.
  otp_chromium: {
    id: 'otp_chromium',
    label: '🧩 FIREBASE + CHROMIUM',
    shortLabel: 'Firebase + Chromium',
    sourceMode: 'firebase',
    accountEngine: 'direct',
    lines: [
      '🔥 Number + OTP: <b>Firebase pool</b>',
      '🧩 Swiggy login/create: <b>Chromium</b> — is bot ka apna bridge',
    ],
  },
  // 2) 🌍 FIREBASE + SWIGGY WORLD — number/OTP Firebase pool se, account
  //    @SwiggyByworldBot ke buttons se.
  otp_world: {
    id: 'otp_world',
    label: '🌍 FIREBASE + SWIGGY WORLD',
    shortLabel: 'Firebase + World',
    sourceMode: 'firebase',
    accountEngine: 'worldbot',
    lines: [
      '🔥 Number + OTP: <b>Firebase pool</b>',
      '🌍 Swiggy login/delete: <b>@SwiggyByworldBot</b> (buttons click)',
    ],
  },
  // 3) Firebase number/OTP + World Bot account
  world: {
    id: 'world',
    label: '🌍 SWIGGY BY WORLD',
    shortLabel: 'Swiggy by World',
    sourceMode: 'firebase',
    accountEngine: 'worldbot',
    lines: [
      '🔥 Number + OTP: <b>Firebase pool</b> (device scan + SMS inbox)',
      '🌍 Swiggy login/delete: <b>@SwiggyByworldBot</b> (buttons click, no proxy)',
    ],
  },
};

export function isStartSourcePresetId(value = '') {
  const id = String(value || '').trim().toLowerCase();
  return START_SOURCE_PRESET_IDS.includes(id) || LEGACY_START_SOURCE_PRESET_IDS.includes(id);
}

// Purana id → naya id (koi legacy mapping nahi rehti — id jaisa hai waisa).
export function canonicalStartSourcePresetId(value = '') {
  const id = String(value || '').trim().toLowerCase();
  return id;
}

export function listStartSourcePresets() {
  return START_SOURCE_PRESET_IDS.map((id) => START_SOURCE_PRESETS[id]).filter(Boolean);
}

export function getStartSourcePreset(value = '') {
  const id = String(value || '').trim().toLowerCase();
  if (START_SOURCE_PRESETS[id]) return START_SOURCE_PRESETS[id];
  return null;
}

// Preset → settings patch (bs.setSetting ko jo dena hai).
// Source hamesha Firebase hai — patch me sirf account engine aata hai.
export function startSourcePresetSettings(preset = null) {
  if (!preset) return null;
  const engine = preset.accountEngine === 'worldbot'
    ? 'worldbot'
    : (preset.accountEngine === 'toing_pro'
      ? 'toing_pro'
      : (preset.accountEngine === 'zepto_pro'
        ? 'zepto_pro'
        : (preset.accountEngine === 'swiggy_pro'
          ? 'swiggy_pro'
          : (preset.accountEngine === 'blinkit_pro' ? 'blinkit_pro' : 'direct'))));
  return { accountEngine: engine };
}

// Callback data / log ke liye chhota naam.
export function startSourcePresetLine(preset = null) {
  if (!preset) return '';
  return `${preset.label} → number/OTP firebase · engine ${preset.accountEngine}`;
}
