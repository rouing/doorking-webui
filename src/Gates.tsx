import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from 'react';
import {
  AppBar,
  BottomSheet,
  Button,
  Divider,
  ExtendedFab,
  IconButton,
  Progress,
  TextField,
} from 'material/react';
import type {
  BoardModel,
  BoardRevision,
  ConnType,
  DkCloudDiscoverSystem,
  GateCapabilities,
  GateInfo,
  GateRole,
  Job,
  MemPlus,
  SystemFamily,
} from './types.ts';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import {
  api,
  errorText,
  normalizeGateInfo,
  TRANSFER_TIMEOUT_MS,
  type SocialHashNotice,
} from './api.ts';
import { useBackLayer } from './back.ts';
import { startWebTrace } from './firebase.ts';
import { useConfirm } from './Confirm.tsx';
import { GateBrandHeader } from './components/GateBrandHeader.tsx';
import { resolveBrandAsset } from './lib/branding.ts';
import { isAbortError, useRequestGuard } from './lib/request-guard.ts';
import { roleLabel } from './format.ts';
import { usePhone } from './phone.ts';
import {
  activeDkCloudDiscovery,
  addGatePayload,
  CONN_TYPE_HELP,
  CONN_TYPE_LABELS,
  connTypeOptions,
  DEFAULT_CONN_TYPE,
  defaultNetPortFor,
  dkCloudDiscoveryKey,
  EMPTY_GATE_LINK_FORM,
  fmtPhone,
  formatClaimCode,
  GATE_CONFIG_KEYS,
  initialDkCloudSetupState,
  isClientConnType,
  isDirectConnType,
  isSeries1812,
  LOCAL_SERIAL_UNSUPPORTED_NOTE,
  reduceDkCloudSetupState,
  selectSerialBaud,
  serialBaudChoices,
  SERIES1812_GATE_CONFIG_KEYS,
  SYSTEM_FAMILY_BADGES,
  SYSTEM_FAMILY_LABELS,
} from './lib/shared.ts';
import { ShareInvitesCard } from './account/ShareInvitesCard.tsx';
import { HiddenStaffGatesBanner } from './account/SocialSignIn.tsx';
import { UserSettings } from './account/UserSettings.tsx';
import { endClientSession } from './lib/session-teardown.ts';
import { Choice, Field } from './panes/fields.tsx';
import { BoardProfileFields } from './settings/BoardProfileFields.tsx';
import { ConfigFields } from './settings/GateConfig.tsx';
import { DkCloudSection } from './settings/gate-access/DkCloudSection.tsx';
import {
  normalizeAreaCodeValue,
  sanitizeGateConfigForCapabilities,
} from './settings/gate-config-helpers.ts';
import {
  runWebSerialAddGate,
  saveWebSerialPrefs,
  type LocalSyncPhase,
} from './serial/local-sync.ts';
import {
  isWebSerialSupported,
  requestSerialPort,
  type SerialFlowControl,
} from './serial/web-serial-stream.ts';
import {
  Alert,
  Container,
  ICON_SVG,
  Icon,
  Inline,
  InteractiveRow,
  Link,
  Stack,
  StatusChip,
  Surface,
  Typography,
  useColorMode,
  type StatusChipTone,
} from './ui/index.ts';
import type { SignedIn } from './App.tsx';

const ROLE_TONE: Record<GateRole, StatusChipTone> = {
  admin: 'primary',
  editor: 'warning',
  resident: 'success',
  readonly: 'neutral',
};

function GateMetaChips({ gate }: { gate: GateInfo }) {
  const familyBadge = SYSTEM_FAMILY_BADGES[gate.systemFamily] ?? SYSTEM_FAMILY_BADGES.series30;
  return (
    <>
      <StatusChip size="sm" tone="neutral" label={fmtPhone(gate.phoneNumber)} />
      <StatusChip size="sm" tone={ROLE_TONE[gate.role]} label={roleLabel(gate.role)} />
      <StatusChip size="sm" tone="primary" label={familyBadge} />
      {gate.connType && gate.connType !== DEFAULT_CONN_TYPE && (
        <StatusChip
          size="sm"
          tone="neutral"
          label={CONN_TYPE_LABELS[gate.connType] ?? gate.connType}
        />
      )}
      {gate.dkCloudEnabled === true && <StatusChip size="sm" tone="primary" label="DK Cloud" />}
    </>
  );
}

/**
 * Gate label.
 *
 * @param gate - Gate summary (`phoneNumber`, `siteName`, `role`).
 * @returns Computed result.
 */
export const gateLabel = (gate: GateInfo) => gate.siteName || `Gate ${gate.phoneNumber}`;

interface AddGateProps {
  session: SignedIn;
  hideHeading?: boolean;
  onAdded: (openedPhoneNumber?: string) => void;
}

const EMPTY_ADD_FORM = { phoneNumber: '', masterCode: '', ...EMPTY_GATE_LINK_FORM };
const SYSTEM_FAMILY_OPTIONS = [
  ['series30', SYSTEM_FAMILY_LABELS.series30],
  ['series4e', SYSTEM_FAMILY_LABELS.series4e],
  ['series1812', SYSTEM_FAMILY_LABELS.series1812],
] as const;

interface AddGateCapabilityInputs {
  systemFamily: SystemFamily;
  connType: ConnType;
  boardModel: BoardModel | null;
  boardRevision: BoardRevision | null;
  memPlus: MemPlus | null;
}

interface AddGateCapabilityReply {
  connType: ConnType;
  capabilities: GateCapabilities;
  firmwareRange: [number, number] | null;
}

const DEFAULT_CAPABILITY_INPUTS: AddGateCapabilityInputs = {
  systemFamily: 'series30',
  connType: DEFAULT_CONN_TYPE,
  boardModel: null,
  boardRevision: null,
  memPlus: null,
};

type AddGateCapabilitySelection = AddGateCapabilityInputs & AddGateCapabilityReply;
type AddGateCapabilityResult = { inputs: AddGateCapabilityInputs } & (
  { selection: AddGateCapabilitySelection; error?: never } | { selection?: never; error: string }
);

export async function resolveAddGateCapabilities(
  inputs: AddGateCapabilityInputs,
): Promise<AddGateCapabilitySelection> {
  const { systemFamily, connType, boardModel, boardRevision, memPlus } = inputs;
  const params = new URLSearchParams({ systemFamily, connType, fallbackConnType: 'true' });
  if (boardModel) params.set('boardModel', boardModel);
  if (boardModel && boardRevision) params.set('boardRevision', boardRevision);
  if (memPlus) params.set('memPlus', memPlus);
  const reply = await api<AddGateCapabilityReply>('GET', `/api/gate-capabilities?${params}`);
  const normalizedCaps = normalizeGateCapabilities(reply.capabilities, systemFamily);
  return {
    ...inputs,
    ...reply,
    capabilities: normalizedCaps,
    memPlus: normalizedCaps.supportsMemPlus ? memPlus : null,
  };
}

/**
 * Adds a gate: its family, phone, master code, connection (DKS login, a direct network/serial target the server enables, or
 * Local RS-232 via Web Serial) and gate configuration. The gate is added (with this user as its admin) only when the
 * initial residents pull succeeds.
 */
function AddGate({ session, hideHeading = false, onAdded }: AddGateProps) {
  const [form, setForm] = useState(EMPTY_ADD_FORM);
  const [capabilityInputs, setCapabilityInputs] = useState(DEFAULT_CAPABILITY_INPUTS);
  const [capabilityResult, setCapabilityResult] = useState<AddGateCapabilityResult | null>(null);
  // A server-selected fallback updates the form, not the inputs that trigger a request.
  const currentResult = capabilityResult?.inputs === capabilityInputs ? capabilityResult : null;
  const selection = currentResult?.selection;
  const { systemFamily, connType, boardModel, boardRevision, memPlus } =
    selection ?? capabilityInputs;
  // Explicit null while /api/gate-capabilities loads so setup UI never flickers restricted defaults.
  const previewCaps: GateCapabilities | null =
    selection?.capabilities ??
    (capabilityResult?.selection?.systemFamily === capabilityInputs.systemFamily
      ? capabilityResult.selection.capabilities
      : null);
  const capsError = currentResult?.error;
  const [flowControl, setFlowControl] = useState<SerialFlowControl>('hardware');
  const [cfg, setCfg] = useState<Record<string, string>>(() =>
    Object.fromEntries(GATE_CONFIG_KEYS.map((key) => [key, session.defaults[key] || ''])),
  );
  const [job, setJob] = useState<Job | null>(null);
  const [serialLog, setSerialLog] = useState<string[]>([]);
  const [serialProgress, setSerialProgress] = useState<number | null>(null);
  const [serialPhase, setSerialPhase] = useState<LocalSyncPhase | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dkCloudState, dispatchDkCloud] = useReducer(reduceDkCloudSetupState, undefined, () =>
    initialDkCloudSetupState(false, ''),
  );
  const dkCloudSeqRef = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const serialAbortRef = useRef<AbortController | null>(null);
  const serialPhaseRef = useRef<LocalSyncPhase | null>(null);
  const onAddedRef = useRef(onAdded);
  onAddedRef.current = onAdded;
  const set = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };
  const resetForm = () => {
    setForm(EMPTY_ADD_FORM);
    setCapabilityInputs({ ...DEFAULT_CAPABILITY_INPUTS });
    setFlowControl('hardware');
    dispatchDkCloud({ type: 'reset', enabled: false, currentKey: '' });
    setCfg(Object.fromEntries(GATE_CONFIG_KEYS.map((key) => [key, session.defaults[key] || ''])));
  };
  const resetFormRef = useRef(resetForm);
  resetFormRef.current = resetForm;

  const mounted = useRef(true);
  const pollGuard = useRequestGuard();
  const checking = useRef(false); // a gate add was started or seen running: a failed check is tried again
  /**
   * Polls the checking pull every 3 s while it runs. Stops when the form closes (a check still on its way then
   * doesn't start polling again).
   */
  const poll = useCallback(async () => {
    clearTimeout(timer.current);
    const token = pollGuard.begin();
    let reply: { job: Job | null } | undefined;
    try {
      reply = await api<{ job: Job | null }>('GET', '/api/gate-add', undefined, {
        signal: token.signal,
      });
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) return;
      reply = undefined;
    } finally {
      token.done();
    }
    if (!mounted.current || !token.isCurrent()) return;
    if (reply === undefined) {
      if (checking.current) {
        timer.current = setTimeout(() => {
          void poll();
        }, 3000);
        return;
      }
      setBusy(false);
      return;
    }
    const latest = reply.job;
    setJob(latest);
    if (latest && latest.state === 'running') {
      checking.current = true;
      timer.current = setTimeout(() => {
        void poll();
      }, 3000);
      return;
    }
    checking.current = false;
    setBusy(false);
    if (latest && latest.state === 'done') {
      resetFormRef.current();
      onAddedRef.current();
    }
  }, [pollGuard]);
  useEffect(() => {
    mounted.current = true;
    void poll();
    return () => {
      mounted.current = false;
      pollGuard.abort();
      clearTimeout(timer.current);
      if (serialPhaseRef.current !== 'committing') serialAbortRef.current?.abort();
    };
  }, [poll, pollGuard]);

  const transports = session.transports;
  const is1812 = isSeries1812(systemFamily);
  const defaultPort = defaultNetPortFor(systemFamily);
  const direct = isDirectConnType(connType);
  const client = isClientConnType(connType);
  const webSerialSupported = isWebSerialSupported();
  const dkCloudOffered = Boolean(transports?.cloudWebEnabled && previewCaps?.supportsDkCloud);
  const currentDkCloudKey = dkCloudDiscoveryKey({
    connType,
    dksUser: form.dksUser,
    dksPassword: form.dksPassword,
    phoneNumber: form.phoneNumber,
    dksPhone: form.dksPhone,
    masterCode: form.masterCode,
  });
  useEffect(() => {
    dispatchDkCloud({ type: 'inputsChanged', currentKey: currentDkCloudKey });
  }, [currentDkCloudKey]);
  const activeDiscovery = activeDkCloudDiscovery(dkCloudState.discovery, currentDkCloudKey);
  const dkCloudSelectedId = activeDiscovery?.selectedId ?? '';

  const discoverDkCloud = async () => {
    if (dkCloudState.discovering || busy) return;
    if (!form.dksUser.trim() || !form.dksPassword) {
      dispatchDkCloud({
        type: 'validationError',
        error: 'Enter the DKS user and password first.',
      });
      return;
    }
    const seq = ++dkCloudSeqRef.current;
    const reqKey = currentDkCloudKey;
    dispatchDkCloud({ type: 'discoverStart', seq, key: reqKey });
    try {
      const body: {
        dksUser: string;
        dksPassword: string;
        phoneNumber?: string;
        masterCode?: string;
      } = {
        dksUser: form.dksUser.trim(),
        dksPassword: form.dksPassword,
      };
      const wirePhone = form.dksPhone.trim() || form.phoneNumber.trim();
      if (wirePhone) body.phoneNumber = wirePhone;
      if (form.masterCode.trim()) body.masterCode = form.masterCode.trim();
      const reply = await api<{ systems: DkCloudDiscoverSystem[] }>(
        'POST',
        '/api/gates/dk-cloud/discover',
        body,
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      if (!mounted.current) return;
      dispatchDkCloud({
        type: 'discoverSuccess',
        seq,
        key: reqKey,
        systems: reply.systems || [],
      });
    } catch (err) {
      if (!mounted.current) return;
      dispatchDkCloud({
        type: 'discoverError',
        seq,
        key: reqKey,
        error: errorText(err),
      });
    }
  };
  const availableConnTypes = connTypeOptions(
    transports,
    null,
    webSerialSupported,
    previewCaps?.allowedConnTypes ?? [],
  );
  const { bauds: offeredBauds, defaultBaud } = serialBaudChoices(previewCaps);
  const effectiveSerialBaud = selectSerialBaud(Number(form.serialBaud), offeredBauds, defaultBaud);
  const needsBaud = client || connType === 'rs232';
  const baudUnavailable = Boolean(selection && needsBaud && effectiveSerialBaud === null);

  useEffect(() => {
    let active = true;
    void resolveAddGateCapabilities(capabilityInputs).then(
      (nextSelection) => {
        if (!active) return;
        const nextCaps = nextSelection.capabilities;
        const { bauds, defaultBaud: nextDefaultBaud } = serialBaudChoices(nextCaps);
        setForm((prev) => {
          const nextBaud = selectSerialBaud(Number(prev.serialBaud), bauds, nextDefaultBaud);
          const nextStr = nextBaud !== null ? String(nextBaud) : '';
          return prev.serialBaud === nextStr ? prev : { ...prev, serialBaud: nextStr };
        });
        if (nextCaps.areaCodeModes.length > 0) {
          setCfg((prev) => {
            const normalizedAreaCodes = normalizeAreaCodeValue(prev.areaCodes ?? '', nextCaps);
            return normalizedAreaCodes === prev.areaCodes
              ? prev
              : { ...prev, areaCodes: normalizedAreaCodes };
          });
        }
        setCapabilityResult({ inputs: capabilityInputs, selection: nextSelection });
      },
      (err) => {
        if (active) setCapabilityResult({ inputs: capabilityInputs, error: errorText(err) });
      },
    );
    return () => {
      active = false;
    };
  }, [capabilityInputs]);

  const sanitizeCfg = (
    raw: Record<string, string>,
    caps: GateCapabilities,
  ): Record<string, string> => {
    if (is1812)
      return Object.fromEntries(SERIES1812_GATE_CONFIG_KEYS.map((key) => [key, raw[key] ?? '']));
    return sanitizeGateConfigForCapabilities(raw, caps);
  };

  const changeSystemFamily = (nextFamily: SystemFamily) => {
    if (nextFamily === systemFamily) return;
    const prevDefaultPort = String(defaultNetPortFor(systemFamily));
    const nextDefaultPort = String(defaultNetPortFor(nextFamily));
    setCapabilityInputs({ ...DEFAULT_CAPABILITY_INPUTS, systemFamily: nextFamily, connType });
    setForm((prev) => ({
      ...prev,
      netPort:
        !prev.netPort.trim() || prev.netPort.trim() === prevDefaultPort
          ? nextDefaultPort
          : prev.netPort,
    }));
    const isNext1812 = nextFamily === 'series1812';
    setFlowControl(isNext1812 ? 'none' : 'hardware');
    dispatchDkCloud({ type: 'reset', enabled: false, currentKey: currentDkCloudKey });
    setError('');
    setSerialLog([]);
    setSerialProgress(null);
  };

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy || !selection) return;
    const submitCfg = sanitizeCfg(cfg, selection.capabilities);
    if (client) {
      if (!webSerialSupported) {
        setError(LOCAL_SERIAL_UNSUPPORTED_NOTE);
        return;
      }
      if (effectiveSerialBaud === null) {
        setError('No serial baud rate is available for this gate.');
        return;
      }
      const code = form.masterCode.trim();
      if (!/^\d{4}$/.test(code)) {
        setError('Master code must be 4 digits.');
        return;
      }
      setError('');
      // CRITICAL: requestSerialPort() must be called inside the click/submit gesture before any await!
      let port: SerialPort;
      try {
        port = await requestSerialPort();
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        if (mounted.current && name !== 'NotFoundError') setError(errorText(err));
        return;
      }
      if (!mounted.current) return;
      const baudRate = effectiveSerialBaud;
      const controller = new AbortController();
      serialAbortRef.current = controller;
      serialPhaseRef.current = null;
      setBusy(true);
      setSerialPhase(null);
      setSerialLog([]);
      setSerialProgress(null);
      try {
        const reply = await runWebSerialAddGate({
          port,
          baudRate,
          flowControl,
          masterCode: code,
          phoneNumber: form.phoneNumber,
          systemFamily,
          boardModel,
          boardRevision,
          memPlus,
          firmwareRange: selection.firmwareRange,
          gateConfig: submitCfg,
          signal: controller.signal,
          onPhase: (nextPhase) => {
            serialPhaseRef.current = nextPhase;
            if (mounted.current) setSerialPhase(nextPhase);
          },
          onLog: (line) => {
            if (mounted.current) setSerialLog((prev) => [...prev.slice(-199), line]);
          },
          onProgress: (pct) => {
            if (mounted.current) setSerialProgress(pct);
          },
        });
        saveWebSerialPrefs(reply.phoneNumber, { baudRate, flowControl });
        if (mounted.current) resetForm();
        onAddedRef.current(reply.phoneNumber);
      } catch (err) {
        if (mounted.current) {
          setError(controller.signal.aborted ? 'Gate add cancelled.' : errorText(err));
        }
      } finally {
        serialAbortRef.current = null;
        serialPhaseRef.current = null;
        if (mounted.current) {
          setSerialPhase(null);
          setBusy(false);
        }
      }
      return;
    }

    if (connType === 'rs232' && effectiveSerialBaud === null) {
      setError('No serial baud rate is available for this gate.');
      return;
    }

    const sendDkCloud = Boolean(
      transports?.cloudWebEnabled && selection.capabilities.supportsDkCloud && dkCloudState.enabled,
    );
    if (sendDkCloud && !dkCloudSelectedId) {
      setError('Find and select a DK Cloud entry system before adding the gate.');
      return;
    }

    setError('');
    setBusy(true);
    try {
      await api(
        'POST',
        '/api/gates',
        addGatePayload(form, connType, submitCfg, systemFamily, {
          boardModel,
          boardRevision,
          memPlus,
          supportsMemPlus: selection.capabilities.supportsMemPlus,
          supportsApb: selection.capabilities.supportsApb,
          ...(sendDkCloud
            ? {
                dkCloud: {
                  dkCloudEnabled: true,
                  dkCloudEntrySystemId: dkCloudSelectedId,
                },
              }
            : {}),
        }),
        sendDkCloud ? { timeoutMs: TRANSFER_TIMEOUT_MS } : undefined,
      );
      setJob(null);
      checking.current = true;
      void poll();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const running = job && job.state === 'running';
  const phoneOptional = direct || client || Boolean(form.dksPhone.trim());
  const allowedPorts = transports?.allowedPorts ?? [];
  return (
    <form onSubmit={add} autoComplete="off">
      <Stack gap={16}>
        {!hideHeading && (
          <Typography variant="titleLarge" as="h2">
            Add a gate
          </Typography>
        )}
        <Typography variant="bodyMedium" tone="muted">
          {client
            ? 'Connect your computer to the entry panel with a USB-to-RS-232 adapter. The browser pulls the initial board image; only when that works is the gate added, with you as its admin.'
            : direct
              ? "Enter the gate's details. This server connects to the gate directly and pulls the residents; only when that works is the gate added, with you as its admin."
              : "Enter the gate's details. The app signs in to DKS Cloud with the gate's DKS login and pulls the residents; only when that works is the gate added, with you as its admin."}{' '}
          If the gate is already managed here, ask one of its gate admins to add you instead.
        </Typography>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 16,
          }}
        >
          <div style={{ gridColumn: '1 / -1' }}>
            <Field label="System family">
              <Choice
                value={systemFamily}
                ariaLabel="System family"
                disabled={busy}
                options={SYSTEM_FAMILY_OPTIONS}
                onChange={(next) => changeSystemFamily(next as SystemFamily)}
              />
            </Field>
          </div>
          <BoardProfileFields
            systemFamily={systemFamily}
            boardModel={boardModel}
            boardRevision={boardRevision}
            memPlus={memPlus}
            boardModels={session.boardModels}
            boardRevisions={session.boardRevisions}
            supportsMemPlus={Boolean(previewCaps?.supportsMemPlus)}
            disabled={busy}
            onChange={(next) => {
              setCapabilityInputs({ ...next, systemFamily, connType });
              setError('');
            }}
          />
          <div style={{ gridColumn: '1 / -1' }}>
            <Field label="Connection type" help="connType">
              <Choice
                value={connType}
                ariaLabel="Connection type"
                disabled={busy || !previewCaps}
                options={availableConnTypes.map((type) => [type, CONN_TYPE_LABELS[type]] as const)}
                onChange={(next) => {
                  if (next === connType) return;
                  setCapabilityInputs({
                    systemFamily,
                    connType: next as ConnType,
                    boardModel,
                    boardRevision,
                    memPlus,
                  });
                  dispatchDkCloud({ type: 'reset', enabled: false, currentKey: currentDkCloudKey });
                  setError('');
                  setSerialLog([]);
                  setSerialProgress(null);
                }}
              />
              <Typography variant="bodySmall" tone="muted">
                {CONN_TYPE_HELP[connType]}
              </Typography>
            </Field>
          </div>
          <Field
            label={phoneOptional ? 'System phone (optional)' : 'System phone'}
            help="systemPhone"
          >
            <TextField
              variant="filled"
              value={form.phoneNumber}
              aria-label={phoneOptional ? 'System phone (optional)' : 'System phone'}
              required={!phoneOptional}
              supportingText={phoneOptional ? 'Leave blank to assign an internal ID' : undefined}
              inputmode="tel"
              disabled={busy}
              style={{ width: '100%' }}
              onInput={(event) => set('phoneNumber', event.detail.value)}
            />
          </Field>
          <Field label="Master code" help="gateMasterCode">
            <TextField
              variant="filled"
              type="password"
              value={form.masterCode}
              aria-label="Master code"
              required
              inputmode="numeric"
              maxlength={4}
              autocomplete="off"
              disabled={busy}
              style={{ width: '100%' }}
              onInput={(event) => set('masterCode', event.detail.value)}
            />
          </Field>
          {connType === 'network_tcp' && (
            <>
              <Field label="Host / IP">
                <TextField
                  variant="filled"
                  value={form.netHost}
                  aria-label="Host / IP"
                  required
                  autocomplete="off"
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('netHost', event.detail.value)}
                />
              </Field>
              <Field label="Port">
                <TextField
                  variant="filled"
                  value={form.netPort}
                  placeholder={String(defaultPort)}
                  aria-label="Port"
                  supportingText={
                    allowedPorts.length > 0
                      ? `Default: ${defaultPort} · Allowed: ${allowedPorts.join(', ')}`
                      : `Default: ${defaultPort}`
                  }
                  inputmode="numeric"
                  disabled={busy}
                  style={{ width: '100%' }}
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
                  value={form.serialDevice}
                  aria-label="Serial device"
                  required
                  placeholder="/dev/ttyUSB0 or COM3"
                  autocomplete="off"
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('serialDevice', event.detail.value)}
                />
              </Field>
              <Field label="Baud rate">
                <Choice
                  value={effectiveSerialBaud !== null ? String(effectiveSerialBaud) : ''}
                  ariaLabel="Baud rate"
                  disabled={busy || offeredBauds.length === 0}
                  options={offeredBauds.map((baud) => String(baud))}
                  onChange={(next) => set('serialBaud', next)}
                />
              </Field>
            </>
          )}
          {connType === 'serial_bridge' && (
            <>
              <Field label="Bridge Device ID (16 hex)">
                <TextField
                  variant="filled"
                  value={form.bridgeDevice ?? ''}
                  aria-label="Bridge Device ID"
                  required
                  placeholder="0123456789ABCDEF"
                  autocomplete="off"
                  maxlength={24}
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('bridgeDevice', event.detail.value)}
                />
              </Field>
              <Field label="Claim code">
                <TextField
                  variant="filled"
                  value={form.bridgeClaimCode ?? ''}
                  aria-label="Claim code"
                  required
                  placeholder="XXXX-XXXX"
                  autocomplete="off"
                  maxlength={9}
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('bridgeClaimCode', formatClaimCode(event.detail.value))}
                />
              </Field>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Bridge name (optional)">
                  <TextField
                    variant="filled"
                    value={form.bridgeName ?? ''}
                    aria-label="Bridge name"
                    placeholder="Main Gate Bridge"
                    autocomplete="off"
                    maxlength={64}
                    disabled={busy}
                    style={{ width: '100%' }}
                    onInput={(event) => set('bridgeName', event.detail.value)}
                  />
                </Field>
                <Typography variant="bodySmall" tone="muted" style={{ marginTop: 6 }}>
                  Or add this gate with another connection type first and register its bridge in
                  System Settings → Bridge devices.
                </Typography>
              </div>
            </>
          )}
          {client && (
            <>
              <Field label="Baud rate">
                <Choice
                  value={effectiveSerialBaud !== null ? String(effectiveSerialBaud) : ''}
                  ariaLabel="Baud rate"
                  disabled={busy || offeredBauds.length === 0}
                  options={offeredBauds.map((baud) => [String(baud), `${baud} baud`] as const)}
                  onChange={(next) => set('serialBaud', next)}
                />
              </Field>
              <Field label="Flow control">
                <Choice
                  value={flowControl}
                  ariaLabel="Flow control"
                  disabled={busy}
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
              <Field label="DKS user" help="dksLogin">
                <TextField
                  variant="filled"
                  value={form.dksUser}
                  aria-label="DKS user"
                  required
                  autocomplete="off"
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('dksUser', event.detail.value)}
                />
              </Field>
              <Field label="DKS password" help="dksLogin">
                <TextField
                  variant="filled"
                  type="password"
                  value={form.dksPassword}
                  aria-label="DKS password"
                  required
                  autocomplete="new-password"
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('dksPassword', event.detail.value)}
                />
              </Field>
              <Field label="DKS System Phone (optional)" help="dksPhone">
                <TextField
                  variant="filled"
                  value={form.dksPhone}
                  aria-label="DKS System Phone"
                  supportingText="Optional — only if this panel shares a DKS System ID with another gate"
                  inputmode="tel"
                  disabled={busy}
                  style={{ width: '100%' }}
                  onInput={(event) => set('dksPhone', event.detail.value)}
                />
              </Field>
            </>
          )}
        </div>
        {dkCloudOffered && (
          <DkCloudSection
            enabled={dkCloudState.enabled}
            canEnable
            canFind
            canDisable
            selectedId={dkCloudSelectedId}
            systems={activeDiscovery?.systems ?? null}
            discovering={dkCloudState.discovering}
            discoverError={dkCloudState.error}
            disabled={busy}
            onToggle={(next) => {
              dispatchDkCloud({ type: 'toggle', enabled: next });
            }}
            onFind={() => {
              void discoverDkCloud();
            }}
            onSelect={(id) => {
              dispatchDkCloud({ type: 'select', id });
            }}
          />
        )}
        {client && !webSerialSupported && (
          <Alert severity="info">
            Adding a Local RS-232 gate requires desktop Chrome, Edge, or Opera over HTTPS (or
            localhost) with a USB-to-RS-232 adapter.
          </Alert>
        )}
        {baudUnavailable && (
          <Alert severity="warning">No serial baud rate is available for this gate.</Alert>
        )}
        {capsError && (
          <Alert severity="error">
            <Inline gap={12} align="center" wrap>
              <span>{capsError}</span>
              <Button
                size="s"
                variant="tonal"
                disabled={busy}
                onClick={() => setCapabilityInputs({ ...capabilityInputs })}
              >
                Retry
              </Button>
            </Inline>
          </Alert>
        )}
        <Typography variant="titleSmall">Gate configuration (must match the gate)</Typography>
        <ConfigFields
          config={cfg}
          onChange={setCfg}
          disabled={busy}
          systemFamily={systemFamily}
          capabilities={previewCaps}
        />
        <Inline gap={12} wrap align="center">
          <Button
            type="submit"
            variant="filled"
            loading={busy}
            disabled={busy || !selection || (client && !webSerialSupported) || baudUnavailable}
          >
            {client ? 'Select Serial Port & Pull Gate' : 'Add gate'}
          </Button>
          {client && busy && serialPhase !== 'committing' && (
            <Button
              type="button"
              variant="tonal"
              className="dk-tone-error"
              onClick={() => serialAbortRef.current?.abort()}
            >
              Cancel
            </Button>
          )}
        </Inline>
        {error && <Alert severity="error">{error}</Alert>}
        {client &&
          (busy || serialProgress !== null) &&
          (serialProgress !== null ? (
            <Progress
              key={serialProgress === 100 ? 'complete' : 'determinate'}
              variant="linear"
              value={serialProgress}
              max={100}
              indeterminate={false}
              aria-label="Gate pull progress"
              className={serialProgress === 100 ? 'dk-tone-success' : undefined}
            />
          ) : (
            <Progress
              key="indeterminate"
              variant="linear"
              indeterminate
              aria-label="Gate pull progress"
            />
          ))}
        {client && serialLog.length > 0 && <pre className="job-log">{serialLog.join('\n')}</pre>}
        {!client && job && (
          <Alert severity={running ? 'info' : job.state === 'done' ? 'success' : 'error'}>
            {running
              ? `Checking gate ${job.phoneNumber}: ${(job.log[job.log.length - 1] ?? '').replace(/^\S+\s+\S+\s+/, '') || 'starting…'}`
              : job.state === 'done'
                ? `Gate ${job.phoneNumber} added. You are its admin.`
                : `Gate ${job.phoneNumber} was not added: ${job.error || 'the check failed'}`}
          </Alert>
        )}
      </Stack>
    </form>
  );
}

const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_TOLERANCE = 10;

interface GatesProps {
  session: SignedIn;
  autoOpen?: boolean;
  initialSettings?: boolean;
  socialLinkNotice?: SocialHashNotice | null;
  onDismissSocialLinkNotice?: () => void;
  onChange: () => void;
}

/**
 * The signed-in user's gates (open or leave one), User Settings, and adding a gate.
 *
 * @param props - Component props.
 * @param props.session - Authenticated user or API-key session.
 * @param [props.autoOpen] - Automatically open the single gate for resident-only users right after sign-in.
 * @param props.onChange - Callback invoked when the value changes.
 * @returns Rendered React element.
 */
export function Gates({
  session,
  autoOpen = false,
  initialSettings = false,
  socialLinkNotice = null,
  onDismissSocialLinkNotice,
  onChange,
}: GatesProps) {
  const isDark = useColorMode();
  const [gates, setGates] = useState<GateInfo[] | null>(null);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(initialSettings);
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [selectedGatePhone, setSelectedGatePhone] = useState<string | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longPressStart = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggered = useRef(false);
  const cancelLongPress = () => {
    clearTimeout(longPressTimer.current);
    longPressTimer.current = undefined;
    longPressStart.current = null;
  };
  useEffect(() => () => clearTimeout(longPressTimer.current), []);
  useEffect(() => {
    if (settings || addSheetOpen) setSelectedGatePhone(null);
  }, [settings, addSheetOpen]);
  const phone = usePhone();
  useBackLayer(settings, () => setSettings(false));
  useBackLayer(addSheetOpen, () => setAddSheetOpen(false));
  useBackLayer(phone && selectedGatePhone !== null, () => setSelectedGatePhone(null));
  const autoOpened = useRef(false);
  const loadReqId = useRef(0);
  const [dialog, confirm] = useConfirm();

  const load = () => {
    const id = ++loadReqId.current;
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'gate_picker');
    return api<{ gates: GateInfo[] }>('GET', '/api/gates').then(
      (reply) => {
        if (loadReqId.current === id) {
          setGates(reply.gates.map(normalizeGateInfo));
          trace?.putAttribute('result', 'success');
          trace?.putMetric('gate_count', reply.gates.length);
          trace?.stop();
          return;
        }
        trace?.putAttribute('result', 'superseded');
        trace?.stop();
      },
      (err) => {
        if (loadReqId.current === id) {
          setError(errorText(err));
          trace?.putAttribute('result', 'error');
          trace?.stop();
          return;
        }
        trace?.putAttribute('result', 'superseded');
        trace?.stop();
      },
    );
  };
  useEffect(() => {
    void load();
  }, []);

  const selectGate = useCallback(
    async (gate: GateInfo, trigger: 'manual' | 'auto') => {
      const trace = startWebTrace('gate_select');
      trace?.putAttribute('trigger', trigger);
      trace?.putAttribute('role', gate.role);
      try {
        await api('PUT', '/api/session/gate', { phoneNumber: gate.phoneNumber });
        trace?.putAttribute('result', 'success');
        onChange();
      } catch (err) {
        trace?.putAttribute('result', 'error');
        throw err;
      } finally {
        trace?.stop();
      }
    },
    [onChange],
  );

  useEffect(() => {
    const soleGate = gates?.length === 1 ? gates[0] : undefined;
    if (!autoOpen || autoOpened.current || !session.isResidentOnly || !soleGate) return;
    autoOpened.current = true;
    selectGate(soleGate, 'auto').catch((err: unknown) => setError(errorText(err)));
  }, [autoOpen, session.isResidentOnly, gates, selectGate]);

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const open = (gate: GateInfo) => run(() => selectGate(gate, 'manual'));
  const isBannerCard = (gate: GateInfo) =>
    resolveBrandAsset({
      surface: 'compact',
      isDark,
      logoMode: gate.logoMode,
      logoUrl: gate.logoUrl,
      logoDarkUrl: gate.logoDarkUrl,
      bannerUrl: gate.bannerUrl,
      bannerDarkUrl: gate.bannerDarkUrl,
    }).isBanner;

  const leave = async (gate: GateInfo) => {
    if (
      !(await confirm({
        title: `Leave ${gateLabel(gate)}?`,
        action: 'Leave',
        color: 'red',
        body: 'You will no longer see this gate. Its data stays for its other users. A gate admin can add you again.',
      }))
    )
      return;
    setSelectedGatePhone(null);
    await run(() => api('DELETE', `/api/gates/${encodeURIComponent(gate.phoneNumber)}`));
    void load();
  };

  const signOut = () =>
    run(async () => {
      endClientSession();
      await api('DELETE', '/api/session');
      onChange();
    });

  const pendingShareInviteCount = session.pendingShareInviteCount ?? 0;
  const [keepShareInvitesMounted, setKeepShareInvitesMounted] = useState(
    pendingShareInviteCount > 0,
  );
  useEffect(() => {
    if (pendingShareInviteCount > 0) setKeepShareInvitesMounted(true);
  }, [pendingShareInviteCount]);
  const handleShareInvitesChanged = () => {
    void load();
    onChange();
  };
  const toggleTheme = () =>
    run(async () => {
      await api('PUT', '/api/me', { dark: !session.dark });
      onChange();
    });

  const startGateLongPress = (gate: GateInfo) => (event: PointerEvent<HTMLButtonElement>) => {
    if (gate.role === 'resident') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    longPressTriggered.current = false;
    longPressStart.current = { x: event.clientX, y: event.clientY };
    clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      setSelectedGatePhone(gate.phoneNumber);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(15);
        } catch {
          /* ignore unsupported haptics */
        }
      }
    }, LONG_PRESS_MS);
  };

  const moveGateLongPress = (event: PointerEvent<HTMLButtonElement>) => {
    if (!longPressStart.current) return;
    if (
      Math.hypot(
        event.clientX - longPressStart.current.x,
        event.clientY - longPressStart.current.y,
      ) > LONG_PRESS_MOVE_TOLERANCE
    ) {
      cancelLongPress();
    }
  };

  const handleAdded = (openedPhoneNumber?: string) => {
    setAddSheetOpen(false);
    if (openedPhoneNumber) {
      void run(async () => {
        await api('PUT', '/api/session/gate', { phoneNumber: openedPhoneNumber });
        onChange();
      });
      return;
    }
    void load();
  };

  if (phone) {
    return (
      <div
        onClick={() => {
          if (selectedGatePhone !== null) setSelectedGatePhone(null);
        }}
        style={{ minHeight: '100dvh', backgroundColor: 'var(--mtrl-sys-color-surface)' }}
      >
        {dialog}
        <div
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 50,
            paddingTop: 'env(safe-area-inset-top)',
            backgroundColor: 'var(--mtrl-sys-color-surface)',
          }}
        >
          <div
            style={{
              position: 'relative',
              height: 64,
              marginLeft: 'env(safe-area-inset-left)',
              marginRight: 'env(safe-area-inset-right)',
            }}
          >
            <AppBar
              type="small"
              insetLayout="wide"
              noScroll
              headline={settings ? 'User Settings' : 'Your Gates'}
              subtitle={session.user}
              aria-label={settings ? 'User Settings' : 'Your Gates'}
              leading={
                settings ? (
                  <IconButton
                    aria-label="Back to gates"
                    icon={ICON_SVG.arrowBack}
                    onClick={() => setSettings(false)}
                  />
                ) : undefined
              }
              trailing={
                !settings ? (
                  <Inline gap={0} align="center" style={{ flexShrink: 0 }}>
                    <IconButton
                      aria-label="User Settings"
                      icon={ICON_SVG.personOutlined}
                      onClick={() => setSettings(true)}
                    />
                    <IconButton
                      aria-label="Toggle dark mode"
                      icon={ICON_SVG.brightness6Outlined}
                      onClick={() => {
                        void toggleTheme();
                      }}
                    />
                    <IconButton
                      aria-label="Sign out"
                      icon={ICON_SVG.logoutOutlined}
                      onClick={() => {
                        void signOut();
                      }}
                    />
                  </Inline>
                ) : undefined
              }
            />
          </div>
        </div>

        <div
          style={{
            padding: '12px 16px calc(env(safe-area-inset-bottom) + 96px)',
            paddingLeft: 'max(16px, env(safe-area-inset-left))',
            paddingRight: 'max(16px, env(safe-area-inset-right))',
          }}
        >
          {settings ? (
            <UserSettings
              session={session}
              onSaved={onChange}
              onShareInvitesChanged={handleShareInvitesChanged}
              onSignOut={() => {
                void signOut();
              }}
              socialLinkNotice={socialLinkNotice}
              onDismissSocialLinkNotice={onDismissSocialLinkNotice}
            />
          ) : (
            <Stack gap={12}>
              {(pendingShareInviteCount > 0 || keepShareInvitesMounted) && (
                <ShareInvitesCard onChanged={handleShareInvitesChanged} />
              )}
              {session.hasHiddenStaffGates && (
                <HiddenStaffGatesBanner
                  onSignOut={() => {
                    void signOut();
                  }}
                />
              )}
              {error && <Alert severity="error">{error}</Alert>}
              {gates && !gates.length && (
                <Surface level={1} radius="md" pad={16}>
                  <Typography variant="titleMedium" style={{ marginBottom: 4 }}>
                    No gates yet
                  </Typography>
                  <Typography variant="bodyMedium" tone="muted">
                    {session.isResidentOnly
                      ? 'Ask your property manager to enable Resident Portal access for your unit.'
                      : 'Tap + Add gate below using the gate phone number, master code, and DKS Cloud login.'}
                  </Typography>
                </Surface>
              )}
              {(gates || []).map((gate) => {
                const isSelected =
                  selectedGatePhone === gate.phoneNumber && gate.role !== 'resident';
                const isBanner = isBannerCard(gate);
                return (
                  <Inline key={gate.phoneNumber} gap={8} align="center">
                    <Surface
                      level={1}
                      radius="md"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        backgroundColor: isSelected
                          ? 'var(--mtrl-sys-color-secondary-container)'
                          : undefined,
                        outline: isSelected
                          ? '1.5px solid var(--mtrl-sys-color-primary)'
                          : undefined,
                        transition: 'background-color 150ms ease',
                      }}
                    >
                      <InteractiveRow
                        onPointerDown={startGateLongPress(gate)}
                        onPointerMove={moveGateLongPress}
                        onPointerUp={cancelLongPress}
                        onPointerCancel={cancelLongPress}
                        onPointerLeave={cancelLongPress}
                        onContextMenu={(event) => {
                          if (gate.role !== 'resident') event.preventDefault();
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (longPressTriggered.current) {
                            longPressTriggered.current = false;
                            return;
                          }
                          if (selectedGatePhone !== null) {
                            setSelectedGatePhone(null);
                            return;
                          }
                          void open(gate);
                        }}
                        style={{
                          padding: 16,
                          gap: 12,
                          userSelect: 'none',
                          WebkitTouchCallout: 'none',
                        }}
                      >
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <GateBrandHeader
                            siteName={gateLabel(gate)}
                            logoUrl={gate.logoUrl}
                            logoDarkUrl={gate.logoDarkUrl}
                            bannerUrl={gate.bannerUrl}
                            bannerDarkUrl={gate.bannerDarkUrl}
                            logoMode={gate.logoMode}
                            surface="compact"
                            maxHeight={isBanner ? 44 : 32}
                            maxWidth={isBanner ? 260 : 92}
                            titleVariant="titleMedium"
                            titleAs="span"
                            noWrap
                            titleStyle={{ fontWeight: 500 }}
                            fallback={
                              <Icon
                                name="fenceOutlined"
                                size={22}
                                style={{ color: 'var(--mtrl-sys-color-primary)' }}
                              />
                            }
                          />
                          <span
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: 6,
                              alignItems: 'center',
                            }}
                          >
                            <GateMetaChips gate={gate} />
                          </span>
                        </span>
                        <Icon
                          name="chevronRight"
                          size={22}
                          style={{ color: 'var(--mtrl-sys-color-on-surface-variant)' }}
                        />
                      </InteractiveRow>
                    </Surface>
                    {isSelected && (
                      <IconButton
                        variant="tonal"
                        shape="square"
                        className="dk-tone-error"
                        icon={ICON_SVG.meetingRoomOutlined}
                        ariaLabel={`Leave ${gateLabel(gate)}`}
                        style={{ flexShrink: 0 }}
                        onClick={(event) => {
                          event.stopPropagation();
                          void leave(gate);
                        }}
                      />
                    )}
                  </Inline>
                );
              })}
            </Stack>
          )}
        </div>

        {!settings && !session.isResidentOnly && (
          <>
            <ExtendedFab
              icon={ICON_SVG.add}
              aria-label="Add gate"
              onClick={() => setAddSheetOpen(true)}
              style={{
                position: 'fixed',
                right: 'calc(env(safe-area-inset-right) + 16px)',
                bottom: 'calc(env(safe-area-inset-bottom) + 20px)',
                zIndex: 1050,
              }}
            >
              Add gate
            </ExtendedFab>
            <BottomSheet
              modal
              expanded={addSheetOpen}
              open={addSheetOpen}
              headline="Add a gate"
              aria-label="Add a gate"
              onClose={() => setAddSheetOpen(false)}
            >
              <div style={{ padding: '4px 0 env(safe-area-inset-bottom)' }}>
                <AddGate session={session} hideHeading onAdded={handleAdded} />
              </div>
            </BottomSheet>
          </>
        )}
      </div>
    );
  }

  return (
    <Container maxWidth="md" style={{ paddingTop: 40, paddingBottom: 32 }}>
      {dialog}
      <Surface level={1} radius="lg" pad={24}>
        <Inline gap={12} wrap align="center" style={{ marginBottom: 24 }}>
          <Typography variant="headlineSmall" as="h1">
            {settings ? 'User Settings' : 'Your Gates'}
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            {session.user}
          </Typography>
          <span style={{ flexGrow: 1 }} />
          <Link href="/help" target="_blank" rel="noopener">
            Help
          </Link>
          <Button variant="tonal" size="s" onClick={() => setSettings(!settings)}>
            {settings ? 'Back to gates' : 'User Settings'}
          </Button>
          {!settings && pendingShareInviteCount > 0 && (
            <StatusChip
              size="sm"
              tone="warning"
              label={`${pendingShareInviteCount} pending invite${pendingShareInviteCount === 1 ? '' : 's'}`}
            />
          )}
          <Button
            variant="tonal"
            size="s"
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </Button>
        </Inline>
        {settings ? (
          <UserSettings
            session={session}
            onSaved={onChange}
            onShareInvitesChanged={handleShareInvitesChanged}
            onSignOut={() => {
              void signOut();
            }}
            socialLinkNotice={socialLinkNotice}
            onDismissSocialLinkNotice={onDismissSocialLinkNotice}
          />
        ) : (
          <>
            {(pendingShareInviteCount > 0 || keepShareInvitesMounted) && (
              <div style={{ marginBottom: 16 }}>
                <ShareInvitesCard onChanged={handleShareInvitesChanged} />
              </div>
            )}
            {session.hasHiddenStaffGates && (
              <div style={{ marginBottom: 16 }}>
                <HiddenStaffGatesBanner
                  onSignOut={() => {
                    void signOut();
                  }}
                />
              </div>
            )}
            {gates && !gates.length && (
              <Typography variant="bodyMedium" tone="muted">
                No gates yet. Add one below, or ask a gate admin to add you to theirs.
              </Typography>
            )}
            <Stack gap={12}>
              {(gates || []).map((gate) => {
                const isBanner = isBannerCard(gate);
                return (
                  <Inline key={gate.phoneNumber} gap={6} align="stretch">
                    <Surface
                      level={2}
                      radius="md"
                      style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}
                    >
                      <InteractiveRow
                        onClick={() => {
                          void open(gate);
                        }}
                        style={{ padding: 16, gap: 12 }}
                      >
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <GateBrandHeader
                            siteName={gateLabel(gate)}
                            logoUrl={gate.logoUrl}
                            logoDarkUrl={gate.logoDarkUrl}
                            bannerUrl={gate.bannerUrl}
                            bannerDarkUrl={gate.bannerDarkUrl}
                            logoMode={gate.logoMode}
                            surface="compact"
                            maxHeight={isBanner ? 48 : 36}
                            maxWidth={isBanner ? 320 : 180}
                            titleVariant="titleMedium"
                            titleAs="span"
                            titleStyle={{ fontWeight: 600, overflowWrap: 'anywhere' }}
                            fallback={
                              <Icon
                                name="fenceOutlined"
                                size={22}
                                style={{ color: 'var(--mtrl-sys-color-primary)' }}
                              />
                            }
                          />
                        </span>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 8,
                            flexShrink: 0,
                            flexWrap: 'wrap',
                          }}
                        >
                          <GateMetaChips gate={gate} />
                          <Icon
                            name="chevronRight"
                            size={20}
                            style={{ color: 'var(--mtrl-sys-color-on-surface-variant)' }}
                          />
                        </span>
                      </InteractiveRow>
                    </Surface>
                    {gate.role !== 'resident' && (
                      <Button
                        variant="text"
                        size="s"
                        className="dk-tone-error"
                        style={{ alignSelf: 'center', flexShrink: 0 }}
                        onClick={() => {
                          void leave(gate);
                        }}
                      >
                        Leave
                      </Button>
                    )}
                  </Inline>
                );
              })}
            </Stack>
            {error && (
              <Alert severity="error" style={{ marginTop: 16 }}>
                {error}
              </Alert>
            )}
            {!session.isResidentOnly && (
              <>
                <Divider style={{ marginBlock: 24 }} />
                <AddGate session={session} onAdded={handleAdded} />
              </>
            )}
          </>
        )}
      </Surface>
    </Container>
  );
}
