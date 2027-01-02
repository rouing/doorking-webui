import { useCallback, useContext, useEffect, useId, useReducer, useRef, useState } from 'react';
import {
  GateResourcesContext,
  useResourceState,
  type GateLoginWithHolds,
} from '../../gate-data.ts';
import { Button, Progress, TextField, Tooltip } from 'material/react';
import type {
  BoardModel,
  BoardRevision,
  BridgeDeviceInfo,
  ConnType,
  DkCloudDiscoverSystem,
  GateCapabilities,
  Job,
  RelayHold,
  SystemFamily,
  TransportsInfo,
} from '../../types.ts';
import { api, errorText, TRANSFER_TIMEOUT_MS, type GateApi } from '../../api.ts';
import { createEditModel, shownValues } from '../../lib/form-edits.ts';
import { fmtTime, relayLabel } from '../../format.ts';
import {
  CONN_TYPE_HELP,
  CONN_TYPE_LABELS,
  connTypeOptions,
  DEFAULT_CONN_TYPE,
  defaultNetPortFor,
  activeDkCloudDiscovery,
  dkCloudControlsState,
  dkCloudDiscoveryKey,
  dkCloudSelectedIdForSave,
  EMPTY_GATE_LINK_FORM,
  formatBoardVariant,
  formatKeySource,
  initialDkCloudSetupState,
  isClientConnType,
  isDirectConnType,
  liveRelaysSupported,
  LOCAL_SERIAL_UNSUPPORTED_NOTE,
  reduceDkCloudSetupState,
  resolveDkCloudSaveOverlay,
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
  advanceLoginCheckWatch,
  buildLoginReloadEvent,
  buildLoginSaveRequest,
  buildSavedLoginModel,
  effectiveBoardRevision,
  EMPTY_LOGIN_MODEL,
  executeLoginSave,
  executeWebSerialLoginVerify,
  formatProfileMismatchNotice,
  isPreservedUnsupportedSerialBaud,
  LOGIN_SECRET_KEYS,
  profileDiffPayload,
  reduceLoginModel,
  removeRelayHoldRecord,
  resolveCheckDroppedNotice,
  selectBridgeStatusForLogin,
  settleInFlightSecretHold,
  shouldReloadLoginAfterError,
  type LoginCheckWatch,
  type LoginModelShape,
  type WebSerialLoginSaveResult,
} from '../gate-login.ts';
import { useConfirm } from '../../Confirm.tsx';
import { usePhone } from '../../phone.ts';
import { DormantValuesNote } from '../DormantValuesNote.tsx';
import { DroppedEditsNotice } from '../settings-primitives.tsx';
import { DkCloudSection } from './DkCloudSection.tsx';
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
  job?: Job | null;
  jobObs?: number;
  getJobObs?: () => number;
  gateEventGen?: number;
  phone: string;
  relayLabels?: Partial<Record<string, string>>;
  onChange?: () => void; // reloads gate session metadata after synchronous connType/baud/profile updates
  onReload?: () => void; // reloads working copy after synchronous login/overlay changes
}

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
  job = null,
  jobObs = 0,
  getJobObs,
  gateEventGen = 0,
  onChange,
  onReload,
}: GateLoginCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const bridgeDotId = useId();
  const resources = useContext(GateResourcesContext);
  const loginResource = resources?.login ?? null;
  const loginState = useResourceState(loginResource);
  const login = loginState.data;
  const [loginModel, dispatchLogin] = useReducer(reduceLoginModel, undefined, () =>
    createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null),
  );
  const loginModelRef = useRef(loginModel);
  loginModelRef.current = loginModel;
  const shownLogin = shownValues(loginModel);
  const form = shownLogin;
  const { connType, boardModel, memPlus } = shownLogin;
  const rawBoardRevision = shownLogin.boardRevision ?? null;
  const boardRevision = effectiveBoardRevision(shownLogin);
  const reconcileError = loginModel.reloadError;
  const [checkWatch, setCheckWatch] = useState<LoginCheckWatch | null>(null);
  const checkWatchRef = useRef<LoginCheckWatch | null>(null);
  checkWatchRef.current = checkWatch;
  const jobRef = useRef<Job | null>(job);
  jobRef.current = job;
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
  const [dkCloud, dispatchDkCloud] = useReducer(reduceDkCloudSetupState, undefined, () =>
    initialDkCloudSetupState(false, ''),
  );
  const [targetCapState, setTargetCapState] = useState<{
    key: string;
    capabilities?: GateCapabilities;
    supportsDkCloud?: boolean;
    error?: string;
  } | null>(null);
  const [targetCapRetry, setTargetCapRetry] = useState(0);
  const [confirmDialog, confirm] = useConfirm();
  const abortRef = useRef<AbortController | null>(null);
  const serialPhaseRef = useRef<LocalSyncPhase | null>(null);
  const mountedRef = useRef(true);
  const dkCloudSeqRef = useRef(0);
  const submissionSeqRef = useRef(0);
  const activeSubmissionIdRef = useRef<string | null>(null);
  const ownCheckRevisionRef = useRef<string | null>(null);
  const awaitingSaveReplyRef = useRef(false);
  const inFlightReloadRevRef = useRef<string | null>(null);
  const bridgeStatusSeqRef = useRef(0);
  const pendingCheckDroppedRef = useRef<(keyof LoginModelShape)[]>([]);
  const [deferredDroppedKeys, setDeferredDroppedKeys] = useState<(keyof LoginModelShape)[]>([]);
  useEffect(() => {
    if (checkWatch === null || loginModel.droppedByReload.length === 0) return;
    pendingCheckDroppedRef.current = resolveCheckDroppedNotice({
      pending: pendingCheckDroppedRef.current,
      latestDropped: loginModel.droppedByReload,
      checkActive: true,
      outcome: null,
    }).pending;
  }, [checkWatch, loginModel.droppedByReload]);
  const lastGateEventGenRef = useRef(gateEventGen);
  const prevResourceDataRef = useRef<GateLoginWithHolds | null>(null);
  const prevResourceErrorRef = useRef('');
  const prevResourceRevRef = useRef<string | null>(null);
  // Single reconciliation path: every change to the shared /login resource
  // (from this card, BridgeDevicesCard, a gate event, a conflict reload, or Retry)
  // reconciles the edit model and DK Cloud state here.
  useEffect(() => {
    const prevData = prevResourceDataRef.current;
    const prevRev = prevResourceRevRef.current;
    const dataChanged = loginState.data !== prevData;
    const revChanged = loginState.revision !== prevRev;
    const errorChanged = loginState.error !== prevResourceErrorRef.current;
    if (!dataChanged && !revChanged && !errorChanged) return;
    prevResourceDataRef.current = loginState.data;
    prevResourceRevRef.current = loginState.revision;
    prevResourceErrorRef.current = loginState.error;
    if (checkWatchRef.current === null && dataChanged && revChanged && !prevData) {
      pendingCheckDroppedRef.current = [];
      setDeferredDroppedKeys([]);
    }
    if (!loginState.loaded || !loginState.data) {
      if (loginState.error) {
        if (!prevData) setError(loginState.error);
        dispatchLogin({
          type: 'reloadFailed',
          error: `Could not reload the latest gate connection (${loginState.error}). Retry before saving.`,
        });
      }
      return;
    }
    if (loginState.error) {
      dispatchLogin({
        type: 'reloadFailed',
        error: `Could not reload the latest gate connection (${loginState.error}). Retry before saving.`,
      });
      return;
    }
    const reply = loginState.data;
    const nextValues = buildSavedLoginModel(reply);
    const rev = loginState.revision;
    setTargetCapState(null);
    if (!prevData) {
      dispatchLogin({ type: 'discard' });
      dispatchLogin({
        type: 'reloaded',
        values: nextValues,
        secretKeys: LOGIN_SECRET_KEYS,
        revision: rev,
      });
      setFlowControl(loadWebSerialPrefs(phone, reply.serialBaud, reply.systemFamily).flowControl);
      dispatchDkCloud({
        type: 'reset',
        enabled: reply.dkCloudEnabled === true,
        currentKey: dkCloudDiscoveryKey({
          connType: nextValues.connType,
          dksUser: nextValues.dksUser,
          dksPassword: nextValues.dksPassword,
          dksPhone: nextValues.dksPhone,
          masterCode: nextValues.masterCode,
        }),
      });
      setError('');
    } else {
      if (awaitingSaveReplyRef.current && loginState.origin.kind === 'load' && revChanged) {
        inFlightReloadRevRef.current = rev;
      }
      const reloadEvent = buildLoginReloadEvent(loginState, {
        ownSubmissionId: activeSubmissionIdRef.current,
        awaitingSaveReply: awaitingSaveReplyRef.current,
        ownCheckRevision: checkWatchRef.current !== null ? ownCheckRevisionRef.current : null,
      });
      if (reloadEvent) {
        const nextModel = reduceLoginModel(loginModelRef.current, reloadEvent);
        const effective = shownValues(nextModel);
        dispatchLogin(reloadEvent);
        dispatchDkCloud({
          type: 'reconcile',
          prevSavedEnabled: prevData.dkCloudEnabled === true,
          nextSavedEnabled: reply.dkCloudEnabled === true,
          prevSavedEntrySystemId: prevData.dkCloudEntrySystemId ?? null,
          nextSavedEntrySystemId: reply.dkCloudEntrySystemId ?? null,
          prevRevision: prevRev,
          nextRevision: rev,
          currentKey: dkCloudDiscoveryKey({
            connType: effective.connType,
            dksUser: effective.dksUser,
            dksPassword: effective.dksPassword,
            dksPhone: effective.dksPhone,
            masterCode: effective.masterCode,
          }),
        });
      }
    }
    const bridgeSeq = ++bridgeStatusSeqRef.current;
    if (reply.connType === 'serial_bridge') {
      const targetBridgeId = reply.bridge?.id ?? null;
      void gapi<{ bridges: BridgeDeviceInfo[]; serialBaudWarning?: string }>('GET', '/bridges')
        .then((res) => {
          if (!mountedRef.current || bridgeStatusSeqRef.current !== bridgeSeq) return;
          setBridgeStatus(
            selectBridgeStatusForLogin(targetBridgeId, res.bridges, res.serialBaudWarning),
          );
        })
        .catch(() => {
          if (!mountedRef.current || bridgeStatusSeqRef.current !== bridgeSeq) return;
          setBridgeStatus({ bridge: reply.bridge ?? null });
        });
    } else {
      setBridgeStatus(null);
    }
  }, [gapi, loginState, phone]);
  const load = useCallback(async () => {
    if (!loginResource) return;
    await loginResource.load();
  }, [loginResource]);
  const refreshLoginOnly = load;
  // Settle a 202 checking submission strictly by its server jobId, ignoring pre-202 snapshots.
  useEffect(() => {
    if (!checkWatch) return;
    const { state: nextWatch, outcome } = advanceLoginCheckWatch(checkWatch, job, jobObs);
    if (nextWatch !== checkWatch) setCheckWatch(nextWatch);
    if (outcome === 'saveOk') {
      activeSubmissionIdRef.current = null;
      ownCheckRevisionRef.current = null;
      pendingCheckDroppedRef.current = [];
      setDeferredDroppedKeys([]);
      dispatchLogin({
        type: 'saveOk',
        answer: { masterCode: '', dksPassword: '' },
        revision: loginState.revision ?? loginModelRef.current.revision,
      });
      setInfo('Connection verified and saved.');
      void refreshLoginOnly();
    } else if (outcome === 'saveFailed' || outcome === 'unknown') {
      activeSubmissionIdRef.current = null;
      ownCheckRevisionRef.current = null;
      const settledNotice = resolveCheckDroppedNotice({
        pending: pendingCheckDroppedRef.current,
        latestDropped: loginModelRef.current.droppedByReload,
        checkActive: false,
        outcome,
      });
      pendingCheckDroppedRef.current = settledNotice.pending;
      setDeferredDroppedKeys(settledNotice.visible);
      dispatchLogin({ type: 'saveFailed' });
      if (outcome === 'saveFailed') {
        setInfo('');
        setError('Connection check failed.');
      } else {
        setInfo('The connection check job changed. Connection settings were reloaded.');
        void refreshLoginOnly();
      }
    }
  }, [checkWatch, job, jobObs, loginState.revision, refreshLoginOnly]);
  useEffect(() => {
    if (lastGateEventGenRef.current === gateEventGen) return;
    lastGateEventGenRef.current = gateEventGen;
    void refreshLoginOnly();
  }, [gateEventGen, refreshLoginOnly]);
  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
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
  const savedSupportsDkCloud = Boolean(login?.capabilities.supportsDkCloud);
  const profileChanged = Boolean(
    login &&
    (boardModel !== (login.boardModel ?? null) ||
      boardRevision !== (login.boardModel ? (login.boardRevision ?? null) : null) ||
      memPlus !== (login.memPlus ?? null)),
  );
  const targetCapKey = `${connType}|${boardModel ?? ''}|${boardRevision ?? ''}|${memPlus ?? ''}`;
  const targetCapFetchNeeded = connTypeChanged || profileChanged;
  const matchedTargetCap =
    targetCapFetchNeeded && targetCapState?.key === targetCapKey ? targetCapState : null;
  const targetCapPending =
    targetCapFetchNeeded &&
    (!matchedTargetCap ||
      (matchedTargetCap.supportsDkCloud === undefined && !matchedTargetCap.error));
  const targetCapError = matchedTargetCap?.error ?? '';
  // DK Cloud support and the allowed baud rates come from the target, so Save waits for its answer.
  const targetCapNeedsCheck = Boolean(
    (connTypeChanged && (login?.dkCloudEnabled === true || dkCloud.enabled)) ||
    (targetCapFetchNeeded && (client || connType === 'rs232')),
  );
  const targetCapBlocked = targetCapNeedsCheck && (targetCapPending || Boolean(targetCapError));
  const effectiveSupportsDkCloud = connTypeChanged
    ? (matchedTargetCap?.supportsDkCloud ?? savedSupportsDkCloud)
    : savedSupportsDkCloud;
  const cloudWebEnabled = transports?.cloudWebEnabled === true;
  const dkCloudState = dkCloudControlsState({
    cloudWebEnabled,
    dkCloudEnabled: login?.dkCloudEnabled === true,
    supportsDkCloud: effectiveSupportsDkCloud,
  });
  const currentDkCloudKey = dkCloudDiscoveryKey({
    connType,
    dksUser: form.dksUser,
    dksPassword: form.dksPassword,
    dksPhone: form.dksPhone,
    masterCode: form.masterCode,
  });
  useEffect(() => {
    dispatchDkCloud({ type: 'inputsChanged', currentKey: currentDkCloudKey });
  }, [currentDkCloudKey]);
  const savedDkCloudEnabled = login?.dkCloudEnabled === true;
  useEffect(() => {
    if (!cloudWebEnabled && login) {
      dispatchDkCloud({ type: 'sidecarUnavailable', savedEnabled: savedDkCloudEnabled });
    }
  }, [cloudWebEnabled, login, savedDkCloudEnabled]);
  const activeDiscovery = activeDkCloudDiscovery(dkCloud.discovery, currentDkCloudKey);
  const editedDkCloudEnabled = dkCloud.enabled;
  // Provisional selection lives only in the keyed discovery state; saved binding is separate.
  // Changing inputs or toggling off hides it until restored; starting a new Find or failing clears it.
  const dkCloudSelectedId = dkCloudSelectedIdForSave({
    discovery: dkCloud.discovery,
    currentKey: currentDkCloudKey,
    savedEnabled: login?.dkCloudEnabled === true,
    savedEntrySystemId: login?.dkCloudEntrySystemId ?? null,
  });
  const unsavedBindingIdentity = Boolean(
    login && (form.dksPhone.trim() !== (login.dksPhone ?? '') || form.masterCode.trim()),
  );
  const findDisabledReason = unsavedBindingIdentity
    ? 'Save your DKS System Phone or master code change before searching for entry systems.'
    : undefined;

  useEffect(() => {
    if (!login || !targetCapFetchNeeded) {
      setTargetCapState(null);
      return;
    }
    let active = true;
    setTargetCapState({ key: targetCapKey });
    const params = new URLSearchParams({
      systemFamily: login.systemFamily,
      connType,
    });
    if (boardModel) params.set('boardModel', boardModel);
    if (boardRevision) params.set('boardRevision', boardRevision);
    if (memPlus) params.set('memPlus', memPlus);
    void api<{ capabilities: GateCapabilities }>('GET', `/api/gate-capabilities?${params}`).then(
      (res) => {
        if (!active) return;
        setTargetCapState({
          key: targetCapKey,
          capabilities: res.capabilities,
          supportsDkCloud: Boolean(res.capabilities.supportsDkCloud),
        });
      },
      (err) => {
        if (active) setTargetCapState({ key: targetCapKey, error: errorText(err) });
      },
    );
    return () => {
      active = false;
    };
  }, [
    login,
    connType,
    boardModel,
    boardRevision,
    memPlus,
    targetCapKey,
    targetCapFetchNeeded,
    targetCapRetry,
  ]);

  const discoverDkCloud = async () => {
    if (!login || dkCloud.discovering || busy || !dkCloudState.canFind || findDisabledReason)
      return;
    const typedUser = form.dksUser.trim();
    if (!typedUser) {
      dispatchDkCloud({ type: 'validationError', error: 'Enter a DKS user first.' });
      return;
    }
    const seq = ++dkCloudSeqRef.current;
    const reqKey = currentDkCloudKey;
    dispatchDkCloud({
      type: 'discoverStart',
      seq,
      key: reqKey,
      revision: loginState.revision,
    });
    try {
      const body: { dksUser: string; dksPassword?: string } = { dksUser: typedUser };
      if (form.dksPassword) body.dksPassword = form.dksPassword;
      const reply = await gapi<{ systems: DkCloudDiscoverSystem[] }>(
        'POST',
        '/dk-cloud/discover',
        body,
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      if (!mountedRef.current) return;
      dispatchDkCloud({
        type: 'discoverSuccess',
        seq,
        key: reqKey,
        systems: reply.systems || [],
      });
    } catch (err) {
      if (!mountedRef.current) return;
      dispatchDkCloud({
        type: 'discoverError',
        seq,
        key: reqKey,
        error: errorText(err),
      });
    }
  };
  const webSerialSupported = isWebSerialSupported();
  const changingMasterOnLocalSerial = client && Boolean(form.masterCode.trim());
  const allowedPorts = transports?.allowedPorts ?? [];
  const matchedBridgeStatus =
    bridgeStatus?.bridge && login?.bridge?.id && bridgeStatus.bridge.id === login.bridge.id
      ? bridgeStatus
      : null;
  const activeBridge =
    matchedBridgeStatus?.bridge ??
    (savedConnType === 'serial_bridge' ? (login?.bridge ?? null) : null);
  const serialBaudWarning = matchedBridgeStatus?.bridge?.active
    ? matchedBridgeStatus.serialBaudWarning
    : undefined;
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
  const supportsMemPlus = Boolean(
    (matchedTargetCap?.capabilities ?? login?.capabilities)?.supportsMemPlus,
  );
  const { bauds: offeredBauds, defaultBaud } = serialBaudChoices(
    matchedTargetCap?.capabilities ?? login?.capabilities,
  );
  const rawFormBaud = form.serialBaud.trim() ? Number(form.serialBaud) : null;
  const hasRawFormBaud = rawFormBaud !== null && Number.isFinite(rawFormBaud);
  const effectiveSerialBaud = hasRawFormBaud ? rawFormBaud : defaultBaud;
  const offeredBaud = offeredBauds.find((b) => b === effectiveSerialBaud) ?? null;
  const baudUnsupported = hasRawFormBaud && offeredBaud === null;
  const storedSerialBaudStr =
    login?.serialBaud !== null && login?.serialBaud !== undefined ? String(login.serialBaud) : '';
  const serialBaudEdited = form.serialBaud.trim() !== storedSerialBaudStr;
  const preservedUnsupportedSerialBaud = Boolean(
    login &&
    isPreservedUnsupportedSerialBaud({
      connType,
      connTypeChanged,
      serialBaudEdited,
      savedSerialBaud: login.serialBaud ?? null,
      savedCapabilities: login.capabilities,
      offeredBaud,
      verifyingMasterCode: Boolean(form.masterCode.trim()),
    }),
  );
  const baudOptions: readonly (readonly [string, string])[] = baudUnsupported
    ? [
        [
          String(rawFormBaud),
          `${rawFormBaud} baud (${rawFormBaud === login?.serialBaud ? 'stored, unsupported' : 'unsupported'})`,
        ] as const,
        ...offeredBauds.map((baud) => [String(baud), `${baud} baud`] as const),
      ]
    : offeredBauds.map((baud) => [String(baud), `${baud} baud`] as const);
  const baudSelectValue = effectiveSerialBaud !== null ? String(effectiveSerialBaud) : '';
  const needsBaud = client || connType === 'rs232';
  const baudUnavailable = Boolean(
    login && needsBaud && offeredBaud === null && !preservedUnsupportedSerialBaud,
  );
  const baudUnavailableMessage =
    offeredBauds.length === 0 || effectiveSerialBaud === null
      ? 'No serial baud rate is available for this gate.'
      : `Serial baud rate ${effectiveSerialBaud} is not supported for this connection. Choose an offered rate.`;
  const mismatchNotice = login
    ? formatProfileMismatchNotice(login.systemFamily, login.profileCheck)
    : null;
  const relayHolds = login?.relayHolds ?? [];
  const set = (key: keyof typeof EMPTY_GATE_LINK_FORM | 'masterCode', value: string) => {
    dispatchLogin({ type: 'edit', key, value });
    setDeferredDroppedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : prev));
  };
  const handleWebSerialFailure = (result: {
    profileSaved: boolean;
    errorOutcome?: { message: string; reloadLogin: boolean };
  }) => {
    const outcome = mountedRef.current ? result.errorOutcome : undefined;
    if (outcome) {
      setInfo('');
      setError(outcome.message);
      if (outcome.reloadLogin) void refreshLoginOnly();
    }
    if (result.profileSaved) onChange?.();
  };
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
      await removeRelayHoldRecord(gapi, hold.relay);
      await load();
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
      const revokedId = activeBridge.id;
      setBridgeStatus((prev) =>
        prev?.bridge?.id === revokedId
          ? {
              ...prev,
              bridge: reply.bridge ?? { ...activeBridge, state: 'revoked', online: false },
            }
          : prev,
      );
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
    if (checkWatch) {
      setError('A connection check is already running. Wait for it to finish before saving again.');
      return;
    }
    setError('');
    if (needsBaud && offeredBaud === null && !preservedUnsupportedSerialBaud) {
      setError(baudUnavailableMessage);
      return;
    }
    if (targetCapBlocked) {
      setError(
        targetCapError
          ? `Could not check what this connection supports: ${targetCapError}`
          : 'Checking what this connection supports. Try saving again in a moment.',
      );
      return;
    }
    const profileForm = { boardModel, boardRevision: rawBoardRevision, memPlus };
    const profileDiff = login ? profileDiffPayload(login, profileForm, supportsMemPlus) : {};
    const hasProfileChange = Object.keys(profileDiff).length > 0;
    const dkCloudOverlay = login
      ? resolveDkCloudSaveOverlay({
          savedEnabled: login.dkCloudEnabled === true,
          savedEntrySystemId: login.dkCloudEntrySystemId ?? null,
          nextEnabled: editedDkCloudEnabled,
          nextEntrySystemId: dkCloudSelectedId,
          targetSupportsDkCloud: effectiveSupportsDkCloud,
        })
      : undefined;
    if (dkCloudOverlay?.dkCloudEnabled === true && !dkCloudOverlay.dkCloudEntrySystemId) {
      setError('Find and select a DK Cloud entry system before saving.');
      return;
    }
    const hasLinkOrTargetChange = Boolean(
      connTypeChanged ||
      form.masterCode.trim() ||
      (client
        ? effectiveSerialBaud !== (login?.serialBaud ?? defaultBaud)
        : direct
          ? connType === 'network_tcp'
            ? form.netHost.trim() !== (login?.netHost ?? '') ||
              form.netPort.trim() !==
                String(login?.netPort ?? defaultNetPortFor(login?.systemFamily))
            : connType === 'rs232'
              ? form.serialDevice.trim() !== (login?.serialDevice ?? '') ||
                effectiveSerialBaud !== (login?.serialBaud ?? defaultBaud)
              : form.bridgeDevice !== (login?.bridge?.id ?? '')
          : form.dksUser.trim() !== (login?.dksUser ?? '') ||
            Boolean(form.dksPassword) ||
            form.dksPhone.trim() !== (login?.dksPhone ?? '')),
    );
    const hasConnectionChange = hasLinkOrTargetChange || dkCloudOverlay !== undefined;
    const onlyProfileChanged = hasProfileChange && !hasConnectionChange;
    const onlyOverlayChanged =
      dkCloudOverlay !== undefined && !hasLinkOrTargetChange && !hasProfileChange;
    const saveForm =
      form.serialBaud.trim() || effectiveSerialBaud === null
        ? form
        : { ...form, serialBaud: String(effectiveSerialBaud) };
    const prepareSaveRequest = (targetConnType: ConnType) =>
      buildLoginSaveRequest({
        model: loginModelRef.current,
        saveForm,
        connType: targetConnType,
        savedConnType,
        profileDiff,
        savedLink: {
          serialBaud: login?.serialBaud ?? null,
          netPort: login?.netPort ?? defaultNetPortFor(login?.systemFamily),
        },
        dkCloudOverlay,
      });

    if (client) {
      const prevPrefs = loadWebSerialPrefs(phone, login?.serialBaud, login?.systemFamily);
      const flowChanged = prevPrefs.flowControl !== flowControl;
      const newMasterCode = form.masterCode.trim();
      if (newMasterCode) {
        if (offeredBaud === null) return;
        const baudRate = offeredBaud;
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
        // Capture the form's login snapshot and revision before opening the port chooser.
        const verifyExpectedRevision = loginModelRef.current.revision;
        const verifyStored = login;
        const verifyProfileForm = { ...profileForm, serialBaud: baudRate };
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
        try {
          if (!loginResource || !verifyStored) {
            throw new Error('Gate connection owner is unavailable.');
          }
          const typedSecretKeys = LOGIN_SECRET_KEYS.filter((k) => form[k].trim() !== '');
          const submissionId = `login-${++submissionSeqRef.current}`;
          activeSubmissionIdRef.current = submissionId;
          setDeferredDroppedKeys([]);
          awaitingSaveReplyRef.current = true;
          inFlightReloadRevRef.current = null;
          let result: WebSerialLoginSaveResult;
          try {
            result = await executeWebSerialLoginVerify({
              loginResource,
              expectedRevision: verifyExpectedRevision,
              stored: verifyStored,
              profileForm: verifyProfileForm,
              supportsMemPlus,
              masterCode: newMasterCode,
              submissionId,
              signal: controller.signal,
              onStatus: (msg) => {
                if (mountedRef.current) setInfo(msg);
              },
              verify: (expectedRevision) =>
                runWebSerialLoginVerify(phone, {
                  port,
                  baudRate,
                  flowControl,
                  masterCode: newMasterCode,
                  systemFamily: login.systemFamily,
                  firmwareRange: login.firmwareRange,
                  expectedRevision,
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
                }),
            });
          } finally {
            awaitingSaveReplyRef.current = false;
          }
          const verifyHoldOutcome = settleInFlightSecretHold({
            inFlightReloadRevision: inFlightReloadRevRef.current,
            replyRevision: result.verifyReply?.revision ?? null,
            confirmedProfileRevision: result.profileRevision ?? null,
            status: result.ok ? 'done' : 'failed',
            typedSecretKeys,
          });
          inFlightReloadRevRef.current = null;
          if (verifyHoldOutcome.dropSecrets) {
            dispatchLogin({ type: 'discard', keys: verifyHoldOutcome.droppedKeys });
            setDeferredDroppedKeys(verifyHoldOutcome.droppedKeys);
          }
          if (!result.ok) {
            activeSubmissionIdRef.current = null;
            handleWebSerialFailure(result);
            return;
          }
          setDeferredDroppedKeys([]);
          activeSubmissionIdRef.current = null;
          saveWebSerialPrefs(phone, { baudRate, flowControl });
          const normalizedVerify = loginResource.getState().data;
          if (mountedRef.current && normalizedVerify) {
            dispatchLogin({
              type: 'saveOk',
              submitted: {
                ...(result.preSave ?? {}),
                connType,
                serialBaud: String(baudRate),
                masterCode: newMasterCode,
              },
              answer: buildSavedLoginModel(normalizedVerify),
              secretKeys: LOGIN_SECRET_KEYS,
              revision: result.verifyReply?.revision ?? loginModelRef.current.revision,
            });
            dispatchDkCloud({
              type: 'reset',
              enabled: normalizedVerify.dkCloudEnabled === true,
              currentKey: dkCloudDiscoveryKey({
                connType: normalizedVerify.connType ?? DEFAULT_CONN_TYPE,
                dksUser: normalizedVerify.dksUser,
                dksPassword: '',
                dksPhone: normalizedVerify.dksPhone ?? '',
                masterCode: '',
              }),
            });
            setInfo('Local RS-232 connection and master code verified and saved.');
          }
          onChange?.();
          onReload?.();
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
        if (!loginResource) throw new Error('Gate connection owner is unavailable.');
        const submissionId = `login-${++submissionSeqRef.current}`;
        activeSubmissionIdRef.current = submissionId;
        const request = prepareSaveRequest(connType);
        dispatchLogin({
          type: 'submit',
          keys: Object.keys(request.submitted),
        });
        const result = await executeLoginSave({
          loginResource,
          model: loginModelRef.current,
          request,
          hasProfileChange,
          currentJob: jobRef.current,
          onlyProfileChanged,
          onlyOverlayChanged,
          checkedLabel: '',
          isClientLocal: true,
          flowChanged,
          submissionId,
        });
        activeSubmissionIdRef.current = null;
        if (result.status === 'failed') {
          setInfo('');
          setError(result.message);
          dispatchLogin({ type: 'saveFailed' });
          if (result.reloadSession) void refreshLoginOnly();
          return;
        }
        saveWebSerialPrefs(phone, { baudRate: offeredBaud ?? prevPrefs.baudRate, flowControl });
        const normalized = loginResource.getState().data;
        if (normalized) {
          dispatchLogin({
            type: 'saveOk',
            submitted: result.submitted,
            answer: buildSavedLoginModel(normalized),
            secretKeys: LOGIN_SECRET_KEYS,
            revision: result.reply?.revision ?? loginModelRef.current.revision,
          });
          dispatchDkCloud({
            type: 'reset',
            enabled: normalized.dkCloudEnabled === true,
            currentKey: dkCloudDiscoveryKey({
              connType: normalized.connType ?? DEFAULT_CONN_TYPE,
              dksUser: normalized.dksUser,
              dksPassword: '',
              dksPhone: normalized.dksPhone ?? '',
              masterCode: '',
            }),
          });
        }
        setInfo(result.message);
        onChange?.();
        if (result.reply?.changed) onReload?.();
      } catch (err) {
        setInfo('');
        setError(`Not saved: ${errorText(err)}`);
        dispatchLogin({ type: 'saveFailed' });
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
      if (!loginResource) throw new Error('Gate connection owner is unavailable.');
      const submissionId = `login-${++submissionSeqRef.current}`;
      activeSubmissionIdRef.current = submissionId;
      const typedSecretKeys = LOGIN_SECRET_KEYS.filter((k) => form[k].trim() !== '');
      setDeferredDroppedKeys([]);
      const request = prepareSaveRequest(requested);
      awaitingSaveReplyRef.current = true;
      inFlightReloadRevRef.current = null;
      dispatchLogin({
        type: 'submit',
        keys: Object.keys(request.submitted),
      });
      let result: Awaited<ReturnType<typeof executeLoginSave>>;
      try {
        result = await executeLoginSave({
          loginResource,
          model: loginModelRef.current,
          request,
          hasProfileChange,
          currentJob: jobRef.current,
          jobObs,
          getCurrentJob: () => jobRef.current,
          getCurrentJobObs: getJobObs,
          onlyProfileChanged,
          onlyOverlayChanged,
          checkedLabel: checked,
          submissionId,
        });
      } finally {
        awaitingSaveReplyRef.current = false;
      }
      const holdOutcome = settleInFlightSecretHold({
        inFlightReloadRevision: inFlightReloadRevRef.current,
        replyRevision: result.reply?.revision ?? null,
        replyChecking: Boolean(result.reply?.checking),
        status: result.status,
        typedSecretKeys,
      });
      inFlightReloadRevRef.current = null;
      if (holdOutcome.dropSecrets) {
        dispatchLogin({ type: 'discard', keys: holdOutcome.droppedKeys });
        setDeferredDroppedKeys(holdOutcome.droppedKeys);
      }
      if (result.status === 'failed') {
        activeSubmissionIdRef.current = null;
        setInfo('');
        setError(result.message);
        dispatchLogin({ type: 'saveFailed' });
        if (result.reloadSession) {
          void refreshLoginOnly();
          onChange?.();
        }
        return;
      }
      setInfo(result.message);
      if (result.status === 'checking' || result.status === 'unknown') {
        const normalized202 = loginResource.getState().data;
        if (result.reply?.capabilities && normalized202) {
          dispatchLogin({
            type: 'saveOk',
            partial: true,
            submitted: profileDiff,
            answer: buildSavedLoginModel(normalized202),
            secretKeys: LOGIN_SECRET_KEYS,
            revision: result.reply.revision ?? loginModelRef.current.revision,
          });
        }
        if (result.status === 'unknown') {
          activeSubmissionIdRef.current = null;
          ownCheckRevisionRef.current = null;
          pendingCheckDroppedRef.current = [];
          if (!holdOutcome.dropSecrets) setDeferredDroppedKeys([]);
          setCheckWatch(null);
          dispatchLogin({ type: 'saveFailed' });
          void refreshLoginOnly();
        } else {
          ownCheckRevisionRef.current = result.reply?.revision ?? null;
          pendingCheckDroppedRef.current = holdOutcome.dropSecrets ? holdOutcome.droppedKeys : [];
          if (!holdOutcome.dropSecrets) setDeferredDroppedKeys([]);
          setCheckWatch(result.checkWatch);
          onJobStarted();
          onChange?.();
        }
        return;
      }
      activeSubmissionIdRef.current = null;
      ownCheckRevisionRef.current = null;
      pendingCheckDroppedRef.current = [];
      if (!holdOutcome.dropSecrets) setDeferredDroppedKeys([]);
      // An already-finished 202 reply carries pre-check login fields and revision: reload instead of adopting them.
      if (result.reply?.checking) {
        dispatchLogin({
          type: 'saveOk',
          submitted: result.submitted,
          answer: { masterCode: '', dksPassword: '' },
          secretKeys: LOGIN_SECRET_KEYS,
          revision: loginModelRef.current.revision,
        });
        void refreshLoginOnly();
        onChange?.();
        onReload?.();
        return;
      }
      const normalized = loginResource.getState().data;
      if (normalized) {
        dispatchLogin({
          type: 'saveOk',
          submitted: result.submitted,
          answer: buildSavedLoginModel(normalized),
          secretKeys: LOGIN_SECRET_KEYS,
          revision: result.reply?.revision ?? loginModelRef.current.revision,
        });
        dispatchDkCloud({
          type: 'reset',
          enabled: normalized.dkCloudEnabled === true,
          currentKey: dkCloudDiscoveryKey({
            connType: normalized.connType ?? DEFAULT_CONN_TYPE,
            dksUser: normalized.dksUser,
            dksPassword: '',
            dksPhone: normalized.dksPhone ?? '',
            masterCode: '',
          }),
        });
      }
      if (result.reply?.changed) {
        onChange?.();
        onReload?.();
      }
    } catch (err) {
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
      dispatchLogin({ type: 'saveFailed' });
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
      {login && !supportsMemPlus && (login.memPlus === 'Y' || login.memPlus === 'N') && (
        <DormantValuesNote
          message={`Stored Memory Plus (${login.memPlus === 'Y' ? 'Yes' : 'No'}) is preserved and not used by this board model.`}
        />
      )}
      {preservedUnsupportedSerialBaud && baudUnsupported && (
        <DormantValuesNote
          message={`Stored baud rate ${rawFormBaud} is not offered for this connection and will be preserved unchanged unless you choose a different rate.`}
        />
      )}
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
                dispatchLogin({ type: 'edit', key: 'connType', value: next });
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
            boardRevision={rawBoardRevision}
            memPlus={memPlus}
            boardModels={boardModels}
            boardRevisions={boardRevisions}
            supportsMemPlus={supportsMemPlus}
            storedRevisionNote={
              login.boardModel === null && login.boardRevision
                ? `Stored revision ${login.boardRevision === 'Z' ? 'Z or higher' : login.boardRevision} is not used until a board model is selected.`
                : undefined
            }
            disabled={disabled}
            onChange={(next) => {
              dispatchLogin({
                type: 'editMany',
                patch: {
                  boardModel: next.boardModel,
                  boardRevision: next.boardRevision,
                  memPlus: next.memPlus,
                },
              });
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
                value={baudSelectValue}
                ariaLabel="Baud rate"
                disabled={disabled || targetCapBlocked || baudOptions.length === 0}
                options={baudOptions}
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
                value={baudSelectValue}
                ariaLabel="Baud rate"
                disabled={disabled || targetCapBlocked || baudOptions.length === 0}
                options={baudOptions}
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
      {login && dkCloudState.showSection && (
        <DkCloudSection
          enabled={dkCloudState.leavingSupportedConnType ? false : editedDkCloudEnabled}
          savedEnabled={login.dkCloudEnabled === true}
          canEnable={dkCloudState.canEnable}
          canFind={dkCloudState.canFind}
          canDisable={dkCloudState.canDisable}
          leavingSupportedConnType={dkCloudState.leavingSupportedConnType}
          serverDisabled={!cloudWebEnabled}
          selectedId={dkCloudSelectedId ?? ''}
          savedEntrySystemId={login.dkCloudEntrySystemId ?? null}
          systems={activeDiscovery?.systems ?? null}
          discovering={dkCloud.discovering}
          discoverError={dkCloud.error}
          notice={dkCloud.notice}
          findDisabledReason={findDisabledReason}
          disabled={disabled}
          onToggle={(next) => {
            dispatchDkCloud({
              type: 'toggle',
              enabled: next,
              savedBinding: login.dkCloudEntrySystemId ?? null,
            });
          }}
          onFind={() => {
            void discoverDkCloud();
          }}
          onSelect={(id) => {
            dispatchDkCloud({ type: 'select', id });
          }}
        />
      )}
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
      {baudUnavailable && <Alert severity="warning">{baudUnavailableMessage}</Alert>}
      {targetCapNeedsCheck && targetCapError && (
        <Alert severity="error">
          <Inline gap={12} align="center" wrap>
            <span>Could not check what this connection supports: {targetCapError}</span>
            <Button
              size="s"
              variant="tonal"
              disabled={disabled}
              onClick={() => setTargetCapRetry((n) => n + 1)}
            >
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      <Inline gap={16} align="center" wrap>
        <Button
          variant="filled"
          disabled={
            disabled ||
            !login ||
            Boolean(checkWatch) ||
            (changingMasterOnLocalSerial && !webSerialSupported) ||
            baudUnavailable ||
            targetCapBlocked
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
      {reconcileError && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>{reconcileError}</span>
            <Button
              size="s"
              variant="tonal"
              onClick={() => {
                void refreshLoginOnly();
              }}
            >
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      <DroppedEditsNotice
        fields={
          checkWatch !== null
            ? []
            : Array.from(new Set([...deferredDroppedKeys, ...loginModel.droppedByReload]))
        }
        lockedFields={loginModel.lockedByReload}
        secretFields={LOGIN_SECRET_KEYS}
      />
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
