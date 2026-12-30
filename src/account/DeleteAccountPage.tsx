/**
 * @module web/ui/account/DeleteAccountPage
 *
 * Shared account-deletion section (`R-7=B`) and public `/delete-account` page required by Google Play Console.
 */
import { useState } from 'react';
import { Button } from 'material/react';
import { ApiError, deleteMe, errorText } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { endClientSession } from '../lib/session-teardown.ts';
import type { SessionReply } from '../types.ts';
import { Alert, Container, Inline, Stack, Surface, Typography } from '../ui/index.ts';
import { AUTH_CONTAINER_STYLE } from './SignInPages.tsx';

export function isDeleteAccountPath(pathname: string): boolean {
  return pathname === '/delete-account' || pathname === '/delete-account/';
}

function clearClientSessionStorage(): void {
  try {
    sessionStorage.clear();
  } catch {
    /* storage blocked */
  }
}

function formatDeleteAccountError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'REAUTH_REQUIRED' && err.reauthProvider) {
      return 'For your security, sign out and sign back in with your SSO or social provider, then try deleting your account again.';
    }
    if (err.code === 'LAST_GATE_ADMIN') {
      return 'You are the last admin for one or more gates. Promote another admin on those gates first, then try deleting your account again.';
    }
    if (err.code === 'LAST_SERVER_ADMIN') {
      return 'You are the last server admin. Grant server admin access to another account first, then try deleting your account again.';
    }
    if (err.code === 'ACCOUNT_ACCESS_CHANGED') {
      return 'Your gate access changed while deleting your account. Reload and try again.';
    }
  }
  return errorText(err);
}

interface DeleteAccountSectionProps {
  onDeleted: () => void;
}

/**
 * Confirmed permanent account-deletion card shared by `UserSettings` and `DeleteAccountPage`.
 */
export function DeleteAccountSection({ onDeleted }: DeleteAccountSectionProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();

  const handleDelete = async () => {
    if (busy) return;
    const ok = await confirm({
      title: 'Delete your account permanently?',
      action: 'Delete account',
      color: 'red',
      body: 'Your account, sign-in methods, passkeys, sessions, and resident portal link will be permanently removed. This cannot be undone.',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const reply = await deleteMe();
      if (reply.deleted) {
        endClientSession();
        clearClientSessionStorage();
        onDeleted();
      }
    } catch (err) {
      setError(formatDeleteAccountError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Surface level={1} pad={20}>
      {dialog}
      <Stack gap={12}>
        <Typography variant="titleLarge" as="h2">
          Delete account
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Permanently deletes your DoorKing user account, passkeys, active sessions, linked sign-in
          providers, and resident portal access. If you are the last admin for a gate or the server,
          assign another admin first.
        </Typography>
        {error && (
          <Alert severity="error" role="alert">
            {error}
          </Alert>
        )}
        <Inline>
          <Button
            variant="tonal"
            className="dk-tone-error"
            loading={busy}
            disabled={busy}
            onClick={() => {
              void handleDelete();
            }}
          >
            Delete account
          </Button>
        </Inline>
      </Stack>
    </Surface>
  );
}

interface DeleteAccountPageProps {
  session: SessionReply | null;
  onDeleted: () => void;
  onSignIn: () => void;
  onBack: () => void;
}

/**
 * Public `/delete-account` page with deletion instructions and direct sign-in/delete flow (`R-7=B`).
 */
export function DeleteAccountPage({
  session,
  onDeleted,
  onSignIn,
  onBack,
}: DeleteAccountPageProps) {
  const loggedIn = Boolean(session?.loggedIn);
  return (
    <Container maxWidth="sm" style={AUTH_CONTAINER_STYLE}>
      <Stack gap={16}>
        <Surface level={1} pad={24}>
          <Stack gap={12}>
            <Typography variant="headlineSmall" as="h1">
              Delete your DoorKing account
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              You can permanently delete your DoorKing account and associated sign-in data here or
              from <strong>User Settings → Delete account</strong> inside the web or mobile app.
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              Deleting your account immediately removes your credentials, passkeys, active sessions,
              linked social/SSO accounts, notification tokens, and resident portal access. Gate
              transaction history belonging to a gate operator is retained for site audit purposes.
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              You may be asked to confirm with a passkey or sign in again with your social/SSO
              provider before deletion proceeds. Accounts that are the sole admin of a gate or
              server must transfer admin access first.
            </Typography>
            {!loggedIn && (
              <Inline gap={12} wrap>
                <Button variant="filled" onClick={onSignIn}>
                  Sign in to delete your account
                </Button>
              </Inline>
            )}
          </Stack>
        </Surface>
        {loggedIn && <DeleteAccountSection onDeleted={onDeleted} />}
        {loggedIn && (
          <Inline>
            <Button variant="text" onClick={onBack}>
              Back to Gate Manager
            </Button>
          </Inline>
        )}
      </Stack>
    </Container>
  );
}
