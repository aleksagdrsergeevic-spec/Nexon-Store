'use strict';

/*
 * Nexon Store — статичный интерфейс + тонкий прокси к OpenAI-совместимому шлюзу.
 *
 * Прокси нужен по двум причинам: у шлюза нет CORS для стороннего origin, и
 * ключ не должен попадать в клиентский код. Ключ и адрес берутся из окружения
 * (NEXON_API_KEY / NEXON_API_BASE), а если их нет — из заголовков X-Nexon-Key /
 * X-Nexon-Base, которые пользователь вводит в разделе «Профиль» на своём
 * устройстве. Второй вариант — ключ самого пользователя, он и так ему известен.
 */

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns').promises;
const net = require('node:net');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const MAX_BODY = 32 * 1024 * 1024;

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

function envBase() {
  return String(process.env.NEXON_API_BASE || '').trim().replace(/\/+$/, '');
}

function envKey() {
  return String(process.env.NEXON_API_KEY || '').trim();
}

// Пользователь может прислать и корень сайта, и готовый /v1.
function normalizeBase(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) return '';
  return /\/v\d+$/.test(value) ? value : value + '/v1';
}

function catalogRoot(base) {
  return String(base || '').replace(/\/v\d+$/, '');
}

function connectionOf(req) {
  const headerBase = normalizeBase(req.headers['x-nexon-base']);
  const headerKey = String(req.headers['x-nexon-key'] || '').trim();
  const base = normalizeBase(envBase()) || headerBase;
  const key = envKey() || headerKey;
  return {
    base,
    key,
    baseFromEnv: Boolean(envBase()),
    keyFromEnv: Boolean(envKey()),
  };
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
    request.setTimeout(timeout, () => request.destroy(new Error('Превышено время ожидания ответа шлюза')));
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

function errorMessage(err) {
  if (!err) return 'Неизвестная ошибка';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'Превышено время ожидания ответа шлюза';
  return err.message || String(err);
}

/* ---------------------------------------------------------------- models -- */

async function loadCatalog(base) {
  const catalog = new Map();
  const root = catalogRoot(base);
  if (!root) return catalog;
  try {
    const response = await requestUpstream(root + '/api/models', { timeout: 8000 });
    if (!response.ok) return catalog;
    const data = await response.json();
    const list = Array.isArray(data.models) ? data.models : [];
    for (const item of list) {
      if (!item || typeof item.id !== 'string') continue;
      catalog.set(item.id, item);
    }
  } catch (err) {
    /* каталог необязателен: без него останутся только id из /v1/models */
  }
  return catalog;
}

async function loadServedModels(conn) {
  if (!conn.base || !conn.key) return null;
  const response = await requestUpstream(conn.base + '/models', {
    headers: { Authorization: 'Bearer ' + conn.key, Accept: 'application/json' },
    timeout: 12000,
  });
  if (!response.ok) {
    let detail = 'Ключ не принят шлюзом (HTTP ' + response.status + ')';
    try {
      const data = await response.json();
      if (data && data.error && data.error.message) detail = data.error.message;
    } catch (err) {
      /* тело без JSON */
    }
    throw new Error(detail);
  }
  const data = await response.json();
  return Array.isArray(data.data) ? data.data : [];
}

function shapeModel(id, catalogEntry) {
  const entry = catalogEntry || {};
  return {
    id,
    family: entry.family || id.split(/[-_.]/)[0].replace(/^./, (c) => c.toUpperCase()),
    label: entry.label || '',
    multiplier: typeof entry.multiplier === 'number' ? entry.multiplier : null,
    context_length: entry.context_length || 0,
    provider: entry.provider || '',
    available: entry.id ? entry.available !== false : true,
  };
}

async function handleModels(req, res) {
  const conn = connectionOf(req);
  if (!conn.base) {
    return json(res, 200, {
      models: [],
      source: 'none',
      configured: false,
      message: 'Не указан адрес шлюза. Откройте «Профиль» → «Подключение».',
    });
  }

  const catalog = await loadCatalog(conn.base);
  let served = null;
  let warning = '';

  try {
    served = await loadServedModels(conn);
  } catch (err) {
    warning = errorMessage(err);
  }

  if (served && served.length) {
    const models = served
      .map((item) => shapeModel(String(item.id), catalog.get(String(item.id))))
      .sort((a, b) => a.family.localeCompare(b.family) || a.id.localeCompare(b.id));
    return json(res, 200, { models, source: 'v1', configured: true, warning });
  }

  if (catalog.size) {
    const models = [...catalog.values()]
      .filter((item) => item.available !== false)
      .map((item) => shapeModel(item.id, item))
      .sort((a, b) => a.family.localeCompare(b.family) || a.id.localeCompare(b.id));
    if (models.length) {
      return json(res, 200, {
        models,
        source: 'catalog',
        configured: Boolean(conn.key),
        warning: warning || (conn.key ? '' : 'Ключ не задан — список взят из каталога шлюза.'),
      });
    }
  }

  return json(res, 200, {
    models: [],
    source: 'none',
    configured: Boolean(conn.key),
    message: warning || 'Шлюз не вернул ни одной доступной модели.',
  });
}

/* ------------------------------------------------------------------ chat -- */

async function handleChat(req, res) {
  const conn = connectionOf(req);
  if (!conn.base) {
    return json(res, 503, { error: { message: 'Не указан адрес шлюза. Откройте «Профиль» → «Подключение».' } });
  }
  if (!conn.key) {
    return json(res, 503, { error: { message: 'Не указан ключ API. Откройте «Профиль» → «Подключение».' } });
  }

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    const status = err.message === 'Тело запроса слишком большое' ? 413 : 400;
    return json(res, status, { error: { message: errorMessage(err) } });
  }

  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!model) return json(res, 400, { error: { message: 'Не выбрана модель' } });
  if (!Array.isArray(body.messages) || !body.messages.length) {
    return json(res, 400, { error: { message: 'Нет сообщений для отправки' } });
  }

  const payload = { ...body, model, stream: true };
  delete payload.apiKey;

  const controller = new AbortController();
  // Клиент ушёл (закрыл вкладку или нажал «Остановить») — прерываем апстрим.
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    upstream = await requestUpstream(conn.base + '/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + conn.key,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      timeout: 180000,
    });
  } catch (err) {
    if (controller.signal.aborted || res.destroyed) return;
    return json(res, 502, { error: { message: 'Шлюз недоступен: ' + errorMessage(err) } });
  }

  const contentType = String(upstream.headers['content-type'] || '');

  if (!upstream.ok) {
    let detail = 'Шлюз ответил ошибкой ' + upstream.status;
    try {
      const text = await upstream.text();
      try {
        const data = JSON.parse(text);
        const nested = data && data.error;
        if (nested && nested.message) detail = nested.message;
        else if (data && data.detail) detail = data.detail;
      } catch (err) {
        if (text) detail = text.slice(0, 400);
      }
    } catch (err) {
      /* тело не прочиталось */
    }
    return json(res, upstream.status === 429 ? 429 : 502, { error: { message: detail, status: upstream.status } });
  }

  /* Не-SSE ответ (прокси или провайдер проигнорировал stream) отдаём как есть. */
  if (!contentType.includes('text/event-stream')) {
    const text = await upstream.text();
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

  try {
    for await (const chunk of upstream.body) {
      res.write(chunk);
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      try {
        res.write('data: ' + JSON.stringify({ error: { message: errorMessage(err) } }) + '\n\n');
      } catch (writeErr) {
        /* соединение уже закрыто */
      }
    }
  }
  res.end();
}

/* ---------------------------------------------------------------- static -- */

async function serveStatic(pathname, res) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT, relative);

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
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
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
    if (pathname === '/api/status') {
      const conn = connectionOf(req);
      return json(res, 200, {
        ok: true,
        base: conn.base,
        baseFromEnv: conn.baseFromEnv,
        keyFromEnv: conn.keyFromEnv,
        hasKey: Boolean(conn.key),
        ready: Boolean(conn.base && conn.key),
      });
    }
    if (pathname === '/api/models') return await handleModels(req, res);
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
    console.error('[nexon] ' + (err && err.stack ? err.stack : err));
    if (!res.headersSent) json(res, 500, { error: { message: errorMessage(err) } });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log('[nexon] слушает http://' + HOST + ':' + PORT);
  console.log('[nexon] шлюз: ' + (envBase() || 'не задан (задаётся в профиле)'));
  console.log('[nexon] ключ: ' + (envKey() ? 'из окружения' : 'не задан (задаётся в профиле)'));
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
