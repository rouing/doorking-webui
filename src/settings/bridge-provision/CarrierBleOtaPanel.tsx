import {
  Button,
  CircularProgress,
  FormControlLabel,
  LinearProgress,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material';
import type { BleOtaProgress } from '../../bridge/web-bluetooth.ts';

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
  return (
    <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
      <Stack spacing={1.25}>
        <Typography variant="subtitle2">Bluetooth Firmware Update (BLE OTA)</Typography>
        <RadioGroup
          value={otaSource}
          onChange={(e) => setOtaSource(e.target.value as 'github' | 'local')}
        >
          <FormControlLabel
            value="github"
            disabled={otaBusy || busy || !gatePhone}
            control={<Radio size="small" />}
            label={
              gatePhone
                ? `Latest from GitHub (${boardVariant})`
                : 'Latest from GitHub (open from a gate to fetch)'
            }
          />
          <FormControlLabel
            value="local"
            disabled={otaBusy || busy}
            control={<Radio size="small" />}
            label="Local app .bin file"
          />
        </RadioGroup>

        {otaSource === 'local' && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
            <Button
              variant="outlined"
              component="label"
              size="small"
              disabled={otaBusy || busy}
            >
              Choose .bin
              <input
                type="file"
                hidden
                accept=".bin,application/octet-stream"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setOtaLocalFile(file);
                }}
              />
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {otaLocalFile
                ? `${otaLocalFile.name} (${(otaLocalFile.size / 1024).toFixed(0)} KB)`
                : 'No file selected'}
            </Typography>
          </Stack>
        )}

        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            disabled={
              otaBusy
              || busy
              || (otaSource === 'github' && !gatePhone)
              || (otaSource === 'local' && !otaLocalFile)
            }
            startIcon={otaBusy ? <CircularProgress size={16} color="inherit" /> : undefined}
            onClick={onStart}
          >
            {otaBusy ? 'Installing...' : 'Install over Bluetooth'}
          </Button>
          {otaBusy && (
            <Button variant="outlined" color="error" onClick={onAbort}>
              Abort
            </Button>
          )}
        </Stack>

        {(otaBusy || otaStage || otaProgress) && (
          <Stack spacing={0.75}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}>
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {otaStage || 'Updating...'}
              </Typography>
              {otaProgress && (
                <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                  {otaProgress.percent}% · {(otaProgress.bytes / 1024).toFixed(0)} / {(otaProgress.total / 1024).toFixed(0)} KB · {otaProgress.kbps.toFixed(1)} KB/s
                </Typography>
              )}
            </Stack>
            <LinearProgress
              variant={otaProgress ? 'determinate' : 'indeterminate'}
              value={otaProgress ? otaProgress.percent : undefined}
            />
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
