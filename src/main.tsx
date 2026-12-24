import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/tokens.css';
import './ui/primitives.css';
import './styles.css';
import { registerMaterialIcons } from './ui/icons.tsx';
import { App } from './App.tsx';
import { initWebFirebase } from './firebase.ts';

registerMaterialIcons();
void initWebFirebase();
// Best-effort portrait lock on touch devices where Screen Orientation API allows it (installed PWAs / Android).
if (window.matchMedia('(pointer: coarse)').matches) {
  (screen.orientation as { lock?: (orientation: string) => Promise<void> } | undefined)
    ?.lock?.('portrait')
    ?.catch(() => {});
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root mount element.');
createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
