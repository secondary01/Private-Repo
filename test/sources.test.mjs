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
