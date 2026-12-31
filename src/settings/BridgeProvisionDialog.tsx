/**
 * @module web/ui/settings/BridgeProvisionDialog
 *
 * Multi-path Serial Bridge provisioning dialog (`Wave 5`, `Task 5.4`):
 *  - Provision over LAN (`PC-21` Local Setup Page handoff + inline `AC-3` claim)
 *  - Set up over USB-C (Web Serial UART0 via `web-serial-prov.ts`)
 *  - Set up over Bluetooth (`p4-wifi6` / `p4-nano` via `web-bluetooth.ts`)
 */
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { GateResourcesContext, useResourceState, type GateLoginWithHolds } from '../gate-data.ts';
import { Button, Dialog, Tab, Tabs } from 'material/react';
import type { BridgeDeviceInfo, Job } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import {
  executeBridgeAssign,
  reconcileBridgeAssignChoice,
  settleBridgeCheckJob,
  type BridgeAssignChoice,
  type LoginCheckWatch,
} from './gate-login.ts';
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
  job?: Job | null;
  jobObs?: number;
  getJobObs?: () => number;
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
  job = null,
  jobObs = 0,
  getJobObs,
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
  const [lanAssignChoice, setLanAssignChoice] = useState<BridgeAssignChoice | null>(null);
  const [lanClaiming, setLanClaiming] = useState(false);
  const [usbBusy, setUsbBusy] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [flashBusy, setFlashBusy] = useState(false);
  const [checkWatch, setCheckWatch] = useState<{
    watch: LoginCheckWatch;
    bridgeName: string;
    bridge?: BridgeDeviceInfo;
  } | null>(null);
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

  const resources = useContext(GateResourcesContext);
  const loginResource = resources?.login ?? null;
  const loginState = useResourceState(loginResource);
  const effectiveBridgeHost = bridgeHost?.trim() || null;

  useEffect(() => {
    if (!open) {
      setLanAssignChoice(null);
      return;
    }
    const { choice, expired } = reconcileBridgeAssignChoice(
      lanAssignChoice,
      loginState.revision,
      false,
      lanClaiming,
    );
    if (choice !== lanAssignChoice) setLanAssignChoice(choice);
    if (expired) {
      setFeedback({
        severity: 'warning',
        text: 'The gate connection changed. Re-select Switch gate to Serial Bridge if you still want to assign.',
      });
    }
  }, [open, lanAssignChoice, loginState.revision, lanClaiming]);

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

  const jobRef = useRef<Job | null>(job);
  jobRef.current = job;
  useEffect(() => {
    if (!checkWatch) return;
    const outcome = settleBridgeCheckJob(checkWatch.watch, job, jobObs, checkWatch.bridgeName);
    if (outcome.checkWatch === checkWatch.watch) return;
    setCheckWatch(
      outcome.checkWatch
        ? {
            watch: outcome.checkWatch,
            bridgeName: checkWatch.bridgeName,
            bridge: checkWatch.bridge,
          }
        : null,
    );
    if (outcome.status === 'done') {
      setFeedback({ severity: 'success', text: outcome.message });
      if (checkWatch.bridge) onClaimed?.(checkWatch.bridge, true);
    } else if (outcome.status === 'failed' || outcome.status === 'unknown') {
      setFeedback({ severity: 'error', text: outcome.message });
      void loginResource?.load();
    }
  }, [checkWatch, job, jobObs, loginResource, onClaimed]);

  const submitClaim = async (
    deviceId: string,
    name: string,
    claimCode: string,
    assign: boolean,
    basedOn: string | null,
  ) => {
    const baseBody = {
      deviceId: deviceId.trim(),
      name: name.trim(),
      claimCode: claimCode.trim(),
    };
    if (assign) {
      if (!loginResource) {
        throw new Error('Could not load the current gate connection. Reload and try again.');
      }
      const outcome = await executeBridgeAssign({
        loginResource,
        expectedRevision: basedOn,
        currentJob: jobRef.current,
        jobObs,
        getCurrentJob: () => jobRef.current,
        getCurrentJobObs: getJobObs,
        request: {
          kind: 'claim',
          ...baseBody,
          postClaim: (body) =>
            gapi<{
              bridge: BridgeDeviceInfo;
              login?: GateLoginWithHolds;
              checking?: boolean;
              jobId?: string;
              revision?: string;
            }>('POST', '/bridges', body),
        },
      });
      if (!outcome.bridge) throw new Error('Bridge registration did not return a device.');
      if (outcome.status === 'checking' && outcome.checkWatch) {
        setCheckWatch({
          watch: outcome.checkWatch,
          bridgeName: outcome.bridge.name,
          bridge: outcome.bridge,
        });
        setFeedback({ severity: 'success', text: outcome.message });
        return { bridge: outcome.bridge, checking: true };
      }
      if (outcome.status === 'failed' || outcome.status === 'unknown') {
        throw new Error(outcome.message);
      }
      return { bridge: outcome.bridge, checking: false };
    }
    const reply = await gapi<{ bridge: BridgeDeviceInfo }>('POST', '/bridges', baseBody);
    return { bridge: reply.bridge, checking: false };
  };

  const handleLanClaim = async (event: FormEvent) => {
    event.preventDefault();
    const claimAssign = lanAssignChoice?.assign === true;
    const claimBasedOn = lanAssignChoice?.basedOn ?? loginState.revision;
    setLanClaiming(true);
    setFeedback(null);
    try {
      const { bridge: created, checking } = await submitClaim(
        lanDeviceId,
        lanName,
        lanClaimCode,
        claimAssign,
        claimBasedOn,
      );
      setLanDeviceId('');
      setLanName('');
      setLanClaimCode('');
      setLanAssignChoice(null);
      if (!claimAssign) {
        setFeedback({
          severity: 'success',
          text: `Registered bridge "${created.name}".`,
        });
        onClaimed?.(created, false);
      } else if (!checking) {
        setFeedback({
          severity: 'success',
          text: `Registered bridge "${created.name}" and switched gate to Serial Bridge.`,
        });
        onClaimed?.(created, true);
      }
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
              lanAssign={lanAssignChoice?.assign === true}
              setLanAssign={(checked) =>
                setLanAssignChoice({
                  assign: checked,
                  basedOn: loginState.revision,
                  userSet: true,
                })
              }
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
            loginRevision={loginState.revision}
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
            loginRevision={loginState.revision}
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
