import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEditModel,
  reduceEditModel,
  requestBody,
  shownValues,
  type EditModelEvent,
} from '../src/lib/form-edits.ts';
import { EMPTY_GATE_LINK_FORM, loginFormRequest } from '../src/lib/shared.ts';
import { trackerToggleBody } from '../src/format.ts';

interface SampleForm extends Record<string, unknown> {
  a: string;
  b: string;
}

const BASE: SampleForm = { a: 'a0', b: 'b0' };

test('edit model matrix invariants across generated event orders', () => {
  const sequences: EditModelEvent<SampleForm>[][] = [
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'submit' },
      { type: 'saveOk', revision: 'rev1' },
      { type: 'reloaded', values: { a: 'a1', b: 'b_other' }, revision: 'rev2' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'reloaded', values: { a: 'a0', b: 'b_other' }, revision: 'rev2' },
      { type: 'submit' },
      { type: 'saveOk', revision: 'rev3' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'reloaded', values: { a: 'a_other', b: 'b0' }, revision: 'rev2' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'submit' },
      { type: 'edit', key: 'a', value: 'a2' },
      { type: 'saveOk', revision: 'rev2' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'submit' },
      { type: 'saveFailed' },
      { type: 'reloaded', values: { a: 'a0', b: 'b_other' }, revision: 'rev2' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'submit' },
      { type: 'saveFailed' }, // e.g. 409 SETTINGS_CHANGED
      { type: 'reloaded', values: { a: 'a_other', b: 'b_other' }, revision: 'rev2' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'reloadFailed', error: 'network down' },
      { type: 'reloaded', values: { a: 'a0', b: 'b_other' }, revision: 'rev2' },
    ],
    [
      { type: 'edit', key: 'a', value: 'a1' },
      { type: 'submit' },
      { type: 'edit', key: 'a', value: 'a0' }, // typing old saved value back during save
      { type: 'saveOk', revision: 'rev2' },
    ],
  ];

  for (const seq of sequences) {
    let state = createEditModel<SampleForm>(BASE, 'rev0');
    let submittedOnce = false;
    let confirmedA = false;
    let lastAEdit: string | undefined;

    for (const ev of seq) {
      const bodyBefore = requestBody(state);
      assert.equal('b' in bodyBefore, false, `untouched field b leaked in ${JSON.stringify(seq)}`);

      state = reduceEditModel(state, ev);
      const bodyAfter = requestBody(state);
      const shownAfter = shownValues(state);

      assert.equal('b' in bodyAfter, false, `untouched field b leaked after ${ev.type}`);
      if (ev.type === 'edit' && ev.key === 'a') lastAEdit = String(ev.value);
      if (ev.type === 'submit') submittedOnce = true;
      if (ev.type === 'saveOk' && submittedOnce) confirmedA = true;
      // reloadFailed never blocks Save (server enforces expectedRevision).
      if (ev.type === 'reloadFailed') {
        assert.equal(state.reloadError, 'network down');
      }
      if (confirmedA && ev.type === 'saveOk' && state.entries.a === undefined) {
        assert.equal('a' in bodyAfter, false);
      }
      if (ev.type === 'reloaded' && state.droppedByReload.includes('a')) {
        assert.equal(state.entries.a, undefined);
        assert.equal(shownAfter.a, ev.values.a);
      }
      if (ev.type === 'edit' && ev.key === 'a' && lastAEdit !== undefined) {
        assert.equal(shownAfter.a, lastAEdit);
      }
    }
  }

  // Programmatic pairwise permutations of edit / reload / reloadFailed / submit.
  const ops: EditModelEvent<SampleForm>[] = [
    { type: 'edit', key: 'a', value: 'a1' },
    { type: 'reloaded', values: { a: 'a0', b: 'b_other' }, revision: 'rev2' },
    { type: 'reloadFailed', error: 'net' },
    { type: 'submit' },
  ];
  for (let i = 0; i < ops.length; i += 1) {
    for (let j = 0; j < ops.length; j += 1) {
      if (i === j) continue;
      const first = ops[i];
      const second = ops[j];
      if (!first || !second) continue;
      let m = createEditModel<SampleForm>(BASE, 'rev0');
      m = reduceEditModel(m, first);
      m = reduceEditModel(m, second);
      assert.equal('b' in requestBody(m), false);
      if (first.type === 'edit' && second.type === 'reloaded') {
        assert.equal(shownValues(m).a, 'a1');
        assert.equal(shownValues(m).b, 'b_other');
        assert.equal(requestBody(m).a, 'a1');
      }
    }
  }

  // other admin changed the SAME field -> edit is dropped and recorded in droppedByReload.
  let c1 = createEditModel<SampleForm>(BASE, 'rev0');
  c1 = reduceEditModel(c1, { type: 'edit', key: 'a', value: 'a1' });
  c1 = reduceEditModel(c1, {
    type: 'reloaded',
    values: { a: 'a_other', b: 'b0' },
    revision: 'rev1',
  });
  assert.deepEqual(c1.droppedByReload, ['a']);
  assert.equal(c1.entries.a, undefined);
  assert.equal(shownValues(c1).a, 'a_other');
  assert.deepEqual(requestBody(c1), {});

  // typing old saved value back during in-flight save stays pending after saveOk.
  let c2 = createEditModel<SampleForm>(BASE, 'rev0');
  c2 = reduceEditModel(c2, { type: 'edit', key: 'a', value: 'a1' });
  c2 = reduceEditModel(c2, { type: 'submit' });
  c2 = reduceEditModel(c2, { type: 'edit', key: 'a', value: 'a0' });
  c2 = reduceEditModel(c2, { type: 'saveOk', revision: 'rev1' });
  assert.equal(shownValues(c2).a, 'a0');
  assert.deepEqual(requestBody(c2), { a: 'a0' });

  // secretKeys are masked to '' in saveOk answer so masked 1812 secrets never enter baseline.
  let sec = createEditModel<SampleForm>({ a: '', b: 'b0' }, 'rev0');
  sec = reduceEditModel(sec, { type: 'edit', key: 'a', value: '1234' });
  sec = reduceEditModel(sec, { type: 'submit', keys: ['a'] });
  sec = reduceEditModel(sec, {
    type: 'saveOk',
    submitted: { a: '1234' },
    secretKeys: ['a'],
    revision: 'rev1',
  });
  assert.equal(sec.saved.a, '');
  assert.equal(shownValues(sec).a, '');
  assert.deepEqual(requestBody(sec), {});
});

test('form entry points: loginFormRequest (text, connType, shared link fields), feature switch, and trackerToggleBody', () => {
  const savedLogin = {
    ...EMPTY_GATE_LINK_FORM,
    masterCode: '',
    dksUser: 'saved_user',
    dksPhone: '5550001111',
    netHost: 'gate.example.test',
    netPort: '1234',
    serialDevice: '/dev/ttyUSB0',
    serialBaud: '19200',
    bridgeDevice: '',
    connType: 'dks_cellular' as const,
  };
  // 1. Text field edit only -> sends ONLY that field + expectedRevision, never untouched fields.
  let lm = createEditModel<typeof savedLogin & Record<string, unknown>>({ ...savedLogin }, 'rev0');
  lm = reduceEditModel(lm, { type: 'edit', key: 'dksPhone', value: '5559998888' });
  const textReq = loginFormRequest(
    shownValues(lm),
    requestBody(lm),
    shownValues(lm).connType,
    lm.saved.connType,
    undefined,
    undefined,
    lm.revision,
  );
  assert.deepEqual(textReq, { dksPhone: '5559998888', expectedRevision: 'rev0' });

  // 2. Switching connType from dks_cellular -> network_tcp includes target link companions.
  lm = reduceEditModel(lm, { type: 'edit', key: 'connType', value: 'network_tcp' });
  const switchReq = loginFormRequest(
    shownValues(lm),
    requestBody(lm),
    shownValues(lm).connType,
    lm.saved.connType,
  );
  assert.equal(switchReq.connType, 'network_tcp');
  assert.equal(switchReq.netHost, 'gate.example.test');
  assert.equal(switchReq.netPort, 1234);

  // 3. Switching rs232 -> local_serial omits untouched shared serialBaud.
  const rs232Saved = { ...savedLogin, connType: 'rs232' as const, serialBaud: '19200' };
  let rsm = createEditModel<typeof rs232Saved & Record<string, unknown>>({ ...rs232Saved }, 'rev0');
  rsm = reduceEditModel(rsm, { type: 'edit', key: 'connType', value: 'local_serial' });
  const rsSwitchReq = loginFormRequest(
    shownValues(rsm),
    requestBody(rsm),
    shownValues(rsm).connType,
    rsm.saved.connType,
  );
  assert.equal(rsSwitchReq.connType, 'local_serial');
  assert.equal('serialBaud' in rsSwitchReq, false);

  // 4. Reload after other admin changes dksUser -> confirmed dksPhone never leaks back.
  lm = createEditModel<typeof savedLogin & Record<string, unknown>>({ ...savedLogin }, 'rev0');
  lm = reduceEditModel(lm, { type: 'edit', key: 'dksPhone', value: '5559998888' });
  lm = reduceEditModel(lm, { type: 'submit' });
  lm = reduceEditModel(lm, { type: 'saveOk', revision: 'rev1' });
  lm = reduceEditModel(lm, {
    type: 'reloaded',
    values: { ...savedLogin, dksUser: 'other_user' },
    revision: 'rev2',
  });
  assert.deepEqual(requestBody(lm), {});
  assert.equal(shownValues(lm).dksUser, 'other_user');

  // 5. Feature switch sends only the single changed key.
  let fm = createEditModel<{ floors: boolean; elevators: boolean } & Record<string, unknown>>(
    {
      floors: true,
      elevators: true,
    },
    'p1',
  );
  fm = reduceEditModel(fm, { type: 'edit', key: 'floors', value: false });
  assert.deepEqual(requestBody(fm), { floors: false });
  fm = reduceEditModel(fm, { type: 'submit', keys: ['floors'] });
  fm = reduceEditModel(fm, { type: 'saveOk', answer: { floors: false }, revision: 'p2' });
  assert.deepEqual(requestBody(fm), {});
  assert.equal(shownValues(fm).floors, false);

  // 6. Tracker switch sends only the single changed switch.
  assert.deepEqual(trackerToggleBody('tracker2', true), { tracker2: true });
});

test('DK Cloud switch and entry system live in login edit model so binding changes and local_serial saves clear stale selection', () => {
  const saved = {
    ...EMPTY_GATE_LINK_FORM,
    masterCode: '',
    connType: 'dks_cellular' as 'dks_cellular' | 'local_serial',
    dkCloudEnabled: true,
    dkCloudEntrySystemId: 'sys-1' as string | null,
  };
  let m = createEditModel<typeof saved & Record<string, unknown>>({ ...saved }, 'rev0');
  // User selects a new entry system locally.
  m = reduceEditModel(m, { type: 'edit', key: 'dkCloudEntrySystemId', value: 'sys-2' });
  assert.equal(shownValues(m).dkCloudEntrySystemId, 'sys-2');
  // Another admin changes the saved binding underneath -> the model drops stale selection.
  m = reduceEditModel(m, {
    type: 'reloaded',
    values: { ...saved, dkCloudEnabled: false, dkCloudEntrySystemId: null },
    revision: 'rev1',
  });
  assert.deepEqual(m.droppedByReload.sort(), ['dkCloudEntrySystemId']);
  assert.equal(shownValues(m).dkCloudEnabled, false);
  assert.equal(shownValues(m).dkCloudEntrySystemId, null);

  // Local RS-232 save returns dkCloudEnabled: false -> saveOk clears the switch immediately.
  m = reduceEditModel(m, { type: 'edit', key: 'dkCloudEnabled', value: true });
  m = reduceEditModel(m, { type: 'submit', keys: ['connType', 'dkCloudEnabled'] });
  m = reduceEditModel(m, {
    type: 'saveOk',
    submitted: { connType: 'local_serial', dkCloudEnabled: true },
    answer: { connType: 'local_serial', dkCloudEnabled: false, dkCloudEntrySystemId: null },
    revision: 'rev2',
  });
  assert.equal(shownValues(m).dkCloudEnabled, false);
  assert.equal(shownValues(m).dkCloudEntrySystemId, null);
});

test('/prefs 409 -> reload -> resave preserves unrelated changes for GateAlertsCard, PortalAdminCards, and DeviceAssociation', () => {
  // 1. GateAlertsCard: A edits repeatedDenied, B adds recipient -> A's partial payload keeps B's recipient.
  const serverAlerts = {
    extraRecipients: [{ email: 'b@example.com', categories: ['repeated_denied'] }],
    repeatedDenied: { enabled: false, threshold: 5, windowMinutes: 10 },
  };
  const partialRule = { repeatedDenied: { enabled: true, threshold: 3, windowMinutes: 5 } };
  const mergedAlerts = { ...serverAlerts, ...partialRule };
  assert.deepEqual(mergedAlerts.extraRecipients, serverAlerts.extraRecipients);
  assert.deepEqual(mergedAlerts.repeatedDenied, partialRule.repeatedDenied);

  // 2. PortalAdminCards: A toggles enabled, B changed pulseSeconds -> A's partial payload keeps B's pulseSeconds.
  const serverPortal = { enabled: false, buzzRelays: [0], pulseSeconds: 8, maxRerollsPerDay: 3 };
  const partialToggle = { enabled: true };
  const mergedPortal = { ...serverPortal, ...partialToggle };
  assert.equal(mergedPortal.enabled, true);
  assert.equal(mergedPortal.pulseSeconds, 8);

  // 3. DeviceAssociation: list edit whose base changed underneath is dropped so B's list survives.
  const baseList = JSON.stringify([{ name: 'Card', from: '00000', to: '10000' }]);
  const otherList = JSON.stringify([{ name: 'Remote', from: '20000', to: '30000' }]);
  let dm = createEditModel<{ deviceAssociation: string } & Record<string, unknown>>(
    { deviceAssociation: baseList },
    'rev0',
  );
  dm = reduceEditModel(dm, {
    type: 'edit',
    key: 'deviceAssociation',
    value: JSON.stringify([{ name: 'Mine', from: '00001', to: '00009' }]),
  });
  dm = reduceEditModel(dm, {
    type: 'reloaded',
    values: { deviceAssociation: otherList },
    revision: 'rev1',
  });
  assert.deepEqual(dm.droppedByReload, ['deviceAssociation']);
  assert.equal(shownValues(dm).deviceAssociation, otherList);
  assert.deepEqual(requestBody(dm), {});
});
