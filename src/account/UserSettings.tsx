/**
 * @module web/ui/account/UserSettings
 *
 * The signed-in user's own settings page.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert, Button, Card, CardContent, Chip, CircularProgress, Divider, FormControlLabel, Stack, Switch,
  TextField, Typography,
} from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import type { AlertCategory, AlertPrefs, BiometricKeyInfo } from '../types.ts';
import { ALERT_CATEGORIES, resolveAlertPrefs } from '../lib/shared.ts';
import { api, errorText, type SocialHashNotice } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import {
  isWebDiagnosticsEnabled, isWebFirebaseConfigured, sendWebTestDiagnostic, setWebDiagnosticsEnabled,
} from '../firebase.ts';
import { fmtIntlPhone, fmtTime } from '../format.ts';
import type { SignedIn } from '../App.tsx';
import { Field } from '../panes/fields.tsx';
import { Passkeys } from './Passkeys.tsx';
import { PushNotificationsCard } from './PushNotifications.tsx';
import { SingleSignOn } from './SingleSignOn.tsx';
import { HiddenStaffGatesBanner, SocialAccountsCard } from './SocialSignIn.tsx';
import { PasswordForm } from './passwords.tsx';

interface AiClientInfo {
  id: string;
  clientName: string;
  scopes: string[];
  allowActivity: boolean;
  createdAt: string;
  lastSeen: string;
  relaySummary: Array<{ phone: string; siteName: string; relays: Array<{ relay: number; name: string }> }>;
}

interface PortalRelayGroup {
  phone: string;
  siteName: string;
  relays: Array<{ relay: number; name: string; hidden: boolean }>;
}

interface UserSettingsProps {
  session: SignedIn;
  onSaved: () => void;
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
  const [hiddenRelays, setHiddenRelays] = useState<Record<string, number[]>>({});
  const [emailFeedback, setEmailFeedback] = useState<{ severity: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [phoneFeedback, setPhoneFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingPhone, setSavingPhone] = useState(false);
  const webFirebaseConfigured = isWebFirebaseConfigured();
  const [diagnosticsEnabled, setDiagnosticsEnabled] = useState(() => isWebDiagnosticsEnabled());
  const [togglingDiagnostics, setTogglingDiagnostics] = useState(false);
  const [testingDiagnostics, setTestingDiagnostics] = useState(false);
  const [diagnosticsFeedback, setDiagnosticsFeedback] = useState<{ severity: 'success' | 'info' | 'error'; text: string } | null>(null);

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

  const toggleAlertChannel = async (category: AlertCategory, channel: 'email' | 'push', checked: boolean) => {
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
    }>('GET', '/api/me').then((me) => {
      if (!alive) return;
      setHiddenRelays(me.hiddenRelays || {});
      setPortalRelays(me.portalRelays || []);
    }, (err) => {
      if (alive) setRelayError(`Could not load gate relay visibility: ${errorText(err)}`);
    });
    if (!hybridSocialSession) {
      void api<{ clients?: AiClientInfo[] }>('GET', '/api/me/ai-clients').then((reply) => {
        if (alive) setAiClients(reply.clients || []);
      }, (err) => {
        if (alive) setAiError(`Could not load connected AI clients: ${errorText(err)}`);
      });
    } else {
      setAiClients([]);
    }
    if (!securityLocked) {
      void api<{ keys?: BiometricKeyInfo[] }>('GET', '/api/me/biometric-keys').then((reply) => {
        if (alive) setBiometricKeys(reply.keys || []);
      }, (err) => {
        if (alive) setBiometricError(`Could not load fingerprint step-up keys: ${errorText(err)}`);
      });
    } else {
      setBiometricKeys([]);
    }
    return () => { alive = false; };
  }, [session.user, hybridSocialSession, securityLocked]);

  const revokeBiometricKey = async (key: BiometricKeyInfo) => {
    const label = key.label.trim() || 'Android device';
    if (!await confirm({
      title: `Revoke "${label}"?`,
      action: 'Revoke',
      color: 'red',
      body: 'This removes the hardware-backed fingerprint step-up key from your account. That device will need to re-register before using fingerprint step-up again.',
    })) return;
    setBiometricBusyId(key.id);
    setBiometricError('');
    try {
      const reply = await api<{ keys?: BiometricKeyInfo[] }>('DELETE', `/api/me/biometric-keys/${encodeURIComponent(key.id)}`);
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
      const reply = await api<{ clients?: AiClientInfo[] }>('DELETE', `/api/me/ai-clients/${encodeURIComponent(id)}`);
      setAiClients(reply.clients || []);
    } catch (err) {
      setAiError(`Could not revoke: ${errorText(err)}`);
    } finally {
      setAiBusyId('');
    }
  };

  const toggleRelayVisibility = async (gatePhone: string, relay: number, visible: boolean) => {
    setRelayError('');
    const prevHidden = hiddenRelays;
    const prevPortal = portalRelays;
    const nextMap: Record<string, number[]> = { ...hiddenRelays };
    const set = new Set(nextMap[gatePhone] || []);
    if (visible) set.delete(relay); else set.add(relay);
    if (set.size) nextMap[gatePhone] = [...set].sort((a, b) => a - b);
    else delete nextMap[gatePhone];
    setHiddenRelays(nextMap);
    setPortalRelays((prev) => prev.map((g) => (
      g.phone !== gatePhone ? g : { ...g, relays: g.relays.map((r) => (r.relay === relay ? { ...r, hidden: !visible } : r)) }
    )));
    try {
      await api('PUT', '/api/me', { hiddenRelays: nextMap });
      onSaved();
    } catch (err) {
      setHiddenRelays(prevHidden);
      setPortalRelays(prevPortal);
      setRelayError(`Not saved: ${errorText(err)}`);
    }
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
        text: enabled ? 'Anonymous analytics & performance turned on for this browser.' : 'Anonymous analytics & performance turned off for this browser.',
      });
    } catch (err) {
      setDiagnosticsEnabled(isWebDiagnosticsEnabled());
      setDiagnosticsFeedback({ severity: 'error', text: `Could not update diagnostics setting: ${errorText(err)}` });
    } finally {
      setTogglingDiagnostics(false);
    }
  };

  const runTestDiagnostic = async () => {
    setTestingDiagnostics(true);
    setDiagnosticsFeedback(null);
    try {
      const sent = await sendWebTestDiagnostic();
      setDiagnosticsFeedback(sent
        ? { severity: 'success', text: 'Test diagnostic sent (zero personal info).' }
        : { severity: 'info', text: 'Diagnostics are currently turned off or unavailable in this browser.' });
    } catch (err) {
      setDiagnosticsFeedback({ severity: 'error', text: `Could not send test diagnostic: ${errorText(err)}` });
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
      setEmailFeedback(reply.warning ? { severity: 'warning', text: reply.warning } : { severity: 'success', text: done });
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
      setEmailFeedback({ severity: 'success', text: `Confirmation link sent again to ${session.pendingEmail}.` });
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
      } else {
        setPhoneFeedback({ severity: 'success', text: reply.phone ? `Saved as ${fmtIntlPhone(reply.phone)}.` : 'Phone number removed.' });
      }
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
      await api('DELETE', '/api/session').catch(() => {});
      onSaved();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Stack spacing={2.5}>
      {dialog}
      <Stack spacing={0.5}>
        <Typography variant="h5" component="h1">{resident ? 'Account' : 'User Settings'}</Typography>
        <Typography variant="body2" color="text.secondary">
          Settings for your account, <strong>{session.email || session.user}</strong>. They follow you to any browser you sign in from.
        </Typography>
      </Stack>

      {hybridSocialSession && (
        <HiddenStaffGatesBanner onSignOut={handleBannerSignOut} busy={signingOut} />
      )}
      {securityLocked && (
        <Alert severity="info">
          Account security settings (email, password, passkeys, and staff SSO) require signing in with your password,
          passkey, or staff SSO.
        </Alert>
      )}

      <Card>
        <CardContent>
          <Stack spacing={1.5}>
            <Typography variant="h6" component="h2">Appearance</Typography>
            <FormControlLabel
              control={
                <Switch
                  checked={session.dark}
                  onChange={(_, checked) => toggleSetting({ dark: checked }, setAppearanceError)}
                />
              }
              label="Dark mode"
            />
            {appearanceError && <Alert severity="error" role="alert">{appearanceError}</Alert>}
          </Stack>
        </CardContent>
      </Card>

      {(portalRelays.length > 0 || relayError) && (
        <Card>
          <CardContent>
            <Stack spacing={1.5}>
              <Typography variant="h6" component="h2">Visible gate relays</Typography>
              {portalRelays.length > 0 && (
                <>
                  <Typography variant="body2" color="text.secondary">
                    Choose which gate open buttons appear in Resident View, the Android app, and Android Auto.
                  </Typography>
                  {portalRelays.map((group) => (
                    <Stack key={group.phone} spacing={0.5}>
                      {portalRelays.length > 1 && (
                        <Typography variant="subtitle2" color="text.secondary">{group.siteName || group.phone}</Typography>
                      )}
                      {group.relays.map((opt) => (
                        <FormControlLabel
                          key={opt.relay}
                          control={
                            <Switch
                              size="small"
                              checked={!opt.hidden}
                              onChange={(_, checked) => toggleRelayVisibility(group.phone, opt.relay, checked)}
                            />
                          }
                          label={opt.name || `Relay ${opt.relay}`}
                        />
                      ))}
                    </Stack>
                  ))}
                </>
              )}
              {relayError && <Alert severity="error" role="alert">{relayError}</Alert>}
            </Stack>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent>
          {securityLocked ? (
            <Stack spacing={1.5} sx={{ maxWidth: 480 }}>
              <Typography variant="h6" component="h2">Email</Typography>
              {session.email ? (
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Typography variant="body2">Confirmed: <strong>{session.email}</strong></Typography>
                  <Chip size="small" color="success" label="confirmed" />
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary">No email address on file.</Typography>
              )}
              <Typography variant="caption" color="text.secondary">
                Sign out and sign in with your password, passkey, or staff SSO to change your email address.
              </Typography>
            </Stack>
          ) : (
            <form onSubmit={saveEmail} autoComplete="off">
              <Stack spacing={2} sx={{ maxWidth: 480 }}>
                <Typography variant="h6" component="h2">Email</Typography>
                <Typography variant="body2" color="text.secondary">
                  Used for password resets, security alerts and notifications. Each email can belong to one account only. A new address works
                  once you open the confirmation link sent to it.
                </Typography>
                {session.email && (
                  <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2">Confirmed: <strong>{session.email}</strong></Typography>
                    <Chip size="small" color="success" label="confirmed" />
                  </Stack>
                )}
                {session.pendingEmail && (
                  <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2">Waiting for confirmation: <strong>{session.pendingEmail}</strong></Typography>
                    <Chip size="small" color="warning" label="check your inbox" />
                    {session.emailEnabled && (
                      <Button size="small" variant="outlined" onClick={resend}>Send the link again</Button>
                    )}
                  </Stack>
                )}
                {!session.emailEnabled && (
                  <Alert severity="warning">This server can&apos;t send email yet, so addresses can&apos;t be confirmed for now.</Alert>
                )}
                <TextField type="email" size="small" fullWidth value={email} onChange={(event) => setEmail(event.target.value)}
                  slotProps={{ htmlInput: { 'aria-label': 'Email address' } }} />
                {session.hasPassword && emailChanges && (
                  <Field label="Your current password">
                    <TextField type="password" size="small" fullWidth value={emailPassword} autoComplete="current-password"
                      onChange={(event) => setEmailPassword(event.target.value)} />
                  </Field>
                )}
                <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button type="submit" variant="contained" disabled={savingEmail}
                    startIcon={savingEmail ? <CircularProgress size={16} color="inherit" /> : undefined}>
                    Save email
                  </Button>
                </Stack>
                {emailFeedback && (
                  <Alert severity={emailFeedback.severity} role={emailFeedback.severity === 'error' ? 'alert' : undefined}>
                    {emailFeedback.text}
                  </Alert>
                )}
              </Stack>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <form onSubmit={savePhone} autoComplete="off">
            <Stack spacing={2} sx={{ maxWidth: 480 }}>
              <Typography variant="h6" component="h2">{resident ? 'Call-box phone number' : 'Phone'}</Typography>
              <Typography variant="body2" color="text.secondary">
                {resident
                  ? 'Linked to your gate directory listing. Updating your 10-digit US/Canada phone number here updates your unit\'s call-box number and syncs to the gate on the next send.'
                  : 'Optional. Admins of your gates can see it, to reach you. A 10-digit number is taken as US/Canada; for other countries start with + and the country code.'}
              </Typography>
              <TextField type="tel" size="small" fullWidth value={phone} placeholder="(214) 555-0100 or +44 20 7946 0958"
                slotProps={{ htmlInput: { inputMode: 'tel', 'aria-label': 'Phone number' } }}
                onChange={(event) => setPhone(event.target.value)} />
              <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Button type="submit" variant="contained" disabled={savingPhone}
                  startIcon={savingPhone ? <CircularProgress size={16} color="inherit" /> : undefined}>
                  Save phone
                </Button>
              </Stack>
              {phoneFeedback && (
                <Alert severity={phoneFeedback.severity} role={phoneFeedback.severity === 'error' ? 'alert' : undefined}>
                  {phoneFeedback.text}
                </Alert>
              )}
            </Stack>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Stack spacing={1.5}>
            <Typography variant="h6" component="h2">Notifications</Typography>
            <Typography variant="body2" color="text.secondary">
              Email alerts go to your confirmed email; push alerts go to your registered devices below. Security emails
              (password or passkey changes, password resets) are always sent.
            </Typography>
            <FormControlLabel
              control={
                <Switch
                  checked={session.notifyAccess}
                  onChange={(_, checked) => toggleSetting({ notifyAccess: checked }, setNotifyError)}
                />
              }
              label="When I'm given access to a gate, removed from one, or my role changes"
            />
            {!resident && !session.isResidentOnly && !hybridSocialSession && (
              <>
                <Divider />
                <Stack spacing={0.5}>
                  <Typography variant="subtitle2" component="h3">Gate Alerts</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Choose which alerts you receive by email and push for gates you administer.
                  </Typography>
                </Stack>
                <Stack spacing={1}>
                  {ALERT_CATEGORIES.map((cat) => {
                    const pref = alertPrefs[cat.key];
                    return (
                      <Stack
                        key={cat.key}
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1.25}
                        sx={{
                          p: 1.5,
                          borderRadius: '12px',
                          bgcolor: 'var(--md-surface-lowest)',
                          alignItems: { sm: 'center' },
                          justifyContent: 'space-between',
                        }}
                      >
                        <Stack spacing={0.25} sx={{ minWidth: 0, flex: 1 }}>
                          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{cat.label}</Typography>
                          <Typography variant="caption" color="text.secondary">{cat.description}</Typography>
                        </Stack>
                        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
                          <FormControlLabel
                            sx={{ m: 0 }}
                            control={
                              <Switch
                                size="small"
                                checked={pref.email}
                                onChange={(_, checked) => { void toggleAlertChannel(cat.key, 'email', checked); }}
                                slotProps={{ input: { 'aria-label': `${cat.label} email alerts` } }}
                              />
                            }
                            label={<Typography variant="caption" color="text.secondary">Email</Typography>}
                          />
                          <FormControlLabel
                            sx={{ m: 0 }}
                            control={
                              <Switch
                                size="small"
                                checked={pref.push}
                                onChange={(_, checked) => { void toggleAlertChannel(cat.key, 'push', checked); }}
                                slotProps={{ input: { 'aria-label': `${cat.label} push alerts` } }}
                              />
                            }
                            label={<Typography variant="caption" color="text.secondary">Push</Typography>}
                          />
                        </Stack>
                      </Stack>
                    );
                  })}
                </Stack>
              </>
            )}
            {notifyError && <Alert severity="error" role="alert">{notifyError}</Alert>}
          </Stack>
        </CardContent>
      </Card>

      {!hybridSocialSession && <PushNotificationsCard />}
      <SocialAccountsCard
        session={session}
        notice={socialLinkNotice}
        onClearNotice={onDismissSocialLinkNotice}
      />
      {!resident && !securityLocked && <SingleSignOn session={session} />}
      {!securityLocked && <Passkeys askPassword={session.hasPassword} stepUpMinutes={session.stepUpMinutes} />}

      {!securityLocked && (
        <Card>
          <CardContent>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="h6" component="h2">Fingerprint step-up keys</Typography>
                {biometricKeys.length > 0 && <Chip size="small" color="primary" label={`${biometricKeys.length}`} />}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                Hardware-backed Android signing keys used for fingerprint step-up confirmations and passkey approvals. Revoking a key removes it from your account.
              </Typography>
              {biometricError && <Alert severity="error" role="alert">{biometricError}</Alert>}
              {biometricKeys.length === 0 ? (
                <Typography variant="body2" color="text.secondary">No fingerprint step-up keys registered.</Typography>
              ) : (
                <Stack spacing={1}>
                  {biometricKeys.map((key) => (
                    <Stack
                      key={key.id}
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={1.25}
                      sx={{
                        p: 1.5,
                        borderRadius: '12px',
                        bgcolor: 'var(--md-surface-lowest)',
                        alignItems: { sm: 'center' },
                        justifyContent: 'space-between',
                      }}
                    >
                      <Stack spacing={0.25} sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{key.label.trim() || 'Android device'}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Added {fmtTime(key.createdAt)} · Last used {key.lastUsedAt ? fmtTime(key.lastUsedAt) : 'never'}
                        </Typography>
                      </Stack>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        disabled={biometricBusyId !== ''}
                        onClick={() => { void revokeBiometricKey(key); }}
                        sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, flexShrink: 0 }}
                      >
                        {biometricBusyId === key.id ? 'Revoking…' : 'Revoke'}
                      </Button>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Stack>
          </CardContent>
        </Card>
      )}

      {!hybridSocialSession && (
        <Card>
          <CardContent>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="h6" component="h2">Connected AI Clients</Typography>
                {aiClients.length > 0 && <Chip size="small" color="primary" label={`${aiClients.length}`} />}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                AI assistants (such as Gemini or Claude) authorized via MCP OAuth to access your DoorKing account. Revoking immediately ends that client&apos;s access.
              </Typography>
              {aiError && <Alert severity="error" role="alert">{aiError}</Alert>}
              {aiClients.length === 0 ? (
                <Typography variant="body2" color="text.secondary">No connected AI clients.</Typography>
              ) : (
                <Stack spacing={1}>
                  {aiClients.map((client) => (
                    <Stack
                      key={client.id}
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={1.25}
                      sx={{
                        p: 1.5,
                        borderRadius: '12px',
                        bgcolor: 'var(--md-surface-lowest)',
                        alignItems: { sm: 'center' },
                        justifyContent: 'space-between',
                      }}
                    >
                      <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{client.clientName}</Typography>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                          {client.relaySummary.flatMap((g) => g.relays.map((r) => (
                            <Chip key={`${g.phone}-${r.relay}`} size="small" color="primary" label={client.relaySummary.length > 1 ? `${g.siteName}: ${r.name}` : r.name} />
                          )))}
                          {client.allowActivity && <Chip size="small" label="Recent activity" />}
                          {client.scopes.includes('doorking:stage') && <Chip size="small" color="warning" label="Staging & relays" />}
                          {client.relaySummary.length === 0 && !client.scopes.includes('doorking:stage') && <Chip size="small" label="Read-only" />}
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                          Connected {fmtTime(client.createdAt)} · Last used {fmtTime(client.lastSeen)}
                        </Typography>
                      </Stack>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        disabled={aiBusyId === client.id}
                        onClick={() => revokeAiClient(client.id)}
                        sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, flexShrink: 0 }}
                      >
                        {aiBusyId === client.id ? 'Revoking…' : 'Revoke'}
                      </Button>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Stack>
          </CardContent>
        </Card>
      )}

      {webFirebaseConfigured && (
        <Card>
          <CardContent>
            <Stack spacing={1.5}>
              <Typography variant="h6" component="h2">Privacy &amp; diagnostics</Typography>
              <FormControlLabel
                control={
                  <Switch
                    checked={diagnosticsEnabled}
                    disabled={togglingDiagnostics}
                    onChange={(_, checked) => { void toggleDiagnostics(checked); }}
                  />
                }
                label="Anonymous analytics & performance"
              />
              <Typography variant="body2" color="text.secondary">
                Sends anonymous usage counts and performance timings with ads disabled and zero personal info, phone numbers, or gate codes. You can turn this off anytime.
              </Typography>
              <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!diagnosticsEnabled || testingDiagnostics}
                  startIcon={testingDiagnostics ? <CircularProgress size={14} color="inherit" /> : undefined}
                  onClick={() => { void runTestDiagnostic(); }}
                >
                  Send test diagnostic
                </Button>
              </Stack>
              {diagnosticsFeedback && (
                <Alert
                  severity={diagnosticsFeedback.severity}
                  role={diagnosticsFeedback.severity === 'error' ? 'alert' : undefined}
                >
                  {diagnosticsFeedback.text}
                </Alert>
              )}
            </Stack>
          </CardContent>
        </Card>
      )}

      {!securityLocked && (
        <Card>
          <CardContent>
            <Stack spacing={2}>
              <Typography variant="h6" component="h2">Password</Typography>
              {!session.passwordAllowed ? (
                <Typography variant="body2" color="text.secondary">
                  Password sign-in is turned off for your account: you sign in with single sign-on (or a passkey).
                </Typography>
              ) : !session.hasPassword ? (
                <Typography variant="body2" color="text.secondary">
                  Your account has no password: you sign in with single sign-on, social login, or a passkey. To set one, use &ldquo;Forgot your password?&rdquo; on the
                  sign-in page; it needs a confirmed email.
                </Typography>
              ) : (
                <>
                  <Typography variant="body2" color="text.secondary">
                    Only you can change your password. Changing it signs you out on every other browser.
                  </Typography>
                  <PasswordForm submitLabel="Change password" onChanged={() => {}} />
                </>
              )}
            </Stack>
          </CardContent>
        </Card>
      )}

      {onSignOut && (
        <Card>
          <CardContent>
            <Button variant="contained" color="error" fullWidth startIcon={<LogoutIcon />} onClick={onSignOut}>
              Sign out
            </Button>
          </CardContent>
        </Card>
      )}
    </Stack>
  );
}
