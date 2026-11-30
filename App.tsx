import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Box, Button, CircularProgress, CssBaseline, IconButton, Stack, ThemeProvider, Typography } from '@mui/material';
import { StyledEngineProvider } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import type { SessionReply } from './types.ts';
import { api, errorText, lsGet, lsSet, onSignedOut } from './api.ts';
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

export type SignedIn = Extract<SessionReply, { loggedIn: true }>;

interface InitialEmailLink {
  kind: 'verify' | 'reset' | 'invite';
  token: string;
}

interface InitialHashState {
  link: InitialEmailLink | null;
  ssoNotice: { ok: boolean; text: string } | null;
  approvalNotice: boolean;
}

const SSO_ERROR_ALLOWLIST: readonly [RegExp, string][] = [
  [/expired or was already used/i, 'This sign-in link has expired or was already used. Please try signing in again.'],
  [/another browser or tab/i, 'This sign-in was started in another browser or tab. Please try again in the same window.'],
  [/already linked to another user/i, 'This work account is already linked to another DoorKing user.'],
  [/invitation was already used/i, 'This invitation was already used. Please sign in instead.'],
  [/no account (?:linked|for)/i, 'No DoorKing account is linked to this work account. Ask a gate admin to invite you or link it in User Settings.'],
  [/domain|allowed|isn't verified|not verified/i, 'This email domain or unverified work account is not permitted to sign in here.'],
  [/resident portal/i, 'Single sign-on is not available for Resident Portal accounts.'],
  [/fresh sign-in|hours old|auth_time/i, 'Your work account requires a fresh sign-in. Sign out of your provider and try again.'],
  [/sign in again, then link/i, 'Please sign in again, then link your work account from User Settings.'],
  [/unknown sign-in provider/i, 'Unknown sign-in provider.'],
  [/didn't sign you in|couldn't be checked/i, 'The single sign-on provider did not complete sign-in. Please try again.'],
];
const SSO_GENERIC_ERROR = 'Single sign-on could not be completed. Please try again.';

function mapSsoError(raw: string): string {
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* fall back to generic */ }
  const trimmed = decoded.trim();
  if (!trimmed) return SSO_GENERIC_ERROR;
  for (const [pattern, safeMessage] of SSO_ERROR_ALLOWLIST) {
    if (pattern.test(trimmed)) return safeMessage;
  }
  return SSO_GENERIC_ERROR;
}

let consumedInitialHash: InitialHashState | null = null;

/**
 * Parses and immediately scrubs one-time hash parameters (`#verify=`, `#reset=`, `#invite=`, `#approve=`, `#sso=`,
 * `#sso-error=`) once per page load (StrictMode-safe) so tokens never linger in the URL bar or browser history.
 */
function consumeInitialHash(): InitialHashState {
  if (consumedInitialHash) return consumedInitialHash;
  const hash = window.location.hash;
  let link: InitialEmailLink | null = null;
  let ssoNotice: { ok: boolean; text: string } | null = null;
  let approvalNotice = false;
  let shouldScrub = false;

  const linkMatch = /^#(verify|reset|invite)=([A-Za-z0-9_-]+)$/.exec(hash);
  if (linkMatch) {
    link = { kind: linkMatch[1] as InitialEmailLink['kind'], token: linkMatch[2] };
    shouldScrub = true;
  } else {
    const approveMatch = /^#approve=([A-Za-z0-9-]{8,12})$/.exec(hash);
    if (approveMatch) {
      try { sessionStorage.setItem(APPROVAL_KEY, approveMatch[1]); } catch { /* storage blocked */ }
      approvalNotice = true;
      shouldScrub = true;
    } else {
      const ssoMatch = /^#sso(-error)?=(.*)$/.exec(hash);
      if (ssoMatch) {
        ssoNotice = ssoMatch[1]
          ? { ok: false, text: mapSsoError(ssoMatch[2]) }
          : { ok: true, text: 'The sign-in was linked to your account.' };
        shouldScrub = true;
      }
    }
  }

  if (shouldScrub) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  consumedInitialHash = { link, ssoNotice, approvalNotice };
  return consumedInitialHash;
}

/**
 * App React component.
 *
 * @returns Rendered React element.
 */
export function App() {
  const [link, setLink] = useState<InitialEmailLink | null>(null);
  const [ssoNotice, setSsoNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [approvalNotice, setApprovalNotice] = useState(false);
  const [session, setSession] = useState<SessionReply | null>(null);
  const [error, setError] = useState('');
  const [portalMode, setPortalMode] = useState(false);
  const [choseGateList, setChoseGateList] = useState(false);
  const initialLoadDone = useRef(false);

  useEffect(() => {
    const initial = consumeInitialHash();
    if (initial.link) setLink(initial.link);
    if (initial.ssoNotice) setSsoNotice(initial.ssoNotice);
    if (initial.approvalNotice) setApprovalNotice(true);
  }, []);

  const reload = useCallback(async () => {
    const initial = !initialLoadDone.current;
    const trace = startWebTrace('session_load');
    trace?.putAttribute('trigger', initial ? 'initial' : 'reload');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const reply = await api<SessionReply>('GET', '/api/session');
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

  const dark = session && session.loggedIn ? session.dark : lsGet('dk-theme', false);
  const theme = useMemo(() => createAppTheme(dark), [dark]);
  // The phone's status bar and the page background follow the page's light or dark mode (index.html has the
  // system-based colours until now).
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta, i) => {
      if (i) { meta.remove(); return; }
      meta.removeAttribute('media');
      meta.setAttribute('content', theme.palette.background.paper);
    });
  }, [dark, theme.palette.background.paper]);

  const linkDone = () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setLink(null);
    reload();
  };

  const renderPage = (): ReactNode => {
    if (link) return <EmailLink kind={link.kind} sso={session ? session.sso : []} token={link.token} onDone={linkDone} />;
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
      return session.setup ? <FirstSetup onDone={reload} /> : <Login onSignedIn={reload} emailEnabled={session.emailEnabled} sso={session.sso} />;
    }
    if (session.mustChangePassword) return <ForcedPasswordChange user={session.user} onDone={reload} />;
    if (!session.gate) return <Gates session={session} autoOpen={!choseGateList} onChange={() => { setChoseGateList(false); setPortalMode(false); reload(); }} />;
    if (session.gate.role === 'resident' || portalMode) {
      return (
        <ResidentPortal
          key={session.gate.phoneNumber}
          session={session}
          gate={session.gate}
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
      <UpdateNotice />
      </ThemeProvider>
    </StyledEngineProvider>
  );
}
