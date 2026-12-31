import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { components, operations } from '../src/generated/openapi.d.ts';
import type {
  BridgeCoredumpSummary,
  BridgeOtaRelease,
  GateShareInvite,
  MeProfile,
  SessionReply,
  ShareGateReply,
} from '../src/types.ts';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const webUiRoot = path.resolve(testDir, '..');
const generatedPath = path.join(webUiRoot, 'src', 'generated', 'openapi.d.ts');
const openapiPath = path.resolve(webUiRoot, '..', 'api', 'docs7', 'openapi.json');
const cliBin = path.join(webUiRoot, 'node_modules', '.bin', 'openapi-typescript');

test('generated openapi.d.ts is fresh relative to ../api/docs7/openapi.json', (t) => {
  assert.equal(existsSync(generatedPath), true, 'src/generated/openapi.d.ts must exist');
  if (!existsSync(openapiPath)) {
    if (process.env.CI) {
      assert.fail(
        'Missing ../api/docs7/openapi.json in CI; ensure CI sparse-checkouts rouing/doorking-api docs7/openapi.json.',
      );
    }
    t.skip('Sibling ../api/docs7/openapi.json is not present in standalone checkout.');
    return;
  }
  const actual = readFileSync(generatedPath, 'utf8');
  const expected = execFileSync(cliBin, [openapiPath], {
    cwd: webUiRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(
    actual,
    expected,
    'src/generated/openapi.d.ts is stale; run `npm run gen:api-types` in web-ui/.',
  );
});

test('key DTO types align with generated OpenAPI schemas', () => {
  const coredump: BridgeCoredumpSummary = { present: false, totalBytes: 0 };
  const coredumpWithSummary: BridgeCoredumpSummary = {
    present: true,
    totalBytes: 4096,
    summary: { task: 'main', pc: '0x40000000' },
  };
  assert.equal(coredump.present, false);
  assert.equal(coredumpWithSummary.summary?.task, 'main');

  const release: BridgeOtaRelease = {
    id: 'rel-1',
    version: '1.18.0',
    boardVariant: 'p4-eth',
    sha256: '0123456789abcdef'.repeat(4),
    sizeBytes: 1024,
    notes: null,
    uploadedBy: 'admin',
    createdAt: '2026-12-29T00:00:00.000Z',
    gatePhone: null,
    source: 'github',
  };
  const openApiRelease: components['schemas']['BridgeOtaRelease'] = {
    id: release.id,
    version: release.version,
    boardVariant: release.boardVariant,
    sha256: release.sha256,
    sizeBytes: release.sizeBytes,
    notes: release.notes,
    uploadedBy: release.uploadedBy,
    createdAt: release.createdAt,
    gatePhone: release.gatePhone,
    source: release.source,
  };
  assert.equal(openApiRelease.source, 'github');

  const invite: GateShareInvite = {
    id: 'inv-1',
    phone: '5550100',
    targetUsername: 'alice',
    role: 'editor',
    portalCode: null,
    invitedBy: 'owner',
    invitedByKind: 'user',
    status: 'pending',
    createdAt: '2026-12-29T00:00:00.000Z',
    expiresAt: '2027-01-05T00:00:00.000Z',
    respondedAt: null,
  };
  const shareReply: ShareGateReply = {
    users: [],
    invited: true,
    shareInvite: invite,
  };
  assert.equal(shareReply.shareInvite?.status, 'pending');

  const me: MeProfile = {
    username: 'alice',
    isServerAdmin: false,
    pendingShareInviteCount: 1,
  };
  assert.equal(me.pendingShareInviteCount, 1);

  const loggedInSessionFlag: Pick<
    Extract<SessionReply, { loggedIn: true }>,
    'isServerAdmin' | 'pendingShareInviteCount'
  > = {
    isServerAdmin: true,
    pendingShareInviteCount: 0,
  };
  assert.equal(loggedInSessionFlag.isServerAdmin, true);

  // Verify deleteMe operation schema exists in generated paths.
  type DeleteMeReq = operations['deleteMe']['requestBody']['content']['application/json'];
  const confirmBody: DeleteMeReq = { confirm: true };
  assert.equal(confirmBody.confirm, true);
});
