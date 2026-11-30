// Селектор модели: чип в композере + шторка со списком, поиском и группировкой.

import { el } from '../dom.js';
import { icon } from '../icons.js';
import { openSheet } from '../sheets.js';
import { modelState, loadModels, compactName, modelMeta, shortName, findModel, pickDefault } from '../models.js';

function avatarLetters(id) {
  return shortName(id)
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'AI';
}

function iconNode(name, size) {
  const tpl = document.createElement('template');
  tpl.innerHTML = icon(name, size);
  return tpl.content.firstElementChild;
}

/**
 * Шторка выбора модели. onPick(id) вызывается только после выбора пользователя.
 */
export async function openModelSheet({ currentId = '', onPick }) {
  if (!modelState.list.length) await loadModels(true);

  const body = el('div', {});
  const searchWrap = el('div', { class: 'sheet-search-wrap' });
  const searchBox = el('div', { class: 'sheet-search' });
  searchBox.innerHTML = icon('search', 16);
  const searchInput = el('input', { type: 'search', placeholder: 'Поиск модели', autocomplete: 'off' });
  searchBox.appendChild(searchInput);
  searchWrap.appendChild(searchBox);

  const listWrap = el('div', { style: 'padding-bottom:6px' });
  body.append(searchWrap, listWrap);

  const sheet = openSheet({
    title: 'Модель',
    subtitle: modelState.list.length ? 'Доступно ' + modelState.list.length + ' в Noxen' : '',
    body,
  });

  function rows() {
    const query = searchInput.value.trim().toLowerCase();
    const list = modelState.list.filter((model) => {
      if (!query) return true;
      return (model.id + ' ' + (model.family || '') + ' ' + (model.label || '')).toLowerCase().includes(query);
    });

    listWrap.innerHTML = '';

    if (modelState.loading) {
      listWrap.appendChild(el('div', { class: 'empty' }, [
        el('div', { class: 'spinner' }),
        el('div', { class: 'empty-text', text: 'Загружаем модели Noxen…' }),
      ]));
      return;
    }

    if (!list.length) {
      listWrap.appendChild(el('div', { class: 'empty' }, [
        iconNode('alert', 22),
        el('div', { class: 'empty-title', text: modelState.list.length ? 'Ничего не нашлось' : 'Модели не загрузились' }),
        el('div', { class: 'empty-text', text: modelState.error || modelState.message || 'Проверьте подключение в «Профиле».' }),
        el('button', {
          class: 'btn btn--ghost',
          type: 'button',
          text: 'Обновить список',
          onclick: async () => {
            await loadModels(true);
            rows();
          },
        }),
      ]));
      return;
    }

    const groups = new Map();
    for (const model of list) {
      const key = model.family || 'Другие';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(model);
    }

    for (const [family, models] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      listWrap.appendChild(el('div', { class: 'model-group-label', text: family }));
      for (const model of models) {
        const row = el('button', {
          class: 'model-row' + (model.id === currentId ? ' is-active' : ''),
          type: 'button',
        });
        row.append(
          el('span', { class: 'model-chip-dot', text: avatarLetters(model.id) }),
          el('div', { class: 'model-row-main' }, [
            el('div', { class: 'model-row-name', text: model.name || model.id }),
            el('div', { class: 'model-row-meta', text: modelMeta(model) || 'доступна в Noxen' }),
          ]),
        );
        if (model.id === currentId) row.appendChild(iconNode('check', 17));
        else if (model.available === false) row.appendChild(el('span', { class: 'badge', text: 'нет' }));

        row.addEventListener('click', () => {
          sheet.close();
          if (onPick) onPick(model.id);
        });
        listWrap.appendChild(row);
      }
    }
  }

  searchInput.addEventListener('input', rows);
  rows();
  if (modelState.list.length > 10) setTimeout(() => searchInput.focus(), 90);
  return sheet;
}

export function createModelSelector({ getModel, onPick }) {
  const chip = el('button', { class: 'model-chip', type: 'button', 'aria-label': 'Выбрать модель' });
  const dot = el('span', { class: 'model-chip-dot' });
  const name = el('span', { class: 'model-chip-name' });
  chip.append(dot, name, iconNode('chevron-down', 14));

  function paint() {
    const id = getModel();
    const model = findModel(id);
    dot.textContent = id ? avatarLetters(id) : 'AI';
    name.textContent = id ? (model && model.name ? model.name : compactName(id)) : modelState.loading ? 'Загрузка…' : 'Выбрать модель';
    chip.title = model ? (model.label || model.id) : id || 'Модель не выбрана';
  }

  async function open() {
    if (!modelState.list.length) await loadModels(true);
    paint();
    await openModelSheet({
      currentId: getModel(),
      onPick: (id) => {
        onPick(id);
        paint();
      },
    });
  }

  chip.addEventListener('click', open);

  async function ensure() {
    if (!modelState.list.length) await loadModels();
    paint();
    if (!getModel() && modelState.list.length) onPick(pickDefault(modelState.list));
  }

  paint();
  ensure();

  return { el: chip, paint, refresh: ensure, open };
}
