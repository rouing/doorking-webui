/**
 * @module web/ui/settings/BridgeProvisionDialog
 *
 * Multi-path Serial Bridge provisioning dialog (`Wave 5`, `Task 5.4`):
 *  - Provision over LAN (`PC-21` Local Setup Page handoff + inline `AC-3` claim)
 *  - Set up over USB-C (Web Serial UART0 via `web-serial-prov.ts`)
 *  - Set up over Bluetooth (`p4-wifi6` only via `web-bluetooth.ts`)
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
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
  buildLocalSetupHandoffUrl,
  type BridgeConfigurePayload,
  type BridgeProvisionInfo,
} from '../bridge/provisioning.ts';
import {
  isWebSerialSupported,
  openBridgeSerialProvisioner,
  requestBridgeSerialPort,
  type BridgeSerialProvisioner,
} from '../bridge/web-serial-prov.ts';
import {
  connectBridgeBluetooth,
  isWebBluetoothSupported,
  requestBridgeBluetoothDevice,
  type BridgeBluetoothSession,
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

/**
 * Dialog for provisioning a new or existing Serial Bridge over LAN (`PC-21`), USB-C Web Serial,
 * or Web Bluetooth (`p4-wifi6` only), with inline gate claim (`POST /api/gates/:phone/bridges`).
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
  const [tab, setTab] = useState(0);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [copiedLabel, setCopiedLabel] = useState('');

  // LAN handoff & inline claim state
  const [lanHost, setLanHost] = useState('');
  const [lanDeviceId, setLanDeviceId] = useState('');
  const [lanName, setLanName] = useState('');
  const [lanClaimCode, setLanClaimCode] = useState('');
  const [lanAssign, setLanAssign] = useState(false);
  const [lanClaiming, setLanClaiming] = useState(false);

  // USB-C Web Serial state
  const serialSupported = isWebSerialSupported();
  const serialProvRef = useRef<BridgeSerialProvisioner | null>(null);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialBusy, setSerialBusy] = useState(false);
  const [serialInfo, setSerialInfo] = useState<BridgeProvisionInfo | null>(null);
  const [serialDraft, setSerialDraft] = useState<ConfigDraft | null>(null);
  const [serialRestartMsg, setSerialRestartMsg] = useState('');
  const [serialClaimName, setSerialClaimName] = useState('');
  const [serialAssign, setSerialAssign] = useState(false);

  // Web Bluetooth state
  const bleSupported = isWebBluetoothSupported();
  const bleSessionRef = useRef<BridgeBluetoothSession | null>(null);
  const [bleConnected, setBleConnected] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [bleInfo, setBleInfo] = useState<BridgeProvisionInfo | null>(null);
  const [bleDraft, setBleDraft] = useState<ConfigDraft | null>(null);
  const [bleRestartMsg, setBleRestartMsg] = useState('');
  const [bleClaimName, setBleClaimName] = useState('');
  const [bleAssign, setBleAssign] = useState(false);

  const closeSerial = async () => {
    const prov = serialProvRef.current;
    serialProvRef.current = null;
    setSerialConnected(false);
    setSerialInfo(null);
    setSerialDraft(null);
    setSerialRestartMsg('');
    if (prov) await prov.close().catch(() => {});
  };

  const closeBle = async () => {
    const session = bleSessionRef.current;
    bleSessionRef.current = null;
    setBleConnected(false);
    setBleInfo(null);
    setBleDraft(null);
    setBleRestartMsg('');
    if (session) await session.close().catch(() => {});
  };

  useEffect(() => {
    if (!open) {
      void closeSerial();
      void closeBle();
      setFeedback(null);
      setCopiedLabel('');
    }
    return () => {
      void closeSerial();
      void closeBle();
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
  const handleSerialConnect = () => {
    setFeedback(null);
    setSerialRestartMsg('');
    const portPromise = requestBridgeSerialPort();
    setSerialBusy(true);
    void (async () => {
      try {
        await closeSerial();
        const port = await portPromise;
        const prov = await openBridgeSerialProvisioner(port);
        serialProvRef.current = prov;
        const info = await prov.info();
        setSerialConnected(true);
        setSerialInfo(info);
        setSerialDraft(makeInitialDraft(info, bridgeUrl));
        if (!serialClaimName) {
          setSerialClaimName(gatePhone ? `Bridge ${gatePhone}` : 'Main Gate Bridge');
        }
      } catch (err) {
        await closeSerial();
        setFeedback({ severity: 'error', text: errorText(err) });
      } finally {
        setSerialBusy(false);
      }
    })();
  };

  const handleSerialRefresh = async () => {
    const prov = serialProvRef.current;
    if (!prov) return;
    setSerialBusy(true);
    setFeedback(null);
    try {
      const info = await prov.info();
      setSerialInfo(info);
      setSerialDraft(makeInitialDraft(info, bridgeUrl));
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setSerialBusy(false);
    }
  };

  const handleSerialBlink = async () => {
    const prov = serialProvRef.current;
    if (!prov) return;
    setSerialBusy(true);
    setFeedback(null);
    try {
      await prov.identify();
      setFeedback({ severity: 'success', text: 'Identify LED blink sent over USB-C.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setSerialBusy(false);
    }
  };

  const handleSerialConfigure = async (event: FormEvent) => {
    event.preventDefault();
    const prov = serialProvRef.current;
    if (!prov || !serialInfo || !serialDraft) return;
    setSerialBusy(true);
    setFeedback(null);
    setSerialRestartMsg('');
    try {
      const hasWifi = serialInfo.features.includes('wifi');
      const payload = buildPayloadFromDraft(serialDraft, hasWifi);
      const reply = await prov.configure(payload, serialInfo.features);
      if (reply.restart) {
        setSerialRestartMsg('The bridge restarts to apply the change.');
      }
      setFeedback({ severity: 'success', text: 'Saved bridge settings over USB-C.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setSerialBusy(false);
    }
  };

  const handleSerialClaim = async () => {
    if (!serialInfo || !serialInfo.claimCode) return;
    setSerialBusy(true);
    setFeedback(null);
    try {
      const created = await submitClaim(serialInfo.deviceId, serialClaimName, serialInfo.claimCode, serialAssign);
      setFeedback({
        severity: 'success',
        text: serialAssign
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onClaimed?.(created, serialAssign);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setSerialBusy(false);
    }
  };

  // CRITICAL: requestBridgeBluetoothDevice() MUST be called synchronously inside the click handler (no await before it).
  const handleBleConnect = () => {
    setFeedback(null);
    setBleRestartMsg('');
    const devicePromise = requestBridgeBluetoothDevice();
    setBleBusy(true);
    void (async () => {
      try {
        await closeBle();
        const device = await devicePromise;
        const session = await connectBridgeBluetooth(device);
        bleSessionRef.current = session;
        setBleConnected(true);
        setBleInfo(session.info);
        setBleDraft(makeInitialDraft(session.info, bridgeUrl));
        if (!bleClaimName) {
          setBleClaimName(gatePhone ? `Bridge ${gatePhone}` : 'Main Gate Bridge');
        }
      } catch (err) {
        await closeBle();
        setFeedback({ severity: 'error', text: errorText(err) });
      } finally {
        setBleBusy(false);
      }
    })();
  };

  const handleBleBlink = async () => {
    const session = bleSessionRef.current;
    if (!session) return;
    setBleBusy(true);
    setFeedback(null);
    try {
      await session.identify();
      setFeedback({ severity: 'success', text: 'Identify LED blink sent over Bluetooth.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBleBusy(false);
    }
  };

  const handleBleConfigure = async (event: FormEvent) => {
    event.preventDefault();
    const session = bleSessionRef.current;
    if (!session || !bleInfo || !bleDraft) return;
    setBleBusy(true);
    setFeedback(null);
    setBleRestartMsg('');
    try {
      const hasWifi = bleInfo.features.includes('wifi');
      const payload = buildPayloadFromDraft(bleDraft, hasWifi);
      const reply = await session.configure(payload);
      if (reply.restart) {
        setBleRestartMsg('The bridge restarts to apply the change.');
      }
      setFeedback({ severity: 'success', text: 'Saved bridge settings over Bluetooth.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBleBusy(false);
    }
  };

  const handleBleClaim = async () => {
    if (!bleInfo || !bleInfo.claimCode) return;
    setBleBusy(true);
    setFeedback(null);
    try {
      const created = await submitClaim(bleInfo.deviceId, bleClaimName, bleInfo.claimCode, bleAssign);
      setFeedback({
        severity: 'success',
        text: bleAssign
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onClaimed?.(created, bleAssign);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBleBusy(false);
    }
  };

  const renderConfigFields = (
    draft: ConfigDraft,
    setDraft: (next: ConfigDraft) => void,
    hasWifi: boolean,
    busy: boolean,
  ) => (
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
          <Typography variant="subtitle2">Wi-Fi (`p4-wifi6`)</Typography>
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
            <Tab label="Set up over Bluetooth (p4-wifi6)" />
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

          {tab === 1 && (
            <Stack spacing={2}>
              {!serialSupported ? (
                <Alert severity="info">
                  Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop (or Chrome 148+ on
                  Android) over HTTPS, or use the <strong>Provision over LAN</strong> tab.
                </Alert>
              ) : (
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button
                    variant="contained"
                    disabled={serialBusy}
                    startIcon={serialBusy ? <CircularProgress size={16} color="inherit" /> : undefined}
                    onClick={handleSerialConnect}
                  >
                    {serialConnected ? 'Reconnect USB-C' : 'Connect USB-C Bridge'}
                  </Button>
                  {serialConnected && (
                    <>
                      <Button variant="outlined" disabled={serialBusy} onClick={() => { void handleSerialRefresh(); }}>
                        Refresh info
                      </Button>
                      {serialInfo?.features.includes('identify_led') && (
                        <Button variant="outlined" disabled={serialBusy} onClick={() => { void handleSerialBlink(); }}>
                          Blink
                        </Button>
                      )}
                      <Button variant="text" disabled={serialBusy} onClick={() => { void closeSerial(); }}>
                        Disconnect
                      </Button>
                    </>
                  )}
                </Stack>
              )}

              {serialRestartMsg && <Alert severity="info">{serialRestartMsg}</Alert>}

              {serialInfo && serialDraft && (
                <Stack spacing={2}>
                  <BridgeInfoSummary info={serialInfo} />
                  <form onSubmit={handleSerialConfigure} autoComplete="off">
                    <Stack spacing={1.5}>
                      {renderConfigFields(serialDraft, setSerialDraft, serialInfo.features.includes('wifi'), serialBusy)}
                      <Box>
                        <Button type="submit" variant="contained" disabled={serialBusy}>
                          Save bridge settings
                        </Button>
                      </Box>
                    </Stack>
                  </form>

                  {!serialInfo.linked && serialInfo.claimCode && (
                    <>
                      <Divider />
                      <Stack spacing={1.5}>
                        <Typography variant="subtitle2">One-click claim to this gate</Typography>
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                          <Field label="Name">
                            <TextField
                              size="small"
                              value={serialClaimName}
                              required
                              placeholder="Main Gate Bridge"
                              slotProps={{ htmlInput: { maxLength: 64 } }}
                              onChange={(e) => setSerialClaimName(e.target.value)}
                            />
                          </Field>
                          <Button
                            variant="contained"
                            disabled={serialBusy || !serialClaimName.trim()}
                            onClick={() => { void handleSerialClaim(); }}
                          >
                            Claim bridge
                          </Button>
                        </Stack>
                        <FormControlLabel
                          control={
                            <Checkbox
                              size="small"
                              checked={serialAssign}
                              onChange={(e) => setSerialAssign(e.target.checked)}
                            />
                          }
                          label="Switch gate to Serial Bridge after claiming"
                        />
                      </Stack>
                    </>
                  )}
                </Stack>
              )}
            </Stack>
          )}

          {tab === 2 && (
            <Stack spacing={2}>
              <Typography variant="body2" color="text.secondary">
                Bluetooth provisioning is available on <strong>p4-wifi6</strong> bridges only.{' '}
                <strong>p4-eth</strong> boards have no Bluetooth radio — use <strong>Provision over LAN</strong> or{' '}
                <strong>Set up over USB-C</strong>.
              </Typography>

              {!bleSupported ? (
                <Alert severity="info">
                  Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or Android over HTTPS,
                  or use the <strong>Provision over LAN</strong> tab.
                </Alert>
              ) : (
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button
                    variant="contained"
                    disabled={bleBusy}
                    startIcon={bleBusy ? <CircularProgress size={16} color="inherit" /> : undefined}
                    onClick={handleBleConnect}
                  >
                    {bleConnected ? 'Reconnect Bluetooth' : 'Connect Bluetooth Bridge'}
                  </Button>
                  {bleConnected && (
                    <>
                      {bleInfo?.features.includes('identify_led') && !bleInfo.sec2Required && (
                        <Button variant="outlined" disabled={bleBusy} onClick={() => { void handleBleBlink(); }}>
                          Blink
                        </Button>
                      )}
                      <Button variant="text" disabled={bleBusy} onClick={() => { void closeBle(); }}>
                        Disconnect
                      </Button>
                    </>
                  )}
                </Stack>
              )}

              {bleRestartMsg && <Alert severity="info">{bleRestartMsg}</Alert>}

              {bleInfo && (
                <Stack spacing={2}>
                  <BridgeInfoSummary info={bleInfo} />
                  {bleInfo.sec2Required ? (
                    <Alert severity="warning">
                      This bridge is already linked and requires a Security 2 local credential or one-time grant to
                      change settings over Bluetooth. Use <strong>Provision over LAN</strong> (`http://&lt;host&gt;/`
                      with Security 2) or USB-C console/Web Serial.
                    </Alert>
                  ) : (
                    bleDraft && (
                      <>
                        <form onSubmit={handleBleConfigure} autoComplete="off">
                          <Stack spacing={1.5}>
                            {renderConfigFields(bleDraft, setBleDraft, bleInfo.features.includes('wifi'), bleBusy)}
                            <Box>
                              <Button type="submit" variant="contained" disabled={bleBusy}>
                                Save bridge settings
                              </Button>
                            </Box>
                          </Stack>
                        </form>

                        {!bleInfo.linked && bleInfo.claimCode && (
                          <>
                            <Divider />
                            <Stack spacing={1.5}>
                              <Typography variant="subtitle2">One-click claim to this gate</Typography>
                              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                                <Field label="Name">
                                  <TextField
                                    size="small"
                                    value={bleClaimName}
                                    required
                                    placeholder="Main Gate Bridge"
                                    slotProps={{ htmlInput: { maxLength: 64 } }}
                                    onChange={(e) => setBleClaimName(e.target.value)}
                                  />
                                </Field>
                                <Button
                                  variant="contained"
                                  disabled={bleBusy || !bleClaimName.trim()}
                                  onClick={() => { void handleBleClaim(); }}
                                >
                                  Claim bridge
                                </Button>
                              </Stack>
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    size="small"
                                    checked={bleAssign}
                                    onChange={(e) => setBleAssign(e.target.checked)}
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
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button color="inherit" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
