import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Checkbox, Divider } from 'material/react';
import {
  browserSupportsWebAuthn,
  sendSignal,
  startAuthentication,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/browser';
import type {
  AuthLookupReply,
  GateBranding,
  PublicSocialProviderInfo,
  SsoProviderInfo,
  SsoProviderSummary,
} from './types.ts';
import { api, ApiError, errorText, lsGet, lsSet } from './api.ts';
import { GateBrandHeader } from './components/GateBrandHeader.tsx';
import {
  clearPendingAuthSignInMethod,
  detectWebSurface,
  setPendingAuthSignInMethod,
  startWebTrace,
} from './firebase.ts';
import {
  extractGateSlugFromSearch,
  normalizeLookupIdentifier,
  resolveEffectiveBranding,
  shouldLookupIdentifier,
} from './lib/branding.ts';
import { resolveLoginSsoState } from './lib/sso.ts';
import { passkeyError, savePasskeyAfterSignIn } from './account/Passkeys.tsx';
import { usePasskeyAutofill, type PasskeyOptions } from './account/passkey-autofill.ts';
import { HiddenFormSubmit, PasswordField } from './account/passwords.tsx';
import { AUTH_CONTAINER_STYLE, ForgotPassword } from './account/SignInPages.tsx';
import { startSso } from './account/SingleSignOn.tsx';
import { SocialProviderButtons, startSocialAuth } from './account/SocialSignIn.tsx';
import {
  Alert,
  Container,
  FieldRow,
  Link,
  NativeField,
  Stack,
  Surface,
  Typography,
} from './ui/index.ts';

interface LoginProps {
  onSignedIn: () => void;
  emailEnabled: boolean;
  sso: SsoProviderInfo[];
  social?: PublicSocialProviderInfo[];
  socialError?: string;
  onClearSocialError?: () => void;
  branding?: GateBranding | null;
}

/**
 * Sign in with a local account (gate admins create them), a passkey, or a single sign-on provider. "Remember user"
 * keeps only the username in this browser. Passkeys are also offered in the username box's suggestions (autofill),
 * and after a password sign-in the browser may save one by itself (savePasskeyAfterSignIn).
 *
 * @param props - Component props.
 * @param props.onSignedIn - On signed in.
 * @param props.emailEnabled - Email enabled.
 * @param props.sso - Per-server SSO flow and discovery cache.
 * @returns Rendered React element.
 */
function isPasskeyCancelled(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  return name === 'NotAllowedError' || name === 'AbortError';
}

export function Login({
  onSignedIn,
  emailEnabled,
  sso,
  social = [],
  socialError = '',
  onClearSocialError,
  branding = null,
}: LoginProps) {
  const [forgot, setForgot] = useState(false);
  const [remember, setRemember] = useState(() => lsGet('dk-remember-user', false));
  const [user, setUser] = useState(() => (remember ? lsGet('dk-user', '') : ''));
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [busySocialId, setBusySocialId] = useState('');
  const [error, setError] = useState('');
  const [lookupBranding, setLookupBranding] = useState<GateBranding | null>(null);
  const [lookupProviders, setLookupProviders] = useState<SsoProviderSummary[]>([]);
  const [lookupSsoRequired, setLookupSsoRequired] = useState(false);
  const lastLookupRef = useRef('');
  const lookupAbortRef = useRef<AbortController | null>(null);
  const lookupSeqRef = useRef(0);
  const lookupTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearLookupState = useCallback(() => {
    setLookupBranding(null);
    setLookupProviders([]);
    setLookupSsoRequired(false);
  }, []);

  const cancelLookup = useCallback(() => {
    clearTimeout(lookupTimerRef.current);
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
  }, []);

  const runLookup = useCallback(
    async (rawIdentifier: string) => {
      if (!shouldLookupIdentifier(rawIdentifier)) {
        cancelLookup();
        lookupSeqRef.current++;
        lastLookupRef.current = '';
        clearLookupState();
        return;
      }
      const normalized = normalizeLookupIdentifier(rawIdentifier);
      if (normalized === lastLookupRef.current) return;

      cancelLookup();
      const controller = new AbortController();
      lookupAbortRef.current = controller;
      const seq = ++lookupSeqRef.current;
      lastLookupRef.current = normalized;

      try {
        const res = await fetch('/api/auth/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: normalized }),
          signal: controller.signal,
        });
        if (!res.ok) {
          if (lastLookupRef.current === normalized) lastLookupRef.current = '';
          if (lookupSeqRef.current === seq && !controller.signal.aborted) clearLookupState();
          return;
        }
        const reply = (await res.json().catch(() => null)) as AuthLookupReply | null;
        if (lookupSeqRef.current !== seq || controller.signal.aborted) return;
        setLookupBranding(reply?.branding ?? null);
        setLookupProviders(Array.isArray(reply?.providers) ? reply.providers : []);
        setLookupSsoRequired(reply?.ssoRequired === true);
      } catch {
        if (lastLookupRef.current === normalized) lastLookupRef.current = '';
        if (lookupSeqRef.current === seq && !controller.signal.aborted) clearLookupState();
      } finally {
        if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
      }
    },
    [cancelLookup, clearLookupState],
  );

  useEffect(() => {
    if (forgot) {
      cancelLookup();
      return undefined;
    }
    if (!shouldLookupIdentifier(user)) {
      cancelLookup();
      lookupSeqRef.current++;
      lastLookupRef.current = '';
      clearLookupState();
      return undefined;
    }
    const normalized = normalizeLookupIdentifier(user);
    if (normalized !== lastLookupRef.current) {
      setLookupProviders([]);
      setLookupSsoRequired(false);
    }
    clearTimeout(lookupTimerRef.current);
    lookupTimerRef.current = setTimeout(() => {
      void runLookup(user);
    }, 450);
    return () => {
      clearTimeout(lookupTimerRef.current);
    };
  }, [user, forgot, cancelLookup, clearLookupState, runLookup]);

  useEffect(
    () => () => {
      cancelLookup();
    },
    [cancelLookup],
  );

  const effectiveBranding = resolveEffectiveBranding(
    branding,
    lookupBranding,
    shouldLookupIdentifier(user),
  );
  const ssoState = resolveLoginSsoState(sso, lookupProviders, lookupSsoRequired);

  const launchSso = (provider: SsoProviderSummary) => {
    setError('');
    onClearSocialError?.();
    lsSet('dk-remember-user', remember);
    lsSet('dk-user', remember ? user : '');
    const trace = startWebTrace('auth_sign_in');
    trace?.putAttribute('method', 'sso');
    trace?.putAttribute('surface', detectWebSurface());
    setPendingAuthSignInMethod('sso');
    startSso('/api/sso/start', { provider: provider.id }).then(
      () => {
        trace?.putAttribute('result', 'redirect');
        trace?.stop();
      },
      (err) => {
        clearPendingAuthSignInMethod();
        trace?.putAttribute('result', 'error');
        trace?.stop();
        setError(errorText(err));
      },
    );
  };

  const launchSocial = (provider: PublicSocialProviderInfo) => {
    setError('');
    onClearSocialError?.();
    setBusySocialId(provider.id);
    const gateSlug = extractGateSlugFromSearch(window.location.search);
    const surface = detectWebSurface();
    const trace = startWebTrace('auth_sign_in');
    trace?.putAttribute('method', 'social');
    trace?.putAttribute('surface', surface);
    setPendingAuthSignInMethod('social');
    startSocialAuth('/api/social/start', {
      provider: provider.id,
      ...(gateSlug ? { gateSlug } : {}),
    }).then(
      () => {
        trace?.putAttribute('result', 'redirect');
        trace?.stop();
      },
      (err) => {
        clearPendingAuthSignInMethod();
        trace?.putAttribute('result', 'error');
        trace?.stop();
        setError(errorText(err));
        setBusySocialId('');
      },
    );
  };

  /**
   * Signs in with the browser's passkey answer. A passkey the server doesn't know (removed here) is reported to the
   * browser, which then stops offering it (Chrome 132 and later).
   *
   * @param optionsJSON - `PasskeyOptions` value.
   * @param response - WebAuthn browser response payload.
   * @param method - Analytics method label (`passkey` or `passkey_autofill`).
   * @throws Error when validation or the underlying operation fails.
   */
  async function passkeySession(
    optionsJSON: PasskeyOptions,
    response: AuthenticationResponseJSON,
    method: 'passkey' | 'passkey_autofill' = 'passkey',
  ) {
    try {
      await api('POST', '/api/passkey/session', { response });
    } catch (err) {
      if (err instanceof ApiError && err.body.unknownCredential) {
        sendSignal({
          signalName: 'unknownCredential',
          rpID: optionsJSON.rpId || window.location.hostname,
          credentialID: response.id,
        }).catch(() => {
          /* not supported */
        });
      }
      throw err;
    }
    setPendingAuthSignInMethod(method);
    onSignedIn();
  }

  const autofill = usePasskeyAutofill({
    enabled: !forgot,
    onAnswer: async (optionsJSON, response) => {
      setBusy(true);
      setError('');
      const trace = startWebTrace('auth_sign_in');
      trace?.putAttribute('method', 'passkey_autofill');
      trace?.putAttribute('surface', detectWebSurface());
      try {
        await passkeySession(optionsJSON, response, 'passkey_autofill');
        trace?.putAttribute('result', 'success');
      } catch (err) {
        trace?.putAttribute('result', isPasskeyCancelled(err) ? 'cancelled' : 'error');
        throw err;
      } finally {
        trace?.stop();
      }
    },
    onError: (err) => {
      setError(passkeyError(err));
      setBusy(false);
    },
  });

  /**
   * Passkey sign-in with the button: no username needed, the browser offers this site's passkeys.
   *
   * @returns Computed result.
   */
  const withPasskey = () =>
    autofill.whilePaused(async () => {
      setBusy(true);
      setError('');
      const trace = startWebTrace('auth_sign_in');
      trace?.putAttribute('method', 'passkey');
      trace?.putAttribute('surface', detectWebSurface());
      try {
        const optionsJSON = await api<PasskeyOptions>('POST', '/api/passkey/options', {});
        await passkeySession(optionsJSON, await startAuthentication({ optionsJSON }));
        trace?.putAttribute('result', 'success');
      } catch (err) {
        trace?.putAttribute('result', isPasskeyCancelled(err) ? 'cancelled' : 'error');
        setError(passkeyError(err));
      } finally {
        trace?.stop();
        setBusy(false);
      }
    });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (ssoState.hidePassword) {
      const soleProvider =
        ssoState.primaryProviders.length === 1 ? ssoState.primaryProviders[0] : undefined;
      if (soleProvider) {
        launchSso(soleProvider);
      }
      return;
    }
    setBusy(true);
    setError('');
    const surface = detectWebSurface();
    const trace = startWebTrace('auth_sign_in');
    trace?.putAttribute('method', 'password');
    trace?.putAttribute('surface', surface);
    try {
      await api('POST', '/api/session', { user, password });
      lsSet('dk-remember-user', remember);
      lsSet('dk-user', remember ? user : '');
      setPassword('');
      trace?.putAttribute('result', 'success');
      setPendingAuthSignInMethod('password');
      onSignedIn();
      void savePasskeyAfterSignIn();
    } catch (err) {
      trace?.putAttribute('result', 'error');
      setError(errorText(err));
    } finally {
      trace?.stop();
      setBusy(false);
    }
  }

  return (
    <Container maxWidth="xs" style={AUTH_CONTAINER_STYLE}>
      <Surface level={1} pad={24}>
        {forgot ? (
          <Stack gap={16}>
            <Typography variant="headlineSmall" as="h1">
              Reset your password
            </Typography>
            <ForgotPassword onBack={() => setForgot(false)} />
          </Stack>
        ) : (
          <form onSubmit={submit} autoComplete="off">
            {!ssoState.hidePassword && <HiddenFormSubmit disabled={busy} />}
            <Stack gap={16}>
              {effectiveBranding ? (
                <Stack gap={4} align="flex-start" style={{ transition: 'opacity 180ms ease' }}>
                  <GateBrandHeader
                    siteName={effectiveBranding.siteName}
                    logoUrl={effectiveBranding.logoUrl}
                    logoDarkUrl={effectiveBranding.logoDarkUrl}
                    bannerUrl={effectiveBranding.bannerUrl}
                    bannerDarkUrl={effectiveBranding.bannerDarkUrl}
                    logoMode={effectiveBranding.logoMode}
                    surface="hero"
                    maxHeight={48}
                    maxWidth={220}
                    titleVariant="headlineSmall"
                    titleAs="h1"
                    style={{ width: '100%' }}
                  />
                  <Typography variant="bodySmall" tone="muted">
                    DoorKing Gate Portal
                  </Typography>
                </Stack>
              ) : (
                <Typography variant="headlineSmall" as="h1">
                  DoorKing Gate Portal
                </Typography>
              )}
              <Typography variant="bodyMedium" tone="muted">
                <strong>Residents:</strong> sign in with your email and password (or passkey).{' '}
                <strong>Administrators &amp; staff:</strong> sign in with your account
                {ssoState.providers.length > 0 ? ' or work sign-in below' : ''}.{' '}
                <Link href="/help" target="_blank" rel="noopener">
                  User guide
                </Link>
              </Typography>
              <NativeField
                label="Email or username"
                name="username"
                value={user}
                placeholder="you@example.com"
                onChange={(event) => setUser(event.target.value)}
                onBlur={() => {
                  clearTimeout(lookupTimerRef.current);
                  void runLookup(user);
                }}
                required
                autoComplete="username webauthn"
                fullWidth
              />
              {!ssoState.hidePassword && (
                <PasswordField
                  label="Password"
                  name="password"
                  value={password}
                  onChange={setPassword}
                  required
                  autoComplete="current-password"
                />
              )}
              <FieldRow
                control={
                  <Checkbox
                    checked={remember}
                    onChange={(event) => setRemember(event.detail.checked)}
                  />
                }
                label="Remember email / username"
                style={{ marginTop: -6 }}
              />
              {ssoState.hidePassword ? (
                <Stack gap={12} style={{ transition: 'opacity 180ms ease' }}>
                  <Typography variant="bodyMedium" tone="muted">
                    Your organization requires single sign-on for this account.
                  </Typography>
                  {ssoState.primaryProviders.map((provider) => (
                    <Button
                      key={provider.id}
                      type="button"
                      variant="filled"
                      disabled={busy}
                      className="dk-btn-full"
                      onClick={() => launchSso(provider)}
                    >
                      Sign in with {provider.name}
                    </Button>
                  ))}
                </Stack>
              ) : (
                <Button
                  type="submit"
                  variant="filled"
                  loading={busy}
                  disabled={busy}
                  className="dk-btn-full"
                >
                  Sign in
                </Button>
              )}
              {browserSupportsWebAuthn() && (
                <Button
                  type="button"
                  variant="tonal"
                  disabled={busy}
                  className="dk-btn-full"
                  onClick={withPasskey}
                >
                  Sign in with a passkey
                </Button>
              )}
              {ssoState.secondaryProviders.length > 0 && (
                <Stack gap={12} style={{ transition: 'opacity 180ms ease' }}>
                  <Divider style={{ marginBlock: 4 }} />
                  <Typography variant="bodySmall" tone="muted">
                    Staff &amp; administrators only
                  </Typography>
                  {ssoState.secondaryProviders.map((provider) => (
                    <Button
                      key={provider.id}
                      type="button"
                      variant="tonal"
                      disabled={busy}
                      className="dk-btn-full"
                      onClick={() => launchSso(provider)}
                    >
                      Sign in with {provider.name}
                    </Button>
                  ))}
                </Stack>
              )}
              {emailEnabled && !ssoState.hidePassword && (
                <Link
                  onClick={() => setForgot(true)}
                  style={{
                    alignSelf: 'flex-start',
                    fontSize: 'var(--mtrl-sys-typescale-body-medium-font-size)',
                  }}
                >
                  Forgot your password?
                </Link>
              )}
              {social.length > 0 && (
                <Stack gap={10}>
                  <Divider style={{ marginBlock: 4 }} />
                  <Stack gap={2}>
                    <Typography variant="titleSmall" as="h2">
                      Resident Portal Sign-In
                    </Typography>
                    <Typography variant="bodySmall" tone="muted">
                      For residents only &mdash; staff &amp; admins should sign in above
                    </Typography>
                  </Stack>
                  <SocialProviderButtons
                    providers={social}
                    disabled={busy}
                    busyProviderId={busySocialId}
                    onSelect={launchSocial}
                  />
                </Stack>
              )}
              {(error || socialError) && (
                <Alert
                  severity="error"
                  role="alert"
                  onClose={
                    !error && socialError && onClearSocialError ? onClearSocialError : undefined
                  }
                >
                  {error || socialError}
                </Alert>
              )}
            </Stack>
          </form>
        )}
      </Surface>
    </Container>
  );
}
