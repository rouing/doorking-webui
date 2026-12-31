/**
 * @module web/ui/settings/ServerPrefs
 *
 * Server-stored gate preferences shared across every account managing a gate (not written to the physical gate):
 * relay display names and Device Association card-code ranges.
 */
import { useContext, useEffect, useReducer, useRef, useState } from 'react';
import { PrefsReloadContext } from '../gate-data.ts';
import { createEditModel, reduceEditModel, shownValues } from '../lib/form-edits.ts';
import {
  buildDeviceAssociationPayload,
  createDeviceAssociationRows,
  reconcileDeviceAssociationRows,
  type DeviceAssociationRow,
} from '../lib/prefs-forms.ts';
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
import { DroppedEditsNotice, SettingCard } from './settings-primitives.tsx';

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
 * The display name of one relay. Saved on blur or Enter; blank resets to "Relay N".
 * Stored on the server and shared by every account that manages the gate; not sent to the gate.
 */
export function RelayNameBox({
  relay,
  prefs,
  gapi: _gapi,
  onSaved,
  fullWidth = false,
  label,
  systemFamily,
}: RelayNameBoxProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const k = String(relay);
  const saved = (prefs.relayLabels && prefs.relayLabels[k]) || `Relay ${k}`;
  const prefsReload = useContext(PrefsReloadContext);
  const [model, dispatch] = useReducer(reduceEditModel<Record<string, string>>, undefined, () =>
    createEditModel<Record<string, string>>({ [k]: saved }, prefsReload.revision),
  );
  const value = shownValues(model)[k] ?? saved;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const savingRef = useRef(false);
  useEffect(() => {
    if (prefsReload.failed) {
      dispatch({ type: 'reloadFailed', error: prefsReload.error });
    } else {
      dispatch({
        type: 'reloaded',
        values: { [k]: saved },
        revision: prefsReload.revision,
      });
    }
  }, [k, saved, prefsReload.failed, prefsReload.error, prefsReload.revision]);
  if (isSeries1812(systemFamily)) return null;
  const save = async () => {
    if (savingRef.current || model.revision === null) return;
    const basedOn = model.revision;
    const next = value.trim() || `Relay ${k}`;
    if (next === saved) {
      dispatch({ type: 'discard', keys: [k] });
      setError('');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    dispatch({ type: 'edit', key: k, value: next });
    dispatch({ type: 'submit', keys: [k] });
    try {
      const reply = await prefsReload.savePrefs({ relayLabels: { [k]: next } }, basedOn);
      dispatch({
        type: 'saveOk',
        submitted: { [k]: next },
        answer: { [k]: reply.relayLabels?.[k] ?? next },
        revision: reply.revision ?? basedOn,
      });
      await onSaved();
    } catch (err) {
      dispatch({ type: 'saveFailed' });
      dispatch({ type: 'discard', keys: [k] });
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  return (
    <Stack gap={4} style={{ width: fullWidth ? '100%' : undefined }}>
      <TextField
        variant="filled"
        density={isPhone ? 'default' : 'compact'}
        label={label}
        value={value}
        disabled={pageDisabled || saving}
        error={Boolean(error)}
        supportingText={error || (saving ? 'Saving…' : undefined)}
        maxlength={24}
        aria-label={`Relay ${relay} name`}
        title={
          error ||
          'Relay name, saved when you leave the box. Stored on the server and shared by every account that manages this gate; not sent to the gate.'
        }
        style={{ width: fullWidth ? '100%' : '16ch' }}
        onInput={(event) => {
          dispatch({ type: 'edit', key: k, value: event.detail.value });
          if (error) setError('');
        }}
        onBlur={() => {
          void save();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <DroppedEditsNotice fields={model.droppedByReload} />
      {prefsReload.failed && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>Could not reload preferences ({prefsReload.error}).</span>
            <Button size="s" variant="tonal" onClick={() => void prefsReload.retry()}>
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
    </Stack>
  );
}

interface DeviceAssociationProps {
  prefs: GatePrefs;
  gapi: GateApi;
  onSaved: () => Promise<void>;
  flat?: boolean;
}

const MAX_DEVICE_ASSOCIATIONS = 10;

/**
 * Device Association: names for ranges of device codes (00000-65405), up to 10 rows. The server checks names,
 * ranges and overlaps on save.
 */
export function DeviceAssociation({ prefs, onSaved, flat = false }: DeviceAssociationProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const prefsReload = useContext(PrefsReloadContext);
  const savedList = (prefs.deviceAssociation ?? DEFAULT_DEVICE_ASSOCIATION).slice(
    0,
    MAX_DEVICE_ASSOCIATIONS,
  );
  const propKey = JSON.stringify(savedList);
  const savedListRef = useRef(savedList);
  savedListRef.current = savedList;
  const nextIdRef = useRef(1);
  const nextId = () => nextIdRef.current++;
  const savingRef = useRef(false);
  const ownSaveSeqRef = useRef(0);
  const ownSaveIdRef = useRef<string | null>(null);
  const [rowState, setRowState] = useState<{
    rows: DeviceAssociationRow[];
    droppedByReload: string[];
  }>(() => ({
    rows: createDeviceAssociationRows(savedList, nextId),
    droppedByReload: [],
  }));
  const { rows, droppedByReload } = rowState;
  const [basedOnRevision, setBasedOnRevision] = useState<string | null>(prefsReload.revision);
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const isOwnSave =
      prefsReload.origin.kind === 'save' &&
      ownSaveIdRef.current !== null &&
      prefsReload.origin.submissionId === ownSaveIdRef.current;
    if (isOwnSave || prefsReload.failed) return;
    setBasedOnRevision(prefsReload.revision);
    setRowState((prev) => reconcileDeviceAssociationRows(prev.rows, savedListRef.current, nextId));
  }, [propKey, prefsReload.revision, prefsReload.failed, prefsReload.origin]);
  const set = (rowId: number, key: keyof DeviceRange, value: string) => {
    setRowState((prev) => ({
      ...prev,
      rows: prev.rows.map((row) =>
        row.id === rowId ? { ...row, current: { ...row.current, [key]: value } } : row,
      ),
    }));
  };
  const visibleRows = rows.filter((row) => !row.deleted);
  const addRow = () => {
    setRowState((prev) =>
      prev.rows.filter((row) => !row.deleted).length >= MAX_DEVICE_ASSOCIATIONS
        ? prev
        : {
            ...prev,
            rows: [
              ...prev.rows,
              { id: nextId(), original: null, current: { name: '', from: '', to: '' } },
            ],
          },
    );
  };
  const removeRow = (rowId: number) => {
    setRowState((prev) => ({
      ...prev,
      rows: prev.rows.flatMap((row) => {
        if (row.id !== rowId) return [row];
        if (row.original === null) return [];
        return [{ ...row, deleted: true }];
      }),
    }));
  };
  const save = async () => {
    if (savingRef.current || basedOnRevision === null) return;
    const basedOn = basedOnRevision;
    const normalized = buildDeviceAssociationPayload(rows);
    if (JSON.stringify(normalized) === propKey) {
      setError('');
      setInfo('No changes to save.');
      return;
    }
    const submissionId = `device-assoc-${++ownSaveSeqRef.current}`;
    ownSaveIdRef.current = submissionId;
    savingRef.current = true;
    setSaving(true);
    setError('');
    setInfo('Saving…');
    try {
      const reply = await prefsReload.savePrefs(
        { deviceAssociation: normalized },
        basedOn,
        submissionId,
      );
      const savedReply = (reply.deviceAssociation ?? normalized).slice(0, MAX_DEVICE_ASSOCIATIONS);
      setRowState({
        rows: createDeviceAssociationRows(savedReply, nextId),
        droppedByReload: [],
      });
      setBasedOnRevision(reply.revision ?? basedOn);
      setInfo('Saved.');
      await onSaved(); // card transactions take their Event Type from these ranges
    } catch (err) {
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
    } finally {
      ownSaveIdRef.current = null;
      savingRef.current = false;
      setSaving(false);
    }
  };
  return (
    <SettingCard
      flat={flat}
      title={
        !flat ? (
          <>
            Device association
            <HelpTip of="deviceAssociation" />
          </>
        ) : undefined
      }
      description={
        <>
          Names (up to 12 characters) for ranges of device codes (00000–65405), like
          DoorKing32&apos;s <em>Dev Enable</em> window. Up to 10 rows; ranges may not overlap.
          Stored on the server and <strong>shared by every account that manages this gate</strong>.
          Not sent to the gate.
        </>
      }
    >
      <Stack gap={8} style={{ width: '100%', maxWidth: 640 }}>
        <Inline gap={8} align="center" justify="space-between" wrap>
          <Typography variant="labelSmall" tone="muted" tabularNums>
            {visibleRows.length} / {MAX_DEVICE_ASSOCIATIONS}
          </Typography>
          <Button
            size="s"
            variant="tonal"
            icon={ICON_SVG.add}
            disabled={pageDisabled || saving || visibleRows.length >= MAX_DEVICE_ASSOCIATIONS}
            onClick={addRow}
          >
            Add device association
          </Button>
        </Inline>
        {visibleRows.length === 0 ? (
          <Typography variant="bodyMedium" tone="muted">
            No device associations configured. Click <strong>Add device association</strong> to add
            a range.
          </Typography>
        ) : (
          visibleRows.map((row, i) => {
            const active = Boolean(
              row.current.name.trim() || row.current.from.trim() || row.current.to.trim(),
            );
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
                      density={isPhone ? 'default' : 'compact'}
                      placeholder="Device name"
                      value={row.current.name}
                      disabled={pageDisabled || saving}
                      maxlength={12}
                      aria-label={`Row ${i + 1} device name`}
                      style={{ flex: '1 1 auto', minWidth: 0 }}
                      onInput={(event) => set(row.id, 'name', event.detail.value)}
                    />
                    <IconButton
                      size="xs"
                      variant="standard"
                      className="dk-tone-error"
                      disabled={pageDisabled || saving}
                      icon={ICON_SVG.deleteOutlined}
                      aria-label={`Remove device association ${i + 1}`}
                      onClick={() => removeRow(row.id)}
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
                      density={isPhone ? 'default' : 'compact'}
                      placeholder="From"
                      value={row.current.from}
                      disabled={pageDisabled || saving}
                      maxlength={5}
                      inputmode="numeric"
                      aria-label={`Row ${i + 1} from`}
                      style={
                        isPhone
                          ? { flex: '1 1 0', minWidth: '10ch' }
                          : { width: '12ch', minWidth: '12ch', flexShrink: 0 }
                      }
                      onInput={(event) => set(row.id, 'from', event.detail.value)}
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
                      density={isPhone ? 'default' : 'compact'}
                      placeholder="To"
                      value={row.current.to}
                      disabled={pageDisabled || saving}
                      maxlength={5}
                      inputmode="numeric"
                      aria-label={`Row ${i + 1} to`}
                      style={
                        isPhone
                          ? { flex: '1 1 0', minWidth: '10ch' }
                          : { width: '12ch', minWidth: '12ch', flexShrink: 0 }
                      }
                      onInput={(event) => set(row.id, 'to', event.detail.value)}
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
          loading={saving}
          disabled={pageDisabled || saving || basedOnRevision === null}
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
      <DroppedEditsNotice fields={droppedByReload} />
      {prefsReload.failed && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>Could not reload preferences ({prefsReload.error}).</span>
            <Button size="s" variant="tonal" onClick={() => void prefsReload.retry()}>
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </SettingCard>
  );
}
