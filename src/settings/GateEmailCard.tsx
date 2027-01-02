/**
 * @module web/ui/settings/GateEmailCard
 *
 * Admin-only System Settings section for configuring per-gate outbound email delivery
 * (platform default sender or custom BYO SMTP), testing delivery, and resetting to default.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  ButtonGroup,
  ButtonGroupItem,
  Divider,
  IconButton,
  LoadingIndicator,
  Select,
  SelectOption,
  TextField,
  Tooltip,
} from 'material/react';
import type {
  GateEmailMode,
  GateEmailSettingsInfo,
  GateEmailTestResult,
  GateInfo,
  GateSmtpPublicInfo,
  GateSmtpSecurity,
} from '../types.ts';
import { HiddenFormSubmit } from '../account/passwords.tsx';
import { ApiError, errorText, TRANSFER_TIMEOUT_MS, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { Field } from '../panes/fields.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  ICON_SVG,
  Icon,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { DormantValuesNote } from './DormantValuesNote.tsx';

/** True when any custom email field or preserved SMTP config exists on the server. */
export function hasSavedCustomEmailSettings(
  saved: Pick<GateEmailSettingsInfo, 'mode' | 'fromName' | 'replyTo' | 'smtp'> | null,
): boolean {
  return Boolean(
    saved &&
    (saved.mode === 'smtp' ||
      saved.smtp !== null ||
      Boolean(saved.fromName) ||
      Boolean(saved.replyTo)),
  );
}

/** Formats a secret-free endpoint summary (`host:port`, optional `fromAddress`) for stored SMTP. */
export function formatDormantSmtpDetails(
  smtp: Pick<GateSmtpPublicInfo, 'host' | 'port' | 'fromAddress'>,
): string {
  const fromPart = smtp.fromAddress ? `, from ${smtp.fromAddress}` : '';
  return `${smtp.host}:${smtp.port}${fromPart}`;
}

/** Builds props for `DormantValuesNote` so SMTP address details always show alongside API notes. */
export function buildDormantSmtpNoteProps(
  saved: Pick<GateEmailSettingsInfo, 'smtp' | 'notes'>,
): { title: string; notes?: GateEmailSettingsInfo['notes']; message?: string } | null {
  if (!saved.smtp) return null;
  const title = `Custom SMTP (${formatDormantSmtpDetails(saved.smtp)})`;
  if (saved.notes && saved.notes.length > 0) {
    return { title, notes: saved.notes };
  }
  return {
    title,
    message:
      'Stored custom SMTP settings are preserved and not in use while Platform default mode is active.',
  };
}

const STANDARD_SMTP_PORTS = [587, 465, 2525, 25] as const;
const DEFAULT_SMTP_PORT = 587;
const DEFAULT_SMTP_SECURITY: GateSmtpSecurity = 'starttls';
const MAX_DISPLAY_NAME = 100;
const MAX_EMAIL_LEN = 254;
const MAX_HOST_LEN = 253;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HOSTNAME_CHARS_RE = /^[a-z0-9.-]+$/i;
const ALNUM_CHAR_RE = /^[a-z0-9]$/i;

function isValidSmtpHostname(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= MAX_HOST_LEN &&
    !value.includes('..') &&
    ALNUM_CHAR_RE.test(value[0] ?? '') &&
    ALNUM_CHAR_RE.test(value.at(-1) ?? '') &&
    HOSTNAME_CHARS_RE.test(value)
  );
}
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
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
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
  if (diffMs >= 86_400_000 && diffMs < 7 * 86_400_000)
    return `${Math.floor(diffMs / 86_400_000)}d ago`;
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(
    'en-US',
    sameYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' },
  );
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
      if (group === undefined) return null;
      if (allowIpv4Tail && i === groups.length - 1 && group.includes('.')) {
        if (!isValidIpv4Literal(group)) return null;
        count += 2;
        continue;
      }
      if (!IPV6_GROUP_RE.test(group)) return null;
      count += 1;
    }
    return count;
  };

  if (!hasCompression) return countGroups(leftGroups, true) === 8;

  const leftCount = countGroups(leftGroups, false);
  const rightCount = countGroups(rightGroups, true);
  if (leftCount === null || rightCount === null) return false;
  return leftCount + rightCount < 8;
}

function validateSmtpHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'SMTP host is required.';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed.includes('/') || /\s/.test(trimmed)) {
    return 'Enter a hostname or IP address without protocol, port, or path (for example smtp.gmail.com).';
  }
  if (trimmed.startsWith('[') || trimmed.endsWith(']')) {
    if (trimmed.includes(']:')) {
      return 'Enter a hostname or IP address without protocol, port, or path (for example smtp.gmail.com).';
    }
    if (
      !trimmed.startsWith('[') ||
      !trimmed.endsWith(']') ||
      !isValidIpv6Literal(trimmed.slice(1, -1))
    ) {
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
  if (!isValidSmtpHostname(trimmed)) {
    return 'Enter a valid SMTP hostname.';
  }
  return '';
}

/**
 * Per-gate Outbound Email configuration section (admin-only, flat inside System Settings > Email & Gate Alerts).
 */
export function GateEmailCard({ gapi, gate, siteName, onChanged }: GateEmailCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const testedTipId = useId();
  const testBtnTipId = useId();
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
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [testFeedback, setTestFeedback] = useState<{
    severity: 'success' | 'error';
    text: string;
  } | null>(null);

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
      if (reqId.current === id)
        setLoadError(sanitizeMessage(errorText(err), 'Could not load outbound email settings.'));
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
    return () => {
      reqId.current += 1;
    };
  }, [gapi, gate.phoneNumber, load]);

  const displayNamePlaceholder = siteName.trim() || gate.siteName.trim() || 'DoorKing Gate Manager';
  const busy = saving || testing || resetting || pageDisabled;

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

  const hasSavedCustomSettings = hasSavedCustomEmailSettings(saved);

  const savedSmtp = saved?.smtp ?? null;
  const savedHost = (savedSmtp?.host ?? '').trim().toLowerCase();
  const savedUsername = (savedSmtp?.username ?? '').trim();
  const currentHost = host.trim().toLowerCase();
  const currentUsername = username.trim();
  const hasSavedPassword = Boolean(savedSmtp?.hasPassword);
  const credentialsIdentityChanged =
    savedSmtp !== null &&
    (currentHost !== savedHost ||
      port !== savedSmtp.port ||
      security !== savedSmtp.security ||
      currentUsername !== savedUsername);
  const canKeepSavedPassword = hasSavedPassword && !credentialsIdentityChanged;
  const needsReenterPassword =
    hasSavedPassword && credentialsIdentityChanged && currentUsername.length > 0;

  const replyToError = validateOptionalEmail(replyTo);
  const hostError = mode === 'smtp' ? validateSmtpHost(host) : '';
  const fromAddressError = mode === 'smtp' ? validateRequiredEmail(fromAddress) : '';
  const passwordError =
    mode === 'smtp' && currentUsername.length > 0 && password.length === 0 && !canKeepSavedPassword
      ? needsReenterPassword
        ? 'Re-enter the SMTP password when changing the host, port, security mode, or username.'
        : 'SMTP password is required when a username is set.'
      : '';

  const showReplyToError = Boolean(replyToError) && (submitted || replyTo.trim().length > 0);
  const showHostError = Boolean(hostError) && (submitted || host.trim().length > 0);
  const showFromAddressError =
    Boolean(fromAddressError) && (submitted || fromAddress.trim().length > 0);
  const showPasswordError = Boolean(passwordError) && submitted;
  const passwordHelperText = showPasswordError
    ? passwordError
    : needsReenterPassword
      ? 'Re-enter the SMTP password when changing the host, port, security mode, or username.'
      : canKeepSavedPassword
        ? 'Password saved — leave blank to keep current password.'
        : undefined;

  const portOptions: number[] = STANDARD_SMTP_PORTS.includes(
    port as (typeof STANDARD_SMTP_PORTS)[number],
  )
    ? [...STANDARD_SMTP_PORTS]
    : [port, ...STANDARD_SMTP_PORTS];

  const testDisabledReason = !saved
    ? ''
    : isDirty
      ? 'Save your changes before sending a test email.'
      : mode === 'default' && !saved.platformEmailEnabled
        ? 'Platform email delivery is disabled on this server.'
        : '';

  const handlePortChange = (nextPort: number) => {
    const nextDefault: GateSmtpSecurity | null =
      nextPort === 465 ? 'smtps' : nextPort === 587 || nextPort === 2525 ? 'starttls' : null;
    setPort(nextPort);
    if (security !== 'auto' && nextDefault) setSecurity(nextDefault);
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!saved || !isDirty || busy) return;
    setSubmitted(true);
    setFeedback(null);
    setTestFeedback(null);

    if (
      fromName.trim().length > MAX_DISPLAY_NAME ||
      replyToError ||
      hostError ||
      fromAddressError ||
      passwordError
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
      setFeedback({
        severity: 'error',
        text: `Not saved: ${actionErrorText(err, 'Could not save outbound email settings.')}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    if (!saved || isDirty || busy || (mode === 'default' && !saved.platformEmailEnabled)) return;
    setTesting(true);
    setTestFeedback(null);
    try {
      const result = await gapi<GateEmailTestResult>(
        'POST',
        '/email/test',
        {},
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      if (result.ok) {
        const nextTestedAt = result.testedAt ?? new Date().toISOString();
        setSaved((cur) => (cur ? { ...cur, testedAt: nextTestedAt } : cur));
        setTestFeedback({
          severity: 'success',
          text: result.sentTo ? `Test email sent to ${result.sentTo}` : 'Test email sent.',
        });
        return;
      }
      setTestFeedback({
        severity: 'error',
        text: sanitizeMessage(result.error, 'Test email failed.'),
      });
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
      body: "This removes this gate's custom SMTP settings, display name, and reply-to address. Gate emails will use the platform default sender.",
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
      setFeedback({
        severity: 'error',
        text: `Could not reset: ${actionErrorText(err, 'Failed to reset outbound email settings.')}`,
      });
    } finally {
      setResetting(false);
    }
  };

  const dormantSmtpNote =
    mode === 'default' && saved?.smtp ? buildDormantSmtpNoteProps(saved) : null;

  return (
    <Stack gap={20}>
      {dialog}
      <Inline gap={12} align="flex-start" justify="space-between" wrap>
        <div style={{ flex: '1 1 18rem', minWidth: 0 }}>
          <Inline gap={8} align="center">
            <Icon
              name="emailOutlined"
              size={20}
              style={{ color: 'var(--mtrl-sys-color-primary)' }}
            />
            <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
              Outbound Email
            </Typography>
          </Inline>
          <Typography variant="bodyMedium" tone="muted" style={{ marginTop: 4 }}>
            Account-level security emails (password resets, email verification) always use the
            platform sender. Gate invites, alerts, welcome messages, and resident updates use this
            gate&apos;s sender.
          </Typography>
        </div>

        {saved && (
          <Inline gap={6} align="center" wrap>
            <StatusChip
              size="sm"
              tone={saved.mode === 'smtp' ? 'primary' : 'neutral'}
              label={saved.mode === 'smtp' ? 'Custom SMTP' : 'Platform default'}
            />
            {saved.testedAt ? (
              <>
                <StatusChip
                  id={testedTipId}
                  size="sm"
                  tone="success"
                  icon="check"
                  label={`Tested ${formatTestedDate(saved.testedAt)}`}
                />
                <Tooltip for={testedTipId} text={fmtTime(saved.testedAt)} position="top" />
              </>
            ) : (
              <StatusChip
                size="sm"
                tone={saved.mode === 'smtp' ? 'warning' : 'neutral'}
                icon={saved.mode === 'smtp' ? 'warningAmberOutlined' : undefined}
                label="Not tested"
              />
            )}
          </Inline>
        )}
      </Inline>

      {loading && !saved && (
        <Inline gap={12} align="center">
          <LoadingIndicator size={24} aria-label="Loading outbound email settings" />
          <Typography variant="bodyMedium" tone="muted">
            Loading outbound email settings…
          </Typography>
        </Inline>
      )}

      {loadError && !saved && (
        <Alert
          severity="error"
          role="alert"
          action={
            <Button
              size="s"
              variant="text"
              onClick={() => {
                void load();
              }}
            >
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {saved && (
        <form
          onSubmit={(event) => {
            void handleSave(event);
          }}
          noValidate
        >
          <HiddenFormSubmit disabled={!isDirty || busy} />
          <Stack gap={20}>
            {loadError && (
              <Alert severity="error" role="alert">
                {loadError}
              </Alert>
            )}

            {/* Mode selector */}
            <Stack gap={10}>
              <div style={{ alignSelf: 'flex-start' }}>
                <ButtonGroup
                  kind="connected"
                  selection="single"
                  required
                  size="s"
                  disabled={busy}
                  value={mode}
                  ariaLabel="Outbound email sender mode"
                  onChange={(event) => {
                    const next = event.detail.value;
                    if (next === 'default' || next === 'smtp') {
                      setMode(next);
                      setFeedback(null);
                    }
                  }}
                >
                  <ButtonGroupItem value="default" label="Platform default" />
                  <ButtonGroupItem value="smtp" label="Custom SMTP (BYO)" />
                </ButtonGroup>
              </div>

              {mode === 'default' &&
                (saved.platformEmailEnabled ? (
                  <Surface level={2} radius="md" pad={14}>
                    <Typography variant="bodyMedium" tone="muted">
                      Using the server&apos;s default email service
                      {saved.platformFromAddress ? (
                        <>
                          {' '}
                          as{' '}
                          <span
                            style={{
                              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                              color: 'var(--mtrl-sys-color-on-surface)',
                              wordBreak: 'break-all',
                            }}
                          >
                            {saved.platformFromAddress}
                          </span>
                        </>
                      ) : null}
                      .
                    </Typography>
                  </Surface>
                ) : (
                  <Alert severity="warning">
                    Platform email is not configured on this server. Gate emails will not be
                    delivered in Platform default mode — switch to Custom SMTP (BYO) to send emails
                    from your own mail server.
                  </Alert>
                ))}

              {dormantSmtpNote && <DormantValuesNote {...dormantSmtpNote} />}
            </Stack>

            {/* Shared sender fields */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                gap: 16,
              }}
            >
              <Field label="Display Name">
                <TextField
                  variant="filled"
                  density={isPhone ? 'default' : 'compact'}
                  disabled={busy}
                  placeholder={displayNamePlaceholder}
                  value={fromName}
                  maxlength={MAX_DISPLAY_NAME}
                  aria-label="Display Name"
                  style={{ width: '100%' }}
                  onInput={(e) => setFromName(e.detail.value)}
                />
              </Field>
              <Field label="Reply-To Email">
                <TextField
                  variant="filled"
                  density={isPhone ? 'default' : 'compact'}
                  type="email"
                  disabled={busy}
                  placeholder="office@yourcommunity.org"
                  value={replyTo}
                  error={showReplyToError}
                  supportingText={
                    showReplyToError ? replyToError : 'Where replies from residents and staff go'
                  }
                  maxlength={MAX_EMAIL_LEN}
                  aria-label="Reply-To Email"
                  style={{ width: '100%' }}
                  onInput={(e) => setReplyTo(e.detail.value)}
                />
              </Field>
            </div>

            {/* Custom SMTP fields */}
            {mode === 'smtp' && (
              <>
                <Divider />
                <Stack gap={16}>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: isPhone
                        ? '1fr'
                        : 'minmax(0, 1.5fr) minmax(0, 0.7fr) minmax(0, 1fr)',
                      gap: 16,
                    }}
                  >
                    <Field label="SMTP Host">
                      <TextField
                        variant="filled"
                        density={isPhone ? 'default' : 'compact'}
                        required
                        disabled={busy}
                        placeholder="smtp.gmail.com"
                        value={host}
                        error={showHostError}
                        supportingText={
                          showHostError ? hostError : 'e.g. smtp.gmail.com or mail.privateemail.com'
                        }
                        maxlength={MAX_HOST_LEN}
                        aria-label="SMTP Host"
                        style={{ width: '100%' }}
                        onInput={(e) => setHost(e.detail.value)}
                      />
                    </Field>

                    <Field label="Port">
                      <Select
                        variant="filled"
                        density={isPhone ? 'default' : 'compact'}
                        value={String(port)}
                        disabled={busy}
                        ariaLabel="SMTP Port"
                        onChange={(e) => {
                          const next = Number(e.detail.value);
                          if (Number.isInteger(next) && next > 0) handlePortChange(next);
                        }}
                      >
                        {portOptions.map((p) => (
                          <SelectOption key={p} value={String(p)} label={String(p)} />
                        ))}
                      </Select>
                    </Field>

                    <Field label="Security">
                      <Select
                        variant="filled"
                        density={isPhone ? 'default' : 'compact'}
                        value={security}
                        disabled={busy}
                        ariaLabel="SMTP Security"
                        onChange={(e) => {
                          const next = e.detail.value;
                          if (next === 'starttls' || next === 'smtps' || next === 'auto')
                            setSecurity(next);
                        }}
                      >
                        {SECURITY_OPTIONS.map((opt) => (
                          <SelectOption key={opt.value} value={opt.value} label={opt.label} />
                        ))}
                      </Select>
                    </Field>
                  </div>

                  <Field label="From Email Address">
                    <TextField
                      variant="filled"
                      density={isPhone ? 'default' : 'compact'}
                      type="email"
                      required
                      disabled={busy}
                      placeholder="gate@yourcommunity.org"
                      value={fromAddress}
                      error={showFromAddressError}
                      supportingText={showFromAddressError ? fromAddressError : undefined}
                      maxlength={MAX_EMAIL_LEN}
                      aria-label="From Email Address"
                      style={{ width: '100%' }}
                      onInput={(e) => setFromAddress(e.detail.value)}
                    />
                  </Field>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                      gap: 16,
                    }}
                  >
                    <Field label="SMTP Username (optional)">
                      <TextField
                        variant="filled"
                        density={isPhone ? 'default' : 'compact'}
                        disabled={busy}
                        placeholder="gate@yourcommunity.org"
                        value={username}
                        maxlength={MAX_EMAIL_LEN}
                        autocomplete="off"
                        aria-label="SMTP Username"
                        style={{ width: '100%' }}
                        onInput={(e) => setUsername(e.detail.value)}
                      />
                    </Field>

                    <Field label="SMTP Password">
                      <NativeField
                        type={showPassword ? 'text' : 'password'}
                        fullWidth
                        disabled={busy}
                        placeholder={
                          canKeepSavedPassword
                            ? 'Saved — leave blank to keep existing'
                            : 'Enter SMTP password'
                        }
                        value={password}
                        error={showPasswordError}
                        supportingText={passwordHelperText}
                        autoComplete="new-password"
                        aria-label="SMTP Password"
                        onChange={(e) => setPassword(e.target.value)}
                        trailingAction={
                          <IconButton
                            type="button"
                            variant="standard"
                            size="xs"
                            disabled={busy}
                            icon={showPassword ? ICON_SVG.visibilityOff : ICON_SVG.visibility}
                            aria-label={showPassword ? 'Hide SMTP password' : 'Show SMTP password'}
                            onClick={() => setShowPassword((v) => !v)}
                          />
                        }
                      />
                    </Field>
                  </div>
                </Stack>
              </>
            )}

            <Divider />

            {/* Action row */}
            <Inline gap={12} align="center" justify="space-between" wrap>
              <Inline gap={10} align="center" wrap>
                <Button type="submit" variant="filled" disabled={!isDirty || busy} loading={saving}>
                  Save
                </Button>

                <span id={testBtnTipId}>
                  <Button
                    variant="tonal"
                    icon={ICON_SVG.sendOutlined}
                    disabled={
                      isDirty || busy || (mode === 'default' && !saved.platformEmailEnabled)
                    }
                    loading={testing}
                    onClick={() => {
                      void handleSendTest();
                    }}
                  >
                    Send Test Email
                  </Button>
                </span>
                {testDisabledReason && (
                  <Tooltip for={testBtnTipId} text={testDisabledReason} position="top" />
                )}
              </Inline>

              {hasSavedCustomSettings && (
                <Button
                  variant="text"
                  className="dk-tone-error"
                  icon={ICON_SVG.restartAlt}
                  disabled={busy}
                  loading={resetting}
                  onClick={() => {
                    void handleReset();
                  }}
                >
                  Reset to Default
                </Button>
              )}
            </Inline>

            {isDirty && (
              <Typography variant="labelSmall" tone="muted">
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
              <Typography variant="labelSmall" tone="muted">
                Last updated {fmtTime(saved.updatedAt)}
                {saved.updatedBy ? ` by ${saved.updatedBy}` : ''}.
              </Typography>
            )}
          </Stack>
        </form>
      )}
    </Stack>
  );
}
