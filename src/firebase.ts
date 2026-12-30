/**
 * @module web/ui/firebase
 *
 * Opt-out, ad-free Firebase Analytics and Firebase Performance Monitoring for the web UI / PWA.
 *
 * - Reads Firebase web config strictly from `import.meta.env.VITE_FIREBASE_*`; when absent (open-source
 *   builds without `.env.local`, or Node unit tests), every call cleanly no-ops.
 * - Opt-out model persisted in `localStorage` under `'dk:diagnosticsOptOut'` (`'1'` = opted out).
 * - Gated on `sessionAuthenticated && isWebDiagnosticsEnabled()` so nothing loads or emits while signed out.
 * - Always denies ad storage, ad user data, and ad personalization consent, disables automatic page views,
 *   sends synthetic `page_location`/`page_title`, and keeps Performance auto-instrumentation permanently disabled.
 * - Dynamically imports `firebase/app`, `firebase/analytics`, `firebase/performance`, and `firebase/installations`
 *   only when configured, authenticated, and enabled.
 * - Enforces a strict zero-PII event/parameter allowlist and trace token sanitizer matching Android.
 */
import type { FirebaseApp } from 'firebase/app';
import type { Analytics, AnalyticsSettings, ConsentSettings } from 'firebase/analytics';
import type { FirebasePerformance, PerformanceTrace } from 'firebase/performance';

export const DIAGNOSTICS_OPT_OUT_KEY = 'dk:diagnosticsOptOut';
export const PENDING_AUTH_SIGN_IN_KEY = 'dk:pendingAuthSignIn';
export type AuthSignInMethod = 'password' | 'passkey' | 'passkey_autofill' | 'sso' | 'social';

const AUTH_SIGN_IN_METHODS: Readonly<Record<AuthSignInMethod, true>> = {
  password: true,
  passkey: true,
  passkey_autofill: true,
  sso: true,
  social: true,
};
const REDIRECT_AUTH_METHODS: Readonly<Partial<Record<AuthSignInMethod, true>>> = {
  sso: true,
  social: true,
};

function isAuthSignInMethod(raw: string): raw is AuthSignInMethod {
  return Object.hasOwn(AUTH_SIGN_IN_METHODS, raw);
}
let pendingAuthSignInMethod: AuthSignInMethod | null = null;
export const SYNTHETIC_PAGE_LOCATION = 'https://doorking.invalid/';
export const SYNTHETIC_PAGE_TITLE = 'Doorking Gate';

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
let initInFlight = false;
let initGen = -1;
let runtimeActive = false;
let sessionAuthenticated = false;
let eventGeneration = 0;

function isDevCollectionBlocked(): boolean {
  const env = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
  return env?.DEV === true && env?.VITE_FIREBASE_DEBUG !== 'true';
}

function canCollectDiagnostics(): boolean {
  return (
    isWebFirebaseConfigured() &&
    sessionAuthenticated &&
    isWebDiagnosticsEnabled() &&
    !isDevCollectionBlocked()
  );
}

const traceManager = createWebTraceManager({
  isEnabled: canCollectDiagnostics,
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

function getSessionStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'sessionStorage' in globalThis &&
      globalThis.sessionStorage
    ) {
      return globalThis.sessionStorage;
    }
  } catch {
    /* storage blocked */
  }
  return null;
}

function readPendingRedirectMethod(): AuthSignInMethod | null {
  try {
    const raw = getSessionStorage()?.getItem(PENDING_AUTH_SIGN_IN_KEY);
    if (raw && isAuthSignInMethod(raw) && REDIRECT_AUTH_METHODS[raw]) {
      return raw;
    }
  } catch {
    /* storage blocked */
  }
  return null;
}

function clearPendingRedirectMethod(): void {
  try {
    getSessionStorage()?.removeItem(PENDING_AUTH_SIGN_IN_KEY);
  } catch {
    /* storage blocked */
  }
}

/** Records an allowlisted sign-in method to emit after the authenticated session loads. */
export function setPendingAuthSignInMethod(method: AuthSignInMethod): void {
  if (!isAuthSignInMethod(method)) return;
  if (REDIRECT_AUTH_METHODS[method]) {
    pendingAuthSignInMethod = null;
    try {
      getSessionStorage()?.setItem(PENDING_AUTH_SIGN_IN_KEY, method);
    } catch {
      /* storage blocked */
    }
    return;
  }
  clearPendingRedirectMethod();
  pendingAuthSignInMethod = method;
}

/** Clears any pending pre-auth `auth_sign_in` method marker. */
export function clearPendingAuthSignInMethod(): void {
  pendingAuthSignInMethod = null;
  clearPendingRedirectMethod();
}

/** Consumes and emits any pending `auth_sign_in` event once diagnostics are authenticated. */
export function flushPendingAuthSignIn(): AuthSignInMethod | null {
  const method = pendingAuthSignInMethod ?? readPendingRedirectMethod();
  clearPendingAuthSignInMethod();
  if (!method || !canCollectDiagnostics()) return null;
  logWebEvent('auth_sign_in', {
    method,
    surface: detectWebSurface(),
    result: 'success',
  });
  return method;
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
  const active = enabled && sessionAuthenticated && !isDevCollectionBlocked();
  runtimeActive = active;
  if (analyticsMod) {
    try {
      analyticsMod.setConsent(adFreeConsent(active));
    } catch {
      /* ignore */
    }
    if (analyticsInstance) {
      try {
        analyticsMod.setAnalyticsCollectionEnabled(analyticsInstance, active);
      } catch {
        /* ignore */
      }
    }
  }
  if (perfInstance) {
    try {
      perfInstance.dataCollectionEnabled = active;
      // Always keep auto-instrumentation disabled so URLs/headers/query params are never scraped (H-01).
      perfInstance.instrumentationEnabled = false;
    } catch {
      /* ignore */
    }
  }
}

/** Returns zero-PII Firebase Analytics initialization settings with synthetic page fields. */
export function buildAnalyticsInitConfig(): AnalyticsSettings {
  return {
    config: {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: SYNTHETIC_PAGE_LOCATION,
      page_title: SYNTHETIC_PAGE_TITLE,
      page_referrer: '',
    },
  };
}

/** Expires `_ga*` cookies on the current host and parent domain labels on opt-out. */
export function expireGaCookies(
  doc: Pick<Document, 'cookie'> | undefined = typeof document !== 'undefined'
    ? document
    : undefined,
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
): void {
  if (!doc || typeof doc.cookie !== 'string' || !doc.cookie) return;
  const expired = 'expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/';
  const domains: string[] = [''];
  const parts = hostname.split('.').filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    domains.push(`.${parts.slice(i).join('.')}`);
  }
  for (const part of doc.cookie.split(';')) {
    const eq = part.indexOf('=');
    const name = (eq === -1 ? part : part.slice(0, eq)).trim();
    if (!name.startsWith('_ga')) continue;
    for (const domain of domains) {
      try {
        doc.cookie = domain ? `${name}=; ${expired}; domain=${domain}` : `${name}=; ${expired}`;
      } catch {
        /* ignore cookie write failures */
      }
    }
  }
}

async function deleteFirebaseInstallation(): Promise<void> {
  try {
    const [appMod, instMod] = await Promise.all([
      import('firebase/app'),
      import('firebase/installations'),
    ]);
    if (appMod.getApps().length > 0) {
      await instMod.deleteInstallations(instMod.getInstallations(appMod.getApp()));
    }
  } catch {
    /* ignore SDK cleanup errors */
  }
}

/**
 * Sets whether the current web session is authenticated. Diagnostics remain disabled while signed out.
 */
export function setWebSessionAuthenticated(authed: boolean): void {
  if (!authed) {
    handleWebSignedOut();
    return;
  }
  sessionAuthenticated = true;
}

/**
 * Synchronously clears authenticated diagnostics state, disables Firebase SDK collection,
 * and discards queued events/traces. Safe to call on sign-out, account deletion, or 401.
 */
export function handleWebSignedOut(): void {
  sessionAuthenticated = false;
  eventGeneration += 1;
  clearPendingAuthSignInMethod();
  traceManager.clearPending();
  applyRuntimeFlags(false);
}

/** Returns whether the diagnostics session gate is currently open (authenticated, opted in, configured). */
export function isWebDiagnosticsSessionActive(): boolean {
  return canCollectDiagnostics();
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
async function ensureAnalyticsInstance(
  app: FirebaseApp,
  aMod: AnalyticsModule,
  gen: number,
): Promise<void> {
  if (analyticsInstance || gen !== eventGeneration || !canCollectDiagnostics()) return;
  try {
    aMod.setConsent(adFreeConsent(true));
    if (await aMod.isSupported()) {
      if (gen === eventGeneration && canCollectDiagnostics() && !analyticsInstance) {
        analyticsInstance = aMod.initializeAnalytics(app, buildAnalyticsInitConfig());
      }
    }
  } catch {
    analyticsInstance = null;
  }
}

async function performInitialInit(config: WebFirebaseConfig, gen: number): Promise<void> {
  const [appMod, aMod, pMod] = await Promise.all([
    import('firebase/app'),
    import('firebase/analytics'),
    import('firebase/performance'),
  ]);
  // Re-check after dynamic imports in case the user signed out or opted out mid-load.
  if (gen !== eventGeneration || !canCollectDiagnostics()) {
    traceManager.clearPending();
    return;
  }
  const app = appMod.getApps().length > 0 ? appMod.getApp() : appMod.initializeApp(config);

  analyticsMod = aMod;
  await ensureAnalyticsInstance(app, aMod, gen);

  let traceFn: TraceFn | null;
  try {
    const perfEnabled = gen === eventGeneration && canCollectDiagnostics();
    try {
      perfInstance = pMod.initializePerformance(app, {
        dataCollectionEnabled: perfEnabled,
        instrumentationEnabled: false,
      });
    } catch {
      perfInstance = pMod.getPerformance(app);
      perfInstance.dataCollectionEnabled = perfEnabled;
      perfInstance.instrumentationEnabled = false;
    }
    traceFn = pMod.trace;
  } catch {
    perfInstance = null;
    traceFn = null;
  }

  // Re-apply in case auth or opt-out changed while async checks were awaiting.
  const stillEnabled = gen === eventGeneration && canCollectDiagnostics();
  applyRuntimeFlags(stillEnabled);
  if (perfInstance && traceFn) {
    if (!stillEnabled) traceManager.clearPending();
    traceManager.attach(perfInstance, traceFn);
  } else {
    traceManager.markUnavailable();
  }
}

export async function initWebFirebase(): Promise<void> {
  if (typeof window === 'undefined') return;
  const config = readFirebaseConfig();
  if (!config || !sessionAuthenticated || !isWebDiagnosticsEnabled() || isDevCollectionBlocked()) {
    return;
  }
  const gen = eventGeneration;
  if (initPromise && initGen === gen && (initInFlight || runtimeActive)) {
    return initPromise;
  }

  traceManager.resetUnavailable();
  const prev = initPromise;
  let currentInit: Promise<void> | null = null;
  let failed = false;
  initInFlight = true;
  initGen = gen;
  currentInit = (async () => {
    try {
      if (prev) await prev;
      if (gen !== eventGeneration || !canCollectDiagnostics()) {
        traceManager.clearPending();
        return;
      }
      if (!analyticsMod && !perfInstance) {
        await performInitialInit(config, gen);
        return;
      }
      if (analyticsMod && !analyticsInstance) {
        try {
          const appMod = await import('firebase/app');
          if (gen !== eventGeneration || !canCollectDiagnostics()) return;
          if (appMod.getApps().length > 0) {
            await ensureAnalyticsInstance(appMod.getApp(), analyticsMod, gen);
          }
        } catch {
          analyticsInstance = null;
        }
      }
      if (gen !== eventGeneration || !canCollectDiagnostics()) return;
      applyRuntimeFlags(true);
    } catch {
      failed = true;
      traceManager.clearPending();
    } finally {
      if (initPromise === currentInit) {
        initInFlight = false;
        if (
          failed ||
          (!analyticsInstance &&
            !perfInstance &&
            (gen !== eventGeneration || !canCollectDiagnostics()))
        ) {
          initPromise = null;
        }
      }
    }
  })();
  initPromise = currentInit;

  return currentInit;
}

/**
 * Updates the opt-out preference in `localStorage` and synchronizes Firebase Analytics consent,
 * collection flags, and Performance Monitoring collection flags (`instrumentationEnabled` stays `false`).
 */
export async function setWebDiagnosticsEnabled(enabled: boolean): Promise<void> {
  writeOptOut(!enabled);
  if (!enabled) {
    eventGeneration += 1;
    traceManager.clearPending();
    applyRuntimeFlags(false);
    expireGaCookies();
  }
  if (typeof window === 'undefined' || !isWebFirebaseConfigured()) return;
  if (enabled) {
    if (!sessionAuthenticated || isDevCollectionBlocked()) return;
    await initWebFirebase();
  } else {
    if (initPromise) await initPromise;
    applyRuntimeFlags(false);
    await deleteFirebaseInstallation();
  }
}

/** Builds zero-PII event payload with synthetic page metadata (and `debug_mode` on `diagnostics_test`). */
export function buildAnalyticsEventPayload(
  eventName: string,
  params: Record<string, string>,
): Record<string, string | boolean> | null {
  const clean = sanitizeWebEventParams(eventName, params);
  if (!clean) return null;
  return {
    ...clean,
    page_location: SYNTHETIC_PAGE_LOCATION,
    page_title: SYNTHETIC_PAGE_TITLE,
    ...(eventName === 'diagnostics_test' ? { debug_mode: true } : {}),
  };
}

/** Logs an allowlisted zero-PII analytics event when Firebase is configured, authenticated, and enabled. */
export function logWebEvent(eventName: string, params: Record<string, string> = {}): void {
  if (!canCollectDiagnostics()) return;
  if (!isAllowedEventName(eventName)) return;
  const payload = buildAnalyticsEventPayload(eventName, params);
  if (!payload) return;
  const gen = eventGeneration;

  const emit = () => {
    if (
      gen !== eventGeneration ||
      !canCollectDiagnostics() ||
      !runtimeActive ||
      !analyticsInstance ||
      !analyticsMod
    ) {
      return;
    }
    try {
      analyticsMod.logEvent(analyticsInstance, eventName, payload);
    } catch {
      /* ignore */
    }
  };

  if (runtimeActive && analyticsInstance && analyticsMod) {
    emit();
  } else if (initPromise) {
    const pendingInit = initPromise;
    void pendingInit.then(emit);
  }
}

/**
 * Starts a Firebase Performance custom trace synchronously.
 * When Performance Monitoring is not initialized yet, measurements are buffered in memory
 * and recorded via `trace.record(startTime, duration, options)` as soon as `initWebFirebase()` finishes.
 * Returns `null` when unconfigured, signed out, opted out, or Performance Monitoring is unavailable.
 */
export function startWebTrace(name: string): WebTraceHandle | null {
  return traceManager.start(name);
}

/** Fires a zero-PII test analytics event and performance trace when diagnostics are configured and enabled. */
export async function sendWebTestDiagnostic(): Promise<boolean> {
  if (!canCollectDiagnostics()) return false;
  await initWebFirebase();
  if (!canCollectDiagnostics()) return false;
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
