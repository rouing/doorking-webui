import { useEffect, useState, type CSSProperties } from 'react';
import { Button } from 'material/react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { usePhone } from './phone.ts';
import { Icon, Inline, Typography } from './ui/index.ts';

const CHECK_MS = 60000;

type CssVarStyle = CSSProperties & Record<`--${string}`, string>;

const INVERSE_BANNER_VARS: CssVarStyle = {
  '--mtrl-sys-color-primary': 'var(--mtrl-sys-color-inverse-primary)',
  '--mtrl-sys-color-on-primary': 'var(--mtrl-sys-color-inverse-surface)',
  '--mtrl-sys-color-on-surface': 'var(--mtrl-sys-color-inverse-on-surface)',
  '--mtrl-sys-color-secondary-container':
    'color-mix(in srgb, var(--mtrl-sys-color-inverse-on-surface) 16%, transparent)',
  '--mtrl-sys-color-on-secondary-container': 'var(--mtrl-sys-color-inverse-on-surface)',
  '--mtrl-sys-color-on-surface-variant': 'var(--mtrl-sys-color-inverse-on-surface)',
  '--mtrl-sys-color-outline-variant':
    'color-mix(in srgb, var(--mtrl-sys-color-inverse-on-surface) 38%, transparent)',
};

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
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      setRegistration(reg ?? null);
    },
  });

  useEffect(() => {
    if (!registration) return undefined;
    const check = () => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        registration.update().catch(() => {
          /* server not reachable: try again later */
        });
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

  if (!needRefresh) return null;

  const bannerStyle: CssVarStyle = {
    position: 'fixed',
    left: '50%',
    transform: 'translateX(-50%)',
    bottom: liftAboveNav
      ? 'calc(env(safe-area-inset-bottom) + 88px)'
      : 'calc(env(safe-area-inset-bottom) + 16px)',
    zIndex: 1260,
    width: 'min(580px, calc(100vw - 24px))',
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    padding: '10px 16px',
    borderRadius: 'var(--mtrl-sys-shape-corner-medium)',
    backgroundColor: 'var(--mtrl-sys-color-inverse-surface)',
    color: 'var(--mtrl-sys-color-inverse-on-surface)',
    boxShadow: '0 4px 16px color-mix(in srgb, var(--mtrl-sys-color-shadow) 28%, transparent)',
    ...INVERSE_BANNER_VARS,
  };

  return (
    <div role="status" aria-live="polite" style={bannerStyle}>
      <Inline gap={10} align="center" style={{ flex: '1 1 240px', minWidth: 0 }}>
        <Icon name="infoOutline" size={20} />
        <Typography variant="bodyMedium" as="span">
          A new version of this page is available. Unsaved edits on the page are lost when it
          reloads.
        </Typography>
      </Inline>
      <Inline gap={4} align="center" style={{ marginLeft: 'auto', flexShrink: 0 }}>
        <Button variant="tonal" size="s" onClick={() => updateServiceWorker(true)}>
          Reload
        </Button>
        <Button variant="text" size="s" onClick={() => setNeedRefresh(false)}>
          Later
        </Button>
      </Inline>
    </div>
  );
}
