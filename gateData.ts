/**
 * @module web/ui/gateData
 *
 * The open gate's data and connection, and the sidebar's spacing, for GateApp.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraSettings, DataReply, GatePrefs, Job, PortalStatusReply, ResidentsReply } from './types.ts';
import { ApiError, errorText, gateUrl, type GateApi } from './api.ts';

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

  const loadData = useCallback(async () => {
    const failures: string[] = [];
    const get = <T,>(path: string, empty: T) => gapi<T>('GET', path).catch((err) => {
      const missing = err instanceof ApiError && err.status === 404;
      if (!missing) failures.push(errorText(err));
      return missing ? empty : undefined;
    });
    const [dataReply, residentsReply, prefsReply, camerasReply] = await Promise.all([get<DataReply | null>('/data', null),
      get<ResidentsReply | null>('/residents', null), get<GatePrefs>('/prefs', {}), get<{ settings: CameraSettings | null } | null>('/cameras', null)]);
    if (dataReply !== undefined) setData(dataReply);
    if (residentsReply !== undefined) setResidents(residentsReply && residentsReply.rows ? residentsReply : null);
    if (prefsReply !== undefined) setPrefs(prefsReply);
    if (camerasReply !== undefined) {
      const next = camerasReply ? camerasReply.settings : null;
      setCameras((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }
    setLoadError(failures.length ? `Couldn't load the gate's data: ${[...new Set(failures)].join('; ')}` : '');
    after.current();
  }, [gapi]);

  const loadOlder = useCallback(async () => {
    const next = data?.transactions?.next;
    if (next == null) return;
    const reply = await gapi<DataReply>('GET', `/data?before=${next}`);
    setData((cur) => (cur?.transactions && reply.transactions
      ? { ...cur, transactions: { ...cur.transactions, rows: [...cur.transactions.rows, ...reply.transactions.rows], next: reply.transactions.next } } : cur));
  }, [gapi, data]);

  return { data, residents, prefs, cameras, loadError, loadData, loadOlder };
}

interface GateJobEvents {
  onRunning: () => void; // a connection is running (GateApp opens the progress window)
  onFinished: (job: Job) => void; // a pull or send started from this page finished well
}

export interface VisibilitySseOptions {
  url: string;
  events: Record<string, (data: unknown) => void>;
  onFallbackPoll: () => void;
  fallbackIntervalMs?: number;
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

/**
 * Opens an EventSource while the document is visible, closing it when hidden or closed and reconnecting when visible
 * again. Fallback polling only starts if EventSource fires `onerror` (or is unsupported) and stops automatically as
 * soon as `onopen` or any SSE event is received again.
 */
export function openVisibilitySse(opts: VisibilitySseOptions): VisibilitySseHandle {
  const intervalMs = opts.fallbackIntervalMs ?? 4000;
  const EventSourceImpl = opts.EventSourceCtor ?? (typeof EventSource !== 'undefined' ? EventSource : undefined);
  const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const isVisible = () => !doc || doc.visibilityState === 'visible';

  let closed = false;
  let source: EventSource | null = null;
  let fallbackTimer: ReturnType<typeof setInterval> | null = null;

  const stopFallback = () => {
    if (fallbackTimer !== null) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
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
    if (source) {
      source.close();
      source = null;
    }
  };

  const connect = () => {
    if (closed || !isVisible() || source) return;
    if (!EventSourceImpl) {
      opts.onFallbackPoll();
      startFallback();
      return;
    }
    const es = new EventSourceImpl(opts.url);
    source = es;
    const markHealthy = () => {
      if (source !== es || closed) return;
      stopFallback();
    };
    es.onopen = markHealthy;
    es.onmessage = markHealthy;
    es.onerror = () => {
      if (source !== es || closed) return;
      if (es.readyState === 2) {
        es.close();
        source = null;
      }
      startFallback();
    };
    for (const [eventName, handler] of Object.entries(opts.events)) {
      es.addEventListener(eventName, (ev) => {
        if (source !== es || closed) return;
        stopFallback();
        const raw = (ev as MessageEvent).data;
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
    if (isVisible()) connect();
    else disconnect();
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

/** Extracts a `Job` from either `{ job: Job }` or a raw `Job` SSE payload. */
export function extractJobPayload(data: unknown): Job | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as { job?: unknown; state?: unknown };
  const candidate = (obj.job && typeof obj.job === 'object' ? obj.job : obj) as Partial<Job>;
  if (typeof candidate.state !== 'string') return null;
  return { ...candidate, log: Array.isArray(candidate.log) ? candidate.log : [] } as Job;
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
  const [status, setStatus] = useState<PortalStatusReply | null>(null);
  const sseRef = useRef<VisibilitySseHandle | null>(null);
  const pollGen = useRef(0);
  const prevState = useRef<Job['state'] | null>(null);
  const lastFinished = useRef<string | undefined>(undefined);
  const on = useRef(events);
  on.current = events;

  const applyJob = useCallback((latest: Job) => {
    const prev = prevState.current;
    prevState.current = latest.state;
    setJob(latest);
    if (latest.state === 'running') {
      if (lastFinished.current === undefined) lastFinished.current = '';
      on.current.onRunning();
      return;
    }
    const finishedAt = latest.finishedAt || '';
    const first = lastFinished.current === undefined;
    if (finishedAt && finishedAt === lastFinished.current && prev !== 'running') return;
    if (finishedAt) lastFinished.current = finishedAt;
    else if (first) lastFinished.current = '';
    const transitionedFromRunning = prev === 'running';
    if ((transitionedFromRunning || (!first && Boolean(finishedAt))) && latest.state === 'done') {
      on.current.onFinished(latest);
    }
  }, []);

  const pollOnce = useCallback(async () => {
    const gen = pollGen.current;
    const latest = await gapi<Job>('GET', '/job').catch(() => null);
    if (gen !== pollGen.current || !latest) return;
    applyJob(latest);
  }, [gapi, applyJob]);

  const stop = useCallback(() => {
    pollGen.current++;
    sseRef.current?.close();
    sseRef.current = null;
    prevState.current = null;
    lastFinished.current = undefined;
  }, []);

  const start = useCallback(() => {
    stop();
    sseRef.current = openVisibilitySse({
      url: gateUrl(phone, '/events'),
      events: {
        job: (data) => {
          const nextJob = extractJobPayload(data);
          if (nextJob) applyJob(nextJob);
          if (data && typeof data === 'object' && 'status' in data) {
            const nextStatus = parsePortalStatus((data as { status?: unknown }).status);
            if (nextStatus) setStatus(nextStatus);
          }
        },
        status: (data) => {
          const nextStatus = parsePortalStatus(data);
          if (nextStatus) setStatus(nextStatus);
        },
      },
      onFallbackPoll: () => { void pollOnce(); },
      fallbackIntervalMs: 4000,
    });
  }, [phone, stop, applyJob, pollOnce]);

  useEffect(() => stop, [stop]);

  const started = useCallback(() => {
    if (!sseRef.current?.isConnected()) void pollOnce();
  }, [pollOnce]);

  return { job, status, start, stop, started };
}
