import { Button, TextField } from 'material/react';
import { MobileFilterChip, MobileSearchBar } from '../MobilePrimitives.tsx';
import { Choice } from '../fields.tsx';
import type { ResidentsReply } from '../../types.ts';
import { fmtTime, securityText } from '../../format.ts';
import { RESIDENT_SLOT_COUNT_1812 } from '../resident1812.ts';
import { type Sort } from '../../table.tsx';
import { Alert, Inline, Stack, StatusChip, Surface, Typography } from '../../ui/index.ts';

const SECURITY_LEVEL_OPTIONS = Array.from(
  { length: 31 },
  (_, i) => [String(i), securityText(i)] as const,
);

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
  onToggleSelect: () => void;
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
  onToggleSelect,
  onToggleAdd,
  onOpenImport,
  onExportCsv,
}: DirectoryFilterBarProps) {
  if (phone) {
    return (
      <Stack gap={8}>
        <MobileSearchBar
          value={filter}
          onChange={setFilter}
          placeholder={vendor ? 'Search vendors' : 'Search residents'}
        />
        {!readOnly && list && (
          <div className="dk-chip-row">
            <Button variant={selectionMode ? 'filled' : 'tonal'} size="s" onClick={onToggleSelect}>
              {selectionMode ? 'Done selecting' : 'Select'}
            </Button>
            <Button variant="tonal" size="s" onClick={onOpenImport}>
              Import CSV
            </Button>
          </div>
        )}
        <Inline align="center" justify="space-between" gap={8} wrap>
          <div className="dk-chip-row">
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
              (
                [
                  ['Name', 'name'],
                  ['Unit', 'directoryCode'],
                  ['Code', 'entryCode'],
                ] as const
              ).map(([label, key]) => {
                const active = sort?.col === key;
                return (
                  <MobileFilterChip
                    key={key}
                    label={label}
                    selected={active}
                    showCheck
                    onClick={() => setSort(active ? null : { col: key, dir: 1 })}
                  />
                );
              })
            )}
          </div>
          {list && (
            <StatusChip
              size="sm"
              label={
                is1812
                  ? `${populated1812Count}/${RESIDENT_SLOT_COUNT_1812} slots`
                  : `${rowsCount} shown`
              }
            />
          )}
        </Inline>
      </Stack>
    );
  }

  return (
    <Inline gap={12} align="center" wrap>
      {!readOnly && (
        <Button variant="filled" size="s" onClick={onToggleAdd} disabled={!list}>
          {vendor ? 'Add vendor' : 'Add resident'}
        </Button>
      )}
      {!readOnly && (
        <Button variant="tonal" size="s" onClick={onOpenImport} disabled={!list}>
          Import CSV
        </Button>
      )}
      <TextField
        density="compact"
        type="search"
        placeholder="Filter rows"
        ariaLabel="Filter rows"
        value={filter}
        onInput={(event) => setFilter(event.detail.value)}
        style={{ width: 220 }}
      />
      {is1812 && (
        <Inline gap={6} align="center">
          {(
            [
              ['all', 'All'],
              ['directory', 'Directory'],
              ['device', 'Device-Only'],
            ] as const
          ).map(([value, label]) => (
            <MobileFilterChip
              key={value}
              label={label}
              selected={deviceFilter === value}
              onClick={() => setDeviceFilter(value)}
            />
          ))}
        </Inline>
      )}
      <Button
        variant="tonal"
        size="s"
        onClick={onExportCsv}
        disabled={!list}
        title="Every directory code (residents, vendors and empty units), in the format DoorKing's cloud exports"
      >
        Export CSV
      </Button>
      <Typography variant="bodyMedium" tone="muted" as="span">
        {!list
          ? 'No data yet. Pull residents from the gate.'
          : is1812
            ? `${populated1812Count}/${RESIDENT_SLOT_COUNT_1812} slots used (${populated1812Count - deviceOnlyCount1812} directory, ${deviceOnlyCount1812} device-only) · downloaded ${fmtTime(list.updated)}`
            : `${rowsCount} ${kind}${rowsCount > limit ? ` (first ${limit} shown)` : ''} · downloaded ${fmtTime(list.updated)}` +
              (kind === 'residents' && list.unassignedCards.length
                ? ` · ${list.unassignedCards.length} cards without a directory code`
                : '')}
      </Typography>
    </Inline>
  );
}

interface DirectoryBulkToolbarProps {
  phone: boolean;
  supportsSecurityLevels?: boolean;
  selectedCount: number;
  bulkLevel: string;
  setBulkLevel: (value: string) => void;
  bulkBusy: boolean;
  onRunBulk: (action: 'setSecurityLevel' | 'delete') => void;
  onClear: () => void;
}

export function DirectoryBulkToolbar({
  phone,
  supportsSecurityLevels = true,
  selectedCount,
  bulkLevel,
  setBulkLevel,
  bulkBusy,
  onRunBulk,
  onClear,
}: DirectoryBulkToolbarProps) {
  if (phone) {
    return (
      <Surface
        level={1}
        radius="lg"
        pad={12}
        style={{
          position: 'sticky',
          top: 8,
          zIndex: 10,
          backgroundColor: 'var(--mtrl-sys-color-primary-container)',
          color: 'var(--mtrl-sys-color-on-primary-container)',
        }}
      >
        <Stack gap={8}>
          <Inline align="center" justify="space-between" gap={8}>
            <Typography variant="titleSmall" as="span" style={{ fontWeight: 600 }}>
              {selectedCount} selected
            </Typography>
            <Button variant="text" size="xs" disabled={bulkBusy} onClick={onClear}>
              Cancel
            </Button>
          </Inline>
          <Inline gap={8} align="center" wrap>
            {supportsSecurityLevels && (
              <>
                <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                  <Choice
                    value={bulkLevel}
                    onChange={setBulkLevel}
                    ariaLabel="Bulk security level"
                    disabled={bulkBusy}
                    options={SECURITY_LEVEL_OPTIONS}
                  />
                </div>
                <Button
                  variant="filled"
                  size="xs"
                  disabled={bulkBusy || selectedCount === 0}
                  onClick={() => onRunBulk('setSecurityLevel')}
                >
                  Set level
                </Button>
              </>
            )}
            <Button
              variant="filled"
              size="xs"
              className="dk-tone-error"
              disabled={bulkBusy || selectedCount === 0}
              onClick={() => onRunBulk('delete')}
            >
              Delete
            </Button>
          </Inline>
        </Stack>
      </Surface>
    );
  }

  return (
    <Alert severity="info">
      <Inline gap={12} align="center" wrap>
        <Typography variant="bodyMedium" as="span" style={{ fontWeight: 500 }}>
          {selectedCount} selected
        </Typography>
        {supportsSecurityLevels && (
          <Inline gap={8} align="center">
            <Typography variant="bodySmall" tone="muted" as="span">
              Security level:
            </Typography>
            <div style={{ width: 150, minWidth: 0 }}>
              <Choice
                value={bulkLevel}
                onChange={setBulkLevel}
                ariaLabel="Bulk security level"
                disabled={bulkBusy}
                options={SECURITY_LEVEL_OPTIONS}
              />
            </div>
            <Button
              variant="tonal"
              size="xs"
              disabled={bulkBusy}
              onClick={() => onRunBulk('setSecurityLevel')}
            >
              Set level
            </Button>
          </Inline>
        )}
        <Button
          variant="tonal"
          size="xs"
          className="dk-tone-error"
          disabled={bulkBusy}
          onClick={() => onRunBulk('delete')}
        >
          Delete selected
        </Button>
        <Button variant="text" size="xs" onClick={onClear}>
          Clear
        </Button>
      </Inline>
    </Alert>
  );
}
