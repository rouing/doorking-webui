import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import type * as GateCustomDomainCardModule from '../src/settings/GateCustomDomainCard.tsx';
import type * as GateEmailCardModule from '../src/settings/GateEmailCard.tsx';
import type * as DkCloudSectionModule from '../src/settings/gate-access/DkCloudSection.tsx';

const root = fileURLToPath(new URL('..', import.meta.url));

async function loadModules() {
  const server = await createServer({
    configFile: false,
    root,
    envDir: false,
    appType: 'custom',
    server: { middlewareMode: true, watch: null, ws: false, hmr: false },
    optimizeDeps: { noDiscovery: true },
    ssr: { noExternal: ['material'] },
    plugins: [
      {
        name: 'test-viewport',
        load(id) {
          if (id === join(root, 'src/phone.ts')) {
            return 'export const usePhone = () => false;';
          }
          return undefined;
        },
      },
    ],
  });
  const emailMod = (await server.ssrLoadModule(
    '/src/settings/GateEmailCard.tsx',
  )) as typeof GateEmailCardModule;
  const domainMod = (await server.ssrLoadModule(
    '/src/settings/GateCustomDomainCard.tsx',
  )) as typeof GateCustomDomainCardModule;
  const dkCloudMod = (await server.ssrLoadModule(
    '/src/settings/gate-access/DkCloudSection.tsx',
  )) as typeof DkCloudSectionModule;
  return { server, emailMod, domainMod, dkCloudMod };
}

test('email, domain, and DK Cloud dormancy helpers format preserved values without secrets', async (t) => {
  const { server, emailMod, domainMod, dkCloudMod } = await loadModules();
  t.after(() => server.close());

  const { hasSavedCustomEmailSettings, formatDormantSmtpDetails, buildDormantSmtpNoteProps } =
    emailMod;
  const { formatDormantDomainMessage } = domainMod;
  const { formatDormantDkCloudMessage } = dkCloudMod;

  assert.equal(hasSavedCustomEmailSettings(null), false);
  assert.equal(
    hasSavedCustomEmailSettings({
      mode: 'default',
      fromName: '',
      replyTo: '',
      smtp: null,
    }),
    false,
  );
  assert.equal(
    hasSavedCustomEmailSettings({
      mode: 'default',
      fromName: '',
      replyTo: '',
      smtp: {
        host: 'smtp.example.com',
        port: 587,
        security: 'starttls',
        username: 'gate@example.com',
        hasPassword: true,
        fromAddress: 'gate@example.com',
      },
    }),
    true,
  );

  const smtp = {
    host: 'smtp.example.com',
    port: 587,
    security: 'starttls' as const,
    username: 'gate@example.com',
    hasPassword: true,
    fromAddress: 'gate@example.com',
  };
  const smtpDetails = formatDormantSmtpDetails(smtp);
  assert.equal(smtpDetails, 'smtp.example.com:587, from gate@example.com');
  assert.doesNotMatch(smtpDetails, /password/i);

  // Real GET /email note omits host/port/fromAddress; title must still show them alongside notes.
  const apiNote = {
    scope: 'email' as const,
    code: 'MODE_INACTIVE' as const,
    key: 'smtp',
    label: 'Custom SMTP',
    message:
      'Saved custom SMTP settings are paused while Platform default is active. Use Reset to remove them.',
  };
  const withApiNote = buildDormantSmtpNoteProps({ smtp, notes: [apiNote] });
  assert.ok(withApiNote);
  assert.match(withApiNote.title, /smtp\.example\.com:587/);
  assert.match(withApiNote.title, /gate@example\.com/);
  assert.deepEqual(withApiNote.notes, [apiNote]);
  assert.equal(withApiNote.message, undefined);

  // Local toggle to default before saving (no API notes yet) keeps details + fallback message.
  const withoutApiNote = buildDormantSmtpNoteProps({ smtp, notes: [] });
  assert.ok(withoutApiNote);
  assert.match(withoutApiNote.title, /smtp\.example\.com:587/);
  assert.match(withoutApiNote.title, /gate@example\.com/);
  assert.equal(withoutApiNote.notes, undefined);
  assert.match(withoutApiNote.message ?? '', /preserved/i);

  const verifiedDomainMsg = formatDormantDomainMessage({
    domain: 'gate.example.com',
    status: 'verified',
  });
  assert.match(verifiedDomainMsg, /gate\.example\.com/);
  assert.match(verifiedDomainMsg, /verified/i);
  assert.match(verifiedDomainMsg, /preserved/i);

  const pendingDomainMsg = formatDormantDomainMessage({
    domain: 'pending.example.com',
    status: 'pending',
  });
  assert.match(pendingDomainMsg, /pending\.example\.com/);
  assert.match(pendingDomainMsg, /pending DNS verification/i);

  assert.equal(
    formatDormantDkCloudMessage('sys-123', {}),
    'Saving removes the DK Cloud binding for entry system sys-123.',
  );

  assert.equal(
    formatDormantDkCloudMessage('sys-123', { leavingSupportedConnType: true }),
    'This connection type does not support DK Cloud. Saving turns DK Cloud off and removes the DK Cloud binding for entry system sys-123.',
  );

  assert.equal(
    formatDormantDkCloudMessage('sys-123', { serverDisabled: true }),
    'Stored DK Cloud entry system sys-123 is preserved and not in use while DK Cloud is turned off on this server.',
  );
});
