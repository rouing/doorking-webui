import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { sleepAbortable } from '@rouing/doorking-protocol/stream-utils';
import { Button, Checkbox, Divider, TextField } from 'material/react';
import type { BridgeDeviceInfo } from '../../types.ts';
import { errorText, fetchGithubBridgeAppBinary, getPendingBridgeStatus } from '../../api.ts';
import { formatClaimCode, sha256Hex } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import { reconcileBridgeAssignChoice, type BridgeAssignChoice } from '../gate-login.ts';
import { Alert, FieldRow, Inline, NativeField, Stack, Typography } from '../../ui/index.ts';
import { serverHostError, type BridgeProvisionInfo } from '../../bridge/provisioning.ts';
import type { BleOtaProgress } from '../../bridge/web-bluetooth.ts';
import { ESP_IMAGE_HEADER_MAGIC, validateAppImage } from '../../bridge/web-flasher.ts';
import { CarrierBleOtaPanel } from './CarrierBleOtaPanel.tsx';
import {
  BridgeInfoSummary,
  buildPayloadFromDraft,
  ConfigFields,
  hasConfigChanges,
  isChooserCancelled,
  isSec2LockError,
  makeInitialDraft,
  type CarrierConnection,
  type ConfigDraft,
  type Feedback,
} from './shared.tsx';

interface CarrierProvisionSectionProps {
  visible: boolean;
  openRef: RefObject<boolean>;
  supported: boolean;
  unsupportedMessage: ReactNode;
  intro?: ReactNode;
  connectLabel: string;
  reconnectLabel: string;
  carrierLabel: string;
  gatePhone?: string;
  bridgeHost: string | null;
  loginRevision: string | null;
  onFeedback: (feedback: Feedback | null) => void;
  submitClaim: (
    deviceId: string,
    name: string,
    claimCode: string,
    assign: boolean,
    basedOn: string | null,
  ) => Promise<{ bridge: BridgeDeviceInfo; checking: boolean }>;
  onClaimed?: (bridge: BridgeDeviceInfo, assigned: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  startConnect: () => (isStale: () => boolean) => Promise<CarrierConnection | null>;
}

export function CarrierProvisionSection({
  visible,
  openRef,
  supported,
  unsupportedMessage,
  intro,
  connectLabel,
  reconnectLabel,
  carrierLabel,
  gatePhone,
  bridgeHost,
  loginRevision,
  onFeedback,
  submitClaim,
  onClaimed,
  onBusyChange,
  startConnect,
}: CarrierProvisionSectionProps) {
  const phone = usePhone();
  const fieldDensity = phone ? 'default' : 'compact';
  const connRef = useRef<CarrierConnection | null>(null);
  const genRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<BridgeProvisionInfo | null>(null);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [lastSavedPayloadJson, setLastSavedPayloadJson] = useState<string | null>(null);
  const [restartMsg, setRestartMsg] = useState('');
  const [claimName, setClaimName] = useState('');
  const [claimCode, setClaimCode] = useState('');
  const [assignChoice, setAssignChoice] = useState<BridgeAssignChoice | null>(null);
  const [assignExpiredMsg, setAssignExpiredMsg] = useState('');
  const [sec2Unlocked, setSec2Unlocked] = useState(false);
  const [sec2User, setSec2User] = useState('');
  const [sec2Pass, setSec2Pass] = useState('');

  // BLE OTA state
  const otaAbortRef = useRef<AbortController | null>(null);
  const [otaSource, setOtaSource] = useState<'github' | 'local'>('github');
  const [otaLocalFile, setOtaLocalFile] = useState<File | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [otaStage, setOtaStage] = useState('');
  const [otaProgress, setOtaProgress] = useState<BleOtaProgress | null>(null);

  const closeConnection = useCallback(async () => {
    otaAbortRef.current?.abort();
    otaAbortRef.current = null;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    const conn = connRef.current;
    connRef.current = null;
    setConnected(false);
    setInfo(null);
    setDraft(null);
    setLastSavedPayloadJson(null);
    setRestartMsg('');
    setClaimCode('');
    setSec2Unlocked(false);
    setSec2User('');
    setSec2Pass('');
    setOtaBusy(false);
    setOtaStage('');
    setOtaProgress(null);
    setOtaLocalFile(null);
    if (conn) await conn.close().catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      genRef.current += 1;
      void closeConnection();
    };
  }, [closeConnection]);

  useEffect(() => {
    if (!visible) {
      setAssignChoice(null);
      setAssignExpiredMsg('');
      return;
    }
    const { choice, expired } = reconcileBridgeAssignChoice(
      assignChoice,
      loginRevision,
      false,
      busy,
    );
    if (choice !== assignChoice) setAssignChoice(choice);
    if (expired) {
      setAssignExpiredMsg(
        'The gate connection changed. Re-select Switch gate to Serial Bridge if you still want to assign.',
      );
    }
  }, [visible, assignChoice, loginRevision, busy]);

  useEffect(() => {
    onBusyChange?.(busy || otaBusy);
  }, [busy, otaBusy, onBusyChange]);

  useEffect(
    () => () => {
      onBusyChange?.(false);
    },
    [onBusyChange],
  );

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
        setDraft(makeInitialDraft(conn.info, bridgeHost));
        setLastSavedPayloadJson(null);
        setClaimName((prev) => prev || (gatePhone ? `Bridge ${gatePhone}` : 'Main Gate Bridge'));
        setClaimCode(conn.info.claimCode ? formatClaimCode(conn.info.claimCode) : '');
      } catch (err) {
        if (!isStale()) {
          await closeConnection();
          if (!isChooserCancelled(err)) {
            onFeedback({ severity: 'error', text: errorText(err) });
          }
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
      setDraft(makeInitialDraft(nextInfo, bridgeHost));
      setLastSavedPayloadJson(null);
      if (nextInfo.claimCode) {
        setClaimCode(formatClaimCode(nextInfo.claimCode));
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
      onFeedback({
        severity: 'success',
        text: `Security 2 session unlocked over ${carrierLabel}.`,
      });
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

  const hostError = draft ? serverHostError(draft.serverHost) : undefined;

  const handleConfigure = async (event: FormEvent) => {
    event.preventDefault();
    const conn = connRef.current;
    if (!conn || !info || !draft) return;
    if (hostError) {
      onFeedback({ severity: 'error', text: hostError });
      return;
    }
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    setRestartMsg('');
    try {
      const hasWifi = info.features.includes('wifi');
      const payload = buildPayloadFromDraft(draft, hasWifi);
      const reply = await conn.configure(payload, info);
      if (!openRef.current || gen !== genRef.current) return;
      setLastSavedPayloadJson(JSON.stringify(payload));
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

  const needsConfigure = useMemo(() => {
    if (!info || !draft) return false;
    const hasWifi = info.features.includes('wifi');
    if (hostError) return hasConfigChanges(draft, info, hasWifi);
    const payload = buildPayloadFromDraft(draft, hasWifi);
    if (lastSavedPayloadJson !== null && lastSavedPayloadJson === JSON.stringify(payload)) {
      return false;
    }
    return hasConfigChanges(draft, info, hasWifi);
  }, [info, draft, hostError, lastSavedPayloadJson]);

  const pollUntilReady = async (
    phoneNum: string,
    deviceId: string,
    maxWaitMs: number,
    checkImmediately: boolean,
    signal: AbortSignal,
    isStale: () => boolean,
  ): Promise<'ready' | 'already_registered' | 'timeout' | 'aborted'> => {
    const startedAt = Date.now();
    if (checkImmediately) {
      try {
        const status = await getPendingBridgeStatus(phoneNum, deviceId);
        if (isStale() || signal.aborted) return 'aborted';
        if (status.ready) return 'ready';
        if (status.alreadyRegistered) return 'already_registered';
      } catch {
        if (isStale() || signal.aborted) return 'aborted';
      }
      onFeedback({ severity: 'info', text: 'Waiting for bridge to connect to server… (0s)' });
    }

    while (Date.now() - startedAt < maxWaitMs) {
      try {
        await sleepAbortable(
          2000,
          signal,
          () => new DOMException('Operation aborted.', 'AbortError'),
        );
      } catch {
        return 'aborted';
      }
      if (isStale() || signal.aborted) return 'aborted';
      const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      onFeedback({
        severity: 'info',
        text: `Waiting for bridge to connect to server… (${elapsedSec}s)`,
      });
      try {
        const status = await getPendingBridgeStatus(phoneNum, deviceId);
        if (isStale() || signal.aborted) return 'aborted';
        if (status.ready) return 'ready';
        if (status.alreadyRegistered) return 'already_registered';
      } catch {
        if (isStale() || signal.aborted) return 'aborted';
      }
    }
    return 'timeout';
  };

  const handleSaveAndClaim = async () => {
    const conn = connRef.current;
    if (!info || !draft || !claimName.trim() || !claimCode.trim()) return;
    const gen = genRef.current;
    const isStale = () => !openRef.current || gen !== genRef.current;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;

    // Capture the assignment choice and its base revision before configuring/polling.
    const claimAssign = assignChoice?.assign === true;
    const claimBasedOn = assignChoice?.basedOn ?? loginRevision;
    setBusy(true);
    onFeedback(null);
    setRestartMsg('');

    try {
      const hasWifi = info.features.includes('wifi');
      const shouldConfigure = needsConfigure;

      if (shouldConfigure) {
        if (hostError) {
          onFeedback({ severity: 'error', text: hostError });
          return;
        }
        if (!conn) {
          onFeedback({ severity: 'error', text: 'Not connected to the bridge.' });
          return;
        }
        const payload = buildPayloadFromDraft(draft, hasWifi);
        await conn.configure(payload, info);
        if (isStale() || controller.signal.aborted) return;
        setLastSavedPayloadJson(JSON.stringify(payload));
        onFeedback({
          severity: 'info',
          text: 'Saved settings — waiting for bridge to restart and connect to server...',
        });
      }

      if (gatePhone) {
        const maxWaitSec = shouldConfigure ? 45 : 30;
        const pollResult = await pollUntilReady(
          gatePhone,
          info.deviceId,
          maxWaitSec * 1000,
          !shouldConfigure,
          controller.signal,
          isStale,
        );
        if (pollResult === 'aborted' || isStale() || controller.signal.aborted) return;
        if (pollResult === 'already_registered') {
          onFeedback({ severity: 'warning', text: 'This bridge is already registered to a gate.' });
          return;
        }
        if (pollResult === 'timeout') {
          onFeedback({
            severity: 'warning',
            text: `Bridge did not connect to the server within ${maxWaitSec}s — check Wi-Fi/Ethernet and click Claim again once it's online.`,
          });
          return;
        }
      }

      if (isStale() || controller.signal.aborted) return;
      const { bridge: created, checking } = await submitClaim(
        info.deviceId,
        claimName,
        claimCode,
        claimAssign,
        claimBasedOn,
      );
      if (isStale() || controller.signal.aborted) return;
      setAssignChoice(null);
      setAssignExpiredMsg('');
      if (!checking) {
        onFeedback({
          severity: 'success',
          text: claimAssign
            ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
            : `Registered bridge "${created.name}".`,
        });
        onClaimed?.(created, claimAssign);
      }
    } catch (err) {
      if (!isStale() && !controller.signal.aborted) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (pollAbortRef.current === controller) pollAbortRef.current = null;
      if (!isStale()) setBusy(false);
    }
  };

  const handleBleOta = () => {
    const conn = connRef.current;
    if (!conn?.flashOta || !info || otaBusy || busy) return;
    if (otaSource === 'github' && !gatePhone) {
      onFeedback({ severity: 'error', text: 'Select a local .bin file when no gate is selected.' });
      return;
    }
    if (otaSource === 'local' && !otaLocalFile) {
      onFeedback({ severity: 'error', text: 'Select a local .bin firmware file first.' });
      return;
    }

    const gen = genRef.current;
    const isStale = () => !openRef.current || gen !== genRef.current;
    const controller = new AbortController();
    otaAbortRef.current = controller;

    void (async () => {
      setOtaBusy(true);
      setOtaProgress(null);
      setOtaStage(
        otaSource === 'github'
          ? 'Downloading firmware from GitHub...'
          : 'Reading local firmware file...',
      );
      onFeedback(null);

      try {
        let bytes: Uint8Array;
        let label = '';
        if (otaSource === 'github') {
          if (!gatePhone) throw new Error('Select a gate before downloading firmware from GitHub.');
          const fetched = await fetchGithubBridgeAppBinary(gatePhone, info.boardVariant);
          if (isStale() || controller.signal.aborted) return;
          const expectedSha = fetched.sha256.trim().toLowerCase();
          if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
            throw new Error('Downloaded firmware is missing a valid SHA-256 checksum.');
          }
          const actualSha = await sha256Hex(fetched.bytes);
          if (isStale() || controller.signal.aborted) return;
          if (actualSha !== expectedSha) {
            throw new Error(
              `Downloaded firmware checksum mismatch: expected ${expectedSha}, got ${actualSha}.`,
            );
          }
          bytes = fetched.bytes;
          label = fetched.version ? `${fetched.filename} (${fetched.version})` : fetched.filename;
        } else {
          if (!otaLocalFile) throw new Error('Select a local firmware file to upload.');
          bytes = new Uint8Array(await otaLocalFile.arrayBuffer());
          if (isStale() || controller.signal.aborted) return;
          label = otaLocalFile.name;
        }

        const sizeCheck = validateAppImage(bytes);
        if (!sizeCheck.ok) throw new Error(sizeCheck.error);
        if (bytes[0] !== ESP_IMAGE_HEADER_MAGIC) {
          throw new Error('Firmware image does not start with a valid ESP32 image header (0xE9).');
        }

        if (!conn.flashOta)
          throw new Error('Connected Bluetooth session does not support firmware updates.');
        setOtaStage(`Streaming ${label} over Bluetooth...`);
        await conn.flashOta(
          bytes,
          info.boardVariant,
          (p) => {
            if (!isStale()) setOtaProgress(p);
          },
          { signal: controller.signal },
        );
        if (isStale()) return;
        setOtaStage('Complete — bridge is restarting with new firmware.');
        onFeedback({
          severity: 'success',
          text: `Bluetooth firmware update (${label}) installed. The bridge is restarting.`,
        });
      } catch (err) {
        if (isStale()) return;
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          setOtaStage('Aborted.');
          onFeedback({ severity: 'info', text: 'Bluetooth firmware update aborted.' });
        } else {
          if (isSec2LockError(err)) setSec2Unlocked(false);
          setOtaStage('');
          onFeedback({ severity: 'error', text: errorText(err) });
        }
      } finally {
        if (otaAbortRef.current === controller) otaAbortRef.current = null;
        if (!isStale()) setOtaBusy(false);
      }
    })();
  };

  const handleAbortBleOta = () => {
    otaAbortRef.current?.abort();
    void connRef.current?.abortOta?.().catch(() => {});
  };

  return (
    <Stack gap={16} style={{ display: visible ? 'flex' : 'none' }}>
      {intro}

      {!supported ? (
        <Alert severity="info">{unsupportedMessage}</Alert>
      ) : (
        <Inline gap={8} align="center" wrap>
          <Button
            variant="filled"
            loading={busy}
            disabled={busy || otaBusy}
            onClick={handleConnect}
          >
            {connected ? reconnectLabel : connectLabel}
          </Button>
          {connected && (
            <>
              {connRef.current?.refresh && (
                <Button
                  variant="tonal"
                  disabled={busy || otaBusy}
                  onClick={() => {
                    void handleRefresh();
                  }}
                >
                  Refresh info
                </Button>
              )}
              {info?.features.includes('identify_led') && (!info.sec2Required || sec2Unlocked) && (
                <Button
                  variant="tonal"
                  disabled={busy || otaBusy}
                  onClick={() => {
                    void handleBlink();
                  }}
                >
                  Blink
                </Button>
              )}
              <Button
                variant="text"
                disabled={busy || otaBusy}
                onClick={() => {
                  void closeConnection();
                }}
              >
                Disconnect
              </Button>
            </>
          )}
        </Inline>
      )}

      {restartMsg && <Alert severity="info">{restartMsg}</Alert>}

      {info && (
        <Stack gap={16}>
          <BridgeInfoSummary info={info} />
          {info.sec2Required && !sec2Unlocked ? (
            connRef.current?.authenticateSec2 ? (
              <form onSubmit={handleSec2Unlock} autoComplete="off">
                <Stack gap={12}>
                  <Alert severity="info">
                    This bridge is already linked. Enter a one-time local sign-in grant or offline
                    break-glass credential to unlock Security 2 over {carrierLabel}.
                  </Alert>
                  <Inline gap={12} align="flex-end" wrap>
                    <div style={{ flex: phone ? '1 1 100%' : '0 1 200px', minWidth: 0 }}>
                      <Field label="Local username">
                        <TextField
                          variant="filled"
                          density={fieldDensity}
                          value={sec2User}
                          required
                          disabled={busy}
                          aria-label="Local username"
                          onInput={(e) => setSec2User(e.detail.value)}
                        />
                      </Field>
                    </div>
                    <div style={{ flex: phone ? '1 1 100%' : '0 1 200px', minWidth: 0 }}>
                      <Field label="Password / secret">
                        <NativeField
                          type="password"
                          value={sec2Pass}
                          required
                          disabled={busy}
                          aria-label="Password or secret"
                          autoComplete="off"
                          fullWidth
                          onChange={(e) => setSec2Pass(e.target.value)}
                        />
                      </Field>
                    </div>
                    <Button
                      type="submit"
                      variant="filled"
                      disabled={busy || !sec2User.trim() || !sec2Pass}
                    >
                      Unlock with Security 2
                    </Button>
                  </Inline>
                </Stack>
              </form>
            ) : (
              <Alert severity="warning">
                This bridge is already linked and requires a Security 2 local credential or one-time
                grant to change settings over {carrierLabel}. Use{' '}
                <strong>Provision over LAN</strong> (<code>http://&lt;host&gt;/</code> with Security
                2) or USB-C console/Web Serial.
              </Alert>
            )
          ) : (
            draft && (
              <>
                <form onSubmit={handleConfigure} autoComplete="off">
                  <Stack gap={12}>
                    <ConfigFields
                      draft={draft}
                      setDraft={setDraft}
                      hasWifi={info.features.includes('wifi')}
                      busy={busy}
                    />
                    <div>
                      <Button type="submit" variant="filled" disabled={busy || Boolean(hostError)}>
                        Save bridge settings
                      </Button>
                    </div>
                  </Stack>
                </form>

                {!info.linked && (
                  <>
                    <Divider />
                    <Stack gap={12}>
                      <Typography as="span" variant="titleSmall">
                        One-click claim to this gate
                      </Typography>
                      <Inline gap={12} align="flex-end" wrap>
                        <div style={{ flex: phone ? '1 1 100%' : '0 1 200px', minWidth: 0 }}>
                          <Field label="Name">
                            <TextField
                              variant="filled"
                              density={fieldDensity}
                              value={claimName}
                              required
                              disabled={busy}
                              placeholder="Main Gate Bridge"
                              maxlength={64}
                              aria-label="Name"
                              onInput={(e) => setClaimName(e.detail.value)}
                            />
                          </Field>
                        </div>
                        <div style={{ flex: phone ? '1 1 100%' : '0 1 160px', minWidth: 0 }}>
                          <Field label="Claim code">
                            <TextField
                              variant="filled"
                              density={fieldDensity}
                              value={claimCode}
                              required
                              disabled={busy}
                              placeholder="XXXX-XXXX"
                              maxlength={9}
                              aria-label="Claim code"
                              onInput={(e) => setClaimCode(formatClaimCode(e.detail.value))}
                            />
                          </Field>
                        </div>
                        <Button
                          variant="filled"
                          loading={busy}
                          disabled={
                            busy ||
                            !claimName.trim() ||
                            !claimCode.trim() ||
                            (needsConfigure && Boolean(hostError))
                          }
                          onClick={() => {
                            void handleSaveAndClaim();
                          }}
                        >
                          {needsConfigure ? 'Save & Claim' : 'Claim bridge'}
                        </Button>
                      </Inline>
                      <FieldRow
                        disabled={busy}
                        control={
                          <Checkbox
                            checked={assignChoice?.assign === true}
                            disabled={busy}
                            onChange={(e) => {
                              setAssignExpiredMsg('');
                              setAssignChoice({
                                assign: e.detail.checked,
                                basedOn: loginRevision,
                                userSet: true,
                              });
                            }}
                          />
                        }
                        label="Switch gate to Serial Bridge after claiming"
                      />
                      {assignExpiredMsg && (
                        <Typography variant="bodySmall" tone="muted">
                          {assignExpiredMsg}
                        </Typography>
                      )}
                    </Stack>
                  </>
                )}

                {connRef.current?.flashOta && (
                  <>
                    <Divider />
                    <CarrierBleOtaPanel
                      boardVariant={info.boardVariant}
                      gatePhone={gatePhone}
                      busy={busy}
                      otaSource={otaSource}
                      setOtaSource={setOtaSource}
                      otaLocalFile={otaLocalFile}
                      setOtaLocalFile={setOtaLocalFile}
                      otaBusy={otaBusy}
                      otaStage={otaStage}
                      otaProgress={otaProgress}
                      onStart={handleBleOta}
                      onAbort={handleAbortBleOta}
                    />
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
