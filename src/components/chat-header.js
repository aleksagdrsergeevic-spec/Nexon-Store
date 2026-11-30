// Верхняя панель чата: меню · название диалога с выпадающим списком · новый чат.

import { el } from '../dom.js';
import { icon } from '../icons.js';

export function chatHeader({ title, subtitle = '', onMenu, onTitle, onNew, bordered = false }) {
  const header = el('header', { class: 'chat-header' + (bordered ? ' chat-header--bordered' : '') });

  const menuBtn = el('button', { class: 'chat-header-btn', type: 'button', 'aria-label': 'Диалоги и меню', onclick: onMenu });
  menuBtn.innerHTML = icon('menu', 22);

  const titleBtn = el('button', {
    class: 'chat-header-title',
    type: 'button',
    'aria-label': 'Переключить чат',
    onclick: onTitle,
  });
  const row = el('span', { class: 'chat-header-title-row' });
  row.appendChild(el('span', { class: 'chat-header-name', text: title }));
  const chevron = document.createElement('template');
  chevron.innerHTML = icon('chevron-down', 15);
  row.appendChild(chevron.content.firstElementChild);
  titleBtn.appendChild(row);
  if (subtitle) titleBtn.appendChild(el('span', { class: 'chat-header-sub', text: subtitle }));

  const newBtn = el('button', { class: 'chat-header-btn', type: 'button', 'aria-label': 'Действия с чатом', onclick: onNew });
  newBtn.innerHTML = icon('squarePen', 20);

  header.append(menuBtn, titleBtn, newBtn);
  header.setTitle = (text, sub) => {
    row.querySelector('.chat-header-name').textContent = text;
    const subEl = titleBtn.querySelector('.chat-header-sub');
    if (sub !== undefined) {
      if (subEl) subEl.textContent = sub;
      else if (sub) titleBtn.appendChild(el('span', { class: 'chat-header-sub', text: sub }));
    }
  };
  return header;
}
