// Экран «Идеи»: готовые запросы. Тап подставляет текст в чат.

import { el, toast } from '../dom.js';
import { icon } from '../icons.js';

const IDEAS = [
  {
    tag: 'Код',
    title: 'Найти баг в функции',
    text: 'Найди ошибку в этой функции и объясни причину. Код:\n\n```js\n\n```\n\nЧто именно ломается и как исправить?',
  },
  {
    tag: 'Код',
    title: 'Ревью компонента',
    text: 'Сделай ревью React-компонента: производительность, читаемость, обработка ошибок. Предложи минимальный патч.\n\n```jsx\n\n```',
  },
  {
    tag: 'Текст',
    title: 'Сократить текст',
    text: 'Сократи текст вдвое, сохрани факты и цифры. Пиши деловым языком, без вводных слов:\n\n',
  },
  {
    tag: 'Текст',
    title: 'Письмо клиенту',
    text: 'Напиши короткое письмо клиенту о задержке поставки: извинение, новая дата, что делаем уже сейчас. Тон спокойный, без канцелярита.',
  },
  {
    tag: 'Разбор',
    title: 'Разобрать скриншот',
    text: 'Приложите изображение и напишите: разбери интерфейс на этом скриншоте по блокам — что показано, какие элементы управления, что выглядит непонятно.',
  },
  {
    tag: 'Разбор',
    title: 'Сравнить два подхода',
    text: 'Сравни два подхода к задаче в таблице: плюсы, минусы, когда выбирать. Задача: ',
  },
  {
    tag: 'Учёба',
    title: 'Объяснить сложную тему',
    text: 'Объясни тему простыми словами за три абзаца, потом добавь пример из жизни и одну типичную ошибку понимания. Тема: ',
  },
  {
    tag: 'Работа',
    title: 'План на неделю',
    text: 'Составь план на неделю по задаче: разбей на шаги по дням, укажи ожидаемый результат каждого дня и риски.',
  },
];

export function ideasScreen({ onUse, status }) {
  const view = el('section', { class: 'view' });
  const body = el('div', { class: 'ideas' });

  const head = el('div', { class: 'ideas-head' });
  head.appendChild(el('h1', { class: 'screen-title', text: 'Идеи' }));
  body.appendChild(head);

  if (!status.ready) {
    body.appendChild(el('div', { class: 'empty' }, [
      (() => {
        const tpl = document.createElement('template');
        tpl.innerHTML = icon('key', 22);
        return tpl.content.firstElementChild;
      })(),
      el('div', { class: 'empty-title', text: 'Noxen не подключён' }),
      el('div', { class: 'empty-text', text: 'Шаблоны готовы, но чтобы получить ответ, подключите личный ключ Noxen в профиле.' }),
    ]));
  }

  const grid = el('div', { class: 'idea-grid' });
  for (const idea of IDEAS) {
    const card = el('button', { class: 'idea-card', type: 'button' });
    card.append(
      el('span', { class: 'idea-tag', text: idea.tag }),
      el('span', { class: 'idea-title', text: idea.title }),
      el('span', { class: 'idea-text', text: idea.text.replace(/\n+/g, ' ').replace(/```\w*/g, '').slice(0, 110) + (idea.text.length > 110 ? '…' : '') }),
    );
    card.addEventListener('click', () => {
      onUse && onUse(idea.text);
      toast('Запрос подставлен в чат');
    });
    grid.appendChild(card);
  }
  body.appendChild(grid);

  body.appendChild(el('p', {
    class: 'home-note',
    text: 'Шаблоны — обычные заготовки текста: они подставляются в поле ввода, отправляете вы.',
  }));

  view.appendChild(body);
  return { view };
}
