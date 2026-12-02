// Экран «Главная»: обзор, статус подключения и плитки разделов.

import { el } from '../dom.js';
import { icon } from '../icons.js';
import { store } from '../store.js';
import { modelState } from '../models.js';

export function homeScreen({ status, onStart, onOpenProfile, onSupport }) {
  const view = el('section', { class: 'view' });
  const scroll = el('div', { class: 'home' });

  const hero = el('div', { class: 'hero' });
  hero.appendChild(el('div', { class: 'hero-glow' }));
  hero.appendChild(el('div', { class: 'hero-brand' }, [
    el('span', { class: 'logo-mark', text: 'N' }),
    el('span', { class: 'logo-word', text: 'NOXEN' }),
    el('span', { class: 'logo-sub', text: 'STORE' }),
  ]));
  hero.appendChild(el('h1', { class: 'hero-title', html: 'Все AI-агенты<br />в одном чате' }));
  hero.appendChild(el('p', {
    class: 'hero-sub',
    text: 'Один диалог — доступные модели Noxen. Выбирайте модель под задачу и не теряйте историю.',
  }));
  scroll.appendChild(hero);

  const stats = store.stats();
  const connected = status.ready;
  const statusCard = el('button', { class: 'status-card' + (connected ? '' : ' status-card--warn'), type: 'button' });
  const statusIcon = el('span', { class: 'status-card-icon' });
  statusIcon.innerHTML = icon(connected ? 'coins' : 'key', 19);
  const statusBody = el('div', { class: 'status-card-body' }, [
    el('div', {
      class: 'status-card-title',
      text: connected
        ? (modelState.list.length ? modelState.list.length + ' моделей доступно' : 'Noxen подключён')
        : 'Подключите Noxen',
    }),
    el('div', {
      class: 'status-card-sub',
      text: connected
        ? (stats.requests ? stats.requests + ' ответов · ' + stats.chats + ' диалогов' : 'Ключ подтверждён — можно начинать')
        : 'Введите личный ключ Noxen в профиле',
    }),
  ]);
  const chevron = el('span', { class: 'status-card-chevron' });
  chevron.innerHTML = icon('chevron-right', 18);
  statusCard.append(statusIcon, statusBody, chevron);
  statusCard.addEventListener('click', onOpenProfile);
  scroll.appendChild(statusCard);

  const tiles = el('div', { class: 'tiles' });
  const tileContent = (container, iconName, title, sub) => {
    const iconWrap = el('span', { class: 'tile-icon' });
    iconWrap.innerHTML = icon(iconName, 20);
    container.append(iconWrap, el('span', { class: 'tile-title', text: title }), el('span', { class: 'tile-sub', text: sub }));
  };
  const tile = (iconName, title, sub, onClick) => {
    const button = el('button', { class: 'tile', type: 'button' });
    tileContent(button, iconName, title, sub);
    button.addEventListener('click', onClick);
    return button;
  };
  const tileLink = (iconName, title, sub, href) => {
    const link = el('a', {
      class: 'tile tile-link',
      href,
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    tileContent(link, iconName, title, sub);
    return link;
  };
  const supportTile = el('button', { class: 'tile', type: 'button' });
  tileContent(supportTile, 'mail-in', 'Поддержка', 'Открыть чат поддержки');
  supportTile.addEventListener('click', onSupport);

  const chatColumn = el('div', { class: 'tile-column' });
  chatColumn.append(
    tile('message', 'Чат', 'Начать диалог', () => onStart('chat')),
    tileLink('coin', 'Купить токены', 'Открыть FunPay', 'https://funpay.com/users/22204592/'),
  );
  const imageColumn = el('div', { class: 'tile-column' });
  imageColumn.append(
    tile('image', 'Картинка', 'Разбор изображений', () => onStart('image')),
    supportTile,
  );
  tiles.append(chatColumn, imageColumn);
  scroll.appendChild(tiles);

  view.appendChild(scroll);
  return { view };
}
