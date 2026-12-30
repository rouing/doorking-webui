/**
 * @module web/ui/panes/AuditSections
 *
 * Extracted chart for Insights (`Audit.tsx`) and resident-report/request review sections used in
 * System Settings → Security & Resident Portal (`PortalAdminCards.tsx`).
 */
import { useState } from 'react';
import { Button } from 'material/react';
import type { ResidentRequest, SuspiciousReport } from '../types.ts';
import { fmtTime } from '../format.ts';
import {
  DataTable,
  Inline,
  Link,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  usePageDisabled,
  type StatusChipTone,
} from '../ui/index.ts';

const PAGE_SIZE = 20;

const REQUEST_STATUS_TONE: Record<ResidentRequest['status'], StatusChipTone> = {
  approved: 'success',
  rejected: 'error',
  pending: 'warning',
};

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

/** 24-hour bar chart of gate events rendered on a level-1 tonal surface. */
export function HourlyActivityChart({ byHour, days, phone }: HourlyActivityChartProps) {
  const maxHour = Math.max(1, ...byHour);
  if (phone) {
    return (
      <Surface level={1} radius="lg" pad={16}>
        <Typography variant="titleMedium" style={{ fontWeight: 500, marginBottom: 12 }}>
          Activity by Hour (0–23)
        </Typography>
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'flex-end',
            height: 88,
            gap: 3,
          }}
        >
          {byHour.map((count, hour) => (
            <div
              key={hour}
              title={`${fmtHourFull(hour)} — ${count} event${count === 1 ? '' : 's'}`}
              style={{
                flex: 1,
                height: `${Math.max(6, Math.round((count / maxHour) * 100))}%`,
                backgroundColor:
                  count === 0
                    ? 'var(--mtrl-sys-color-surface-container-highest)'
                    : 'var(--mtrl-sys-color-primary)',
                borderRadius: '4px 4px 0 0',
              }}
            />
          ))}
        </div>
        <Inline justify="space-between" style={{ marginTop: 8 }}>
          {['12 AM', '6 AM', '12 PM', '6 PM', '11 PM'].map((lbl) => (
            <Typography key={lbl} as="span" variant="labelSmall" tone="muted">
              {lbl}
            </Typography>
          ))}
        </Inline>
      </Surface>
    );
  }
  return (
    <Surface level={1} radius="lg" pad={20}>
      <Stack gap={6}>
        <Typography as="h2" variant="titleLarge">
          Activity by hour of day ({days} days)
        </Typography>
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 4,
            height: 112,
            paddingTop: 8,
            borderBottom: '1px solid var(--mtrl-sys-color-outline-variant)',
          }}
        >
          {byHour.map((count, hour) => (
            <div
              key={hour}
              title={`${fmtHourFull(hour)} — ${count} event${count === 1 ? '' : 's'}`}
              style={{
                flex: 1,
                minWidth: 0,
                height: '100%',
                display: 'flex',
                alignItems: 'flex-end',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: count > 0 ? Math.max(4, Math.round((count / maxHour) * 100)) : 2,
                  backgroundColor:
                    count > 0
                      ? 'var(--mtrl-sys-color-primary)'
                      : 'var(--mtrl-sys-color-surface-container-highest)',
                  borderRadius: '3px 3px 0 0',
                }}
              />
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'row', gap: 4 }}>
          {byHour.map((_, hour) => (
            <div
              key={hour}
              style={{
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
                  as="span"
                  variant="labelSmall"
                  tone="muted"
                  style={{ fontSize: 10, lineHeight: 1, whiteSpace: 'nowrap' }}
                >
                  {fmtHourShort(hour)}
                </Typography>
              )}
            </div>
          ))}
        </div>
      </Stack>
    </Surface>
  );
}

interface SuspiciousReportsSectionProps {
  reports: SuspiciousReport[];
  isAdmin: boolean;
  phone: boolean;
  showEmpty?: boolean;
  cardLevel?: 1 | 2;
  onOpenByCode?: (code: string) => void;
  onResolve: (id: number) => void;
}

/** Suspicious activity reports section for both phone and desktop admin views. */
export function SuspiciousReportsSection({
  reports,
  isAdmin,
  phone,
  showEmpty = false,
  cardLevel = 1,
  onOpenByCode,
  onResolve,
}: SuspiciousReportsSectionProps) {
  const pageDisabled = usePageDisabled();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const openCount = reports.filter((r) => r.status === 'open').length;
  const visibleReports = reports.slice(0, visibleCount);
  const remaining = reports.length - visibleReports.length;
  const showMore =
    remaining > 0 ? (
      <div>
        <Button
          size="s"
          variant="tonal"
          onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
        >
          Show more ({remaining} remaining)
        </Button>
      </div>
    ) : null;
  if (phone) {
    if (!reports.length) {
      if (!showEmpty) return null;
      return (
        <Stack gap={8}>
          <Typography as="h2" variant="titleMedium" style={{ fontWeight: 600 }}>
            Suspicious Activity Reports
          </Typography>
          <Surface level={cardLevel} radius="md" pad={16}>
            <Typography variant="bodyMedium" tone="muted">
              No suspicious activity reports.
            </Typography>
          </Surface>
        </Stack>
      );
    }
    return (
      <Stack gap={10}>
        <Inline gap={8} align="center" justify="space-between">
          <Typography as="h2" variant="titleMedium" style={{ fontWeight: 600 }}>
            Suspicious Activity Reports
          </Typography>
          <StatusChip
            size="sm"
            tone={openCount > 0 ? 'error' : 'neutral'}
            label={`${openCount} open`}
          />
        </Inline>
        {visibleReports.map((rep) => (
          <Surface key={rep.id} level={cardLevel} radius="md" pad={14}>
            <Stack gap={6}>
              <Inline gap={8} align="center" justify="space-between">
                <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                  Unit {rep.directoryCode}
                  {rep.residentName ? ` · ${rep.residentName}` : ''}
                </Typography>
                <StatusChip
                  size="sm"
                  tone={rep.status === 'open' ? 'error' : 'success'}
                  label={rep.status}
                />
              </Inline>
              <Typography variant="bodySmall" tone="muted">
                {fmtTime(rep.createdAt)} · {rep.txSummary}
              </Typography>
              {rep.note && <Typography variant="bodySmall">{rep.note}</Typography>}
              {isAdmin && rep.status === 'open' && (
                <div style={{ alignSelf: 'flex-start' }}>
                  <Button
                    size="s"
                    variant="tonal"
                    disabled={pageDisabled}
                    onClick={() => onResolve(rep.id)}
                  >
                    Resolve
                  </Button>
                </div>
              )}
            </Stack>
          </Surface>
        ))}
        {showMore}
      </Stack>
    );
  }
  if (!reports.length) {
    if (!showEmpty) return null;
    return (
      <Stack gap={8}>
        <Inline gap={8} align="center">
          <Typography as="h2" variant="titleLarge">
            Suspicious activity reports
          </Typography>
          <StatusChip size="sm" label="0 open" />
        </Inline>
        <Surface level={cardLevel} radius="md" pad={16}>
          <Typography variant="bodyMedium" tone="muted">
            No suspicious activity reports.
          </Typography>
        </Surface>
      </Stack>
    );
  }
  return (
    <Stack gap={12}>
      <Inline gap={8} align="center">
        <Typography as="h2" variant="titleLarge">
          Suspicious activity reports
        </Typography>
        <StatusChip
          size="sm"
          tone={openCount > 0 ? 'error' : 'neutral'}
          label={`${openCount} open`}
        />
      </Inline>
      <TableContainer embedded={cardLevel === 2}>
        <DataTable>
          <TableHead>
            <TableRow>
              <TableCell header>Reported</TableCell>
              <TableCell header>Unit</TableCell>
              <TableCell header>Transaction</TableCell>
              <TableCell header>Note</TableCell>
              <TableCell header>Status</TableCell>
              <TableCell header />
            </TableRow>
          </TableHead>
          <TableBody>
            {visibleReports.map((rep) => (
              <TableRow key={rep.id}>
                <TableCell label="Reported">{fmtTime(rep.createdAt)}</TableCell>
                <TableCell label="Unit">
                  {onOpenByCode ? (
                    <Link onClick={() => onOpenByCode(rep.directoryCode)}>
                      {rep.directoryCode}
                      {rep.residentName ? ` · ${rep.residentName}` : ''}
                    </Link>
                  ) : (
                    <>
                      {rep.directoryCode}
                      {rep.residentName ? ` · ${rep.residentName}` : ''}
                    </>
                  )}
                </TableCell>
                <TableCell label="Transaction">{rep.txSummary}</TableCell>
                <TableCell label="Note">{rep.note || '—'}</TableCell>
                <TableCell label="Status">
                  <StatusChip
                    size="sm"
                    tone={rep.status === 'open' ? 'error' : 'success'}
                    label={rep.status}
                  />
                </TableCell>
                <TableCell>
                  {isAdmin && rep.status === 'open' && (
                    <Button
                      size="s"
                      variant="tonal"
                      disabled={pageDisabled}
                      onClick={() => onResolve(rep.id)}
                    >
                      Resolve
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </DataTable>
      </TableContainer>
      {showMore}
    </Stack>
  );
}

interface ResidentRequestsSectionProps {
  requests: ResidentRequest[];
  readOnly: boolean;
  phone: boolean;
  showEmpty?: boolean;
  cardLevel?: 1 | 2;
  onOpenByCode?: (code: string) => void;
  onReview: (id: number, decision: 'approved' | 'rejected') => void;
}

/** Resident change requests section for both phone and desktop admin views. */
export function ResidentRequestsSection({
  requests,
  readOnly,
  phone,
  showEmpty = false,
  cardLevel = 1,
  onOpenByCode,
  onReview,
}: ResidentRequestsSectionProps) {
  const pageDisabled = usePageDisabled();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const visibleRequests = requests.slice(0, visibleCount);
  const remaining = requests.length - visibleRequests.length;
  const showMore =
    remaining > 0 ? (
      <div>
        <Button
          size="s"
          variant="tonal"
          onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
        >
          Show more ({remaining} remaining)
        </Button>
      </div>
    ) : null;
  if (phone) {
    if (!requests.length) {
      if (!showEmpty) return null;
      return (
        <Stack gap={8}>
          <Typography as="h2" variant="titleMedium" style={{ fontWeight: 600 }}>
            Resident Requests
          </Typography>
          <Surface level={cardLevel} radius="md" pad={16}>
            <Typography variant="bodyMedium" tone="muted">
              No resident change requests.
            </Typography>
          </Surface>
        </Stack>
      );
    }
    return (
      <Stack gap={10}>
        <Inline gap={8} align="center" justify="space-between">
          <Typography as="h2" variant="titleMedium" style={{ fontWeight: 600 }}>
            Resident Requests
          </Typography>
          <StatusChip
            size="sm"
            tone={pendingCount > 0 ? 'warning' : 'neutral'}
            label={`${pendingCount} pending`}
          />
        </Inline>
        {visibleRequests.map((req) => (
          <Surface key={req.id} level={cardLevel} radius="md" pad={14}>
            <Stack gap={6}>
              <Inline gap={8} align="center" justify="space-between">
                <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                  Unit {req.directoryCode}
                  {req.residentName ? ` · ${req.residentName}` : ''} · {req.kind}
                </Typography>
                <StatusChip size="sm" tone={REQUEST_STATUS_TONE[req.status]} label={req.status} />
              </Inline>
              <Typography variant="bodySmall" tone="muted">
                {fmtTime(req.createdAt)}
                {typeof req.payload?.phone === 'string' && req.payload.phone
                  ? ` · Phone: ${req.payload.phone}`
                  : ''}
              </Typography>
              {req.note && (
                <Typography variant="bodySmall" tone="muted">
                  {req.note}
                </Typography>
              )}
              {!readOnly && req.status === 'pending' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <Button
                    size="s"
                    variant="tonal"
                    className="dk-btn-full"
                    disabled={pageDisabled}
                    onClick={() => onReview(req.id, 'rejected')}
                  >
                    Reject
                  </Button>
                  <Button
                    size="s"
                    variant="filled"
                    className="dk-btn-full"
                    disabled={pageDisabled}
                    onClick={() => onReview(req.id, 'approved')}
                  >
                    Approve
                  </Button>
                </div>
              )}
            </Stack>
          </Surface>
        ))}
        {showMore}
      </Stack>
    );
  }
  if (!requests.length) {
    if (!showEmpty) return null;
    return (
      <Stack gap={8}>
        <Inline gap={8} align="center">
          <Typography as="h2" variant="titleLarge">
            Resident change requests
          </Typography>
          <StatusChip size="sm" label="0 pending" />
        </Inline>
        <Surface level={cardLevel} radius="md" pad={16}>
          <Typography variant="bodyMedium" tone="muted">
            No resident change requests.
          </Typography>
        </Surface>
      </Stack>
    );
  }
  return (
    <Stack gap={12}>
      <Inline gap={8} align="center">
        <Typography as="h2" variant="titleLarge">
          Resident change requests
        </Typography>
        <StatusChip
          size="sm"
          tone={pendingCount > 0 ? 'warning' : 'neutral'}
          label={`${pendingCount} pending`}
        />
      </Inline>
      <TableContainer embedded={cardLevel === 2}>
        <DataTable>
          <TableHead>
            <TableRow>
              <TableCell header>Submitted</TableCell>
              <TableCell header>Unit</TableCell>
              <TableCell header>Request</TableCell>
              <TableCell header>Details</TableCell>
              <TableCell header>Status</TableCell>
              <TableCell header />
            </TableRow>
          </TableHead>
          <TableBody>
            {visibleRequests.map((req) => (
              <TableRow key={req.id}>
                <TableCell label="Submitted">{fmtTime(req.createdAt)}</TableCell>
                <TableCell label="Unit">
                  {onOpenByCode ? (
                    <Link onClick={() => onOpenByCode(req.directoryCode)}>
                      {req.directoryCode}
                      {req.residentName ? ` · ${req.residentName}` : ''}
                    </Link>
                  ) : (
                    <>
                      {req.directoryCode}
                      {req.residentName ? ` · ${req.residentName}` : ''}
                    </>
                  )}
                </TableCell>
                <TableCell label="Request">
                  <StatusChip size="sm" label={req.kind} />
                </TableCell>
                <TableCell label="Details">
                  {typeof req.payload?.phone === 'string' && req.payload.phone
                    ? `Phone: ${req.payload.phone} `
                    : ''}
                  {req.note || '—'}
                </TableCell>
                <TableCell label="Status">
                  <StatusChip size="sm" tone={REQUEST_STATUS_TONE[req.status]} label={req.status} />
                </TableCell>
                <TableCell>
                  {!readOnly && req.status === 'pending' && (
                    <Inline gap={8}>
                      <Button
                        size="s"
                        variant="tonal"
                        className="dk-tone-success"
                        disabled={pageDisabled}
                        onClick={() => onReview(req.id, 'approved')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="s"
                        variant="tonal"
                        className="dk-tone-error"
                        disabled={pageDisabled}
                        onClick={() => onReview(req.id, 'rejected')}
                      >
                        Reject
                      </Button>
                    </Inline>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </DataTable>
      </TableContainer>
      {showMore}
    </Stack>
  );
}
