/**
 * @module web/ui/csv
 *
 * Client-side CSV builders and browser file download helpers (DoorKing 62-column export + generic table CSV).
 */
import { MAX_CARD_NUMBER } from '@rouing/doorking-protocol/board-1812';
import Papa from 'papaparse';
import type { ResidentRow } from './types.ts';
import { triggerBlobDownload } from './lib/download.ts';
import { parseNanpPhone } from './lib/shared.ts';

/** Triggers a browser file download from plain text. */
export function downloadText(name: string, text: string, type = 'text/csv') {
  triggerBlobDownload(new Blob([text], { type }), name);
}

const CSV_FORMULA_PREFIX_RE = /^'*(?:[\t\r\n]|[\t\r\n ]*[=+\-@])/;

/** Prefixes cells that spreadsheet apps could interpret as formulas with a single quote. */
export function sanitizeCsvCell(value: string | number | boolean | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return CSV_FORMULA_PREFIX_RE.test(text) ? `'${text}` : text;
}

/** Inverse of {@link sanitizeCsvCell}: strips one leading `'` only when the rest triggers formula sanitization. */
export function unsanitizeCsvCell(value: string): string {
  return value.startsWith("'") && CSV_FORMULA_PREFIX_RE.test(value.slice(1))
    ? value.slice(1)
    : value;
}

/** Marks blank-vendor rows as `vendor: true` on Vendors import when the code is not yet occupied. */
export function applyDefaultVendorToImportRows<
  T extends { directoryCode: string; vendor?: boolean },
>(rows: T[], occupiedCodes: Iterable<string>, dirDigits?: number): T[] {
  const known = new Set(occupiedCodes);
  return rows.map((row) => {
    const code =
      dirDigits && row.directoryCode
        ? row.directoryCode.padStart(dirDigits, '0')
        : row.directoryCode;
    const exists = known.has(code);
    if (code) known.add(code);
    if (row.vendor !== undefined || exists) return row;
    return { ...row, vendor: true };
  });
}

function parseCsvFlag(value: string): boolean | undefined {
  const lower = value.toLowerCase();
  if (lower === 'y' || lower === 'yes' || lower === 'true' || lower === '1') return true;
  if (lower === 'n' || lower === 'no' || lower === 'false' || lower === '0') return false;
  return undefined;
}

/** Downloads rows as an RFC 4180 CSV file via `papaparse`. */
export function downloadCsv(name: string, header: string[], rows: string[][]) {
  const safeHeader = header.map(sanitizeCsvCell);
  const safeRows = rows.map((row) => row.map(sanitizeCsvCell));
  downloadText(name, `${Papa.unparse([safeHeader, ...safeRows], { newline: '\r\n' })}\r\n`);
}

/**
 * Formats the whole directory as DoorKing's 62-column `ResidentsExport.csv` (matched against DKS Cloud exports).
 */
export function doorKingCsv(
  account: string,
  rows: ResidentRow[],
  unassignedCards: string[] = [],
): string {
  const safe = (value: string | number | undefined) => sanitizeCsvCell(value);
  const plain = (value: string | number | undefined) =>
    sanitizeCsvCell((value === undefined ? '' : String(value)).replace(/[",\r\n]/g, ' '));

  const devices = [''].concat(Array.from({ length: 24 }, (_, i) => String(i + 2)));
  const header = [
    'ACCOUNT',
    'Resident',
    'H',
    'AAC',
    'PHONE',
    'Dir',
    'ENT',
    'SL',
    'Device',
    'FL',
    'ER',
    'NOTES',
    'Vendor',
    ...devices.slice(1).flatMap((device) => [`DEVICE${device}`, `NOTES${device}`]),
    'RESIDENTNOTES',
  ];
  // Match DoorKing's export column quoting: text columns quoted, scalar/device columns unquoted.
  const quotes = [
    true,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    true,
    false,
    ...devices.slice(1).flatMap(() => [false, true]),
    true,
  ];
  const ordered = [...rows].sort(
    (a, b) =>
      (a.entryOffset ?? Infinity) - (b.entryOffset ?? Infinity) ||
      a.directoryCode.localeCompare(b.directoryCode),
  );
  const bodyRows = ordered.map((resident) => {
    const vendor = resident.type === 'Vendor';
    const own = /^0+$/.test(resident.directoryCode)
      ? [...resident.cards, ...unassignedCards]
      : resident.cards;
    const cards = [
      ...new Set(
        own
          .map((card) => card.trim())
          .filter((card) => /^\d+$/.test(card))
          .map(Number)
          .filter((card) => card >= 0 && card <= MAX_CARD_NUMBER),
      ),
    ]
      .sort((x, y) => x - y)
      .slice(0, 25)
      .map((card) => String(card).padStart(5, '0'));
    const dev = (i: number) => plain(cards[i] || '');
    return [
      safe(account),
      safe(resident.name),
      resident.hidden && !vendor ? 'Y' : 'N',
      plain(resident.areaCode),
      plain(resident.phone),
      plain(resident.directoryCode),
      plain(resident.entryCode),
      plain(resident.securityLevel),
      dev(0),
      plain(resident.floor),
      plain(resident.elevatorRef),
      safe(''),
      vendor ? 'Y' : 'N',
      ...devices.slice(1).flatMap((_, i) => [dev(i + 1), safe('')]),
      safe(resident.note || ''),
    ];
  });
  const headerCsv = Papa.unparse([header], { newline: '\r\n', quotes: false });
  if (bodyRows.length === 0) return `${headerCsv}\r\n`;
  const bodyCsv = Papa.unparse(bodyRows, { newline: '\r\n', quotes });
  return `${headerCsv}\r\n${bodyCsv}\r\n`;
}

export interface ImportRow {
  directoryCode: string;
  name: string;
  vendor?: boolean;
  hidden?: boolean;
  areaCode?: string;
  phone?: string;
  entryCode?: string;
  securityLevel?: number;
  floor?: number;
  elevatorRef?: number;
  cards?: string[];
  note?: string;
}

/**
 * Parses RFC 4180 CSV text (supporting multiline quoted notes via `papaparse`, in either simple
 * `directoryCode,name,phone,entryCode,securityLevel,cards,note` or DoorKing export format) into import rows.
 */
export function parseImportCsv(text: string): ImportRow[] {
  const parsedCsv = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const rows = (parsedCsv.data || []).map((row) =>
    row.map((cell) => unsanitizeCsvCell(String(cell ?? '')).trim()),
  );
  const headerRow = rows[0];
  if (rows.length < 2 || !headerRow) return [];
  const headers = headerRow.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...names: string[]) => {
    for (const candidate of names) {
      const idx = headers.indexOf(candidate);
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const codeCol = col('directorycode', 'dir', 'code');
  const nameCol = col('name', 'resident');
  const hiddenCol = col('h', 'hidden');
  const areaCodeCol = col('areacode', 'aac');
  const phoneCol = col('phone', 'phonenumber');
  const entryCol = col('entrycode', 'ent');
  const securityCol = col('securitylevel', 'security', 'sl');
  const floorCol = col('fl', 'floor');
  const elevatorCol = col('er', 'elevatorref', 'elevator');
  const vendorCol = col('vendor');
  const noteCol = col('residentnotes', 'note', 'notes');
  const cardCols = headers
    .map((h, idx) => (/^(cards?|device\d*)$/.test(h) ? idx : -1))
    .filter((idx) => idx >= 0);

  const out: ImportRow[] = [];
  for (const cells of rows.slice(1)) {
    const directoryCode = codeCol >= 0 ? cells[codeCol] || '' : '';
    const name = nameCol >= 0 ? cells[nameCol] || '' : '';
    if (!directoryCode && !name) continue;
    const rawPhone = (phoneCol >= 0 ? cells[phoneCol] || '' : '').replace(/\D/g, '');
    const rawArea = (areaCodeCol >= 0 ? cells[areaCodeCol] || '' : '').replace(/\D/g, '');
    const parsed = !rawArea ? parseNanpPhone(rawPhone, { keepLeadingOne: true }) : null;
    const areaCode = rawArea || parsed?.areaCode || '';
    const phone = parsed ? parsed.phone : rawPhone;
    const cards = cardCols.flatMap((idx) =>
      (cells[idx] || '')
        .split(/[\s,;]+/)
        .map((c) => c.trim())
        .filter(Boolean),
    );
    const secText = securityCol >= 0 ? cells[securityCol] || '' : '';
    const floorText = floorCol >= 0 ? cells[floorCol] || '' : '';
    const elevText = elevatorCol >= 0 ? cells[elevatorCol] || '' : '';
    const vendor = vendorCol >= 0 ? parseCsvFlag(cells[vendorCol] || '') : undefined;
    const hidden = hiddenCol >= 0 ? parseCsvFlag(cells[hiddenCol] || '') : undefined;
    out.push({
      directoryCode,
      name,
      ...(vendor !== undefined && { vendor }),
      ...(hidden !== undefined && { hidden }),
      ...(areaCode && { areaCode }),
      ...(phone && { phone }),
      ...(entryCol >= 0 && cells[entryCol] && { entryCode: cells[entryCol] }),
      ...(secText !== '' && !Number.isNaN(Number(secText)) && { securityLevel: Number(secText) }),
      ...(floorText !== '' && !Number.isNaN(Number(floorText)) && { floor: Number(floorText) }),
      ...(elevText !== '' && !Number.isNaN(Number(elevText)) && { elevatorRef: Number(elevText) }),
      ...(cards.length > 0 && { cards }),
      ...(noteCol >= 0 && cells[noteCol] && { note: cells[noteCol] }),
    });
  }
  return out;
}
