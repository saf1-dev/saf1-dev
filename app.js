/* ═══════════════════════════════════════════════
   CASHFLOW COMPANION — app.js
   Local-browser profile login + full game logic
════════════════════════════════════════════════ */

'use strict';

// ─── Constants ────────────────────────────────
const STORAGE_PROFILES_KEY = 'cf_profiles';       // All saved profiles
const STORAGE_SESSION_KEY  = 'cf_active_session'; // Currently logged-in profileId
const STORAGE_ROOM_KEY     = 'cf_room_';           // Prefix: cf_room_<code>
const STORAGE_THEME_KEY    = 'cf_theme';

const INCOME_FIELDS = [
  ['salary',   'Salary'],
  ['interest', 'Interest'],
  ['dividend', 'Dividends'],
  ['rental',   'Rental'],
  ['business', 'Business'],
  ['other',    'Other Income'],
];
const EXPENSE_FIELDS = [
  ['taxes',       'Taxes'],
  ['mortgage',    'Mortgage'],
  ['schoolLoan',  'School Loan'],
  ['carLoan',     'Car Loan'],
  ['creditCard',  'Credit Card'],
  ['retailDebt',  'Retail Debt'],
  ['child',       'Child Expenses'],
  ['other',       'Other Expenses'],
];
const TX_ICONS = {
  'Payday':           '💰',
  'Asset Purchase':   '🏢',
  'Asset Sale':       '🔄',
  'Dividend Received':'📈',
  'Expense Payment':  '📉',
  'Debt Repayment':   '💸',
  'Windfall':         '🎁',
  'Other':            '💬',
};
const AVATAR_COLORS = 10; // av-0 … av-9

// ─── Helpers ──────────────────────────────────
const $ = (id) => document.getElementById(id);
const genId   = () => Math.random().toString(36).slice(2, 9);
const genCode = () => Math.random().toString(36).slice(2, 6).toUpperCase();

function fmtMoney(n) {
  const v = Math.round(Number(n) || 0);
  if (v === 0) return '$0';
  const abs = Math.abs(v);
  const str = abs >= 1_000_000 ? `$${(abs/1_000_000).toFixed(1)}M`
             : abs >= 1_000    ? `$${(abs/1_000).toFixed(1)}K`
             : `$${abs.toLocaleString()}`;
  return v < 0 ? `-${str}` : str;
}

function initials(name) {
  return (name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
}

function avatarClass(idx) {
  return `av-${idx % AVATAR_COLORS}`;
}

function tsLabel(ts) {
  return new Date(ts).toLocaleString(undefined, { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
}

// ─── Local Storage helpers ────────────────────
function loadProfiles() {
  try { return JSON.parse(localStorage.getItem(STORAGE_PROFILES_KEY) || '{}'); }
  catch { return {}; }
}
function saveProfiles(profiles) {
  localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
}
function loadActiveSession() {
  return localStorage.getItem(STORAGE_SESSION_KEY) || null;
}
function saveActiveSession(profileId) {
  if (profileId) localStorage.setItem(STORAGE_SESSION_KEY, profileId);
  else localStorage.removeItem(STORAGE_SESSION_KEY);
}
function loadRoom(code) {
  try { return JSON.parse(localStorage.getItem(STORAGE_ROOM_KEY + code) || 'null'); }
  catch { return null; }
}
function saveRoom(code, data) {
  localStorage.setItem(STORAGE_ROOM_KEY + code, JSON.stringify(data));
}

// ─── Default player data ──────────────────────
function makePlayer(name, profession = '', startCash = 0) {
  return {
    id: genId(),
    name: name.trim(),
    profession: profession.trim(),
    cash: Number(startCash) || 0,
    avatarIdx: Object.keys(loadProfiles()).length % AVATAR_COLORS,
    income:   { salary:0, interest:0, dividend:0, rental:0, business:0, other:0 },
    expenses: { taxes:0, mortgage:0, schoolLoan:0, carLoan:0, creditCard:0, retailDebt:0, child:0, other:0 },
    assets: [],
    liabilities: [],
    transactions: [],
  };
}

// ─── Calculations ─────────────────────────────
function totalIncome(p) {
  const base = Object.values(p.income || {}).reduce((s, v) => s + (Number(v)||0), 0);
  const assetCF = (p.assets || []).reduce((s, a) => s + (Number(a.monthlyCashFlow)||0), 0);
  return base + assetCF;
}
function totalExpenses(p) {
  return Object.values(p.expenses || {}).reduce((s, v) => s + (Number(v)||0), 0);
}
function monthlyCashFlow(p) {
  return totalIncome(p) - totalExpenses(p);
}
function passiveIncome(p) {
  const assetCF = (p.assets || []).reduce((s, a) => s + (Number(a.monthlyCashFlow)||0), 0);
  const i = p.income || {};
  return assetCF + (Number(i.interest)||0) + (Number(i.dividend)||0) + (Number(i.rental)||0) + (Number(i.business)||0);
}
function isFinanciallyFree(p) {
  const exp = totalExpenses(p);
  return exp > 0 && passiveIncome(p) >= exp;
}
function freedomPercent(p) {
  const exp = totalExpenses(p);
  if (exp <= 0) return 0;
  return Math.min(100, Math.round(passiveIncome(p) / exp * 100));
}

// ─── App State ────────────────────────────────
let state = {
  activeProfileId: null,   // The logged-in player's profile ID
  roomCode: null,          // Current room code
  room: null,              // Room object { players: [...] }
  viewingPlayerId: null,   // Which player's dashboard is shown
};

function me() {
  if (!state.room || !state.activeProfileId) return null;
  return state.room.players.find(p => p.id === state.activeProfileId) || null;
}
function viewingPlayer() {
  if (!state.room) return null;
  const id = state.viewingPlayerId || state.activeProfileId;
  return state.room.players.find(p => p.id === id) || me();
}

// ─── Persistence ─────────────────────────────
function persistRoom() {
  if (state.roomCode && state.room) saveRoom(state.roomCode, state.room);
}
function persistProfile() {
  const p = me();
  if (!p) return;
  const profiles = loadProfiles();
  profiles[p.id] = { name: p.name, profession: p.profession, avatarIdx: p.avatarIdx };
  saveProfiles(profiles);
}

// ─── BroadcastChannel for cross-tab sync ──────
let bc = null;
function initBroadcast() {
  if (bc) { try { bc.close(); } catch {} }
  if (!state.roomCode) return;
  bc = new BroadcastChannel('cf_room_' + state.roomCode);
  bc.onmessage = () => {
    // Another tab saved — reload room
    state.room = loadRoom(state.roomCode);
    renderApp();
  };
}
function broadcastUpdate() {
  if (bc) try { bc.postMessage('update'); } catch {}
}

// ═══════════════════════════════════════════════
//  LOGIN SCREEN
// ═══════════════════════════════════════════════
function showLoginScreen() {
  $('loginScreen').style.display = 'flex';
  $('appShell').style.display = 'none';
  renderProfileList();
}
function showAppShell() {
  $('loginScreen').style.display = 'none';
  $('appShell').style.display = 'flex';
}

function renderProfileList() {
  const profiles = loadProfiles();
  const list = $('profileList');
  const noMsg = $('noProfilesMsg');
  const keys = Object.keys(profiles);

  if (keys.length === 0) {
    list.innerHTML = '';
    noMsg.style.display = '';
    return;
  }
  noMsg.style.display = 'none';
  list.innerHTML = keys.map(id => {
    const pr = profiles[id];
    const av = avatarClass(pr.avatarIdx ?? 0);
    return `
    <div class="profile-row" data-profile-id="${id}">
      <div class="avatar ${av}">${initials(pr.name)}</div>
      <div class="profile-row-info">
        <strong>${escHtml(pr.name)}</strong>
        <span>${escHtml(pr.profession || 'No profession')}</span>
      </div>
      <button class="profile-enter-btn" data-enter="${id}">Enter</button>
      <button class="profile-delete-btn" data-delete-profile="${id}" title="Delete profile">✕</button>
    </div>`;
  }).join('');

  list.querySelectorAll('[data-enter]').forEach(btn => {
    btn.onclick = () => loginAsProfile(btn.dataset.enter);
  });
  list.querySelectorAll('[data-delete-profile]').forEach(btn => {
    btn.onclick = () => promptDeleteProfile(btn.dataset.deleteProfile);
  });
}

function loginAsProfile(profileId) {
  const profiles = loadProfiles();
  const pr = profiles[profileId];
  if (!pr) return;

  state.activeProfileId = profileId;
  saveActiveSession(profileId);

  // Create or join a room using this profile's last room, or make a new one
  const savedCode = pr.lastRoom || null;
  const code = savedCode || genCode();
  enterRoom(code, profileId, pr);
}

function createAndLoginProfile() {
  const name = $('loginName').value.trim();
  if (!name) { $('loginName').focus(); return; }
  const profession = $('loginProfession').value.trim();
  const cash = Number($('loginCash').value) || 0;

  const player = makePlayer(name, profession, cash);
  const id = player.id;

  // Save profile record
  const profiles = loadProfiles();
  profiles[id] = { name: player.name, profession: player.profession, avatarIdx: player.avatarIdx };
  saveProfiles(profiles);

  state.activeProfileId = id;
  saveActiveSession(id);

  const code = genCode();
  enterRoom(code, id, player);
}

function promptDeleteProfile(id) {
  const profiles = loadProfiles();
  const pr = profiles[id];
  if (!pr) return;
  $('deleteProfileMsg').textContent = `Delete "${pr.name}"? This cannot be undone.`;
  const dlg = $('deleteProfileDialog');
  dlg.showModal();
  $('confirmDeleteBtn').onclick = () => {
    delete profiles[id];
    saveProfiles(profiles);
    dlg.close();
    renderProfileList();
  };
  $('cancelDeleteBtn').onclick = () => dlg.close();
}

// ═══════════════════════════════════════════════
//  ROOM MANAGEMENT
// ═══════════════════════════════════════════════
function enterRoom(code, profileId, playerData) {
  code = code.toUpperCase().slice(0, 8);
  let room = loadRoom(code);

  if (!room) {
    // New room — this player is host
    room = { code, players: [] };
  }

  // If the profile isn't in the room, add them
  const exists = room.players.find(p => p.id === profileId);
  if (!exists) {
    const player = typeof playerData === 'object' && playerData.income
      ? playerData  // full player object
      : makePlayer(playerData.name, playerData.profession || '', playerData.cash || 0);
    player.id = profileId; // ensure ID matches profile
    room.players.push(player);
  }

  state.roomCode = code;
  state.room = room;
  state.viewingPlayerId = profileId;

  // Save last room on profile
  const profiles = loadProfiles();
  if (profiles[profileId]) {
    profiles[profileId].lastRoom = code;
    saveProfiles(profiles);
  }

  saveRoom(code, room);
  initBroadcast();
  showAppShell();
  renderApp();
}

function joinRoomByCode(code) {
  if (!code) return;
  const pr = loadProfiles()[state.activeProfileId];
  if (!pr) return;
  enterRoom(code, state.activeProfileId, pr);
}

function createNewRoom() {
  const pr = loadProfiles()[state.activeProfileId];
  if (!pr) return;
  enterRoom(genCode(), state.activeProfileId, pr);
}

// ═══════════════════════════════════════════════
//  RENDER APP
// ═══════════════════════════════════════════════
function renderApp() {
  if (!state.room || !state.activeProfileId) return;
  const player = viewingPlayer();
  const myPlayer = me();

  // ── Topbar ──
  $('currentRoomLabel').textContent = state.roomCode;
  $('activePlayerHeading').textContent = player
    ? `${player.name}${player.id !== myPlayer?.id ? ' (view only)' : ''}`
    : 'No player';

  // ── Current user sidebar badge ──
  if (myPlayer) {
    const av = avatarClass(myPlayer.avatarIdx ?? 0);
    $('currentUserAvatar').className = `avatar ${av}`;
    $('currentUserAvatar').textContent = initials(myPlayer.name);
    $('currentUserName').textContent = myPlayer.name;
    $('currentUserProfession').textContent = myPlayer.profession || 'No profession';
  }

  // ── Metrics ──
  if (player) {
    const inc = totalIncome(player);
    const exp = totalExpenses(player);
    const cf  = monthlyCashFlow(player);
    const pas = passiveIncome(player);
    const free = isFinanciallyFree(player);

    $('cashMetric').textContent    = fmtMoney(player.cash);
    $('cashMetric').className      = Number(player.cash) < 0 ? 'negative' : '';
    $('incomeMetric').textContent  = fmtMoney(inc);
    $('expenseMetric').textContent = fmtMoney(exp);
    $('cashflowMetric').textContent = fmtMoney(cf);
    $('cashflowMetric').className   = cf < 0 ? 'negative' : '';
    $('passiveMetric').textContent  = fmtMoney(pas);
    $('freedomMetric').textContent  = free ? '✅ Financially Free!' : `${freedomPercent(player)}% there`;
    $('freedomMetric').style.color  = free ? 'var(--green)' : '';
  }

  // ── Financial statement form ──
  if (player) {
    $('playerNameInput').value  = player.name;
    $('professionInput').value  = player.profession || '';
    $('cashInput').value        = player.cash;

    renderNumberFields($('incomeFields'),  INCOME_FIELDS,  player.income   || {}, player.id === myPlayer?.id);
    renderNumberFields($('expenseFields'), EXPENSE_FIELDS, player.expenses || {}, player.id === myPlayer?.id);
  }

  // ── Player list ──
  renderPlayerList();

  // ── Leaderboard ──
  renderLeaderboard();

  // ── Assets & Liabilities ──
  if (player) {
    renderAssetsTable(player);
    renderLiabilitiesTable(player);
    renderTransactions(player);
  }
}

function renderNumberFields(container, fields, data, editable) {
  container.innerHTML = fields.map(([key, label]) => `
    <div class="number-field-row">
      <label>${label}</label>
      ${editable
        ? `<input type="number" step="1" class="income-expense-input" data-key="${key}" value="${Number(data[key]||0)}" />`
        : `<span class="mono">${fmtMoney(data[key]||0)}</span>`}
    </div>`).join('');
}

function renderPlayerList() {
  const list = $('playerList');
  list.innerHTML = '';
  $('playerCount').textContent = (state.room?.players || []).length;

  (state.room?.players || []).forEach((p, idx) => {
    const av = avatarClass(p.avatarIdx ?? idx);
    const isMe = p.id === state.activeProfileId;
    const isViewing = p.id === (state.viewingPlayerId || state.activeProfileId);
    const free = isFinanciallyFree(p);
    const div = document.createElement('div');
    div.className = `player-item${isViewing ? ' active' : ''}`;
    div.innerHTML = `
      <div class="avatar ${av}">${initials(p.name)}</div>
      <div class="player-item-info">
        <strong>${escHtml(p.name)}${isMe ? ' <em style="font-weight:400;font-style:normal;color:var(--text3)">(you)</em>' : ''}</strong>
        <span>${fmtMoney(p.cash)}</span>
      </div>
      ${free ? '<span class="freedom-pip" title="Financially Free">💚</span>' : ''}`;
    div.onclick = () => {
      state.viewingPlayerId = p.id;
      renderApp();
    };
    list.appendChild(div);
  });
}

function renderLeaderboard() {
  const mode = $('leaderboardSelect')?.value || 'cash';
  const players = [...(state.room?.players || [])];

  players.sort((a, b) => {
    if (mode === 'cash')     return (b.cash || 0) - (a.cash || 0);
    if (mode === 'cashflow') return monthlyCashFlow(b) - monthlyCashFlow(a);
    if (mode === 'freedom')  return freedomPercent(b) - freedomPercent(a);
    return 0;
  });

  const ranks = ['gold', 'silver', 'bronze'];
  $('leaderboard').innerHTML = players.map((p, i) => {
    const av = avatarClass(p.avatarIdx ?? i);
    const isMe = p.id === state.activeProfileId;
    const free = isFinanciallyFree(p);
    let valueStr, subStr;
    if (mode === 'cash') {
      valueStr = fmtMoney(p.cash || 0);
      subStr   = `${fmtMoney(monthlyCashFlow(p))}/mo`;
    } else if (mode === 'cashflow') {
      valueStr = `${fmtMoney(monthlyCashFlow(p))}/mo`;
      subStr   = `cash: ${fmtMoney(p.cash || 0)}`;
    } else {
      valueStr = `${freedomPercent(p)}%`;
      subStr   = `passive: ${fmtMoney(passiveIncome(p))}`;
    }
    const cf = monthlyCashFlow(p);
    return `
    <div class="lb-row${isMe ? ' is-me' : ''}">
      <div class="lb-rank ${ranks[i] || ''}">${i + 1}</div>
      <div class="avatar ${av}">${initials(p.name)}</div>
      <div class="lb-info">
        <strong>${escHtml(p.name)}${isMe ? ' (you)' : ''}${free ? ' 💚' : ''}</strong>
        <span>${escHtml(p.profession || 'No profession')}</span>
      </div>
      <div class="lb-value">
        <strong style="color:${cf < 0 ? 'var(--red)' : cf > 0 ? 'var(--green)' : ''}">${valueStr}</strong>
        <span>${subStr}</span>
      </div>
    </div>`;
  }).join('');
}

function renderAssetsTable(player) {
  const tbody = $('assetsTable');
  const canEdit = player.id === state.activeProfileId;
  tbody.innerHTML = (player.assets || []).map((a, idx) => `
    <tr>
      <td>${escHtml(a.name)}</td>
      <td class="mono">${a.qty || 1}</td>
      <td class="mono">${fmtMoney(a.purchasePrice)}</td>
      <td class="mono">${fmtMoney(a.currentValue)}</td>
      <td class="mono ${(a.monthlyCashFlow||0) >= 0 ? 'positive-val' : 'negative-val'}">${fmtMoney(a.monthlyCashFlow)}</td>
      <td>${canEdit ? `<button class="icon-button remove-asset" data-idx="${idx}" title="Remove">✕</button>` : ''}</td>
    </tr>`).join('') || `<tr><td colspan="6" style="color:var(--text3);text-align:center;padding:1rem">No assets yet</td></tr>`;

  tbody.querySelectorAll('.remove-asset').forEach(btn => {
    btn.onclick = () => {
      const p = me();
      if (!p) return;
      const i = parseInt(btn.dataset.idx);
      const asset = p.assets[i];
      if (asset) {
        addTx(p, 'Asset Sale', `Sold: ${asset.name}`, asset.currentValue || asset.purchasePrice || 0);
      }
      p.assets.splice(i, 1);
      save();
    };
  });
}

function renderLiabilitiesTable(player) {
  const tbody = $('liabilitiesTable');
  const canEdit = player.id === state.activeProfileId;
  tbody.innerHTML = (player.liabilities || []).map((l, idx) => `
    <tr>
      <td>${escHtml(l.name)}</td>
      <td class="mono negative-val">${fmtMoney(l.balance)}</td>
      <td class="mono">${fmtMoney(l.monthlyPayment)}</td>
      <td>${canEdit ? `<button class="icon-button remove-liab" data-idx="${idx}" title="Remove">✕</button>` : ''}</td>
    </tr>`).join('') || `<tr><td colspan="4" style="color:var(--text3);text-align:center;padding:1rem">No liabilities</td></tr>`;

  tbody.querySelectorAll('.remove-liab').forEach(btn => {
    btn.onclick = () => {
      const p = me();
      if (!p) return;
      p.liabilities.splice(parseInt(btn.dataset.idx), 1);
      save();
    };
  });
}

function renderTransactions(player) {
  const list = $('transactionsList');
  const txs = [...(player.transactions || [])].reverse().slice(0, 40);
  if (!txs.length) {
    list.innerHTML = `<p style="color:var(--text3);padding:1rem;text-align:center">No transactions yet</p>`;
    return;
  }
  list.innerHTML = txs.map(t => {
    const pos = (t.amount || 0) >= 0;
    return `
    <div class="tx-row">
      <div class="tx-icon">${TX_ICONS[t.type] || '💬'}</div>
      <div class="tx-body">
        <div class="tx-type">${escHtml(t.type)}</div>
        <div class="tx-desc">${escHtml(t.desc || '')}</div>
        <div class="tx-ts">${tsLabel(t.ts)}</div>
      </div>
      <div>
        <div class="tx-amount" style="color:${pos ? 'var(--green)' : 'var(--red)'}">${pos ? '+' : ''}${fmtMoney(t.amount)}</div>
        <div class="tx-balance">${fmtMoney(t.newBalance)}</div>
      </div>
    </div>`;
  }).join('');
}

// ─── Transactions ─────────────────────────────
function addTx(player, type, desc, amount) {
  const prev = Number(player.cash) || 0;
  player.cash = prev + amount;
  player.transactions = player.transactions || [];
  player.transactions.push({
    id: genId(), type, desc, amount,
    prevBalance: prev, newBalance: player.cash, ts: Date.now(),
  });
}

// ─── Save & broadcast ─────────────────────────
function save() {
  persistRoom();
  broadcastUpdate();
  renderApp();
}

// ─── Statement save ───────────────────────────
function saveStatement() {
  const p = me();
  if (!p) return;

  const newCash = Number($('cashInput').value) || 0;
  if (newCash !== p.cash) {
    const diff = newCash - p.cash;
    addTx(p, 'Other', 'Cash balance adjusted', diff);
  }
  p.name       = $('playerNameInput').value.trim() || p.name;
  p.profession = $('professionInput').value.trim();

  // Collect income/expense fields
  document.querySelectorAll('.income-expense-input').forEach(inp => {
    const key = inp.dataset.key;
    if (INCOME_FIELDS.some(([k]) => k === key)) p.income[key] = Number(inp.value) || 0;
    if (EXPENSE_FIELDS.some(([k]) => k === key)) p.expenses[key] = Number(inp.value) || 0;
  });

  persistProfile();
  save();
}

// ─── HTML escape ──────────────────────────────
function escHtml(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ═══════════════════════════════════════════════
//  BIND EVENTS
// ═══════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {

  // ── Theme ──
  const savedTheme = localStorage.getItem(STORAGE_THEME_KEY) || 'dark';
  if (savedTheme === 'light') {
    document.body.classList.remove('theme-dark');
    document.body.classList.add('theme-light');
    $('darkModeToggle').checked = false;
  }
  $('darkModeToggle').onchange = (e) => {
    const dark = e.target.checked;
    document.body.className = dark ? 'theme-dark' : 'theme-light';
    localStorage.setItem(STORAGE_THEME_KEY, dark ? 'dark' : 'light');
  };

  // ── Login screen ──
  $('createProfileBtn').onclick = createAndLoginProfile;
  ['loginName','loginProfession','loginCash'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') createAndLoginProfile(); });
  });

  // ── Auto-login from saved session ──
  const savedId = loadActiveSession();
  if (savedId && loadProfiles()[savedId]) {
    loginAsProfile(savedId);
  } else {
    showLoginScreen();
  }

  // ── Switch user ──
  $('switchUserBtn').onclick = () => {
    saveActiveSession(null);
    state.activeProfileId = null;
    state.roomCode = null;
    state.room = null;
    if (bc) { try { bc.close(); } catch {} bc = null; }
    showLoginScreen();
  };

  // ── Room controls ──
  $('newRoomBtn').onclick = createNewRoom;
  $('joinRoomBtn').onclick = () => {
    const code = $('roomCodeInput').value.trim().toUpperCase();
    if (code) joinRoomByCode(code);
  };
  $('roomCodeInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const code = $('roomCodeInput').value.trim().toUpperCase();
      if (code) joinRoomByCode(code);
    }
  });

  // ── Statement save ──
  $('saveStatementBtn').onclick = saveStatement;

  // ── Payday ──
  $('paydayBtn').onclick = () => {
    const p = me();
    if (!p) return;
    const cf = monthlyCashFlow(p);
    addTx(p, 'Payday', 'Payday', cf);
    save();
  };

  // ── Transaction dialog ──
  $('transactionBtn').onclick = () => {
    $('transactionDialog').showModal();
    $('transactionDescription').value = '';
    $('transactionAmount').value = '';
  };
  $('confirmTransaction').onclick = () => {
    const p = me();
    if (!p) return;
    const type   = $('transactionType').value;
    const desc   = $('transactionDescription').value.trim() || type;
    const amount = Number($('transactionAmount').value) || 0;
    const sign   = ['Expense Payment','Asset Purchase','Debt Repayment'].includes(type) ? -1 : 1;
    addTx(p, type, desc, amount * sign);
    $('transactionDialog').close();
    save();
  };

  // ── Leaderboard sort ──
  $('leaderboardSelect').onchange = renderLeaderboard;

  // ── Assets ──
  $('addAssetBtn').onclick = () => {
    $('assetName').value     = '';
    $('assetQty').value      = '1';
    $('assetPrice').value    = '0';
    $('assetValue').value    = '0';
    $('assetCashFlow').value = '0';
    $('assetDialog').showModal();
  };
  $('confirmAssetBtn').onclick = () => {
    const p = me();
    if (!p) return;
    const name = $('assetName').value.trim();
    if (!name) { $('assetName').focus(); return; }
    const price = Number($('assetPrice').value) || 0;
    p.assets = p.assets || [];
    p.assets.push({
      id: genId(),
      name,
      qty:             Number($('assetQty').value) || 1,
      purchasePrice:   price,
      currentValue:    Number($('assetValue').value) || price,
      monthlyCashFlow: Number($('assetCashFlow').value) || 0,
    });
    if (price > 0) addTx(p, 'Asset Purchase', `Bought: ${name}`, -price);
    $('assetDialog').close();
    save();
  };

  // ── Liabilities ──
  $('addLiabilityBtn').onclick = () => {
    $('liabName').value    = '';
    $('liabBalance').value = '0';
    $('liabPayment').value = '0';
    $('liabilityDialog').showModal();
  };
  $('confirmLiabBtn').onclick = () => {
    const p = me();
    if (!p) return;
    const name = $('liabName').value.trim();
    if (!name) { $('liabName').focus(); return; }
    p.liabilities = p.liabilities || [];
    p.liabilities.push({
      id: genId(),
      name,
      balance:        Number($('liabBalance').value) || 0,
      monthlyPayment: Number($('liabPayment').value) || 0,
    });
    $('liabilityDialog').close();
    save();
  };

  // ── Export ──
  $('exportBtn').onclick = () => {
    const data = JSON.stringify(state.room, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `cashflow-room-${state.roomCode}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Storage events (sync other windows same origin) ──
  window.addEventListener('storage', e => {
    if (state.roomCode && e.key === STORAGE_ROOM_KEY + state.roomCode) {
      state.room = loadRoom(state.roomCode);
      renderApp();
    }
  });
});
