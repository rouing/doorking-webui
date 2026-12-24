import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, TextField } from 'material/react';
import type { DeviceRange, GatePrefs, SystemFamily } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { DEFAULT_DEVICE_ASSOCIATION, isSeries1812 } from '../lib/shared.ts';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  ICON_SVG,
  Inline,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

interface RelayNameBoxProps {
  relay: number;
  prefs: GatePrefs;
  gapi: GateApi;
  onSaved: () => Promise<void>;
  fullWidth?: boolean;
  label?: string;
  systemFamily?: SystemFamily;
}

/**
 * The name of one relay (a box in the Relays page's relay settings table). Saved on its own when the box loses
 * focus or on Enter; blank goes back to "Relay N". Shared by every account that manages the gate; not sent to it.
 *
 * @param props - Component props.
 * @param props.relay - Relay.
 * @param props.prefs - Gate-scoped preferences object.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onSaved - On saved.
 * @param props.fullWidth - Stretch input to fill its container (used on mobile relay cards).
 * @param props.label - Optional visible input label.
 * @returns Rendered React element.
 */
export function RelayNameBox({
  relay,
  prefs,
  gapi,
  onSaved,
  fullWidth = false,
  label,
  systemFamily,
}: RelayNameBoxProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const k = String(relay);
  const saved = (prefs.relayLabels && prefs.relayLabels[k]) || `Relay ${k}`;
  const [value, setValue] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setValue(saved);
  }, [saved]);
  if (isSeries1812(systemFamily)) return null;
  const save = async () => {
    const next = value.trim() || `Relay ${k}`;
    setValue(next);
    if (next === saved) {
      setError('');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await gapi('PUT', '/prefs', { relayLabels: { [k]: next } });
      await onSaved();
    } catch (err) {
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setSaving(false);
    }
  };
  return (
    <TextField
      variant="filled"
      density={phone ? 'default' : 'compact'}
      label={label}
      value={value}
      disabled={pageDisabled}
      error={Boolean(error)}
      supportingText={error || (saving ? 'Saving…' : undefined)}
      maxlength={24}
      aria-label={`Relay ${relay} name`}
      title={
        error ||
        'Relay name, saved when you leave the box. Shared by every account that manages this gate; not sent to the gate.'
      }
      style={{ width: fullWidth ? '100%' : '16ch' }}
      onInput={(event) => {
        setValue(event.detail.value);
        if (error) setError('');
      }}
      onBlur={() => {
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

interface DeviceAssociationProps {
  prefs: GatePrefs;
  gapi: GateApi;
  onSaved: () => Promise<void>;
  flat?: boolean;
}

const MAX_DEVICE_ASSOCIATIONS = 10;

interface DeviceRow extends DeviceRange {
  id: number;
}

/**
 * Device Association: names for ranges of device codes (00000-65405), up to 10 rows. The server checks names,
 * ranges and overlaps on save.
 *
 * @param props - Component props.
 * @param props.prefs - Gate-scoped preferences object.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onSaved - On saved.
 * @param [props.flat] - Omit outer Surface wrapper and duplicate heading when rendered inside an Accordion.
 * @returns Rendered React element.
 */
export function DeviceAssociation({ prefs, gapi, onSaved, flat = false }: DeviceAssociationProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const initialList = prefs.deviceAssociation ?? DEFAULT_DEVICE_ASSOCIATION;
  const nextRowId = useRef(initialList.length + 1);
  const toRows = (list: DeviceRange[]): DeviceRow[] =>
    list
      .slice(0, MAX_DEVICE_ASSOCIATIONS)
      .map((row) => ({ id: nextRowId.current++, name: row.name, from: row.from, to: row.to }));
  const [rows, setRows] = useState<DeviceRow[]>(() =>
    initialList
      .slice(0, MAX_DEVICE_ASSOCIATIONS)
      .map((row, i) => ({ id: i + 1, name: row.name, from: row.from, to: row.to })),
  );
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const propKey = JSON.stringify(prefs.deviceAssociation ?? DEFAULT_DEVICE_ASSOCIATION);
  const lastPropKey = useRef(propKey);
  useEffect(() => {
    if (lastPropKey.current === propKey) return;
    lastPropKey.current = propKey;
    setRows(toRows(prefs.deviceAssociation ?? DEFAULT_DEVICE_ASSOCIATION));
  }, [propKey, prefs.deviceAssociation]);
  const set = (i: number, key: keyof DeviceRange, value: string) =>
    setRows((prev) => prev.map((row, j) => (j === i ? { ...row, [key]: value } : row)));
  const addRow = () => {
    setRows((prev) =>
      prev.length >= MAX_DEVICE_ASSOCIATIONS
        ? prev
        : [...prev, { id: nextRowId.current++, name: '', from: '', to: '' }],
    );
  };
  const removeRow = (index: number) => {
    setRows((prev) => prev.filter((_, j) => j !== index));
  };
  const save = async () => {
    setError('');
    setInfo('Saving…');
    try {
      const reply = await gapi<GatePrefs>('PUT', '/prefs', {
        deviceAssociation: rows.map((row) => ({
          name: row.name.trim(),
          from: row.from.trim(),
          to: row.to.trim(),
        })),
      });
      setRows(toRows(reply.deviceAssociation || []));
      setInfo('Saved.');
      await onSaved(); // card transactions take their Event Type from these ranges
    } catch (err) {
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
    }
  };
  const body = (
    <Stack gap={16}>
      {!flat && (
        <Typography variant="titleLarge" as="h2" style={{ display: 'flex', alignItems: 'center' }}>
          Device association
          <HelpTip of="deviceAssociation" />
        </Typography>
      )}
      <Typography variant="bodyMedium" tone="muted">
        Names (up to 12 characters) for ranges of device codes (00000–65405), like DoorKing32&apos;s{' '}
        <em>Dev Enable</em> window. Up to 10 rows; ranges may not overlap. Stored locally and{' '}
        <strong>shared by every account that manages this gate</strong>. Not sent to the gate.
      </Typography>
      <Stack gap={8} style={{ width: '100%', maxWidth: 640 }}>
        <Inline gap={8} align="center" justify="space-between" wrap>
          <Typography variant="labelSmall" tone="muted" tabularNums>
            {rows.length} / {MAX_DEVICE_ASSOCIATIONS}
          </Typography>
          <Button
            size="s"
            variant="tonal"
            icon={ICON_SVG.add}
            disabled={pageDisabled || rows.length >= MAX_DEVICE_ASSOCIATIONS}
            onClick={addRow}
          >
            Add device association
          </Button>
        </Inline>
        {rows.length === 0 ? (
          <Typography variant="bodyMedium" tone="muted">
            No device associations configured. Click <strong>Add device association</strong> to add
            a range.
          </Typography>
        ) : (
          rows.map((row, i) => {
            const active = Boolean(row.name.trim() || row.from.trim() || row.to.trim());
            return (
              <Surface
                key={row.id}
                level={2}
                radius="md"
                pad="12px 14px"
                style={{ width: '100%', boxSizing: 'border-box' }}
              >
                <Stack gap={10}>
                  <Inline gap={8} align="center" style={{ width: '100%' }}>
                    <StatusChip
                      size="sm"
                      tone={active ? 'primary' : 'neutral'}
                      label={`#${i + 1}`}
                      style={{
                        minWidth: 36,
                        flexShrink: 0,
                        justifyContent: 'center',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    />
                    <TextField
                      variant="filled"
                      density={phone ? 'default' : 'compact'}
                      placeholder="Device name"
                      value={row.name}
                      disabled={pageDisabled}
                      maxlength={12}
                      aria-label={`Row ${i + 1} device name`}
                      style={{ flex: '1 1 auto', minWidth: 0 }}
                      onInput={(event) => set(i, 'name', event.detail.value)}
                    />
                    <IconButton
                      size="xs"
                      variant="standard"
                      className="dk-tone-error"
                      disabled={pageDisabled}
                      icon={ICON_SVG.deleteOutlined}
                      aria-label={`Remove device association ${i + 1}`}
                      onClick={() => removeRow(i)}
                    />
                  </Inline>
                  <Inline gap={8} align="center" wrap style={{ width: '100%' }}>
                    <Typography
                      as="span"
                      variant="labelSmall"
                      tone="muted"
                      style={{ minWidth: 74, flexShrink: 0 }}
                    >
                      Code range
                    </Typography>
                    <TextField
                      variant="filled"
                      density={phone ? 'default' : 'compact'}
                      placeholder="From"
                      value={row.from}
                      disabled={pageDisabled}
                      maxlength={5}
                      inputmode="numeric"
                      aria-label={`Row ${i + 1} from`}
                      style={
                        phone
                          ? { flex: '1 1 0', minWidth: '10ch' }
                          : { width: '12ch', minWidth: '12ch', flexShrink: 0 }
                      }
                      onInput={(event) => set(i, 'from', event.detail.value)}
                    />
                    <Typography
                      as="span"
                      variant="labelSmall"
                      tone="muted"
                      style={{ flexShrink: 0 }}
                    >
                      –
                    </Typography>
                    <TextField
                      variant="filled"
                      density={phone ? 'default' : 'compact'}
                      placeholder="To"
                      value={row.to}
                      disabled={pageDisabled}
                      maxlength={5}
                      inputmode="numeric"
                      aria-label={`Row ${i + 1} to`}
                      style={
                        phone
                          ? { flex: '1 1 0', minWidth: '10ch' }
                          : { width: '12ch', minWidth: '12ch', flexShrink: 0 }
                      }
                      onInput={(event) => set(i, 'to', event.detail.value)}
                    />
                  </Inline>
                </Stack>
              </Surface>
            );
          })
        )}
      </Stack>
      <Inline gap={16} align="center" wrap>
        <Button
          variant="filled"
          disabled={pageDisabled}
          onClick={() => {
            void save();
          }}
        >
          Save
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
  return flat ? (
    body
  ) : (
    <Surface level={1} radius="lg" pad={20}>
      {body}
    </Surface>
  );
}
