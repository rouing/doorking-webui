/**
 * @module web/ui/settings/GateEmailCard
 *
 * Admin-only System Settings card for configuring per-gate outbound email delivery
 * (platform default sender or custom BYO SMTP), testing delivery, and resetting to default.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import type {
  GateEmailMode,
  GateEmailSettingsInfo,
  GateEmailTestResult,
  GateInfo,
  GateSmtpSecurity,
} from '../types.ts';
import { ApiError, errorText, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { Field } from '../panes/fields.tsx';

const STANDARD_SMTP_PORTS = [587, 465, 2525, 25] as const;
const DEFAULT_SMTP_PORT = 587;
const DEFAULT_SMTP_SECURITY: GateSmtpSecurity = 'starttls';
const MAX_DISPLAY_NAME = 100;
const MAX_EMAIL_LEN = 254;
const MAX_HOST_LEN = 253;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i;
const IPV4_OCTET_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_GROUP_RE = /^[0-9a-f]{1,4}$/i;

const SECURITY_OPTIONS: readonly { value: GateSmtpSecurity; label: string }[] = [
  { value: 'starttls', label: 'STARTTLS (Required)' },
  { value: 'smtps', label: 'SSL / TLS (SMTPS)' },
  { value: 'auto', label: 'Auto (Opportunistic TLS)' },
];

interface GateEmailUpdateBody {
  mode: GateEmailMode;
  fromName: string;
  replyTo: string;
  smtp?: {
    host: string;
    port: number;
    security: GateSmtpSecurity;
    username: string;
    password?: string;
    fromAddress: string;
  };
}

export interface GateEmailCardProps {
  gapi: GateApi;
  gate: GateInfo;
  siteName: string;
  onChanged?: () => Promise<void> | void;
}

function sanitizeMessage(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > 300 ? `${cleaned.slice(0, 297)}…` : cleaned;
}

function actionErrorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 403 && err.body.stepUp === true) {
    const serverMsg = typeof err.body.error === 'string' ? err.body.error.trim() : '';
    return sanitizeMessage(serverMsg, 'Passkey confirmation is required to complete this action.');
  }
  return sanitizeMessage(errorText(err), fallback);
}

function formatTestedDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffMs = Date.now() - ts;
  if (diffMs >= 0 && diffMs < 60_000) return 'just now';
  if (diffMs >= 60_000 && diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  if (diffMs >= 86_400_000 && diffMs < 7 * 86_400_000) return `${Math.floor(diffMs / 86_400_000)}d ago`;
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

function validateOptionalEmail(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_EMAIL_LEN || /[\r\n]/.test(trimmed) || !EMAIL_RE.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  return '';
}

function validateRequiredEmail(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'From email address is required.';
  if (trimmed.length > MAX_EMAIL_LEN || /[\r\n]/.test(trimmed) || !EMAIL_RE.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  return '';
}

function isValidIpv4Literal(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => IPV4_OCTET_RE.test(part));
}

function isValidIpv6Literal(value: string): boolean {
  if (!value || value.length > 45 || !value.includes(':')) return false;
  const doubleColonParts = value.split('::');
  if (doubleColonParts.length > 2) return false;

  const hasCompression = doubleColonParts.length === 2;
  const leftGroups = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
  const rightGroups = hasCompression && doubleColonParts[1] ? doubleColonParts[1].split(':') : [];

  if (leftGroups.some((g) => g.length === 0) || rightGroups.some((g) => g.length === 0)) {
    return false;
  }

  const countGroups = (groups: string[], allowIpv4Tail: boolean): number | null => {
    let count = 0;
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      if (allowIpv4Tail && i === groups.length - 1 && group.includes('.')) {
        if (!isValidIpv4Literal(group)) return null;
        count += 2;
      } else if (IPV6_GROUP_RE.test(group)) {
        count += 1;
      } else {
        return null;
      }
    }
    return count;
  };

  if (!hasCompression) {
    return countGroups(leftGroups, true) === 8;
  }

  const leftCount = countGroups(leftGroups, false);
  const rightCount = countGroups(rightGroups, true);
  if (leftCount === null || rightCount === null) return false;
  return leftCount + rightCount < 8;
}

function validateSmtpHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'SMTP host is required.';
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    || trimmed.includes('/')
    || /\s/.test(trimmed)
  ) {
    return 'Enter a hostname or IP address without protocol, port, or path (for example smtp.gmail.com).';
  }
  if (trimmed.startsWith('[') || trimmed.endsWith(']')) {
    if (trimmed.includes(']:')) {
      return 'Enter a hostname or IP address without protocol, port, or path (for example smtp.gmail.com).';
    }
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']') || !isValidIpv6Literal(trimmed.slice(1, -1))) {
      return 'Enter a valid SMTP hostname or IPv6 address.';
    }
    return '';
  }
  if (trimmed.includes(':')) {
    if (isValidIpv6Literal(trimmed)) return '';
    if (trimmed.indexOf(':') === trimmed.lastIndexOf(':')) {
      return 'Enter a hostname or IP address without protocol, port, or path (for example smtp.gmail.com).';
    }
    return 'Enter a valid SMTP hostname or IPv6 address.';
  }
  if (trimmed.length > MAX_HOST_LEN || trimmed.includes('..') || !HOSTNAME_RE.test(trimmed)) {
    return 'Enter a valid SMTP hostname.';
  }
  return '';
}

/**
 * Per-gate Outbound Email configuration card (admin-only, under System Settings > Email & Gate Alerts).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function GateEmailCard({ gapi, gate, siteName, onChanged }: GateEmailCardProps) {
  const [saved, setSaved] = useState<GateEmailSettingsInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Editable draft fields
  const [mode, setMode] = useState<GateEmailMode>('default');
  const [fromName, setFromName] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState<number>(DEFAULT_SMTP_PORT);
  const [security, setSecurity] = useState<GateSmtpSecurity>(DEFAULT_SMTP_SECURITY);
  const [fromAddress, setFromAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Interaction & feedback state
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [testFeedback, setTestFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);

  const reqId = useRef(0);
  const [dialog, confirm] = useConfirm();

  const applyServerState = useCallback((info: GateEmailSettingsInfo) => {
    setSaved(info);
    setMode(info.mode);
    setFromName(info.fromName ?? '');
    setReplyTo(info.replyTo ?? '');
    setHost(info.smtp?.host ?? '');
    setPort(info.smtp?.port ?? DEFAULT_SMTP_PORT);
    setSecurity(info.smtp?.security ?? DEFAULT_SMTP_SECURITY);
    setFromAddress(info.smtp?.fromAddress ?? '');
    setUsername(info.smtp?.username ?? '');
    setPassword('');
    setShowPassword(false);
    setSubmitted(false);
  }, []);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setLoadError('');
    try {
      const info = await gapi<GateEmailSettingsInfo>('GET', '/email');
      if (reqId.current !== id) return;
      applyServerState(info);
    } catch (err) {
      if (reqId.current === id) setLoadError(sanitizeMessage(errorText(err), 'Could not load outbound email settings.'));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi, applyServerState]);

  useEffect(() => {
    reqId.current++;
    setSaved(null);
    setFeedback(null);
    setTestFeedback(null);
    setSubmitted(false);
    setShowPassword(false);
    void load();
    return () => { reqId.current++; };
  }, [gapi, gate.phoneNumber, load]);

  const displayNamePlaceholder = siteName.trim() || gate.siteName.trim() || 'DoorKing Gate Manager';
  const busy = saving || testing || resetting;

  const isDirty = (() => {
    if (!saved) return false;
    if (mode !== saved.mode) return true;
    if (fromName.trim() !== (saved.fromName ?? '').trim()) return true;
    if (replyTo.trim() !== (saved.replyTo ?? '').trim()) return true;
    if (mode === 'smtp') {
      if (!saved.smtp) return true;
      if (host.trim().toLowerCase() !== saved.smtp.host.trim().toLowerCase()) return true;
      if (port !== saved.smtp.port) return true;
      if (security !== saved.smtp.security) return true;
      if (fromAddress.trim() !== saved.smtp.fromAddress.trim()) return true;
      if (username.trim() !== saved.smtp.username.trim()) return true;
      if (password.length > 0) return true;
    }
    return false;
  })();

  const hasSavedCustomSettings = Boolean(
    saved && (saved.mode === 'smtp' || Boolean(saved.fromName) || Boolean(saved.replyTo)),
  );

  const savedSmtp = saved?.smtp ?? null;
  const savedHost = (savedSmtp?.host ?? '').trim().toLowerCase();
  const savedUsername = (savedSmtp?.username ?? '').trim();
  const currentHost = host.trim().toLowerCase();
  const currentUsername = username.trim();
  const hasSavedPassword = Boolean(savedSmtp?.hasPassword);
  const credentialsIdentityChanged = savedSmtp !== null && (
    currentHost !== savedHost
    || port !== savedSmtp.port
    || security !== savedSmtp.security
    || currentUsername !== savedUsername
  );
  const canKeepSavedPassword = hasSavedPassword && !credentialsIdentityChanged;
  const needsReenterPassword = hasSavedPassword && credentialsIdentityChanged && currentUsername.length > 0;

  const replyToError = validateOptionalEmail(replyTo);
  const hostError = mode === 'smtp' ? validateSmtpHost(host) : '';
  const fromAddressError = mode === 'smtp' ? validateRequiredEmail(fromAddress) : '';
  const passwordError = (
    mode === 'smtp'
    && currentUsername.length > 0
    && password.length === 0
    && !canKeepSavedPassword
  )
    ? (needsReenterPassword
      ? 'Re-enter the SMTP password when changing the host, port, security mode, or username.'
      : 'SMTP password is required when a username is set.')
    : '';

  const showReplyToError = Boolean(replyToError) && (submitted || replyTo.trim().length > 0);
  const showHostError = Boolean(hostError) && (submitted || host.trim().length > 0);
  const showFromAddressError = Boolean(fromAddressError) && (submitted || fromAddress.trim().length > 0);
  const showPasswordError = Boolean(passwordError) && submitted;
  const passwordHelperText = showPasswordError
    ? passwordError
    : needsReenterPassword
      ? 'Re-enter the SMTP password when changing the host, port, security mode, or username.'
      : canKeepSavedPassword
        ? 'Password saved — leave blank to keep current password.'
        : undefined;

  const portOptions: number[] = STANDARD_SMTP_PORTS.includes(port as (typeof STANDARD_SMTP_PORTS)[number])
    ? [...STANDARD_SMTP_PORTS]
    : [port, ...STANDARD_SMTP_PORTS];

  const testDisabledReason = !saved
    ? ''
    : isDirty
      ? 'Save your changes before sending a test email.'
      : (mode === 'default' && !saved.platformEmailEnabled)
        ? 'Platform email delivery is disabled on this server.'
        : '';

  const handlePortChange = (nextPort: number) => {
    setPort(nextPort);
    if (nextPort === 465) setSecurity('smtps');
    else if (nextPort === 587 || nextPort === 2525) setSecurity('starttls');
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!saved || !isDirty || busy) return;
    setSubmitted(true);
    setFeedback(null);
    setTestFeedback(null);

    if (
      fromName.trim().length > MAX_DISPLAY_NAME
      || replyToError
      || hostError
      || fromAddressError
      || passwordError
    ) {
      setFeedback({ severity: 'error', text: 'Fix the highlighted fields before saving.' });
      return;
    }

    const body: GateEmailUpdateBody = {
      mode,
      fromName: fromName.trim(),
      replyTo: replyTo.trim(),
      ...(mode === 'smtp'
        ? {
          smtp: {
            host: host.trim().toLowerCase(),
            port,
            security,
            username: username.trim(),
            ...(password.length > 0 ? { password } : {}),
            fromAddress: fromAddress.trim(),
          },
        }
        : {}),
    };

    setSaving(true);
    try {
      const updated = await gapi<GateEmailSettingsInfo>('PUT', '/email', body);
      applyServerState(updated);
      await onChanged?.();
      setFeedback({ severity: 'success', text: 'Outbound email settings saved.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: `Not saved: ${actionErrorText(err, 'Could not save outbound email settings.')}` });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    if (!saved || isDirty || busy || (mode === 'default' && !saved.platformEmailEnabled)) return;
    setTesting(true);
    setTestFeedback(null);
    try {
      const result = await gapi<GateEmailTestResult>('POST', '/email/test', {});
      if (result.ok) {
        const nextTestedAt = result.testedAt ?? new Date().toISOString();
        setSaved((cur) => (cur ? { ...cur, testedAt: nextTestedAt } : cur));
        setTestFeedback({
          severity: 'success',
          text: result.sentTo ? `Test email sent to ${result.sentTo}` : 'Test email sent.',
        });
      } else {
        setTestFeedback({
          severity: 'error',
          text: sanitizeMessage(result.error, 'Test email failed.'),
        });
      }
    } catch (err) {
      setTestFeedback({
        severity: 'error',
        text: actionErrorText(err, 'Test email failed.'),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleReset = async () => {
    if (!saved || !hasSavedCustomSettings || busy) return;
    const confirmed = await confirm({
      title: 'Reset outbound email to platform default?',
      body: 'This removes this gate\'s custom SMTP settings, display name, and reply-to address. Gate emails will use the platform default sender.',
      action: 'Reset to Default',
      color: 'red',
    });
    if (!confirmed) return;

    setResetting(true);
    setFeedback(null);
    setTestFeedback(null);
    try {
      const reply = await gapi<{ ok: true; email: GateEmailSettingsInfo }>('DELETE', '/email');
      applyServerState(reply.email);
      await onChanged?.();
      setFeedback({ severity: 'success', text: 'Outbound email reset to platform default.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: `Could not reset: ${actionErrorText(err, 'Failed to reset outbound email settings.')}` });
    } finally {
      setResetting(false);
    }
  };

  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2.5}>
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            sx={{ alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <Box sx={{ flex: '1 1 18rem', minWidth: 0 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <EmailOutlinedIcon fontSize="small" color="primary" />
                <Typography variant="h6" component="h2">Outbound Email</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Account-level security emails (password resets, email verification) always use the platform sender.
                Gate invites, alerts, welcome messages, and resident updates use this gate&apos;s sender.
              </Typography>
            </Box>

            {saved && (
              <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  color={saved.mode === 'smtp' ? 'primary' : 'default'}
                  variant={saved.mode === 'smtp' ? 'filled' : 'outlined'}
                  label={saved.mode === 'smtp' ? 'Custom SMTP' : 'Platform default'}
                />
                {saved.testedAt ? (
                  <Tooltip title={fmtTime(saved.testedAt)}>
                    <Chip
                      size="small"
                      color="success"
                      icon={<CheckIcon fontSize="small" />}
                      label={`Tested ${formatTestedDate(saved.testedAt)}`}
                    />
                  </Tooltip>
                ) : (
                  <Chip
                    size="small"
                    color={saved.mode === 'smtp' ? 'warning' : 'default'}
                    variant={saved.mode === 'smtp' ? 'filled' : 'outlined'}
                    icon={saved.mode === 'smtp' ? <WarningAmberOutlinedIcon fontSize="small" /> : undefined}
                    label="Not tested"
                  />
                )}
              </Stack>
            )}
          </Stack>

          {loading && !saved && (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <CircularProgress size={18} />
              <Typography variant="body2" color="text.secondary">
                Loading outbound email settings…
              </Typography>
            </Stack>
          )}

          {loadError && !saved && (
            <Alert
              severity="error"
              role="alert"
              action={
                <Button color="inherit" size="small" onClick={() => { void load(); }}>
                  Retry
                </Button>
              }
            >
              {loadError}
            </Alert>
          )}

          {saved && (
            <Box component="form" onSubmit={handleSave} noValidate>
              <Stack spacing={2.5}>
                {loadError && <Alert severity="error" role="alert">{loadError}</Alert>}

                {/* Mode selector */}
                <Stack spacing={1.25}>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={mode}
                    disabled={busy}
                    aria-label="Outbound email sender mode"
                    onChange={(_, next: GateEmailMode | null) => {
                      if (next) {
                        setMode(next);
                        setFeedback(null);
                      }
                    }}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    <ToggleButton value="default">Platform default</ToggleButton>
                    <ToggleButton value="smtp">Custom SMTP (BYO)</ToggleButton>
                  </ToggleButtonGroup>

                  {mode === 'default' && (
                    saved.platformEmailEnabled ? (
                      <Paper
                        elevation={0}
                        sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}
                      >
                        <Typography variant="body2" color="text.secondary">
                          Using the server&apos;s default email service
                          {saved.platformFromAddress ? (
                            <>
                              {' '}as{' '}
                              <Box
                                component="span"
                                sx={{
                                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                  color: 'text.primary',
                                  wordBreak: 'break-all',
                                }}
                              >
                                {saved.platformFromAddress}
                              </Box>
                            </>
                          ) : null}
                          .
                        </Typography>
                      </Paper>
                    ) : (
                      <Alert severity="warning">
                        Platform email is not configured on this server. Gate emails will not be delivered in Platform
                        default mode — switch to Custom SMTP (BYO) to send emails from your own mail server.
                      </Alert>
                    )
                  )}
                </Stack>

                {/* Shared sender fields */}
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
                    gap: 2,
                  }}
                >
                  <Field label="Display Name">
                    <TextField
                      size="small"
                      fullWidth
                      disabled={busy}
                      placeholder={displayNamePlaceholder}
                      value={fromName}
                      onChange={(e) => setFromName(e.target.value)}
                      slotProps={{
                        htmlInput: {
                          maxLength: MAX_DISPLAY_NAME,
                          'aria-label': 'Display Name',
                        },
                      }}
                    />
                  </Field>
                  <Field label="Reply-To Email">
                    <TextField
                      size="small"
                      type="email"
                      fullWidth
                      disabled={busy}
                      placeholder="office@yourcommunity.org"
                      value={replyTo}
                      error={showReplyToError}
                      helperText={showReplyToError ? replyToError : 'Where replies from residents and staff go'}
                      onChange={(e) => setReplyTo(e.target.value)}
                      slotProps={{
                        htmlInput: {
                          maxLength: MAX_EMAIL_LEN,
                          autoCapitalize: 'none',
                          autoCorrect: 'off',
                          spellCheck: false,
                          'aria-label': 'Reply-To Email',
                        },
                      }}
                    />
                  </Field>
                </Box>

                {/* Custom SMTP fields */}
                {mode === 'smtp' && (
                  <>
                    <Divider />
                    <Stack spacing={2}>
                      <Box
                        sx={{
                          display: 'grid',
                          gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1.5fr) minmax(0, 0.7fr) minmax(0, 1fr)' },
                          gap: 2,
                        }}
                      >
                        <Field label="SMTP Host">
                          <TextField
                            size="small"
                            fullWidth
                            required
                            disabled={busy}
                            placeholder="smtp.gmail.com"
                            value={host}
                            error={showHostError}
                            helperText={showHostError ? hostError : 'e.g. smtp.gmail.com or mail.privateemail.com'}
                            onChange={(e) => setHost(e.target.value)}
                            slotProps={{
                              htmlInput: {
                                maxLength: MAX_HOST_LEN,
                                autoCapitalize: 'none',
                                autoCorrect: 'off',
                                spellCheck: false,
                                'aria-label': 'SMTP Host',
                              },
                            }}
                          />
                        </Field>

                        <Field label="Port">
                          <Select
                            size="small"
                            fullWidth
                            disabled={busy}
                            value={port}
                            inputProps={{ 'aria-label': 'SMTP Port' }}
                            onChange={(e) => handlePortChange(Number(e.target.value))}
                          >
                            {portOptions.map((p) => (
                              <MenuItem key={p} value={p}>{p}</MenuItem>
                            ))}
                          </Select>
                        </Field>

                        <Field label="Security">
                          <Select
                            size="small"
                            fullWidth
                            disabled={busy}
                            value={security}
                            inputProps={{ 'aria-label': 'SMTP Security' }}
                            onChange={(e) => setSecurity(e.target.value as GateSmtpSecurity)}
                          >
                            {SECURITY_OPTIONS.map((opt) => (
                              <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                            ))}
                          </Select>
                        </Field>
                      </Box>

                      <Field label="From Email Address">
                        <TextField
                          size="small"
                          type="email"
                          fullWidth
                          required
                          disabled={busy}
                          placeholder="gate@yourcommunity.org"
                          value={fromAddress}
                          error={showFromAddressError}
                          helperText={showFromAddressError ? fromAddressError : undefined}
                          onChange={(e) => setFromAddress(e.target.value)}
                          slotProps={{
                            htmlInput: {
                              maxLength: MAX_EMAIL_LEN,
                              autoCapitalize: 'none',
                              autoCorrect: 'off',
                              spellCheck: false,
                              'aria-label': 'From Email Address',
                            },
                          }}
                        />
                      </Field>

                      <Box
                        sx={{
                          display: 'grid',
                          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
                          gap: 2,
                        }}
                      >
                        <Field label="SMTP Username (optional)">
                          <TextField
                            size="small"
                            fullWidth
                            disabled={busy}
                            placeholder="gate@yourcommunity.org"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            slotProps={{
                              htmlInput: {
                                maxLength: MAX_EMAIL_LEN,
                                autoComplete: 'off',
                                autoCapitalize: 'none',
                                autoCorrect: 'off',
                                spellCheck: false,
                                'aria-label': 'SMTP Username',
                              },
                            }}
                          />
                        </Field>

                        <Field label="SMTP Password">
                          <TextField
                            size="small"
                            fullWidth
                            type={showPassword ? 'text' : 'password'}
                            disabled={busy}
                            placeholder={canKeepSavedPassword ? 'Saved — leave blank to keep existing' : 'Enter SMTP password'}
                            value={password}
                            error={showPasswordError}
                            helperText={passwordHelperText}
                            onChange={(e) => setPassword(e.target.value)}
                            slotProps={{
                              htmlInput: {
                                autoComplete: 'new-password',
                                'aria-label': 'SMTP Password',
                              },
                              input: {
                                endAdornment: (
                                  <InputAdornment position="end">
                                    <IconButton
                                      size="small"
                                      edge="end"
                                      disabled={busy}
                                      aria-label={showPassword ? 'Hide SMTP password' : 'Show SMTP password'}
                                      onClick={() => setShowPassword((v) => !v)}
                                    >
                                      {showPassword ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                                    </IconButton>
                                  </InputAdornment>
                                ),
                              },
                            }}
                          />
                        </Field>
                      </Box>
                    </Stack>
                  </>
                )}

                <Divider />

                {/* Action row */}
                <Stack
                  direction="row"
                  spacing={1.5}
                  useFlexGap
                  sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button
                      type="submit"
                      variant="contained"
                      disabled={!isDirty || busy}
                      startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
                    >
                      Save
                    </Button>

                    <Tooltip title={testDisabledReason}>
                      <span>
                        <Button
                          variant="outlined"
                          disabled={isDirty || busy || (mode === 'default' && !saved.platformEmailEnabled)}
                          startIcon={testing ? <CircularProgress size={16} color="inherit" /> : <SendOutlinedIcon />}
                          onClick={() => { void handleSendTest(); }}
                        >
                          Send Test Email
                        </Button>
                      </span>
                    </Tooltip>
                  </Stack>

                  {hasSavedCustomSettings && (
                    <Button
                      variant="text"
                      color="error"
                      disabled={busy}
                      startIcon={resetting ? <CircularProgress size={16} color="inherit" /> : <RestartAltIcon />}
                      onClick={() => { void handleReset(); }}
                    >
                      Reset to Default
                    </Button>
                  )}
                </Stack>

                {isDirty && (
                  <Typography variant="caption" color="text.secondary">
                    Save your changes before sending a test email.
                  </Typography>
                )}

                {feedback && (
                  <Alert
                    severity={feedback.severity}
                    role={feedback.severity === 'error' ? 'alert' : undefined}
                    onClose={() => setFeedback(null)}
                  >
                    {feedback.text}
                  </Alert>
                )}

                {testFeedback && (
                  <Alert
                    severity={testFeedback.severity}
                    role={testFeedback.severity === 'error' ? 'alert' : undefined}
                    onClose={() => setTestFeedback(null)}
                  >
                    {testFeedback.text}
                  </Alert>
                )}

                {saved.updatedAt && (
                  <Typography variant="caption" color="text.secondary">
                    Last updated {fmtTime(saved.updatedAt)}{saved.updatedBy ? ` by ${saved.updatedBy}` : ''}.
                  </Typography>
                )}
              </Stack>
            </Box>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
