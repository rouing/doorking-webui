/**
 * @module web/ui/account/UserSettings
 *
 * The signed-in user's own settings page.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, Divider, Switch, TextField } from 'material/react';
import type { AlertCategory, AlertPrefs, BiometricKeyInfo } from '../types.ts';
import { ALERT_CATEGORIES, resolveAlertPrefs } from '../lib/shared.ts';
import { api, errorText, type SocialHashNotice } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import {
  isWebDiagnosticsEnabled,
  isWebFirebaseConfigured,
  sendWebTestDiagnostic,
  setWebDiagnosticsEnabled,
} from '../firebase.ts';
import { fmtIntlPhone, fmtTime } from '../format.ts';
import { endClientSession } from '../lib/session-teardown.ts';
import type { SignedIn } from '../App.tsx';
import {
  Alert,
  FieldRow,
  ICON_SVG,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../ui/index.ts';
import { DeleteAccountSection } from './DeleteAccountPage.tsx';
import { Passkeys } from './Passkeys.tsx';
import { PushNotificationsCard } from './PushNotifications.tsx';
import { ShareInvitesCard } from './ShareInvitesCard.tsx';
import { SingleSignOn } from './SingleSignOn.tsx';
import { HiddenStaffGatesBanner, SocialAccountsCard } from './SocialSignIn.tsx';
import { HiddenFormSubmit, PasswordField, PasswordForm } from './passwords.tsx';
import { createRelayVisibilityQueue, type RelayVisibilityQueue } from './relay-visibility.ts';

interface AiClientInfo {
  id: string;
  clientName: string;
  clientType?: 'mcp' | 'alexa';
  scopes: string[];
  allowActivity: boolean;
  createdAt: string;
  lastSeen: string;
  relaySummary: Array<{
    phone: string;
    siteName: string;
    relays: Array<{ relay: number; name: string }>;
  }>;
}

interface ActiveSession {
  id: string;
  client: 'web' | 'native' | 'wear';
  authClass: 'full' | 'social_resident';
  createdAt: string;
  lastSeen: string;
  expiresAt: string;
  gate: string | null;
  current: boolean;
}

const SESSION_CLIENT_LABELS = {
  web: 'Web browser',
  native: 'Native app',
  wear: 'Wear OS',
} as const;

interface ActiveSessionRowProps {
  session: ActiveSession;
  busyId: string | null;
  onRevoke: (session: ActiveSession) => void;
}

export function ActiveSessionRow({ session, busyId, onRevoke }: ActiveSessionRowProps) {
  const label = SESSION_CLIENT_LABELS[session.client];
  const createdAt = fmtTime(session.createdAt);
  return (
    <Surface level={2} pad={12} radius="md">
      <Inline gap={12} align="center" justify="space-between" wrap>
        <Stack gap={4} style={{ minWidth: 0, flex: '1 1 14rem' }}>
          <Inline gap={6} align="center" wrap>
            {session.client === 'wear' ? (
              <StatusChip size="md" tone="primary" label={label} />
            ) : (
              <Typography variant="titleSmall">{label}</Typography>
            )}
            {session.current && <StatusChip size="sm" tone="neutral" label="Current session" />}
          </Inline>
          <Typography variant="bodySmall" tone="muted">
            Created {createdAt} · Last active {fmtTime(session.lastSeen)} · Expires{' '}
            {fmtTime(session.expiresAt)}
          </Typography>
        </Stack>
        {!session.current && (
          <Button
            size="xs"
            variant="tonal"
            className="dk-tone-error"
            icon={ICON_SVG.logout}
            aria-label={`Revoke ${label} session created ${createdAt}`}
            loading={busyId === session.id}
            disabled={busyId !== null}
            onClick={() => onRevoke(session)}
            style={{ flexShrink: 0 }}
          >
            Revoke
          </Button>
        )}
      </Inline>
    </Surface>
  );
}

function ActiveSessions() {
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let active = true;
    void api<{ sessions: ActiveSession[] }>('GET', '/api/me/sessions').then(
      (reply) => {
        if (active) setSessions(reply.sessions);
      },
      (err) => {
        if (active)
          setFeedback({
            severity: 'error',
            text: `Could not load active sessions: ${errorText(err)}`,
          });
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const revoke = async (session: ActiveSession) => {
    if (session.current || busyId !== null) return;
    const label = SESSION_CLIENT_LABELS[session.client];
    if (
      !(await confirm({
        title: `Revoke ${label} session?`,
        action: 'Revoke',
        color: 'red',
        body: `This signs out the ${label} session created on ${fmtTime(session.createdAt)}. Your current session stays signed in.`,
      }))
    )
      return;
    setBusyId(session.id);
    setFeedback(null);
    try {
      const reply = await api<{ ok: true; sessions: ActiveSession[] }>(
        'DELETE',
        `/api/me/sessions/${encodeURIComponent(session.id)}`,
      );
      setSessions(reply.sessions);
      setFeedback({ severity: 'success', text: `${label} session revoked.` });
    } catch (err) {
      setFeedback({ severity: 'error', text: `Could not revoke session: ${errorText(err)}` });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Surface level={1} pad={20}>
      {dialog}
      <Stack gap={12}>
        <Inline gap={8} align="center" justify="space-between">
          <Typography variant="titleLarge" as="h2">
            Active Sessions
          </Typography>
          {sessions && sessions.length > 0 && (
            <StatusChip size="sm" tone="primary" label={`${sessions.length}`} />
          )}
        </Inline>
        <Typography variant="bodyMedium" tone="muted">
          Review where you’re signed in. Revoke a session to sign it out without affecting this
          session.
        </Typography>
        {feedback && (
          <Alert
            severity={feedback.severity}
            role={feedback.severity === 'error' ? 'alert' : 'status'}
          >
            {feedback.text}
          </Alert>
        )}
        {!sessions && !feedback && (
          <Typography variant="bodyMedium" tone="muted" role="status">
            Loading active sessions…
          </Typography>
        )}
        {sessions?.length === 0 && (
          <Typography variant="bodyMedium" tone="muted">
            No active sessions.
          </Typography>
        )}
        {sessions && sessions.length > 0 && (
          <Stack gap={8}>
            {sessions.map((session) => (
              <ActiveSessionRow
                key={session.id}
                session={session}
                busyId={busyId}
                onRevoke={(row) => {
                  void revoke(row);
                }}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Surface>
  );
}

interface PortalRelayGroup {
  phone: string;
  siteName: string;
  relays: Array<{ relay: number; name: string; hidden: boolean }>;
}

interface UserSettingsProps {
  session: SignedIn;
  onSaved: () => void;
  onShareInvitesChanged?: () => void;
  resident?: boolean;
  onSignOut?: () => void;
  socialLinkNotice?: SocialHashNotice | null;
  onDismissSocialLinkNotice?: () => void;
}

/**
 * The signed-in user's own settings: dark mode, email, phone, notifications, passkeys, and password.
 * `onSaved` reloads the session (including dark mode).
 *
 * @param props - Component props.
 * @param props.session - Authenticated user or API-key session.
 * @param props.onSaved - Callback invoked after settings are saved.
 * @param [props.resident] - Resident-portal mode: hides admin-only options and SSO, shows Sign out.
 * @param [props.onSignOut] - Optional Sign out handler rendered at the bottom when provided.
 * @returns Rendered React element.
 */
export function UserSettings({
  session,
  onSaved,
  onShareInvitesChanged,
  resident = false,
  onSignOut,
  socialLinkNotice = null,
  onDismissSocialLinkNotice,
}: UserSettingsProps) {
  const securityLocked = Boolean(session.accountSecurityLocked);
  const hybridSocialSession = Boolean(session.hasHiddenStaffGates);
  const [signingOut, setSigningOut] = useState(false);
  const [email, setEmail] = useState(session.pendingEmail || session.email);
  const [emailPassword, setEmailPassword] = useState('');
  const [phone, setPhone] = useState(fmtIntlPhone(session.phone));
  const [appearanceError, setAppearanceError] = useState('');
  const [notifyError, setNotifyError] = useState('');
  const [relayError, setRelayError] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiBusyId, setAiBusyId] = useState('');
  const [aiClients, setAiClients] = useState<AiClientInfo[]>([]);
  const [biometricKeys, setBiometricKeys] = useState<BiometricKeyInfo[]>([]);
  const [biometricError, setBiometricError] = useState('');
  const [biometricBusyId, setBiometricBusyId] = useState('');
  const [dialog, confirm] = useConfirm();
  const [portalRelays, setPortalRelays] = useState<PortalRelayGroup[]>([]);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const applyPortalHidden = (map: Record<string, number[]>) =>
    setPortalRelays((prev) =>
      prev.map((g) => ({
        ...g,
        relays: g.relays.map((r) => ({
          ...r,
          hidden: Boolean(map[g.phone]?.includes(r.relay)),
        })),
      })),
    );
  const relayQueueRef = useRef<RelayVisibilityQueue | null>(null);
  if (relayQueueRef.current === null) {
    relayQueueRef.current = createRelayVisibilityQueue(
      async (nextMap) => {
        await api('PUT', '/api/me', { hiddenRelays: nextMap });
      },
      {
        onOptimistic: applyPortalHidden,
        onSaved: () => onSavedRef.current(),
        onRollback: (committedMap, err) => {
          applyPortalHidden(committedMap);
          setRelayError(`Not saved: ${errorText(err)}`);
        },
      },
    );
  }
  const [emailFeedback, setEmailFeedback] = useState<{
    severity: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);
  const [phoneFeedback, setPhoneFeedback] = useState<{
    severity: 'success' | 'error';
    text: string;
  } | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingPhone, setSavingPhone] = useState(false);
  const webFirebaseConfigured = isWebFirebaseConfigured();
  const [diagnosticsEnabled, setDiagnosticsEnabled] = useState(() => isWebDiagnosticsEnabled());
  const [togglingDiagnostics, setTogglingDiagnostics] = useState(false);
  const [testingDiagnostics, setTestingDiagnostics] = useState(false);
  const [diagnosticsFeedback, setDiagnosticsFeedback] = useState<{
    severity: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  const resolvedSessionAlerts = useMemo(
    () => resolveAlertPrefs(session.alertPrefs, session.notifyAlerts),
    [session.alertPrefs, session.notifyAlerts],
  );
  const [alertPrefs, setAlertPrefs] = useState<AlertPrefs>(resolvedSessionAlerts);
  const alertPrefsRef = useRef(alertPrefs);
  alertPrefsRef.current = alertPrefs;
  const alertPrefsReqId = useRef(0);
  const sessionAlertsJson = JSON.stringify(resolvedSessionAlerts);
  const prevSessionAlertsJson = useRef(sessionAlertsJson);

  useEffect(() => {
    if (prevSessionAlertsJson.current === sessionAlertsJson) return;
    prevSessionAlertsJson.current = sessionAlertsJson;
    setAlertPrefs(resolvedSessionAlerts);
  }, [sessionAlertsJson, resolvedSessionAlerts]);

  const toggleAlertChannel = async (
    category: AlertCategory,
    channel: 'email' | 'push',
    checked: boolean,
  ) => {
    setNotifyError('');
    const reqId = ++alertPrefsReqId.current;
    const prev = alertPrefsRef.current;
    const next: AlertPrefs = {
      ...prev,
      [category]: {
        ...prev[category],
        [channel]: checked,
      },
    };
    alertPrefsRef.current = next;
    setAlertPrefs(next);
    try {
      await api('PUT', '/api/me', { alertPrefs: next });
      if (alertPrefsReqId.current === reqId) onSaved();
    } catch (err) {
      if (alertPrefsReqId.current === reqId) {
        alertPrefsRef.current = prev;
        setAlertPrefs(prev);
        setNotifyError(`Not saved: ${errorText(err)}`);
      }
    }
  };

  useEffect(() => {
    let alive = true;
    setRelayError('');
    setAiError('');
    setBiometricError('');
    void api<{
      hiddenRelays?: Record<string, number[]>;
      portalRelays?: PortalRelayGroup[];
    }>('GET', '/api/me').then(
      (me) => {
        if (!alive) return;
        relayQueueRef.current?.seed(me.hiddenRelays || {});
        setPortalRelays(me.portalRelays || []);
      },
      (err) => {
        if (alive) setRelayError(`Could not load gate relay visibility: ${errorText(err)}`);
      },
    );
    if (hybridSocialSession) {
      setAiClients([]);
    }
    if (!hybridSocialSession) {
      void api<{ clients?: AiClientInfo[] }>('GET', '/api/me/ai-clients').then(
        (reply) => {
          if (alive) setAiClients(reply.clients || []);
        },
        (err) => {
          if (alive) setAiError(`Could not load connected clients: ${errorText(err)}`);
        },
      );
    }
    if (securityLocked) {
      setBiometricKeys([]);
    }
    if (!securityLocked) {
      void api<{ keys?: BiometricKeyInfo[] }>('GET', '/api/me/biometric-keys').then(
        (reply) => {
          if (alive) setBiometricKeys(reply.keys || []);
        },
        (err) => {
          if (alive)
            setBiometricError(`Could not load fingerprint step-up keys: ${errorText(err)}`);
        },
      );
    }
    return () => {
      alive = false;
    };
  }, [session.user, hybridSocialSession, securityLocked]);

  const revokeBiometricKey = async (key: BiometricKeyInfo) => {
    const label = key.label.trim() || 'Android device';
    if (
      !(await confirm({
        title: `Revoke "${label}"?`,
        action: 'Revoke',
        color: 'red',
        body: 'This removes the hardware-backed fingerprint step-up key from your account. That device will need to re-register before using fingerprint step-up again.',
      }))
    )
      return;
    setBiometricBusyId(key.id);
    setBiometricError('');
    try {
      const reply = await api<{ keys?: BiometricKeyInfo[] }>(
        'DELETE',
        `/api/me/biometric-keys/${encodeURIComponent(key.id)}`,
      );
      setBiometricKeys(reply.keys || []);
    } catch (err) {
      setBiometricError(`Could not revoke: ${errorText(err)}`);
    } finally {
      setBiometricBusyId('');
    }
  };

  const revokeAiClient = async (id: string) => {
    setAiBusyId(id);
    setAiError('');
    try {
      const reply = await api<{ clients?: AiClientInfo[] }>(
        'DELETE',
        `/api/me/ai-clients/${encodeURIComponent(id)}`,
      );
      setAiClients(reply.clients || []);
    } catch (err) {
      setAiError(`Could not revoke: ${errorText(err)}`);
    } finally {
      setAiBusyId('');
    }
  };

  const toggleRelayVisibility = async (gatePhone: string, relay: number, visible: boolean) => {
    setRelayError('');
    await relayQueueRef.current?.toggle(gatePhone, relay, visible);
  };

  const toggleDiagnostics = async (enabled: boolean) => {
    setTogglingDiagnostics(true);
    setDiagnosticsFeedback(null);
    setDiagnosticsEnabled(enabled);
    try {
      await setWebDiagnosticsEnabled(enabled);
      setDiagnosticsEnabled(isWebDiagnosticsEnabled());
      setDiagnosticsFeedback({
        severity: 'info',
        text: enabled
          ? 'Anonymous analytics & performance turned on for this browser.'
          : 'Anonymous analytics & performance turned off for this browser.',
      });
    } catch (err) {
      setDiagnosticsEnabled(isWebDiagnosticsEnabled());
      setDiagnosticsFeedback({
        severity: 'error',
        text: `Could not update diagnostics setting: ${errorText(err)}`,
      });
    } finally {
      setTogglingDiagnostics(false);
    }
  };

  const runTestDiagnostic = async () => {
    setTestingDiagnostics(true);
    setDiagnosticsFeedback(null);
    try {
      const sent = await sendWebTestDiagnostic();
      setDiagnosticsFeedback(
        sent
          ? { severity: 'success', text: 'Test diagnostic sent (zero personal info).' }
          : {
              severity: 'info',
              text: 'Diagnostics are currently turned off or unavailable in this browser.',
            },
      );
    } catch (err) {
      setDiagnosticsFeedback({
        severity: 'error',
        text: `Could not send test diagnostic: ${errorText(err)}`,
      });
    } finally {
      setTestingDiagnostics(false);
    }
  };

  const toggleSetting = async (body: Record<string, unknown>, setErr: (msg: string) => void) => {
    setErr('');
    try {
      await api('PUT', '/api/me', body);
      onSaved();
    } catch (err) {
      setErr(`Not saved: ${errorText(err)}`);
    }
  };

  const next = email.trim().toLowerCase();
  const emailChanges = next !== session.email && next !== session.pendingEmail; // needs the current password

  const saveEmail = async (event: FormEvent) => {
    event.preventDefault();
    setSavingEmail(true);
    setEmailFeedback(null);
    const done = !next
      ? 'Email removed.'
      : next === session.email
        ? 'Saved.'
        : `Saved. Open the link we sent to ${next} to confirm it.`;
    try {
      const reply = await api<{ warning?: string }>('PUT', '/api/me', {
        email: next,
        ...(emailChanges && { password: emailPassword }),
      });
      setEmailPassword('');
      setEmailFeedback(
        reply.warning
          ? { severity: 'warning', text: reply.warning }
          : { severity: 'success', text: done },
      );
      onSaved();
    } catch (err) {
      setEmailFeedback({ severity: 'error', text: `Not saved: ${errorText(err)}` });
    } finally {
      setSavingEmail(false);
    }
  };

  const resend = async () => {
    setEmailFeedback(null);
    try {
      await api('POST', '/api/me/email/resend', {});
      setEmailFeedback({
        severity: 'success',
        text: `Confirmation link sent again to ${session.pendingEmail}.`,
      });
    } catch (err) {
      setEmailFeedback({ severity: 'error', text: errorText(err) });
    }
  };

  const savePhone = async (event: FormEvent) => {
    event.preventDefault();
    setSavingPhone(true);
    setPhoneFeedback(null);
    try {
      const reply = await api<{
        phone: string;
        gatePhoneSync?: { updatedUnits: string[]; nextScheduledSend: string | null };
      }>('PUT', '/api/me', { phone: phone.trim() });
      setPhone(fmtIntlPhone(reply.phone));
      if (reply.gatePhoneSync?.updatedUnits?.length) {
        const unitsLabel = reply.gatePhoneSync.updatedUnits.map((c) => `#${c}`).join(', ');
        const syncNote = reply.gatePhoneSync.nextScheduledSend
          ? ` It will sync to the gate around ${new Date(reply.gatePhoneSync.nextScheduledSend).toLocaleString()}.`
          : ' Management has been notified to send it to the gate.';
        setPhoneFeedback({
          severity: 'success',
          text: `Saved as ${fmtIntlPhone(reply.phone)} and updated call-box unit ${unitsLabel}.${syncNote}`,
        });
        onSaved();
        return;
      }
      setPhoneFeedback({
        severity: 'success',
        text: reply.phone ? `Saved as ${fmtIntlPhone(reply.phone)}.` : 'Phone number removed.',
      });
      onSaved();
    } catch (err) {
      setPhoneFeedback({ severity: 'error', text: `Not saved: ${errorText(err)}` });
    } finally {
      setSavingPhone(false);
    }
  };

  const handleBannerSignOut = async () => {
    if (onSignOut) {
      onSignOut();
      return;
    }
    setSigningOut(true);
    try {
      endClientSession();
      await api('DELETE', '/api/session').catch(() => {});
      onSaved();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Stack gap={20}>
      {dialog}
      <Stack gap={4}>
        <Typography variant="headlineSmall" as="h1">
          {resident ? 'Account' : 'User Settings'}
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Settings for your account, <strong>{session.email || session.user}</strong>. They follow
          you to any browser you sign in from.
        </Typography>
      </Stack>

      {hybridSocialSession && (
        <HiddenStaffGatesBanner onSignOut={handleBannerSignOut} busy={signingOut} />
      )}
      {securityLocked && (
        <Alert severity="info">
          Account security settings (email, password, passkeys, and staff SSO) require signing in
          with your password, passkey, or staff SSO.
        </Alert>
      )}

      <Surface level={1} pad={20}>
        <Stack gap={12}>
          <Typography variant="titleLarge" as="h2">
            Appearance
          </Typography>
          <FieldRow
            control={
              <Switch
                checked={session.dark}
                onChange={(event) => {
                  void toggleSetting({ dark: event.detail.checked }, setAppearanceError);
                }}
              />
            }
            label="Dark mode"
          />
          {appearanceError && (
            <Alert severity="error" role="alert">
              {appearanceError}
            </Alert>
          )}
        </Stack>
      </Surface>

      {(portalRelays.length > 0 || relayError) && (
        <Surface level={1} pad={20}>
          <Stack gap={12}>
            <Typography variant="titleLarge" as="h2">
              Visible gate relays
            </Typography>
            {portalRelays.length > 0 && (
              <>
                <Typography variant="bodyMedium" tone="muted">
                  Choose which gate open buttons appear in Resident View, the Android app, and
                  Android Auto.
                </Typography>
                {portalRelays.map((group) => (
                  <Stack key={group.phone} gap={4}>
                    {portalRelays.length > 1 && (
                      <Typography variant="titleSmall" tone="muted">
                        {group.siteName || group.phone}
                      </Typography>
                    )}
                    {group.relays.map((opt) => {
                      const relayName = opt.name || `Relay ${opt.relay}`;
                      return (
                        <FieldRow
                          key={opt.relay}
                          control={
                            <Switch
                              checked={!opt.hidden}
                              onChange={(event) => {
                                void toggleRelayVisibility(
                                  group.phone,
                                  opt.relay,
                                  event.detail.checked,
                                );
                              }}
                            />
                          }
                          label={relayName}
                        />
                      );
                    })}
                  </Stack>
                ))}
              </>
            )}
            {relayError && (
              <Alert severity="error" role="alert">
                {relayError}
              </Alert>
            )}
          </Stack>
        </Surface>
      )}

      <Surface level={1} pad={20}>
        {securityLocked && (
          <Stack gap={12} style={{ maxWidth: 480 }}>
            <Typography variant="titleLarge" as="h2">
              Email
            </Typography>
            {session.email && (
              <Inline gap={8} align="center" wrap>
                <Typography variant="bodyMedium">
                  Confirmed: <strong>{session.email}</strong>
                </Typography>
                <StatusChip size="sm" tone="success" label="confirmed" />
              </Inline>
            )}
            {!session.email && (
              <Typography variant="bodyMedium" tone="muted">
                No email address on file.
              </Typography>
            )}
            <Typography variant="bodySmall" tone="muted">
              Sign out and sign in with your password, passkey, or staff SSO to change your email
              address.
            </Typography>
          </Stack>
        )}
        {!securityLocked && (
          <form
            onSubmit={(event) => {
              void saveEmail(event);
            }}
            autoComplete="off"
          >
            <HiddenFormSubmit disabled={savingEmail} />
            <Stack gap={16} style={{ maxWidth: 480 }}>
              <Typography variant="titleLarge" as="h2">
                Email
              </Typography>
              <Typography variant="bodyMedium" tone="muted">
                Used for password resets, security alerts and notifications. Each email can belong
                to one account only. A new address works once you open the confirmation link sent to
                it.
              </Typography>
              {session.email && (
                <Inline gap={8} align="center" wrap>
                  <Typography variant="bodyMedium">
                    Confirmed: <strong>{session.email}</strong>
                  </Typography>
                  <StatusChip size="sm" tone="success" label="confirmed" />
                </Inline>
              )}
              {session.pendingEmail && (
                <Inline gap={8} align="center" wrap>
                  <Typography variant="bodyMedium">
                    Waiting for confirmation: <strong>{session.pendingEmail}</strong>
                  </Typography>
                  <StatusChip size="sm" tone="warning" label="check your inbox" />
                  {session.emailEnabled && (
                    <Button
                      size="xs"
                      variant="tonal"
                      onClick={() => {
                        void resend();
                      }}
                    >
                      Send the link again
                    </Button>
                  )}
                </Inline>
              )}
              {!session.emailEnabled && (
                <Alert severity="warning">
                  This server can&apos;t send email yet, so addresses can&apos;t be confirmed for
                  now.
                </Alert>
              )}
              <NativeField
                type="email"
                fullWidth
                autoComplete="email"
                value={email}
                aria-label="Email address"
                onChange={(event) => setEmail(event.target.value)}
              />
              {session.hasPassword && emailChanges && (
                <PasswordField
                  label="Your current password"
                  value={emailPassword}
                  autoComplete="current-password"
                  onChange={setEmailPassword}
                />
              )}
              <Inline gap={12} align="center" wrap>
                <Button type="submit" variant="filled" loading={savingEmail} disabled={savingEmail}>
                  Save email
                </Button>
              </Inline>
              {emailFeedback && (
                <Alert
                  severity={emailFeedback.severity}
                  role={emailFeedback.severity === 'error' ? 'alert' : 'status'}
                >
                  {emailFeedback.text}
                </Alert>
              )}
            </Stack>
          </form>
        )}
      </Surface>

      <Surface level={1} pad={20}>
        <form
          onSubmit={(event) => {
            void savePhone(event);
          }}
          autoComplete="off"
        >
          <HiddenFormSubmit disabled={savingPhone} />
          <Stack gap={16} style={{ maxWidth: 480 }}>
            <Typography variant="titleLarge" as="h2">
              {resident ? 'Call-box phone number' : 'Phone'}
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              {resident
                ? "Linked to your gate directory listing. Updating your 10-digit US/Canada phone number here updates your unit's call-box number and syncs to the gate on the next send."
                : 'Optional. Admins of your gates can see it, to reach you. A 10-digit number is taken as US/Canada; for other countries start with + and the country code.'}
            </Typography>
            <TextField
              variant="filled"
              type="tel"
              inputmode="tel"
              value={phone}
              placeholder="(214) 555-0100 or +44 20 7946 0958"
              aria-label="Phone number"
              onInput={(event) => setPhone(event.detail.value)}
              style={{ width: '100%' }}
            />
            <Inline gap={12} align="center" wrap>
              <Button type="submit" variant="filled" loading={savingPhone} disabled={savingPhone}>
                Save phone
              </Button>
            </Inline>
            {phoneFeedback && (
              <Alert
                severity={phoneFeedback.severity}
                role={phoneFeedback.severity === 'error' ? 'alert' : 'status'}
              >
                {phoneFeedback.text}
              </Alert>
            )}
          </Stack>
        </form>
      </Surface>

      <Surface level={1} pad={20}>
        <Stack gap={12}>
          <Typography variant="titleLarge" as="h2">
            Notifications
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Email alerts go to your confirmed email; push alerts go to your registered devices
            below. Security emails (password or passkey changes, password resets) are always sent.
          </Typography>
          <FieldRow
            control={
              <Switch
                checked={session.notifyAccess}
                onChange={(event) => {
                  void toggleSetting({ notifyAccess: event.detail.checked }, setNotifyError);
                }}
              />
            }
            label="When I'm given access to a gate, removed from one, or my role changes"
          />
          {!resident && !session.isResidentOnly && !hybridSocialSession && (
            <>
              <Divider />
              <Stack gap={4}>
                <Typography variant="titleSmall" as="h3">
                  Gate Alerts
                </Typography>
                <Typography variant="bodySmall" tone="muted">
                  Choose which alerts you receive by email and push for gates you administer.
                </Typography>
              </Stack>
              <Stack gap={8}>
                {ALERT_CATEGORIES.map((cat) => {
                  const pref = alertPrefs[cat.key];
                  return (
                    <Surface key={cat.key} level={2} pad={12} radius="md">
                      <Inline gap={12} align="center" justify="space-between" wrap>
                        <Stack gap={2} style={{ minWidth: 0, flex: '1 1 14rem' }}>
                          <Typography variant="titleSmall">{cat.label}</Typography>
                          <Typography variant="bodySmall" tone="muted">
                            {cat.description}
                          </Typography>
                        </Stack>
                        <Inline gap={12} align="center" style={{ flexShrink: 0 }}>
                          <FieldRow
                            control={
                              <Switch
                                checked={pref.email}
                                aria-label={`${cat.label} email alerts`}
                                onChange={(event) => {
                                  void toggleAlertChannel(cat.key, 'email', event.detail.checked);
                                }}
                              />
                            }
                            label={
                              <Typography as="span" variant="bodySmall" tone="muted">
                                Email
                              </Typography>
                            }
                          />
                          <FieldRow
                            control={
                              <Switch
                                checked={pref.push}
                                aria-label={`${cat.label} push alerts`}
                                onChange={(event) => {
                                  void toggleAlertChannel(cat.key, 'push', event.detail.checked);
                                }}
                              />
                            }
                            label={
                              <Typography as="span" variant="bodySmall" tone="muted">
                                Push
                              </Typography>
                            }
                          />
                        </Inline>
                      </Inline>
                    </Surface>
                  );
                })}
              </Stack>
            </>
          )}
          {notifyError && (
            <Alert severity="error" role="alert">
              {notifyError}
            </Alert>
          )}
        </Stack>
      </Surface>

      {!hybridSocialSession && <PushNotificationsCard />}
      <SocialAccountsCard
        session={session}
        notice={socialLinkNotice}
        onClearNotice={onDismissSocialLinkNotice}
      />
      {!resident && !securityLocked && <SingleSignOn session={session} />}
      {!securityLocked && (
        <Passkeys askPassword={session.hasPassword} stepUpMinutes={session.stepUpMinutes} />
      )}

      {!securityLocked && (
        <Surface level={1} pad={20}>
          <Stack gap={12}>
            <Inline gap={8} align="center" justify="space-between">
              <Typography variant="titleLarge" as="h2">
                Fingerprint step-up keys
              </Typography>
              {biometricKeys.length > 0 && (
                <StatusChip size="sm" tone="primary" label={`${biometricKeys.length}`} />
              )}
            </Inline>
            <Typography variant="bodyMedium" tone="muted">
              Hardware-backed Android signing keys used for fingerprint step-up confirmations and
              passkey approvals. Revoking a key removes it from your account.
            </Typography>
            {biometricError && (
              <Alert severity="error" role="alert">
                {biometricError}
              </Alert>
            )}
            {biometricKeys.length === 0 && (
              <Typography variant="bodyMedium" tone="muted">
                No fingerprint step-up keys registered.
              </Typography>
            )}
            {biometricKeys.length > 0 && (
              <Stack gap={8}>
                {biometricKeys.map((key) => (
                  <Surface key={key.id} level={2} pad={12} radius="md">
                    <Inline gap={12} align="center" justify="space-between" wrap>
                      <Stack gap={2} style={{ minWidth: 0, flex: '1 1 12rem' }}>
                        <Typography variant="titleSmall">
                          {key.label.trim() || 'Android device'}
                        </Typography>
                        <Typography variant="bodySmall" tone="muted">
                          Added {fmtTime(key.createdAt)} · Last used{' '}
                          {key.lastUsedAt ? fmtTime(key.lastUsedAt) : 'never'}
                        </Typography>
                      </Stack>
                      <Button
                        size="xs"
                        variant="tonal"
                        className="dk-tone-error"
                        loading={biometricBusyId === key.id}
                        disabled={biometricBusyId !== ''}
                        onClick={() => {
                          void revokeBiometricKey(key);
                        }}
                        style={{ flexShrink: 0 }}
                      >
                        Revoke
                      </Button>
                    </Inline>
                  </Surface>
                ))}
              </Stack>
            )}
          </Stack>
        </Surface>
      )}

      {!hybridSocialSession && (
        <Surface level={1} pad={20}>
          <Stack gap={12}>
            <Inline gap={8} align="center" justify="space-between">
              <Typography variant="titleLarge" as="h2">
                Connected AI &amp; Voice Clients
              </Typography>
              {aiClients.length > 0 && (
                <StatusChip size="sm" tone="primary" label={`${aiClients.length}`} />
              )}
            </Inline>
            <Typography variant="bodyMedium" tone="muted">
              AI assistants (such as Gemini or Claude via MCP OAuth) and voice assistants (such as
              Amazon Alexa) authorized to access your DoorKing account. Revoking immediately ends
              that client&apos;s access.
            </Typography>
            {aiError && (
              <Alert severity="error" role="alert">
                {aiError}
              </Alert>
            )}
            {aiClients.length === 0 && (
              <Typography variant="bodyMedium" tone="muted">
                No connected AI or voice clients.
              </Typography>
            )}
            {aiClients.length > 0 && (
              <Stack gap={8}>
                {aiClients.map((client) => (
                  <Surface key={client.id} level={2} pad={12} radius="md">
                    <Inline gap={12} align="center" justify="space-between" wrap>
                      <Stack gap={4} style={{ minWidth: 0, flex: '1 1 14rem' }}>
                        <Inline gap={6} align="center" wrap>
                          <Typography variant="titleSmall">{client.clientName}</Typography>
                          {client.clientType === 'alexa' && (
                            <StatusChip size="sm" tone="primary" label="Voice · Alexa" />
                          )}
                        </Inline>
                        <Inline gap={6} wrap>
                          {client.relaySummary.flatMap((g) =>
                            g.relays.map((r) => (
                              <StatusChip
                                key={`${g.phone}-${r.relay}`}
                                size="sm"
                                tone="primary"
                                label={
                                  client.relaySummary.length > 1
                                    ? `${g.siteName}: ${r.name}`
                                    : r.name
                                }
                              />
                            )),
                          )}
                          {client.allowActivity && (
                            <StatusChip size="sm" tone="neutral" label="Recent activity" />
                          )}
                          {client.scopes.includes('doorking:stage') && (
                            <StatusChip size="sm" tone="warning" label="Staging & relays" />
                          )}
                          {client.relaySummary.length === 0 &&
                            !client.scopes.includes('doorking:stage') && (
                              <StatusChip size="sm" tone="neutral" label="Read-only" />
                            )}
                        </Inline>
                        <Typography variant="bodySmall" tone="muted">
                          Connected {fmtTime(client.createdAt)} · Last used{' '}
                          {fmtTime(client.lastSeen)}
                        </Typography>
                      </Stack>
                      <Button
                        size="xs"
                        variant="tonal"
                        className="dk-tone-error"
                        loading={aiBusyId === client.id}
                        disabled={aiBusyId !== ''}
                        onClick={() => {
                          void revokeAiClient(client.id);
                        }}
                        style={{ flexShrink: 0 }}
                      >
                        Revoke
                      </Button>
                    </Inline>
                  </Surface>
                ))}
              </Stack>
            )}
          </Stack>
        </Surface>
      )}

      <ShareInvitesCard onChanged={onShareInvitesChanged ?? onSaved} />

      {!hybridSocialSession && <ActiveSessions key={session.user} />}

      {webFirebaseConfigured && (
        <Surface level={1} pad={20}>
          <Stack gap={12}>
            <Typography variant="titleLarge" as="h2">
              Privacy &amp; diagnostics
            </Typography>
            <FieldRow
              control={
                <Switch
                  checked={diagnosticsEnabled}
                  disabled={togglingDiagnostics}
                  onChange={(event) => {
                    void toggleDiagnostics(event.detail.checked);
                  }}
                />
              }
              label="Anonymous analytics & performance"
            />
            <Typography variant="bodyMedium" tone="muted">
              Sends anonymous usage counts and performance timings with ads disabled and zero
              personal info, phone numbers, or gate codes. You can turn this off anytime.
            </Typography>
            <Inline gap={12} align="center" wrap>
              <Button
                size="xs"
                variant="tonal"
                loading={testingDiagnostics}
                disabled={!diagnosticsEnabled || testingDiagnostics}
                onClick={() => {
                  void runTestDiagnostic();
                }}
              >
                Send test diagnostic
              </Button>
            </Inline>
            {diagnosticsFeedback && (
              <Alert
                severity={diagnosticsFeedback.severity}
                role={diagnosticsFeedback.severity === 'error' ? 'alert' : 'status'}
              >
                {diagnosticsFeedback.text}
              </Alert>
            )}
          </Stack>
        </Surface>
      )}

      {!securityLocked && (
        <Surface level={1} pad={20}>
          <Stack gap={16}>
            <Typography variant="titleLarge" as="h2">
              Password
            </Typography>
            {!session.passwordAllowed && (
              <Typography variant="bodyMedium" tone="muted">
                Password sign-in is turned off for your account: you sign in with single sign-on (or
                a passkey).
              </Typography>
            )}
            {session.passwordAllowed && !session.hasPassword && (
              <Typography variant="bodyMedium" tone="muted">
                Your account has no password: you sign in with single sign-on, social login, or a
                passkey. To set one, use &ldquo;Forgot your password?&rdquo; on the sign-in page; it
                needs a confirmed email.
              </Typography>
            )}
            {session.passwordAllowed && session.hasPassword && (
              <>
                <Typography variant="bodyMedium" tone="muted">
                  Only you can change your password. Changing it signs you out on every other
                  browser.
                </Typography>
                <PasswordForm submitLabel="Change password" onChanged={() => {}} />
              </>
            )}
          </Stack>
        </Surface>
      )}

      <DeleteAccountSection onDeleted={onSaved} />

      {onSignOut && (
        <Surface level={1} pad={20}>
          <Button
            variant="filled"
            className="dk-btn-full dk-tone-error"
            icon={ICON_SVG.logout}
            onClick={onSignOut}
          >
            Sign out
          </Button>
        </Surface>
      )}
    </Stack>
  );
}
