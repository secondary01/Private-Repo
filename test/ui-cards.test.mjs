// UI cards — BUG 1 file-only session warning + BUG 2 honest counts/diagnostics.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  telegramAccountCard,
  sourcesCard,
  diagCard,
  numbersCard,
} from '../src/ui.js';

test('telegramAccountCard — file-only session par redeploy warning', () => {
  const fileCard = telegramAccountCard({
    status: {
      apiIdPresent: true, apiHashPresent: true, sessionPresent: true,
      sessionSource: 'file', apiCredentialsSource: 'env', me: 'Ankita',
    },
  });
  assert.ok(fileCard.includes('UD JAYEGA'), 'file-only session par warning honi chahiye');
  assert.ok(fileCard.includes('TELEGRAM_SESSION'), 'warning me env var ka naam hona chahiye');

  const envCard = telegramAccountCard({
    status: {
      apiIdPresent: true, apiHashPresent: true, sessionPresent: true,
      sessionSource: 'env', apiCredentialsSource: 'env', me: 'Ankita',
    },
  });
  assert.ok(!envCard.includes('UD JAYEGA'), 'env session par warning nahi honi chahiye');

  const pending = telegramAccountCard({ status: { sessionPresent: false } });
  assert.ok(pending.includes('SETUP PENDING'));
  assert.ok(!pending.includes('UD JAYEGA'), 'session hi nahi to file-warning nahi');
});

test('sourcesCard — "ACTIVE" nahi, honest counts', () => {
  const card = sourcesCard({
    sources: [{ id: 'a', name: 'tata-1d605', url: 'https://tata-1d605-default-rtdb.firebaseio.com' }],
    firstTryId: 'a',
    total: 965,
    health: { quarantined: 283, deactivated: 283, verifiedOk: 400, unknown: 282 },
  });
  assert.ok(!card.includes('965 ACTIVE'), '"ACTIVE" bolna band — verify hue bina');
  assert.ok(card.includes('965 configured'));
  assert.ok(card.includes('283 quarantined'));
  assert.ok(card.includes('283 deactivated'));
  assert.ok(card.includes('400 verified-ok'));

  const bootCard = sourcesCard({
    sources: [{ id: 'a', name: 'tata-1d605', url: 'https://tata-1d605-default-rtdb.firebaseio.com' }],
    firstTryId: 'a',
    total: 965,
    health: { quarantined: 0, deactivated: 0, verifiedOk: 0, unknown: 965 },
  });
  assert.ok(bootCard.includes('965 configured (abhi verify nahi hue)'));
});

test('diagCard — file-only session warning + honest source counts', () => {
  const card = diagCard({
    telegram: { configured: true, sessionPresent: true, sessionSource: 'file', me: 'Ankita' },
    sourcesTotal: 965,
    firstTryHost: 'tata-1d605-default-rtdb.firebaseio.com',
    health: { quarantined: 10, deactivated: 10, verifiedOk: 5, unknown: 950 },
    stats: {},
    logs: [],
  });
  assert.ok(card.includes('file-only'), 'diag me file-only session warning');
  assert.ok(card.includes('965 configured'));
  assert.ok(card.includes('10 quarantined'));
});

test('numbersCard — skipped (quarantined) + failed diagnostics dikhata hai', () => {
  const card = numbersCard({
    numbers: [],
    total: 0,
    freshCount: 0,
    usedCount: 0,
    perSource: [
      { id: 'a', name: 'ok-src', host: 'ok.firebaseio.com', error: '' },
      { id: 'b', name: 'dead-src', host: 'dead.firebaseio.com', skipped: true, error: 'quarantined — Firebase 423 deactivated' },
      { id: 'c', name: 'bad-src', host: 'bad.firebaseio.com', error: 'network timeout' },
    ],
  });
  assert.ok(card.includes('1 skip (deactivated/quarantined'), 'skipped count dikhna chahiye');
  assert.ok(card.includes('1 fail'), 'failed count dikhna chahiye');
  // Skipped source "fail" wali line me nahi aana chahiye (wo skip hai, fail nahi).
  assert.ok(!card.includes('dead.firebaseio.com'), 'skipped source fail-detail me nahi');
  assert.ok(card.includes('bad.firebaseio.com'), 'failed source ka detail dikhna chahiye');
});
