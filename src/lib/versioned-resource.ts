/**
 * @module web/ui/lib/versioned-resource
 *
 * Single owner per gate resource (`/login`, `/prefs`, `/settings`): holds the last good
 * baseline and revision from the same server answer, orders reads against saves so an
 * older GET never rolls back a newer save, refuses writes before the first successful
 * load, and reloads once on `409 SETTINGS_CHANGED`.
 */
import { ApiError, errorText } from '../api.ts';

/** Identifies what produced the latest {@link VersionedResourceState} snapshot. */
export type ResourceOrigin =
  { kind: 'init' } | { kind: 'load' } | { kind: 'save'; submissionId?: string };

/** Snapshot exposed by a {@link VersionedResource} controller. */
export interface VersionedResourceState<T> {
  data: T | null;
  revision: string | null;
  origin: ResourceOrigin;
  loaded: boolean;
  loading: boolean;
  saving: boolean;
  error: string;
}

/** Configuration for {@link createVersionedResource}. */
export interface VersionedResourceOptions<T, TPatch, TReply extends { revision?: string }> {
  /** Fetches the current resource and its revision from the server. */
  load: (signal?: AbortSignal) => Promise<{ data: T; revision: string | null }>;
  /** Persists a partial patch with the captured `expectedRevision`. */
  save: (patch: TPatch, expectedRevision: string) => Promise<TReply>;
  /**
   * Extracts the authoritative resource snapshot from a save reply (and submitted patch).
   * Return `null` when the reply has no usable data so the owner keeps its previous
   * data and revision until `reloadAfterSave` finishes.
   */
  extractData?: (reply: TReply, prev: T, patch: TPatch) => T | null;
  /** When true for a save reply, triggers one background `load()` after handling the reply. */
  reloadAfterSave?: (reply: TReply) => boolean;
}

/** Returned controller from {@link createVersionedResource}. */
export interface VersionedResource<T, TPatch, TReply extends { revision?: string }> {
  getState: () => VersionedResourceState<T>;
  subscribe: (listener: (state: VersionedResourceState<T>) => void) => () => void;
  /** Loads the resource and its revision atomically; ignores replies superseded by a newer load or save. */
  load: () => Promise<{ data: T; revision: string | null } | null>;
  /**
   * Saves `patch` built from the caller's snapshot revision (`basedOn`). If `basedOn` differs
   * from the owner's current revision, sends nothing and throws `409 SETTINGS_CHANGED`.
   * Refuses when no baseline/revision is loaded or another save is already in flight.
   * Invalidates older in-flight reads on success, and reloads once on `409 SETTINGS_CHANGED`.
   */
  save: (
    patch: TPatch,
    basedOn: string,
    customSaver?: (patch: TPatch, expectedRevision: string) => Promise<TReply>,
    submissionId?: string,
  ) => Promise<TReply>;
  /** Resets the resource to its unloaded initial state (e.g. on gate switch). */
  reset: () => void;
}

const isSettingsChanged = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 409 && err.code === 'SETTINGS_CHANGED';

/**
 * Creates a single-owner controller for a revision-guarded server resource.
 *
 * @param opts - Load, save, and optional reply extractor callbacks.
 * @returns Controller exposing `load`, `save`, `reset`, `getState`, and `subscribe`.
 */
export function createVersionedResource<T, TPatch, TReply extends { revision?: string }>(
  opts: VersionedResourceOptions<T, TPatch, TReply>,
): VersionedResource<T, TPatch, TReply> {
  let state: VersionedResourceState<T> = {
    data: null,
    revision: null,
    origin: { kind: 'init' },
    loaded: false,
    loading: false,
    saving: false,
    error: '',
  };
  let gen = 0;
  let loadGen = 0;
  let resetEpoch = 0;
  let activeAbort: AbortController | null = null;
  const listeners = new Set<(next: VersionedResourceState<T>) => void>();

  const emit = (next: VersionedResourceState<T>) => {
    state = next;
    for (const listener of listeners) listener(state);
  };

  const load = async (): Promise<{ data: T; revision: string | null } | null> => {
    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    const myGen = ++gen;
    loadGen += 1;
    emit({ ...state, loading: true });
    try {
      const result = await opts.load(controller.signal);
      if (myGen !== gen) return null;
      emit({
        data: result.data,
        revision: result.revision,
        origin: { kind: 'load' },
        loaded: true,
        loading: false,
        saving: state.saving,
        error: '',
      });
      return result;
    } catch (err) {
      if (myGen !== gen) return null;
      if (err instanceof Error && err.name === 'AbortError') return null;
      emit({ ...state, loading: false, error: errorText(err) });
      return null;
    }
  };

  const save = async (
    patch: TPatch,
    basedOn: string,
    customSaver?: (patch: TPatch, expectedRevision: string) => Promise<TReply>,
    submissionId?: string,
  ): Promise<TReply> => {
    if (!state.loaded || state.revision === null || state.data === null) {
      throw new Error('Could not save before the current values loaded. Retry loading first.');
    }
    if (state.saving) {
      throw new Error('Another save is already running. Wait for it to finish.');
    }
    // Refuse before sending if the form's snapshot revision is behind the owner's.
    if (basedOn !== state.revision) {
      throw new ApiError('Settings changed by another administrator.', 409, {
        error: 'Settings changed by another administrator.',
        code: 'SETTINGS_CHANGED',
      });
    }
    const prevData = state.data;
    const prevRevision = state.revision;
    const myEpoch = resetEpoch;
    const startLoadGen = loadGen;
    emit({ ...state, saving: true });
    try {
      const reply = await (customSaver ? customSaver(patch, basedOn) : opts.save(patch, basedOn));
      if (myEpoch !== resetEpoch) {
        const abortErr = new Error('Save cancelled because the resource was reset.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const loadIntervened = loadGen !== startLoadGen;
      activeAbort?.abort();
      activeAbort = null;
      gen += 1;
      const extracted = opts.extractData ? opts.extractData(reply, prevData, patch) : prevData;
      // Never pair a new revision with old data when the reply has no adoptable snapshot.
      const nextData = extracted ?? prevData;
      const nextRevision = extracted === null ? prevRevision : (reply.revision ?? prevRevision);
      const nextOrigin: ResourceOrigin =
        extracted === null
          ? state.origin
          : {
              kind: 'save',
              ...(submissionId !== undefined ? { submissionId } : {}),
            };
      emit({
        data: nextData,
        revision: nextRevision,
        origin: nextOrigin,
        loaded: true,
        loading: false,
        saving: false,
        error: '',
      });
      // If a load started or finished while the save was running, reload after adopting.
      if (loadIntervened || opts.reloadAfterSave?.(reply)) {
        void load();
      }
      return reply;
    } catch (err) {
      if (myEpoch !== resetEpoch) throw err;
      emit({ ...state, saving: false });
      if (isSettingsChanged(err)) {
        void load();
      }
      throw err;
    }
  };

  const reset = () => {
    activeAbort?.abort();
    activeAbort = null;
    gen += 1;
    resetEpoch += 1;
    emit({
      data: null,
      revision: null,
      origin: { kind: 'init' },
      loaded: false,
      loading: false,
      saving: false,
      error: '',
    });
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    save,
    reset,
  };
}
