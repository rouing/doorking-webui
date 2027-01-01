import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, Progress } from 'material/react';
import type { Job } from './types.ts';
import { formatJobTitle, resolveJobRecovery } from './lib/send-state.ts';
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

const JOB_PHASE_FALLBACK: Record<JobStatus, string> = {
  idle: 'Waiting for gate…',
  running: 'Connecting to gate…',
  done: 'Session Complete: Success',
  failed: 'Job failed',
};

const DK_CLOUD_PORTAL_URL = 'https://access.doorking.com';

interface JobDockProps {
  job: Job | null;
  state: DockState;
  onState: (state: DockState) => void;
  isAdmin?: boolean;
  onPull?: () => void;
  onOverwrite?: () => void;
  onRetry?: () => void;
}

// Gate connection progress dock with an expandable raw log view.
export function JobDock({
  job,
  state,
  onState,
  isAdmin = false,
  onPull,
  onOverwrite,
  onRetry,
}: JobDockProps) {
  const log = useRef<HTMLPreElement>(null);
  const [showRawLog, setShowRawLog] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const fenceIso = job?.recovery === 'check_pull' ? job.accountFenceUntil : undefined;
  useEffect(() => {
    if (showRawLog && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [job, state, showRawLog]);
  useEffect(() => {
    if (!fenceIso) return;
    const fenceMs = Date.parse(fenceIso);
    if (!Number.isFinite(fenceMs)) return;
    const waitMs = fenceMs - Date.now();
    if (waitMs <= 0) {
      setNowMs(Date.now());
      return;
    }
    const timer = setTimeout(() => setNowMs(Date.now()), Math.min(waitMs + 50, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [fenceIso]);
  if (state === 'closed' || !job) return null;
  const isLinkOffline = job.state === 'idle' && Boolean(job.linkOffline);
  const recovery = resolveJobRecovery(job, isAdmin, nowMs);
  const isOobFailure =
    job.state === 'failed' && !recovery && job.errorCode === 'BOARD_CHANGED_OUT_OF_BAND';
  const isStoppedBeforeSend =
    job.state === 'failed' && !recovery && !isOobFailure && job.sendResult === 'stoppedBeforeSend';
  const { phase } = job;
  const complete = job.state === 'done';
  const percent = complete ? 100 : job.percent;
  const title = isLinkOffline
    ? 'Gate offline'
    : formatJobTitle(job.what, job.state, job.sendResult);
  const statusLabel = phase ?? JOB_PHASE_FALLBACK[job.state];
  return (
    <Surface
      level={3}
      pad={16}
      className="dock"
      style={{
        maxHeight: 'calc(100vh - 32px)',
        overflowY: 'auto',
        boxShadow: '0 6px 20px color-mix(in srgb, var(--mtrl-sys-color-shadow) 22%, transparent)',
      }}
    >
      <Inline gap={8} align="center">
        <Typography variant="titleSmall" style={{ fontWeight: 700 }}>
          {title}
        </Typography>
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
          <Typography variant="bodySmall" tone="muted" noWrap>
            {statusLabel}
          </Typography>
          {percent !== null && (
            <Typography
              variant="labelMedium"
              tone={complete ? 'success' : 'primary'}
              tabularNums
              style={{ fontWeight: 700 }}
            >
              {percent}%
            </Typography>
          )}
        </Inline>
        {percent !== null ? (
          <Progress
            key="determinate"
            variant="linear"
            value={percent}
            max={100}
            indeterminate={false}
            ariaLabel="Gate connection progress"
            className={complete ? 'dk-tone-success' : undefined}
          />
        ) : job.state === 'running' ? (
          <Progress
            key="indeterminate"
            variant="linear"
            indeterminate
            ariaLabel="Gate connection progress"
          />
        ) : null}
      </Stack>
      {isLinkOffline && (
        <Alert severity="warning" style={{ marginTop: 8 }}>
          Bridge device is offline. Pulls, sends, and live relays are unavailable until it
          reconnects.
        </Alert>
      )}
      {recovery && (
        <Alert severity="error" role="alert" style={{ marginTop: 8 }}>
          <Stack gap={8}>
            {job.error && <Typography variant="bodySmall">{job.error}</Typography>}
            {recovery.conflictLines.length > 0 && (
              <Stack gap={2} style={{ maxHeight: '30vh', overflowY: 'auto' }}>
                {recovery.conflictLines.map((line, idx) => (
                  <Typography key={`${line}-${idx}`} variant="bodySmall" tone="muted">
                    {line}
                  </Typography>
                ))}
              </Stack>
            )}
            {recovery.instruction && (
              <Typography variant="bodySmall" tone="muted">
                {recovery.instruction}
              </Typography>
            )}
            <Inline gap={8} wrap align="center">
              {recovery.showPull && onPull && (
                <Button
                  size="xs"
                  variant="tonal"
                  disabled={Boolean(recovery.pullDisabled)}
                  onClick={onPull}
                >
                  Pull residents
                </Button>
              )}
              {recovery.showOverwrite && onOverwrite && (
                <Button size="xs" variant="filled" className="dk-tone-error" onClick={onOverwrite}>
                  Overwrite
                </Button>
              )}
              {recovery.showRetry && onRetry && (
                <Button
                  size="xs"
                  variant="filled"
                  disabled={Boolean(recovery.retryDisabled)}
                  onClick={onRetry}
                >
                  Send again
                </Button>
              )}
              {recovery.showPortalLink && (
                <a
                  href={DK_CLOUD_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    color: 'inherit',
                    fontSize: 'var(--mtrl-sys-typescale-body-small-size)',
                  }}
                >
                  Open DK Cloud
                </a>
              )}
            </Inline>
          </Stack>
        </Alert>
      )}
      {isStoppedBeforeSend && job.error && (
        <Alert severity="error" role="alert" style={{ marginTop: 8 }}>
          <Typography variant="bodySmall">{job.error}</Typography>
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
                  <Button
                    size="xs"
                    variant="filled"
                    className="dk-tone-error"
                    onClick={onOverwrite}
                  >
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
              style={{
                marginTop: 0,
                backgroundColor: 'var(--mtrl-sys-color-surface-container-highest)',
              }}
            >
              {job.log.join('\n')}
            </pre>
          )}
        </Stack>
      )}
    </Surface>
  );
}
