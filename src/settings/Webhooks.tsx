/**
 * @module web/ui/settings/Webhooks
 *
 * System Settings section for managing per-gate outbound webhooks, testing delivery, and viewing recent delivery results.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Checkbox, TextField } from 'material/react';
import type { WebhookDelivery, WebhookEvent, WebhookInfo } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { usePhone } from '../phone.ts';
import {
  Alert,
  DataTable,
  FieldRow,
  Inline,
  Stack,
  StatusChip,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  usePageDisabled,
  type StatusChipTone,
} from '../ui/index.ts';

interface WebhooksCardProps {
  gapi: GateApi;
}

const DEFAULT_EVENTS: WebhookEvent[] = [
  'send.completed',
  'send.failed',
  'relay.changed',
  'pull.completed',
];

function deliveryTone(status: WebhookDelivery['status']): StatusChipTone {
  if (status === 'sent') return 'success';
  if (status === 'failed') return 'error';
  return 'warning';
}

/**
 * Outbound Webhooks management section (admin-only, flat inside System Settings accordion).
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @returns Rendered React element.
 */
export function WebhooksCard({ gapi }: WebhooksCardProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const [webhooks, setWebhooks] = useState<WebhookInfo[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [available, setAvailable] = useState<WebhookEvent[]>(DEFAULT_EVENTS);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEvent[]>(DEFAULT_EVENTS);
  const [newSecret, setNewSecret] = useState('');
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const reqId = useRef(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const reply = await gapi<{
        webhooks: WebhookInfo[];
        deliveries: WebhookDelivery[];
        availableEvents: WebhookEvent[];
      }>('GET', '/webhooks');
      if (reqId.current !== id) return;
      setWebhooks(reply.webhooks);
      setDeliveries(reply.deliveries);
      setAvailable(reply.availableEvents);
      setError('');
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => {
      reqId.current += 1;
    };
  }, [load]);

  const toggleEvent = (event: WebhookEvent) => {
    setEvents((cur) => (cur.includes(event) ? cur.filter((e) => e !== event) : [...cur, event]));
  };

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setInfo('');
    setError('');
    setNewSecret('');
    try {
      const reply = await gapi<{ webhook: WebhookInfo; secret: string }>('POST', '/webhooks', {
        name,
        url,
        events,
      });
      setNewSecret(reply.secret);
      setName('');
      setUrl('');
      await load();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  async function toggleEnabled(hook: WebhookInfo) {
    setBusy(true);
    setError('');
    try {
      await gapi('PUT', `/webhooks/${encodeURIComponent(hook.id)}`, { enabled: !hook.enabled });
      await load();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  async function testHook(hook: WebhookInfo) {
    setBusy(true);
    setError('');
    setInfo(`Testing "${hook.name}"…`);
    try {
      const res = await gapi<{ ok: boolean; status: number; error?: string }>(
        'POST',
        `/webhooks/${encodeURIComponent(hook.id)}/test`,
        {},
      );
      setInfo(`Test "${hook.name}": HTTP ${res.status} OK`);
    } catch (err) {
      setInfo('');
      setError(`Test "${hook.name}" failed: ${errorText(err)}`);
    }
    setBusy(false);
  }

  async function remove(hook: WebhookInfo) {
    if (
      !(await confirm({
        title: `Delete webhook "${hook.name}"?`,
        action: 'Delete',
        color: 'red',
        body: 'Stops sending events to this URL and deletes its delivery log.',
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      await gapi('DELETE', `/webhooks/${encodeURIComponent(hook.id)}`);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(newSecret);
      setError('');
      setInfo('Signing secret copied.');
    } catch {
      setError('Copy failed: select the signing secret and copy it.');
    }
  }

  const disabled = busy || pageDisabled;

  return (
    <Stack gap={16}>
      {dialog}
      <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
        Outbound webhooks
      </Typography>
      <Typography variant="bodyMedium" tone="muted">
        Send HMAC-SHA256 signed JSON notifications (<code>X-DoorKing-Signature</code>) to Slack,
        Home Assistant, or your own HTTPS endpoint when pulls, sends, or live relay changes happen.
      </Typography>
      {newSecret && (
        <Alert severity="success">
          <Stack gap={8}>
            <Typography variant="bodyMedium">
              Webhook signing secret (shown once — copy it now):
            </Typography>
            <code
              style={{
                display: 'block',
                wordBreak: 'break-all',
                userSelect: 'all',
                fontFamily: 'monospace',
              }}
            >
              {newSecret}
            </code>
            <Inline gap={8}>
              <Button
                size="s"
                variant="filled"
                disabled={pageDisabled}
                onClick={() => {
                  void copySecret();
                }}
              >
                Copy
              </Button>
              <Button size="s" variant="tonal" onClick={() => setNewSecret('')}>
                Dismiss
              </Button>
            </Inline>
          </Stack>
        </Alert>
      )}
      {info && (
        <Typography variant="bodyMedium" tone="muted">
          {info}
        </Typography>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {webhooks.length > 0 && (
        <TableContainer embedded>
          <DataTable>
            <TableHead>
              <TableRow>
                <TableCell header>Name</TableCell>
                <TableCell header>URL</TableCell>
                <TableCell header>Events</TableCell>
                <TableCell header>Status</TableCell>
                <TableCell header />
              </TableRow>
            </TableHead>
            <TableBody>
              {webhooks.map((hook) => (
                <TableRow key={hook.id}>
                  <TableCell label="Name">{hook.name}</TableCell>
                  <TableCell label="URL">
                    <Typography as="span" variant="labelSmall" style={{ wordBreak: 'break-all' }}>
                      {hook.url}
                    </Typography>
                  </TableCell>
                  <TableCell label="Events">
                    <Typography as="span" variant="labelSmall">
                      {hook.events.join(', ')}
                    </Typography>
                  </TableCell>
                  <TableCell label="Status">
                    <StatusChip
                      size="sm"
                      label={hook.enabled ? 'On' : 'Off'}
                      tone={hook.enabled ? 'success' : 'neutral'}
                    />
                  </TableCell>
                  <TableCell>
                    <Inline gap={8} wrap>
                      <Button
                        size="s"
                        variant="tonal"
                        disabled={disabled}
                        onClick={() => {
                          void testHook(hook);
                        }}
                      >
                        Test
                      </Button>
                      <Button
                        size="s"
                        variant="tonal"
                        disabled={disabled}
                        onClick={() => {
                          void toggleEnabled(hook);
                        }}
                      >
                        {hook.enabled ? 'Pause' : 'Enable'}
                      </Button>
                      <Button
                        size="s"
                        variant="tonal"
                        className="dk-tone-error"
                        disabled={disabled}
                        onClick={() => {
                          void remove(hook);
                        }}
                      >
                        Delete
                      </Button>
                    </Inline>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        </TableContainer>
      )}
      <form
        onSubmit={(event) => {
          void add(event);
        }}
      >
        <Stack gap={12}>
          <Inline gap={12} wrap align="center">
            <TextField
              variant="filled"
              density={phone ? 'default' : 'compact'}
              placeholder="Name (e.g. Home Assistant)"
              value={name}
              required
              disabled={disabled}
              aria-label="Webhook name"
              onInput={(e) => setName(e.detail.value)}
              style={{ flex: '1 1 180px' }}
            />
            <TextField
              variant="filled"
              density={phone ? 'default' : 'compact'}
              placeholder="https://example.com/webhook"
              value={url}
              required
              disabled={disabled}
              aria-label="Webhook URL"
              onInput={(e) => setUrl(e.detail.value)}
              style={{ flex: '2 1 280px' }}
            />
            <Button type="submit" variant="filled" disabled={disabled || !events.length}>
              Add webhook
            </Button>
          </Inline>
          <Inline gap={16} wrap>
            {available.map((event) => (
              <FieldRow
                key={event}
                disabled={disabled}
                control={
                  <Checkbox
                    checked={events.includes(event)}
                    disabled={disabled}
                    onChange={() => toggleEvent(event)}
                  />
                }
                label={event}
              />
            ))}
          </Inline>
        </Stack>
      </form>
      {deliveries.length > 0 && (
        <Stack gap={8}>
          <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
            Recent deliveries
          </Typography>
          <TableContainer embedded>
            <DataTable>
              <TableHead>
                <TableRow>
                  <TableCell header>Time</TableCell>
                  <TableCell header>Event</TableCell>
                  <TableCell header>Status</TableCell>
                  <TableCell header>Details</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {deliveries.slice(0, 10).map((d) => (
                  <TableRow key={d.id}>
                    <TableCell label="Time">{fmtTime(d.createdAt)}</TableCell>
                    <TableCell label="Event">{d.event}</TableCell>
                    <TableCell label="Status">
                      <StatusChip
                        size="sm"
                        tone={deliveryTone(d.status)}
                        label={`${d.status}${d.lastStatus ? ` (${d.lastStatus})` : ''}`}
                      />
                    </TableCell>
                    <TableCell label="Details">
                      <Typography as="span" variant="labelSmall" tone="muted">
                        {d.lastError || `${d.attempts} try`}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
          </TableContainer>
        </Stack>
      )}
    </Stack>
  );
}
