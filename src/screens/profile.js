// Экран «Профиль»: подключение к шлюзу, модель по умолчанию, данные и справка.

import { el, relativeTime, formatNum, toast } from '../dom.js';
import { icon } from '../icons.js';
import { store, exportAll } from '../store.js';
import { modelState, compactName } from '../models.js';
import { openConnectionSheet } from '../dialogs.js';
import { confirmSheet, openSheet } from '../sheets.js';

function row({ iconName, title, sub, value, onClick, danger, right }) {
  // Без обработчика это не кнопка, а строка с данными — не притворяемся кнопкой.
  const node = onClick
    ? el('button', { class: 'row' + (danger ? ' row--danger' : ''), type: 'button' })
    : el('div', { class: 'row' + (danger ? ' row--danger' : '') });
  const iconWrap = el('span', { class: 'row-icon' });
  iconWrap.innerHTML = icon(iconName, 17);
  node.append(iconWrap, el('div', { class: 'row-main' }, [
    el('div', { class: 'row-title', text: title }),
    sub ? el('div', { class: 'row-sub', text: sub }) : null,
  ]));
  if (value) node.appendChild(el('span', { class: 'row-value', text: value }));
  if (right) node.appendChild(right);
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

export function profileScreen({ status, onReloadStatus, onPickModel, onClearHistory }) {
  const view = el('section', { class: 'view' });
  const body = el('div', { class: 'profile' });

  const head = el('div', { class: 'history-head' });
  head.appendChild(el('h1', { class: 'screen-title', text: 'Профиль' }));
  body.appendChild(head);

  const brand = el('div', { class: 'card', style: 'margin-bottom:18px' }, [
    el('div', { class: 'profile-brand' }, [
      el('span', { class: 'logo-mark', text: 'N' }),
      el('div', {}, [
        el('div', { class: 'profile-name', text: 'Nexon Store' }),
        el('div', { class: 'profile-sub', text: 'AI-чат поверх вашего шлюза моделей' }),
      ]),
    ]),
  ]);
  body.appendChild(brand);

  /* подключение */
  const connSection = el('div', { class: 'section' });
  connSection.appendChild(el('div', { class: 'section-title', text: 'Подключение' }));

  const conn = store.settings().connection;
  const connCard = el('div', { class: 'card' });

  const statusRow = el('div', { class: 'row' });
  const dot = el('span', { class: 'dot ' + (status.ready ? 'dot--ok' : 'dot--bad') });
  statusRow.append(
    el('span', { class: 'row-icon', style: 'background:transparent' }, [dot]),
    el('div', { class: 'row-main' }, [
      el('div', { class: 'row-title', text: status.ready ? 'Шлюз подключён' : 'Шлюз не подключён' }),
      el('div', { class: 'row-sub', text: status.base || 'адрес не задан' }),
    ]),
  );
  connCard.appendChild(statusRow);

  connCard.appendChild(row({
    iconName: 'key',
    title: 'Адрес и ключ API',
    sub: status.serverConfigured ? 'Заданы на сервере в переменных окружения' : (conn.key ? 'Ключ сохранён в этом браузере' : 'Ключ не задан'),
    value: modelState.list.length ? modelState.list.length + ' мод.' : '',
    onClick: () => openConnectionSheet({
      status,
      onSaved: () => {
        // статус и модели перезапросим целиком: экран перерисуется из main
        if (onReloadStatus) onReloadStatus();
        else paintStatus();
      },
    }),
  }));

  connCard.appendChild(row({
    iconName: 'refresh',
    title: 'Обновить список моделей',
    sub: modelState.error || modelState.message || (modelState.loadedAt ? 'Обновлено ' + relativeTime(modelState.loadedAt) : 'Ещё не загружались'),
    onClick: async () => {
      const { loadModels } = await import('../models.js');
      const btnRow = connCard.querySelectorAll('.row')[2];
      const previous = btnRow.querySelector('.row-sub');
      if (previous) previous.textContent = 'Загружаем…';
      const state = await loadModels(true);
      if (previous) previous.textContent = state.error || (state.list.length + ' моделей · ' + relativeTime(Date.now()));
      toast(state.list.length ? 'Модели обновлены: ' + state.list.length : (state.error || 'Модели не найдены'), state.list.length ? 'success' : 'error');
      paintStatus();
    },
  }));

  connSection.appendChild(connCard);
  body.appendChild(connSection);

  /* модель */
  const modelSection = el('div', { class: 'section' });
  modelSection.appendChild(el('div', { class: 'section-title', text: 'Модель по умолчанию' }));
  const modelCard = el('div', { class: 'card' });
  modelCard.appendChild(row({
    iconName: 'slab',
    title: 'Модель',
    sub: store.settings().model || 'не выбрана',
    value: compactName(store.settings().model),
    onClick: onPickModel,
  }));
  modelCard.appendChild(row({
    iconName: 'code',
    title: 'Режим нового диалога',
    sub: 'Код · Чат · Картинка',
    value: store.settings().mode === 'code' ? 'Код' : store.settings().mode === 'image' ? 'Картинка' : 'Чат',
    onClick: () => {
      const order = ['chat', 'code', 'image'];
      const labels = { chat: 'Чат', code: 'Код', image: 'Картинка' };
      const next = order[(order.indexOf(store.settings().mode) + 1) % order.length];
      store.setSetting('mode', next);
      toast('Режим: ' + labels[next]);
      paintStatus();
    },
  }));
  modelSection.appendChild(modelCard);
  body.appendChild(modelSection);

  /* данные */
  const dataSection = el('div', { class: 'section' });
  dataSection.appendChild(el('div', { class: 'section-title', text: 'Данные' }));
  const dataCard = el('div', { class: 'card' });
  dataCard.appendChild(row({
    iconName: 'coins',
    title: 'Статистика',
    sub: store.state.chats.length + ' диалогов · ' + store.stats().requests + ' ответов',
    value: '≈' + formatNum(store.stats().tokens) + ' ток.',
  }));
  dataCard.appendChild(row({
    iconName: 'download',
    title: 'Экспортировать диалоги',
    sub: 'JSON-файл со всей историей',
    onClick: () => {
      if (!store.state.chats.length) {
        toast('История пуста', 'error');
        return;
      }
      const blob = new Blob([exportAll()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'nexon-store-chats.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Файл сформирован', 'success');
    },
  }));
  dataCard.appendChild(row({
    iconName: 'trash',
    title: 'Очистить историю',
    sub: 'Удалить все диалоги с этого устройства',
    danger: true,
    onClick: async () => {
      const ok = await confirmSheet({
        title: 'Очистить историю?',
        message: 'Все диалоги и сообщения будут удалены с этого устройства. Экспорт лучше сделать заранее.',
        confirmLabel: 'Очистить',
        danger: true,
      });
      if (!ok) return;
      store.clearChats();
      toast('История очищена');
      onClearHistory && onClearHistory();
      paintStatus();
    },
  }));
  dataSection.appendChild(dataCard);
  body.appendChild(dataSection);

  /* о приложении */
  const aboutSection = el('div', { class: 'section' });
  aboutSection.appendChild(el('div', { class: 'section-title', text: 'О приложении' }));
  const aboutCard = el('div', { class: 'card' });
  aboutCard.appendChild(row({
    iconName: 'alert',
    title: 'Как это работает',
    sub: 'Запросы идут в ваш OpenAI-совместимый шлюз',
    onClick: () => openSheet({
      title: 'Как это работает',
      body: el('div', { style: 'padding:4px 12px 10px;font-size:13.5px;line-height:1.6;color:var(--text-soft)' }, [
        el('p', { text: 'Nexon Store — клиент к OpenAI-совместимому API. Адрес и ключ шлюза задаются на сервере приложения или вводятся вами в «Подключении».' }),
        el('p', { text: 'Список моделей запрашивается у шлюза на лету: /v1/models и публичный каталог /api/models. Модель из этого списка уходит в каждом запросе.' }),
        el('p', { text: 'Ответы стримятся по SSE и показываются по мере генерации. Остановка прерывает запрос на сервере.' }),
        el('p', { text: 'История диалогов хранится только в этом браузере (localStorage) — на сервер она не уходит и между устройствами не синхронизируется.' }),
        el('p', { text: 'Вложения: изображения уходят как image_url в формате OpenAI vision, текстовые файлы вставляются в текст сообщения. Другие форматы отклоняются, модель их не получает.' }),
      ]),
    }),
  }));
  aboutCard.appendChild(row({
    iconName: 'clock',
    title: 'Версия',
    value: '1.0.0',
  }));
  aboutSection.appendChild(aboutCard);
  body.appendChild(aboutSection);

  const version = el('p', { class: 'home-note', text: 'Данные не уходят третьим лицам, кроме запросов к вашему шлюзу моделей.' });
  body.appendChild(version);

  function paintStatus() {
    const ready = status.ready;
    dot.className = 'dot ' + (ready ? 'dot--ok' : 'dot--bad');
    const titleEl = statusRow.querySelector('.row-title');
    const subEl = statusRow.querySelector('.row-sub');
    if (titleEl) titleEl.textContent = ready ? 'Шлюз подключён' : 'Шлюз не подключён';
    if (subEl) subEl.textContent = status.base || 'адрес не задан';
    const modeRow = modelCard.querySelectorAll('.row')[1];
    if (modeRow) {
      const value = modeRow.querySelector('.row-value');
      if (value) value.textContent = store.settings().mode === 'code' ? 'Код' : store.settings().mode === 'image' ? 'Картинка' : 'Чат';
    }
  }

  view.appendChild(body);
  return { view, repaint: paintStatus };
}
