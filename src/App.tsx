import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Box, Button, CircularProgress, CssBaseline, IconButton, Stack, ThemeProvider, Typography } from '@mui/material';
import { StyledEngineProvider } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import type { SessionReply } from './types.ts';
import {
  api, consumeInitialHash, errorText, lsGet, lsSet, onSignedOut,
  type InitialEmailLink, type InitialHashState, type SocialHashNotice,
} from './api.ts';
import { detectWebSurface, startWebTrace } from './firebase.ts';
import { createAppTheme } from './theme.ts';
import { StepUpDialog } from './account/Passkeys.tsx';
import { APPROVAL_KEY } from './account/ApproveDevice.tsx';
import { EmailLink, FirstSetup, ForcedPasswordChange } from './account/SignInPages.tsx';
import { Login } from './Login.tsx';
import { Gates } from './Gates.tsx';
import { GateApp } from './GateApp.tsx';
import { ResidentPortal } from './portal/ResidentPortal.tsx';
import { clearPortalCache } from './portal/usePortalData.ts';
import { UpdateNotice } from './UpdateNotice.tsx';
import { OpenAppPage } from './OpenAppPage.tsx';
import { isOpenAppPath } from './openAppLinks.ts';
import { buildSessionUrl } from './lib/branding.ts';
import { BridgeConsoleApprove } from './settings/BridgeConsoleApprove.tsx';

function isBridgeApprovePath(pathname: string): boolean {
  return pathname === '/approve' || pathname === '/approve/';
}

export type SignedIn = Extract<SessionReply, { loggedIn: true }>;

let consumedInitialHash: InitialHashState | null = null;

function safeSessionStorage(): Pick<Storage, 'setItem'> | undefined {
  try { return window.sessionStorage; } catch { return undefined; }
}

/**
 * Parses and immediately scrubs one-time hash parameters once per page load (StrictMode-safe).
 */
function readInitialHashOnce(): InitialHashState {
  if (consumedInitialHash) return consumedInitialHash;
  consumedInitialHash = consumeInitialHash({
    location: window.location,
    history: window.history,
    storage: safeSessionStorage(),
    approvalKey: APPROVAL_KEY,
  });
  return consumedInitialHash;
}

export function defaultDarkMode(): boolean {
  const saved = lsGet<boolean | null>('dk-theme', null);
  if (typeof saved === 'boolean') return saved;
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function useSyncThemeColor(dark: boolean, paperColor: string) {
  // The phone's status bar and the page background follow the page's light or dark mode (index.html has the
  // system-based colours until now).
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta, i) => {
      if (i) { meta.remove(); return; }
      meta.removeAttribute('media');
      meta.setAttribute('content', paperColor);
    });
  }, [dark, paperColor]);
}

function OpenAppShell() {
  const [dark, setDark] = useState(defaultDarkMode);
  const theme = useMemo(() => createAppTheme(dark), [dark]);
  useSyncThemeColor(dark, theme.palette.background.paper);
  return (
    <StyledEngineProvider enableCssLayer>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <OpenAppPage onDarkChange={setDark} />
      </ThemeProvider>
    </StyledEngineProvider>
  );
}

/**
 * App React component.
 *
 * @returns Rendered React element.
 */
export function App() {
  if (isOpenAppPath(window.location.pathname)) return <OpenAppShell />;
  return <MainApp />;
}

function MainApp() {
  const [link, setLink] = useState<InitialEmailLink | null>(null);
  const [ssoNotice, setSsoNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [socialNotice, setSocialNotice] = useState<SocialHashNotice | null>(null);
  const [approvalNotice, setApprovalNotice] = useState(false);
  const [session, setSession] = useState<SessionReply | null>(null);
  const [error, setError] = useState('');
  const [portalMode, setPortalMode] = useState(false);
  const [choseGateList, setChoseGateList] = useState(false);
  const initialLoadDone = useRef(false);

  useEffect(() => {
    // If a stale PWA service worker ever serves index.html for a server-handled OAuth route
    // (/authorize or /oauth/*), promote/clear it once and reload so the browser hits doorking-mcp.
    if (/^\/(?:authorize|oauth)(?:\/|$)/.test(window.location.pathname)) {
      const key = 'dk_oauth_sw_bypass';
      const target = `${window.location.pathname}${window.location.search}`;
      let alreadyTried = false;
      try { alreadyTried = window.sessionStorage.getItem(key) === target; } catch { /* ignore */ }
      if (!alreadyTried) {
        try { window.sessionStorage.setItem(key, target); } catch { /* ignore */ }
        void (async () => {
          try {
            const regs = await navigator.serviceWorker?.getRegistrations();
            if (regs?.length) {
              for (const reg of regs) {
                if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
                else await reg.unregister();
              }
            }
          } catch { /* ignore */ }
          window.location.reload();
        })();
        return;
      }
    }
    const initial = readInitialHashOnce();
    if (initial.link) setLink(initial.link);
    if (initial.ssoNotice) setSsoNotice(initial.ssoNotice);
    if (initial.socialNotice) setSocialNotice(initial.socialNotice);
    if (initial.approvalNotice) setApprovalNotice(true);
  }, []);

  const reload = useCallback(async () => {
    const initial = !initialLoadDone.current;
    const trace = startWebTrace('session_load');
    trace?.putAttribute('trigger', initial ? 'initial' : 'reload');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const reply = await api<SessionReply>('GET', buildSessionUrl(window.location.search));
      initialLoadDone.current = true;
      if (reply.loggedIn) lsSet('dk-theme', reply.dark);
      else clearPortalCache();
      setSession(reply);
      setError('');
      trace?.putAttribute('result', 'success');
      trace?.putAttribute('state', reply.loggedIn ? 'authenticated' : reply.setup ? 'setup' : 'signed_out');
    } catch (err) {
      trace?.putAttribute('result', 'error');
      setError(errorText(err));
    } finally {
      trace?.stop();
    }
  }, []);

  useEffect(() => {
    onSignedOut(() => { reload(); });
    reload();
  }, [reload]);
  // Not reached yet (offline, or the server restarting): try again when the connection comes back.
  useEffect(() => {
    if (!error || session) return undefined;
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, [error, session, reload]);

  const dark = session && session.loggedIn ? session.dark : defaultDarkMode();
  const theme = useMemo(() => createAppTheme(dark), [dark]);
  useSyncThemeColor(dark, theme.palette.background.paper);

  const linkDone = () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setLink(null);
    reload();
  };

  const authSocialError = socialNotice?.scope === 'auth' && !socialNotice.ok ? socialNotice.text : '';
  const linkSocialNotice = socialNotice?.scope === 'link' ? socialNotice : null;
  const clearSocialNotice = () => setSocialNotice(null);
  const showTopSocialNotice = Boolean(
    socialNotice && session?.loggedIn && socialNotice.scope === 'auth',
  );

  const renderPage = (): ReactNode => {
    if (link) {
      return (
        <EmailLink
          kind={link.kind}
          sso={session ? session.sso : []}
          social={session?.social ?? []}
          socialError={authSocialError}
          onClearSocialError={clearSocialNotice}
          token={link.token}
          onDone={linkDone}
        />
      );
    }
    if (error && !session) {
      return (
        <Stack spacing={2} sx={{ alignItems: 'flex-start', m: { xs: 2, sm: 4 } }}>
          <Alert severity="error" role="alert">
            Can't reach the gate server. Check your internet connection, then try again. It tries again by itself when the connection
            comes back.
          </Alert>
          <Button variant="contained" onClick={() => { setError(''); reload(); }}>Try again</Button>
          <Typography variant="caption" color="text.secondary">Details: {error}</Typography>
        </Stack>
      );
    }
    if (!session) return <Box sx={{ display: 'flex', justifyContent: 'center', p: 8 }}><CircularProgress /></Box>;
    if (!session.loggedIn) {
      return session.setup
        ? <FirstSetup onDone={reload} />
        : (
          <Login
            onSignedIn={reload}
            emailEnabled={session.emailEnabled}
            sso={session.sso}
            social={session.social ?? []}
            socialError={authSocialError}
            onClearSocialError={clearSocialNotice}
            branding={session.branding ?? null}
          />
        );
    }
    if (session.mustChangePassword) return <ForcedPasswordChange user={session.user} onDone={reload} />;
    if (isBridgeApprovePath(window.location.pathname)) {
      return (
        <BridgeConsoleApprove
          onDone={() => {
            window.history.replaceState(null, '', '/');
            reload();
          }}
        />
      );
    }
    if (!session.gate) {
      return (
        <Gates
          session={session}
          autoOpen={!choseGateList && !linkSocialNotice}
          initialSettings={Boolean(linkSocialNotice)}
          socialLinkNotice={linkSocialNotice}
          onDismissSocialLinkNotice={clearSocialNotice}
          onChange={() => { setChoseGateList(false); setPortalMode(false); reload(); }}
        />
      );
    }
    if (session.gate.role === 'resident' || portalMode) {
      return (
        <ResidentPortal
          key={session.gate.phoneNumber}
          session={session}
          gate={session.gate}
          initialTab={linkSocialNotice ? 'account' : undefined}
          socialLinkNotice={linkSocialNotice}
          onDismissSocialLinkNotice={clearSocialNotice}
          onChange={() => { setChoseGateList(true); setPortalMode(false); reload(); }}
          onSessionReload={reload}
          onBackToStaff={session.gate.role !== 'resident' ? () => setPortalMode(false) : undefined}
        />
      );
    }
    return (
      <GateApp
        key={session.gate.phoneNumber}
        session={session}
        gate={session.gate}
        initialNav={linkSocialNotice ? 'user' : undefined}
        socialLinkNotice={linkSocialNotice}
        onDismissSocialLinkNotice={clearSocialNotice}
        onChange={reload}
        onOpenPortal={() => setPortalMode(true)}
      />
    );
  };
  return (
    <StyledEngineProvider enableCssLayer>
      <ThemeProvider theme={theme}>
        <CssBaseline />
      {ssoNotice && (
        <Alert
          severity={ssoNotice.ok ? 'success' : 'error'}
          role="alert"
          sx={{ m: 2 }}
          action={
            <IconButton size="small" color="inherit" aria-label="Dismiss" onClick={() => setSsoNotice(null)}>
              <CloseIcon fontSize="small" />
            </IconButton>
          }
        >
          {ssoNotice.text}
        </Alert>
      )}
      {showTopSocialNotice && socialNotice && (
        <Alert
          severity={socialNotice.ok ? 'success' : 'error'}
          role="alert"
          sx={{ m: 2 }}
          action={
            <IconButton size="small" color="inherit" aria-label="Dismiss" onClick={clearSocialNotice}>
              <CloseIcon fontSize="small" />
            </IconButton>
          }
        >
          {socialNotice.text}
        </Alert>
      )}
      {approvalNotice && (
        <Alert
          severity="info"
          role="status"
          sx={{ m: 2 }}
          action={
            <IconButton size="small" color="inherit" aria-label="Dismiss" onClick={() => setApprovalNotice(false)}>
              <CloseIcon fontSize="small" />
            </IconButton>
          }
        >
          Approval code received. Sign in, then open User Settings → Passkeys and click Add a passkey (within 10 minutes).
        </Alert>
      )}
      {renderPage()}
      {session && session.loggedIn && <StepUpDialog />}
      <UpdateNotice
        hasBottomNav={Boolean(
          !link
          && session?.loggedIn
          && !session.mustChangePassword
          && !isBridgeApprovePath(window.location.pathname)
          && session.gate
          && (session.gate.role === 'resident' || portalMode),
        )}
      />
      </ThemeProvider>
    </StyledEngineProvider>
  );
}
