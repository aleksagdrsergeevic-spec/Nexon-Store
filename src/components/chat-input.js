// Блок ввода: авто-высота, Enter/Shift+Enter, вложения, модель, микрофон,
// индикатор активности и кнопка отправки/остановки.

import { el, toast, formatBytes, isCoarsePointer } from '../dom.js';
import { icon } from '../icons.js';
import { createModelSelector } from './model-selector.js';
import { openAttachmentMenu, previewImage } from './attachment-menu.js';
import { startDictation, speechSupport, speechErrorMessage } from '../speech.js';

const MODES = [
  { key: 'code', label: 'Код' },
  { key: 'chat', label: 'Чат' },
  { key: 'image', label: 'Картинка' },
];

export function createChatInput({
  placeholder = 'Опишите задачу…',
  initialText = '',
  initialMode = 'chat',
  getModel,
  onModelPick,
  onSend,
  onStop,
  isBusy,
}) {
  const dock = el('div', { class: 'composer-dock' });
  const composer = el('div', { class: 'composer' });

  const attachments = el('div', { class: 'attachments' });
  const listening = el('div', { class: 'listening-chip', style: 'display:none' });
  const listeningDot = el('span', { class: 'listening-dot' });
  const listeningText = el('span', { style: 'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' });
  const cancelDictation = el('button', { type: 'button', text: 'Отменить' });
  listening.append(listeningDot, el('b', { text: 'Слушаю' }), listeningText, cancelDictation);

  const row = el('div', { class: 'composer-row' });
  const textarea = el('textarea', {
    class: 'composer-input',
    rows: '1',
    placeholder,
    'aria-label': placeholder,
    autocomplete: 'off',
    autocapitalize: 'sentences',
    spellcheck: 'false',
  });
  textarea.value = initialText;

  const modes = el('div', { class: 'composer-modes' });
  let mode = initialMode;
  const modeButtons = new Map();
  for (const item of MODES) {
    const button = el('button', {
      class: 'mode-tab' + (item.key === mode ? ' is-active' : ''),
      type: 'button',
      text: item.label,
      onclick: () => setMode(item.key),
    });
    modeButtons.set(item.key, button);
    modes.appendChild(button);
  }

  row.append(textarea, modes);

  const tools = el('div', { class: 'composer-tools' });
  const attachBtn = el('button', { class: 'tool-btn', type: 'button', 'aria-label': 'Добавить вложение' });
  attachBtn.innerHTML = icon('plus', 20);

  const modelSelector = createModelSelector({ getModel, onPick: onModelPick });

  const micBtn = el('button', { class: 'tool-btn', type: 'button', 'aria-label': 'Голосовой ввод' });
  micBtn.innerHTML = icon('mic', 19);

  const right = el('div', { class: 'composer-right' });
  const ring = el('div', { class: 'activity-ring' });
  const sendBtn = el('button', { class: 'send-btn', type: 'button', 'aria-label': 'Отправить' });
  sendBtn.innerHTML = icon('arrow-up', 20);
  right.append(ring, sendBtn);

  tools.append(attachBtn, modelSelector.el, micBtn, right);
  composer.append(attachments, listening, row, tools);
  dock.appendChild(composer);

  let currentAttachments = [];
  let stopMode = false;
  let dictation = null;
  let partialBase = '';

  /* ------------------------------------------------------------ input -- */

  function autoGrow() {
    textarea.style.height = 'auto';
    const next = Math.min(textarea.scrollHeight, 148);
    textarea.style.height = next + 'px';
    textarea.style.overflowY = textarea.scrollHeight > 148 ? 'auto' : 'hidden';
  }

  function refreshSend() {
    const empty = !textarea.value.trim() && !currentAttachments.length;
    if (stopMode) {
      sendBtn.innerHTML = icon('stop', 20);
      sendBtn.classList.add('send-btn--stop');
      sendBtn.setAttribute('aria-label', 'Остановить генерацию');
      sendBtn.disabled = false;
      return;
    }
    sendBtn.classList.remove('send-btn--stop');
    sendBtn.innerHTML = icon('arrow-up', 20);
    sendBtn.setAttribute('aria-label', 'Отправить');
    sendBtn.disabled = empty;
  }

  textarea.addEventListener('input', () => {
    autoGrow();
    refreshSend();
  });

  textarea.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    // Shift/Cmd/Ctrl/Alt + Enter — перенос строки, обычный Enter — отправка.
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.isComposing) return;
    event.preventDefault();
    submit();
  });

  textarea.addEventListener('focus', () => {
    setTimeout(() => {
      autoGrow();
    }, 40);
  });

  /* ------------------------------------------------------------ modes -- */

  function setMode(next) {
    mode = next;
    for (const [key, button] of modeButtons) button.classList.toggle('is-active', key === next);
    textarea.placeholder = next === 'code'
      ? 'Опишите задачу по коду…'
      : next === 'image'
        ? 'Опишите изображение или приложите фото…'
        : placeholder;
  }

  /* ------------------------------------------------------- attachments -- */

  function paintAttachments() {
    attachments.innerHTML = '';
    for (const att of currentAttachments) {
      const chip = el('div', { class: 'attachment' });
      if (att.kind === 'image') {
        const thumb = el('img', { class: 'attachment-thumb', src: att.dataUrl, alt: att.name });
        thumb.addEventListener('click', () => previewImage(att.dataUrl, att.name));
        chip.appendChild(thumb);
      } else {
        const box = el('span', { class: 'attachment-thumb', style: 'display:grid;place-items:center;background:rgba(255,255,255,.06)' });
        box.innerHTML = icon('file', 14);
        chip.appendChild(box);
      }
      chip.appendChild(el('div', { class: 'attachment-meta' }, [
        el('span', { class: 'attachment-name', text: att.name }),
        el('span', { class: 'attachment-size', text: formatBytes(att.size) }),
      ]));
      const remove = el('button', { class: 'attachment-remove', type: 'button', 'aria-label': 'Убрать вложение' });
      remove.innerHTML = icon('x', 13);
      remove.addEventListener('click', () => {
        currentAttachments = currentAttachments.filter((item) => item.id !== att.id);
        paintAttachments();
        refreshSend();
      });
      chip.appendChild(remove);
      attachments.appendChild(chip);
    }
    refreshSend();
  }

  attachBtn.addEventListener('click', () => {
    openAttachmentMenu({
      getAttachments: () => currentAttachments,
      onAdd: (items) => {
        currentAttachments = currentAttachments.concat(items);
        paintAttachments();
      },
    });
  });

  /* ------------------------------------------------------------ voice -- */

  function stopDictation(cancelled) {
    if (!dictation) return;
    const handle = dictation;
    dictation = null;
    listening.style.display = 'none';
    micBtn.classList.remove('is-listening');
    micBtn.innerHTML = icon('mic', 19);
    if (cancelled) {
      handle.abort();
      if (partialBase !== null) textarea.value = partialBase;
      partialBase = '';
      autoGrow();
      refreshSend();
    } else {
      handle.stop();
    }
  }

  cancelDictation.addEventListener('click', () => stopDictation(true));

  micBtn.addEventListener('click', () => {
    if (dictation) {
      stopDictation(false);
      return;
    }
    const support = speechSupport();
    if (!support.supported) {
      toast('Распознавание речи недоступно в этом браузере', 'error');
      return;
    }
    partialBase = textarea.value;
    listeningText.textContent = 'говорите…';
    listening.style.display = '';
    micBtn.classList.add('is-listening');
    micBtn.innerHTML = icon('mic-off', 19);

    dictation = startDictation({
      onPartial: (text) => {
        listeningText.textContent = text;
        const prefix = partialBase ? partialBase.replace(/\s+$/, '') + ' ' : '';
        textarea.value = prefix + text;
        autoGrow();
        refreshSend();
      },
      onFinal: (text) => {
        const prefix = partialBase ? partialBase.replace(/\s+$/, '') + ' ' : '';
        textarea.value = prefix + text;
        partialBase = '';
        autoGrow();
        refreshSend();
      },
      onError: (err) => {
        stopDictation(true);
        toast(speechErrorMessage(err), 'error');
      },
      onEnd: () => {
        if (!dictation) return;
        dictation = null;
        listening.style.display = 'none';
        micBtn.classList.remove('is-listening');
        micBtn.innerHTML = icon('mic', 19);
        partialBase = '';
        textarea.focus();
      },
    });

    if (!dictation) stopDictation(true);
  });

  /* ------------------------------------------------------------- send -- */

  sendBtn.addEventListener('click', () => {
    if (stopMode) {
      onStop && onStop();
      return;
    }
    submit();
  });

  function submit() {
    const text = textarea.value.trim();
    if (!text && !currentAttachments.length) return;
    if (isBusy && isBusy()) {
      toast('Дождитесь окончания генерации или остановите её');
      return;
    }
    const payload = { text, attachments: currentAttachments.slice(), mode };
    textarea.value = '';
    currentAttachments = [];
    paintAttachments();
    autoGrow();
    refreshSend();
    const accepted = onSend ? onSend(payload) : true;
    if (accepted === false) {
      textarea.value = text;
      currentAttachments = payload.attachments;
      paintAttachments();
      autoGrow();
      refreshSend();
    }
  }

  function setBusy(busy) {
    stopMode = busy;
    ring.classList.toggle('is-on', busy);
    refreshSend();
  }

  function setText(text) {
    textarea.value = text;
    autoGrow();
    refreshSend();
    textarea.focus();
  }

  function clear() {
    textarea.value = '';
    currentAttachments = [];
    paintAttachments();
    autoGrow();
    refreshSend();
  }

  function focus() {
    if (isCoarsePointer()) return;
    textarea.focus();
  }

  function destroy() {
    stopDictation(true);
  }

  paintAttachments();
  setMode(initialMode);
  autoGrow();
  refreshSend();

  return {
    el: dock,
    composer,
    setBusy,
    setText,
    clear,
    focus,
    getText: () => textarea.value,
    refreshModel: () => modelSelector.paint(),
    destroy,
    dock,
  };
}
