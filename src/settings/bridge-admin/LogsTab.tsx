import { Alert, Box, Button, CircularProgress, Stack, TextField } from '@mui/material';
import type { BridgeLogsPage } from '../../types.ts';
import { Field } from '../../panes/fields.tsx';

interface LogsTabProps {
  logs: BridgeLogsPage | null;
  logsSince: string;
  setLogsSince: (value: string) => void;
  logsMax: string;
  setLogsMax: (value: string) => void;
  logsLoading: boolean;
  readsDisabled: boolean;
  onRefresh: () => void;
  onLoadNewer: (since: number) => void;
}

export function LogsTab({
  logs,
  logsSince,
  setLogsSince,
  logsMax,
  setLogsMax,
  logsLoading,
  readsDisabled,
  onRefresh,
  onLoadNewer,
}: LogsTabProps) {
  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
        <Field label="Since byte">
          <TextField
            size="small"
            value={logsSince}
            onChange={(e) => setLogsSince(e.target.value)}
            sx={{ width: { xs: '100%', sm: 'auto' } }}
            slotProps={{ htmlInput: { 'aria-label': 'Logs since byte' } }}
          />
        </Field>
        <Field label="Max bytes">
          <TextField
            size="small"
            type="number"
            value={logsMax}
            onChange={(e) => setLogsMax(e.target.value)}
            sx={{ width: { xs: '100%', sm: 'auto' } }}
            slotProps={{ htmlInput: { min: 1, max: 2048, 'aria-label': 'Logs max bytes' } }}
          />
        </Field>
        <Button size="small" variant="outlined" disabled={readsDisabled || logsLoading} onClick={onRefresh}>
          Refresh
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={readsDisabled || logsLoading || !logs}
          onClick={() => { if (logs) onLoadNewer(logs.next); }}
        >
          Load newer
        </Button>
        {logsLoading && <CircularProgress size={16} />}
      </Stack>
      {logs?.lost && (
        <Alert severity="warning">Older lines were overwritten.</Alert>
      )}
      <Box
        component="pre"
        sx={{
          p: 1.5,
          m: 0,
          borderRadius: 1,
          bgcolor: 'var(--md-stack-3)',
          fontFamily: 'monospace',
          fontSize: '0.75rem',
          maxHeight: 320,
          maxWidth: '100%',
          overflow: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          overflowWrap: 'anywhere',
        }}
      >
        {logs ? (logs.lines.length > 0 ? logs.lines.join('\n') : 'No log output.') : 'No log output loaded.'}
      </Box>
    </Stack>
  );
}
