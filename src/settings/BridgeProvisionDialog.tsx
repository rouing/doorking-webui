/**
 * @module web/ui/settings/BridgeProvisionDialog
 *
 * Multi-path Serial Bridge provisioning dialog (`Wave 5`, `Task 5.4`):
 *  - Provision over LAN (`PC-21` Local Setup Page handoff + inline `AC-3` claim)
 *  - Set up over USB-C (Web Serial UART0 via `web-serial-prov.ts`)
 *  - Set up over Bluetooth (`p4-wifi6` / `p4-nano` via `web-bluetooth.ts`)
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Button, Dialog, Tab, Tabs } from 'material/react';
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
import { Alert, OverlayHost, Stack, Typography } from '../ui/index.ts';
import type { CarrierConnection, Feedback } from './bridge-provision/shared.tsx';
import { LanProvisionTab } from './bridge-provision/LanProvisionTab.tsx';
import { CarrierProvisionSection } from './bridge-provision/CarrierProvisionSection.tsx';
import { FlashBlankBoardSection } from './bridge-provision/FlashBlankBoardSection.tsx';

type ProvisionTab = 'lan' | 'usb' | 'ble' | 'flash';

function isProvisionTab(value: string): value is ProvisionTab {
  return value === 'lan' || value === 'usb' || value === 'ble' || value === 'flash';
}

interface BridgeProvisionDialogProps {
  open: boolean;
  onClose: () => void;
  gatePhone?: string;
  gapi: GateApi;
  bridgeHost?: string | null;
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
  bridgeHost,
  onClaimed,
}: BridgeProvisionDialogProps) {
  const openRef = useRef(open);
  openRef.current = open;

  const [tab, setTab] = useState<ProvisionTab>('lan');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [copiedLabel, setCopiedLabel] = useState('');

  // LAN handoff & inline claim state
  const [lanHost, setLanHost] = useState('');
  const [lanDeviceId, setLanDeviceId] = useState('');
  const [lanName, setLanName] = useState('');
  const [lanClaimCode, setLanClaimCode] = useState('');
  const [lanAssign, setLanAssign] = useState(false);
  const [lanClaiming, setLanClaiming] = useState(false);
  const [usbBusy, setUsbBusy] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [flashBusy, setFlashBusy] = useState(false);
  const inFlight = lanClaiming || usbBusy || bleBusy || flashBusy;
  useBackLayer(open, () => {
    if (inFlight) return true;
    onClose();
    return undefined;
  });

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

  const effectiveBridgeHost = bridgeHost?.trim() || null;

  const lanHandoff = useMemo(() => {
    const host = lanHost.trim();
    const target = effectiveBridgeHost ?? '';
    if (!host || !target) return { url: '', error: '' };
    try {
      return { url: buildLocalSetupHandoffUrl(host, target), error: '' };
    } catch (err) {
      return { url: '', error: errorText(err) };
    }
  }, [lanHost, effectiveBridgeHost]);

  const submitClaim = async (
    deviceId: string,
    name: string,
    claimCode: string,
    assign: boolean,
  ) => {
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
    <OverlayHost open={open}>
      <Dialog
        open
        size="medium"
        className="dk-dialog-wide"
        style={{ '--dk-dialog-max-width': '640px' } as CSSProperties}
        divider
        noCloseOnScrimClick
        onCancel={(event) => {
          if (inFlight) event.preventDefault();
        }}
        headline={`Set up a Serial Bridge${gatePhone ? ` for ${gatePhone}` : ''}`}
        onClose={onClose}
        actions={
          <Button variant="text" onClick={onClose}>
            Close
          </Button>
        }
      >
        <Stack gap={16} style={{ minWidth: 0, maxWidth: '100%', overflowX: 'hidden' }}>
          <div
            style={{
              borderBottom: '1px solid var(--mtrl-sys-color-outline-variant)',
              maxWidth: '100%',
            }}
          >
            <Tabs
              value={tab}
              scrollable
              aria-label="Bridge provisioning method"
              onChange={(e) => {
                const next = e.detail.value;
                if (typeof next === 'string' && isProvisionTab(next)) {
                  setTab(next);
                  setFeedback(null);
                }
              }}
            >
              <Tab value="lan" label="LAN" />
              <Tab value="usb" label="USB (Serial)" />
              <Tab value="ble" label="Bluetooth" />
              <Tab value="flash" label="Flash Blank Board" />
            </Tabs>
          </div>

          {feedback && (
            <Alert
              severity={feedback.severity}
              role={feedback.severity === 'error' ? 'alert' : 'status'}
            >
              {feedback.text}
            </Alert>
          )}

          {tab === 'lan' && (
            <LanProvisionTab
              effectiveBridgeHost={effectiveBridgeHost}
              copiedLabel={copiedLabel}
              onCopy={(label, value) => {
                void copyText(label, value);
              }}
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
              onSubmitClaim={(e) => {
                void handleLanClaim(e);
              }}
            />
          )}

          <CarrierProvisionSection
            visible={tab === 'usb'}
            openRef={openRef}
            supported={serialSupported}
            unsupportedMessage={
              <>
                Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop
                (or Chrome 148+ on Android) over HTTPS, or use the{' '}
                <strong>Provision over LAN</strong> tab.
              </>
            }
            connectLabel="Connect USB-C Bridge"
            reconnectLabel="Reconnect USB-C"
            carrierLabel="USB-C"
            gatePhone={gatePhone}
            bridgeHost={effectiveBridgeHost}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            onBusyChange={setUsbBusy}
            startConnect={startSerialConnect}
          />

          <CarrierProvisionSection
            visible={tab === 'ble'}
            openRef={openRef}
            supported={bleSupported}
            intro={
              <Typography variant="bodyMedium" tone="muted">
                Bluetooth provisioning is available on <strong>p4-wifi6</strong> and{' '}
                <strong>p4-nano</strong> bridges only. <strong>p4-eth</strong> boards have no
                Bluetooth radio — use <strong>LAN</strong> or <strong>USB (Serial)</strong>.
              </Typography>
            }
            unsupportedMessage={
              <>
                Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or
                Android over HTTPS, or use the <strong>LAN</strong> tab.
              </>
            }
            connectLabel="Connect Bluetooth Bridge"
            reconnectLabel="Reconnect Bluetooth"
            carrierLabel="Bluetooth"
            gatePhone={gatePhone}
            bridgeHost={effectiveBridgeHost}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            onBusyChange={setBleBusy}
            startConnect={startBleConnect}
          />

          <FlashBlankBoardSection
            visible={tab === 'flash'}
            supported={serialSupported}
            gatePhone={gatePhone}
            bridgeHost={effectiveBridgeHost}
            onFeedback={setFeedback}
            onBusyChange={setFlashBusy}
            onSwitchToUsbProv={() => {
              setTab('usb');
              setFeedback(null);
            }}
          />
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}
