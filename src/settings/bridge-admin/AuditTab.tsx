import { Button, LoadingIndicator } from 'material/react';
import type { BridgeAuditEvent } from '../../types.ts';
import {
  DataTable,
  Inline,
  Stack,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';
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
  const pageDisabled = usePageDisabled();

  return (
    <Stack gap={12}>
      <Inline gap={8} align="center">
        <Button
          size="s"
          variant="tonal"
          disabled={pageDisabled || auditLoading}
          onClick={onRefresh}
        >
          Refresh audit log
        </Button>
        {auditLoading && <LoadingIndicator size={24} aria-label="Loading audit events" />}
      </Inline>
      {auditEvents && auditEvents.length === 0 ? (
        <Typography variant="bodyMedium" tone="muted">
          No audit events recorded for this bridge yet.
        </Typography>
      ) : (
        auditEvents && (
          <TableContainer embedded>
            <DataTable>
              <TableHead>
                <TableRow>
                  <TableCell header>Time</TableCell>
                  <TableCell header>Action</TableCell>
                  <TableCell header>Actor</TableCell>
                  <TableCell header>Detail</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {auditEvents.map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell label="Time" style={{ whiteSpace: 'nowrap' }}>
                      {ev.createdAt}
                    </TableCell>
                    <TableCell
                      label="Action"
                      style={{
                        fontFamily:
                          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                      }}
                    >
                      {ev.action}
                    </TableCell>
                    <TableCell label="Actor">{ev.actor || '—'}</TableCell>
                    <TableCell
                      label="Detail"
                      style={{
                        fontFamily:
                          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                        wordBreak: 'break-word',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {formatAuditDetail(ev.detail)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
          </TableContainer>
        )
      )}
      {auditNextBefore !== null && (
        <div>
          <Button
            size="s"
            variant="text"
            disabled={pageDisabled || auditLoading}
            onClick={() => onLoadOlder(auditNextBefore)}
          >
            Load older events
          </Button>
        </div>
      )}
    </Stack>
  );
}
