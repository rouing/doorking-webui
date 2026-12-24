import { useState, type CSSProperties, type ReactNode } from 'react';
import { Button, IconButton } from 'material/react';
import type { GateSettingRow } from '../types.ts';
import { errorText, useDraftActions } from '../api.ts';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  DataTable,
  ICON_SVG,
  Inline,
  NativeField,
  Stack,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  usePageDisabled,
  type StatusChipTone,
} from '../ui/index.ts';
import { DAY_MASK_LETTERS, DAY_MASK_NAMES } from './setting-value-1812.ts';
import type { GateSettings } from './useGateSettings.ts';

export const DAY_LETTERS: readonly string[] = DAY_MASK_LETTERS;
export const DAY_NAMES: readonly string[] = DAY_MASK_NAMES;
export const CLEAR_NOTE = 'Clear sets every setting on this page back to unset.'; // the gate stores relays 0-18; values for the others are kept unchanged

export const UNSAVED_BG = 'color-mix(in srgb, var(--mtrl-sys-color-primary) 14%, transparent)';
export const PENDING_BG = 'color-mix(in srgb, var(--mtrl-sys-color-success) 14%, transparent)';
export const INVALID_BG = 'color-mix(in srgb, var(--mtrl-sys-color-error) 16%, transparent)';

/** Layer a translucent status tint over a `<Surface level={1}>` without replacing its opaque background color. */
export function cardTintStyle(bg: string | undefined): CSSProperties | undefined {
  return bg ? { backgroundImage: `linear-gradient(${bg}, ${bg})` } : undefined;
}

/** Blend a translucent status tint against the filled input surface so Material text fields and selects stay opaque. */
export function filledInputTintStyle(bg: string | undefined): CSSProperties | undefined {
  if (!bg) return undefined;
  const opaque = bg.replace(
    'transparent',
    'var(--dk-input-bg, var(--mtrl-sys-color-surface-container-lowest))',
  );
  return {
    '--dk-input-tint': opaque,
    '--mtrl-text-field-filled-color': opaque,
    '--mtrl-text-field-error-fill': opaque,
  } as CSSProperties;
}

/**
 * How rowState judges a row: edited / pending override what the fields say (rows that also show relay columns);
 * pendingText is the status of a saved, unsent row.
 */
interface RowStateOptions {
  edited?: boolean;
  pending?: boolean;
  pendingText?: string;
}

/**
 * Row colour and status of a group of settings: blue = unsaved edit, green = saved but not sent to the gate.
 *
 * @param settings - Settings map or configuration.
 * @param fields - Field names or field updates.
 * @param [options] - Options object.
 * @param [options.edited] - Edited.
 * @param [options.pending] - Pending.
 * @param [options.pendingText] - Pending text.
 * @returns Operation result.
 */
export function rowState(
  settings: GateSettings,
  fields: (GateSettingRow | undefined)[],
  { edited, pending, pendingText = 'not sent' }: RowStateOptions = {},
) {
  const list = fields.filter((field): field is GateSettingRow => Boolean(field));
  const isEdited = edited ?? list.some((setting) => setting.key in settings.edits);
  const isPending =
    !isEdited && (pending ?? list.some((setting) => setting.value !== setting.gate));
  return {
    style: { background: isEdited ? UNSAVED_BG : isPending ? PENDING_BG : undefined },
    status: isEdited ? 'unsaved' : isPending ? pendingText : '',
  };
}

/** Shared status pill descriptor for Board Settings cards (Hold Open, Security Levels, Holidays, Facility Codes). */
export function settingStatusPill({
  edited,
  pending,
  active,
  custom = false,
}: {
  edited: boolean;
  pending: boolean;
  active: boolean;
  custom?: boolean;
}): { label: string; tone: StatusChipTone } {
  if (edited) return { label: 'Unsaved', tone: 'primary' };
  if (pending) return { label: 'Not sent', tone: 'success' };
  if (!active) return { label: 'Unused', tone: 'neutral' };
  if (custom) return { label: 'Custom', tone: 'primary' };
  return { label: 'Active', tone: 'success' };
}

interface BoxProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
  help?: string;
  ariaLabel?: string;
}

/**
 * Lightweight light-DOM checkbox (`.dk-checkbox`) with an optional label and "?" tip (`help`: a key in HELP).
 * Avoids mounting hundreds of Shadow DOM checkboxes in dense relay/elevator matrix tables.
 *
 * @param props - Component props.
 * @param props.checked - Checked.
 * @param props.onChange - Callback invoked when the value changes.
 * @param props.disabled - Whether the control is disabled.
 * @param props.label - Display label.
 * @param props.help - A key in HELP.
 * @param props.ariaLabel - Accessible label when rendered without visible text or with a short letter label.
 * @returns Rendered React element.
 */
export function Box({ checked, onChange, disabled, label, help, ariaLabel }: BoxProps) {
  const pageDisabled = usePageDisabled();
  const isDisabled = Boolean(disabled || pageDisabled);
  const box = (
    <input
      type="checkbox"
      className="dk-checkbox"
      checked={checked}
      disabled={isDisabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
  if (!label) return box;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <label
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: '0.875rem',
          cursor: isDisabled ? 'default' : 'pointer',
          opacity: isDisabled ? 0.6 : undefined,
        }}
      >
        {box}
        <span>{label}</span>
      </label>
      {help && <HelpTip of={help} />}
    </span>
  );
}

interface TogglePillProps {
  label: string;
  active: boolean;
  ariaLabel: string;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}

/** Compact clickable toggle pill used for day-of-week and relay bitmasks on schedule and APB cards. */
export function TogglePill({
  label,
  active,
  ariaLabel,
  disabled = false,
  onToggle,
}: TogglePillProps) {
  const pageDisabled = usePageDisabled();
  const isDisabled = disabled || pageDisabled;
  return (
    <button
      type="button"
      disabled={isDisabled}
      role="checkbox"
      aria-checked={active}
      aria-label={ariaLabel}
      onClick={isDisabled ? undefined : () => onToggle(!active)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 32,
        height: 28,
        padding: '0 10px',
        borderRadius: 9999,
        border: 'none',
        fontFamily: 'inherit',
        fontSize: '0.8125rem',
        fontWeight: active ? 700 : 500,
        cursor: isDisabled ? 'default' : 'pointer',
        opacity: isDisabled ? 0.5 : 1,
        backgroundColor: active
          ? 'var(--mtrl-sys-color-primary-container)'
          : 'var(--mtrl-sys-color-surface-container-highest)',
        color: active
          ? 'var(--mtrl-sys-color-on-primary-container)'
          : 'var(--mtrl-sys-color-on-surface-variant)',
        transition: 'background-color 140ms ease, color 140ms ease',
      }}
    >
      {label}
    </button>
  );
}

/** Compact single-row 7-day toggle grid matching Android's `WeekdayToggleRow` (never wraps Saturday). */
export function WeekdayRow({
  bits,
  labelPrefix,
  disabled = false,
  onToggle,
}: {
  bits: string;
  labelPrefix: string;
  disabled?: boolean;
  onToggle: (dayIndex: number, next: boolean) => void;
}) {
  const pageDisabled = usePageDisabled();
  const isDisabled = disabled || pageDisabled;
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
        gap: 4,
        width: '100%',
      }}
    >
      {DAY_LETTERS.map((letter, day) => {
        const active = bits[day] === '1';
        return (
          <button
            key={day}
            type="button"
            disabled={isDisabled}
            role="checkbox"
            aria-checked={active}
            aria-label={`${labelPrefix} ${DAY_NAMES[day]}`}
            onClick={() => onToggle(day, !active)}
            style={{
              height: 36,
              border: 'none',
              borderRadius: 10,
              fontFamily: 'inherit',
              fontSize: '0.75rem',
              fontWeight: active ? 700 : 500,
              cursor: isDisabled ? 'default' : 'pointer',
              opacity: isDisabled ? 0.5 : 1,
              backgroundColor: active
                ? 'var(--mtrl-sys-color-primary-container)'
                : 'var(--mtrl-sys-color-surface-container-highest)',
              color: active
                ? 'var(--mtrl-sys-color-on-primary-container)'
                : 'var(--mtrl-sys-color-on-surface-variant)',
              transition: 'background-color 140ms ease, color 140ms ease',
            }}
          >
            {letter}
          </button>
        );
      })}
    </div>
  );
}

interface TimeBoxProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  ariaLabel?: string;
  fullWidth?: boolean;
}

/**
 * Native time input (displays 12-hour AM/PM in US locales while storing 24-hour "HH:MM" for the gate).
 * Renders via `NativeField` with an optional clear button on Board Settings cards.
 */
export function TimeBox({ label, value, onChange, ariaLabel, fullWidth = false }: TimeBoxProps) {
  const pageDisabled = usePageDisabled();
  const wrapperStyle: CSSProperties = fullWidth ? { flex: 1, minWidth: 0 } : { minWidth: 0 };
  return (
    <NativeField
      type="time"
      label={label}
      aria-label={ariaLabel || label}
      value={value}
      disabled={pageDisabled || undefined}
      fullWidth={fullWidth}
      wrapperStyle={wrapperStyle}
      style={{ fontVariantNumeric: 'tabular-nums' }}
      onChange={(event) => onChange(event.target.value)}
      trailingAction={
        value && !pageDisabled ? (
          <IconButton
            type="button"
            variant="standard"
            size="xs"
            aria-label={`Clear ${label || 'time'}`}
            icon={ICON_SVG.close}
            onClick={() => onChange('')}
          />
        ) : undefined
      }
    />
  );
}

/**
 * A string of '0'/'1' flags with position i set to on.
 *
 * @param bits - `string` value.
 * @param i - `number` value.
 * @param on - `boolean` value.
 * @returns Operation result.
 */
export const setBit = (bits: string, i: number, on: boolean) => {
  const flags = [...bits.padEnd(i + 1, '0')];
  flags[i] = on ? '1' : '0';
  return flags.join('');
};

interface GroupPageProps {
  title: string;
  intro: ReactNode;
  settings: GateSettings;
  group: string;
  buttons?: ReactNode;
  /** Optional control placed to the left of the red Clear button in the title row (e.g. Facility Codes switch). */
  headerRight?: ReactNode;
  clearValue?: (setting: GateSettingRow) => string | undefined;
  help?: string;
  /** When true, renders `children` directly instead of wrapping in a `<TableContainer><DataTable>`. */
  bare?: boolean;
  children: ReactNode;
}

export function GroupPage({
  title,
  intro,
  settings,
  group,
  buttons,
  headerRight,
  clearValue,
  help,
  bare = false,
  children,
}: GroupPageProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const [saved, setSaved] = useState('');
  const [saveError, setSaveError] = useState('');
  const fields = settings.fields.filter((setting) => setting.group === group);
  const unsaved = Object.keys(settings.edits).length;
  const pending = fields.filter((setting) => setting.value !== setting.gate).length;
  const save = async () => {
    if (settings.saving) return;
    setSaveError('');
    try {
      const result = await settings.save();
      if (!result) return;
      setSaved(
        `Saved to working copy. Changed block(s): ${result.changedBlocks.join(', ') || 'none'}`,
      );
    } catch (err) {
      setSaved('');
      setSaveError(`Save failed: ${errorText(err)}`);
    }
  };
  const discard = () => {
    settings.discard();
    setSaved('');
    setSaveError('');
  };
  useDraftActions({ unsaved, blocked: settings.saving ? 'Saving…' : undefined, save, discard });
  const canClear = Boolean(
    clearValue &&
    fields.some((setting) => {
      const v = clearValue(setting);
      return v !== undefined && settings.current(setting) !== v;
    }),
  );
  const info = !settings.reply
    ? ''
    : settings.saving
      ? 'Saving…'
      : saved && !unsaved
        ? saved
        : [
            unsaved ? `${unsaved} unsaved change(s)` : '',
            pending ? `${pending} saved, not sent` : '',
          ]
            .filter(Boolean)
            .join(' · ');
  return (
    <Stack gap={phone ? 10 : 16}>
      <Inline gap={10} align="center" justify="space-between" style={{ width: '100%' }}>
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          <Typography
            as="h1"
            variant={phone ? 'titleLarge' : 'headlineSmall'}
            style={{
              display: 'flex',
              alignItems: 'center',
              minWidth: 0,
              fontWeight: phone ? 500 : 700,
              margin: 0,
            }}
          >
            <span>{title}</span>
            {help && <HelpTip of={help} />}
          </Typography>
          {phone && unsaved > 0 && (
            <Typography variant="labelMedium" tone="primary">
              {unsaved} unsaved change(s) — tap Gate tab to Save or Discard.
            </Typography>
          )}
        </Stack>
        <Inline gap={8} align="center" style={{ flexShrink: 0 }}>
          {headerRight}
          {clearValue && (
            <Button
              size="s"
              variant="filled"
              className="dk-tone-error"
              disabled={!canClear || settings.saving || pageDisabled}
              onClick={() => {
                for (const setting of fields) {
                  const v = clearValue(setting);
                  if (v !== undefined) settings.edit(setting, v);
                }
                setSaved('');
                setSaveError('');
              }}
            >
              Clear
            </Button>
          )}
        </Inline>
      </Inline>
      {!phone && (
        <Typography variant="bodyMedium" tone="muted">
          {intro}
        </Typography>
      )}
      {(buttons || (!phone && info)) && (
        <Inline gap={8} align="center" wrap>
          {buttons}
          {!phone && info && (
            <Typography variant="bodyMedium" tone="muted">
              {info}
            </Typography>
          )}
        </Inline>
      )}
      {!settings.reply && settings.error && <Alert severity="error">{settings.error}</Alert>}
      {saveError && <Alert severity="error">{saveError}</Alert>}
      {settings.reply &&
        fields.length > 0 &&
        (bare ? (
          children
        ) : (
          <TableContainer style={{ width: 'fit-content', maxWidth: '100%' }}>
            <DataTable>{children}</DataTable>
          </TableContainer>
        ))}
    </Stack>
  );
}

interface HeadProps {
  cols: string[];
}

/**
 * Header row of plain column labels.
 *
 * @param props - Component props.
 * @param props.cols - Table column definitions.
 * @returns Rendered React element.
 */
export function Head({ cols }: HeadProps) {
  return (
    <TableHead>
      <TableRow>
        {cols.map((column, i) => (
          <TableCell key={i} header>
            {column}
          </TableCell>
        ))}
      </TableRow>
    </TableHead>
  );
}
