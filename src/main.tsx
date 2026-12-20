import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/tokens.css';
import './ui/primitives.css';
import './styles.css';
import { registerMaterialIcons } from './ui/icons.tsx';
import { App } from './App.tsx';
import { stackTablesOnPhones } from './stackTables.ts';
import { initWebFirebase } from './firebase.ts';

registerMaterialIcons();
stackTablesOnPhones();
void initWebFirebase();
// Best-effort portrait lock on touch devices where Screen Orientation API allows it (installed PWAs / Android).
if (window.matchMedia('(pointer: coarse)').matches) {
  (screen.orientation as { lock?: (orientation: string) => Promise<void> } | undefined)?.lock?.('portrait')?.catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
