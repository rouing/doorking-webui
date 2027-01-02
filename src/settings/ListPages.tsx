import { useMemo, useState } from 'react';
import { Button, Select, SelectOption, Switch, TextField } from 'material/react';
import { usHolidaysForYear } from '../lib/shared.ts';
import type { GatePrefs, GateSettingRow } from '../types.ts';
import { useGateCapabilities, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { collectPageDormancyNotes } from '../lib/dormancy-draft.ts';
import { usePhone } from '../phone.ts';
import {
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { DormantValuesNote } from './DormantValuesNote.tsx';
import { cardTintStyle, CLEAR_NOTE, GroupPage, rowState, settingStatusPill } from './GroupPage.tsx';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';

interface Holiday {
  name: string;
  month: number;
  day: number;
}
const NONE = '__none__';
const CUSTOM = '__custom__';

interface HolidayRowProps {
  settings: GateSettings;
  setting: GateSettingRow;
  index: number;
  holidays: Holiday[];
}

function HolidayRow({ settings, setting, index, holidays }: HolidayRowProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const [custom, setCustom] = useState(false);
  const v = settings.current(setting).trim();
  const parts = /^(\d{1,2})\/(\d{1,2})$/.exec(v);
  const month = parts ? Number(parts[1]) : NaN;
  const day = parts ? Number(parts[2]) : NaN;
  const known =
    parts !== null && holidays.some((holiday) => holiday.month === month && holiday.day === day);
  const selectValue = custom || (v !== '' && !known) ? CUSTOM : v === '' ? NONE : `${month}/${day}`;
  const row = rowState(settings, [setting], { pendingText: 'Not sent' });
  const dirty = setting.key in settings.edits;
  const pending = setting.value !== setting.gate;
  const pill = settingStatusPill({
    edited: dirty,
    pending,
    active: v !== '',
    custom: v !== '' && !known,
  });

  return (
    <Surface
      level={1}
      pad={16}
      radius="card"
      title={
        `Gate (pulled): ${setting.gate || '(none)'}${setting.value !== setting.gate ? `\nWorking copy: ${setting.value || '(none)'}` : ''}` +
        `${dirty ? `\nYour change: ${v || '(none)'}` : ''}`
      }
      style={{
        width: '100%',
        boxSizing: 'border-box',
        ...cardTintStyle(row.style.background),
      }}
    >
      <Inline gap={8} align="center" style={{ width: '100%' }}>
        <StatusChip
          size="sm"
          tone="neutral"
          label={`#${index + 1}`}
          style={{
            flexShrink: 0,
            minWidth: 36,
            justifyContent: 'center',
            fontVariantNumeric: 'tabular-nums',
          }}
        />
        <Select
          variant="filled"
          density={phone ? 'default' : 'compact'}
          value={selectValue}
          disabled={pageDisabled}
          ariaLabel={`Holiday ${index + 1}`}
          style={{ flex: '1 1 auto', minWidth: 0 }}
          onChange={(event) => {
            const sel = event.detail.value ?? '';
            if (sel === CUSTOM) {
              setCustom(true);
              return;
            }
            setCustom(false);
            settings.edit(setting, sel === NONE ? '' : sel);
          }}
        >
          <SelectOption value={NONE} label="— none —" />
          {holidays.map((holiday) => (
            <SelectOption
              key={holiday.name}
              value={`${holiday.month}/${holiday.day}`}
              label={holiday.name}
            />
          ))}
          <SelectOption value={CUSTOM} label="Custom date…" />
        </Select>
        <TextField
          variant="filled"
          density={phone ? 'default' : 'compact'}
          placeholder="M/D"
          value={settings.current(setting)}
          disabled={pageDisabled || undefined}
          ariaLabel={`Holiday ${index + 1} date`}
          style={{ width: '8.5ch', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
          onInput={(event) => {
            setCustom(false);
            settings.edit(setting, event.detail.value.trim());
          }}
        />
        <StatusChip
          size="sm"
          tone={pill.tone}
          label={pill.label}
          style={{ minWidth: 64, justifyContent: 'center', flexShrink: 0 }}
        />
      </Inline>
    </Surface>
  );
}

export const HOL_FOR_SL = 'holidaysForSecurity';

interface HolidaysForSecurityProps {
  settings: GateSettings;
}

/**
 * The "Holidays for Security Levels" switch card. Turning it on asks first, as DoorKing32 does: TZ4 of every security
 * level becomes the Holiday time zone.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
function HolidaysForSecurity({ settings }: HolidaysForSecurityProps) {
  const pageDisabled = usePageDisabled();
  const [dialog, confirm] = useConfirm();
  const field = settings.field(HOL_FOR_SL);
  if (!field) return null;
  const row = rowState(settings, [field], { pendingText: 'Not sent' });
  const cur = settings.current(field) === 'Yes';
  const toggle = async (on: boolean) => {
    if (
      on &&
      !(await confirm({
        title: 'Enable Holidays for Security Levels?',
        action: 'Enable',
        body: 'Time zone 4 (TZ4) of every security level becomes the Holiday schedule (HOL), and it overrides the other time zones of the level on holidays. Nothing is sent to the gate until you Send.',
      }))
    )
      return;
    settings.edit(field, on ? 'Yes' : 'No');
  };
  return (
    <Surface
      level={1}
      pad={16}
      radius="card"
      style={{
        width: '100%',
        boxSizing: 'border-box',
        ...cardTintStyle(row.style.background),
      }}
    >
      {dialog}
      <Inline gap={12} align="center" justify="space-between" style={{ width: '100%' }}>
        <Typography
          variant="bodyMedium"
          as="div"
          style={{
            fontWeight: 600,
            flex: '1 1 auto',
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <span>Holidays for Security Levels (TZ4 → HOL)</span>
          <HelpTip of="holidaysForSecurity" />
        </Typography>
        <Switch
          checked={cur}
          disabled={pageDisabled}
          aria-label="Holidays for Security Levels"
          onChange={(event) => {
            void toggle(event.detail.checked);
          }}
        />
      </Inline>
    </Surface>
  );
}

interface HolidaysPageProps {
  gapi: GateApi;
  prefs?: GatePrefs;
}

/**
 * Holidays: pick from the US holiday list (fixed + floating for the selected year) or enter a date.
 * The gate stores only month/day.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function HolidaysPage({ gapi, prefs }: HolidaysPageProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const capabilities = useGateCapabilities();
  const settings = useGateSettings(gapi);
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const yearHolidays = useMemo(() => usHolidaysForYear(year), [year]);
  const holidayFields = settings.fields.filter(
    (setting) => setting.group === 'Holidays' && setting.key !== HOL_FOR_SL,
  );
  const holForSlRow = settings.field(HOL_FOR_SL);
  const holidayNotes = collectPageDormancyNotes(settings, capabilities, prefs, [
    ...(holForSlRow ? [HOL_FOR_SL] : []),
    ...holidayFields.map((setting) => setting.key),
  ]);
  const fillYear = () => {
    holidayFields.forEach((setting, index) => {
      const holiday = yearHolidays[index];
      settings.edit(setting, holiday ? `${holiday.month}/${holiday.day}` : '');
    });
  };
  return (
    <GroupPage
      settings={settings}
      group="Holidays"
      title="Holidays"
      help="holidays"
      bare
      notice={<DormantValuesNote notes={holidayNotes} />}
      clearValue={(setting) => (!setting.editable || setting.key === HOL_FOR_SL ? undefined : '')}
      buttons={
        <Inline gap={8} align="center" wrap>
          <Select
            variant="filled"
            density={phone ? 'default' : 'compact'}
            value={String(year)}
            disabled={pageDisabled}
            ariaLabel="Holiday year"
            onChange={(event) => setYear(Number(event.detail.value))}
          >
            {[thisYear, thisYear + 1, thisYear + 2].map((optionYear) => (
              <SelectOption
                key={optionYear}
                value={String(optionYear)}
                label={String(optionYear)}
              />
            ))}
          </Select>
          <Button
            variant="tonal"
            onClick={fillYear}
            disabled={!holidayFields.length || pageDisabled}
          >
            Fill {year} US holidays
          </Button>
        </Inline>
      }
      intro={`Pick a holiday from the ${year} list (fixed and floating US holidays) or enter a date. ${CLEAR_NOTE} Clear leaves Holidays for Security Levels as it is. Edits go to the working copy.`}
    >
      <Stack gap={8} style={{ width: '100%', maxWidth: 680 }}>
        <HolidaysForSecurity settings={settings} />
        {holidayFields.map((setting, index) => (
          <HolidayRow
            key={setting.key}
            settings={settings}
            setting={setting}
            index={index}
            holidays={yearHolidays}
          />
        ))}
      </Stack>
    </GroupPage>
  );
}

/**
 * Scoped Clear for Facility Codes (`R-12`): when the enable switch is off (`enabled === false`),
 * stored `facilityCode1..10` values are left untouched even if an edited code stays visible.
 */
export function facilityClearValue(setting: GateSettingRow, enabled: boolean): string | undefined {
  if (!setting.editable) return undefined;
  if (setting.key === 'facilityEnabled') return 'No';
  return enabled ? '' : undefined;
}

interface FacilityPageProps {
  gapi: GateApi;
}

/**
 * Facility Codes: the enable flag and up to 10 values (0-255; blank = unused).
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @returns Rendered React element.
 */
export function FacilityPage({ gapi }: FacilityPageProps) {
  const pageDisabled = usePageDisabled();
  const capabilities = useGateCapabilities();
  const settings = useGateSettings(gapi);
  const fields = settings.fields.filter((setting) => setting.group === 'Facility Codes');
  const toggleField = fields.find((f) => f.key === 'facilityEnabled');
  const enabled = toggleField ? settings.current(toggleField) === 'Yes' : false;
  const codeFields = fields.filter((f) => f.key !== 'facilityEnabled');
  // Codes with an unsaved change stay visible, so Save never sends a value the page does not show.
  const showCodes = enabled || codeFields.some((f) => f.key in settings.edits);
  const facilityNotes = collectPageDormancyNotes(
    settings,
    capabilities,
    undefined,
    codeFields.map((setting) => setting.key),
  );

  return (
    <GroupPage
      settings={settings}
      group="Facility Codes"
      title="Facility Codes"
      help="facility"
      bare
      notice={<DormantValuesNote notes={facilityNotes} />}
      headerRight={
        toggleField && (
          <Switch
            checked={enabled}
            disabled={pageDisabled}
            aria-label="Enable Facility Codes"
            onChange={(event) => settings.edit(toggleField, event.detail.checked ? 'Yes' : 'No')}
          />
        )
      }
      clearValue={(setting) => facilityClearValue(setting, enabled)}
      clearConfirm={{
        title: 'Clear Facility Codes settings?',
        body: 'Clear resets settings shown under the active Facility Codes switch back to unset while keeping stored codes unchanged when the switch is off.',
      }}
      intro={`Enable facility codes and set up to 10 values (000–255; blank = unused). For MicroPLUS transmitters, leave off the leading 0 of the 4-digit facility code (0124 → 124). ${CLEAR_NOTE} Edits go to the working copy.`}
    >
      {showCodes && (
        <Stack gap={10} style={{ width: '100%', maxWidth: 640 }}>
          {codeFields.map((setting) => {
            const row = rowState(settings, [setting], { pendingText: 'Not sent' });
            const cur = settings.current(setting);
            const dirty = setting.key in settings.edits;
            const pending = setting.value !== setting.gate;
            const pill = settingStatusPill({ edited: dirty, pending, active: Boolean(cur) });
            return (
              <Surface
                key={setting.key}
                level={1}
                pad={16}
                radius="card"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  ...cardTintStyle(row.style.background),
                }}
              >
                <Inline gap={10} align="center" justify="space-between" style={{ width: '100%' }}>
                  <Typography
                    variant="titleSmall"
                    style={{ fontWeight: 600, flex: '1 1 auto', minWidth: 0 }}
                  >
                    {setting.name}
                  </Typography>
                  <NativeField
                    type="number"
                    min={0}
                    max={255}
                    inputMode="numeric"
                    placeholder="—"
                    value={cur}
                    disabled={pageDisabled || undefined}
                    aria-label={setting.name}
                    wrapperStyle={{ width: '8.5ch', flexShrink: 0 }}
                    style={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}
                    onChange={(event) => settings.edit(setting, event.target.value.trim())}
                  />
                  <StatusChip
                    size="sm"
                    tone={pill.tone}
                    label={pill.label}
                    style={{ minWidth: 68, justifyContent: 'center', flexShrink: 0 }}
                  />
                </Inline>
              </Surface>
            );
          })}
        </Stack>
      )}
    </GroupPage>
  );
}
