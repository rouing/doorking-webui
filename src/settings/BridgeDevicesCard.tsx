/**
 * @module web/ui/settings/BridgeDevicesCard
 *
 * Admin System Settings section for viewing, claiming, activating, renaming, identifying, revoking, and forgetting
 * Serial Bridge devices owned by the current gate.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Collapse, Divider, FormControlLabel, IconButton, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';
import type { BridgeDeviceInfo, GateLogin, GithubBridgeOtaLatest, GithubBridgeOtaVariant } from '../types.ts';
import { formatBoardVariant, formatClaimCode, formatKeySource } from '../lib/shared.ts';
import { bridgeAdminApi, errorText, getGithubLatestBridgeOta, importGithubBridgeOta, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { Field } from '../panes/fields.tsx';
import { BridgeAdmin, type AdminTab } from './BridgeAdmin.tsx';
import { isNewerVersion } from './bridge-admin-helpers.ts';
import { BridgeLabelDialog } from './BridgeLabelDialog.tsx';
import { BridgeProvisionDialog } from './BridgeProvisionDialog.tsx';

interface BridgeDevicesCardProps {
  phone?: string;
  gapi?: GateApi;
  bridgeUrl?: string | null;
  jobRunning?: boolean;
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
export function BridgeDevicesCard({ phone, gapi, bridgeUrl, jobRunning = false, onChanged }: BridgeDevicesCardProps) {
  const [bridges, setBridges] = useState<BridgeDeviceInfo[]>([]);
  const [bridgesLoading, setBridgesLoading] = useState(Boolean(gapi));
  const [bridgesError, setBridgesError] = useState('');
  const [gateLogin, setGateLogin] = useState<GateLogin | null>(null);
  const [bridgesFeedback, setBridgesFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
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
  const [assignAfterRegister, setAssignAfterRegister] = useState(false);
  const [assignTouched, setAssignTouched] = useState(false);
  const [claimingBridge, setClaimingBridge] = useState(false);
  const [dialog, confirm] = useConfirm();
  const bridgesReqId = useRef(0);
  const gateReqId = useRef(0);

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
      if (bridgesReqId.current === id) setBridgesError(`Could not load bridge devices: ${errorText(err)}`);
    } finally {
      if (bridgesReqId.current === id) setBridgesLoading(false);
    }
  }, [gapi]);

  const loadGateLogin = useCallback(async () => {
    const id = ++gateReqId.current;
    if (!gapi) {
      setGateLogin(null);
      return;
    }
    try {
      const login = await gapi<GateLogin>('GET', '/login');
      if (gateReqId.current === id) setGateLogin(login);
    } catch {
      if (gateReqId.current === id) setGateLogin(null);
    }
  }, [gapi]);

  useEffect(() => {
    setAssignTouched(false);
    void loadBridges();
    void loadGateLogin();
    return () => {
      bridgesReqId.current++;
      gateReqId.current++;
    };
  }, [loadBridges, loadGateLogin]);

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
    if (!assignTouched && gateLogin) {
      setAssignAfterRegister(gateLogin.connType === 'serial_bridge' && !bridges.some((b) => b.active));
    }
  }, [assignTouched, bridges, gateLogin]);

  if (!gapi) return null;

  const claimBridge = async (event: FormEvent) => {
    event.preventDefault();
    setClaimingBridge(true);
    setBridgesFeedback(null);
    setBridgesError('');
    try {
      const reply = await gapi<{ bridge: BridgeDeviceInfo }>('POST', '/bridges', {
        deviceId: bridgeDeviceId.trim(),
        name: bridgeName.trim(),
        claimCode: bridgeClaimCode.trim(),
        ...(assignAfterRegister && { assign: true }),
      });
      const created = reply.bridge;
      setBridgeDeviceId('');
      setBridgeName('');
      setBridgeClaimCode('');
      setAssignTouched(false);
      await Promise.all([loadBridges(), loadGateLogin()]);
      setBridgesFeedback({
        severity: 'success',
        text: assignAfterRegister
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onChanged?.();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setClaimingBridge(false);
    }
  };

  const useBridgeForGate = async (bridge: BridgeDeviceInfo) => {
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
      await gapi('PUT', '/login', { connType: 'serial_bridge', bridgeDevice: bridge.id });
      setAssignTouched(false);
      await Promise.all([loadBridges(), loadGateLogin()]);
      setBridgesFeedback({ severity: 'success', text: `Switched Serial Bridge to "${bridge.name}".` });
      onChanged?.();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not switch Serial Bridge: ${errorText(err)}` });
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
      const reply = await gapi<{ bridge: BridgeDeviceInfo }>('PUT', `/bridges/${encodeURIComponent(bridge.id)}`, {
        name: nextName,
      });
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
      setBridgesFeedback({ severity: 'success', text: `Identify signal sent to "${bridge.name}".` });
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not identify bridge: ${errorText(err)}` });
    } finally {
      setBridgeBusyId('');
    }
  };

  const [updatingBridgeId, setUpdatingBridgeId] = useState('');
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const oneClickUpdateBridge = async (
    bridge: BridgeDeviceInfo,
    ghVariant: GithubBridgeOtaVariant,
    ghVersion: string,
  ) => {
    if (!phone || !ghLatest || !bridge.boardVariant) return;
    if (!await confirm({
      title: `Update "${bridge.name}" to v${ghVersion}?`,
      action: 'Update now',
      color: 'blue',
      body: `This will pull firmware v${ghVersion} (${formatBoardVariant(bridge.boardVariant)}) from GitHub if needed, flash it to "${bridge.name}", and reboot the bridge automatically.`,
    })) return;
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
          imported.imported.find((r) => r.boardVariant === bridge.boardVariant)
          ?? imported.skipped.find((r) => r.boardVariant === bridge.boardVariant)
          ?? imported.imported[0]
          ?? imported.skipped[0]
          ?? null;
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
      void getGithubLatestBridgeOta(true).then((latest) => {
        if (mountedRef.current) setGhLatest(latest);
      }).catch(() => {});
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not update bridge: ${errorText(err)}` });
    } finally {
      if (mountedRef.current) setUpdatingBridgeId('');
    }
  };

  const restartBridge = async (bridge: BridgeDeviceInfo) => {
    if (!await confirm({
      title: `Restart "${bridge.name}"?`,
      action: 'Restart',
      color: 'red',
      body: 'The bridge will disconnect for a few seconds and reconnect automatically.',
    })) return;
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      await gapi('POST', `/bridges/${encodeURIComponent(bridge.id)}/restart`, {});
      setBridgesFeedback({ severity: 'success', text: `Restart requested for "${bridge.name}". Waiting for reconnect…` });
      await loadBridges();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not restart bridge: ${errorText(err)}` });
    } finally {
      setBridgeBusyId('');
    }
  };

  const revokeBridge = async (bridge: BridgeDeviceInfo) => {
    if (!await confirm({
      title: `Revoke "${bridge.name}"?`,
      action: 'Revoke',
      color: 'red',
      body: 'Revoking immediately disconnects this bridge, stops any running job, and prevents it from reconnecting until it is forgotten and re-claimed.',
    })) return;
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
    if (!await confirm({
      title: `Forget "${bridge.name}"?`,
      action: 'Forget',
      color: 'red',
      body: 'This removes the bridge registration from this gate and disconnects it. You can claim it again later with a new claim code.',
    })) return;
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
    <Stack spacing={2}>
      {dialog}
      <BridgeProvisionDialog
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        gatePhone={phone}
        gapi={gapi}
        bridgeUrl={bridgeUrl}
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
      <Typography variant="body2" color="text.secondary">
        Point a new bridge at this server via its local setup page, USB-C Web Serial, Bluetooth, or console (bridges built with a default server URL dial out immediately on PoE Ethernet), then register it to this gate with its 8-character claim code.
      </Typography>
      {bridgesError && <Alert severity="error" role="alert">{bridgesError}</Alert>}
      {bridgesFeedback && (
        <Alert severity={bridgesFeedback.severity} role={bridgesFeedback.severity === 'error' ? 'alert' : undefined}>
          {bridgesFeedback.text}
        </Alert>
      )}
      {bridgesLoading ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <CircularProgress size={16} />
          <Typography variant="body2" color="text.secondary">Loading bridge devices…</Typography>
        </Stack>
      ) : bridges.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No bridges registered for this gate.</Typography>
      ) : (
        <Stack spacing={1.25}>
          {bridges.map((bridge) => {
            const isRenaming = renamingBridgeId === bridge.id;
            const busy = bridgeBusyId === bridge.id;
            const isRevoked = bridge.state === 'revoked' || bridge.revokedAt !== null;
            const isActive = Boolean(bridge.active);
            const hasIdentifyLed = Boolean(bridge.features?.includes('identify_led'));
            const identifyDisabled = busy || !bridge.online;
            const identifyTitle = !bridge.online
              ? 'Bridge is offline'
              : 'Blink the bridge identify LED';
            const canUseForSerialBridge = !isActive && !isRevoked;
            const forgetBlocked = isActive && !isRevoked;
            const forgetTitle = forgetBlocked
              ? 'Revoke or switch to another bridge before forgetting'
              : 'Remove this bridge registration';
            const ghVariant = ghVariants.find((v) => v.boardVariant === bridge.boardVariant) ?? null;
            const ghVersion = (ghVariant?.version ?? ghLatest?.version ?? '').replace(/^v/i, '');
            const hasUpdate = Boolean(
              ghLatest && ghVariant && ghVersion && isNewerVersion(ghVersion, bridge.firmware),
            );
            const isManaging = managingBridgeId === bridge.id;
            const toggleManage = () => {
              if (!phone || isRenaming) return;
              setManagingInitialTab('status');
              setManagingBridgeId((curr) => (curr === bridge.id ? '' : bridge.id));
            };
            const restartDisabled = busy || !bridge.online || isRevoked || jobRunning;
            return (
              <Paper
                key={bridge.id}
                elevation={0}
                sx={{
                  p: 1.5,
                  borderRadius: 2,
                  bgcolor: 'var(--md-stack-1)',
                  minWidth: 0,
                  maxWidth: '100%',
                  overflow: 'hidden',
                }}
              >
                <Stack spacing={1}>
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1.25}
                    role={phone ? 'button' : undefined}
                    tabIndex={phone ? 0 : undefined}
                    aria-expanded={phone ? isManaging : undefined}
                    onClick={toggleManage}
                    onKeyDown={(e) => {
                      if (!phone || isRenaming) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleManage();
                      }
                    }}
                    sx={{
                      alignItems: { sm: 'center' },
                      justifyContent: 'space-between',
                      cursor: phone && !isRenaming ? 'pointer' : 'default',
                      borderRadius: 1,
                      p: 0.5,
                      m: -0.5,
                      transition: 'background-color 120ms ease',
                      '&:hover': phone && !isRenaming ? { bgcolor: 'var(--md-stack-1-hover)' } : undefined,
                    }}
                  >
                    <Stack spacing={0.5} sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        <Tooltip title={bridge.online ? 'Online' : 'Offline'}>
                          <Box
                            component="span"
                            aria-label={bridge.online ? 'Online' : 'Offline'}
                            sx={{
                              width: 10,
                              height: 10,
                              borderRadius: '50%',
                              flexShrink: 0,
                              bgcolor: bridge.online ? 'success.main' : 'text.disabled',
                            }}
                          />
                        </Tooltip>
                        {isRenaming ? (
                          <Stack
                            direction="row"
                            spacing={1}
                            useFlexGap
                            onClick={(e) => e.stopPropagation()}
                            sx={{ alignItems: 'center', flexWrap: 'wrap', width: { xs: '100%', sm: 'auto' } }}
                          >
                            <TextField
                              size="small"
                              value={renameBridgeValue}
                              onChange={(event) => setRenameBridgeValue(event.target.value)}
                              sx={{ width: { xs: '100%', sm: 'auto' } }}
                              slotProps={{ htmlInput: { maxLength: 64, 'aria-label': 'Bridge name' } }}
                            />
                            <Button size="small" variant="contained" disabled={busy || !renameBridgeValue.trim()} onClick={() => { void saveRenameBridge(bridge); }}>
                              Save
                            </Button>
                            <Button size="small" variant="text" disabled={busy} onClick={() => setRenamingBridgeId('')}>
                              Cancel
                            </Button>
                          </Stack>
                        ) : (
                          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{bridge.name}</Typography>
                        )}
                        {isRevoked ? (
                          <Chip size="small" color="error" label="Revoked" />
                        ) : isActive ? (
                          <Chip size="small" color="success" label="Active" />
                        ) : (
                          <Chip size="small" variant="outlined" label="Standby" />
                        )}
                        <Chip size="small" variant="outlined" label={formatBoardVariant(bridge.boardVariant)} />
                        <Chip
                          size="small"
                          variant="outlined"
                          color={bridge.keySource === 'ecdsa_efuse' ? 'primary' : 'default'}
                          label={formatKeySource(bridge.keySource)}
                        />
                        {bridge.serialReady !== null && (
                          <Chip
                            size="small"
                            variant="outlined"
                            color={bridge.serialReady ? 'success' : 'warning'}
                            label={bridge.serialReady ? 'Serial ready' : 'Serial not ready'}
                          />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                        {bridge.displayId || bridge.id}
                        {bridge.firmware ? ` · Firmware: ${bridge.firmware}` : ''}
                        {bridge.serialBaud !== null ? ` · ${bridge.serialBaud} baud` : ''}
                      </Typography>
                    </Stack>
                    <Stack
                      direction="row"
                      spacing={1}
                      useFlexGap
                      onClick={(e) => e.stopPropagation()}
                      sx={{ flexShrink: 0, flexWrap: 'wrap', alignItems: 'center', maxWidth: '100%' }}
                    >
                      {phone && hasUpdate && ghVariant && (
                        <Tooltip title={
                          !bridge.online
                            ? `Update available: v${ghVersion} (bridge offline)`
                            : `Update available: v${ghVersion} — click to download & install`
                        }>
                          <span>
                            <IconButton
                              size="small"
                              color="primary"
                              aria-label={`Update available: v${ghVersion}`}
                              disabled={busy || updatingBridgeId === bridge.id || !bridge.online || isRevoked || jobRunning}
                              onClick={() => {
                                void oneClickUpdateBridge(bridge, ghVariant, ghVersion);
                              }}
                            >
                              {updatingBridgeId === bridge.id
                                ? <CircularProgress size={16} />
                                : <SystemUpdateAltIcon fontSize="small" />}
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                      {canUseForSerialBridge && (
                        <Button
                          size="small"
                          variant="contained"
                          disabled={busy}
                          onClick={() => { void useBridgeForGate(bridge); }}
                        >
                          Use for Serial Bridge
                        </Button>
                      )}
                      {!isRenaming && (
                        <Button size="small" variant="outlined" disabled={busy} onClick={() => startRenameBridge(bridge)}>
                          Rename
                        </Button>
                      )}
                      <Button size="small" variant="outlined" disabled={busy} onClick={() => setLabelBridge(bridge)}>
                        Label
                      </Button>
                      {hasIdentifyLed && !isRevoked && (
                        <Tooltip title={identifyTitle}>
                          <span>
                            <Button
                              size="small"
                              variant="outlined"
                              disabled={identifyDisabled}
                              onClick={() => { void identifyBridge(bridge); }}
                            >
                              Identify
                            </Button>
                          </span>
                        </Tooltip>
                      )}
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        disabled={restartDisabled}
                        onClick={() => { void restartBridge(bridge); }}
                      >
                        Restart
                      </Button>
                    </Stack>
                  </Stack>
                  {phone && (
                    <Collapse in={isManaging} unmountOnExit>
                      <BridgeAdmin
                        phone={phone}
                        bridge={bridge}
                        jobRunning={jobRunning}
                        initialTab={managingInitialTab}
                        onClose={() => setManagingBridgeId('')}
                        onRevoke={() => { void revokeBridge(bridge); }}
                        onForget={() => { void forgetBridge(bridge); }}
                        actionBusy={busy}
                        forgetBlocked={forgetBlocked}
                        forgetTitle={forgetTitle}
                        onStatusSynced={(patch) => {
                          setBridges((prev) => prev.map((b) => (
                            b.id === bridge.id
                              ? { ...b, serialReady: patch.serialReady, firmware: patch.firmware || b.firmware }
                              : b
                          )));
                        }}
                        onChanged={() => {
                          void loadBridges();
                          onChanged?.();
                        }}
                      />
                    </Collapse>
                  )}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      )}
      <Divider />
      <form onSubmit={claimBridge} autoComplete="off">
        <Stack spacing={1.5}>
          <Typography variant="subtitle2" component="h3">Register a bridge</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
            <Field label="Device ID (16 hex)">
              <TextField
                size="small"
                value={bridgeDeviceId}
                required
                placeholder="0123456789ABCDEF"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                slotProps={{ htmlInput: { maxLength: 24, 'aria-label': 'Bridge device ID' } }}
                onChange={(event) => setBridgeDeviceId(event.target.value)}
              />
            </Field>
            <Field label="Name">
              <TextField
                size="small"
                value={bridgeName}
                required
                placeholder="Main Gate Bridge"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                slotProps={{ htmlInput: { maxLength: 64, 'aria-label': 'Bridge name' } }}
                onChange={(event) => setBridgeName(event.target.value)}
              />
            </Field>
            <Field label="Claim code">
              <TextField
                size="small"
                value={bridgeClaimCode}
                required
                placeholder="XXXX-XXXX"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                slotProps={{ htmlInput: { maxLength: 9, 'aria-label': 'Bridge claim code' } }}
                onChange={(event) => setBridgeClaimCode(formatClaimCode(event.target.value))}
              />
            </Field>
            <Button
              type="submit"
              variant="contained"
              disabled={claimingBridge}
              startIcon={claimingBridge ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              Register bridge
            </Button>
          </Stack>
          <FormControlLabel
            sx={{ ml: 0, mr: 0 }}
            control={
              <Checkbox
                size="small"
                checked={assignAfterRegister}
                onChange={(event) => {
                  setAssignTouched(true);
                  setAssignAfterRegister(event.target.checked);
                }}
              />
            }
            label="Switch gate to Serial Bridge after registering"
          />
        </Stack>
      </form>
      <Stack direction="row" sx={{ justifyContent: 'flex-end', pt: 0.5 }}>
        <Button
          variant="contained"
          size="large"
          startIcon={<AddIcon sx={{ fontSize: '1.5rem !important' }} />}
          onClick={() => setProvisionOpen(true)}
        >
          Set up bridge
        </Button>
      </Stack>
    </Stack>
  );
}
