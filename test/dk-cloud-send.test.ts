import assert from 'node:assert/strict';
import test from 'node:test';
import { applyGateEventDecision, type GateBindingEvent } from '../src/gate-data.ts';
import {
  createEditModel,
  reduceEditModel,
  requestBody,
  shownValues,
} from '../src/lib/form-edits.ts';
import {
  accountFenceMessage,
  activeAccountFenceLabel,
  advanceCheckJobWatch,
  type CheckJobWatch,
  buildSendBody,
  canLocalSerialSend,
  formatCloudConflict,
  formatJobTitle,
  gateActionAvailability,
  INITIAL_SERIAL_TRANSFER_STATE,
  isConfirmationStale,
  jobIdentity,
  resetCopy,
  resolveJobRecovery,
  resolveSendDialogFence,
  resolveSerialPreviewAction,
  sendSummaryCopy,
  serialProgressLabel,
  serialTransferReducer,
  splitSendBlockers,
  webSerialSendAllowed,
  workingCopyState,
} from '../src/lib/send-state.ts';
import { initialDkCloudSetupState, reduceDkCloudSetupState } from '../src/lib/shared.ts';
import type { GateCapabilities, SendBlocker, SendChange } from '../src/types.ts';

const SAMPLE_CONFLICT = {
  id: 'c1',
  kind: 'resident' as const,
  file: 'names.bin',
  field: 'Name',
  key: '0001',
  label: 'Dir 0001',
  base: 'A',
  gate: 'B',
  mine: 'C',
};

const SAMPLE_CHANGE: SendChange = {
  key: 'dir:0001',
  label: 'Dir 0001',
  change: 'changed',
  fields: [{ field: 'Name', from: 'Alpha', to: 'Beta' }],
};

test('workingCopyState and gateActionAvailability handle pending DK Cloud flags separately from edited', () => {
  const clean = workingCopyState({
    exists: true,
    edited: false,
    conflicts: [],
  });
  assert.equal(clean.needsSend, false);
  assert.equal(clean.label, 'matches the gate');
  assert.deepEqual(
    gateActionAvailability({ workingCopy: clean, hasWorkingCopy: true, running: false }),
    { canSend: false, canReset: false },
  );

  const reconcile = workingCopyState({
    exists: true,
    edited: false,
    portalReconcilePending: true,
    conflicts: [],
  });
  assert.equal(reconcile.needsSend, true);
  assert.notEqual(reconcile.label, 'matches the gate');
  assert.deepEqual(
    gateActionAvailability({ workingCopy: reconcile, hasWorkingCopy: true, running: false }),
    { canSend: true, canReset: false },
  );

  const nonBinary = workingCopyState({
    exists: true,
    edited: false,
    nonBinaryPending: true,
    conflicts: [],
  });
  assert.equal(nonBinary.needsSend, true);
  assert.notEqual(nonBinary.label, 'matches the gate');
  assert.deepEqual(
    gateActionAvailability({ workingCopy: nonBinary, hasWorkingCopy: true, running: false }),
    { canSend: true, canReset: false },
  );

  const edited = workingCopyState({
    exists: true,
    edited: true,
    conflicts: [],
  });
  assert.equal(edited.needsSend, true);
  assert.deepEqual(
    gateActionAvailability({ workingCopy: edited, hasWorkingCopy: true, running: false }),
    { canSend: true, canReset: true },
  );

  const conflicted = workingCopyState({
    exists: true,
    edited: false,
    portalReconcilePending: true,
    conflicts: [SAMPLE_CONFLICT],
  });
  assert.deepEqual(
    gateActionAvailability({ workingCopy: conflicted, hasWorkingCopy: true, running: false }),
    { canSend: false, canReset: true },
  );
  assert.deepEqual(
    gateActionAvailability({ workingCopy: edited, hasWorkingCopy: true, running: true }),
    { canSend: false, canReset: false },
  );
});

test('splitSendBlockers separates board_profile and dk_cloud blockers', () => {
  const empty = splitSendBlockers([]);
  assert.equal(empty.hasAny, false);
  assert.equal(empty.boardProfile.length, 0);
  assert.equal(empty.dkCloud.length, 0);

  const blockers: SendBlocker[] = [
    {
      source: 'board_profile',
      code: 'PROFILE_LIMIT',
      message: 'Blocked by board profile',
      change: SAMPLE_CHANGE,
    },
    {
      source: 'dk_cloud',
      code: 'PORTAL_UNSUPPORTED',
      message: 'Portal cannot apply this change',
    },
    {
      source: 'dk_cloud',
      code: 'PORTAL_FIELD_LOCKED',
      message: 'Field locked in DK Cloud',
      change: { ...SAMPLE_CHANGE, key: 'dir:0002', label: 'Dir 0002' },
    },
  ];
  const split = splitSendBlockers(blockers);
  assert.equal(split.hasAny, true);
  assert.equal(split.boardProfile.length, 1);
  assert.equal(split.boardProfile[0]?.message, 'Blocked by board profile');
  assert.equal(split.boardProfile[0]?.change?.key, 'dir:0001');
  assert.equal(split.dkCloud.length, 2);
  assert.equal(split.dkCloud[0]?.message, 'Portal cannot apply this change');
  assert.equal(split.dkCloud[0]?.change, undefined);
  assert.equal(split.dkCloud[1]?.change?.key, 'dir:0002');
});

test('buildSendBody sends expectedDiffHash for both normal Send and Overwrite', () => {
  const hash = 'a'.repeat(64);
  assert.deepEqual(buildSendBody({ diffHash: hash }), {
    confirm: true,
    expectedDiffHash: hash,
  });
  assert.deepEqual(buildSendBody({ diffHash: hash }, { forceOverwrite: true }), {
    confirm: true,
    forceOverwrite: true,
    expectedDiffHash: hash,
  });
});

test('resetCopy keeps pending DK Cloud flags clear and never claims match when pending', () => {
  const clean = resetCopy({ portalReconcilePending: false, nonBinaryPending: false });
  assert.match(clean.doneMessage, /reset to the gate/i);

  const reconcile = resetCopy({ portalReconcilePending: true, nonBinaryPending: false });
  assert.match(reconcile.body, /pending DK Cloud send/i);
  assert.match(reconcile.doneMessage, /pending DK Cloud send/i);
  assert.doesNotMatch(reconcile.doneMessage, /matches the gate/i);

  const both = resetCopy({ portalReconcilePending: true, nonBinaryPending: true });
  assert.match(both.body, /pending DK Cloud send/i);
  assert.match(both.body, /Tracker settings/i);
  assert.match(both.doneMessage, /still need to be sent/i);
  assert.doesNotMatch(both.doneMessage, /reset to the gate/i);
});

test('resolveJobRecovery maps each recovery action and hides Overwrite from non-admins', () => {
  assert.equal(resolveJobRecovery({ state: 'done', recovery: 'retry' }, true), null);
  assert.equal(resolveJobRecovery({ state: 'failed' }, true), null);

  const owAdmin = resolveJobRecovery(
    {
      state: 'failed',
      recovery: 'overwrite',
      conflicts: [{ kind: 'resident', directoryCode: '0042', fields: ['phone1', 'name'] }],
    },
    true,
  );
  assert.ok(owAdmin);
  assert.equal(owAdmin.showOverwrite, true);
  assert.equal(owAdmin.showRetry, false);
  assert.equal(owAdmin.showPortalLink, false);
  assert.equal(owAdmin.showPull, false);
  assert.match(owAdmin.instruction, /DK Cloud/i);
  assert.match(owAdmin.instruction, /clock/i);
  assert.deepEqual(owAdmin.conflictLines, ['resident 0042: phone1, name']);

  const owUser = resolveJobRecovery({ state: 'failed', recovery: 'overwrite' }, false);
  assert.ok(owUser);
  assert.equal(owUser.showOverwrite, false);

  const retryAdmin = resolveJobRecovery({ state: 'failed', recovery: 'retry' }, true);
  assert.ok(retryAdmin);
  assert.equal(retryAdmin.showRetry, true);
  assert.equal(retryAdmin.showOverwrite, false);

  const retryUser = resolveJobRecovery({ state: 'failed', recovery: 'retry' }, false);
  assert.ok(retryUser);
  assert.equal(retryUser.showRetry, false);
  assert.equal(retryUser.showOverwrite, false);
  assert.equal(retryUser.instruction, 'Ask a gate admin to send again.');

  const repair = resolveJobRecovery({ state: 'failed', recovery: 'repair_in_portal' }, true);
  assert.ok(repair);
  assert.equal(repair.showPortalLink, true);
  assert.equal(repair.showOverwrite, false);
  // Some of these refusals are fixed in this app, so only the server's message may name the place.
  assert.doesNotMatch(repair.instruction, /in DK Cloud/);

  const pull = resolveJobRecovery({ state: 'failed', recovery: 'check_pull' }, false);
  assert.ok(pull);
  assert.equal(pull.showPull, true);
  assert.equal(pull.showRetry, false);
  assert.equal(pull.showOverwrite, false);

  const nowMs = Date.parse('2027-01-01T15:00:00.000Z');
  const fenceIso = '2027-01-01T15:10:00.000Z';
  const expectedFenceLabel = activeAccountFenceLabel(fenceIso, nowMs);
  assert.ok(expectedFenceLabel);
  assert.equal(activeAccountFenceLabel('2027-01-01T14:59:00.000Z', nowMs), null);
  assert.equal(activeAccountFenceLabel(undefined, nowMs), null);
  assert.equal(
    accountFenceMessage(expectedFenceLabel),
    `The last send may still be running. You can send again or pull residents at ${expectedFenceLabel}.`,
  );

  const pullFenced = resolveJobRecovery(
    {
      state: 'failed',
      recovery: 'check_pull',
      accountFenceUntil: fenceIso,
    },
    true,
    nowMs,
  );
  assert.ok(pullFenced);
  assert.equal(pullFenced.showPull, true);
  assert.equal(pullFenced.pullDisabled, true);
  assert.equal(pullFenced.showRetry, true);
  assert.equal(pullFenced.retryDisabled, true);
  assert.equal(pullFenced.instruction, accountFenceMessage(expectedFenceLabel));
  assert.doesNotMatch(pullFenced.instruction, /CLOUD_/);

  const pullFencedUser = resolveJobRecovery(
    {
      state: 'failed',
      recovery: 'check_pull',
      accountFenceUntil: fenceIso,
    },
    false,
    nowMs,
  );
  assert.ok(pullFencedUser);
  assert.equal(pullFencedUser.showPull, true);
  assert.equal(pullFencedUser.pullDisabled, true);
  assert.equal(pullFencedUser.showRetry, false);
  assert.equal(pullFencedUser.instruction, accountFenceMessage(expectedFenceLabel));

  const pullReadyAdmin = resolveJobRecovery(
    {
      state: 'failed',
      recovery: 'check_pull',
      accountFenceUntil: '2027-01-01T14:59:00.000Z',
    },
    true,
    nowMs,
  );
  assert.ok(pullReadyAdmin);
  assert.equal(pullReadyAdmin.showPull, true);
  assert.equal(pullReadyAdmin.showRetry, true);
  assert.match(pullReadyAdmin.instruction, /Send again/i);
  assert.match(pullReadyAdmin.instruction, /Pull residents/i);

  const pullReadyUser = resolveJobRecovery(
    {
      state: 'failed',
      recovery: 'check_pull',
      accountFenceUntil: '2027-01-01T14:59:00.000Z',
    },
    false,
    nowMs,
  );
  assert.ok(pullReadyUser);
  assert.equal(pullReadyUser.showPull, true);
  assert.equal(pullReadyUser.showRetry, false);

  const partialCheckPull = resolveJobRecovery(
    {
      state: 'failed',
      errorCode: 'CLOUD_PARTIAL_APPLY',
      recovery: 'check_pull',
      accountFenceUntil: '2027-01-01T14:59:00.000Z',
      conflicts: [{ kind: 'resident', directoryCode: '0007', fields: ['name'] }],
    },
    true,
    nowMs,
  );
  assert.ok(partialCheckPull);
  assert.equal(partialCheckPull.showPull, true);
  assert.equal(partialCheckPull.showRetry, false);
  assert.equal(partialCheckPull.showOverwrite, false);
  assert.deepEqual(partialCheckPull.conflictLines, ['resident 0007: name']);
  assert.equal(
    partialCheckPull.instruction,
    'Pull residents to check what the gate holds before sending.',
  );

  // earlierSendArrivedChangesLeft decides confirmation prompt regardless of errorCode/recovery.
  const confirmAdmin = resolveJobRecovery(
    { state: 'failed', sendResult: 'earlierSendArrivedChangesLeft' },
    true,
    nowMs,
  );
  assert.ok(confirmAdmin);
  assert.equal(confirmAdmin.showRetry, true);
  assert.equal(confirmAdmin.showOverwrite, false);
  assert.equal(confirmAdmin.showPull, false);
  assert.equal(confirmAdmin.showPortalLink, false);
  assert.equal(confirmAdmin.instruction, '');

  const confirmUser = resolveJobRecovery(
    { state: 'failed', sendResult: 'earlierSendArrivedChangesLeft' },
    false,
    nowMs,
  );
  assert.ok(confirmUser);
  assert.equal(confirmUser.showRetry, false);
  assert.equal(confirmUser.showOverwrite, false);
  assert.equal(confirmUser.showPull, false);
  assert.doesNotMatch(confirmUser.instruction, /overwrite|conflict|sent/i);

  // Without sendResult, failed CLOUD_STATE_CONFLICT with no recovery returns null (as before).
  assert.equal(
    resolveJobRecovery({ state: 'failed', errorCode: 'CLOUD_STATE_CONFLICT' }, true, nowMs),
    null,
  );
});

test('formatJobTitle maps sendResult headings and preserves default send headings', () => {
  assert.equal(formatJobTitle('send', 'done'), 'Sent to gate');
  assert.equal(
    formatJobTitle('send', 'done', 'earlierSendArrived'),
    'The last send had arrived. Nothing more to send.',
  );
  assert.equal(
    formatJobTitle('send', 'failed', 'earlierSendArrivedChangesLeft'),
    'The last send had arrived. Changes are still waiting.',
  );
  assert.equal(formatJobTitle('send', 'failed', 'stoppedBeforeSend'), 'Nothing was sent');
  assert.equal(formatJobTitle('send', 'failed'), 'Sending to gate');
});

test('sendSummaryCopy makes clock, override, and post-send check conditional under checkGateFirst', () => {
  const normal = sendSummaryCopy(false);
  assert.doesNotMatch(normal.clockWarning, /^If the changes are sent/);
  assert.doesNotMatch(normal.overrideHistory, /^If the changes are sent/);
  assert.doesNotMatch(normal.cloudOverwrite, /^If the changes are sent/);
  assert.doesNotMatch(normal.postSendCheck, /^If the changes are sent/);

  const checkFirst = sendSummaryCopy(true);
  assert.match(checkFirst.clockWarning, /^If the changes are sent,/);
  assert.match(checkFirst.physicalGate, /^If the changes are sent,/);
  assert.match(checkFirst.postSendCheck, /^If the changes are sent,/);
  assert.match(checkFirst.overrideHistory, /^If the changes are sent,/);
  assert.match(checkFirst.cloudOverwrite, /^If the changes are sent,/);
  assert.doesNotMatch(checkFirst.cloudOverwrite, /clock|full transfer/i);
  assert.doesNotMatch(normal.cloudOverwrite, /clock|full transfer/i);
});

test('resolveSendDialogFence auto-unlocks CLOUD_OPERATION_FENCED at expiry and keeps other blockers', () => {
  const fenceIso = '2027-01-01T15:10:00.000Z';
  const beforeMs = Date.parse('2027-01-01T15:09:59.000Z');
  const atMs = Date.parse(fenceIso);
  const fencedBlocker: SendBlocker = {
    source: 'dk_cloud',
    code: 'CLOUD_OPERATION_FENCED',
    message: 'A DK Cloud operation is currently active.',
  };
  const otherBlocker: SendBlocker = {
    source: 'board_profile',
    code: 'PROFILE_LIMIT',
    message: 'Blocked by board profile',
  };

  // Real combined API preview: CLOUD_OPERATION_FENCED + accountFenceUntil.
  const before = resolveSendDialogFence(
    { sendBlockers: [fencedBlocker], accountFenceUntil: fenceIso },
    beforeMs,
  );
  assert.ok(before.fenceLabel);
  assert.deepEqual(before.sendBlockers, []);
  assert.equal(before.actionDisabled, true);

  const atExpiry = resolveSendDialogFence(
    { sendBlockers: [fencedBlocker], accountFenceUntil: fenceIso },
    atMs,
  );
  assert.equal(atExpiry.fenceLabel, null);
  assert.deepEqual(atExpiry.sendBlockers, []);
  assert.equal(atExpiry.actionDisabled, false);

  // Other blockers remain rendered and keep Send disabled even after expiry.
  const withOther = resolveSendDialogFence(
    { sendBlockers: [fencedBlocker, otherBlocker], accountFenceUntil: fenceIso },
    atMs,
  );
  assert.equal(withOther.fenceLabel, null);
  assert.deepEqual(withOther.sendBlockers, [otherBlocker]);
  assert.equal(withOther.actionDisabled, true);

  // Missing or invalid accountFenceUntil fails closed (keeps CLOUD_OPERATION_FENCED).
  const missingFence = resolveSendDialogFence({ sendBlockers: [fencedBlocker] }, atMs);
  assert.equal(missingFence.fenceLabel, null);
  assert.deepEqual(missingFence.sendBlockers, [fencedBlocker]);
  assert.equal(missingFence.actionDisabled, true);
});

test('formatCloudConflict omits empty directoryCode and fields', () => {
  assert.equal(
    formatCloudConflict({ kind: 'setting', directoryCode: '   ', fields: ['entryCodeDigits'] }),
    'setting: entryCodeDigits',
  );
  assert.equal(formatCloudConflict({ kind: 'schedule', fields: [] }), 'schedule');
  assert.equal(
    formatCloudConflict({ kind: 'vendor', directoryCode: '0100', fields: ['name', 'card'] }),
    'vendor 0100: name, card',
  );
});

test('webSerialSendAllowed enforces supportsLocalSerialSend and DK Cloud reason', () => {
  const cloudOff = webSerialSendAllowed(
    { writesEnabled: true, supportsLocalSerialSend: false },
    true,
  );
  assert.equal(cloudOff.allowed, false);
  assert.match(cloudOff.reason ?? '', /DK Cloud/);

  const genericOff = webSerialSendAllowed(
    { writesEnabled: true, supportsLocalSerialSend: false },
    false,
  );
  assert.equal(genericOff.allowed, false);
  assert.doesNotMatch(genericOff.reason ?? '', /DK Cloud/);

  const writesOff = webSerialSendAllowed(
    { writesEnabled: false, supportsLocalSerialSend: true },
    false,
  );
  assert.equal(writesOff.allowed, false);
  assert.ok(writesOff.reason);

  const allowed = webSerialSendAllowed(
    { writesEnabled: true, supportsLocalSerialSend: true },
    false,
  );
  assert.deepEqual(allowed, { allowed: true, reason: null });

  const pendingOnly = workingCopyState({
    exists: true,
    edited: false,
    portalReconcilePending: true,
    nonBinaryPending: true,
    conflicts: [],
  });
  assert.equal(canLocalSerialSend(pendingOnly), false);
  assert.equal(canLocalSerialSend({ edited: true, conflicts: [] }) && allowed.allowed, true);
  assert.equal(canLocalSerialSend({ edited: true, conflicts: [SAMPLE_CONFLICT] }), false);
});

test('Web Serial preview lifecycle: send, clean reload, different edits re-fetch new diff', () => {
  const base = {
    open: true,
    mode: 'send',
    readOnly: false,
    isAdmin: true,
    serialSendAllowed: true,
  };
  // 1. Open dialog with edits -> fetch initial preview.
  assert.equal(
    resolveSerialPreviewAction({
      ...base,
      canSend: true,
      transferActive: false,
      previewConsumed: false,
      hasPreview: false,
    }),
    'fetch',
  );
  // 2. Preview loaded -> keep it.
  assert.equal(
    resolveSerialPreviewAction({
      ...base,
      canSend: true,
      transferActive: false,
      previewConsumed: false,
      hasPreview: true,
    }),
    'keep',
  );
  // 3. Transfer running -> keep (never clear or refetch).
  assert.equal(
    resolveSerialPreviewAction({
      ...base,
      canSend: true,
      transferActive: true,
      previewConsumed: false,
      hasPreview: true,
    }),
    'keep',
  );
  // 4. Send completes while `edited` is still stale -> preview consumed, keep (no 409 refetch).
  assert.equal(
    resolveSerialPreviewAction({
      ...base,
      canSend: true,
      transferActive: false,
      previewConsumed: true,
      hasPreview: false,
    }),
    'keep',
  );
  // 5. Clean reload arrives (`canSend: false`) -> clear (resets previewConsumed).
  assert.equal(
    resolveSerialPreviewAction({
      ...base,
      canSend: false,
      transferActive: false,
      previewConsumed: true,
      hasPreview: false,
    }),
    'clear',
  );
  // 6. Another user stages different edits (`canSend: true`, previewConsumed reset) -> fetch new diff.
  assert.equal(
    resolveSerialPreviewAction({
      ...base,
      canSend: true,
      transferActive: false,
      previewConsumed: false,
      hasPreview: false,
    }),
    'fetch',
  );
});

test('jobIdentity changes when a job is replaced or cleared', () => {
  const conflict = jobIdentity({
    state: 'failed',
    what: 'send',
    startedAt: '2026-12-30T10:00:00Z',
    finishedAt: '2026-12-30T10:00:05Z',
    errorCode: 'CLOUD_STATE_CONFLICT',
    recovery: 'overwrite',
  });
  assert.equal(jobIdentity(null), '');
  assert.equal(jobIdentity({ state: 'idle' }), '');
  assert.notEqual(conflict, '');
  assert.notEqual(
    conflict,
    jobIdentity({
      state: 'failed',
      what: 'send',
      startedAt: '2026-12-30T10:01:00Z',
      finishedAt: '2026-12-30T10:01:05Z',
      errorCode: 'CLOUD_STATE_CONFLICT',
      recovery: 'overwrite',
    }),
  );
});

const SAMPLE_CAPS: GateCapabilities = {
  systemFamily: 'series30',
  allowedConnTypes: ['dks_cellular', 'network_tcp'],
  liveRelays: true,
  fullImageSync: false,
  incrementalTransactions: false,
  serverInitiated: true,
  maxRelays: 19,
  builtInRelays: 3,
  maxDirectorySlots: 3000,
  imageSizeBytes: 131072,
  writesEnabled: true,
  supportsTracker: true,
  supportsElevators: true,
  supportsApb: true,
  supportsAreaCodes: true,
  supportsDirDigits: true,
  supportsHiddenDirectory: true,
  supportsFlashCodes: false,
  supportsCallForward: false,
  supportsDnd: false,
  supportsBoardEmail: false,
  supportsDeviceTypes: false,
  supportsResidentTimeZones: false,
  entryCodeDigits: 4,
  areaCodeModes: [255],
  supportsOutsideLineDigit: true,
  supportsDownloadStamps: true,
  supportsMemPlus: false,
  supportsRelay0: true,
  supportsCards: true,
  supportsSecurityLevels: true,
  supportsDkCloud: true,
  supportsLocalSerialSend: true,
  serialBauds: [9600, 19200],
  localRelays: true,
  manualRelayRefreshOnly: false,
};

test('applyGateEventDecision: equal first ignored, different first / reconnect / later reload all and bump gen', () => {
  const current: GateBindingEvent = {
    connType: 'dks_cellular',
    dkCloudEnabled: false,
    capabilities: SAMPLE_CAPS,
  };
  assert.deepEqual(applyGateEventDecision({ isFirst: true, current, next: current }), {
    ignore: true,
    reloadSession: false,
    reloadData: false,
    bumpGateGen: false,
  });

  const enabled: GateBindingEvent = {
    connType: 'dks_cellular',
    dkCloudEnabled: true,
    capabilities: { ...SAMPLE_CAPS, supportsLocalSerialSend: false },
  };
  assert.deepEqual(applyGateEventDecision({ isFirst: true, current, next: enabled }), {
    ignore: false,
    reloadSession: true,
    reloadData: true,
    bumpGateGen: true,
  });

  // First event after ANY reconnect takes isFirst: false even when binding looks equal (e.g. A -> B rebind).
  assert.deepEqual(applyGateEventDecision({ isFirst: false, current, next: current }), {
    ignore: false,
    reloadSession: true,
    reloadData: true,
    bumpGateGen: true,
  });

  // Later event on same connection also reloads session + working copy and bumps gen.
  assert.deepEqual(applyGateEventDecision({ isFirst: false, current, next: enabled }), {
    ignore: false,
    reloadSession: true,
    reloadData: true,
    bumpGateGen: true,
  });
});

test('isConfirmationStale refuses idle job after gate event and replaced/cleared jobs', () => {
  assert.equal(
    isConfirmationStale({
      originJobKey: '',
      currentJobKey: '',
      originGateGen: 1,
      currentGateGen: 1,
    }),
    false,
  );
  // Idle job + gate event (e.g. connection change or board profile update) -> refused.
  assert.equal(
    isConfirmationStale({
      originJobKey: '',
      currentJobKey: '',
      originGateGen: 1,
      currentGateGen: 2,
    }),
    true,
  );
  // Replaced job with unchanged gate gen -> refused.
  assert.equal(
    isConfirmationStale({
      originJobKey: 'failed|send|a|b|CLOUD_STATE_CONFLICT|overwrite',
      currentJobKey: 'failed|send|c|d|CLOUD_STATE_CONFLICT|overwrite',
      originGateGen: 1,
      currentGateGen: 1,
    }),
    true,
  );
  // Cleared job -> refused.
  assert.equal(
    isConfirmationStale({
      originJobKey: 'failed|send|a|b|CLOUD_STATE_CONFLICT|overwrite',
      currentJobKey: '',
      originGateGen: 1,
      currentGateGen: 1,
    }),
    true,
  );
});

test('hide -> enable DK Cloud elsewhere -> show with idle job ends with Send available', () => {
  const before = {
    connType: 'dks_cellular' as const,
    dkCloudEnabled: false,
    capabilities: SAMPLE_CAPS,
  };
  const afterEnableElsewhere: GateBindingEvent = {
    connType: 'dks_cellular',
    dkCloudEnabled: true,
    capabilities: { ...SAMPLE_CAPS, supportsLocalSerialSend: false },
  };
  // Reconnect delivers isFirst: false; idle job does not suppress reload.
  const decision = applyGateEventDecision({
    isFirst: false,
    current: before,
    next: afterEnableElsewhere,
  });
  assert.equal(decision.reloadSession, true);
  assert.equal(decision.reloadData, true);
  assert.equal(decision.bumpGateGen, true);

  // Reloaded working copy reflects nonBinaryPending from saved Tracker preferences -> Send enabled.
  const reloadedWc = workingCopyState({
    exists: true,
    edited: false,
    nonBinaryPending: true,
    conflicts: [],
  });
  assert.equal(reloadedWc.needsSend, true);
  assert.notEqual(reloadedWc.label, 'matches the gate');
  assert.deepEqual(
    gateActionAvailability({ workingCopy: reloadedWc, hasWorkingCopy: true, running: false }),
    { canSend: true, canReset: false },
  );
});

test('serialTransferReducer: 409 from /begin and VERIFICATION_MISMATCH from /complete never show Complete', () => {
  // 1. 409 SEND_PREVIEW_CHANGED from /begin
  let s = serialTransferReducer(INITIAL_SERIAL_TRANSFER_STATE, { type: 'start' });
  s = serialTransferReducer(s, {
    type: 'fail',
    error: 'Pending changes changed since preview; re-preview before sending.',
  });
  assert.equal(s.status, 'failed');
  assert.equal(s.progress, null);
  assert.equal(s.summary, '');
  assert.match(s.error, /Pending changes changed/);
  assert.equal(serialProgressLabel(s, null), 'Failed');

  // 2. 409 VERIFICATION_MISMATCH from /complete after check pull hit 100%
  s = serialTransferReducer(INITIAL_SERIAL_TRANSFER_STATE, { type: 'start' });
  s = serialTransferReducer(s, { type: 'progress', percent: 100 });
  s = serialTransferReducer(s, {
    type: 'fail',
    error: 'Verification mismatch after send.',
  });
  assert.equal(s.status, 'failed');
  assert.equal(s.progress, null);
  assert.equal(serialProgressLabel(s, null), 'Failed');
  assert.notEqual(serialProgressLabel(s, null), 'Complete');

  // Explicit clearMessages resets to idle and clears error.
  s = serialTransferReducer(s, { type: 'clearMessages' });
  assert.equal(s.status, 'idle');
  assert.equal(s.error, '');

  // Only succeed may show "Complete" / 100%.
  s = serialTransferReducer(s, { type: 'start' });
  s = serialTransferReducer(s, { type: 'succeed', summary: 'Sent and verified.' });
  assert.equal(s.status, 'succeeded');
  assert.equal(s.progress, 100);
  assert.equal(serialProgressLabel(s, null), 'Complete');

  // Live relays read finishes to idle (no hang, no false "Complete").
  s = serialTransferReducer(INITIAL_SERIAL_TRANSFER_STATE, { type: 'start' });
  assert.equal(s.status, 'running');
  s = serialTransferReducer(s, { type: 'finishIdle' });
  assert.equal(s.status, 'idle');
  assert.equal(s.progress, null);
  assert.equal(s.summary, '');
  assert.notEqual(serialProgressLabel(s, null), 'Complete');
});

test('reduceDkCloudSetupState reconcile keeps unsaved toggle and discovery on equal reconnect', () => {
  let state = initialDkCloudSetupState(false, 'dks_cellular|u|p|555|');
  state = reduceDkCloudSetupState(state, { type: 'toggle', enabled: true });
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: state.seq,
    key: state.currentKey,
    systems: [
      {
        id: '123',
        name: 'Main Gate',
        systemPhone: '5551234567',
        permission: 'full',
        status: 'active',
        matched: true,
      },
    ],
  });
  state = reduceDkCloudSetupState(state, { type: 'select', id: '123' });

  // Reconnect with same savedEnabled (false) and same key: unsaved toggle + selection survive!
  const afterReconnect = reduceDkCloudSetupState(state, {
    type: 'reconcile',
    prevSavedEnabled: false,
    nextSavedEnabled: false,
    currentKey: state.currentKey,
  });
  assert.equal(afterReconnect.enabled, true);
  assert.equal(afterReconnect.discovery?.selectedId, '123');

  // Untouched toggle follows server change.
  const untouched = initialDkCloudSetupState(false, 'dks_cellular|u|p|555|');
  const afterEnableElsewhere = reduceDkCloudSetupState(untouched, {
    type: 'reconcile',
    prevSavedEnabled: false,
    nextSavedEnabled: true,
    currentKey: untouched.currentKey,
  });
  assert.equal(afterEnableElsewhere.enabled, true);

  // Changed identity key clears stale discovery.
  const afterKeyChange = reduceDkCloudSetupState(state, {
    type: 'reconcile',
    prevSavedEnabled: false,
    nextSavedEnabled: false,
    currentKey: 'dks_cellular|other_user|p|555|',
  });
  assert.equal(afterKeyChange.discovery, null);
  assert.equal(afterKeyChange.enabled, true);
});

test('advanceCheckJobWatch matches by jobId, settles fast terminal jobs, and reports unknown when replaced or cleared', () => {
  let watch: CheckJobWatch = { jobId: 'job-2', seenRunning: false };

  // Old unrelated finished job present -> unknown so form reloads instead of hanging.
  const unrelated = advanceCheckJobWatch(watch, {
    id: 'job-1',
    state: 'done',
    what: 'residents',
    startedAt: '2026-12-31T00:00:00Z',
    finishedAt: '2026-12-31T00:00:05Z',
  });
  assert.equal(unrelated.outcome, 'unknown');
  assert.equal(unrelated.watch, null);

  // Matching job starts running.
  const running = advanceCheckJobWatch(watch, {
    id: 'job-2',
    state: 'running',
    what: 'residents',
    startedAt: '2026-12-31T00:01:00Z',
  });
  assert.equal(running.outcome, null);
  assert.deepEqual(running.watch, { jobId: 'job-2', seenRunning: true });
  watch = running.watch ?? watch;

  // Cleared to idle after seenRunning -> unknown (never hangs forever).
  const cleared = advanceCheckJobWatch(watch, { state: 'idle' });
  assert.equal(cleared.outcome, 'unknown');
  assert.equal(cleared.watch, null);

  // Matching fast failure settles immediately even when seenRunning is false.
  const fastFail = advanceCheckJobWatch(
    { jobId: 'job-3', seenRunning: false },
    {
      id: 'job-3',
      state: 'failed',
      what: 'residents',
      startedAt: '2026-12-31T00:02:00Z',
      finishedAt: '2026-12-31T00:02:01Z',
    },
  );
  assert.equal(fastFail.outcome, 'saveFailed');
  assert.equal(fastFail.watch, null);

  // Matching fast success settles immediately to saveOk.
  const fastOk = advanceCheckJobWatch(
    { jobId: 'job-4', seenRunning: false },
    {
      id: 'job-4',
      state: 'done',
      what: 'residents',
      startedAt: '2026-12-31T00:03:00Z',
      finishedAt: '2026-12-31T00:03:02Z',
    },
  );
  assert.equal(fastOk.outcome, 'saveOk');
  assert.equal(fastOk.watch, null);
});

test('202 saveOk with blank secret answer preserves newer re-edit even when follow-up GET fails', () => {
  type Shape = {
    dksUser: string;
    dksPassword: string;
    masterCode: string;
    dksPhone: string;
  } & Record<string, unknown>;
  let m = createEditModel<Shape>(
    {
      dksUser: 'old',
      dksPassword: '',
      masterCode: '',
      dksPhone: '5550001111',
    },
    'l1',
  );
  m = reduceEditModel(m, { type: 'edit', key: 'dksUser', value: 'new' });
  m = reduceEditModel(m, { type: 'edit', key: 'dksPassword', value: 'secret1' });
  m = reduceEditModel(m, { type: 'edit', key: 'masterCode', value: '4321' });
  m = reduceEditModel(m, { type: 'submit' });

  // User re-edits dksPhone while the 202 check is running.
  m = reduceEditModel(m, { type: 'edit', key: 'dksPhone', value: '5559998888' });

  // Check succeeds: answer blanks secrets so they are never copied into saved.
  m = reduceEditModel(m, {
    type: 'saveOk',
    answer: { masterCode: '', dksPassword: '' },
    revision: 'l2',
  });
  assert.equal(shownValues(m).dksPassword, '');
  assert.equal(shownValues(m).masterCode, '');
  assert.equal(shownValues(m).dksUser, 'new');
  assert.equal(shownValues(m).dksPhone, '5559998888');
  assert.deepEqual(requestBody(m), { dksPhone: '5559998888' });

  // Follow-up GET fails: newer edit stays and secrets stay blank.
  m = reduceEditModel(m, { type: 'reloadFailed', error: 'offline' });
  assert.equal(shownValues(m).dksPhone, '5559998888');
  assert.equal(shownValues(m).dksPassword, '');
  assert.equal(shownValues(m).masterCode, '');
});
