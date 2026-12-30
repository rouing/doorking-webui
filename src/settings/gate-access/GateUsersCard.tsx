import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, ButtonGroup, ButtonGroupItem, IconButton, Tooltip } from 'material/react';
import type { GateShareInvite, GateSsoProvider, GateUser } from '../../types.ts';
import { errorText, useIsAdmin, type GateApi } from '../../api.ts';
import { fmtDate, fmtIntlPhone, fmtTime, roleColor, roleLabel } from '../../format.ts';
import { ssoModeBadgeLabel } from '../../lib/sso.ts';
import { HelpTip } from '../../HelpTip.tsx';
import {
  Accordion,
  Alert,
  ICON_SVG,
  Inline,
  Link,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';
import { EditGateUserDialog } from './EditGateUserDialog.tsx';
import { mfaCounts, TooltipChip, userEmailDisplay, USERS_PAGE } from './shared.tsx';

interface GateUsersCardProps {
  gapi: GateApi;
  me: string;
  emailEnabled: boolean;
  ssoProviders?: GateSsoProvider[];
  refreshKey?: number;
  onReload?: () => Promise<void> | void;
  onSessionChange: () => void;
}

function EditUserButton({
  username,
  disabled,
  onClick,
}: {
  username: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const id = useId();
  return (
    <>
      <IconButton
        id={id}
        size="xs"
        variant="standard"
        disabled={disabled}
        icon={ICON_SVG.editOutlined}
        aria-label={`Edit ${username}`}
        style={{ flexShrink: 0 }}
        onClick={onClick}
      />
      <Tooltip for={id} text={`Edit ${username}`} position="top" />
    </>
  );
}

/**
 * Collapsible, compact list of who may use this gate (admins, editors, read-only staff, and residents), rendered as
 * paged bubble cards matching the Login Audit Log style.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function GateUsersCard({
  gapi,
  me,
  emailEnabled,
  ssoProviders = [],
  refreshKey = 0,
  onReload,
  onSessionChange,
}: GateUsersCardProps) {
  const isAdmin = useIsAdmin();
  const pageDisabled = usePageDisabled();
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [users, setUsers] = useState<GateUser[]>([]);
  const [pendingInvites, setPendingInvites] = useState<GateShareInvite[]>([]);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'staff' | 'resident'>('all');
  const [shown, setShown] = useState(USERS_PAGE);
  const [editingUsername, setEditingUsername] = useState<string | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const [reply, invitesResult] = await Promise.all([
        gapi<{ users: GateUser[] }>('GET', '/users'),
        isAdmin
          ? gapi<{ invites: GateShareInvite[] }>('GET', '/share-invites').then(
              (res) => ({ ok: true as const, invites: res.invites }),
              (err: unknown) => ({ ok: false as const, err }),
            )
          : Promise.resolve({ ok: true as const, invites: [] as GateShareInvite[] }),
      ]);
      if (reqId.current === id) {
        setUsers(reply.users);
        setLoaded(true);
        if (invitesResult.ok) {
          setPendingInvites(invitesResult.invites.filter((inv) => inv.status === 'pending'));
          setError('');
        } else {
          setError(`Could not refresh share invitations: ${errorText(invitesResult.err)}`);
        }
      }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi, isAdmin]);
  const revokeInvite = async (invite: GateShareInvite) => {
    if (revokingInviteId !== null) return;
    setRevokingInviteId(invite.id);
    setError('');
    setInfo('');
    try {
      const reply = await gapi<{ invites: GateShareInvite[] }>(
        'DELETE',
        `/share-invites/${encodeURIComponent(invite.id)}`,
      );
      setPendingInvites(reply.invites.filter((inv) => inv.status === 'pending'));
      setInfo(`Revoked invitation for ${invite.targetUsername}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRevokingInviteId(null);
    }
  };
  useEffect(() => {
    reqId.current++;
    setLoaded(false);
    setUsers([]);
    setPendingInvites([]);
    setEditingUsername(null);
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => {
      reqId.current += 1;
    };
  }, [refreshKey, load]);
  useEffect(() => {
    setShown(USERS_PAGE);
  }, [filter]);

  const editingUser = editingUsername
    ? users.find((u) => u.username === editingUsername) || null
    : null;
  const staffCount = users.filter((u) => u.role !== 'resident').length;
  const residentCount = users.length - staffCount;
  const filtered = users.filter((u) =>
    filter === 'all' ? true : filter === 'resident' ? u.role === 'resident' : u.role !== 'resident',
  );
  const visible = filtered.slice(0, shown);

  return (
    <>
      {isAdmin && (
        <EditGateUserDialog
          user={editingUser}
          me={me}
          emailEnabled={emailEnabled}
          ssoProviders={ssoProviders}
          gapi={gapi}
          onClose={() => setEditingUsername(null)}
          onUsersUpdated={(nextUsers) => {
            setUsers(nextUsers);
            setLoaded(true);
            setError('');
          }}
          onInvited={() => {
            void load();
          }}
          onRemoved={(removedUser, reply) => {
            setUsers(reply.users);
            setLoaded(true);
            setEditingUsername(null);
            setError('');
            setInfo(
              reply.portalDeactivated
                ? `${removedUser.username} removed and resident portal access disabled.`
                : `${removedUser.username} removed.`,
            );
          }}
          onReload={onReload}
          onSessionChange={onSessionChange}
        />
      )}
      <Accordion
        expanded={expanded}
        onChange={setExpanded}
        headerAction={<HelpTip of="gateRole" />}
        summary={
          <Inline as="span" gap={8} align="center" wrap>
            <Typography as="span" variant="titleMedium" style={{ fontWeight: 600 }}>
              Gate users
            </Typography>
            {loaded && <StatusChip size="sm" tone="primary" label={`${staffCount} staff`} />}
            {loaded && residentCount > 0 && (
              <StatusChip
                size="sm"
                tone="success"
                label={`${residentCount} resident${residentCount === 1 ? '' : 's'}`}
              />
            )}
          </Inline>
        }
      >
        <Stack gap={16}>
          <Inline gap={12} align="center" justify="space-between" wrap>
            <Typography variant="bodyMedium" tone="muted">
              <strong>Admin</strong>: full access. <strong>Editor</strong>: edits working copy only.{' '}
              <strong>Read only</strong>: view, pull &amp; cameras.
            </Typography>
            <ButtonGroup
              kind="connected"
              selection="single"
              required
              size="s"
              disabled={pageDisabled}
              value={filter}
              ariaLabel="Filter gate users"
              onChange={(event) => {
                const next = event.detail.value;
                if (next === 'all' || next === 'staff' || next === 'resident') setFilter(next);
              }}
            >
              <ButtonGroupItem value="all" label={`All (${users.length})`} />
              <ButtonGroupItem value="staff" label={`Staff (${staffCount})`} />
              <ButtonGroupItem value="resident" label={`Residents (${residentCount})`} />
            </ButtonGroup>
          </Inline>
          {loaded && !filtered.length ? (
            <Typography variant="bodyMedium" tone="muted">
              No gate users in this view.
            </Typography>
          ) : (
            <Stack gap={8}>
              {visible.map((user) => {
                const mfa = mfaCounts(user);
                const emailText = userEmailDisplay(user);
                const ssoModeBadge =
                  isAdmin && ssoProviders.length > 0 && user.role !== 'resident'
                    ? ssoModeBadgeLabel(user.ssoMode)
                    : null;
                const assignedProvider = user.ssoProviderId
                  ? ssoProviders.find((p) => p.id === user.ssoProviderId)
                  : undefined;
                const roleBadgeColor = roleColor(user.role);
                return (
                  <Surface key={user.username} level={2} radius="md" pad={14}>
                    <Stack gap={8}>
                      <Inline gap={8} align="center" justify="space-between">
                        <Inline gap={6} align="center" wrap style={{ minWidth: 0 }}>
                          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                            {user.username}
                          </Typography>
                          {user.username === me && <StatusChip size="sm" label="you" />}
                          <StatusChip
                            size="sm"
                            tone={roleBadgeColor === 'default' ? 'neutral' : roleBadgeColor}
                            label={roleLabel(user.role)}
                          />
                          {user.ssoProviders && user.ssoProviders.length > 0 && (
                            <TooltipChip
                              label="SSO"
                              tone="primary"
                              tip={`Linked SSO: ${user.ssoProviders.join(', ')}`}
                            />
                          )}
                          {ssoModeBadge && (
                            <TooltipChip
                              label={ssoModeBadge}
                              tone="primary"
                              tip={
                                assignedProvider
                                  ? `${ssoModeBadge} (${assignedProvider.name})`
                                  : ssoModeBadge
                              }
                            />
                          )}
                          {user.invited && <StatusChip size="sm" label="Invited" tone="warning" />}
                          {mfa.total > 0 && (
                            <TooltipChip
                              label={`MFA (${mfa.total})`}
                              tone="primary"
                              tip={`MFA: ${mfa.summary}`}
                            />
                          )}
                          {user.portalUnits &&
                            user.portalUnits.map((unit) => (
                              <StatusChip
                                key={unit}
                                size="sm"
                                tone="success"
                                label={`Unit ${unit}`}
                              />
                            ))}
                        </Inline>
                        {isAdmin && user.username !== me && (
                          <EditUserButton
                            username={user.username}
                            disabled={pageDisabled}
                            onClick={() => setEditingUsername(user.username)}
                          />
                        )}
                      </Inline>
                      <Inline gap={8} align="center" wrap>
                        {emailText && (
                          <Typography as="span" variant="labelSmall" tone="muted">
                            {emailText}
                          </Typography>
                        )}
                        {user.phone && (
                          <Link href={`tel:${user.phone}`} style={{ fontSize: '0.75rem' }}>
                            {fmtIntlPhone(user.phone)}
                          </Link>
                        )}
                        <Typography
                          as="span"
                          variant="labelSmall"
                          tone="muted"
                          title={user.lastSignIn ? fmtTime(user.lastSignIn) : undefined}
                        >
                          Last sign-in: {user.lastSignIn ? fmtDate(user.lastSignIn) : 'Never'}
                        </Typography>
                        {user.grantedBy && (
                          <Typography as="span" variant="labelSmall" tone="muted">
                            Added by {user.grantedBy}
                          </Typography>
                        )}
                      </Inline>
                    </Stack>
                  </Surface>
                );
              })}
            </Stack>
          )}
          {filtered.length > shown && (
            <Inline gap={12} align="center">
              <Button size="s" variant="tonal" onClick={() => setShown((n) => n + USERS_PAGE)}>
                Show {Math.min(USERS_PAGE, filtered.length - shown)} more
              </Button>
              <Typography as="span" variant="labelSmall" tone="muted">
                Showing {shown} of {filtered.length}
              </Typography>
            </Inline>
          )}
          {isAdmin && pendingInvites.length > 0 && (
            <Stack gap={8}>
              <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
                Pending share invitations
              </Typography>
              {pendingInvites.map((invite) => (
                <Surface key={invite.id} level={2} radius="md" pad={12}>
                  <Inline gap={12} align="center" justify="space-between" wrap>
                    <Stack gap={4} style={{ minWidth: 0, flex: '1 1 12rem' }}>
                      <Inline gap={6} align="center" wrap>
                        <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                          {invite.targetUsername}
                        </Typography>
                        <StatusChip size="sm" tone="warning" label="Pending" />
                        <StatusChip size="sm" tone="primary" label={roleLabel(invite.role)} />
                        {invite.portalCode && (
                          <StatusChip
                            size="sm"
                            tone="success"
                            label={`Unit ${invite.portalCode}`}
                          />
                        )}
                      </Inline>
                      <Typography variant="labelSmall" tone="muted">
                        Invited by {invite.invitedBy} · Expires {fmtTime(invite.expiresAt)}
                      </Typography>
                    </Stack>
                    <Button
                      size="xs"
                      variant="tonal"
                      className="dk-tone-error"
                      loading={revokingInviteId === invite.id}
                      disabled={pageDisabled || revokingInviteId !== null}
                      onClick={() => {
                        void revokeInvite(invite);
                      }}
                    >
                      Revoke
                    </Button>
                  </Inline>
                </Surface>
              ))}
            </Stack>
          )}
          {info && (
            <Typography variant="bodyMedium" tone="muted">
              {info}
            </Typography>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </Accordion>
    </>
  );
}
