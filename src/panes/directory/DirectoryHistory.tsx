import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { EntryChange, ResidentRow, TransactionRow } from '../../types.ts';
import { cell, fieldOf, fmtTime, txTone } from '../../format.ts';
import { SnapCell } from '../../camera/SnapViews.tsx';
import type { Snaps } from '../../camera/snapshots.ts';
import { hidePortalHoldNoise, TransactionCard } from '../Transactions.tsx';
import { ACTIONS } from '../History.tsx';
import { errorText, type GateApi } from '../../api.ts';
import { useBackLayer } from '../../back.ts';

interface LastEditProps {
  resident: ResidentRow;
  gapi: GateApi;
  version: string;
}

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
    gapi<{ changes: EntryChange[] }>('GET', `/residents/${encodeURIComponent(resident.directoryCode)}/history`)
      .then((reply) => { if (live) { setChanges(reply.changes); setError(''); } }, (err) => { if (live) setError(errorText(err)); });
    return () => { live = false; };
  }, [gapi, resident.directoryCode, version]);
  if (error) return <Alert severity="error" sx={{ py: 0 }}>Change history unavailable: {error}</Alert>;
  if (!changes || !changes.length) return null;
  const last = changes[0];
  return (
    <>
      <Link
        component="button"
        type="button"
        variant="body2"
        title="See every recorded change to this entry"
        onClick={(event) => { event.stopPropagation(); setOpen(true); }}
        sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
      >
        Last edited by {last.user} · {fmtTime(last.time)}{changes.length > 1 ? ` (${changes.length} changes)` : ''}
      </Link>
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth onClick={(event) => event.stopPropagation()}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <span>Changes to directory code {resident.directoryCode}{resident.name ? ` (${resident.name})` : ''}</span>
          <IconButton size="small" aria-label="Close" onClick={() => setOpen(false)}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            {changes.map((change) => (
              <Card key={change.id}>
                <CardContent>
                  <Stack spacing={1}>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>{fmtTime(change.time)}</Typography>
                      <Typography variant="body2">by {change.user}</Typography>
                      <Chip size="small" label={ACTIONS[change.action] || change.action} />
                      {change.change !== 'changed' && (
                        <Chip size="small" color={change.change === 'added' ? 'success' : 'error'} label={change.change} />
                      )}
                      {change.revertedBy && (
                        <Chip
                          size="small"
                          color="warning"
                          label="Reverted"
                          title={`${change.revertedBy.user}, ${fmtTime(change.revertedBy.time)}`}
                        />
                      )}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">{change.summary}</Typography>
                    {change.fields.length > 0 && (
                      <TableContainer component={Paper} variant="outlined">
                        <Table size="small">
                          <TableHead>
                            <TableRow>
                              {['What', 'Before', 'After'].map((header) => <TableCell key={header}>{header}</TableCell>)}
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {change.fields.map((field, i) => (
                              <TableRow key={i}>
                                <TableCell>{field.field}</TableCell>
                                <TableCell>
                                  <Typography variant="body2" color="text.secondary">{field.from || '—'}</Typography>
                                </TableCell>
                                <TableCell>{field.to || '—'}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </Stack>
                </CardContent>
              </Card>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button color="inherit" onClick={() => setOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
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

const RECENT_TONE_KEY = { red: 'error', amber: 'warning', green: 'success' } as const;

const normalizeDirCode = (code: string) => code.trim().replace(/^0+/, '') || code.trim();

function recentTransactionsForResident(tx: TransactionRow[] | null, directoryCode: string): TransactionRow[] {
  if (!tx) return [];
  const target = normalizeDirCode(directoryCode);
  const matching = tx.filter((t) => t.directoryCode && normalizeDirCode(t.directoryCode) === target);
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
  if (!tx) return <Typography variant="body2" color="text.secondary">No transactions yet. Pull transactions from the gate.</Typography>;
  if (!recent.length) return <Typography variant="body2" color="text.secondary">No transactions for this entry.</Typography>;
  const cols = snaps.settings ? [...RECENT_TX_COLS, ['Camera', 'snap'] as [string, string]] : RECENT_TX_COLS;
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <TableHead>
          <TableRow>
            {cols.map(([header]) => (
              <TableCell key={header}>{header}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {recent.map((transaction, i) => {
            const tone = txTone(transaction);
            return (
              <TableRow
                key={`${transaction.raw}-${i}`}
                sx={{
                  bgcolor: tone ? (theme) => alpha(theme.palette[RECENT_TONE_KEY[tone]].main, 0.12) : undefined,
                }}
              >
                {cols.map(([, key]) => (
                  <TableCell key={key}>
                    {key === 'snap' ? (
                      <SnapCell transaction={transaction} snaps={snaps} onOpen={onOpenSnap} />
                    ) : key === 'eventType' && transaction.source === 'portal' ? (
                      <Chip color="primary" size="small" label="Portal Open" />
                    ) : (
                      cell(fieldOf(transaction, key))
                    )}
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/**
 * Collapsible mobile Recent Transactions container cloning Android's `ResidentRecentTransactionsSection`.
 */
export function MobileRecentTransactions({ resident, tx, snaps, onOpenSnap }: RecentTransactionsProps) {
  const [expanded, setExpanded] = useState(false);
  const recent = useMemo(
    () => recentTransactionsForResident(tx, resident.directoryCode),
    [tx, resident.directoryCode],
  );
  return (
    <Paper elevation={0} sx={{ borderRadius: '16px', bgcolor: 'var(--md-surface-high)', overflow: 'hidden' }}>
      <Box
        onClick={() => setExpanded((v) => !v)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded((v) => !v); } }}
        sx={{
          px: 1.5,
          py: 1.25,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
        }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
          Recent transactions
        </Typography>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <Chip
            size="small"
            color={recent.length > 0 ? 'primary' : 'default'}
            label={tx ? `${recent.length}` : '—'}
            sx={{ height: 22 }}
          />
          {expanded ? (
            <ExpandLessIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
          ) : (
            <ExpandMoreIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
          )}
        </Stack>
      </Box>
      {expanded && (
        <Box sx={{ px: 1.5, pb: 1.5 }}>
          {!tx ? (
            <Typography variant="caption" color="text.secondary">
              Pull transactions from the Gate tab to see recent activity.
            </Typography>
          ) : recent.length === 0 ? (
            <Typography variant="caption" color="text.secondary">
              No recent activity for this unit.
            </Typography>
          ) : (
            <Stack spacing={0.75}>
              {recent.map((transaction, i) => (
                <Box key={`${transaction.raw}-${i}`} sx={{ '& > .MuiPaper-root': { bgcolor: 'var(--md-surface-lowest)' } }}>
                  <TransactionCard
                    transaction={transaction}
                    snaps={snaps}
                    compact
                    onOpenSnap={onOpenSnap}
                  />
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Paper>
  );
}
