import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import {
  BOARD_SETTING_TABS,
  isBoardSettingPage,
  NAV,
  PAGE_TITLES,
  pageShown,
  PINNED_NAV,
  type NavKey,
} from '../src/nav/pages.ts';

const caps = (over: Parameters<typeof normalizeGateCapabilities>[0]) =>
  normalizeGateCapabilities(over);

test('pageShown gates elevator pages on both elevators flag and supportsElevators capability', () => {
  for (const key of ['elevator', 'relayElevator'] as const) {
    assert.equal(pageShown(key, true, undefined), false);
    assert.equal(pageShown(key, false, undefined), false);
    assert.equal(pageShown(key, true, caps({ supportsElevators: true })), true);
    assert.equal(pageShown(key, false, caps({ supportsElevators: true })), false);
    assert.equal(pageShown(key, true, caps({ supportsElevators: false })), false);
    assert.equal(pageShown(key, false, caps({ supportsElevators: false })), false);
  }
});

test('pageShown gates APB page on supportsApb capability', () => {
  assert.equal(pageShown('apb', false, undefined), false);
  assert.equal(pageShown('apb', false, null), false);
  assert.equal(pageShown('apb', false, caps({ supportsApb: true })), true);
  assert.equal(pageShown('apb', false, caps({ supportsApb: false })), false);
  assert.equal(
    pageShown('apb', false, caps({ systemFamily: 'series4e', supportsApb: false })),
    false,
  );
});

test('pageShown gates security page solely on supportsSecurityLevels capability', () => {
  assert.equal(pageShown('security', false, undefined), false);
  assert.equal(pageShown('security', false, null), false);
  assert.equal(pageShown('security', false, caps({ supportsSecurityLevels: true })), true);
  assert.equal(pageShown('security', false, caps({ systemFamily: 'series1812' })), false);
  assert.equal(
    pageShown(
      'security',
      false,
      caps({ systemFamily: 'series1812', supportsSecurityLevels: true }),
    ),
    true,
  );
  assert.equal(
    pageShown('security', false, caps({ systemFamily: 'series30', supportsSecurityLevels: false })),
    false,
  );
  assert.equal(
    pageShown('security', false, caps({ systemFamily: 'series4e', supportsSecurityLevels: false })),
    false,
  );
});

test('pageShown hides Series-30-only pages on series1812 gates and without caps, shows on series30/series4e', () => {
  const s30Only: NavKey[] = [
    'display',
    'holdOpen',
    'holidays',
    'facility',
    'vendors',
    'deviceAssociation',
  ];
  for (const key of s30Only) {
    assert.equal(pageShown(key, false, undefined), false, `${key} without caps`);
    assert.equal(pageShown(key, false, null), false, `${key} null caps`);
    assert.equal(
      pageShown(key, false, caps({ systemFamily: 'series30' })),
      true,
      `${key} series30`,
    );
    assert.equal(
      pageShown(key, false, caps({ systemFamily: 'series4e' })),
      true,
      `${key} series4e`,
    );
    assert.equal(
      pageShown(key, false, caps({ systemFamily: 'series1812' })),
      false,
      `${key} series1812`,
    );
  }
});

test('pageShown keeps core shared pages visible across all gate families', () => {
  const shared: NavKey[] = [
    'residents',
    'transactions',
    'audit',
    'relays',
    'gateSettings',
    'history',
    'schedules',
    'prefs',
    'user',
  ];
  for (const key of shared) {
    assert.equal(
      pageShown(key, false, caps({ systemFamily: 'series30' })),
      true,
      `${key} series30`,
    );
    assert.equal(
      pageShown(key, false, caps({ systemFamily: 'series1812' })),
      true,
      `${key} series1812`,
    );
  }
});

test('isBoardSettingPage matches BOARD_SETTING_TABS exactly and every nav key has a title', () => {
  const tabKeys = new Set<NavKey>(BOARD_SETTING_TABS.map((t) => t.key));
  for (const key of tabKeys) {
    assert.equal(isBoardSettingPage(key), true, `${key} should be a board setting page`);
  }
  for (const key of [
    'residents',
    'vendors',
    'transactions',
    'audit',
    'relays',
    'history',
    'schedules',
    'prefs',
    'user',
  ] as NavKey[]) {
    assert.equal(isBoardSettingPage(key), false, `${key} should not be a board setting page`);
  }
  for (const item of [...NAV, ...PINNED_NAV]) {
    if ('key' in item) {
      assert.ok(PAGE_TITLES[item.key], `missing PAGE_TITLES entry for ${item.key}`);
    }
  }
});
