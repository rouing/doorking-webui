import type { FormEvent } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  CircularProgress,
  Divider,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { formatClaimCode } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';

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
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        Open the bridge&apos;s built-in Local Setup Page over HTTP on your LAN. This works in every browser
        (including iOS Safari and Firefox) with zero Mixed Content, and runs pure-JS Security 2 on{' '}
        <code>http://</code> when the bridge is already linked.
      </Typography>

      {effectiveBridgeUrl ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
          <TextField
            size="small"
            label="Server Bridge URL"
            value={effectiveBridgeUrl}
            fullWidth
            slotProps={{ input: { readOnly: true } }}
          />
          <Button
            size="small"
            variant="outlined"
            startIcon={<ContentCopyIcon />}
            onClick={() => { onCopy('bridgeUrl', effectiveBridgeUrl); }}
            sx={{ flexShrink: 0 }}
          >
            {copiedLabel === 'bridgeUrl' ? 'Copied' : 'Copy'}
          </Button>
        </Stack>
      ) : (
        <Alert severity="warning">
          This server does not have a public Bridge WebSocket URL configured (`transports.bridgeUrl`).
        </Alert>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'flex-start' } }}>
        <TextField
          size="small"
          label="Bridge IP or .local hostname"
          placeholder="192.168.1.50 or dks-bridge-1234.local"
          value={lanHost}
          error={Boolean(lanHandoff.error)}
          helperText={lanHandoff.error || 'Enter the bridge LAN IPv4 address or <hostname>.local.'}
          fullWidth
          onChange={(e) => setLanHost(e.target.value)}
        />
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexShrink: 0, flexWrap: 'wrap', pt: { sm: 0.25 } }}>
          <Button
            variant="contained"
            endIcon={<OpenInNewIcon />}
            disabled={!lanHandoff.url}
            component="a"
            href={lanHandoff.url || undefined}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open
          </Button>
          <Button
            variant="outlined"
            startIcon={<ContentCopyIcon />}
            disabled={!lanHandoff.url}
            onClick={() => { onCopy('handoff', lanHandoff.url); }}
          >
            {copiedLabel === 'handoff' ? 'Copied' : 'Copy link'}
          </Button>
        </Stack>
      </Stack>

      <Divider />

      <form onSubmit={onSubmitClaim} autoComplete="off">
        <Stack spacing={1.5}>
          <Typography variant="subtitle2">Register bridge to this gate</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
            <Field label="Device ID (16 hex)">
              <TextField
                size="small"
                value={lanDeviceId}
                required
                placeholder="0123456789ABCDEF"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                slotProps={{ htmlInput: { maxLength: 24 } }}
                onChange={(e) => setLanDeviceId(e.target.value)}
              />
            </Field>
            <Field label="Name">
              <TextField
                size="small"
                value={lanName}
                required
                placeholder="Main Gate Bridge"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                slotProps={{ htmlInput: { maxLength: 64 } }}
                onChange={(e) => setLanName(e.target.value)}
              />
            </Field>
            <Field label="Claim code">
              <TextField
                size="small"
                value={lanClaimCode}
                required
                placeholder="XXXX-XXXX"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                slotProps={{ htmlInput: { maxLength: 9 } }}
                onChange={(e) => setLanClaimCode(formatClaimCode(e.target.value))}
              />
            </Field>
            <Button
              type="submit"
              variant="contained"
              disabled={lanClaiming}
              startIcon={lanClaiming ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              Register bridge
            </Button>
          </Stack>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={lanAssign}
                onChange={(e) => setLanAssign(e.target.checked)}
              />
            }
            label="Switch gate to Serial Bridge after registering"
          />
        </Stack>
      </form>
    </Stack>
  );
}
