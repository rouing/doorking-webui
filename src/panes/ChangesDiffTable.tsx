/**
 * @module web/ui/panes/ChangesDiffTable
 *
 * Shared 4-column working-copy diff table (Item / Field / Before / After) used by Send preview,
 * Pull archive diff, and CSV import preview.
 */
import {
  Chip,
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
import type { SendChange } from '../types.ts';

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
    <TableContainer component={Paper} variant="outlined" sx={{ maxHeight }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Item</TableCell>
            <TableCell>Field</TableCell>
            <TableCell>{fromLabel}</TableCell>
            <TableCell>{toLabel}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.flatMap((item) => (item.fields.length ? item.fields : [{ field: '', from: '', to: '' }]).map((field, index) => (
            <TableRow key={`${item.key}-${field.field}-${index}`}>
              <TableCell>
                {index === 0 && (
                  <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>{item.label}</Typography>
                    {(showChangedBadge || item.change !== 'changed') && (
                      <Chip
                        size="small"
                        label={item.change}
                        color={item.change === 'added' ? 'success' : item.change === 'removed' ? 'error' : 'primary'}
                      />
                    )}
                  </Stack>
                )}
              </TableCell>
              <TableCell>{field.field}</TableCell>
              <TableCell>
                <Typography variant="body2" color="text.secondary">{field.from || '—'}</Typography>
              </TableCell>
              <TableCell>{field.to || '—'}</TableCell>
            </TableRow>
          )))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
