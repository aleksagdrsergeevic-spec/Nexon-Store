// Единый набор иконок (геометрия Lucide, 24×24, stroke 1.75).
// Каждая функция отдаёт строку SVG — так иконки одинаковы во всех компонентах.

const PATHS = {
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  'menu-lines': '<path d="M4 7h16M4 12h11M4 17h16"/>',
  squarePen:
    '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.4 2.6a2 2 0 0 1 2.8 2.8L12 14.6l-3.6 1 1-3.6z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'arrow-up': '<path d="M12 19V5M5 12l7-7 7 7"/>',
  'arrow-down': '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  copy: '<rect width="13" height="13" x="8" y="8" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/>',
  'thumbs-up':
    '<path d="M7 10v11H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z"/><path d="M7 10l4.4-7a2 2 0 0 1 3.5 1.6L14 9h4.6a2 2 0 0 1 1.9 2.6l-2.2 7A2 2 0 0 1 16.4 21H7"/>',
  'thumbs-down':
    '<path d="M17 14V3h2a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2z"/><path d="M17 14l-4.4 7a2 2 0 0 1-3.5-1.6L10 15H5.4a2 2 0 0 1-1.9-2.6l2.2-7A2 2 0 0 1 7.6 3H17"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  sparkles:
    '<path d="M12 3l1.8 4.9L18.7 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5.3 9.7l4.9-1.8z"/><path d="M18 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 8v4.5l3 1.8"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  message: '<path d="M20 12a8 8 0 0 1-8 8H8l-4 2.5 1.3-4A8 8 0 0 1 11 4h1a8 8 0 0 1 8 8z"/>',
  'mail-in': '<rect width="18" height="13" x="3" y="8" rx="2"/><path d="m3 9 9 6 9-6M12 2v9m-3-3 3 3 3-3"/>',
  image:
    '<rect width="18" height="18" x="3" y="3" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="m21 15-4.5-4.5L6 21"/>',
  gift: '<rect width="18" height="12" x="3" y="9" rx="2.5"/><path d="M3 13h18"/><path d="M12 9V3"/><path d="M8 3h4a2 2 0 0 1 0 4H8a2 2 0 0 1 0-4z"/><path d="M16 3h-4a2 2 0 0 0 0 4h4a2 2 0 0 0 0-4z"/>',
  mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>',
  'mic-off': '<path d="M3 3l18 18"/><path d="M15 5.5A3 3 0 0 0 9 6v5"/><path d="M9 14v-1"/><path d="M5 11a7 7 0 0 0 10.6 6"/><path d="M19 11a7 7 0 0 1-1 3.6"/><path d="M12 18v3"/>',
  paperclip: '<path d="M21.4 11.6 12 21a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 0 1 5.7 5.7l-8.6 8.6a2 2 0 0 1-2.8-2.8l7.8-7.8"/>',
  camera: '<path d="M4 8h3l1.6-2.3A1 1 0 0 1 9.4 5h5.2a1 1 0 0 1 .8.7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.4"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.2-8.2 2 2-1.6 1.6 1.6 1.6-2 2-1.6-1.6-1.6 1.6"/>',
  logout: '<path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  alert:
    '<path d="M10.3 3.9 1.9 18a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  wifiOff:
    '<path d="M3 3l18 18"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 3-2"/><path d="M16 10.9a10 10 0 0 1 3 2"/><path d="M2 8.8a15 15 0 0 1 4.2-2.4"/><path d="M17.8 6.4A15 15 0 0 1 22 8.8"/><path d="M12 20h.01"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.3l3.4 2"/>',
  coins:
    '<circle cx="9" cy="9" r="6"/><path d="M17.4 5.6a6 6 0 0 1 0 11.8"/><path d="M15.4 19.5a6 6 0 0 0 4-3"/>',
  coin: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="6.6"/><path d="m12 8.6 1.1 2.3 2.3 1.1-2.3 1.1-1.1 2.3-1.1-2.3-2.3-1.1 2.3-1.1z"/>',
  slab: '<rect width="18" height="18" x="3" y="3" rx="3"/><path d="M8 8h8v8H8z"/>',
  slash: '<path d="M16 3 8 21"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
  download: '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 21h16"/>',
  'panel-left': '<rect width="18" height="18" x="3" y="3" rx="3"/><path d="M9 3v18"/>',
};

export function icon(name, size = 20, extra = '') {
  const body = PATHS[name];
  if (!body) return '';
  return (
    '<svg class="ic ' + extra + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' + body + '</svg>'
  );
}

export function svgEl(name, size = 20) {
  const tpl = document.createElement('template');
  tpl.innerHTML = icon(name, size).trim();
  return tpl.content.firstElementChild;
}
