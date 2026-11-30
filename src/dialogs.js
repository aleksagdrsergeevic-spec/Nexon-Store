// Диалоги поверх экрана: боковое меню истории и действия с текущим чатом.

import { el, relativeTime, toast } from './dom.js';
import { icon } from './icons.js';
import { store } from './store.js';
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
      el('div', { class: 'profile-name', style: 'font-size:14px', text: 'Nexon Store' }),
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
      { icon: 'squarePen', label: 'Новый чат', onSelect: onNew },
      { icon: 'history', label: 'Все диалоги', onSelect: onHistory },
      {
        icon: 'pencil',
        label: 'Переименовать',
        hidden: !chat || !chat.messages.length,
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
  const baseInput = el('input', {
    class: 'field-input',
    type: 'url',
    inputmode: 'url',
    placeholder: 'https://api.example.com/v1',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const keyInput = el('input', {
    class: 'field-input',
    type: 'password',
    placeholder: 'sk-…',
    autocomplete: 'off',
    spellcheck: 'false',
  });

  const conn = store.settings().connection;
  baseInput.value = conn.base || status.base || '';
  keyInput.value = conn.key || '';

  const result = el('div', { class: 'field-hint' });
  const testBtn = el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Проверить' });

  const body = el('div', {}, [
    status.serverConfigured
      ? el('div', { class: 'field-hint', style: 'margin:0 6px 10px', text: 'Шлюз настроен на сервере: адрес и ключ берутся из переменных окружения, поля ниже не нужны.' })
      : null,
    el('div', { class: 'sheet-field' }, [
      el('label', { class: 'field-label', text: 'Адрес шлюза (OpenAI-совместимый)' }),
      baseInput,
      el('div', { class: 'field-hint', text: 'Корень API, например https://vash-server.ru/v1 — прокси добавит /models и /chat/completions.' }),
    ]),
    el('div', { class: 'sheet-field' }, [
      el('label', { class: 'field-label', text: 'Ключ API' }),
      keyInput,
      el('div', { class: 'field-hint', text: 'Ключ формата sk-… из кабинета шлюза. Он хранится только в этом браузере и передаётся лишь на сервер Nexon Store, который добавляет его к запросу.' }),
    ]),
    el('div', { class: 'sheet-buttons' }, [testBtn]),
    result,
    el('div', { class: 'sheet-buttons' }, [
      el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Отмена', onclick: () => sheet.close() }),
      el('button', { class: 'btn btn--primary btn--full', type: 'button', text: 'Сохранить', onclick: save }),
    ]),
  ]);

  const sheet = openSheet({ title: 'Подключение', subtitle: 'OpenAI-совместимый шлюз', body });

  function normalize(value) {
    const raw = String(value || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    return /\/v\d+$/.test(raw) ? raw : raw + '/v1';
  }

  function save() {
    const base = normalize(baseInput.value);
    const key = keyInput.value.trim();
    if (!base && !status.serverConfigured) {
      result.textContent = 'Укажите адрес шлюза.';
      result.style.color = 'var(--bad)';
      return;
    }
    if (base && !/^https:\/\//i.test(base)) {
      result.textContent = 'Адрес должен начинаться с https://';
      result.style.color = 'var(--bad)';
      return;
    }
    store.setConnection({ base, key });
    sheet.close();
    toast('Подключение сохранено', 'success');
    onSaved && onSaved({ base, key });
  }

  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    testBtn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span><span>Проверяем…</span>';
    result.style.color = 'var(--muted)';
    result.textContent = '';
    try {
      // Проверяем введённые значения напрямую, не меняя сохранённые настройки.
      const base = normalize(baseInput.value);
      const key = keyInput.value.trim();
      const headers = { Accept: 'application/json' };
      if (base) headers['X-Nexon-Base'] = base;
      if (key) headers['X-Nexon-Key'] = key;
      const response = await fetch('/api/models', { headers, cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error((data && data.error && data.error.message) || 'Ошибка ' + response.status);
      const count = Array.isArray(data.models) ? data.models.length : 0;
      if (count) {
        result.style.color = 'var(--ok)';
        result.textContent = 'Связь есть: доступно ' + count + ' моделей (' +
          (data.source === 'v1' ? 'каталог ключа' : 'публичный каталог шлюза') + ').';
      } else {
        result.style.color = 'var(--bad)';
        result.textContent = data.message || data.warning || 'Шлюз не вернул ни одной модели.';
      }
    } catch (err) {
      result.style.color = 'var(--bad)';
      result.textContent = err.message || 'Проверка не удалась';
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = 'Проверить';
    }
  });

  return sheet;
}
