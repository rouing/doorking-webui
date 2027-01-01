import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeDkCloudDiscovery,
  addGatePayload,
  cloudSnapshotReasonLabel,
  createDkCloudDiscoveryState,
  dkCloudControlsState,
  dkCloudDiscoveryKey,
  dkCloudSelectedIdForSave,
  dkCloudSwitchDisabled,
  EMPTY_GATE_LINK_FORM,
  formatSnapshotRestoreSummary,
  loginFormRequest,
  initialDkCloudSetupState,
  reduceDkCloudSetupState,
  resolveDkCloudSaveOverlay,
  selectInitialDkCloudSystem,
  trackerSyncNote,
} from '../src/lib/shared.ts';
import type { DkCloudDiscoverSystem } from '../src/types.ts';

function sampleSystem(overrides: Partial<DkCloudDiscoverSystem> = {}): DkCloudDiscoverSystem {
  return {
    id: 'sys-1',
    name: 'Oakridge North',
    systemPhone: '5550100',
    permission: 'Full Access',
    status: 'Active',
    matched: true,
    ...overrides,
  };
}

test('dkCloudControlsState covers all four cloudWebEnabled x dkCloudEnabled combinations', () => {
  assert.deepEqual(
    dkCloudControlsState({
      cloudWebEnabled: true,
      dkCloudEnabled: true,
      supportsDkCloud: true,
    }),
    {
      showSection: true,
      canEnable: false,
      canFind: true,
      canDisable: true,
      leavingSupportedConnType: false,
    },
  );
  assert.deepEqual(
    dkCloudControlsState({
      cloudWebEnabled: true,
      dkCloudEnabled: false,
      supportsDkCloud: true,
    }),
    {
      showSection: true,
      canEnable: true,
      canFind: true,
      canDisable: false,
      leavingSupportedConnType: false,
    },
  );
  assert.deepEqual(
    dkCloudControlsState({
      cloudWebEnabled: false,
      dkCloudEnabled: true,
      supportsDkCloud: true,
    }),
    {
      showSection: true,
      canEnable: false,
      canFind: false,
      canDisable: true,
      leavingSupportedConnType: false,
    },
  );
  assert.deepEqual(
    dkCloudControlsState({
      cloudWebEnabled: false,
      dkCloudEnabled: false,
      supportsDkCloud: true,
    }),
    {
      showSection: false,
      canEnable: false,
      canFind: false,
      canDisable: false,
      leavingSupportedConnType: false,
    },
  );
});

test('dkCloudControlsState handles unsupported connection types and leaving supported ones', () => {
  assert.deepEqual(
    dkCloudControlsState({
      cloudWebEnabled: true,
      dkCloudEnabled: false,
      supportsDkCloud: false,
    }),
    {
      showSection: false,
      canEnable: false,
      canFind: false,
      canDisable: false,
      leavingSupportedConnType: false,
    },
  );
  assert.deepEqual(
    dkCloudControlsState({
      cloudWebEnabled: true,
      dkCloudEnabled: true,
      supportsDkCloud: false,
    }),
    {
      showSection: true,
      canEnable: false,
      canFind: false,
      canDisable: true,
      leavingSupportedConnType: true,
    },
  );
});

test('addGatePayload includes DK Cloud fields only when enabled with an entry system ID', () => {
  const form = {
    ...EMPTY_GATE_LINK_FORM,
    phoneNumber: '5550101',
    masterCode: '1234',
    dksUser: 'demo-user',
    dksPassword: 'demo-password',
  };
  const off = addGatePayload(form, 'dks_cellular', {}, 'series30');
  assert.equal('dkCloudEnabled' in off, false);
  assert.equal('dkCloudEntrySystemId' in off, false);

  const missingId = addGatePayload(form, 'dks_cellular', {}, 'series30', {
    dkCloud: { dkCloudEnabled: true, dkCloudEntrySystemId: null },
  });
  assert.equal('dkCloudEnabled' in missingId, false);
  assert.equal('dkCloudEntrySystemId' in missingId, false);

  const on = addGatePayload(form, 'dks_cellular', {}, 'series30', {
    dkCloud: { dkCloudEnabled: true, dkCloudEntrySystemId: 'sys-42' },
  });
  assert.equal(on.dkCloudEnabled, true);
  assert.equal(on.dkCloudEntrySystemId, 'sys-42');
});

test('loginFormRequest and resolveDkCloudSaveOverlay match server rules for enable, disable, rebind, and login change', () => {
  const form = {
    ...EMPTY_GATE_LINK_FORM,
    masterCode: '',
    dksUser: 'new-user',
    dksPassword: 'new-password',
  };

  const enableOverlay = resolveDkCloudSaveOverlay({
    savedEnabled: false,
    savedEntrySystemId: null,
    nextEnabled: true,
    nextEntrySystemId: 'sys-99',
    targetSupportsDkCloud: true,
  });
  assert.deepEqual(enableOverlay, { dkCloudEnabled: true, dkCloudEntrySystemId: 'sys-99' });
  const enableBody = loginFormRequest(
    form,
    { dksUser: 'new-user', dksPassword: 'new-password' },
    'dks_cellular',
    'dks_cellular',
    {},
    enableOverlay,
  );
  assert.equal(enableBody.dkCloudEnabled, true);
  assert.equal(enableBody.dkCloudEntrySystemId, 'sys-99');
  assert.equal(enableBody.dksUser, 'new-user');
  assert.equal(enableBody.dksPassword, 'new-password');

  const disableOverlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-99',
    nextEnabled: false,
    nextEntrySystemId: 'sys-99',
    targetSupportsDkCloud: true,
  });
  assert.deepEqual(disableOverlay, { dkCloudEnabled: false });
  const disableBody = loginFormRequest(
    form,
    {},
    'dks_cellular',
    'dks_cellular',
    {},
    disableOverlay,
  );
  assert.equal(disableBody.dkCloudEnabled, false);
  assert.equal('dkCloudEntrySystemId' in disableBody, false);

  const leavingOverlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-99',
    nextEnabled: true,
    nextEntrySystemId: 'sys-99',
    targetSupportsDkCloud: false,
  });
  assert.deepEqual(leavingOverlay, { dkCloudEnabled: false });

  const rebindOverlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-1',
    nextEnabled: true,
    nextEntrySystemId: 'sys-2',
    targetSupportsDkCloud: true,
  });
  assert.deepEqual(rebindOverlay, { dkCloudEntrySystemId: 'sys-2' });
  const rebindBody = loginFormRequest(form, {}, 'dks_cellular', 'dks_cellular', {}, rebindOverlay);
  assert.equal('dkCloudEnabled' in rebindBody, false);
  assert.equal(rebindBody.dkCloudEntrySystemId, 'sys-2');

  const emptyRebindOverlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-1',
    nextEnabled: true,
    nextEntrySystemId: null,
    targetSupportsDkCloud: true,
  });
  assert.equal(emptyRebindOverlay, undefined);

  const unchangedOverlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-1',
    nextEnabled: true,
    nextEntrySystemId: 'sys-1',
    targetSupportsDkCloud: true,
  });
  assert.equal(unchangedOverlay, undefined);
  const loginOnlyBody = loginFormRequest(
    form,
    { dksUser: 'new-user' },
    'dks_cellular',
    'dks_cellular',
    {},
    unchangedOverlay,
  );
  assert.equal('dkCloudEnabled' in loginOnlyBody, false);
  assert.equal('dkCloudEntrySystemId' in loginOnlyBody, false);
  assert.equal(loginOnlyBody.dksUser, 'new-user');
});

test('selection drops on input change, failure, and late responses, never leaking hidden IDs into save payload', () => {
  const keyA = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-a',
    dksPassword: 'pw1',
    phoneNumber: '5550100',
    masterCode: '1234',
  });
  const keyB = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-b',
    dksPassword: 'pw1',
    phoneNumber: '5550100',
    masterCode: '1234',
  });

  // Discover under keyA selects single matched system sys-A.
  const discoveredA = createDkCloudDiscoveryState(keyA, [
    sampleSystem({ id: 'sys-A', matched: true }),
  ]);
  assert.equal(activeDkCloudDiscovery(discoveredA, keyA)?.selectedId, 'sys-A');

  // Changing user to keyB drops the visible discovery AND selection.
  assert.equal(activeDkCloudDiscovery(discoveredA, keyB), null);
  const selectedAfterChange = dkCloudSelectedIdForSave({
    discovery: discoveredA,
    currentKey: keyB,
    savedEnabled: false,
    savedEntrySystemId: null,
  });
  assert.equal(selectedAfterChange, null);
  const addBodyAfterChange = addGatePayload(
    {
      ...EMPTY_GATE_LINK_FORM,
      phoneNumber: '5550100',
      masterCode: '1234',
      dksUser: 'user-b',
      dksPassword: 'pw1',
    },
    'dks_cellular',
    {},
    'series30',
    {
      dkCloud: {
        dkCloudEnabled: true,
        dkCloudEntrySystemId: selectedAfterChange,
      },
    },
  );
  assert.equal('dkCloudEnabled' in addBodyAfterChange, false);
  assert.equal('dkCloudEntrySystemId' in addBodyAfterChange, false);

  // Late response for keyA arriving while inputs are keyB is ignored.
  assert.equal(activeDkCloudDiscovery(discoveredA, keyB), null);

  // Failed discovery (cleared to null) on an enabled gate falls back only to saved binding,
  // producing no rebind overlay.
  const selectedAfterFailure = dkCloudSelectedIdForSave({
    discovery: null,
    currentKey: keyB,
    savedEnabled: true,
    savedEntrySystemId: 'saved-1',
  });
  assert.equal(selectedAfterFailure, 'saved-1');
  assert.equal(
    resolveDkCloudSaveOverlay({
      savedEnabled: true,
      savedEntrySystemId: 'saved-1',
      nextEnabled: true,
      nextEntrySystemId: selectedAfterFailure,
      targetSupportsDkCloud: true,
    }),
    undefined,
  );
});

test('reduceDkCloudSetupState ignores out-of-order answers and drops selection on input change or failure', () => {
  const keyA = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-a',
    dksPassword: 'pw1',
    phoneNumber: '5550100',
    masterCode: '1234',
  });
  const keyB = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-b',
    dksPassword: 'pw1',
    phoneNumber: '5550100',
    masterCode: '1234',
  });

  // Start request 1 under keyA, then change input A -> B -> A and start request 2.
  let state = initialDkCloudSetupState(true, keyA);
  state = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 1, key: keyA });

  state = reduceDkCloudSetupState(state, { type: 'inputsChanged', currentKey: keyB });
  assert.equal(state.discovering, false);
  assert.equal(state.discovery, null);

  // Returning to keyA does NOT revive request 1; its seq is stale.
  state = reduceDkCloudSetupState(state, { type: 'inputsChanged', currentKey: keyA });
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: 1,
    key: keyA,
    systems: [sampleSystem({ id: 'sys-A-old', matched: true })],
  });
  assert.equal(state.discovery, null);

  // Start request 2 (same keyA) and request 3 (same keyA); request 3 resolves first.
  state = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 2, key: keyA });
  state = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 3, key: keyA });
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: 3,
    key: keyA,
    systems: [sampleSystem({ id: 'sys-A-new', matched: true })],
  });
  assert.equal(state.discovery?.selectedId, 'sys-A-new');
  assert.equal(state.discovering, false);

  // Starting a new discovery clears the old provisional selection immediately.
  const restarted = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 99, key: keyA });
  assert.equal(restarted.discovery, null);
  assert.equal(
    dkCloudSelectedIdForSave({
      discovery: restarted.discovery,
      currentKey: restarted.currentKey,
      savedEnabled: false,
      savedEntrySystemId: null,
    }),
    null,
  );
  assert.deepEqual(
    resolveDkCloudSaveOverlay({
      savedEnabled: false,
      savedEntrySystemId: null,
      nextEnabled: true,
      nextEntrySystemId: dkCloudSelectedIdForSave({
        discovery: restarted.discovery,
        currentKey: restarted.currentKey,
        savedEnabled: false,
        savedEntrySystemId: null,
      }),
      targetSupportsDkCloud: true,
    }),
    { dkCloudEnabled: true, dkCloudEntrySystemId: null },
  );

  // Same-key stale success and stale failure for seq 2 are both ignored.
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: 2,
    key: keyA,
    systems: [sampleSystem({ id: 'sys-A-stale', matched: true })],
  });
  assert.equal(state.discovery?.selectedId, 'sys-A-new');
  state = reduceDkCloudSetupState(state, {
    type: 'discoverError',
    seq: 2,
    key: keyA,
    error: 'Late error',
  });
  assert.equal(state.discovery?.selectedId, 'sys-A-new');
  assert.equal(state.error, '');

  // validationError clears discovery and stops discovering in one transition.
  state = reduceDkCloudSetupState(state, {
    type: 'validationError',
    error: 'Enter a DKS user first.',
  });
  assert.equal(state.discovery, null);
  assert.equal(state.discovering, false);
  assert.equal(state.error, 'Enter a DKS user first.');

  // A new request that fails clears discovery and selection.
  state = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 4, key: keyA });
  state = reduceDkCloudSetupState(state, {
    type: 'discoverError',
    seq: 4,
    key: keyA,
    error: 'Portal unavailable',
  });
  assert.equal(state.discovery, null);
  assert.equal(state.error, 'Portal unavailable');
  assert.equal(
    dkCloudSelectedIdForSave({
      discovery: state.discovery,
      currentKey: state.currentKey,
      savedEnabled: false,
      savedEntrySystemId: null,
    }),
    null,
  );
});

test('reduceDkCloudSetupState off then on with sidecar off restores saved binding with no overlay', () => {
  const key = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-a',
    dksPassword: '',
    masterCode: '',
  });
  const controls = dkCloudControlsState({
    cloudWebEnabled: false,
    dkCloudEnabled: true,
    supportsDkCloud: true,
  });
  assert.equal(controls.canDisable, true);
  assert.equal(controls.canFind, false);

  let state = initialDkCloudSetupState(true, key);
  // Switch is enabled to turn a saved-on gate off even when sidecar is off.
  assert.equal(
    dkCloudSwitchDisabled({
      enabled: state.enabled,
      savedEnabled: true,
      canEnable: controls.canEnable,
      canDisable: controls.canDisable,
    }),
    false,
  );

  state = reduceDkCloudSetupState(state, { type: 'toggle', enabled: false });
  assert.equal(state.enabled, false);
  assert.equal(state.discovery, null);

  // Switch stays enabled to turn a saved-on gate back on before saving.
  assert.equal(
    dkCloudSwitchDisabled({
      enabled: state.enabled,
      savedEnabled: true,
      canEnable: controls.canEnable,
      canDisable: controls.canDisable,
    }),
    false,
  );
  // A gate NOT saved on cannot be turned on when sidecar is off.
  assert.equal(
    dkCloudSwitchDisabled({
      enabled: false,
      savedEnabled: false,
      canEnable: false,
      canDisable: false,
    }),
    true,
  );

  state = reduceDkCloudSetupState(state, { type: 'toggle', enabled: true });
  assert.equal(state.enabled, true);

  const selectedAfterOffOn = dkCloudSelectedIdForSave({
    discovery: state.discovery,
    currentKey: state.currentKey,
    savedEnabled: true,
    savedEntrySystemId: 'saved-1',
  });
  assert.equal(selectedAfterOffOn, 'saved-1');
  assert.equal(
    resolveDkCloudSaveOverlay({
      savedEnabled: true,
      savedEntrySystemId: 'saved-1',
      nextEnabled: state.enabled,
      nextEntrySystemId: selectedAfterOffOn,
      targetSupportsDkCloud: true,
    }),
    undefined,
  );
});

test('sidecarUnavailable clears hidden enable/rebind selections while preserving saved binding and disable', () => {
  const key = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-a',
    dksPassword: 'pw1',
    masterCode: '',
  });

  // Disabled gate with a staged enable + discovered system: sidecar loss resets both.
  let disabledGate = initialDkCloudSetupState(true, key);
  disabledGate = reduceDkCloudSetupState(disabledGate, { type: 'discoverStart', seq: 1, key });
  disabledGate = reduceDkCloudSetupState(disabledGate, {
    type: 'discoverSuccess',
    seq: 1,
    key,
    systems: [sampleSystem({ id: 'sys-new', matched: true })],
  });
  disabledGate = reduceDkCloudSetupState(disabledGate, {
    type: 'sidecarUnavailable',
    savedEnabled: false,
  });
  assert.equal(disabledGate.enabled, false);
  assert.equal(disabledGate.discovery, null);
  assert.equal(
    resolveDkCloudSaveOverlay({
      savedEnabled: false,
      savedEntrySystemId: null,
      nextEnabled: disabledGate.enabled,
      nextEntrySystemId: dkCloudSelectedIdForSave({
        discovery: disabledGate.discovery,
        currentKey: disabledGate.currentKey,
        savedEnabled: false,
        savedEntrySystemId: null,
      }),
      targetSupportsDkCloud: true,
    }),
    undefined,
  );

  // Enabled gate with a staged rebind: sidecar loss drops hidden rebind and keeps saved binding.
  let enabledGate = initialDkCloudSetupState(true, key);
  enabledGate = reduceDkCloudSetupState(enabledGate, { type: 'discoverStart', seq: 1, key });
  enabledGate = reduceDkCloudSetupState(enabledGate, {
    type: 'discoverSuccess',
    seq: 1,
    key,
    systems: [sampleSystem({ id: 'sys-rebind', matched: true })],
  });
  enabledGate = reduceDkCloudSetupState(enabledGate, {
    type: 'sidecarUnavailable',
    savedEnabled: true,
  });
  assert.equal(enabledGate.enabled, true);
  assert.equal(enabledGate.discovery, null);
  assert.equal(
    resolveDkCloudSaveOverlay({
      savedEnabled: true,
      savedEntrySystemId: 'saved-1',
      nextEnabled: enabledGate.enabled,
      nextEntrySystemId: dkCloudSelectedIdForSave({
        discovery: enabledGate.discovery,
        currentKey: enabledGate.currentKey,
        savedEnabled: true,
        savedEntrySystemId: 'saved-1',
      }),
      targetSupportsDkCloud: true,
    }),
    undefined,
  );

  // Enabled gate toggled off before sidecar loss keeps the pending disable.
  enabledGate = reduceDkCloudSetupState(enabledGate, { type: 'toggle', enabled: false });
  enabledGate = reduceDkCloudSetupState(enabledGate, {
    type: 'sidecarUnavailable',
    savedEnabled: true,
  });
  assert.equal(enabledGate.enabled, false);
});

test('toggle(off -> on) and inputsChanged(A -> B -> A) preserve discovery, and reconcile suppresses cleared-selection notice when hidden', () => {
  const keyA = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-a',
    dksPassword: 'pw1',
    masterCode: '',
  });
  const keyB = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'user-b',
    dksPassword: 'pw1',
    masterCode: '',
  });

  // Start with an active selection under keyA.
  let base = initialDkCloudSetupState(true, keyA);
  base = reduceDkCloudSetupState(base, {
    type: 'discoverStart',
    seq: 1,
    key: keyA,
    revision: 'r1',
  });
  base = reduceDkCloudSetupState(base, {
    type: 'discoverSuccess',
    seq: 1,
    key: keyA,
    systems: [sampleSystem({ id: 'sys-a', matched: true })],
  });
  assert.equal(activeDkCloudDiscovery(base.discovery, keyA)?.selectedId, 'sys-a');

  // toggle off -> on preserves discovery.
  let toggled = reduceDkCloudSetupState(base, { type: 'toggle', enabled: false });
  assert.equal(toggled.enabled, false);
  assert.equal(toggled.discovery?.selectedId, 'sys-a');
  toggled = reduceDkCloudSetupState(toggled, { type: 'toggle', enabled: true });
  assert.equal(toggled.enabled, true);
  assert.equal(activeDkCloudDiscovery(toggled.discovery, keyA)?.selectedId, 'sys-a');

  // inputsChanged A -> B -> A hides under B and restores under A.
  let changed = reduceDkCloudSetupState(base, { type: 'inputsChanged', currentKey: keyB });
  assert.equal(activeDkCloudDiscovery(changed.discovery, changed.currentKey), null);
  changed = reduceDkCloudSetupState(changed, { type: 'inputsChanged', currentKey: keyA });
  assert.equal(activeDkCloudDiscovery(changed.discovery, changed.currentKey)?.selectedId, 'sys-a');

  // Reconcile revision change while switched off suppresses the cleared-selection notice.
  const offState = reduceDkCloudSetupState(base, { type: 'toggle', enabled: false });
  const offReconciled = reduceDkCloudSetupState(offState, {
    type: 'reconcile',
    currentKey: keyA,
    prevSavedEnabled: false,
    nextSavedEnabled: false,
    prevRevision: 'r1',
    nextRevision: 'r2',
  });
  assert.equal(offReconciled.discovery, null);
  assert.equal(offReconciled.notice, '');

  // Reconcile revision change after inputs changed (hidden discovery) suppresses the notice.
  const movedState = reduceDkCloudSetupState(base, { type: 'inputsChanged', currentKey: keyB });
  const movedReconciled = reduceDkCloudSetupState(movedState, {
    type: 'reconcile',
    currentKey: keyB,
    prevSavedEnabled: false,
    nextSavedEnabled: false,
    prevRevision: 'r1',
    nextRevision: 'r2',
  });
  assert.equal(movedReconciled.discovery, null);
  assert.equal(movedReconciled.notice, '');

  // Reconcile revision change while enabled with active selection DOES emit the notice.
  const activeReconciled = reduceDkCloudSetupState(base, {
    type: 'reconcile',
    currentKey: keyA,
    prevSavedEnabled: false,
    nextSavedEnabled: false,
    prevRevision: 'r1',
    nextRevision: 'r2',
  });
  assert.equal(activeReconciled.discovery, null);
  assert.equal(
    activeReconciled.notice,
    'The gate connection changed. Your DK Cloud entry system selection was cleared.',
  );
});

test('trackerSyncNote reflects whether DK Cloud sends Tracker switches', () => {
  assert.equal(trackerSyncNote(true), 'These switches are sent with the next DK Cloud send.');
  assert.equal(trackerSyncNote(false), 'Saved for this page only, not sent to the gate.');
  assert.equal(trackerSyncNote(undefined), 'Saved for this page only, not sent to the gate.');
});

test('dkCloudDiscoveryKey changes when any discovery input changes so stale results are dropped', () => {
  const base = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'demo-user',
    dksPassword: 'pw1',
    phoneNumber: '5550100',
    dksPhone: '',
    masterCode: '1234',
  });
  assert.notEqual(
    dkCloudDiscoveryKey({
      connType: 'dks_voip',
      dksUser: 'demo-user',
      dksPassword: 'pw1',
      phoneNumber: '5550100',
      dksPhone: '',
      masterCode: '1234',
    }),
    base,
  );
  assert.notEqual(
    dkCloudDiscoveryKey({
      connType: 'dks_cellular',
      dksUser: 'other-user',
      dksPassword: 'pw1',
      phoneNumber: '5550100',
      dksPhone: '',
      masterCode: '1234',
    }),
    base,
  );
  assert.notEqual(
    dkCloudDiscoveryKey({
      connType: 'dks_cellular',
      dksUser: 'demo-user',
      dksPassword: 'pw2',
      phoneNumber: '5550100',
      dksPhone: '',
      masterCode: '1234',
    }),
    base,
  );
  assert.notEqual(
    dkCloudDiscoveryKey({
      connType: 'dks_cellular',
      dksUser: 'demo-user',
      dksPassword: 'pw1',
      phoneNumber: '5550199',
      dksPhone: '',
      masterCode: '1234',
    }),
    base,
  );
  assert.notEqual(
    dkCloudDiscoveryKey({
      connType: 'dks_cellular',
      dksUser: 'demo-user',
      dksPassword: 'pw1',
      phoneNumber: '5550100',
      dksPhone: '5550200',
      masterCode: '1234',
    }),
    base,
  );
  assert.notEqual(
    dkCloudDiscoveryKey({
      connType: 'dks_cellular',
      dksUser: 'demo-user',
      dksPassword: 'pw1',
      phoneNumber: '5550100',
      dksPhone: '',
      masterCode: '5678',
    }),
    base,
  );
});

test('selectInitialDkCloudSystem preselects only a single matched entry system', () => {
  assert.equal(selectInitialDkCloudSystem([]), '');
  assert.equal(selectInitialDkCloudSystem([sampleSystem({ matched: false })]), '');
  assert.equal(selectInitialDkCloudSystem([sampleSystem({ id: 'only', matched: true })]), 'only');
  assert.equal(
    selectInitialDkCloudSystem([
      sampleSystem({ id: 'a', matched: true }),
      sampleSystem({ id: 'b', matched: true }),
    ]),
    '',
  );
  assert.equal(
    selectInitialDkCloudSystem([
      sampleSystem({ id: 'unmatched', matched: false }),
      sampleSystem({ id: 'matched', matched: true }),
    ]),
    'matched',
  );
});

test('cloudSnapshotReasonLabel and formatSnapshotRestoreSummary surface notRestored clearly', () => {
  assert.equal(cloudSnapshotReasonLabel('pre_apply'), 'Before a send');
  assert.equal(cloudSnapshotReasonLabel('pre_overwrite'), 'Before an overwrite');

  assert.deepEqual(
    formatSnapshotRestoreSummary({
      restored: ['Resident 101', 'Resident 102'],
      notRestored: [],
    }),
    {
      restoredCount: 2,
      notRestoredCount: 0,
      headline: 'Restored 2 items into the working copy.',
    },
  );
  assert.deepEqual(
    formatSnapshotRestoreSummary({
      restored: ['Resident 101'],
      notRestored: ['Vendor 205: note was not restored.'],
    }),
    {
      restoredCount: 1,
      notRestoredCount: 1,
      headline: 'Restored 1 item into the working copy (1 not restored).',
    },
  );
});
