'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const ADMIN_COOKIE = 'noxen_admin_sid';
const ADMIN_TTL = 30 * 24 * 60 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;
const LOGIN_WINDOW = 15 * 60 * 1000;
const STALE_TURN_MS = 5 * 60 * 1000;
const MAX_STORED_TEXT = 500000;
const loginAttempts = new Map();
const adminSessions = new Map();
let adminPassword = process.env.ADMIN_PASSWORD || '';
let dataDir = '';
let dataFile = '';
let database = null;
let writeQueue = Promise.resolve();
let packageEncryptionSecret = null;
let packageTokenCreation = null;
const packageCache = new Map();
const supportRateLimits = new Map();
const supportAdminPresence = new Map();
const supportVisitorTyping = new Map();
const supportVisitorActive = new Set();
const supportVisitorActiveUntil = new Map();
const supportVisitorPresenceSavedAt = new Map();
const SUPPORT_ONLINE_WINDOW = 45 * 1000;
const SUPPORT_TYPING_WINDOW = 15 * 1000;
const SUPPORT_PRESENCE_SAVE_INTERVAL = 60 * 1000;
const SUPPORT_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
const SUPPORT_PENDING_ATTACHMENT_TTL = 24 * 60 * 60 * 1000;
const SUPPORT_ATTACHMENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']);
let supportAttachmentDir = '';
let supportNotifier = async () => {};
let supportUserNotifier = async () => {};
let supportTelegramBotToken = '';
let packageRetryAfter = 0;

const PACKAGES_API = 'https://noxen.us/stats/v1/packages';

function isAdminConfigured() {
  return Array.from(adminPassword).length >= 16;
}

function previewAdminAccess(req) {
  const hosts = [
    String(req.headers['x-forwarded-host'] || '').split(',')[0].trim(),
    String(req.headers.host || '').trim(),
  ].filter(Boolean);
  return hosts.some((host) => {
    try {
      const hostname = new URL('http://' + host).hostname.toLowerCase();
      return hostname.endsWith('--preview.freemilk.app')
        && hostname.length > '--preview.freemilk.app'.length;
    } catch (err) {
      return false;
    }
  });
}

function emptyNoxenPackages() {
  return { tokenRecord: null, activated: false, accessDisabled: false };
}

function emptyDatabase() {
  return { version: 1, keys: {}, requests: [], disabledKeys: {}, noxenPackages: emptyNoxenPackages(), supportChats: {}, supportTelegramLinks: {}, supportNextTicket: 1001 };
}

function initialize(directory, encryptionSecret) {
  packageEncryptionSecret = Buffer.from(encryptionSecret || []);
  if (packageEncryptionSecret.length !== 32) throw new Error('Не найден ключ шифрования интеграции Noxen.');
  dataDir = path.resolve(directory);
  dataFile = path.join(dataDir, 'admin-data.json');
  supportAttachmentDir = path.join(dataDir, 'support-attachments');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(supportAttachmentDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dataDir, 0o700); } catch (err) { /* VPS permissions may be managed externally */ }
  try { fs.chmodSync(supportAttachmentDir, 0o700); } catch (err) { /* VPS permissions may be managed externally */ }
  adminSessions.clear();
  supportAdminPresence.clear();
  supportVisitorTyping.clear();
  supportVisitorActive.clear();
  supportVisitorActiveUntil.clear();
  supportVisitorPresenceSavedAt.clear();
  let supportChatsChanged = false;

  try {
    const loaded = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (!loaded || loaded.version !== 1 || !loaded.keys || typeof loaded.keys !== 'object' || Array.isArray(loaded.keys)
      || !Array.isArray(loaded.requests)
      || (loaded.disabledKeys !== undefined && (!loaded.disabledKeys || typeof loaded.disabledKeys !== 'object' || Array.isArray(loaded.disabledKeys)))
      || (loaded.adminSessions !== undefined && (!loaded.adminSessions || typeof loaded.adminSessions !== 'object' || Array.isArray(loaded.adminSessions)))
      || (loaded.noxenPackages !== undefined && (!loaded.noxenPackages || typeof loaded.noxenPackages !== 'object' || Array.isArray(loaded.noxenPackages)))
      || (loaded.supportChats !== undefined && (!loaded.supportChats || typeof loaded.supportChats !== 'object' || Array.isArray(loaded.supportChats)))
      || (loaded.supportTelegramLinks !== undefined && (!loaded.supportTelegramLinks || typeof loaded.supportTelegramLinks !== 'object' || Array.isArray(loaded.supportTelegramLinks)))
      || (loaded.supportNextTicket !== undefined && (!Number.isSafeInteger(loaded.supportNextTicket) || loaded.supportNextTicket < 1001))) {
      throw new Error('Неверный формат файла данных админ-панели');
    }
    loaded.disabledKeys = loaded.disabledKeys || {};
    loaded.noxenPackages = loaded.noxenPackages || emptyNoxenPackages();
    if (loaded.supportChats === undefined || loaded.supportTelegramLinks === undefined || loaded.supportNextTicket === undefined) supportChatsChanged = true;
    loaded.supportChats = loaded.supportChats || {};
    loaded.supportTelegramLinks = loaded.supportTelegramLinks || {};
    for (const [visitorHash, telegramUserId] of Object.entries(loaded.supportTelegramLinks)) {
      if (!/^[a-f0-9]{64}$/.test(visitorHash) || typeof telegramUserId !== 'string' || !/^\d{1,16}$/.test(telegramUserId)) {
        throw new Error('Неверная связь пользователя Telegram с чатом поддержки');
      }
    }
    for (const chat of Object.values(loaded.supportChats)) {
      if (chat && typeof chat.visitorHash === 'string' && /^[a-f0-9]{64}$/.test(chat.visitorHash)
        && typeof chat.telegramUserId === 'string' && /^\d{1,16}$/.test(chat.telegramUserId)
        && loaded.supportTelegramLinks[chat.visitorHash] === undefined) {
        loaded.supportTelegramLinks[chat.visitorHash] = chat.telegramUserId;
        supportChatsChanged = true;
      }
    }
    const existingTickets = Object.values(loaded.supportChats)
      .map((chat) => chat && chat.ticketNumber)
      .filter((ticket) => Number.isSafeInteger(ticket) && ticket >= 1001);
    const highestExistingTicket = existingTickets.reduce((highest, ticket) => Math.max(highest, ticket), 1000);
    let nextMissingTicket = highestExistingTicket + 1;
    const usedTickets = new Set();
    const orderedChats = Object.entries(loaded.supportChats).sort((a, b) => ((a[1] && a[1].createdAt) || 0) - ((b[1] && b[1].createdAt) || 0));
    for (const [id, chat] of orderedChats) {
      if (!/^support_[a-f0-9]{24}$/.test(id) || !chat || chat.id !== id
        || typeof chat.visitorHash !== 'string' || !/^[a-f0-9]{64}$/.test(chat.visitorHash)
        || !Number.isSafeInteger(chat.createdAt) || !Number.isSafeInteger(chat.lastActivityAt)
        || !Array.isArray(chat.messages)
        || (chat.closedAt !== undefined && (!Number.isSafeInteger(chat.closedAt) || chat.closedAt < chat.createdAt))
        || (chat.telegramUserId !== undefined && (typeof chat.telegramUserId !== 'string' || !/^\d{1,16}$/.test(chat.telegramUserId)))) {
        throw new Error('Неверный формат чата поддержки');
      }
      const invalidMessage = chat.messages.some((message) => {
        if (!message || !/^(user|support)$/.test(message.sender)
          || typeof message.text !== 'string' || message.text.length > 5000
          || !Number.isSafeInteger(message.createdAt)
          || (message.editedAt !== undefined && (!Number.isSafeInteger(message.editedAt) || message.editedAt < message.createdAt))) return true;
        if (message.attachments === undefined) return false;
        return !Array.isArray(message.attachments)
          || message.attachments.some((attachment) => !validSupportAttachmentMetadata(attachment));
      });
      if (invalidMessage) throw new Error('Неверный формат чата поддержки');
      if (chat.ticketNumber !== undefined && (!Number.isSafeInteger(chat.ticketNumber) || chat.ticketNumber < 1001)) {
        throw new Error('Неверный номер обращения в чате поддержки');
      }
      if (chat.ticketNumber === undefined) {
        chat.ticketNumber = nextMissingTicket;
        nextMissingTicket += 1;
        supportChatsChanged = true;
      }
      if (usedTickets.has(chat.ticketNumber)) throw new Error('Повторяется номер обращения в чатах поддержки');
      usedTickets.add(chat.ticketNumber);
      if (chat.title === undefined) {
        chat.title = 'Ticket#' + chat.ticketNumber;
        supportChatsChanged = true;
      }
      if (typeof chat.title !== 'string' || !chat.title.trim() || chat.title.length > 80) {
        throw new Error('Неверное название чата поддержки');
      }
      for (const message of chat.messages) {
        if (!Array.isArray(message.attachments)) {
          message.attachments = [];
          supportChatsChanged = true;
        }
      }
      if (chat.pendingAttachments === undefined) {
        chat.pendingAttachments = [];
        supportChatsChanged = true;
      }
      if (!Array.isArray(chat.pendingAttachments)
        || chat.pendingAttachments.some((attachment) => !validPendingSupportAttachment(attachment))) {
        throw new Error('Неверный формат вложения чата поддержки');
      }
      const retainedPendingAttachments = chat.pendingAttachments.filter((attachment) => Date.now() - attachment.createdAt <= SUPPORT_PENDING_ATTACHMENT_TTL);
      if (retainedPendingAttachments.length !== chat.pendingAttachments.length) {
        for (const attachment of chat.pendingAttachments) {
          if (!retainedPendingAttachments.includes(attachment)) void fsp.unlink(path.join(supportAttachmentDir, attachment.id + '.bin')).catch(() => {});
        }
        chat.pendingAttachments = retainedPendingAttachments;
        supportChatsChanged = true;
      }
      chat.lastAdminReadAt = Number.isSafeInteger(chat.lastAdminReadAt) ? chat.lastAdminReadAt : 0;
      chat.lastUserReadAt = Number.isSafeInteger(chat.lastUserReadAt) ? chat.lastUserReadAt : chat.createdAt;
      if (!Number.isSafeInteger(chat.lastVisitorSeenAt) || chat.lastVisitorSeenAt < 0) {
        chat.lastVisitorSeenAt = 0;
        supportChatsChanged = true;
      }
      if (chat.lastVisitorSeenAt > 0) supportVisitorPresenceSavedAt.set(id, chat.lastVisitorSeenAt);
    }
    const maxTicket = Array.from(usedTickets).reduce((highest, ticket) => Math.max(highest, ticket), 1000);
    const nextTicket = Math.max(1001, maxTicket + 1, loaded.supportNextTicket || 1001);
    if (loaded.supportNextTicket !== nextTicket) supportChatsChanged = true;
    loaded.supportNextTicket = nextTicket;
    if (loaded.noxenPackages.tokenRecord !== null && loaded.noxenPackages.tokenRecord !== undefined) {
      const record = loaded.noxenPackages.tokenRecord;
      if (!record || typeof record.iv !== 'string' || typeof record.authTag !== 'string' || typeof record.ciphertext !== 'string') {
        throw new Error('Неверный формат зашифрованного токена Пакетов Noxen');
      }
    }
    loaded.noxenPackages.activated = loaded.noxenPackages.activated === true;
    loaded.noxenPackages.accessDisabled = loaded.noxenPackages.accessDisabled === true;
    database = loaded;
    const now = Date.now();
    for (const [id, session] of Object.entries(loaded.adminSessions || {})) {
      if (/^[a-f0-9]{64}$/.test(id) && session && Number.isSafeInteger(session.expiresAt) && session.expiresAt > now) {
        adminSessions.set(id, { expiresAt: session.expiresAt });
      }
    }
    if (supportChatsChanged) void persist();
  } catch (err) {
    if (err.code === 'ENOENT') database = emptyDatabase();
    else throw new Error('Не удалось загрузить данные админ-панели: ' + err.message);
  }
}

function persist() {
  if (!database || !dataFile) return Promise.resolve(false);
  const snapshot = JSON.stringify({ ...database, adminSessions: Object.fromEntries(adminSessions) });
  const task = writeQueue.then(async () => {
    await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
    const temporary = dataFile + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    await fsp.writeFile(temporary, snapshot, { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(temporary, dataFile);
  });
  writeQueue = task.catch((err) => {
    console.error('[noxen] Не удалось сохранить данные админ-панели: ' + err.message);
  });
  return task.then(() => true, () => false);
}

function encryptPackagesToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', packageEncryptionSecret, iv);
  cipher.setAAD(Buffer.from('noxen-packages-token-v1'));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), authTag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}

function decryptPackagesToken(record) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', packageEncryptionSecret, Buffer.from(record.iv, 'base64'));
    decipher.setAAD(Buffer.from('noxen-packages-token-v1'));
    decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
    const token = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    if (!/^nst_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('invalid token');
    return token;
  } catch (err) {
    throw new Error('Не удалось восстановить токен интеграции Пакетов Noxen.');
  }
}

async function ensurePackagesToken() {
  if (packageTokenCreation) return packageTokenCreation;
  if (database.noxenPackages.tokenRecord) return decryptPackagesToken(database.noxenPackages.tokenRecord);
  packageTokenCreation = (async () => {
    const token = 'nst_' + crypto.randomBytes(32).toString('base64url');
    database.noxenPackages.tokenRecord = encryptPackagesToken(token);
    if (!await persist()) {
      database.noxenPackages.tokenRecord = null;
      throw new Error('Не удалось сохранить токен интеграции Пакетов Noxen.');
    }
    return token;
  })();
  try {
    return await packageTokenCreation;
  } finally {
    packageTokenCreation = null;
  }
}

async function ensurePackagesCode() {
  const token = await ensurePackagesToken();
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function clearPackagesCache() {
  packageCache.clear();
}

function retryAfterMilliseconds(value) {
  if (!value) return 30000;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(1000, date - Date.now()) : 30000;
}

async function setPackagesAccess(activated, accessDisabled) {
  const state = database.noxenPackages;
  if (state.activated === activated && state.accessDisabled === accessDisabled) return;
  state.activated = activated;
  state.accessDisabled = accessDisabled;
  await persist();
}

async function requestPackages(url, { force = false, cacheSeconds = 60, parseJson = true } = {}) {
  const now = Date.now();
  const cacheKey = url;
  const cached = packageCache.get(cacheKey);
  if (!force && cached && cached.expiresAt > now) return { status: 200, data: cached.data, cached: true };
  if (packageRetryAfter > now) {
    const error = new Error('Noxen временно ограничил запросы. Повторите позже.');
    error.code = 'rate_limited';
    error.retryAfterMs = packageRetryAfter - now;
    throw error;
  }

  const token = await ensurePackagesToken();
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new Error('Не удалось связаться с API Пакетов Noxen.');
  }

  if (response.status === 429) {
    packageRetryAfter = Date.now() + retryAfterMilliseconds(response.headers.get('retry-after'));
    const error = new Error('Noxen временно ограничил запросы. Повторите позже.');
    error.code = 'rate_limited';
    error.retryAfterMs = packageRetryAfter - Date.now();
    return { status: 429, error };
  }
  if (response.status === 401 || response.status === 403) {
    clearPackagesCache();
    const wasActivated = database.noxenPackages.activated;
    if (wasActivated) await setPackagesAccess(true, true);
    return { status: response.status, state: wasActivated ? 'disabled' : response.status === 401 ? 'pending' : 'disabled' };
  }
  if (!response.ok) throw new Error('API Пакетов Noxen ответил ошибкой ' + response.status + '.');

  let data = null;
  if (parseJson && response.status !== 204) {
    try { data = await response.json(); } catch (err) { throw new Error('API Пакетов Noxen вернул некорректный ответ.'); }
  }
  await setPackagesAccess(true, false);
  packageRetryAfter = 0;
  if (cacheSeconds > 0) packageCache.set(cacheKey, { expiresAt: Date.now() + Math.min(cacheSeconds, 60) * 1000, data });
  return { status: response.status, data, cached: false };
}

async function checkPackagesActivation({ force = false } = {}) {
  await ensurePackagesToken();
  const result = await requestPackages(PACKAGES_API + '?page=1&limit=1', { force, cacheSeconds: 30, parseJson: false });
  if (result.status === 200) return { state: 'active', httpStatus: result.status };
  if (result.status === 401 || result.status === 403) return { state: result.state, httpStatus: result.status };
  if (result.status === 429) throw result.error;
  return { state: 'active' };
}

async function listPackages({ page = 1, status = '', force = false } = {}) {
  const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const query = new URLSearchParams({ page: String(safePage), limit: '50' });
  if (typeof status === 'string' && status) query.set('status', status.slice(0, 80));
  const result = await requestPackages(PACKAGES_API + '?' + query.toString(), { force, cacheSeconds: 60 });
  if (result.status === 401 || result.status === 403) throw Object.assign(new Error(result.state === 'pending' ? 'Ожидает подтверждения' : 'Доступ отключён'), { code: result.state });
  if (result.status === 429) throw result.error;
  if (!result.data || !Array.isArray(result.data.items) || !Number.isSafeInteger(result.data.total) || result.data.total < 0) {
    throw new Error('API Пакетов Noxen вернул некорректный список.');
  }
  return { items: result.data.items, total: result.data.total, status: result.data.status };
}

async function findPackage(id, { force = false } = {}) {
  const safeId = typeof id === 'string' ? id.trim() : '';
  if (!/^pkg_[A-Za-z0-9_-]{1,120}$/.test(safeId)) throw new Error('Введите корректный ID пакета формата pkg_…');
  const query = new URLSearchParams({ id: safeId });
  const result = await requestPackages(PACKAGES_API + '?' + query.toString(), { force, cacheSeconds: 60 });
  if (result.status === 401 || result.status === 403) throw Object.assign(new Error(result.state === 'pending' ? 'Ожидает подтверждения' : 'Доступ отключён'), { code: result.state });
  if (result.status === 429) throw result.error;
  if (!result.data || !result.data.item || typeof result.data.item !== 'object' || Array.isArray(result.data.item)) {
    throw new Error('Пакет не найден или API Пакетов Noxen вернул некорректную карточку.');
  }
  return result.data.item;
}

function keyId(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function isKeyDisabled(keyIdValue) {
  return Boolean(database && /^[a-f0-9]{64}$/.test(keyIdValue) && database.disabledKeys[keyIdValue]);
}

function safeTokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const promptTokens = safeTokenCount(usage.prompt_tokens);
  const completionTokens = safeTokenCount(usage.completion_tokens);
  const reportedTotal = safeTokenCount(usage.total_tokens);
  if (promptTokens === null && completionTokens === null && reportedTotal === null) return null;
  const combined = promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null;
  const totalTokens = reportedTotal !== null ? reportedTotal : safeTokenCount(combined);
  return { promptTokens, completionTokens, totalTokens };
}

function redactSecrets(text) {
  return String(text || '')
    .replace(/\b(?:nx|sk|pk|api|key)-[A-Za-z0-9_-]{8,}\b/gi, '[ключ скрыт]')
    .slice(0, MAX_STORED_TEXT);
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => {
    if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
    if (part && (part.type === 'image_url' || part.image_url)) return '[изображение]';
    return '';
  }).filter(Boolean).join('\n');
}

function lastUserText(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && message.role === 'user') return redactSecrets(contentText(message.content));
  }
  return '';
}

function recordKey(key, remaining) {
  if (!database) return Promise.resolve('');
  const id = keyId(key);
  const now = Date.now();
  const existing = database.keys[id] || {
    id,
    maskedKey: String(key).slice(0, 3) + '…' + String(key).slice(-4),
    firstSeenAt: now,
    lastSeenAt: now,
    remainingUnits: null,
    remainingAt: 0,
  };
  existing.lastSeenAt = now;
  if (safeTokenCount(remaining) !== null) {
    existing.remainingUnits = remaining;
    existing.remainingAt = now;
  }
  database.keys[id] = existing;
  return persist().then(() => id);
}

async function beginTurn(key, chatId, model, messages) {
  const id = keyId(key);
  const now = Date.now();
  const validChatId = typeof chatId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(chatId)
    ? chatId
    : 'chat-' + crypto.randomBytes(8).toString('hex');
  const keyRecord = database.keys[id] || {
    id,
    maskedKey: String(key).slice(0, 3) + '…' + String(key).slice(-4),
    firstSeenAt: now,
    lastSeenAt: now,
    remainingUnits: null,
    remainingAt: 0,
  };
  keyRecord.lastSeenAt = now;
  database.keys[id] = keyRecord;

  const record = {
    id: crypto.randomBytes(12).toString('hex'),
    keyId: id,
    chatId: validChatId,
    model: String(model || '').slice(0, 160),
    createdAt: now,
    completedAt: 0,
    userMessage: lastUserText(Array.isArray(messages) ? messages : []),
    assistantMessage: '',
    status: 'running',
    usage: null,
  };
  database.requests.push(record);
  await persist();
  return { record, buffer: '', decoder: new TextDecoder('utf-8'), assistantText: '', usage: null, done: false };
}

function observeUsage(tracker, usage) {
  const normalized = normalizeUsage(usage);
  if (normalized) tracker.usage = normalized;
}

function parseSseEvent(tracker, raw) {
  const dataLines = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim());
  if (!dataLines.length) return;
  const text = dataLines.join('\n');
  if (!text) return;
  if (text === '[DONE]') {
    tracker.done = true;
    return;
  }
  let data;
  try { data = JSON.parse(text); } catch (err) { return; }
  if (data && data.usage) observeUsage(tracker, data.usage);
  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
  const delta = choice && (choice.delta || choice.message);
  if (delta && typeof delta.content === 'string') tracker.assistantText += delta.content;
}

function observeSseChunk(tracker, chunk) {
  tracker.buffer += tracker.decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
  let boundary = tracker.buffer.indexOf('\n\n');
  while (boundary !== -1) {
    parseSseEvent(tracker, tracker.buffer.slice(0, boundary));
    tracker.buffer = tracker.buffer.slice(boundary + 2);
    boundary = tracker.buffer.indexOf('\n\n');
  }
}

function observeJsonResponse(tracker, text) {
  try {
    const data = JSON.parse(text);
    if (data && data.usage) observeUsage(tracker, data.usage);
    const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
    const content = choice && choice.message && choice.message.content;
    if (typeof content === 'string') tracker.assistantText = content;
  } catch (err) {
    /* compatible upstream may return a non-JSON body */
  }
}

async function finishTurn(tracker, status) {
  if (!tracker || !database) return;
  tracker.buffer += tracker.decoder.decode().replace(/\r\n/g, '\n');
  if (tracker.buffer.trim()) parseSseEvent(tracker, tracker.buffer);
  tracker.record.assistantMessage = redactSecrets(tracker.assistantText);
  tracker.record.usage = tracker.usage;
  tracker.record.status = tracker.done ? 'completed' : status || 'completed';
  tracker.record.completedAt = Date.now();
  await persist();
}

function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || '').split(';');
  const entry = cookies.map((item) => item.trim()).find((item) => item.startsWith(name + '='));
  return entry ? entry.slice(name.length + 1) : '';
}

function adminCookieToken(id) {
  const signature = crypto.createHmac('sha256', adminPassword).update(id).digest('hex');
  return id + '.' + signature;
}

function adminSessionId(req) {
  if (!isAdminConfigured()) return '';
  const token = cookieValue(req, ADMIN_COOKIE);
  if (!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token)) return '';
  const [id, signature] = token.split('.');
  const expected = crypto.createHmac('sha256', adminPassword).update(id).digest();
  const supplied = Buffer.from(signature, 'hex');
  return crypto.timingSafeEqual(supplied, expected) ? id : '';
}

function secureRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.socket.encrypted) || forwarded === 'https';
}

function setAdminCookie(req, res, value, clear = false) {
  const parts = [ADMIN_COOKIE + '=' + (clear ? '' : value), 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secureRequest(req)) parts.push('Secure');
  parts.push('Max-Age=' + (clear ? 0 : Math.floor(ADMIN_TTL / 1000)));
  res.setHeader('Set-Cookie', parts.join('; '));
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('Слишком большой запрос');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return data && typeof data === 'object' ? data : {};
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const source = new URL(origin);
    if (source.protocol !== 'http:' && source.protocol !== 'https:') return false;
    const hosts = [
      String(req.headers.host || '').trim().toLowerCase(),
      String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase(),
    ].filter(Boolean);
    if (hosts.includes(source.host)) return true;
    return String(req.headers['sec-fetch-site'] || '').trim().toLowerCase() === 'same-origin';
  } catch (err) {
    return false;
  }
}

function adminSession(req) {
  const id = adminSessionId(req);
  if (!id) return null;
  const session = adminSessions.get(id);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) {
      adminSessions.delete(id);
      supportAdminPresence.delete(id);
      void persist();
    }
    return null;
  }
  return session;
}

function setSupportCookie(req, res, value) {
  const parts = ['noxen_support_sid=' + value, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=' + (365 * 24 * 60 * 60)];
  if (secureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function setSupportNotifier(notifier) {
  supportNotifier = typeof notifier === 'function' ? notifier : async () => {};
}

function setSupportUserNotifier(notifier) {
  supportUserNotifier = typeof notifier === 'function' ? notifier : async () => {};
}

function setSupportTelegramBotToken(token) {
  supportTelegramBotToken = typeof token === 'string' ? token.trim() : '';
}

function verifySupportTelegramInitData(initData) {
  if (!supportTelegramBotToken || typeof initData !== 'string' || !initData || initData.length > 16000) return null;
  const params = new URLSearchParams(initData);
  const entries = Array.from(params.entries());
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return null;
  const hash = params.get('hash') || '';
  if (!/^[a-f0-9]{64}$/i.test(hash)) return null;
  const authDate = Number(params.get('auth_date'));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(authDate) || authDate > now + 60 || now - authDate > 24 * 60 * 60) return null;
  const checkString = entries
    .filter(([key]) => key !== 'hash')
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => key + '=' + value)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(supportTelegramBotToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(checkString).digest();
  const supplied = Buffer.from(hash, 'hex');
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
  let user;
  try { user = JSON.parse(params.get('user') || ''); } catch (error) { return null; }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return null;
  return String(user.id);
}

function notifySupport(kind, chat, message = '') {
  if (supportStatusForUser(chat.id).online) return;
  const event = {
    kind,
    chatId: chat.id,
    ticketNumber: chat.ticketNumber,
    title: chat.title,
    message,
  };
  void Promise.resolve().then(() => {
    if (!supportStatusForUser(chat.id).online) return supportNotifier(event);
    return undefined;
  }).catch(() => {});
}

function notifySupportUser(chat, message = '') {
  if (!chat) return;
  const userId = database.supportTelegramLinks[chat.visitorHash] || chat.telegramUserId;
  if (!/^\d{1,16}$/.test(String(userId || '')) || supportVisitorIsActive(chat.visitorHash)) return;
  const event = {
    userId,
    ticketNumber: chat.ticketNumber,
    title: chat.title,
    message,
  };
  void Promise.resolve().then(() => {
    if (supportVisitorIsActive(chat.visitorHash)) return undefined;
    return supportUserNotifier(event);
  }).catch(() => {});
}

function supportAdminPresenceId(req, previewAccess) {
  const sessionId = adminSessionId(req);
  if (sessionId) return sessionId;
  if (!previewAccess) return '';
  const fingerprint = [req.headers.host || '', req.socket.remoteAddress || '', req.headers['user-agent'] || ''].join('\n');
  return 'preview_' + crypto.createHash('sha256').update(fingerprint).digest('hex');
}

function supportStatusForUser(chatId) {
  const now = Date.now();
  const admins = [];
  for (const [id, presence] of supportAdminPresence) {
    if (!presence || now - presence.lastSeenAt > SUPPORT_ONLINE_WINDOW) {
      supportAdminPresence.delete(id);
      continue;
    }
    admins.push(presence);
  }
  for (const [id, expiresAt] of supportVisitorTyping) {
    if (expiresAt <= now) supportVisitorTyping.delete(id);
  }
  return {
    online: admins.length > 0,
    typing: admins.some((presence) => presence.typingChatId === chatId && presence.typingUntil > now),
  };
}

function supportVisitorIsActive(visitorHash) {
  const now = Date.now();
  for (const [hash, expiresAt] of supportVisitorActiveUntil) {
    if (expiresAt <= now) {
      supportVisitorActiveUntil.delete(hash);
      supportVisitorActive.delete(hash);
    }
  }
  return supportVisitorActive.has(visitorHash);
}

function setSupportVisitorActive(visitorHash, active, now = Date.now()) {
  if (active) {
    supportVisitorActive.add(visitorHash);
    supportVisitorActiveUntil.set(visitorHash, now + SUPPORT_ONLINE_WINDOW);
  } else {
    supportVisitorActive.delete(visitorHash);
    supportVisitorActiveUntil.delete(visitorHash);
    for (const [chatId, expiresAt] of supportVisitorTyping) {
      const chat = database && database.supportChats[chatId];
      if (!chat || chat.visitorHash === visitorHash) supportVisitorTyping.delete(chatId);
    }
  }
}

function visitorStatusForAdmin(chat) {
  const now = Date.now();
  const lastSeenAt = Number.isSafeInteger(chat.lastVisitorSeenAt) ? chat.lastVisitorSeenAt : 0;
  const typingUntil = supportVisitorTyping.get(chat.id) || 0;
  if (typingUntil <= now) supportVisitorTyping.delete(chat.id);
  const online = supportVisitorIsActive(chat.visitorHash) && lastSeenAt > 0 && now - lastSeenAt <= SUPPORT_ONLINE_WINDOW;
  return { online, typing: online && typingUntil > now, lastSeenAt };
}

function touchSupportVisitor(chat, typing) {
  const now = Date.now();
  chat.lastVisitorSeenAt = now;
  setSupportVisitorActive(chat.visitorHash, true, now);
  if (typing === true) supportVisitorTyping.set(chat.id, now + SUPPORT_TYPING_WINDOW);
  else if (typing === false) supportVisitorTyping.delete(chat.id);
  for (const [chatId, expiresAt] of supportVisitorTyping) {
    if (expiresAt <= now) supportVisitorTyping.delete(chatId);
  }
  const lastSavedAt = supportVisitorPresenceSavedAt.get(chat.id) || 0;
  if (now - lastSavedAt >= SUPPORT_PRESENCE_SAVE_INTERVAL) {
    supportVisitorPresenceSavedAt.set(chat.id, now);
    void persist();
  }
}

function validSupportAttachmentMetadata(attachment) {
  return Boolean(attachment && typeof attachment === 'object' && !Array.isArray(attachment)
    && typeof attachment.id === 'string' && /^att_[a-f0-9]{32}$/.test(attachment.id)
    && typeof attachment.name === 'string' && attachment.name.length > 0 && attachment.name.length <= 180
    && SUPPORT_ATTACHMENT_TYPES.has(attachment.mime)
    && Number.isSafeInteger(attachment.size) && attachment.size > 0 && attachment.size <= SUPPORT_UPLOAD_MAX_BYTES);
}

function validPendingSupportAttachment(attachment) {
  return validSupportAttachmentMetadata(attachment) && /^(user|support)$/.test(attachment.sender)
    && Number.isSafeInteger(attachment.createdAt);
}

function publicSupportAttachment(attachment) {
  return { id: attachment.id, name: attachment.name, mime: attachment.mime, size: attachment.size, url: '/api/support/attachments/' + attachment.id };
}

function supportChatPayload(chat, pendingSender = '') {
  return {
    chatId: chat.id,
    ticketNumber: chat.ticketNumber,
    title: chat.title,
    createdAt: chat.createdAt,
    lastActivityAt: chat.lastActivityAt,
    closedAt: chat.closedAt || null,
    messages: chat.messages.map((message) => ({
      id: message.id,
      sender: message.sender,
      text: message.text,
      createdAt: message.createdAt,
      editedAt: message.editedAt || null,
      attachments: (message.attachments || []).map(publicSupportAttachment),
    })),
    pendingAttachments: pendingSender
      ? (chat.pendingAttachments || []).filter((attachment) => attachment.sender === pendingSender).map(publicSupportAttachment)
      : [],
  };
}

function supportMessageTimestamp(message) {
  return Math.max(message.createdAt, Number.isSafeInteger(message.editedAt) ? message.editedAt : 0);
}

function summarizeSupportChat(chat) {
  const lastMessage = chat.messages[chat.messages.length - 1] || null;
  const attachmentNames = lastMessage ? (lastMessage.attachments || []).map((attachment) => attachment.name) : [];
  return {
    chatId: chat.id,
    ticketNumber: chat.ticketNumber,
    title: chat.title,
    createdAt: chat.createdAt,
    lastActivityAt: chat.lastActivityAt,
    closedAt: chat.closedAt || null,
    messageCount: chat.messages.length,
    unreadCount: chat.messages.filter((message) => message.sender === 'user' && supportMessageTimestamp(message) > chat.lastAdminReadAt).length,
    searchText: chat.messages.map((message) => [message.text, ...(message.attachments || []).map((attachment) => attachment.name)].join(' ')).join(' ').slice(-12000),
    lastMessage: lastMessage ? {
      sender: lastMessage.sender,
      text: lastMessage.text.slice(0, 180),
      attachments: attachmentNames,
      createdAt: lastMessage.createdAt,
    } : null,
  };
}

function supportVisitorHash(req, res) {
  let visitorToken = cookieValue(req, 'noxen_support_sid');
  if (!/^[a-f0-9]{64}$/.test(visitorToken)) {
    visitorToken = crypto.randomBytes(32).toString('hex');
    setSupportCookie(req, res, visitorToken);
  }
  return crypto.createHash('sha256').update(visitorToken).digest('hex');
}

function latestSupportChat(visitorHash) {
  return Object.values(database.supportChats)
    .filter((chat) => chat.visitorHash === visitorHash)
    .sort((a, b) => b.createdAt - a.createdAt || b.ticketNumber - a.ticketNumber)[0] || null;
}

function activeSupportChat(visitorHash) {
  const chat = latestSupportChat(visitorHash);
  return chat && !chat.closedAt ? chat : null;
}

function createSupportChat(visitorHash, now = Date.now()) {
  const ticketNumber = database.supportNextTicket;
  const chat = {
    id: 'support_' + crypto.randomBytes(12).toString('hex'),
    ticketNumber,
    title: 'Ticket#' + ticketNumber,
    visitorHash,
    createdAt: now,
    lastActivityAt: now,
    lastAdminReadAt: 0,
    lastUserReadAt: now,
    lastVisitorSeenAt: now,
    messages: [],
    pendingAttachments: [],
  };
  const telegramUserId = database.supportTelegramLinks[visitorHash];
  if (telegramUserId) chat.telegramUserId = telegramUserId;
  return chat;
}

function emptySupportChat(visitorHash, now = Date.now()) {
  return {
    id: '',
    ticketNumber: null,
    title: '',
    visitorHash,
    createdAt: now,
    lastActivityAt: now,
    lastAdminReadAt: 0,
    lastUserReadAt: now,
    lastVisitorSeenAt: now,
    messages: [],
    pendingAttachments: [],
  };
}

async function ensureSupportChat(req, res) {
  const visitorHash = supportVisitorHash(req, res);
  setSupportVisitorActive(visitorHash, true);
  const latest = latestSupportChat(visitorHash);
  const chat = latest && !latest.closedAt ? latest : null;
  if (!chat) return { chat: emptySupportChat(visitorHash), closed: Boolean(latest && latest.closedAt), created: false };
  touchSupportVisitor(chat);
  const latestSupportReply = chat.messages.reduce((latestReply, message) => message.sender === 'support' ? Math.max(latestReply, supportMessageTimestamp(message)) : latestReply, 0);
  if (latestSupportReply > chat.lastUserReadAt) {
    chat.lastUserReadAt = Date.now();
    if (!await persist()) return { error: 'Не удалось обновить чат поддержки.' };
  }
  return { chat, closed: false, created: false };
}

function supportRateLimit(visitorHash) {
  const now = Date.now();
  for (const [key, value] of supportRateLimits) {
    if (value.resetAt <= now) supportRateLimits.delete(key);
  }
  let limit = supportRateLimits.get(visitorHash);
  if (!limit || limit.resetAt <= now) {
    limit = { count: 0, resetAt: now + 60000 };
    supportRateLimits.set(visitorHash, limit);
  }
  if (limit.count >= 20) return Math.max(1000, limit.resetAt - now);
  limit.count += 1;
  return 0;
}

function readSupportAttachmentIds(body) {
  const raw = body.attachments === undefined ? [] : body.attachments;
  if (!Array.isArray(raw) || raw.length > 4) return { error: 'Можно прикрепить не больше 4 файлов к сообщению.' };
  const ids = raw.map((item) => typeof item === 'string' ? item : '');
  if (ids.some((id) => !/^att_[a-f0-9]{32}$/.test(id)) || new Set(ids).size !== ids.length) {
    return { error: 'Некорректный список вложений.' };
  }
  return { ids };
}

function pendingSupportAttachments(chat, sender, ids) {
  const selected = (chat.pendingAttachments || []).filter((attachment) => attachment.sender === sender && ids.includes(attachment.id));
  if (selected.length !== ids.length) return { error: 'Вложение не найдено или уже отправлено. Выберите файл повторно.' };
  return { selected };
}

function safeSupportFileName(req, mime) {
  let name = String(req.headers['x-support-file-name'] || '');
  try { name = decodeURIComponent(name); } catch (err) { name = ''; }
  name = path.basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180);
  if (name) return name;
  const extension = mime.startsWith('image/') ? 'jpg' : mime === 'video/quicktime' ? 'mov' : mime === 'video/webm' ? 'webm' : 'mp4';
  return (mime.startsWith('image/') ? 'image.' : 'video.') + extension;
}

function supportFileSignatureMatches(buffer, mime) {
  if (mime === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === 'image/png') return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/gif') return buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6));
  if (mime === 'image/webp') return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (mime === 'video/mp4' || mime === 'video/quicktime') return buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp';
  if (mime === 'video/webm') return buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}

async function readSupportUpload(req) {
  const mime = String(req.headers['x-support-file-type'] || req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!SUPPORT_ATTACHMENT_TYPES.has(mime)) throw Object.assign(new Error('Поддерживаются изображения JPG, PNG, GIF, WebP и видео MP4, MOV, WebM.'), { status: 415 });
  const declaredLength = Number(req.headers['content-length'] || 0);
  if (declaredLength > SUPPORT_UPLOAD_MAX_BYTES) throw Object.assign(new Error('Размер файла не должен превышать 15 МБ.'), { status: 413 });
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > SUPPORT_UPLOAD_MAX_BYTES) throw Object.assign(new Error('Размер файла не должен превышать 15 МБ.'), { status: 413 });
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  if (!buffer.length) throw Object.assign(new Error('Выбран пустой файл.'), { status: 400 });
  if (!supportFileSignatureMatches(buffer, mime)) throw Object.assign(new Error('Формат файла не совпадает с его содержимым.'), { status: 415 });
  return { buffer, mime };
}

async function storeSupportAttachment(req, chat, sender) {
  const pending = chat.pendingAttachments || [];
  if (pending.filter((attachment) => attachment.sender === sender).length >= 4) {
    return { error: 'К обращению можно прикрепить не больше 4 неподтверждённых файлов.' , status: 400 };
  }
  let upload;
  try { upload = await readSupportUpload(req); } catch (error) { return { error: error.message, status: error.status || 400 }; }
  const attachment = {
    id: 'att_' + crypto.randomBytes(16).toString('hex'),
    name: safeSupportFileName(req, upload.mime),
    mime: upload.mime,
    size: upload.buffer.length,
    sender,
    createdAt: Date.now(),
  };
  try {
    await fsp.writeFile(path.join(supportAttachmentDir, attachment.id + '.bin'), upload.buffer, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    return { error: 'Не удалось сохранить файл. Попробуйте ещё раз.', status: 500 };
  }
  chat.pendingAttachments = pending.concat(attachment);
  if (!await persist()) {
    chat.pendingAttachments = pending;
    await fsp.unlink(path.join(supportAttachmentDir, attachment.id + '.bin')).catch(() => {});
    return { error: 'Не удалось сохранить файл. Попробуйте ещё раз.', status: 500 };
  }
  return { attachment: publicSupportAttachment(attachment) };
}

function supportAttachmentInChat(chat, id) {
  for (const message of chat.messages) {
    const attachment = (message.attachments || []).find((item) => item.id === id);
    if (attachment) return attachment;
  }
  return (chat.pendingAttachments || []).find((attachment) => attachment.id === id) || null;
}

async function serveSupportAttachment(req, res, id) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: { message: 'Нужен GET' } });
  let chat = null;
  if (adminSession(req)) {
    chat = Object.values(database.supportChats).find((item) => supportAttachmentInChat(item, id));
  } else {
    const visitorToken = cookieValue(req, 'noxen_support_sid');
    if (/^[a-f0-9]{64}$/.test(visitorToken)) {
      const visitorHash = crypto.createHash('sha256').update(visitorToken).digest('hex');
      const activeChat = activeSupportChat(visitorHash);
      if (activeChat && supportAttachmentInChat(activeChat, id)) chat = activeChat;
    }
  }
  const attachment = chat && supportAttachmentInChat(chat, id);
  if (!attachment) return sendJson(res, 404, { error: { message: 'Вложение не найдено.' } });
  let stat;
  try { stat = await fsp.stat(path.join(supportAttachmentDir, id + '.bin')); } catch (error) { return sendJson(res, 404, { error: { message: 'Файл больше недоступен.' } }); }
  const headers = {
    'Content-Type': attachment.mime,
    'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(attachment.name),
    'Content-Length': stat.size,
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  };
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = String(req.headers.range || '');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size });
      return res.end();
    }
    if (match[1]) start = Number(match[1]);
    if (match[2]) end = Number(match[2]);
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      start = Math.max(0, stat.size - suffixLength);
      end = stat.size - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size });
      return res.end();
    }
    end = Math.min(end, stat.size - 1);
    status = 206;
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + stat.size;
    headers['Content-Length'] = end - start + 1;
  }
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(path.join(supportAttachmentDir, id + '.bin'), { start, end });
  res.on('close', () => stream.destroy());
  stream.on('error', () => { if (!res.destroyed) res.destroy(); });
  stream.pipe(res);
}

async function ensureStoredSupportChat(visitorHash) {
  let chat = activeSupportChat(visitorHash);
  if (!chat) {
    chat = createSupportChat(visitorHash);
    database.supportChats[chat.id] = chat;
    database.supportNextTicket += 1;
    if (!await persist()) {
      delete database.supportChats[chat.id];
      database.supportNextTicket = chat.ticketNumber;
      return { error: 'Не удалось создать обращение поддержки.' };
    }
  }
  touchSupportVisitor(chat);
  return { chat, visitorHash };
}

async function handleSupport(req, res, pathname) {
  const attachmentMatch = /^\/api\/support\/attachments\/(att_[a-f0-9]{32})$/.exec(pathname);
  if (attachmentMatch) return serveSupportAttachment(req, res, attachmentMatch[1]);

  if (pathname === '/api/support/chat') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: { message: 'Нужен GET' } });
    const result = await ensureSupportChat(req, res);
    if (result.error) return sendJson(res, 500, { error: { message: result.error } });
    return sendJson(res, 200, {
      created: result.created,
      closed: Boolean(result.closed),
      chat: supportChatPayload(result.chat, 'user'),
      support: supportStatusForUser(result.chat.id),
    });
  }

  if (pathname === '/api/support/telegram-link') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    if (!supportTelegramBotToken) return sendJson(res, 503, { error: { message: 'Уведомления Telegram сейчас недоступны.' } });
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const telegramUserId = verifySupportTelegramInitData(body.initData);
    if (!telegramUserId) return sendJson(res, 401, { error: { message: 'Не удалось подтвердить пользователя Telegram.' } });
    const visitorHash = supportVisitorHash(req, res);
    const linkedUserId = database.supportTelegramLinks[visitorHash];
    const chat = activeSupportChat(visitorHash);
    if ((linkedUserId && linkedUserId !== telegramUserId)
      || (chat && chat.telegramUserId && chat.telegramUserId !== telegramUserId)) {
      return sendJson(res, 409, { error: { message: 'Этот чат уже связан с другим аккаунтом Telegram.' } });
    }
    const previousLinkedUserId = linkedUserId;
    const previousChatUserId = chat && chat.telegramUserId;
    database.supportTelegramLinks[visitorHash] = telegramUserId;
    if (chat) chat.telegramUserId = telegramUserId;
    if (!await persist()) {
      if (previousLinkedUserId === undefined) delete database.supportTelegramLinks[visitorHash];
      else database.supportTelegramLinks[visitorHash] = previousLinkedUserId;
      if (chat) {
        if (previousChatUserId === undefined) delete chat.telegramUserId;
        else chat.telegramUserId = previousChatUserId;
      }
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить связь с Telegram.' } });
    }
    return sendJson(res, 200, { linked: true, ticketNumber: chat ? chat.ticketNumber : null });
  }

  if (pathname === '/api/support/presence') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    if (typeof body.typing !== 'boolean' || (body.active !== undefined && typeof body.active !== 'boolean')) {
      return sendJson(res, 400, { error: { message: 'Некорректный статус присутствия.' } });
    }
    const visitorToken = cookieValue(req, 'noxen_support_sid');
    if (!/^[a-f0-9]{64}$/.test(visitorToken)) return sendJson(res, 401, { error: { message: 'Чат не найден. Откройте поддержку ещё раз.' } });
    const visitorHash = crypto.createHash('sha256').update(visitorToken).digest('hex');
    const active = body.active !== false;
    setSupportVisitorActive(visitorHash, active);
    const chat = activeSupportChat(visitorHash);
    if (!chat) return sendJson(res, 200, { support: supportStatusForUser('') });
    if (active) touchSupportVisitor(chat, body.typing);
    return sendJson(res, 200, { support: supportStatusForUser(chat.id) });
  }

  if (pathname === '/api/support/upload') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    const visitorHash = supportVisitorHash(req, res);
    const retryAfterMs = supportRateLimit(visitorHash);
    if (retryAfterMs) return sendJson(res, 429, { error: { message: 'Слишком много запросов. Подождите немного.' }, retryAfterMs });
    const result = await ensureStoredSupportChat(visitorHash);
    if (result.error) return sendJson(res, 500, { error: { message: result.error } });
    const stored = await storeSupportAttachment(req, result.chat, 'user');
    if (stored.error) return sendJson(res, stored.status || 400, { error: { message: stored.error } });
    return sendJson(res, 200, { attachment: stored.attachment, chatId: result.chat.id, ticketNumber: result.chat.ticketNumber });
  }

  if (pathname === '/api/support/messages') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    const parsedIds = readSupportAttachmentIds(body);
    if (parsedIds.error) return sendJson(res, 400, { error: { message: parsedIds.error } });
    if ((!text && !parsedIds.ids.length) || text.length > 5000) {
      return sendJson(res, 400, { error: { message: 'Добавьте текст или фото/видео. Текст сообщения — не длиннее 5000 символов.' } });
    }
    const visitorHash = supportVisitorHash(req, res);
    let chat = activeSupportChat(visitorHash);
    const retryAfterMs = supportRateLimit(visitorHash);
    if (retryAfterMs) return sendJson(res, 429, { error: { message: 'Слишком много сообщений. Подождите немного.' }, retryAfterMs });
    const now = Date.now();
    const createdChat = !chat;
    if (createdChat) {
      chat = createSupportChat(visitorHash, now);
      database.supportNextTicket += 1;
      database.supportChats[chat.id] = chat;
    }
    const selectedResult = pendingSupportAttachments(chat, 'user', parsedIds.ids);
    if (selectedResult.error) {
      if (createdChat) {
        delete database.supportChats[chat.id];
        database.supportNextTicket = chat.ticketNumber;
      }
      return sendJson(res, 400, { error: { message: selectedResult.error } });
    }
    const selectedIds = new Set(parsedIds.ids);
    const previousPending = (chat.pendingAttachments || []).slice();
    const previousLastActivityAt = chat.lastActivityAt;
    const previousLastVisitorSeenAt = chat.lastVisitorSeenAt;
    const firstMessage = chat.messages.length === 0;
    const message = {
      id: crypto.randomBytes(12).toString('hex'),
      sender: 'user',
      text,
      createdAt: now,
      attachments: selectedResult.selected.map(({ id, name, mime, size }) => ({ id, name, mime, size })),
    };
    chat.pendingAttachments = previousPending.filter((attachment) => !selectedIds.has(attachment.id));
    chat.messages.push(message);
    chat.lastActivityAt = now;
    chat.lastVisitorSeenAt = now;
    if (!await persist()) {
      if (createdChat) {
        delete database.supportChats[chat.id];
        database.supportNextTicket = chat.ticketNumber;
      } else {
        chat.messages.pop();
        chat.pendingAttachments = previousPending;
        chat.lastActivityAt = previousLastActivityAt;
        chat.lastVisitorSeenAt = previousLastVisitorSeenAt;
      }
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить сообщение. Попробуйте ещё раз.' } });
    }
    supportVisitorPresenceSavedAt.set(chat.id, now);
    touchSupportVisitor(chat, false);
    const notificationText = text || 'Фото/видео: ' + message.attachments.map((attachment) => attachment.name).join(', ');
    notifySupport(firstMessage ? 'opened' : 'message', chat, notificationText);
    return sendJson(res, 200, { chat: supportChatPayload(chat, 'user'), support: supportStatusForUser(chat.id) });
  }

  if (pathname === '/api/support/edit') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    if (!/^[a-f0-9]{24}$/.test(messageId) || text.length > 5000) {
      return sendJson(res, 400, { error: { message: 'Некорректное сообщение.' } });
    }
    const visitorHash = supportVisitorHash(req, res);
    const chat = activeSupportChat(visitorHash);
    if (!chat) return sendJson(res, 404, { error: { message: 'Активное обращение поддержки не найдено.' } });
    const message = chat.messages.find((item) => item.id === messageId && item.sender === 'user');
    if (!message) return sendJson(res, 404, { error: { message: 'Сообщение не найдено.' } });
    if (!text && !(message.attachments || []).length) {
      return sendJson(res, 400, { error: { message: 'Сообщение не может быть пустым.' } });
    }
    const retryAfterMs = supportRateLimit(visitorHash);
    if (retryAfterMs) return sendJson(res, 429, { error: { message: 'Слишком много запросов. Подождите немного.' }, retryAfterMs });
    const previousText = message.text;
    const previousEditedAt = message.editedAt;
    const previousActivityAt = chat.lastActivityAt;
    const previousSeenAt = chat.lastVisitorSeenAt;
    const now = Math.max(Date.now(), message.createdAt, (message.editedAt || 0) + 1);
    message.text = text;
    message.editedAt = now;
    chat.lastActivityAt = Math.max(chat.lastActivityAt, now);
    chat.lastVisitorSeenAt = now;
    if (!await persist()) {
      message.text = previousText;
      if (previousEditedAt === undefined) delete message.editedAt;
      else message.editedAt = previousEditedAt;
      chat.lastActivityAt = previousActivityAt;
      chat.lastVisitorSeenAt = previousSeenAt;
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить изменения сообщения.' } });
    }
    const notificationText = text || 'Фото/видео: ' + (message.attachments || []).map((attachment) => attachment.name).join(', ');
    notifySupport('message', chat, 'Изменено сообщение: ' + notificationText);
    return sendJson(res, 200, { chat: supportChatPayload(chat, 'user'), support: supportStatusForUser(chat.id) });
  }

  return sendJson(res, 404, { error: { message: 'Неизвестный маршрут поддержки' } });
}

function passwordMatches(candidate) {
  const expected = Buffer.from(adminPassword);
  const supplied = Buffer.from(String(candidate || ''));
  return expected.length > 0 && expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

function loginRateLimited(req) {
  const ip = String(req.socket.remoteAddress || 'unknown');
  const now = Date.now();
  let entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + LOGIN_WINDOW };
    loginAttempts.set(ip, entry);
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) return true;
  entry.count += 1;
  return false;
}

function aggregates(activeKeyIds) {
  const active = new Set(activeKeyIds || []);
  let totalTokens = 0;
  let tokenizedRequests = 0;
  const chats = new Set();

  for (const request of database.requests) {
    chats.add(request.keyId + ':' + request.chatId);
    if (request.usage && request.usage.totalTokens !== null) {
      totalTokens += request.usage.totalTokens;
      tokenizedRequests += 1;
    }
  }

  const keyIds = Object.keys(database.keys);
  return {
    totals: {
      keys: keyIds.length,
      activeKeys: keyIds.filter((id) => active.has(id)).length,
      requests: database.requests.length,
      chats: chats.size,
      confirmedTokens: tokenizedRequests ? totalTokens : null,
      tokenizedRequests,
    },
  };
}

function publicHistoryRecord(record) {
  return {
    id: record.id,
    fingerprint: record.keyId.slice(0, 12),
    chatId: record.chatId,
    model: record.model,
    createdAt: record.createdAt,
    completedAt: record.completedAt,
    userMessage: record.userMessage,
    assistantMessage: record.assistantMessage,
    status: record.status === 'running' && Date.now() - record.createdAt > STALE_TURN_MS
      ? 'incomplete'
      : record.status,
    usage: record.usage,
  };
}

function summarizeKey(keyIdValue, activeKeyIds) {
  const key = database.keys[keyIdValue];
  if (!key) return null;

  let requests = 0;
  let tokenizedRequests = 0;
  let totalTokens = 0;
  const models = new Set();
  for (const request of database.requests) {
    if (request.keyId !== keyIdValue) continue;
    requests += 1;
    if (request.model) models.add(request.model);
    if (request.usage && request.usage.totalTokens !== null) {
      tokenizedRequests += 1;
      totalTokens += request.usage.totalTokens;
    }
  }

  return {
    fingerprint: key.id.slice(0, 12),
    maskedKey: key.maskedKey,
    firstSeenAt: key.firstSeenAt,
    lastSeenAt: key.lastSeenAt,
    remainingUnits: key.remainingUnits,
    remainingAt: key.remainingAt,
    active: new Set(activeKeyIds || []).has(key.id),
    disabled: isKeyDisabled(keyIdValue),
    requests,
    confirmedTokens: tokenizedRequests ? totalTokens : null,
    tokenizedRequests,
    models: Array.from(models),
  };
}

function summarizeChats(keyIdValue) {
  const chats = new Map();
  for (const request of database.requests) {
    if (request.keyId !== keyIdValue) continue;
    let chat = chats.get(request.chatId);
    if (!chat) {
      chat = {
        chatId: request.chatId,
        title: '',
        requests: 0,
        firstActivityAt: request.createdAt,
        lastActivityAt: 0,
        lastRequestAt: 0,
        lastStatus: '',
        models: new Set(),
        confirmedTokens: 0,
        tokenizedRequests: 0,
      };
      chats.set(request.chatId, chat);
    }
    chat.requests += 1;
    chat.firstActivityAt = Math.min(chat.firstActivityAt, request.createdAt);
    chat.lastActivityAt = Math.max(chat.lastActivityAt, request.completedAt || request.createdAt);
    if (request.model) chat.models.add(request.model);
    if (request.createdAt >= chat.lastRequestAt) {
      chat.lastRequestAt = request.createdAt;
      chat.lastStatus = request.status === 'running' && Date.now() - request.createdAt > STALE_TURN_MS
        ? 'incomplete'
        : request.status;
    }
    if (!chat.title && request.userMessage) chat.title = request.userMessage.slice(0, 120);
    if (request.usage && request.usage.totalTokens !== null) {
      chat.confirmedTokens += request.usage.totalTokens;
      chat.tokenizedRequests += 1;
    }
  }
  return Array.from(chats.values())
    .map((chat) => ({
      ...chat,
      models: Array.from(chat.models),
      confirmedTokens: chat.tokenizedRequests ? chat.confirmedTokens : null,
    }))
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

async function handle(req, res, pathname, activeKeyIds = [], revokeUserKey = null) {
  if (pathname === '/api/admin/session') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: { message: 'Нужен GET' } });
    const supportAuthRequired = new URL(req.url, 'http://localhost').searchParams.get('scope') === 'support';
    const previewAccess = previewAdminAccess(req) && !supportAuthRequired;
    return sendJson(res, 200, {
      configured: Boolean(previewAccess || isAdminConfigured()),
      authenticated: Boolean(previewAccess || (isAdminConfigured() && adminSession(req))),
      previewAccess,
    });
  }

  if (pathname === '/api/admin/login') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    const supportAuthRequired = new URL(req.url, 'http://localhost').searchParams.get('scope') === 'support';
    if (previewAdminAccess(req) && !supportAuthRequired) return sendJson(res, 200, { authenticated: true, previewAccess: true });
    if (!isAdminConfigured()) return sendJson(res, 503, { error: { message: 'Задайте ADMIN_PASSWORD длиной не менее 16 символов на сервере VPS.' } });
    if (loginRateLimited(req)) return sendJson(res, 429, { error: { message: 'Слишком много попыток. Попробуйте через 15 минут.' } });
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    if (!passwordMatches(body.password)) return sendJson(res, 401, { error: { message: 'Неверный пароль администратора.' } });

    const now = Date.now();
    for (const [sessionId, session] of adminSessions) {
      if (session.expiresAt <= now) {
        adminSessions.delete(sessionId);
        supportAdminPresence.delete(sessionId);
      }
    }
    const id = crypto.randomBytes(32).toString('hex');
    adminSessions.set(id, { expiresAt: now + ADMIN_TTL });
    if (!(await persist())) {
      adminSessions.delete(id);
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить сессию. Попробуйте ещё раз.' } });
    }
    loginAttempts.delete(String(req.socket.remoteAddress || 'unknown'));
    setAdminCookie(req, res, adminCookieToken(id));
    return sendJson(res, 200, { authenticated: true });
  }

  if (pathname === '/api/admin/logout') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'Нужен POST' } });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
    const id = adminSessionId(req);
    if (id) {
      adminSessions.delete(id);
      supportAdminPresence.delete(id);
      await persist();
    }
    setAdminCookie(req, res, '', true);
    return sendJson(res, 200, { authenticated: false });
  }

  const getRoutes = ['/api/admin/dashboard', '/api/admin/packages/code', '/api/admin/support/list'];
  const postRoutes = [
    '/api/admin/key-search', '/api/admin/chat-history', '/api/admin/key-status',
    '/api/admin/packages/check', '/api/admin/packages/list', '/api/admin/packages/item',
    '/api/admin/support/chat', '/api/admin/support/reply', '/api/admin/support/edit', '/api/admin/support/rename', '/api/admin/support/close', '/api/admin/support/presence', '/api/admin/support/upload',
  ];
  if (!getRoutes.includes(pathname) && !postRoutes.includes(pathname)) {
    return sendJson(res, 404, { error: { message: 'Неизвестный маршрут админ-панели' } });
  }
  const expectedMethod = postRoutes.includes(pathname) ? 'POST' : 'GET';
  if (req.method !== expectedMethod) return sendJson(res, 405, { error: { message: 'Неподдерживаемый метод' } });
  if (expectedMethod === 'POST' && !sameOrigin(req)) return sendJson(res, 403, { error: { message: 'Недопустимый источник запроса' } });
  const supportAuthRequired = pathname.startsWith('/api/admin/support/') && pathname !== '/api/admin/support/presence';
  const previewAccess = previewAdminAccess(req) && !supportAuthRequired;
  if (!isAdminConfigured() && !previewAccess) return sendJson(res, 503, { error: { message: 'Для чатов поддержки задайте ADMIN_PASSWORD длиной не менее 16 символов.' } });
  if (!previewAccess && !adminSession(req)) return sendJson(res, 401, { error: { message: 'Войдите в админ-панель.' } });

  const packageFailure = (error) => {
    if (error && (error.code === 'pending' || error.code === 'disabled')) {
      return sendJson(res, 200, { state: error.code });
    }
    if (error && error.code === 'rate_limited') {
      return sendJson(res, 429, { error: { message: error.message }, retryAfterMs: error.retryAfterMs || 30000 });
    }
    return sendJson(res, 502, { error: { message: error && error.message || 'Не удалось получить данные пакетов Noxen.' } });
  };

  if (pathname === '/api/admin/support/presence') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    if (typeof body.chatId !== 'string' || typeof body.typing !== 'boolean'
      || (body.active !== undefined && typeof body.active !== 'boolean')) {
      return sendJson(res, 400, { error: { message: 'Некорректный статус присутствия.' } });
    }
    const chatId = body.chatId;
    if (body.typing && !chatId) return sendJson(res, 400, { error: { message: 'Выберите чат для статуса печати.' } });
    if (chatId && (!/^support_[a-f0-9]{24}$/.test(chatId) || !database.supportChats[chatId])) {
      return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    }
    const presenceId = supportAdminPresenceId(req, previewAccess);
    if (!presenceId) return sendJson(res, 401, { error: { message: 'Войдите в админ-панель.' } });
    if (body.active === false) {
      supportAdminPresence.delete(presenceId);
      return sendJson(res, 200, { ok: true });
    }
    const now = Date.now();
    supportAdminPresence.set(presenceId, {
      lastSeenAt: now,
      typingChatId: body.typing ? chatId : '',
      typingUntil: body.typing ? now + SUPPORT_TYPING_WINDOW : 0,
    });
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/admin/support/upload') {
    const chatId = String(req.headers['x-support-chat-id'] || '');
    const chat = database.supportChats[chatId];
    if (!/^support_[a-f0-9]{24}$/.test(chatId) || !chat) return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    if (chat.closedAt) return sendJson(res, 409, { error: { message: 'Обращение закрыто.' } });
    const stored = await storeSupportAttachment(req, chat, 'support');
    if (stored.error) return sendJson(res, stored.status || 400, { error: { message: stored.error } });
    return sendJson(res, 200, { attachment: stored.attachment, chatId: chat.id });
  }

  if (pathname === '/api/admin/support/list') {
    const chats = Object.values(database.supportChats)
      .filter((chat) => chat.messages.length > 0)
      .map(summarizeSupportChat)
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return sendJson(res, 200, { chats });
  }

  if (pathname === '/api/admin/support/chat') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const chat = database.supportChats[chatId];
    if (!/^support_[a-f0-9]{24}$/.test(chatId) || !chat) return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    const hasUnread = chat.messages.some((message) => message.sender === 'user' && supportMessageTimestamp(message) > chat.lastAdminReadAt);
    if (hasUnread) {
      chat.lastAdminReadAt = Date.now();
      if (!await persist()) return sendJson(res, 500, { error: { message: 'Не удалось сохранить статус чата.' } });
    }
    return sendJson(res, 200, { chat: supportChatPayload(chat, 'support'), visitor: visitorStatusForAdmin(chat) });
  }

  if (pathname === '/api/admin/support/close') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const chat = database.supportChats[chatId];
    if (!/^support_[a-f0-9]{24}$/.test(chatId) || !chat) return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    if (chat.closedAt) return sendJson(res, 200, { chat: supportChatPayload(chat, 'support'), visitor: visitorStatusForAdmin(chat) });
    const now = Date.now();
    const previousLastActivityAt = chat.lastActivityAt;
    const previousLastAdminReadAt = chat.lastAdminReadAt;
    const pending = (chat.pendingAttachments || []).slice();
    chat.closedAt = now;
    chat.lastActivityAt = now;
    chat.lastAdminReadAt = now;
    chat.pendingAttachments = [];
    if (!await persist()) {
      delete chat.closedAt;
      chat.lastActivityAt = previousLastActivityAt;
      chat.lastAdminReadAt = previousLastAdminReadAt;
      chat.pendingAttachments = pending;
      return sendJson(res, 500, { error: { message: 'Не удалось закрыть обращение.' } });
    }
    supportVisitorTyping.delete(chat.id);
    for (const attachment of pending) {
      void fsp.unlink(path.join(supportAttachmentDir, attachment.id + '.bin')).catch(() => {});
    }
    return sendJson(res, 200, { chat: supportChatPayload(chat, 'support'), visitor: visitorStatusForAdmin(chat) });
  }

  if (pathname === '/api/admin/support/rename') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const chat = database.supportChats[chatId];
    if (!/^support_[a-f0-9]{24}$/.test(chatId) || !chat) return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    if (chat.closedAt) return sendJson(res, 409, { error: { message: 'Обращение закрыто.' } });
    if (!title || title.length > 80) return sendJson(res, 400, { error: { message: 'Название должно содержать от 1 до 80 символов.' } });
    const previousTitle = chat.title;
    chat.title = title;
    if (!await persist()) {
      chat.title = previousTitle;
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить название чата.' } });
    }
    return sendJson(res, 200, { chat: supportChatPayload(chat) });
  }

  if (pathname === '/api/admin/support/edit') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    const chat = database.supportChats[chatId];
    if (!/^support_[a-f0-9]{24}$/.test(chatId) || !chat) return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    if (chat.closedAt) return sendJson(res, 409, { error: { message: 'Обращение закрыто.' } });
    if (!/^[a-f0-9]{24}$/.test(messageId) || text.length > 5000) {
      return sendJson(res, 400, { error: { message: 'Некорректное сообщение.' } });
    }
    const message = chat.messages.find((item) => item.id === messageId && item.sender === 'support');
    if (!message) return sendJson(res, 404, { error: { message: 'Сообщение не найдено.' } });
    if (!text && !(message.attachments || []).length) {
      return sendJson(res, 400, { error: { message: 'Сообщение не может быть пустым.' } });
    }
    const previousText = message.text;
    const previousEditedAt = message.editedAt;
    const previousActivityAt = chat.lastActivityAt;
    const now = Math.max(Date.now(), message.createdAt, (message.editedAt || 0) + 1);
    message.text = text;
    message.editedAt = now;
    chat.lastActivityAt = Math.max(chat.lastActivityAt, now);
    if (!await persist()) {
      message.text = previousText;
      if (previousEditedAt === undefined) delete message.editedAt;
      else message.editedAt = previousEditedAt;
      chat.lastActivityAt = previousActivityAt;
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить изменения сообщения.' } });
    }
    return sendJson(res, 200, { chat: supportChatPayload(chat, 'support') });
  }

  if (pathname === '/api/admin/support/reply') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    const parsedIds = readSupportAttachmentIds(body);
    if (parsedIds.error) return sendJson(res, 400, { error: { message: parsedIds.error } });
    const chat = database.supportChats[chatId];
    if (!/^support_[a-f0-9]{24}$/.test(chatId) || !chat) return sendJson(res, 404, { error: { message: 'Чат поддержки не найден.' } });
    if (chat.closedAt) return sendJson(res, 409, { error: { message: 'Обращение закрыто.' } });
    if ((!text && !parsedIds.ids.length) || text.length > 5000) {
      return sendJson(res, 400, { error: { message: 'Добавьте текст или фото/видео. Текст сообщения — не длиннее 5000 символов.' } });
    }
    const selectedResult = pendingSupportAttachments(chat, 'support', parsedIds.ids);
    if (selectedResult.error) return sendJson(res, 400, { error: { message: selectedResult.error } });
    const now = Date.now();
    const presence = supportAdminPresence.get(supportAdminPresenceId(req, previewAccess));
    if (presence && presence.typingChatId === chatId) {
      presence.typingChatId = '';
      presence.typingUntil = 0;
      presence.lastSeenAt = now;
    }
    const selectedIds = new Set(parsedIds.ids);
    const previousPending = (chat.pendingAttachments || []).slice();
    const previousLastActivityAt = chat.lastActivityAt;
    const previousLastAdminReadAt = chat.lastAdminReadAt;
    const message = {
      id: crypto.randomBytes(12).toString('hex'),
      sender: 'support',
      text,
      createdAt: now,
      attachments: selectedResult.selected.map(({ id, name, mime, size }) => ({ id, name, mime, size })),
    };
    chat.pendingAttachments = previousPending.filter((attachment) => !selectedIds.has(attachment.id));
    chat.messages.push(message);
    chat.lastActivityAt = now;
    chat.lastAdminReadAt = now;
    if (!await persist()) {
      chat.messages.pop();
      chat.pendingAttachments = previousPending;
      chat.lastActivityAt = previousLastActivityAt;
      chat.lastAdminReadAt = previousLastAdminReadAt;
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить ответ поддержки.' } });
    }
    const notificationText = text || 'Фото/видео: ' + message.attachments.map((attachment) => attachment.name).join(', ');
    notifySupportUser(chat, notificationText);
    return sendJson(res, 200, { chat: supportChatPayload(chat, 'support') });
  }

  if (pathname === '/api/admin/packages/code') {
    try {
      return sendJson(res, 200, { code: await ensurePackagesCode() });
    } catch (error) {
      return sendJson(res, 500, { error: { message: error.message || 'Не удалось получить код активации.' } });
    }
  }

  if (pathname === '/api/admin/packages/check' || pathname === '/api/admin/packages/list' || pathname === '/api/admin/packages/item') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }

    if (pathname === '/api/admin/packages/check') {
      try {
        return sendJson(res, 200, await checkPackagesActivation({ force: body.force !== false }));
      } catch (error) {
        return packageFailure(error);
      }
    }

    if (pathname === '/api/admin/packages/list') {
      const page = body.page === undefined ? 1 : body.page;
      const status = typeof body.status === 'string' ? body.status.trim() : '';
      if (!Number.isSafeInteger(page) || page < 1 || status.length > 80) {
        return sendJson(res, 400, { error: { message: 'Некорректные параметры списка пакетов.' } });
      }
      try {
        const result = await listPackages({ page, status, force: body.force === true });
        return sendJson(res, 200, { state: 'active', ...result });
      } catch (error) {
        return packageFailure(error);
      }
    }

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!/^pkg_[A-Za-z0-9_-]{1,120}$/.test(id)) {
      return sendJson(res, 400, { error: { message: 'Введите корректный ID пакета формата pkg_…' } });
    }
    try {
      const item = await findPackage(id, { force: body.force === true });
      return sendJson(res, 200, { state: 'active', item });
    } catch (error) {
      return packageFailure(error);
    }
  }

  if (pathname === '/api/admin/key-status') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const lookupId = typeof body.lookupId === 'string' ? body.lookupId : '';
    if (!/^[a-f0-9]{64}$/.test(lookupId) || !database.keys[lookupId]) {
      return sendJson(res, 404, { error: { message: 'Ключ не найден. Повторите поиск.' } });
    }
    if (typeof body.disabled !== 'boolean') return sendJson(res, 400, { error: { message: 'Не указан новый статус ключа.' } });

    const previousDisabledAt = database.disabledKeys[lookupId];
    if (body.disabled) database.disabledKeys[lookupId] = previousDisabledAt || Date.now();
    else delete database.disabledKeys[lookupId];
    if (!await persist()) {
      if (previousDisabledAt === undefined) delete database.disabledKeys[lookupId];
      else database.disabledKeys[lookupId] = previousDisabledAt;
      return sendJson(res, 500, { error: { message: 'Не удалось сохранить статус ключа.' } });
    }

    let disabledSessions = 0;
    if (body.disabled && revokeUserKey) {
      try {
        disabledSessions = await revokeUserKey(lookupId);
      } catch (err) {
        return sendJson(res, 500, { error: { message: 'Ключ заблокирован, но активные подключения не удалось отключить. Повторите действие.' } });
      }
    }
    const activeIds = body.disabled ? activeKeyIds.filter((id) => id !== lookupId) : activeKeyIds;
    return sendJson(res, 200, {
      lookupId,
      key: summarizeKey(lookupId, activeIds),
      chats: summarizeChats(lookupId),
      disabled: body.disabled,
      disabledSessions,
    });
  }

  if (pathname === '/api/admin/key-search') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (apiKey.length < 8 || apiKey.length > 2048) return sendJson(res, 400, { error: { message: 'Введите полный API-ключ.' } });
    const id = keyId(apiKey);
    const key = summarizeKey(id, activeKeyIds);
    if (!key) return sendJson(res, 404, { error: { message: 'Ключ не найден среди подключавшихся к этому сайту.' } });
    return sendJson(res, 200, { lookupId: id, key, chats: summarizeChats(id) });
  }

  if (pathname === '/api/admin/chat-history') {
    let body;
    try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: { message: 'Некорректный запрос' } }); }
    const lookupId = typeof body.lookupId === 'string' ? body.lookupId : '';
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    if (!/^[a-f0-9]{64}$/.test(lookupId) || !database.keys[lookupId]) {
      return sendJson(res, 404, { error: { message: 'Ключ поиска не найден. Повторите поиск по ключу.' } });
    }
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(chatId)) return sendJson(res, 400, { error: { message: 'Некорректный ID чата.' } });
    const turns = database.requests
      .filter((request) => request.keyId === lookupId && request.chatId === chatId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(publicHistoryRecord);
    if (!turns.length) return sendJson(res, 404, { error: { message: 'История чата не найдена.' } });
    return sendJson(res, 200, { chatId, turns });
  }

  if (pathname === '/api/admin/dashboard') return sendJson(res, 200, aggregates(activeKeyIds));
  return sendJson(res, 404, { error: { message: 'Неизвестный маршрут админ-панели' } });
}

module.exports = {
  initialize,
  setSupportNotifier,
  setSupportUserNotifier,
  setSupportTelegramBotToken,
  handleSupport,
  packages: {
    ensureCode: ensurePackagesCode,
    checkActivation: checkPackagesActivation,
    list: listPackages,
    find: findPackage,
    clearCache: clearPackagesCache,
  },
  keyId,
  isKeyDisabled,
  recordKey,
  beginTurn,
  observeSseChunk,
  observeJsonResponse,
  finishTurn,
  handle,
};
