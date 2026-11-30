// Нижняя навигация: Главная · Идеи · Создать · История · Профиль.

import { el } from '../dom.js';
import { icon } from '../icons.js';

const ITEMS = [
  { key: 'home', label: 'Главная', icon: 'home' },
  { key: 'ideas', label: 'Идеи', icon: 'sparkles' },
  { key: 'create', label: 'Создать', icon: 'plus', className: 'nav-item--create' },
  { key: 'history', label: 'История', icon: 'history' },
  { key: 'profile', label: 'Профиль', icon: 'user' },
];

export function bottomNav(activeKey, onNavigate) {
  const nav = document.getElementById('bottomnav');
  if (!nav) return;
  nav.innerHTML = '';

  for (const item of ITEMS) {
    const button = el('button', {
      class: 'nav-item ' + (item.className || '') + (activeKey === item.key ? ' is-active' : ''),
      type: 'button',
      'aria-label': item.label,
      'aria-current': activeKey === item.key ? 'page' : null,
      onclick: () => onNavigate(item.key),
    });

    const iconWrap = el('span', { class: 'nav-icon' });
    const tpl = document.createElement('template');
    tpl.innerHTML = icon(item.icon, item.key === 'create' ? 24 : 22);
    iconWrap.appendChild(tpl.content.firstElementChild);

    button.appendChild(iconWrap);
    button.appendChild(el('span', { class: 'nav-label', text: item.label }));
    nav.appendChild(button);
  }
}
