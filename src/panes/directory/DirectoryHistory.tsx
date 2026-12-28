import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Button, Dialog } from 'material/react';
import type { EntryChange, ResidentRow, TransactionRow } from '../../types.ts';
import { cell, eventTypeLabel, fieldOf, fmtTime, txTone } from '../../format.ts';
import { SnapCell } from '../../camera/SnapViews.tsx';
import type { Snaps } from '../../camera/snapshots.ts';
import { hidePortalHoldNoise, TransactionCard } from '../Transactions.tsx';
import { ACTIONS } from '../History.tsx';
import { errorText, useGateCapabilities, type GateApi } from '../../api.ts';
import { useBackLayer } from '../../back.ts';
import {
  Alert,
  DataTable,
  Icon,
  Inline,
  InteractiveRow,
  Link,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '../../ui/index.ts';

interface LastEditProps {
  resident: ResidentRow;
  gapi: GateApi;
  version: string;
}

const DIALOG_WIDE_STYLE = { '--dk-dialog-max-width': '760px' } as CSSProperties;

/**
 * "Last edited by <user>, <time>" for a directory code, from History; clicking it lists every recorded change (what,
 * when, who). Nothing is shown when History has none. version: reloads after the working copy changes.
 *
 * @param props - Component props.
 * @param props.resident - Resident/vendor row.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.version - Reloads after the working copy changes.
 * @returns Rendered React element.
 */
export function LastEdit({ resident, gapi, version }: LastEditProps) {
  const [changes, setChanges] = useState<EntryChange[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useBackLayer(open, () => setOpen(false));
  useEffect(() => {
    let live = true;
    gapi<{ changes: EntryChange[] }>(
      'GET',
      `/residents/${encodeURIComponent(resident.directoryCode)}/history`,
    ).then(
      (reply) => {
        if (live) {
          setChanges(reply.changes);
          setError('');
        }
      },
      (err) => {
        if (live) setError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [gapi, resident.directoryCode, version]);
  if (error)
    return (
      <Alert severity="error" style={{ paddingBlock: 4 }}>
        Change history unavailable: {error}
      </Alert>
    );
  const last = changes?.[0];
  if (!last) return null;
  return (
    <>
      <Link
        title="See every recorded change to this entry"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        style={{
          fontSize: 'var(--mtrl-sys-typescale-body-medium-font-size)',
          verticalAlign: 'baseline',
          textAlign: 'left',
        }}
      >
        Last edited by {last.user} · {fmtTime(last.time)}
        {changes.length > 1 ? ` (${changes.length} changes)` : ''}
      </Link>
      <OverlayHost open={open}>
        <Dialog
          open
          size="medium"
          className="dk-dialog-wide"
          style={DIALOG_WIDE_STYLE}
          headline={`Changes to directory code ${resident.directoryCode}${resident.name ? ` (${resident.name})` : ''}`}
          onClose={() => setOpen(false)}
          actions={
            <Button variant="text" onClick={() => setOpen(false)}>
              Close
            </Button>
          }
        >
          <Stack gap={16} onClick={(event) => event.stopPropagation()}>
            {changes.map((change) => (
              <Surface key={change.id} level={4} radius="md" pad={16}>
                <Stack gap={8}>
                  <Inline gap={8} align="center" wrap>
                    <Typography variant="bodyMedium" as="span" style={{ fontWeight: 500 }}>
                      {fmtTime(change.time)}
                    </Typography>
                    <Typography variant="bodyMedium" as="span">
                      by {change.user}
                    </Typography>
                    <StatusChip size="sm" label={ACTIONS[change.action] || change.action} />
                    {change.change !== 'changed' && (
                      <StatusChip
                        size="sm"
                        tone={change.change === 'added' ? 'success' : 'error'}
                        label={change.change}
                      />
                    )}
                    {change.revertedBy && (
                      <StatusChip
                        size="sm"
                        tone="warning"
                        label="Reverted"
                        title={`${change.revertedBy.user}, ${fmtTime(change.revertedBy.time)}`}
                      />
                    )}
                  </Inline>
                  <Typography variant="bodySmall" tone="muted">
                    {change.summary}
                  </Typography>
                  {change.fields.length > 0 && (
                    <DataTable>
                      <TableHead style={{ backgroundColor: 'transparent' }}>
                        <TableRow>
                          {['What', 'Before', 'After'].map((header) => (
                            <TableCell header key={header}>
                              {header}
                            </TableCell>
                          ))}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {change.fields.map((field, i) => (
                          <TableRow key={i}>
                            <TableCell label="What">{field.field}</TableCell>
                            <TableCell label="Before">
                              <Typography variant="bodyMedium" tone="muted" as="span">
                                {field.from || '—'}
                              </Typography>
                            </TableCell>
                            <TableCell label="After">{field.to || '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </DataTable>
                  )}
                </Stack>
              </Surface>
            ))}
          </Stack>
        </Dialog>
      </OverlayHost>
    </>
  );
}

interface RecentTransactionsProps {
  resident: ResidentRow;
  tx: TransactionRow[] | null;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
}

const RECENT_TX_COLS: [string, string][] = [
  ['Date', 'date'],
  ['Time', 'time'],
  ['Event Type', 'eventType'],
  ['Number', 'number'],
  ['Access', 'access'],
  ['Relay', 'relay'],
];

const RECENT_TONE_VAR = {
  red: 'var(--mtrl-sys-color-error)',
  amber: 'var(--mtrl-sys-color-warning)',
  green: 'var(--mtrl-sys-color-success)',
} as const;

const normalizeDirCode = (code: string) => code.trim().replace(/^0+/, '') || code.trim();

function recentTransactionsForResident(
  tx: TransactionRow[] | null,
  directoryCode: string,
): TransactionRow[] {
  if (!tx) return [];
  const target = normalizeDirCode(directoryCode);
  const matching = tx.filter(
    (t) => t.directoryCode && normalizeDirCode(t.directoryCode) === target,
  );
  return hidePortalHoldNoise(matching).slice(0, 5);
}

/**
 * Classic compact desktop table of the last 5 transactions for a resident/vendor (matched on directory code).
 * Used strictly in the desktop Residents/Vendors expanded row; mobile uses `MobileRecentTransactions`.
 */
export function RecentTransactions({ resident, tx, snaps, onOpenSnap }: RecentTransactionsProps) {
  const recent = useMemo(
    () => recentTransactionsForResident(tx, resident.directoryCode),
    [tx, resident.directoryCode],
  );
  if (!tx)
    return (
      <Typography variant="bodyMedium" tone="muted">
        No transactions yet. Pull transactions from the gate.
      </Typography>
    );
  if (!recent.length)
    return (
      <Typography variant="bodyMedium" tone="muted">
        No transactions for this entry.
      </Typography>
    );
  const cols = snaps.settings
    ? [...RECENT_TX_COLS, ['Camera', 'snap'] as [string, string]]
    : RECENT_TX_COLS;
  return (
    <DataTable>
      <TableHead>
        <TableRow>
          {cols.map(([header]) => (
            <TableCell header key={header}>
              {header}
            </TableCell>
          ))}
        </TableRow>
      </TableHead>
      <TableBody>
        {recent.map((transaction, i) => {
          const tone = txTone(transaction);
          return (
            <TableRow
              key={`${transaction.raw}-${i}`}
              style={
                tone
                  ? {
                      backgroundColor: `color-mix(in srgb, ${RECENT_TONE_VAR[tone]} 12%, transparent)`,
                    }
                  : undefined
              }
            >
              {cols.map(([label, key]) => (
                <TableCell key={key} label={label}>
                  {key === 'snap' ? (
                    <SnapCell transaction={transaction} snaps={snaps} onOpen={onOpenSnap} />
                  ) : key === 'eventType' && transaction.source === 'portal' ? (
                    <StatusChip tone="primary" size="sm" label={eventTypeLabel(transaction)} />
                  ) : (
                    cell(fieldOf(transaction, key))
                  )}
                </TableCell>
              ))}
            </TableRow>
          );
        })}
      </TableBody>
    </DataTable>
  );
}

/**
 * Collapsible mobile Recent Transactions section rendered directly inside the expanded `Surface level={1}`
 * resident card (D2 flattening: zero intermediate container levels; transaction rows render on `Surface level={2}`).
 */
export function MobileRecentTransactions({
  resident,
  tx,
  snaps,
  onOpenSnap,
}: RecentTransactionsProps) {
  const caps = useGateCapabilities();
  const [expanded, setExpanded] = useState(false);
  const recent = useMemo(
    () => recentTransactionsForResident(tx, resident.directoryCode),
    [tx, resident.directoryCode],
  );
  return (
    <Stack gap={8}>
      <InteractiveRow
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        style={{
          justifyContent: 'space-between',
          padding: '8px 6px',
          borderRadius: 10,
        }}
      >
        <Typography variant="labelMedium" tone="muted" as="span">
          Recent transactions
        </Typography>
        <Inline gap={6} align="center" as="span">
          <StatusChip
            size="sm"
            tone={recent.length > 0 ? 'primary' : 'neutral'}
            label={tx ? `${recent.length}` : '—'}
          />
          <Icon
            name={expanded ? 'expandLess' : 'expandMore'}
            size={20}
            style={{ color: 'var(--mtrl-sys-color-on-surface-variant)' }}
          />
        </Inline>
      </InteractiveRow>
      {expanded &&
        (!tx ? (
          <Typography variant="bodySmall" tone="muted" style={{ paddingInline: 6 }}>
            Pull transactions from the Gate tab to see recent activity.
          </Typography>
        ) : recent.length === 0 ? (
          <Typography variant="bodySmall" tone="muted" style={{ paddingInline: 6 }}>
            No recent activity for this unit.
          </Typography>
        ) : (
          <Stack gap={6}>
            {recent.map((transaction, i) => (
              <TransactionCard
                key={`${transaction.raw}-${i}`}
                transaction={transaction}
                snaps={snaps}
                compact
                surfaceLevel={2}
                hideApb={caps?.supportsApb !== true}
                onOpenSnap={onOpenSnap}
              />
            ))}
          </Stack>
        ))}
    </Stack>
  );
}
