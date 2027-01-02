import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import { act, createElement } from 'react';
import { ApiError, GateCapabilitiesContext, type GateApi } from '../src/api.ts';
import { createGateResources, GateResourcesContext } from '../src/gate-data.ts';
import { useGateSettings, type GateSettings } from '../src/settings/useGateSettings.ts';
import type { GateSettingRow, SettingsReply } from '../src/types.ts';
import { installFakeDom } from './fake-dom.ts';
import { must } from './helpers.ts';

const LEVEL = 'sec2tz1Relays';
const TRACKER_1 = [0, 2, 11, 12, 13, 14, 15, 16, 17, 18];
const mask = (...relays: number[]) =>
  Array.from({ length: 19 }, (_, relay) => (relays.includes(relay) ? '1' : '0')).join('');

interface FakeServer {
  state: { values: Record<string, string>; openableRelays: number[]; revision: number };
  gapi: GateApi;
  /** Another admin's save. */
  change: (next: { values?: Record<string, string>; openableRelays?: number[] }) => void;
}

/** In-memory `/settings` with the server's revision check. */
function makeServer(values: Record<string, string>, openableRelays: number[]): FakeServer {
  const state = { values: { ...values }, openableRelays, revision: 1 };
  const reply = (): SettingsReply & { revision: string } => ({
    pulled: '',
    saved: '',
    cache: { conflicts: [], files: [] },
    openableRelays: state.openableRelays,
    fields: Object.entries(state.values).map(([key, value]): GateSettingRow => ({
      key,
      group: 'Security',
      name: key,
      offset: 0,
      size: 1,
      value,
      gate: value,
      editable: true,
      secret: false,
      note: null,
      maxLength: null,
      kind: 'text',
    })),
    revision: `r${state.revision}`,
  });
  const gapi: GateApi = <T>(method: string, _sub: string, body?: unknown): Promise<T> => {
    if (method === 'PUT') {
      const { expectedRevision, ...patch } = body as Record<string, string>;
      if (expectedRevision !== `r${state.revision}`) {
        return Promise.reject(new ApiError('Changed', 409, { code: 'SETTINGS_CHANGED' }));
      }
      Object.assign(state.values, patch);
      state.revision += 1;
    }
    return Promise.resolve(reply() as T);
  };
  const change: FakeServer['change'] = (next) => {
    Object.assign(state.values, next.values);
    state.openableRelays = next.openableRelays ?? state.openableRelays;
    state.revision += 1;
  };
  return { state, gapi, change };
}

async function withHook(
  server: FakeServer,
  run: (hook: {
    settings: () => GateSettings;
    edit: (key: string, value: string) => Promise<void>;
    save: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const { container, restore } = installFakeDom();
  // Loaded dynamically so globalThis.window/document exist before react-dom evaluates.
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);
  const capabilities = normalizeGateCapabilities({
    systemFamily: 'series30',
    supportsRelay0: true,
    supportsTracker: true,
    maxRelays: 19,
  });
  const resources = createGateResources(server.gapi);
  let latest: GateSettings | null = null;
  function Probe() {
    latest = useGateSettings(server.gapi);
    return null;
  }
  const settings = () => must(latest);
  const settle = async (action: () => unknown) => {
    await act(async () => {
      await action();
      await new Promise((resolve) => setImmediate(resolve));
    });
  };
  try {
    await settle(() => {
      root.render(
        createElement(
          GateCapabilitiesContext.Provider,
          { value: capabilities },
          createElement(GateResourcesContext.Provider, { value: resources }, createElement(Probe)),
        ),
      );
    });
    await run({
      settings,
      edit: (key, value) =>
        settle(() => {
          settings().edit(must(settings().field(key)), value);
        }),
      save: () =>
        settle(() =>
          settings()
            .save()
            .catch(() => null),
        ),
    });
  } finally {
    await settle(() => {
      root.unmount();
    });
    restore();
  }
}

test('useGateSettings keeps another admin’s change when Tracker is turned off in the same reload', async () => {
  const server = makeServer({ [LEVEL]: mask() }, TRACKER_1);
  await withHook(server, async ({ settings, edit, save }) => {
    await edit(LEVEL, mask(0, 11));
    server.change({ values: { [LEVEL]: mask(2) }, openableRelays: [0, 1, 2] });
    await save();
    assert.deepEqual(settings().edits, {});
    assert.deepEqual(settings().droppedByReload, [LEVEL]);
    await save();
    assert.equal(server.state.values[LEVEL], mask(2));
  });
});

test('useGateSettings removes relays hidden by a Tracker change from a draft and reports it', async () => {
  const server = makeServer({ [LEVEL]: mask() }, TRACKER_1);
  await withHook(server, async ({ settings, edit, save }) => {
    await edit(LEVEL, mask(0, 11));
    server.change({ openableRelays: [0, 1, 2] });
    await save();
    assert.deepEqual(settings().edits, { [LEVEL]: mask(0) });
    assert.deepEqual(settings().lockedByReload, [LEVEL]);
    await save();
    assert.equal(server.state.values[LEVEL], mask(0));
  });
});

test('useGateSettings never saves a relay’s own settings once it commands a Tracker', async () => {
  const server = makeServer({ relay1Tone: '3', relay1Elevators: '00000000' }, [0, 1, 2]);
  await withHook(server, async ({ settings, edit, save }) => {
    await edit('relay1Tone', '5');
    await edit('relay1Elevators', '10000000');
    server.change({ openableRelays: TRACKER_1 });
    await save();
    assert.deepEqual(settings().lockedByReload, ['relay1Tone']);
    await save();
    assert.deepEqual(server.state.values, { relay1Tone: '3', relay1Elevators: '10000000' });
  });
});
