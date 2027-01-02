import { useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { PrefsReloadContext } from '../gate-data.ts';
import { createEditModel, reduceEditModel, requestBody, shownValues } from '../lib/form-edits.ts';
import { Button, Select, SelectOption, Switch, TextField } from 'material/react';
import type {
  DormantNote,
  GateCapabilities,
  GateConfig as Config,
  GateFeatures,
  GatePrefs,
  ResidentsReply,
  SystemFamily,
} from '../types.ts';
import { errorText, useGateCapabilities, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { featuresOf, trackerOf } from '../format.ts';
import { Choice, Field } from '../panes/fields.tsx';
import { HelpTip } from '../HelpTip.tsx';
import {
  GATE_CONFIG_KEYS,
  isSeries1812,
  SERIES1812_GATE_CONFIG_KEYS,
  trackerSyncNote,
} from '../lib/shared.ts';
import { usePhone } from '../phone.ts';
import { Alert, FieldRow, Inline, Stack, Typography, usePageDisabled } from '../ui/index.ts';
import { DormantValuesNote } from './DormantValuesNote.tsx';
import { areaCodeOptionsFor, sanitizeGateConfigForCapabilities } from './gate-config-helpers.ts';
import { DroppedEditsNotice, FieldGrid, SettingCard, ToggleRow } from './settings-primitives.tsx';

export const CONFIG_OPTIONS: Partial<Record<keyof Config, string[]>> = {
  memorySize: ['1000', '2000', '3000'],
  areaCodes: ['10 Area Codes', '255 Area Codes'],
  antiPassBack: ['N', 'Y'],
  interface1816: ['N', 'Y'],
};
export const CONFIG_LABELS: Partial<Record<keyof Config, string>> = {
  siteName: 'Site name',
  memorySize: 'System memory',
  areaCodes: 'Area codes',
  antiPassBack: 'Anti-passback',
  interface1816: 'Interface 1816/1820',
};

/**
 * Merges server-provided `prefs.notes` (excluding Tracker when shown inline) with the client-side
 * check for hidden non-default `areaCodes` settings.
 */
export function gateConfigDormancyNotes(input: {
  serverNotes?: readonly DormantNote[] | null;
  areaCodesHidden: boolean;
  savedAreaCodes: string;
  defaultAreaCodes: string;
  is1812: boolean;
  includeTracker: boolean;
}): DormantNote[] {
  const out: DormantNote[] = [];
  for (const note of input.serverNotes ?? []) {
    if (!input.includeTracker && note.scope === 'tracker') continue;
    out.push(note);
  }
  if (
    !input.is1812 &&
    input.areaCodesHidden &&
    input.savedAreaCodes &&
    input.savedAreaCodes !== input.defaultAreaCodes
  ) {
    out.push({
      scope: 'gateConfig',
      code: 'CAPABILITY_UNSUPPORTED',
      key: 'areaCodes',
      label: 'Area Codes',
      message: `Area codes is saved as "${input.savedAreaCodes}", which is hidden for this gate profile.`,
    });
  }
  return out;
}

/**
 * Separate plain-English `"hidden on this page"` hint for `prefs.features` (`floors` / `elevators`).
 * Page visibility toggles do NOT indicate board dormancy.
 */
export function hiddenFeaturesHint(
  features: GateFeatures,
  supportsElevators: boolean,
): string | null {
  if (!supportsElevators) return null;
  const hidden: string[] = [];
  if (!features.floors) {
    hidden.push('Floors (Residents Floor column and Security Levels Floors column)');
  }
  if (!features.elevators) {
    hidden.push('Elevators (Residents Elevator column, Elevator Reference, and Relay / Elevator)');
  }
  if (hidden.length === 0) return null;
  return `${hidden.join(' and ')} ${hidden.length === 1 ? 'is' : 'are'} hidden on this page; nothing on the gate changes and stored values are kept.`;
}

interface ConfigFieldsProps {
  config: Record<string, string>;
  onChange: (cfg: Record<string, string>) => void;
  disabled?: boolean;
  systemFamily?: SystemFamily;
  capabilities?: GateCapabilities | null;
}

/**
 * Gate configuration (must match the gate; DKS Cloud uses it to connect), the working copy's area codes and the
 * directory code digits. gate: what the gate's last pull records (system memory, memory chips), to point out a mismatch.
 * The gate configuration fields (drop-downs for the settings with fixed choices).
 *
 * @param props - Component props.
 * @param props.config - Validated server configuration.
 * @param props.onChange - Callback invoked when the value changes.
 * @param props.disabled - Whether the control is disabled.
 * @param [props.systemFamily] - Gate system family.
 * @param [props.capabilities] - Gate capabilities controlling area codes, anti-passback, and tracker options.
 * @returns Rendered React element.
 */
export function ConfigFields({
  config,
  onChange,
  disabled,
  systemFamily,
  capabilities,
}: ConfigFieldsProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const is1812 = isSeries1812(systemFamily);
  const keys = is1812 ? SERIES1812_GATE_CONFIG_KEYS : GATE_CONFIG_KEYS;
  const areaCodeField = areaCodeOptionsFor(capabilities, config.areaCodes);
  // null means Add Gate is still loading capabilities; keep APB visible to prevent pop-in flicker.
  const hideApb = capabilities ? !capabilities.supportsApb : false;
  return (
    <FieldGrid>
      {keys.map((key) => {
        if (!is1812 && key === 'areaCodes' && areaCodeField.hidden) return null;
        if (!is1812 && key === 'antiPassBack' && hideApb) return null;
        const isAreaCodes = !is1812 && key === 'areaCodes';
        const options = isAreaCodes ? areaCodeField.options : CONFIG_OPTIONS[key];
        const selectValue =
          isAreaCodes && areaCodeField.locked
            ? (areaCodeField.options[0] ?? '')
            : (config[key] ?? '');
        const unlistedStored = isAreaCodes ? areaCodeField.unlistedStoredValue : undefined;
        const label = CONFIG_LABELS[key] ?? key;
        return (
          <Field key={key} label={label} help={key}>
            {options ? (
              unlistedStored ? (
                <Select
                  variant="filled"
                  density={isPhone ? 'default' : 'compact'}
                  value={selectValue}
                  disabled={disabled || pageDisabled}
                  ariaLabel={label}
                  onChange={(event) => {
                    const next = event.detail.value ?? '';
                    if (next && next !== unlistedStored) onChange({ ...config, [key]: next });
                  }}
                  style={{ minWidth: 0 }}
                >
                  {options.map((opt) => (
                    <SelectOption
                      key={opt}
                      value={opt}
                      label={opt}
                      disabled={opt === unlistedStored}
                    />
                  ))}
                </Select>
              ) : (
                <Choice
                  value={selectValue}
                  ariaLabel={label}
                  onChange={(value) => onChange({ ...config, [key]: value })}
                  options={options}
                  disabled={disabled || (isAreaCodes && areaCodeField.locked)}
                />
              )
            ) : (
              <TextField
                density={isPhone ? 'default' : 'compact'}
                value={config[key] ?? ''}
                maxlength={40}
                ariaLabel={label}
                onInput={(event) => onChange({ ...config, [key]: event.detail.value })}
                disabled={disabled || pageDisabled}
                style={{ width: '100%' }}
              />
            )}
          </Field>
        );
      })}
    </FieldGrid>
  );
}

interface GateConfigProps {
  prefs: GatePrefs;
  defaults: Config;
  list: ResidentsReply | null;
  gapi: GateApi;
  gate?: {
    memory?: string;
    chips?: string;
    systemFamily?: SystemFamily;
    dkCloudEnabled?: boolean;
  };
  systemFamily: SystemFamily;
  onSaved: () => Promise<void>;
  flat?: boolean;
}

/**
 * GateConfig React component.
 *
 * @param props - Component props.
 * @param props.prefs - Gate-scoped preferences object.
 * @param props.defaults - Defaults.
 * @param props.list - List of input items.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param [props.gate] - Currently open gate summary (`GateInfo`).
 * @param props.onSaved - On saved.
 * @param [props.flat] - When true, renders flat content without an outer Surface container.
 * @returns Rendered React element.
 */
export function GateConfig({
  prefs,
  defaults,
  list,
  gapi,
  gate = {},
  systemFamily,
  onSaved,
  flat = false,
}: GateConfigProps) {
  const pageDisabled = usePageDisabled();
  const caps = useGateCapabilities();
  const prefsReload = useContext(PrefsReloadContext);
  const hideApb = caps?.supportsApb !== true;
  const hideTracker = caps?.supportsTracker !== true;
  const effectiveFamily: SystemFamily = systemFamily;
  const is1812 = isSeries1812(effectiveFamily);
  const savedCfg = useMemo<Record<string, string>>(
    () =>
      Object.fromEntries(
        GATE_CONFIG_KEYS.map((key) => [
          key,
          (prefs.gateConfig && prefs.gateConfig[key]) || defaults[key] || '',
        ]),
      ),
    [prefs, defaults],
  );
  const [cfgModel, dispatchCfg] = useReducer(
    reduceEditModel<Record<string, string>>,
    undefined,
    () => createEditModel<Record<string, string>>(savedCfg, prefsReload.revision),
  );
  const cfg = shownValues(cfgModel);
  const setCfg = (next: Record<string, string>) => {
    const patch: Record<string, string> = {};
    for (const key of Object.keys(next)) {
      if (!Object.is(next[key], cfg[key])) patch[key] = next[key] ?? '';
    }
    if (Object.keys(patch).length > 0) dispatchCfg({ type: 'editMany', patch });
  };
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [digits, setDigits] = useState(String(list ? list.dirDigits : 3));
  const [digitsInfo, setDigitsInfo] = useState('');
  const [digitsError, setDigitsError] = useState('');
  const savedFeatures = useMemo(() => featuresOf(prefs), [prefs]);
  const [featuresModel, dispatchFeatures] = useReducer(
    reduceEditModel<GateFeatures & Record<string, unknown>>,
    undefined,
    () =>
      createEditModel<GateFeatures & Record<string, unknown>>(
        { ...savedFeatures },
        prefsReload.revision,
      ),
  );
  const features = shownValues(featuresModel);
  const savedCfgRef = useRef(savedCfg);
  savedCfgRef.current = savedCfg;
  const savedFeaturesRef = useRef(savedFeatures);
  savedFeaturesRef.current = savedFeatures;
  const cfgReloadKey = `${prefsReload.revision ?? ''}|${JSON.stringify(savedCfg)}`;
  const featuresReloadKey = `${prefsReload.revision ?? ''}|${JSON.stringify(savedFeatures)}`;
  const prevCfgReloadKeyRef = useRef(cfgReloadKey);
  const prevFeaturesReloadKeyRef = useRef(featuresReloadKey);
  useEffect(() => {
    if (prefsReload.failed) {
      dispatchCfg({ type: 'reloadFailed', error: prefsReload.error });
      dispatchFeatures({ type: 'reloadFailed', error: prefsReload.error });
      return;
    }
    if (cfgReloadKey !== prevCfgReloadKeyRef.current) {
      prevCfgReloadKeyRef.current = cfgReloadKey;
      dispatchCfg({
        type: 'reloaded',
        values: savedCfgRef.current,
        revision: prefsReload.revision,
      });
    }
    if (featuresReloadKey !== prevFeaturesReloadKeyRef.current) {
      prevFeaturesReloadKeyRef.current = featuresReloadKey;
      dispatchFeatures({
        type: 'reloaded',
        values: { ...savedFeaturesRef.current },
        revision: prefsReload.revision,
      });
    }
  }, [
    prefsReload.failed,
    prefsReload.error,
    prefsReload.revision,
    cfgReloadKey,
    featuresReloadKey,
  ]);
  const [featuresInfo, setFeaturesInfo] = useState('');
  const [featuresError, setFeaturesError] = useState('');
  const savedTracker = trackerOf(prefs).enabled;
  const [trackerModel, dispatchTracker] = useReducer(
    reduceEditModel<{ enabled: boolean } & Record<string, unknown>>,
    undefined,
    () =>
      createEditModel<{ enabled: boolean } & Record<string, unknown>>(
        { enabled: savedTracker },
        prefsReload.revision,
      ),
  );
  const tracker = shownValues(trackerModel).enabled;
  const savedTrackerRef = useRef(savedTracker);
  savedTrackerRef.current = savedTracker;
  useEffect(() => {
    if (prefsReload.failed) {
      dispatchTracker({ type: 'reloadFailed', error: prefsReload.error });
    } else {
      dispatchTracker({
        type: 'reloaded',
        values: { enabled: savedTrackerRef.current },
        revision: prefsReload.revision,
      });
    }
  }, [prefsReload.failed, prefsReload.error, prefsReload.revision, savedTracker]);
  const [trackerInfo, setTrackerInfo] = useState('');
  const [trackerError, setTrackerError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [dialog, confirm] = useConfirm();

  const listDirDigits = list ? list.dirDigits : 3;
  useEffect(() => {
    setDigits(String(listDirDigits));
  }, [listDirDigits]);
  const areaCodes = list ? list.areaCodes : [];
  const from = list ? list.dirDigits : 3;
  const saved = (key: keyof Config) =>
    (prefs.gateConfig && prefs.gateConfig[key]) || defaults[key] || '';
  const mismatches = is1812
    ? []
    : [
        ...(gate.memory && /^\d+$/.test(gate.memory) && saved('memorySize') !== gate.memory
          ? [
              `The gate records a system memory of ${gate.memory}, but System memory here is ${saved('memorySize')}.`,
            ]
          : []),
        ...(!hideApb && gate.chips === 'Anti-pass back' && saved('antiPassBack') !== 'Y'
          ? ['The gate reports anti-pass back memory chips, but Anti-passback here is N.']
          : []),
        ...(!hideApb &&
        gate.chips &&
        gate.chips !== 'Anti-pass back' &&
        !gate.chips.startsWith('?') &&
        saved('antiPassBack') === 'Y'
          ? [
              `The gate reports ${gate.chips} memory chips (no anti-pass back), but Anti-passback here is Y.`,
            ]
          : []),
      ];

  // Compute area-code lock from the saved baseline, not the unsaved edit.
  useEffect(() => {
    const savedAreaCodeField = areaCodeOptionsFor(caps, savedCfg.areaCodes);
    const lockedKeys: string[] = [];
    if (hideApb) lockedKeys.push('antiPassBack');
    if (savedAreaCodeField.hidden || savedAreaCodeField.locked) lockedKeys.push('areaCodes');
    if (lockedKeys.length > 0) dispatchCfg({ type: 'lockFields', keys: lockedKeys });
  }, [caps, hideApb, savedCfg.areaCodes]);

  async function save() {
    if (savingRef.current) return;
    if (cfgModel.revision === null) {
      setError('Reloading preferences. Try saving again in a moment.');
      return;
    }
    const basedOn = cfgModel.revision;
    const snapshot = requestBody(cfgModel);
    const editedKeys = Object.keys(snapshot);
    if (editedKeys.length === 0) {
      setError('');
      setInfo('No changes to save.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    setInfo('Saving…');
    dispatchCfg({ type: 'submit' });
    const allowedKeys = is1812
      ? new Set<string>(SERIES1812_GATE_CONFIG_KEYS)
      : new Set<string>(GATE_CONFIG_KEYS);
    const areaCodeField = areaCodeOptionsFor(caps, savedCfg.areaCodes);
    const partial: Record<string, string> = {};
    for (const key of editedKeys) {
      if (!allowedKeys.has(key)) continue;
      if (hideApb && key === 'antiPassBack') continue;
      if (areaCodeField.hidden && key === 'areaCodes') continue;
      if (key === 'antiPassBack' || key === 'interface1816') {
        partial[key] = snapshot[key] === 'Y' ? 'Y' : 'N';
      } else if (key === 'areaCodes' && areaCodeField.locked) {
        partial[key] = areaCodeField.options[0] ?? '';
      } else {
        partial[key] = snapshot[key] ?? '';
      }
    }
    const payload =
      is1812 || !('antiPassBack' in partial)
        ? partial
        : sanitizeGateConfigForCapabilities(partial, caps);
    try {
      const reply = await prefsReload.savePrefs({ gateConfig: payload }, basedOn);
      dispatchCfg({
        type: 'saveOk',
        submitted: snapshot,
        answer: reply.gateConfig,
        revision: reply.revision ?? basedOn,
      });
      setInfo('Saved. Pulls and sends will use these.');
      await onSaved();
    } catch (err) {
      dispatchCfg({ type: 'saveFailed' });
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  /**
   * The Floors/Elevators switches save at once; they only change what the page shows.
   *
   * @param key - Lookup key, API key, or setting key.
   * @param on - `boolean` value.
   */
  async function toggle(key: keyof GateFeatures, on: boolean) {
    if (savingRef.current) return;
    if (featuresModel.revision === null) {
      setFeaturesError('Reloading preferences. Try saving again in a moment.');
      return;
    }
    const basedOn = featuresModel.revision;
    savingRef.current = true;
    setSaving(true);
    dispatchFeatures({ type: 'edit', key, value: on });
    dispatchFeatures({ type: 'submit', keys: [key] });
    setFeaturesError('');
    setFeaturesInfo('Saving…');
    try {
      const reply = await prefsReload.savePrefs({ features: { [key]: on } }, basedOn);
      dispatchFeatures({
        type: 'saveOk',
        submitted: { [key]: on },
        answer: reply.features ? { [key]: reply.features[key] ?? on } : { [key]: on },
        revision: reply.revision ?? basedOn,
      });
      setFeaturesInfo('Saved.');
      await onSaved();
    } catch (err) {
      // Immediate-save switch reverts to saved value after failed save.
      dispatchFeatures({ type: 'saveFailed' });
      dispatchFeatures({ type: 'discard', keys: [key] });
      setFeaturesInfo('');
      setFeaturesError(`Save failed: ${errorText(err)}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function toggleTracker(on: boolean) {
    if (savingRef.current) return;
    if (trackerModel.revision === null) {
      setTrackerError('Reloading preferences. Try saving again in a moment.');
      return;
    }
    const basedOn = trackerModel.revision;
    savingRef.current = true;
    setSaving(true);
    dispatchTracker({ type: 'edit', key: 'enabled', value: on });
    dispatchTracker({ type: 'submit', keys: ['enabled'] });
    setTrackerError('');
    setTrackerInfo('Saving…');
    try {
      const reply = await prefsReload.savePrefs({ tracker: { enabled: on } }, basedOn);
      dispatchTracker({
        type: 'saveOk',
        submitted: { enabled: on },
        answer: { enabled: reply.tracker?.enabled ?? on },
        revision: reply.revision ?? basedOn,
      });
      setTrackerInfo('Saved.');
      await onSaved();
    } catch (err) {
      // Immediate-save switch reverts to saved value after failed save.
      dispatchTracker({ type: 'saveFailed' });
      dispatchTracker({ type: 'discard', keys: ['enabled'] });
      setTrackerInfo('');
      setTrackerError(`Save failed: ${errorText(err)}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function changeDigits() {
    const to = Number(digits);
    setDigitsError('');
    if (to === from) {
      setDigitsInfo(`Already ${to} digits.`);
      return;
    }
    const decrease = to < from;
    const ok = await confirm(
      decrease
        ? {
            title: `Decrease to ${to} digits?`,
            action: 'Destroy resident data and change',
            color: 'red',
            body: `Decreasing from ${from} to ${to} digits DESTROYS ALL RESIDENT DATA in the working copy (directory, phone numbers, cards, area codes).`,
          }
        : {
            title: `Increase to ${to} digits?`,
            action: 'Change digits',
            body: `Increase from ${from} to ${to} digits? Existing codes get leading zeros. Decreasing later will clear all resident data.`,
          },
    );
    if (!ok) {
      setDigits(String(from));
      return;
    }
    try {
      await gapi('PUT', '/dir-digits', { digits: to, confirm: decrease });
      setDigitsInfo(`Changed to ${to} digits. Send to update the gate.`);
      await onSaved();
    } catch (err) {
      setDigitsInfo('');
      setDigitsError(`Change failed: ${errorText(err)}`);
    }
  }

  const body = (
    <SettingCard
      flat={flat}
      title={!flat ? 'Gate configuration' : undefined}
      description={
        <>
          These must match the gate&apos;s own settings; DKS Cloud uses them to connect. Stored on
          the server and <strong>shared by every account that manages this gate</strong> (keyed by
          system phone number). Pulls and sends use them automatically.
        </>
      }
    >
      <ConfigFields
        config={cfg}
        onChange={setCfg}
        systemFamily={effectiveFamily}
        capabilities={caps}
      />
      {mismatches.map((mismatch) => (
        <Alert key={mismatch} severity="error" role="alert">
          {mismatch} They must match, or pulls and sends fail.
        </Alert>
      ))}
      <DormantValuesNote
        notes={gateConfigDormancyNotes({
          serverNotes: prefs.notes,
          areaCodesHidden: !is1812 && areaCodeOptionsFor(caps, savedCfg.areaCodes).hidden,
          savedAreaCodes: saved('areaCodes'),
          defaultAreaCodes: defaults.areaCodes || '',
          is1812,
          includeTracker: is1812 || hideTracker,
        })}
      />
      {prefsReload.failed && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>Could not reload preferences ({prefsReload.error}). Retry before saving.</span>
            <Button
              size="s"
              variant="tonal"
              onClick={() => {
                void prefsReload.retry();
              }}
            >
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      <Inline gap={16} align="center" wrap>
        <Button variant="filled" disabled={pageDisabled || saving} onClick={save}>
          Save gate configuration
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      <DroppedEditsNotice
        fields={cfgModel.droppedByReload}
        lockedFields={cfgModel.lockedByReload}
      />
      {error && <Alert severity="error">{error}</Alert>}

      {!is1812 && !hideTracker && (
        <Stack gap={4}>
          <ToggleRow
            disabled={pageDisabled || saving}
            control={
              <Switch
                aria-label="Tracker expansion boards"
                checked={tracker}
                disabled={pageDisabled || saving}
                onChange={(event) => toggleTracker(event.detail.checked)}
              />
            }
            label="Tracker (Tracker expansion boards are connected; not for the 1834)"
            help={<HelpTip of="tracker" />}
            status={
              trackerInfo && (
                <Typography variant="bodyMedium" tone="muted">
                  {trackerInfo}
                </Typography>
              )
            }
            description={`Shows the "Additional relays" choices on the Relays page. ${trackerSyncNote(gate.dkCloudEnabled)}`}
          />
          {!tracker && (prefs.tracker?.tracker1 || prefs.tracker?.tracker2) && (
            <DormantValuesNote
              message={`Stored while Tracker is off: ${[
                prefs.tracker?.tracker2 ? 'Tracker 2 (relays 3–10)' : '',
                prefs.tracker?.tracker1 ? 'Tracker 1 (relays 11–18)' : '',
              ]
                .filter(Boolean)
                .join(' and ')}.`}
            />
          )}
          {trackerError && <Alert severity="error">{trackerError}</Alert>}
        </Stack>
      )}

      {caps?.supportsElevators === true && (
        <Stack gap={8}>
          <Typography
            variant="bodyMedium"
            as="div"
            style={{ fontWeight: 500, display: 'flex', alignItems: 'center' }}
          >
            Show on the page
            <HelpTip of="showOnPage" />
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Turn off what this gate doesn&apos;t use to hide it from the tables and forms. Nothing
            on the gate changes, and the stored values are kept.
          </Typography>
          <Inline gap={20} align="center" wrap>
            <FieldRow
              disabled={pageDisabled || saving}
              control={
                <Switch
                  checked={features.floors}
                  disabled={pageDisabled || saving}
                  onChange={(event) => toggle('floors', event.detail.checked)}
                />
              }
              label="Floors (Residents Floor column and field, Security Levels Floors column)"
            />
            <FieldRow
              disabled={pageDisabled || saving}
              control={
                <Switch
                  checked={features.elevators}
                  disabled={pageDisabled || saving}
                  onChange={(event) => toggle('elevators', event.detail.checked)}
                />
              }
              label="Elevators (Residents Elevator column and field, Elevator Reference and Relay / Elevator pages)"
            />
            {featuresInfo && (
              <Typography variant="bodyMedium" tone="muted">
                {featuresInfo}
              </Typography>
            )}
          </Inline>
          {featuresError && <Alert severity="error">{featuresError}</Alert>}
          <DormantValuesNote
            title="Hidden on this page"
            message={hiddenFeaturesHint(features, caps?.supportsElevators === true)}
          />
        </Stack>
      )}

      {caps?.supportsAreaCodes === true && areaCodes.length > 0 && (
        <Typography variant="bodyMedium" tone="muted">
          Working copy has {areaCodes.length} area code{areaCodes.length === 1 ? '' : 's'}:{' '}
          {areaCodes.map((areaCode) => `${areaCode.code} (${areaCode.uses})`).join(', ')}. 4-digit
          codes (1 + area code) are dialed as long distance.
        </Typography>
      )}

      {caps?.supportsDirDigits === true && (
        <>
          <Inline gap={16} align="flex-end" wrap>
            <Field label="Num of digits in dir code" help="dirDigits">
              <Choice
                value={digits}
                ariaLabel="Number of digits in directory code"
                onChange={setDigits}
                options={['1', '2', '3', '4']}
              />
            </Field>
            <Button variant="tonal" onClick={changeDigits} disabled={pageDisabled || !list}>
              Change digits
            </Button>
            {digitsInfo && (
              <Typography variant="bodyMedium" tone="muted">
                {digitsInfo}
              </Typography>
            )}
          </Inline>
          {digitsError && <Alert severity="error">{digitsError}</Alert>}
        </>
      )}
    </SettingCard>
  );

  return (
    <>
      {dialog}
      {body}
    </>
  );
}
