import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, LoadingIndicator } from 'material/react';
import type { SessionReply } from './types.ts';
import {
  api,
  consumeInitialHash,
  errorText,
  lsGet,
  lsSet,
  normalizeGateInfo,
  onSignedOut,
  type InitialEmailLink,
  type InitialHashState,
  type SocialHashNotice,
} from './api.ts';
import {
  clearPendingAuthSignInMethod,
  detectWebSurface,
  flushPendingAuthSignIn,
  initWebFirebase,
  setWebSessionAuthenticated,
  startWebTrace,
} from './firebase.ts';
import { DEVICE_APPROVE_KEY } from './lib/approval-keys.ts';
import { isAbortError, useRequestGuard } from './lib/request-guard.ts';
import { settleSession } from './lib/session-teardown.ts';
import { Alert, ColorModeProvider, M3_DARK, M3_LIGHT, Stack, Typography } from './ui/index.ts';
import { StepUpDialog } from './account/Passkeys.tsx';
import { DeleteAccountPage, isDeleteAccountPath } from './account/DeleteAccountPage.tsx';
import { EmailLink, FirstSetup, ForcedPasswordChange } from './account/SignInPages.tsx';
import { Login } from './Login.tsx';
import { Gates } from './Gates.tsx';
import { GateApp } from './GateApp.tsx';
import { ResidentPortal } from './portal/ResidentPortal.tsx';
import { UpdateNotice } from './UpdateNotice.tsx';
import { OpenAppPage } from './OpenAppPage.tsx';
import { isOpenAppPath, type OpenAppParams } from './open-app-links.ts';
import { buildSessionUrl } from './lib/branding.ts';
import { BridgeConsoleApprove, scrubBridgeApproveCode } from './settings/BridgeConsoleApprove.tsx';

function isBridgeApprovePath(pathname: string): boolean {
  return pathname === '/approve' || pathname === '/approve/';
}

export type SignedIn = Extract<SessionReply, { loggedIn: true }>;

let consumedInitialHash: InitialHashState | null = null;

function safeSessionStorage(): Pick<Storage, 'setItem'> | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * Parses and immediately scrubs one-time hash parameters (and `/approve?code=`) once per page load (StrictMode-safe).
 */
export function readInitialHashOnce(): InitialHashState {
  if (consumedInitialHash) return consumedInitialHash;
  if (isBridgeApprovePath(window.location.pathname)) {
    scrubBridgeApproveCode();
  }
  consumedInitialHash = consumeInitialHash({
    location: window.location,
    history: window.history,
    storage: safeSessionStorage(),
    approvalKey: DEVICE_APPROVE_KEY,
  });
  return consumedInitialHash;
}

const SYSTEM_DARK_QUERY =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function readThemePreference(): boolean | null {
  const saved = lsGet<boolean | null>('dk-theme', null);
  return typeof saved === 'boolean' ? saved : null;
}

function useThemeMode(preference: boolean | null): boolean {
  const [systemDark, setSystemDark] = useState(() => SYSTEM_DARK_QUERY?.matches ?? false);
  useLayoutEffect(() => {
    if (preference !== null || !SYSTEM_DARK_QUERY) return;
    const query = SYSTEM_DARK_QUERY;
    const update = () => setSystemDark(query.matches);
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  }, [preference]);

  const dark = preference ?? systemDark;
  useLayoutEffect(() => {
    const mode = dark ? 'dark' : 'light';
    const surfaceColor = dark ? M3_DARK.surface : M3_LIGHT.surface;
    const root = document.documentElement;
    root.dataset.themeMode = mode;
    root.style.colorScheme = mode;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta, index) => {
      if (index) {
        meta.remove();
        return;
      }
      meta.removeAttribute('media');
      meta.setAttribute('content', surfaceColor);
    });
  }, [dark]);
  return dark;
}

function OpenAppShell({ initialParams }: { initialParams?: OpenAppParams }) {
  const [preference, setPreference] = useState(readThemePreference);
  const dark = useThemeMode(preference);
  return (
    <ColorModeProvider dark={dark}>
      <OpenAppPage initialParams={initialParams} onDarkChange={setPreference} />
    </ColorModeProvider>
  );
}

/**
 * App React component.
 *
 * @returns Rendered React element.
 */
export function App({ initialOpenAppParams }: { initialOpenAppParams?: OpenAppParams } = {}) {
  if (isOpenAppPath(window.location.pathname)) {
    return <OpenAppShell initialParams={initialOpenAppParams} />;
  }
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
  const [deleteAccountSignIn, setDeleteAccountSignIn] = useState(false);
  const initialLoadDone = useRef(false);
  const wasAuthenticatedRef = useRef(false);
  const reloadGuard = useRequestGuard();

  useEffect(() => {
    const initial = readInitialHashOnce();
    if (initial.link) setLink(initial.link);
    if (initial.ssoNotice) setSsoNotice(initial.ssoNotice);
    if (initial.socialNotice) setSocialNotice(initial.socialNotice);
    if (initial.ssoNotice?.ok === false || initial.socialNotice?.ok === false) {
      clearPendingAuthSignInMethod();
    }
    if (initial.approvalNotice) setApprovalNotice(true);
  }, []);

  const reload = useCallback(async () => {
    const token = reloadGuard.begin();
    const initial = !initialLoadDone.current;
    const trace = startWebTrace('session_load');
    trace?.putAttribute('trigger', initial ? 'initial' : 'reload');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const raw = await api<SessionReply>(
        'GET',
        buildSessionUrl(window.location.search),
        undefined,
        { signal: token.signal },
      );
      if (!token.isCurrent()) return;
      const reply: SessionReply =
        raw.loggedIn && raw.gate ? { ...raw, gate: normalizeGateInfo(raw.gate) } : raw;
      initialLoadDone.current = true;
      wasAuthenticatedRef.current = settleSession(reply.loggedIn, wasAuthenticatedRef.current);
      if (reply.loggedIn) {
        setDeleteAccountSignIn(false);
        lsSet('dk-theme', reply.dark);
        setWebSessionAuthenticated(true);
        void initWebFirebase();
        flushPendingAuthSignIn();
      }
      setSession(reply);
      setError('');
      trace?.putAttribute('result', 'success');
      trace?.putAttribute(
        'state',
        reply.loggedIn ? 'authenticated' : reply.setup ? 'setup' : 'signed_out',
      );
    } catch (err) {
      if (!token.isCurrent() || isAbortError(err)) return;
      trace?.putAttribute('result', 'error');
      setError(errorText(err));
    } finally {
      token.done();
      trace?.stop();
    }
  }, [reloadGuard]);

  useEffect(() => {
    onSignedOut(() => {
      wasAuthenticatedRef.current = settleSession(false, wasAuthenticatedRef.current);
      void reload();
    });
    void reload();
  }, [reload]);
  // Not reached yet (offline, or the server restarting): try again when the connection comes back.
  useEffect(() => {
    if (!error || session) return undefined;
    const handleOnline = () => {
      void reload();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [error, session, reload]);

  const dark = useThemeMode(session?.loggedIn ? session.dark : readThemePreference());

  const linkDone = () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setLink(null);
    void reload();
  };

  const authSocialError =
    socialNotice?.scope === 'auth' && !socialNotice.ok ? socialNotice.text : '';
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
    if (
      isDeleteAccountPath(window.location.pathname) &&
      !(deleteAccountSignIn && session && !session.loggedIn)
    ) {
      return (
        <DeleteAccountPage
          session={session}
          onDeleted={() => {
            void reload();
          }}
          onSignIn={() => {
            setDeleteAccountSignIn(true);
          }}
          onBack={() => {
            setDeleteAccountSignIn(false);
            window.history.replaceState(null, '', '/');
            void reload();
          }}
        />
      );
    }
    if (error && !session) {
      return (
        <Stack gap={16} align="flex-start" style={{ margin: 'clamp(16px, 4vw, 32px)' }}>
          <Alert severity="error" role="alert">
            Can&apos;t reach the gate server. Check your internet connection, then try again. It
            tries again by itself when the connection comes back.
          </Alert>
          <Button
            variant="filled"
            onClick={() => {
              setError('');
              void reload();
            }}
          >
            Try again
          </Button>
          <Typography variant="bodySmall" tone="muted">
            Details: {error}
          </Typography>
        </Stack>
      );
    }
    if (!session) {
      return (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 64 }}>
          <LoadingIndicator aria-label="Loading" />
        </div>
      );
    }
    if (!session.loggedIn) {
      return session.setup ? (
        <FirstSetup onDone={reload} />
      ) : (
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
    if (session.mustChangePassword)
      return <ForcedPasswordChange user={session.user} onDone={reload} />;
    if (isBridgeApprovePath(window.location.pathname)) {
      return (
        <BridgeConsoleApprove
          onDone={() => {
            window.history.replaceState(null, '', '/');
            void reload();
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
          onChange={() => {
            setChoseGateList(false);
            setPortalMode(false);
            void reload();
          }}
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
          onChange={() => {
            setChoseGateList(true);
            setPortalMode(false);
            void reload();
          }}
          onSessionReload={reload}
          onBackToStaff={session.gate.role !== 'resident' ? () => setPortalMode(false) : undefined}
        />
      );
    }
    return (
      <GateApp
        key={`${session.user}:${session.gate.phoneNumber}`}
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
    <ColorModeProvider dark={dark}>
      {ssoNotice && (
        <Alert
          severity={ssoNotice.ok ? 'success' : 'error'}
          role="alert"
          style={{ margin: 16 }}
          onClose={() => setSsoNotice(null)}
        >
          {ssoNotice.text}
        </Alert>
      )}
      {showTopSocialNotice && socialNotice && (
        <Alert
          severity={socialNotice.ok ? 'success' : 'error'}
          role="alert"
          style={{ margin: 16 }}
          onClose={clearSocialNotice}
        >
          {socialNotice.text}
        </Alert>
      )}
      {approvalNotice && (
        <Alert
          severity="info"
          role="status"
          style={{ margin: 16 }}
          onClose={() => setApprovalNotice(false)}
        >
          Approval code received. Sign in, then open User Settings → Passkeys and click Add a
          passkey (within 10 minutes).
        </Alert>
      )}
      {renderPage()}
      {session && session.loggedIn && <StepUpDialog />}
      <UpdateNotice
        hasBottomNav={Boolean(
          !link &&
          session?.loggedIn &&
          !session.mustChangePassword &&
          !isBridgeApprovePath(window.location.pathname) &&
          session.gate &&
          (session.gate.role === 'resident' || portalMode),
        )}
      />
    </ColorModeProvider>
  );
}
