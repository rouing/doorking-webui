import { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import type { BoardInfo, GateSettingRow } from '../types.ts';
import { INVALID_BG } from './GroupPage.tsx';
import { settingTitle, settingTone } from './SettingsBar.tsx';
import {
  DAY_MASK_LETTERS,
  DAY_MASK_NAMES,
  DEV_TYPE_OPTIONS_1812,
  formatBool1812,
  formatDevice1812,
  formatTimeRange1812,
  isMaskedSecret,
  parseBool1812,
  parseDayMask1812,
  parseDevice1812,
  parseRelayMask1812,
  parseTimeRange1812,
  settingFirmwareNotice,
  shouldSubmitSecretEdit,
  toggleDayMask1812,
  toggleRelayMask1812,
  validateSettingValue1812,
} from './settingValue1812.ts';
import type { GateSettings } from './useGateSettings.ts';

interface SchemaSettingFieldProps {
  settings: GateSettings;
  setting: GateSettingRow;
  boardInfo?: BoardInfo | null;
  maxRelays?: number;
  clashInvalid?: string;
}

// Generic schema-driven field editor for GateSettingRow entries that carry a `kind`.
export function SchemaSettingField({
  settings,
  setting,
  boardInfo,
  maxRelays = 8,
  clashInvalid,
}: SchemaSettingFieldProps) {
  const [revealSecret, setRevealSecret] = useState(false);
  const value = settings.current(setting);
  const invalid = validateSettingValue1812(setting, value, maxRelays) ?? clashInvalid;
  const fwNotice = settingFirmwareNotice(setting, boardInfo);
  const bg = invalid ? INVALID_BG : settingTone(settings, setting);
  const title = invalid ? `${invalid}\n${settingTitle(settings, setting)}` : settingTitle(settings, setting);
  const helper = invalid ?? fwNotice ?? setting.help ?? undefined;

  if (!setting.editable) {
    return (
      <Stack spacing={0.25} title={title}>
        <Typography
          variant="body2"
          sx={{
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            color: 'text.secondary',
            wordBreak: 'break-word',
          }}
        >
          {value || '—'}
        </Typography>
        {fwNotice && (
          <Typography variant="caption" color="warning.main">
            {fwNotice}
          </Typography>
        )}
      </Stack>
    );
  }

  if (setting.secret) {
    const masked = isMaskedSecret(value);
    const hasOriginalSecret = isMaskedSecret(setting.value) || Boolean(setting.value);
    const isCleared = setting.key in settings.edits && value === '' && hasOriginalSecret;
    return (
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <TextField
          size="small"
          type={revealSecret ? 'text' : 'password'}
          value={masked ? '' : value}
          placeholder={isCleared ? 'Cleared (will remove on save)' : masked ? 'Unchanged (hidden)' : undefined}
          error={Boolean(invalid)}
          helperText={invalid ?? (isCleared ? 'Secret will be cleared when saved.' : masked ? 'Leave blank to keep the current value.' : helper)}
          title={title}
          slotProps={{
            htmlInput: {
              maxLength: setting.maxLength ?? undefined,
              autoComplete: 'new-password',
              'aria-label': setting.name,
              'aria-invalid': Boolean(invalid) || undefined,
            },
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    size="small"
                    aria-label={revealSecret ? `Hide ${setting.name}` : `Show ${setting.name}`}
                    onClick={() => setRevealSecret((prev) => !prev)}
                    edge="end"
                  >
                    {revealSecret ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
          sx={{
            minWidth: 220,
            '& .MuiInputBase-root': { backgroundColor: bg },
            '& .MuiFormHelperText-root': { mx: 0 },
          }}
          onChange={(event) => {
            const next = event.target.value;
            if (!shouldSubmitSecretEdit(setting, next)) {
              settings.edit(setting, setting.value);
              return;
            }
            if (!next && !isCleared) {
              settings.edit(setting, setting.value);
              return;
            }
            settings.edit(setting, next);
          }}
        />
        {hasOriginalSecret && (
          <Button
            size="small"
            variant="outlined"
            color={isCleared ? 'inherit' : 'warning'}
            aria-label={isCleared ? `Keep ${setting.name}` : `Clear ${setting.name}`}
            onClick={() => settings.edit(setting, isCleared ? setting.value : '')}
            sx={{ mt: 0.25 }}
          >
            {isCleared ? 'Undo' : 'Clear'}
          </Button>
        )}
      </Stack>
    );
  }

  const renderControl = () => {
    switch (setting.kind) {
      case 'bool': {
        const checked = parseBool1812(value);
        return (
          <Box sx={{ backgroundColor: bg, borderRadius: 1, px: 1, display: 'inline-flex', width: 'fit-content' }} title={title}>
            <FormControlLabel
              sx={{ mr: 0 }}
              control={
                <Switch
                  size="small"
                  checked={checked}
                  slotProps={{ input: { 'aria-label': setting.name } }}
                  onChange={(_, next) => settings.edit(setting, formatBool1812(next))}
                />
              }
              label={<Typography variant="body2">{checked ? 'Yes' : 'No'}</Typography>}
            />
          </Box>
        );
      }

      case 'enum': {
        const options = setting.options ?? [];
        const hasUnexpected = value !== '' && !options.some((option) => option.value === value);
        return (
          <FormControl size="small" error={Boolean(invalid)} title={title} sx={{ minWidth: 160 }}>
            <Select
              displayEmpty
              value={value}
              inputProps={{ 'aria-label': setting.name, 'aria-invalid': Boolean(invalid) || undefined }}
              sx={{ backgroundColor: bg }}
              onChange={(event) => settings.edit(setting, String(event.target.value))}
            >
              {options.map((option) => (
                <MenuItem key={option.value} value={option.value}>
                  {option.label}
                </MenuItem>
              ))}
              {hasUnexpected && <MenuItem value={value}>{value}</MenuItem>}
            </Select>
            {helper && <FormHelperText sx={{ mx: 0, color: !invalid && fwNotice ? 'warning.main' : undefined }}>{helper}</FormHelperText>}
          </FormControl>
        );
      }

      case 'number':
        return (
          <TextField
            size="small"
            type="number"
            value={value}
            error={Boolean(invalid)}
            helperText={helper}
            title={title}
            slotProps={{
              htmlInput: {
                min: setting.min,
                max: setting.max,
                step: 1,
                'aria-label': setting.name,
                'aria-invalid': Boolean(invalid) || undefined,
              },
              formHelperText: {
                sx: { mx: 0, color: !invalid && fwNotice ? 'warning.main' : undefined },
              },
            }}
            sx={{
              width: 140,
              '& .MuiInputBase-root': { backgroundColor: bg },
              '& .MuiInputBase-input': { fontVariantNumeric: 'tabular-nums' },
            }}
            onChange={(event) => settings.edit(setting, event.target.value)}
          />
        );

      case 'timeRange': {
        const { start, end } = parseTimeRange1812(value);
        return (
          <Stack spacing={0.5} title={title}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', backgroundColor: bg, borderRadius: 1, p: 0.5 }}>
              <TextField
                size="small"
                type="time"
                label="Start"
                value={start}
                error={Boolean(invalid)}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: { 'aria-label': `${setting.name} start time` },
                }}
                sx={{ width: 136 }}
                onChange={(event) => settings.edit(setting, formatTimeRange1812(event.target.value, end))}
              />
              <Typography variant="body2" color="text.secondary">to</Typography>
              <TextField
                size="small"
                type="time"
                label="End"
                value={end}
                error={Boolean(invalid)}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: { 'aria-label': `${setting.name} end time` },
                }}
                sx={{ width: 136 }}
                onChange={(event) => settings.edit(setting, formatTimeRange1812(start, event.target.value))}
              />
              {(start || end) && (
                <IconButton
                  size="small"
                  aria-label={`Clear ${setting.name}`}
                  onClick={() => settings.edit(setting, '')}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
            {helper && (
              <Typography variant="caption" color={invalid ? 'error' : fwNotice ? 'warning.main' : 'text.secondary'}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'dayMask': {
        const days = parseDayMask1812(value);
        return (
          <Stack spacing={0.5} title={title}>
            <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', backgroundColor: bg, borderRadius: 1, p: 0.5 }}>
              {DAY_MASK_LETTERS.map((letter, idx) => (
                <Chip
                  key={DAY_MASK_NAMES[idx]}
                  size="small"
                  label={letter}
                  color={days[idx] ? 'primary' : 'default'}
                  variant={days[idx] ? 'filled' : 'outlined'}
                  clickable
                  role="checkbox"
                  aria-checked={days[idx]}
                  aria-label={`${setting.name} ${DAY_MASK_NAMES[idx]}`}
                  onClick={() => settings.edit(setting, toggleDayMask1812(value, idx))}
                  sx={{ minWidth: 32, fontWeight: days[idx] ? 700 : 500 }}
                />
              ))}
            </Stack>
            {helper && (
              <Typography variant="caption" color={invalid ? 'error' : fwNotice ? 'warning.main' : 'text.secondary'}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'relayMask': {
        const selected = new Set(parseRelayMask1812(value, maxRelays));
        return (
          <Stack spacing={0.5} title={title}>
            <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', backgroundColor: bg, borderRadius: 1, p: 0.5 }}>
              {Array.from({ length: maxRelays }, (_, relay) => {
                const active = selected.has(relay);
                return (
                  <Chip
                    key={relay}
                    size="small"
                    label={`R${relay}`}
                    color={active ? 'primary' : 'default'}
                    variant={active ? 'filled' : 'outlined'}
                    clickable
                    role="checkbox"
                    aria-checked={active}
                    aria-label={`${setting.name} Relay ${relay}`}
                    onClick={() => settings.edit(setting, toggleRelayMask1812(value, relay, maxRelays))}
                    sx={{ fontWeight: active ? 700 : 500 }}
                  />
                );
              })}
            </Stack>
            {helper && (
              <Typography variant="caption" color={invalid ? 'error' : fwNotice ? 'warning.main' : 'text.secondary'}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'date':
        return (
          <TextField
            size="small"
            value={value}
            placeholder="MM-DD"
            error={Boolean(invalid)}
            helperText={helper}
            title={title}
            slotProps={{
              htmlInput: {
                maxLength: 5,
                'aria-label': setting.name,
                'aria-invalid': Boolean(invalid) || undefined,
              },
              formHelperText: {
                sx: { mx: 0, color: !invalid && fwNotice ? 'warning.main' : undefined },
              },
            }}
            sx={{
              width: 120,
              '& .MuiInputBase-root': { backgroundColor: bg },
              '& .MuiInputBase-input': { fontVariantNumeric: 'tabular-nums' },
            }}
            onChange={(event) => settings.edit(setting, event.target.value)}
          />
        );

      case 'device': {
        const parsed = parseDevice1812(value);
        return (
          <Stack spacing={0.5} title={title}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', backgroundColor: bg, borderRadius: 1, p: 0.5 }}>
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <InputLabel id={`${setting.key}-type-label`}>Type</InputLabel>
                <Select
                  labelId={`${setting.key}-type-label`}
                  label="Type"
                  value={parsed.devType}
                  inputProps={{ 'aria-label': `${setting.name} type` }}
                  onChange={(event) => {
                    const nextType = String(event.target.value);
                    if (!nextType) {
                      settings.edit(setting, '');
                      return;
                    }
                    settings.edit(setting, formatDevice1812(nextType, parsed.deviceNumber));
                  }}
                >
                  <MenuItem value="">None</MenuItem>
                  {DEV_TYPE_OPTIONS_1812.map((option) => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField
                size="small"
                type="text"
                label="Number"
                disabled={!parsed.devType}
                value={parsed.deviceNumber}
                error={Boolean(invalid)}
                slotProps={{
                  htmlInput: {
                    inputMode: 'numeric',
                    'aria-label': `${setting.name} number`,
                  },
                }}
                sx={{ width: 150, '& .MuiInputBase-input': { fontVariantNumeric: 'tabular-nums' } }}
                onChange={(event) => settings.edit(setting, formatDevice1812(parsed.devType, event.target.value))}
              />
            </Stack>
            {helper && (
              <Typography variant="caption" color={invalid ? 'error' : fwNotice ? 'warning.main' : 'text.secondary'}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'text':
      default:
        return (
          <TextField
            size="small"
            value={value}
            error={Boolean(invalid)}
            helperText={helper}
            title={title}
            slotProps={{
              htmlInput: {
                maxLength: setting.maxLength ?? undefined,
                'aria-label': setting.name,
                'aria-invalid': Boolean(invalid) || undefined,
              },
              formHelperText: {
                sx: { mx: 0, color: !invalid && fwNotice ? 'warning.main' : undefined },
              },
            }}
            sx={{
              minWidth: 200,
              maxWidth: 360,
              '& .MuiInputBase-root': { backgroundColor: bg },
            }}
            onChange={(event) => settings.edit(setting, event.target.value)}
          />
        );
    }
  };

  return renderControl();
}
