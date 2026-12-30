/**
 * @module web/ui/open-app-links
 *
 * Pure helpers for the `/open-app` smart app-launcher page.
 * Security invariant: never read or trust any `?server=` parameter; callers always pass `window.location.origin`.
 */
import type { AppDownloadLinks } from './types.ts';

export interface OpenAppParams {
  inviteToken: string | null;
  gateSlug: string | null;
}

export type ClientPlatform = 'android' | 'windows' | 'ios' | 'other';

export interface OpenAppConsumeEnv {
  location: Pick<Location, 'hash' | 'pathname' | 'search'>;
  history: Pick<History, 'replaceState'>;
}

export const DEFAULT_APP_DOWNLOAD_LINKS: AppDownloadLinks = {
  androidPlayUrl: '',
  androidDownloadUrl: '/download',
  windowsStoreUrl: '',
  windowsDownloadUrl: '',
};

const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const GATE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const ANDROID_PACKAGE = 'com.doorking.gate';

// Returns true when the browser path targets the smart app-launcher page.
export function isOpenAppPath(pathname: string): boolean {
  return pathname === '/open-app' || pathname === '/open-app/';
}

/**
 * Runs launcher param capture on `/open-app` or main-app hash capture elsewhere so one-time
 * `#invite=` fragments are scrubbed before the main-app reader can consume them.
 */
export function resolveBootstrapPath<TOpenApp>(
  pathname: string,
  readOpenApp: () => TOpenApp,
  readInvite: () => void,
): TOpenApp | undefined {
  if (isOpenAppPath(pathname)) {
    return readOpenApp();
  }
  readInvite();
  return undefined;
}

// Extracts and validates `#invite=<token>` from a URL hash without decoding control characters.
function extractHashInviteToken(hash: string): string | null {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!body) return null;
  for (const part of body.split('&')) {
    if (!part.startsWith('invite=')) continue;
    const candidate = part.slice('invite='.length);
    return INVITE_TOKEN_RE.test(candidate) ? candidate : null;
  }
  return null;
}

// Extracts and lowercases `?gate=<slug>` when it matches the safe slug allowlist.
function extractGateSlug(search: string): string | null {
  const raw = new URLSearchParams(search).get('gate');
  if (!raw || !GATE_SLUG_RE.test(raw)) return null;
  return raw.toLowerCase();
}

// Parses `#invite=` and `?gate=` with strict validation; intentionally ignores any `server` parameter.
export function parseOpenAppParams(hash: string, search: string): OpenAppParams {
  return {
    inviteToken: extractHashInviteToken(hash),
    gateSlug: extractGateSlug(search),
  };
}

// Reads launcher params and immediately scrubs any `#invite=` fragment from browser history.
export function consumeOpenAppParams(env: OpenAppConsumeEnv): OpenAppParams {
  const params = parseOpenAppParams(env.location.hash, env.location.search);
  const hasInviteHash = params.inviteToken !== null || /(?:^#|&)invite=/i.test(env.location.hash);
  if (hasInviteHash) {
    env.history.replaceState(null, '', env.location.pathname + env.location.search);
  }
  return params;
}

// Builds the shared custom-scheme host and query string from the trusted page origin.
function buildDeepLinkTarget(
  origin: string,
  params: OpenAppParams,
): { host: 'invite' | 'configure'; query: string } {
  if (params.inviteToken) {
    return {
      host: 'invite',
      query: `server=${encodeURIComponent(origin)}&token=${encodeURIComponent(params.inviteToken)}`,
    };
  }
  const gatePart = params.gateSlug ? `&gate=${encodeURIComponent(params.gateSlug)}` : '';
  return {
    host: 'configure',
    query: `server=${encodeURIComponent(origin)}${gatePart}`,
  };
}

// Builds a `doorking://` deep link bound strictly to `origin`.
export function buildDoorkingDeepLink(origin: string, params: OpenAppParams): string {
  const { host, query } = buildDeepLinkTarget(origin, params);
  return `doorking://${host}?${query}`;
}

// Builds an Android Chrome `intent://` URI targeting `com.doorking.gate` with a browser fallback URL.
export function buildAndroidIntentUri(
  origin: string,
  params: OpenAppParams,
  fallbackUrl: string,
): string {
  const { host, query } = buildDeepLinkTarget(origin, params);
  return `intent://${host}?${query}#Intent;scheme=doorking;package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;
}

// Classifies the visitor's platform from User-Agent (plus optional touch-point hint for iPadOS desktop UA).
export function detectClientPlatform(userAgent: string, maxTouchPoints = 0): ClientPlatform {
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios';
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
  if (/windows/i.test(userAgent)) return 'windows';
  return 'other';
}

// Resolves a relative or absolute HTTP(S) app download/store URL and rejects unsafe schemes.
export function resolveAppUrl(origin: string, rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return `${origin.replace(/\/+$/, '')}${trimmed}`;
  }
  return '';
}

// Builds the same-origin path used when the user chooses to continue in the web browser.
export function buildWebContinuePath(
  inviteToken: string | null,
  gateSlug: string | null = null,
): string {
  const gateQuery = gateSlug ? `?gate=${encodeURIComponent(gateSlug)}` : '';
  return inviteToken ? `/${gateQuery}#invite=${encodeURIComponent(inviteToken)}` : `/${gateQuery}`;
}

// Selects the Android intent browser fallback URL: Play Store -> direct APK -> web app.
export function resolveAndroidFallbackUrl(
  origin: string,
  apps: AppDownloadLinks,
  inviteToken: string | null,
  gateSlug: string | null,
): string {
  const playUrl = resolveAppUrl(origin, apps.androidPlayUrl);
  if (playUrl) return playUrl;
  const apkUrl = resolveAppUrl(origin, apps.androidDownloadUrl);
  if (apkUrl) return apkUrl;
  return `${origin.replace(/\/+$/, '')}${buildWebContinuePath(inviteToken, gateSlug)}`;
}
