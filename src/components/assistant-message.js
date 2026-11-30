// Ответ AI: широкая карточка с аватаром модели, markdown и действиями.

import { el, timeOf, copyText, toast } from '../dom.js';
import { icon } from '../icons.js';
import { renderMarkdown, wireMarkdown } from '../markdown.js';
import { shortName } from '../models.js';

function initials(modelId) {
  const name = shortName(modelId);
  const letters = name
    .split(' ')
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return letters || 'AI';
}

export function assistantMessage(msg, handlers = {}) {
  const { onRegenerate, onRate, onRetry } = handlers;

  const card = el('div', { class: 'msg msg--assistant' });
  const inner = el('div', { class: 'assistant-card' });

  const head = el('div', { class: 'assistant-head' });
  const avatar = el('div', { class: 'assistant-avatar', text: initials(msg.model) });
  const modelName = el('div', { class: 'assistant-model', text: shortName(msg.model) || 'Модель' });
  head.append(avatar, modelName);

  const body = el('div', { class: 'assistant-body md' });
  wireMarkdown(body);

  const errorBox = el('div', { class: 'msg-error', style: 'display:none' });
  const note = el('div', { class: 'msg-note', style: 'display:none' });

  const foot = el('div', { class: 'assistant-foot' });

  const copyBtn = el('button', { class: 'msg-action', type: 'button', 'aria-label': 'Скопировать ответ' });
  copyBtn.innerHTML = icon('copy', 15);
  copyBtn.addEventListener('click', async () => {
    const ok = await copyText(msg.content || '');
    toast(ok ? 'Скопировано' : 'Не удалось скопировать', ok ? 'info' : 'error');
  });

  const regenBtn = el('button', { class: 'msg-action', type: 'button', 'aria-label': 'Сгенерировать заново' });
  regenBtn.innerHTML = icon('refresh', 15);
  regenBtn.addEventListener('click', () => onRegenerate && onRegenerate(msg));

  const likeBtn = el('button', { class: 'msg-action', type: 'button', 'aria-label': 'Ответ полезен' });
  likeBtn.innerHTML = icon('thumbs-up', 15);

  const dislikeBtn = el('button', { class: 'msg-action', type: 'button', 'aria-label': 'Ответ плохой' });
  dislikeBtn.innerHTML = icon('thumbs-down', 15);

  const rate = (value) => {
    const next = msg.rating === value ? null : value;
    msg.rating = next;
    likeBtn.classList.toggle('is-on', next === 'up');
    dislikeBtn.classList.toggle('is-on', next === 'down');
    if (onRate) onRate(msg, next);
  };
  likeBtn.addEventListener('click', () => rate('up'));
  dislikeBtn.addEventListener('click', () => rate('down'));

  const time = el('span', { class: 'assistant-time', text: timeOf(msg.createdAt) });

  foot.append(copyBtn, regenBtn, likeBtn, dislikeBtn, time);
  inner.append(head, body, errorBox, note, foot);
  card.appendChild(inner);

  let lastRendered = null;
  let lastStatus = null;

  function paintError() {
    if (msg.error && msg.error.message) {
      errorBox.style.display = '';
      errorBox.innerHTML = '';
      errorBox.appendChild(el('div', { class: 'msg-error-title', text: 'Ошибка генерации' }));
      errorBox.appendChild(el('div', { text: msg.error.message }));
      if (msg.error.retryable !== false && onRetry) {
        const retry = el('button', { class: 'btn btn--ghost', type: 'button', style: 'margin-top:8px;height:34px;padding:0 12px;font-size:12.5px', text: 'Повторить' });
        retry.addEventListener('click', () => onRetry(msg));
        errorBox.appendChild(retry);
      }
    } else {
      errorBox.style.display = 'none';
    }
  }

  function paint() {
    const streaming = msg.status === 'streaming';
    inner.classList.toggle('is-error', Boolean(msg.error));

    if (msg.error) {
      body.innerHTML = msg.content ? renderMarkdown(msg.content) : '';
    } else if (streaming && !msg.content) {
      body.innerHTML = '<span class="typing-dots"><i></i><i></i><i></i></span>';
    } else if (lastRendered !== msg.content || lastStatus !== msg.status) {
      const html = renderMarkdown(msg.content || '');
      body.innerHTML = html + (streaming ? '<span class="stream-caret"></span>' : '');
    }

    lastRendered = msg.content;
    lastStatus = msg.status;

    paintError();

    note.style.display = msg.note ? '' : 'none';
    if (msg.note) note.textContent = msg.note;

    modelName.textContent = shortName(msg.model) || 'Модель';
    avatar.textContent = initials(msg.model).slice(0, 2);
    time.textContent = timeOf(msg.createdAt);
    likeBtn.classList.toggle('is-on', msg.rating === 'up');
    dislikeBtn.classList.toggle('is-on', msg.rating === 'down');
    regenBtn.disabled = streaming;
    regenBtn.style.opacity = streaming ? '0.4' : '';
  }

  paint();

  return {
    el: card,
    update(next) {
      Object.assign(msg, next || {});
      paint();
    },
  };
}
