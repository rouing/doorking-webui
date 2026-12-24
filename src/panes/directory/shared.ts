import type { ResidentRow } from '../../types.ts';
import { dirCell, phoneFull } from '../../format.ts';
import { DEV_TYPE_LABELS_1812 } from '../resident1812.ts';
import type { Column } from '../../table.tsx';

export interface DuplicateIndex {
  directoryCode: Set<string>;
  entryCode: Set<string>;
  card: Set<string>;
  device: Set<string>;
}

export const COLUMNS: Record<'residents' | 'vendors', Column[]> = {
  residents: [
    ['Directory Code', 'directoryCode'],
    ['Name', 'name'],
    ['Hidden', 'hidden'],
    ['Phone', 'phoneFull'],
    ['Entry Code', 'entryCode'],
    ['Security', 'securityLevel'],
    ['Floor', 'floor'],
    ['Elevator', 'elevatorRef'],
    ['Cards', 'cards'],
    ['Notes', 'note'],
  ],
  vendors: [
    ['Directory Code', 'directoryCode'],
    ['Name', 'name'],
    ['Entry Code', 'entryCode'],
    ['Security', 'securityLevel'],
    ['Cards', 'cards'],
    ['Notes', 'note'],
  ],
};

export const COLUMNS_1812: Column[] = [
  ['Slot', 'directoryCode'],
  ['Name', 'name'],
  ['Phone', 'phone'],
  ['Device Type', 'devType'],
  ['Device Number', 'deviceNumber'],
  ['Time Zones', 'timeZones'],
  ['Relay Mode', 'relayMode'],
  ['Notes', 'note'],
];

export const dirCell1812 = (resident: ResidentRow, key: string): string => {
  if (key === 'devType') return resident.devType ? DEV_TYPE_LABELS_1812[resident.devType] : '';
  if (key === 'timeZones') return (resident.timeZones ?? []).map((tz) => `T${tz}`).join(', ');
  if (key === 'relayMode')
    return resident.relayMode === 'hold'
      ? 'Hold'
      : resident.relayMode === 'momentary'
        ? 'Momentary'
        : '';
  if (key === 'phone') return resident.phone || '';
  return dirCell(resident, key);
};

export const residentSearchText = (resident: ResidentRow): string =>
  [
    resident.directoryCode,
    resident.name,
    resident.type,
    dirCell(resident, 'hidden'),
    phoneFull(resident),
    resident.areaCode,
    resident.phone,
    resident.entryCode,
    resident.devType ? DEV_TYPE_LABELS_1812[resident.devType] : '',
    resident.deviceNumber || '',
    (resident.timeZones ?? []).map((tz) => `t${tz}`).join(' '),
    resident.relayMode || '',
    dirCell(resident, 'securityLevel'),
    resident.floor === '' ? '' : String(resident.floor),
    resident.elevatorRef === '' ? '' : String(resident.elevatorRef),
    resident.cards.join(' '),
    resident.note || '',
    resident.email || '',
  ]
    .join(' ')
    .toLowerCase();
