import { useId } from 'react';
import {
  Button,
  Divider,
  LoadingIndicator,
  Select,
  SelectOption,
  Switch,
  TextField,
  Tooltip,
} from 'material/react';
import type {
  BridgeAdminConfig,
  BridgeCoredumpSummary,
  BridgeDeviceInfo,
  BridgeLogLevel,
  BridgeRtcInfo,
} from '../../types.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import {
  FieldRow,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';

function isBridgeLogLevel(value: string): value is BridgeLogLevel {
  return (
    value === 'none' ||
    value === 'error' ||
    value === 'warn' ||
    value === 'info' ||
    value === 'debug' ||
    value === 'verbose'
  );
}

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
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = phone ? 'default' : 'compact';
  const cardPad = phone ? 12 : 16;
  const forgetTipId = useId();
  const effectiveReadsDisabled = pageDisabled || readsDisabled;
  const effectiveWritesDisabled = pageDisabled || writesDisabled;

  return (
    <Stack gap={16}>
      <Surface
        level={3}
        radius="lg"
        pad={cardPad}
        style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
      >
        <Stack gap={12}>
          <Inline gap={8} align="center" justify="space-between" wrap>
            <Typography as="span" variant="titleSmall">
              RTC / Hardware Clock
            </Typography>
            <Inline gap={8} align="center" wrap>
              {(rtcLoading || rtcBusy) && (
                <LoadingIndicator size={16} aria-label="Updating clock" />
              )}
              <Button
                size="s"
                variant="tonal"
                disabled={effectiveReadsDisabled || rtcLoading || rtcBusy}
                onClick={onRefreshRtc}
              >
                Refresh
              </Button>
              <Button
                size="s"
                variant="filled"
                disabled={effectiveWritesDisabled || rtcLoading || rtcBusy}
                onClick={onSyncBrowserClock}
              >
                Sync from Browser Clock
              </Button>
            </Inline>
          </Inline>
          {rtc && (
            <Inline gap={8} align="center" wrap>
              <StatusChip size="sm" tone="neutral" label={`UTC: ${rtc.iso}`} />
              <StatusChip size="sm" tone="neutral" label={`Epoch: ${rtc.epoch}`} />
              <StatusChip
                size="sm"
                tone={rtc.sntpSynced ? 'success' : 'neutral'}
                label={rtc.sntpSynced ? 'SNTP synced' : 'Not SNTP synced'}
              />
              <StatusChip size="sm" tone="neutral" label={`TZ: ${rtc.timezone || 'UTC'}`} />
            </Inline>
          )}
          <Inline gap={12} align="flex-end" wrap>
            <div style={{ flex: phone ? '1 1 100%' : '1 1 260px', minWidth: 0 }}>
              <Field label="Manual Epoch or ISO-8601">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  placeholder="1765756800 or 2026-12-15T12:00:00Z"
                  value={rtcInput}
                  disabled={effectiveWritesDisabled || rtcBusy}
                  aria-label="Manual Epoch or ISO-8601"
                  onInput={(e) => setRtcInput(e.detail.value)}
                />
              </Field>
            </div>
            <Button
              size="s"
              variant="tonal"
              disabled={effectiveWritesDisabled || rtcBusy || !rtcInput.trim()}
              onClick={onSetManualRtc}
            >
              Set Clock
            </Button>
          </Inline>
        </Stack>
      </Surface>

      <Surface
        level={3}
        radius="lg"
        pad={cardPad}
        style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
      >
        <Stack gap={12}>
          <Typography as="span" variant="titleSmall">
            Syslog (UDP)
          </Typography>
          {configLoading && <LoadingIndicator size={16} aria-label="Loading Syslog config" />}
          {configDraft && (
            <>
              <FieldRow
                disabled={effectiveWritesDisabled || syslogSaving}
                control={
                  <Switch
                    checked={configDraft.syslogEnabled ?? false}
                    disabled={effectiveWritesDisabled || syslogSaving}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, syslogEnabled: e.detail.checked })
                    }
                  />
                }
                label="Enable Syslog"
              />
              <Inline gap={12} wrap>
                <div style={{ flex: phone ? '1 1 100%' : '1 1 220px', minWidth: 0 }}>
                  <Field label="Syslog Host">
                    <TextField
                      variant="filled"
                      density={fieldDensity}
                      placeholder="logs.example.com or 192.168.1.50"
                      value={configDraft.syslogHost ?? ''}
                      disabled={effectiveWritesDisabled || syslogSaving}
                      error={Boolean(configErrors.syslogHost)}
                      supportingText={configErrors.syslogHost}
                      aria-label="Syslog Host"
                      onInput={(e) =>
                        setConfigDraft({ ...configDraft, syslogHost: e.detail.value })
                      }
                    />
                  </Field>
                </div>
                <div style={{ flex: phone ? '1 1 100%' : '0 1 140px', minWidth: 0 }}>
                  <Field label="Syslog Port">
                    <NativeField
                      type="number"
                      min={1}
                      max={65535}
                      value={configDraft.syslogPort ?? 514}
                      disabled={effectiveWritesDisabled || syslogSaving}
                      error={Boolean(configErrors.syslogPort)}
                      supportingText={configErrors.syslogPort}
                      aria-label="Syslog Port"
                      fullWidth
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        setConfigDraft({
                          ...configDraft,
                          syslogPort: raw === '' ? undefined : Number(raw),
                        });
                      }}
                    />
                  </Field>
                </div>
              </Inline>
              <div>
                <Button
                  size="s"
                  variant="filled"
                  disabled={
                    effectiveWritesDisabled || syslogSaving || !syslogHasChanges || syslogHasErrors
                  }
                  onClick={onSaveSyslog}
                >
                  Save Syslog
                </Button>
              </div>
            </>
          )}
        </Stack>
      </Surface>

      <Surface
        level={3}
        radius="lg"
        pad={cardPad}
        style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
      >
        <Stack gap={12}>
          <Typography as="span" variant="titleSmall">
            Runtime Log Level
          </Typography>
          <Inline gap={8} wrap>
            {(['*', 'ws_link', 'ota_mgr', 'wifi_mgr', 'eh_host_feat_rpc'] as const).map(
              (tagChip) => {
                const selected = logLevelTag.trim() === tagChip;
                return (
                  <Button
                    key={tagChip}
                    size="s"
                    variant={selected ? 'filled' : 'tonal'}
                    disabled={pageDisabled || logLevelBusy}
                    onClick={() => setLogLevelTag(tagChip)}
                  >
                    {tagChip}
                  </Button>
                );
              },
            )}
          </Inline>
          <Inline gap={12} align="flex-end" wrap>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 180px', minWidth: 0 }}>
              <Field label="Tag">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  placeholder="*"
                  value={logLevelTag}
                  disabled={effectiveWritesDisabled || logLevelBusy}
                  aria-label="Log tag"
                  onInput={(e) => setLogLevelTag(e.detail.value)}
                />
              </Field>
            </div>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 150px', minWidth: 0 }}>
              <Field label="Level">
                <Select
                  variant="filled"
                  density={fieldDensity}
                  aria-label="Log level"
                  value={logLevelValue}
                  disabled={effectiveWritesDisabled || logLevelBusy}
                  onChange={(e) => {
                    const next = e.detail.value;
                    if (typeof next === 'string' && isBridgeLogLevel(next)) setLogLevelValue(next);
                  }}
                >
                  <SelectOption value="none" label="none" />
                  <SelectOption value="error" label="error" />
                  <SelectOption value="warn" label="warn" />
                  <SelectOption value="info" label="info" />
                  <SelectOption value="debug" label="debug" />
                  <SelectOption value="verbose" label="verbose" />
                </Select>
              </Field>
            </div>
            <Button
              size="s"
              variant="filled"
              disabled={effectiveWritesDisabled || logLevelBusy}
              onClick={onApplyLogLevel}
            >
              Apply Log Level
            </Button>
            {logLevelBusy && <LoadingIndicator size={16} aria-label="Applying log level" />}
          </Inline>
        </Stack>
      </Surface>

      <Surface
        level={3}
        radius="lg"
        pad={cardPad}
        style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
      >
        <Stack gap={12}>
          <Inline gap={8} align="center" wrap>
            <Typography as="span" variant="titleSmall">
              Crash / Core Dump
            </Typography>
            {(coredumpLoading || coredumpBusy) && (
              <LoadingIndicator size={16} aria-label="Loading core dump status" />
            )}
          </Inline>
          <Typography variant="bodyMedium" tone="muted" style={{ overflowWrap: 'anywhere' }}>
            {coredump === null
              ? 'Not checked yet.'
              : !coredump.present
                ? 'None stored'
                : `Present · ${(coredump.totalBytes / 1024).toFixed(1)} KB${coredump.summary ? ` · ${coredump.summary.task} @ ${coredump.summary.pc}` : ''}`}
          </Typography>
          <Inline gap={12} wrap>
            <Button
              size="s"
              variant="tonal"
              disabled={effectiveReadsDisabled || coredumpLoading || coredumpBusy}
              onClick={onCheckCoredump}
            >
              Check
            </Button>
            <Button
              size="s"
              variant="filled"
              disabled={
                effectiveReadsDisabled || coredumpLoading || coredumpBusy || !coredump?.present
              }
              onClick={onDownloadCoredump}
            >
              Download Core Dump (.elf)
            </Button>
            <Button
              size="s"
              variant="tonal"
              className="dk-tone-error"
              disabled={
                effectiveWritesDisabled || coredumpLoading || coredumpBusy || !coredump?.present
              }
              onClick={onEraseCoredump}
            >
              Erase Core Dump
            </Button>
          </Inline>
        </Stack>
      </Surface>

      {(onRevoke || onForget) && (
        <Surface
          level={3}
          radius="lg"
          pad={cardPad}
          style={{
            border: '1px solid color-mix(in srgb, var(--mtrl-sys-color-error) 40%, transparent)',
            minWidth: 0,
            maxWidth: '100%',
            overflow: 'hidden',
          }}
        >
          <Stack gap={12}>
            <Typography as="span" variant="titleSmall" tone="error">
              Bridge Registration
            </Typography>
            {onRevoke && (
              <Inline gap={12} align={phone ? 'flex-start' : 'center'} justify="space-between" wrap>
                <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                  <Typography variant="bodyMedium" style={{ fontWeight: 600 }}>
                    Revoke bridge
                  </Typography>
                  <Typography variant="bodySmall" tone="muted">
                    Immediately disconnects this bridge, stops any running job, and blocks it from
                    reconnecting until it is forgotten and re-claimed.
                  </Typography>
                </div>
                <Button
                  size="s"
                  variant="tonal"
                  className="dk-tone-error"
                  style={{ flexShrink: 0 }}
                  disabled={
                    pageDisabled ||
                    actionBusy ||
                    effectiveBridge.state === 'revoked' ||
                    effectiveBridge.revokedAt !== null
                  }
                  onClick={onRevoke}
                >
                  Revoke
                </Button>
              </Inline>
            )}
            {onRevoke && onForget && <Divider />}
            {onForget && (
              <Inline gap={12} align={phone ? 'flex-start' : 'center'} justify="space-between" wrap>
                <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                  <Typography variant="bodyMedium" style={{ fontWeight: 600 }}>
                    Forget bridge
                  </Typography>
                  <Typography variant="bodySmall" tone="muted">
                    Permanently removes this bridge registration from this gate. Active bridges must
                    be revoked or switched to another bridge first.
                  </Typography>
                </div>
                <span id={forgetTipId} style={{ flexShrink: 0, display: 'inline-flex' }}>
                  <Button
                    size="s"
                    variant="tonal"
                    className="dk-tone-error"
                    disabled={pageDisabled || actionBusy || forgetBlocked}
                    onClick={onForget}
                  >
                    Forget
                  </Button>
                </span>
                <Tooltip for={forgetTipId} text={forgetTitle} position="top" />
              </Inline>
            )}
          </Stack>
        </Surface>
      )}
    </Stack>
  );
}
