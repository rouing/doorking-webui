import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDirectSignInUrls,
  buildSessionUrl,
  extractGateSlugFromSearch,
  normalizeGateSlug,
  normalizeLookupIdentifier,
  resolveBrandDisplay,
  resolveEffectiveBranding,
  resolvePortalBranding,
  sanitizeLogoUrl,
  shouldLookupIdentifier,
  validateGateSlugInput,
} from '../src/lib/branding.ts';
import {
  base64DecodedByteLength,
  fitLogoDimensions,
  MAX_RAW_LOGO_BYTES,
  parsePngDataUrl,
  validateLogoFileMeta,
} from '../src/lib/logoResize.ts';
import { buildWebContinuePath } from '../src/openAppLinks.ts';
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

  for (const bad of ['', '   ', '-leading', 'has_underscore', 'has space', 'bad/path', `a${'b'.repeat(64)}`, null, undefined]) {
    assert.equal(normalizeGateSlug(bad), null, `expected null for ${String(bad)}`);
  }

  assert.deepEqual(validateGateSlugInput(''), { valid: true, normalized: null, error: '' });
  assert.deepEqual(validateGateSlugInput('   '), { valid: true, normalized: null, error: '' });
  assert.deepEqual(validateGateSlugInput('Cedar-Entry'), { valid: true, normalized: 'cedar-entry', error: '' });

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
  assert.equal(buildWebContinuePath('AbCdEf_0123456789', 'cedar-entry'), '/?gate=cedar-entry#invite=AbCdEf_0123456789');
});

test('shouldLookupIdentifier gates dynamic /api/auth/lookup on valid usernames and emails', () => {
  for (const good of ['adm', 'alice', 'j.smith', 'ops_1', 'gate-admin', 'alice@example.com', 'User@Sub.Example.org']) {
    assert.equal(shouldLookupIdentifier(good), true, `expected true for ${good}`);
  }
  for (const bad of ['', '  ', 'ab', 'alice smith', 'alice@', 'alice@example', 'alice@example.c', '@example.com', 'bad/user']) {
    assert.equal(shouldLookupIdentifier(bad), false, `expected false for ${bad}`);
  }
  assert.equal(normalizeLookupIdentifier('  Alice@Example.COM '), 'alice@example.com');
});

test('sanitizeLogoUrl and resolveBrandDisplay handle logo modes, unsafe URLs, and error fallback', () => {
  assert.equal(sanitizeLogoUrl('/api/gates/5551234567/logo?v=1'), '/api/gates/5551234567/logo?v=1');
  assert.equal(sanitizeLogoUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assert.equal(sanitizeLogoUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  for (const unsafe of ['', '   ', '//evil.example/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', null, undefined]) {
    assert.equal(sanitizeLogoUrl(unsafe), null, `expected null for ${String(unsafe)}`);
  }

  // with_name shows both logo and name.
  assert.deepEqual(resolveBrandDisplay({ logoUrl: SAMPLE_BRANDING_A.logoUrl, logoMode: 'with_name', imgFailed: false }), {
    safeLogoUrl: SAMPLE_BRANDING_A.logoUrl,
    showLogo: true,
    showName: true,
  });

  // replace_name hides adjacent name while image is healthy.
  assert.deepEqual(resolveBrandDisplay({ logoUrl: SAMPLE_BRANDING_A.logoUrl, logoMode: 'replace_name', imgFailed: false }), {
    safeLogoUrl: SAMPLE_BRANDING_A.logoUrl,
    showLogo: true,
    showName: false,
  });

  // replace_name seamlessly falls back to showing text when image fails to load or is absent.
  assert.deepEqual(resolveBrandDisplay({ logoUrl: SAMPLE_BRANDING_A.logoUrl, logoMode: 'replace_name', imgFailed: true }), {
    safeLogoUrl: SAMPLE_BRANDING_A.logoUrl,
    showLogo: false,
    showName: true,
  });
  assert.deepEqual(resolveBrandDisplay({ logoUrl: null, logoMode: 'replace_name', imgFailed: false }), {
    safeLogoUrl: null,
    showLogo: false,
    showName: true,
  });
});

test('resolveEffectiveBranding and resolvePortalBranding prioritize lookup and me payloads cleanly', () => {
  // Multi-gate root (sessionBranding = null): shows lookup branding when identifier matches, resets on clear/null.
  assert.equal(resolveEffectiveBranding(null, null, false), null);
  assert.deepEqual(resolveEffectiveBranding(null, SAMPLE_BRANDING_A, true), SAMPLE_BRANDING_A);
  assert.equal(resolveEffectiveBranding(null, SAMPLE_BRANDING_A, false), null);
  assert.equal(resolveEffectiveBranding(null, null, true), null);

  // Single-gate or ?gate=<slug>: shows session hint immediately, allows lookup override, keeps hint when empty/unmatched.
  assert.deepEqual(resolveEffectiveBranding(SAMPLE_BRANDING_A, null, false), SAMPLE_BRANDING_A);
  assert.deepEqual(resolveEffectiveBranding(SAMPLE_BRANDING_A, SAMPLE_BRANDING_B, true), SAMPLE_BRANDING_B);
  assert.deepEqual(resolveEffectiveBranding(SAMPLE_BRANDING_A, null, true), SAMPLE_BRANDING_A);

  const gate: GateInfo = {
    phoneNumber: '5551234567',
    siteName: 'Cedar Entry',
    addedAt: '2026-12-01T00:00:00Z',
    role: 'resident',
    logoUrl: '/api/gates/5551234567/logo?v=1',
    logoMode: 'with_name',
  };
  assert.deepEqual(resolvePortalBranding(null, gate), {
    siteName: 'Cedar Entry',
    logoUrl: '/api/gates/5551234567/logo?v=1',
    logoMode: 'with_name',
  });

  const meTopLevel = {
    gate: { phoneNumber: '5551234567', siteName: 'Cedar Portal', adminPhone: '', grantAccessDigit: '9' },
    logoUrl: '/api/gates/5551234567/logo?v=9',
    logoMode: 'replace_name',
  } as PortalMeReply;
  assert.deepEqual(resolvePortalBranding(meTopLevel, gate), {
    siteName: 'Cedar Portal',
    logoUrl: '/api/gates/5551234567/logo?v=9',
    logoMode: 'replace_name',
  });

  const meNested = {
    gate: {
      phoneNumber: '5551234567',
      siteName: 'Cedar Nested',
      adminPhone: '',
      grantAccessDigit: '9',
      logoUrl: '/api/gates/5551234567/logo?v=7',
      logoMode: 'replace_name',
    },
  } as PortalMeReply;
  assert.deepEqual(resolvePortalBranding(meNested, gate), {
    siteName: 'Cedar Nested',
    logoUrl: '/api/gates/5551234567/logo?v=7',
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

  // Never upscales smaller images.
  assert.deepEqual(fitLogoDimensions(120, 60), { width: 120, height: 60 });
  assert.deepEqual(fitLogoDimensions(256, 256), { width: 256, height: 256 });
  // Proportional downscale for wide, tall, and square oversized images.
  assert.deepEqual(fitLogoDimensions(1024, 256), { width: 256, height: 64 });
  assert.deepEqual(fitLogoDimensions(300, 600), { width: 128, height: 256 });
  assert.deepEqual(fitLogoDimensions(512, 512), { width: 256, height: 256 });
  assert.throws(() => fitLogoDimensions(0, 100));
  assert.throws(() => fitLogoDimensions(100, -5));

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
