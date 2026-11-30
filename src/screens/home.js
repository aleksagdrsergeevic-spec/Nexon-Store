// Экран «Главная»: обзор, статус подключения и плитки разделов.

import { el } from '../dom.js';
import { icon } from '../icons.js';
import { openModelSheet } from '../components/model-selector.js';
import { store } from '../store.js';
import { modelState, compactName } from '../models.js';

export function homeScreen({ status, onStart, onOpenIdeas, onOpenProfile }) {
  const view = el('section', { class: 'view' });
  const scroll = el('div', { class: 'home' });

  const hero = el('div', { class: 'hero' });
  hero.appendChild(el('div', { class: 'hero-glow' }));
  hero.appendChild(el('div', { class: 'hero-brand' }, [
    el('span', { class: 'logo-mark', text: 'N' }),
    el('span', { class: 'logo-word', text: 'NEXON' }),
    el('span', { class: 'logo-sub', text: 'STORE' }),
  ]));
  hero.appendChild(el('h1', { class: 'hero-title', html: 'Все нейросети<br />в одном чате' }));
  hero.appendChild(el('p', {
    class: 'hero-sub',
    text: 'Один диалог — все подключённые модели шлюза. Выбирайте модель под задачу и не теряйте историю.',
  }));
  scroll.appendChild(hero);

  /* статус подключения */
  const stats = store.stats();
  const connected = status.ready;
  const statusCard = el('button', { class: 'status-card' + (connected ? '' : ' status-card--warn'), type: 'button' });
  const statusIcon = el('span', { class: 'status-card-icon' });
  statusIcon.innerHTML = icon(connected ? 'coins' : 'key', 19);
  const statusBody = el('div', { class: 'status-card-body' }, [
    el('div', {
      class: 'status-card-title',
      text: connected
        ? (modelState.list.length ? modelState.list.length + ' моделей доступно' : 'Шлюз подключён')
        : 'Подключите шлюз',
    }),
    el('div', {
      class: 'status-card-sub',
      text: connected
        ? (stats.requests ? stats.requests + ' ответов · ' + stats.chats + ' диалогов' : 'Ключ и адрес приняты — можно начинать')
        : 'Укажите адрес и ключ API в профиле',
    }),
  ]);
  const chevron = el('span', { class: 'status-card-chevron' });
  chevron.innerHTML = icon('chevron-right', 18);
  statusCard.append(statusIcon, statusBody, chevron);
  statusCard.addEventListener('click', onOpenProfile);
  scroll.appendChild(statusCard);

  /* плитки */
  const tiles = el('div', { class: 'tiles' });

  const tile = (iconName, title, sub, onClick) => {
    const button = el('button', { class: 'tile', type: 'button' });
    const iconWrap = el('span', { class: 'tile-icon' });
    iconWrap.innerHTML = icon(iconName, 20);
    button.append(iconWrap, el('span', { class: 'tile-title', text: title }), el('span', { class: 'tile-sub', text: sub }));
    button.addEventListener('click', onClick);
    return button;
  };

  const modelTile = tile('slab', 'Модель', compactName(store.settings().model) || 'не выбрана', () => pickModel());

  tiles.append(
    tile('message', 'Чат', 'Начать диалог', () => onStart('chat')),
    tile('image', 'Картинка', 'Разбор изображений', () => onStart('image')),
    tile('sparkles', 'Идеи', 'Готовые запросы', onOpenIdeas),
    modelTile,
  );
  scroll.appendChild(tiles);

  scroll.appendChild(el('p', {
    class: 'home-note',
    text: 'Ответы приходят от моделей, подключённых к вашему шлюзу. Nexon Store не подменяет их и не придумывает ответы.',
  }));

  function updateModelTile() {
    const sub = modelTile.querySelector('.tile-sub');
    if (sub) sub.textContent = compactName(store.settings().model) || 'не выбрана';
  }

  function pickModel() {
    openModelSheet({
      currentId: store.settings().model,
      onPick: (id) => {
        store.setSetting('model', id);
        updateModelTile();
      },
    });
  }

  view.appendChild(scroll);

  return { view, updateModelTile };
}
