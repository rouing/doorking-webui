// Admin-only System Settings card for Gate Branding v2 (icon + banner slots, opt-in dark variants, dual Light/Dark previews, and custom-domain/hub links).
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Divider,
  FormControlLabel,
  IconButton,
  Paper,
  Radio,
  RadioGroup,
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
import type { GateInfo, GateLogoReply, LogoMode, LogoSlot } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { GateBrandHeader } from '../components/GateBrandHeader.tsx';
import { useConfirm } from '../Confirm.tsx';
import { gateLabel } from '../Gates.tsx';
import { resolveDirectSignInContext, validateGateSlugInput } from '../lib/branding.ts';
import { isBannerSlot, prepareGateLogoUpload, type PreparedLogo } from '../lib/logoResize.ts';

interface BrandingCardProps {
  gate: GateInfo;
  gapi: GateApi;
  customDomain?: string | null;
  hubOrigin?: string | null;
  verifiedGateCount?: number;
  onSaved: () => Promise<void> | void;
}

type SlotUrls = Record<LogoSlot, string | null>;
type PendingSlotMap = Record<LogoSlot, PreparedLogo | null>;
type BusyAction = LogoSlot | 'settings' | 'remove_all' | null;

const EMPTY_SLOTS: SlotUrls = {
  icon: null,
  icon_dark: null,
  banner: null,
  banner_dark: null,
};

const EMPTY_PENDING: PendingSlotMap = {
  icon: null,
  icon_dark: null,
  banner: null,
  banner_dark: null,
};

const SLOT_LABELS: Record<LogoSlot, string> = {
  icon: 'Default icon',
  icon_dark: 'Dark-mode icon',
  banner: 'Default banner',
  banner_dark: 'Dark-mode banner',
};

const PREVIEW_THEMES = [
  {
    key: 'light',
    label: 'Light mode',
    isDark: false,
    bg: '#F8FAFC',
    fg: '#0F172A',
    mutedFg: 'rgba(15, 23, 42, 0.64)',
    border: 'rgba(15, 23, 42, 0.12)',
    innerBg: 'rgba(15, 23, 42, 0.035)',
  },
  {
    key: 'dark',
    label: 'Dark mode',
    isDark: true,
    bg: '#121418',
    fg: '#E2E8F0',
    mutedFg: 'rgba(226, 232, 240, 0.68)',
    border: 'rgba(226, 232, 240, 0.14)',
    innerBg: 'rgba(255, 255, 255, 0.04)',
  },
] as const;

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function urlsFromGate(gate: GateInfo): SlotUrls {
  return {
    icon: gate.logoUrl ?? null,
    icon_dark: gate.logoDarkUrl ?? null,
    banner: gate.bannerUrl ?? null,
    banner_dark: gate.bannerDarkUrl ?? null,
  };
}

function hasSlotFields(reply: Partial<GateLogoReply>): boolean {
  return 'logoUrl' in reply || 'logoDarkUrl' in reply || 'bannerUrl' in reply || 'bannerDarkUrl' in reply;
}

interface LinkCopyRowProps {
  label: string;
  url: string;
  copyKey: string;
  copiedKey: string;
  onCopy: (key: string, url: string) => void;
}

function LinkCopyRow({ label, url, copyKey, copiedKey, onCopy }: LinkCopyRowProps) {
  return (
    <Paper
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
          {label}
        </Typography>
        <Typography
          variant="body2"
          noWrap
          sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.8rem' }}
        >
          {url}
        </Typography>
      </Box>
      <Tooltip title={copiedKey === copyKey ? 'Copied' : 'Copy link'}>
        <IconButton
          size="small"
          aria-label={`Copy ${label}`}
          onClick={() => onCopy(copyKey, url)}
        >
          {copiedKey === copyKey ? <CheckIcon fontSize="small" color="success" /> : <ContentCopyOutlinedIcon fontSize="small" />}
        </IconButton>
      </Tooltip>
    </Paper>
  );
}

interface AssetSlotControlProps {
  slot: LogoSlot;
  title: string;
  backdrop: 'light' | 'dark';
  savedUrl: string | null;
  pending: PreparedLogo | null;
  resizing: boolean;
  busy: boolean;
  uploading: boolean;
  canUpload: boolean;
  onPickFile: (slot: LogoSlot, file: File) => void;
  onUpload: (slot: LogoSlot) => void;
  onCancelPending: (slot: LogoSlot) => void;
  onRemove: (slot: LogoSlot) => void;
}

function AssetSlotControl({
  slot,
  title,
  backdrop,
  savedUrl,
  pending,
  resizing,
  busy,
  uploading,
  canUpload,
  onPickFile,
  onUpload,
  onCancelPending,
  onRemove,
}: AssetSlotControlProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const banner = isBannerSlot(slot);
  const previewSrc = pending?.previewUrl ?? savedUrl;
  const darkSurface = backdrop === 'dark';
  const kindLabel = banner ? 'banner' : 'icon';

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    onPickFile(slot, file);
  };

  return (
    <Stack spacing={1}>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={handleChange}
      />
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.25}
        sx={{ alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between' }}
      >
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', minWidth: 0 }}>
          <Box
            sx={{
              width: banner ? 120 : 48,
              height: 44,
              px: 1,
              borderRadius: 1.5,
              border: '1px solid',
              borderColor: darkSurface ? 'rgba(226, 232, 240, 0.16)' : 'rgba(15, 23, 42, 0.14)',
              bgcolor: darkSurface ? '#121418' : '#F8FAFC',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {previewSrc ? (
              <img
                src={previewSrc}
                alt={title}
                style={{
                  maxWidth: '100%',
                  maxHeight: 32,
                  width: 'auto',
                  height: 'auto',
                  objectFit: 'contain',
                  display: 'block',
                }}
              />
            ) : (
              <Typography
                variant="caption"
                sx={{ color: darkSurface ? 'rgba(226, 232, 240, 0.5)' : 'rgba(15, 23, 42, 0.45)', fontSize: '0.7rem' }}
              >
                None
              </Typography>
            )}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>{title}</Typography>
            {pending && (
              <Typography variant="caption" color="primary" sx={{ display: 'block' }}>
                Ready: {pending.width}×{pending.height} PNG ({formatByteSize(pending.byteLength)}). Click Upload to save.
              </Typography>
            )}
            {!pending && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                {savedUrl ? 'Uploaded' : `No ${kindLabel} uploaded yet`}
              </Typography>
            )}
          </Box>
        </Stack>

        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant={pending ? 'outlined' : 'contained'}
            startIcon={<UploadFileOutlinedIcon fontSize="small" />}
            disabled={busy || resizing}
            loading={resizing}
            onClick={() => inputRef.current?.click()}
          >
            {savedUrl ? `Replace ${kindLabel}` : `Choose ${kindLabel}`}
          </Button>
          {pending && (
            <>
              <Button
                size="small"
                variant="contained"
                disabled={busy || !canUpload}
                loading={uploading}
                onClick={() => onUpload(slot)}
              >
                Upload
              </Button>
              <Button
                size="small"
                variant="text"
                color="inherit"
                disabled={busy}
                onClick={() => onCancelPending(slot)}
              >
                Cancel
              </Button>
            </>
          )}
          {savedUrl && !pending && (
            <Button
              size="small"
              variant="outlined"
              color="error"
              startIcon={<DeleteOutlinedIcon fontSize="small" />}
              disabled={busy}
              onClick={() => onRemove(slot)}
            >
              Remove
            </Button>
          )}
        </Stack>
      </Stack>
    </Stack>
  );
}

// Per-gate branding configuration card (icon + banner slots, opt-in dark variants, dual previews, and sign-in links).
export function BrandingCard({
  gate,
  gapi,
  customDomain,
  hubOrigin,
  verifiedGateCount,
  onSaved,
}: BrandingCardProps) {
  const [savedUrls, setSavedUrls] = useState<SlotUrls>(() => urlsFromGate(gate));
  const [savedLogoMode, setSavedLogoMode] = useState<LogoMode>(gate.logoMode ?? 'with_name');
  const [savedSlug, setSavedSlug] = useState<string>(gate.logoSlug ?? '');

  const [logoMode, setLogoMode] = useState<LogoMode>(gate.logoMode ?? 'with_name');
  const [slugInput, setSlugInput] = useState<string>(gate.logoSlug ?? '');
  const [pending, setPending] = useState<PendingSlotMap>(EMPTY_PENDING);
  const [separateDarkIcon, setSeparateDarkIcon] = useState<boolean>(() => Boolean(gate.logoDarkUrl));
  const [separateDarkBanner, setSeparateDarkBanner] = useState<boolean>(() => Boolean(gate.bannerDarkUrl));

  const [resizingSlot, setResizingSlot] = useState<LogoSlot | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const copiedTimer = useRef<number | undefined>(undefined);
  const [dialog, confirm] = useConfirm();

  useEffect(() => () => { window.clearTimeout(copiedTimer.current); }, []);

  useEffect(() => {
    setPending(EMPTY_PENDING);
    setSeparateDarkIcon(Boolean(gate.logoDarkUrl));
    setSeparateDarkBanner(Boolean(gate.bannerDarkUrl));
    setFeedback(null);
  }, [gate.phoneNumber]);

  useEffect(() => {
    const nextUrls = urlsFromGate(gate);
    const nextMode: LogoMode = gate.logoMode ?? 'with_name';
    const nextSlug = gate.logoSlug ?? '';
    setSavedUrls(nextUrls);
    setSavedLogoMode(nextMode);
    setSavedSlug(nextSlug);
    setLogoMode(nextMode);
    setSlugInput(nextSlug);
    if (nextUrls.icon_dark) setSeparateDarkIcon(true);
    if (nextUrls.banner_dark) setSeparateDarkBanner(true);
  }, [gate.phoneNumber, gate.logoUrl, gate.logoDarkUrl, gate.bannerUrl, gate.bannerDarkUrl, gate.logoMode, gate.logoSlug]);

  const busy = busyAction !== null;
  const siteName = gateLabel(gate);
  const slugValidation = validateGateSlugInput(slugInput);
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const directContext = resolveDirectSignInContext({
    customDomain: customDomain !== undefined ? customDomain : (gate.customDomain ?? null),
    hubOrigin: hubOrigin ?? null,
    currentOrigin,
    verifiedGateCount,
    slug: slugValidation.valid ? slugValidation.normalized : null,
  });

  const previewIconUrl = pending.icon?.previewUrl ?? savedUrls.icon;
  const previewIconDarkUrl = separateDarkIcon ? (pending.icon_dark?.previewUrl ?? savedUrls.icon_dark) : null;
  const previewBannerUrl = pending.banner?.previewUrl ?? savedUrls.banner;
  const previewBannerDarkUrl = separateDarkBanner ? (pending.banner_dark?.previewUrl ?? savedUrls.banner_dark) : null;

  const savedSlotCount = (Object.values(savedUrls) as (string | null)[]).filter(Boolean).length;
  const hasAnySavedAsset = savedSlotCount > 0;
  const normalizedSavedSlug = savedSlug || null;
  const slugValid = directContext.hideHubSlug || slugValidation.valid;
  const slugChanged = !directContext.hideHubSlug && slugValidation.normalized !== normalizedSavedSlug;
  const settingsChanged = logoMode !== savedLogoMode || slugChanged;

  const applyLogoReply = (reply: GateLogoReply) => {
    const nextUrls: SlotUrls = {
      icon: reply.logoUrl ?? null,
      icon_dark: reply.logoDarkUrl ?? null,
      banner: reply.bannerUrl ?? null,
      banner_dark: reply.bannerDarkUrl ?? null,
    };
    setSavedUrls(nextUrls);
    setSavedLogoMode(reply.logoMode);
    setSavedSlug(reply.logoSlug ?? '');
    setLogoMode(reply.logoMode);
    setSlugInput(reply.logoSlug ?? '');
    if (nextUrls.icon_dark) setSeparateDarkIcon(true);
    if (nextUrls.banner_dark) setSeparateDarkBanner(true);
  };

  const applySlotDeleteReply = (slot: LogoSlot, reply: Partial<GateLogoReply>) => {
    if (!hasSlotFields(reply)) {
      setSavedUrls((prev) => ({ ...prev, [slot]: null }));
      return;
    }
    setSavedUrls({
      icon: reply.logoUrl ?? null,
      icon_dark: reply.logoDarkUrl ?? null,
      banner: reply.bannerUrl ?? null,
      banner_dark: reply.bannerDarkUrl ?? null,
    });
    if (reply.logoMode) {
      setSavedLogoMode(reply.logoMode);
      setLogoMode(reply.logoMode);
    }
    if ('logoSlug' in reply) {
      const nextSlug = reply.logoSlug ?? '';
      setSavedSlug(nextSlug);
      setSlugInput(nextSlug);
    }
  };

  const handlePickFile = async (slot: LogoSlot, file: File) => {
    setFeedback(null);
    setResizingSlot(slot);
    try {
      const prepared = await prepareGateLogoUpload(file, slot);
      setPending((prev) => ({ ...prev, [slot]: prepared }));
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setResizingSlot(null);
    }
  };

  const handleUploadSlot = async (slot: LogoSlot) => {
    const prepared = pending[slot];
    if (!prepared) return;
    if (!slugValid) {
      setFeedback({ severity: 'error', text: slugValidation.error });
      return;
    }
    setBusyAction(slot);
    setFeedback(null);
    try {
      const body: Record<string, unknown> = {
        data: prepared.data,
        contentType: prepared.contentType,
        slot,
        logoMode,
      };
      if (!directContext.hideHubSlug) {
        body.slug = slugValidation.normalized;
      }
      const reply = await gapi<GateLogoReply>('PUT', '/logo', body);
      setPending((prev) => ({ ...prev, [slot]: null }));
      applyLogoReply(reply);
      await onSaved();
      setFeedback({ severity: 'success', text: `${SLOT_LABELS[slot]} saved.` });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSlot = async (slot: LogoSlot, collapseDarkToggle: boolean) => {
    setBusyAction(slot);
    setFeedback(null);
    try {
      const reply = await gapi<Partial<GateLogoReply> & { ok?: boolean }>('DELETE', `/logo?slot=${encodeURIComponent(slot)}`);
      setPending((prev) => ({ ...prev, [slot]: null }));
      applySlotDeleteReply(slot, reply);
      if (collapseDarkToggle && slot === 'icon_dark') setSeparateDarkIcon(false);
      if (collapseDarkToggle && slot === 'banner_dark') setSeparateDarkBanner(false);
      await onSaved();
      setFeedback({ severity: 'success', text: `${SLOT_LABELS[slot]} removed.` });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveSlot = async (slot: LogoSlot) => {
    if (!savedUrls[slot]) return;
    const label = SLOT_LABELS[slot].toLowerCase();
    const confirmed = await confirm({
      title: `Remove ${label}?`,
      body: slot === 'icon_dark'
        ? 'Dark mode will reuse your default icon (or banner if no icon is set).'
        : slot === 'banner_dark'
          ? 'Dark mode will reuse your default banner (or icon if no banner is set).'
          : 'This image will be removed from headers, the resident portal, and sign-in screens.',
      action: `Remove ${isBannerSlot(slot) ? 'banner' : 'icon'}`,
      color: 'red',
    });
    if (!confirmed) return;
    await handleDeleteSlot(slot, slot === 'icon_dark' || slot === 'banner_dark');
  };

  const handleToggleDarkVariant = async (kind: 'icon' | 'banner', checked: boolean) => {
    const slot: LogoSlot = kind === 'icon' ? 'icon_dark' : 'banner_dark';
    const setEnabled = kind === 'icon' ? setSeparateDarkIcon : setSeparateDarkBanner;
    if (checked) {
      setEnabled(true);
      return;
    }
    if (!savedUrls[slot]) {
      setPending((prev) => ({ ...prev, [slot]: null }));
      setEnabled(false);
      return;
    }
    const confirmed = await confirm({
      title: `Remove dark-mode ${kind}?`,
      body: `Dark mode will reuse your default ${kind} instead.`,
      action: `Remove dark ${kind}`,
      color: 'red',
    });
    if (!confirmed) return;
    await handleDeleteSlot(slot, true);
  };

  const handleSaveSettings = async () => {
    if (!hasAnySavedAsset) return;
    if (!slugValid) {
      setFeedback({ severity: 'error', text: slugValidation.error });
      return;
    }
    setBusyAction('settings');
    setFeedback(null);
    try {
      const body: Record<string, unknown> = { logoMode };
      if (!directContext.hideHubSlug) {
        body.slug = slugValidation.normalized;
      }
      const reply = await gapi<GateLogoReply>('PUT', '/logo/settings', body);
      applyLogoReply(reply);
      await onSaved();
      setFeedback({ severity: 'success', text: 'Branding settings saved.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveAll = async () => {
    if (!hasAnySavedAsset) return;
    const confirmed = await confirm({
      title: 'Remove all custom branding images?',
      body: 'All uploaded icons and banners will be deleted. Headers, gate lists, resident portal, and sign-in screens will show the gate name only.',
      action: 'Remove all images',
      color: 'red',
    });
    if (!confirmed) return;
    setBusyAction('remove_all');
    setFeedback(null);
    try {
      await gapi('DELETE', '/logo');
      setPending(EMPTY_PENDING);
      setSavedUrls(EMPTY_SLOTS);
      setSeparateDarkIcon(false);
      setSeparateDarkBanner(false);
      setSavedLogoMode('with_name');
      setSavedSlug('');
      setLogoMode('with_name');
      setSlugInput('');
      await onSaved();
      setFeedback({ severity: 'success', text: 'All branding images removed.' });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setBusyAction(null);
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
        <Stack spacing={2.5}>
          <Box>
            <Typography variant="h6" component="h2">Gate branding</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Upload a compact icon and/or wide banner (PNG, JPEG, or WebP) with optional dark-mode variants.
              Transparent PNGs render directly on light and dark surfaces without a background box.
            </Typography>
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'block', mb: 1 }}>
              Live light &amp; dark preview
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                gap: 1.5,
              }}
            >
              {PREVIEW_THEMES.map((panel) => (
                <Paper
                  key={panel.key}
                  elevation={0}
                  sx={{
                    p: 1.75,
                    borderRadius: 2,
                    bgcolor: panel.bg,
                    color: panel.fg,
                    border: `1px solid ${panel.border}`,
                    minWidth: 0,
                  }}
                >
                  <Stack spacing={1.25}>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: panel.mutedFg, letterSpacing: '0.02em' }}>
                      {panel.label}
                    </Typography>

                    <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: panel.innerBg, minHeight: 76 }}>
                      <Typography variant="caption" sx={{ display: 'block', mb: 0.75, color: panel.mutedFg }}>
                        Sign-in / Banner preview
                      </Typography>
                      <GateBrandHeader
                        siteName={siteName}
                        logoUrl={previewIconUrl}
                        logoDarkUrl={previewIconDarkUrl}
                        bannerUrl={previewBannerUrl}
                        bannerDarkUrl={previewBannerDarkUrl}
                        logoMode={logoMode}
                        surface="hero"
                        forceDark={panel.isDark}
                        maxHeight={48}
                        maxWidth={260}
                        titleVariant="h6"
                        titleSx={{ fontWeight: 600, color: panel.fg }}
                      />
                    </Box>

                    <Box sx={{ px: 1.5, py: 1, borderRadius: 1.5, bgcolor: panel.innerBg, minHeight: 54 }}>
                      <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: panel.mutedFg }}>
                        Header preview
                      </Typography>
                      <GateBrandHeader
                        siteName={siteName}
                        logoUrl={previewIconUrl}
                        logoDarkUrl={previewIconDarkUrl}
                        bannerUrl={previewBannerUrl}
                        bannerDarkUrl={previewBannerDarkUrl}
                        logoMode={logoMode}
                        surface="compact"
                        forceDark={panel.isDark}
                        maxHeight={logoMode === 'replace_name' ? 32 : 28}
                        maxWidth={logoMode === 'replace_name' ? 180 : 88}
                        titleVariant="subtitle2"
                        noWrap
                        titleSx={{ fontWeight: 600, color: panel.fg }}
                      />
                    </Box>
                  </Stack>
                </Paper>
              ))}
            </Box>
          </Box>

          <Divider />

          <Stack spacing={1.5}>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Icon</Typography>
              <Typography variant="body2" color="text.secondary">
                Compact mark for headers, gate switcher, gate picker, and fallback. Resized to ≤256×256 PNG (max 512 KB).
              </Typography>
            </Box>
            <AssetSlotControl
              slot="icon"
              title="Default icon (light mode)"
              backdrop="light"
              savedUrl={savedUrls.icon}
              pending={pending.icon}
              resizing={resizingSlot === 'icon'}
              busy={busy}
              uploading={busyAction === 'icon'}
              canUpload={slugValid}
              onPickFile={(s, file) => { void handlePickFile(s, file); }}
              onUpload={(s) => { void handleUploadSlot(s); }}
              onCancelPending={(s) => { setPending((prev) => ({ ...prev, [s]: null })); setFeedback(null); }}
              onRemove={(s) => { void handleRemoveSlot(s); }}
            />
            <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Stack spacing={0.25} sx={{ flex: '1 1 18rem' }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  Separate dark-mode icon
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Upload a light-colored icon for dark surfaces instead of reusing the default icon.
                </Typography>
              </Stack>
              <Switch
                checked={separateDarkIcon}
                disabled={busy}
                onChange={(_, checked) => { void handleToggleDarkVariant('icon', checked); }}
                slotProps={{ input: { 'aria-label': 'Separate dark-mode icon' } }}
              />
            </Stack>
            {separateDarkIcon && (
              <AssetSlotControl
                slot="icon_dark"
                title="Dark-mode icon"
                backdrop="dark"
                savedUrl={savedUrls.icon_dark}
                pending={pending.icon_dark}
                resizing={resizingSlot === 'icon_dark'}
                busy={busy}
                uploading={busyAction === 'icon_dark'}
                canUpload={slugValid}
                onPickFile={(s, file) => { void handlePickFile(s, file); }}
                onUpload={(s) => { void handleUploadSlot(s); }}
                onCancelPending={(s) => { setPending((prev) => ({ ...prev, [s]: null })); setFeedback(null); }}
                onRemove={(s) => { void handleRemoveSlot(s); }}
              />
            )}
          </Stack>

          <Divider />

          <Stack spacing={1.5}>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Banner</Typography>
              <Typography variant="body2" color="text.secondary">
                Wide lockup for sign-in screens, the Open App page, emails, and headers in &ldquo;Logo replaces gate name&rdquo; mode (or when no icon is uploaded). Resized to ≤1024×256 PNG (max 1 MB).
              </Typography>
            </Box>
            <AssetSlotControl
              slot="banner"
              title="Default banner (light mode)"
              backdrop="light"
              savedUrl={savedUrls.banner}
              pending={pending.banner}
              resizing={resizingSlot === 'banner'}
              busy={busy}
              uploading={busyAction === 'banner'}
              canUpload={slugValid}
              onPickFile={(s, file) => { void handlePickFile(s, file); }}
              onUpload={(s) => { void handleUploadSlot(s); }}
              onCancelPending={(s) => { setPending((prev) => ({ ...prev, [s]: null })); setFeedback(null); }}
              onRemove={(s) => { void handleRemoveSlot(s); }}
            />
            <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Stack spacing={0.25} sx={{ flex: '1 1 18rem' }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  Separate dark-mode banner
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Upload a light-colored banner for dark surfaces instead of reusing the default banner.
                </Typography>
              </Stack>
              <Switch
                checked={separateDarkBanner}
                disabled={busy}
                onChange={(_, checked) => { void handleToggleDarkVariant('banner', checked); }}
                slotProps={{ input: { 'aria-label': 'Separate dark-mode banner' } }}
              />
            </Stack>
            {separateDarkBanner && (
              <AssetSlotControl
                slot="banner_dark"
                title="Dark-mode banner"
                backdrop="dark"
                savedUrl={savedUrls.banner_dark}
                pending={pending.banner_dark}
                resizing={resizingSlot === 'banner_dark'}
                busy={busy}
                uploading={busyAction === 'banner_dark'}
                canUpload={slugValid}
                onPickFile={(s, file) => { void handlePickFile(s, file); }}
                onUpload={(s) => { void handleUploadSlot(s); }}
                onCancelPending={(s) => { setPending((prev) => ({ ...prev, [s]: null })); setFeedback(null); }}
                onRemove={(s) => { void handleRemoveSlot(s); }}
              />
            )}
          </Stack>

          <Divider />

          <Stack spacing={0.75}>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Display mode</Typography>
              <Typography variant="body2" color="text.secondary">
                Choose how headers and gate lists display your logo. Banners always replace the gate name automatically.
              </Typography>
            </Box>
            <RadioGroup
              aria-label="Display mode"
              value={logoMode}
              onChange={(event) => setLogoMode(event.target.value === 'replace_name' ? 'replace_name' : 'with_name')}
            >
              <FormControlLabel
                value="with_name"
                disabled={busy}
                control={<Radio size="small" />}
                sx={{ alignItems: 'flex-start', '& .MuiRadio-root': { pt: 0.25 } }}
                label={
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>Icon with gate name</Typography>
                    <Typography variant="caption" color="text.secondary">
                      Shows your compact icon next to the gate name in headers; sign-in screens still use your banner.
                    </Typography>
                  </Box>
                }
              />
              <FormControlLabel
                value="replace_name"
                disabled={busy}
                control={<Radio size="small" />}
                sx={{ alignItems: 'flex-start', mt: 0.75, '& .MuiRadio-root': { pt: 0.25 } }}
                label={
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>Logo replaces gate name (uses banner in headers)</Typography>
                    <Typography variant="caption" color="text.secondary">
                      Shows your banner in headers and gate lists (falling back to icon) without adjacent gate name text.
                    </Typography>
                  </Box>
                }
              />
            </RadioGroup>
          </Stack>

          {(directContext.customDomainUrls || !directContext.hideHubSlug) && (
            <Stack spacing={1.5}>
              {directContext.customDomainUrls && (
                <Stack spacing={0.75}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    Custom domain sign-in links
                  </Typography>
                  <LinkCopyRow
                    label="Web sign-in link"
                    url={directContext.customDomainUrls.webUrl}
                    copyKey="domain-web"
                    copiedKey={copiedKey}
                    onCopy={(k, url) => { void copyUrl(k, url); }}
                  />
                  <LinkCopyRow
                    label="Open-app link"
                    url={directContext.customDomainUrls.openAppUrl}
                    copyKey="domain-openApp"
                    copiedKey={copiedKey}
                    onCopy={(k, url) => { void copyUrl(k, url); }}
                  />
                </Stack>
              )}

              {!directContext.hideHubSlug && (
                <Stack spacing={1}>
                  <TextField
                    label={directContext.verifiedDomain ? 'Shared hub sign-in slug (optional)' : 'Direct sign-in URL slug (optional)'}
                    placeholder="cedar-entry"
                    value={slugInput}
                    disabled={busy}
                    error={!slugValidation.valid}
                    helperText={
                      slugValidation.error
                      || (directContext.verifiedDomain
                        ? 'Optional branded link on the shared hub URL for multi-gate deployments. Leave blank to clear.'
                        : 'Give residents a branded sign-in link for this gate. Leave blank to clear.')
                    }
                    onChange={(event) => setSlugInput(event.target.value)}
                    fullWidth
                    slotProps={{ htmlInput: { maxLength: 64, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } }}
                  />

                  {directContext.hubSlugUrls && (
                    <Stack spacing={0.75} sx={{ pt: 0.25 }}>
                      <LinkCopyRow
                        label={directContext.verifiedDomain ? 'Shared hub web sign-in' : 'Web sign-in link'}
                        url={directContext.hubSlugUrls.webUrl}
                        copyKey="hub-web"
                        copiedKey={copiedKey}
                        onCopy={(k, url) => { void copyUrl(k, url); }}
                      />
                      <LinkCopyRow
                        label={directContext.verifiedDomain ? 'Shared hub open-app link' : 'Open-app link'}
                        url={directContext.hubSlugUrls.openAppUrl}
                        copyKey="hub-openApp"
                        copiedKey={copiedKey}
                        onCopy={(k, url) => { void copyUrl(k, url); }}
                      />
                    </Stack>
                  )}
                </Stack>
              )}
            </Stack>
          )}

          {hasAnySavedAsset && (
            <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                variant="contained"
                disabled={busy || !settingsChanged || !slugValid}
                loading={busyAction === 'settings'}
                onClick={() => { void handleSaveSettings(); }}
              >
                Save settings
              </Button>
              {savedSlotCount > 1 && (
                <Button
                  variant="outlined"
                  color="error"
                  startIcon={<DeleteOutlinedIcon />}
                  disabled={busy}
                  loading={busyAction === 'remove_all'}
                  onClick={() => { void handleRemoveAll(); }}
                >
                  Remove all images
                </Button>
              )}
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
