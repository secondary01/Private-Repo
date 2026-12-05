// Pro-X Firebase connect (numbers.py port) — mocked fetch + generated test key.
// Koi asli key/number/OTP nahi — sab synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getProxConfig, getProxStatus, signJwtForServiceAccount,
  getProxAccessToken, clearProxTokenCache, proxGet,
  parseProxPool, listProxPoolNumbers, proxRunSource, fetchProxOtpCandidates,
} from '../src/firebase-prox.js';
import { loadStore, getStore, saveStore } from '../src/store.js';
import { createPoolCursor, getNextNumber } from '../src/firebase-pool.js';
import { waitForOtpCode } from '../src/firebase-otp.js';

// Test service account — fresh keypair, kabhi asli key nahi.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' });
const SA = {
  type: 'service_account',
  project_id: 'test-proj',
  private_key_id: 'testkey1',
  private_key: PRIVATE_PEM,
  client_email: 'test@test-proj.iam.gserviceaccount.com',
};
const ENV = {
  FIREBASE_DB_URL: 'https://prox-test-default-rtdb.firebaseio.com',
  FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(SA),
  NUMBERS_FIREBASE_NODE: 'prox_numbers',
};

const realFetch = globalThis.fetch;
function installMockFetch(handler) {
  globalThis.fetch = async (url, opts) => {
    const data = handler(String(url), opts);
    if (data instanceof Error) throw data;
    // NOTE: Pro-X node entries khud `status: 'new'` rakhte hain — sirf
    // numeric status ko error response samjho.
    if (data && typeof data === 'object' && typeof data.status === 'number') {
      return { ok: false, status: data.status, text: async () => data.body || '', json: async () => ({ error: data.body || 'error' }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data };
  };
}
test.after(() => {
  globalThis.fetch = realFetch;
  delete process.env.FIREBASE_DB_URL;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.NUMBERS_FIREBASE_NODE;
  clearProxTokenCache();
});

test('getProxConfig — valid env, node default + sanitize', () => {
  const cfg = getProxConfig({ ...ENV, NUMBERS_FIREBASE_NODE: '' });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.host, 'prox-test-default-rtdb.firebaseio.com');
  assert.equal(cfg.node, 'prox_numbers');
  assert.equal(cfg.serviceAccount.client_email, SA.client_email);
  const cfg2 = getProxConfig({ ...ENV, NUMBERS_FIREBASE_NODE: 'my node!/' });
  assert.equal(cfg2.node, 'mynode');
  assert.deepEqual(getProxStatus({ ...ENV }), { configured: true, host: 'prox-test-default-rtdb.firebaseio.com', node: 'prox_numbers' });
});

test('getProxConfig — missing/bad env → not configured (kabhi throw nahi)', () => {
  assert.equal(getProxConfig({}).configured, false);
  assert.equal(getProxConfig({ FIREBASE_DB_URL: ENV.FIREBASE_DB_URL }).configured, false);
  assert.equal(getProxConfig({ ...ENV, FIREBASE_SERVICE_ACCOUNT_JSON: 'not-json' }).configured, false);
  assert.equal(getProxConfig({ ...ENV, FIREBASE_DB_URL: 'https://example.com' }).configured, false);
  assert.equal(getProxConfig({ ...ENV, FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'x' }) }).configured, false);
});

test('signJwtForServiceAccount — RS256 signature verify hoti hai, claims sahi', () => {
  const nowSec = 1780000000;
  const jwt = signJwtForServiceAccount(SA, nowSec);
  const [h, c, sig] = jwt.split('.');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString());
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  assert.equal(header.kid, 'testkey1');
  assert.equal(claims.iss, SA.client_email);
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.iat, nowSec);
  assert.equal(claims.exp, nowSec + 3600);
  assert.ok(claims.scope.includes('firebase.database'));
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${h}.${c}`);
  assert.equal(verifier.verify(PUBLIC_PEM, sig, 'base64url'), true, 'signature public key se verify honi chahiye');
});

test('getProxAccessToken — cache reuse, expiry par refresh, endpoint error', async () => {
  let calls = 0;
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      calls += 1;
      return { access_token: `tok${calls}`, expires_in: 3600 };
    }
    return null;
  });
  const cfg = getProxConfig({ ...ENV });
  clearProxTokenCache();
  assert.equal(await getProxAccessToken(cfg), 'tok1');
  assert.equal(await getProxAccessToken(cfg), 'tok1', 'cache se dobara — endpoint dobara nahi');
  assert.equal(calls, 1);
  // Expiry: cache ko purana banao.
  clearProxTokenCache();
  assert.equal(await getProxAccessToken(cfg), 'tok2');
  assert.equal(calls, 2);
  // Endpoint error → saaf error, fake token nahi.
  installMockFetch(() => ({ status: 400, body: 'invalid_grant' }));
  clearProxTokenCache();
  await assert.rejects(getProxAccessToken(cfg), /rejected by Google OAuth2/);
});

test('proxGet — 401 par token refresh + ek retry, phir bhi 401 to error', async () => {
  let tokenCalls = 0;
  let nodeCalls = 0;
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      tokenCalls += 1;
      return { access_token: `tok${tokenCalls}`, expires_in: 3600 };
    }
    if (url.includes('/prox_numbers.json')) {
      nodeCalls += 1;
      if (nodeCalls === 1) return { status: 401, body: 'Unauthorized' };
      return { '9876543210': { number: '9876543210', status: 'new' } };
    }
    return null;
  });
  const cfg = getProxConfig({ ...ENV });
  clearProxTokenCache();
  const data = await proxGet(cfg, 'prox_numbers');
  assert.deepEqual(data, { '9876543210': { number: '9876543210', status: 'new' } });
  assert.equal(tokenCalls, 2, '401 ke baad naya token');
  assert.equal(nodeCalls, 2, 'ek retry');
  // Lagatar 401 → error.
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { access_token: 'tokX', expires_in: 3600 };
    return { status: 401, body: 'Unauthorized' };
  });
  clearProxTokenCache();
  await assert.rejects(proxGet(cfg, 'prox_numbers'), /Firebase 401/);
  // 423 → saaf error (cursor agla source try karega).
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { access_token: 'tokX', expires_in: 3600 };
    return { status: 423, body: 'database has been deactivated' };
  });
  clearProxTokenCache();
  await assert.rejects(proxGet(cfg, 'prox_numbers'), /Firebase 423/);
});

test('parseProxPool — new/active aate hain, used/invalid skip, no phone values in diag', () => {
  const raw = {
    '9876543210': { number: '9876543210', status: 'new', added_at: '2026-12-01T00:00:00Z', last_otp: '', last_otp_at: '' },
    '9876543211': { number: '+919876543211', status: 'active' },
    '9876543212': { number: '9876543212', status: 'used' },
    '9876543213': { number: '12345', status: 'new' },
    badkey: 'not-an-object',
    '9876543214': { status: 'new' },
  };
  const { pool, diag } = parseProxPool(raw);
  assert.deepEqual(pool.map((p) => p.phone).sort(), ['9876543210', '9876543211', '9876543214']);
  assert.equal(diag.entries, 6);
  assert.equal(diag.parsed, 3);
  assert.equal(diag.skippedUsed, 1);
  assert.equal(diag.skippedInvalid, 2);
  const diagText = JSON.stringify(diag);
  assert.ok(!/9876543210/.test(diagText), 'diag me phone value nahi honi chahiye');
});

test('fetchProxOtpCandidates — node last_otp se code, idKey me timestamp', async () => {
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { access_token: 'tok1', expires_in: 3600 };
    if (url.includes('/prox_numbers/9876543210.json')) {
      return { number: '9876543210', status: 'new', last_otp: '482916', last_otp_at: '2026-12-05T06:30:00.000Z', last_otp_sender: 'GOLDRP' };
    }
    if (url.includes('/prox_numbers/9876543211.json')) {
      return { number: '9876543211', status: 'new', last_otp: '', last_otp_at: '' };
    }
    if (url.includes('/prox_numbers/9876543212.json')) {
      return { number: '9876543212', status: 'new', last_otp: '12345', last_otp_at: '' };
    }
    return null;
  });
  const env = { ...ENV };
  clearProxTokenCache();
  const cands = await fetchProxOtpCandidates('9876543210', { env });
  assert.equal(cands.length, 1);
  assert.equal(cands[0].code, '482916');
  assert.equal(cands[0].via, 'prox');
  assert.equal(cands[0].meta, 'GOLDRP');
  assert.ok(cands[0].idKey.startsWith('prox:9876543210:'), 'idKey me phone + timestamp');
  assert.ok(cands[0].idKey.includes(String(Date.parse('2026-12-05T06:30:00.000Z'))));
  assert.deepEqual(await fetchProxOtpCandidates('9876543211', { env }), [], 'khali last_otp → koi candidate nahi');
  assert.deepEqual(await fetchProxOtpCandidates('9876543212', { env }), [], 'galat code → koi candidate nahi');
  assert.deepEqual(await fetchProxOtpCandidates('9876543210', { env: {} }), [], 'env nahi → inactive, khali');
});

// ---- cursor integration: Pro-X pehle, phir URL pool ----
const dir = mkdtempSync(join(tmpdir(), 'gd-prox-'));
loadStore(dir);
{
  const s = getStore();
  s.sources = [
    { id: 'src_a', name: 'db-a', url: 'https://db-a-default-rtdb.firebaseio.com', auth: '', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' },
  ];
  s.activeId = 'src_a';
  s.seedVersion = 99;
  saveStore();
}

test('cursor — Pro-X source sabse pehle, node khali ho to URL pool', async () => {
  Object.assign(process.env, ENV);
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { access_token: 'tok1', expires_in: 3600 };
    if (url.includes('prox-test-default-rtdb.firebaseio.com/prox_numbers.json')) {
      return { '9876500001': { number: '9876500001', status: 'new' } };
    }
    if (url.includes('db-a-default-rtdb.firebaseio.com/clients.json')) return { dev1: { mobNo: '9876500002' } };
    return null;
  });
  clearProxTokenCache();
  const cursor = createPoolCursor(null);
  assert.equal(cursor.sources[0].id, 'prox', 'Pro-X pehle');
  assert.equal(cursor.sources[1].id, 'src_a');
  const r = await getNextNumber({ excludePhones: [], poolCursor: cursor });
  assert.equal(r.phone, '9876500001');
  assert.equal(r.source.id, 'prox');
  // Pro-X node khali → URL pool se number.
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { access_token: 'tok1', expires_in: 3600 };
    if (url.includes('prox-test-default-rtdb.firebaseio.com/prox_numbers.json')) return {};
    if (url.includes('db-a-default-rtdb.firebaseio.com/clients.json')) return { dev1: { mobNo: '9876500002' } };
    return null;
  });
  clearProxTokenCache();
  const cursor2 = createPoolCursor(null);
  const r2 = await getNextNumber({ excludePhones: [], poolCursor: cursor2 });
  assert.equal(r2.phone, '9876500002');
  assert.equal(r2.source.id, 'src_a');
  delete process.env.FIREBASE_DB_URL;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.NUMBERS_FIREBASE_NODE;
});

test('waitForOtpCode — Pro-X last_otp, watermark purana code rokta hai', async () => {
  Object.assign(process.env, ENV);
  let round = 0;
  installMockFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { access_token: 'tok1', expires_in: 3600 };
    if (url.includes('/prox_numbers/9876543210.json')) {
      round += 1;
      if (round === 1) {
        return { number: '9876543210', status: 'new', last_otp: '111111', last_otp_at: '2026-12-05T06:00:00.000Z', last_otp_sender: 'GOLDRP' };
      }
      return { number: '9876543210', status: 'new', last_otp: '222222', last_otp_at: '2026-12-05T06:35:00.000Z', last_otp_sender: 'GOLDRP' };
    }
    return null;
  });
  clearProxTokenCache();
  const src = proxRunSource();
  const { snapshotSeenOtpState } = await import('../src/firebase-otp.js');
  const baseline = await snapshotSeenOtpState('9876543210', src);
  assert.ok(baseline.codes.has('111111'));
  const res = await waitForOtpCode('9876543210', src, { baseline, timeoutMs: 5_000, pollMs: 100 });
  assert.equal(res.code, '222222', 'sirf naya OTP milna chahiye');
  delete process.env.FIREBASE_DB_URL;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.NUMBERS_FIREBASE_NODE;
});
