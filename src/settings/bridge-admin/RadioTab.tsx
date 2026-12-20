import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import type {
  BridgeAtCommandResult,
  BridgeDeviceInfo,
  BridgeE220Config,
  BridgeE220WriteRequest,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../../types.ts';
import type { UsbRadioKind } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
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
  return (
    <Stack spacing={2}>
      {detectedRadio === 'sh-l1a' && e220Supported && (
        <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
          <Stack spacing={2}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              SH-L1A (USB) Radio Config
            </Typography>
            <Alert severity="info">
              Flip the SH-L1A slide switch to <strong>Config</strong>, click <strong>Read Radio</strong>, adjust settings, click <strong>Save to Radio</strong>, then flip the switch back to <strong>Data</strong>.
            </Alert>
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                size="small"
                variant="contained"
                disabled={readsDisabled || e220Loading || e220Saving}
                onClick={onReadE220}
              >
                Read Radio
              </Button>
              <Button
                size="small"
                variant="outlined"
                disabled={writesDisabled || !e220Draft || e220Loading || e220Saving}
                onClick={onApplyDoorkingPreset}
              >
                Apply DoorKing 19200 Preset
              </Button>
              {e220MatchesPreset && (
                <CheckCircleIcon
                  aria-label="DoorKing 19200 preset active"
                  sx={{ fontSize: 22, color: 'success.main', flexShrink: 0 }}
                />
              )}
              {(e220Loading || e220Saving) && <CircularProgress size={18} />}
            </Stack>

            {e220Error && <Alert severity="error">{e220Error}</Alert>}

            {e220Config && e220Draft && e220Band && (
              <Stack spacing={2}>
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Chip size="small" variant="outlined" label={`Model: ${e220Config.devType}`} />
                  <Chip size="small" variant="outlined" label={`Firmware: v${e220Config.verMajor}.${e220Config.verMinor} (${e220Config.fwCode})`} />
                  <Chip size="small" variant="outlined" label={`Band: ${e220Band.label}`} />
                  <Chip
                    size="small"
                    variant="outlined"
                    color="primary"
                    label={`Frequency: ${e220LiveFreqKhz !== null ? `${(e220LiveFreqKhz / 1000).toFixed(3)} MHz` : '—'}`}
                  />
                  <Chip size="small" variant="outlined" label={`Key: ${e220Config.keySet ? 'Set' : 'Default (0)'}`} />
                </Stack>

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Field label="UART Baud">
                    <TextField
                      select
                      size="small"
                      value={e220Draft.baudIdx}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      helperText={e220Draft.baudIdx !== 4 ? 'DoorKing requires 19200 bps.' : 'Matches DoorKing 19200'}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, baudIdx: Number(e.target.value) })}
                    >
                      {E220_BAUD_OPTIONS.map((baud, idx) => (
                        <MenuItem key={baud} value={idx}>
                          {baud === 19200 ? '19200 bps (DoorKing)' : `${baud} bps`}
                        </MenuItem>
                      ))}
                    </TextField>
                  </Field>

                  <Field label="Parity">
                    <TextField
                      select
                      size="small"
                      value={e220Draft.parityIdx}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, parityIdx: Number(e.target.value) })}
                    >
                      {E220_PARITY_OPTIONS.map((parity, idx) => (
                        <MenuItem key={parity} value={idx}>{parity}</MenuItem>
                      ))}
                    </TextField>
                  </Field>

                  <Field label="Air Rate">
                    <TextField
                      select
                      size="small"
                      value={e220Draft.airRateIdx}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      error={e220Draft.airRateIdx < 5}
                      helperText={e220Draft.airRateIdx < 5 ? 'Air rate below 19.2 Kbps may throttle DoorKing 19200 traffic.' : undefined}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, airRateIdx: Number(e.target.value) })}
                    >
                      {E220_AIR_RATE_OPTIONS.map((rate, idx) => (
                        <MenuItem key={rate} value={idx}>{rate}</MenuItem>
                      ))}
                    </TextField>
                  </Field>

                  <Field label="Packet Size">
                    <TextField
                      select
                      size="small"
                      value={e220Draft.packetSizeIdx}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, packetSizeIdx: Number(e.target.value) })}
                    >
                      {E220_PACKET_SIZE_OPTIONS.map((bytes, idx) => (
                        <MenuItem key={bytes} value={idx}>{bytes} B</MenuItem>
                      ))}
                    </TextField>
                  </Field>

                  <Field label="TX Power">
                    <TextField
                      select
                      size="small"
                      value={e220Draft.powerIdx}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, powerIdx: Number(e.target.value) })}
                    >
                      {getE220PowerOptions(e220Config.capDbm).map((dbm, idx) => (
                        <MenuItem key={dbm} value={idx}>{dbm} dBm{idx === 0 ? ' (Max)' : ''}</MenuItem>
                      ))}
                    </TextField>
                  </Field>

                  <Field label="WOR Cycle">
                    <TextField
                      select
                      size="small"
                      value={e220Draft.worCycleIdx}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, worCycleIdx: Number(e.target.value) })}
                    >
                      {E220_WOR_CYCLE_OPTIONS.map((ms, idx) => (
                        <MenuItem key={ms} value={idx}>{ms} ms</MenuItem>
                      ))}
                    </TextField>
                  </Field>

                  <Field label="Address (0–65535)">
                    <TextField
                      size="small"
                      type="number"
                      value={e220Draft.address}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      error={Boolean(e220Errors.address)}
                      helperText={e220Errors.address}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      slotProps={{ htmlInput: { min: 0, max: 65535 } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, address: Number(e.target.value) })}
                    />
                  </Field>

                  <Field label={`Channel (0–${e220Band.maxChannel})`}>
                    <TextField
                      size="small"
                      type="number"
                      value={e220Draft.channel}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      error={Boolean(e220Errors.channel)}
                      helperText={
                        e220Errors.channel
                        ?? (e220LiveFreqKhz !== null ? `${(e220LiveFreqKhz / 1000).toFixed(3)} MHz` : undefined)
                      }
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      slotProps={{ htmlInput: { min: 0, max: e220Band.maxChannel } }}
                      onChange={(e) => setE220Draft({ ...e220Draft, channel: Number(e.target.value) })}
                    />
                  </Field>

                  <Field label="Encryption Key (0–65535)">
                    <TextField
                      size="small"
                      type="number"
                      placeholder="0 = unencrypted (write-only)"
                      value={e220KeyText}
                      disabled={writesDisabled || e220Loading || e220Saving}
                      error={Boolean(e220Errors.key)}
                      helperText={e220Errors.key ?? 'E220 keys are write-only (read returns 0). Re-enter your key on every Save, or leave blank for 0.'}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      slotProps={{ htmlInput: { min: 0, max: 65535 } }}
                      onChange={(e) => setE220KeyText(e.target.value)}
                    />
                  </Field>
                </Stack>

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={<Switch size="small" checked={e220Draft.fixedMode} disabled={writesDisabled || e220Loading || e220Saving} onChange={(e) => setE220Draft({ ...e220Draft, fixedMode: e.target.checked })} />}
                    label="Fixed Transmit Mode (off = Transparent)"
                  />
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={<Switch size="small" checked={e220Draft.rssiByte} disabled={writesDisabled || e220Loading || e220Saving} onChange={(e) => setE220Draft({ ...e220Draft, rssiByte: e.target.checked })} />}
                    label="Append RSSI Byte"
                  />
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={<Switch size="small" checked={e220Draft.channelRssi} disabled={writesDisabled || e220Loading || e220Saving} onChange={(e) => setE220Draft({ ...e220Draft, channelRssi: e.target.checked })} />}
                    label="Channel RSSI"
                  />
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={<Switch size="small" checked={e220Draft.lbt} disabled={writesDisabled || e220Loading || e220Saving} onChange={(e) => setE220Draft({ ...e220Draft, lbt: e.target.checked })} />}
                    label="LBT"
                  />
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={<Switch size="small" checked={e220Draft.worTx} disabled={writesDisabled || e220Loading || e220Saving} onChange={(e) => setE220Draft({ ...e220Draft, worTx: e.target.checked })} />}
                    label="WOR TX Mode"
                  />
                </Stack>

                {e220Draft.rssiByte && (
                  <Alert severity="error">
                    Must be OFF for DoorKing — breaks RS-232 checksums
                  </Alert>
                )}

                <Box>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={writesDisabled || e220Loading || e220Saving || hasE220Errors}
                    onClick={onSaveE220}
                  >
                    Save to Radio
                  </Button>
                </Box>
              </Stack>
            )}
          </Stack>
        </Paper>
      )}
      {detectedRadio === 'waveshare' && (
        <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
          <Stack spacing={2}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Waveshare (USB) Radio &amp; AT
            </Typography>
            {radioDisabledReason && (
              <Alert severity="warning">{radioDisabledReason}</Alert>
            )}
            {radioInfo && !readSupported && readRadioDisabledReason && (
              <Alert severity="info">{readRadioDisabledReason}</Alert>
            )}
            {effectiveBridge.radio && effectiveBridge.radio !== 'ok' && (
              <Alert severity="warning">
                Radio state is <strong>{effectiveBridge.radio}</strong>. Use Recover Radio to return the stick to normal stream mode.
              </Alert>
            )}
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                variant={effectiveBridge.radio && effectiveBridge.radio !== 'ok' ? 'contained' : 'outlined'}
                color="warning"
                disabled={recoverDisabled || radioBusy}
                onClick={onRecoverRadio}
              >
                Recover Radio
              </Button>
              <Button
                size="small"
                variant="outlined"
                disabled={readsDisabled || radioLoading}
                onClick={onRefreshRadio}
              >
                Refresh radio info
              </Button>
              {radioInfo && (
                <Typography variant="caption" color="text.secondary">
                  {radioInfo.cachedAt ? `Last ${radioInfo.cachedSource ?? 'set'}: ${radioInfo.cachedAt}` : 'Not known yet'}
                </Typography>
              )}
            </Stack>

            <Divider />

            <Stack spacing={1.5}>
              <Typography variant="subtitle2">
                Radio settings ({radioDiffCount} / {MAX_RADIO_CHANGES} changed)
              </Typography>
              {radioDiffTooMany && (
                <Alert severity="error">At most {MAX_RADIO_CHANGES} radio fields can be changed at once.</Alert>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {RADIO_FIELD_SPECS.map((spec) => {
                  const val = radioDraft[spec.key];
                  const errText = radioRangeErrors[spec.key];
                  if (spec.key === 'bw') {
                    return (
                      <Field key={spec.key} label={spec.label}>
                        <TextField
                          select
                          size="small"
                          value={val ?? ''}
                          disabled={radioDisabled || radioBusy}
                          sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 140 } }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setRadioDraft({ ...radioDraft, bw: raw === '' ? undefined : Number(raw) });
                          }}
                        >
                          <MenuItem value="">—</MenuItem>
                          <MenuItem value={0}>0 (125 kHz)</MenuItem>
                          <MenuItem value={1}>1 (250 kHz)</MenuItem>
                          <MenuItem value={2}>2 (500 kHz)</MenuItem>
                        </TextField>
                      </Field>
                    );
                  }
                  if (spec.key === 'lbt') {
                    return (
                      <Field key={spec.key} label={spec.label}>
                        <TextField
                          select
                          size="small"
                          value={val ?? ''}
                          disabled={radioDisabled || radioBusy}
                          sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 120 } }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setRadioDraft({ ...radioDraft, lbt: raw === '' ? undefined : Number(raw) });
                          }}
                        >
                          <MenuItem value="">—</MenuItem>
                          <MenuItem value={0}>0 (Off)</MenuItem>
                          <MenuItem value={1}>1 (On)</MenuItem>
                        </TextField>
                      </Field>
                    );
                  }
                  return (
                    <Field key={spec.key} label={spec.label}>
                      <TextField
                        size="small"
                        type="number"
                        value={val ?? ''}
                        disabled={radioDisabled || radioBusy}
                        error={Boolean(errText)}
                        helperText={errText}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        slotProps={{ htmlInput: { min: spec.min, max: spec.max } }}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setRadioDraft({ ...radioDraft, [spec.key]: raw === '' ? undefined : Number(raw) });
                        }}
                      />
                    </Field>
                  );
                })}
              </Stack>
              <FormControlLabel
                control={<Checkbox size="small" checked={radioAck} disabled={radioDisabled || radioBusy} onChange={(e) => setRadioAck(e.target.checked)} />}
                label="The radio at the gate will be changed to match"
              />
              <Box>
                <Button variant="contained" disabled={!radioSubmitAllowed} onClick={onSaveRadio}>
                  Save radio settings
                </Button>
              </Box>
            </Stack>

            <Divider />

            <Stack spacing={1.5}>
              <Typography variant="subtitle2">Advanced AT commands (max 8)</Typography>
              <TextField
                multiline
                fullWidth
                minRows={3}
                maxRows={8}
                placeholder={'AT+VER\nAT+SF?'}
                value={atText}
                disabled={radioDisabled || radioBusy}
                error={Boolean(atText.trim()) && !atValid}
                helperText={
                  atText.trim()
                    ? atListError ?? (atFirstError ? `Line ${atFirstError.index + 1}: ${atFirstError.reason}` : `${atValidCount} valid command(s)`)
                    : 'Enter 1 to 8 RC-9 AT commands, one per line.'
                }
                onChange={(e) => setAtText(e.target.value)}
              />
              <FormControlLabel
                control={<Checkbox size="small" checked={atAck} disabled={radioDisabled || radioBusy} onChange={(e) => setAtAck(e.target.checked)} />}
                label="The radio at the gate will be changed to match"
              />
              <Box>
                <Button variant="outlined" disabled={!atSubmitAllowed} onClick={onRunAt}>
                  Run AT commands
                </Button>
              </Box>
              {atResults && atResults.length > 0 && (
                <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Command</TableCell>
                        <TableCell>Reply</TableCell>
                        <TableCell>OK</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {atResults.map((row, idx) => (
                        <TableRow key={`${row.command}-${idx}`}>
                          <TableCell sx={{ fontFamily: 'monospace' }}>{row.command}</TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>{row.reply || '—'}</TableCell>
                          <TableCell>{row.ok ? 'Yes' : 'No'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
            </Stack>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
