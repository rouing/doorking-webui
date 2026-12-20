import type { FormEvent } from 'react';
import {
  Button,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import type {
  BridgeBoardVariant,
  BridgeDeviceInfo,
  BridgeOtaRelease,
  BridgeOtaStatus,
  GithubBridgeOtaLatest,
  GithubBridgeOtaVariant,
} from '../../types.ts';
import { formatBoardVariant, isSafeHttpsUrl } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
import { formatBytes } from './shared.ts';

interface OtaTabProps {
  effectiveBridge: BridgeDeviceInfo;
  writesDisabled: boolean;
  otaSupported: boolean;
  otaActive: boolean;
  otaReleases: BridgeOtaRelease[] | null;
  otaReleasesLoading: boolean;
  selectedReleaseId: string;
  setSelectedReleaseId: (id: string) => void;
  selectedRelease: BridgeOtaRelease | null;
  otaStatus: BridgeOtaStatus | null;
  otaBusy: boolean;
  ghLatest: GithubBridgeOtaLatest | null;
  ghLoading: boolean;
  ghImporting: boolean;
  ghVariant: GithubBridgeOtaVariant | null;
  ghDisplayVersion: string;
  ghUpdateAvailable: boolean;
  uploadVariant: BridgeBoardVariant;
  setUploadVariant: (variant: BridgeBoardVariant) => void;
  uploadVersion: string;
  setUploadVersion: (value: string) => void;
  uploadNotes: string;
  setUploadNotes: (value: string) => void;
  uploadFile: File | null;
  setUploadFile: (file: File | null) => void;
  uploadBusy: boolean;
  onRefresh: () => void;
  onStartOta: () => void;
  onAbortOta: () => void;
  onImportGithubOta: () => void;
  onUploadOtaRelease: (event: FormEvent) => void;
}

export function OtaTab({
  effectiveBridge,
  writesDisabled,
  otaSupported,
  otaActive,
  otaReleases,
  otaReleasesLoading,
  selectedReleaseId,
  setSelectedReleaseId,
  selectedRelease,
  otaStatus,
  otaBusy,
  ghLatest,
  ghLoading,
  ghImporting,
  ghVariant,
  ghDisplayVersion,
  ghUpdateAvailable,
  uploadVariant,
  setUploadVariant,
  uploadVersion,
  setUploadVersion,
  uploadNotes,
  setUploadNotes,
  uploadFile,
  setUploadFile,
  uploadBusy,
  onRefresh,
  onStartOta,
  onAbortOta,
  onImportGithubOta,
  onUploadOtaRelease,
}: OtaTabProps) {
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="body2">
          Current firmware: <strong>{effectiveBridge.firmware || 'unknown'}</strong> · Board:{' '}
          <strong>{formatBoardVariant(effectiveBridge.boardVariant)}</strong>
        </Typography>
        <Tooltip title="Refresh releases & check for updates">
          <span>
            <IconButton
              size="small"
              aria-label="Refresh releases and check for updates"
              disabled={otaReleasesLoading || ghLoading || ghImporting}
              onClick={onRefresh}
            >
              {otaReleasesLoading || ghLoading
                ? <CircularProgress size={16} />
                : <RefreshIcon fontSize="small" />}
            </IconButton>
          </span>
        </Tooltip>
      </Stack>

      {otaStatus && (
        <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="subtitle2">
                OTA {otaStatus.version ?? '—'} ({formatBoardVariant(otaStatus.boardVariant)}): {otaStatus.state}
              </Typography>
              {otaActive && (
                <Button size="small" color="error" variant="outlined" disabled={otaBusy} onClick={onAbortOta}>
                  Abort
                </Button>
              )}
            </Stack>
            <LinearProgress variant="determinate" value={Math.min(100, Math.max(0, otaStatus.percent))} />
            <Typography variant="caption" color="text.secondary">
              {otaStatus.percent}% ({formatBytes(otaStatus.bytes)} / {formatBytes(otaStatus.total)})
              {otaStatus.error ? ` · Error: ${otaStatus.error}` : ''}
            </Typography>
          </Stack>
        </Paper>
      )}

      <Stack spacing={1.5}>
        <Typography variant="subtitle2">Available releases for {formatBoardVariant(effectiveBridge.boardVariant)}</Typography>
        {otaReleases && otaReleases.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No firmware releases uploaded for {formatBoardVariant(effectiveBridge.boardVariant)}.
          </Typography>
        ) : (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
            <Field label="Release">
              <TextField
                select
                size="small"
                value={selectedReleaseId}
                disabled={otaReleasesLoading || otaBusy}
                onChange={(e) => setSelectedReleaseId(e.target.value)}
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 260 } }}
              >
                {(otaReleases ?? []).map((rel) => (
                  <MenuItem key={rel.id} value={rel.id}>
                    {rel.version} · {formatBoardVariant(rel.boardVariant)} ({formatBytes(rel.sizeBytes)})
                  </MenuItem>
                ))}
              </TextField>
            </Field>
            <Button
              size="small"
              variant="contained"
              disabled={
                !otaSupported
                || writesDisabled
                || otaBusy
                || otaActive
                || !selectedRelease
                || selectedRelease.boardVariant !== effectiveBridge.boardVariant
              }
              onClick={onStartOta}
            >
              Install update
            </Button>
          </Stack>
        )}
      </Stack>

      <Divider />

      <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
        <Stack spacing={1.25}>
          <Typography variant="subtitle2">GitHub Releases</Typography>
          {ghLatest ? (
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography variant="body2">
                  Latest on GitHub:{' '}
                  {isSafeHttpsUrl(ghLatest.releaseUrl) ? (
                    <Link href={ghLatest.releaseUrl} target="_blank" rel="noopener noreferrer">
                      v{ghDisplayVersion}
                    </Link>
                  ) : (
                    <span>v{ghDisplayVersion}</span>
                  )}
                  {ghLatest.publishedAt ? ` · ${new Date(ghLatest.publishedAt).toLocaleDateString()}` : ''}
                </Typography>
                {ghUpdateAvailable ? (
                  <Chip size="small" color="primary" label={`Newer than ${effectiveBridge.firmware}`} />
                ) : effectiveBridge.firmware ? (
                  <Chip size="small" color="success" variant="outlined" label="Up to date" />
                ) : null}
              </Stack>
              {ghVariant ? (
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  {ghVariant.alreadyImported ? (
                    <>
                      <Chip size="small" color="success" variant="outlined" label="Pulled on server" />
                      {ghVariant.releaseId && (
                        <Button
                          size="small"
                          variant={selectedReleaseId === ghVariant.releaseId ? 'text' : 'outlined'}
                          disabled={selectedReleaseId === ghVariant.releaseId}
                          onClick={() => setSelectedReleaseId(ghVariant.releaseId!)}
                        >
                          {selectedReleaseId === ghVariant.releaseId
                            ? `v${ghDisplayVersion} selected`
                            : `Select v${ghDisplayVersion}`}
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      size="small"
                      variant="contained"
                      disabled={ghImporting || ghLoading}
                      onClick={onImportGithubOta}
                    >
                      {ghImporting ? 'Pulling…' : `Pull v${ghDisplayVersion} from GitHub`}
                    </Button>
                  )}
                  <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {ghVariant.filename} ({formatBytes(ghVariant.size)})
                  </Typography>
                </Stack>
              ) : (
                <Typography variant="caption" color="text.secondary">
                  No asset for {formatBoardVariant(effectiveBridge.boardVariant)} in this release.
                </Typography>
              )}
            </Stack>
          ) : (
            <Typography variant="caption" color="text.secondary">
              {ghLoading
                ? 'Checking GitHub for the latest bridge firmware release…'
                : 'GitHub release info unavailable. Click the refresh icon above to query GitHub.'}
            </Typography>
          )}
        </Stack>
      </Paper>

      <Divider />

      <form onSubmit={onUploadOtaRelease} autoComplete="off">
        <Stack spacing={1.5}>
          <Typography variant="subtitle2">Upload firmware release (.bin)</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
            <Field label="Board variant">
              <TextField
                select
                size="small"
                value={uploadVariant}
                disabled={uploadBusy}
                onChange={(e) => setUploadVariant(e.target.value as BridgeBoardVariant)}
                sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 170 } }}
              >
                <MenuItem value="p4-eth">ESP32-P4-ETH (p4-eth)</MenuItem>
                <MenuItem value="p4-wifi6">ESP32-P4-NANO-WIFI6-DB (p4-wifi6)</MenuItem>
                <MenuItem value="p4-nano">ESP32-P4-NANO (p4-nano)</MenuItem>
              </TextField>
            </Field>
            <Field label="Version">
              <TextField
                size="small"
                required
                placeholder="1.10.0"
                value={uploadVersion}
                disabled={uploadBusy}
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setUploadVersion(e.target.value)}
              />
            </Field>
            <Field label="Notes (optional)">
              <TextField
                size="small"
                placeholder="Release notes"
                value={uploadNotes}
                disabled={uploadBusy}
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setUploadNotes(e.target.value)}
              />
            </Field>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}>
            <Button component="label" size="small" variant="outlined" disabled={uploadBusy}>
              {uploadFile ? `${uploadFile.name} (${formatBytes(uploadFile.size)})` : 'Choose .bin file'}
              <input
                hidden
                type="file"
                accept=".bin,application/octet-stream"
                onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
              />
            </Button>
            <Button
              type="submit"
              variant="outlined"
              disabled={uploadBusy || !uploadFile || !uploadVersion.trim()}
            >
              {uploadBusy ? 'Uploading…' : 'Upload release'}
            </Button>
          </Stack>
        </Stack>
      </form>
    </Stack>
  );
}
