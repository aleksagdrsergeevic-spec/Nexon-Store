// Экран каталога моделей.

import { el } from '../dom.js';

const MODELS = [
  {
    name: 'GPT-6 Astra',
    id: 'gpt-6-astra',
    family: 'GPT',
    purpose: 'Сложные универсальные задачи, код и многошаговый анализ.',
    strength: 'Логика, разбор требований и последовательные решения.',
  },
  {
    name: 'GPT-6.2 Astra',
    id: 'gpt-6.2-astra',
    family: 'GPT',
    purpose: 'Задачи, где важны точность и тщательная проработка деталей.',
    strength: 'Сложный код, сравнение вариантов и структурированные планы.',
  },
  {
    name: 'GPT-6.1 Sol',
    id: 'gpt-6.1-sol',
    family: 'GPT',
    purpose: 'Быстрые повседневные запросы и короткие консультации.',
    strength: 'Оперативные ответы, краткие объяснения и резюме.',
  },
  {
    name: 'GPT-6 Luna',
    id: 'gpt-6-luna',
    family: 'GPT',
    purpose: 'Создание и улучшение текстов, идей и диалогов.',
    strength: 'Естественный язык, стиль, переформулировка и креатив.',
  },
  {
    name: 'GPT-5.6 Sol',
    id: 'gpt-5.6-sol',
    family: 'GPT',
    purpose: 'Простые рабочие задачи, черновики и справки.',
    strength: 'Быстрые ответы, сжатие текста, списки и базовые объяснения.',
  },
  {
    name: 'GPT-6.1 Terra',
    id: 'gpt-6.1-terra',
    family: 'GPT',
    purpose: 'Вдумчивый анализ информации и подготовка решений.',
    strength: 'Структурирование, причинно-следственные связи и сравнение.',
  },
  {
    name: 'GPT-5.6 Terra',
    id: 'gpt-5.6-terra',
    family: 'GPT',
    purpose: 'Организация информации, документов и рабочих материалов.',
    strength: 'Конспекты, таблицы, планы и понятные сводки.',
  },
  {
    name: 'GPT-5.6 Luna',
    id: 'gpt-5.6-luna',
    family: 'GPT',
    purpose: 'Творческие тексты, новые формулировки и поиск идей.',
    strength: 'Редактура, тональность, варианты подачи и вдохновение.',
  },
  {
    name: 'GPT-5.5',
    id: 'gpt-5.5',
    family: 'GPT',
    purpose: 'Ежедневные задачи разных типов — от вопросов до черновиков.',
    strength: 'Универсальность, планирование и ясные ответы.',
  },
  {
    name: 'Claude Fable 5.2',
    id: 'claude-fable-5-2',
    family: 'Claude',
    purpose: 'Истории, сценарии и выразительные тексты.',
    strength: 'Сюжет, атмосфера, характеры и диалоги.',
  },
  {
    name: 'Claude Opus 5.5',
    id: 'claude-opus-5-5',
    family: 'Claude',
    purpose: 'Сложные задачи, глубокий анализ и разработка.',
    strength: 'Многоэтапные рассуждения, технические задачи и детальные выводы.',
  },
  {
    name: 'Claude Sonnet 5.5',
    id: 'claude-sonnet-5-5',
    family: 'Claude',
    purpose: 'Смешанные задачи в работе, коде и текстах.',
    strength: 'Сочетание аналитики и ясного изложения, практичные решения.',
  },
];

export function modelsScreen() {
  const view = el('section', { class: 'view' });
  const body = el('div', { class: 'models-screen' });
  const head = el('div', { class: 'models-head' }, [
    el('div', { class: 'models-eyebrow', text: 'Каталог Noxen' }),
    el('h1', { class: 'screen-title', text: 'Модели' }),
    el('p', { class: 'models-intro', text: 'Найдите AI-агента под свою задачу.' }),
  ]);
  const searchInput = el('input', {
    class: 'model-search-input',
    type: 'search',
    placeholder: 'Поиск модели',
    autocomplete: 'off',
    'aria-label': 'Поиск модели',
  });
  const searchWrap = el('label', { class: 'model-search-wrap' }, [searchInput]);
  const filters = el('div', { class: 'model-filters', role: 'group', 'aria-label': 'Фильтр моделей' });
  const filterOptions = [
    { family: 'GPT', label: 'Chat GPT' },
    { family: 'Claude', label: 'Claude' },
  ];
  let activeFamily = 'GPT';
  const filterButtons = filterOptions.map((option) => {
    const button = el('button', {
      class: 'model-filter' + (option.family === activeFamily ? ' is-active' : ''),
      type: 'button',
      text: option.label,
      'aria-pressed': option.family === activeFamily ? 'true' : 'false',
    });
    button.addEventListener('click', () => {
      activeFamily = option.family;
      filterButtons.forEach(({ button: item, family }) => {
        const selected = family === activeFamily;
        item.classList.toggle('is-active', selected);
        item.setAttribute('aria-pressed', String(selected));
      });
      updateResults();
    });
    filters.appendChild(button);
    return { button, family: option.family };
  });

  const resultsCount = el('div', { class: 'model-results-count', 'aria-live': 'polite' });
  const grid = el('div', { class: 'model-catalog-grid' });
  const cards = MODELS.map((model) => {
    const card = el('details', { class: 'model-catalog-card' });
    const summary = el('summary', { class: 'model-catalog-summary' }, [
      el('span', { class: 'model-catalog-info' }, [
        el('span', { class: 'model-catalog-name', text: model.name }),
        el('code', { class: 'model-catalog-id', text: model.id }),
      ]),
      el('span', { class: 'model-catalog-family', text: model.family }),
    ]);
    const details = el('div', { class: 'model-catalog-details' }, [
      el('div', { class: 'model-catalog-detail' }, [
        el('span', { class: 'model-catalog-label', text: 'Для чего' }),
        el('p', { class: 'model-catalog-copy', text: model.purpose }),
      ]),
      el('div', { class: 'model-catalog-detail' }, [
        el('span', { class: 'model-catalog-label', text: 'Сильна в' }),
        el('p', { class: 'model-catalog-copy', text: model.strength }),
      ]),
    ]);
    card.append(summary, details);
    grid.appendChild(card);
    return { card, model };
  });
  const empty = el('div', { class: 'model-catalog-empty', hidden: true, text: 'Не нашли модель. Попробуйте изменить запрос.' });

  function updateResults() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    let visibleCount = 0;
    cards.forEach(({ card, model }) => {
      const searchable = [model.name, model.id, model.purpose, model.strength].join(' ').toLocaleLowerCase();
      const visible = model.family === activeFamily && searchable.includes(query);
      card.hidden = !visible;
      if (visible) visibleCount += 1;
    });
    const lastTwo = visibleCount % 100;
    const noun = lastTwo >= 11 && lastTwo <= 14
      ? 'моделей'
      : visibleCount % 10 === 1
        ? 'модель'
        : visibleCount % 10 >= 2 && visibleCount % 10 <= 4
          ? 'модели'
          : 'моделей';
    resultsCount.textContent = visibleCount + ' ' + noun;
    empty.hidden = visibleCount > 0;
  }

  searchInput.addEventListener('input', updateResults);
  updateResults();
  body.append(
    head,
    searchWrap,
    filters,
    resultsCount,
    grid,
    empty,
    el('p', {
      class: 'models-note',
      text: 'Каталог для ориентира. Доступность модели для генерации зависит от вашего Noxen API-ключа.',
    }),
  );
  view.appendChild(body);
  return { view };
}
