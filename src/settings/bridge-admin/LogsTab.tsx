import { Button, LoadingIndicator, TextField } from 'material/react';
import type { BridgeLogsPage } from '../../types.ts';
import { Field } from '../../panes/fields.tsx';
import { usePhone } from '../../phone.ts';
import { Alert, Inline, NativeField, Stack, Surface, usePageDisabled } from '../../ui/index.ts';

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
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const fieldDensity = phone ? 'default' : 'compact';

  return (
    <Stack gap={12}>
      <Inline gap={12} align="flex-end" wrap>
        <div style={{ flex: phone ? '1 1 100%' : '0 1 140px', minWidth: 0 }}>
          <Field label="Since byte">
            <TextField
              variant="filled"
              density={fieldDensity}
              value={logsSince}
              disabled={pageDisabled}
              aria-label="Logs since byte"
              onInput={(e) => setLogsSince(e.detail.value)}
            />
          </Field>
        </div>
        <div style={{ flex: phone ? '1 1 100%' : '0 1 140px', minWidth: 0 }}>
          <Field label="Max bytes">
            <NativeField
              type="number"
              min={1}
              max={2048}
              value={logsMax}
              disabled={pageDisabled}
              aria-label="Logs max bytes"
              fullWidth
              onChange={(e) => setLogsMax(e.target.value)}
            />
          </Field>
        </div>
        <Button
          size="s"
          variant="tonal"
          disabled={pageDisabled || readsDisabled || logsLoading}
          onClick={onRefresh}
        >
          Refresh
        </Button>
        <Button
          size="s"
          variant="filled"
          disabled={pageDisabled || readsDisabled || logsLoading || !logs}
          onClick={() => {
            if (logs) onLoadNewer(logs.next);
          }}
        >
          Load newer
        </Button>
        {logsLoading && <LoadingIndicator size={16} aria-label="Loading logs" />}
      </Inline>
      {logs?.lost && <Alert severity="warning">Older lines were overwritten.</Alert>}
      <Surface
        as="pre"
        level={4}
        radius="sm"
        pad={12}
        style={{
          margin: 0,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          fontSize: '0.75rem',
          maxHeight: 320,
          maxWidth: '100%',
          overflow: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          overflowWrap: 'anywhere',
        }}
      >
        {logs
          ? logs.lines.length > 0
            ? logs.lines.join('\n')
            : 'No log output.'
          : 'No log output loaded.'}
      </Surface>
    </Stack>
  );
}
