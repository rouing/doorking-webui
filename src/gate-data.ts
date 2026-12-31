/**
 * @module web/ui/gate-data
 *
 * The open gate's data and connection, and the sidebar's spacing, for GateApp.
 */
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import type {
  CameraSettings,
  DataReply,
  GateCapabilities,
  GateInfo,
  GateLogin,
  GatePrefs,
  Job,
  PortalStatusReply,
  RelayHold,
  ResidentsReply,
  SettingsReply,
} from './types.ts';

import { ApiError, errorText, gateUrl, TRANSFER_TIMEOUT_MS, type GateApi } from './api.ts';
import { detectWebSurface, startWebTrace, type WebTraceHandle } from './firebase.ts';
import { isAbortError, useRequestGuard } from './lib/request-guard.ts';
import {
  createVersionedResource,
  type ResourceOrigin,
  type VersionedResource,
  type VersionedResourceState,
} from './lib/versioned-resource.ts';
import { isMaskedSecret } from './settings/setting-value-1812.ts';

/** Normalized login payload held by the single `/login` owner. */
export type GateLoginWithHolds = GateLogin & { relayHolds: RelayHold[]; revision?: string };

/** Save reply accepted by the single `/login` owner (full login, 202 partial, or bridge-assign revision). */
export type GateLoginSaveReply = Partial<GateLoginWithHolds> & {
  checking?: boolean;
  changed?: boolean;
  jobId?: string;
  revision?: string;
};

/** Three single-owner versioned resources per open gate. */
export interface GateResources {
  prefs: VersionedResource<GatePrefs, PrefsPatch, GatePrefs & { revision?: string }>;
  login: VersionedResource<GateLoginWithHolds, Record<string, unknown>, GateLoginSaveReply>;
  settings: VersionedResource<
    SettingsReply,
    Record<string, unknown>,
    SettingsReply & { revision?: string }
  >;
}

const EMPTY_ORIGIN: ResourceOrigin = Object.freeze({ kind: 'init' });
const EMPTY_RESOURCE_STATE: VersionedResourceState<never> = Object.freeze({
  data: null,
  revision: null,
  origin: EMPTY_ORIGIN,
  loaded: false,
  loading: false,
  saving: false,
  error: '',
});
const EMPTY_PREFS: GatePrefs = Object.freeze({});

/** Subscribes a React component to a {@link VersionedResource} snapshot. */
export function useResourceState<T, TPatch, TReply extends { revision?: string }>(
  resource: VersionedResource<T, TPatch, TReply> | null,
): VersionedResourceState<T> {
  const subscribe = useCallback(
    (listener: () => void) => (resource ? resource.subscribe(listener) : () => {}),
    [resource],
  );
  const getSnapshot = useCallback(
    (): VersionedResourceState<T> =>
      resource
        ? resource.getState()
        : (EMPTY_RESOURCE_STATE as unknown as VersionedResourceState<T>),
    [resource],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Creates the three single-owner resources bound to one gate's `gapi` helper. */
export function createGateResources(gapi: GateApi): GateResources {
  const prefs = createVersionedResource<GatePrefs, PrefsPatch, GatePrefs & { revision?: string }>({
    load: async (signal) => {
      try {
        const reply = await gapi<GatePrefs & { revision?: string }>('GET', '/prefs', undefined, {
          signal,
        });
        return { data: reply, revision: reply.revision ?? null };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return { data: {}, revision: null };
        }
        throw err;
      }
    },
    save: (patch, expectedRevision) =>
      gapi<GatePrefs & { revision?: string }>('PUT', '/prefs', {
        ...patch,
        expectedRevision,
      }),
    extractData: (reply) => reply,
  });

  const normalizeGateLogin = (
    reply: Partial<GateLoginWithHolds> & { capabilities: GateCapabilities },
    fallbackHolds: RelayHold[],
  ): GateLoginWithHolds => ({
    ...(reply as GateLoginWithHolds),
    capabilities: normalizeGateCapabilities(reply.capabilities, reply.systemFamily),
    relayHolds: Array.isArray(reply.relayHolds) ? reply.relayHolds : fallbackHolds,
  });

  const login = createVersionedResource<
    GateLoginWithHolds,
    Record<string, unknown>,
    GateLoginSaveReply
  >({
    load: async (signal) => {
      const reply = await gapi<GateLoginWithHolds>('GET', '/login', undefined, { signal });
      return {
        data: normalizeGateLogin(reply, []),
        revision: reply.revision ?? null,
      };
    },
    save: (patch, expectedRevision) =>
      gapi<GateLoginSaveReply>(
        'PUT',
        '/login',
        {
          ...patch,
          expectedRevision,
        },
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      ),
    extractData: (reply, prev) => {
      if (reply.capabilities) {
        // Full server login answer replaces previous data so cleared optional fields are not retained.
        return normalizeGateLogin(
          reply as Partial<GateLoginWithHolds> & { capabilities: GateCapabilities },
          prev.relayHolds,
        );
      }
      // Reply has no login snapshot (e.g. bridge registration); keep old revision until reload finishes.
      return null;
    },
    reloadAfterSave: (reply) => !reply.capabilities,
  });

  const settings = createVersionedResource<
    SettingsReply,
    Record<string, unknown>,
    SettingsReply & { revision?: string }
  >({
    load: async (signal) => {
      const reply = await gapi<SettingsReply & { revision?: string }>(
        'GET',
        '/settings',
        undefined,
        { signal },
      );
      return { data: reply, revision: reply.revision ?? null };
    },
    save: (patch, expectedRevision) =>
      gapi<SettingsReply & { revision?: string }>('PUT', '/settings', {
        ...patch,
        expectedRevision,
      }),
    extractData: (reply, prev, patch) => {
      if (Array.isArray(reply.fields)) return reply;
      const fields = prev.fields.map((row) => {
        if (!(row.key in patch)) return row;
        const nextVal = patch[row.key];
        if (typeof nextVal !== 'string') return row;
        if (row.secret) {
          const masked = isMaskedSecret(row.value)
            ? row.value
            : '\u2022'.repeat(Math.max(nextVal.length, 1));
          return { ...row, value: masked };
        }
        return { ...row, value: nextVal };
      });
      return { ...prev, fields };
    },
    reloadAfterSave: (reply) => !Array.isArray(reply.fields),
  });

  return { prefs, login, settings };
}

/** React context providing the open gate's three single-owner resources (`/prefs`, `/login`, `/settings`). */
export const GateResourcesContext = createContext<GateResources | null>(null);

/** Monotonic counter incremented on every live `gate` SSE event (except an equal initial one). */
export const GateEventGenContext = createContext(0);

/** Deep-partial prefs payload supported by `PUT /prefs` server merges. */
export type PrefsPatch = Omit<Partial<GatePrefs>, 'alerts' | 'residentPortal'> & {
  alerts?: {
    extraRecipients?: NonNullable<GatePrefs['alerts']>['extraRecipients'];
    repeatedDenied?: Partial<NonNullable<GatePrefs['alerts']>['repeatedDenied']>;
  };
  residentPortal?: Partial<NonNullable<GatePrefs['residentPortal']>>;
};

/** Single owner of `/prefs` baseline, reload status, and server `revision` for all prefs writers. */
export interface PrefsReloadState {
  loaded: boolean;
  failed: boolean;
  error: string;
  revision: string | null;
  origin: ResourceOrigin;
  savePrefs: (
    patch: PrefsPatch,
    basedOn: string,
    submissionId?: string,
  ) => Promise<GatePrefs & { revision?: string }>;
  retry: () => Promise<void>;
}

export const PrefsReloadContext = createContext<PrefsReloadState>({
  loaded: false,
  failed: false,
  error: '',
  revision: null,
  origin: { kind: 'init' },
  savePrefs: () => Promise.reject(new Error('Preferences have not loaded yet.')),
  retry: () => Promise.resolve(),
});

/**
 * Live binding snapshot pushed on the `gate` SSE event (first on every connect/reconnect,
 * then after every committed connection, profile, or DK Cloud change).
 * Declared here because OpenAPI describes the stream only as text, without event schemas.
 */
export interface GateBindingEvent {
  connType: GateInfo['connType'];
  dkCloudEnabled: boolean;
  capabilities: GateCapabilities;
}

/** Parses a `gate` SSE event payload, returning null if malformed. */
export function extractGatePayload(data: unknown): GateBindingEvent | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (
    typeof record.connType !== 'string' ||
    typeof record.dkCloudEnabled !== 'boolean' ||
    !record.capabilities ||
    typeof record.capabilities !== 'object'
  ) {
    return null;
  }
  return {
    connType: record.connType as GateInfo['connType'],
    dkCloudEnabled: record.dkCloudEnabled,
    capabilities: record.capabilities as GateCapabilities,
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => item === b[idx]);
  }
  return false;
}

/** Key-order-independent check for whether a `gate` SSE binding event differs from current state. */
export function gateBindingChanged(
  current: Pick<GateInfo, 'connType' | 'dkCloudEnabled' | 'capabilities'>,
  next: GateBindingEvent,
): boolean {
  if (current.connType !== next.connType) return true;
  if (Boolean(current.dkCloudEnabled) !== next.dkCloudEnabled) return true;
  const curCaps = current.capabilities as unknown as Record<string, unknown>;
  const nextCaps = next.capabilities as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(curCaps), ...Object.keys(nextCaps)]);
  for (const key of keys) {
    if (!sameValue(curCaps[key], nextCaps[key])) return true;
  }
  return false;
}

export interface GateEventDecision {
  ignore: boolean;
  reloadSession: boolean;
  reloadData: boolean;
  bumpGateGen: boolean;
}

/**
 * Only the very first `gate` event after initial page load may be ignored, and only when equal.
 * Every other one (different first event, first after any reconnect, or later event) reloads
 * session + working copy and bumps `gateEventGen` to invalidate stale previews/confirmations.
 */
export function applyGateEventDecision(opts: {
  isFirst: boolean;
  current: Pick<GateInfo, 'connType' | 'dkCloudEnabled' | 'capabilities'>;
  next: GateBindingEvent;
}): GateEventDecision {
  if (opts.isFirst && !gateBindingChanged(opts.current, opts.next)) {
    return { ignore: true, reloadSession: false, reloadData: false, bumpGateGen: false };
  }
  return { ignore: false, reloadSession: true, reloadData: true, bumpGateGen: true };
}

/**
 * The gate's transactions, residents, preferences and camera settings. loadData reloads them: nothing pulled yet
 * (404) is an empty page; any other failure keeps what is shown and says so (loadError, cleared by the next load that
 * works). afterLoad runs after each load (GateApp reloads the snapshots). loadOlder adds the next older page of
 * transactions (GET /data returns the newest page) at the end of the list.
 *
 * @param gapi - Gate-scoped API fetch helper.
 * @param afterLoad - `() => void` value.
 * @returns Operation result.
 */
export function useGateData(gapi: GateApi, afterLoad: () => void) {
  const resources = useMemo(() => createGateResources(gapi), [gapi]);
  useEffect(() => {
    return () => {
      resources.prefs.reset();
      resources.login.reset();
      resources.settings.reset();
    };
  }, [resources]);
  const prefsState = useResourceState(resources.prefs);
  const [data, setData] = useState<DataReply | null>(null);
  const [residents, setResidents] = useState<ResidentsReply | null>(null);
  const [cameras, setCameras] = useState<CameraSettings | null>(null);
  const [loadError, setLoadError] = useState('');
  const after = useRef(afterLoad);
  after.current = afterLoad;
  const loadGuard = useRequestGuard();
  const olderGuard = useRequestGuard();

  const loadData = useCallback(async () => {
    const token = loadGuard.begin();
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'staff_gate');
    const failures: string[] = [];
    const get = <T>(path: string, empty: T) =>
      gapi<T>('GET', path, undefined, { signal: token.signal }).catch((err) => {
        if (isAbortError(err) || !token.isCurrent()) return undefined;
        const missing = err instanceof ApiError && err.status === 404;
        if (!missing) failures.push(errorText(err));
        return missing ? empty : undefined;
      });
    try {
      const [dataReply, residentsReply, prefsResult, camerasReply] = await Promise.all([
        get<DataReply | null>('/data', null),
        get<ResidentsReply | null>('/residents', null),
        resources.prefs.load(),
        get<{ settings: CameraSettings | null } | null>('/cameras', null),
      ]);
      if (!token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      if (dataReply !== undefined) setData(dataReply);
      if (residentsReply !== undefined)
        setResidents(residentsReply && residentsReply.rows ? residentsReply : null);
      if (!prefsResult) {
        const errMsg = resources.prefs.getState().error;
        if (errMsg) failures.push(errMsg);
      }
      if (camerasReply !== undefined) {
        const next = camerasReply ? camerasReply.settings : null;
        setCameras((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      }
      setLoadError(
        failures.length
          ? `Couldn't load the gate's data: ${[...new Set(failures)].join('; ')}`
          : '',
      );
      trace?.putAttribute('result', failures.length ? 'error' : 'success');
      if (dataReply?.transactions?.rows)
        trace?.putMetric('tx_count', dataReply.transactions.rows.length);
      if (residentsReply?.rows) trace?.putMetric('resident_count', residentsReply.rows.length);
      if (failures.length) trace?.putMetric('failure_count', failures.length);
      after.current();
    } finally {
      token.done();
      trace?.stop();
    }
  }, [gapi, loadGuard, resources]);

  const loadOlder = useCallback(async () => {
    const next = data?.transactions?.next;
    if (next === null || next === undefined) return;
    const token = olderGuard.begin();
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'transactions_older');
    try {
      const reply = await gapi<DataReply>('GET', `/data?before=${next}`, undefined, {
        signal: token.signal,
      });
      if (!token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      setData((cur) => {
        if (!cur?.transactions || !reply.transactions || cur.transactions.next !== next) return cur;
        return {
          ...cur,
          transactions: {
            ...cur.transactions,
            rows: [...cur.transactions.rows, ...reply.transactions.rows],
            next: reply.transactions.next,
          },
        };
      });
      trace?.putAttribute('result', 'success');
      trace?.putMetric('row_count', reply.transactions?.rows?.length ?? 0);
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      trace?.putAttribute('result', 'error');
      throw err;
    } finally {
      token.done();
      trace?.stop();
    }
  }, [gapi, data, olderGuard]);

  const savePrefs = useCallback(
    (patch: PrefsPatch, basedOn: string, submissionId?: string) =>
      resources.prefs.save(patch, basedOn, undefined, submissionId),
    [resources],
  );

  return {
    resources,
    data,
    residents,
    prefs: prefsState.data ?? EMPTY_PREFS,
    prefsLoaded: prefsState.loaded,
    prefsRevision: prefsState.revision,
    prefsOrigin: prefsState.origin,
    savePrefs,
    prefsReloadFailed: Boolean(prefsState.error),
    prefsReloadError: prefsState.error,
    cameras,
    loadError,
    loadData,
    loadOlder,
  };
}

interface GateJobEvents {
  onRunning: () => void; // a connection is running (GateApp opens the progress window)
  onFinished: (job: Job) => void; // a pull or send started from this page finished well
  onFailed?: (job: Job) => void; // a pull or send started from this page failed
  onGateEvent?: (binding: GateBindingEvent, meta: { isFirst: boolean }) => void;
}

export interface VisibilitySseOptions {
  url: string;
  events: Record<string, (data: unknown) => void>;
  onFallbackPoll: () => void;
  fallbackIntervalMs?: number;
  /** Backoff delays (ms) before reconnecting after EventSource closes (readyState === 2). Defaults to [5000, 10000, 15000]. */
  reconnectDelaysMs?: number[];
  /** Optional EventSource constructor override for unit tests. */
  EventSourceCtor?: new (url: string) => EventSource;
  /** Optional Document-like object override for unit tests. */
  doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
}

export interface VisibilitySseHandle {
  close: () => void;
  isFallbackActive: () => boolean;
  isConnected: () => boolean;
}

const DEFAULT_RECONNECT_DELAYS_MS = [5000, 10000, 15000];

/**
 * Opens an EventSource while the document is visible, closing it when hidden or closed and reconnecting when visible
 * again. Fallback polling only starts if EventSource fires `onerror` (or is unsupported) and stops automatically as
 * soon as `onopen` or any SSE event is received again. If the EventSource closes permanently (`readyState === 2`, e.g.
 * HTTP 502/503 or server restart), a backoff reconnect timer re-establishes the stream while the tab remains visible.
 */
export function openVisibilitySse(opts: VisibilitySseOptions): VisibilitySseHandle {
  const intervalMs = opts.fallbackIntervalMs ?? 4000;
  const reconnectDelays = opts.reconnectDelaysMs?.length
    ? opts.reconnectDelaysMs
    : DEFAULT_RECONNECT_DELAYS_MS;
  const EventSourceImpl =
    opts.EventSourceCtor ?? (typeof EventSource !== 'undefined' ? EventSource : undefined);
  const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const isVisible = () => !doc || doc.visibilityState === 'visible';

  let closed = false;
  let source: EventSource | null = null;
  let fallbackTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;

  const stopFallback = () => {
    if (fallbackTimer !== null) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const stopReconnect = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const startFallback = () => {
    if (closed || !isVisible() || fallbackTimer !== null) return;
    fallbackTimer = setInterval(() => {
      if (closed || !isVisible()) {
        stopFallback();
        return;
      }
      opts.onFallbackPoll();
    }, intervalMs);
  };

  const disconnect = () => {
    stopFallback();
    stopReconnect();
    reconnectAttempt = 0;
    if (source) {
      source.close();
      source = null;
    }
  };

  const scheduleReconnect = () => {
    if (closed || !isVisible() || reconnectTimer !== null || source !== null) return;
    const delay = reconnectDelays[Math.min(reconnectAttempt, reconnectDelays.length - 1)];
    reconnectAttempt++;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const connect = () => {
    if (closed || !isVisible() || source) return;
    stopReconnect();
    if (!EventSourceImpl) {
      opts.onFallbackPoll();
      startFallback();
      return;
    }
    const es = new EventSourceImpl(opts.url);
    source = es;
    const markHealthy = () => {
      if (source !== es || closed) return;
      reconnectAttempt = 0;
      stopFallback();
    };
    es.onopen = markHealthy;
    es.onmessage = markHealthy;
    es.onerror = () => {
      if (source !== es || closed) return;
      if (es.readyState === 2) {
        es.close();
        source = null;
        scheduleReconnect();
      }
      startFallback();
    };
    for (const [eventName, handler] of Object.entries(opts.events)) {
      es.addEventListener(eventName, (ev) => {
        if (source !== es || closed) return;
        reconnectAttempt = 0;
        stopFallback();
        const raw: unknown = (ev as MessageEvent<unknown>).data;
        if (typeof raw !== 'string') return;
        try {
          handler(JSON.parse(raw));
        } catch {
          /* ignore malformed SSE payload */
        }
      });
    }
  };

  const onVisibility = () => {
    if (closed) return;
    if (isVisible()) {
      reconnectAttempt = 0;
      connect();
    } else {
      disconnect();
    }
  };

  doc?.addEventListener('visibilitychange', onVisibility);
  if (isVisible()) connect();

  return {
    close: () => {
      if (closed) return;
      closed = true;
      doc?.removeEventListener('visibilitychange', onVisibility);
      disconnect();
    },
    isFallbackActive: () => fallbackTimer !== null,
    isConnected: () => source !== null && source.readyState === 1,
  };
}

const VALID_JOB_STATES = new Set<Job['state']>(['idle', 'running', 'done', 'failed']);

/** Extracts a `Job` from either `{ job: Job }` or a raw `Job` SSE payload. */
export function extractJobPayload(data: unknown): Job | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as { job?: unknown; state?: unknown };
  const candidate = (obj.job && typeof obj.job === 'object' ? obj.job : obj) as Partial<Job>;
  if (typeof candidate.state !== 'string' || !VALID_JOB_STATES.has(candidate.state)) return null;
  return {
    ...candidate,
    state: candidate.state,
    log: Array.isArray(candidate.log) ? candidate.log : [],
  } as Job;
}

/** Validates and normalizes a `PortalStatusReply` SSE payload (defaulting `cooldownSeconds` to 0 for staff streams). */
export function parsePortalStatus(data: unknown): PortalStatusReply | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Partial<PortalStatusReply>;
  if (typeof obj.available !== 'boolean') return null;
  return {
    available: obj.available,
    ...(obj.busyReason !== undefined ? { busyReason: obj.busyReason } : {}),
    ...(obj.percent !== undefined ? { percent: obj.percent } : {}),
    ...(obj.phase !== undefined ? { phase: obj.phase } : {}),
    cooldownSeconds: typeof obj.cooldownSeconds === 'number' ? obj.cooldownSeconds : 0,
    ...(typeof obj.liveRelaysSupported === 'boolean'
      ? { liveRelaysSupported: obj.liveRelaysSupported }
      : {}),
  };
}

/**
 * The gate's live connection and availability status via foreground SSE (`GET /api/gates/:phone/events`), with
 * automatic fallback polling only while EventSource is in an error state. `onFinished` is not called for a connection
 * that had already finished when the gate was opened.
 *
 * @param phone - Open gate phone number used to build the SSE URL.
 * @param gapi - Gate-scoped API fetch helper (used for fallback polling).
 * @param events - `GateJobEvents` value.
 * @returns Operation result.
 */
/** Returns true when a job observation is at least as new as the last applied observation. */
export function shouldApplyJobObservation(obs: number, lastAppliedObs: number): boolean {
  return obs >= lastAppliedObs;
}

export function useGateJob(phone: string, gapi: GateApi, events: GateJobEvents) {
  const [job, setJob] = useState<Job | null>(null);
  const [jobObs, setJobObs] = useState(0);
  const obsCounterRef = useRef(0);
  const lastAppliedObsRef = useRef(0);
  const sseRef = useRef<VisibilitySseHandle | null>(null);
  const sseTraceRef = useRef<WebTraceHandle | null>(null);
  const jobTraceRef = useRef<WebTraceHandle | null>(null);
  const jobTraceWhatRef = useRef<string>('');
  const gotFirstSseRef = useRef(false);
  const firstGateEventRef = useRef(true);
  const pollGen = useRef(0);
  const prevState = useRef<Job['state'] | null>(null);
  const lastFinished = useRef<string | undefined>(undefined);
  const on = useRef(events);
  on.current = events;

  const finishJobTrace = useCallback(
    (result: 'success' | 'error' | 'abandoned' | 'replaced', logLines?: number) => {
      const active = jobTraceRef.current;
      if (!active) return;
      jobTraceRef.current = null;
      jobTraceWhatRef.current = '';
      active.putAttribute('result', result);
      if (typeof logLines === 'number') active.putMetric('log_lines', logLines);
      active.stop();
    },
    [],
  );

  const applyJob = useCallback(
    (latest: Job, obs: number) => {
      if (!shouldApplyJobObservation(obs, lastAppliedObsRef.current)) return;
      const finishedAt = latest.finishedAt || '';
      const prevFinished = lastFinished.current;
      if (latest.state !== 'running' && finishedAt && prevFinished) {
        const nextMs = Date.parse(finishedAt);
        const prevMs = Date.parse(prevFinished);
        const isOlder =
          !Number.isNaN(nextMs) && !Number.isNaN(prevMs)
            ? nextMs < prevMs
            : finishedAt < prevFinished;
        if (isOlder) return;
      }
      const prev = prevState.current;
      prevState.current = latest.state;
      lastAppliedObsRef.current = obs;
      setJob(latest);
      setJobObs(obs);
      if (latest.state === 'running') {
        if (lastFinished.current === undefined) lastFinished.current = '';
        const what = latest.what || 'unknown';
        if (!jobTraceRef.current || jobTraceWhatRef.current !== what) {
          if (jobTraceRef.current) finishJobTrace('replaced');
          const nextTrace = startWebTrace('gate_job');
          nextTrace?.putAttribute('what', what);
          nextTrace?.putAttribute('surface', detectWebSurface());
          jobTraceRef.current = nextTrace;
          jobTraceWhatRef.current = what;
        }
        on.current.onRunning();
        return;
      }
      if (latest.state === 'done' || latest.state === 'failed') {
        finishJobTrace(latest.state === 'done' ? 'success' : 'error', latest.log.length);
      }
      const first = prevFinished === undefined;
      if (finishedAt && finishedAt === prevFinished && prev !== 'running') return;
      if (finishedAt) lastFinished.current = finishedAt;
      else if (first) lastFinished.current = '';
      const transitionedFromRunning = prev === 'running';
      if (transitionedFromRunning || (!first && Boolean(finishedAt))) {
        if (latest.state === 'done') on.current.onFinished(latest);
        else if (latest.state === 'failed') on.current.onFailed?.(latest);
      }
    },
    [finishJobTrace],
  );

  const pollOnce = useCallback(async () => {
    const gen = pollGen.current;
    const obs = ++obsCounterRef.current;
    const latest = await gapi<Job>('GET', '/job').catch(() => null);
    if (gen !== pollGen.current || !latest) return;
    applyJob(latest, obs);
  }, [gapi, applyJob]);

  const stop = useCallback(() => {
    pollGen.current++;
    if (sseTraceRef.current) {
      if (!gotFirstSseRef.current) sseTraceRef.current.putAttribute('result', 'closed');
      sseTraceRef.current.stop();
      sseTraceRef.current = null;
    }
    finishJobTrace('abandoned');
    sseRef.current?.close();
    sseRef.current = null;
    prevState.current = null;
    lastFinished.current = undefined;
    lastAppliedObsRef.current = 0;
  }, [finishJobTrace]);

  const start = useCallback(() => {
    stop();
    gotFirstSseRef.current = false;
    firstGateEventRef.current = true;
    const sseTrace = startWebTrace('sse_first_event');
    sseTrace?.putAttribute('surface', 'staff');
    sseTraceRef.current = sseTrace;
    sseRef.current = openVisibilitySse({
      url: gateUrl(phone, '/events'),
      events: {
        job: (data) => {
          pollGen.current += 1;
          if (!gotFirstSseRef.current) {
            gotFirstSseRef.current = true;
            sseTrace?.putAttribute('result', 'success');
            sseTrace?.stop();
            if (sseTraceRef.current === sseTrace) sseTraceRef.current = null;
          }
          const obs = ++obsCounterRef.current;
          const nextJob = extractJobPayload(data);
          if (nextJob) applyJob(nextJob, obs);
        },
        gate: (data) => {
          pollGen.current += 1;
          const payload = extractGatePayload(data);
          if (!payload) return;
          const isFirst = firstGateEventRef.current;
          firstGateEventRef.current = false;
          on.current.onGateEvent?.(payload, { isFirst });
        },
      },
      onFallbackPoll: () => {
        void pollOnce();
      },
      fallbackIntervalMs: 4000,
    });
  }, [phone, stop, applyJob, pollOnce]);

  useEffect(() => stop, [stop]);

  const started = useCallback(() => {
    if (!sseRef.current?.isConnected()) void pollOnce();
  }, [pollOnce]);

  const isConnected = useCallback(() => Boolean(sseRef.current?.isConnected()), []);
  const getJobObs = useCallback(() => obsCounterRef.current, []);

  return { job, jobObs, getJobObs, start, stop, started, isConnected };
}
