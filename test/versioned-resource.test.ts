import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { ApiError, type GateApi } from '../src/api.ts';
import { createGateResources, type GateResources } from '../src/gate-data.ts';
import {
  createEditModel,
  createEditModelReducer,
  formatDroppedEditsNotice,
  reduceEditModel,
  requestBody,
  shownValues,
} from '../src/lib/form-edits.ts';
import {
  alertRuleLockedKeys,
  alertRuleModelValues,
  applyRecipientEdit,
  buildAlertRulePatch,
  buildDeviceAssociationPayload,
  buildPortalSavePatch,
  createDeviceAssociationRows,
  portalLockedKeys,
  portalModelValues,
  reconcileDeviceAssociationRows,
  reconcileLockedBitfield,
  reconcileRecipientDialogAfterReload,
  removeRecipientByEmail,
  type AlertRuleFormValues,
  type PortalFormValues,
} from '../src/lib/prefs-forms.ts';
import { advanceCheckJobWatch } from '../src/lib/send-state.ts';
import {
  build1812RelayNamePatch,
  relayLabelsFromSettings,
} from '../src/settings/relay-names-1812.ts';
import { stripMaskedSecretEdits } from '../src/settings/setting-value-1812.ts';
import type {
  AlertExtraRecipient,
  GatePrefs,
  ResidentPortalPrefs,
  SettingsReply,
} from '../src/types.ts';

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'generated') continue;
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function makeFakeGateServer() {
  let prefsRev = 1;
  let loginRev = 1;
  let settingsRev = 1;

  let prefs: GatePrefs = {
    requireStrongAdmin: false,
    gateConfig: { siteName: 'North', areaCodes: '310', memorySize: '1000' },
    tracker: { enabled: true, tracker1: true, tracker2: false },
    features: { floors: true, elevators: true },
    relayLabels: { '0': 'Main Gate', '1': 'Side Gate' },
    deviceAssociation: [{ name: 'Card', from: '00000', to: '10000' }],
    alerts: {
      extraRecipients: [
        { email: 'alice@example.com', categories: ['repeatedDenied'] },
        { email: 'bob@example.com', categories: ['repeatedDenied'] },
      ],
      repeatedDenied: { enabled: true, threshold: 3, windowMinutes: 10 },
    },
    residentPortal: {
      enabled: true,
      buzzEnabled: true,
      buzzRelays: [0],
      pulseSeconds: 5,
      requirePasskeyForBuzz: false,
      autoSendReroll: false,
      autoSendVisibility: false,
      showSnapshots: true,
      allowRequests: true,
      allowSocialLogin: true,
      maxRerollsPerDay: 3,
    },
  };

  let login: Record<string, unknown> = {
    dksUser: 'saved_user',
    dksPasswordSet: true,
    connType: 'dks_cellular',
    systemFamily: 'series30',
    capabilities: { supportsDkCloud: true, supportsMemPlus: false },
    dksPhone: '5550001111',
    netHost: 'gate.example.test',
    netPort: 1234,
    serialDevice: '/dev/ttyUSB0',
    serialBaud: 19200,
    relayHolds: [],
    dkCloudEnabled: false,
    dkCloudEntrySystemId: null,
  };

  let settings: SettingsReply = {
    fields: [
      {
        key: 'relay0Name',
        value: 'Main',
        gate: 'Main',
        name: 'Relay 0 Name',
        group: 'Relays',
        kind: 'text',
        offset: 0,
        size: 15,
        secret: false,
        note: '',
        editable: true,
        maxLength: 15,
      },
      {
        key: 'boardPassword',
        value: '••••••',
        gate: '••••••',
        name: 'Board password',
        group: 'Security',
        kind: 'text',
        offset: 16,
        size: 6,
        secret: true,
        note: '',
        editable: true,
        maxLength: 6,
      },
      {
        key: 'relay1Time',
        value: '05',
        gate: '05',
        name: 'Relay 1 Time',
        group: 'Relays',
        kind: 'text',
        offset: 32,
        size: 2,
        secret: false,
        note: '',
        editable: true,
        maxLength: 2,
      },
    ],
    pulled: '2026-12-31T00:00:00Z',
    saved: '2026-12-31T00:00:00Z',
    openableRelays: [0, 1, 2],
    cache: {
      files: [],
      conflicts: [],
    },
  };

  const puts: Array<{ path: string; body: Record<string, unknown> }> = [];
  let failGetPaths = new Set<string>();
  let delayedGet:
    | {
        path: string;
        resolve: (value: unknown) => void;
      }
    | undefined;
  let holdNextGetPath: string | null = null;

  const checkRev = (expected: unknown, actual: string) => {
    if (expected !== actual) {
      throw new ApiError('Settings changed by another administrator.', 409, {
        error: 'Settings changed by another administrator.',
        code: 'SETTINGS_CHANGED',
      });
    }
  };

  const gapi: GateApi = async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
    if (method === 'GET') {
      if (failGetPaths.has(reqPath)) {
        throw new Error(`GET ${reqPath} failed`);
      }
      if (holdNextGetPath === reqPath) {
        holdNextGetPath = null;
        return new Promise<T>((resolve) => {
          delayedGet = { path: reqPath, resolve: resolve as (v: unknown) => void };
        });
      }
      if (reqPath === '/prefs') return { ...structuredClone(prefs), revision: `p${prefsRev}` } as T;
      if (reqPath === '/login') return { ...structuredClone(login), revision: `l${loginRev}` } as T;
      if (reqPath === '/settings') {
        return { ...structuredClone(settings), revision: `s${settingsRev}` } as T;
      }
    }

    const payload = (body ?? {}) as Record<string, unknown>;
    if (method === 'PUT' && reqPath === '/prefs') {
      puts.push({ path: reqPath, body: structuredClone(payload) });
      checkRev(payload.expectedRevision, `p${prefsRev}`);
      const { expectedRevision: _rev, ...patch } = payload as GatePrefs & {
        expectedRevision?: string;
      };
      prefs = {
        ...prefs,
        ...patch,
        ...(patch.gateConfig ? { gateConfig: { ...prefs.gateConfig, ...patch.gateConfig } } : {}),
        ...(patch.tracker ? { tracker: { ...prefs.tracker, ...patch.tracker } } : {}),
        ...(patch.features ? { features: { ...prefs.features, ...patch.features } } : {}),
        ...(patch.relayLabels
          ? { relayLabels: { ...prefs.relayLabels, ...patch.relayLabels } }
          : {}),
        ...(patch.alerts
          ? {
              alerts: {
                extraRecipients:
                  patch.alerts.extraRecipients ?? prefs.alerts?.extraRecipients ?? [],
                repeatedDenied: {
                  ...(prefs.alerts?.repeatedDenied ?? {
                    enabled: true,
                    threshold: 3,
                    windowMinutes: 10,
                  }),
                  ...(patch.alerts.repeatedDenied ?? {}),
                },
              },
            }
          : {}),
        ...(patch.residentPortal
          ? { residentPortal: { ...prefs.residentPortal, ...patch.residentPortal } }
          : {}),
      };
      prefsRev += 1;
      return { ...structuredClone(prefs), revision: `p${prefsRev}` } as T;
    }

    if (method === 'PUT' && reqPath === '/login') {
      puts.push({ path: reqPath, body: structuredClone(payload) });
      checkRev(payload.expectedRevision, `l${loginRev}`);
      const { expectedRevision: _rev, ...patch } = payload;
      login = { ...login, ...patch };
      loginRev += 1;
      return { ...structuredClone(login), revision: `l${loginRev}`, changed: true } as T;
    }

    if (method === 'PUT' && reqPath === '/settings') {
      puts.push({ path: reqPath, body: structuredClone(payload) });
      checkRev(payload.expectedRevision, `s${settingsRev}`);
      const { expectedRevision: _rev, ...patch } = payload;
      settings = {
        ...settings,
        fields: settings.fields.map((row) => {
          if (!(row.key in patch)) return row;
          const nextVal = patch[row.key];
          return { ...row, value: typeof nextVal === 'string' ? nextVal : '' };
        }),
      };
      settingsRev += 1;
      return { ...structuredClone(settings), revision: `s${settingsRev}` } as T;
    }

    if (method === 'POST' && reqPath === '/bridges') {
      puts.push({ path: reqPath, body: structuredClone(payload) });
      if (payload.assign === true) {
        checkRev(payload.expectedRevision, `l${loginRev}`);
        login = { ...login, connType: 'serial_bridge', bridgeDevice: payload.deviceId };
        loginRev += 1;
      }
      return {
        bridge: {
          id: 'br-1',
          name: typeof payload.name === 'string' ? payload.name : 'Bridge 1',
        },
        revision: `l${loginRev}`,
      } as T;
    }

    throw new Error(`Unexpected fake server request: ${method} ${reqPath}`);
  };

  return {
    gapi,
    puts,
    setFailGet: (paths: string[]) => {
      failGetPaths = new Set(paths);
    },
    holdNextGet: (reqPath: string) => {
      holdNextGetPath = reqPath;
    },
    releaseDelayedGet: (val: unknown) => {
      const held = delayedGet;
      delayedGet = undefined;
      held?.resolve(val);
    },
    adminBUpdatePrefs: (patch: Partial<GatePrefs>) => {
      prefs = {
        ...prefs,
        ...patch,
        ...(patch.gateConfig ? { gateConfig: { ...prefs.gateConfig, ...patch.gateConfig } } : {}),
        ...(patch.tracker ? { tracker: { ...prefs.tracker, ...patch.tracker } } : {}),
        ...(patch.relayLabels
          ? { relayLabels: { ...prefs.relayLabels, ...patch.relayLabels } }
          : {}),
        ...(patch.alerts
          ? {
              alerts: {
                extraRecipients:
                  patch.alerts.extraRecipients ?? prefs.alerts?.extraRecipients ?? [],
                repeatedDenied: {
                  ...(prefs.alerts?.repeatedDenied ?? {
                    enabled: true,
                    threshold: 3,
                    windowMinutes: 10,
                  }),
                  ...(patch.alerts.repeatedDenied ?? {}),
                },
              },
            }
          : {}),
        ...(patch.residentPortal
          ? { residentPortal: { ...prefs.residentPortal, ...patch.residentPortal } }
          : {}),
      };
      prefsRev += 1;
    },
    adminBUpdateLogin: (patch: Record<string, unknown>) => {
      login = { ...login, ...patch };
      loginRev += 1;
    },
    adminBUpdateSettings: (patch: Record<string, string>) => {
      settings = {
        ...settings,
        fields: settings.fields.map((row) =>
          row.key in patch ? { ...row, value: patch[row.key] ?? row.value } : row,
        ),
      };
      settingsRev += 1;
    },
    snapshot: () => ({
      prefs: structuredClone(prefs),
      prefsRev: `p${prefsRev}`,
      login: structuredClone(login),
      loginRev: `l${loginRev}`,
      settings: structuredClone(settings),
      settingsRev: `s${settingsRev}`,
    }),
  };
}

test('architecture check (AST): PUT /login, /prefs, /settings only in gate-data.ts; POST /login/local-serial & /bridges only in owners', () => {
  const srcRoot = path.resolve(import.meta.dirname, '..', 'src');
  const foundPut: Record<string, string[]> = {
    '/prefs': [],
    '/login': [],
    '/settings': [],
  };
  const foundPostLocalSerial: string[] = [];
  const foundPostBridges: string[] = [];

  for (const file of walkFiles(srcRoot)) {
    const rel = path.relative(srcRoot, file).replaceAll('\\', '/');
    const text = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.arguments.length >= 2) {
        const [methodArg, pathArg] = node.arguments;
        if (methodArg && pathArg && ts.isStringLiteral(methodArg)) {
          if (methodArg.text === 'PUT' && ts.isStringLiteral(pathArg) && pathArg.text in foundPut) {
            const list = foundPut[pathArg.text];
            if (list && !list.includes(rel)) list.push(rel);
          }
          if (methodArg.text === 'POST' && ts.isStringLiteral(pathArg)) {
            if (pathArg.text === '/bridges' && !foundPostBridges.includes(rel)) {
              foundPostBridges.push(rel);
            }
          }
          if (
            methodArg.text === 'POST' &&
            ts.isCallExpression(pathArg) &&
            pathArg.arguments.length >= 2 &&
            pathArg.arguments[1] &&
            ts.isStringLiteral(pathArg.arguments[1]) &&
            pathArg.arguments[1].text === '/login/local-serial' &&
            !foundPostLocalSerial.includes(rel)
          ) {
            foundPostLocalSerial.push(rel);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.deepEqual(foundPut['/prefs'], ['gate-data.ts']);
  assert.deepEqual(foundPut['/login'], ['gate-data.ts']);
  assert.deepEqual(foundPut['/settings'], ['gate-data.ts']);
  assert.deepEqual(foundPostLocalSerial, ['serial/local-sync.ts']);
  assert.deepEqual(foundPostBridges.sort(), [
    'settings/BridgeDevicesCard.tsx',
    'settings/BridgeProvisionDialog.tsx',
  ]);
});

test('createGateResources fake-server scenarios: failed first load blocks writes & stale GET after save is ignored', async () => {
  const srv = makeFakeGateServer();
  const res = createGateResources(srv.gapi);

  // First load fails on all 3 -> zero writes allowed.
  srv.setFailGet(['/prefs', '/login', '/settings']);
  await Promise.all([res.prefs.load(), res.login.load(), res.settings.load()]);
  await assert.rejects(() => res.prefs.save({ requireStrongAdmin: true }, 'p1'));
  await assert.rejects(() => res.login.save({ dksUser: 'x' }, 'l1'));
  await assert.rejects(() => res.settings.save({ relay1Time: '09' }, 's1'));
  assert.equal(srv.puts.length, 0);

  // Recover and load all 3 cleanly.
  srv.setFailGet([]);
  await Promise.all([res.prefs.load(), res.login.load(), res.settings.load()]);

  // Delayed older GET /prefs must NOT overwrite a newer save.
  srv.holdNextGet('/prefs');
  const stalePrefsGet = res.prefs.load();
  await res.prefs.save({ requireStrongAdmin: true }, 'p1');
  assert.equal(res.prefs.getState().revision, 'p2');
  assert.equal(res.prefs.getState().data?.requireStrongAdmin, true);
  srv.releaseDelayedGet({ requireStrongAdmin: false, revision: 'p1' });
  await stalePrefsGet;
  assert.equal(res.prefs.getState().revision, 'p2');
  assert.equal(res.prefs.getState().data?.requireStrongAdmin, true);
});

test('createGateResources scenarios: GateConfig, Tracker, RelayLabels (30 & 1812), StrongAdmin, DeviceAssociation', async () => {
  const srv = makeFakeGateServer();
  const res = createGateResources(srv.gapi);
  await Promise.all([res.prefs.load(), res.settings.load()]);

  // 1. GateConfig: A edits siteName, B edits areaCodes -> 409 -> reload -> A saves -> BOTH survive.
  srv.adminBUpdatePrefs({ gateConfig: { areaCodes: '415' } });
  await assert.rejects(
    () =>
      res.prefs.save({ gateConfig: { siteName: 'South' } }, res.prefs.getState().revision ?? ''),
    (err: unknown) => err instanceof ApiError && err.status === 409,
  );
  await Promise.resolve();
  await Promise.resolve();
  await res.prefs.save({ gateConfig: { siteName: 'South' } }, res.prefs.getState().revision ?? '');
  assert.equal(srv.snapshot().prefs.gateConfig?.siteName, 'South');
  assert.equal(srv.snapshot().prefs.gateConfig?.areaCodes, '415');

  // 2. Tracker + StrongAdmin + Series 30 RelayLabels through shared prefs owner.
  await res.prefs.save({ tracker: { tracker2: true } }, res.prefs.getState().revision ?? '');
  await res.prefs.save({ requireStrongAdmin: true }, res.prefs.getState().revision ?? '');
  await res.prefs.save({ relayLabels: { '0': 'Front' } }, res.prefs.getState().revision ?? '');
  assert.equal(srv.snapshot().prefs.tracker?.tracker2, true);
  assert.equal(srv.snapshot().prefs.requireStrongAdmin, true);
  assert.equal(srv.snapshot().prefs.relayLabels?.['0'], 'Front');

  // 3. Series 1812 Relay name via shared settings owner + relayLabelsFromSettings / build1812RelayNamePatch.
  const loaded = res.settings.getState().data;
  assert.ok(loaded);
  const labels = relayLabelsFromSettings(loaded.fields);
  const patch = build1812RelayNamePatch(0, labels['0'], 'South Gate');
  assert.deepEqual(patch, { relay0Name: 'South Gate' });
  await res.settings.save(patch, res.settings.getState().revision ?? '');
  assert.equal(
    srv.snapshot().settings.fields.find((f) => f.key === 'relay0Name')?.value,
    'South Gate',
  );

  // 4. DeviceAssociation: B changes list underneath A's edit -> the model drops A's edit with notice.
  const baseList = JSON.stringify(res.prefs.getState().data?.deviceAssociation ?? []);
  const bList = [{ name: 'Remote', from: '20000', to: '30000' }];
  let dm = createEditModel<{ deviceAssociation: string }>({ deviceAssociation: baseList }, 'p1');
  dm = reduceEditModel(dm, {
    type: 'edit',
    key: 'deviceAssociation',
    value: JSON.stringify([{ name: 'Mine', from: '00001', to: '00009' }]),
  });
  srv.adminBUpdatePrefs({ deviceAssociation: bList });
  await res.prefs.load();
  dm = reduceEditModel(dm, {
    type: 'reloaded',
    values: {
      deviceAssociation: JSON.stringify(res.prefs.getState().data?.deviceAssociation ?? []),
    },
    revision: res.prefs.getState().revision,
  });
  assert.deepEqual(dm.droppedByReload, ['deviceAssociation']);
  assert.deepEqual(requestBody(dm), {});
});

test('createGateResources scenarios: ResidentPortal (all 10 Save fields + 409) and GateAlerts (per-field + email identity)', async () => {
  const srv = makeFakeGateServer();
  const res = createGateResources(srv.gapi);
  await res.prefs.load();

  // ResidentPortal: all 10 Save fields serialize correctly.
  const basePortal = res.prefs.getState().data?.residentPortal;
  const cases: Array<{
    key: keyof PortalFormValues;
    value: PortalFormValues[keyof PortalFormValues];
    expected: Partial<ResidentPortalPrefs>;
  }> = [
    { key: 'buzzEnabled', value: false, expected: { buzzEnabled: false } },
    { key: 'buzzRelays', value: '0,1', expected: { buzzRelays: [0, 1] } },
    { key: 'pulseSeconds', value: '9', expected: { pulseSeconds: 9 } },
    { key: 'requirePasskeyForBuzz', value: true, expected: { requirePasskeyForBuzz: true } },
    { key: 'autoSendReroll', value: true, expected: { autoSendReroll: true } },
    { key: 'autoSendVisibility', value: true, expected: { autoSendVisibility: true } },
    { key: 'showSnapshots', value: false, expected: { showSnapshots: false } },
    { key: 'allowRequests', value: false, expected: { allowRequests: false } },
    { key: 'allowSocialLogin', value: false, expected: { allowSocialLogin: false } },
    { key: 'maxRerollsPerDay', value: '7', expected: { maxRerollsPerDay: 7 } },
  ];
  for (const item of cases) {
    let pm = createEditModel<PortalFormValues>(portalModelValues(basePortal), 'p1');
    pm = reduceEditModel(pm, { type: 'edit', key: item.key, value: item.value });
    assert.deepEqual(buildPortalSavePatch(pm), item.expected);
  }

  // ResidentPortal: A turns off buzzEnabled, B changes pulseSeconds -> 409 -> reload -> A saves -> BOTH survive.
  srv.adminBUpdatePrefs({
    residentPortal: {
      ...srv.snapshot().prefs.residentPortal,
      pulseSeconds: 11,
    },
  });
  await assert.rejects(() =>
    res.prefs.save({ residentPortal: { buzzEnabled: false } }, res.prefs.getState().revision ?? ''),
  );
  await Promise.resolve();
  await Promise.resolve();
  await res.prefs.save(
    { residentPortal: { buzzEnabled: false } },
    res.prefs.getState().revision ?? '',
  );
  assert.equal(srv.snapshot().prefs.residentPortal?.buzzEnabled, false);
  assert.equal(srv.snapshot().prefs.residentPortal?.pulseSeconds, 11);

  // GateAlerts: A edits threshold, B edits windowMinutes -> reload -> A's retry preserves B's windowMinutes.
  let am = createEditModel<AlertRuleFormValues>(
    alertRuleModelValues({ enabled: true, threshold: 3, windowMinutes: 10 }),
    res.prefs.getState().revision,
  );
  am = reduceEditModel(am, { type: 'edit', key: 'threshold', value: '6' });
  srv.adminBUpdatePrefs({
    alerts: {
      extraRecipients: srv.snapshot().prefs.alerts?.extraRecipients ?? [],
      repeatedDenied: { enabled: true, threshold: 3, windowMinutes: 25 },
    },
  });
  await res.prefs.load();
  am = reduceEditModel(am, {
    type: 'reloaded',
    values: alertRuleModelValues(
      res.prefs.getState().data?.alerts?.repeatedDenied ?? {
        enabled: true,
        threshold: 3,
        windowMinutes: 10,
      },
    ),
    revision: res.prefs.getState().revision,
  });
  await res.prefs.save({ alerts: { repeatedDenied: buildAlertRulePatch(am) } }, am.revision ?? '');
  assert.equal(srv.snapshot().prefs.alerts?.repeatedDenied.threshold, 6);
  assert.equal(srv.snapshot().prefs.alerts?.repeatedDenied.windowMinutes, 25);

  // GateAlerts: recipient removed by B -> applyRecipientEdit returns null (never overwrites shifted item).
  const alice: AlertExtraRecipient = { email: 'alice@example.com', categories: ['repeatedDenied'] };
  const bob: AlertExtraRecipient = { email: 'bob@example.com', categories: ['repeatedDenied'] };
  assert.equal(
    applyRecipientEdit([bob], alice.email, JSON.stringify(alice), { ...alice, label: 'Updated' }),
    null,
  );
});

test('createGateResources scenarios: GateLogin (200, 202 watch, Web Serial preSave->verify), Bridge (use & assign), and board password secret', async () => {
  const srv = makeFakeGateServer();
  const res = createGateResources(srv.gapi);
  await Promise.all([res.login.load(), res.settings.load()]);

  // GateLogin Web Serial preSave -> verify chains revision explicitly.
  const preReply = await res.login.save({ boardModel: '1835' }, 'l1');
  assert.equal(preReply.revision, 'l2');
  const verifyReply = await res.login.save(
    { connType: 'local_serial', masterCode: '4321' },
    preReply.revision ?? '',
    (patch, expectedRevision) => {
      assert.equal(expectedRevision, 'l2');
      return srv.gapi('PUT', '/login', { ...patch, expectedRevision });
    },
  );
  assert.equal(verifyReply.revision, 'l3');

  // Bridge register-with-assign lacks full login in reply: the owner keeps old revision until reload finishes.
  await res.login.save(
    { deviceId: 'br-1', name: 'Bridge 1', claimCode: 'ABCD-EFGH', assign: true },
    'l3',
    async (patch, expectedRevision) => {
      assert.equal(expectedRevision, 'l3');
      const reply = await srv.gapi<{ bridge: { id: string; name: string }; revision: string }>(
        'POST',
        '/bridges',
        { ...patch, expectedRevision },
      );
      return { revision: reply.revision };
    },
  );
  assert.equal(res.login.getState().revision, 'l3');
  assert.equal(srv.snapshot().login.connType, 'serial_bridge');
  await new Promise<void>((r) => queueMicrotask(r));
  assert.equal(res.login.getState().revision, 'l4');
  assert.equal(res.login.getState().data?.connType, 'serial_bridge');

  // 202 watch: done, failed, other job, and fresh post-202 idle all settle cleanly.
  assert.equal(
    advanceCheckJobWatch(
      { jobId: 'j1', seenRunning: false },
      { id: 'j1', state: 'done', what: 'residents' },
    ).outcome,
    'saveOk',
  );
  assert.equal(
    advanceCheckJobWatch(
      { jobId: 'j1', seenRunning: false },
      { id: 'j1', state: 'failed', what: 'residents' },
    ).outcome,
    'saveFailed',
  );
  assert.equal(
    advanceCheckJobWatch(
      { jobId: 'j1', seenRunning: false },
      { id: 'j2', state: 'running', what: 'residents' },
    ).outcome,
    'unknown',
  );
  assert.equal(
    advanceCheckJobWatch({ jobId: 'j1', seenRunning: false }, { state: 'idle' }).outcome,
    'unknown',
  );

  // Board settings password: secret edit dropped on revision change, and masked to '' on saveOk.
  let sm = createEditModel<{ boardPassword: string; relay1Time: string }>(
    { boardPassword: '', relay1Time: '05' },
    's1',
  );
  sm = reduceEditModel(sm, { type: 'edit', key: 'boardPassword', value: 'secret' });
  sm = reduceEditModel(sm, {
    type: 'reloaded',
    values: { boardPassword: '', relay1Time: '05' },
    secretKeys: ['boardPassword'],
    revision: 's2',
  });
  assert.deepEqual(sm.droppedByReload, ['boardPassword']);
  assert.equal(shownValues(sm).boardPassword, '');

  // Shared bitfield lock: Tracker locking relay 1 restores bit 1 while preserving relay 2 edit.
  assert.equal(reconcileLockedBitfield('011', '000', [1]), '001');
  assert.equal(reconcileLockedBitfield('010', '000', [1]), '000');

  // saveFailed never resurrects an edit retired by a reload.
  let om = createEditModel<{ netHost: string }>({ netHost: 'a.test' }, 'l1');
  om = reduceEditModel(om, { type: 'edit', key: 'netHost', value: 'b.test' });
  om = reduceEditModel(om, { type: 'submit', keys: ['netHost'] });
  om = reduceEditModel(om, { type: 'reloaded', values: { netHost: 'c.test' }, revision: 'l2' });
  om = reduceEditModel(om, { type: 'saveFailed', keys: ['netHost'] });
  assert.equal(shownValues(om).netHost, 'c.test');
  assert.deepEqual(requestBody(om), {});
});

test('late reply from an old gate/session resource instance changes nothing after reset', async () => {
  const srv = makeFakeGateServer();
  const oldRes = createGateResources(srv.gapi);
  srv.holdNextGet('/prefs');
  const inFlight = oldRes.prefs.load();

  // Unmount / sign-out / gate switch resets old instance and creates a fresh one.
  oldRes.prefs.reset();
  const newRes = createGateResources(srv.gapi);
  await newRes.prefs.load();
  assert.equal(newRes.prefs.getState().revision, 'p1');

  // Late response for the old instance resolves -> changes neither old nor new instance.
  srv.releaseDelayedGet({ requireStrongAdmin: true, revision: 'p99' });
  await inFlight;
  assert.equal(oldRes.prefs.getState().loaded, false);
  assert.equal(oldRes.prefs.getState().revision, null);
  assert.equal(newRes.prefs.getState().revision, 'p1');
  assert.equal(newRes.prefs.getState().data?.requireStrongAdmin, false);
});

test('GateAlerts dialog advances base revision after 409 reload when adding or editing unchanged recipient, closes when changed/removed', () => {
  const alice: AlertExtraRecipient = {
    email: 'alice@example.test',
    label: 'Alice',
    categories: ['repeatedDenied'],
  };
  const bob: AlertExtraRecipient = {
    email: 'bob@example.test',
    label: 'Bob',
    categories: ['repeatedDenied'],
  };

  // Adding a new recipient: after conflict reload to p2, dialog advances to p2 so second Save works.
  assert.deepEqual(reconcileRecipientDialogAfterReload([alice, bob], null, null, 'p2'), {
    action: 'advance',
    revision: 'p2',
  });

  // Editing Alice while B only added Bob: Alice unchanged -> advances to p2.
  assert.deepEqual(
    reconcileRecipientDialogAfterReload([alice, bob], alice.email, JSON.stringify(alice), 'p2'),
    { action: 'advance', revision: 'p2' },
  );

  // Editing Alice while B changed Alice's label -> closes with message.
  const aliceChanged: AlertExtraRecipient = { ...alice, label: 'Alice Updated' };
  const changedRes = reconcileRecipientDialogAfterReload(
    [aliceChanged, bob],
    alice.email,
    JSON.stringify(alice),
    'p2',
  );
  assert.equal(changedRes.action, 'close');

  // Editing Alice while B removed Alice -> closes with message.
  const removedRes = reconcileRecipientDialogAfterReload(
    [bob],
    alice.email,
    JSON.stringify(alice),
    'p2',
  );
  assert.equal(removedRes.action, 'close');
});

test('formatDroppedEditsNotice distinguishes secrets from fields changed by another admin', () => {
  // Regular field only.
  assert.deepEqual(formatDroppedEditsNotice(['ringCount'], ['password']), [
    'Some unsaved edits were cleared because another administrator changed them: ringCount.',
  ]);

  // Secret only: does NOT claim another admin changed the password itself.
  const secretOnly = formatDroppedEditsNotice(['password'], ['password']);
  assert.deepEqual(secretOnly, ['Settings changed elsewhere. Enter password again.']);
  assert.equal(secretOnly.join(' ').includes('another administrator changed them'), false);

  // Mixed regular + secret.
  assert.deepEqual(
    formatDroppedEditsNotice(['dksHost', 'masterCode'], ['masterCode', 'dksPassword']),
    [
      'Some unsaved edits were cleared because another administrator changed them: dksHost.',
      'Settings changed elsewhere. Enter masterCode again.',
    ],
  );

  // Locked fields get their own plain-English sentence.
  assert.deepEqual(formatDroppedEditsNotice([], [], ['displayLine1']), [
    'Settings changed elsewhere. Unsaved edits that no longer apply were cleared: displayLine1.',
  ]);
});

test('save origin publishes submissionId without secrets and reloads when a load ran during save', async () => {
  let getCount = 0;
  let resolvePut: ((v: unknown) => void) | undefined;
  const gapi: GateApi = <T>(method: string, reqPath: string): Promise<T> => {
    if (method === 'GET' && reqPath === '/prefs') {
      getCount += 1;
      const rev = getCount === 1 ? 'p1' : getCount === 2 ? 'p3' : 'p3';
      return Promise.resolve({ requireStrongAdmin: getCount > 1, revision: rev } as T);
    }
    return new Promise<T>((resolve) => {
      resolvePut = resolve as (v: unknown) => void;
    });
  };

  const res = createGateResources(gapi);
  await res.prefs.load();
  assert.equal(getCount, 1);

  // Start save with submissionId 'sub-1'.
  const saving = res.prefs.save({ requireStrongAdmin: true }, 'p1', undefined, 'sub-1');
  // Intervening load starts and finishes during the save.
  await res.prefs.load();
  assert.equal(getCount, 2);

  // Save resolves with older revision p2 -> origin carries submissionId AND triggers reload GET #3.
  resolvePut?.({ requireStrongAdmin: false, revision: 'p2' });
  await saving;
  assert.deepEqual(res.prefs.getState().origin, {
    kind: 'save',
    submissionId: 'sub-1',
  });
  assert.equal('submitted' in res.prefs.getState().origin, false);
  await new Promise<void>((r) => queueMicrotask(r));
  assert.equal(getCount, 3);
  assert.equal(res.prefs.getState().revision, 'p3');
});

test('reload that locks an edited field records it in lockedByReload (not droppedByReload)', () => {
  let m = createEditModel<{ displayLine1: string }>({ displayLine1: 'Old' }, 's1');
  m = reduceEditModel(m, { type: 'edit', key: 'displayLine1', value: 'Welcome' });
  m = reduceEditModel(m, {
    type: 'reloaded',
    values: { displayLine1: 'Old' },
    lockedKeys: ['displayLine1'],
    revision: 's1',
  });
  assert.deepEqual(m.lockedByReload, ['displayLine1']);
  assert.deepEqual(m.droppedByReload, []);
  assert.equal('displayLine1' in m.entries, false);
});

test('full login save reply replaces previous data so cleared optional fields are not retained', async () => {
  const gapi: GateApi = <T>(method: string, reqPath: string): Promise<T> => {
    if (method === 'GET' && reqPath === '/login') {
      return Promise.resolve({
        connType: 'network_tcp',
        netHost: 'gate.example.test',
        netPort: 1234,
        capabilities: { supportsDkCloud: true, supportsMemPlus: false },
        relayHolds: [],
        revision: 'l1',
      } as T);
    }
    if (method === 'PUT' && reqPath === '/login') {
      return Promise.resolve({
        connType: 'local_serial',
        capabilities: { supportsDkCloud: false, supportsMemPlus: false },
        relayHolds: [],
        revision: 'l2',
      } as T);
    }
    return Promise.reject(new Error(`Unexpected ${method} ${reqPath}`));
  };
  const res = createGateResources(gapi);
  await res.login.load();
  assert.equal(res.login.getState().data?.netHost, 'gate.example.test');
  await res.login.save({ connType: 'local_serial' }, 'l1');
  assert.equal(res.login.getState().revision, 'l2');
  assert.equal(res.login.getState().data?.netHost, undefined);
  assert.equal(res.login.getState().data?.netPort, undefined);
});

test('device association rows reconcile independently by saved original content with stable ids', () => {
  let idSeq = 1;
  const nextId = () => idSeq++;
  const initial = [
    { name: 'Card', from: '00001', to: '00100' },
    { name: 'Fob', from: '00200', to: '00300' },
  ];
  let rows = createDeviceAssociationRows(initial, nextId);
  const firstId = rows[0]?.id;
  // Admin A edits row 0 and adds a new row.
  rows = rows.map((row, i) =>
    i === 0 ? { ...row, current: { name: 'SmartCard', from: '00001', to: '00100' } } : row,
  );
  rows = [
    ...rows,
    { id: nextId(), original: null, current: { name: 'PIN', from: '00400', to: '00450' } },
  ];

  // Admin B edits only row 1 -> A's edited row 0 (same id) and added row survive.
  const afterOther = reconcileDeviceAssociationRows(
    rows,
    [
      { name: 'Card', from: '00001', to: '00100' },
      { name: 'Keyfob', from: '00200', to: '00350' },
    ],
    nextId,
  );
  assert.deepEqual(afterOther.droppedByReload, []);
  assert.equal(afterOther.rows[0]?.id, firstId);
  assert.equal(afterOther.rows[0]?.current.name, 'SmartCard');
  assert.equal(
    afterOther.rows.some((r) => r.current.name === 'PIN'),
    true,
  );
  assert.equal(
    afterOther.rows.some((r) => r.current.name === 'Keyfob'),
    true,
  );

  // Admin B edits row 0 -> A's conflicting row 0 is dropped with notice and payload keeps B's value.
  const afterConflict = reconcileDeviceAssociationRows(
    rows,
    [
      { name: 'Badge', from: '00001', to: '00100' },
      { name: 'Fob', from: '00200', to: '00300' },
    ],
    nextId,
  );
  assert.deepEqual(afterConflict.droppedByReload, ['Card']);
  const payload = buildDeviceAssociationPayload(afterConflict.rows);
  assert.equal(
    payload.some((r) => r.name === 'SmartCard'),
    false,
  );
  assert.equal(
    payload.some((r) => r.name === 'Badge'),
    true,
  );

  // Deleting saved row A keeps a tombstone across an unrelated reload so A is never re-added.
  const delBase = createDeviceAssociationRows(
    [
      { name: 'A', from: '00001', to: '00050' },
      { name: 'B', from: '00100', to: '00150' },
    ],
    nextId,
  );
  const withDeletedA = delBase.map((r, i) => (i === 0 ? { ...r, deleted: true } : r));
  const afterUnrelated = reconcileDeviceAssociationRows(
    withDeletedA,
    [
      { name: 'A', from: '00001', to: '00050' },
      { name: 'B-renamed', from: '00100', to: '00150' },
    ],
    nextId,
  );
  const delPayload = buildDeviceAssociationPayload(afterUnrelated.rows);
  assert.deepEqual(delPayload, [{ name: 'B-renamed', from: '00100', to: '00150' }]);

  // Deleting saved row A while B edits A drops the deletion with a notice and shows B's edited row.
  const afterDeletedConflict = reconcileDeviceAssociationRows(
    withDeletedA,
    [
      { name: 'A-edited', from: '00001', to: '00050' },
      { name: 'B', from: '00100', to: '00150' },
    ],
    nextId,
  );
  assert.deepEqual(afterDeletedConflict.droppedByReload, ['A']);
  assert.equal(
    buildDeviceAssociationPayload(afterDeletedConflict.rows).some((r) => r.name === 'A-edited'),
    true,
  );
});

test('hidden resident portal edits end when buzz or portal is turned off and are never sent', () => {
  const initial = portalModelValues({
    enabled: true,
    buzzEnabled: true,
    requirePasskeyForBuzz: true,
    maxRerollsPerDay: 3,
  });
  let m = createEditModel<PortalFormValues>(initial, 'p1');
  m = reduceEditModel(m, { type: 'edit', key: 'requirePasskeyForBuzz', value: false });

  // B turns Buzz off -> reload locks buzz-only keys and records notice.
  const afterBuzzOff = portalModelValues({
    enabled: true,
    buzzEnabled: false,
    requirePasskeyForBuzz: true,
    maxRerollsPerDay: 3,
  });
  m = reduceEditModel(m, {
    type: 'reloaded',
    values: afterBuzzOff,
    lockedKeys: portalLockedKeys(afterBuzzOff),
    revision: 'p2',
  });
  assert.deepEqual(m.lockedByReload, ['requirePasskeyForBuzz']);

  // A edits a visible field and saves -> requirePasskeyForBuzz is never sent.
  m = reduceEditModel(m, { type: 'edit', key: 'maxRerollsPerDay', value: '5' });
  assert.deepEqual(buildPortalSavePatch(m), { maxRerollsPerDay: 5 });

  // Even without a prior reload, buildPortalSavePatch never sends hidden buzz fields.
  let unReconciled = createEditModel<PortalFormValues>(initial, 'p1');
  unReconciled = reduceEditModel(unReconciled, {
    type: 'edit',
    key: 'requirePasskeyForBuzz',
    value: false,
  });
  unReconciled = reduceEditModel(unReconciled, { type: 'edit', key: 'buzzEnabled', value: false });
  assert.deepEqual(buildPortalSavePatch(unReconciled), { buzzEnabled: false });

  // Turning the whole portal off locks every other field.
  assert.equal(portalLockedKeys({ enabled: false, buzzEnabled: true }).length, 10);
});

test('portal capability locks drop auto-send edits on Local RS-232 and hidden directory changes without losing them while capable', () => {
  const base = portalModelValues({
    enabled: true,
    buzzEnabled: true,
    autoSendReroll: false,
    autoSendVisibility: false,
    maxRerollsPerDay: 3,
  });

  // Server-initiated with hidden directory: both auto-send edits are allowed and sent.
  const fullCaps = { serverInitiated: true, supportsHiddenDirectory: true };
  let m = createEditModel<PortalFormValues>(base, 'p1');
  const fullReducer = createEditModelReducer<PortalFormValues>((v) =>
    portalLockedKeys(v, fullCaps),
  );
  m = fullReducer(m, { type: 'edit', key: 'autoSendReroll', value: true });
  m = fullReducer(m, { type: 'edit', key: 'autoSendVisibility', value: true });
  m = fullReducer(m, { type: 'edit', key: 'maxRerollsPerDay', value: '6' });
  assert.deepEqual(buildPortalSavePatch(m, { caps: fullCaps }), {
    autoSendReroll: true,
    autoSendVisibility: true,
    maxRerollsPerDay: 6,
  });

  // Connection switches to Local RS-232 (same prefs revision): settle ends both auto-send edits with notice.
  const localCaps = { serverInitiated: false, supportsHiddenDirectory: true };
  const localReducer = createEditModelReducer<PortalFormValues>((v) =>
    portalLockedKeys(v, localCaps),
  );
  m = localReducer(m, { type: 'settle' });
  assert.deepEqual(m.lockedByReload, ['autoSendReroll', 'autoSendVisibility']);
  assert.deepEqual(buildPortalSavePatch(m, { caps: localCaps }), { maxRerollsPerDay: 6 });

  // saveOk clears lockedByReload too.
  m = localReducer(m, {
    type: 'saveOk',
    submitted: { maxRerollsPerDay: '6' },
    answer: { maxRerollsPerDay: '6' },
    revision: 'p2',
  });
  assert.deepEqual(m.lockedByReload, []);

  // Returning to server-initiated without hidden directory allows autoSendReroll but drops autoSendVisibility.
  const noHiddenDirCaps = { serverInitiated: true, supportsHiddenDirectory: false };
  const noHiddenReducer = createEditModelReducer<PortalFormValues>((v) =>
    portalLockedKeys(v, noHiddenDirCaps),
  );
  let m2 = createEditModel<PortalFormValues>(base, 'p2');
  m2 = fullReducer(m2, { type: 'edit', key: 'autoSendReroll', value: true });
  m2 = fullReducer(m2, { type: 'edit', key: 'autoSendVisibility', value: true });
  m2 = noHiddenReducer(m2, { type: 'settle' });
  assert.deepEqual(m2.lockedByReload, ['autoSendVisibility']);
  assert.deepEqual(buildPortalSavePatch(m2, { caps: noHiddenDirCaps }), { autoSendReroll: true });

  // Saved [3, 11] with relay 0 added sends [0, 3, 11] without client-side pruning against stale lists.
  const trackerBase = portalModelValues({
    enabled: true,
    buzzEnabled: true,
    buzzRelays: [3, 11],
  });
  let m3 = createEditModel<PortalFormValues>(trackerBase, 'p2');
  m3 = fullReducer(m3, { type: 'edit', key: 'buzzRelays', value: '0,3,11' });
  assert.deepEqual(buildPortalSavePatch(m3, { caps: fullCaps }), { buzzRelays: [0, 3, 11] });

  // lockFields records dropped edits in lockedByReload so GateConfig shows a notice.
  let cfgM = createEditModel<{ antiPassBack: string; siteName: string }>(
    { antiPassBack: 'N', siteName: 'North' },
    'p1',
  );
  cfgM = reduceEditModel(cfgM, { type: 'edit', key: 'antiPassBack', value: 'Y' });
  cfgM = reduceEditModel(cfgM, { type: 'lockFields', keys: ['antiPassBack'] });
  assert.deepEqual(cfgM.lockedByReload, ['antiPassBack']);
  assert.equal('antiPassBack' in cfgM.entries, false);
});

test('unstored portal buzzRelays defaults to first openable relay and is always sent when buzz is on', () => {
  // Relays [1, 2], never configured, Buzz on and untouched -> [1] shown and sent.
  const unstored = portalModelValues({ enabled: true, buzzEnabled: true }, [1, 2]);
  assert.equal(unstored.buzzRelays, '1');
  const m1 = createEditModel<PortalFormValues>(unstored, 'p1');
  assert.deepEqual(buildPortalSavePatch(m1, { buzzRelaysStored: false }), { buzzRelays: [1] });

  // Unstored, tick/untick back to empty -> [] is sent.
  const r = createEditModelReducer<PortalFormValues>(portalLockedKeys);
  let m2 = createEditModel<PortalFormValues>(unstored, 'p1');
  m2 = r(m2, { type: 'edit', key: 'buzzRelays', value: '1,2' });
  m2 = r(m2, { type: 'edit', key: 'buzzRelays', value: '' });
  assert.deepEqual(buildPortalSavePatch(m2, { buzzRelaysStored: false }), { buzzRelays: [] });

  // Stored list [3, 11] untouched -> omitted from patch (no filter, no resend).
  const stored = portalModelValues(
    { enabled: true, buzzEnabled: true, buzzRelays: [3, 11] },
    [1, 2],
  );
  assert.equal(stored.buzzRelays, '3,11');
  const m3 = createEditModel<PortalFormValues>(stored, 'p1');
  assert.deepEqual(buildPortalSavePatch(m3, { buzzRelaysStored: true }), {});
});

test('portal reducer derives locks from resulting values so enabling buzz keeps relays across unrelated reload', () => {
  const portalReducer = createEditModelReducer<PortalFormValues>(portalLockedKeys);
  const buzzOff = portalModelValues({
    enabled: true,
    buzzEnabled: false,
    buzzRelays: [0],
    pulseSeconds: 5,
    requirePasskeyForBuzz: true,
  });
  let m = createEditModel<PortalFormValues>(buzzOff, 'p1');
  m = portalReducer(m, { type: 'edit', key: 'buzzEnabled', value: true });
  m = portalReducer(m, { type: 'edit', key: 'buzzRelays', value: '0,1' });
  m = portalReducer(m, { type: 'edit', key: 'pulseSeconds', value: '9' });
  m = portalReducer(m, { type: 'edit', key: 'requirePasskeyForBuzz', value: false });

  // B changes an unrelated field (maxRerollsPerDay) -> reload keeps saved buzzEnabled: false,
  // but A's local buzzEnabled: true survives so relays, pulse, and passkey all survive and are sent.
  const afterUnrelated = portalModelValues({
    enabled: true,
    buzzEnabled: false,
    buzzRelays: [0],
    pulseSeconds: 5,
    requirePasskeyForBuzz: true,
    maxRerollsPerDay: 8,
  });
  m = portalReducer(m, { type: 'reloaded', values: afterUnrelated, revision: 'p2' });
  assert.deepEqual(m.lockedByReload, []);
  assert.deepEqual(buildPortalSavePatch(m), {
    buzzEnabled: true,
    buzzRelays: [0, 1],
    pulseSeconds: 9,
    requirePasskeyForBuzz: false,
  });

  // Opposite direction: saved buzz on, A edits passkey, B turns buzz off -> passkey ends with notice.
  const buzzOn = portalModelValues({
    enabled: true,
    buzzEnabled: true,
    requirePasskeyForBuzz: true,
  });
  let m2 = createEditModel<PortalFormValues>(buzzOn, 'p1');
  m2 = portalReducer(m2, { type: 'edit', key: 'requirePasskeyForBuzz', value: false });
  m2 = portalReducer(m2, { type: 'reloaded', values: buzzOff, revision: 'p2' });
  assert.deepEqual(m2.lockedByReload, ['requirePasskeyForBuzz']);
  assert.deepEqual(buildPortalSavePatch(m2), {});
});

test('clearing alert threshold then disabling the rule sends only enabled: false', () => {
  const ruleReducer = createEditModelReducer<AlertRuleFormValues>(alertRuleLockedKeys);
  const initial = alertRuleModelValues({ enabled: true, threshold: 3, windowMinutes: 10 });
  let m = createEditModel<AlertRuleFormValues>(initial, 'p1');
  m = ruleReducer(m, { type: 'edit', key: 'threshold', value: '' });
  m = ruleReducer(m, { type: 'edit', key: 'enabled', value: false });
  assert.deepEqual(buildAlertRulePatch(m), { enabled: false });

  // Reloading a disabled rule locks threshold/window edits with notice.
  let m2 = createEditModel<AlertRuleFormValues>(initial, 'p1');
  m2 = ruleReducer(m2, { type: 'edit', key: 'threshold', value: '7' });
  const disabledVals = alertRuleModelValues({ enabled: false, threshold: 3, windowMinutes: 10 });
  m2 = ruleReducer(m2, { type: 'reloaded', values: disabledVals, revision: 'p2' });
  assert.deepEqual(m2.lockedByReload, ['threshold']);
  assert.deepEqual(buildAlertRulePatch(m2), {});

  // Saved rule off, A turns rule on + edits threshold, B changes unrelated pref -> threshold survives.
  let m3 = createEditModel<AlertRuleFormValues>(disabledVals, 'p1');
  m3 = ruleReducer(m3, { type: 'edit', key: 'enabled', value: true });
  m3 = ruleReducer(m3, { type: 'edit', key: 'threshold', value: '6' });
  m3 = ruleReducer(m3, { type: 'reloaded', values: disabledVals, revision: 'p2' });
  assert.deepEqual(m3.lockedByReload, []);
  assert.deepEqual(buildAlertRulePatch(m3), { enabled: true, threshold: 6 });
});

test('late save success and late save 409 after reset change nothing and launch no GET', async () => {
  let getCount = 0;
  let resolvePut: ((v: unknown) => void) | undefined;
  let rejectPut: ((e: unknown) => void) | undefined;
  let mode: 'resolve' | 'reject' = 'resolve';

  const gapi: GateApi = async <T>(method: string, reqPath: string): Promise<T> => {
    if (method === 'GET' && reqPath === '/prefs') {
      getCount += 1;
      return { requireStrongAdmin: false, revision: 'p1' } as T;
    }
    return new Promise<T>((resolve, reject) => {
      if (mode === 'resolve') resolvePut = resolve as (v: unknown) => void;
      else rejectPut = reject;
    });
  };

  // Case 1: deferred save resolves after reset -> rejects AbortError and state stays reset/unloaded.
  const res1 = createGateResources(gapi);
  await res1.prefs.load();
  assert.equal(getCount, 1);
  mode = 'resolve';
  const saveOk = res1.prefs.save({ requireStrongAdmin: true }, 'p1');
  res1.prefs.reset();
  resolvePut?.({ requireStrongAdmin: true, revision: 'p2' });
  await assert.rejects(
    () => saveOk,
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
  assert.equal(res1.prefs.getState().loaded, false);
  assert.equal(res1.prefs.getState().data, null);
  assert.equal(res1.prefs.getState().revision, null);
  assert.equal(getCount, 1);

  // Case 2: deferred save rejects 409 SETTINGS_CHANGED after reset -> no GET launched.
  const res2 = createGateResources(gapi);
  await res2.prefs.load();
  assert.equal(getCount, 2);
  mode = 'reject';
  const save409 = res2.prefs.save({ requireStrongAdmin: true }, 'p1');
  res2.prefs.reset();
  rejectPut?.(new ApiError('Changed', 409, { error: 'Changed', code: 'SETTINGS_CHANGED' }));
  await assert.rejects(() => save409);
  await Promise.resolve();
  assert.equal(res2.prefs.getState().loaded, false);
  assert.equal(res2.prefs.getState().revision, null);
  assert.equal(getCount, 2);
});

test('PUT /settings without fields adopts submitted values (secrets masked) with new revision and reloads once', async () => {
  let getCount = 0;
  const gapi: GateApi = <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
    if (method === 'GET' && reqPath === '/settings') {
      getCount += 1;
      return Promise.resolve({
        fields: [
          {
            key: 'relay0Name',
            value: getCount === 1 ? 'Main' : 'Front Gate',
            gate: 'Main',
            name: 'Relay 0 Name',
            group: 'Relays',
            kind: 'text',
            offset: 0,
            size: 15,
            secret: false,
            note: '',
            editable: true,
            maxLength: 15,
          },
          {
            key: 'boardPassword',
            value: '••••••',
            gate: '••••••',
            name: 'Board password',
            group: 'Security',
            kind: 'text',
            offset: 16,
            size: 6,
            secret: true,
            note: '',
            editable: true,
            maxLength: 6,
          },
        ],
        pulled: '2026-12-31T00:00:00Z',
        saved: '2026-12-31T00:00:00Z',
        cache: { files: [], conflicts: [] },
        revision: getCount === 1 ? 's1' : 's2',
      } as T);
    }
    if (method === 'PUT' && reqPath === '/settings') {
      const payload = (body ?? {}) as Record<string, unknown>;
      assert.equal(payload.expectedRevision, 's1');
      // Server returns no `fields` array.
      return Promise.resolve({
        changed: [{ name: 'Relay 0 Name', from: 'Main', to: 'Front Gate' }],
        changedBlocks: [1],
        revision: 's2',
      } as T);
    }
    return Promise.reject(new Error(`Unexpected ${method} ${reqPath}`));
  };

  const res = createGateResources(gapi);
  await res.settings.load();
  assert.equal(getCount, 1);

  const states: { rev: string | null; name: string; pw: string }[] = [];
  const unsub = res.settings.subscribe((st) => {
    const name = st.data?.fields.find((f) => f.key === 'relay0Name')?.value ?? '';
    const pw = st.data?.fields.find((f) => f.key === 'boardPassword')?.value ?? '';
    states.push({ rev: st.revision, name, pw });
  });

  await res.settings.save({ relay0Name: 'Front Gate', boardPassword: 'secret' }, 's1');
  await new Promise<void>((r) => queueMicrotask(r));
  unsub();

  // First emission after save already shows adopted name + masked password + s2 (never old "Main" with s2).
  const firstS2 = states.find((s) => s.rev === 's2');
  assert.ok(firstS2);
  assert.equal(firstS2.name, 'Front Gate');
  assert.equal(firstS2.pw, '••••••');
  assert.equal(
    states.some((s) => s.rev === 's2' && s.name === 'Main'),
    false,
  );
  // Background reload ran once.
  assert.equal(getCount, 2);
});

test('table-driven 4-case matrix for every /prefs and /settings card (other field, same field, failed load, stale GET)', async () => {
  interface CardScenario {
    name: string;
    resource: 'prefs' | 'settings';
    getSnapshot: (res: GateResources) => Record<string, unknown>;
    editA: { key: string; value: unknown; toPatch: (val: unknown) => Record<string, unknown> };
    adminBChangeOther: (srv: ReturnType<typeof makeFakeGateServer>) => void;
    adminBChangeSame: (srv: ReturnType<typeof makeFakeGateServer>) => void;
    verifyBothSurvived: (srv: ReturnType<typeof makeFakeGateServer>, res: GateResources) => void;
    verifySameFieldValue: (res: GateResources) => unknown;
    /** True when B changes the field to a third value distinct from both A's edit and the starting baseline. */
    expectDroppedNotice?: boolean;
    staleGetPayload: Record<string, unknown>;
  }

  const cards: CardScenario[] = [
    {
      name: 'GateConfig',
      resource: 'prefs',
      getSnapshot: (r) => ({ ...(r.prefs.getState().data?.gateConfig ?? {}) }),
      editA: {
        key: 'memorySize',
        value: '500',
        toPatch: (v) => ({ gateConfig: { memorySize: v } }),
      },
      adminBChangeOther: (s) =>
        s.adminBUpdatePrefs({ gateConfig: { ...s.snapshot().prefs.gateConfig, areaCodes: '415' } }),
      adminBChangeSame: (s) =>
        s.adminBUpdatePrefs({
          gateConfig: { ...s.snapshot().prefs.gateConfig, memorySize: '2000' },
        }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.gateConfig?.memorySize, '500');
        assert.equal(s.snapshot().prefs.gateConfig?.areaCodes, '415');
      },
      verifySameFieldValue: (r) => r.prefs.getState().data?.gateConfig?.memorySize,
      staleGetPayload: { gateConfig: { memorySize: '100', areaCodes: '310' }, revision: 'p0' },
    },
    {
      name: 'Tracker',
      resource: 'prefs',
      getSnapshot: (r) => ({ ...(r.prefs.getState().data?.tracker ?? {}) }),
      editA: { key: 'tracker1', value: true, toPatch: (v) => ({ tracker: { tracker1: v } }) },
      adminBChangeOther: (s) =>
        s.adminBUpdatePrefs({ tracker: { ...s.snapshot().prefs.tracker, tracker2: true } }),
      adminBChangeSame: (s) =>
        s.adminBUpdatePrefs({ tracker: { ...s.snapshot().prefs.tracker, tracker1: true } }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.tracker?.tracker1, true);
        assert.equal(s.snapshot().prefs.tracker?.tracker2, true);
      },
      verifySameFieldValue: (r) => r.prefs.getState().data?.tracker?.tracker1,
      // Boolean converged to B's identical value ( drops silently with no conflict).
      expectDroppedNotice: false,
      staleGetPayload: {
        tracker: { enabled: true, tracker1: false, tracker2: false },
        revision: 'p0',
      },
    },
    {
      name: 'RelayLabels (Series 30)',
      resource: 'prefs',
      getSnapshot: (r) => ({ ...(r.prefs.getState().data?.relayLabels ?? {}) }),
      editA: { key: '0', value: 'East Gate', toPatch: (v) => ({ relayLabels: { '0': v } }) },
      adminBChangeOther: (s) =>
        s.adminBUpdatePrefs({
          relayLabels: { ...s.snapshot().prefs.relayLabels, '1': 'West Gate' },
        }),
      adminBChangeSame: (s) =>
        s.adminBUpdatePrefs({
          relayLabels: { ...s.snapshot().prefs.relayLabels, '0': 'North Gate' },
        }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.relayLabels?.['0'], 'East Gate');
        assert.equal(s.snapshot().prefs.relayLabels?.['1'], 'West Gate');
      },
      verifySameFieldValue: (r) => r.prefs.getState().data?.relayLabels?.['0'],
      staleGetPayload: { relayLabels: { '0': 'Old Main' }, revision: 'p0' },
    },
    {
      name: 'RelayLabels (Series 1812)',
      resource: 'settings',
      getSnapshot: (r) => ({
        relay0Name:
          r.settings.getState().data?.fields.find((f) => f.key === 'relay0Name')?.value ?? '',
      }),
      editA: {
        key: 'relay0Name',
        value: 'South',
        toPatch: (v) => build1812RelayNamePatch(0, 'Main', String(v)),
      },
      adminBChangeOther: (s) => s.adminBUpdateSettings({ relay1Time: '09' }),
      adminBChangeSame: (s) => s.adminBUpdateSettings({ relay0Name: 'North' }),
      verifyBothSurvived: (s) => {
        assert.equal(
          s.snapshot().settings.fields.find((f) => f.key === 'relay0Name')?.value,
          'South',
        );
        assert.equal(s.snapshot().settings.fields.find((f) => f.key === 'relay1Time')?.value, '09');
      },
      verifySameFieldValue: (r) =>
        r.settings.getState().data?.fields.find((f) => f.key === 'relay0Name')?.value,
      staleGetPayload: {
        fields: [],
        pulled: '2026-12-31T00:00:00Z',
        saved: '2026-12-31T00:00:00Z',
        cache: { files: [], conflicts: [] },
        revision: 's0',
      },
    },
    {
      name: 'BoardSettings (with secret)',
      resource: 'settings',
      getSnapshot: (r) => ({
        relay1Time:
          r.settings.getState().data?.fields.find((f) => f.key === 'relay1Time')?.value ?? '',
      }),
      editA: {
        key: 'relay1Time',
        value: '08',
        toPatch: (v) =>
          stripMaskedSecretEdits(
            [
              { key: 'boardPassword', secret: true },
              { key: 'relay1Time', secret: false },
            ],
            { relay1Time: String(v), boardPassword: '••••••' },
          ),
      },
      adminBChangeOther: (s) => s.adminBUpdateSettings({ relay0Name: 'Lobby' }),
      adminBChangeSame: (s) => s.adminBUpdateSettings({ relay1Time: '12' }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().settings.fields.find((f) => f.key === 'relay1Time')?.value, '08');
        assert.equal(
          s.snapshot().settings.fields.find((f) => f.key === 'relay0Name')?.value,
          'Lobby',
        );
      },
      verifySameFieldValue: (r) =>
        r.settings.getState().data?.fields.find((f) => f.key === 'relay1Time')?.value,
      staleGetPayload: {
        fields: [],
        pulled: '2026-12-31T00:00:00Z',
        saved: '2026-12-31T00:00:00Z',
        cache: { files: [], conflicts: [] },
        revision: 's0',
      },
    },
    {
      name: 'Alerts',
      resource: 'prefs',
      getSnapshot: (r) => ({
        ...alertRuleModelValues(
          r.prefs.getState().data?.alerts?.repeatedDenied ?? {
            enabled: true,
            threshold: 3,
            windowMinutes: 10,
          },
        ),
      }),
      editA: {
        key: 'threshold',
        value: '5',
        toPatch: (v) => {
          let m = createEditModel<AlertRuleFormValues>(
            alertRuleModelValues({ enabled: true, threshold: 3, windowMinutes: 10 }),
            'p1',
          );
          m = reduceEditModel(m, { type: 'edit', key: 'threshold', value: String(v) });
          return { alerts: { repeatedDenied: buildAlertRulePatch(m) } };
        },
      },
      adminBChangeOther: (s) =>
        s.adminBUpdatePrefs({
          alerts: {
            extraRecipients: [],
            repeatedDenied: { enabled: true, threshold: 3, windowMinutes: 20 },
          },
        }),
      adminBChangeSame: (s) =>
        s.adminBUpdatePrefs({
          alerts: {
            extraRecipients: [],
            repeatedDenied: { enabled: true, threshold: 9, windowMinutes: 10 },
          },
        }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.alerts?.repeatedDenied.threshold, 5);
        assert.equal(s.snapshot().prefs.alerts?.repeatedDenied.windowMinutes, 20);
      },
      verifySameFieldValue: (r) =>
        String(r.prefs.getState().data?.alerts?.repeatedDenied.threshold),
      staleGetPayload: {
        alerts: {
          extraRecipients: [],
          repeatedDenied: { enabled: true, threshold: 1, windowMinutes: 10 },
        },
        revision: 'p0',
      },
    },
    {
      name: 'DeviceAssociation',
      resource: 'prefs',
      getSnapshot: (r) => ({
        deviceAssociation: JSON.stringify(r.prefs.getState().data?.deviceAssociation ?? []),
      }),
      editA: {
        key: 'deviceAssociation',
        value: JSON.stringify([{ name: 'Keyfob', from: '00001', to: '00100' }]),
        toPatch: (v) => ({
          deviceAssociation: JSON.parse(String(v)) as { name: string; from: string; to: string }[],
        }),
      },
      adminBChangeOther: (s) => s.adminBUpdatePrefs({ requireStrongAdmin: true }),
      adminBChangeSame: (s) =>
        s.adminBUpdatePrefs({
          deviceAssociation: [{ name: 'Remote', from: '00200', to: '00300' }],
        }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.deviceAssociation?.[0]?.name, 'Keyfob');
        assert.equal(s.snapshot().prefs.requireStrongAdmin, true);
      },
      verifySameFieldValue: (r) => JSON.stringify(r.prefs.getState().data?.deviceAssociation ?? []),
      staleGetPayload: { deviceAssociation: [], revision: 'p0' },
    },
    {
      name: 'ResidentPortal',
      resource: 'prefs',
      getSnapshot: (r) => ({ ...portalModelValues(r.prefs.getState().data?.residentPortal) }),
      editA: {
        key: 'pulseSeconds',
        value: '12',
        toPatch: (v) => {
          let m = createEditModel<PortalFormValues>(
            portalModelValues({ enabled: true, buzzEnabled: true }),
            'p1',
          );
          m = reduceEditModel(m, { type: 'edit', key: 'pulseSeconds', value: String(v) });
          return { residentPortal: buildPortalSavePatch(m) };
        },
      },
      adminBChangeOther: (s) =>
        s.adminBUpdatePrefs({
          residentPortal: { ...s.snapshot().prefs.residentPortal, buzzEnabled: false },
        }),
      adminBChangeSame: (s) =>
        s.adminBUpdatePrefs({
          residentPortal: { ...s.snapshot().prefs.residentPortal, pulseSeconds: 20 },
        }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.residentPortal?.pulseSeconds, 12);
        assert.equal(s.snapshot().prefs.residentPortal?.buzzEnabled, false);
      },
      verifySameFieldValue: (r) => String(r.prefs.getState().data?.residentPortal?.pulseSeconds),
      staleGetPayload: { residentPortal: { pulseSeconds: 5, buzzEnabled: true }, revision: 'p0' },
    },
    {
      name: 'StrongAdmin',
      resource: 'prefs',
      getSnapshot: (r) => ({
        requireStrongAdmin: Boolean(r.prefs.getState().data?.requireStrongAdmin),
      }),
      editA: {
        key: 'requireStrongAdmin',
        value: true,
        toPatch: (v) => ({ requireStrongAdmin: Boolean(v) }),
      },
      adminBChangeOther: (s) => s.adminBUpdatePrefs({ relayLabels: { '0': 'VIP' } }),
      adminBChangeSame: (s) => s.adminBUpdatePrefs({ requireStrongAdmin: true }),
      verifyBothSurvived: (s) => {
        assert.equal(s.snapshot().prefs.requireStrongAdmin, true);
        assert.equal(s.snapshot().prefs.relayLabels?.['0'], 'VIP');
      },
      verifySameFieldValue: (r) => Boolean(r.prefs.getState().data?.requireStrongAdmin),
      // Boolean converged to B's identical value ( drops silently with no conflict).
      expectDroppedNotice: false,
      staleGetPayload: { requireStrongAdmin: false, revision: 'p0' },
    },
  ];

  // Ensure removeRecipientByEmail removes by address, never index.
  const removed = removeRecipientByEmail(
    [
      { email: 'first@example.test', label: 'First', categories: ['repeatedDenied'] },
      { email: 'second@example.test', label: 'Second', categories: ['repeatedDenied'] },
    ],
    'FIRST@example.test',
  );
  assert.equal(removed?.length, 1);
  assert.equal(removed?.[0]?.email, 'second@example.test');
  assert.equal(removeRecipientByEmail([], 'missing@example.test'), null);

  for (const card of cards) {
    // 1. Other field changed by B -> 409 -> reload -> A saves again -> both survive.
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      await target.load();
      let m = createEditModel<Record<string, unknown>>(
        card.getSnapshot(res),
        target.getState().revision,
      );
      m = reduceEditModel(m, { type: 'edit', key: card.editA.key, value: card.editA.value });
      card.adminBChangeOther(srv);
      await assert.rejects(() =>
        target.save(card.editA.toPatch(card.editA.value), m.revision ?? ''),
      );
      await new Promise<void>((r) => queueMicrotask(r));
      m = reduceEditModel(m, {
        type: 'reloaded',
        values: card.getSnapshot(res),
        revision: target.getState().revision,
      });
      assert.deepEqual(
        m.droppedByReload,
        [],
        `${card.name}: other-field reload should not drop A's edit`,
      );
      await target.save(card.editA.toPatch(card.editA.value), m.revision ?? '');
      card.verifyBothSurvived(srv, res);
    }

    // 2. Same field changed by B -> 409 -> reload -> A's edit ends with droppedByReload notice.
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      await target.load();
      let m = createEditModel<Record<string, unknown>>(
        card.getSnapshot(res),
        target.getState().revision,
      );
      m = reduceEditModel(m, { type: 'edit', key: card.editA.key, value: card.editA.value });
      card.adminBChangeSame(srv);
      await assert.rejects(() =>
        target.save(card.editA.toPatch(card.editA.value), m.revision ?? ''),
      );
      await new Promise<void>((r) => queueMicrotask(r));
      m = reduceEditModel(m, {
        type: 'reloaded',
        values: card.getSnapshot(res),
        revision: target.getState().revision,
      });
      if (card.expectDroppedNotice === false) {
        assert.equal(
          card.editA.key in m.entries,
          false,
          `${card.name}: converged boolean edit should end cleanly`,
        );
      } else {
        assert.ok(
          m.droppedByReload.includes(card.editA.key),
          `${card.name}: same-field reload should record droppedByReload`,
        );
      }
      assert.equal(
        shownValues(m)[card.editA.key],
        card.verifySameFieldValue(res),
        `${card.name}: shown value should match B's saved value`,
      );
    }

    // 3. First load failed -> no write possible (zero PUTs).
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      const getPath = card.resource === 'prefs' ? '/prefs' : '/settings';
      srv.setFailGet([getPath]);
      await target.load();
      assert.equal(
        target.getState().loaded,
        false,
        `${card.name}: failed load leaves loaded=false`,
      );
      await assert.rejects(() => target.save(card.editA.toPatch(card.editA.value), 'missing'));
      assert.equal(srv.puts.length, 0, `${card.name}: failed load must block all PUTs`);
    }

    // 4. Older GET after a save -> ignored (newer revision preserved).
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      const getPath = card.resource === 'prefs' ? '/prefs' : '/settings';
      await target.load();
      const startRev = target.getState().revision ?? '';
      srv.holdNextGet(getPath);
      const staleLoad = target.load();
      await target.save(card.editA.toPatch(card.editA.value), startRev);
      const revAfterSave = target.getState().revision;
      srv.releaseDelayedGet(card.staleGetPayload);
      await staleLoad;
      assert.equal(
        target.getState().revision,
        revAfterSave,
        `${card.name}: older GET must not roll back revision`,
      );
    }

    // 5. Owner got a newer snapshot the form has not handled yet -> save sends nothing (zero PUTs).
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      await target.load();
      const formBasedOn = target.getState().revision ?? '';
      card.adminBChangeOther(srv);
      await target.load();
      assert.notEqual(target.getState().revision, formBasedOn);
      await assert.rejects(
        () => target.save(card.editA.toPatch(card.editA.value), formBasedOn),
        (err: unknown) =>
          err instanceof ApiError && err.status === 409 && err.code === 'SETTINGS_CHANGED',
      );
      assert.equal(srv.puts.length, 0, `${card.name}: stale form basedOn must send zero PUTs`);
    }

    // 6. Same revision, field newly locked -> edit is removed so Save won't include it.
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      await target.load();
      const snap = card.getSnapshot(res);
      let m = createEditModel<Record<string, unknown>>(snap, target.getState().revision);
      m = reduceEditModel(m, { type: 'edit', key: card.editA.key, value: card.editA.value });
      m = reduceEditModel(m, {
        type: 'reloaded',
        values: snap,
        lockedKeys: [card.editA.key],
        revision: target.getState().revision,
      });
      assert.equal(
        card.editA.key in m.entries,
        false,
        `${card.name}: newly locked field edit must end`,
      );
      assert.equal(
        card.editA.key in requestBody(m),
        false,
        `${card.name}: newly locked field must not be sent`,
      );
    }

    // 7. Typing during the own save survives after saveOk.
    {
      const srv = makeFakeGateServer();
      const res = createGateResources(srv.gapi);
      const target = card.resource === 'prefs' ? res.prefs : res.settings;
      await target.load();
      const snap = card.getSnapshot(res);
      const submittedVal = card.editA.value;
      const typedDuringSave =
        typeof submittedVal === 'boolean' ? !submittedVal : `${String(submittedVal)}-2`;
      let m = createEditModel<Record<string, unknown>>(snap, target.getState().revision);
      m = reduceEditModel(m, { type: 'edit', key: card.editA.key, value: submittedVal });
      m = reduceEditModel(m, { type: 'submit', keys: [card.editA.key] });
      // User keeps typing while the save is in flight.
      m = reduceEditModel(m, { type: 'edit', key: card.editA.key, value: typedDuringSave });
      await target.save(card.editA.toPatch(submittedVal), m.revision ?? '');
      m = reduceEditModel(m, {
        type: 'saveOk',
        submitted: { [card.editA.key]: submittedVal },
        answer: { [card.editA.key]: submittedVal },
        revision: target.getState().revision,
      });
      assert.equal(
        shownValues(m)[card.editA.key],
        typedDuringSave,
        `${card.name}: typing during own save must survive saveOk`,
      );
    }
  }
});
