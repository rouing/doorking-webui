/**
 * @module web/ui/settings/useGateSettings
 *
 * Gate settings from the working copy of names.bin, with unsaved edits kept on the page (keyed by setting).
 * Save writes them into the working copy; settings saved but not yet on the gate are "pending".
 */
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import { GateEventGenContext, GateResourcesContext, useResourceState } from '../gate-data.ts';
import { commandRelaysOf, isCommandRelayKey, reconcileRelayDraft } from '../lib/dormancy-draft.ts';
import { createEditModel, reduceEditModel, requestBody, shownValues } from '../lib/form-edits.ts';
import type { GateCapabilities, GateSettingRow } from '../types.ts';
import { useGateCapabilities, WorkingCopySavedContext, type GateApi } from '../api.ts';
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

/** True when a pending edit targets a whole dormant setting (excluding Tracker-locked resets). */
export function isWholeDormantPending(setting: GateSettingRow): boolean {
  return (
    setting.value !== setting.gate &&
    setting.dormant?.extent === 'whole' &&
    setting.dormant.code !== 'TRACKER_LOCKED'
  );
}

/** Splits settings into all pending edits and the subset that are wholly dormant. */
export function classifyPendingSettings(fields: readonly GateSettingRow[]): {
  pending: GateSettingRow[];
  dormantPending: GateSettingRow[];
} {
  const pending: GateSettingRow[] = [];
  const dormantPending: GateSettingRow[] = [];
  for (const setting of fields) {
    if (setting.value === setting.gate) continue;
    pending.push(setting);
    if (isWholeDormantPending(setting)) dormantPending.push(setting);
  }
  return { pending, dormantPending };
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
  const resources = useContext(GateResourcesContext);
  const settingsResource = resources?.settings ?? null;
  const settingsState = useResourceState(settingsResource);
  const capabilities = useGateCapabilities();
  const gateEventGen = useContext(GateEventGenContext);
  const lastGateEventGenRef = useRef(gateEventGen);
  const reply = settingsState.data;
  // From the same reply as the revision, so a save can't pair a new revision with an outdated relay list.
  const openableRelays = reply?.openableRelays;
  const commandRelays = useMemo(
    () => commandRelaysOf(openableRelays ?? [], capabilities),
    [openableRelays, capabilities],
  );
  const error = settingsState.error;
  const [model, dispatchModel] = useReducer(
    reduceEditModel<Record<string, string>>,
    undefined,
    () => createEditModel<Record<string, string>>({}, settingsState.revision),
  );
  const saving = settingsState.saving;
  const reloadFailed = Boolean(settingsState.error);
  const edits: Record<string, string> = {};
  for (const [k, entry] of Object.entries(model.entries)) {
    if (entry !== undefined) edits[k] = entry.value;
  }
  const shown = shownValues(model);
  const mountedRef = useRef(true);
  const gapiRef = useRef(gapi);
  gapiRef.current = gapi;
  const ownSaveSeqRef = useRef(0);
  const ownSaveIdRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!settingsResource) return;
    await settingsResource.load();
  }, [settingsResource]);

  // Reconcile local edit model on every snapshot, capability, or lock change (even with unchanged revision).
  // Skip the owner's emission from our own in-flight save so saveOk runs first and typing during save survives.
  useEffect(() => {
    if (settingsState.error && !settingsState.loading) {
      dispatchModel({ type: 'reloadFailed', error: settingsState.error });
    }
    const next = settingsState.data;
    if (!next) return;
    const isOwnSave =
      settingsState.origin.kind === 'save' &&
      ownSaveIdRef.current !== null &&
      settingsState.origin.submissionId === ownSaveIdRef.current;
    if (isOwnSave) return;
    // Keep secrets out of the baseline; masked values stay only in `settingsState.data`.
    const nextValues = Object.fromEntries(
      next.fields.map((row) => [row.key, row.secret ? '' : row.value]),
    );
    const editableVisible = new Set(
      filterSettingsByCapabilities(next.fields, capabilities)
        .filter((row) => row.editable)
        .map((row) => row.key),
    );
    const lockedKeys = next.fields
      .filter((row) => !editableVisible.has(row.key) || isCommandRelayKey(row.key, commandRelays))
      .map((row) => row.key);
    const secretKeys = next.fields.filter((row) => row.secret).map((row) => row.key);
    dispatchModel({
      type: 'reloaded',
      values: nextValues,
      lockedKeys,
      secretKeys,
      revision: settingsState.revision,
    });
  }, [
    settingsState.data,
    settingsState.revision,
    settingsState.origin,
    settingsState.error,
    settingsState.loading,
    capabilities,
    commandRelays,
  ]);

  useEffect(() => {
    dispatchModel({ type: 'discard' });
    void load();
  }, [gapi, load]);

  // Reload saved baselines on live `gate` events without discarding unsaved edits.
  useEffect(() => {
    if (lastGateEventGenRef.current === gateEventGen) return;
    lastGateEventGenRef.current = gateEventGen;
    void load();
  }, [gateEventGen, load]);

  // A layout effect, so a click right after the new relays show can't be overwritten by this correction.
  useLayoutEffect(() => {
    // Edits being saved are settled by saveOk or saveFailed first (the store stops saving before that).
    if (model.submitted || !openableRelays) return;
    // Wait until the model took over this reply, so drafts are compared with saved values of the same revision.
    if (model.revision !== settingsState.revision) return;
    const patch: Record<string, string> = {};
    for (const [key, entry] of Object.entries(model.entries)) {
      const savedVal = model.saved[key];
      if (!entry || savedVal === undefined) continue;
      const restored = reconcileRelayDraft(
        key,
        entry.value,
        savedVal,
        openableRelays,
        commandRelays,
      );
      if (restored !== entry.value) patch[key] = restored;
    }
    if (Object.keys(patch).length > 0) dispatchModel({ type: 'correctEdits', patch });
  }, [
    openableRelays,
    commandRelays,
    settingsState.revision,
    model.revision,
    model.entries,
    model.saved,
    model.submitted,
  ]);

  const allFields = reply ? reply.fields : [];
  const fields = filterSettingsByCapabilities(allFields, capabilities);
  const current = (setting: GateSettingRow): string => shown[setting.key] ?? setting.value;
  const edit = (setting: GateSettingRow, value: string) =>
    dispatchModel({ type: 'edit', key: setting.key, value });
  const field = (key: string) => allFields.find((setting) => setting.key === key);
  const { pending, dormantPending } = classifyPendingSettings(allFields);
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
    if (!settingsResource || saving || model.revision === null) return null;
    const basedOn = model.revision;
    const editableKeys = new Set(fields.filter((row) => row.editable).map((row) => row.key));
    const rawAll = requestBody(model);
    const rawBody: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawAll)) {
      if (v === undefined) continue;
      if (keys && !keys.includes(k)) continue;
      if (!editableKeys.has(k)) continue;
      const savedVal = model.saved[k];
      if (openableRelays && savedVal !== undefined) {
        const restored = reconcileRelayDraft(k, v, savedVal, openableRelays, commandRelays);
        if (restored === savedVal) continue;
        // Keep the draft equal to what is sent, so a successful save clears it.
        if (restored !== v) dispatchModel({ type: 'correctEdits', patch: { [k]: restored } });
        rawBody[k] = restored;
        continue;
      }
      rawBody[k] = v;
    }
    const body = stripMaskedSecretEdits(fields, rawBody);
    if (Object.keys(body).length === 0) return null;
    const reqGapi = gapi;
    const secretKeys = fields.filter((row) => row.secret && row.key in body).map((row) => row.key);
    const submissionId = `settings-${++ownSaveSeqRef.current}`;
    ownSaveIdRef.current = submissionId;
    dispatchModel({ type: 'submit', keys: Object.keys(body) });
    try {
      const saveReply = await settingsResource.save(body, basedOn, undefined, submissionId);
      if (gapiRef.current !== reqGapi || !mountedRef.current) return null;
      dispatchModel({
        type: 'saveOk',
        submitted: body,
        secretKeys,
        revision: saveReply.revision ?? basedOn,
      });
      if (saved) await saved();
      const changed = saveReply as unknown as {
        changed?: { name: string; from: string; to: string }[];
        changedBlocks?: number[];
      };
      return {
        changed: Array.isArray(changed.changed) ? changed.changed : [],
        changedBlocks: Array.isArray(changed.changedBlocks) ? changed.changedBlocks : [],
        ...(saveReply.revision !== undefined ? { revision: saveReply.revision } : {}),
      };
    } catch (err) {
      dispatchModel({ type: 'saveFailed' });
      if (gapiRef.current !== reqGapi || !mountedRef.current) return null;
      throw err;
    } finally {
      ownSaveIdRef.current = null;
    }
  };
  const discard = (keys?: string[]) => dispatchModel({ type: 'discard', keys });

  return {
    reply,
    openableRelays: openableRelays ?? [],
    error,
    reloadFailed,
    droppedByReload: model.droppedByReload,
    lockedByReload: model.lockedByReload,
    secretFields: allFields.filter((row) => row.secret).map((row) => row.key),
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
    dormantPending,
    blocks: (boardFile && boardFile.changedBlocks) || [],
    conflicts: reply ? reply.cache.conflicts : [],
  };
}
