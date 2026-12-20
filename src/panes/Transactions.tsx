import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import StopIcon from '@mui/icons-material/Stop';
import { MobileFilterChip, MobileSearchBar } from './MobilePrimitives.tsx';
import { alpha } from '@mui/material/styles';
import { errorText } from '../api.ts';
import { Choice } from './fields.tsx';
import type { ResidentRow, SystemFamily, TransactionRow } from '../types.ts';
import { cell, downloadCsv, fieldOf, fmtTime, hidePortalHoldNoise, residentFinder, txTone } from '../format.ts';
export { hidePortalHoldNoise };
import { nextSort, SortHead, sortRows, useShownRows, type Column, type Sort } from '../table.tsx';
import { useBackLayer } from '../back.ts';
import { usePhone } from '../phone.ts';
import { SnapCell } from '../camera/SnapViews.tsx';
import type { Snaps } from '../camera/snapshots.ts';

export const TX_COLUMNS: Column[] = [['Date', 'date'], ['Time', 'time'], ['Event Type', 'eventType'], ['Number', 'number'],
  ['Name', 'name'], ['Access', 'access'], ['Relay', 'relay'], ['APB', 'apb'], ['Directory Code', 'directoryCode']];

const txValue = (col: string) => (col === 'time'
  ? (transaction: TransactionRow) => { const date = new Date(transaction.ts); return date.getHours() * 60 + date.getMinutes(); }
  : (transaction: TransactionRow) => fieldOf(transaction, col));

type ToneKey = 'red' | 'amber' | 'green';
type TonePalette = { error: { main: string }; warning: { main: string }; success: { main: string }; action: { hover: string } };
const TONE_PALETTE_KEY: Record<ToneKey, 'error' | 'warning' | 'success'> = { red: 'error', amber: 'warning', green: 'success' };

const tableToneBg = (tone: ToneKey | null) =>
  (tone ? (theme: { palette: TonePalette }) => alpha(theme.palette[TONE_PALETTE_KEY[tone]].main, 0.12) : undefined);

export interface TransactionCardProps {
  transaction: TransactionRow;
  person?: ResidentRow | null;
  relayLabels?: Partial<Record<string, string>>;
  snaps: Snaps;
  compact?: boolean;
  hideApb?: boolean;
  onOpenResident?: (resident: ResidentRow) => void;
  onOpenSnap: (transaction: TransactionRow) => void;
}

/**
 * Formats the combined event + access pill matching the native Android `TransactionsTab`:
 * e.g. `"Entry Code · Admit"`, `"Portal Open · Admit"`, `"Cards · Deny"`.
 */
function combinedEventAccessLabel(transaction: TransactionRow): string {
  const event = transaction.source === 'portal'
    ? 'Portal Open'
    : (transaction.eventType || 'Event');
  return [event, transaction.access].filter(Boolean).join(' · ');
}

function formatRelayPill(relay: string, relayLabels: Partial<Record<string, string>>): string {
  const resolved = relayLabels[relay] || relay.trim().replace(/^relay\s+/i, '').trim();
  const formatted = resolved ? resolved[0].toUpperCase() + resolved.slice(1) : relay;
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
  transaction, person = null, relayLabels = {}, snaps, compact = false, hideApb = false, onOpenResident, onOpenSnap,
}: TransactionCardProps) {
  const tone = txTone(transaction);
  const accessColor = tone === 'green' ? 'success' : tone === 'red' ? 'error' : tone === 'amber' ? 'warning' : 'default';
  const displayName = transaction.name || transaction.eventType || 'Gate Event';
  const headline = transaction.directoryCode
    ? `${displayName} · #${transaction.directoryCode}`
    : !transaction.name && transaction.number
      ? `${displayName} · #${transaction.number}`
      : displayName;
  const dateTimeLabel = [transaction.date, transaction.time].filter(Boolean).join(' ');
  const combined = combinedEventAccessLabel(transaction);

  return (
    <Paper
      elevation={0}
      sx={{
        p: compact ? 1.5 : 2,
        borderRadius: '12px',
        bgcolor: 'var(--md-surface-low)',
      }}
    >
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
          {!compact && (
            <Typography sx={{ fontSize: '0.875rem', lineHeight: 1.4, fontWeight: 600 }}>
              {person && transaction.name && transaction.directoryCode && onOpenResident ? (
                <Link
                  component="button"
                  type="button"
                  onClick={() => onOpenResident(person)}
                  underline="hover"
                  color="inherit"
                  sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                >
                  {headline}
                </Link>
              ) : headline}
            </Typography>
          )}
          <Stack direction="row" sx={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            {combined && (
              <Chip size="small" color={accessColor} label={combined} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
            )}
            {dateTimeLabel && (
              <Chip size="small" label={dateTimeLabel} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
            )}
            {transaction.relay && (
              <Chip size="small" color="primary" label={formatRelayPill(transaction.relay, relayLabels)} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
            )}
            {!hideApb && transaction.apb && (
              <Chip size="small" label={`APB · ${transaction.apb}`} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
            )}
            {transaction.emailSent && (
              <Chip size="small" color="info" label="Email Sent" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
            )}
          </Stack>
        </Stack>
        {snaps.settings && transaction.camera && (
          <Box sx={{ flexShrink: 0, ml: 'auto', display: 'flex', alignItems: 'center' }}>
            <SnapCell transaction={transaction} snaps={snaps} onOpen={onOpenSnap} />
          </Box>
        )}
      </Stack>
    </Paper>
  );
}

interface TransactionsProps {
  tx: { updated: string; rows: TransactionRow[]; next?: number | null } | null;
  apbEnabled?: boolean;
  systemFamily?: SystemFamily;
  relayLabels?: Partial<Record<string, string>>;
  exportDialogOpen?: boolean;
  onExportDialogChange?: (open: boolean) => void;
  onLoadOlder: () => Promise<void>;
  residents: ResidentRow[];
  onOpenResident: (resident: ResidentRow) => void;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
}

const txSearchText = (transaction: TransactionRow, relayLabels: Partial<Record<string, string>>): string => [
  transaction.date,
  transaction.time,
  transaction.source === 'portal' ? 'Portal Open' : transaction.eventType,
  transaction.number || '',
  transaction.name,
  transaction.access,
  transaction.relay,
  transaction.relay ? (relayLabels[transaction.relay] || '') : '',
  transaction.apb,
  transaction.directoryCode,
].join(' ').toLowerCase();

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
  const virtualizer = useWindowVirtualizer({ count, estimateSize: () => estimateSize, overscan: 15, scrollMargin });
  const items = count ? virtualizer.getVirtualItems() : [];
  const topPad = items.length > 0 ? Math.max(0, items[0].start - scrollMargin) : 0;
  const bottomPad = items.length > 0 ? Math.max(0, virtualizer.getTotalSize() - (items[items.length - 1].end - scrollMargin)) : 0;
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
  transaction, index, cols, person, snaps, onOpenResident, onOpenSnap, rowRef,
}: TransactionRowViewProps) {
  const tone = txTone(transaction);
  const residentLink = (label: string, resident: ResidentRow) => (
    <Link
      component="button"
      type="button"
      title={`Open ${resident.name || `directory code ${resident.directoryCode}`} (code ${resident.directoryCode})`}
      onClick={() => onOpenResident(resident)}
      sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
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
      sx={{ bgcolor: tableToneBg(tone) }}
    >
      {cols.map(([, key]) => (
        <TableCell key={key} data-col={key}>
          {key === 'snap' ? <SnapCell transaction={transaction} snaps={snaps} onOpen={onOpenSnap} />
            : key === 'eventType' ? (
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                {transaction.source === 'portal'
                  ? <Chip color="primary" size="small" label="Portal Open" />
                  : <span>{cell(fieldOf(transaction, key))}</span>}
                {transaction.emailSent && <Chip size="small" color="info" label="Email Sent" />}
              </Stack>
            )
            : person && key === 'name' && transaction.name && transaction.directoryCode ? residentLink(transaction.name, person)
            : person && key === 'number' && transaction.number ? residentLink(transaction.number, person)
              : cell(fieldOf(transaction, key))}
        </TableCell>
      ))}
    </TableRow>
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
export function Transactions({ tx, apbEnabled = false, systemFamily, relayLabels = {}, exportDialogOpen = false, onExportDialogChange, onLoadOlder, residents, onOpenResident, snaps, onOpenSnap }: TransactionsProps) {
  const showApb = apbEnabled && systemFamily !== 'series1812';
  const baseCols: Column[] = showApb ? TX_COLUMNS : TX_COLUMNS.filter(([, key]) => key !== 'apb');
  const cols: Column[] = snaps.settings ? [...baseCols, ['Camera', 'snap']] : baseCols;
  const progress = snaps.run && snaps.running ? snaps.run.progress : undefined;
  const phone = usePhone();
  const [days, setDays] = useState('7');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<Sort | null>(null);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [olderLoaded, setOlderLoaded] = useState(0);

  useBackLayer(phone && exportDialogOpen, () => onExportDialogChange?.(false));

  const who = useMemo(() => residentFinder(residents), [residents]);
  const baseRows = useMemo(() => hidePortalHoldNoise(tx ? tx.rows : []), [tx]);
  const pastDateWindow = useMemo(() => {
    const count = Number(days);
    if (!count || !baseRows.length) return false;
    const since = baseRows[0].ts - count * 86400000;
    const oldest = baseRows.reduce((min, row) => Math.min(min, row.ts), baseRows[0].ts);
    return oldest <= since;
  }, [baseRows, days]);
  const rows = useMemo(() => {
    let out = baseRows;
    const count = Number(days);
    if (count && out.length) {
      const since = out[0].ts - count * 86400000;
      out = out.filter((transaction) => transaction.ts >= since);
    }
    const query = filter.trim().toLowerCase();
    if (query) out = out.filter((transaction) => txSearchText(transaction, relayLabels).includes(query));
    return sortRows(out, sort, txValue);
  }, [baseRows, days, filter, sort, relayLabels]);

  const PHONE_TX_STEP = 25;
  const { limit, showMore } = useShownRows(phone ? rows.length : 0, `${filter}|${days}`, phone ? PHONE_TX_STEP : undefined);
  useEffect(() => { if (olderLoaded && phone) showMore(); }, [olderLoaded, phone, showMore]);
  const loadOlder = async () => {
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
  };
  const csv = () => downloadCsv('transactions.csv', baseCols.map((column) => column[0]),
    rows.map((transaction) => baseCols.map(([, key]) => cell(fieldOf(transaction, key)))));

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

  const renderEntry = (transaction: TransactionRow, index: number, rowRef?: (element: HTMLTableRowElement | null) => void) => {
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
    <Stack spacing={1.25}>
      {phone && (
        <Dialog open={exportDialogOpen} onClose={() => onExportDialogChange?.(false)}>
          <DialogTitle>Export or download</DialogTitle>
          <DialogContent>
            <Stack spacing={1.25} sx={{ pt: 0.5 }}>
              <Button
                variant="contained"
                fullWidth
                disabled={!rows.length}
                onClick={() => { onExportDialogChange?.(false); csv(); }}
              >
                Export Activity CSV
              </Button>
              {snaps.settings && (
                <Button
                  variant="contained"
                  fullWidth
                  disabled={snaps.running}
                  onClick={() => { onExportDialogChange?.(false); snaps.runAll(); }}
                >
                  {snaps.running
                    ? 'Camera download already running'
                    : snaps.video
                      ? 'Download Camera Videos'
                      : 'Download Camera Snapshots'}
                </Button>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => onExportDialogChange?.(false)}>Close</Button>
          </DialogActions>
        </Dialog>
      )}
      {!phone && <Typography variant="h5">Activity</Typography>}
      {phone ? (
        <Stack spacing={1}>
          <MobileSearchBar
            value={filter}
            onChange={setFilter}
            placeholder="Search activity"
          />
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Stack direction="row" sx={{ gap: '6px', alignItems: 'center' }}>
              {([['1', '24h'], ['7', '7d'], ['30', '30d'], ['0', 'All']] as const).map(([val, label]) => (
                <MobileFilterChip
                  key={val}
                  label={label}
                  selected={days === val}
                  showCheck
                  onClick={() => setDays(val)}
                />
              ))}
            </Stack>
            <Chip
              size="small"
              label={`${rows.length} shown`}
              sx={{
                height: 26,
                fontSize: '0.75rem',
                fontWeight: 500,
                bgcolor: 'var(--md-surface-highest)',
                color: 'text.secondary',
              }}
            />
          </Stack>
          {snaps.settings && snaps.running && (
            <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-high)' }}>
              <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    {snaps.run?.stopping
                      ? `Stopping camera ${snaps.video ? 'videos' : 'snapshots'}…`
                      : progress && progress.frames > 0
                        ? `Downloading camera ${snaps.video ? 'videos' : 'snapshots'} (${progress.framesDone}/${progress.frames})…`
                        : `Downloading camera ${snaps.video ? 'videos' : 'snapshots'}…`}
                  </Typography>
                  <LinearProgress
                    variant={progress && progress.frames ? 'determinate' : 'indeterminate'}
                    value={progress && progress.frames ? (progress.framesDone / progress.frames) * 100 : undefined}
                    sx={{ borderRadius: 1 }}
                  />
                </Stack>
                <Button
                  size="small"
                  variant="contained"
                  color="error"
                  startIcon={<StopIcon />}
                  disabled={Boolean(snaps.run?.stopping)}
                  onClick={snaps.stop}
                  sx={{ boxShadow: 'none' }}
                >
                  Stop
                </Button>
              </Stack>
            </Paper>
          )}
        </Stack>
      ) : (
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Choice
            value={days}
            onChange={setDays}
            ariaLabel="Time range"
            options={[['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['0', 'All']]}
          />
          <TextField
            size="small"
            type="search"
            placeholder="Filter rows"
            slotProps={{ htmlInput: { 'aria-label': 'Filter rows' } }}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <Button variant="outlined" onClick={csv} disabled={!rows.length}>Export Activity CSV</Button>
          {snaps.settings && (
            <Button variant="outlined" disabled={snaps.running} onClick={snaps.runAll}>
              {snaps.video ? 'Get camera videos' : 'Get camera snapshots'}
            </Button>
          )}
          {snaps.settings && snaps.running && (
            <Button variant="outlined" color="inherit" disabled={Boolean(snaps.run?.stopping)} onClick={snaps.stop}>
              {snaps.video ? 'Stop videos' : 'Stop snapshots'}
            </Button>
          )}
          {snaps.settings && snaps.running && (
            <LinearProgress
              variant={progress && progress.frames ? 'determinate' : 'indeterminate'}
              value={progress && progress.frames ? (progress.framesDone / progress.frames) * 100 : undefined}
              sx={{ width: 120 }}
            />
          )}
          <Typography variant="body2" color="text.secondary">
            {!tx ? 'No transactions yet. Pull transactions from the gate.'
              : `${rows.length} transactions · downloaded ${fmtTime(tx.updated)}`}
          </Typography>
          {tx && tx.next != null && (
            <Button
              variant="outlined"
              color="inherit"
              onClick={loadOlder}
              disabled={olderLoading}
              title={pastDateWindow
                ? 'All transactions in this date range are loaded — click to switch to All dates and load older transactions'
                : `Only the newest ${tx.rows.length} transactions are loaded`}
            >
              {olderLoading ? 'Loading…' : pastDateWindow ? 'Load older (All dates)' : 'Load older transactions'}
            </Button>
          )}
        </Stack>
      )}
      {olderError && <Alert severity="error">{olderError}</Alert>}
      {!phone && snaps.settings && snaps.info && <Typography variant="body2" color="text.secondary">{snaps.info}</Typography>}
      {phone ? (
        <Stack spacing={1.25}>
          <Stack spacing={1.25}>
            {rows.slice(0, limit).map((transaction, index) => (
              <TransactionCard
                key={`${transaction.raw}-${index}`}
                transaction={transaction}
                person={who(transaction)}
                relayLabels={relayLabels}
                snaps={snaps}
                hideApb={systemFamily === 'series1812'}
                onOpenResident={onOpenResident}
                onOpenSnap={onOpenSnap}
              />
            ))}
          </Stack>
          {rows.length > limit ? (
            <Stack spacing={0.75} sx={{ alignItems: 'center', pt: 0.5 }}>
              <Typography variant="caption" color="text.secondary">
                Showing {limit} of {rows.length} transactions
              </Typography>
              <Button variant="outlined" fullWidth onClick={showMore}>
                Load more
              </Button>
            </Stack>
          ) : tx && tx.next != null ? (
            <Button variant="outlined" fullWidth disabled={olderLoading} onClick={loadOlder}>
              {olderLoading ? 'Loading…' : pastDateWindow ? 'Load older (All dates)' : 'Load more'}
            </Button>
          ) : null}
        </Stack>
      ) : (
        <div ref={containerRef}>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <SortHead
                cols={cols}
                sort={sort}
                onSort={(column) => { if (column !== 'snap') setSort(nextSort(sort, column, true)); }}
                title={(column) => (column === 'time' ? 'Click to sort. After sorting by Date, sorts the times within each date.' : 'Click to sort')}
              />
              <TableBody>
                {topPad > 0 && (
                  <tr aria-hidden="true" style={{ height: topPad }}>
                    <td colSpan={cols.length} style={{ padding: 0, border: 0, height: topPad }} />
                  </tr>
                )}
                {items.map((item) => renderEntry(rows[item.index], item.index, virtualizer.measureElement))}
                {bottomPad > 0 && (
                  <tr aria-hidden="true" style={{ height: bottomPad }}>
                    <td colSpan={cols.length} style={{ padding: 0, border: 0, height: bottomPad }} />
                  </tr>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      )}
    </Stack>
  );
}
