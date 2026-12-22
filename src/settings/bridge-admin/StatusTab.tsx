import { Button, Divider, Select, SelectOption } from 'material/react';
import type {
  BridgeAdminStatus,
  BridgeLocalAuthGrant,
  BridgeLocalUserReveal,
} from '../../types.ts';
import { hostOf } from '../../bridge/provisioning.ts';
import type { BridgeStatusDisplayModel } from '../bridge-admin-helpers.ts';
import { usePhone } from '../../phone.ts';
import {
  Alert,
  DataTable,
  ICON_SVG,
  Inline,
  Stack,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';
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
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = phone ? 'default' : 'compact';
  const effectiveWritesDisabled = pageDisabled || writesDisabled;

  return (
    <Stack gap={12}>
      {status && statusDisplay && (
        <Stack gap={12}>
          {status.crash && (
            <Alert severity="warning">
              The bridge restarted after a crash in {status.crash.task} ({status.crash.pc}).
            </Alert>
          )}
          <TableContainer embedded>
            <DataTable>
              <TableBody>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Firmware / IDF</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>{status.firmware} · {status.idf}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Uptime / Reset reason</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>{formatUptime(status.uptimeS)} · {status.resetReason}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Network</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>
                    Link: {status.network.link} · Ethernet: {status.network.ethLinkUp ? 'up' : 'down'} · IPv4 ({status.network.ipv4Mode}): {status.network.ipv4 || '—'} · GW: {status.network.gateway || '—'} · DNS: {status.network.dns || '—'}
                  </TableCell>
                </TableRow>
                {statusDisplay.showWifi && (
                  <TableRow>
                    <TableCell style={{ fontWeight: 600 }}>Wi-Fi</TableCell>
                    <TableCell style={{ overflowWrap: 'anywhere' }}>
                      SSID: {statusDisplay.wifiSsid || '—'} · RSSI: {statusDisplay.wifiRssi !== null ? `${statusDisplay.wifiRssi} dBm` : '—'}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Server</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>{status.server.host || hostOf(status.server.url ?? '') || '—'} ({status.server.state || '—'})</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>USB Serial</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>
                    {status.serial.ready ? 'Ready' : 'Not ready'} · {status.serial.baud} baud · USB {status.serial.usbVid ?? '—'}:{status.serial.usbPid ?? '—'} · RX {formatBytes(status.serial.rxBytes)} / TX {formatBytes(status.serial.txBytes)} / Dropped {status.serial.dropped}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Radio</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>
                    State: {status.radio.state} · Profile verified: {status.radio.profileVerified ? 'Yes' : 'No'} · Last result: {status.radio.lastResult || '—'}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Heap & Clock</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>
                    Internal free: {formatBytes(status.heap.internalFree)} (min {formatBytes(status.heap.internalMinFree)}) · PSRAM free: {formatBytes(status.heap.psramFree)} · Clock floor: {status.clock.floorSet ? 'Set' : 'Unset'}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell style={{ fontWeight: 600 }}>Security & Config</TableCell>
                  <TableCell style={{ overflowWrap: 'anywhere' }}>
                    {statusDisplay.flashEncryptionLabel} · {statusDisplay.nvsEncryptionLabel} · Config: {status.config.lastChange}
                  </TableCell>
                </TableRow>
              </TableBody>
            </DataTable>
          </TableContainer>
        </Stack>
      )}

      <Divider />

      <Stack gap={12}>
        <Typography as="span" variant="titleSmall">Local sign-in & break-glass (Security 2)</Typography>
        <Typography variant="bodySmall" tone="muted">
          Use a one-time grant while online or the break-glass password while offline to unlock LAN (<code>GET /</code>)
          or Bluetooth (<code>p4-wifi6</code> / <code>p4-nano</code>) local settings.
        </Typography>
        <Inline gap={12} align={phone ? 'stretch' : 'center'} wrap>
          <div style={{ flex: phone ? '1 1 100%' : '0 1 150px', minWidth: 0 }}>
            <Select
              variant="filled"
              density={fieldDensity}
              label="Grant TTL"
              value={String(grantTtlS)}
              disabled={effectiveWritesDisabled || !localAuthSupported || grantBusy}
              onChange={(e) => {
                const next = Number(e.detail.value);
                if (Number.isFinite(next) && next > 0) setGrantTtlS(next);
              }}
            >
              <SelectOption value="60" label="1 min" />
              <SelectOption value="300" label="5 min" />
              <SelectOption value="600" label="10 min" />
            </Select>
          </div>
          <Button
            size="s"
            variant="filled"
            disabled={effectiveWritesDisabled || !localAuthSupported || grantBusy}
            onClick={onIssueGrant}
          >
            Issue one-time local sign-in
          </Button>
          <Button
            size="s"
            variant="tonal"
            className="dk-tone-warning"
            disabled={pageDisabled || bridgeOnline || breakGlassBusy}
            onClick={onRevealBreakGlass}
          >
            Reveal offline local user
          </Button>
        </Inline>
        {bridgeOnline && (
          <Typography variant="bodySmall" tone="muted">
            Offline break-glass reveal is disabled while the bridge is online. Use a one-time local sign-in grant instead.
          </Typography>
        )}
        {grantResult && (
          <Surface level={3} radius="lg" pad={12}>
            <Stack gap={8}>
              <Typography variant="bodySmall" tone="muted">
                One-time grant ({grantResult.ttlS}s, expires {grantResult.expiresAt}) — shown once:
              </Typography>
              <Inline gap={8} align="center" wrap>
                <Button
                  size="s"
                  variant="tonal"
                  icon={ICON_SVG.contentCopy}
                  disabled={pageDisabled}
                  onClick={() => onCopyCredential('grant-user', grantResult.username)}
                >
                  {copiedSecret === 'grant-user' ? 'Copied user' : `User: ${grantResult.username}`}
                </Button>
                <Button
                  size="s"
                  variant="tonal"
                  icon={ICON_SVG.contentCopy}
                  disabled={pageDisabled}
                  onClick={() => onCopyCredential('grant-password', grantResult.password)}
                >
                  {copiedSecret === 'grant-password' ? 'Copied password' : `Password: ${grantResult.password}`}
                </Button>
              </Inline>
            </Stack>
          </Surface>
        )}
        {breakGlassResult && (
          <Surface level={3} radius="lg" pad={12}>
            <Stack gap={8}>
              <Typography variant="bodySmall" tone="muted">
                Break-glass credential (generation {breakGlassResult.generation}, revealed {breakGlassResult.revealedAt}) — re-rolls automatically on next reconnect:
              </Typography>
              <Inline gap={8} align="center" wrap>
                <Button
                  size="s"
                  variant="tonal"
                  icon={ICON_SVG.contentCopy}
                  disabled={pageDisabled}
                  onClick={() => onCopyCredential('bg-user', breakGlassResult.username)}
                >
                  {copiedSecret === 'bg-user' ? 'Copied user' : `User: ${breakGlassResult.username}`}
                </Button>
                <Button
                  size="s"
                  variant="tonal"
                  className="dk-tone-warning"
                  icon={ICON_SVG.contentCopy}
                  disabled={pageDisabled}
                  onClick={() => onCopyCredential('bg-password', breakGlassResult.password)}
                >
                  {copiedSecret === 'bg-password' ? 'Copied password' : `Password: ${breakGlassResult.password}`}
                </Button>
              </Inline>
            </Stack>
          </Surface>
        )}
      </Stack>
    </Stack>
  );
}
