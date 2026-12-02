// Клиент Noxen через same-origin прокси. API-ключ передаётся только при
// подключении и хранится зашифрованно на сервере для восстановления по cookie.

async function readError(response) {
  let message = 'Ошибка ' + response.status;
  try {
    const data = await response.json();
    const body = data && data.error !== undefined ? data.error : data;
    if (typeof body === 'string') message = body;
    else if (body && typeof body.message === 'string') message = body.message;
  } catch (err) {
    /* ответ без JSON */
  }
  return { message, status: response.status };
}

async function requestJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { cache: 'no-store', ...options });
  } catch (err) {
    throw Object.assign(new Error('Не удалось связаться с сервером Noxen Store. Проверьте интернет и повторите.'), { retryable: true });
  }
  if (!response.ok) {
    const err = await readError(response);
    throw Object.assign(new Error(err.message), { status: err.status, retryable: err.status >= 500 });
  }
  try {
    return await response.json();
  } catch (err) {
    throw new Error('Сервер Noxen Store вернул некорректный ответ.');
  }
}

export function connectNoxen(apiKey) {
  return requestJson('/api/connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ apiKey }),
  });
}

export function disconnectNoxen() {
  return requestJson('/api/connection', { method: 'DELETE', headers: { Accept: 'application/json' } });
}

export function fetchStatus() {
  return requestJson('/api/status', { headers: { Accept: 'application/json' } });
}

export function fetchModels() {
  return requestJson('/api/models', { headers: { Accept: 'application/json' } });
}

export function fetchUsage() {
  return requestJson('/api/usage', { headers: { Accept: 'application/json' } });
}

/* ----------------------------------------------------------------- chat -- */

// Noxen подтверждает совместимость max_tokens; temperature намеренно не
// отправляем, поскольку сервер публично не подтверждает поддержку параметра.
const DEFAULTS = {
  max_tokens: 8192,
};

/**
 * Потоковый чат. Возвращает { abort } и вызывает обработчики по мере прихода
 * текста. onDelta(text) — приращение, onDone(result), onError(err).
 */
export function streamChat({ chatId, model, messages, attachments = [], signal, onDelta, onDone, onError, onOpen }) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const removeExternalAbort = () => {
    if (signal) signal.removeEventListener('abort', abort);
  };

  const payload = {
    chatId,
    model,
    messages: buildMessages(messages, attachments),
    stream: true,
    ...DEFAULTS,
  };

  let settled = false;
  let received = '';
  let finishReason = null;
  let usage = null;
  let model_ = model;

  const fail = (err) => {
    if (settled) return;
    settled = true;
    removeExternalAbort();
    onError && onError(err);
  };

  const finish = () => {
    if (settled) return;
    settled = true;
    removeExternalAbort();
    onDone && onDone({ content: received, finish_reason: finishReason, usage, model: model_ });
  };

  (async () => {
    let response;
    try {
      response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) return finish();
      return fail(networkError(err));
    }

    if (!response.ok) {
      const err = await readError(response);
      return fail(Object.assign(new Error(err.message), { status: err.status, retryable: true }));
    }

    onOpen && onOpen();

    const type = response.headers.get('content-type') || '';

    // Не-SSE ответ: Noxen проигнорировал stream и вернул целый JSON.
    if (!type.includes('text/event-stream')) {
      try {
        const data = await response.json();
        const choice = data && data.choices && data.choices[0];
        const text = choice && choice.message && typeof choice.message.content === 'string' ? choice.message.content : '';
        if (text) {
          received = text;
          onDelta && onDelta(text);
        }
        if (data && data.usage) usage = data.usage;
        if (data && data.model) model_ = data.model;
        if (choice && choice.finish_reason) finishReason = choice.finish_reason;
        return finish();
      } catch (err) {
        return fail(new Error('Noxen вернул неожиданный ответ'));
      }
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    const handleEvent = (raw) => {
      const lines = raw.split('\n');
      const dataLines = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith(':')) continue; // keep-alive ping
        if (trimmed.startsWith('data:')) dataLines.push(trimmed.slice(5).trim());
      }
      if (!dataLines.length) return;
      const payloadText = dataLines.join('\n');
      if (payloadText === '[DONE]') {
        finish();
        return true;
      }
      let chunk;
      try {
        chunk = JSON.parse(payloadText);
      } catch (err) {
        return false;
      }
      if (chunk && chunk.error) {
        fail(new Error(chunk.error.message || 'Ошибка Noxen'));
        return true;
      }
      if (chunk && chunk.model) model_ = chunk.model;
      if (chunk && chunk.usage) usage = chunk.usage;
      const choice = chunk && chunk.choices && chunk.choices[0];
      if (!choice) return false;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta || choice.message || {};
      const piece = typeof delta.content === 'string' ? delta.content : '';
      if (piece) {
        received += piece;
        onDelta && onDelta(piece);
      }
      return false;
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, '\n');
        let index = buffer.indexOf('\n\n');
        while (index !== -1) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          if (handleEvent(raw) === true) {
            settled = true;
            try { reader.cancel(); } catch (err) { /* уже закрыт */ }
            return;
          }
          index = buffer.indexOf('\n\n');
        }
      }
      buffer += decoder.decode();
      buffer = buffer.replace(/\r\n/g, '\n');
      if (buffer.trim() && handleEvent(buffer) !== true) {
        /* хвост без завершающей пустой строки */
      }
      finish();
    } catch (err) {
      if (controller.signal.aborted) return finish();
      fail(networkError(err));
    }
  })();

  return { abort: () => controller.abort() };
}

function networkError(err) {
  if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return Object.assign(new Error('Генерация остановлена'), { aborted: true });
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Object.assign(new Error('Нет подключения к сети. Проверьте интернет.'), { offline: true, retryable: true });
  }
  return Object.assign(new Error('Не удалось связаться с Noxen: ' + (err && err.message ? err.message : 'сеть')), { retryable: true });
}

/* ------------------------------------------------------- message shaping -- */

/**
 * Собирает messages для API. Изображения уходят как image_url (OpenAI vision),
 * текстовые файлы вставляются в текст сообщения блоком ```.
 * Если вложений нет — content остаётся строкой, как ждут все провайдеры.
 */
export function buildMessages(messages, pendingAttachments = []) {
  const out = [];
  const last = messages[messages.length - 1];
  for (const msg of messages) {
    if (msg.role === 'system') {
      out.push({ role: 'system', content: msg.content || '' });
      continue;
    }
    if (msg.role === 'assistant') {
      if (!msg.content || msg.error) continue;
      out.push({ role: 'assistant', content: msg.content });
      continue;
    }
    const attachments = (msg.attachments && msg.attachments.length
      ? msg.attachments
      : msg === last ? pendingAttachments : []) || [];
    out.push(shapeUserMessage(msg.content, attachments));
  }
  return out;
}

function shapeUserMessage(text, attachments) {
  const images = (attachments || []).filter((a) => a.kind === 'image' && a.dataUrl);
  const files = (attachments || []).filter((a) => a.kind === 'text' && a.text);

  let body = text || '';
  for (const file of files) {
    body += (body ? '\n\n' : '') + 'Файл «' + file.name + '»:\n```\n' + file.text + '\n```';
  }
  if (!images.length) return { role: 'user', content: body };

  return {
    role: 'user',
    content: [
      { type: 'text', text: body || 'Опиши, что на изображении.' },
      ...images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
    ],
  };
}
// Ограничиваем текст истории и суммарный объём данных изображений.
export function trimHistory(messages, budget = 12000, attachmentBudget = 26 * 1024 * 1024) {
  const history = messages.filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.error && m.content));
  let total = 0;
  let attachmentTotal = 0;
  const kept = [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    const textSize = (msg.content || '').length + 64 + (msg.attachments || [])
      .filter((att) => att.kind === 'text')
      .reduce((sum, att) => sum + String(att.text || '').length, 0);
    const attachmentSize = (msg.attachments || [])
      .filter((att) => att.kind === 'image')
      .reduce((sum, att) => sum + String(att.dataUrl || '').length, 0);
    if (kept.length && (total + textSize > budget || attachmentTotal + attachmentSize > attachmentBudget)) break;
    kept.unshift(msg);
    total += textSize;
    attachmentTotal += attachmentSize;
  }
  // История обязана начинаться с сообщения пользователя.
  while (kept.length && kept[0].role !== 'user') kept.shift();
  return kept;
}



/* ---------------------------------------------------------- support chat -- */

export function fetchSupportChat() {
  return requestJson('/api/support/chat', { headers: { Accept: 'application/json' } });
}

export function sendSupportPresence(typing, active = true) {
  return requestJson('/api/support/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ typing: Boolean(typing), active: Boolean(active) }),
  });
}

const SUPPORT_MEDIA_MIME_BY_EXTENSION = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};

export function supportAttachmentMime(file) {
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'].includes(file.type)) return file.type;
  const extension = String(file.name || '').split('.').pop().toLowerCase();
  return SUPPORT_MEDIA_MIME_BY_EXTENSION[extension] || '';
}

export function uploadSupportAttachment(file) {
  const mime = supportAttachmentMime(file);
  if (!mime) return Promise.reject(new Error('Поддерживаются JPG, PNG, GIF, WebP, MP4, MOV и WebM.'));
  return requestJson('/api/support/upload', {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      'X-Support-File-Type': mime,
      'X-Support-File-Name': encodeURIComponent(String(file.name || 'файл').slice(0, 180)),
      Accept: 'application/json',
    },
    body: file,
  });
}

export function sendSupportMessage(message, attachments = []) {
  return requestJson('/api/support/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ message, attachments: attachments.map((attachment) => attachment.id) }),
  });
}



export function editSupportMessage(messageId, message) {
  return requestJson('/api/support/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ messageId, message }),
  });
}

export function linkSupportTelegram(initData) {
  return requestJson('/api/support/telegram-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ initData }),
  });
}
