import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '@fontsource-variable/inter';
import '@ew/design-system/atoms.css';
import '@ew/design-system/motion.css';
import '@ew/design-system/pen.css';
import '@ew/design-system/blocks.css';
import './index.css';
import { runPreloader } from './preload';

runPreloader();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
