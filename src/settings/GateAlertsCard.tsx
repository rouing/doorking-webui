/**
 * @module web/ui/settings/GateAlertsCard
 *
 * Admin-only System Settings section for configuring per-gate repeated-denial alerting, extra non-user email recipients,
 * and sending test gate alerts.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Dialog, Divider, IconButton, Switch, TextField } from 'material/react';
import type { AlertCategory, AlertExtraRecipient, GateAlertSettings, GatePrefs } from '../types.ts';
import {
  ALERT_CATEGORIES,
  DEFAULT_GATE_ALERT_SETTINGS,
  OPERATIONAL_ALERT_CATEGORIES,
} from '../lib/shared.ts';
import { errorText, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { Field } from '../panes/fields.tsx';
import { MobileFilterChip } from '../panes/MobilePrimitives.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  FieldRow,
  ICON_SVG,
  Inline,
  NativeField,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

const MAX_EXTRA_RECIPIENTS = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CATEGORY_LABEL = Object.fromEntries(ALERT_CATEGORIES.map((c) => [c.key, c.label])) as Record<
  AlertCategory,
  string
>;

function normalizeGateAlerts(alerts?: Partial<GateAlertSettings> | null): GateAlertSettings {
  return {
    extraRecipients: (alerts?.extraRecipients ?? DEFAULT_GATE_ALERT_SETTINGS.extraRecipients).map(
      (r) => ({
        email: r.email,
        ...(r.label ? { label: r.label } : {}),
        categories: [...r.categories],
      }),
    ),
    repeatedDenied: {
      ...DEFAULT_GATE_ALERT_SETTINGS.repeatedDenied,
      ...(alerts?.repeatedDenied || {}),
    },
  };
}

interface GateAlertsCardProps {
  prefs: GatePrefs;
  gapi: GateApi;
  emailEnabled: boolean;
  onSaved: () => Promise<void>;
}

/**
 * Per-gate Email & Gate Alerts settings section (admin-only, flat inside System Settings accordion).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function GateAlertsCard({ prefs, gapi, emailEnabled, onSaved }: GateAlertsCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const alertsJson = JSON.stringify(prefs.alerts || {});
  const initial = normalizeGateAlerts(prefs.alerts);
  const [cfg, setCfg] = useState<GateAlertSettings>(initial);
  const [thresholdText, setThresholdText] = useState(String(initial.repeatedDenied.threshold));
  const [windowText, setWindowText] = useState(String(initial.repeatedDenied.windowMinutes));
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [testFeedback, setTestFeedback] = useState<{
    severity: 'success' | 'error';
    text: string;
  } | null>(null);
  const prevGapi = useRef(gapi);
  const prevAlertsJson = useRef(alertsJson);
  const savedRulesRef = useRef<GateAlertSettings['repeatedDenied']>(initial.repeatedDenied);
  const dirtyRef = useRef(false);

  // Add / Edit recipient dialog state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftCategories, setDraftCategories] = useState<AlertCategory[]>([
    ...OPERATIONAL_ALERT_CATEGORIES,
  ]);
  const [draftError, setDraftError] = useState('');
  const [dialog, confirm] = useConfirm();

  useBackLayer(editorOpen, () => {
    if (!busy) setEditorOpen(false);
  });

  useEffect(() => {
    const gateChanged = prevGapi.current !== gapi;
    if (gateChanged) {
      prevGapi.current = gapi;
      prevAlertsJson.current = alertsJson;
      dirtyRef.current = false;
      const next = normalizeGateAlerts(prefs.alerts);
      savedRulesRef.current = next.repeatedDenied;
      setCfg(next);
      setThresholdText(String(next.repeatedDenied.threshold));
      setWindowText(String(next.repeatedDenied.windowMinutes));
      setFeedback(null);
      setTestFeedback(null);
      setEditorOpen(false);
      setEditIndex(null);
      setDraftEmail('');
      setDraftLabel('');
      setDraftCategories([...OPERATIONAL_ALERT_CATEGORIES]);
      setDraftError('');
      return;
    }
    if (prevAlertsJson.current === alertsJson) return;
    prevAlertsJson.current = alertsJson;
    const next = normalizeGateAlerts(prefs.alerts);
    savedRulesRef.current = next.repeatedDenied;
    if (dirtyRef.current) {
      setCfg((cur) => ({ ...cur, extraRecipients: next.extraRecipients }));
      return;
    }
    setCfg(next);
    setThresholdText(String(next.repeatedDenied.threshold));
    setWindowText(String(next.repeatedDenied.windowMinutes));
  }, [gapi, alertsJson, prefs.alerts]);

  const parsedThreshold = thresholdText.trim() === '' ? NaN : Number(thresholdText);
  const thresholdInvalid =
    cfg.repeatedDenied.enabled &&
    (!Number.isInteger(parsedThreshold) || parsedThreshold < 2 || parsedThreshold > 20);
  const parsedWindow = windowText.trim() === '' ? NaN : Number(windowText);
  const windowInvalid =
    cfg.repeatedDenied.enabled &&
    (!Number.isInteger(parsedWindow) || parsedWindow < 1 || parsedWindow > 120);

  const buildRepeatedDenied = () => ({
    enabled: cfg.repeatedDenied.enabled,
    threshold:
      Number.isInteger(parsedThreshold) && parsedThreshold >= 2 && parsedThreshold <= 20
        ? parsedThreshold
        : cfg.repeatedDenied.threshold,
    windowMinutes:
      Number.isInteger(parsedWindow) && parsedWindow >= 1 && parsedWindow <= 120
        ? parsedWindow
        : cfg.repeatedDenied.windowMinutes,
  });

  const persistAlerts = async (
    next: GateAlertSettings,
    successMessage: string,
  ): Promise<boolean> => {
    setBusy(true);
    setFeedback(null);
    try {
      await gapi('PUT', '/prefs', { alerts: next });
      if (prevGapi.current !== gapi) return false;
      dirtyRef.current = false;
      savedRulesRef.current = next.repeatedDenied;
      prevAlertsJson.current = JSON.stringify(next);
      setCfg(next);
      setThresholdText(String(next.repeatedDenied.threshold));
      setWindowText(String(next.repeatedDenied.windowMinutes));
      await onSaved();
      if (prevGapi.current === gapi) setFeedback({ severity: 'success', text: successMessage });
      return true;
    } catch (err) {
      setFeedback({ severity: 'error', text: `Not saved: ${errorText(err)}` });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveRule = async () => {
    if (thresholdInvalid || windowInvalid) {
      setFeedback({ severity: 'error', text: 'Fix the highlighted fields before saving.' });
      return;
    }
    const payload: GateAlertSettings = {
      extraRecipients: cfg.extraRecipients,
      repeatedDenied: buildRepeatedDenied(),
    };
    await persistAlerts(payload, 'Gate alert settings saved.');
  };

  const openAddRecipient = () => {
    setEditIndex(null);
    setDraftEmail('');
    setDraftLabel('');
    setDraftCategories([...OPERATIONAL_ALERT_CATEGORIES]);
    setDraftError('');
    setEditorOpen(true);
  };

  const openEditRecipient = (index: number) => {
    const target = cfg.extraRecipients[index];
    if (!target) return;
    setEditIndex(index);
    setDraftEmail(target.email);
    setDraftLabel(target.label || '');
    setDraftCategories(
      target.categories.length ? [...target.categories] : [...OPERATIONAL_ALERT_CATEGORIES],
    );
    setDraftError('');
    setEditorOpen(true);
  };

  const toggleDraftCategory = (category: AlertCategory) => {
    setDraftCategories((cur) =>
      cur.includes(category) ? cur.filter((c) => c !== category) : [...cur, category],
    );
  };

  const saveRecipient = async (event?: FormEvent) => {
    event?.preventDefault();
    const cleanedEmail = draftEmail.trim().toLowerCase();
    const cleanedLabel = draftLabel.trim();
    if (!EMAIL_RE.test(cleanedEmail)) {
      setDraftError('Enter a valid email address.');
      return;
    }
    if (draftCategories.length === 0) {
      setDraftError('Select at least one alert category.');
      return;
    }
    const duplicate = cfg.extraRecipients.some(
      (r, idx) => idx !== editIndex && r.email.trim().toLowerCase() === cleanedEmail,
    );
    if (duplicate) {
      setDraftError('This email address is already in the list.');
      return;
    }
    if (editIndex === null && cfg.extraRecipients.length >= MAX_EXTRA_RECIPIENTS) {
      setDraftError(`You can add up to ${MAX_EXTRA_RECIPIENTS} extra email recipients.`);
      return;
    }

    const orderedCategories = ALERT_CATEGORIES.map((c) => c.key).filter((key) =>
      draftCategories.includes(key),
    );
    const entry: AlertExtraRecipient = {
      email: cleanedEmail,
      ...(cleanedLabel ? { label: cleanedLabel } : {}),
      categories: orderedCategories,
    };
    const nextRecipients =
      editIndex === null
        ? [...cfg.extraRecipients, entry]
        : cfg.extraRecipients.map((r, idx) => (idx === editIndex ? entry : r));

    const payload: GateAlertSettings = {
      extraRecipients: nextRecipients,
      repeatedDenied: savedRulesRef.current,
    };
    setDraftError('');
    setBusy(true);
    setFeedback(null);
    try {
      await gapi('PUT', '/prefs', { alerts: payload });
      if (prevGapi.current !== gapi) return;
      if (!dirtyRef.current) prevAlertsJson.current = JSON.stringify(payload);
      setCfg((cur) => ({ ...cur, extraRecipients: nextRecipients }));
      setEditorOpen(false);
      await onSaved();
      if (prevGapi.current === gapi) {
        setFeedback({
          severity: 'success',
          text: editIndex === null ? `Added ${cleanedEmail}.` : `Updated ${cleanedEmail}.`,
        });
      }
    } catch (err) {
      setDraftError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const removeRecipient = async (index: number) => {
    const target = cfg.extraRecipients[index];
    if (!target) return;
    if (
      !(await confirm({
        title: `Remove "${target.label || target.email}"?`,
        action: 'Remove',
        color: 'red',
        body: `${target.email} will no longer receive extra alert emails for this gate.`,
      }))
    )
      return;
    const nextRecipients = cfg.extraRecipients.filter((_, idx) => idx !== index);
    const payload: GateAlertSettings = {
      extraRecipients: nextRecipients,
      repeatedDenied: savedRulesRef.current,
    };
    setBusy(true);
    setFeedback(null);
    try {
      await gapi('PUT', '/prefs', { alerts: payload });
      if (prevGapi.current !== gapi) return;
      if (!dirtyRef.current) prevAlertsJson.current = JSON.stringify(payload);
      setCfg((cur) => ({ ...cur, extraRecipients: nextRecipients }));
      await onSaved();
      if (prevGapi.current === gapi) {
        setFeedback({ severity: 'success', text: `Removed ${target.email}.` });
      }
    } catch (err) {
      setFeedback({ severity: 'error', text: `Not saved: ${errorText(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const sendTestAlert = async () => {
    setTesting(true);
    setTestFeedback(null);
    try {
      const reply = await gapi<{ ok: true; emailed: number; pushed: number }>(
        'POST',
        '/alerts/test',
        {},
      );
      setTestFeedback({
        severity: 'success',
        text: `Sent test alert (${reply.emailed} emailed, ${reply.pushed} pushed).`,
      });
    } catch (err) {
      setTestFeedback({ severity: 'error', text: `Test alert failed: ${errorText(err)}` });
    } finally {
      setTesting(false);
    }
  };

  const disabled = busy || pageDisabled;

  return (
    <Stack gap={20}>
      {dialog}
      <Stack gap={4}>
        <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
          Gate Alerts
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Configure repeated denied entry code detection, extra email recipients, and test alert
          delivery for this gate.
        </Typography>
      </Stack>

      {!emailEnabled && (
        <Alert severity="info">
          SMTP email delivery is not configured on this server. Extra email recipients are saved,
          and push alerts remain active.
        </Alert>
      )}

      {/* Repeated Denied Entry Codes */}
      <Stack gap={12}>
        <Stack gap={2}>
          <Typography variant="titleSmall" as="h4" style={{ fontWeight: 600 }}>
            Repeated denied entry codes
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Alert admins when multiple denied keypad entry codes occur within a short window.
          </Typography>
        </Stack>
        <FieldRow
          disabled={disabled}
          control={
            <Switch
              checked={cfg.repeatedDenied.enabled}
              disabled={disabled}
              onChange={(event) => {
                dirtyRef.current = true;
                setCfg((cur) => ({
                  ...cur,
                  repeatedDenied: { ...cur.repeatedDenied, enabled: event.detail.checked },
                }));
              }}
            />
          }
          label="Enabled"
        />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 12rem))',
            gap: 16,
          }}
        >
          <Field label="Threshold (denied codes)">
            <NativeField
              type="number"
              fullWidth
              min={2}
              max={20}
              disabled={disabled || !cfg.repeatedDenied.enabled}
              value={thresholdText}
              error={thresholdInvalid}
              supportingText={thresholdInvalid ? 'Enter 2–20' : '2–20 (default 3)'}
              aria-label="Repeated denied threshold"
              onChange={(e) => {
                dirtyRef.current = true;
                setThresholdText(e.target.value);
              }}
            />
          </Field>
          <Field label="Window (minutes)">
            <NativeField
              type="number"
              fullWidth
              min={1}
              max={120}
              disabled={disabled || !cfg.repeatedDenied.enabled}
              value={windowText}
              error={windowInvalid}
              supportingText={windowInvalid ? 'Enter 1–120' : '1–120 (default 10)'}
              aria-label="Repeated denied window in minutes"
              onChange={(e) => {
                dirtyRef.current = true;
                setWindowText(e.target.value);
              }}
            />
          </Field>
        </div>
      </Stack>

      <Divider />

      {/* Extra Email Recipients */}
      <Stack gap={12}>
        <Inline gap={12} align="center" justify="space-between" wrap>
          <Stack gap={2} style={{ flex: '1 1 16rem' }}>
            <Inline gap={8} align="center">
              <Typography variant="titleSmall" as="h4" style={{ fontWeight: 600 }}>
                Extra email recipients
              </Typography>
              <StatusChip
                size="sm"
                label={`${cfg.extraRecipients.length}/${MAX_EXTRA_RECIPIENTS}`}
              />
            </Inline>
            <Typography variant="bodyMedium" tone="muted">
              Send alert emails to up to {MAX_EXTRA_RECIPIENTS} additional addresses (such as HOA
              board, property manager, or security) without giving them a login.
            </Typography>
          </Stack>
          <Button
            size="s"
            variant="tonal"
            icon={ICON_SVG.add}
            disabled={disabled || cfg.extraRecipients.length >= MAX_EXTRA_RECIPIENTS}
            onClick={openAddRecipient}
          >
            Add recipient
          </Button>
        </Inline>

        {cfg.extraRecipients.length === 0 ? (
          <Surface level={2} radius="md" pad={14}>
            <Typography variant="bodyMedium" tone="muted">
              No extra email recipients configured.
            </Typography>
          </Surface>
        ) : (
          <Stack gap={8}>
            {cfg.extraRecipients.map((recipient, idx) => (
              <Surface key={recipient.email} level={2} radius="md" pad={14}>
                <Inline gap={10} align="center" justify="space-between" wrap={isPhone}>
                  <Stack gap={6} style={{ minWidth: 0, flex: 1 }}>
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      {recipient.label ? (
                        <>
                          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                            {recipient.label}
                          </Typography>
                          <Typography
                            as="span"
                            variant="labelSmall"
                            tone="muted"
                            style={{ wordBreak: 'break-all' }}
                          >
                            {recipient.email}
                          </Typography>
                        </>
                      ) : (
                        <Typography
                          variant="titleSmall"
                          style={{ fontWeight: 600, wordBreak: 'break-all' }}
                        >
                          {recipient.email}
                        </Typography>
                      )}
                    </Stack>
                    <Inline gap={6} wrap>
                      {recipient.categories.map((cat) => (
                        <StatusChip key={cat} size="sm" label={CATEGORY_LABEL[cat] || cat} />
                      ))}
                    </Inline>
                  </Stack>
                  <Inline
                    gap={4}
                    style={{ flexShrink: 0, alignSelf: isPhone ? 'flex-end' : 'center' }}
                  >
                    <IconButton
                      size="xs"
                      variant="standard"
                      disabled={disabled}
                      icon={ICON_SVG.editOutlined}
                      aria-label={`Edit ${recipient.email}`}
                      onClick={() => openEditRecipient(idx)}
                    />
                    <IconButton
                      size="xs"
                      variant="standard"
                      className="dk-tone-error"
                      disabled={disabled}
                      icon={ICON_SVG.deleteOutlined}
                      aria-label={`Remove ${recipient.email}`}
                      onClick={() => {
                        void removeRecipient(idx);
                      }}
                    />
                  </Inline>
                </Inline>
              </Surface>
            ))}
          </Stack>
        )}
      </Stack>

      <Divider />

      {/* Actions: Unified Save + Test Alert */}
      <Inline gap={12} align="center" wrap>
        <Button
          variant="filled"
          disabled={disabled || thresholdInvalid || windowInvalid}
          loading={busy}
          onClick={() => {
            void saveRule();
          }}
        >
          Save alert settings
        </Button>
        <Button
          variant="tonal"
          icon={ICON_SVG.notificationsActiveOutlined}
          disabled={pageDisabled || testing || busy}
          loading={testing}
          onClick={() => {
            void sendTestAlert();
          }}
        >
          Send test alert
        </Button>
      </Inline>

      {feedback && (
        <Alert
          severity={feedback.severity}
          role={feedback.severity === 'error' ? 'alert' : undefined}
        >
          {feedback.text}
        </Alert>
      )}
      {testFeedback && (
        <Alert
          severity={testFeedback.severity}
          role={testFeedback.severity === 'error' ? 'alert' : undefined}
        >
          {testFeedback.text}
        </Alert>
      )}

      <OverlayHost open={editorOpen}>
        <Dialog
          open
          headline={editIndex === null ? 'Add email recipient' : 'Edit email recipient'}
          size="medium"
          noCloseOnScrimClick
          onCancel={(event) => {
            if (busy) event.preventDefault();
          }}
          onClose={() => {
            if (!busy) setEditorOpen(false);
          }}
          actions={
            <>
              <Button variant="text" disabled={busy} onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="filled"
                disabled={disabled}
                loading={busy}
                onClick={() => {
                  void saveRecipient();
                }}
              >
                {editIndex === null ? 'Add recipient' : 'Save recipient'}
              </Button>
            </>
          }
        >
          <form
            onSubmit={(event) => {
              void saveRecipient(event);
            }}
            noValidate
          >
            <Stack gap={16}>
              <Field label="Email address">
                <TextField
                  variant="filled"
                  density={isPhone ? 'default' : 'compact'}
                  type="email"
                  required
                  disabled={disabled}
                  placeholder="board@example.com"
                  value={draftEmail}
                  aria-label="Recipient email address"
                  style={{ width: '100%' }}
                  onInput={(e) => setDraftEmail(e.detail.value)}
                />
              </Field>
              <Field label="Label (optional)">
                <TextField
                  variant="filled"
                  density={isPhone ? 'default' : 'compact'}
                  disabled={disabled}
                  placeholder="HOA Board, Property Manager, Security…"
                  value={draftLabel}
                  maxlength={80}
                  aria-label="Recipient label"
                  style={{ width: '100%' }}
                  onInput={(e) => setDraftLabel(e.detail.value)}
                />
              </Field>
              <Stack gap={8}>
                <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                  Alert categories
                </Typography>
                <Typography variant="labelSmall" tone="muted">
                  Select which alert categories should be emailed to this recipient.
                </Typography>
                <Inline gap={6} wrap>
                  {ALERT_CATEGORIES.map((cat) => (
                    <MobileFilterChip
                      key={cat.key}
                      label={cat.label}
                      selected={draftCategories.includes(cat.key)}
                      showCheck
                      onClick={() => toggleDraftCategory(cat.key)}
                    />
                  ))}
                </Inline>
              </Stack>
              {draftError && (
                <Alert severity="error" role="alert">
                  {draftError}
                </Alert>
              )}
              <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
            </Stack>
          </form>
        </Dialog>
      </OverlayHost>
    </Stack>
  );
}
