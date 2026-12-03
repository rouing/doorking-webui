// Pure helpers for per-gate logo branding, sign-in URL slugs, and dynamic login lookup.
import type { GateBranding, GateInfo, LogoMode, PortalMeReply } from '../types.ts';

export const GATE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const EMAIL_LOOKUP_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_LOOKUP_RE = /^[A-Za-z0-9._-]{3,64}$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export interface SlugValidationResult {
  valid: boolean;
  normalized: string | null;
  error: string;
}

export interface DirectSignInUrls {
  webUrl: string;
  openAppUrl: string;
}

export interface BrandDisplayState {
  safeLogoUrl: string | null;
  showLogo: boolean;
  showName: boolean;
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
    error: 'Use lowercase letters, numbers, and hyphens only (1–64 characters, starting with a letter or number).',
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
export function buildDirectSignInUrls(origin: string, slug: string | null | undefined): DirectSignInUrls | null {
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

// Computes whether a brand header shows the logo image, the gate name text, or both.
export function resolveBrandDisplay(options: {
  logoUrl?: string | null;
  logoMode?: LogoMode;
  imgFailed: boolean;
}): BrandDisplayState {
  const safeLogoUrl = sanitizeLogoUrl(options.logoUrl);
  const showLogo = Boolean(safeLogoUrl) && !options.imgFailed;
  const showName = !showLogo || options.logoMode !== 'replace_name';
  return { safeLogoUrl, showLogo, showName };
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
): { siteName: string; logoUrl: string | null; logoMode: LogoMode } {
  const siteName = me?.gate.siteName || gate.siteName || `Gate ${gate.phoneNumber}`;
  const logoUrl = me?.logoUrl ?? me?.gate.logoUrl ?? gate.logoUrl ?? null;
  const logoMode: LogoMode = me?.logoMode ?? me?.gate.logoMode ?? gate.logoMode ?? 'with_name';
  return { siteName, logoUrl, logoMode };
}
