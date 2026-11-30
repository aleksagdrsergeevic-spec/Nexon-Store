// Меню «+»: файлы, фото, камера. Все пункты приводят к реальному выбору файла.

import { el } from '../dom.js';
import { actionSheet, openSheet } from '../sheets.js';
import { icon } from '../icons.js';
import { readFiles, isImageFile } from '../attachments.js';
import { toast } from '../dom.js';

function picker(accept, capture) {
  const input = el('input', {
    type: 'file',
    multiple: capture ? null : 'multiple',
    accept,
    capture: capture || null,
    style: 'display:none',
  });
  if (capture) input.setAttribute('capture', capture);
  document.body.appendChild(input);
  return input;
}

export function openAttachmentMenu({ getAttachments, onAdd }) {
  const full = getAttachments().length >= 4 ? 'Уже приложено 4 файла' : '';

  actionSheet({
    title: 'Вложение',
    subtitle: full || 'Изображения и текстовые файлы',
    items: [
      {
        icon: 'image',
        label: 'Фото из галереи',
        sub: full || 'PNG, JPEG, WebP, GIF до 4,5 МБ',
        hidden: Boolean(full),
        onSelect: () => chooseFiles('image/*', null),
      },
      {
        icon: 'camera',
        label: 'Снять на камеру',
        sub: full || 'Снимок с камеры устройства',
        hidden: Boolean(full),
        onSelect: () => chooseFiles('image/*', 'environment'),
      },
      {
        icon: 'file',
        label: 'Файл',
        sub: full || 'Текст, код, JSON, CSV до 160 КБ',
        hidden: Boolean(full),
        onSelect: () => chooseFiles('', null),
      },
    ],
  });

  function chooseFiles(accept, capture) {
    const input = picker(accept, capture);
    input.addEventListener('change', async () => {
      const files = input.files;
      input.remove();
      if (!files || !files.length) return;
      await add(files);
    });
    input.addEventListener('cancel', () => input.remove());
    input.click();
  }

  async function add(files) {
    const { items, errors } = await readFiles(files, getAttachments());
    if (items.length) onAdd(items);
    for (const message of errors) toast(message, 'error');
    if (!items.length && !errors.length) toast('Файлы не выбраны');
  }
}

// Предпросмотр выбранного изображения на весь экран — по тапу на превью.
export function previewImage(src, name) {
  const body = el('div', { style: 'padding:6px 6px 10px' });
  const img = el('img', {
    src,
    alt: name || 'изображение',
    style: 'width:100%;border-radius:16px;display:block',
  });
  body.appendChild(img);
  body.appendChild(el('a', {
    href: src,
    download: name || 'image',
    style: 'display:inline-flex;align-items:center;gap:6px;margin-top:10px;font-size:12.5px;color:var(--muted)',
    text: 'Скачать оригинал',
  }));
  openSheet({ title: name || 'Изображение', body });
}

export { isImageFile };
