import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import type { BridgeBoardVariant, GithubBridgeOtaLatest } from '../../types.ts';
import {
  errorText,
  fetchGithubBridgeAppBinary,
  fetchGithubMergedBridgeFirmware,
  getGithubLatestBridgeOta,
} from '../../api.ts';
import { openBridgeSerialProvisioner, requestBridgeSerialPort } from '../../bridge/web-serial-prov.ts';
import { flashEsp32P4OverWebSerial, type BridgeFlashMode } from '../../bridge/web-flasher.ts';
import {
  BOARD_VARIANT_OPTIONS,
  isChooserCancelled,
  waitAbortable,
  type Feedback,
} from './shared.tsx';

export function FlashBlankBoardSection({
  visible,
  open,
  supported,
  gatePhone,
  bridgeUrl,
  onFeedback,
  onSwitchToUsbProv,
}: {
  visible: boolean;
  open: boolean;
  supported: boolean;
  gatePhone?: string;
  bridgeUrl?: string | null;
  onFeedback: (feedback: Feedback | null) => void;
  onSwitchToUsbProv: () => void;
}) {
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

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      setFlashing(false);
      setStage('');
      setProgress(null);
      setLogs([]);
      setFlashedResult(null);
    }
  }, [open]);

  useEffect(() => {
    if (open && visible && source === 'github' && !ghLatest && !ghLoading && !ghError) {
      void loadGithubLatest(false);
    }
  }, [open, visible, source, ghLatest, ghLoading, ghError, loadGithubLatest]);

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
        text: flashMode === 'app'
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
        let expectedSha256: string | undefined;

        if (source === 'github') {
          if (flashMode === 'app') {
            setStage(`Downloading app-only firmware for ${variant}...`);
            appendLog(`Downloading app-only firmware for ${variant}${ghLatest?.tag ? ` (${ghLatest.tag})` : ''}...`);
            const fetched = await fetchGithubBridgeAppBinary(gatePhone!, variant, ghLatest?.tag);
            image = fetched.bytes;
            expectedSha256 = fetched.sha256 || undefined;
            appendLog(
              `Downloaded ${fetched.filename} (${image.byteLength.toLocaleString()} bytes` +
                (fetched.version ? `, version ${fetched.version}` : '') +
                ').',
            );
          } else {
            setStage(`Downloading dks-bridge-${variant}-merged.bin...`);
            appendLog(`Downloading merged firmware for ${variant}${ghLatest?.tag ? ` (${ghLatest.tag})` : ''}...`);
            const fetched = await fetchGithubMergedBridgeFirmware(variant, ghLatest?.tag);
            image = fetched.bytes;
            expectedSha256 = fetched.sha256 || undefined;
            appendLog(
              `Downloaded ${image.byteLength.toLocaleString()} bytes` +
                (fetched.version ? ` (version ${fetched.version})` : '') +
                '.',
            );
          }
        } else {
          setStage('Reading local firmware file...');
          image = new Uint8Array(await localFile!.arrayBuffer());
          appendLog(`Loaded ${localFile!.name} (${image.byteLength.toLocaleString()} bytes).`);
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

        if (flashMode === 'merged' && autoConfigureServer && bridgeUrl && !controller.signal.aborted) {
          setProgress(null);
          setStage('Waiting for board to boot...');
          appendLog('Waiting 4.5s for board to boot...');
          await waitAbortable(4500, controller.signal);

          setStage('Configuring server URL over USB-C...');
          appendLog(`Configuring server URL (${bridgeUrl}) over USB-C...`);

          try {
            let configured = false;
            let lastErr: unknown = null;
            for (let attempt = 1; attempt <= 4 && !configured; attempt++) {
              if (controller.signal.aborted) throw lastErr ?? new DOMException('Aborted', 'AbortError');
              let session: Awaited<ReturnType<typeof openBridgeSerialProvisioner>> | null = null;
              try {
                session = await openBridgeSerialProvisioner(port);
                const info = await session.info();
                await session.configure({ serverUrl: bridgeUrl }, info.features);
                appendLog(`Configured serverUrl: ${bridgeUrl}`);
                appendLog(`Device ID: ${info.deviceId}`);
                if (info.claimCode) appendLog(`Claim code: ${info.claimCode}`);
                setStage('Done.');
                onFeedback({
                  severity: 'success',
                  text: `Flashed ${result.chip} and configured ${bridgeUrl}. Board is restarting to connect.`,
                });
                configured = true;
              } catch (attemptErr) {
                lastErr = attemptErr;
                if (controller.signal.aborted || attempt >= 4) throw attemptErr;
                appendLog(`Board still booting (attempt ${attempt}/4: ${errorText(attemptErr)}); retrying in 2.5s...`);
                await waitAbortable(2500, controller.signal);
              } finally {
                if (session) await session.close().catch(() => {});
              }
            }
          } catch (cfgErr) {
            if (controller.signal.aborted) throw cfgErr;
            const cfgText = errorText(cfgErr);
            setStage('');
            appendLog(`WARNING: Post-flash auto-configure failed: ${cfgText}`);
            onFeedback({
              severity: 'warning',
              text: `Flashed ${result.chip}${result.mac ? ` (${result.mac})` : ''} cleanly, but automatic server configuration failed (${cfgText}). Click "Provision over USB-C" to set the server URL.`,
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

  const percent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.written / progress.total) * 100))
    : null;

  return (
    <Stack spacing={2}>
      <Alert severity="info">
        Connect the board&apos;s USB-C UART0 port. If auto-reset fails, hold <strong>BOOT</strong> while tapping{' '}
        <strong>RESET</strong>.
      </Alert>

      {!supported && (
        <Alert severity="warning">
          Web Serial is unavailable in this browser. Use Chrome, Edge, or Opera on desktop over HTTPS to flash a blank
          board over USB-C.
        </Alert>
      )}

      <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
        <Stack spacing={1}>
          <Typography variant="subtitle2">Flash mode</Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            fullWidth
            value={flashMode}
            disabled={flashing}
            sx={{ flexDirection: { xs: 'column', sm: 'row' } }}
            onChange={(_, next: BridgeFlashMode | null) => {
              if (!next) return;
              setFlashMode(next);
              setLocalFile(null);
            }}
          >
            <ToggleButton value="merged">Full Flash (0x0, Factory / Blank Board)</ToggleButton>
            <ToggleButton value="app">App-Only Update (0x30000, Preserves Wi-Fi &amp; NVS)</ToggleButton>
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary">
            {flashMode === 'app'
              ? 'Flashes only ota_0 at 0x30000 with eraseAll disabled — preserves NVS, deviceId, Wi-Fi credentials, server URL, and Security 2 keys.'
              : 'Flashes the full merged image (bootloader, partition table, and app) at 0x0 for blank or factory boards.'}
          </Typography>
        </Stack>
      </Paper>

      <TextField
        select
        size="small"
        label="Board variant"
        value={variant}
        disabled={flashing}
        onChange={(e) => setVariant(e.target.value as BridgeBoardVariant)}
        fullWidth
      >
        {BOARD_VARIANT_OPTIONS.map((opt) => (
          <MenuItem key={opt.value} value={opt.value}>
            {opt.label}
          </MenuItem>
        ))}
      </TextField>

      <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
        <Stack spacing={1}>
          <Typography variant="subtitle2">Firmware source</Typography>
          <RadioGroup value={source} onChange={(e) => setSource(e.target.value as 'github' | 'local')}>
            <FormControlLabel
              value="github"
              disabled={flashing || (flashMode === 'app' && !gatePhone)}
              control={<Radio size="small" />}
              label={(
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <span>
                    {flashMode === 'app' && !gatePhone
                      ? 'Latest GitHub Release (open from a gate to fetch app-bin)'
                      : 'Latest GitHub Release'}
                  </span>
                  {ghLoading && <CircularProgress size={14} />}
                  {ghLatest && <Chip size="small" variant="outlined" label={`${ghLatest.tag || ghLatest.version}`} />}
                  {!ghLoading && (
                    <Button
                      size="small"
                      variant="text"
                      disabled={flashing}
                      onClick={(e) => { e.preventDefault(); void loadGithubLatest(true); }}
                    >
                      Refresh
                    </Button>
                  )}
                </Stack>
              )}
            />
            <FormControlLabel
              value="local"
              disabled={flashing}
              control={<Radio size="small" />}
              label={flashMode === 'app' ? 'Local app .bin file' : 'Local *-merged.bin file'}
            />
          </RadioGroup>

          {source === 'github' && ghError && (
            <Alert severity="warning">
              Could not check latest GitHub release metadata ({ghError}). Flashing will still attempt to download the
              latest release for <code>{variant}</code>, or you can choose a local file.
            </Alert>
          )}

          {source === 'local' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
              <Button variant="outlined" component="label" size="small" disabled={flashing}>
                {flashMode === 'app' ? 'Choose .bin' : 'Choose *-merged.bin'}
                <input
                  type="file"
                  hidden
                  accept=".bin,application/octet-stream"
                  onChange={(e) => setLocalFile(e.target.files?.[0] ?? null)}
                />
              </Button>
              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {localFile
                  ? `${localFile.name} (${(localFile.size / (1024 * 1024)).toFixed(2)} MB)`
                  : 'No file selected'}
              </Typography>
            </Stack>
          )}
        </Stack>
      </Paper>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {flashMode === 'merged' && (
          <FormControlLabel
            control={<Checkbox size="small" checked={eraseAll} disabled={flashing} onChange={(e) => setEraseAll(e.target.checked)} />}
            label="Erase flash before writing"
          />
        )}
        <FormControlLabel
          control={<Checkbox size="small" checked={manualBootMode} disabled={flashing} onChange={(e) => setManualBootMode(e.target.checked)} />}
          label="Manual download mode (already held BOOT + RST)"
        />
      </Stack>

      {flashMode === 'merged' && (
        <FormControlLabel
          sx={{
            alignItems: 'flex-start',
            '& .MuiFormControlLabel-label': { overflowWrap: 'anywhere', minWidth: 0 },
          }}
          control={
            <Checkbox
              size="small"
              checked={Boolean(bridgeUrl) && autoConfigureServer}
              disabled={flashing || !bridgeUrl}
              onChange={(e) => setAutoConfigureServer(e.target.checked)}
            />
          }
          label={
            bridgeUrl
              ? `Configure this server URL (${bridgeUrl}) after flashing`
              : 'Configure this server URL after flashing'
          }
        />
      )}

      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Button
          variant="contained"
          disabled={
            !supported
            || flashing
            || (flashMode === 'app' && source === 'github' && !gatePhone)
            || (source === 'local' && !localFile)
          }
          startIcon={flashing ? <CircularProgress size={16} color="inherit" /> : undefined}
          onClick={handleFlash}
        >
          {flashing
            ? 'Flashing...'
            : flashMode === 'app'
              ? 'Connect & Update App (0x30000)'
              : 'Connect & Flash (USB-C)'}
        </Button>

        {flashedResult && (
          <Button variant="outlined" color="success" onClick={onSwitchToUsbProv}>
            Provision over USB-C
          </Button>
        )}

        {logs.length > 0 && (
          <Button size="small" color="inherit" onClick={() => setShowLogs((prev) => !prev)}>
            {showLogs ? 'Hide logs' : `Show logs (${logs.length})`}
          </Button>
        )}
      </Stack>

      {(flashing || stage || progress) && (
        <Stack spacing={0.75}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {stage || 'Working...'}
            </Typography>
            {percent !== null && (
              <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                {percent}%
              </Typography>
            )}
          </Stack>
          <LinearProgress variant={percent !== null ? 'determinate' : 'indeterminate'} value={percent ?? undefined} />
        </Stack>
      )}

      <Collapse in={showLogs && logs.length > 0}>
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.5,
            maxHeight: 220,
            maxWidth: '100%',
            overflow: 'auto',
            borderRadius: 1.5,
            bgcolor: 'var(--md-surface-low)',
            fontFamily: 'monospace',
            fontSize: '0.75rem',
            lineHeight: 1.45,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          }}
        >
          {logs.join('\n')}
        </Box>
      </Collapse>
    </Stack>
  );
}
