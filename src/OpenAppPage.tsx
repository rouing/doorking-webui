/**
 * @module web/ui/OpenAppPage
 *
 * Smart app-launcher page served at `/open-app`.
 * Reads and immediately scrubs `#invite=` on mount, binds all deep links strictly to `window.location.origin`,
 * and triggers `intent://` or `doorking://` only on explicit user button clicks.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Box, Button, Chip, Container, Divider, Paper, Stack, Typography } from '@mui/material';
import AddBoxOutlinedIcon from '@mui/icons-material/AddBoxOutlined';
import DesktopWindowsOutlinedIcon from '@mui/icons-material/DesktopWindowsOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import FenceOutlinedIcon from '@mui/icons-material/FenceOutlined';
import IosShareOutlinedIcon from '@mui/icons-material/IosShareOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PhoneAndroidOutlinedIcon from '@mui/icons-material/PhoneAndroidOutlined';
import ShopOutlinedIcon from '@mui/icons-material/ShopOutlined';
import type { AppDownloadLinks, GateBranding, SessionReply } from './types.ts';
import { api, lsSet } from './api.ts';
import { GateBrandHeader } from './components/GateBrandHeader.tsx';
import { buildSessionUrl, hasAnyBrandAsset } from './lib/branding.ts';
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
} from './openAppLinks.ts';

let consumedOpenAppParams: OpenAppParams | null = null;

// Consumes `#invite=` and `?gate=` once per page load so React StrictMode remounts retain scrubbed tokens.
function readOpenAppParamsOnce(): OpenAppParams {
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
  icon: ReactNode;
  color?: 'primary' | 'inherit';
  size?: 'small' | 'medium';
}

function DownloadLinkButton({ href, origin, label, icon, color = 'primary', size = 'medium' }: DownloadLinkButtonProps) {
  const external = isExternalUrl(href, origin);
  return (
    <Button
      component="a"
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : 'noopener'}
      variant="outlined"
      color={color}
      size={size}
      fullWidth
      startIcon={icon}
    >
      {label}
    </Button>
  );
}

function IosInstallCard() {
  return (
    <Box
      sx={{
        p: 2,
        borderRadius: '14px',
        bgcolor: 'var(--md-surface-container)',
      }}
    >
      <Stack spacing={1.25}>
        <Typography variant="subtitle2">Add DoorKing to your Home Screen</Typography>
        <Typography variant="body2" color="text.secondary">
          Install the web app in Safari for quick one-tap access on iPhone or iPad:
        </Typography>
        <Stack spacing={1}>
          <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
            <Box
              sx={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                bgcolor: 'var(--md-primary-container)',
                color: 'var(--md-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '0.75rem',
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              1
            </Box>
            <IosShareOutlinedIcon fontSize="small" color="primary" />
            <Typography variant="body2">
              Tap <strong>Share</strong> in Safari&apos;s toolbar.
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
            <Box
              sx={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                bgcolor: 'var(--md-primary-container)',
                color: 'var(--md-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '0.75rem',
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              2
            </Box>
            <AddBoxOutlinedIcon fontSize="small" color="primary" />
            <Typography variant="body2">
              Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
            </Typography>
          </Stack>
        </Stack>
      </Stack>
    </Box>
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
        <Stack spacing={1.25}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
            Get the Android app
          </Typography>
          {downloads.androidPlay && (
            <DownloadLinkButton
              href={downloads.androidPlay}
              origin={origin}
              label="Get on Google Play"
              icon={<ShopOutlinedIcon />}
            />
          )}
          {downloads.androidDownload && (
            <DownloadLinkButton
              href={downloads.androidDownload}
              origin={origin}
              label="Download Android APK"
              icon={<DownloadOutlinedIcon />}
              color={downloads.androidPlay ? 'inherit' : 'primary'}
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
        <Stack spacing={1.25}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
            Get the Windows app
          </Typography>
          {downloads.windowsStore && (
            <DownloadLinkButton
              href={downloads.windowsStore}
              origin={origin}
              label="Get on Microsoft Store"
              icon={<DesktopWindowsOutlinedIcon />}
            />
          )}
          {downloads.windowsDownload && (
            <DownloadLinkButton
              href={downloads.windowsDownload}
              origin={origin}
              label="Download for Windows"
              icon={<DownloadOutlinedIcon />}
              color={downloads.windowsStore ? 'inherit' : 'primary'}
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
      <Stack spacing={1.25}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
          Download the app
        </Typography>
        <Stack spacing={1}>
          {downloads.androidPlay && (
            <DownloadLinkButton
              href={downloads.androidPlay}
              origin={origin}
              label="Get on Google Play"
              icon={<PhoneAndroidOutlinedIcon />}
              size="small"
              color="inherit"
            />
          )}
          {downloads.androidDownload && (
            <DownloadLinkButton
              href={downloads.androidDownload}
              origin={origin}
              label="Download Android APK"
              icon={<DownloadOutlinedIcon />}
              size="small"
              color="inherit"
            />
          )}
          {downloads.windowsStore && (
            <DownloadLinkButton
              href={downloads.windowsStore}
              origin={origin}
              label="Get on Microsoft Store"
              icon={<DesktopWindowsOutlinedIcon />}
              size="small"
              color="inherit"
            />
          )}
          {downloads.windowsDownload && (
            <DownloadLinkButton
              href={downloads.windowsDownload}
              origin={origin}
              label="Download for Windows"
              icon={<DownloadOutlinedIcon />}
              size="small"
              color="inherit"
            />
          )}
        </Stack>
      </Stack>
    </>
  );
}

interface OpenAppPageProps {
  onDarkChange?: (dark: boolean) => void;
}

// Smart app-launcher card for opening DoorKing native apps or continuing in the browser.
export function OpenAppPage({ onDarkChange }: OpenAppPageProps) {
  const [params, setParams] = useState<OpenAppParams>(
    () => consumedOpenAppParams ?? parseOpenAppParams(window.location.hash, window.location.search),
  );
  const [apps, setApps] = useState<AppDownloadLinks>(DEFAULT_APP_DOWNLOAD_LINKS);
  const [branding, setBranding] = useState<GateBranding | null>(null);
  const [launchAttempted, setLaunchAttempted] = useState(false);

  useEffect(() => {
    setParams(readOpenAppParamsOnce());
  }, []);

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
    return () => { active = false; };
  }, [onDarkChange, params.gateSlug]);

  const origin = window.location.origin;
  const host = window.location.host;
  const platform = detectClientPlatform(navigator.userAgent || '', navigator.maxTouchPoints || 0);
  const webContinuePath = buildWebContinuePath(params.inviteToken, params.gateSlug);
  const androidFallbackUrl = resolveAndroidFallbackUrl(origin, apps, params.inviteToken);
  const openAppHref = platform === 'android'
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
    <Box
      sx={{
        width: 48,
        height: 48,
        borderRadius: '14px',
        bgcolor: 'var(--md-primary-container)',
        color: 'var(--md-on-primary-container)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <FenceOutlinedIcon fontSize="medium" />
    </Box>
  );

  return (
    <Container
      maxWidth="xs"
      sx={{
        px: { xs: 2, sm: 3 },
        pt: 'calc(env(safe-area-inset-top) + 32px)',
        pb: 'calc(env(safe-area-inset-bottom) + 32px)',
      }}
    >
      <Paper
        elevation={0}
        sx={{
          p: { xs: 2.5, sm: 3.5 },
          border: 'none',
          borderRadius: '16px',
          bgcolor: 'var(--md-surface-high)',
        }}
      >
        <Stack spacing={2.5}>
          <Stack spacing={1.25} sx={{ alignItems: 'flex-start' }}>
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
                  titleVariant="h5"
                  titleComponent="h1"
                  fallback={defaultIconBadge}
                  sx={{ width: '100%' }}
                />
                <Typography variant="subtitle2" color="text.secondary">
                  Open DoorKing Gate Manager
                </Typography>
              </>
            ) : (
              <>
                {defaultIconBadge}
                <Typography variant="h5" component="h1">
                  Open DoorKing Gate Manager
                </Typography>
              </>
            )}
            <Stack spacing={0.75} sx={{ alignItems: 'flex-start' }}>
              <Chip label={host} size="small" color="primary" />
              <Typography variant="body2" color="text.secondary">
                {contextSubtitle}
              </Typography>
            </Stack>
          </Stack>

          <Stack spacing={1.25}>
            {platform !== 'ios' && (
              <Button
                component="a"
                href={openAppHref}
                variant="contained"
                size="large"
                fullWidth
                startIcon={<OpenInNewIcon />}
                onClick={() => setLaunchAttempted(true)}
              >
                Open in DoorKing App
              </Button>
            )}
            {launchAttempted && platform !== 'android' && (
              <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
                If the app didn&apos;t open, install it below or continue in your browser.
              </Typography>
            )}
            <Button
              component="a"
              href={webContinuePath}
              variant={platform === 'ios' ? 'contained' : 'outlined'}
              size="large"
              fullWidth
              startIcon={<LanguageOutlinedIcon />}
            >
              Continue in Web Browser
            </Button>
          </Stack>

          <InstallSection platform={platform} origin={origin} downloads={downloads} />
        </Stack>
      </Paper>
    </Container>
  );
}
