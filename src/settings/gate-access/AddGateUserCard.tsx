import { useState } from 'react';
import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import type { GateRole, GateUser } from '../../types.ts';
import { ApiError, errorText, type GateApi } from '../../api.ts';
import { Field } from '../../panes/fields.tsx';
import { RoleSelect } from './shared.tsx';

interface AddGateUserCardProps {
  gapi: GateApi;
  emailEnabled: boolean;
  onChanged: () => void;
}

/**
 * Separate card for creating a new staff account for this gate or sharing the gate with an existing account
 * (including upgrading a resident account to staff via Share).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function AddGateUserCard({ gapi, emailEnabled, onChanged }: AddGateUserCardProps) {
  const [create, setCreate] = useState({ username: '', password: '', email: '', role: 'readonly' as GateRole });
  const [createInfo, setCreateInfo] = useState('');
  const [createError, setCreateError] = useState('');
  const [exists, setExists] = useState('');
  const [share, setShare] = useState({ username: '', role: 'readonly' as GateRole });
  const [shareInfo, setShareInfo] = useState('');
  const [shareError, setShareError] = useState('');
  const [busy, setBusy] = useState(false);

  const shareWith = async (username: string, role: GateRole, setOk: (text: string) => void, setErr: (text: string) => void) => {
    if (busy) return false;
    setBusy(true);
    setErr('');
    try {
      await gapi('POST', '/share', { username, role });
      setOk(`Shared with ${username.trim().toLowerCase()}.`);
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
      setCreateInfo(reply.invited ? `Invitation sent to ${create.email.trim()}. ${who} chooses their password with the link (valid 72 hours).`
        : `Account ${who} created. Give them the username and temporary password; they choose their own at their first sign-in.`);
      setCreate({ username: '', password: '', email: '', role: 'readonly' });
      onChanged();
    } catch (err) {
      setCreateInfo('');
      setCreateError(errorText(err));
      if (err instanceof ApiError && err.body.exists) setExists(create.username.trim().toLowerCase());
      if (err instanceof ApiError && Array.isArray(err.body.users)) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={2.5}>
      <Stack spacing={1.5}>
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>Create an account for this gate</Typography>
        <Typography variant="body2" color="text.secondary">
          {emailEnabled ? 'With an email and no password, they get an invitation link to choose their own password. Without an email, set a temporary password; they choose their own at their first sign-in.'
            : 'Set a temporary password; they choose their own at their first sign-in. (Email invitations need email set up on the server.)'}
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, gap: 2 }}>
          <Field label="Username">
            <TextField
              size="small"
              value={create.username}
              autoComplete="off"
              slotProps={{ htmlInput: { 'aria-label': 'New account username' } }}
              onChange={(event) => setCreate({ ...create, username: event.target.value })}
            />
          </Field>
          <Field label={emailEnabled ? 'Temporary password (only without an invitation)' : 'Temporary password (12+ characters)'}>
            <TextField
              size="small"
              type="password"
              value={create.password}
              autoComplete="new-password"
              slotProps={{ htmlInput: { 'aria-label': 'Temporary password' } }}
              onChange={(event) => setCreate({ ...create, password: event.target.value })}
            />
          </Field>
          <Field label={emailEnabled ? 'Email (sends an invitation)' : 'Email (optional)'}>
            <TextField
              size="small"
              type="email"
              value={create.email}
              slotProps={{ htmlInput: { 'aria-label': 'New account email' } }}
              onChange={(event) => setCreate({ ...create, email: event.target.value })}
            />
          </Field>
          <Field label="Role">
            <RoleSelect value={create.role} ariaLabel="New account role" onChange={(role) => setCreate({ ...create, role })} />
          </Field>
        </Box>
        <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button variant="contained" disabled={busy} onClick={createUser}>Create account</Button>
          {exists && (
            <Button variant="outlined" disabled={busy} onClick={async () => { if (await shareWith(exists, create.role, setCreateInfo, setCreateError)) setExists(''); }}>
              Share this gate with {exists} instead
            </Button>
          )}
          {createInfo && <Typography variant="body2" color="text.secondary">{createInfo}</Typography>}
        </Stack>
        {createError && <Alert severity="error">{createError}</Alert>}
      </Stack>

      <Stack spacing={1.5}>
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>Share with an existing account</Typography>
        <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="Username or email">
            <TextField
              size="small"
              value={share.username}
              placeholder="Username or email"
              autoComplete="off"
              slotProps={{ htmlInput: { 'aria-label': 'Username or email' } }}
              onChange={(event) => setShare({ ...share, username: event.target.value })}
            />
          </Field>
          <Field label="Role">
            <RoleSelect value={share.role} ariaLabel="Shared account role" onChange={(role) => setShare({ ...share, role })} />
          </Field>
          <Button variant="contained" disabled={busy} onClick={async () => { if (await shareWith(share.username, share.role, setShareInfo, setShareError)) setShare({ username: '', role: 'readonly' }); }}>
            Share
          </Button>
          {shareInfo && <Typography variant="body2" color="text.secondary">{shareInfo}</Typography>}
        </Stack>
        {shareError && <Alert severity="error">{shareError}</Alert>}
      </Stack>
    </Stack>
  );
}
