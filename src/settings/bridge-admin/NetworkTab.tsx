import {
  Button,
  Divider,
  LoadingIndicator,
  Progress,
  Select,
  SelectOption,
  Switch,
  TextField,
} from 'material/react';
import type { BridgeAdminConfig, BridgeConfigTrialStatus } from '../../types.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import {
  Alert,
  FieldRow,
  Inline,
  NativeField,
  Stack,
  Surface,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';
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
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = phone ? 'default' : 'compact';
  const effectiveReadsDisabled = pageDisabled || readsDisabled;
  const effectiveWritesDisabled = pageDisabled || writesDisabled;

  return (
    <Stack gap={16}>
      {trial && trial.status === 'pending' && (
        <Alert severity="info">
          <Stack gap={6}>
            <Typography variant="bodyMedium">
              300 s auto-revert trial in progress
              {typeof trial.remainingS === 'number' ? ` (${trial.remainingS}s remaining)` : ''}…
            </Typography>
            <Progress
              key="indeterminate"
              variant="linear"
              indeterminate
              ariaLabel="Auto-revert trial progress"
            />
          </Stack>
        </Alert>
      )}
      {configLoading && <LoadingIndicator size={20} aria-label="Loading bridge configuration" />}
      {configDraft && (
        <Stack gap={16}>
          <Inline gap={12} align="flex-start" wrap>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 200px', minWidth: 0 }}>
              <Field label="Hostname">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={configDraft.hostname}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.hostname)}
                  supportingText={configErrors.hostname}
                  aria-label="Hostname"
                  onInput={(e) => setConfigDraft({ ...configDraft, hostname: e.detail.value })}
                />
              </Field>
            </div>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 160px', minWidth: 0 }}>
              <Field label="Network mode">
                <Select
                  variant="filled"
                  density={fieldDensity}
                  aria-label="Network mode"
                  value={configDraft.netMode}
                  disabled={effectiveWritesDisabled || configSaving}
                  onChange={(e) => {
                    const next = e.detail.value;
                    setConfigDraft({
                      ...configDraft,
                      netMode: next === 'static' ? 'static' : 'dhcp',
                    });
                  }}
                >
                  <SelectOption value="dhcp" label="DHCP" />
                  <SelectOption value="static" label="Static IPv4" />
                </Select>
              </Field>
            </div>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 160px', minWidth: 0 }}>
              <Field label="Ethernet PHY mode">
                <Select
                  variant="filled"
                  density={fieldDensity}
                  aria-label="Ethernet PHY mode"
                  value={String(configDraft.ethPhyMode ?? 0)}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.ethPhyMode)}
                  supportingText={configErrors.ethPhyMode}
                  onChange={(e) => {
                    const next = Number(e.detail.value);
                    if (Number.isFinite(next)) setConfigDraft({ ...configDraft, ethPhyMode: next });
                  }}
                >
                  <SelectOption value="0" label="Auto" />
                  <SelectOption value="4" label="10M Half" />
                  <SelectOption value="3" label="10M Full" />
                  <SelectOption value="2" label="100M Half" />
                  <SelectOption value="1" label="100M Full" />
                </Select>
              </Field>
            </div>
            <div style={{ flex: phone ? '1 1 100%' : '1 1 260px', minWidth: 0 }}>
              <Field label="Server hostname">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={configDraft.serverHost}
                  placeholder="gate.example.com"
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.serverHost)}
                  supportingText={configErrors.serverHost}
                  aria-label="Server hostname"
                  onInput={(e) => setConfigDraft({ ...configDraft, serverHost: e.detail.value })}
                />
              </Field>
            </div>
          </Inline>

          {configDraft.netMode === 'static' && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: 12,
              }}
            >
              <Field label="IP address">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={configDraft.ip}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.ip)}
                  supportingText={configErrors.ip}
                  aria-label="IP address"
                  onInput={(e) => setConfigDraft({ ...configDraft, ip: e.detail.value })}
                />
              </Field>
              <Field label="Netmask">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={configDraft.mask}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.mask)}
                  supportingText={configErrors.mask}
                  aria-label="Netmask"
                  onInput={(e) => setConfigDraft({ ...configDraft, mask: e.detail.value })}
                />
              </Field>
              <Field label="Gateway">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={configDraft.gw}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.gw)}
                  supportingText={configErrors.gw}
                  aria-label="Gateway"
                  onInput={(e) => setConfigDraft({ ...configDraft, gw: e.detail.value })}
                />
              </Field>
              <Field label="DNS">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={configDraft.dns}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.dns)}
                  supportingText={configErrors.dns}
                  aria-label="DNS"
                  onInput={(e) => setConfigDraft({ ...configDraft, dns: e.detail.value })}
                />
              </Field>
            </div>
          )}

          <Divider />

          <Stack gap={10}>
            <Typography as="span" variant="titleSmall">
              DNS
            </Typography>
            <Inline gap={12} wrap>
              <div style={{ flex: phone ? '1 1 100%' : '0 1 200px', minWidth: 0 }}>
                <Field label="Primary DNS">
                  <TextField
                    variant="filled"
                    density={fieldDensity}
                    placeholder="Blank = DHCP"
                    value={configDraft.dnsPrimary ?? ''}
                    disabled={effectiveWritesDisabled || configSaving}
                    error={Boolean(configErrors.dnsPrimary)}
                    supportingText={configErrors.dnsPrimary}
                    aria-label="Primary DNS"
                    onInput={(e) => setConfigDraft({ ...configDraft, dnsPrimary: e.detail.value })}
                  />
                </Field>
              </div>
              <div style={{ flex: phone ? '1 1 100%' : '0 1 200px', minWidth: 0 }}>
                <Field label="Backup DNS">
                  <TextField
                    variant="filled"
                    density={fieldDensity}
                    placeholder="Blank = DHCP"
                    value={configDraft.dnsBackup ?? ''}
                    disabled={effectiveWritesDisabled || configSaving}
                    error={Boolean(configErrors.dnsBackup)}
                    supportingText={configErrors.dnsBackup}
                    aria-label="Backup DNS"
                    onInput={(e) => setConfigDraft({ ...configDraft, dnsBackup: e.detail.value })}
                  />
                </Field>
              </div>
            </Inline>
          </Stack>

          <Divider />

          <Stack gap={10}>
            <Typography as="span" variant="titleSmall">
              mDNS
            </Typography>
            <Inline gap={16} align="center" wrap>
              <FieldRow
                disabled={effectiveWritesDisabled || configSaving}
                control={
                  <Switch
                    checked={configDraft.mdnsEnabled ?? true}
                    disabled={effectiveWritesDisabled || configSaving}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, mdnsEnabled: e.detail.checked })
                    }
                  />
                }
                label="Enable mDNS"
              />
              <FieldRow
                disabled={effectiveWritesDisabled || configSaving}
                control={
                  <Switch
                    checked={useMdnsOverride}
                    disabled={effectiveWritesDisabled || configSaving}
                    onChange={(e) => {
                      const checked = e.detail.checked;
                      setUseMdnsOverride(checked);
                      if (!checked) {
                        setConfigDraft({ ...configDraft, mdnsHostname: '' });
                      }
                    }}
                  />
                }
                label="Override mDNS hostname"
              />
            </Inline>
            {useMdnsOverride && (
              <div style={{ maxWidth: phone ? '100%' : 240 }}>
                <Field label="mDNS hostname">
                  <TextField
                    variant="filled"
                    density={fieldDensity}
                    placeholder="doorking-bridge"
                    value={configDraft.mdnsHostname ?? ''}
                    disabled={effectiveWritesDisabled || configSaving}
                    error={Boolean(configErrors.mdnsHostname)}
                    supportingText={configErrors.mdnsHostname}
                    aria-label="mDNS hostname"
                    onInput={(e) =>
                      setConfigDraft({ ...configDraft, mdnsHostname: e.detail.value })
                    }
                  />
                </Field>
              </div>
            )}
          </Stack>

          <Divider />

          <Stack gap={10}>
            <Typography as="span" variant="titleSmall">
              NTP &amp; Timezone
            </Typography>
            <FieldRow
              disabled={effectiveWritesDisabled || configSaving}
              control={
                <Switch
                  checked={configDraft.ntpEnabled ?? true}
                  disabled={effectiveWritesDisabled || configSaving}
                  onChange={(e) => setConfigDraft({ ...configDraft, ntpEnabled: e.detail.checked })}
                />
              }
              label="Enable SNTP"
            />
            <Inline gap={12} wrap>
              <div style={{ flex: phone ? '1 1 100%' : '0 1 220px', minWidth: 0 }}>
                <Field label="NTP Server">
                  <TextField
                    variant="filled"
                    density={fieldDensity}
                    placeholder="pool.ntp.org"
                    value={configDraft.ntpServer ?? ''}
                    disabled={effectiveWritesDisabled || configSaving}
                    error={Boolean(configErrors.ntpServer)}
                    supportingText={configErrors.ntpServer}
                    aria-label="NTP Server"
                    onInput={(e) => setConfigDraft({ ...configDraft, ntpServer: e.detail.value })}
                  />
                </Field>
              </div>
              <div style={{ flex: phone ? '1 1 100%' : '0 1 240px', minWidth: 0 }}>
                <Field label="Timezone">
                  <TextField
                    variant="filled"
                    density={fieldDensity}
                    placeholder="America/Chicago"
                    value={configDraft.timezone ?? ''}
                    disabled={effectiveWritesDisabled || configSaving}
                    error={Boolean(configErrors.timezone)}
                    supportingText={
                      configErrors.timezone ?? 'IANA name (America/Chicago) or POSIX TZ'
                    }
                    aria-label="Timezone"
                    onInput={(e) => setConfigDraft({ ...configDraft, timezone: e.detail.value })}
                  />
                </Field>
              </div>
            </Inline>
          </Stack>

          <Divider />

          <Stack gap={10}>
            <Typography as="span" variant="titleSmall">
              Network Watchdog
            </Typography>
            <FieldRow
              disabled={effectiveWritesDisabled || configSaving}
              control={
                <Switch
                  checked={configDraft.watchdogEnabled ?? false}
                  disabled={effectiveWritesDisabled || configSaving}
                  onChange={(e) =>
                    setConfigDraft({ ...configDraft, watchdogEnabled: e.detail.checked })
                  }
                />
              }
              label="Enable Watchdog"
            />
            <div style={{ maxWidth: phone ? '100%' : 180 }}>
              <Field label="Timeout (seconds)">
                <NativeField
                  type="number"
                  min={120}
                  max={3600}
                  value={configDraft.watchdogTimeoutS ?? 300}
                  disabled={effectiveWritesDisabled || configSaving}
                  error={Boolean(configErrors.watchdogTimeoutS)}
                  supportingText={configErrors.watchdogTimeoutS ?? '120–3600 seconds'}
                  aria-label="Watchdog timeout in seconds"
                  fullWidth
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    setConfigDraft({
                      ...configDraft,
                      watchdogTimeoutS: raw === '' ? undefined : Number(raw),
                    });
                  }}
                />
              </Field>
            </div>
          </Stack>

          {bleFeatureSupported && (
            <>
              <Divider />
              <Stack gap={8}>
                <Typography as="span" variant="titleSmall">
                  Bluetooth (BLE)
                </Typography>
                <Inline gap={12} align="center">
                  <FieldRow
                    disabled={effectiveWritesDisabled || bleBusy}
                    control={
                      <Switch
                        checked={bleActive}
                        disabled={effectiveWritesDisabled || bleBusy}
                        onChange={(e) => onToggleBle(e.detail.checked)}
                      />
                    }
                    label="Bluetooth provisioning (BLE)"
                  />
                  {bleBusy && <LoadingIndicator size={16} aria-label="Updating Bluetooth state" />}
                </Inline>
              </Stack>
            </>
          )}

          {hasWifi && (
            <Surface level={3} radius="lg" pad={12}>
              <Stack gap={4}>
                <Typography variant="bodyMedium">
                  Wi-Fi SSID (read-only):{' '}
                  <strong>{configDraft.wifiSsid || 'Not configured'}</strong>
                </Typography>
                <Typography variant="bodySmall" tone="muted">
                  {BRIDGE_ADMIN_MESSAGES.wifiReadOnlyHint}
                </Typography>
              </Stack>
            </Surface>
          )}

          <Inline gap={12} align="center" wrap>
            <Button
              size="s"
              variant="filled"
              disabled={
                effectiveWritesDisabled || configSaving || !configHasChanges || configHasErrors
              }
              onClick={onSaveConfig}
            >
              {configNeedsRestart ? 'Save & test (300s auto-revert)' : 'Save live settings'}
            </Button>
            <Button
              size="s"
              variant="tonal"
              disabled={effectiveReadsDisabled || configLoading}
              onClick={onReloadConfig}
            >
              Reload
            </Button>
          </Inline>
        </Stack>
      )}
    </Stack>
  );
}
