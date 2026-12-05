// Firebase sources — bulk parse, add/dedupe, run order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore, getStore, saveStore } from '../src/store.js';
import {
  parseFirebaseSourceBulkInput,
  addSourcesBulk,
  setFirstTrySource,
  removeSource,
  orderSourcesForRun,
  listRunSources,
  normalizeSourceUrl,
  recordSourceResult,
  listQuarantinedSources,
  sourcesSummary,
  isDeactivatedError,
} from '../src/firebase-sources.js';

const dir = mkdtempSync(join(tmpdir(), 'gd-sources-'));
loadStore(dir);
{
  const s = getStore();
  s.sources = [];
  s.seedVersion = 99;
  s.cleared = false;
  saveStore();
}

test('bulk parse — lines, commas, bare host, | auth, invalid', () => {
  const { entries, invalid } = parseFirebaseSourceBulkInput(`
    https://aaa-default-rtdb.firebaseio.com/
    bbb-default-rtdb.firebaseio.com | mysecret123
    https://ccc-default-rtdb.firebaseio.com/, https://ddd-default-rtdb.firebaseio.com/
    not-a-url
  `);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].url, 'https://aaa-default-rtdb.firebaseio.com');
  assert.equal(entries[1].url, 'https://bbb-default-rtdb.firebaseio.com');
  assert.equal(entries[1].auth, 'mysecret123', 'auth alag se nikla');
  assert.equal(entries[2].url, 'https://ccc-default-rtdb.firebaseio.com');
  assert.equal(entries[3].url, 'https://ddd-default-rtdb.firebaseio.com');
  assert.equal(invalid.length, 1);
  assert.ok(!JSON.stringify(invalid).includes('mysecret123'), 'invalid report me secret nahi');
});

test('bulk parse — query ?auth= bhi chalta hai', () => {
  const { entries } = parseFirebaseSourceBulkInput('https://eee-default-rtdb.firebaseio.com/?auth=tok_xyz');
  assert.equal(entries[0].url, 'https://eee-default-rtdb.firebaseio.com');
  assert.equal(entries[0].auth, 'tok_xyz');
});

test('addSourcesBulk — dedupe + setFirstAsPrimary', () => {
  const r1 = addSourcesBulk('https://aaa-default-rtdb.firebaseio.com/\nhttps://bbb-default-rtdb.firebaseio.com/', { setFirstAsPrimary: true });
  assert.equal(r1.added.length, 2);
  assert.equal(r1.invalid.length, 0);
  const s = getStore();
  assert.equal(s.activeId, r1.added[0].id, 'pehla added first-try bana');
  const r2 = addSourcesBulk('https://aaa-default-rtdb.firebaseio.com/\nhttps://ccc-default-rtdb.firebaseio.com/');
  assert.equal(r2.added.length, 1, 'duplicate dobara nahi bana');
  assert.equal(r2.skipped.length, 1);
});

test('orderSourcesForRun — first-try pehle, duplicate URL ek baar', () => {
  const sources = getStore().sources;
  const ordered = orderSourcesForRun(sources, sources[1].id);
  assert.equal(ordered[0].id, sources[1].id, 'activeId pehle');
  const urls = ordered.map((x) => normalizeSourceUrl(x.url));
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(ordered.every((x) => x.primary !== undefined));
  assert.equal(ordered[0].primary, true);
});

test('listRunSources — store se order milta hai', () => {
  const list = listRunSources();
  assert.ok(list.length >= 3);
  assert.equal(list[0].id, getStore().activeId);
});

test('setFirstTry + remove — aakhri source delete nahi hota', () => {
  const sources = getStore().sources;
  const thirdId = sources[2].id;
  const r = setFirstTrySource(thirdId);
  assert.equal(r.ok, true);
  assert.equal(getStore().activeId, thirdId);
  const del = removeSource(thirdId);
  assert.equal(del.ok, true);
  assert.notEqual(getStore().activeId, thirdId, 'first-try delete par agla bana');
  // Aakhri source delete karne ki koshish — pehle baaki hatao.
  const remaining = getStore().sources;
  for (const src of [...remaining]) {
    if (getStore().sources.length > 1) removeSource(src.id);
  }
  const last = getStore().sources[0];
  const delLast = removeSource(last.id);
  assert.equal(delLast.ok, false, 'aakhri source delete nahi ho sakta');
});

// ===== BUG 2 — 423 quarantine + run-list skip (live probe 2026-12-05:
// ~1/3 sources Firebase 423 deactivated; har scan me dobara fetch bekar) =====
const DEACTIVATED_ERR = "Firebase 423: The Firebase database 'xxx-default-rtdb' has been deactivated.";

let quarantineSeq = 0;
function setupQuarantineSources() {
  quarantineSeq += 1;
  const tag = `q${quarantineSeq}`;
  const r = addSourcesBulk(
    `https://${tag}a-test-default-rtdb.firebaseio.com/\nhttps://${tag}b-test-default-rtdb.firebaseio.com/\nhttps://${tag}c-test-default-rtdb.firebaseio.com/`,
  );
  assert.equal(r.added.length, 3);
  const ids = r.added.map((s) => s.id);
  for (const id of ids) recordSourceResult(id, { ok: true }); // health reset
  return ids;
}

test('isDeactivatedError — 423/deactivated pehchanta hai', () => {
  assert.equal(isDeactivatedError(DEACTIVATED_ERR), true);
  assert.equal(isDeactivatedError('Firebase 423'), true);
  assert.equal(isDeactivatedError('network timeout'), false);
  assert.equal(isDeactivatedError('Firebase 404'), false);
  assert.equal(isDeactivatedError(''), false);
});

test('recordSourceResult — 423 pehle fail par hi 24h quarantine', () => {
  const [id] = setupQuarantineSources();
  const before = Date.now();
  const h = recordSourceResult(id, { ok: false, error: DEACTIVATED_ERR });
  assert.equal(h.deactivated, true, 'deactivated flag set');
  assert.equal(h.fails, 1, 'pehla fail hi kaafi hai');
  assert.ok(h.quarantinedUntil > before + 23 * 60 * 60 * 1000, 'kam se kam 23h quarantine');
  assert.ok(h.quarantinedUntil <= Date.now() + 24 * 60 * 60 * 1000 + 5000, 'zyada se zyada 24h');
});

test('recordSourceResult — aam fail: 1 fail par no quarantine, 2 par 30 min', () => {
  const [, id] = setupQuarantineSources();
  const h1 = recordSourceResult(id, { ok: false, error: 'network timeout' });
  assert.equal(h1.deactivated, false);
  assert.equal(h1.quarantinedUntil, 0, 'pehle fail par quarantine nahi');
  const before = Date.now();
  const h2 = recordSourceResult(id, { ok: false, error: 'network timeout' });
  assert.ok(h2.quarantinedUntil > before + 29 * 60 * 1000, 'doosre fail par ~30 min quarantine');
  assert.ok(h2.quarantinedUntil <= Date.now() + 30 * 60 * 1000 + 5000);
});

test('recordSourceResult — ok se quarantine + deactivated clear hota hai', () => {
  const [, , id] = setupQuarantineSources();
  recordSourceResult(id, { ok: false, error: DEACTIVATED_ERR });
  const h = recordSourceResult(id, { ok: true, ms: 12 });
  assert.equal(h.quarantinedUntil, 0);
  assert.equal(h.deactivated, false);
  assert.equal(h.fails, 0);
  assert.ok(h.lastOkAt > 0);
});

test('listRunSources — quarantine wale skip; sab quarantine ho to fallback', () => {
  const ids = setupQuarantineSources();
  // q1 ko 423 quarantine do — run list se gayab hona chahiye.
  recordSourceResult(ids[0], { ok: false, error: DEACTIVATED_ERR });
  const run = listRunSources().map((s) => s.id);
  assert.ok(!run.includes(ids[0]), 'quarantined source run list me nahi');
  assert.ok(run.includes(ids[1]) && run.includes(ids[2]), 'baaki sources run list me hain');
  const q = listQuarantinedSources();
  assert.ok(q.some((s) => s.id === ids[0] && s.deactivated === true), 'listQuarantinedSources me deactivated flag ke saath');
  // Sabhi sources ko quarantine karo — fallback se saare phir milne chahiye.
  const allIds = getStore().sources.map((s) => s.id);
  for (const id of allIds) recordSourceResult(id, { ok: false, error: DEACTIVATED_ERR });
  const fallback = listRunSources().map((s) => s.id);
  assert.equal(fallback.length, allIds.length, 'sab quarantine ho to fallback: saare try hote hain');
  assert.ok(allIds.every((id) => fallback.includes(id)));
  // Cleanup: sab ok mark karo taaki baad ke tests clean rahen.
  for (const id of allIds) recordSourceResult(id, { ok: true });
});

test('sourcesSummary — health counts imaandari se', () => {
  const ids = setupQuarantineSources();
  recordSourceResult(ids[0], { ok: false, error: DEACTIVATED_ERR });
  recordSourceResult(ids[1], { ok: true, ms: 5 });
  const sum = sourcesSummary();
  assert.equal(sum.health.quarantined >= 1, true);
  assert.equal(sum.health.deactivated >= 1, true);
  assert.equal(sum.health.verifiedOk >= 1, true);
  assert.equal(
    sum.health.quarantined + sum.health.verifiedOk + sum.health.unknown,
    getStore().sources.length,
    'counts ka total sources ke barabar',
  );
  for (const id of ids) recordSourceResult(id, { ok: true });
});
