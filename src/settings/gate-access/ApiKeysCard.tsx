import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, TextField, Tooltip } from 'material/react';
import type { ApiKeyInfo, GateRole } from '../../types.ts';
import { errorText, type GateApi } from '../../api.ts';
import { fmtTime, roleColor, roleLabel } from '../../format.ts';
import { Choice, Field } from '../../panes/fields.tsx';
import { useConfirm } from '../../Confirm.tsx';
import { HelpTip } from '../../HelpTip.tsx';
import { usePhone } from '../../phone.ts';
import {
  Alert,
  Inline,
  Link,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
  type StatusChipTone,
} from '../../ui/index.ts';
import { RoleSelect } from './shared.tsx';

interface ApiKeysCardProps {
  phone: string;
  gapi: GateApi;
}

const SCOPE_PRESETS: Record<
  string,
  { label: string; scopes: string[] | null; minRole?: GateRole }
> = {
  full: { label: 'Full role access', scopes: null },
  mcpRead: {
    label: 'MCP Read-Only',
    scopes: [
      'gate:read',
      'directory:read',
      'transactions:read',
      'insights:read',
      'history:read',
      'settings:read',
      'relays:read',
      'schedules:read',
      'cameras:read',
    ],
  },
  mcpStaging: {
    label: 'MCP Working-Copy Staging (no Send/Relays)',
    scopes: [
      'gate:read',
      'directory:read',
      'directory:write',
      'transactions:read',
      'insights:read',
      'history:read',
      'settings:read',
      'settings:write',
      'relays:read',
      'schedules:read',
      'cameras:read',
      'gate:pull',
    ],
    minRole: 'editor',
  },
};

function ScopedChip({ scopes }: { scopes: string[] }) {
  const id = useId();
  return (
    <>
      <StatusChip id={id} size="sm" tone="primary" label={`Scoped (${scopes.length})`} />
      <Tooltip for={id} text={scopes.join(', ')} position="top" />
    </>
  );
}

/**
 * API keys for scripts and other systems (admins). Flat inside System Settings accordion.
 *
 * @param props - Component props.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @returns Rendered React element.
 */
export function ApiKeysCard({ phone, gapi }: ApiKeysCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [form, setForm] = useState({
    name: '',
    role: 'readonly' as GateRole,
    expiresDays: '0',
    scopePreset: 'full',
  });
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
      if (reqId.current === id) {
        setKeys(reply.apiKeys);
        setError('');
      }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => {
      reqId.current += 1;
    };
  }, [load]);
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const preset = SCOPE_PRESETS[form.scopePreset] ?? SCOPE_PRESETS.full;
      const body: Record<string, unknown> = {
        name: form.name,
        role: form.role,
        expiresDays: Number(form.expiresDays),
      };
      if (preset?.scopes) body.scopes = preset.scopes;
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
    if (
      !(await confirm({
        title: `Revoke the API key "${apiKey.name}"?`,
        action: 'Revoke',
        color: 'red',
        body: "Anything using it stops working at once. This can't be undone; create a new key if needed.",
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      setKeys(
        (
          await gapi<{ apiKeys: ApiKeyInfo[] }>(
            'DELETE',
            `/api-keys/${encodeURIComponent(apiKey.id)}`,
          )
        ).apiKeys,
      );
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
  const disabled = busy || pageDisabled;
  return (
    <Stack gap={16}>
      {dialog}
      <Typography
        variant="titleSmall"
        as="h3"
        style={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}
      >
        API keys
        <HelpTip of="apiKeys" />
      </Typography>
      <Typography variant="bodyMedium" tone="muted">
        Keys let scripts and other systems use this gate&apos;s API without a username or password.
        A key belongs to the gate (it keeps working if the person who made it leaves) and works only
        on this gate. <strong>Read only</strong> keys can view and pull; <strong>Editor</strong>{' '}
        keys can edit the working copy; <strong>Admin</strong> keys can also send. No key can change
        the gate login, users, API keys, or delete the gate&apos;s data. Send it as the header{' '}
        <code>Authorization: Bearer &lt;key&gt;</code> to <code>/api/gates/{phone}/…</code>.{' '}
        <Link href="/api/docs" target="_blank" rel="noopener">
          API documentation ↗
        </Link>{' '}
        (try calls there with a key).
      </Typography>
      {created && (
        <Alert severity="success">
          <Stack gap={8}>
            <Typography variant="bodyMedium">
              Key &ldquo;{created.name}&rdquo; created.{' '}
              <strong>Copy it now: it won&apos;t be shown again.</strong>
            </Typography>
            <code
              style={{
                display: 'block',
                wordBreak: 'break-all',
                userSelect: 'all',
                fontFamily: 'monospace',
              }}
            >
              {created.key}
            </code>
            <Inline gap={8}>
              <Button
                size="s"
                variant="filled"
                disabled={pageDisabled}
                onClick={() => {
                  void copy();
                }}
              >
                Copy
              </Button>
              <Button size="s" variant="tonal" onClick={() => setCreated(null)}>
                Done
              </Button>
            </Inline>
          </Stack>
        </Alert>
      )}
      {keys.length > 0 && (
        <Stack gap={8}>
          {keys.map((apiKey) => {
            const expired = Boolean(
              apiKey.expiresAt && new Date(apiKey.expiresAt).getTime() <= Date.now(),
            );
            return (
              <Surface key={apiKey.id} level={2} radius="md" pad={14}>
                <Inline gap={12} align="center" justify="space-between" wrap>
                  <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                      {apiKey.name}
                    </Typography>
                    <Inline gap={6} align="center" wrap>
                      <StatusChip
                        size="sm"
                        tone={
                          roleColor(apiKey.role) === 'default'
                            ? 'neutral'
                            : (roleColor(apiKey.role) as StatusChipTone)
                        }
                        label={roleLabel(apiKey.role)}
                      />
                      {apiKey.scopes && apiKey.scopes.length > 0 && (
                        <ScopedChip scopes={apiKey.scopes} />
                      )}
                      <StatusChip
                        size="sm"
                        label={`Created ${fmtTime(apiKey.createdAt)} · ${apiKey.createdBy}`}
                      />
                      {apiKey.expiresAt ? (
                        <StatusChip
                          size="sm"
                          tone={expired ? 'error' : 'neutral'}
                          label={`${expired ? 'Expired' : 'Expires'} ${fmtTime(apiKey.expiresAt)}`}
                        />
                      ) : (
                        <StatusChip size="sm" label="No expiry" />
                      )}
                      <StatusChip
                        size="sm"
                        label={apiKey.lastUsedAt ? `Used ${fmtTime(apiKey.lastUsedAt)}` : 'Unused'}
                      />
                    </Inline>
                  </Stack>
                  <Button
                    size="s"
                    variant="filled"
                    className="dk-tone-error"
                    disabled={disabled}
                    style={{ flexShrink: 0 }}
                    onClick={() => {
                      void revoke(apiKey);
                    }}
                  >
                    Revoke
                  </Button>
                </Inline>
              </Surface>
            );
          })}
        </Stack>
      )}
      <Inline gap={16} align="flex-end" wrap>
        <Field label="Name">
          <TextField
            variant="filled"
            density={isPhone ? 'default' : 'compact'}
            value={form.name}
            disabled={disabled}
            placeholder="e.g. Home Assistant"
            maxlength={40}
            aria-label="API key name"
            onInput={(event) => setForm({ ...form, name: event.detail.value })}
          />
        </Field>
        <Field label="Role">
          <RoleSelect
            value={form.role}
            ariaLabel="API key role"
            disabled={disabled}
            onChange={(role) => setForm({ ...form, role })}
          />
        </Field>
        <Field label="Scopes">
          <Choice
            value={form.scopePreset}
            ariaLabel="API key scopes"
            disabled={disabled}
            onChange={(scopePreset) => {
              const minRole = SCOPE_PRESETS[scopePreset]?.minRole;
              const role = minRole && form.role === 'readonly' ? minRole : form.role;
              setForm({ ...form, scopePreset, role });
            }}
            options={Object.entries(SCOPE_PRESETS).map(
              ([k, v]) => [k, v.label] as [string, string],
            )}
          />
        </Field>
        <Field label="Expires">
          <Choice
            value={form.expiresDays}
            ariaLabel="API key expiration"
            disabled={disabled}
            onChange={(value) => setForm({ ...form, expiresDays: value })}
            options={[
              ['0', 'Never'],
              ['30', 'In 30 days'],
              ['90', 'In 90 days'],
              ['365', 'In 1 year'],
            ]}
          />
        </Field>
        <Button
          variant="filled"
          disabled={disabled}
          onClick={() => {
            void create();
          }}
        >
          Create API key
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}
