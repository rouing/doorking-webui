/**
 * @module web/ui/settings/useGateSettings
 *
 * Gate settings from the working copy of names.bin, with unsaved edits kept on the page (keyed by setting).
 * Save writes them into the working copy; settings saved but not yet on the gate are "pending".
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { GateCapabilities, GateSettingRow, SettingsReply } from '../types.ts';
import { errorText, useGateCapabilities, WorkingCopySavedContext, type GateApi } from '../api.ts';
import { isAbortError, useRequestGuard } from '../lib/request-guard.ts';
import { stripMaskedSecretEdits } from './setting-value-1812.ts';

/** Formats a gate setting value for tooltips/diffs, rendering empty strings explicitly. */
export const formatSettingDisplay = (value: string) => (value === '' ? '(empty)' : `"${value}"`);

/** Filters setting rows to those with no `requires` capability or a truthy capability flag. */
export function filterSettingsByCapabilities(
  fields: GateSettingRow[],
  capabilities?: GateCapabilities | null,
): GateSettingRow[] {
  return fields.filter((row) => !(row.requires && !capabilities?.[row.requires]));
}

/**
 * Runs a `PUT /settings` save that survives unmount (only skips local React updates when unmounted)
 * while ignoring results when `gapi` has switched to a different gate.
 */
export async function runGateSettingsSave<T>(opts: {
  reqGapi: GateApi;
  getCurrentGapi: () => GateApi;
  isMounted: () => boolean;
  body: Record<string, string>;
  onClearEdits: (body: Record<string, string>) => void;
  load: () => Promise<void>;
  saved: () => T | Promise<T>;
}) {
  const result = await opts.reqGapi<{
    changed: { name: string; from: string; to: string }[];
    changedBlocks: number[];
  }>('PUT', '/settings', opts.body);
  if (opts.getCurrentGapi() !== opts.reqGapi) return null;
  if (opts.isMounted()) {
    opts.onClearEdits(opts.body);
    await Promise.all([opts.load(), opts.saved()]);
  } else {
    await opts.saved();
  }
  return result;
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
  const mountedRef = useRef(true);
  const gapiRef = useRef(gapi);
  gapiRef.current = gapi;
  const loadGuard = useRequestGuard();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const token = loadGuard.begin();
    try {
      const next = await gapi<SettingsReply>('GET', '/settings', undefined, {
        signal: token.signal,
      });
      if (token.isCurrent()) {
        setReply(next);
        setError('');
      }
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) return;
      setReply(null);
      setError(errorText(err));
    } finally {
      token.done();
    }
  }, [gapi, loadGuard]);

  useEffect(() => {
    setReply(null);
    setError('');
    setEdits({});
    savingRef.current = false;
    setSaving(false);
    void load();
    return () => {
      loadGuard.abort();
    };
  }, [load, loadGuard]);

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
    const reqGapi = gapi;
    savingRef.current = true;
    setSaving(true);
    try {
      return await runGateSettingsSave({
        reqGapi,
        getCurrentGapi: () => gapiRef.current,
        isMounted: () => mountedRef.current,
        body,
        onClearEdits: (savedBody) =>
          setEdits((current) =>
            Object.fromEntries(
              Object.entries(current).filter(([k, v]) => !(k in savedBody && savedBody[k] === v)),
            ),
          ),
        load,
        saved,
      });
    } catch (err) {
      if (gapiRef.current !== reqGapi || !mountedRef.current) return null;
      throw err;
    } finally {
      if (gapiRef.current === reqGapi) {
        savingRef.current = false;
        if (mountedRef.current) setSaving(false);
      }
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
