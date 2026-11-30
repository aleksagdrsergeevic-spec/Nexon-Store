// Markdown → HTML без внешних зависимостей: заголовки, списки, таблицы,
// цитаты, блоки кода с подсветкой и кнопкой копирования, инлайн-разметка.
// Всё экранируется, HTML из ответа модели не исполняется.

import { escapeHtml, copyText, toast } from './dom.js';
import { icon } from './icons.js';

/* --------------------------------------------------------- highlighting -- */

const KEYWORDS = {
  js: 'const let var function return if else for while do class new import from export default async await try catch finally throw typeof instanceof this super extends static get set null undefined true false of in switch case break continue delete void yield',
  ts: 'const let var function return if else for while do class new import from export default async await try catch finally throw typeof instanceof this super extends static get set null undefined true false of in switch case break continue delete void yield interface type enum implements readonly public private protected as satisfies',
  py: 'def class return if elif else for while import from as with try except finally raise pass lambda yield async await global nonlocal in is not and or None True False self print',
  json: 'true false null',
  bash: 'if then else fi for while do done case esac function return export local echo cd ls cat curl grep sed awk mkdir rm cp mv sudo npm node python git docker',
  sql: 'select from where insert into values update set delete join left right inner outer on group by order limit offset as and or not null create table primary key foreign references',
  css: 'display flex grid position absolute relative fixed color background margin padding border radius font width height transform transition animation',
};

const ALIASES = {
  javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', node: 'js',
  typescript: 'ts', tsx: 'ts',
  python: 'py', py: 'py',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  'c++': 'cpp', cpp: 'cpp', cs: 'cs', csharp: 'cs',
  html: 'html', xml: 'html', vue: 'html',
  yaml: 'yaml', yml: 'yaml',
  md: 'md', markdown: 'md',
  text: '', plaintext: '', txt: '',
};

function langKey(raw) {
  const key = (raw || '').toLowerCase().trim();
  if (!key) return '';
  if (key in ALIASES) return ALIASES[key];
  if (key in KEYWORDS) return key;
  return key;
}

export function highlight(code, lang) {
  const key = langKey(lang);
  const escaped = escapeHtml(code);
  if (!key) return escaped;

  const words = KEYWORDS[key] ? KEYWORDS[key].split(' ') : [];
  const wordSet = new Set(words);
  const commentTokens = key === 'py' || key === 'bash' || key === 'yaml'
    ? '#[^\\n]*'
    : key === 'sql'
      ? '--[^\\n]*|/\\*[\\s\\S]*?\\*/'
      : '//[^\\n]*|/\\*[\\s\\S]*?\\*/';
  const stringTokens = '&quot;[^\\n]*?&quot;|&#39;[^\\n]*?&#39;|`[^`]*`';

  const parts = [];
  if (words.length) parts.push('\\b(?:' + words.join('|') + ')\\b');
  parts.push('\\b(?:true|false|null|None|nil)\\b');
  parts.push('\\b\\d+(?:\\.\\d+)?\\b');
  parts.push(stringTokens);
  parts.push(commentTokens);

  const pattern = new RegExp('(' + parts.join('|') + ')', 'g');

  return escaped.replace(pattern, (match) => {
    let cls = 'tok-literal';
    if (/^(\/\/|#|--|\/\*)/.test(match)) cls = 'tok-comment';
    else if (/^(&quot;|&#39;|`)/.test(match)) cls = 'tok-string';
    else if (/^\d/.test(match)) cls = 'tok-number';
    else if (wordSet.has(match)) cls = 'tok-keyword';
    return '<span class="' + cls + '">' + match + '</span>';
  });
}

/* --------------------------------------------------------------- inline -- */

function inline(text) {
  let out = escapeHtml(text);

  // инлайн-код прячем в плейсхолдеры, чтобы внутри не сработала разметка
  const codes = [];
  out = out.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code);
    return '\u0000' + (codes.length - 1) + '\u0000';
  });

  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
    if (!/^(https?:|data:image\/)/i.test(src)) return alt;
    return '<img alt="' + alt + '" src="' + src + '" style="max-width:100%;border-radius:12px" />';
  });

  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    if (!/^(https?:\/\/|mailto:|\/)/i.test(href)) return label;
    return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  });

  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // автолинки
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)\]]+)/g, (_, pre, url) => {
    return pre + '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>';
  });

  out = out.replace(/\u0000(\d+)\u0000/g, (_, index) => '<code>' + codes[Number(index)] + '</code>');
  return out;
}

/* ----------------------------------------------------------------- block -- */

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableStart(lines, index) {
  if (index + 1 >= lines.length) return false;
  const head = lines[index];
  const sep = lines[index + 1];
  if (!head.includes('|')) return false;
  return /^\s*\|?[\s:-]*-{2,}[\s:|-]*\|?\s*$/.test(sep) && sep.includes('-');
}

function renderTable(lines, start) {
  const head = splitRow(lines[start]);
  const rows = [];
  let index = start + 2;
  while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
    rows.push(splitRow(lines[index]));
    index += 1;
  }
  let html = '<table><thead><tr>';
  for (const cell of head) html += '<th>' + inline(cell) + '</th>';
  html += '</tr></thead><tbody>';
  for (const row of rows) {
    html += '<tr>';
    for (let c = 0; c < head.length; c += 1) html += '<td>' + inline(row[c] || '') + '</td>';
    html += '</tr>';
  }
  html += '</tbody></table>';
  return { html, next: index };
}

function renderList(lines, start) {
  const first = lines[start];
  const ordered = /^\s*\d+[.)]\s+/.test(first);
  const pattern = ordered ? /^\s*(\d+)[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;

  const items = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      // пустая строка внутри списка допустима, если дальше снова пункт
      const next = lines[index + 1];
      if (next && pattern.test(next)) { index += 1; continue; }
      break;
    }
    const match = line.match(pattern);
    if (match) {
      items.push(ordered ? match[2] : match[1]);
      index += 1;
      continue;
    }
    // продолжение пункта — строка с отступом
    if (/^\s{2,}\S/.test(line) && items.length) {
      items[items.length - 1] += '\n' + line.trim();
      index += 1;
      continue;
    }
    break;
  }

  const tag = ordered ? 'ol' : 'ul';
  let html = '<' + tag + '>';
  for (const item of items) {
    // вложенный список внутри пункта
    const [head, ...rest] = item.split('\n');
    let inner = '';
    if (rest.length) {
      const sub = rest.join('\n');
      const subOrdered = /^\s*\d+[.)]\s+/.test(sub);
      const subItems = sub.split('\n').map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')).filter(Boolean);
      inner = '<' + (subOrdered ? 'ol' : 'ul') + '>' + subItems.map((s) => '<li>' + inline(s) + '</li>').join('') + '</' + (subOrdered ? 'ol' : 'ul') + '>';
    }
    html += '<li>' + inline(head) + inner + '</li>';
  }
  html += '</' + tag + '>';
  return { html, next: index };
}

function codeBlockHtml(code, lang) {
  const label = (lang || 'text').toLowerCase();
  return (
    '<div class="code-block" data-code-block>' +
    '<div class="code-head">' +
    '<span class="code-lang">' + escapeHtml(label) + '</span>' +
    '<button type="button" class="code-copy" data-copy-code>' + icon('copy', 13) + '<span>Копировать</span></button>' +
    '</div>' +
    '<pre><code>' + highlight(code, lang) + '</code></pre>' +
    '</div>'
  );
}

export function renderMarkdown(source) {
  const text = String(source == null ? '' : source).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const html = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    // блок кода
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2];
      const body = [];
      index += 1;
      while (index < lines.length && !new RegExp('^\\s*' + marker[0] + '{3,}\\s*$').test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1; // закрывающий забор
      html.push(codeBlockHtml(body.join('\n'), lang));
      continue;
    }

    if (!line.trim()) { index += 1; continue; }

    // заголовок
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      html.push('<h' + level + '>' + inline(heading[2].replace(/\s+#+\s*$/, '')) + '</h' + level + '>');
      index += 1;
      continue;
    }

    // горизонтальная линия
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      html.push('<hr />');
      index += 1;
      continue;
    }

    // таблица
    if (isTableStart(lines, index)) {
      const table = renderTable(lines, index);
      html.push(table.html);
      index = table.next;
      continue;
    }

    // цитата
    if (/^\s{0,3}>\s?/.test(line)) {
      const body = [];
      while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s{0,3}>\s?/, ''));
        index += 1;
      }
      html.push('<blockquote>' + renderMarkdown(body.join('\n')) + '</blockquote>');
      continue;
    }

    // списки
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const list = renderList(lines, index);
      html.push(list.html);
      index = list.next;
      continue;
    }

    // абзац: собираем до пустой строки или начала другого блока
    const paragraph = [];
    while (index < lines.length) {
      const current = lines[index];
      if (!current.trim()) break;
      if (/^\s*(```|~~~)/.test(current)) break;
      if (/^\s{0,3}#{1,6}\s+/.test(current)) break;
      if (/^\s{0,3}>\s?/.test(current)) break;
      if (/^\s*[-*+]\s+/.test(current) && paragraph.length) break;
      if (/^\s*\d+[.)]\s+/.test(current) && paragraph.length) break;
      if (isTableStart(lines, index) && paragraph.length) break;
      if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(current)) break;
      paragraph.push(current);
      index += 1;
    }
    if (paragraph.length) {
      // одиночный перевод строки = перенос внутри абзаца
      html.push('<p>' + paragraph.map((l) => inline(l)).join('<br />') + '</p>');
    }
  }

  return html.join('');
}

/* ---------------------------------------------------------- interactions -- */

export function wireMarkdown(root) {
  root.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy-code]');
    if (!button) return;
    const block = button.closest('[data-code-block]');
    const code = block ? block.querySelector('code') : null;
    if (!code) return;
    const ok = await copyText(code.textContent || '');
    const label = button.querySelector('span');
    if (ok) {
      button.classList.add('is-done');
      if (label) label.textContent = 'Скопировано';
      setTimeout(() => {
        button.classList.remove('is-done');
        if (label) label.textContent = 'Копировать';
      }, 1600);
    } else {
      toast('Не удалось скопировать', 'error');
    }
  });
}
