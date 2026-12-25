import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, Progress, TextField, Tooltip } from 'material/react';
import type {
  BoardModel,
  BoardRevision,
  BridgeDeviceInfo,
  ConnType,
  GateLogin,
  MemPlus,
  RelayHold,
  SystemFamily,
  TransportsInfo,
} from '../../types.ts';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import { errorText, type GateApi } from '../../api.ts';
import { fmtTime, relayLabel } from '../../format.ts';
import {
  CONN_TYPE_HELP,
  CONN_TYPE_LABELS,
  connTypeOptions,
  DEFAULT_CONN_TYPE,
  defaultNetPortFor,
  DEFAULT_SERIAL_BAUD,
  EMPTY_GATE_LINK_FORM,
  formatBoardVariant,
  formatKeySource,
  gateLoginPayload,
  isClientConnType,
  isDirectConnType,
  liveRelaysSupported,
  LOCAL_SERIAL_UNSUPPORTED_NOTE,
  selectSerialBaud,
  serialBaudChoices,
} from '../../lib/shared.ts';
import {
  loadWebSerialPrefs,
  runWebSerialLoginVerify,
  saveWebSerialPrefs,
  type LocalSyncPhase,
} from '../../serial/local-sync.ts';
import {
  isWebSerialSupported,
  requestSerialPort,
  type SerialFlowControl,
} from '../../serial/web-serial-stream.ts';
import { Choice, Field } from '../../panes/fields.tsx';
import { BoardProfileFields } from '../BoardProfileFields.tsx';
import {
  formatProfileMismatchNotice,
  profileDiffPayload,
  removeRelayHoldRecord,
  shouldReloadLoginAfterError,
  webSerialProfilePreSavePayload,
  webSerialVerifyErrorOutcome,
} from '../gate-login.ts';
import { useConfirm } from '../../Confirm.tsx';
import { usePhone } from '../../phone.ts';
import {
  Alert,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';

interface GateLoginCardProps {
  gapi: GateApi;
  transports?: TransportsInfo;
  boardModels?: { model: BoardModel; systemFamily: SystemFamily }[];
  boardRevisions?: BoardRevision[];
  onJobStarted: () => void;
  onConnTypeCheckStarted?: () => void; // a connection type change started its checking pull (instead of onJobStarted)
  phone: string;
  relayLabels?: Partial<Record<string, string>>;
  onChange?: () => void; // reloads gate session metadata after synchronous connType/baud/profile updates
}

const loginForm = (login: GateLogin) => ({
  ...EMPTY_GATE_LINK_FORM,
  masterCode: '',
  dksUser: login.dksUser,
  dksPhone: login.dksPhone ?? '',
  netHost: login.netHost ?? '',
  netPort: String(login.netPort ?? defaultNetPortFor(login.systemFamily)),
  serialDevice: login.serialDevice ?? '',
  serialBaud: String(login.serialBaud ?? DEFAULT_SERIAL_BAUD),
  bridgeDevice: login.bridge?.id ?? '',
});

/**
 * The gate's connection (admins): connection type, DKS Cloud login or direct-link target, and master code.
 */
export function GateLoginCard({
  phone,
  relayLabels,
  gapi,
  transports,
  boardModels,
  boardRevisions,
  onJobStarted,
  onConnTypeCheckStarted,
  onChange,
}: GateLoginCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const bridgeDotId = useId();
  const [login, setLogin] = useState<(GateLogin & { relayHolds: RelayHold[] }) | null>(null);
  const [form, setForm] = useState({ ...EMPTY_GATE_LINK_FORM, masterCode: '' });
  const [boardModel, setBoardModel] = useState<BoardModel | null>(null);
  const [boardRevision, setBoardRevision] = useState<BoardRevision | null>(null);
  const [memPlus, setMemPlus] = useState<MemPlus | null>(null);
  const [connType, setConnType] = useState<ConnType>(DEFAULT_CONN_TYPE);
  const [flowControl, setFlowControl] = useState<SerialFlowControl>(
    () => loadWebSerialPrefs(phone).flowControl,
  );
  const [busy, setBusy] = useState(false);
  const [removingHold, setRemovingHold] = useState<number | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [serialLog, setSerialLog] = useState<string[]>([]);
  const [serialProgress, setSerialProgress] = useState<number | null>(null);
  const [serialPhase, setSerialPhase] = useState<LocalSyncPhase | null>(null);
  const [availableBridges, setAvailableBridges] = useState<BridgeDeviceInfo[]>([]);
  const [bridgeStatus, setBridgeStatus] = useState<{
    bridge: BridgeDeviceInfo | null;
    serialBaudWarning?: string;
  } | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [confirmDialog, confirm] = useConfirm();
  const abortRef = useRef<AbortController | null>(null);
  const serialPhaseRef = useRef<LocalSyncPhase | null>(null);
  const mountedRef = useRef(true);
  const reqId = useRef(0);
  const fetchLogin = useCallback(async () => {
    const raw = await gapi<GateLogin>('GET', '/login');
    const reply: GateLogin & { relayHolds: RelayHold[] } = {
      ...raw,
      capabilities: normalizeGateCapabilities(raw.capabilities, raw.systemFamily),
    };
    const nextBridge =
      reply.connType === 'serial_bridge'
        ? await gapi<{ bridges: BridgeDeviceInfo[]; serialBaudWarning?: string }>('GET', '/bridges')
            .then((res) => ({
              bridge: res.bridges.find((b) => b.active) ?? null,
              serialBaudWarning: res.serialBaudWarning,
            }))
            .catch(() => ({ bridge: reply.bridge ?? null }))
        : null;
    return { reply, nextBridge };
  }, [gapi]);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const { reply, nextBridge } = await fetchLogin();
      if (reqId.current === id) {
        const { bauds, defaultBaud } = serialBaudChoices(reply.capabilities);
        const nextForm = loginForm(reply);
        const nextBaud = selectSerialBaud(Number(nextForm.serialBaud), bauds, defaultBaud);
        nextForm.serialBaud = nextBaud !== null ? String(nextBaud) : '';
        setLogin(reply);
        setForm(nextForm);
        setBoardModel(reply.boardModel ?? null);
        setBoardRevision(reply.boardModel ? (reply.boardRevision ?? null) : null);
        setMemPlus(reply.capabilities.supportsMemPlus ? (reply.memPlus ?? null) : null);
        setConnType(reply.connType ?? DEFAULT_CONN_TYPE);
        setFlowControl(loadWebSerialPrefs(phone, reply.serialBaud, reply.systemFamily).flowControl);
        setBridgeStatus(nextBridge);
        setError('');
      }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [fetchLogin, phone]);
  const refreshLoginOnly = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const { reply, nextBridge } = await fetchLogin();
      if (reqId.current === id) {
        setLogin(reply);
        setBridgeStatus(nextBridge);
      }
    } catch {
      // Preserve the active error banner and unsaved form values if the background reload fails.
    }
  }, [fetchLogin]);
  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      reqId.current += 1;
      if (serialPhaseRef.current !== 'committing') abortRef.current?.abort();
    };
  }, [load]);
  const loadAvailableBridges = useCallback(async () => {
    if (transports?.bridgeEnabled === false) return;
    try {
      const reply = await gapi<{ bridges: BridgeDeviceInfo[] }>('GET', '/bridges');
      setAvailableBridges(
        reply.bridges.filter((b) => b.state !== 'revoked' && b.revokedAt === null),
      );
    } catch {
      // Keep currently assigned bridge selectable even if list cannot be loaded.
    }
  }, [gapi, transports?.bridgeEnabled]);
  useEffect(() => {
    if (connType === 'serial_bridge') void loadAvailableBridges();
  }, [connType, loadAvailableBridges]);
  const savedConnType = login?.connType ?? DEFAULT_CONN_TYPE;
  const connTypeChanged = Boolean(login) && connType !== savedConnType;
  const direct = isDirectConnType(connType);
  const client = isClientConnType(connType);
  const webSerialSupported = isWebSerialSupported();
  const changingMasterOnLocalSerial = client && Boolean(form.masterCode.trim());
  const allowedPorts = transports?.allowedPorts ?? [];
  const activeBridge =
    bridgeStatus?.bridge ?? (savedConnType === 'serial_bridge' ? (login?.bridge ?? null) : null);
  const serialBaudWarning = bridgeStatus?.serialBaudWarning;
  const bridgeChoices: BridgeDeviceInfo[] = [
    ...(login?.bridge ? [login.bridge] : []),
    ...availableBridges.filter(
      (b) => b.id !== login?.bridge?.id && b.state !== 'revoked' && b.revokedAt === null,
    ),
  ];
  const bridgeSelectOptions: readonly (readonly [string, string])[] =
    bridgeChoices.length === 0
      ? [['', 'No bridges registered for this gate']]
      : [
          ...(!form.bridgeDevice ? [['', 'Select a bridge device…'] as const] : []),
          ...bridgeChoices.map(
            (b) =>
              [
                b.id,
                `${b.name} (${b.displayId}) · ${b.online ? 'Online' : 'Offline'} · ${formatBoardVariant(b.boardVariant)}${b.state === 'revoked' ? ' · Revoked' : ''}`,
              ] as const,
          ),
        ];
  const showWifiRssi =
    Boolean(activeBridge?.features?.includes('wifi')) &&
    activeBridge?.wifiRssi !== null &&
    activeBridge?.wifiRssi !== undefined;
  const canIdentifyLed = Boolean(activeBridge?.features?.includes('identify_led'));
  const liveRelays = liveRelaysSupported(login);
  const supportsMemPlus = Boolean(login?.capabilities.supportsMemPlus);
  const { bauds: offeredBauds, defaultBaud } = serialBaudChoices(login?.capabilities);
  const effectiveSerialBaud = selectSerialBaud(Number(form.serialBaud), offeredBauds, defaultBaud);
  const needsBaud = client || connType === 'rs232';
  const baudUnavailable = Boolean(login && needsBaud && effectiveSerialBaud === null);
  const mismatchNotice = login
    ? formatProfileMismatchNotice(login.systemFamily, login.profileCheck)
    : null;
  const relayHolds = login?.relayHolds ?? [];
  const set = (key: keyof typeof form, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const removeHold = async (hold: RelayHold) => {
    if (removingHold !== null || busy) return;
    const label = relayLabel(relayLabels ?? {}, hold.relay);
    const ok = await confirm({
      title: `Remove hold record for ${label}?`,
      body:
        `This does not release the relay and sends nothing to the gate. It only removes the app's record that ${label} is held open. Use it after checking at the gate that the relay is not held.` +
        (hold.releaseAt ? ' Its scheduled auto-release timer will also be dropped.' : ''),
      action: 'Remove record',
      color: 'red',
    });
    if (!ok) return;
    setError('');
    setInfo('');
    setRemovingHold(hold.relay);
    try {
      const nextHolds = await removeRelayHoldRecord(gapi, hold.relay);
      setLogin((prev) => (prev ? { ...prev, relayHolds: nextHolds } : prev));
      setInfo(`Removed hold record for ${label}.`);
    } catch (err) {
      setError(`Not removed: ${errorText(err)}`);
      if (shouldReloadLoginAfterError(err, 'removeHold')) void refreshLoginOnly();
    } finally {
      setRemovingHold(null);
    }
  };
  const identifyBridge = async () => {
    if (bridgeBusy || !activeBridge) return;
    setError('');
    setInfo('');
    setBridgeBusy(true);
    try {
      await gapi<{ ok: boolean; ledSupported?: boolean }>(
        'POST',
        `/bridges/${encodeURIComponent(activeBridge.id)}/identify`,
        {},
      );
      setInfo('Identify LED triggered on bridge.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBridgeBusy(false);
    }
  };
  const revokeBridge = async () => {
    if (bridgeBusy || !activeBridge || activeBridge.state === 'revoked') return;
    const ok = await confirm({
      title: `Revoke ${activeBridge.name}?`,
      body: 'Revoking immediately disconnects this bridge, stops any running job, and prevents it from reconnecting until it is forgotten and re-claimed. This gate will keep referencing it until you select another bridge or connection.',
      action: 'Revoke bridge',
      color: 'red',
    });
    if (!ok) return;
    setError('');
    setInfo('');
    setBridgeBusy(true);
    try {
      const reply = await gapi<{ ok?: boolean; bridge?: BridgeDeviceInfo }>(
        'POST',
        `/bridges/${encodeURIComponent(activeBridge.id)}/revoke`,
        { confirm: true },
      );
      setBridgeStatus((prev) => ({
        ...prev,
        bridge: reply.bridge ?? { ...activeBridge, state: 'revoked', online: false },
      }));
      setInfo('Bridge revoked.');
      await load();
      await loadAvailableBridges();
      onChange?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBridgeBusy(false);
    }
  };
  const save = async () => {
    if (busy) return;
    setError('');
    if (needsBaud && effectiveSerialBaud === null) {
      setError('No serial baud rate is available for this gate.');
      return;
    }
    const profileForm = { boardModel, boardRevision, memPlus };
    const profileDiff = login ? profileDiffPayload(login, profileForm, supportsMemPlus) : {};
    const hasProfileChange = Object.keys(profileDiff).length > 0;
    const hasConnectionChange = Boolean(
      connTypeChanged ||
      form.masterCode.trim() ||
      (direct
        ? connType === 'network_tcp'
          ? form.netHost.trim() !== (login?.netHost ?? '') ||
            form.netPort.trim() !== String(login?.netPort ?? defaultNetPortFor(login?.systemFamily))
          : connType === 'rs232'
            ? form.serialDevice.trim() !== (login?.serialDevice ?? '') ||
              effectiveSerialBaud !== (login?.serialBaud ?? defaultBaud)
            : form.bridgeDevice !== (login?.bridge?.id ?? '')
        : form.dksUser.trim() !== (login?.dksUser ?? '') ||
          Boolean(form.dksPassword) ||
          form.dksPhone.trim() !== (login?.dksPhone ?? '')),
    );
    const onlyProfileChanged = hasProfileChange && !hasConnectionChange;
    const saveForm =
      effectiveSerialBaud === null || String(effectiveSerialBaud) === form.serialBaud
        ? form
        : { ...form, serialBaud: String(effectiveSerialBaud) };

    if (client) {
      if (effectiveSerialBaud === null) return;
      const baudRate = effectiveSerialBaud;
      const prevPrefs = loadWebSerialPrefs(phone, login?.serialBaud, login?.systemFamily);
      const flowChanged = prevPrefs.flowControl !== flowControl;
      const newMasterCode = form.masterCode.trim();
      if (newMasterCode) {
        if (!webSerialSupported) {
          setError(
            `Verifying a new master code over Local RS-232 requires desktop Chrome/Edge/Opera. ${LOCAL_SERIAL_UNSUPPORTED_NOTE}`,
          );
          return;
        }
        if (!/^\d{4}$/.test(newMasterCode)) {
          setError('Master code must be 4 digits.');
          return;
        }
        // CRITICAL: requestSerialPort() must be called directly inside the click handler before any await!
        let port: SerialPort;
        try {
          port = await requestSerialPort();
        } catch (err) {
          const name = (err as { name?: string } | null)?.name;
          if (mountedRef.current && name !== 'NotFoundError') setError(errorText(err));
          return;
        }
        if (!mountedRef.current) return;
        const controller = new AbortController();
        abortRef.current = controller;
        serialPhaseRef.current = null;
        setBusy(true);
        setSerialPhase(null);
        setSerialLog([]);
        setSerialProgress(null);
        let profileSaved = false;
        try {
          const preSave = login
            ? webSerialProfilePreSavePayload(
                login,
                { ...profileForm, serialBaud: baudRate },
                supportsMemPlus,
              )
            : null;
          if (preSave) {
            setInfo('Saving board profile…');
            await gapi('PUT', '/login', preSave);
            profileSaved = true;
          }
          if (controller.signal.aborted || !mountedRef.current) {
            throw new Error('Operation cancelled');
          }
          setInfo('Pulling from gate over Local RS-232 to verify master code…');
          await runWebSerialLoginVerify(phone, {
            port,
            baudRate,
            flowControl,
            masterCode: newMasterCode,
            systemFamily: login?.systemFamily,
            firmwareRange: login?.firmwareRange,
            signal: controller.signal,
            onPhase: (nextPhase) => {
              serialPhaseRef.current = nextPhase;
              if (mountedRef.current) setSerialPhase(nextPhase);
            },
            onLog: (line) => {
              if (mountedRef.current) setSerialLog((prev) => [...prev.slice(-199), line]);
            },
            onProgress: (pct) => {
              if (mountedRef.current) setSerialProgress(pct);
            },
          });
          saveWebSerialPrefs(phone, { baudRate, flowControl });
          if (mountedRef.current) {
            setInfo('Local RS-232 connection and master code verified and saved.');
            await load();
          }
          onChange?.();
        } catch (err) {
          const outcome = webSerialVerifyErrorOutcome(err, profileSaved, controller.signal.aborted);
          if (mountedRef.current) {
            setInfo('');
            setError(outcome.message);
          }
          if (mountedRef.current && outcome.reloadLogin) void refreshLoginOnly();
          if (profileSaved) onChange?.();
        } finally {
          abortRef.current = null;
          serialPhaseRef.current = null;
          if (mountedRef.current) {
            setSerialPhase(null);
            setBusy(false);
          }
        }
        return;
      }

      setBusy(true);
      setInfo('Saving Local RS-232 settings…');
      try {
        const reply = await gapi<{ changed?: boolean; checking?: boolean }>(
          'PUT',
          '/login',
          gateLoginPayload(saveForm, connType, savedConnType, profileDiff),
        );
        saveWebSerialPrefs(phone, { baudRate, flowControl });
        setInfo(
          reply.changed || flowChanged
            ? onlyProfileChanged && !flowChanged
              ? 'Board profile saved.'
              : 'Local RS-232 connection saved.'
            : 'Nothing changed.',
        );
        await load();
        onChange?.();
      } catch (err) {
        setInfo('');
        setError(`Not saved: ${errorText(err)}`);
        if (shouldReloadLoginAfterError(err, 'save')) void refreshLoginOnly();
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setInfo(direct ? 'Checking the gate connection…' : 'Checking with DKS Cloud…');
    const requested = connType;
    const changingConnType = connTypeChanged;
    const checked = [form.masterCode && 'master code', changingConnType && 'connection type']
      .filter(Boolean)
      .join(' and ');
    try {
      const reply = await gapi<{ changed?: boolean; checking?: boolean }>(
        'PUT',
        '/login',
        gateLoginPayload(saveForm, requested, savedConnType, profileDiff),
      );
      setInfo(
        reply.checking
          ? `Checking the new ${checked || 'settings'} with a residents pull. It is saved when the pull succeeds (see Gate connection).`
          : reply.changed
            ? onlyProfileChanged
              ? 'Board profile saved.'
              : 'DKS login saved.'
            : 'Nothing changed.',
      );
      if (reply.checking) {
        (changingConnType && onConnTypeCheckStarted ? onConnTypeCheckStarted : onJobStarted)();
        void refreshLoginOnly();
        onChange?.();
        setForm((prev) => ({ ...prev, dksPassword: '', masterCode: '' }));
        return;
      }
      await load();
      if (reply.changed) onChange?.();
    } catch (err) {
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
      if (shouldReloadLoginAfterError(err, 'save')) {
        void refreshLoginOnly();
        if (hasProfileChange) onChange?.();
      }
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || pageDisabled;
  return (
    <Stack gap={16}>
      <Typography variant="bodyMedium" tone="muted">
        {client
          ? 'Connects directly from a desktop Chromium browser via Web Serial (no DKS Cloud login). Leave the master code empty to keep the saved one.'
          : direct
            ? "The direct link, master code and connection type this gate's pulls, sends, relay changes and scheduled transfers use, for every user of the gate. Leave the master code empty to keep the saved one."
            : "The DKS Cloud login, master code and connection type this gate's pulls, sends, relay changes and scheduled transfers use, for every user of the gate. Leave the password and master code empty to keep the saved ones."}
      </Typography>
      {login && !login.dksPasswordSet && !direct && !client && (
        <Alert severity="warning">
          No DKS login saved yet: pulls and sends fail until you set one.
        </Alert>
      )}
      {mismatchNotice && <Alert severity="warning">{mismatchNotice}</Alert>}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
          gap: 16,
        }}
      >
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="Connection type" help="connType">
            <Choice
              value={connType}
              ariaLabel="Connection type"
              disabled={disabled || !login}
              options={connTypeOptions(
                transports,
                savedConnType,
                true,
                login?.capabilities.allowedConnTypes,
              ).map((type) => [type, CONN_TYPE_LABELS[type]] as const)}
              onChange={(next) => {
                setConnType(next as ConnType);
                setError('');
                setInfo('');
                setSerialLog([]);
                setSerialProgress(null);
              }}
            />
            <Typography variant="labelSmall" tone="muted">
              {CONN_TYPE_HELP[connType]}
            </Typography>
          </Field>
        </div>
        {login && (
          <BoardProfileFields
            systemFamily={login.systemFamily}
            boardModel={boardModel}
            boardRevision={boardRevision}
            memPlus={memPlus}
            boardModels={boardModels}
            boardRevisions={boardRevisions}
            supportsMemPlus={supportsMemPlus}
            disabled={disabled}
            onChange={(next) => {
              setBoardModel(next.boardModel);
              setBoardRevision(next.boardRevision);
              setMemPlus(next.memPlus);
              setError('');
              setInfo('');
            }}
          />
        )}
        {connType === 'network_tcp' && (
          <>
            <Field label="Host / IP">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                value={form.netHost}
                disabled={disabled}
                autocomplete="off"
                aria-label="Host / IP"
                onInput={(event) => set('netHost', event.detail.value)}
              />
            </Field>
            <Field label="Port">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                value={form.netPort}
                disabled={disabled}
                placeholder={String(defaultNetPortFor(login?.systemFamily))}
                supportingText={
                  allowedPorts.length > 0
                    ? `Allowed: ${allowedPorts.join(', ')}`
                    : `Default: ${defaultNetPortFor(login?.systemFamily)}`
                }
                inputmode="numeric"
                aria-label="Port"
                onInput={(event) => set('netPort', event.detail.value)}
              />
            </Field>
          </>
        )}
        {connType === 'rs232' && (
          <>
            <Field label="Serial device">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                value={form.serialDevice}
                disabled={disabled}
                autocomplete="off"
                placeholder="/dev/ttyUSB0 or COM3"
                aria-label="Serial device"
                onInput={(event) => set('serialDevice', event.detail.value)}
              />
            </Field>
            <Field label="Baud rate">
              <Choice
                value={effectiveSerialBaud !== null ? String(effectiveSerialBaud) : ''}
                ariaLabel="Baud rate"
                disabled={disabled || offeredBauds.length === 0}
                options={offeredBauds.map((baud) => String(baud))}
                onChange={(next) => set('serialBaud', next)}
              />
            </Field>
          </>
        )}
        {connType === 'serial_bridge' && (
          <div style={{ gridColumn: isPhone ? '1 / -1' : 'span 2' }}>
            <Field label="Bridge device">
              <Choice
                value={form.bridgeDevice ?? ''}
                ariaLabel="Bridge device"
                disabled={disabled || bridgeChoices.length === 0}
                options={bridgeSelectOptions}
                onChange={(next) => set('bridgeDevice', next)}
              />
              {bridgeChoices.length === 0 && (
                <Typography variant="labelSmall" tone="muted">
                  Register a bridge in System Settings → Bridge devices below.
                </Typography>
              )}
            </Field>
          </div>
        )}
        {client && (
          <>
            <Field label="Baud rate">
              <Choice
                value={effectiveSerialBaud !== null ? String(effectiveSerialBaud) : ''}
                ariaLabel="Baud rate"
                disabled={disabled || offeredBauds.length === 0}
                options={offeredBauds.map((baud) => [String(baud), `${baud} baud`] as const)}
                onChange={(next) => set('serialBaud', next)}
              />
            </Field>
            <Field label="Flow control (this browser)">
              <Choice
                value={flowControl}
                ariaLabel="Flow control"
                disabled={disabled}
                options={
                  [
                    ['hardware', 'Hardware (RTS/CTS)'],
                    ['none', 'None (3-wire cable)'],
                  ] as const
                }
                onChange={(next) => setFlowControl(next as SerialFlowControl)}
              />
            </Field>
          </>
        )}
        {!direct && !client && (
          <>
            <Field label="DKS user">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                value={form.dksUser}
                disabled={disabled}
                autocomplete="off"
                aria-label="DKS user"
                onInput={(event) => set('dksUser', event.detail.value)}
              />
            </Field>
            <Field label="DKS password">
              <NativeField
                type="password"
                fullWidth
                value={form.dksPassword}
                disabled={disabled}
                autoComplete="new-password"
                placeholder={login && login.dksPasswordSet ? 'saved (leave empty to keep)' : ''}
                aria-label="DKS password"
                onChange={(event) => set('dksPassword', event.target.value)}
              />
            </Field>
            <Field label="DKS System Phone" help="dksPhone">
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                value={form.dksPhone}
                disabled={disabled}
                autocomplete="off"
                supportingText="Optional — only if this panel shares a DKS System ID with another gate"
                inputmode="tel"
                aria-label="DKS System Phone"
                onInput={(event) => set('dksPhone', event.detail.value)}
              />
            </Field>
          </>
        )}
        <Field label="Master code" help="gateMasterCode">
          <NativeField
            type="password"
            fullWidth
            value={form.masterCode}
            disabled={disabled}
            autoComplete="off"
            placeholder="saved (leave empty to keep)"
            inputMode="numeric"
            maxLength={4}
            aria-label="Master code"
            onChange={(event) => set('masterCode', event.target.value)}
          />
        </Field>
      </div>
      {connType === 'serial_bridge' && liveRelays && (
        <Alert severity="info">
          Timed relay holds set while the bridge is online remain energized on the gate controller
          during a bridge outage until the bridge reconnects.
        </Alert>
      )}
      {connType === 'serial_bridge' && activeBridge && (
        <Stack gap={12}>
          {(!activeBridge.online || !activeBridge.serialReady) && (
            <Alert severity="warning">
              {!activeBridge.online
                ? 'Bridge is offline. Pulls, sends, and live relays will fail until the bridge reconnects.'
                : 'Bridge is online, but the RS-232/LoRa USB link is not ready. Check the USB-to-LoRa stick connection.'}
            </Alert>
          )}
          {activeBridge.radio === 'unknown' && (
            <Alert severity="warning">
              The bridge&apos;s LoRa radio stick may be in AT command mode (radio state unknown).
              Board communication will fail until the radio is recovered.
            </Alert>
          )}
          {serialBaudWarning && <Alert severity="warning">{serialBaudWarning}</Alert>}
          <Surface level={2} radius="md" pad={16}>
            <Stack gap={12}>
              <Inline gap={8} align="center" wrap>
                <span
                  id={bridgeDotId}
                  aria-label={
                    !activeBridge.online
                      ? 'Offline'
                      : activeBridge.serialReady === false
                        ? 'Online — no serial detected'
                        : 'Online'
                  }
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    flexShrink: 0,
                    display: 'inline-block',
                    backgroundColor: !activeBridge.online
                      ? 'var(--mtrl-sys-color-outline)'
                      : activeBridge.serialReady === false
                        ? 'var(--mtrl-sys-color-warning)'
                        : 'var(--mtrl-sys-color-success)',
                  }}
                />
                <Tooltip
                  for={bridgeDotId}
                  text={
                    !activeBridge.online
                      ? 'Offline'
                      : activeBridge.serialReady === false
                        ? 'Online — no serial detected'
                        : 'Online'
                  }
                  position="top"
                />
                <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                  {activeBridge.name}
                </Typography>
                <Typography as="span" variant="labelSmall" tone="muted">
                  {activeBridge.displayId}
                </Typography>
                {activeBridge.state === 'revoked' && (
                  <StatusChip size="sm" label="Revoked" tone="error" />
                )}
                <StatusChip size="sm" label={formatBoardVariant(activeBridge.boardVariant)} />
                <StatusChip size="sm" label={formatKeySource(activeBridge.keySource)} />
              </Inline>
              <Inline gap={16} wrap>
                <Typography as="span" variant="bodyMedium" tone="muted">
                  Firmware: <strong>{activeBridge.firmware ?? '—'}</strong>
                </Typography>
                <Typography as="span" variant="bodyMedium" tone="muted">
                  Serial baud:{' '}
                  <strong>
                    {activeBridge.serialBaud !== null && activeBridge.serialBaud !== undefined
                      ? `${activeBridge.serialBaud} baud`
                      : '—'}
                  </strong>
                </Typography>
                {showWifiRssi && (
                  <Typography as="span" variant="bodyMedium" tone="muted">
                    Wi-Fi RSSI: <strong>{activeBridge.wifiRssi} dBm</strong>
                  </Typography>
                )}
              </Inline>
              <Inline gap={12} wrap>
                {canIdentifyLed && (
                  <Button
                    size="s"
                    variant="tonal"
                    disabled={
                      pageDisabled ||
                      !activeBridge.online ||
                      activeBridge.state === 'revoked' ||
                      bridgeBusy
                    }
                    onClick={() => {
                      void identifyBridge();
                    }}
                  >
                    Identify
                  </Button>
                )}
                <Button
                  size="s"
                  variant="tonal"
                  className="dk-tone-error"
                  disabled={pageDisabled || activeBridge.state === 'revoked' || bridgeBusy}
                  onClick={() => {
                    void revokeBridge();
                  }}
                >
                  Revoke
                </Button>
              </Inline>
            </Stack>
          </Surface>
        </Stack>
      )}
      {changingMasterOnLocalSerial && !webSerialSupported && (
        <Alert severity="info">
          Changing the master code on a Local RS-232 gate requires verifying over Web Serial.{' '}
          {LOCAL_SERIAL_UNSUPPORTED_NOTE}
        </Alert>
      )}
      {baudUnavailable && (
        <Alert severity="warning">No serial baud rate is available for this gate.</Alert>
      )}
      <Inline gap={16} align="center" wrap>
        <Button
          variant="filled"
          disabled={
            disabled || (changingMasterOnLocalSerial && !webSerialSupported) || baudUnavailable
          }
          onClick={() => {
            void save();
          }}
        >
          {changingMasterOnLocalSerial
            ? 'Verify via Web Serial & Save'
            : direct || client
              ? 'Save gate connection'
              : 'Save gate login'}
        </Button>
        {client && busy && serialPhase !== 'committing' && (
          <Button
            type="button"
            variant="tonal"
            className="dk-tone-error"
            onClick={() => abortRef.current?.abort()}
          >
            Cancel
          </Button>
        )}
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      {client &&
        (busy || serialProgress !== null) &&
        (serialProgress !== null ? (
          <Progress
            key={serialProgress === 100 ? 'complete' : 'determinate'}
            variant="linear"
            value={serialProgress}
            max={100}
            indeterminate={false}
            ariaLabel="Local RS-232 verification progress"
            className={serialProgress === 100 ? 'dk-tone-success' : undefined}
          />
        ) : (
          <Progress
            key="indeterminate"
            variant="linear"
            indeterminate
            ariaLabel="Local RS-232 verification progress"
          />
        ))}
      {client && serialLog.length > 0 && <pre className="job-log">{serialLog.join('\n')}</pre>}
      {error && <Alert severity="error">{error}</Alert>}
      {relayHolds.length > 0 && (
        <Surface level={2} radius="md" pad={16}>
          <Stack gap={12}>
            <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
              Recorded relay holds
            </Typography>
            <Stack gap={8}>
              {relayHolds.map((hold) => (
                <Inline key={hold.relay} gap={12} align="center" justify="space-between" wrap>
                  <Stack gap={2} style={{ flex: '1 1 16rem', minWidth: 0 }}>
                    <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
                      {relayLabel(relayLabels ?? {}, hold.relay)} ·{' '}
                      {hold.setBy === '(board)' ? 'seen held at the gate' : hold.setBy}
                    </Typography>
                    <Typography variant="bodySmall" tone="muted">
                      Recorded {fmtTime(hold.createdAt)}
                      {hold.releaseAt ? ` · Auto-release ${fmtTime(hold.releaseAt)}` : ''}
                    </Typography>
                  </Stack>
                  <Button
                    size="s"
                    variant="tonal"
                    className="dk-tone-error"
                    disabled={disabled || removingHold !== null}
                    onClick={() => {
                      void removeHold(hold);
                    }}
                  >
                    Remove record
                  </Button>
                </Inline>
              ))}
            </Stack>
          </Stack>
        </Surface>
      )}
      {confirmDialog}
    </Stack>
  );
}
