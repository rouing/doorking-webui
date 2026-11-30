/**
 * @module web/ui/panes/AuditSections
 *
 * Extracted chart and resident-report/request cards for the Access Insights dashboard (`Audit.tsx`).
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
  onOpenByCode: (code: string) => void;
  onResolve: (id: number) => void;
}

/** Suspicious activity reports section for both phone and desktop Insights views. */
export function SuspiciousReportsSection({ reports, isAdmin, phone, onOpenByCode, onResolve }: SuspiciousReportsSectionProps) {
  if (phone) {
    const openReports = reports.filter((r) => r.status === 'open');
    if (!openReports.length) return null;
    return (
      <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <Stack spacing={1.25}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Suspicious Activity</Typography>
            <Chip size="small" color="error" label={`${openReports.length} open`} />
          </Stack>
          {openReports.map((rep) => (
            <Paper key={rep.id} elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
              <Stack spacing={0.75}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  Unit {rep.directoryCode}{rep.residentName ? ` · ${rep.residentName}` : ''}
                </Typography>
                <Typography variant="caption" color="text.secondary">{rep.txSummary}</Typography>
                {rep.note && <Typography variant="caption">{rep.note}</Typography>}
                {isAdmin && (
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => onResolve(rep.id)}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    Mark resolved
                  </Button>
                )}
              </Stack>
            </Paper>
          ))}
        </Stack>
      </Paper>
    );
  }
  if (!reports.length) return null;
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6">Suspicious activity reports</Typography>
            <Chip size="small" color="error" label={`${reports.filter((report) => report.status === 'open').length} open`} />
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
                      <Link href="#" onClick={(event) => { event.preventDefault(); onOpenByCode(rep.directoryCode); }}>
                        {rep.directoryCode}{rep.residentName ? ` · ${rep.residentName}` : ''}
                      </Link>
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
  onOpenByCode: (code: string) => void;
  onReview: (id: number, decision: 'approved' | 'rejected') => void;
}

/** Resident change requests section for both phone and desktop Insights views. */
export function ResidentRequestsSection({ requests, readOnly, phone, onOpenByCode, onReview }: ResidentRequestsSectionProps) {
  if (phone) {
    const pendingRequests = requests.filter((r) => r.status === 'pending');
    if (!pendingRequests.length) return null;
    return (
      <Paper elevation={0} sx={{ p: 2, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <Stack spacing={1.25}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Resident Requests</Typography>
            <Chip size="small" color="warning" label={`${pendingRequests.length} pending`} />
          </Stack>
          {pendingRequests.map((req) => (
            <Paper key={req.id} elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
              <Stack spacing={0.75}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  Unit {req.directoryCode}{req.residentName ? ` · ${req.residentName}` : ''} · {req.kind}
                </Typography>
                {req.note && <Typography variant="caption" color="text.secondary">{req.note}</Typography>}
                {!readOnly && (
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
  if (!requests.length) return null;
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6">Resident change requests</Typography>
            <Chip size="small" color="warning" label={`${requests.filter((request) => request.status === 'pending').length} pending`} />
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
                      <Link href="#" onClick={(event) => { event.preventDefault(); onOpenByCode(req.directoryCode); }}>
                        {req.directoryCode}{req.residentName ? ` · ${req.residentName}` : ''}
                      </Link>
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
