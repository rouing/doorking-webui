/**
 * @module web/ui/settings/useGateSettings
 *
 * Gate settings from the working copy of names.bin, with unsaved edits kept on the page (keyed by setting).
 * Save writes them into the working copy; settings saved but not yet on the gate are "pending".
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { GateCapabilities, GateSettingRow, SettingsReply } from '../types.ts';
import { errorText, useGateCapabilities, WorkingCopySavedContext, type GateApi } from '../api.ts';
import { stripMaskedSecretEdits } from './setting-value-1812.ts';

/**
 * Gs show.
 *
 * @param value - Input value.
 * @returns Computed result.
 */
export const gsShow = (value: string) => (value === '' ? '(empty)' : `"${value}"`);

/** Filters setting rows whose `requires` capability flag is explicitly `false`. */
export function filterSettingsByCapabilities(
  fields: GateSettingRow[],
  capabilities?: Partial<GateCapabilities> | null,
): GateSettingRow[] {
  if (!capabilities) return fields;
  return fields.filter((row) => !(row.requires && capabilities[row.requires] === false));
}

export type GateSettings = ReturnType<typeof useGateSettings>;

/**
 * Use gate settings.
 *
 * @param gapi - Gate-scoped API fetch helper.
 * @returns Operation result.
 */
export function useGateSettings(gapi: GateApi) {
  const saved = useContext(WorkingCopySavedContext);
  const capabilities = useGateCapabilities();
  const [reply, setReply] = useState<SettingsReply | null>(null);
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const reqId = useRef(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const next = await gapi<SettingsReply>('GET', '/settings');
      if (reqId.current === id) {
        setReply(next);
        setError('');
      }
    } catch (err) {
      if (reqId.current === id) {
        setReply(null);
        setError(errorText(err));
      }
    }
  }, [gapi]);
  useEffect(() => {
    void load();
  }, [load]);

  const allFields = reply ? reply.fields : [];
  const fields = filterSettingsByCapabilities(allFields, capabilities);
  const current = (setting: GateSettingRow): string => edits[setting.key] ?? setting.value;
  const edit = (setting: GateSettingRow, value: string) =>
    setEdits(({ [setting.key]: _, ...rest }) =>
      value === setting.value ? rest : { ...rest, [setting.key]: value },
    );
  const field = (key: string) => allFields.find((setting) => setting.key === key);
  const pending = allFields.filter((setting) => setting.value !== setting.gate);
  const boardFile = reply
    ? reply.cache.files.find((file) => file.name === 'data1812.bin' || file.name === 'names.bin')
    : undefined;

  /**
   * Saves the edits for `keys` (all edits when omitted). Returns the server's { changed, changedBlocks }.
   *
   * @param [keys] - Optional list of setting keys to save (defaults to all edited keys).
   * @returns Promise resolving to the operation result.
   */
  const save = async (keys?: string[]) => {
    if (savingRef.current) return null;
    const rawBody = keys
      ? Object.fromEntries(Object.entries(edits).filter(([k]) => keys.includes(k)))
      : { ...edits };
    const body = stripMaskedSecretEdits(fields, rawBody);
    if (Object.keys(body).length === 0) return null;
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await gapi<{
        changed: { name: string; from: string; to: string }[];
        changedBlocks: number[];
      }>('PUT', '/settings', body);
      setEdits((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([k, v]) => !(k in body && body[k] === v)),
        ),
      );
      await Promise.all([load(), saved()]);
      return result;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const discard = (keys?: string[]) =>
    setEdits((current) =>
      keys ? Object.fromEntries(Object.entries(current).filter(([k]) => !keys.includes(k))) : {},
    );

  return {
    reply,
    error,
    fields,
    edits,
    saving,
    current,
    edit,
    field,
    save,
    discard,
    load,
    pending,
    blocks: (boardFile && boardFile.changedBlocks) || [],
    conflicts: reply ? reply.cache.conflicts : [],
  };
}
