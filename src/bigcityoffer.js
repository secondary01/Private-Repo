// ===== 🏙️ BIG CITY OFFER BRIDGE — official Gold Drop bot (@Bigcityofferbot) =====
//
// Owner ka flow (uska screen recording, 2026-12-05 — manual claim):
//   /start → 🎉 WELCOME, @admin! / WELCOME BACK, @admin! + reply keyboard
//     💰 Claim Reward | 🔗 My Link | 👤 My Profile | 📊 Leaderboard
//   → click 💰 Claim Reward → 📱 ENTER MOBILE NUMBER (+ ❌ Cancel)
//   → number bhejo → "CONNECTING TO LIVE SERVER... PLEASE WAIT (~5-10s)..."
//     (transient — ignore) → ✅ OTP SENT TO <number> + 🔒 ENTER YOUR OTP:
//   → 6-digit OTP bhejo (device ke SMS se — Firebase messages node se khud
//     nikal kar wahi type ho jata hai; OTP step MANDATORY hai)
//   → result screen: REWARD: ... (jaise BETTER LUCK NEXT TIME) / claim done
//   → number ki daily limit khatam ho to: TODAY LIMIT REACHED — TRY AGAIN
//     TOMORROW OR USE A DIFFERENT NUMBER (+ Change Number button) → agla
//     fresh number turant, bina wait kiye.
//
// Ek claim = 1 number (single claim per number). Ek number ka claim fail
// ho (TODAY LIMIT / invalid OTP / OTP miss) to wahi number khatam — agla
// number turant. INVALID OTP par sirf ek retry (same number, fresh OTP).
// TODAY LIMIT par Change Number dabakar agla number turant — limited number
// claim attempt nahi gina jata. Auto loop STOP-only hai (koi target count
// nahi). OTP value kabhi state/log me nahi — sirf masked marker.
//
// Pure helpers (button role, screen kind, reward parse) network ke bina
// test kiye ja sakte hain.

import { BridgeChat, withBridgeClient, screenSignature } from './bridge-client.js';

export const BIGCITYOFFER_BRIDGE_USERNAME_DEFAULT = 'Bigcityofferbot';

export const BIGCITYOFFER_BRIDGE_DEFAULTS = {
  stepTimeoutMs: 120_000,
  startTimeoutMs: 60_000,
  pollMs: 1_500,
  otpDispatchTimeoutMs: 120_000,
  otpVerifyWaitMs: 90_000,
  otpInboxTimeoutMs: 120_000,
  maxInvalidOtpRetries: 1,
  trigger: 'auto',
  clickGraceMs: 8_000,
  lateReplyGraceMs: 45_000,
};

const normHandle = (value = '') => String(value || '').trim().replace(/^@+/, '');

export function bigCityOfferBridgeUsername(env = process.env) {
  return normHandle(
    env?.BIGCITY_OFFER_BOT_USERNAME
    || env?.BIGCITYOFFER_BOT_USERNAME
    || env?.BIGCITYOFFER_BRIDGE_BOT
    || BIGCITYOFFER_BRIDGE_USERNAME_DEFAULT,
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

const lightNorm = (value = '') => {
  const decomposed = plain(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  return decomposed
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
};

export function normalizeBigCityOfferPhone(value = '') {
  return String(value || '').replace(/[^\d]/g, '').slice(-10);
}

export function isBigCityOfferPhoneValid(value = '') {
  return /^[6789]\d{9}$/.test(normalizeBigCityOfferPhone(value));
}

export function normalizeBigCityOfferOtp(value = '') {
  return String(value || '').replace(/\D/g, '').slice(0, 6);
}

export function isBigCityOfferOtpValid(value = '') {
  return /^\d{6}$/.test(normalizeBigCityOfferOtp(value));
}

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

export function parseBigCityOfferReward(text = '') {
  const n = plain(text);
  const m = /reward\s*:\s*(.+)/i.exec(n);
  return m ? m[1].trim().slice(0, 120) : '';
}

export function isBigCityOfferRewardWon(rewardText = '') {
  const n = lightNorm(rewardText);
  return Boolean(n) && !/better\s*luck|no\s*reward|nothing/.test(n);
}

// ---------------------------------------------------------------------------
// 🎯 MAIN FLOW — ek number ka single claim @Bigcityofferbot par
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

function reportCard(report, html) {
  if (typeof report !== 'function') return Promise.resolve();
  try { return Promise.resolve(report(html)).catch(() => {}); } catch { return Promise.resolve(); }
}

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
  createChat = null,
} = {}) {
  const cfg = { ...bigCityOfferBridgeConfig(), ...(config || {}) };
  const cleanPhone = normalizeBigCityOfferPhone(phone);

  // Number kab @Bigcityofferbot ko bheja gaya? Caller (bot.js) number ko
  // "used" sirf tab mark karta hai jab ye true ho — bhejne se pehle fail
  // (/start/menu/Claim Reward/number prompt) ho to number fresh rehta hai,
  // warna chhota pool bekaar jal jata hai (30-din ledger).
  let numberSent = false;

  if (!isBigCityOfferPhoneValid(cleanPhone)) {
    return { ok: false, kind: 'failed_invalid_phone', phone: cleanPhone, numberSent: false, reason: '10-digit valid mobile number chahiye (6/7/8/9 se shuru)' };
  }
  if (typeof otpProvider !== 'function') {
    return { ok: false, kind: 'no-otp-provider', phone: cleanPhone, numberSent: false, reason: 'OTP provider missing — Firebase inbox se code lane ke liye' };
  }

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
    const runWithChat = async (chat) => {
      chat.state.username = cfg.username;
      chat.state.phone = cleanPhone;
      chat.state.phase = 'start';
      chat.state.lastError = '';
      chat.state.recentScreens = [];
      chat.state.step = 0;

      // Number prompt par hona lazmi — current screen pe ho to intezaar nahi.
      const ensureNumberPrompt = async () => {
        const cur = await chat.screens(6, { fresh: true });
        if (bigCityOfferHasPromptKind(cur, 'numberPrompt')) return;
        const before = screenSignature(cur);
        await chat.waitFor({
          baseline: before, shouldAbort,
          what: 'number prompt', timeoutMs: cfg.stepTimeoutMs,
          predicate: (fresh, all) => bigCityOfferHasPromptKind(poolFrom(all, before), 'numberPrompt'),
        });
      };

      // Ek claim round — number → (CONNECTING) → OTP SENT / ENTER YOUR OTP →
      // OTP (Firebase inbox se, mandatory) → terminal result.
      const attemptRound = async () => {
        // 🔖 Firebase inbox ka watermark number bhejne se THIK PEHLE.
        let watermark = null;
        if (typeof otpWatermark === 'function') {
          try {
            watermark = await otpWatermark();
            console.log(`[BigCityOfferBridge] 🔖 OTP watermark set (${cleanPhone}) — ab iske baad ka code hi naya`);
          } catch (error) {
            console.warn(`[BigCityOfferBridge] ⚠️ OTP watermark fail: ${String(error?.message || error).slice(0, 90)}`);
          }
        }

        chat.setPhase('send-number');
        await reportCard(report, [
          '🏙️ <b>Big City Offer Bridge — @' + cfg.username + '</b>',
          `📱 <b>Number:</b> <code>${cleanPhone}</code>`,
          '→ number bhej raha hoon, OTP dispatch ka intezaar hai…',
        ].join('\n'));
        const numBefore = screenSignature(await chat.screens(6));
        await chat.send(cleanPhone);
        // Yahan se number @Bigcityofferbot ko bheja ja chuka hai — iske
        // baad ka har outcome (todayLimit/otpMiss/invalidOtp/timeout/
        // claim_done) number-used maana jayega.
        numberSent = true;

        chat.setPhase('otp-dispatch');
        const dispatched = await chat.waitFor({
          baseline: numBefore, shouldAbort,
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
          const now = await chat.screens(8, { fresh: true }).catch(() => []);
          if (bigCityOfferHasPromptKind(now, 'todayLimit')) return { todayLimit: true };
          const term = classifyTerminal(now);
          if (term) return { terminal: term };
          throw error;
        });
        if (dispatched?.todayLimit) return { kind: 'todayLimit', numberSent, reason: 'TODAY LIMIT REACHED — is number ki aaj ki limit khatam' };
        if (dispatched?.terminal) return { kind: 'terminal', numberSent, term: dispatched.terminal };

        // OTP lao (Firebase SMS inbox se) aur bhejo — MANDATORY step.
        chat.setPhase('otp-wait');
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
        if (!otp?.code || !isBigCityOfferOtpValid(normalizeBigCityOfferOtp(otp.code))) {
          await cancelClaim(chat);
          return {
            kind: 'otpMiss',
            numberSent,
            reason: otp?.error || 'Firebase SMS inbox me code nahi mila — claim terminate',
          };
        }

        chat.setPhase('otp-verify');
        // OTP value kabhi state/log me nahi — sirf masked marker.
        chat.state.lastAction = 'otp:sent';
        const otpBefore = screenSignature(await chat.screens(6));
        await chat.send(normalizeBigCityOfferOtp(otp.code));

        chat.setPhase('result-wait');
        const outcome = await chat.waitFor({
          baseline: otpBefore, shouldAbort,
          what: 'claim result', timeoutMs: cfg.otpVerifyWaitMs,
          predicate: (fresh, all) => classifyTerminal(poolFrom(all, otpBefore)),
        }).catch(() => null);

        if (outcome?.terminal) {
          return { kind: outcome.terminal.kind, numberSent, term: outcome.terminal };
        }
        const now = await chat.screens(8, { fresh: true }).catch(() => []);
        const term = classifyTerminal(now);
        if (term) return { kind: term.kind, numberSent, term };
        return { kind: 'timeout', numberSent, reason: 'Claim result screen time-out me nahi aayi' };
      };

      const cancelClaim = async () => {
        for (let i = 0; i < 3; i += 1) {
          try {
            const screens = await chat.screens(6, { fresh: true });
            const hit = findBigCityOfferButtonOnScreens(screens, 'cancel');
            if (hit) {
              await chat.click(hit).catch(() => {});
              console.log(`[BigCityOfferBridge] 🛑 claim terminate: "${hit.text}" dabaya`);
              await sleep(1_200);
              return true;
            }
          } catch {}
          await sleep(800);
        }
        return false;
      };

      const clickChangeNumber = async () => {
        try {
          const screens = await chat.screens(6, { fresh: true });
          const hit = findBigCityOfferButtonOnScreens(screens, 'changeNumber');
          if (hit) {
            await chat.click(hit).catch(() => {});
            console.log('[BigCityOfferBridge] 🔄 Change Number dabaya (TODAY LIMIT — agla number)');
            await sleep(1_200);
            return true;
          }
        } catch {}
        return false;
      };

      // ---- 1) /start → menu → CLAIM REWARD button ----
      chat.setPhase('start');
      const startBefore = screenSignature(await chat.screens());
      await chat.send('/start');
      await chat.waitFor({
        baseline: startBefore,
        what: '/start ka menu', timeoutMs: cfg.startTimeoutMs, shouldAbort,
        predicate: (fresh, all) => findBigCityOfferButtonOnScreens([...fresh, ...all], 'claimReward'),
      });
      chat.state.step = 1;

      const claimHit = findBigCityOfferButtonOnScreens(
        await chat.screens(8, { fresh: true }), 'claimReward');
      if (!claimHit) throw new Error('CLAIM REWARD button nahi mila');
      await chat.trigger(claimHit, {
        cfg, shouldAbort, what: 'CLAIM REWARD',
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
          chat.state.lastOkAt = Date.now();
          chat.state.step = 3;
          chat.setPhase('done');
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
            numberSent,
            username: cfg.username,
            reward,
            rewardWon: isBigCityOfferRewardWon(reward) ? 1 : 0,
          };
        }

        if (outcome.kind === 'todayLimit') {
          console.warn(`[BigCityOfferBridge] ⚠️ TODAY LIMIT — ${cleanPhone} (aaj ki limit khatam), agla number`);
          await clickChangeNumber().catch(() => {});
          return {
            ok: false,
            kind: 'today_limit',
            phone: cleanPhone,
            numberSent,
            reason: 'TODAY LIMIT REACHED — is number ki aaj ki limit khatam, agla number try karein',
          };
        }

        if (outcome.kind === 'otpMiss') {
          return { ok: false, kind: 'failed_otp_miss', phone: cleanPhone, numberSent, reason: outcome.reason };
        }

        if (outcome.kind === 'timeout') {
          return { ok: false, kind: 'failed_claim', phone: cleanPhone, numberSent, reason: outcome.reason };
        }

        // invalid OTP — same number ek baar retry (fresh OTP).
        if (invalidRetries < cfg.maxInvalidOtpRetries) {
          invalidRetries += 1;
          console.warn(`[BigCityOfferBridge] ⚠️ invalid OTP (${cleanPhone}) — dobara try ${invalidRetries}/${cfg.maxInvalidOtpRetries}`);
          await reportCard(report, [
            '🏙️ <b>Big City Offer Bridge — Retry</b>',
            `📱 <code>${cleanPhone}</code> · INVALID OTP — CLAIM REWARD se dobara try kar raha hoon…`,
          ].join('\n'));
          const retryBefore = screenSignature(await chat.screens(6));
          await chat.send('Claim Reward');
          await chat.waitFor({
            baseline: retryBefore, shouldAbort,
            what: 'retry ka number prompt', timeoutMs: cfg.stepTimeoutMs,
            predicate: (fresh, all) => bigCityOfferHasPromptKind(poolFrom(all, retryBefore), 'numberPrompt'),
          });
          continue;
        }
        console.warn(`[BigCityOfferBridge] ⚠️ invalid OTP (${cleanPhone}) — retries khatam, number chhod`);
        return {
          ok: false,
          kind: 'invalid_otp',
          phone: cleanPhone,
          numberSent,
          reason: 'Doosri baar bhi INVALID OTP aa raha hai — claim cancelled, number chhod diya',
        };
      }
    };

    if (typeof createChat === 'function') {
      const chat = await createChat(cfg);
      // Await ZAROORI hai — bina await ke runWithChat ka throw (menu
      // timeout, Claim Reward missing, send fail) outer catch ko bypass
      // kar deta hai aur poora claim loop abort ho jata hai, ek number
      // ke baad agla number try hi nahi hota.
      return await runWithChat(chat);
    }
    return await withBridgeClient(async ({ client }) => {
      const chat = new BridgeChat(cfg.username, { buttonRole: bigCityOfferButtonRole });
      await chat.connect(client);
      return runWithChat(chat);
    });
  } catch (error) {
    const aborted = /aborted|owner ne stop/i.test(String(error?.message || ''));
    if (aborted) {
      return { ok: false, kind: 'aborted', phone: cleanPhone, numberSent, reason: 'Owner ne STOP kiya' };
    }
    return {
      ok: false,
      kind: 'failed_claim',
      phone: cleanPhone,
      numberSent,
      reason: String(error?.message || error).slice(0, 240),
    };
  }
}

// ---------------------------------------------------------------------------
// 🏙️ AUTO LOOP — fully-auto: number Firebase pool se, claim khud, OTP khud.
// STOP-only (koi target count nahi). Ek number fail = wahi number khatam,
// agla number turant.
// ---------------------------------------------------------------------------
export async function runBigCityOfferAutoClaims({
  getNextNumber,
  runClaim,
  report,
  shouldAbort,
  config = {},
} = {}) {
  const cfg = { ...bigCityOfferBridgeConfig(), ...(config || {}) };
  const usedPhones = new Set();
  const results = [];
  let processed = 0;
  let claimsTotal = 0;
  let rewardsTotal = 0;
  let stopped = false;
  let lastError = '';

  const progressHtml = (phone, note) => [
    '🏙️ <b>Big City Offer Bridge — Auto</b>',
    `📨 Firebase pool se number auto-fetch · @${cfg.username}`,
    `📊 Processed: <b>${processed}</b> · Claims: <b>${claimsTotal}</b> · Rewards: <b>${rewardsTotal}</b>`,
    phone ? `📱 Current: <code>${phone}</code>` : '',
    note,
  ].filter(Boolean).join('\n');

  try {
    for (;;) {
      if (typeof shouldAbort === 'function' && shouldAbort()) {
        stopped = true;
        break;
      }
      await reportCard(report, progressHtml('', 'Firebase pool se number le raha hoon…'));
      const entry = await getNextNumber({
        excludePhones: [...usedPhones],
        shouldAbort: typeof shouldAbort === 'function' ? shouldAbort : null,
      });
      const phone = normalizeBigCityOfferPhone(entry?.phone);
      if (!isBigCityOfferPhoneValid(phone)) {
        throw new Error(`Firebase pool se valid mobile number nahi mila: "${String(entry?.phone || '').slice(0, 24)}" — loop ruka`);
      }
      if (usedPhones.has(phone)) {
        throw new Error(`Firebase pool ne wahi number dobara diya: ${phone} — loop ruka`);
      }
      usedPhones.add(phone);
      processed += 1;
      console.log(`[BigCityOfferBridge] 🔢 auto number #${processed}: ${phone}`);

      const result = await runClaim(phone, {
        report: (html) => reportCard(report, progressHtml(phone, '')).then(() => reportCard(report, html)),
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
        claimsTotal += 1;
        rewardsTotal += one.rewardWon;
      } else {
        lastError = one.reason || 'claim fail';
        console.warn(`[BigCityOfferBridge] ⚠️ ${phone} claim fail — ${lastError.slice(0, 90)} · agla number`);
      }
      await reportCard(report, progressHtml(phone, one.ok
        ? `✅ reward "${one.reward || '—'}" · agla number…`
        : '⚠️ claim terminate — agla number…'));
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
    }
  }

  console.log(`[BigCityOfferBridge] 🏙️ auto loop khatam — processed ${processed} · claims ${claimsTotal} · rewards ${rewardsTotal}${stopped ? ' · STOP' : ''}`);
  return {
    ok: !lastError || stopped,
    processed,
    claimsTotal,
    rewardsTotal,
    stopped,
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
    return await withBridgeClient(async ({ client }) => {
      const chat = new BridgeChat(cfg.username, { buttonRole: bigCityOfferButtonRole });
      await chat.connect(client);
      const messages = await chat.screens(Math.max(1, Number(limit) || 5));
      const screens = messages.map((m) => ({
        id: m.id,
        text: String(m.text || '').replace(/\s+/g, ' ').slice(0, 300),
        buttons: m.buttons.map((b) => b.text),
        hasMedia: m.hasMedia,
        at: m.dateMs ? new Date(m.dateMs).toISOString() : '',
      }));
      const latestWithButtons = screens.find((s) => s.buttons.length) || screens[0] || null;
      return { ok: true, username: cfg.username, screen: latestWithButtons, screens, client: true };
    });
  } catch (error) {
    return { ok: false, username: cfg.username, reason: String(error?.message || error).slice(0, 220) };
  }
}
