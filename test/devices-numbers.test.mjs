// Devices view + All Numbers list + chat-paste/TXT add — mocked Firebase.
// Koi asli number/device nahi — sab synthetic. Phone values sirf UI card
// text me aati hain (owner ko dikhane ke liye); diagnostics/logs me kabhi nahi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore, getStore, saveStore, markPhoneUsed } from '../src/store.js';
import { parseDevices, listSourceDevices, listAllNumbers } from '../src/firebase-pool.js';
import { textHasFirebaseUrls } from '../src/firebase-sources.js';
import { devicesCard, numbersCard } from '../src/ui.js';

const dir = mkdtempSync(join(tmpdir(), 'gd-dev-'));
loadStore(dir);
{
  const s = getStore();
  s.sources = [
    { id: 'src_a', name: 'db-a', url: 'https://db-a-default-rtdb.firebaseio.com', auth: '', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' },
    { id: 'src_b', name: 'db-b', url: 'https://db-b-default-rtdb.firebaseio.com', auth: '', clientsPath: 'clients', messagesPath: 'messages', numbersPath: '', smsPath: 'sms', otpPath: 'otp' },
  ];
  s.activeId = 'src_a';
  s.seedVersion = 99;
  saveStore();
}

const realFetch = globalThis.fetch;
function installMockFetch(handler) {
  globalThis.fetch = async (url) => {
    const data = handler(String(url));
    if (data instanceof Error) throw data;
    // NOTE: sirf numeric status ko error response samjho.
    if (data && typeof data === 'object' && typeof data.status === 'number') {
      return { ok: false, status: data.status, text: async () => data.body || '', json: async () => ({ error: data.body || 'error' }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data };
  };
}
test.after(() => { globalThis.fetch = realFetch; });

test('parseDevices — online/offline/unknown, bina-phone device bhi dikhta hai', () => {
  const raw = {
    dev1: { mobNo: '9876543210', modelName: 'Pixel 7', status: 'online', joined: '2026-01-01' },
    dev2: { mobile: '9876543211', modelName: 'Samsung', online: false },
    dev3: { modelName: 'NoNumberPhone' },
    dev4: { sims: [{ phoneNumber: '9876543212' }, { phoneNumber: '+919876543213' }], modelName: 'Dual', isOnline: 'true' },
    dev5: 'not-an-object',
    dev6: { mobNo: '12345', modelName: 'BadNumber' },
  };
  const { devices, diag } = parseDevices(raw);
  assert.equal(diag.devices, 5, 'sirf object entries');
  assert.equal(diag.withPhone, 3);
  assert.equal(diag.withoutPhone, 2);
  assert.equal(diag.nonObject, 1);
  assert.equal(devices.length, 5);
  // Online pehle, phir unknown, phir offline.
  assert.equal(devices[0].online, true);
  assert.equal(devices[devices.length - 1].online, false);
  const byId = Object.fromEntries(devices.map((d) => [d.deviceId, d]));
  assert.equal(byId.dev1.online, true);
  assert.equal(byId.dev1.phoneCount, 1);
  assert.equal(byId.dev2.online, false);
  assert.equal(byId.dev3.online, null, 'status na mile to unknown, offline nahi');
  assert.equal(byId.dev3.phoneCount, 0);
  assert.equal(byId.dev4.phoneCount, 2);
  assert.equal(byId.dev6.phoneCount, 0);
  // Devices list me phone value nahi honi chahiye (sirf count).
  assert.ok(!/9876543210/.test(JSON.stringify(devices)));
});

test('parseDevices — khali/galat input', () => {
  assert.deepEqual(parseDevices(null).devices, []);
  assert.deepEqual(parseDevices([]).devices, []);
  assert.deepEqual(parseDevices('nope').devices, []);
});

test('listSourceDevices — counts + Pro-X node par devices nahi', async () => {
  installMockFetch((url) => {
    if (url.includes('db-a-default-rtdb.firebaseio.com/clients.json')) {
      return {
        d1: { mobNo: '9876500010', modelName: 'A', status: true },
        d2: { mobNo: '9876500011', modelName: 'B', status: false },
        d3: { modelName: 'C' },
      };
    }
    return null;
  });
  const res = await listSourceDevices({ id: 'src_a', url: 'https://db-a-default-rtdb.firebaseio.com', clientsPath: 'clients' });
  assert.equal(res.total, 3);
  assert.equal(res.online, 1);
  assert.equal(res.offline, 1);
  assert.equal(res.unknown, 1);
  assert.equal(res.proxNumbersNode, false);
  const prox = await listSourceDevices({ id: 'prox', kind: 'prox', url: 'https://prox-test-default-rtdb.firebaseio.com' });
  assert.equal(prox.proxNumbersNode, true);
  assert.equal(prox.total, 0);
  installMockFetch(() => ({ status: 423, body: 'database has been deactivated' }));
  await assert.rejects(
    listSourceDevices({ id: 'src_a', url: 'https://db-a-default-rtdb.firebaseio.com', clientsPath: 'clients' }),
    /Firebase 423/,
  );
});

test('listAllNumbers — saare sources, dedupe, fresh/used, per-source errors', async () => {
  installMockFetch((url) => {
    if (url.includes('db-a-default-rtdb.firebaseio.com/clients.json')) {
      return { d1: { mobNo: '9876500010', status: true }, d2: { mobNo: '9876500011', status: true } };
    }
    if (url.includes('db-b-default-rtdb.firebaseio.com/clients.json')) {
      return { d9: { mobNo: '9876500011', status: true }, d10: { mobNo: '9876500012', status: true } };
    }
    return null;
  });
  markPhoneUsed('9876500012');
  const res = await listAllNumbers({ timeoutMs: 5_000 });
  assert.deepEqual(res.numbers.map((n) => n.phone).sort(), ['9876500010', '9876500011', '9876500012']);
  assert.equal(res.total, 3);
  const byPhone = Object.fromEntries(res.numbers.map((n) => [n.phone, n]));
  assert.equal(byPhone['9876500010'].fresh, true);
  assert.equal(byPhone['9876500011'].fresh, true, 'dedupe — pehle source se ek baar');
  assert.equal(byPhone['9876500011'].sourceId, 'src_a');
  assert.equal(byPhone['9876500012'].fresh, false, 'used ledger me hai');
  assert.equal(res.freshCount, 2);
  assert.equal(res.usedCount, 1);
  assert.equal(res.perSource.length, 2);
  assert.equal(res.perSource[0].id, 'src_a');
});

test('listAllNumbers — saare sources fail to saaf error', async () => {
  installMockFetch(() => ({ status: 500, body: 'boom' }));
  await assert.rejects(listAllNumbers({ timeoutMs: 5_000 }), /Firebase 500/);
});

test('textHasFirebaseUrls — chat-paste detect', () => {
  assert.equal(textHasFirebaseUrls('https://abc-default-rtdb.firebaseio.com'), true);
  assert.equal(textHasFirebaseUrls('ye lo https://xyz-default-rtdb.firebaseio.com aur https://qwe.firebasedatabase.app'), true);
  assert.equal(textHasFirebaseUrls('hello, kya haal hai?'), false);
  assert.equal(textHasFirebaseUrls('/start'), false);
  assert.equal(textHasFirebaseUrls('9876543210'), false);
});

test('devicesCard + numbersCard — real status render hota hai', () => {
  const dc = devicesCard({
    sourceName: 'db-a', devices: [
      { deviceId: 'd1', label: 'Pixel', online: true, phoneCount: 1, joined: '' },
      { deviceId: 'd2', label: 'Old', online: false, phoneCount: 0, joined: '' },
      { deviceId: 'd3', label: 'Mystery', online: null, phoneCount: 0, joined: '' },
    ], total: 3, online: 1, offline: 1, unknown: 1,
  });
  assert.ok(dc.includes('🟢 1 online'));
  assert.ok(dc.includes('🔴 1 offline'));
  assert.ok(dc.includes('⚪ 1 unknown'));
  assert.ok(dc.includes('Pixel'));
  assert.ok(!/98765/.test(dc), 'devices card me phone nahi');
  const nc = numbersCard({
    numbers: [
      { phone: '9876500010', sourceName: 'db-a', status: 'new', fresh: true },
      { phone: '9876500012', sourceName: 'db-b', status: '', fresh: false },
    ],
    offset: 0, total: 2, freshCount: 1, usedCount: 1, perSource: [],
  });
  assert.ok(nc.includes('9876500010'));
  assert.ok(nc.includes('✅'));
  assert.ok(nc.includes('♻️'));
});
