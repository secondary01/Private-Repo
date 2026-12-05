// BUG 1 — spare Telegram login/session path (live test 2026-12-05: login
// 11:38 ke baad session file me tha, env me kabhi nahi gaya, redeploy par
// login ud gaya). Flow: env session pehle, file fallback, save → file 0600
// + in-memory env. Asli login (phone/code) yahan test nahi hota — uske
// liye user ka phone chahiye.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getTelegramConfig,
  getTelegramStatus,
  saveTelegramSessionString,
  telegramSetupHintLines,
  getTelegramSessionFilePath,
} from '../src/telegram-account.js';

const FAKE_SESSION = '1A2B3C4D5E6F7G8H9I0J_test_session_string_not_real';
const FAKE_API_ID = '12345678';
const FAKE_API_HASH = 'abcdef0123456789abcdef0123456789';

function baseEnv(overrides = {}) {
  // Sirf custom env object — process.env ko chhoo nahi.
  return { ...overrides };
}

test('getTelegramConfig — env session pehle, source env', () => {
  const cfg = getTelegramConfig(baseEnv({
    TELEGRAM_API_ID: FAKE_API_ID,
    TELEGRAM_API_HASH: FAKE_API_HASH,
    TELEGRAM_SESSION: FAKE_SESSION,
  }));
  assert.equal(cfg.configured, true);
  assert.equal(cfg.sessionPresent, true);
  assert.equal(cfg.sessionSource, 'env');
  assert.equal(cfg.session, FAKE_SESSION);
  assert.equal(cfg.apiCredentialsSource, 'env');
  assert.deepEqual(cfg.missing, []);
});

test('getTelegramConfig — env nahi to file fallback, source file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gd-tg-'));
  const file = join(dir, 'telegram.session');
  writeFileSync(file, `${FAKE_SESSION}\n`, { mode: 0o600 });
  const cfg = getTelegramConfig(baseEnv({
    TELEGRAM_API_ID: FAKE_API_ID,
    TELEGRAM_API_HASH: FAKE_API_HASH,
    TELEGRAM_SESSION_FILE: file,
  }));
  assert.equal(cfg.sessionPresent, true);
  assert.equal(cfg.sessionSource, 'file', 'file-only session ka source file hona chahiye');
  assert.equal(cfg.session, FAKE_SESSION);
  assert.equal(cfg.configured, true);
});

test('getTelegramConfig — kuch nahi to missing batata hai, fake ready nahi', () => {
  const cfg = getTelegramConfig(baseEnv({}));
  assert.equal(cfg.configured, false);
  assert.equal(cfg.sessionPresent, false);
  assert.equal(cfg.sessionSource, '');
  assert.ok(cfg.missing.includes('TELEGRAM_API_ID'));
  assert.ok(cfg.missing.includes('TELEGRAM_API_HASH'));
  assert.ok(cfg.missing.includes('TELEGRAM_SESSION'));
});

test('getTelegramSessionFilePath — DATA_DIR / explicit file', () => {
  assert.equal(
    getTelegramSessionFilePath(baseEnv({ DATA_DIR: '/tmp/xyz/' })),
    '/tmp/xyz/telegram.session',
  );
  assert.equal(
    getTelegramSessionFilePath(baseEnv({ TELEGRAM_SESSION_FILE: '/tmp/a/b.session' })),
    '/tmp/a/b.session',
  );
});

test('saveTelegramSessionString — file 0600 + process.env me bhi set', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gd-tg-save-'));
  const prev = process.env.TELEGRAM_SESSION;
  try {
    const saved = saveTelegramSessionString(FAKE_SESSION, { env: baseEnv({ DATA_DIR: dir }) });
    assert.equal(saved.ok, true);
    assert.equal(saved.persisted, true);
    assert.equal(saved.sessionSource, 'file');
    const file = join(dir, 'telegram.session');
    assert.ok(existsSync(file), 'session file bana');
    assert.equal(readFileSync(file, 'utf8').trim(), FAKE_SESSION);
    assert.equal(statSync(file).mode & 0o777, 0o600, 'file 0600 honi chahiye');
    assert.equal(process.env.TELEGRAM_SESSION, FAKE_SESSION, 'in-memory env bhi set');
    // Save ke baad getTelegramConfig(file wali env) session padh leta hai.
    const cfg = getTelegramConfig(baseEnv({ TELEGRAM_SESSION_FILE: file }));
    assert.equal(cfg.sessionPresent, true);
    assert.equal(cfg.sessionSource, 'file');
  } finally {
    if (prev === undefined) delete process.env.TELEGRAM_SESSION;
    else process.env.TELEGRAM_SESSION = prev;
  }
});

test('saveTelegramSessionString — khali session par throw', () => {
  assert.throws(() => saveTelegramSessionString('   ', { env: baseEnv({ DATA_DIR: tmpdir() }) }), /khali/);
});

test('telegramSetupHintLines — env set ho to "will be asked" kabhi nahi', () => {
  const cfg = getTelegramConfig(baseEnv({
    TELEGRAM_API_ID: FAKE_API_ID,
    TELEGRAM_API_HASH: FAKE_API_HASH,
    TELEGRAM_SESSION: FAKE_SESSION,
  }));
  const text = telegramSetupHintLines(cfg).join('\n');
  assert.ok(text.includes('env me set hain'), 'env source batana chahiye');
  assert.ok(!/will be asked/i.test(text), 'purana "will be asked" bug nahi hona chahiye');
  assert.ok(text.includes('TELEGRAM_SESSION'), 'durable session hint me env var ka naam hona chahiye');
});

test('telegramSetupHintLines — missing cheezein ginata hai', () => {
  const cfg = getTelegramConfig(baseEnv({}));
  const text = telegramSetupHintLines(cfg).join('\n');
  assert.ok(text.includes('TELEGRAM_SESSION'), 'missing me session ka naam');
  assert.ok(text.includes('TELEGRAM_API_ID'), 'missing me API ID ka naam');
});

test('getTelegramStatus — sessionSource passthrough (UI warning ke liye)', () => {
  const envStatus = getTelegramStatus(baseEnv({
    TELEGRAM_API_ID: FAKE_API_ID,
    TELEGRAM_API_HASH: FAKE_API_HASH,
    TELEGRAM_SESSION: FAKE_SESSION,
  }));
  assert.equal(envStatus.sessionSource, 'env');
  assert.equal(envStatus.configured, true);

  const dir = mkdtempSync(join(tmpdir(), 'gd-tg-st-'));
  const file = join(dir, 'telegram.session');
  writeFileSync(file, `${FAKE_SESSION}\n`, { mode: 0o600 });
  const fileStatus = getTelegramStatus(baseEnv({
    TELEGRAM_API_ID: FAKE_API_ID,
    TELEGRAM_API_HASH: FAKE_API_HASH,
    TELEGRAM_SESSION_FILE: file,
  }));
  assert.equal(fileStatus.sessionSource, 'file', 'UI ko file-only dikhna chahiye taaki warning de sake');
  assert.equal(fileStatus.configured, true);
});
