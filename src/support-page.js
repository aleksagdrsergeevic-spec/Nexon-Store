import { trackViewport } from './dom.js';
import { supportScreen } from './screens/support.js';

trackViewport();

const root = document.getElementById('supportRoot');
const screen = supportScreen({ onBack: () => window.location.assign('/') });
root.appendChild(screen.view);

window.addEventListener('pagehide', (event) => {
  if (!event.persisted) screen.destroy();
}, { once: true });
