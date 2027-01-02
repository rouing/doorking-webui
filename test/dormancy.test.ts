import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import dormancyVectors from '@rouing/doorking-protocol/vectors/dormancy.json' with { type: 'json' };
import {
  normalizeGateCapabilities,
  settingDormancy,
  type GateCapabilities,
  type SettingDormancy,
  type SettingDormancyContext,
  type SystemFamily,
} from '@rouing/doorking-protocol/contracts';
import type { GateSettingRow } from '../src/types.ts';
import {
  buildDraftDormancyContext,
  buildDraftSettingsMap,
  clearAvailableCsvRelays,
  clearAvailableMaskRelays,
  clearScopedRelaySetting,
  collectDraftDormancyNotes,
} from '../src/lib/dormancy-draft.ts';

interface DormancyVector {
  id: string;
  description: string;
  key: string;
  context: {
    systemFamily: SystemFamily;
    settings: Record<string, string>;
    capabilities: Partial<GateCapabilities>;
    prefs?: SettingDormancyContext['prefs'];
    portalAntiPassBackEnabled?: boolean;
  };
  expected: {
    code: SettingDormancy['code'];
    extent: SettingDormancy['extent'];
    controlledBy: string;
    storedValue?: string;
    dormantRelays?: number[];
  } | null;
}

function makeRow(key: string, value: string, secret = false): GateSettingRow {
  return {
    key,
    group: 'Test',
    name: key,
    offset: 0,
    size: 1,
    value,
    gate: value,
    editable: true,
    secret,
    note: null,
    maxLength: null,
    kind: 'text',
  };
}

describe('web-ui draft dormancy helpers vs @rouing/doorking-protocol/vectors/dormancy.json', () => {
  it('matches contractVersion 1.7.0 and every shared protocol vector', () => {
    assert.equal(dormancyVectors.contractVersion, '1.7.0');
    const vectors = dormancyVectors.vectors as unknown as DormancyVector[];
    assert.ok(vectors.length >= 40, `expected >=40 vectors, got ${vectors.length}`);

    for (const vec of vectors) {
      const capabilities = normalizeGateCapabilities(vec.context.capabilities);
      const rows = Object.entries(vec.context.settings).map(([k, v]) => makeRow(k, v));
      // Simulate unsaved drafts overriding saved row.value via settings.current(row)
      const draftOverrides = new Map<string, string>(Object.entries(vec.context.settings));
      const staleRows = rows.map((row) => ({ ...row, value: '' }));

      const baseCtx = buildDraftDormancyContext(
        staleRows,
        (row) => draftOverrides.get(row.key) ?? row.value,
        {
          systemFamily: vec.context.systemFamily,
          capabilities,
          ...(vec.context.prefs !== undefined ? { prefs: vec.context.prefs } : {}),
        },
      );
      const ctx: SettingDormancyContext =
        vec.context.portalAntiPassBackEnabled !== undefined
          ? { ...baseCtx, portalAntiPassBackEnabled: vec.context.portalAntiPassBackEnabled }
          : baseCtx;

      const actual = settingDormancy(vec.key, ctx);

      if (vec.expected === null) {
        assert.equal(actual, null, `vector ${vec.id} (${vec.description}) expected null`);
      } else {
        if (!actual) {
          throw new Error(`vector ${vec.id} (${vec.description}) expected dormancy object`);
        }
        assert.equal(actual.code, vec.expected.code, `${vec.id}: code`);
        assert.equal(actual.extent, vec.expected.extent, `${vec.id}: extent`);
        assert.equal(actual.controlledBy, vec.expected.controlledBy, `${vec.id}: controlledBy`);
        if (vec.expected.storedValue !== undefined) {
          assert.equal(actual.storedValue, vec.expected.storedValue, `${vec.id}: storedValue`);
        } else {
          assert.equal(actual.storedValue, undefined, `${vec.id}: unexpected storedValue`);
        }
        if (vec.expected.dormantRelays !== undefined) {
          assert.deepEqual(
            actual.dormantRelays,
            vec.expected.dormantRelays,
            `${vec.id}: dormantRelays`,
          );
        }
      }
    }
  });

  it('never passes secret rows into dormancy context or notes', () => {
    const capabilities = normalizeGateCapabilities({ supportsApb: true });
    const rows = [
      makeRow('emailDisabled', '1'),
      makeRow('dslUserId', 'user-1'),
      makeRow('dslPassword', 'super-secret', true),
      makeRow('masterCode', '9999', true),
    ];
    const map = buildDraftSettingsMap(rows, (row) => row.value);
    assert.equal('dslPassword' in map, false);
    assert.equal('masterCode' in map, false);
    assert.equal(map.dslUserId, 'user-1');

    const notes = collectDraftDormancyNotes(rows, (row) => row.value, {
      systemFamily: 'series1812',
      capabilities,
    });
    assert.ok(notes.length >= 1);
    for (const note of notes) {
      assert.equal(note.message.includes('super-secret'), false);
      assert.equal(note.message.includes('9999'), false);
    }
  });
});

describe('R-12 codec-accurate relay-scoped clearing helpers', () => {
  it('preserves hidden Tracker 1 command relay (relay 1) when shown relays are 0, 2, 11..18', () => {
    const shownTracker1 = new Set([0, 2, 11, 12, 13, 14, 15, 16, 17, 18]);
    assert.equal(clearAvailableCsvRelays('1,2,11', shownTracker1), '1');
    assert.equal(clearAvailableCsvRelays('? (0xff)', shownTracker1), undefined);
    // 19-char mask: relays 1, 2, 11 set
    assert.equal(
      clearAvailableMaskRelays('0110000000010000000', shownTracker1),
      '0100000000000000000',
    );
    assert.equal(clearScopedRelaySetting('holdOpenRelay1', '10000000', shownTracker1), undefined);
    assert.equal(clearScopedRelaySetting('holdOpenRelay11', '01000000', shownTracker1), '00000000');
  });

  it('preserves hidden Tracker 2 command relay (relay 2) when shown relays are 0, 1, 3..10', () => {
    const shownTracker2 = new Set([0, 1, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(clearAvailableCsvRelays('1,2,3,11', shownTracker2), '2,11');
    // 19-char mask: relays 1, 2, 3, 11 set
    assert.equal(
      clearAvailableMaskRelays('0111000000010000000', shownTracker2),
      '0010000000010000000',
    );
    assert.equal(clearScopedRelaySetting('holdOpenRelay2', '10000001', shownTracker2), undefined);
    assert.equal(clearScopedRelaySetting('holdOpenRelay3', '01000000', shownTracker2), '00000000');
    assert.equal(clearAvailableMaskRelays('? (0x12)', shownTracker2), undefined);
  });
});
