/**
 * @module lib/form-edits
 *
 * Pure edit-lifecycle state machine:
 * - Each edit stores `{ value, base }` (the saved value it started from).
 * - `reloaded` drops edits when locked/hidden, when `value` equals the new saved value,
 *   when `base` changed underneath (recording `droppedByReload`), or for secrets when `revision` changed.
 * - Typing the old saved value back during an in-flight save stays an edit.
 *   `saveOk` adopts answer/submitted + new `revision` immediately and masks `secretKeys` to `''`.
 * - Immediate-save switches call `saveFailed` + `discard([key])` on failure.
 * - Reload failures keep last good data + Retry without blocking Save (server checks `expectedRevision`).
 */

export type EditReloadStatus = 'idle' | 'ok' | 'failed';

export interface EditEntry<V> {
  value: V;
  base: V;
}

export interface EditModelState<T extends Record<string, unknown>> {
  saved: T;
  /** Each active edit paired with the saved value it started from. */
  entries: Partial<{ [K in keyof T]: EditEntry<T[K]> }>;
  /** Snapshot of edits submitted to the server (kept during in-flight save or 202 check). */
  submitted: Partial<T> | null;
  /** Opaque server revision hash from the last GET / PUT answer. */
  revision: string | null;
  /** Keys dropped during the most recent reload because someone else changed them. */
  droppedByReload: (keyof T)[];
  lockedByReload: (keyof T)[];
  reloadStatus: EditReloadStatus;
  reloadError: string;
}

export type EditModelEvent<T extends Record<string, unknown>> =
  | { type: 'edit'; key: keyof T; value: T[keyof T] }
  | { type: 'editMany'; patch: Partial<T> }
  | { type: 'submit'; keys?: readonly (keyof T)[] }
  | {
      type: 'saveOk';
      answer?: Partial<T>;
      submitted?: Partial<T>;
      revision: string | null;
      secretKeys?: readonly (keyof T)[];
      /** True when acknowledging a subset of fields rather than settling the whole form. */
      partial?: boolean;
    }
  | { type: 'saveFailed'; keys?: readonly (keyof T)[] }
  | {
      type: 'reloaded';
      values: T;
      lockedKeys?: readonly (keyof T)[];
      revision: string | null;
      secretKeys?: readonly (keyof T)[];
      keepSecretsOnRevisionChange?: boolean;
    }
  | { type: 'reloadFailed'; error: string }
  | { type: 'lockFields'; keys: readonly (keyof T)[] }
  /** Replaces drafts that no longer fully apply and reports each one; never brings back a draft a reload dropped. */
  | { type: 'correctEdits'; patch: Partial<T> }
  | { type: 'settle' }
  | { type: 'discard'; keys?: readonly (keyof T)[] };

const hasOwn = (obj: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

/** Creates a clean edit-model state from initial saved values. */
export function createEditModel<T extends Record<string, unknown>>(
  saved: T,
  revision: string | null,
): EditModelState<T> {
  return {
    saved,
    entries: {},
    submitted: null,
    revision,
    droppedByReload: [],
    lockedByReload: [],
    reloadStatus: 'idle',
    reloadError: '',
  };
}

function applySingleEdit<T extends Record<string, unknown>>(
  state: EditModelState<T>,
  entries: Partial<{ [K in keyof T]: EditEntry<T[K]> }>,
  key: keyof T,
  value: T[keyof T],
): Partial<{ [K in keyof T]: EditEntry<T[K]> }> {
  const existing = entries[key];
  const base = existing ? existing.base : state.saved[key];
  const isSubmitted = Boolean(state.submitted && hasOwn(state.submitted, key));
  // Typing the old saved value back during an in-flight save stays an explicit edit.
  if (!isSubmitted && Object.is(value, state.saved[key])) {
    if (!existing) return entries;
    const next = { ...entries };
    delete next[key];
    return next;
  }
  return { ...entries, [key]: { value, base } };
}

/**
 * Wraps {@link reduceEditModel} so locked child drafts are preserved across local parent
 * toggles (`A -> B -> A`) and dropped only when newly locked on `reloaded`, or locked in
 * both shown and saved values on `settle` (reported) or `saveOk` (silent).
 */
export function createEditModelReducer<T extends Record<string, unknown>>(
  deriveLockedKeys: (values: T) => readonly (keyof T)[],
): (state: EditModelState<T>, event: EditModelEvent<T>) => EditModelState<T> {
  return (state, event) => {
    const next = reduceEditModel(state, event);
    if (
      event.type !== 'reloaded' &&
      event.type !== 'settle' &&
      (event.type !== 'saveOk' || event.partial)
    ) {
      return next;
    }
    const shownLocked = deriveLockedKeys(shownValues(next));
    if (shownLocked.length === 0) return next;
    const referenceLocked = new Set(
      event.type === 'reloaded'
        ? deriveLockedKeys(shownValues(state))
        : deriveLockedKeys(next.saved),
    );
    const toDrop = new Set(
      event.type === 'reloaded'
        ? shownLocked.filter((key) => !referenceLocked.has(key))
        : shownLocked.filter((key) => referenceLocked.has(key)),
    );
    if (toDrop.size === 0) return next;
    const nextEntries: Partial<{ [K in keyof T]: EditEntry<T[K]> }> = {};
    const dropped: (keyof T)[] = [];
    for (const key of Object.keys(next.entries) as (keyof T)[]) {
      const entry = next.entries[key];
      if (!entry) continue;
      if (toDrop.has(key)) {
        dropped.push(key);
        continue;
      }
      nextEntries[key] = entry;
    }
    if (dropped.length === 0) return next;
    const nextSubmitted = next.submitted ? { ...next.submitted } : null;
    if (nextSubmitted) {
      for (const key of toDrop) delete nextSubmitted[key];
    }
    return {
      ...next,
      entries: nextEntries,
      submitted: nextSubmitted && Object.keys(nextSubmitted).length > 0 ? nextSubmitted : null,
      ...(event.type !== 'saveOk' ? { lockedByReload: [...next.lockedByReload, ...dropped] } : {}),
    };
  };
}

/** Pure reducer driving the edit lifecycle. */
export function reduceEditModel<T extends Record<string, unknown>>(
  state: EditModelState<T>,
  event: EditModelEvent<T>,
): EditModelState<T> {
  switch (event.type) {
    case 'edit': {
      const nextEntries = applySingleEdit(state, state.entries, event.key, event.value);
      const nextDropped = state.droppedByReload.includes(event.key)
        ? state.droppedByReload.filter((k) => k !== event.key)
        : state.droppedByReload;
      const nextLocked = state.lockedByReload.includes(event.key)
        ? state.lockedByReload.filter((k) => k !== event.key)
        : state.lockedByReload;
      if (
        nextEntries === state.entries &&
        nextDropped === state.droppedByReload &&
        nextLocked === state.lockedByReload
      ) {
        return state;
      }
      return {
        ...state,
        entries: nextEntries,
        droppedByReload: nextDropped,
        lockedByReload: nextLocked,
      };
    }
    case 'editMany': {
      const editedKeys = Object.keys(event.patch) as (keyof T)[];
      let nextEntries = state.entries;
      for (const key of editedKeys) {
        nextEntries = applySingleEdit(state, nextEntries, key, event.patch[key] as T[keyof T]);
      }
      const nextDropped = state.droppedByReload.some((k) => editedKeys.includes(k))
        ? state.droppedByReload.filter((k) => !editedKeys.includes(k))
        : state.droppedByReload;
      const nextLocked = state.lockedByReload.some((k) => editedKeys.includes(k))
        ? state.lockedByReload.filter((k) => !editedKeys.includes(k))
        : state.lockedByReload;
      if (
        nextEntries === state.entries &&
        nextDropped === state.droppedByReload &&
        nextLocked === state.lockedByReload
      ) {
        return state;
      }
      return {
        ...state,
        entries: nextEntries,
        droppedByReload: nextDropped,
        lockedByReload: nextLocked,
      };
    }
    case 'submit': {
      const snapshot: Partial<T> = {};
      const keys = event.keys ?? Object.keys(state.entries);
      for (const key of keys) {
        const entry = state.entries[key];
        if (entry) snapshot[key] = entry.value;
      }
      return { ...state, submitted: snapshot };
    }
    case 'saveOk': {
      const sub: Partial<T> = event.submitted ?? state.submitted ?? {};
      const secrets = new Set(event.secretKeys ?? []);
      const nextSaved: T = { ...state.saved, ...sub, ...(event.answer ?? {}) };
      for (const key of secrets) {
        nextSaved[key] = '' as T[keyof T];
      }
      const nextEntries: Partial<{ [K in keyof T]: EditEntry<T[K]> }> = {};
      for (const key of Object.keys(state.entries) as (keyof T)[]) {
        const entry = state.entries[key];
        if (!entry) continue;
        if (hasOwn(sub, key) && Object.is(entry.value, sub[key])) {
          continue;
        }
        nextEntries[key] = { value: entry.value, base: nextSaved[key] };
      }
      // Keep any remaining submitted keys that were not settled by this partial saveOk.
      let nextSubmitted: Partial<T> | null = null;
      if (event.submitted && state.submitted) {
        const rem: Partial<T> = {};
        let hasRem = false;
        for (const key of Object.keys(state.submitted) as (keyof T)[]) {
          if (!hasOwn(sub, key)) {
            rem[key] = state.submitted[key];
            hasRem = true;
          }
        }
        nextSubmitted = hasRem ? rem : null;
      }
      return {
        ...state,
        saved: nextSaved,
        entries: nextEntries,
        submitted: nextSubmitted,
        revision: event.revision !== undefined ? event.revision : state.revision,
        droppedByReload: [],
        lockedByReload: [],
      };
    }
    case 'saveFailed': {
      // A failed save only ends the submitted state; edits retired by a reload stay ended,
      // starting values are never renewed, and an edit typed back to the saved value now ends.
      const nextEntries: Partial<{ [K in keyof T]: EditEntry<T[K]> }> = {};
      for (const key of Object.keys(state.entries) as (keyof T)[]) {
        const entry = state.entries[key];
        if (!entry) continue;
        if (Object.is(entry.value, state.saved[key])) continue;
        nextEntries[key] = entry;
      }
      let nextSubmitted: Partial<T> | null = null;
      if (event.keys && state.submitted) {
        const clearSet = new Set(event.keys);
        const rem: Partial<T> = {};
        let hasRem = false;
        for (const key of Object.keys(state.submitted) as (keyof T)[]) {
          if (!clearSet.has(key)) {
            rem[key] = state.submitted[key];
            hasRem = true;
          }
        }
        nextSubmitted = hasRem ? rem : null;
      }
      return { ...state, entries: nextEntries, submitted: nextSubmitted };
    }
    case 'reloaded': {
      const locked = new Set(event.lockedKeys ?? []);
      const secrets = new Set(event.secretKeys ?? []);
      const revisionChanged =
        event.revision !== undefined &&
        state.revision !== null &&
        event.revision !== state.revision;
      const nextEntries: Partial<{ [K in keyof T]: EditEntry<T[K]> }> = {};
      const droppedByReload: (keyof T)[] = [];
      const lockedByReload: (keyof T)[] = [];
      for (const key of Object.keys(state.entries) as (keyof T)[]) {
        const entry = state.entries[key];
        if (!entry) continue;
        if (locked.has(key)) {
          lockedByReload.push(key);
          continue;
        }
        if (secrets.has(key)) {
          if (revisionChanged && !event.keepSecretsOnRevisionChange) {
            droppedByReload.push(key);
            continue;
          }
          nextEntries[key] = entry;
          continue;
        }
        const nextSavedVal = event.values[key];
        // Drop edit when it equals the new saved value or when saved changed underneath it.
        if (Object.is(entry.value, nextSavedVal)) continue;
        if (!Object.is(entry.base, nextSavedVal)) {
          droppedByReload.push(key);
          continue;
        }
        nextEntries[key] = entry;
      }
      let nextSubmitted: Partial<T> | null = null;
      if (state.submitted) {
        const rem: Partial<T> = {};
        let hasRem = false;
        for (const key of Object.keys(state.submitted) as (keyof T)[]) {
          if (locked.has(key)) continue;
          if (secrets.has(key) && revisionChanged && !event.keepSecretsOnRevisionChange) continue;
          const prevBase = state.saved[key];
          const nextSavedVal = event.values[key];
          if (!Object.is(prevBase, nextSavedVal)) continue;
          rem[key] = state.submitted[key];
          hasRem = true;
        }
        nextSubmitted = hasRem ? rem : null;
      }
      return {
        ...state,
        saved: event.values,
        entries: nextEntries,
        submitted: nextSubmitted,
        revision: event.revision !== undefined ? event.revision : state.revision,
        droppedByReload,
        lockedByReload,
        reloadStatus: 'ok',
        reloadError: '',
      };
    }
    case 'reloadFailed':
      return { ...state, reloadStatus: 'failed', reloadError: event.error };
    case 'settle':
      return state;
    case 'correctEdits': {
      let entries = state.entries;
      const corrected = (Object.keys(event.patch) as (keyof T)[]).filter((key) =>
        hasOwn(state.entries, key),
      );
      if (corrected.length === 0) return state;
      for (const key of corrected) {
        entries = applySingleEdit(state, entries, key, event.patch[key] as T[keyof T]);
      }
      return {
        ...state,
        entries,
        lockedByReload: [...new Set([...state.lockedByReload, ...corrected])],
      };
    }
    case 'lockFields': {
      if (event.keys.length === 0) return state;
      const nextEntries = { ...state.entries };
      let nextSubmitted = state.submitted ? { ...state.submitted } : null;
      const newlyLocked: (keyof T)[] = [];
      let changed = false;
      for (const key of event.keys) {
        if (hasOwn(nextEntries, key)) {
          delete nextEntries[key];
          newlyLocked.push(key);
          changed = true;
        }
        if (nextSubmitted && hasOwn(nextSubmitted, key)) {
          delete nextSubmitted[key];
          changed = true;
        }
      }
      if (nextSubmitted && Object.keys(nextSubmitted).length === 0) nextSubmitted = null;
      return changed
        ? {
            ...state,
            entries: nextEntries,
            submitted: nextSubmitted,
            ...(newlyLocked.length > 0
              ? { lockedByReload: [...state.lockedByReload, ...newlyLocked] }
              : {}),
          }
        : state;
    }
    case 'discard': {
      if (!event.keys) {
        if (Object.keys(state.entries).length === 0 && !state.submitted) return state;
        return { ...state, entries: {}, submitted: null, droppedByReload: [], lockedByReload: [] };
      }
      const nextEntries = { ...state.entries };
      let nextSubmitted = state.submitted ? { ...state.submitted } : null;
      let changed = false;
      for (const key of event.keys) {
        if (hasOwn(nextEntries, key)) {
          delete nextEntries[key];
          changed = true;
        }
        if (nextSubmitted && hasOwn(nextSubmitted, key)) {
          delete nextSubmitted[key];
          changed = true;
        }
      }
      if (nextSubmitted && Object.keys(nextSubmitted).length === 0) nextSubmitted = null;
      return changed ? { ...state, entries: nextEntries, submitted: nextSubmitted } : state;
    }
  }
}

/** Effective values shown in the form (`saved` overlaid with current edit values). */
export function shownValues<T extends Record<string, unknown>>(state: EditModelState<T>): T {
  const out = { ...state.saved };
  for (const key of Object.keys(state.entries) as (keyof T)[]) {
    const entry = state.entries[key];
    if (entry) out[key] = entry.value;
  }
  return out;
}

/** Returns the exact save request body (edited values only; untouched fields are never included). */
export function requestBody<T extends Record<string, unknown>>(
  state: EditModelState<T>,
): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(state.entries) as (keyof T)[]) {
    const entry = state.entries[key];
    if (entry) out[key] = entry.value;
  }
  return out;
}

/**
 * Builds plain-English copy for edits ended by a reload.
 * Secrets end on any foreign change, so they are described separately rather than
 * claiming another administrator changed the secret itself.
 */
export function formatDroppedEditsNotice(
  fields: readonly (string | number | symbol)[],
  secretFields?: readonly (string | number | symbol)[],
  lockedFields?: readonly (string | number | symbol)[],
): string[] {
  const secretSet = new Set((secretFields ?? []).map(String));
  const regular: string[] = [];
  const secrets: string[] = [];
  for (const field of fields) {
    const label = String(field);
    if (secretSet.has(label)) secrets.push(label);
    else regular.push(label);
  }
  const lines: string[] = [];
  if (regular.length > 0) {
    lines.push(
      `Some unsaved edits were cleared because another administrator changed them: ${regular.join(', ')}.`,
    );
  }
  if (secrets.length > 0) {
    lines.push(`Settings changed elsewhere. Enter ${secrets.join(', ')} again.`);
  }
  if (lockedFields && lockedFields.length > 0) {
    const lockedLabels = lockedFields.map(String).join(', ');
    lines.push(
      `Settings changed elsewhere. Unsaved edits that no longer apply were cleared: ${lockedLabels}.`,
    );
  }
  return lines;
}
