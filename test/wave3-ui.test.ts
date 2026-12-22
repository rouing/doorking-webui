import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, isRunnableDevEnvironment } from 'vite';
import type { GateCapabilities, Job } from '../src/types.ts';

const root = join(import.meta.dirname, '..');
const vite = await createServer({
  root,
  configFile: false,
  envDir: false,
  appType: 'custom',
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ['material'] },
  plugins: [{
    name: 'test-desktop-viewport',
    load(id) {
      if (id === join(root, 'src/phone.ts')) return 'export const usePhone = () => false;';
    },
  }],
});
after(() => vite.close());
const ssr = vite.environments.ssr;
assert.ok(isRunnableDevEnvironment(ssr));
const { resolveAddGateCapabilities } = await ssr.runner.import<typeof import('../src/Gates.tsx')>('/src/Gates.tsx');
const { JobDock } = await ssr.runner.import<typeof import('../src/JobDock.tsx')>('/src/JobDock.tsx');
const { ActiveSessionRow } = await ssr.runner.import<typeof import('../src/account/UserSettings.tsx')>('/src/account/UserSettings.tsx');

const capabilities: GateCapabilities = {
  systemFamily: 'series4e',
  allowedConnTypes: ['im_server_modem', 'rs232', 'local_serial'],
  liveRelays: false,
  fullImageSync: true,
  incrementalTransactions: false,
  serverInitiated: true,
  maxRelays: 3,
  builtInRelays: 2,
  maxDirectorySlots: 100,
  imageSizeBytes: 2048,
  writesEnabled: true,
  supportsTracker: false,
  supportsElevators: false,
  supportsApb: false,
  supportsAreaCodes: true,
  supportsDirDigits: false,
  supportsHiddenDirectory: false,
  supportsFlashCodes: false,
  supportsCallForward: false,
  supportsDnd: false,
  supportsBoardEmail: false,
  supportsDeviceTypes: false,
  supportsResidentTimeZones: false,
  entryCodeDigits: 4,
  areaCodeModes: [10],
  supportsOutsideLineDigit: false,
  supportsDownloadStamps: false,
  supportsMemPlus: false,
  supportsRelay0: false,
  supportsCards: false,
  supportsSecurityLevels: false,
  serialBauds: [9600, 19200],
  localRelays: false,
  manualRelayRefreshOnly: false,
};

test('switching family resolves an unsupported connection and its capabilities in one GET', async (context) => {
  const request = context.mock.method(globalThis, 'fetch', async () => Response.json({
    connType: 'im_server_modem',
    capabilities,
    firmwareRange: [54, 61],
  }));

  const selection = await resolveAddGateCapabilities({
    systemFamily: 'series4e',
    connType: 'dks_cellular',
    boardModel: null,
    boardRevision: null,
    memPlus: null,
  });

  assert.equal(request.mock.callCount(), 1);
  const [url, init] = request.mock.calls[0].arguments;
  assert.ok(typeof url === 'string');
  assert.equal(init?.method, 'GET');
  const { pathname, searchParams } = new URL(url, 'https://example.test');
  assert.equal(pathname, '/api/gate-capabilities');
  assert.deepEqual(Object.fromEntries(searchParams), {
    systemFamily: 'series4e', connType: 'dks_cellular', fallbackConnType: 'true',
  });
  assert.equal(selection.connType, 'im_server_modem');
  assert.deepEqual(selection.capabilities, capabilities);
  assert.deepEqual(selection.firmwareRange, [54, 61]);
});

test('a profile lookup keeps an allowed non-default connection and sends the profile fields', async (context) => {
  const request = context.mock.method(globalThis, 'fetch', async () => Response.json({
    connType: 'rs232',
    capabilities: { ...capabilities, supportsMemPlus: true },
    firmwareRange: [54, 61],
  }));
  const selection = await resolveAddGateCapabilities({
    systemFamily: 'series4e',
    connType: 'rs232',
    boardModel: '1818',
    boardRevision: 'B',
    memPlus: 'Y',
  });

  assert.equal(request.mock.callCount(), 1);
  const [url] = request.mock.calls[0].arguments;
  assert.ok(typeof url === 'string');
  assert.deepEqual(Object.fromEntries(new URL(url, 'https://example.test').searchParams), {
    systemFamily: 'series4e', connType: 'rs232', fallbackConnType: 'true', boardModel: '1818', boardRevision: 'B', memPlus: 'Y',
  });
  assert.equal(selection.connType, 'rs232');
  assert.equal(selection.memPlus, 'Y');
});

function renderJob(job: Job): string {
  return renderToStaticMarkup(createElement(JobDock, { job, state: 'min', onState: () => {} }));
}

test('JobDock renders structured determinate progress, including zero, rather than parsing logs', () => {
  for (const percent of [42, 0]) {
    const html = renderJob({ state: 'running', what: 'residents', log: ['Session Complete: Success', 'Old stage: 99%'], percent, phase: 'Reading directory…' });
    const progress = html.match(/<[^ >]+-progress\b[^>]*>/)?.[0] ?? '';
    assert.match(progress, new RegExp(`\\bvalue="${percent}"`));
    assert.doesNotMatch(progress, /\bindeterminate\b/);
    assert.match(html, /Reading directory…/);
    assert.match(html, /Pulling residents/);
    assert.doesNotMatch(html, /Session Complete: Success|Old stage|99%/);
  }
});

test('JobDock keeps a known phase with indeterminate progress when there is no percentage', () => {
  const html = renderJob({ state: 'running', log: ['Previous stage: 88%'], percent: null, phase: 'Preparing update…' });
  assert.match(html, /<[^ >]+-progress\b[^>]*\bindeterminate\b/);
  assert.match(html, /Preparing update…/);
  assert.doesNotMatch(html, /Previous stage|88%/);
});

test('JobDock shows a static 100% success bar for a completed job with no percentage', () => {
  const html = renderJob({ state: 'done', what: 'residents', log: [], percent: null, phase: null });
  const progress = html.match(/<[^ >]+-progress\b[^>]*>/)?.[0] ?? '';
  assert.match(html, /Residents pulled/);
  assert.match(progress, /\bvalue="100"/);
  assert.doesNotMatch(progress, /\bindeterminate\b/);
  assert.match(progress, /\bdk-tone-success\b/);
});

const session = {
  id: '0000000000000012',
  authClass: 'full',
  createdAt: '2026-12-01T14:00:00.000Z',
  lastSeen: '2026-12-02T15:30:00.000Z',
  expiresAt: '2026-12-08T18:45:00.000Z',
  gate: null,
} as const;

function renderSession(client: 'web' | 'native' | 'wear', current: boolean): string {
  return renderToStaticMarkup(createElement(ActiveSessionRow, {
    session: { ...session, client, current }, busyId: null, onRevoke: () => {},
  }));
}

test('Wear OS sessions get a prominent chip, all timestamps, and a revoke action', () => {
  const html = renderSession('wear', false);
  assert.match(html, /class="dk-chip dk-chip-primary dk-chip-md"><span>Wear OS<\/span>/);
  const display = (time: string) => new Date(time).toLocaleString('en-US');
  assert.ok(html.includes(`Created ${display(session.createdAt)} · Last active ${display(session.lastSeen)} · Expires ${display(session.expiresAt)}`));
  assert.match(html, /aria-label="Revoke Wear OS session created /);
  assert.doesNotMatch(html, /Current session/);
});

test('other clients are labeled and the current session cannot be revoked', () => {
  const web = renderSession('web', true);
  assert.match(web, /Web browser/);
  assert.match(web, /Current session/);
  assert.doesNotMatch(web, /Revoke|Wear OS/);
  const native = renderSession('native', false);
  assert.match(native, /Native app/);
  assert.match(native, /aria-label="Revoke Native app session created /);
  assert.doesNotMatch(native, /Current session|Wear OS/);
});
