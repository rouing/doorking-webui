import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDirectSignInUrls,
  buildSessionUrl,
  extractGateSlugFromSearch,
  hasAnyBrandAsset,
  normalizeGateSlug,
  normalizeLookupIdentifier,
  resolveBrandAsset,
  resolveBrandDisplay,
  resolveDirectSignInContext,
  resolveEffectiveBranding,
  resolvePortalBranding,
  sanitizeLogoUrl,
  shouldLookupIdentifier,
  validateGateSlugInput,
} from '../src/lib/branding.ts';
import {
  base64DecodedByteLength,
  fitLogoDimensions,
  isBannerSlot,
  MAX_BANNER_HEIGHT,
  MAX_BANNER_WIDTH,
  MAX_ENCODED_BANNER_BYTES,
  MAX_RAW_LOGO_BYTES,
  parsePngDataUrl,
  validateLogoFileMeta,
} from '../src/lib/logo-resize.ts';
import { buildWebContinuePath } from '../src/open-app-links.ts';
import type { GateBranding, GateInfo, PortalMeReply } from '../src/types.ts';

const SAMPLE_BRANDING_A: GateBranding = {
  siteName: 'Cedar Entry',
  logoUrl: '/api/gates/5551234567/logo?v=1',
  logoMode: 'with_name',
  slug: 'cedar-entry',
};

const SAMPLE_BRANDING_B: GateBranding = {
  siteName: 'Oak Ridge',
  logoUrl: '/api/gates/5559876543/logo?v=2',
  logoMode: 'replace_name',
  slug: 'oak-ridge',
};

test('normalizeGateSlug and validateGateSlugInput enforce slug syntax and allow clearing', () => {
  assert.equal(normalizeGateSlug('  Cedar-Entry-1  '), 'cedar-entry-1');
  assert.equal(normalizeGateSlug('a'), 'a');
  assert.equal(normalizeGateSlug(`a${'9'.repeat(63)}`), `a${'9'.repeat(63)}`);

  for (const bad of [
    '',
    '   ',
    '-leading',
    'has_underscore',
    'has space',
    'bad/path',
    `a${'b'.repeat(64)}`,
    null,
    undefined,
  ]) {
    assert.equal(normalizeGateSlug(bad), null, `expected null for ${String(bad)}`);
  }

  assert.deepEqual(validateGateSlugInput(''), { valid: true, normalized: null, error: '' });
  assert.deepEqual(validateGateSlugInput('   '), { valid: true, normalized: null, error: '' });
  assert.deepEqual(validateGateSlugInput('Cedar-Entry'), {
    valid: true,
    normalized: 'cedar-entry',
    error: '',
  });

  const invalid = validateGateSlugInput('-bad_slug');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.normalized, null);
  assert.ok(invalid.error.length > 0);
});

test('buildSessionUrl, buildDirectSignInUrls, and buildWebContinuePath propagate valid gate slugs', () => {
  assert.equal(extractGateSlugFromSearch('?gate=Cedar-Entry&other=1'), 'cedar-entry');
  assert.equal(extractGateSlugFromSearch('?gate=-invalid'), null);
  assert.equal(buildSessionUrl('?gate=Cedar-Entry'), '/api/session?gate=cedar-entry');
  assert.equal(buildSessionUrl('?gate=-invalid'), '/api/session');
  assert.equal(buildSessionUrl(''), '/api/session');

  assert.deepEqual(buildDirectSignInUrls('https://gate.example.com/', 'Cedar-Entry'), {
    webUrl: 'https://gate.example.com/?gate=cedar-entry',
    openAppUrl: 'https://gate.example.com/open-app?gate=cedar-entry',
  });
  assert.equal(buildDirectSignInUrls('https://gate.example.com', ''), null);
  assert.equal(buildDirectSignInUrls('https://gate.example.com', '-bad'), null);

  assert.equal(buildWebContinuePath(null, 'cedar-entry'), '/?gate=cedar-entry');
  assert.equal(
    buildWebContinuePath('AbCdEf_0123456789', 'cedar-entry'),
    '/?gate=cedar-entry#invite=AbCdEf_0123456789',
  );
});

test('shouldLookupIdentifier gates dynamic /api/auth/lookup on valid usernames and emails', () => {
  for (const good of [
    'adm',
    'alice',
    'j.smith',
    'ops_1',
    'gate-admin',
    'alice@example.com',
    'User@Sub.Example.org',
  ]) {
    assert.equal(shouldLookupIdentifier(good), true, `expected true for ${good}`);
  }
  for (const bad of [
    '',
    '  ',
    'ab',
    'alice smith',
    'alice@',
    'alice@example',
    'alice@example.c',
    '@example.com',
    'bad/user',
  ]) {
    assert.equal(shouldLookupIdentifier(bad), false, `expected false for ${bad}`);
  }
  assert.equal(normalizeLookupIdentifier('  Alice@Example.COM '), 'alice@example.com');
});

test('sanitizeLogoUrl and resolveBrandDisplay handle logo modes, unsafe URLs, and error fallback', () => {
  assert.equal(sanitizeLogoUrl('/api/gates/5551234567/logo?v=1'), '/api/gates/5551234567/logo?v=1');
  assert.equal(
    sanitizeLogoUrl('https://cdn.example.com/logo.png'),
    'https://cdn.example.com/logo.png',
  );
  assert.equal(sanitizeLogoUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  for (const unsafe of [
    '',
    '   ',
    '//evil.example/a.png',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz4=',
    null,
    undefined,
  ]) {
    assert.equal(sanitizeLogoUrl(unsafe), null, `expected null for ${String(unsafe)}`);
  }

  // with_name shows both logo and name.
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: SAMPLE_BRANDING_A.logoUrl,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: SAMPLE_BRANDING_A.logoUrl,
      isBanner: false,
      showLogo: true,
      showName: true,
    },
  );

  // replace_name hides adjacent name while image is healthy.
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: SAMPLE_BRANDING_A.logoUrl,
      logoMode: 'replace_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: SAMPLE_BRANDING_A.logoUrl,
      isBanner: false,
      showLogo: true,
      showName: false,
    },
  );

  // replace_name seamlessly falls back to showing text when image fails to load or is absent.
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: SAMPLE_BRANDING_A.logoUrl,
      logoMode: 'replace_name',
      imgFailed: true,
    }),
    {
      safeLogoUrl: SAMPLE_BRANDING_A.logoUrl,
      isBanner: false,
      showLogo: false,
      showName: true,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({ logoUrl: null, logoMode: 'replace_name', imgFailed: false }),
    {
      safeLogoUrl: null,
      isBanner: false,
      showLogo: false,
      showName: true,
    },
  );
});

test('resolveBrandAsset and resolveBrandDisplay implement Branding v2 Option A across surfaces, modes, themes, and fallbacks', () => {
  const icon = '/api/gates/5551234567/logo?slot=icon&v=1';
  const iconDark = '/api/gates/5551234567/logo?slot=icon_dark&v=1';
  const banner = '/api/gates/5551234567/logo?slot=banner&v=1';
  const bannerDark = '/api/gates/5551234567/logo?slot=banner_dark&v=1';
  const allAssets = {
    logoUrl: icon,
    logoDarkUrl: iconDark,
    bannerUrl: banner,
    bannerDarkUrl: bannerDark,
  };

  // Hero surface always prefers banners regardless of logoMode, matching theme first.
  assert.deepEqual(
    resolveBrandAsset({ surface: 'hero', isDark: false, logoMode: 'with_name', ...allAssets }),
    { url: banner, isBanner: true },
  );
  assert.deepEqual(
    resolveBrandAsset({ surface: 'hero', isDark: true, logoMode: 'with_name', ...allAssets }),
    { url: bannerDark, isBanner: true },
  );
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'hero',
      isDark: true,
      logoUrl: icon,
      logoDarkUrl: iconDark,
      bannerUrl: banner,
    }),
    {
      url: banner,
      isBanner: true,
    },
  );
  assert.deepEqual(
    resolveBrandAsset({ surface: 'hero', isDark: true, logoUrl: icon, logoDarkUrl: iconDark }),
    {
      url: iconDark,
      isBanner: false,
    },
  );
  assert.deepEqual(resolveBrandAsset({ surface: 'hero', isDark: true, logoUrl: icon }), {
    url: icon,
    isBanner: false,
  });
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'hero',
      isDark: false,
      bannerDarkUrl: bannerDark,
      logoDarkUrl: iconDark,
    }),
    {
      url: bannerDark,
      isBanner: true,
    },
  );
  assert.deepEqual(resolveBrandAsset({ surface: 'hero', isDark: false, logoDarkUrl: iconDark }), {
    url: iconDark,
    isBanner: false,
  });

  // Hero + banner ALWAYS hides gate name text (showName: false), even in with_name mode.
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'hero',
      isDark: false,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: banner,
      isBanner: true,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'hero',
      isDark: true,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: bannerDark,
      isBanner: true,
      showLogo: true,
      showName: false,
    },
  );
  // Hero with icon-only keeps gate name in with_name mode and hides it in replace_name mode.
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: icon,
      surface: 'hero',
      isDark: false,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: icon,
      isBanner: false,
      showLogo: true,
      showName: true,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: icon,
      surface: 'hero',
      isDark: false,
      logoMode: 'replace_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: icon,
      isBanner: false,
      showLogo: true,
      showName: false,
    },
  );

  // Compact + with_name prefers icons with showName: true, falling back to banner with showName: false when icon-less.
  assert.deepEqual(
    resolveBrandAsset({ surface: 'compact', isDark: false, logoMode: 'with_name', ...allAssets }),
    { url: icon, isBanner: false },
  );
  assert.deepEqual(
    resolveBrandAsset({ surface: 'compact', isDark: true, logoMode: 'with_name', ...allAssets }),
    { url: iconDark, isBanner: false },
  );
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'compact',
      isDark: true,
      logoMode: 'with_name',
      logoUrl: icon,
      bannerUrl: banner,
      bannerDarkUrl: bannerDark,
    }),
    {
      url: icon,
      isBanner: false,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'compact',
      isDark: false,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: icon,
      isBanner: false,
      showLogo: true,
      showName: true,
    },
  );
  // Banner-only gate falls back to banner (isBanner: true) with showName: false in compact + with_name.
  assert.deepEqual(
    resolveBrandDisplay({
      bannerUrl: banner,
      bannerDarkUrl: bannerDark,
      surface: 'compact',
      isDark: false,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: banner,
      isBanner: true,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      bannerUrl: banner,
      bannerDarkUrl: bannerDark,
      surface: 'compact',
      isDark: true,
      logoMode: 'with_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: bannerDark,
      isBanner: true,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(resolveBrandAsset({ surface: 'compact', isDark: true, bannerUrl: banner }), {
    url: banner,
    isBanner: true,
  });
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'compact',
      isDark: false,
      logoDarkUrl: iconDark,
      bannerDarkUrl: bannerDark,
    }),
    {
      url: iconDark,
      isBanner: false,
    },
  );

  // Compact + replace_name prefers banner (dark: [bannerDark, banner, iconDark, icon], light: [banner, icon, bannerDark, iconDark]).
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'compact',
      isDark: false,
      logoMode: 'replace_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: banner,
      isBanner: true,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'compact',
      isDark: true,
      logoMode: 'replace_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: bannerDark,
      isBanner: true,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'compact',
      isDark: true,
      logoMode: 'replace_name',
      logoUrl: icon,
      logoDarkUrl: iconDark,
      bannerUrl: banner,
    }),
    { url: banner, isBanner: true },
  );
  // Compact + replace_name falls back to icon with showName: false when no banner exists (and light prefers light icon over dark banner).
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: icon,
      logoDarkUrl: iconDark,
      surface: 'compact',
      isDark: false,
      logoMode: 'replace_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: icon,
      isBanner: false,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      logoUrl: icon,
      logoDarkUrl: iconDark,
      surface: 'compact',
      isDark: true,
      logoMode: 'replace_name',
      imgFailed: false,
    }),
    {
      safeLogoUrl: iconDark,
      isBanner: false,
      showLogo: true,
      showName: false,
    },
  );
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'compact',
      isDark: false,
      logoMode: 'replace_name',
      logoUrl: icon,
      bannerDarkUrl: bannerDark,
    }),
    { url: icon, isBanner: false },
  );

  // Unsafe URLs are ignored in favor of the next valid candidate.
  assert.deepEqual(
    resolveBrandAsset({
      surface: 'hero',
      isDark: true,
      bannerDarkUrl: 'javascript:alert(1)',
      bannerUrl: banner,
    }),
    { url: banner, isBanner: true },
  );
  assert.deepEqual(resolveBrandAsset({ surface: 'compact', isDark: false }), {
    url: null,
    isBanner: false,
  });

  // Image load failure falls back to showing the gate name text across both hero and compact banners.
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'hero',
      isDark: false,
      logoMode: 'with_name',
      imgFailed: true,
    }),
    {
      safeLogoUrl: banner,
      isBanner: true,
      showLogo: false,
      showName: true,
    },
  );
  assert.deepEqual(
    resolveBrandDisplay({
      ...allAssets,
      surface: 'compact',
      isDark: true,
      logoMode: 'replace_name',
      imgFailed: true,
    }),
    {
      safeLogoUrl: bannerDark,
      isBanner: true,
      showLogo: false,
      showName: true,
    },
  );

  assert.equal(hasAnyBrandAsset({ logoUrl: null, bannerUrl: banner }), true);
  assert.equal(
    hasAnyBrandAsset({ logoUrl: null, logoDarkUrl: null, bannerUrl: null, bannerDarkUrl: null }),
    false,
  );
  assert.equal(hasAnyBrandAsset(null), false);
});

test('resolveDirectSignInContext handles custom domains, single-gate slug hiding, and hub-origin isolation', () => {
  // 1. Custom domain active + single gate (count <= 1): hides hub slug completely.
  assert.deepEqual(
    resolveDirectSignInContext({
      customDomain: 'Gate.OakRidge.Example.',
      hubOrigin: 'https://hub.example.com/',
      currentOrigin: 'https://gate.oakridge.example',
      verifiedGateCount: 1,
      slug: 'oak-ridge',
    }),
    {
      verifiedDomain: 'gate.oakridge.example',
      customDomainUrls: {
        webUrl: 'https://gate.oakridge.example',
        openAppUrl: 'https://gate.oakridge.example/open-app',
      },
      hideHubSlug: true,
      hubBaseOrigin: 'https://hub.example.com',
      hubSlugUrls: null,
    },
  );

  // Also hides when verifiedGateCount is 0 or omitted alongside a verified custom domain.
  assert.equal(
    resolveDirectSignInContext({
      customDomain: 'gate.oakridge.example',
      hubOrigin: 'https://hub.example.com',
      currentOrigin: 'https://gate.oakridge.example',
      slug: 'oak-ridge',
    }).hideHubSlug,
    true,
  );

  // 2. Custom domain active + multi-gate server: keeps slug and builds links strictly from hubOrigin.
  assert.deepEqual(
    resolveDirectSignInContext({
      customDomain: 'gate.oakridge.example',
      hubOrigin: 'https://hub.example.com/',
      currentOrigin: 'https://gate.oakridge.example',
      verifiedGateCount: 3,
      slug: 'oak-ridge',
    }),
    {
      verifiedDomain: 'gate.oakridge.example',
      customDomainUrls: {
        webUrl: 'https://gate.oakridge.example',
        openAppUrl: 'https://gate.oakridge.example/open-app',
      },
      hideHubSlug: false,
      hubBaseOrigin: 'https://hub.example.com',
      hubSlugUrls: {
        webUrl: 'https://hub.example.com/?gate=oak-ridge',
        openAppUrl: 'https://hub.example.com/open-app?gate=oak-ridge',
      },
    },
  );

  // Never falls back to currentOrigin when custom domain is active and hubOrigin is absent.
  assert.deepEqual(
    resolveDirectSignInContext({
      customDomain: 'gate.oakridge.example',
      hubOrigin: null,
      currentOrigin: 'https://gate.oakridge.example',
      verifiedGateCount: 2,
      slug: 'oak-ridge',
    }),
    {
      verifiedDomain: 'gate.oakridge.example',
      customDomainUrls: {
        webUrl: 'https://gate.oakridge.example',
        openAppUrl: 'https://gate.oakridge.example/open-app',
      },
      hideHubSlug: false,
      hubBaseOrigin: null,
      hubSlugUrls: null,
    },
  );

  // 3. No custom domain + hubOrigin provided: uses hubOrigin.
  assert.deepEqual(
    resolveDirectSignInContext({
      customDomain: null,
      hubOrigin: 'https://hub.example.com',
      currentOrigin: 'https://local.example.test',
      verifiedGateCount: 1,
      slug: 'cedar-entry',
    }),
    {
      verifiedDomain: null,
      customDomainUrls: null,
      hideHubSlug: false,
      hubBaseOrigin: 'https://hub.example.com',
      hubSlugUrls: {
        webUrl: 'https://hub.example.com/?gate=cedar-entry',
        openAppUrl: 'https://hub.example.com/open-app?gate=cedar-entry',
      },
    },
  );

  // 4. No custom domain + hubOrigin absent: falls back to currentOrigin.
  assert.deepEqual(
    resolveDirectSignInContext({
      customDomain: null,
      hubOrigin: null,
      currentOrigin: 'https://hub.example.com/',
      verifiedGateCount: 1,
      slug: 'cedar-entry',
    }),
    {
      verifiedDomain: null,
      customDomainUrls: null,
      hideHubSlug: false,
      hubBaseOrigin: 'https://hub.example.com',
      hubSlugUrls: {
        webUrl: 'https://hub.example.com/?gate=cedar-entry',
        openAppUrl: 'https://hub.example.com/open-app?gate=cedar-entry',
      },
    },
  );
});

test('resolveEffectiveBranding and resolvePortalBranding prioritize lookup and me payloads cleanly', () => {
  // Multi-gate root (sessionBranding = null): shows lookup branding when identifier matches, resets on clear/null.
  assert.equal(resolveEffectiveBranding(null, null, false), null);
  assert.deepEqual(resolveEffectiveBranding(null, SAMPLE_BRANDING_A, true), SAMPLE_BRANDING_A);
  assert.equal(resolveEffectiveBranding(null, SAMPLE_BRANDING_A, false), null);
  assert.equal(resolveEffectiveBranding(null, null, true), null);

  // Single-gate or ?gate=<slug>: shows session hint immediately, allows lookup override, keeps hint when empty/unmatched.
  assert.deepEqual(resolveEffectiveBranding(SAMPLE_BRANDING_A, null, false), SAMPLE_BRANDING_A);
  assert.deepEqual(
    resolveEffectiveBranding(SAMPLE_BRANDING_A, SAMPLE_BRANDING_B, true),
    SAMPLE_BRANDING_B,
  );
  assert.deepEqual(resolveEffectiveBranding(SAMPLE_BRANDING_A, null, true), SAMPLE_BRANDING_A);

  const gate: GateInfo = {
    phoneNumber: '5551234567',
    siteName: 'Cedar Entry',
    addedAt: '2026-12-01T00:00:00Z',
    role: 'resident',
    systemFamily: 'series30',
    logoUrl: '/api/gates/5551234567/logo?v=1',
    logoDarkUrl: '/api/gates/5551234567/logo?slot=icon_dark&v=1',
    bannerUrl: '/api/gates/5551234567/logo?slot=banner&v=1',
    bannerDarkUrl: '/api/gates/5551234567/logo?slot=banner_dark&v=1',
    logoMode: 'with_name',
    logoSlug: null,
    customDomain: null,
    connType: 'dks_cellular',
    openableRelays: [0, 1, 2],
    boardModel: null,
    boardRevision: null,
    memPlus: null,
    capabilities: {
      systemFamily: 'series30',
      liveRelays: true,
      fullImageSync: false,
      incrementalTransactions: false,
      serverInitiated: true,
      maxRelays: 19,
      builtInRelays: 3,
      maxDirectorySlots: 3000,
      imageSizeBytes: 131072,
      writesEnabled: true,
      supportsTracker: true,
      supportsElevators: true,
      supportsApb: true,
      supportsAreaCodes: true,
      supportsDirDigits: true,
      supportsHiddenDirectory: true,
      supportsFlashCodes: false,
      supportsCallForward: false,
      supportsDnd: false,
      supportsBoardEmail: false,
      supportsDeviceTypes: false,
      supportsResidentTimeZones: false,
      entryCodeDigits: 4,
      allowedConnTypes: ['dks_cellular'],
      areaCodeModes: [255],
      supportsOutsideLineDigit: true,
      supportsDownloadStamps: true,
      supportsMemPlus: false,
      supportsRelay0: true,
      supportsCards: true,
      supportsSecurityLevels: true,
      supportsDkCloud: false,
      supportsLocalSerialSend: true,
      serialBauds: [9600, 19200],
      localRelays: true,
      manualRelayRefreshOnly: false,
    },
  };
  assert.deepEqual(resolvePortalBranding(null, gate), {
    siteName: 'Cedar Entry',
    logoUrl: '/api/gates/5551234567/logo?v=1',
    logoDarkUrl: '/api/gates/5551234567/logo?slot=icon_dark&v=1',
    bannerUrl: '/api/gates/5551234567/logo?slot=banner&v=1',
    bannerDarkUrl: '/api/gates/5551234567/logo?slot=banner_dark&v=1',
    logoMode: 'with_name',
  });

  const meTopLevel = {
    gate: {
      phoneNumber: '5551234567',
      siteName: 'Cedar Portal',
      adminPhone: '',
      grantAccessDigit: '9',
    },
    logoUrl: '/api/gates/5551234567/logo?v=9',
    logoDarkUrl: '/api/gates/5551234567/logo?slot=icon_dark&v=9',
    bannerUrl: '/api/gates/5551234567/logo?slot=banner&v=9',
    bannerDarkUrl: '/api/gates/5551234567/logo?slot=banner_dark&v=9',
    logoMode: 'replace_name',
  } as PortalMeReply;
  assert.deepEqual(resolvePortalBranding(meTopLevel, gate), {
    siteName: 'Cedar Portal',
    logoUrl: '/api/gates/5551234567/logo?v=9',
    logoDarkUrl: '/api/gates/5551234567/logo?slot=icon_dark&v=9',
    bannerUrl: '/api/gates/5551234567/logo?slot=banner&v=9',
    bannerDarkUrl: '/api/gates/5551234567/logo?slot=banner_dark&v=9',
    logoMode: 'replace_name',
  });

  const meNested = {
    gate: {
      phoneNumber: '5551234567',
      siteName: 'Cedar Nested',
      adminPhone: '',
      grantAccessDigit: '9',
      logoUrl: '/api/gates/5551234567/logo?v=7',
      bannerUrl: '/api/gates/5551234567/logo?slot=banner&v=7',
      logoMode: 'replace_name',
    },
  } as PortalMeReply;
  assert.deepEqual(resolvePortalBranding(meNested, gate), {
    siteName: 'Cedar Nested',
    logoUrl: '/api/gates/5551234567/logo?v=7',
    logoDarkUrl: '/api/gates/5551234567/logo?slot=icon_dark&v=1',
    bannerUrl: '/api/gates/5551234567/logo?slot=banner&v=7',
    bannerDarkUrl: '/api/gates/5551234567/logo?slot=banner_dark&v=1',
    logoMode: 'replace_name',
  });
});

test('logoResize helpers validate MIME/size, scale proportionally without upscaling, and measure PNG bytes', () => {
  assert.equal(validateLogoFileMeta('image/png', 1024), null);
  assert.equal(validateLogoFileMeta('image/jpeg', MAX_RAW_LOGO_BYTES), null);
  assert.equal(validateLogoFileMeta('image/webp', 50_000), null);
  assert.ok(validateLogoFileMeta('image/svg+xml', 1024));
  assert.ok(validateLogoFileMeta('image/gif', 1024));
  assert.ok(validateLogoFileMeta('image/png', 0));
  assert.ok(validateLogoFileMeta('image/png', MAX_RAW_LOGO_BYTES + 1));

  // Never upscales smaller images (square icon bounds).
  assert.deepEqual(fitLogoDimensions(120, 60), { width: 120, height: 60 });
  assert.deepEqual(fitLogoDimensions(256, 256), { width: 256, height: 256 });
  // Proportional downscale for wide, tall, and square oversized images (2-arg & 3-arg square compat).
  assert.deepEqual(fitLogoDimensions(1024, 256), { width: 256, height: 64 });
  assert.deepEqual(fitLogoDimensions(300, 600), { width: 128, height: 256 });
  assert.deepEqual(fitLogoDimensions(512, 512), { width: 256, height: 256 });
  assert.deepEqual(fitLogoDimensions(512, 256, 128), { width: 128, height: 64 });
  // Non-square banner bounds (1024x256, max 1 MB).
  assert.equal(MAX_BANNER_WIDTH, 1024);
  assert.equal(MAX_BANNER_HEIGHT, 256);
  assert.equal(MAX_ENCODED_BANNER_BYTES, 1024 * 1024);
  assert.equal(isBannerSlot('icon'), false);
  assert.equal(isBannerSlot('icon_dark'), false);
  assert.equal(isBannerSlot('banner'), true);
  assert.equal(isBannerSlot('banner_dark'), true);
  assert.deepEqual(fitLogoDimensions(600, 150, MAX_BANNER_WIDTH, MAX_BANNER_HEIGHT), {
    width: 600,
    height: 150,
  });
  assert.deepEqual(fitLogoDimensions(1024, 256, MAX_BANNER_WIDTH, MAX_BANNER_HEIGHT), {
    width: 1024,
    height: 256,
  });
  assert.deepEqual(fitLogoDimensions(2048, 256, MAX_BANNER_WIDTH, MAX_BANNER_HEIGHT), {
    width: 1024,
    height: 128,
  });
  assert.deepEqual(fitLogoDimensions(1024, 512, MAX_BANNER_WIDTH, MAX_BANNER_HEIGHT), {
    width: 512,
    height: 256,
  });
  assert.deepEqual(fitLogoDimensions(2048, 512, MAX_BANNER_WIDTH, MAX_BANNER_HEIGHT), {
    width: 1024,
    height: 256,
  });
  assert.throws(() => fitLogoDimensions(0, 100));
  assert.throws(() => fitLogoDimensions(100, -5));
  assert.throws(() => fitLogoDimensions(100, 100, 0, 256));
  assert.throws(() => fitLogoDimensions(100, 100, 1024, 0));

  // Base64 decoded byte lengths (0, 1, 2 padding chars).
  assert.equal(base64DecodedByteLength(''), 0);
  assert.equal(base64DecodedByteLength('TQ=='), 1);
  assert.equal(base64DecodedByteLength('TWE='), 2);
  assert.equal(base64DecodedByteLength('TWFu'), 3);

  const sampleB64 = Buffer.from('hello world').toString('base64');
  assert.deepEqual(parsePngDataUrl(`data:image/png;base64,${sampleB64}`), {
    base64: sampleB64,
    decodedBytes: 11,
  });
  assert.throws(() => parsePngDataUrl('data:image/jpeg;base64,AAAA'));
  assert.throws(() => parsePngDataUrl('data:image/png;base64,'));
});
