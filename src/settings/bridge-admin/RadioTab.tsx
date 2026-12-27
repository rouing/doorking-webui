import {
  Button,
  Checkbox,
  Divider,
  LoadingIndicator,
  Select,
  SelectOption,
  Switch,
} from 'material/react';
import type {
  BridgeAtCommandResult,
  BridgeDeviceInfo,
  BridgeE220Config,
  BridgeE220WriteRequest,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../../types.ts';
import type { UsbRadioKind } from '../../lib/shared.ts';
import { EMPTY_OPTION_VALUE, Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import {
  Alert,
  DataTable,
  FieldRow,
  Icon,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextArea,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';
import {
  E220_AIR_RATE_OPTIONS,
  E220_BAUD_OPTIONS,
  E220_PACKET_SIZE_OPTIONS,
  E220_PARITY_OPTIONS,
  E220_WOR_CYCLE_OPTIONS,
  getE220PowerOptions,
  MAX_RADIO_CHANGES,
  RADIO_FIELD_SPECS,
  type E220BandInfo,
} from '../bridge-admin-helpers.ts';

interface RadioTabProps {
  detectedRadio: UsbRadioKind | null;
  e220Supported: boolean;
  effectiveBridge: BridgeDeviceInfo;
  readsDisabled: boolean;
  writesDisabled: boolean;
  radioDisabled: boolean;
  recoverDisabled: boolean;
  radioDisabledReason: string | null;
  readSupported: boolean;
  readRadioDisabledReason: string | null;
  // E220 state
  e220Config: BridgeE220Config | null;
  e220Draft: BridgeE220WriteRequest | null;
  setE220Draft: (next: BridgeE220WriteRequest) => void;
  e220KeyText: string;
  setE220KeyText: (value: string) => void;
  e220Loading: boolean;
  e220Saving: boolean;
  e220Error: string | null;
  e220Band: E220BandInfo | null;
  e220LiveFreqKhz: number | null;
  e220Errors: Record<string, string>;
  hasE220Errors: boolean;
  e220MatchesPreset: boolean;
  onReadE220: () => void;
  onApplyDoorkingPreset: () => void;
  onSaveE220: () => void;
  // Waveshare state
  radioInfo: BridgeRadioInfo | null;
  radioDraft: BridgeRadioSettings;
  setRadioDraft: (next: BridgeRadioSettings) => void;
  radioLoading: boolean;
  radioBusy: boolean;
  radioAck: boolean;
  setRadioAck: (value: boolean) => void;
  radioDiffCount: number;
  radioDiffTooMany: boolean;
  radioRangeErrors: Record<string, string>;
  radioSubmitAllowed: boolean;
  atText: string;
  setAtText: (value: string) => void;
  atAck: boolean;
  setAtAck: (value: boolean) => void;
  atValid: boolean;
  atListError: string | null;
  atFirstError: { index: number; reason: string } | null;
  atValidCount: number;
  atSubmitAllowed: boolean;
  atResults: BridgeAtCommandResult[] | null;
  onRecoverRadio: () => void;
  onRefreshRadio: () => void;
  onSaveRadio: () => void;
  onRunAt: () => void;
}

export function RadioTab({
  detectedRadio,
  e220Supported,
  effectiveBridge,
  readsDisabled,
  writesDisabled,
  radioDisabled,
  recoverDisabled,
  radioDisabledReason,
  readSupported,
  readRadioDisabledReason,
  e220Config,
  e220Draft,
  setE220Draft,
  e220KeyText,
  setE220KeyText,
  e220Loading,
  e220Saving,
  e220Error,
  e220Band,
  e220LiveFreqKhz,
  e220Errors,
  hasE220Errors,
  e220MatchesPreset,
  onReadE220,
  onApplyDoorkingPreset,
  onSaveE220,
  radioInfo,
  radioDraft,
  setRadioDraft,
  radioLoading,
  radioBusy,
  radioAck,
  setRadioAck,
  radioDiffCount,
  radioDiffTooMany,
  radioRangeErrors,
  radioSubmitAllowed,
  atText,
  setAtText,
  atAck,
  setAtAck,
  atValid,
  atListError,
  atFirstError,
  atValidCount,
  atSubmitAllowed,
  atResults,
  onRecoverRadio,
  onRefreshRadio,
  onSaveRadio,
  onRunAt,
}: RadioTabProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = phone ? 'default' : 'compact';
  const cardPad = phone ? 12 : 16;
  const effectiveReadsDisabled = pageDisabled || readsDisabled;
  const effectiveWritesDisabled = pageDisabled || writesDisabled;
  const effectiveRadioDisabled = pageDisabled || radioDisabled;
  const effectiveRecoverDisabled = pageDisabled || recoverDisabled;

  const atSupportText = atText.trim()
    ? (atListError ??
      (atFirstError
        ? `Line ${atFirstError.index + 1}: ${atFirstError.reason}`
        : `${atValidCount} valid command(s)`))
    : 'Enter 1 to 8 RC-9 AT commands, one per line.';

  return (
    <Stack gap={16}>
      {detectedRadio === 'sh-l1a' && e220Supported && (
        <Surface
          level={3}
          radius="lg"
          pad={cardPad}
          style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
        >
          <Stack gap={16}>
            <Typography as="span" variant="titleMedium" style={{ fontWeight: 600 }}>
              SH-L1A (USB) Radio Config
            </Typography>
            <Alert severity="info">
              Flip the SH-L1A slide switch to <strong>Config</strong>, click{' '}
              <strong>Read Radio</strong>, adjust settings, click <strong>Save to Radio</strong>,
              then flip the switch back to <strong>Data</strong>.
            </Alert>
            <Inline gap={12} align="center" wrap>
              <Button
                size="s"
                variant="filled"
                disabled={effectiveReadsDisabled || e220Loading || e220Saving}
                onClick={onReadE220}
              >
                Read Radio
              </Button>
              <Button
                size="s"
                variant="tonal"
                disabled={effectiveWritesDisabled || !e220Draft || e220Loading || e220Saving}
                onClick={onApplyDoorkingPreset}
              >
                Apply DoorKing 19200 Preset
              </Button>
              {e220MatchesPreset && (
                <Icon
                  name="checkCircle"
                  size={22}
                  label="DoorKing 19200 preset active"
                  style={{ color: 'var(--mtrl-sys-color-success)' }}
                />
              )}
              {(e220Loading || e220Saving) && (
                <LoadingIndicator size={18} aria-label="Updating radio config" />
              )}
            </Inline>

            {e220Error && <Alert severity="error">{e220Error}</Alert>}

            {e220Config && e220Draft && e220Band && (
              <Stack gap={16}>
                <Inline gap={8} wrap>
                  <StatusChip size="sm" tone="neutral" label={`Model: ${e220Config.devType}`} />
                  <StatusChip
                    size="sm"
                    tone="neutral"
                    label={`Firmware: v${e220Config.verMajor}.${e220Config.verMinor} (${e220Config.fwCode})`}
                  />
                  <StatusChip size="sm" tone="neutral" label={`Band: ${e220Band.label}`} />
                  <StatusChip
                    size="sm"
                    tone="primary"
                    label={`Frequency: ${e220LiveFreqKhz !== null ? `${(e220LiveFreqKhz / 1000).toFixed(3)} MHz` : '—'}`}
                  />
                  <StatusChip
                    size="sm"
                    tone="neutral"
                    label={`Key: ${e220Config.keySet ? 'Set' : 'Default (0)'}`}
                  />
                </Inline>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                    gap: 12,
                  }}
                >
                  <Field label="UART Baud">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="UART Baud"
                      value={String(e220Draft.baudIdx)}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      supportingText={
                        e220Draft.baudIdx !== 4
                          ? 'DoorKing requires 19200 bps.'
                          : 'Matches DoorKing 19200'
                      }
                      onChange={(e) => {
                        const next = Number(e.detail.value);
                        if (Number.isFinite(next)) setE220Draft({ ...e220Draft, baudIdx: next });
                      }}
                    >
                      {E220_BAUD_OPTIONS.map((baud, idx) => (
                        <SelectOption
                          key={baud}
                          value={String(idx)}
                          label={baud === 19200 ? '19200 bps (DoorKing)' : `${baud} bps`}
                        />
                      ))}
                    </Select>
                  </Field>

                  <Field label="Parity">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="Parity"
                      value={String(e220Draft.parityIdx)}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      onChange={(e) => {
                        const next = Number(e.detail.value);
                        if (Number.isFinite(next)) setE220Draft({ ...e220Draft, parityIdx: next });
                      }}
                    >
                      {E220_PARITY_OPTIONS.map((parity, idx) => (
                        <SelectOption key={parity} value={String(idx)} label={parity} />
                      ))}
                    </Select>
                  </Field>

                  <Field label="Air Rate">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="Air Rate"
                      value={String(e220Draft.airRateIdx)}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      error={e220Draft.airRateIdx < 5}
                      supportingText={
                        e220Draft.airRateIdx < 5
                          ? 'Air rate below 19.2 Kbps may throttle DoorKing 19200 traffic.'
                          : undefined
                      }
                      onChange={(e) => {
                        const next = Number(e.detail.value);
                        if (Number.isFinite(next)) setE220Draft({ ...e220Draft, airRateIdx: next });
                      }}
                    >
                      {E220_AIR_RATE_OPTIONS.map((rate, idx) => (
                        <SelectOption key={rate} value={String(idx)} label={rate} />
                      ))}
                    </Select>
                  </Field>

                  <Field label="Packet Size">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="Packet Size"
                      value={String(e220Draft.packetSizeIdx)}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      onChange={(e) => {
                        const next = Number(e.detail.value);
                        if (Number.isFinite(next))
                          setE220Draft({ ...e220Draft, packetSizeIdx: next });
                      }}
                    >
                      {E220_PACKET_SIZE_OPTIONS.map((bytes, idx) => (
                        <SelectOption key={bytes} value={String(idx)} label={`${bytes} B`} />
                      ))}
                    </Select>
                  </Field>

                  <Field label="TX Power">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="TX Power"
                      value={String(e220Draft.powerIdx)}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      onChange={(e) => {
                        const next = Number(e.detail.value);
                        if (Number.isFinite(next)) setE220Draft({ ...e220Draft, powerIdx: next });
                      }}
                    >
                      {getE220PowerOptions(e220Config.capDbm).map((dbm, idx) => (
                        <SelectOption
                          key={dbm}
                          value={String(idx)}
                          label={`${dbm} dBm${idx === 0 ? ' (Max)' : ''}`}
                        />
                      ))}
                    </Select>
                  </Field>

                  <Field label="WOR Cycle">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="WOR Cycle"
                      value={String(e220Draft.worCycleIdx)}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      onChange={(e) => {
                        const next = Number(e.detail.value);
                        if (Number.isFinite(next))
                          setE220Draft({ ...e220Draft, worCycleIdx: next });
                      }}
                    >
                      {E220_WOR_CYCLE_OPTIONS.map((ms, idx) => (
                        <SelectOption key={ms} value={String(idx)} label={`${ms} ms`} />
                      ))}
                    </Select>
                  </Field>

                  <Field label="Address (0–65535)">
                    <NativeField
                      type="number"
                      min={0}
                      max={65535}
                      value={e220Draft.address}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      error={Boolean(e220Errors.address)}
                      supportingText={e220Errors.address}
                      aria-label="Address"
                      fullWidth
                      onChange={(e) =>
                        setE220Draft({ ...e220Draft, address: Number(e.target.value) })
                      }
                    />
                  </Field>

                  <Field label={`Channel (0–${e220Band.maxChannel})`}>
                    <NativeField
                      type="number"
                      min={0}
                      max={e220Band.maxChannel}
                      value={e220Draft.channel}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      error={Boolean(e220Errors.channel)}
                      supportingText={
                        e220Errors.channel ??
                        (e220LiveFreqKhz !== null
                          ? `${(e220LiveFreqKhz / 1000).toFixed(3)} MHz`
                          : undefined)
                      }
                      aria-label="Channel"
                      fullWidth
                      onChange={(e) =>
                        setE220Draft({ ...e220Draft, channel: Number(e.target.value) })
                      }
                    />
                  </Field>

                  <Field label="Encryption Key (0–65535)">
                    <NativeField
                      type="number"
                      min={0}
                      max={65535}
                      placeholder="0 = unencrypted (write-only)"
                      value={e220KeyText}
                      disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                      error={Boolean(e220Errors.key)}
                      supportingText={
                        e220Errors.key ??
                        'E220 keys are write-only (read returns 0). Re-enter your key on every Save, or leave blank for 0.'
                      }
                      aria-label="Encryption Key"
                      fullWidth
                      onChange={(e) => setE220KeyText(e.target.value)}
                    />
                  </Field>
                </div>

                <Inline gap={16} wrap>
                  <FieldRow
                    disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                    control={
                      <Switch
                        checked={e220Draft.fixedMode}
                        disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                        onChange={(e) =>
                          setE220Draft({ ...e220Draft, fixedMode: e.detail.checked })
                        }
                      />
                    }
                    label="Fixed Transmit Mode (off = Transparent)"
                  />
                  <FieldRow
                    disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                    control={
                      <Switch
                        checked={e220Draft.rssiByte}
                        disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                        onChange={(e) => setE220Draft({ ...e220Draft, rssiByte: e.detail.checked })}
                      />
                    }
                    label="Append RSSI Byte"
                  />
                  <FieldRow
                    disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                    control={
                      <Switch
                        checked={e220Draft.channelRssi}
                        disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                        onChange={(e) =>
                          setE220Draft({ ...e220Draft, channelRssi: e.detail.checked })
                        }
                      />
                    }
                    label="Channel RSSI"
                  />
                  <FieldRow
                    disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                    control={
                      <Switch
                        checked={e220Draft.lbt}
                        disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                        onChange={(e) => setE220Draft({ ...e220Draft, lbt: e.detail.checked })}
                      />
                    }
                    label="LBT"
                  />
                  <FieldRow
                    disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                    control={
                      <Switch
                        checked={e220Draft.worTx}
                        disabled={effectiveWritesDisabled || e220Loading || e220Saving}
                        onChange={(e) => setE220Draft({ ...e220Draft, worTx: e.detail.checked })}
                      />
                    }
                    label="WOR TX Mode"
                  />
                </Inline>

                {e220Draft.rssiByte && (
                  <Alert severity="error">Must be OFF for DoorKing — breaks RS-232 checksums</Alert>
                )}

                <div>
                  <Button
                    size="s"
                    variant="filled"
                    disabled={effectiveWritesDisabled || e220Loading || e220Saving || hasE220Errors}
                    onClick={onSaveE220}
                  >
                    Save to Radio
                  </Button>
                </div>
              </Stack>
            )}
          </Stack>
        </Surface>
      )}
      {detectedRadio === 'waveshare' && (
        <Surface
          level={3}
          radius="lg"
          pad={cardPad}
          style={{ minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}
        >
          <Stack gap={16}>
            <Typography as="span" variant="titleMedium" style={{ fontWeight: 600 }}>
              Waveshare (USB) Radio &amp; AT
            </Typography>
            {radioDisabledReason && <Alert severity="warning">{radioDisabledReason}</Alert>}
            {radioInfo && !readSupported && readRadioDisabledReason && (
              <Alert severity="info">{readRadioDisabledReason}</Alert>
            )}
            {effectiveBridge.radio && effectiveBridge.radio !== 'ok' && (
              <Alert severity="warning">
                Radio state is <strong>{effectiveBridge.radio}</strong>. Use Recover Radio to return
                the stick to normal stream mode.
              </Alert>
            )}
            <Inline gap={12} align="center" wrap>
              <Button
                variant={
                  effectiveBridge.radio && effectiveBridge.radio !== 'ok' ? 'filled' : 'tonal'
                }
                className="dk-tone-warning"
                disabled={effectiveRecoverDisabled || radioBusy}
                onClick={onRecoverRadio}
              >
                Recover Radio
              </Button>
              <Button
                size="s"
                variant="tonal"
                disabled={effectiveReadsDisabled || radioLoading}
                onClick={onRefreshRadio}
              >
                Refresh radio info
              </Button>
              {radioInfo && (
                <Typography as="span" variant="bodySmall" tone="muted">
                  {radioInfo.cachedAt
                    ? `Last ${radioInfo.cachedSource ?? 'set'}: ${radioInfo.cachedAt}`
                    : 'Not known yet'}
                </Typography>
              )}
            </Inline>

            <Divider />

            <Stack gap={12}>
              <Typography as="span" variant="titleSmall">
                Radio settings ({radioDiffCount} / {MAX_RADIO_CHANGES} changed)
              </Typography>
              {radioDiffTooMany && (
                <Alert severity="error">
                  At most {MAX_RADIO_CHANGES} radio fields can be changed at once.
                </Alert>
              )}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  gap: 12,
                }}
              >
                {RADIO_FIELD_SPECS.map((spec) => {
                  const val = radioDraft[spec.key];
                  const errText = radioRangeErrors[spec.key];
                  if (spec.key === 'bw') {
                    return (
                      <Field key={spec.key} label={spec.label}>
                        <Select
                          variant="filled"
                          density={fieldDensity}
                          aria-label={spec.label}
                          value={val === undefined ? EMPTY_OPTION_VALUE : String(val)}
                          disabled={effectiveRadioDisabled || radioBusy}
                          onChange={(e) => {
                            const raw = e.detail.value;
                            setRadioDraft({
                              ...radioDraft,
                              bw:
                                raw === '' || raw === EMPTY_OPTION_VALUE ? undefined : Number(raw),
                            });
                          }}
                        >
                          <SelectOption value={EMPTY_OPTION_VALUE} label="—" />
                          <SelectOption value="0" label="0 (125 kHz)" />
                          <SelectOption value="1" label="1 (250 kHz)" />
                          <SelectOption value="2" label="2 (500 kHz)" />
                        </Select>
                      </Field>
                    );
                  }
                  if (spec.key === 'lbt') {
                    return (
                      <Field key={spec.key} label={spec.label}>
                        <Select
                          variant="filled"
                          density={fieldDensity}
                          aria-label={spec.label}
                          value={val === undefined ? EMPTY_OPTION_VALUE : String(val)}
                          disabled={effectiveRadioDisabled || radioBusy}
                          onChange={(e) => {
                            const raw = e.detail.value;
                            setRadioDraft({
                              ...radioDraft,
                              lbt:
                                raw === '' || raw === EMPTY_OPTION_VALUE ? undefined : Number(raw),
                            });
                          }}
                        >
                          <SelectOption value={EMPTY_OPTION_VALUE} label="—" />
                          <SelectOption value="0" label="0 (Off)" />
                          <SelectOption value="1" label="1 (On)" />
                        </Select>
                      </Field>
                    );
                  }
                  return (
                    <Field key={spec.key} label={spec.label}>
                      <NativeField
                        type="number"
                        min={spec.min}
                        max={spec.max}
                        value={val ?? ''}
                        disabled={effectiveRadioDisabled || radioBusy}
                        error={Boolean(errText)}
                        supportingText={
                          errText ??
                          (spec.key === 'key'
                            ? 'Keep 0 — non-zero enables AES-128-CBC padding'
                            : undefined)
                        }
                        aria-label={spec.label}
                        fullWidth
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setRadioDraft({
                            ...radioDraft,
                            [spec.key]: raw === '' ? undefined : Number(raw),
                          });
                        }}
                      />
                    </Field>
                  );
                })}
              </div>
              <FieldRow
                disabled={effectiveRadioDisabled || radioBusy}
                control={
                  <Checkbox
                    checked={radioAck}
                    disabled={effectiveRadioDisabled || radioBusy}
                    onChange={(e) => setRadioAck(e.detail.checked)}
                  />
                }
                label="The radio at the gate will be changed to match"
              />
              <div>
                <Button
                  variant="filled"
                  disabled={pageDisabled || !radioSubmitAllowed}
                  onClick={onSaveRadio}
                >
                  Save radio settings
                </Button>
              </div>
            </Stack>

            <Divider />

            <Stack gap={12}>
              <Typography as="span" variant="titleSmall">
                Advanced AT commands (max 8)
              </Typography>
              <TextArea
                rows={4}
                fullWidth
                monospace
                placeholder={'AT+VER\nAT+SF?'}
                value={atText}
                disabled={effectiveRadioDisabled || radioBusy}
                error={Boolean(atText.trim()) && !atValid}
                supportingText={atSupportText}
                aria-label="Advanced AT commands"
                onChange={(e) => setAtText(e.target.value)}
              />
              <FieldRow
                disabled={effectiveRadioDisabled || radioBusy}
                control={
                  <Checkbox
                    checked={atAck}
                    disabled={effectiveRadioDisabled || radioBusy}
                    onChange={(e) => setAtAck(e.detail.checked)}
                  />
                }
                label="The radio at the gate will be changed to match"
              />
              <div>
                <Button
                  variant="tonal"
                  disabled={pageDisabled || !atSubmitAllowed}
                  onClick={onRunAt}
                >
                  Run AT commands
                </Button>
              </div>
              {atResults && atResults.length > 0 && (
                <TableContainer embedded>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Command</TableCell>
                        <TableCell header>Reply</TableCell>
                        <TableCell header>OK</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {atResults.map((row, idx) => (
                        <TableRow key={`${row.command}-${idx}`}>
                          <TableCell
                            label="Command"
                            style={{
                              fontFamily:
                                'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                            }}
                          >
                            {row.command}
                          </TableCell>
                          <TableCell
                            label="Reply"
                            style={{
                              fontFamily:
                                'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {row.reply || '—'}
                          </TableCell>
                          <TableCell label="OK">{row.ok ? 'Yes' : 'No'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          </Stack>
        </Surface>
      )}
    </Stack>
  );
}
