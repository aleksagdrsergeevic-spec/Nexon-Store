// Экран «Профиль»: подключение Noxen, модель по умолчанию, данные и справка.

import { el, relativeTime, formatNum, toast } from '../dom.js';
import { icon } from '../icons.js';
import { store, exportAll } from '../store.js';
import { modelState, compactName } from '../models.js';
import { openConnectionSheet } from '../dialogs.js';
import { confirmSheet, openSheet } from '../sheets.js';
import { usageState, refreshUsage, subscribeUsage } from '../usage.js';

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
        el('div', { class: 'profile-name', text: 'Noxen Store' }),
        el('div', { class: 'profile-sub', text: 'AI-чат через единый API Noxen' }),
      ]),
    ]),
  ]);
  body.appendChild(brand);

  /* подключение */
  const connSection = el('div', { class: 'section' });
  connSection.appendChild(el('div', { class: 'section-title', text: 'Подключение' }));

  const connCard = el('div', { class: 'card' });

  const statusRow = el('div', { class: 'row' });
  const dot = el('span', { class: 'dot ' + (status.ready ? 'dot--ok' : 'dot--bad') });
  statusRow.append(
    el('span', { class: 'row-icon', style: 'background:transparent' }, [dot]),
    el('div', { class: 'row-main' }, [
      el('div', { class: 'row-title', text: status.hasKey ? 'Noxen подключён' : 'Noxen не подключён' }),
      el('div', { class: 'row-sub', text: 'Фиксированный API: https://noxen.us/v1' }),
    ]),
  );
  connCard.appendChild(statusRow);

  connCard.appendChild(row({
    iconName: 'key',
    title: 'API-ключ Noxen',
    sub: status.hasKey ? 'Подключён; зашифрованно сохранён для этого браузера' : 'Подключите личный ключ nx-…',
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

  /* Баланс берём из Noxen; API отдаёт остаток единиц, а не токенов. */
  const balanceSection = el('div', { class: 'section' });
  balanceSection.appendChild(el('div', { class: 'section-title', text: 'Баланс Noxen' }));
  const balanceCard = el('div', { class: 'card' });
  const balanceRow = row({
    iconName: 'coins',
    title: 'Доступный остаток',
    sub: 'Фактическое значение по текущему API-ключу',
    value: '—',
  });
  const refreshBalanceRow = row({
    iconName: 'refresh',
    title: 'Обновить баланс',
    sub: 'Ещё не запрашивался',
    onClick: async () => {
      await refreshUsage();
      paintUsage();
      toast(usageState.available ? 'Баланс Noxen обновлён' : 'Баланс недоступен', usageState.available ? 'success' : 'error');
    },
  });
  balanceCard.append(balanceRow, refreshBalanceRow);
  balanceSection.appendChild(balanceCard);
  body.appendChild(balanceSection);

  function paintUsage() {
    const value = balanceRow.querySelector('.row-value');
    const subtitle = balanceRow.querySelector('.row-sub');
    const refreshSubtitle = refreshBalanceRow.querySelector('.row-sub');
    if (value) value.textContent = usageState.available
      ? formatNum(usageState.remaining) + ' ед.'
      : usageState.loading ? 'Загрузка…' : '—';
    if (subtitle) subtitle.textContent = usageState.available
      ? 'Остаток единиц Noxen (не расчёт по истории)'
      : (usageState.error || (status.hasKey ? 'Noxen не вернул остаток' : 'Подключите API-ключ Noxen.'));
    if (refreshSubtitle) refreshSubtitle.textContent = usageState.loading
      ? 'Запрашиваем Noxen…'
      : usageState.updatedAt ? 'Обновлено ' + relativeTime(usageState.updatedAt) : 'Нажмите, чтобы запросить остаток';
  }
  const unsubscribeUsage = subscribeUsage(paintUsage);
  paintUsage();
  if (status.hasKey) refreshUsage();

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
    title: 'Статистика истории',
    sub: 'Этот браузер · ' + store.state.chats.length + ' диалогов · ' + store.stats().requests + ' ответов',
    value: formatNum(store.stats().chars) + ' зн.',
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
      link.download = 'noxen-store-chats.json';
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
    sub: 'Все запросы идут через Noxen API',
    onClick: () => openSheet({
      title: 'Как это работает',
      body: el('div', { style: 'padding:4px 12px 10px;font-size:13.5px;line-height:1.6;color:var(--text-soft)' }, [
        el('p', { text: 'Noxen Store использует только Noxen API по фиксированному адресу https://noxen.us/v1. Адрес нельзя изменить в приложении.' }),
        el('p', { text: 'Список доступных текущему ключу моделей загружается из Noxen GET /v1/models. Запросы чата идут на POST /v1/chat/completions.' }),
        el('p', { text: 'API-ключ проверяется через GET /v1/check, затем сохраняется на сервере в зашифрованном виде и привязывается к HttpOnly-cookie этого браузера. Подключение восстанавливается после перезапуска сервера, пока браузер хранит cookie и постоянный том данных сохранён. При отключении ключ удаляется с сервера.' }),
        el('p', { text: 'Полная история приложения хранится в localStorage этого браузера. Для админ-панели сервер дополнительно сохраняет текст отправленных сообщений и ответов на своём диске; изображения в журнал не копируются.' }),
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

  const version = el('p', { class: 'home-note', text: 'Модели доступны через Noxen. Локальная история остаётся в браузере; тексты запросов и ответов также записываются на сервере для админ-панели.' });
  body.appendChild(version);

  function paintStatus() {
    const ready = Boolean(status.hasKey);
    dot.className = 'dot ' + (ready ? 'dot--ok' : 'dot--bad');
    const titleEl = statusRow.querySelector('.row-title');
    const subEl = statusRow.querySelector('.row-sub');
    if (titleEl) titleEl.textContent = ready ? 'Noxen подключён' : 'Noxen не подключён';
    if (subEl) subEl.textContent = 'Фиксированный API: https://noxen.us/v1';
    const modeRow = modelCard.querySelectorAll('.row')[1];
    if (modeRow) {
      const value = modeRow.querySelector('.row-value');
      if (value) value.textContent = store.settings().mode === 'code' ? 'Код' : store.settings().mode === 'image' ? 'Картинка' : 'Чат';
    }
  }

  view.appendChild(body);
  return { view, repaint: paintStatus, destroy: unsubscribeUsage };
}
