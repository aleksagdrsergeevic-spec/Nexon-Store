// Один ход диалога: реальный поток Noxen, остановка, повтор, автоназвание.
// Живёт вне view — переход по экранам не убивает генерацию, а вернувшись в чат
// интерфейс снова подписывается на уже идущий поток.

import { store } from './store.js';
import { streamChat, trimHistory } from './api.js';
import { findModel } from './models.js';
import { refreshUsage } from './usage.js';

const turns = new Map(); // chatId -> активный ход: { messageId, abort, stopped }
const subscribers = new Map(); // chatId -> Set(listener), живут дольше одного хода

const SYSTEM_PROMPTS = {
  code: 'Ты помогаешь с кодом. Отвечай по делу, используй блоки кода с указанием языка и коротко поясняй решения.',
  image: 'Пользователь присылает изображение. Опиши его и ответь на вопрос по нему. Не выдумывай деталей, которых не видно.',
};

export function isGenerating(chatId) {
  return turns.has(chatId);
}

export function activeMessageId(chatId) {
  const turn = turns.get(chatId);
  return turn ? turn.messageId : null;
}

/**
 * Подписка на события чата. Живёт независимо от текущего хода, поэтому экран,
 * смонтированный до отправки, получит и 'start', и все 'delta'.
 */
export function subscribeTurn(chatId, listener) {
  if (!subscribers.has(chatId)) subscribers.set(chatId, new Set());
  subscribers.get(chatId).add(listener);
  return () => {
    const set = subscribers.get(chatId);
    if (!set) return;
    set.delete(listener);
    if (!set.size) subscribers.delete(chatId);
  };
}

export function stopTurn(chatId) {
  const turn = turns.get(chatId);
  if (!turn) return;
  turn.stopped = true;
  try {
    turn.abort();
  } catch (err) {
    /* уже закрыт */
  }
}

function emit(turn, event) {
  const set = subscribers.get(turn.chatId);
  if (!set) return;
  for (const listener of [...set]) {
    try {
      listener(event);
    } catch (err) {
      /* слушатель отвалился — не рушим генерацию */
    }
  }
}

function scheduleEmit(turn, type) {
  if (turn.emitTimer) return;
  turn.emitTimer = setTimeout(() => {
    turn.emitTimer = 0;
    const msg = store.message(turn.chatId, turn.messageId);
    if (msg) {
      store.save();
      emit(turn, { type, message: msg });
    }
  }, 32);
}

function autoTitle(chat) {
  if (chat.title && chat.title !== 'Новый диалог') return;
  const firstUser = chat.messages.find((m) => m.role === 'user');
  if (!firstUser) return;
  const source = (firstUser.content || '').replace(/\s+/g, ' ').trim();
  if (!source) {
    if (firstUser.attachments && firstUser.attachments.length) {
      chat.title = firstUser.attachments[0].name || 'Изображение';
    }
    return;
  }
  chat.title = source.length > 48 ? source.slice(0, 48).trim() + '…' : source;
}

/**
 * Запускает генерацию ответа в чате. Возвращает true, если запрос ушёл.
 */
export function startTurn(chatId) {
  if (turns.has(chatId)) return false;

  const chat = store.chat(chatId);
  if (!chat) return false;

  const model = chat.model || store.settings().model;
  if (!model) {
    emitErrorOnce(chatId, 'Не выбрана модель. Откройте селектор моделей.');
    return false;
  }

  const modelInfo = findModel(model);
  if (modelInfo && modelInfo.available === false) {
    emitErrorOnce(chatId, 'Модель «' + model + '» недоступна в каталоге Noxen. Выберите другую.');
    return false;
  }

  autoTitle(chat);

  const assistant = store.addMessage(chatId, {
    id: 'msg-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    role: 'assistant',
    content: '',
    model,
    status: 'streaming',
    createdAt: Date.now(),
  });

  const turn = {
    chatId,
    messageId: assistant.id,
    stopped: false,
    emitTimer: 0,
    abort: () => {},
  };
  turns.set(chatId, turn);

  // история без только что созданного пустого ответа
  const history = chat.messages.filter((msg) => msg.id !== assistant.id);
  let messages = trimHistory(history);

  const mode = chat.mode || 'chat';
  const system = SYSTEM_PROMPTS[mode];
  if (system) messages = [{ id: 'system', role: 'system', content: system }, ...messages];

  // streamChat ждёт role/content; вложения уже лежат в сообщениях истории
  const payload = messages.map((msg) => ({ role: msg.role, content: msg.content, attachments: msg.attachments }));

  const started = Date.now();

  const session = streamChat({
    chatId,
    model,
    messages: payload,
    onDelta: (piece) => {
      const msg = store.message(chatId, assistant.id);
      if (!msg) return;
      msg.content += piece;
      scheduleEmit(turn, 'delta');
    },
    onDone: (result) => {
      const msg = store.message(chatId, assistant.id);
      if (!msg) return finish(turn);
      if (!msg.content && result && result.content) msg.content = result.content;
      msg.status = 'done';
      if (turn.stopped && msg.content.trim()) msg.note = 'Генерация остановлена';
      if (!msg.content.trim()) {
        if (turn.stopped) {
          store.removeMessage(chatId, assistant.id);
        } else {
          msg.error = { message: 'Модель вернула пустой ответ. Попробуйте другую модель или повторите запрос.', retryable: true };
        }
      }
      if (result && result.usage) {
        msg.usage = {
          prompt_tokens: result.usage.prompt_tokens,
          completion_tokens: result.usage.completion_tokens,
        };
      }
      store.touchChat(chatId);
      store.flush();
      refreshUsage();
      emit(turn, { type: 'done', message: msg, elapsed: Date.now() - started });
      finish(turn);
    },
    onError: (err) => {
      const msg = store.message(chatId, assistant.id);
      if (msg) {
        msg.status = 'done';
        if (turn.stopped) {
          if (!msg.content) store.removeMessage(chatId, assistant.id);
          else msg.note = 'Генерация остановлена';
        } else {
          msg.error = { message: friendlyError(err), retryable: true };
        }
      }
      store.flush();
      refreshUsage();
      emit(turn, { type: 'error', message: msg, error: err });
      finish(turn);
    },
  });

  turn.abort = session.abort;
  emit(turn, { type: 'start', message: assistant });

  function finish(currentTurn) {
    if (currentTurn.emitTimer) {
      clearTimeout(currentTurn.emitTimer);
      currentTurn.emitTimer = 0;
    }
    turns.delete(chatId);
    emit(currentTurn, { type: 'finish', message: store.message(chatId, assistant.id) });
  }

  return true;
}

function emitErrorOnce(chatId, message) {
  // Отдельного «невидимого» сообщения не создаём: ошибки конфигурации
  // показываются тостом, а ошибки модели живут в карточке ответа.
  window.dispatchEvent(new CustomEvent('noxen:error', { detail: { chatId, message } }));
}

export function friendlyError(err) {
  const status = err && err.status;
  const text = (err && err.message) || '';
  if (status === 401) return 'Ключ Noxen не принят. Проверьте его в «Профиле» → «Подключение». ' + (text || '');
  if (status === 402) return 'Баланс или лимит Noxen исчерпан. Проверьте остаток единиц в профиле. ' + (text || '');
  if (status === 403) return 'Доступ к этой модели Noxen закрыт для текущего ключа. ' + (text || '');
  if (status === 429) return 'Noxen ограничил частоту запросов или занятость ключа. Подождите и повторите. ' + (text || '');
  if (status === 404) return 'Модель не найдена в каталоге Noxen. Обновите список и выберите доступную модель.';
  if (status >= 500) return 'Noxen ответил ошибкой (' + status + '). Попробуйте повторить запрос. ' + (text || '');
  if (err && err.offline) return 'Нет сети. Проверьте подключение к интернету.';
  if (err && err.name === 'AbortError') return 'Генерация остановлена.';
  return text || 'Не удалось получить ответ. Попробуйте ещё раз.';
}

/* ------------------------------------------------------------- действия -- */

export function regenerate(chatId, messageId) {
  const chat = store.chat(chatId);
  if (!chat) return false;
  // удаляем этот ответ и всё, что после него
  const index = chat.messages.findIndex((m) => m.id === messageId);
  if (index < 0) return false;
  chat.messages.length = index;
  store.flush();
  return startTurn(chatId);
}

export function editUserMessage(chatId, messageId, text) {
  const chat = store.chat(chatId);
  if (!chat) return false;
  const index = chat.messages.findIndex((m) => m.id === messageId);
  if (index < 0) return false;
  const msg = chat.messages[index];
  msg.content = text;
  msg.editedAt = Date.now();
  chat.messages.length = index + 1;
  store.flush();
  return startTurn(chatId);
}

export function retryTurn(chatId, messageId) {
  return regenerate(chatId, messageId);
}
