'use strict';

/*
 * Noxen Store — веб-интерфейс и серверный прокси к фиксированному Noxen API.
 * API-ключ передаётся только при подключении, хранится в серверной сессии и
 * зашифрованно сохраняется для восстановления на том же браузере; адрес шлюза
 * намеренно не настраивается.
 */

const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const admin = require('./admin-server.js');
const telegramBot = require('./telegram-bot.js');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, '.noxen-data'));
const MAX_BODY = 32 * 1024 * 1024;
const NOXEN_BASE = 'https://noxen.us/v1';
const SESSION_COOKIE = 'noxen_sid';
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const SESSION_RENEW_WINDOW = 24 * 60 * 60 * 1000;
const USER_KEY_STORE_FILE = path.join(DATA_DIR, 'noxen-user-keys.json');
const USER_KEY_SECRET_FILE = path.join(DATA_DIR, 'noxen-session-encryption.key');
const sessions = new Map();
const activeChatRequests = new Map();
let userKeyEncryptionSecret = null;
let persistedUserKeys = {};
let userKeyWriteQueue = Promise.resolve();
initializeUserKeyStore();
admin.initialize(DATA_DIR, userKeyEncryptionSecret);
admin.setSupportTelegramBotToken(process.env.TELEGRAM_WELCOME_BOT_TOKEN || '');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sessionIdFrom(req) {
  const cookies = String(req.headers.cookie || '').split(';');
  const entry = cookies.map((item) => item.trim()).find((item) => item.startsWith(SESSION_COOKIE + '='));
  return entry ? entry.slice(SESSION_COOKIE.length + 1) : '';
}

function secureRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.socket.encrypted) || forwarded === 'https';
}

function setSessionCookie(req, res, id, clear = false) {
  const parts = [SESSION_COOKIE + '=' + (clear ? '' : id), 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secureRequest(req)) parts.push('Secure');
  parts.push('Max-Age=' + (clear ? 0 : Math.floor(SESSION_TTL / 1000)));
  res.setHeader('Set-Cookie', parts.join('; '));
}

function initializeUserKeyStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  let loadedSessions = {};
  try {
    const loaded = JSON.parse(fs.readFileSync(USER_KEY_STORE_FILE, 'utf8'));
    if (!loaded || loaded.version !== 1 || !loaded.sessions || typeof loaded.sessions !== 'object' || Array.isArray(loaded.sessions)) {
      throw new Error('Неверный формат хранилища пользовательских ключей');
    }
    loadedSessions = loaded.sessions;
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('Не удалось загрузить сохранённые ключи: ' + err.message);
  }

  const now = Date.now();
  persistedUserKeys = Object.fromEntries(Object.entries(loadedSessions)
    .filter(([, entry]) => entry && Number.isFinite(entry.expiresAt) && entry.expiresAt > now));

  try {
    userKeyEncryptionSecret = fs.readFileSync(USER_KEY_SECRET_FILE);
    if (userKeyEncryptionSecret.length !== 32) throw new Error('Неверная длина ключа шифрования пользовательских API-ключей');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    if (Object.keys(persistedUserKeys).length) {
      throw new Error('Не найден ключ шифрования пользовательских API-ключей; сохранённые ключи не будут удалены.');
    }
    userKeyEncryptionSecret = crypto.randomBytes(32);
    try {
      fs.writeFileSync(USER_KEY_SECRET_FILE, userKeyEncryptionSecret, { mode: 0o600, flag: 'wx' });
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      userKeyEncryptionSecret = fs.readFileSync(USER_KEY_SECRET_FILE);
      if (userKeyEncryptionSecret.length !== 32) throw new Error('Неверная длина ключа шифрования пользовательских API-ключей');
    }
  }
  try { fs.chmodSync(USER_KEY_SECRET_FILE, 0o600); } catch (err) { /* права файла управляются хостом */ }

  if (Object.keys(persistedUserKeys).length !== Object.keys(loadedSessions).length) {
    persistUserKeys().catch((err) => console.error('[noxen] Не удалось очистить истёкшие ключи: ' + err.message));
  }
}

function encryptUserSession(id, session) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', userKeyEncryptionSecret, iv);
  cipher.setAAD(Buffer.from(id));
  const plaintext = JSON.stringify({ key: session.key, modelIds: [...session.modelIds] });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    expiresAt: session.expiresAt,
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptUserSession(id, record) {
  if (!record || typeof record.iv !== 'string' || typeof record.authTag !== 'string' || typeof record.ciphertext !== 'string') return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', userKeyEncryptionSecret, Buffer.from(record.iv, 'base64'));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const decoded = JSON.parse(plaintext);
    if (!decoded || typeof decoded.key !== 'string' || !/^nx-[A-Za-z0-9_-]+$/.test(decoded.key) || !Array.isArray(decoded.modelIds)) return null;
    return { key: decoded.key, modelIds: decoded.modelIds.filter((model) => typeof model === 'string') };
  } catch (err) {
    return null;
  }
}

function persistUserKeys() {
  const snapshot = JSON.stringify({ version: 1, sessions: persistedUserKeys });
  const task = userKeyWriteQueue.then(async () => {
    const temporary = USER_KEY_STORE_FILE + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    await fsp.writeFile(temporary, snapshot, { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(temporary, USER_KEY_STORE_FILE);
  });
  userKeyWriteQueue = task.catch((err) => {
    console.error('[noxen] Не удалось сохранить зашифрованные ключи пользователей: ' + err.message);
  });
  return task;
}

function sessionFor(req, res) {
  const id = sessionIdFrom(req);
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  const now = Date.now();
  let session = sessions.get(id);
  if (!session) {
    const saved = persistedUserKeys[id];
    if (!saved) return null;
    if (saved.expiresAt <= now) {
      delete persistedUserKeys[id];
      persistUserKeys().catch(() => {});
      return null;
    }
    const restored = decryptUserSession(id, saved);
    if (!restored) {
      delete persistedUserKeys[id];
      persistUserKeys().catch(() => {});
      return null;
    }
    session = {
      key: restored.key,
      keyId: admin.keyId(restored.key),
      modelIds: new Set(restored.modelIds),
      expiresAt: saved.expiresAt,
    };
    sessions.set(id, session);
  }
  if (session.expiresAt <= now) {
    sessions.delete(id);
    delete persistedUserKeys[id];
    persistUserKeys().catch(() => {});
    return null;
  }
  if (admin.isKeyDisabled(session.keyId || admin.keyId(session.key))) {
    sessions.delete(id);
    return null;
  }

  session.expiresAt = now + SESSION_TTL;
  const saved = persistedUserKeys[id];
  if (!saved || saved.expiresAt - now <= SESSION_RENEW_WINDOW) {
    persistedUserKeys[id] = encryptUserSession(id, session);
    persistUserKeys().catch(() => {});
  }
  if (res) setSessionCookie(req, res, id);
  return session;
}

async function revokeUserKey(keyId) {
  const matchingIds = new Set();
  for (const [id, session] of sessions) {
    if ((session.keyId || admin.keyId(session.key)) === keyId) matchingIds.add(id);
  }
  for (const [id, saved] of Object.entries(persistedUserKeys)) {
    const session = sessions.get(id) || decryptUserSession(id, saved);
    if (session && (session.keyId || admin.keyId(session.key)) === keyId) matchingIds.add(id);
  }

  for (const id of matchingIds) sessions.delete(id);
  const requests = activeChatRequests.get(keyId);
  if (requests) {
    for (const controller of requests) controller.abort();
    activeChatRequests.delete(keyId);
  }
  return matchingIds.size;
}

function isDisabledSavedSession(id) {
  if (!/^[a-f0-9]{64}$/.test(id)) return false;
  const saved = persistedUserKeys[id];
  if (!saved) return false;
  const session = sessions.get(id) || decryptUserSession(id, saved);
  return Boolean(session && admin.isKeyDisabled(session.keyId || admin.keyId(session.key)));
}

function pruneSessions() {
  const now = Date.now();
  let removedSavedKey = false;
  for (const [id, session] of sessions) {
    if (session.expiresAt <= now) {
      sessions.delete(id);
      if (persistedUserKeys[id]) {
        delete persistedUserKeys[id];
        removedSavedKey = true;
      }
    }
  }
  if (removedSavedKey) persistUserKeys().catch(() => {});
  while (sessions.size >= 5000) sessions.delete(sessions.keys().next().value);
}

function ipv4Number(address) {
  return address.split('.').reduce((value, part) => value * 256 + Number(part), 0);
}

function isPublicIPv4(address) {
  const value = ipv4Number(address);
  const ranges = [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ];
  return !ranges.some(([network, bits]) => {
    const shift = 32 - bits;
    return Math.floor(value / (2 ** shift)) === Math.floor(ipv4Number(network) / (2 ** shift));
  });
}

function ipv6Number(address) {
  let source = address.toLowerCase().split('%')[0];
  if (source.includes('.')) {
    const splitAt = source.lastIndexOf(':');
    const octets = source.slice(splitAt + 1).split('.').map(Number);
    if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    const high = (octets[0] * 256 + octets[1]).toString(16);
    const low = (octets[2] * 256 + octets[3]).toString(16);
    source = source.slice(0, splitAt) + ':' + high + ':' + low;
  }

  const halves = source.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = halves.length === 1 ? left : [...left, ...Array(missing).fill('0'), ...right];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.reduce((value, group) => (value << 16n) | BigInt(parseInt(group, 16)), 0n);
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return isPublicIPv4(address);
  if (family !== 6) return false;

  const value = ipv6Number(address);
  if (value === null || (value >> 125n) !== 1n) return false; // Global unicast only.
  if (value >> 32n === 0xffffn) return false; // IPv4-mapped.
  if (value >> 112n === 0x2002n) return false; // 6to4.
  if (value >> 96n === 0x20010db8n || value >> 96n === 0x20010000n) return false;
  if (value >> 32n === 0x64ff9b0000000000000000n) return false; // NAT64 well-known prefix.
  return true;
}

async function resolvePublicAddress(target) {
  const hostname = target.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (target.protocol !== 'https:' || target.username || target.password || target.search || target.hash ||
      (target.port && target.port !== '443') || !hostname || net.isIP(hostname) ||
      hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Адрес шлюза должен быть публичным HTTPS-доменом без нестандартного порта.');
  }

  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw new Error('Адрес шлюза разрешается в непубличную сеть и заблокирован.');
  }
  return addresses[0];
}

async function readResponseText(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

async function requestUpstream(rawUrl, { method = 'GET', headers = {}, body, signal, timeout = 12000 } = {}) {
  const target = new URL(rawUrl);
  const address = await resolvePublicAddress(target);

  return new Promise((resolve, reject) => {
    let request;
    const removeAbortListener = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      const error = new Error('Запрос отменён');
      error.name = 'AbortError';
      request.destroy(error);
    };
    const fail = (error) => {
      removeAbortListener();
      reject(error);
    };

    request = https.request(target, {
      method,
      headers,
      autoSelectFamily: false,
      lookup: (_hostname, options, callback) => {
        if (options && options.all) callback(null, [address]);
        else callback(null, address.address, address.family);
      },
    }, (response) => {
      const status = response.statusCode || 502;
      response.once('close', removeAbortListener);
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers: response.headers,
        body: response,
        text: () => readResponseText(response),
        json: async () => JSON.parse(await readResponseText(response)),
      });
    });
    request.on('error', fail);
    request.setTimeout(timeout, () => request.destroy(new Error('Превышено время ожидания ответа Noxen')));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    if (!signal || !signal.aborted) request.end(body);
  });
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Тело запроса слишком большое');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch (err) {
    throw new Error('Тело запроса должно быть корректным JSON');
  }
}

function redactSecret(value, secret = '') {
  let text = String(value || '');
  if (secret) text = text.split(secret).join('[скрыто]');
  return text.replace(/(?:nx-|sk-)[A-Za-z0-9_-]+/g, '[скрыто]').slice(0, 400);
}

function errorMessage(err, secret = '') {
  if (!err) return 'Неизвестная ошибка';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'Превышено время ожидания ответа Noxen';
  return redactSecret(err.message || String(err), secret);
}

async function upstreamFailure(response, secret, fallback) {
  let message = fallback || ('Noxen ответил ошибкой ' + response.status);
  try {
    const data = await response.json();
    const error = data && data.error;
    if (typeof error === 'string') message = error;
    else if (error && typeof error.message === 'string') message = error.message;
    else if (data && typeof data.detail === 'string') message = data.detail;
  } catch (err) {
    /* не возвращаем сырое тело, чтобы не раскрыть чувствительные данные */
  }
  return { status: response.status, message: redactSecret(message, secret) };
}

async function noxenRequest(key, endpoint, options = {}) {
  return requestUpstream(NOXEN_BASE + '/' + endpoint, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: 'Bearer ' + key,
      Accept: options.headers && options.headers.Accept ? options.headers.Accept : 'application/json',
    },
  });
}

function shapeModels(data) {
  if (!data || !Array.isArray(data.data)) throw new Error('Noxen вернул некорректный каталог моделей.');
  return data.data
    .filter((item) => item && typeof item.id === 'string' && item.id.trim())
    .map((item) => ({
      id: item.id.trim(),
      name: typeof item.name === 'string' ? item.name : typeof item.display_name === 'string' ? item.display_name : item.id.trim(),
      label: typeof item.description === 'string' ? item.description : '',
      family: typeof item.family === 'string' ? item.family : '',
      context_length: Number.isSafeInteger(item.context_length) && item.context_length > 0 ? item.context_length : 0,
      available: true,
    }));
}

async function handleConnection(req, res) {
  const previousId = sessionIdFrom(req);
  if (req.method === 'DELETE') {
    if (/^[a-f0-9]{64}$/.test(previousId)) {
      sessions.delete(previousId);
      delete persistedUserKeys[previousId];
      await persistUserKeys();
    }
    setSessionCookie(req, res, '', true);
    return json(res, 200, { ok: true, connected: false });
  }
  if (req.method !== 'POST') return json(res, 405, { error: { message: 'Нужен POST или DELETE' } });

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    return json(res, 400, { error: { message: errorMessage(err) } });
  }
  const key = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!/^nx-[A-Za-z0-9_-]+$/.test(key)) {
    return json(res, 400, { error: { message: 'Введите полный API-ключ Noxen формата nx-…' } });
  }

  // Смена ключа начинается с удаления прежней сессии и её зашифрованной копии,
  // чтобы после неудачной проверки старые модели и баланс не остались активными.
  if (/^[a-f0-9]{64}$/.test(previousId)) {
    sessions.delete(previousId);
    delete persistedUserKeys[previousId];
    await persistUserKeys();
  }
  setSessionCookie(req, res, '', true);
  const keyRecordId = admin.keyId(key);
  if (admin.isKeyDisabled(keyRecordId)) {
    return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
  }

  try {
    const check = await noxenRequest(key, 'check', { timeout: 90000 });
    if (!check.ok) {
      const failure = await upstreamFailure(check, key, 'Ключ Noxen не принят.');
      return json(res, failure.status, { error: { message: failure.message, status: failure.status } });
    }
    const wallet = await check.json();
    if (!wallet || wallet.accessStatus !== 'active') {
      return json(res, 403, { error: { message: 'Ключ Noxen неактивен.' } });
    }

    const catalogResponse = await noxenRequest(key, 'models', { timeout: 90000 });
    if (!catalogResponse.ok) {
      const failure = await upstreamFailure(catalogResponse, key, 'Не удалось загрузить модели Noxen.');
      return json(res, failure.status, { error: { message: failure.message, status: failure.status } });
    }
    const models = shapeModels(await catalogResponse.json());
    if (admin.isKeyDisabled(keyRecordId)) {
      return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
    }

    pruneSessions();
    await admin.recordKey(key, wallet.remaining);
    if (admin.isKeyDisabled(keyRecordId)) {
      return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
    }
    const id = /^[a-f0-9]{64}$/.test(previousId) ? previousId : crypto.randomBytes(32).toString('hex');
    const session = {
      key,
      keyId: keyRecordId,
      modelIds: new Set(models.map((model) => model.id)),
      expiresAt: Date.now() + SESSION_TTL,
    };
    persistedUserKeys[id] = encryptUserSession(id, session);
    await persistUserKeys();
    if (admin.isKeyDisabled(keyRecordId)) {
      delete persistedUserKeys[id];
      await persistUserKeys();
      return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
    }
    sessions.set(id, session);
    setSessionCookie(req, res, id);
    return json(res, 200, { ok: true, provider: 'Noxen', modelCount: models.length });
  } catch (err) {
    return json(res, 502, { error: { message: errorMessage(err, key) } });
  }
}

async function handleUsage(req, res) {
  const session = sessionFor(req, res);
  if (!session) return json(res, 401, { error: { message: 'Подключите API-ключ Noxen.' } });
  let response;
  try {
    response = await noxenRequest(session.key, 'check', { timeout: 90000 });
  } catch (err) {
    return json(res, 502, { error: { message: errorMessage(err, session.key) } });
  }
  if (!response.ok) {
    const failure = await upstreamFailure(response, session.key, 'Баланс Noxen недоступен.');
    return json(res, failure.status, { error: { message: failure.message, status: failure.status } });
  }
  let data;
  try {
    data = await response.json();
  } catch (err) {
    return json(res, 502, { error: { message: 'Noxen вернул некорректные данные баланса.' } });
  }
  if (!data || data.accessStatus !== 'active' || !Number.isSafeInteger(data.remaining) || data.remaining < 0) {
    return json(res, 502, { error: { message: 'Noxen не вернул подтверждённый остаток единиц.' } });
  }
  await admin.recordKey(session.key, data.remaining);
  return json(res, 200, { accessStatus: data.accessStatus, remaining: data.remaining, unit: 'единиц' });
}

/* ---------------------------------------------------------------- models -- */

async function handleModels(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: { message: 'Нужен GET' } });
  const session = sessionFor(req, res);
  if (!session) return json(res, 401, { error: { message: 'Подключите API-ключ Noxen.' } });

  let response;
  try {
    response = await noxenRequest(session.key, 'models', { timeout: 90000 });
  } catch (err) {
    return json(res, 502, { error: { message: errorMessage(err, session.key) } });
  }
  if (!response.ok) {
    const failure = await upstreamFailure(response, session.key, 'Не удалось загрузить модели Noxen.');
    return json(res, failure.status, { error: { message: failure.message, status: failure.status } });
  }
  try {
    const models = shapeModels(await response.json())
      .sort((a, b) => a.id.localeCompare(b.id));
    session.modelIds = new Set(models.map((model) => model.id));
    return json(res, 200, {
      models,
      source: 'noxen',
      configured: true,
      message: models.length ? '' : 'Noxen не вернул доступных этому ключу моделей.',
    });
  } catch (err) {
    return json(res, 502, { error: { message: errorMessage(err, session.key) } });
  }
}

/* ------------------------------------------------------------------ chat -- */

async function handleChat(req, res) {
  const session = sessionFor(req, res);
  if (!session) return json(res, 401, { error: { message: 'Подключите API-ключ Noxen в профиле.' } });

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    const status = err.message === 'Тело запроса слишком большое' ? 413 : 400;
    return json(res, status, { error: { message: errorMessage(err) } });
  }

  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!model) return json(res, 400, { error: { message: 'Не выбрана модель.' } });
  if (!session.modelIds.has(model)) {
    return json(res, 400, { error: { message: 'Эта модель не входит в доступный текущему ключу каталог Noxen. Обновите список моделей.' } });
  }
  if (!Array.isArray(body.messages) || !body.messages.length) {
    return json(res, 400, { error: { message: 'Нет сообщений для отправки.' } });
  }

  const tracker = await admin.beginTurn(session.key, body.chatId, model, body.messages);
  const keyId = session.keyId || admin.keyId(session.key);
  if (admin.isKeyDisabled(keyId)) {
    await admin.finishTurn(tracker, 'stopped');
    return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
  }
  const payload = {
    model,
    messages: body.messages,
    stream: true,
    max_tokens: 8192,
  };

  const controller = new AbortController();
  let keyRequests = activeChatRequests.get(keyId);
  if (!keyRequests) {
    keyRequests = new Set();
    activeChatRequests.set(keyId, keyRequests);
  }
  keyRequests.add(controller);
  // Клиент ушёл или администратор отключил ключ — прерываем апстрим.
  res.on('close', () => {
    const requests = activeChatRequests.get(keyId);
    if (requests) {
      requests.delete(controller);
      if (!requests.size) activeChatRequests.delete(keyId);
    }
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    upstream = await noxenRequest(session.key, 'chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      timeout: 180000,
    });
  } catch (err) {
    await admin.finishTurn(tracker, controller.signal.aborted ? 'stopped' : 'error');
    if (res.destroyed) return;
    if (controller.signal.aborted) {
      return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
    }
    return json(res, 502, { error: { message: 'Noxen недоступен: ' + errorMessage(err, session.key) } });
  }

  const contentType = String(upstream.headers['content-type'] || '');

  if (!upstream.ok) {
    const failure = await upstreamFailure(upstream, session.key);
    await admin.finishTurn(tracker, 'error');
    const status = failure.status >= 400 && failure.status <= 599 ? failure.status : 502;
    return json(res, status, { error: { message: failure.message, status: failure.status } });
  }

  /* Не-SSE ответ отдаём как есть: некоторые совместимые серверы игнорируют stream. */
  if (!contentType.includes('text/event-stream')) {
    let text;
    try {
      text = await upstream.text();
    } catch (err) {
      await admin.finishTurn(tracker, controller.signal.aborted ? 'stopped' : 'error');
      if (res.destroyed) return;
      if (controller.signal.aborted) {
        return json(res, 403, { error: { message: 'Этот ключ отключён администратором для данного сайта.' } });
      }
      return json(res, 502, { error: { message: 'Не удалось прочитать ответ Noxen.' } });
    }
    admin.observeJsonResponse(tracker, text);
    await admin.finishTurn(tracker, 'completed');
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': contentType || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    return res.end(text);
  }

  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  });

  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let streamError = false;
  try {
    for await (const chunk of upstream.body) {
      admin.observeSseChunk(tracker, chunk);
      res.write(chunk);
      if (tracker.done) break;
    }
  } catch (err) {
    streamError = !controller.signal.aborted;
    if (streamError || (!res.destroyed && controller.signal.aborted)) {
      const message = streamError
        ? errorMessage(err, session.key)
        : 'Этот ключ отключён администратором для данного сайта.';
      try {
        res.write('data: ' + JSON.stringify({ error: { message } }) + '\n\n');
      } catch (writeErr) {
        /* соединение уже закрыто */
      }
    }
  }
  await admin.finishTurn(tracker, tracker.done ? 'completed' : controller.signal.aborted ? 'stopped' : streamError ? 'error' : 'completed');
  res.end();
}

/* ---------------------------------------------------------------- static -- */

async function serveStatic(pathname, res) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT, relative);
  const dataRoot = path.resolve(DATA_DIR);

  if (relative.split(path.sep).some((part) => part.startsWith('.'))
    || relative === 'server.js' || relative === 'admin-server.js'
    || resolved === dataRoot || resolved.startsWith(dataRoot + path.sep)) {
    return json(res, 403, { error: { message: 'Доступ запрещён' } });
  }
  if (!resolved.startsWith(ROOT + path.sep) && resolved !== path.join(ROOT, 'index.html')) {
    return json(res, 403, { error: { message: 'Доступ запрещён' } });
  }

  let filePath = resolved;
  let stat = null;
  try {
    stat = await fsp.stat(filePath);
  } catch (err) {
    stat = null;
  }

  if (!stat || stat.isDirectory()) {
    /* SPA на hash-маршрутах: всё, что не файл, отдаёт index.html */
    if (!path.extname(filePath)) filePath = path.join(ROOT, 'index.html');
    else return json(res, 404, { error: { message: 'Файл не найден' } });
  }

  try {
    const data = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': type,
      'Cache-Control': ['.html', '.js', '.css'].includes(ext) ? 'no-store' : 'public, max-age=300',
      'Content-Length': data.length,
    });
    res.end(data);
  } catch (err) {
    json(res, 404, { error: { message: 'Файл не найден' } });
  }
}

/* ---------------------------------------------------------------- router -- */

const server = http.createServer(async (req, res) => {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (err) {
    return json(res, 400, { error: { message: 'Некорректный адрес' } });
  }

  try {
    if (pathname === '/support' || pathname === '/support/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: { message: 'Метод не поддерживается' } });
      return await serveStatic('/support.html', res);
    }
    if (pathname === '/adminsupport' || pathname === '/adminsupport/' || pathname === '/admin' || pathname === '/admin/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: { message: 'Нужен GET' } });
      return await serveStatic('/admin.html', res);
    }
    if (pathname.startsWith('/api/support/')) return await admin.handleSupport(req, res, pathname);
    if (pathname.startsWith('/api/admin/')) {
      const activeKeyIds = [...sessions.values()]
        .filter((session) => session.expiresAt > Date.now())
        .map((session) => session.keyId || admin.keyId(session.key));
      return await admin.handle(req, res, pathname, activeKeyIds, revokeUserKey);
    }
    if (pathname === '/api/connection') return await handleConnection(req, res);
    if (pathname === '/api/status') {
      if (req.method !== 'GET') return json(res, 405, { error: { message: 'Нужен GET' } });
      const session = sessionFor(req, res);
      const sessionId = sessionIdFrom(req);
      if (!session && sessionId && !isDisabledSavedSession(sessionId)) setSessionCookie(req, res, '', true);
      return json(res, 200, {
        ok: true,
        provider: 'Noxen',
        hasKey: Boolean(session),
        ready: Boolean(session),
      });
    }
    if (pathname === '/api/models') return await handleModels(req, res);
    if (pathname === '/api/usage') {
      if (req.method !== 'GET') return json(res, 405, { error: { message: 'Нужен GET' } });
      return await handleUsage(req, res);
    }
    if (pathname === '/api/chat') {
      if (req.method !== 'POST') return json(res, 405, { error: { message: 'Нужен POST' } });
      return await handleChat(req, res);
    }
    if (pathname.startsWith('/api/')) return json(res, 404, { error: { message: 'Неизвестный эндпоинт' } });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { error: { message: 'Метод не поддерживается' } });
    }
    return await serveStatic(pathname, res);
  } catch (err) {
    console.error('[noxen] ' + errorMessage(err));
    if (!res.headersSent) json(res, 500, { error: { message: errorMessage(err) } });
    else res.end();
  }
});

let stopTelegramBot = () => {};
let stopWelcomeBot = () => {};

server.listen(PORT, HOST, () => {
  console.log('[noxen] слушает http://' + HOST + ':' + PORT);
  console.log('[noxen] API-провайдер: Noxen (' + NOXEN_BASE + ')');
  console.log('[noxen] API-ключи пользователей хранятся в зашифрованном виде в постоянном каталоге данных.');
  stopTelegramBot = telegramBot.startTelegramBot(
    process.env.TELEGRAM_BOT_TOKEN || '',
    admin.packages,
    process.env.ADMIN_PUBLIC_URL || process.env.PUBLIC_APP_URL || '',
  );
  admin.setSupportNotifier(stopTelegramBot.notifySupport);
  stopWelcomeBot = telegramBot.startWelcomeBot(process.env.TELEGRAM_WELCOME_BOT_TOKEN || '', process.env.PUBLIC_APP_URL || '');
  admin.setSupportUserNotifier(stopWelcomeBot.notifySupportReply);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopTelegramBot();
    stopWelcomeBot();
    server.close(() => process.exit(0));
  });
}
