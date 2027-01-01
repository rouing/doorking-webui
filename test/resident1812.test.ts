import test from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import {
  deviceDuplicateKey1812,
  exportCsv1812,
  formatDeviceNumber1812,
  hasDirCodeAnomaly1812,
  indexDuplicates,
  isDeviceOnlySlot1812,
  isEmptySlot1812Row,
  parseImportCsv1812,
  parseSlotKey1812,
  parseTimeZonesCell1812,
  phoneAllowedForSlot1812,
  slotKey1812,
  toggleTimeZone1812,
  validateDeviceNumber1812,
  validateImportRow1812,
  validateName1812,
  validatePhone1812,
  validateTimeZones1812,
} from '../src/panes/resident1812.ts';

test('slotKey1812 and parseSlotKey1812 round-trip 100 slots', () => {
  assert.equal(slotKey1812(0), '01');
  assert.equal(slotKey1812(23), '24');
  assert.equal(slotKey1812(49), '50');
  assert.equal(slotKey1812(50), 'dev-51');
  assert.equal(slotKey1812(99), 'dev-100');
  assert.throws(() => slotKey1812(-1));
  assert.throws(() => slotKey1812(100));

  assert.equal(parseSlotKey1812('01'), 0);
  assert.equal(parseSlotKey1812('1'), 0);
  assert.equal(parseSlotKey1812('50'), 49);
  assert.equal(parseSlotKey1812('dev-51'), 50);
  assert.equal(parseSlotKey1812('DEV-100'), 99);
  assert.equal(parseSlotKey1812(49), 49);
  assert.equal(parseSlotKey1812('00'), null);
  assert.equal(parseSlotKey1812('51'), null);
  assert.equal(parseSlotKey1812('dev-50'), null);
  assert.equal(parseSlotKey1812('dev-101'), null);
  assert.equal(parseSlotKey1812('abc'), null);

  assert.equal(isDeviceOnlySlot1812('50'), false);
  assert.equal(isDeviceOnlySlot1812('dev-51'), true);
});

test('phone guard allows DirCode 24..50 with up to 20 dialable chars', () => {
  assert.equal(phoneAllowedForSlot1812('01'), false);
  assert.equal(phoneAllowedForSlot1812('23'), false);
  assert.equal(phoneAllowedForSlot1812('24'), true);
  assert.equal(phoneAllowedForSlot1812('50'), true);
  assert.equal(phoneAllowedForSlot1812('dev-51'), false);

  assert.equal(validatePhone1812('', '01'), null);
  assert.equal(validatePhone1812('(555)010-1234*9#', '24'), null);
  assert.match(validatePhone1812('5550100', '23') ?? '', /directory codes 24\.\.50/);
  assert.match(validatePhone1812('5550100', 'dev-51') ?? '', /Device-only slot dev-51/);
  assert.match(validatePhone1812('123456789012345678901', '24') ?? '', /at most 20 characters/);
  assert.match(validatePhone1812('555-0100 ext 1', '24') ?? '', /digits and \* # , - \( \)/);
});

test('validateName1812 enforces length and required name on directory slots', () => {
  assert.equal(validateName1812('Alice Example', false), null);
  assert.equal(validateName1812('', false), 'A name is required.');
  assert.equal(validateName1812('', true), null);
  assert.match(validateName1812('Name Is Way Too Long', false) ?? '', /at most 15 characters/);
});

test('validateDeviceNumber1812 and formatDeviceNumber1812 enforce type ranges', () => {
  assert.equal(validateDeviceNumber1812('card', '0'), null);
  assert.equal(validateDeviceNumber1812('card', '65535'), null);
  assert.match(validateDeviceNumber1812('card', '65536') ?? '', /0\.\.65535/);
  assert.match(validateDeviceNumber1812('transmitter', '70000') ?? '', /0\.\.65535/);
  assert.equal(validateDeviceNumber1812('access_code', '16777214'), null);
  assert.match(validateDeviceNumber1812('access_code', '16777215') ?? '', /0\.\.16777214/);
  assert.match(validateDeviceNumber1812('other', '12AB') ?? '', /digits only/);

  assert.equal(formatDeviceNumber1812('access_code', '42'), '00042');
  assert.equal(formatDeviceNumber1812('other', '7'), '00007');
  assert.equal(formatDeviceNumber1812('card', '00123'), '123');
});

test('time zone mutual exclusion and chip toggle behavior', () => {
  assert.equal(validateTimeZones1812([]), null);
  assert.equal(validateTimeZones1812([0]), null);
  assert.equal(validateTimeZones1812([1, 2]), null);
  assert.equal(validateTimeZones1812([3, 4, 5, 6]), null);
  assert.equal(validateTimeZones1812([0, 1]), 'T0 cannot be combined with T1..T6.');
  assert.equal(validateTimeZones1812([1, 3]), 'T1/T2 cannot be combined with T3..T6.');
  assert.equal(validateTimeZones1812([2, 6]), 'T1/T2 cannot be combined with T3..T6.');
  assert.equal(validateTimeZones1812([3, 3]), 'Duplicate time zone index T3.');

  assert.deepEqual(toggleTimeZone1812([0], 1), [1]);
  assert.deepEqual(toggleTimeZone1812([1, 2], 3), [3]);
  assert.deepEqual(toggleTimeZone1812([3, 4], 0), [0]);
  assert.deepEqual(toggleTimeZone1812([3, 4], 4), [3]);
  assert.deepEqual(toggleTimeZone1812([3], 5), [3, 5]);
});

test('DirCode anomaly and empty-slot detection', () => {
  assert.equal(hasDirCodeAnomaly1812({ slotIndex: 0, dirCodeByte: 1, deviceOnly: false }), false);
  assert.equal(hasDirCodeAnomaly1812({ slotIndex: 0, dirCodeByte: 9, deviceOnly: false }), true);
  assert.equal(hasDirCodeAnomaly1812({ slotIndex: 50, dirCodeByte: 255, deviceOnly: true }), false);

  assert.equal(
    isEmptySlot1812Row({
      directoryCode: 'dev-51',
      name: '',
      type: 'Device',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 50,
      deviceOnly: true,
      devType: 'transmitter',
      deviceNumber: '1234',
    }),
    false,
  );
});

test('CSV import parsing and validation enforce 1812 rules', () => {
  const csv = [
    'directoryCode,name,phone,devType,deviceNumber,timeZones,relayMode,note',
    '24,Alex Test,555-0199,access_code,48291,"T1,T2",hold,Lobby',
    'dev-51,, ,transmitter,42,T3,momentary,Gate fob',
    '05,Bad Phone,555-0100,card,100,T0,momentary,',
    '25,Bad TZ,,card,101,"T1,T4",momentary,',
  ].join('\n');
  const rows = parseImportCsv1812(csv);
  assert.equal(rows.length, 4);
  assert.equal(validateImportRow1812(must(rows[0])), null);
  assert.equal(validateImportRow1812(must(rows[1])), null);
  assert.match(validateImportRow1812(must(rows[2])) ?? '', /directory codes 24\.\.50/);
  assert.match(
    validateImportRow1812(must(rows[3])) ?? '',
    /T1\/T2 cannot be combined with T3\.\.T6/,
  );

  assert.deepEqual(parseTimeZonesCell1812('T0').value, [0]);
  assert.match(parseTimeZonesCell1812('T9').error ?? '', /Invalid time zone/);

  assert.match(
    validateImportRow1812({
      directoryCode: '24',
      name: 'Type Only',
      devType: 'card',
      deviceNumber: '',
    }) ?? '',
    /both be provided or both left blank/,
  );
  assert.match(
    validateImportRow1812({
      directoryCode: '25',
      name: 'Num Only',
      devType: '',
      deviceNumber: '123',
    }) ?? '',
    /both be provided or both left blank/,
  );
  assert.equal(
    validateImportRow1812({
      directoryCode: '26',
      name: 'No Device',
      devType: '',
      deviceNumber: '',
    }),
    null,
  );
});

test('exportCsv1812 exports 1812 columns with CSV escaping and round-trips through parseImportCsv1812', () => {
  const csv = exportCsv1812([
    {
      directoryCode: 'dev-51',
      name: '',
      type: 'Device',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 50,
      deviceOnly: true,
      devType: 'transmitter',
      deviceNumber: '42',
      timeZones: [3],
      relayMode: 'momentary',
      note: 'Gate, "west"',
    },
    {
      directoryCode: '24',
      name: 'Alice',
      type: 'Resident',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '555-0100',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 23,
      deviceOnly: false,
      devType: 'access_code',
      deviceNumber: '00421',
      timeZones: [1, 2],
      relayMode: 'hold',
      note: 'Lobby',
    },
  ]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'directoryCode,name,phone,devType,deviceNumber,timeZones,relayMode,note');
  const parsed = parseImportCsv1812(csv);
  assert.equal(parsed.length, 2);
  const first = must(parsed[0]);
  const second = must(parsed[1]);
  assert.equal(first.directoryCode, '24');
  assert.equal(first.devType, 'access_code');
  assert.equal(first.deviceNumber, '00421');
  assert.deepEqual(first.timeZones, [1, 2]);
  assert.equal(first.relayMode, 'hold');
  assert.equal(second.directoryCode, 'dev-51');
  assert.equal(second.devType, 'transmitter');
  assert.equal(second.note, 'Gate, "west"');
});

test('indexDuplicates indexes 1812 kind=device entries by devType and normalized value', () => {
  const dups = indexDuplicates([
    { kind: 'directoryCode', value: '04', holders: ['04 (A)', '05 (B)'], text: 'dup dir' },
    { kind: 'entryCode', value: '1234', holders: ['01', '02'], text: 'dup entry' },
    { kind: 'card', value: '999', holders: ['01', '02'], text: 'dup card' },
    {
      kind: 'device',
      devType: 'access_code',
      value: '00421',
      holders: ['01 (A)', '02 (B)'],
      text: 'dup code',
    },
    {
      kind: 'device',
      devType: 'card',
      value: '421',
      holders: ['03 (C)', 'dev-51'],
      text: 'dup card1812',
    },
    { kind: 'device', value: '555', holders: ['01', '02'], text: 'missing devType ignored' },
  ]);

  assert.equal(dups.directoryCode.has('04'), true);
  assert.equal(dups.entryCode.has('1234'), true);
  assert.equal(dups.card.has('999'), true);
  assert.equal(dups.device.has(deviceDuplicateKey1812('access_code', '421') ?? ''), true);
  assert.equal(dups.device.has(deviceDuplicateKey1812('card', '00421') ?? ''), true);
  assert.equal(dups.device.has(deviceDuplicateKey1812('transmitter', '421') ?? ''), false);
  assert.equal(dups.device.size, 2);
});

test('exportCsv1812 neutralizes CSV formula injection prefixes', () => {
  const csv = exportCsv1812([
    {
      directoryCode: '24',
      name: '=SUM(A1)',
      type: 'Resident',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '+cmd',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 23,
      note: '@foo',
    },
    {
      directoryCode: '25',
      name: '-1+1',
      type: 'Resident',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 24,
      note: '\t=1',
    },
  ]);
  const lines = csv.trim().split('\r\n');
  const line1 = must(lines[1]);
  const line2 = must(lines[2]);
  assert.ok(line1.includes("'=SUM(A1)"));
  assert.ok(line1.includes("'+cmd"));
  assert.ok(line1.includes("'@foo"));
  assert.ok(line2.includes("'-1+1"));
  assert.ok(line2.includes("'\t=1"));
});

test('exportCsv1812 -> parseImportCsv1812 round-trips formula-prefixed names and notes', () => {
  const fifteenCharName = '+TeamAlpha12345';
  assert.equal(fifteenCharName.length, 15);
  const csv = exportCsv1812([
    {
      directoryCode: '24',
      name: '+Team',
      type: 'Resident',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 23,
      note: '=Lobby note',
    },
    {
      directoryCode: '25',
      name: '-Unit',
      type: 'Resident',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 24,
      note: '@west gate',
    },
    {
      directoryCode: '26',
      name: fifteenCharName,
      type: 'Resident',
      hidden: false,
      areaCode: '',
      areaCodeIndex: null,
      phone: '',
      entryCode: '',
      securityLevel: '',
      elevatorRef: '',
      floor: '',
      cards: [],
      entryOffset: 0,
      recordOffset: 0,
      slotIndex: 25,
      note: '-ring twice',
    },
  ]);
  const parsed = parseImportCsv1812(csv);
  assert.equal(parsed.length, 3);
  assert.equal(must(parsed[0]).name, '+Team');
  assert.equal(must(parsed[0]).note, '=Lobby note');
  assert.equal(must(parsed[1]).name, '-Unit');
  assert.equal(must(parsed[1]).note, '@west gate');
  assert.equal(must(parsed[2]).name, fifteenCharName);
  assert.equal(must(parsed[2]).note, '-ring twice');
});
