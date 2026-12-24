import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySsoPreset,
  buildProviderPayload,
  buildUserSsoPatch,
  createEmptyProviderDraft,
  extractIssuerHost,
  isEntraIssuer,
  mergeSsoProviders,
  parseDomainList,
  parseStrongAcrs,
  providerToDraft,
  resolveLoginSsoState,
  resolveProviderRedirectUris,
  roleMapToRows,
  rowsToRoleMap,
  SSO_PRESETS,
  ssoModeBadgeLabel,
  validateIssuerUrl,
  validateProviderDraft,
} from '../src/lib/sso.ts';
import type { GateSsoProvider, GateUser, SsoProviderSummary } from '../src/types.ts';

const GLOBAL_GOOGLE: SsoProviderSummary = { id: 'google', name: 'Google' };
const GATE_OKTA: SsoProviderSummary = { id: 'gate-okta', name: 'Acme Okta' };
const GATE_ENTRA: SsoProviderSummary = { id: 'gate-entra', name: 'Acme Entra ID' };

const SAMPLE_PROVIDER: GateSsoProvider = {
  id: 'gate-okta',
  name: 'Acme Okta',
  issuer: 'https://acme.okta.com/oauth2/default',
  clientId: '0oa1234567890',
  hasClientSecret: true,
  redirectUri: 'https://gate.example.com/api/sso/gate-okta/callback',
  allowedDomains: ['acme.com', 'subsidiary.org'],
  autoCreate: true,
  roleMap: { claim: 'groups', map: { 'Gate-Admins': 'admin', 'Gate-Staff': 'editor' } },
  strongAcrs: ['urn:okta:mfa', 'phr'],
  maxAgeHours: 12,
  passwords: false,
  defaultForNew: true,
  showOnLogin: false,
  nativeGoogle: false,
  enabled: true,
  testedAt: '2026-12-01T10:00:00Z',
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

function makeUser(overrides: Partial<GateUser> = {}): GateUser {
  return {
    username: 'alice',
    email: 'alice@acme.com',
    pendingEmail: '',
    phone: '',
    invited: false,
    role: 'editor',
    grantedBy: 'admin',
    grantedAt: '2026-12-01T09:00:00Z',
    lastSignIn: null,
    ...overrides,
  };
}

test('mergeSsoProviders deduplicates by id while preserving order', () => {
  assert.deepEqual(mergeSsoProviders([GLOBAL_GOOGLE, GATE_OKTA], [GATE_OKTA, GATE_ENTRA]), [
    GLOBAL_GOOGLE,
    GATE_OKTA,
    GATE_ENTRA,
  ]);
  assert.deepEqual(mergeSsoProviders([], [GATE_OKTA, GATE_OKTA]), [GATE_OKTA]);
  assert.deepEqual(mergeSsoProviders([], []), []);
});

test('resolveLoginSsoState handles optional reveal, required SSO password hiding, and resident/non-SSO fallback', () => {
  // Resident or non-SSO staff: password visible, no SSO buttons.
  assert.deepEqual(resolveLoginSsoState([], [], false), {
    providers: [],
    primaryProviders: [],
    secondaryProviders: [],
    hidePassword: false,
  });

  // Optional discovered provider reveals alongside global SSO without hiding password.
  assert.deepEqual(resolveLoginSsoState([GLOBAL_GOOGLE], [GATE_OKTA], false), {
    providers: [GLOBAL_GOOGLE, GATE_OKTA],
    primaryProviders: [],
    secondaryProviders: [GLOBAL_GOOGLE, GATE_OKTA],
    hidePassword: false,
  });

  // Required SSO with at least 1 discovered provider hides password and promotes discovered provider(s).
  assert.deepEqual(resolveLoginSsoState([GLOBAL_GOOGLE], [GATE_OKTA, GATE_ENTRA], true), {
    providers: [GLOBAL_GOOGLE, GATE_OKTA, GATE_ENTRA],
    primaryProviders: [GATE_OKTA, GATE_ENTRA],
    secondaryProviders: [GLOBAL_GOOGLE],
    hidePassword: true,
  });

  // Deduplicates when the required discovered provider is also in session.sso.
  assert.deepEqual(resolveLoginSsoState([GATE_OKTA], [GATE_OKTA], true), {
    providers: [GATE_OKTA],
    primaryProviders: [GATE_OKTA],
    secondaryProviders: [],
    hidePassword: true,
  });

  // Safety guard: never hide password if ssoRequired is true but 0 providers were discovered.
  assert.deepEqual(resolveLoginSsoState([GLOBAL_GOOGLE], [], true), {
    providers: [GLOBAL_GOOGLE],
    primaryProviders: [],
    secondaryProviders: [GLOBAL_GOOGLE],
    hidePassword: false,
  });
});

test('resolveProviderRedirectUris returns single URI or deduplicated multi-URI list preserving order', () => {
  assert.deepEqual(
    resolveProviderRedirectUris({ redirectUri: 'https://hub.example.com/api/sso/p1/callback' }),
    ['https://hub.example.com/api/sso/p1/callback'],
  );

  assert.deepEqual(
    resolveProviderRedirectUris({
      redirectUri: 'https://gate.community.org/api/sso/p1/callback',
      redirectUris: [
        'https://gate.community.org/api/sso/p1/callback',
        'https://hub.example.com/api/sso/p1/callback',
        'https://hub.example.com/api/sso/p1/callback',
        '   ',
      ],
    }),
    [
      'https://gate.community.org/api/sso/p1/callback',
      'https://hub.example.com/api/sso/p1/callback',
    ],
  );

  assert.deepEqual(
    resolveProviderRedirectUris({
      redirectUri: 'https://gate.community.org/api/sso/p1/callback',
      redirectUris: ['https://hub.example.com/api/sso/p1/callback'],
    }),
    [
      'https://gate.community.org/api/sso/p1/callback',
      'https://hub.example.com/api/sso/p1/callback',
    ],
  );
});

test('SSO presets apply defaults cleanly and validateIssuerUrl enforces HTTPS and Entra tenant rules', () => {
  assert.equal(SSO_PRESETS.length, 4);

  const googleDraft = applySsoPreset(createEmptyProviderDraft(), 'google');
  assert.equal(googleDraft.name, 'Google Workspace');
  assert.equal(googleDraft.issuer, 'https://accounts.google.com');
  assert.equal(validateIssuerUrl(googleDraft.issuer), null);
  assert.equal(extractIssuerHost(googleDraft.issuer), 'accounts.google.com');

  // Switching from one preset to another updates default name, but keeps custom names.
  const entraDraft = applySsoPreset(googleDraft, 'entra');
  assert.equal(entraDraft.name, 'Microsoft Entra ID');
  assert.equal(entraDraft.issuer, 'https://login.microsoftonline.com/<tenant-id>/v2.0');
  assert.equal(isEntraIssuer(entraDraft.issuer), true);
  assert.ok(validateIssuerUrl(entraDraft.issuer)?.includes('placeholder'));

  const customNamed = applySsoPreset(
    { ...createEmptyProviderDraft(), name: 'Acme Corp Login' },
    'okta',
  );
  assert.equal(customNamed.name, 'Acme Corp Login');
  assert.equal(customNamed.issuer, 'https://<your-domain>.okta.com/oauth2/default');
  assert.ok(validateIssuerUrl(customNamed.issuer)?.includes('placeholder'));

  const customCleared = applySsoPreset(customNamed, 'custom');
  assert.equal(customCleared.name, 'Acme Corp Login');
  assert.equal(customCleared.issuer, '');

  // Rejects multi-tenant Entra endpoints and non-HTTPS issuers.
  for (const bad of [
    '',
    'http://accounts.google.com',
    'not-a-url',
    'https://login.microsoftonline.com/common/v2.0',
    'https://login.microsoftonline.com/organizations/v2.0',
    'https://login.microsoftonline.com/consumers/v2.0',
  ]) {
    assert.notEqual(validateIssuerUrl(bad), null, `expected issuer error for ${bad}`);
  }
  assert.equal(
    validateIssuerUrl(
      'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0',
    ),
    null,
  );
});

test('parseDomainList and parseStrongAcrs normalize, deduplicate, and catch invalid domains', () => {
  assert.deepEqual(
    parseDomainList('  @Acme.COM, subsidiary.org; acme.com\nbad_domain  localhost '),
    {
      domains: ['acme.com', 'subsidiary.org'],
      invalid: ['bad_domain', 'localhost'],
    },
  );
  assert.deepEqual(parseDomainList(''), { domains: [], invalid: [] });

  assert.deepEqual(parseStrongAcrs(' urn:mfa:1 , phr\nurn:mfa:1 ,  '), ['urn:mfa:1', 'phr']);
});

test('roleMapToRows and rowsToRoleMap round-trip claim and group mappings', () => {
  const { claim, rows } = roleMapToRows(SAMPLE_PROVIDER.roleMap);
  assert.equal(claim, 'groups');
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rowsToRoleMap(claim, [...rows, { id: 'blank', group: '   ', role: 'readonly' }]),
    { claim: 'groups', map: { 'Gate-Admins': 'admin', 'Gate-Staff': 'editor' } },
  );

  assert.deepEqual(roleMapToRows(null), { claim: 'groups', rows: [] });
  assert.deepEqual(rowsToRoleMap('  roles  ', [{ group: ' Ops ', role: 'readonly' }]), {
    claim: 'roles',
    map: { Ops: 'readonly' },
  });
  assert.deepEqual(rowsToRoleMap('   ', []), { map: {} });
});

test('validateProviderDraft and buildProviderPayload enforce defaults, autoCreate domains, and write-only secret handling', () => {
  const empty = createEmptyProviderDraft();
  assert.equal(empty.enabled, true);
  assert.equal(empty.passwords, true);
  assert.equal(empty.autoCreate, false);
  assert.equal(empty.defaultForNew, false);
  assert.equal(empty.showOnLogin, false);
  assert.equal(empty.nativeGoogle, false);

  const autoCreateNoDomains = validateProviderDraft({
    ...empty,
    name: 'Okta',
    issuer: 'https://acme.okta.com/oauth2/default',
    clientId: 'client-1',
    autoCreate: true,
    allowedDomainsText: '',
  });
  assert.equal(autoCreateNoDomains.valid, false);
  assert.ok(autoCreateNoDomains.errors.autoCreate);

  const badMaxAge = validateProviderDraft({
    ...empty,
    name: 'Okta',
    issuer: 'https://acme.okta.com/oauth2/default',
    clientId: 'client-1',
    maxAgeHoursText: '900',
  });
  assert.equal(badMaxAge.valid, false);
  assert.ok(badMaxAge.errors.maxAgeHours);

  // Edit mode omits empty clientSecret so server retains existing secret.
  const editDraft = providerToDraft(SAMPLE_PROVIDER);
  assert.equal(editDraft.clientSecret, '');
  assert.equal(validateProviderDraft(editDraft).valid, true);
  const editPayloadKeepSecret = buildProviderPayload(editDraft, 'edit');
  assert.equal('clientSecret' in editPayloadKeepSecret, false);
  assert.deepEqual(editPayloadKeepSecret.allowedDomains, ['acme.com', 'subsidiary.org']);
  assert.deepEqual(editPayloadKeepSecret.strongAcrs, ['urn:okta:mfa', 'phr']);
  assert.equal(editPayloadKeepSecret.maxAgeHours, 12);

  // Edit mode includes clientSecret when explicitly entered.
  const editPayloadRotateSecret = buildProviderPayload(
    { ...editDraft, clientSecret: '  new-secret  ' },
    'edit',
  );
  assert.equal(editPayloadRotateSecret.clientSecret, 'new-secret');

  // Create mode includes clientSecret (even empty for PKCE-only clients).
  const createPayload = buildProviderPayload(
    {
      ...empty,
      name: 'Google Workspace',
      issuer: 'https://accounts.google.com',
      clientId: 'cid-123',
      clientSecret: 'sec-456',
      allowedDomainsText: 'acme.com',
    },
    'create',
  );
  assert.equal(createPayload.clientSecret, 'sec-456');
  assert.equal(createPayload.showOnLogin, false);
  assert.equal(createPayload.nativeGoogle, false);
});

test('buildUserSsoPatch and ssoModeBadgeLabel handle staff assignment and never apply SSO to residents', () => {
  assert.equal(ssoModeBadgeLabel('required'), 'SSO: Required');
  assert.equal(ssoModeBadgeLabel('optional'), 'SSO: Optional');
  assert.equal(ssoModeBadgeLabel('off'), null);
  assert.equal(ssoModeBadgeLabel(undefined), null);

  // Resident-only user: never emit SSO fields.
  const resident = makeUser({ role: 'resident', portalUnits: ['101'] });
  assert.deepEqual(buildUserSsoPatch(resident, 'resident', 'off', '', true), {});
  assert.deepEqual(buildUserSsoPatch(resident, 'resident', 'required', 'gate-okta', true), {});

  // Staff user assigned to required SSO.
  const staff = makeUser({ role: 'editor', ssoMode: 'off', ssoProviderId: null });
  assert.deepEqual(buildUserSsoPatch(staff, 'editor', 'required', 'gate-okta', true), {
    ssoMode: 'required',
    ssoProviderId: 'gate-okta',
  });

  // Unchanged SSO settings emit empty patch.
  const ssoStaff = makeUser({ role: 'editor', ssoMode: 'required', ssoProviderId: 'gate-okta' });
  assert.deepEqual(buildUserSsoPatch(ssoStaff, 'editor', 'required', 'gate-okta', true), {});

  // Turning SSO off clears provider ID.
  assert.deepEqual(buildUserSsoPatch(ssoStaff, 'editor', 'off', 'gate-okta', true), {
    ssoMode: 'off',
    ssoProviderId: null,
  });

  // Changing staff user with SSO back to resident clears SSO.
  assert.deepEqual(buildUserSsoPatch(ssoStaff, 'resident', 'off', '', true), {
    ssoMode: 'off',
    ssoProviderId: null,
  });

  // When gate has no SSO providers, do not emit SSO patch.
  assert.deepEqual(buildUserSsoPatch(staff, 'editor', 'optional', 'gate-okta', false), {});
});
