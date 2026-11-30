// Экран «История»: статистика по локальным диалогам и список с поиском.

import { el, relativeTime, dayBucket, formatNum, formatBytes, toast } from '../dom.js';
import { icon } from '../icons.js';
import { store, exportAll, importAll } from '../store.js';
import { confirmSheet } from '../sheets.js';
import { modelState } from '../models.js';

export function historyScreen({ onOpenChat, onOpenProfile }) {
  const view = el('section', { class: 'view' });
  const body = el('div', { class: 'history' });

  const head = el('div', { class: 'history-head' });
  head.appendChild(el('h1', { class: 'screen-title', text: 'История' }));
  const profileBtn = el('button', { class: 'chat-header-btn', type: 'button', 'aria-label': 'Профиль' }, [
    (() => {
      const tpl = document.createElement('template');
      tpl.innerHTML = icon('user', 20);
      return tpl.content.firstElementChild;
    })(),
  ]);
  profileBtn.addEventListener('click', onOpenProfile);
  head.appendChild(profileBtn);
  body.appendChild(head);

  const stats = store.stats();
  const grid = el('div', { class: 'stat-grid' });
  const stat = (label, value, sub) => el('div', { class: 'stat' }, [
    el('div', { class: 'stat-label', text: label }),
    el('div', { class: 'stat-value', text: value }),
    el('div', { class: 'stat-sub', text: sub }),
  ]);
  grid.append(
    stat('Диалогов', formatNum(stats.chats), 'на этом устройстве'),
    stat('Ответов', formatNum(stats.requests), stats.lastAt ? relativeTime(stats.lastAt) : 'пока нет'),
    stat('Токенов', '≈' + formatNum(stats.tokens), 'оценка по символам'),
    stat('Моделей', formatNum(modelState.list.length || stats.models), stats.topModel ? 'чаще: ' + stats.topModel : 'подключено'),
  );
  body.appendChild(grid);

  /* поиск */
  const searchBox = el('div', { class: 'sheet-search', style: 'margin-bottom:12px' });
  searchBox.innerHTML = icon('search', 16);
  const searchInput = el('input', { type: 'search', placeholder: 'Поиск по диалогам', autocomplete: 'off' });
  searchBox.appendChild(searchInput);
  body.appendChild(searchBox);

  const listWrap = el('div', { class: 'history-list' });
  body.appendChild(listWrap);

  const tools = el('div', { class: 'sheet-buttons', style: 'padding:14px 0 0' });
  const exportBtn = el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Экспорт' });
  const importBtn = el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Импорт' });
  tools.append(exportBtn, importBtn);
  body.appendChild(tools);

  const dangerRow = el('div', { class: 'sheet-buttons', style: 'padding:8px 0 0' });
  const clearBtn = el('button', { class: 'btn btn--danger btn--full', type: 'button', text: 'Очистить всё' });
  dangerRow.appendChild(clearBtn);
  body.appendChild(dangerRow);

  body.appendChild(el('p', {
    class: 'home-note',
    text: 'История хранится локально (localStorage). Серверной синхронизации у шлюза нет, поэтому диалоги не переносятся между устройствами.',
  }));

  function paint() {
    listWrap.innerHTML = '';
    const query = searchInput.value.trim().toLowerCase();
    const chats = store.chats().filter((chat) => {
      if (!query) return true;
      const haystack = (chat.title + ' ' + chat.messages.map((m) => m.content).join(' ')).toLowerCase();
      return haystack.includes(query);
    });

    if (!chats.length) {
      listWrap.appendChild(el('div', { class: 'empty' }, [
        (() => {
          const tpl = document.createElement('template');
          tpl.innerHTML = icon('history', 22);
          return tpl.content.firstElementChild;
        })(),
        el('div', { class: 'empty-title', text: query ? 'Ничего не нашлось' : 'История пуста' }),
        el('div', { class: 'empty-text', text: query ? 'Попробуйте другой запрос.' : 'Начните диалог — он появится здесь и переживёт перезагрузку.' }),
      ]));
      return;
    }

    let lastBucket = '';
    for (const chat of chats) {
      const bucket = dayBucket(chat.updatedAt);
      if (bucket !== lastBucket) {
        lastBucket = bucket;
        listWrap.appendChild(el('div', { class: 'section-title', style: 'padding:12px 4px 4px', text: bucket }));
      }
      const item = el('div', { class: 'chat-list-item' + (chat.id === store.state.activeChatId ? ' is-active' : '') });
      const main = el('button', { class: 'chat-list-main', type: 'button' });
      const preview = chat.messages.length
        ? chat.messages[chat.messages.length - 1].content.replace(/\s+/g, ' ').slice(0, 60)
        : 'Пустой диалог';
      main.append(
        el('div', { class: 'chat-list-title', text: chat.title }),
        el('div', { class: 'chat-list-sub', text: preview + ' · ' + relativeTime(chat.updatedAt) }),
      );
      main.addEventListener('click', () => onOpenChat(chat.id));

      const more = el('button', { class: 'chat-list-more', type: 'button', 'aria-label': 'Действия с диалогом' });
      more.innerHTML = icon('trash', 16);
      more.addEventListener('click', async () => {
        const ok = await confirmSheet({
          title: 'Удалить диалог?',
          message: '«' + chat.title + '» будет удалён с этого устройства.',
          confirmLabel: 'Удалить',
          danger: true,
        });
        if (!ok) return;
        store.removeChat(chat.id);
        paint();
        toast('Диалог удалён');
      });
      item.append(main, more);
      listWrap.appendChild(item);
    }
  }

  searchInput.addEventListener('input', paint);

  exportBtn.addEventListener('click', () => {
    if (!store.state.chats.length) {
      toast('Нечего экспортировать', 'error');
      return;
    }
    const text = exportAll();
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'nexon-store-chats-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Экспорт готов: ' + formatBytes(blob.size), 'success');
  });

  clearBtn.addEventListener('click', async () => {
    const ok = await confirmSheet({
      title: 'Очистить историю?',
      message: 'Все диалоги и сообщения на этом устройстве будут удалены. Действие необратимо.',
      confirmLabel: 'Очистить',
      danger: true,
    });
    if (!ok) return;
    store.clearChats();
    paint();
    toast('История очищена');
  });

  /* импорт */
  importBtn.addEventListener('click', () => {
    const importInput = el('input', { type: 'file', accept: 'application/json', style: 'display:none' });
    importInput.addEventListener('change', async () => {
      const file = importInput.files && importInput.files[0];
      importInput.remove();
      if (!file) return;
      try {
        const text = await file.text();
        const count = importAll(text);
        paint();
        toast('Импортировано диалогов: ' + count, 'success');
      } catch (err) {
        toast(err.message || 'Не удалось импортировать', 'error');
      }
    });
    document.body.appendChild(importInput);
    importInput.click();
  });

  paint();
  view.appendChild(body);
  return { view, repaint: paint };
}
