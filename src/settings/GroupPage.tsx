import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button, IconButton } from 'material/react';
import type { GateSettingRow } from '../types.ts';
import { errorText, useDraftActions } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { isWeekdayMask } from '../lib/prefs-forms.ts';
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
import { DroppedEditsNotice } from './settings-primitives.tsx';
import type { GateSettings } from './useGateSettings.ts';

export const DAY_LETTERS: readonly string[] = DAY_MASK_LETTERS;
export const DAY_NAMES: readonly string[] = DAY_MASK_NAMES;
export const CLEAR_NOTE =
  'Clear resets settings shown on this page back to unset while keeping values that are not shown unchanged.';
const CLEAR_STALE_MESSAGE =
  'Settings changed while the Clear confirmation was open. Review the updated values and try Clear again.';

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
      className={active ? 'dk-toggle-pill dk-toggle-pill-active' : 'dk-toggle-pill'}
      disabled={isDisabled}
      role="checkbox"
      aria-checked={active}
      aria-label={ariaLabel}
      onClick={isDisabled ? undefined : () => onToggle(!active)}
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
  const unreadable = bits !== '' && !isWeekdayMask(bits);
  const noteId = useId();
  return (
    <>
      <div
        className="dk-weekday-grid"
        role="group"
        aria-label={`${labelPrefix} days`}
        aria-describedby={unreadable ? noteId : undefined}
      >
        {DAY_LETTERS.map((letter, day) => {
          const active = !unreadable && bits[day] === '1';
          return (
            <button
              key={day}
              type="button"
              className={active ? 'dk-weekday-btn dk-weekday-btn-active' : 'dk-weekday-btn'}
              disabled={isDisabled}
              role="checkbox"
              aria-checked={active}
              aria-label={`${labelPrefix} ${DAY_NAMES[day]}`}
              onClick={() => onToggle(day, !active)}
            >
              {letter}
            </button>
          );
        })}
      </div>
      {unreadable && <UnreadableValueNote id={noteId} value={bits} />}
    </>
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
 * Shows a stored value the page can't read, next to controls that all show as off or blank. Those controls' group
 * points to `id` with `aria-describedby`.
 */
export function UnreadableValueNote({ id, value }: { id: string; value: string }) {
  return (
    <Typography id={id} variant="bodySmall" tone="muted">
      Stored value {value} can&apos;t be read. It is kept until you change it here.
    </Typography>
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

export interface ClearPlanEntry {
  setting: GateSettingRow;
  value: string;
}

/**
 * Pure single source of truth for `GroupPage` Clear eligibility: includes only editable rows whose
 * scoped `clearValue(setting, currentValue)` returns a value that differs from the current draft.
 */
export function clearPlan(
  fields: readonly GateSettingRow[],
  current: (setting: GateSettingRow) => string,
  clearValue: (setting: GateSettingRow, currentValue: string) => string | undefined,
): ClearPlanEntry[] {
  const entries: ClearPlanEntry[] = [];
  for (const setting of fields) {
    if (!setting.editable) continue;
    const cur = current(setting);
    const next = clearValue(setting, cur);
    if (next !== undefined && next !== cur) entries.push({ setting, value: next });
  }
  return entries;
}

export interface ClearSnapshot {
  reply: GateSettings['reply'];
  key: string;
}

/** Captures the live settings snapshot and planned Clear targets so a mid-dialog reload or scope change invalidates Clear. */
export function buildClearSnapshot(
  reply: GateSettings['reply'],
  fields: readonly GateSettingRow[],
  current: (setting: GateSettingRow) => string,
  plan: readonly ClearPlanEntry[],
): ClearSnapshot {
  const fieldKey = fields.map((f) => `${f.key}=${current(f)}`).join('\0');
  const planKey = plan.map((e) => `${e.setting.key}=${e.value}`).join('\0');
  return { reply, key: `${fieldKey}\x1f${planKey}` };
}

/** True when the settings snapshot or planned Clear targets changed since the confirmation dialog opened. */
export function isClearSnapshotStale(origin: ClearSnapshot, latest: ClearSnapshot): boolean {
  return origin.reply !== latest.reply || origin.key !== latest.key;
}

/** Applies `latestPlan` only when the settings snapshot and clear scope are unchanged since confirmation opened. */
export function applyConfirmedClear(
  origin: ClearSnapshot,
  latest: { snapshot: ClearSnapshot; plan: readonly ClearPlanEntry[] },
  edit: (setting: GateSettingRow, value: string) => void,
): boolean {
  if (isClearSnapshotStale(origin, latest.snapshot)) return false;
  for (const { setting, value } of latest.plan) {
    edit(setting, value);
  }
  return true;
}

interface GroupPageProps {
  title: string;
  intro: ReactNode;
  settings: GateSettings;
  group: string;
  buttons?: ReactNode;
  /** Optional control placed to the left of the red Clear button in the title row (e.g. Facility Codes switch). */
  headerRight?: ReactNode;
  /** Optional notice (e.g. `<DormantValuesNote>`) rendered above the table/cards. */
  notice?: ReactNode;
  clearValue?: (setting: GateSettingRow, currentValue: string) => string | undefined;
  /** Optional custom confirmation title and body for the Clear dialog. */
  clearConfirm?: { title?: string; body?: string };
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
  notice,
  clearValue,
  clearConfirm,
  help,
  bare = false,
  children,
}: GroupPageProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const [dialog, confirm, dismiss] = useConfirm();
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
  useDraftActions({
    unsaved,
    blocked: settings.saving ? 'Saving…' : undefined,
    save,
    discard,
  });
  const plannedClear = clearValue ? clearPlan(fields, settings.current, clearValue) : [];
  const canClear = plannedClear.length > 0;
  const clearSnapshot = buildClearSnapshot(settings.reply, fields, settings.current, plannedClear);
  const latestClearRef = useRef({ snapshot: clearSnapshot, plan: plannedClear });
  latestClearRef.current = { snapshot: clearSnapshot, plan: plannedClear };
  const openClearOriginRef = useRef<ClearSnapshot | null>(null);

  const clearSnapshotKey = clearSnapshot.key;
  useEffect(() => {
    const origin = openClearOriginRef.current;
    if (!origin) return;
    if (isClearSnapshotStale(origin, { reply: settings.reply, key: clearSnapshotKey })) {
      openClearOriginRef.current = null;
      dismiss();
      setSaved('');
      setSaveError(CLEAR_STALE_MESSAGE);
    }
  }, [settings.reply, clearSnapshotKey, dismiss]);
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
    <Stack gap={isPhone ? 10 : 16}>
      {dialog}
      <Inline gap={10} align="center" justify="space-between" style={{ width: '100%' }}>
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          <Typography
            as="h1"
            variant={isPhone ? 'titleLarge' : 'headlineSmall'}
            style={{
              display: 'flex',
              alignItems: 'center',
              minWidth: 0,
              fontWeight: isPhone ? 500 : 700,
              margin: 0,
            }}
          >
            <span>{title}</span>
            {help && <HelpTip of={help} />}
          </Typography>
          {isPhone && unsaved > 0 && (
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
              onClick={async () => {
                const origin: ClearSnapshot = { ...latestClearRef.current.snapshot };
                openClearOriginRef.current = origin;
                try {
                  const confirmed = await confirm({
                    title: clearConfirm?.title ?? `Clear all ${title} settings?`,
                    body: clearConfirm?.body ?? CLEAR_NOTE,
                    action: 'Clear',
                    color: 'red',
                  });
                  if (!confirmed) return;
                  if (!applyConfirmedClear(origin, latestClearRef.current, settings.edit)) {
                    setSaved('');
                    setSaveError(CLEAR_STALE_MESSAGE);
                    return;
                  }
                  setSaved('');
                  setSaveError('');
                } finally {
                  if (openClearOriginRef.current === origin) {
                    openClearOriginRef.current = null;
                  }
                }
              }}
            >
              Clear
            </Button>
          )}
        </Inline>
      </Inline>
      {!isPhone && (
        <Typography variant="bodyMedium" tone="muted">
          {intro}
        </Typography>
      )}
      {(buttons || (!isPhone && info)) && (
        <Inline gap={8} align="center" wrap>
          {buttons}
          {!isPhone && info && (
            <Typography variant="bodyMedium" tone="muted">
              {info}
            </Typography>
          )}
        </Inline>
      )}
      {settings.reloadFailed && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>{settings.error || 'Could not reload settings.'}</span>
            <Button
              size="s"
              variant="tonal"
              onClick={() => {
                void settings.load();
              }}
            >
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      <DroppedEditsNotice
        fields={settings.droppedByReload}
        secretFields={settings.secretFields}
        lockedFields={settings.lockedByReload}
      />
      {saveError && <Alert severity="error">{saveError}</Alert>}
      {settings.reply && notice}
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
