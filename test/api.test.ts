import assert from 'node:assert/strict';
import test from 'node:test';
import {
  api,
  ApiError,
  consumeInitialHash,
  fetchGithubBridgeAppBinary,
  formatSocialLinkedNotice,
  getBridgeE220Config,
  getPendingBridgeStatus,
  mapSocialError,
  mapSsoError,
  onSignedOut,
  onStepUp,
  setBridgeE220Config,
  SOCIAL_GENERIC_ERROR,
  SSO_GENERIC_ERROR,
} from '../src/api.ts';
import {
  formatProfileMismatchNotice,
  profileDiffPayload,
  removeRelayHoldRecord,
  shouldReloadLoginAfterError,
  webSerialProfilePreSavePayload,
  webSerialVerifyErrorOutcome,
} from '../src/settings/gate-login.ts';
import type { RelayHold } from '../src/types.ts';

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function withMockFetch(
  handler: (url: string, init: RequestInit | undefined) => Promise<Response> | Response,
  fn: () => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  };
  return fn().finally(() => {
    globalThis.fetch = originalFetch;
    onSignedOut(() => {});
    onStepUp(() => Promise.resolve(false));
  });
}

test('api invokes onSignedOut on 401 except POST /api/session, and on 403 mustChangePassword', async () => {
  let signOutCount = 0;
  await withMockFetch(
    (url, init) => {
      if (url === '/api/session' && init?.method === 'POST')
        return jsonResponse(401, { error: 'Wrong password' });
      if (url === '/api/gates') return jsonResponse(401, { error: 'Session expired' });
      if (url === '/api/me')
        return jsonResponse(403, { error: 'Password change required', mustChangePassword: true });
      return jsonResponse(200, { ok: true });
    },
    async () => {
      onSignedOut(() => {
        signOutCount++;
      });

      await assert.rejects(
        () => api('POST', '/api/session', { username: 'alice', password: 'bad' }),
        (err: unknown) =>
          err instanceof ApiError && err.status === 401 && err.message === 'Wrong password',
      );
      assert.equal(signOutCount, 0);

      await assert.rejects(
        () => api('GET', '/api/gates'),
        (err: unknown) =>
          err instanceof ApiError && err.status === 401 && err.message === 'Session expired',
      );
      assert.equal(signOutCount, 1);

      await assert.rejects(
        () => api('GET', '/api/me'),
        (err: unknown) =>
          err instanceof ApiError && err.status === 403 && err.body.mustChangePassword === true,
      );
      assert.equal(signOutCount, 2);
    },
  );
});

test('api deduplicates concurrent 403 stepUp prompts and retries each request at most once', async () => {
  let stepUpCalls = 0;
  let resolveStepUp!: (ok: boolean) => void;
  const attempts = new Map<string, number>();

  await withMockFetch(
    (url) => {
      const count = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, count);
      if (url === '/api/always-stepup') {
        return jsonResponse(403, { error: 'Confirm with passkey', stepUp: true, hasPasskey: true });
      }
      if (count === 1) {
        return jsonResponse(403, { error: 'Passkey required', stepUp: true, hasPasskey: true });
      }
      return jsonResponse(200, { url, attempt: count });
    },
    async () => {
      onStepUp(() => {
        stepUpCalls++;
        return new Promise<boolean>((resolve) => {
          resolveStepUp = resolve;
        });
      });

      const p1 = api<{ url: string; attempt: number }>('POST', '/api/action-a', { a: 1 });
      const p2 = api<{ url: string; attempt: number }>('POST', '/api/action-b', { b: 2 });

      // Wait a tick so both requests hit 403 and join the single in-flight stepping promise.
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(stepUpCalls, 1);

      resolveStepUp(true);
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.deepEqual(r1, { url: '/api/action-a', attempt: 2 });
      assert.deepEqual(r2, { url: '/api/action-b', attempt: 2 });
      assert.equal(stepUpCalls, 1);

      // A request that still returns 403 { stepUp: true } on retry must not loop or re-prompt.
      onStepUp(() => {
        stepUpCalls++;
        return Promise.resolve(true);
      });
      await assert.rejects(
        () => api('POST', '/api/always-stepup', {}),
        (err: unknown) =>
          err instanceof ApiError && err.status === 403 && err.message === 'Confirm with passkey',
      );
      assert.equal(stepUpCalls, 2);
      assert.equal(attempts.get('/api/always-stepup'), 2);
    },
  );
});

test('api clears stepping promise on cancel, unmount cleanup, or rejection so later step-up prompts recover', async () => {
  let stepUpCalls = 0;
  let pendingResolve: ((ok: boolean) => void) | null = null;
  let succeedAfterStepUp = false;

  await withMockFetch(
    () => {
      if (succeedAfterStepUp) return jsonResponse(200, { ok: true });
      return jsonResponse(403, { error: 'Passkey needed', stepUp: true, hasPasskey: true });
    },
    async () => {
      // Simulate StepUpDialog mount registering onStepUp and holding resolve in a ref.
      onStepUp(
        () =>
          new Promise<boolean>((resolve) => {
            stepUpCalls++;
            pendingResolve = resolve;
          }),
      );

      const first = api('POST', '/api/sensitive', {});
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(stepUpCalls, 1);
      assert.ok(pendingResolve);

      // Simulate StepUpDialog unmount mid-prompt (cleanup resolves false and resets handler).
      const unmountResolve = pendingResolve;
      pendingResolve = null;
      unmountResolve(false);

      await assert.rejects(
        () => first,
        (err: unknown) => err instanceof ApiError && err.status === 403,
      );

      // Subsequent step-up after remount must NOT be stuck on the previous promise.
      onStepUp(() => {
        stepUpCalls++;
        succeedAfterStepUp = true;
        return Promise.resolve(true);
      });
      const second = await api<{ ok: boolean }>('POST', '/api/sensitive', {});
      assert.deepEqual(second, { ok: true });
      assert.equal(stepUpCalls, 2);

      // Even if a stepUp handler rejects unexpectedly, stepping clears and throws ApiError(403).
      succeedAfterStepUp = false;
      onStepUp(() => {
        stepUpCalls++;
        return Promise.reject(new Error('Dialog crashed'));
      });
      await assert.rejects(
        () => api('POST', '/api/sensitive', {}),
        (err: unknown) => err instanceof ApiError && err.status === 403,
      );
      assert.equal(stepUpCalls, 3);

      onStepUp(() => {
        stepUpCalls++;
        succeedAfterStepUp = true;
        return Promise.resolve(true);
      });
      const third = await api<{ ok: boolean }>('POST', '/api/sensitive', {});
      assert.deepEqual(third, { ok: true });
      assert.equal(stepUpCalls, 4);
    },
  );
});

test('consumeInitialHash parses one-time link/approval/SSO hashes and scrubs URL history', () => {
  const mkEnv = (hash: string, opts?: { throwStorage?: boolean }) => {
    const replaced: string[] = [];
    const stored = new Map<string, string>();
    const env = {
      location: { hash, pathname: '/app', search: '?gate=1' },
      history: {
        replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => {
          replaced.push(String(url ?? ''));
        },
      },
      storage: {
        setItem: (key: string, value: string) => {
          if (opts?.throwStorage) throw new Error('QuotaExceededError');
          stored.set(key, value);
        },
      },
      approvalKey: 'dk-approve',
    };
    return { env, replaced, stored };
  };

  // Email links (#verify, #reset, #invite)
  for (const kind of ['verify', 'reset', 'invite'] as const) {
    const { env, replaced } = mkEnv(`#${kind}=AbC_123-xyz`);
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: { kind, token: 'AbC_123-xyz' },
      ssoNotice: null,
      socialNotice: null,
      approvalNotice: false,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }

  // Device approval code (#approve) stored and scrubbed, including when storage throws
  {
    const { env, replaced, stored } = mkEnv('#approve=ABCD-EFGH');
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: null,
      socialNotice: null,
      approvalNotice: true,
    });
    assert.equal(stored.get('dk-approve'), 'ABCD-EFGH');
    assert.deepEqual(replaced, ['/app?gate=1']);
  }
  {
    const { env, replaced } = mkEnv('#approve=ABCD-EFGH', { throwStorage: true });
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: null,
      socialNotice: null,
      approvalNotice: true,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }

  // SSO linked (#sso=) and SSO error (#sso-error=)
  {
    const { env, replaced } = mkEnv('#sso=linked');
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: { ok: true, text: 'The sign-in was linked to your account.' },
      socialNotice: null,
      approvalNotice: false,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }
  {
    const { env, replaced } = mkEnv('#sso-error=Link%20expired%20or%20was%20already%20used');
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: {
        ok: false,
        text: 'This sign-in link has expired or was already used. Please try signing in again.',
      },
      socialNotice: null,
      approvalNotice: false,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }

  // Social login error (#social-error=), link error (#social-link-error=), and link success (#social-linked=)
  {
    const { env, replaced } = mkEnv(
      '#social-error=Social%20sign-in%20is%20not%20enabled%20for%20this%20gate.',
    );
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: null,
      socialNotice: {
        ok: false,
        scope: 'auth',
        text: 'Social sign-in is not enabled for this gate.',
      },
      approvalNotice: false,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }
  {
    const { env, replaced } = mkEnv(
      '#social-link-error=This%20Google%20account%20is%20already%20linked%20to%20another%20user.',
    );
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: null,
      socialNotice: {
        ok: false,
        scope: 'link',
        text: 'This social account is already linked to another DoorKing user.',
      },
      approvalNotice: false,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }
  {
    const { env, replaced } = mkEnv('#social-linked=google');
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: null,
      socialNotice: { ok: true, scope: 'link', text: 'Google was linked to your account.' },
      approvalNotice: false,
    });
    assert.deepEqual(replaced, ['/app?gate=1']);
  }

  // Unrelated or malformed hashes are ignored without calling replaceState
  for (const hash of ['', '#section', '#verify=bad!chars', '#approve=short']) {
    const { env, replaced } = mkEnv(hash);
    const out = consumeInitialHash(env);
    assert.deepEqual(out, {
      link: null,
      ssoNotice: null,
      socialNotice: null,
      approvalNotice: false,
    });
    assert.deepEqual(replaced, []);
  }
});

test('mapSocialError and formatSocialLinkedNotice map allowlisted messages without echoing untrusted text', () => {
  assert.equal(
    mapSocialError('This%20email%20belongs%20to%20a%20staff%20account'),
    'This email belongs to an account that manages gates as staff. Sign in with your password, passkey, or staff SSO and link this social login in Account Settings.',
  );
  assert.equal(
    mapSocialError('No%20Resident%20Portal%20account%20linked%20to%20this%20login'),
    'No Resident Portal account is linked to this social login. Accept your community invitation link or sign in with your password and link it in Account Settings.',
  );
  assert.equal(mapSocialError(''), SOCIAL_GENERIC_ERROR);
  assert.equal(mapSocialError('%E0%A4%A'), SOCIAL_GENERIC_ERROR);
  assert.equal(mapSocialError('Visit%20evil.example%20to%20reset'), SOCIAL_GENERIC_ERROR);

  assert.equal(formatSocialLinkedNotice('microsoft'), 'Microsoft was linked to your account.');
  assert.equal(formatSocialLinkedNotice('apple'), 'Apple was linked to your account.');
  assert.equal(formatSocialLinkedNotice('facebook'), 'Facebook was linked to your account.');
  assert.equal(formatSocialLinkedNotice('linkedin'), 'LinkedIn was linked to your account.');
  assert.equal(
    formatSocialLinkedNotice('evil.example'),
    'Social sign-in was linked to your account.',
  );
});

test('mapSsoError maps allowlisted reasons and never echoes arbitrary attacker-controlled text', () => {
  assert.equal(
    mapSsoError('This%20account%20is%20already%20linked%20to%20another%20user'),
    'This work account is already linked to another DoorKing user.',
  );
  assert.equal(
    mapSsoError('No%20account%20for%20alice@example.com'),
    'No DoorKing account is linked to this work account. Ask a gate admin to invite you or link it in User Settings.',
  );
  assert.equal(
    mapSsoError('Not%20supported%20for%20Resident%20Portal'),
    'Single sign-on is not available for Resident Portal accounts.',
  );
  assert.equal(mapSsoError(''), SSO_GENERIC_ERROR);
  assert.equal(mapSsoError('%20%20'), SSO_GENERIC_ERROR);
  assert.equal(mapSsoError('%E0%A4%A'), SSO_GENERIC_ERROR);
  assert.equal(mapSsoError('Call%20support%20at%20evil.example%20immediately'), SSO_GENERIC_ERROR);
});

test('getPendingBridgeStatus requests encoded gatePhone and deviceId and returns status payload', async () => {
  let requestedUrl = '';
  let requestedMethod = '';
  await withMockFetch(
    (url, init) => {
      requestedUrl = url;
      requestedMethod = init?.method ?? '';
      return jsonResponse(200, {
        deviceId: '0123456789abcdef',
        ready: true,
        alreadyRegistered: false,
        boardVariant: 'p4-wifi6',
        firmware: '1.16.0',
      });
    },
    async () => {
      const status = await getPendingBridgeStatus('555-0100', '0123456789abcdef');
      assert.equal(requestedMethod, 'GET');
      assert.equal(requestedUrl, '/api/gates/555-0100/bridges/pending/0123456789abcdef');
      assert.deepEqual(status, {
        deviceId: '0123456789abcdef',
        ready: true,
        alreadyRegistered: false,
        boardVariant: 'p4-wifi6',
        firmware: '1.16.0',
      });
    },
  );
});

test('fetchGithubBridgeAppBinary fetches app-bin with variant/version and reads X-Bridge-* headers', async () => {
  let requestedUrl = '';
  const payload = new Uint8Array([0xe9, 0x01, 0x02, 0x03]);
  await withMockFetch(
    (url) => {
      requestedUrl = url;
      return new Response(payload, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="dks-bridge-p4-wifi6-v1.18.0.bin"',
          'X-Bridge-Version': '1.18.0',
          'X-Bridge-Sha256': 'deadbeef01234567',
        },
      });
    },
    async () => {
      const res = await fetchGithubBridgeAppBinary('555-0100', 'p4-wifi6', 'v1.18.0');
      assert.equal(
        requestedUrl,
        '/api/gates/555-0100/bridges/github-ota/app-bin?variant=p4-wifi6&version=v1.18.0',
      );
      assert.deepEqual(res.bytes, payload);
      assert.equal(res.version, '1.18.0');
      assert.equal(res.sha256, 'deadbeef01234567');
      assert.equal(res.filename, 'dks-bridge-p4-wifi6-v1.18.0.bin');
    },
  );
});

test('getBridgeE220Config and setBridgeE220Config hit /admin/e220 with step-up retry', async () => {
  const calls: Array<{ method: string; url: string; body: string | undefined }> = [];
  let putAttempts = 0;
  const sampleConfig = {
    address: 0,
    baudIdx: 4,
    parityIdx: 0,
    airRateIdx: 5,
    packetSizeIdx: 0,
    channelRssi: false,
    powerIdx: 0,
    channel: 23,
    rssiByte: false,
    fixedMode: false,
    lbt: false,
    worTx: false,
    worCycleIdx: 3,
    keySet: false,
    verMajor: 1,
    verMinor: 2,
    bandCode: 433,
    capDbm: 22,
    fwCode: 10,
    devType: 220,
    freqKhz: 433125,
  };
  await withMockFetch(
    (url, init) => {
      calls.push({
        method: init?.method ?? 'GET',
        url,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (init?.method === 'PUT') {
        putAttempts++;
        if (putAttempts === 1)
          return jsonResponse(403, { error: 'Passkey required', stepUp: true });
      }
      return jsonResponse(200, { e220: sampleConfig });
    },
    async () => {
      onStepUp(() => Promise.resolve(true));
      const cfg = await getBridgeE220Config('555-0100', 'bridge-1');
      assert.equal(cfg.freqKhz, 433125);

      const saved = await setBridgeE220Config('555-0100', 'bridge-1', {
        address: 1,
        baudIdx: 4,
        parityIdx: 0,
        airRateIdx: 5,
        packetSizeIdx: 0,
        channelRssi: false,
        powerIdx: 0,
        channel: 24,
        rssiByte: false,
        fixedMode: false,
        lbt: false,
        worTx: false,
        worCycleIdx: 3,
        key: 1234,
      });
      assert.equal(saved.channel, 23);
      assert.equal(calls[0]?.method, 'GET');
      assert.equal(calls[0]?.url, '/api/gates/555-0100/bridges/bridge-1/admin/e220');
      assert.equal(calls[1]?.method, 'PUT');
      assert.equal(calls[1]?.url, '/api/gates/555-0100/bridges/bridge-1/admin/e220');
      assert.equal(calls[2]?.method, 'PUT');
      assert.equal(putAttempts, 2);
    },
  );
});

test('profileDiffPayload emits only changed keys, clears revision when model cleared, and omits memPlus when unsupported', () => {
  assert.deepEqual(
    profileDiffPayload(
      { boardModel: '1834', boardRevision: 'E', memPlus: null },
      { boardModel: '1834', boardRevision: 'E', memPlus: 'Y' },
      false,
    ),
    {},
  );
  assert.deepEqual(
    profileDiffPayload(
      { boardModel: '1834', boardRevision: 'E', memPlus: null },
      { boardModel: null, boardRevision: 'E', memPlus: null },
      false,
    ),
    { boardModel: null, boardRevision: null },
  );
  assert.deepEqual(
    profileDiffPayload(
      { boardModel: '1803PC', boardRevision: 'A', memPlus: 'N' },
      { boardModel: '1803PC', boardRevision: 'A', memPlus: 'Y' },
      true,
    ),
    { memPlus: 'Y' },
  );
  assert.deepEqual(
    profileDiffPayload(
      { boardModel: '1803PC', boardRevision: 'A', memPlus: 'N' },
      { boardModel: '1803PC', boardRevision: 'A', memPlus: null },
      false,
    ),
    {},
  );
});

test('webSerialProfilePreSavePayload sends profile-only fields and includes serialBaud only when stored local_serial baud changed', () => {
  assert.equal(
    webSerialProfilePreSavePayload(
      {
        boardModel: '1834',
        boardRevision: 'E',
        memPlus: null,
        connType: 'local_serial',
        serialBaud: 19200,
      },
      { boardModel: '1834', boardRevision: 'E', memPlus: null, serialBaud: 9600 },
      false,
    ),
    null,
  );
  assert.deepEqual(
    webSerialProfilePreSavePayload(
      {
        boardModel: '1834',
        boardRevision: 'E',
        memPlus: null,
        connType: 'local_serial',
        serialBaud: 19200,
      },
      { boardModel: '1835', boardRevision: 'E', memPlus: null, serialBaud: 9600 },
      false,
    ),
    { boardModel: '1835', serialBaud: 9600 },
  );
  assert.deepEqual(
    webSerialProfilePreSavePayload(
      {
        boardModel: '1834',
        boardRevision: 'E',
        memPlus: null,
        connType: 'dks_cellular',
        serialBaud: 19200,
      },
      { boardModel: '1835', boardRevision: 'E', memPlus: null, serialBaud: 9600 },
      false,
    ),
    { boardModel: '1835' },
  );
  const payload = webSerialProfilePreSavePayload(
    {
      boardModel: '1803PC',
      boardRevision: null,
      memPlus: 'N',
      connType: 'local_serial',
      serialBaud: 9600,
    },
    { boardModel: '1803PC', boardRevision: 'B', memPlus: 'Y', serialBaud: 9600 },
    true,
  );
  assert.deepEqual(payload, { boardRevision: 'B', memPlus: 'Y' });
  assert.equal('masterCode' in payload, false);
  assert.equal('connType' in payload, false);
});

test('removeRelayHoldRecord calls DELETE /relays/{relay}/hold-record and returns updated holds', async () => {
  const calls: { method: string; path: string }[] = [];
  const remaining: RelayHold[] = [
    {
      phone: '5550100',
      relay: 2,
      releaseAt: '2026-12-01T01:00:00.000Z',
      setBy: 'alice',
      createdAt: '2026-12-01T00:00:00.000Z',
      attempts: 0,
      lastError: null,
    },
  ];
  const fakeGapi = <T = unknown>(method: string, path: string): Promise<T> => {
    calls.push({ method, path });
    return Promise.resolve({ relayHolds: remaining } as T);
  };
  const result = await removeRelayHoldRecord(fakeGapi, 1);
  assert.deepEqual(calls, [{ method: 'DELETE', path: '/relays/1/hold-record' }]);
  assert.deepEqual(result, remaining);

  const empty = await removeRelayHoldRecord(<T = unknown>() => Promise.resolve({} as T), 0);
  assert.deepEqual(empty, []);
});

test('shouldReloadLoginAfterError reloads on 409 for save and 404 for removeHold', () => {
  assert.equal(shouldReloadLoginAfterError(new ApiError('Conflict', 409, {}), 'save'), true);
  assert.equal(shouldReloadLoginAfterError(new ApiError('Not found', 404, {}), 'save'), false);
  assert.equal(shouldReloadLoginAfterError(new ApiError('Not found', 404, {}), 'removeHold'), true);
  assert.equal(shouldReloadLoginAfterError(new ApiError('Busy', 409, {}), 'removeHold'), false);
  assert.equal(shouldReloadLoginAfterError(new Error('network'), 'save'), false);
});

test('formatProfileMismatchNotice describes last pull report for series30 model and series4e MemPLUS without decoding chip', () => {
  assert.equal(formatProfileMismatchNotice('series30', { state: 'ok', chip: 1 }), null);
  assert.equal(formatProfileMismatchNotice('series30', { state: 'unknown', chip: null }), null);

  const notice30 = formatProfileMismatchNotice('series30', { state: 'mismatch', chip: 0x05 });
  assert.ok(notice30?.toLowerCase().includes('the last pull reports'));
  assert.ok(notice30?.includes('board model'));
  assert.equal(notice30?.toLowerCase().includes('the board has'), false);
  assert.equal(notice30?.includes('5'), false);

  const notice4e = formatProfileMismatchNotice('series4e', { state: 'mismatch', chip: 0x09 });
  assert.ok(notice4e?.toLowerCase().includes('the last pull reports'));
  assert.ok(notice4e?.includes('MemPLUS'));
  assert.equal(notice4e?.toLowerCase().includes('the board has'), false);
  assert.equal(notice4e?.includes('9'), false);
});

test('webSerialVerifyErrorOutcome reports saved profile and reloads login + session on verify failure', () => {
  assert.deepEqual(webSerialVerifyErrorOutcome(new Error('serial timeout'), true, false), {
    message: 'Board profile saved; master code not verified: serial timeout',
    reloadLogin: true,
    notifyChange: true,
  });
  assert.deepEqual(webSerialVerifyErrorOutcome(new Error('aborted'), true, true), {
    message: 'Board profile saved; verification cancelled.',
    reloadLogin: true,
    notifyChange: true,
  });
  const notFoundErr = Object.assign(new Error('No port selected'), { name: 'NotFoundError' });
  assert.deepEqual(webSerialVerifyErrorOutcome(notFoundErr, true, false), {
    message: 'Board profile saved; verification cancelled.',
    reloadLogin: true,
    notifyChange: true,
  });
  assert.deepEqual(webSerialVerifyErrorOutcome(new Error('serial timeout'), false, false), {
    message: 'Not saved: serial timeout',
    reloadLogin: false,
    notifyChange: false,
  });
  assert.deepEqual(webSerialVerifyErrorOutcome(new ApiError('Conflict', 409, {}), false, false), {
    message: 'Not saved: Conflict',
    reloadLogin: true,
    notifyChange: false,
  });
  assert.deepEqual(webSerialVerifyErrorOutcome(new Error('aborted'), false, true), {
    message: 'Verification cancelled.',
    reloadLogin: false,
    notifyChange: false,
  });
});
