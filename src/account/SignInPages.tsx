/**
 * @module web/ui/account/SignInPages
 *
 * Pages shown before a normal sign-in: email links, forgotten password, first setup, forced password change.
 */
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Button, Divider, LoadingIndicator } from 'material/react';
import type { PublicSocialProviderInfo, SsoProviderInfo } from '../types.ts';
import { api, errorText } from '../api.ts';
import { clearPendingAuthSignInMethod, setPendingAuthSignInMethod } from '../firebase.ts';
import { Alert, Container, Inline, NativeField, Stack, Surface, Typography } from '../ui/index.ts';
import { startSso } from './SingleSignOn.tsx';
import { SocialProviderButtons, startSocialAuth } from './SocialSignIn.tsx';
import { HiddenFormSubmit, PasswordField, PasswordForm, passwordProblem } from './passwords.tsx';
import { extractGateSlugFromSearch } from '../lib/branding.ts';
import { endClientSession } from '../lib/session-teardown.ts';
import { PASSWORD_MIN } from '../lib/shared.ts';
import { buildAndroidIntentUri, buildWebContinuePath } from '../open-app-links.ts';

export const AUTH_CONTAINER_STYLE: CSSProperties = {
  paddingTop: 'calc(env(safe-area-inset-top) + 32px)',
  paddingBottom: 'calc(env(safe-area-inset-bottom) + 32px)',
  paddingLeft: 'calc(env(safe-area-inset-left) + 16px)',
  paddingRight: 'calc(env(safe-area-inset-right) + 16px)',
};

interface EmailLinkProps {
  kind: 'verify' | 'reset' | 'invite';
  token: string;
  onDone: () => void;
  sso?: SsoProviderInfo[];
  social?: PublicSocialProviderInfo[];
  socialError?: string;
  onClearSocialError?: () => void;
}

/**
 * The page an email link opens (#verify=, #reset=, #invite= in the address): confirms the email, or asks for a new
 * password (reset) or the first one (invitation, which also signs in; or accept it with a single sign-on provider, sso).
 * onDone clears the link and reloads the session.
 *
 * @param props - Component props.
 * @param props.kind - Item or operation kind.
 * @param props.token - One-time link token or session token.
 * @param props.onDone - Callback invoked when the action completes.
 * @param [props.sso] - Per-server SSO providers.
 * @returns Rendered React element.
 */
export function EmailLink({
  kind,
  token,
  onDone,
  sso = [],
  social = [],
  socialError = '',
  onClearSocialError,
}: EmailLinkProps) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [isResident, setIsResident] = useState(false);
  const [allowSocialLogin, setAllowSocialLogin] = useState(true);
  const [busySocialId, setBusySocialId] = useState('');
  const [state, setState] = useState<{ ok?: string; error?: string }>({});
  const [busy, setBusy] = useState(kind !== 'reset');
  useEffect(() => {
    if (kind === 'verify') {
      api<{ email: string }>('POST', '/api/email/verify', { token })
        .then(
          (reply) => setState({ ok: `Your email ${reply.email} is confirmed.` }),
          (err) => setState({ error: errorText(err) }),
        )
        .finally(() => setBusy(false));
      return;
    }
    if (kind === 'invite') {
      api<{ username: string; email?: string; isResident?: boolean; allowSocialLogin?: boolean }>(
        'POST',
        '/api/invite/check',
        { token },
      )
        .then(
          (reply) => {
            setUsername(reply.username);
            setEmail(reply.email || '');
            setIsResident(Boolean(reply.isResident));
            setAllowSocialLogin(reply.allowSocialLogin !== false);
          },
          (err) => setState({ error: errorText(err) }),
        )
        .finally(() => setBusy(false));
    }
  }, [kind, token]);
  const acceptWithSocial = (provider: PublicSocialProviderInfo) => {
    setState({});
    onClearSocialError?.();
    setBusySocialId(provider.id);
    setPendingAuthSignInMethod('social');
    startSocialAuth('/api/social/start', { provider: provider.id, invite: token }).catch((err) => {
      clearPendingAuthSignInMethod();
      setState({ error: errorText(err) });
      setBusySocialId('');
    });
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, again);
    if (problem) {
      setState({ error: problem });
      return;
    }
    setBusy(true);
    try {
      if (kind === 'invite') {
        await api('POST', '/api/invite', { token, password });
        setPendingAuthSignInMethod('password');
        onDone();
        return;
      }
      const reply = await api<{ username: string }>('POST', '/api/password-reset', {
        token,
        password,
      });
      setState({
        ok: `Your password is changed, ${reply.username}. You were signed out everywhere; sign in with the new password.`,
      });
    } catch (err) {
      setState({ error: errorText(err) });
    }
    setBusy(false);
  }
  const title =
    kind === 'verify'
      ? 'Confirm your email'
      : kind === 'reset'
        ? 'Choose a new password'
        : 'Welcome';
  const asksPassword = !state.ok && (kind === 'reset' || (kind === 'invite' && username));
  const isAndroidBrowser =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  const gateSlug =
    kind === 'invite' && typeof window !== 'undefined'
      ? extractGateSlugFromSearch(window.location.search)
      : null;
  const androidAppHref =
    kind === 'invite' && typeof window !== 'undefined'
      ? buildAndroidIntentUri(
          window.location.origin,
          { inviteToken: token, gateSlug },
          `${window.location.origin}${buildWebContinuePath(token, gateSlug)}`,
        )
      : '';
  return (
    <Container maxWidth="xs" style={AUTH_CONTAINER_STYLE}>
      <Surface level={1} pad={24}>
        <form onSubmit={submit} autoComplete="off">
          <Stack gap={16}>
            <Typography variant="headlineSmall" as="h1">
              {title}
            </Typography>
            {kind === 'invite' && isAndroidBrowser && !state.ok && androidAppHref && (
              <Button
                type="button"
                variant="tonal"
                className="dk-btn-full"
                onClick={() => window.location.assign(androidAppHref)}
              >
                Open in Android app
              </Button>
            )}
            {kind === 'invite' &&
              username &&
              !state.ok &&
              (isResident ? (
                <Typography variant="bodyMedium" tone="muted">
                  Welcome! You will sign in with <strong>{email || username}</strong>. Choose a
                  password to activate your Resident Portal.
                </Typography>
              ) : (
                <Typography variant="bodyMedium" tone="muted">
                  Your username is <strong>{username}</strong>. Choose a password to finish setting
                  up your account.
                </Typography>
              ))}
            {asksPassword && (
              <>
                <HiddenFormSubmit disabled={busy} />
                <PasswordField
                  label="New password"
                  name="new-password"
                  supportingText={`At least ${PASSWORD_MIN} characters`}
                  value={password}
                  onChange={setPassword}
                  required
                  autoComplete="new-password"
                />
                <PasswordField
                  label="New password again"
                  name="confirm-password"
                  value={again}
                  onChange={setAgain}
                  required
                  autoComplete="new-password"
                />
                <Button
                  type="submit"
                  variant="filled"
                  loading={busy}
                  disabled={busy}
                  className="dk-btn-full"
                >
                  {kind === 'invite' ? 'Save and sign in' : 'Save new password'}
                </Button>
                {kind === 'invite' && isResident && allowSocialLogin && social.length > 0 && (
                  <Stack gap={10}>
                    <Divider style={{ marginBlock: 4 }} />
                    <Stack gap={2}>
                      <Typography variant="titleSmall" as="h2">
                        Quick setup with social login
                      </Typography>
                      <Typography variant="bodySmall" tone="muted">
                        Skip setting a password and activate your Resident Portal in one tap:
                      </Typography>
                    </Stack>
                    <SocialProviderButtons
                      providers={social}
                      disabled={busy}
                      busyProviderId={busySocialId}
                      onSelect={acceptWithSocial}
                    />
                  </Stack>
                )}
                {kind === 'invite' && !isResident && sso.length > 0 && (
                  <>
                    <Typography variant="bodyMedium" tone="muted">
                      Or skip the password and sign in with your work account:
                    </Typography>
                    {sso.map((provider) => (
                      <Button
                        key={provider.id}
                        type="button"
                        variant="tonal"
                        disabled={busy}
                        className="dk-btn-full"
                        onClick={() => {
                          setPendingAuthSignInMethod('sso');
                          startSso('/api/sso/start', {
                            provider: provider.id,
                            invite: token,
                          }).catch((err) => {
                            clearPendingAuthSignInMethod();
                            setState({ error: errorText(err) });
                          });
                        }}
                      >
                        Accept with {provider.name}
                      </Button>
                    ))}
                  </>
                )}
              </>
            )}
            {busy && kind !== 'reset' && !username && (
              <Inline gap={12}>
                <LoadingIndicator size={24} aria-label="Checking the link" />
                <Typography variant="bodyMedium" tone="muted">
                  Checking the link…
                </Typography>
              </Inline>
            )}
            {state.ok && <Alert severity="success">{state.ok}</Alert>}
            {(state.error || socialError) && (
              <Alert
                severity="error"
                role="alert"
                onClose={
                  !state.error && socialError && onClearSocialError ? onClearSocialError : undefined
                }
              >
                {state.error || socialError}
              </Alert>
            )}
            {(state.ok || state.error) && (
              <Inline>
                <Button type="button" variant="tonal" onClick={onDone}>
                  Continue
                </Button>
              </Inline>
            )}
          </Stack>
        </form>
      </Surface>
    </Container>
  );
}

interface ForgotPasswordProps {
  onBack: () => void;
}

/**
 * "Forgot your password?": sends a reset link to the account's confirmed email. The reply never says whether the
 * account exists.
 *
 * @param props - Component props.
 * @param props.onBack - Callback to return to sign-in.
 * @returns Rendered React element.
 */
export function ForgotPassword({ onBack }: ForgotPasswordProps) {
  const [id, setId] = useState('');
  const [feedback, setFeedback] = useState<{ severity: 'info' | 'error'; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const reply = await api<{ message: string }>('POST', '/api/password-reset/request', {
        identifier: id,
      });
      setFeedback({ severity: 'info', text: reply.message });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} autoComplete="off">
      <Stack gap={16}>
        <Typography variant="bodyMedium" tone="muted">
          Enter your username or confirmed email. We&apos;ll email you a link to choose a new
          password.
        </Typography>
        <NativeField
          label="Username or email"
          name="username"
          autoComplete="username"
          value={id}
          onChange={(event) => setId(event.target.value)}
          required
          fullWidth
        />
        <Inline gap={12} wrap>
          <Button type="submit" variant="filled" loading={busy} disabled={busy}>
            Send reset link
          </Button>
          <Button type="button" variant="tonal" onClick={onBack}>
            Back to sign in
          </Button>
        </Inline>
        {feedback && (
          <Alert
            severity={feedback.severity}
            role={feedback.severity === 'error' ? 'alert' : 'status'}
          >
            {feedback.text}
          </Alert>
        )}
      </Stack>
    </form>
  );
}

interface FirstSetupProps {
  onDone: () => void;
}

/**
 * First start: no account exists yet. The first account becomes admin of every gate already on this server.
 *
 * @param props - Component props.
 * @param props.onDone - Callback invoked when the action completes.
 * @returns Rendered React element.
 */
export function FirstSetup({ onDone }: FirstSetupProps) {
  const [setupCode, setSetupCode] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, again);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('POST', '/api/setup', { setupCode, username, password, email });
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }
  return (
    <Container maxWidth="xs" style={AUTH_CONTAINER_STYLE}>
      <Surface level={1} pad={24}>
        <form onSubmit={submit} autoComplete="off">
          <HiddenFormSubmit disabled={busy} />
          <Stack gap={16}>
            <Typography variant="headlineSmall" as="h1">
              Create the first account
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              No account exists on this server yet. This first account becomes the admin of every
              gate already here. After that, gate admins create accounts for the people who use
              their gates.
            </Typography>
            <NativeField
              label="Setup code"
              name="setupCode"
              supportingText="Printed in the server's log when it starts"
              value={setupCode}
              onChange={(event) => setSetupCode(event.target.value)}
              required
              autoComplete="off"
              fullWidth
            />
            <NativeField
              label="Username"
              name="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
              autoComplete="username"
              fullWidth
            />
            <NativeField
              type="email"
              label="Email (optional)"
              name="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              fullWidth
            />
            <PasswordField
              label="Password"
              name="new-password"
              supportingText={`At least ${PASSWORD_MIN} characters`}
              value={password}
              onChange={setPassword}
              required
              autoComplete="new-password"
            />
            <PasswordField
              label="Password again"
              name="confirm-password"
              value={again}
              onChange={setAgain}
              required
              autoComplete="new-password"
            />
            <Button
              type="submit"
              variant="filled"
              loading={busy}
              disabled={busy}
              className="dk-btn-full"
            >
              Create account
            </Button>
            {error && (
              <Alert severity="error" role="alert">
                {error}
              </Alert>
            )}
          </Stack>
        </form>
      </Surface>
    </Container>
  );
}

interface ForcedPasswordChangeProps {
  user: string;
  onDone: () => void;
}

/**
 * After a gate admin (or the server's operator) set this account's password: the user picks their own first.
 *
 * @param props - Component props.
 * @param props.user - Local account username.
 * @param props.onDone - Callback invoked when the action completes.
 * @returns Rendered React element.
 */
export function ForcedPasswordChange({ user, onDone }: ForcedPasswordChangeProps) {
  const signOut = async () => {
    endClientSession();
    await api('DELETE', '/api/session').catch(() => {});
    onDone();
  };
  return (
    <Container maxWidth="xs" style={AUTH_CONTAINER_STYLE}>
      <Surface level={1} pad={24}>
        <Stack gap={16}>
          <Typography variant="headlineSmall" as="h1">
            Choose your password
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Signed in as <strong>{user}</strong> with a password someone else set. Choose your own
            to continue. Nobody else can see or change it.
          </Typography>
          <PasswordForm submitLabel="Save my password" onChanged={onDone} />
          <Inline>
            <Button type="button" variant="text" onClick={signOut}>
              Sign out
            </Button>
          </Inline>
        </Stack>
      </Surface>
    </Container>
  );
}
