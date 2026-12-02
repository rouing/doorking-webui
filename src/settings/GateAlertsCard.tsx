/**
 * @module web/ui/settings/GateAlertsCard
 *
 * Admin-only System Settings card for configuring per-gate repeated-denial alerting, extra non-user email recipients,
 * and sending test gate alerts.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import NotificationsActiveOutlinedIcon from '@mui/icons-material/NotificationsActiveOutlined';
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

const MAX_EXTRA_RECIPIENTS = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CATEGORY_LABEL = Object.fromEntries(
  ALERT_CATEGORIES.map((c) => [c.key, c.label]),
) as Record<AlertCategory, string>;

function normalizeGateAlerts(alerts?: Partial<GateAlertSettings> | null): GateAlertSettings {
  return {
    extraRecipients: (alerts?.extraRecipients ?? DEFAULT_GATE_ALERT_SETTINGS.extraRecipients).map((r) => ({
      email: r.email,
      ...(r.label ? { label: r.label } : {}),
      categories: [...r.categories],
    })),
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
 * Per-gate Email & Gate Alerts settings card (admin-only, under System Settings).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function GateAlertsCard({ prefs, gapi, emailEnabled, onSaved }: GateAlertsCardProps) {
  const alertsJson = JSON.stringify(prefs.alerts || {});
  const initial = normalizeGateAlerts(prefs.alerts);
  const [cfg, setCfg] = useState<GateAlertSettings>(initial);
  const [thresholdText, setThresholdText] = useState(String(initial.repeatedDenied.threshold));
  const [windowText, setWindowText] = useState(String(initial.repeatedDenied.windowMinutes));
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [testFeedback, setTestFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const prevAlertsJson = useRef(alertsJson);

  // Add / Edit recipient dialog state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftCategories, setDraftCategories] = useState<AlertCategory[]>([...OPERATIONAL_ALERT_CATEGORIES]);
  const [draftError, setDraftError] = useState('');
  const [dialog, confirm] = useConfirm();

  useBackLayer(editorOpen, () => { if (!busy) setEditorOpen(false); });

  useEffect(() => {
    if (prevAlertsJson.current === alertsJson) return;
    prevAlertsJson.current = alertsJson;
    const next = normalizeGateAlerts(prefs.alerts);
    setCfg(next);
    setThresholdText(String(next.repeatedDenied.threshold));
    setWindowText(String(next.repeatedDenied.windowMinutes));
  }, [alertsJson, prefs.alerts]);

  const parsedThreshold = thresholdText.trim() === '' ? NaN : Number(thresholdText);
  const thresholdInvalid = cfg.repeatedDenied.enabled
    && (!Number.isInteger(parsedThreshold) || parsedThreshold < 2 || parsedThreshold > 20);
  const parsedWindow = windowText.trim() === '' ? NaN : Number(windowText);
  const windowInvalid = cfg.repeatedDenied.enabled
    && (!Number.isInteger(parsedWindow) || parsedWindow < 1 || parsedWindow > 120);

  const buildRepeatedDenied = () => ({
    enabled: cfg.repeatedDenied.enabled,
    threshold: Number.isInteger(parsedThreshold) && parsedThreshold >= 2 && parsedThreshold <= 20
      ? parsedThreshold
      : cfg.repeatedDenied.threshold,
    windowMinutes: Number.isInteger(parsedWindow) && parsedWindow >= 1 && parsedWindow <= 120
      ? parsedWindow
      : cfg.repeatedDenied.windowMinutes,
  });

  const persistAlerts = async (next: GateAlertSettings, successMessage: string): Promise<boolean> => {
    setBusy(true);
    setFeedback(null);
    try {
      await gapi('PUT', '/prefs', { alerts: next });
      setCfg(next);
      setThresholdText(String(next.repeatedDenied.threshold));
      setWindowText(String(next.repeatedDenied.windowMinutes));
      await onSaved();
      setFeedback({ severity: 'success', text: successMessage });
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
    setDraftCategories(target.categories.length ? [...target.categories] : [...OPERATIONAL_ALERT_CATEGORIES]);
    setDraftError('');
    setEditorOpen(true);
  };

  const toggleDraftCategory = (category: AlertCategory) => {
    setDraftCategories((cur) => (
      cur.includes(category) ? cur.filter((c) => c !== category) : [...cur, category]
    ));
  };

  const saveRecipient = async (event: FormEvent) => {
    event.preventDefault();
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

    const orderedCategories = ALERT_CATEGORIES
      .map((c) => c.key)
      .filter((key) => draftCategories.includes(key));
    const entry: AlertExtraRecipient = {
      email: cleanedEmail,
      ...(cleanedLabel ? { label: cleanedLabel } : {}),
      categories: orderedCategories,
    };
    const nextRecipients = editIndex === null
      ? [...cfg.extraRecipients, entry]
      : cfg.extraRecipients.map((r, idx) => (idx === editIndex ? entry : r));

    const payload: GateAlertSettings = {
      extraRecipients: nextRecipients,
      repeatedDenied: buildRepeatedDenied(),
    };
    setDraftError('');
    setBusy(true);
    setFeedback(null);
    try {
      await gapi('PUT', '/prefs', { alerts: payload });
      setCfg(payload);
      setEditorOpen(false);
      await onSaved();
      setFeedback({
        severity: 'success',
        text: editIndex === null ? `Added ${cleanedEmail}.` : `Updated ${cleanedEmail}.`,
      });
    } catch (err) {
      setDraftError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const removeRecipient = async (index: number) => {
    const target = cfg.extraRecipients[index];
    if (!target) return;
    if (!await confirm({
      title: `Remove "${target.label || target.email}"?`,
      action: 'Remove',
      color: 'red',
      body: `${target.email} will no longer receive extra alert emails for this gate.`,
    })) return;
    const nextRecipients = cfg.extraRecipients.filter((_, idx) => idx !== index);
    await persistAlerts(
      { extraRecipients: nextRecipients, repeatedDenied: buildRepeatedDenied() },
      `Removed ${target.email}.`,
    );
  };

  const sendTestAlert = async () => {
    setTesting(true);
    setTestFeedback(null);
    try {
      const reply = await gapi<{ ok: true; emailed: number; pushed: number }>('POST', '/alerts/test', {});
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

  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2.5}>
          <Stack spacing={0.5}>
            <Typography variant="h6" component="h2">Email &amp; Gate Alerts</Typography>
            <Typography variant="body2" color="text.secondary">
              Configure repeated denied entry code detection, extra email recipients, and test alert delivery for this gate.
            </Typography>
          </Stack>

          {!emailEnabled && (
            <Alert severity="info">
              SMTP email delivery is not configured on this server. Extra email recipients are saved, and push alerts remain active.
            </Alert>
          )}

          {/* Repeated Denied Entry Codes */}
          <Stack spacing={1.5}>
            <Stack spacing={0.25}>
              <Typography variant="subtitle1" component="h3">Repeated denied entry codes</Typography>
              <Typography variant="body2" color="text.secondary">
                Alert admins when multiple denied keypad entry codes occur within a short window.
              </Typography>
            </Stack>
            <FormControlLabel
              control={
                <Switch
                  checked={cfg.repeatedDenied.enabled}
                  disabled={busy}
                  onChange={(_, enabled) => setCfg((cur) => ({
                    ...cur,
                    repeatedDenied: { ...cur.repeatedDenied, enabled },
                  }))}
                />
              }
              label="Enabled"
            />
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(2, minmax(0, 12rem))' },
                gap: 2,
              }}
            >
              <Field label="Threshold (denied codes)">
                <TextField
                  size="small"
                  type="number"
                  fullWidth
                  disabled={busy || !cfg.repeatedDenied.enabled}
                  value={thresholdText}
                  error={thresholdInvalid}
                  helperText={thresholdInvalid ? 'Enter 2–20' : '2–20 (default 3)'}
                  slotProps={{ htmlInput: { min: 2, max: 20, 'aria-label': 'Repeated denied threshold' } }}
                  onChange={(e) => setThresholdText(e.target.value)}
                />
              </Field>
              <Field label="Window (minutes)">
                <TextField
                  size="small"
                  type="number"
                  fullWidth
                  disabled={busy || !cfg.repeatedDenied.enabled}
                  value={windowText}
                  error={windowInvalid}
                  helperText={windowInvalid ? 'Enter 1–120' : '1–120 (default 10)'}
                  slotProps={{ htmlInput: { min: 1, max: 120, 'aria-label': 'Repeated denied window in minutes' } }}
                  onChange={(e) => setWindowText(e.target.value)}
                />
              </Field>
            </Box>
          </Stack>

          <Divider />

          {/* Extra Email Recipients */}
          <Stack spacing={1.5}>
            <Stack
              direction="row"
              spacing={1.5}
              useFlexGap
              sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
            >
              <Stack spacing={0.25} sx={{ flex: '1 1 16rem' }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  <Typography variant="subtitle1" component="h3">Extra email recipients</Typography>
                  <Chip size="small" label={`${cfg.extraRecipients.length}/${MAX_EXTRA_RECIPIENTS}`} />
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  Send alert emails to up to {MAX_EXTRA_RECIPIENTS} additional addresses (such as HOA board, property manager, or security) without giving them a login.
                </Typography>
              </Stack>
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddIcon />}
                disabled={busy || cfg.extraRecipients.length >= MAX_EXTRA_RECIPIENTS}
                onClick={openAddRecipient}
              >
                Add recipient
              </Button>
            </Stack>

            {cfg.extraRecipients.length === 0 ? (
              <Paper elevation={0} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}>
                <Typography variant="body2" color="text.secondary">No extra email recipients configured.</Typography>
              </Paper>
            ) : (
              <Stack spacing={1}>
                {cfg.extraRecipients.map((recipient, idx) => (
                  <Paper
                    key={recipient.email}
                    elevation={0}
                    sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)' }}
                  >
                    <Stack
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={1.25}
                      sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
                    >
                      <Stack spacing={0.75} sx={{ minWidth: 0, flex: 1 }}>
                        <Stack spacing={0.15} sx={{ minWidth: 0 }}>
                          {recipient.label ? (
                            <>
                              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{recipient.label}</Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
                                {recipient.email}
                              </Typography>
                            </>
                          ) : (
                            <Typography variant="subtitle2" sx={{ fontWeight: 600, wordBreak: 'break-all' }}>
                              {recipient.email}
                            </Typography>
                          )}
                        </Stack>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                          {recipient.categories.map((cat) => (
                            <Chip key={cat} size="small" label={CATEGORY_LABEL[cat] || cat} />
                          ))}
                        </Stack>
                      </Stack>
                      <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0, alignSelf: { xs: 'flex-end', sm: 'center' } }}>
                        <IconButton
                          size="small"
                          aria-label={`Edit ${recipient.email}`}
                          disabled={busy}
                          onClick={() => openEditRecipient(idx)}
                        >
                          <EditOutlinedIcon fontSize="small" />
                        </IconButton>
                        <IconButton
                          size="small"
                          color="error"
                          aria-label={`Remove ${recipient.email}`}
                          disabled={busy}
                          onClick={() => { void removeRecipient(idx); }}
                        >
                          <DeleteOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
          </Stack>

          <Divider />

          {/* Actions: Unified Save + Test Alert */}
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              disabled={busy || thresholdInvalid || windowInvalid}
              startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
              onClick={() => { void saveRule(); }}
            >
              Save alert settings
            </Button>
            <Button
              variant="outlined"
              disabled={testing || busy}
              startIcon={testing ? <CircularProgress size={16} color="inherit" /> : <NotificationsActiveOutlinedIcon />}
              onClick={() => { void sendTestAlert(); }}
            >
              Send test alert
            </Button>
          </Stack>

          {feedback && (
            <Alert severity={feedback.severity} role={feedback.severity === 'error' ? 'alert' : undefined}>
              {feedback.text}
            </Alert>
          )}
          {testFeedback && (
            <Alert severity={testFeedback.severity} role={testFeedback.severity === 'error' ? 'alert' : undefined}>
              {testFeedback.text}
            </Alert>
          )}
        </Stack>
      </CardContent>

      <Dialog
        open={editorOpen}
        onClose={() => { if (!busy) setEditorOpen(false); }}
        maxWidth="sm"
        fullWidth
      >
        <Box component="form" onSubmit={saveRecipient} noValidate>
          <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <span>{editIndex === null ? 'Add email recipient' : 'Edit email recipient'}</span>
            <IconButton size="small" aria-label="Close" disabled={busy} onClick={() => setEditorOpen(false)}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              <Field label="Email address">
                <TextField
                  type="email"
                  size="small"
                  fullWidth
                  required
                  autoFocus
                  placeholder="board@example.com"
                  value={draftEmail}
                  onChange={(e) => setDraftEmail(e.target.value)}
                  slotProps={{ htmlInput: { 'aria-label': 'Recipient email address' } }}
                />
              </Field>
              <Field label="Label (optional)">
                <TextField
                  size="small"
                  fullWidth
                  placeholder="HOA Board, Property Manager, Security…"
                  value={draftLabel}
                  onChange={(e) => setDraftLabel(e.target.value)}
                  slotProps={{ htmlInput: { maxLength: 80, 'aria-label': 'Recipient label' } }}
                />
              </Field>
              <Stack spacing={1}>
                <Typography variant="subtitle2">Alert categories</Typography>
                <Typography variant="caption" color="text.secondary">
                  Select which alert categories should be emailed to this recipient.
                </Typography>
                <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {ALERT_CATEGORIES.map((cat) => {
                    const selected = draftCategories.includes(cat.key);
                    return (
                      <Chip
                        key={cat.key}
                        label={cat.label}
                        clickable
                        color={selected ? 'primary' : 'default'}
                        variant={selected ? 'filled' : 'outlined'}
                        aria-pressed={selected}
                        onClick={() => toggleDraftCategory(cat.key)}
                      />
                    );
                  })}
                </Stack>
              </Stack>
              {draftError && <Alert severity="error" role="alert">{draftError}</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, py: 1.5 }}>
            <Button color="inherit" disabled={busy} onClick={() => setEditorOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              variant="contained"
              disabled={busy}
              startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              {editIndex === null ? 'Add recipient' : 'Save recipient'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Card>
  );
}
