/**
 * @module web/ui/account/SocialSignIn
 *
 * Branded social provider icons, Resident Portal social sign-in launcher, hybrid-session hidden-staff banner,
 * and Account Settings social identity management card.
 */
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert, Box, Button, Card, CardContent, CircularProgress, Paper, Stack, TextField, Typography,
} from '@mui/material';
import AccountCircleOutlinedIcon from '@mui/icons-material/AccountCircleOutlined';
import type {
  PublicSocialProviderInfo, SocialAccountsReply, SocialIdentityInfo, SocialProviderKind,
} from '../types.ts';
import { api, errorText, type SocialHashNotice } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import type { SignedIn } from '../App.tsx';
import { Field } from '../panes/fields.tsx';

/**
 * Starts a social OAuth/OIDC flow (`/api/social/start` for login/invite, or `/api/me/social/start` for linking)
 * and redirects the browser to the provider authorization URL.
 */
export async function startSocialAuth(
  path: '/api/social/start' | '/api/me/social/start',
  body: Record<string, unknown>,
): Promise<void> {
  const { url } = await api<{ url: string }>('POST', path, body);
  const parsed = new URL(url, window.location.origin);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid social sign-in redirect URL.');
  }
  window.location.assign(parsed.href);
}

interface SocialProviderIconProps {
  kind: SocialProviderKind | null;
  size?: number;
}

/**
 * Minimal, dark-mode aware SVG brand mark for supported social providers.
 */
export function SocialProviderIcon({ kind, size = 18 }: SocialProviderIconProps) {
  if (kind === 'google') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
        <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z" />
        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.02c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.11A12 12 0 0 0 12 24Z" />
        <path fill="#FBBC05" d="M5.28 14.27a7.2 7.2 0 0 1 0-4.54V6.62H1.29a12 12 0 0 0 0 10.76l3.99-3.11Z" />
        <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.11c.95-2.85 3.6-4.98 6.72-4.98Z" />
      </svg>
    );
  }
  if (kind === 'microsoft') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
        <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
        <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
        <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
        <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
      </svg>
    );
  }
  if (kind === 'apple') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
        <path
          fill="currentColor"
          d="M16.37 12.71c.02 2.41 2.11 3.21 2.14 3.22-.02.06-.33 1.14-1.1 2.26-.66.97-1.35 1.94-2.43 1.96-1.06.02-1.4-.63-2.61-.63-1.22 0-1.6.61-2.6.65-1.04.04-1.84-1.05-2.51-2.01-1.37-1.98-2.42-5.59-1.01-8.03.7-1.21 1.95-1.98 3.31-2 1.03-.02 2 .69 2.63.69.63 0 1.81-.86 3.05-.73.52.02 1.98.21 2.91 1.58-.08.05-1.74 1.01-1.72 3.04Zm-2.01-5.65c.56-.68.93-1.62.83-2.56-.8.03-1.78.53-2.35 1.21-.51.59-.96 1.55-.84 2.47.9.07 1.81-.45 2.36-1.12Z"
        />
      </svg>
    );
  }
  if (kind === 'facebook') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
        <circle cx="12" cy="12" r="11" fill="#1877F2" />
        <path
          fill="#FFFFFF"
          d="M15.65 15.17 16.15 12h-3.04V9.94c0-.87.43-1.71 1.79-1.71h1.39V5.53s-1.26-.22-2.46-.22c-2.51 0-4.15 1.52-4.15 4.28V12H6.9v3.17h2.78v7.66c.56.09 1.13.13 1.72.13s1.16-.04 1.71-.13v-7.66h2.54Z"
        />
      </svg>
    );
  }
  if (kind === 'linkedin') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
        <rect x="1.5" y="1.5" width="21" height="21" rx="3.5" fill="#0A66C2" />
        <path
          fill="#FFFFFF"
          d="M7.08 9.64H4.42v8.55h2.66V9.64ZM5.75 5.39a1.54 1.54 0 1 0 0 3.08 1.54 1.54 0 0 0 0-3.08Zm13.84 7.72c0-2.66-1.42-3.9-3.32-3.9-1.53 0-2.21.84-2.59 1.43V9.64h-2.66c.04.76 0 8.55 0 8.55h2.66v-4.78c0-.26.02-.51.09-.69.21-.51.68-1.05 1.47-1.05 1.04 0 1.46.79 1.46 1.95v4.57h2.89v-5.08Z"
        />
      </svg>
    );
  }
  return <AccountCircleOutlinedIcon sx={{ fontSize: size, color: 'text.secondary' }} aria-hidden="true" />;
}

interface SocialProviderButtonsProps {
  providers: PublicSocialProviderInfo[];
  disabled?: boolean;
  busyProviderId?: string;
  labelPrefix?: string;
  onSelect: (provider: PublicSocialProviderInfo) => void;
}

/**
 * Stack of branded buttons for enabled Resident Portal social sign-in providers.
 */
export function SocialProviderButtons({
  providers,
  disabled = false,
  busyProviderId = '',
  labelPrefix = 'Continue with',
  onSelect,
}: SocialProviderButtonsProps) {
  if (!providers.length) return null;
  return (
    <Stack spacing={1.25}>
      {providers.map((provider) => {
        const loading = busyProviderId === provider.id;
        return (
          <Button
            key={provider.id}
            type="button"
            variant="outlined"
            color="inherit"
            fullWidth
            disabled={disabled || busyProviderId !== ''}
            startIcon={loading ? <CircularProgress size={16} color="inherit" /> : <SocialProviderIcon kind={provider.kind} />}
            onClick={() => onSelect(provider)}
            sx={{
              justifyContent: 'center',
              textTransform: 'none',
              fontWeight: 500,
              borderColor: 'divider',
            }}
          >
            {labelPrefix} {provider.name}
          </Button>
        );
      })}
    </Stack>
  );
}

interface HiddenStaffGatesBannerProps {
  onSignOut: () => void | Promise<void>;
  busy?: boolean;
}

/**
 * Subtle M3 info banner displayed whenever a hybrid user (with both resident and staff/admin gates)
 * is signed in via social login (`social_resident`), explaining why staff/admin gates are hidden.
 */
export function HiddenStaffGatesBanner({ onSignOut, busy = false }: HiddenStaffGatesBannerProps) {
  return (
    <Alert
      severity="info"
      action={
        <Button
          size="small"
          color="inherit"
          variant="outlined"
          disabled={busy}
          onClick={() => { void onSignOut(); }}
          sx={{ whiteSpace: 'nowrap' }}
        >
          Sign out
        </Button>
      }
      sx={{ alignItems: 'center' }}
    >
      Signed in with social login (Resident Portal only). Your staff/admin gates are hidden &mdash; sign out and sign in
      with your password, passkey, or staff SSO to manage gates.
    </Alert>
  );
}

interface SocialAccountsCardProps {
  session: SignedIn;
  notice?: SocialHashNotice | null;
  onClearNotice?: () => void;
}

/**
 * Account Settings card for managing linked Resident Portal social sign-in identities.
 */
export function SocialAccountsCard({ session, notice = null, onClearNotice }: SocialAccountsCardProps) {
  const [data, setData] = useState<SocialAccountsReply | null>(null);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [busyProviderId, setBusyProviderId] = useState('');
  const [unlinkingKey, setUnlinkingKey] = useState('');
  const [feedback, setFeedback] = useState<{ severity: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<SocialAccountsReply>('GET', '/api/me/social')
      .then((reply) => {
        if (!alive) return;
        setData(reply);
      }, (err) => {
        if (alive) setFeedback({ severity: 'error', text: `Could not load social sign-in settings: ${errorText(err)}` });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [session.user]);

  const showNotice = notice && notice.scope === 'link';
  if (!loading && !feedback && !showNotice && (!data || (!data.enabled && data.identities.length === 0))) {
    return null;
  }

  const identities = data?.identities ?? [];
  const linkedProviderIds = new Set(identities.map((id) => id.provider));
  const unlinkedProviders = (data?.providers ?? []).filter((p) => !linkedProviderIds.has(p.id));
  const needsPasswordForLink = Boolean(
    data?.canLink
      && session.isResidentOnly
      && session.hasPassword
      && !session.hasPasskey
      && session.authClass !== 'social_resident',
  );
  const canUnlink = !(session.authClass === 'social_resident' && session.hasHiddenStaffGates);

  const linkProvider = async (provider: PublicSocialProviderInfo) => {
    setBusyProviderId(provider.id);
    setFeedback({ severity: 'info', text: `Opening ${provider.name}…` });
    onClearNotice?.();
    try {
      const body: Record<string, unknown> = { provider: provider.id };
      if (needsPasswordForLink && password) body.password = password;
      await startSocialAuth('/api/me/social/start', body);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
      setBusyProviderId('');
    }
  };

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (unlinkedProviders.length === 1) {
      void linkProvider(unlinkedProviders[0]);
    }
  };

  const unlinkIdentity = async (identity: SocialIdentityInfo) => {
    if (!await confirm({
      title: `Unlink ${identity.providerName}${identity.email ? ` (${identity.email})` : ''}?`,
      action: 'Unlink',
      color: 'red',
      body: 'You will no longer be able to sign in to the Resident Portal with this social account.',
    })) return;
    const key = `${identity.provider}/${identity.subject}`;
    setUnlinkingKey(key);
    setFeedback(null);
    onClearNotice?.();
    try {
      const reply = await api<{ identities: SocialIdentityInfo[] }>(
        'DELETE',
        `/api/me/social/${encodeURIComponent(identity.provider)}/${encodeURIComponent(identity.subject)}`,
      );
      setData((prev) => (prev ? { ...prev, identities: reply.identities } : prev));
      setFeedback({ severity: 'success', text: `Unlinked ${identity.providerName}.` });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setUnlinkingKey('');
    }
  };

  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">Social Sign-In (Resident Portal)</Typography>
          <Typography variant="body2" color="text.secondary">
            Sign in to the Resident Portal with a linked social account. Social login never grants access to gate
            management or staff consoles.
          </Typography>
          {showNotice && (
            <Alert
              severity={notice.ok ? 'success' : 'error'}
              role={notice.ok ? 'status' : 'alert'}
              onClose={onClearNotice}
            >
              {notice.text}
            </Alert>
          )}
          {loading && !data && (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <CircularProgress size={16} />
              <Typography variant="body2" color="text.secondary">Loading linked social accounts…</Typography>
            </Stack>
          )}
          {identities.length > 0 && (
            <Stack spacing={1.25}>
              {identities.map((identity) => {
                const key = `${identity.provider}/${identity.subject}`;
                return (
                  <Paper key={key} elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }} useFlexGap>
                      <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', minWidth: 0, flex: '1 1 12rem' }}>
                        <SocialProviderIcon kind={identity.providerKind} size={20} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                            {identity.providerName}{identity.email ? ` · ${identity.email}` : ''}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                            Linked {fmtTime(identity.linkedAt)} · Last used {identity.lastUsedAt ? fmtTime(identity.lastUsedAt) : 'never'}
                          </Typography>
                        </Box>
                      </Stack>
                      {canUnlink && (
                        <Button
                          size="small"
                          color="error"
                          variant="text"
                          disabled={unlinkingKey !== '' || busyProviderId !== ''}
                          onClick={() => { void unlinkIdentity(identity); }}
                        >
                          {unlinkingKey === key ? 'Unlinking…' : 'Unlink'}
                        </Button>
                      )}
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          )}
          {data && !data.canLink && data.lockReason && (
            <Alert severity="info">{data.lockReason}</Alert>
          )}
          {data?.canLink && unlinkedProviders.length > 0 && (
            <form onSubmit={onFormSubmit} autoComplete="off">
              <Stack spacing={1.5} sx={{ maxWidth: 420 }}>
                {needsPasswordForLink && (
                  <Field label="Your current password">
                    <TextField
                      type="password"
                      size="small"
                      fullWidth
                      value={password}
                      autoComplete="current-password"
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </Field>
                )}
                <Stack direction="row" spacing={1.25} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {unlinkedProviders.map((provider) => {
                    const isBusy = busyProviderId === provider.id;
                    return (
                      <Button
                        key={provider.id}
                        type="button"
                        variant="outlined"
                        color="inherit"
                        disabled={busyProviderId !== '' || unlinkingKey !== ''}
                        startIcon={isBusy ? <CircularProgress size={16} color="inherit" /> : <SocialProviderIcon kind={provider.kind} />}
                        onClick={() => { void linkProvider(provider); }}
                        sx={{ textTransform: 'none', borderColor: 'divider' }}
                      >
                        Link {provider.name}
                      </Button>
                    );
                  })}
                </Stack>
              </Stack>
            </form>
          )}
          {feedback && (
            <Alert severity={feedback.severity} role={feedback.severity === 'error' ? 'alert' : undefined}>
              {feedback.text}
            </Alert>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
