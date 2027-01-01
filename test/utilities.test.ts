import assert from 'node:assert/strict';
import test from 'node:test';
import { must } from './helpers.ts';
import type { FirebasePerformance, PerformanceTrace } from 'firebase/performance';
import { createBackController, type BackHistory } from '../src/back.ts';
import {
  applyDefaultVendorToImportRows,
  doorKingCsv,
  parseImportCsv,
  sanitizeCsvCell,
  unsanitizeCsvCell,
} from '../src/csv.ts';
import {
  createWebTraceManager,
  DIAGNOSTICS_OPT_OUT_KEY,
  initWebFirebase,
  isWebDiagnosticsEnabled,
  isWebFirebaseConfigured,
  logWebEvent,
  sanitizeWebEventParams,
  sanitizeWebTraceToken,
  sendWebTestDiagnostic,
  setWebDiagnosticsEnabled,
  startWebTrace,
} from '../src/firebase.ts';
import {
  cmpCells,
  eventTypeLabel,
  fmtDate,
  fmtIntlPhone,
  formatPhoneDigits,
  hidePortalHoldNoise,
  isEmptySlot,
  jobLabel,
  phoneFull,
  residentFinder,
  trackerRelays,
  trackerToggleBody,
} from '../src/format.ts';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import { pageShown } from '../src/nav/pages.ts';
import { filterSettingsByCapabilities } from '../src/settings/useGateSettings.ts';
import { resolveUpdateUserOutcome } from '../src/settings/gate-access/user-update.ts';
import { createRelayVisibilityQueue } from '../src/account/relay-visibility.ts';
import { canSubmitPortalRequest, portalRequestsDraftKey } from '../src/portal/usePortalData.ts';
import { CARD_RANGE_ERROR, validateCardNumber } from '../src/panes/card-validation.ts';
import {
  residentHiddenState,
  stripUnsupportedResidentFields,
} from '../src/panes/resident-payload.ts';
import {
  areaCodeOptionsFor,
  normalizeAreaCodeValue,
  sanitizeGateConfigForCapabilities,
} from '../src/settings/gate-config-helpers.ts';
import { validateRelayEntryCodeRanges } from '../src/settings/relay-ranges.ts';
import { extractJobPayload, openVisibilitySse, parsePortalStatus } from '../src/gate-data.ts';
import { channelsForTransaction, snapFiles, transactionRelays } from '../src/camera/snapshots.ts';
import {
  addGatePayload,
  channelsForRelays,
  CLIENT_CONN_TYPES,
  CONN_TYPE_HELP,
  CONN_TYPE_LABELS,
  CONN_TYPES,
  connTypeOptions,
  DEFAULT_CONN_TYPE,
  DEFAULT_DEVICE_ASSOCIATION,
  DEFAULT_NET_PORT,
  DEFAULT_NET_PORT_1812,
  defaultNetPortFor,
  detectUsbRadioKind,
  DIRECT_CONN_TYPES,
  EMPTY_GATE_LINK_FORM,
  fmtPhone,
  formatBoardVariant,
  formatClaimCode,
  formatKeySource,
  fullImageSync,
  FULL_IMAGE_SYNC_1812_NOTE,
  loginFormRequest,
  isDirectConnType,
  isSeries1812,
  liveRelaysSupported,
  liveRelaysUnavailableNote,
  parseNanpPhone,
  residentBuzzUnavailableNote,
  resolveAlertPrefs,
  selectSerialBaud,
  serialBaudChoices,
  SOAP_CONN_TYPES,
  SYSTEM_FAMILY_BADGES,
  SYSTEM_FAMILY_LABELS,
} from '../src/lib/shared.ts';
import type {
  CameraChannel,
  CameraSettings,
  GateConfig,
  GateSettingRow,
  ResidentRow,
  SnapshotMinute,
  TransactionRow,
} from '../src/types.ts';

function sampleResident(overrides: Partial<ResidentRow> = {}): ResidentRow {
  return {
    directoryCode: '101',
    name: 'Alice, "A"',
    type: 'Resident',
    hidden: false,
    areaCode: '214',
    areaCodeIndex: 0,
    phone: '5550100',
    entryCode: '4821',
    securityLevel: 1,
    floor: 0,
    elevatorRef: 0,
    cards: ['19910', '00042'],
    entryOffset: 0,
    recordOffset: 0,
    note: 'Unit note',
    ...overrides,
  };
}

function sampleTx(
  overrides: Partial<TransactionRow> &
    Pick<TransactionRow, 'ts' | 'minute' | 'date' | 'time' | 'eventType' | 'access' | 'raw'>,
): TransactionRow {
  return {
    number: null,
    lookup: null,
    name: '',
    relay: '',
    apb: '',
    directoryCode: '',
    camera: false,
    ...overrides,
  };
}

test('doorKingCsv escapes quotes, sorts cards ascending, and marks hidden residents Y', () => {
  const csv = doorKingCsv('Oakridge', [
    sampleResident({ directoryCode: '102', name: 'Hidden User', hidden: true, cards: ['500'] }),
    sampleResident({ directoryCode: '101' }),
  ]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(must(lines[0]).startsWith('ACCOUNT,Resident,H,AAC,PHONE,Dir,ENT,SL,Device'));
  assert.ok(must(lines[1]).includes('"Alice, ""A""",N,214,5550100,101,4821,1,00042'));
  assert.ok(must(lines[2]).includes('"Hidden User",Y,214,5550100,102,4821,1,00500'));
});

test('doorKingCsv attaches unassignedCards to directory code 000', () => {
  const csv = doorKingCsv(
    'Oakridge',
    [sampleResident({ directoryCode: '000', name: '', entryCode: '', cards: [] })],
    ['777'],
  );
  assert.ok(csv.includes('000,,1,00777'));
});

test('parseImportCsv handles simple CSV with comma-separated cards and DoorKing export round-trip', () => {
  const simple = [
    'directoryCode,name,phone,entryCode,securityLevel,cards,note',
    '101,"Smith, J",(214) 555-0101,4821,2,"10234, 10235; 10236 10237",Front unit',
  ].join('\n');
  const parsedSimple = parseImportCsv(simple);
  assert.equal(parsedSimple.length, 1);
  assert.deepEqual(parsedSimple[0], {
    directoryCode: '101',
    name: 'Smith, J',
    areaCode: '214',
    phone: '5550101',
    entryCode: '4821',
    securityLevel: 2,
    cards: ['10234', '10235', '10236', '10237'],
    note: 'Front unit',
  });

  const exported = doorKingCsv('Oakridge', [
    sampleResident({
      directoryCode: '101',
      name: 'Alice, "A"',
      hidden: false,
      floor: 3,
      elevatorRef: 2,
      cards: ['19910', '00042'],
      note: 'Main floor',
    }),
    sampleResident({
      directoryCode: '102',
      name: 'Hidden User',
      hidden: true,
      floor: 5,
      elevatorRef: 4,
      cards: ['500'],
      note: '',
    }),
  ]);
  const roundTripped = parseImportCsv(exported);
  assert.equal(roundTripped.length, 2);
  assert.deepEqual(roundTripped[0], {
    directoryCode: '101',
    name: 'Alice, "A"',
    vendor: false,
    hidden: false,
    areaCode: '214',
    phone: '5550100',
    entryCode: '4821',
    securityLevel: 1,
    floor: 3,
    elevatorRef: 2,
    cards: ['00042', '19910'],
    note: 'Main floor',
  });

  // Tri-state vendor parsing: 1/0/blank/missing.
  const triState = parseImportCsv(
    ['directoryCode,name,vendor', '101,One,1', '102,Zero,0', '103,Blank,'].join('\n'),
  );
  assert.equal(triState[0]?.vendor, true);
  assert.equal(triState[1]?.vendor, false);
  assert.equal('vendor' in (triState[2] ?? {}), false);
  assert.deepEqual(roundTripped[1], {
    directoryCode: '102',
    name: 'Hidden User',
    vendor: false,
    hidden: true,
    areaCode: '214',
    phone: '5550100',
    entryCode: '4821',
    securityLevel: 1,
    floor: 5,
    elevatorRef: 4,
    cards: ['00500'],
  });
});

test('hidePortalHoldNoise hides paired Hold Begin/End for Portal Open and keeps real holds', () => {
  const baseTs = 1795542936000;
  const rows: TransactionRow[] = [
    sampleTx({
      ts: baseTs,
      date: '2026-11-24',
      time: '11:55 AM',
      minute: '20261124-1155',
      eventType: 'Portal Open',
      access: 'Admit',
      name: 'Alice',
      directoryCode: '101',
      relay: 'Entry',
      number: '101',
      raw: 'p1',
      source: 'portal',
    }),
    sampleTx({
      ts: baseTs - 36_000,
      date: '2026-11-24',
      time: '11:55 AM',
      minute: '20261124-1155',
      eventType: 'Hold End',
      access: 'Rels',
      relay: 'Entry',
      number: '',
      raw: 'h1',
    }),
    sampleTx({
      ts: baseTs - 36_000,
      date: '2026-11-24',
      time: '11:55 AM',
      minute: '20261124-1155',
      eventType: 'Hold Begin',
      access: 'Hold',
      relay: 'Entry',
      number: '',
      raw: 'h2',
    }),
    sampleTx({
      ts: baseTs - 3_600_000,
      date: '2026-11-24',
      time: '10:55 AM',
      minute: '20261124-1055',
      eventType: 'Hold End',
      access: 'Rels',
      relay: 'Entry',
      number: '',
      raw: 'h3',
    }),
    sampleTx({
      ts: baseTs - 5_400_000,
      date: '2026-11-24',
      time: '10:25 AM',
      minute: '20261124-1025',
      eventType: 'Hold Begin',
      access: 'Hold',
      relay: 'Entry',
      number: '',
      raw: 'h4',
    }),
  ];
  const out = hidePortalHoldNoise(rows);
  assert.equal(out.length, 3);
  assert.equal(must(out[0]).eventType, 'Portal Open');
  assert.equal(must(out[1]).raw, 'h3');
  assert.equal(must(out[2]).raw, 'h4');
});

test('eventTypeLabel preserves explicit portal/gate labels and defaults blank portal rows', () => {
  assert.equal(eventTypeLabel({ source: 'portal', eventType: 'Alexa Open' }), 'Alexa Open');
  assert.equal(eventTypeLabel({ source: 'portal', eventType: '' }), 'Portal Open');
  assert.equal(eventTypeLabel({ source: 'gate', eventType: 'Directory Code' }), 'Directory Code');
});

test('libphonenumber-js phone parsing & formatting covers NANP, local 7-digit, and international E.164', () => {
  assert.deepEqual(parseNanpPhone('(214) 555-0100'), { areaCode: '214', phone: '5550100' });
  assert.deepEqual(parseNanpPhone('+1 214 555 0100', { keepLeadingOne: true }), {
    areaCode: '1214',
    phone: '5550100',
  });
  assert.deepEqual(parseNanpPhone('555-0100'), { areaCode: '', phone: '5550100' });
  assert.equal(parseNanpPhone('12345'), null);

  assert.equal(fmtPhone('2145550100'), '(214) 555-0100');
  assert.equal(fmtPhone('12145550100'), '1 (214) 555-0100');
  assert.equal(fmtPhone('5550100'), '555-0100');
  assert.equal(phoneFull(sampleResident({ areaCode: '214', phone: '5550100' })), '(214) 555-0100');
  assert.equal(formatPhoneDigits('2145550100'), '(214) 555-0100');

  assert.equal(fmtIntlPhone('+12145550100'), '+1 (214) 555-0100');
  assert.equal(fmtIntlPhone('+442079460958'), '+44 20 7946 0958');
});

test('jobLabel returns compact status labels without job type prefix', () => {
  assert.equal(jobLabel(null), '');
  assert.equal(
    jobLabel({ state: 'idle', what: 'residents', log: [], percent: null, phase: null }),
    '',
  );
  assert.equal(
    jobLabel({ state: 'running', what: 'transactions', log: [], percent: null, phase: null }),
    'Running',
  );
  assert.equal(
    jobLabel({ state: 'running', what: 'residents', log: [], percent: null, phase: null }),
    'Running',
  );
  assert.equal(
    jobLabel({ state: 'done', what: 'send', log: [], percent: null, phase: null }),
    'Done',
  );
  assert.equal(
    jobLabel({ state: 'failed', what: 'transactions', log: [], percent: null, phase: null }),
    'Failed',
  );
});

test('createBackController clamps history.go to pushedDepth and never cascades history.back on empty stack', async () => {
  const calls: string[] = [];
  let state: unknown = null;
  let pendingPop = 0;
  const hist: BackHistory = {
    get state() {
      return state;
    },
    pushState(data) {
      state = data;
      calls.push(`push:${JSON.stringify(data)}`);
    },
    replaceState(data) {
      state = data;
      calls.push(`replace:${JSON.stringify(data)}`);
    },
    go(delta) {
      calls.push(`go:${delta}`);
      pendingPop++;
    },
    back() {
      calls.push('back');
    },
  };
  const ctrl = createBackController(hist);

  // Portal toggle: GateApp unmounts its layer and ResidentPortal mounts its back-to-staff layer in one commit.
  let closedGate = false;
  let closedPortal = false;
  const cleanupGate = ctrl.push({
    close: () => {
      closedGate = true;
    },
  });
  assert.equal(ctrl.depth, 1);

  cleanupGate();
  const cleanupPortal = ctrl.push({
    close: () => {
      closedPortal = true;
    },
  });
  await Promise.resolve(); // flush queueMicrotask
  assert.equal(pendingPop, 1);
  assert.equal(calls.at(-1), 'go:-1');

  // Browser delivers popstate for history.go(-1); queued portal entry is pushed cleanly.
  ctrl.onPopState();
  assert.equal(ctrl.depth, 1);
  assert.equal(ctrl.size, 1);
  assert.equal(closedGate, false);

  // Hardware/browser Back closes ResidentPortal back to Staff view.
  ctrl.onPopState();
  assert.equal(closedPortal, true);
  assert.equal(ctrl.depth, 0);
  assert.equal(ctrl.size, 0);
  cleanupPortal(); // no-op since popped by Back
  await Promise.resolve();
  assert.equal(pendingPop, 1);

  // Stale dkLayer entry on an empty stack must NOT call history.back(); it replaces state in place.
  state = { dkLayer: 1 };
  ctrl.onPopState();
  assert.equal(calls.includes('back'), false);
  assert.equal(state, null);
  assert.equal(calls.at(-1), 'replace:null');
});

test('createBackController sends Escape to the topmost layer that opts in', async () => {
  const historyMoves: number[] = [];
  const ctrl = createBackController({
    state: null,
    pushState() {},
    replaceState() {},
    go(delta) {
      historyMoves.push(delta);
    },
    back() {},
  });
  const closed: string[] = [];
  const closeCamera = ctrl.push({ escape: true, close: () => closed.push('camera') });
  const closeNav = ctrl.push({ close: () => closed.push('nav') });

  assert.equal(ctrl.onEscape(), true);
  assert.deepEqual(closed, ['camera']);
  closeCamera();
  await Promise.resolve();
  ctrl.onPopState();

  assert.equal(ctrl.size, 1);
  assert.equal(ctrl.onEscape(), false);
  closeNav();
  await Promise.resolve();
  assert.deepEqual(historyMoves, [-1, -1]);
});

test('createBackController keeps a multi-step layer armed while close() returns true', () => {
  let state: unknown = null;
  const hist: BackHistory = {
    get state() {
      return state;
    },
    pushState(data) {
      state = data;
    },
    replaceState(data) {
      state = data;
    },
    go() {},
    back() {},
  };
  const ctrl = createBackController(hist);

  let exited = false;
  const pages = ['residents', 'vendors', 'transactions'];
  ctrl.push({
    close: () => {
      exited = true;
    },
  });
  const cleanupNav = ctrl.push({
    close: () => {
      pages.pop();
      return pages.length > 1;
    },
  });
  assert.equal(ctrl.size, 2);
  assert.equal(ctrl.depth, 2);

  // First Back steps transactions -> vendors and stays armed.
  ctrl.onPopState();
  assert.deepEqual(pages, ['residents', 'vendors']);
  assert.equal(exited, false);
  assert.equal(ctrl.size, 2);
  assert.equal(ctrl.depth, 2);

  // Second Back steps vendors -> residents and releases the layer.
  ctrl.onPopState();
  assert.deepEqual(pages, ['residents']);
  assert.equal(exited, false);
  assert.equal(ctrl.size, 1);
  assert.equal(ctrl.depth, 1);
  cleanupNav(); // no-op since popped on final step

  // Third Back exits via the underlying layer.
  ctrl.onPopState();
  assert.equal(exited, true);
  assert.equal(ctrl.size, 0);
  assert.equal(ctrl.depth, 0);
});

test('extractJobPayload and parsePortalStatus handle wrapped and raw SSE payloads', () => {
  const wrapped = extractJobPayload({
    job: { state: 'running', what: 'residents', log: ['line 1'] },
  });
  assert.equal(wrapped?.state, 'running');
  assert.deepEqual(wrapped?.log, ['line 1']);

  const raw = extractJobPayload({
    state: 'done',
    what: 'send',
    finishedAt: '2026-11-30T12:00:00Z',
  });
  assert.equal(raw?.state, 'done');
  assert.deepEqual(raw?.log, []);
  assert.equal(extractJobPayload({ unrelated: true }), null);
  assert.equal(extractJobPayload({ state: 'unknown', log: [] }), null);

  const portalStatus = parsePortalStatus({
    available: false,
    busyReason: 'pulling',
    percent: 45,
    phase: 'Reading',
    cooldownSeconds: 12,
  });
  assert.deepEqual(portalStatus, {
    available: false,
    busyReason: 'pulling',
    percent: 45,
    phase: 'Reading',
    cooldownSeconds: 12,
  });

  const staffStatus = parsePortalStatus({ available: true, percent: null });
  assert.deepEqual(staffStatus, { available: true, percent: null, cooldownSeconds: 0 });
  assert.equal(parsePortalStatus({ cooldownSeconds: 5 }), null);
});

test('openVisibilitySse manages visibility lifecycle and error-only fallback polling', async () => {
  class FakeEventSource {
    static instances: FakeEventSource[] = [];
    url: string;
    readyState = 0;
    closed = false;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    private listeners = new Map<string, Set<(ev: MessageEvent) => void>>();

    constructor(url: string) {
      this.url = url;
      FakeEventSource.instances.push(this);
    }

    addEventListener(type: string, fn: (ev: MessageEvent) => void) {
      const set = this.listeners.get(type) ?? new Set();
      set.add(fn);
      this.listeners.set(type, set);
    }

    emit(type: string, data: unknown) {
      const ev = { data: JSON.stringify(data) } as MessageEvent;
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }

    open() {
      this.readyState = 1;
      this.onopen?.({} as Event);
    }

    fail(readyState = 0) {
      this.readyState = readyState;
      this.onerror?.({} as Event);
    }

    close() {
      this.closed = true;
      this.readyState = 2;
    }
  }

  let visibilityState: DocumentVisibilityState = 'visible';
  const docListeners = new Set<() => void>();
  const fakeDoc = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(_type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn === 'function') docListeners.add(fn as () => void);
    },
    removeEventListener(_type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn === 'function') docListeners.delete(fn as () => void);
    },
    setVisibility(next: DocumentVisibilityState) {
      visibilityState = next;
      for (const fn of [...docListeners]) fn();
    },
  };

  const receivedStatuses: unknown[] = [];
  let fallbackPolls = 0;
  const handle = openVisibilitySse({
    url: '/api/portal/gates/5551234567/events',
    events: { status: (d) => receivedStatuses.push(d) },
    onFallbackPoll: () => {
      fallbackPolls++;
    },
    fallbackIntervalMs: 20,
    EventSourceCtor: FakeEventSource as unknown as new (url: string) => EventSource,
    doc: fakeDoc,
  });

  // Connects immediately when visible, with no fallback polling while healthy.
  assert.equal(FakeEventSource.instances.length, 1);
  const es0 = must(FakeEventSource.instances[0]);
  assert.equal(es0.url, '/api/portal/gates/5551234567/events');
  assert.equal(handle.isFallbackActive(), false);

  es0.open();
  assert.equal(handle.isConnected(), true);
  es0.emit('status', { available: true, cooldownSeconds: 0 });
  assert.equal(receivedStatuses.length, 1);

  // Fallback polling starts only on onerror and stops automatically on onopen.
  es0.fail(0);
  assert.equal(handle.isFallbackActive(), true);
  await new Promise((r) => setTimeout(r, 55));
  assert.ok(fallbackPolls >= 1);

  es0.open();
  assert.equal(handle.isFallbackActive(), false);
  const pollsAfterOpen = fallbackPolls;
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(fallbackPolls, pollsAfterOpen);

  // Fallback polling also stops automatically when an SSE event arrives.
  es0.fail(0);
  assert.equal(handle.isFallbackActive(), true);
  es0.emit('status', { available: false, cooldownSeconds: 0 });
  assert.equal(handle.isFallbackActive(), false);
  assert.equal(receivedStatuses.length, 2);

  // Hiding the document closes EventSource and stops fallback polling; showing reconnects.
  es0.fail(0);
  assert.equal(handle.isFallbackActive(), true);
  fakeDoc.setVisibility('hidden');
  assert.equal(es0.closed, true);
  assert.equal(handle.isFallbackActive(), false);

  fakeDoc.setVisibility('visible');
  assert.equal(FakeEventSource.instances.length, 2);
  const es1 = must(FakeEventSource.instances[1]);
  assert.equal(es1.closed, false);

  // close() tears down EventSource and visibility listener.
  handle.close();
  assert.equal(es1.closed, true);
  assert.equal(docListeners.size, 0);
});

test('openVisibilitySse reconnects with backoff after EventSource closes (readyState === 2)', async () => {
  class FakeEventSource {
    static instances: FakeEventSource[] = [];
    url: string;
    readyState = 0;
    closed = false;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;

    constructor(url: string) {
      this.url = url;
      FakeEventSource.instances.push(this);
    }

    addEventListener() {}

    open() {
      this.readyState = 1;
      this.onopen?.({} as Event);
    }

    fail(readyState = 0) {
      this.readyState = readyState;
      this.onerror?.({} as Event);
    }

    close() {
      this.closed = true;
      this.readyState = 2;
    }
  }

  let visibilityState: DocumentVisibilityState = 'visible';
  const docListeners = new Set<() => void>();
  const fakeDoc = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(_type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn === 'function') docListeners.add(fn as () => void);
    },
    removeEventListener(_type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn === 'function') docListeners.delete(fn as () => void);
    },
    setVisibility(next: DocumentVisibilityState) {
      visibilityState = next;
      for (const fn of [...docListeners]) fn();
    },
  };

  let fallbackPolls = 0;
  const handle = openVisibilitySse({
    url: '/api/gates/5551234567/events',
    events: {},
    onFallbackPoll: () => {
      fallbackPolls++;
    },
    fallbackIntervalMs: 15,
    reconnectDelaysMs: [20, 40, 60],
    EventSourceCtor: FakeEventSource as unknown as new (url: string) => EventSource,
    doc: fakeDoc,
  });

  assert.equal(FakeEventSource.instances.length, 1);
  // Permanent close (e.g. HTTP 502/503 or server restart): starts fallback AND schedules backoff reconnect.
  const firstEs = must(FakeEventSource.instances[0]);
  firstEs.fail(2);
  assert.equal(firstEs.closed, true);
  assert.equal(handle.isFallbackActive(), true);

  await new Promise((r) => setTimeout(r, 45));
  assert.equal(FakeEventSource.instances.length, 2);
  assert.ok(fallbackPolls >= 1);

  // Reconnected stream opens cleanly -> stops fallback polling.
  const secondEs = must(FakeEventSource.instances[1]);
  secondEs.open();
  assert.equal(handle.isConnected(), true);
  assert.equal(handle.isFallbackActive(), false);

  // If hidden before reconnect timer fires, reconnect is cancelled.
  secondEs.fail(2);
  fakeDoc.setVisibility('hidden');
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(FakeEventSource.instances.length, 2);

  handle.close();
});

test('fmtDate converts UTC ISO timestamps to the requested local timezone without shifting bare dates', () => {
  assert.equal(fmtDate('2026-11-30T05:09:31.000Z', 'America/Chicago'), '11/29/2026');
  assert.equal(fmtDate('2026-11-29', 'America/Chicago'), '2026-11-29');
  assert.equal(fmtDate(null), '');
});

test('sanitizeWebTraceToken normalizes to lowercase [a-z0-9_], collapses underscores, and enforces 32-char max', () => {
  assert.equal(sanitizeWebTraceToken('  Gate Buzz! (v2)  '), 'gate_buzz_v2');
  assert.equal(sanitizeWebTraceToken('___Multiple---Separators___'), 'multiple_separators');
  assert.equal(sanitizeWebTraceToken('Live-MJPEG'), 'live_mjpeg');
  assert.equal(sanitizeWebTraceToken('---'), '');
  assert.equal(sanitizeWebTraceToken('a'.repeat(40)), 'a'.repeat(32));
  assert.equal(sanitizeWebTraceToken(`${'a'.repeat(31)}_extra`), 'a'.repeat(31));
});

test('sanitizeWebEventParams enforces strict zero-PII event and parameter allowlists', () => {
  assert.equal(sanitizeWebEventParams('unlisted_event', { result: 'success' }), null);
  assert.equal(sanitizeWebEventParams('login', { method: 'password' }), null);

  assert.deepEqual(
    sanitizeWebEventParams('auth_sign_in', {
      method: 'Passkey',
      surface: 'PWA',
      result: 'Success!',
      email: 'alice@example.com',
      phone: '5551234567',
      entryCode: '4821',
    }),
    { method: 'passkey', surface: 'pwa', result: 'success' },
  );

  assert.deepEqual(
    sanitizeWebEventParams('gate_buzz', {
      surface: 'web',
      result: 'error',
      relayName: 'Main Gate',
      unit: '101',
    }),
    { surface: 'web', result: 'error' },
  );

  assert.deepEqual(
    sanitizeWebEventParams('diagnostics_test', {
      surface: 'pwa',
      trigger: 'Manual Click',
      outcome: 'sent',
      empty: '---',
    }),
    { surface: 'pwa', trigger: 'manual_click', outcome: 'sent' },
  );
});

test('isWebDiagnosticsEnabled and setWebDiagnosticsEnabled manage opt-out storage and no-op cleanly when unconfigured', async () => {
  const store = new Map<string, string>();
  const mockStorage = {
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
  } as Storage;

  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  try {
    // Unconfigured in Node (no import.meta.env): config check is false and SDK entrypoints cleanly no-op.
    assert.equal(isWebFirebaseConfigured(), false);

    // Opt-out model defaults to enabled when key is absent or anything other than '1'.
    assert.equal(isWebDiagnosticsEnabled(), true);
    mockStorage.setItem(DIAGNOSTICS_OPT_OUT_KEY, '0');
    assert.equal(isWebDiagnosticsEnabled(), true);

    // Turning off persists '1' and flips isWebDiagnosticsEnabled() to false.
    await setWebDiagnosticsEnabled(false);
    assert.equal(mockStorage.getItem(DIAGNOSTICS_OPT_OUT_KEY), '1');
    assert.equal(isWebDiagnosticsEnabled(), false);

    // Turning back on removes the opt-out key and flips isWebDiagnosticsEnabled() back to true.
    await setWebDiagnosticsEnabled(true);
    assert.equal(mockStorage.getItem(DIAGNOSTICS_OPT_OUT_KEY), null);
    assert.equal(isWebDiagnosticsEnabled(), true);

    // All runtime entrypoints safely no-op when unconfigured.
    await initWebFirebase();
    logWebEvent('diagnostics_test', { surface: 'web', trigger: 'manual', outcome: 'sent' });
    assert.equal(startWebTrace('screen_refresh'), null);
    assert.equal(await sendWebTestDiagnostic(), false);
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
});

test('createWebTraceManager buffers pre-init traces and flushes via trace.record() on attach', () => {
  interface RecordedCall {
    name: string;
    startTime: number;
    duration: number;
    options?: { metrics?: Record<string, number>; attributes?: Record<string, string> };
  }
  interface LiveTraceCall {
    name: string;
    started: boolean;
    stopped: number;
    attributes: Record<string, string>;
    metrics: Record<string, number>;
  }

  const recorded: RecordedCall[] = [];
  const liveTraces: LiveTraceCall[] = [];
  const fakePerf = {} as FirebasePerformance;
  const fakeTraceFn = (_perf: FirebasePerformance, name: string): PerformanceTrace => {
    const live: LiveTraceCall = { name, started: false, stopped: 0, attributes: {}, metrics: {} };
    return {
      start() {
        live.started = true;
        liveTraces.push(live);
      },
      stop() {
        live.stopped++;
      },
      record(startTime, duration, options) {
        recorded.push({ name, startTime, duration, options });
      },
      putAttribute(k, v) {
        live.attributes[k] = v;
      },
      putMetric(m, n) {
        live.metrics[m] = n;
      },
      incrementMetric() {},
      getMetric() {
        return 0;
      },
      getAttribute() {
        return undefined;
      },
      removeAttribute() {},
      getAttributes() {
        return live.attributes;
      },
    };
  };

  let enabled = true;
  let monoMs = 100;
  let epochMs = 1_760_000_000_000;
  const manager = createWebTraceManager({
    isEnabled: () => enabled,
    now: () => monoMs,
    epochNow: () => epochMs,
    maxBuffered: 2,
  });

  // 1. Pre-init trace started & stopped before attach is buffered (with sanitization, metric flooring, and 5-attr cap).
  const boot = manager.start('  Session Load! ');
  assert.ok(boot);
  boot.putAttribute('Trigger', 'Initial');
  boot.putAttribute('surface', 'PWA');
  boot.putAttribute('state', 'Authenticated');
  boot.putAttribute('result', 'Success');
  boot.putAttribute('extra_5', 'kept');
  boot.putAttribute('extra_6', 'dropped_over_limit');
  boot.putMetric('Row Count', 12.9);
  boot.putMetric('ignored_nan', Number.NaN);
  monoMs += 42;
  boot.stop();
  boot.stop(); // idempotent
  assert.equal(manager.pendingCount(), 1);
  assert.equal(recorded.length, 0);

  // 2. Zero-duration trace clamps duration to >= 1ms so trace.record() never throws.
  epochMs += 50;
  const fast = manager.start('gate_select');
  assert.ok(fast);
  fast.stop();
  assert.equal(manager.pendingCount(), 2);

  // 3. Pre-init trace still in-flight when attach() runs records immediately on later stop().
  monoMs += 10;
  epochMs += 10;
  const spanning = manager.start('sse_first_event');
  assert.ok(spanning);
  spanning.putAttribute('surface', 'staff');

  // Attach flushes the two completed pre-init traces in order.
  manager.attach(fakePerf, fakeTraceFn);
  assert.equal(manager.pendingCount(), 0);
  assert.equal(recorded.length, 2);
  assert.deepEqual(recorded[0], {
    name: 'session_load',
    startTime: 1_760_000_000_000,
    duration: 42,
    options: {
      attributes: {
        trigger: 'initial',
        surface: 'pwa',
        state: 'authenticated',
        result: 'success',
        extra_5: 'kept',
      },
      metrics: { row_count: 12 },
    },
  });
  assert.deepEqual(recorded[1], {
    name: 'gate_select',
    startTime: 1_760_000_000_050,
    duration: 1,
    options: undefined,
  });

  // Stopping the spanning pre-init trace after attach records immediately via trace.record().
  monoMs += 125;
  spanning.putAttribute('result', 'success');
  spanning.stop();
  assert.equal(recorded.length, 3);
  assert.deepEqual(recorded[2], {
    name: 'sse_first_event',
    startTime: 1_760_000_000_060,
    duration: 125,
    options: { attributes: { surface: 'staff', result: 'success' } },
  });

  // 4. Post-init trace uses live native start()/stop() instead of record().
  const live = manager.start('relay_control');
  assert.ok(live);
  live.putAttribute('action', 'Hold Open');
  live.putMetric('hold_minutes', 30.7);
  live.stop();
  live.stop();
  assert.equal(recorded.length, 3);
  assert.equal(liveTraces.length, 1);
  assert.deepEqual(liveTraces[0], {
    name: 'relay_control',
    started: true,
    stopped: 1,
    attributes: { action: 'hold_open' },
    metrics: { hold_minutes: 30 },
  });

  // 5. Disabled manager returns null without touching SDK.
  enabled = false;
  assert.equal(manager.start('screen_refresh'), null);
});

test('createWebTraceManager drops buffered/in-flight traces on opt-out, unavailability, and buffer overflow', () => {
  const recorded: string[] = [];
  const fakePerf = {} as FirebasePerformance;
  const fakeTraceFn = (_perf: FirebasePerformance, name: string): PerformanceTrace => ({
    start() {},
    stop() {},
    record() {
      recorded.push(name);
    },
    putAttribute() {},
    putMetric() {},
    incrementMetric() {},
    getMetric() {
      return 0;
    },
    getAttribute() {
      return undefined;
    },
    removeAttribute() {},
    getAttributes() {
      return {};
    },
  });

  let monoMs = 10;
  const manager = createWebTraceManager({
    isEnabled: () => true,
    now: () => {
      monoMs += 5;
      return monoMs;
    },
    epochNow: () => 1_760_000_000_000,
    maxBuffered: 2,
  });

  // Buffer overflow keeps the newest maxBuffered entries.
  manager.start('trace_one')?.stop();
  manager.start('trace_two')?.stop();
  manager.start('trace_three')?.stop();
  assert.equal(manager.pendingCount(), 2);

  // An in-flight trace started before clearPending() is dropped even if stopped afterwards.
  const inFlight = manager.start('trace_inflight');
  manager.clearPending();
  assert.equal(manager.pendingCount(), 0);
  inFlight?.stop();
  assert.equal(manager.pendingCount(), 0);

  // markUnavailable() clears pending and suppresses new traces until resetUnavailable().
  manager.start('trace_four')?.stop();
  assert.equal(manager.pendingCount(), 1);
  manager.markUnavailable();
  assert.equal(manager.pendingCount(), 0);
  assert.equal(manager.start('trace_five'), null);

  manager.resetUnavailable();
  manager.start('trace_six')?.stop();
  manager.attach(fakePerf, fakeTraceFn);
  assert.deepEqual(recorded, ['trace_six']);
});

function sampleCameraSettings(
  channels: CameraChannel[],
  mode: 'video' | 'snapshots' = 'video',
): CameraSettings {
  return {
    enabled: true,
    serial: 'NVR-1',
    username: 'admin',
    channels,
    clockOffset: 0,
    mode,
    frames: 3,
    framesAfter: 0,
    clipTries: 2,
    events: 'access',
    backfillHours: 24,
    savedBy: 'admin',
    savedAt: '2026-12-01T00:00:00Z',
  };
}

function sampleSnapshotMinute(files: string[]): SnapshotMinute {
  return {
    status: 'done',
    files,
    error: null,
    attempts: 1,
    videoAttempts: 1,
    at: '2026-12-01T00:00:00Z',
    shifts: {},
    short: {},
  };
}

test('channelsForRelays filters channels by relay mapping and handles denied/unmapped fallbacks', () => {
  const mapped: CameraChannel[] = [
    { channel: 1, name: 'Main Gate', relays: [0] },
    { channel: 2, name: 'Side Gate', relays: [1] },
  ];
  assert.deepEqual(
    channelsForRelays(mapped, new Set([0])).map((c) => c.channel),
    [1],
  );
  assert.deepEqual(
    channelsForRelays(mapped, new Set([1])).map((c) => c.channel),
    [2],
  );
  assert.deepEqual(
    channelsForRelays(mapped, new Set([2])).map((c) => c.channel),
    [],
  );
  assert.deepEqual(
    channelsForRelays(mapped, new Set([0, 1])).map((c) => c.channel),
    [1, 2],
  );
  assert.deepEqual(
    channelsForRelays(mapped, new Set()).map((c) => c.channel),
    [1, 2],
  );

  // Denied event (null) matches relay 0 camera + unmapped cameras, excluding relay 1-only camera.
  const withUnmapped: CameraChannel[] = [...mapped, { channel: 3, name: 'Overview' }];
  assert.deepEqual(
    channelsForRelays(withUnmapped, new Set([null])).map((c) => c.channel),
    [1, 3],
  );

  // Denied event falls back to the lowest mapped relay when relay 0 has no camera mapped (e.g. Relay 1 = Entry, Relay 2 = Exit).
  const noRelayZero: CameraChannel[] = [
    { channel: 2, name: 'Side Gate', relays: [1] },
    { channel: 4, name: 'Back Gate', relays: [2] },
  ];
  assert.deepEqual(
    channelsForRelays(noRelayZero, new Set([null])).map((c) => c.channel),
    [2],
  );

  // Unmapped cameras (no relays on any channel) return all channels.
  const allUnmapped: CameraChannel[] = [
    { channel: 1, name: 'Cam 1' },
    { channel: 2, name: 'Cam 2' },
  ];
  assert.deepEqual(
    channelsForRelays(allUnmapped, new Set([2])).map((c) => c.channel),
    [1, 2],
  );
});

test('transactionRelays prefers numeric relays array and falls back to explicit Relay/Tracker labels', () => {
  assert.deepEqual([...transactionRelays({ relays: [0], relay: 'Entry' })], [0]);
  assert.deepEqual([...transactionRelays({ relays: [1, 2], relay: 'Custom' })], [1, 2]);
  assert.deepEqual([...transactionRelays({ relays: [], relay: '' })], [null]);

  // Fallback when relays array is absent.
  assert.deepEqual([...transactionRelays({ relay: 'Relay 0' })], [0]);
  assert.deepEqual([...transactionRelays({ relay: 'Relay 1 & 2' })], [1, 2]);
  assert.deepEqual([...transactionRelays({ relay: 'Tracker 3' })], [3]);
  assert.deepEqual([...transactionRelays({ relay: 'Entry' })], []);
  assert.deepEqual([...transactionRelays({ relay: 'Gate 2' })], []);
  assert.deepEqual([...transactionRelays(null)], []);
});

test('channelsForTransaction and snapFiles only return files for cameras mapped to the transaction relay', () => {
  const settings = sampleCameraSettings([
    { channel: 1, name: 'Main', relays: [0] },
    { channel: 2, name: 'Side', relays: [1] },
  ]);
  const snapshot = sampleSnapshotMinute(['ch1.mp4', 'ch1.jpg', 'ch2.mp4', 'ch2.jpg']);

  // Relay 0 tx -> only ch1.mp4 (no ch2.mp4 ?/empty card).
  assert.deepEqual(
    channelsForTransaction(settings, { relays: [0], relay: 'Relay 0' }).map((c) => c.channel),
    [1],
  );
  assert.deepEqual(
    snapFiles(settings, sampleSnapshotMinute(['ch1.mp4', 'ch1.jpg']), {
      relays: [0],
      relay: 'Relay 0',
    }),
    ['ch1.mp4'],
  );
  assert.deepEqual(snapFiles(settings, snapshot, { relays: [0], relay: 'Relay 0' }), ['ch1.mp4']);

  // Relay 1 tx -> only ch2.mp4 even if ch1.mp4 also exists in the same minute.
  assert.deepEqual(
    channelsForTransaction(settings, { relays: [1], relay: 'Relay 1' }).map((c) => c.channel),
    [2],
  );
  assert.deepEqual(snapFiles(settings, snapshot, { relays: [1], relay: 'Relay 1' }), ['ch2.mp4']);

  // Relay 2 tx -> [] (no camera attached).
  assert.deepEqual(channelsForTransaction(settings, { relays: [2], relay: 'Relay 2' }), []);
  assert.deepEqual(snapFiles(settings, snapshot, { relays: [2], relay: 'Relay 2' }), []);

  // Denied event (relays: []) -> Relay 0 camera + unmapped camera, excludes Relay 1-only camera.
  const mixedSettings = sampleCameraSettings([
    { channel: 1, name: 'Main', relays: [0] },
    { channel: 2, name: 'Side', relays: [1] },
    { channel: 3, name: 'Overview' },
  ]);
  assert.deepEqual(
    channelsForTransaction(mixedSettings, { relays: [], relay: '' }).map((c) => c.channel),
    [1, 3],
  );
  assert.deepEqual(
    snapFiles(mixedSettings, sampleSnapshotMinute(['ch1.mp4', 'ch1.jpg', 'ch2.mp4', 'ch2.jpg']), {
      relays: [],
      relay: '',
    }),
    ['ch1.mp4', 'ch3.mp4'],
  );

  // Unmapped cameras (no relays on any channel) -> returns all channels.
  const unmappedSettings = sampleCameraSettings([
    { channel: 1, name: 'Cam 1' },
    { channel: 2, name: 'Cam 2' },
  ]);
  assert.deepEqual(
    channelsForTransaction(unmappedSettings, { relays: [2], relay: 'Relay 2' }).map(
      (c) => c.channel,
    ),
    [1, 2],
  );
  assert.deepEqual(snapFiles(unmappedSettings, snapshot, { relays: [2], relay: 'Relay 2' }), [
    'ch1.mp4',
    'ch2.mp4',
  ]);

  // Null settings returns [] for channelsForTransaction and still returns saved files if no settings.
  assert.deepEqual(channelsForTransaction(null, { relays: [0], relay: 'Relay 0' }), []);
  assert.deepEqual(
    channelsForTransaction(settings, null).map((c) => c.channel),
    [1, 2],
  );
});

test('resolveAlertPrefs defaults adminAudit off and inherits notifyAlerts for the other 5 categories', () => {
  assert.deepEqual(resolveAlertPrefs(undefined, true), {
    gateFailures: { email: true, push: true },
    suspiciousReports: { email: true, push: true },
    residentRequests: { email: true, push: true },
    residentChanges: { email: true, push: true },
    repeatedDenied: { email: true, push: true },
    adminAudit: { email: false, push: false },
  });

  assert.deepEqual(resolveAlertPrefs(null, false), {
    gateFailures: { email: false, push: false },
    suspiciousReports: { email: false, push: false },
    residentRequests: { email: false, push: false },
    residentChanges: { email: false, push: false },
    repeatedDenied: { email: false, push: false },
    adminAudit: { email: false, push: false },
  });

  assert.deepEqual(
    resolveAlertPrefs(
      {
        gateFailures: { email: false, push: true },
        adminAudit: { email: true },
        repeatedDenied: { push: false },
      },
      true,
    ),
    {
      gateFailures: { email: false, push: true },
      suspiciousReports: { email: true, push: true },
      residentRequests: { email: true, push: true },
      residentChanges: { email: true, push: true },
      repeatedDenied: { email: true, push: false },
      adminAudit: { email: true, push: false },
    },
  );
});

test('connection type options and capability helpers default to DKS Cellular behaviour', () => {
  assert.deepEqual(
    [...SOAP_CONN_TYPES],
    ['dks_cellular', 'dks_data_ip', 'dks_voip', 'im_server_modem'],
  );
  assert.deepEqual([...DIRECT_CONN_TYPES], ['network_tcp', 'rs232', 'serial_bridge']);
  assert.deepEqual([...CLIENT_CONN_TYPES], ['local_serial']);
  assert.deepEqual(
    [...CONN_TYPES],
    [...SOAP_CONN_TYPES, ...DIRECT_CONN_TYPES, ...CLIENT_CONN_TYPES],
  );
  assert.equal(DEFAULT_CONN_TYPE, 'dks_cellular');
  assert.equal(CONN_TYPE_LABELS.dks_voip, 'DKS VoIP Voice + Data');
  assert.equal(CONN_TYPE_LABELS.im_server_modem, 'IM Server Modem');
  for (const type of CONN_TYPES) assert.ok(CONN_TYPE_HELP[type]);

  assert.equal(liveRelaysSupported(undefined), false);
  assert.equal(liveRelaysSupported(null), false);
  assert.equal(liveRelaysSupported({}), false);
  assert.equal(
    liveRelaysSupported({
      capabilities: normalizeGateCapabilities({
        liveRelays: true,
        fullImageSync: false,
        incrementalTransactions: false,
      }),
    }),
    true,
  );
  assert.equal(
    liveRelaysSupported({
      capabilities: normalizeGateCapabilities({
        liveRelays: false,
        fullImageSync: false,
        incrementalTransactions: true,
      }),
    }),
    false,
  );

  assert.equal(fullImageSync(undefined), false);
  assert.equal(fullImageSync({}), false);
  assert.equal(
    fullImageSync({
      capabilities: normalizeGateCapabilities({
        liveRelays: true,
        fullImageSync: true,
        incrementalTransactions: false,
      }),
    }),
    true,
  );
});

test('parsePortalStatus keeps liveRelaysSupported only when it is a boolean', () => {
  assert.equal(
    parsePortalStatus({ available: true, liveRelaysSupported: false })?.liveRelaysSupported,
    false,
  );
  assert.equal(
    parsePortalStatus({ available: true, liveRelaysSupported: true })?.liveRelaysSupported,
    true,
  );
  assert.ok(
    !(
      'liveRelaysSupported' in
      (parsePortalStatus({ available: true, liveRelaysSupported: 'no' }) ?? {})
    ),
  );
  assert.ok(!('liveRelaysSupported' in (parsePortalStatus({ available: true }) ?? {})));
});

test('direct connection types: metadata and isDirectConnType', () => {
  assert.equal(CONN_TYPE_LABELS.network_tcp, 'Network (TCP)');
  assert.equal(CONN_TYPE_LABELS.rs232, 'RS-232 Direct');
  assert.equal(CONN_TYPE_LABELS.serial_bridge, 'Serial Bridge');
  for (const type of DIRECT_CONN_TYPES) assert.equal(isDirectConnType(type), true);
  for (const type of SOAP_CONN_TYPES) assert.equal(isDirectConnType(type), false);
  assert.equal(isDirectConnType(undefined), false);
  assert.equal(isDirectConnType(null), false);
  assert.equal(
    liveRelaysSupported({ capabilities: normalizeGateCapabilities({ liveRelays: false }) }),
    false,
  );
  assert.equal(
    liveRelaysSupported({ capabilities: normalizeGateCapabilities({ liveRelays: true }) }),
    true,
  );
  assert.equal(
    fullImageSync({ capabilities: normalizeGateCapabilities({ fullImageSync: false }) }),
    false,
  );
  assert.equal(
    fullImageSync({ capabilities: normalizeGateCapabilities({ fullImageSync: true }) }),
    true,
  );
});

test('connTypeOptions consumes server-published allowedConnTypes, transports, and current type', () => {
  assert.deepEqual(connTypeOptions(undefined, null, true, CONN_TYPES), [
    ...SOAP_CONN_TYPES,
    ...CLIENT_CONN_TYPES,
  ]);
  assert.deepEqual(
    connTypeOptions(
      { networkEnabled: true, allowedPorts: [1040], serialEnabled: false, cloudWebEnabled: false },
      null,
      true,
      CONN_TYPES,
    ),
    [...SOAP_CONN_TYPES, 'network_tcp', ...CLIENT_CONN_TYPES],
  );
  assert.deepEqual(
    connTypeOptions(
      { networkEnabled: false, allowedPorts: [], serialEnabled: true, cloudWebEnabled: false },
      null,
      true,
      CONN_TYPES,
    ),
    [...SOAP_CONN_TYPES, 'rs232', ...CLIENT_CONN_TYPES],
  );
  assert.deepEqual(
    connTypeOptions(
      {
        networkEnabled: false,
        allowedPorts: [],
        serialEnabled: false,
        bridgeEnabled: true,
        cloudWebEnabled: false,
      },
      null,
      true,
      CONN_TYPES,
    ),
    [...SOAP_CONN_TYPES, 'serial_bridge', ...CLIENT_CONN_TYPES],
  );
  assert.deepEqual(
    connTypeOptions(
      {
        networkEnabled: true,
        allowedPorts: [],
        serialEnabled: true,
        bridgeEnabled: true,
        cloudWebEnabled: false,
      },
      null,
      true,
      CONN_TYPES,
    ),
    [...CONN_TYPES],
  );
  assert.deepEqual(
    connTypeOptions(
      {
        networkEnabled: false,
        allowedPorts: [],
        serialEnabled: false,
        bridgeEnabled: false,
        cloudWebEnabled: false,
      },
      'serial_bridge',
      true,
      CONN_TYPES,
    ),
    [...SOAP_CONN_TYPES, 'serial_bridge', ...CLIENT_CONN_TYPES],
  );
  assert.deepEqual(
    connTypeOptions(
      { networkEnabled: false, allowedPorts: [], serialEnabled: false, cloudWebEnabled: false },
      'rs232',
      true,
      CONN_TYPES,
    ),
    [...SOAP_CONN_TYPES, 'rs232', ...CLIENT_CONN_TYPES],
  );
  assert.deepEqual(connTypeOptions(null, 'dks_voip', true, CONN_TYPES), [
    ...SOAP_CONN_TYPES,
    ...CLIENT_CONN_TYPES,
  ]);
  assert.deepEqual(
    connTypeOptions(
      { networkEnabled: true, allowedPorts: [1500], serialEnabled: false, cloudWebEnabled: false },
      null,
      true,
      ['dks_cellular', 'network_tcp'],
    ),
    ['dks_cellular', 'network_tcp'],
  );
  assert.deepEqual(
    connTypeOptions(
      { networkEnabled: true, allowedPorts: [1500], serialEnabled: true, cloudWebEnabled: false },
      null,
      true,
    ),
    [],
  );
});

test('1812 helpers: defaultNetPortFor and isSeries1812', () => {
  assert.equal(defaultNetPortFor(undefined), DEFAULT_NET_PORT);
  assert.equal(defaultNetPortFor('series30'), 1040);
  assert.equal(defaultNetPortFor('series1812'), DEFAULT_NET_PORT_1812);
  assert.equal(defaultNetPortFor('series1812'), 1500);
  assert.match(FULL_IMAGE_SYNC_1812_NOTE, /6 KB/);

  assert.equal(isSeries1812('series1812'), true);
  assert.equal(isSeries1812('series30'), false);
  assert.equal(isSeries1812({ systemFamily: 'series1812' }), true);
  assert.equal(
    isSeries1812({ capabilities: normalizeGateCapabilities({ systemFamily: 'series1812' }) }),
    true,
  );
  assert.equal(isSeries1812({ systemFamily: 'series30' }), false);
  assert.equal(isSeries1812(undefined), false);
});

test('isEmptySlot and residentFinder support unnamed 1812 transmitter/other devices', () => {
  const txRow = sampleResident({
    directoryCode: 'dev-51',
    name: '',
    type: 'Device',
    areaCode: '',
    phone: '',
    entryCode: '',
    cards: [],
    devType: 'transmitter',
    deviceNumber: '00421',
  });
  const otherRow = sampleResident({
    directoryCode: 'dev-52',
    name: '',
    type: 'Device',
    areaCode: '',
    phone: '',
    entryCode: '',
    cards: [],
    devType: 'other',
    deviceNumber: '8888',
  });
  assert.equal(isEmptySlot(txRow), false);
  assert.equal(isEmptySlot(otherRow), false);

  const find = residentFinder([txRow, otherRow]);
  assert.equal(
    find(
      sampleTx({
        ts: 1,
        minute: '20261201-0900',
        date: '2026-12-01',
        time: '9:00 AM',
        eventType: 'Card',
        access: 'Admit',
        raw: '01',
        lookup: 'card',
        number: '421',
      }),
    )?.directoryCode,
    'dev-51',
  );
  assert.equal(
    find(
      sampleTx({
        ts: 2,
        minute: '20261201-0901',
        date: '2026-12-01',
        time: '9:01 AM',
        eventType: 'Card',
        access: 'Admit',
        raw: '02',
        lookup: 'card',
        number: '8888',
      }),
    )?.directoryCode,
    'dev-52',
  );
});

test("addGatePayload sends only the chosen connection type's link fields", () => {
  const form = {
    ...EMPTY_GATE_LINK_FORM,
    phoneNumber: '',
    masterCode: '1234',
    dksUser: ' user ',
    dksPassword: 'secret',
    netHost: ' 192.0.2.10 ',
    netPort: '1041',
    serialDevice: ' /dev/ttyUSB0 ',
    bridgeDevice: ' 0123456789abcdef ',
  };
  const cfg = { siteName: 'Front' };
  assert.deepEqual(addGatePayload(form, 'network_tcp', cfg, 'series30'), {
    masterCode: '1234',
    connType: 'network_tcp',
    systemFamily: 'series30',
    netHost: '192.0.2.10',
    netPort: 1041,
    gateConfig: cfg,
  });
  assert.deepEqual(addGatePayload({ ...form, netPort: '' }, 'network_tcp', cfg, 'series30'), {
    masterCode: '1234',
    connType: 'network_tcp',
    systemFamily: 'series30',
    netHost: '192.0.2.10',
    gateConfig: cfg,
  });
  assert.deepEqual(addGatePayload({ ...form, serialBaud: '9600' }, 'rs232', cfg, 'series30'), {
    masterCode: '1234',
    connType: 'rs232',
    systemFamily: 'series30',
    serialDevice: '/dev/ttyUSB0',
    serialBaud: 9600,
    gateConfig: cfg,
  });
  assert.deepEqual(addGatePayload(form, 'rs232', cfg, 'series30').serialBaud, 19200);
  assert.deepEqual(addGatePayload(form, 'serial_bridge', cfg, 'series30'), {
    masterCode: '1234',
    connType: 'serial_bridge',
    systemFamily: 'series30',
    bridgeDevice: '0123456789abcdef',
    gateConfig: cfg,
  });
  assert.deepEqual(
    addGatePayload(
      { ...form, bridgeClaimCode: ' ABCD-1234 ', bridgeName: ' Main Gate ' },
      'serial_bridge',
      cfg,
      'series30',
    ),
    {
      masterCode: '1234',
      connType: 'serial_bridge',
      systemFamily: 'series30',
      bridgeDevice: '0123456789abcdef',
      bridgeClaimCode: 'ABCD-1234',
      bridgeName: 'Main Gate',
      gateConfig: cfg,
    },
  );
  assert.deepEqual(
    addGatePayload({ ...form, phoneNumber: ' 5550100 ' }, 'dks_cellular', cfg, 'series30'),
    {
      phoneNumber: '5550100',
      masterCode: '1234',
      connType: 'dks_cellular',
      systemFamily: 'series30',
      dksUser: 'user',
      dksPassword: 'secret',
      gateConfig: cfg,
    },
  );
  assert.equal(
    addGatePayload({ ...form, dksPhone: ' 5550199 ' }, 'dks_data_ip', cfg, 'series30').dksPhone,
    '5550199',
  );
  assert.equal(addGatePayload(form, 'network_tcp', cfg, 'series1812').systemFamily, 'series1812');
});

test('addGatePayload places board profile fields at top level, gates memPlus, and forces antiPassBack N when unsupported', () => {
  const form = {
    ...EMPTY_GATE_LINK_FORM,
    phoneNumber: '',
    masterCode: '1234',
    dksUser: 'user',
    dksPassword: 'secret',
  };
  const cfg = { siteName: 'North', areaCodes: '10 Area Codes', antiPassBack: 'Y' };
  const payload4e = addGatePayload(form, 'im_server_modem', cfg, 'series4e', {
    boardModel: '1803PC',
    boardRevision: 'C',
    memPlus: 'Y',
    supportsMemPlus: true,
    supportsApb: false,
  });
  assert.equal(payload4e.boardModel, '1803PC');
  assert.equal(payload4e.boardRevision, 'C');
  assert.equal(payload4e.memPlus, 'Y');
  assert.deepEqual(payload4e.gateConfig, {
    siteName: 'North',
    areaCodes: '10 Area Codes',
    antiPassBack: 'N',
  });

  const payload30 = addGatePayload(form, 'dks_cellular', cfg, 'series30', {
    boardModel: '1834',
    boardRevision: null,
    memPlus: 'Y',
    supportsMemPlus: false,
    supportsApb: true,
  });
  assert.equal(payload30.boardModel, '1834');
  assert.equal('boardRevision' in payload30, false);
  assert.equal('memPlus' in payload30, false);
  assert.deepEqual(payload30.gateConfig, cfg);

  const payloadNoModel = addGatePayload(form, 'dks_cellular', cfg, 'series30', {
    boardModel: null,
    boardRevision: 'D',
    supportsMemPlus: false,
  });
  assert.equal('boardModel' in payloadNoModel, false);
  assert.equal('boardRevision' in payloadNoModel, false);

  const payload1812 = addGatePayload(form, 'network_tcp', { siteName: '1812 Gate' }, 'series1812', {
    supportsApb: false,
  });
  assert.deepEqual(payload1812.gateConfig, { siteName: '1812 Gate' });
});

test('loginFormRequest sends only edited link fields when connType is unchanged, and target companions when switching', () => {
  const form = {
    ...EMPTY_GATE_LINK_FORM,
    masterCode: '',
    dksUser: 'user',
    netHost: 'gate.local',
    serialDevice: 'COM3',
    bridgeDevice: 'fedcba9876543210',
  };
  assert.deepEqual(
    loginFormRequest(form, { dksUser: 'user', dksPhone: '' }, 'dks_cellular', undefined),
    { dksUser: 'user', dksPhone: '' },
  );
  assert.deepEqual(
    loginFormRequest(
      { ...form, masterCode: '4321' },
      { masterCode: '4321' },
      'network_tcp',
      'dks_cellular',
    ),
    { masterCode: '4321', connType: 'network_tcp', netHost: 'gate.local', netPort: 1040 },
  );
  assert.deepEqual(loginFormRequest(form, {}, 'rs232', 'rs232'), {});
  assert.deepEqual(loginFormRequest(form, {}, 'serial_bridge', 'dks_cellular'), {
    connType: 'serial_bridge',
    bridgeDevice: 'fedcba9876543210',
  });
  assert.deepEqual(
    loginFormRequest({ ...form, netPort: 'abc' }, { netPort: 'abc' }, 'network_tcp', 'network_tcp'),
    { netPort: 'abc' },
  );
  assert.deepEqual(
    loginFormRequest(form, {}, 'rs232', 'rs232', {
      boardModel: '1803PC',
      boardRevision: null,
      memPlus: 'Y',
    }),
    {
      boardModel: '1803PC',
      boardRevision: null,
      memPlus: 'Y',
    },
  );
});

test('cmpCells defines a transitive total preorder across numeric, hex, scientific, blank, and text values', () => {
  const samples = ['', ' ', '-5', '0', '01', '1', '2', '10', '2a', '0x10', '1e2', 'a', 'b'];
  for (const a of samples) {
    assert.equal(cmpCells(a, a), 0, `reflexivity failed for ${JSON.stringify(a)}`);
    for (const b of samples) {
      const ab = Math.sign(cmpCells(a, b));
      const ba = Math.sign(cmpCells(b, a));
      assert.equal(
        ab === 0 ? ba === 0 : ab === -ba,
        true,
        `antisymmetry failed for ${JSON.stringify(a)} vs ${JSON.stringify(b)}`,
      );
      for (const c of samples) {
        const bc = Math.sign(cmpCells(b, c));
        const ac = Math.sign(cmpCells(a, c));
        if (ab >= 0 && bc >= 0) {
          assert.ok(
            ac >= 0,
            `transitivity failed for ${JSON.stringify([a, b, c])}: ab=${ab}, bc=${bc}, ac=${ac}`,
          );
        }
      }
    }
  }
  assert.ok(cmpCells('2', '10') < 0);
  assert.ok(cmpCells('', '0') < 0);
  assert.equal(cmpCells('01', '1'), 0);
});

test('bridge formatters handle boardVariant, keySource, and Crockford claim codes', () => {
  assert.equal(formatBoardVariant('p4-eth'), 'ESP32-P4-POE-ETH');
  assert.equal(formatBoardVariant('p4-wifi6'), 'ESP32-P4-NANO-WIFI6-DB');
  assert.equal(formatBoardVariant('p4-nano'), 'ESP32-P4-NANO');
  assert.equal(formatBoardVariant('custom-board'), 'custom-board');
  assert.equal(formatBoardVariant(null), 'Unknown');
  assert.equal(formatBoardVariant(undefined), 'Unknown');
  assert.equal(formatBoardVariant('  '), 'Unknown');

  assert.equal(formatKeySource('ecdsa_efuse'), 'ECDSA eFuse');
  assert.equal(formatKeySource('nvs_sw'), 'Software NVS');
  assert.equal(formatKeySource('other_key'), 'other_key');
  assert.equal(formatKeySource(null), 'Unknown');
  assert.equal(formatKeySource(undefined), 'Unknown');

  assert.equal(formatClaimCode('abcd1234'), 'ABCD-1234');
  assert.equal(formatClaimCode('ab-cd 12-34'), 'ABCD-1234');
  assert.equal(formatClaimCode('abcd123456'), 'ABCD-1234');
  assert.equal(formatClaimCode('abcd'), 'ABCD');
  assert.equal(formatClaimCode('abcde'), 'ABCD-E');
  assert.equal(formatClaimCode(''), '');
});

test('detectUsbRadioKind identifies SH-L1A and Waveshare USB DTU transceivers', () => {
  assert.equal(detectUsbRadioKind({ ready: true, usbVid: '10c4', usbPid: 'ea60' }), 'sh-l1a');
  assert.equal(detectUsbRadioKind({ ready: true, usbVid: '1a86', usbPid: '55d3' }), 'waveshare');
  assert.equal(detectUsbRadioKind({ ready: false, usbVid: '10c4', usbPid: 'ea60' }), null);
  assert.equal(detectUsbRadioKind({ ready: true, usbVid: '0403', usbPid: '6001' }), null);
  assert.equal(detectUsbRadioKind({ ready: true, usbVid: '', usbPid: '' }), null);
  assert.equal(detectUsbRadioKind({ ready: true }), null);
  assert.equal(detectUsbRadioKind(null), null);
  assert.equal(detectUsbRadioKind(undefined), null);
});

test('sanitizeCsvCell and doorKingCsv neutralize CSV formula injection prefixes', () => {
  assert.equal(sanitizeCsvCell(' =CMD(1)'), "' =CMD(1)");
  assert.equal(sanitizeCsvCell('\n=SUM(A1)'), "'\n=SUM(A1)");
  assert.equal(sanitizeCsvCell('"=SUM(A1)'), '"=SUM(A1)');
  assert.equal(unsanitizeCsvCell(sanitizeCsvCell(' =CMD(1)')), ' =CMD(1)');
  assert.equal(unsanitizeCsvCell(sanitizeCsvCell('\n=SUM(A1)')), '\n=SUM(A1)');
  assert.equal(sanitizeCsvCell("'+Team"), "''+Team");
  assert.equal(unsanitizeCsvCell(sanitizeCsvCell("'+Team")), "'+Team");
  assert.equal(unsanitizeCsvCell("'O'Brien"), "'O'Brien");

  const csv = doorKingCsv('=ACCT', [
    sampleResident({ directoryCode: '101', name: '=SUM(A1)', note: '+cmd' }),
    sampleResident({ directoryCode: '102', name: '-1+1', note: '@foo' }),
    sampleResident({ directoryCode: '103', name: '\t=1', note: 'normal' }),
    sampleResident({
      directoryCode: '104',
      name: ' =CMD(1)',
      phone: '"=SUM(A1)',
      note: '\n=SUM(A1)',
    }),
    sampleResident({ directoryCode: '105', name: 'Plain', phone: '\n=SUM(A1)', note: '"=SUM(A1)' }),
  ]);
  const lines = csv.trim().split('\r\n');
  assert.ok(must(lines[1]).startsWith('"\'=ACCT","\'=SUM(A1)"'));
  assert.ok(must(lines[1]).endsWith('"\'+cmd"'));
  assert.ok(must(lines[2]).includes('"\'-1+1"'));
  assert.ok(must(lines[2]).endsWith('"\'@foo"'));
  assert.ok(must(lines[3]).includes('"\'\t=1"'));
  assert.ok(must(lines[3]).endsWith('"normal"'));
  assert.ok(must(lines[4]).includes('"\' =CMD(1)",N,214,\' =SUM(A1),104'));
  assert.ok(must(lines[4]).endsWith('"\'\n=SUM(A1)"'));
  assert.ok(must(lines[5]).includes('"Plain",N,214,\' =SUM(A1),105'));
  assert.ok(must(lines[5]).endsWith('"""=SUM(A1)"'));
});

test('applyDefaultVendorToImportRows tracks canonical padded codes as it iterates', () => {
  const result = applyDefaultVendorToImportRows(
    [
      { directoryCode: '42', vendor: false },
      { directoryCode: '042', vendor: undefined },
      { directoryCode: '99', vendor: undefined },
      { directoryCode: '99', vendor: undefined },
      { directoryCode: '10', vendor: undefined },
    ],
    ['010'],
    3,
  );
  assert.deepEqual(result, [
    { directoryCode: '42', vendor: false },
    { directoryCode: '042', vendor: undefined },
    { directoryCode: '99', vendor: true },
    { directoryCode: '99', vendor: undefined },
    { directoryCode: '10', vendor: undefined },
  ]);
});

test('Wave 2 capability helpers: normalizeCapabilities, serialBaudChoices, connTypeOptions, liveRelaysUnavailableNote', () => {
  assert.equal(SYSTEM_FAMILY_LABELS.series4e, 'Series 4E (1803PC/1815/1817/1818)');
  assert.equal(SYSTEM_FAMILY_BADGES.series4e, 'Series 4E');
  assert.equal(SYSTEM_FAMILY_LABELS.series30, 'Series 30');
  assert.equal(SYSTEM_FAMILY_LABELS.series1812, 'Series 1812');

  assert.deepEqual(serialBaudChoices(undefined), { bauds: [], defaultBaud: null });
  assert.deepEqual(serialBaudChoices(normalizeGateCapabilities({ serialBauds: [] })), {
    bauds: [],
    defaultBaud: null,
  });
  assert.deepEqual(serialBaudChoices(normalizeGateCapabilities({ serialBauds: [115200] })), {
    bauds: [],
    defaultBaud: null,
  });
  assert.deepEqual(serialBaudChoices(normalizeGateCapabilities({ serialBauds: [9600] })), {
    bauds: [9600],
    defaultBaud: 9600,
  });
  assert.deepEqual(serialBaudChoices(normalizeGateCapabilities({ serialBauds: [19200, 9600] })), {
    bauds: [19200, 9600],
    defaultBaud: 19200,
  });
  assert.equal(selectSerialBaud(19200, [9600], 9600), 9600);
  assert.equal(selectSerialBaud(19200, [], null), null);

  assert.deepEqual(
    connTypeOptions(
      {
        networkEnabled: true,
        allowedPorts: [1040],
        serialEnabled: true,
        bridgeEnabled: true,
        cloudWebEnabled: false,
      },
      null,
      true,
      ['im_server_modem', 'rs232', 'local_serial'],
    ),
    ['im_server_modem', 'rs232', 'local_serial'],
  );
  assert.deepEqual(
    connTypeOptions(
      { networkEnabled: true, allowedPorts: [1040], serialEnabled: true, cloudWebEnabled: false },
      'dks_cellular',
      true,
      ['rs232', 'local_serial'],
    ),
    ['dks_cellular', 'rs232', 'local_serial'],
  );

  // liveRelaysUnavailableNote reasons + resident-safe boardRevision output.
  assert.equal(
    liveRelaysUnavailableNote(
      'dks_cellular',
      'series30',
      normalizeGateCapabilities({ liveRelaysReason: 'boardRevision' }),
      'F',
    ),
    'Live relay control is unavailable for board revision F. Update the board revision under Gate connection in System Settings if the hardware was upgraded.',
  );
  assert.equal(
    liveRelaysUnavailableNote(
      'dks_cellular',
      'series30',
      normalizeGateCapabilities({ liveRelaysReason: 'boardRevision' }),
      null,
    ),
    'Live relay control is not available on this gate.',
  );
  assert.equal(
    liveRelaysUnavailableNote(
      'rs232',
      'series4e',
      normalizeGateCapabilities({ liveRelaysReason: 'family' }, 'series4e'),
    ),
    'Live relay control is not supported on Series 4E gates.',
  );
  assert.equal(
    liveRelaysUnavailableNote('rs232', 'series4e'),
    'Live relay control is not available for IM Server Modem connections.',
  );
  assert.equal(
    liveRelaysUnavailableNote(
      'im_server_modem',
      'series30',
      normalizeGateCapabilities({ liveRelaysReason: 'connection' }),
    ),
    'Live relay control is not available for IM Server Modem connections.',
  );
  assert.equal(
    liveRelaysUnavailableNote('local_serial', 'series30'),
    'Server-side live relays are not available for Local RS-232 gates. Plug in via Web Serial from a desktop browser to test relays on-site.',
  );
  assert.match(liveRelaysUnavailableNote('rs232', 'series1812'), /1812.*RS-232 Direct/);

  // residentBuzzUnavailableNote never leaks admin Web Serial or modem details.
  assert.equal(
    residentBuzzUnavailableNote(normalizeGateCapabilities({ liveRelaysReason: 'boardRevision' })),
    'Live relay control is not available on this gate.',
  );
  assert.equal(
    residentBuzzUnavailableNote(
      normalizeGateCapabilities({ liveRelaysReason: 'family', systemFamily: 'series4e' }),
    ),
    'Live relay control is not supported on Series 4E gates.',
  );
  assert.equal(
    residentBuzzUnavailableNote(
      normalizeGateCapabilities({ liveRelaysReason: 'connection', systemFamily: 'series30' }),
    ),
    "Remote Buzz Me In is not available for this gate's connection type.",
  );
  assert.equal(
    residentBuzzUnavailableNote(
      normalizeGateCapabilities({ liveRelaysReason: 'connection', systemFamily: 'series1812' }),
    ),
    "Remote Buzz Me In is not available for this gate's connection type.",
  );
  assert.equal(
    residentBuzzUnavailableNote(undefined),
    "Remote Buzz Me In is not available for this gate's connection type.",
  );
  assert.equal(
    residentBuzzUnavailableNote(normalizeGateCapabilities({})),
    "Remote Buzz Me In is not available for this gate's connection type.",
  );
});

test('Wave 2 relay, settings, and page helpers: trackerToggleBody, trackerRelays, openableRelaysOf, filterSettingsByCapabilities, pageShown', () => {
  const toggled1 = trackerToggleBody('tracker1', true);
  assert.deepEqual(toggled1, { tracker1: true });
  const toggled2 = trackerToggleBody('tracker2', false);
  assert.deepEqual(toggled2, { tracker2: false });
  const toggledOff = trackerToggleBody('tracker1', false);
  assert.deepEqual(toggledOff, { tracker1: false });

  assert.deepEqual(trackerRelays({ enabled: true, tracker1: false, tracker2: true }), []);
  assert.deepEqual(
    trackerRelays(
      { enabled: true, tracker1: false, tracker2: true },
      normalizeGateCapabilities({ supportsRelay0: false, maxRelays: 19 }),
    ),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  assert.deepEqual(
    trackerRelays(
      { enabled: true, tracker1: false, tracker2: true },
      normalizeGateCapabilities({ supportsRelay0: true, maxRelays: 4 }),
    ),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    trackerRelays(
      { enabled: true, tracker1: true, tracker2: false },
      normalizeGateCapabilities({ supportsRelay0: false, maxRelays: 3 }),
    ),
    [1, 2],
  );

  const row = (key: string, requires?: GateSettingRow['requires']): GateSettingRow => ({
    key,
    group: 'General',
    name: key,
    kind: 'number',
    offset: 0,
    size: 1,
    value: '0',
    gate: '0',
    editable: true,
    secret: false,
    note: null,
    maxLength: 1,
    requires,
  });
  const rows = [
    row('always'),
    row('relay0', 'supportsRelay0'),
    row('memPlus', 'supportsMemPlus'),
    row('apb', 'supportsApb'),
  ];
  assert.deepEqual(
    filterSettingsByCapabilities(rows, undefined).map((r) => r.key),
    ['always'],
  );
  assert.deepEqual(
    filterSettingsByCapabilities(
      rows,
      normalizeGateCapabilities({
        supportsRelay0: false,
        supportsMemPlus: true,
        supportsApb: true,
      }),
    ).map((r) => r.key),
    ['always', 'memPlus', 'apb'],
  );

  assert.equal(pageShown('security', true, undefined), false);
  assert.equal(pageShown('security', true, normalizeGateCapabilities({})), false);
  assert.equal(
    pageShown('security', true, normalizeGateCapabilities({ supportsSecurityLevels: false })),
    false,
  );
  assert.equal(
    pageShown('security', true, normalizeGateCapabilities({ supportsSecurityLevels: true })),
    true,
  );
});

test('validateRelayEntryCodeRanges matches server checkEntryCodeRanges rules and ignores untouched/hidden peers', () => {
  // Paired blank and paired valid non-overlapping ranges pass.
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      {
        relay0EntryCodeRangeFrom: '',
        relay0EntryCodeRangeTo: '',
        relay1EntryCodeRangeFrom: '1000',
        relay1EntryCodeRangeTo: '1999',
        relay2EntryCodeRangeFrom: '2000',
        relay2EntryCodeRangeTo: '2999',
      },
      [0, 1, 2],
    ),
    {},
  );

  // Unpaired (one blank) and invalid digits (not 4 digits) error on both From and To.
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      { relay1EntryCodeRangeFrom: '1000', relay1EntryCodeRangeTo: '' },
      [1],
    ),
    {
      relay1EntryCodeRangeFrom: 'Relay 1 entry code range: set both from and to, or clear both',
      relay1EntryCodeRangeTo: 'Relay 1 entry code range: set both from and to, or clear both',
    },
  );
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      { relay2EntryCodeRangeFrom: '123', relay2EntryCodeRangeTo: '1234' },
      [2],
    ),
    {
      relay2EntryCodeRangeFrom: 'Relay 2 entry code range: set both from and to, or clear both',
      relay2EntryCodeRangeTo: 'Relay 2 entry code range: set both from and to, or clear both',
    },
  );
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      { relay0EntryCodeRangeFrom: '12ab', relay0EntryCodeRangeTo: '1234' },
      [0],
    ),
    {
      relay0EntryCodeRangeFrom: 'Relay 0 entry code range: set both from and to, or clear both',
      relay0EntryCodeRangeTo: 'Relay 0 entry code range: set both from and to, or clear both',
    },
  );

  // from > to error.
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      { relay1EntryCodeRangeFrom: '5000', relay1EntryCodeRangeTo: '4999' },
      [1],
    ),
    {
      relay1EntryCodeRangeFrom: 'Relay 1 entry code range: from (5000) is after to (4999)',
      relay1EntryCodeRangeTo: 'Relay 1 entry code range: from (5000) is after to (4999)',
    },
  );

  // Overlap is inclusive on endpoints.
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      {
        relay0EntryCodeRangeFrom: '1000',
        relay0EntryCodeRangeTo: '2000',
        relay1EntryCodeRangeFrom: '2000',
        relay1EntryCodeRangeTo: '2500',
      },
      [1],
    ),
    {
      relay1EntryCodeRangeFrom:
        "Relay 1 entry code range 2000-2500 overlaps relay 0's range 1000-2000",
      relay1EntryCodeRangeTo:
        "Relay 1 entry code range 2000-2500 overlaps relay 0's range 1000-2000",
    },
  );

  // Untouched malformed peer is ignored (both not reported and not used for overlap checks).
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      {
        relay0EntryCodeRangeFrom: '9000',
        relay0EntryCodeRangeTo: '1000', // malformed legacy peer
        relay1EntryCodeRangeFrom: '1000',
        relay1EntryCodeRangeTo: '2000',
        relay2EntryCodeRangeFrom: '1500',
        relay2EntryCodeRangeTo: '', // half-set legacy peer
      },
      [1],
    ),
    {},
  );

  // Hidden relay (excluded from visibleRelays) is not reported when invalid/out-of-order.
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      {
        relay0EntryCodeRangeFrom: '9000',
        relay0EntryCodeRangeTo: '1000',
      },
      [0],
      new Set([1, 2]),
    ),
    {},
  );

  // Visible relay overlapping a valid hidden peer relay IS reported; hidden relay itself is not.
  assert.deepEqual(
    validateRelayEntryCodeRanges(
      {
        relay0EntryCodeRangeFrom: '1000',
        relay0EntryCodeRangeTo: '2000',
        relay1EntryCodeRangeFrom: '1000',
        relay1EntryCodeRangeTo: '2000',
      },
      [0, 1],
      new Set([1, 2]),
    ),
    {
      relay1EntryCodeRangeFrom:
        "Relay 1 entry code range 1000-2000 overlaps relay 0's range 1000-2000",
      relay1EntryCodeRangeTo:
        "Relay 1 entry code range 1000-2000 overlaps relay 0's range 1000-2000",
    },
  );
});

test('validateCardNumber enforces 00000-65405 and normalizes valid inputs to 5 digits', () => {
  assert.deepEqual(validateCardNumber('0'), { ok: true, value: '00000', number: 0 });
  assert.deepEqual(validateCardNumber('0000'), { ok: true, value: '00000', number: 0 });
  assert.deepEqual(validateCardNumber('00000'), { ok: true, value: '00000', number: 0 });
  assert.deepEqual(validateCardNumber('42'), { ok: true, value: '00042', number: 42 });
  assert.deepEqual(validateCardNumber('65405'), { ok: true, value: '65405', number: 65405 });

  assert.deepEqual(validateCardNumber('65406'), { ok: false, error: CARD_RANGE_ERROR });
  assert.deepEqual(validateCardNumber('-1'), { ok: false, error: CARD_RANGE_ERROR });
  assert.deepEqual(validateCardNumber('abc'), { ok: false, error: CARD_RANGE_ERROR });
  assert.deepEqual(validateCardNumber(''), { ok: false, error: CARD_RANGE_ERROR });
});

test('doorKingCsv preserves card 0 as 00000 and DEFAULT_DEVICE_ASSOCIATION spans 00000-65405', () => {
  const csv = doorKingCsv('Oakridge', [
    sampleResident({
      directoryCode: '101',
      name: 'Zero Card',
      hidden: false,
      cards: ['', '   ', '0', '42'],
    }),
    sampleResident({
      directoryCode: '102',
      name: 'Blank And Out Of Range',
      hidden: false,
      cards: ['', '   ', '65406', '42'],
    }),
  ]);
  const lines = csv.trim().split('\r\n');
  assert.ok(must(lines[1]).includes('101,4821,1,00000,0,0,"",N,00042,"",'));
  assert.ok(must(lines[2]).includes('102,4821,1,00042,0,0,"",N,,"",'));
  assert.deepEqual(DEFAULT_DEVICE_ASSOCIATION, [{ name: 'Cards', from: '00000', to: '65405' }]);
});

test('stripUnsupportedResidentFields omits capability-disabled fields and fails closed when absent', () => {
  const full = {
    name: 'Alice',
    entryCode: '4821',
    cards: ['1001'],
    securityLevel: 1,
    floor: 3,
    elevatorRef: 2,
    areaCode: '214',
    phone: '5550100',
  };
  const allOn = normalizeGateCapabilities({
    supportsCards: true,
    supportsSecurityLevels: true,
    supportsElevators: true,
  });

  assert.deepEqual(stripUnsupportedResidentFields(full, { ...allOn, supportsCards: false }), {
    name: 'Alice',
    entryCode: '4821',
    securityLevel: 1,
    floor: 3,
    elevatorRef: 2,
    areaCode: '214',
    phone: '5550100',
  });
  assert.equal(
    'cards' in stripUnsupportedResidentFields(full, { ...allOn, supportsCards: false }),
    false,
  );

  const noSecurity = stripUnsupportedResidentFields(full, {
    ...allOn,
    supportsSecurityLevels: false,
  });
  assert.equal('securityLevel' in noSecurity, false);
  assert.equal('cards' in noSecurity, true);
  assert.equal('floor' in noSecurity, true);

  const noElevators = stripUnsupportedResidentFields(full, { ...allOn, supportsElevators: false });
  assert.equal('floor' in noElevators, false);
  assert.equal('elevatorRef' in noElevators, false);
  assert.equal('securityLevel' in noElevators, true);

  const vendorBody = { name: 'Acme', entryCode: '9999', cards: ['2002'], securityLevel: 1 };
  assert.deepEqual(
    stripUnsupportedResidentFields(
      vendorBody,
      normalizeGateCapabilities({ supportsCards: false, supportsSecurityLevels: false }),
    ),
    { name: 'Acme', entryCode: '9999' },
  );

  assert.deepEqual(stripUnsupportedResidentFields(full, allOn), full);
  assert.deepEqual(stripUnsupportedResidentFields(full, null), {
    name: 'Alice',
    entryCode: '4821',
    areaCode: '214',
    phone: '5550100',
  });
  assert.deepEqual(stripUnsupportedResidentFields(full, undefined), {
    name: 'Alice',
    entryCode: '4821',
    areaCode: '214',
    phone: '5550100',
  });
});

test('sanitizeGateConfigForCapabilities forces antiPassBack N when supportsApb is false', () => {
  const cfg: GateConfig = {
    siteName: 'North Gate',
    memorySize: '2000',
    areaCodes: '10 Area Codes',
    antiPassBack: 'Y',
    interface1816: 'N',
  };

  assert.deepEqual(
    sanitizeGateConfigForCapabilities(cfg, normalizeGateCapabilities({ supportsApb: false })),
    { ...cfg, antiPassBack: 'N' },
  );
  assert.equal(
    sanitizeGateConfigForCapabilities(cfg, normalizeGateCapabilities({ supportsApb: true }))
      .antiPassBack,
    'Y',
  );
  assert.equal(sanitizeGateConfigForCapabilities(cfg, null).antiPassBack, 'Y');
  assert.equal(sanitizeGateConfigForCapabilities(cfg, undefined).antiPassBack, 'Y');

  const alreadyOff: GateConfig = { ...cfg, antiPassBack: 'N' };
  assert.equal(
    sanitizeGateConfigForCapabilities(
      alreadyOff,
      normalizeGateCapabilities({ supportsApb: false }),
    ),
    alreadyOff,
  );
});

test('areaCodeOptionsFor and normalizeAreaCodeValue enforce areaCodeModes', () => {
  assert.deepEqual(areaCodeOptionsFor(normalizeGateCapabilities({ areaCodeModes: [10] })), {
    options: ['10 Area Codes'],
    locked: true,
    hidden: false,
  });
  assert.deepEqual(
    areaCodeOptionsFor(normalizeGateCapabilities({ areaCodeModes: [10] }), '10 Area Codes'),
    {
      options: ['10 Area Codes'],
      locked: true,
      hidden: false,
    },
  );
  assert.deepEqual(
    areaCodeOptionsFor(normalizeGateCapabilities({ areaCodeModes: [10] }), '255 Area Codes'),
    {
      options: ['255 Area Codes', '10 Area Codes'],
      locked: false,
      hidden: false,
      unlistedStoredValue: '255 Area Codes',
    },
  );
  assert.deepEqual(
    areaCodeOptionsFor(normalizeGateCapabilities({ areaCodeModes: [10] }), '255 Area Codes', false),
    {
      options: ['10 Area Codes'],
      locked: true,
      hidden: false,
    },
  );
  assert.deepEqual(areaCodeOptionsFor(normalizeGateCapabilities({ areaCodeModes: [] })), {
    options: [],
    locked: false,
    hidden: true,
  });
  assert.deepEqual(areaCodeOptionsFor(normalizeGateCapabilities({ areaCodeModes: [10, 255] })), {
    options: ['10 Area Codes', '255 Area Codes'],
    locked: false,
    hidden: false,
  });
  assert.deepEqual(areaCodeOptionsFor(undefined), {
    options: ['10 Area Codes', '255 Area Codes'],
    locked: false,
    hidden: false,
  });

  assert.equal(
    normalizeAreaCodeValue('255 Area Codes', normalizeGateCapabilities({ areaCodeModes: [10] })),
    '10 Area Codes',
  );
  assert.equal(
    normalizeAreaCodeValue(
      '10 Area Codes',
      normalizeGateCapabilities({ areaCodeModes: [10, 255] }),
    ),
    '10 Area Codes',
  );
  assert.equal(
    normalizeAreaCodeValue(
      '255 Area Codes',
      normalizeGateCapabilities({ areaCodeModes: [10, 255] }),
    ),
    '255 Area Codes',
  );
  assert.equal(
    normalizeAreaCodeValue('255 Area Codes', normalizeGateCapabilities({ areaCodeModes: [] })),
    '255 Area Codes',
  );
  assert.equal(normalizeAreaCodeValue('255 Area Codes', undefined), '255 Area Codes');
});

test('resolveUpdateUserOutcome handles 202 invited role promotions and 200 updates', () => {
  const users = [
    {
      username: 'alice',
      email: 'alice@example.com',
      pendingEmail: '',
      phone: '',
      invited: false,
      role: 'resident' as const,
      grantedBy: 'admin',
      grantedAt: '2026-12-01T00:00:00Z',
      lastSignIn: null,
      portalUnits: ['101'],
    },
  ];
  const invitedOutcome = resolveUpdateUserOutcome(
    { users, invited: true, warning: 'Email queued' },
    'resident',
  );
  assert.equal(invitedOutcome.invited, true);
  assert.equal(invitedOutcome.resetRole, 'resident');
  assert.equal(invitedOutcome.feedback, 'Invitation sent. The role changes when they accept.');
  assert.equal(invitedOutcome.warning, 'Email queued');
  assert.equal(invitedOutcome.users, users);

  const savedOutcome = resolveUpdateUserOutcome({ users, invited: false }, 'readonly');
  assert.equal(savedOutcome.invited, false);
  assert.equal(savedOutcome.resetRole, undefined);
  assert.equal(savedOutcome.feedback, 'Changes saved.');
  assert.equal(savedOutcome.warning, undefined);
});

test('portalRequestsDraftKey and canSubmitPortalRequest isolate drafts across unit switches', () => {
  assert.notEqual(
    portalRequestsDraftKey('5551112222', '101'),
    portalRequestsDraftKey('5551112222', '102'),
  );
  assert.notEqual(
    portalRequestsDraftKey('5551112222', '101'),
    portalRequestsDraftKey('5553334444', '101'),
  );
  assert.equal(
    canSubmitPortalRequest({ offline: false, submitting: false, unitMismatch: false }),
    true,
  );
  assert.equal(
    canSubmitPortalRequest({ offline: false, submitting: false, unitMismatch: true }),
    false,
  );
  assert.equal(
    canSubmitPortalRequest({ offline: true, submitting: false, unitMismatch: false }),
    false,
  );
  assert.equal(
    canSubmitPortalRequest({ offline: false, submitting: true, unitMismatch: false }),
    false,
  );
});

test('createRelayVisibilityQueue serializes writes and rolls back only the latest failure', async () => {
  const calls: Array<{
    map: Record<string, number[]>;
    resolve: () => void;
    reject: (e: Error) => void;
  }> = [];
  const optimistic: Array<Record<string, number[]>> = [];
  const rollbacks: Array<Record<string, number[]>> = [];
  let savedCount = 0;

  const queue = createRelayVisibilityQueue(
    (nextMap) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ map: nextMap, resolve, reject });
      }),
    {
      onOptimistic: (nextMap) => optimistic.push(nextMap),
      onSaved: () => {
        savedCount += 1;
      },
      onRollback: (committedMap) => rollbacks.push(committedMap),
    },
  );
  queue.seed({ '5551112222': [1] });

  const p1 = queue.toggle('5551112222', 2, false);
  const p2 = queue.toggle('5551112222', 3, false);
  await Promise.resolve();

  // Second write waits for first to settle, while optimistic state already has both.
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.map, { '5551112222': [1, 2] });
  assert.deepEqual(optimistic, [{ '5551112222': [1, 2] }, { '5551112222': [1, 2, 3] }]);

  // First fails while second is queued: must NOT roll back.
  calls[0]?.reject(new Error('transient'));
  await p1;
  await Promise.resolve();
  assert.equal(rollbacks.length, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]?.map, { '5551112222': [1, 2, 3] });

  // Second succeeds: saved fires once for latest.
  calls[1]?.resolve();
  await p2;
  assert.equal(savedCount, 1);
  assert.equal(rollbacks.length, 0);

  // Third fails as latest: rolls back to committed map ([1, 2, 3]).
  const p3 = queue.toggle('5551112222', 4, false);
  await Promise.resolve();
  calls[2]?.reject(new Error('boom'));
  await p3;
  assert.deepEqual(rollbacks, [{ '5551112222': [1, 2, 3] }]);
  assert.equal(savedCount, 1);

  // Fourth and fifth both fail: rolls back to committed map ([1, 2, 3]), never uncommitted #4.
  const p4 = queue.toggle('5551112222', 5, false);
  const p5 = queue.toggle('5551112222', 6, false);
  await Promise.resolve();
  calls[3]?.reject(new Error('fail-4'));
  await p4;
  await Promise.resolve();
  calls[4]?.reject(new Error('fail-5'));
  await p5;
  assert.deepEqual(rollbacks, [{ '5551112222': [1, 2, 3] }, { '5551112222': [1, 2, 3] }]);
  assert.equal(savedCount, 1);
});

test('residentHiddenState models shown-without-phone preservation, clearing phone/name, and new entries', () => {
  // Existing shown-without-phone: enabled, unchecked, reversible before save, omits hidden when untouched.
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: false,
      initialHadPhone: false,
      hasName: true,
      hasPhone: false,
      hidden: false,
    }),
    {
      canToggleHidden: true,
      checked: false,
      label: 'Hide from entry-panel directory',
      patch: {},
    },
  );
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: false,
      initialHadPhone: false,
      hasName: true,
      hasPhone: false,
      hidden: true,
    }),
    {
      canToggleHidden: true,
      checked: true,
      label: 'Hide from entry-panel directory',
      patch: { hidden: true },
    },
  );

  // Clearing name on a shown-without-phone entry, or clearing phone on a shown-with-phone entry, displays hidden.
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: false,
      initialHadPhone: false,
      hasName: false,
      hasPhone: false,
      hidden: false,
    }),
    {
      canToggleHidden: false,
      checked: true,
      label: 'Hidden (needs name & phone)',
      patch: {},
    },
  );
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: false,
      initialHadPhone: true,
      hasName: true,
      hasPhone: false,
      hidden: false,
    }),
    {
      canToggleHidden: false,
      checked: true,
      label: 'Hidden (needs name & phone)',
      patch: {},
    },
  );

  // Existing hidden-without-phone stays disabled; adding a phone enables the toggle without auto-unhiding.
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: true,
      initialHadPhone: false,
      hasName: true,
      hasPhone: false,
      hidden: true,
    }),
    {
      canToggleHidden: false,
      checked: true,
      label: 'Hidden (needs name & phone)',
      patch: {},
    },
  );
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: true,
      initialHadPhone: false,
      hasName: true,
      hasPhone: true,
      hidden: true,
    }),
    {
      canToggleHidden: true,
      checked: true,
      label: 'Hide from entry-panel directory',
      patch: {},
    },
  );
  assert.deepEqual(
    residentHiddenState({
      isExisting: true,
      initialHidden: true,
      initialHadPhone: false,
      hasName: true,
      hasPhone: true,
      hidden: false,
    }),
    {
      canToggleHidden: true,
      checked: false,
      label: 'Hide from entry-panel directory',
      patch: { hidden: false },
    },
  );

  // New resident without phone is disabled and sends hidden: true; with name+phone sends chosen hidden.
  assert.deepEqual(
    residentHiddenState({
      isExisting: false,
      initialHidden: false,
      initialHadPhone: false,
      hasName: true,
      hasPhone: false,
      hidden: false,
    }),
    {
      canToggleHidden: false,
      checked: true,
      label: 'Hidden (needs name & phone)',
      patch: { hidden: true },
    },
  );
  assert.deepEqual(
    residentHiddenState({
      isExisting: false,
      initialHidden: false,
      initialHadPhone: false,
      hasName: true,
      hasPhone: true,
      hidden: false,
    }),
    {
      canToggleHidden: true,
      checked: false,
      label: 'Hide from entry-panel directory',
      patch: { hidden: false },
    },
  );
});
