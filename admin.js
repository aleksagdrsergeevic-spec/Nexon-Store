'use strict';

const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 40;
let pageOffset = 0;
let totalHistory = 0;
let currentLookupId = '';

function formatNumber(value) {
  return value === null || value === undefined ? '—' : Number(value).toLocaleString('ru-RU');
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function showLogin(message = '') {
  $('loginView').classList.remove('hidden');
  $('dashboard').classList.add('hidden');
  $('logoutButton').classList.add('hidden');
  $('refreshButton').classList.add('hidden');
  $('loginMessage').textContent = message;
}

function showDashboard(previewAccess = false) {
  $('loginView').classList.add('hidden');
  $('dashboard').classList.remove('hidden');
  $('logoutButton').classList.toggle('hidden', previewAccess);
  $('refreshButton').classList.remove('hidden');
}

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  let data = {};
  try { data = await response.json(); } catch (err) { /* non-JSON response */ }
  if (!response.ok) throw Object.assign(new Error(data.error && data.error.message || ('Ошибка ' + response.status)), { status: response.status });
  return data;
}

function renderSummary(totals) {
  const cards = [
    ['Ключи в истории', totals.keys, 'Отображаются только маскированные ключи'],
    ['Активные ключи', totals.activeKeys, 'Сессии текущего процесса'],
    ['Запросы к моделям', totals.requests, 'Сохранено на VPS'],
    ['Токены по usage', totals.confirmedTokens, totals.tokenizedRequests + ' запросов с точными данными'],
  ];
  const target = $('summary');
  target.replaceChildren();
  for (const [label, value, sub] of cards) {
    const card = node('div', 'metric');
    card.append(node('div', 'metric-label', label), node('div', 'metric-value', formatNumber(value)), node('div', 'metric-sub', sub));
    target.appendChild(card);
  }
}

function renderKeys(keys) {
  const body = $('keyBody');
  body.replaceChildren();
  $('emptyKeys').classList.toggle('hidden', keys.length > 0);
  for (const item of keys) {
    const row = document.createElement('tr');
    const keyCell = document.createElement('td');
    keyCell.append(node('span', 'key-label', item.maskedKey), node('span', 'fingerprint', item.fingerprint));
    row.appendChild(keyCell);

    const stateCell = document.createElement('td');
    stateCell.appendChild(node('span', 'state' + (item.active ? ' active' : ''), item.active ? 'Активен' : 'Не в сессии'));
    row.appendChild(stateCell);

    const balanceCell = node('td', 'balance');
    balanceCell.append(node('span', '', item.remainingUnits === null ? '—' : formatNumber(item.remainingUnits) + ' ед.'), node('small', '', item.remainingAt ? 'Noxen · ' + formatDate(item.remainingAt) : 'Нет данных Noxen'));
    row.appendChild(balanceCell);
    row.appendChild(node('td', '', formatNumber(item.requests)));
    row.appendChild(node('td', '', item.confirmedTokens === null ? '—' : formatNumber(item.confirmedTokens)));
    row.appendChild(node('td', '', formatDate(item.lastSeenAt)));
    body.appendChild(row);
  }
}

function usageLabel(usage) {
  if (!usage) return 'Токены: Noxen не сообщил usage';
  const prompt = usage.promptTokens === null ? '—' : formatNumber(usage.promptTokens);
  const completion = usage.completionTokens === null ? '—' : formatNumber(usage.completionTokens);
  const total = usage.totalTokens === null ? 'не сообщён' : formatNumber(usage.totalTokens);
  return 'Вход: ' + prompt + ' · Выход: ' + completion + ' · Всего: ' + total;
}

function renderHistory(items, total, offset) {
  const list = $('historyList');
  list.replaceChildren();
  totalHistory = total;
  $('emptyHistory').classList.toggle('hidden', items.length > 0);
  $('historyMeta').textContent = total ? 'Записи ' + (offset + 1) + '–' + Math.min(offset + items.length, total) + ' из ' + formatNumber(total) : 'Пока нет запросов';
  $('prevPage').disabled = offset <= 0;
  $('nextPage').disabled = offset + items.length >= total;

  for (const item of items) {
    const details = node('details', 'history-entry');
    const summary = document.createElement('summary');
    const topline = node('div', 'history-topline');
    topline.append(
      node('span', '', formatDate(item.createdAt) + ' · ' + item.model),
      node('span', 'history-meta', item.fingerprint + ' · чат ' + item.chatId + ' · ' + usageLabel(item.usage)),
    );
    summary.append(topline, node('p', 'history-prompt', item.userMessage || '[пустое сообщение]'));

    const content = node('div', 'history-content');
    const userBlock = node('section', 'message-block');
    userBlock.append(node('strong', '', 'Запрос'), node('pre', '', item.userMessage || '[пустое сообщение]'));
    const answerBlock = node('section', 'message-block');
    answerBlock.append(node('strong', '', 'Ответ · ' + item.status), node('pre', '', item.assistantMessage || (item.status === 'running' ? 'Генерация ещё идёт' : 'Ответ не сохранён')));
    content.append(userBlock, answerBlock);
    details.append(summary, content);
    list.appendChild(details);
  }
}

function renderKeySearch(data) {
  currentLookupId = data.lookupId;
  const key = data.key;
  const chats = data.chats || [];
  const details = $('keyDetails');
  details.replaceChildren();
  const cards = [
    ['Ключ', key.maskedKey],
    ['Отпечаток', key.fingerprint],
    ['Состояние', key.active ? 'Активен сейчас' : 'Не в активной сессии'],
    ['Остаток Noxen', key.remainingUnits === null ? '—' : formatNumber(key.remainingUnits) + ' ед.'],
    ['Запросы', formatNumber(key.requests)],
    ['Чаты', formatNumber(chats.length)],
    ['Токены по usage', key.confirmedTokens === null ? '—' : formatNumber(key.confirmedTokens)],
    ['Первое подключение', formatDate(key.firstSeenAt)],
    ['Последняя активность', formatDate(key.lastSeenAt)],
  ];
  for (const [label, value] of cards) {
    const card = node('div', 'key-detail');
    card.append(node('span', 'key-detail-label', label), node('strong', '', value));
    details.appendChild(card);
  }

  const list = $('keyChatList');
  list.replaceChildren();
  $('emptyKeyChats').classList.toggle('hidden', chats.length > 0);
  $('chatTranscript').classList.add('hidden');
  for (const chat of chats) {
    const button = node('button', 'chat-choice');
    button.type = 'button';
    button.append(
      node('span', 'chat-choice-title', chat.title || 'Чат ' + chat.chatId),
      node('span', 'chat-choice-meta', formatNumber(chat.requests) + ' запросов · ' + (chat.confirmedTokens === null ? 'токены не сообщены' : formatNumber(chat.confirmedTokens) + ' токенов') + ' · ' + formatDate(chat.lastActivityAt)),
    );
    button.addEventListener('click', () => loadChatHistory(chat.chatId, button));
    list.appendChild(button);
  }
  $('keySearchResults').classList.remove('hidden');
}

async function loadChatHistory(chatId, selectedButton) {
  $('chatTranscript').classList.remove('hidden');
  $('chatTranscriptTitle').textContent = 'Загрузка истории…';
  $('chatTranscriptMeta').textContent = '';
  $('chatTurnList').replaceChildren();
  document.querySelectorAll('.chat-choice').forEach((button) => button.classList.toggle('selected', button === selectedButton));
  try {
    const data = await api('/api/admin/chat-history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lookupId: currentLookupId, chatId }),
    });
    $('chatTranscriptTitle').textContent = 'История чата ' + data.chatId;
    $('chatTranscriptMeta').textContent = data.turns.length + ' ходов диалога';
    for (const turn of data.turns) {
      const entry = node('article', 'chat-turn');
      entry.append(node('div', 'chat-turn-heading', formatDate(turn.createdAt) + ' · ' + turn.model + ' · ' + turn.status));
      const userBlock = node('section', 'message-block');
      userBlock.append(node('strong', '', 'Запрос'), node('pre', '', turn.userMessage || '[пустое сообщение]'));
      const answerBlock = node('section', 'message-block');
      answerBlock.append(node('strong', '', 'Ответ · ' + usageLabel(turn.usage)), node('pre', '', turn.assistantMessage || (turn.status === 'running' ? 'Генерация ещё идёт' : 'Ответ не сохранён')));
      entry.append(userBlock, answerBlock);
      $('chatTurnList').appendChild(entry);
    }
  } catch (error) {
    $('chatTranscriptTitle').textContent = 'Не удалось загрузить историю';
    $('chatTranscriptMeta').textContent = error.message;
  }
}

async function loadHistory() {
  const data = await api('/api/admin/history?limit=' + PAGE_SIZE + '&offset=' + pageOffset);
  renderHistory(data.items || [], data.total || 0, data.offset || 0);
}

async function loadDashboard() {
  const dashboard = await api('/api/admin/dashboard');
  renderSummary(dashboard.totals);
  renderKeys(dashboard.keys || []);
  await loadHistory();
}

async function enterDashboard(previewAccess = false) {
  showDashboard(previewAccess);
  try {
    await loadDashboard();
  } catch (error) {
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    $('historyMeta').textContent = error.message;
  }
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('loginButton');
  button.disabled = true;
  showLogin();
  try {
    await api('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('password').value }),
    });
    $('password').value = '';
    pageOffset = 0;
    await enterDashboard();
  } catch (error) {
    showLogin(error.message);
  } finally {
    button.disabled = false;
  }
});

$('keySearchForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('keySearchButton');
  button.disabled = true;
  $('keySearchMessage').textContent = 'Поиск…';
  $('keySearchResults').classList.add('hidden');
  currentLookupId = '';
  try {
    const data = await api('/api/admin/key-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: $('keySearchInput').value }),
    });
    renderKeySearch(data);
    $('keySearchInput').value = '';
    $('keySearchMessage').textContent = 'Ключ найден. Полный ключ не сохраняется.';
  } catch (error) {
    $('keySearchMessage').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('refreshButton').addEventListener('click', () => loadDashboard().catch((error) => {
  if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  else $('historyMeta').textContent = error.message;
}));

$('prevPage').addEventListener('click', () => {
  pageOffset = Math.max(0, pageOffset - PAGE_SIZE);
  loadHistory().catch((error) => { $('historyMeta').textContent = error.message; });
});

$('nextPage').addEventListener('click', () => {
  if (pageOffset + PAGE_SIZE >= totalHistory) return;
  pageOffset += PAGE_SIZE;
  loadHistory().catch((error) => { $('historyMeta').textContent = error.message; });
});

$('logoutButton').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST' }); } catch (err) { /* clear local view anyway */ }
  showLogin();
});

(async () => {
  try {
    const data = await api('/api/admin/session');
    $('setupNotice').classList.toggle('hidden', data.configured);
    $('previewNotice').classList.toggle('hidden', !data.previewAccess);
    $('loginForm').classList.toggle('hidden', !data.configured || data.previewAccess);
    if (data.authenticated) await enterDashboard(data.previewAccess);
  } catch (error) {
    showLogin(error.message);
  }
})();
