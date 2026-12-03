/**
 * @module web/ui/settings/GateSsoCard
 *
 * Admin-only System Settings card for managing per-gate OpenID Connect (OIDC) Single Sign-On providers
 * for staff & administrators (never Resident Portal accounts).
 */
import { useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type {
  GateSsoProvider,
  GateSsoTestReply,
  GateUser,
  SsoMappedRole,
} from '../types.ts';
import { errorText, useIsAdmin, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { Choice, Field } from '../panes/fields.tsx';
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

interface CopyUriChipProps {
  uri: string;
  label?: string;
}

function CopyUriChip({ uri, label = 'Redirect URI' }: CopyUriChipProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => { clearTimeout(timerRef.current); }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopyError('');
      setCopied(true);
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError('Copy failed — select and copy the Redirect URI manually.');
    }
  };

  return (
    <Stack spacing={0.5}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="caption" color="text.secondary">{label}:</Typography>
        <Tooltip title={copied ? 'Copied!' : 'Click to copy Redirect URI for your identity provider'}>
          <Chip
            size="small"
            variant="outlined"
            color={copied ? 'success' : 'default'}
            icon={copied ? <CheckIcon fontSize="small" /> : <ContentCopyOutlinedIcon fontSize="small" />}
            label={uri}
            onClick={() => void copy()}
            sx={{
              maxWidth: '100%',
              '& .MuiChip-label': {
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              },
            }}
          />
        </Tooltip>
      </Stack>
      {copyError && <Typography variant="caption" color="error">{copyError}</Typography>}
    </Stack>
  );
}

interface RedirectUrisDisplayProps {
  provider: Pick<GateSsoProvider, 'redirectUri' | 'redirectUris'>;
}

function RedirectUrisDisplay({ provider }: RedirectUrisDisplayProps) {
  const uris = resolveProviderRedirectUris(provider);
  const [copiedUri, setCopiedUri] = useState('');
  const [copyError, setCopyError] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => { clearTimeout(timerRef.current); }, []);

  if (uris.length === 0) return null;
  if (uris.length === 1) return <CopyUriChip uri={uris[0]} />;

  const copy = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopyError('');
      setCopiedUri(uri);
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedUri(''), 2000);
    } catch {
      setCopyError('Copy failed — select and copy the Redirect URI manually.');
    }
  };

  return (
    <Stack spacing={0.75}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
        Redirect URIs (register all {uris.length} in your identity provider):
      </Typography>
      <Stack spacing={0.75}>
        {uris.map((uri) => {
          const isCopied = copiedUri === uri;
          return (
            <Paper
              key={uri}
              elevation={0}
              sx={{
                px: 1.25,
                py: 0.75,
                borderRadius: 1.5,
                bgcolor: 'var(--md-surface-lowest)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1,
              }}
            >
              <Typography
                variant="caption"
                component="code"
                sx={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: '0.75rem',
                  wordBreak: 'break-all',
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {uri}
              </Typography>
              <Button
                size="small"
                variant="outlined"
                color={isCopied ? 'success' : 'primary'}
                startIcon={isCopied ? <CheckIcon fontSize="small" /> : <ContentCopyOutlinedIcon fontSize="small" />}
                aria-label={`Copy redirect URI ${uri}`}
                sx={{ flexShrink: 0, py: 0.25, px: 1.25, minWidth: 'auto' }}
                onClick={() => void copy(uri)}
              >
                {isCopied ? 'Copied' : 'Copy'}
              </Button>
            </Paper>
          );
        })}
      </Stack>
      {copyError && <Typography variant="caption" color="error">{copyError}</Typography>}
    </Stack>
  );
}

function DiscoveryDiagnostics({ result }: { result: GateSsoTestReply }) {
  if (!result.ok) {
    return (
      <Alert severity="error" sx={{ py: 0.5 }}>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          Discovery failed: {result.error || 'Could not reach OpenID Connect discovery document.'}
        </Typography>
      </Alert>
    );
  }
  return (
    <Alert severity={result.issuerMatch === false ? 'warning' : 'success'} sx={{ py: 0.5 }}>
      <Stack spacing={0.25}>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          Discovery succeeded
          {result.issuerMatch !== undefined ? ` · Issuer match: ${result.issuerMatch ? 'Yes' : 'No'}` : ''}
          {result.jwksCount !== undefined ? ` · Signing keys: ${result.jwksCount}` : ''}
        </Typography>
        {result.issuer && (
          <Typography variant="caption" sx={{ wordBreak: 'break-all' }}>
            Issuer: <code>{result.issuer}</code>
          </Typography>
        )}
        {result.authorizationEndpoint && (
          <Typography variant="caption" sx={{ wordBreak: 'break-all' }}>
            Authorization: <code>{result.authorizationEndpoint}</code>
          </Typography>
        )}
        {result.tokenEndpoint && (
          <Typography variant="caption" sx={{ wordBreak: 'break-all' }}>
            Token: <code>{result.tokenEndpoint}</code>
          </Typography>
        )}
        {result.testedAt && (
          <Typography variant="caption" color="text.secondary">
            Tested {fmtTime(result.testedAt)}
          </Typography>
        )}
      </Stack>
    </Alert>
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

  useBackLayer(open, () => { if (!busy && !testing) onClose(); });

  const validation = validateProviderDraft(draft);
  const parsedDomains = parseDomainList(draft.allowedDomainsText);
  const activePresetInfo = selectedPreset ? SSO_PRESETS.find((p) => p.key === selectedPreset) : null;
  const showEntraWarning = selectedPreset === 'entra' || isEntraIssuer(draft.issuer);

  const updateDraft = <K extends keyof GateSsoProviderDraft>(key: K, value: GateSsoProviderDraft[K]) => {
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
      } else {
        const reply = await gapi<{ provider: GateSsoProvider }>('POST', '/sso', payload);
        setCreatedProvider(reply.provider);
        setDraft(providerToDraft(reply.provider));
        setSubmitted(false);
        await onSaved(reply.provider, true);
      }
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

  return (
    <Dialog
      open={open}
      onClose={() => { if (!busy && !testing) onClose(); }}
      fullWidth
      maxWidth="sm"
      scroll="paper"
    >
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="h6" component="span">
          {createdProvider
            ? `SSO Provider Created: ${createdProvider.name}`
            : provider
              ? `Edit SSO Provider: ${provider.name}`
              : 'Add SSO Provider'}
        </Typography>
        <IconButton size="small" aria-label="Close" disabled={busy || testing} onClick={onClose}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {createdProvider && (
            <Alert severity="success">
              <Stack spacing={1}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {resolveProviderRedirectUris(createdProvider).length > 1
                    ? 'Provider saved. Copy every Redirect URI below into your identity provider\'s OAuth app settings, then run Test discovery.'
                    : 'Provider saved. Copy this Redirect URI into your identity provider\'s OAuth app settings, then run Test discovery.'}
                </Typography>
                <RedirectUrisDisplay provider={createdProvider} />
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    variant="outlined"
                    loading={testing}
                    disabled={busy}
                    onClick={() => void runDiscoveryTest()}
                  >
                    Test discovery
                  </Button>
                </Stack>
              </Stack>
            </Alert>
          )}

          {testResult && <DiscoveryDiagnostics result={testResult} />}

          {activeProvider && !createdProvider && (
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
              <RedirectUrisDisplay provider={activeProvider} />
            </Paper>
          )}

          {!activeProvider && callbackBaseUrl && (
            <Typography variant="caption" color="text.secondary">
              Your exact Redirect URI (under <code>{callbackBaseUrl}</code>) will be shown immediately after you create this provider.
            </Typography>
          )}

          {!activeProvider && (
            <Stack spacing={1}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>Quick presets</Typography>
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {SSO_PRESETS.map((preset) => (
                  <Button
                    key={preset.key}
                    size="small"
                    variant={selectedPreset === preset.key ? 'contained' : 'outlined'}
                    disabled={busy}
                    onClick={() => {
                      setSelectedPreset(preset.key);
                      setDraft((cur) => applySsoPreset(cur, preset.key));
                    }}
                  >
                    {preset.label}
                  </Button>
                ))}
              </Stack>
              {activePresetInfo && (
                <Typography variant="caption" color="text.secondary">{activePresetInfo.helper}</Typography>
              )}
            </Stack>
          )}

          {showEntraWarning && (
            <Alert severity="info" sx={{ py: 0.5 }}>
              Microsoft Entra ID requires your specific tenant ID in the issuer URL
              (<code>https://login.microsoftonline.com/&lt;tenant-id&gt;/v2.0</code>). Do not use <code>/common</code>,{' '}
              <code>/organizations</code>, or <code>/consumers</code>.
            </Alert>
          )}

          <Field label="Display name">
            <TextField
              size="small"
              fullWidth
              required
              disabled={busy}
              value={draft.name}
              placeholder="Google Workspace"
              error={Boolean((submitted || draft.name !== '') && validation.errors.name)}
              helperText={(submitted || draft.name !== '') ? validation.errors.name : 'Shown on the "Sign in with …" button.'}
              slotProps={{ htmlInput: { 'aria-label': 'Display name' } }}
              onChange={(event) => updateDraft('name', event.target.value)}
            />
          </Field>

          <Field label="Issuer URL">
            <TextField
              size="small"
              fullWidth
              required
              disabled={busy}
              value={draft.issuer}
              placeholder="https://accounts.google.com"
              error={Boolean((submitted || draft.issuer !== '') && validation.errors.issuer)}
              helperText={(submitted || draft.issuer !== '') ? validation.errors.issuer : 'HTTPS OpenID Connect Discovery issuer URL.'}
              slotProps={{ htmlInput: { 'aria-label': 'Issuer URL' } }}
              onChange={(event) => updateDraft('issuer', event.target.value)}
            />
          </Field>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Box sx={{ flex: 1 }}>
              <Field label="Client ID">
                <TextField
                  size="small"
                  fullWidth
                  required
                  disabled={busy}
                  value={draft.clientId}
                  placeholder="OAuth client ID"
                  error={Boolean((submitted || draft.clientId !== '') && validation.errors.clientId)}
                  helperText={(submitted || draft.clientId !== '') ? validation.errors.clientId : undefined}
                  slotProps={{ htmlInput: { 'aria-label': 'Client ID' } }}
                  onChange={(event) => updateDraft('clientId', event.target.value)}
                />
              </Field>
            </Box>
            <Box sx={{ flex: 1 }}>
              <Field label="Client Secret">
                <TextField
                  size="small"
                  type="password"
                  fullWidth
                  disabled={busy}
                  value={draft.clientSecret}
                  autoComplete="new-password"
                  placeholder={isEdit ? 'Leave blank to keep existing secret' : 'OAuth client secret'}
                  helperText={
                    isEdit
                      ? (activeProvider.hasClientSecret ? 'Stored encrypted; leave blank to keep existing.' : 'No secret currently stored.')
                      : 'Write-only; stored encrypted on the server.'
                  }
                  slotProps={{ htmlInput: { 'aria-label': 'Client Secret' } }}
                  onChange={(event) => updateDraft('clientSecret', event.target.value)}
                />
              </Field>
            </Box>
          </Stack>

          <Field label="Allowed domains">
            <TextField
              size="small"
              fullWidth
              disabled={busy}
              value={draft.allowedDomainsText}
              placeholder="example.com, subsidiary.org"
              error={Boolean(validation.errors.allowedDomains)}
              helperText={
                validation.errors.allowedDomains
                ?? 'Comma-separated email domains matched for email-first SSO discovery and optional auto-creation.'
              }
              slotProps={{ htmlInput: { 'aria-label': 'Allowed domains' } }}
              onChange={(event) => updateDraft('allowedDomainsText', event.target.value)}
            />
            {parsedDomains.domains.length > 0 && (
              <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', mt: 0.75 }}>
                {parsedDomains.domains.map((domain) => (
                  <Chip key={domain} size="small" variant="outlined" label={domain} />
                ))}
              </Stack>
            )}
          </Field>

          <Divider />

          <Stack spacing={1.5}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Role mapping (optional)</Typography>
            <Typography variant="caption" color="text.secondary">
              Map identity provider groups or roles to this gate&apos;s staff role on sign-in.
            </Typography>
            <Field label="Group claim name">
              <TextField
                size="small"
                fullWidth
                disabled={busy}
                value={draft.roleMapClaim}
                placeholder="groups"
                helperText="ID token claim containing group or role names (default: groups)."
                slotProps={{ htmlInput: { 'aria-label': 'Group claim name' } }}
                onChange={(event) => updateDraft('roleMapClaim', event.target.value)}
              />
            </Field>
            {draft.roleMapRows.length > 0 && (
              <Stack spacing={1}>
                {draft.roleMapRows.map((row) => (
                  <Stack key={row.id} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <TextField
                      size="small"
                      sx={{ flex: 1 }}
                      disabled={busy}
                      value={row.group}
                      placeholder="IdP group name or ID"
                      slotProps={{ htmlInput: { 'aria-label': 'IdP group name' } }}
                      onChange={(event) => updateRoleRow(row.id, { group: event.target.value })}
                    />
                    <Choice
                      value={row.role}
                      ariaLabel="Mapped gate role"
                      disabled={busy}
                      options={ROLE_OPTIONS}
                      onChange={(next) => updateRoleRow(row.id, { role: next as SsoMappedRole })}
                    />
                    <IconButton
                      size="small"
                      aria-label="Remove role mapping"
                      disabled={busy}
                      onClick={() => removeRoleRow(row.id)}
                    >
                      <DeleteOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                ))}
              </Stack>
            )}
            <Box>
              <Button size="small" startIcon={<AddIcon />} disabled={busy} onClick={addRoleRow}>
                Add role mapping
              </Button>
            </Box>
          </Stack>

          <Divider />

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Box sx={{ flex: '0 1 12rem' }}>
              <Field label="Max session age (hours)">
                <TextField
                  size="small"
                  type="number"
                  fullWidth
                  disabled={busy}
                  value={draft.maxAgeHoursText}
                  error={Boolean(validation.errors.maxAgeHours)}
                  helperText={validation.errors.maxAgeHours ?? `0 = IdP default (0–${MAX_SSO_AGE_HOURS})`}
                  slotProps={{ htmlInput: { min: 0, max: MAX_SSO_AGE_HOURS, step: 1, 'aria-label': 'Max session age in hours' } }}
                  onChange={(event) => updateDraft('maxAgeHoursText', event.target.value)}
                />
              </Field>
            </Box>
            <Box sx={{ flex: 1 }}>
              <Field label="Strong ACR values (optional)">
                <TextField
                  size="small"
                  fullWidth
                  disabled={busy}
                  value={draft.strongAcrsText}
                  placeholder="Comma-separated ACR values"
                  helperText="Optional ID token acr values treated as strong MFA for step-up."
                  slotProps={{ htmlInput: { 'aria-label': 'Strong ACR values' } }}
                  onChange={(event) => updateDraft('strongAcrsText', event.target.value)}
                />
              </Field>
            </Box>
          </Stack>

          <Divider />

          <Stack spacing={1}>
            <FormControlLabel
              control={
                <Switch
                  checked={draft.enabled}
                  disabled={busy}
                  onChange={(_, checked) => updateDraft('enabled', checked)}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Enabled</Typography>
                  <Typography variant="caption" color="text.secondary">Allow staff on this gate to sign in with this provider.</Typography>
                </Box>
              }
            />
            <FormControlLabel
              control={
                <Switch
                  checked={draft.passwords}
                  disabled={busy}
                  onChange={(_, checked) => updateDraft('passwords', checked)}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Allow password fallback</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Keep password sign-in available alongside SSO unless a staff user&apos;s SSO mode is set to Required.
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              control={
                <Switch
                  checked={draft.autoCreate}
                  disabled={busy}
                  onChange={(_, checked) => updateDraft('autoCreate', checked)}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Auto-create new staff on first SSO sign-in</Typography>
                  <Typography variant="caption" color={validation.errors.autoCreate ? 'error' : 'text.secondary'}>
                    {validation.errors.autoCreate
                      ?? 'Requires at least one Allowed Domain. First-time SSO sign-ins from those domains automatically create a staff account.'}
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              control={
                <Switch
                  checked={draft.defaultForNew}
                  disabled={busy}
                  onChange={(_, checked) => updateDraft('defaultForNew', checked)}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Default newly invited staff to SSO</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Automatically associate newly added or invited staff members on this gate with this provider.
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              control={
                <Switch
                  checked={draft.showOnLogin}
                  disabled={busy}
                  onChange={(_, checked) => updateDraft('showOnLogin', checked)}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Show button on branded ?gate= link</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Shows button on this gate&apos;s branded ?gate= URL. Verified custom domains always show this gate&apos;s SSO; the generic hub always uses email-first discovery.
                  </Typography>
                </Box>
              }
            />
          </Stack>

          <Accordion variant="outlined" disableGutters>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>Advanced</Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ pt: 0 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.nativeGoogle}
                    disabled={busy}
                    onChange={(_, checked) => updateDraft('nativeGoogle', checked)}
                  />
                }
                label={
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>Enable native Android Google Sign-In</Typography>
                    <Typography variant="caption" color="text.secondary">
                      Only for self-built Android apps using the same Google Cloud project and signing certificate.
                      Standard Android builds sign in through the browser OIDC flow automatically.
                    </Typography>
                  </Box>
                }
              />
            </AccordionDetails>
          </Accordion>

          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={busy || testing}>
          {createdProvider ? 'Done' : 'Cancel'}
        </Button>
        <Button
          variant="contained"
          loading={busy}
          disabled={testing || !validation.valid}
          onClick={() => void save()}
        >
          {activeProvider ? 'Save changes' : 'Create provider'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface ApplyAllSsoDialogProps {
  provider: GateSsoProvider | null;
  gapi: GateApi;
  onClose: () => void;
  onApplied: (updatedCount: number, mode: 'optional' | 'required', providerName: string) => void;
}

function ApplyAllSsoDialog({ provider, gapi, onClose, onApplied }: ApplyAllSsoDialogProps) {
  const [mode, setMode] = useState<'optional' | 'required'>('optional');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!provider) return;
    setMode('optional');
    setBusy(false);
    setError('');
  }, [provider]);

  useBackLayer(provider !== null, () => { if (!busy) onClose(); });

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
    <Dialog open={provider !== null} onClose={() => { if (!busy) onClose(); }} fullWidth maxWidth="xs">
      <DialogTitle>Apply &ldquo;{provider?.name}&rdquo; to all staff?</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Choose how Single Sign-On should be configured for all staff and administrators on this gate. Resident Portal
            accounts are never affected.
          </Typography>
          <RadioGroup
            value={mode}
            onChange={(event) => setMode(event.target.value === 'required' ? 'required' : 'optional')}
          >
            <FormControlLabel
              value="optional"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Optional</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Staff see this provider when entering their email and may still sign in with a password or passkey.
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              value="required"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>Required</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Password sign-in is disabled for staff on this gate; they must sign in with SSO (or a passkey).
                  </Typography>
                </Box>
              }
            />
          </RadioGroup>
          <Alert severity="warning">
            {mode === 'required'
              ? 'Make sure you have run Test discovery and confirmed your own SSO or passkey sign-in works before requiring SSO for all staff, to avoid locking yourself out.'
              : 'This updates the SSO provider and mode for every staff & admin account on this gate.'}
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button
          variant="contained"
          color={mode === 'required' ? 'warning' : 'primary'}
          loading={busy}
          onClick={() => void apply()}
        >
          Apply to all staff
        </Button>
      </DialogActions>
    </Dialog>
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
 * Admin-only per-gate OpenID Connect (OIDC) Single Sign-On management card.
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
    if (!await confirm({
      title: `Delete SSO provider "${provider.name}"?`,
      action: 'Delete',
      color: 'red',
      body: 'Removes this provider from the gate and clears its assignment from any staff accounts using it. Linked staff may need a password or passkey to sign in.',
    })) return;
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
    <Card>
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
      <CardContent>
        <Stack spacing={2}>
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Box>
              <Typography variant="h6" component="h2">Single Sign-On (OIDC)</Typography>
              <Typography variant="body2" color="text.secondary">
                Configure OpenID Connect providers (Google Workspace, Microsoft Entra ID, Okta, or custom OIDC) for
                <strong> staff and administrators</strong> on this gate. Resident Portal accounts are not affected.
              </Typography>
            </Box>
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
              Add provider
            </Button>
          </Stack>

          {loadError && <Alert severity="error">{loadError}</Alert>}
          {feedback && <Alert severity="success" onClose={() => setFeedback('')}>{feedback}</Alert>}
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

          {!loading && providers.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No per-gate SSO providers configured yet. Add a provider to enable email-first SSO sign-in for staff.
            </Typography>
          ) : (
            <Stack spacing={1.5}>
              {providers.map((provider) => {
                const testResult = testResults[provider.id];
                const isBusy = testingId === provider.id || deletingId === provider.id;
                return (
                  <Paper key={provider.id} elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
                    <Stack spacing={1.25}>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
                          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{provider.name}</Typography>
                          <Tooltip title={provider.issuer}>
                            <Chip size="small" variant="outlined" label={extractIssuerHost(provider.issuer)} />
                          </Tooltip>
                          <Chip
                            size="small"
                            color={provider.enabled ? 'success' : 'default'}
                            label={provider.enabled ? 'Enabled' : 'Disabled'}
                          />
                          <Chip
                            size="small"
                            variant="outlined"
                            label={provider.showOnLogin ? 'Show on login' : 'Email-first reveal'}
                          />
                          {provider.autoCreate && <Chip size="small" variant="outlined" label="Auto-create" />}
                          {provider.defaultForNew && <Chip size="small" variant="outlined" label="Default for new" />}
                          {!provider.passwords && <Chip size="small" variant="outlined" color="warning" label="No passwords" />}
                          {provider.nativeGoogle && <Chip size="small" variant="outlined" label="Native Google" />}
                        </Stack>
                        <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                          <Tooltip title={`Edit ${provider.name}`}>
                            <span>
                              <IconButton size="small" aria-label={`Edit ${provider.name}`} disabled={isBusy} onClick={() => openEdit(provider)}>
                                <EditOutlinedIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title={`Delete ${provider.name}`}>
                            <span>
                              <IconButton size="small" color="error" aria-label={`Delete ${provider.name}`} disabled={isBusy} onClick={() => void deleteProvider(provider)}>
                                <DeleteOutlinedIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Stack>
                      </Stack>

                      {provider.allowedDomains.length > 0 ? (
                        <Stack direction="row" spacing={0.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <Typography variant="caption" color="text.secondary">Allowed domains:</Typography>
                          {provider.allowedDomains.map((domain) => (
                            <Chip key={domain} size="small" variant="outlined" label={domain} />
                          ))}
                        </Stack>
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          No allowed domains configured (manual staff assignment or account linking only).
                        </Typography>
                      )}

                      <RedirectUrisDisplay provider={provider} />

                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', pt: 0.25 }}>
                        <Button
                          size="small"
                          variant="outlined"
                          loading={testingId === provider.id}
                          disabled={deletingId === provider.id}
                          onClick={() => void testProvider(provider)}
                        >
                          Test Discovery
                        </Button>
                        <Tooltip title={provider.enabled ? 'Set SSO mode for all staff on this gate' : 'Enable this provider before applying to all staff'}>
                          <span>
                            <Button
                              size="small"
                              variant="outlined"
                              disabled={!provider.enabled || isBusy}
                              onClick={() => setApplyTarget(provider)}
                            >
                              Apply to all staff
                            </Button>
                          </span>
                        </Tooltip>
                        {provider.testedAt && !testResult && (
                          <Typography variant="caption" color="text.secondary">
                            Last tested: {fmtTime(provider.testedAt)}
                          </Typography>
                        )}
                      </Stack>

                      {testResult && <DiscoveryDiagnostics result={testResult} />}
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
