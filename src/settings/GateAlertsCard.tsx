/**
 * @module web/ui/settings/GateAlertsCard
 *
 * Admin-only System Settings section for configuring per-gate repeated-denial alerting, extra non-user email recipients,
 * and sending test gate alerts.
 */
import { useContext, useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { PrefsReloadContext } from '../gate-data.ts';
import {
  createEditModel,
  createEditModelReducer,
  requestBody,
  shownValues,
} from '../lib/form-edits.ts';
import {
  alertRuleLockedKeys,
  alertRuleModelValues,
  applyRecipientEdit,
  buildAlertRulePatch,
  reconcileRecipientDialogAfterReload,
  removeRecipientByEmail,
  type AlertRuleFormValues,
} from '../lib/prefs-forms.ts';
import { DroppedEditsNotice } from './settings-primitives.tsx';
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
const alertRuleEditReducer = createEditModelReducer<AlertRuleFormValues>(alertRuleLockedKeys);

export function GateAlertsCard({ prefs, gapi, emailEnabled, onSaved }: GateAlertsCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const prefsReload = useContext(PrefsReloadContext);
  const alertsJson = JSON.stringify(prefs.alerts || {});
  const initial = normalizeGateAlerts(prefs.alerts);
  const [cfg, setCfg] = useState<GateAlertSettings>(initial);
  const [ruleModel, dispatchRule] = useReducer(alertRuleEditReducer, undefined, () =>
    createEditModel<AlertRuleFormValues>(
      alertRuleModelValues(initial.repeatedDenied),
      prefsReload.revision,
    ),
  );
  const ruleShown = shownValues(ruleModel);
  const thresholdText = ruleShown.threshold;
  const windowText = ruleShown.windowMinutes;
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
  const prevRevision = useRef(prefsReload.revision);

  // Add / Edit recipient dialog state (identified by original email + snapshot, never array index)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editOriginalEmail, setEditOriginalEmail] = useState<string | null>(null);
  const [editOriginalJson, setEditOriginalJson] = useState<string | null>(null);
  const [editBasedOnRev, setEditBasedOnRev] = useState<string | null>(null);
  const ownSaveSeqRef = useRef(0);
  const ownSaveIdRef = useRef<string | null>(null);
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
      prevRevision.current = prefsReload.revision;
      const next = normalizeGateAlerts(prefs.alerts);
      setCfg(next);
      dispatchRule({ type: 'discard' });
      dispatchRule({
        type: 'reloaded',
        values: alertRuleModelValues(next.repeatedDenied),
        revision: prefsReload.revision,
      });
      setFeedback(null);
      setTestFeedback(null);
      setEditorOpen(false);
      setEditOriginalEmail(null);
      setEditOriginalJson(null);
      setDraftEmail('');
      setDraftLabel('');
      setDraftCategories([...OPERATIONAL_ALERT_CATEGORIES]);
      setDraftError('');
      return;
    }
    if (prevAlertsJson.current === alertsJson && prevRevision.current === prefsReload.revision) {
      return;
    }
    prevAlertsJson.current = alertsJson;
    prevRevision.current = prefsReload.revision;
    const next = normalizeGateAlerts(prefs.alerts);
    setCfg(next);
    const nextRuleValues = alertRuleModelValues(next.repeatedDenied);
    dispatchRule({
      type: 'reloaded',
      values: nextRuleValues,
      revision: prefsReload.revision,
    });
    const isOwnSave =
      prefsReload.origin.kind === 'save' &&
      ownSaveIdRef.current !== null &&
      prefsReload.origin.submissionId === ownSaveIdRef.current;
    if (editorOpen && !isOwnSave) {
      const nextStep = reconcileRecipientDialogAfterReload(
        next.extraRecipients,
        editOriginalEmail,
        editOriginalJson,
        prefsReload.revision,
      );
      if (nextStep.action === 'close') {
        setEditorOpen(false);
        setEditOriginalEmail(null);
        setEditOriginalJson(null);
        setEditBasedOnRev(null);
        setFeedback({ severity: 'error', text: nextStep.message });
      } else {
        setEditBasedOnRev(nextStep.revision);
      }
    }
  }, [
    gapi,
    alertsJson,
    prefs.alerts,
    prefsReload.revision,
    prefsReload.origin,
    editorOpen,
    editOriginalEmail,
    editOriginalJson,
  ]);

  const parsedThreshold = thresholdText.trim() === '' ? NaN : Number(thresholdText);
  const thresholdInvalid =
    ruleShown.enabled &&
    (!Number.isInteger(parsedThreshold) || parsedThreshold < 2 || parsedThreshold > 20);
  const parsedWindow = windowText.trim() === '' ? NaN : Number(windowText);
  const windowInvalid =
    ruleShown.enabled &&
    (!Number.isInteger(parsedWindow) || parsedWindow < 1 || parsedWindow > 120);

  const saveRule = async () => {
    if (!prefsReload.loaded || busy || ruleModel.revision === null) return;
    const basedOn = ruleModel.revision;
    if (thresholdInvalid || windowInvalid) {
      setFeedback({ severity: 'error', text: 'Fix the highlighted fields before saving.' });
      return;
    }
    const rawSubmitted = requestBody(ruleModel);
    const patch = buildAlertRulePatch(ruleModel);
    const keys = Object.keys(patch);
    if (keys.length === 0) {
      setFeedback({ severity: 'success', text: 'No changes to save.' });
      return;
    }
    const submittedSnapshot: Partial<AlertRuleFormValues> = {};
    for (const key of keys) {
      if (key in rawSubmitted) submittedSnapshot[key] = rawSubmitted[key];
    }
    setBusy(true);
    setFeedback(null);
    dispatchRule({ type: 'submit', keys });
    try {
      const reply = await prefsReload.savePrefs({ alerts: { repeatedDenied: patch } }, basedOn);
      if (prevGapi.current !== gapi) return;
      const saved = normalizeGateAlerts(reply.alerts ?? prefs.alerts);
      prevAlertsJson.current = JSON.stringify(saved);
      setCfg(saved);
      const nextRuleValues = alertRuleModelValues(saved.repeatedDenied);
      dispatchRule({
        type: 'saveOk',
        submitted: submittedSnapshot,
        answer: nextRuleValues,
        revision: reply.revision ?? basedOn,
      });
      await onSaved();
      if (prevGapi.current === gapi) {
        setFeedback({ severity: 'success', text: 'Gate alert settings saved.' });
      }
    } catch (err) {
      dispatchRule({ type: 'saveFailed', keys });
      setFeedback({ severity: 'error', text: `Not saved: ${errorText(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const openAddRecipient = () => {
    setEditOriginalEmail(null);
    setEditOriginalJson(null);
    setEditBasedOnRev(prefsReload.revision);
    setDraftEmail('');
    setDraftLabel('');
    setDraftCategories([...OPERATIONAL_ALERT_CATEGORIES]);
    setDraftError('');
    setEditorOpen(true);
  };

  const openEditRecipient = (index: number) => {
    const target = cfg.extraRecipients[index];
    if (!target) return;
    setEditOriginalEmail(target.email);
    setEditOriginalJson(JSON.stringify(target));
    setEditBasedOnRev(prefsReload.revision);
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
    if (!prefsReload.loaded || busy) return;
    const duplicate = cfg.extraRecipients.some(
      (r) =>
        r.email.trim().toLowerCase() !== (editOriginalEmail ?? '').trim().toLowerCase() &&
        r.email.trim().toLowerCase() === cleanedEmail,
    );
    if (duplicate) {
      setDraftError('This email address is already in the list.');
      return;
    }
    if (editOriginalEmail === null && cfg.extraRecipients.length >= MAX_EXTRA_RECIPIENTS) {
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
    const nextRecipients = applyRecipientEdit(
      cfg.extraRecipients,
      editOriginalEmail,
      editOriginalJson,
      entry,
    );
    if (nextRecipients === null) {
      setEditorOpen(false);
      setEditOriginalEmail(null);
      setEditOriginalJson(null);
      setFeedback({
        severity: 'error',
        text: 'This recipient was changed or removed by another administrator. Open it again to review the latest values.',
      });
      return;
    }

    const basedOn = editBasedOnRev ?? ruleModel.revision;
    if (basedOn === null) {
      setDraftError('Preferences have not finished loading yet. Try again in a moment.');
      return;
    }
    const submissionId = `alerts-recipient-${++ownSaveSeqRef.current}`;
    ownSaveIdRef.current = submissionId;
    setDraftError('');
    setBusy(true);
    setFeedback(null);
    try {
      const reply = await prefsReload.savePrefs(
        { alerts: { extraRecipients: nextRecipients } },
        basedOn,
        submissionId,
      );
      if (prevGapi.current !== gapi) return;
      const saved = normalizeGateAlerts(reply.alerts ?? prefs.alerts);
      prevAlertsJson.current = JSON.stringify(saved);
      setCfg(saved);
      const wasAdd = editOriginalEmail === null;
      setEditorOpen(false);
      setEditOriginalEmail(null);
      setEditOriginalJson(null);
      await onSaved();
      if (prevGapi.current === gapi) {
        setFeedback({
          severity: 'success',
          text: wasAdd ? `Added ${cleanedEmail}.` : `Updated ${cleanedEmail}.`,
        });
      }
    } catch (err) {
      setDraftError(`Not saved: ${errorText(err)}`);
    } finally {
      ownSaveIdRef.current = null;
      setBusy(false);
    }
  };

  const removeRecipient = async (email: string) => {
    const target = cfg.extraRecipients.find(
      (item) => item.email.trim().toLowerCase() === email.trim().toLowerCase(),
    );
    if (!target || prefsReload.revision === null) return;
    // Capture both the recipient content and the revision before the confirm dialog opens.
    const basedOn = prefsReload.revision;
    const capturedList = cfg.extraRecipients;
    if (
      !(await confirm({
        title: `Remove "${target.label || target.email}"?`,
        action: 'Remove',
        color: 'red',
        body: `${target.email} will no longer receive extra alert emails for this gate.`,
      }))
    )
      return;
    const nextRecipients = removeRecipientByEmail(capturedList, target.email);
    if (!nextRecipients) {
      setFeedback({
        severity: 'success',
        text: `${target.email} was already removed by another administrator.`,
      });
      return;
    }
    if (!prefsReload.loaded || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const reply = await prefsReload.savePrefs(
        { alerts: { extraRecipients: nextRecipients } },
        basedOn,
      );
      if (prevGapi.current !== gapi) return;
      const saved = normalizeGateAlerts(reply.alerts ?? prefs.alerts);
      prevAlertsJson.current = JSON.stringify(saved);
      setCfg(saved);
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
              checked={ruleShown.enabled}
              disabled={disabled}
              onChange={(event) =>
                dispatchRule({ type: 'edit', key: 'enabled', value: event.detail.checked })
              }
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
              disabled={disabled || !ruleShown.enabled}
              value={thresholdText}
              error={thresholdInvalid}
              supportingText={thresholdInvalid ? 'Enter 2–20' : '2–20 (default 3)'}
              aria-label="Repeated denied threshold"
              onChange={(e) =>
                dispatchRule({ type: 'edit', key: 'threshold', value: e.target.value })
              }
            />
          </Field>
          <Field label="Window (minutes)">
            <NativeField
              type="number"
              fullWidth
              min={1}
              max={120}
              disabled={disabled || !ruleShown.enabled}
              value={windowText}
              error={windowInvalid}
              supportingText={windowInvalid ? 'Enter 1–120' : '1–120 (default 10)'}
              aria-label="Repeated denied window in minutes"
              onChange={(e) =>
                dispatchRule({ type: 'edit', key: 'windowMinutes', value: e.target.value })
              }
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
                        void removeRecipient(recipient.email);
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

      <DroppedEditsNotice
        fields={ruleModel.droppedByReload}
        lockedFields={ruleModel.lockedByReload}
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
          headline={editOriginalEmail === null ? 'Add email recipient' : 'Edit email recipient'}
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
                {editOriginalEmail === null ? 'Add recipient' : 'Save recipient'}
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
