/**
 * @module web/ui/settings/GateSsoCard
 *
 * Admin-only System Settings section for managing per-gate OpenID Connect (OIDC) Single Sign-On providers
 * for staff & administrators (never Resident Portal accounts).
 */
import { useEffect, useId, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  Divider,
  IconButton,
  Radio,
  Radios,
  Switch,
  TextField,
  Tooltip,
} from 'material/react';
import type { GateSsoProvider, GateSsoTestReply, GateUser, SsoMappedRole } from '../types.ts';
import { errorText, useIsAdmin, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { Choice, Field } from '../panes/fields.tsx';
import { usePhone } from '../phone.ts';
import {
  Accordion,
  Alert,
  FieldRow,
  ICON_SVG,
  Icon,
  Inline,
  NativeField,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
  type SurfaceLevel,
} from '../ui/index.ts';
import {
  applySsoPreset,
  buildProviderPayload,
  createEmptyProviderDraft,
  extractIssuerHost,
  isEntraIssuer,
  MAX_SSO_AGE_HOURS,
  parseDomainList,
  providerToDraft,
  resolveProviderRedirectUris,
  SSO_PRESETS,
  validateProviderDraft,
  type GateSsoProviderDraft,
  type SsoPresetKey,
} from '../lib/sso.ts';

const ROLE_OPTIONS: readonly (readonly [SsoMappedRole, string])[] = [
  ['admin', 'Admin'],
  ['editor', 'Editor'],
  ['readonly', 'Read only'],
];

function CopyUriChip({ uri, label = 'Redirect URI' }: { uri: string; label?: string }) {
  const tipId = useId();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopyError('');
      setCopied(true);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError('Copy failed — select and copy the Redirect URI manually.');
    }
  };

  return (
    <Stack gap={4}>
      <Inline gap={8} align="center" wrap>
        <Typography as="span" variant="labelSmall" tone="muted">
          {label}:
        </Typography>
        <Button
          id={tipId}
          size="s"
          variant="tonal"
          className={copied ? 'dk-tone-success' : undefined}
          onClick={() => {
            void copy();
          }}
          style={{ maxWidth: '100%' }}
        >
          <Inline as="span" gap={6} align="center">
            <Icon name={copied ? 'check' : 'contentCopyOutlined'} size={15} />
            <span
              style={{
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {uri}
            </span>
          </Inline>
        </Button>
        <Tooltip
          for={tipId}
          text={copied ? 'Copied!' : 'Click to copy Redirect URI for your identity provider'}
          position="top"
        />
      </Inline>
      {copyError && (
        <Typography variant="labelSmall" tone="error">
          {copyError}
        </Typography>
      )}
    </Stack>
  );
}

function RedirectUrisDisplay({
  provider,
  rowLevel = 'flat',
}: {
  provider: Pick<GateSsoProvider, 'redirectUri' | 'redirectUris'>;
  rowLevel?: SurfaceLevel | 'flat';
}) {
  const uris = resolveProviderRedirectUris(provider);
  const [copiedUri, setCopiedUri] = useState('');
  const [copyError, setCopyError] = useState('');
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
    },
    [],
  );

  if (uris.length === 0) return null;
  if (uris.length === 1 && uris[0]) return <CopyUriChip uri={uris[0]} />;

  const copy = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopyError('');
      setCopiedUri(uri);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiedUri(''), 2000);
    } catch {
      setCopyError('Copy failed — select and copy the Redirect URI manually.');
    }
  };

  return (
    <Stack gap={6}>
      <Typography variant="labelSmall" tone="muted" style={{ fontWeight: 600 }}>
        Redirect URIs (register all {uris.length} in your identity provider):
      </Typography>
      <Stack gap={6}>
        {uris.map((uri) => {
          const isCopied = copiedUri === uri;
          const rowContent = (
            <Inline gap={8} align="center" justify="space-between">
              <code
                style={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: '0.75rem',
                  wordBreak: 'break-all',
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {uri}
              </code>
              <Button
                size="s"
                variant="tonal"
                className={isCopied ? 'dk-tone-success' : undefined}
                aria-label={`Copy redirect URI ${uri}`}
                style={{ flexShrink: 0 }}
                onClick={() => {
                  void copy(uri);
                }}
              >
                <Inline as="span" gap={6} align="center">
                  <Icon name={isCopied ? 'check' : 'contentCopyOutlined'} size={15} />
                  <span>{isCopied ? 'Copied' : 'Copy'}</span>
                </Inline>
              </Button>
            </Inline>
          );
          return rowLevel === 'flat' ? (
            <div
              key={uri}
              style={{
                border: '1px solid var(--mtrl-sys-color-outline-variant)',
                borderRadius: 10,
                padding: '8px 10px',
              }}
            >
              {rowContent}
            </div>
          ) : (
            <Surface key={uri} level={rowLevel} radius="md" pad="6px 10px">
              {rowContent}
            </Surface>
          );
        })}
      </Stack>
      {copyError && (
        <Typography variant="labelSmall" tone="error">
          {copyError}
        </Typography>
      )}
    </Stack>
  );
}

function DiscoveryDiagnostics({ result }: { result: GateSsoTestReply }) {
  if (!result.ok) {
    return (
      <Alert severity="error">
        <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
          Discovery failed: {result.error || 'Could not reach OpenID Connect discovery document.'}
        </Typography>
      </Alert>
    );
  }
  return (
    <Alert severity={result.issuerMatch === false ? 'warning' : 'success'}>
      <Stack gap={2}>
        <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
          Discovery succeeded
          {result.issuerMatch !== undefined
            ? ` · Issuer match: ${result.issuerMatch ? 'Yes' : 'No'}`
            : ''}
          {result.jwksCount !== undefined ? ` · Signing keys: ${result.jwksCount}` : ''}
        </Typography>
        {result.issuer && (
          <Typography variant="labelSmall" style={{ wordBreak: 'break-all' }}>
            Issuer: <code>{result.issuer}</code>
          </Typography>
        )}
        {result.authorizationEndpoint && (
          <Typography variant="labelSmall" style={{ wordBreak: 'break-all' }}>
            Authorization: <code>{result.authorizationEndpoint}</code>
          </Typography>
        )}
        {result.tokenEndpoint && (
          <Typography variant="labelSmall" style={{ wordBreak: 'break-all' }}>
            Token: <code>{result.tokenEndpoint}</code>
          </Typography>
        )}
        {result.testedAt && (
          <Typography variant="labelSmall" tone="muted">
            Tested {fmtTime(result.testedAt)}
          </Typography>
        )}
      </Stack>
    </Alert>
  );
}

function IssuerChip({ issuer }: { issuer: string }) {
  const id = useId();
  return (
    <>
      <StatusChip id={id} size="sm" label={extractIssuerHost(issuer)} />
      <Tooltip for={id} text={issuer} position="top" />
    </>
  );
}

function ProviderActionButton({
  icon,
  label,
  tip,
  tone,
  disabled,
  onClick,
}: {
  icon: string;
  label: string;
  tip: string;
  tone?: 'error';
  disabled: boolean;
  onClick: () => void;
}) {
  const id = useId();
  return (
    <>
      <span id={id}>
        <IconButton
          size="xs"
          variant="standard"
          className={tone === 'error' ? 'dk-tone-error' : undefined}
          icon={icon}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        />
      </span>
      <Tooltip for={id} text={tip} position="top" />
    </>
  );
}

function ApplyAllButton({
  enabled,
  disabled,
  onClick,
}: {
  enabled: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const id = useId();
  return (
    <>
      <span id={id}>
        <Button size="s" variant="tonal" disabled={disabled} onClick={onClick}>
          Apply to all staff
        </Button>
      </span>
      <Tooltip
        for={id}
        text={
          enabled
            ? 'Set SSO mode for all staff on this gate'
            : 'Enable this provider before applying to all staff'
        }
        position="top"
      />
    </>
  );
}

interface ProviderEditorDialogProps {
  open: boolean;
  provider: GateSsoProvider | null;
  callbackBaseUrl: string;
  gapi: GateApi;
  onClose: () => void;
  onSaved: (saved: GateSsoProvider, created: boolean) => Promise<void>;
}

function ProviderEditorDialog({
  open,
  provider,
  callbackBaseUrl,
  gapi,
  onClose,
  onSaved,
}: ProviderEditorDialogProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const [draft, setDraft] = useState<GateSsoProviderDraft>(createEmptyProviderDraft);
  const [selectedPreset, setSelectedPreset] = useState<SsoPresetKey | null>(null);
  const [createdProvider, setCreatedProvider] = useState<GateSsoProvider | null>(null);
  const [testResult, setTestResult] = useState<GateSsoTestReply | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const nextRowId = useRef(1);

  const activeProvider = provider ?? createdProvider;
  const isEdit = activeProvider !== null;

  useEffect(() => {
    if (!open) return;
    setCreatedProvider(null);
    setSelectedPreset(null);
    setTestResult(null);
    setTesting(false);
    setBusy(false);
    setError('');
    setSubmitted(false);
    setDraft(provider ? providerToDraft(provider) : createEmptyProviderDraft());
  }, [open, provider]);

  useBackLayer(open, () => {
    if (!busy && !testing) onClose();
  });

  const validation = validateProviderDraft(draft);
  const isDirty =
    !isEdit ||
    JSON.stringify(buildProviderPayload(draft, 'edit')) !==
      JSON.stringify(buildProviderPayload(providerToDraft(activeProvider), 'edit'));
  const parsedDomains = parseDomainList(draft.allowedDomainsText);
  const activePresetInfo = selectedPreset
    ? SSO_PRESETS.find((p) => p.key === selectedPreset)
    : null;
  const showEntraWarning = selectedPreset === 'entra' || isEntraIssuer(draft.issuer);
  const disabled = busy || pageDisabled;

  const updateDraft = <K extends keyof GateSsoProviderDraft>(
    key: K,
    value: GateSsoProviderDraft[K],
  ) => {
    setDraft((cur) => ({ ...cur, [key]: value }));
  };

  const addRoleRow = () => {
    const id = `new-${nextRowId.current++}`;
    setDraft((cur) => ({
      ...cur,
      roleMapRows: [...cur.roleMapRows, { id, group: '', role: 'readonly' }],
    }));
  };

  const updateRoleRow = (id: string, patch: { group?: string; role?: SsoMappedRole }) => {
    setDraft((cur) => ({
      ...cur,
      roleMapRows: cur.roleMapRows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  };

  const removeRoleRow = (id: string) => {
    setDraft((cur) => ({
      ...cur,
      roleMapRows: cur.roleMapRows.filter((row) => row.id !== id),
    }));
  };

  const save = async () => {
    setSubmitted(true);
    if (!validation.valid || busy) return;
    setBusy(true);
    setError('');
    try {
      const payload = buildProviderPayload(draft, isEdit ? 'edit' : 'create');
      if (activeProvider) {
        const reply = await gapi<{ provider: GateSsoProvider }>(
          'PUT',
          `/sso/${encodeURIComponent(activeProvider.id)}`,
          payload,
        );
        await onSaved(reply.provider, false);
        onClose();
        return;
      }
      const reply = await gapi<{ provider: GateSsoProvider }>('POST', '/sso', payload);
      setCreatedProvider(reply.provider);
      setDraft(providerToDraft(reply.provider));
      setSubmitted(false);
      await onSaved(reply.provider, true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const runDiscoveryTest = async () => {
    if (!activeProvider || testing || busy) return;
    setTesting(true);
    setError('');
    try {
      const reply = await gapi<GateSsoTestReply>(
        'POST',
        `/sso/${encodeURIComponent(activeProvider.id)}/test`,
        {},
      );
      setTestResult(reply);
      await onSaved(activeProvider, false);
    } catch (err) {
      setTestResult({ ok: false, error: errorText(err) });
    } finally {
      setTesting(false);
    }
  };

  const headline = createdProvider
    ? `SSO Provider Created: ${createdProvider.name}`
    : provider
      ? `Edit SSO Provider: ${provider.name}`
      : 'Add SSO Provider';

  return (
    <OverlayHost open={open}>
      <Dialog
        open
        headline={headline}
        size="medium"
        className="dk-dialog-wide"
        noCloseOnScrimClick
        onCancel={(event) => {
          if (busy || testing) event.preventDefault();
        }}
        onClose={() => {
          if (!busy && !testing) onClose();
        }}
        actions={
          <>
            <Button variant="text" onClick={onClose} disabled={busy || testing}>
              {createdProvider ? 'Done' : 'Cancel'}
            </Button>
            <Button
              variant="filled"
              loading={busy}
              disabled={pageDisabled || testing || !validation.valid || !isDirty}
              onClick={() => {
                void save();
              }}
            >
              {activeProvider ? 'Save changes' : 'Create provider'}
            </Button>
          </>
        }
      >
        <Stack gap={16}>
          {createdProvider && (
            <Alert severity="success">
              <Stack gap={8}>
                <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
                  {resolveProviderRedirectUris(createdProvider).length > 1
                    ? "Provider saved. Copy every Redirect URI below into your identity provider's OAuth app settings, then run Test discovery."
                    : "Provider saved. Copy this Redirect URI into your identity provider's OAuth app settings, then run Test discovery."}
                </Typography>
                <RedirectUrisDisplay provider={createdProvider} rowLevel="flat" />
                <div>
                  <Button
                    size="s"
                    variant="tonal"
                    loading={testing}
                    disabled={disabled}
                    onClick={() => {
                      void runDiscoveryTest();
                    }}
                  >
                    Test discovery
                  </Button>
                </div>
              </Stack>
            </Alert>
          )}

          {testResult && <DiscoveryDiagnostics result={testResult} />}

          {activeProvider && !createdProvider && (
            <RedirectUrisDisplay provider={activeProvider} rowLevel={4} />
          )}

          {!activeProvider && callbackBaseUrl && (
            <Typography variant="labelSmall" tone="muted">
              Your exact Redirect URI (under <code>{callbackBaseUrl}</code>) will be shown
              immediately after you create this provider.
            </Typography>
          )}

          {!activeProvider && (
            <Stack gap={8}>
              <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
                Quick presets
              </Typography>
              <Inline gap={8} wrap>
                {SSO_PRESETS.map((preset) => (
                  <Button
                    key={preset.key}
                    size="s"
                    variant={selectedPreset === preset.key ? 'filled' : 'tonal'}
                    disabled={disabled}
                    onClick={() => {
                      setSelectedPreset(preset.key);
                      setDraft((cur) => applySsoPreset(cur, preset.key));
                    }}
                  >
                    {preset.label}
                  </Button>
                ))}
              </Inline>
              {activePresetInfo && (
                <Typography variant="labelSmall" tone="muted">
                  {activePresetInfo.helper}
                </Typography>
              )}
            </Stack>
          )}

          {showEntraWarning && (
            <Alert severity="info">
              Microsoft Entra ID requires your specific tenant ID in the issuer URL (
              <code>https://login.microsoftonline.com/&lt;tenant-id&gt;/v2.0</code>). Do not use{' '}
              <code>/common</code>, <code>/organizations</code>, or <code>/consumers</code>.
            </Alert>
          )}

          <Field label="Display name">
            <TextField
              variant="filled"
              density={isPhone ? 'default' : 'compact'}
              required
              disabled={disabled}
              value={draft.name}
              placeholder="Google Workspace"
              error={Boolean((submitted || draft.name !== '') && validation.errors.name)}
              supportingText={
                submitted || draft.name !== ''
                  ? validation.errors.name
                  : 'Shown on the "Sign in with …" button.'
              }
              aria-label="Display name"
              style={{ width: '100%' }}
              onInput={(event) => updateDraft('name', event.detail.value)}
            />
          </Field>

          <Field label="Issuer URL">
            <TextField
              variant="filled"
              density={isPhone ? 'default' : 'compact'}
              required
              disabled={disabled}
              value={draft.issuer}
              placeholder="https://accounts.google.com"
              error={Boolean((submitted || draft.issuer !== '') && validation.errors.issuer)}
              supportingText={
                submitted || draft.issuer !== ''
                  ? validation.errors.issuer
                  : 'HTTPS OpenID Connect Discovery issuer URL.'
              }
              aria-label="Issuer URL"
              style={{ width: '100%' }}
              onInput={(event) => updateDraft('issuer', event.detail.value)}
            />
          </Field>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
              gap: 16,
            }}
          >
            <Field label="Client ID">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                required
                disabled={disabled}
                value={draft.clientId}
                placeholder="OAuth client ID"
                error={Boolean((submitted || draft.clientId !== '') && validation.errors.clientId)}
                supportingText={
                  submitted || draft.clientId !== '' ? validation.errors.clientId : undefined
                }
                aria-label="Client ID"
                style={{ width: '100%' }}
                onInput={(event) => updateDraft('clientId', event.detail.value)}
              />
            </Field>
            <Field label="Client Secret">
              <NativeField
                type="password"
                fullWidth
                disabled={disabled}
                value={draft.clientSecret}
                autoComplete="new-password"
                placeholder={isEdit ? 'Leave blank to keep existing secret' : 'OAuth client secret'}
                supportingText={
                  isEdit
                    ? activeProvider.hasClientSecret
                      ? 'Stored encrypted; leave blank to keep existing.'
                      : 'No secret currently stored.'
                    : 'Write-only; stored encrypted on the server.'
                }
                aria-label="Client Secret"
                onChange={(event) => updateDraft('clientSecret', event.target.value)}
              />
            </Field>
          </div>

          <Field label="Allowed domains">
            <TextField
              variant="filled"
              density={isPhone ? 'default' : 'compact'}
              disabled={disabled}
              value={draft.allowedDomainsText}
              placeholder="example.com, subsidiary.org"
              error={Boolean(validation.errors.allowedDomains)}
              supportingText={
                validation.errors.allowedDomains ??
                'Comma-separated email domains matched for email-first SSO discovery and optional auto-creation.'
              }
              aria-label="Allowed domains"
              style={{ width: '100%' }}
              onInput={(event) => updateDraft('allowedDomainsText', event.detail.value)}
            />
            {parsedDomains.domains.length > 0 && (
              <Inline gap={6} wrap style={{ marginTop: 6 }}>
                {parsedDomains.domains.map((domain) => (
                  <StatusChip key={domain} size="sm" label={domain} />
                ))}
              </Inline>
            )}
          </Field>

          <Divider />

          <Stack gap={12}>
            <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
              Role mapping (optional)
            </Typography>
            <Typography variant="labelSmall" tone="muted">
              Map identity provider groups or roles to this gate&apos;s staff role on sign-in.
            </Typography>
            <Field label="Group claim name">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                disabled={disabled}
                value={draft.roleMapClaim}
                placeholder="groups"
                supportingText="ID token claim containing group or role names (default: groups)."
                aria-label="Group claim name"
                style={{ width: '100%' }}
                onInput={(event) => updateDraft('roleMapClaim', event.detail.value)}
              />
            </Field>
            {draft.roleMapRows.length > 0 && (
              <Stack gap={8}>
                {draft.roleMapRows.map((row) => (
                  <Inline key={row.id} gap={8} align="center">
                    <TextField
                      variant="filled"
                      density={isPhone ? 'default' : 'compact'}
                      style={{ flex: 1 }}
                      disabled={disabled}
                      value={row.group}
                      placeholder="IdP group name or ID"
                      aria-label="IdP group name"
                      onInput={(event) => updateRoleRow(row.id, { group: event.detail.value })}
                    />
                    <Choice
                      value={row.role}
                      ariaLabel="Mapped gate role"
                      disabled={disabled}
                      options={ROLE_OPTIONS}
                      onChange={(next) => updateRoleRow(row.id, { role: next as SsoMappedRole })}
                    />
                    <IconButton
                      size="xs"
                      variant="standard"
                      icon={ICON_SVG.deleteOutlined}
                      aria-label="Remove role mapping"
                      disabled={disabled}
                      onClick={() => removeRoleRow(row.id)}
                    />
                  </Inline>
                ))}
              </Stack>
            )}
            <div>
              <Button
                size="s"
                variant="tonal"
                icon={ICON_SVG.add}
                disabled={disabled}
                onClick={addRoleRow}
              >
                Add role mapping
              </Button>
            </div>
          </Stack>

          <Divider />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isPhone ? '1fr' : 'minmax(0, 12rem) minmax(0, 1fr)',
              gap: 16,
            }}
          >
            <Field label="Max session age (hours)">
              <NativeField
                type="number"
                fullWidth
                min={0}
                max={MAX_SSO_AGE_HOURS}
                step={1}
                disabled={disabled}
                value={draft.maxAgeHoursText}
                error={Boolean(validation.errors.maxAgeHours)}
                supportingText={
                  validation.errors.maxAgeHours ?? `0 = IdP default (0–${MAX_SSO_AGE_HOURS})`
                }
                aria-label="Max session age in hours"
                onChange={(event) => updateDraft('maxAgeHoursText', event.target.value)}
              />
            </Field>
            <Field label="Strong ACR values (optional)">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                disabled={disabled}
                value={draft.strongAcrsText}
                placeholder="Comma-separated ACR values"
                supportingText="Optional ID token acr values treated as strong MFA for step-up."
                aria-label="Strong ACR values"
                style={{ width: '100%' }}
                onInput={(event) => updateDraft('strongAcrsText', event.detail.value)}
              />
            </Field>
          </div>

          <Divider />

          <Stack gap={10}>
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={draft.enabled}
                  disabled={disabled}
                  aria-label="Enabled"
                  onChange={(event) => updateDraft('enabled', event.detail.checked)}
                />
              }
              label={
                <span>
                  <Typography
                    as="span"
                    variant="bodyMedium"
                    style={{ fontWeight: 500, display: 'block' }}
                  >
                    Enabled
                  </Typography>
                  <Typography as="span" variant="labelSmall" tone="muted">
                    Allow staff on this gate to sign in with this provider.
                  </Typography>
                </span>
              }
            />
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={draft.passwords}
                  disabled={disabled}
                  aria-label="Allow password fallback"
                  onChange={(event) => updateDraft('passwords', event.detail.checked)}
                />
              }
              label={
                <span>
                  <Typography
                    as="span"
                    variant="bodyMedium"
                    style={{ fontWeight: 500, display: 'block' }}
                  >
                    Allow password fallback
                  </Typography>
                  <Typography as="span" variant="labelSmall" tone="muted">
                    Keep password sign-in available alongside SSO unless a staff user&apos;s SSO
                    mode is set to Required.
                  </Typography>
                </span>
              }
            />
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={draft.autoCreate}
                  disabled={disabled}
                  aria-label="Auto-create new staff on first SSO sign-in"
                  onChange={(event) => updateDraft('autoCreate', event.detail.checked)}
                />
              }
              label={
                <span>
                  <Typography
                    as="span"
                    variant="bodyMedium"
                    style={{ fontWeight: 500, display: 'block' }}
                  >
                    Auto-create new staff on first SSO sign-in
                  </Typography>
                  <Typography
                    as="span"
                    variant="labelSmall"
                    tone={validation.errors.autoCreate ? 'error' : 'muted'}
                  >
                    {validation.errors.autoCreate ??
                      'Requires at least one Allowed Domain. First-time SSO sign-ins from those domains automatically create a staff account.'}
                  </Typography>
                </span>
              }
            />
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={draft.defaultForNew}
                  disabled={disabled}
                  aria-label="Default newly invited staff to SSO"
                  onChange={(event) => updateDraft('defaultForNew', event.detail.checked)}
                />
              }
              label={
                <span>
                  <Typography
                    as="span"
                    variant="bodyMedium"
                    style={{ fontWeight: 500, display: 'block' }}
                  >
                    Default newly invited staff to SSO
                  </Typography>
                  <Typography as="span" variant="labelSmall" tone="muted">
                    Automatically associate newly added or invited staff members on this gate with
                    this provider.
                  </Typography>
                </span>
              }
            />
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={draft.showOnLogin}
                  disabled={disabled}
                  aria-label="Show button on branded gate link"
                  onChange={(event) => updateDraft('showOnLogin', event.detail.checked)}
                />
              }
              label={
                <span>
                  <Typography
                    as="span"
                    variant="bodyMedium"
                    style={{ fontWeight: 500, display: 'block' }}
                  >
                    Show button on branded ?gate= link
                  </Typography>
                  <Typography as="span" variant="labelSmall" tone="muted">
                    Shows button on this gate&apos;s branded ?gate= URL. Verified custom domains
                    always show this gate&apos;s SSO; the generic hub always uses email-first
                    discovery.
                  </Typography>
                </span>
              }
            />
          </Stack>

          <Accordion
            style={{
              backgroundColor: 'var(--mtrl-sys-color-surface-container-highest)',
              border: '1px solid var(--mtrl-sys-color-outline-variant)',
            }}
            summary={
              <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                Advanced
              </Typography>
            }
          >
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={draft.nativeGoogle}
                  disabled={disabled}
                  aria-label="Enable native Android Google Sign-In"
                  onChange={(event) => updateDraft('nativeGoogle', event.detail.checked)}
                />
              }
              label={
                <span>
                  <Typography
                    as="span"
                    variant="bodyMedium"
                    style={{ fontWeight: 500, display: 'block' }}
                  >
                    Enable native Android Google Sign-In
                  </Typography>
                  <Typography as="span" variant="labelSmall" tone="muted">
                    Only for self-built Android apps using the same Google Cloud project and signing
                    certificate. Standard Android builds sign in through the browser OIDC flow
                    automatically.
                  </Typography>
                </span>
              }
            />
          </Accordion>

          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}

interface ApplyAllSsoDialogProps {
  provider: GateSsoProvider | null;
  gapi: GateApi;
  onClose: () => void;
  onApplied: (updatedCount: number, mode: 'optional' | 'required', providerName: string) => void;
}

function ApplyAllSsoDialog({ provider, gapi, onClose, onApplied }: ApplyAllSsoDialogProps) {
  const pageDisabled = usePageDisabled();
  const [mode, setMode] = useState<'optional' | 'required'>('optional');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!provider) return;
    setMode('optional');
    setBusy(false);
    setError('');
  }, [provider]);

  useBackLayer(provider !== null, () => {
    if (!busy) onClose();
  });

  const apply = async () => {
    if (!provider || busy) return;
    setBusy(true);
    setError('');
    try {
      const reply = await gapi<{ ok: true; updatedCount: number; users: GateUser[] }>(
        'POST',
        `/sso/${encodeURIComponent(provider.id)}/apply-all`,
        { ssoMode: mode },
      );
      onApplied(reply.updatedCount, mode, provider.name);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <OverlayHost open={provider !== null}>
      <Dialog
        open
        headline={`Apply "${provider?.name ?? ''}" to all staff?`}
        size="medium"
        noCloseOnScrimClick
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          if (!busy) onClose();
        }}
        actions={
          <>
            <Button variant="text" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="filled"
              className={mode === 'required' ? 'dk-tone-warning' : undefined}
              loading={busy}
              disabled={pageDisabled}
              onClick={() => {
                void apply();
              }}
            >
              Apply to all staff
            </Button>
          </>
        }
      >
        <Stack gap={16}>
          <Typography variant="bodyMedium" tone="muted">
            Choose how Single Sign-On should be configured for all staff and administrators on this
            gate. Resident Portal accounts are never affected.
          </Typography>
          <Radios
            aria-label="SSO enforcement mode"
            value={mode}
            disabled={busy || pageDisabled}
            onChange={(event) =>
              setMode(event.detail.value === 'required' ? 'required' : 'optional')
            }
          >
            <Radio value="optional" label="Optional" disabled={busy || pageDisabled} />
            <Radio value="required" label="Required" disabled={busy || pageDisabled} />
          </Radios>
          <Typography variant="labelSmall" tone="muted">
            {mode === 'optional'
              ? 'Staff see this provider when entering their email and may still sign in with a password or passkey.'
              : 'Password sign-in is disabled for staff on this gate; they must sign in with SSO (or a passkey).'}
          </Typography>
          <Alert severity="warning">
            {mode === 'required'
              ? 'Make sure you have run Test discovery and confirmed your own SSO or passkey sign-in works before requiring SSO for all staff, to avoid locking yourself out.'
              : 'This updates the SSO provider and mode for every staff & admin account on this gate.'}
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}

export interface GateSsoCardProps {
  gapi: GateApi;
  providers: GateSsoProvider[];
  callbackBaseUrl: string;
  loading: boolean;
  loadError: string;
  onReloadSso: () => Promise<void>;
  onUsersChanged: () => void;
}

/**
 * Admin-only per-gate OpenID Connect (OIDC) Single Sign-On management section (flat inside System Settings accordion).
 */
export function GateSsoCard({
  gapi,
  providers,
  callbackBaseUrl,
  loading,
  loadError,
  onReloadSso,
  onUsersChanged,
}: GateSsoCardProps) {
  const isAdmin = useIsAdmin();
  const pageDisabled = usePageDisabled();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<GateSsoProvider | null>(null);
  const [applyTarget, setApplyTarget] = useState<GateSsoProvider | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, GateSsoTestReply>>({});
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();

  if (!isAdmin) return null;

  const openCreate = () => {
    setError('');
    setFeedback('');
    setEditingProvider(null);
    setEditorOpen(true);
  };

  const openEdit = (provider: GateSsoProvider) => {
    setError('');
    setFeedback('');
    setEditingProvider(provider);
    setEditorOpen(true);
  };

  const testProvider = async (provider: GateSsoProvider) => {
    setTestingId(provider.id);
    setError('');
    setFeedback('');
    try {
      const reply = await gapi<GateSsoTestReply>(
        'POST',
        `/sso/${encodeURIComponent(provider.id)}/test`,
        {},
      );
      setTestResults((cur) => ({ ...cur, [provider.id]: reply }));
      await onReloadSso();
    } catch (err) {
      setTestResults((cur) => ({ ...cur, [provider.id]: { ok: false, error: errorText(err) } }));
    } finally {
      setTestingId(null);
    }
  };

  const deleteProvider = async (provider: GateSsoProvider) => {
    if (
      !(await confirm({
        title: `Delete SSO provider "${provider.name}"?`,
        action: 'Delete',
        color: 'red',
        body: 'Removes this provider from the gate and clears its assignment from any staff accounts using it. Linked staff may need a password or passkey to sign in.',
      }))
    )
      return;
    setDeletingId(provider.id);
    setError('');
    setFeedback('');
    try {
      await gapi<{ ok: true }>('DELETE', `/sso/${encodeURIComponent(provider.id)}`);
      setTestResults((cur) => {
        const next = { ...cur };
        delete next[provider.id];
        return next;
      });
      await onReloadSso();
      onUsersChanged();
      setFeedback(`Deleted "${provider.name}".`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Stack gap={16}>
      {dialog}
      <ProviderEditorDialog
        open={editorOpen}
        provider={editingProvider}
        callbackBaseUrl={callbackBaseUrl}
        gapi={gapi}
        onClose={() => setEditorOpen(false)}
        onSaved={async (saved, created) => {
          await onReloadSso();
          setFeedback(created ? `Created "${saved.name}".` : `Saved "${saved.name}".`);
        }}
      />
      <ApplyAllSsoDialog
        provider={applyTarget}
        gapi={gapi}
        onClose={() => setApplyTarget(null)}
        onApplied={(updatedCount, mode, providerName) => {
          onUsersChanged();
          setFeedback(
            `Applied "${providerName}" (${mode === 'required' ? 'Required' : 'Optional'}) to ${updatedCount} staff account${updatedCount === 1 ? '' : 's'}.`,
          );
        }}
      />

      <Inline gap={16} align="center" justify="space-between" wrap>
        <div style={{ flex: '1 1 18rem', minWidth: 0 }}>
          <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
            Single Sign-On (OIDC)
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Configure OpenID Connect providers (Google Workspace, Microsoft Entra ID, Okta, or
            custom OIDC) for
            <strong> staff and administrators</strong> on this gate. Resident Portal accounts are
            not affected.
          </Typography>
        </div>
        <Button variant="filled" icon={ICON_SVG.add} disabled={pageDisabled} onClick={openCreate}>
          Add provider
        </Button>
      </Inline>

      {loadError && <Alert severity="error">{loadError}</Alert>}
      {feedback && (
        <Alert severity="success" onClose={() => setFeedback('')}>
          {feedback}
        </Alert>
      )}
      {error && (
        <Alert severity="error" onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {!loading && providers.length === 0 ? (
        <Typography variant="bodyMedium" tone="muted">
          No per-gate SSO providers configured yet. Add a provider to enable email-first SSO sign-in
          for staff.
        </Typography>
      ) : (
        <Stack gap={12}>
          {providers.map((provider) => {
            const testResult = testResults[provider.id];
            const isBusy = testingId === provider.id || deletingId === provider.id || pageDisabled;
            return (
              <Surface key={provider.id} level={2} radius="lg" pad={16}>
                <Stack gap={10}>
                  <Inline gap={8} align="center" justify="space-between" wrap>
                    <Inline gap={6} align="center" wrap style={{ minWidth: 0 }}>
                      <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                        {provider.name}
                      </Typography>
                      <IssuerChip issuer={provider.issuer} />
                      <StatusChip
                        size="sm"
                        tone={provider.enabled ? 'success' : 'neutral'}
                        label={provider.enabled ? 'Enabled' : 'Disabled'}
                      />
                      <StatusChip
                        size="sm"
                        label={provider.showOnLogin ? 'Show on login' : 'Email-first reveal'}
                      />
                      {provider.autoCreate && <StatusChip size="sm" label="Auto-create" />}
                      {provider.defaultForNew && <StatusChip size="sm" label="Default for new" />}
                      {!provider.passwords && (
                        <StatusChip size="sm" tone="warning" label="No passwords" />
                      )}
                      {provider.nativeGoogle && <StatusChip size="sm" label="Native Google" />}
                    </Inline>
                    <Inline gap={4} style={{ flexShrink: 0 }}>
                      <ProviderActionButton
                        icon={ICON_SVG.editOutlined}
                        label={`Edit ${provider.name}`}
                        tip={`Edit ${provider.name}`}
                        disabled={isBusy}
                        onClick={() => openEdit(provider)}
                      />
                      <ProviderActionButton
                        icon={ICON_SVG.deleteOutlined}
                        label={`Delete ${provider.name}`}
                        tip={`Delete ${provider.name}`}
                        tone="error"
                        disabled={isBusy}
                        onClick={() => {
                          void deleteProvider(provider);
                        }}
                      />
                    </Inline>
                  </Inline>

                  {provider.allowedDomains.length > 0 ? (
                    <Inline gap={6} align="center" wrap>
                      <Typography as="span" variant="labelSmall" tone="muted">
                        Allowed domains:
                      </Typography>
                      {provider.allowedDomains.map((domain) => (
                        <StatusChip key={domain} size="sm" label={domain} />
                      ))}
                    </Inline>
                  ) : (
                    <Typography variant="labelSmall" tone="muted">
                      No allowed domains configured (manual staff assignment or account linking
                      only).
                    </Typography>
                  )}

                  <RedirectUrisDisplay provider={provider} />

                  <Inline gap={8} align="center" wrap style={{ paddingTop: 2 }}>
                    <Button
                      size="s"
                      variant="tonal"
                      loading={testingId === provider.id}
                      disabled={pageDisabled || deletingId === provider.id}
                      onClick={() => {
                        void testProvider(provider);
                      }}
                    >
                      Test Discovery
                    </Button>
                    <ApplyAllButton
                      enabled={provider.enabled}
                      disabled={!provider.enabled || isBusy}
                      onClick={() => setApplyTarget(provider)}
                    />
                    {provider.testedAt && !testResult && (
                      <Typography as="span" variant="labelSmall" tone="muted">
                        Last tested: {fmtTime(provider.testedAt)}
                      </Typography>
                    )}
                  </Inline>

                  {testResult && <DiscoveryDiagnostics result={testResult} />}
                </Stack>
              </Surface>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}
