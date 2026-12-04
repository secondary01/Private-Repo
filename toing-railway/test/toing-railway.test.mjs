import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { resolveMasterKey, encryptSecret, decryptSecret } from '../src/crypto.js';
import { ToingDb } from '../src/db.js';
import {
  parseOtpCardText,
  candidateIsNew,
} from '../src/otp-parser.js';
import { ToingClient, sanitizeErrorText, parseSendOtpCooldownMs } from '../src/toing-client.js';
import { startHealthServer } from '../src/health-server.js';
import {
  _parseClientsPool,
  _parsePool,
  parseForwarderDateTime,
  parseFirebaseSourceBulkInput,
  pickBestFirebaseOtpCandidate,
} from '../src/firebase-client.js';
import { BUILTIN_FIREBASE_SOURCE_URLS } from '../src/firebase-seed-urls.js';
import { OtpEngine } from '../src/otp-engine.js';

function makeTmpDir(prefix = 'toing-rail-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// ---------------------------------------------------------------------------
// 1. AES-256-GCM Encryption Roundtrip & Tamper Rejection
// ---------------------------------------------------------------------------
test('AES-256-GCM encryption roundtrip & tamper rejection', () => {
  const dir = makeTmpDir();
  try {
    const { key } = resolveMasterKey({ envKey: 'super-secret-railway-key-2026' });
    const raw = '1BVtsOHwBu9-example-telegram-string-session-0123456789abcdef';
    const enc = encryptSecret(raw, key);
    assert.ok(enc.startsWith('enc:v1:'));
    assert.notEqual(enc, raw);
    assert.equal(decryptSecret(enc, key), raw);

    // Wrong key must throw
    const { key: wrongKey } = resolveMasterKey({ envKey: 'different-key' });
    assert.throws(() => decryptSecret(enc, wrongKey));

    // Tampered ciphertext must throw
    const tampered = `${enc.slice(0, -2)}ff`;
    assert.throws(() => decryptSecret(tampered, key));

  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. Atomic 50-Lane Phone Claim Lock (Zero Double Signups)
// ---------------------------------------------------------------------------
test('50 lanes racing for same phone: exactly 1 acquires lock, 49 rejected as in_flight', () => {
  const dir = makeTmpDir();
  try {
    const db = new ToingDb({ dbPath: path.join(dir, 'toing.db'), dataDir: dir, encryptionKey: 'k2' });
    const phone = '9123456789';
    const results = [];
    for (let slotId = 1; slotId <= 50; slotId++) {
      results.push(db.tryClaimPhone(phone, slotId));
    }
    const winners = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok && r.reason === 'in_flight');
    assert.equal(winners.length, 1);
    assert.equal(rejected.length, 49);

    // Commit completed signup -> phone transitions to 30-day used_numbers cooldown
    const committed = db.commitCompletedSignup({
      phone,
      slotId: 1,
      otpSource: 'firebase',
      isNew: true,
      exportObj: { mobile: phone, name: 'Test', token: 'tok_abc', sid: 's1', tid: 't1', deviceId: 'd1', customerId: 'c1' },
      deliveryChatId: '6484999726',
      cooldownDays: 30,
      durationMs: 11_500,
    });
    assert.ok(committed.sessionId > 0);
    assert.ok(committed.deliveryId > 0);
    assert.ok(fs.existsSync(committed.diskPath));

    // Any lane trying same phone now gets cooldown
    const retryClaim = db.tryClaimPhone(phone, 2);
    assert.equal(retryClaim.ok, false);
    assert.equal(retryClaim.reason, 'cooldown');

    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. OTP Parser + Pre-send_otp Watermark Fix
// ---------------------------------------------------------------------------
test('OTP card parser handles small-caps cards, ignores welcome IDs & accepts fast post-watermark OTPs', () => {
  // Welcome card with 10-digit Telegram ID must NOT be parsed as mobile number
  const welcomeText = 'ᴡᴇʟᴄᴏᴍᴇ!\nɪᴅ: 7458637854\nClick FIND NUMBER below';
  assert.equal(parseOtpCardText(welcomeText).phone || '', '');

  // Real Firebase number card (small-caps)
  const cardText = [
    '📱 ɴᴜᴍʙᴇʀ: +91 98765 43210',
    '📲 ᴅᴇᴠɪᴄᴇ: DEV-88',
    '🟢 ꜱᴛᴀᴛᴜꜱ: ACTIVE',
    '📩 LAST SMS [SWIGGY]: Your Swiggy OTP is 482910',
  ].join('\n');
  const card = parseOtpCardText(cardText);
  assert.equal(card.phone, '9876543210');
  assert.equal(card.code, '482910');
  assert.equal(card.status, 'ACTIVE');

  // Watermark captured BEFORE send_otp -> OTP arriving 100ms later MUST be accepted!
  const beforeSendMs = Date.now();
  const baseline = {
    ids: new Set(['tg:200:1700000000000:']),
    codes: new Set(['111111']),
    ts: beforeSendMs,
    afterMs: beforeSendMs,
    messageId: 200,
  };
  const fastOtpMsg = {
    id: 201,
    date: Math.floor((beforeSendMs + 100) / 1000),
    message: '📱 Number: 9876543219\nOTP: 654321 (SWIGGY)',
  };
  const parsedOtp = parseOtpCardText(fastOtpMsg.message);
  assert.equal(parsedOtp.code, '654321');
  assert.equal(candidateIsNew({
    message: fastOtpMsg,
    parsed: parsedOtp,
    ts: beforeSendMs + 100,
    messageId: 201,
    idKey: `tg:201:${beforeSendMs + 100}:${parsedOtp.signature}`,
  }, baseline), true);

  // Old OTP from baseline must be rejected
  assert.equal(candidateIsNew({
    message: { id: 200 },
    parsed: { code: '111111', smsTimeMs: beforeSendMs - 60_000, signature: '' },
    ts: beforeSendMs - 60_000,
    messageId: 200,
    idKey: 'tg:200:1700000000000:',
  }, baseline), false);
});

// ---------------------------------------------------------------------------
// 5. ToingClient Semaphore Cap + Multi-Key Rotation + Export 3x Retry
// ---------------------------------------------------------------------------
test('ToingClient enforces semaphore cap, rotates keys on 429 & retries export 3x', async () => {
  let active = 0;
  let maxObserved = 0;
  const seenKeys = [];
  let exportAttempts = 0;

  const mockFetch = async (url, opts) => {
    active += 1;
    maxObserved = Math.max(maxObserved, active);
    seenKeys.push(opts.headers['x-user-key']);
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;

    if (url.includes('/export')) {
      exportAttempts += 1;
      if (exportAttempts < 3) {
        return new Response(JSON.stringify({ error: 'temporary lag' }), { status: 502 });
      }
      return new Response(JSON.stringify({
        success: true,
        export: { mobile: '9876543210', name: 'Asha', token: 'tok_999', sid: 's1', tid: 't1', deviceId: 'd1', customerId: 'c1' },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ registered: false }), { status: 200 });
  };

  const client = new ToingClient({
    getBaseUrl: () => 'https://storelex.store/toing_web',
    getAccessKeys: () => ['KEY-A', 'KEY-B'],
    concurrency: 8,
    fetchImpl: mockFetch,
  });

  // Fire 32 concurrent checkMobile calls -> concurrency must NEVER exceed 8
  await Promise.all(Array.from({ length: 32 }, (_, i) => client.checkMobile(`90000000${String(i).padStart(2, '0')}`)));
  assert.ok(maxObserved <= 8, `Expected max concurrency <= 8, got ${maxObserved}`);
  assert.ok(seenKeys.includes('KEY-A') && seenKeys.includes('KEY-B'), 'Expected round-robin across both keys');

  // Export retries transient 502s and succeeds on attempt #3
  const exp = await client.exportAccount('9876543210');
  assert.equal(exp.ok, true);
  assert.equal(exp.fallback, false);
  assert.equal(exp.exportObj.token, 'tok_999');
  assert.equal(exportAttempts, 3);
});

// ---------------------------------------------------------------------------
// 7. Health HTTP Server
// ---------------------------------------------------------------------------
test('Health server serves /health and /metrics JSON', async () => {
  const server = await startHealthServer({
    port: 0,
    getHealthSnapshot: () => ({
      desiredRunning: true,
      totalSlots: 30,
      runningCount: 28,
      readyCount: 27,
      cooldownCount: 1,
      deadCount: 2,
      throughput: { rate1m: 26, rate5m: 24.4, rate15m: 22.1, hitRate5m: 62, totalSessions: 412 },
      delivery: { pending: 2, sent: 410, failed: 0 },
    }),
  });
  try {
    const addr = server.address();
    const res = await fetch(`http://127.0.0.1:${addr.port}/health`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.slots.total, 30);
    assert.equal(json.throughput.rate1m, 26);

    const mRes = await fetch(`http://127.0.0.1:${addr.port}/metrics`);
    assert.equal(mRes.status, 200);
    const mJson = await mRes.json();
    assert.equal(mJson.delivery.sent, 410);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

// ---------------------------------------------------------------------------
// 11. HTML Error Sanitizer, send_otp Block Parser & check_mobile Retry
// ---------------------------------------------------------------------------
test('HTML 502 is sanitized, send_otp block durations parsed & transient check_mobile retries once', async () => {
  // HTML error sanitization (nginx 502 page -> clean 1-line title)
  const html502 = `<html>\n<head><title>502 Bad Gateway</title></head>\n<body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body>\n</html>`;
  assert.equal(sanitizeErrorText(html502), '502 Bad Gateway');

  // Swiggy send_otp block duration parser
  assert.equal(parseSendOtpCooldownMs('Number of login attempts exceeded. Please retry after 2 hours.'), 2 * 60 * 60_000);
  assert.equal(parseSendOtpCooldownMs('Swiggy is blocking OTPs for this number right now. Try again in 5 min.'), 10 * 60_000);
  assert.equal(parseSendOtpCooldownMs('Swiggy is blocking OTPs for this number right now. Try again in 25 min.'), 25 * 60_000);
  assert.equal(parseSendOtpCooldownMs('Too many attempts, temporarily blocked'), 30 * 60_000);
  assert.equal(parseSendOtpCooldownMs('Network connection reset'), 0);

  // checkMobile automatically retries once on HTTP 200 upstream "Expecting value: line 1 column 1"
  let checkCalls = 0;
  const toing = new ToingClient({
    getBaseUrl: () => 'https://storelex.store/toing_web',
    getAccessKeys: () => ['K1'],
    fetchImpl: async () => {
      checkCalls += 1;
      if (checkCalls === 1) {
        return new Response(JSON.stringify({ error: 'Expecting value: line 1 column 1 (char 0)' }), { status: 200 });
      }
      return new Response(JSON.stringify({ registered: false }), { status: 200 });
    },
  });
  const res = await toing.checkMobile('9876543210');
  assert.equal(res.ok, true);
  assert.equal(res.registered, false);
  assert.equal(res.isNew, true);
  assert.equal(checkCalls, 2);
});

// ---------------------------------------------------------------------------
// 16. Cooldown Breakdown, Selective Clear & Skip-Registered-OFF Bypass
// ---------------------------------------------------------------------------
test('getCooldownBreakdown, clearCooldownsByStatus & tryClaimPhone(ignoreAlreadyRegistered) work accurately', () => {
  const dir = makeTmpDir();
  try {
    const db = new ToingDb({
      dbPath: path.join(dir, 'toing.db'),
      dataDir: dir,
      encryptionKey: 'cool-ctrl-key',
      sessionsDir: path.join(dir, 'sessions'),
    });

    db.markNumberUsed('9000000001', { status: 'extracted', cooldownDays: 30, source: 'toing' });
    db.markNumberUsed('9000000002', { status: 'already_registered', cooldownDays: 30, source: 'toing_check' });
    db.markNumberUsed('9000000003', { status: 'seed', cooldownDays: 30, source: 'seed' });
    db.markNumberUsed('9000000004', { status: 'otp_timeout_cool', cooldownMs: 10 * 60_000, source: 'otp_timeout' });
    db.markNumberUsed('9000000005', { status: 'send_otp_blocked', cooldownMs: 2 * 3600_000, source: 'swiggy_block' });

    const bd = db.getCooldownBreakdown();
    assert.equal(bd.extracted, 1);
    assert.equal(bd.already_registered, 1);
    assert.equal(bd.seed, 1);
    assert.equal(bd.otp_timeout_cool, 1);
    assert.equal(bd.send_otp_blocked, 1);
    assert.equal(bd.total, 5);

    // Default tryClaimPhone blocks already_registered with remainingMs > 0
    const blocked = db.tryClaimPhone('9000000002', 1);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'cooldown');
    assert.equal(blocked.status, 'already_registered');
    assert.ok(blocked.remainingMs > 20 * 24 * 3600_000);

    // When Skip Registered is OFF (ignoreAlreadyRegistered=true), already_registered is claimable
    // while extracted/seed remain protected!
    const allowed = db.tryClaimPhone('9000000002', 1, { ignoreAlreadyRegistered: true });
    assert.equal(allowed.ok, true);
    db.releaseClaim('9000000002', 1);

    const stillBlockedExtracted = db.tryClaimPhone('9000000001', 1, { ignoreAlreadyRegistered: true });
    assert.equal(stillBlockedExtracted.ok, false);
    assert.equal(stillBlockedExtracted.status, 'extracted');

    // Selective clear temp (otp_timeout_cool + send_otp_blocked)
    const clearedTemp = db.clearCooldownsByStatus(['otp_timeout_cool', 'send_otp_blocked']);
    assert.equal(clearedTemp, 2);
    const bd2 = db.getCooldownBreakdown();
    assert.equal(bd2.otp_timeout_cool, 0);
    assert.equal(bd2.send_otp_blocked, 0);
    assert.equal(bd2.total, 3);

    // Selective clear seed only
    const clearedSeed = db.clearCooldownsByStatus(['seed']);
    assert.equal(clearedSeed, 1);
    assert.equal(db.getCooldownBreakdown().seed, 0);
    assert.equal(db.getCooldownBreakdown().total, 2);

    // Clear all remaining
    const clearedAll = db.clearCooldownsByStatus('all');
    assert.equal(clearedAll, 2);
    assert.equal(db.getCooldownBreakdown().total, 0);

    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('24. Firebase parsers support both pool schemas, bulk sources and fresh OTP selection', () => {
  const clients = _parseClientsPool({ device1: { mobNo: '+919111111111', online: true, sims: [{ phoneNumber: '9222222222' }] } });
  assert.deepEqual(clients.map((x) => x.phone), ['9111111111', '9222222222']);
  assert.equal(clients[0].deviceId, 'device1');
  assert.equal(clients[0].online, true);
  assert.deepEqual(_parsePool({ first: '9333333333', second: { mobile: '9444444444' } }).map((x) => x.phone), ['9333333333', '9444444444']);
  assert.equal(parseForwarderDateTime('23-10-2026 | 04:48 AM'), Date.UTC(2026, 9, 22, 23, 18));
  const parsed = parseFirebaseSourceBulkInput('https://alpha.firebaseio.com|secret\nbeta.firebasedatabase.app?auth=token\nnot-a-url');
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].auth, 'secret');
  assert.equal(parsed.entries[1].auth, 'token');
  assert.equal(parsed.invalid.length, 1);
  const now = Date.now();
  const cands = [
    { idKey: 'old', code: '111111', ts: now, body: 'Swiggy' },
    { idKey: 'other', code: '222222', ts: now, body: 'Other service' },
    { idKey: 'new', code: '333333', ts: now - 1, body: 'Swiggy OTP' },
  ];
  const exclude = { ids: new Set(['old']), codes: new Set(['111111']), rejectedCodes: new Set() };
  assert.equal(pickBestFirebaseOtpCandidate(cands, exclude, now - 1000, now + 10000, now).code, '333333');
  exclude.rejectedCodes.add('333333');
  assert.equal(pickBestFirebaseOtpCandidate(cands, exclude, now - 1000, now + 10000, now), null);
  assert.equal(pickBestFirebaseOtpCandidate(cands, exclude, now - 1000, now - 1, now).code, '222222');
});

test('25. Firebase source seeding, encrypted auth, ranking, quarantine and deletion persist', () => {
  const dir = makeTmpDir();
  try {
    const db = new ToingDb({ dbPath: path.join(dir, 'db.sqlite'), dataDir: dir, encryptionKey: 'firebase-source-test-key' });
    assert.equal(BUILTIN_FIREBASE_SOURCE_URLS.length, 965);
    assert.equal(db.seedFirebaseSources().total, 965);
    // Ranked list: sabse zyada online devices wala DB primary + sabse pehle.
    assert.equal(db.listFirebaseSources()[0].url, 'https://tata-1d605-default-rtdb.firebaseio.com');
    const deadUrls = ['https://hospital-17-default-rtdb.firebaseio.com', 'https://b.firebaseio.com', 'https://n-ka-land-default-rtdb.firebaseio.com', 'https://8c69-default-rtdb.firebaseio.com', 'https://-default-rtdb.firebaseio.com'];
    assert.ok(BUILTIN_FIREBASE_SOURCE_URLS.every((u) => !deadUrls.includes(u.toLowerCase())), 'dead URLs seed list me nahi');
    const added = db.addFirebaseSourcesBulk('https://custom-source.firebaseio.com|secret-auth', { setFirstAsPrimary: true });
    assert.equal(added.added.length, 1);
    const id = added.added[0].id;
    assert.equal(db.getFirebaseSource(id).auth, 'secret-auth');
    const stored = db.db.prepare('SELECT auth_enc FROM firebase_sources WHERE id = ?').get(id);
    assert.ok(stored.auth_enc.startsWith('enc:v1:'));
    assert.ok(!stored.auth_enc.includes('secret-auth'));
    assert.equal(db.listFirebaseSources()[0].id, id);
    const now = Date.now();
    const other = db.listFirebaseSources()[1];
    db.recordFirebaseSourceResult(other.id, { ok: true, now });
    db.recordFirebaseSourceResult(id, { ok: false, now });
    db.recordFirebaseSourceResult(id, { ok: false, now: now + 1 });
    assert.equal(db.getFirebaseSource(id).quarantinedUntil, now + 1 + 30 * 60_000);
    const ranked = db.listFirebaseRunSources(now + 2);
    assert.equal(ranked[0].id, other.id);
    assert.equal(ranked.at(-1).id, id);
    assert.equal(db.setPrimaryFirebaseSource(other.id).ok, true);
    assert.equal(db.removeFirebaseSource(other.id).ok, true);
    db.seedFirebaseSources({ seedVersion: 5 });
    assert.equal(db.listFirebaseSources().some((s) => s.url === other.url), false);
    db.removeAllFirebaseSources();
    db.seedFirebaseSources({ seedVersion: 6 });
    assert.equal(db.listFirebaseSources().length, 0);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('25b. Naya seed version purani built-in list ERASE karta hai, custom sources safe rehte hain', () => {
  const dir = makeTmpDir();
  try {
    const db = new ToingDb({ dbPath: path.join(dir, 'db.sqlite'), dataDir: dir, encryptionKey: 'firebase-erase-test-key' });
    const oldList = ['https://old-a.firebaseio.com', 'https://old-b.firebaseio.com'];
    assert.equal(db.seedFirebaseSources({ builtinUrls: oldList, defaultUrl: '' }).total, 2);
    assert.equal(db.addFirebaseSourcesBulk('https://my-own.firebaseio.com').added.length, 1);
    assert.equal(db.listFirebaseSources().length, 3);

    const res = db.seedFirebaseSources({ builtinUrls: ['https://new-a.firebaseio.com'], defaultUrl: '', seedVersion: 9 });
    assert.equal(res.removedBuiltin, 2);
    const urls = db.listFirebaseSources().map((s) => s.url);
    assert.deepEqual(urls.sort(), ['https://my-own.firebaseio.com', 'https://new-a.firebaseio.com']);
    // Purani built-in URLs dobara seed par wapas nahi aati.
    db.seedFirebaseSources({ builtinUrls: oldList, defaultUrl: '', seedVersion: 9 });
    assert.equal(db.listFirebaseSources().length, 2);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('26. Naya OTP engine: stream se OTP match hota hai aur JSON banta hai', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-26-'));
  const db = new ToingDb({ dbPath: path.join(dir, 'db.sqlite'), dataDir: dir, encryptionKey: 'k26' });
  try {
    const phones = ['9711111111', '9722222222'];
    const client = {
      async checkMobile() { return { ok: true, registered: false }; },
      async sendOtp() { return { ok: true, sid: 's', tid: 't', deviceId: 'devA' }; },
      async verifyOtp({ otp }) { return otp === '654321' ? { ok: true } : { ok: false, reason: 'bad' }; },
      async exportAccount(mobile) {
        return { ok: true, exportObj: { mobile, token: 'tk', sid: 's', tid: 't', deviceId: 'd', customerId: 'c' } };
      },
    };

    let engine = null;
    client.sendOtp = async (phone) => {
      setTimeout(() => {
        engine.hub._handleEvent({ id: 's1', name: 'panel-1' }, {
          data: { path: '/', data: { devA: { m1: { body: `OTP 654321 for ${phone}`, timestamp: Date.now() } } } },
        });
      }, 10).unref?.();
      return { ok: true, sid: 's', tid: 't', deviceId: 'devA' };
    };

    engine = new OtpEngine({
      db, toingClient: client,
      logger: { info() {}, warn() {} },
      getRuntimeConfig: () => ({
        engineSendWorkers: 2, engineVerifyWorkers: 1, engineStockTarget: 10,
        engineScanParallel: 2, engineOtpWaitMs: 8_000, engineScanMs: 2_000, deliveryChatId: '1',
      }),
      listPoolNumbers: async () => phones.map((phone) => ({ phone, deviceId: 'devA' })),
      fetchImpl: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      shouldAbort: () => !engine.running,
    });
    engine.db.listFirebaseRunSources = () => ([
      { id: 's1', name: 'panel-1', url: 'https://p1.firebaseio.com', okCount: 3 },
    ]);

    try {
      await engine.start();
      const deadline = Date.now() + 15_000;
      while (engine.stats.exported < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      await engine.stop({ gracefulMs: 1_500 });
    }

    assert.equal(engine.stats.exported, 2, 'dono numbers ka JSON bana');
    assert.equal(engine.stats.otpTimeouts, 0, 'ek bhi OTP timeout nahi');
    assert.ok(engine.stats.otp >= 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('27. Engine: dead panel quarantine hota hai aur numbers send nahi hote', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-27-'));
  const db = new ToingDb({ dbPath: path.join(dir, 'db.sqlite'), dataDir: dir, encryptionKey: 'k27' });
  try {
    let sends = 0;
    const client = {
      async checkMobile() { return { ok: true, registered: false }; },
      async sendOtp() { sends += 1; return { ok: true, sid: 's', tid: 't', deviceId: 'd' }; },
      async verifyOtp() { return { ok: true }; },
      async exportAccount(m) { return { ok: true, exportObj: { mobile: m, token: 't' } }; },
    };

    let engine = null;
    engine = new OtpEngine({
      db, toingClient: client,
      logger: { info() {}, warn() {} },
      getRuntimeConfig: () => ({
        engineSendWorkers: 2, engineVerifyWorkers: 1, engineStockTarget: 10,
        engineScanParallel: 2, engineOtpWaitMs: 3_000, engineScanMs: 2_000, deliveryChatId: '1',
      }),
      listPoolNumbers: async () => { throw new Error('Firebase 423 (GET numbers) {"error":"deactivated"}'); },
      fetchImpl: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      shouldAbort: () => !engine.running,
    });
    engine.db.listFirebaseRunSources = () => ([
      { id: 'dead1', name: 'dead-panel', url: 'https://d.firebaseio.com' },
    ]);

    try {
      await engine.start();
      const deadline = Date.now() + 8_000;
      while (engine.deadPanels.size === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      await engine.stop({ gracefulMs: 1_000 });
    }

    assert.equal(sends, 0, 'dead panel par ek bhi number send nahi hua');
    assert.ok(engine.deadPanels.size >= 1, 'dead panel quarantine hua');
    assert.match(String([...engine.deadPanels.values()][0].error), /423|deactiv/i);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('28. Engine: already-registered number login mode me JSON banata hai', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-28-'));
  const db = new ToingDb({ dbPath: path.join(dir, 'db.sqlite'), dataDir: dir, encryptionKey: 'k28' });
  try {
    let verifyIsNew = null;
    const client = {
      async checkMobile() { return { ok: true, registered: true }; },
      async sendOtp() { return { ok: true, sid: 's', tid: 't', deviceId: 'devA' }; },
      async verifyOtp({ isNew }) { verifyIsNew = isNew; return { ok: true }; },
      async exportAccount(m) { return { ok: true, exportObj: { mobile: m, token: 't' } }; },
    };

    let engine = null;
    client.sendOtp = async (p) => {
      setTimeout(() => {
        engine.hub._handleEvent({ id: 's1', name: 'p' }, {
          data: { path: '/', data: { devA: { m1: { body: `OTP 777888 for ${p}` } } } },
        });
      }, 10).unref?.();
      return { ok: true, sid: 's', tid: 't', deviceId: 'devA' };
    };

    engine = new OtpEngine({
      db, toingClient: client,
      logger: { info() {}, warn() {} },
      getRuntimeConfig: () => ({
        engineSendWorkers: 1, engineVerifyWorkers: 1, engineStockTarget: 5,
        engineScanParallel: 1, engineOtpWaitMs: 8_000, engineScanMs: 2_000, deliveryChatId: '1',
      }),
      listPoolNumbers: async () => [{ phone: '9733333333', deviceId: 'devA' }],
      fetchImpl: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      shouldAbort: () => !engine.running,
    });
    engine.db.listFirebaseRunSources = () => ([{ id: 's1', name: 'p', url: 'https://p.firebaseio.com' }]);

    try {
      await engine.start();
      const deadline = Date.now() + 15_000;
      while (engine.stats.exported < 1 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      await engine.stop({ gracefulMs: 1_500 });
    }

    assert.equal(engine.stats.exported, 1, 'registered number ka JSON bana (skip nahi)');
    assert.equal(verifyIsNew, false, 'login mode: is_new=false');
    assert.equal(engine.stats.login, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── Harvest ke dauran worker "NEW NUMBER" tap karta tha (production bug) ───
// Harvest apne aap us slot ka Telegram session use karta hai. Worker usi client
// par chalta rehta tha, isliye wo chupke se NEW NUMBER dabata rehta tha aur
// harvest ka panel badal jata tha.

