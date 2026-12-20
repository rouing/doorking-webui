import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App, defaultDarkMode } from './App.tsx';
import { stackTablesOnPhones } from './stackTables.ts';
import { initWebFirebase } from './firebase.ts';

stackTablesOnPhones();
void initWebFirebase();
// Dark mode before the page draws (no white flash at start): saved theme or OS preference (matches App).
document.documentElement.style.colorScheme = defaultDarkMode() ? 'dark' : 'light';
// Best-effort portrait lock on touch devices where Screen Orientation API allows it (installed PWAs / Android).
if (window.matchMedia('(pointer: coarse)').matches) {
  (screen.orientation as { lock?: (orientation: string) => Promise<void> } | undefined)?.lock?.('portrait')?.catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
