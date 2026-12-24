// Pure helpers for per-gate icon/banner branding, sign-in URL slugs, custom-domain links, and login lookup.
import type { GateBranding, GateInfo, LogoMode, PortalMeReply } from '../types.ts';
import { isDottedHostname } from './shared.ts';

export const GATE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const EMAIL_LOOKUP_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_LOOKUP_RE = /^[A-Za-z0-9._-]{3,64}$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export type BrandSurface = 'compact' | 'hero';

export interface SlugValidationResult {
  valid: boolean;
  normalized: string | null;
  error: string;
}

export interface DirectSignInUrls {
  webUrl: string;
  openAppUrl: string;
}

export interface BrandAssetInput {
  surface?: BrandSurface;
  isDark?: boolean;
  logoMode?: LogoMode;
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
}

export interface ResolvedBrandAsset {
  url: string | null;
  isBanner: boolean;
}

export interface BrandDisplayState {
  safeLogoUrl: string | null;
  isBanner: boolean;
  showLogo: boolean;
  showName: boolean;
}

export interface DirectSignInContextInput {
  customDomain?: string | null;
  hubOrigin?: string | null;
  currentOrigin?: string | null;
  verifiedGateCount?: number | null;
  slug?: string | null;
}

export interface DirectSignInContext {
  verifiedDomain: string | null;
  customDomainUrls: DirectSignInUrls | null;
  hideHubSlug: boolean;
  hubBaseOrigin: string | null;
  hubSlugUrls: DirectSignInUrls | null;
}

export interface PortalBrandingState {
  siteName: string;
  logoUrl: string | null;
  logoDarkUrl: string | null;
  bannerUrl: string | null;
  bannerDarkUrl: string | null;
  logoMode: LogoMode;
}

// Normalizes a candidate gate slug to lowercase or returns null when empty/invalid.
export function normalizeGateSlug(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const candidate = raw.trim().toLowerCase();
  return GATE_SLUG_RE.test(candidate) ? candidate : null;
}

// Validates optional slug input in System Settings; empty input clears the slug.
export function validateGateSlugInput(raw: string): SlugValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, normalized: null, error: '' };
  const lowered = trimmed.toLowerCase();
  if (GATE_SLUG_RE.test(lowered)) return { valid: true, normalized: lowered, error: '' };
  return {
    valid: false,
    normalized: null,
    error:
      'Use lowercase letters, numbers, and hyphens only (1–64 characters, starting with a letter or number).',
  };
}

// Extracts a validated `?gate=<slug>` query parameter from a URL search string.
export function extractGateSlugFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get('gate');
  return normalizeGateSlug(raw);
}

// Builds the `/api/session` URL with an optional validated `?gate=<slug>` hint.
export function buildSessionUrl(search: string): string {
  const slug = extractGateSlugFromSearch(search);
  return slug ? `/api/session?gate=${encodeURIComponent(slug)}` : '/api/session';
}

// Builds copyable direct web and `/open-app` sign-in URLs for a validated gate slug.
export function buildDirectSignInUrls(
  origin: string,
  slug: string | null | undefined,
): DirectSignInUrls | null {
  const normalized = normalizeGateSlug(slug);
  const base = origin.trim().replace(/\/+$/, '');
  if (!normalized || !base) return null;
  const encoded = encodeURIComponent(normalized);
  return {
    webUrl: `${base}/?gate=${encoded}`,
    openAppUrl: `${base}/open-app?gate=${encoded}`,
  };
}

// Returns true when an identifier is ready for `/api/auth/lookup` (3+ chars, email or username, no spaces).
export function shouldLookupIdentifier(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 3 || /\s/.test(trimmed)) return false;
  if (trimmed.includes('@')) return EMAIL_LOOKUP_RE.test(trimmed);
  return USERNAME_LOOKUP_RE.test(trimmed);
}

// Normalizes an identifier before deduplicating or posting `/api/auth/lookup`.
export function normalizeLookupIdentifier(raw: string): string {
  return raw.trim().toLowerCase();
}

// Allows only same-origin paths, HTTP(S) URLs, or pre-resized raster data URLs for logo images.
export function sanitizeLogoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed;
  return null;
}

// Normalizes a verified custom domain hostname or returns null when absent/invalid.
function normalizeCustomDomainHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (!trimmed || trimmed.length > 253) return null;
  return isDottedHostname(trimmed) ? trimmed : null;
}

// Normalizes an HTTP(S) origin string without trailing slashes, returning null when invalid.
function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || !/^https?:\/\/[^/\s]+$/i.test(trimmed)) return null;
  return trimmed;
}

// Extracts lowercase hostname from an HTTP(S) origin string.
function originHostname(origin: string): string | null {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// Picks the best sanitized icon or banner URL for a target surface, logo mode, and theme, tracking whether a banner won.
export function resolveBrandAsset(options: BrandAssetInput): ResolvedBrandAsset {
  const icon = sanitizeLogoUrl(options.logoUrl);
  const iconDark = sanitizeLogoUrl(options.logoDarkUrl);
  const banner = sanitizeLogoUrl(options.bannerUrl);
  const bannerDark = sanitizeLogoUrl(options.bannerDarkUrl);
  const surface: BrandSurface = options.surface ?? 'compact';
  const isDark = Boolean(options.isDark);
  const preferBanner = surface === 'hero' || options.logoMode === 'replace_name';

  const candidates: readonly [string | null, boolean][] = preferBanner
    ? isDark
      ? [
          [bannerDark, true],
          [banner, true],
          [iconDark, false],
          [icon, false],
        ]
      : [
          [banner, true],
          [icon, false],
          [bannerDark, true],
          [iconDark, false],
        ]
    : isDark
      ? [
          [iconDark, false],
          [icon, false],
          [bannerDark, true],
          [banner, true],
        ]
      : [
          [icon, false],
          [banner, true],
          [iconDark, false],
          [bannerDark, true],
        ];

  for (const [url, isBanner] of candidates) {
    if (url) return { url, isBanner };
  }
  return { url: null, isBanner: false };
}

// Returns true when any icon or banner asset slot contains a valid safe URL.
export function hasAnyBrandAsset(
  branding:
    | Pick<GateBranding, 'logoUrl' | 'logoDarkUrl' | 'bannerUrl' | 'bannerDarkUrl'>
    | null
    | undefined,
): boolean {
  if (!branding) return false;
  return Boolean(resolveBrandAsset(branding).url);
}

// Computes whether a brand header shows an image, whether it is a banner, and whether to show the gate name text.
export function resolveBrandDisplay(options: {
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
  surface?: BrandSurface;
  isDark?: boolean;
  logoMode?: LogoMode;
  imgFailed: boolean;
}): BrandDisplayState {
  const resolved = resolveBrandAsset({
    surface: options.surface,
    isDark: options.isDark,
    logoMode: options.logoMode,
    logoUrl: options.logoUrl,
    logoDarkUrl: options.logoDarkUrl,
    bannerUrl: options.bannerUrl,
    bannerDarkUrl: options.bannerDarkUrl,
  });
  const safeLogoUrl = resolved.url;
  const showLogo = Boolean(safeLogoUrl) && !options.imgFailed;
  const showName = !showLogo || (!resolved.isBanner && options.logoMode !== 'replace_name');
  return { safeLogoUrl, isBanner: resolved.isBanner, showLogo, showName };
}

// Computes custom-domain URLs, hub-slug visibility, and hub-origin-anchored slug URLs for Branding settings.
export function resolveDirectSignInContext(options: DirectSignInContextInput): DirectSignInContext {
  const verifiedDomain = normalizeCustomDomainHost(options.customDomain);
  const customDomainUrls: DirectSignInUrls | null = verifiedDomain
    ? { webUrl: `https://${verifiedDomain}`, openAppUrl: `https://${verifiedDomain}/open-app` }
    : null;
  const hideHubSlug = Boolean(verifiedDomain) && (options.verifiedGateCount ?? 0) <= 1;

  const normalizedHub = normalizeOrigin(options.hubOrigin);
  const distinctHub =
    normalizedHub && (!verifiedDomain || originHostname(normalizedHub) !== verifiedDomain)
      ? normalizedHub
      : null;
  const hubBaseOrigin =
    distinctHub ?? (!verifiedDomain ? normalizeOrigin(options.currentOrigin) : null);
  const hubSlugUrls =
    !hideHubSlug && hubBaseOrigin ? buildDirectSignInUrls(hubBaseOrigin, options.slug) : null;

  return {
    verifiedDomain,
    customDomainUrls,
    hideHubSlug,
    hubBaseOrigin,
    hubSlugUrls,
  };
}

// Chooses active sign-in branding: lookup result overrides session hint; clearing falls back to session hint.
export function resolveEffectiveBranding(
  sessionBranding: GateBranding | null | undefined,
  lookupBranding: GateBranding | null | undefined,
  hasLookupableIdentifier: boolean,
): GateBranding | null {
  if (hasLookupableIdentifier && lookupBranding) return lookupBranding;
  return sessionBranding ?? null;
}

// Resolves Resident Portal header branding from `me` (top-level or nested `gate`) with fallback to `session.gate`.
export function resolvePortalBranding(
  me: PortalMeReply | null,
  gate: GateInfo,
): PortalBrandingState {
  const siteName = me?.gate.siteName || gate.siteName || `Gate ${gate.phoneNumber}`;
  const logoUrl = me?.logoUrl ?? me?.gate.logoUrl ?? gate.logoUrl ?? null;
  const logoDarkUrl = me?.logoDarkUrl ?? me?.gate.logoDarkUrl ?? gate.logoDarkUrl ?? null;
  const bannerUrl = me?.bannerUrl ?? me?.gate.bannerUrl ?? gate.bannerUrl ?? null;
  const bannerDarkUrl = me?.bannerDarkUrl ?? me?.gate.bannerDarkUrl ?? gate.bannerDarkUrl ?? null;
  const logoMode: LogoMode = me?.logoMode ?? me?.gate.logoMode ?? gate.logoMode ?? 'with_name';
  return { siteName, logoUrl, logoDarkUrl, bannerUrl, bannerDarkUrl, logoMode };
}
