/**
 * @module web/ui/settings/BridgeProvisionDialog
 *
 * Multi-path Serial Bridge provisioning dialog (`Wave 5`, `Task 5.4`):
 *  - Provision over LAN (`PC-21` Local Setup Page handoff + inline `AC-3` claim)
 *  - Set up over USB-C (Web Serial UART0 via `web-serial-prov.ts`)
 *  - Set up over Bluetooth (`p4-wifi6` / `p4-nano` via `web-bluetooth.ts`)
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import type { BridgeDeviceInfo } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { formatBoardVariant, formatClaimCode, formatKeySource } from '../lib/shared.ts';
import { Field } from '../panes/fields.tsx';
import {
  BridgeProvisioningError,
  buildLocalSetupHandoffUrl,
  type BridgeConfigurePayload,
  type BridgeConfigureResponse,
  type BridgeProvisionInfo,
} from '../bridge/provisioning.ts';

function isSec2LockError(err: unknown): boolean {
  const code = err instanceof BridgeProvisioningError
    ? err.code
    : (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code === 'auth_required' || code.startsWith('sec2_'));
}
import {
  isWebSerialSupported,
  openBridgeSerialProvisioner,
  requestBridgeSerialPort,
} from '../bridge/web-serial-prov.ts';
import {
  connectBridgeBluetooth,
  isWebBluetoothSupported,
  requestBridgeBluetoothDevice,
} from '../bridge/web-bluetooth.ts';

interface BridgeProvisionDialogProps {
  open: boolean;
  onClose: () => void;
  gatePhone?: string;
  gapi: GateApi;
  bridgeUrl?: string | null;
  onClaimed?: (bridge: BridgeDeviceInfo, assigned: boolean) => void;
}

interface ConfigDraft {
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

function makeInitialDraft(info: BridgeProvisionInfo, defaultBridgeUrl?: string | null): ConfigDraft {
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

function buildPayloadFromDraft(draft: ConfigDraft, hasWifi: boolean): BridgeConfigurePayload {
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

function BridgeInfoSummary({ info }: { info: BridgeProvisionInfo }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
      <Stack spacing={0.75}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="subtitle2" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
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

type Feedback = { severity: 'success' | 'error' | 'info' | 'warning'; text: string };

interface CarrierConnection {
  info: BridgeProvisionInfo;
  refresh?: () => Promise<BridgeProvisionInfo>;
  authenticateSec2?: (username: string, password: string) => Promise<void>;
  identify: () => Promise<{ ok: true }>;
  configure: (payload: BridgeConfigurePayload, currentInfo: BridgeProvisionInfo) => Promise<BridgeConfigureResponse>;
  close: () => Promise<void>;
}

interface CarrierProvisionSectionProps {
  visible: boolean;
  open: boolean;
  openRef: RefObject<boolean>;
  supported: boolean;
  unsupportedMessage: ReactNode;
  intro?: ReactNode;
  connectLabel: string;
  reconnectLabel: string;
  carrierLabel: string;
  gatePhone?: string;
  bridgeUrl?: string | null;
  onFeedback: (feedback: Feedback | null) => void;
  submitClaim: (deviceId: string, name: string, claimCode: string, assign: boolean) => Promise<BridgeDeviceInfo>;
  onClaimed?: (bridge: BridgeDeviceInfo, assigned: boolean) => void;
  startConnect: () => (isStale: () => boolean) => Promise<CarrierConnection | null>;
}

function ConfigFields({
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
            sx={{ minWidth: { sm: 280 } }}
            onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
          />
        </Field>
        <Field label="Hostname">
          <TextField
            size="small"
            value={draft.hostname}
            disabled={busy}
            placeholder="dks-bridge-01"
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
              onChange={(e) => setDraft({ ...draft, ethIp: e.target.value })} />
          </Field>
          <Field label="Netmask">
            <TextField size="small" value={draft.ethNetmask} disabled={busy} placeholder="255.255.255.0"
              onChange={(e) => setDraft({ ...draft, ethNetmask: e.target.value })} />
          </Field>
          <Field label="Gateway">
            <TextField size="small" value={draft.ethGateway} disabled={busy} placeholder="192.168.1.1"
              onChange={(e) => setDraft({ ...draft, ethGateway: e.target.value })} />
          </Field>
          <Field label="DNS">
            <TextField size="small" value={draft.ethDns} disabled={busy} placeholder="1.1.1.1"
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

function CarrierProvisionSection({
  visible,
  open,
  openRef,
  supported,
  unsupportedMessage,
  intro,
  connectLabel,
  reconnectLabel,
  carrierLabel,
  gatePhone,
  bridgeUrl,
  onFeedback,
  submitClaim,
  onClaimed,
  startConnect,
}: CarrierProvisionSectionProps) {
  const connRef = useRef<CarrierConnection | null>(null);
  const genRef = useRef(0);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<BridgeProvisionInfo | null>(null);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [restartMsg, setRestartMsg] = useState('');
  const [claimName, setClaimName] = useState('');
  const [assign, setAssign] = useState(false);
  const [sec2Unlocked, setSec2Unlocked] = useState(false);
  const [sec2User, setSec2User] = useState('');
  const [sec2Pass, setSec2Pass] = useState('');

  const closeConnection = useCallback(async () => {
    const conn = connRef.current;
    connRef.current = null;
    setConnected(false);
    setInfo(null);
    setDraft(null);
    setRestartMsg('');
    setSec2Unlocked(false);
    setSec2User('');
    setSec2Pass('');
    if (conn) await conn.close().catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) {
      genRef.current += 1;
      setBusy(false);
      void closeConnection();
    }
    return () => {
      genRef.current += 1;
      void closeConnection();
    };
  }, [open, closeConnection]);

  // CRITICAL: startConnect() MUST be called synchronously inside the click handler (zero await before it).
  const handleConnect = () => {
    onFeedback(null);
    setRestartMsg('');
    const gen = ++genRef.current;
    const isStale = () => !openRef.current || gen !== genRef.current;
    const finishConnect = startConnect();
    setBusy(true);
    void (async () => {
      try {
        await closeConnection();
        if (isStale()) return;
        const conn = await finishConnect(isStale);
        if (!conn || isStale()) {
          if (conn) await conn.close().catch(() => {});
          return;
        }
        connRef.current = conn;
        setConnected(true);
        setInfo(conn.info);
        setDraft(makeInitialDraft(conn.info, bridgeUrl));
        setClaimName((prev) => prev || (gatePhone ? `Bridge ${gatePhone}` : 'Main Gate Bridge'));
      } catch (err) {
        if (!isStale()) {
          await closeConnection();
          onFeedback({ severity: 'error', text: errorText(err) });
        }
      } finally {
        if (!isStale()) {
          setBusy(false);
        }
      }
    })();
  };

  const handleRefresh = async () => {
    const conn = connRef.current;
    if (!conn?.refresh) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      const nextInfo = await conn.refresh();
      if (!openRef.current || gen !== genRef.current) return;
      conn.info = nextInfo;
      setInfo(nextInfo);
      setDraft(makeInitialDraft(nextInfo, bridgeUrl));
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleBlink = async () => {
    const conn = connRef.current;
    if (!conn) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      await conn.identify();
      if (openRef.current && gen === genRef.current) {
        onFeedback({ severity: 'success', text: `Identify LED blink sent over ${carrierLabel}.` });
      }
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleSec2Unlock = async (event: FormEvent) => {
    event.preventDefault();
    const conn = connRef.current;
    if (!conn?.authenticateSec2) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      await conn.authenticateSec2(sec2User.trim(), sec2Pass);
      if (!openRef.current || gen !== genRef.current) return;
      setSec2Unlocked(true);
      setSec2Pass('');
      onFeedback({ severity: 'success', text: `Security 2 session unlocked over ${carrierLabel}.` });
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleConfigure = async (event: FormEvent) => {
    event.preventDefault();
    const conn = connRef.current;
    if (!conn || !info || !draft) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    setRestartMsg('');
    try {
      const hasWifi = info.features.includes('wifi');
      const payload = buildPayloadFromDraft(draft, hasWifi);
      const reply = await conn.configure(payload, info);
      if (!openRef.current || gen !== genRef.current) return;
      if (reply.restart) {
        setRestartMsg('The bridge restarts to apply the change.');
      }
      onFeedback({ severity: 'success', text: `Saved bridge settings over ${carrierLabel}.` });
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleClaim = async () => {
    if (!info || !info.claimCode) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      const created = await submitClaim(info.deviceId, claimName, info.claimCode, assign);
      if (!openRef.current || gen !== genRef.current) return;
      onFeedback({
        severity: 'success',
        text: assign
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onClaimed?.(created, assign);
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <Stack spacing={2} sx={{ display: visible ? 'flex' : 'none' }}>
      {intro}

      {!supported ? (
        <Alert severity="info">{unsupportedMessage}</Alert>
      ) : (
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            disabled={busy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
            onClick={handleConnect}
          >
            {connected ? reconnectLabel : connectLabel}
          </Button>
          {connected && (
            <>
              {connRef.current?.refresh && (
                <Button variant="outlined" disabled={busy} onClick={() => { void handleRefresh(); }}>
                  Refresh info
                </Button>
              )}
              {info?.features.includes('identify_led') && (!info.sec2Required || sec2Unlocked) && (
                <Button variant="outlined" disabled={busy} onClick={() => { void handleBlink(); }}>
                  Blink
                </Button>
              )}
              <Button variant="text" disabled={busy} onClick={() => { void closeConnection(); }}>
                Disconnect
              </Button>
            </>
          )}
        </Stack>
      )}

      {restartMsg && <Alert severity="info">{restartMsg}</Alert>}

      {info && (
        <Stack spacing={2}>
          <BridgeInfoSummary info={info} />
          {info.sec2Required && !sec2Unlocked ? (
            connRef.current?.authenticateSec2 ? (
              <form onSubmit={handleSec2Unlock} autoComplete="off">
                <Stack spacing={1.5}>
                  <Alert severity="info">
                    This bridge is already linked. Enter a one-time local sign-in grant or offline break-glass
                    credential to unlock Security 2 over {carrierLabel}.
                  </Alert>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                    <Field label="Local username">
                      <TextField
                        size="small"
                        value={sec2User}
                        required
                        disabled={busy}
                        onChange={(e) => setSec2User(e.target.value)}
                      />
                    </Field>
                    <Field label="Password / secret">
                      <TextField
                        size="small"
                        type="password"
                        value={sec2Pass}
                        required
                        disabled={busy}
                        onChange={(e) => setSec2Pass(e.target.value)}
                      />
                    </Field>
                    <Button
                      type="submit"
                      variant="contained"
                      disabled={busy || !sec2User.trim() || !sec2Pass}
                    >
                      Unlock with Security 2
                    </Button>
                  </Stack>
                </Stack>
              </form>
            ) : (
              <Alert severity="warning">
                This bridge is already linked and requires a Security 2 local credential or one-time grant to
                change settings over {carrierLabel}. Use <strong>Provision over LAN</strong> (`http://&lt;host&gt;/`
                with Security 2) or USB-C console/Web Serial.
              </Alert>
            )
          ) : (
            draft && (
              <>
                <form onSubmit={handleConfigure} autoComplete="off">
                  <Stack spacing={1.5}>
                    <ConfigFields
                      draft={draft}
                      setDraft={setDraft}
                      hasWifi={info.features.includes('wifi')}
                      busy={busy}
                    />
                    <Box>
                      <Button type="submit" variant="contained" disabled={busy}>
                        Save bridge settings
                      </Button>
                    </Box>
                  </Stack>
                </form>

                {!info.linked && info.claimCode && (
                  <>
                    <Divider />
                    <Stack spacing={1.5}>
                      <Typography variant="subtitle2">One-click claim to this gate</Typography>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                        <Field label="Name">
                          <TextField
                            size="small"
                            value={claimName}
                            required
                            placeholder="Main Gate Bridge"
                            slotProps={{ htmlInput: { maxLength: 64 } }}
                            onChange={(e) => setClaimName(e.target.value)}
                          />
                        </Field>
                        <Button
                          variant="contained"
                          disabled={busy || !claimName.trim()}
                          onClick={() => { void handleClaim(); }}
                        >
                          Claim bridge
                        </Button>
                      </Stack>
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={assign}
                            onChange={(e) => setAssign(e.target.checked)}
                          />
                        }
                        label="Switch gate to Serial Bridge after claiming"
                      />
                    </Stack>
                  </>
                )}
              </>
            )
          )}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * Dialog for provisioning a new or existing Serial Bridge over LAN (`PC-21`), USB-C Web Serial,
 * or Web Bluetooth (`p4-wifi6` / `p4-nano`), with inline gate claim (`POST /api/gates/:phone/bridges`).
 */
export function BridgeProvisionDialog({
  open,
  onClose,
  gatePhone,
  gapi,
  bridgeUrl,
  onClaimed,
}: BridgeProvisionDialogProps) {
  useBackLayer(open, onClose);
  const openRef = useRef(open);
  openRef.current = open;

  const [tab, setTab] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [copiedLabel, setCopiedLabel] = useState('');

  // LAN handoff & inline claim state
  const [lanHost, setLanHost] = useState('');
  const [lanDeviceId, setLanDeviceId] = useState('');
  const [lanName, setLanName] = useState('');
  const [lanClaimCode, setLanClaimCode] = useState('');
  const [lanAssign, setLanAssign] = useState(false);
  const [lanClaiming, setLanClaiming] = useState(false);

  const serialSupported = isWebSerialSupported();
  const bleSupported = isWebBluetoothSupported();

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      setFeedback(null);
      setCopiedLabel('');
    }
    return () => {
      openRef.current = false;
    };
  }, [open]);

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel((curr) => (curr === label ? '' : curr)), 2000);
    } catch {
      setFeedback({ severity: 'error', text: 'Could not copy to clipboard.' });
    }
  };

  const lanHandoff = useMemo(() => {
    const host = lanHost.trim();
    const url = bridgeUrl?.trim() ?? '';
    if (!host || !url) return { url: '', error: '' };
    try {
      return { url: buildLocalSetupHandoffUrl(host, url), error: '' };
    } catch (err) {
      return { url: '', error: errorText(err) };
    }
  }, [lanHost, bridgeUrl]);

  const submitClaim = async (deviceId: string, name: string, claimCode: string, assign: boolean) => {
    const reply = await gapi<{ bridge: BridgeDeviceInfo }>('POST', '/bridges', {
      deviceId: deviceId.trim(),
      name: name.trim(),
      claimCode: claimCode.trim(),
      ...(assign && { assign: true }),
    });
    return reply.bridge;
  };

  const handleLanClaim = async (event: FormEvent) => {
    event.preventDefault();
    setLanClaiming(true);
    setFeedback(null);
    try {
      const created = await submitClaim(lanDeviceId, lanName, lanClaimCode, lanAssign);
      setLanDeviceId('');
      setLanName('');
      setLanClaimCode('');
      setFeedback({
        severity: 'success',
        text: lanAssign
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onClaimed?.(created, lanAssign);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setLanClaiming(false);
    }
  };

  // CRITICAL: requestBridgeSerialPort() MUST be called synchronously inside the click handler (no await before it).
  const startSerialConnect = () => {
    const portPromise = requestBridgeSerialPort();
    return async (isStale: () => boolean): Promise<CarrierConnection | null> => {
      const port = await portPromise;
      if (isStale()) return null;
      const prov = await openBridgeSerialProvisioner(port);
      if (isStale()) {
        await prov.close().catch(() => {});
        return null;
      }
      try {
        const info = await prov.info();
        if (isStale()) {
          await prov.close().catch(() => {});
          return null;
        }
        return {
          info,
          refresh: () => prov.info(),
          identify: () => prov.identify(),
          configure: (payload, currentInfo) => prov.configure(payload, currentInfo.features),
          close: () => prov.close(),
        };
      } catch (err) {
        await prov.close().catch(() => {});
        throw err;
      }
    };
  };

  // CRITICAL: requestBridgeBluetoothDevice() MUST be called synchronously inside the click handler (no await before it).
  const startBleConnect = () => {
    const devicePromise = requestBridgeBluetoothDevice();
    return async (isStale: () => boolean): Promise<CarrierConnection | null> => {
      const device = await devicePromise;
      if (isStale()) return null;
      const session = await connectBridgeBluetooth(device);
      if (isStale()) {
        await session.close().catch(() => {});
        return null;
      }
      return {
        info: session.info,
        authenticateSec2: (username, password) => session.authenticateSec2(username, password),
        refresh: () => session.readInfo(),
        identify: () => session.identify(),
        configure: (payload) => session.configure(payload),
        close: () => session.close(),
      };
    };
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        Set up a Serial Bridge{gatePhone ? ` for ${gatePhone}` : ''}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Tabs
            value={tab}
            onChange={(_, next: number) => {
              setTab(next);
              setFeedback(null);
            }}
            variant="scrollable"
            scrollButtons="auto"
          >
            <Tab label="Provision over LAN" />
            <Tab label="Set up over USB-C (Web Serial)" />
            <Tab label="Set up over Bluetooth (p4-wifi6 / p4-nano)" />
          </Tabs>

          {feedback && (
            <Alert severity={feedback.severity} role={feedback.severity === 'error' ? 'alert' : undefined}>
              {feedback.text}
            </Alert>
          )}

          {tab === 0 && (
            <Stack spacing={2}>
              <Typography variant="body2" color="text.secondary">
                Open the bridge&apos;s built-in Local Setup Page over HTTP on your LAN. This works in every browser
                (including iOS Safari and Firefox) with zero Mixed Content, and runs pure-JS Security 2 on{' '}
                <code>http://</code> when the bridge is already linked.
              </Typography>

              {bridgeUrl ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
                  <TextField
                    size="small"
                    label="Server Bridge URL"
                    value={bridgeUrl}
                    fullWidth
                    slotProps={{ input: { readOnly: true } }}
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<ContentCopyIcon />}
                    onClick={() => { void copyText('bridgeUrl', bridgeUrl); }}
                    sx={{ flexShrink: 0 }}
                  >
                    {copiedLabel === 'bridgeUrl' ? 'Copied' : 'Copy'}
                  </Button>
                </Stack>
              ) : (
                <Alert severity="warning">
                  This server does not have a public Bridge WebSocket URL configured (`transports.bridgeUrl`).
                </Alert>
              )}

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'flex-start' } }}>
                <TextField
                  size="small"
                  label="Bridge IP or .local hostname"
                  placeholder="192.168.1.50 or dks-bridge-1234.local"
                  value={lanHost}
                  error={Boolean(lanHandoff.error)}
                  helperText={lanHandoff.error || 'Enter the bridge LAN IPv4 address or <hostname>.local.'}
                  fullWidth
                  onChange={(e) => setLanHost(e.target.value)}
                />
                <Stack direction="row" spacing={1} sx={{ flexShrink: 0, pt: { sm: 0.25 } }}>
                  <Button
                    variant="contained"
                    endIcon={<OpenInNewIcon />}
                    disabled={!lanHandoff.url}
                    component="a"
                    href={lanHandoff.url || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open
                  </Button>
                  <Button
                    variant="outlined"
                    startIcon={<ContentCopyIcon />}
                    disabled={!lanHandoff.url}
                    onClick={() => { void copyText('handoff', lanHandoff.url); }}
                  >
                    {copiedLabel === 'handoff' ? 'Copied' : 'Copy link'}
                  </Button>
                </Stack>
              </Stack>

              <Divider />

              <form onSubmit={handleLanClaim} autoComplete="off">
                <Stack spacing={1.5}>
                  <Typography variant="subtitle2">Register bridge to this gate</Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                    <Field label="Device ID (16 hex)">
                      <TextField
                        size="small"
                        value={lanDeviceId}
                        required
                        placeholder="0123456789ABCDEF"
                        slotProps={{ htmlInput: { maxLength: 24 } }}
                        onChange={(e) => setLanDeviceId(e.target.value)}
                      />
                    </Field>
                    <Field label="Name">
                      <TextField
                        size="small"
                        value={lanName}
                        required
                        placeholder="Main Gate Bridge"
                        slotProps={{ htmlInput: { maxLength: 64 } }}
                        onChange={(e) => setLanName(e.target.value)}
                      />
                    </Field>
                    <Field label="Claim code">
                      <TextField
                        size="small"
                        value={lanClaimCode}
                        required
                        placeholder="XXXX-XXXX"
                        slotProps={{ htmlInput: { maxLength: 9 } }}
                        onChange={(e) => setLanClaimCode(formatClaimCode(e.target.value))}
                      />
                    </Field>
                    <Button
                      type="submit"
                      variant="contained"
                      disabled={lanClaiming}
                      startIcon={lanClaiming ? <CircularProgress size={16} color="inherit" /> : undefined}
                    >
                      Register bridge
                    </Button>
                  </Stack>
                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={lanAssign}
                        onChange={(e) => setLanAssign(e.target.checked)}
                      />
                    }
                    label="Switch gate to Serial Bridge after registering"
                  />
                </Stack>
              </form>
            </Stack>
          )}

          <CarrierProvisionSection
            visible={tab === 1}
            open={open}
            openRef={openRef}
            supported={serialSupported}
            unsupportedMessage={(
              <>
                Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop (or Chrome 148+ on
                Android) over HTTPS, or use the <strong>Provision over LAN</strong> tab.
              </>
            )}
            connectLabel="Connect USB-C Bridge"
            reconnectLabel="Reconnect USB-C"
            carrierLabel="USB-C"
            gatePhone={gatePhone}
            bridgeUrl={bridgeUrl}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            startConnect={startSerialConnect}
          />

          <CarrierProvisionSection
            visible={tab === 2}
            open={open}
            openRef={openRef}
            supported={bleSupported}
            intro={(
              <Typography variant="body2" color="text.secondary">
                Bluetooth provisioning is available on <strong>p4-wifi6</strong> and <strong>p4-nano</strong> bridges only.{' '}
                <strong>p4-eth</strong> boards have no Bluetooth radio — use <strong>Provision over LAN</strong> or{' '}
                <strong>Set up over USB-C</strong>.
              </Typography>
            )}
            unsupportedMessage={(
              <>
                Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or Android over HTTPS,
                or use the <strong>Provision over LAN</strong> tab.
              </>
            )}
            connectLabel="Connect Bluetooth Bridge"
            reconnectLabel="Reconnect Bluetooth"
            carrierLabel="Bluetooth"
            gatePhone={gatePhone}
            bridgeUrl={bridgeUrl}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            startConnect={startBleConnect}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button color="inherit" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
