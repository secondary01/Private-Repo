// ===== 🤖 BOT — node-telegram-bot-api wiring (Gold Drop ONLY) =====
//
// /start → hardcoded 4x2 reply keyboard neeche (GDX-style).
// Baaki sab inline chat ke andar.
// Flow: Offer → 🔥 Firebase pool se shuru karo → Firebase ADD →
// 🏙️ @Bigcityofferbot claim (auto) → STOP-only loop.
// Koi web run nahi, koi captcha nahi, koi Swiggy/World/Shop nahi.

import TelegramBot from 'node-telegram-bot-api';
import { config } from './config.js';
import { loadStore, getStore, getStats, markPhoneUsed, recordClaimResult } from './store.js';
import {
  listSources, getSource, getFirstTrySource, addSourcesBulk, setFirstTrySource,
  removeSource, verifySource, sourcesSummary, textHasFirebaseUrls,
} from './firebase-sources.js';
import { createPoolCursor, getNextNumber as poolGetNextNumber, getLastPoolDiagnostics, listSourceDevices, listAllNumbers } from './firebase-pool.js';
import { sourceHost } from './firebase-rest.js';
import { proxRunSource, getProxStatus } from './firebase-prox.js';
import { makeOtpProvider, makeOtpWatermark } from './firebase-otp.js';
import {
  getTelegramConfig, getTelegramStatus, telegramSetupHintLines,
  loginTelegramUserInteractive,
  clearTelegramSession, saveTelegramApiCredentials,
  normalizeTelegramLoginPhone, disconnectTelegramUserClient,
} from './telegram-account.js';
import {
  runBigCityOfferClaim, runBigCityOfferAutoClaims, bigCityOfferBridgeConfig,
  probeBigCityOfferBridge,
} from './bigcityoffer.js';
import {
  escapeHtml, section, field, sub, replyKeyboard, inlineKeyboard,
  welcomeCard, offerCard, offerKeyboard, firebaseAddCard, firebaseAddKeyboard,
  claimStartCard, claimStartKeyboard, statusCard, hitsCard, diagCard,
  settingsCard, settingsKeyboard, proxyCard, telegramAccountCard,
  telegramAccountKeyboard, sourcesCard, sourcesKeyboard,
  devicesCard, devicesKeyboard, devicesPickerKeyboard,
  numbersCard, numbersKeyboard,
} from './ui.js';
import { recentLogs } from './log.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

const KEYBOARD_TEXTS = new Set([
  '📊 Status', '▶️ Start All', '🔗 Links', '📋 Logs',
  '🎯 Hits', '⚙️ Settings', '⏹ Stop All', '🌐 Proxy',
]);

export function createBot() {
  loadStore(config.dataDir);
  const bot = new TelegramBot(config.botToken, {
    polling: { interval: 300, params: { timeout: 10 } },
  });

  // ---- shared state ----
  const pendingInputs = new Map(); // chatId → { action, data, resolve, reject, timer }
  const loginFlows = new Map(); // chatId → { stage, cancel: fn }
  const runState = {
    running: false,
    stopRequested: false,
    startedAt: 0,
    currentPhone: '',
    justAddedIds: [],
    cardChatId: 0,
    cardMessageId: 0,
    lastEditAt: 0,
    lastHtml: '',
  };
  let bridgeStatus = { phase: 'idle', lastError: '' };
  let lastNumbersScan = { at: 0, data: null };

  // ---- helpers ----
  const isOwner = (msg) => {
    const id = String(msg?.from?.id || msg?.chat?.id || '');
    return config.ownerIds.includes(id);
  };

  const sendCard = async (chatId, html, keyboard = null, opts = {}) => {
    const payload = { parse_mode: 'HTML', ...opts };
    if (keyboard) payload.reply_markup = keyboard;
    return bot.sendMessage(chatId, html, payload);
  };

  const editCard = async (chatId, messageId, html, keyboard = null) => {
    try {
      const payload = { chat_id: chatId, message_id: messageId, parse_mode: 'HTML' };
      if (keyboard) payload.reply_markup = keyboard;
      await bot.editMessageText(html, payload);
      return true;
    } catch {
      return false;
    }
  };

  const editOrSend = async (chatId, messageId, html, keyboard = null) => {
    if (messageId && (await editCard(chatId, messageId, html, keyboard))) return;
    await sendCard(chatId, html, keyboard);
  };

  const answerCb = async (query, text = '', alert = false) => {
    try {
      await bot.answerCallbackQuery(query.id, text ? { text: String(text).slice(0, 190), show_alert: alert } : {});
    } catch {}
  };

  const deleteUserMessage = async (chatId, messageId) => {
    try { await bot.deleteMessage(chatId, messageId); } catch {}
  };

  // Text input ka intezaar (login steps / Firebase add). Input message
  // delete karne ki koshish hoti hai (phone/code/2FA/API creds private hain).
  function waitForChatText(chatId, { timeoutMs = 300_000, validate = null, deleteInput = true } = {}) {
    return new Promise((resolve, reject) => {
      const entry = {
        action: 'wait_text',
        resolve: (value, msg) => {
          clearTimeout(entry.timer);
          pendingInputs.delete(chatId);
          if (deleteInput && msg?.message_id) deleteUserMessage(chatId, msg.message_id);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(entry.timer);
          pendingInputs.delete(chatId);
          reject(err);
        },
        validate,
        timer: null,
      };
      entry.timer = setTimeout(() => {
        pendingInputs.delete(chatId);
        reject(new Error('Input time-out ho gaya — dobara try karo.'));
      }, Math.max(5_000, timeoutMs));
      if (entry.timer.unref) entry.timer.unref();
      pendingInputs.set(chatId, entry);
    });
  }

  const cancelPendingInput = (chatId, reason = 'cancelled') => {
    const entry = pendingInputs.get(chatId);
    if (entry) entry.reject(new Error(reason));
  };

  // ---- screens ----
  const showWelcome = async (chatId) => {
    const sum = sourcesSummary();
    const tg = getTelegramStatus();
    await sendCard(chatId, welcomeCard({
      sourcesTotal: sum.total,
      firstTryHost: sum.firstTry?.host || '',
      telegramReady: tg.configured,
      telegramMe: tg.me,
    }), replyKeyboard());
  };

  const showOffer = async (chatId, messageId = 0) => {
    await editOrSend(chatId, messageId, offerCard(), offerKeyboard());
  };

  const showFirebaseAdd = async (chatId, messageId = 0, returnTo = 'offer') => {
    pendingInputs.set(chatId, {
      action: 'firebase_add',
      data: { returnTo },
      resolve: null,
      reject: null,
      timer: null,
    });
    await editOrSend(chatId, messageId, firebaseAddCard({ returnTo }), firebaseAddKeyboard());
  };

  const showClaimStart = async (chatId, messageId = 0) => {
    const sum = sourcesSummary();
    const tg = getTelegramStatus();
    await editOrSend(chatId, messageId, claimStartCard({
      sourcesTotal: sum.total,
      firstTryHost: sum.firstTry?.host || '',
      justAdded: runState.justAddedIds.length,
      telegramReady: tg.configured,
    }), claimStartKeyboard({ telegramReady: tg.configured }));
  };

  const showStatus = async (chatId, messageId = 0) => {
    const sum = sourcesSummary();
    const tg = getTelegramStatus();
    await editOrSend(chatId, messageId, statusCard({
      sourcesTotal: sum.total,
      firstTryHost: sum.firstTry?.host || '',
      telegram: tg,
      running: runState.running,
      currentPhone: runState.currentPhone,
      stats: getStats(),
    }), inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]]));
  };

  const showHits = async (chatId, messageId = 0) => {
    await editOrSend(chatId, messageId, hitsCard({ stats: getStats() }),
      inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]]));
  };

  const showDiag = async (chatId, messageId = 0) => {
    const sum = sourcesSummary();
    const tg = getTelegramStatus();
    await editOrSend(chatId, messageId, diagCard({
      telegram: tg,
      sourcesTotal: sum.total,
      firstTryHost: sum.firstTry?.host || '',
      health: sum.health || null,
      poolDiag: getLastPoolDiagnostics(),
      bridge: bridgeStatus,
      stats: getStats(),
      logs: recentLogs(15),
    }), inlineKeyboard([
      [{ text: '🔄 Refresh', callback_data: 'gd_diag' }],
      [{ text: '↩️ Home', callback_data: 'gd_home' }],
    ]));
  };

  const showSettings = async (chatId, messageId = 0) => {
    await editOrSend(chatId, messageId, settingsCard(), settingsKeyboard());
  };

  const showProxy = async (chatId, messageId = 0) => {
    await editOrSend(chatId, messageId, proxyCard(),
      inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]]));
  };

  const showAccount = async (chatId, messageId = 0) => {
    const status = getTelegramStatus();
    const flow = loginFlows.get(chatId);
    await editOrSend(chatId, messageId,
      telegramAccountCard({ status, loginStage: flow?.stage || '' }),
      telegramAccountKeyboard({ ready: status.configured, sessionPresent: status.sessionPresent }));
  };

  const showSources = async (chatId, messageId = 0) => {
    const sources = listSources();
    const first = getFirstTrySource();
    const sum = sourcesSummary();
    await editOrSend(chatId, messageId,
      sourcesCard({ sources, firstTryId: first?.id || '', total: sources.length, health: sum.health || null }),
      sourcesKeyboard({ sources, firstTryId: first?.id || '' }));
  };

  const showDevicesPicker = async (chatId, messageId = 0) => {
    const sources = listSources();
    const prox = getProxStatus();
    await editOrSend(chatId, messageId,
      section('📱 Devices', ['Kis source ke devices dekhne hain?']),
      devicesPickerKeyboard({ sources, prox }));
  };

  const showDevices = async (chatId, messageId = 0, sourceId = '') => {
    const src = sourceId === 'prox' ? proxRunSource() : getSource(sourceId);
    if (!src) {
      await editOrSend(chatId, messageId, 'Source nahi mila.',
        inlineKeyboard([[{ text: '🔗 Sources', callback_data: 'src_list' }]]));
      return;
    }
    await editOrSend(chatId, messageId,
      section(`📱 Devices — ${src.name}`, ['Devices load ho rahe hain…']),
      devicesKeyboard());
    try {
      const res = await listSourceDevices(src, { timeoutMs: 15_000 });
      await editOrSend(chatId, messageId,
        devicesCard({ sourceName: src.name, host: sourceHost(src), ...res }),
        devicesKeyboard());
    } catch (e) {
      await editOrSend(chatId, messageId,
        devicesCard({ sourceName: src.name, host: sourceHost(src), error: String(e?.message || e).slice(0, 160) }),
        devicesKeyboard());
    }
  };

  const showAllNumbers = async (chatId, messageId = 0, offset = 0, forceRefresh = false) => {
    const now = Date.now();
    let scan = lastNumbersScan.data;
    if (forceRefresh || !scan || now - lastNumbersScan.at > 5 * 60_000) {
      await editOrSend(chatId, messageId,
        section('📱 All Numbers', ['Pool scan chal raha hai — saare sources check ho rahe hain…']),
        inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]]));
      try {
        scan = await listAllNumbers({ timeoutMs: 10_000, firstIds: runState.justAddedIds });
        lastNumbersScan = { at: Date.now(), data: scan };
      } catch (e) {
        await editOrSend(chatId, messageId,
          section('📱 All Numbers', [`❌ ${escapeHtml(String(e?.message || e).slice(0, 200))}`]),
          inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]]));
        return;
      }
    }
    const off = Math.max(0, Math.min(offset, Math.max(0, scan.total - 1)));
    await editOrSend(chatId, messageId,
      numbersCard({ numbers: scan.numbers, offset: off, total: scan.total, freshCount: scan.freshCount, usedCount: scan.usedCount, perSource: scan.perSource }),
      numbersKeyboard({ offset: off, total: scan.total }));
  };

  // ---- Firebase add (text ya .txt document) ----
  const handleFirebaseAddInput = async (chatId, text, returnTo = 'offer', messageId = 0) => {
    const result = addSourcesBulk(text, { setFirstAsPrimary: true });
    const addedCount = result.added.length;
    if (addedCount) {
      runState.justAddedIds = result.added.map((s) => s.id);
    }
    const lines = [
      field('✅ Add hui', `${addedCount} source(s)`),
      result.skipped.length ? field('⏭ Pehle se thi', `${result.skipped.length}`) : '',
      result.invalid.length ? field('❌ Invalid', `${result.invalid.length} — ${escapeHtml(result.invalid[0]?.input || '')}`) : '',
    ];
    // Pehli added source turant verify karo — user ko feedback mile.
    if (addedCount) {
      const v = await verifySource(result.added[0].id);
      lines.push(v.ok
        ? field('🔍 Verify', `${escapeHtml(v.host || '')} OK (${v.ms}ms)${v.topKeys?.length ? ` · keys: ${escapeHtml(v.topKeys.join(', '))}` : ''}`)
        : field('🔍 Verify', `⚠️ ${escapeHtml(v.error || 'fail')} — URL/auth check karo, phir bhi list me rahegi`));
      // Devices turant dikhao — add karte hi online/offline pata chale.
      try {
        const dev = await listSourceDevices(result.added[0], { timeoutMs: 15_000 });
        lines.push(field('📱 Devices', `${dev.total} (🟢 ${dev.online} online · 🔴 ${dev.offline} offline · ⚪ ${dev.unknown} unknown)`));
      } catch (e) {
        lines.push(field('📱 Devices', `⚠️ ${escapeHtml(String(e?.message || e).slice(0, 120))}`));
      }
    }
    if (!addedCount && !result.skipped.length) {
      lines.push('', 'Koi valid Firebase URL nahi mila — dobara bhejo ya Skip dabao.');
    }
    await sendCard(chatId, section('🔥 Firebase add', lines), inlineKeyboard([
      [{ text: '🏙️ @Bigcityofferbot claim (auto)', callback_data: 'gd_claim_start' }],
      [{ text: '🔗 Sources dekho', callback_data: 'src_list' }],
      [{ text: '↩️ Back', callback_data: returnTo === 'sources' ? 'src_list' : 'gd_offer' }],
    ]));
    void messageId;
  };

  // ---- Telegram login flow ----
  const runLoginFlow = async (chatId) => {
    if (loginFlows.has(chatId)) {
      await sendCard(chatId, '⏳ Login pehle se chal raha hai — pehle use complete ya cancel karo.');
      return;
    }
    const flow = { stage: 'start', cancel: () => cancelPendingInput(chatId, 'Login cancel kar diya.') };
    loginFlows.set(chatId, flow);
    try {
      let cfg = getTelegramConfig();
      // API ID/hash sirf tab maango jab env/file me na ho (env-aware).
      if (!cfg.apiIdPresent || !cfg.apiHashPresent) {
        flow.stage = 'api_id/hash (env me nahi hai)';
        await showAccount(chatId);
        if (!cfg.apiIdPresent) {
          await sendCard(chatId, section('👤 Telegram Setup · API ID', [
            'API ID env me set nahi hai — isliye yahan maang raha hoon.',
            'Kahan se: <code>my.telegram.org</code> → API development tools',
            '',
            '<b>Bhejo:</b> API ID (sirf digits).',
            sub('Input delete hoga. Sirf spare account.'),
          ]), inlineKeyboard([[{ text: '❌ Cancel', callback_data: 'tg_login_cancel' }]]));
          const apiId = await waitForChatText(chatId, {
            validate: (raw) => (/^\d{3,15}$/.test(String(raw || '').trim())
              ? { ok: true, value: String(raw).trim() }
              : { ok: false, error: 'API ID sirf digits me bhejo (my.telegram.org wali numeric ID).' }),
          });
          flow.stage = 'api_hash';
          await sendCard(chatId, section('👤 Telegram Setup · API hash', [
            '<b>Bhejo:</b> API hash yahan bhejo.',
            sub('Input delete hoga. Hash kabhi display nahi hota.'),
          ]), inlineKeyboard([[{ text: '❌ Cancel', callback_data: 'tg_login_cancel' }]]));
          const apiHash = await waitForChatText(chatId, {
            validate: (raw) => (String(raw || '').trim().length >= 8
              ? { ok: true, value: String(raw).trim() }
              : { ok: false, error: 'API hash khali/galat lag raha hai — dobara bhejo.' }),
          });
          saveTelegramApiCredentials({ apiId, apiHash });
          cfg = getTelegramConfig();
        } else if (!cfg.apiHashPresent) {
          await sendCard(chatId, section('👤 Telegram Setup · API hash', [
            'API ID mil gaya (env/file se), API hash missing hai.',
            '<b>Bhejo:</b> API hash yahan bhejo.',
            sub('Input delete hoga. Hash kabhi display nahi hota.'),
          ]), inlineKeyboard([[{ text: '❌ Cancel', callback_data: 'tg_login_cancel' }]]));
          const apiHash = await waitForChatText(chatId, {
            validate: (raw) => (String(raw || '').trim().length >= 8
              ? { ok: true, value: String(raw).trim() }
              : { ok: false, error: 'API hash khali/galat lag raha hai — dobara bhejo.' }),
          });
          saveTelegramApiCredentials({ apiId: cfg.apiId, apiHash });
          cfg = getTelegramConfig();
        }
      } else {
        await sendCard(chatId, section('👤 Telegram Setup', [
          'API ID/hash <b>env me set hain</b> — bot ye dobara nahi maangega.',
          'Ab sirf spare phone + login code chahiye.',
        ]));
      }

      // Phone
      flow.stage = 'phone';
      await showAccount(chatId);
      await sendCard(chatId, section('👤 Telegram Setup · Phone', [
        '<b>Bhejo:</b> spare Telegram account ka phone number (Indian 10-digit ya +country code).',
        sub('Sirf spare/faltu account — main account nahi. Input delete hoga.'),
      ]), inlineKeyboard([[{ text: '❌ Cancel', callback_data: 'tg_login_cancel' }]]));
      const phoneRaw = await waitForChatText(chatId, {
        timeoutMs: 300_000,
        validate: (raw) => {
          const phone = normalizeTelegramLoginPhone(raw);
          return phone
            ? { ok: true, value: phone }
            : { ok: false, error: 'Valid phone number bhejo (Indian 10-digit ya +country code).' };
        },
      });

      // Code + 2FA — teleproto client.start() callbacks se.
      flow.stage = 'login code';
      await showAccount(chatId);
      const result = await loginTelegramUserInteractive({
        phoneNumber: async () => phoneRaw,
        phoneCode: async () => {
          await sendCard(chatId, section('👤 Telegram Setup · Login code', [
            'Telegram ne spare account par login code bheja hai (SMS/app).',
            '<b>Bhejo:</b> login code yahan bhejo.',
            sub('Input delete hoga.'),
          ]), inlineKeyboard([[{ text: '❌ Cancel', callback_data: 'tg_login_cancel' }]]));
          return waitForChatText(chatId, {
            timeoutMs: 300_000,
            validate: (raw) => {
              const code = String(raw || '').replace(/[\s-]+/g, '').trim();
              return code
                ? { ok: true, value: code }
                : { ok: false, error: 'Login code khali hai — dobara bhejo.' };
            },
          });
        },
        password: async () => {
          await sendCard(chatId, section('👤 Telegram Setup · 2FA password', [
            'Is account par 2FA ON hai.',
            '<b>Bhejo:</b> 2FA password yahan bhejo.',
            sub('Input delete hoga.'),
          ]), inlineKeyboard([[{ text: '❌ Cancel', callback_data: 'tg_login_cancel' }]]));
          return waitForChatText(chatId, {
            timeoutMs: 300_000,
            validate: (raw) => (String(raw || '').trim()
              ? { ok: true, value: String(raw).trim() }
              : { ok: false, error: '2FA password khali hai.' }),
          });
        },
        firstAndLastNames: async () => ['Telegram', ''],
      }, {
        shouldAbort: () => !loginFlows.has(chatId),
      });

      loginFlows.delete(chatId);
      await sendCard(chatId, section('👤 Telegram Account — READY ✅', [
        field('Account', escapeHtml(result.me || '')),
        field('Phone', `<code>${escapeHtml(result.phone || '')}</code>`),
        field('Session', `✅ saved (${result.sessionSource || 'file'})`),
        '',
        '<b>Durable session:</b> Railway pe har deploy ke baad dobara login na karna pade, isliye session ko <code>TELEGRAM_SESSION</code> env var me daalo — neeche "Session env ke liye copy karo" dabao, string milegi (sirf aapko dikhegi, kahi share mat karna).',
      ]), telegramAccountKeyboard({ ready: true, sessionPresent: true }));
      console.log(`[Bot] 👤 Telegram login ho gaya — ${result.me || ''} · session ${result.sessionSource}`);
    } catch (error) {
      loginFlows.delete(chatId);
      const msg = String(error?.message || error);
      if (/cancel/i.test(msg)) {
        await sendCard(chatId, '❌ Telegram login cancel kar diya.');
      } else {
        await sendCard(chatId, section('👤 Telegram login fail ❌', [
          escapeHtml(msg.slice(0, 300)),
          '',
          ...telegramSetupHintLines(getTelegramConfig()),
        ]), telegramAccountKeyboard({ sessionPresent: getTelegramStatus().sessionPresent }));
      }
      console.warn(`[Bot] 👤 Telegram login fail: ${msg.slice(0, 160)}`);
    }
  };

  // ---- Claim loop ----
  const startClaimLoop = async (chatId) => {
    if (runState.running) {
      await sendCard(chatId, '⏳ Claim loop pehle se chal raha hai — ⏹ Stop All se roko.');
      return;
    }
    const tg = getTelegramStatus();
    if (!tg.configured) {
      await sendCard(chatId, section('🏙️ Claim shuru nahi ho sakta', [
        'Telegram spare-account setup pending hai — pehle spare account login karo.',
        '',
        ...telegramSetupHintLines(getTelegramConfig()),
      ]), telegramAccountKeyboard({ sessionPresent: tg.sessionPresent }));
      return;
    }
    const sum = sourcesSummary();
    if (!sum.total) {
      await showFirebaseAdd(chatId, 0, 'offer');
      await sendCard(chatId, 'Pehle Firebase source add karo — pool khali hai.');
      return;
    }
    // Running flag turant set karo — double-start se bacho.
    runState.running = true;
    runState.stopRequested = false;
    runState.startedAt = Date.now();
    runState.currentPhone = '';
    const bridgeCfg = bigCityOfferBridgeConfig();
    const poolCursor = createPoolCursor(null, { firstIds: runState.justAddedIds });
    runState.justAddedIds = [];
    const sourceByPhone = new Map();

    const cardMsg = await sendCard(chatId, section('🏙️ Claim loop shuru…', [
      `📊 Sources: ${sum.total} · first-try: ${escapeHtml(sum.firstTry?.host || '')}`,
      `👤 Telegram: ${escapeHtml(tg.me || 'spare account')}`,
      'Pool scan chal raha hai…',
    ]), inlineKeyboard([[{ text: '⏹ Stop', callback_data: 'gd_stop' }]]));
    runState.cardChatId = chatId;
    runState.cardMessageId = cardMsg.message_id;
    runState.lastEditAt = 0;
    runState.lastHtml = '';

    const report = async (html) => {
      const now = Date.now();
      if (html === runState.lastHtml) return;
      if (now - runState.lastEditAt < 900) return;
      runState.lastEditAt = now;
      runState.lastHtml = html;
      await editCard(runState.cardChatId, runState.cardMessageId, html,
        inlineKeyboard([[{ text: '⏹ Stop', callback_data: 'gd_stop' }]]));
    };

    const getNextNumber = async ({ excludePhones, shouldAbort }) => {
      const r = await poolGetNextNumber({ excludePhones, poolCursor, timeoutMs: config.poolSourceTimeoutMs, shouldAbort });
      sourceByPhone.set(r.phone, r.source);
      runState.currentPhone = r.phone;
      return r;
    };

    const runClaim = async (phone, { report: claimReport, shouldAbort }) => {
      const source = sourceByPhone.get(phone);
      bridgeStatus.phase = 'claim';
      const res = await runBigCityOfferClaim({
        phone,
        otpProvider: makeOtpProvider(phone, source, { timeoutMs: 60_000 }),
        otpWatermark: makeOtpWatermark(phone, source),
        report: claimReport,
        shouldAbort,
        config: bridgeCfg,
      });
      bridgeStatus.phase = res.ok ? 'done' : 'failed';
      bridgeStatus.lastError = res.ok ? '' : String(res.reason || '');
      // Number "used" sirf tab jab wo @Bigcityofferbot ko bheja gaya ho
      // (res.numberSent). Bhejne se pehle fail (/start/menu/Claim Reward/
      // number prompt timeout) ho to number fresh rehta hai — 30-din
      // ledger me mat daalo, warna chhota pool (abhi ~15 numbers) bekaar
      // jal jata hai aur "number fetch nahi ho raha" dikhta hai.
      if (res.numberSent) {
        markPhoneUsed(phone);
      } else {
        console.log(`[Bot] 🏙️ number ${phone} bheja hi nahi gaya (${res.kind}) — fresh rehta hai, ledger me nahi daala`);
      }
      recordClaimResult({ ok: res.ok, rewardWon: (res.rewardWon || 0) > 0, reward: res.reward || '', error: res.ok ? '' : res.reason || '' });
      return res;
    };

    runBigCityOfferAutoClaims({
      getNextNumber,
      runClaim,
      report,
      shouldAbort: () => runState.stopRequested,
      config: bridgeCfg,
    }).then((summary) => {
      runState.running = false;
      runState.currentPhone = '';
      const stats = getStats();
      sendCard(chatId, section('🏙️ Claim loop khatam', [
        field('Processed', String(summary.processed)),
        field('Claims done', String(summary.claimsTotal)),
        field('Rewards won', String(summary.rewardsTotal)),
        field('Ruka', summary.stopped ? '⏹ Stop se' : (summary.lastError ? 'error se' : 'pool khatam')),
        summary.lastError ? field('Last error', escapeHtml(summary.lastError)) : '',
        field('Total (all time)', `processed ${stats.claimsProcessed} · done ${stats.claimsDone} · rewards ${stats.rewardsWon}`),
      ]), inlineKeyboard([
        [{ text: '▶️ Dobara shuru karo', callback_data: 'gd_claim_start' }],
        [{ text: '↩️ Home', callback_data: 'gd_home' }],
      ])).catch(() => {});
      console.log(`[Bot] 🏙️ claim loop khatam — processed ${summary.processed} · claims ${summary.claimsTotal} · rewards ${summary.rewardsTotal}${summary.stopped ? ' · STOP' : ''}`);
    }).catch((error) => {
      runState.running = false;
      runState.currentPhone = '';
      const msg = String(error?.message || error).slice(0, 240);
      sendCard(chatId, section('🏙️ Claim loop error ❌', [escapeHtml(msg)]),
        inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]])).catch(() => {});
      console.error(`[Bot] 🏙️ claim loop error: ${msg}`);
    });
  };

  const stopClaimLoop = async (chatId, messageId = 0) => {
    if (!runState.running) {
      await editOrSend(chatId, messageId, '⏹ Koi claim loop nahi chal raha.',
        inlineKeyboard([[{ text: '↩️ Home', callback_data: 'gd_home' }]]));
      return;
    }
    runState.stopRequested = true;
    await editOrSend(chatId, messageId, '⏹ Stop kar raha hoon — current claim safe point par rukega.',
      inlineKeyboard([[{ text: '📊 Status', callback_data: 'gd_status' }]]));
  };

  // ---- message handler ----
  bot.on('message', async (msg) => {
    try {
      if (!msg || !isOwner(msg)) return;
      const chatId = msg.chat.id;
      const text = String(msg.text || '').trim();

      // Document upload (Firebase TXT) — .txt file kabhi bhi bhejo, add ho jayegi.
      if (msg.document) {
        const pending = pendingInputs.get(chatId);
        const docName = String(msg.document.file_name || '');
        const docMime = String(msg.document.mime_type || '');
        const isTxt = /\.txt$/i.test(docName) || docMime === 'text/plain';
        if (isTxt || pending?.action === 'firebase_add') {
          pendingInputs.delete(chatId);
          try {
            const link = await bot.getFileLink(msg.document.file_id);
            const res = await fetch(link);
            const fileText = await res.text();
            await handleFirebaseAddInput(chatId, fileText, pending?.data?.returnTo || 'offer');
          } catch (e) {
            await sendCard(chatId, `❌ File padh nahi paya: ${escapeHtml(String(e?.message || e).slice(0, 160))}`);
          }
        } else {
          await sendCard(chatId, 'Ye file Firebase sources me add karne ke liye pehle 🔗 Links → ➕ Add Firebase (Bulk) kholo, phir .txt file bhejo.');
        }
        return;
      }

      if (!text) return;

      // Pending text input (login steps / Firebase add) pehle.
      const pending = pendingInputs.get(chatId);
      if (pending) {
        if (pending.action === 'firebase_add') {
          pendingInputs.delete(chatId);
          await handleFirebaseAddInput(chatId, text, pending.data?.returnTo || 'offer');
          return;
        }
        if (pending.action === 'wait_text') {
          if (pending.validate) {
            const check = pending.validate(text);
            if (!check.ok) {
              await sendCard(chatId, `❌ ${escapeHtml(check.error || 'Galat input — dobara bhejo.')}`);
              return;
            }
            pending.resolve(check.value, msg);
          } else {
            pending.resolve(text, msg);
          }
          return;
        }
      }

      // /start
      if (/^\/start\b/.test(text)) {
        cancelPendingInput(chatId, 'Naya /start — purana input cancel.');
        await showWelcome(chatId);
        return;
      }
      if (/^\/stop\b/.test(text)) {
        await stopClaimLoop(chatId);
        return;
      }
      if (/^\/status\b/.test(text)) {
        await showStatus(chatId);
        return;
      }

      // Reply keyboard routing
      switch (text) {
        case '📊 Status': await showStatus(chatId); return;
        case '▶️ Start All': await showOffer(chatId); return;
        case '🔗 Links': await showSources(chatId); return;
        case '📋 Logs': await showDiag(chatId); return;
        case '🎯 Hits': await showHits(chatId); return;
        case '⚙️ Settings': await showSettings(chatId); return;
        case '⏹ Stop All': await stopClaimLoop(chatId); return;
        case '🌐 Proxy': await showProxy(chatId); return;
        default: break;
      }

      // Chat me paste ki gayi Firebase URLs — bina add flow khole seedha add.
      if (textHasFirebaseUrls(text)) {
        await handleFirebaseAddInput(chatId, text, 'offer');
        return;
      }

      // Koi bhi aur text — halka hint.
      await sendCard(chatId, '👇 Menu neeche hai — button dabao. Gold Drop shuru karne ke liye ▶️ Start All dabao.', replyKeyboard());
    } catch (error) {
      console.error(`[Bot] message handler error: ${String(error?.message || error).slice(0, 200)}`);
    }
  });

  // ---- callback handler ----
  bot.on('callback_query', async (query) => {
    try {
      if (!query || !isOwner(query)) {
        await answerCb(query, 'Ye bot private hai.');
        return;
      }
      const chatId = query.message.chat.id;
      const messageId = query.message.message_id;
      const data = String(query.data || '');

      if (data === 'gd_home') { await answerCb(query); await showWelcome(chatId); return; }
      if (data === 'gd_offer') { await answerCb(query); await showOffer(chatId, messageId); return; }
      if (data === 'gd_status') { await answerCb(query); await showStatus(chatId, messageId); return; }
      if (data === 'gd_diag') { await answerCb(query); await showDiag(chatId, messageId); return; }
      if (data === 'gd_hits') { await answerCb(query); await showHits(chatId, messageId); return; }
      if (data === 'gd_settings') { await answerCb(query); await showSettings(chatId, messageId); return; }
      if (data === 'gd_stop') { await answerCb(query, 'Stop kar raha hoon…'); await stopClaimLoop(chatId, messageId); return; }

      if (data === 'gd_pool_start') {
        await answerCb(query);
        await showFirebaseAdd(chatId, messageId, 'offer');
        return;
      }
      if (data === 'gd_add_skip') {
        await answerCb(query);
        pendingInputs.delete(chatId);
        await showClaimStart(chatId, messageId);
        return;
      }
      if (data === 'gd_claim_start') {
        await answerCb(query, 'Claim loop shuru ho raha hai…');
        await startClaimLoop(chatId);
        return;
      }

      if (data === 'src_list') { await answerCb(query); await showSources(chatId, messageId); return; }
      if (data === 'src_add') {
        await answerCb(query);
        await showFirebaseAdd(chatId, messageId, 'sources');
        return;
      }
      if (data === 'src_txt_down') {
        await answerCb(query, 'TXT bana raha hoon…');
        const sources = listSources();
        const txt = sources.map((s) => s.url).join('\n') + '\n';
        await bot.sendDocument(chatId, Buffer.from(txt, 'utf8'), {}, { filename: 'firebase-sources.txt', contentType: 'text/plain' });
        return;
      }
      if (data === 'src_txt_up') {
        await answerCb(query);
        pendingInputs.set(chatId, { action: 'firebase_add', data: { returnTo: 'sources' }, resolve: null, reject: null, timer: null });
        await sendCard(chatId, section('⬆️ Upload TXT', [
          'Firebase URLs wali .txt file bhejo (ek line me ek URL).',
          'Ya URLs yahan type karke bhejo.',
        ]), inlineKeyboard([[{ text: '↩️ Back', callback_data: 'src_list' }]]));
        return;
      }
      if (data.startsWith('src_first_')) {
        const id = data.slice('src_first_'.length);
        const r = setFirstTrySource(id);
        await answerCb(query, r.ok ? 'First-try set ho gaya.' : (r.error || 'fail'));
        await showSources(chatId, messageId);
        return;
      }
      if (data.startsWith('src_del_')) {
        const id = data.slice('src_del_'.length);
        const r = removeSource(id);
        await answerCb(query, r.ok ? 'Source delete ho gaya.' : (r.error || 'fail'));
        await showSources(chatId, messageId);
        return;
      }
      if (data === 'src_devices') { await answerCb(query); await showDevicesPicker(chatId, messageId); return; }
      if (data.startsWith('src_dev_')) {
        await answerCb(query);
        await showDevices(chatId, messageId, data.slice('src_dev_'.length));
        return;
      }

      if (data === 'gd_numbers') { await answerCb(query); await showAllNumbers(chatId, messageId, 0, true); return; }
      if (data === 'nums_refresh') { await answerCb(query); await showAllNumbers(chatId, messageId, 0, true); return; }
      if (data.startsWith('nums_p_')) {
        await answerCb(query);
        const off = Number(data.slice('nums_p_'.length)) || 0;
        await showAllNumbers(chatId, messageId, off, false);
        return;
      }

      if (data === 'tg_account') { await answerCb(query); await showAccount(chatId, messageId); return; }
      if (data === 'tg_login') {
        await answerCb(query);
        runLoginFlow(chatId);
        return;
      }
      if (data === 'tg_login_cancel') {
        const flow = loginFlows.get(chatId);
        if (flow) {
          loginFlows.delete(chatId);
          cancelPendingInput(chatId, 'Login cancel kar diya.');
        } else {
          cancelPendingInput(chatId, 'Login cancel kar diya.');
        }
        await answerCb(query, 'Login cancel kar diya.');
        await showAccount(chatId, messageId);
        return;
      }
      if (data === 'tg_session_copy') {
        const cfg = getTelegramConfig();
        if (!cfg.session) {
          await answerCb(query, 'Session nahi hai — pehle login karo.', true);
          return;
        }
        await answerCb(query);
        await sendCard(chatId, section('📋 TELEGRAM_SESSION (env ke liye)', [
          'Ye string Railway → Variables me <code>TELEGRAM_SESSION</code> naam se daalo. Deploy ke baad dobara login nahi karna padega.',
          '',
          `<code>${escapeHtml(cfg.session)}</code>`,
          '',
          '⚠️ Ye poora account access hai — kisi ko mat bhejo, GitHub me mat daalo.',
        ]));
        return;
      }
      if (data === 'tg_session_reset') {
        await answerCb(query);
        try {
          const r = await clearTelegramSession();
          await disconnectTelegramUserClient().catch(() => {});
          await sendCard(chatId, section('🗑 Telegram session hata di', [
            r.removedFile ? 'Session file delete ho gayi.' : 'Session file nahi thi.',
            r.envSessionMayReturnAfterRestart ? '⚠️ Railway env me TELEGRAM_SESSION abhi bhi set hai — restart par wapas aa jayega. Env var bhi hatao.' : '',
          ]), telegramAccountKeyboard({ sessionPresent: false }));
        } catch (e) {
          await sendCard(chatId, `❌ Session hata nahi paya: ${escapeHtml(String(e?.message || e).slice(0, 160))}`);
        }
        await showAccount(chatId, messageId);
        return;
      }

      await answerCb(query, 'Unknown action.');
    } catch (error) {
      console.error(`[Bot] callback handler error: ${String(error?.message || error).slice(0, 200)}`);
      try { await answerCb(query, 'Error — dobara try karo.', true); } catch {}
    }
  });

  // ---- polling errors: 409 = doosra instance same token se chal raha hai ----
  bot.on('polling_error', (error) => {
    const msg = String(error?.message || error);
    if (/409/.test(msg)) {
      console.error('[Bot] ⚠️ Polling 409 Conflict — same BOT_TOKEN se doosra bot bhi chal raha hai (purana Railway service band karo, ya naya token lo).');
    } else {
      console.warn(`[Bot] polling error: ${msg.slice(0, 200)}`);
    }
  });

  bot.on('webhook_error', (error) => {
    console.error(`[Bot] webhook error: ${String(error?.message || error).slice(0, 200)}`);
  });

  return {
    bot,
    stop: async () => {
      try { await bot.stopPolling(); } catch {}
      try { await disconnectTelegramUserClient(); } catch {}
    },
    getRunState: () => ({ ...runState }),
    probeBridge: probeBigCityOfferBridge,
  };
}
