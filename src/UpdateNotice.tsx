import { useEffect, useState } from 'react';
import { Alert, Button, Snackbar } from '@mui/material';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { usePhone } from './phone.ts';

const CHECK_MS = 60000;

/**
 * Registers the service worker (vite.config.mts) and shows a notice when the server has a newer build of the page
 * than the one open (after `npm run build`). Checks every minute while visible and when the tab gets focus. None under
 * `npm run dev`, which has no service worker.
 *
 * @returns Rendered React element.
 */
export function UpdateNotice({ hasBottomNav = false }: { hasBottomNav?: boolean }) {
  const phone = usePhone();
  const liftAboveNav = phone || hasBottomNav;
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      setRegistration(reg ?? null);
    },
  });

  useEffect(() => {
    if (!registration) return undefined;
    const check = () => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        registration.update().catch(() => { /* server not reachable: try again later */ });
      }
    };
    const timer = window.setInterval(check, CHECK_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [registration]);
  return (
    <Snackbar
      open={needRefresh}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      sx={liftAboveNav ? { '&.MuiSnackbar-anchorOriginBottomCenter': { bottom: 'calc(env(safe-area-inset-bottom) + 88px)' } } : undefined}
    >
      <Alert
        severity="info"
        variant="filled"
        action={
          <>
            <Button color="inherit" size="small" variant="outlined" onClick={() => updateServiceWorker(true)} sx={{ mr: 0.5 }}>
              Reload
            </Button>
            <Button color="inherit" size="small" onClick={() => setNeedRefresh(false)}>
              Later
            </Button>
          </>
        }
      >
        A new version of this page is available. Unsaved edits on the page are lost when it reloads.
      </Alert>
    </Snackbar>
  );
}
