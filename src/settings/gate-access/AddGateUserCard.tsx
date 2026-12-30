import { useState } from 'react';
import { Button, TextField } from 'material/react';
import type { GateRole, GateUser, ShareGateReply } from '../../types.ts';
import { ApiError, errorText, type GateApi } from '../../api.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import { Alert, Inline, NativeField, Stack, Typography, usePageDisabled } from '../../ui/index.ts';
import { RoleSelect } from './shared.tsx';

interface AddGateUserCardProps {
  gapi: GateApi;
  emailEnabled: boolean;
  onChanged: () => void;
}

/**
 * Separate section for creating a new staff account for this gate or sharing the gate with an existing account
 * (including upgrading a resident account to staff via Share).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function AddGateUserCard({ gapi, emailEnabled, onChanged }: AddGateUserCardProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const [create, setCreate] = useState({
    username: '',
    password: '',
    email: '',
    role: 'readonly' as GateRole,
  });
  const [createInfo, setCreateInfo] = useState('');
  const [createError, setCreateError] = useState('');
  const [exists, setExists] = useState('');
  const [share, setShare] = useState({ username: '', role: 'readonly' as GateRole });
  const [shareInfo, setShareInfo] = useState('');
  const [shareError, setShareError] = useState('');
  const [busy, setBusy] = useState(false);

  const shareWith = async (
    username: string,
    role: GateRole,
    setOk: (text: string) => void,
    setErr: (text: string) => void,
  ) => {
    if (busy) return false;
    setBusy(true);
    setErr('');
    try {
      const reply = await gapi<ShareGateReply>('POST', '/share', { username, role });
      setOk(
        reply?.invited
          ? 'Invitation sent — waiting for recipient to accept.'
          : `Shared with ${username.trim().toLowerCase()}.`,
      );
      onChanged();
      return true;
    } catch (err) {
      setOk('');
      setErr(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const createUser = async () => {
    if (busy) return;
    setBusy(true);
    setExists('');
    setCreateError('');
    try {
      const reply = await gapi<{ users: GateUser[]; invited: boolean }>('POST', '/users', create);
      const who = create.username.trim().toLowerCase();
      setCreateInfo(
        reply.invited
          ? `Invitation sent to ${create.email.trim()}. ${who} chooses their password with the link (valid 72 hours).`
          : `Account ${who} created. Give them the username and temporary password; they choose their own at their first sign-in.`,
      );
      setCreate({ username: '', password: '', email: '', role: 'readonly' });
      onChanged();
    } catch (err) {
      setCreateInfo('');
      setCreateError(errorText(err));
      if (err instanceof ApiError && err.body.exists)
        setExists(create.username.trim().toLowerCase());
      if (err instanceof ApiError && Array.isArray(err.body.users)) onChanged();
    } finally {
      setBusy(false);
    }
  };

  const disabled = busy || pageDisabled;

  return (
    <Stack gap={20}>
      <Stack gap={12}>
        <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
          Create an account for this gate
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          {emailEnabled
            ? 'With an email and no password, they get an invitation link to choose their own password. Without an email, set a temporary password; they choose their own at their first sign-in.'
            : 'Set a temporary password; they choose their own at their first sign-in. (Email invitations need email set up on the server.)'}
        </Typography>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
            gap: 16,
          }}
        >
          <Field label="Username">
            <TextField
              variant="filled"
              density={phone ? 'default' : 'compact'}
              value={create.username}
              disabled={disabled}
              autocomplete="off"
              aria-label="New account username"
              onInput={(event) => setCreate({ ...create, username: event.detail.value })}
            />
          </Field>
          <Field
            label={
              emailEnabled
                ? 'Temporary password (only without an invitation)'
                : 'Temporary password (12+ characters)'
            }
          >
            <NativeField
              type="password"
              fullWidth
              value={create.password}
              disabled={disabled}
              autoComplete="new-password"
              aria-label="Temporary password"
              onChange={(event) => setCreate({ ...create, password: event.target.value })}
            />
          </Field>
          <Field label={emailEnabled ? 'Email (sends an invitation)' : 'Email (optional)'}>
            <TextField
              variant="filled"
              density={phone ? 'default' : 'compact'}
              type="email"
              value={create.email}
              disabled={disabled}
              aria-label="New account email"
              onInput={(event) => setCreate({ ...create, email: event.detail.value })}
            />
          </Field>
          <Field label="Role">
            <RoleSelect
              value={create.role}
              ariaLabel="New account role"
              disabled={disabled}
              onChange={(role) => setCreate({ ...create, role })}
            />
          </Field>
        </div>
        <Inline gap={16} align="center" wrap>
          <Button
            variant="filled"
            disabled={disabled}
            onClick={() => {
              void createUser();
            }}
          >
            Create account
          </Button>
          {exists && (
            <Button
              variant="tonal"
              disabled={disabled}
              onClick={() => {
                void (async () => {
                  if (await shareWith(exists, create.role, setCreateInfo, setCreateError))
                    setExists('');
                })();
              }}
            >
              Share this gate with {exists} instead
            </Button>
          )}
          {createInfo && (
            <Typography variant="bodyMedium" tone="muted">
              {createInfo}
            </Typography>
          )}
        </Inline>
        {createError && <Alert severity="error">{createError}</Alert>}
      </Stack>

      <Stack gap={12}>
        <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
          Share with an existing account
        </Typography>
        <Inline gap={16} align="flex-end" wrap>
          <Field label="Username or email">
            <TextField
              variant="filled"
              density={phone ? 'default' : 'compact'}
              value={share.username}
              disabled={disabled}
              placeholder="Username or email"
              autocomplete="off"
              aria-label="Username or email"
              onInput={(event) => setShare({ ...share, username: event.detail.value })}
            />
          </Field>
          <Field label="Role">
            <RoleSelect
              value={share.role}
              ariaLabel="Shared account role"
              disabled={disabled}
              onChange={(role) => setShare({ ...share, role })}
            />
          </Field>
          <Button
            variant="filled"
            disabled={disabled}
            onClick={() => {
              void (async () => {
                if (await shareWith(share.username, share.role, setShareInfo, setShareError)) {
                  setShare({ username: '', role: 'readonly' });
                }
              })();
            }}
          >
            Share
          </Button>
          {shareInfo && (
            <Typography variant="bodyMedium" tone="muted">
              {shareInfo}
            </Typography>
          )}
        </Inline>
        {shareError && <Alert severity="error">{shareError}</Alert>}
      </Stack>
    </Stack>
  );
}
