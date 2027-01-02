import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import { ApiError } from '../src/api.ts';
import {
  shouldApplyJobObservation,
  type GateLoginSaveReply,
  type GateLoginWithHolds,
} from '../src/gate-data.ts';
import { createEditModel, reduceEditModel, shownValues } from '../src/lib/form-edits.ts';
import {
  dkCloudDiscoveryKey,
  dkCloudSelectedIdForSave,
  initialDkCloudSetupState,
  loginFormRequest,
  reduceDkCloudSetupState,
  resolveDkCloudSaveOverlay,
} from '../src/lib/shared.ts';
import { createVersionedResource } from '../src/lib/versioned-resource.ts';
import {
  profileDiffPayload,
  effectiveBoardRevision,
  advanceLoginCheckWatch,
  buildLoginReloadEvent,
  buildLoginSaveRequest,
  buildSavedLoginModel,
  EMPTY_LOGIN_MODEL,
  executeBridgeAssign,
  executeLoginSave,
  executeWebSerialLoginVerify,
  isPreservedUnsupportedSerialBaud,
  LOGIN_SECRET_KEYS,
  loginModelLockedKeys,
  reconcileBridgeAssignChoice,
  reduceLoginModel,
  resolveCheckDroppedNotice,
  selectBridgeStatusForLogin,
  settleBridgeCheckJob,
  settleInFlightSecretHold,
  type LoginModelShape,
} from '../src/settings/gate-login.ts';
import type { BridgeDeviceInfo, GateLogin, Job } from '../src/types.ts';

function sampleLogin(overrides: Partial<GateLoginWithHolds> = {}): GateLoginWithHolds {
  return {
    dksUser: 'demo-user',
    dksPasswordSet: true,
    systemFamily: 'series30',
    connType: 'dks_cellular',
    capabilities: normalizeGateCapabilities({
      systemFamily: 'series30',
      allowedConnTypes: ['dks_cellular', 'dks_voip', 'serial_bridge', 'local_serial'],
      supportsDkCloud: true,
      supportsMemPlus: false,
      supportsLocalSerialSend: true,
      writesEnabled: true,
    }),
    dksPhone: '5550100',
    boardModel: null,
    boardRevision: null,
    memPlus: null,
    relayHolds: [],
    dkCloudEnabled: false,
    dkCloudEntrySystemId: null,
    ...overrides,
  };
}

function sampleBridge(overrides: Partial<BridgeDeviceInfo> = {}): BridgeDeviceInfo {
  return {
    id: 'bridge-1',
    name: 'Gate Bridge',
    displayId: 'BRG1',
    online: true,
    serialReady: true,
    state: 'assigned',
    boardVariant: 'p4-wifi6',
    keySource: 'efuse',
    features: ['wifi'],
    revokedAt: null,
    ...overrides,
  } as BridgeDeviceInfo;
}

function createFakeLoginServer(initial: GateLoginWithHolds, initialRev = 'rev-1') {
  let state: GateLoginWithHolds = structuredClone(initial);
  let revision = initialRev;
  let seq = 1;
  const bumpRev = () => {
    seq += 1;
    revision = `rev-${seq}`;
    return revision;
  };
  const putBodies: Record<string, unknown>[] = [];
  const claimBodies: Record<string, unknown>[] = [];
  let nextPutReply: ((body: Record<string, unknown>) => GateLoginSaveReply) | null = null;
  let failGet = false;
  const pendingGets: Array<{
    resolve: (v: { data: GateLoginWithHolds; revision: string | null }) => void;
    reject: (e: unknown) => void;
    snapshot: { data: GateLoginWithHolds; revision: string };
  }> = [];
  let holdGets = false;

  const resource = createVersionedResource<
    GateLoginWithHolds,
    Record<string, unknown>,
    GateLoginSaveReply
  >({
    load: () => {
      if (failGet) return Promise.reject(new ApiError('Server unavailable', 503, {}));
      const snapshot = { data: structuredClone(state), revision };
      if (holdGets) {
        return new Promise((resolve, reject) => {
          pendingGets.push({ resolve, reject, snapshot });
        });
      }
      return Promise.resolve(snapshot);
    },
    save: (patch, expectedRevision) => {
      putBodies.push({ ...patch, expectedRevision });
      if (expectedRevision !== revision) {
        return Promise.reject(new ApiError('Settings changed', 409, { code: 'SETTINGS_CHANGED' }));
      }
      if (nextPutReply) {
        const reply = nextPutReply({ ...patch, expectedRevision });
        nextPutReply = null;
        return Promise.resolve(reply);
      }
      const nextState: GateLoginWithHolds = {
        ...state,
        ...(typeof patch.dksUser === 'string' ? { dksUser: patch.dksUser } : {}),
        ...(typeof patch.dksPhone === 'string' ? { dksPhone: patch.dksPhone } : {}),
        ...(typeof patch.connType === 'string'
          ? { connType: patch.connType as GateLogin['connType'] }
          : {}),
        ...(patch.boardModel !== undefined
          ? { boardModel: patch.boardModel as GateLogin['boardModel'] }
          : {}),
        ...(patch.boardRevision !== undefined
          ? { boardRevision: patch.boardRevision as GateLogin['boardRevision'] }
          : {}),
        ...(typeof patch.bridgeDevice === 'string'
          ? { bridge: sampleBridge({ id: patch.bridgeDevice }) }
          : {}),
      };
      state = nextState;
      const rev = bumpRev();
      return Promise.resolve({ ...structuredClone(state), changed: true, revision: rev });
    },
    extractData: (reply, prev) => (reply.capabilities ? (reply as GateLoginWithHolds) : prev),
  });

  const postClaim = (body: Record<string, unknown>) => {
    claimBodies.push(body);
    if (body.expectedRevision !== revision) {
      return Promise.reject(new ApiError('Settings changed', 409, { code: 'SETTINGS_CHANGED' }));
    }
    const bridge = sampleBridge({
      id: `claimed-${String(body.deviceId)}`,
      name: String(body.name),
    });
    state = { ...state, connType: 'serial_bridge', bridge };
    const rev = bumpRev();
    return Promise.resolve({ bridge, login: structuredClone(state), revision: rev });
  };

  return {
    resource,
    putBodies,
    claimBodies,
    postClaim,
    getRevision: () => revision,
    setState: (patch: Partial<GateLoginWithHolds>) => {
      state = { ...state, ...patch };
      return bumpRev();
    },
    setFailGet: (v: boolean) => {
      failGet = v;
    },
    setHoldGets: (v: boolean) => {
      holdGets = v;
    },
    flushHeldGets: () => {
      while (pendingGets.length > 0) {
        const g = pendingGets.shift();
        g?.resolve(g.snapshot);
      }
    },
    setNextPutReply: (fn: (body: Record<string, unknown>) => GateLoginSaveReply) => {
      nextPutReply = fn;
    },
  };
}

function makeJob(overrides: Partial<Job> & { id?: string } = {}): Job {
  return {
    id: 'job-1',
    state: 'running',
    what: 'residents',
    phoneNumber: '5550100',
    startedAt: '2026-12-31T00:00:00Z',
    finishedAt: null,
    log: [],
    error: '',
    ...overrides,
  } as Job;
}

function applyLoginReload(
  model: ReturnType<typeof createEditModel<LoginModelShape>>,
  prevData: GateLoginWithHolds | null,
  state: Parameters<typeof buildLoginReloadEvent>[0],
  ownSubmissionId?: string | null,
) {
  const event = buildLoginReloadEvent(state, { ownSubmissionId });
  if (!event) return model;
  if (event.type === 'reloadFailed') return reduceLoginModel(model, event);
  const base = !prevData ? reduceLoginModel(model, { type: 'discard' }) : model;
  return reduceLoginModel(base, event);
}

test('secrets never enter the baseline in buildSavedLoginModel or buildLoginReloadEvent', () => {
  const login = sampleLogin({ dksPasswordSet: true });
  const saved = buildSavedLoginModel(login);
  assert.equal(saved.masterCode, '');
  assert.equal(saved.dksPassword, '');

  let model = applyLoginReload(createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null), null, {
    data: login,
    revision: 'rev-1',
    origin: { kind: 'load' },
    loaded: true,
    loading: false,
    saving: false,
    error: '',
  });
  assert.equal(model.saved.masterCode, '');
  assert.equal(model.saved.dksPassword, '');

  // Typed masterCode/dksPassword survive an own save with matching submissionId (e.g. partial 202 profile commit).
  model = reduceLoginModel(model, { type: 'edit', key: 'masterCode', value: '9876' });
  model = reduceLoginModel(model, { type: 'edit', key: 'dksPassword', value: 'typed-pw' });
  const afterOwnSave = applyLoginReload(
    model,
    login,
    {
      data: { ...login, boardModel: '1835' },
      revision: 'rev-2',
      origin: { kind: 'save', submissionId: 'login-1' },
      loaded: true,
      loading: false,
      saving: false,
      error: '',
    },
    'login-1',
  );
  assert.equal(afterOwnSave.entries.masterCode?.value, '9876');
  assert.equal(afterOwnSave.entries.dksPassword?.value, 'typed-pw');
  assert.equal(afterOwnSave.saved.masterCode, '');
  assert.equal(afterOwnSave.saved.dksPassword, '');

  // A sibling save (e.g. BridgeDevicesCard assign with no or different submissionId) clears typed secrets.
  const afterSiblingSave = applyLoginReload(
    afterOwnSave,
    login,
    {
      data: { ...login, connType: 'serial_bridge' },
      revision: 'rev-3',
      origin: { kind: 'save', submissionId: 'bridge-9' },
      loaded: true,
      loading: false,
      saving: false,
      error: '',
    },
    'login-1',
  );
  assert.equal(afterSiblingSave.entries.masterCode, undefined);
  assert.equal(afterSiblingSave.entries.dksPassword, undefined);

  // A foreign load with a new revision also clears both typed secrets and records them in droppedByReload.
  const afterForeignLoad = applyLoginReload(
    afterOwnSave,
    login,
    {
      data: { ...login, boardModel: '1834' },
      revision: 'rev-4',
      origin: { kind: 'load' },
      loaded: true,
      loading: false,
      saving: false,
      error: '',
    },
    'login-1',
  );
  assert.equal(afterForeignLoad.entries.masterCode, undefined);
  assert.equal(afterForeignLoad.entries.dksPassword, undefined);
  assert.deepEqual(afterForeignLoad.droppedByReload, ['masterCode', 'dksPassword']);

  // Typing back into masterCode clears only masterCode from droppedByReload.
  const afterRetype = reduceLoginModel(afterForeignLoad, {
    type: 'edit',
    key: 'masterCode',
    value: '1111',
  });
  assert.deepEqual(afterRetype.droppedByReload, ['dksPassword']);

  // Even after a failed check, a foreign reload must not leave stale secrets in the model.
  const afterFailedCheck = reduceLoginModel(afterForeignLoad, { type: 'saveFailed' });
  assert.equal(afterFailedCheck.entries.masterCode, undefined);
  assert.equal(afterFailedCheck.entries.dksPassword, undefined);
});

test('login form reconciliation handles another field changed by B, same field changed by B, first load failed, and older GET after save', async () => {
  const srv = createFakeLoginServer(sampleLogin());

  // First load fails: save refuses without baseline/revision.
  srv.setFailGet(true);
  await srv.resource.load();
  const failedModel = applyLoginReload(
    createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null),
    null,
    srv.resource.getState(),
  );
  assert.equal(failedModel.reloadStatus, 'failed');
  const failedSave = await executeLoginSave({
    loginResource: srv.resource,
    model: failedModel,
    request: buildLoginSaveRequest({
      model: failedModel,
      saveForm: failedModel.saved,
      connType: 'dks_cellular',
      savedConnType: 'dks_cellular',
      profileDiff: {},
    }),
    onlyProfileChanged: false,
    onlyOverlayChanged: false,
    checkedLabel: '',
  });
  assert.equal(failedSave.status, 'failed');
  assert.match(failedSave.message, /Retry loading first/i);
  assert.equal(srv.putBodies.length, 0);

  // Now load succeeds.
  srv.setFailGet(false);
  await srv.resource.load();
  const initialState = srv.resource.getState();
  let model = applyLoginReload(
    createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null),
    null,
    initialState,
  );

  // User edits dksUser; B changes dksPhone (another field) -> user edit stays, B's value lands.
  model = reduceLoginModel(model, { type: 'edit', key: 'dksUser', value: 'my-user' });
  srv.setState({ dksPhone: '5559999' });
  await srv.resource.load();
  model = applyLoginReload(model, initialState.data, srv.resource.getState());
  assert.equal(model.entries.dksUser?.value, 'my-user');
  assert.equal(model.saved.dksPhone, '5559999');
  assert.deepEqual(model.droppedByReload, []);

  // A failed refresh while data is retained keeps last good data and surfaces reloadError.
  const retainedBeforeFail = model;
  srv.setFailGet(true);
  await srv.resource.load();
  const failedRefreshState = srv.resource.getState();
  assert.ok(failedRefreshState.data);
  assert.ok(failedRefreshState.error);
  const failedRefreshModel = reduceLoginModel(retainedBeforeFail, {
    type: 'reloadFailed',
    error: failedRefreshState.error,
  });
  assert.equal(failedRefreshModel.reloadStatus, 'failed');
  assert.equal(failedRefreshModel.reloadError, failedRefreshState.error);
  assert.equal(failedRefreshModel.saved.dksPhone, '5559999');
  assert.equal(failedRefreshModel.entries.dksUser?.value, 'my-user');
  srv.setFailGet(false);

  // B changes dksUser (same field) -> user's edit is dropped and recorded in droppedByReload.
  const prevData = srv.resource.getState().data;
  srv.setState({ dksUser: 'other-admin-user' });
  await srv.resource.load();
  model = applyLoginReload(model, prevData, srv.resource.getState());
  assert.equal(model.entries.dksUser, undefined);
  assert.equal(model.saved.dksUser, 'other-admin-user');
  assert.deepEqual(model.droppedByReload, ['dksUser']);

  // Older GET started before a save must NOT roll back the save's newer state/revision.
  srv.setHoldGets(true);
  const oldLoad = srv.resource.load();
  srv.setHoldGets(false);
  model = reduceEditModel(model, { type: 'edit', key: 'dksUser', value: 'saved-user' });
  const saveResult = await executeLoginSave({
    loginResource: srv.resource,
    model,
    request: buildLoginSaveRequest({
      model,
      saveForm: { ...model.saved, dksUser: 'saved-user' },
      connType: 'dks_cellular',
      savedConnType: 'dks_cellular',
      profileDiff: {},
    }),
    onlyProfileChanged: false,
    onlyOverlayChanged: false,
    checkedLabel: '',
  });
  assert.equal(saveResult.status, 'done');
  const revAfterSave = srv.resource.getState().revision;
  srv.flushHeldGets();
  await oldLoad;
  assert.equal(srv.resource.getState().data?.dksUser, 'saved-user');
  assert.equal(srv.resource.getState().revision, revAfterSave);
});

test('bridge assign (use & claim) enforces captured revision, refuses before first load, and ignores older GET after save', async () => {
  const srv = createFakeLoginServer(sampleLogin());

  // First load failed -> refuses to assign.
  srv.setFailGet(true);
  await srv.resource.load();
  await assert.rejects(
    () =>
      executeBridgeAssign({
        loginResource: srv.resource,
        expectedRevision: srv.resource.getState().revision,
        request: { kind: 'use', bridgeId: 'b-1', bridgeName: 'North' },
      }),
    /Could not save before the current connection loaded/i,
  );

  // Load baseline rev-1.
  srv.setFailGet(false);
  await srv.resource.load();
  const capturedRev = srv.resource.getState().revision;

  // B updates login before user confirms "Use" -> stale captured revision throws 409 SETTINGS_CHANGED.
  srv.setState({ dksUser: 'other-admin' });
  await srv.resource.load();
  await assert.rejects(
    () =>
      executeBridgeAssign({
        loginResource: srv.resource,
        expectedRevision: capturedRev,
        request: { kind: 'use', bridgeId: 'b-1', bridgeName: 'North' },
      }),
    (err: unknown) =>
      err instanceof ApiError && err.status === 409 && err.code === 'SETTINGS_CHANGED',
  );
  assert.equal(srv.putBodies.length, 0);

  // Fresh revision succeeds for register-and-assign claim and supersedes an older in-flight GET.
  const claimRev = srv.resource.getState().revision;
  srv.setHoldGets(true);
  const staleGet = srv.resource.load();
  srv.setHoldGets(false);
  const claimOutcome = await executeBridgeAssign({
    loginResource: srv.resource,
    expectedRevision: claimRev,
    request: {
      kind: 'claim',
      deviceId: 'D1',
      name: 'South Bridge',
      claimCode: 'ABCD',
      postClaim: srv.postClaim,
    },
  });
  assert.equal(claimOutcome.status, 'done');
  assert.equal(claimOutcome.bridge?.name, 'South Bridge');
  assert.equal(srv.claimBodies[0]?.expectedRevision, claimRev);
  const revAfterClaim = srv.resource.getState().revision;
  srv.flushHeldGets();
  await staleGet;
  assert.equal(srv.resource.getState().revision, revAfterClaim);
});

test('202 checking jobs settle via advanceCheckJobWatch for done, failed, other job, idle, and ended-before-answer', async () => {
  const srv = createFakeLoginServer(sampleLogin());
  await srv.resource.load();
  const model = applyLoginReload(
    createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null),
    null,
    srv.resource.getState(),
  );

  // Ended before the 202 answer arrived (same jobId already done).
  srv.setNextPutReply(() => ({ checking: true, jobId: 'j-fast', revision: srv.getRevision() }));
  const endedBeforeAnswer = await executeLoginSave({
    loginResource: srv.resource,
    model,
    request: buildLoginSaveRequest({
      model,
      saveForm: model.saved,
      connType: 'dks_voip',
      savedConnType: 'dks_cellular',
      profileDiff: {},
    }),
    currentJob: makeJob({ id: 'j-fast', state: 'done' }),
    onlyProfileChanged: false,
    onlyOverlayChanged: false,
    checkedLabel: 'connection type',
  });
  assert.equal(endedBeforeAnswer.status, 'done');
  assert.equal(endedBeforeAnswer.checkWatch, null);

  // Stale pre-202 idle and stale previous jobId stay in 'checking' until a fresh observation arrives.
  const staleIdle = makeJob({ state: 'idle' });
  const idleOrigin = { watch: { jobId: 'j-bridge', seenRunning: false }, sinceObs: 5 };
  const stillWaitingOnIdle = advanceLoginCheckWatch(idleOrigin, staleIdle, 5);
  assert.equal(stillWaitingOnIdle.outcome, null);
  assert.ok(stillWaitingOnIdle.state);
  const doneAfterIdle = advanceLoginCheckWatch(
    stillWaitingOnIdle.state,
    makeJob({ id: 'j-bridge', state: 'done' }),
    5,
  );
  assert.equal(doneAfterIdle.outcome, 'saveOk');
  assert.equal(doneAfterIdle.state, null);

  const stalePrev = makeJob({ id: 'j-prev', state: 'done' });
  const prevOrigin = { watch: { jobId: 'j-bridge', seenRunning: false }, sinceObs: 5 };
  const stillWaitingOnPrev = settleBridgeCheckJob(prevOrigin, stalePrev, 5, 'B1');
  assert.equal(stillWaitingOnPrev.status, 'checking');
  assert.ok(stillWaitingOnPrev.checkWatch);
  const doneAfterPrev = settleBridgeCheckJob(
    stillWaitingOnPrev.checkWatch,
    makeJob({ id: 'j-bridge', state: 'done' }),
    5,
    'B1',
  );
  assert.equal(doneAfterPrev.status, 'done');
  assert.equal(doneAfterPrev.checkWatch, null);

  // Bridge 202 watched through running -> repeated running (idempotent reference!) -> done, failed, fresh other job, fresh idle.
  const watch = { watch: { jobId: 'j-bridge', seenRunning: false }, sinceObs: 5 };
  const runningJob = makeJob({ id: 'j-bridge', state: 'running' });
  const running = settleBridgeCheckJob(watch, runningJob, 6, 'B1');
  assert.equal(running.status, 'checking');
  assert.equal(running.checkWatch?.watch.seenRunning, true);
  assert.ok(running.checkWatch);
  const runningAgain = advanceLoginCheckWatch(running.checkWatch, runningJob, 7);
  assert.equal(runningAgain.outcome, null);
  assert.strictEqual(runningAgain.state, running.checkWatch);

  const done = settleBridgeCheckJob(
    running.checkWatch ?? watch,
    makeJob({ id: 'j-bridge', state: 'done' }),
    8,
    'B1',
  );
  assert.equal(done.status, 'done');
  assert.equal(done.checkWatch, null);

  const failed = settleBridgeCheckJob(watch, makeJob({ id: 'j-bridge', state: 'failed' }), 6, 'B1');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.checkWatch, null);

  const otherJob = settleBridgeCheckJob(
    watch,
    makeJob({ id: 'j-other', state: 'running' }),
    6,
    'B1',
  );
  assert.equal(otherJob.status, 'unknown');
  assert.equal(otherJob.checkWatch, null);

  const freshIdle = settleBridgeCheckJob(watch, makeJob({ state: 'idle' }), 6, 'B1');
  assert.equal(freshIdle.status, 'unknown');
  assert.equal(freshIdle.checkWatch, null);
});

test('executeWebSerialLoginVerify chains own pre-save revision and aborts if login changed during port chooser', async () => {
  const srv = createFakeLoginServer(
    sampleLogin({ connType: 'local_serial', serialBaud: 19200, boardModel: null }),
    'rev-1',
  );
  await srv.resource.load();
  const stored = srv.resource.getState().data;
  const capturedRev = srv.resource.getState().revision;
  assert.ok(stored);

  // Foreign reload during port chooser -> nothing sent!
  srv.setState({ boardModel: '1834' });
  await srv.resource.load();
  let verifyCalled = false;
  const aborted = await executeWebSerialLoginVerify({
    loginResource: srv.resource,
    expectedRevision: capturedRev,
    stored,
    profileForm: { boardModel: '1835', boardRevision: null, memPlus: null, serialBaud: 19200 },
    supportsMemPlus: false,
    masterCode: '4321',
    verify: () => {
      verifyCalled = true;
      return Promise.resolve({ revision: 'rev-bad' });
    },
  });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.profileSaved, false);
  assert.equal(srv.putBodies.length, 0);
  assert.equal(verifyCalled, false);

  // Fresh revision chains pre-save rev -> verify rev.
  const freshStored = srv.resource.getState().data;
  const freshRev = srv.resource.getState().revision;
  assert.ok(freshStored);
  let verifyExpectedRev = '';
  const result = await executeWebSerialLoginVerify({
    loginResource: srv.resource,
    expectedRevision: freshRev,
    stored: freshStored,
    profileForm: { boardModel: '1835', boardRevision: null, memPlus: null, serialBaud: 19200 },
    supportsMemPlus: false,
    masterCode: '4321',
    verify: (expectedRevision) => {
      verifyExpectedRev = expectedRevision;
      return Promise.resolve({ revision: 'rev-4' });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.profileSaved, true);
  assert.equal(srv.putBodies[0]?.expectedRevision, freshRev);
  assert.equal(verifyExpectedRev, 'rev-3');
  assert.equal(srv.resource.getState().revision, 'rev-4');
});

test('reconcileBridgeAssignChoice expires tick on foreign change and keeps captured base during in-flight claim', () => {
  // Initial automatic choice captures rev-1.
  const initial = reconcileBridgeAssignChoice(null, 'rev-1', true, false);
  assert.deepEqual(initial.choice, { assign: true, basedOn: 'rev-1', userSet: false });
  assert.equal(initial.expired, false);

  // Manual tick captures rev-1.
  const manual = { assign: true, basedOn: 'rev-1', userSet: true };

  // During an in-flight claim (e.g. 45s poll across card/LAN/USB/BLE), captured base is preserved.
  const duringFlight = reconcileBridgeAssignChoice(manual, 'rev-2', false, true);
  assert.strictEqual(duringFlight.choice, manual);
  assert.equal(duringFlight.expired, false);

  // Foreign revision change while idle expires the manual tick so the user must re-confirm.
  const afterForeign = reconcileBridgeAssignChoice(manual, 'rev-2', false, false);
  assert.deepEqual(afterForeign.choice, { assign: false, basedOn: 'rev-2', userSet: false });
  assert.equal(afterForeign.expired, true);

  // Unchecked automatic choice moves forward silently without flagging expired.
  const unchecked = reconcileBridgeAssignChoice(
    { assign: false, basedOn: 'rev-1', userSet: false },
    'rev-2',
    false,
    false,
  );
  assert.deepEqual(unchecked.choice, { assign: false, basedOn: 'rev-2', userSet: false });
  assert.equal(unchecked.expired, false);
});

test('saved DK Cloud binding change clears provisional selection and running Find so board-model save omits entry system', () => {
  const key = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'demo-user',
    dksPassword: '',
    masterCode: '',
  });
  let state = initialDkCloudSetupState(true, key);
  state = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 1, key });
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: 1,
    key,
    systems: [
      {
        id: 'sys-X',
        name: 'X',
        systemPhone: '5550100',
        permission: 'Full Access',
        status: 'Active',
        matched: true,
      },
    ],
  });
  assert.equal(state.discovery?.selectedId, 'sys-X');

  // Start a second Find, then B rebinds saved entry system from sys-A to sys-Y (same enabled=true).
  state = reduceDkCloudSetupState(state, { type: 'discoverStart', seq: 2, key });
  state = reduceDkCloudSetupState(state, {
    type: 'reconcile',
    prevSavedEnabled: true,
    nextSavedEnabled: true,
    prevSavedEntrySystemId: 'sys-A',
    nextSavedEntrySystemId: 'sys-Y',
    currentKey: key,
  });
  assert.equal(state.discovering, false);
  assert.equal(state.discovery, null);

  // Late response for seq 2 is ignored.
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: 2,
    key,
    systems: [
      {
        id: 'sys-X',
        name: 'X',
        systemPhone: '5550100',
        permission: 'Full Access',
        status: 'Active',
        matched: true,
      },
    ],
  });
  assert.equal(state.discovery, null);

  // Saving an unrelated board-model change produces no DK Cloud overlay (no entry system sent).
  const overlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-Y',
    nextEnabled: state.enabled,
    nextEntrySystemId: dkCloudSelectedIdForSave({
      discovery: state.discovery,
      currentKey: state.currentKey,
      savedEnabled: true,
      savedEntrySystemId: 'sys-Y',
    }),
    targetSupportsDkCloud: true,
  });
  assert.equal(overlay, undefined);
});

test('architecture check: no code outside versioned-resource.ts reads getState().revision', () => {
  const srcRoot = path.resolve(import.meta.dirname, '../src');
  const allowed = path.resolve(srcRoot, 'lib/versioned-resource.ts');
  const violations: string[] = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'generated') continue;
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name) && full !== allowed) {
        const text = fs.readFileSync(full, 'utf8');
        const sf = ts.createSourceFile(
          full,
          text,
          ts.ScriptTarget.Latest,
          true,
          full.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
        );
        const visit = (node: ts.Node) => {
          if (
            ts.isPropertyAccessExpression(node) &&
            node.name.text === 'revision' &&
            ts.isCallExpression(node.expression) &&
            ts.isPropertyAccessExpression(node.expression.expression) &&
            node.expression.expression.name.text === 'getState'
          ) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            violations.push(`${path.relative(srcRoot, full)}:${line + 1}`);
          }
          ts.forEachChild(node, visit);
        };
        visit(sf);
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(violations, []);
});

test('pending DK Cloud disable expires with notice when another admin rebinds, leaving new binding enabled on unrelated save', () => {
  const key = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'demo-user',
    dksPassword: '',
    masterCode: '',
  });
  let state = initialDkCloudSetupState(true, key);
  // Admin toggles DK Cloud off while gate is bound to sys-X at rev-1.
  state = reduceDkCloudSetupState(state, {
    type: 'toggle',
    enabled: false,
    savedBinding: 'sys-X',
  });
  assert.equal(state.enabled, false);
  assert.equal(state.pendingDisableBinding, 'sys-X');

  // Another admin rebinds the enabled gate from sys-X to sys-Y at rev-2.
  state = reduceDkCloudSetupState(state, {
    type: 'reconcile',
    prevSavedEnabled: true,
    nextSavedEnabled: true,
    prevSavedEntrySystemId: 'sys-X',
    nextSavedEntrySystemId: 'sys-Y',
    prevRevision: 'rev-1',
    nextRevision: 'rev-2',
    currentKey: key,
  });
  assert.equal(state.enabled, true);
  assert.equal(state.pendingDisableBinding, null);
  assert.match(state.notice, /cleared/i);

  // An unrelated board-model save produces no DK Cloud overlay, leaving sys-Y enabled.
  const overlay = resolveDkCloudSaveOverlay({
    savedEnabled: true,
    savedEntrySystemId: 'sys-Y',
    nextEnabled: state.enabled,
    nextEntrySystemId: 'sys-Y',
    targetSupportsDkCloud: true,
  });
  assert.equal(overlay, undefined);
});

test('discovery and running Find carry login revision and invalidate with notice on revision-only change', () => {
  const key = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'demo-user',
    dksPassword: '',
    masterCode: '',
  });
  let state = initialDkCloudSetupState(true, key);
  state = reduceDkCloudSetupState(state, {
    type: 'discoverStart',
    seq: 1,
    key,
    revision: 'rev-1',
  });
  assert.equal(state.discoveryRevision, 'rev-1');

  // Revision-only foreign change (same binding and inputs) cancels running Find with a notice.
  state = reduceDkCloudSetupState(state, {
    type: 'reconcile',
    prevSavedEnabled: true,
    nextSavedEnabled: true,
    prevSavedEntrySystemId: 'sys-A',
    nextSavedEntrySystemId: 'sys-A',
    prevRevision: 'rev-1',
    nextRevision: 'rev-2',
    currentKey: key,
  });
  assert.equal(state.discovering, false);
  assert.equal(state.discovery, null);
  assert.match(state.notice, /selection was cleared/i);

  // Late completion for the cancelled Find is ignored.
  state = reduceDkCloudSetupState(state, {
    type: 'discoverSuccess',
    seq: 1,
    key,
    systems: [
      {
        id: 'sys-late',
        name: 'Late',
        systemPhone: '5550100',
        permission: 'Full Access',
        status: 'Active',
        matched: true,
      },
    ],
  });
  assert.equal(state.discovery, null);
});

test('reconcileBridgeAssignChoice keeps an explicit manual off and does not expire an automatic tick on foreign change', () => {
  // User manually unticks automatic assignment at rev-1.
  const manualOff = { assign: false, basedOn: 'rev-1', userSet: true };
  const afterChange = reconcileBridgeAssignChoice(manualOff, 'rev-2', true, false);
  assert.equal(afterChange.choice.assign, false);
  assert.equal(afterChange.choice.userSet, true);
  assert.equal(afterChange.expired, false);

  // An automatic tick (userSet: false) does not emit an expiry warning when revision moves.
  const autoOn = { assign: true, basedOn: 'rev-1', userSet: false };
  const afterAutoMove = reconcileBridgeAssignChoice(autoOn, 'rev-2', true, false);
  assert.equal(afterAutoMove.expired, false);

  // An explicitly ticked choice (userSet: true) still expires with a warning on foreign change.
  const manualOn = { assign: true, basedOn: 'rev-1', userSet: true };
  const afterManualMove = reconcileBridgeAssignChoice(manualOn, 'rev-2', false, false);
  assert.equal(afterManualMove.choice.assign, false);
  assert.equal(afterManualMove.expired, true);

  // After an own successful claim clears choice to null, starting fresh produces no expiry.
  const afterOwnClaim = reconcileBridgeAssignChoice(null, 'rev-2', false, false);
  assert.deepEqual(afterOwnClaim.choice, { assign: false, basedOn: 'rev-2', userSet: false });
  assert.equal(afterOwnClaim.expired, false);
});

test('executeLoginSave reads live job after await to settle a 202 that finished while PUT was in flight', async () => {
  const srv = createFakeLoginServer(sampleLogin());
  await srv.resource.load();
  const model = applyLoginReload(
    createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null),
    null,
    srv.resource.getState(),
  );

  let liveJob: Job | null = makeJob({ id: 'j-old', state: 'idle' });
  srv.setNextPutReply(() => {
    // Simulate SSE delivering the completed check job before the HTTP 202 reply resolves.
    liveJob = makeJob({ id: 'j-fast-2', state: 'done' });
    return { checking: true, jobId: 'j-fast-2', revision: srv.getRevision() };
  });

  const result = await executeLoginSave({
    loginResource: srv.resource,
    model,
    request: buildLoginSaveRequest({
      model,
      saveForm: model.saved,
      connType: 'dks_voip',
      savedConnType: 'dks_cellular',
      profileDiff: {},
    }),
    currentJob: liveJob,
    getCurrentJob: () => liveJob,
    onlyProfileChanged: false,
    onlyOverlayChanged: false,
    checkedLabel: 'connection type',
  });
  assert.equal(result.status, 'done');
  assert.equal(result.checkWatch, null);
  assert.equal(result.reply?.checking, true);
});

test('dropped secret notice is suppressed during an own 202 check and shown only if the check ends without success', () => {
  // Sequence 1: 202 -> gate event with new revision drops masterCode -> job done -> no notice at any time.
  let notice = resolveCheckDroppedNotice({
    pending: [],
    latestDropped: ['masterCode'],
    checkActive: true,
    outcome: null,
  });
  assert.deepEqual(notice.visible, []);
  assert.deepEqual(notice.pending, ['masterCode']);

  notice = resolveCheckDroppedNotice({
    pending: notice.pending,
    latestDropped: ['masterCode'],
    checkActive: false,
    outcome: 'saveOk',
  });
  assert.deepEqual(notice.visible, []);
  assert.deepEqual(notice.pending, []);

  // Sequence 2: 202 -> foreign change drops masterCode -> job failed -> notice is shown.
  notice = resolveCheckDroppedNotice({
    pending: [],
    latestDropped: ['masterCode'],
    checkActive: true,
    outcome: null,
  });
  assert.deepEqual(notice.visible, []);
  notice = resolveCheckDroppedNotice({
    pending: notice.pending,
    latestDropped: [],
    checkActive: false,
    outcome: 'saveFailed',
  });
  assert.deepEqual(notice.visible, ['masterCode']);
  assert.deepEqual(notice.pending, []);
});

test('selectBridgeStatusForLogin matches only the bridge named by the current login snapshot and attaches baud warning only to active bridge', () => {
  const bridgeX = sampleBridge({ id: 'bridge-X', name: 'Bridge X', active: true });
  const bridgeY = sampleBridge({ id: 'bridge-Y', name: 'Bridge Y', active: false });

  // Active bridge X gets the baud warning.
  const forX = selectBridgeStatusForLogin('bridge-X', [bridgeX, bridgeY], 'baud warning');
  assert.equal(forX.bridge?.id, 'bridge-X');
  assert.equal(forX.serialBaudWarning, 'baud warning');

  // Inactive bridge Y does NOT inherit the active bridge's baud warning.
  const forY = selectBridgeStatusForLogin('bridge-Y', [bridgeX, bridgeY], 'baud warning');
  assert.equal(forY.bridge?.id, 'bridge-Y');
  assert.equal(forY.serialBaudWarning, undefined);

  // If the current login bridge is absent from a stale list, status and warning are cleared.
  const missing = selectBridgeStatusForLogin('bridge-Z', [bridgeX, bridgeY], 'baud warning');
  assert.equal(missing.bridge, null);
  assert.equal(missing.serialBaudWarning, undefined);
});

test('advanceLoginCheckWatch tracks freshness by observation number across idle and in-flight polls', () => {
  const idle = makeJob({ state: 'idle' });
  const state = { watch: { jobId: 'j-new', seenRunning: false }, sinceObs: 10 };

  // Poll started before the 202 (obs 10 <= sinceObs 10) finishes after it -> ignored.
  const pre202Poll = advanceLoginCheckWatch(state, { ...idle }, 10);
  assert.equal(pre202Poll.outcome, null);
  assert.strictEqual(pre202Poll.state, state);

  // idle -> 202 -> idle without ever observing running -> settles unknown.
  const freshIdle = advanceLoginCheckWatch(state, { ...idle }, 11);
  assert.equal(freshIdle.outcome, 'unknown');
  assert.equal(freshIdle.state, null);

  // idle -> 202 -> running -> idle -> settles unknown (does not hang).
  const running = advanceLoginCheckWatch(state, makeJob({ id: 'j-new', state: 'running' }), 11);
  assert.equal(running.outcome, null);
  assert.ok(running.state);
  const idleAfterRunning = advanceLoginCheckWatch(running.state, { ...idle }, 12);
  assert.equal(idleAfterRunning.outcome, 'unknown');
  assert.equal(idleAfterRunning.state, null);
});

test('settleInFlightSecretHold settles 200, 202, failed, and already-done replies using only typed secret keys', () => {
  // Own 200 save with early gate reload at rev-2 -> keep silently, no notice.
  const own200 = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-2',
    replyRevision: 'rev-2',
    status: 'done',
    typedSecretKeys: ['masterCode'],
  });
  assert.equal(own200.dropSecrets, false);
  assert.deepEqual(own200.droppedKeys, []);

  // Own 202 profile commit + secret: early gate reload at rev-2, 202 returns rev-2 -> keep, no notice.
  const ownMatch = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-2',
    replyRevision: 'rev-2',
    status: 'checking',
    typedSecretKeys: ['masterCode'],
  });
  assert.equal(ownMatch.dropSecrets, false);
  assert.deepEqual(ownMatch.droppedKeys, []);

  // Foreign revision rev-3 arrived while waiting for 202 rev-2 -> drop only typed secret keys.
  const foreign = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-3',
    replyRevision: 'rev-2',
    status: 'checking',
    typedSecretKeys: ['masterCode'],
  });
  assert.equal(foreign.dropSecrets, true);
  assert.deepEqual(foreign.droppedKeys, ['masterCode']);

  // No secrets typed -> never emits a secret re-entry notice even on foreign/failed save.
  const noSecrets = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-3',
    replyRevision: null,
    status: 'failed',
    typedSecretKeys: [],
  });
  assert.equal(noSecrets.dropSecrets, false);
  assert.deepEqual(noSecrets.droppedKeys, []);

  // Failed save after early reload -> drop only typed secret keys.
  const failed = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-2',
    replyRevision: null,
    status: 'failed',
    typedSecretKeys: ['dksPassword'],
  });
  assert.equal(failed.dropSecrets, true);
  assert.deepEqual(failed.droppedKeys, ['dksPassword']);

  // Mismatched early reload -> checking -> failed check preserves the notice.
  const settledAfterFail = resolveCheckDroppedNotice({
    pending: foreign.droppedKeys,
    latestDropped: [],
    checkActive: false,
    outcome: 'saveFailed',
  });
  assert.deepEqual(settledAfterFail.visible, ['masterCode']);
  assert.deepEqual(settledAfterFail.pending, []);

  // Already-finished own check (202 reply arrived after rev-2 committed) -> no notice.
  const alreadyDone = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-2',
    replyRevision: 'rev-1',
    replyChecking: true,
    status: 'done',
    typedSecretKeys: ['masterCode'],
  });
  assert.equal(alreadyDone.dropSecrets, false);
  assert.deepEqual(alreadyDone.droppedKeys, []);

  // Failed verification after own profile pre-save committed rev-2 -> keep typed secrets.
  const failedAfterOwnProfile = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-2',
    replyRevision: null,
    confirmedProfileRevision: 'rev-2',
    status: 'failed',
    typedSecretKeys: ['masterCode'],
  });
  assert.equal(failedAfterOwnProfile.dropSecrets, false);
  assert.deepEqual(failedAfterOwnProfile.droppedKeys, []);

  // Failed matching 202 whose early reload matches replyRevision -> keep typed secrets.
  const failedMatching202 = settleInFlightSecretHold({
    inFlightReloadRevision: 'rev-2',
    replyRevision: 'rev-2',
    status: 'failed',
    typedSecretKeys: ['masterCode'],
  });
  assert.equal(failedMatching202.dropSecrets, false);
  assert.deepEqual(failedMatching202.droppedKeys, []);
});

test('reduceLoginModel preserves hidden link drafts across local connType toggles and prunes on settle/reloaded', () => {
  let model = createEditModel<LoginModelShape>(
    { ...EMPTY_LOGIN_MODEL, connType: 'dks_cellular', boardModel: '1835', boardRevision: null },
    'rev-1',
  );
  model = reduceLoginModel(model, { type: 'edit', key: 'dksPassword', value: 'secret-pass' });
  model = reduceLoginModel(model, { type: 'edit', key: 'dksUser', value: 'typed-user' });

  // Local switch A -> B keeps drafts for A; settle/reloaded prunes locked keys.
  model = reduceLoginModel(model, { type: 'edit', key: 'connType', value: 'local_serial' });
  assert.equal(model.entries.dksPassword?.value, 'secret-pass');
  assert.equal(model.entries.dksUser?.value, 'typed-user');
  assert.equal(
    loginModelLockedKeys({ ...model.saved, connType: 'local_serial' }).includes('dksPassword'),
    true,
  );

  model = reduceLoginModel(model, { type: 'edit', key: 'connType', value: 'dks_cellular' });
  assert.equal(model.entries.dksPassword?.value, 'secret-pass');
  assert.equal(model.entries.dksUser?.value, 'typed-user');

  // Purely local switch while saved connType is still dks_cellular: settle keeps drafts.
  model = reduceLoginModel(model, { type: 'edit', key: 'connType', value: 'local_serial' });
  model = reduceLoginModel(model, { type: 'settle' });
  assert.equal(model.entries.dksPassword?.value, 'secret-pass');
  assert.equal(model.entries.dksUser?.value, 'typed-user');
  assert.deepEqual(model.lockedByReload, []);

  // Routine reload on the same saved connType keeps already-locked local drafts with no notice.
  model = reduceLoginModel(model, {
    type: 'reloaded',
    values: model.saved,
    revision: 'rev-2',
    secretKeys: LOGIN_SECRET_KEYS,
    keepSecretsOnRevisionChange: true,
  });
  assert.equal(model.entries.dksPassword?.value, 'secret-pass');
  assert.equal(model.entries.dksUser?.value, 'typed-user');
  assert.deepEqual(model.lockedByReload, []);

  // Saving parent off silently drops hidden child drafts; a follow-up reload shows no notice.
  model = reduceLoginModel(model, {
    type: 'saveOk',
    submitted: { connType: 'local_serial' },
    answer: { ...model.saved, connType: 'local_serial' },
    revision: 'rev-3',
    secretKeys: LOGIN_SECRET_KEYS,
  });
  assert.equal(model.entries.dksPassword, undefined);
  assert.equal(model.entries.dksUser, undefined);
  assert.deepEqual(model.lockedByReload, []);

  model = reduceLoginModel(model, {
    type: 'reloaded',
    values: model.saved,
    revision: 'rev-3',
    secretKeys: LOGIN_SECRET_KEYS,
  });
  assert.deepEqual(model.lockedByReload, []);

  // Switching parent back on mid-save keeps child drafts even when saveOk commits parent off.
  let midSave = createEditModel(
    buildSavedLoginModel(sampleLogin({ connType: 'dks_cellular', dksUser: 'user-a' })),
    'rev-1',
  );
  midSave = reduceLoginModel(midSave, { type: 'edit', key: 'dksUser', value: 'draft-user' });
  midSave = reduceLoginModel(midSave, { type: 'edit', key: 'connType', value: 'local_serial' });
  midSave = reduceLoginModel(midSave, { type: 'submit', keys: ['connType'] });
  midSave = reduceLoginModel(midSave, { type: 'edit', key: 'connType', value: 'dks_cellular' });
  midSave = reduceLoginModel(midSave, {
    type: 'saveOk',
    submitted: { connType: 'local_serial' },
    answer: { ...midSave.saved, connType: 'local_serial' },
    revision: 'rev-2',
    secretKeys: LOGIN_SECRET_KEYS,
  });
  assert.equal(midSave.saved.connType, 'local_serial');
  assert.equal(midSave.entries.connType?.value, 'dks_cellular');
  assert.equal(midSave.entries.dksUser?.value, 'draft-user');
  assert.deepEqual(midSave.lockedByReload, []);
});

test('buildLoginReloadEvent shares one secret-retention rule across awaiting reply, own save, and own check', () => {
  const data = sampleLogin({ dksUser: 'user-a' });
  const loadState = {
    data,
    revision: 'rev-2',
    loaded: true,
    loading: false,
    saving: false,
    error: '',
    origin: { kind: 'load' as const },
  };
  const saveState = {
    ...loadState,
    origin: { kind: 'save' as const, submissionId: 'login-7' },
  };

  const foreignEvent = buildLoginReloadEvent(loadState, {
    ownSubmissionId: 'login-7',
    awaitingSaveReply: false,
    ownCheckRevision: 'rev-9',
  });
  assert.equal(foreignEvent?.type, 'reloaded');
  assert.equal(foreignEvent.keepSecretsOnRevisionChange, undefined);

  const awaitingEvent = buildLoginReloadEvent(loadState, { awaitingSaveReply: true });
  assert.equal(awaitingEvent?.type, 'reloaded');
  assert.equal(awaitingEvent.keepSecretsOnRevisionChange, true);

  const ownSaveEvent = buildLoginReloadEvent(saveState, { ownSubmissionId: 'login-7' });
  assert.equal(ownSaveEvent?.type, 'reloaded');
  assert.equal(ownSaveEvent.keepSecretsOnRevisionChange, true);

  const ownCheckEvent = buildLoginReloadEvent(loadState, { ownCheckRevision: 'rev-2' });
  assert.equal(ownCheckEvent?.type, 'reloaded');
  assert.equal(ownCheckEvent.keepSecretsOnRevisionChange, true);
});

test('shouldApplyJobObservation rejects observations older than the last applied one', () => {
  assert.equal(shouldApplyJobObservation(10, 0), true);
  assert.equal(shouldApplyJobObservation(10, 10), true);
  assert.equal(shouldApplyJobObservation(9, 10), false);
  assert.equal(shouldApplyJobObservation(11, 10), true);
});

test('DK Cloud pending off/on ends silently when fulfilled by a newer revision and warns on foreign rebind', () => {
  const key = dkCloudDiscoveryKey({
    connType: 'dks_cellular',
    dksUser: 'demo-user',
    dksPassword: '',
    masterCode: '',
  });

  // (b) Pending off + new master code: 202, commit with new revision, gate reload -> fulfilled, no notice.
  let offState = initialDkCloudSetupState(true, key);
  offState = reduceDkCloudSetupState(offState, {
    type: 'toggle',
    enabled: false,
    savedBinding: 'sys-X',
  });
  offState = reduceDkCloudSetupState(offState, {
    type: 'reconcile',
    prevSavedEnabled: true,
    nextSavedEnabled: false,
    prevSavedEntrySystemId: 'sys-X',
    nextSavedEntrySystemId: null,
    prevRevision: 'rev-1',
    nextRevision: 'rev-3',
    currentKey: key,
  });
  assert.equal(offState.enabled, false);
  assert.equal(offState.pendingDisableBinding, null);
  assert.equal(offState.notice, '');

  // (c) Pending on with discovered sys-Y: 202, commit with new revision, gate reload -> fulfilled, no notice.
  let onState = initialDkCloudSetupState(false, key);
  onState = reduceDkCloudSetupState(onState, { type: 'toggle', enabled: true });
  onState = reduceDkCloudSetupState(onState, {
    type: 'discoverStart',
    seq: 1,
    key,
    revision: 'rev-1',
  });
  onState = reduceDkCloudSetupState(onState, {
    type: 'discoverSuccess',
    seq: 1,
    key,
    systems: [
      {
        id: 'sys-Y',
        name: 'Y',
        systemPhone: '5550100',
        permission: 'Full Access',
        status: 'Active',
        matched: true,
      },
    ],
  });
  onState = reduceDkCloudSetupState(onState, {
    type: 'reconcile',
    prevSavedEnabled: false,
    nextSavedEnabled: true,
    prevSavedEntrySystemId: null,
    nextSavedEntrySystemId: 'sys-Y',
    prevRevision: 'rev-1',
    nextRevision: 'rev-3',
    currentKey: key,
  });
  assert.equal(onState.enabled, true);
  assert.equal(onState.discovery, null);
  assert.equal(onState.notice, '');

  // (d) Foreign rebind from sys-X to sys-Z while pending off -> ends with notice.
  let foreignState = initialDkCloudSetupState(true, key);
  foreignState = reduceDkCloudSetupState(foreignState, {
    type: 'toggle',
    enabled: false,
    savedBinding: 'sys-X',
  });
  foreignState = reduceDkCloudSetupState(foreignState, {
    type: 'reconcile',
    prevSavedEnabled: true,
    nextSavedEnabled: true,
    prevSavedEntrySystemId: 'sys-X',
    nextSavedEntrySystemId: 'sys-Z',
    prevRevision: 'rev-1',
    nextRevision: 'rev-2',
    currentKey: key,
  });
  assert.equal(foreignState.enabled, true);
  assert.match(foreignState.notice, /cleared/i);
});

test('loginFormRequest sends serialBaud only when edited or switching into serial with no stored baud', () => {
  // 1. Untouched non-offered stored baud is never silently overwritten.
  const untouched = loginFormRequest(
    { ...EMPTY_LOGIN_MODEL, serialBaud: '9600' },
    {},
    'rs232',
    'rs232',
    {},
    undefined,
    undefined,
    { serialBaud: 19200 },
  );
  assert.equal('serialBaud' in untouched, false);

  // 2. Explicit edit sends serialBaud.
  const edited = loginFormRequest(
    { ...EMPTY_LOGIN_MODEL, serialBaud: '9600' },
    { serialBaud: '9600' },
    'rs232',
    'rs232',
    {},
    undefined,
    undefined,
    { serialBaud: 19200 },
  );
  assert.equal(edited.serialBaud, 9600);

  // 3. TCP -> RS-232 with no stored baud sends shown baud.
  const switchedNoStored = loginFormRequest(
    { ...EMPTY_LOGIN_MODEL, serialBaud: '9600' },
    {},
    'rs232',
    'network_tcp',
    { boardRevision: 'M' },
    undefined,
    undefined,
    { serialBaud: null, netPort: 10001 },
  );
  assert.equal(switchedNoStored.connType, 'rs232');
  assert.equal(switchedNoStored.serialBaud, 9600);

  // 4. TCP -> RS-232 with stored baud already present omits untouched serialBaud.
  const switchedWithStored = loginFormRequest(
    { ...EMPTY_LOGIN_MODEL, serialBaud: '9600' },
    {},
    'rs232',
    'network_tcp',
    {},
    undefined,
    undefined,
    { serialBaud: 19200, netPort: 10001 },
  );
  assert.equal('serialBaud' in switchedWithStored, false);
});

test('clearing a stored board model also clears the revision for display, capability request and save', () => {
  const saved = { ...EMPTY_LOGIN_MODEL, boardModel: '1835' as const, boardRevision: 'M' as const };
  const loaded = reduceLoginModel(createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null), {
    type: 'reloaded',
    values: saved,
    revision: 'r1',
  });
  const cleared = shownValues(
    reduceLoginModel(loaded, {
      type: 'editMany',
      patch: { boardModel: null, boardRevision: null },
    }),
  );
  assert.equal(effectiveBoardRevision(cleared), null);
  assert.deepEqual(profileDiffPayload(saved, cleared, false), {
    boardModel: null,
    boardRevision: null,
  });
  assert.equal(effectiveBoardRevision(saved), 'M');

  // Orphan stored boardRevision with boardModel null is preserved on untouched save.
  const orphan = { ...EMPTY_LOGIN_MODEL, boardModel: null, boardRevision: 'M' as const };
  assert.deepEqual(profileDiffPayload(orphan, orphan, false), {});

  // buildSavedLoginModel preserves raw non-offered serialBaud and orphan boardRevision.
  const built = buildSavedLoginModel(
    sampleLogin({ serialBaud: 38400, boardModel: null, boardRevision: 'M' }),
  );
  assert.equal(built.serialBaud, '38400');
  assert.equal(built.boardRevision, 'M');
});

test('buildLoginSaveRequest excludes unsent hidden drafts so a 202 saveOk never adopts them into saved', async () => {
  const saved: LoginModelShape = {
    ...EMPTY_LOGIN_MODEL,
    connType: 'network_tcp',
    netHost: '192.0.2.1',
    netPort: '10001',
    serialBaud: '9600',
  };
  let model = reduceLoginModel(createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null), {
    type: 'reloaded',
    values: saved,
    revision: 'r1',
  });
  // User edits a hidden RS-232 field, then edits the active TCP host.
  model = reduceLoginModel(model, { type: 'edit', key: 'serialBaud', value: '19200' });
  model = reduceLoginModel(model, { type: 'edit', key: 'netHost', value: '192.0.2.2' });

  const request = buildLoginSaveRequest({
    model,
    saveForm: shownValues(model),
    connType: 'network_tcp',
    savedConnType: 'network_tcp',
    profileDiff: {},
    savedLink: { serialBaud: 9600, netPort: 10001 },
  });
  assert.equal('netHost' in request.submitted, true);
  assert.equal('serialBaud' in request.submitted, false);

  const submittedModel = reduceLoginModel(model, {
    type: 'submit',
    keys: Object.keys(request.submitted),
  });
  assert.deepEqual(Object.keys(submittedModel.submitted ?? {}), ['netHost']);

  // Simulate 202 checking reply completing later with no explicit submitted override.
  const loginResource = createVersionedResource<
    GateLoginWithHolds,
    Record<string, unknown>,
    GateLoginSaveReply
  >({
    load: () =>
      Promise.resolve({
        data: sampleLogin({
          connType: 'network_tcp',
          netHost: '192.0.2.1',
          netPort: 10001,
          serialBaud: 9600,
        }),
        revision: 'r1',
      }),
    save: () =>
      Promise.resolve({
        ...sampleLogin({
          connType: 'network_tcp',
          netHost: '192.0.2.1',
          netPort: 10001,
          serialBaud: 9600,
        }),
        checking: true,
        jobId: 'job-202',
        revision: 'r2',
      }),
  });
  await loginResource.load();
  const saveResult = await executeLoginSave({
    loginResource,
    model: submittedModel,
    request,
    onlyProfileChanged: false,
    onlyOverlayChanged: false,
    checkedLabel: 'TCP host',
  });
  assert.equal(saveResult.status, 'checking');

  // Intermediate partial profile saveOk while TCP is still saved and shown must NOT prune hidden serialBaud draft.
  const normalized202 = loginResource.getState().data;
  assert.ok(normalized202);
  const partialAckModel = reduceLoginModel(submittedModel, {
    type: 'saveOk',
    partial: true,
    submitted: {},
    answer: buildSavedLoginModel(normalized202),
    secretKeys: LOGIN_SECRET_KEYS,
    revision: saveResult.reply?.revision ?? submittedModel.revision,
  });
  assert.equal(partialAckModel.entries.serialBaud?.value, '19200');
  assert.equal(partialAckModel.entries.serialBaud?.base, '9600');
  assert.deepEqual(Object.keys(partialAckModel.submitted ?? {}), ['netHost']);

  // User switches back to rs232 (restoring the hidden draft) before the 202 completes.
  const restoredModel = reduceLoginModel(partialAckModel, {
    type: 'edit',
    key: 'connType',
    value: 'rs232',
  });

  // When the 202 completes, saved adopts netHost only; serialBaud stays dirty at 19200 with saved/base 9600.
  const completed = reduceLoginModel(restoredModel, {
    type: 'saveOk',
    revision: 'r2',
  });
  assert.equal(completed.saved.netHost, '192.0.2.2');
  assert.equal(completed.saved.serialBaud, '9600');
  assert.equal(completed.entries.serialBaud?.value, '19200');
  assert.equal(completed.entries.serialBaud?.base, '9600');
});

test('buildSavedLoginModel preserves raw memPlus when unsupported and profileDiffPayload omits it', () => {
  const login = sampleLogin({
    boardModel: '1835',
    memPlus: 'Y',
    capabilities: normalizeGateCapabilities({
      systemFamily: 'series30',
      allowedConnTypes: ['dks_cellular', 'serial_bridge', 'local_serial'],
      supportsDkCloud: true,
      supportsMemPlus: false,
      supportsLocalSerialSend: true,
      writesEnabled: true,
    }),
  });

  const savedModel = buildSavedLoginModel(login);
  assert.equal(savedModel.memPlus, 'Y');

  // Even if the form tries to clear or change memPlus while unsupported, diff omits memPlus.
  assert.deepEqual(
    profileDiffPayload(login, { boardModel: '1835', boardRevision: null, memPlus: 'N' }, false),
    {},
  );
  // Once a board model supports memPlus, the change is included in the diff.
  assert.deepEqual(
    profileDiffPayload(login, { boardModel: '1835', boardRevision: null, memPlus: 'N' }, true),
    { memPlus: 'N' },
  );
});

test('buildLoginSaveRequest omits non-offered stored serialBaud on unrelated rs232 edits', () => {
  const login = sampleLogin({
    connType: 'rs232',
    serialDevice: '/dev/ttyUSB0',
    serialBaud: 4800,
  });
  let model = applyLoginReload(createEditModel<LoginModelShape>(EMPTY_LOGIN_MODEL, null), null, {
    data: login,
    revision: 'rev-1',
    origin: { kind: 'load' },
    loaded: true,
    loading: false,
    saving: false,
    error: '',
  });
  model = reduceLoginModel(model, { type: 'edit', key: 'serialDevice', value: '/dev/ttyUSB1' });
  const request = buildLoginSaveRequest({
    model,
    saveForm: shownValues(model),
    connType: 'rs232',
    savedConnType: 'rs232',
    profileDiff: {},
    savedLink: { serialBaud: 4800 },
  });
  assert.deepEqual(request.body, { serialDevice: '/dev/ttyUSB1' });
  assert.equal('serialBaud' in request.body, false);
  assert.equal('serialBaud' in request.submitted, false);
});

test('isPreservedUnsupportedSerialBaud follows server preservation policy for rs232 and local_serial', () => {
  const caps9600Only = normalizeGateCapabilities({
    systemFamily: 'series30',
    allowedConnTypes: ['rs232', 'local_serial'],
    supportsDkCloud: false,
    supportsMemPlus: false,
    supportsLocalSerialSend: true,
    writesEnabled: true,
    serialBauds: [9600],
  });

  const capsWith19200 = normalizeGateCapabilities({
    systemFamily: 'series30',
    allowedConnTypes: ['rs232', 'local_serial'],
    supportsDkCloud: false,
    supportsMemPlus: false,
    supportsLocalSerialSend: true,
    writesEnabled: true,
    serialBauds: [9600, 19200],
  });

  // rs232 already-unsupported stored baud is preserved.
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'rs232',
      connTypeChanged: false,
      serialBaudEdited: false,
      savedSerialBaud: 4800,
      savedCapabilities: caps9600Only,
      offeredBaud: null,
    }),
    true,
  );

  // local_serial already-unsupported stored baud with no master-code change is preserved.
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'local_serial',
      connTypeChanged: false,
      serialBaudEdited: false,
      savedSerialBaud: 4800,
      savedCapabilities: caps9600Only,
      offeredBaud: null,
      verifyingMasterCode: false,
    }),
    true,
  );

  // local_serial with master-code verification requires a real offered baud rate.
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'local_serial',
      connTypeChanged: false,
      serialBaudEdited: false,
      savedSerialBaud: 4800,
      savedCapabilities: caps9600Only,
      offeredBaud: null,
      verifyingMasterCode: true,
    }),
    false,
  );

  // Board-profile downgrade that newly drops a previously offered baud must block.
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'rs232',
      connTypeChanged: false,
      serialBaudEdited: false,
      savedSerialBaud: 19200,
      savedCapabilities: capsWith19200,
      offeredBaud: null,
    }),
    false,
  );

  // Null stored serialBaud is never preserved.
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'rs232',
      connTypeChanged: false,
      serialBaudEdited: false,
      savedSerialBaud: null,
      savedCapabilities: caps9600Only,
      offeredBaud: null,
    }),
    false,
  );

  // Changing connection type or editing serialBaud disables preservation.
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'rs232',
      connTypeChanged: true,
      serialBaudEdited: false,
      savedSerialBaud: 4800,
      savedCapabilities: caps9600Only,
      offeredBaud: null,
    }),
    false,
  );
  assert.equal(
    isPreservedUnsupportedSerialBaud({
      connType: 'rs232',
      connTypeChanged: false,
      serialBaudEdited: true,
      savedSerialBaud: 4800,
      savedCapabilities: caps9600Only,
      offeredBaud: null,
    }),
    false,
  );
});
