import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  liveRelaysUnavailableNote,
  SERIES1812_IM_SERVER_RELAYS_NOTE,
  SERIES1812_LOCAL_SERIAL_RELAYS_NOTE,
  SERIES1812_RS232_RELAYS_NOTE,
} from '../src/lib/shared.ts';
import {
  build1812RelayNamePatch,
  normalize1812RelayName,
  relayLabelsFromSettings,
  relayNameMaxLength,
  relayNameSettingKey,
  SERIES1812_RELAY_NAME_MAX_LENGTH,
  SERIES30_RELAY_NAME_MAX_LENGTH,
} from '../src/settings/relay-names-1812.ts';

describe('relayNames1812', () => {
  it('uses 15-char cap on 1812 and 24-char cap on Series-30', () => {
    assert.equal(relayNameMaxLength('series1812'), SERIES1812_RELAY_NAME_MAX_LENGTH);
    assert.equal(relayNameMaxLength('series1812'), 15);
    assert.equal(relayNameMaxLength('series30'), SERIES30_RELAY_NAME_MAX_LENGTH);
    assert.equal(relayNameMaxLength(undefined), 24);
  });

  it('targets exact relay0Name..relay7Name setting keys', () => {
    assert.equal(relayNameSettingKey(0), 'relay0Name');
    assert.equal(relayNameSettingKey(7), 'relay7Name');
  });

  it('trims and caps names at 15 chars and sends empty string when cleared', () => {
    assert.equal(normalize1812RelayName('  Main Gate  '), 'Main Gate');
    assert.equal(normalize1812RelayName('   '), '');
    assert.equal(normalize1812RelayName(undefined), '');
    assert.equal(normalize1812RelayName('ABCDEFGHIJKLMNOPQRST'), 'ABCDEFGHIJKLMNO');
    assert.equal(normalize1812RelayName('ABCDEFGHIJKLMNOPQRST').length, 15);
  });

  it('builds single-relay patch only when changed and sends empty string when cleared', () => {
    assert.deepEqual(build1812RelayNamePatch(0, 'North Gate', 'North Gate'), {});
    assert.deepEqual(build1812RelayNamePatch(0, 'North Gate', '  North Gate  '), {});
    assert.deepEqual(build1812RelayNamePatch(0, '', '   '), {});
    assert.deepEqual(build1812RelayNamePatch(0, 'North Gate', ''), { relay0Name: '' });
    assert.deepEqual(build1812RelayNamePatch(2, 'Old', 'South Entrance Gate'), {
      relay2Name: 'South Entrance',
    });
    assert.deepEqual(build1812RelayNamePatch(7, 'Back', 'Pool Gate'), { relay7Name: 'Pool Gate' });
  });

  it('ignores out-of-range relay indices for 1812', () => {
    assert.deepEqual(build1812RelayNamePatch(-1, '', 'Gate'), {});
    assert.deepEqual(build1812RelayNamePatch(8, '', 'Gate'), {});
    assert.deepEqual(build1812RelayNamePatch(1.5, '', 'Gate'), {});
  });

  it('returns family-aware unavailable notes including rs232', () => {
    assert.equal(liveRelaysUnavailableNote('rs232', 'series1812'), SERIES1812_RS232_RELAYS_NOTE);
    assert.equal(
      liveRelaysUnavailableNote('local_serial', 'series1812'),
      SERIES1812_LOCAL_SERIAL_RELAYS_NOTE,
    );
    assert.equal(
      liveRelaysUnavailableNote('im_server_modem', 'series1812'),
      SERIES1812_IM_SERVER_RELAYS_NOTE,
    );
    assert.match(liveRelaysUnavailableNote('im_server_modem', 'series30'), /IM Server Modem/);
    assert.match(liveRelaysUnavailableNote('local_serial', 'series30'), /Web Serial/);
  });

  it('extracts relay labels from GET /settings fields so label and revision come from the same read', () => {
    const labels = relayLabelsFromSettings([
      { key: 'relay0Name', value: 'South Gate' },
      { key: 'relay2Name', value: '' },
      { key: 'relay8Name', value: 'Ignored' },
      { key: 'siteName', value: 'Example' },
    ]);
    assert.deepEqual(labels, { '0': 'South Gate', '2': '' });
    // Baseline comes from the fresh settings read ('South Gate'), not a stale prefs prop.
    assert.deepEqual(build1812RelayNamePatch(0, labels['0'], 'South Gate'), {});
    assert.deepEqual(build1812RelayNamePatch(0, labels['0'], 'West Gate'), {
      relay0Name: 'West Gate',
    });
  });
});
