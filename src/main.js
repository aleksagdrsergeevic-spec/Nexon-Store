// Роутер и состояние приложения: маршрут в hash, загрузка моделей,
// статус подключения, единая навигация. Экраны монтируются в #viewport.

import { $, toast, trackViewport } from './dom.js';
import { store } from './store.js';
import { loadModels, modelState, pickDefault, compactName, resetModels } from './models.js';
import { refreshUsage, resetUsage } from './usage.js';
import { startTurn } from './conversation.js';
import { bottomNav } from './components/bottom-nav.js';
import { homeScreen } from './screens/home.js';
import { chatScreen } from './screens/chat.js';
import { ideasScreen } from './screens/ideas.js';
import { createScreen } from './screens/create.js';
import { historyScreen } from './screens/history.js';
import { profileScreen } from './screens/profile.js';
import { openHistoryDrawer } from './dialogs.js';
import { openModelSheet } from './components/model-selector.js';

const viewport = $('#viewport');
const routeHistory = [];
let telegramBackButton = null;

const appState = {
  status: { ready: false, hasKey: false, base: 'https://noxen.us/v1' },
  mount: null,
  draft: '',
};

/* ---------------------------------------------------------------- router -- */

function parseHash() {
  const raw = (location.hash || '#/home').replace(/^#\/?/, '');
  const [name, param] = raw.split('/');
  if (name === 'chat' && param) return { name: 'chat', chatId: decodeURIComponent(param) };
  if (['home', 'ideas', 'create', 'history', 'profile'].includes(name)) return { name, chatId: null };
  return { name: 'home', chatId: null };
}

function go(path) {
  const next = '#' + path;
  if (location.hash === next) {
    render();
    return;
  }
  routeHistory.push(location.hash || '#/home');
  location.hash = next;
}

function telegramBack() {
  const previous = routeHistory.pop();
  if (previous && previous !== location.hash) {
    location.hash = previous;
    return;
  }
  go('/home');
}

function setupTelegram() {
  const webApp = window.Telegram && window.Telegram.WebApp;
  if (!webApp) return;

  try {
    webApp.ready();
    webApp.expand();
  } catch (err) {
    /* обычный браузер или старая версия Telegram */
  }

  try {
    if (typeof webApp.setHeaderColor === 'function') webApp.setHeaderColor('#08070b');
    if (typeof webApp.setBackgroundColor === 'function') webApp.setBackgroundColor('#08070b');
  } catch (err) {
    /* оформление не должно мешать работе Web App */
  }

  telegramBackButton = webApp.BackButton || null;
  if (telegramBackButton) {
    try {
      telegramBackButton.onClick(telegramBack);
    } catch (err) {
      telegramBackButton = null;
    }
  }
}

function syncTelegramBackButton(route) {
  if (!telegramBackButton) return;
  if (route.name === 'home') telegramBackButton.hide();
  else telegramBackButton.show();
}

function openChat(chatId) {
  store.setActive(chatId);
  go('/chat/' + encodeURIComponent(chatId));
}

function newChat(mode) {
  const chat = store.createChat({ model: store.settings().model });
  if (mode) {
    chat.mode = mode;
    store.save();
  }
  store.setActive(chat.id);
  go('/chat/' + encodeURIComponent(chat.id));
}

// Из «Создать»: создаём диалог и сразу отправляем введённое.
function sendIntoNewChat(mode, payload) {
  const chat = store.createChat({ model: store.settings().model });
  chat.mode = mode || 'chat';
  store.setActive(chat.id);

  const message = {
    id: 'msg-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    role: 'user',
    content: (payload && payload.text) || '',
    attachments: (payload && payload.attachments) || [],
    createdAt: Date.now(),
  };

  const customTitle = (payload && payload.title || '').trim();
  if (!message.content && !message.attachments.length) {
    if (customTitle) store.renameChat(chat.id, customTitle);
    go('/chat/' + encodeURIComponent(chat.id));
    return;
  }

  store.addMessage(chat.id, message);
  const source = (message.content || '').replace(/\s+/g, ' ').trim();
  chat.title = customTitle || (source
    ? (source.length > 48 ? source.slice(0, 48).trim() + '…' : source)
    : (message.attachments[0] && message.attachments[0].name) || 'Новый диалог');
  store.save();

  go('/chat/' + encodeURIComponent(chat.id));
  startTurn(chat.id);
}

/* ------------------------------------------------------------- statuses -- */

async function refreshStatus() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error('status ' + response.status);
    const data = await response.json();
    appState.status = {
      ready: Boolean(data.ready),
      hasKey: Boolean(data.hasKey),
      base: 'https://noxen.us/v1',
    };
  } catch (err) {
    appState.status = { ready: false, hasKey: false, base: 'https://noxen.us/v1' };
  }
  return appState.status;
}

async function ensureModels() {
  if (!appState.status.hasKey) {
    resetModels();
    if (store.settings().model) store.setSetting('model', '');
    return;
  }
  await loadModels(true);
  const current = store.settings().model;
  const known = modelState.list.some((model) => model.id === current);
  if (!current || !known) {
    const next = pickDefault(modelState.list, current);
    if (next !== current) store.setSetting('model', next);
  }
}

/* ---------------------------------------------------------------- mount -- */

function unmount() {
  if (appState.mount && appState.mount.destroy) {
    try {
      appState.mount.destroy();
    } catch (err) {
      /* экран уже снят */
    }
  }
  appState.mount = null;
  viewport.innerHTML = '';
}

function mount(screen, navKey) {
  viewport.innerHTML = '';
  viewport.appendChild(screen.view);
  appState.mount = screen;
  bottomNav(navKey, navigate);
}

function render() {
  const route = parseHash();
  syncTelegramBackButton(route);
  unmount();

  if (route.name === 'chat') {
    const chat = store.chat(route.chatId);
    if (!chat) {
      go('/home');
      return;
    }
    store.setActive(chat.id);
    const draft = appState.draft;
    appState.draft = '';
    const screen = chatScreen({
      chatId: chat.id,
      draft,
      onNewChat: () => newChat(),
      onNavigateHistory: (id) => openChat(id),
      onOpenProfile: () => go('/profile'),
    });
    if (!screen) {
      go('/home');
      return;
    }
    mount(screen, null);
    return;
  }

  if (route.name === 'home') {
    mount(homeScreen({
      status: appState.status,
      onStart: (kind) => newChat(kind),
      onOpenIdeas: () => go('/ideas'),
      onOpenProfile: () => go('/profile'),
    }), 'home');
    return;
  }

  if (route.name === 'ideas') {
    mount(ideasScreen({
      status: appState.status,
      onUse: (text) => {
        // текст подставляется в композер нового чата, отправляет пользователь
        appState.draft = text;
        newChat('chat');
      },
    }), 'ideas');
    return;
  }

  if (route.name === 'create') {
    mount(createScreen({
      status: appState.status,
      onStart: (kind, payload) => sendIntoNewChat(kind, payload),
      onOpenChat: (id) => openChat(id),
      onOpenProfile: () => go('/profile'),
    }), 'create');
    return;
  }

  if (route.name === 'history') {
    mount(historyScreen({
      onOpenChat: (id) => openChat(id),
      onOpenProfile: () => go('/profile'),
    }), 'history');
    return;
  }

  if (route.name === 'profile') {
    mount(profileScreen({
      status: appState.status,
      onReloadStatus: async () => {
        resetModels();
        resetUsage('Обновляем подключение Noxen…');
        await refreshStatus();
        await ensureModels();
        if (appState.status.hasKey) await refreshUsage();
        else resetUsage('Подключите API-ключ Noxen.');
        render();
      },
      onPickModel: () => {
        openModelSheet({
          currentId: store.settings().model,
          onPick: (id) => {
            store.setSetting('model', id);
            render();
            toast('Модель: ' + compactName(id));
          },
        });
      },
      onClearHistory: () => render(),
    }), 'profile');
  }
}

function navigate(key) {
  go('/' + key);
}

/* ------------------------------------------------------------- bootstrap -- */

async function boot() {
  setupTelegram();
  trackViewport();
  await refreshStatus();
  await ensureModels();
  if (appState.status.hasKey) await refreshUsage();
  else resetUsage('Подключите API-ключ Noxen.');

  if (!location.hash) location.hash = '#/home';
  window.addEventListener('hashchange', render);
  render();

  window.addEventListener('noxen:error', (event) => {
    if (event.detail && event.detail.message) toast(event.detail.message, 'error');
  });

  window.addEventListener('online', () => toast('Соединение восстановлено'));
  window.addEventListener('offline', () => toast('Нет сети — ответы не придут до подключения', 'error'));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (appState.status.hasKey && !modelState.list.length) {
      loadModels(true).then(() => {
        if (appState.mount && appState.mount.input && appState.mount.input.refreshModel) {
          appState.mount.input.refreshModel();
        }
      });
    }
  });
}

window.noxenOpenHistory = () => openHistoryDrawer({
  activeId: store.state.activeChatId,
  onPick: openChat,
  onNew: () => newChat(),
});

function startIntroCode(canvas) {
  const context = canvas && canvas.getContext('2d');
  if (!context) return () => {};

  const glyphs = '01アイウエオカキクケコサシスセソ{}[]<>/\\=+-';
  const fontSize = 15;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let columns = [];
  let frame = 0;
  let active = true;

  const resize = () => {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    columns = Array.from({ length: Math.ceil(width / 21) }, (_, index) => ({
      x: index * 21 + 3,
      y: Math.random() * height,
      speed: 5 + Math.random() * 6,
    }));
  };

  const draw = () => {
    if (!active) return;
    context.fillStyle = 'rgba(8, 7, 11, 0.16)';
    context.fillRect(0, 0, width, height);
    context.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
    context.textAlign = 'center';
    context.textBaseline = 'top';

    for (const column of columns) {
      const glyph = glyphs[Math.floor(Math.random() * glyphs.length)];
      const centerDistance = Math.abs(column.x - width / 2) / Math.max(width / 2, 1);
      const alpha = (0.12 + Math.random() * 0.2) * (0.42 + centerDistance * 0.58);
      context.fillStyle = Math.random() > 0.93
        ? 'rgba(215, 204, 255, ' + alpha.toFixed(2) + ')'
        : 'rgba(153, 220, 190, ' + alpha.toFixed(2) + ')';
      context.fillText(glyph, column.x, column.y);
      column.y += column.speed;
      if (column.y > height + fontSize) {
        column.y = -fontSize - Math.random() * height * 0.2;
        column.speed = 5 + Math.random() * 6;
      }
    }

    if (!reducedMotion) frame = window.requestAnimationFrame(draw);
  };

  resize();
  window.addEventListener('resize', resize, { passive: true });
  draw();

  return () => {
    active = false;
    window.cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
  };
}

const introSplash = document.getElementById('introSplash');
if (introSplash) {
  const stopIntroCode = startIntroCode(document.getElementById('introCode'));
  window.setTimeout(() => introSplash.classList.add('is-closing'), 1320);
  window.setTimeout(() => {
    introSplash.remove();
    stopIntroCode();
  }, 1500);
}

boot();
