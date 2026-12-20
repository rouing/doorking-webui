import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import type {
  BridgeAdminConfig,
  BridgeCoredumpSummary,
  BridgeDeviceInfo,
  BridgeLogLevel,
  BridgeRtcInfo,
} from '../../types.ts';
import { Field } from '../../panes/fields.tsx';

interface DeviceTabProps {
  effectiveBridge: BridgeDeviceInfo;
  readsDisabled: boolean;
  writesDisabled: boolean;
  rtc: BridgeRtcInfo | null;
  rtcLoading: boolean;
  rtcBusy: boolean;
  rtcInput: string;
  setRtcInput: (value: string) => void;
  onRefreshRtc: () => void;
  onSyncBrowserClock: () => void;
  onSetManualRtc: () => void;
  configLoading: boolean;
  configDraft: BridgeAdminConfig | null;
  setConfigDraft: (next: BridgeAdminConfig) => void;
  configErrors: Record<string, string>;
  syslogSaving: boolean;
  syslogHasChanges: boolean;
  syslogHasErrors: boolean;
  onSaveSyslog: () => void;
  logLevelTag: string;
  setLogLevelTag: (tag: string) => void;
  logLevelValue: BridgeLogLevel;
  setLogLevelValue: (level: BridgeLogLevel) => void;
  logLevelBusy: boolean;
  onApplyLogLevel: () => void;
  coredump: BridgeCoredumpSummary | null;
  coredumpLoading: boolean;
  coredumpBusy: boolean;
  onCheckCoredump: () => void;
  onDownloadCoredump: () => void;
  onEraseCoredump: () => void;
  onRevoke?: () => void;
  onForget?: () => void;
  actionBusy: boolean;
  forgetBlocked: boolean;
  forgetTitle: string;
}

export function DeviceTab({
  effectiveBridge,
  readsDisabled,
  writesDisabled,
  rtc,
  rtcLoading,
  rtcBusy,
  rtcInput,
  setRtcInput,
  onRefreshRtc,
  onSyncBrowserClock,
  onSetManualRtc,
  configLoading,
  configDraft,
  setConfigDraft,
  configErrors,
  syslogSaving,
  syslogHasChanges,
  syslogHasErrors,
  onSaveSyslog,
  logLevelTag,
  setLogLevelTag,
  logLevelValue,
  setLogLevelValue,
  logLevelBusy,
  onApplyLogLevel,
  coredump,
  coredumpLoading,
  coredumpBusy,
  onCheckCoredump,
  onDownloadCoredump,
  onEraseCoredump,
  onRevoke,
  onForget,
  actionBusy,
  forgetBlocked,
  forgetTitle,
}: DeviceTabProps) {
  return (
    <Stack spacing={2}>
      <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Typography variant="subtitle2">RTC / Hardware Clock</Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              {(rtcLoading || rtcBusy) && <CircularProgress size={16} />}
              <Button
                size="small"
                variant="outlined"
                disabled={readsDisabled || rtcLoading || rtcBusy}
                onClick={onRefreshRtc}
              >
                Refresh
              </Button>
              <Button
                size="small"
                variant="contained"
                disabled={writesDisabled || rtcLoading || rtcBusy}
                onClick={onSyncBrowserClock}
              >
                Sync from Browser Clock
              </Button>
            </Stack>
          </Stack>
          {rtc && (
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip size="small" variant="outlined" label={`UTC: ${rtc.iso}`} />
              <Chip size="small" variant="outlined" label={`Epoch: ${rtc.epoch}`} />
              <Chip
                size="small"
                color={rtc.sntpSynced ? 'success' : 'default'}
                variant={rtc.sntpSynced ? 'filled' : 'outlined'}
                label={rtc.sntpSynced ? 'SNTP synced' : 'Not SNTP synced'}
              />
              <Chip size="small" variant="outlined" label={`TZ: ${rtc.timezone || 'UTC'}`} />
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
            <Field label="Manual Epoch or ISO-8601">
              <TextField
                size="small"
                placeholder="1765756800 or 2026-12-15T12:00:00Z"
                value={rtcInput}
                disabled={writesDisabled || rtcBusy}
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 260 } }}
                onChange={(e) => setRtcInput(e.target.value)}
              />
            </Field>
            <Button
              size="small"
              variant="outlined"
              disabled={writesDisabled || rtcBusy || !rtcInput.trim()}
              onClick={onSetManualRtc}
            >
              Set Clock
            </Button>
          </Stack>
        </Stack>
      </Paper>

      <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
        <Stack spacing={1.5}>
          <Typography variant="subtitle2">Syslog (UDP)</Typography>
          {configLoading && <CircularProgress size={16} />}
          {configDraft && (
            <>
              <FormControlLabel
                sx={{ ml: 0, mr: 0 }}
                control={
                  <Switch
                    size="small"
                    checked={configDraft.syslogEnabled ?? false}
                    disabled={writesDisabled || syslogSaving}
                    onChange={(e) => setConfigDraft({ ...configDraft, syslogEnabled: e.target.checked })}
                  />
                }
                label="Enable Syslog"
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <Field label="Syslog Host">
                  <TextField
                    size="small"
                    placeholder="logs.example.com or 192.168.1.50"
                    value={configDraft.syslogHost ?? ''}
                    disabled={writesDisabled || syslogSaving}
                    error={Boolean(configErrors.syslogHost)}
                    helperText={configErrors.syslogHost}
                    sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 220 } }}
                    onChange={(e) => setConfigDraft({ ...configDraft, syslogHost: e.target.value })}
                  />
                </Field>
                <Field label="Syslog Port">
                  <TextField
                    size="small"
                    type="number"
                    value={configDraft.syslogPort ?? 514}
                    disabled={writesDisabled || syslogSaving}
                    error={Boolean(configErrors.syslogPort)}
                    helperText={configErrors.syslogPort}
                    sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 120 } }}
                    slotProps={{ htmlInput: { min: 1, max: 65535 } }}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      setConfigDraft({
                        ...configDraft,
                        syslogPort: raw === '' ? undefined : Number(raw),
                      });
                    }}
                  />
                </Field>
              </Stack>
              <Box>
                <Button
                  size="small"
                  variant="contained"
                  disabled={writesDisabled || syslogSaving || !syslogHasChanges || syslogHasErrors}
                  onClick={onSaveSyslog}
                >
                  Save Syslog
                </Button>
              </Box>
            </>
          )}
        </Stack>
      </Paper>

      <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
        <Stack spacing={1.5}>
          <Typography variant="subtitle2">Runtime Log Level</Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {(['*', 'ws_link', 'ota_mgr', 'wifi_mgr', 'eh_host_feat_rpc'] as const).map((tagChip) => (
              <Chip
                key={tagChip}
                size="small"
                label={tagChip}
                variant={logLevelTag.trim() === tagChip ? 'filled' : 'outlined'}
                color={logLevelTag.trim() === tagChip ? 'primary' : 'default'}
                onClick={() => setLogLevelTag(tagChip)}
              />
            ))}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
            <Field label="Tag">
              <TextField
                size="small"
                placeholder="*"
                value={logLevelTag}
                disabled={writesDisabled || logLevelBusy}
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 180 } }}
                onChange={(e) => setLogLevelTag(e.target.value)}
              />
            </Field>
            <Field label="Level">
              <TextField
                select
                size="small"
                value={logLevelValue}
                disabled={writesDisabled || logLevelBusy}
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 140 } }}
                onChange={(e) => setLogLevelValue(e.target.value as BridgeLogLevel)}
              >
                <MenuItem value="none">none</MenuItem>
                <MenuItem value="error">error</MenuItem>
                <MenuItem value="warn">warn</MenuItem>
                <MenuItem value="info">info</MenuItem>
                <MenuItem value="debug">debug</MenuItem>
                <MenuItem value="verbose">verbose</MenuItem>
              </TextField>
            </Field>
            <Button
              size="small"
              variant="contained"
              disabled={writesDisabled || logLevelBusy}
              onClick={onApplyLogLevel}
            >
              Apply Log Level
            </Button>
            {logLevelBusy && <CircularProgress size={16} />}
          </Stack>
        </Stack>
      </Paper>

      <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="subtitle2">Crash / Core Dump</Typography>
            {(coredumpLoading || coredumpBusy) && <CircularProgress size={16} />}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {coredump === null
              ? 'Not checked yet.'
              : !coredump.present
                ? 'None stored'
                : `Present · ${(coredump.totalBytes / 1024).toFixed(1)} KB${coredump.summary ? ` · ${coredump.summary.task} @ ${coredump.summary.pc}` : ''}`}
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Button
              size="small"
              variant="outlined"
              disabled={readsDisabled || coredumpLoading || coredumpBusy}
              onClick={onCheckCoredump}
            >
              Check
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={readsDisabled || coredumpLoading || coredumpBusy || !coredump?.present}
              onClick={onDownloadCoredump}
            >
              Download Core Dump (.elf)
            </Button>
            <Button
              size="small"
              variant="outlined"
              color="error"
              disabled={writesDisabled || coredumpLoading || coredumpBusy || !coredump?.present}
              onClick={onEraseCoredump}
            >
              Erase Core Dump
            </Button>
          </Stack>
        </Stack>
      </Paper>

      {(onRevoke || onForget) && (
        <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', border: '1px solid', borderColor: 'color-mix(in srgb, var(--mui-palette-error-main) 40%, transparent)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
          <Stack spacing={1.5}>
            <Typography variant="subtitle2" color="error">Bridge Registration</Typography>
            {onRevoke && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>Revoke bridge</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Immediately disconnects this bridge, stops any running job, and blocks it from reconnecting until it is forgotten and re-claimed.
                  </Typography>
                </Box>
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  sx={{ flexShrink: 0, alignSelf: { xs: 'flex-start', sm: 'center' } }}
                  disabled={actionBusy || effectiveBridge.state === 'revoked' || effectiveBridge.revokedAt !== null}
                  onClick={onRevoke}
                >
                  Revoke
                </Button>
              </Stack>
            )}
            {onRevoke && onForget && <Divider />}
            {onForget && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>Forget bridge</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Permanently removes this bridge registration from this gate. Active bridges must be revoked or switched to another bridge first.
                  </Typography>
                </Box>
                <Tooltip title={forgetTitle}>
                  <span>
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      sx={{ flexShrink: 0 }}
                      disabled={actionBusy || forgetBlocked}
                      onClick={onForget}
                    >
                      Forget
                    </Button>
                  </span>
                </Tooltip>
              </Stack>
            )}
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
