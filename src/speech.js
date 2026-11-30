// Голосовой ввод через Web Speech API. Поддержка есть не везде — это
// проверяется до старта и сообщается пользователю, а не имитируется.

export function speechSupport() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  return { supported: Boolean(Ctor), Ctor };
}

/**
 * startDictation({ onPartial, onFinal, onError, onEnd }) -> { stop, abort }
 */
export function startDictation(handlers = {}) {
  const { supported, Ctor } = speechSupport();
  if (!supported) {
    handlers.onError && handlers.onError(new Error('unsupported'));
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = (navigator.language || 'ru-RU').slice(0, 5);
  if (!/^[a-z]{2}-[A-Z]{2}$/.test(recognition.lang)) recognition.lang = 'ru-RU';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finished = false;
  let cancelled = false;

  recognition.onresult = (event) => {
    let interim = '';
    let final = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result[0] ? result[0].transcript : '';
      if (result.isFinal) final += text;
      else interim += text;
    }
    if (interim && handlers.onPartial) handlers.onPartial(interim);
    if (final && handlers.onFinal) handlers.onFinal(final.trim());
  };

  recognition.onerror = (event) => {
    if (finished) return;
    finished = true;
    const code = event && event.error;
    const error = new Error(code || 'speech-error');
    error.code = code;
    if (cancelled || code === 'aborted') return;
    if (handlers.onError) handlers.onError(error);
  };

  recognition.onend = () => {
    if (finished) return;
    finished = true;
    if (!cancelled && handlers.onEnd) handlers.onEnd();
  };

  try {
    recognition.start();
  } catch (err) {
    if (handlers.onError) handlers.onError(err);
    return null;
  }

  return {
    stop() {
      try { recognition.stop(); } catch (err) { /* уже остановлен */ }
    },
    abort() {
      cancelled = true;
      try { recognition.abort(); } catch (err) { /* уже остановлен */ }
    },
  };
}

export function speechErrorMessage(err) {
  const code = err && (err.code || err.message);
  switch (code) {
    case 'unsupported':
      return 'Распознавание речи недоступно в этом браузере. Наберите текст вручную.';
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Доступ к микрофону запрещён. Разрешите его в настройках браузера.';
    case 'audio-capture':
      return 'Микрофон не найден. Проверьте устройство.';
    case 'no-speech':
      return 'Речь не распознана. Попробуйте ещё раз.';
    case 'network':
      return 'Нет сети для распознавания речи.';
    default:
      return 'Не удалось запустить распознавание речи.';
  }
}
