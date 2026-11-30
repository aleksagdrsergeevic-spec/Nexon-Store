// Диалоги поверх экрана: боковое меню истории и действия с текущим чатом.

import { el, relativeTime, toast } from './dom.js';
import { icon } from './icons.js';
import { store } from './store.js';
import { connectNoxen, disconnectNoxen } from './api.js';
import { openSheet, actionSheet, promptSheet, confirmSheet } from './sheets.js';

function iconNode(name, size) {
  const tpl = document.createElement('template');
  tpl.innerHTML = icon(name, size);
  return tpl.content.firstElementChild;
}

/**
 * Боковое меню с историей диалогов. Панель, а не шторка: на телефоне
 * выезжает слева, занимая 84% ширины, как в привычных чатах.
 */
export function openHistoryDrawer({ activeId, onPick, onNew, onDelete }) {
  const backdrop = el('div', { class: 'drawer-backdrop' });
  const panel = el('aside', { class: 'drawer', role: 'dialog', 'aria-label': 'История диалогов' });

  const head = el('div', { class: 'drawer-head' });
  head.appendChild(el('div', { class: 'drawer-brand' }, [
    el('span', { class: 'logo-mark', text: 'N' }),
    el('div', {}, [
      el('div', { class: 'profile-name', style: 'font-size:14px', text: 'Noxen Store' }),
      el('div', { class: 'profile-sub', text: 'диалоги на этом устройстве' }),
    ]),
  ]));
  const closeBtn = el('button', { class: 'chat-header-btn', type: 'button', 'aria-label': 'Закрыть меню' }, [iconNode('x', 20)]);
  closeBtn.addEventListener('click', () => close());
  head.appendChild(closeBtn);

  const newBtn = el('button', { class: 'drawer-new', type: 'button' }, [iconNode('squarePen', 18), el('span', { text: 'Новый чат' })]);
  newBtn.addEventListener('click', () => {
    close();
    onNew && onNew();
  });

  const listWrap = el('div', { class: 'drawer-list' });

  function paint() {
    listWrap.innerHTML = '';
    const chats = store.chats();
    if (!chats.length) {
      listWrap.appendChild(el('div', { class: 'drawer-empty', text: 'Диалогов пока нет. Начните первый — он появится здесь.' }));
      return;
    }
    for (const chat of chats) {
      const last = chat.messages[chat.messages.length - 1];
      const row = el('button', { class: 'drawer-item' + (chat.id === activeId ? ' is-active' : ''), type: 'button' });
      const main = el('span', { class: 'drawer-item-main' }, [
        el('span', { class: 'drawer-item-title', text: chat.title }),
        el('span', { class: 'drawer-item-sub', text: (last && last.content ? last.content.replace(/\s+/g, ' ').slice(0, 52) : 'Пустой диалог') + ' · ' + relativeTime(chat.updatedAt) }),
      ]);
      const del = el('span', { class: 'drawer-item-del', role: 'button', tabindex: '0', 'aria-label': 'Удалить диалог' }, [iconNode('trash', 15)]);
      del.addEventListener('click', async (event) => {
        event.stopPropagation();
        const ok = await confirmSheet({
          title: 'Удалить диалог?',
          message: '«' + chat.title + '» и все его сообщения исчезнут с этого устройства.',
          confirmLabel: 'Удалить',
          danger: true,
        });
        if (!ok) return;
        store.removeChat(chat.id);
        paint();
        onDelete && onDelete(chat.id);
        toast('Диалог удалён');
      });
      row.append(main, del);
      row.addEventListener('click', () => {
        close();
        onPick && onPick(chat.id);
      });
      listWrap.appendChild(row);
    }
  }

  const foot = el('div', { class: 'drawer-foot', text: 'История хранится в этом браузере (localStorage).' });
  panel.append(head, newBtn, listWrap, foot);
  backdrop.appendChild(panel);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    backdrop.classList.remove('is-open');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => backdrop.remove(), 200);
  }
  function onKey(event) {
    if (event.key === 'Escape') close();
  }

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);

  paint();
  document.getElementById('layers').appendChild(backdrop);
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  return { close };
}

/**
 * Действия с текущим диалогом из заголовка.
 */
export function openChatActions({ chat, onRename, onDelete, onNew, onHistory, onExport }) {
  const title = chat && chat.messages.length ? chat.title : 'Новый диалог';
  actionSheet({
    title,
    subtitle: chat && chat.messages.length
      ? chat.messages.filter((m) => m.role === 'user').length + ' сообщений · ' + relativeTime(chat.updatedAt)
      : 'Ещё нет сообщений',
    items: [
      { icon: 'squarePen', label: 'Создать чат', onSelect: onNew },
      { icon: 'history', label: 'Все диалоги', onSelect: onHistory },
      {
        icon: 'pencil',
        label: 'Изменить название',
        hidden: !chat,
        onSelect: async () => {
          const name = await promptSheet({ title: 'Название диалога', label: 'Название', value: chat.title });
          if (name === null) return;
          onRename && onRename(name);
        },
      },
      { icon: 'download', label: 'Скопировать диалог', onSelect: onExport, hidden: !chat || !chat.messages.length },
      {
        icon: 'trash',
        label: 'Удалить диалог',
        danger: true,
        hidden: !chat || !chat.messages.length,
        onSelect: onDelete,
      },
    ],
  });
}

export function openConnectionSheet({ status, onSaved }) {
  const keyInput = el('input', {
    class: 'field-input',
    type: 'password',
    placeholder: 'nx-…',
    autocomplete: 'new-password',
    spellcheck: 'false',
  });
  const result = el('div', { class: 'field-hint' });
  const connectBtn = el('button', { class: 'btn btn--primary btn--full', type: 'button', text: 'Проверить и подключить' });
  const cancelBtn = el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Отмена' });
  const controls = el('div', { class: 'sheet-buttons' }, [cancelBtn, connectBtn]);
  const disconnectBtn = status.hasKey
    ? el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Отключить текущий ключ', onclick: disconnect })
    : null;
  const body = el('div', {}, [
    el('div', { class: 'field-hint', style: 'margin:0 6px 12px', text: 'Провайдер: Noxen · OpenAI-compatible API · https://noxen.us/v1. Адрес фиксирован приложением и изменить его нельзя.' }),
    el('div', { class: 'sheet-field' }, [
      el('label', { class: 'field-label', text: 'API-ключ Noxen' }),
      keyInput,
      el('div', { class: 'field-hint', text: 'Введите личный ключ Noxen формата nx-…. Он проверяется через Noxen и сохраняется на сервере в зашифрованном виде для этого браузера. В localStorage ключ не записывается; при отключении его серверная копия удаляется.' }),
    ]),
    result,
    controls,
    disconnectBtn ? el('div', { class: 'sheet-buttons' }, [disconnectBtn]) : null,
  ]);
  const sheet = openSheet({ title: 'Подключение Noxen', subtitle: 'Единый API-провайдер', body });
  cancelBtn.addEventListener('click', () => sheet.close());
  connectBtn.addEventListener('click', connect);

  function showError(err) {
    result.style.color = 'var(--bad)';
    if (err && err.status === 401) result.textContent = 'Ключ Noxen не принят. Проверьте ключ и попробуйте снова.';
    else if (err && err.status === 402) result.textContent = 'На ключе Noxen закончился баланс. Пополните его и повторите проверку.';
    else result.textContent = (err && err.message) || 'Не удалось подключиться к Noxen. Повторите попытку.';
  }

  async function connect() {
    const apiKey = keyInput.value.trim();
    if (!apiKey) {
      result.style.color = 'var(--bad)';
      result.textContent = 'Введите API-ключ Noxen.';
      return;
    }
    connectBtn.disabled = true;
    cancelBtn.disabled = true;
    connectBtn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span><span>Проверяем ключ и модели…</span>';
    result.style.color = 'var(--muted)';
    result.textContent = '';
    try {
      const data = await connectNoxen(apiKey);
      keyInput.value = '';
      result.style.color = 'var(--ok)';
      result.textContent = data.modelCount
        ? 'Ключ подтверждён. Доступно моделей: ' + data.modelCount + '.'
        : 'Ключ подтверждён, но Noxen не вернул доступных моделей.';
      sheet.close();
      toast('Noxen подключён', 'success');
      onSaved && onSaved({ connected: true });
    } catch (err) {
      showError(err);
      // Подключение могло заменить/сбросить серверную сессию; заново сверяем
      // статус, модели и остаток, чтобы не показывать кэш прежнего ключа.
      onSaved && onSaved({ connected: false });
    } finally {
      connectBtn.disabled = false;
      cancelBtn.disabled = false;
      connectBtn.textContent = 'Проверить и подключить';
    }
  }

  async function disconnect() {
    if (disconnectBtn) disconnectBtn.disabled = true;
    try {
      await disconnectNoxen();
      sheet.close();
      toast('Ключ Noxen отключён');
      onSaved && onSaved({ connected: false });
    } catch (err) {
      showError(err);
      if (disconnectBtn) disconnectBtn.disabled = false;
    }
  }

  return sheet;
}
