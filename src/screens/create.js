// Экран «Создать»: новый диалог с композером по центру, как в референсе.

import { el } from '../dom.js';
import { chatHeader } from '../components/chat-header.js';
import { createChatInput } from '../components/chat-input.js';
import { openHistoryDrawer, openChatActions } from '../dialogs.js';
import { store } from '../store.js';
import { compactName, modelState } from '../models.js';

export function createScreen({ status, onStart, onOpenChat, onOpenProfile }) {
  const view = el('section', { class: 'view create-view' });

  let draftTitle = 'Новый чат';
  let hasCustomTitle = false;
  let header;

  function resetDraft() {
    input.clear();
    draftTitle = 'Новый чат';
    hasCustomTitle = false;
    header.setTitle(draftTitle);
    centerTitle.textContent = 'Новый диалог';
    input.focus();
  }

  const showChats = () => openHistoryDrawer({
    activeId: null,
    onPick: onOpenChat,
    onNew: resetDraft,
  });

  const showActions = () => openChatActions({
    chat: { title: draftTitle, messages: [], updatedAt: Date.now() },
    onNew: resetDraft,
    onHistory: showChats,
    onRename: (name) => {
      draftTitle = name || 'Новый диалог';
      hasCustomTitle = true;
      header.setTitle(draftTitle);
      centerTitle.textContent = draftTitle;
    },
  });

  header = chatHeader({
    title: 'Новый чат',
    subtitle: status.ready ? 'модель: ' + (compactName(store.settings().model) || 'не выбрана') : 'шлюз не подключён',
    onMenu: showChats,
    onTitle: showChats,
    onNew: showActions,
  });
  const center = el('div', { class: 'create-center' });
  center.appendChild(el('div', { class: 'create-mark', text: 'N' }));
  const centerTitle = el('div', { class: 'create-title', text: 'Новый диалог' });
  center.appendChild(centerTitle);

  const hint = el('p', { class: 'create-hint' });
  const updateHint = () => {
    hint.textContent = modelState.list.length
      ? 'Моделей на шлюзе: ' + modelState.list.length + '. Выбрана ' + (compactName(store.settings().model) || 'никакая') + '.'
      : (status.ready ? 'Шлюз отвечает, но список моделей пуст.' : 'Подключите шлюз в профиле — без адреса и ключа ответы не придут.');
  };
  updateHint();
  center.appendChild(hint);

  const input = createChatInput({
    placeholder: 'Опишите задачу…',
    initialMode: store.settings().mode || 'chat',
    getModel: () => store.settings().model,
    onModelPick: (id) => {
      store.setSetting('model', id);
      input.refreshModel();
      updateHint();
    },
    onSend: ({ text, attachments, mode }) => {
      store.setSetting('mode', mode);
      onStart(mode, { text, attachments, title: hasCustomTitle ? draftTitle : '' });
    },
    isBusy: () => false,
  });
  center.appendChild(input.el);

  const toHistory = el('button', { class: 'create-link', type: 'button', text: 'Вся история диалогов' });
  toHistory.addEventListener('click', () => openHistoryDrawer({ activeId: null, onPick: onOpenChat, onNew: resetDraft }));
  center.appendChild(toHistory);

  view.append(header, center);
  return { view, input, updateHint, destroy: () => input.destroy() };
}
