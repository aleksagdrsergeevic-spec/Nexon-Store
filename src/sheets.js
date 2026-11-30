// Нижние шторки (bottom sheets) и модальные диалоги: один слой, один стек.

import { el, $ } from './dom.js';
import { icon } from './icons.js';

const stack = [];

function layerRoot() {
  return document.getElementById('layers');
}

export function closeTop() {
  const top = stack[stack.length - 1];
  if (top) top.close();
  return Boolean(top);
}

export function closeAllSheets() {
  while (stack.length) stack[stack.length - 1].close(true);
}

/**
 * openSheet({ title, subtitle, body, actions, center, onClose })
 * body — DOM-узел или массив. Возвращает { close, root, setTitle }.
 */
export function openSheet(options = {}) {
  const { title = '', subtitle = '', body = null, center = false, onClose = null, dismissible = true } = options;

  const backdrop = el('div', { class: 'sheet-backdrop' + (center ? ' sheet-backdrop--center' : ''), role: 'dialog', 'aria-modal': 'true' });
  const sheet = el('div', { class: 'sheet' });

  if (!center) sheet.appendChild(el('div', { class: 'sheet-grab' }));

  const titleEl = el('div', { class: 'sheet-title', text: title });
  const head = el('div', { class: 'sheet-head' }, [
    el('div', { style: 'flex:1 1 auto;min-width:0' }, [
      titleEl,
      subtitle ? el('div', { class: 'sheet-sub', text: subtitle }) : null,
    ]),
    el('button', { class: 'sheet-close', type: 'button', 'aria-label': 'Закрыть', onclick: () => handle.close() }, [
      (() => {
        const tpl = document.createElement('template');
        tpl.innerHTML = icon('x', 18);
        return tpl.content.firstElementChild;
      })(),
    ]),
  ]);
  sheet.appendChild(head);

  const bodyWrap = el('div', { class: 'sheet-body' });
  if (body) {
    if (Array.isArray(body)) body.forEach((node) => bodyWrap.appendChild(node));
    else bodyWrap.appendChild(body);
  }
  sheet.appendChild(bodyWrap);

  backdrop.appendChild(sheet);

  let closed = false;
  const handle = {
    root: sheet,
    body: bodyWrap,
    setTitle(text) {
      titleEl.textContent = text;
    },
    close(immediate = false) {
      if (closed) return;
      closed = true;
      const index = stack.indexOf(handle);
      if (index >= 0) stack.splice(index, 1);
      backdrop.style.transition = 'opacity .16s ease';
      backdrop.style.opacity = '0';
      const done = () => {
        backdrop.remove();
        if (onClose) onClose();
      };
      if (immediate) done();
      else setTimeout(done, 150);
    },
  };

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop && dismissible) handle.close();
  });

  const onKey = (event) => {
    if (event.key === 'Escape' && backIdx === stack.length - 1) {
      event.stopPropagation();
      handle.close();
    }
  };

  const backIdx = stack.length;
  stack.push(handle);
  document.addEventListener('keydown', onKey);

  const originalClose = handle.close;
  handle.close = (immediate) => {
    document.removeEventListener('keydown', onKey);
    originalClose(immediate);
  };

  layerRoot().appendChild(backdrop);
  return handle;
}

export function confirmSheet({ title, message, confirmLabel = 'Подтвердить', cancelLabel = 'Отмена', danger = false }) {
  return new Promise((resolve) => {
    const body = el('div', {}, [
      el('p', { style: 'margin:6px 10px 0;color:var(--text-soft);font-size:13.5px;line-height:1.5', text: message }),
      el('div', { class: 'sheet-buttons' }, [
        el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: cancelLabel, onclick: () => { handle.close(); resolve(false); } }),
        el('button', {
          class: 'btn ' + (danger ? 'btn--danger' : 'btn--primary') + ' btn--full',
          type: 'button',
          text: confirmLabel,
          onclick: () => { handle.close(); resolve(true); },
        }),
      ]),
    ]);
    const handle = openSheet({ title, body, center: true, onClose: () => resolve(false) });
  });
}

export function promptSheet({ title, subtitle, label, value = '', placeholder = '', multiline = false, confirmLabel = 'Сохранить' }) {
  return new Promise((resolve) => {
    const input = multiline
      ? el('textarea', { class: 'field-textarea', placeholder, value })
      : el('input', { class: 'field-input', type: 'text', placeholder, value });
    if (value) input.value = value;

    const submit = () => {
      const text = input.value.trim();
      handle.close();
      resolve(text);
    };

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        submit();
      }
    });

    const body = el('div', {}, [
      el('div', { class: 'sheet-field' }, [
        label ? el('label', { class: 'field-label', text: label }) : null,
        input,
      ]),
      el('div', { class: 'sheet-buttons' }, [
        el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Отмена', onclick: () => { handle.close(); resolve(null); } }),
        el('button', { class: 'btn btn--primary btn--full', type: 'button', text: confirmLabel, onclick: submit }),
      ]),
    ]);

    const handle = openSheet({ title, subtitle, body, center: true, onClose: () => resolve(null) });
    setTimeout(() => input.focus(), 60);
  });
}

export function actionSheet({ title, subtitle, items }) {
  const body = el('div', { class: 'sheet-actions' });
  const handle = openSheet({ title, subtitle, body });
  items.forEach((item) => {
    if (item.hidden) return;
    const row = el('button', { class: 'sheet-action' + (item.danger ? ' is-danger' : ''), type: 'button' }, [
      (() => {
        const tpl = document.createElement('template');
        tpl.innerHTML = icon(item.icon || 'sparkles', 19);
        return tpl.content.firstElementChild;
      })(),
      el('div', { style: 'flex:1 1 auto;min-width:0' }, [
        el('div', { text: item.label }),
        item.sub ? el('div', { class: 'sheet-action-sub', text: item.sub }) : null,
      ]),
    ]);
    row.addEventListener('click', () => {
      handle.close();
      if (item.onSelect) setTimeout(item.onSelect, 120);
    });
    body.appendChild(row);
  });
  return handle;
}

export { $ };
