// Остаток Noxen для текущей серверной сессии. Не вычисляем баланс из истории.

import { fetchUsage } from './api.js';

export const usageState = {
  available: false,
  loading: false,
  remaining: null,
  updatedAt: 0,
  error: '',
};

const listeners = new Set();
let generation = 0;
let inflight = null;

function notify() {
  for (const listener of [...listeners]) {
    try {
      listener(usageState);
    } catch (err) {
      /* экран мог быть снят */
    }
  }
}

export function subscribeUsage(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetUsage(message = 'Баланс недоступен') {
  generation += 1;
  inflight = null;
  usageState.available = false;
  usageState.loading = false;
  usageState.remaining = null;
  usageState.updatedAt = 0;
  usageState.error = message;
  notify();
}

export function refreshUsage() {
  if (inflight) return inflight;
  const requestGeneration = generation;
  usageState.loading = true;
  usageState.error = '';
  notify();

  const request = (async () => {
    try {
      const data = await fetchUsage();
      const remaining = data && data.remaining;
      if (typeof remaining !== 'number' || !Number.isSafeInteger(remaining) || remaining < 0) {
        throw new Error('Ответ Noxen не содержит подтверждённый остаток единиц.');
      }
      if (requestGeneration === generation) {
        usageState.available = true;
        usageState.remaining = remaining;
        usageState.updatedAt = Date.now();
        usageState.error = '';
      }
    } catch (err) {
      if (requestGeneration === generation) {
        usageState.available = false;
        usageState.remaining = null;
        usageState.updatedAt = 0;
        usageState.error = err && err.message ? err.message : 'Баланс недоступен';
      }
    } finally {
      if (requestGeneration === generation) usageState.loading = false;
      if (inflight === request) inflight = null;
      notify();
    }
    return usageState;
  })();

  inflight = request;
  return request;
}
