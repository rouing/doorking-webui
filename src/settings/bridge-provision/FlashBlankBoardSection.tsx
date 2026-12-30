import { useCallback, useEffect, useRef, useState } from 'react';
import { sleepAbortable } from '@rouing/doorking-protocol/stream-utils';
import {
  Button,
  ButtonGroup,
  ButtonGroupItem,
  Checkbox,
  LoadingIndicator,
  Progress,
  Radio,
  Radios,
  Select,
  SelectOption,
} from 'material/react';
import type { BridgeBoardVariant, GithubBridgeOtaLatest } from '../../types.ts';
import {
  errorText,
  fetchGithubBridgeAppBinary,
  fetchGithubMergedBridgeFirmware,
  getGithubLatestBridgeOta,
} from '../../api.ts';
import {
  openBridgeSerialProvisioner,
  requestBridgeSerialPort,
} from '../../bridge/web-serial-prov.ts';
import { flashEsp32P4OverWebSerial, type BridgeFlashMode } from '../../bridge/web-flasher.ts';
import { sha256Hex } from '../../lib/shared.ts';
import { usePhone } from '../../phone.ts';
import {
  Alert,
  Collapse,
  FieldRow,
  Inline,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../../ui/index.ts';
import { isBridgeBoardVariant } from '../bridge-admin/shared.ts';
import { BOARD_VARIANT_OPTIONS, isChooserCancelled, type Feedback } from './shared.tsx';

export function FlashBlankBoardSection({
  visible,
  supported,
  gatePhone,
  bridgeHost,
  onFeedback,
  onSwitchToUsbProv,
  onBusyChange,
}: {
  visible: boolean;
  supported: boolean;
  gatePhone?: string;
  bridgeHost?: string | null;
  onFeedback: (feedback: Feedback | null) => void;
  onSwitchToUsbProv: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const phone = usePhone();
  const fieldDensity = phone ? 'default' : 'compact';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [flashMode, setFlashMode] = useState<BridgeFlashMode>('merged');
  const [variant, setVariant] = useState<BridgeBoardVariant>('p4-eth');
  const [source, setSource] = useState<'github' | 'local'>('github');
  const [eraseAll, setEraseAll] = useState(false);
  const [manualBootMode, setManualBootMode] = useState(false);
  const [autoConfigureServer, setAutoConfigureServer] = useState(true);
  const [localFile, setLocalFile] = useState<File | null>(null);

  const [ghLatest, setGhLatest] = useState<GithubBridgeOtaLatest | null>(null);
  const [ghLoading, setGhLoading] = useState(false);
  const [ghError, setGhError] = useState('');

  const [flashing, setFlashing] = useState(false);
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState<{ written: number; total: number } | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [flashedResult, setFlashedResult] = useState<{ chip: string; mac?: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadGithubLatest = useCallback(async (refresh = false) => {
    setGhLoading(true);
    setGhError('');
    try {
      const latest = await getGithubLatestBridgeOta(refresh);
      setGhLatest(latest);
    } catch (err) {
      setGhError(errorText(err));
    } finally {
      setGhLoading(false);
    }
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  useEffect(() => {
    onBusyChange?.(flashing);
  }, [flashing, onBusyChange]);

  useEffect(
    () => () => {
      onBusyChange?.(false);
    },
    [onBusyChange],
  );

  useEffect(() => {
    if (visible && source === 'github' && !ghLatest && !ghLoading && !ghError) {
      void loadGithubLatest(false);
    }
  }, [visible, source, ghLatest, ghLoading, ghError, loadGithubLatest]);

  const appendLog = useCallback((line: string) => {
    setLogs((prev) => (prev.length >= 250 ? [...prev.slice(-249), line] : [...prev, line]));
  }, []);

  const handleFlash = () => {
    if (!supported || flashing) return;
    if (flashMode === 'app' && source === 'github' && !gatePhone) {
      onFeedback({ severity: 'error', text: 'Select a local .bin file when no gate is selected.' });
      return;
    }
    if (source === 'local' && !localFile) {
      onFeedback({
        severity: 'error',
        text:
          flashMode === 'app'
            ? 'Select a local app .bin file first.'
            : 'Select a local *-merged.bin file first.',
      });
      return;
    }

    // CRITICAL: Call requestBridgeSerialPort() synchronously inside the click handler to preserve user gesture.
    const portPromise = requestBridgeSerialPort();
    const controller = new AbortController();
    abortRef.current = controller;

    void (async () => {
      setFlashing(true);
      setFlashedResult(null);
      setProgress(null);
      setLogs([]);
      setStage('Waiting for USB-C port selection...');
      onFeedback(null);

      try {
        const port = await portPromise;
        if (controller.signal.aborted) return;

        let image: Uint8Array;
        let expectedSha256: string;

        if (source === 'github' && flashMode === 'app') {
          if (!gatePhone) throw new Error('Select a gate before downloading app-only firmware.');
          setStage(`Downloading app-only firmware for ${variant}...`);
          appendLog(
            `Downloading app-only firmware for ${variant}${ghLatest?.tag ? ` (${ghLatest.tag})` : ''}...`,
          );
          const fetched = await fetchGithubBridgeAppBinary(gatePhone, variant, ghLatest?.tag);
          image = fetched.bytes;
          expectedSha256 = fetched.sha256;
          appendLog(
            `Downloaded ${fetched.filename} (${image.byteLength.toLocaleString()} bytes` +
              (fetched.version ? `, version ${fetched.version}` : '') +
              ').',
          );
        } else if (source === 'github') {
          setStage(`Downloading dks-bridge-${variant}-merged.bin...`);
          appendLog(
            `Downloading merged firmware for ${variant}${ghLatest?.tag ? ` (${ghLatest.tag})` : ''}...`,
          );
          const fetched = await fetchGithubMergedBridgeFirmware(variant, ghLatest?.tag);
          image = fetched.bytes;
          expectedSha256 = fetched.sha256;
          appendLog(
            `Downloaded ${image.byteLength.toLocaleString()} bytes` +
              (fetched.version ? ` (version ${fetched.version})` : '') +
              '.',
          );
        } else {
          if (!localFile) throw new Error('Select a local firmware file to flash.');
          setStage('Reading local firmware file...');
          image = new Uint8Array(await localFile.arrayBuffer());
          expectedSha256 = await sha256Hex(image);
          appendLog(
            `Loaded ${localFile.name} (${image.byteLength.toLocaleString()} bytes, local SHA-256: ${expectedSha256}).`,
          );
        }

        const result = await flashEsp32P4OverWebSerial({
          image,
          mode: flashMode,
          expectedSha256,
          before: manualBootMode ? 'no_reset' : 'default_reset',
          eraseAll: flashMode === 'merged' && eraseAll,
          port,
          signal: controller.signal,
          onStage: (nextStage) => setStage(nextStage),
          onProgress: (written, total) => setProgress({ written, total }),
          onLog: appendLog,
        });

        setFlashedResult(result);

        if (
          flashMode === 'merged' &&
          autoConfigureServer &&
          bridgeHost &&
          !controller.signal.aborted
        ) {
          setProgress(null);
          setStage('Waiting for board to boot...');
          appendLog('Waiting 4.5s for board to boot...');
          await sleepAbortable(
            4500,
            controller.signal,
            () => new DOMException('Operation aborted.', 'AbortError'),
          );

          setStage('Configuring server host over USB-C...');
          appendLog(`Configuring server host (${bridgeHost}) over USB-C...`);

          const configureAfterBoot = async () => {
            let lastErr: unknown = null;
            for (let attempt = 1; attempt <= 4; attempt++) {
              if (controller.signal.aborted)
                throw lastErr instanceof Error
                  ? lastErr
                  : new DOMException('Aborted', 'AbortError');
              let session: Awaited<ReturnType<typeof openBridgeSerialProvisioner>> | null = null;
              try {
                session = await openBridgeSerialProvisioner(port);
                const info = await session.info();
                await session.configure({ serverHost: bridgeHost }, info.features);
                appendLog(`Configured server host: ${bridgeHost}`);
                appendLog(`Device ID: ${info.deviceId}`);
                if (info.claimCode) appendLog(`Claim code: ${info.claimCode}`);
                setStage('Done.');
                onFeedback({
                  severity: 'success',
                  text: `Flashed ${result.chip} and configured ${bridgeHost}. Board is restarting to connect.`,
                });
                return;
              } catch (attemptErr) {
                lastErr = attemptErr;
                if (controller.signal.aborted || attempt >= 4) throw attemptErr;
                appendLog(
                  `Board still booting (attempt ${attempt}/4: ${errorText(attemptErr)}); retrying in 2.5s...`,
                );
                await sleepAbortable(
                  2500,
                  controller.signal,
                  () => new DOMException('Operation aborted.', 'AbortError'),
                );
              } finally {
                if (session) await session.close().catch(() => {});
              }
            }
          };
          try {
            await configureAfterBoot();
          } catch (cfgErr) {
            if (controller.signal.aborted) throw cfgErr;
            const cfgText = errorText(cfgErr);
            setStage('');
            appendLog(`WARNING: Post-flash auto-configure failed: ${cfgText}`);
            onFeedback({
              severity: 'warning',
              text: `Flashed ${result.chip}${result.mac ? ` (${result.mac})` : ''} cleanly, but automatic server configuration failed (${cfgText}). Click "Provision over USB-C" to set the server host.`,
            });
          }
        } else if (flashMode === 'app') {
          onFeedback({
            severity: 'success',
            text: `Updated app firmware on ${result.chip}${result.mac ? ` (${result.mac})` : ''} at 0x30000 (Wi-Fi, NVS & Security 2 keys preserved).`,
          });
        } else {
          onFeedback({
            severity: 'success',
            text: `Flashed ${result.chip}${result.mac ? ` (${result.mac})` : ''} successfully. You can now provision the bridge over USB-C.`,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setStage('');
        if (isChooserCancelled(err)) return;
        const text = errorText(err);
        appendLog(`ERROR: ${text}`);
        onFeedback({ severity: 'error', text });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setFlashing(false);
      }
    })();
  };

  if (!visible) return null;

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.written / progress.total) * 100))
      : null;
  const githubRadioLabel =
    flashMode === 'app' && !gatePhone
      ? 'Latest GitHub Release (open from a gate to fetch app-bin)'
      : 'Latest GitHub Release';
  const localRadioLabel = flashMode === 'app' ? 'Local app .bin file' : 'Local *-merged.bin file';
  const autoConfigLabel = bridgeHost
    ? `Configure this server host (${bridgeHost}) after flashing`
    : 'Configure this server host after flashing';

  return (
    <Stack gap={16}>
      <Alert severity="info">
        Connect the board&apos;s USB-C UART0 port. If auto-reset fails, hold <strong>BOOT</strong>{' '}
        while tapping <strong>RESET</strong>.
      </Alert>

      {!supported && (
        <Alert severity="warning">
          Web Serial is unavailable in this browser. Use Chrome, Edge, or Opera on desktop over
          HTTPS to flash a blank board over USB-C.
        </Alert>
      )}

      <Surface level={4} radius="lg" pad={12}>
        <Stack gap={8}>
          <Typography as="span" variant="titleSmall">
            Flash mode
          </Typography>
          <ButtonGroup
            kind="connected"
            selection="single"
            required
            equalWidth
            size="s"
            orientation={phone ? 'vertical' : 'horizontal'}
            disabled={flashing}
            value={flashMode}
            ariaLabel="Flash mode"
            style={{ width: '100%' }}
            onChange={(e) => {
              const next = e.detail.value;
              if (next !== 'merged' && next !== 'app') return;
              setFlashMode(next);
              setLocalFile(null);
            }}
          >
            <ButtonGroupItem value="merged" label="Full Flash (0x0, Factory / Blank Board)" />
            <ButtonGroupItem value="app" label="App-Only Update (0x30000, Preserves Wi-Fi & NVS)" />
          </ButtonGroup>
          <Typography variant="bodySmall" tone="muted">
            {flashMode === 'app'
              ? 'Flashes only ota_0 at 0x30000 with eraseAll disabled — preserves NVS, deviceId, Wi-Fi credentials, server host, and Security 2 keys.'
              : 'Flashes the full merged image (bootloader, partition table, and app) at 0x0 for blank or factory boards.'}
          </Typography>
        </Stack>
      </Surface>

      <Select
        variant="filled"
        density={fieldDensity}
        label="Board variant"
        value={variant}
        disabled={flashing}
        onChange={(e) => {
          const next = e.detail.value;
          if (typeof next === 'string' && isBridgeBoardVariant(next)) setVariant(next);
        }}
      >
        {BOARD_VARIANT_OPTIONS.map((opt) => (
          <SelectOption key={opt.value} value={opt.value} label={opt.label} />
        ))}
      </Select>

      <Surface level={4} radius="lg" pad={12}>
        <Stack gap={8}>
          <Typography as="span" variant="titleSmall">
            Firmware source
          </Typography>
          <Radios
            value={source}
            aria-label="Firmware source"
            onChange={(e) => {
              const next = e.detail.value;
              if (next === 'github' || next === 'local') setSource(next);
            }}
          >
            <Radio
              value="github"
              disabled={flashing || (flashMode === 'app' && !gatePhone)}
              label={githubRadioLabel}
            />
            <Radio value="local" disabled={flashing} label={localRadioLabel} />
          </Radios>

          <Inline gap={8} align="center" wrap>
            {ghLoading && <LoadingIndicator size={16} aria-label="Checking GitHub releases" />}
            {ghLatest && (
              <StatusChip size="sm" tone="neutral" label={`${ghLatest.tag || ghLatest.version}`} />
            )}
            {!ghLoading && (
              <Button
                size="s"
                variant="text"
                disabled={flashing}
                onClick={() => {
                  void loadGithubLatest(true);
                }}
              >
                Refresh release info
              </Button>
            )}
          </Inline>

          {source === 'github' && ghError && (
            <Alert severity="warning">
              Could not check latest GitHub release metadata ({ghError}). Flashing will still
              attempt to download the latest release for <code>{variant}</code>, or you can choose a
              local file.
            </Alert>
          )}

          {source === 'local' && (
            <Inline gap={8} align="center" wrap>
              <input
                ref={fileInputRef}
                type="file"
                style={{ display: 'none' }}
                accept=".bin,application/octet-stream"
                onChange={(e) => setLocalFile(e.target.files?.[0] ?? null)}
              />
              <Button
                variant="tonal"
                size="s"
                disabled={flashing}
                onClick={() => fileInputRef.current?.click()}
              >
                {flashMode === 'app' ? 'Choose .bin' : 'Choose *-merged.bin'}
              </Button>
              <Typography
                as="span"
                variant="bodySmall"
                tone="muted"
                style={{ overflowWrap: 'anywhere' }}
              >
                {localFile
                  ? `${localFile.name} (${(localFile.size / (1024 * 1024)).toFixed(2)} MB)`
                  : 'No file selected'}
              </Typography>
            </Inline>
          )}
        </Stack>
      </Surface>

      <Inline gap={12} wrap>
        {flashMode === 'merged' && (
          <FieldRow
            disabled={flashing}
            control={
              <Checkbox
                checked={eraseAll}
                disabled={flashing}
                onChange={(e) => setEraseAll(e.detail.checked)}
              />
            }
            label="Erase flash before writing"
          />
        )}
        <FieldRow
          disabled={flashing}
          control={
            <Checkbox
              checked={manualBootMode}
              disabled={flashing}
              onChange={(e) => setManualBootMode(e.detail.checked)}
            />
          }
          label="Manual download mode (already held BOOT + RST)"
        />
      </Inline>

      {flashMode === 'merged' && (
        <FieldRow
          disabled={flashing || !bridgeHost}
          control={
            <Checkbox
              checked={Boolean(bridgeHost) && autoConfigureServer}
              disabled={flashing || !bridgeHost}
              aria-label="Configure server host after flashing"
              onChange={(e) => setAutoConfigureServer(e.detail.checked)}
            />
          }
          label={<span style={{ overflowWrap: 'anywhere' }}>{autoConfigLabel}</span>}
        />
      )}

      <Inline gap={8} align="center" wrap>
        <Button
          variant="filled"
          loading={flashing}
          disabled={
            !supported ||
            flashing ||
            (flashMode === 'app' && source === 'github' && !gatePhone) ||
            (source === 'local' && !localFile)
          }
          onClick={handleFlash}
        >
          {flashing
            ? 'Flashing...'
            : flashMode === 'app'
              ? 'Connect & Update App (0x30000)'
              : 'Connect & Flash (USB-C)'}
        </Button>

        {flashedResult && (
          <Button variant="tonal" className="dk-tone-success" onClick={onSwitchToUsbProv}>
            Provision over USB-C
          </Button>
        )}

        {logs.length > 0 && (
          <Button size="s" variant="text" onClick={() => setShowLogs((prev) => !prev)}>
            {showLogs ? 'Hide logs' : `Show logs (${logs.length})`}
          </Button>
        )}
      </Inline>

      {(flashing || stage || progress) && (
        <Stack gap={6}>
          <Inline gap={8} justify="space-between" align="center">
            <Typography as="span" variant="bodyMedium" tone="muted">
              {stage || 'Working...'}
            </Typography>
            {percent !== null && (
              <Typography as="span" variant="bodySmall" mono style={{ fontWeight: 600 }}>
                {percent}%
              </Typography>
            )}
          </Inline>
          {percent !== null ? (
            <Progress
              key={percent === 100 ? 'complete' : 'determinate'}
              variant="linear"
              value={percent}
              max={100}
              className={percent === 100 ? 'dk-tone-success' : undefined}
              ariaLabel="Firmware flash progress"
            />
          ) : (
            <Progress
              key="indeterminate"
              variant="linear"
              indeterminate
              ariaLabel="Firmware flash progress"
            />
          )}
        </Stack>
      )}

      <Collapse open={showLogs && logs.length > 0}>
        <Surface
          as="pre"
          level={4}
          radius="md"
          pad={12}
          style={{
            margin: 0,
            maxHeight: 220,
            maxWidth: '100%',
            overflow: 'auto',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            fontSize: '0.75rem',
            lineHeight: 1.45,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          }}
        >
          {logs.join('\n')}
        </Surface>
      </Collapse>
    </Stack>
  );
}
