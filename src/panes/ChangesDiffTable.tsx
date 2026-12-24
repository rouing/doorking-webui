/**
 * @module web/ui/panes/ChangesDiffTable
 *
 * Shared 4-column working-copy diff table (Item / Field / Before / After) used by Send preview,
 * Pull archive diff, and CSV import preview.
 */
import type { SendChange } from '../types.ts';
import {
  DataTable,
  Inline,
  StatusChip,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';

const CHANGE_TONE: Record<SendChange['change'], StatusChipTone> = {
  added: 'success',
  removed: 'error',
  changed: 'primary',
};

interface ChangesDiffTableProps {
  changes: SendChange[];
  fromLabel: string;
  toLabel: string;
  maxHeight?: number;
  maxItems?: number;
  showChangedBadge?: boolean;
}

export function ChangesDiffTable({
  changes,
  fromLabel,
  toLabel,
  maxHeight = 280,
  maxItems,
  showChangedBadge = false,
}: ChangesDiffTableProps) {
  const list = maxItems !== undefined ? changes.slice(0, maxItems) : changes;
  return (
    <TableContainer style={{ maxHeight, overflowY: 'auto' }}>
      <DataTable>
        <TableHead>
          <TableRow>
            <TableCell header>Item</TableCell>
            <TableCell header>Field</TableCell>
            <TableCell header>{fromLabel}</TableCell>
            <TableCell header>{toLabel}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.flatMap((item) =>
            (item.fields.length ? item.fields : [{ field: '', from: '', to: '' }]).map(
              (field, index) => (
                <TableRow key={`${item.key}-${field.field}-${index}`}>
                  <TableCell label="Item">
                    {index === 0 && (
                      <Inline gap={8} wrap align="center">
                        <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                          {item.label}
                        </Typography>
                        {(showChangedBadge || item.change !== 'changed') && (
                          <StatusChip
                            size="sm"
                            label={item.change}
                            tone={CHANGE_TONE[item.change]}
                          />
                        )}
                      </Inline>
                    )}
                  </TableCell>
                  <TableCell label="Field">{field.field}</TableCell>
                  <TableCell label={fromLabel}>
                    <Typography as="span" variant="bodyMedium" tone="muted">
                      {field.from || '—'}
                    </Typography>
                  </TableCell>
                  <TableCell label={toLabel}>{field.to || '—'}</TableCell>
                </TableRow>
              ),
            ),
          )}
        </TableBody>
      </DataTable>
    </TableContainer>
  );
}
