/**
 * @module web/ui/panes/AuditSections
 *
 * Extracted chart for Insights (`Audit.tsx`) and resident-report/request review sections used in
 * System Settings → Security & Resident Portal (`PortalAdminCards.tsx`).
 */
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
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
import type { ResidentRequest, SuspiciousReport } from '../types.ts';
import { fmtTime } from '../format.ts';

export function fmtHourShort(hour: number): string {
  const h = hour % 12 || 12;
  return `${h} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function fmtHourFull(hour: number): string {
  const h = hour % 12 || 12;
  return `${h}:00 ${hour < 12 ? 'AM' : 'PM'}`;
}

interface HourlyActivityChartProps {
  byHour: number[];
  days: number;
  phone: boolean;
}

/** 24-hour bar chart of gate events, styled for mobile tonal cards or desktop MUI cards. */
export function HourlyActivityChart({ byHour, days, phone }: HourlyActivityChartProps) {
  const maxHour = Math.max(1, ...byHour);
  if (phone) {
    return (
      <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 500, mb: 1.5 }}>Activity by Hour (0–23)</Typography>
        <Stack direction="row" sx={{ alignItems: 'flex-end', height: 88, gap: '3px' }}>
          {byHour.map((count, hour) => (
            <Box
              key={hour}
              title={`${fmtHourFull(hour)} — ${count} event${count === 1 ? '' : 's'}`}
              sx={{
                flex: 1,
                height: `${Math.max(6, Math.round((count / maxHour) * 100))}%`,
                bgcolor: count === 0 ? 'var(--md-surface-highest)' : 'primary.main',
                borderRadius: '4px 4px 0 0',
              }}
            />
          ))}
        </Stack>
        <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 1 }}>
          {['12 AM', '6 AM', '12 PM', '6 PM', '11 PM'].map((lbl) => (
            <Typography key={lbl} variant="caption" color="text.secondary" sx={{ fontSize: '0.6875rem' }}>{lbl}</Typography>
          ))}
        </Stack>
      </Paper>
    );
  }
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>Activity by hour of day ({days} days)</Typography>
        <Stack
          direction="row"
          spacing={0.5}
          sx={{
            alignItems: 'flex-end',
            height: 112,
            pt: 1,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          {byHour.map((count, hour) => (
            <Box
              key={hour}
              title={`${fmtHourFull(hour)} — ${count} event${count === 1 ? '' : 's'}`}
              sx={{
                flex: 1,
                minWidth: 0,
                height: '100%',
                display: 'flex',
                alignItems: 'flex-end',
              }}
            >
              <Box
                sx={{
                  width: '100%',
                  height: count > 0 ? Math.max(4, Math.round((count / maxHour) * 100)) : 2,
                  bgcolor: count > 0 ? 'primary.main' : 'action.disabledBackground',
                  borderRadius: '3px 3px 0 0',
                }}
              />
            </Box>
          ))}
        </Stack>
        <Stack direction="row" spacing={0.5} sx={{ mt: 0.75 }}>
          {byHour.map((_, hour) => (
            <Box
              key={hour}
              sx={{
                flex: 1,
                minWidth: 0,
                height: 18,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                overflow: 'visible',
              }}
            >
              {hour % 3 === 0 && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ fontSize: 10, lineHeight: 1, whiteSpace: 'nowrap' }}
                >
                  {fmtHourShort(hour)}
                </Typography>
              )}
            </Box>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}

interface SuspiciousReportsSectionProps {
  reports: SuspiciousReport[];
  isAdmin: boolean;
  phone: boolean;
  showEmpty?: boolean;
  onOpenByCode?: (code: string) => void;
  onResolve: (id: number) => void;
}

/** Suspicious activity reports section for both phone and desktop admin views. */
export function SuspiciousReportsSection({
  reports, isAdmin, phone, showEmpty = false, onOpenByCode, onResolve,
}: SuspiciousReportsSectionProps) {
  const openCount = reports.filter((r) => r.status === 'open').length;
  if (phone) {
    if (!reports.length) {
      if (!showEmpty) return null;
      return (
        <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
          <Stack spacing={0.5}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Suspicious Activity Reports</Typography>
            <Typography variant="body2" color="text.secondary">No suspicious activity reports.</Typography>
          </Stack>
        </Paper>
      );
    }
    return (
      <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <Stack spacing={1.25}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Suspicious Activity Reports</Typography>
            <Chip size="small" color={openCount > 0 ? 'error' : 'default'} label={`${openCount} open`} />
          </Stack>
          {reports.slice(0, 20).map((rep) => (
            <Paper key={rep.id} elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
              <Stack spacing={0.75}>
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    Unit {rep.directoryCode}{rep.residentName ? ` · ${rep.residentName}` : ''}
                  </Typography>
                  <Chip size="small" color={rep.status === 'open' ? 'error' : 'success'} label={rep.status} />
                </Stack>
                <Typography variant="caption" color="text.secondary">{fmtTime(rep.createdAt)} · {rep.txSummary}</Typography>
                {rep.note && <Typography variant="caption">{rep.note}</Typography>}
                {isAdmin && rep.status === 'open' && (
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => onResolve(rep.id)}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    Resolve
                  </Button>
                )}
              </Stack>
            </Paper>
          ))}
        </Stack>
      </Paper>
    );
  }
  if (!reports.length) {
    if (!showEmpty) return null;
    return (
      <Card>
        <CardContent>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Typography variant="h6">Suspicious activity reports</Typography>
              <Chip size="small" label="0 open" />
            </Stack>
            <Typography variant="body2" color="text.secondary">No suspicious activity reports.</Typography>
          </Stack>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6">Suspicious activity reports</Typography>
            <Chip size="small" color={openCount > 0 ? 'error' : 'default'} label={`${openCount} open`} />
          </Stack>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Reported</TableCell>
                  <TableCell>Unit</TableCell>
                  <TableCell>Transaction</TableCell>
                  <TableCell>Note</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {reports.slice(0, 20).map((rep) => (
                  <TableRow key={rep.id}>
                    <TableCell>{fmtTime(rep.createdAt)}</TableCell>
                    <TableCell>
                      {onOpenByCode ? (
                        <Link
                          component="button"
                          type="button"
                          onClick={() => onOpenByCode(rep.directoryCode)}
                          sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                        >
                          {rep.directoryCode}{rep.residentName ? ` · ${rep.residentName}` : ''}
                        </Link>
                      ) : (
                        <>{rep.directoryCode}{rep.residentName ? ` · ${rep.residentName}` : ''}</>
                      )}
                    </TableCell>
                    <TableCell>{rep.txSummary}</TableCell>
                    <TableCell>{rep.note || '—'}</TableCell>
                    <TableCell>
                      <Chip size="small" color={rep.status === 'open' ? 'error' : 'success'} label={rep.status} />
                    </TableCell>
                    <TableCell>
                      {isAdmin && rep.status === 'open' && (
                        <Button size="small" variant="outlined" onClick={() => onResolve(rep.id)}>Resolve</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Stack>
      </CardContent>
    </Card>
  );
}

interface ResidentRequestsSectionProps {
  requests: ResidentRequest[];
  readOnly: boolean;
  phone: boolean;
  showEmpty?: boolean;
  onOpenByCode?: (code: string) => void;
  onReview: (id: number, decision: 'approved' | 'rejected') => void;
}

/** Resident change requests section for both phone and desktop admin views. */
export function ResidentRequestsSection({
  requests, readOnly, phone, showEmpty = false, onOpenByCode, onReview,
}: ResidentRequestsSectionProps) {
  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  if (phone) {
    if (!requests.length) {
      if (!showEmpty) return null;
      return (
        <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
          <Stack spacing={0.5}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Resident Requests</Typography>
            <Typography variant="body2" color="text.secondary">No resident change requests.</Typography>
          </Stack>
        </Paper>
      );
    }
    return (
      <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <Stack spacing={1.25}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Resident Requests</Typography>
            <Chip size="small" color={pendingCount > 0 ? 'warning' : 'default'} label={`${pendingCount} pending`} />
          </Stack>
          {requests.slice(0, 20).map((req) => (
            <Paper key={req.id} elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
              <Stack spacing={0.75}>
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    Unit {req.directoryCode}{req.residentName ? ` · ${req.residentName}` : ''} · {req.kind}
                  </Typography>
                  <Chip
                    size="small"
                    color={req.status === 'approved' ? 'success' : req.status === 'rejected' ? 'error' : 'warning'}
                    label={req.status}
                  />
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {fmtTime(req.createdAt)}
                  {typeof req.payload?.phone === 'string' && req.payload.phone ? ` · Phone: ${req.payload.phone}` : ''}
                </Typography>
                {req.note && <Typography variant="caption" color="text.secondary">{req.note}</Typography>}
                {!readOnly && req.status === 'pending' && (
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="outlined"
                      color="inherit"
                      onClick={() => onReview(req.id, 'rejected')}
                      sx={{ flex: 1 }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => onReview(req.id, 'approved')}
                      sx={{ flex: 1 }}
                    >
                      Approve
                    </Button>
                  </Stack>
                )}
              </Stack>
            </Paper>
          ))}
        </Stack>
      </Paper>
    );
  }
  if (!requests.length) {
    if (!showEmpty) return null;
    return (
      <Card>
        <CardContent>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Typography variant="h6">Resident change requests</Typography>
              <Chip size="small" label="0 pending" />
            </Stack>
            <Typography variant="body2" color="text.secondary">No resident change requests.</Typography>
          </Stack>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6">Resident change requests</Typography>
            <Chip size="small" color={pendingCount > 0 ? 'warning' : 'default'} label={`${pendingCount} pending`} />
          </Stack>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Submitted</TableCell>
                  <TableCell>Unit</TableCell>
                  <TableCell>Request</TableCell>
                  <TableCell>Details</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {requests.slice(0, 20).map((req) => (
                  <TableRow key={req.id}>
                    <TableCell>{fmtTime(req.createdAt)}</TableCell>
                    <TableCell>
                      {onOpenByCode ? (
                        <Link
                          component="button"
                          type="button"
                          onClick={() => onOpenByCode(req.directoryCode)}
                          sx={{ verticalAlign: 'baseline', textAlign: 'left' }}
                        >
                          {req.directoryCode}{req.residentName ? ` · ${req.residentName}` : ''}
                        </Link>
                      ) : (
                        <>{req.directoryCode}{req.residentName ? ` · ${req.residentName}` : ''}</>
                      )}
                    </TableCell>
                    <TableCell><Chip size="small" variant="outlined" label={req.kind} /></TableCell>
                    <TableCell>
                      {typeof req.payload?.phone === 'string' && req.payload.phone ? `Phone: ${req.payload.phone} ` : ''}
                      {req.note || '—'}
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        color={req.status === 'approved' ? 'success' : req.status === 'rejected' ? 'error' : 'warning'}
                        label={req.status}
                      />
                    </TableCell>
                    <TableCell>
                      {!readOnly && req.status === 'pending' && (
                        <Stack direction="row" spacing={1}>
                          <Button size="small" variant="outlined" color="success" onClick={() => onReview(req.id, 'approved')}>Approve</Button>
                          <Button size="small" variant="outlined" color="error" onClick={() => onReview(req.id, 'rejected')}>Reject</Button>
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Stack>
      </CardContent>
    </Card>
  );
}
