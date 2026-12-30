import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/tokens.css';
import './ui/primitives.css';
import './styles.css';
import { registerMaterialIcons } from './ui/icons.tsx';
import { App, readInitialHashOnce } from './App.tsx';
import { resolveBootstrapPath } from './open-app-links.ts';
import { readOpenAppParamsOnce } from './OpenAppPage.tsx';

registerMaterialIcons();
// Parse and scrub one-time hash/approval secrets before React mounts or any telemetry module runs (DH-01/DH-02).
const initialOpenAppParams = resolveBootstrapPath(
  window.location.pathname,
  readOpenAppParamsOnce,
  readInitialHashOnce,
);

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root mount element.');
createRoot(rootEl).render(
  <StrictMode>
    <App initialOpenAppParams={initialOpenAppParams} />
  </StrictMode>,
);
