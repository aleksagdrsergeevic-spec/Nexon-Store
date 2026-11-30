// Экран чата: заголовок, лента сообщений и композер.
// Пустой диалог держит композер по центру, с сообщениями — внизу.

import { el, toast } from '../dom.js';
import { chatHeader } from '../components/chat-header.js';
import { createMessageList } from '../components/message-list.js';
import { createChatInput } from '../components/chat-input.js';
import { store } from '../store.js';
import { openHistoryDrawer, openChatActions } from '../dialogs.js';
import { confirmSheet, openSheet } from '../sheets.js';
import {
  startTurn, stopTurn, isGenerating, subscribeTurn, regenerate, retryTurn, editUserMessage,
} from '../conversation.js';

export function chatScreen({ chatId, draft = '', onNewChat, onNavigateHistory, onOpenProfile }) {
  const chat = store.chat(chatId);
  if (!chat) return null;

  const view = el('section', { class: 'view chat-view' });
  let currentTitle = chat.title;

  const header = chatHeader({
    title: currentTitle,
    onMenu: () => openHistoryDrawer({
      activeId: chatId,
      onPick: (id) => onNavigateHistory(id),
      onNew: onNewChat,
      onDelete: (id) => {
        if (id === chatId) onNewChat();
      },
    }),
    onTitle: () => openChatActions({
      chat: store.chat(chatId),
      onNew: onNewChat,
      onHistory: () => openHistoryDrawer({ activeId: chatId, onPick: onNavigateHistory, onNew: onNewChat }),
      onRename: (name) => {
        store.renameChat(chatId, name);
        currentTitle = store.chat(chatId).title;
        header.querySelector('.chat-header-name').textContent = currentTitle;
        toast('Диалог переименован');
      },
      onDelete: async () => {
        const ok = await confirmSheet({
          title: 'Удалить диалог?',
          message: 'Сообщения исчезнут с этого устройства.',
          confirmLabel: 'Удалить',
          danger: true,
        });
        if (!ok) return;
        stopTurn(chatId);
        store.removeChat(chatId);
        toast('Диалог удалён');
        onNewChat();
      },
      onExport: async () => {
        const current = store.chat(chatId);
        const text = current.messages
          .map((m) => (m.role === 'user' ? 'Вы: ' : (m.model || 'AI') + ': ') + (m.content || ''))
          .join('\n\n');
        const { copyText } = await import('../dom.js');
        const ok = await copyText(text);
        toast(ok ? 'Диалог скопирован' : 'Не удалось скопировать', ok ? 'info' : 'error');
      },
    }),
    onNew: onNewChat,
  });

  const list = createMessageList({
    onRegenerate: (msg) => {
      if (isGenerating(chatId)) return;
      regenerate(chatId, msg.id);
    },
    onRetry: (msg) => {
      if (isGenerating(chatId)) return;
      retryTurn(chatId, msg.id);
    },
    onRate: (msg, value) => {
      store.updateMessage(chatId, msg.id, { rating: value });
      if (value) toast(value === 'up' ? 'Отмечено как полезное' : 'Отметили: ответ плохой');
    },
    onEditUser: (msg) => editMessage(msg),
  });

  const input = createChatInput({
    placeholder: 'Спросите что угодно…',
    initialText: draft,
    initialMode: chat.mode || 'chat',
    getModel: () => (store.chat(chatId) ? store.chat(chatId).model : store.settings().model),
    onModelPick: (id) => {
      const current = store.chat(chatId);
      if (current) {
        current.model = id;
        store.save();
      }
      store.setSetting('model', id);
      input.refreshModel();
    },
    onSend: ({ text, attachments, mode }) => send(text, attachments, mode),
    onStop: () => {
      stopTurn(chatId);
    },
    isBusy: () => isGenerating(chatId),
  });

  view.append(header, list.el, input.el);
  layout();

  /* --------------------------------------------------------------- send -- */

  function send(text, attachments, mode) {
    const current = store.chat(chatId);
    if (!current) return false;

    const model = store.settings().model || current.model;
    if (!model) {
      toast('Сначала выберите модель — кнопка модели в блоке ввода', 'error');
      return false;
    }

    if (!current.messages.length) current.model = model;
    if (!current.model) current.model = model;
    current.mode = mode;
    store.save();

    const userMsg = {
      id: 'msg-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      role: 'user',
      content: text,
      attachments,
      createdAt: Date.now(),
    };
    store.addMessage(chatId, userMsg);
    syncList();
    layout();
    list.scrollToBottom(true);

    startTurn(chatId);
    list.scrollToBottom(true);
    return true;
  }

  function editMessage(msg) {
    const textarea = el('textarea', { class: 'field-textarea', style: 'min-height:120px' });
    textarea.value = msg.content || '';
    const sheet = openSheet({
      title: 'Изменить сообщение',
      subtitle: 'Ответ будет сгенерирован заново',
      body: el('div', {}, [
        el('div', { class: 'sheet-field' }, [textarea]),
        el('div', { class: 'sheet-buttons' }, [
          el('button', { class: 'btn btn--ghost btn--full', type: 'button', text: 'Отмена', onclick: () => sheet.close() }),
          el('button', {
            class: 'btn btn--primary btn--full',
            type: 'button',
            text: 'Отправить',
            onclick: () => {
              const next = textarea.value.trim();
              if (!next) {
                toast('Текст пустой', 'error');
                return;
              }
              sheet.close();
              if (isGenerating(chatId)) stopTurn(chatId);
              editUserMessage(chatId, msg.id, next);
              syncList();
              list.scrollToBottom(true);
            },
          }),
        ]),
      ]),
    });
    setTimeout(() => textarea.focus(), 80);
  }

  /* ------------------------------------------------------------- render -- */

  function syncList() {
    const current = store.chat(chatId);
    if (!current) return;
    list.sync(current);
    if (current.title !== currentTitle) {
      currentTitle = current.title;
      const nameEl = header.querySelector('.chat-header-name');
      if (nameEl) nameEl.textContent = currentTitle;
    }
  }

  function layout() {
    const current = store.chat(chatId);
    const empty = !current || !current.messages.length;
    if (empty) {
      input.el.classList.add('composer-dock--center');
      if (!view.contains(list.el)) view.insertBefore(list.el, input.el);
      list.el.style.display = 'none';
    } else {
      input.el.classList.remove('composer-dock--center');
      list.el.style.display = '';
    }
    header.classList.toggle('chat-header--bordered', !empty);
  }

  const unsubscribe = subscribeTurn(chatId, (event) => {
    if (event.type === 'start') {
      layout();
      syncList();
      input.setBusy(true);
      list.scrollToBottom();
      return;
    }
    if (event.type === 'delta') {
      // Точечно обновляем только стримящуюся карточку.
      const current = store.chat(chatId);
      if (current) list.sync(current);
      list.scrollToBottom();
      return;
    }
    if (event.type === 'done' || event.type === 'error') {
      syncList();
      input.setBusy(false);
      list.scrollToBottom();
      return;
    }
    if (event.type === 'finish') {
      syncList();
      input.setBusy(false);
    }
  });

  syncList();
  if (isGenerating(chatId)) {
    input.setBusy(true);
    list.scrollToBottom(true);
  }

  return {
    view,
    destroy() {
      unsubscribe();
      input.destroy();
      list.destroy();
    },
  };
}
