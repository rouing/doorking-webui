import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSecurityRelayMask, setSecurityRelay, setWeekday } from '../src/lib/prefs-forms.ts';

test('setWeekday changes one day and always returns seven flags', () => {
  assert.equal(setWeekday('0100000', 3, true), '0101000');
  assert.equal(setWeekday('0101000', 1, false), '0001000');
  assert.equal(setWeekday('', 0, true), '1000000');
});

test('setWeekday starts over from days the board stored in an unreadable form', () => {
  assert.equal(setWeekday('? (00112233445566)', 1, true), '0100000');
});

test('setSecurityRelay always returns 19 flags and starts over from an unreadable mask', () => {
  const only = (relay: number) => '0'.repeat(relay) + '1' + '0'.repeat(18 - relay);
  assert.equal(setSecurityRelay(only(11), 11, false), '0'.repeat(19));
  assert.equal(setSecurityRelay('? (010001)', 1, true), only(1));
  assert.equal(setSecurityRelay('', 18, true), only(18));
  assert.equal(isSecurityRelayMask('? (010001)'), false);
});
