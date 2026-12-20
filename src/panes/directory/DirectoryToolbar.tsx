import { Alert, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material';
import { MobileFilterChip, MobileSearchBar } from '../MobilePrimitives.tsx';
import type { ResidentsReply } from '../../types.ts';
import { fmtTime } from '../../format.ts';
import { RESIDENT_SLOT_COUNT_1812 } from '../resident1812.ts';
import { nextSort, type Sort } from '../../table.tsx';

interface DirectoryFilterBarProps {
  phone: boolean;
  readOnly: boolean;
  vendor: boolean;
  kind: 'residents' | 'vendors';
  is1812: boolean;
  list: ResidentsReply | null;
  filter: string;
  setFilter: (value: string) => void;
  deviceFilter: 'all' | 'directory' | 'device';
  setDeviceFilter: (value: 'all' | 'directory' | 'device') => void;
  sort: Sort | null;
  setSort: (sort: Sort | null) => void;
  populated1812Count: number;
  deviceOnlyCount1812: number;
  rowsCount: number;
  limit: number;
  selectionMode: boolean;
  onToggleSelectionMode: () => void;
  onToggleAdd: () => void;
  onOpenImport: () => void;
  onExportCsv: () => void;
}

export function DirectoryFilterBar({
  phone,
  readOnly,
  vendor,
  kind,
  is1812,
  list,
  filter,
  setFilter,
  deviceFilter,
  setDeviceFilter,
  sort,
  setSort,
  populated1812Count,
  deviceOnlyCount1812,
  rowsCount,
  limit,
  selectionMode,
  onToggleSelectionMode,
  onToggleAdd,
  onOpenImport,
  onExportCsv,
}: DirectoryFilterBarProps) {
  if (phone) {
    return (
      <Stack spacing={1}>
        <MobileSearchBar
          value={filter}
          onChange={setFilter}
          placeholder={vendor ? 'Search vendors' : 'Search residents'}
        />
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Stack direction="row" sx={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            {is1812 ? (
              <>
                <MobileFilterChip
                  label="All"
                  selected={deviceFilter === 'all'}
                  showCheck
                  onClick={() => setDeviceFilter('all')}
                />
                <MobileFilterChip
                  label="Directory"
                  selected={deviceFilter === 'directory'}
                  showCheck
                  onClick={() => setDeviceFilter('directory')}
                />
                <MobileFilterChip
                  label="Device-Only"
                  selected={deviceFilter === 'device'}
                  showCheck
                  onClick={() => setDeviceFilter('device')}
                />
              </>
            ) : (
              ([['Name', 'name'], ['Unit', 'directoryCode'], ['Code', 'entryCode']] as const).map(([label, key]) => {
                const active = sort?.col === key;
                return (
                  <MobileFilterChip
                    key={key}
                    label={label}
                    selected={active}
                    showCheck
                    onClick={() => setSort(nextSort(sort, key))}
                  />
                );
              })
            )}
            {!readOnly && (rowsCount > 0 || selectionMode) && (
              <MobileFilterChip
                label={selectionMode ? 'Done' : 'Select'}
                selected={selectionMode}
                showCheck
                onClick={onToggleSelectionMode}
              />
            )}
          </Stack>
          {list && (
            <Chip
              size="small"
              label={is1812 ? `${populated1812Count}/${RESIDENT_SLOT_COUNT_1812} slots` : `${rowsCount} shown`}
              sx={{
                height: 26,
                fontSize: '0.75rem',
                fontWeight: 500,
                bgcolor: 'var(--md-surface-highest)',
                color: 'text.secondary',
              }}
            />
          )}
        </Stack>
      </Stack>
    );
  }

  return (
    <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
      {!readOnly && (
        <Button variant="contained" onClick={onToggleAdd} disabled={!list}>
          {vendor ? 'Add vendor' : 'Add resident'}
        </Button>
      )}
      {!readOnly && (
        <Button variant="outlined" onClick={onOpenImport} disabled={!list}>Import CSV</Button>
      )}
      <TextField
        size="small"
        type="search"
        placeholder="Filter rows"
        slotProps={{ htmlInput: { 'aria-label': 'Filter rows' } }}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {is1812 && (
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          {([['all', 'All'], ['directory', 'Directory'], ['device', 'Device-Only']] as const).map(([value, label]) => (
            <Chip
              key={value}
              size="small"
              label={label}
              color={deviceFilter === value ? 'primary' : 'default'}
              variant={deviceFilter === value ? 'filled' : 'outlined'}
              onClick={() => setDeviceFilter(value)}
            />
          ))}
        </Stack>
      )}
      <Button
        variant="outlined"
        onClick={onExportCsv}
        disabled={!list}
        title="Every directory code (residents, vendors and empty units), in the format DoorKing's cloud exports"
      >
        Export CSV
      </Button>
      <Typography variant="body2" color="text.secondary">
        {!list ? 'No data yet. Pull residents from the gate.'
          : is1812
            ? `${populated1812Count}/${RESIDENT_SLOT_COUNT_1812} slots used (${populated1812Count - deviceOnlyCount1812} directory, ${deviceOnlyCount1812} device-only) · downloaded ${fmtTime(list.updated)}`
            : `${rowsCount} ${kind}${rowsCount > limit ? ` (first ${limit} shown)` : ''} · downloaded ${fmtTime(list.updated)}`
              + (kind === 'residents' && list.unassignedCards.length ? ` · ${list.unassignedCards.length} cards without a directory code` : '')}
      </Typography>
    </Stack>
  );
}

interface DirectoryBulkToolbarProps {
  phone: boolean;
  is1812: boolean;
  selectedCount: number;
  bulkLevel: string;
  setBulkLevel: (value: string) => void;
  bulkBusy: boolean;
  onRunBulk: (action: 'setSecurityLevel' | 'delete') => void;
  onClear: () => void;
}

export function DirectoryBulkToolbar({
  phone,
  is1812,
  selectedCount,
  bulkLevel,
  setBulkLevel,
  bulkBusy,
  onRunBulk,
  onClear,
}: DirectoryBulkToolbarProps) {
  if (phone) {
    return (
      <Paper
        elevation={0}
        sx={{
          position: 'sticky',
          top: 8,
          zIndex: 10,
          p: 1.5,
          borderRadius: '16px',
          bgcolor: 'var(--md-primary-container)',
          color: 'var(--md-on-primary-container)',
        }}
      >
        <Stack spacing={1}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {selectedCount} selected
            </Typography>
            <Button
              size="small"
              variant="text"
              color="inherit"
              disabled={bulkBusy}
              onClick={onClear}
            >
              Cancel
            </Button>
          </Stack>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            {!is1812 && (
              <>
                <TextField
                  size="small"
                  type="number"
                  slotProps={{ htmlInput: { min: 0, max: 30, 'aria-label': 'Bulk security level' } }}
                  sx={{
                    width: '7ch',
                    '& .MuiOutlinedInput-root': { bgcolor: 'var(--md-surface-lowest)', borderRadius: '10px' },
                  }}
                  value={bulkLevel}
                  onChange={(event) => setBulkLevel(event.target.value)}
                />
                <Button size="small" variant="contained" disabled={bulkBusy || selectedCount === 0} onClick={() => onRunBulk('setSecurityLevel')}>
                  Set level
                </Button>
              </>
            )}
            <Button size="small" variant="contained" color="error" disabled={bulkBusy || selectedCount === 0} onClick={() => onRunBulk('delete')}>
              Delete
            </Button>
          </Stack>
        </Stack>
      </Paper>
    );
  }

  return (
    <Alert severity="info">
      <Stack spacing={1}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>{selectedCount} selected</Typography>
          {!is1812 && (
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">Security level:</Typography>
              <TextField
                size="small"
                type="number"
                slotProps={{ htmlInput: { min: 0, max: 30, 'aria-label': 'Bulk security level' } }}
                sx={{ width: '8ch' }}
                value={bulkLevel}
                onChange={(event) => setBulkLevel(event.target.value)}
              />
              <Button size="small" variant="outlined" disabled={bulkBusy} onClick={() => onRunBulk('setSecurityLevel')}>Set level</Button>
            </Stack>
          )}
          <Button size="small" variant="outlined" color="error" disabled={bulkBusy} onClick={() => onRunBulk('delete')}>Delete selected</Button>
          <Button size="small" variant="text" color="inherit" onClick={onClear}>Clear</Button>
        </Stack>
      </Stack>
    </Alert>
  );
}
