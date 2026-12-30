/**
 * @module web/ui/gate-data
 *
 * The open gate's data and connection, and the sidebar's spacing, for GateApp.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CameraSettings,
  DataReply,
  GatePrefs,
  Job,
  PortalStatusReply,
  ResidentsReply,
} from './types.ts';
import { ApiError, errorText, gateUrl, type GateApi } from './api.ts';
import { detectWebSurface, startWebTrace, type WebTraceHandle } from './firebase.ts';
import { isAbortError, useRequestGuard } from './lib/request-guard.ts';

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
  const [data, setData] = useState<DataReply | null>(null);
  const [residents, setResidents] = useState<ResidentsReply | null>(null);
  const [prefs, setPrefs] = useState<GatePrefs>({});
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
      const [dataReply, residentsReply, prefsReply, camerasReply] = await Promise.all([
        get<DataReply | null>('/data', null),
        get<ResidentsReply | null>('/residents', null),
        get<GatePrefs>('/prefs', {}),
        get<{ settings: CameraSettings | null } | null>('/cameras', null),
      ]);
      if (!token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      if (dataReply !== undefined) setData(dataReply);
      if (residentsReply !== undefined)
        setResidents(residentsReply && residentsReply.rows ? residentsReply : null);
      if (prefsReply !== undefined) setPrefs(prefsReply);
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
  }, [gapi, loadGuard]);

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

  return { data, residents, prefs, cameras, loadError, loadData, loadOlder };
}

interface GateJobEvents {
  onRunning: () => void; // a connection is running (GateApp opens the progress window)
  onFinished: (job: Job) => void; // a pull or send started from this page finished well
  onFailed?: (job: Job) => void; // a pull or send started from this page failed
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
export function useGateJob(phone: string, gapi: GateApi, events: GateJobEvents) {
  const [job, setJob] = useState<Job | null>(null);
  const sseRef = useRef<VisibilitySseHandle | null>(null);
  const sseTraceRef = useRef<WebTraceHandle | null>(null);
  const jobTraceRef = useRef<WebTraceHandle | null>(null);
  const jobTraceWhatRef = useRef<string>('');
  const gotFirstSseRef = useRef(false);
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
    (latest: Job) => {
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
      setJob(latest);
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
    const latest = await gapi<Job>('GET', '/job').catch(() => null);
    if (gen !== pollGen.current || !latest) return;
    applyJob(latest);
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
  }, [finishJobTrace]);

  const start = useCallback(() => {
    stop();
    gotFirstSseRef.current = false;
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
          const nextJob = extractJobPayload(data);
          if (nextJob) applyJob(nextJob);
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

  return { job, start, stop, started };
}
