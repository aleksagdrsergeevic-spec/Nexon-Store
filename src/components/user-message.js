// Сообщение пользователя: пузырь справа, вложения, копирование и правка.

import { el, timeOf, copyText, toast, formatBytes } from '../dom.js';
import { icon } from '../icons.js';

export function userMessage(msg, { onEdit } = {}) {
  const wrap = el('div', { class: 'msg msg--user' });
  const bubble = el('div', { class: 'msg-bubble' });
  bubble.textContent = msg.content || '';

  wrap.appendChild(bubble);

  if (msg.attachments && msg.attachments.length) {
    const chips = el('div', { class: 'msg-attachments' });
    for (const file of msg.attachments) {
      const chip = el('div', { class: 'msg-attachment' });
      if (file.kind === 'image' && file.dataUrl) {
        const img = el('img', { src: file.dataUrl, alt: file.name || 'изображение' });
        chip.appendChild(img);
      } else {
        chip.innerHTML = icon('file', 14);
      }
      chip.appendChild(el('span', { text: file.name || 'файл' }));
      if (file.size) chip.appendChild(el('span', { style: 'color:var(--dim)', text: formatBytes(file.size) }));
      chips.appendChild(chip);
    }
    wrap.appendChild(chips);
  }

  const actions = el('div', { class: 'msg-actions' });
  const copyBtn = el('button', { class: 'msg-action', type: 'button', 'aria-label': 'Скопировать сообщение' });
  copyBtn.innerHTML = icon('copy', 15);
  copyBtn.addEventListener('click', async () => {
    const ok = await copyText(msg.content || '');
    toast(ok ? 'Скопировано' : 'Не удалось скопировать', ok ? 'info' : 'error');
  });
  actions.appendChild(copyBtn);

  if (onEdit && !msg.attachments?.length) {
    const editBtn = el('button', { class: 'msg-action', type: 'button', 'aria-label': 'Изменить сообщение' });
    editBtn.innerHTML = icon('pencil', 15);
    editBtn.addEventListener('click', () => onEdit(msg));
    actions.appendChild(editBtn);
  }

  actions.appendChild(el('span', { style: 'font-size:10.5px;color:var(--dim);margin-left:4px', text: timeOf(msg.createdAt) }));
  wrap.appendChild(actions);

  return { el: wrap, update(next) { bubble.textContent = next.content || ''; } };
}
