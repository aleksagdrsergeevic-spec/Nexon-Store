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
let supportSelectedClosed = false;
let supportChatRequest = 0;
let supportListInFlight = false;
let supportChatsCache = [];
let supportMessagesCache = [];
let supportDraftChatId = '';
let supportSelectedFiles = [];
let supportUploadedAttachments = [];
let supportEditingMessageId = '';
let supportEditingText = '';
let supportEditingError = '';
let supportEditSaving = false;
const SUPPORT_FILE_MAX = 15 * 1024 * 1024;
const SUPPORT_FILE_COUNT = 4;
const supportOnlyPage = location.pathname.replace(/\/+$/, '') === '/adminsupport';
const adminIntroSplash = $('introSplash');
function finishAdminIntro() {
  if (typeof window.finishNoxenIntro === 'function') {
    window.finishNoxenIntro();
    return;
  }
  if (!adminIntroSplash) return;
  adminIntroSplash.classList.add('intro-ready', 'is-closing');
  window.setTimeout(() => adminIntroSplash.remove(), 180);
}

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
  supportSelectedClosed = false;
  supportMessagesCache = [];
  supportEditingMessageId = '';
  supportEditingText = '';
  supportEditingError = '';
  supportEditSaving = false;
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
  document.querySelector('.admin-tabs').classList.add('hidden');
  $('overviewPanel').classList.toggle('hidden', supportOnlyPage);
  $('supportPanel').classList.toggle('hidden', !supportOnlyPage);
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


function supportAttachmentNode(attachment) {
  const card = node('div', 'support-admin-attachment');
  if (attachment.mime.startsWith('image/')) {
    const open = node('a', 'support-admin-media-open');
    open.href = attachment.url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    const image = node('img', 'support-admin-image');
    image.src = attachment.url;
    image.alt = attachment.name;
    image.loading = 'lazy';
    open.appendChild(image);
    card.appendChild(open);
  } else {
    const video = node('video', 'support-admin-video');
    video.src = attachment.url;
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    card.appendChild(video);
  }
  const name = node('a', 'support-admin-attachment-name', attachment.name);
  name.href = attachment.url;
  name.target = '_blank';
  name.rel = 'noopener noreferrer';
  card.appendChild(name);
  return card;
}

function supportMessageCopyContent(message) {
  const text = message.text || '';
  const attachments = (message.attachments || []).map((attachment) => attachment.name);
  return [text, attachments.length ? 'Вложения: ' + attachments.join(', ') : ''].filter(Boolean).join('\n\n');
}

async function copySupportMessage(message, button) {
  const content = supportMessageCopyContent(message);
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(content);
    } else {
      const temporary = document.createElement('textarea');
      temporary.value = content;
      temporary.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(temporary);
      temporary.select();
      const copied = document.execCommand('copy');
      temporary.remove();
      if (!copied) throw new Error('Копирование недоступно в этом браузере.');
    }
    const label = button.textContent;
    button.textContent = 'Скопировано';
    window.setTimeout(() => { if (button.isConnected) button.textContent = label; }, 1400);
  } catch (error) {
    $('supportListError').textContent = error.message || 'Не удалось скопировать сообщение.';
  }
}

function renderSupportMessages(messages, forceBottom = false) {
  supportMessagesCache = messages;
  const target = $('supportAdminMessages');
  const nearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 90;
  target.replaceChildren();
  if (!messages.length) {
    target.appendChild(node('p', 'empty', 'Пользователь ещё не отправил сообщение.'));
    return;
  }
  for (const message of messages) {
    const isTeam = message.sender === 'support';
    const isEditing = isTeam && supportEditingMessageId === message.id;
    const bubble = node('article', 'support-admin-message' + (isTeam ? ' support-admin-message--team' : ''));
    bubble.appendChild(node('div', 'support-admin-message-sender', isTeam ? 'Поддержка' : 'Пользователь'));
    if (isEditing) {
      const form = node('form', 'support-admin-message-edit-form');
      const editor = node('textarea', 'support-admin-message-editor');
      editor.maxLength = 5000;
      editor.setAttribute('aria-label', 'Изменить своё сообщение');
      editor.value = supportEditingText;
      editor.addEventListener('input', () => { supportEditingText = editor.value; });
      const controls = node('div', 'support-admin-message-edit-controls');
      const save = node('button', 'support-message-action is-primary', supportEditSaving ? 'Сохраняем…' : 'Сохранить');
      save.type = 'submit';
      save.disabled = supportEditSaving;
      const cancel = node('button', 'support-message-action', 'Отмена');
      cancel.type = 'button';
      cancel.addEventListener('click', () => {
        supportEditingMessageId = '';
        supportEditingText = '';
        supportEditingError = '';
        renderSupportReplyAttachments();
        renderSupportMessages(supportMessagesCache);
      });
      controls.append(save, cancel);
      form.append(editor, controls);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (supportEditSaving) return;
        supportEditSaving = true;
        supportEditingText = editor.value;
        supportEditingError = '';
        renderSupportReplyAttachments();
        try {
          const data = await api('/api/admin/support/edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: supportSelectedId, messageId: message.id, message: supportEditingText }),
          });
          supportEditingMessageId = '';
          supportEditingText = '';
          supportEditingError = '';
          renderSupportMessages(data.chat.messages || []);
          await loadSupportList(true);
        } catch (error) {
          supportEditingError = error.message || 'Не удалось изменить сообщение.';
          if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
        } finally {
          supportEditSaving = false;
          renderSupportReplyAttachments();
          if (supportEditingMessageId) {
            renderSupportMessages(supportMessagesCache);
            const activeEditor = target.querySelector('.support-admin-message-editor');
            if (activeEditor) activeEditor.focus();
          }
        }
      });
      bubble.append(form, node('p', 'support-admin-message-edit-error', supportEditingError));
    } else if (message.text) {
      bubble.appendChild(node('div', 'support-admin-message-text', message.text));
    }
    if (message.attachments && message.attachments.length) {
      const attachments = node('div', 'support-admin-attachments');
      for (const attachment of message.attachments) attachments.appendChild(supportAttachmentNode(attachment));
      bubble.appendChild(attachments);
    }
    const time = node('time', '', formatDate(message.editedAt || message.createdAt) + (message.editedAt ? ' · изменено' : ''));
    time.dateTime = new Date(message.editedAt || message.createdAt).toISOString();
    bubble.appendChild(time);
    const actions = node('div', 'support-admin-message-actions');
    const copy = node('button', 'support-message-action', 'Копировать');
    copy.type = 'button';
    copy.addEventListener('click', () => void copySupportMessage(message, copy));
    actions.appendChild(copy);
    if (isTeam && message.text && !isEditing && !supportSelectedClosed) {
      const edit = node('button', 'support-message-action', 'Изменить');
      edit.type = 'button';
      edit.addEventListener('click', () => {
        supportChatRequest += 1;
        supportEditingMessageId = message.id;
        supportEditingText = message.text;
        supportEditingError = '';
        renderSupportReplyAttachments();
        renderSupportMessages(supportMessagesCache);
        const activeEditor = target.querySelector('.support-admin-message-editor');
        if (activeEditor) activeEditor.focus();
      });
      actions.appendChild(edit);
    }
    bubble.appendChild(actions);
    target.appendChild(bubble);
  }
  if (forceBottom || nearBottom) target.scrollTop = target.scrollHeight;
}

function renderSupportList(chats) {
  supportChatsCache = chats;
  const list = $('supportChatList');
  list.replaceChildren();
  let unreadTotal = 0;
  for (const chat of chats) unreadTotal += chat.unreadCount || 0;
  const query = $('supportSearchInput').value.trim().toLocaleLowerCase('ru');
  const unreadOnly = $('supportUnreadFilter').value === 'unread';
  const visibleChats = chats.filter((chat) => {
    if (unreadOnly && !chat.unreadCount) return false;
    const last = chat.lastMessage || {};
    const haystack = [
      'Ticket#' + chat.ticketNumber,
      chat.title,
      chat.searchText,
      last.text,
      ...(last.attachments || []),
    ].join(' ').toLocaleLowerCase('ru');
    return !query || haystack.includes(query);
  }).sort((a, b) => (b.unreadCount > 0) - (a.unreadCount > 0) || b.lastActivityAt - a.lastActivityAt);

  for (const chat of visibleChats) {
    const button = node('button', 'support-admin-choice' + (chat.chatId === supportSelectedId ? ' selected' : '') + (chat.unreadCount ? ' has-unread' : '') + (chat.closedAt ? ' is-closed' : ''));
    button.type = 'button';
    button.dataset.chatId = chat.chatId;
    button.appendChild(node('div', 'support-admin-choice-head'));
    const head = button.firstChild;
    head.appendChild(node('span', 'support-admin-choice-title', chat.title || 'Ticket#' + chat.ticketNumber));
    if (chat.closedAt) head.appendChild(node('span', 'support-closed-badge', 'ЗАКРЫТО'));
    if (chat.unreadCount) head.appendChild(node('span', 'support-unread-count', formatNumber(chat.unreadCount)));
    const last = chat.lastMessage;
    const filePreview = last && last.attachments && last.attachments.length ? 'Фото/видео: ' + last.attachments.join(', ') : '';
    const preview = last ? (last.sender === 'support' ? 'Поддержка: ' : 'Пользователь: ') + (last.text || filePreview || 'Вложение') : 'Пока нет сообщений';
    button.append(
      node('span', 'support-admin-choice-preview', preview),
      node('span', 'support-admin-choice-date', 'Ticket#' + chat.ticketNumber + ' · ' + (chat.closedAt ? 'Закрыто ' + formatDate(chat.closedAt) : formatDate(chat.lastActivityAt)) + ' · ' + formatNumber(chat.messageCount) + ' сообщ.'),
    );
    button.addEventListener('click', () => selectSupportChat(chat.chatId));
    list.appendChild(button);
  }
  $('supportListSummary').textContent = visibleChats.length + ' из ' + chats.length + ' обращений · ' + unreadTotal + ' непрочитанных';
  $('emptySupportChats').textContent = chats.length ? 'По этому фильтру обращений нет' : 'Новых обращений пока нет';
  $('emptySupportChats').classList.toggle('hidden', visibleChats.length > 0);
  const badge = $('supportUnreadBadge');
  badge.textContent = unreadTotal > 99 ? '99+' : String(unreadTotal);
  badge.classList.toggle('hidden', unreadTotal === 0);
}

function supportFileMime(file) {
  const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'];
  if (allowed.includes(file.type)) return file.type;
  const extension = String(file.name || '').split('.').pop().toLowerCase();
  const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
  return types[extension] || '';
}

function renderSupportReplyAttachments() {
  const target = $('supportReplyAttachments');
  target.replaceChildren();
  for (const [index, file] of supportSelectedFiles.entries()) {
    const chip = node('div', 'support-reply-attachment-chip');
    chip.appendChild(node('span', '', file.name + ' · ' + formatNumber(Math.ceil(file.size / 1024)) + ' КБ'));
    const remove = node('button', '', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Убрать ' + file.name);
    remove.addEventListener('click', () => {
      supportSelectedFiles.splice(index, 1);
      renderSupportReplyAttachments();
    });
    chip.appendChild(remove);
    target.appendChild(chip);
  }
  for (const attachment of supportUploadedAttachments) {
    target.appendChild(node('div', 'support-reply-attachment-chip is-uploaded', 'Готово: ' + attachment.name));
  }
  $('supportReplyButton').disabled = Boolean(supportReplySending || supportEditingMessageId || supportEditSaving)
    || (!$('supportReplyInput').value.trim() && !supportSelectedFiles.length && !supportUploadedAttachments.length);
  $('supportAttachButton').disabled = Boolean(supportReplySending || supportEditingMessageId || supportEditSaving)
    || supportSelectedFiles.length + supportUploadedAttachments.length >= SUPPORT_FILE_COUNT;
}

let supportReplySending = false;

async function uploadAdminSupportAttachment(file, chatId) {
  const mime = supportFileMime(file);
  if (!mime) throw new Error('Поддерживаются JPG, PNG, GIF, WebP, MP4, MOV и WebM.');
  return api('/api/admin/support/upload', {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      'X-Support-File-Type': mime,
      'X-Support-File-Name': encodeURIComponent(String(file.name || 'файл').slice(0, 180)),
      'X-Support-Chat-Id': chatId,
    },
    body: file,
  });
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
  if (supportEditingMessageId) return;
  const requestId = ++supportChatRequest;
  try {
    const data = await api('/api/admin/support/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId }),
    });
    if (requestId !== supportChatRequest || supportSelectedId !== chatId || supportEditingMessageId) return;
    const chat = data.chat;
    supportSelectedClosed = Boolean(chat.closedAt);
    if (supportDraftChatId !== chatId) {
      supportDraftChatId = chatId;
      supportSelectedFiles = [];
      supportUploadedAttachments = [];
      $('supportReplyInput').value = '';
    }
    if (!supportSelectedFiles.length && !supportUploadedAttachments.length) {
      supportUploadedAttachments = Array.isArray(chat.pendingAttachments) ? chat.pendingAttachments : [];
    }
    renderSupportReplyAttachments();
    $('supportChatTitle').textContent = chat.title || 'Ticket#' + chat.ticketNumber;
    $('supportChatTitle').classList.toggle('is-closed', supportSelectedClosed);
    $('supportChatMeta').textContent = 'Ticket#' + chat.ticketNumber + ' · ' + formatDate(chat.createdAt) + ' · ' + formatNumber(chat.messages.length) + ' сообщений' + (chat.closedAt ? ' · Закрыто ' + formatDate(chat.closedAt) : '');
    renderVisitorPresence(data.visitor);
    if (supportSelectedClosed) {
      $('supportVisitorPresence').textContent = 'Обращение закрыто';
      $('supportVisitorPresence').classList.remove('is-online');
    }
    $('editSupportTitleButton').disabled = supportSelectedClosed;
    $('closeSupportTicketButton').classList.toggle('hidden', supportSelectedClosed);
    $('closeSupportTicketButton').disabled = false;
    if ($('supportRenameForm').classList.contains('hidden')) $('supportRenameInput').value = chat.title || 'Ticket#' + chat.ticketNumber;
    if (supportSelectedClosed) $('supportRenameForm').classList.add('hidden');
    $('supportReplyForm').classList.toggle('hidden', supportSelectedClosed);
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
  if (supportReplySending || supportEditSaving) return;
  setAdminTyping(false);
  if (supportSelectedId !== chatId) {
    supportEditingMessageId = '';
    supportEditingText = '';
    supportEditingError = '';
    supportMessagesCache = [];
    supportChatRequest += 1;
    supportDraftChatId = chatId;
    supportSelectedFiles = [];
    supportUploadedAttachments = [];
    $('supportReplyInput').value = '';
    $('supportReplyFileInput').value = '';
  }
  supportSelectedId = chatId;
  supportSelectedClosed = false;
  $('closeSupportTicketButton').classList.add('hidden');
  renderSupportReplyAttachments();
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
  if (!supportOnlyPage) return;
  supportPollTimer = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    void loadSupportList(true);
    if (supportSelectedId) void loadSupportChat(supportSelectedId);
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
    if (supportOnlyPage) {
      const chats = await loadSupportList(true);
      const linkedChatId = supportChatIdFromHash();
      if (linkedChatId && chats.some((chat) => chat.chatId === linkedChatId)) selectSupportChat(linkedChatId);
      return;
    }
    await loadDashboard();
    await initializePackageManager();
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

$('supportRefreshButton').addEventListener('click', () => {
  void loadSupportList(false);
  if (supportSelectedId) void loadSupportChat(supportSelectedId);
});
$('supportSearchInput').addEventListener('input', () => renderSupportList(supportChatsCache));
$('supportUnreadFilter').addEventListener('change', () => renderSupportList(supportChatsCache));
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
$('closeSupportTicketButton').addEventListener('click', async () => {
  if (!supportSelectedId || supportSelectedClosed || supportReplySending || supportEditSaving) return;
  if (!window.confirm('Закрыть обращение? История останется доступна администратору, а у пользователя чат очистится.')) return;
  const button = $('closeSupportTicketButton');
  button.disabled = true;
  $('supportListError').textContent = '';
  try {
    const data = await api('/api/admin/support/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: supportSelectedId }),
    });
    supportSelectedClosed = Boolean(data.chat.closedAt);
    supportEditingMessageId = '';
    supportEditingText = '';
    supportEditingError = '';
    supportSelectedFiles = [];
    supportUploadedAttachments = [];
    $('supportReplyInput').value = '';
    $('supportReplyFileInput').value = '';
    $('supportChatTitle').textContent = data.chat.title || 'Ticket#' + data.chat.ticketNumber;
    $('supportChatTitle').classList.add('is-closed');
    $('supportChatMeta').textContent = 'Ticket#' + data.chat.ticketNumber + ' · ' + formatDate(data.chat.createdAt) + ' · ' + formatNumber(data.chat.messages.length) + ' сообщений · Закрыто ' + formatDate(data.chat.closedAt);
    $('supportVisitorPresence').textContent = 'Обращение закрыто';
    $('supportVisitorPresence').classList.remove('is-online');
    $('editSupportTitleButton').disabled = true;
    $('supportRenameForm').classList.add('hidden');
    $('supportReplyForm').classList.add('hidden');
    button.classList.add('hidden');
    renderSupportReplyAttachments();
    renderSupportMessages(data.chat.messages || []);
    await loadSupportList(true);
  } catch (error) {
    $('supportListError').textContent = error.message || 'Не удалось закрыть обращение.';
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  } finally {
    button.disabled = false;
  }
});
$('supportAttachButton').addEventListener('click', () => {
  if (supportSelectedId && !supportReplySending) $('supportReplyFileInput').click();
});
$('supportReplyFileInput').addEventListener('change', () => {
  const files = Array.from($('supportReplyFileInput').files || []);
  $('supportReplyFileInput').value = '';
  const errors = [];
  for (const file of files) {
    if (supportSelectedFiles.length + supportUploadedAttachments.length >= SUPPORT_FILE_COUNT) {
      errors.push('К одному ответу можно прикрепить не больше 4 файлов.');
      break;
    }
    if (!supportFileMime(file)) {
      errors.push('«' + file.name + '»: допустимы фото JPG, PNG, GIF, WebP и видео MP4, MOV, WebM.');
      continue;
    }
    if (file.size > SUPPORT_FILE_MAX) {
      errors.push('«' + file.name + '» больше 15 МБ.');
      continue;
    }
    supportSelectedFiles.push(file);
  }
  $('supportReplyMessage').textContent = errors.join(' ');
  renderSupportReplyAttachments();
});
$('supportReplyForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = $('supportReplyInput').value.trim();
  if ((!message && !supportSelectedFiles.length && !supportUploadedAttachments.length) || !supportSelectedId || supportReplySending) return;
  setAdminTyping(false);
  supportReplySending = true;
  $('supportReplyMessage').textContent = '';
  renderSupportReplyAttachments();
  try {
    const filesToUpload = supportSelectedFiles.slice();
    for (let index = 0; index < filesToUpload.length; index += 1) {
      const file = filesToUpload[index];
      $('supportReplyMessage').textContent = 'Загрузка файла ' + (index + 1) + ' из ' + filesToUpload.length + '…';
      const uploaded = await uploadAdminSupportAttachment(file, supportSelectedId);
      supportUploadedAttachments.push(uploaded.attachment);
      supportSelectedFiles = supportSelectedFiles.filter((item) => item !== file);
      renderSupportReplyAttachments();
    }
    $('supportReplyMessage').textContent = 'Отправка…';
    const data = await api('/api/admin/support/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId: supportSelectedId,
        message,
        attachments: supportUploadedAttachments.map((attachment) => attachment.id),
      }),
    });
    $('supportReplyInput').value = '';
    supportUploadedAttachments = Array.isArray(data.chat.pendingAttachments) ? data.chat.pendingAttachments : [];
    $('supportChatMeta').textContent = 'Ticket#' + data.chat.ticketNumber + ' · ' + formatDate(data.chat.createdAt) + ' · ' + formatNumber(data.chat.messages.length) + ' сообщений';
    $('supportReplyMessage').textContent = '';
    renderSupportMessages(data.chat.messages || [], true);
    await loadSupportList(true);
  } catch (error) {
    $('supportReplyMessage').textContent = error.message;
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
  } finally {
    supportReplySending = false;
    renderSupportReplyAttachments();
  }
});
$('supportReplyInput').addEventListener('input', () => {
  setAdminTyping(Boolean($('supportReplyInput').value.trim()));
  renderSupportReplyAttachments();
});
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
    await api('/api/admin/login' + (supportOnlyPage ? '?scope=support' : ''), {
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
  if (supportOnlyPage) {
    void loadSupportList(false);
    if (supportSelectedId) void loadSupportChat(supportSelectedId);
    return;
  }
  loadDashboard().catch((error) => {
    if (error.status === 401) showLogin('Сессия завершилась. Войдите снова.');
    else $('keySearchMessage').textContent = error.message;
  });
  void checkPackageActivation(false);
});

$('logoutButton').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST' }); } catch (err) { /* clear local view anyway */ }
  showLogin();
});

(async () => {
  try {
    const data = await api('/api/admin/session' + (supportOnlyPage ? '?scope=support' : ''));
    $('setupNotice').classList.toggle('hidden', data.configured);
    $('previewNotice').classList.toggle('hidden', !data.previewAccess);
    $('loginForm').classList.toggle('hidden', !data.configured || data.previewAccess);
    if (data.authenticated) await enterDashboard(data.previewAccess);
  } catch (error) {
    showLogin(error.message);
  } finally {
    finishAdminIntro();
  }
})();
