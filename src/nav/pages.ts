import type { GateCapabilities } from '../types.ts';
import { isSeries1812 } from '../lib/shared.ts';

/** The gate's pages, in sidebar order. */
export const NAV = [
  { key: 'residents', label: 'Residents' },
  { key: 'vendors', label: 'Vendors' },
  { key: 'transactions', label: 'Activity' },
  { key: 'audit', label: 'Insights' },
  { section: 'System' },
  { key: 'display', label: 'Display' },
  { key: 'relays', label: 'Live Relays' },
  { key: 'holdOpen', label: 'Hold Open' },
  { key: 'holidays', label: 'Holidays' },
  { key: 'security', label: 'Security Levels' },
  { key: 'facility', label: 'Facility Codes' },
  { key: 'elevator', label: 'Elevator Reference' },
  { key: 'relayElevator', label: 'Relay / Elevator' },
  { key: 'apb', label: 'Anti-Pass Back' },
  { key: 'gateSettings', label: 'Gate Settings' },
] as const;
/** Pinned at the bottom of the sidebar, above Gate connection. */
export const PINNED_NAV = [
  { key: 'history', label: 'History' },
  { key: 'schedules', label: 'Schedules' },
  { key: 'prefs', label: 'System Settings' },
] as const;
export type NavKey =
  | Extract<(typeof NAV)[number], { key: string }>['key']
  | (typeof PINNED_NAV)[number]['key']
  | 'relaySettings'
  | 'deviceAssociation'
  | 'user';

/** Board-setting pages grouped under a single "Board Settings" hub with scrollable tabs on phones. */
export const BOARD_SETTING_TABS: readonly { key: NavKey; label: string }[] = [
  { key: 'relaySettings', label: 'Relays' },
  { key: 'facility', label: 'Facility Codes' },
  { key: 'holidays', label: 'Holidays' },
  { key: 'security', label: 'Security Levels' },
  { key: 'holdOpen', label: 'Hold Open' },
  { key: 'display', label: 'Display' },
  { key: 'apb', label: 'Anti-Pass Back' },
  { key: 'elevator', label: 'Elevators' },
  { key: 'relayElevator', label: 'Relay / Elev.' },
  { key: 'deviceAssociation', label: 'Device Assoc.' },
  { key: 'gateSettings', label: 'Gate Settings' },
];

export const isBoardSettingPage = (key: NavKey): boolean =>
  BOARD_SETTING_TABS.some((t) => t.key === key);

/**
 * Returns true when navigating back keeps the current page mounted (no history target or same page),
 * so an unsaved-draft confirmation prompt is not needed.
 */
export function backKeepsPageMounted(
  currentNav: NavKey,
  targetNav: NavKey | null | undefined,
): boolean {
  return targetNav === null || targetNav === undefined || targetNav === currentNav;
}

export const PAGE_TITLES: Record<NavKey, string> = {
  residents: 'Residents',
  vendors: 'Vendors',
  transactions: 'Activity',
  audit: 'Insights',
  display: 'Board Settings',
  relays: 'Live Relays',
  relaySettings: 'Board Settings',
  holdOpen: 'Board Settings',
  holidays: 'Board Settings',
  security: 'Board Settings',
  facility: 'Board Settings',
  elevator: 'Board Settings',
  relayElevator: 'Board Settings',
  apb: 'Board Settings',
  deviceAssociation: 'Board Settings',
  gateSettings: 'Board Settings',
  history: 'History',
  schedules: 'Schedules',
  prefs: 'System Settings',
  user: 'User Settings',
};

const SERIES30_ONLY_PAGES: Partial<Record<NavKey, true>> = {
  display: true,
  holdOpen: true,
  holidays: true,
  facility: true,
  vendors: true,
  deviceAssociation: true,
};

// Return whether a page is shown for the gate's features and capabilities (fails closed when absent).
export function pageShown(
  key: NavKey,
  elevators: boolean,
  capabilities?: GateCapabilities | null,
): boolean {
  if (key === 'elevator' || key === 'relayElevator') {
    return capabilities?.supportsElevators === true && elevators;
  }
  if (key === 'apb') return capabilities?.supportsApb === true;
  if (key === 'security') return capabilities?.supportsSecurityLevels === true;
  if (SERIES30_ONLY_PAGES[key]) {
    return capabilities !== undefined && capabilities !== null && !isSeries1812(capabilities);
  }
  return true;
}
