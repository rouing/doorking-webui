import test from 'node:test';
import assert from 'node:assert';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import { searchGate } from '../src/nav/quick-jump-search.ts';
import { must } from './helpers.ts';

test('searchGate ranks exact card/entry/directory code matches above names and pages', () => {
  const residents = [
    {
      directoryCode: '101',
      name: 'Smith, J',
      type: 'Resident' as const,
      hidden: false,
      areaCode: '214',
      areaCodeIndex: 0,
      phone: '5550101',
      entryCode: '4821',
      securityLevel: 1,
      elevatorRef: 1,
      floor: '' as const,
      cards: ['10234'],
      entryOffset: 0,
      recordOffset: 0,
      note: 'Front gate',
    },
    {
      directoryCode: '102',
      name: 'Baker, L',
      type: 'Resident' as const,
      hidden: false,
      areaCode: '214',
      areaCodeIndex: 0,
      phone: '5550102',
      entryCode: '',
      securityLevel: 1,
      elevatorRef: 1,
      floor: '' as const,
      cards: ['20001'],
      entryOffset: 20,
      recordOffset: 10,
      note: '',
    },
  ];
  const transactions = [
    {
      ts: 1,
      minute: '20261121-0900',
      date: '2026-11-21',
      time: '9:00 AM',
      eventType: 'Cards',
      number: '10234',
      lookup: 'card' as const,
      name: 'Smith, J',
      access: 'Admit',
      relay: 'Entry',
      apb: '',
      directoryCode: '101',
      camera: true,
      raw: '00',
    },
  ];
  const cardHit = must(searchGate('10234', { residents, transactions, elevators: true })[0]);
  assert.strictEqual(cardHit.kind, 'resident');
  if (cardHit.kind === 'resident') assert.strictEqual(cardHit.resident.directoryCode, '101');
  const codeHit = must(searchGate('4821', { residents, transactions, elevators: true })[0]);
  assert.strictEqual(codeHit.kind, 'resident');
  if (codeHit.kind === 'resident') assert.strictEqual(codeHit.resident.directoryCode, '101');
  const series30Caps = normalizeGateCapabilities({ systemFamily: 'series30' });
  const pageHit = must(
    searchGate('holidays', {
      residents,
      transactions,
      elevators: true,
      capabilities: series30Caps,
    })[0],
  );
  assert.strictEqual(pageHit.kind, 'page');
  if (pageHit.kind === 'page') assert.strictEqual(pageHit.page, 'holidays');
  const gateSettingsHit = must(
    searchGate('gate settings', {
      residents,
      transactions,
      elevators: true,
      capabilities: series30Caps,
    })[0],
  );
  assert.strictEqual(gateSettingsHit.kind, 'page');
  if (gateSettingsHit.kind === 'page') assert.strictEqual(gateSettingsHit.page, 'gateSettings');
});

test('searchGate hides Series-30-only pages on Series 1812 capabilities while keeping gate settings and relays', () => {
  const opts = {
    residents: [],
    transactions: [],
    elevators: true,
    capabilities: normalizeGateCapabilities({
      systemFamily: 'series1812',
      supportsElevators: false,
      supportsApb: false,
      supportsSecurityLevels: false,
    }),
  };
  assert.strictEqual(searchGate('display', opts).length, 0);
  assert.strictEqual(searchGate('anti-pass back', opts).length, 0);
  assert.strictEqual(searchGate('elevator', opts).length, 0);
  assert.strictEqual(searchGate('hold open', opts).length, 0);
  assert.strictEqual(searchGate('holidays', opts).length, 0);
  assert.strictEqual(searchGate('security', opts).length, 0);
  assert.strictEqual(searchGate('facility', opts).length, 0);
  assert.strictEqual(searchGate('vendors', opts).length, 0);
  assert.strictEqual(searchGate('device assoc', opts).length, 0);
  const gateSettingsHits = searchGate('gate settings', opts);
  assert.strictEqual(gateSettingsHits[0]?.kind, 'page');
  if (gateSettingsHits[0]?.kind === 'page')
    assert.strictEqual(gateSettingsHits[0].page, 'gateSettings');
  const relaysHits = searchGate('relays', opts);
  assert.strictEqual(relaysHits[0]?.kind, 'page');
  if (relaysHits[0]?.kind === 'page') assert.strictEqual(relaysHits[0].page, 'relays');
});

test('searchGate finds unnamed 1812 transmitter/other slots by deviceNumber and devType', () => {
  const residents = [
    {
      directoryCode: 'dev-51',
      name: '',
      type: 'Device' as const,
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '' as const,
      elevatorRef: '' as const,
      floor: '' as const,
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      devType: 'transmitter' as const,
      deviceNumber: '00421',
    },
  ];
  const byNumber = searchGate('421', { residents, transactions: [], elevators: false });
  assert.strictEqual(byNumber[0]?.kind, 'resident');
  if (byNumber[0]?.kind === 'resident')
    assert.strictEqual(byNumber[0].resident.directoryCode, 'dev-51');

  const byType = searchGate('transmitter', { residents, transactions: [], elevators: false });
  assert.strictEqual(byType[0]?.kind, 'resident');
  if (byType[0]?.kind === 'resident')
    assert.strictEqual(byType[0].resident.directoryCode, 'dev-51');
});
