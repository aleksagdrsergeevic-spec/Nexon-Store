// Чат с поддержкой: отдельный поток сообщений, который виден в админ-панели.

import { copyText, el, formatBytes } from '../dom.js';
import { icon } from '../icons.js';
import { editSupportMessage, fetchSupportChat, linkSupportTelegram, sendSupportMessage, sendSupportPresence, supportAttachmentMime, uploadSupportAttachment } from '../api.js';

const INITIAL_MESSAGE = 'Приветствую! Нужна помощь с сервисом NOXEN.';
const POLL_INTERVAL = 6000;
const PRESENCE_INTERVAL = 10000;
const SUPPORT_FILE_MAX = 15 * 1024 * 1024;
const SUPPORT_FILE_COUNT = 4;

function messageTime(value) {
  if (!value) return '';
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function supportMedia(attachment) {
  const link = el('a', {
    class: 'support-media-name',
    href: attachment.url,
    target: '_blank',
    rel: 'noopener noreferrer',
    text: attachment.name,
  });
  const card = el('div', { class: 'support-media-card' });
  if (attachment.mime.startsWith('image/')) {
    const imageLink = el('a', { class: 'support-media-open', href: attachment.url, target: '_blank', rel: 'noopener noreferrer' });
    imageLink.appendChild(el('img', { src: attachment.url, alt: attachment.name, loading: 'lazy' }));
    card.append(imageLink, link);
  } else {
    card.append(el('video', { src: attachment.url, controls: true, playsinline: true, preload: 'metadata' }), link);
  }
  return card;
}

export function supportScreen({ onBack, telegramInitData = '' }) {
  const view = el('section', { class: 'view support-view' });
  const header = el('header', { class: 'support-header' });
  const back = el('button', { class: 'support-back', type: 'button', 'aria-label': 'Назад' });
  back.innerHTML = icon('chevron-right', 20);
  back.addEventListener('click', onBack);
  const avatar = el('span', { class: 'support-avatar' });
  avatar.innerHTML = icon('mail-in', 19);
  const chatTitle = el('strong', { text: 'Поддержка NOXEN' });
  const heading = el('div', { class: 'support-heading' }, [
    chatTitle,
    el('span', { text: 'Личный чат с командой поддержки' }),
  ]);
  const typingLabel = el('span', { class: 'support-typing-state', text: '• Печатает' });
  typingLabel.hidden = true;
  let latestSupportStatus = { online: false, typing: false };
  function updatePresence(status = latestSupportStatus) {
    latestSupportStatus = status;
    const typing = Boolean(status.typing && status.online);
    typingLabel.hidden = !typing;
    typingLabel.classList.toggle('support-typing-state--typing', typing);
  }
  updatePresence();
  header.append(back, avatar, heading, typingLabel);

  const thread = el('div', { class: 'support-thread', role: 'log', 'aria-live': 'polite', 'aria-label': 'Сообщения поддержки' });
  const info = el('div', { class: 'support-info' }, [
    el('span', { class: 'support-info-mark', text: 'N' }),
    el('strong', { text: 'Чат поддержки' }),
    el('span', { text: 'Напишите нам — сообщение попадёт в вашу отдельную очередь поддержки.' }),
    el('span', { class: 'support-hours', text: 'Работа саппорта с 13:00 до 23:00' }),
    el('span', { class: 'support-privacy', text: 'Не отправляйте пароли и API-ключи.' }),
  ]);
  thread.appendChild(info);
  const state = el('p', { class: 'support-state', text: 'Подключаем чат…', role: 'status' });
  thread.appendChild(state);

  const form = el('form', { class: 'support-composer' });
  const uploadTray = el('div', { class: 'support-upload-tray' });
  const fileInput = el('input', {
    class: 'support-file-input',
    type: 'file',
    accept: 'image/*,video/mp4,video/quicktime,video/webm',
    multiple: true,
    'aria-label': 'Выбрать фото или видео',
  });
  fileInput.hidden = true;
  const attach = el('button', { class: 'support-attach', type: 'button', 'aria-label': 'Добавить фото или видео', title: 'Фото и видео', text: '+' });
  attach.addEventListener('click', () => fileInput.click());
  const input = el('textarea', {
    class: 'support-input',
    rows: '1',
    maxlength: '5000',
    placeholder: 'Напишите сообщение…',
    'aria-label': 'Сообщение для поддержки',
  });
  const send = el('button', { class: 'support-send', type: 'submit', 'aria-label': 'Отправить сообщение' });
  send.innerHTML = icon('arrow-up', 19);
  const error = el('p', { class: 'support-error', role: 'status', 'aria-live': 'polite' });
  form.append(uploadTray, fileInput, attach, input, send);
  const footer = el('div', { class: 'support-footer' }, [error, el('span', { text: 'Фото и видео до 15 МБ · до 4 файлов · Enter — отправить' })]);
  view.append(header, thread, form, footer);

  let conversation = null;
  let closedPlaceholderObserved = false;
  let pollTimer = null;
  let presenceTimer = null;
  let typingTimer = null;
  let visitorTyping = false;
  let stopped = false;
  let sending = false;
  let selectedFiles = [];
  let uploadedAttachments = [];
  let editingMessageId = '';
  let editingText = '';
  let editingError = '';
  let savingEdit = false;

  function updateSendButton() {
    send.disabled = sending || Boolean(editingMessageId) || (!input.value.trim() && !selectedFiles.length && !uploadedAttachments.length);
    attach.disabled = sending || Boolean(editingMessageId) || selectedFiles.length + uploadedAttachments.length >= SUPPORT_FILE_COUNT;
    input.disabled = sending || Boolean(editingMessageId);
  }

  function renderUploadTray() {
    uploadTray.replaceChildren();
    for (const [index, file] of selectedFiles.entries()) {
      const chip = el('div', { class: 'support-upload-chip' });
      chip.append(el('span', { text: file.name + ' · ' + formatBytes(file.size) }));
      const remove = el('button', { type: 'button', 'aria-label': 'Убрать ' + file.name, text: '×' });
      remove.addEventListener('click', () => {
        selectedFiles.splice(index, 1);
        renderUploadTray();
        updateSendButton();
      });
      chip.appendChild(remove);
      uploadTray.appendChild(chip);
    }
    for (const attachment of uploadedAttachments) {
      uploadTray.appendChild(el('div', { class: 'support-upload-chip is-uploaded', text: 'Готово: ' + attachment.name + ' · ' + formatBytes(attachment.size) }));
    }
    updateSendButton();
  }

  function reportPresence(typing = visitorTyping, active = document.visibilityState !== 'hidden') {
    return sendSupportPresence(typing, active).catch(() => {});
  }

  function releaseSupportPresence() {
    const body = new Blob([JSON.stringify({ typing: false, active: false })], { type: 'application/json' });
    if (navigator.sendBeacon && navigator.sendBeacon('/api/support/presence', body)) return;
    void fetch('/api/support/presence', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ typing: false, active: false }),
    }).catch(() => {});
  }

  function setVisitorTyping(typing) {
    if (typingTimer) window.clearTimeout(typingTimer);
    typingTimer = null;
    if (visitorTyping !== typing) {
      visitorTyping = typing;
      void reportPresence(typing);
    }
    if (typing) typingTimer = window.setTimeout(() => setVisitorTyping(false), 4000);
  }

  presenceTimer = window.setInterval(() => void reportPresence(), PRESENCE_INTERVAL);
  const visibilityHandler = () => {
    const active = document.visibilityState !== 'hidden';
    if (!active) {
      if (typingTimer) window.clearTimeout(typingTimer);
      typingTimer = null;
      visitorTyping = false;
    }
    void reportPresence(active && visitorTyping, active);
  };
  const pageshowHandler = () => {
    if (document.visibilityState !== 'hidden') void reportPresence(visitorTyping, true);
  };
  document.addEventListener('visibilitychange', visibilityHandler);
  window.addEventListener('pagehide', releaseSupportPresence);
  window.addEventListener('pageshow', pageshowHandler);

  function supportMessageCopyContent(message) {
    const text = message.text || '';
    const attachments = (message.attachments || []).map((attachment) => attachment.name);
    return [text, attachments.length ? 'Вложения: ' + attachments.join(', ') : ''].filter(Boolean).join('\n\n');
  }

  async function copySupportMessage(message, button) {
    const copied = await copyText(supportMessageCopyContent(message));
    if (!copied) {
      error.textContent = 'Не удалось скопировать сообщение.';
      return;
    }
    const label = button.textContent;
    button.textContent = 'Скопировано';
    window.setTimeout(() => { if (button.isConnected) button.textContent = label; }, 1400);
  }

  function renderMessages(messages, forceBottom = false) {
    const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 90;
    thread.replaceChildren(info);
    state.textContent = messages.length ? '' : 'Начните диалог — мы ответим здесь.';
    state.hidden = messages.length > 0;
    thread.appendChild(state);
    for (const message of messages) {
      const outgoing = message.sender === 'user';
      const bubble = el('article', { class: 'support-message' + (outgoing ? ' support-message--user' : ' support-message--team') });
      bubble.appendChild(el('div', { class: 'support-message-sender', text: outgoing ? 'Вы' : 'Поддержка' }));
      if (outgoing && editingMessageId === message.id) {
        const editForm = el('form', { class: 'support-message-edit-form' });
        const editor = el('textarea', { class: 'support-message-editor', maxlength: '5000', 'aria-label': 'Изменить сообщение' });
        editor.value = editingText;
        editor.addEventListener('input', () => { editingText = editor.value; });
        const controls = el('div', { class: 'support-message-edit-controls' });
        const save = el('button', { class: 'support-message-action is-primary', type: 'submit', text: savingEdit ? 'Сохраняем…' : 'Сохранить' });
        save.disabled = savingEdit;
        const cancel = el('button', { class: 'support-message-action', type: 'button', text: 'Отмена' });
        cancel.addEventListener('click', () => {
          editingMessageId = '';
          editingText = '';
          editingError = '';
          renderMessages(conversation.messages || []);
        });
        controls.append(save, cancel);
        editForm.append(editor, controls);
        editForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (savingEdit) return;
          savingEdit = true;
          editingText = editor.value;
          editingError = '';
          try {
            const result = await editSupportMessage(message.id, editingText);
            conversation = result.chat;
            updatePresence(result.support || { online: false, typing: false });
            editingMessageId = '';
            editingText = '';
          } catch (err) {
            if (err.status === 409) {
              editingMessageId = '';
              editingText = '';
              editingError = '';
              try { await refreshChat(false); } catch (refreshError) { /* опрос повторит загрузку */ }
            } else {
              editingError = err.message || 'Не удалось изменить сообщение.';
            }
          } finally {
            savingEdit = false;
            renderMessages(conversation.messages || [], !editingMessageId);
            if (editingMessageId) {
              const activeEditor = thread.querySelector('.support-message-editor');
              if (activeEditor) activeEditor.focus();
            }
          }
        });
        bubble.append(editForm, el('p', { class: 'support-message-edit-error', text: editingError }));
      } else if (message.text) {
        bubble.appendChild(el('div', { class: 'support-message-text', text: message.text }));
      }
      if (message.attachments && message.attachments.length) {
        const media = el('div', { class: 'support-message-attachments' });
        for (const attachment of message.attachments) media.appendChild(supportMedia(attachment));
        bubble.appendChild(media);
      }
      bubble.appendChild(el('time', {
        class: 'support-message-time',
        text: messageTime(message.editedAt || message.createdAt) + (message.editedAt ? ' · изменено' : ''),
        datetime: new Date(message.editedAt || message.createdAt).toISOString(),
      }));
      const actions = el('div', { class: 'support-message-actions' });
      const copy = el('button', { class: 'support-message-action', type: 'button', text: 'Копировать' });
      copy.addEventListener('click', () => void copySupportMessage(message, copy));
      actions.appendChild(copy);
      if (outgoing && message.text && editingMessageId !== message.id) {
        const edit = el('button', { class: 'support-message-action', type: 'button', text: 'Изменить' });
        edit.addEventListener('click', () => {
          editingMessageId = message.id;
          editingText = message.text;
          editingError = '';
          renderMessages(conversation.messages || []);
          const activeEditor = thread.querySelector('.support-message-editor');
          if (activeEditor) activeEditor.focus();
        });
        actions.appendChild(edit);
      }
      bubble.appendChild(actions);
      thread.appendChild(bubble);
    }
    if (forceBottom || nearBottom) thread.scrollTop = thread.scrollHeight;
    updateSendButton();
  }

  async function refreshChat(initial = false) {
    if (initial && telegramInitData) {
      try { await linkSupportTelegram(telegramInitData); } catch (err) { /* support remains available outside Telegram */ }
    }
    const result = await fetchSupportChat();
    if (stopped || editingMessageId) return;
    const previousChatId = conversation && conversation.chatId;
    conversation = result.chat;
    const justClosed = Boolean((result.closed && !closedPlaceholderObserved) || (previousChatId && conversation.chatId !== previousChatId));
    closedPlaceholderObserved = Boolean(result.closed);
    if (justClosed) {
      input.value = '';
      selectedFiles = [];
      uploadedAttachments = [];
      editingMessageId = '';
      editingText = '';
      editingError = '';
      error.textContent = '';
    }
    chatTitle.textContent = conversation.title || (conversation.ticketNumber ? 'Ticket#' + conversation.ticketNumber : 'Поддержка NOXEN');
    updatePresence(result.support || { online: false, typing: false });
    if (initial && !result.closed && !conversation.messages.length && !input.value) input.value = INITIAL_MESSAGE;
    if (!sending) {
      uploadedAttachments = Array.isArray(conversation.pendingAttachments) ? conversation.pendingAttachments : [];
      renderUploadTray();
    }
    renderMessages(conversation.messages || [], initial);
    if (result.closed && !conversation.messages.length) state.textContent = 'Обращение закрыто. Напишите сообщение, чтобы открыть новое.';
    updateSendButton();
  }

  async function poll() {
    if (editingMessageId || document.visibilityState === 'hidden') return;
    try {
      await refreshChat(false);
    } catch (err) {
      if (!stopped) state.textContent = 'Нет соединения. Проверьте интернет — чат обновится автоматически.';
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if ((!message && !selectedFiles.length && !uploadedAttachments.length) || sending) return;
    setVisitorTyping(false);
    sending = true;
    updateSendButton();
    error.textContent = '';
    try {
      const filesToUpload = selectedFiles.slice();
      for (let index = 0; index < filesToUpload.length; index += 1) {
        const file = filesToUpload[index];
        error.textContent = 'Загрузка файла ' + (index + 1) + ' из ' + filesToUpload.length + '…';
        const result = await uploadSupportAttachment(file);
        if (stopped) return;
        uploadedAttachments.push(result.attachment);
        selectedFiles = selectedFiles.filter((item) => item !== file);
        renderUploadTray();
      }
      error.textContent = 'Отправка…';
      const result = await sendSupportMessage(message, uploadedAttachments);
      if (stopped) return;
      conversation = result.chat;
      closedPlaceholderObserved = false;
      chatTitle.textContent = conversation.title || (conversation.ticketNumber ? 'Ticket#' + conversation.ticketNumber : 'Поддержка NOXEN');
      input.value = '';
      uploadedAttachments = Array.isArray(conversation.pendingAttachments) ? conversation.pendingAttachments : [];
      renderUploadTray();
      renderMessages(conversation.messages || [], true);
      error.textContent = '';
    } catch (err) {
      error.textContent = err.message || 'Не удалось отправить сообщение. Повторите попытку.';
    } finally {
      sending = false;
      updateSendButton();
    }
  });

  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = '';
    const errors = [];
    for (const file of files) {
      if (selectedFiles.length + uploadedAttachments.length >= SUPPORT_FILE_COUNT) {
        errors.push('Можно отправить не больше ' + SUPPORT_FILE_COUNT + ' файлов за раз.');
        break;
      }
      if (!supportAttachmentMime(file)) {
        errors.push('«' + file.name + '»: выберите фото JPG, PNG, GIF, WebP или видео MP4, MOV, WebM.');
        continue;
      }
      if (file.size > SUPPORT_FILE_MAX) {
        errors.push('«' + file.name + '» больше 15 МБ.');
        continue;
      }
      selectedFiles.push(file);
    }
    error.textContent = errors.join(' ');
    renderUploadTray();
  });

  input.addEventListener('input', () => {
    setVisitorTyping(Boolean(input.value.trim()));
    updateSendButton();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  refreshChat(true).then(() => {
    if (!stopped) pollTimer = window.setInterval(poll, POLL_INTERVAL);
  }).catch((err) => {
    state.textContent = err.message || 'Не удалось открыть чат. Проверьте интернет и попробуйте ещё раз.';
    const retry = el('button', { class: 'support-retry', type: 'button', text: 'Повторить' });
    retry.addEventListener('click', () => {
      retry.remove();
      state.textContent = 'Подключаем чат…';
      refreshChat(true).then(() => {
        if (!stopped) pollTimer = window.setInterval(poll, POLL_INTERVAL);
      }).catch((error_) => { state.textContent = error_.message || 'Не удалось открыть чат.'; });
    });
    thread.appendChild(retry);
  });

  return {
    view,
    destroy() {
      stopped = true;
      if (pollTimer) window.clearInterval(pollTimer);
      if (presenceTimer) window.clearInterval(presenceTimer);
      if (typingTimer) window.clearTimeout(typingTimer);
      visitorTyping = false;
      document.removeEventListener('visibilitychange', visibilityHandler);
      window.removeEventListener('pagehide', releaseSupportPresence);
      window.removeEventListener('pageshow', pageshowHandler);
      releaseSupportPresence();
    },
  };
}
