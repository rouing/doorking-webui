import { Fragment, type CSSProperties } from 'react';
import { Button } from 'material/react';
import type { DeviceRange, ResidentRow, ResidentsReply, TransactionRow } from '../../types.ts';
import { dirCell } from '../../format.ts';
import { hasDirCodeAnomaly1812 } from '../resident1812.ts';
import { nextSort, SortHead, type Column, type Sort } from '../../table.tsx';
import { CardList } from '../fields.tsx';
import type { Snaps } from '../../camera/snapshots.ts';
import type { GateApi } from '../../api.ts';
import { LastEdit, RecentTransactions } from './DirectoryHistory.tsx';
import { dirCell1812, type DuplicateIndex } from './shared.ts';
import {
  DataTable,
  Icon,
  Inline,
  Stack,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
} from '../../ui/index.ts';

interface DirectoryDesktopTableProps {
  cols: Column[];
  sort: Sort | null;
  setSort: (sort: Sort | null) => void;
  readOnly: boolean;
  kind: 'residents' | 'vendors';
  vendor: boolean;
  is1812: boolean;
  list: ResidentsReply | null;
  visibleRows: ResidentRow[];
  selected: Set<string>;
  allVisibleSelected: boolean;
  toggleAllVisible: () => void;
  toggleSelected: (code: string) => void;
  open: string | null;
  setOpen: (code: string | null) => void;
  onEdit: (code: string, trigger: HTMLElement | null) => void;
  highlight: string | null;
  devices: DeviceRange[];
  dups: DuplicateIndex;
  dupCell: (resident: ResidentRow, column: string) => boolean;
  tx: TransactionRow[] | null;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
  onWelcome: (resident: ResidentRow) => void;
  gapi: GateApi;
}

const DUP_CELL_STYLE: CSSProperties = {
  backgroundColor: 'color-mix(in srgb, var(--mtrl-sys-color-error) 16%, transparent)',
  color: 'var(--mtrl-sys-color-error)',
  fontWeight: 600,
};

const ANOMALY_CELL_STYLE: CSSProperties = {
  backgroundColor: 'color-mix(in srgb, var(--mtrl-sys-color-warning) 16%, transparent)',
  color: 'var(--mtrl-sys-color-warning)',
  fontWeight: 600,
};

export function DirectoryDesktopTable({
  cols,
  sort,
  setSort,
  readOnly,
  kind,
  vendor,
  is1812,
  list,
  visibleRows,
  selected,
  allVisibleSelected,
  toggleAllVisible,
  toggleSelected,
  open,
  setOpen,
  onEdit,
  highlight,
  devices,
  dups,
  dupCell,
  tx,
  snaps,
  onOpenSnap,
  onWelcome,
  gapi,
}: DirectoryDesktopTableProps) {
  return (
    <TableContainer>
      <DataTable>
        <SortHead
          cols={cols}
          sort={sort}
          onSort={(column) => setSort(nextSort(sort, column))}
          leading={
            !readOnly ? (
              <TableCell header style={{ width: 28 }}>
                <input
                  type="checkbox"
                  className="dk-checkbox"
                  checked={allVisibleSelected}
                  aria-label="Select all visible"
                  onChange={toggleAllVisible}
                />
              </TableCell>
            ) : undefined
          }
        />
        <TableBody>
          {visibleRows.map((resident) => {
            const isRowOpen = open === resident.directoryCode;
            const toggleRow = () => {
              setOpen(isRowOpen ? null : resident.directoryCode);
            };
            return (
              <Fragment key={resident.directoryCode}>
                <TableRow
                  hover
                  className="card-row"
                  data-code={resident.directoryCode}
                  data-open={isRowOpen || undefined}
                  onClick={toggleRow}
                  style={{
                    cursor: 'pointer',
                    backgroundColor:
                      resident.directoryCode === highlight
                        ? 'color-mix(in srgb, var(--mtrl-sys-color-primary) 14%, transparent)'
                        : undefined,
                    color:
                      resident.hidden && kind === 'residents'
                        ? 'var(--mtrl-sys-color-on-surface-variant)'
                        : undefined,
                  }}
                >
                  {!readOnly && (
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="dk-checkbox"
                        checked={selected.has(resident.directoryCode)}
                        aria-label={`Select ${resident.directoryCode}`}
                        onChange={() => toggleSelected(resident.directoryCode)}
                      />
                    </TableCell>
                  )}
                  {cols.map(([label, k]) => {
                    const isAnomaly =
                      is1812 && k === 'directoryCode' && hasDirCodeAnomaly1812(resident);
                    const isDup = dupCell(resident, k);
                    const cellStyle = isDup
                      ? DUP_CELL_STYLE
                      : isAnomaly
                        ? ANOMALY_CELL_STYLE
                        : undefined;
                    const cellTitle = isDup
                      ? 'Also used by another entry'
                      : isAnomaly
                        ? `Raw DirCode byte ${resident.dirCodeByte} does not match expected ${(resident.slotIndex ?? 0) + 1}`
                        : undefined;
                    const codeLabel = is1812
                      ? isAnomaly
                        ? `${resident.directoryCode} (byte ${resident.dirCodeByte})`
                        : dirCell1812(resident, k)
                      : dirCell(resident, k);
                    return (
                      <TableCell
                        key={k}
                        label={label}
                        data-col={k}
                        style={cellStyle}
                        title={cellTitle}
                      >
                        {k === 'cards' ? (
                          <CardList cards={resident.cards} devices={devices} dups={dups.card} />
                        ) : k === 'note' ? (
                          <div className="note-cell" title={resident.note || undefined}>
                            {resident.note}
                          </div>
                        ) : k === 'directoryCode' ? (
                          <button
                            type="button"
                            className={
                              cellStyle ? 'dk-inline-btn dk-inline-btn-flat' : 'dk-inline-btn'
                            }
                            aria-expanded={isRowOpen}
                            aria-label={`${isRowOpen ? 'Collapse' : 'Expand'} details for ${resident.directoryCode}${resident.name ? ` (${resident.name})` : ''}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleRow();
                            }}
                          >
                            {(isDup || isAnomaly) && (
                              <Icon
                                name={isDup ? 'errorOutline' : 'warningAmberOutlined'}
                                size={16}
                                label={isDup ? 'Duplicate' : 'Anomaly'}
                              />
                            )}
                            {codeLabel}
                          </button>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {(isDup || isAnomaly) && (
                              <Icon
                                name={isDup ? 'errorOutline' : 'warningAmberOutlined'}
                                size={16}
                                label={isDup ? 'Duplicate' : 'Anomaly'}
                              />
                            )}
                            {is1812 ? dirCell1812(resident, k) : dirCell(resident, k)}
                          </span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
                {isRowOpen && (
                  <TableRow className="detail-row">
                    <TableCell
                      colSpan={cols.length + (!readOnly ? 1 : 0)}
                      style={{ backgroundColor: 'var(--mtrl-sys-color-surface-container-low)' }}
                    >
                      <Stack gap={12}>
                        <Inline gap={12} align="center" wrap>
                          {!readOnly && (
                            <Button
                              variant="filled"
                              size="xs"
                              onClick={(event) =>
                                onEdit(resident.directoryCode, event.currentTarget)
                              }
                            >
                              Edit
                            </Button>
                          )}
                          {!vendor && (
                            <Button variant="tonal" size="xs" onClick={() => onWelcome(resident)}>
                              Welcome &amp; PDF…
                            </Button>
                          )}
                          <LastEdit
                            resident={resident}
                            gapi={gapi}
                            version={list ? String(list.saved) : ''}
                          />
                        </Inline>
                        <RecentTransactions
                          resident={resident}
                          tx={tx}
                          snaps={snaps}
                          onOpenSnap={onOpenSnap}
                        />
                      </Stack>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </DataTable>
    </TableContainer>
  );
}
