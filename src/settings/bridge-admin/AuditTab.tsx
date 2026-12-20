import {
  Box,
  Button,
  CircularProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import type { BridgeAuditEvent } from '../../types.ts';
import { formatAuditDetail } from './shared.ts';

interface AuditTabProps {
  auditEvents: BridgeAuditEvent[] | null;
  auditNextBefore: number | null;
  auditLoading: boolean;
  onRefresh: () => void;
  onLoadOlder: (before: number) => void;
}

export function AuditTab({
  auditEvents,
  auditNextBefore,
  auditLoading,
  onRefresh,
  onLoadOlder,
}: AuditTabProps) {
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Button size="small" variant="outlined" disabled={auditLoading} onClick={onRefresh}>
          Refresh audit log
        </Button>
        {auditLoading && <CircularProgress size={16} />}
      </Stack>
      {auditEvents && auditEvents.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No audit events recorded for this bridge yet.
        </Typography>
      ) : (
        auditEvents && (
          <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Time</TableCell>
                  <TableCell>Action</TableCell>
                  <TableCell>Actor</TableCell>
                  <TableCell>Detail</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {auditEvents.map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{ev.createdAt}</TableCell>
                    <TableCell sx={{ fontFamily: 'monospace' }}>{ev.action}</TableCell>
                    <TableCell>{ev.actor || '—'}</TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                      {formatAuditDetail(ev.detail)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )
      )}
      {auditNextBefore !== null && (
        <Box>
          <Button
            size="small"
            variant="text"
            disabled={auditLoading}
            onClick={() => onLoadOlder(auditNextBefore)}
          >
            Load older events
          </Button>
        </Box>
      )}
    </Stack>
  );
}
