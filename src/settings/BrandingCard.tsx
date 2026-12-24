// Admin-only System Settings section for Gate Branding v2 (icon + banner slots, opt-in dark variants, dual Light/Dark previews, and custom-domain/hub links).
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import {
  Button,
  Divider,
  IconButton,
  Radio,
  Radios,
  Switch,
  TextField,
  Tooltip,
} from 'material/react';
import type { GateInfo, GateLogoReply, LogoMode, LogoSlot } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { GateBrandHeader } from '../components/GateBrandHeader.tsx';
import { useConfirm } from '../Confirm.tsx';
import { gateLabel } from '../Gates.tsx';
import { resolveDirectSignInContext, validateGateSlugInput } from '../lib/branding.ts';
import { isBannerSlot, prepareGateLogoUpload, type PreparedLogo } from '../lib/logo-resize.ts';
import { Field } from '../panes/fields.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  ICON_SVG,
  Inline,
  M3_DARK,
  M3_LIGHT,
  Stack,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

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
    bg: M3_LIGHT.surface,
    fg: M3_LIGHT.onSurface,
    mutedFg: M3_LIGHT.onSurfaceVariant,
    border: M3_LIGHT.outlineVariant,
    innerBg: M3_LIGHT.surfaceLow,
  },
  {
    key: 'dark',
    label: 'Dark mode',
    isDark: true,
    bg: M3_DARK.surface,
    fg: M3_DARK.onSurface,
    mutedFg: M3_DARK.onSurfaceVariant,
    border: M3_DARK.outlineVariant,
    innerBg: M3_DARK.surfaceLow,
  },
] as const;

function urlsFromGate(gate: GateInfo): SlotUrls {
  return {
    icon: gate.logoUrl ?? null,
    icon_dark: gate.logoDarkUrl ?? null,
    banner: gate.bannerUrl ?? null,
    banner_dark: gate.bannerDarkUrl ?? null,
  };
}

function hasSlotFields(reply: Partial<GateLogoReply>): boolean {
  return (
    'logoUrl' in reply || 'logoDarkUrl' in reply || 'bannerUrl' in reply || 'bannerDarkUrl' in reply
  );
}

interface LinkCopyRowProps {
  label: string;
  url: string;
  copyKey: string;
  copiedKey: string;
  disabled: boolean;
  onCopy: (key: string, url: string) => void;
}

function LinkCopyRow({ label, url, copyKey, copiedKey, disabled, onCopy }: LinkCopyRowProps) {
  const tipId = useId();
  const isCopied = copiedKey === copyKey;
  return (
    <Surface level={2} radius="md" pad="6px 12px">
      <Inline gap={8} align="center">
        <div style={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="labelSmall"
            tone="muted"
            style={{ display: 'block', fontWeight: 600 }}
          >
            {label}
          </Typography>
          <Typography
            variant="bodyMedium"
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: '0.8rem',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {url}
          </Typography>
        </div>
        <IconButton
          id={tipId}
          size="xs"
          variant="standard"
          className={isCopied ? 'dk-tone-success' : undefined}
          disabled={disabled}
          icon={isCopied ? ICON_SVG.check : ICON_SVG.contentCopyOutlined}
          aria-label={`Copy ${label}`}
          onClick={() => onCopy(copyKey, url)}
        />
        <Tooltip for={tipId} text={isCopied ? 'Copied' : 'Copy link'} position="top" />
      </Inline>
    </Surface>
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
  const palette = backdrop === 'dark' ? M3_DARK : M3_LIGHT;
  const kindLabel = banner ? 'banner' : 'icon';

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    onPickFile(slot, file);
  };

  return (
    <Stack gap={8}>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={handleChange}
      />
      <Inline gap={10} align="center" justify="space-between" wrap>
        <Inline gap={10} align="center" style={{ minWidth: 0 }}>
          <div
            style={{
              width: banner ? 120 : 48,
              height: 44,
              paddingInline: 8,
              borderRadius: 'var(--mtrl-sys-shape-corner-small)',
              border: `1px solid ${palette.outlineVariant}`,
              backgroundColor: palette.surface,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxSizing: 'border-box',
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
                as="span"
                variant="labelSmall"
                style={{ color: palette.onSurfaceVariant, fontSize: '0.7rem' }}
              >
                None
              </Typography>
            )}
          </div>
          <div style={{ minWidth: 0 }}>
            <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
              {title}
            </Typography>
            {pending ? (
              <Typography
                as="span"
                variant="labelSmall"
                tone="primary"
                style={{ display: 'block' }}
              >
                Ready: {pending.width}×{pending.height} PNG (
                {pending.byteLength < 1024
                  ? `${pending.byteLength} B`
                  : `${Math.max(1, Math.round(pending.byteLength / 1024))} KB`}
                ). Click Upload to save.
              </Typography>
            ) : (
              <Typography as="span" variant="labelSmall" tone="muted" style={{ display: 'block' }}>
                {savedUrl ? 'Uploaded' : `No ${kindLabel} uploaded yet`}
              </Typography>
            )}
          </div>
        </Inline>

        <Inline gap={8} align="center" wrap>
          <Button
            size="s"
            variant={pending ? 'tonal' : 'filled'}
            icon={ICON_SVG.uploadFileOutlined}
            disabled={busy || resizing}
            loading={resizing}
            onClick={() => inputRef.current?.click()}
          >
            {savedUrl ? `Replace ${kindLabel}` : `Choose ${kindLabel}`}
          </Button>
          {pending && (
            <>
              <Button
                size="s"
                variant="filled"
                disabled={busy || !canUpload}
                loading={uploading}
                onClick={() => onUpload(slot)}
              >
                Upload
              </Button>
              <Button size="s" variant="text" disabled={busy} onClick={() => onCancelPending(slot)}>
                Cancel
              </Button>
            </>
          )}
          {savedUrl && !pending && (
            <Button
              size="s"
              variant="tonal"
              className="dk-tone-error"
              icon={ICON_SVG.deleteOutlined}
              disabled={busy}
              onClick={() => onRemove(slot)}
            >
              Remove
            </Button>
          )}
        </Inline>
      </Inline>
    </Stack>
  );
}

// Per-gate branding configuration section (flat inside System Settings accordion).
export function BrandingCard({
  gate,
  gapi,
  customDomain,
  hubOrigin,
  verifiedGateCount,
  onSaved,
}: BrandingCardProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const [savedUrls, setSavedUrls] = useState<SlotUrls>(() => urlsFromGate(gate));
  const [savedLogoMode, setSavedLogoMode] = useState<LogoMode>(gate.logoMode ?? 'with_name');
  const [savedSlug, setSavedSlug] = useState<string>(gate.logoSlug ?? '');

  const [logoMode, setLogoMode] = useState<LogoMode>(gate.logoMode ?? 'with_name');
  const [slugInput, setSlugInput] = useState<string>(gate.logoSlug ?? '');
  const [pending, setPending] = useState<PendingSlotMap>(EMPTY_PENDING);
  const [separateDarkIcon, setSeparateDarkIcon] = useState<boolean>(() =>
    Boolean(gate.logoDarkUrl),
  );
  const [separateDarkBanner, setSeparateDarkBanner] = useState<boolean>(() =>
    Boolean(gate.bannerDarkUrl),
  );

  const [resizingSlot, setResizingSlot] = useState<LogoSlot | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState<string>('');
  const copiedTimer = useRef<number | undefined>(undefined);
  const [dialog, confirm] = useConfirm();

  useEffect(
    () => () => {
      window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  const prevPhoneRef = useRef(gate.phoneNumber);
  useEffect(() => {
    const nextUrls: SlotUrls = {
      icon: gate.logoUrl ?? null,
      icon_dark: gate.logoDarkUrl ?? null,
      banner: gate.bannerUrl ?? null,
      banner_dark: gate.bannerDarkUrl ?? null,
    };
    const nextMode: LogoMode = gate.logoMode ?? 'with_name';
    const nextSlug = gate.logoSlug ?? '';
    if (prevPhoneRef.current !== gate.phoneNumber) {
      prevPhoneRef.current = gate.phoneNumber;
      setPending(EMPTY_PENDING);
      setSeparateDarkIcon(Boolean(nextUrls.icon_dark));
      setSeparateDarkBanner(Boolean(nextUrls.banner_dark));
      setFeedback(null);
    } else {
      if (nextUrls.icon_dark) setSeparateDarkIcon(true);
      if (nextUrls.banner_dark) setSeparateDarkBanner(true);
    }
    setSavedUrls(nextUrls);
    setSavedLogoMode(nextMode);
    setSavedSlug(nextSlug);
    setLogoMode(nextMode);
    setSlugInput(nextSlug);
  }, [
    gate.phoneNumber,
    gate.logoUrl,
    gate.logoDarkUrl,
    gate.bannerUrl,
    gate.bannerDarkUrl,
    gate.logoMode,
    gate.logoSlug,
  ]);

  const busy = busyAction !== null || pageDisabled;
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
  const previewIconDarkUrl = separateDarkIcon
    ? (pending.icon_dark?.previewUrl ?? savedUrls.icon_dark)
    : null;
  const previewBannerUrl = pending.banner?.previewUrl ?? savedUrls.banner;
  const previewBannerDarkUrl = separateDarkBanner
    ? (pending.banner_dark?.previewUrl ?? savedUrls.banner_dark)
    : null;

  const savedSlotCount = Object.values(savedUrls).filter(Boolean).length;
  const hasAnySavedAsset = savedSlotCount > 0;
  const normalizedSavedSlug = savedSlug || null;
  const slugValid = directContext.hideHubSlug || slugValidation.valid;
  const slugChanged =
    !directContext.hideHubSlug && slugValidation.normalized !== normalizedSavedSlug;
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
      const reply = await gapi<Partial<GateLogoReply> & { ok?: boolean }>(
        'DELETE',
        `/logo?slot=${encodeURIComponent(slot)}`,
      );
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
      body:
        slot === 'icon_dark'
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
    <Stack gap={20}>
      {dialog}
      <Typography variant="bodyMedium" tone="muted">
        Upload a compact icon and/or wide banner (PNG, JPEG, or WebP) with optional dark-mode
        variants. Transparent PNGs render directly on light and dark surfaces without a background
        box.
      </Typography>

      <div>
        <Typography
          variant="labelSmall"
          tone="muted"
          style={{ fontWeight: 600, display: 'block', marginBottom: 8 }}
        >
          Live light &amp; dark preview
        </Typography>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
            gap: 12,
          }}
        >
          {PREVIEW_THEMES.map((panel) => (
            <div
              key={panel.key}
              style={{
                padding: 14,
                borderRadius: 'var(--mtrl-sys-shape-corner-medium)',
                backgroundColor: panel.bg,
                color: panel.fg,
                border: `1px solid ${panel.border}`,
                minWidth: 0,
              }}
            >
              <Stack gap={10}>
                <Typography
                  variant="labelSmall"
                  style={{ fontWeight: 700, color: panel.mutedFg, letterSpacing: '0.02em' }}
                >
                  {panel.label}
                </Typography>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 'var(--mtrl-sys-shape-corner-small)',
                    backgroundColor: panel.innerBg,
                    minHeight: 76,
                  }}
                >
                  <Typography
                    variant="labelSmall"
                    style={{ display: 'block', marginBottom: 6, color: panel.mutedFg }}
                  >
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
                    titleVariant="titleLarge"
                    titleStyle={{ fontWeight: 600, color: panel.fg }}
                  />
                </div>

                <div
                  style={{
                    padding: '8px 12px',
                    borderRadius: 'var(--mtrl-sys-shape-corner-small)',
                    backgroundColor: panel.innerBg,
                    minHeight: 54,
                  }}
                >
                  <Typography
                    variant="labelSmall"
                    style={{ display: 'block', marginBottom: 4, color: panel.mutedFg }}
                  >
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
                    titleVariant="titleSmall"
                    noWrap
                    titleStyle={{ fontWeight: 600, color: panel.fg }}
                  />
                </div>
              </Stack>
            </div>
          ))}
        </div>
      </div>

      <Divider />

      <Stack gap={12}>
        <div>
          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
            Icon
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Compact mark for headers, gate switcher, gate picker, and fallback. Resized to ≤256×256
            PNG (max 512 KB).
          </Typography>
        </div>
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
          onPickFile={(s, file) => {
            void handlePickFile(s, file);
          }}
          onUpload={(s) => {
            void handleUploadSlot(s);
          }}
          onCancelPending={(s) => {
            setPending((prev) => ({ ...prev, [s]: null }));
            setFeedback(null);
          }}
          onRemove={(s) => {
            void handleRemoveSlot(s);
          }}
        />
        <Inline gap={16} align="center" justify="space-between" wrap>
          <Stack gap={2} style={{ flex: '1 1 18rem' }}>
            <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
              Separate dark-mode icon
            </Typography>
            <Typography variant="labelSmall" tone="muted">
              Upload a light-colored icon for dark surfaces instead of reusing the default icon.
            </Typography>
          </Stack>
          <Switch
            checked={separateDarkIcon}
            disabled={busy}
            aria-label="Separate dark-mode icon"
            onChange={(event) => {
              void handleToggleDarkVariant('icon', event.detail.checked);
            }}
          />
        </Inline>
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
            onPickFile={(s, file) => {
              void handlePickFile(s, file);
            }}
            onUpload={(s) => {
              void handleUploadSlot(s);
            }}
            onCancelPending={(s) => {
              setPending((prev) => ({ ...prev, [s]: null }));
              setFeedback(null);
            }}
            onRemove={(s) => {
              void handleRemoveSlot(s);
            }}
          />
        )}
      </Stack>

      <Divider />

      <Stack gap={12}>
        <div>
          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
            Banner
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Wide lockup for sign-in screens, the Open App page, emails, and headers in &ldquo;Logo
            replaces gate name&rdquo; mode (or when no icon is uploaded). Resized to ≤1024×256 PNG
            (max 1 MB).
          </Typography>
        </div>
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
          onPickFile={(s, file) => {
            void handlePickFile(s, file);
          }}
          onUpload={(s) => {
            void handleUploadSlot(s);
          }}
          onCancelPending={(s) => {
            setPending((prev) => ({ ...prev, [s]: null }));
            setFeedback(null);
          }}
          onRemove={(s) => {
            void handleRemoveSlot(s);
          }}
        />
        <Inline gap={16} align="center" justify="space-between" wrap>
          <Stack gap={2} style={{ flex: '1 1 18rem' }}>
            <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
              Separate dark-mode banner
            </Typography>
            <Typography variant="labelSmall" tone="muted">
              Upload a light-colored banner for dark surfaces instead of reusing the default banner.
            </Typography>
          </Stack>
          <Switch
            checked={separateDarkBanner}
            disabled={busy}
            aria-label="Separate dark-mode banner"
            onChange={(event) => {
              void handleToggleDarkVariant('banner', event.detail.checked);
            }}
          />
        </Inline>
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
            onPickFile={(s, file) => {
              void handlePickFile(s, file);
            }}
            onUpload={(s) => {
              void handleUploadSlot(s);
            }}
            onCancelPending={(s) => {
              setPending((prev) => ({ ...prev, [s]: null }));
              setFeedback(null);
            }}
            onRemove={(s) => {
              void handleRemoveSlot(s);
            }}
          />
        )}
      </Stack>

      <Divider />

      <Stack gap={8}>
        <div>
          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
            Display mode
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            Choose how headers and gate lists display your logo. Banners always replace the gate
            name automatically.
          </Typography>
        </div>
        <Radios
          aria-label="Display mode"
          value={logoMode}
          disabled={busy}
          onChange={(event) => {
            const next = event.detail.value;
            setLogoMode(next === 'replace_name' ? 'replace_name' : 'with_name');
          }}
        >
          <Radio value="with_name" label="Icon with gate name" disabled={busy} />
          <Radio
            value="replace_name"
            label="Logo replaces gate name (uses banner in headers)"
            disabled={busy}
          />
        </Radios>
        <Typography variant="labelSmall" tone="muted">
          {logoMode === 'with_name'
            ? 'Shows your compact icon next to the gate name in headers; sign-in screens still use your banner.'
            : 'Shows your banner in headers and gate lists (falling back to icon) without adjacent gate name text.'}
        </Typography>
      </Stack>

      {(directContext.customDomainUrls || !directContext.hideHubSlug) && (
        <Stack gap={12}>
          {directContext.customDomainUrls && (
            <Stack gap={6}>
              <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                Custom domain sign-in links
              </Typography>
              <LinkCopyRow
                label="Web sign-in link"
                url={directContext.customDomainUrls.webUrl}
                copyKey="domain-web"
                copiedKey={copiedKey}
                disabled={pageDisabled}
                onCopy={(k, url) => {
                  void copyUrl(k, url);
                }}
              />
              <LinkCopyRow
                label="Open-app link"
                url={directContext.customDomainUrls.openAppUrl}
                copyKey="domain-openApp"
                copiedKey={copiedKey}
                disabled={pageDisabled}
                onCopy={(k, url) => {
                  void copyUrl(k, url);
                }}
              />
            </Stack>
          )}

          {!directContext.hideHubSlug && (
            <Stack gap={8}>
              <Field
                label={
                  directContext.verifiedDomain
                    ? 'Shared hub sign-in slug (optional)'
                    : 'Direct sign-in URL slug (optional)'
                }
              >
                <TextField
                  variant="filled"
                  density={isPhone ? 'default' : 'compact'}
                  ariaLabel="Sign-in URL slug"
                  placeholder="cedar-entry"
                  value={slugInput}
                  disabled={busy}
                  error={!slugValidation.valid}
                  supportingText={
                    slugValidation.error ||
                    (directContext.verifiedDomain
                      ? 'Optional branded link on the shared hub URL for multi-gate deployments. Leave blank to clear.'
                      : 'Give residents a branded sign-in link for this gate. Leave blank to clear.')
                  }
                  maxlength={64}
                  style={{ width: '100%' }}
                  onInput={(event) => setSlugInput(event.detail.value)}
                />
              </Field>

              {directContext.hubSlugUrls && (
                <Stack gap={6}>
                  <LinkCopyRow
                    label={
                      directContext.verifiedDomain ? 'Shared hub web sign-in' : 'Web sign-in link'
                    }
                    url={directContext.hubSlugUrls.webUrl}
                    copyKey="hub-web"
                    copiedKey={copiedKey}
                    disabled={pageDisabled}
                    onCopy={(k, url) => {
                      void copyUrl(k, url);
                    }}
                  />
                  <LinkCopyRow
                    label={
                      directContext.verifiedDomain ? 'Shared hub open-app link' : 'Open-app link'
                    }
                    url={directContext.hubSlugUrls.openAppUrl}
                    copyKey="hub-openApp"
                    copiedKey={copiedKey}
                    disabled={pageDisabled}
                    onCopy={(k, url) => {
                      void copyUrl(k, url);
                    }}
                  />
                </Stack>
              )}
            </Stack>
          )}
        </Stack>
      )}

      {hasAnySavedAsset && (
        <Inline gap={10} align="center" wrap>
          <Button
            variant="filled"
            disabled={busy || !settingsChanged || !slugValid}
            loading={busyAction === 'settings'}
            onClick={() => {
              void handleSaveSettings();
            }}
          >
            Save settings
          </Button>
          {savedSlotCount > 1 && (
            <Button
              variant="tonal"
              className="dk-tone-error"
              icon={ICON_SVG.deleteOutlined}
              disabled={busy}
              loading={busyAction === 'remove_all'}
              onClick={() => {
                void handleRemoveAll();
              }}
            >
              Remove all images
            </Button>
          )}
        </Inline>
      )}

      {feedback && (
        <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
          {feedback.text}
        </Alert>
      )}
    </Stack>
  );
}
