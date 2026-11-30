// Каталог доступных моделей: реальные ID из фиксированного Noxen /v1/models.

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
let catalogGeneration = 0;

export function resetModels() {
  catalogGeneration += 1;
  inflight = null;
  modelState.list = [];
  modelState.source = 'none';
  modelState.configured = false;
  modelState.message = '';
  modelState.loading = false;
  modelState.error = '';
  modelState.loadedAt = 0;
}

export async function loadModels(force = false) {
  if (inflight) return inflight;
  if (!force && modelState.list.length && Date.now() - modelState.loadedAt < 60000) return modelState;

  const requestGeneration = catalogGeneration;
  modelState.loading = true;
  modelState.error = '';

  const request = (async () => {
    try {
      const data = await fetchModels();
      if (requestGeneration !== catalogGeneration) return modelState;
      modelState.list = Array.isArray(data.models) ? data.models : [];
      modelState.source = data.source || 'none';
      modelState.configured = Boolean(data.configured);
      modelState.message = data.message || data.warning || '';
      modelState.loadedAt = Date.now();
    } catch (err) {
      if (requestGeneration === catalogGeneration) {
        modelState.error = err && err.message ? err.message : 'Не удалось загрузить модели';
        modelState.list = [];
        modelState.source = 'none';
      }
    } finally {
      if (requestGeneration === catalogGeneration) modelState.loading = false;
      if (inflight === request) inflight = null;
    }
    return modelState;
  })();

  inflight = request;
  return request;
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
