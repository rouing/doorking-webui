import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import type {
  BridgeAdminStatus,
  BridgeLocalAuthGrant,
  BridgeLocalUserReveal,
} from '../../types.ts';
import type { BridgeStatusDisplayModel } from '../bridge-admin-helpers.ts';
import { formatBytes, formatUptime } from './shared.ts';

interface StatusTabProps {
  status: BridgeAdminStatus | null;
  statusDisplay: BridgeStatusDisplayModel | null;
  writesDisabled: boolean;
  localAuthSupported: boolean;
  bridgeOnline: boolean;
  grantTtlS: number;
  setGrantTtlS: (ttl: number) => void;
  grantBusy: boolean;
  grantResult: BridgeLocalAuthGrant | null;
  onIssueGrant: () => void;
  breakGlassBusy: boolean;
  breakGlassResult: BridgeLocalUserReveal | null;
  onRevealBreakGlass: () => void;
  copiedSecret: string | null;
  onCopyCredential: (label: string, text: string) => void;
}

export function StatusTab({
  status,
  statusDisplay,
  writesDisabled,
  localAuthSupported,
  bridgeOnline,
  grantTtlS,
  setGrantTtlS,
  grantBusy,
  grantResult,
  onIssueGrant,
  breakGlassBusy,
  breakGlassResult,
  onRevealBreakGlass,
  copiedSecret,
  onCopyCredential,
}: StatusTabProps) {
  return (
    <Stack spacing={1.5}>
      {status && statusDisplay && (
        <Stack spacing={1.5}>
          {status.crash && (
            <Alert severity="warning">
              The bridge restarted after a crash in {status.crash.task} ({status.crash.pc}).
            </Alert>
          )}
          <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <Table size="small">
              <TableBody>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Firmware / IDF</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{status.firmware} · {status.idf}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Uptime / Reset reason</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{formatUptime(status.uptimeS)} · {status.resetReason}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Network</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    Link: {status.network.link} · Ethernet: {status.network.ethLinkUp ? 'up' : 'down'} · IPv4 ({status.network.ipv4Mode}): {status.network.ipv4 || '—'} · GW: {status.network.gateway || '—'} · DNS: {status.network.dns || '—'}
                  </TableCell>
                </TableRow>
                {statusDisplay.showWifi && (
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600 }}>Wi-Fi</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>
                      SSID: {statusDisplay.wifiSsid || '—'} · RSSI: {statusDisplay.wifiRssi !== null ? `${statusDisplay.wifiRssi} dBm` : '—'}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Server</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{status.server.url || '—'} ({status.server.state || '—'})</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>USB Serial</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    {status.serial.ready ? 'Ready' : 'Not ready'} · {status.serial.baud} baud · USB {status.serial.usbVid ?? '—'}:{status.serial.usbPid ?? '—'} · RX {formatBytes(status.serial.rxBytes)} / TX {formatBytes(status.serial.txBytes)} / Dropped {status.serial.dropped}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Radio</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    State: {status.radio.state} · Profile verified: {status.radio.profileVerified ? 'Yes' : 'No'} · Last result: {status.radio.lastResult || '—'}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Heap & Clock</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    Internal free: {formatBytes(status.heap.internalFree)} (min {formatBytes(status.heap.internalMinFree)}) · PSRAM free: {formatBytes(status.heap.psramFree)} · Clock floor: {status.clock.floorSet ? 'Set' : 'Unset'}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Security & Config</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    {statusDisplay.flashEncryptionLabel} · {statusDisplay.nvsEncryptionLabel} · Config: {status.config.lastChange}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
        </Stack>
      )}

      <Divider />

      <Stack spacing={1.5}>
        <Typography variant="subtitle2">Local sign-in & break-glass (Security 2)</Typography>
        <Typography variant="caption" color="text.secondary">
          Use a one-time grant while online or the break-glass password while offline to unlock LAN (`GET /`)
          or Bluetooth (`p4-wifi6` / `p4-nano`) local settings.
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}>
          <TextField
            select
            size="small"
            label="Grant TTL"
            value={grantTtlS}
            disabled={writesDisabled || !localAuthSupported || grantBusy}
            onChange={(e) => setGrantTtlS(Number(e.target.value))}
            sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 130 } }}
          >
            <MenuItem value={60}>1 min</MenuItem>
            <MenuItem value={300}>5 min</MenuItem>
            <MenuItem value={600}>10 min</MenuItem>
          </TextField>
          <Button
            size="small"
            variant="contained"
            disabled={writesDisabled || !localAuthSupported || grantBusy}
            onClick={onIssueGrant}
          >
            Issue one-time local sign-in
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="warning"
            disabled={bridgeOnline || breakGlassBusy}
            onClick={onRevealBreakGlass}
          >
            Reveal offline local user
          </Button>
        </Stack>
        {bridgeOnline && (
          <Typography variant="caption" color="text.secondary">
            Offline break-glass reveal is disabled while the bridge is online. Use a one-time local sign-in grant instead.
          </Typography>
        )}
        {grantResult && (
          <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
            <Stack spacing={1}>
              <Typography variant="caption" color="text.secondary">
                One-time grant ({grantResult.ttlS}s, expires {grantResult.expiresAt}) — shown once:
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  label={`User: ${grantResult.username}`}
                  onClick={() => onCopyCredential('grant-user', grantResult.username)}
                />
                <Chip
                  size="small"
                  color="primary"
                  label={`Password: ${grantResult.password}`}
                  onClick={() => onCopyCredential('grant-password', grantResult.password)}
                />
                <Button
                  size="small"
                  variant="text"
                  onClick={() => onCopyCredential('grant-password', grantResult.password)}
                >
                  {copiedSecret === 'grant-password' ? 'Copied' : 'Copy password'}
                </Button>
              </Stack>
            </Stack>
          </Paper>
        )}
        {breakGlassResult && (
          <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
            <Stack spacing={1}>
              <Typography variant="caption" color="text.secondary">
                Break-glass credential (generation {breakGlassResult.generation}, revealed {breakGlassResult.revealedAt}) — re-rolls automatically on next reconnect:
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  label={`User: ${breakGlassResult.username}`}
                  onClick={() => onCopyCredential('bg-user', breakGlassResult.username)}
                />
                <Chip
                  size="small"
                  color="warning"
                  label={`Password: ${breakGlassResult.password}`}
                  onClick={() => onCopyCredential('bg-password', breakGlassResult.password)}
                />
                <Button
                  size="small"
                  variant="text"
                  onClick={() => onCopyCredential('bg-password', breakGlassResult.password)}
                >
                  {copiedSecret === 'bg-password' ? 'Copied' : 'Copy password'}
                </Button>
              </Stack>
            </Stack>
          </Paper>
        )}
      </Stack>
    </Stack>
  );
}
