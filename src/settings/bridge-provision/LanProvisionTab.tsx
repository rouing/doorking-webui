import type { FormEvent } from 'react';
import { Button, Checkbox, Divider, TextField } from 'material/react';
import { formatClaimCode } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import { Alert, FieldRow, ICON_SVG, Icon, Inline, Stack, Typography } from '../../ui/index.ts';

interface LanProvisionTabProps {
  effectiveBridgeUrl: string | null;
  copiedLabel: string;
  onCopy: (label: string, value: string) => void;
  lanHost: string;
  setLanHost: (value: string) => void;
  lanHandoff: { url: string; error: string };
  lanDeviceId: string;
  setLanDeviceId: (value: string) => void;
  lanName: string;
  setLanName: (value: string) => void;
  lanClaimCode: string;
  setLanClaimCode: (value: string) => void;
  lanAssign: boolean;
  setLanAssign: (value: boolean) => void;
  lanClaiming: boolean;
  onSubmitClaim: (event: FormEvent) => void;
}

export function LanProvisionTab({
  effectiveBridgeUrl,
  copiedLabel,
  onCopy,
  lanHost,
  setLanHost,
  lanHandoff,
  lanDeviceId,
  setLanDeviceId,
  lanName,
  setLanName,
  lanClaimCode,
  setLanClaimCode,
  lanAssign,
  setLanAssign,
  lanClaiming,
  onSubmitClaim,
}: LanProvisionTabProps) {
  const phone = usePhone();
  const fieldDensity = phone ? 'default' : 'compact';

  return (
    <Stack gap={16}>
      <Typography variant="bodyMedium" tone="muted">
        Open the bridge&apos;s built-in Local Setup Page over HTTP on your LAN. This works in every browser
        (including iOS Safari and Firefox) with zero Mixed Content, and runs pure-JS Security 2 on{' '}
        <code>http://</code> when the bridge is already linked.
      </Typography>

      {effectiveBridgeUrl ? (
        <Inline gap={8} align={phone ? 'stretch' : 'center'} wrap>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <TextField
              variant="filled"
              density={fieldDensity}
              label="Server Bridge URL"
              value={effectiveBridgeUrl}
              readonly
              aria-label="Server Bridge URL"
            />
          </div>
          <Button
            size="s"
            variant="outlined"
            icon={ICON_SVG.contentCopy}
            onClick={() => { onCopy('bridgeUrl', effectiveBridgeUrl); }}
            style={{ flexShrink: 0 }}
          >
            {copiedLabel === 'bridgeUrl' ? 'Copied' : 'Copy'}
          </Button>
        </Inline>
      ) : (
        <Alert severity="warning">
          This server does not have a public Bridge WebSocket URL configured (<code>transports.bridgeUrl</code>).
        </Alert>
      )}

      <Inline gap={12} align={phone ? 'stretch' : 'flex-start'} wrap>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <TextField
            variant="filled"
            density={fieldDensity}
            label="Bridge IP or .local hostname"
            placeholder="192.168.1.50 or dks-bridge-1234.local"
            value={lanHost}
            error={Boolean(lanHandoff.error)}
            supportingText={lanHandoff.error || 'Enter the bridge LAN IPv4 address or <hostname>.local.'}
            onInput={(e) => setLanHost(e.detail.value)}
          />
        </div>
        <Inline gap={8} wrap style={{ flexShrink: 0, paddingTop: phone ? 0 : 4 }}>
          {lanHandoff.url ? (
            <a
              className="dk-link-btn dk-link-btn-tonal"
              href={lanHandoff.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>Open</span>
              <Icon name="openInNew" size={16} />
            </a>
          ) : (
            <Button variant="tonal" disabled>
              Open
            </Button>
          )}
          <Button
            variant="outlined"
            icon={ICON_SVG.contentCopy}
            disabled={!lanHandoff.url}
            onClick={() => { onCopy('handoff', lanHandoff.url); }}
          >
            {copiedLabel === 'handoff' ? 'Copied' : 'Copy link'}
          </Button>
        </Inline>
      </Inline>

      <Divider />

      <form onSubmit={onSubmitClaim} autoComplete="off">
        <Stack gap={12}>
          <Typography as="span" variant="titleSmall">Register bridge to this gate</Typography>
          <Inline gap={12} align="flex-end" wrap>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 190px', minWidth: 0 }}>
              <Field label="Device ID (16 hex)">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={lanDeviceId}
                  required
                  placeholder="0123456789ABCDEF"
                  maxlength={24}
                  aria-label="Device ID"
                  onInput={(e) => setLanDeviceId(e.detail.value)}
                />
              </Field>
            </div>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 190px', minWidth: 0 }}>
              <Field label="Name">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={lanName}
                  required
                  placeholder="Main Gate Bridge"
                  maxlength={64}
                  aria-label="Name"
                  onInput={(e) => setLanName(e.detail.value)}
                />
              </Field>
            </div>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 150px', minWidth: 0 }}>
              <Field label="Claim code">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={lanClaimCode}
                  required
                  placeholder="XXXX-XXXX"
                  maxlength={9}
                  aria-label="Claim code"
                  onInput={(e) => setLanClaimCode(formatClaimCode(e.detail.value))}
                />
              </Field>
            </div>
            <Button
              type="submit"
              variant="filled"
              loading={lanClaiming}
              disabled={lanClaiming}
            >
              Register bridge
            </Button>
          </Inline>
          <FieldRow
            control={
              <Checkbox
                checked={lanAssign}
                onChange={(e) => setLanAssign(e.detail.checked)}
              />
            }
            label="Switch gate to Serial Bridge after registering"
          />
        </Stack>
      </form>
    </Stack>
  );
}
