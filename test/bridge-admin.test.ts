import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useCallback, useEffect, useRef } from 'react';
import { runWhileCurrent } from '../src/lib/request-guard.ts';
import { useBridgeAdminOta } from '../src/settings/bridge-admin/useBridgeAdminOta.ts';
import type { BridgeAdminClient } from '../src/settings/bridge-admin/shared.ts';
import {
  BRIDGE_ADMIN_MESSAGES,
  buildBridgeConfigDiff,
  buildRadioSettingsDiff,
  canSubmitRadioAction,
  computeE220FreqKhz,
  configDiffNeedsRestart,
  diffBridgeConfig,
  E220_DOORKING_PRESET,
  evaluateBridgeAdminState,
  getBridgeStatusDisplayModel,
  getE220BandInfo,
  getE220PowerOptions,
  isE220NoReplyError,
  validateBridgeConfigDraft,
  validateE220Draft,
  validateRadioSettings,
  validateRc9AtCommand,
  validateRc9AtCommands,
} from '../src/settings/bridge-admin-helpers.ts';
import { ApiError } from '../src/api.ts';
import type {
  BridgeAdminConfig,
  BridgeAdminStatus,
  BridgeConfigTrialStatus,
  BridgeDeviceInfo,
} from '../src/types.ts';

function makeBridge(overrides: Partial<BridgeDeviceInfo> = {}): BridgeDeviceInfo {
  return {
    id: '0123456789abcdef',
    displayId: '0123456789abcdef',
    name: 'Main Gate Bridge',
    state: 'assigned',
    online: true,
    serialReady: true,
    boardVariant: 'p4-eth',
    chipRev: '3.0',
    keySource: 'ecdsa_efuse',
    connectedSince: '2026-12-14T00:00:00Z',
    lastSeenAt: '2026-12-14T01:00:00Z',
    firmware: '1.7.0',
    link: 'ethernet',
    wifiRssi: null,
    uptimeS: 1200,
    serialBaud: 19200,
    counters: { rxBytes: 100, txBytes: 200, dropped: 0 },
    registeredBy: 'admin',
    registeredAt: '2026-12-14T00:00:00Z',
    revokedAt: null,
    radio: 'ok',
    features: ['admin', 'radio_at'],
    adminInFlight: null,
    stickUpdate: null,
    ...overrides,
  };
}

function makeStatus(overrides: Partial<BridgeAdminStatus> = {}): BridgeAdminStatus {
  return {
    firmware: '1.7.0',
    idf: 'v6.1.1',
    boardVariant: 'p4-eth',
    chipRev: '3.0',
    keySource: 'ecdsa_efuse',
    features: ['admin', 'radio_at'],
    flashEncryptionEnabled: true,
    nvsEncrypted: true,
    uptimeS: 3600,
    resetReason: 'POWERON',
    crash: null,
    heap: { internalFree: 100000, internalMinFree: 80000, psramFree: 16000000 },
    stacks: { main: 2048 },
    network: {
      link: 'ethernet',
      ethLinkUp: true,
      ipv4Mode: 'dhcp',
      ipv4: '192.0.2.10',
      gateway: '192.0.2.1',
      dns: '192.0.2.1',
      wifiSsid: 'SiteWifi',
      wifiRssi: -55,
    },
    server: { host: 'gate.example.com', state: 'connected' },
    serial: {
      ready: true,
      baud: 19200,
      usbVid: '1a86',
      usbPid: '55d3',
      rxBytes: 10,
      txBytes: 20,
      dropped: 0,
    },
    radio: { state: 'ok', profileVerified: true, lastResult: 'OK' },
    config: { configured: true, linked: true, lastChange: 'none' },
    clock: { floorSet: true, lastServerTimeAt: '2026-12-14T01:00:00Z' },
    ...overrides,
  };
}

test('evaluateBridgeAdminState enforces offline, jobRunning, adminInFlight, missing features, readSupported, and stickUpdate', () => {
  const ready = evaluateBridgeAdminState({
    bridge: makeBridge(),
    radioInfo: { readSupported: true },
    jobRunning: false,
  });
  assert.equal(ready.readsDisabled, false);
  assert.equal(ready.writesDisabled, false);
  assert.equal(ready.radioDisabled, false);
  assert.equal(ready.readRadioDisabled, false);
  assert.equal(ready.recoverDisabled, false);
  assert.equal(ready.restartDisabled, false);

  const offline = evaluateBridgeAdminState({ bridge: makeBridge({ online: false }) });
  assert.equal(offline.readsDisabled, true);
  assert.equal(offline.writesDisabled, true);
  assert.equal(offline.radioDisabled, true);
  assert.equal(offline.recoverDisabled, true);
  assert.equal(offline.restartDisabled, true);
  assert.equal(offline.readsDisabledReason, BRIDGE_ADMIN_MESSAGES.offline);

  const jobRunning = evaluateBridgeAdminState({ bridge: makeBridge(), jobRunning: true });
  assert.equal(jobRunning.readsDisabled, false);
  assert.equal(jobRunning.writesDisabled, true);
  assert.equal(jobRunning.radioDisabled, true);
  assert.equal(jobRunning.restartDisabled, true);
  assert.equal(jobRunning.writesDisabledReason, BRIDGE_ADMIN_MESSAGES.jobRunning);

  const inFlight = evaluateBridgeAdminState({
    bridge: makeBridge({ adminInFlight: 'config_set' }),
  });
  assert.equal(inFlight.readsDisabled, false);
  assert.equal(inFlight.writesDisabled, true);
  assert.equal(inFlight.radioDisabled, true);
  assert.equal(inFlight.writesDisabledReason, BRIDGE_ADMIN_MESSAGES.adminInFlight);

  const noAdmin = evaluateBridgeAdminState({ bridge: makeBridge({ features: [] }) });
  assert.equal(noAdmin.readsDisabled, true);
  assert.equal(noAdmin.writesDisabled, true);
  assert.equal(noAdmin.radioDisabled, true);
  assert.equal(noAdmin.readsDisabledReason, BRIDGE_ADMIN_MESSAGES.adminUnsupported);

  const noRadioAt = evaluateBridgeAdminState({ bridge: makeBridge({ features: ['admin'] }) });
  assert.equal(noRadioAt.readsDisabled, false);
  assert.equal(noRadioAt.writesDisabled, false);
  assert.equal(noRadioAt.restartDisabled, false);
  assert.equal(noRadioAt.radioDisabled, true);
  assert.equal(noRadioAt.recoverDisabled, true);
  assert.equal(noRadioAt.radioDisabledReason, BRIDGE_ADMIN_MESSAGES.radioUnverified);

  const noRead = evaluateBridgeAdminState({
    bridge: makeBridge(),
    radioInfo: { readSupported: false },
  });
  assert.equal(noRead.readSupported, false);
  assert.equal(noRead.readRadioDisabled, true);
  assert.equal(noRead.readRadioDisabledReason, BRIDGE_ADMIN_MESSAGES.radioQueryUnsupported);

  const stickUpdating = evaluateBridgeAdminState({
    bridge: makeBridge({
      stickUpdate: {
        state: 'running',
        image: 'HF-B',
        stickPresent: true,
        blocksDone: 4,
        blocks: 24,
      },
    }),
  });
  assert.equal(stickUpdating.readsDisabled, false);
  assert.equal(stickUpdating.writesDisabled, true);
  assert.equal(stickUpdating.radioDisabled, true);
  assert.equal(stickUpdating.restartDisabled, true);
  assert.equal(stickUpdating.writesDisabledReason, BRIDGE_ADMIN_MESSAGES.stickUpdating);
});

test('p4-eth vs p4-wifi6 Wi-Fi hiding and ecdsa_efuse vs nvs_sw badges', () => {
  const ethModel = getBridgeStatusDisplayModel(
    makeStatus({
      boardVariant: 'p4-eth',
      keySource: 'ecdsa_efuse',
      features: ['admin', 'radio_at'],
    }),
  );
  assert.equal(ethModel.boardVariantLabel, 'ESP32-P4-POE-ETH');
  assert.equal(ethModel.keySourceLabel, 'ECDSA eFuse');
  assert.equal(ethModel.keySourceColor, 'primary');
  assert.equal(ethModel.showWifi, false);
  assert.equal(ethModel.wifiSsid, null);
  assert.equal(ethModel.wifiRssi, null);

  const wifiModel = getBridgeStatusDisplayModel(
    makeStatus({
      boardVariant: 'p4-wifi6',
      keySource: 'nvs_sw',
      features: ['admin', 'radio_at', 'wifi'],
    }),
  );
  assert.equal(wifiModel.boardVariantLabel, 'ESP32-P4-NANO-WIFI6-DB');
  assert.equal(wifiModel.keySourceLabel, 'Software NVS');
  assert.equal(wifiModel.keySourceColor, 'default');
  assert.equal(wifiModel.showWifi, true);
  assert.equal(wifiModel.wifiSsid, 'SiteWifi');
  assert.equal(wifiModel.wifiRssi, -55);

  const ethState = evaluateBridgeAdminState({ bridge: makeBridge({ features: ['admin'] }) });
  const wifiState = evaluateBridgeAdminState({
    bridge: makeBridge({ features: ['admin', 'wifi'] }),
  });
  assert.equal(ethState.hasWifi, false);
  assert.equal(wifiState.hasWifi, true);
});

test('RC-9 client-side AT command validator refuses unsafe commands and accepts valid allow-list commands', () => {
  for (const bad of [
    '+++',
    'EXIT',
    'AT+EXIT',
    'ATE',
    'AT+ATE',
    'AT+ALLP',
    'AT+RESTORE',
    'AT+BAUD=115200',
    'REBOOT',
    'AT+REBOOT',
    'PORT',
    'AT+PORT',
    'AT+PORT=1',
    'AT+SF=13',
    'AT+BW=3',
    'AT+PWR=9',
    'AT+NETID=256',
    'AT+NETID=65535',
    'AT+TXCH=82',
    'AT+RXCH=82',
    'AT+KEY=1',
    'AT+KEY=00',
    'AT+COMM=8N1',
    'AT+COMM=9N1',
    'AT+UNKNOWN=1',
    'AT+VER\nAT+HELP',
    'AT+VER?',
    'AT+HELP?',
    `AT+SF=${'7'.repeat(45)}`,
  ]) {
    const res = validateRc9AtCommand(bad);
    assert.equal(res.ok, false, `Expected refusal for ${bad}`);
  }

  for (const [input, expected] of [
    ['at+ver', 'AT+VER'],
    ['AT+HELP', 'AT+HELP'],
    ['AT+BAUD?', 'AT+BAUD?'],
    ['AT+SF=9', 'AT+SF=9'],
    ['AT+BW=0', 'AT+BW=0'],
    ['AT+PWR=22', 'AT+PWR=22'],
    ['AT+COMM="8N1"', 'AT+COMM="8N1"'],
    ['AT+NETID=255', 'AT+NETID=255'],
    ['AT+TXCH=81', 'AT+TXCH=81'],
    ['AT+RXCH=81', 'AT+RXCH=81'],
    ['AT+KEY=0', 'AT+KEY=0'],
  ] as const) {
    const res = validateRc9AtCommand(input);
    assert.equal(res.ok, true, `Expected acceptance for ${input}`);
    assert.equal(res.normalized, expected);
  }

  const tooMany = validateRc9AtCommands(Array.from({ length: 9 }, () => 'AT+SF?'));
  assert.equal(tooMany.valid, false);
  assert.ok(tooMany.listError);

  assert.equal(validateRc9AtCommands(Array.from({ length: 8 }, () => 'AT+SF?')).valid, true);
  assert.equal(validateRc9AtCommands(Array.from({ length: 5 }, () => 'AT+HELP')).valid, true);

  const sixSlow = validateRc9AtCommands(Array.from({ length: 6 }, () => 'AT+VER'));
  assert.equal(sixSlow.valid, false);
  assert.equal(sixSlow.errors.length, 1);
  assert.equal(sixSlow.errors[0]?.index, 5);

  const fiveSlowOneStd = validateRc9AtCommands([
    ...Array.from({ length: 5 }, () => 'AT+VER'),
    'AT+SF?',
  ]);
  assert.equal(fiveSlowOneStd.valid, false);
  assert.equal(fiveSlowOneStd.errors.length, 1);
  assert.equal(fiveSlowOneStd.errors[0]?.index, 5);

  assert.equal(
    validateRc9AtCommands([...Array.from({ length: 4 }, () => 'AT+VER'), 'AT+SF?', 'AT+BW?']).valid,
    true,
  );

  const fourSlowThreeStd = validateRc9AtCommands([
    ...Array.from({ length: 4 }, () => 'AT+VER'),
    'AT+SF?',
    'AT+BW?',
    'AT+CR?',
  ]);
  assert.equal(fourSlowThreeStd.valid, false);
  assert.equal(fourSlowThreeStd.errors.length, 1);
  assert.equal(fourSlowThreeStd.errors[0]?.index, 6);
});

test('buildRadioSettingsDiff sends only changed fields, caps at 8, and validateRadioSettings checks bounds', () => {
  const current = {
    sf: 7,
    bw: 0,
    cr: 1,
    pwr: 22,
    netId: 0,
    txCh: 18,
    rxCh: 18,
    addr: 0,
    lbt: 0,
    key: 0,
  };
  const { diff, count, tooMany } = buildRadioSettingsDiff(current, { ...current, sf: 9, pwr: 17 });
  assert.deepEqual(diff, { sf: 9, pwr: 17 });
  assert.equal(count, 2);
  assert.equal(tooMany, false);

  const nineChanges = buildRadioSettingsDiff(current, {
    sf: 8,
    bw: 1,
    cr: 2,
    pwr: 15,
    netId: 1,
    txCh: 1,
    rxCh: 1,
    addr: 1,
    lbt: 1,
    key: 0,
  });
  assert.equal(nineChanges.count, 9);
  assert.equal(nineChanges.tooMany, true);

  assert.deepEqual(validateRadioSettings({ netId: 255, txCh: 81, rxCh: 81, key: 0 }), {});
  const rangeErrors = validateRadioSettings({
    sf: 6,
    pwr: 23,
    netId: 256,
    txCh: 82,
    rxCh: 82,
    key: 1,
  });
  assert.ok(rangeErrors.sf?.includes('7 to 12'));
  assert.ok(rangeErrors.pwr?.includes('10 to 22'));
  assert.ok(rangeErrors.netId?.includes('0 to 255'));
  assert.ok(rangeErrors.txCh?.includes('0 to 81'));
  assert.ok(rangeErrors.rxCh?.includes('0 to 81'));
  assert.ok(rangeErrors.key?.includes('must be 0.'));
});

test('canSubmitRadioAction requires far-unit acknowledgement checkbox', () => {
  const withoutAck = canSubmitRadioAction({
    disabled: false,
    acknowledgeFarUnit: false,
    hasPayload: true,
    hasErrors: false,
  });
  assert.equal(withoutAck.allowed, false);
  assert.equal(withoutAck.reason, BRIDGE_ADMIN_MESSAGES.farUnitAckRequired);

  const withAck = canSubmitRadioAction({
    disabled: false,
    acknowledgeFarUnit: true,
    hasPayload: true,
    hasErrors: false,
  });
  assert.equal(withAck.allowed, true);
});

test('validateBridgeConfigDraft, buildBridgeConfigDiff (including G-3 DHCP->Static), and timed_out trial status', () => {
  const base: BridgeAdminConfig = {
    hostname: 'gate-bridge-1',
    netMode: 'dhcp',
    ip: '',
    mask: '',
    gw: '',
    dns: '',
    serverHost: 'gate.example.com',
    configured: true,
  };

  assert.deepEqual(validateBridgeConfigDraft(base), {});
  const bad = validateBridgeConfigDraft({
    ...base,
    hostname: 'BAD_HOST',
    netMode: 'static',
    ip: '999.0.0.1',
    mask: '',
    serverHost: 'https://insecure.example.com/path',
  });
  assert.ok(bad.hostname);
  assert.ok(bad.ip);
  assert.ok(bad.mask);
  assert.ok(bad.serverHost);
  assert.ok(validateBridgeConfigDraft({ ...base, serverHost: 'gate.example.com:8443' }).serverHost);
  assert.deepEqual(validateBridgeConfigDraft({ ...base, serverHost: 'gate.example.com:443' }), {});

  const diff = buildBridgeConfigDiff(base, {
    ...base,
    serverHost: 'new.example.com',
  });
  assert.deepEqual(diff, { serverHost: 'new.example.com' });

  assert.deepEqual(
    buildBridgeConfigDiff(
      { ...base, serverHost: 'bridge.example.test' },
      { ...base, serverHost: '  Bridge.Example.Test.:443  ' },
    ),
    {},
  );
  assert.deepEqual(
    buildBridgeConfigDiff(
      { ...base, serverHost: 'bridge.example.test' },
      { ...base, serverHost: '  New.Example.Test.:443  ' },
    ),
    { serverHost: 'new.example.test' },
  );

  // G-3: switching from dhcp -> static must always include ip and mask (and non-empty gw/dns)
  // even when those values match previously saved NVS fields.
  const savedDhcpWithOldStatic: BridgeAdminConfig = {
    ...base,
    netMode: 'dhcp',
    ip: '192.0.2.10',
    mask: '255.255.255.0',
    gw: '192.0.2.1',
    dns: '',
  };
  const dhcpToStaticDiff = buildBridgeConfigDiff(savedDhcpWithOldStatic, {
    ...savedDhcpWithOldStatic,
    netMode: 'static',
  });
  assert.deepEqual(dhcpToStaticDiff, {
    netMode: 'static',
    ip: '192.0.2.10',
    mask: '255.255.255.0',
    gw: '192.0.2.1',
  });

  const trialStatus: BridgeConfigTrialStatus = { status: 'timed_out' };
  assert.equal(trialStatus.status, 'timed_out');
});

test('E220 LoRa Radio Config helpers compute bands, live MHz, power options, presets, and validation', () => {
  assert.deepEqual(E220_DOORKING_PRESET, {
    baudIdx: 4,
    parityIdx: 0,
    airRateIdx: 5,
    packetSizeIdx: 0,
    powerIdx: 0,
    rssiByte: false,
    fixedMode: false,
    channelRssi: false,
  });

  assert.deepEqual(getE220PowerOptions(22), [22, 17, 13, 10]);
  assert.deepEqual(getE220PowerOptions(30), [30, 27, 24, 21]);

  assert.deepEqual(getE220BandInfo(10, 433125), {
    label: '433/470 MHz',
    maxChannel: 83,
    stepKhz: 1000,
  });
  assert.deepEqual(getE220BandInfo(230, 225125), {
    label: '230 MHz',
    maxChannel: 64,
    stepKhz: 250,
  });
  assert.deepEqual(getE220BandInfo(11, 915125), {
    label: '915 MHz',
    maxChannel: 81,
    stepKhz: 1000,
  });

  assert.equal(computeE220FreqKhz({ freqKhz: 433125, channel: 23 }, 25), 435125);
  assert.equal(computeE220FreqKhz({ freqKhz: 230125, channel: 40 }, 44), 231125);

  const valid = validateE220Draft(
    {
      address: 0,
      ...E220_DOORKING_PRESET,
      channel: 23,
      lbt: false,
      worTx: false,
      worCycleIdx: 3,
    },
    83,
    '',
  );
  assert.deepEqual(valid, {});

  const invalid = validateE220Draft(
    {
      address: 70000,
      ...E220_DOORKING_PRESET,
      channel: 90,
      lbt: false,
      worTx: false,
      worCycleIdx: 3,
    },
    83,
    '99999',
  );
  assert.ok(invalid.address);
  assert.ok(invalid.channel);
  assert.ok(invalid.key);

  assert.equal(
    isE220NoReplyError(new ApiError('e220_no_reply', 504, { code: 'e220_no_reply' })),
    true,
  );
  assert.equal(isE220NoReplyError(new Error('timeout')), false);
});

test('configDiffNeedsRestart, extended validateBridgeConfigDraft, and diffBridgeConfig for live vs restart fields', () => {
  const base: BridgeAdminConfig = {
    hostname: 'gate-bridge-1',
    netMode: 'dhcp',
    ip: '',
    mask: '',
    gw: '',
    dns: '',
    serverHost: 'gate.example.com',
    mdnsEnabled: true,
    mdnsHostname: '',
    dnsPrimary: '',
    dnsBackup: '',
    ethPhyMode: 0,
    watchdogEnabled: true,
    watchdogTimeoutS: 300,
    ntpEnabled: true,
    ntpServer: 'pool.ntp.org',
    timezone: 'America/Chicago',
    syslogEnabled: false,
    syslogHost: '',
    syslogPort: 514,
  };

  assert.deepEqual(validateBridgeConfigDraft(base), {});

  const invalidExtended = validateBridgeConfigDraft({
    ...base,
    mdnsHostname: 'INVALID_MDNS',
    dnsPrimary: '',
    dnsBackup: '8.8.8.8',
    ethPhyMode: 9,
    watchdogTimeoutS: 60,
    ntpServer: 'bad host',
    timezone: 'America Chicago',
    syslogEnabled: true,
    syslogHost: '',
    syslogPort: 70000,
  });
  assert.ok(invalidExtended.mdnsHostname);
  assert.ok(invalidExtended.dnsBackup);
  assert.ok(invalidExtended.ethPhyMode);
  assert.ok(invalidExtended.watchdogTimeoutS);
  assert.ok(invalidExtended.ntpServer);
  assert.ok(invalidExtended.timezone);
  assert.ok(invalidExtended.syslogHost);
  assert.ok(invalidExtended.syslogPort);

  const liveOnlyDiff = diffBridgeConfig(base, {
    ...base,
    dnsPrimary: '1.1.1.1',
    dnsBackup: '8.8.8.8',
    ethPhyMode: 1,
    watchdogTimeoutS: 600,
    ntpServer: 'time.nist.gov',
    timezone: 'UTC0',
    syslogEnabled: true,
    syslogHost: '192.168.1.50',
    syslogPort: 1514,
  });
  assert.deepEqual(liveOnlyDiff, {
    dnsPrimary: '1.1.1.1',
    dnsBackup: '8.8.8.8',
    ethPhyMode: 1,
    watchdogTimeoutS: 600,
    ntpServer: 'time.nist.gov',
    timezone: 'UTC0',
    syslogEnabled: true,
    syslogHost: '192.168.1.50',
    syslogPort: 1514,
  });
  assert.equal(configDiffNeedsRestart(liveOnlyDiff), false);

  for (const restartDiff of [
    { hostname: 'new-host' },
    { mdnsEnabled: false },
    { mdnsHostname: 'custom-mdns' },
    { netMode: 'static' as const },
    { ipv4Mode: 'static' as const },
    { ip: '192.0.2.20' },
    { mask: '255.255.255.0' },
    { gw: '192.0.2.1' },
    { serverHost: 'other.example.com' },
    { wifiSsid: 'SiteWifi' },
    { wifiPass: 'secret' },
  ]) {
    assert.equal(
      configDiffNeedsRestart(restartDiff),
      true,
      `Expected restart for ${JSON.stringify(restartDiff)}`,
    );
  }
});

test('runWhileCurrent stops when invalidated mid-sequence and fresh sequence completes', async () => {
  let generation = 0;
  const ran: string[] = [];
  const firstGen = generation;
  await runWhileCurrent(
    () => generation === firstGen,
    [
      async () => {
        ran.push('first-1');
        generation += 1;
        await Promise.resolve();
      },
      async () => {
        ran.push('first-2');
        await Promise.resolve();
      },
    ],
  );
  assert.deepEqual(ran, ['first-1']);

  const secondGen = generation;
  await runWhileCurrent(
    () => generation === secondGen,
    [
      async () => {
        ran.push('second-1');
        await Promise.resolve();
      },
      async () => {
        ran.push('second-2');
        await Promise.resolve();
      },
    ],
  );
  assert.deepEqual(ran, ['first-1', 'second-1', 'second-2']);
});

interface FakeNode {
  nodeType: number;
  tagName?: string;
  ownerDocument?: FakeDocument;
  childNodes: FakeNode[];
  parentNode: FakeNode | null;
  style: Record<string, string>;
  namespaceURI: string;
  appendChild(child: FakeNode): FakeNode;
  removeChild(child: FakeNode): FakeNode;
  insertBefore(child: FakeNode, before: FakeNode | null): FakeNode;
  setAttribute(): void;
  removeAttribute(): void;
  addEventListener(): void;
  removeEventListener(): void;
}

interface FakeDocument {
  nodeType: number;
  defaultView: Record<string, unknown>;
  createElement(tag: string): FakeNode;
  createElementNS(ns: string, tag: string): FakeNode;
  createTextNode(): FakeNode;
  createComment(): FakeNode;
  addEventListener(): void;
  removeEventListener(): void;
}

function makeFakeDom(): { doc: FakeDocument; container: FakeNode } {
  const makeNode = (nodeType: number, tagName?: string): FakeNode => ({
    nodeType,
    tagName,
    childNodes: [],
    parentNode: null,
    style: {},
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    appendChild(child: FakeNode) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child: FakeNode) {
      this.childNodes = this.childNodes.filter((n) => n !== child);
      child.parentNode = null;
      return child;
    },
    insertBefore(child: FakeNode, before: FakeNode | null) {
      child.parentNode = this;
      const idx = before ? this.childNodes.indexOf(before) : -1;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    },
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
  });
  const doc: FakeDocument = {
    nodeType: 9,
    defaultView: {
      event: undefined,
      navigator: { userAgent: 'node' },
      document: undefined,
      HTMLIFrameElement: class {},
      ShadowRoot: class {},
    },
    createElement: (tag: string) => {
      const node = makeNode(1, tag.toUpperCase());
      node.ownerDocument = doc;
      return node;
    },
    createElementNS: (_ns: string, tag: string) => {
      const node = makeNode(1, tag.toUpperCase());
      node.ownerDocument = doc;
      return node;
    },
    createTextNode: () => {
      const node = makeNode(3);
      node.ownerDocument = doc;
      return node;
    },
    createComment: () => {
      const node = makeNode(8);
      node.ownerDocument = doc;
      return node;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView['document'] = doc;
  const container = doc.createElement('div');
  return { doc, container };
}

test('useBridgeAdminOta: resetOta does not abort GitHub check, unmount does abort', async (context) => {
  const { doc, container } = makeFakeDom();
  const prevWindow = Reflect.get(globalThis, 'window') as unknown;
  const prevDocument = Reflect.get(globalThis, 'document') as unknown;
  const prevActEnv = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') as unknown;
  Object.defineProperty(globalThis, 'window', { value: doc.defaultView, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    configurable: true,
  });

  // Loaded dynamically so globalThis.window/document exist before react-dom evaluates.
  const { createRoot } = await import('react-dom/client');

  const signals: AbortSignal[] = [];
  const resolvers: Array<(value: Response) => void> = [];
  context.mock.method(globalThis, 'fetch', (_input: unknown, init?: RequestInit) => {
    if (init?.signal) signals.push(init.signal);
    // tsconfig.test.json targets a lib before ES2024, so Promise.withResolvers is unavailable here.
    return new Promise<Response>((resolve, reject) => {
      resolvers.push(resolve);
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  });

  const bridge = makeBridge();
  const stubClient = {
    getOtaStatus: () => Promise.resolve({ ota: null }),
  } as unknown as BridgeAdminClient;
  const hookRef: {
    current: {
      ghLatest: { version: string } | null;
      loadGithubLatest: (refresh?: boolean, silent?: boolean) => Promise<void>;
    } | null;
  } = { current: null };

  function Harness() {
    const mountedRef = useRef(true);
    const onChangedRef = useRef<(() => void) | undefined>(undefined);
    const confirm = useCallback(() => Promise.resolve(false), []);
    const setFeedback = useCallback(() => {}, []);
    const loadStatus = useCallback(() => Promise.resolve(), []);
    const ota = useBridgeAdminOta({
      tab: 'status',
      bridge,
      effectiveBridge: bridge,
      client: stubClient,
      mountedRef,
      onChangedRef,
      confirm,
      setFeedback,
      loadStatus,
    });
    hookRef.current = ota;
    useEffect(() => {
      ota.resetOta();
    }, [ota.resetOta]);
    return null;
  }

  const root = createRoot(container as unknown as Element);
  try {
    await act(async () => {
      root.render(createElement(Harness));
      await Promise.resolve();
    });
    assert.equal(signals.length, 1);
    assert.equal(signals[0]?.aborted, false, 'resetOta on mount must not abort GitHub check');

    const payload = {
      repo: 'example/repo',
      releaseTag: 'bridge-v1.8.0',
      version: '1.8.0',
      publishedAt: '2026-12-14T00:00:00Z',
      cached: false,
      variants: [],
    };
    await act(async () => {
      resolvers[0]?.(Response.json(payload));
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(hookRef.current?.ghLatest?.version, '1.8.0');

    await act(async () => {
      void hookRef.current?.loadGithubLatest(true, true);
      await Promise.resolve();
    });
    assert.equal(signals.length, 2);
    assert.equal(signals[1]?.aborted, false);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    assert.equal(signals[1]?.aborted, true, 'unmount must abort in-flight GitHub check');
  } finally {
    Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true });
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
      value: prevActEnv,
      configurable: true,
    });
  }
});
