// ===== 🔌 BRIDGE CHAT — spare Telegram user client se kisi bot se baat =====
//
// MTProto user client (telegram-account.js) ke upar chat plumbing:
// screens padhna (read cache + flood handling), text bhejna, inline
// button click karna, button ka text type karke trigger karna, aur kisi
// screen ka intezaar karna. Ye module kisi ek bot ke baare me nahi
// jaanta — button roles / screen kinds caller (bigcityoffer.js) deta hai.
//
// State per-instance hai (purane code ka module-level shared state nahi).

import { withTelegramUserClient } from './telegram-account.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

const plain = (value = '') => String(value ?? '')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/\u00a0/g, ' ');

function buttonTextOf(button) {
  try { return String(button?.text || button?.button?.text || ''); } catch { return ''; }
}

async function messageButtons(message) {
  let rows;
  try { rows = message?.buttons; } catch {}
  if (!rows) {
    try { rows = typeof message?.getButtons === 'function' ? await message.getButtons() : null; } catch {}
  }
  if (!rows) rows = message?._buttons || (message?._buttonsFlat ? [message._buttonsFlat] : []);
  if (!Array.isArray(rows)) return [];
  return rows
    .flatMap((row) => (Array.isArray(row) ? row : [row]))
    .filter((button) => button && buttonTextOf(button));
}

function messageIdOf(message) {
  const raw = message?.id;
  if (typeof raw === 'bigint') return Number(raw);
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function messageDateMs(message) {
  const raw = message?.date;
  if (raw instanceof Date) return raw.getTime() || 0;
  const n = typeof raw === 'bigint' ? Number(raw) : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? n : n * 1000;
}

function messageEditMs(message) {
  const raw = message?.editDate;
  if (raw instanceof Date) return raw.getTime() || 0;
  const n = typeof raw === 'bigint' ? Number(raw) : Number(raw);
  return Number.isFinite(n) && n > 0 ? (n > 1e12 ? n : n * 1000) : 0;
}

function messageTextOf(message) {
  const raw = message?.raw;
  const candidates = [
    () => message?.text,
    () => message?.message,
    () => message?.rawText,
    () => raw?.message,
    () => message?.caption,
    () => message?.media?.caption,
    () => raw?.media?.caption,
  ];
  for (const get of candidates) {
    let value = '';
    try { value = get(); } catch { continue; }
    const text = plain(value || '');
    if (text) return text;
  }
  return '';
}

function messageHasMedia(message) {
  try {
    if (message?.photo || message?.media?.photo) return true;
    if (message?.sticker || message?.media?.sticker) return true;
    const cls = String(message?.media?.className || '');
    if (/photo|sticker|animation|video|webpage/i.test(cls)) return true;
    if (message?.media && typeof message.media === 'object') return true;
  } catch {}
  return false;
}

function isDisconnectError(error) {
  return /cannot send requests while disconnected|telegram client disconnect|client (is )?not connected|not connected to telegram|connection closed/i
    .test(String(error?.message ?? error ?? ''));
}

export const BRIDGE_DEFAULTS = {
  stepTimeoutMs: 120_000,
  startTimeoutMs: 60_000,
  pollMs: 1_500,
  readLimit: 12,
  clickGraceMs: 8_000,
  lateReplyGraceMs: 45_000,
  trigger: 'auto',
};

export function screenSignature(messages = []) {
  const map = new Map();
  for (const m of messages) {
    map.set(m.id, `${m.text}|${m.buttons.map((b) => b.text).join('|')}|${m.hasMedia ? 'media' : ''}${m.out ? 'out' : ''}`);
  }
  return map;
}

export function freshMessages(messages, baseline) {
  return messages.filter((m) => !(baseline && baseline.has(m.id)));
}

// Tests ke liye client override — real MTProto client ke bina claim flow
// ko fake client se chalaya ja sakta hai.
let bridgeClientOverride = null;
export function setBridgeClientOverrideForTests(client = null) {
  bridgeClientOverride = client || null;
  return true;
}

export async function withBridgeClient(fn) {
  if (bridgeClientOverride) return fn({ client: bridgeClientOverride });
  return withTelegramUserClient(fn);
}

export class BridgeChat {
  constructor(username, { buttonRole = () => '', readLimit = BRIDGE_DEFAULTS.readLimit } = {}) {
    this.username = String(username || '').replace(/^@+/, '');
    this.buttonRole = typeof buttonRole === 'function' ? buttonRole : () => '';
    this.readLimit = Math.max(1, Number(readLimit) || BRIDGE_DEFAULTS.readLimit);
    this.client = null;
    this.entity = null;
    this.state = {
      phase: 'idle',
      lastAction: '',
      lastError: '',
      lastScreenText: '',
      lastScreenButtons: [],
      recentScreens: [],
      lastChatAt: 0,
      lastOkAt: 0,
      step: 0,
      username: this.username,
      phone: '',
    };
    this.readCache = { at: 0, limit: 0, messages: [], inflight: null, ttlMs: 400, lastReadMs: 0, lastFloodMs: 0 };
  }

  setPhase(phase) {
    this.state.phase = phase;
  }

  async connect(client) {
    this.client = client;
    if (!this.entity) this.entity = await client.getEntity(`@${this.username}`);
    return this.entity;
  }

  async ensureOnline({ reason = '', force = false } = {}) {
    const client = this.client;
    if (!client) return false;
    try {
      if (typeof client.connected === 'boolean') {
        if (client.connected && !force) return true;
      } else if (typeof client.isConnected === 'function' && client.isConnected() && !force) {
        return true;
      } else if (!force) {
        return true;
      }
    } catch {}
    try {
      if (typeof client.connect === 'function') {
        await Promise.race([
          client.connect(),
          sleep(15_000).then(() => { throw new Error('connect 15s me nahi hua'); }),
        ]);
      }
    } catch (e) {
      console.warn(`[BridgeChat] 🔌 reconnect fail: ${String(e?.message || e).slice(0, 90)}`);
    }
    return true;
  }

  blockedMs() {
    return Math.max(0, Number(this.readCache.lastFloodMs) || 0);
  }

  async readMessages(limit = this.readLimit, { fresh = false } = {}) {
    const take = Math.max(1, Number(limit) || 10);
    const cache = this.readCache;
    if (!fresh && cache.messages.length && Date.now() - cache.at < cache.ttlMs) {
      return cache.limit === take ? cache.messages : cache.messages.slice(0, take);
    }
    if (cache.inflight) {
      try { return await cache.inflight; } catch {}
      return cache.messages;
    }
    cache.inflight = (async () => {
      let lastError = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (isDisconnectError(lastError) || attempt === 1) {
          await this.ensureOnline({ reason: `read (try ${attempt})` });
        }
        const startedAt = Date.now();
        try {
          const messages = await this.client.getMessages(this.entity, { limit: take });
          const readMs = Date.now() - startedAt;
          cache.lastReadMs = readMs;
          const list = Array.isArray(messages) ? messages : [...(messages || [])];
          if (readMs > 800) {
            cache.lastFloodMs = readMs;
            cache.ttlMs = Math.min(8_000, Math.max(600, readMs * 2));
            console.warn(`[BridgeChat] 🐢 chat read ${readMs}ms (Telegram flood wait) — agla read ${Math.round(cache.ttlMs)}ms cache se`);
          } else {
            cache.lastFloodMs = 0;
            cache.ttlMs = Math.min(1_500, Math.max(400, readMs * 3));
          }
          if (list.length) {
            cache.at = Date.now();
            cache.limit = take;
            cache.messages = list;
            return list;
          }
          lastError = new Error('Bot ki chat khali aayi (Telegram flood wait / read fail)');
        } catch (error) {
          cache.lastReadMs = Date.now() - startedAt;
          lastError = error;
          if (isDisconnectError(error)) console.warn('[BridgeChat] 🔌 read fail — Telegram client disconnect');
        }
        if (attempt < 2) {
          console.warn(`[BridgeChat] ⏳ chat read khali/fail (try ${attempt}/2) — ${String(lastError?.message || lastError).slice(0, 80)}`);
          await sleep(1_200);
        }
      }
      if (cache.messages.length) return cache.messages;
      return [];
    })();
    try {
      return await cache.inflight;
    } finally {
      cache.inflight = null;
    }
  }

  async screens(limit, readOpts = {}) {
    const messages = await this.readMessages(limit, readOpts);
    const parsed = [];
    for (const message of messages) {
      const buttons = await messageButtons(message);
      parsed.push({
        id: messageIdOf(message),
        text: messageTextOf(message),
        dateMs: messageDateMs(message),
        editMs: messageEditMs(message),
        out: Boolean(message?.out),
        hasMedia: messageHasMedia(message),
        buttons: buttons.map((button) => ({
          button,
          text: buttonTextOf(button),
          role: this.buttonRole(buttonTextOf(button)),
        })),
        raw: message,
      });
    }
    this.state.lastChatAt = Date.now();
    const inbound = parsed.filter((m) => !m.out);
    const hasContent = (m) => Boolean(m.text || m.buttons.length || m.hasMedia);
    const latest = inbound.find(hasContent) || inbound[0] || parsed.find(hasContent) || parsed[0] || null;
    if (latest) {
      this.state.lastScreenText = String(latest.text || '').slice(0, 400);
      this.state.lastScreenButtons = latest.buttons.map((b) => b.text);
      const entry = {
        at: Date.now(),
        phase: this.state.phase,
        text: String(latest.text || '').replace(/\s+/g, ' ').slice(0, 240),
        media: Boolean(latest.hasMedia),
        out: Boolean(latest.out),
        buttons: latest.buttons.map((b) => b.text).slice(0, 10),
      };
      const last = this.state.recentScreens[0];
      if (!last || last.text !== entry.text || last.buttons.join('|') !== entry.buttons.join('|')
        || Boolean(last.media) !== entry.media) {
        this.state.recentScreens = [entry, ...this.state.recentScreens].slice(0, 8);
        const shown = entry.text || (entry.media ? '(media, no text)' : '(no text)');
        console.log(`[BridgeChat] 📺 ${this.state.phase}: ${shown} · [${entry.buttons.join(' | ') || 'no buttons'}]`);
      }
    }
    return parsed;
  }

  async send(text) {
    const payload = String(text);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await this.ensureOnline({ reason: 'send' });
        await this.client.sendMessage(this.entity, { message: payload });
        this.state.lastAction = `send:${payload.slice(0, 24)}`;
        this.state.lastChatAt = Date.now();
        return true;
      } catch (error) {
        if (isDisconnectError(error) && attempt === 1) {
          await this.ensureOnline({ reason: 'send retry' });
          continue;
        }
        const flood = /FLOOD(?:_PREMIUM)?_WAIT_(\d+)/i.exec(String(error?.message || error));
        if (flood && attempt === 1) {
          const waitMs = Math.min(45_000, (Number(flood[1]) + 2) * 1_000);
          console.warn(`[BridgeChat] ⏳ Telegram flood wait ${Math.round(waitMs / 1000)}s — phir dobara bhejunga`);
          await sleep(waitMs);
          continue;
        }
        throw error;
      }
    }
    return false;
  }

  async click(entry) {
    const button = entry?.button || (typeof entry?.click === 'function' ? entry : null);
    if (!button) throw new Error('Button nahi mila');
    this.state.lastAction = `click:${entry?.text || button?.text || ''}`;
    this.setPhase(`click-${entry?.role || 'button'}`);
    const answer = await button.click({});
    const callback = String(answer?.message || '').trim().slice(0, 180);
    const label = String(entry?.text || button?.text || 'button');
    console.log(`[BridgeChat] click: ${label}${callback ? ` — callback: ${callback}` : ''}`);
    this.state.lastChatAt = Date.now();
    return callback;
  }

  async waitFor({ predicate, baseline, timeoutMs, shouldAbort, what = 'reply', pollMs, graceMs }) {
    const budget = Math.max(1_000, Number(timeoutMs) || BRIDGE_DEFAULTS.stepTimeoutMs);
    let deadline = Date.now() + budget;
    let extraMs = 0;
    const maxExtra = Math.max(30_000, Math.min(180_000, budget * 3));
    const every = Math.max(300, Number(pollMs) || BRIDGE_DEFAULTS.pollMs);
    let lastAll = [];
    while (Date.now() < deadline) {
      if (typeof shouldAbort === 'function' && shouldAbort()) throw new Error('aborted');
      const all = await this.screens(undefined, { fresh: true });
      const add = this.blockedMs();
      if (add > 0 && extraMs + add <= maxExtra) {
        extraMs += add;
        deadline += add;
      }
      lastAll = all;
      const fresh = baseline ? freshMessages(all, baseline) : all;
      const hit = predicate(fresh, all);
      if (hit) return hit;
      await sleep(every);
    }
    const grace = Math.max(0, Number(graceMs) || 0);
    if (grace) {
      const late = await this.scanForLateReply({ predicate, baseline, graceMs: grace, shouldAbort, what }).catch(() => null);
      if (late) return late;
    }
    const flat = (m) => String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    const inboundTail = lastAll.filter((m) => !m.out).map(flat).filter(Boolean).slice(0, 3).join(' || ');
    const ownTail = lastAll.filter((m) => m.out).map(flat).filter(Boolean).slice(0, 1).map((t) => `apna bheja: ${t}`).join('');
    const buttonsTail = (lastAll.find((m) => m.buttons && m.buttons.length)?.buttons || [])
      .map((b) => b.text).filter(Boolean).slice(0, 6).join(' | ');
    const tail = [inboundTail || '(bot ka text nahi aaya)', ownTail, buttonsTail ? `buttons: ${buttonsTail}` : 'buttons: none']
      .filter(Boolean).join(' · ');
    throw new Error(`${what} ka jawab ${Math.round(budget / 1000)}s (+${Math.round(extraMs / 1000)}s flood) me nahi aaya — ${tail}`);
  }

  async scanForLateReply({ predicate, baseline, graceMs, shouldAbort, what }) {
    const deadline = Date.now() + Math.max(0, Number(graceMs) || 0);
    while (Date.now() < deadline) {
      if (typeof shouldAbort === 'function' && shouldAbort()) throw new Error('aborted');
      const all = await this.screens(8, { fresh: true }).catch(() => []);
      const fresh = baseline ? freshMessages(all, baseline) : all;
      const hit = predicate(fresh, all);
      if (hit) return hit;
      await sleep(1_500);
    }
    return null;
  }

  // Bot ka jawab poora aane ka intezaar: jab tak latest message ka id na
  // badle, agla command mat bhejo.
  async settled(cfg = {}, { quietMs = 1_500, maxMs = 10_000 } = {}) {
    const every = Math.max(250, Number(cfg?.pollMs) || 1_200);
    const quiet = Math.max(400, Number(quietMs) || 1_500);
    let deadline = Date.now() + Math.max(quiet, Number(maxMs) || 9_000);
    let lastId = -1;
    let lastChange = Date.now();
    for (;;) {
      const all = await this.screens(6, { fresh: true });
      const add = this.blockedMs();
      if (add > 0) deadline += Math.min(30_000, add);
      const id = Number(all[0]?.id) || 0;
      if (id !== lastId) {
        lastId = id;
        lastChange = Date.now();
      } else if (Date.now() - lastChange >= quiet) {
        return all;
      }
      if (Date.now() >= deadline) return all;
      await sleep(every);
    }
  }

  // Button trigger: pehle click; screen na badle to button ka TEXT type
  // karke action trigger (world-bot rule).
  async trigger(entry, { cfg = {}, shouldAbort, what, predicate, baseline = null, timeoutMs = null } = {}) {
    const total = Math.max(5_000, Number(timeoutMs) || Number(cfg?.stepTimeoutMs) || BRIDGE_DEFAULTS.stepTimeoutMs);
    const grace = Math.min(total, Math.max(3_000, Number(cfg?.clickGraceMs) || 4_000));
    const before = baseline || screenSignature(await this.settled(cfg));
    const label = String(entry?.text || '').trim();
    let clickCallback = '';

    if (cfg?.trigger !== 'type') {
      try {
        clickCallback = (await this.click(entry)) || '';
        const hit = await this.waitFor({
          baseline: before, timeoutMs: grace, shouldAbort,
          what: `${what} (click)`, predicate, pollMs: cfg?.pollMs, graceMs: 20_000,
        });
        return hit;
      } catch (e) {
        if (/aborted/i.test(String(e?.message || ''))) throw e;
        try {
          const afterClick = await this.screens();
          if (screenSignature(afterClick) !== before) {
            console.log(`[BridgeChat] click ne screen badal di ("${label || what}") — text trigger skip`);
            const late = predicate ? predicate(freshMessages(afterClick, before), afterClick) : null;
            if (late) return late;
            return { clicked: true, screen: afterClick };
          }
        } catch {}
        if (clickCallback) {
          console.log(`[BridgeChat] ✅ click ka callback aaya ("${clickCallback.slice(0, 60)}") — text trigger skip`);
          return { clicked: true, callback: clickCallback };
        }
        console.warn(`[BridgeChat] click se "${label || what}" trigger nahi hua — text se try karunga`);
      }
    }

    await this.send(label);
    return this.waitFor({
      baseline: before, timeoutMs: total, shouldAbort,
      what: `${what} (text)`, predicate, pollMs: cfg?.pollMs,
      graceMs: cfg?.lateReplyGraceMs,
    });
  }

  getStatus() {
    return {
      ...this.state,
      lastScreenButtons: [...(this.state.lastScreenButtons || [])],
      recentScreens: [...(this.state.recentScreens || [])],
    };
  }
}
