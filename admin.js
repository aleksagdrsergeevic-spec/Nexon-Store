'use strict';

const $ = (id) => document.getElementById(id);
let currentLookupId = '';
let packageCodeHash = '';
let packagePage = 1;
let packageTotal = 0;
let packageStatus = '';
let packageCurrentId = '';
let packageStatuses = new Set();
let packagePollingTimer = null;
let packagePollingDeadline = 0;
let packageActivationInFlight = false;
let supportPollTimer = null;
let supportPresenceTimer = null;
let supportTypingTimer = null;
let supportAdminTyping = false;
let supportSelectedId = '';
let supportChatRequest = 0;
let supportListInFlight = false;
let adminTab = 'overview';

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
  stopPackagePolling();
  if (supportPollTimer) clearInterval(supportPollTimer);
  if (supportPresenceTimer) clearInterval(supportPresenceTimer);
  if (supportTypingTimer) clearTimeout(supportTypingTimer);
  supportPollTimer = null;
  supportPresenceTimer = null;
  supportTypingTimer = null;
  supportAdminTyping = false;
  supportSelectedId = '';
  supportChatRequest += 1;
  $('loginView').classList.remove('hidden');
  $('dashboard').classList.add('hidden');
  $('logoutButton').classList.add('hidden');
  $('refreshButton').classList.add('hidden');
  $('loginMessage').textContent = message;
}

function showDashboard(previewAccess = false) {
  $('loginView').classList.add('hidden');
  $('dashboard').classList.remove('hidden');
  setAdminTab('overview');
  $('logoutButton').classList.toggle('hidden', previewAccess);
  $('refreshButton').classList.remove('hidden');
}

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  let data = {};
  try { data = await response.json(); } catch (err) { /* non-JSON response */ }
  if (!response.ok) throw Object.assign(new Error(data.error && data.error.message || ('Ошибка ' + response.status)), { status: response.status, retryAfterMs: data.retryAfterMs });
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

function setAdminTab(tab) {
  adminTab = tab === 'support' ? 'support' : 'overview';
  $('overviewPanel').classList.toggle('hidden', adminTab !== 'overview');
  $('supportPanel').classList.toggle('hidden', adminTab !== 'support');
  $('overviewTabButton').classList.toggle('is-active', adminTab === 'overview');
  $('supportTabButton').classList.toggle('is-active', adminTab === 'support');
  $('overviewTabButton').setAttribute('aria-pressed', String(adminTab === 'overview'));
  $('supportTabButton').setAttribute('aria-pressed', String(adminTab === 'support'));
  if (adminTab === 'support') void loadSupportList(true);
}

function renderSupportMessages(messages, forceBottom = false) {
  const target = $('supportAdminMessages');
  const nearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 90;
  target.replaceChildren();
  if (!messages.length) {
    target.appendChild(node('p', 'empty', 'Пользователь ещё не отправил сообщение.'));
    return;
  }
  for (const message of messages) {
    const isTeam = message.sender === 'support';
    const bubble = node('article', 'support-admin-message' + (isTeam ? ' support-admin-message--team' : ''));
    bubble.append(
      node('div', 'support-admin-message-sender', isTeam ? 'Поддержка' : 'Пользователь'),
      node('div', 'support-admin-message-text', message.text),
    );
    const time = node('time', '', formatDate(message.createdAt));
    time.dateTime = new Date(message.createdAt).toISOString();
    bubble.appendChild(time);
    target.appendChild(bubble);
  }
  if (forceBottom || nearBottom) target.scrollTop = target.scrollHeight;
}

function renderSupportList(chats) {
  const list = $('supportChatList');
  list.replaceChildren();
  let unreadTotal = 0;
  for (const chat of chats) {
    unreadTotal += chat.unreadCount || 0;
    const button = node('button', 'support-admin-choice' + (chat.chatId === supportSelectedId ? ' selected' : ''));
    button.type = 'button';
    button.dataset.chatId = chat.chatId;
    button.appendChild(node('div', 'support-admin-choice-head'));
    const head = button.firstChild;
    head.appendChild(node('span', 'support-admin-choice-title', chat.title || 'Ticket#' + chat.ticketNumber));
    if (chat.unreadCount) head.appendChild(node('span', 'support-unread-count', formatNumber(chat.unreadCount)));
    button.append(
      node('span', 'support-admin-choice-preview', chat.lastMessage ? (chat.lastMessage.sender === 'support' ? 'Поддержка: ' : 'Пользователь: ') + chat.lastMessage.text : 'Пока нет сообщений'),
      node('span', 'support-admin-choice-date', 'Ticket#' + chat.ticketNumber + ' · ' + formatDate(chat.lastActivityAt) + ' · ' + formatNumber(chat.messageCount) + ' сообщ.'),
    );
    button.addEventListener('click', () => selectSupportChat(chat.chatId));
    list.appendChild(button);
  }
  $('emptySupportChats').classList.toggle('hidden', chats.length > 0);
  const badge = $('supportUnreadBadge');
  badge.textContent = unreadTotal > 99 ? '99+' : String(unreadTotal);
  badge.classList.toggle('hidden', unreadTotal === 0);
}

async function loadSupportList(silent = false) {
  if (supportListInFlight) return [];
  supportListInFlight = true;
  try {
    const data = await api('/api/admin/support/list');
    const chats = Array.isArray(data.chats) ? data.chats : [];
    renderSupportList(chats);
    $('supportListError').textContent = '';
    return chats;
  } catch (error) {
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
    else if (!silent) $('supportListError').textContent = error.message;
    return [];
  } finally {
    supportListInFlight = false;
  }
}

function renderVisitorPresence(visitor = {}) {
  const target = $('supportVisitorPresence');
  const online = Boolean(visitor.online);
  const typing = Boolean(visitor.typing && online);
  target.replaceChildren();
  if (online) {
    target.appendChild(node('span', '', 'Пользователь в сети'));
    if (typing) target.appendChild(node('span', 'support-typing-indicator', '• Печатает'));
  } else if (Number.isSafeInteger(visitor.lastSeenAt) && visitor.lastSeenAt > 0) {
    target.textContent = 'Пользователь не в сети · был в сети ' + formatDate(visitor.lastSeenAt);
  } else {
    target.textContent = 'Пользователь не в сети';
  }
  target.classList.toggle('is-online', online);
}

async function loadSupportChat(chatId, forceBottom = false) {
  const requestId = ++supportChatRequest;
  try {
    const data = await api('/api/admin/support/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId }),
    });
    if (requestId !== supportChatRequest || supportSelectedId !== chatId) return;
    const chat = data.chat;
    $('supportChatTitle').textContent = chat.title || 'Ticket#' + chat.ticketNumber;
    $('supportChatMeta').textContent = 'Ticket#' + chat.ticketNumber + ' · ' + formatDate(chat.createdAt) + ' · ' + formatNumber(chat.messages.length) + ' сообщений';
    renderVisitorPresence(data.visitor);
    $('editSupportTitleButton').disabled = false;
    if ($('supportRenameForm').classList.contains('hidden')) $('supportRenameInput').value = chat.title || 'Ticket#' + chat.ticketNumber;
    $('supportReplyForm').classList.remove('hidden');
    $('supportReplyMessage').textContent = '';
    renderSupportMessages(chat.messages || [], forceBottom);
    await loadSupportList(true);
  } catch (error) {
    if (requestId !== supportChatRequest) return;
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    $('supportChatMeta').textContent = error.message;
  }
}

function updateAdminSupportPresence(typing = supportAdminTyping, active = document.visibilityState !== 'hidden') {
  return api('/api/admin/support/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chatId: supportSelectedId, typing: Boolean(typing), active: Boolean(active) }),
  }).catch((error) => {
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  });
}

function setAdminTyping(typing) {
  if (supportTypingTimer) clearTimeout(supportTypingTimer);
  supportTypingTimer = null;
  if (supportAdminTyping !== typing) {
    supportAdminTyping = typing;
    void updateAdminSupportPresence(typing);
  }
  if (typing) supportTypingTimer = window.setTimeout(() => setAdminTyping(false), 4000);
}

function releaseAdminSupportPresence() {
  if (!supportPresenceTimer) return;
  const body = new Blob([JSON.stringify({ chatId: '', typing: false, active: false })], { type: 'application/json' });
  if (navigator.sendBeacon && navigator.sendBeacon('/api/admin/support/presence', body)) return;
  void fetch('/api/admin/support/presence', {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chatId: '', typing: false, active: false }),
  }).catch(() => {});
}

function selectSupportChat(chatId) {
  setAdminTyping(false);
  supportSelectedId = chatId;
  $('supportInbox').classList.add('is-chat-open');
  $('supportChatPanel').classList.add('is-open');
  $('supportChatTitle').textContent = 'Загрузка чата…';
  $('supportChatMeta').textContent = '';
  $('supportVisitorPresence').textContent = 'Проверяем статус пользователя…';
  $('supportVisitorPresence').classList.remove('is-online');
  $('editSupportTitleButton').disabled = true;
  $('supportRenameForm').classList.add('hidden');
  $('supportReplyForm').classList.remove('hidden');
  document.querySelectorAll('.support-admin-choice').forEach((button) => {
    button.classList.toggle('selected', button.dataset.chatId === chatId);
  });
  void loadSupportChat(chatId, true);
}

function startSupportPolling() {
  if (supportPollTimer) clearInterval(supportPollTimer);
  if (supportPresenceTimer) clearInterval(supportPresenceTimer);
  supportAdminTyping = false;
  void updateAdminSupportPresence(false);
  supportPresenceTimer = window.setInterval(() => {
    const active = document.visibilityState !== 'hidden';
    void updateAdminSupportPresence(active && supportAdminTyping, active);
  }, 10000);
  supportPollTimer = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    void loadSupportList(true);
    if (adminTab === 'support' && supportSelectedId) void loadSupportChat(supportSelectedId);
  }, 10000);
}

document.addEventListener('visibilitychange', () => {
  if (!supportPresenceTimer) return;
  const active = document.visibilityState !== 'hidden';
  if (!active) {
    if (supportTypingTimer) clearTimeout(supportTypingTimer);
    supportTypingTimer = null;
    supportAdminTyping = false;
  }
  void updateAdminSupportPresence(active && supportAdminTyping, active);
});
window.addEventListener('pagehide', releaseAdminSupportPresence);
window.addEventListener('pageshow', () => {
  if (supportPresenceTimer && document.visibilityState !== 'hidden') void updateAdminSupportPresence(supportAdminTyping, true);
});

function supportChatIdFromHash() {
  const match = /^#support\/(support_[a-f0-9]{24})$/.exec(window.location.hash);
  return match ? match[1] : '';
}

async function enterDashboard(previewAccess = false) {
  showDashboard(previewAccess);
  startSupportPolling();
  try {
    await loadDashboard();
    await initializePackageManager();
    const chats = await loadSupportList(true);
    const linkedChatId = supportChatIdFromHash();
    if (linkedChatId) {
      setAdminTab('support');
      if (chats.some((chat) => chat.chatId === linkedChatId)) selectSupportChat(linkedChatId);
    }
  } catch (error) {
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    $('keySearchMessage').textContent = error.message;
  }
}

function setPackageActivationState(state, message = '') {
  const messages = {
    pending: 'Ожидает подтверждения. Отправьте этот код владельцу Noxen для активации.',
    active: 'Подключено. Пакеты доступны для просмотра и управления.',
    disabled: 'Доступ отключён. Проверьте интеграцию у владельца Noxen.',
    unknown: 'Проверяем подключение…',
  };
  const target = $('packageActivationMessage');
  target.textContent = message || messages[state] || '';
  target.classList.toggle('success', state === 'active');
  target.classList.toggle('error', state === 'disabled');
  $('packagesManager').classList.toggle('hidden', state !== 'active');
}

function stopPackagePolling() {
  if (packagePollingTimer) clearTimeout(packagePollingTimer);
  packagePollingTimer = null;
  packagePollingDeadline = 0;
}

function schedulePackagePolling(delay = 30000) {
  if (!packagePollingDeadline) return;
  if (packagePollingTimer) clearTimeout(packagePollingTimer);
  const remaining = packagePollingDeadline - Date.now();
  if (remaining <= 0) {
    packagePollingTimer = null;
    $('packageActivationMessage').textContent = 'Ожидает подтверждения. Автопроверка завершена; можно проверить вручную.';
    return;
  }
  packagePollingTimer = setTimeout(() => {
    packagePollingTimer = null;
    if (packageActivationInFlight) return schedulePackagePolling(5000);
    void checkPackageActivation(true);
  }, Math.min(Math.max(1000, delay), remaining));
}

async function initializePackageManager() {
  stopPackagePolling();
  packagePage = 1;
  packageTotal = 0;
  packageStatus = '';
  packageCurrentId = '';
  packageStatuses.clear();
  packageCodeHash = '';
  $('packageCode').textContent = '—';
  $('copyPackageCodeButton').disabled = true;
  $('packageCodeMessage').textContent = '';
  $('packageCodeMessage').classList.remove('success', 'error');
  setPackageActivationState('unknown');
  try {
    const data = await api('/api/admin/packages/code');
    if (typeof data.code !== 'string' || !/^[a-f0-9]{64}$/.test(data.code)) {
      throw new Error('Сервер вернул некорректный код активации.');
    }
    packageCodeHash = data.code;
    $('packageCode').textContent = packageCodeHash;
    $('copyPackageCodeButton').disabled = false;
  } catch (error) {
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    setPackageActivationState('unknown', error.message);
    return;
  }
  await checkPackageActivation(false);
}

async function copyPackageCode() {
  if (!packageCodeHash) return;
  const message = $('packageCodeMessage');
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(packageCodeHash);
    } else {
      const temporary = document.createElement('textarea');
      temporary.value = packageCodeHash;
      temporary.style.position = 'fixed';
      temporary.style.opacity = '0';
      document.body.appendChild(temporary);
      temporary.select();
      const copied = document.execCommand('copy');
      temporary.remove();
      if (!copied) throw new Error('Копирование недоступно в этом браузере.');
    }
    message.textContent = 'Код скопирован.';
    message.classList.add('success');
    message.classList.remove('error');
  } catch (error) {
    message.textContent = error.message || 'Не удалось скопировать код.';
    message.classList.add('error');
    message.classList.remove('success');
  }
}

async function checkPackageActivation(automatic = false) {
  if (packageActivationInFlight) return;
  packageActivationInFlight = true;
  const button = $('checkPackageActivationButton');
  const buttonLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Проверяем…';
  $('packageActivationMessage').textContent = 'Проверяем подключение на стороне Noxen…';
  $('packageActivationMessage').classList.remove('success', 'error');
  try {
    const data = await api('/api/admin/packages/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true }),
    });
    if (data.state === 'active') {
      stopPackagePolling();
      setPackageActivationState('active');
      await loadPackageList({ page: 1, status: '', force: true });
      return;
    }
    if (data.state === 'disabled') {
      stopPackagePolling();
      setPackageActivationState('disabled', 'Noxen отклонил подключение (HTTP ' + (data.httpStatus || '403') + '). Проверьте статус активации кода у владельца.');
      return;
    }
    setPackageActivationState('pending', 'Проверка завершена: Noxen пока не подтвердил код (HTTP ' + (data.httpStatus || '401') + '). Сверьте отпечаток с кодом, который владелец активировал.');
    if (!automatic || !packagePollingDeadline) packagePollingDeadline = Date.now() + 10 * 60 * 1000;
    schedulePackagePolling();
  } catch (error) {
    if (error.status === 401) {
      stopPackagePolling();
      return showLogin('Сессия завершилась. Войдите снова.');
    }
    setPackageActivationState('pending', 'Не удалось проверить подключение: ' + error.message);
    if (!automatic || !packagePollingDeadline) packagePollingDeadline = Date.now() + 10 * 60 * 1000;
    schedulePackagePolling(Math.max(30000, error.retryAfterMs || 0));
  } finally {
    packageActivationInFlight = false;
    button.disabled = false;
    button.textContent = buttonLabel;
  }
}

function packageDisplayValue(value) {
  if (value === null || value === undefined) return 'Нет данных';
  if (typeof value === 'object') {
    try { return JSON.stringify(value); } catch (error) { return 'Нет данных'; }
  }
  return String(value);
}

function updatePackageStatusOptions(items) {
  for (const item of items) {
    if (item && typeof item.status === 'string' && item.status.trim() && item.status.length <= 80) {
      packageStatuses.add(item.status.trim());
    }
  }
  if (packageStatus && packageStatus.length <= 80) packageStatuses.add(packageStatus);
  const select = $('packageStatusFilter');
  select.replaceChildren();
  const allOption = node('option', '', 'Все статусы');
  allOption.value = '';
  select.appendChild(allOption);
  for (const status of [...packageStatuses].sort((a, b) => a.localeCompare(b))) {
    const option = node('option', '', status);
    option.value = status;
    select.appendChild(option);
  }
  select.value = packageStatus;
}

function showPackageListView() {
  $('packagesManager').classList.remove('hidden');
  document.querySelector('#packagesManager .package-toolbar').classList.remove('hidden');
  $('packagesMessage').classList.remove('hidden', 'error');
  $('packageListView').classList.remove('hidden');
  $('packageDetailsView').classList.add('hidden');
  $('packageDetailMessage').textContent = '';
  $('packagesMessage').textContent = '';
  packageCurrentId = '';
}

function renderPackageList(items) {
  const body = $('packagesTableBody');
  body.replaceChildren();
  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
    const row = node('tr');
    const idCell = node('td');
    idCell.dataset.label = 'ID';
    const openButton = node('button', 'package-id-button', item.id);
    openButton.type = 'button';
    openButton.addEventListener('click', () => loadPackageDetails(item.id));
    idCell.appendChild(openButton);
    row.appendChild(idCell);
    for (const [label, value] of [
      ['Площадка', item.platform],
      ['Статус', item.status],
      ['Остаток', item.remaining],
    ]) {
      const cell = node('td', '', packageDisplayValue(value));
      cell.dataset.label = label;
      row.appendChild(cell);
    }
    body.appendChild(row);
  }
  const hasItems = body.children.length > 0;
  $('packagesTableWrap').classList.toggle('hidden', !hasItems);
  $('emptyPackages').classList.toggle('hidden', hasItems);
  const pageCount = Math.max(1, Math.ceil(packageTotal / 50));
  $('packagesPageLabel').textContent = 'Страница ' + packagePage + ' из ' + pageCount + ' · Всего: ' + packageTotal;
  $('previousPackagesPage').disabled = packagePage <= 1;
  $('nextPackagesPage').disabled = packagePage >= pageCount;
}

async function loadPackageList(options = {}) {
  const page = Number.isSafeInteger(options.page) && options.page > 0 ? options.page : packagePage;
  const status = options.status === undefined ? packageStatus : options.status;
  showPackageListView();
  $('packagesMessage').textContent = 'Загрузка пакетов…';
  try {
    const data = await api('/api/admin/packages/list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page, status, force: Boolean(options.force) }),
    });
    if (data.state === 'pending' || data.state === 'disabled') {
      if (data.state === 'disabled') stopPackagePolling();
      setPackageActivationState(data.state);
      if (data.state === 'pending' && !packagePollingDeadline) {
        packagePollingDeadline = Date.now() + 10 * 60 * 1000;
        schedulePackagePolling();
      }
      return;
    }
    setPackageActivationState('active');
    packageTotal = data.total;
    packageStatus = status;
    updatePackageStatusOptions(data.items);
    const pageCount = Math.max(1, Math.ceil(packageTotal / 50));
    if (page > pageCount) return loadPackageList({ page: pageCount, status, force: true });
    packagePage = page;
    renderPackageList(data.items);
    $('packagesMessage').textContent = '';
    $('packagesMessage').classList.remove('error');
  } catch (error) {
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    $('packagesMessage').textContent = error.message;
    $('packagesMessage').classList.add('error');
  }
}

async function loadPackageDetails(id = packageCurrentId, force = false) {
  const packageId = String(id || '').trim();
  if (!/^pkg_[A-Za-z0-9_-]{1,120}$/.test(packageId)) {
    $('packagesMessage').textContent = 'Введите корректный ID пакета формата pkg_…';
    $('packagesMessage').classList.add('error');
    return;
  }
  packageCurrentId = packageId;
  document.querySelector('#packagesManager .package-toolbar').classList.add('hidden');
  $('packagesMessage').classList.add('hidden');
  $('packageListView').classList.add('hidden');
  $('packageDetailsView').classList.remove('hidden');
  $('packageDetailsTitle').textContent = 'Пакет ' + packageId;
  $('packageDetailsGrid').replaceChildren();
  $('packageDetailMessage').textContent = 'Загрузка карточки…';
  $('packageDetailMessage').classList.remove('error');
  try {
    const data = await api('/api/admin/packages/item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: packageId, force }),
    });
    if (data.state === 'pending' || data.state === 'disabled') {
      if (data.state === 'disabled') stopPackagePolling();
      setPackageActivationState(data.state);
      if (data.state === 'pending' && !packagePollingDeadline) {
        packagePollingDeadline = Date.now() + 10 * 60 * 1000;
        schedulePackagePolling();
      }
      return;
    }
    const item = data.item;
    $('packageDetailsTitle').textContent = 'Пакет ' + packageDisplayValue(item.id);
    $('packageDetailsGrid').replaceChildren();
    const fields = [
      ['ID', item.id],
      ['Площадка', item.platform],
      ['Статус', item.status],
      ['Выдано', item.granted],
      ['Использовано', item.used],
      ['Остаток', item.remaining],
      ['Баланс на', item.balance_as_of],
    ];
    for (const [label, value] of fields) {
      const card = node('div', 'key-detail');
      card.append(node('span', 'key-detail-label', label), node('strong', '', packageDisplayValue(value)));
      $('packageDetailsGrid').appendChild(card);
    }
    $('packageDetailMessage').textContent = '';
    setPackageActivationState('active');
  } catch (error) {
    if (error.status === 401) return showLogin('Сессия завершилась. Войдите снова.');
    $('packageDetailMessage').textContent = error.message;
    $('packageDetailMessage').classList.add('error');
  }
}

$('copyPackageCodeButton').addEventListener('click', copyPackageCode);
$('checkPackageActivationButton').addEventListener('click', () => checkPackageActivation(false));
$('packagesRefreshButton').addEventListener('click', () => checkPackageActivation(false));
$('packageSearchForm').addEventListener('submit', (event) => {
  event.preventDefault();
  loadPackageDetails($('packageSearchInput').value);
});
$('packageStatusFilter').addEventListener('change', () => {
  packageStatus = $('packageStatusFilter').value;
  loadPackageList({ page: 1, status: packageStatus, force: true });
});
$('previousPackagesPage').addEventListener('click', () => {
  if (packagePage > 1) loadPackageList({ page: packagePage - 1, status: packageStatus });
});
$('nextPackagesPage').addEventListener('click', () => {
  const pageCount = Math.max(1, Math.ceil(packageTotal / 50));
  if (packagePage < pageCount) loadPackageList({ page: packagePage + 1, status: packageStatus });
});
$('backToPackagesButton').addEventListener('click', showPackageListView);
$('refreshPackageDetailsButton').addEventListener('click', () => loadPackageDetails(packageCurrentId, true));

$('overviewTabButton').addEventListener('click', () => setAdminTab('overview'));
$('supportTabButton').addEventListener('click', () => setAdminTab('support'));
$('supportRefreshButton').addEventListener('click', () => {
  void loadSupportList(false);
  if (supportSelectedId) void loadSupportChat(supportSelectedId);
});
$('backSupportListButton').addEventListener('click', () => {
  setAdminTyping(false);
  $('supportInbox').classList.remove('is-chat-open');
  $('supportChatPanel').classList.remove('is-open');
});
$('editSupportTitleButton').addEventListener('click', () => {
  if (!supportSelectedId) return;
  $('supportRenameInput').value = $('supportChatTitle').textContent;
  $('supportRenameMessage').textContent = '';
  $('supportRenameForm').classList.remove('hidden');
  $('supportRenameInput').focus();
});
$('cancelSupportRenameButton').addEventListener('click', () => {
  $('supportRenameForm').classList.add('hidden');
  $('supportRenameMessage').textContent = '';
});
$('supportRenameForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = $('supportRenameInput').value.trim();
  if (!title || !supportSelectedId) return;
  const button = $('saveSupportTitleButton');
  button.disabled = true;
  $('supportRenameMessage').textContent = '';
  try {
    const data = await api('/api/admin/support/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: supportSelectedId, title }),
    });
    $('supportChatTitle').textContent = data.chat.title;
    $('supportRenameInput').value = data.chat.title;
    $('supportChatMeta').textContent = 'Ticket#' + data.chat.ticketNumber + ' · ' + formatDate(data.chat.createdAt) + ' · ' + formatNumber(data.chat.messages.length) + ' сообщений';
    $('supportRenameForm').classList.add('hidden');
    await loadSupportList(true);
  } catch (error) {
    $('supportRenameMessage').textContent = error.message;
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  } finally {
    button.disabled = false;
  }
});
$('supportReplyForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = $('supportReplyInput').value.trim();
  if (!message || !supportSelectedId) return;
  setAdminTyping(false);
  const button = $('supportReplyButton');
  button.disabled = true;
  $('supportReplyMessage').textContent = '';
  try {
    const data = await api('/api/admin/support/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: supportSelectedId, message }),
    });
    $('supportReplyInput').value = '';
    $('supportChatMeta').textContent = formatDate(data.chat.createdAt) + ' · ' + formatNumber(data.chat.messages.length) + ' сообщений';
    renderSupportMessages(data.chat.messages || [], true);
    await loadSupportList(true);
  } catch (error) {
    $('supportReplyMessage').textContent = error.message;
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  } finally {
    button.disabled = false;
  }
});
$('supportReplyInput').addEventListener('input', () => setAdminTyping(Boolean($('supportReplyInput').value.trim())));
$('supportReplyInput').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('supportReplyForm').requestSubmit();
  }
});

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

$('refreshButton').addEventListener('click', () => {
  loadDashboard().catch((error) => {
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
    else $('keySearchMessage').textContent = error.message;
  });
  void checkPackageActivation(false);
  void loadSupportList(true);
  if (supportSelectedId) void loadSupportChat(supportSelectedId);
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
