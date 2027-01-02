import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Button, Switch, TextField } from 'material/react';
import type { DeviceRange, GateFeatures, ResidentRow } from '../types.ts';
import { errorText, useGateCapabilities, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { phoneFull, securityText } from '../format.ts';
import { usePhone } from '../phone.ts';
import { CardsEditor, Choice, Field, PhoneField } from './fields.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { MobileFilterChip } from './MobilePrimitives.tsx';
import { NOTE_MAX } from '../lib/shared.ts';
import { DormantValuesNote } from '../settings/DormantValuesNote.tsx';
import { WelcomeInstructionsDialog } from './WelcomeInstructionsDialog.tsx';
import {
  residentFloorPayload,
  residentHiddenState,
  stripUnsupportedResidentFields,
} from './resident-payload.ts';
import {
  DEFAULT_ENTRY_CODE_DIGITS_1812,
  DEV_TYPE_LABELS_1812,
  DEV_TYPES_1812,
  NAME_MAX_LENGTH_1812,
  PHONE_MAX_LENGTH_1812,
  TIME_ZONES_1812,
  deviceNumberMax1812,
  formatDeviceNumber1812,
  isDeviceOnlySlot1812,
  phoneAllowedForSlot1812,
  toggleTimeZone1812,
  validateDeviceNumber1812,
  validateName1812,
  validatePhone1812,
  validateTimeZones1812,
  type DevType1812,
  type RelayMode1812,
} from './resident1812.ts';
import {
  Alert,
  FieldRow,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  TextArea,
  Typography,
} from '../ui/index.ts';

/**
 * Directory codes 0 and 1 (000, 001, ...) always get the maximum talk time; the DoorKing manual keeps them for the
 * manager's office or an emergency number, so new entries aren't offered them first.
 *
 * @param code - Directory code string.
 * @returns Computed result.
 */
const reservedCode = (code: string) => /^\d+$/.test(code) && Number(code) <= 1;

const FORM_GRID_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: 16,
};

const PORTAL_GRID_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  gap: 16,
  alignItems: 'end',
};

interface ResidentFormProps {
  resident: ResidentRow | null;
  vendor: boolean;
  is1812?: boolean;
  hideTitle?: boolean;
  entryCodeDigits?: number;
  gatePhone: string;
  siteName: string;
  dirDigits: number;
  emptyCodes: string[];
  adminPhone: string;
  grantAccessDigit: string;
  devices: DeviceRange[];
  features: GateFeatures;
  gapi: GateApi;
  onDone: (warning?: string) => Promise<void>;
  onAdminPhoneSaved?: () => Promise<void>;
  onCancel?: () => void;
}

function useResidentFormState({
  resident,
  gapi,
  onDone,
}: Pick<ResidentFormProps, 'resident' | 'gapi' | 'onDone'>) {
  const [note, setNote] = useState(resident?.note || '');
  const [email, setEmail] = useState(resident?.email || '');
  const [portalEnabled, setPortalEnabled] = useState(Boolean(resident?.portalEnabled));
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    setEmail(resident?.email || '');
    setPortalEnabled(Boolean(resident?.portalEnabled));
  }, [resident?.directoryCode, resident?.email, resident?.portalEnabled]);

  const prevEmail = (resident?.email || '').trim().toLowerCase();
  const nextEmail = email.trim().toLowerCase();
  const willDisablePortal = Boolean(resident?.portalEnabled) && (!portalEnabled || !nextEmail);
  const willReplaceResident =
    Boolean(resident?.portalEnabled) &&
    portalEnabled &&
    Boolean(prevEmail && nextEmail && prevEmail !== nextEmail);

  const suggestCode = async (
    kindLabel: string,
    fallbackDigits: number,
    onCode: (next: string) => void,
  ) => {
    if (suggesting || busy) return;
    setSuggesting(true);
    setError('');
    setInfo(`Suggesting ${kindLabel}…`);
    try {
      const reply = await gapi<{ code: string; codes: string[]; digits: number }>(
        'GET',
        '/residents/suggest-code',
      );
      onCode(reply.code);
      setInfo(`Suggested ${reply.digits || fallbackDigits}-digit ${kindLabel} ${reply.code}.`);
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    } finally {
      setSuggesting(false);
    }
  };

  const resendInvite = async () => {
    if (!resident) return;
    setBusy(true);
    setError('');
    setInfo('Resending invitation…');
    try {
      await gapi(
        'POST',
        `/residents/${encodeURIComponent(resident.directoryCode)}/resend-invite`,
        {},
      );
      setInfo('Resident Portal invitation resent.');
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    }
    setBusy(false);
  };

  const run = async (busyText: string, fn: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setInfo(busyText);
    try {
      const warning = await fn();
      await onDone(typeof warning === 'string' ? warning : undefined);
    } catch (err) {
      setInfo('');
      setError(errorText(err));
      setBusy(false);
    }
  };

  const saveNote = (dirCode: string) =>
    note.trim() === (resident?.note || '')
      ? Promise.resolve()
      : gapi('PUT', `/residents/${encodeURIComponent(dirCode)}/note`, { note });

  return {
    note,
    setNote,
    email,
    setEmail,
    portalEnabled,
    setPortalEnabled,
    busy,
    suggesting,
    info,
    setInfo,
    error,
    setError,
    welcomeOpen,
    setWelcomeOpen,
    dialog,
    confirm,
    nextEmail,
    willDisablePortal,
    willReplaceResident,
    suggestCode,
    resendInvite,
    run,
    saveNote,
  };
}

interface PortalEmailFormState {
  email: string;
  setEmail: (value: string) => void;
  nextEmail: string;
  portalEnabled: boolean;
  setPortalEnabled: (checked: boolean) => void;
  willDisablePortal: boolean;
  willReplaceResident: boolean;
  busy: boolean;
  resendInvite: () => void;
}

function PortalEmailSection({
  form,
  resident,
  phoneMode,
}: {
  form: PortalEmailFormState;
  resident: ResidentRow | null;
  phoneMode: boolean;
}) {
  return (
    <Surface level={2} radius="md" pad={16}>
      <Stack gap={12}>
        <Inline gap={8} align="center" wrap>
          <Typography variant="bodyMedium" as="span" style={{ fontWeight: 500 }}>
            Resident Portal &amp; Email
          </Typography>
          {resident?.portalEnabled && (
            <StatusChip
              size="sm"
              tone={resident.portalInvited ? 'warning' : 'success'}
              label={resident.portalInvited ? 'Invited' : 'Active'}
            />
          )}
          {resident?.portalEnabled && resident.portalInvited && (
            <Button variant="text" size="xs" disabled={form.busy} onClick={form.resendInvite}>
              Resend invite
            </Button>
          )}
        </Inline>
        <div style={PORTAL_GRID_STYLE}>
          <Field label="Resident email (local only)">
            <TextField
              density={phoneMode ? 'default' : 'compact'}
              type="email"
              placeholder="resident@example.com"
              ariaLabel="Resident email"
              style={{ width: '100%' }}
              value={form.email}
              onInput={(event) => form.setEmail(event.detail.value)}
            />
          </Field>
          <FieldRow
            disabled={!form.nextEmail}
            control={
              <Switch
                checked={Boolean(form.nextEmail && form.portalEnabled)}
                disabled={!form.nextEmail}
                onChange={(event) => form.setPortalEnabled(event.detail.checked)}
              />
            }
            label="Enable Resident Portal / gate access for this resident"
          />
        </div>
        {form.willDisablePortal && (
          <Alert severity="warning">
            Disabling portal access (or clearing email) immediately revokes this unit&apos;s access
            and permanently wipes the previous resident&apos;s password, passkeys, and active
            sessions if they have no other units.
          </Alert>
        )}
        {form.willReplaceResident && (
          <Alert severity="warning">
            Changing email will revoke and wipe the previous resident&apos;s access (password &amp;
            passkeys) and start fresh onboarding for <strong>{form.nextEmail}</strong> (binding
            automatically if they already have an account).
          </Alert>
        )}
      </Stack>
    </Surface>
  );
}

function ResidentNotesField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Notes" help="notes">
      <TextArea
        rows={2}
        fullWidth
        maxLength={NOTE_MAX}
        aria-label="Notes"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        wrapperStyle={{ maxWidth: 640 }}
      />
    </Field>
  );
}

function ResidentForm1812({
  resident,
  hideTitle = false,
  gatePhone,
  siteName,
  emptyCodes,
  adminPhone,
  grantAccessDigit,
  entryCodeDigits = DEFAULT_ENTRY_CODE_DIGITS_1812,
  gapi,
  onDone,
  onAdminPhoneSaved,
  onCancel,
}: Pick<
  ResidentFormProps,
  | 'resident'
  | 'hideTitle'
  | 'gatePhone'
  | 'siteName'
  | 'emptyCodes'
  | 'adminPhone'
  | 'grantAccessDigit'
  | 'entryCodeDigits'
  | 'gapi'
  | 'onDone'
  | 'onAdminPhoneSaved'
  | 'onCancel'
>) {
  const phoneMode = usePhone();
  const [slotKey, setSlotKey] = useState(resident ? resident.directoryCode : emptyCodes[0] || '');
  const [name, setName] = useState(resident ? resident.name : '');
  const [phone, setPhone] = useState(resident ? resident.phone : '');
  const [devType, setDevType] = useState<DevType1812 | ''>(resident?.devType || '');
  const [deviceNumber, setDeviceNumber] = useState(resident?.deviceNumber || '');
  const [timeZones, setTimeZones] = useState<number[]>(
    resident?.timeZones ? [...resident.timeZones] : [],
  );
  const initialRelayMode: RelayMode1812 = resident?.relayMode || 'momentary';
  const [relayMode, setRelayMode] = useState<RelayMode1812>(initialRelayMode);
  const form = useResidentFormState({ resident, gapi, onDone });
  const {
    note,
    setNote,
    portalEnabled,
    busy,
    suggesting,
    info,
    setInfo,
    error,
    setError,
    welcomeOpen,
    setWelcomeOpen,
    dialog,
    confirm,
    nextEmail,
    suggestCode,
    run,
    saveNote,
  } = form;

  const deviceOnly = resident
    ? Boolean(resident.deviceOnly || isDeviceOnlySlot1812(resident.directoryCode))
    : isDeviceOnlySlot1812(slotKey);
  const phoneAllowed = phoneAllowedForSlot1812(slotKey);
  const noun = deviceOnly ? 'device' : 'resident';
  const generateCode = () =>
    suggestCode('access code', entryCodeDigits, (next) => {
      setDevType('access_code');
      setDeviceNumber(next);
    });

  function save() {
    if (!slotKey) {
      setInfo('');
      setError('Select a vacant slot.');
      return;
    }
    const nameErr = validateName1812(name, deviceOnly);
    if (nameErr) {
      setInfo('');
      setError(nameErr);
      return;
    }
    const effectivePhone = phoneAllowed ? phone.trim() : '';
    const phoneErr = validatePhone1812(effectivePhone, slotKey);
    if (phoneErr) {
      setInfo('');
      setError(phoneErr);
      return;
    }
    const devErr = validateDeviceNumber1812(devType, deviceNumber);
    if (devErr) {
      setInfo('');
      setError(devErr);
      return;
    }
    if (deviceOnly && !name.trim() && (!devType || !deviceNumber.trim())) {
      setInfo('');
      setError('A device-only slot requires a device number or name.');
      return;
    }
    const tzErr = validateTimeZones1812(timeZones);
    if (tzErr) {
      setInfo('');
      setError(tzErr);
      return;
    }
    if (note.trim().length > NOTE_MAX) {
      setInfo('');
      setError(`A note is at most ${NOTE_MAX} characters.`);
      return;
    }

    const initialDevType = resident?.devType || '';
    const initialDeviceNumber = resident?.deviceNumber || '';
    const rawEdited = devType !== initialDevType || deviceNumber !== initialDeviceNumber;
    const formattedDevice =
      devType && deviceNumber.trim()
        ? formatDeviceNumber1812(devType, deviceNumber, entryCodeDigits)
        : '';
    const nextDevType = formattedDevice ? devType : '';
    const devEdited =
      rawEdited && (nextDevType !== initialDevType || formattedDevice !== initialDeviceNumber);
    const initialTimeZones = resident?.timeZones ?? [];
    const tzChanged =
      timeZones.length !== initialTimeZones.length ||
      timeZones.some((tz, idx) => tz !== initialTimeZones[idx]);

    if (resident) {
      const patch: Record<string, unknown> = { directoryCode: resident.directoryCode };
      if (name !== resident.name) patch.name = name;
      if (phoneAllowed && effectivePhone !== (resident.phone || '')) patch.phone = effectivePhone;
      if (devEdited) {
        patch.devType = nextDevType;
        patch.deviceNumber = formattedDevice;
      }
      if (tzChanged) patch.timeZones = timeZones;
      if (relayMode !== initialRelayMode) patch.relayMode = relayMode;
      if (!deviceOnly) {
        if (nextEmail !== (resident.email || '')) patch.email = nextEmail;
        if (Boolean(nextEmail && portalEnabled) !== Boolean(resident.portalEnabled)) {
          patch.portalEnabled = Boolean(nextEmail && portalEnabled);
        }
      }
      void run('Saving…', async () => {
        if (Object.keys(patch).length > 1) {
          await gapi('PUT', `/residents/${encodeURIComponent(resident.directoryCode)}`, patch);
        }
        await saveNote(resident.directoryCode);
      });
      return;
    }
    const body: Record<string, unknown> = {
      name,
      phone: effectivePhone,
      devType: formattedDevice ? devType : '',
      deviceNumber: formattedDevice,
      timeZones,
      relayMode,
      ...(!deviceOnly && {
        email: nextEmail,
        portalEnabled: Boolean(nextEmail && portalEnabled),
      }),
    };
    void run('Creating…', async () => {
      await gapi('POST', '/residents', { ...body, directoryCode: slotKey, deviceOnly });
      try {
        await saveNote(slotKey);
        return undefined;
      } catch (err) {
        return `${deviceOnly ? 'Device' : 'Resident'} ${slotKey} was created, but the note could not be saved: ${errorText(err)}`;
      }
    });
  }

  async function clearSlot() {
    if (
      !resident ||
      !(await confirm({
        title: `Delete ${noun} "${resident.name || resident.directoryCode}"?`,
        action: `Delete ${noun}`,
        color: 'red',
        body: 'This clears this slot in the working copy. Nothing is sent to the gate until you Send to gate.',
      }))
    )
      return;
    void run('Deleting…', () =>
      gapi('DELETE', `/residents/${encodeURIComponent(resident.directoryCode)}`),
    );
  }

  const devMax = devType ? deviceNumberMax1812(devType) : null;

  return (
    <Stack gap={16} onClick={(event) => event.stopPropagation()}>
      {dialog}
      {!resident && !hideTitle && <Typography variant="titleLarge">Add {noun}</Typography>}
      {resident && (
        <Inline gap={8} align="center">
          <StatusChip size="sm" tone="primary" label={`Slot ${resident.directoryCode}`} />
          {deviceOnly && <StatusChip size="sm" label="Device-only" />}
        </Inline>
      )}
      <div style={FORM_GRID_STYLE}>
        {!resident && (
          <Field label="Slot (01..50 directory, dev-51..dev-100 device-only)">
            <Choice
              value={slotKey}
              onChange={(next) => setSlotKey(next)}
              ariaLabel="Slot"
              options={emptyCodes.map(
                (key) =>
                  [
                    key,
                    isDeviceOnlySlot1812(key) ? `${key} (Device-only)` : `${key} (Directory)`,
                  ] as const,
              )}
            />
          </Field>
        )}
        <Field label={deviceOnly ? 'Name (optional)' : 'Name'}>
          <TextField
            density={phoneMode ? 'default' : 'compact'}
            maxlength={NAME_MAX_LENGTH_1812}
            ariaLabel="Name"
            style={{ width: '100%' }}
            value={name}
            onInput={(event) => setName(event.detail.value)}
          />
        </Field>
        <Field label="Phone (DirCode 24..50 only)">
          <TextField
            density={phoneMode ? 'default' : 'compact'}
            disabled={!phoneAllowed}
            placeholder={phoneAllowed ? '(555)010-1234' : 'Unavailable on this slot'}
            supportingText={
              phoneAllowed
                ? 'Up to 20 chars: digits and * # , - ( )'
                : 'Phone numbers require directory codes 24..50.'
            }
            maxlength={PHONE_MAX_LENGTH_1812}
            ariaLabel="Phone number"
            style={{ width: '100%' }}
            value={phoneAllowed ? phone : ''}
            onInput={(event) => setPhone(event.detail.value)}
          />
          {!phoneAllowed && Boolean(resident?.phone) && (
            <DormantValuesNote
              message={`Stored phone on this slot (not used here): ${resident?.phone}`}
            />
          )}
        </Field>
        <Field label="Device type">
          <Choice
            value={devType}
            onChange={(next) => setDevType(next as DevType1812 | '')}
            ariaLabel="Device type"
            options={[
              ['', 'None'] as const,
              ...DEV_TYPES_1812.map((type) => [type, DEV_TYPE_LABELS_1812[type]] as const),
            ]}
          />
        </Field>
        <Field label="Device number">
          <Stack gap={4}>
            <Inline gap={8} align="center">
              <TextField
                density={phoneMode ? 'default' : 'compact'}
                disabled={!devType}
                inputmode="numeric"
                ariaLabel="Device number"
                style={{ flex: 1, minWidth: 0 }}
                value={deviceNumber}
                onInput={(event) => setDeviceNumber(event.detail.value)}
              />
              {devType === 'access_code' && (
                <Button
                  variant="tonal"
                  size="s"
                  style={{ flexShrink: 0 }}
                  onClick={generateCode}
                  disabled={busy || suggesting}
                  title={`Suggest a random non-colliding ${entryCodeDigits}-digit access code`}
                >
                  {suggesting ? 'Suggesting…' : 'Generate'}
                </Button>
              )}
            </Inline>
            <Typography variant="bodySmall" tone="muted">
              {devMax !== null ? `0..${devMax}` : 'Choose a device type first.'}
            </Typography>
          </Stack>
        </Field>
        <Field label="Relay mode">
          <Choice
            value={relayMode}
            onChange={(next) => setRelayMode(next === 'hold' ? 'hold' : 'momentary')}
            ariaLabel="Relay mode"
            options={
              [
                ['momentary', 'Momentary'],
                ['hold', 'Hold'],
              ] as const
            }
          />
        </Field>
      </div>
      <Stack gap={6}>
        <Typography variant="bodyMedium" tone="muted">
          Time zones
        </Typography>
        <Inline gap={8} wrap>
          {TIME_ZONES_1812.map((tz) => {
            const active = timeZones.includes(tz);
            return (
              <MobileFilterChip
                key={tz}
                label={`T${tz}`}
                selected={active}
                onClick={() => setTimeZones((cur) => toggleTimeZone1812(cur, tz))}
              />
            );
          })}
        </Inline>
        <Typography variant="bodySmall" tone="muted">
          T0 excludes T1..T6; T1 and T2 exclude T3..T6. Selecting a conflicting zone clears the
          previous selection.
        </Typography>
      </Stack>
      {!deviceOnly && <PortalEmailSection form={form} resident={resident} phoneMode={phoneMode} />}
      <ResidentNotesField value={note} onChange={setNote} />
      {error && <Alert severity="error">{error}</Alert>}
      <Inline gap={12} align="center" wrap>
        <Button
          variant="filled"
          onClick={save}
          disabled={busy || (!resident && emptyCodes.length === 0)}
        >
          {resident ? 'Save to working copy' : `Create ${noun}`}
        </Button>
        {!deviceOnly && (
          <Button variant="tonal" onClick={() => setWelcomeOpen(true)} disabled={busy}>
            Welcome &amp; PDF…
          </Button>
        )}
        {resident && (
          <Button variant="tonal" className="dk-tone-error" onClick={clearSlot} disabled={busy}>
            Delete {noun}
          </Button>
        )}
        {onCancel && (
          <Button variant="text" onClick={onCancel}>
            {resident ? 'Close editor' : 'Cancel'}
          </Button>
        )}
        {info && (
          <Typography variant="bodyMedium" tone="muted" as="span">
            {info}
          </Typography>
        )}
      </Inline>
      {!deviceOnly && (
        <WelcomeInstructionsDialog
          open={welcomeOpen}
          onOpenChange={setWelcomeOpen}
          phone={gatePhone}
          siteName={siteName}
          resident={{
            name: name.trim(),
            directoryCode: (resident ? resident.directoryCode : slotKey).trim(),
            entryCode: devType === 'access_code' ? deviceNumber.trim() : '',
            hidden: false,
            cards: devType === 'card' && deviceNumber.trim() ? [deviceNumber.trim()] : [],
          }}
          defaultAdminPhone={adminPhone}
          defaultGrantDigit={grantAccessDigit}
          onAdminPhoneSaved={onAdminPhoneSaved}
        />
      )}
    </Stack>
  );
}

/**
 * Edits a resident (every field) or vendor (name, entry code, security level, cards) in the working copy, or adds a new one
 * (r null). Nothing goes to the gate until Send. Floor and elevator reference are hidden when the gate's features
 * turn them off; their values are kept.
 *
 * @param props - Component props.
 * @param props.resident - Resident/vendor row.
 * @param props.vendor - Whether the entry is a vendor.
 * @param props.dirDigits - Number of digits in directory codes (1–4).
 * @param props.emptyCodes - List of currently vacant directory codes.
 * @param props.devices - Configured Device Association card ranges.
 * @param props.features - Visible feature toggles (`floors`, `elevators`).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onDone - Callback invoked when the action completes.
 * @param props.onCancel - Callback invoked when the user cancels.
 * @returns Rendered React element.
 */
export function ResidentForm(props: ResidentFormProps) {
  if (props.is1812) {
    return (
      <ResidentForm1812
        resident={props.resident}
        hideTitle={props.hideTitle}
        gatePhone={props.gatePhone}
        siteName={props.siteName}
        emptyCodes={props.emptyCodes}
        adminPhone={props.adminPhone}
        grantAccessDigit={props.grantAccessDigit}
        entryCodeDigits={props.entryCodeDigits}
        gapi={props.gapi}
        onDone={props.onDone}
        onAdminPhoneSaved={props.onAdminPhoneSaved}
        onCancel={props.onCancel}
      />
    );
  }
  return <ResidentFormSeries30 {...props} />;
}

function ResidentFormSeries30({
  resident,
  vendor,
  hideTitle = false,
  gatePhone,
  siteName,
  dirDigits,
  emptyCodes,
  adminPhone,
  grantAccessDigit,
  devices,
  features,
  gapi,
  onDone,
  onAdminPhoneSaved,
  onCancel,
}: ResidentFormProps) {
  const phoneMode = usePhone();
  const caps = useGateCapabilities();
  const showCards = caps?.supportsCards === true;
  const showSecurityLevel = caps?.supportsSecurityLevels === true;
  const showElevators = caps?.supportsElevators === true;
  const [code, setCode] = useState(
    resident
      ? resident.directoryCode
      : emptyCodes.find((emptyCode) => !reservedCode(emptyCode)) || '',
  );
  const [name, setName] = useState(resident ? resident.name : '');
  const [phone, setPhone] = useState(resident ? phoneFull(resident) : '');
  const [hidden, setHidden] = useState(Boolean(resident?.hidden));
  const [entryCode, setEntryCode] = useState(resident ? resident.entryCode : '');
  const initialSecurity = resident ? String(resident.securityLevel) : '1';
  const initialFloor = resident ? String(resident.floor) : '';
  const initialElevatorRef = resident
    ? resident.elevatorRef
      ? String(resident.elevatorRef)
      : ''
    : '1';
  const initialCards = useMemo(() => (resident ? [...resident.cards] : []), [resident]);
  const [securityLevel, setSecurity] = useState(initialSecurity);
  const [floor, setFloor] = useState(initialFloor);
  const [elevatorRef, setElevator] = useState(initialElevatorRef);
  const [cards, setCards] = useState(initialCards);
  const form = useResidentFormState({ resident, gapi, onDone });
  const {
    note,
    setNote,
    portalEnabled,
    busy,
    suggesting,
    info,
    setInfo,
    error,
    setError,
    welcomeOpen,
    setWelcomeOpen,
    dialog,
    confirm,
    nextEmail,
    suggestCode,
    run,
    saveNote,
  } = form;
  const noun = vendor ? 'vendor' : 'resident';
  const orderedEmptyCodes = useMemo(
    () => [
      ...emptyCodes.filter((emptyCode) => !reservedCode(emptyCode)),
      ...emptyCodes.filter(reservedCode),
    ],
    [emptyCodes],
  );
  const generateCode = () => suggestCode('entry code', 4, setEntryCode);

  /**
   * The edit payload; the combined phone is split into area code (3 digits, or 1 + area code for long distance)
   * and the 7-digit number.
   *
   * @returns `Record<string, unknown> | null` result.
   */
  function payload(): Record<string, unknown> | null {
    const cardsChanged =
      cards.length !== initialCards.length || cards.some((card, idx) => card !== initialCards[idx]);
    const out: Record<string, unknown> = {};
    if (!resident || name !== resident.name) out.name = name;
    if (!resident || entryCode !== resident.entryCode) out.entryCode = entryCode;
    if (!resident || cardsChanged) out.cards = cards;
    if (!resident || securityLevel !== initialSecurity) {
      out.securityLevel = Number(securityLevel);
    }
    if (vendor) return stripUnsupportedResidentFields(out, caps);
    const full = phone.replace(/\D/g, '');
    if (
      full &&
      full.length !== 7 &&
      full.length !== 10 &&
      !(full.length === 11 && full[0] === '1')
    ) {
      setInfo('');
      setError(
        'Phone must be 7 digits, 10 with area code, or 11 starting with 1 for long distance.',
      );
      return null;
    }
    const phoneChanged = !resident || phone !== phoneFull(resident);
    const floorChanged = !resident || floor !== initialFloor;
    const sendElevator = resident ? elevatorRef !== initialElevatorRef : features.elevators;
    const emailChanged = !resident || nextEmail !== (resident.email || '');
    const portalChanged =
      !resident || Boolean(nextEmail && portalEnabled) !== Boolean(resident.portalEnabled);
    return stripUnsupportedResidentFields(
      {
        ...out,
        ...hiddenToggle.patch,
        ...(phoneChanged ? { areaCode: full.slice(0, -7), phone: full.slice(-7) } : {}),
        ...(floorChanged ? { floor: residentFloorPayload(floor) } : {}),
        ...(sendElevator ? { elevatorRef: Number(elevatorRef) } : {}),
        ...(emailChanged ? { email: nextEmail } : {}),
        ...(portalChanged ? { portalEnabled: Boolean(nextEmail && portalEnabled) } : {}),
      },
      caps,
    );
  }

  function save() {
    const body = payload();
    if (!body) return;
    if (note.trim().length > NOTE_MAX) {
      setInfo('');
      setError(`A note is at most ${NOTE_MAX} characters.`);
      return;
    }
    if (resident) {
      void run('Saving…', async () => {
        if (Object.keys(body).length > 0) {
          await gapi('PUT', `/residents/${encodeURIComponent(resident.directoryCode)}`, {
            ...body,
            directoryCode: resident.directoryCode,
          });
        }
        await saveNote(resident.directoryCode);
      });
      return;
    }
    if (code.length !== dirDigits || !/^\d+$/.test(code)) {
      setInfo('');
      setError(`Enter a ${dirDigits}-digit directory code.`);
      return;
    }
    if (!name.trim()) {
      setInfo('');
      setError('A name is required.');
      return;
    }
    void run('Creating…', async () => {
      await gapi('POST', '/residents', { ...body, directoryCode: code, vendor });
      try {
        await saveNote(code);
        return undefined;
      } catch (err) {
        return `${vendor ? 'Vendor' : 'Resident'} ${code} was created, but the note could not be saved: ${errorText(err)}`;
      }
    });
  }

  const who = resident ? `${resident.name || '(no name)'} · code ${resident.directoryCode}` : '';
  /** Delete: empties the slot (the directory code stays, as the gate marks an empty slot). */
  async function clearSlot() {
    if (
      !resident ||
      !(await confirm({
        title: `Delete ${noun} "${who}"?`,
        action: `Delete ${noun}`,
        color: 'red',
        body: 'This clears the name, phone, entry code and all cards for this directory slot in the working copy. The slot (directory code) itself stays, matching how the gate marks an empty slot. Nothing is sent to the gate until you Send.',
      }))
    )
      return;
    void run('Deleting…', () =>
      gapi('DELETE', `/residents/${encodeURIComponent(resident.directoryCode)}`),
    );
  }
  /** Remove code: takes the directory code itself off the gate. */
  async function removeCode() {
    if (
      !resident ||
      !(await confirm({
        title: `Remove directory code ${resident.directoryCode}?`,
        action: 'Remove code',
        color: 'red',
        body: `"${who}": this deletes the entry, phone record and all cards, and takes code ${resident.directoryCode} off the gate (it will no longer be a vacant slot). Nothing is sent to the gate until you Send.`,
      }))
    )
      return;
    void run('Removing…', () =>
      gapi('DELETE', `/directory-codes/${encodeURIComponent(resident.directoryCode)}`),
    );
  }

  const hiddenToggle = residentHiddenState({
    isExisting: Boolean(resident),
    initialHidden: Boolean(resident?.hidden),
    initialHadPhone: Boolean(resident && phoneFull(resident).replace(/\D/g, '')),
    hasName: name.slice(0, 15).trim() !== '',
    hasPhone: Boolean(phone.replace(/\D/g, '')),
    hidden,
  });

  return (
    <Stack gap={16} onClick={(event) => event.stopPropagation()}>
      {dialog}
      {!resident && !hideTitle && <Typography variant="titleLarge">Add {noun}</Typography>}
      <div style={FORM_GRID_STYLE}>
        {!resident && (
          <Field label="Directory code (vacant or new)" help="directoryCode">
            <TextField
              density={phoneMode ? 'default' : 'compact'}
              placeholder={`e.g. ${'5'.repeat(dirDigits)}`}
              inputmode="numeric"
              maxlength={dirDigits}
              suggestions={orderedEmptyCodes}
              ariaLabel="Directory code"
              style={{ width: '100%' }}
              value={code}
              onInput={(event) => setCode(event.detail.value)}
            />
            {reservedCode(code) && (
              <Typography variant="bodySmall" tone="warning">
                Codes {'0'.padStart(dirDigits, '0')} and {'1'.padStart(dirDigits, '0')} always get
                the maximum talk time; best kept for the office or an emergency number.
              </Typography>
            )}
          </Field>
        )}
        <Field label="Name">
          <TextField
            density={phoneMode ? 'default' : 'compact'}
            maxlength={15}
            ariaLabel="Name"
            style={{ width: '100%' }}
            value={name}
            onInput={(event) => setName(event.detail.value)}
          />
        </Field>
        {!vendor && (
          <Field label="Phone (area + number)">
            <PhoneField value={phone} onChange={setPhone} ariaLabel="Phone number" />
          </Field>
        )}
        <Field label="Entry code" help="entryCode">
          <Inline gap={8} align="center">
            <TextField
              density={phoneMode ? 'default' : 'compact'}
              inputmode="numeric"
              maxlength={4}
              ariaLabel="Entry code"
              style={{ flex: 1, minWidth: 0 }}
              value={entryCode}
              onInput={(event) => setEntryCode(event.detail.value)}
            />
            <Button
              variant="tonal"
              size="s"
              style={{ flexShrink: 0 }}
              onClick={generateCode}
              disabled={busy || suggesting}
              title="Suggest a random non-colliding 4-digit code (avoids repeating digits and sequences)"
            >
              {suggesting ? 'Suggesting…' : 'Generate'}
            </Button>
          </Inline>
        </Field>
        {showSecurityLevel && (
          <Field label="Security level" help="securityLevel">
            <Choice
              value={securityLevel}
              onChange={setSecurity}
              ariaLabel="Security level"
              options={Array.from({ length: 31 }, (_, i) => [String(i), securityText(i)] as const)}
            />
          </Field>
        )}
        {!vendor && (
          <>
            {showElevators && features.floors && (
              <Field label="Floor (blank = none)" help="floor">
                <NativeField
                  fullWidth
                  type="number"
                  min={1}
                  max={64}
                  aria-label="Floor"
                  value={floor}
                  onChange={(event) => setFloor(event.target.value)}
                />
              </Field>
            )}
            {showElevators && features.elevators && (
              <Field label="Elevator reference" help="elevatorRef">
                <Choice
                  value={elevatorRef}
                  onChange={setElevator}
                  ariaLabel="Elevator reference"
                  options={Array.from({ length: 8 }, (_, i) => String(i + 1))}
                />
              </Field>
            )}
            <Inline
              align="center"
              style={{
                paddingTop: phoneMode ? 0 : 22,
                minHeight: phoneMode ? undefined : 40,
                alignSelf: 'start',
              }}
            >
              <FieldRow
                disabled={!hiddenToggle.canToggleHidden}
                control={
                  <Switch
                    checked={hiddenToggle.checked}
                    disabled={!hiddenToggle.canToggleHidden}
                    aria-label="Hide from entry-panel directory"
                    onChange={(event) => setHidden(event.detail.checked)}
                  />
                }
                label={hiddenToggle.label}
                help={<HelpTip of="hidden" />}
              />
            </Inline>
          </>
        )}
      </div>
      {!vendor && <PortalEmailSection form={form} resident={resident} phoneMode={phoneMode} />}
      {showCards && <CardsEditor cards={cards} devices={devices} onChange={setCards} />}
      <ResidentNotesField value={note} onChange={setNote} />
      {error && <Alert severity="error">{error}</Alert>}
      <Inline gap={12} align="center" wrap>
        <Button variant="filled" onClick={save} disabled={busy}>
          {resident ? 'Save to working copy' : `Create ${noun}`}
        </Button>
        {!vendor && (
          <Button variant="tonal" onClick={() => setWelcomeOpen(true)} disabled={busy}>
            Welcome &amp; PDF…
          </Button>
        )}
        {resident && (
          <Button variant="tonal" className="dk-tone-error" onClick={clearSlot} disabled={busy}>
            Delete {noun}
          </Button>
        )}
        {resident && (
          <Button
            variant="tonal"
            className="dk-tone-error"
            onClick={removeCode}
            disabled={busy}
            title="Delete the entry and take the directory code off the gate"
          >
            Remove code
          </Button>
        )}
        {onCancel && (
          <Button variant="text" onClick={onCancel}>
            {resident ? 'Close editor' : 'Cancel'}
          </Button>
        )}
        {info && (
          <Typography variant="bodyMedium" tone="muted" as="span">
            {info}
          </Typography>
        )}
      </Inline>
      {!vendor && (
        <WelcomeInstructionsDialog
          open={welcomeOpen}
          onOpenChange={setWelcomeOpen}
          phone={gatePhone}
          siteName={siteName}
          resident={{
            name: name.trim(),
            directoryCode: (resident ? resident.directoryCode : code).trim(),
            entryCode: entryCode.trim(),
            hidden: hiddenToggle.checked,
            cards: cards.map((card) => card.trim()).filter(Boolean),
          }}
          defaultAdminPhone={adminPhone}
          defaultGrantDigit={grantAccessDigit}
          onAdminPhoneSaved={onAdminPhoneSaved}
        />
      )}
    </Stack>
  );
}
