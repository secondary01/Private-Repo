// OTP provider — mocked Firebase (global fetch). Koi asli OTP nahi.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSixDigitCode,
  fetchOtpCandidates,
  snapshotSeenOtpState,
  waitForOtpCode,
  makeOtpProvider,
} from '../src/firebase-otp.js';

const SRC = {
  id: 'src_a', url: 'https://db-a-default-rtdb.firebaseio.com', auth: '',
  clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp',
};

const realFetch = globalThis.fetch;
function installMockFetch(handler) {
  globalThis.fetch = async (url) => {
    const data = handler(String(url));
    if (data instanceof Error) throw data;
    if (data && typeof data === 'object' && 'status' in data) {
      return { ok: false, status: data.status, text: async () => data.body || '', json: async () => ({ error: data.body || 'error' }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data };
  };
}
test.after(() => { globalThis.fetch = realFetch; });

test('extractSixDigitCode', () => {
  assert.equal(extractSixDigitCode('Your OTP is 482916. Valid for 10 min.'), '482916');
  assert.equal(extractSixDigitCode('Your Gold Drop code is 739201.'), '739201');
  assert.equal(extractSixDigitCode('no code here'), '');
  assert.equal(extractSixDigitCode('12345'), '');
  assert.equal(extractSixDigitCode('1234567'), '');
});

test('fetchOtpCandidates — device messages node se code', async () => {
  installMockFetch((url) => {
    if (url.includes('/messages/dev9.json')) {
      return {
        msg1: { body: 'Your Gold Drop OTP is 482916.', sender: 'GOLDRP', dateTime: '05-12-2026 | 11:30 AM' },
        msg2: { body: 'Bank alert: Rs 100 debited', sender: 'HDFCBK', dateTime: '05-12-2026 | 11:00 AM' },
      };
    }
    return null;
  });
  // deviceIds seed karo: pool index ke bina deviceIds nahi milenge — isliye
  // deviceIds explicit do.
  const cands = await fetchOtpCandidates('9876543210', SRC, { deviceIds: ['dev9'] });
  assert.equal(cands.length, 1);
  assert.equal(cands[0].code, '482916');
  assert.equal(cands[0].via, 'device');
});

test('watermark — purana code dobara accept nahi hota', async () => {
  let round = 0;
  installMockFetch((url) => {
    if (url.includes('/messages/dev9.json')) {
      round += 1;
      if (round === 1) {
        return { msg1: { body: 'OTP 111111 old', sender: 'GOLDRP', dateTime: '05-12-2026 | 11:00 AM' } };
      }
      return {
        msg1: { body: 'OTP 111111 old', sender: 'GOLDRP', dateTime: '05-12-2026 | 11:00 AM' },
        msg2: { body: 'OTP 222222 new', sender: 'GOLDRP', dateTime: '05-12-2026 | 11:35 AM' },
      };
    }
    return null;
  });
  const baseline = await snapshotSeenOtpState('9876543210', SRC, { deviceIds: ['dev9'] });
  assert.ok(baseline.codes.has('111111'));
  const res = await waitForOtpCode('9876543210', SRC, {
    baseline, timeoutMs: 5_000, pollMs: 100, deviceIds: ['dev9'],
  });
  assert.equal(res.code, '222222', 'sirf naya code milna chahiye');
});

test('waitForOtpCode — Swiggy sender ka code nahi leta', async () => {
  installMockFetch((url) => {
    if (url.includes('/messages/dev9.json')) {
      return {
        msg1: { body: 'Swiggy login OTP 999999', sender: 'SWGTNS', dateTime: '05-12-2026 | 11:36 AM' },
      };
    }
    return null;
  });
  const res = await waitForOtpCode('9876543210', SRC, {
    timeoutMs: 800, pollMs: 100, deviceIds: ['dev9'],
  });
  assert.equal(res.code, '', 'Swiggy OTP Gold Drop claim me nahi jana chahiye');
});

test('waitForOtpCode — timeout par khali code, error nahi', async () => {
  installMockFetch(() => null);
  const res = await waitForOtpCode('9876543210', SRC, {
    timeoutMs: 500, pollMs: 100, deviceIds: ['dev9'],
  });
  assert.equal(res.code, '');
});

test('makeOtpProvider — watermark ke saath code deta hai', async () => {
  installMockFetch((url) => {
    if (url.includes('/messages/dev9.json')) {
      return { msg1: { body: 'Gold Drop code 654321', sender: 'GOLDRP', dateTime: '05-12-2026 | 11:40 AM' } };
    }
    return null;
  });
  const provider = makeOtpProvider('9876543210', SRC, { timeoutMs: 3_000, pollMs: 100, deviceIds: ['dev9'] });
  const res = await provider({ watermark: { ids: new Set(), codes: new Set() } });
  assert.equal(res.code, '654321');
});
