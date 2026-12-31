import assert from 'node:assert/strict';
import test from 'node:test';
import type { GateSettingRow } from '../src/types.ts';
import {
  firmwareBanners1812,
  formatBool1812,
  formatDayMask1812,
  formatDevice1812,
  formatRelayMask1812,
  formatTimeRange1812,
  isMaskedSecret,
  parseBool1812,
  parseDayMask1812,
  parseDevice1812,
  parseRelayMask1812,
  parseTimeRange1812,
  settingFirmwareNotice,
  shouldSubmitSecretEdit,
  stripMaskedSecretEdits,
  toggleDayMask1812,
  toggleRelayMask1812,
  toneClashes,
  validateBitMask,
  validateDate1812,
  validateDevice1812,
  validateFloorMask,
  validateMonthDay,
  validateSettingValue1812,
  validateTime,
  validateTimeRange1812,
} from '../src/settings/setting-value-1812.ts';

function row(overrides: Partial<GateSettingRow>): GateSettingRow {
  return {
    key: 'testKey',
    group: 'General',
    name: 'Test setting',
    kind: 'text',
    offset: 0,
    size: 1,
    value: '',
    gate: '',
    editable: true,
    secret: false,
    note: null,
    maxLength: null,
    ...overrides,
  };
}

test('bool round-trip uses Yes/No', () => {
  assert.equal(formatBool1812(true), 'Yes');
  assert.equal(formatBool1812(false), 'No');
  assert.equal(parseBool1812('Yes'), true);
  assert.equal(parseBool1812('No'), false);
  assert.equal(parseBool1812('yes'), true);
});

test('timeRange round-trip and validation', () => {
  assert.deepEqual(parseTimeRange1812('08:30-17:45'), { start: '08:30', end: '17:45' });
  assert.equal(formatTimeRange1812('08:30', '17:45'), '08:30-17:45');
  assert.equal(formatTimeRange1812('', ''), '');
  assert.deepEqual(parseTimeRange1812(''), { start: '', end: '' });
  assert.equal(validateTimeRange1812(''), undefined);
  assert.equal(validateTimeRange1812('00:00-23:59'), undefined);
  assert.ok(validateTimeRange1812('08:30-'));
  assert.ok(validateTimeRange1812('24:00-25:00'));
});

test('an empty timeRange can be filled one side at a time', () => {
  const afterStart = formatTimeRange1812('08:00', parseTimeRange1812('').end);
  assert.ok(validateTimeRange1812(afterStart), 'half a range must not be savable');
  assert.equal(formatTimeRange1812(parseTimeRange1812(afterStart).start, '17:00'), '08:00-17:00');
  assert.deepEqual(parseTimeRange1812('-17:00'), { start: '', end: '17:00' });
  assert.equal(formatTimeRange1812('', parseTimeRange1812('08:00-').end), '');
});

test('dayMask round-trip and toggle in SMTWTFS order', () => {
  assert.deepEqual(parseDayMask1812('-MTWTF-'), [false, true, true, true, true, true, false]);
  assert.equal(formatDayMask1812([true, false, false, false, false, false, true]), 'S-----S');
  assert.equal(toggleDayMask1812('-MTWTF-', 0), 'SMTWTF-');
  assert.equal(toggleDayMask1812('SMTWTF-', 3), 'SMT-TF-');
  assert.equal(validateSettingValue1812(row({ kind: 'dayMask' }), '-MTWTF-'), undefined);
  assert.ok(validateSettingValue1812(row({ kind: 'dayMask' }), 'XMTWTF-'));
});

test('relayMask round-trip stays sorted ascending', () => {
  assert.deepEqual(parseRelayMask1812('5,0,2'), [0, 2, 5]);
  assert.equal(formatRelayMask1812([5, 2, 0, 2]), '0,2,5');
  assert.equal(formatRelayMask1812([]), '');
  assert.equal(toggleRelayMask1812('0,5', 2), '0,2,5');
  assert.equal(toggleRelayMask1812('0,2,5', 2), '0,5');
  assert.equal(validateSettingValue1812(row({ kind: 'relayMask' }), '0,2,5', 8), undefined);
  assert.ok(validateSettingValue1812(row({ kind: 'relayMask' }), '0,8', 8));
});

test('date validation checks MM-DD calendar bounds', () => {
  assert.equal(validateDate1812(''), undefined);
  assert.equal(validateDate1812('07-04'), undefined);
  assert.equal(validateDate1812('02-29'), undefined);
  assert.ok(validateDate1812('02-30'));
  assert.ok(validateDate1812('13-01'));
  assert.ok(validateDate1812('7/4'));
});

test('device round-trip and per-type number bounds', () => {
  assert.deepEqual(parseDevice1812('card:12345'), { devType: 'card', deviceNumber: '12345' });
  assert.equal(formatDevice1812('access_code', '00042'), 'access_code:00042');
  assert.equal(formatDevice1812('', ''), '');
  assert.equal(validateDevice1812('card:65535'), undefined);
  assert.ok(validateDevice1812('card:65536'));
  assert.equal(validateDevice1812('transmitter:0'), undefined);
  assert.ok(validateDevice1812('transmitter:70000'));
  assert.equal(validateDevice1812('access_code:16777214'), undefined);
  assert.ok(validateDevice1812('access_code:16777215'));
  assert.ok(validateDevice1812('unknown:1'));
});

test('secret mask guard blocks submitting all-bullet values', () => {
  assert.equal(isMaskedSecret('••••'), true);
  assert.equal(isMaskedSecret('1234'), false);
  assert.equal(isMaskedSecret('•234'), false);
  assert.equal(isMaskedSecret(''), false);

  const secretRow = row({ key: 'masterCode', secret: true, value: '••••' });
  assert.equal(shouldSubmitSecretEdit(secretRow, ''), false);
  assert.equal(shouldSubmitSecretEdit(secretRow, '••••'), false);
  assert.equal(shouldSubmitSecretEdit(secretRow, '•••••'), false);
  assert.equal(shouldSubmitSecretEdit(secretRow, '1234'), true);

  const filtered = stripMaskedSecretEdits([secretRow, row({ key: 'accountName', secret: false })], {
    masterCode: '••••',
    accountName: 'Main Gate',
  });
  assert.deepEqual(filtered, { accountName: 'Main Gate' });

  const filteredEmpty = stripMaskedSecretEdits(
    [secretRow, row({ key: 'smtpPass', secret: true }), row({ key: 'accountName', secret: false })],
    { masterCode: '', smtpPass: 'new-pass', accountName: '' },
  );
  assert.deepEqual(filteredEmpty, { smtpPass: 'new-pass', accountName: '' });
});

test('validateSettingValue1812 checks min, max, maxLength, and enum options', () => {
  const num = row({ kind: 'number', min: 1, max: 65535 });
  assert.equal(validateSettingValue1812(num, '25'), undefined);
  assert.ok(validateSettingValue1812(num, '0'));
  assert.ok(validateSettingValue1812(num, '70000'));
  assert.ok(validateSettingValue1812(num, 'abc'));

  const text = row({ kind: 'text', maxLength: 15 });
  assert.equal(validateSettingValue1812(text, 'North Gate'), undefined);
  assert.ok(validateSettingValue1812(text, '1234567890123456'));

  const en = row({
    kind: 'enum',
    options: [
      { value: '0', label: 'Off' },
      { value: '1', label: 'On' },
    ],
  });
  assert.equal(validateSettingValue1812(en, '1'), undefined);
  assert.ok(validateSettingValue1812(en, '2'));
});

test('firmware banners render server-provided boardInfo.notices and per-row notices', () => {
  const withNotices = firmwareBanners1812({
    boardId: 1971,
    fwRev: 5,
    compatSuffix: '',
    notices: [
      {
        severity: 'warning',
        code: 'smtp_port_25',
        message: 'Firmware revision 5: SMTP port is limited to 25.',
      },
      { severity: 'info', code: 'speaker', message: 'Speaker notice.' },
    ],
  });
  assert.deepEqual(withNotices, [
    { severity: 'warning', message: 'Firmware revision 5: SMTP port is limited to 25.' },
    { severity: 'info', message: 'Speaker notice.' },
  ]);
  assert.deepEqual(firmwareBanners1812({ boardId: 1971, fwRev: 15, compatSuffix: '' }), []);
  assert.deepEqual(firmwareBanners1812(null), []);

  assert.match(
    settingFirmwareNotice({ minFwRev: 12 }, { boardId: 1971, fwRev: 8, compatSuffix: '' }) || '',
    /12/,
  );
  assert.equal(
    settingFirmwareNotice({ minFwRev: 12 }, { boardId: 1971, fwRev: 12, compatSuffix: '' }),
    undefined,
  );
  assert.match(
    settingFirmwareNotice({ maxFwRev: 5 }, { boardId: 1971, fwRev: 6, compatSuffix: '' }) || '',
    /5/,
  );
});

test('toneClashes on 1812 checks only active relays and only when tone or expansionRelayCount is edited', () => {
  const fields: GateSettingRow[] = [
    row({ key: 'expansionRelayCount', name: 'Expansion relays', value: '0' }),
    row({ key: 'relay0ToneMomentary', name: 'Relay 0 tone open: Momentary', value: '1' }),
    row({ key: 'relay1ToneMomentary', name: 'Relay 1 tone open: Momentary', value: '2' }),
    row({ key: 'relay2ToneMomentary', name: 'Relay 2 tone open: Momentary', value: '1' }),
  ];
  const makeSettings = (edits: Record<string, string>) => ({
    fields,
    edits,
    current: (setting: GateSettingRow) => edits[setting.key] ?? setting.value,
    field: (key: string) => fields.find((f) => f.key === key),
  });

  // Unrelated edit: skips tone check even if active relays clashed.
  assert.deepEqual([...toneClashes(makeSettings({ siteName: 'Oak' }), {}, true).keys], []);

  // Editing relay0ToneMomentary with expansionRelayCount=0 ignores inactive relay2 (maxActiveRelay=1).
  assert.deepEqual([...toneClashes(makeSettings({ relay0ToneMomentary: '1' }), {}, true).keys], []);

  // Raising expansionRelayCount to 1 activates relay2, surfacing the clash with relay0.
  const activeClash = toneClashes(makeSettings({ expansionRelayCount: '1' }), {}, true);
  assert.deepEqual([...activeClash.keys].sort(), ['relay0ToneMomentary', 'relay2ToneMomentary']);
  assert.equal(activeClash.lines.length, 1);

  // Active relay0 vs relay1 clash when tone is edited.
  const builtInClash = toneClashes(makeSettings({ relay1ToneMomentary: '1' }), {}, true);
  assert.deepEqual([...builtInClash.keys].sort(), ['relay0ToneMomentary', 'relay1ToneMomentary']);
});

test('time, monthDay, bitMask, and floorMask validation', () => {
  assert.equal(validateTime(''), undefined);
  assert.equal(validateTime('08:30'), undefined);
  assert.equal(validateTime('9:05'), undefined);
  assert.ok(validateTime('24:00'));
  assert.ok(validateTime('12:60'));
  assert.ok(validateTime('8:5'));
  assert.equal(validateSettingValue1812(row({ kind: 'time' }), '23:59'), undefined);
  assert.ok(validateSettingValue1812(row({ kind: 'time' }), '25:00'));

  assert.equal(validateMonthDay(''), undefined);
  assert.equal(validateMonthDay('7/4'), undefined);
  assert.equal(validateMonthDay('12/31'), undefined);
  assert.ok(validateMonthDay('0/10'));
  assert.ok(validateMonthDay('13/1'));
  assert.ok(validateMonthDay('1/32'));
  assert.equal(validateSettingValue1812(row({ kind: 'monthDay' }), '1/1'), undefined);
  assert.ok(validateSettingValue1812(row({ kind: 'monthDay' }), '01-01'));

  assert.equal(validateBitMask(''), undefined);
  assert.equal(validateBitMask('01011001'), undefined);
  assert.ok(validateBitMask('0102'));
  assert.ok(validateBitMask('yes'));
  assert.equal(validateSettingValue1812(row({ kind: 'bitMask' }), '1010'), undefined);
  assert.ok(validateSettingValue1812(row({ kind: 'bitMask' }), '10a0'));

  assert.equal(validateFloorMask(''), undefined);
  assert.equal(validateFloorMask('1, 2, 64'), undefined);
  assert.equal(validateFloorMask('1,,3,'), undefined);
  assert.ok(validateFloorMask('0'));
  assert.ok(validateFloorMask('65'));
  assert.ok(validateFloorMask('1,two'));
  assert.equal(validateSettingValue1812(row({ kind: 'floorMask' }), '1,16,32'), undefined);
  assert.ok(validateSettingValue1812(row({ kind: 'floorMask' }), '1,99'));
});

test('unedited raw board bytes and out-of-range stored numbers stay valid until edited', () => {
  const rawNum = row({ kind: 'number', value: '? (0xab)', min: 0, max: 99 });
  assert.equal(validateSettingValue1812(rawNum, '? (0xab)'), undefined);
  assert.ok(validateSettingValue1812(rawNum, '? (0xac)'));

  const storedHigh = row({ kind: 'number', value: '120', min: 0, max: 99 });
  assert.equal(validateSettingValue1812(storedHigh, '120'), undefined);
  assert.ok(validateSettingValue1812(storedHigh, '121'));
});
