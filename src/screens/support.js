// Чат с поддержкой: отдельный поток сообщений, который виден в админ-панели.

import { el } from '../dom.js';
import { icon } from '../icons.js';
import { fetchSupportChat, sendSupportMessage, sendSupportPresence } from '../api.js';

const INITIAL_MESSAGE = 'Приветствую! Нужна помощь с сервисом NOXEN.';
const POLL_INTERVAL = 6000;
const PRESENCE_INTERVAL = 10000;

function messageTime(value) {
  if (!value) return '';
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function supportScreen({ onBack }) {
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
  const presenceBlock = el('div', { class: 'support-presence-block' });
  const presence = el('span', { class: 'support-presence', role: 'status', 'aria-live': 'polite' });
  const presenceDot = el('span', { class: 'support-presence-dot', 'aria-hidden': 'true' });
  const presenceLabel = el('span');
  const typingLabel = el('span', { class: 'support-typing-state', text: '• Печатает' });
  typingLabel.hidden = true;
  presence.append(presenceDot, presenceLabel);
  presenceBlock.append(presence, typingLabel);
  let latestSupportStatus = { online: false, typing: false };
  function updatePresence(status = latestSupportStatus) {
    latestSupportStatus = status;
    const online = Boolean(status.online);
    const typing = Boolean(status.typing && online);
    presence.classList.toggle('support-presence--online', online);
    presence.classList.toggle('support-presence--offline', !online);
    presenceLabel.textContent = online ? 'В сети' : 'Не в сети';
    typingLabel.hidden = !typing;
    typingLabel.classList.toggle('support-typing-state--typing', typing);
  }
  updatePresence();
  header.append(back, avatar, heading, presenceBlock);

  const thread = el('div', { class: 'support-thread', role: 'log', 'aria-live': 'polite', 'aria-label': 'Сообщения поддержки' });
  const info = el('div', { class: 'support-info' }, [
    el('span', { class: 'support-info-mark', text: 'N' }),
    el('strong', { text: 'Чат поддержки' }),
    el('span', { text: 'Напишите нам — сообщение попадёт в общую очередь поддержки.' }),
    el('span', { class: 'support-hours', text: 'Работа саппорта с 13:00 до 23:00' }),
    el('span', { class: 'support-privacy', text: 'Не отправляйте пароли и API-ключи.' }),
  ]);
  thread.appendChild(info);
  const state = el('p', { class: 'support-state', text: 'Подключаем чат…', role: 'status' });
  thread.appendChild(state);

  const form = el('form', { class: 'support-composer' });
  const input = el('textarea', {
    class: 'support-input',
    rows: '1',
    maxlength: '5000',
    placeholder: 'Напишите сообщение…',
    'aria-label': 'Сообщение для поддержки',
  });
  const send = el('button', { class: 'support-send', type: 'submit', 'aria-label': 'Отправить сообщение' });
  send.innerHTML = icon('arrow-up', 19);
  const error = el('p', { class: 'support-error', role: 'status' });
  form.append(input, send);
  const footer = el('div', { class: 'support-footer' }, [error, el('span', { text: 'Enter — отправить · Shift + Enter — новая строка' })]);
  view.append(header, thread, form, footer);

  let conversation = null;
  let pollTimer = null;
  let presenceTimer = null;
  let typingTimer = null;
  let visitorTyping = false;
  let stopped = false;
  let sending = false;

  function reportPresence(typing = visitorTyping) {
    return sendSupportPresence(typing).catch(() => {});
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

  function renderMessages(messages, forceBottom = false) {
    const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 90;
    thread.replaceChildren(info);
    state.textContent = messages.length ? '' : 'Начните диалог — мы ответим здесь.';
    state.hidden = messages.length > 0;
    thread.appendChild(state);
    for (const message of messages) {
      const outgoing = message.sender === 'user';
      const bubble = el('article', { class: 'support-message' + (outgoing ? ' support-message--user' : ' support-message--team') });
      bubble.append(
        el('div', { class: 'support-message-sender', text: outgoing ? 'Вы' : 'Поддержка' }),
        el('div', { class: 'support-message-text', text: message.text }),
        el('time', { class: 'support-message-time', text: messageTime(message.createdAt), datetime: new Date(message.createdAt).toISOString() }),
      );
      thread.appendChild(bubble);
    }
    if (forceBottom || nearBottom) thread.scrollTop = thread.scrollHeight;
  }

  async function refreshChat(initial = false) {
    const result = await fetchSupportChat();
    if (stopped) return;
    conversation = result.chat;
    chatTitle.textContent = conversation.title || (conversation.ticketNumber ? 'Ticket#' + conversation.ticketNumber : 'Поддержка NOXEN');
    updatePresence(result.support || { online: false, typing: false });
    if (initial && !conversation.messages.length && !input.value) input.value = INITIAL_MESSAGE;
    renderMessages(conversation.messages || [], initial);
  }

  async function poll() {
    try {
      await refreshChat(false);
    } catch (err) {
      if (!stopped) state.textContent = 'Нет соединения. Проверьте интернет — чат обновится автоматически.';
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || sending) return;
    setVisitorTyping(false);
    sending = true;
    send.disabled = true;
    error.textContent = '';
    try {
      const result = await sendSupportMessage(message);
      if (stopped) return;
      conversation = result.chat;
      chatTitle.textContent = conversation.title || (conversation.ticketNumber ? 'Ticket#' + conversation.ticketNumber : 'Поддержка NOXEN');
      input.value = '';
      renderMessages(conversation.messages || [], true);
    } catch (err) {
      error.textContent = err.message || 'Не удалось отправить сообщение. Повторите попытку.';
    } finally {
      sending = false;
      send.disabled = false;
    }
  });

  input.addEventListener('input', () => setVisitorTyping(Boolean(input.value.trim())));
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
      if (visitorTyping) {
        visitorTyping = false;
        void reportPresence(false);
      }
    },
  };
}
