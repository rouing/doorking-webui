import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Button, Dialog, Progress, TextField } from 'material/react';
import { MobileSearchBar } from './MobilePrimitives.tsx';
import { errorText } from '../api.ts';
import { Choice } from './fields.tsx';
import type { ResidentRow, TransactionRow } from '../types.ts';
import {
  cell,
  downloadCsv,
  fieldOf,
  fmtTime,
  hidePortalHoldNoise,
  residentFinder,
  txTone,
} from '../format.ts';
export { hidePortalHoldNoise };
import { nextSort, SortHead, sortRows, useShownRows, type Column, type Sort } from '../table.tsx';
import { useBackLayer } from '../back.ts';
import { usePhone } from '../phone.ts';
import { SnapCell } from '../camera/SnapViews.tsx';
import type { Snaps } from '../camera/snapshots.ts';
import {
  Alert,
  DataTable,
  ICON_SVG,
  Inline,
  Link,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';

export const TX_COLUMNS: Column[] = [
  ['Date', 'date'],
  ['Time', 'time'],
  ['Event Type', 'eventType'],
  ['Number', 'number'],
  ['Name', 'name'],
  ['Access', 'access'],
  ['Relay', 'relay'],
  ['APB', 'apb'],
  ['Directory Code', 'directoryCode'],
];

const txValue = (col: string) =>
  col === 'time'
    ? (transaction: TransactionRow) => {
        const date = new Date(transaction.ts);
        return date.getHours() * 60 + date.getMinutes();
      }
    : (transaction: TransactionRow) => fieldOf(transaction, col);

type ToneKey = 'red' | 'amber' | 'green';
const TONE_BG: Record<ToneKey, string> = {
  red: 'color-mix(in srgb, var(--mtrl-sys-color-error) 12%, transparent)',
  amber: 'color-mix(in srgb, var(--mtrl-sys-color-warning) 12%, transparent)',
  green: 'color-mix(in srgb, var(--mtrl-sys-color-success) 12%, transparent)',
};

export interface TransactionCardProps {
  transaction: TransactionRow;
  person?: ResidentRow | null;
  relayLabels?: Partial<Record<string, string>>;
  snaps: Snaps;
  compact?: boolean;
  hideApb?: boolean;
  surfaceLevel?: 1 | 2;
  onOpenResident?: (resident: ResidentRow) => void;
  onOpenSnap: (transaction: TransactionRow) => void;
}

/**
 * Formats the combined event + access pill matching the native Android `TransactionsTab`:
 * e.g. `"Entry Code · Admit"`, `"Portal Open · Admit"`, `"Cards · Deny"`.
 */
function combinedEventAccessLabel(transaction: TransactionRow): string {
  const event = transaction.source === 'portal' ? 'Portal Open' : transaction.eventType || 'Event';
  return [event, transaction.access].filter(Boolean).join(' · ');
}

function formatRelayPill(relay: string, relayLabels: Partial<Record<string, string>>): string {
  const resolved =
    relayLabels[relay] ||
    relay
      .trim()
      .replace(/^relay\s+/i, '')
      .trim();
  const firstChar = resolved[0];
  const formatted = firstChar ? firstChar.toUpperCase() + resolved.slice(1) : relay;
  return `Relay · ${formatted}`;
}

/**
 * Borderless tonal transaction card mirroring Android `TransactionsTab` design & pill rules:
 * - Headline: `"Name · #DirCode"`
 * - Pill 1: Combined `Event · Access` (green Admit / red Deny / amber Hold / neutral)
 * - Pill 2: Neutral `Date Time`
 * - Pill 3: Primary `Relay · <Label>` (when present)
 * - Trailing: Camera thumbnail / Get video control pinned to the right.
 */
export function TransactionCard({
  transaction,
  person = null,
  relayLabels = {},
  snaps,
  compact = false,
  hideApb = false,
  surfaceLevel = 1,
  onOpenResident,
  onOpenSnap,
}: TransactionCardProps) {
  const tone = txTone(transaction);
  const accessTone: StatusChipTone =
    tone === 'green'
      ? 'success'
      : tone === 'red'
        ? 'error'
        : tone === 'amber'
          ? 'warning'
          : 'neutral';
  const displayName = transaction.name || transaction.eventType || 'Gate Event';
  const headline = transaction.directoryCode
    ? `${displayName} · #${transaction.directoryCode}`
    : !transaction.name && transaction.number
      ? `${displayName} · #${transaction.number}`
      : displayName;
  const dateTimeLabel = [transaction.date, transaction.time].filter(Boolean).join(' ');
  const combined = combinedEventAccessLabel(transaction);

  return (
    <Surface level={surfaceLevel} radius="md" pad={compact ? 12 : 16}>
      <Inline gap={12} align="center" justify="space-between">
        <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
          {!compact && (
            <Typography variant="bodyMedium" as="div" style={{ fontWeight: 600 }}>
              {person && transaction.name && transaction.directoryCode && onOpenResident ? (
                <Link
                  onClick={() => onOpenResident(person)}
                  style={{ color: 'inherit', verticalAlign: 'baseline', textAlign: 'left' }}
                >
                  {headline}
                </Link>
              ) : (
                headline
              )}
            </Typography>
          )}
          <Inline gap={6} align="center" wrap>
            {combined && <StatusChip size="sm" tone={accessTone} label={combined} />}
            {dateTimeLabel && <StatusChip size="sm" tone="neutral" label={dateTimeLabel} />}
            {transaction.relay && (
              <StatusChip
                size="sm"
                tone="primary"
                label={formatRelayPill(transaction.relay, relayLabels)}
              />
            )}
            {!hideApb && transaction.apb && (
              <StatusChip size="sm" tone="neutral" label={`APB · ${transaction.apb}`} />
            )}
            {transaction.emailSent && <StatusChip size="sm" tone="primary" label="Email Sent" />}
          </Inline>
        </Stack>
        {snaps.settings && transaction.camera && (
          <div style={{ flexShrink: 0, marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>
            <SnapCell transaction={transaction} snaps={snaps} onOpen={onOpenSnap} />
          </div>
        )}
      </Inline>
    </Surface>
  );
}

interface TransactionsProps {
  tx: { updated: string; rows: TransactionRow[]; next?: number | null } | null;
  apbEnabled?: boolean;
  supportsApb?: boolean;
  relayLabels?: Partial<Record<string, string>>;
  exportDialogOpen?: boolean;
  onExportDialogChange?: (open: boolean) => void;
  onLoadOlder: () => Promise<void>;
  residents: ResidentRow[];
  onOpenResident: (resident: ResidentRow) => void;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
}

const txSearchText = (
  transaction: TransactionRow,
  relayLabels: Partial<Record<string, string>>,
): string =>
  [
    transaction.date,
    transaction.time,
    transaction.source === 'portal' ? 'Portal Open' : transaction.eventType,
    transaction.number || '',
    transaction.name,
    transaction.access,
    transaction.relay,
    transaction.relay ? relayLabels[transaction.relay] || '' : '',
    transaction.apb,
    transaction.directoryCode,
  ]
    .join(' ')
    .toLowerCase();

/**
 * Window-level table virtualization for desktop transaction rows (`@tanstack/react-virtual`).
 * Measures the table container's document-relative offset (`getBoundingClientRect().top + scrollY`)
 * and re-measures when resize or banner layout dependencies change.
 *
 * @param count - Number of virtualized rows (`0` on phones).
 * @param estimateSize - Estimated row height in pixels.
 * @param measureKey - Serialized key of layout-affecting banners above the table.
 * @returns Container ref, virtualizer handle, visible items, and top/bottom spacer heights.
 */
function useTableVirtualizer(count: number, estimateSize: number, measureKey: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const hasRows = count > 0;
  useLayoutEffect(() => {
    if (!hasRows) return undefined;
    const measure = () => {
      const element = containerRef.current;
      if (element) setScrollMargin(element.getBoundingClientRect().top + window.scrollY);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [hasRows, measureKey]);
  const virtualizer = useWindowVirtualizer({
    count,
    estimateSize: () => estimateSize,
    overscan: 15,
    scrollMargin,
  });
  const items = count ? virtualizer.getVirtualItems() : [];
  const firstItem = items[0];
  const lastItem = items[items.length - 1];
  const topPad = firstItem ? Math.max(0, firstItem.start - scrollMargin) : 0;
  const bottomPad = lastItem
    ? Math.max(0, virtualizer.getTotalSize() - (lastItem.end - scrollMargin))
    : 0;
  return { containerRef, virtualizer, items, topPad, bottomPad };
}

interface TransactionRowViewProps {
  transaction: TransactionRow;
  index: number;
  cols: Column[];
  person: ResidentRow | null;
  snaps: Snaps;
  onOpenResident: (resident: ResidentRow) => void;
  onOpenSnap: (transaction: TransactionRow) => void;
  rowRef?: (element: HTMLTableRowElement | null) => void;
}

/**
 * Renders one desktop transaction table row.
 */
function TransactionRowView({
  transaction,
  index,
  cols,
  person,
  snaps,
  onOpenResident,
  onOpenSnap,
  rowRef,
}: TransactionRowViewProps) {
  const tone = txTone(transaction);
  const residentLink = (label: string, resident: ResidentRow) => (
    <Link
      title={`Open ${resident.name || `directory code ${resident.directoryCode}`} (code ${resident.directoryCode})`}
      onClick={() => onOpenResident(resident)}
      style={{ verticalAlign: 'baseline', textAlign: 'left' }}
    >
      {label}
    </Link>
  );
  return (
    <TableRow
      ref={rowRef}
      data-index={index}
      className="card-row"
      data-tone={tone || undefined}
      style={{ backgroundColor: tone ? TONE_BG[tone] : undefined }}
    >
      {cols.map(([label, key]) => (
        <TableCell key={key} label={label} data-col={key}>
          {key === 'snap' ? (
            <SnapCell transaction={transaction} snaps={snaps} onOpen={onOpenSnap} />
          ) : key === 'eventType' ? (
            <Inline gap={6} align="center" wrap>
              {transaction.source === 'portal' ? (
                <StatusChip tone="primary" size="sm" label="Portal Open" />
              ) : (
                <span>{cell(fieldOf(transaction, key))}</span>
              )}
              {transaction.emailSent && <StatusChip size="sm" tone="primary" label="Email Sent" />}
            </Inline>
          ) : person && key === 'name' && transaction.name && transaction.directoryCode ? (
            residentLink(transaction.name, person)
          ) : person && key === 'number' && transaction.number ? (
            residentLink(transaction.number, person)
          ) : (
            cell(fieldOf(transaction, key))
          )}
        </TableCell>
      ))}
    </TableRow>
  );
}

/**
 * Renders the camera snapshot/video download progress bar with static `ariaLabel` and state key.
 */
function CameraDownloadProgress({ percent }: { percent: number | null }) {
  if (percent !== null) {
    return (
      <Progress
        key={percent === 100 ? 'complete' : 'determinate'}
        variant="linear"
        value={percent}
        max={100}
        indeterminate={false}
        ariaLabel="Camera download progress"
        className={percent === 100 ? 'dk-tone-success' : undefined}
      />
    );
  }
  return (
    <Progress
      key="indeterminate"
      variant="linear"
      indeterminate
      ariaLabel="Camera download progress"
    />
  );
}

/**
 * The gate's transaction log (`rcv_out.bin`), newest first. Names and numbers link to the resident/vendor; with
 * camera settings saved, a Camera column shows each transaction's pictures (or videos). The newest transactions are
 * loaded first; Load older transactions adds the page before them (`onLoadOlder`). On desktop the table is virtualized
 * (`@tanstack/react-virtual`) so thousands of loaded rows scroll smoothly with a small DOM; phones page cards 100 at a time.
 *
 * @param props - Component props.
 * @param props.tx - Loaded gate transactions (`{ updated, rows, next }`), or `null` before a pull.
 * @param props.onLoadOlder - Callback to fetch the next older page of transactions.
 * @param props.residents - Resident/vendor rows used to link names and numbers.
 * @param props.onOpenResident - Callback to jump to a resident entry.
 * @param props.snaps - Gate snapshot state and actions hook.
 * @param props.onOpenSnap - Callback to open the snapshot viewer for a transaction.
 * @returns Rendered React element.
 */
export function Transactions({
  tx,
  apbEnabled = false,
  supportsApb = true,
  relayLabels = {},
  exportDialogOpen = false,
  onExportDialogChange,
  onLoadOlder,
  residents,
  onOpenResident,
  snaps,
  onOpenSnap,
}: TransactionsProps) {
  const showApb = apbEnabled && supportsApb;
  const baseCols: Column[] = showApb ? TX_COLUMNS : TX_COLUMNS.filter(([, key]) => key !== 'apb');
  const cols: Column[] = snaps.settings ? [...baseCols, ['Camera', 'snap']] : baseCols;
  const progress = snaps.run && snaps.running ? snaps.run.progress : undefined;
  const progressPercent =
    progress && progress.frames > 0
      ? Math.min(100, Math.round((progress.framesDone / progress.frames) * 100))
      : null;
  const phone = usePhone();
  const [days, setDays] = useState('7');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<Sort | null>(null);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [olderLoaded, setOlderLoaded] = useState(0);

  useBackLayer(phone && exportDialogOpen, () => onExportDialogChange?.(false));

  const effectiveDays = phone ? '0' : days;
  const who = useMemo(() => residentFinder(residents), [residents]);
  const baseRows = useMemo(() => hidePortalHoldNoise(tx ? tx.rows : []), [tx]);
  const pastDateWindow = useMemo(() => {
    const count = Number(effectiveDays);
    const newest = baseRows[0];
    if (!count || !newest) return false;
    const since = newest.ts - count * 86400000;
    const oldest = baseRows.reduce((min, row) => Math.min(min, row.ts), newest.ts);
    return oldest <= since;
  }, [baseRows, effectiveDays]);
  const rows = useMemo(() => {
    let out = baseRows;
    const count = Number(effectiveDays);
    const first = out[0];
    if (count && first) {
      const since = first.ts - count * 86400000;
      out = out.filter((transaction) => transaction.ts >= since);
    }
    const query = filter.trim().toLowerCase();
    if (query)
      out = out.filter((transaction) => txSearchText(transaction, relayLabels).includes(query));
    return sortRows(out, sort, txValue);
  }, [baseRows, effectiveDays, filter, sort, relayLabels]);

  const PHONE_TX_STEP = 25;
  const { limit, showMore } = useShownRows(
    phone ? rows.length : 0,
    `${filter}|${effectiveDays}`,
    phone ? PHONE_TX_STEP : undefined,
  );
  useEffect(() => {
    if (olderLoaded && phone) showMore();
  }, [olderLoaded, phone, showMore]);
  const loadOlder = useCallback(async () => {
    setOlderLoading(true);
    setOlderError('');
    try {
      await onLoadOlder();
      if (pastDateWindow) setDays('0');
      setOlderLoaded((count) => count + 1);
    } catch (err) {
      setOlderError(`Not loaded: ${errorText(err)}`);
    } finally {
      setOlderLoading(false);
    }
  }, [onLoadOlder, pastDateWindow]);

  const bottomSentinelRef = useRef<HTMLDivElement | null>(null);
  const canAutoLoadMore =
    phone &&
    (rows.length > limit ||
      (Boolean(tx && tx.next !== null && tx.next !== undefined) && !olderLoading && !olderError));
  useEffect(() => {
    if (!canAutoLoadMore) return;
    const node = bottomSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (rows.length > limit) {
          showMore();
          return;
        }
        if (tx && tx.next !== null && tx.next !== undefined && !olderLoading && !olderError) {
          void loadOlder();
        }
      },
      { rootMargin: '200px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canAutoLoadMore, rows.length, limit, showMore, tx, olderLoading, olderError, loadOlder]);
  const csv = () =>
    downloadCsv(
      'transactions.csv',
      baseCols.map((column) => column[0]),
      rows.map((transaction) => baseCols.map(([, key]) => cell(fieldOf(transaction, key)))),
    );

  const measureKey = [
    Boolean(snaps.settings),
    Boolean(snaps.info),
    Boolean(snaps.running),
    Boolean(progress),
    olderLoading,
    Boolean(olderError),
  ].join('|');

  const { containerRef, virtualizer, items, topPad, bottomPad } = useTableVirtualizer(
    phone ? 0 : rows.length,
    snaps.settings ? 58 : 36,
    measureKey,
  );

  const renderEntry = (
    transaction: TransactionRow,
    index: number,
    rowRef?: (element: HTMLTableRowElement | null) => void,
  ) => {
    const id = `${transaction.raw}-${index}`;
    return (
      <TransactionRowView
        key={id}
        transaction={transaction}
        index={index}
        cols={cols}
        person={who(transaction)}
        snaps={snaps}
        onOpenResident={onOpenResident}
        onOpenSnap={onOpenSnap}
        rowRef={rowRef}
      />
    );
  };

  return (
    <Stack gap={10}>
      {phone && (
        <OverlayHost open={exportDialogOpen}>
          <Dialog
            open
            headline="Export or download"
            size="medium"
            onClose={() => onExportDialogChange?.(false)}
            actions={
              <Button variant="text" onClick={() => onExportDialogChange?.(false)}>
                Close
              </Button>
            }
          >
            <Stack gap={10} style={{ paddingTop: 4 }}>
              <Button
                variant="filled"
                className="dk-btn-full"
                disabled={!rows.length}
                onClick={() => {
                  onExportDialogChange?.(false);
                  csv();
                }}
              >
                Export Activity CSV
              </Button>
              {snaps.settings && (
                <Button
                  variant="filled"
                  className="dk-btn-full"
                  disabled={snaps.running}
                  onClick={() => {
                    onExportDialogChange?.(false);
                    void snaps.runAll();
                  }}
                >
                  {snaps.running
                    ? 'Camera download already running'
                    : snaps.video
                      ? 'Download Camera Videos'
                      : 'Download Camera Snapshots'}
                </Button>
              )}
            </Stack>
          </Dialog>
        </OverlayHost>
      )}
      {!phone && (
        <Typography variant="headlineSmall" as="h2">
          Activity
        </Typography>
      )}
      {phone ? (
        <Stack gap={8}>
          <MobileSearchBar value={filter} onChange={setFilter} placeholder="Search activity" />
          {snaps.settings && snaps.running && (
            <Surface level={2} radius="md" pad={16}>
              <Inline gap={10} align="center">
                <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="titleSmall" as="div" style={{ fontWeight: 600 }}>
                    {snaps.run?.stopping
                      ? `Stopping camera ${snaps.video ? 'videos' : 'snapshots'}…`
                      : progress && progress.frames > 0
                        ? `Downloading camera ${snaps.video ? 'videos' : 'snapshots'} (${progress.framesDone}/${progress.frames})…`
                        : `Downloading camera ${snaps.video ? 'videos' : 'snapshots'}…`}
                  </Typography>
                  <CameraDownloadProgress percent={progressPercent} />
                </Stack>
                <Button
                  size="s"
                  variant="filled"
                  className="dk-tone-error"
                  icon={ICON_SVG.stop}
                  disabled={Boolean(snaps.run?.stopping)}
                  onClick={snaps.stop}
                >
                  Stop
                </Button>
              </Inline>
            </Surface>
          )}
        </Stack>
      ) : (
        <Inline gap={12} align="center" wrap>
          <Choice
            value={days}
            onChange={setDays}
            ariaLabel="Time range"
            options={[
              ['1', 'Last 24 hours'],
              ['7', 'Last 7 days'],
              ['30', 'Last 30 days'],
              ['0', 'All'],
            ]}
          />
          <TextField
            density="compact"
            type="search"
            placeholder="Filter rows"
            ariaLabel="Filter rows"
            value={filter}
            onInput={(event) => setFilter(event.detail.value)}
          />
          <Button variant="tonal" size="s" onClick={csv} disabled={!rows.length}>
            Export Activity CSV
          </Button>
          {snaps.settings && (
            <Button variant="tonal" size="s" disabled={snaps.running} onClick={snaps.runAll}>
              {snaps.video ? 'Get camera videos' : 'Get camera snapshots'}
            </Button>
          )}
          {snaps.settings && snaps.running && (
            <Button
              variant="tonal"
              size="s"
              disabled={Boolean(snaps.run?.stopping)}
              onClick={snaps.stop}
            >
              {snaps.video ? 'Stop videos' : 'Stop snapshots'}
            </Button>
          )}
          {snaps.settings && snaps.running && (
            <div style={{ width: 120 }}>
              <CameraDownloadProgress percent={progressPercent} />
            </div>
          )}
          <Typography variant="bodyMedium" tone="muted">
            {!tx
              ? 'No transactions yet. Pull transactions from the gate.'
              : `${rows.length} transactions · downloaded ${fmtTime(tx.updated)}`}
          </Typography>
          {tx && tx.next !== null && tx.next !== undefined && (
            <Button
              variant="tonal"
              size="s"
              onClick={loadOlder}
              disabled={olderLoading}
              title={
                pastDateWindow
                  ? 'All transactions in this date range are loaded — click to switch to All dates and load older transactions'
                  : `Only the newest ${tx.rows.length} transactions are loaded`
              }
            >
              {olderLoading
                ? 'Loading…'
                : pastDateWindow
                  ? 'Load older (All dates)'
                  : 'Load older transactions'}
            </Button>
          )}
        </Inline>
      )}
      {olderError && <Alert severity="error">{olderError}</Alert>}
      {!phone && snaps.settings && snaps.info && (
        <Typography variant="bodyMedium" tone="muted">
          {snaps.info}
        </Typography>
      )}
      {phone ? (
        <Stack gap={10}>
          <Stack gap={10}>
            {rows.slice(0, limit).map((transaction, index) => (
              <TransactionCard
                key={`${transaction.raw}-${index}`}
                transaction={transaction}
                person={who(transaction)}
                relayLabels={relayLabels}
                snaps={snaps}
                hideApb={!supportsApb}
                surfaceLevel={1}
                onOpenResident={onOpenResident}
                onOpenSnap={onOpenSnap}
              />
            ))}
          </Stack>
          <div ref={bottomSentinelRef} aria-hidden="true" style={{ height: 1 }} />
          {rows.length > limit ? (
            <Stack gap={6} align="center" style={{ paddingTop: 4 }}>
              <Typography variant="bodySmall" tone="muted">
                Showing {limit} of {rows.length} transactions
              </Typography>
              <Button variant="tonal" className="dk-btn-full" onClick={showMore}>
                Show more
              </Button>
            </Stack>
          ) : tx && tx.next !== null && tx.next !== undefined ? (
            <Button
              variant="tonal"
              className="dk-btn-full"
              disabled={olderLoading}
              onClick={() => {
                void loadOlder();
              }}
            >
              {olderLoading ? 'Loading…' : 'Show more'}
            </Button>
          ) : null}
        </Stack>
      ) : (
        <div ref={containerRef}>
          <TableContainer>
            <DataTable>
              <SortHead
                cols={cols}
                sort={sort}
                onSort={(column) => {
                  if (column !== 'snap') setSort(nextSort(sort, column, true));
                }}
                title={(column) =>
                  column === 'time'
                    ? 'Click to sort. After sorting by Date, sorts the times within each date.'
                    : 'Click to sort'
                }
              />
              <TableBody>
                {topPad > 0 && (
                  <tr aria-hidden="true" style={{ height: topPad }}>
                    <td colSpan={cols.length} style={{ padding: 0, border: 0, height: topPad }} />
                  </tr>
                )}
                {items.map((item) => {
                  const row = rows[item.index];
                  return row ? renderEntry(row, item.index, virtualizer.measureElement) : null;
                })}
                {bottomPad > 0 && (
                  <tr aria-hidden="true" style={{ height: bottomPad }}>
                    <td
                      colSpan={cols.length}
                      style={{ padding: 0, border: 0, height: bottomPad }}
                    />
                  </tr>
                )}
              </TableBody>
            </DataTable>
          </TableContainer>
        </div>
      )}
    </Stack>
  );
}
