// ===== Telegram Control Bot UI (Telegraf) — Firebase OTP Engine =====
import { Markup } from 'telegraf';
import { verifyFirebaseSource } from './firebase-client.js';
import { REPORT_FILE, REPORT_KEY, formatPresenceReport, parsePresenceReport } from './firebase-presence-report.js';
import { readTextDocument } from './telegram-text-document.js';
import { parseCsvList, ZEPTO_DEFAULT_ACCESS_KEY } from './config.js';

function esc(s = '') {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function fmtDuration(sec = 0) {
  const s = Math.max(0, Math.round(sec));
  if (s >= 3600) return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m${s % 60}s`;
  return `${s}s`;
}

export function registerBotUi({
  bot, db, otpEngine = null, toingClient, getRuntimeConfig, fetchImpl = fetch,
  // ⚡ Provider registry — Toing / Blinkit. Dono same interface par hain,
  // isliye ek switch se poori pipeline badal jati hai.
  providers = null,
  getActiveProvider = null,
  getActiveProviderName = null,
}) {
  const providerList = providers || { toing: toingClient };
  const activeName = () => {
    try {
      if (getActiveProviderName) return getActiveProviderName();
      return String(getRuntimeConfig().otpProvider || 'toing').toLowerCase();
    } catch { return 'toing'; }
  };
  // Har provider ka apna label — har service alag pehchani jaye.
  const providerLabel = (name = activeName()) => {
    if (name === 'blinkit') return '⚡ Blinkit Pro';
    if (name === 'flipkart') return '🛒 Flipkart';
    if (name === 'swiggy') return '🍔 Swiggy';
    if (name === 'zepto') return '🛒 Zepto Pro';
    return '🌐 Toing';
  };
  // Dashboard/settings ki "key" line — sirf active provider ka zikr.
  const keyLabel = (name = activeName()) => {
    if (name === 'blinkit') return 'Blinkit Key';
    if (name === 'flipkart') return 'Flipkart';
    if (name === 'swiggy') return 'Swiggy Key';
    if (name === 'zepto') return 'Zepto Key';
    return 'Toing Keys';
  };
  const toingStats = () => toingClient?.getStats?.() || {};
  const keyCount = (name, cfg) => {
    if (name === 'blinkit') return cfg?.blinkitAccessKey ? 1 : 1; // built-in default bhi key hai
    if (name === 'swiggy') return cfg?.swiggyAccessKey ? 1 : 0;
    if (name === 'zepto') return (cfg?.zeptoAccessKey || ZEPTO_DEFAULT_ACCESS_KEY) ? 1 : 0;
    return toingStats().keysCount ?? 0;
  };

  // Key mask — poora key kabhi chat me wapas nahi.
  const maskKey = (k = '') => {
    const v = String(k || '').trim();
    if (!v) return 'not set';
    if (v.length <= 8) return '••••';
    return `${v.slice(0, 6)}…${v.slice(-4)}`;
  };
  const maskKeys = (list = []) => {
    const arr = Array.isArray(list) ? list.filter(Boolean) : [];
    if (!arr.length) return 'not set';
    return arr.map(maskKey).join(', ');
  };
  // Per-chat interactive state (setkey prompt / fb_add prompt)
  const chatModes = new Map(); // chatId -> { type: 'import'|'setkey'|'login'|'fb_add', ... }

  // Purane BLITZ/factory engines hata diye — ab sirf stream-based OTP engine.
  // Purane FirebaseManager se alag: isme lane-per-number 60s wait nahi hota.

  // FACTORY = 5-stage parallel pipeline. "already registered" yahan FAIL nahi,
  // ek alag MODE hai (login) — dono se session banta hai.

  // Firebase mode toggle — OTP ab sirf Firebase engine se aata hai
  // (Telegram OTP-bot slots hata diye gaye).
  async function switchFirebaseMode(enable) {
    const next = Boolean(enable);
    const wasRunning = Boolean(otpEngine?.running || db.getSetting('engineRunning', false));
    db.setSetting('firebaseMode', next);

    if (next) {
      if (wasRunning && otpEngine) {
        const res = await otpEngine.start();
        return { enabled: true, started: Boolean(res?.ok), reason: res?.reason || '' };
      }
      return { enabled: true, started: false, reason: '' };
    }

    if (otpEngine?.running) {
      await otpEngine.stop({ gracefulMs: 8_000 });
    }
    return { enabled: false, started: false, reason: '' };
  }

  const isOwner = (userId) => {
    const cfg = getRuntimeConfig();
    if (!cfg.ownerIds.length) return true;
    return cfg.ownerIds.includes(String(userId || ''));
  };

  bot.use(async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!isOwner(uid)) {
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery('⛔ Unauthorized — sirf owner control kar sakta hai.', { show_alert: true }).catch(() => {});
      } else if (ctx.message) {
        await ctx.reply(`⛔ Unauthorized. Your Telegram ID: <code>${esc(uid)}</code>`, { parse_mode: 'HTML' }).catch(() => {});
      }
      return;
    }
    return next();
  });

  // ── Dashboard Builder ──────────────────────────────────────────────────────
  function buildDashboard() {
    const cfg = getRuntimeConfig();
    const t = db.getThroughputStats(Date.now());
    const d = db.getDeliveryStats();
    const fbSnap = otpEngine ? otpEngine.getSnapshot() : {
      desiredRunning: false,
      running: false,
      activeLanes: 0,
      stages: {},
      currentSource: null,
      sourceIndex: 0,
      runSourcesTotal: 0,
      hotQueueSize: 0,
      currentPoolSize: 0,
      currentUnseenSize: 0,
      createdInRun: 0,
      skippedRegisteredInRun: 0,
      otpTimeoutsInRun: 0,
      lastError: '',
      health: db.getFirebaseHealthSummary(),
    };
    const fbMode = Boolean(cfg.firebaseMode);
    const presenceLine = formatPresenceReport(db.getSetting(REPORT_KEY));

    const isEngineRunning = fbSnap.desiredRunning;
    const rateStatus = !isEngineRunning
      ? '⏸ STOPPED'
      : t.rate1m >= cfg.targetAccountsPerMin
        ? '🟢 ON TARGET'
        : t.rate5m >= cfg.targetAccountsPerMin
          ? '🟢 STEADY'
          : fbSnap.activeLanes > 0
            ? '🟡 RUNNING'
            : '🔴 IDLE';

    const fbStageLine = Object.entries(fbSnap.stages || {})
      .filter(([, c]) => c > 0)
      .map(([k, c]) => `${k}:${c}`)
      .join(' · ');

    const lines = [
      `🔥 <b>TOING PRO — FIREBASE FRESH-ONLY</b>  [${rateStatus}]`,
      ``,
      `⚡ <b>Throughput:</b> <code>${t.rate1m}/min</code> (1m) · <code>${t.rate5m}/min</code> (5m) · <code>${t.rate15m}/min</code> (15m)`,
      `📦 <b>Total Created:</b> <code>${t.totalSessions}</code> (1h: <code>${t.last1h}</code> · run: <code>${fbSnap.createdInRun}</code>) · <b>Cooldown:</b> <code>${t.usedByService?.[activeName()] ?? 0}</code>`,
      `🚫 <b>Already-Registered Auto-Skip:</b> <b>ON ✅</b> (run skipped: <code>${fbSnap.skippedRegisteredInRun}</code> · 5m: <code>${t.alreadyRegistered5m || 0}</code>)`,
      `🔍 <b>5m Drops:</b> ⏱ OTP Timeout <code>${t.timeouts5m || 0}</code> · ❌ Fail <code>${(t.sendFails5m || 0) + (t.verifyFails5m || 0) + (t.checkFails5m || 0)}</code>`,
      ``,
      `🔥 <b>Saved Firebase databases:</b> <code>${fbSnap.health.total}</code> (🟢 ${fbSnap.health.live} live · ⏳ ${fbSnap.health.quarantined} quar · ⚪ ${fbSnap.health.neverTried} new)`,
      presenceLine,
      fbSnap.currentSource
        ? `📡 <b>Active DB:</b> <code>${esc(fbSnap.currentSource.name)}</code> (${fbSnap.sourceIndex}/${fbSnap.runSourcesTotal}) · Pool: <code>${fbSnap.currentUnseenSize}/${fbSnap.currentPoolSize}</code> · HotQ: <code>${fbSnap.hotQueueSize}</code>`
        : `📡 <b>Active DB:</b> <i>${fbSnap.desiredRunning ? 'Loading / scanning...' : 'Stopped'}</i>`,
      `⚡ <b>FB Lanes:</b> <code>${fbSnap.activeLanes}/${cfg.firebaseConcurrency}</code> · <b>FB OTP Timeout:</b> <code>${Math.round(cfg.firebaseOtpTimeoutMs / 1000)}s</code>`,
      fbStageLine ? `🔄 <b>Stages:</b> <code>${esc(fbStageLine)}</code>` : '',
      `📤 <b>Delivery Queue:</b> <code>${d.pending}</code> pending · <code>${d.sent}</code> sent · <code>${d.failed}</code> failed`,
      `🔑 <b>${keyLabel()}:</b> <code>${keyCount(activeName(), cfg)}</code> · <b>HTTP Gate:</b> <code>${toingStats().semaphore?.active ?? 0}/${toingStats().semaphore?.limit ?? 0}</code> (429: ${toingStats().rateLimited429 ?? 0})`,
    ].filter(Boolean);

    const rows = [
      [
        fbSnap.desiredRunning
          ? Markup.button.callback('🛑 STOP FIREBASE', 'act_fb_stop')
          : Markup.button.callback('🚀 START FIREBASE', 'act_fb_start'),
        Markup.button.callback('🔄 Refresh', 'act_dash'),
      ],
      [
        Markup.button.callback(
          fbMode ? '🔥 Firebase Mode: ON ✅' : '🔥 Firebase Mode: OFF',
          'act_toggle_fb_mode'
        ),
        Markup.button.callback(`🔥 FB Panel (${fbSnap.health.total} DBs)`, 'act_fb_panel'),
        Markup.button.callback('🏭 OTP ENGINE', 'engine_panel'),
        Markup.button.callback(providerLabel(), 'provider_panel'),
      ],
      [
        Markup.button.callback('⚙️ Settings', 'act_settings'),
        Markup.button.callback('📦 Export Last 50', 'act_export_50'),
      ],
      [
        Markup.button.callback('📜 Number Log', 'act_logs'),
        Markup.button.callback('🧊 Cooldowns', 'act_cooldowns'),
      ],
    ];

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  async function editOrReply(ctx, text, extra) {
    if (ctx.callbackQuery) {
      try {
        await ctx.editMessageText(text, extra);
        return;
      } catch (err) {
        if (/message is not modified/i.test(String(err?.message || ''))) return;
      }
    }
    await ctx.reply(text, extra).catch(() => {});
  }

  // ── Number Log View (Exact Reason For Every Number) ───────────────────────
  function buildNumberLogView(limit = 22) {
    const summary = db.getNumberEventSummary(5 * 60_000);
    const events = db.getRecentNumberEvents(limit);
    const r = summary.byReason || {};

    const lines = [
      `📜 <b>NUMBER LOG — HAR NUMBER KA EXACT REASON</b>`,
      ``,
      `📊 <b>Last 5 Min Breakdown (${summary.total} events):</b>`,
      `• ✅ Created New: <code>${r.created_new || 0}</code>` + (r.created_existing ? ` · Existing: <code>${r.created_existing}</code>` : ''),
      `• 🚫 Already Registered (OTP nahi bheja): <code>${r.already_registered || 0}</code>`,
      `• 🔁 Used / Cooldown / Seed Skip: <code>${r.used_cooldown || 0}</code>`,
      `• 🔒 In-Flight Duplicate (doosra slot): <code>${r.in_flight || 0}</code> · Bot Dup: <code>${r.bot_duplicate || 0}</code>`,
      `• ⏱ OTP Timeout: <code>${r.otp_timeout || 0}</code> · ❌ Send/Verify Fail: <code>${(r.send_otp_failed || 0) + (r.verify_failed || 0) + (r.check_mobile_failed || 0)}</code>`,
      ``,
      `🧾 <b>Latest ${events.length} Numbers:</b>`,
    ];

    if (!events.length) {
      lines.push('<i>Abhi tak koi number event record nahi hua hai.</i>');
    } else {
      const iconFor = (ev) => {
        if (ev.outcome === 'ok') return '✅';
        if (ev.reason === 'already_registered') return '🚫';
        if (ev.reason === 'used_cooldown' || ev.reason === 'in_flight' || ev.reason === 'bot_duplicate') return '🔁';
        if (ev.reason === 'otp_timeout') return '⏱';
        if (ev.outcome === 'claim_fail') return '⚠️';
        return '❌';
      };
      const now = Date.now();
      for (const ev of events) {
        const ageSec = Math.max(0, Math.round((now - Number(ev.created_at || now)) / 1000));
        const ageTxt = fmtDuration(ageSec);
        const phoneTxt = ev.phone ? `<code>${esc(ev.phone)}</code>` : '<i>no-phone</i>';
        const reasonTxt = esc(ev.reason || ev.outcome);
        const detailTxt = ev.detail ? ` — ${esc(ev.detail.slice(0, 68))}` : '';
        lines.push(`${iconFor(ev)} <b>#${ev.slot_no}</b> ${phoneTxt} [<code>${reasonTxt}</code>]${detailTxt} <i>(${ageTxt} ago)</i>`);
      }
    }

    const rows = [
      [
        Markup.button.callback('🔄 Refresh Log', 'act_logs'),
        Markup.button.callback('🧊 Cooldowns', 'act_cooldowns'),
        Markup.button.callback('🏠 Dashboard', 'act_dash'),
      ],
    ];

    return {
      text: lines.join('\n').slice(0, 3950),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  // ── Cooldowns View (Clear Breakdown + 1-Tap Controls) ──────────────────────
  // Har service ka DB ALAG hai. Panel SIRF active provider dikhata hai — doosri
  // service ka naam, counter ya comparison kahin nahi. (Owner: "jab blinkit
  // toggle on kardu ... koi lena dena nahi ... likhne ki bhi zarurat nahi".)
  function buildCooldownsView({ confirmAll = false } = {}) {
    const svc = activeName();
    const bd = db.getCooldownBreakdown(Date.now(), { service: svc });
    const tempCount = (bd.otp_timeout_cool || 0) + (bd.send_otp_blocked || 0);

    const lines = [
      `🧊 <b>COOLDOWNS — ${providerLabel(svc).toUpperCase()}</b>`,
      ``,
      `📱 <b>Number Cooldown Pool (Total: <code>${bd.total || 0}</code>)</b>`,
      `<i>Ye numbers isliye skip hote hain taaki OTP &amp; time waste na ho:</i>`,
      `• ✅ <b>extracted</b> (banaye hue accounts, 30d): <code>${bd.extracted || 0}</code>`,
      `• 🚫 <b>already_registered</b> (pehle se reg, 30d): <code>${bd.already_registered || 0}</code>`,
      `• ⛔ <b>suspended</b> (account suspended, 30d): <code>${bd.suspended || 0}</code>`,
      `• 📦 <b>seed</b> (purane JSON backups, 30d): <code>${bd.seed || 0}</code>`,
      `• ⏱ <b>otp_timeout_cool</b> (OTP sach me nahi aaya, ${getRuntimeConfig().otpTimeoutCooldownMin ?? 10}m): <code>${bd.otp_timeout_cool || 0}</code>`,
      `• 🛑 <b>send_otp_blocked</b> (limit, 2h): <code>${bd.send_otp_blocked || 0}</code>`,
      `• ❌ <b>engine_fail</b> (10m): <code>${bd.engine_fail || 0}</code>`,
      bd.other ? `• 🔹 <b>other</b>: <code>${bd.other}</code>` : '',
    ].filter(Boolean);

    // Koi service-switch button nahi — panel sirf active provider ka hai.
    // Provider badalna ho to /provider se karo.
    const rows = [
      [
        Markup.button.callback(`🧹 Clear Temp (${tempCount})`, 'cool_clear_temp'),
        Markup.button.callback(`🚫 Clear Already-Reg (${bd.already_registered || 0})`, 'cool_clear_reg'),
      ],
      [
        Markup.button.callback(`📦 Clear Seed (${bd.seed || 0})`, 'cool_clear_seed'),
      ],
      confirmAll
        ? [
          Markup.button.callback(`⚠️ YES, CLEAR ALL ${svc.toUpperCase()}`, 'cool_clear_all_yes'),
          Markup.button.callback('❌ Cancel', 'act_cooldowns'),
        ]
        : [
          Markup.button.callback(`🗑 Clear ALL ${svc.toUpperCase()} Cooldowns`, 'cool_clear_all_ask'),
        ],
      [
        Markup.button.callback('🔄 Refresh', 'act_cooldowns'),
        Markup.button.callback('🏠 Dashboard', 'act_dash'),
      ],
    ];

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  // ── 🔥 Firebase Fresh-Only Control Panel & Sources UI ─────────────────────
  function buildFirebasePanelView({ confirmDeleteAll = false } = {}) {
    const cfg = getRuntimeConfig();
    const fbSnap = otpEngine ? otpEngine.getSnapshot() : {
      desiredRunning: false,
      running: false,
      activeLanes: 0,
      stages: {},
      currentSource: null,
      sourceIndex: 0,
      runSourcesTotal: 0,
      hotQueueSize: 0,
      currentPoolSize: 0,
      currentUnseenSize: 0,
      createdInRun: 0,
      skippedRegisteredInRun: 0,
      otpTimeoutsInRun: 0,
      lastError: '',
      health: db.getFirebaseHealthSummary(),
    };
    const fbMode = Boolean(cfg.firebaseMode);
    const h = fbSnap.health;
    const primary = db.listFirebaseSources().find((s) => s.primary) || null;
    const stageStr = Object.entries(fbSnap.stages || {})
      .filter(([, c]) => c > 0)
      .map(([k, c]) => `${k}:${c}`)
      .join(' · ');

    const lines = [
      `🔥 <b>FIREBASE FRESH-ONLY REGISTRATION</b>`,
      ``,
      `🔘 <b>Firebase Mode:</b> <b>${fbMode ? 'ON ✅ (Active)' : 'OFF'}</b>`,
      `🚫 <b>Already-Registered Rule:</b> <b>Hamesha SKIP ✅</b> (sirf FRESH <code>is_new=true</code> par OTP &amp; signup)`,
      `⚡ <b>Engine:</b> <b>${fbSnap.desiredRunning ? `RUNNING (${fbSnap.activeLanes}/${cfg.firebaseConcurrency} lanes)` : 'STOPPED'}</b> · <b>FB OTP:</b> <code>${Math.round((cfg.firebaseOtpProbeMs ?? 25_000) / 1000)}s probe</code> → <code>${Math.round(cfg.firebaseOtpTimeoutMs / 1000)}s</code> (jo DB OTP de chuka hai uske liye full wait)`,
      stageStr ? `🔄 <b>Stages:</b> <code>${esc(stageStr)}</code>` : '',
      `📊 <b>This Run:</b> ✅ Fresh Created <code>${fbSnap.createdInRun}</code> · 🚫 Reg Skipped <code>${fbSnap.skippedRegisteredInRun}</code> · ⏱ Timeout <code>${fbSnap.otpTimeoutsInRun}</code>`,
      ``,
      `🗂 <b>Saved Firebase databases:</b> <code>${h.total}</code> (🟢 ${h.live} live · ⏳ ${h.quarantined} quar · ❌ ${h.failed} fail · ⚪ ${h.neverTried} new)`,
      `📬 <b>OTP delivery proof:</b> ✅ <code>${h.otpProven || 0}</code> DBs ne asli OTP diya · ⛔ <code>${h.otpDead || 0}</code> DBs OTP hi nahi dete (auto-demote 45m)`,
      `<i>Sirf "pool load hua" kaafi nahi — asli test OTP aana hai. Jo DB OTP nahi deta wo peeche chala jata hai, aur jo device inbox me SMS nahi bhejta wo 30m skip hota hai.</i>`,
      formatPresenceReport(db.getSetting(REPORT_KEY)),
      `Count update: owner DM mein <code>${REPORT_FILE}</code> bhejo. Pehli line <code>status</code>, phir har distinct number ke liye sirf <code>active</code>, <code>inactive</code> ya <code>unknown</code>, ek per line. Numbers ya URLs nahi.`,
      primary ? `⭐ <b>First-Try Source:</b> <code>${esc(primary.name)}</code>` : `⚠️ <i>Koi Firebase source added nahi — Add Firebase (Bulk) se daalo.</i>`,
      fbSnap.currentSource
        ? `📡 <b>Now Scanning:</b> <code>${esc(fbSnap.currentSource.name)}</code> (${fbSnap.sourceIndex}/${fbSnap.runSourcesTotal}) · Unseen <code>${fbSnap.currentUnseenSize}/${fbSnap.currentPoolSize}</code> · HotQ <code>${fbSnap.hotQueueSize}</code>`
        : '',
      fbSnap.lastError ? `⚠️ <b>Last Error:</b> <code>${esc(fbSnap.lastError)}</code>` : '',
    ].filter(Boolean);

    const rows = [
      [
        Markup.button.callback(
          fbMode ? '🔥 Firebase Mode: ON ✅ (Tap OFF)' : '🔥 Firebase Mode: OFF (Tap ON)',
          'act_toggle_fb_mode'
        ),
      ],
      [
        fbSnap.desiredRunning
          ? Markup.button.callback('🛑 STOP FIREBASE', 'act_fb_stop')
          : Markup.button.callback('🚀 START FIREBASE', 'act_fb_start'),
        Markup.button.callback('🔄 Refresh', 'act_fb_panel'),
      ],
      [
        Markup.button.callback(`⚡ 5`, 'fb_lanes_5'),
        Markup.button.callback(`⚡ 12`, 'fb_lanes_12'),
        Markup.button.callback(`⚡ 20`, 'fb_lanes_20'),
        Markup.button.callback(`⚡ 30`, 'fb_lanes_30'),
      ],
      [
        Markup.button.callback(`⏱ 30s`, 'fb_otp_30000'),
        Markup.button.callback(`⏱ 45s`, 'fb_otp_45000'),
        Markup.button.callback(`⏱ 60s`, 'fb_otp_60000'),
        Markup.button.callback(`⏱ 90s`, 'fb_otp_90000'),
      ],
      [
        Markup.button.callback(`📋 Sources (${h.total})`, 'fb_sources_page_1'),
        Markup.button.callback('➕ Add Firebase (Bulk)', 'fb_src_add'),
      ],
      [
        Markup.button.callback('♻️ Reset FB Health', 'fb_src_reset_health'),
        confirmDeleteAll
          ? Markup.button.callback('⚠️ YES, DELETE ALL FB', 'fb_src_del_all_yes')
          : Markup.button.callback('🗑 Delete All FB', 'fb_src_del_all_ask'),
      ],
      [
        Markup.button.callback('🏠 Dashboard', 'act_dash'),
      ],
    ];

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  function buildFirebaseSourcesPage(page = 1) {
    const list = db.listFirebaseRunSources();
    const perPage = 10;
    const totalPages = Math.max(1, Math.ceil(list.length / perPage));
    const cur = Math.min(totalPages, Math.max(1, Number(page) || 1));
    const slice = list.slice((cur - 1) * perPage, cur * perPage);
    const now = Date.now();

    const lines = [
      `📋 <b>FIREBASE SOURCES</b> — Page ${cur}/${totalPages} (${list.length} total)`,
      `<i>✅ = asli OTP de chuka (sabse pehle). ⛔ = pool load hota hai par OTP nahi deta (45m demote). Fail/empty DBs 30m quarantine me.</i>`,
      '',
    ];
    if (!slice.length) {
      lines.push('<i>Koi Firebase source nahi hai — ➕ Add Firebase (Bulk) se add karo.</i>');
    } else {
      for (const s of slice) {
        const isQuar = Number(s.quarantinedUntil) > now;
        const otpDead = Number(s.otpQuarantinedUntil) > now;
        const otpProven = Number(s.otpOkCount) > 0;
        const killed = isQuar || otpDead;
        const icon = killed ? '⏳' : otpProven ? '✅' : s.lastOkAt > 0 ? '🟢' : s.failCount > 0 ? '❌' : '⚪';
        const star = s.primary ? '⭐ ' : '';
        const meta = otpDead
          ? `no OTP ${fmtDuration((s.otpQuarantinedUntil - now) / 1000)}`
          : isQuar
            ? `quar ${fmtDuration((s.quarantinedUntil - now) / 1000)}`
            : otpProven
              ? `OTP ✓${s.otpOkCount}${s.otpBestLatencyMs ? ` · ${(s.otpBestLatencyMs / 1000).toFixed(1)}s` : ''}`
              : s.latencyMs
                ? `pool ${s.latencyMs}ms`
                : 'untested';
        lines.push(`${icon} ${star}<b>${esc(s.name)}</b> · <code>${esc(meta)}</code>${s.hasAuth ? ' 🔐' : ''}`);
      }
    }

    const rows = [];
    for (let i = 0; i < slice.length; i += 2) {
      const pair = slice.slice(i, i + 2).map((s) =>
        Markup.button.callback(`${s.primary ? '⭐ ' : ''}${s.name.slice(0, 14)}`, `fb_src_view_${s.id}_${cur}`)
      );
      rows.push(pair);
    }

    const nav = [];
    if (cur > 1) nav.push(Markup.button.callback('⬅️ Prev', `fb_sources_page_${cur - 1}`));
    nav.push(Markup.button.callback('🔄', `fb_sources_page_${cur}`));
    if (cur < totalPages) nav.push(Markup.button.callback('Next ➡️', `fb_sources_page_${cur + 1}`));
    rows.push(nav);
    rows.push([
      Markup.button.callback('➕ Add Bulk', 'fb_src_add'),
      Markup.button.callback('🔥 FB Panel', 'act_fb_panel'),
    ]);

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  function buildFirebaseSourceDetail(id, backPage = 1, verifyNote = '') {
    const s = db.getFirebaseSource(id);
    if (!s) {
      return {
        text: '❌ Firebase source nahi mila.',
        extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('⬅️ Back', `fb_sources_page_${backPage}`)]]) },
      };
    }
    const now = Date.now();
    const isQuar = Number(s.quarantinedUntil) > now;
    const lines = [
      `🔥 <b>FIREBASE SOURCE — ${esc(s.name)}</b>`,
      `🔗 <code>${esc(s.url)}</code>`,
      `⭐ Primary: <b>${s.primary ? 'YES' : 'NO'}</b> · 🔐 Auth: <b>${s.hasAuth ? 'SET' : 'Open/None'}</b>`,
      `🩺 Health: <b>${isQuar ? `Quarantined (${fmtDuration((s.quarantinedUntil - now) / 1000)} left)` : s.lastOkAt > 0 ? 'LIVE ✅' : 'Untested'}</b>`,
      `📊 OK: <code>${s.okCount}</code> · Fail: <code>${s.failCount}</code> · Latency: <code>${s.latencyMs || 0}ms</code>`,
      s.lastError ? `⚠️ Last error: <code>${esc(s.lastError)}</code>` : '',
      verifyNote ? `\n${verifyNote}` : '',
    ].filter(Boolean);

    const rows = [
      [
        Markup.button.callback('⭐ Set First-Try', `fb_src_primary_${s.id}_${backPage}`),
        Markup.button.callback('🧪 Verify Now', `fb_src_verify_${s.id}_${backPage}`),
      ],
      [
        Markup.button.callback('🗑 Delete Source', `fb_src_del_${s.id}_${backPage}`),
        Markup.button.callback('⬅️ Back', `fb_sources_page_${backPage}`),
      ],
    ];

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  // ── Settings View ──────────────────────────────────────────────────────────
  function buildSettingsView() {
    const cfg = getRuntimeConfig();
    const fbHealth = db.getFirebaseHealthSummary();
    const maskedKeys = cfg.toingAccessKeys.map((k) => k.length > 8 ? `${k.slice(0, 6)}…${k.slice(-4)}` : k).join(', ');
    const lines = [
      `⚙️ <b>TOING SETTINGS</b>`,
      ``,
      `🔥 Firebase Fresh-Only Mode: <b>${cfg.firebaseMode ? `ON ✅ (${fbHealth.total} DBs, Already-Reg AUTO SKIP)` : `OFF (${fbHealth.total} DBs ready)`}</b>`,
      `🆕 TG Bot Skip Registered: <b>${cfg.skipRegistered === true ? 'ON (Fresh Only)' : 'OFF ✅ (New + Registered Sab Par OTP)'}</b>`,
      `⏱ OTP Fast-Fail Timeout: <code>${Math.round(cfg.otpTimeoutMs / 1000)}s</code> (FB: <code>${Math.round(cfg.firebaseOtpTimeoutMs / 1000)}s</code>)`,
      `🚦 Toing HTTP Concurrency: <code>${cfg.toingHttpConcurrency}</code>`,
      `🔑 API Keys — ${activeName() === 'blinkit' ? 'Blinkit' : (activeName() === 'zepto' ? 'Zepto' : 'Toing')}: <code>${esc(
        activeName() === 'blinkit' ? maskKey(cfg.blinkitAccessKey)
          : (activeName() === 'zepto' ? maskKey(cfg.zeptoAccessKey || '') : maskedKeys),
      )}</code>`,
      `📤 Delivery Chat: <code>${esc(cfg.deliveryChatId || cfg.primaryOwnerId || 'owner DM')}</code>`,
      `🔄 Auto-Resume on Restart: <b>${cfg.autoResume ? 'ON' : 'OFF'}</b>`,
      ``,
      `<i>Commands:</i>`,
      `• <code>/firebase</code> — 🔥 Firebase Fresh-Only mode &amp; 400+ DB sources control`,
      `• <code>/engine</code> — 🏭 <b>OTP ENGINE</b> panel (Firebase streaming)`,
      `• <code>/enginestart</code> — ▶️ START karo (bas ek button)`,
      `• <code>/enginestop</code> — 🛑 Turant rok do`,
      `• <code>/cooldowns</code> — Cooldown breakdown &amp; clear controls`,
      `• <code>/logs</code> — Har number ka skip/drop/success exact reason dekho`,
      `• <code>/setkey</code> — 🔑 <b>API Keys</b> panel (Toing / Blinkit / Zepto choos ke key set karo)`,
      `• <code>/setkey blinkit BLKP-...</code> · <code>/setkey zepto ZPT-...</code> · <code>/setkey toing TNG-...</code>`,
      `• <code>/session 9876543210</code> — Fetch saved .json by phone`,
      `• <code>/retry_deliveries</code> — Retry any failed file deliveries`,
    ];

    const rows = [
      [
        Markup.button.callback(
          cfg.firebaseMode ? '🔥 Firebase Mode: ON ✅' : '🔥 Firebase Mode: OFF',
          'act_toggle_fb_mode'
        ),
        Markup.button.callback(`🔥 FB Sources (${fbHealth.total})`, 'act_fb_panel'),
      ],
      [
        Markup.button.callback(
          `🆕 Skip Registered: ${cfg.skipRegistered === true ? 'ON' : 'OFF ✅'}`,
          'cfg_toggle_skip_reg'
        ),
      ],
      [
        Markup.button.callback(`⏱ 20s`, 'cfg_otp_20000'),
        Markup.button.callback(`⏱ 26s`, 'cfg_otp_26000'),
        Markup.button.callback(`⏱ 30s`, 'cfg_otp_30000'),
        Markup.button.callback(`⏱ 40s`, 'cfg_otp_40000'),
      ],
      [
        Markup.button.callback('🚦 HTTP 15', 'cfg_http_15'),
        Markup.button.callback('🚦 HTTP 20', 'cfg_http_20'),
        Markup.button.callback('🚦 HTTP 30', 'cfg_http_30'),
        Markup.button.callback('🚦 HTTP 40', 'cfg_http_40'),
      ],
      [
        Markup.button.callback(`🔄 AutoResume: ${cfg.autoResume ? 'ON' : 'OFF'}`, 'cfg_toggle_resume'),
      ],
      [
        Markup.button.callback('🔑 API Keys (Toing / Blinkit)', 'act_keys_panel'),
        Markup.button.callback('🏠 Dashboard', 'act_dash'),
      ],
    ];

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) },
    };
  }

  // ── 🔑 API KEY PANEL ───────────────────────────────────────────────────────
  // Owner: "agar key set karu then option ayega blinkit aur toing ka then jo
  // choose karke jispar key dalunga wo key save hojayega"
  //
  // Yahan DONO providers dikhte hain (ye ek hi jagah hai jahan dono ka zikr
  // jaayiz hai — key kis provider ki hai wo chunna hai). Jo chuna, usi ke
  // liye key save hoti hai; doosri service ki key bilkul nahi chhui jaati.
  function buildKeyPanel() {
    const cfg = getRuntimeConfig();
    const toingKeys = Array.isArray(cfg.toingAccessKeys) ? cfg.toingAccessKeys : [];
    const lines = [
      '🔑 <b>API KEYS</b>',
      '',
      `🌐 <b>Toing</b> — ${toingKeys.length} key(s)`,
      `   <code>${esc(maskKeys(toingKeys))}</code>`,
      '',
      `⚡ <b>Blinkit Pro</b>`,
      `   <code>${esc(maskKey(cfg.blinkitAccessKey))}</code>`,
      cfg.blinkitAccessKey ? '' : '   <i>built-in default key use ho rahi hai</i>',
      '',
      `🍔 <b>Swiggy</b>`,
      `   <code>${esc(maskKey(cfg.swiggyAccessKey))}</code>`,
      '',
      `🛒 <b>Zepto Pro</b>`,
      `   <code>${esc(maskKey(cfg.zeptoAccessKey || ZEPTO_DEFAULT_ACCESS_KEY))}</code>`,
      (cfg.zeptoAccessKey && cfg.zeptoAccessKey !== ZEPTO_DEFAULT_ACCESS_KEY)
        ? '' : '   <i>built-in default key use ho rahi hai</i>',
      '',
      '<i>Neeche se provider chuno, phir key bhejo.</i>',
    ].filter((l) => l !== '');

    const rows = [
      [
        Markup.button.callback('🌐 Set Toing Key', 'key_pick_toing'),
        Markup.button.callback('⚡ Set Blinkit Key', 'key_pick_blinkit'),
      ],
      [
        Markup.button.callback('🍔 Set Swiggy Key', 'key_pick_swiggy'),
        Markup.button.callback('🛒 Set Zepto Key', 'key_pick_zepto'),
      ],
      [
        Markup.button.callback('🗑 Clear Blinkit Key', 'key_clear_blinkit'),
        Markup.button.callback('🗑 Clear Zepto Key', 'key_clear_zepto'),
        Markup.button.callback('🔄 Refresh', 'act_keys_panel'),
      ],
      [Markup.button.callback('⚙️ Settings', 'act_settings'), Markup.button.callback('🏠 Dashboard', 'act_dash')],
    ];

    return { text: lines.join('\n'), extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) } };
  }

  // provider chunne ke baad key ka intezaar — provider chatMode me yaad rehta hai
  async function promptForKey(ctx, provider) {
    const raw = String(provider || '').toLowerCase();
    const svc = ['blinkit', 'swiggy', 'zepto'].includes(raw) ? raw : 'toing';
    chatModes.set(String(ctx.chat.id), { type: 'setkey', provider: svc });
    let hint;
    if (svc === 'blinkit') {
      hint = 'Blinkit key <code>BLKP-XXXX-XXXX-XXXX-XXXX</code> jaisi hoti hai.\nBhoolo mat: Blinkit key <b>sirf Blinkit</b> par save hogi.';
    } else if (svc === 'swiggy') {
      hint = 'Koi bhi Swiggy key bhejo (e.g. <code>SWG-XXXX-XXXX-XXXX</code>).\nYe key <b>sirf Swiggy</b> par save hogi (turant live lagu).';
    } else if (svc === 'zepto') {
      hint = 'Zepto (zzbot) key <code>ZPT-XXXX-XXXX-XXXX-XXXX</code> jaisi hoti hai.\nYe key <b>sirf Zepto</b> par save hogi.';
    } else {
      hint = 'Toing key <code>TNG-XXXX-XXXX-XXXX</code> jaisi hoti hai (multiple ho to comma se).\nYe key <b>sirf Toing</b> par save hogi.';
    }
    await ctx.reply([
      `🔑 <b>${providerLabel(svc)} key bhejo</b>`,
      '',
      hint,
      '',
      '<i>Cancel: /cancel</i>',
    ].join('\n'), { parse_mode: 'HTML' });
  }

  // Key save — sirf chuni hui service par.
  function saveProviderKey(provider, rawText) {
    const raw = String(provider || '').toLowerCase();
    const svc = ['blinkit', 'swiggy', 'zepto'].includes(raw) ? raw : 'toing';
    const keys = parseCsvList(rawText);
    if (!keys.length) return { ok: false, reason: 'no_key', service: svc };

    if (svc === 'zepto') {
      // Zepto single key — yaad rakho: Zepto ki key SIRF Zepto par.
      const key = keys[0];
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{5,127}$/.test(key)) {
        return { ok: false, reason: 'bad_format', service: svc, key };
      }
      db.setSetting('zeptoAccessKey', key);
      try { providerList.zepto?.refreshKey?.(); } catch { /* ignore */ }
      return { ok: true, service: svc, count: 1, key };
    }

    if (svc === 'blinkit') {
      // Blinkit single key — purani key replace hoti hai.
      const key = keys[0];
      if (!/^BLKP-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/i.test(key)) {
        return { ok: false, reason: 'bad_format', service: svc, key };
      }
      db.setSetting('blinkitAccessKey', key);
      return { ok: true, service: svc, count: 1, key };
    }

    if (svc === 'swiggy') {
      const key = keys[0];
      db.setSetting('swiggyAccessKey', key);
      try { providerList.swiggy?.refreshKey?.(); } catch { /* ignore */ }
      return { ok: true, service: svc, count: 1, key };
    }

    db.setSetting('toingAccessKeys', keys);
    return { ok: true, service: svc, count: keys.length, key: keys[0] };
  }

  // ── Commands ───────────────────────────────────────────────────────────────
  bot.start(async (ctx) => {
    chatModes.delete(String(ctx.chat.id));
    // Auto-record primary delivery chat if none set yet
    if (!db.getSetting('deliveryChatId') && !getRuntimeConfig().deliveryChatId) {
      db.setSetting('deliveryChatId', String(ctx.chat.id));
    }
    const { text, extra } = buildDashboard();
    await ctx.reply(text, extra);
  });

  bot.command(['status', 'stats'], async (ctx) => {
    const { text, extra } = buildDashboard();
    await ctx.reply(text, extra);
  });

  bot.command(['firebase', 'fb'], async (ctx) => {
    const { text, extra } = buildFirebasePanelView();
    await ctx.reply(text, extra);
  });

  // ── FACTORY: 5-stage parallel registration pipeline ─────────────────────
  // Panel ka maqsad: ek nazar me dikhe ki kaun SENDING me hai, kaun RECEIVING
  // me, kaun EXPORTING me — sab ek saath.

  // 🏭 OTP ENGINE — stream based (purane factory/blitz hata diye)
  // ═══════════════════════════════════════════════════════════════════════
  function buildEnginePanel() {
    const snap = otpEngine?.getSnapshot?.() || null;
    const cfg = getRuntimeConfig();
    const lines = ['🏭 <b>OTP ENGINE</b> — Firebase streaming', ''];

    if (!snap) {
      lines.push(
        '<i>Panels par live connection khula rehta hai. OTP aaya → turant mila.</i>',
        '<i>Koi polling nahi, koi 45s budget nahi, koi timeout storm nahi.</i>',
        '',
        '<code>NU MBER → send_otp → [STREAM] OTP → verify → export JSON</code>',
        '',
        '🔑 <b>already registered = skip NAHI</b> (login mode)',
        '',
        `⚙️ senders ${cfg.engineSendWorkers || 8} · verifiers ${cfg.engineVerifyWorkers || 6}`,
        `📦 stock target ${cfg.engineStockTarget || 120} · ⏱ OTP wait ${Math.round((cfg.engineOtpWaitMs || 180000) / 1000)}s`,
      );
      return {
        text: lines.join('\n'),
        extra: {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [Markup.button.callback('▶️ START', 'engine_start')],
            [Markup.button.callback('🔄 Refresh', 'engine_panel'), Markup.button.callback('🏠 Dashboard', 'act_dash')],
          ]),
        },
      };
    }

    const st = snap.stats;
    const c = snap.counts;
    const hub = snap.hub || {};

    lines.push(
      snap.running ? '🟢 <b>RUNNING</b>' : '⚪️ <b>STOPPED</b>',
      `🔀 Provider: <b>${providerLabel()}</b>${activeName() === 'toing' ? ' · 🔑 already-registered login' : ' · ⏭ already-registered skip ON'}`,
      `🎯 <b>${snap.perMinute}/min</b> · 🕐 ${snap.elapsedSec}s · 📥 stock ${snap.stock}`,
      `✅ <b>JSON: ${st.exported}</b> (🆕 ${st.fresh} new · 🔑 ${st.login} login)`,
      '',
      '─── <b>STAGES</b> ───',
      `📥 queue <b>${c.queued}</b>`,
      `🔍 probing <b>${c.probing}</b>`,
      `📨 sending <b>${c.sending}</b>`,
      `📬 OTP wait <b>${c.waiting}</b>`,
      `🔐 verifying <b>${c.verifying}</b>`,
      `📤 exporting <b>${c.exporting}</b>`,
      '',
      `📡 <b>STREAMS</b> — ${hub.open || 0} open / ${hub.streams || 0} total`,
      `📨 events ${hub.events || 0} · 🧾 messages ${hub.messages || 0} · 🔑 codes ${hub.codes || 0}`,
      `✅ matched ${hub.matched || 0} · ⏳ waiting ${hub.waiting || 0}`,
      '',
      `📊 <b>TOTAL JSON</b> (engine): <b>${st.exported || 0}</b>`,
      `⏭ already-registered skip: <b>${st.skipped || 0}</b>`,
      '',
      `⚠️ fails: send ${st.sendFails} · verify ${st.verifyFails} · export ${st.exportFails} · OTP timeout ${st.otpTimeouts}`,
    );

    // Live panels (jo events de rahe hain)
    const live = (hub.panels || []).filter((p) => p.state === 'open').slice(0, 3);
    if (live.length) {
      lines.push('', '🟢 <b>Live panels</b>');
      for (const p of live) {
        lines.push(`• <code>${esc(String(p.name).slice(0, 20))}</code> — ${p.events} events · ${p.connectedSec}s`);
      }
    }

    // Dead panels
    if (snap.deadPanels?.length) {
      lines.push('', `☠️ <b>${snap.deadPanels.length} panel dead</b>`);
      for (const d of snap.deadPanels.slice(0, 2)) {
        lines.push(`• <code>${esc(String(d.name).slice(0, 18))}</code> — ${esc(String(d.error).slice(0, 60))}`);
      }
      lines.push('<i>🔧 Naya source add karo — dead panel se OTP nahi aayega</i>');
    }

    if (snap.exhausted) {
      lines.push('', '🪫 <b>POOL KHALI</b>', `<i>${esc(snap.exhaustionReason || '')}</i>`);
    }

    // Recent OTPs — sabse useful debug info
    if (hub.recent?.length) {
      lines.push('', '🧾 <b>Recent OTP</b>');
      for (const r of hub.recent.slice(0, 4)) {
        const badge = r.matched ? '✅' : '❔';
        lines.push(`${badge} <code>${esc(r.phone || '?')}</code> → <code>${esc(r.code)}</code> · ${esc(String(r.sourceName || '').slice(0, 14))}`);
      }
    }

    return {
      text: lines.join('\n'),
      extra: {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(snap.running ? '⏸ Stop' : '▶️ START', snap.running ? 'engine_stop' : 'engine_start'),
            Markup.button.callback('🔄 Refresh', 'engine_panel'),
          ],
          [
            Markup.button.callback('🔬 Panel health', 'engine_health'),
            Markup.button.callback('🚫 Dead hatao', 'engine_purge_dead'),
          ],
          [Markup.button.callback('🏠 Dashboard', 'act_dash')],
        ]),
      },
    };
  }

  async function startEngine(ctx) {
    if (!otpEngine) { await ctx.reply('❌ Engine load nahi hua.'); return; }
    if (otpEngine.running) { await ctx.reply('⏳ Engine pehle se chal raha hai.'); return; }
    const sources = db.listFirebaseRunSources();
    if (!sources.length) {
      await ctx.reply('❌ Koi Firebase source nahi hai. 🔥 FB Panel se add karo.');
      return;
    }
    try { db.setSetting('engineRunning', true); } catch { /* ignore */ }

    const started = await otpEngine.start();
    if (!started.ok) {
      try { db.setSetting('engineRunning', false); } catch { /* ignore */ }
      await ctx.reply(`❌ Start fail: <code>${esc(started.error || started.reason || '?')}</code>`, { parse_mode: 'HTML' });
      return;
    }

    await ctx.reply([
      '🏭 <b>OTP ENGINE STARTED</b>',
      '',
      `📡 <b>${started.sources} panels par stream khula</b>`,
      `<code>send:${started.workers.send} · verify:${started.workers.verify} · streams:${started.workers.streams}</code>`,
      '',
      '📬 OTP ab <b>push</b> se aayega — polling nahi.',
      '🔑 Existing numbers bhi login mode me chalenge.',
      '',
      '📊 Live: /engine',
    ].join('\n'), { parse_mode: 'HTML' });
  }

  // Engine ke streams ko DB ke sources se sync karo (source add/delete par)
  function syncEnginePanels() {
    try {
      if (!otpEngine?.running) return 0;
      return otpEngine.hub.syncPanels(db.listFirebaseRunSources());
    } catch { return 0; }
  }

  // index.js graceful shutdown hook
  async function shutdownEngine(gracefulMs = 10_000) {
    try {
      if (!otpEngine?.running) return;
      try { db.setSetting('engineRunning', false); } catch { /* ignore */ }
      await otpEngine.stop({ gracefulMs });
    } catch { /* best-effort */ }
  }

  function engineTick(engine, ctx) {
    const tick = setInterval(async () => {
      try {
        const snap = engine.getSnapshot();
        if (!engine.running) return;
        // Sirf badlaav par bhejo — spam nahi
        const sig = `${snap.stats.exported}|${snap.exhausted}|${snap.deadPanels.length}|${snap.counts.waiting}`;
        const last = engineTick._last || { sig: '', at: 0 };
        if (sig === last.sig && Date.now() - last.at < 300_000) return;
        engineTick._last = { sig, at: Date.now() };

        if (snap.deadPanels.length && !snap.hub.open) {
          await ctx.reply(
            `☠️ <b>Koi panel live nahi</b> (${snap.deadPanels.length} dead)\n`
            + `<code>${esc(String(snap.deadPanels[0]?.error || '').slice(0, 90))}</code>\n`
            + '🔧 Naya Firebase source add karo.',
            { parse_mode: 'HTML' },
          ).catch(() => {});
          return;
        }
        await ctx.reply(
          `🏭 <b>${snap.perMinute}/min</b> · ✅ ${snap.stats.exported} JSON · 📬 ${snap.hub.matched} OTP · ⏳ ${snap.counts.waiting} wait\n`
          + `<code>streams:${snap.hub.open}/${snap.hub.streams} · events:${snap.hub.events} · stock:${snap.stock}</code>`,
          { parse_mode: 'HTML' },
        ).catch(() => {});
      } catch { /* best-effort */ }
    }, 30_000);
    tick.unref?.();
    return tick;
  }


  // ── FACTORY commands & actions ───────────────────────────────────────────
  // ── 🏭 ENGINE commands ───────────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════
  // ⚡ PROVIDER SWITCH — Toing / Blinkit Pro
  // ══════════════════════════════════════════════════════════════════════
  // Dono providers ek hi interface par hain (checkMobile / sendOtp /
  // verifyOtp / exportAccount), isliye switch karte hi engine usi provider
  // par chala jata hai. Engine restart ki zaroorat nahi.
  function buildProviderPanel() {
    const cur = activeName();
    const cfg = getRuntimeConfig();
    // Sirf ACTIVE provider ka detail — doosri service ka zikr nahi.
    const lines = cur === 'blinkit' ? [
        '🔀 <b>OTP PROVIDER</b>',
        '',
        '⚡ <b>Blinkit Pro</b> — active ✅',
        '   • API: <i>storelex.store/webapp</i>',
        '   • Blinkit API se OTP + session JSON',
        '   • Already registered = <b>DEFAULT SKIP</b> ⏭ (OTP bekar nahi jata)',
        `   • Key: <code>${cfg.blinkitAccessKey ? 'set ✅' : 'built-in ✅'}</code>`,
        '',
        '📦 Numbers: <b>Firebase panels</b> · OTP: <b>Firebase stream</b>',
        '🧊 Cooldown: <b>Blinkit ka apna alag</b>',
      ]
      : cur === 'zepto'
        ? [
          '🔀 <b>OTP PROVIDER</b>',
          '',
          '🛒 <b>Zepto Pro</b> — active ✅',
          '   • API: <i>storelex.store/zzbot</i>',
          '   • Zepto API se OTP + session JSON',
          '   • Already registered = <b>DEFAULT SKIP</b> ⏭ (OTP bekar nahi jata)',
          `   • Key: <code>${cfg.zeptoAccessKey && cfg.zeptoAccessKey !== ZEPTO_DEFAULT_ACCESS_KEY ? 'set ✅' : 'built-in ✅'}</code>`,
          '',
          '📦 Numbers: <b>Firebase panels</b> · OTP: <b>Firebase stream</b>',
          '🧊 Cooldown: <b>Zepto ka apna alag</b>',
        ]
      : cur === 'flipkart'
        ? [
          '🔀 <b>OTP PROVIDER</b>',
          '',
          '🛒 <b>Flipkart (Python Fast Engine)</b> — active ✅',
          '   • <code>6/user/signup/status</code> se turant check (OTP se pehle)',
          '   • Fast Python asyncio + httpx worker + IN Residential Proxies',
          `   • Proxies: <code>${(cfg.flipkartProxies || []).length}</code> configured`,
          '',
          '📦 Numbers: <b>Firebase panels</b> · OTP: <b>Firebase stream</b>',
          '🧊 Cooldown: <b>Flipkart ka apna alag</b>',
        ]
        : cur === 'swiggy'
          ? [
            '🔀 <b>OTP PROVIDER</b>',
            '',
            '🍔 <b>Swiggy</b> — active ✅',
            '   • API: <i>storelex.store/swiggy_web</i>',
            `   • Key: <code>${esc(maskKey(cfg.swiggyAccessKey))}</code>`,
            '   • Already registered = <b>Login → Delete OTP → Delete → Fresh Login OTP</b> 🔄',
            '',
            '📦 Numbers: <b>Firebase panels</b> · OTP: <b>Firebase stream</b>',
            '🧊 Cooldown: <b>Swiggy ka apna alag</b>',
          ]
          : [
            '🔀 <b>OTP PROVIDER</b>',
            '',
            '🌐 <b>Toing</b> — active ✅',
            '   • <code>check_mobile</code> se pata chalta hai number naya hai ya purana',
            '   • Already registered = <b>login mode</b> (JSON phir bhi banta hai)',
            '',
            '📦 Numbers: <b>Firebase panels</b> · OTP: <b>Firebase stream</b>',
            '🧊 Cooldown: <b>Toing ka apna alag</b>',
          ];

    const buttons = [];
    if (cur !== 'toing') buttons.push([Markup.button.callback('🌐 Use Toing', 'provider_set_toing')]);
    if (cur !== 'blinkit') buttons.push([Markup.button.callback('⚡ Use Blinkit Pro', 'provider_set_blinkit')]);
    if (cur !== 'flipkart') buttons.push([Markup.button.callback('🛒 Use Flipkart (Python)', 'provider_set_flipkart')]);
    if (cur !== 'swiggy') buttons.push([Markup.button.callback('🍔 Use Swiggy', 'provider_set_swiggy')]);
    if (cur !== 'zepto') buttons.push([Markup.button.callback('🛒 Use Zepto Pro', 'provider_set_zepto')]);
    buttons.push([Markup.button.callback('🔄 Refresh', 'provider_panel')]);
    buttons.push([Markup.button.callback('🏠 Dashboard', 'act_dash')]);

    return {
      text: lines.join('\n'),
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) },
    };
  }

  // Har exit path par visible feedback — silent click = bug.
  async function setProvider(ctx, name) {
    const target = String(name || '').toLowerCase();
    if (!providerList[target]) {
      await ctx.reply(`❌ Provider <code>${esc(target)}</code> nahi hai.`, { parse_mode: 'HTML' }).catch(() => {});
      return false;
    }

    // Blinkit/Zepto chunte hi key ek baar check — galat/missing key par OTP
    // bekar jate hain, isliye pehle hi saaf bata do.
    if (target === 'blinkit' || target === 'zepto') {
      const client = providerList[target];
      const keyCheck = await client.validateKey?.().catch(() => null);
      // Built-in ZPT key hai to missing-key block nahi (Blinkit ke BLKP jaisa).
      const builtinOk = target === 'zepto'
        && (getRuntimeConfig().zeptoAccessKey || ZEPTO_DEFAULT_ACCESS_KEY);
      if (keyCheck && keyCheck.valid === false && !builtinOk) {
        const isZ = target === 'zepto';
        await ctx.reply([
          isZ ? '❌ <b>Zepto key set nahi hai</b>' : '❌ <b>Blinkit key reject hui</b>',
          `<code>${esc(keyCheck.reason || 'validate_key fail')}</code>`,
          '',
          isZ
            ? 'Pehle <code>/setkey zepto ZPT-...</code> se key set karo (ya /setkey panel).'
            : 'Settings me sahi <code>BLKP-...</code> key set karo.',
        ].join('\n'), { parse_mode: 'HTML' }).catch(() => {});
        return false;
      }
    }

    try {
      db.setSetting('otpProvider', target);
    } catch (e) {
      await ctx.reply(
        `❌ <b>Provider save nahi hua</b>\n<code>${esc(String(e?.message || e))}</code>`,
        { parse_mode: 'HTML' },
      ).catch(() => {});
      return false;
    }

    await ctx.reply([
      `✅ <b>Provider: ${providerLabel(target)}</b>`,
      '',
      target === 'blinkit'
        ? '⚡ Ab Blinkit IDs banengi.'
        : target === 'flipkart'
          ? '🛒 Ab Flipkart (Fast Python) IDs banengi.'
          : target === 'swiggy'
            ? '🍔 Ab Swiggy IDs banengi (already-reg par login → delete OTP → fresh login).'
            : target === 'zepto'
              ? '🛒 Ab Zepto IDs banengi.'
              : '🌐 Ab Toing se JSON banenge.',
      target === 'blinkit'
        ? '⏭ Already registered number <b>default skip</b> hoga (OTP nahi bhejega).'
        : target === 'flipkart'
          ? '🔍 Pre-check se fresh aur registered dono handle honge (cooldown alag).'
          : target === 'swiggy'
            ? '🔄 Already registered number delete karke usi par fresh login hoga.'
            : target === 'zepto'
              ? '⏭ Already registered number <b>default skip</b> hoga (OTP nahi bhejega).'
              : '🔑 Already registered number login mode me chalega.',
      '',
      '📊 <code>/engine</code> — Firebase OTP engine live',
    ].join('\n'), { parse_mode: 'HTML' }).catch(() => {});
    return true;
  }

  bot.command(['provider', 'otpprovider'], async (ctx) => {
    const { text, extra } = buildProviderPanel();
    await ctx.reply(text, extra);
  });

  bot.action('provider_panel', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildProviderPanel();
    await ctx.editMessageText(text, extra).catch(() => ctx.reply(text, extra));
  });

  // Provider switch: answerCbQuery PEHLE (toast turant), phir kaam, phir panel.
  // Panel edit fail ho (purana message delete ho gaya / 48h limit) to naya reply —
  // warna user ko lagta hai click ne kuch kiya hi nahi.
  async function applyProvider(ctx, target) {
    const toastLabel = target === 'blinkit' ? '⚡ Blinkit'
      : (target === 'flipkart' ? '🛒 Flipkart'
        : (target === 'swiggy' ? '🍔 Swiggy' : (target === 'zepto' ? '🛒 Zepto' : '🌐 Toing')));
    await ctx.answerCbQuery(toastLabel).catch(() => {});
    const ok = await setProvider(ctx, target);
    if (!ok) return;
    const { text, extra } = buildProviderPanel();
    const edited = await ctx.editMessageText(text, extra)
      .then(() => true)
      .catch(() => false);
    if (!edited) await ctx.reply(text, extra).catch(() => {});
  }

  bot.action('provider_set_toing', (ctx) => applyProvider(ctx, 'toing'));
  bot.action('provider_set_blinkit', (ctx) => applyProvider(ctx, 'blinkit'));
  bot.action('provider_set_flipkart', (ctx) => applyProvider(ctx, 'flipkart'));
  bot.action('provider_set_swiggy', (ctx) => applyProvider(ctx, 'swiggy'));
  bot.action('provider_set_zepto', (ctx) => applyProvider(ctx, 'zepto'));

  bot.command(['engine', 'factory', 'reg', 'register', 'otp'], async (ctx) => {
    const { text, extra } = buildEnginePanel();
    await ctx.reply(text, extra);
  });

  bot.command(['enginestart', 'start'], async (ctx) => {
    await startEngine(ctx);
  });

  bot.command(['enginestop', 'stop'], async (ctx) => {
    if (!otpEngine?.running) { await ctx.reply('ℹ️ Engine chal nahi raha.'); return; }
    await ctx.reply('🛑 Rok rahe hain…');
    try { db.setSetting('engineRunning', false); } catch { /* ignore */ }
    try { await otpEngine.stop({ gracefulMs: 8_000 }); } catch { /* ignore */ }
    const snap = otpEngine.getSnapshot();
    await ctx.reply([
      '🏁 <b>ENGINE STOPPED</b>',
      `✅ JSON: <code>${snap.stats.exported}</code> (🆕 ${snap.stats.fresh} · 🔑 ${snap.stats.login})`,
      `📬 OTP mila: <code>${snap.stats.otp}</code> · ⏱ timeout: <code>${snap.stats.otpTimeouts}</code>`,
    ].join('\n'), { parse_mode: 'HTML' }).catch(() => {});
  });

  bot.action('engine_panel', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildEnginePanel();
    await ctx.editMessageText(text, extra).catch(() => ctx.reply(text, extra));
  });

  bot.action('engine_start', async (ctx) => {
    await ctx.answerCbQuery('Shuru…').catch(() => {});
    await startEngine(ctx);
    engineTick(otpEngine, ctx);
    const { text, extra } = buildEnginePanel();
    await ctx.reply(text, extra).catch(() => {});
  });

  bot.action('engine_stop', async (ctx) => {
    await ctx.answerCbQuery('Rok rahe hain…').catch(() => {});
    if (!otpEngine?.running) { await ctx.reply('ℹ️ Engine chal nahi raha.'); return; }
    try { db.setSetting('engineRunning', false); } catch { /* ignore */ }
    try { await otpEngine.stop({ gracefulMs: 8_000 }); } catch { /* ignore */ }
    const snap = otpEngine.getSnapshot();
    await ctx.reply(
      `🛑 <b>Engine ruk gaya</b> — ✅ ${snap.stats.exported} JSON bane (jo ban chuke wo safe hain).`,
      { parse_mode: 'HTML' },
    );
  });

  // 🔬 Panel health — kaun zinda hai (stream based, no polling storm)
  bot.action('engine_health', async (ctx) => {
    await ctx.answerCbQuery('Check ho raha…').catch(() => {});
    if (!otpEngine) { await ctx.reply('❌ Engine load nahi hua.'); return; }
    const snap = otpEngine.getSnapshot();
    const sources = db.listFirebaseRunSources();
    const lines = [
      '🔬 <b>PANEL HEALTH</b>',
      '',
      `📊 Total sources: <code>${sources.length}</code>`,
      `🟢 Live streams: <code>${snap.hub.open}</code>`,
      `☠️ Dead (quarantined): <code>${snap.deadPanels.length}</code>`,
      '',
    ];
    if (snap.hub.panels?.length) {
      lines.push('🟢 <b>Connected:</b>');
      for (const p of snap.hub.panels.slice(0, 6)) {
        const icon = p.state === 'open' ? '🟢' : p.state === 'failed' ? '☠️' : '🟡';
        lines.push(`${icon} <code>${esc(String(p.name).slice(0, 20))}</code> — ${p.events} ev · ${p.connectedSec}s${p.error ? ` · ${esc(String(p.error).slice(0, 38))}` : ''}`);
      }
    }
    if (snap.deadPanels?.length) {
      lines.push('', '☠️ <b>Dead:</b>');
      for (const d of snap.deadPanels.slice(0, 5)) {
        lines.push(`• <code>${esc(String(d.name).slice(0, 18))}</code> — ${esc(String(d.error).slice(0, 50))}`);
      }
    }
    if (!snap.hub.panels?.length && !snap.deadPanels?.length) {
      lines.push('<i>Engine start karo — panels tab connect honge.</i>');
    }
    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back', 'engine_panel')]]),
    }).catch(() => {});
  });

  // 🚫 Dead panels ko DB se hatao (naya source add karne se pehle)
  bot.action('engine_purge_dead', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const dead = otpEngine?.getSnapshot?.().deadPanels || [];
    if (!dead.length) { await ctx.reply('✅ Koi dead panel nahi hai.'); return; }
    await ctx.reply(
      `🚫 <b>${dead.length} dead panels</b> mil gaye.\n\n`
      + dead.slice(0, 5).map((d) => `• <code>${esc(String(d.name))}</code>`).join('\n')
      + '\n\n<i>Inhe hatane ke liye 🔥 FB Panel me manually delete karo — ya naya source add karo.</i>',
      { parse_mode: 'HTML' },
    );
  });


  bot.command(['logs', 'log', 'reasons'], async (ctx) => {
    const limit = Math.min(40, Math.max(5, Number((ctx.message.text || '').split(/\s+/)[1]) || 22));
    const { text, extra } = buildNumberLogView(limit);
    await ctx.reply(text, extra);
  });

  bot.command(['cooldowns', 'cooldown'], async (ctx) => {
    const { text, extra } = buildCooldownsView();
    await ctx.reply(text, extra);
  });

  bot.command('startall', async (ctx) => {
    if (!otpEngine) {
      await ctx.reply('❌ Engine load nahi hua.');
      return;
    }
    const res = await otpEngine.start();
    if (!res.ok) {
      await ctx.reply('⚠️ Koi Firebase source nahi hai — pehle <code>/firebase</code> se URL add karo.', { parse_mode: 'HTML' });
    } else {
      await ctx.reply(`🔥 Started <b>Firebase Fresh-Only Mode</b> (${res.lanes} parallel lanes, ${res.totalSources} sources — Already-Registered AUTO SKIP ✅).`, { parse_mode: 'HTML' });
    }
    const { text, extra } = buildDashboard();
    await ctx.reply(text, extra);
  });

  bot.command('stopall', async (ctx) => {
    if (otpEngine?.running) {
      await otpEngine.stop({ gracefulMs: 12_000 });
    }
    await ctx.reply('🛑 Engine stopped (Firebase lanes band).', { parse_mode: 'HTML' });
  });

  // /setkey [toing|blinkit] KEY
  // Provider na do to ACTIVE provider par key jati hai. Pehle hamesha Toing par
  // jati thi — Blinkit ON hone par bhi (galat jagah save).
  bot.command(['setkey', 'keys'], async (ctx) => {
    const raw = (ctx.message.text || '').replace(/^\/(?:setkey|keys)\s*/i, '').trim();
    if (!raw) {
      const { text, extra } = buildKeyPanel();
      await ctx.reply(text, extra);
      return;
    }
    // "blinkit BLKP-..." / "toing TNG-..." / "swiggy SWG-..." / "zepto ZPT-..."
    // Provider na do to ACTIVE provider par.
    const m = raw.match(/^(toing|blinkit|swiggy|zepto)\s+(.+)$/i);
    const explicit = m ? m[1].toLowerCase() : '';
    const payload = m ? m[2] : raw;
    const svc = explicit || activeName();

    const res = saveProviderKey(svc, payload);
    if (!res.ok) {
      if (res.reason === 'bad_format') {
        const isZ = res.service === 'zepto';
        await ctx.reply([
          `❌ <b>${isZ ? 'Zepto' : 'Blinkit'} key ka format galat hai</b>`,
          `<code>${esc(res.key || '')}</code>`,
          '',
          isZ
            ? 'Sahi format: <code>ZPT-XXXX-XXXX-XXXX-XXXX</code> (6–128 chars, bina space)'
            : 'Sahi format: <code>BLKP-XXXX-XXXX-XXXX-XXXX</code>',
        ].join('\n'), { parse_mode: 'HTML' });
        return;
      }
      await ctx.reply('❌ Valid key nahi mili.', { parse_mode: 'HTML' });
      return;
    }
    await ctx.reply([
      `🔑 ${providerLabel(res.service)} — <b>${res.count}</b> key saved ✅`,
      `<code>${esc(maskKey(res.key))}</code>`,
      '',
      res.service === 'toing'
        ? 'Round-robin active — turant lagu.'
        : 'Ab agli request se yahi key use hogi (live, restart nahi).',
    ].join('\n'), { parse_mode: 'HTML' });
  });

  bot.command('setchat', async (ctx) => {
    const arg = (ctx.message.text || '').split(/\s+/)[1] || 'here';
    const target = arg.toLowerCase() === 'here' ? String(ctx.chat.id) : arg.trim();
    db.setSetting('deliveryChatId', target);
    await ctx.reply(`📤 Exported <code>.json</code> delivery chat set to: <code>${esc(target)}</code>`, { parse_mode: 'HTML' });
  });

  bot.command('retry_deliveries', async (ctx) => {
    const cfg = getRuntimeConfig();
    const count = db.requeueFailedDeliveries(cfg.deliveryChatId || String(ctx.chat.id));
    await ctx.reply(`📤 Re-queued <b>${count}</b> failed deliveries.`, { parse_mode: 'HTML' });
  });

  bot.command('session', async (ctx) => {
    const phone = (ctx.message.text || '').split(/\s+/)[1] || '';
    const row = db.getSessionByPhone(phone);
    if (!row) {
      await ctx.reply(`❌ Phone <code>${esc(phone)}</code> ka koi saved session nahi mila.`, { parse_mode: 'HTML' });
      return;
    }
    await ctx.replyWithDocument({
      source: Buffer.from(row.raw_json, 'utf8'),
      filename: row.file_name || `toing-${row.mobile}.json`,
    }, {
      caption: `📦 Saved Toing session for <code>${esc(row.mobile)}</code>`,
      parse_mode: 'HTML',
    });
  });

  bot.command('sessions', async (ctx) => {
    const limit = Math.min(2000, Math.max(1, Number((ctx.message.text || '').split(/\s+/)[1]) || 50));
    await sendSessionsBundle(ctx, limit);
  });

  function abortChatFlow(chatId) {
    chatModes.delete(String(chatId));
  }

  bot.command('cancel', async (ctx) => {
    abortChatFlow(ctx.chat.id);
    await ctx.reply('✅ Cancelled.');
  });

  // ── Helper: Send combined recent sessions JSON bundle ──────────────────────
  async function sendSessionsBundle(ctx, limit = 50) {
    const rows = db.getRecentSessions(limit);
    if (!rows.length) {
      await ctx.reply('📭 Abhi koi exported Toing session saved nahi hai.');
      return;
    }
    const list = rows.map((r) => {
      try { return JSON.parse(r.raw_json); } catch { return { mobile: r.mobile, token: r.token }; }
    });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    await ctx.replyWithDocument({
      source: Buffer.from(JSON.stringify(list, null, 2), 'utf8'),
      filename: `toing-sessions-${list.length}-${stamp}.json`,
    }, {
      caption: `📦 Last <b>${list.length}</b> Toing sessions exported.`,
      parse_mode: 'HTML',
    });
  }

  // ── Callback Actions ───────────────────────────────────────────────────────
  bot.action('act_dash', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildDashboard();
    await editOrReply(ctx, text, extra);
  });

  bot.action('act_start_all', async (ctx) => {
    await ctx.answerCbQuery('🔥 Starting Firebase engine...').catch(() => {});
    if (otpEngine) {
      const res = await otpEngine.start();
      if (!res.ok) {
        await ctx.reply('⚠️ Koi Firebase source nahi hai — pehle <b>🔥 FB Panel → ➕ Add Firebase (Bulk)</b> se DB URL daalo.', { parse_mode: 'HTML' });
      }
    }
    const { text, extra } = buildDashboard();
    await editOrReply(ctx, text, extra);
  });

  bot.action('act_stop_all', async (ctx) => {
    await ctx.answerCbQuery('🛑 Stopping Firebase engine...').catch(() => {});
    if (otpEngine?.running) {
      await otpEngine.stop({ gracefulMs: 15_000 });
    }
    const { text, extra } = buildDashboard();
    await editOrReply(ctx, text, extra);
  });

  // ── 🔥 Firebase Fresh-Only Mode & Source Callbacks ────────────────────────
  bot.action('act_toggle_fb_mode', async (ctx) => {
    const next = !getRuntimeConfig().firebaseMode;
    await ctx.answerCbQuery(
      next ? '🔥 Firebase Fresh-Only Mode ON (Already-Reg Auto Skip)' : '🔥 Firebase mode OFF — engine stopped'
    ).catch(() => {});
    const res = await switchFirebaseMode(next);
    const { text, extra } = buildDashboard();
    await editOrReply(ctx, text, extra);
    if (next && res.reason === 'no_sources') {
      await ctx.reply('⚠️ Koi Firebase source nahi hai — pehle <b>🔥 FB Panel → ➕ Add Firebase (Bulk)</b> se URL add karo.', { parse_mode: 'HTML' });
    }
  });

  bot.action('act_fb_panel', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildFirebasePanelView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('act_fb_start', async (ctx) => {
    if (!otpEngine) {
      await ctx.answerCbQuery('❌ Firebase engine unavailable', { show_alert: true }).catch(() => {});
      return;
    }
    await ctx.answerCbQuery('🔥 Starting Firebase Fresh-Only Mode...').catch(() => {});
    db.setSetting('firebaseMode', true);
    const res = await otpEngine.start();
    const { text, extra } = buildDashboard();
    await editOrReply(ctx, text, extra);
    if (!res.ok) {
      await ctx.reply('⚠️ Koi Firebase source nahi hai — pehle <b>🔥 FB Panel → ➕ Add Firebase (Bulk)</b> se DB URL daalo.', { parse_mode: 'HTML' });
    }
  });

  bot.action('act_fb_stop', async (ctx) => {
    await ctx.answerCbQuery('🛑 Stopping Firebase lanes...').catch(() => {});
    if (otpEngine?.running) {
      await otpEngine.stop({ gracefulMs: 12_000 });
    }
    const { text, extra } = buildDashboard();
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_lanes_(\d+)$/, async (ctx) => {
    const lanes = Math.max(1, Math.min(30, Number(ctx.match[1]) || 12));
    db.setSetting('firebaseConcurrency', lanes);
    await ctx.answerCbQuery(`⚡ Firebase lanes -> ${lanes}`).catch(() => {});
    if (otpEngine?.running) {
      await otpEngine.stop({ gracefulMs: 8_000 });
      await otpEngine.start();
    }
    const { text, extra } = buildFirebasePanelView();
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_otp_(\d+)$/, async (ctx) => {
    const ms = Number(ctx.match[1]) || 60_000;
    db.setSetting('firebaseOtpTimeoutMs', ms);
    await ctx.answerCbQuery(`⏱ Firebase OTP timeout -> ${ms / 1000}s`).catch(() => {});
    const { text, extra } = buildFirebasePanelView();
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_sources_page_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildFirebaseSourcesPage(Number(ctx.match[1]));
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_src_view_([a-zA-Z0-9_-]+)_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildFirebaseSourceDetail(ctx.match[1], Number(ctx.match[2]));
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_src_primary_([a-zA-Z0-9_-]+)_(\d+)$/, async (ctx) => {
    const id = ctx.match[1];
    const page = Number(ctx.match[2]);
    const res = db.setPrimaryFirebaseSource(id);
    if (res.ok) syncEnginePanels();
    await ctx.answerCbQuery(res.ok ? '⭐ Set as First-Try source!' : `❌ ${res.error}`).catch(() => {});
    const { text, extra } = buildFirebaseSourceDetail(id, page);
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_src_verify_([a-zA-Z0-9_-]+)_(\d+)$/, async (ctx) => {
    const id = ctx.match[1];
    const page = Number(ctx.match[2]);
    const src = db.getFirebaseSource(id);
    if (!src) {
      await ctx.answerCbQuery('❌ Source nahi mila').catch(() => {});
      return;
    }
    await ctx.answerCbQuery('🧪 Verifying Firebase DB...').catch(() => {});
    const v = await verifyFirebaseSource(src);
    db.recordFirebaseSourceResult(id, v.ok ? { ok: true, ms: v.ms } : { ok: false, error: v.error, ms: v.ms });
    const note = v.ok
      ? `✅ <b>Reachable</b> (${v.ms}ms) · keys: <code>${esc((v.topKeys || []).join(', ') || 'empty')}</code>`
      : `❌ <b>Verify Failed:</b> <code>${esc(v.error)}</code>`;
    const { text, extra } = buildFirebaseSourceDetail(id, page, note);
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^fb_src_del_([a-zA-Z0-9_-]+)_(\d+)$/, async (ctx) => {
    const id = ctx.match[1];
    const page = Number(ctx.match[2]);
    db.removeFirebaseSource(id);
    syncEnginePanels();
    await ctx.answerCbQuery('🗑 Firebase source deleted').catch(() => {});
    const { text, extra } = buildFirebaseSourcesPage(page);
    await editOrReply(ctx, text, extra);
  });

  bot.action('fb_src_add', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    chatModes.set(String(ctx.chat.id), { type: 'fb_add' });
    await ctx.reply([
      `➕ <b>ADD FIREBASE SOURCES (Bulk — up to 1000 URLs)</b>`,
      ``,
      `1 ya multiple Firebase Realtime DB URLs paste karo (ya <code>.txt</code> file bhejo):`,
      `• <code>https://xxxx-default-rtdb.firebaseio.com</code>`,
      `• <code>xxxx-default-rtdb.firebaseio.com</code> (https auto-add)`,
      `• Auth secret ke sath: <code>https://xxxx.firebaseio.com | YOUR_DB_SECRET</code>`,
      ``,
      `<i>Cancel: /cancel</i>`,
    ].join('\n'), { parse_mode: 'HTML' });
  });

  bot.action('fb_src_reset_health', async (ctx) => {
    const count = db.resetFirebaseSourceHealth();
    syncEnginePanels();
    await ctx.answerCbQuery(`♻️ Reset health on ${count} Firebase source(s)`).catch(() => {});
    const { text, extra } = buildFirebasePanelView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('fb_src_del_all_ask', async (ctx) => {
    await ctx.answerCbQuery('Tap YES to delete ALL Firebase sources').catch(() => {});
    const { text, extra } = buildFirebasePanelView({ confirmDeleteAll: true });
    await editOrReply(ctx, text, extra);
  });

  bot.action('fb_src_del_all_yes', async (ctx) => {
    if (otpEngine?.running) {
      await otpEngine.stop({ gracefulMs: 10_000 });
    }
    const res = db.removeAllFirebaseSources();
    await ctx.answerCbQuery(`🗑 Deleted ${res.removed} Firebase source(s)`).catch(() => {});
    const { text, extra } = buildFirebasePanelView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('act_logs', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildNumberLogView(22);
    await editOrReply(ctx, text, extra);
  });

  // Har panel sirf ACTIVE provider ka hota hai — koi scope switch nahi, koi
  // doosri service ka zikr nahi. Provider badalna ho to /provider.
  bot.action('act_cooldowns', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildCooldownsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('cool_clear_temp', async (ctx) => {
    const svc = activeName();
    const removed = db.clearCooldownsByStatus(['otp_timeout_cool', 'send_otp_blocked'], { service: svc });
    await ctx.answerCbQuery(`🧹 ${removed} temp cooldown(s) cleared`).catch(() => {});
    const { text, extra } = buildCooldownsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('cool_clear_reg', async (ctx) => {
    const removed = db.clearCooldownsByStatus(['already_registered'], { service: activeName() });
    await ctx.answerCbQuery(`🚫 ${removed} already_registered cleared`).catch(() => {});
    const { text, extra } = buildCooldownsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('cool_clear_seed', async (ctx) => {
    const removed = db.clearCooldownsByStatus(['seed'], { service: activeName() });
    db.setSetting('skipSeedOnBoot', true);
    await ctx.answerCbQuery(`📦 ${removed} seed number(s) cleared`).catch(() => {});
    const { text, extra } = buildCooldownsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('cool_clear_all_ask', async (ctx) => {
    await ctx.answerCbQuery('Confirm: saara cooldown clear hoga').catch(() => {});
    const { text, extra } = buildCooldownsView({ confirmAll: true });
    await editOrReply(ctx, text, extra);
  });

  bot.action('cool_clear_all_yes', async (ctx) => {
    const removed = db.clearCooldownsByStatus('all', { service: activeName() });
    db.setSetting('skipSeedOnBoot', true);
    await ctx.answerCbQuery(`🗑 ${removed} cooldown(s) cleared`).catch(() => {});
    const { text, extra } = buildCooldownsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('act_settings', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildSettingsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('act_export_50', async (ctx) => {
    await ctx.answerCbQuery('📦 Exporting...').catch(() => {});
    await sendSessionsBundle(ctx, 50);
  });

  bot.action(/^cfg_otp_(\d+)$/, async (ctx) => {
    const ms = Number(ctx.match[1]);
    db.setSetting('otpTimeoutMs', ms);
    await ctx.answerCbQuery(`⏱ OTP timeout -> ${ms / 1000}s`).catch(() => {});
    const { text, extra } = buildSettingsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action(/^cfg_http_(\d+)$/, async (ctx) => {
    const limit = Number(ctx.match[1]);
    db.setSetting('toingHttpConcurrency', limit);
    toingClient.setConcurrency(limit);
    await ctx.answerCbQuery(`🚦 HTTP concurrency -> ${limit}`).catch(() => {});
    const { text, extra } = buildSettingsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('cfg_toggle_skip_reg', async (ctx) => {
    const next = !(getRuntimeConfig().skipRegistered === true);
    db.setSetting('skipRegistered', next);
    await ctx.answerCbQuery(`🆕 Skip Registered: ${next ? 'ON' : 'OFF'}`).catch(() => {});
    const { text, extra } = buildSettingsView();
    await editOrReply(ctx, text, extra);
  });

  bot.action('cfg_toggle_resume', async (ctx) => {
    const next = !getRuntimeConfig().autoResume;
    db.setSetting('autoResume', next);
    await ctx.answerCbQuery(`🔄 AutoResume ${next ? 'ON' : 'OFF'}`).catch(() => {});
    const { text, extra } = buildSettingsView();
    await editOrReply(ctx, text, extra);
  });

  // Key panel — dono providers, phir chunne par key prompt
  bot.action(['act_keys_panel', 'cfg_prompt_key'], async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { text, extra } = buildKeyPanel();
    await editOrReply(ctx, text, extra);
  });

  bot.action('key_pick_toing', async (ctx) => {
    await ctx.answerCbQuery('🌐 Toing key').catch(() => {});
    await promptForKey(ctx, 'toing');
  });

  bot.action('key_pick_blinkit', async (ctx) => {
    await ctx.answerCbQuery('⚡ Blinkit key').catch(() => {});
    await promptForKey(ctx, 'blinkit');
  });

  bot.action('key_pick_swiggy', async (ctx) => {
    await ctx.answerCbQuery('🍔 Swiggy key').catch(() => {});
    await promptForKey(ctx, 'swiggy');
  });

  bot.action('key_pick_zepto', async (ctx) => {
    await ctx.answerCbQuery('🛒 Zepto key').catch(() => {});
    await promptForKey(ctx, 'zepto');
  });

  bot.action('key_clear_zepto', async (ctx) => {
    // Clear karne par built-in default wapas — Blinkit jaisa.
    db.setSetting('zeptoAccessKey', '');
    const client = providerList.zepto;
    if (client?.refreshKey) client.refreshKey();
    await ctx.answerCbQuery('🗑 Zepto key cleared — built-in default wapas').catch(() => {});
    const { text, extra } = buildKeyPanel();
    await editOrReply(ctx, text, extra);
  });

  bot.action('key_clear_blinkit', async (ctx) => {
    // Clear karne par built-in default wapas — koi custom key nahi.
    db.setSetting('blinkitAccessKey', '');
    const client = providerList.blinkit;
    if (client?.refreshKey) client.refreshKey();
    await ctx.answerCbQuery('🗑 Blinkit key cleared — built-in default wapas').catch(() => {});
    const { text, extra } = buildKeyPanel();
    await editOrReply(ctx, text, extra);
  });

  // ── Shared Bulk Firebase URL Import Handler ────────────────────────────────
  async function handleBulkFirebaseAddPayload(ctx, rawText) {
    const res = db.addFirebaseSourcesBulk(rawText, { setFirstAsPrimary: false });
    chatModes.delete(String(ctx.chat.id));
    if (res.added.length > 0) {
      syncEnginePanels();
    }
    const lines = [
      `🔥 <b>FIREBASE SOURCES IMPORT</b>`,
      `Added databases: <b>${res.added.length}</b> · Saved databases: <b>${res.total}</b>`,
      !res.added.length && !res.duplicates.length && !res.invalid.length ? 'ℹ️ Koi source entry nahi mili.' : '',
      res.duplicates.length ? `♻️ Already present: <b>${res.duplicates.length}</b>` : '',
      res.invalid.length ? `❌ Invalid entries: <b>${res.invalid.length}</b>` : '',
    ].filter(Boolean);
    await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
    const panel = buildFirebasePanelView();
    await ctx.reply(panel.text, panel.extra);
  }

  // ── Text & Document Input Handler ──────────────────────────────────────────
  bot.on('document', async (ctx) => {
    const chatId = String(ctx.chat.id);
    const mode = chatModes.get(chatId);
    const doc = ctx.message.document;
    const name = String(doc.file_name || '').trim().toLowerCase();
    // This reserved filename is reporting-only, even while another prompt is open.
    // Never guess that an unsolicited attachment belongs in either worker import.
    const isReport = name === REPORT_FILE;
    if (isReport) {
      if (ctx.chat.type !== 'private' || !getRuntimeConfig().ownerIds.includes(String(ctx.from?.id))) {
        await ctx.reply('Number report sirf configured owner ki private chat mein accept hoti hai.');
        return;
      }
    } else if (mode?.type !== 'fb_add') {
      if (name.endsWith('.txt') || doc.mime_type === 'text/plain') {
        await ctx.reply('TXT import nahi hui: is chat mein koi file input pending nahi hai. File download nahi ki. Read-only number report ka format /firebase mein hai.');
      }
      return;
    }

    const file = await readTextDocument(ctx, { maxBytes: isReport ? 128 * 1024 : 1024 * 1024, fetchImpl });
    // Prompted uploads may contain secrets; don't echo their contents, even on error.
    await ctx.deleteMessage().catch(() => {});
    if (file.error) {
      await ctx.reply(`❌ File import nahi hui: ${file.error}`);
      return;
    }
    if (isReport) {
      const { counts, error } = parsePresenceReport(file.text);
      if (error) {
        await ctx.reply(`❌ Report save nahi hui: ${error}`);
        return;
      }
      const report = { ...counts, uploadedAt: Date.now() };
      try {
        db.setSetting(REPORT_KEY, report);
      } catch {
        await ctx.reply('❌ Report save nahi hui: storage error.');
        return;
      }
      await ctx.reply(`✅ Number report saved. Koi database add ya request queue nahi hui.\n${formatPresenceReport(report)}`, { parse_mode: 'HTML' });
      return;
    }
    if (chatModes.get(chatId) !== mode) {
      await ctx.reply('File import nahi hui: file padhte waqt input prompt band ya badal gaya.');
      return;
    }
    try {
      await handleBulkFirebaseAddPayload(ctx, file.text);
    } catch {
      await ctx.reply('File padh li, lekin import result confirm nahi hua.');
    }
  });

  bot.on('text', async (ctx) => {
    const text = String(ctx.message.text || '').trim();
    if (!text || text.startsWith('/')) return;

    const chatId = String(ctx.chat.id);
    const mode = chatModes.get(chatId);
    if (!mode) return;

    if (mode.type === 'fb_add') {
      if (text.includes('|') || /[?&]auth=/i.test(text)) {
        await ctx.deleteMessage().catch(() => {});
      }
      await handleBulkFirebaseAddPayload(ctx, text);
      return;
    }

    if (mode.type === 'setkey') {
      const svc = mode.provider || activeName();
      const res = saveProviderKey(svc, text);
      if (!res.ok) {
        if (res.reason === 'bad_format') {
          await ctx.reply([
            `❌ <b>${res.service === 'zepto' ? 'Zepto' : 'Blinkit'} key ka format galat hai</b>`,
            `<code>${esc(res.key || '')}</code>`,
            '',
            res.service === 'zepto'
              ? 'Sahi format: <code>ZPT-XXXX-XXXX-XXXX-XXXX</code> (6–128 chars, bina space)'
              : 'Sahi format: <code>BLKP-XXXX-XXXX-XXXX-XXXX</code>',
            '<i>Dobara bhejo ya /cancel.</i>',
          ].join('\n'), { parse_mode: 'HTML' });
          return;
        }
        await ctx.reply('❌ Valid key nahi mili. Dobara bhejo ya /cancel.');
        return;
      }
      chatModes.delete(chatId);
      // Live apply — client ka key cache reset
      if (res.service !== 'toing' && providerList[res.service]?.refreshKey) {
        providerList[res.service].refreshKey();
      }
      try { await ctx.deleteMessage().catch(() => {}); } catch { /* ignore */ }
      await ctx.reply([
        `🔑 ${providerLabel(res.service)} — <b>${res.count}</b> key saved ✅`,
        `<code>${esc(maskKey(res.key))}</code>`,
        '',
        res.service === 'toing'
          ? 'Round-robin active — turant lagu.'
          : 'Ab agli request se yahi key use hogi (live).',
      ].join('\n'), { parse_mode: 'HTML' });
    }
  });

  // index.js yahan se engine ko gracefully drain karta hai (SIGTERM).
  return { shutdownEngine, isEngineRunning: () => otpEngine?.running === true, syncEnginePanels };
}
