// Unit tests — Big City Offer Bridge (@Bigcityofferbot + Firebase OTP join).
//   node test_bigcityoffer-bridge.mjs
//
// Kya cover hota hai (network ke bina):
//   • Button roles — CLAIM REWARD / CANCEL / CHANGE NUMBER / MY LINK /
//     MY PROFILE / LEADERBOARD
//   • Screen kinds — menu, claimReward, number prompt, connecting, OTP sent,
//     enter OTP, result, TODAY LIMIT, invalid OTP (owner ke screen recording
//     ke asli screens ke hisaab se, 2026-12-05)
//   • Reward parse
//   • Engine — mock client se poora flow (success, TODAY LIMIT → Change
//     Number, OTP miss → CANCEL, invalid OTP retry → success, invalid OTP
//     twice)
//   • Auto batch — number auto-fetch loop, one-shot, STOP, invalid number

import assert from 'node:assert/strict';
import {
  bigCityOfferButtonRole,
  pickBigCityOfferButton,
  findBigCityOfferButtonOnScreens,
  bigCityOfferScreenKind,
  bigCityOfferHasPromptKind,
  parseBigCityOfferReward,
  isBigCityOfferRewardWon,
  bigCityOfferBridgeUsername,
  bigCityOfferBridgeConfig,
  runBigCityOfferClaim,
  runBigCityOfferAutoClaims,
} from './bigcityoffer-bridge.js';
import { _setGoldDropBridgeClientOverrideForTests } from './gold-drop-bridge.js';

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed++;
  console.log(`  ✓ ${label}`);
}

console.log('— Button roles —');
ok(bigCityOfferButtonRole('💰 Claim Reward') === 'claimReward', '💰 Claim Reward → claimReward');
ok(bigCityOfferButtonRole('Claim Reward') === 'claimReward', 'Claim Reward → claimReward');
ok(bigCityOfferButtonRole('❌ Cancel') === 'cancel', '❌ Cancel → cancel');
ok(bigCityOfferButtonRole('CANCEL') === 'cancel', 'CANCEL → cancel');
ok(bigCityOfferButtonRole('Change Number') === 'changeNumber', 'Change Number → changeNumber');
ok(bigCityOfferButtonRole('🔗 My Link') === 'myLink', '🔗 My Link → myLink');
ok(bigCityOfferButtonRole('👤 My Profile') === 'myProfile', '👤 My Profile → myProfile');
ok(bigCityOfferButtonRole('📊 Leaderboard') === 'leaderboard', '📊 Leaderboard → leaderboard');
ok(bigCityOfferButtonRole('SOMETHING ELSE') === '', 'SOMETHING ELSE → no role');

console.log('— Screen kinds (owner ke screen recording ke asli screens) —');
ok(bigCityOfferScreenKind('🎉 WELCOME, @admin!') === 'menu', 'menu (WELCOME)');
ok(bigCityOfferScreenKind('WELCOME BACK, @admin!') === 'menu', 'menu (WELCOME BACK)');
ok(bigCityOfferScreenKind('📊 BOT STATISTICS\nTODAY OTP: 675 · TODAY WINS: 149 · TODAY WON: 22168₹') === 'menu', 'menu (BOT STATISTICS)');
ok(bigCityOfferScreenKind('📱 ENTER MOBILE NUMBER') === 'numberPrompt', 'number prompt');
ok(bigCityOfferScreenKind('CONNECTING TO LIVE SERVER... PLEASE WAIT (~5-10s)...') === 'connecting', 'connecting screen');
ok(bigCityOfferScreenKind('✅ OTP SENT TO 9876543210') === 'otpSent', 'OTP SENT TO');
ok(bigCityOfferScreenKind('🔒 ENTER YOUR OTP:') === 'otpPrompt', 'ENTER YOUR OTP');
ok(bigCityOfferScreenKind('✅ OTP SENT TO 9876543210\n🔒 ENTER YOUR OTP:') === 'otpSent', 'OTP SENT + ENTER OTP ek message me → otpSent');
ok(bigCityOfferScreenKind('📱 MOBILE: 9876543210\n💡 REWARD: BETTER LUCK NEXT TIME') === 'result', 'result screen');
ok(bigCityOfferScreenKind('⛔ TODAY LIMIT REACHED\nTRY AGAIN TOMORROW OR USE A DIFFERENT NUMBER') === 'todayLimit', 'TODAY LIMIT');
ok(bigCityOfferScreenKind('⚠️ INVALID OTP - CANCELLED\nOTP MUST BE 6 DIGITS. CLAIM CANCELLED.') === 'invalidOtp', 'INVALID OTP');
// Error screens result se pehle dhundhe.
ok(bigCityOfferScreenKind('⛔ TODAY LIMIT REACHED\n💡 REWARD: BETTER LUCK NEXT TIME') === 'todayLimit', 'today limit (result se pehle)');

console.log('— Reward parse —');
ok(parseBigCityOfferReward('💡 REWARD: BETTER LUCK NEXT TIME') === 'BETTER LUCK NEXT TIME', 'reward text');
ok(parseBigCityOfferReward('💡 REWARD: ₹50 CASHBACK') === '₹50 CASHBACK', 'reward text (cashback)');
ok(parseBigCityOfferReward('koi reward nahi') === '', 'no reward → empty');
ok(isBigCityOfferRewardWon('BETTER LUCK NEXT TIME') === false, 'better luck → no reward');
ok(isBigCityOfferRewardWon('₹50 CASHBACK') === true, 'cashback → reward won');
ok(isBigCityOfferRewardWon('') === false, 'empty → no reward');

console.log('— Button selection (latest screen pe dhoondho) —');
const screens = [
  { out: false, text: '🔒 ENTER YOUR OTP:', buttons: [{ text: '❌ Cancel' }] },
  { out: true, text: '9876543210', buttons: [] },
];
const cancelHit = findBigCityOfferButtonOnScreens(screens, 'cancel');
ok(cancelHit && cancelHit.text === '❌ Cancel', 'latest screen se CANCEL');
ok(findBigCityOfferButtonOnScreens(screens, 'claimReward') === null, 'purane screen par claimReward nahi');
ok(pickBigCityOfferButton([{ text: '💰 Claim Reward' }, { text: '🔗 My Link' }], 'claimReward')?.text === '💰 Claim Reward', 'pick CLAIM REWARD');
ok(bigCityOfferHasPromptKind(screens, 'otpPrompt'), 'hasPromptKind otpPrompt');

console.log('— Config —');
ok(bigCityOfferBridgeUsername() === 'Bigcityofferbot', 'default username Bigcityofferbot');
ok(bigCityOfferBridgeUsername({ BIGCITY_OFFER_BOT_USERNAME: '@MyBot' }) === 'MyBot', 'env username override');
ok(bigCityOfferBridgeConfig().maxInvalidOtpRetries === 1, 'default maxInvalidOtpRetries 1');
ok(bigCityOfferBridgeConfig({ BIGCITYOFFER_MAX_INVALID_OTP_RETRIES: '2' }).maxInvalidOtpRetries === 2, 'env retries override');
ok(bigCityOfferBridgeConfig().otpDispatchTimeoutMs === 120_000, 'default otpDispatchTimeoutMs 120s (connecting ~5-10s + dispatch)');

console.log('— Engine (mock client se poora single-claim flow) —');

// Bot ka screen state machine — owner ke screen recording ke hisaab se.
function makeMockBigCityBot({ mode = 'success' } = {}) {
  const msgs = [];
  const sent = [];
  const clicks = [];
  let n = 1;
  let otpRound = 0;
  let lastPhone = '';
  let limitHit = false;
  // Bot ka jawab chronological append; read newest-first (Telegram jaisa).
  const bot = (text, buttons = []) => {
    const msg = {
      id: n++,
      out: false,
      date: Date.now(),
      message: text,
      buttons: buttons.map((t) => ({
        text: t,
        click: async () => {
          clicks.push(t);
          if (t.includes('Claim Reward')) {
            bot('📱 ENTER MOBILE NUMBER', ['❌ Cancel']);
          } else if (t.includes('Change Number')) {
            bot('📱 ENTER MOBILE NUMBER', ['❌ Cancel']);
          }
          return { message: `clicked ${t}` };
        },
      })),
    };
    msgs.push(msg);
    return msg;
  };
  const client = {
    getEntity: async () => ({}),
    sendMessage: async (entity, { message }) => {
      const t = String(message);
      sent.push(t);
      if (t === '/start') {
        bot('🎉 WELCOME, @admin!',
          ['💰 Claim Reward', '🔗 My Link', '👤 My Profile', '📊 Leaderboard']);
      } else if (t === 'Claim Reward') {
        bot('📱 ENTER MOBILE NUMBER', ['❌ Cancel']);
      } else if (/^\d{10}$/.test(t)) {
        lastPhone = t;
        if (mode === 'todayLimit' && !limitHit) {
          limitHit = true;
          bot('⛔ TODAY LIMIT REACHED\nTRY AGAIN TOMORROW OR USE A DIFFERENT NUMBER', ['Change Number']);
          return;
        }
        bot('CONNECTING TO LIVE SERVER... PLEASE WAIT (~5-10s)...');
        bot('✅ OTP SENT TO ' + t + '\n🔒 ENTER YOUR OTP:', ['❌ Cancel']);
      } else if (/^\d{6}$/.test(t)) {
        otpRound += 1;
        if ((mode === 'invalidAlways') || (mode === 'invalidOnce' && otpRound === 1)) {
          bot('⚠️ INVALID OTP - CANCELLED\nOTP MUST BE 6 DIGITS. CLAIM CANCELLED.\n🔙 TAP CLAIM REWARD TO RETRY');
        } else {
          bot('📱 MOBILE: ' + lastPhone + '\n💡 REWARD: BETTER LUCK NEXT TIME');
        }
      }
    },
    getMessages: async (entity, { limit }) => msgs.slice(-Math.max(1, limit)).reverse(),
  };
  return { client, sent, clicks };
}

const ENGINE_CONFIG = {
  stepTimeoutMs: 5_000,
  startTimeoutMs: 3_000,
  otpDispatchTimeoutMs: 3_000,
  otpVerifyWaitMs: 5_000,
  otpInboxTimeoutMs: 5_000,
  pollMs: 50,
};

// Happy path: /start → CLAIM REWARD → number → CONNECTING → OTP SENT → OTP → result.
{
  const { client, sent } = makeMockBigCityBot();
  _setGoldDropBridgeClientOverrideForTests(client);
  const result = await runBigCityOfferClaim({
    phone: '9876543210',
    otpProvider: async () => ({ code: '486888' }),
    otpWatermark: async () => ({ ts: Date.now(), afterMs: Date.now() }),
    report: () => {},
    shouldAbort: () => false,
    config: ENGINE_CONFIG,
  });
  ok(result?.ok === true, 'engine: claim complete ho gayi');
  ok(result?.kind === 'claim_done', 'engine: kind claim_done');
  ok(result?.reward === 'BETTER LUCK NEXT TIME', 'engine: reward parsed');
  ok(result?.rewardWon === 0, 'engine: better luck → rewardWon 0');
  ok(sent.includes('/start'), 'engine: /start bheja');
  ok(sent.filter((t) => /^\d{10}$/.test(t)).length === 1, 'engine: ek baar number bheja');
  ok(sent.filter((t) => /^\d{6}$/.test(t)).length === 1, 'engine: ek OTP bheja (device SMS se aaya code)');
  _setGoldDropBridgeClientOverrideForTests(null);
}

// TODAY LIMIT → Change Number dabakar agla number (claim function level:
// today_limit outcome, Change Number click hua).
{
  const { client, sent, clicks } = makeMockBigCityBot({ mode: 'todayLimit' });
  _setGoldDropBridgeClientOverrideForTests(client);
  const result = await runBigCityOfferClaim({
    phone: '9876543210',
    otpProvider: async () => ({ code: '486888' }),
    otpWatermark: async () => null,
    report: () => {},
    shouldAbort: () => false,
    config: ENGINE_CONFIG,
  });
  ok(result?.ok === false, 'engine: TODAY LIMIT → not ok');
  ok(result?.kind === 'today_limit', 'engine: kind today_limit');
  ok(/TODAY LIMIT/i.test(String(result?.reason)), 'engine: reason TODAY LIMIT');
  ok(clicks.includes('Change Number'), 'engine: TODAY LIMIT par Change Number dabaya');
  ok(sent.filter((t) => /^\d{6}$/.test(t)).length === 0, 'engine: limit wale number pe OTP bheja hi nahi');
  _setGoldDropBridgeClientOverrideForTests(null);
}

// OTP miss → CANCEL dabakar claim terminate.
{
  const { client, clicks } = makeMockBigCityBot();
  _setGoldDropBridgeClientOverrideForTests(client);
  const result = await runBigCityOfferClaim({
    phone: '9876543210',
    otpProvider: async () => ({ code: '', error: 'Firebase inbox me code nahi mila' }),
    otpWatermark: async () => null,
    report: () => {},
    shouldAbort: () => false,
    config: { ...ENGINE_CONFIG, otpInboxTimeoutMs: 300 },
  });
  ok(result?.ok === false, 'engine: OTP miss → not ok');
  ok(result?.kind === 'failed_otp_miss', 'engine: kind failed_otp_miss');
  ok(clicks.includes('❌ Cancel'), 'engine: CANCEL dabaya (OTP prompt pe)');
  _setGoldDropBridgeClientOverrideForTests(null);
}

// INVALID OTP → ek baar retry (Claim Reward text) → success.
{
  const { client, sent } = makeMockBigCityBot({ mode: 'invalidOnce' });
  _setGoldDropBridgeClientOverrideForTests(client);
  // Pehla OTP galat hai (bot INVALID OTP dega), doosra sahi.
  const codes = ['580622', '275807'];
  let idx = 0;
  const result = await runBigCityOfferClaim({
    phone: '9876543211',
    otpProvider: async () => ({ code: codes[idx++] || codes[0] }),
    otpWatermark: async () => ({ ts: Date.now() }),
    report: () => {},
    shouldAbort: () => false,
    config: ENGINE_CONFIG,
  });
  ok(result?.ok === true, 'engine: invalid OTP ke baad retry success');
  ok(result?.kind === 'claim_done', 'engine: retry ke baad claim_done');
  ok(sent.includes('Claim Reward'), 'engine: retry ke liye Claim Reward text bheja');
  ok(sent.filter((t) => /^\d{10}$/.test(t)).length === 2, 'engine: number do baar bheja (retry)');
  ok(sent.filter((t) => /^\d{6}$/.test(t)).length === 2, 'engine: do OTP bheje (pehla galat, doosra sahi)');
  _setGoldDropBridgeClientOverrideForTests(null);
}

// INVALID OTP doosri baar bhi → retries khatam, number chhod.
{
  const { client, sent } = makeMockBigCityBot({ mode: 'invalidAlways' });
  _setGoldDropBridgeClientOverrideForTests(client);
  let idx = 0;
  const result = await runBigCityOfferClaim({
    phone: '9876543211',
    otpProvider: async () => ({ code: ['580622', '111222'][idx++] || '580622' }),
    otpWatermark: async () => null,
    report: () => {},
    shouldAbort: () => false,
    config: ENGINE_CONFIG,
  });
  ok(result?.ok === false, 'engine: doosri invalid OTP → not ok');
  ok(result?.kind === 'invalid_otp', 'engine: kind invalid_otp');
  ok(sent.filter((t) => /^\d{10}$/.test(t)).length === 2, 'engine: ek retry tak number do baar bheja');
  _setGoldDropBridgeClientOverrideForTests(null);
}

console.log('— Auto batch (number auto-fetch + single-claim loop) —');

// Happy path: 3 numbers, sab claims ok — STOP dabane pe rukna.
{
  const numbers = ['9876543210', '9876543211', '9876543212'];
  let claimed = 0;
  const res = await runBigCityOfferAutoClaims({
    getNextNumber: async ({ excludePhones }) => {
      assert.ok(!excludePhones.includes(numbers[claimed]), 'number dobara nahi aata');
      return { phone: numbers[claimed++] };
    },
    runClaim: async (phone) => ({
      ok: true, kind: 'claim_done',
      reward: phone.endsWith('212') ? '₹50 CASHBACK' : 'BETTER LUCK NEXT TIME',
      rewardWon: phone.endsWith('212') ? 1 : 0,
    }),
    report: () => {},
    // 🛑 Owner rule: STOP pe hi rukna — target count nahi rokta.
    shouldAbort: () => claimed >= 3,
  });
  ok(res?.ok === true, 'auto: batch complete (STOP pe)');
  ok(res?.processed === 3, 'auto: 3 numbers process hue');
  ok(res?.claimsTotal === 3, 'auto: claims total 3 (ek claim per number)');
  ok(res?.rewardsTotal === 1, 'auto: rewards total 1 (sirf 212 pe)');
  ok(res?.phones.length === 3 && res?.phones[0] === '9876543210', 'auto: phones tracked');
  ok(res?.stopped === true, 'auto: STOP se ruk gaya (koi target nahi)');
}

// One-shot rule: ek number ka claim fail (TODAY LIMIT) ho to batch nahi
// rukti — agla number.
{
  let n = 0;
  const res = await runBigCityOfferAutoClaims({
    getNextNumber: async () => ({ phone: `987654321${n++}` }),
    runClaim: async (phone) => (phone === '9876543210'
      ? { ok: false, kind: 'today_limit', reason: 'TODAY LIMIT REACHED' }
      : { ok: true, kind: 'claim_done', reward: 'BETTER LUCK NEXT TIME', rewardWon: 0 }),
    report: () => {},
    shouldAbort: () => n >= 3,
  });
  ok(res?.processed === 3, 'auto: TODAY LIMIT ke baad bhi 3 numbers process hue (one-shot)');
  ok(res?.claimsTotal === 2, 'auto: 2 successful numbers → 2 claims');
  ok(res?.ok === true, 'auto: fail hone par bhi batch complete (STOP pe)');
}

// Invalid number from Firebase → batch ruke, saaf error.
{
  const res = await runBigCityOfferAutoClaims({
    target: 3,
    getNextNumber: async () => ({ phone: '12345' }),
    runClaim: async () => ({ ok: true }),
    report: () => {},
    shouldAbort: () => false,
  });
  ok(res?.ok === false, 'auto: invalid number → batch ruka');
  ok(/valid mobile number nahi mila/.test(String(res?.lastError)), 'auto: invalid number ka error saaf');
  ok(res?.processed === 0, 'auto: koi number process nahi hua');
}

// STOP: pehle number ke baad user ne STOP kiya → ruk jaye.
{
  let n = 0;
  const res = await runBigCityOfferAutoClaims({
    target: 5,
    getNextNumber: async () => ({ phone: `987654321${n++}` }),
    runClaim: async (phone) => ({ ok: true, kind: 'claim_done', reward: 'BETTER LUCK NEXT TIME', rewardWon: 0 }),
    report: () => {},
    shouldAbort: () => n >= 2,
  });
  ok(res?.stopped === true, 'auto: STOP par ruk gaya');
  ok(res?.processed === 2, 'auto: STOP se pehle 2 numbers process hue');
  ok(res?.claimsTotal === 2, 'auto: STOP tak 2 claims');
}

console.log('— Success cap (successful claims par rukna) —');

ok(bigCityOfferBridgeConfig({ BIGCITYOFFER_MAX_SUCCESSFUL: '3' }).maxSuccessful === 3, 'config: env maxSuccessful override');
ok(bigCityOfferBridgeConfig().maxSuccessful === 0, 'config: default maxSuccessful 0 (no cap)');

// Cap reach — 2 success ho jaye to capReached true, par owner rule ke
// mutabik ONLY STOP rokta hai batch. Cap sirf display ka hai.
{
  let n = 0;
  const res = await runBigCityOfferAutoClaims({
    maxSuccesses: 2,
    getNextNumber: async () => ({ phone: `987654321${n++}` }),
    runClaim: async () => ({ ok: true, kind: 'claim_done', reward: 'BETTER LUCK NEXT TIME', rewardWon: 0 }),
    report: () => {},
    shouldAbort: () => n >= 4,
  });
  ok(res?.capReached === true, 'cap: capReached true');
  ok(res?.claimsTotal === 4, 'cap: STOP tak 4 claims (cap sirf display, STOP rukata hai)');
  ok(res?.processed === 4, 'cap: 4 numbers process hue');
  ok(res?.cap === 2, 'cap: cap value return me');
  ok(res?.ok === true, 'cap: cap reach par bhi clean stop (STOP se)');
}

console.log(`\n✅ ${passed} tests pass`);
