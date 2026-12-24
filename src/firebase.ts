/**
 * @module web/ui/firebase
 *
 * Opt-out, ad-free Firebase Analytics and Firebase Performance Monitoring for the web UI / PWA.
 *
 * - Reads Firebase web config strictly from `import.meta.env.VITE_FIREBASE_*`; when absent (open-source
 *   builds without `.env.local`, or Node unit tests), every call cleanly no-ops.
 * - Opt-out model persisted in `localStorage` under `'dk:diagnosticsOptOut'` (`'1'` = opted out).
 * - Always denies ad storage, ad user data, and ad personalization consent.
 * - Dynamically imports `firebase/app`, `firebase/analytics`, and `firebase/performance` only when
 *   configured and enabled so unconfigured or opted-out browsers avoid loading Firebase chunks.
 * - Enforces a strict zero-PII event/parameter allowlist and trace token sanitizer matching Android.
 */
import type { Analytics, ConsentSettings } from 'firebase/analytics';
import type { FirebasePerformance, PerformanceTrace } from 'firebase/performance';

export const DIAGNOSTICS_OPT_OUT_KEY = 'dk:diagnosticsOptOut';

type AllowedEventName = 'auth_sign_in' | 'gate_buzz' | 'diagnostics_test';

const ALLOWED_EVENTS: ReadonlySet<string> = new Set<AllowedEventName>([
  'auth_sign_in',
  'gate_buzz',
  'diagnostics_test',
]);

const ALLOWED_PARAM_KEYS: ReadonlySet<string> = new Set([
  'method',
  'surface',
  'result',
  'trigger',
  'outcome',
]);

const MAX_TOKEN_LENGTH = 32;
const MAX_TRACE_ATTRIBUTES = 5;
const MAX_TRACE_METRICS = 32;
const MAX_BUFFERED_TRACES = 32;

export interface WebTraceHandle {
  putAttribute: (key: string, value: string) => void;
  putMetric: (name: string, value: number) => void;
  stop: () => void;
}

interface WebFirebaseConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  measurementId?: string;
}

type AnalyticsModule = typeof import('firebase/analytics');
type TraceFn = (performance: FirebasePerformance, name: string) => PerformanceTrace;

interface BufferedTraceRecord {
  name: string;
  startTime: number;
  duration: number;
  attributes: Record<string, string>;
  metrics: Record<string, number>;
}

export interface WebTraceManagerOptions {
  isEnabled: () => boolean;
  now?: () => number;
  epochNow?: () => number;
  maxBuffered?: number;
}

export interface WebTraceManager {
  start: (name: string) => WebTraceHandle | null;
  attach: (perf: FirebasePerformance, traceFn: TraceFn) => void;
  markUnavailable: () => void;
  resetUnavailable: () => void;
  clearPending: () => void;
  pendingCount: () => number;
}

const defaultNow = () =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
const defaultEpochNow = () => Date.now();

/**
 * Manages live Firebase Performance traces once initialized and buffers pre-init traces so early boot / cold-start
 * measurements are flushed via `trace.record(startTime, duration, options)` as soon as Performance Monitoring loads.
 */
export function createWebTraceManager(opts: WebTraceManagerOptions): WebTraceManager {
  const now = opts.now ?? defaultNow;
  const epochNow = opts.epochNow ?? defaultEpochNow;
  const maxBuffered = Math.max(1, opts.maxBuffered ?? MAX_BUFFERED_TRACES);

  let perf: FirebasePerformance | null = null;
  let traceFn: TraceFn | null = null;
  let unavailable = false;
  let generation = 0;
  const pending: BufferedTraceRecord[] = [];

  const recordWithSdk = (entry: BufferedTraceRecord) => {
    if (!perf || !traceFn || !opts.isEnabled()) return;
    try {
      const nativeTrace = traceFn(perf, entry.name);
      const hasAttributes = Object.keys(entry.attributes).length > 0;
      const hasMetrics = Object.keys(entry.metrics).length > 0;
      nativeTrace.record(
        entry.startTime,
        entry.duration,
        hasAttributes || hasMetrics
          ? {
              ...(hasAttributes ? { attributes: entry.attributes } : {}),
              ...(hasMetrics ? { metrics: entry.metrics } : {}),
            }
          : undefined,
      );
    } catch {
      /* ignore SDK errors */
    }
  };

  return {
    start(name: string): WebTraceHandle | null {
      if (!opts.isEnabled() || unavailable) return null;
      const traceName = sanitizeWebTraceToken(name);
      if (!traceName) return null;

      if (perf && traceFn) {
        let nativeTrace: PerformanceTrace;
        try {
          nativeTrace = traceFn(perf, traceName);
          nativeTrace.start();
        } catch {
          return null;
        }
        let stopped = false;
        return {
          putAttribute(key: string, value: string) {
            if (stopped || !opts.isEnabled()) return;
            const k = sanitizeWebTraceToken(key);
            const v = sanitizeWebTraceToken(value);
            if (!k || !v) return;
            try {
              nativeTrace.putAttribute(k, v);
            } catch {
              /* ignore */
            }
          },
          putMetric(metricName: string, value: number) {
            if (stopped || !opts.isEnabled() || !Number.isFinite(value)) return;
            const m = sanitizeWebTraceToken(metricName);
            if (!m) return;
            try {
              nativeTrace.putMetric(m, Math.floor(value));
            } catch {
              /* ignore */
            }
          },
          stop() {
            if (stopped) return;
            stopped = true;
            try {
              nativeTrace.stop();
            } catch {
              /* ignore */
            }
          },
        };
      }

      const startGen = generation;
      const rawEpoch = epochNow();
      const startTime = Number.isFinite(rawEpoch) && rawEpoch > 0 ? Math.floor(rawEpoch) : 1;
      const startMono = now();
      const attributes: Record<string, string> = {};
      const metrics: Record<string, number> = {};
      let stopped = false;

      return {
        putAttribute(key: string, value: string) {
          if (stopped || startGen !== generation || unavailable || !opts.isEnabled()) return;
          const k = sanitizeWebTraceToken(key);
          const v = sanitizeWebTraceToken(value);
          if (!k || !v) return;
          if (!(k in attributes) && Object.keys(attributes).length >= MAX_TRACE_ATTRIBUTES) return;
          attributes[k] = v;
        },
        putMetric(metricName: string, value: number) {
          if (stopped || startGen !== generation || unavailable || !opts.isEnabled()) return;
          if (!Number.isFinite(value)) return;
          const m = sanitizeWebTraceToken(metricName);
          if (!m) return;
          if (!(m in metrics) && Object.keys(metrics).length >= MAX_TRACE_METRICS) return;
          metrics[m] = Math.floor(value);
        },
        stop() {
          if (stopped) return;
          stopped = true;
          if (startGen !== generation || unavailable || !opts.isEnabled()) return;
          const rawDuration = now() - startMono;
          const duration =
            Number.isFinite(rawDuration) && rawDuration > 0
              ? Math.max(1, Math.round(rawDuration))
              : 1;
          const entry: BufferedTraceRecord = {
            name: traceName,
            startTime,
            duration,
            attributes: { ...attributes },
            metrics: { ...metrics },
          };
          if (perf && traceFn) {
            recordWithSdk(entry);
          } else {
            if (pending.length >= maxBuffered) pending.shift();
            pending.push(entry);
          }
        },
      };
    },
    attach(nextPerf: FirebasePerformance, nextTraceFn: TraceFn) {
      perf = nextPerf;
      traceFn = nextTraceFn;
      unavailable = false;
      if (pending.length === 0) return;
      const toFlush = pending.splice(0, pending.length);
      if (!opts.isEnabled()) return;
      for (const entry of toFlush) {
        recordWithSdk(entry);
      }
    },
    markUnavailable() {
      perf = null;
      traceFn = null;
      unavailable = true;
      generation++;
      pending.length = 0;
    },
    resetUnavailable() {
      unavailable = false;
    },
    clearPending() {
      generation++;
      pending.length = 0;
    },
    pendingCount() {
      return pending.length;
    },
  };
}

let analyticsMod: AnalyticsModule | null = null;
let analyticsInstance: Analytics | null = null;
let perfInstance: FirebasePerformance | null = null;
let initPromise: Promise<void> | null = null;

const traceManager = createWebTraceManager({
  isEnabled: () => isWebFirebaseConfigured() && isWebDiagnosticsEnabled(),
});

function isAllowedEventName(name: string): name is AllowedEventName {
  return ALLOWED_EVENTS.has(name);
}

function getStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    /* storage blocked */
  }
  return null;
}

function readOptOut(): boolean {
  try {
    return getStorage()?.getItem(DIAGNOSTICS_OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOptOut(optedOut: boolean): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    if (optedOut) storage.setItem(DIAGNOSTICS_OPT_OUT_KEY, '1');
    else storage.removeItem(DIAGNOSTICS_OPT_OUT_KEY);
  } catch {
    /* storage blocked */
  }
}

function readFirebaseConfig(): WebFirebaseConfig | null {
  const env = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
  if (!env) return null;
  const apiKey =
    typeof import.meta.env.VITE_FIREBASE_API_KEY === 'string'
      ? import.meta.env.VITE_FIREBASE_API_KEY.trim()
      : '';
  const authDomain =
    typeof import.meta.env.VITE_FIREBASE_AUTH_DOMAIN === 'string'
      ? import.meta.env.VITE_FIREBASE_AUTH_DOMAIN.trim()
      : '';
  const projectId =
    typeof import.meta.env.VITE_FIREBASE_PROJECT_ID === 'string'
      ? import.meta.env.VITE_FIREBASE_PROJECT_ID.trim()
      : '';
  const storageBucket =
    typeof import.meta.env.VITE_FIREBASE_STORAGE_BUCKET === 'string'
      ? import.meta.env.VITE_FIREBASE_STORAGE_BUCKET.trim()
      : '';
  const messagingSenderId =
    typeof import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID === 'string'
      ? import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID.trim()
      : '';
  const appId =
    typeof import.meta.env.VITE_FIREBASE_APP_ID === 'string'
      ? import.meta.env.VITE_FIREBASE_APP_ID.trim()
      : '';
  const measurementId =
    typeof import.meta.env.VITE_FIREBASE_MEASUREMENT_ID === 'string'
      ? import.meta.env.VITE_FIREBASE_MEASUREMENT_ID.trim()
      : '';
  if (!apiKey || !projectId || !appId) return null;
  return {
    apiKey,
    ...(authDomain ? { authDomain } : {}),
    projectId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    appId,
    ...(measurementId ? { measurementId } : {}),
  };
}

function adFreeConsent(enabled: boolean): ConsentSettings {
  return {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: enabled ? 'granted' : 'denied',
  };
}

function applyRuntimeFlags(enabled: boolean): void {
  if (analyticsMod) {
    try {
      analyticsMod.setConsent(adFreeConsent(enabled));
    } catch {
      /* ignore */
    }
    if (analyticsInstance) {
      try {
        analyticsMod.setAnalyticsCollectionEnabled(analyticsInstance, enabled);
      } catch {
        /* ignore */
      }
    }
  }
  if (perfInstance) {
    try {
      perfInstance.dataCollectionEnabled = enabled;
      perfInstance.instrumentationEnabled = enabled;
    } catch {
      /* ignore */
    }
  }
}

/** Returns true when required `VITE_FIREBASE_*` build variables are present. */
export function isWebFirebaseConfigured(): boolean {
  return readFirebaseConfig() !== null;
}

/**
 * Returns whether anonymous web diagnostics are enabled (opt-out model: true unless `'dk:diagnosticsOptOut'` is `'1'`).
 * Reflects the persisted preference synchronously even before async Firebase initialization completes.
 */
export function isWebDiagnosticsEnabled(): boolean {
  return !readOptOut();
}

/** Normalizes a trace name, attribute key/value, or event parameter value to lowercase `[a-z0-9_]` (max 32 chars). */
export function sanitizeWebTraceToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_TOKEN_LENGTH)
    .replace(/_+$/g, '');
}

/**
 * Filters and sanitizes analytics event parameters against the strict zero-PII allowlist.
 * Returns `null` if `eventName` is not allowlisted.
 */
export function sanitizeWebEventParams(
  eventName: string,
  params: Record<string, string>,
): Record<string, string> | null {
  if (!isAllowedEventName(eventName)) return null;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!ALLOWED_PARAM_KEYS.has(key)) continue;
    const token = sanitizeWebTraceToken(String(value));
    if (token) clean[key] = token;
  }
  return clean;
}

/** Detects whether the app is running as an installed standalone PWA or in a regular browser tab. */
export function detectWebSurface(): 'pwa' | 'web' {
  if (typeof window === 'undefined') return 'web';
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standaloneMedia || iosStandalone ? 'pwa' : 'web';
}

/**
 * Lazily loads and initializes Firebase Analytics + Performance Monitoring when configured and enabled.
 * Safe to call repeatedly; cleanly no-ops when unconfigured, opted out, or outside a browser environment.
 */
export async function initWebFirebase(): Promise<void> {
  if (typeof window === 'undefined') return;
  const config = readFirebaseConfig();
  if (!config || !isWebDiagnosticsEnabled()) return;
  if (initPromise) return initPromise;

  traceManager.resetUnavailable();
  initPromise = (async () => {
    try {
      const [appMod, aMod, pMod] = await Promise.all([
        import('firebase/app'),
        import('firebase/analytics'),
        import('firebase/performance'),
      ]);
      const app = appMod.getApps().length > 0 ? appMod.getApp() : appMod.initializeApp(config);
      const enabled = isWebDiagnosticsEnabled();

      analyticsMod = aMod;
      try {
        aMod.setConsent(adFreeConsent(enabled));
        if (await aMod.isSupported()) {
          analyticsInstance = aMod.getAnalytics(app);
          aMod.setAnalyticsCollectionEnabled(analyticsInstance, enabled);
        }
      } catch {
        analyticsInstance = null;
      }

      let traceFn: TraceFn | null = null;
      try {
        try {
          perfInstance = pMod.initializePerformance(app, {
            dataCollectionEnabled: enabled,
            instrumentationEnabled: enabled,
          });
        } catch {
          perfInstance = pMod.getPerformance(app);
          perfInstance.dataCollectionEnabled = enabled;
          perfInstance.instrumentationEnabled = enabled;
        }
        traceFn = pMod.trace;
      } catch {
        perfInstance = null;
        traceFn = null;
      }

      // Re-apply in case the user toggled opt-out while async checks were awaiting.
      const stillEnabled = isWebDiagnosticsEnabled();
      applyRuntimeFlags(stillEnabled);
      if (perfInstance && traceFn) {
        if (!stillEnabled) traceManager.clearPending();
        traceManager.attach(perfInstance, traceFn);
      } else {
        traceManager.markUnavailable();
      }
    } catch {
      traceManager.clearPending();
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Updates the opt-out preference in `localStorage` and synchronizes Firebase Analytics consent,
 * collection flags, and Performance Monitoring collection/instrumentation flags.
 */
export async function setWebDiagnosticsEnabled(enabled: boolean): Promise<void> {
  writeOptOut(!enabled);
  if (!enabled) traceManager.clearPending();
  if (typeof window === 'undefined' || !isWebFirebaseConfigured()) return;
  if (enabled) {
    if (!initPromise) {
      await initWebFirebase();
    } else {
      await initPromise;
      applyRuntimeFlags(true);
    }
  } else {
    if (initPromise) await initPromise;
    applyRuntimeFlags(false);
  }
}

/** Logs an allowlisted zero-PII analytics event when Firebase is configured and diagnostics are enabled. */
export function logWebEvent(eventName: string, params: Record<string, string> = {}): void {
  if (!isWebFirebaseConfigured() || !isWebDiagnosticsEnabled()) return;
  if (!isAllowedEventName(eventName)) return;
  const clean = sanitizeWebEventParams(eventName, params);
  if (!clean) return;

  const emit = () => {
    if (!isWebDiagnosticsEnabled() || !analyticsInstance || !analyticsMod) return;
    try {
      analyticsMod.logEvent(analyticsInstance, eventName, clean);
    } catch {
      /* ignore */
    }
  };

  if (analyticsInstance && analyticsMod) {
    emit();
  } else if (initPromise) {
    void initPromise.then(emit);
  }
}

/**
 * Starts a Firebase Performance custom trace synchronously.
 * When Performance Monitoring is not initialized yet (e.g. during initial boot), measurements are buffered in memory
 * and recorded via `trace.record(startTime, duration, options)` as soon as `initWebFirebase()` finishes.
 * Returns `null` when unconfigured, opted out, or Performance Monitoring is unavailable.
 */
export function startWebTrace(name: string): WebTraceHandle | null {
  return traceManager.start(name);
}

/** Fires a zero-PII test analytics event and performance trace when diagnostics are configured and enabled. */
export async function sendWebTestDiagnostic(): Promise<boolean> {
  if (!isWebFirebaseConfigured() || !isWebDiagnosticsEnabled()) return false;
  await initWebFirebase();
  if (!isWebDiagnosticsEnabled()) return false;
  if (!analyticsInstance && !perfInstance) return false;

  const surface = detectWebSurface();
  logWebEvent('diagnostics_test', { surface, trigger: 'manual', outcome: 'sent' });
  const t = startWebTrace('doorking_diagnostics_test');
  if (t) {
    t.putAttribute('surface', surface);
    t.putAttribute('trigger', 'manual');
    t.putAttribute('outcome', 'sent');
    t.putMetric('check_ms', 1);
    t.stop();
  }
  return true;
}
