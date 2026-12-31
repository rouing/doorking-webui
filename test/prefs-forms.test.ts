import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setWeekday } from '../src/lib/prefs-forms.ts';

test('setWeekday changes one day and always returns seven flags', () => {
  assert.equal(setWeekday('0100000', 3, true), '0101000');
  assert.equal(setWeekday('0101000', 1, false), '0001000');
  assert.equal(setWeekday('', 0, true), '1000000');
});

test('setWeekday starts over from days the board stored in an unreadable form', () => {
  assert.equal(setWeekday('? (00112233445566)', 1, true), '0100000');
});
