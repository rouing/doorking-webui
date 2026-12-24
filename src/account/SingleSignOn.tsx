/**
 * @module web/ui/account/SingleSignOn
 *
 * Single sign-on: starting a provider sign-in and the account's linked sign-ins.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from 'material/react';
import type { SsoIdentityInfo } from '../types.ts';
import { api, errorText, startAuthRedirect } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import type { SignedIn } from '../App.tsx';
import { Alert, Inline, Stack, Surface, Typography } from '../ui/index.ts';
import { HiddenFormSubmit, PasswordField } from './passwords.tsx';

/**
 * Starts a single sign-on: asks the server for the provider's address (path: /api/sso/start, or /api/me/sso/start to
 * link), then opens it. The provider sends the browser back to the app.
 *
 * @param path - /api/sso/start, or /api/me/sso/start to link.
 * @param body - Parsed JSON request body.
 */
export async function startSso(path: string, body: Record<string, unknown>): Promise<void> {
  return startAuthRedirect(path, body, 'Invalid single sign-on redirect URL.');
}

interface SingleSignOnProps {
  session: SignedIn;
}

/**
 * The account's single sign-on: linked provider accounts (unlink) and Link buttons (the current password first, when the
 * account has one; the provider then sends the browser back here).
 *
 * @param props - Component props.
 * @param props.session - Authenticated user or API-key session.
 * @returns Rendered React element.
 */
export function SingleSignOn({ session }: SingleSignOnProps) {
  const [list, setList] = useState<SsoIdentityInfo[]>([]);
  const [password, setPassword] = useState('');
  const [unlinkingKey, setUnlinkingKey] = useState('');
  const [feedback, setFeedback] = useState<{
    severity: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    void api<{ identities: SsoIdentityInfo[] }>('GET', '/api/me/sso').then(
      (reply) => setList(reply.identities),
      (err) => setFeedback({ severity: 'error', text: errorText(err) }),
    );
  }, []);

  if (!session.sso.length && !list.length) return null;

  const linkTo = (provider: string) => {
    setFeedback({ severity: 'info', text: 'Opening the sign-in page…' });
    void startSso('/api/me/sso/start', { provider, password }).catch((err) =>
      setFeedback({ severity: 'error', text: errorText(err) }),
    );
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const soleProvider = session.sso.length === 1 ? session.sso[0] : undefined;
    if (soleProvider) linkTo(soleProvider.id);
  };

  const unlink = async (identity: SsoIdentityInfo) => {
    if (
      !(await confirm({
        title: `Unlink ${identity.providerName}${identity.email ? ` (${identity.email})` : ''}?`,
        action: 'Unlink',
        color: 'red',
        body: 'It will no longer sign you in to this account.',
      }))
    )
      return;
    const key = `${identity.provider}/${identity.subject}`;
    setUnlinkingKey(key);
    try {
      const reply = await api<{ identities: SsoIdentityInfo[] }>(
        'DELETE',
        `/api/me/sso/${encodeURIComponent(identity.provider)}/${encodeURIComponent(identity.subject)}`,
      );
      setList(reply.identities);
      setFeedback({ severity: 'success', text: `Unlinked ${identity.providerName}.` });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setUnlinkingKey('');
    }
  };

  return (
    <Surface level={1} pad={20}>
      {dialog}
      <Stack gap={16}>
        <Typography variant="titleLarge" as="h2">
          Single sign-on
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Sign in with your work account instead of a password. Link it here once; then use its
          button on the sign-in page.
        </Typography>
        {list.length > 0 && (
          <Stack gap={10}>
            {list.map((identity) => {
              const key = `${identity.provider}/${identity.subject}`;
              return (
                <Surface key={key} level={2} pad={12} radius="md">
                  <Inline gap={12} align="center" justify="space-between" wrap>
                    <div style={{ minWidth: 0, flex: '1 1 12rem' }}>
                      <Typography variant="titleSmall">
                        {identity.providerName}
                        {identity.email ? ` · ${identity.email}` : ''}
                      </Typography>
                      <Typography variant="bodySmall" tone="muted">
                        Linked {fmtTime(identity.linkedAt)} · Last used{' '}
                        {identity.lastUsedAt ? fmtTime(identity.lastUsedAt) : 'never'}
                      </Typography>
                    </div>
                    <Button
                      size="xs"
                      variant="text"
                      className="dk-tone-error"
                      loading={unlinkingKey === key}
                      disabled={unlinkingKey !== ''}
                      onClick={() => {
                        void unlink(identity);
                      }}
                    >
                      Unlink
                    </Button>
                  </Inline>
                </Surface>
              );
            })}
          </Stack>
        )}
        {session.sso.length > 0 && (
          <form onSubmit={onSubmit} autoComplete="off">
            <HiddenFormSubmit disabled={unlinkingKey !== ''} />
            <Inline gap={12} align="flex-end" wrap>
              {session.hasPassword && (
                <div style={{ width: '16rem', maxWidth: '100%' }}>
                  <PasswordField
                    label="Your current password"
                    value={password}
                    autoComplete="current-password"
                    onChange={setPassword}
                  />
                </div>
              )}
              {session.sso.map((provider) => (
                <Button
                  key={provider.id}
                  type="button"
                  variant="tonal"
                  onClick={() => linkTo(provider.id)}
                >
                  Link {provider.name}
                </Button>
              ))}
            </Inline>
          </form>
        )}
        {feedback && (
          <Alert
            severity={feedback.severity}
            role={feedback.severity === 'error' ? 'alert' : 'status'}
          >
            {feedback.text}
          </Alert>
        )}
      </Stack>
    </Surface>
  );
}
