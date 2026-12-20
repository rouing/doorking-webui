import {
  Checkbox,
  Chip,
  FormControlLabel,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { BridgeBoardVariant } from '../../types.ts';
import { formatBoardVariant, formatKeySource } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
import {
  BridgeProvisioningError,
  type BridgeConfigurePayload,
  type BridgeConfigureResponse,
  type BridgeProvisionInfo,
} from '../../bridge/provisioning.ts';
import type { BleOtaProgress } from '../../bridge/web-bluetooth.ts';

export function isSec2LockError(err: unknown): boolean {
  const code = err instanceof BridgeProvisioningError
    ? err.code
    : (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code === 'auth_required' || code.startsWith('sec2_'));
}

export function isChooserCancelled(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  const msg = String((err as { message?: unknown }).message ?? '').toLowerCase();
  if (name === 'NotFoundError' || name === 'AbortError') return true;
  return (
    msg.includes('user cancelled')
    || msg.includes('user canceled')
    || msg.includes('no port selected')
    || msg.includes('no device selected')
  );
}

export interface ConfigDraft {
  serverUrl: string;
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

export function makeInitialDraft(info: BridgeProvisionInfo, defaultBridgeUrl?: string | null): ConfigDraft {
  return {
    serverUrl: defaultBridgeUrl?.trim() || info.server.url || '',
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

export function buildPayloadFromDraft(draft: ConfigDraft, hasWifi: boolean): BridgeConfigurePayload {
  const payload: BridgeConfigurePayload = {};
  if (draft.serverUrl.trim()) payload.serverUrl = draft.serverUrl.trim();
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

export function hasConfigChanges(draft: ConfigDraft, info: BridgeProvisionInfo, hasWifi: boolean): boolean {
  const currentServerUrl = (info.server.url || '').trim();
  const nextServerUrl = draft.serverUrl.trim();
  if (!currentServerUrl || nextServerUrl !== currentServerUrl) return true;
  if (draft.hostname.trim() !== (info.network.hostname || '').trim()) return true;
  if (draft.ethUseStatic !== (info.network.ipv4Mode === 'static')) return true;
  if (draft.ethUseStatic && (
    draft.ethIp.trim() !== ''
    || draft.ethNetmask.trim() !== ''
    || draft.ethGateway.trim() !== ''
    || draft.ethDns.trim() !== ''
  )) {
    return true;
  }
  if (hasWifi && (draft.wifiClear || draft.wifiSsid.trim() !== '' || draft.wifiPass !== '')) {
    return true;
  }
  return false;
}

export function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Operation aborted.', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Operation aborted.', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function BridgeInfoSummary({ info }: { info: BridgeProvisionInfo }) {
  return (
    <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
      <Stack spacing={0.75}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="subtitle2" sx={{ fontFamily: 'monospace', fontWeight: 700, overflowWrap: 'anywhere' }}>
            {info.deviceId}
          </Typography>
          <Chip size="small" variant="outlined" label={formatBoardVariant(info.boardVariant)} />
          <Chip
            size="small"
            variant="outlined"
            color={info.keySource === 'ecdsa_efuse' ? 'primary' : 'default'}
            label={formatKeySource(info.keySource)}
          />
          <Chip
            size="small"
            color={info.linked ? 'success' : 'default'}
            variant={info.linked ? 'filled' : 'outlined'}
            label={info.linked ? 'Linked' : 'Unlinked'}
          />
          <Chip
            size="small"
            variant="outlined"
            color={info.serialReady ? 'success' : 'warning'}
            label={info.serialReady ? 'Serial ready' : 'Serial not ready'}
          />
        </Stack>
        <Typography variant="caption" color="text.secondary">
          Firmware: {info.firmware || 'unknown'}
          {info.chipRev ? ` · Chip rev: ${info.chipRev}` : ''}
          {` · Network: ${info.network.link} (${info.network.ipv4Mode})`}
          {info.network.hostname ? ` · Host: ${info.network.hostname}` : ''}
          {` · Server: ${info.server.stage} (${info.server.state})`}
        </Typography>
        {!info.linked && info.claimCode && (
          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
            Claim code: {info.claimCode}
          </Typography>
        )}
      </Stack>
    </Paper>
  );
}

export type Feedback = { severity: 'success' | 'error' | 'info' | 'warning'; text: string };

export interface CarrierConnection {
  info: BridgeProvisionInfo;
  refresh?: () => Promise<BridgeProvisionInfo>;
  authenticateSec2?: (username: string, password: string) => Promise<void>;
  identify: () => Promise<{ ok: true }>;
  configure: (payload: BridgeConfigurePayload, currentInfo: BridgeProvisionInfo) => Promise<BridgeConfigureResponse>;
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
  { value: 'p4-eth', label: 'ESP32-P4-ETH (p4-eth)' },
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
  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <Field label="Server WebSocket URL">
          <TextField
            size="small"
            value={draft.serverUrl}
            disabled={busy}
            placeholder="wss://example.com/bridge/ws"
            sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 280 } }}
            onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
          />
        </Field>
        <Field label="Hostname">
          <TextField
            size="small"
            value={draft.hostname}
            disabled={busy}
            placeholder="dks-bridge-01"
            sx={{ width: { xs: '100%', sm: 'auto' } }}
            onChange={(e) => setDraft({ ...draft, hostname: e.target.value })}
          />
        </Field>
      </Stack>

      <FormControlLabel
        control={
          <Checkbox
            size="small"
            checked={draft.ethUseStatic}
            disabled={busy}
            onChange={(e) => setDraft({ ...draft, ethUseStatic: e.target.checked })}
          />
        }
        label="Use static IPv4 on Ethernet"
      />

      {draft.ethUseStatic && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Field label="IP address">
            <TextField size="small" value={draft.ethIp} disabled={busy} placeholder="192.168.1.50"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethIp: e.target.value })} />
          </Field>
          <Field label="Netmask">
            <TextField size="small" value={draft.ethNetmask} disabled={busy} placeholder="255.255.255.0"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethNetmask: e.target.value })} />
          </Field>
          <Field label="Gateway">
            <TextField size="small" value={draft.ethGateway} disabled={busy} placeholder="192.168.1.1"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethGateway: e.target.value })} />
          </Field>
          <Field label="DNS">
            <TextField size="small" value={draft.ethDns} disabled={busy} placeholder="1.1.1.1"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethDns: e.target.value })} />
          </Field>
        </Stack>
      )}

      {hasWifi && (
        <Stack spacing={1.25}>
          <Typography variant="subtitle2">Wi-Fi (`p4-wifi6` / `p4-nano`)</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Field label="Wi-Fi SSID">
              <TextField
                size="small"
                value={draft.wifiSsid}
                disabled={busy || draft.wifiClear}
                placeholder="Site-WiFi"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setDraft({ ...draft, wifiSsid: e.target.value })}
              />
            </Field>
            <Field label="Wi-Fi password">
              <TextField
                size="small"
                type="password"
                value={draft.wifiPass}
                disabled={busy || draft.wifiClear}
                placeholder="8–63 characters"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setDraft({ ...draft, wifiPass: e.target.value })}
              />
            </Field>
          </Stack>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={draft.wifiClear}
                disabled={busy}
                onChange={(e) => setDraft({ ...draft, wifiClear: e.target.checked })}
              />
            }
            label="Clear saved Wi-Fi credentials"
          />
        </Stack>
      )}
    </Stack>
  );
}
