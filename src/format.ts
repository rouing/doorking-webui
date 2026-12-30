/**
 * @module web/ui/format
 *
 * Display helpers shared by the tables.
 */
import type {
  GateCapabilities,
  GateFeatures,
  GatePrefs,
  GateRole,
  GateTracker,
  Job,
  ResidentRow,
  TransactionRow,
} from './types.ts';
import { fmtIntlPhone, fmtPhone, formatPhoneDigits } from './lib/shared.ts';
export { fmtIntlPhone, formatPhoneDigits };
import { NO_FOOTAGE_EVENTS } from './lib/shared.ts';

export { doorKingCsv, downloadCsv, downloadText } from './csv.ts';

/** Human-readable display label for a gate access role. */
export const roleLabel = (role: GateRole): string =>
  role === 'admin'
    ? 'Admin'
    : role === 'editor'
      ? 'Editor'
      : role === 'resident'
        ? 'Resident'
        : 'Read only';

/** Chip color token for a gate access role. */
export const roleColor = (role: GateRole): 'primary' | 'warning' | 'success' | 'default' =>
  role === 'admin'
    ? 'primary'
    : role === 'editor'
      ? 'warning'
      : role === 'resident'
        ? 'success'
        : 'default';

/** Configured relay label with "Relay #" fallback. */
export const relayLabel = (
  relayLabels: Partial<Record<string, string>> | undefined,
  relay: number,
): string => relayLabels?.[String(relay)]?.trim() || `Relay ${relay}`;

/** Classifies a device range label into remote/transmitter, key/fob, or generic access card. */
export const cardKind = (deviceLabel: string): 'remote' | 'fob' | 'card' =>
  /click|remote|trans/i.test(deviceLabel)
    ? 'remote'
    : /key|fob/i.test(deviceLabel)
      ? 'fob'
      : 'card';

/**
 * A row's value for a column key (a field of the row; undefined when it has none).
 *
 * @param row - `object` value.
 * @param key - Lookup key, API key, or setting key.
 * @returns `unknown` result.
 */
export const fieldOf = (row: object, key: string): unknown =>
  (row as { [field: string]: unknown })[key];

/**
 * Cell.
 *
 * @param value - Input value.
 * @returns `string` result.
 */
export const cell = (value: unknown): string => {
  if (Array.isArray(value)) return value.join(' ');
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    return String(value);
  return '';
};

const PLAIN_INT_RE = /^-?\d+$/;
const PLAIN_DEC_RE = /^-?\d+\.\d+$/;

function cellRank(text: string): 0 | 1 | 2 {
  if (text === '') return 0;
  return PLAIN_INT_RE.test(text) || PLAIN_DEC_RE.test(text) ? 1 : 2;
}

/**
 * Compares two cell values: numeric when both look numeric, else case-insensitive with numbers in order.
 *
 * @param a - First value to compare.
 * @param b - Second value to compare.
 * @returns `number` result.
 */
export function cmpCells(a: unknown, b: unknown): number {
  const textA = cell(a);
  const textB = cell(b);
  const rankA = cellRank(textA);
  const rankB = cellRank(textB);
  if (rankA !== rankB) return rankA - rankB;
  if (rankA === 0) return 0;
  if (rankA === 1) return Number(textA) - Number(textB);
  return textA.localeCompare(textB, undefined, { numeric: true });
}

/**
 * An unused directory slot: no name, phone, entry code or cards (the gate keeps the slot's code, flag 0x00).
 *
 * @param resident - Resident/vendor row.
 * @returns Computed result.
 */
export const isEmptySlot = (resident: ResidentRow) =>
  !resident.name &&
  !resident.phone &&
  !resident.entryCode &&
  !resident.deviceNumber &&
  !(resident.cards && resident.cards.length);

/**
 * The phone as one value; the gate stores the area code (3 digits, or 4 as 1 + area code for long distance) and
 * the 7-digit number separately.
 *
 * @param resident - Resident/vendor row.
 * @returns `string` result.
 */
export function phoneFull(resident: ResidentRow): string {
  const local = (resident.phone || '').replace(/\D/g, '');
  if (!local) return '';
  const full = (resident.areaCode || '') + local;
  return fmtPhone(full);
}

/**
 * The gate's Tracker switches; Tracker 1/2 count only while Tracker is on.
 *
 * @param prefs - Gate-scoped preferences object.
 * @returns `GateTracker` result.
 */
export const trackerOf = (prefs: GatePrefs): GateTracker => {
  const enabled = prefs.tracker?.enabled === true;
  return {
    enabled,
    tracker1: enabled && prefs.tracker?.tracker1 === true,
    tracker2: enabled && prefs.tracker?.tracker2 === true,
  };
};

/**
 * Relays 0-2, plus 3-10 with Tracker 2 and 11-18 with Tracker 1, filtered by gate capabilities when supplied.
 *
 * @param tracker - `GateTracker` value.
 * @param [capabilities] - Optional gate capabilities (`supportsRelay0`, `maxRelays`).
 * @returns `number[]` result.
 */
export const trackerRelays = (
  tracker: GateTracker,
  capabilities?: GateCapabilities | null,
): number[] => {
  if (!capabilities) return [];
  const relays = [
    0,
    1,
    2,
    ...(tracker.tracker2 ? Array.from({ length: 8 }, (_, i) => 3 + i) : []),
    ...(tracker.tracker1 ? Array.from({ length: 8 }, (_, i) => 11 + i) : []),
  ];
  return relays.filter((relay) => {
    if (relay === 0 && !capabilities.supportsRelay0) return false;
    if (relay >= capabilities.maxRelays) return false;
    return true;
  });
};

/** Builds a clean 3-key GateTracker toggle request body (never includes legacy saved strike-time fields). */
export const trackerToggleBody = (
  tracker: GateTracker,
  which: 'tracker1' | 'tracker2',
  on: boolean,
): GateTracker => {
  const tracker1 = which === 'tracker1' ? on : tracker.tracker1;
  const tracker2 = which === 'tracker2' ? on : tracker.tracker2;
  return {
    enabled: tracker1 || tracker2,
    tracker1,
    tracker2,
  };
};

/**
 * The gate's Floors/Elevators switches (System Settings > Gate configuration); shown unless turned off.
 *
 * @param prefs - Gate-scoped preferences object.
 * @returns `GateFeatures` result.
 */
export const featuresOf = (prefs: GatePrefs): GateFeatures => ({
  floors: prefs.features?.floors !== false,
  elevators: prefs.features?.elevators !== false,
});

/**
 * Security level as shown: 0 = Disabled, 1 = Enabled (always valid), else the level number. The gate stores the number.
 *
 * @param level - `unknown` value.
 * @returns `string` result.
 */
export const securityText = (level: unknown): string => {
  const text = cell(level);
  return text === '0' ? 'Disabled' : text === '1' ? 'Enabled' : text;
};

/**
 * Text of a directory column (hidden flag, combined phone, security level, blank floor/elevator).
 *
 * @param resident - Resident/vendor row.
 * @param key - Lookup key, API key, or setting key.
 * @returns `string` result.
 */
export function dirCell(resident: ResidentRow, key: string): string {
  if (key === 'hidden') return resident.hidden ? 'Hidden' : '';
  if (key === 'phoneFull') return phoneFull(resident);
  if (key === 'securityLevel') return securityText(resident.securityLevel);
  return cell(fieldOf(resident, key));
}

/** Transaction event types that are gate/system actions: the ones that never get camera footage, and System. */
const TX_SYSTEM = new Set([...NO_FOOTAGE_EVENTS, 'System']);

/**
 * Row colour of a transaction: denied red, system actions amber, admitted green.
 *
 * @param transaction - Transaction record or row.
 * @returns `'red' | 'amber' | 'green' | null` result.
 */
export function txTone(transaction: TransactionRow): 'red' | 'amber' | 'green' | null {
  if (transaction.access === 'Deny' || transaction.access === 'Denied') return 'red';
  if (
    TX_SYSTEM.has(transaction.eventType) ||
    (!transaction.eventType && !transaction.lookup && transaction.name)
  )
    return 'amber';
  if (transaction.access === 'Admit') return 'green';
  return null;
}

/**
 * Finds the resident/vendor a transaction refers to: by its resolved directory code, else by its Number,
 * matched as the transaction's lookup says (directory code, entry code or card).
 *
 * @param rows - List of data rows.
 * @returns `(transaction: TransactionRow) => ResidentRow | null` result.
 */
export function residentFinder(
  rows: ResidentRow[],
): (transaction: TransactionRow) => ResidentRow | null {
  const by = {
    directory: new Map<unknown, ResidentRow>(),
    entryCode: new Map<unknown, ResidentRow>(),
    card: new Map<unknown, ResidentRow>(),
  };
  for (const resident of rows) {
    if (isEmptySlot(resident)) continue;
    by.directory.set(resident.directoryCode, resident);
    if (resident.entryCode) by.entryCode.set(resident.entryCode, resident);
    for (const card of resident.cards) by.card.set(Number(card), resident);
    if (
      resident.deviceNumber &&
      (resident.devType === 'card' ||
        resident.devType === 'transmitter' ||
        resident.devType === 'other')
    ) {
      const num = Number(resident.deviceNumber);
      if (!Number.isNaN(num)) by.card.set(num, resident);
    }
  }
  return (transaction) => {
    const direct = transaction.directoryCode
      ? by.directory.get(transaction.directoryCode)
      : undefined;
    if (direct) return direct;
    if (!transaction.lookup || !transaction.number) return null;
    return (
      by[transaction.lookup].get(
        transaction.lookup === 'card' ? Number(transaction.number) : transaction.number,
      ) || null
    );
  };
}

export const fmtTime = (time: string | number | undefined | null) =>
  time ? new Date(time).toLocaleString('en-US') : '';

export const fmtDate = (time: string | number | undefined | null, timeZone?: string) => {
  if (!time) return '';
  if (typeof time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(time.trim())) return time.trim();
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return String(time);
  return d.toLocaleDateString('en-US', timeZone ? { timeZone } : undefined);
};

/** Concise status pill label for a gate connection job (never overflows compact mobile/sidebar chips). */
export function jobLabel(job: Job | null): string {
  if (!job || job.state === 'idle') return '';
  if (job.state === 'running') return 'Running';
  if (job.state === 'done') return 'Done';
  if (job.state === 'failed') return 'Failed';
  return '';
}

const PORTAL_HOLD_MATCH_WINDOW_MS = 90_000;

/** Display label for a transaction event type, defaulting blank portal rows to "Portal Open". */
export const eventTypeLabel = (tx: Pick<TransactionRow, 'source' | 'eventType'>): string =>
  tx.eventType || (tx.source === 'portal' ? 'Portal Open' : '');

function isPortalOpenRow(tx: TransactionRow): boolean {
  return tx.source === 'portal' || tx.eventType?.toLowerCase() === 'portal open';
}

function relaysCompatible(a?: string, b?: string): boolean {
  const na = (a || '').trim().toLowerCase();
  const nb = (b || '').trim().toLowerCase();
  return !na || !nb || na === nb;
}

function withinPortalWindow(portal: TransactionRow, candidate: TransactionRow): boolean {
  if (!relaysCompatible(portal.relay, candidate.relay)) return false;
  if (portal.ts > 0 && candidate.ts > 0)
    return Math.abs(portal.ts - candidate.ts) <= PORTAL_HOLD_MATCH_WINDOW_MS;
  return Boolean(portal.minute && portal.minute === candidate.minute);
}

/**
 * Hides Hold Begin + Hold End pairs generated by a Portal Open momentary buzz when BOTH match the Portal Open's
 * time window and relay (matching native Android `hidePortalHoldNoise`), in O(N) time via 90-second timestamp buckets.
 */
export function hidePortalHoldNoise(rows: TransactionRow[]): TransactionRow[] {
  const portalIndices: number[] = [];
  const beginByBucket = new Map<number, number[]>();
  const endByBucket = new Map<number, number[]>();
  const beginByMinute = new Map<string, number[]>();
  const endByMinute = new Map<string, number[]>();

  const pushNum = (map: Map<number, number[]>, key: number, idx: number) => {
    const arr = map.get(key);
    if (arr) arr.push(idx);
    else map.set(key, [idx]);
  };
  const pushStr = (map: Map<string, number[]>, key: string, idx: number) => {
    const arr = map.get(key);
    if (arr) arr.push(idx);
    else map.set(key, [idx]);
  };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    if (isPortalOpenRow(row)) {
      portalIndices.push(i);
      continue;
    }
    const kind = row.eventType?.toLowerCase();
    if (kind === 'hold begin') {
      if (row.ts > 0) pushNum(beginByBucket, Math.floor(row.ts / PORTAL_HOLD_MATCH_WINDOW_MS), i);
      if (row.minute) pushStr(beginByMinute, row.minute, i);
    } else if (kind === 'hold end') {
      if (row.ts > 0) pushNum(endByBucket, Math.floor(row.ts / PORTAL_HOLD_MATCH_WINDOW_MS), i);
      if (row.minute) pushStr(endByMinute, row.minute, i);
    }
  }
  if (!portalIndices.length) return rows;

  const hidden = new Set<number>();
  const findCandidate = (
    portal: TransactionRow,
    byBucket: Map<number, number[]>,
    byMinute: Map<string, number[]>,
    extraCheck?: (candidate: TransactionRow) => boolean,
  ): number => {
    const checkList = (indices: number[] | undefined): number => {
      if (!indices) return -1;
      for (const idx of indices) {
        if (hidden.has(idx)) continue;
        const candidate = rows[idx];
        if (
          candidate &&
          withinPortalWindow(portal, candidate) &&
          (!extraCheck || extraCheck(candidate))
        )
          return idx;
      }
      return -1;
    };
    if (portal.ts > 0) {
      const bucket = Math.floor(portal.ts / PORTAL_HOLD_MATCH_WINDOW_MS);
      for (let b = bucket - 1; b <= bucket + 1; b++) {
        const hit = checkList(byBucket.get(b));
        if (hit >= 0) return hit;
      }
    }
    return portal.minute ? checkList(byMinute.get(portal.minute)) : -1;
  };

  for (const pIdx of portalIndices) {
    const portal = rows[pIdx];
    if (!portal) continue;
    const beginIdx = findCandidate(portal, beginByBucket, beginByMinute);
    if (beginIdx < 0) continue;
    const beginRow = rows[beginIdx];
    if (!beginRow) continue;
    const endIdx = findCandidate(
      portal,
      endByBucket,
      endByMinute,
      (candidate) =>
        beginRow.ts <= 0 ||
        candidate.ts <= 0 ||
        Math.abs(candidate.ts - beginRow.ts) <= PORTAL_HOLD_MATCH_WINDOW_MS,
    );
    if (endIdx < 0) continue;
    hidden.add(beginIdx);
    hidden.add(endIdx);
  }
  return hidden.size ? rows.filter((_, i) => !hidden.has(i)) : rows;
}
