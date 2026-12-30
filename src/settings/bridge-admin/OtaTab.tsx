import { useId, useRef, type FormEvent } from 'react';
import {
  Button,
  Divider,
  IconButton,
  LoadingIndicator,
  Progress,
  Select,
  SelectOption,
  TextField,
  Tooltip,
} from 'material/react';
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
import { usePhone } from '../../phone.ts';
import {
  ICON_SVG,
  Inline,
  Link,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';
import { formatBytes, isBridgeBoardVariant } from './shared.ts';

interface OtaTabProps {
  effectiveBridge: BridgeDeviceInfo;
  gatePhone?: string;
  isServerAdmin?: boolean;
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
  uploadScope?: 'gate' | 'global';
  setUploadScope?: (scope: 'gate' | 'global') => void;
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
  gatePhone,
  isServerAdmin = false,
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
  uploadScope = gatePhone ? 'gate' : 'global',
  setUploadScope,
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
  const canUpload = isServerAdmin || Boolean(gatePhone);
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = phone ? 'default' : 'compact';
  const refreshTipId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const clampedPercent = otaStatus ? Math.min(100, Math.max(0, otaStatus.percent)) : 0;

  return (
    <Stack gap={16}>
      <Inline gap={8} align="center" wrap>
        <Typography as="span" variant="bodyMedium">
          Current firmware: <strong>{effectiveBridge.firmware || 'unknown'}</strong> · Board:{' '}
          <strong>{formatBoardVariant(effectiveBridge.boardVariant)}</strong>
        </Typography>
        <span id={refreshTipId} style={{ display: 'inline-flex' }}>
          <IconButton
            size="s"
            variant="standard"
            icon={ICON_SVG.refresh}
            aria-label="Refresh releases and check for updates"
            disabled={pageDisabled || otaReleasesLoading || ghLoading || ghImporting}
            onClick={onRefresh}
          />
        </span>
        <Tooltip for={refreshTipId} text="Refresh releases & check for updates" position="top" />
        {(otaReleasesLoading || ghLoading) && (
          <LoadingIndicator size={24} aria-label="Refreshing releases" />
        )}
      </Inline>

      {otaStatus && (
        <Surface level={3} radius="lg" pad={12}>
          <Stack gap={8}>
            <Inline gap={8} align="center" justify="space-between" wrap>
              <Typography as="span" variant="titleSmall">
                OTA {otaStatus.version ?? '—'} ({formatBoardVariant(otaStatus.boardVariant)}):{' '}
                {otaStatus.state}
              </Typography>
              {otaActive && (
                <Button
                  size="s"
                  variant="tonal"
                  className="dk-tone-error"
                  disabled={pageDisabled || otaBusy}
                  onClick={onAbortOta}
                >
                  Abort
                </Button>
              )}
            </Inline>
            <Progress
              key={clampedPercent === 100 ? 'complete' : 'determinate'}
              variant="linear"
              value={clampedPercent}
              max={100}
              className={clampedPercent === 100 ? 'dk-tone-success' : undefined}
              ariaLabel="Firmware OTA progress"
            />
            <Typography variant="bodySmall" tone="muted">
              {otaStatus.percent}% ({formatBytes(otaStatus.bytes)} / {formatBytes(otaStatus.total)})
              {otaStatus.error ? ` · Error: ${otaStatus.error}` : ''}
            </Typography>
          </Stack>
        </Surface>
      )}

      <Stack gap={12}>
        <Typography as="span" variant="titleSmall">
          Available releases for {formatBoardVariant(effectiveBridge.boardVariant)}
        </Typography>
        {otaReleases && otaReleases.length === 0 ? (
          <Typography variant="bodyMedium" tone="muted">
            No firmware releases uploaded for {formatBoardVariant(effectiveBridge.boardVariant)}.
          </Typography>
        ) : (
          <Inline gap={12} align="flex-end" wrap>
            <div style={{ flex: phone ? '1 1 100%' : '0 1 280px', minWidth: 0 }}>
              <Field label="Release">
                <Select
                  variant="filled"
                  density={fieldDensity}
                  aria-label="Release"
                  value={selectedReleaseId}
                  disabled={pageDisabled || otaReleasesLoading || otaBusy}
                  onChange={(e) => {
                    const next = e.detail.value;
                    if (typeof next === 'string') setSelectedReleaseId(next);
                  }}
                >
                  {(otaReleases ?? []).map((rel) => (
                    <SelectOption
                      key={rel.id}
                      value={rel.id}
                      label={`${rel.version} · ${rel.gatePhone ? 'This gate' : 'Global'} · ${formatBoardVariant(rel.boardVariant)} (${formatBytes(rel.sizeBytes)})`}
                    />
                  ))}
                </Select>
              </Field>
            </div>
            {selectedRelease && (
              <StatusChip
                size="sm"
                tone={selectedRelease.gatePhone ? 'primary' : 'neutral'}
                label={selectedRelease.gatePhone ? 'This gate' : 'Global'}
              />
            )}
            <Button
              size="s"
              variant="filled"
              disabled={
                pageDisabled ||
                !otaSupported ||
                writesDisabled ||
                otaBusy ||
                otaActive ||
                !selectedRelease ||
                selectedRelease.boardVariant !== effectiveBridge.boardVariant
              }
              onClick={onStartOta}
            >
              Install update
            </Button>
          </Inline>
        )}
      </Stack>

      <Divider />

      <Surface level={3} radius="lg" pad={12}>
        <Stack gap={10}>
          <Typography as="span" variant="titleSmall">
            GitHub Releases
          </Typography>
          {ghLatest ? (
            <Stack gap={8}>
              <Inline gap={8} align="center" wrap>
                <Typography as="span" variant="bodyMedium">
                  Latest on GitHub:{' '}
                  {isSafeHttpsUrl(ghLatest.releaseUrl) ? (
                    <Link href={ghLatest.releaseUrl} target="_blank" rel="noopener noreferrer">
                      v{ghDisplayVersion}
                    </Link>
                  ) : (
                    <span>v{ghDisplayVersion}</span>
                  )}
                  {ghLatest.publishedAt
                    ? ` · ${new Date(ghLatest.publishedAt).toLocaleDateString()}`
                    : ''}
                </Typography>
                {ghUpdateAvailable ? (
                  <StatusChip
                    size="sm"
                    tone="primary"
                    label={`Newer than ${effectiveBridge.firmware}`}
                  />
                ) : effectiveBridge.firmware ? (
                  <StatusChip size="sm" tone="success" label="Up to date" />
                ) : null}
              </Inline>
              {ghVariant ? (
                <Inline gap={8} align="center" wrap>
                  {ghVariant.alreadyImported ? (
                    <>
                      <StatusChip size="sm" tone="success" label="Pulled on server" />
                      {ghVariant.releaseId &&
                        (() => {
                          const releaseId = ghVariant.releaseId;
                          return (
                            <Button
                              size="s"
                              variant={selectedReleaseId === releaseId ? 'text' : 'tonal'}
                              disabled={pageDisabled || selectedReleaseId === releaseId}
                              onClick={() => setSelectedReleaseId(releaseId)}
                            >
                              {selectedReleaseId === releaseId
                                ? `v${ghDisplayVersion} selected`
                                : `Select v${ghDisplayVersion}`}
                            </Button>
                          );
                        })()}
                    </>
                  ) : (
                    <Button
                      size="s"
                      variant="filled"
                      disabled={pageDisabled || ghImporting || ghLoading}
                      onClick={onImportGithubOta}
                    >
                      {ghImporting ? 'Pulling…' : `Pull v${ghDisplayVersion} from GitHub`}
                    </Button>
                  )}
                  <Typography
                    as="span"
                    variant="bodySmall"
                    tone="muted"
                    style={{ overflowWrap: 'anywhere' }}
                  >
                    {ghVariant.filename} ({formatBytes(ghVariant.size)})
                  </Typography>
                </Inline>
              ) : (
                <Typography variant="bodySmall" tone="muted">
                  No asset for {formatBoardVariant(effectiveBridge.boardVariant)} in this release.
                </Typography>
              )}
            </Stack>
          ) : (
            <Typography variant="bodySmall" tone="muted">
              {ghLoading
                ? 'Checking GitHub for the latest bridge firmware release…'
                : 'GitHub release info unavailable. Click the refresh icon above to query GitHub.'}
            </Typography>
          )}
        </Stack>
      </Surface>

      {canUpload && (
        <>
          <Divider />

          <form onSubmit={onUploadOtaRelease} autoComplete="off">
            <Stack gap={12}>
              <Inline gap={8} align="center" wrap>
                <Typography as="span" variant="titleSmall">
                  Upload firmware release (.bin)
                </Typography>
                <StatusChip
                  size="sm"
                  tone={uploadScope === 'global' ? 'neutral' : 'primary'}
                  label={uploadScope === 'global' ? 'Global' : 'This gate'}
                />
              </Inline>
              <Inline gap={12} align="flex-end" wrap>
                {isServerAdmin && gatePhone && setUploadScope && (
                  <div style={{ flex: phone ? '1 1 100%' : '0 1 160px', minWidth: 0 }}>
                    <Field label="Scope">
                      <Select
                        variant="filled"
                        density={fieldDensity}
                        aria-label="Release scope"
                        value={uploadScope}
                        disabled={pageDisabled || uploadBusy}
                        onChange={(e) => {
                          const next = e.detail.value;
                          if (next === 'gate' || next === 'global') setUploadScope(next);
                        }}
                      >
                        <SelectOption value="gate" label="This gate" />
                        <SelectOption value="global" label="Global" />
                      </Select>
                    </Field>
                  </div>
                )}
                <div style={{ flex: phone ? '1 1 100%' : '0 1 220px', minWidth: 0 }}>
                  <Field label="Board variant">
                    <Select
                      variant="filled"
                      density={fieldDensity}
                      aria-label="Board variant"
                      value={uploadVariant}
                      disabled={pageDisabled || uploadBusy}
                      onChange={(e) => {
                        const next = e.detail.value;
                        if (typeof next === 'string' && isBridgeBoardVariant(next))
                          setUploadVariant(next);
                      }}
                    >
                      <SelectOption value="p4-eth" label="ESP32-P4-POE-ETH (p4-eth)" />
                      <SelectOption value="p4-wifi6" label="ESP32-P4-NANO-WIFI6-DB (p4-wifi6)" />
                      <SelectOption value="p4-nano" label="ESP32-P4-NANO (p4-nano)" />
                    </Select>
                  </Field>
                </div>
                <div style={{ flex: phone ? '1 1 100%' : '0 1 150px', minWidth: 0 }}>
                  <Field label="Version">
                    <TextField
                      variant="filled"
                      density={fieldDensity}
                      required
                      placeholder="1.10.0"
                      value={uploadVersion}
                      disabled={pageDisabled || uploadBusy}
                      aria-label="Version"
                      onInput={(e) => setUploadVersion(e.detail.value)}
                    />
                  </Field>
                </div>
                <div style={{ flex: phone ? '1 1 100%' : '1 1 200px', minWidth: 0 }}>
                  <Field label="Notes (optional)">
                    <TextField
                      variant="filled"
                      density={fieldDensity}
                      placeholder="Release notes"
                      value={uploadNotes}
                      disabled={pageDisabled || uploadBusy}
                      aria-label="Notes"
                      onInput={(e) => setUploadNotes(e.detail.value)}
                    />
                  </Field>
                </div>
              </Inline>
              <Inline gap={12} align="center" wrap>
                <input
                  ref={fileInputRef}
                  type="file"
                  style={{ display: 'none' }}
                  accept=".bin,application/octet-stream"
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                />
                <Button
                  size="s"
                  variant="tonal"
                  disabled={pageDisabled || uploadBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadFile
                    ? `${uploadFile.name} (${formatBytes(uploadFile.size)})`
                    : 'Choose .bin file'}
                </Button>
                <Button
                  type="submit"
                  variant="tonal"
                  disabled={pageDisabled || uploadBusy || !uploadFile || !uploadVersion.trim()}
                >
                  {uploadBusy ? 'Uploading…' : 'Upload release'}
                </Button>
              </Inline>
            </Stack>
          </form>
        </>
      )}
    </Stack>
  );
}
