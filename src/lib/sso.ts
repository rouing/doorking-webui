/**
 * @module web/ui/lib/sso
 *
 * Pure helpers for per-gate OAuth/OIDC SSO: login provider merging & NinjaRMM email-first state,
 * IdP quick presets, domain/ACR/role-map parsing and validation, and per-user SSO patch computation.
 */
import type {
  GateRole,
  GateSsoProvider,
  GateSsoRoleMap,
  GateUser,
  SsoMappedRole,
  SsoMode,
  SsoProviderSummary,
} from '../types.ts';
import { isDottedHostname } from './shared.ts';

export type SsoPresetKey = 'google' | 'entra' | 'okta' | 'custom';

export interface SsoPreset {
  key: SsoPresetKey;
  label: string;
  defaultName: string;
  issuer: string;
  helper: string;
  warning?: string;
}

export const SSO_PRESETS: readonly SsoPreset[] = [
  {
    key: 'google',
    label: 'Google Workspace',
    defaultName: 'Google Workspace',
    issuer: 'https://accounts.google.com',
    helper:
      'Create an OAuth 2.0 Web application client in Google Cloud Console and add the Redirect URI shown after saving.',
  },
  {
    key: 'entra',
    label: 'Microsoft Entra ID',
    defaultName: 'Microsoft Entra ID',
    issuer: 'https://login.microsoftonline.com/<tenant-id>/v2.0',
    helper:
      'Replace <tenant-id> with your Directory (tenant) ID from Microsoft Entra admin center.',
    warning:
      'Use your specific tenant ID in the issuer URL — do not use /common, /organizations, or /consumers.',
  },
  {
    key: 'okta',
    label: 'Okta',
    defaultName: 'Okta',
    issuer: 'https://<your-domain>.okta.com/oauth2/default',
    helper:
      'Replace <your-domain> with your Okta subdomain or custom authorization server issuer URL.',
  },
  {
    key: 'custom',
    label: 'Custom OIDC',
    defaultName: '',
    issuer: '',
    helper:
      'Enter any HTTPS OpenID Connect Discovery issuer URL (without /.well-known/openid-configuration).',
  },
];

const PRESET_DEFAULT_NAMES = new Set(SSO_PRESETS.map((p) => p.defaultName).filter(Boolean));
const ENTRA_GENERIC_TENANT_RE = /^\/(common|organizations|consumers)(\/|$)/i;
const PLACEHOLDER_RE = /<[^>]+>/;

export const MAX_SSO_AGE_HOURS = 720;

export interface LoginSsoState {
  /** Merged deduplicated list of visible (`showOnLogin`) + dynamically discovered providers. */
  providers: SsoProviderSummary[];
  /** Providers promoted to primary contained buttons when `hidePassword` is true. */
  primaryProviders: SsoProviderSummary[];
  /** Providers rendered as secondary outlined buttons. */
  secondaryProviders: SsoProviderSummary[];
  /** True when the looked-up account requires SSO and at least 1 discovered provider is available. */
  hidePassword: boolean;
}

/**
 * Merges session-level (`showOnLogin`) SSO providers with dynamically discovered
 * `/api/auth/lookup` providers, deduplicating by `id` while preserving order.
 */
export function mergeSsoProviders(
  sessionProviders: readonly SsoProviderSummary[],
  lookupProviders: readonly SsoProviderSummary[],
): SsoProviderSummary[] {
  const seen = new Set<string>();
  const merged: SsoProviderSummary[] = [];
  for (const list of [sessionProviders, lookupProviders]) {
    for (const provider of list) {
      if (!provider?.id || seen.has(provider.id)) continue;
      seen.add(provider.id);
      merged.push(provider);
    }
  }
  return merged;
}

/**
 * Resolves the Login screen's SSO presentation state from `session.sso` and
 * `/api/auth/lookup` discovery results.
 */
export function resolveLoginSsoState(
  sessionProviders: readonly SsoProviderSummary[],
  lookupProviders: readonly SsoProviderSummary[],
  lookupSsoRequired: boolean,
): LoginSsoState {
  const dedupedLookup = mergeSsoProviders([], lookupProviders);
  const providers = mergeSsoProviders(sessionProviders, dedupedLookup);
  const hidePassword = Boolean(lookupSsoRequired && dedupedLookup.length > 0);
  if (!hidePassword) {
    return {
      providers,
      primaryProviders: [],
      secondaryProviders: providers,
      hidePassword: false,
    };
  }
  const primaryIds = new Set(dedupedLookup.map((p) => p.id));
  return {
    providers,
    primaryProviders: dedupedLookup,
    secondaryProviders: providers.filter((p) => !primaryIds.has(p.id)),
    hidePassword: true,
  };
}

/**
 * Returns the ordered, deduplicated list of OAuth callback URIs to register for a gate SSO provider.
 * Always includes `redirectUri` first when present, followed by any additional entries in `redirectUris`.
 */
export function resolveProviderRedirectUris(
  provider: Pick<GateSsoProvider, 'redirectUri' | 'redirectUris'>,
): string[] {
  const candidates =
    provider.redirectUris && provider.redirectUris.length > 0
      ? [provider.redirectUri, ...provider.redirectUris]
      : [provider.redirectUri];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of candidates) {
    const uri = raw?.trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    result.push(uri);
  }
  return result;
}

/** Extracts hostname (and non-default port if present) from an issuer URL for compact display. */
export function extractIssuerHost(issuer: string): string {
  try {
    const parsed = new URL(issuer.trim());
    return parsed.host || issuer;
  } catch {
    return issuer;
  }
}

/** Validates an OIDC issuer URL, rejecting non-HTTPS, placeholders, and multi-tenant Entra endpoints. */
export function validateIssuerUrl(issuer: string): string | null {
  const trimmed = issuer.trim();
  if (!trimmed) return 'Issuer URL is required.';
  if (PLACEHOLDER_RE.test(trimmed)) {
    return 'Replace the <placeholder> segment in the issuer URL with your real tenant or domain.';
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid HTTPS issuer URL.';
  }
  if (parsed.protocol !== 'https:') {
    return 'Issuer URL must use https://.';
  }
  if (
    parsed.hostname.toLowerCase() === 'login.microsoftonline.com' &&
    ENTRA_GENERIC_TENANT_RE.test(parsed.pathname)
  ) {
    return 'Use your Entra tenant ID (https://login.microsoftonline.com/<tenant-id>/v2.0), not /common, /organizations, or /consumers.';
  }
  return null;
}

export interface ParsedDomains {
  domains: string[];
  invalid: string[];
}

/** Parses comma/whitespace-separated email domains into lowercase deduplicated lists of valid and invalid entries. */
export function parseDomainList(raw: string): ParsedDomains {
  const tokens = raw
    .split(/[,\s;]+/)
    .map((part) => part.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);
  const seen = new Set<string>();
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    if (isDottedHostname(token)) {
      domains.push(token);
    } else {
      invalid.push(token);
    }
  }
  return { domains, invalid };
}

/** Parses comma- or newline-separated strong ACR values into a trimmed deduplicated array. */
export function parseStrongAcrs(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export interface RoleMapRow {
  id: string;
  group: string;
  role: SsoMappedRole;
}

export function roleMapToRows(roleMap?: GateSsoRoleMap | null): {
  claim: string;
  rows: RoleMapRow[];
} {
  const claim = roleMap?.claim?.trim() || 'groups';
  const entries = Object.entries(roleMap?.map ?? {});
  const rows: RoleMapRow[] = entries.map(([group, role], index) => ({
    id: `row-${index}`,
    group,
    role,
  }));
  return { claim, rows };
}

export function rowsToRoleMap(
  claim: string,
  rows: readonly Pick<RoleMapRow, 'group' | 'role'>[],
): GateSsoRoleMap {
  const map: Record<string, SsoMappedRole> = {};
  for (const row of rows) {
    const key = row.group.trim();
    if (!key) continue;
    map[key] = row.role;
  }
  const trimmedClaim = claim.trim();
  return trimmedClaim ? { claim: trimmedClaim, map } : { map };
}

export interface GateSsoProviderDraft {
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  allowedDomainsText: string;
  roleMapClaim: string;
  roleMapRows: RoleMapRow[];
  strongAcrsText: string;
  maxAgeHoursText: string;
  enabled: boolean;
  passwords: boolean;
  autoCreate: boolean;
  defaultForNew: boolean;
  showOnLogin: boolean;
  nativeGoogle: boolean;
}

export interface GateSsoProviderPayload {
  name: string;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  allowedDomains: string[];
  autoCreate: boolean;
  roleMap: GateSsoRoleMap;
  strongAcrs: string[];
  maxAgeHours: number;
  passwords: boolean;
  defaultForNew: boolean;
  showOnLogin: boolean;
  nativeGoogle: boolean;
  enabled: boolean;
}

export function createEmptyProviderDraft(): GateSsoProviderDraft {
  return {
    name: '',
    issuer: '',
    clientId: '',
    clientSecret: '',
    allowedDomainsText: '',
    roleMapClaim: 'groups',
    roleMapRows: [],
    strongAcrsText: '',
    maxAgeHoursText: '0',
    enabled: true,
    passwords: true,
    autoCreate: false,
    defaultForNew: false,
    showOnLogin: false,
    nativeGoogle: false,
  };
}

export function providerToDraft(provider: GateSsoProvider): GateSsoProviderDraft {
  const { claim, rows } = roleMapToRows(provider.roleMap);
  return {
    name: provider.name,
    issuer: provider.issuer,
    clientId: provider.clientId,
    clientSecret: '',
    allowedDomainsText: provider.allowedDomains.join(', '),
    roleMapClaim: claim,
    roleMapRows: rows,
    strongAcrsText: provider.strongAcrs.join(', '),
    maxAgeHoursText: String(provider.maxAgeHours ?? 0),
    enabled: provider.enabled,
    passwords: provider.passwords,
    autoCreate: provider.autoCreate,
    defaultForNew: provider.defaultForNew,
    showOnLogin: provider.showOnLogin,
    nativeGoogle: provider.nativeGoogle,
  };
}

/** Applies a quick preset to a provider draft, preserving custom display names the admin already typed. */
export function applySsoPreset(
  draft: GateSsoProviderDraft,
  presetKey: SsoPresetKey,
): GateSsoProviderDraft {
  const preset = SSO_PRESETS.find((item) => item.key === presetKey);
  if (!preset) return draft;
  const trimmedName = draft.name.trim();
  const shouldReplaceName = !trimmedName || PRESET_DEFAULT_NAMES.has(trimmedName);
  return {
    ...draft,
    name: preset.defaultName && shouldReplaceName ? preset.defaultName : draft.name,
    issuer:
      presetKey === 'custom' ? (draft.issuer.includes('<') ? '' : draft.issuer) : preset.issuer,
  };
}

/** Detects whether a draft's issuer points to Microsoft Entra ID. */
export function isEntraIssuer(issuer: string): boolean {
  return issuer.toLowerCase().includes('login.microsoftonline.com');
}

export interface DraftValidationResult {
  valid: boolean;
  errors: {
    name?: string;
    issuer?: string;
    clientId?: string;
    allowedDomains?: string;
    autoCreate?: string;
    maxAgeHours?: string;
  };
}

export function validateProviderDraft(draft: GateSsoProviderDraft): DraftValidationResult {
  const errors: DraftValidationResult['errors'] = {};
  if (!draft.name.trim()) errors.name = 'Display name is required.';
  const issuerError = validateIssuerUrl(draft.issuer);
  if (issuerError) errors.issuer = issuerError;
  if (!draft.clientId.trim()) errors.clientId = 'Client ID is required.';

  const parsedDomains = parseDomainList(draft.allowedDomainsText);
  if (parsedDomains.invalid.length > 0) {
    errors.allowedDomains = `Invalid domain${parsedDomains.invalid.length === 1 ? '' : 's'}: ${parsedDomains.invalid.join(', ')}`;
  }
  if (draft.autoCreate && parsedDomains.domains.length === 0) {
    errors.autoCreate = 'Auto-create requires at least one allowed domain.';
  }

  const maxAgeRaw = draft.maxAgeHoursText.trim();
  const maxAge = maxAgeRaw === '' ? 0 : Number(maxAgeRaw);
  if (!Number.isInteger(maxAge) || maxAge < 0 || maxAge > MAX_SSO_AGE_HOURS) {
    errors.maxAgeHours = `Enter a whole number between 0 and ${MAX_SSO_AGE_HOURS}.`;
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Serializes a validated provider form draft into the API request body for POST/PUT.
 * On edit (`mode === 'edit'`), an empty `clientSecret` is omitted so the server preserves the stored secret.
 */
export function buildProviderPayload(
  draft: GateSsoProviderDraft,
  mode: 'create' | 'edit',
): GateSsoProviderPayload {
  const { domains } = parseDomainList(draft.allowedDomainsText);
  const maxAgeRaw = draft.maxAgeHoursText.trim();
  const maxAgeHours =
    maxAgeRaw === ''
      ? 0
      : Math.max(0, Math.min(MAX_SSO_AGE_HOURS, Math.trunc(Number(maxAgeRaw) || 0)));
  const trimmedSecret = draft.clientSecret.trim();

  const payload: GateSsoProviderPayload = {
    name: draft.name.trim(),
    issuer: draft.issuer.trim(),
    clientId: draft.clientId.trim(),
    allowedDomains: domains,
    autoCreate: draft.autoCreate,
    roleMap: rowsToRoleMap(draft.roleMapClaim, draft.roleMapRows),
    strongAcrs: parseStrongAcrs(draft.strongAcrsText),
    maxAgeHours,
    passwords: draft.passwords,
    defaultForNew: draft.defaultForNew,
    showOnLogin: draft.showOnLogin,
    nativeGoogle: draft.nativeGoogle,
    enabled: draft.enabled,
  };
  if (mode === 'create' || trimmedSecret.length > 0) {
    payload.clientSecret = trimmedSecret;
  }
  return payload;
}

export function ssoModeBadgeLabel(mode?: SsoMode): string | null {
  if (mode === 'required') return 'SSO: Required';
  if (mode === 'optional') return 'SSO: Optional';
  return null;
}

export interface UserSsoPatch {
  ssoMode?: SsoMode;
  ssoProviderId?: string | null;
}

/**
 * Computes optional `ssoMode` and `ssoProviderId` diff fields for `PUT /api/gates/:phone/users/:username`.
 * Never emits SSO fields for resident-only accounts (and clears SSO when a staff user is changed to resident).
 */
export function buildUserSsoPatch(
  user: GateUser,
  nextRole: GateRole,
  nextMode: SsoMode,
  nextProviderId: string,
  hasGateProviders: boolean,
): UserSsoPatch {
  const prevMode: SsoMode = user.ssoMode ?? 'off';
  const prevProviderId: string | null = user.ssoProviderId ?? null;

  if (nextRole === 'resident') {
    if (user.role !== 'resident' && (prevMode !== 'off' || prevProviderId !== null)) {
      return { ssoMode: 'off', ssoProviderId: null };
    }
    return {};
  }

  if (!hasGateProviders) return {};

  const normalizedProviderId = nextMode === 'off' ? null : nextProviderId.trim() || null;
  if (nextMode === prevMode && normalizedProviderId === prevProviderId) {
    return {};
  }
  return {
    ssoMode: nextMode,
    ssoProviderId: normalizedProviderId,
  };
}
