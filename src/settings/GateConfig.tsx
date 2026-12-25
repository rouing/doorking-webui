import { useCallback, useEffect, useState } from 'react';
import { Button, Select, SelectOption, Switch, TextField } from 'material/react';
import type {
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
import { GATE_CONFIG_KEYS, isSeries1812, SERIES1812_GATE_CONFIG_KEYS } from '../lib/shared.ts';
import { usePhone } from '../phone.ts';
import {
  Alert,
  FieldRow,
  Inline,
  Stack,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { areaCodeOptionsFor, sanitizeGateConfigForCapabilities } from './gate-config-helpers.ts';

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
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const is1812 = isSeries1812(systemFamily);
  const keys = is1812 ? SERIES1812_GATE_CONFIG_KEYS : GATE_CONFIG_KEYS;
  const areaCodeField = areaCodeOptionsFor(capabilities, config.areaCodes);
  // null means Add Gate is still loading capabilities; keep APB visible to prevent pop-in flicker.
  const hideApb = capabilities ? !capabilities.supportsApb : false;
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
        gap: 16,
      }}
    >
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
                  density={phone ? 'default' : 'compact'}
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
                density={phone ? 'default' : 'compact'}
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
    </div>
  );
}

interface GateConfigProps {
  prefs: GatePrefs;
  defaults: Config;
  list: ResidentsReply | null;
  gapi: GateApi;
  gate?: { memory?: string; chips?: string; systemFamily?: SystemFamily };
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
  const hideApb = caps?.supportsApb !== true;
  const hideTracker = caps?.supportsTracker !== true;
  const effectiveFamily: SystemFamily = systemFamily;
  const is1812 = isSeries1812(effectiveFamily);
  const initialCfg = useCallback(
    () =>
      Object.fromEntries(
        GATE_CONFIG_KEYS.map((key) => [
          key,
          (prefs.gateConfig && prefs.gateConfig[key]) || defaults[key] || '',
        ]),
      ),
    [prefs, defaults],
  );
  const [cfg, setCfg] = useState<Record<string, string>>(initialCfg);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [digits, setDigits] = useState(String(list ? list.dirDigits : 3));
  const [digitsInfo, setDigitsInfo] = useState('');
  const [digitsError, setDigitsError] = useState('');
  const [features, setFeatures] = useState<GateFeatures>(() => featuresOf(prefs));
  const [featuresInfo, setFeaturesInfo] = useState('');
  const [featuresError, setFeaturesError] = useState('');
  const [tracker, setTracker] = useState(() => trackerOf(prefs).enabled);
  const [trackerInfo, setTrackerInfo] = useState('');
  const [trackerError, setTrackerError] = useState('');
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    setCfg(initialCfg());
    setFeatures(featuresOf(prefs));
    setTracker(trackerOf(prefs).enabled);
  }, [initialCfg, prefs, is1812]);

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

  async function save() {
    setError('');
    setInfo('Saving…');
    const areaCodeField = areaCodeOptionsFor(caps, cfg.areaCodes);
    const payload = is1812
      ? Object.fromEntries(SERIES1812_GATE_CONFIG_KEYS.map((key) => [key, cfg[key] ?? '']))
      : sanitizeGateConfigForCapabilities(
          {
            siteName: cfg.siteName ?? '',
            memorySize: cfg.memorySize ?? '',
            areaCodes: areaCodeField.locked ? areaCodeField.options[0] : (cfg.areaCodes ?? ''),
            antiPassBack: cfg.antiPassBack === 'Y' ? 'Y' : 'N',
            interface1816: cfg.interface1816 === 'Y' ? 'Y' : 'N',
          },
          caps,
        );
    try {
      await gapi('PUT', '/prefs', { gateConfig: payload });
      setInfo('Saved. Pulls and sends will use these.');
      await onSaved();
    } catch (err) {
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
    }
  }

  /**
   * The Floors/Elevators switches save at once; they only change what the page shows.
   *
   * @param key - Lookup key, API key, or setting key.
   * @param on - `boolean` value.
   */
  async function toggle(key: keyof GateFeatures, on: boolean) {
    const next = { ...features, [key]: on };
    setFeatures(next);
    setFeaturesError('');
    setFeaturesInfo('Saving…');
    try {
      await gapi('PUT', '/prefs', { features: next });
      setFeaturesInfo('Saved.');
      await onSaved();
    } catch (err) {
      setFeatures(features);
      setFeaturesInfo('');
      setFeaturesError(`Save failed: ${errorText(err)}`);
    }
  }

  async function toggleTracker(on: boolean) {
    setTracker(on);
    setTrackerError('');
    setTrackerInfo('Saving…');
    try {
      await gapi('PUT', '/prefs', {
        tracker: on
          ? {
              enabled: true,
              tracker1: Boolean(prefs.tracker?.tracker1),
              tracker2: Boolean(prefs.tracker?.tracker2),
            }
          : { enabled: false, tracker1: false, tracker2: false },
      });
      setTrackerInfo('Saved.');
      await onSaved();
    } catch (err) {
      setTracker(!on);
      setTrackerInfo('');
      setTrackerError(`Save failed: ${errorText(err)}`);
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
    <Stack gap={16}>
      {!flat && (
        <Typography variant="titleLarge" as="h2">
          Gate configuration
        </Typography>
      )}
      <Typography variant="bodyMedium" tone="muted">
        These must match the gate&apos;s own settings; DKS Cloud uses them to connect. Stored
        locally and <strong>shared by every account that manages this gate</strong> (keyed by system
        phone number). Pulls and sends use them automatically.
      </Typography>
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
      <Inline gap={16} align="center" wrap>
        <Button variant="filled" disabled={pageDisabled} onClick={save}>
          Save gate configuration
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}

      {!is1812 && !hideTracker && (
        <Stack gap={4}>
          <Inline gap={12} align="center" wrap>
            <FieldRow
              disabled={pageDisabled}
              control={
                <Switch
                  checked={tracker}
                  disabled={pageDisabled}
                  onChange={(event) => toggleTracker(event.detail.checked)}
                />
              }
              label="Tracker (Tracker expansion boards are connected; not for the 1834)"
              help={<HelpTip of="tracker" />}
            />
            {trackerInfo && (
              <Typography variant="bodyMedium" tone="muted">
                {trackerInfo}
              </Typography>
            )}
          </Inline>
          <Typography variant="bodySmall" tone="muted">
            Shows the &ldquo;Additional relays&rdquo; choices on the Relays page. Saved for this
            page only, not sent to the gate.
          </Typography>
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
              disabled={pageDisabled}
              control={
                <Switch
                  checked={features.floors}
                  disabled={pageDisabled}
                  onChange={(event) => toggle('floors', event.detail.checked)}
                />
              }
              label="Floors (Residents Floor column and field, Security Levels Floors column)"
            />
            <FieldRow
              disabled={pageDisabled}
              control={
                <Switch
                  checked={features.elevators}
                  disabled={pageDisabled}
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
    </Stack>
  );

  return flat ? (
    <>
      {dialog}
      {body}
    </>
  ) : (
    <Surface level={1} pad={20}>
      {dialog}
      {body}
    </Surface>
  );
}
