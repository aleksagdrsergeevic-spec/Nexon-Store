// Мелкие утилиты: DOM, даты, тосты, копирование, safe-area.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function uid(prefix = 'c') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function timeOf(ts) {
  const date = new Date(ts || Date.now());
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

export function relativeTime(ts) {
  const now = Date.now();
  const diff = now - (ts || now);
  if (diff < 60 * 1000) return 'только что';
  if (diff < 60 * 60 * 1000) return Math.round(diff / 60000) + ' мин назад';
  if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + ' ч назад';
  const date = new Date(ts);
  const dayDiff = Math.floor((now - ts) / 86400000);
  if (dayDiff < 7) return dayDiff === 1 ? 'вчера' : dayDiff + ' дн назад';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.getDate() + ' ' + MONTHS[date.getMonth()] + (sameYear ? '' : ' ' + date.getFullYear());
}

export function dayBucket(ts) {
  const date = new Date(ts || Date.now());
  const now = new Date();
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(date)) / 86400000);
  if (diffDays <= 0) return 'Сегодня';
  if (diffDays === 1) return 'Вчера';
  if (diffDays < 7) return 'На этой неделе';
  if (diffDays < 30) return 'В этом месяце';
  return 'Раньше';
}

export function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' КБ';
  return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
}

export function formatNum(value) {
  const n = Number(value) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace('.0', '') + ' млн';
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '') + 'K';
  return String(Math.round(n));
}

/* ---------------------------------------------------------------- toasts -- */

const TOAST_ROOT_ID = 'toasts';
const TOAST_TTL = 2800;

export function toast(message, kind = 'info') {
  const root = document.getElementById(TOAST_ROOT_ID);
  if (!root) return;
  const node = el('div', { class: 'toast' + (kind === 'error' ? ' toast--error' : kind === 'success' ? ' toast--success' : ''), text: message });
  root.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s ease';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 220);
  }, TOAST_TTL);
}

/* ------------------------------------------------------------- clipboard -- */

export async function copyText(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    /* падаем в fallback */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

/* -------------------------------------------------------------- keyboard -- */

export function isCoarsePointer() {
  return window.matchMedia('(pointer: coarse)').matches;
}

// Высота приложения = видимая область. На iOS клавиатура не меняет 100dvh,
// поэтому подстраиваемся по visualViewport.
export function trackViewport() {
  const apply = () => {
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty('--app-h', Math.round(height) + 'px');
    document.body.classList.toggle('kb-open', vv ? window.innerHeight - vv.height > 120 : false);
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 120));
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', apply);
    window.visualViewport.addEventListener('scroll', apply);
  }
}

export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
