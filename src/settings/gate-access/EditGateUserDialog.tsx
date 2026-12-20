import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import type { GateRole, GateSsoProvider, GateUser, SsoMode } from '../../types.ts';
import { errorText, type GateApi } from '../../api.ts';
import { useBackLayer } from '../../back.ts';
import { fmtDate, fmtIntlPhone, fmtTime, roleColor, roleLabel } from '../../format.ts';
import { buildUserSsoPatch, ssoModeBadgeLabel } from '../../lib/sso.ts';
import { Choice, Field } from '../../panes/fields.tsx';
import { useConfirm } from '../../Confirm.tsx';
import { mfaCounts, SIMPLE_EMAIL_RE, SSO_MODE_OPTIONS } from './shared.tsx';

interface EditGateUserDialogProps {
  user: GateUser | null;
  me: string;
  emailEnabled: boolean;
  ssoProviders: GateSsoProvider[];
  gapi: GateApi;
  onClose: () => void;
  onUsersUpdated: (users: GateUser[]) => void;
  onRemoved: (user: GateUser, reply: { users: GateUser[]; portalDeactivated?: boolean; userDeleted?: boolean }) => void;
  onReload?: () => Promise<void> | void;
  onSessionChange: () => void;
}

/**
 * Admin-only Edit User dialog for staff and resident portal users. Supports editing role (or upgrading a resident
 * to staff), email, phone, and staff SSO assignment, plus security actions (force password reset, delete MFA,
 * resend invite) and removing gate/portal access. Username is read-only.
 */
export function EditGateUserDialog({
  user, me, emailEnabled, ssoProviders, gapi, onClose, onUsersUpdated, onRemoved, onReload, onSessionChange,
}: EditGateUserDialogProps) {
  const [role, setRole] = useState<GateRole>('readonly');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [ssoMode, setSsoMode] = useState<SsoMode>('off');
  const [ssoProviderId, setSsoProviderId] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [warning, setWarning] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();

  const username = user?.username ?? '';
  const userRole = user?.role ?? 'readonly';
  const userEmail = user?.email ?? '';
  const userPendingEmail = user?.pendingEmail ?? '';
  const userPhone = user?.phone ?? '';
  const userSsoMode: SsoMode = userRole === 'resident' ? 'off' : (user?.ssoMode ?? 'off');
  const userSsoProviderId = userRole === 'resident' ? '' : (user?.ssoProviderId ?? '');

  useEffect(() => {
    setTempPassword('');
    setFeedback('');
    setWarning('');
    setError('');
  }, [username]);

  useEffect(() => {
    if (!username) return;
    setRole(userRole);
    setEmail(userPendingEmail || userEmail);
    setPhone(fmtIntlPhone(userPhone));
    setSsoMode(userSsoMode);
    setSsoProviderId(userSsoProviderId);
  }, [username, userRole, userEmail, userPendingEmail, userPhone, userSsoMode, userSsoProviderId]);

  useBackLayer(user !== null, () => { if (!busy) onClose(); });

  const initialEmail = (userPendingEmail || userEmail).trim();
  const initialPhone = fmtIntlPhone(userPhone).trim();
  const trimmedEmail = email.trim();
  const trimmedPhone = phone.trim();

  const hasPortalUnits = Boolean(user?.portalUnits && user.portalUnits.length > 0);
  const enabledSsoProviders = ssoProviders.filter((p) => p.enabled);
  const showSsoControls = ssoProviders.length > 0 && role !== 'resident';
  const ssoProviderOptions: (readonly [string, string])[] = enabledSsoProviders.map((p) => [p.id, p.name] as const);
  if (ssoProviderId && !ssoProviderOptions.some(([id]) => id === ssoProviderId)) {
    const matched = ssoProviders.find((p) => p.id === ssoProviderId);
    if (matched) ssoProviderOptions.push([matched.id, `${matched.name} (disabled)`]);
  }
  const emailInvalid = trimmedEmail !== '' && !SIMPLE_EMAIL_RE.test(trimmedEmail);
  const ssoInvalid = showSsoControls && ssoMode !== 'off' && !ssoProviderId;
  const patchBody: {
    role?: GateRole;
    email?: string;
    phone?: string;
    ssoMode?: SsoMode;
    ssoProviderId?: string | null;
  } = {};
  if (user) {
    if (role !== user.role && (role !== 'resident' || hasPortalUnits)) patchBody.role = role;
    if (trimmedEmail !== initialEmail) patchBody.email = trimmedEmail;
    if (trimmedPhone !== initialPhone) patchBody.phone = trimmedPhone;
    const ssoPatch = buildUserSsoPatch(user, role, ssoMode, ssoProviderId, ssoProviders.length > 0);
    if (ssoPatch.ssoMode !== undefined) patchBody.ssoMode = ssoPatch.ssoMode;
    if (ssoPatch.ssoProviderId !== undefined) patchBody.ssoProviderId = ssoPatch.ssoProviderId;
  }
  const hasChanges = Object.keys(patchBody).length > 0;

  const triggerReload = async () => {
    try { await Promise.resolve(onReload?.()); }
    catch { /* ignore secondary reload errors after a successful mutation */ }
  };

  const saveChanges = async () => {
    if (!user || busy || !hasChanges) return;
    if (emailInvalid) {
      setError('Enter a valid email address.');
      return;
    }
    if (ssoInvalid) {
      setError('Select an enabled SSO provider.');
      return;
    }
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; warning?: string }>(
        'PUT',
        `/users/${encodeURIComponent(user.username)}`,
        patchBody,
      );
      onUsersUpdated(reply.users);
      if (user.username === me) onSessionChange();
      await triggerReload();
      setFeedback('Changes saved.');
      if (reply.warning) setWarning(reply.warning);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const forcePasswordReset = async () => {
    if (!user || busy) return;
    const password = tempPassword.trim();
    const ok = await confirm({
      title: `Force password reset for ${user.username}?`,
      action: 'Force password reset',
      color: 'red',
      body: password
        ? 'This sets the temporary password, signs out active sessions, and requires them to choose a new password at their next sign-in.'
        : `This signs out active sessions and requires a password reset at their next sign-in${emailEnabled ? ' (and emails a reset link if an email address is configured)' : ''}.`,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; resetEmailSent: boolean; sessionsRevoked: number; warning?: string }>(
        'POST',
        `/users/${encodeURIComponent(user.username)}/force-password-reset`,
        password ? { password } : {},
      );
      onUsersUpdated(reply.users);
      setTempPassword('');
      if (user.username === me) onSessionChange();
      const parts = [
        password
          ? 'Temporary password set; password reset required on next sign-in.'
          : 'Password reset required on next sign-in.',
      ];
      if (reply.resetEmailSent) parts.push('Reset link emailed.');
      if (reply.sessionsRevoked > 0) {
        parts.push(`${reply.sessionsRevoked} active session${reply.sessionsRevoked === 1 ? '' : 's'} revoked.`);
      }
      setFeedback(parts.join(' '));
      if (reply.warning) setWarning(reply.warning);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteMfa = async () => {
    if (!user || busy) return;
    const mfa = mfaCounts(user);
    if (mfa.total === 0) return;
    const ok = await confirm({
      title: `Delete all MFA keys for ${user.username}?`,
      action: 'Delete MFA',
      color: 'red',
      body: `This permanently removes ${mfa.detail} from ${user.username}'s account. They will need to enroll passkeys or biometric keys again.`,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; passkeysRemoved: number; biometricKeysRemoved: number }>(
        'DELETE',
        `/users/${encodeURIComponent(user.username)}/mfa`,
      );
      onUsersUpdated(reply.users);
      if (user.username === me) onSessionChange();
      setFeedback(
        `Removed ${reply.passkeysRemoved} passkey${reply.passkeysRemoved === 1 ? '' : 's'} and `
        + `${reply.biometricKeysRemoved} biometric key${reply.biometricKeysRemoved === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resendInvite = async () => {
    if (!user || busy) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[] }>(
        'POST',
        `/users/${encodeURIComponent(user.username)}/invite`,
        {},
      );
      onUsersUpdated(reply.users);
      setFeedback(`Invitation sent again to ${user.pendingEmail || user.email || user.username}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const removeUser = async () => {
    if (!user || busy || user.username === me) return;
    const isPortalUser = user.role === 'resident' || Boolean(user.portalUnits && user.portalUnits.length > 0);
    const ok = await confirm({
      title: isPortalUser ? `Remove portal user ${user.username}?` : `Remove ${user.username} from this gate?`,
      action: isPortalUser ? 'Remove portal user' : 'Remove user',
      color: 'red',
      body: isPortalUser
        ? 'This disables resident portal access for their unit(s) and removes the portal user account. The resident directory entry will not be deleted.'
        : 'They will no longer see this gate. Their account stays (it may have other gates).',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; portalDeactivated?: boolean; userDeleted?: boolean }>(
        'DELETE',
        `/users/${encodeURIComponent(user.username)}`,
      );
      onRemoved(user, reply);
      await triggerReload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const mfa = user ? mfaCounts(user) : null;
  const isPortalUser = Boolean(user && (user.role === 'resident' || hasPortalUnits));
  const roleOptions: readonly [string, string][] = (user?.role === 'resident' || hasPortalUnits)
    ? [['resident', 'Resident (Portal)'], ['readonly', 'Read only'], ['editor', 'Editor'], ['admin', 'Admin']]
    : [['readonly', 'Read only'], ['editor', 'Editor'], ['admin', 'Admin']];

  return (
    <>
      {dialog}
      <Dialog
        open={user !== null}
        onClose={() => { if (!busy) onClose(); }}
        maxWidth="sm"
        fullWidth
      >
        {user && mfa && (
          <>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, pb: 1 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0, flexWrap: 'wrap' }}>
                <Typography variant="h6" component="span" sx={{ fontWeight: 600 }}>
                  {user.username}
                </Typography>
                {user.username === me && <Chip size="small" label="you" />}
              </Stack>
              <IconButton size="small" aria-label="Close" disabled={busy} onClick={onClose}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2.5}>
                <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Chip
                    size="small"
                    color={roleColor(user.role)}
                    label={user.role === 'resident' ? 'Resident (Portal)' : roleLabel(user.role)}
                  />
                  {user.invited && <Chip size="small" label="Invited" color="warning" />}
                  {user.ssoProviders && user.ssoProviders.length > 0 && (
                    <Tooltip title={`Linked SSO: ${user.ssoProviders.join(', ')}`}>
                      <Chip size="small" label="SSO" color="primary" />
                    </Tooltip>
                  )}
                  {ssoProviders.length > 0 && user.role !== 'resident' && ssoModeBadgeLabel(user.ssoMode) && (
                    <Chip
                      size="small"
                      color="primary"
                      variant={user.ssoMode === 'required' ? 'filled' : 'outlined'}
                      label={ssoModeBadgeLabel(user.ssoMode)}
                    />
                  )}
                  <Chip
                    size="small"
                    color={mfa.total > 0 ? 'info' : 'default'}
                    label={`MFA: ${mfa.summary}`}
                  />
                  <Tooltip title={user.lastSignIn ? fmtTime(user.lastSignIn) : 'Has never signed in'}>
                    <Chip
                      size="small"
                      label={`Last sign-in: ${user.lastSignIn ? fmtDate(user.lastSignIn) : 'Never'}`}
                    />
                  </Tooltip>
                  {user.portalUnits && user.portalUnits.length > 0 && (
                    <Chip
                      size="small"
                      color="success"
                      variant="outlined"
                      label={`Portal units: ${user.portalUnits.join(', ')}`}
                    />
                  )}
                </Stack>

                <Stack spacing={1.5}>
                  <Field label="Role">
                    <Choice
                      value={role}
                      ariaLabel={`Role for ${user.username}`}
                      disabled={busy}
                      onChange={(next) => {
                        const nextRole = next as GateRole;
                        setRole(nextRole);
                        if (nextRole === 'resident') {
                          setSsoMode('off');
                          setSsoProviderId('');
                        }
                      }}
                      options={roleOptions}
                    />
                    {hasPortalUnits && (
                      <Typography variant="caption" color="text.secondary">
                        Changing this user&apos;s role preserves their Resident Portal login and unit binding.
                      </Typography>
                    )}
                    {!hasPortalUnits && user.role === 'resident' && role !== 'resident' && (
                      <Typography variant="caption" color="text.secondary">
                        Upgrading grants staff access to this gate.
                      </Typography>
                    )}
                  </Field>

                  <Field label="Email">
                    <TextField
                      size="small"
                      type="email"
                      fullWidth
                      value={email}
                      disabled={busy}
                      error={emailInvalid}
                      helperText={
                        emailInvalid
                          ? 'Enter a valid email address.'
                          : user.email && user.pendingEmail && user.pendingEmail !== user.email
                            ? `Confirmed: ${user.email} · Pending: ${user.pendingEmail}`
                            : !user.email && user.pendingEmail
                              ? 'Unconfirmed email address'
                              : undefined
                      }
                      placeholder="name@example.com"
                      slotProps={{ htmlInput: { 'aria-label': 'Email address' } }}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </Field>

                  <Field label="Phone number">
                    <TextField
                      size="small"
                      type="tel"
                      fullWidth
                      value={phone}
                      disabled={busy}
                      placeholder="(214) 555-0100 or +44 20 7946 0958"
                      slotProps={{ htmlInput: { inputMode: 'tel', 'aria-label': 'Phone number' } }}
                      onChange={(event) => setPhone(event.target.value)}
                    />
                  </Field>

                  {showSsoControls && (
                    <>
                      <Field label="Single Sign-On">
                        <Choice
                          value={ssoMode}
                          ariaLabel={`Single Sign-On mode for ${user.username}`}
                          disabled={busy}
                          options={SSO_MODE_OPTIONS}
                          onChange={(next) => {
                            const nextMode = next as SsoMode;
                            setSsoMode(nextMode);
                            if (nextMode === 'off') {
                              setSsoProviderId('');
                            } else if (!ssoProviderId && enabledSsoProviders.length > 0) {
                              setSsoProviderId(enabledSsoProviders[0].id);
                            }
                          }}
                        />
                        {ssoMode === 'required' && (
                          <Typography variant="caption" color="text.secondary">
                            Password sign-in will be disabled for this account on this gate (SSO or passkey required).
                          </Typography>
                        )}
                      </Field>

                      {ssoMode !== 'off' && (
                        <Field label="SSO provider">
                          {ssoProviderOptions.length > 0 ? (
                            <Choice
                              value={ssoProviderId}
                              ariaLabel={`SSO provider for ${user.username}`}
                              disabled={busy}
                              options={ssoProviderId ? ssoProviderOptions : [['', 'Select a provider…'], ...ssoProviderOptions]}
                              onChange={(next) => setSsoProviderId(next)}
                            />
                          ) : (
                            <Typography variant="caption" color="error">
                              Enable a gate SSO provider in Single Sign-On settings first.
                            </Typography>
                          )}
                        </Field>
                      )}
                    </>
                  )}

                  <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button
                      variant="contained"
                      disabled={busy || !hasChanges || emailInvalid || ssoInvalid}
                      onClick={saveChanges}
                    >
                      Save changes
                    </Button>
                  </Stack>
                </Stack>

                {feedback && <Alert severity="success">{feedback}</Alert>}
                {warning && <Alert severity="warning">{warning}</Alert>}
                {error && <Alert severity="error">{error}</Alert>}

                <Divider />

                <Paper elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
                  <Stack spacing={1.5}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Account security</Typography>
                    <Field label="Temporary password (optional)">
                      <TextField
                        size="small"
                        type="password"
                        fullWidth
                        autoComplete="new-password"
                        placeholder="Leave blank to require reset on next sign-in"
                        value={tempPassword}
                        disabled={busy}
                        slotProps={{ htmlInput: { 'aria-label': 'Temporary password' } }}
                        onChange={(event) => setTempPassword(event.target.value)}
                      />
                    </Field>
                    <Typography variant="caption" color="text.secondary">
                      Leave blank to require a reset on next sign-in{emailEnabled ? ' and email a reset link if an email address is configured' : ''}.
                    </Typography>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Button
                        size="small"
                        variant="outlined"
                        color="warning"
                        disabled={busy}
                        onClick={forcePasswordReset}
                      >
                        Force password reset
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        disabled={busy || mfa.total === 0}
                        onClick={deleteMfa}
                      >
                        {mfa.total === 0
                          ? 'Delete MFA (0 keys)'
                          : `Delete MFA (${mfa.passkeys} passkey${mfa.passkeys === 1 ? '' : 's'}, ${mfa.biometric} biometric)`}
                      </Button>
                      {user.invited && emailEnabled && (
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={busy}
                          onClick={resendInvite}
                        >
                          Resend invite email
                        </Button>
                      )}
                    </Stack>
                  </Stack>
                </Paper>

                {user.username !== me && (
                  <Paper
                    elevation={0}
                    sx={(theme) => ({
                      p: 2,
                      borderRadius: 2,
                      bgcolor: alpha(theme.palette.error.main, 0.08),
                    })}
                  >
                    <Stack spacing={1}>
                      <Typography variant="subtitle2" color="error" sx={{ fontWeight: 600 }}>
                        {isPortalUser ? 'Remove portal user' : 'Remove user'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {isPortalUser
                          ? 'Disables resident portal access for their unit(s) and removes the portal user account. The resident directory entry is kept.'
                          : 'Removes this user\'s access to this gate. Their account stays if they have access to other gates.'}
                      </Typography>
                      <Box>
                        <Button
                          size="small"
                          variant="contained"
                          color="error"
                          disabled={busy}
                          onClick={removeUser}
                        >
                          {isPortalUser ? 'Remove portal user' : 'Remove user'}
                        </Button>
                      </Box>
                    </Stack>
                  </Paper>
                )}
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              <Button color="inherit" disabled={busy} onClick={onClose}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </>
  );
}
