// Admin-only System Settings card for uploading a gate logo, toggling replace-name mode, and configuring a sign-in URL slug.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  IconButton,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import type { GateInfo, GateLogoReply, LogoMode } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { GateBrandHeader } from '../components/GateBrandHeader.tsx';
import { useConfirm } from '../Confirm.tsx';
import { gateLabel } from '../Gates.tsx';
import { buildDirectSignInUrls, validateGateSlugInput } from '../lib/branding.ts';
import { prepareGateLogoUpload, type PreparedLogo } from '../lib/logoResize.ts';

interface BrandingCardProps {
  gate: GateInfo;
  gapi: GateApi;
  onSaved: () => Promise<void> | void;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Per-gate branding configuration card (logo upload/removal, header mode, and direct sign-in slug).
export function BrandingCard({ gate, gapi, onSaved }: BrandingCardProps) {
  const [savedLogoUrl, setSavedLogoUrl] = useState<string | null>(gate.logoUrl ?? null);
  const [savedLogoMode, setSavedLogoMode] = useState<LogoMode>(gate.logoMode ?? 'with_name');
  const [savedSlug, setSavedSlug] = useState<string>(gate.logoSlug ?? '');

  const [logoMode, setLogoMode] = useState<LogoMode>(gate.logoMode ?? 'with_name');
  const [slugInput, setSlugInput] = useState<string>(gate.logoSlug ?? '');
  const [pendingLogo, setPendingLogo] = useState<PreparedLogo | null>(null);
  const [resizing, setResizing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const copiedTimer = useRef<number | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dialog, confirm] = useConfirm();

  useEffect(() => () => { window.clearTimeout(copiedTimer.current); }, []);

  useEffect(() => {
    const nextUrl = gate.logoUrl ?? null;
    const nextMode: LogoMode = gate.logoMode ?? 'with_name';
    const nextSlug = gate.logoSlug ?? '';
    setSavedLogoUrl(nextUrl);
    setSavedLogoMode(nextMode);
    setSavedSlug(nextSlug);
    setLogoMode(nextMode);
    setSlugInput(nextSlug);
  }, [gate.phoneNumber, gate.logoUrl, gate.logoMode, gate.logoSlug]);

  const siteName = gateLabel(gate);
  const slugValidation = validateGateSlugInput(slugInput);
  const previewLogoUrl = pendingLogo?.previewUrl ?? savedLogoUrl;
  const hasSavedLogo = Boolean(savedLogoUrl);
  const normalizedSavedSlug = savedSlug || null;
  const settingsChanged = logoMode !== savedLogoMode || slugValidation.normalized !== normalizedSavedSlug;
  const directUrls = slugValidation.valid
    ? buildDirectSignInUrls(typeof window !== 'undefined' ? window.location.origin : '', slugValidation.normalized)
    : null;

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFeedback(null);
    setResizing(true);
    try {
      const prepared = await prepareGateLogoUpload(file);
      setPendingLogo(prepared);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setResizing(false);
    }
  };

  const handleUpload = async () => {
    if (!pendingLogo) return;
    if (!slugValidation.valid) {
      setFeedback({ severity: 'error', text: slugValidation.error });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const reply = await gapi<GateLogoReply>('PUT', '/logo', {
        data: pendingLogo.data,
        contentType: pendingLogo.contentType,
        logoMode,
        slug: slugValidation.normalized,
      });
      setPendingLogo(null);
      setSavedLogoUrl(reply.logoUrl);
      setSavedLogoMode(reply.logoMode);
      setSavedSlug(reply.logoSlug ?? '');
      setLogoMode(reply.logoMode);
      setSlugInput(reply.logoSlug ?? '');
      await onSaved();
      setFeedback({ severity: 'success', text: 'Gate logo saved.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!hasSavedLogo) return;
    if (!slugValidation.valid) {
      setFeedback({ severity: 'error', text: slugValidation.error });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const reply = await gapi<GateLogoReply>('PUT', '/logo/settings', {
        logoMode,
        slug: slugValidation.normalized,
      });
      setSavedLogoUrl(reply.logoUrl);
      setSavedLogoMode(reply.logoMode);
      setSavedSlug(reply.logoSlug ?? '');
      setLogoMode(reply.logoMode);
      setSlugInput(reply.logoSlug ?? '');
      await onSaved();
      setFeedback({ severity: 'success', text: 'Branding settings saved.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveLogo = async () => {
    if (!hasSavedLogo) return;
    const confirmed = await confirm({
      title: 'Remove custom gate logo?',
      body: 'The app header, gate list, resident portal, and sign-in screen will return to showing the gate name only.',
      action: 'Remove logo',
      color: 'red',
    });
    if (!confirmed) return;
    setBusy(true);
    setFeedback(null);
    try {
      await gapi('DELETE', '/logo');
      setPendingLogo(null);
      setSavedLogoUrl(null);
      setSavedLogoMode('with_name');
      setSavedSlug('');
      setLogoMode('with_name');
      setSlugInput('');
      await onSaved();
      setFeedback({ severity: 'success', text: 'Gate logo removed.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const copyUrl = async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopiedKey(''), 2000);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    }
  };

  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Box>
            <Typography variant="h6" component="h2">Gate branding</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Upload a community or property logo (PNG, JPEG, or WebP) to show in headers, the resident portal, and sign-in screens.
              Images are automatically resized to fit within 256×256 PNG before uploading.
            </Typography>
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'block', mb: 0.75 }}>
              Live header preview
            </Typography>
            <Paper
              variant="outlined"
              sx={{
                px: 2,
                py: 1.25,
                borderRadius: 2,
                bgcolor: 'var(--md-surface)',
                display: 'flex',
                alignItems: 'center',
                minHeight: 56,
              }}
            >
              <GateBrandHeader
                siteName={siteName}
                logoUrl={previewLogoUrl}
                logoMode={logoMode}
                maxHeight={32}
                maxWidth={160}
                titleVariant="subtitle1"
                titleSx={{ fontWeight: 600 }}
              />
            </Paper>
            {pendingLogo && (
              <Typography variant="caption" color="primary" sx={{ display: 'block', mt: 0.75 }}>
                Ready to upload: {pendingLogo.width}×{pendingLogo.height} PNG ({formatByteSize(pendingLogo.byteLength)}). Click Upload logo to save.
              </Typography>
            )}
            {!pendingLogo && !hasSavedLogo && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                No custom logo uploaded yet.
              </Typography>
            )}
          </Box>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={handleFileChange}
          />

          <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              variant={pendingLogo ? 'outlined' : 'contained'}
              startIcon={<UploadFileOutlinedIcon />}
              disabled={busy || resizing}
              loading={resizing}
              onClick={() => fileInputRef.current?.click()}
            >
              {hasSavedLogo ? 'Replace logo' : 'Choose logo'}
            </Button>
            {pendingLogo && (
              <>
                <Button
                  variant="contained"
                  disabled={busy || !slugValidation.valid}
                  loading={busy}
                  onClick={handleUpload}
                >
                  Upload logo
                </Button>
                <Button
                  variant="text"
                  color="inherit"
                  disabled={busy}
                  onClick={() => { setPendingLogo(null); setFeedback(null); }}
                >
                  Cancel
                </Button>
              </>
            )}
            {hasSavedLogo && !pendingLogo && (
              <Button
                variant="outlined"
                color="error"
                startIcon={<DeleteOutlinedIcon />}
                disabled={busy}
                onClick={handleRemoveLogo}
              >
                Remove logo
              </Button>
            )}
          </Stack>

          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Stack spacing={0.25} sx={{ flex: '1 1 18rem' }}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                Replace gate name in header
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Show only your logo in headers and sign-in screens (the gate name stays available for screen readers).
              </Typography>
            </Stack>
            <Switch
              checked={logoMode === 'replace_name'}
              disabled={busy}
              onChange={(_, checked) => setLogoMode(checked ? 'replace_name' : 'with_name')}
              slotProps={{ input: { 'aria-label': 'Replace gate name in header' } }}
            />
          </Stack>

          <Stack spacing={1}>
            <TextField
              label="Direct sign-in URL slug (optional)"
              placeholder="cedar-entry"
              value={slugInput}
              disabled={busy}
              error={!slugValidation.valid}
              helperText={
                slugValidation.error
                || 'Give residents a branded sign-in link for this gate. Leave blank to clear.'
              }
              onChange={(event) => setSlugInput(event.target.value)}
              fullWidth
              slotProps={{ htmlInput: { maxLength: 64, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } }}
            />

            {directUrls && (
              <Stack spacing={0.75} sx={{ pt: 0.5 }}>
                {([
                  { key: 'web', label: 'Web sign-in link', url: directUrls.webUrl },
                  { key: 'openApp', label: 'Open-app link', url: directUrls.openAppUrl },
                ] as const).map((entry) => (
                  <Paper
                    key={entry.key}
                    variant="outlined"
                    sx={{
                      px: 1.5,
                      py: 0.75,
                      borderRadius: 1.5,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      bgcolor: 'var(--md-surface-lowest)',
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 600 }}>
                        {entry.label}
                      </Typography>
                      <Typography variant="body2" noWrap sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.8rem' }}>
                        {entry.url}
                      </Typography>
                    </Box>
                    <Tooltip title={copiedKey === entry.key ? 'Copied' : 'Copy link'}>
                      <IconButton
                        size="small"
                        aria-label={`Copy ${entry.label}`}
                        onClick={() => { void copyUrl(entry.key, entry.url); }}
                      >
                        {copiedKey === entry.key ? <CheckIcon fontSize="small" color="success" /> : <ContentCopyOutlinedIcon fontSize="small" />}
                      </IconButton>
                    </Tooltip>
                  </Paper>
                ))}
              </Stack>
            )}
          </Stack>

          {hasSavedLogo && !pendingLogo && (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <Button
                variant="contained"
                disabled={busy || !settingsChanged || !slugValidation.valid}
                loading={busy}
                onClick={handleSaveSettings}
              >
                Save settings
              </Button>
            </Stack>
          )}

          {feedback && (
            <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
              {feedback.text}
            </Alert>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
