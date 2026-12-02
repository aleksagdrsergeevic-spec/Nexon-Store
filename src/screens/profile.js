// Экран «Профиль»: подключение Noxen, баланс и настройки новых диалогов.

import { el, relativeTime, formatNum, toast } from '../dom.js';
import { icon } from '../icons.js';
import { store } from '../store.js';
import { modelState } from '../models.js';
import { openConnectionSheet } from '../dialogs.js';
import { usageState, refreshUsage, subscribeUsage } from '../usage.js';

function row({ iconName, title, sub, value, onClick, href, danger, right }) {
  // Без действия это строка с данными; внешние переходы остаются ссылками.
  const node = onClick
    ? el('button', { class: 'row' + (danger ? ' row--danger' : ''), type: 'button' })
    : href
      ? el('a', { class: 'row' + (danger ? ' row--danger' : ''), href, target: '_blank', rel: 'noopener noreferrer' })
      : el('div', { class: 'row' + (danger ? ' row--danger' : '') });
  if (href) node.style.textDecoration = 'none';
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

export function profileScreen({ status, onReloadStatus, onPickModel }) {
  const view = el('section', { class: 'view' });
  const body = el('div', { class: 'profile' });

  const head = el('div', { class: 'history-head' });
  head.appendChild(el('h1', { class: 'screen-title', text: 'Профиль' }));
  body.appendChild(head);

  const profileStateLabel = el('span', { text: status.hasKey ? 'Подключено' : 'Нет ключа' });
  const profileState = el('span', { class: 'profile-state' + (status.hasKey ? ' profile-state--online' : '') }, [
    el('span', { class: 'profile-state-dot' }),
    profileStateLabel,
  ]);
  const brand = el('div', { class: 'card profile-card' }, [
    el('div', { class: 'profile-brand' }, [
      el('span', { class: 'logo-mark', text: 'N' }),
      el('div', { class: 'profile-brand-copy' }, [
        el('div', { class: 'profile-name', text: 'Noxen Store' }),
        el('div', { class: 'profile-sub', text: 'AI-чат через Noxen API' }),
      ]),
      profileState,
    ]),
  ]);
  body.appendChild(brand);

  const connSection = el('div', { class: 'section' });
  connSection.appendChild(el('div', { class: 'section-title', text: 'Подключение' }));
  const connCard = el('div', { class: 'card' });
  connCard.appendChild(row({
    iconName: 'key',
    title: 'API-ключ Noxen',
    sub: status.hasKey ? 'Зашифрованно сохранён для этого браузера' : 'Подключите личный ключ nx-…',
    value: status.hasKey ? (modelState.list.length ? modelState.list.length + ' моделей' : 'Изменить') : 'Подключить',
    onClick: () => openConnectionSheet({
      status,
      onSaved: () => {
        if (onReloadStatus) onReloadStatus();
        else paintStatus();
      },
    }),
  }));

  const refreshModelsRow = row({
    iconName: 'refresh',
    title: 'Обновить список моделей',
    sub: modelState.error || modelState.message || (modelState.loadedAt ? 'Обновлено ' + relativeTime(modelState.loadedAt) : 'Ещё не загружались'),
    onClick: async () => {
      if (!status.hasKey) {
        toast('Сначала подключите API-ключ Noxen', 'error');
        return;
      }
      const { loadModels } = await import('../models.js');
      const previous = refreshModelsRow.querySelector('.row-sub');
      refreshModelsRow.disabled = true;
      if (previous) previous.textContent = 'Загружаем…';
      const state = await loadModels(true);
      refreshModelsRow.disabled = false;
      if (previous) previous.textContent = state.error || (state.list.length + ' моделей · ' + relativeTime(Date.now()));
      toast(state.list.length ? 'Модели обновлены: ' + state.list.length : (state.error || 'Модели не найдены'), state.list.length ? 'success' : 'error');
      paintStatus();
    },
  });
  connCard.appendChild(refreshModelsRow);
  connSection.appendChild(connCard);
  body.appendChild(connSection);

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
      if (!status.hasKey) {
        toast('Сначала подключите API-ключ Noxen', 'error');
        return;
      }
      await refreshUsage();
      paintUsage();
      toast(usageState.available ? 'Баланс Noxen обновлён' : 'Баланс недоступен', usageState.available ? 'success' : 'error');
    },
  });
  const buyTokensRow = row({
    iconName: 'coin',
    title: 'Купить токены',
    sub: 'Открыть FunPay',
    href: 'https://funpay.com/users/22204592/',
  });
  balanceCard.append(balanceRow, refreshBalanceRow, buyTokensRow);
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
    refreshBalanceRow.disabled = Boolean(usageState.loading);
  }
  const unsubscribeUsage = subscribeUsage(paintUsage);
  paintUsage();
  if (status.hasKey) refreshUsage();

  const modelSection = el('div', { class: 'section' });
  modelSection.appendChild(el('div', { class: 'section-title', text: 'Параметры чата' }));
  const modelCard = el('div', { class: 'card' });
  modelCard.appendChild(row({
    iconName: 'slab',
    title: 'Модель по умолчанию',
    sub: store.settings().model || 'Выберите модель для новых диалогов',
    value: 'Изменить',
    onClick: onPickModel,
  }));
  modelCard.appendChild(row({
    iconName: 'code',
    title: 'Режим новых диалогов',
    sub: 'Нажмите, чтобы переключить Чат · Код · Картинка',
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

  function paintStatus() {
    const ready = Boolean(status.hasKey);
    profileState.classList.toggle('profile-state--online', ready);
    profileStateLabel.textContent = ready ? 'Подключено' : 'Нет ключа';
    const modeRow = modelCard.querySelectorAll('.row')[1];
    if (modeRow) {
      const value = modeRow.querySelector('.row-value');
      if (value) value.textContent = store.settings().mode === 'code' ? 'Код' : store.settings().mode === 'image' ? 'Картинка' : 'Чат';
    }
  }

  view.appendChild(body);
  return { view, repaint: paintStatus, destroy: unsubscribeUsage };
}
