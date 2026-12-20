import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import type { BridgeAdminConfig, BridgeConfigTrialStatus } from '../../types.ts';
import { Field } from '../../panes/fields.tsx';
import { BRIDGE_ADMIN_MESSAGES } from '../bridge-admin-helpers.ts';

interface NetworkTabProps {
  trial: BridgeConfigTrialStatus | null;
  configLoading: boolean;
  configDraft: BridgeAdminConfig | null;
  setConfigDraft: (next: BridgeAdminConfig) => void;
  configErrors: Record<string, string>;
  configSaving: boolean;
  configHasChanges: boolean;
  configHasErrors: boolean;
  configNeedsRestart: boolean;
  useMdnsOverride: boolean;
  setUseMdnsOverride: (value: boolean) => void;
  readsDisabled: boolean;
  writesDisabled: boolean;
  hasWifi: boolean;
  bleFeatureSupported: boolean;
  bleActive: boolean;
  bleBusy: boolean;
  onToggleBle: (enabled: boolean) => void;
  onSaveConfig: () => void;
  onReloadConfig: () => void;
}

export function NetworkTab({
  trial,
  configLoading,
  configDraft,
  setConfigDraft,
  configErrors,
  configSaving,
  configHasChanges,
  configHasErrors,
  configNeedsRestart,
  useMdnsOverride,
  setUseMdnsOverride,
  readsDisabled,
  writesDisabled,
  hasWifi,
  bleFeatureSupported,
  bleActive,
  bleBusy,
  onToggleBle,
  onSaveConfig,
  onReloadConfig,
}: NetworkTabProps) {
  return (
    <Stack spacing={2}>
      {trial && trial.status === 'pending' && (
        <Alert severity="info">
          <Stack spacing={0.5}>
            <Typography variant="body2">
              300 s auto-revert trial in progress{typeof trial.remainingS === 'number' ? ` (${trial.remainingS}s remaining)` : ''}…
            </Typography>
            <LinearProgress />
          </Stack>
        </Alert>
      )}
      {configLoading && <CircularProgress size={20} />}
      {configDraft && (
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Field label="Hostname">
              <TextField
                size="small"
                value={configDraft.hostname}
                disabled={writesDisabled || configSaving}
                error={Boolean(configErrors.hostname)}
                helperText={configErrors.hostname}
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setConfigDraft({ ...configDraft, hostname: e.target.value })}
              />
            </Field>
            <Field label="Network mode">
              <TextField
                select
                size="small"
                value={configDraft.netMode}
                disabled={writesDisabled || configSaving}
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setConfigDraft({ ...configDraft, netMode: e.target.value === 'static' ? 'static' : 'dhcp' })}
              >
                <MenuItem value="dhcp">DHCP</MenuItem>
                <MenuItem value="static">Static IPv4</MenuItem>
              </TextField>
            </Field>
            <Field label="Ethernet PHY mode">
              <TextField
                select
                size="small"
                value={configDraft.ethPhyMode ?? 0}
                disabled={writesDisabled || configSaving}
                error={Boolean(configErrors.ethPhyMode)}
                helperText={configErrors.ethPhyMode}
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 150 } }}
                onChange={(e) => setConfigDraft({ ...configDraft, ethPhyMode: Number(e.target.value) })}
              >
                <MenuItem value={0}>Auto</MenuItem>
                <MenuItem value={4}>10M Half</MenuItem>
                <MenuItem value={3}>10M Full</MenuItem>
                <MenuItem value={2}>100M Half</MenuItem>
                <MenuItem value={1}>100M Full</MenuItem>
              </TextField>
            </Field>
            <Field label="Server URL (wss://)">
              <TextField
                size="small"
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 260 } }}
                value={configDraft.serverUrl}
                disabled={writesDisabled || configSaving}
                error={Boolean(configErrors.serverUrl)}
                helperText={configErrors.serverUrl}
                onChange={(e) => setConfigDraft({ ...configDraft, serverUrl: e.target.value })}
              />
            </Field>
          </Stack>

          {configDraft.netMode === 'static' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Field label="IP address">
                <TextField
                  size="small"
                  value={configDraft.ip}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.ip)}
                  helperText={configErrors.ip}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, ip: e.target.value })}
                />
              </Field>
              <Field label="Netmask">
                <TextField
                  size="small"
                  value={configDraft.mask}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.mask)}
                  helperText={configErrors.mask}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, mask: e.target.value })}
                />
              </Field>
              <Field label="Gateway">
                <TextField
                  size="small"
                  value={configDraft.gw}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.gw)}
                  helperText={configErrors.gw}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, gw: e.target.value })}
                />
              </Field>
              <Field label="DNS">
                <TextField
                  size="small"
                  value={configDraft.dns}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.dns)}
                  helperText={configErrors.dns}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, dns: e.target.value })}
                />
              </Field>
            </Stack>
          )}

          <Divider />

          <Stack spacing={1.25}>
            <Typography variant="subtitle2">DNS</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Field label="Primary DNS">
                <TextField
                  size="small"
                  placeholder="Blank = DHCP"
                  value={configDraft.dnsPrimary ?? ''}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.dnsPrimary)}
                  helperText={configErrors.dnsPrimary}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, dnsPrimary: e.target.value })}
                />
              </Field>
              <Field label="Backup DNS">
                <TextField
                  size="small"
                  placeholder="Blank = DHCP"
                  value={configDraft.dnsBackup ?? ''}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.dnsBackup)}
                  helperText={configErrors.dnsBackup}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, dnsBackup: e.target.value })}
                />
              </Field>
            </Stack>
          </Stack>

          <Divider />

          <Stack spacing={1.25}>
            <Typography variant="subtitle2">mDNS</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}>
              <FormControlLabel
                sx={{ ml: 0, mr: 0 }}
                control={
                  <Switch
                    size="small"
                    checked={configDraft.mdnsEnabled ?? true}
                    disabled={writesDisabled || configSaving}
                    onChange={(e) => setConfigDraft({ ...configDraft, mdnsEnabled: e.target.checked })}
                  />
                }
                label="Enable mDNS"
              />
              <FormControlLabel
                sx={{ ml: 0, mr: 0 }}
                control={
                  <Switch
                    size="small"
                    checked={useMdnsOverride}
                    disabled={writesDisabled || configSaving}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setUseMdnsOverride(checked);
                      if (!checked) {
                        setConfigDraft({ ...configDraft, mdnsHostname: '' });
                      }
                    }}
                  />
                }
                label="Override mDNS hostname"
              />
            </Stack>
            {useMdnsOverride && (
              <Box>
                <Field label="mDNS hostname">
                  <TextField
                    size="small"
                    placeholder="doorking-bridge"
                    value={configDraft.mdnsHostname ?? ''}
                    disabled={writesDisabled || configSaving}
                    error={Boolean(configErrors.mdnsHostname)}
                    helperText={configErrors.mdnsHostname}
                    sx={{ width: { xs: '100%', sm: 'auto' } }}
                    onChange={(e) => setConfigDraft({ ...configDraft, mdnsHostname: e.target.value })}
                  />
                </Field>
              </Box>
            )}
          </Stack>

          <Divider />

          <Stack spacing={1.25}>
            <Typography variant="subtitle2">NTP &amp; Timezone</Typography>
            <FormControlLabel
              sx={{ ml: 0, mr: 0 }}
              control={
                <Switch
                  size="small"
                  checked={configDraft.ntpEnabled ?? true}
                  disabled={writesDisabled || configSaving}
                  onChange={(e) => setConfigDraft({ ...configDraft, ntpEnabled: e.target.checked })}
                />
              }
              label="Enable SNTP"
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Field label="NTP Server">
                <TextField
                  size="small"
                  placeholder="pool.ntp.org"
                  value={configDraft.ntpServer ?? ''}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.ntpServer)}
                  helperText={configErrors.ntpServer}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, ntpServer: e.target.value })}
                />
              </Field>
              <Field label="Timezone">
                <TextField
                  size="small"
                  placeholder="America/Chicago"
                  value={configDraft.timezone ?? ''}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.timezone)}
                  helperText={configErrors.timezone ?? 'IANA name (America/Chicago) or POSIX TZ'}
                  sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 220 } }}
                  onChange={(e) => setConfigDraft({ ...configDraft, timezone: e.target.value })}
                />
              </Field>
            </Stack>
          </Stack>

          <Divider />

          <Stack spacing={1.25}>
            <Typography variant="subtitle2">Network Watchdog</Typography>
            <FormControlLabel
              sx={{ ml: 0, mr: 0 }}
              control={
                <Switch
                  size="small"
                  checked={configDraft.watchdogEnabled ?? false}
                  disabled={writesDisabled || configSaving}
                  onChange={(e) => setConfigDraft({ ...configDraft, watchdogEnabled: e.target.checked })}
                />
              }
              label="Enable Watchdog"
            />
            <Box>
              <Field label="Timeout (seconds)">
                <TextField
                  size="small"
                  type="number"
                  value={configDraft.watchdogTimeoutS ?? 300}
                  disabled={writesDisabled || configSaving}
                  error={Boolean(configErrors.watchdogTimeoutS)}
                  helperText={configErrors.watchdogTimeoutS ?? '120–3600 seconds'}
                  sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 150 } }}
                  slotProps={{ htmlInput: { min: 120, max: 3600 } }}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    setConfigDraft({
                      ...configDraft,
                      watchdogTimeoutS: raw === '' ? undefined : Number(raw),
                    });
                  }}
                />
              </Field>
            </Box>
          </Stack>

          {bleFeatureSupported && (
            <>
              <Divider />
              <Stack spacing={1}>
                <Typography variant="subtitle2">Bluetooth (BLE)</Typography>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={bleActive}
                        disabled={writesDisabled || bleBusy}
                        onChange={(e) => onToggleBle(e.target.checked)}
                      />
                    }
                    label="Bluetooth provisioning (BLE)"
                  />
                  {bleBusy && <CircularProgress size={16} />}
                </Stack>
              </Stack>
            </>
          )}

          {hasWifi && (
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
              <Stack spacing={0.5}>
                <Typography variant="body2">
                  Wi-Fi SSID (read-only): <strong>{configDraft.wifiSsid || 'Not configured'}</strong>
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {BRIDGE_ADMIN_MESSAGES.wifiReadOnlyHint}
                </Typography>
              </Stack>
            </Paper>
          )}

          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              size="small"
              variant="contained"
              disabled={writesDisabled || configSaving || !configHasChanges || configHasErrors}
              onClick={onSaveConfig}
            >
              {configNeedsRestart ? 'Save & test (300s auto-revert)' : 'Save live settings'}
            </Button>
            <Button
              size="small"
              variant="outlined"
              disabled={readsDisabled || configLoading}
              onClick={onReloadConfig}
            >
              Reload
            </Button>
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}
