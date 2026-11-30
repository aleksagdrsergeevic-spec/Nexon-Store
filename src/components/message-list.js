// Список сообщений: ключевой рендер (без дублей), липкий автоскролл.
// Пользователь прокрутил вверх — вниз не тянем, показываем кнопку «Вниз».

import { el } from '../dom.js';
import { icon } from '../icons.js';
import { userMessage } from './user-message.js';
import { assistantMessage } from './assistant-message.js';

export function createMessageList(handlers = {}) {
  const wrap = el('div', { class: 'chat-scroll-wrap' });
  const scroll = el('div', { class: 'chat-scroll' });
  const pattern = el('div', { class: 'chat-pattern' });
  const list = el('div', { class: 'chat-list' });

  scroll.append(pattern, list);

  const toBottom = el('button', { class: 'scroll-bottom', type: 'button', 'aria-label': 'Прокрутить вниз' });
  toBottom.innerHTML = icon('arrow-down', 18);
  toBottom.style.display = 'none';
  wrap.append(scroll, toBottom);

  const nodes = new Map();
  let chat = null;
  let stick = true;
  let orderKey = '';

  function nearBottom() {
    return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 90;
  }

  scroll.addEventListener('scroll', () => {
    stick = nearBottom();
    toBottom.style.display = stick ? 'none' : '';
  }, { passive: true });

  toBottom.addEventListener('click', () => scrollToBottom(true));

  function scrollToBottom(force = false) {
    if (!force && !stick) return;
    scroll.scrollTop = scroll.scrollHeight;
    stick = true;
    toBottom.style.display = 'none';
  }

  function build(msg) {
    if (msg.role === 'user') {
      return userMessage(msg, {
        onEdit: handlers.onEditUser ? (m) => handlers.onEditUser(m) : null,
      });
    }
    return assistantMessage(msg, {
      onRegenerate: handlers.onRegenerate,
      onRate: handlers.onRate,
      onRetry: handlers.onRetry,
    });
  }

  function sync(nextChat) {
    chat = nextChat;
    const ids = new Set();

    for (const msg of chat.messages) {
      ids.add(msg.id);
      let entry = nodes.get(msg.id);
      if (!entry) {
        entry = build(msg);
        nodes.set(msg.id, entry);
      }
      entry.update(msg);
    }

    for (const [id, entry] of nodes) {
      if (!ids.has(id)) {
        entry.el.remove();
        nodes.delete(id);
      }
    }

    const key = chat.messages.map((m) => m.id).join('|');
    if (key !== orderKey) {
      orderKey = key;
      for (const msg of chat.messages) {
        const entry = nodes.get(msg.id);
        if (entry) list.appendChild(entry.el);
      }
      requestAnimationFrame(() => scrollToBottom());
    } else {
      scrollToBottom();
    }
  }

  function destroy() {
    nodes.clear();
    list.innerHTML = '';
  }

  return {
    el: wrap,
    scroll,
    sync,
    scrollToBottom,
    isNearBottom: nearBottom,
    destroy,
  };
}
