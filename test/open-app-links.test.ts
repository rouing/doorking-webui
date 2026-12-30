import assert from 'node:assert/strict';
import test from 'node:test';
import { consumeInitialHash } from '../src/api.ts';
import {
  buildAndroidIntentUri,
  buildDoorkingDeepLink,
  buildWebContinuePath,
  consumeOpenAppParams,
  DEFAULT_APP_DOWNLOAD_LINKS,
  detectClientPlatform,
  isOpenAppPath,
  parseOpenAppParams,
  resolveAndroidFallbackUrl,
  resolveAppUrl,
  resolveBootstrapPath,
} from '../src/open-app-links.ts';

test('parseOpenAppParams accepts valid invite tokens and gate slugs while ignoring ?server=', () => {
  const validToken = 'AbCdEf_0123456789-xyz';
  assert.deepEqual(
    parseOpenAppParams(`#invite=${validToken}`, '?gate=North-Gate-1&server=https://evil.example'),
    { inviteToken: validToken, gateSlug: 'north-gate-1' },
  );

  // Boundary lengths: 16 and 128 chars for invite token, 1 and 64 chars for gate slug.
  const minToken = 'a'.repeat(16);
  const maxToken = 'Z'.repeat(128);
  const maxSlug = `a${'b'.repeat(63)}`;
  assert.equal(parseOpenAppParams(`#invite=${minToken}`, '').inviteToken, minToken);
  assert.equal(parseOpenAppParams(`#invite=${maxToken}`, '').inviteToken, maxToken);
  assert.equal(parseOpenAppParams('', '?gate=A').gateSlug, 'a');
  assert.equal(parseOpenAppParams('', `?gate=${maxSlug}`).gateSlug, maxSlug);

  // Completely ignores ?server= even when no other params are present.
  assert.deepEqual(
    parseOpenAppParams('#server=https://evil.example', '?server=https://evil.example'),
    { inviteToken: null, gateSlug: null },
  );
});

test('parseOpenAppParams rejects invalid invite tokens and invalid gate slugs', () => {
  // Too short, too long, bad characters, URL-encoded chars, wrong fragment key.
  for (const hash of [
    '',
    '#invite=',
    '#invite=too_short_15_ch',
    `#invite=${'a'.repeat(129)}`,
    '#invite=ValidToken123456!bad',
    '#invite=ValidToken123456%20space',
    '#invite=ValidToken123456+plus',
    '#reset=AbCdEf0123456789',
  ]) {
    assert.equal(parseOpenAppParams(hash, '').inviteToken, null, `expected null for hash ${hash}`);
  }

  // Leading dash, underscore, spaces, symbols, over 64 chars.
  for (const search of [
    '',
    '?gate=',
    '?gate=-leading-dash',
    '?gate=has_underscore',
    '?gate=has%20space',
    '?gate=bad/slash',
    `?gate=a${'b'.repeat(64)}`,
  ]) {
    assert.equal(
      parseOpenAppParams('', search).gateSlug,
      null,
      `expected null for search ${search}`,
    );
  }
});

test('consumeOpenAppParams scrubs #invite= from browser history and leaves clean URLs untouched', () => {
  const replaced: string[] = [];
  const validToken = 'InviteToken_1234567890';
  const out = consumeOpenAppParams({
    location: { hash: `#invite=${validToken}`, pathname: '/open-app', search: '?gate=Main' },
    history: {
      replaceState: (_data, _unused, url) => {
        replaced.push(String(url ?? ''));
      },
    },
  });
  assert.deepEqual(out, { inviteToken: validToken, gateSlug: 'main' });
  assert.deepEqual(replaced, ['/open-app?gate=Main']);

  // No invite fragment -> history.replaceState is not called.
  const noScrub: string[] = [];
  const outNoHash = consumeOpenAppParams({
    location: { hash: '', pathname: '/open-app', search: '?gate=Main' },
    history: {
      replaceState: (_data, _unused, url) => {
        noScrub.push(String(url ?? ''));
      },
    },
  });
  assert.deepEqual(outNoHash, { inviteToken: null, gateSlug: 'main' });
  assert.deepEqual(noScrub, []);
});

test('buildDoorkingDeepLink builds invite and configure deep links strictly from origin', () => {
  const origin = 'https://gate.example.com';
  const inviteToken = 'AbCdEf_0123456789-xyz';

  assert.equal(
    buildDoorkingDeepLink(origin, { inviteToken, gateSlug: 'ignored-when-invite' }),
    `doorking://invite?server=${encodeURIComponent(origin)}&token=${encodeURIComponent(inviteToken)}`,
  );

  assert.equal(
    buildDoorkingDeepLink(origin, { inviteToken: null, gateSlug: 'main-entry' }),
    `doorking://configure?server=${encodeURIComponent(origin)}&gate=main-entry`,
  );

  assert.equal(
    buildDoorkingDeepLink(origin, { inviteToken: null, gateSlug: null }),
    `doorking://configure?server=${encodeURIComponent(origin)}`,
  );
});

test('buildAndroidIntentUri builds Chrome intent URIs with com.doorking.gate and encoded fallback URL', () => {
  const origin = 'https://gate.example.com';
  const inviteToken = 'AbCdEf_0123456789-xyz';
  const playUrl = 'https://play.google.com/store/apps/details?id=com.doorking.gate';

  assert.equal(
    buildAndroidIntentUri(origin, { inviteToken, gateSlug: null }, playUrl),
    `intent://invite?server=${encodeURIComponent(origin)}&token=${encodeURIComponent(inviteToken)}#Intent;scheme=doorking;package=com.doorking.gate;S.browser_fallback_url=${encodeURIComponent(playUrl)};end`,
  );

  const apkFallback = 'https://gate.example.com/download';
  assert.equal(
    buildAndroidIntentUri(origin, { inviteToken: null, gateSlug: 'west-gate' }, apkFallback),
    `intent://configure?server=${encodeURIComponent(origin)}&gate=west-gate#Intent;scheme=doorking;package=com.doorking.gate;S.browser_fallback_url=${encodeURIComponent(apkFallback)};end`,
  );

  assert.equal(
    buildAndroidIntentUri(
      origin,
      { inviteToken: null, gateSlug: null },
      'https://gate.example.com/',
    ),
    `intent://configure?server=${encodeURIComponent(origin)}#Intent;scheme=doorking;package=com.doorking.gate;S.browser_fallback_url=${encodeURIComponent('https://gate.example.com/')};end`,
  );
});

test('detectClientPlatform identifies android, windows, ios, and other user agents', () => {
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
    ),
    'android',
  );
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0',
    ),
    'windows',
  );
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
    ),
    'ios',
  );
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (iPad; CPU OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
    ),
    'ios',
  );
  // iPadOS desktop-mode UA with touch points vs real macOS desktop.
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
      5,
    ),
    'ios',
  );
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    ),
    'other',
  );
  assert.equal(
    detectClientPlatform(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    ),
    'other',
  );
  assert.equal(detectClientPlatform(''), 'other');
});

test('path, app URL, and Android fallback helpers enforce safe URLs and fallback precedence', () => {
  assert.equal(isOpenAppPath('/open-app'), true);
  assert.equal(isOpenAppPath('/open-app/'), true);
  assert.equal(isOpenAppPath('/'), false);
  assert.equal(isOpenAppPath('/open-app/extra'), false);

  assert.equal(buildWebContinuePath('AbCdEf_0123456789'), '/#invite=AbCdEf_0123456789');
  assert.equal(buildWebContinuePath(null), '/');

  const origin = 'https://gate.example.com';
  assert.equal(resolveAppUrl(origin, '/download'), 'https://gate.example.com/download');
  assert.equal(
    resolveAppUrl(origin, 'https://play.google.com/store/apps/details?id=com.doorking.gate'),
    'https://play.google.com/store/apps/details?id=com.doorking.gate',
  );
  assert.equal(resolveAppUrl(origin, '//evil.example/apk'), '');
  assert.equal(resolveAppUrl(origin, 'javascript:alert(1)'), '');
  assert.equal(resolveAppUrl(origin, ''), '');

  // Precedence: androidPlayUrl -> origin + androidDownloadUrl -> webUrl
  assert.equal(
    resolveAndroidFallbackUrl(
      origin,
      {
        ...DEFAULT_APP_DOWNLOAD_LINKS,
        androidPlayUrl: 'https://play.google.com/store/apps/details?id=com.doorking.gate',
        androidDownloadUrl: '/download',
      },
      'AbCdEf_0123456789',
      null,
    ),
    'https://play.google.com/store/apps/details?id=com.doorking.gate',
  );
  assert.equal(
    resolveAndroidFallbackUrl(origin, DEFAULT_APP_DOWNLOAD_LINKS, 'AbCdEf_0123456789', null),
    'https://gate.example.com/download',
  );
  assert.equal(
    resolveAndroidFallbackUrl(
      origin,
      {
        androidPlayUrl: '',
        androidDownloadUrl: '',
        windowsStoreUrl: '',
        windowsDownloadUrl: '',
      },
      'AbCdEf_0123456789',
      null,
    ),
    'https://gate.example.com/#invite=AbCdEf_0123456789',
  );
  assert.equal(
    resolveAndroidFallbackUrl(
      origin,
      {
        androidPlayUrl: '',
        androidDownloadUrl: '',
        windowsStoreUrl: '',
        windowsDownloadUrl: '',
      },
      null,
      null,
    ),
    'https://gate.example.com/',
  );
  assert.equal(
    resolveAndroidFallbackUrl(
      origin,
      {
        androidPlayUrl: '',
        androidDownloadUrl: '',
        windowsStoreUrl: '',
        windowsDownloadUrl: '',
      },
      null,
      'west-gate',
    ),
    'https://gate.example.com/?gate=west-gate',
  );
  assert.equal(
    resolveAndroidFallbackUrl(
      origin,
      {
        androidPlayUrl: '',
        androidDownloadUrl: '',
        windowsStoreUrl: '',
        windowsDownloadUrl: '',
      },
      'AbCdEf_0123456789',
      'west-gate',
    ),
    'https://gate.example.com/?gate=west-gate#invite=AbCdEf_0123456789',
  );
});

test('resolveBootstrapPath runs launcher capture instead of consumeInitialHash and preserves gateSlug fallback', () => {
  const token = 'InviteToken_9876543210';
  const loc = {
    pathname: '/open-app',
    search: '?gate=West-Gate',
    hash: `#invite=${token}`,
  };
  const replaced: string[] = [];
  const history = {
    replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => {
      const next = String(url ?? '');
      replaced.push(next);
      const qIdx = next.indexOf('?');
      const hIdx = next.indexOf('#');
      loc.pathname = next.slice(0, qIdx !== -1 ? qIdx : hIdx !== -1 ? hIdx : next.length);
      loc.search = qIdx !== -1 ? next.slice(qIdx, hIdx !== -1 ? hIdx : next.length) : '';
      loc.hash = hIdx !== -1 ? next.slice(hIdx) : '';
    },
  };

  let mainHashCalled = false;
  const captured = resolveBootstrapPath(
    loc.pathname,
    () => consumeOpenAppParams({ location: loc, history }),
    () => {
      mainHashCalled = true;
      consumeInitialHash({ location: loc, history });
    },
  );
  assert.equal(mainHashCalled, false);
  assert.deepEqual(captured, { inviteToken: token, gateSlug: 'west-gate' });
  assert.deepEqual(replaced, ['/open-app?gate=West-Gate']);
  assert.equal(loc.hash, '');

  // Calling consumeInitialHash afterwards never steals the scrubbed #invite= fragment.
  const mainHash = consumeInitialHash({ location: loc, history });
  assert.equal(mainHash.link, null);

  // Reversing the order on a fresh /open-app URL would let consumeInitialHash steal #invite=.
  const reversedLoc = {
    pathname: '/open-app',
    search: '?gate=West-Gate',
    hash: `#invite=${token}`,
  };
  const reversedHistory = {
    replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => {
      const next = String(url ?? '');
      const hIdx = next.indexOf('#');
      reversedLoc.hash = hIdx !== -1 ? next.slice(hIdx) : '';
    },
  };
  assert.equal(
    consumeInitialHash({ location: reversedLoc, history: reversedHistory }).link?.token,
    token,
  );
  assert.equal(
    consumeOpenAppParams({ location: reversedLoc, history: reversedHistory }).inviteToken,
    null,
  );

  const origin = 'https://gate.example.com';
  const fallback = resolveAndroidFallbackUrl(
    origin,
    { androidPlayUrl: '', androidDownloadUrl: '', windowsStoreUrl: '', windowsDownloadUrl: '' },
    captured.inviteToken,
    captured.gateSlug,
  );
  assert.equal(fallback, `${origin}/?gate=west-gate#invite=${token}`);
  assert.ok(
    buildAndroidIntentUri(origin, captured, fallback).includes(
      `S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
    ),
  );
});
