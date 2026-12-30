import { parseBridgeAuthority } from '@rouing/doorking-protocol/bridge-host';
import { Checkbox, TextField } from 'material/react';
import type { BridgeBoardVariant } from '../../types.ts';
import { formatBoardVariant, formatKeySource } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import {
  FieldRow,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../../ui/index.ts';
import {
  BridgeProvisioningError,
  SERVER_HOST_ERROR,
  serverHostError,
  type BridgeConfigurePayload,
  type BridgeConfigureResponse,
  type BridgeProvisionInfo,
} from '../../bridge/provisioning.ts';
import type { BleOtaProgress } from '../../bridge/web-bluetooth.ts';

export function isSec2LockError(err: unknown): boolean {
  const code =
    err instanceof BridgeProvisioningError ? err.code : (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code === 'auth_required' || code.startsWith('sec2_'));
}

export function isChooserCancelled(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  const rawMessage = (err as { message?: unknown }).message;
  const msg = typeof rawMessage === 'string' ? rawMessage.toLowerCase() : '';
  if (name === 'NotFoundError' || name === 'AbortError') return true;
  return (
    msg.includes('user cancelled') ||
    msg.includes('user canceled') ||
    msg.includes('no port selected') ||
    msg.includes('no device selected')
  );
}

export interface ConfigDraft {
  serverHost: string;
  hostname: string;
  ethUseStatic: boolean;
  ethIp: string;
  ethNetmask: string;
  ethGateway: string;
  ethDns: string;
  wifiSsid: string;
  wifiPass: string;
  wifiClear: boolean;
}

export function makeInitialDraft(
  info: BridgeProvisionInfo,
  defaultBridgeHost?: string | null,
): ConfigDraft {
  return {
    serverHost: defaultBridgeHost?.trim() || info.server.host || '',
    hostname: info.network.hostname || '',
    ethUseStatic: info.network.ipv4Mode === 'static',
    ethIp: '',
    ethNetmask: '',
    ethGateway: '',
    ethDns: '',
    wifiSsid: '',
    wifiPass: '',
    wifiClear: false,
  };
}

export function buildPayloadFromDraft(
  draft: ConfigDraft,
  hasWifi: boolean,
): BridgeConfigurePayload {
  const payload: BridgeConfigurePayload = {};
  const nextHost = draft.serverHost.trim();
  if (nextHost) {
    const normalizedHost = parseBridgeAuthority(nextHost);
    if (normalizedHost === null) {
      throw new BridgeProvisioningError('invalid_server_host', 'serverHost', SERVER_HOST_ERROR);
    }
    payload.serverHost = normalizedHost;
  }
  if (draft.hostname.trim()) payload.hostname = draft.hostname.trim();
  payload.ethUseStatic = draft.ethUseStatic;
  if (draft.ethUseStatic) {
    if (draft.ethIp.trim()) payload.ethIp = draft.ethIp.trim();
    if (draft.ethNetmask.trim()) payload.ethNetmask = draft.ethNetmask.trim();
    if (draft.ethGateway.trim()) payload.ethGateway = draft.ethGateway.trim();
    if (draft.ethDns.trim()) payload.ethDns = draft.ethDns.trim();
  }
  if (hasWifi) {
    if (draft.wifiClear) {
      payload.wifiClear = true;
    } else if (draft.wifiSsid.trim()) {
      payload.wifiSsid = draft.wifiSsid.trim();
      if (draft.wifiPass) payload.wifiPass = draft.wifiPass;
    }
  }
  return payload;
}

export function hasConfigChanges(
  draft: ConfigDraft,
  info: BridgeProvisionInfo,
  hasWifi: boolean,
): boolean {
  const currentTrimmed = (info.server.host ?? '').trim();
  const nextTrimmed = draft.serverHost.trim();
  const currentServerHost = parseBridgeAuthority(currentTrimmed) ?? currentTrimmed;
  const nextServerHost = parseBridgeAuthority(nextTrimmed) ?? nextTrimmed;
  if (!currentServerHost || nextServerHost !== currentServerHost) return true;
  if (draft.hostname.trim() !== (info.network.hostname || '').trim()) return true;
  if (draft.ethUseStatic !== (info.network.ipv4Mode === 'static')) return true;
  if (
    draft.ethUseStatic &&
    (draft.ethIp.trim() !== '' ||
      draft.ethNetmask.trim() !== '' ||
      draft.ethGateway.trim() !== '' ||
      draft.ethDns.trim() !== '')
  ) {
    return true;
  }
  if (hasWifi && (draft.wifiClear || draft.wifiSsid.trim() !== '' || draft.wifiPass !== '')) {
    return true;
  }
  return false;
}

export function BridgeInfoSummary({ info }: { info: BridgeProvisionInfo }) {
  return (
    <Surface level={4} radius="lg" pad={12}>
      <Stack gap={6}>
        <Inline gap={8} align="center" wrap>
          <Typography as="span" variant="titleSmall" mono style={{ overflowWrap: 'anywhere' }}>
            {info.deviceId}
          </Typography>
          <StatusChip size="sm" tone="neutral" label={formatBoardVariant(info.boardVariant)} />
          <StatusChip
            size="sm"
            tone={info.keySource === 'ecdsa_efuse' ? 'primary' : 'neutral'}
            label={formatKeySource(info.keySource)}
          />
          <StatusChip
            size="sm"
            tone={info.linked ? 'success' : 'neutral'}
            label={info.linked ? 'Linked' : 'Unlinked'}
          />
          <StatusChip
            size="sm"
            tone={info.serialReady ? 'success' : 'warning'}
            label={info.serialReady ? 'Serial ready' : 'Serial not ready'}
          />
        </Inline>
        <Typography variant="bodySmall" tone="muted">
          Firmware: {info.firmware || 'unknown'}
          {info.chipRev ? ` · Chip rev: ${info.chipRev}` : ''}
          {` · Network: ${info.network.link} (${info.network.ipv4Mode})`}
          {info.network.hostname ? ` · Host: ${info.network.hostname}` : ''}
          {` · Server: ${info.server.stage} (${info.server.state})`}
        </Typography>
        {!info.linked && info.claimCode && (
          <Typography variant="bodySmall" mono style={{ fontWeight: 600 }}>
            Claim code: {info.claimCode}
          </Typography>
        )}
      </Stack>
    </Surface>
  );
}

export interface Feedback {
  severity: 'success' | 'error' | 'info' | 'warning';
  text: string;
}

export interface CarrierConnection {
  info: BridgeProvisionInfo;
  refresh?: () => Promise<BridgeProvisionInfo>;
  authenticateSec2?: (username: string, password: string) => Promise<void>;
  identify: () => Promise<{ ok: true }>;
  configure: (
    payload: BridgeConfigurePayload,
    currentInfo: BridgeProvisionInfo,
  ) => Promise<BridgeConfigureResponse>;
  flashOta?: (
    bytes: Uint8Array,
    boardVariant: string,
    onProgress?: (p: BleOtaProgress) => void,
    opts?: { signal?: AbortSignal },
  ) => Promise<void>;
  abortOta?: () => Promise<{ ok: true }>;
  close: () => Promise<void>;
}

export const BOARD_VARIANT_OPTIONS: { value: BridgeBoardVariant; label: string }[] = [
  { value: 'p4-eth', label: 'ESP32-P4-POE-ETH (p4-eth)' },
  { value: 'p4-wifi6', label: 'ESP32-P4-NANO-WIFI6-DB (p4-wifi6)' },
  { value: 'p4-nano', label: 'ESP32-P4-NANO (p4-nano)' },
];

export function ConfigFields({
  draft,
  setDraft,
  hasWifi,
  busy,
}: {
  draft: ConfigDraft;
  setDraft: (next: ConfigDraft) => void;
  hasWifi: boolean;
  busy: boolean;
}) {
  const phone = usePhone();
  const fieldDensity = phone ? 'default' : 'compact';
  const hostError = serverHostError(draft.serverHost);

  return (
    <Stack gap={12}>
      <Inline gap={12} wrap align="flex-end">
        <div style={{ flex: phone ? '1 1 100%' : '1 1 280px', minWidth: 0 }}>
          <Field label="Server hostname">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={draft.serverHost}
              disabled={busy}
              error={Boolean(hostError)}
              supportingText={hostError}
              placeholder="gate.example.com"
              aria-label="Server hostname"
              onInput={(e) => setDraft({ ...draft, serverHost: e.detail.value })}
            />
          </Field>
        </div>
        <div style={{ flex: phone ? '1 1 100%' : '0 1 220px', minWidth: 0 }}>
          <Field label="Hostname">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={draft.hostname}
              disabled={busy}
              placeholder="dks-bridge-01"
              aria-label="Hostname"
              onInput={(e) => setDraft({ ...draft, hostname: e.detail.value })}
            />
          </Field>
        </div>
      </Inline>

      <FieldRow
        disabled={busy}
        control={
          <Checkbox
            checked={draft.ethUseStatic}
            disabled={busy}
            onChange={(e) => setDraft({ ...draft, ethUseStatic: e.detail.checked })}
          />
        }
        label="Use static IPv4 on Ethernet"
      />

      {draft.ethUseStatic && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 12,
          }}
        >
          <Field label="IP address">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={draft.ethIp}
              disabled={busy}
              placeholder="192.168.1.50"
              aria-label="IP address"
              onInput={(e) => setDraft({ ...draft, ethIp: e.detail.value })}
            />
          </Field>
          <Field label="Netmask">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={draft.ethNetmask}
              disabled={busy}
              placeholder="255.255.255.0"
              aria-label="Netmask"
              onInput={(e) => setDraft({ ...draft, ethNetmask: e.detail.value })}
            />
          </Field>
          <Field label="Gateway">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={draft.ethGateway}
              disabled={busy}
              placeholder="192.168.1.1"
              aria-label="Gateway"
              onInput={(e) => setDraft({ ...draft, ethGateway: e.detail.value })}
            />
          </Field>
          <Field label="DNS">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={draft.ethDns}
              disabled={busy}
              placeholder="1.1.1.1"
              aria-label="DNS"
              onInput={(e) => setDraft({ ...draft, ethDns: e.detail.value })}
            />
          </Field>
        </div>
      )}

      {hasWifi && (
        <Stack gap={10}>
          <Typography as="span" variant="titleSmall">
            Wi-Fi (<code>p4-wifi6</code> / <code>p4-nano</code>)
          </Typography>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 12,
            }}
          >
            <Field label="Wi-Fi SSID">
              <TextField
                variant="filled"
                density={fieldDensity}
                value={draft.wifiSsid}
                disabled={busy || draft.wifiClear}
                placeholder="Site-WiFi"
                aria-label="Wi-Fi SSID"
                onInput={(e) => setDraft({ ...draft, wifiSsid: e.detail.value })}
              />
            </Field>
            <Field label="Wi-Fi password">
              <NativeField
                type="password"
                value={draft.wifiPass}
                disabled={busy || draft.wifiClear}
                placeholder="8–63 characters"
                aria-label="Wi-Fi password"
                autoComplete="new-password"
                fullWidth
                onChange={(e) => setDraft({ ...draft, wifiPass: e.target.value })}
              />
            </Field>
          </div>
          <FieldRow
            disabled={busy}
            control={
              <Checkbox
                checked={draft.wifiClear}
                disabled={busy}
                onChange={(e) => setDraft({ ...draft, wifiClear: e.detail.checked })}
              />
            }
            label="Clear saved Wi-Fi credentials"
          />
        </Stack>
      )}
    </Stack>
  );
}
