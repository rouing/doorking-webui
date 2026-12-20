import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Button,
  Chip,
  IconButton,
  Link,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { GateSsoProvider, GateUser } from '../../types.ts';
import { errorText, useIsAdmin, type GateApi } from '../../api.ts';
import { fmtDate, fmtIntlPhone, fmtTime, roleColor, roleLabel } from '../../format.ts';
import { ssoModeBadgeLabel } from '../../lib/sso.ts';
import { HelpTip } from '../../HelpTip.tsx';
import { EditGateUserDialog } from './EditGateUserDialog.tsx';
import { mfaCounts, userEmailDisplay, USERS_PAGE } from './shared.tsx';

interface GateUsersCardProps {
  gapi: GateApi;
  me: string;
  emailEnabled: boolean;
  ssoProviders?: GateSsoProvider[];
  refreshKey?: number;
  onReload?: () => Promise<void> | void;
  onSessionChange: () => void;
}

/**
 * Collapsible, compact list of who may use this gate (admins, editors, read-only staff, and residents), rendered as
 * paged bubble cards matching the Login Audit Log style.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function GateUsersCard({ gapi, me, emailEnabled, ssoProviders = [], refreshKey = 0, onReload, onSessionChange }: GateUsersCardProps) {
  const isAdmin = useIsAdmin();
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [users, setUsers] = useState<GateUser[]>([]);
  const [filter, setFilter] = useState<'all' | 'staff' | 'resident'>('all');
  const [shown, setShown] = useState(USERS_PAGE);
  const [editingUsername, setEditingUsername] = useState<string | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const reply = await gapi<{ users: GateUser[] }>('GET', '/users');
      if (reqId.current === id) {
        setUsers(reply.users);
        setLoaded(true);
        setError('');
      }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    reqId.current++;
    setLoaded(false);
    setUsers([]);
    setEditingUsername(null);
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => { reqId.current++; };
  }, [refreshKey, load]);
  useEffect(() => { setShown(USERS_PAGE); }, [filter]);

  const editingUser = editingUsername ? users.find((u) => u.username === editingUsername) || null : null;
  const staffCount = users.filter((u) => u.role !== 'resident').length;
  const residentCount = users.length - staffCount;
  const filtered = users.filter((u) => (filter === 'all' ? true : filter === 'resident' ? u.role === 'resident' : u.role !== 'resident'));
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
          onUsersUpdated={(nextUsers) => { setUsers(nextUsers); setLoaded(true); setError(''); }}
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
        variant="outlined"
        disableGutters
        expanded={expanded}
        onChange={(_, open) => setExpanded(open)}
        slotProps={{ transition: { unmountOnExit: true } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', pr: 1 }}>
          <Typography variant="h6" component="h2" sx={{ display: 'flex', alignItems: 'center' }}>
            Gate users<HelpTip of="gateRole" />
          </Typography>
          {loaded && <Chip size="small" label={`${staffCount} staff`} color="primary" />}
          {loaded && residentCount > 0 && <Chip size="small" label={`${residentCount} resident${residentCount === 1 ? '' : 's'}`} color="success" />}
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0 }}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Typography variant="body2" color="text.secondary">
              <strong>Admin</strong>: full access. <strong>Editor</strong>: edits working copy only. <strong>Read only</strong>: view, pull &amp; cameras.
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={filter}
              aria-label="Filter gate users"
              onChange={(_, next) => { if (next) setFilter(next); }}
            >
              <ToggleButton value="all">All ({users.length})</ToggleButton>
              <ToggleButton value="staff">Staff ({staffCount})</ToggleButton>
              <ToggleButton value="resident">Residents ({residentCount})</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          {loaded && !filtered.length ? (
            <Typography variant="body2" color="text.secondary">No gate users in this view.</Typography>
          ) : (
            <Stack spacing={1}>
              {visible.map((user) => {
                const mfa = mfaCounts(user);
                const emailText = userEmailDisplay(user);
                const ssoModeBadge = isAdmin && ssoProviders.length > 0 && user.role !== 'resident'
                  ? ssoModeBadgeLabel(user.ssoMode)
                  : null;
                const assignedProvider = user.ssoProviderId
                  ? ssoProviders.find((p) => p.id === user.ssoProviderId)
                  : undefined;
                return (
                  <Paper key={user.username} elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-1)' }}>
                    <Stack spacing={1}>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
                          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{user.username}</Typography>
                          {user.username === me && <Chip size="small" label="you" />}
                          <Chip size="small" color={roleColor(user.role)} label={roleLabel(user.role)} />
                          {user.ssoProviders && user.ssoProviders.length > 0 && (
                            <Tooltip title={`Linked SSO: ${user.ssoProviders.join(', ')}`}>
                              <Chip size="small" label="SSO" color="primary" />
                            </Tooltip>
                          )}
                          {ssoModeBadge && (
                            <Tooltip title={assignedProvider ? `${ssoModeBadge} (${assignedProvider.name})` : ssoModeBadge}>
                              <Chip
                                size="small"
                                color="primary"
                                variant={user.ssoMode === 'required' ? 'filled' : 'outlined'}
                                label={ssoModeBadge}
                              />
                            </Tooltip>
                          )}
                          {user.invited && <Chip size="small" label="Invited" color="warning" />}
                          {mfa.total > 0 && (
                            <Tooltip title={`MFA: ${mfa.summary}`}>
                              <Chip size="small" color="info" label={`MFA (${mfa.total})`} />
                            </Tooltip>
                          )}
                          {user.portalUnits && user.portalUnits.map((unit) => (
                            <Chip key={unit} size="small" variant="outlined" color="success" label={`Unit ${unit}`} />
                          ))}
                        </Stack>
                        {isAdmin && user.username !== me && (
                          <Tooltip title={`Edit ${user.username}`}>
                            <IconButton
                              size="small"
                              aria-label={`Edit ${user.username}`}
                              sx={{ flexShrink: 0 }}
                              onClick={() => setEditingUsername(user.username)}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        {emailText && (
                          <Typography variant="caption" color="text.secondary">{emailText}</Typography>
                        )}
                        {user.phone && (
                          <Link href={`tel:${user.phone}`} variant="caption">{fmtIntlPhone(user.phone)}</Link>
                        )}
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          title={user.lastSignIn ? fmtTime(user.lastSignIn) : undefined}
                        >
                          Last sign-in: {user.lastSignIn ? fmtDate(user.lastSignIn) : 'Never'}
                        </Typography>
                        {user.grantedBy && (
                          <Typography variant="caption" color="text.secondary">
                            Added by {user.grantedBy}
                          </Typography>
                        )}
                      </Stack>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          )}
          {filtered.length > shown && (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <Button size="small" variant="outlined" onClick={() => setShown((n) => n + USERS_PAGE)}>
                Show {Math.min(USERS_PAGE, filtered.length - shown)} more
              </Button>
              <Typography variant="caption" color="text.secondary">
                Showing {shown} of {filtered.length}
              </Typography>
            </Stack>
          )}
          {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </AccordionDetails>
    </Accordion>
    </>
  );
}
