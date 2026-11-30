// Каталог моделей: реальные ID из /v1/models (или каталога) шлюза.

import { fetchModels } from './api.js';

export const modelState = {
  list: [],
  source: 'none',
  configured: false,
  message: '',
  loading: false,
  error: '',
  loadedAt: 0,
};

let inflight = null;

export async function loadModels(force = false) {
  if (inflight) return inflight;
  if (!force && modelState.list.length && Date.now() - modelState.loadedAt < 60000) return modelState;

  modelState.loading = true;
  modelState.error = '';

  inflight = (async () => {
    try {
      const data = await fetchModels();
      modelState.list = Array.isArray(data.models) ? data.models : [];
      modelState.source = data.source || 'none';
      modelState.configured = Boolean(data.configured);
      modelState.message = data.message || data.warning || '';
      modelState.loadedAt = Date.now();
    } catch (err) {
      modelState.error = err && err.message ? err.message : 'Не удалось загрузить модели';
      modelState.list = [];
      modelState.source = 'none';
    } finally {
      modelState.loading = false;
      inflight = null;
    }
    return modelState;
  })();

  return inflight;
}

export function findModel(id) {
  return modelState.list.find((model) => model.id === id) || null;
}

export function shortName(id) {
  if (!id) return 'Модель';
  return id
    .replace(/-latest$/, '')
    .split(/[-_]/)
    .map((part) => (part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

export function compactName(id) {
  if (!id) return 'Выбрать модель';
  if (id.length <= 16) return id;
  const parts = id.split(/[-_/]/);
  if (parts.length === 1) return id.slice(0, 15) + '…';
  return parts.slice(0, 2).join('-') + (parts.length > 2 ? '…' : '');
}

export function modelMeta(model) {
  if (!model) return '';
  const bits = [];
  if (model.family && !model.id.toLowerCase().startsWith(model.family.toLowerCase())) bits.push(model.family);
  if (model.label) bits.push(model.label);
  if (model.context_length) bits.push(model.context_length >= 1000000 ? Math.round(model.context_length / 1000000) + ' млн контекст' : Math.round(model.context_length / 1000) + 'K контекст');
  return bits.join(' · ');
}

// Первая доступная модель — чтобы интерфейс работал сразу после подключения.
export function pickDefault(models, preferredId) {
  const list = models || modelState.list;
  if (!list.length) return '';
  if (preferredId && list.some((model) => model.id === preferredId)) return preferredId;
  const available = list.find((model) => model.available !== false);
  return (available || list[0]).id;
}
