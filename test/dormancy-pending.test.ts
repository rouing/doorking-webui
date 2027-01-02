import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { GateSettingRow, SettingDormancy } from '../src/types.ts';
import { classifyPendingSettings, isWholeDormantPending } from '../src/settings/useGateSettings.ts';

function makeRow(
  key: string,
  gate: string,
  value: string,
  dormant?: SettingDormancy,
): GateSettingRow {
  return {
    key,
    group: 'Test',
    name: key,
    offset: 0,
    size: 1,
    gate,
    value,
    editable: true,
    secret: false,
    note: null,
    maxLength: null,
    kind: 'text',
    ...(dormant ? { dormant } : {}),
  };
}

describe('R-7 pending / dormantPending classification', () => {
  it('keeps active edits in pending and out of dormantPending', () => {
    const active = makeRow('siteName', 'Old', 'New');
    assert.equal(isWholeDormantPending(active), false);
    const result = classifyPendingSettings([active]);
    assert.deepEqual(result.pending, [active]);
    assert.deepEqual(result.dormantPending, []);
  });

  it('includes whole dormant edits (PARENT_DISABLED, TRACKER_OFF, CAPABILITY_UNSUPPORTED) in both pending and dormantPending', () => {
    const parentDisabled = makeRow('apbDuration', '5', '10', {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: 'antiPassBack',
      reason: 'Anti-passback is disabled.',
    });
    const trackerOff = makeRow('relay11Name', 'A', 'B', {
      code: 'TRACKER_OFF',
      extent: 'whole',
      controlledBy: 'trackerEnabled',
      reason: 'Tracker expansion is off.',
    });
    const unsupported = makeRow('relay0Name', 'Main', 'Side', {
      code: 'CAPABILITY_UNSUPPORTED',
      extent: 'whole',
      controlledBy: 'supportsRelay0',
      reason: 'Relay 0 is not supported on this board.',
    });
    const result = classifyPendingSettings([parentDisabled, trackerOff, unsupported]);
    assert.deepEqual(result.pending, [parentDisabled, trackerOff, unsupported]);
    assert.deepEqual(result.dormantPending, [parentDisabled, trackerOff, unsupported]);
  });

  it('never classifies TRACKER_LOCKED (05 -> 0) edits as dormantPending', () => {
    const locked = makeRow('holdOpenRelay11', '05', '0', {
      code: 'TRACKER_LOCKED',
      extent: 'whole',
      controlledBy: 'trackerEnabled',
      reason: 'Locked to 0 while Tracker is off.',
    });
    assert.equal(isWholeDormantPending(locked), false);
    const result = classifyPendingSettings([locked]);
    assert.deepEqual(result.pending, [locked]);
    assert.deepEqual(result.dormantPending, []);
  });

  it('never classifies partial-extent edits as dormantPending', () => {
    const partial = makeRow('apbRelaysIn', '1,11', '2,11', {
      code: 'TRACKER_OFF',
      extent: 'partial',
      controlledBy: 'trackerEnabled',
      reason: 'Relay 11 is inactive while Tracker is off.',
      dormantRelays: [11],
    });
    assert.equal(isWholeDormantPending(partial), false);
    const result = classifyPendingSettings([partial]);
    assert.deepEqual(result.pending, [partial]);
    assert.deepEqual(result.dormantPending, []);
  });

  it('excludes unchanged dormant rows from both pending and dormantPending', () => {
    const unchanged = makeRow('apbDuration', '5', '5', {
      code: 'PARENT_DISABLED',
      extent: 'whole',
      controlledBy: 'antiPassBack',
      reason: 'Anti-passback is disabled.',
    });
    assert.equal(isWholeDormantPending(unchanged), false);
    const result = classifyPendingSettings([unchanged]);
    assert.deepEqual(result.pending, []);
    assert.deepEqual(result.dormantPending, []);
  });
});
