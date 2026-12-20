import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Link,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import type { ApiKeyInfo, GateRole } from '../../types.ts';
import { errorText, type GateApi } from '../../api.ts';
import { fmtTime, roleColor, roleLabel } from '../../format.ts';
import { Choice, Field } from '../../panes/fields.tsx';
import { useConfirm } from '../../Confirm.tsx';
import { HelpTip } from '../../HelpTip.tsx';
import { RoleSelect } from './shared.tsx';

interface ApiKeysCardProps {
  phone: string;
  gapi: GateApi;
}

const SCOPE_PRESETS: Record<string, { label: string; scopes: string[] | null; minRole?: GateRole }> = {
  full: { label: 'Full role access', scopes: null },
  mcpRead: {
    label: 'MCP Read-Only',
    scopes: ['gate:read', 'directory:read', 'transactions:read', 'insights:read', 'history:read', 'settings:read', 'relays:read', 'schedules:read', 'cameras:read'],
  },
  mcpStaging: {
    label: 'MCP Working-Copy Staging (no Send/Relays)',
    scopes: ['gate:read', 'directory:read', 'directory:write', 'transactions:read', 'insights:read', 'history:read', 'settings:read', 'settings:write', 'relays:read', 'schedules:read', 'cameras:read', 'gate:pull'],
    minRole: 'editor',
  },
};

/**
 * API keys for scripts and other systems (admins). A key belongs to this gate, not to a person; it is shown once when
 * created and works only on this gate's routes, with its own role. Revoking stops it at once.
 *
 * @param props - Component props.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @returns Rendered React element.
 */
export function ApiKeysCard({ phone, gapi }: ApiKeysCardProps) {
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [form, setForm] = useState({ name: '', role: 'readonly' as GateRole, expiresDays: '0', scopePreset: 'full' });
  const [created, setCreated] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();
  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const reply = await gapi<{ apiKeys: ApiKeyInfo[] }>('GET', '/api-keys');
      if (reqId.current === id) { setKeys(reply.apiKeys); setError(''); }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => { reqId.current++; };
  }, [load]);
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const preset = SCOPE_PRESETS[form.scopePreset] || SCOPE_PRESETS.full;
      const body: Record<string, unknown> = { name: form.name, role: form.role, expiresDays: Number(form.expiresDays) };
      if (preset.scopes) body.scopes = preset.scopes;
      const reply = await gapi<{ key: string; apiKey: ApiKeyInfo }>('POST', '/api-keys', body);
      setCreated({ key: reply.key, name: reply.apiKey.name });
      setForm({ name: '', role: 'readonly', expiresDays: '0', scopePreset: 'full' });
      setInfo('');
      await load();
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (apiKey: ApiKeyInfo) => {
    if (busy) return;
    if (!await confirm({ title: `Revoke the API key "${apiKey.name}"?`, action: 'Revoke', color: 'red',
      body: 'Anything using it stops working at once. This can\'t be undone; create a new key if needed.' })) return;
    setBusy(true);
    setError('');
    try {
      setKeys((await gapi<{ apiKeys: ApiKeyInfo[] }>('DELETE', `/api-keys/${encodeURIComponent(apiKey.id)}`)).apiKeys);
      setInfo(`Revoked "${apiKey.name}".`);
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.key);
      setError('');
      setInfo('Copied.');
    } catch {
      setError('Copy failed: select the key and copy it.');
    }
  };
  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2" sx={{ display: 'flex', alignItems: 'center' }}>
            API keys<HelpTip of="apiKeys" />
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Keys let scripts and other systems use this gate&apos;s API without a username or password. A key belongs to the gate (it keeps working if
            the person who made it leaves) and works only on this gate. <strong>Read only</strong> keys can view and pull; <strong>Editor</strong> keys can edit
            the working copy; <strong>Admin</strong> keys can also send. No key can change the gate login, users, API keys, or delete the gate&apos;s data. Send it as the header{' '}
            <code>Authorization: Bearer &lt;key&gt;</code> to <code>/api/gates/{phone}/…</code>.{' '}
            <Link href="/api/docs" target="_blank" rel="noopener">API documentation ↗</Link> (try calls there with a key).
          </Typography>
          {created && (
            <Alert severity="success">
              <Stack spacing={1}>
                <Typography variant="body2">
                  Key &ldquo;{created.name}&rdquo; created. <strong>Copy it now: it won&apos;t be shown again.</strong>
                </Typography>
                <Box component="code" sx={{ display: 'block', wordBreak: 'break-all', userSelect: 'all', fontFamily: 'monospace' }}>
                  {created.key}
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained" onClick={copy}>Copy</Button>
                  <Button size="small" variant="outlined" color="inherit" onClick={() => setCreated(null)}>Done</Button>
                </Stack>
              </Stack>
            </Alert>
          )}
          {keys.length > 0 && (
            <Stack spacing={1}>
              {keys.map((apiKey) => {
                const expired = Boolean(apiKey.expiresAt && new Date(apiKey.expiresAt).getTime() <= Date.now());
                return (
                  <Paper key={apiKey.id} elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-1)' }}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                      <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{apiKey.name}</Typography>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <Chip size="small" color={roleColor(apiKey.role)} label={roleLabel(apiKey.role)} />
                          {apiKey.scopes && apiKey.scopes.length > 0 && (
                            <Tooltip title={apiKey.scopes.join(', ')}>
                              <Chip size="small" color="info" label={`Scoped (${apiKey.scopes.length})`} />
                            </Tooltip>
                          )}
                          <Chip size="small" label={`Created ${fmtTime(apiKey.createdAt)} · ${apiKey.createdBy}`} />
                          {apiKey.expiresAt ? (
                            <Chip
                              size="small"
                              color={expired ? 'error' : 'default'}
                              label={`${expired ? 'Expired' : 'Expires'} ${fmtTime(apiKey.expiresAt)}`}
                            />
                          ) : (
                            <Chip size="small" label="No expiry" />
                          )}
                          <Chip size="small" label={apiKey.lastUsedAt ? `Used ${fmtTime(apiKey.lastUsedAt)}` : 'Unused'} />
                        </Stack>
                      </Stack>
                      <Button size="small" variant="contained" color="error" disabled={busy} sx={{ flexShrink: 0 }} onClick={() => revoke(apiKey)}>
                        Revoke
                      </Button>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          )}
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Name">
              <TextField
                size="small"
                value={form.name}
                placeholder="e.g. Home Assistant"
                slotProps={{ htmlInput: { maxLength: 40, 'aria-label': 'API key name' } }}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label="Role">
              <RoleSelect value={form.role} ariaLabel="API key role" onChange={(role) => setForm({ ...form, role })} />
            </Field>
            <Field label="Scopes">
              <Choice
                value={form.scopePreset}
                ariaLabel="API key scopes"
                onChange={(scopePreset) => {
                  const minRole = SCOPE_PRESETS[scopePreset]?.minRole;
                  const role = minRole && form.role === 'readonly' ? minRole : form.role;
                  setForm({ ...form, scopePreset, role });
                }}
                options={Object.entries(SCOPE_PRESETS).map(([k, v]) => [k, v.label] as [string, string])}
              />
            </Field>
            <Field label="Expires">
              <Choice
                value={form.expiresDays}
                ariaLabel="API key expiration"
                onChange={(value) => setForm({ ...form, expiresDays: value })}
                options={[['0', 'Never'], ['30', 'In 30 days'], ['90', 'In 90 days'], ['365', 'In 1 year']]}
              />
            </Field>
            <Button variant="contained" disabled={busy} onClick={create}>Create API key</Button>
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}
