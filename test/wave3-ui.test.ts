import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, isRunnableDevEnvironment } from 'vite';
import type { GateCapabilities, Job } from '../src/types.ts';
import { must } from './helpers.ts';

const root = join(import.meta.dirname, '..');
const vite = await createServer({
  root,
  configFile: false,
  envDir: false,
  appType: 'custom',
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ['material'] },
  plugins: [
    {
      name: 'test-viewport',
      load(id) {
        if (id === join(root, 'src/phone.ts')) {
          return 'let phone = false; export const setPhone = (v) => { phone = v; }; export const usePhone = () => phone;';
        }
        return undefined;
      },
    },
  ],
});
after(() => vite.close());
const ssr = vite.environments.ssr;
assert.ok(isRunnableDevEnvironment(ssr));
const { resolveAddGateCapabilities } =
  await ssr.runner.import<typeof import('../src/Gates.tsx')>('/src/Gates.tsx');
const { JobDock } =
  await ssr.runner.import<typeof import('../src/JobDock.tsx')>('/src/JobDock.tsx');
const { ActiveSessionRow } = await ssr.runner.import<
  typeof import('../src/account/UserSettings.tsx')
>('/src/account/UserSettings.tsx');
const { setPhone } = await ssr.runner.import<{ setPhone: (v: boolean) => void }>('/src/phone.ts');
const { GateCapabilitiesContext } =
  await ssr.runner.import<typeof import('../src/api.ts')>('/src/api.ts');
const { ConfigFields, GateConfig } = await ssr.runner.import<
  typeof import('../src/settings/GateConfig.tsx')
>('/src/settings/GateConfig.tsx');
const { Directory } = await ssr.runner.import<typeof import('../src/panes/Directory.tsx')>(
  '/src/panes/Directory.tsx',
);
const { Transactions } = await ssr.runner.import<typeof import('../src/panes/Transactions.tsx')>(
  '/src/panes/Transactions.tsx',
);
const { DirectoryBulkToolbar } = await ssr.runner.import<
  typeof import('../src/panes/directory/DirectoryToolbar.tsx')
>('/src/panes/directory/DirectoryToolbar.tsx');
const { buildCameraSettingsPayload } = await ssr.runner.import<
  typeof import('../src/settings/CameraForm.tsx')
>('/src/settings/CameraForm.tsx');
const { residentFloorPayload } = await ssr.runner.import<
  typeof import('../src/panes/resident-payload.ts')
>('/src/panes/resident-payload.ts');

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
  liveRelaysMessage: null,
};

test('switching family resolves an unsupported connection and its capabilities in one GET', async (context) => {
  const request = context.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(
      Response.json({
        connType: 'im_server_modem',
        capabilities,
        firmwareRange: [54, 61],
      }),
    ),
  );

  const selection = await resolveAddGateCapabilities({
    systemFamily: 'series4e',
    connType: 'dks_cellular',
    boardModel: null,
    boardRevision: null,
    memPlus: null,
  });

  assert.equal(request.mock.callCount(), 1);
  const [url, init] = must(request.mock.calls[0]).arguments;
  assert.ok(typeof url === 'string');
  assert.equal(init?.method, 'GET');
  const { pathname, searchParams } = new URL(url, 'https://example.test');
  assert.equal(pathname, '/api/gate-capabilities');
  assert.deepEqual(Object.fromEntries(searchParams), {
    systemFamily: 'series4e',
    connType: 'dks_cellular',
    fallbackConnType: 'true',
  });
  assert.equal(selection.connType, 'im_server_modem');
  assert.deepEqual(selection.capabilities, capabilities);
  assert.deepEqual(selection.firmwareRange, [54, 61]);
});

test('a profile lookup keeps an allowed non-default connection and sends the profile fields', async (context) => {
  const request = context.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(
      Response.json({
        connType: 'rs232',
        capabilities: { ...capabilities, supportsMemPlus: true },
        firmwareRange: [54, 61],
      }),
    ),
  );
  const selection = await resolveAddGateCapabilities({
    systemFamily: 'series4e',
    connType: 'rs232',
    boardModel: '1818',
    boardRevision: 'B',
    memPlus: 'Y',
  });

  assert.equal(request.mock.callCount(), 1);
  const [url] = must(request.mock.calls[0]).arguments;
  assert.ok(typeof url === 'string');
  assert.deepEqual(Object.fromEntries(new URL(url, 'https://example.test').searchParams), {
    systemFamily: 'series4e',
    connType: 'rs232',
    fallbackConnType: 'true',
    boardModel: '1818',
    boardRevision: 'B',
    memPlus: 'Y',
  });
  assert.equal(selection.connType, 'rs232');
  assert.equal(selection.memPlus, 'Y');
});

function renderJob(job: Job): string {
  return renderToStaticMarkup(createElement(JobDock, { job, state: 'min', onState: () => {} }));
}

test('JobDock renders structured determinate progress, including zero, rather than parsing logs', () => {
  for (const percent of [42, 0]) {
    const html = renderJob({
      state: 'running',
      what: 'residents',
      log: ['Session Complete: Success', 'Old stage: 99%'],
      percent,
      phase: 'Reading directory…',
    });
    const progress = html.match(/<[^ >]+-progress\b[^>]*>/)?.[0] ?? '';
    assert.match(progress, percent === 42 ? /\bvalue="42"/ : /\bvalue="0"/);
    assert.doesNotMatch(progress, /\bindeterminate\b/);
    assert.match(html, /Reading directory…/);
    assert.match(html, /Pulling residents/);
    assert.doesNotMatch(html, /Session Complete: Success|Old stage|99%/);
  }
});

test('JobDock keeps a known phase with indeterminate progress when there is no percentage', () => {
  const html = renderJob({
    state: 'running',
    log: ['Previous stage: 88%'],
    percent: null,
    phase: 'Preparing update…',
  });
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
  return renderToStaticMarkup(
    createElement(ActiveSessionRow, {
      session: { ...session, client, current },
      busyId: null,
      onRevoke: () => {},
    }),
  );
}

test('Wear OS sessions get a prominent chip, all timestamps, and a revoke action', () => {
  const html = renderSession('wear', false);
  assert.match(html, /class="dk-chip dk-chip-primary dk-chip-md"><span>Wear OS<\/span>/);
  const display = (time: string) => new Date(time).toLocaleString('en-US');
  assert.ok(
    html.includes(
      `Created ${display(session.createdAt)} · Last active ${display(session.lastSeen)} · Expires ${display(session.expiresAt)}`,
    ),
  );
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

test('Transactions hides APB column when supportsApb is false even if apbEnabled is true', () => {
  const tx = {
    updated: '2026-12-01T14:00:00.000Z',
    rows: [
      {
        ts: Date.parse('2026-12-01T14:00:00.000Z'),
        minute: '2026-12-01 14:00',
        date: '12/01/26',
        time: '14:00',
        eventType: 'Entry',
        number: '1234',
        lookup: 'entryCode' as const,
        name: 'Synthetic Resident',
        access: 'Granted',
        relay: '1',
        apb: 'IN',
        directoryCode: '101',
        camera: false,
        raw: 'synthetic-raw-1',
      },
    ],
  };
  const snaps = { settings: null, run: null, running: false, info: '' } as unknown as Parameters<
    typeof Transactions
  >[0]['snaps'];
  const common = {
    tx,
    apbEnabled: true,
    onLoadOlder: async () => {},
    residents: [],
    onOpenResident: () => {},
    snaps,
    onOpenSnap: () => {},
  };

  const withApb = renderToStaticMarkup(
    createElement(Transactions, { ...common, supportsApb: true }),
  );
  assert.match(withApb, />APB</);
  const withoutApb = renderToStaticMarkup(
    createElement(Transactions, { ...common, supportsApb: false }),
  );
  assert.doesNotMatch(withoutApb, />APB</);

  setPhone(true);
  try {
    const mobileWithApb = renderToStaticMarkup(
      createElement(Transactions, { ...common, supportsApb: true }),
    );
    assert.match(mobileWithApb, /APB · IN/);
    const mobileWithoutApb = renderToStaticMarkup(
      createElement(Transactions, { ...common, supportsApb: false }),
    );
    assert.doesNotMatch(mobileWithoutApb, /APB · IN/);
  } finally {
    setPhone(false);
  }
});

test('DirectoryBulkToolbar gates security level action on supportsSecurityLevels alone', () => {
  const common = {
    phone: false,
    selectedCount: 2,
    bulkLevel: '0',
    setBulkLevel: () => {},
    bulkBusy: false,
    onRunBulk: () => {},
    onClear: () => {},
  };
  const shown = renderToStaticMarkup(
    createElement(DirectoryBulkToolbar, { ...common, supportsSecurityLevels: true }),
  );
  assert.match(shown, /Security level:/);
  const hidden = renderToStaticMarkup(
    createElement(DirectoryBulkToolbar, { ...common, supportsSecurityLevels: false }),
  );
  assert.doesNotMatch(hidden, /Security level:/);
});

test('GateConfig gates Floors/Elevators toggles, area-code summary, and dirDigits by capabilities', () => {
  const gapi = (() => Promise.resolve({})) as unknown as Parameters<typeof GateConfig>[0]['gapi'];
  const list = {
    updated: '2026-12-01T14:00:00.000Z',
    dirDigits: 3,
    areaCodes: [{ code: '555', uses: 2 }],
    grantAccessDigit: '9',
    rows: [],
  } as unknown as NonNullable<Parameters<typeof GateConfig>[0]['list']>;
  const render = (caps: GateCapabilities) =>
    renderToStaticMarkup(
      createElement(
        GateCapabilitiesContext.Provider,
        { value: caps },
        createElement(GateConfig, {
          prefs: {},
          defaults: {
            siteName: 'Synthetic',
            memorySize: '1000',
            areaCodes: '10 Area Codes',
            antiPassBack: 'N',
            interface1816: 'N',
          },
          list,
          gapi,
          systemFamily: 'series4e',
          onSaved: async () => {},
          flat: true,
        }),
      ),
    );

  const off = render({
    ...capabilities,
    supportsElevators: false,
    supportsDirDigits: false,
    supportsAreaCodes: false,
  });
  assert.doesNotMatch(off, /Show on the page/);
  assert.doesNotMatch(off, /Num of digits in dir code/);
  assert.doesNotMatch(off, /Working copy has 1 area code/);

  const on = render({
    ...capabilities,
    supportsElevators: true,
    supportsDirDigits: true,
    supportsAreaCodes: true,
  });
  assert.match(on, /Show on the page/);
  assert.match(on, /Num of digits in dir code/);
  assert.match(on, /Working copy has 1 area code/);
});

test('ConfigFields shows Anti-passback while capabilities are null and hides it when restricted', () => {
  const render = (caps: GateCapabilities | null) =>
    renderToStaticMarkup(
      createElement(ConfigFields, {
        config: {
          siteName: 'Synthetic',
          memorySize: '1000',
          areaCodes: '10 Area Codes',
          antiPassBack: 'N',
          interface1816: 'N',
        },
        onChange: () => {},
        systemFamily: 'series4e',
        capabilities: caps,
      }),
    );

  assert.match(render(null), /Anti-passback/);
  assert.doesNotMatch(render({ ...capabilities, supportsApb: false }), /Anti-passback/);
});

test('Directory hides Floor and Elevator columns when supportsElevators is false', () => {
  const gapi = (() => Promise.resolve({})) as unknown as Parameters<typeof Directory>[0]['gapi'];
  const snaps = { settings: null, run: null, running: false, info: '' } as unknown as Parameters<
    typeof Directory
  >[0]['snaps'];
  const list = {
    updated: '2026-12-01T14:00:00.000Z',
    dirDigits: 3,
    areaCodes: [],
    duplicates: [],
    unassignedCards: [],
    grantAccessDigit: '9',
    rows: [
      {
        directoryCode: '101',
        name: 'Synthetic Resident',
        floor: '2',
        elevatorRef: '1',
        phone: '5550100',
        entryCode: '1234',
        cards: [],
      },
    ],
  } as unknown as Parameters<typeof Directory>[0]['list'];
  const render = (caps: GateCapabilities) =>
    renderToStaticMarkup(
      createElement(
        GateCapabilitiesContext.Provider,
        { value: caps },
        createElement(Directory, {
          kind: 'residents',
          systemFamily: 'series4e',
          gatePhone: '5550199',
          adminPhone: '5550101',
          account: 'acct',
          list,
          tx: null,
          devices: [],
          features: { floors: true, elevators: true },
          snaps,
          onOpenSnap: () => {},
          highlight: null,
          gapi,
          onReload: async () => {},
        }),
      ),
    );

  const off = render({ ...capabilities, supportsElevators: false });
  assert.doesNotMatch(off, />Floor</);
  assert.doesNotMatch(off, />Elevator</);

  const on = render({ ...capabilities, supportsElevators: true });
  assert.match(on, />Floor</);
  assert.match(on, />Elevator</);
});

test('buildCameraSettingsPayload sends JSON numbers and omits blank fields and channel rows', () => {
  const payload = buildCameraSettingsPayload(
    {
      serial: 'SN-1',
      username: 'admin',
      password: '',
      clockOffset: '-5',
      mode: 'snapshots',
      frames: '3',
      framesAfter: '',
      clipTries: '2',
      events: 'access',
      backfillHours: '24',
      keepDays: '30',
      enabled: true,
    },
    [
      { channel: ' 2 ', name: 'Entry', relays: [0] },
      { channel: '   ', name: 'Ignored', relays: [] },
    ],
  );
  assert.equal(payload.clockOffset, -5);
  assert.equal(payload.frames, 3);
  assert.equal('framesAfter' in payload, false);
  assert.equal(payload.clipTries, 2);
  assert.equal(payload.backfillHours, 24);
  assert.equal(payload.keepDays, 30);
  assert.deepEqual(payload.channels, [{ channel: 2, name: 'Entry', relays: [0] }]);
});

test('residentFloorPayload returns JSON number or empty string', () => {
  assert.equal(residentFloorPayload(''), '');
  assert.equal(residentFloorPayload('  '), '');
  assert.equal(residentFloorPayload('7'), 7);
  assert.equal(residentFloorPayload(' 12 '), 12);
});
