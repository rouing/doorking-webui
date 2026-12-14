/**
 * @module web/ui/settings/BridgeDevicesCard
 *
 * Admin System Settings section for viewing, claiming, renaming, identifying, and forgetting Serial Bridge devices.
 */
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import type { BridgeDeviceInfo } from '../types.ts';
import { formatBoardVariant, formatClaimCode, formatKeySource } from '../lib/shared.ts';
import { api, errorText } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { Field } from '../panes/fields.tsx';

interface BridgeDevicesCardProps {
  onChanged?: () => void;
}

/**
 * Lists unassigned/owned Serial Bridge devices for the signed-in user and provides claim/register,
 * rename, capability-gated identify, and forget (with step-up confirmation) actions.
 *
 * @param props - Component props.
 * @param [props.onChanged] - Optional callback invoked after a bridge is claimed, renamed, or forgotten.
 * @returns Rendered React element.
 */
export function BridgeDevicesCard({ onChanged }: BridgeDevicesCardProps) {
  const [bridges, setBridges] = useState<BridgeDeviceInfo[]>([]);
  const [bridgesLoading, setBridgesLoading] = useState(true);
  const [bridgesError, setBridgesError] = useState('');
  const [bridgesFeedback, setBridgesFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [bridgeBusyId, setBridgeBusyId] = useState('');
  const [renamingBridgeId, setRenamingBridgeId] = useState('');
  const [renameBridgeValue, setRenameBridgeValue] = useState('');
  const [bridgeDeviceId, setBridgeDeviceId] = useState('');
  const [bridgeName, setBridgeName] = useState('');
  const [bridgeClaimCode, setBridgeClaimCode] = useState('');
  const [claimingBridge, setClaimingBridge] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let alive = true;
    setBridgesLoading(true);
    setBridgesError('');
    void api<{ bridges?: BridgeDeviceInfo[] }>('GET', '/api/me/bridges').then((reply) => {
      if (alive) setBridges(reply.bridges || []);
    }, (err) => {
      if (alive) setBridgesError(`Could not load bridge devices: ${errorText(err)}`);
    }).finally(() => {
      if (alive) setBridgesLoading(false);
    });
    return () => { alive = false; };
  }, []);

  const claimBridge = async (event: FormEvent) => {
    event.preventDefault();
    setClaimingBridge(true);
    setBridgesFeedback(null);
    setBridgesError('');
    try {
      const reply = await api<{ bridge: BridgeDeviceInfo }>('POST', '/api/me/bridges', {
        deviceId: bridgeDeviceId.trim(),
        name: bridgeName.trim(),
        claimCode: bridgeClaimCode.trim(),
      });
      setBridges((prev) => [...prev.filter((b) => b.id !== reply.bridge.id), reply.bridge]);
      setBridgeDeviceId('');
      setBridgeName('');
      setBridgeClaimCode('');
      setBridgesFeedback({ severity: 'success', text: `Registered bridge "${reply.bridge.name}".` });
      onChanged?.();
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setClaimingBridge(false);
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
      const reply = await api<{ bridge: BridgeDeviceInfo }>('PUT', `/api/me/bridges/${encodeURIComponent(bridge.id)}`, {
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
      await api('POST', `/api/me/bridges/${encodeURIComponent(bridge.id)}/identify`, {});
      setBridgesFeedback({ severity: 'success', text: `Identify signal sent to "${bridge.name}".` });
    } catch (err) {
      setBridgesFeedback({ severity: 'error', text: `Could not identify bridge: ${errorText(err)}` });
    } finally {
      setBridgeBusyId('');
    }
  };

  const forgetBridge = async (bridge: BridgeDeviceInfo) => {
    if (!await confirm({
      title: `Forget "${bridge.name}"?`,
      action: 'Forget',
      color: 'red',
      body: 'This removes the bridge registration from your account and disconnects it. You can claim it again later with a new claim code.',
    })) return;
    setBridgeBusyId(bridge.id);
    setBridgesFeedback(null);
    try {
      const reply = await api<{ bridges?: BridgeDeviceInfo[] }>('DELETE', `/api/me/bridges/${encodeURIComponent(bridge.id)}`);
      setBridges(reply.bridges || []);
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
      <Typography variant="body2" color="text.secondary">
        Point a new bridge at this server via its local setup page, USB-C Web Serial, native app, or console (bridges built with a default server URL dial out immediately on PoE Ethernet), then claim it with its 8-character claim code.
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
        <Typography variant="body2" color="text.secondary">No unassigned bridge devices.</Typography>
      ) : (
        <Stack spacing={1.25}>
          {bridges.map((bridge) => {
            const isRenaming = renamingBridgeId === bridge.id;
            const busy = bridgeBusyId === bridge.id;
            const hasIdentifyLed = Boolean(bridge.features?.includes('identify_led'));
            const identifyDisabled = busy || !bridge.online || bridge.state === 'revoked' || !hasIdentifyLed;
            const identifyLabel = !bridge.online || hasIdentifyLed ? 'Identify' : 'Identify (console-only)';
            const identifyTitle = !bridge.online
              ? 'Bridge is offline'
              : !hasIdentifyLed
                ? 'This board has no onboard identify LED; identify via the USB-C console'
                : 'Blink the bridge identify LED';
            return (
              <Paper key={bridge.id} elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
                <Stack spacing={1}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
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
                          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                            <TextField
                              size="small"
                              value={renameBridgeValue}
                              onChange={(event) => setRenameBridgeValue(event.target.value)}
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
                        <Chip
                          size="small"
                          color={bridge.state === 'revoked' ? 'error' : 'success'}
                          label={bridge.state === 'revoked' ? 'Revoked' : 'Registered'}
                        />
                        <Chip size="small" variant="outlined" label={formatBoardVariant(bridge.boardVariant)} />
                        <Chip
                          size="small"
                          variant="outlined"
                          color={bridge.keySource === 'ecdsa_efuse' ? 'primary' : 'default'}
                          label={formatKeySource(bridge.keySource)}
                        />
                      </Stack>
                      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                        {bridge.displayId || bridge.id}
                        {bridge.serialBaud !== null ? ` · ${bridge.serialBaud} baud` : ''}
                      </Typography>
                    </Stack>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexShrink: 0, flexWrap: 'wrap' }}>
                      {!isRenaming && (
                        <Button size="small" variant="outlined" disabled={busy} onClick={() => startRenameBridge(bridge)}>
                          Rename
                        </Button>
                      )}
                      <Tooltip title={identifyTitle}>
                        <span>
                          <Button
                            size="small"
                            variant="outlined"
                            disabled={identifyDisabled}
                            onClick={() => { void identifyBridge(bridge); }}
                          >
                            {identifyLabel}
                          </Button>
                        </span>
                      </Tooltip>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        disabled={busy}
                        onClick={() => { void forgetBridge(bridge); }}
                      >
                        Forget
                      </Button>
                    </Stack>
                  </Stack>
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
        </Stack>
      </form>
    </Stack>
  );
}
