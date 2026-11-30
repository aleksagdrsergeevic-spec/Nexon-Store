// Локальное хранилище: диалоги и настройки интерфейса.
// Всё лежит в localStorage этого браузера; история не синхронизируется с сервером.

const KEY = 'noxen.store.v1';
const LEGACY_KEY = 'nexon.store.v1';
const SCHEMA = 1;

function emptyState() {
  return {
    schema: SCHEMA,
    chats: [],
    activeChatId: null,
    settings: {
      model: '',
      mode: 'chat',
      connection: { provider: 'Noxen' },
      sendOnEnter: true,
    },
  };
}

function readRaw() {
  try {
    const currentRaw = localStorage.getItem(KEY);
    const legacyRaw = localStorage.getItem(LEGACY_KEY);
    const raw = currentRaw || legacyRaw;
    if (!raw) return emptyState();
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return emptyState();
    const base = emptyState();
    const legacyConnection = data.settings && data.settings.connection;
    const state = {
      schema: SCHEMA,
      chats: Array.isArray(data.chats) ? data.chats.filter(isChat).map(normalizeChat) : [],
      activeChatId: typeof data.activeChatId === 'string' ? data.activeChatId : null,
      settings: {
        ...base.settings,
        ...(data.settings && typeof data.settings === 'object' ? data.settings : {}),
        connection: { provider: 'Noxen' },
      },
    };
    const removeLegacyCredentials = legacyConnection && (legacyConnection.key || legacyConnection.base);
    if (!currentRaw || removeLegacyCredentials) {
      try {
        if (legacyRaw) localStorage.removeItem(LEGACY_KEY);
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch (err) {
        if (!currentRaw && legacyRaw && !localStorage.getItem(LEGACY_KEY)) {
          try { localStorage.setItem(LEGACY_KEY, legacyRaw); } catch (restoreErr) { /* сохранение недоступно */ }
        }
      }
    } else if (legacyRaw) {
      try { localStorage.removeItem(LEGACY_KEY); } catch (err) { /* кэш не влияет на работу */ }
    }
    return state;
  } catch (err) {
    return emptyState();
  }
}

function isChat(chat) {
  return chat && typeof chat === 'object' && typeof chat.id === 'string';
}

function normalizeChat(chat) {
  return {
    id: chat.id,
    title: typeof chat.title === 'string' && chat.title.trim() ? chat.title : 'Новый диалог',
    model: typeof chat.model === 'string' ? chat.model : '',
    mode: chat.mode === 'image' ? 'image' : chat.mode === 'code' ? 'code' : 'chat',
    createdAt: Number(chat.createdAt) || Date.now(),
    updatedAt: Number(chat.updatedAt) || Date.now(),
    messages: Array.isArray(chat.messages) ? chat.messages.filter(isMessage).map(normalizeMessage) : [],
  };
}

function isMessage(msg) {
  return msg && typeof msg === 'object' && typeof msg.id === 'string';
}

function normalizeMessage(msg) {
  return {
    id: msg.id,
    role: msg.role === 'assistant' ? 'assistant' : 'user',
    content: typeof msg.content === 'string' ? msg.content : '',
    model: typeof msg.model === 'string' ? msg.model : '',
    createdAt: Number(msg.createdAt) || Date.now(),
    attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
    rating: msg.rating === 'up' || msg.rating === 'down' ? msg.rating : null,
    error: msg.error ? { message: String(msg.error.message || ''), retryable: msg.error.retryable !== false } : null,
    note: typeof msg.note === 'string' ? msg.note : '',
    usage: msg.usage && typeof msg.usage === 'object' ? msg.usage : null,
    status: msg.status === 'streaming' ? 'streaming' : 'done',
  };
}

let cache = null;
let writeTimer = 0;

export const store = {
  get state() {
    if (!cache) cache = readRaw();
    return cache;
  },

  flush() {
    if (!cache) return;
    clearTimeout(writeTimer);
    writeTimer = 0;
    try {
      // Стримящееся сообщение сохраняем уже завершённым: после перезагрузки
      // оно не должно висеть в состоянии загрузки.
      const snapshot = {
        ...cache,
        chats: cache.chats.map((chat) => ({
          ...chat,
          messages: chat.messages.map((msg) => (msg.status === 'streaming' ? { ...msg, status: 'done' } : msg)),
        })),
      };
      localStorage.setItem(KEY, JSON.stringify(snapshot));
    } catch (err) {
      /* переполнение квоты: молча пропускаем, данные в памяти остаются */
    }
  },

  save() {
    if (writeTimer) return;
    writeTimer = setTimeout(() => {
      writeTimer = 0;
      store.flush();
    }, 250);
  },

  /* ------------------------------------------------------------- chats -- */

  chats() {
    return store.state.chats.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  },

  chat(id) {
    return store.state.chats.find((chat) => chat.id === id) || null;
  },

  activeChat() {
    const { activeChatId } = store.state;
    return activeChatId ? store.chat(activeChatId) : null;
  },

  setActive(id) {
    store.state.activeChatId = id;
    store.save();
  },

  createChat({ model = '' } = {}) {
    const chat = normalizeChat({ id: 'chat-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), model });
    store.state.chats.unshift(chat);
    store.state.activeChatId = chat.id;
    store.save();
    return chat;
  },

  removeChat(id) {
    const index = store.state.chats.findIndex((chat) => chat.id === id);
    if (index < 0) return;
    store.state.chats.splice(index, 1);
    if (store.state.activeChatId === id) {
      store.state.activeChatId = store.chats()[0] ? store.chats()[0].id : null;
    }
    store.flush();
  },

  clearChats() {
    store.state.chats = [];
    store.state.activeChatId = null;
    store.flush();
  },

  renameChat(id, title) {
    const chat = store.chat(id);
    if (!chat) return;
    const clean = String(title || '').trim().slice(0, 80);
    chat.title = clean || 'Новый диалог';
    chat.updatedAt = Date.now();
    store.flush();
  },

  touchChat(id) {
    const chat = store.chat(id);
    if (chat) chat.updatedAt = Date.now();
  },

  /* ----------------------------------------------------------- messages -- */

  addMessage(chatId, message) {
    const chat = store.chat(chatId);
    if (!chat) return null;
    const msg = normalizeMessage(message);
    chat.messages.push(msg);
    chat.updatedAt = Date.now();
    store.save();
    return msg;
  },

  message(chatId, messageId) {
    const chat = store.chat(chatId);
    return chat ? chat.messages.find((m) => m.id === messageId) || null : null;
  },

  updateMessage(chatId, messageId, patch) {
    const msg = store.message(chatId, messageId);
    if (!msg) return null;
    Object.assign(msg, patch);
    store.save();
    return msg;
  },

  removeMessage(chatId, messageId) {
    const chat = store.chat(chatId);
    if (!chat) return;
    const index = chat.messages.findIndex((m) => m.id === messageId);
    if (index >= 0) chat.messages.splice(index, 1);
    store.save();
  },

  removeAfter(chatId, messageId) {
    const chat = store.chat(chatId);
    if (!chat) return;
    const index = chat.messages.findIndex((m) => m.id === messageId);
    if (index >= 0) chat.messages.length = index + 1;
    store.save();
  },

  /* ----------------------------------------------------------- settings -- */

  settings() {
    return store.state.settings;
  },

  setSetting(key, value) {
    store.state.settings[key] = value;
    store.save();
  },

  setConnection() {
    store.state.settings.connection = { provider: 'Noxen' };
    store.save();
  },

  /* ---------------------------------------------------------- aggregate -- */

  stats() {
    let requests = 0;
    let assistantChars = 0;
    let userChars = 0;
    const models = new Map();
    let lastAt = 0;
    for (const chat of store.state.chats) {
      for (const msg of chat.messages) {
        if (msg.role === 'assistant' && !msg.error) {
          requests += 1;
          assistantChars += msg.content.length;
          if (msg.model) models.set(msg.model, (models.get(msg.model) || 0) + 1);
          lastAt = Math.max(lastAt, msg.createdAt);
        } else if (msg.role === 'user') {
          userChars += msg.content.length;
        }
      }
    }
    const top = [...models.entries()].sort((a, b) => b[1] - a[1])[0] || null;
    return {
      chats: store.state.chats.length,
      requests,
      chars: assistantChars + userChars,
      topModel: top ? top[0] : '',
      lastAt,
      models: models.size,
    };
  },
};

export function exportAll() {
  const payload = {
    app: 'Noxen Store',
    exportedAt: new Date().toISOString(),
    chats: store.state.chats,
    settings: { model: store.state.settings.model, mode: store.state.settings.mode },
  };
  return JSON.stringify(payload, null, 2);
}

export function importAll(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.chats)) throw new Error('Файл не похож на экспорт Noxen Store');
  const added = [];
  for (const chat of data.chats) {
    if (!isChat(chat)) continue;
    const normalized = normalizeChat({ ...chat, id: 'chat-' + Math.random().toString(36).slice(2, 10) });
    store.state.chats.push(normalized);
    added.push(normalized);
  }
  store.flush();
  return added.length;
}
