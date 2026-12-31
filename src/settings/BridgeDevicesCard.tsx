/**
 * @module web/ui/settings/BridgeDevicesCard
 *
 * Admin System Settings section for viewing, claiming, activating, renaming, identifying, revoking, and forgetting
 * Serial Bridge devices owned by the current gate.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  GateEventGenContext,
  GateResourcesContext,
  useResourceState,
  type GateLoginWithHolds,
} from '../gate-data.ts';
import {
  Button,
  Checkbox,
  Divider,
  IconButton,
  LoadingIndicator,
  TextField,
  Tooltip,
} from 'material/react';
import type { BridgeDeviceInfo, GithubBridgeOtaLatest, GithubBridgeOtaVariant } from '../types.ts';
import { formatBoardVariant, formatClaimCode, formatKeySource } from '../lib/shared.ts';
import {
  bridgeAdminApi,
  errorText,
  getGithubLatestBridgeOta,
  importGithubBridgeOta,
  type GateApi,
} from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { Field } from '../panes/fields.tsx';
import { usePhone } from '../phone.ts';
import {
  executeBridgeAssign,
  reconcileBridgeAssignChoice,
  settleBridgeCheckJob,
  type BridgeAssignChoice,
  type LoginCheckWatch,
} from './gate-login.ts';
import type { Job } from '../types.ts';
import {
  Alert,
  Collapse,
  FieldRow,
  ICON_SVG,
  Inline,
  InteractiveRow,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { BridgeAdmin, type AdminTab } from './BridgeAdmin.tsx';
import { isNewerVersion } from './bridge-admin-helpers.ts';
import { BridgeLabelDialog } from './BridgeLabelDialog.tsx';
import { BridgeProvisionDialog } from './BridgeProvisionDialog.tsx';

interface BridgeRowProps {
  bridge: BridgeDeviceInfo;
  phone?: string;
  isServerAdmin?: boolean;
  jobRunning: boolean;
  pageDisabled: boolean;
  fieldDensity: 'default' | 'compact';
  isRenaming: boolean;
  renameValue: string;
  onRenameValueChange: (value: string) => void;
  onStartRename: () => void;
  onSaveRename: () => void;
  onCancelRename: () => void;
  busy: boolean;
  isUpdating: boolean;
  isManaging: boolean;
  managingInitialTab: AdminTab;
  onToggleManage: () => void;
  onCloseManage: () => void;
  ghVariant: GithubBridgeOtaVariant | null;
  ghVersion: string;
  hasUpdate: boolean;
  onOneClickUpdate: (variant: GithubBridgeOtaVariant, version: string) => void;
  onUseForGate: () => void;
  onOpenLabel: () => void;
  onIdentify: () => void;
  onRestart: () => void;
  onRevoke: () => void;
  onForget: () => void;
  onStatusSynced: (patch: { serialReady: boolean; firmware: string }) => void;
  onChanged: () => void;
}

function BridgeRow({
  bridge,
  phone,
  isServerAdmin,
  jobRunning,
  pageDisabled,
  fieldDensity,
  isRenaming,
  renameValue,
  onRenameValueChange,
  onStartRename,
  onSaveRename,
  onCancelRename,
  busy,
  isUpdating,
  isManaging,
  managingInitialTab,
  onToggleManage,
  onCloseManage,
  ghVariant,
  ghVersion,
  hasUpdate,
  onOneClickUpdate,
  onUseForGate,
  onOpenLabel,
  onIdentify,
  onRestart,
  onRevoke,
  onForget,
  onStatusSynced,
  onChanged,
}: BridgeRowProps) {
  const statusDotId = useId();
  const updateTipId = useId();
  const identifyTipId = useId();

  const isRevoked = bridge.state === 'revoked' || bridge.revokedAt !== null;
  const isActive = Boolean(bridge.active);
  const hasIdentifyLed = Boolean(bridge.features?.includes('identify_led'));
  const identifyDisabled = pageDisabled || busy || !bridge.online;
  const identifyTitle = !bridge.online ? 'Bridge is offline' : 'Blink the bridge identify LED';
  const canUseForSerialBridge = !isActive && !isRevoked;
  const forgetBlocked = isActive && !isRevoked;
  const forgetTitle = forgetBlocked
    ? 'Revoke or switch to another bridge before forgetting'
    : 'Remove this bridge registration';
  const restartDisabled = pageDisabled || busy || !bridge.online || isRevoked || jobRunning;
  const updateTitle = !bridge.online
    ? `Update available: v${ghVersion} (bridge offline)`
    : `Update available: v${ghVersion} — click to download & install`;

  const statusTone = isRevoked ? 'error' : isActive ? 'success' : 'neutral';
  const statusLabel = isRevoked ? 'Revoked' : isActive ? 'Active' : 'Standby';
  const noSerialDetected = bridge.online && bridge.serialReady === false;
  const statusDotColor = !bridge.online
    ? 'var(--mtrl-sys-color-outline)'
    : noSerialDetected
      ? 'var(--mtrl-sys-color-warning)'
      : 'var(--mtrl-sys-color-success)';
  const statusDotLabel = !bridge.online
    ? 'Offline'
    : noSerialDetected
      ? 'Online — no serial detected'
      : 'Online';

  const summaryContent = (
    <Stack as="span" gap={4} style={{ minWidth: 0, width: '100%' }}>
      <Inline as="span" gap={8} align="center" wrap>
        <span
          id={statusDotId}
          aria-label={statusDotLabel}
          style={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            flexShrink: 0,
            display: 'inline-block',
            backgroundColor: statusDotColor,
          }}
        />
        {!isRenaming && (
          <Typography as="span" variant="titleSmall" style={{ fontWeight: 600 }}>
            {bridge.name}
          </Typography>
        )}
        <StatusChip size="sm" tone={statusTone} label={statusLabel} />
        <StatusChip size="sm" tone="neutral" label={formatBoardVariant(bridge.boardVariant)} />
        <StatusChip
          size="sm"
          tone={bridge.keySource === 'ecdsa_efuse' ? 'primary' : 'neutral'}
          label={formatKeySource(bridge.keySource)}
        />
        {bridge.serialReady !== null && (
          <StatusChip
            size="sm"
            tone={bridge.serialReady ? 'success' : 'warning'}
            label={bridge.serialReady ? 'Serial ready' : 'Serial not ready'}
          />
        )}
      </Inline>
      <Typography
        as="span"
        variant="bodySmall"
        tone="muted"
        mono
        style={{ overflowWrap: 'anywhere' }}
      >
        {bridge.displayId || bridge.id}
        {bridge.firmware ? ` · Firmware: ${bridge.firmware}` : ''}
        {bridge.serialBaud !== null ? ` · ${bridge.serialBaud} baud` : ''}
      </Typography>
    </Stack>
  );

  return (
    <Surface
      level={2}
      radius="lg"
      pad={12}
      style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
    >
      <Stack gap={8}>
        <Inline gap={10} align="center" justify="space-between" wrap>
          {phone && !isRenaming ? (
            <InteractiveRow
              aria-expanded={isManaging}
              onClick={onToggleManage}
              style={{
                flex: '1 1 260px',
                minWidth: 0,
                textAlign: 'left',
                padding: '4px 6px',
                borderRadius: 8,
              }}
            >
              {summaryContent}
            </InteractiveRow>
          ) : (
            <Stack gap={6} style={{ flex: '1 1 260px', minWidth: 0 }}>
              {summaryContent}
              {isRenaming && (
                <Inline gap={8} align="center" wrap>
                  <div style={{ flex: '1 1 180px', minWidth: 0, maxWidth: 260 }}>
                    <TextField
                      variant="filled"
                      density={fieldDensity}
                      value={renameValue}
                      maxlength={64}
                      aria-label="Bridge name"
                      disabled={pageDisabled || busy}
                      onInput={(event) => onRenameValueChange(event.detail.value)}
                    />
                  </div>
                  <Button
                    size="s"
                    variant="filled"
                    disabled={pageDisabled || busy || !renameValue.trim()}
                    onClick={onSaveRename}
                  >
                    Save
                  </Button>
                  <Button
                    size="s"
                    variant="text"
                    disabled={pageDisabled || busy}
                    onClick={onCancelRename}
                  >
                    Cancel
                  </Button>
                </Inline>
              )}
            </Stack>
          )}
          <Tooltip for={statusDotId} text={statusDotLabel} position="top" />

          <Inline gap={8} align="center" wrap style={{ flexShrink: 0, maxWidth: '100%' }}>
            {phone && hasUpdate && ghVariant && (
              <>
                {isUpdating && <LoadingIndicator size={16} aria-label="Updating bridge firmware" />}
                <span id={updateTipId} style={{ display: 'inline-flex' }}>
                  <IconButton
                    size="s"
                    variant="standard"
                    icon={ICON_SVG.systemUpdateAlt}
                    aria-label={`Update available: v${ghVersion}`}
                    disabled={
                      pageDisabled ||
                      busy ||
                      isUpdating ||
                      !bridge.online ||
                      isRevoked ||
                      jobRunning
                    }
                    onClick={() => onOneClickUpdate(ghVariant, ghVersion)}
                  />
                </span>
                <Tooltip for={updateTipId} text={updateTitle} position="top" />
              </>
            )}
            {canUseForSerialBridge && (
              <Button
                size="s"
                variant="filled"
                disabled={pageDisabled || busy}
                onClick={onUseForGate}
              >
                Use for Serial Bridge
              </Button>
            )}
            {!isRenaming && (
              <Button
                size="s"
                variant="tonal"
                disabled={pageDisabled || busy}
                onClick={onStartRename}
              >
                Rename
              </Button>
            )}
            <Button size="s" variant="tonal" disabled={pageDisabled || busy} onClick={onOpenLabel}>
              Label
            </Button>
            {hasIdentifyLed && !isRevoked && (
              <>
                <span id={identifyTipId} style={{ display: 'inline-flex' }}>
                  <Button size="s" variant="tonal" disabled={identifyDisabled} onClick={onIdentify}>
                    Identify
                  </Button>
                </span>
                <Tooltip for={identifyTipId} text={identifyTitle} position="top" />
              </>
            )}
            <Button
              size="s"
              variant="tonal"
              className="dk-tone-error"
              disabled={restartDisabled}
              onClick={onRestart}
            >
              Restart
            </Button>
          </Inline>
        </Inline>
        {phone && (
          <Collapse open={isManaging} unmountOnExit>
            <BridgeAdmin
              phone={phone}
              bridge={bridge}
              isServerAdmin={isServerAdmin}
              jobRunning={jobRunning}
              initialTab={managingInitialTab}
              onClose={onCloseManage}
              onRevoke={onRevoke}
              onForget={onForget}
              actionBusy={busy}
              forgetBlocked={forgetBlocked}
              forgetTitle={forgetTitle}
              onStatusSynced={onStatusSynced}
              onChanged={onChanged}
            />
          </Collapse>
        )}
      </Stack>
    </Surface>
  );
}

interface BridgeDevicesCardProps {
  phone?: string;
  gapi?: GateApi;
  isServerAdmin?: boolean;
  bridgeHost?: string | null;
  jobRunning?: boolean;
  job?: Job | null;
  jobObs?: number;
  getJobObs?: () => number;
  onChanged?: () => void;
}

/**
 * Lists this gate's registered Serial Bridge devices (Active and Standby), providing 1-click Serial Bridge activation,
 * gate-scoped claim/register, inline rename, capability-gated identify, revoke, and forget (with step-up confirmation).
 *
 * @param props - Component props.
 * @param [props.phone] - Gate system phone number (digits or formatted).
 * @param [props.gapi] - Gate-scoped API fetch helper.
 * @param [props.onChanged] - Optional callback invoked after a bridge is activated, claimed, renamed, revoked, or forgotten.
 * @returns Rendered React element.
 */
export function BridgeDevicesCard({
  phone,
  gapi,
  isServerAdmin,
  bridgeHost,
  jobRunning = false,
  job = null,
  jobObs = 0,
  getJobObs,
  onChanged,
}: BridgeDevicesCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = isPhone ? 'default' : 'compact';
  const [bridges, setBridges] = useState<BridgeDeviceInfo[]>([]);
  const [bridgesLoading, setBridgesLoading] = useState(Boolean(gapi));
  const [bridgesError, setBridgesError] = useState('');
  const resources = useContext(GateResourcesContext);
  const loginResource = resources?.login ?? null;
  const loginState = useResourceState(loginResource);
  const gateLogin = loginState.data;
  const gateEventGen = useContext(GateEventGenContext);
  const lastGateEventGenRef = useRef(gateEventGen);
  const [bridgesFeedback, setBridgesFeedback] = useState<{
    severity: 'success' | 'error';
    text: string;
  } | null>(null);
  const [bridgeBusyId, setBridgeBusyId] = useState('');
  const [managingBridgeId, setManagingBridgeId] = useState('');
  const [managingInitialTab, setManagingInitialTab] = useState<AdminTab>('status');
  const [ghLatest, setGhLatest] = useState<GithubBridgeOtaLatest | null>(null);
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [labelBridge, setLabelBridge] = useState<BridgeDeviceInfo | null>(null);
  const [renamingBridgeId, setRenamingBridgeId] = useState('');
  const [renameBridgeValue, setRenameBridgeValue] = useState('');
  const [bridgeDeviceId, setBridgeDeviceId] = useState('');
  const [bridgeName, setBridgeName] = useState('');
  const [bridgeClaimCode, setBridgeClaimCode] = useState('');
  const [assignChoice, setAssignChoice] = useState<BridgeAssignChoice | null>(null);
  const [assignExpiredMsg, setAssignExpiredMsg] = useState('');
  const [claimingBridge, setClaimingBridge] = useState(false);
  const [bridgeCheckWatch, setBridgeCheckWatch] = useState<{
    watch: LoginCheckWatch;
    bridgeName: string;
  } | null>(null);
  const [dialog, confirm] = useConfirm();
  const bridgesReqId = useRef(0);
  const [updatingBridgeId, setUpdatingBridgeId] = useState('');
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadBridges = useCallback(async () => {
    const id = ++bridgesReqId.current;
    if (!gapi) {
      setBridges([]);
      setBridgesLoading(false);
      setBridgesError('');
      return;
    }
    setBridgesLoading(true);
    setBridgesError('');
    try {
      const reply = await gapi<{ bridges?: BridgeDeviceInfo[] }>('GET', '/bridges');
      if (bridgesReqId.current === id) setBridges(reply.bridges || []);
    } catch (err) {
      if (bridgesReqId.current === id)
        setBridgesError(`Could not load bridge devices: ${errorText(err)}`);
    } finally {
      if (bridgesReqId.current === id) setBridgesLoading(false);
    }
  }, [gapi]);

  const loadGateLogin = useCallback(async () => {
    if (!loginResource) return;
    await loginResource.load();
  }, [loginResource]);

  useEffect(() => {
    setAssignChoice(null);
    setAssignExpiredMsg('');
    void loadBridges();
    void loadGateLogin();
    return () => {
      bridgesReqId.current += 1;
    };
  }, [loadBridges, loadGateLogin]);

  useEffect(() => {
    if (lastGateEventGenRef.current === gateEventGen) return;
    lastGateEventGenRef.current = gateEventGen;
    void Promise.all([loadBridges(), loadGateLogin()]);
  }, [gateEventGen, loadBridges, loadGateLogin]);

  useEffect(() => {
    let cancelled = false;
    void getGithubLatestBridgeOta(false)
      .then((reply) => {
        if (!cancelled) setGhLatest(reply);
      })
      .catch(() => {
        // Silently ignore GitHub release check errors on mount.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ghVariants = useMemo(() => {
    if (!ghLatest?.variants) return [];
    if (Array.isArray(ghLatest.variants)) return ghLatest.variants;
    if (typeof ghLatest.variants === 'object') {
      return Object.values(ghLatest.variants as Record<string, GithubBridgeOtaVariant>);
    }
    return [];
  }, [ghLatest]);

  useEffect(() => {
    if (!gateLogin) return;
    const autoAssign = gateLogin.connType === 'serial_bridge' && !gateLogin.bridge?.id;
    const { choice, expired } = reconcileBridgeAssignChoice(
      assignChoice,
      loginState.revision,
      autoAssign,
      claimingBridge,
    );
    if (choice !== assignChoice) setAssignChoice(choice);
    if (expired) {
      setAssignExpiredMsg(
        'The gate connection changed. Re-select Switch gate to Serial Bridge if you still want to assign.',
      );
    }
  }, [assignChoice, claimingBridge, gateLogin, loginState.revision]);

  const jobRef = useRef<Job | null>(job);
  jobRef.current = job;
  useEffect(() => {
    if (!bridgeCheckWatch) return;
    const outcome = settleBridgeCheckJob(
      bridgeCheckWatch.watch,
      job,
      jobObs,
      bridgeCheckWatch.bridgeName,
    );
    if (outcome.checkWatch === bridgeCheckWatch.watch) return;
    setBridgeCheckWatch(
      outcome.checkWatch
        ? { watch: outcome.checkWatch, bridgeName: bridgeCheckWatch.bridgeName }
        : null,
    );
    if (outcome.status === 'done') {
      setBridgesFeedback({ severity: 'success', text: outcome.message });
      void Promise.all([loadBridges(), loadGateLogin()]);
      onChanged?.();
    } else if (outcome.status === 'failed' || outcome.status === 'unknown') {
      setBridgesFeedback({ severity: 'error', text: outcome.message });
      void loadGateLogin();
    }
  }, [bridgeCheckWatch, job, jobObs, loadBridges, loadGateLogin, onChanged]);

  if (!gapi) return null;

  const claimBridge = async (event: FormEvent) => {
    event.preventDefault();
    const shouldAssign = assignChoice?.assign === true;
    const expectedRevision = assignChoice?.basedOn ?? loginState.revision;
    if (shouldAssign && !loginResource) return;
    setClaimingBridge(true);
    setBridgesFeedback(null);
    setBridgesError('');
    try {
      const baseBody = {
        deviceId: bridgeDeviceId.trim(),
        name: bridgeName.trim(),
        claimCode: bridgeClaimCode.trim(),
      };
      if (shouldAssign && loginResource) {
        const outcome = await executeBridgeAssign({
          loginResource,
          expectedRevision,
          currentJob: jobRef.current,
          jobObs,
          getCurrentJob: () => jobRef.current,
          getCurrentJobObs: getJobObs,
          request: {
            kind: 'claim',
            ...baseBody,
            postClaim: (body: Record<string, unknown>) =>
              gapi<{
                bridge: BridgeDeviceInfo;
                login?: GateLoginWithHolds;
                checking?: boolean;
                jobId?: string;
                revision?: string;
              }>('POST', '/bridges', body),
          },
        });
        setBridgeDeviceId('');
        setBridgeName('');
        setBridgeClaimCode('');
        setAssignChoice(null);
        setAssignExpiredMsg('');
        if (outcome.checkWatch) {
          setBridgeCheckWatch({
            watch: outcome.checkWatch,
            bridgeName: outcome.bridge?.name ?? baseBody.name,
          });
        }
        if (outcome.status === 'done') {
          await Promise.all([loadBridges(), loadGateLogin()]);
          setBridgesFeedback({ severity: 'success', text: outcome.message });
          onChanged?.();
        } else if (outcome.status === 'checking') {
          setBridgesFeedback({ severity: 'success', text: outcome.message });
        } else {
          await loadGateLogin();
          setBridgesFeedback({ severity: 'error', text: outcome.message });
        }
      } else {
        const res = await gapi<{ bridge: BridgeDeviceInfo }>('POST', '/bridges', baseBody);
        setBridgeDeviceId('');
        setBridgeName('');
        setBridgeClaimCode('');
        setAssignChoice(null);
        setAssignExpiredMsg('');
        await loadBridges();
        setBridgesFeedback({
          severity: 'success',
          text: `Registered bridge "${res.bridge.name}".`,
        });
        onChanged?.();
      }
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setClaimingBridge(false);
    }
  };

  const switchToBridgeForGate = async (bridge: BridgeDeviceInfo) => {
    if (!loginResource) return;
    // Capture the rendered revision shown when the user chose, before any confirm dialog.
    const expectedRevision = loginState.revision;
    if (gateLogin?.connType !== 'serial_bridge') {
      const gateLabel = phone ? `gate ${phone}` : 'this gate';
      const ok = await confirm({
        title: `Use "${bridge.name}" for Serial Bridge?`,
        action: 'Switch & Use',
        body: `This will switch ${gateLabel}'s connection type to Serial Bridge and select "${bridge.name}" (${bridge.displayId || bridge.id}).`,
      });
      if (!ok) return;
    }
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      const outcome = await executeBridgeAssign({
        loginResource,
        expectedRevision,
        currentJob: jobRef.current,
        jobObs,
        getCurrentJob: () => jobRef.current,
        getCurrentJobObs: getJobObs,
        request: { kind: 'use', bridgeId: bridge.id, bridgeName: bridge.name },
      });
      setAssignChoice(null);
      setAssignExpiredMsg('');
      if (outcome.checkWatch) {
        setBridgeCheckWatch({ watch: outcome.checkWatch, bridgeName: bridge.name });
      }
      if (outcome.status === 'done') {
        await Promise.all([loadBridges(), loadGateLogin()]);
        setBridgesFeedback({ severity: 'success', text: outcome.message });
        onChanged?.();
      } else if (outcome.status === 'checking') {
        setBridgesFeedback({ severity: 'success', text: outcome.message });
      } else {
        await loadGateLogin();
        setBridgesFeedback({ severity: 'error', text: outcome.message });
      }
    } catch (err) {
      setBridgesFeedback({
        severity: 'error',
        text: `Could not switch Serial Bridge: ${errorText(err)}`,
      });
    } finally {
      setBridgeBusyId('');
    }
  };

  const startRenameBridge = (bridge: BridgeDeviceInfo) => {
    setRenamingBridgeId(bridge.id);
    setRenameBridgeValue(bridge.name);
    setBridgesFeedback(null);
  };

  const saveRenameBridge = async (bridge: BridgeDeviceInfo) => {
    const nextName = renameBridgeValue.trim();
    if (!nextName) return;
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      const reply = await gapi<{ bridge: BridgeDeviceInfo }>(
        'PUT',
        `/bridges/${encodeURIComponent(bridge.id)}`,
        {
          name: nextName,
        },
      );
      setBridges((prev) => prev.map((b) => (b.id === bridge.id ? reply.bridge : b)));
      setRenamingBridgeId('');
      setRenameBridgeValue('');
      onChanged?.();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not rename bridge: ${errorText(err)}` });
    } finally {
      setBridgeBusyId('');
    }
  };

  const identifyBridge = async (bridge: BridgeDeviceInfo) => {
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      await gapi('POST', `/bridges/${encodeURIComponent(bridge.id)}/identify`, {});
      setBridgesFeedback({
        severity: 'success',
        text: `Identify signal sent to "${bridge.name}".`,
      });
    } catch (err) {
      setBridgesFeedback({
        severity: 'error',
        text: `Could not identify bridge: ${errorText(err)}`,
      });
    } finally {
      setBridgeBusyId('');
    }
  };

  const oneClickUpdateBridge = async (
    bridge: BridgeDeviceInfo,
    ghVariant: GithubBridgeOtaVariant,
    ghVersion: string,
  ) => {
    if (!phone || !ghLatest || !bridge.boardVariant) return;
    if (
      !(await confirm({
        title: `Update "${bridge.name}" to v${ghVersion}?`,
        action: 'Update now',
        color: 'blue',
        body: `This will pull firmware v${ghVersion} (${formatBoardVariant(bridge.boardVariant)}) from GitHub if needed, flash it to "${bridge.name}", and reboot the bridge automatically.`,
      }))
    )
      return;
    setUpdatingBridgeId(bridge.id);
    setBridgesFeedback(null);
    try {
      let releaseId = ghVariant.alreadyImported ? ghVariant.releaseId : null;
      if (!releaseId) {
        const imported = await importGithubBridgeOta({
          tag: ghLatest.tag,
          boardVariant: bridge.boardVariant,
        });
        const target =
          imported.imported.find((r) => r.boardVariant === bridge.boardVariant) ??
          imported.skipped.find((r) => r.boardVariant === bridge.boardVariant) ??
          imported.imported[0] ??
          imported.skipped[0] ??
          null;
        releaseId = target?.id ?? null;
      }
      if (!releaseId) {
        throw new Error(`Could not resolve release ID for v${ghVersion} (${bridge.boardVariant}).`);
      }
      await bridgeAdminApi(phone, bridge.id).startOta(releaseId);
      setManagingInitialTab('ota');
      setManagingBridgeId(bridge.id);
      setBridgesFeedback({
        severity: 'success',
        text: `Started firmware update to v${ghVersion} on "${bridge.name}".`,
      });
      void getGithubLatestBridgeOta(true)
        .then((latest) => {
          if (mountedRef.current) setGhLatest(latest);
        })
        .catch(() => {});
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not update bridge: ${errorText(err)}` });
    } finally {
      if (mountedRef.current) setUpdatingBridgeId('');
    }
  };

  const restartBridge = async (bridge: BridgeDeviceInfo) => {
    if (
      !(await confirm({
        title: `Restart "${bridge.name}"?`,
        action: 'Restart',
        color: 'red',
        body: 'The bridge will disconnect for a few seconds and reconnect automatically.',
      }))
    )
      return;
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      await gapi('POST', `/bridges/${encodeURIComponent(bridge.id)}/restart`, {});
      setBridgesFeedback({
        severity: 'success',
        text: `Restart requested for "${bridge.name}". Waiting for reconnect…`,
      });
      await loadBridges();
    } catch (err) {
      setBridgesFeedback({
        severity: 'error',
        text: `Could not restart bridge: ${errorText(err)}`,
      });
    } finally {
      setBridgeBusyId('');
    }
  };

  const revokeBridge = async (bridge: BridgeDeviceInfo) => {
    if (
      !(await confirm({
        title: `Revoke "${bridge.name}"?`,
        action: 'Revoke',
        color: 'red',
        body: 'Revoking immediately disconnects this bridge, stops any running job, and prevents it from reconnecting until it is forgotten and re-claimed.',
      }))
    )
      return;
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      await gapi('POST', `/bridges/${encodeURIComponent(bridge.id)}/revoke`, { confirm: true });
      await Promise.all([loadBridges(), loadGateLogin()]);
      setBridgesFeedback({ severity: 'success', text: `Revoked bridge "${bridge.name}".` });
      onChanged?.();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not revoke bridge: ${errorText(err)}` });
    } finally {
      setBridgeBusyId('');
    }
  };

  const forgetBridge = async (bridge: BridgeDeviceInfo) => {
    if (
      !(await confirm({
        title: `Forget "${bridge.name}"?`,
        action: 'Forget',
        color: 'red',
        body: 'This removes the bridge registration from this gate and disconnects it. You can claim it again later with a new claim code.',
      }))
    )
      return;
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      await gapi('DELETE', `/bridges/${encodeURIComponent(bridge.id)}`);
      await Promise.all([loadBridges(), loadGateLogin()]);
      setBridgesFeedback({ severity: 'success', text: `Forgot bridge "${bridge.name}".` });
      onChanged?.();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not forget bridge: ${errorText(err)}` });
    } finally {
      setBridgeBusyId('');
    }
  };

  return (
    <Stack gap={16}>
      {dialog}
      <BridgeProvisionDialog
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        gatePhone={phone}
        gapi={gapi}
        bridgeHost={bridgeHost}
        job={job}
        jobObs={jobObs}
        getJobObs={getJobObs}
        onClaimed={(created, assigned) => {
          void Promise.all([loadBridges(), loadGateLogin()]);
          setBridgesFeedback({
            severity: 'success',
            text: assigned
              ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
              : `Registered bridge "${created.name}".`,
          });
          onChanged?.();
        }}
      />
      <BridgeLabelDialog
        bridge={labelBridge}
        gatePhone={phone}
        onClose={() => setLabelBridge(null)}
      />
      <Typography variant="bodyMedium" tone="muted">
        Point a new bridge at this server via its local setup page, USB-C Web Serial, Bluetooth, or
        console (bridges built with a default server host dial out immediately on PoE Ethernet),
        then register it to this gate with its 8-character claim code.
      </Typography>
      {bridgesError && (
        <Alert severity="error" role="alert">
          {bridgesError}
        </Alert>
      )}
      {bridgesFeedback && (
        <Alert
          severity={bridgesFeedback.severity}
          role={bridgesFeedback.severity === 'error' ? 'alert' : 'status'}
        >
          {bridgesFeedback.text}
        </Alert>
      )}
      {bridgesLoading ? (
        <Inline gap={8} align="center">
          <LoadingIndicator size={16} aria-label="Loading bridge devices" />
          <Typography as="span" variant="bodyMedium" tone="muted">
            Loading bridge devices…
          </Typography>
        </Inline>
      ) : bridges.length === 0 ? (
        <Typography variant="bodyMedium" tone="muted">
          No bridges registered for this gate.
        </Typography>
      ) : (
        <Stack gap={10}>
          {bridges.map((bridge) => {
            const ghVariant =
              ghVariants.find((v) => v.boardVariant === bridge.boardVariant) ?? null;
            const ghVersion = (ghVariant?.version ?? ghLatest?.version ?? '').replace(/^v/i, '');
            const hasUpdate = Boolean(
              ghLatest && ghVariant && ghVersion && isNewerVersion(ghVersion, bridge.firmware),
            );
            const isRenaming = renamingBridgeId === bridge.id;
            return (
              <BridgeRow
                key={bridge.id}
                bridge={bridge}
                phone={phone}
                isServerAdmin={isServerAdmin}
                jobRunning={jobRunning}
                pageDisabled={pageDisabled}
                fieldDensity={fieldDensity}
                isRenaming={isRenaming}
                renameValue={renameBridgeValue}
                onRenameValueChange={setRenameBridgeValue}
                onStartRename={() => startRenameBridge(bridge)}
                onSaveRename={() => {
                  void saveRenameBridge(bridge);
                }}
                onCancelRename={() => setRenamingBridgeId('')}
                busy={bridgeBusyId === bridge.id}
                isUpdating={updatingBridgeId === bridge.id}
                isManaging={managingBridgeId === bridge.id}
                managingInitialTab={managingInitialTab}
                onToggleManage={() => {
                  if (!phone || isRenaming) return;
                  setManagingInitialTab('status');
                  setManagingBridgeId((curr) => (curr === bridge.id ? '' : bridge.id));
                }}
                onCloseManage={() => setManagingBridgeId('')}
                ghVariant={ghVariant}
                ghVersion={ghVersion}
                hasUpdate={hasUpdate}
                onOneClickUpdate={(variant, version) => {
                  void oneClickUpdateBridge(bridge, variant, version);
                }}
                onUseForGate={() => {
                  void switchToBridgeForGate(bridge);
                }}
                onOpenLabel={() => setLabelBridge(bridge)}
                onIdentify={() => {
                  void identifyBridge(bridge);
                }}
                onRestart={() => {
                  void restartBridge(bridge);
                }}
                onRevoke={() => {
                  void revokeBridge(bridge);
                }}
                onForget={() => {
                  void forgetBridge(bridge);
                }}
                onStatusSynced={(patch) => {
                  setBridges((prev) =>
                    prev.map((b) =>
                      b.id === bridge.id
                        ? {
                            ...b,
                            serialReady: patch.serialReady,
                            firmware: patch.firmware || b.firmware,
                          }
                        : b,
                    ),
                  );
                }}
                onChanged={() => {
                  void loadBridges();
                  onChanged?.();
                }}
              />
            );
          })}
        </Stack>
      )}
      <Divider />
      <form onSubmit={claimBridge} autoComplete="off">
        <Stack gap={12}>
          <Typography as="h3" variant="titleSmall">
            Register a bridge
          </Typography>
          <Inline gap={12} align="flex-end" wrap>
            <div style={{ flex: isPhone ? '1 1 100%' : '0 1 190px', minWidth: 0 }}>
              <Field label="Device ID (16 hex)">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={bridgeDeviceId}
                  required
                  placeholder="0123456789ABCDEF"
                  maxlength={24}
                  disabled={pageDisabled}
                  aria-label="Bridge device ID"
                  onInput={(event) => setBridgeDeviceId(event.detail.value)}
                />
              </Field>
            </div>
            <div style={{ flex: isPhone ? '1 1 100%' : '0 1 190px', minWidth: 0 }}>
              <Field label="Name">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={bridgeName}
                  required
                  placeholder="Main Gate Bridge"
                  maxlength={64}
                  disabled={pageDisabled}
                  aria-label="Bridge name"
                  onInput={(event) => setBridgeName(event.detail.value)}
                />
              </Field>
            </div>
            <div style={{ flex: isPhone ? '1 1 100%' : '0 1 150px', minWidth: 0 }}>
              <Field label="Claim code">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={bridgeClaimCode}
                  required
                  placeholder="XXXX-XXXX"
                  maxlength={9}
                  disabled={pageDisabled}
                  aria-label="Bridge claim code"
                  onInput={(event) => setBridgeClaimCode(formatClaimCode(event.detail.value))}
                />
              </Field>
            </div>
            <Button
              type="submit"
              variant="filled"
              loading={claimingBridge}
              disabled={pageDisabled || claimingBridge}
            >
              Register bridge
            </Button>
          </Inline>
          <FieldRow
            disabled={pageDisabled}
            control={
              <Checkbox
                checked={assignChoice?.assign === true}
                disabled={pageDisabled}
                onChange={(event) => {
                  setAssignExpiredMsg('');
                  setAssignChoice({
                    assign: event.detail.checked,
                    basedOn: loginState.revision,
                    userSet: true,
                  });
                }}
              />
            }
            label="Switch gate to Serial Bridge after registering"
          />
          {assignExpiredMsg && (
            <Typography variant="bodySmall" tone="muted">
              {assignExpiredMsg}
            </Typography>
          )}
        </Stack>
      </form>
      <Inline justify="flex-end" style={{ paddingTop: 4 }}>
        <Button
          variant="filled"
          size="s"
          icon={ICON_SVG.add}
          disabled={pageDisabled}
          onClick={() => setProvisionOpen(true)}
        >
          Setup Bridge
        </Button>
      </Inline>
    </Stack>
  );
}
