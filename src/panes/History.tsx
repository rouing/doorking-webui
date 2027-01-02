import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Button, Dialog, Divider, LoadingIndicator } from 'material/react';
import type {
  AlertCategory,
  HistoryEvent,
  HistoryReply,
  OutboxEmailInfo,
  PullArchiveEntry,
  SendChange,
} from '../types.ts';
import { ALERT_CATEGORIES } from '../lib/shared.ts';
import { errorText, TRANSFER_TIMEOUT_MS, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { usePhone } from '../phone.ts';
import { LoginAuditCard } from '../settings/PortalAdminCards.tsx';
import { DormantValuesNote } from '../settings/DormantValuesNote.tsx';
import {
  Accordion,
  Alert,
  DataTable,
  Inline,
  InteractiveRow,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';
import { ChangesDiffTable } from './ChangesDiffTable.tsx';

export const ACTIONS: Record<string, string> = {
  change: 'Change',
  revert: 'Revert',
  pull: 'Pull',
  send: 'Send',
  relay: 'Relay',
  camera: 'Camera',
  access: 'Users',
  login: 'Gate login',
  apikey: 'API key',
  webhook: 'Webhook',
  bridge: 'Bridge device',
  note: 'Note',
};

const EMAIL_CATEGORY_LABELS = Object.fromEntries(
  ALERT_CATEGORIES.map((c) => [c.key, c.label]),
) as Partial<Record<AlertCategory, string>>;

const EMAIL_STATUS_MAP: Record<string, { label: string; tone: StatusChipTone }> = {
  sent: { label: 'Sent', tone: 'success' },
  queued: { label: 'Queued', tone: 'warning' },
  retrying: { label: 'Retrying', tone: 'warning' },
  pending: { label: 'Retrying', tone: 'warning' },
  failed: { label: 'Failed', tone: 'error' },
};

const DETAIL_CHANGE_TONE: Record<string, StatusChipTone> = {
  added: 'success',
  removed: 'error',
};

const FAILED_ROW_BG =
  'color-mix(in srgb, var(--mtrl-sys-color-error) 14%, var(--mtrl-sys-color-surface-container-low))';

function emailStatusMeta(status: string): { label: string; tone: StatusChipTone } {
  const norm = status.trim().toLowerCase();
  return EMAIL_STATUS_MAP[norm] ?? { label: status || 'Unknown', tone: 'neutral' };
}

function emailCategoryLabel(email: OutboxEmailInfo): string {
  if (email.category) {
    const mapped = EMAIL_CATEGORY_LABELS[email.category as AlertCategory];
    if (mapped) return mapped;
    return email.category;
  }
  return email.kind || 'Email';
}

interface EmailLogBodyProps {
  loading: boolean;
  emailEnabled: boolean | null;
  emails: OutboxEmailInfo[];
  phone: boolean;
}

function EmailLogBody({ loading, emailEnabled, emails, phone }: EmailLogBodyProps): ReactNode {
  if (loading && emailEnabled === null && emails.length === 0) {
    return (
      <Inline gap={12} align="center">
        <LoadingIndicator size={18} aria-label="Loading email delivery log" />
        <Typography variant="bodyMedium" tone="muted">
          Loading email log…
        </Typography>
      </Inline>
    );
  }
  if (emailEnabled === false && emails.length === 0) {
    return (
      <Typography variant="bodyMedium" tone="muted">
        SMTP email delivery is not configured on this server.
      </Typography>
    );
  }
  if (emails.length === 0) {
    return (
      <Typography variant="bodyMedium" tone="muted">
        No gate emails recorded yet.
      </Typography>
    );
  }
  if (phone) {
    return (
      <Stack gap={8}>
        {emails.map((entry) => {
          const status = emailStatusMeta(entry.status);
          const timestamp = fmtTime(entry.sentAt || entry.createdAt);
          return (
            <Surface key={entry.id} level={2} radius="md" pad={12}>
              <Stack gap={4}>
                <Inline gap={8} wrap align="center" justify="space-between">
                  <Typography
                    variant="titleSmall"
                    style={{ fontWeight: 600, wordBreak: 'break-all' }}
                  >
                    {entry.to}
                  </Typography>
                  <StatusChip size="sm" tone={status.tone} label={status.label} />
                </Inline>
                <Typography variant="bodyMedium">{entry.subject}</Typography>
                <Inline gap={6} wrap align="center">
                  <StatusChip size="sm" label={emailCategoryLabel(entry)} />
                  <Typography as="span" variant="bodySmall" tone="muted">
                    {timestamp}
                  </Typography>
                </Inline>
                {entry.error && (
                  <Typography variant="bodySmall" tone="error" style={{ wordBreak: 'break-word' }}>
                    {entry.error}
                  </Typography>
                )}
              </Stack>
            </Surface>
          );
        })}
      </Stack>
    );
  }
  return (
    <Surface level={2} radius="md" style={{ overflowX: 'auto' }}>
      <DataTable>
        <TableHead style={{ backgroundColor: 'transparent' }}>
          <TableRow>
            <TableCell header>Time</TableCell>
            <TableCell header>Recipient</TableCell>
            <TableCell header>Category</TableCell>
            <TableCell header>Subject</TableCell>
            <TableCell header>Status</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {emails.map((entry) => {
            const status = emailStatusMeta(entry.status);
            const timestamp = fmtTime(entry.sentAt || entry.createdAt);
            return (
              <TableRow key={entry.id}>
                <TableCell label="Time" style={{ whiteSpace: 'nowrap' }}>
                  <Typography as="span" variant="bodySmall" tone="muted">
                    {timestamp}
                  </Typography>
                </TableCell>
                <TableCell label="Recipient" style={{ wordBreak: 'break-all' }}>
                  <Typography as="span" variant="bodyMedium">
                    {entry.to}
                  </Typography>
                </TableCell>
                <TableCell label="Category">
                  <StatusChip size="sm" label={emailCategoryLabel(entry)} />
                </TableCell>
                <TableCell label="Subject">
                  <Typography as="span" variant="bodyMedium">
                    {entry.subject}
                  </Typography>
                </TableCell>
                <TableCell label="Status">
                  <Stack gap={4} align="flex-start">
                    <StatusChip size="sm" tone={status.tone} label={status.label} />
                    {entry.error && (
                      <Typography
                        as="span"
                        variant="bodySmall"
                        tone="error"
                        style={{ wordBreak: 'break-word', maxWidth: 260 }}
                      >
                        {entry.error}
                      </Typography>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </DataTable>
    </Surface>
  );
}

function EmailDeliveryLogCard({ gapi }: { gapi: GateApi }) {
  const phone = usePhone();
  const [expanded, setExpanded] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState<boolean | null>(null);
  const [emails, setEmails] = useState<OutboxEmailInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    try {
      const reply = await gapi<{ emailEnabled: boolean; emails: OutboxEmailInfo[] }>(
        'GET',
        '/emails?limit=50',
      );
      if (reqId.current !== id) return;
      setEmailEnabled(reply.emailEnabled);
      setEmails(reply.emails || []);
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi]);

  useEffect(() => {
    reqId.current++;
    setEmails([]);
    setEmailEnabled(null);
    setError('');
  }, [gapi]);

  useEffect(() => {
    if (expanded) void load();
  }, [expanded, load]);

  return (
    <Accordion
      expanded={expanded}
      onChange={setExpanded}
      summary={
        <Typography as="h2" variant="titleMedium" style={{ fontWeight: 500 }}>
          Email delivery log{emails.length > 0 ? ` (${emails.length})` : ''}
        </Typography>
      }
    >
      <Stack gap={12}>
        <Inline gap={12} wrap align="center" justify="space-between">
          <Typography variant="bodyMedium" tone="muted">
            Recent gate alert and notification emails sent from this server (up to 50 most recent).
          </Typography>
          <Button
            size="s"
            variant="tonal"
            disabled={loading}
            onClick={() => {
              void load();
            }}
          >
            Refresh
          </Button>
        </Inline>
        {error && <Alert severity="error">{error}</Alert>}
        <EmailLogBody loading={loading} emailEnabled={emailEnabled} emails={emails} phone={phone} />
      </Stack>
    </Accordion>
  );
}

const EVENTS_PAGE = 20;

interface HistoryEventCardProps {
  entry: HistoryEvent;
  expanded: boolean;
  readOnly: boolean;
  onToggle: () => void;
  onRevert: () => void;
}

function HistoryEventCard({
  entry,
  expanded,
  readOnly,
  onToggle,
  onRevert,
}: HistoryEventCardProps) {
  const details = entry.details || [];
  const notes = entry.notes || [];
  const failed = entry.result === 'failed';
  const showRevert = !entry.revertedBy && entry.revertible && !readOnly;
  const rowStyle: CSSProperties = {
    backgroundColor: failed ? FAILED_ROW_BG : undefined,
    opacity: entry.revertedBy ? 0.72 : 1,
    overflow: 'hidden',
  };

  const summaryContent = (
    <Stack as="span" gap={6} style={{ width: '100%' }}>
      <Typography as="span" variant="titleSmall" style={{ fontWeight: 600 }}>
        {entry.summary || ACTIONS[entry.action] || entry.action}
      </Typography>
      <Inline as="span" gap={6} wrap align="center">
        <StatusChip size="sm" tone="primary" label={ACTIONS[entry.action] || entry.action} />
        {entry.user && <StatusChip size="sm" label={entry.user} />}
        <StatusChip size="sm" label={fmtTime(entry.time)} />
        {entry.result === 'done' && <StatusChip size="sm" tone="success" label="OK" />}
        {failed && <StatusChip size="sm" tone="error" label="Failed" />}
        {entry.revertedBy && (
          <StatusChip
            size="sm"
            tone="warning"
            label={`Reverted by ${entry.revertedBy.user}`}
            title={`${entry.revertedBy.user} · ${fmtTime(entry.revertedBy.time)}`}
          />
        )}
        {details.length > 0 && (
          <StatusChip
            size="sm"
            label={
              expanded
                ? 'Hide changes'
                : `${details.length} detail${details.length === 1 ? '' : 's'}`
            }
          />
        )}
      </Inline>
      {failed && entry.error && (
        <Typography as="span" variant="bodySmall" tone="error">
          {entry.error}
        </Typography>
      )}
    </Stack>
  );

  return (
    <Surface level={1} radius="md" pad={0} style={rowStyle}>
      <Inline
        gap={8}
        align="center"
        justify="space-between"
        style={{ paddingRight: showRevert ? 16 : 0 }}
      >
        {details.length > 0 ? (
          <InteractiveRow
            aria-expanded={expanded}
            onClick={onToggle}
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: 'column',
              alignItems: 'stretch',
              padding: 16,
              borderRadius: expanded ? 0 : undefined,
            }}
          >
            {summaryContent}
          </InteractiveRow>
        ) : (
          <div style={{ flex: 1, minWidth: 0, padding: 16 }}>{summaryContent}</div>
        )}
        {showRevert && (
          <div style={{ flexShrink: 0 }}>
            <Button size="s" variant="tonal" onClick={onRevert}>
              Revert
            </Button>
          </div>
        )}
      </Inline>
      {notes.length > 0 && (
        <div style={{ padding: '0 16px 16px' }}>
          <DormantValuesNote notes={notes} />
        </div>
      )}
      {expanded && (
        <>
          <Divider />
          <Stack gap={8} style={{ padding: 16 }}>
            {details.map((detail) => (
              <Surface key={detail.key + detail.label} level={2} radius="md" pad={10}>
                <Stack gap={6}>
                  <Inline gap={6} wrap align="center">
                    <Typography variant="bodyMedium" style={{ fontWeight: 600 }}>
                      {detail.label}
                    </Typography>
                    {detail.change && detail.change !== 'changed' && (
                      <StatusChip
                        size="sm"
                        tone={DETAIL_CHANGE_TONE[detail.change] ?? 'neutral'}
                        label={detail.change}
                      />
                    )}
                  </Inline>
                  {detail.fields.length > 0 && (
                    <Stack gap={4}>
                      {detail.fields.map((field, i) => (
                        <Typography key={i} variant="bodySmall" tone="muted">
                          <strong>{field.field}:</strong> {field.from || '—'} →{' '}
                          <strong>{field.to || '—'}</strong>
                        </Typography>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Surface>
            ))}
          </Stack>
        </>
      )}
    </Surface>
  );
}

interface HistoryProps {
  gapi: GateApi;
  onReverted: () => void;
}

/**
 * The gate's events (newest first) and archived pulls rendered as compact pill-driven bubble cards.
 * Events with change details expand inline on click; Revert sits on the right and undoes in the working copy only.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function History({ gapi, onReverted }: HistoryProps) {
  const readOnly = useReadOnly();
  const isAdmin = useIsAdmin();
  const phone = usePhone();
  const [history, setHistory] = useState<HistoryReply | null>(null);
  const [pulls, setPulls] = useState<PullArchiveEntry[]>([]);
  const [diffView, setDiffView] = useState<{
    pull: PullArchiveEntry;
    changes: SendChange[];
  } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(EVENTS_PAGE);
  const [info, setInfo] = useState('Loading…');
  const [error, setError] = useState('');
  const [archiveWarning, setArchiveWarning] = useState('');
  const reqId = useRef(0);
  const [dialog, confirm] = useConfirm();

  useBackLayer(diffView !== null, () => setDiffView(null));

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setInfo('Loading…');
    setError('');
    setArchiveWarning('');
    try {
      const [historyRes, archiveRes] = await Promise.allSettled([
        gapi<HistoryReply>('GET', '/history'),
        gapi<{ pulls: PullArchiveEntry[] }>('GET', '/pull-archive'),
      ]);
      if (reqId.current !== id) return;
      if (historyRes.status === 'rejected') throw historyRes.reason;
      const reply = historyRes.value;
      setHistory(reply);
      if (archiveRes.status === 'fulfilled') {
        setPulls(archiveRes.value.pulls);
      }
      if (archiveRes.status === 'rejected') {
        setPulls([]);
        setArchiveWarning(`Past pulls unavailable: ${errorText(archiveRes.reason)}`);
      }
      setShown(EVENTS_PAGE);
      setInfo(
        `${reply.events.length} event${reply.events.length === 1 ? '' : 's'}, most recent first`,
      );
    } catch (err) {
      if (reqId.current !== id) return;
      setInfo('');
      setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    void load();
  }, [load]);

  async function previewPull(pull: PullArchiveEntry) {
    setError('');
    try {
      const reply = await gapi<{ pull: PullArchiveEntry; changes: SendChange[] }>(
        'GET',
        `/pull-archive/${pull.id}/diff`,
      );
      setDiffView(reply);
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function restorePull(pull: PullArchiveEntry) {
    if (
      !(await confirm({
        title: `Restore pull from ${fmtTime(pull.pulledAt)}?`,
        action: 'Restore to working copy',
        color: 'red',
        body: 'This replaces the working copy with this archived pull. The physical gate is not changed until you Send to gate, and this restore can be reverted in History.',
      }))
    )
      return;
    setError('');
    try {
      await gapi(
        'POST',
        `/pull-archive/${pull.id}/restore`,
        {},
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      setDiffView(null);
      await load();
      setInfo(`Restored pull #${pull.id} into the working copy. Review it, then Send to gate.`);
      onReverted();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function revert(event: HistoryEvent) {
    if (
      !(await confirm({
        title: `Revert "${event.summary}"?`,
        action: 'Revert',
        body: 'This undoes the change in the working copy. The gate is not changed until you Send to gate.',
      }))
    )
      return;
    setError('');
    try {
      await gapi('POST', `/history/${encodeURIComponent(event.id)}/revert`, {});
      await load();
      setInfo('Reverted in the working copy. Review it, then Send to gate.');
      onReverted();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const events = history?.events || [];
  const visibleEvents = events.slice(0, shown);

  return (
    <Stack gap={phone ? 12 : 16}>
      {dialog}
      {!phone && (
        <Typography as="h1" variant="headlineSmall">
          History
        </Typography>
      )}
      {!phone && (
        <Typography variant="bodyMedium" tone="muted">
          Pulls, sends, live relay changes and working-copy changes for this gate. Tap an event with
          changes to inspect details. <strong>Revert</strong> undoes a change in the working copy
          only; review it, then use Send to gate.
        </Typography>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {archiveWarning && <Alert severity="warning">{archiveWarning}</Alert>}

      {pulls.length > 0 && (
        <Accordion
          summary={
            <Typography as="h2" variant="titleMedium" style={{ fontWeight: 500 }}>
              Past pulls ({pulls.length})
            </Typography>
          }
        >
          <Stack gap={10}>
            {!phone && (
              <Typography variant="bodyMedium" tone="muted">
                Up to 50 distinct residents pulls are archived per gate. Compare any past pull
                against your current working copy, or restore it to the working copy (nothing
                touches the gate until Send to gate).
              </Typography>
            )}
            <Stack gap={8}>
              {pulls.map((pull) => (
                <Surface key={pull.id} level={2} radius="md" pad={12}>
                  <Inline gap={12} wrap align="center" justify="space-between">
                    <Inline gap={6} wrap align="center">
                      <StatusChip size="sm" label={fmtTime(pull.pulledAt)} />
                      <StatusChip size="sm" label={pull.actor} />
                      <StatusChip size="sm" label={`${pull.residentsCount} entries`} />
                      <StatusChip size="sm" label={`${pull.cardsCount} cards`} />
                    </Inline>
                    <Inline gap={8} style={{ flexShrink: 0, marginLeft: 'auto' }}>
                      <Button size="s" variant="tonal" onClick={() => previewPull(pull)}>
                        Compare
                      </Button>
                      {!readOnly && (
                        <Button size="s" variant="tonal" onClick={() => restorePull(pull)}>
                          Restore
                        </Button>
                      )}
                    </Inline>
                  </Inline>
                </Surface>
              ))}
            </Stack>
          </Stack>
        </Accordion>
      )}

      {isAdmin && <LoginAuditCard gapi={gapi} />}
      {isAdmin && <EmailDeliveryLogCard gapi={gapi} />}

      <Stack gap={phone ? 10 : 12}>
        {!phone && (
          <Inline gap={12} wrap align="center" justify="space-between">
            <Inline gap={8} align="center">
              <Typography as="h2" variant="titleLarge">
                Events
              </Typography>
              {info && <StatusChip size="sm" label={info} />}
            </Inline>
            <Button size="s" variant="tonal" onClick={load}>
              Refresh
            </Button>
          </Inline>
        )}
        {!events.length ? (
          <Surface level={1} radius="md" pad={16}>
            <Typography variant="bodyMedium" tone="muted">
              No history events yet.
            </Typography>
          </Surface>
        ) : (
          <Stack gap={10}>
            {visibleEvents.map((entry) => {
              const details = entry.details || [];
              const expanded = open === entry.id && details.length > 0;
              return (
                <HistoryEventCard
                  key={entry.id}
                  entry={entry}
                  expanded={expanded}
                  readOnly={readOnly}
                  onToggle={() => setOpen(expanded ? null : entry.id)}
                  onRevert={() => revert(entry)}
                />
              );
            })}
            {events.length > shown && (
              <Inline gap={12} align="center" style={{ paddingTop: 4 }}>
                <Button size="s" variant="tonal" onClick={() => setShown((n) => n + EVENTS_PAGE)}>
                  Show {Math.min(EVENTS_PAGE, events.length - shown)} more
                </Button>
                <Typography as="span" variant="bodySmall" tone="muted">
                  Showing {shown} of {events.length}
                </Typography>
              </Inline>
            )}
          </Stack>
        )}
      </Stack>

      <OverlayHost open={diffView !== null}>
        <Dialog
          open
          size="medium"
          className="dk-dialog-wide"
          style={{ '--dk-dialog-max-width': '900px' } as CSSProperties}
          headline={
            diffView ? `Changes to restore pull from ${fmtTime(diffView.pull.pulledAt)}` : ''
          }
          onClose={() => setDiffView(null)}
          actions={
            <>
              <Button variant="text" onClick={() => setDiffView(null)}>
                Close
              </Button>
              {diffView && !readOnly && diffView.changes.length > 0 && (
                <Button
                  variant="filled"
                  className="dk-tone-error"
                  onClick={() => restorePull(diffView.pull)}
                >
                  Restore to working copy
                </Button>
              )}
            </>
          }
        >
          {diffView &&
            (diffView.changes.length === 0 ? (
              <Typography variant="bodyMedium" tone="muted">
                The working copy already matches this pull.
              </Typography>
            ) : (
              <ChangesDiffTable
                changes={diffView.changes}
                fromLabel="Current"
                toLabel="Archived"
                maxHeight={380}
              />
            ))}
        </Dialog>
      </OverlayHost>
    </Stack>
  );
}
