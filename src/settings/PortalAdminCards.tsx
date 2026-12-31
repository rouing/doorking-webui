/**
 * @module web/ui/settings/PortalAdminCards
 *
 * Admin sections in System Settings for configuring the Resident Self-Service Portal & "Buzz Me In" PWA and viewing
 * the per-gate Login Audit Log.
 */
import { useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { PrefsReloadContext } from '../gate-data.ts';
import {
  createEditModel,
  createEditModelReducer,
  requestBody,
  shownValues,
} from '../lib/form-edits.ts';
import {
  buildPortalSavePatch,
  parseBuzzRelays,
  portalLockedKeys,
  portalModelValues,
  type PortalFormValues,
} from '../lib/prefs-forms.ts';
import { Button, ButtonGroup, ButtonGroupItem, LoadingIndicator, Switch } from 'material/react';
import type {
  BoardRevision,
  ConnType,
  GateCapabilities,
  GatePrefs,
  LoginAuditEntry,
  ResidentRequest,
  SuspiciousReport,
  SystemFamily,
} from '../types.ts';
import { DEFAULT_RESIDENT_PORTAL_PREFS, liveRelaysUnavailableNote } from '../lib/shared.ts';
import { errorText, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { fmtTime, relayLabel } from '../format.ts';
import { DroppedEditsNotice } from './settings-primitives.tsx';
import { usePhone } from '../phone.ts';
import { Field } from '../panes/fields.tsx';
import { ResidentRequestsSection, SuspiciousReportsSection } from '../panes/AuditSections.tsx';
import {
  Accordion,
  Alert,
  DisabledFieldset,
  FieldRow,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

interface ResidentPortalSettingsCardProps {
  prefs: GatePrefs;
  gapi: GateApi;
  socialConfigured?: boolean;
  liveRelays?: boolean; // the gate's connection type supports live relays (and so Buzz Me In)
  serverInitiated?: boolean; // false for Local RS-232 gates (no unattended auto-send)
  connType?: ConnType;
  systemFamily?: SystemFamily;
  capabilities: GateCapabilities;
  boardRevision?: BoardRevision | null;
  openableRelays: number[];
  onSaved: () => Promise<void>;
}

export function ResidentPortalSettingsCard({
  prefs,
  gapi: _gapi,
  socialConfigured,
  liveRelays = true,
  serverInitiated = true,
  connType,
  systemFamily,
  capabilities,
  boardRevision,
  openableRelays: serverOpenableRelays,
  onSaved,
}: ResidentPortalSettingsCardProps) {
  const pageDisabled = usePageDisabled();
  const prefsReload = useContext(PrefsReloadContext);
  const portalJson = JSON.stringify(prefs.residentPortal || {});
  const supportsHiddenDirectory = Boolean(capabilities.supportsHiddenDirectory);
  const openableRelays = serverOpenableRelays;
  const buzzRelaysStored = Array.isArray(prefs.residentPortal?.buzzRelays);
  const lockCaps = useMemo(
    () => ({ serverInitiated, supportsHiddenDirectory }),
    [serverInitiated, supportsHiddenDirectory],
  );
  const portalEditReducer = useMemo(
    () => createEditModelReducer<PortalFormValues>((values) => portalLockedKeys(values, lockCaps)),
    [lockCaps],
  );
  const [portalModel, dispatchPortal] = useReducer(portalEditReducer, undefined, () =>
    createEditModel<PortalFormValues>(
      portalModelValues(prefs.residentPortal, openableRelays),
      prefsReload.revision,
    ),
  );
  const shown = shownValues(portalModel);
  const buzzRelays = parseBuzzRelays(shown.buzzRelays);
  const cfg = {
    ...DEFAULT_RESIDENT_PORTAL_PREFS,
    ...shown,
    buzzRelays,
    pulseSeconds: Number(shown.pulseSeconds) || DEFAULT_RESIDENT_PORTAL_PREFS.pulseSeconds,
    maxRerollsPerDay:
      Number(shown.maxRerollsPerDay) || DEFAULT_RESIDENT_PORTAL_PREFS.maxRerollsPerDay,
  };
  const pulseText = shown.pulseSeconds;
  const rerollsText = shown.maxRerollsPerDay;
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const defaultRelayKey = buzzRelaysStored ? '' : String(openableRelays[0] ?? '');
  const prevPortalJson = useRef(portalJson);
  const prevRevision = useRef(prefsReload.revision);
  const prevDefaultRelayKey = useRef(defaultRelayKey);
  const caps = capabilities;
  const is1812 = (systemFamily ?? caps.systemFamily) === 'series1812';

  useEffect(() => {
    if (
      prevPortalJson.current === portalJson &&
      prevRevision.current === prefsReload.revision &&
      prevDefaultRelayKey.current === defaultRelayKey
    ) {
      return;
    }
    prevPortalJson.current = portalJson;
    prevRevision.current = prefsReload.revision;
    prevDefaultRelayKey.current = defaultRelayKey;
    const nextValues = portalModelValues(prefs.residentPortal, openableRelays);
    dispatchPortal({
      type: 'reloaded',
      values: nextValues,
      revision: prefsReload.revision,
    });
  }, [portalJson, prefs.residentPortal, prefsReload.revision, defaultRelayKey, openableRelays]);

  // Run the reducer's settle step whenever gate capabilities change, even at the same revision.
  useEffect(() => {
    dispatchPortal({ type: 'settle' });
  }, [lockCaps]);

  const parsedPulse = pulseText.trim() === '' ? NaN : Number(pulseText);
  const pulseInvalid =
    cfg.enabled &&
    cfg.buzzEnabled &&
    (!Number.isInteger(parsedPulse) || parsedPulse < 2 || parsedPulse > 15);
  const parsedRerolls = rerollsText.trim() === '' ? NaN : Number(rerollsText);
  const rerollsInvalid =
    cfg.enabled && (!Number.isInteger(parsedRerolls) || parsedRerolls < 0 || parsedRerolls > 10);

  const setPortal = <K extends keyof PortalFormValues>(key: K, value: PortalFormValues[K]) => {
    dispatchPortal({ type: 'edit', key, value });
  };

  const toggleRelay = (relay: number, checked: boolean) => {
    const next = checked
      ? [...new Set([...buzzRelays, relay])].sort((a, b) => a - b)
      : buzzRelays.filter((r) => r !== relay);
    setPortal('buzzRelays', next.join(','));
  };

  const toggleEnabled = async (enabled: boolean) => {
    if (!prefsReload.loaded || busy || portalModel.revision === null) return;
    const basedOn = portalModel.revision;
    const body: Partial<typeof DEFAULT_RESIDENT_PORTAL_PREFS> = { enabled };
    const submitted: Partial<PortalFormValues> = { enabled };
    if (enabled && !buzzRelaysStored && shown.buzzEnabled) {
      body.buzzRelays = parseBuzzRelays(shown.buzzRelays);
      submitted.buzzRelays = shown.buzzRelays;
    }
    setBusy(true);
    setError('');
    setInfo('Saving…');
    try {
      const reply = await prefsReload.savePrefs({ residentPortal: body }, basedOn);
      const nextValues = portalModelValues(reply.residentPortal, openableRelays);
      dispatchPortal({
        type: 'saveOk',
        submitted,
        answer: nextValues,
        revision: reply.revision ?? basedOn,
      });
      await onSaved();
      setInfo(
        enabled
          ? 'Resident Self-Service Portal enabled.'
          : 'Resident Self-Service Portal disabled.',
      );
    } catch (err) {
      // Keep all other unsaved portal edits untouched when the immediate toggle fails.
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!prefsReload.loaded || busy || portalModel.revision === null) return;
    const basedOn = portalModel.revision;
    if (pulseInvalid || rerollsInvalid) {
      setError('Fix the highlighted fields before saving.');
      return;
    }
    const submittedSnapshot = requestBody(portalModel);
    const patch = buildPortalSavePatch(portalModel, { caps: lockCaps, buzzRelaysStored });
    const submittedKeys = Object.keys(patch);
    if (submittedKeys.length === 0) {
      setError('');
      setInfo('No changes to save.');
      return;
    }
    setBusy(true);
    setError('');
    setInfo('Saving…');
    dispatchPortal({ type: 'submit', keys: submittedKeys });
    try {
      const reply = await prefsReload.savePrefs({ residentPortal: patch }, basedOn);
      dispatchPortal({
        type: 'saveOk',
        submitted: submittedSnapshot,
        answer: portalModelValues(reply.residentPortal, openableRelays),
        revision: reply.revision ?? basedOn,
      });
      await onSaved();
      setInfo('Resident Portal settings saved.');
    } catch (err) {
      dispatchPortal({ type: 'saveFailed', keys: submittedKeys });
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const disabled = busy || pageDisabled || !prefsReload.loaded;

  return (
    <Stack gap={16}>
      <Inline gap={16} align="center" justify="space-between" wrap>
        <Stack gap={4} style={{ flex: '1 1 20rem' }}>
          <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
            Resident Self-Service Portal
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Lets enabled residents sign in by email (password, passkey, or enabled social login; no
            staff SSO) to view their own gate access, reroll their {caps.entryCodeDigits}-digit
            code, inspect their own activity, report suspicious opens, and optionally buzz the gate
            open.
          </Typography>
        </Stack>
        <Switch
          checked={cfg.enabled}
          disabled={disabled}
          aria-label="Enable Resident Self-Service Portal"
          onChange={(event) => {
            void toggleEnabled(event.detail.checked);
          }}
        />
      </Inline>
      {cfg.enabled && (
        <>
          <Stack gap={10}>
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={cfg.buzzEnabled}
                  disabled={disabled}
                  onChange={(event) => setPortal('buzzEnabled', event.detail.checked)}
                />
              }
              label="Enable “Buzz Me In” remote gate opening (momentary pulse backed by auto-release timer)"
            />
            {!liveRelays && (
              <Alert severity="info">
                {`${liveRelaysUnavailableNote(connType, caps.systemFamily, caps, boardRevision)} Residents see no Buzz Me In buttons.`}
              </Alert>
            )}
            {cfg.buzzEnabled && (
              <Inline gap={20} align="center" wrap style={{ paddingLeft: 24 }}>
                <Inline gap={12} align="center" wrap>
                  <Typography as="span" variant="bodyMedium" tone="muted">
                    Relays for residents (admins always see all):
                  </Typography>
                  {openableRelays.map((r) => {
                    const name = relayLabel(prefs.relayLabels, r);
                    return (
                      <FieldRow
                        key={r}
                        disabled={disabled}
                        control={
                          <Switch
                            checked={cfg.buzzRelays.includes(r)}
                            disabled={disabled}
                            aria-label={`Allow residents to buzz ${name}`}
                            onChange={(event) => toggleRelay(r, event.detail.checked)}
                          />
                        }
                        label={name}
                      />
                    );
                  })}
                </Inline>
                <Inline gap={8} align="center">
                  <Typography as="span" variant="bodyMedium" tone="muted">
                    Pulse (sec):
                  </Typography>
                  <NativeField
                    type="number"
                    min={2}
                    max={15}
                    disabled={disabled}
                    value={pulseText}
                    error={pulseInvalid}
                    supportingText={pulseInvalid ? '2–15 sec' : undefined}
                    aria-label="Pulse duration in seconds"
                    wrapperStyle={{ width: '6.5rem' }}
                    onChange={(e) => setPortal('pulseSeconds', e.target.value)}
                  />
                </Inline>
                <FieldRow
                  disabled={disabled}
                  control={
                    <Switch
                      checked={cfg.requirePasskeyForBuzz}
                      disabled={disabled}
                      onChange={(event) => setPortal('requirePasskeyForBuzz', event.detail.checked)}
                    />
                  }
                  label="Require passkey confirmation to buzz"
                />
              </Inline>
            )}
            <Stack gap={2}>
              <FieldRow
                disabled={disabled || !serverInitiated}
                control={
                  <Switch
                    disabled={disabled || !serverInitiated}
                    checked={serverInitiated && cfg.autoSendReroll}
                    onChange={(event) => setPortal('autoSendReroll', event.detail.checked)}
                  />
                }
                label="Auto-send to gate immediately when a resident rerolls their entry code (off = save to working copy & notify admins / wait for scheduled send)"
              />
              {!serverInitiated ? (
                <Typography variant="labelSmall" tone="muted" style={{ paddingLeft: 36 }}>
                  Unavailable on Local RS-232 gates — resident code rerolls stay staged in the
                  working copy until the next Local RS-232 sync.
                </Typography>
              ) : is1812 && !caps.writesEnabled ? (
                <Typography variant="labelSmall" tone="muted" style={{ paddingLeft: 36 }}>
                  Writes to this 1812 gate are currently disabled — resident code rerolls stay
                  staged in the working copy until writes are enabled.
                </Typography>
              ) : null}
            </Stack>
            {caps.supportsHiddenDirectory && (
              <Stack gap={2}>
                <FieldRow
                  disabled={disabled || !serverInitiated}
                  control={
                    <Switch
                      disabled={disabled || !serverInitiated}
                      checked={serverInitiated && Boolean(cfg.autoSendVisibility)}
                      onChange={(event) => setPortal('autoSendVisibility', event.detail.checked)}
                    />
                  }
                  label="Auto-send to gate immediately when a resident hides or unhides themselves"
                />
                {!serverInitiated && (
                  <Typography variant="labelSmall" tone="muted" style={{ paddingLeft: 36 }}>
                    Unavailable on Local RS-232 gates — directory visibility changes stay staged in
                    the working copy until the next Local RS-232 sync.
                  </Typography>
                )}
              </Stack>
            )}
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={cfg.showSnapshots}
                  disabled={disabled}
                  onChange={(event) => setPortal('showSnapshots', event.detail.checked)}
                />
              }
              label="Allow residents to view camera snapshots for their own unit's activity"
            />
            <FieldRow
              disabled={disabled}
              control={
                <Switch
                  checked={cfg.allowRequests}
                  disabled={disabled}
                  onChange={(event) => setPortal('allowRequests', event.detail.checked)}
                />
              }
              label="Allow residents to submit self-service change requests"
            />
            <Stack gap={2}>
              <FieldRow
                disabled={disabled}
                control={
                  <Switch
                    checked={cfg.allowSocialLogin !== false}
                    disabled={disabled}
                    onChange={(event) => setPortal('allowSocialLogin', event.detail.checked)}
                  />
                }
                label="Allow resident social sign-in"
              />
              <Typography variant="labelSmall" tone="muted" style={{ paddingLeft: 36 }}>
                Let residents sign in to this gate&apos;s Resident Portal with server-configured
                social providers (Google, Microsoft, Apple, Facebook, LinkedIn). Staff and admins
                can never access gate management via social login.
                {socialConfigured === false &&
                  ' No social providers are currently configured on this server.'}
              </Typography>
            </Stack>
          </Stack>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
              gap: 16,
              maxWidth: 420,
            }}
          >
            <Field label="Max entry code rerolls per 24h (0 = off)">
              <NativeField
                type="number"
                fullWidth
                min={0}
                max={10}
                disabled={disabled}
                value={rerollsText}
                error={rerollsInvalid}
                supportingText={rerollsInvalid ? 'Enter 0–10' : undefined}
                aria-label="Max entry code rerolls per 24h"
                onChange={(e) => setPortal('maxRerollsPerDay', e.target.value)}
              />
            </Field>
          </div>
        </>
      )}
      <Inline gap={16} align="center" wrap>
        <Button
          variant="filled"
          disabled={disabled || pulseInvalid || rerollsInvalid}
          onClick={() => {
            void save();
          }}
        >
          Save portal settings
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      <DroppedEditsNotice
        fields={portalModel.droppedByReload}
        lockedFields={portalModel.lockedByReload}
      />
      {prefsReload.failed && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>Could not reload preferences ({prefsReload.error}).</span>
            <Button size="s" variant="tonal" onClick={() => void prefsReload.retry()}>
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}

export interface PortalReviewsSectionProps {
  gapi: GateApi;
  onReload?: () => Promise<void> | void;
}

/**
 * Admin review sections for Suspicious Activity Reports and Pending Resident Requests, mounted lazily inside
 * System Settings → Security & Resident Portal so they only fetch when the accordion expands.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function PortalReviewsSection({ gapi, onReload }: PortalReviewsSectionProps) {
  const pageDisabled = usePageDisabled();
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
      if (repsRes.status !== 'fulfilled')
        warnings.push(`Suspicious reports unavailable: ${errorText(repsRes.reason)}`);
      if (reqsRes.status === 'fulfilled') setRequests(reqsRes.value.requests);
      if (reqsRes.status !== 'fulfilled')
        warnings.push(`Resident requests unavailable: ${errorText(reqsRes.reason)}`);
      if (warnings.length === 2) setError(warnings.join(' · '));
      if (warnings.length === 1 && warnings[0]) setPartialWarning(warnings[0]);
    } catch (err) {
      if (reqId.current !== id) return;
      setError(errorText(err));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi]);

  useEffect(() => {
    void load();
    return () => {
      reqId.current += 1;
    };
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
      await gapi('POST', `/resident-requests/${id}/review`, {
        decision,
        apply: decision === 'approved',
      });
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
    <Stack gap={16}>
      <Inline gap={12} align="center" justify="flex-end">
        {loading && <LoadingIndicator size={24} aria-label="Loading reports and requests" />}
        <Button
          size="s"
          variant="tonal"
          disabled={pageDisabled || loading || actionBusy}
          onClick={() => {
            void load();
          }}
        >
          Refresh reports &amp; requests
        </Button>
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}
      {partialWarning && <Alert severity="warning">{partialWarning}</Alert>}
      <DisabledFieldset disabled={actionBusy}>
        <Stack gap={16}>
          <SuspiciousReportsSection
            reports={reports}
            isAdmin={isAdmin}
            phone={phone}
            showEmpty
            cardLevel={2}
            onResolve={(id) => {
              void resolveReport(id);
            }}
          />
          <ResidentRequestsSection
            requests={requests}
            readOnly={readOnly || !isAdmin}
            phone={phone}
            showEmpty
            cardLevel={2}
            onReview={(id, decision) => {
              void reviewRequest(id, decision);
            }}
          />
        </Stack>
      </DisabledFieldset>
    </Stack>
  );
}

interface LoginAuditCardProps {
  gapi: GateApi;
}

const AUDIT_PAGE = 10;

/**
 * Collapsible Admin Login Audit Log card (staff + resident sign-ins and failed attempts), rendered as paged compact
 * cards so long histories stay scannable on phones. Standalone L1 Accordion on History page.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function LoginAuditCard({ gapi }: LoginAuditCardProps) {
  const pageDisabled = usePageDisabled();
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
      const reply = await gapi<{ entries: LoginAuditEntry[] }>(
        'GET',
        `/login-audit?limit=200${filter === 'failed' ? '&outcome=failed' : ''}`,
      );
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
      expanded={expanded}
      onChange={setExpanded}
      summary={
        <Typography as="span" variant="titleMedium" style={{ fontWeight: 500 }}>
          Login audit log{entries.length > 0 ? ` (${entries.length})` : ''}
        </Typography>
      }
    >
      <Stack gap={12}>
        <Inline gap={12} align="center" justify="space-between" wrap>
          <Typography variant="bodyMedium" tone="muted">
            Recent sign-in attempts for staff and residents on this gate (retained for 180 days).
          </Typography>
          <Inline gap={8} align="center" wrap>
            <ButtonGroup
              kind="connected"
              selection="single"
              required
              size="s"
              disabled={pageDisabled}
              value={filter}
              ariaLabel="Filter login audit entries"
              onChange={(event) => {
                const next = event.detail.value;
                if (next === 'all' || next === 'failed') setFilter(next);
              }}
            >
              <ButtonGroupItem value="all" label="All" />
              <ButtonGroupItem value="failed" label="Failures" />
            </ButtonGroup>
            <Button
              size="s"
              variant="tonal"
              disabled={pageDisabled || loading}
              onClick={() => {
                void load();
              }}
            >
              Refresh
            </Button>
          </Inline>
        </Inline>
        {error && <Alert severity="error">{error}</Alert>}
        {loading && !entries.length ? (
          <Inline gap={12} align="center">
            <LoadingIndicator size={24} aria-label="Loading login events" />
            <Typography variant="bodyMedium" tone="muted">
              Loading login events…
            </Typography>
          </Inline>
        ) : !entries.length ? (
          <Typography variant="bodyMedium" tone="muted">
            No login events recorded yet.
          </Typography>
        ) : (
          <Stack gap={8}>
            {visible.map((entry) => (
              <Surface key={entry.id} level={2} radius="md" pad={14}>
                <Stack gap={4}>
                  <Inline gap={8} align="center" justify="space-between" wrap>
                    <Inline gap={6} align="center" wrap>
                      <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                        {entry.username || entry.identifier}
                      </Typography>
                      {entry.role && (
                        <StatusChip
                          size="sm"
                          label={entry.role}
                          tone={entry.role === 'resident' ? 'success' : 'primary'}
                        />
                      )}
                    </Inline>
                    <Inline gap={6} align="center">
                      <StatusChip size="sm" label={entry.method} />
                      <StatusChip
                        size="sm"
                        label={entry.outcome}
                        tone={
                          entry.outcome === 'success'
                            ? 'success'
                            : entry.outcome === 'rate_limited'
                              ? 'warning'
                              : 'error'
                        }
                      />
                    </Inline>
                  </Inline>
                  <Typography variant="labelSmall" tone="muted">
                    {fmtTime(entry.createdAt)} · {entry.ip}
                  </Typography>
                  {entry.reason && (
                    <Typography variant="labelSmall" tone="error">
                      {entry.reason}
                    </Typography>
                  )}
                </Stack>
              </Surface>
            ))}
            {entries.length > shown && (
              <Inline gap={12} align="center" style={{ paddingTop: 4 }}>
                <Button size="s" variant="tonal" onClick={() => setShown((n) => n + AUDIT_PAGE)}>
                  Show {Math.min(AUDIT_PAGE, entries.length - shown)} more
                </Button>
                <Typography as="span" variant="labelSmall" tone="muted">
                  Showing {shown} of {entries.length}
                </Typography>
              </Inline>
            )}
          </Stack>
        )}
      </Stack>
    </Accordion>
  );
}
