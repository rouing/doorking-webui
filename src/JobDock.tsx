import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, Progress } from 'material/react';
import type { Job } from './types.ts';
import {
  Alert,
  ICON_SVG,
  Icon,
  Inline,
  Stack,
  StatusChip,
  Surface,
  Typography,
  type StatusChipTone,
} from './ui/index.ts';
export { jobLabel } from './format.ts';

export type DockState = 'closed' | 'min' | 'open';
export type JobStatus = Job['state'];

export const JOB_TONES: Record<JobStatus, StatusChipTone> = {
  idle: 'neutral',
  running: 'primary',
  done: 'success',
  failed: 'error',
};

const LOG_PERCENT_RE = /(\d{1,3})\s*%/;
const LOG_TS_PREFIX_RE = /^\s*\d{1,2}:\d{2}:\d{2}\s*(?:AM|PM)?\s+/i;

function parseJobProgress(job: Job): { percent: number | null; statusLabel: string; complete: boolean } {
  if (job.state === 'idle' && job.linkOffline) {
    return { percent: null, statusLabel: 'Bridge device offline', complete: false };
  }
  const lines = job.log || [];
  if (job.state === 'done' || lines.some((l) => /session complete:\s*success/i.test(l))) {
    return { percent: 100, statusLabel: 'Session Complete: Success', complete: true };
  }
  let latestPercent: number | null = null;
  let latestStage = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = LOG_PERCENT_RE.exec(lines[i]);
    if (match) {
      latestPercent = Math.min(100, Math.max(0, Number(match[1])));
      const cleaned = lines[i].replace(LOG_TS_PREFIX_RE, '').trim();
      latestStage = cleaned.split(':')[0].trim() || cleaned;
      break;
    }
  }
  if (job.state === 'failed') {
    return { percent: latestPercent, statusLabel: 'Job failed', complete: false };
  }
  const lastLine = [...lines].reverse().find((l) => l.trim())?.replace(LOG_TS_PREFIX_RE, '').split('\n')[0].trim().slice(0, 60);
  return {
    percent: latestPercent,
    statusLabel: latestStage || lastLine || 'Connecting to gate…',
    complete: false,
  };
}

function formatJobTitle(what: string | undefined, complete: boolean): string {
  const w = (what || '').toLowerCase();
  if (complete) {
    if (w === 'transactions') return 'Transactions pulled';
    if (w === 'residents') return 'Residents pulled';
    if (w === 'send') return 'Sent to gate';
    return 'Gate job complete';
  }
  if (w === 'transactions') return 'Pulling transactions';
  if (w === 'residents') return 'Pulling residents';
  if (w === 'send') return 'Sending to gate';
  return what ? `Gate job (${what})` : 'Gate connection';
}

interface JobDockProps {
  job: Job | null;
  state: DockState;
  onState: (state: DockState) => void;
  onPull?: () => void;
  onOverwrite?: () => void;
}

/**
 * Gate connection progress dock with log-parsed progress bar and expandable raw log view.
 */
export function JobDock({ job, state, onState, onPull, onOverwrite }: JobDockProps) {
  const log = useRef<HTMLPreElement>(null);
  const [showRawLog, setShowRawLog] = useState(false);
  useEffect(() => { if (showRawLog && log.current) log.current.scrollTop = log.current.scrollHeight; }, [job, state, showRawLog]);
  if (state === 'closed' || !job) return null;
  const isLinkOffline = job.state === 'idle' && Boolean(job.linkOffline);
  const isOobFailure = job.state === 'failed' && job.errorCode === 'BOARD_CHANGED_OUT_OF_BAND';
  const prog = parseJobProgress(job);
  const title = isLinkOffline ? 'Gate offline' : formatJobTitle(job.what, prog.complete);
  return (
    <Surface
      level={3}
      pad={16}
      className="dock"
      style={{ boxShadow: '0 6px 20px color-mix(in srgb, var(--mtrl-sys-color-shadow) 22%, transparent)' }}
    >
      <Inline gap={8} align="center">
        <Typography variant="titleSmall" style={{ fontWeight: 700 }}>{title}</Typography>
        {isLinkOffline && <StatusChip size="sm" tone="warning" label="Offline" />}
        <div style={{ flexGrow: 1 }} />
        <IconButton
          variant="standard"
          size="xs"
          ariaLabel={state === 'min' ? 'Restore' : 'Minimize'}
          title={state === 'min' ? 'Restore' : 'Minimize'}
          icon={state === 'min' ? ICON_SVG.openInFull : ICON_SVG.remove}
          onClick={() => onState(state === 'min' ? 'open' : 'min')}
        />
        <IconButton
          variant="standard"
          size="xs"
          ariaLabel="Close"
          title="Close"
          icon={ICON_SVG.close}
          onClick={() => onState('closed')}
        />
      </Inline>
      <Stack gap={8} style={{ marginTop: 8 }}>
        <Inline gap={8} align="center" justify="space-between">
          <Typography variant="bodySmall" tone="muted" noWrap>{prog.statusLabel}</Typography>
          {prog.percent !== null && (
            <Typography
              variant="labelMedium"
              tone={prog.complete ? 'success' : 'primary'}
              tabularNums
              style={{ fontWeight: 700 }}
            >
              {prog.percent}%
            </Typography>
          )}
        </Inline>
        {prog.percent !== null ? (
          <Progress
            key={prog.complete ? 'complete' : 'determinate'}
            variant="linear"
            value={prog.percent}
            max={100}
            indeterminate={false}
            ariaLabel="Gate connection progress"
            className={prog.complete ? 'dk-tone-success' : undefined}
          />
        ) : job.state === 'running' ? (
          <Progress key="indeterminate" variant="linear" indeterminate ariaLabel="Gate connection progress" />
        ) : null}
      </Stack>
      {isLinkOffline && (
        <Alert severity="warning" style={{ marginTop: 8 }}>
          Bridge device is offline. Pulls, sends, and live relays are unavailable until it reconnects.
        </Alert>
      )}
      {isOobFailure && (
        <Alert severity="error" role="alert" style={{ marginTop: 8 }}>
          <Stack gap={8}>
            {job.error && <Typography variant="bodySmall">{job.error}</Typography>}
            {job.localSync ? (
              <Typography variant="bodySmall" tone="muted">
                Use the Local RS-232 dialog to pull or overwrite.
              </Typography>
            ) : (
              <Inline gap={8} wrap>
                {onPull && (
                  <Button size="xs" variant="tonal" onClick={onPull}>
                    Pull
                  </Button>
                )}
                {onOverwrite && (
                  <Button size="xs" variant="filled" className="dk-tone-error" onClick={onOverwrite}>
                    Overwrite
                  </Button>
                )}
              </Inline>
            )}
          </Stack>
        </Alert>
      )}
      {state === 'open' && (
        <Stack gap={8} style={{ marginTop: 10 }}>
          <Button
            size="s"
            variant="tonal"
            onClick={() => setShowRawLog((v) => !v)}
            className="dk-btn-full"
          >
            <Inline gap={6} align="center" as="span">
              <Icon name={showRawLog ? 'expandLess' : 'expandMore'} size={18} />
              <span>{showRawLog ? 'Hide raw log' : 'Show raw log'}</span>
            </Inline>
          </Button>
          {showRawLog && (
            <pre
              ref={log}
              className="job-log"
              style={{ marginTop: 0, backgroundColor: 'var(--mtrl-sys-color-surface-container-highest)' }}
            >
              {job.log.join('\n')}
            </pre>
          )}
        </Stack>
      )}
    </Surface>
  );
}
