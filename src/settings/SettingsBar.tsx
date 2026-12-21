import { useState, type CSSProperties } from 'react';
import { TextField } from 'material/react';
import type { GateSettingRow } from '../types.ts';
import { errorText, useDraftActions, type GateApi } from '../api.ts';
import { ConflictList } from '../panes/WorkingCopyBar.tsx';
import { usePhone } from '../phone.ts';
import { Alert, Stack, Typography, usePageDisabled } from '../ui/index.ts';
import { filledInputTintStyle, INVALID_BG, PENDING_BG, UNSAVED_BG } from './GroupPage.tsx';
import { gsShow, type GateSettings } from './useGateSettings.ts';

const HINTS: [string, string][] = [['holiday', 'MM/DD'], ['Tone', '1-9'], ['EntryCodeRange', '0000'], ['outsideLineDigit', '0-9']];

/**
 * Background of a setting: blue = unsaved edit, green = saved in the working copy but not sent to the gate.
 *
 * @param settings - Settings map or configuration.
 * @param setting - `GateSettingRow` value.
 * @returns Operation result.
 */
export function settingTone(settings: GateSettings, setting: GateSettingRow) {
  return setting.key in settings.edits ? UNSAVED_BG : setting.value !== setting.gate ? PENDING_BG : undefined;
}

/**
 * Setting title.
 *
 * @param settings - Settings map or configuration.
 * @param setting - `GateSettingRow` value.
 * @returns Operation result.
 */
export function settingTitle(settings: GateSettings, setting: GateSettingRow) {
  const edited = setting.key in settings.edits;
  const pending = setting.value !== setting.gate;
  const is1812 = Boolean(setting.kind) || Boolean(settings.reply?.cache.files.some((file) => file.name === 'data1812.bin'));
  const fileName = is1812 ? 'data1812.bin' : 'names.bin';
  return `${setting.name}\nGate (pulled): ${gsShow(setting.gate)}${pending ? `\nWorking copy (saved, not sent): ${gsShow(setting.value)}` : ''}`
    + `${edited ? `\nYour change (unsaved): ${gsShow(settings.edits[setting.key])}` : ''}`
    + `\n${fileName} offset 0x${setting.offset.toString(16)}${setting.editable ? '' : ' (read-only)'}`;
}

interface SettingInputProps {
  settings: GateSettings;
  setting: GateSettingRow;
  invalid?: string;
}

/**
 * One input for a gate setting, coloured and with hover text as above. Text settings (display messages) are wide
 * enough for the most characters the gate accepts (in a fixed-width font, like the gate's LCD) and stop at it.
 * invalid: a reason the value can't be saved (red, shown visibly below the field and in the hover text).
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.setting - Setting.
 * @param props.invalid - Optional validation message blocking save (shown in red and tooltip).
 * @returns Rendered React element.
 */
export function SettingInput({ settings, setting, invalid }: SettingInputProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const max = setting.maxLength;
  const lcdWidth = !phone && max ? `min(100%, calc(${max}ch + ${Math.ceil(max * 0.6) + 52}px))` : undefined;
  const width = phone && max
    ? '100%'
    : lcdWidth
      ?? (setting.editable
        ? '9ch'
        : `calc(${Math.max(9, settings.current(setting).length)}ch + 28px)`);
  const bg = invalid ? INVALID_BG : settingTone(settings, setting);
  const style = {
    width,
    minWidth: phone && max ? 0 : (lcdWidth ?? width),
    maxWidth: '100%',
    flexShrink: phone && max ? 1 : 0,
    opacity: setting.editable ? undefined : 0.7,
    ...filledInputTintStyle(bg),
    ...(max ? {
      fontSize: '1rem',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      '--mtrl-ref-typeface-plain': 'ui-monospace, SFMono-Regular, Menlo, monospace',
    } : {}),
  } as CSSProperties;

  return (
    <TextField
      variant="filled"
      density={phone ? 'default' : 'compact'}
      value={settings.current(setting)}
      error={Boolean(invalid)}
      supportingText={invalid}
      title={invalid ? `${invalid}\n${settingTitle(settings, setting)}` : settingTitle(settings, setting)}
      placeholder={HINTS.find(([k]) => setting.key.includes(k))?.[1] || ''}
      className={max ? 'lcd-input' : undefined}
      readonly={!setting.editable || undefined}
      disabled={pageDisabled || undefined}
      maxlength={max ?? undefined}
      ariaLabel={setting.name}
      style={style}
      onInput={(event) => settings.edit(setting, event.detail.value)}
    />
  );
}

/** The outcome of the bar's last action. */
interface Result { title: string; lines: string[]; color: 'blue' | 'red' }

interface SettingsBarProps {
  settings: GateSettings;
  gapi: GateApi;
  onReload: () => Promise<void> | void;
  blocked?: string;
}

/**
 * Save / Discard for the gate settings, the working copy's state and the result of the last action (Reset to gate and
 * Send to gate are in the sidebar's gate connection). blocked: why the edits can't be saved yet (Save is disabled).
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onReload - Callback to reload the gate data.
 * @param props.blocked - Optional reason preventing Save (disables the Save button).
 * @returns Rendered React element.
 */
export function SettingsBar({ settings, gapi, onReload, blocked }: SettingsBarProps) {
  const [result, setResult] = useState<Result | null>(null);
  const unsaved = Object.keys(settings.edits).length;
  const reply = settings.reply;
  const loaded = Boolean(reply);

  const save = async () => {
    if (settings.saving) return;
    try {
      const saved = await settings.save();
      if (!saved) return;
      setResult({ title: `Saved to the working copy. Block(s) differing from the gate: ${saved.changedBlocks.join(', ') || 'none'}`,
        lines: saved.changed.map((change) => `${change.name}: "${change.from}" → "${change.to}"`), color: 'blue' });
    } catch (err) { setResult({ title: 'Save failed', lines: [errorText(err)], color: 'red' }); }
  };
  const discard = () => { settings.discard(); setResult(null); };
  useDraftActions(loaded ? { unsaved, blocked: settings.saving ? 'Saving…' : blocked, save, discard } : null);

  const status = !reply ? '' : [
    settings.saving ? 'Saving…' : unsaved ? `${unsaved} unsaved change(s)` : 'No unsaved changes',
    settings.pending.length ? `${settings.pending.length} setting(s) saved, not sent (block(s) ${settings.blocks.join(', ')})` : '',
    `gate pulled ${new Date(reply.pulled).toLocaleString()}`,
    settings.pending.length ? `working copy saved ${new Date(reply.saved).toLocaleString()}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <Stack gap={12}>
      <Typography variant="bodyMedium" tone="muted">
        Edits go to the working copy (use <strong>Gate → Save to working copy</strong> to keep changes).
      </Typography>
      {blocked && <Alert severity="error">{blocked}</Alert>}
      {!loaded && settings.error && <Alert severity="error">{settings.error}</Alert>}
      {status && <Typography variant="bodyMedium" tone="muted">{status}</Typography>}
      <ConflictList conflicts={settings.conflicts} gapi={gapi} onDecided={async () => { await settings.load(); await onReload(); }} />
      {result && (
        <Alert severity={result.color === 'red' ? 'error' : 'info'}>
          <strong>{result.title}</strong>
          {result.lines.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {result.lines.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          )}
        </Alert>
      )}
    </Stack>
  );
}
