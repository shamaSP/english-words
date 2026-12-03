import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AppErrorBoundary, reloadOnce } from './app-error-boundary';
import '@fontsource-variable/inter';
import '@ew/design-system/atoms.css';
import '@ew/design-system/motion.css';
import '@ew/design-system/pen.css';
import '@ew/design-system/blocks.css';
import './index.css';
import { runPreloader } from './preload';

runPreloader();

// План 2.1: після деплою старий шматок бандла може зникнути — одне перезавантаження замість білого екрана.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnce()) event.preventDefault();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
