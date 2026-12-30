import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type * as FirebaseModule from '../src/firebase.ts';
import {
  buildAnalyticsEventPayload,
  buildAnalyticsInitConfig,
  clearPendingAuthSignInMethod,
  DIAGNOSTICS_OPT_OUT_KEY,
  expireGaCookies,
  flushPendingAuthSignIn,
  handleWebSignedOut,
  isWebDiagnosticsEnabled,
  isWebDiagnosticsSessionActive,
  PENDING_AUTH_SIGN_IN_KEY,
  setPendingAuthSignInMethod,
  setWebDiagnosticsEnabled,
  setWebSessionAuthenticated,
  startWebTrace,
  SYNTHETIC_PAGE_LOCATION,
  SYNTHETIC_PAGE_TITLE,
  type AuthSignInMethod,
} from '../src/firebase.ts';
import { settleSession } from '../src/lib/session-teardown.ts';

function makeMockStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('buildAnalyticsInitConfig disables page views, signals, and ads with synthetic page metadata', () => {
  const initCfg = buildAnalyticsInitConfig();
  assert.deepEqual(initCfg.config, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: SYNTHETIC_PAGE_LOCATION,
    page_title: SYNTHETIC_PAGE_TITLE,
    page_referrer: '',
  });
});

test('buildAnalyticsEventPayload attaches synthetic page fields and debug_mode only on diagnostics_test', () => {
  const signIn = buildAnalyticsEventPayload('auth_sign_in', {
    method: 'sso',
    surface: 'web',
    result: 'redirect',
    email: 'alice@example.com',
  });
  assert.deepEqual(signIn, {
    method: 'sso',
    surface: 'web',
    result: 'redirect',
    page_location: SYNTHETIC_PAGE_LOCATION,
    page_title: SYNTHETIC_PAGE_TITLE,
  });

  const diag = buildAnalyticsEventPayload('diagnostics_test', {
    surface: 'pwa',
    trigger: 'manual',
    outcome: 'sent',
  });
  assert.deepEqual(diag, {
    surface: 'pwa',
    trigger: 'manual',
    outcome: 'sent',
    page_location: SYNTHETIC_PAGE_LOCATION,
    page_title: SYNTHETIC_PAGE_TITLE,
    debug_mode: true,
  });

  assert.equal(buildAnalyticsEventPayload('unknown_event', { result: 'success' }), null);
});

test('session gate blocks diagnostics before sign-in and after handleWebSignedOut', () => {
  handleWebSignedOut();
  assert.equal(isWebDiagnosticsSessionActive(), false);
  assert.equal(startWebTrace('session_load'), null);

  // Even after auth flips true, unconfigured Node env remains inactive and never starts traces.
  setWebSessionAuthenticated(true);
  assert.equal(isWebDiagnosticsSessionActive(), false);
  assert.equal(startWebTrace('session_load'), null);

  handleWebSignedOut();
  assert.equal(isWebDiagnosticsSessionActive(), false);
});

test('expireGaCookies expires only _ga* cookies across host and parent domains', () => {
  const writes: string[] = [];
  const doc = {
    get cookie() {
      return 'sid=keepme; _ga=GA1.2.123; _ga_XYZ=GS1.1.456; other=1';
    },
    set cookie(val: string) {
      writes.push(val);
    },
  };
  expireGaCookies(doc, 'portal.example.com');

  assert.ok(writes.length >= 4);
  assert.ok(writes.every((w) => w.startsWith('_ga')));
  assert.ok(writes.some((w) => w.startsWith('_ga=;') && w.includes('max-age=0')));
  assert.ok(writes.some((w) => w.startsWith('_ga_XYZ=;') && w.includes('domain=.example.com')));
  assert.equal(
    writes.some((w) => w.startsWith('sid=') || w.startsWith('other=')),
    false,
  );
});

test('setWebDiagnosticsEnabled(false) persists opt-out and clears session diagnostics state', async () => {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockStorage = makeMockStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  try {
    setWebSessionAuthenticated(true);
    await setWebDiagnosticsEnabled(false);
    assert.equal(mockStorage.getItem(DIAGNOSTICS_OPT_OUT_KEY), '1');
    assert.equal(isWebDiagnosticsEnabled(), false);
    assert.equal(isWebDiagnosticsSessionActive(), false);

    await setWebDiagnosticsEnabled(true);
    assert.equal(mockStorage.getItem(DIAGNOSTICS_OPT_OUT_KEY), null);
    assert.equal(isWebDiagnosticsEnabled(), true);
  } finally {
    handleWebSignedOut();
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
});

test('pending auth_sign_in tracker persists redirect methods only and clears on sign-out', () => {
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const mockSession = makeMockStorage();
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: mockSession,
    configurable: true,
    writable: true,
  });
  try {
    clearPendingAuthSignInMethod();
    setPendingAuthSignInMethod('sso');
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), 'sso');

    setPendingAuthSignInMethod('password');
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), null);

    // Invalid / PII-like method strings are ignored.
    setPendingAuthSignInMethod('alice@example.com' as AuthSignInMethod);
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), null);

    setPendingAuthSignInMethod('social');
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), 'social');

    // Sign-in -> sign-out -> sign-in cycle clears pending marker and re-opens cleanly.
    setWebSessionAuthenticated(true);
    handleWebSignedOut();
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), null);
    assert.equal(flushPendingAuthSignIn(), null);

    setWebSessionAuthenticated(true);
    setPendingAuthSignInMethod('passkey');
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), null);
    // Unconfigured Node env returns null without throwing and still consumes the marker.
    assert.equal(flushPendingAuthSignIn(), null);
    assert.equal(flushPendingAuthSignIn(), null);
  } finally {
    handleWebSignedOut();
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
    else delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
  }
});

interface FakeFirebaseState {
  apps: Array<{ name: string }>;
  consentHistory: Array<Record<string, string>>;
  collectionEnabled: boolean;
  initAnalyticsCount: number;
  isSupportedQueue: Array<() => Promise<boolean>>;
  loggedEvents: Array<{
    name: string;
    payload: Record<string, unknown>;
    enabledAtLog: boolean;
    consentAtLog: string | undefined;
  }>;
  lastConsent: Record<string, string> | null;
}

const FAKE_FIREBASE_KEY = '__dkFakeFirebaseState__';

function installFakeFirebaseHooks(state: FakeFirebaseState) {
  (globalThis as Record<string, unknown>)[FAKE_FIREBASE_KEY] = state;
  const firebaseSrcPath = fileURLToPath(new URL('../src/firebase.ts', import.meta.url));
  const configuredEnv = JSON.stringify({
    VITE_FIREBASE_API_KEY: 'test-api-key',
    VITE_FIREBASE_PROJECT_ID: 'test-project',
    VITE_FIREBASE_APP_ID: 'test-app-id',
  });

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        specifier === 'firebase/app' ||
        specifier === 'firebase/analytics' ||
        specifier === 'firebase/performance' ||
        specifier === 'firebase/installations'
      ) {
        return { url: `virtual:${specifier}`, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.includes('/src/firebase.ts?sdkTest=')) {
        const source = readFileSync(firebaseSrcPath, 'utf8').replaceAll(
          'import.meta.env',
          configuredEnv,
        );
        return { format: 'module-typescript', source, shortCircuit: true };
      }
      if (url === 'virtual:firebase/app') {
        return {
          format: 'module',
          shortCircuit: true,
          source: `
            const s = () => globalThis.${FAKE_FIREBASE_KEY};
            export const getApps = () => s().apps;
            export const getApp = () => s().apps[0];
            export const initializeApp = () => {
              const app = { name: '[DEFAULT]' };
              s().apps = [app];
              return app;
            };
          `,
        };
      }
      if (url === 'virtual:firebase/analytics') {
        return {
          format: 'module',
          shortCircuit: true,
          source: `
            const s = () => globalThis.${FAKE_FIREBASE_KEY};
            export const setConsent = (cfg) => {
              s().lastConsent = cfg;
              s().consentHistory.push(cfg);
            };
            export const isSupported = () => {
              const next = s().isSupportedQueue.shift();
              return next ? next() : Promise.resolve(true);
            };
            export const initializeAnalytics = () => {
              s().initAnalyticsCount += 1;
              return { id: s().initAnalyticsCount };
            };
            export const setAnalyticsCollectionEnabled = (_inst, enabled) => {
              s().collectionEnabled = enabled;
            };
            export const logEvent = (_inst, name, payload) => {
              s().loggedEvents.push({
                name,
                payload,
                enabledAtLog: s().collectionEnabled,
                consentAtLog: s().lastConsent?.analytics_storage,
              });
            };
          `,
        };
      }
      if (url === 'virtual:firebase/performance') {
        return {
          format: 'module',
          shortCircuit: true,
          source: `
            export const initializePerformance = (_app, opts) => ({ ...opts });
            export const getPerformance = () => ({ dataCollectionEnabled: false, instrumentationEnabled: false });
            export const trace = () => ({
              start() {},
              stop() {},
              putAttribute() {},
              putMetric() {},
              record() {},
            });
          `,
        };
      }
      if (url === 'virtual:firebase/installations') {
        return {
          format: 'module',
          shortCircuit: true,
          source: `
            export const getInstallations = () => ({});
            export const deleteInstallations = () => Promise.resolve();
          `,
        };
      }
      return nextLoad(url, context);
    },
  });

  return () => {
    hooks.deregister();
    delete (globalThis as Record<string, unknown>)[FAKE_FIREBASE_KEY];
  };
}

async function withConfiguredFirebaseEnv(
  fn: (
    state: FakeFirebaseState,
    loadModule: (tag: string) => Promise<typeof FirebaseModule>,
  ) => Promise<void>,
) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockSession = makeMockStorage();
  const mockLocal = makeMockStorage();
  const state: FakeFirebaseState = {
    apps: [],
    consentHistory: [],
    collectionEnabled: false,
    initAnalyticsCount: 0,
    isSupportedQueue: [],
    loggedEvents: [],
    lastConsent: null,
  };
  Object.defineProperty(globalThis, 'window', {
    value: { location: { hostname: 'gate.example.com' } },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: mockSession,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocal,
    configurable: true,
    writable: true,
  });
  const teardownHooks = installFakeFirebaseHooks(state);
  try {
    await fn(
      state,
      (tag) => import(`../src/firebase.ts?sdkTest=${tag}`) as Promise<typeof FirebaseModule>,
    );
  } finally {
    teardownHooks();
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete (globalThis as { window?: unknown }).window;
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
    else delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
    if (prevLocal) Object.defineProperty(globalThis, 'localStorage', prevLocal);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
}

test('re-login enables collection before emitting flushed auth_sign_in exactly once', async () => {
  await withConfiguredFirebaseEnv(async (state, loadModule) => {
    const fb = await loadModule(`enabled-${Date.now()}`);
    fb.setWebSessionAuthenticated(true);
    await fb.initWebFirebase();
    assert.equal(state.initAnalyticsCount, 1);
    assert.equal(state.collectionEnabled, true);

    fb.handleWebSignedOut();
    assert.equal(state.collectionEnabled, false);
    assert.equal(state.lastConsent?.analytics_storage, 'denied');

    // Mirror App.tsx: setWebSessionAuthenticated(true), kick off initWebFirebase(), flush immediately.
    fb.setWebSessionAuthenticated(true);
    // An older abandoned redirect marker must not win over the password sign-in.
    fb.setPendingAuthSignInMethod('social');
    fb.setPendingAuthSignInMethod('password');
    const reinit = fb.initWebFirebase();
    assert.equal(fb.flushPendingAuthSignIn(), 'password');
    // Must not log synchronously before re-enabling finishes.
    assert.equal(state.loggedEvents.length, 0);

    await reinit;
    await new Promise((r) => setImmediate(r));

    assert.equal(state.loggedEvents.length, 1);
    assert.equal(state.loggedEvents[0]?.name, 'auth_sign_in');
    assert.equal(state.loggedEvents[0]?.payload.method, 'password');
    assert.equal(state.loggedEvents[0]?.enabledAtLog, true);
    assert.equal(state.loggedEvents[0]?.consentAtLog, 'granted');
    assert.equal(fb.flushPendingAuthSignIn(), null);
  });
});

test('re-login after sign-out mid-isSupported recreates Analytics before emitting flushed auth_sign_in', async () => {
  await withConfiguredFirebaseEnv(async (state, loadModule) => {
    let resolveFirstSupport!: (ok: boolean) => void;
    state.isSupportedQueue.push(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFirstSupport = resolve;
        }),
    );
    const fb = await loadModule(`recreate-${Date.now()}`);

    fb.setWebSessionAuthenticated(true);
    const firstInit = fb.initWebFirebase();
    await new Promise((r) => setImmediate(r));
    assert.equal(state.initAnalyticsCount, 0);

    // Sign out while isSupported() is still pending so first init creates no Analytics instance.
    fb.handleWebSignedOut();
    resolveFirstSupport(true);
    await firstInit;
    assert.equal(state.initAnalyticsCount, 0);
    assert.equal(state.collectionEnabled, false);

    // Re-login and flush synchronously; must recreate Analytics and enable before emitting.
    fb.setWebSessionAuthenticated(true);
    fb.setPendingAuthSignInMethod('sso');
    const secondInit = fb.initWebFirebase();
    assert.equal(fb.flushPendingAuthSignIn(), 'sso');
    await secondInit;
    await new Promise((r) => setImmediate(r));

    assert.equal(state.initAnalyticsCount, 1);
    assert.equal(state.loggedEvents.length, 1);
    assert.equal(state.loggedEvents[0]?.name, 'auth_sign_in');
    assert.equal(state.loggedEvents[0]?.payload.method, 'sso');
    assert.equal(state.loggedEvents[0]?.enabledAtLog, true);
    assert.equal(state.loggedEvents[0]?.consentAtLog, 'granted');
  });
});

test('cold signed-out settleSession clears abandoned sso marker', () => {
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const mockSession = makeMockStorage();
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: mockSession,
    configurable: true,
    writable: true,
  });
  try {
    setPendingAuthSignInMethod('sso');
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), 'sso');

    assert.equal(settleSession(false, false), false);
    assert.equal(mockSession.getItem(PENDING_AUTH_SIGN_IN_KEY), null);
  } finally {
    handleWebSignedOut();
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
    else delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
  }
});
