'use strict';

const crypto = require('node:crypto');

const ALLOWED_ADMINS = new Set(['7344157678', '6775420775']);
const PACKAGE_PAGE_SIZE = 50;
const ACTION_TTL = 20 * 60 * 1000;
const activationWatchers = new Map();
const actions = new Map();
const pendingSearches = new Map();
const lastLists = new Map();

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function privateChat(chat) {
  return Boolean(chat && chat.type === 'private');
}

function searchKey(chatId, userId) {
  return String(chatId) + ':' + String(userId);
}

function pruneActions() {
  const now = Date.now();
  for (const [id, action] of actions) {
    if (action.expiresAt <= now) actions.delete(id);
  }
  for (const [key, search] of pendingSearches) {
    if (search.expiresAt <= now) pendingSearches.delete(key);
  }
  while (actions.size > 4000) actions.delete(actions.keys().next().value);
}

function makeAction(text, userId, chatId, kind, payload = {}) {
  pruneActions();
  const id = crypto.randomBytes(6).toString('base64url');
  actions.set(id, { userId: String(userId), chatId: String(chatId), kind, payload, expiresAt: Date.now() + ACTION_TTL });
  return { text, callback_data: 'np:' + id };
}

function display(value) {
  if (value === null || value === undefined) return 'Нет данных';
  let text;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
  else {
    try { text = JSON.stringify(value); } catch (err) { return 'Нет данных'; }
  }
  text = String(text).replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  if (!text) return 'Нет данных';
  return text.length > 240 ? text.slice(0, 239) + '…' : text;
}

function buttonLabel(value, maximum = 58) {
  const text = String(value || 'Пакет').replace(/[\r\n]+/g, ' ');
  return text.length > maximum ? text.slice(0, maximum - 1) + '…' : text;
}

function errorText(error) {
  if (error && error.code === 'rate_limited') {
    const seconds = Math.max(1, Math.ceil((error.retryAfterMs || 30000) / 1000));
    return 'Noxen временно ограничил запросы. Повторите через ' + seconds + ' сек.';
  }
  return error && typeof error.message === 'string' ? error.message : 'Не удалось выполнить запрос к Noxen.';
}

function adminPanelUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return url.origin + '/adminsupport';
  } catch (err) {
    return '';
  }
}

function startTelegramBot(token, packageService, adminUrl) {
  const stop = () => {};
  stop.notifySupport = async () => {};
  if (typeof token !== 'string' || !token.trim()) return stop;
  const panelUrl = adminPanelUrl(adminUrl);
  const botToken = token.trim();
  let stopped = false;
  let offset = 0;
  let lastErrorAt = 0;

  async function telegram(method, payload, timeout = 15000) {
    let response;
    try {
      response = await fetch('https://api.telegram.org/bot' + botToken + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        cache: 'no-store',
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      throw new Error('Telegram API request failed');
    }
    let result;
    try { result = await response.json(); } catch (err) { throw new Error('Telegram API response was invalid'); }
    if (!response.ok || !result || result.ok !== true) throw new Error('Telegram API request failed');
    return result.result;
  }

  async function sendMessage(chatId, text, replyMarkup, parseMode) {
    const payload = { chat_id: chatId, text };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    if (parseMode) payload.parse_mode = parseMode;
    return telegram('sendMessage', payload);
  }

  async function editMessage(chatId, messageId, text, replyMarkup) {
    const payload = { chat_id: chatId, message_id: messageId, text };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    return telegram('editMessageText', payload);
  }

  async function answerCallback(callbackId, text = '', showAlert = false) {
    return telegram('answerCallbackQuery', { callback_query_id: callbackId, text, show_alert: showAlert });
  }

  async function replaceScreen(chatId, messageId, text, replyMarkup) {
    if (messageId) {
      try {
        await editMessage(chatId, messageId, text, replyMarkup);
        return messageId;
      } catch (err) {
        /* An expired message or an unchanged message can no longer be edited. */
      }
    }
    const sent = await sendMessage(chatId, text, replyMarkup);
    return sent && sent.message_id;
  }

  function panelKeyboard() {
    if (!panelUrl) return undefined;
    return { inline_keyboard: [[{ text: '🛡️ Support', web_app: { url: panelUrl } }]] };
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function notifySupport(event) {
    if (!panelUrl || !event || !/^support_[a-f0-9]{24}$/.test(String(event.chatId || ''))) return;
    const chatUrl = panelUrl + '#support/' + event.chatId;
    const ticket = Number.isSafeInteger(event.ticketNumber) ? 'Ticket#' + event.ticketNumber : 'Обращение в поддержку';
    const title = String(event.title || ticket).replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 80);
    const message = String(event.message || '')
      .replace(/\r/g, '')
      .replace(/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/g, ' ')
      .slice(0, 700);
    const safeTitle = escapeHtml(title);
    const safeMessage = escapeHtml(message);
    const text = event.kind === 'opened'
      ? 'Новое обращение в поддержку.\n<b>' + safeTitle + '</b>\n\n' + safeMessage
      : 'Новое сообщение от <b>' + safeTitle + '</b>.\n\n' + safeMessage;
    const replyMarkup = { inline_keyboard: [[{ text: 'Открыть чат', web_app: { url: chatUrl } }]] };
    await Promise.all([...ALLOWED_ADMINS].map(async (adminId) => {
      try { await sendMessage(adminId, text, replyMarkup, 'HTML'); } catch (err) { /* admins must start the bot before receiving messages */ }
    }));
  }

  function activationKeyboard(userId, chatId, code) {
    return {
      inline_keyboard: [[
        { text: 'Скопировать код', copy_text: { text: code } },
        makeAction('Проверить подключение', userId, chatId, 'check'),
      ]],
    };
  }

  function startActivationWatcher(userId, chatId, messageId, code) {
    if (!messageId || !ALLOWED_ADMINS.has(String(userId))) return;
    const key = searchKey(chatId, messageId);
    const existing = activationWatchers.get(key);
    if (existing) existing.cancelled = true;
    const watcher = { cancelled: false };
    activationWatchers.set(key, watcher);

    void (async () => {
      const deadline = Date.now() + 10 * 60 * 1000;
      try {
        while (!watcher.cancelled && Date.now() < deadline) {
          let delay = 30 * 1000;
          await sleep(Math.min(delay, Math.max(0, deadline - Date.now())));
          if (watcher.cancelled || Date.now() >= deadline || !ALLOWED_ADMINS.has(String(userId))) break;
          try {
            const status = await packageService.checkActivation({ force: true });
            if (status.state === 'active') {
              await showPackageList(chatId, userId, messageId, { page: 1, status: '', force: true });
              return;
            }
            if (status.state === 'disabled') {
              await replaceScreen(chatId, messageId, 'Доступ отключён. Проверьте интеграцию у владельца Noxen.', null);
              return;
            }
          } catch (error) {
            if (error && error.code === 'rate_limited') delay = Math.max(delay, error.retryAfterMs || 0);
          }
          if (delay > 30 * 1000) {
            await sleep(Math.min(delay - 30 * 1000, Math.max(0, deadline - Date.now())));
          }
        }
        if (!watcher.cancelled && ALLOWED_ADMINS.has(String(userId))) {
          const keyboard = activationKeyboard(userId, chatId, code);
          await replaceScreen(chatId, messageId,
            'Ожидает подтверждения. Не удалось подтвердить подключение за 10 минут. Нажмите «Проверить подключение», чтобы повторить проверку.',
            keyboard);
        }
      } catch (err) {
        /* Telegram delivery failures must not expose credentials or stop polling. */
      } finally {
        if (activationWatchers.get(key) === watcher) activationWatchers.delete(key);
      }
    })();
  }

  async function showActivation(chatId, userId, messageId = null) {
    const code = await packageService.ensureCode();
    const text = 'Отправьте этот код владельцу Noxen для активации\n\n' + code + '\n\nОжидает подтверждения';
    const currentMessageId = await replaceScreen(chatId, messageId, text, activationKeyboard(userId, chatId, code));
    startActivationWatcher(userId, chatId, currentMessageId, code);
  }

  function packageStatusErrorText(error) {
    if (error && error.code === 'pending') return 'Ожидает подтверждения';
    if (error && error.code === 'disabled') return 'Доступ отключён. Проверьте интеграцию у владельца Noxen.';
    return errorText(error);
  }

  async function showDisabled(chatId, messageId = null) {
    await replaceScreen(chatId, messageId, 'Доступ отключён. Проверьте интеграцию у владельца Noxen.', null);
  }

  async function openPackages(chatId, userId, messageId = null) {
    try {
      const status = await packageService.checkActivation({ force: true });
      if (status.state === 'active') {
        await showPackageList(chatId, userId, messageId, { page: 1, status: '', force: true });
      } else if (status.state === 'disabled') {
        await showDisabled(chatId, messageId);
      } else {
        await showActivation(chatId, userId, messageId);
      }
    } catch (error) {
      const text = packageStatusErrorText(error);
      const keyboard = error && error.code === 'rate_limited'
        ? { inline_keyboard: [[makeAction('Проверить подключение', userId, chatId, 'check')]] }
        : null;
      await replaceScreen(chatId, messageId, text, keyboard);
    }
  }

  async function showPackageList(chatId, userId, messageId, options = {}) {
    const page = Number.isSafeInteger(options.page) && options.page > 0 ? options.page : 1;
    const status = typeof options.status === 'string' ? options.status : '';
    try {
      const result = await packageService.list({ page, status, force: Boolean(options.force) });
      const totalPages = Math.max(1, Math.ceil(result.total / PACKAGE_PAGE_SIZE));
      const boundedPage = Math.min(page, totalPages);
      lastLists.set(searchKey(chatId, userId), { page: boundedPage, status });
      const lines = [
        'Пакеты Noxen',
        'Страница ' + boundedPage + ' из ' + totalPages + ' · Всего: ' + result.total,
        'Фильтр: ' + (status || 'Все статусы'),
      ];
      if (typeof result.status === 'string' && result.status) lines.push('Статус API: ' + display(result.status));
      if (!result.items.length) lines.push('', 'Пакетов нет.');

      const keyboard = [];
      for (const item of result.items) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
        const label = [item.id, item.platform, item.status].filter((value) => value !== null && value !== undefined && String(value)).join(' · ');
        keyboard.push([makeAction(buttonLabel(label), userId, chatId, 'item', { id: item.id, page: boundedPage, status })]);
      }

      const statuses = [...new Set(result.items.map((item) => item && typeof item.status === 'string' ? item.status.trim() : '').filter(Boolean))]
        .filter((value) => value.length <= 80)
        .slice(0, 8);
      const filterButtons = [makeAction(status ? 'Все статусы' : 'Фильтр: все', userId, chatId, 'filter', { status: '' })];
      for (const filterStatus of statuses) {
        filterButtons.push(makeAction(buttonLabel((status === filterStatus ? '✓ ' : '') + filterStatus, 30), userId, chatId, 'filter', { status: filterStatus }));
        if (filterButtons.length === 2) keyboard.push(filterButtons.splice(0));
      }
      if (filterButtons.length) keyboard.push(filterButtons);

      const navigation = [];
      if (boundedPage > 1) navigation.push(makeAction('← Назад', userId, chatId, 'page', { page: boundedPage - 1, status }));
      if (boundedPage < totalPages) navigation.push(makeAction('Дальше →', userId, chatId, 'page', { page: boundedPage + 1, status }));
      if (navigation.length) keyboard.push(navigation);
      keyboard.push([
        makeAction('Поиск по ID', userId, chatId, 'search'),
        makeAction('Обновить', userId, chatId, 'refresh-list', { page: boundedPage, status }),
      ]);

      if (result.items.length) lines.push('', 'Выберите пакет в списке кнопок.');
      await replaceScreen(chatId, messageId, lines.join('\n'), { inline_keyboard: keyboard });
    } catch (error) {
      if (error && error.code === 'pending') return showActivation(chatId, userId, messageId);
      if (error && error.code === 'disabled') return showDisabled(chatId, messageId);
      const text = errorText(error);
      const retryKeyboard = { inline_keyboard: [[makeAction('Обновить', userId, chatId, 'refresh-list', { page, status })]] };
      await replaceScreen(chatId, messageId, 'Не удалось загрузить пакеты.\n' + text, retryKeyboard);
    }
  }

  async function showPackageCard(chatId, userId, messageId, id, options = {}) {
    try {
      const item = await packageService.find(id, { force: Boolean(options.force) });
      const lines = [
        'Пакет Noxen',
        'ID: ' + display(item.id),
        'Площадка: ' + display(item.platform),
        'Статус: ' + display(item.status),
        'Выдано: ' + display(item.granted),
        'Использовано: ' + display(item.used),
        'Остаток: ' + display(item.remaining),
        'Баланс на: ' + display(item.balance_as_of),
      ];
      const previous = lastLists.get(searchKey(chatId, userId)) || { page: 1, status: '' };
      const keyboard = [[
        makeAction('К списку', userId, chatId, 'page', previous),
        makeAction('Обновить карточку', userId, chatId, 'refresh-card', { id }),
      ]];
      await replaceScreen(chatId, messageId, lines.join('\n'), { inline_keyboard: keyboard });
    } catch (error) {
      if (error && error.code === 'pending') return showActivation(chatId, userId, messageId);
      if (error && error.code === 'disabled') return showDisabled(chatId, messageId);
      await replaceScreen(chatId, messageId, 'Не удалось загрузить карточку.\n' + errorText(error), null);
    }
  }

  async function searchPackage(chatId, userId, messageId, rawId) {
    const id = String(rawId || '').trim();
    if (!/^pkg_[A-Za-z0-9_-]{1,120}$/.test(id)) {
      return replaceScreen(chatId, messageId, 'Введите корректный ID пакета формата pkg_…', null);
    }
    await showPackageCard(chatId, userId, messageId, id);
  }

  async function requestPackageSearch(chatId, userId) {
    pendingSearches.set(searchKey(chatId, userId), { expiresAt: Date.now() + 5 * 60 * 1000 });
    await sendMessage(chatId, 'Отправьте ID пакета формата pkg_…', {
      force_reply: true,
      input_field_placeholder: 'pkg_…',
    });
  }

  async function handleAuthorizedMessage(message, userId) {
    const chatId = message.chat.id;
    if (!privateChat(message.chat)) {
      await sendMessage(chatId, 'Откройте личный чат с ботом для управления пакетами.');
      return;
    }
    const text = typeof message.text === 'string' ? message.text.trim() : '';
    if (!text) return;

    const command = text.match(/^\/(start|packages|package|search)(?:@[A-Za-z0-9_]+)?(?:\s+(.+))?$/i);
    if (command) {
      const name = command[1].toLowerCase();
      const argument = (command[2] || '').trim();
      if (name === 'start') {
        await sendMessage(chatId, 'Noxen Panel:', panelKeyboard());
      } else if (name === 'packages') {
        await openPackages(chatId, userId);
      } else if (argument) {
        await searchPackage(chatId, userId, null, argument);
      } else {
        await requestPackageSearch(chatId, userId);
      }
      return;
    }

    const key = searchKey(chatId, userId);
    const pending = pendingSearches.get(key);
    if (pending && pending.expiresAt > Date.now()) {
      pendingSearches.delete(key);
      await searchPackage(chatId, userId, null, text);
    }
  }

  async function handleCallback(callback) {
    const userId = callback.from && callback.from.id;
    const message = callback.message;
    if (!ALLOWED_ADMINS.has(String(userId))) {
      await answerCallback(callback.id, 'Нет доступа', true);
      return;
    }
    if (!message || !privateChat(message.chat)) {
      await answerCallback(callback.id, 'Откройте личный чат с ботом', true);
      return;
    }

    const chatId = message.chat.id;
    const data = typeof callback.data === 'string' ? callback.data : '';
    const match = /^np:([A-Za-z0-9_-]{8})$/.exec(data);
    const action = match && actions.get(match[1]);
    if (!action || action.expiresAt <= Date.now() || action.userId !== String(userId) || action.chatId !== String(chatId)) {
      await answerCallback(callback.id, 'Кнопка устарела. Отправьте /packages.', true);
      return;
    }
    actions.delete(match[1]);
    await answerCallback(callback.id);

    try {
      if (action.kind === 'open') return await openPackages(chatId, userId, message.message_id);
      if (action.kind === 'check') return await openPackages(chatId, userId, message.message_id);
      if (action.kind === 'page') return await showPackageList(chatId, userId, message.message_id, action.payload);
      if (action.kind === 'filter') return await showPackageList(chatId, userId, message.message_id, { page: 1, status: action.payload.status, force: true });
      if (action.kind === 'refresh-list') return await showPackageList(chatId, userId, message.message_id, { ...action.payload, force: true });
      if (action.kind === 'item') return await showPackageCard(chatId, userId, message.message_id, action.payload.id);
      if (action.kind === 'refresh-card') return await showPackageCard(chatId, userId, message.message_id, action.payload.id, { force: true });
      if (action.kind === 'search') return await requestPackageSearch(chatId, userId);
    } catch (error) {
      await replaceScreen(chatId, message.message_id, errorText(error), null);
    }
  }

  async function handleUpdate(update) {
    if (update.callback_query) return handleCallback(update.callback_query);
    const message = update.message;
    if (!message || !message.from) return;
    const userId = String(message.from.id);
    if (!ALLOWED_ADMINS.has(userId)) {
      if (privateChat(message.chat) && typeof message.text === 'string' && message.text.startsWith('/')) {
        await sendMessage(message.chat.id, 'Нет доступа.');
      }
      return;
    }
    return handleAuthorizedMessage(message, userId);
  }

  async function poll() {
    while (!stopped) {
      try {
        const updates = await telegram('getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        }, 35000);
        if (!Array.isArray(updates)) throw new Error('Telegram updates were invalid');
        for (const update of updates) {
          if (stopped) break;
          if (Number.isSafeInteger(update.update_id)) offset = update.update_id + 1;
          try { await handleUpdate(update); } catch (err) { /* Never log Telegram tokens or user content. */ }
        }
      } catch (err) {
        const now = Date.now();
        if (now - lastErrorAt >= 60000) {
          console.error('[noxen] Telegram polling is unavailable; check the bot token and webhook configuration.');
          lastErrorAt = now;
        }
        await sleep(5000);
      }
    }
  }

  void poll();
  const stopBot = () => {
    stopped = true;
    for (const watcher of activationWatchers.values()) watcher.cancelled = true;
    activationWatchers.clear();
  };
  stopBot.notifySupport = notifySupport;
  return stopBot;
}

module.exports = { startTelegramBot };

// ---------------------------------------------------------------------------
// Витринный бот: приветствие и кнопка запуска веб-приложения.
// Используется отдельным токеном (TELEGRAM_WELCOME_BOT_TOKEN) и не управляет
// пакетами. Команды принимаются от любого пользователя.
// ---------------------------------------------------------------------------
const WELCOME_TEXT = [
  '⚡ Добро пожаловать в Noxen API Store!',
  '',
  '🤖 Все AI-агенты в одном приложении:',
  '├ 🧠 13+ AI-моделей для любых задач',
  '├ 💬 Умный чат с сохранением истории',
  '├ 🖼 Анализ изображений',
  '└ ⚡ Быстрое переключение между моделями',
  '',
  'Выбирай подходящую модель, общайся с ИИ и используй его возможности в одном удобном интерфейсе.',
  '',
  '👇 Выбери нужную кнопку ниже.',
].join('\n');

function startWelcomeBot(token, appUrl) {
  if (typeof token !== 'string' || !token.trim()) {
    const stop = () => {};
    stop.notifySupportReply = async () => {};
    return stop;
  }
  const botToken = token.trim();
  const appLink = String(appUrl || '').trim();
  let stopped = false;
  let offset = 0;
  let lastErrorAt = 0;

  async function telegram(method, payload, timeout = 15000) {
    let response;
    try {
      response = await fetch('https://api.telegram.org/bot' + botToken + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        cache: 'no-store',
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      throw new Error('Telegram API request failed');
    }
    let result;
    try { result = await response.json(); } catch (err) { throw new Error('Telegram API response was invalid'); }
    if (!response.ok || !result || result.ok !== true) throw new Error('Telegram API request failed');
    return result.result;
  }

  function launchKeyboard() {
    let appUrl;
    try {
      appUrl = new URL(appLink);
      if (appUrl.protocol !== 'https:' || appUrl.username || appUrl.password) return undefined;
    } catch (err) {
      return undefined;
    }
    return {
      inline_keyboard: [
        [{ text: '🖤 Noxen Store', web_app: { url: appUrl.href } }],
        [{ text: '📞 Поддержка', web_app: { url: appUrl.origin + '/support' } }],
      ],
    };
  }

  function supportWebAppUrl() {
    try {
      const url = new URL(appLink);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return url.origin + '/support';
    } catch (err) {
      return '';
    }
  }

  async function notifySupportReply(event) {
    const userId = String(event && event.userId || '');
    const supportUrl = supportWebAppUrl();
    if (!supportUrl || !/^\d{1,16}$/.test(userId) || !event) return;

    const ticket = Number.isSafeInteger(event.ticketNumber) ? 'Ticket#' + event.ticketNumber : 'Обращение';
    const title = String(event.title || ticket).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 80) || ticket;
    const message = String(event.message || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ')
      .slice(0, 3500);
    const prefix = 'Новое сообщение от поддержки в ';
    const text = prefix + title + '.\n\n' + message;
    await telegram('sendMessage', {
      chat_id: userId,
      text,
      entities: [{ type: 'bold', offset: prefix.length, length: title.length }],
      reply_markup: { inline_keyboard: [[{ text: 'Открыть чат', web_app: { url: supportUrl } }]] },
    });
  }

  async function handleMessage(message) {
    const chatId = message.chat && message.chat.id;
    if (!chatId) return;
    const text = typeof message.text === 'string' ? message.text.trim() : '';
    if (!text.startsWith('/')) return;
    const name = (text.match(/^\/([A-Za-z0-9_]+)/) || [])[1];
    if (!name) return;
    if (/^(start|help|app)$/i.test(name)) {
      await telegram('sendMessage', { chat_id: chatId, text: WELCOME_TEXT, reply_markup: launchKeyboard() });
      return;
    }
    await telegram('sendMessage', { chat_id: chatId, text: 'Нажмите кнопку ниже, чтобы открыть приложение.' , reply_markup: launchKeyboard() });
  }

  async function poll() {
    while (!stopped) {
      try {
        const updates = await telegram('getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message'],
        }, 35000);
        if (!Array.isArray(updates)) throw new Error('Telegram updates were invalid');
        for (const update of updates) {
          if (stopped) break;
          if (Number.isSafeInteger(update.update_id)) offset = update.update_id + 1;
          try { if (update.message) await handleMessage(update.message); } catch (err) { /* never log tokens or content */ }
        }
      } catch (err) {
        const now = Date.now();
        if (now - lastErrorAt >= 60000) {
          console.error('[noxen] Welcome bot polling is unavailable; check the token and webhook configuration.');
          lastErrorAt = now;
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }

  void poll();
  const stop = () => { stopped = true; };
  stop.notifySupportReply = notifySupportReply;
  return stop;
}

module.exports = { startTelegramBot, startWelcomeBot };
