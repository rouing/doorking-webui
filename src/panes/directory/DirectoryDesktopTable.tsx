import { Fragment } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { DeviceRange, GateFeatures, ResidentRow, ResidentsReply, TransactionRow } from '../../types.ts';
import { dirCell } from '../../format.ts';
import { hasDirCodeAnomaly1812 } from '../resident1812.ts';
import { nextSort, SortHead, type Column, type Sort } from '../../table.tsx';
import { CardList } from '../fields.tsx';
import type { Snaps } from '../../camera/snapshots.ts';
import { ResidentForm } from '../ResidentForm.tsx';
import type { GateApi } from '../../api.ts';
import { LastEdit, RecentTransactions } from './DirectoryHistory.tsx';
import { dirCell1812, type DuplicateIndex } from './shared.ts';

interface DirectoryDesktopTableProps {
  cols: Column[];
  sort: Sort | null;
  setSort: (sort: Sort | null) => void;
  readOnly: boolean;
  kind: 'residents' | 'vendors';
  vendor: boolean;
  is1812: boolean;
  codeDigits: number;
  gatePhone: string;
  account: string;
  adminPhone: string;
  grantAccessDigit: string;
  list: ResidentsReply | null;
  visibleRows: ResidentRow[];
  selected: Set<string>;
  allVisibleSelected: boolean;
  toggleAllVisible: () => void;
  toggleSelected: (code: string) => void;
  open: string | null;
  setOpen: (code: string | null) => void;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  highlight: string | null;
  devices: DeviceRange[];
  features: GateFeatures;
  dups: DuplicateIndex;
  dupCell: (resident: ResidentRow, column: string) => boolean;
  tx: TransactionRow[] | null;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
  onWelcome: (resident: ResidentRow) => void;
  onFormWarning: (warning: string) => void;
  gapi: GateApi;
  onReload: () => Promise<void>;
}

export function DirectoryDesktopTable({
  cols,
  sort,
  setSort,
  readOnly,
  kind,
  vendor,
  is1812,
  codeDigits,
  gatePhone,
  account,
  adminPhone,
  grantAccessDigit,
  list,
  visibleRows,
  selected,
  allVisibleSelected,
  toggleAllVisible,
  toggleSelected,
  open,
  setOpen,
  editing,
  setEditing,
  highlight,
  devices,
  features,
  dups,
  dupCell,
  tx,
  snaps,
  onOpenSnap,
  onWelcome,
  onFormWarning,
  gapi,
  onReload,
}: DirectoryDesktopTableProps) {
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <SortHead
          cols={cols}
          sort={sort}
          onSort={(column) => setSort(nextSort(sort, column))}
          leading={!readOnly ? (
            <TableCell sx={{ width: 28 }}>
              <Checkbox
                size="small"
                checked={allVisibleSelected}
                onChange={toggleAllVisible}
                slotProps={{ input: { 'aria-label': 'Select all visible' } }}
                sx={{ p: 0.25 }}
              />
            </TableCell>
          ) : undefined}
        />
        <TableBody>
          {visibleRows.map((resident) => (
            <Fragment key={resident.directoryCode}>
              <TableRow
                hover
                className="card-row"
                data-code={resident.directoryCode}
                data-open={open === resident.directoryCode || undefined}
                onClick={() => { setOpen(open === resident.directoryCode ? null : resident.directoryCode); setEditing(false); }}
                sx={{
                  cursor: 'pointer',
                  bgcolor: resident.directoryCode === highlight ? (theme) => alpha(theme.palette.primary.main, 0.14) : undefined,
                  color: resident.hidden && kind === 'residents' ? 'text.secondary' : undefined,
                }}
              >
                {!readOnly && (
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <Checkbox
                      size="small"
                      checked={selected.has(resident.directoryCode)}
                      onChange={() => toggleSelected(resident.directoryCode)}
                      slotProps={{ input: { 'aria-label': `Select ${resident.directoryCode}` } }}
                      sx={{ p: 0.25 }}
                    />
                  </TableCell>
                )}
                {cols.map(([, k]) => {
                  const isAnomaly = is1812 && k === 'directoryCode' && hasDirCodeAnomaly1812(resident);
                  const isDup = dupCell(resident, k);
                  return (
                    <TableCell
                      key={k}
                      data-col={k}
                      sx={
                        isDup
                          ? { bgcolor: (theme) => alpha(theme.palette.error.main, 0.16), color: 'error.main', fontWeight: 600 }
                          : isAnomaly
                            ? { bgcolor: (theme) => alpha(theme.palette.warning.main, 0.16), color: 'warning.main', fontWeight: 600 }
                            : undefined
                      }
                      title={
                        isDup
                          ? 'Also used by another entry'
                          : isAnomaly
                            ? `Raw DirCode byte ${resident.dirCodeByte} does not match expected ${(resident.slotIndex ?? 0) + 1}`
                            : undefined
                      }
                    >
                      {k === 'cards' ? <CardList cards={resident.cards} devices={devices} dups={dups.card} />
                        : k === 'note' ? <Box className="note-cell" title={resident.note || undefined}>{resident.note}</Box>
                          : is1812 ? (
                            k === 'directoryCode' && isAnomaly
                              ? `${resident.directoryCode} (byte ${resident.dirCodeByte})`
                              : dirCell1812(resident, k)
                          ) : dirCell(resident, k)}
                    </TableCell>
                  );
                })}
              </TableRow>
              {open === resident.directoryCode && (
                <TableRow className="detail-row">
                  <TableCell colSpan={cols.length + (!readOnly ? 1 : 0)} sx={{ bgcolor: 'background.paper' }}>
                    {editing && list ? (
                      <ResidentForm
                        key={resident.directoryCode}
                        resident={resident}
                        vendor={vendor}
                        is1812={is1812}
                        entryCodeDigits={codeDigits}
                        gatePhone={gatePhone}
                        siteName={account}
                        dirDigits={list.dirDigits}
                        emptyCodes={list.emptyCodes}
                        adminPhone={adminPhone}
                        grantAccessDigit={grantAccessDigit}
                        devices={devices}
                        features={features}
                        gapi={gapi}
                        onDone={async (warning) => { await onReload(); setEditing(false); if (warning) onFormWarning(warning); }}
                        onAdminPhoneSaved={onReload}
                        onCancel={() => setEditing(false)}
                      />
                    ) : (
                      <Stack spacing={1.5}>
                        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          {!readOnly && <Button size="small" variant="contained" onClick={() => setEditing(true)}>Edit</Button>}
                          {!vendor && (
                            <Button size="small" variant="outlined" onClick={() => onWelcome(resident)}>
                              Welcome &amp; PDF…
                            </Button>
                          )}
                          <LastEdit resident={resident} gapi={gapi} version={list ? String(list.saved) : ''} />
                        </Stack>
                        <RecentTransactions resident={resident} tx={tx} snaps={snaps} onOpenSnap={onOpenSnap} />
                      </Stack>
                    )}
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
