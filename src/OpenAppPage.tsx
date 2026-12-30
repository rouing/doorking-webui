/**
 * @module web/ui/OpenAppPage
 *
 * Smart app-launcher page served at `/open-app`.
 * Reads and immediately scrubs `#invite=` on mount, binds all deep links strictly to `window.location.origin`,
 * and triggers `intent://` or `doorking://` only on explicit user button clicks.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { Button, Divider } from 'material/react';
import type { AppDownloadLinks, GateBranding, SessionReply } from './types.ts';
import { api, lsSet } from './api.ts';
import { GateBrandHeader } from './components/GateBrandHeader.tsx';
import { buildSessionUrl, hasAnyBrandAsset } from './lib/branding.ts';
import {
  Container,
  ICON_SVG,
  Icon,
  Inline,
  Stack,
  StatusChip,
  Surface,
  Typography,
  type IconName,
} from './ui/index.ts';
import {
  buildAndroidIntentUri,
  buildDoorkingDeepLink,
  buildWebContinuePath,
  consumeOpenAppParams,
  DEFAULT_APP_DOWNLOAD_LINKS,
  detectClientPlatform,
  parseOpenAppParams,
  resolveAndroidFallbackUrl,
  resolveAppUrl,
  type ClientPlatform,
  type OpenAppParams,
} from './open-app-links.ts';

let consumedOpenAppParams: OpenAppParams | null = null;

// Consumes `#invite=` and `?gate=` once per page load so React StrictMode remounts retain scrubbed tokens.
export function readOpenAppParamsOnce(): OpenAppParams {
  if (consumedOpenAppParams) return consumedOpenAppParams;
  consumedOpenAppParams = consumeOpenAppParams({
    location: window.location,
    history: window.history,
  });
  return consumedOpenAppParams;
}

// Returns true when `url` points to a different origin than the current server.
function isExternalUrl(url: string, origin: string): boolean {
  const base = origin.replace(/\/+$/, '');
  return Boolean(url) && !url.startsWith(`${base}/`) && url !== base;
}

const STEP_BADGE_STYLE: CSSProperties = {
  width: 24,
  height: 24,
  borderRadius: '50%',
  backgroundColor: 'var(--mtrl-sys-color-primary-container)',
  color: 'var(--mtrl-sys-color-on-primary-container)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: '0.75rem',
  fontWeight: 700,
  flexShrink: 0,
};

const SECTION_LABEL_STYLE: CSSProperties = {
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
};

interface ResolvedDownloads {
  androidPlay: string;
  androidDownload: string;
  windowsStore: string;
  windowsDownload: string;
}

interface DownloadLinkButtonProps {
  href: string;
  origin: string;
  label: string;
  icon: IconName;
  emphasis?: 'primary' | 'secondary';
}

function DownloadLinkButton({
  href,
  origin,
  label,
  icon,
  emphasis = 'primary',
}: DownloadLinkButtonProps) {
  const external = isExternalUrl(href, origin);
  const variantClass = emphasis === 'primary' ? 'dk-link-btn-filled' : 'dk-link-btn-tonal';
  return (
    <a
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      className={`dk-link-btn ${variantClass} dk-link-btn-full`}
    >
      <Icon name={icon} size={18} />
      <span>{label}</span>
    </a>
  );
}

function IosInstallCard() {
  return (
    <Surface level={2} radius="md" pad={16}>
      <Stack gap={10}>
        <Typography variant="titleSmall" as="h2">
          Add DoorKing to your Home Screen
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Install the web app in Safari for quick one-tap access on iPhone or iPad:
        </Typography>
        <Stack gap={8}>
          <Inline gap={10}>
            <span style={STEP_BADGE_STYLE}>1</span>
            <Icon
              name="iosShareOutlined"
              size={20}
              style={{ color: 'var(--mtrl-sys-color-primary)' }}
            />
            <Typography variant="bodyMedium">
              Tap <strong>Share</strong> in Safari&apos;s toolbar.
            </Typography>
          </Inline>
          <Inline gap={10}>
            <span style={STEP_BADGE_STYLE}>2</span>
            <Icon
              name="addBoxOutlined"
              size={20}
              style={{ color: 'var(--mtrl-sys-color-primary)' }}
            />
            <Typography variant="bodyMedium">
              Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
            </Typography>
          </Inline>
        </Stack>
      </Stack>
    </Surface>
  );
}

interface InstallSectionProps {
  platform: ClientPlatform;
  origin: string;
  downloads: ResolvedDownloads;
}

function InstallSection({ platform, origin, downloads }: InstallSectionProps) {
  if (platform === 'ios') {
    return (
      <>
        <Divider />
        <IosInstallCard />
      </>
    );
  }

  if (platform === 'android') {
    if (!downloads.androidPlay && !downloads.androidDownload) return null;
    return (
      <>
        <Divider />
        <Stack gap={10}>
          <Typography variant="labelMedium" tone="muted" style={SECTION_LABEL_STYLE}>
            Get the Android app
          </Typography>
          {downloads.androidPlay && (
            <DownloadLinkButton
              href={downloads.androidPlay}
              origin={origin}
              label="Get on Google Play"
              icon="shopOutlined"
            />
          )}
          {downloads.androidDownload && (
            <DownloadLinkButton
              href={downloads.androidDownload}
              origin={origin}
              label="Download Android APK"
              icon="downloadOutlined"
              emphasis={downloads.androidPlay ? 'secondary' : 'primary'}
            />
          )}
        </Stack>
      </>
    );
  }

  if (platform === 'windows') {
    if (!downloads.windowsStore && !downloads.windowsDownload) return null;
    return (
      <>
        <Divider />
        <Stack gap={10}>
          <Typography variant="labelMedium" tone="muted" style={SECTION_LABEL_STYLE}>
            Get the Windows app
          </Typography>
          {downloads.windowsStore && (
            <DownloadLinkButton
              href={downloads.windowsStore}
              origin={origin}
              label="Get on Microsoft Store"
              icon="desktopWindowsOutlined"
            />
          )}
          {downloads.windowsDownload && (
            <DownloadLinkButton
              href={downloads.windowsDownload}
              origin={origin}
              label="Download for Windows"
              icon="downloadOutlined"
              emphasis={downloads.windowsStore ? 'secondary' : 'primary'}
            />
          )}
        </Stack>
      </>
    );
  }

  const hasAndroid = Boolean(downloads.androidPlay || downloads.androidDownload);
  const hasWindows = Boolean(downloads.windowsStore || downloads.windowsDownload);
  if (!hasAndroid && !hasWindows) return null;

  return (
    <>
      <Divider />
      <Stack gap={10}>
        <Typography variant="labelMedium" tone="muted" style={SECTION_LABEL_STYLE}>
          Download the app
        </Typography>
        <Stack gap={8}>
          {downloads.androidPlay && (
            <DownloadLinkButton
              href={downloads.androidPlay}
              origin={origin}
              label="Get on Google Play"
              icon="phoneAndroidOutlined"
              emphasis="secondary"
            />
          )}
          {downloads.androidDownload && (
            <DownloadLinkButton
              href={downloads.androidDownload}
              origin={origin}
              label="Download Android APK"
              icon="downloadOutlined"
              emphasis="secondary"
            />
          )}
          {downloads.windowsStore && (
            <DownloadLinkButton
              href={downloads.windowsStore}
              origin={origin}
              label="Get on Microsoft Store"
              icon="desktopWindowsOutlined"
              emphasis="secondary"
            />
          )}
          {downloads.windowsDownload && (
            <DownloadLinkButton
              href={downloads.windowsDownload}
              origin={origin}
              label="Download for Windows"
              icon="downloadOutlined"
              emphasis="secondary"
            />
          )}
        </Stack>
      </Stack>
    </>
  );
}

interface OpenAppPageProps {
  initialParams?: OpenAppParams;
  onDarkChange?: (dark: boolean) => void;
}

// Smart app-launcher card for opening DoorKing native apps or continuing in the browser.
export function OpenAppPage({ initialParams, onDarkChange }: OpenAppPageProps) {
  const [params, setParams] = useState<OpenAppParams>(
    () =>
      initialParams ??
      consumedOpenAppParams ??
      parseOpenAppParams(window.location.hash, window.location.search),
  );
  const [apps, setApps] = useState<AppDownloadLinks>(DEFAULT_APP_DOWNLOAD_LINKS);
  const [branding, setBranding] = useState<GateBranding | null>(null);
  const [launchAttempted, setLaunchAttempted] = useState(false);

  useEffect(() => {
    if (!initialParams) setParams(readOpenAppParamsOnce());
  }, [initialParams]);

  useEffect(() => {
    let active = true;
    const sessionUrl = params.gateSlug
      ? `/api/session?gate=${encodeURIComponent(params.gateSlug)}`
      : buildSessionUrl(window.location.search);
    api<SessionReply>('GET', sessionUrl)
      .then((reply) => {
        if (!active) return;
        if (reply.apps) setApps(reply.apps);
        setBranding(reply.branding ?? null);
        if (reply.loggedIn) {
          lsSet('dk-theme', reply.dark);
          onDarkChange?.(reply.dark);
        }
      })
      .catch(() => {
        // Fall back to default `/download` links when offline or unreachable.
      });
    return () => {
      active = false;
    };
  }, [onDarkChange, params.gateSlug]);

  const origin = window.location.origin;
  const host = window.location.host;
  const platform = detectClientPlatform(navigator.userAgent || '', navigator.maxTouchPoints || 0);
  const webContinuePath = buildWebContinuePath(params.inviteToken, params.gateSlug);
  const androidFallbackUrl = resolveAndroidFallbackUrl(
    origin,
    apps,
    params.inviteToken,
    params.gateSlug,
  );
  const openAppHref =
    platform === 'android'
      ? buildAndroidIntentUri(origin, params, androidFallbackUrl)
      : buildDoorkingDeepLink(origin, params);

  const downloads: ResolvedDownloads = {
    androidPlay: resolveAppUrl(origin, apps.androidPlayUrl),
    androidDownload: resolveAppUrl(origin, apps.androidDownloadUrl),
    windowsStore: resolveAppUrl(origin, apps.windowsStoreUrl),
    windowsDownload: resolveAppUrl(origin, apps.windowsDownloadUrl),
  };

  const contextSubtitle = params.inviteToken
    ? 'Complete your account setup in the app'
    : 'Connect your DoorKing app to this server';

  const defaultIconBadge = (
    <div
      style={{
        width: 48,
        height: 48,
        borderRadius: 14,
        backgroundColor: 'var(--mtrl-sys-color-primary-container)',
        color: 'var(--mtrl-sys-color-on-primary-container)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <Icon name="fenceOutlined" size={24} />
    </div>
  );

  return (
    <Container
      maxWidth="xs"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top) + 32px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom) + 32px)',
        paddingLeft: 'calc(env(safe-area-inset-left) + 16px)',
        paddingRight: 'calc(env(safe-area-inset-right) + 16px)',
      }}
    >
      <Surface level={1} pad={24}>
        <Stack gap={20}>
          <Stack gap={10} align="flex-start">
            {branding && hasAnyBrandAsset(branding) ? (
              <>
                <GateBrandHeader
                  siteName={branding.siteName}
                  logoUrl={branding.logoUrl}
                  logoDarkUrl={branding.logoDarkUrl}
                  bannerUrl={branding.bannerUrl}
                  bannerDarkUrl={branding.bannerDarkUrl}
                  logoMode={branding.logoMode}
                  surface="hero"
                  maxHeight={48}
                  maxWidth={220}
                  titleVariant="headlineSmall"
                  titleAs="h1"
                  fallback={defaultIconBadge}
                  style={{ width: '100%' }}
                />
                <Typography variant="titleSmall" tone="muted">
                  Open DoorKing Gate Manager
                </Typography>
              </>
            ) : (
              <>
                {defaultIconBadge}
                <Typography variant="headlineSmall" as="h1">
                  Open DoorKing Gate Manager
                </Typography>
              </>
            )}
            <Stack gap={6} align="flex-start">
              <StatusChip label={host} size="sm" tone="primary" />
              <Typography variant="bodyMedium" tone="muted">
                {contextSubtitle}
              </Typography>
            </Stack>
          </Stack>

          <Stack gap={10}>
            {platform !== 'ios' && (
              <Button
                type="button"
                variant="filled"
                size="m"
                icon={ICON_SVG.openInNew}
                className="dk-btn-full"
                onClick={() => {
                  setLaunchAttempted(true);
                  window.location.assign(openAppHref);
                }}
              >
                Open in DoorKing App
              </Button>
            )}
            {launchAttempted && platform !== 'android' && (
              <Typography variant="bodySmall" tone="muted" style={{ textAlign: 'center' }}>
                If the app didn&apos;t open, install it below or continue in your browser.
              </Typography>
            )}
            <Button
              type="button"
              variant={platform === 'ios' ? 'filled' : 'tonal'}
              size="m"
              icon={ICON_SVG.languageOutlined}
              className="dk-btn-full"
              onClick={() => window.location.assign(webContinuePath)}
            >
              Continue in Web Browser
            </Button>
          </Stack>

          <InstallSection platform={platform} origin={origin} downloads={downloads} />
        </Stack>
      </Surface>
    </Container>
  );
}
