// Pool cursor iteration — mocked Firebase (global fetch).
// Koi asli number nahi — synthetic data. Diagnostics me phone value
// kabhi nahi aani chahiye.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore } from '../src/store.js';
import { createPoolCursor, getNextNumber, listPoolNumbers, parseClientsPool, getLastClientsParseDiagnostics } from '../src/firebase-pool.js';
import { recordSourceResult, listQuarantinedSources } from '../src/firebase-sources.js';

const dir = mkdtempSync(join(tmpdir(), 'gd-pool-'));
loadStore(dir);
// Seed list ko test me override karo — chhota deterministic pool.
import { getStore, saveStore } from '../src/store.js';
{
  const s = getStore();
  s.sources = [
    { id: 'src_a', name: 'db-a', url: 'https://db-a-default-rtdb.firebaseio.com', auth: '', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' },
    { id: 'src_b', name: 'db-b', url: 'https://db-b-default-rtdb.firebaseio.com', auth: '', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' },
    { id: 'src_c', name: 'db-c', url: 'https://db-c-default-rtdb.firebaseio.com', auth: '', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' },
  ];
  s.activeId = 'src_a';
  s.seedVersion = 99;
  saveStore();
}

const realFetch = globalThis.fetch;
function installMockFetch(routes) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    for (const [match, data] of routes) {
      if (u.includes(match)) {
        if (data instanceof Error) throw data;
        if (data && typeof data === 'object' && 'status' in data) {
          return { ok: false, status: data.status, text: async () => data.body || '', json: async () => ({ error: data.body || 'error' }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data };
      }
    }
    return { ok: true, status: 200, text: async () => 'null', json: async () => null };
  };
}
test.after(() => { globalThis.fetch = realFetch; });

test('parseClientsPool — mobNo + sims + diagnostics (no phone values)', () => {
  const raw = {
    dev1: { mobNo: '9876543210', modelName: 'Pixel', status: true, joined: '2026-01-01' },
    dev2: { sims: [{ phoneNumber: '+919876543211' }, { phoneNumber: '9876543212' }], mobile: '9876543213' },
    dev3: { modelName: 'NoPhoneHere' },
    dev4: 'not-an-object',
    dev5: { mobNo: '12345', weirdPhoneField: '9876543219' },
  };
  const pool = parseClientsPool(raw);
  assert.deepEqual(pool.map((p) => p.phone).sort(), ['9876543210', '9876543211', '9876543212', '9876543213']);
  const diag = getLastClientsParseDiagnostics();
  assert.equal(diag.devices, 4, 'devices = sirf object entries (string entry reject hoti hai)');
  assert.equal(diag.parsed, 4);
  assert.equal(diag.rejectReasons.noPhoneField, 1);
  assert.equal(diag.rejectReasons.nonObjectEntry, 1);
  assert.ok(diag.unreadPhoneFields.includes('weirdPhoneField'));
  // Diagnostics string me koi phone value nahi honi chahiye.
  const diagText = JSON.stringify(diag);
  assert.ok(!/9876543210/.test(diagText), 'diag me phone value nahi honi chahiye');
  assert.ok(!/9876543219/.test(diagText));
});

test('cursor — pehla source khali, doosre se number; cursor wahin rukta hai', async () => {
  installMockFetch([
    ['db-a-default-rtdb.firebaseio.com/clients.json', { dev1: { modelName: 'Empty' } }],
    ['db-a-default-rtdb.firebaseio.com/numbers.json', null],
    ['db-b-default-rtdb.firebaseio.com/clients.json', { dev9: { mobNo: '9876500001', status: true }, dev10: { mobNo: '9876500002', status: true } }],
    ['db-c-default-rtdb.firebaseio.com/clients.json', { dev8: { mobNo: '9876500003' } }],
  ]);
  const cursor = createPoolCursor(null);
  assert.equal(cursor.sources[0].id, 'src_a', 'first-try pehle');
  const r = await getNextNumber({ excludePhones: [], poolCursor: cursor });
  assert.equal(r.phone, '9876500001');
  assert.equal(r.source.id, 'src_b');
  assert.equal(cursor.index, 1, 'cursor yielding source par ruka');
  // Agla number usi source se aana chahiye (cursor aage nahi badha).
  const r2 = await getNextNumber({ excludePhones: ['9876500001'], poolCursor: cursor });
  assert.equal(r2.phone, '9876500002');
  assert.equal(r2.source.id, 'src_b');
});

test('cursor — just-added source SABSE PEHLE try hota hai', async () => {
  installMockFetch([
    ['db-a-default-rtdb.firebaseio.com/clients.json', { dev1: { mobNo: '9876500010' } }],
    ['db-c-default-rtdb.firebaseio.com/clients.json', { dev8: { mobNo: '9876500011' } }],
  ]);
  const cursor = createPoolCursor(null, { firstIds: ['src_c'] });
  assert.equal(cursor.sources[0].id, 'src_c', 'just-added pehle');
  const r = await getNextNumber({ excludePhones: [], poolCursor: cursor });
  assert.equal(r.phone, '9876500011');
  assert.equal(r.source.id, 'src_c');
});

test('cursor — saare sources khali to saaf error (silent fail nahi)', async () => {
  installMockFetch([
    ['clients.json', { dev1: { modelName: 'NoPhone' } }],
    ['numbers.json', null],
  ]);
  const cursor = createPoolCursor(null);
  await assert.rejects(
    getNextNumber({ excludePhones: [], poolCursor: cursor }),
    /koi fresh number nahi mila/,
  );
});

test('cursor — deactivated DB (423) skip karke agla try karta hai', async () => {
  installMockFetch([
    ['db-a-default-rtdb.firebaseio.com/clients.json', { status: 423, body: 'database has been deactivated' }],
    ['db-a-default-rtdb.firebaseio.com/numbers.json', { status: 423, body: 'database has been deactivated' }],
    ['db-b-default-rtdb.firebaseio.com/clients.json', { dev9: { mobNo: '9876500020' } }],
  ]);
  const cursor = createPoolCursor(null);
  const r = await getNextNumber({ excludePhones: [], poolCursor: cursor });
  assert.equal(r.phone, '9876500020');
  assert.equal(r.source.id, 'src_b');
});

test('listPoolNumbers — khali-but-loaded source healthy, quarantine nahi hota', async () => {
  // BUG: pehle load safal + pool khali ho to bhi source fail gina jata
  // tha (ok = pool.length > 0) → 2 khali load = 30-min quarantine →
  // run list chhoti ho jati thi, "number fetch nahi ho raha" dikhta tha.
  // Health reset — pehle wale tests (423 test) se state na chale.
  recordSourceResult('src_a', { ok: true });
  recordSourceResult('src_b', { ok: true });
  installMockFetch([
    ['db-a-default-rtdb.firebaseio.com/clients.json', {}],
    ['db-a-default-rtdb.firebaseio.com/numbers.json', null],
    ['db-b-default-rtdb.firebaseio.com/clients.json', { status: 423, body: 'database has been deactivated' }],
    ['db-b-default-rtdb.firebaseio.com/numbers.json', { status: 423, body: 'database has been deactivated' }],
  ]);
  const srcA = { id: 'src_a', url: 'https://db-a-default-rtdb.firebaseio.com', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' };
  const srcB = { id: 'src_b', url: 'https://db-b-default-rtdb.firebaseio.com', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' };
  // Do khali load — pehle wale code me isse quarantine lag jata.
  assert.deepEqual(await listPoolNumbers(srcA), []);
  assert.deepEqual(await listPoolNumbers(srcA), []);
  const healthA = getStore().health['src_a'];
  assert.ok(healthA && healthA.lastOkAt > 0, 'khali-but-loaded source ki lastOkAt set honi chahiye');
  assert.equal(healthA.quarantinedUntil, 0, 'khali source quarantine nahi honi chahiye');
  assert.ok(!listQuarantinedSources().some((s) => s.id === 'src_a'), 'src_a quarantine list me nahi');
  // Control: asal 423 fail ab bhi quarantine karta hai.
  await assert.rejects(listPoolNumbers(srcB), /423/);
  await assert.rejects(listPoolNumbers(srcB), /423/);
  assert.ok(listQuarantinedSources().some((s) => s.id === 'src_b' && s.deactivated === true), '423 source quarantine hona chahiye');
});

test('listPoolNumbers — legacy numbers node fallback', async () => {
  installMockFetch([
    ['db-a-default-rtdb.firebaseio.com/clients.json', { dev1: { modelName: 'NoPhone' } }],
    ['db-a-default-rtdb.firebaseio.com/numbers.json', ['+919876500030', { phone: '9876500031', status: 'fresh' }]],
  ]);
  const pool = await listPoolNumbers({ id: 'src_a', url: 'https://db-a-default-rtdb.firebaseio.com', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' });
  assert.deepEqual(pool.map((p) => p.phone).sort(), ['9876500030', '9876500031']);
});
