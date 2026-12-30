/**
 * @module web/ui/account/ShareInvitesCard
 *
 * Lists pending incoming gate share invitations for the signed-in user (`R-1=B`).
 */
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Button } from 'material/react';
import type { GateShareInvite } from '../types.ts';
import { acceptShareInvite, declineShareInvite, errorText, listMyShareInvites } from '../api.ts';
import { fmtTime, roleLabel } from '../format.ts';
import { isAbortError, useRequestGuard } from '../lib/request-guard.ts';
import { Alert, Inline, Stack, StatusChip, Surface, Typography } from '../ui/index.ts';

/**
 * Displays pending gate share invitations with Accept (step-up handled via `api()`) and Decline actions.
 * Renders nothing when there are no pending invitations and no error/feedback to show.
 */
export function ShareInvitesCard({ onChanged }: { onChanged?: () => void }): ReactElement | null {
  const guard = useRequestGuard();
  const [invites, setInvites] = useState<GateShareInvite[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    const token = guard.begin();
    try {
      const reply = await listMyShareInvites(token.signal);
      if (!token.isCurrent()) return;
      setInvites(reply.invites.filter((inv) => inv.status === 'pending'));
      setLoaded(true);
    } catch (err) {
      if (!token.isCurrent() || isAbortError(err)) return;
      setLoaded(true);
      setFeedback({ severity: 'error', text: `Could not load invitations: ${errorText(err)}` });
    } finally {
      token.done();
    }
  }, [guard]);

  useEffect(() => {
    void load();
  }, [load]);

  const respond = async (invite: GateShareInvite, action: 'accept' | 'decline') => {
    if (busyId !== null) return;
    setBusyId(invite.id);
    setFeedback(null);
    try {
      const unitSuffix = invite.portalCode ? ` (Unit ${invite.portalCode})` : '';
      if (action === 'accept') {
        await acceptShareInvite(invite.id);
        setFeedback({
          severity: 'success',
          text: `Accepted ${roleLabel(invite.role)} access to gate ${invite.phone}${unitSuffix}.`,
        });
      } else {
        await declineShareInvite(invite.id);
        setFeedback({
          severity: 'success',
          text: `Declined invitation for gate ${invite.phone}${unitSuffix}.`,
        });
      }
      setInvites((prev) => prev.filter((item) => item.id !== invite.id));
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusyId(null);
    }
  };

  if (!loaded || (invites.length === 0 && !feedback)) return null;

  return (
    <Surface level={1} pad={20}>
      <Stack gap={12}>
        <Inline gap={8} align="center" justify="space-between">
          <Typography variant="titleLarge" as="h2">
            Gate invitations
          </Typography>
          {invites.length > 0 && (
            <StatusChip size="sm" tone="primary" label={`${invites.length}`} />
          )}
        </Inline>
        {feedback && (
          <Alert
            severity={feedback.severity}
            role={feedback.severity === 'error' ? 'alert' : 'status'}
          >
            {feedback.text}
          </Alert>
        )}
        {invites.length > 0 && (
          <Stack gap={8}>
            {invites.map((invite) => (
              <Surface key={invite.id} level={2} pad={12} radius="md">
                <Inline gap={12} align="center" justify="space-between" wrap>
                  <Stack gap={4} style={{ minWidth: 0, flex: '1 1 14rem' }}>
                    <Inline gap={6} align="center" wrap>
                      <Typography variant="titleSmall">{invite.phone}</Typography>
                      <StatusChip size="sm" tone="primary" label={roleLabel(invite.role)} />
                      {invite.portalCode && (
                        <StatusChip size="sm" tone="success" label={`Unit ${invite.portalCode}`} />
                      )}
                    </Inline>
                    <Typography variant="bodySmall" tone="muted">
                      Invited by {invite.invitedBy} · Expires {fmtTime(invite.expiresAt)}
                    </Typography>
                  </Stack>
                  <Inline gap={8} style={{ flexShrink: 0 }}>
                    <Button
                      size="xs"
                      variant="filled"
                      loading={busyId === invite.id}
                      disabled={busyId !== null}
                      onClick={() => {
                        void respond(invite, 'accept');
                      }}
                    >
                      Accept
                    </Button>
                    <Button
                      size="xs"
                      variant="tonal"
                      disabled={busyId !== null}
                      onClick={() => {
                        void respond(invite, 'decline');
                      }}
                    >
                      Decline
                    </Button>
                  </Inline>
                </Inline>
              </Surface>
            ))}
          </Stack>
        )}
      </Stack>
    </Surface>
  );
}
