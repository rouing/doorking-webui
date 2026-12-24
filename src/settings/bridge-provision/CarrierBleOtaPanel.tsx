import { useRef } from 'react';
import { Button, Progress, Radio, Radios } from 'material/react';
import type { BleOtaProgress } from '../../bridge/web-bluetooth.ts';
import { Inline, Stack, Surface, Typography } from '../../ui/index.ts';

interface CarrierBleOtaPanelProps {
  boardVariant: string;
  gatePhone?: string;
  busy: boolean;
  otaSource: 'github' | 'local';
  setOtaSource: (source: 'github' | 'local') => void;
  otaLocalFile: File | null;
  setOtaLocalFile: (file: File | null) => void;
  otaBusy: boolean;
  otaStage: string;
  otaProgress: BleOtaProgress | null;
  onStart: () => void;
  onAbort: () => void;
}

export function CarrierBleOtaPanel({
  boardVariant,
  gatePhone,
  busy,
  otaSource,
  setOtaSource,
  otaLocalFile,
  setOtaLocalFile,
  otaBusy,
  otaStage,
  otaProgress,
  onStart,
  onAbort,
}: CarrierBleOtaPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const progressComplete = Boolean(otaProgress && otaProgress.percent >= 100);

  return (
    <Surface level={4} radius="lg" pad={12}>
      <Stack gap={10}>
        <Typography as="span" variant="titleSmall">
          Bluetooth Firmware Update (BLE OTA)
        </Typography>
        <Radios
          value={otaSource}
          aria-label="Bluetooth firmware source"
          onChange={(e) => {
            const next = e.detail.value;
            if (next === 'github' || next === 'local') setOtaSource(next);
          }}
        >
          <Radio
            value="github"
            disabled={otaBusy || busy || !gatePhone}
            label={
              gatePhone
                ? `Latest from GitHub (${boardVariant})`
                : 'Latest from GitHub (open from a gate to fetch)'
            }
          />
          <Radio value="local" disabled={otaBusy || busy} label="Local app .bin file" />
        </Radios>

        {otaSource === 'local' && (
          <Inline gap={8} align="center" wrap>
            <input
              ref={fileInputRef}
              type="file"
              style={{ display: 'none' }}
              accept=".bin,application/octet-stream"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setOtaLocalFile(file);
              }}
            />
            <Button
              variant="tonal"
              size="s"
              disabled={otaBusy || busy}
              onClick={() => fileInputRef.current?.click()}
            >
              Choose .bin
            </Button>
            <Typography
              as="span"
              variant="bodySmall"
              tone="muted"
              style={{ overflowWrap: 'anywhere' }}
            >
              {otaLocalFile
                ? `${otaLocalFile.name} (${(otaLocalFile.size / 1024).toFixed(0)} KB)`
                : 'No file selected'}
            </Typography>
          </Inline>
        )}

        <Inline gap={8} align="center" wrap>
          <Button
            variant="filled"
            loading={otaBusy}
            disabled={
              otaBusy ||
              busy ||
              (otaSource === 'github' && !gatePhone) ||
              (otaSource === 'local' && !otaLocalFile)
            }
            onClick={onStart}
          >
            {otaBusy ? 'Installing...' : 'Install over Bluetooth'}
          </Button>
          {otaBusy && (
            <Button variant="tonal" className="dk-tone-error" onClick={onAbort}>
              Abort
            </Button>
          )}
        </Inline>

        {(otaBusy || otaStage || otaProgress) && (
          <Stack gap={6}>
            <Inline gap={8} justify="space-between" align="center" wrap>
              <Typography
                as="span"
                variant="bodyMedium"
                tone="muted"
                style={{ overflowWrap: 'anywhere' }}
              >
                {otaStage || 'Updating...'}
              </Typography>
              {otaProgress && (
                <Typography as="span" variant="bodySmall" mono style={{ fontWeight: 600 }}>
                  {otaProgress.percent}% · {(otaProgress.bytes / 1024).toFixed(0)} /{' '}
                  {(otaProgress.total / 1024).toFixed(0)} KB · {otaProgress.kbps.toFixed(1)} KB/s
                </Typography>
              )}
            </Inline>
            {otaProgress ? (
              <Progress
                key={progressComplete ? 'complete' : 'determinate'}
                variant="linear"
                value={otaProgress.percent}
                max={100}
                className={progressComplete ? 'dk-tone-success' : undefined}
                ariaLabel="Bluetooth firmware update progress"
              />
            ) : (
              <Progress
                key="indeterminate"
                variant="linear"
                indeterminate
                ariaLabel="Bluetooth firmware update progress"
              />
            )}
          </Stack>
        )}
      </Stack>
    </Surface>
  );
}
