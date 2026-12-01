'use strict';

const $ = (id) => document.getElementById(id);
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
    ['Ключи', totals.keys],
    ['Активны сейчас', totals.activeKeys],
    ['Запросы', totals.requests],
    ['Токены по usage', totals.confirmedTokens],
  ];
  const target = $('summary');
  target.replaceChildren();
  for (const [label, value] of cards) {
    const card = node('div', 'metric');
    card.append(node('div', 'metric-label', label), node('div', 'metric-value', formatNumber(value)));
    target.appendChild(card);
  }
}

function usageLabel(usage) {
  if (!usage) return 'Токены: Noxen не сообщил usage';
  const prompt = usage.promptTokens === null ? '—' : formatNumber(usage.promptTokens);
  const completion = usage.completionTokens === null ? '—' : formatNumber(usage.completionTokens);
  const total = usage.totalTokens === null ? 'не сообщён' : formatNumber(usage.totalTokens);
  return 'Вход: ' + prompt + ' · Выход: ' + completion + ' · Всего: ' + total;
}

function turnStatusLabel(status) {
  const labels = {
    completed: 'Готово',
    running: 'Выполняется',
    stopped: 'Остановлено',
    incomplete: 'Ответ не сохранён',
    error: 'Ошибка',
  };
  return labels[status] || status || 'Неизвестно';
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
    ['Доступ', key.disabled ? 'Отключён на сайте' : key.active ? 'Подключён' : 'Не в активной сессии'],
    ['Остаток Noxen', key.remainingUnits === null ? '—' : formatNumber(key.remainingUnits) + ' ед.'],
    ['Запросы', formatNumber(key.requests)],
    ['Чаты', formatNumber(chats.length)],
    ['Токены по usage', key.confirmedTokens === null ? '—' : formatNumber(key.confirmedTokens)],
    ['Запросы с usage', formatNumber(key.tokenizedRequests)],
    ['Модели', key.models && key.models.length ? key.models.join(', ') : '—'],
    ['Остаток обновлён', formatDate(key.remainingAt)],
    ['Первое подключение', formatDate(key.firstSeenAt)],
    ['Последняя активность', formatDate(key.lastSeenAt)],
  ];
  for (const [label, value] of cards) {
    const card = node('div', 'key-detail');
    card.append(node('span', 'key-detail-label', label), node('strong', '', value));
    details.appendChild(card);
  }

  const statusButton = $('keyStatusButton');
  statusButton.textContent = key.disabled ? 'Включить' : 'Отключить';
  statusButton.dataset.disabled = String(Boolean(key.disabled));
  statusButton.classList.toggle('danger', !key.disabled);
  statusButton.classList.toggle('enable', Boolean(key.disabled));
  statusButton.disabled = false;
  $('keyStatusMessage').textContent = '';
  $('keyStatusMessage').classList.remove('success');

  const list = $('keyChatList');
  list.replaceChildren();
  $('emptyKeyChats').classList.toggle('hidden', chats.length > 0);
  $('chatTranscript').classList.add('hidden');
  for (const chat of chats) {
    const button = node('button', 'chat-choice');
    button.type = 'button';
    button.append(
      node('span', 'chat-choice-title', chat.title || 'Чат ' + chat.chatId),
      node('span', 'chat-choice-meta', chat.chatId + ' · ' + formatNumber(chat.requests) + ' запросов · ' + (chat.confirmedTokens === null ? 'токены не сообщены' : formatNumber(chat.confirmedTokens) + ' токенов')),
      node('span', 'chat-choice-meta', ((chat.models || []).join(', ') || 'Модель не указана') + ' · ' + turnStatusLabel(chat.lastStatus) + ' · ' + formatDate(chat.firstActivityAt) + ' — ' + formatDate(chat.lastActivityAt)),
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
      entry.append(node('div', 'chat-turn-heading', formatDate(turn.createdAt) + ' · ' + turn.model + ' · ' + turnStatusLabel(turn.status)));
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

async function loadDashboard() {
  const dashboard = await api('/api/admin/dashboard');
  renderSummary(dashboard.totals);
}

async function enterDashboard(previewAccess = false) {
  showDashboard(previewAccess);
  try {
    await loadDashboard();
  } catch (error) {
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    $('keySearchMessage').textContent = error.message;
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
    $('keySearchMessage').textContent = 'Ключ найден';
  } catch (error) {
    $('keySearchMessage').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('keyStatusButton').addEventListener('click', async () => {
  const button = $('keyStatusButton');
  const disabled = button.dataset.disabled !== 'true';
  if (disabled && !window.confirm('Отключить ключ на этом сайте? Доступ будет заблокирован, но зашифрованные подключения сохранятся. Кнопка «Включить» восстановит доступ. Сам ключ Noxen останется действующим у провайдера.')) return;

  button.disabled = true;
  const message = $('keyStatusMessage');
  message.classList.remove('success');
  message.textContent = disabled ? 'Отключение…' : 'Включение…';
  try {
    const data = await api('/api/admin/key-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lookupId: currentLookupId, disabled }),
    });
    renderKeySearch(data);
    message.textContent = data.disabled
      ? 'Ключ отключён на сайте. Заблокировано подключений: ' + formatNumber(data.disabledSessions)
      : 'Ключ включён. Сохранённые подключения снова доступны.';
    message.classList.add('success');
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('refreshButton').addEventListener('click', () => loadDashboard().catch((error) => {
  if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  else $('keySearchMessage').textContent = error.message;
}));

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
