/**
 * @module web/ui/settings/BridgeProvisionDialog
 *
 * Multi-path Serial Bridge provisioning dialog (`Wave 5`, `Task 5.4`):
 *  - Provision over LAN (`PC-21` Local Setup Page handoff + inline `AC-3` claim)
 *  - Set up over USB-C (Web Serial UART0 via `web-serial-prov.ts`)
 *  - Set up over Bluetooth (`p4-wifi6` / `p4-nano` via `web-bluetooth.ts`)
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import type { BridgeDeviceInfo } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { buildLocalSetupHandoffUrl } from '../bridge/provisioning.ts';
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
import type { CarrierConnection, Feedback } from './bridge-provision/shared.tsx';
import { LanProvisionTab } from './bridge-provision/LanProvisionTab.tsx';
import { CarrierProvisionSection } from './bridge-provision/CarrierProvisionSection.tsx';
import { FlashBlankBoardSection } from './bridge-provision/FlashBlankBoardSection.tsx';

interface BridgeProvisionDialogProps {
  open: boolean;
  onClose: () => void;
  gatePhone?: string;
  gapi: GateApi;
  bridgeUrl?: string | null;
  onClaimed?: (bridge: BridgeDeviceInfo, assigned: boolean) => void;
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

  const effectiveBridgeUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.protocol === 'https:' && window.location.host) {
      return `wss://${window.location.host}/api/bridge/v1`;
    }
    return bridgeUrl?.trim() || null;
  }, [bridgeUrl]);

  const lanHandoff = useMemo(() => {
    const host = lanHost.trim();
    const url = effectiveBridgeUrl ?? '';
    if (!host || !url) return { url: '', error: '' };
    try {
      return { url: buildLocalSetupHandoffUrl(host, url), error: '' };
    } catch (err) {
      return { url: '', error: errorText(err) };
    }
  }, [lanHost, effectiveBridgeUrl]);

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
        flashOta: (bytes, boardVariant, onProgress, opts) =>
          session.flashOta(bytes, boardVariant, onProgress, opts),
        abortOta: () => session.abortOta(),
        close: () => session.close(),
      };
    };
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5 }}>
        Set up a Serial Bridge{gatePhone ? ` for ${gatePhone}` : ''}
      </DialogTitle>
      <DialogContent dividers sx={{ p: { xs: 1.5, sm: 2 }, overflowX: 'hidden' }}>
        <Stack spacing={2} sx={{ minWidth: 0, maxWidth: '100%' }}>
          <Tabs
            value={tab}
            onChange={(_, next: number) => {
              setTab(next);
              setFeedback(null);
            }}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{ maxWidth: '100%', borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab label="LAN" />
            <Tab label="USB (Serial)" />
            <Tab label="Bluetooth" />
            <Tab label="Flash Blank Board" />
          </Tabs>

          {feedback && (
            <Alert severity={feedback.severity} role={feedback.severity === 'error' ? 'alert' : undefined}>
              {feedback.text}
            </Alert>
          )}

          {tab === 0 && (
            <LanProvisionTab
              effectiveBridgeUrl={effectiveBridgeUrl}
              copiedLabel={copiedLabel}
              onCopy={(label, value) => { void copyText(label, value); }}
              lanHost={lanHost}
              setLanHost={setLanHost}
              lanHandoff={lanHandoff}
              lanDeviceId={lanDeviceId}
              setLanDeviceId={setLanDeviceId}
              lanName={lanName}
              setLanName={setLanName}
              lanClaimCode={lanClaimCode}
              setLanClaimCode={setLanClaimCode}
              lanAssign={lanAssign}
              setLanAssign={setLanAssign}
              lanClaiming={lanClaiming}
              onSubmitClaim={handleLanClaim}
            />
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
            bridgeUrl={effectiveBridgeUrl}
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
                <strong>p4-eth</strong> boards have no Bluetooth radio — use <strong>LAN</strong> or{' '}
                <strong>USB (Serial)</strong>.
              </Typography>
            )}
            unsupportedMessage={(
              <>
                Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or Android over HTTPS,
                or use the <strong>LAN</strong> tab.
              </>
            )}
            connectLabel="Connect Bluetooth Bridge"
            reconnectLabel="Reconnect Bluetooth"
            carrierLabel="Bluetooth"
            gatePhone={gatePhone}
            bridgeUrl={effectiveBridgeUrl}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            startConnect={startBleConnect}
          />

          <FlashBlankBoardSection
            visible={tab === 3}
            open={open}
            supported={serialSupported}
            gatePhone={gatePhone}
            bridgeUrl={effectiveBridgeUrl}
            onFeedback={setFeedback}
            onSwitchToUsbProv={() => {
              setTab(1);
              setFeedback(null);
            }}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5 }}>
        <Button color="inherit" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
