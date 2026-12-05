// ===== 🏙️ BIG CITY OFFER BRIDGE — official Gold Drop bot (@Bigcityofferbot) ko Firebase pool se jorna =====
//
// Owner ka flow (uska screen recording, 2026-12-05 — manual claim):
//   /start → 🎉 WELCOME, @admin! / WELCOME BACK, @admin! + reply keyboard
//     💰 Claim Reward | 🔗 My Link | 👤 My Profile | 📊 Leaderboard
//   → click 💰 Claim Reward → 📱 ENTER MOBILE NUMBER (+ ❌ Cancel)
//   → number bhejo → "CONNECTING TO LIVE SERVER... PLEASE WAIT (~5-10s)..."
//     (transient — ignore) → ✅ OTP SENT TO <number> + 🔒 ENTER YOUR OTP:
//     (+ ❌ Cancel)
//   → 6-digit OTP bhejo (device ke SMS se — Firebase messages node se khud
//     nikal kar wahi type ho jata hai, user ne voice call me khaas zor diya:
//     "jo OTP bhi aayega na wo OTP bhi daalna hai wahan se")
//   → result screen: REWARD: ... (jaise BETTER LUCK NEXT TIME) / claim done
//   → number ki daily limit khatam ho to: TODAY LIMIT REACHED — TRY AGAIN
//     TOMORROW OR USE A DIFFERENT NUMBER (+ Change Number button) → agla
//     fresh number turant, bina wait kiye.
//
// Wahi @GoldDropAi wala system — spare Telegram user session se bot se baat,
// number Firebase pool se khud, OTP Firebase SMS inbox se khud:
//   • ek hi spare Telegram user session (spare account ke roop me configured)
//     se @Bigcityofferbot ke buttons click + text bheja jata hai
//   • number Firebase pool se khud fetch hota hai (listPoolNumbers) aur khud
//     bhej jata hai
//   • jab bot OTP maangta hai, Firebase SMS inbox se code khud nikal kar wahi
//     type ho jata hai — OTP step mandatory hai, manual step nahi
//   • har number ke liye watermark — purana OTP dobara nahi jata
//   • CANCEL button (number / OTP prompt screens) ka saaf rakh-rakh
//
// Ek claim = 1 number (single claim per number, @GoldDropAi jaisa — 3x nahi).
// Ek number ka claim fail ho (TODAY LIMIT / invalid OTP / OTP miss) to wahi
// number khatam — agla number turant. INVALID OTP par sirf ek retry kiya
// jata hai (same number, fresh OTP) — doosri baar bhi invalid to number chhod.
// TODAY LIMIT par Change Number dabakar agla number turant — limited number
// claim attempt nahi gina jata.
//
// Pure helpers (button role, screen kind, reward parse) network ke bina test
// kiye ja sakte hain — test_bigcityoffer-bridge.mjs me cover hote hain.
// Client plumbing (read/send/click/wait) gold-drop-bridge.js se shared hai.

import {
  withGoldDropBridgeClient,
  getGoldDropEntity,
  parseGoldDropScreens,
  sendGoldDropText,
  clickGoldDropButton,
  triggerGoldDropButton,
  waitForGoldDropReply,
  settledScreen,
  setPhase,
  getGoldDropBridgeState,
  state,
  screenSignature,
  normalizeGoldDropPhone,
  isGoldDropPhoneValid,
  normalizeGoldDropOtp,
  isGoldDropOtpValid,
} from './gold-drop-bridge.js';

export const BIGCITYOFFER_BRIDGE_USERNAME_DEFAULT = 'Bigcityofferbot';

export const BIGCITYOFFER_BRIDGE_DEFAULTS = {
  stepTimeoutMs: 120_000,
  startTimeoutMs: 60_000,
  pollMs: 1_500,
  // Number bhejne ke baad "OTP SENT TO" screen ka budget — beech me
  // "CONNECTING TO LIVE SERVER..." (~5-10s) aa sakta hai, ignore ho jata hai.
  otpDispatchTimeoutMs: 120_000,
  // OTP type karne ke baad result screen (REWARD / TODAY LIMIT / INVALID
  // OTP) aane ka budget.
  otpVerifyWaitMs: 90_000,
  // OTP inbox (Firebase SMS inbox) me code aane ka intezaar — watchdog
  // budget; asal provider budget fresh-bot.js handler me 60_000 hai.
  otpInboxTimeoutMs: 120_000,
  // INVALID OTP par same number ek baar dobara try karna.
  maxInvalidOtpRetries: 1,
  // Successful claims ka cap — itna success ho jaye to batch ruke
  // (0 = koi cap nahi, target tak chale). UI se ya
  // BIGCITYOFFER_MAX_SUCCESSFUL env se set ho sakta hai.
  maxSuccessful: 0,
  // Button trigger: 'auto' = pehle click; screen na badle to button ka TEXT
  // type karke action trigger (world-bot jaisa). 'type' = click bilkul nahi.
  trigger: 'auto',
  clickGraceMs: 8_000,
  // Flood wait ke baad ka aakhri dheemi scan (0 = band).
  lateReplyGraceMs: 45_000,
};

const normHandle = (value = '') => String(value || '').trim().replace(/^@+/, '');

export function bigCityOfferBridgeUsername(env = process.env) {
  return normHandle(
    env?.BIGCITY_OFFER_BOT_USERNAME
    || env?.BIGCITYOFFER_BOT_USERNAME
    || env?.BIGCITYOFFER_BRIDGE_BOT
    || BIGCITYOFFER_BRIDGE_USERNAME_DEFAULT
  ) || BIGCITYOFFER_BRIDGE_USERNAME_DEFAULT;
}

export function bigCityOfferBridgeConfig(env = process.env) {
  const num = (key, dflt, min = 250) => {
    const n = Number(env?.[key]);
    return Number.isFinite(n) && n >= min ? n : dflt;
  };
  return {
    username: bigCityOfferBridgeUsername(env),
    stepTimeoutMs: num('BIGCITYOFFER_STEP_TIMEOUT_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.stepTimeoutMs),
    startTimeoutMs: num('BIGCITYOFFER_START_TIMEOUT_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.startTimeoutMs, 5_000),
    pollMs: num('BIGCITYOFFER_POLL_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.pollMs, 300),
    otpDispatchTimeoutMs: num('BIGCITYOFFER_OTP_DISPATCH_TIMEOUT_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.otpDispatchTimeoutMs, 10_000),
    otpVerifyWaitMs: Math.max(30_000, Math.min(600_000,
      num('BIGCITYOFFER_OTP_VERIFY_WAIT_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.otpVerifyWaitMs, 30_000))),
    otpInboxTimeoutMs: Math.max(30_000, Math.min(180_000,
      num('BIGCITYOFFER_OTP_INBOX_TIMEOUT_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.otpInboxTimeoutMs, 30_000))),
    maxInvalidOtpRetries: Math.max(0, Math.min(3, Math.trunc(num('BIGCITYOFFER_MAX_INVALID_OTP_RETRIES', BIGCITYOFFER_BRIDGE_DEFAULTS.maxInvalidOtpRetries, 0)))),
    maxSuccessful: Math.max(0, Math.trunc(num('BIGCITYOFFER_MAX_SUCCESSFUL', BIGCITYOFFER_BRIDGE_DEFAULTS.maxSuccessful, 0))),
    trigger: ['click', 'type', 'auto'].includes(String(env?.BIGCITYOFFER_TRIGGER || '').trim().toLowerCase())
      ? String(env.BIGCITYOFFER_TRIGGER).trim().toLowerCase()
      : BIGCITYOFFER_BRIDGE_DEFAULTS.trigger,
    clickGraceMs: num('BIGCITYOFFER_CLICK_GRACE_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.clickGraceMs, 1_000),
    lateReplyGraceMs: Math.max(0, Math.min(180_000,
      num('BIGCITYOFFER_LATE_REPLY_GRACE_MS', BIGCITYOFFER_BRIDGE_DEFAULTS.lateReplyGraceMs, 0))),
  };
}

// ---------------------------------------------------------------------------
// Pure helpers — network ke bina (tests inhe direct call karte hain)
// ---------------------------------------------------------------------------
const plain = (value = '') => String(value ?? '')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/\u00a0/g, ' ');

const norm = (value = '') => {
  const decomposed = plain(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  return decomposed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}/]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

// Screen text ke liye — punctuation (- / : ! ?) bachao, sirf whitespace
// collapse.
const lightNorm = (value = '') => {
  const decomposed = plain(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  return decomposed
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
};

// Button ka role — @Bigcityofferbot ke screens ke hisaab se.
//   claimReward | cancel | changeNumber | myLink | myProfile | leaderboard | ''
export function bigCityOfferButtonRole(text = '') {
  const n = norm(text);
  if (!n) return '';
  if (/claim\s*reward/.test(n)) return 'claimReward';
  if (/^\s*cancel\s*$/.test(n)) return 'cancel';
  if (/change\s*number/.test(n)) return 'changeNumber';
  if (/my\s*link/.test(n)) return 'myLink';
  if (/my\s*profile/.test(n)) return 'myProfile';
  if (/leaderboard/.test(n)) return 'leaderboard';
  return '';
}

// Button ka raw object nikalo ({ button, text }) — pick/unwrap waisa hi.
export function pickBigCityOfferButton(buttons = [], role = '') {
  const list = Array.isArray(buttons) ? buttons : [];
  for (const item of list) {
    const raw = item?.button || item;
    const text = String(item?.text ?? (item?.button?.text ?? (raw?.text || raw || '')));
    if (bigCityOfferButtonRole(text) === role) {
      return { button: raw, text };
    }
  }
  return null;
}

// Button role sirf LATEST 1-3 incoming messages me dhoondho.
export function findBigCityOfferButtonOnScreens(messages = [], role = '') {
  const list = Array.isArray(messages) ? messages : [];
  const inbound = list.filter((m) => !m?.out);
  const pool = (inbound.length ? inbound : list).slice(0, 3);
  for (const message of [...pool, ...list.slice(0, 2)]) {
    const hit = pickBigCityOfferButton(message?.buttons, role);
    if (hit) return { message, ...hit };
  }
  return null;
}

// Screen ka kind — @Bigcityofferbot ke asli screens ke hisaab se (owner ka
// screen recording, 2026-12-05):
//   'menu' | 'claimReward' | 'numberPrompt' | 'connecting' | 'otpSent' |
//   'otpPrompt' | 'result' | 'todayLimit' | 'invalidOtp' | ''
// Order matters — terminal/error screens pehle.
export function bigCityOfferScreenKind(text = '') {
  const n = lightNorm(text);
  if (!n) return '';
  if (/today\s*limit|try\s*again\s*tomorrow/.test(n)) return 'todayLimit';
  if (/invalid\s*otp|wrong\s*otp|otp.*incorrect|incorrect.*otp|otp.*wrong|otp must be 6 digits/.test(n)) return 'invalidOtp';
  if (/otp\s*sent\s*to/.test(n)) return 'otpSent';
  if (/enter\s*your\s*otp/.test(n)) return 'otpPrompt';
  if (/enter\s*mobile\s*number/.test(n)) return 'numberPrompt';
  if (/connecting\s*to\s*live\s*server/.test(n)) return 'connecting';
  if (/reward\s*:|claim.*(completed|successful|success)|successfully\s*claimed/.test(n)) return 'result';
  if (/ready for next claim|tap claim reward/.test(n)) return 'claimReward';
  if (/welcome|welcome\s*back|hello|bot\s*statistics|today\s*otp/.test(n)) return 'menu';
  return '';
}

export function bigCityOfferHasPromptKind(messages = [], kind = '') {
  const list = Array.isArray(messages) ? messages : [];
  return list.some((m) => bigCityOfferScreenKind(String(m?.text || '')) === kind);
}

// Result screen se reward text nikalna — "REWARD: BETTER LUCK NEXT TIME".
export function parseBigCityOfferReward(text = '') {
  const n = plain(text);
  const m = /reward\s*:\s*(.+)/i.exec(n);
  return m ? m[1].trim().slice(0, 120) : '';
}

// Reward ka kya matlab — "BETTER LUCK NEXT TIME" to kuch nahi won.
export function isBigCityOfferRewardWon(rewardText = '') {
  const n = lightNorm(rewardText);
  return Boolean(n) && !/better\s*luck|no\s*reward|nothing/.test(n);
}

// ---------------------------------------------------------------------------
// 🎯 MAIN FLOW — ek number ka single claim @Bigcityofferbot par, Firebase pool se join
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

function reportCard(report, html) {
  if (typeof report !== 'function') return Promise.resolve();
  try { return Promise.resolve(report(html)).catch(() => {}); } catch { return Promise.resolve(); }
}

// Number bhejne ke baad OTP prompt / processing screens pe CANCEL dabakar
// claim ko safe terminate karna (number dobara nahi jayega).
async function cancelBigCityOfferClaim(client, entity) {
  for (let i = 0; i < 3; i += 1) {
    try {
      const screens = await parseGoldDropScreens(client, entity, 6, { fresh: true });
      const hit = findBigCityOfferButtonOnScreens(screens, 'cancel');
      if (hit) {
        await clickGoldDropButton(hit).catch(() => {});
        console.log(`[BigCityOfferBridge] 🛑 claim terminate: "${hit.text}" dabaya`);
        await sleep(1_200);
        return true;
      }
    } catch {}
    await sleep(800);
  }
  return false;
}

// TODAY LIMIT screen par Change Number dab do — agla fresh number turant
// lene ke liye. Button na mile to false (phir /start → CLAIM REWARD se
// aage badhenge).
async function clickBigCityOfferChangeNumber(client, entity) {
  try {
    const screens = await parseGoldDropScreens(client, entity, 6, { fresh: true });
    const hit = findBigCityOfferButtonOnScreens(screens, 'changeNumber');
    if (hit) {
      await clickGoldDropButton(hit).catch(() => {});
      console.log(`[BigCityOfferBridge] 🔄 Change Number dabaya (TODAY LIMIT — agla number)`);
      await sleep(1_200);
      return true;
    }
  } catch {}
  return false;
}

// Terminal result screens (result / invalidOtp / todayLimit) — connecting
// screen in between ignore kar do.
function classifyTerminal(messages = []) {
  for (const m of messages) {
    const k = bigCityOfferScreenKind(String(m?.text || ''));
    if (k === 'result') return { kind: 'result', screen: m };
    if (k === 'invalidOtp') return { kind: 'invalidOtp', screen: m };
    if (k === 'todayLimit') return { kind: 'todayLimit', screen: m };
  }
  return null;
}

export async function runBigCityOfferClaim({
  phone,
  otpProvider,
  otpWatermark,
  report,
  shouldAbort,
  config = {},
} = {}) {
  const cfg = { ...bigCityOfferBridgeConfig(), ...(config || {}) };
  const cleanPhone = normalizeGoldDropPhone(phone);
  state.username = cfg.username;
  state.phone = cleanPhone;
  state.phase = 'start';
  state.lastError = '';
  state.recentScreens = [];
  state.step = 0;

  if (!isGoldDropPhoneValid(cleanPhone)) {
    return { ok: false, kind: 'failed_invalid_phone', phone: cleanPhone, reason: '10-digit valid mobile number chahiye (6/7/8/9 se shuru)' };
  }
  if (typeof otpProvider !== 'function') {
    return { ok: false, kind: 'no-otp-provider', phone: cleanPhone, reason: 'OTP provider missing — Firebase inbox se code lane ke liye' };
  }

  // baseline map se changed/new messages nikalna — edited screens bhi
  // milte hain (Telegram editMessage), wo bhi fresh maan lo.
  const changedOrNew = (m, base) => {
    if (!base) return true;
    const sig = screenSignature([m]).get(m?.id);
    return !base.has(m?.id) || base.get(m?.id) !== sig;
  };
  const poolFrom = (all, base) => {
    const seen = new Set();
    const out = [];
    for (const m of all) {
      if (changedOrNew(m, base) && !seen.has(m?.id)) {
        seen.add(m?.id);
        out.push(m);
      }
    }
    return out;
  };

  try {
    return await withGoldDropBridgeClient(async ({ client }) => {
      const entity = await getGoldDropEntity(client, cfg.username);

      // numberPrompt screen ka intezaar (CLAIM REWARD click/text ke baad).
      // Current screen pe number prompt ho to intezaar hi nahi.
      const ensureNumberPrompt = async () => {
        const cur = await parseGoldDropScreens(client, entity, 6, { fresh: true });
        if (bigCityOfferHasPromptKind(cur, 'numberPrompt')) return;
        const before = screenSignature(cur);
        await waitForGoldDropReply({
          client, entity, cfg, baseline: before, shouldAbort,
          what: 'number prompt', timeoutMs: cfg.stepTimeoutMs,
          predicate: (fresh, all) => bigCityOfferHasPromptKind(poolFrom(all, before), 'numberPrompt'),
        });
      };

      // Ek claim round — number prompt par hona lazmi. Number → (CONNECTING)
      // → OTP SENT / ENTER YOUR OTP → OTP (Firebase inbox se, mandatory) →
      // terminal result. Outcome: { kind: 'result' | 'todayLimit' |
      // 'invalidOtp' | 'otpMiss' | 'terminal' | 'timeout', ... }
      const attemptRound = async () => {
    // 🔖 Firebase inbox ka watermark number bhejne se THIK PEHLE — iske baad
    // aaya/edited code hi is claim ka naya OTP hai.
    let watermark = null;
    if (typeof otpWatermark === 'function') {
      try {
        watermark = await otpWatermark();
        console.log(`[BigCityOfferBridge] 🔖 OTP watermark set (${cleanPhone}) — ab iske baad ka code hi naya`);
      } catch (error) {
        console.warn(`[BigCityOfferBridge] ⚠️ OTP watermark fail: ${String(error?.message || error).slice(0, 90)}`);
      }
    }

    setPhase('send-number');
    await reportCard(report, [
      '🏙️ <b>Big City Offer Bridge — @' + cfg.username + '</b>',
      `📱 <b>Number:</b> <code>${cleanPhone}</code>`,
      '→ number bhej raha hoon, OTP dispatch ka intezaar hai…',
    ].join('\n'));
    const numBefore = screenSignature(await parseGoldDropScreens(client, entity, 6));
    await sendGoldDropText(client, entity, cleanPhone);

    // (b) OTP SENT / ENTER YOUR OTP screen — beech me CONNECTING TO LIVE
    //     SERVER aa sakta hai (ignore ho jata hai). TODAY LIMIT bhi yahin
    //     pakda jata hai — number ki daily limit khatam.
    setPhase('otp-dispatch');
    const dispatched = await waitForGoldDropReply({
      client, entity, cfg, baseline: numBefore, shouldAbort,
      what: 'OTP SENT screen', timeoutMs: cfg.otpDispatchTimeoutMs,
      predicate: (fresh, all) => {
        const pool = poolFrom(all, numBefore);
        if (bigCityOfferHasPromptKind(pool, 'todayLimit')) return { todayLimit: true };
        if (bigCityOfferHasPromptKind(pool, 'otpSent')
          || bigCityOfferHasPromptKind(pool, 'otpPrompt')) return { dispatched: true };
        const term = classifyTerminal(pool);
        if (term) return { terminal: term };
        return null;
      },
    }).catch(async (error) => {
      if (/aborted/i.test(String(error?.message || ''))) throw error;
      // Bot kabhi sidha result/error de de — us case uske aage chalo.
      const now = await parseGoldDropScreens(client, entity, 8, { fresh: true }).catch(() => []);
      if (bigCityOfferHasPromptKind(now, 'todayLimit')) return { todayLimit: true };
      const term = classifyTerminal(now);
      if (term) return { terminal: term };
      throw error;
    });
    if (dispatched?.todayLimit) return { kind: 'todayLimit', reason: 'TODAY LIMIT REACHED — is number ki aaj ki limit khatam' };
    if (dispatched?.terminal) return { kind: 'terminal', term: dispatched.terminal };

    // (c) OTP lao (Firebase SMS inbox se) aur bhejo — MANDATORY step:
    //     device par aaya OTP wahan (bot ko) daalna hi hai, bina iske claim
    //     aage nahi badhta. Watchdog ke saath, kabhi lock hang na rahe.
    setPhase('otp-wait');
    await reportCard(report, [
      '🏙️ <b>Big City Offer Bridge — @' + cfg.username + '</b>',
      `📱 <code>${cleanPhone}</code> · Firebase inbox me code ka intezaar (${Math.round(cfg.otpInboxTimeoutMs / 1000)}s)…`,
    ].join('\n'));
    const inboxMs = Math.max(20_000, Number(cfg.otpInboxTimeoutMs) || 120_000);
    const fetchStartedAt = Date.now();
    console.log(`[BigCityOfferBridge] 🔎 OTP fetch shuru — ${cleanPhone} · budget ${Math.round(inboxMs / 1000)}s`);
    const otp = await Promise.race([
      otpProvider({ watermark, phone: cleanPhone }),
      new Promise((resolve) => setTimeout(() => resolve({
        code: '',
        error: `OTP fetch ${Math.round((Date.now() - fetchStartedAt) / 1000)}s me wapas nahi aaya (Telegram lock/hang) — claim terminate`,
      }), inboxMs + 15_000).unref?.()),
    ]);
    console.log(`[BigCityOfferBridge] 🔎 OTP fetch khatam (${Date.now() - fetchStartedAt}ms) — ${otp?.code ? 'code mila' : 'code nahi mila'}`);
    if (!otp?.code || !isGoldDropOtpValid(normalizeGoldDropOtp(otp.code))) {
      // 🛑 OTP nahi mila / galat shakl — CANCEL dabakar claim terminate.
      await cancelBigCityOfferClaim(client, entity);
      return {
        kind: 'otpMiss',
        reason: otp?.error || `Firebase SMS inbox me code nahi mila: "${String(otp?.code || '').slice(0, 12)}" — claim terminate`,
      };
    }

    setPhase('otp-verify');
    // OTP value kabhi state/log me nahi — sirf masked marker.
    state.lastAction = 'otp:sent';
    const otpBefore = screenSignature(await parseGoldDropScreens(client, entity, 6));
    await sendGoldDropText(client, entity, normalizeGoldDropOtp(otp.code));

    // (d) terminal result ka intezaar: REWARD / TODAY LIMIT / INVALID OTP
    //     (connecting ignore ho jata hai).
    setPhase('result-wait');
    const outcome = await waitForGoldDropReply({
      client, entity, cfg, baseline: otpBefore, shouldAbort,
      what: 'claim result', timeoutMs: cfg.otpVerifyWaitMs,
      predicate: (fresh, all) => classifyTerminal(poolFrom(all, otpBefore)),
    }).catch(() => null);

    if (outcome?.terminal) {
      return { kind: outcome.terminal.kind, term: outcome.terminal };
    }

    // Deadline khatam — jo screen hai usi se best-effort classify karo.
    const now = await parseGoldDropScreens(client, entity, 8, { fresh: true }).catch(() => []);
    const term = classifyTerminal(now);
    if (term) {
      return { kind: term.kind, term };
    }
    return { kind: 'timeout', reason: 'Claim result screen time-out me nahi aayi' };
  };

  // ---- 1) /start → menu → CLAIM REWARD button ----
      setPhase('start');
      const startBefore = screenSignature(await parseGoldDropScreens(client, entity));
      await sendGoldDropText(client, entity, '/start');
      await waitForGoldDropReply({
        client, entity, cfg, baseline: startBefore,
        what: '/start ka menu', timeoutMs: cfg.startTimeoutMs, shouldAbort,
        // Menu aa gayi agar CLAIM REWARD button dikh raha ho.
        predicate: (fresh, all) => findBigCityOfferButtonOnScreens([...fresh, ...all], 'claimReward'),
      });
      state.step = 1;

      const claimHit = findBigCityOfferButtonOnScreens(
        await parseGoldDropScreens(client, entity, 8, { fresh: true }), 'claimReward');
      if (!claimHit) throw new Error('CLAIM REWARD button nahi mila');
      await triggerGoldDropButton({
        client, entity, cfg, shouldAbort, entry: claimHit, what: 'CLAIM REWARD',
        predicate: (fresh, all) => bigCityOfferHasPromptKind([...fresh, ...all], 'numberPrompt')
          || findBigCityOfferButtonOnScreens([...fresh, ...all], 'claimReward'),
      });

      // ---- 2) claim attempts — invalid OTP par ek baar retry, TODAY LIMIT par agla number ----
      await ensureNumberPrompt();
      let invalidRetries = 0;
      for (;;) {
        const outcome = await attemptRound();

        if (outcome.kind === 'result') {
          const text = String(outcome.term?.screen?.text || '');
          const reward = parseBigCityOfferReward(text);
          state.lastOkAt = Date.now();
          state.step = 3;
          setPhase('done');
          console.log(`[BigCityOfferBridge] ✅ claim ho gaya — ${cleanPhone} · reward "${reward}"`);
          await reportCard(report, [
            '🏙️ <b>Big City Offer Bridge — Result</b>',
            `📱 <code>${cleanPhone}</code> · @${cfg.username}`,
            `✅ Reward: <b>${reward || '—'}</b>`,
          ].join('\n'));
          return {
            ok: true,
            kind: 'claim_done',
            phone: cleanPhone,
            username: cfg.username,
            reward,
            rewardWon: isBigCityOfferRewardWon(reward) ? 1 : 0,
          };
        }

        if (outcome.kind === 'todayLimit') {
          // Number ki aaj ki limit khatam — Change Number dabakar agla number
          // turant. Ye number claim attempt nahi gina jata.
          console.warn(`[BigCityOfferBridge] ⚠️ TODAY LIMIT — ${cleanPhone} (aaj ki limit khatam), agla number`);
          await clickBigCityOfferChangeNumber(client, entity).catch(() => {});
          return {
            ok: false,
            kind: 'today_limit',
            phone: cleanPhone,
            reason: 'TODAY LIMIT REACHED — is number ki aaj ki limit khatam, agla number try karein',
          };
        }

        if (outcome.kind === 'otpMiss') {
          return {
            ok: false,
            kind: 'failed_otp_miss',
            phone: cleanPhone,
            reason: outcome.reason,
          };
        }

        if (outcome.kind === 'timeout') {
          return {
            ok: false,
            kind: 'failed_claim',
            phone: cleanPhone,
            reason: outcome.reason,
          };
        }

        // invalid OTP — same number ek baar retry (fresh OTP).
        if (invalidRetries < cfg.maxInvalidOtpRetries) {
          invalidRetries += 1;
          console.warn(`[BigCityOfferBridge] ⚠️ invalid OTP (${cleanPhone}) — dobara try ${invalidRetries}/${cfg.maxInvalidOtpRetries}`);
          await reportCard(report, [
            '🏙️ <b>Big City Offer Bridge — Retry</b>',
            `📱 <code>${cleanPhone}</code> · INVALID OTP — CLAIM REWARD se dobara try kar raha hoon…`,
          ].join('\n'));
          // CLAIM REWARD text bhej do — retry screen par button na ho to bhi
          // text se trigger ho jata hai (world-bot rule).
          const retryBefore = screenSignature(await parseGoldDropScreens(client, entity, 6));
          await sendGoldDropText(client, entity, 'Claim Reward');
          await waitForGoldDropReply({
            client, entity, cfg, baseline: retryBefore, shouldAbort,
            what: 'retry ka number prompt', timeoutMs: cfg.stepTimeoutMs,
            predicate: (fresh, all) => bigCityOfferHasPromptKind(poolFrom(all, retryBefore), 'numberPrompt'),
          });
          continue; // number prompt aa gayi — agla round chalo
        }
        console.warn(`[BigCityOfferBridge] ⚠️ invalid OTP (${cleanPhone}) — retries khatam, number chhod`);
        return {
          ok: false,
          kind: 'invalid_otp',
          phone: cleanPhone,
          reason: 'Doosri baar bhi INVALID OTP aa raha hai — claim cancelled, number chhod diya',
        };
      }
    });
  } catch (error) {
    state.lastError = String(error?.message || error);
    const aborted = /aborted|owner ne stop/i.test(String(error?.message || ''));
    if (aborted) {
      return { ok: false, kind: 'aborted', phone: cleanPhone, reason: 'Owner ne STOP kiya' };
    }
    return {
      ok: false,
      kind: 'failed_claim',
      phone: cleanPhone,
      reason: String(error?.message || error).slice(0, 240),
    };
  }
}

// ---------------------------------------------------------------------------
// 🏙️ AUTO BATCH — fully-auto loop: number Firebase pool se khud leh,
// @Bigcityofferbot pe khud bhej, OTP khud type, ek number khatam to agla.
//
//   getNextNumber({ excludePhones, shouldAbort }) → { phone }   (Firebase pool se)
//   runClaim(phone, { report, shouldAbort }) → runBigCityOfferClaim ka result
//
// Ek number ka claim fail ho (TODAY LIMIT / invalid OTP / OTP miss)
// to wahi number dobara nahi aata (one-shot) — agla number turant. Batch
// STOP dabane pe hi rukegi (koi Target count nahi).
// ---------------------------------------------------------------------------
export async function runBigCityOfferAutoClaims({
  target,
  maxSuccesses,
  getNextNumber,
  runClaim,
  report,
  shouldAbort,
  config = {},
} = {}) {
  const cfg = { ...bigCityOfferBridgeConfig(), ...(config || {}) };
  // 🛑 Owner rule: ONLY STOP stops the batch. Koi Target count nahi — bas
  // number count chalega. `target` arg backward-compat rahega par loop STOP
  // (shouldAbort) pe hi rukegi — koi target count nahi rokta.
  const want = Math.max(1, Math.min(200, Math.trunc(Number(target) || 0)));
  // Successful claims ka cap — 0 = koi cap nahi. Argument ya config/env se.
  const cap = Math.max(0, Math.trunc(Number(maxSuccesses ?? cfg.maxSuccessful) || 0));
  const usedPhones = new Set();
  const results = [];
  let processed = 0;
  let claimsTotal = 0;
  let rewardsTotal = 0;
  let stopped = false;
  let capReached = false;
  let lastError = '';

  const progressHtml = (phone, note) => [
    '🏙️ <b>Big City Offer Bridge — Auto Batch</b>',
    `📨 Firebase pool se number auto-fetch · @${cfg.username}`,
    `📊 Processed: <b>${processed}</b> · Claims: <b>${claimsTotal}</b> · Rewards: <b>${rewardsTotal}</b>`,
    cap > 0 ? `🛑 Success cap: <b>${cap}</b> (claims ${claimsTotal}/${cap})` : '',
    phone ? `📱 Current: <code>${phone}</code>` : '',
    note,
  ].filter(Boolean).join('\n');

  try {
    // Loop chalta raha — STOP dabane (ya cap, agar set hai) tak. Koi
    // target count nahi rokta (owner rule: STOP pe hi ruko).
    for (;;) {
      if (typeof shouldAbort === 'function' && shouldAbort()) {
        stopped = true;
        break;
      }
      // 1) 🔢 Number auto-fetch — Firebase pool se (Swiggy pipeline waisa hi).
      setPhase(`auto-number-${processed + 1}`);
      await reportCard(report, progressHtml('', 'Firebase pool se number le raha hoon…'));
      const entry = await getNextNumber({
        excludePhones: [...usedPhones],
        shouldAbort: typeof shouldAbort === 'function' ? shouldAbort : null,
      });
      const phone = normalizeGoldDropPhone(entry?.phone);
      if (!isGoldDropPhoneValid(phone)) {
        throw new Error(`Firebase pool se valid mobile number nahi mila: "${String(entry?.phone || '').slice(0, 24)}" — batch ruka`);
      }
      if (usedPhones.has(phone)) {
        throw new Error(`Firebase pool ne wahi number dobara diya: ${phone} — batch ruka`);
      }
      // Number constraint ho gayi hai (Firebase pool se li ja chuki) — pehle
      // record kar do, phir claim chalo. STOP is number ke claim ko apne
      // andar rok lega — number kaam nahi jayega.
      usedPhones.add(phone);
      processed += 1;
      state.phone = phone;
      console.log(`[BigCityOfferBridge] 🔢 auto number #${processed}: ${phone}`);

      // 2) 🔗 single claim — @Bigcityofferbot pe khud bhej kar chalo.
      setPhase(`auto-claim-${processed}`);
      const result = await runClaim(phone, {
        report: html => reportCard(report, progressHtml(phone, '')).then(() => reportCard(report, html)),
        shouldAbort,
      });
      const one = {
        phone,
        ok: Boolean(result?.ok),
        kind: String(result?.kind || ''),
        reward: String(result?.reward || ''),
        rewardWon: Number(result?.rewardWon) || 0,
        reason: String(result?.reason || ''),
      };
      results.push(one);
      if (one.ok) {
        claimsTotal += 1; // ek number = ek claim
        rewardsTotal += one.rewardWon;
      } else {
        // ⚠️ Ek number ka claim fail = wahi number khatam (one-shot) — agla
        // number turant, batch nahi rukti. Fail hone se cap nahi badhta.
        // TODAY LIMIT bhi yahi: limited number attempt nahi gina jata.
        lastError = one.reason || 'claim fail';
        console.warn(`[BigCityOfferBridge] ⚠️ ${phone} claim fail — ${lastError.slice(0, 90)} · agla number`);
      }
      await reportCard(report, progressHtml(phone, one.ok
        ? `✅ reward "${one.reward || '—'}" · agla number…`
        : `⚠️ claim terminate — agla number…`));
      // 🛑 Success cap — owner rule: ONLY STOP rokta hai batch. Cap sirf
      // display-purposes ka hai, loop STOP pe hi rukegi.
      if (cap > 0 && claimsTotal >= cap) {
        capReached = true;
        console.log(`[BigCityOfferBridge] ✅ success cap ${cap} reach ho gaya — par STOP tak chalta raha`);
      }
      if (typeof shouldAbort === 'function' && shouldAbort()) {
        stopped = true;
        break;
      }
    }
  } catch (error) {
    const text = String(error?.message || error);
    if (/aborted|owner ne stop/i.test(text)) {
      stopped = true;
    } else {
      lastError = text;
      state.lastError = text;
    }
  }

  setPhase(stopped ? 'auto-stopped' : 'auto-done');
  console.log(`[BigCityOfferBridge] 🏙️ auto batch khatam — processed ${processed} · claims ${claimsTotal} · rewards ${rewardsTotal}${capReached ? ` · CAP ${cap}` : ''}${stopped ? ' · STOP' : ''}`);
  return {
    ok: !lastError || stopped,
    processed,
    target: 0,
    claimsTotal,
    rewardsTotal,
    stopped,
    capReached,
    cap: cap > 0 ? cap : 0,
    lastError,
    phones: [...usedPhones],
    results,
    username: cfg.username,
  };
}

// ---------------------------------------------------------------------------
// 🔍 PROBE — connection + latest screen check (Settings / diagnostics)
// ---------------------------------------------------------------------------
export async function probeBigCityOfferBridge({ limit = 5, config = bigCityOfferBridgeConfig() } = {}) {
  const cfg = { ...bigCityOfferBridgeConfig(), ...(config || {}) };
  try {
    return await withGoldDropBridgeClient(async ({ client }) => {
      const entity = await getGoldDropEntity(client, cfg.username);
      const messages = await parseGoldDropScreens(client, entity, Math.max(1, Number(limit) || 5));
      const screens = messages.map((m) => ({
        id: m.id,
        text: String(m.text || '').replace(/\s+/g, ' ').slice(0, 300),
        buttons: m.buttons.map((b) => b.text),
        hasMedia: m.hasMedia,
        at: m.dateMs ? new Date(m.dateMs).toISOString() : '',
      }));
      const latestWithButtons = screens.find((s) => s.buttons.length) || screens[0] || null;
      return {
        ok: true,
        username: cfg.username,
        screen: latestWithButtons,
        screens,
        client: true,
      };
    });
  } catch (error) {
    state.lastError = String(error?.message || error);
    return { ok: false, username: cfg.username, reason: String(error?.message || error).slice(0, 220) };
  }
}

export function getBigCityOfferBridgeStatus() {
  const s = getGoldDropBridgeState();
  return {
    ...s,
    username: s.username || bigCityOfferBridgeUsername(),
    lastScreenButtons: [...(s.lastScreenButtons || [])],
    recentScreens: [...(s.recentScreens || [])],
  };
}
