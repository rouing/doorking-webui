import { useState, type CSSProperties } from 'react';
import { IconButton, Select, SelectOption, Switch, TextField } from 'material/react';
import type { BoardInfo, GateSettingRow } from '../types.ts';
import { usePhone } from '../phone.ts';
import {
  FieldRow,
  ICON_SVG,
  Inline,
  NativeField,
  Stack,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { EMPTY_OPTION_VALUE } from '../panes/fields.tsx';
import { filledInputTintStyle, INVALID_BG, TogglePill } from './GroupPage.tsx';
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
} from './setting-value-1812.ts';
import type { GateSettings } from './useGateSettings.ts';

interface SchemaSettingFieldProps {
  settings: GateSettings;
  setting: GateSettingRow;
  boardInfo?: BoardInfo | null;
  maxRelays: number;
  fieldError?: string;
  compact?: boolean;
  placeholder?: string;
}

const LCD_FONT = 'ui-monospace, SFMono-Regular, Menlo, monospace';

function lcdInputStyle(maxLength: number, phone: boolean): CSSProperties {
  const width = phone
    ? '100%'
    : `min(100%, calc(${maxLength}ch + ${Math.ceil(maxLength * 0.6) + 52}px))`;
  return {
    width,
    minWidth: phone ? 0 : width,
    maxWidth: '100%',
    fontSize: '1rem',
    fontFamily: LCD_FONT,
    '--mtrl-ref-typeface-plain': LCD_FONT,
  } as CSSProperties;
}

// Field editor for all board settings using the server's kind and limits.
export function SchemaSettingField({
  settings,
  setting,
  boardInfo,
  maxRelays,
  fieldError,
  compact,
  placeholder,
}: SchemaSettingFieldProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const [revealSecret, setRevealSecret] = useState(false);
  const value = settings.current(setting);
  const invalid = fieldError ?? validateSettingValue1812(setting, value, maxRelays);
  const fwNotice = settingFirmwareNotice(setting, boardInfo);
  const bg = invalid ? INVALID_BG : settingTone(settings, setting);
  const title = invalid
    ? `${invalid}\n${settingTitle(settings, setting)}`
    : settingTitle(settings, setting);
  const helper = invalid ?? fwNotice ?? setting.help ?? undefined;
  const helperTone = invalid ? 'error' : fwNotice ? 'warning' : 'muted';
  const fillStyle = filledInputTintStyle(bg);

  if (!setting.editable) {
    return (
      <Stack gap={2} title={title}>
        <Typography variant="bodyMedium" mono tone="muted" style={{ wordBreak: 'break-word' }}>
          {value || '—'}
        </Typography>
        {fwNotice && (
          <Typography variant="labelMedium" tone="warning">
            {fwNotice}
          </Typography>
        )}
      </Stack>
    );
  }

  if (setting.secret) {
    const editValue = settings.edits[setting.key] ?? '';
    const hasSavedMask = isMaskedSecret(setting.value) && !editValue;
    return (
      <Inline gap={8} align="flex-start" wrap title={title}>
        <NativeField
          type={revealSecret ? 'text' : 'password'}
          value={isMaskedSecret(editValue) ? '' : editValue}
          placeholder={hasSavedMask ? 'Unchanged (hidden)' : undefined}
          error={Boolean(invalid)}
          supportingText={
            invalid ?? (hasSavedMask ? 'Leave blank to keep the current value.' : helper)
          }
          maxLength={setting.maxLength ?? undefined}
          autoComplete="new-password"
          aria-label={setting.name}
          disabled={pageDisabled || undefined}
          wrapperStyle={{ minWidth: 220 }}
          style={bg ? { backgroundColor: bg } : undefined}
          onChange={(event) => {
            const next = event.target.value;
            if (!shouldSubmitSecretEdit(setting, next)) {
              settings.edit(setting, '');
              return;
            }
            settings.edit(setting, next);
          }}
          trailingAction={
            <IconButton
              type="button"
              variant="standard"
              size="xs"
              disabled={pageDisabled}
              icon={revealSecret ? ICON_SVG.visibilityOff : ICON_SVG.visibility}
              aria-label={revealSecret ? `Hide ${setting.name}` : `Show ${setting.name}`}
              onClick={() => setRevealSecret((prev) => !prev)}
            />
          }
        />
      </Inline>
    );
  }

  const renderControl = () => {
    switch (setting.kind) {
      case 'bool': {
        const checked = parseBool1812(value);
        return (
          <div
            title={title}
            style={{
              backgroundColor: bg,
              borderRadius: 8,
              padding: '0 8px',
              display: 'inline-flex',
              width: 'fit-content',
            }}
          >
            <FieldRow
              disabled={pageDisabled}
              control={
                <Switch
                  checked={checked}
                  disabled={pageDisabled}
                  aria-label={setting.name}
                  onChange={(event) => settings.edit(setting, formatBool1812(event.detail.checked))}
                />
              }
              label={checked ? 'Yes' : 'No'}
            />
          </div>
        );
      }

      case 'enum': {
        const options = setting.options ?? [];
        const hasUnexpected = value !== '' && !options.some((option) => option.value === value);
        const hasEmpty = options.some((option) => option.value === '');
        const encodedValue = value === '' && hasEmpty ? EMPTY_OPTION_VALUE : value;
        return (
          <div
            title={title}
            style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, minWidth: 160 }}
          >
            <Select
              variant="filled"
              density={phone ? 'default' : 'compact'}
              value={encodedValue}
              disabled={pageDisabled}
              error={Boolean(invalid)}
              supportingText={helper}
              ariaLabel={setting.name}
              className={bg ? 'dk-input-tinted' : undefined}
              style={{ minWidth: 160, ...fillStyle }}
              onChange={(event) => {
                const next = event.detail.value ?? '';
                settings.edit(setting, next === EMPTY_OPTION_VALUE ? '' : next);
              }}
            >
              {options.map((option) => {
                const encoded = option.value === '' ? EMPTY_OPTION_VALUE : option.value;
                return <SelectOption key={encoded} value={encoded} label={option.label} />;
              })}
              {hasUnexpected && <SelectOption value={value} label={value} />}
            </Select>
          </div>
        );
      }

      case 'number': {
        const isRawByte = value.startsWith('? (');
        return (
          <NativeField
            type={isRawByte ? 'text' : 'number'}
            min={isRawByte ? undefined : setting.min}
            max={isRawByte ? undefined : setting.max}
            step={isRawByte ? undefined : 1}
            value={value}
            placeholder={placeholder}
            error={Boolean(invalid)}
            supportingText={helper}
            title={title}
            aria-label={setting.name}
            disabled={pageDisabled || undefined}
            wrapperStyle={compact ? { width: '9ch', minWidth: 0 } : { width: 140 }}
            style={{
              fontVariantNumeric: 'tabular-nums',
              ...(bg ? { backgroundColor: bg } : {}),
            }}
            onChange={(event) => settings.edit(setting, event.target.value)}
          />
        );
      }

      case 'time':
        return (
          <NativeField
            type="time"
            value={value}
            error={Boolean(invalid)}
            supportingText={helper}
            title={title}
            aria-label={setting.name}
            disabled={pageDisabled || undefined}
            wrapperStyle={compact ? { width: '12ch', minWidth: 0 } : { width: 136 }}
            style={{
              fontVariantNumeric: 'tabular-nums',
              ...(bg ? { backgroundColor: bg } : {}),
            }}
            onChange={(event) => settings.edit(setting, event.target.value)}
          />
        );

      case 'monthDay':
      case 'bitMask':
      case 'floorMask': {
        const spec =
          setting.kind === 'monthDay'
            ? { placeholder: 'M/D', width: 120, style: { fontVariantNumeric: 'tabular-nums' } }
            : setting.kind === 'bitMask'
              ? { placeholder: undefined, width: 180, style: { fontFamily: LCD_FONT } }
              : { placeholder: '1,2,3', width: 200, style: { fontVariantNumeric: 'tabular-nums' } };
        return (
          <NativeField
            type="text"
            value={value}
            placeholder={placeholder ?? spec.placeholder}
            error={Boolean(invalid)}
            supportingText={helper}
            title={title}
            aria-label={setting.name}
            disabled={pageDisabled || undefined}
            wrapperStyle={compact ? { width: '9ch', minWidth: 0 } : { width: spec.width }}
            style={{
              ...spec.style,
              ...(bg ? { backgroundColor: bg } : {}),
            }}
            onChange={(event) => settings.edit(setting, event.target.value)}
          />
        );
      }

      case 'timeRange': {
        const { start, end } = parseTimeRange1812(value);
        return (
          <Stack gap={4} title={title}>
            <Inline
              gap={8}
              align="center"
              wrap
              style={{
                backgroundColor: bg,
                borderRadius: 8,
                padding: 4,
              }}
            >
              <NativeField
                type="time"
                label="Start"
                value={start}
                error={Boolean(invalid)}
                disabled={pageDisabled || undefined}
                aria-label={`${setting.name} start time`}
                wrapperStyle={{ width: 136 }}
                style={{ fontVariantNumeric: 'tabular-nums' }}
                onChange={(event) =>
                  settings.edit(setting, formatTimeRange1812(event.target.value, end))
                }
              />
              <Typography variant="bodyMedium" tone="muted" as="span">
                to
              </Typography>
              <NativeField
                type="time"
                label="End"
                value={end}
                error={Boolean(invalid)}
                disabled={pageDisabled || undefined}
                aria-label={`${setting.name} end time`}
                wrapperStyle={{ width: 136 }}
                style={{ fontVariantNumeric: 'tabular-nums' }}
                onChange={(event) =>
                  settings.edit(setting, formatTimeRange1812(start, event.target.value))
                }
              />
              {(start || end) && (
                <IconButton
                  type="button"
                  variant="standard"
                  size="s"
                  disabled={pageDisabled}
                  icon={ICON_SVG.close}
                  aria-label={`Clear ${setting.name}`}
                  onClick={() => settings.edit(setting, '')}
                />
              )}
            </Inline>
            {helper && (
              <Typography variant="labelMedium" tone={helperTone}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'dayMask': {
        const days = parseDayMask1812(value);
        return (
          <Stack gap={4} title={title}>
            <Inline
              gap={4}
              wrap
              style={{
                backgroundColor: bg,
                borderRadius: 8,
                padding: 4,
              }}
            >
              {DAY_MASK_LETTERS.map((letter, idx) => (
                <TogglePill
                  key={DAY_MASK_NAMES[idx]}
                  label={letter}
                  active={Boolean(days[idx])}
                  ariaLabel={`${setting.name} ${DAY_MASK_NAMES[idx]}`}
                  onToggle={() => settings.edit(setting, toggleDayMask1812(value, idx))}
                />
              ))}
            </Inline>
            {helper && (
              <Typography variant="labelMedium" tone={helperTone}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'relayMask': {
        const selected = new Set(parseRelayMask1812(value, maxRelays));
        return (
          <Stack gap={4} title={title}>
            <Inline
              gap={4}
              wrap
              style={{
                backgroundColor: bg,
                borderRadius: 8,
                padding: 4,
              }}
            >
              {Array.from({ length: maxRelays }, (_, relay) => (
                <TogglePill
                  key={relay}
                  label={`R${relay}`}
                  active={selected.has(relay)}
                  ariaLabel={`${setting.name} Relay ${relay}`}
                  onToggle={() =>
                    settings.edit(setting, toggleRelayMask1812(value, relay, maxRelays))
                  }
                />
              ))}
            </Inline>
            {helper && (
              <Typography variant="labelMedium" tone={helperTone}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'date':
        return (
          <TextField
            variant="filled"
            density={phone ? 'default' : 'compact'}
            value={value}
            placeholder="MM-DD"
            error={Boolean(invalid)}
            supportingText={helper}
            title={title}
            maxlength={5}
            ariaLabel={setting.name}
            disabled={pageDisabled || undefined}
            style={{ width: 120, fontVariantNumeric: 'tabular-nums', ...fillStyle }}
            onInput={(event) => settings.edit(setting, event.detail.value)}
          />
        );

      case 'device': {
        const parsed = parseDevice1812(value);
        const typeValue = parsed.devType === '' ? EMPTY_OPTION_VALUE : parsed.devType;
        return (
          <Stack gap={4} title={title}>
            <Inline
              gap={8}
              align="center"
              wrap
              style={{
                backgroundColor: bg,
                borderRadius: 8,
                padding: 4,
              }}
            >
              <Select
                variant="filled"
                density={phone ? 'default' : 'compact'}
                label="Type"
                value={typeValue}
                disabled={pageDisabled}
                ariaLabel={`${setting.name} type`}
                style={{ minWidth: 140 }}
                onChange={(event) => {
                  const nextRaw = event.detail.value ?? '';
                  const nextType = nextRaw === EMPTY_OPTION_VALUE ? '' : nextRaw;
                  if (!nextType) {
                    settings.edit(setting, '');
                    return;
                  }
                  settings.edit(setting, formatDevice1812(nextType, parsed.deviceNumber));
                }}
              >
                <SelectOption value={EMPTY_OPTION_VALUE} label="None" />
                {DEV_TYPE_OPTIONS_1812.map((option) => (
                  <SelectOption key={option.value} value={option.value} label={option.label} />
                ))}
              </Select>
              <TextField
                variant="filled"
                density={phone ? 'default' : 'compact'}
                label="Number"
                disabled={!parsed.devType || pageDisabled || undefined}
                value={parsed.deviceNumber}
                error={Boolean(invalid)}
                inputmode="numeric"
                ariaLabel={`${setting.name} number`}
                style={{ width: 150, fontVariantNumeric: 'tabular-nums' }}
                onInput={(event) =>
                  settings.edit(setting, formatDevice1812(parsed.devType, event.detail.value))
                }
              />
            </Inline>
            {helper && (
              <Typography variant="labelMedium" tone={helperTone}>
                {helper}
              </Typography>
            )}
          </Stack>
        );
      }

      case 'text': {
        if (compact) {
          return (
            <NativeField
              type="text"
              value={value}
              placeholder={placeholder}
              error={Boolean(invalid)}
              supportingText={helper}
              title={title}
              maxLength={setting.maxLength ?? undefined}
              aria-label={setting.name}
              disabled={pageDisabled || undefined}
              wrapperStyle={{ width: '9ch', minWidth: 0 }}
              style={bg ? { backgroundColor: bg } : undefined}
              onChange={(event) => settings.edit(setting, event.target.value)}
            />
          );
        }
        const inputStyle =
          setting.maxLength && setting.group.startsWith('Display')
            ? lcdInputStyle(setting.maxLength, phone)
            : { minWidth: 200, maxWidth: 360 };
        return (
          <TextField
            variant="filled"
            density={phone ? 'default' : 'compact'}
            value={value}
            placeholder={placeholder}
            error={Boolean(invalid)}
            supportingText={helper}
            title={title}
            maxlength={setting.maxLength ?? undefined}
            ariaLabel={setting.name}
            disabled={pageDisabled || undefined}
            style={{ ...inputStyle, ...fillStyle }}
            onInput={(event) => settings.edit(setting, event.detail.value)}
          />
        );
      }
    }
  };

  return renderControl();
}
