// Bridge screen recognition + full claim flow with a fake MTProto client.
// Koi asli number/OTP nahi — sab mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bigCityOfferButtonRole,
  bigCityOfferScreenKind,
  bigCityOfferHasPromptKind,
  parseBigCityOfferReward,
  isBigCityOfferRewardWon,
  normalizeBigCityOfferPhone,
  isBigCityOfferPhoneValid,
  normalizeBigCityOfferOtp,
  isBigCityOfferOtpValid,
  runBigCityOfferClaim,
  runBigCityOfferAutoClaims,
} from '../src/bigcityoffer.js';
import { BridgeChat, setBridgeClientOverrideForTests } from '../src/bridge-client.js';

test('button roles', () => {
  assert.equal(bigCityOfferButtonRole('💰 Claim Reward'), 'claimReward');
  assert.equal(bigCityOfferButtonRole('❌ Cancel'), 'cancel');
  assert.equal(bigCityOfferButtonRole('Change Number'), 'changeNumber');
  assert.equal(bigCityOfferButtonRole('🔗 My Link'), 'myLink');
  assert.equal(bigCityOfferButtonRole('👤 My Profile'), 'myProfile');
  assert.equal(bigCityOfferButtonRole('📊 Leaderboard'), 'leaderboard');
  assert.equal(bigCityOfferButtonRole('kuch aur'), '');
  assert.equal(bigCityOfferButtonRole(''), '');
});

test('screen kinds (video wale screens)', () => {
  assert.equal(bigCityOfferScreenKind('🎉 WELCOME, @admin!'), 'menu');
  assert.equal(bigCityOfferScreenKind('📊 BOT STATISTICS — TODAY OTP: 675 · TODAY WINS: 149'), 'menu');
  assert.equal(bigCityOfferScreenKind('📱 ENTER MOBILE NUMBER'), 'numberPrompt');
  assert.equal(bigCityOfferScreenKind('CONNECTING TO LIVE SERVER... PLEASE WAIT (~5-10s)...'), 'connecting');
  assert.equal(bigCityOfferScreenKind('✅ OTP SENT TO 9876543210'), 'otpSent');
  assert.equal(bigCityOfferScreenKind('🔒 ENTER YOUR OTP:'), 'otpPrompt');
  assert.equal(bigCityOfferScreenKind('REWARD: BETTER LUCK NEXT TIME'), 'result');
  assert.equal(bigCityOfferScreenKind('REWARD: ₹116 Cashback'), 'result');
  assert.equal(bigCityOfferScreenKind('TODAY LIMIT REACHED — TRY AGAIN TOMORROW OR USE A DIFFERENT NUMBER'), 'todayLimit');
  assert.equal(bigCityOfferScreenKind('❌ INVALID OTP'), 'invalidOtp');
  assert.equal(bigCityOfferScreenKind('kuch random text'), '');
  // Order matters: todayLimit pehle, invalidOtp uske baad.
  assert.equal(bigCityOfferScreenKind('TODAY LIMIT REACHED — INVALID OTP'), 'todayLimit');
});

test('reward parse', () => {
  assert.equal(parseBigCityOfferReward('🎉 REWARD: BETTER LUCK NEXT TIME'), 'BETTER LUCK NEXT TIME');
  assert.equal(parseBigCityOfferReward('REWARD: ₹116 Cashback'), '₹116 Cashback');
  assert.equal(parseBigCityOfferReward('koi reward nahi'), '');
  assert.equal(isBigCityOfferRewardWon('BETTER LUCK NEXT TIME'), false);
  assert.equal(isBigCityOfferRewardWon('₹116 Cashback'), true);
  assert.equal(isBigCityOfferRewardWon(''), false);
});

test('phone / otp normalize', () => {
  assert.equal(normalizeBigCityOfferPhone('+91 98765 43210'), '9876543210');
  assert.equal(normalizeBigCityOfferPhone('09876543210'), '9876543210');
  assert.equal(isBigCityOfferPhoneValid('9876543210'), true);
  assert.equal(isBigCityOfferPhoneValid('1234567890'), false);
  assert.equal(isBigCityOfferPhoneValid('98765'), false);
  assert.equal(normalizeBigCityOfferOtp('123 456'), '123456');
  assert.equal(isBigCityOfferOtpValid('123456'), true);
  assert.equal(isBigCityOfferOtpValid('12345'), false);
});

test('hasPromptKind', () => {
  const msgs = [{ text: 'hello' }, { text: '📱 ENTER MOBILE NUMBER' }];
  assert.equal(bigCityOfferHasPromptKind(msgs, 'numberPrompt'), true);
  assert.equal(bigCityOfferHasPromptKind(msgs, 'otpPrompt'), false);
});

// ---- fake MTProto client (scripted @Bigcityofferbot) ----
function makeFakeClient({ mode = 'success' } = {}) {
  let nextId = 1000;
  const messages = []; // newest first
  const sent = [];
  let otpCount = 0;
  let claimClicks = 0;

  const cancelBtn = { text: '❌ Cancel', click: async () => ({}) };
  const changeBtn = {
    text: 'Change Number',
    click: async () => {
      pushBot('📱 ENTER MOBILE NUMBER', [[cancelBtn]]);
      return {};
    },
  };
  const claimBtn = {
    text: '💰 Claim Reward',
    click: async () => {
      claimClicks += 1;
      pushBot('📱 ENTER MOBILE NUMBER', [[cancelBtn]]);
      return {};
    },
  };
  const menuButtons = [[claimBtn, { text: '🔗 My Link', click: async () => ({}) }], [{ text: '👤 My Profile', click: async () => ({}) }, { text: '📊 Leaderboard', click: async () => ({}) }]];

  function pushBot(text, buttons = []) {
    messages.unshift({ id: nextId--, text, out: false, date: Date.now() / 1000, buttons });
  }
  function pushOut(text) {
    messages.unshift({ id: nextId--, text, out: true, date: Date.now() / 1000, buttons: [] });
  }

  const client = {
    sent,
    get messages() { return messages; },
    async getEntity() { return { username: 'Bigcityofferbot' }; },
    async getMessages(_entity, { limit } = {}) {
      return messages.slice(0, Math.max(1, limit || 10));
    },
    async sendMessage(_entity, { message }) {
      const text = String(message);
      sent.push(text);
      pushOut(text);
      if (text === '/start') {
        if (mode !== 'noStart') {
          pushBot('🎉 WELCOME BACK, @admin!\n📊 BOT STATISTICS — TODAY OTP: 675 · TODAY WINS: 149', menuButtons);
        }
      } else if (text === 'Claim Reward') {
        pushBot('📱 ENTER MOBILE NUMBER', [[cancelBtn]]);
      } else if (/^[6789]\d{9}$/.test(text)) {
        if (mode === 'todayLimit') {
          pushBot('TODAY LIMIT REACHED — TRY AGAIN TOMORROW OR USE A DIFFERENT NUMBER', [[changeBtn]]);
        } else {
          pushBot('CONNECTING TO LIVE SERVER... PLEASE WAIT (~5-10s)...');
          pushBot(`✅ OTP SENT TO ${text}\n🔒 ENTER YOUR OTP:`, [[cancelBtn]]);
        }
      } else if (/^\d{6}$/.test(text)) {
        otpCount += 1;
        if (mode === 'invalidOtp' && otpCount === 1) {
          pushBot('❌ INVALID OTP — dobara try karo');
        } else {
          pushBot('🎉 REWARD: BETTER LUCK NEXT TIME');
        }
      }
      return { id: nextId-- };
    },
    async connect() { return true; },
    async checkAuthorization() { return true; },
    async getMe() { return { username: 'spare', firstName: 'Spare' }; },
    connected: true,
  };
  return client;
}

const fastConfig = {
  stepTimeoutMs: 5_000,
  startTimeoutMs: 5_000,
  pollMs: 100,
  otpDispatchTimeoutMs: 5_000,
  otpVerifyWaitMs: 5_000,
  otpInboxTimeoutMs: 30_000,
  clickGraceMs: 1_000,
  lateReplyGraceMs: 0,
  trigger: 'auto',
};

test('full claim flow — success (fake client)', async () => {
  const fake = makeFakeClient({ mode: 'success' });
  setBridgeClientOverrideForTests(fake);
  try {
    const res = await runBigCityOfferClaim({
      phone: '9876543210',
      otpProvider: async () => ({ code: '123456' }),
      otpWatermark: async () => ({ ids: new Set(), codes: new Set() }),
      report: async () => {},
      config: fastConfig,
    });
    assert.equal(res.ok, true);
    assert.equal(res.kind, 'claim_done');
    assert.equal(res.numberSent, true, 'number bheja gaya — used mark hona chahiye');
    assert.equal(res.reward, 'BETTER LUCK NEXT TIME');
    assert.equal(res.rewardWon, 0);
    assert.ok(fake.sent.includes('/start'));
    assert.ok(fake.sent.includes('9876543210'));
    assert.ok(fake.sent.includes('123456'));
  } finally {
    setBridgeClientOverrideForTests(null);
  }
});

test('full claim flow — today limit (fake client)', async () => {
  const fake = makeFakeClient({ mode: 'todayLimit' });
  setBridgeClientOverrideForTests(fake);
  try {
    const res = await runBigCityOfferClaim({
      phone: '9876543210',
      otpProvider: async () => ({ code: '123456' }),
      otpWatermark: async () => ({ ids: new Set(), codes: new Set() }),
      report: async () => {},
      config: fastConfig,
    });
    assert.equal(res.ok, false);
    assert.equal(res.kind, 'today_limit');
    assert.equal(res.numberSent, true, 'today-limit bhi number bhejne ke baad hi aata hai');
  } finally {
    setBridgeClientOverrideForTests(null);
  }
});

test('numberSent flag — bhejne se pehle fail ho to false (menu hi nahi aaya)', async () => {
  const fake = makeFakeClient({ mode: 'noStart' });
  setBridgeClientOverrideForTests(fake);
  try {
    const res = await runBigCityOfferClaim({
      phone: '9876543210',
      otpProvider: async () => ({ code: '123456' }),
      otpWatermark: async () => ({ ids: new Set(), codes: new Set() }),
      report: async () => {},
      config: fastConfig,
    });
    assert.equal(res.ok, false);
    assert.equal(res.kind, 'failed_claim', 'menu timeout → failed_claim');
    assert.equal(res.numberSent, false, 'number kabhi bheja hi nahi gaya — fresh rehna chahiye');
    assert.ok(!fake.sent.includes('9876543210'), 'number send hi nahi hua');
  } finally {
    setBridgeClientOverrideForTests(null);
  }
});

test('numberSent flag — invalid phone par false (bina client ke)', async () => {
  const res = await runBigCityOfferClaim({
    phone: '123',
    otpProvider: async () => ({ code: '123456' }),
    otpWatermark: async () => ({ ids: new Set(), codes: new Set() }),
    report: async () => {},
    config: fastConfig,
  });
  assert.equal(res.ok, false);
  assert.equal(res.kind, 'failed_invalid_phone');
  assert.equal(res.numberSent, false);
});

test('full claim flow — invalid OTP then retry success (fake client)', async () => {
  const fake = makeFakeClient({ mode: 'invalidOtp' });
  setBridgeClientOverrideForTests(fake);
  try {
    const codes = ['111111', '222222'];
    let i = 0;
    const res = await runBigCityOfferClaim({
      phone: '9876543210',
      otpProvider: async () => ({ code: codes[i++] || '333333' }),
      otpWatermark: async () => ({ ids: new Set(), codes: new Set() }),
      report: async () => {},
      config: fastConfig,
    });
    assert.equal(res.ok, true);
    assert.equal(res.kind, 'claim_done');
    assert.deepEqual(fake.sent.filter((s) => /^\d{6}$/.test(s)), ['111111', '222222']);
  } finally {
    setBridgeClientOverrideForTests(null);
  }
});

test('auto loop — STOP-only, next number on fail', async () => {
  const phones = ['9876543210', '9876543211', '9876543212'];
  let idx = 0;
  let aborted = false;
  const res = await runBigCityOfferAutoClaims({
    getNextNumber: async ({ excludePhones }) => {
      const phone = phones[idx++];
      assert.ok(!excludePhones.includes(phone), 'used phone dobara nahi aana chahiye');
      if (!phone) throw new Error('pool khali');
      return { phone };
    },
    runClaim: async (phone, { shouldAbort }) => {
      void shouldAbort;
      if (phone === '9876543210') return { ok: false, kind: 'today_limit', reason: 'limit' };
      if (phone === '9876543211') return { ok: true, kind: 'claim_done', reward: '₹50', rewardWon: 1 };
      aborted = true;
      return { ok: true, kind: 'claim_done', reward: 'BETTER LUCK NEXT TIME', rewardWon: 0 };
    },
    report: async () => {},
    shouldAbort: () => aborted,
    config: fastConfig,
  });
  assert.equal(res.processed, 3);
  assert.equal(res.claimsTotal, 2);
  assert.equal(res.rewardsTotal, 1);
  assert.equal(res.stopped, true);
  assert.deepEqual(res.phones, phones);
});
