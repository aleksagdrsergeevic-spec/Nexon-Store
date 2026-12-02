import { trackViewport } from './dom.js';
import { supportScreen } from './screens/support.js';

trackViewport();

const telegramWebApp = window.Telegram && window.Telegram.WebApp;
if (telegramWebApp) {
  try {
    telegramWebApp.ready();
    telegramWebApp.expand();
  } catch (error) {
    /* Обычный браузер или старая версия Telegram */
  }
}

const root = document.getElementById('supportRoot');
const screen = supportScreen({
  onBack: () => window.location.assign('/'),
  telegramInitData: telegramWebApp && typeof telegramWebApp.initData === 'string' ? telegramWebApp.initData : '',
});
root.appendChild(screen.view);
if (typeof window.finishNoxenIntro === 'function') {
  window.finishNoxenIntro();
} else {
  const splash = document.getElementById('introSplash');
  if (splash) {
    splash.classList.add('intro-ready', 'is-closing');
    window.setTimeout(() => splash.remove(), 180);
  }
}

window.addEventListener('pagehide', (event) => {
  if (!event.persisted) screen.destroy();
}, { once: true });
