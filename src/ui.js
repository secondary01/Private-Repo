// ===== 🎛️ UI — cards + keyboards (HTML parse mode) =====

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function section(title, lines = []) {
  return [`<b>${escapeHtml(title)}</b>`, ...lines.filter((l) => l !== undefined && l !== null && l !== '')].join('\n');
}

export function field(label, value) {
  return `${escapeHtml(label)}: ${value}`;
}

export function sub(text) {
  return `<i>${escapeHtml(text)}</i>`;
}

// Hardcoded GDX-style reply keyboard — /start ke baad chat ke NEECHE.
// Layout user ke phone jaisa, exactly 4x2. Baaki sab inline chat ke andar.
export function replyKeyboard() {
  return {
    keyboard: [
      [{ text: '📊 Status' }, { text: '▶️ Start All' }],
      [{ text: '🔗 Links' }, { text: '📋 Logs' }],
      [{ text: '🎯 Hits' }, { text: '⚙️ Settings' }],
      [{ text: '⏹ Stop All' }, { text: '🌐 Proxy' }],
    ],
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: 'Menu se chuno…',
  };
}

export function removeKeyboard() {
  return { remove_keyboard: true };
}

export function inlineKeyboard(rows = []) {
  return { inline_keyboard: rows };
}

export function welcomeCard({ sourcesTotal = 0, firstTryHost = '', telegramReady = false, telegramMe = '' } = {}) {
  return section('👋 Gold Drop Bot', [
    'Firebase pool se number + OTP — @Bigcityofferbot claim (auto).',
    '',
    field('📊 Firebase sources', `${sourcesTotal} ACTIVE${firstTryHost ? ` · first-try: ${escapeHtml(firstTryHost)}` : ''}`),
    field('👤 Telegram account', telegramReady ? `READY${telegramMe ? ` (${escapeHtml(telegramMe)})` : ''}` : 'SETUP PENDING — Settings → Add Telegram Account'),
    '',
    '👇 Menu neeche hai — button dabao:',
  ]);
}

export function offerCard() {
  return section('🟡 Gold Drop — @Bigcityofferbot', [
    'Number + OTP Firebase pool se aayenge; claim spare Telegram account se hoga.',
    '',
    '1️⃣ <b>🔥 Firebase pool se shuru karo</b> — Firebase URL add karo (ya skip karo, seed pool pehle se hai)',
    '2️⃣ <b>🏙️ @Bigcityofferbot claim (auto)</b> — claim loop shuru (STOP-only, koi target nahi)',
    '',
    sub('TODAY LIMIT aaye to Change Number dabakar agla number turant; invalid OTP par ek retry.'),
  ]);
}

export function offerKeyboard() {
  return inlineKeyboard([
    [{ text: '🔥 Firebase pool se shuru karo', callback_data: 'gd_pool_start' }],
    [{ text: '🏙️ @Bigcityofferbot claim (auto)', callback_data: 'gd_claim_start' }],
    [{ text: '📱 All Numbers', callback_data: 'gd_numbers' }],
    [{ text: '↩️ Home', callback_data: 'gd_home' }],
  ]);
}

export function firebaseAddCard({ returnTo = 'offer' } = {}) {
  void returnTo;
  return section('🔥 Firebase add karo', [
    'Firebase Realtime DB URL bhejo — ek line me ek URL, ya comma se alag.',
    'Bare hostname bhi chalega (https:// khud lag jayega).',
    'Optional auth: <code>https://xxx.firebaseio.com/ | DB_AUTH_SECRET</code>',
    '',
    '<b>Bhejo:</b> Firebase URL(s) yahan bhejo, ya .txt file bhejo.',
    sub('Jo URL abhi add hoga wahi agle run me SABSE PEHLE try hoga.'),
  ]);
}

export function firebaseAddKeyboard() {
  return inlineKeyboard([
    [{ text: '⏭ Skip — seed pool se shuru karo', callback_data: 'gd_add_skip' }],
    [{ text: '↩️ Back', callback_data: 'gd_offer' }],
  ]);
}

export function claimStartCard({ sourcesTotal = 0, firstTryHost = '', justAdded = 0, telegramReady = false } = {}) {
  return section('🏙️ @Bigcityofferbot claim (auto)', [
    field('📊 Firebase sources', `${sourcesTotal} ACTIVE${firstTryHost ? ` · first-try: ${escapeHtml(firstTryHost)}` : ''}`),
    justAdded ? field('➕ Abhi add hui', `${justAdded} source(s) — agle run me pehle try hongi`) : '',
    field('👤 Telegram account', telegramReady ? 'READY' : '❌ SETUP PENDING — pehle Settings → Add Telegram Account'),
    '',
    'Loop shuru karte hi pool se number ek-ek karke @Bigcityofferbot me jayenge, OTP Firebase inbox se khud type hoga.',
    'Loop sirf <b>⏹ Stop All</b> se rukta hai.',
  ]);
}

export function claimStartKeyboard({ telegramReady = false } = {}) {
  const rows = [];
  if (telegramReady) rows.push([{ text: '▶️ Claim loop shuru karo', callback_data: 'gd_claim_start' }]);
  rows.push([{ text: '👤 Telegram Account', callback_data: 'tg_account' }]);
  rows.push([{ text: '↩️ Back', callback_data: 'gd_offer' }]);
  return inlineKeyboard(rows);
}

export function statusCard({ sourcesTotal = 0, firstTryHost = '', telegram = {}, running = false, currentPhone = '', stats = {} } = {}) {
  return section('📊 Status', [
    field('🔥 Gold Drop loop', running ? `CHAL RAHA${currentPhone ? ` · current: <code>${escapeHtml(currentPhone)}</code>` : ''}` : 'ruka hua'),
    field('📊 Firebase sources', `${sourcesTotal} ACTIVE${firstTryHost ? ` · first-try: ${escapeHtml(firstTryHost)}` : ''}`),
    field('👤 Telegram account', telegram.configured ? `READY${telegram.me ? ` (${escapeHtml(telegram.me)})` : ''}` : `SETUP PENDING${telegram.missing?.length ? ` (${telegram.missing.join(', ')})` : ''}`),
    field('🎯 Claims', `processed ${stats.claimsProcessed || 0} · done ${stats.claimsDone || 0} · rewards ${stats.rewardsWon || 0}`),
    stats.lastReward ? field('🎁 Last reward', escapeHtml(stats.lastReward)) : '',
    stats.lastError ? field('⚠️ Last error', escapeHtml(stats.lastError)) : '',
  ]);
}

export function hitsCard({ stats = {} } = {}) {
  const any = (stats.claimsProcessed || 0) > 0;
  return section('🎯 Hits', [
    any ? '' : 'Abhi koi claim nahi hua — ▶️ Start All se loop shuru karo.',
    field('Processed', String(stats.claimsProcessed || 0)),
    field('Claims done', String(stats.claimsDone || 0)),
    field('Rewards won', String(stats.rewardsWon || 0)),
    stats.lastReward ? field('Last reward', escapeHtml(stats.lastReward)) : '',
    stats.lastRunAt ? field('Last run', new Date(stats.lastRunAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })) : '',
  ]);
}

export function diagCard({ telegram = {}, sourcesTotal = 0, firstTryHost = '', health = null, poolDiag = null, bridge = {}, stats = {}, logs = [] } = {}) {
  const fileOnlySession = Boolean(telegram.sessionPresent && telegram.sessionSource === 'file');
  const lines = [
    field('👤 Telegram', telegram.configured ? `READY${telegram.me ? ` (${escapeHtml(telegram.me)})` : ''} · session: ${telegram.sessionSource || '?'}${fileOnlySession ? ' · ⚠️ file-only — redeploy par login ud jayega, env me daalo' : ''}` : `SETUP PENDING (${(telegram.missing || []).join(', ')})`),
    field('📊 Firebase sources', `${healthLine(sourcesTotal, health)}${firstTryHost ? ` · first-try: ${escapeHtml(firstTryHost)}` : ''}`),
  ];
  if (poolDiag) {
    const rejects = Object.entries(poolDiag.rejectReasons || {}).filter(([, n]) => n > 0).map(([k, n]) => `${k}:${n}`).join(', ');
    lines.push(field('🔍 Last pool load', `${escapeHtml(poolDiag.sourceHost || '')}: clients ${poolDiag.clientsFetched} → ${poolDiag.clientsParsed} numbers${rejects ? ` · reject {${escapeHtml(rejects)}}` : ''}${poolDiag.error ? ` · err: ${escapeHtml(poolDiag.error)}` : ''}`));
  } else {
    lines.push(field('🔍 Last pool load', 'abhi koi pool scan nahi hua'));
  }
  lines.push(field('🏙️ Bridge', bridge.phase ? `${escapeHtml(bridge.phase)}${bridge.lastError ? ` · err: ${escapeHtml(bridge.lastError)}` : ''}` : 'idle'));
  lines.push(field('🎯 Claims', `processed ${stats.claimsProcessed || 0} · done ${stats.claimsDone || 0} · rewards ${stats.rewardsWon || 0}`));
  lines.push('');
  lines.push('<b>📋 Recent logs:</b>');
  if (logs.length) {
    for (const l of logs.slice(-12)) lines.push(`<code>${escapeHtml(l)}</code>`);
  } else {
    lines.push(sub('abhi koi log nahi'));
  }
  return section('📋 Logs / Diagnose', lines);
}

export function settingsCard() {
  return section('⚙️ Settings', [
    'Gold Drop ONLY — is bot me aur kuch nahi hai (no web run, no captcha, no Swiggy, no shop).',
    '',
    '👤 Telegram Account — spare account login / session',
    '🔗 Firebase Sources — pool ke DBs add / first-try / TXT',
  ]);
}

export function settingsKeyboard() {
  return inlineKeyboard([
    [{ text: '👤 Telegram Account', callback_data: 'tg_account' }],
    [{ text: '🔗 Firebase Sources', callback_data: 'src_list' }],
    [{ text: '📋 Logs / Diagnose', callback_data: 'gd_diag' }],
    [{ text: '↩️ Home', callback_data: 'gd_home' }],
  ]);
}

export function proxyCard() {
  return section('🌐 Proxy', [
    'Is Gold Drop flow me proxy use nahi hota.',
    '',
    'Claim spare Telegram account (MTProto) se hota hai — browser/web nahi, isliye proxy setting nahi hai.',
  ]);
}

export function telegramAccountCard({ status = {}, loginStage = '' } = {}) {
  const ready = Boolean(status.apiIdPresent && status.apiHashPresent && status.sessionPresent);
  const fileOnlySession = Boolean(status.sessionPresent && status.sessionSource === 'file');
  const lines = [
    field('Status', status.loginInProgress ? '⏳ LOGIN CHAL RAHA' : (ready ? 'READY' : 'SETUP PENDING')),
    field('API ID', status.apiIdPresent ? '✅ saved' : '❌ missing'),
    field('API hash', status.apiHashPresent ? '✅ saved' : '❌ missing'),
    field('Credential source', status.apiCredentialsSource || 'not set'),
    field('Session', status.sessionPresent ? `✅ saved (${status.sessionSource || '?'})` : '❌ login nahi'),
    status.me ? field('Account', status.me) : '',
    loginStage ? field('Stage', loginStage) : '',
    status.lastError ? field('Last error', escapeHtml(status.lastError)) : '',
    '',
  ];
  if (fileOnlySession) {
    // BUG 1 ka asal kaaran: file-only session agle deploy/restart par
    // mit jata hai — user ko yahin, har baar, yaad dilana zaroori hai.
    lines.push('<b>⚠️ Session sirf file me hai — agle deploy/restart par login UD JAYEGA.</b>');
    lines.push('Abhi "📋 Session env ke liye copy karo" dabao aur Railway → Variables me <code>TELEGRAM_SESSION</code> env var me paste karo, phir redeploy karo. Tabhi login bachega.');
    lines.push('');
  }
  lines.push(sub('Sirf spare account. Session chat me kabhi nahi dikhegi; API hash bhi kabhi display nahi hota.'));
  return section('👤 Telegram Account', lines);
}

export function telegramAccountKeyboard({ ready = false, sessionPresent = false } = {}) {
  const rows = [[{ text: '➕ Add Telegram Account', callback_data: 'tg_login' }]];
  if (sessionPresent) rows.push([{ text: '📋 Session env ke liye copy karo', callback_data: 'tg_session_copy' }]);
  if (sessionPresent) rows.push([{ text: '🗑 Session hatao (logout)', callback_data: 'tg_session_reset' }]);
  rows.push([{ text: '↩️ Settings', callback_data: 'gd_settings' }]);
  void ready;
  return inlineKeyboard(rows);
}

// Source counts imaandari se: "ACTIVE" sirf tab jab verify hua ho.
// Boot ke baad sab unknown hote hain — configured ≠ verified.
function healthLine(total, health) {
  if (!health || typeof health !== 'object') return `${total} configured`;
  const v = Number(health.verifiedOk) || 0;
  const q = Number(health.quarantined) || 0;
  const d = Number(health.deactivated) || 0;
  const u = Number(health.unknown) || 0;
  if (!v && !q) return `${total} configured (abhi verify nahi hue)`;
  const parts = [`${total} configured`];
  if (v) parts.push(`${v} verified-ok`);
  if (q) parts.push(`${q} quarantined${d ? ` (${d} deactivated)` : ''}`);
  if (u) parts.push(`${u} unknown`);
  return parts.join(' · ');
}

export function sourcesCard({ sources = [], firstTryId = '', total = 0, health = null } = {}) {
  const lines = [
    field('Total sources', healthLine(total, health)),
    firstTryId ? field('First-try', escapeHtml((sources.find((s) => s.id === firstTryId)?.name || ''))) : '',
    '',
  ];
  const shown = sources.slice(0, 8);
  for (const s of shown) {
    const mark = s.id === firstTryId ? '⭐ ' : '';
    lines.push(`${mark}<code>${escapeHtml(s.name)}</code> — ${escapeHtml(s.url.replace('https://', ''))}`);
  }
  if (total > shown.length) lines.push(sub(`…aur ${total - shown.length} sources — poori list TXT download karo.`));
  if (!total) lines.push('Koi source nahi — ➕ Add Firebase (Bulk) se add karo.');
  return section('🔗 Firebase Sources', lines);
}

export function sourcesKeyboard({ sources = [], firstTryId = '' } = {}) {
  const rows = [];
  for (const s of sources.slice(0, 8)) {
    const row = [];
    if (s.id !== firstTryId) row.push({ text: `⭐ ${s.name}`, callback_data: `src_first_${s.id}` });
    row.push({ text: `🗑 ${s.name}`, callback_data: `src_del_${s.id}` });
    rows.push(row);
  }
  rows.push([{ text: '➕ Add Firebase (Bulk)', callback_data: 'src_add' }]);
  rows.push([{ text: '📱 Devices dekho', callback_data: 'src_devices' }]);
  rows.push([{ text: '📱 All Numbers', callback_data: 'gd_numbers' }]);
  rows.push([
    { text: '⬇️ Download TXT', callback_data: 'src_txt_down' },
    { text: '⬆️ Upload TXT', callback_data: 'src_txt_up' },
  ]);
  rows.push([{ text: '↩️ Settings', callback_data: 'gd_settings' }]);
  return inlineKeyboard(rows);
}

// ===== 📱 Devices — clients node, real online/offline =====
// online: device ke status fields se (online/isOnline/connected/active/
// presence/status/state). Status na mile to "unknown" — kabhi fake nahi.
export function devicesCard({ sourceName = '', host = '', devices = [], total = 0, online = 0, offline = 0, unknown = 0, error = '', proxNumbersNode = false } = {}) {
  if (error) {
    return section(`📱 Devices — ${sourceName}`, [
      field('❌ Error', escapeHtml(error)),
      '',
      'Source reachable nahi hai ya clients node nahi mila — URL/auth check karo.',
    ]);
  }
  if (proxNumbersNode) {
    return section('📱 Devices — Pro-X', [
      'Is source me devices nahi hote — ye Pro-X numbers node hai.',
      '',
      'Numbers dekhne ke liye 📱 All Numbers dabao.',
    ]);
  }
  const lines = [
    field('📱 Devices', `${total} (🟢 ${online} online · 🔴 ${offline} offline · ⚪ ${unknown} unknown)`),
    '',
  ];
  for (const d of devices.slice(0, 15)) {
    const icon = d.online === true ? '🟢' : d.online === false ? '🔴' : '⚪';
    const state = d.online === true ? 'online' : d.online === false ? 'offline' : 'unknown';
    lines.push(`${icon} <code>${escapeHtml(String(d.label || 'device').slice(0, 28))}</code> — ${state} · ${d.phoneCount} number(s)${d.joined ? ` · ${escapeHtml(d.joined)}` : ''}`);
  }
  if (total > 15) lines.push(sub(`…aur ${total - 15} devices`));
  if (!total) lines.push('Is source me koi device nahi mila (clients node khali hai).');
  return section(`📱 Devices — ${sourceName}`, lines);
}

export function devicesKeyboard() {
  return inlineKeyboard([
    [{ text: '🔗 Sources', callback_data: 'src_list' }],
    [{ text: '↩️ Home', callback_data: 'gd_home' }],
  ]);
}

export function devicesPickerKeyboard({ sources = [], prox = null } = {}) {
  const rows = [];
  for (const s of sources.slice(0, 8)) rows.push([{ text: `📱 ${s.name}`, callback_data: `src_dev_${s.id}` }]);
  if (prox?.configured) rows.push([{ text: '📱 Pro-X', callback_data: 'src_dev_prox' }]);
  rows.push([{ text: '↩️ Sources', callback_data: 'src_list' }]);
  return inlineKeyboard(rows);
}

// ===== 📱 All Numbers — pool ke saare numbers, ek list =====
// Claim loop jin numbers ko ek-ek karke leta hai, wahi list hai.
export function numbersCard({ numbers = [], offset = 0, total = 0, freshCount = 0, usedCount = 0, perSource = [], error = '', pageSize = 15 } = {}) {
  const lines = [
    field('📱 All Numbers', `${total} (✅ ${freshCount} fresh · ♻️ ${usedCount} used)`),
    '',
  ];
  const page = numbers.slice(offset, offset + pageSize);
  for (const n of page) {
    lines.push(`${n.fresh ? '✅' : '♻️'} <code>${escapeHtml(n.phone)}</code> — ${escapeHtml(n.sourceName)}${n.status ? ` · ${escapeHtml(n.status)}` : ''}`);
  }
  if (!page.length) lines.push('Koi number nahi mila — pool khali hai ya sources fail ho rahe hain.');
  // Scan diagnostics: kitne skip (quarantined/deactivated) hue, kitne fail.
  const skipped = (perSource || []).filter((p) => p.skipped).length;
  const failed = (perSource || []).filter((p) => p.error && !p.skipped).length;
  if (skipped || failed) {
    const bits = [];
    if (skipped) bits.push(`${skipped} skip (deactivated/quarantined — scan me fetch nahi hue)`);
    if (failed) bits.push(`${failed} fail`);
    lines.push('', sub(`⚠️ Scan: ${bits.join(' · ')}`));
  }
  const failedList = (perSource || []).filter((p) => p.error && !p.skipped);
  if (failedList.length) {
    lines.push('', sub(`⚠️ ${failedList.length} source(s) fail: ${escapeHtml(failedList[0].host || failedList[0].name || '')} — ${escapeHtml(String(failedList[0].error || '').slice(0, 80))}`));
  }
  return section('📱 All Numbers', lines);
}

export function numbersKeyboard({ offset = 0, total = 0, pageSize = 15 } = {}) {
  const rows = [];
  const nav = [];
  if (offset > 0) nav.push({ text: '⏮ Prev', callback_data: `nums_p_${Math.max(0, offset - pageSize)}` });
  if (offset + pageSize < total) nav.push({ text: '⏭ Next', callback_data: `nums_p_${offset + pageSize}` });
  if (nav.length) rows.push(nav);
  rows.push([{ text: '🔄 Refresh', callback_data: 'nums_refresh' }]);
  rows.push([{ text: '↩️ Home', callback_data: 'gd_home' }]);
  return inlineKeyboard(rows);
}
