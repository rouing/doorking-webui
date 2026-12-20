/**
 * @module web/ui/settings/PortalAdminCards
 *
 * Admin cards in System Settings for configuring the Resident Self-Service Portal & "Buzz Me In" PWA and viewing
 * the per-gate Login Audit Log.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControlLabel,
  Paper,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { ConnType, GateCapabilities, GatePrefs, LoginAuditEntry, ResidentPortalPrefs, ResidentRequest, SuspiciousReport, SystemFamily } from '../types.ts';
import { DEFAULT_RESIDENT_PORTAL_PREFS, liveRelaysUnavailableNote, normalizeCapabilities } from '../lib/shared.ts';
import { errorText, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { fmtTime, openableRelaysOf, relayLabel } from '../format.ts';
import { usePhone } from '../phone.ts';
import { Field } from '../panes/fields.tsx';
import { ResidentRequestsSection, SuspiciousReportsSection } from '../panes/AuditSections.tsx';

interface ResidentPortalSettingsCardProps {
  prefs: GatePrefs;
  gapi: GateApi;
  socialConfigured?: boolean;
  liveRelays?: boolean; // the gate's connection type supports live relays (and so Buzz Me In)
  serverInitiated?: boolean; // false for Local RS-232 gates (no unattended auto-send)
  connType?: ConnType;
  systemFamily?: SystemFamily;
  capabilities?: Partial<GateCapabilities>;
  openableRelays?: number[];
  onSaved: () => Promise<void>;
}

export function ResidentPortalSettingsCard({
  prefs,
  gapi,
  socialConfigured,
  liveRelays = true,
  serverInitiated = true,
  connType,
  systemFamily,
  capabilities,
  openableRelays: serverOpenableRelays,
  onSaved,
}: ResidentPortalSettingsCardProps) {
  const portalJson = JSON.stringify(prefs.residentPortal || {});
  const initial: ResidentPortalPrefs = { ...DEFAULT_RESIDENT_PORTAL_PREFS, ...(prefs.residentPortal || {}) };
  const [cfg, setCfg] = useState<ResidentPortalPrefs>(initial);
  const [pulseText, setPulseText] = useState(String(initial.pulseSeconds));
  const [rerollsText, setRerollsText] = useState(String(initial.maxRerollsPerDay));
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const prevPortalJson = useRef(portalJson);
  const caps = normalizeCapabilities(capabilities, systemFamily);
  const is1812 = caps.systemFamily === 'series1812';
  const openableRelays = openableRelaysOf(prefs, caps.systemFamily, serverOpenableRelays);

  useEffect(() => {
    if (prevPortalJson.current === portalJson) return;
    prevPortalJson.current = portalJson;
    const next: ResidentPortalPrefs = { ...DEFAULT_RESIDENT_PORTAL_PREFS, ...(prefs.residentPortal || {}) };
    setCfg(next);
    setPulseText(String(next.pulseSeconds));
    setRerollsText(String(next.maxRerollsPerDay));
  }, [portalJson, prefs.residentPortal]);

  const parsedPulse = pulseText.trim() === '' ? NaN : Number(pulseText);
  const pulseInvalid = cfg.enabled && cfg.buzzEnabled && (!Number.isInteger(parsedPulse) || parsedPulse < 2 || parsedPulse > 15);
  const parsedRerolls = rerollsText.trim() === '' ? NaN : Number(rerollsText);
  const rerollsInvalid = cfg.enabled && (!Number.isInteger(parsedRerolls) || parsedRerolls < 0 || parsedRerolls > 10);

  const toggleRelay = (relay: number, checked: boolean) => {
    const next = checked
      ? [...new Set([...cfg.buzzRelays, relay])].sort((a, b) => a - b)
      : cfg.buzzRelays.filter((r) => r !== relay);
    setCfg({ ...cfg, buzzRelays: next.length ? next : [0] });
  };

  const buildPayload = (base: ResidentPortalPrefs): ResidentPortalPrefs => ({
    ...base,
    pulseSeconds: Number.isInteger(parsedPulse) && parsedPulse >= 2 && parsedPulse <= 15 ? parsedPulse : base.pulseSeconds,
    maxRerollsPerDay: Number.isInteger(parsedRerolls) && parsedRerolls >= 0 && parsedRerolls <= 10 ? parsedRerolls : base.maxRerollsPerDay,
  });

  const toggleEnabled = async (enabled: boolean) => {
    const prev = cfg;
    const next = buildPayload({ ...cfg, enabled });
    setCfg(next);
    setBusy(true);
    setError('');
    setInfo('Saving…');
    try {
      await gapi('PUT', '/prefs', { residentPortal: next });
      await onSaved();
      setInfo(enabled ? 'Resident Self-Service Portal enabled.' : 'Resident Self-Service Portal disabled.');
    } catch (err) {
      setCfg(prev);
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (pulseInvalid || rerollsInvalid) {
      setError('Fix the highlighted fields before saving.');
      return;
    }
    const payload = buildPayload(cfg);
    setCfg(payload);
    setPulseText(String(payload.pulseSeconds));
    setRerollsText(String(payload.maxRerollsPerDay));
    setBusy(true);
    setError('');
    setInfo('Saving…');
    try {
      await gapi('PUT', '/prefs', { residentPortal: payload });
      await onSaved();
      setInfo('Resident Portal settings saved.');
    } catch (err) {
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent>
        <Stack spacing={2}>
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Stack spacing={0.5} sx={{ flex: '1 1 20rem' }}>
              <Typography variant="h6" component="h2">Resident Self-Service Portal</Typography>
              <Typography variant="body2" color="text.secondary">
                Lets enabled residents sign in by email (password, passkey, or enabled social login; no staff SSO) to view their own gate access, reroll
                their {caps.entryCodeDigits}-digit code, inspect their own activity, report suspicious opens, and optionally buzz the gate open.
              </Typography>
            </Stack>
            <Switch
              checked={cfg.enabled}
              disabled={busy}
              onChange={(_, enabled) => toggleEnabled(enabled)}
              slotProps={{ input: { 'aria-label': 'Enable Resident Self-Service Portal' } }}
            />
          </Stack>
          {cfg.enabled && (
            <>
              <Stack spacing={1}>
                <FormControlLabel
                  control={<Switch size="small" checked={cfg.buzzEnabled} onChange={(_, checked) => setCfg({ ...cfg, buzzEnabled: checked })} />}
                  label="Enable “Buzz Me In” remote gate opening (momentary pulse backed by auto-release timer)"
                />
                {!liveRelays && (
                  <Alert severity="info">
                    {`${liveRelaysUnavailableNote(connType, caps.systemFamily)} Residents see no Buzz Me In buttons.`}
                  </Alert>
                )}
                {cfg.buzzEnabled && (
                  <Stack direction="row" spacing={3} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', pl: 3 }}>
                    <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography variant="body2" color="text.secondary">Relays for residents (admins always see all):</Typography>
                      {openableRelays.map((r) => (
                        <FormControlLabel
                          key={r}
                          sx={{ mr: 0 }}
                          control={<Switch size="small" checked={cfg.buzzRelays.includes(r)} onChange={(_, checked) => toggleRelay(r, checked)} />}
                          label={relayLabel(prefs.relayLabels, r)}
                        />
                      ))}
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">Pulse (sec):</Typography>
                      <TextField
                        size="small"
                        type="number"
                        value={pulseText}
                        error={pulseInvalid}
                        helperText={pulseInvalid ? '2–15 sec' : undefined}
                        slotProps={{ htmlInput: { min: 2, max: 15, 'aria-label': 'Pulse duration in seconds' } }}
                        sx={{ width: '6rem' }}
                        onChange={(e) => setPulseText(e.target.value)}
                      />
                    </Stack>
                    <FormControlLabel
                      sx={{ mr: 0 }}
                      control={<Switch size="small" checked={cfg.requirePasskeyForBuzz} onChange={(_, checked) => setCfg({ ...cfg, requirePasskeyForBuzz: checked })} />}
                      label="Require passkey confirmation to buzz"
                    />
                  </Stack>
                )}
                <Stack spacing={0.25}>
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        disabled={!serverInitiated}
                        checked={serverInitiated && cfg.autoSendReroll}
                        onChange={(_, checked) => setCfg({ ...cfg, autoSendReroll: checked })}
                      />
                    }
                    label="Auto-send to gate immediately when a resident rerolls their entry code (off = save to working copy & notify admins / wait for scheduled send)"
                  />
                  {!serverInitiated ? (
                    <Typography variant="caption" color="text.secondary" sx={{ pl: 4.5 }}>
                      Unavailable on Local RS-232 gates — resident code rerolls stay staged in the working copy until the next Local RS-232 sync.
                    </Typography>
                  ) : is1812 && !caps.writesEnabled ? (
                    <Typography variant="caption" color="text.secondary" sx={{ pl: 4.5 }}>
                      Writes to this 1812 gate are currently disabled — resident code rerolls stay staged in the working copy until writes are enabled.
                    </Typography>
                  ) : null}
                </Stack>
                {caps.supportsHiddenDirectory && (
                  <Stack spacing={0.25}>
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          disabled={!serverInitiated}
                          checked={serverInitiated && Boolean(cfg.autoSendVisibility)}
                          onChange={(_, checked) => setCfg({ ...cfg, autoSendVisibility: checked })}
                        />
                      }
                      label="Auto-send to gate immediately when a resident hides or unhides themselves"
                    />
                    {!serverInitiated && (
                      <Typography variant="caption" color="text.secondary" sx={{ pl: 4.5 }}>
                        Unavailable on Local RS-232 gates — directory visibility changes stay staged in the working copy until the next Local RS-232 sync.
                      </Typography>
                    )}
                  </Stack>
                )}
                <FormControlLabel
                  control={<Switch size="small" checked={cfg.showSnapshots} onChange={(_, checked) => setCfg({ ...cfg, showSnapshots: checked })} />}
                  label="Allow residents to view camera snapshots for their own unit's activity"
                />
                <FormControlLabel
                  control={<Switch size="small" checked={cfg.allowRequests} onChange={(_, checked) => setCfg({ ...cfg, allowRequests: checked })} />}
                  label="Allow residents to submit self-service change requests"
                />
                <Stack spacing={0.25}>
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={cfg.allowSocialLogin !== false}
                        onChange={(_, checked) => setCfg({ ...cfg, allowSocialLogin: checked })}
                      />
                    }
                    label="Allow resident social sign-in"
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ pl: 4.5 }}>
                    Let residents sign in to this gate&apos;s Resident Portal with server-configured social providers
                    (Google, Microsoft, Apple, Facebook, LinkedIn). Staff and admins can never access gate management
                    via social login.
                    {socialConfigured === false && ' No social providers are currently configured on this server.'}
                  </Typography>
                </Stack>
              </Stack>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, gap: 2, maxWidth: 420 }}>
                <Field label="Max entry code rerolls per 24h (0 = off)">
                  <TextField
                    size="small"
                    type="number"
                    value={rerollsText}
                    error={rerollsInvalid}
                    helperText={rerollsInvalid ? 'Enter 0–10' : undefined}
                    slotProps={{ htmlInput: { min: 0, max: 10, 'aria-label': 'Max entry code rerolls per 24h' } }}
                    onChange={(e) => setRerollsText(e.target.value)}
                  />
                </Field>
              </Box>
            </>
          )}
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant="contained" disabled={busy || pulseInvalid || rerollsInvalid} onClick={save}>Save portal settings</Button>
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}

export interface PortalReviewsSectionProps {
  gapi: GateApi;
  onReload?: () => Promise<void> | void;
}

/**
 * Admin review cards for Suspicious Activity Reports and Pending Resident Requests, mounted lazily inside
 * System Settings → Security & Resident Portal so they only fetch when the accordion expands.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function PortalReviewsSection({ gapi, onReload }: PortalReviewsSectionProps) {
  const [reports, setReports] = useState<SuspiciousReport[]>([]);
  const [requests, setRequests] = useState<ResidentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const [error, setError] = useState('');
  const [partialWarning, setPartialWarning] = useState('');
  const reqId = useRef(0);
  const isAdmin = useIsAdmin();
  const readOnly = useReadOnly();
  const phone = usePhone();

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    setPartialWarning('');
    try {
      const [repsRes, reqsRes] = await Promise.allSettled([
        gapi<{ reports: SuspiciousReport[] }>('GET', '/suspicious-reports'),
        gapi<{ requests: ResidentRequest[] }>('GET', '/resident-requests'),
      ]);
      if (reqId.current !== id) return;
      const warnings: string[] = [];
      if (repsRes.status === 'fulfilled') setReports(repsRes.value.reports);
      else warnings.push(`Suspicious reports unavailable: ${errorText(repsRes.reason)}`);
      if (reqsRes.status === 'fulfilled') setRequests(reqsRes.value.requests);
      else warnings.push(`Resident requests unavailable: ${errorText(reqsRes.reason)}`);
      if (warnings.length === 2) setError(warnings.join(' · '));
      else if (warnings.length === 1) setPartialWarning(warnings[0]);
    } catch (err) {
      if (reqId.current !== id) return;
      setError(errorText(err));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi]);

  useEffect(() => {
    void load();
    return () => { reqId.current++; };
  }, [load]);

  const resolveReport = async (id: number) => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setError('');
    try {
      await gapi('POST', `/suspicious-reports/${id}/resolve`, {});
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  const reviewRequest = async (id: number, decision: 'approved' | 'rejected') => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setError('');
    try {
      await gapi('POST', `/resident-requests/${id}/review`, { decision, apply: decision === 'approved' });
      await load();
      if (decision === 'approved') await onReload?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'flex-end' }}>
        {loading && <CircularProgress size={16} />}
        <Button size="small" variant="outlined" color="inherit" disabled={loading || actionBusy} onClick={load}>
          Refresh reports &amp; requests
        </Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {partialWarning && <Alert severity="warning">{partialWarning}</Alert>}
      <Box component="fieldset" disabled={actionBusy} sx={{ border: 0, m: 0, p: 0, minWidth: 0, opacity: actionBusy ? 0.6 : 1 }}>
        <Stack spacing={2}>
          <SuspiciousReportsSection
            reports={reports}
            isAdmin={isAdmin}
            phone={phone}
            showEmpty
            onResolve={resolveReport}
          />
          <ResidentRequestsSection
            requests={requests}
            readOnly={readOnly || !isAdmin}
            phone={phone}
            showEmpty
            onReview={reviewRequest}
          />
        </Stack>
      </Box>
    </Stack>
  );
}

interface LoginAuditCardProps {
  gapi: GateApi;
}

const AUDIT_PAGE = 10;

/**
 * Collapsible Admin Login Audit Log card (staff + resident sign-ins and failed attempts), rendered as paged compact
 * cards so long histories stay scannable on phones.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function LoginAuditCard({ gapi }: LoginAuditCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<LoginAuditEntry[]>([]);
  const [filter, setFilter] = useState<'all' | 'failed'>('all');
  const [shown, setShown] = useState(AUDIT_PAGE);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    try {
      const reply = await gapi<{ entries: LoginAuditEntry[] }>('GET', `/login-audit?limit=200${filter === 'failed' ? '&outcome=failed' : ''}`);
      if (reqId.current === id) setEntries(reply.entries);
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi, filter]);

  useEffect(() => {
    setShown(AUDIT_PAGE);
    if (expanded) void load();
  }, [expanded, load]);

  const visible = entries.slice(0, shown);

  return (
    <Accordion
      disableGutters
      elevation={0}
      expanded={expanded}
      onChange={(_, open) => setExpanded(open)}
      sx={{ border: 'none', borderRadius: '16px !important', bgcolor: 'var(--md-surface-high)' }}
    >
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', pr: 1 }} useFlexGap>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 500 }}>
            Login audit log{entries.length > 0 ? ` (${entries.length})` : ''}
          </Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0 }}>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Typography variant="body2" color="text.secondary">
              Recent sign-in attempts for staff and residents on this gate (retained for 180 days).
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={filter}
                aria-label="Filter login audit entries"
                onChange={(_, next) => { if (next) setFilter(next); }}
              >
                <ToggleButton value="all">All</ToggleButton>
                <ToggleButton value="failed">Failures</ToggleButton>
              </ToggleButtonGroup>
              <Button size="small" variant="outlined" disabled={loading} onClick={load}>Refresh</Button>
            </Stack>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          {loading && !entries.length ? (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <CircularProgress size={18} />
              <Typography variant="body2" color="text.secondary">Loading login events…</Typography>
            </Stack>
          ) : !entries.length ? (
            <Typography variant="body2" color="text.secondary">No login events recorded yet.</Typography>
          ) : (
            <Stack spacing={1}>
              {visible.map((entry) => (
                <Paper key={entry.id} elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
                  <Stack spacing={0.5}>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                      <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{entry.username || entry.identifier}</Typography>
                        {entry.role && (
                          <Chip
                            size="small"
                            label={entry.role}
                            color={entry.role === 'resident' ? 'success' : 'primary'}
                          />
                        )}
                      </Stack>
                      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                        <Chip size="small" label={entry.method} />
                        <Chip
                          size="small"
                          label={entry.outcome}
                          color={entry.outcome === 'success' ? 'success' : entry.outcome === 'rate_limited' ? 'warning' : 'error'}
                        />
                      </Stack>
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {fmtTime(entry.createdAt)} · {entry.ip}
                    </Typography>
                    {entry.reason && (
                      <Typography variant="caption" color="error.main">{entry.reason}</Typography>
                    )}
                  </Stack>
                </Paper>
              ))}
              {entries.length > shown && (
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', pt: 0.5 }}>
                  <Button size="small" variant="outlined" onClick={() => setShown((n) => n + AUDIT_PAGE)}>
                    Show {Math.min(AUDIT_PAGE, entries.length - shown)} more
                  </Button>
                  <Typography variant="caption" color="text.secondary">
                    Showing {shown} of {entries.length}
                  </Typography>
                </Stack>
              )}
            </Stack>
          )}
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}
