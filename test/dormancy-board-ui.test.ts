import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, isRunnableDevEnvironment } from 'vite';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import type { GateApi } from '../src/api.ts';
import type { DormantNote, GateSettingRow } from '../src/types.ts';
import type { GateSettings } from '../src/settings/useGateSettings.ts';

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
          return 'export const usePhone = () => Boolean(globalThis.__dkTestPhone);';
        }
        return undefined;
      },
    },
  ],
});
after(() => vite.close());
const ssr = vite.environments.ssr;
assert.ok(isRunnableDevEnvironment(ssr));

declare global {
  var __dkTestPhone: boolean | undefined;
}

function setTestPhone(phone: boolean): void {
  globalThis.__dkTestPhone = phone;
}

const fakeGapi: GateApi = () => Promise.reject(new Error('unexpected api call'));

const { applyConfirmedClear, buildClearSnapshot, clearPlan, isClearSnapshotStale } =
  await ssr.runner.import<typeof import('../src/settings/GroupPage.tsx')>(
    '/src/settings/GroupPage.tsx',
  );
const { apbClearValue, apbRawModeNote, isApbModeOn, shouldShowApbResyncList } =
  await ssr.runner.import<typeof import('../src/settings/ApbPage.tsx')>(
    '/src/settings/ApbPage.tsx',
  );
const { GateSettingsEditor, unselectedDisplayTabNote } = await ssr.runner.import<
  typeof import('../src/settings/GateSettingsEditor.tsx')
>('/src/settings/GateSettingsEditor.tsx');
const { buildRelaySettingsRelays } = await ssr.runner.import<
  typeof import('../src/settings/RelaysDisplay.tsx')
>('/src/settings/RelaysDisplay.tsx');
const { DormantValuesNote } = await ssr.runner.import<
  typeof import('../src/settings/DormantValuesNote.tsx')
>('/src/settings/DormantValuesNote.tsx');
const { facilityClearValue } = await ssr.runner.import<
  typeof import('../src/settings/ListPages.tsx')
>('/src/settings/ListPages.tsx');
const { hiddenSecurityFloorsHint, holdOpenClearValue, securityClearValue } =
  await ssr.runner.import<typeof import('../src/settings/SchedulePages.tsx')>(
    '/src/settings/SchedulePages.tsx',
  );
const { gateConfigDormancyNotes, hiddenFeaturesHint } = await ssr.runner.import<
  typeof import('../src/settings/GateConfig.tsx')
>('/src/settings/GateConfig.tsx');

function row(
  key: string,
  value: string,
  opts: Partial<Pick<GateSettingRow, 'group' | 'name' | 'editable' | 'secret' | 'dormant'>> = {},
): GateSettingRow {
  return {
    key,
    group: opts.group ?? 'Test',
    name: opts.name ?? key,
    offset: 0,
    size: 1,
    value,
    gate: value,
    editable: opts.editable ?? true,
    secret: opts.secret ?? false,
    note: null,
    maxLength: null,
    kind: 'text',
    ...(opts.dormant ? { dormant: opts.dormant } : {}),
  };
}

function fakeSettings(fields: GateSettingRow[], edits: Record<string, string> = {}): GateSettings {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  return {
    reply: null,
    openableRelays: [],
    error: '',
    reloadFailed: false,
    droppedByReload: [],
    lockedByReload: [],
    secretFields: [],
    fields,
    edits,
    saving: false,
    field: (key: string) => byKey.get(key),
    current: (setting: GateSettingRow) => edits[setting.key] ?? setting.value,
    edit: () => {},
    discard: () => {},
    save: () => Promise.resolve(null),
    load: () => Promise.resolve(),
    pending: [],
    dormantPending: [],
    blocks: [],
    conflicts: [],
  };
}

describe('GroupPage clearPlan scoping (R-12)', () => {
  it('skips non-editable rows, undefined clear targets, and already-cleared values', () => {
    const fields = [
      row('a', 'on'),
      row('b', 'locked', { editable: false }),
      row('c', 'keep'),
      row('d', ''),
    ];
    const drafts: Record<string, string> = { d: 'dirty' };
    const plan = clearPlan(
      fields,
      (s) => drafts[s.key] ?? s.value,
      (s) => (s.key === 'c' ? undefined : ''),
    );
    assert.deepEqual(
      plan.map((p) => [p.setting.key, p.value]),
      [
        ['a', ''],
        ['d', ''],
      ],
    );
  });
});

describe('ApbPage pure helpers', () => {
  it('treats empty, Off, and raw zero ? (0x0) as off and reports non-zero raw mode bytes accurately', () => {
    assert.equal(isApbModeOn(''), false);
    assert.equal(apbRawModeNote('Off'), null);
    assert.equal(isApbModeOn('Off'), false);
    assert.equal(isApbModeOn('? (0x0)'), false);
    assert.equal(apbRawModeNote('? (0x0)'), null);
    assert.equal(isApbModeOn('Active'), true);
    assert.equal(apbRawModeNote('Active'), null);
    assert.equal(isApbModeOn('Passive'), true);
    assert.equal(isApbModeOn('Trap'), true);
    assert.equal(isApbModeOn('? (0x9)'), true);
    const rawNote = apbRawModeNote('? (0x9)');
    assert.ok(rawNote);
    assert.match(rawNote, /\? \(0x9\)/);
    assert.match(rawNote, /kept as stored/i);
    assert.doesNotMatch(rawNote, /treated as off/i);
  });

  it('shows apbResyncList whenever APB is on, or when stored/edited', () => {
    assert.equal(shouldShowApbResyncList(true, '', false), true);
    assert.equal(shouldShowApbResyncList(false, '12,34', false), true);
    assert.equal(shouldShowApbResyncList(false, '', true), true);
    assert.equal(shouldShowApbResyncList(false, '', false), false);
  });

  it('scopes Clear to parent switches and shown relays (A-1, A-3)', () => {
    const tracker2Shown = new Set([1, 3, 4, 5, 6, 7, 8, 9, 10]); // omits relay 0 and locked command relay 2
    const tracker1Shown = new Set([2, 11, 12, 13, 14, 15, 16, 17, 18]); // omits relay 0 and locked command relay 1

    // Raw mode bytes stay untouched; Off mode stays undefined; Active mode clears to Off.
    assert.equal(
      apbClearValue(row('apbMode', '? (0x0)'), '? (0x0)', {
        apbOn: false,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      apbClearValue(row('apbMode', '? (0x9)'), '? (0x9)', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      apbClearValue(row('apbMode', 'Active'), 'Active', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      'Off',
    );

    // APB off with edited child must preserve the child.
    assert.equal(
      apbClearValue(row('apbResyncList', '12,34'), '12,34', {
        apbOn: false,
        counterOn: true,
        schedOn: true,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );

    // APB active + apbCounterEvery === 'Off' preserves apbCounterReset even when populated.
    assert.equal(
      apbClearValue(row('apbCounterReset', '42'), '42', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      apbClearValue(row('apbCounterReset', '42'), '42', {
        apbOn: true,
        counterOn: true,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      '',
    );

    // CSV scoping preserves relay 0, locked command relay, and non-shown expansion relays.
    assert.equal(
      apbClearValue(row('apbRelaysIn', '0,1,2,3,11'), '0,1,2,3,11', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      '0,2,11',
    );
    assert.equal(
      apbClearValue(row('apbRelaysIn', '0,1,2,3,11'), '0,1,2,3,11', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker1Shown,
      }),
      '0,1,3',
    );
    assert.equal(
      apbClearValue(row('apbRelaysOut', '? (0xfe)'), '? (0xfe)', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );

    // Hidden-only stored CSV relay leaves canClear === false.
    assert.deepEqual(
      clearPlan(
        [row('apbRelaysIn', '2')],
        (r) => r.value,
        (r, cur) =>
          apbClearValue(r, cur, {
            apbOn: true,
            counterOn: false,
            schedOn: false,
            availableRelays: tracker2Shown,
          }),
      ),
      [],
    );
    assert.deepEqual(
      clearPlan(
        [row('apbRelaysIn', '1')],
        (r) => r.value,
        (r, cur) =>
          apbClearValue(r, cur, {
            apbOn: true,
            counterOn: false,
            schedOn: false,
            availableRelays: tracker1Shown,
          }),
      ),
      [],
    );

    // Schedule off with edited days/time preserves them.
    assert.equal(
      apbClearValue(row('apbScheduleDays', '1111111'), '1111111', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      apbClearValue(row('apbScheduleTime', '03:00'), '03:00', {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      apbClearValue(row('apbScheduleDays', '1111111'), '1111111', {
        apbOn: true,
        counterOn: false,
        schedOn: true,
        availableRelays: tracker2Shown,
      }),
      '0000000',
    );
  });
});

describe('GateSettingsEditor unselectedDisplayTabNote', () => {
  it('reports non-empty draft values on the unselected LCD tab and ignores empty/secret rows', () => {
    const fields = [
      row('systemMessage', 'Welcome', { group: 'Display (single line)', name: 'System message' }),
      row('displayLine1', '', { group: 'Display (8 line)', name: 'Line 1' }),
      row('displayLine2', 'Secret', { group: 'Display (8 line)', name: 'Line 2', secret: true }),
    ];
    const drafts: Record<string, string> = { displayLine1: 'Hello' };
    const current = (r: GateSettingRow) => drafts[r.key] ?? r.value;

    const whenSingle = unselectedDisplayTabNote(fields, current, 'single');
    assert.ok(whenSingle);
    assert.match(whenSingle, /8-Line/);
    assert.match(whenSingle, /Line 1/);
    assert.doesNotMatch(whenSingle, /Line 2/);

    const whenEight = unselectedDisplayTabNote(fields, current, '8line');
    assert.ok(whenEight);
    assert.match(whenEight, /2-Line/);
    assert.match(whenEight, /System message/);

    assert.equal(
      unselectedDisplayTabNote(
        [row('displayLine1', '', { group: 'Display (8 line)' })],
        (r) => r.value,
        'single',
      ),
      null,
    );
  });
});

describe('RelaysDisplay + GateSettingsEditor locked command relays (A-2)', () => {
  it('keeps locked Tracker command relays in the settings editor list for Series 30 while preserving openableRelays for 1812', () => {
    const caps30 = normalizeGateCapabilities({
      systemFamily: 'series30',
      supportsRelay0: false,
      supportsTracker: true,
      maxRelays: 19,
    });
    const tracker2Editor = buildRelaySettingsRelays(caps30, [1, 3, 4, 5, 6, 7, 8, 9, 10], {
      '2': 'Tracker 2 Cmd',
    });
    assert.ok(tracker2Editor.relays.includes(2));
    assert.equal(tracker2Editor.labels['2'], 'Tracker 2 Cmd');

    const tracker1Editor = buildRelaySettingsRelays(caps30, [2, 11, 12, 13, 14, 15, 16, 17, 18], {
      '1': 'Tracker 1 Cmd',
    });
    assert.ok(tracker1Editor.relays.includes(1));
    assert.equal(tracker1Editor.labels['1'], 'Tracker 1 Cmd');
    assert.deepEqual(Object.keys(tracker1Editor.lockedRelays), ['1']);
    // Nothing is shown or locked before the settings reply arrives.
    assert.deepEqual(buildRelaySettingsRelays(caps30, [], {}), {
      relays: [],
      labels: {},
      lockedRelays: {},
    });

    const caps1812 = normalizeGateCapabilities({
      systemFamily: 'series1812',
      supportsTracker: false,
      maxRelays: 2,
    });
    const editor1812 = buildRelaySettingsRelays(caps1812, [0, 1], {});
    assert.deepEqual(editor1812.relays, [0, 1]);
  });

  it('renders locked Relay 2 effective and stored values with combined dormancy and Tracker guidance on both desktop and mobile GateSettingsEditor', () => {
    const caps30 = normalizeGateCapabilities({
      systemFamily: 'series30',
      supportsRelay0: true,
      supportsTracker: true,
      maxRelays: 19,
    });
    const editorRelays = buildRelaySettingsRelays(caps30, [0, 1, 3, 4, 5, 6, 7, 8, 9, 10], {
      '2': 'Tracker 2 Cmd',
    });
    assert.deepEqual(editorRelays.relays, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const reason = 'Locked by Tracker 2; stored value is preserved on the server.';
    const relayFields: GateSettingRow[] = [
      row('relay0Time', '05', { group: 'Relays', name: 'Relay 0 time' }),
      row('relay1Time', '05', { group: 'Relays', name: 'Relay 1 time' }),
      row('relay2Time', '0', {
        group: 'Relays',
        name: 'Relay 2 time',
        editable: false,
        dormant: {
          code: 'TRACKER_LOCKED',
          extent: 'whole',
          controlledBy: 'tracker.tracker2',
          reason,
          storedValue: '15',
        },
      }),
      row('relay2ToneMomentary', '4', { group: 'Relays', name: 'Relay 2 Momentary' }),
      row('relay2ToneHold', '', { group: 'Relays', name: 'Relay 2 Hold' }),
      row('relay2ToneRelease', '', { group: 'Relays', name: 'Relay 2 Release' }),
      row('relay2ToneHold1Hr', '', { group: 'Relays', name: 'Relay 2 Hold 1 Hr' }),
      row('relay2EntryCodeRangeFrom', '1000', { group: 'Relays', name: 'Relay 2 From' }),
      row('relay2EntryCodeRangeTo', '1999', { group: 'Relays', name: 'Relay 2 To' }),
      row('relayPostalSwitch', '001', { group: 'Relays', name: 'Postal switch' }),
      row('relayRotaryDial9', '000', { group: 'Relays', name: 'Rotary dial 9' }),
    ];

    const editorProps = {
      settings: fakeSettings(relayFields),
      view: 'relays' as const,
      relayLabels: editorRelays.labels,
      lockedRelays: editorRelays.lockedRelays,
      relays: editorRelays.relays,
      nameCell: (relay: number) =>
        createElement('input', { 'aria-label': `Relay ${relay} name`, value: '', readOnly: true }),
      gapi: fakeGapi,
      onReload: () => {},
      capabilities: caps30,
    };

    const editableTag =
      /<(input|select|textarea|mtrl-text-field|mtrl-checkbox|mtrl-select|mtrl-switch)\b/i;

    try {
      setTestPhone(true);
      const mobileHtml = renderToStaticMarkup(createElement(GateSettingsEditor, editorProps));
      assert.doesNotMatch(mobileHtml, /<tr\b/i, 'mobile should render cards, not a table');
      assert.match(mobileHtml, /Tracker command</);
      assert.match(mobileHtml, /Tracker 2 Cmd/);
      assert.match(mobileHtml, /role="status"/);
      assert.ok(mobileHtml.includes(reason), 'mobile should show dormant.reason');
      assert.match(mobileHtml, /Times for Relays 3-10 are set at the hardware/);
      assert.match(mobileHtml, /on relay 0\./);
      assert.doesNotMatch(mobileHtml, /Additional Relays Feature/);
      assert.ok(
        mobileHtml.includes('0 (stored: 15)'),
        'mobile should show effective and stored value',
      );
      assert.match(mobileHtml, />1000</);
      assert.match(mobileHtml, />1999</);
      assert.match(mobileHtml, />On</);
      assert.doesNotMatch(mobileHtml, /Relay 2 time/);
      // Scope zero-input check strictly to Relay 2's card.
      const relay2CardStart = mobileHtml.indexOf('Relay 2');
      const relay3CardStart = mobileHtml.indexOf('Relay 3', relay2CardStart + 1);
      assert.ok(relay2CardStart >= 0 && relay3CardStart > relay2CardStart);
      assert.doesNotMatch(mobileHtml.slice(relay2CardStart, relay3CardStart), editableTag);

      setTestPhone(false);
      const desktopHtml = renderToStaticMarkup(createElement(GateSettingsEditor, editorProps));
      assert.match(desktopHtml, /<tr\b/i, 'desktop should render a table');
      assert.match(desktopHtml, /Tracker 2 Cmd/);
      assert.match(desktopHtml, /role="status"/);
      assert.ok(desktopHtml.includes(reason), 'desktop should show dormant.reason');
      assert.match(desktopHtml, /Times for Relays 3-10 are set at the hardware/);
      assert.match(desktopHtml, /on relay 0\./);
      assert.doesNotMatch(desktopHtml, /Additional Relays Feature/);
      assert.ok(
        desktopHtml.includes('0 (stored: 15)'),
        'desktop should show effective and stored value',
      );
      assert.match(desktopHtml, />1000</);
      assert.match(desktopHtml, />1999</);
      assert.match(desktopHtml, />On</);
      assert.doesNotMatch(desktopHtml, /Relay 2 time/);
      // Scope zero-input check strictly to Relay 2's table row.
      const relay2RowMatch = desktopHtml.match(
        /<tr\b[^>]*>(?:(?!<\/tr>).)*Relay 2(?:(?!<\/tr>).)*<\/tr>/s,
      );
      assert.ok(relay2RowMatch, 'desktop should render a table row for Relay 2');
      assert.doesNotMatch(relay2RowMatch[0], editableTag);
    } finally {
      setTestPhone(false);
    }
  });

  it('omits relay 0 guidance on boards without supportsRelay0 (e.g. Series 4E 1818) with Tracker 2 on', () => {
    const caps4e = normalizeGateCapabilities({
      systemFamily: 'series4e',
      supportsRelay0: false,
      supportsTracker: true,
      maxRelays: 19,
    });
    const editorRelays = buildRelaySettingsRelays(caps4e, [1, 3, 4, 5, 6, 7, 8, 9, 10], {
      '2': 'Tracker 2 Cmd',
    });
    assert.deepEqual(editorRelays.relays, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const reason = 'Locked by Tracker 2; stored value is preserved on the server.';
    const relayFields: GateSettingRow[] = [
      row('relay1Time', '05', { group: 'Relays', name: 'Relay 1 time' }),
      row('relay2Time', '0', {
        group: 'Relays',
        name: 'Relay 2 time',
        editable: false,
        dormant: {
          code: 'TRACKER_LOCKED',
          extent: 'whole',
          controlledBy: 'tracker.tracker2',
          reason,
          storedValue: '15',
        },
      }),
      row('relay2ToneMomentary', '4', { group: 'Relays', name: 'Relay 2 Momentary' }),
      row('relay2EntryCodeRangeFrom', '1000', { group: 'Relays', name: 'Relay 2 From' }),
      row('relay2EntryCodeRangeTo', '1999', { group: 'Relays', name: 'Relay 2 To' }),
      row('relayPostalSwitch', '001', { group: 'Relays', name: 'Postal switch' }),
      row('relayRotaryDial9', '000', { group: 'Relays', name: 'Rotary dial 9' }),
    ];

    const editorProps = {
      settings: fakeSettings(relayFields),
      view: 'relays' as const,
      relayLabels: editorRelays.labels,
      lockedRelays: editorRelays.lockedRelays,
      relays: editorRelays.relays,
      nameCell: (relay: number) =>
        createElement('input', { 'aria-label': `Relay ${relay} name`, value: '', readOnly: true }),
      gapi: fakeGapi,
      onReload: () => {},
      capabilities: caps4e,
    };

    try {
      setTestPhone(true);
      const mobileHtml = renderToStaticMarkup(createElement(GateSettingsEditor, editorProps));
      assert.doesNotMatch(mobileHtml, /<tr\b/i);
      assert.ok(mobileHtml.includes(reason));
      assert.ok(mobileHtml.includes('0 (stored: 15)'));
      assert.match(mobileHtml, /postal switch and rotary dial 9 are locked too\./);
      assert.doesNotMatch(mobileHtml, /relay 0/i);

      setTestPhone(false);
      const desktopHtml = renderToStaticMarkup(createElement(GateSettingsEditor, editorProps));
      assert.match(desktopHtml, /<tr\b/i);
      assert.ok(desktopHtml.includes(reason));
      assert.ok(desktopHtml.includes('0 (stored: 15)'));
      assert.match(desktopHtml, /postal switch and rotary dial 9 are locked too\./);
      assert.doesNotMatch(desktopHtml, /relay 0/i);
    } finally {
      setTestPhone(false);
    }
  });
});

describe('ListPages facilityClearValue (R-12, A-3)', () => {
  it('preserves stored and edited facility codes whenever the enable switch is off', () => {
    assert.equal(facilityClearValue(row('facilityEnabled', 'Yes'), false), 'No');
    assert.equal(facilityClearValue(row('facilityCode1', '124'), false), undefined);
    assert.equal(facilityClearValue(row('facilityCode1', '124'), true), '');
    assert.equal(
      facilityClearValue(row('facilityCode1', '124', { editable: false }), true),
      undefined,
    );

    // Switch off with one edited code + stored sibling codes -> none of the codes are cleared.
    const fields = [
      row('facilityEnabled', 'No'),
      row('facilityCode1', '124'),
      row('facilityCode2', '200'),
    ];
    const drafts: Record<string, string> = { facilityCode1: '125' };
    assert.deepEqual(
      clearPlan(
        fields,
        (r) => drafts[r.key] ?? r.value,
        (r) => facilityClearValue(r, false),
      ),
      [],
    );
  });
});

describe('SchedulePages pure helpers', () => {
  const tracker2Shown = new Set([1, 3, 4, 5, 6, 7, 8, 9, 10]); // omits relay 0 and locked command relay 2
  const tracker1Shown = new Set([2, 11, 12, 13, 14, 15, 16, 17, 18]); // omits relay 0 and locked command relay 1

  it('clears only shown holdOpenRelay* keys and keeps canClear false for hidden-only values (A-1)', () => {
    assert.equal(holdOpenClearValue(row('holdOpen1Begin', '08:00'), '08:00', tracker2Shown), '');
    assert.equal(
      holdOpenClearValue(row('holdOpenRelay0', '10000000'), '10000000', tracker2Shown),
      undefined,
    );
    assert.equal(
      holdOpenClearValue(row('holdOpenRelay1', '10000000'), '10000000', tracker2Shown),
      '00000000',
    );
    assert.equal(
      holdOpenClearValue(row('holdOpenRelay2', '10000000'), '10000000', tracker2Shown),
      undefined,
    );
    assert.equal(
      holdOpenClearValue(row('holdOpenRelay1', '10000000'), '10000000', tracker1Shown),
      undefined,
    );
    assert.equal(
      holdOpenClearValue(row('holdOpenRelay11', '01000000'), '01000000', tracker2Shown),
      undefined,
    );
    assert.deepEqual(
      clearPlan(
        [row('holdOpenRelay2', '10000000')],
        (r) => r.value,
        (r, cur) => holdOpenClearValue(r, cur, tracker2Shown),
      ),
      [],
    );
    assert.deepEqual(
      clearPlan(
        [row('holdOpenRelay1', '10000000')],
        (r) => r.value,
        (r, cur) => holdOpenClearValue(r, cur, tracker1Shown),
      ),
      [],
    );
  });

  it('scopes Security Levels Clear strictly to selected level, shown mask bits, and visible floors (A-1)', () => {
    assert.equal(
      securityClearValue(row('sec2tz1Begin', '08:00'), '08:00', {
        level: undefined,
        showFloors: true,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      securityClearValue(row('sec2tz1Relays', '1110000000010000000'), '1110000000010000000', {
        level: 2,
        showFloors: false,
        availableRelays: tracker2Shown,
      }),
      '1010000000010000000',
    );
    assert.equal(
      securityClearValue(row('sec2tz1Relays', '1110000000010000000'), '1110000000010000000', {
        level: 2,
        showFloors: false,
        availableRelays: tracker1Shown,
      }),
      '1100000000000000000',
    );
    assert.deepEqual(
      clearPlan(
        [row('sec2tz1Relays', '0010000000000000000')],
        (r) => r.value,
        (r, cur) =>
          securityClearValue(r, cur, {
            level: 2,
            showFloors: false,
            availableRelays: tracker2Shown,
          }),
      ),
      [],
    );
    assert.deepEqual(
      clearPlan(
        [row('sec2tz1Relays', '0100000000000000000')],
        (r) => r.value,
        (r, cur) =>
          securityClearValue(r, cur, {
            level: 2,
            showFloors: false,
            availableRelays: tracker1Shown,
          }),
      ),
      [],
    );
    assert.equal(
      securityClearValue(row('sec2tz1Floors', '1,8'), '1,8', {
        level: 2,
        showFloors: false,
        availableRelays: tracker2Shown,
      }),
      undefined,
    );
    assert.equal(
      securityClearValue(row('sec2tz1Floors', '1,8'), '1,8', {
        level: 2,
        showFloors: true,
        availableRelays: tracker2Shown,
      }),
      '',
    );

    // Two levels together via clearPlan: only level 3 populated -> canClear on level 2 is false.
    const onlyLevel3 = [
      row('sec2tz1Begin', ''),
      row('sec2tz1Relays', '0000000000000000000'),
      row('sec3tz1Begin', '09:00'),
      row('sec3tz1Relays', '0110000000000000000'),
      row('sec3tz1Floors', '2,4'),
    ];
    assert.deepEqual(
      clearPlan(
        onlyLevel3,
        (r) => r.value,
        (r, cur) =>
          securityClearValue(r, cur, {
            level: 2,
            showFloors: true,
            availableRelays: tracker2Shown,
          }),
      ),
      [],
    );

    // Both levels populated -> clearing level 2 clears only level 2 (preserving hidden bits and hidden floors).
    const bothLevels = [
      row('sec2tz1Begin', '08:00'),
      row('sec2tz1Relays', '1110000000010000000'),
      row('sec2tz1Floors', '1,8'),
      row('sec3tz1Begin', '09:00'),
      row('sec3tz1Relays', '0110000000000000000'),
      row('sec3tz1Floors', '2,4'),
    ];
    const drafts: Record<string, string> = { sec2tz1Floors: '3,5' };
    const plan = clearPlan(
      bothLevels,
      (r) => drafts[r.key] ?? r.value,
      (r, cur) =>
        securityClearValue(r, cur, {
          level: 2,
          showFloors: false,
          availableRelays: tracker2Shown,
        }),
    );
    assert.deepEqual(
      plan.map((p) => [p.setting.key, p.value]),
      [
        ['sec2tz1Begin', ''],
        ['sec2tz1Relays', '1010000000010000000'],
      ],
    );
  });

  it('emits hidden-on-this-page hint only when showFloors is false and floors exist', () => {
    const fields = [row('sec2tz1Floors', ''), row('sec2tz2Floors', '')];
    const drafts: Record<string, string> = { sec2tz1Floors: '3,5' };
    const current = (r: GateSettingRow) => drafts[r.key] ?? r.value;

    const hint = hiddenSecurityFloorsHint(fields, current, false);
    assert.ok(hint);
    assert.match(hint, /hidden on this page/i);
    assert.equal(hiddenSecurityFloorsHint(fields, current, true), null);
    assert.equal(
      hiddenSecurityFloorsHint([row('sec2tz1Floors', '')], (r) => r.value, false),
      null,
    );
  });
});

describe('GateConfig pure helpers', () => {
  it('passes through server antiPassBack notes and merges hidden non-default areaCodes without duplicates (A-10)', () => {
    const serverNotes: DormantNote[] = [
      {
        scope: 'gateConfig',
        code: 'CAPABILITY_UNSUPPORTED',
        key: 'antiPassBack',
        label: 'Anti-Pass Back',
        message: 'Server APB note.',
      },
      {
        scope: 'portal',
        code: 'RELAY_NOT_OPENABLE',
        key: 'buzzRelays',
        label: 'Resident Buzz Relays',
        message: 'Buzz relay 3 not openable.',
      },
      {
        scope: 'tracker',
        code: 'PARENT_DISABLED',
        key: 'tracker',
        label: 'Tracker',
        message: 'Inline tracker note.',
      },
    ];
    const notes = gateConfigDormancyNotes({
      serverNotes,
      areaCodesHidden: true,
      savedAreaCodes: '255 Area Codes',
      defaultAreaCodes: '10 Area Codes',
      is1812: false,
      includeTracker: false,
    });
    assert.deepEqual(
      notes.map((n) => `${n.scope}:${n.key}`),
      ['gateConfig:antiPassBack', 'portal:buzzRelays', 'gateConfig:areaCodes'],
    );
  });

  it('distinguishes disabled page-only features when supportsElevators is true', () => {
    assert.equal(hiddenFeaturesHint({ floors: false, elevators: true }, false), null);
    assert.equal(hiddenFeaturesHint({ floors: true, elevators: true }, true), null);
    const hint = hiddenFeaturesHint({ floors: false, elevators: true }, true);
    assert.ok(hint);
    assert.match(hint, /Floors/);
    assert.match(hint, /hidden on this page/i);
    assert.doesNotMatch(hint, /Elevators/);
  });
});

describe('DormantValuesNote rendering (A-8)', () => {
  it('preserves row.label when a single note is rendered with a title', () => {
    const note: DormantNote = {
      scope: 'setting',
      code: 'CAPABILITY_UNSUPPORTED',
      key: 'relayPostalSwitch',
      label: 'Postal Switch Relays',
      message: 'Relay 0 is not supported on this gate.',
    };
    const html = renderToStaticMarkup(
      createElement(DormantValuesNote, {
        title: 'Stored values not currently active',
        notes: [note],
      }),
    );
    assert.match(html, /Stored values not currently active/);
    assert.match(html, /Postal Switch Relays:/);
    assert.match(html, /Relay 0 is not supported on this gate\./);
  });

  it('returns empty markup when there are no notes or messages', () => {
    const html = renderToStaticMarkup(createElement(DormantValuesNote, { notes: [] }));
    assert.equal(html, '');
  });
});

describe('1812 settings dormant notice', () => {
  const caps1812 = normalizeGateCapabilities({ systemFamily: 'series1812' });
  const render = (emailDisabled: string, edits: Record<string, string> = {}) =>
    renderToStaticMarkup(
      createElement(GateSettingsEditor, {
        settings: fakeSettings(
          [
            row('emailDisabled', emailDisabled, { group: 'Board Email' }),
            row('emailAddress', 'board@example.com', { group: 'Board Email' }),
          ],
          edits,
        ),
        view: 'prefs' as const,
        gapi: fakeGapi,
        onReload: () => {},
        capabilities: caps1812,
      }),
    );

  it('shows the Board Email notice for a disabled or erased byte, following the draft', () => {
    assert.match(render('1'), /Board email is disabled/);
    assert.match(render('? (0xff)'), /Board email is disabled/);
    assert.doesNotMatch(render('0'), /Board email is disabled/);
    assert.doesNotMatch(render('? (0xff)', { emailDisabled: '0' }), /Board email is disabled/);
  });
});

describe('GroupPage stale Clear confirmation guard (R-12)', () => {
  it('refuses stale Clear when a reload adds hidden relay 11 during confirmation', () => {
    const shownRelays = new Set([0, 1, 2]); // Tracker 1 off; relay 11 hidden
    const beforeFields = [
      row('apbMode', 'Active', { group: 'Anti-Pass Back' }),
      row('apbRelaysIn', '1', { group: 'Anti-Pass Back' }),
    ];
    const beforeReply = {
      pulled: '2027-01-02T00:00:00Z',
      saved: '2027-01-02T00:00:00Z',
      cache: { conflicts: [], files: [] },
      openableRelays: [0, 1, 2],
      fields: beforeFields,
    };
    const clearFn = (s: GateSettingRow, cur: string) =>
      apbClearValue(s, cur, {
        apbOn: true,
        counterOn: false,
        schedOn: false,
        availableRelays: shownRelays,
      });

    const beforePlan = clearPlan(beforeFields, (s) => s.value, clearFn);
    assert.deepEqual(
      beforePlan.map((e) => [e.setting.key, e.value]),
      [
        ['apbMode', 'Off'],
        ['apbRelaysIn', ''],
      ],
    );
    const origin = buildClearSnapshot(beforeReply, beforeFields, (s) => s.value, beforePlan);

    // Background reload arrives while confirm dialog is open: apbRelaysIn becomes '1,11'.
    const reloadedFields = [
      row('apbMode', 'Active', { group: 'Anti-Pass Back' }),
      row('apbRelaysIn', '1,11', { group: 'Anti-Pass Back' }),
    ];
    const reloadedReply = { ...beforeReply, fields: reloadedFields };
    const reloadedPlan = clearPlan(reloadedFields, (s) => s.value, clearFn);
    const latestSnapshot = buildClearSnapshot(
      reloadedReply,
      reloadedFields,
      (s) => s.value,
      reloadedPlan,
    );

    assert.equal(isClearSnapshotStale(origin, latestSnapshot), true);
    const applied: Array<[string, string]> = [];
    const ok = applyConfirmedClear(
      origin,
      { snapshot: latestSnapshot, plan: reloadedPlan },
      (s, v) => {
        applied.push([s.key, v]);
      },
    );
    assert.equal(ok, false);
    assert.deepEqual(applied, []);
  });

  it('refuses stale Clear when clearable relay scope changes during confirmation, and applies when unchanged', () => {
    const fields = [
      row('apbMode', 'Active', { group: 'Anti-Pass Back' }),
      row('apbRelaysIn', '1,11', { group: 'Anti-Pass Back' }),
    ];
    const reply = {
      pulled: '2027-01-02T00:00:00Z',
      saved: '2027-01-02T00:00:00Z',
      cache: { conflicts: [], files: [] },
      openableRelays: [0, 1, 2],
      fields,
    };
    const planWithout11 = clearPlan(
      fields,
      (s) => s.value,
      (s, cur) =>
        apbClearValue(s, cur, {
          apbOn: true,
          counterOn: false,
          schedOn: false,
          availableRelays: new Set([0, 1, 2]),
        }),
    );
    const planWith11 = clearPlan(
      fields,
      (s) => s.value,
      (s, cur) =>
        apbClearValue(s, cur, {
          apbOn: true,
          counterOn: false,
          schedOn: false,
          availableRelays: new Set([0, 2, 11]),
        }),
    );
    const origin = buildClearSnapshot(reply, fields, (s) => s.value, planWithout11);
    const scopeChanged = buildClearSnapshot(reply, fields, (s) => s.value, planWith11);

    assert.equal(isClearSnapshotStale(origin, scopeChanged), true);
    const rejected: Array<[string, string]> = [];
    assert.equal(
      applyConfirmedClear(origin, { snapshot: scopeChanged, plan: planWith11 }, (s, v) => {
        rejected.push([s.key, v]);
      }),
      false,
    );
    assert.deepEqual(rejected, []);

    const applied: Array<[string, string]> = [];
    assert.equal(
      applyConfirmedClear(origin, { snapshot: origin, plan: planWithout11 }, (s, v) => {
        applied.push([s.key, v]);
      }),
      true,
    );
    assert.deepEqual(applied, [
      ['apbMode', 'Off'],
      ['apbRelaysIn', '11'],
    ]);
  });
});
