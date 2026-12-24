import { useCallback, useEffect, useRef, type CSSProperties } from 'react';
import { Button, Dialog, IconButton, Progress } from 'material/react';
import type { TransactionRow } from '../types.ts';
import { useBackLayer } from '../back.ts';
import { startWebTrace, type WebTraceHandle } from '../firebase.ts';
import {
  Alert,
  ICON_SVG,
  Inline,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../ui/index.ts';
import {
  channelsForTransaction,
  fileChannel,
  frameCaption,
  isVideo,
  posterOf,
  shiftedTime,
  snapFiles,
  type Snaps,
} from './snapshots.ts';

interface SnapTileProps {
  minute: string;
  file: string;
  thumb: boolean;
  snaps: Snaps;
  onOpen?: () => void;
}

/**
 * One saved picture (or video), or a "?" box when it is missing.
 * `thumb`: the small Transactions-table version wrapped in an accessible button; clicking it opens the viewer.
 * Inside `SnapViewer` (`!thumb`), renders full-size media with a per-frame refresh button.
 *
 * @param props - Component props.
 * @param props.minute - Transaction minute key.
 * @param props.file - File path or filename.
 * @param props.thumb - The small Transactions-table version.
 * @param props.snaps - Gate snapshot state and actions hook.
 * @param props.onOpen - On open.
 * @returns Rendered React element.
 */
function SnapTile({ minute, file, thumb, snaps, onOpen }: SnapTileProps) {
  const snapshot = snaps.snapshots[minute];
  const key = `${minute}/${file}`;
  const video = isVideo(file);
  const saved = snapshot ? snapshot.files.includes(file) : false;
  const mediaSrc = saved ? snaps.src(minute, file) : '';
  const imgRef = useRef<HTMLImageElement>(null);
  const mediaTraceRef = useRef<WebTraceHandle | null>(null);

  const finishMediaTrace = useCallback((result: 'success' | 'error' | 'closed') => {
    const active = mediaTraceRef.current;
    if (!active) return;
    mediaTraceRef.current = null;
    active.putAttribute('result', result);
    active.stop();
  }, []);

  const startClipTrace = useCallback(() => {
    if (mediaTraceRef.current) return;
    const trace = startWebTrace('media_load');
    trace?.putAttribute('kind', 'clip');
    trace?.putAttribute('surface', 'staff');
    mediaTraceRef.current = trace;
  }, []);

  useEffect(() => {
    if (thumb || !saved || !mediaSrc) return undefined;
    if (video) {
      return () => finishMediaTrace('closed');
    }
    const trace = startWebTrace('media_load');
    trace?.putAttribute('kind', 'snapshot');
    trace?.putAttribute('surface', 'staff');
    mediaTraceRef.current = trace;
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      finishMediaTrace('success');
    }
    return () => finishMediaTrace('closed');
  }, [thumb, saved, video, mediaSrc, finishMediaTrace]);

  if (!snapshot) return null;
  const label = `${snaps.channelName(fileChannel(file))} · ${frameCaption(file)}`;
  const partial = saved && snapshot.short ? snapshot.short[file] : 0;
  const shift = saved && snapshot.shifts ? snapshot.shifts[file] : 0;
  const title =
    `${label}${saved ? '' : ` · no ${video ? 'video' : 'picture'}${snapshot.error ? ` (${snapshot.error})` : ''}`}` +
    `${partial ? ` · partial video: ${partial} s of 2 minutes` : ''}` +
    `${shift ? ` · taken at ${shiftedTime(minute, file, shift)} (${shift > 0 ? '+' : ''}${shift} s, no recording at the planned time)` : ''}` +
    `${thumb ? ` · click to see ${video ? 'the videos' : 'every frame'}` : ''}`;

  if (thumb) {
    return (
      <button
        type="button"
        className="snap-tile"
        aria-label={title}
        title={title}
        onClick={(event) => {
          event.stopPropagation();
          onOpen?.();
        }}
        style={{ padding: 0, border: 0, background: 'transparent', cursor: 'pointer' }}
      >
        {!saved ? (
          <span className="snap-missing" aria-hidden="true">
            ?
          </span>
        ) : (
          <img
            className="snap-thumb"
            src={snaps.src(minute, file, video ? posterOf(file) : file)}
            loading="lazy"
            alt={label}
          />
        )}
        {video && saved && (
          <span className="snap-play" aria-hidden="true">
            ▶
          </span>
        )}
        {partial ? <span className="snap-partial">Partial</span> : null}
      </button>
    );
  }

  const busy = Boolean(snaps.refreshing[key]);
  const failed = snaps.errors[key];
  const refreshTitle = busy
    ? `Getting this ${video ? 'video' : 'picture'} again…`
    : failed
      ? `Not refreshed: ${failed}. Click to try again.`
      : `Get ${label} again from the recorder`;

  return (
    <Surface
      level={4}
      pad={8}
      radius="md"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        border: '1px solid var(--mtrl-sys-color-outline-variant)',
      }}
    >
      <div style={{ position: 'relative' }}>
        {!saved ? (
          <div
            className="snap-missing"
            title={title}
            style={{ width: '100%', height: 180, boxSizing: 'border-box', cursor: 'default' }}
          >
            No {video ? 'video' : 'picture'}
          </div>
        ) : video ? (
          <video
            className="snap-full"
            controls
            preload="none"
            title={title}
            poster={snaps.src(minute, file, posterOf(file))}
            src={mediaSrc}
            onLoadStart={startClipTrace}
            onLoadedData={() => finishMediaTrace('success')}
            onError={() => finishMediaTrace('error')}
          />
        ) : (
          <img
            ref={imgRef}
            className="snap-full"
            src={mediaSrc}
            loading="lazy"
            alt={label}
            title={title}
            onLoad={() => finishMediaTrace('success')}
            onError={() => finishMediaTrace('error')}
          />
        )}
        {partial ? <span className="snap-partial">Partial ({partial} s)</span> : null}
      </div>
      <Inline gap={8} align="center" justify="space-between">
        <Typography variant="bodySmall" tone="muted">
          {label}
        </Typography>
        <IconButton
          variant="standard"
          size="xs"
          disabled={busy}
          className={failed ? 'dk-tone-error' : undefined}
          ariaLabel={refreshTitle}
          title={refreshTitle}
          icon={ICON_SVG.refresh}
          onClick={(event) => {
            event.stopPropagation();
            void snaps.refresh(minute, file);
          }}
        />
      </Inline>
      {failed && <Alert severity="error">Not refreshed: {failed}</Alert>}
    </Surface>
  );
}

interface SnapBarProps {
  minute: string;
  snaps: Snaps;
}

/**
 * Progress for a transaction's minute while the snapshot run still has frames to fetch for it.
 *
 * @param props - Component props.
 * @param props.minute - Transaction minute key (`YYYYMMDD-HHMM`).
 * @param props.snaps - Gate snapshot state and actions hook.
 * @returns Rendered React element.
 */
function SnapBar({ minute, snaps }: SnapBarProps) {
  const counts = snaps.byMinute[minute];
  if (!counts) return null;
  const now = minute === snaps.current;
  const barLabel = now
    ? `Downloading ${snaps.noun}: ${counts.done} of ${counts.frames}`
    : 'Waiting for its turn in the snapshot run';
  return (
    <Inline gap={8} align="center" style={{ display: 'inline-flex' }} title={barLabel}>
      <Progress
        variant="linear"
        indeterminate={false}
        value={(counts.done / (counts.frames || 1)) * 100}
        max={100}
        ariaLabel="Snapshot download progress"
        style={{ width: 60 }}
      />
      <Typography variant="bodySmall" tone="muted" tabularNums>
        {now ? `${counts.done} of ${counts.frames}` : 'Waiting'}
      </Typography>
    </Inline>
  );
}

interface SnapCellProps {
  transaction: TransactionRow;
  snaps: Snaps;
  onOpen: (transaction: TransactionRow) => void;
}

/**
 * The Camera cell of a transaction: each channel's first saved frame, a progress bar while the run fetches its
 * minute, or a button that gets that minute's pictures (or video) only.
 *
 * @param props - Component props.
 * @param props.transaction - Transaction record or row.
 * @param props.snaps - Gate snapshot state and actions hook.
 * @param props.onOpen - On open.
 * @returns Rendered React element.
 */
export function SnapCell({ transaction, snaps, onOpen }: SnapCellProps) {
  if (!transaction.camera) {
    return (
      <Typography
        variant="bodySmall"
        tone="muted"
        title="Gate data transfers, hold-open events and other gate commands don't get camera footage"
      >
        —
      </Typography>
    );
  }
  if (snaps.settings && channelsForTransaction(snaps.settings, transaction).length === 0) {
    return (
      <Typography variant="bodySmall" tone="muted" title="No camera assigned to this gate relay">
        —
      </Typography>
    );
  }
  const snapshot = snaps.snapshots[transaction.minute];
  const bar = snaps.byMinute[transaction.minute] ? (
    <SnapBar minute={transaction.minute} snaps={snaps} />
  ) : null;
  const getButton = (title: string) => (
    <Button
      size="xs"
      variant="tonal"
      disabled={snaps.running}
      style={{ whiteSpace: 'nowrap' }}
      title={snaps.running ? 'Wait for the snapshot run to finish' : title}
      onClick={(event) => {
        event.stopPropagation();
        void snaps.runMinute(transaction.minute);
      }}
    >
      {snaps.video ? 'Get video' : 'Get pictures'}
    </Button>
  );
  if (snapshot && snapshot.status === 'removed') {
    return (
      bar || (
        <Inline gap={8} align="center">
          <StatusChip
            size="sm"
            tone="neutral"
            label="Removed"
            title={snapshot.error || undefined}
          />
          {getButton(
            `${snapshot.error ? `${snapshot.error}. ` : ''}Get the camera ${snaps.noun} again from the recorder (it works while the recorder still has this footage)`,
          )}
        </Inline>
      )
    );
  }
  if (!snapshot || (snaps.video && snapshot.files.length && !snapshot.files.some(isVideo))) {
    return bar || getButton(`Get the camera ${snaps.noun} for this minute only`);
  }
  const firsts = new Map<number, string>(); // channel -> its first saved frame, or its first frame when none is saved
  for (const file of snapFiles(snaps.settings, snapshot, transaction)) {
    const channel = fileChannel(file);
    const existing = firsts.get(channel);
    if (
      existing === undefined ||
      (!snapshot.files.includes(existing) && snapshot.files.includes(file))
    )
      firsts.set(channel, file);
  }
  if (firsts.size === 0 && !bar) {
    return (
      <Typography variant="bodySmall" tone="muted">
        —
      </Typography>
    );
  }
  return (
    <Inline gap={4} align="center">
      {[...firsts.values()].map((file) => (
        <SnapTile
          key={file}
          minute={transaction.minute}
          file={file}
          thumb
          snaps={snaps}
          onOpen={() => onOpen(transaction)}
        />
      ))}
      {bar}
    </Inline>
  );
}

export interface CardSnapshotTarget {
  minute: string;
  cardNumber: string;
}

export type SnapshotTarget =
  | Pick<TransactionRow, 'minute' | 'relay' | 'relays' | 'date' | 'time' | 'name' | 'eventType'>
  | CardSnapshotTarget;

interface SnapViewerProps {
  target: SnapshotTarget | null;
  snaps: Snaps;
  onClose: () => void;
}

function snapshotHeadline(target: SnapshotTarget): string {
  if (!('cardNumber' in target))
    return `${target.date} ${target.time} · ${target.name || target.eventType}`;
  const { minute, cardNumber } = target;
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(minute);
  if (!match || !match[1]) return `${minute} · Card #${cardNumber}`;
  return `${match[2]}/${match[3]}/${match[1].slice(2)} ${match[4]}:${match[5]} · Card #${cardNumber}`;
}

/**
 * Every frame (or video) of one transaction's minute, one row per channel.
 *
 * @param props - Component props.
 * @param props.target - Transaction details or a card's snapshot minute.
 * @param props.snaps - Gate snapshot state and actions hook.
 * @param props.onClose - Callback invoked when the layer closes.
 * @returns Rendered React element.
 */
export function SnapViewer({ target, snaps, onClose }: SnapViewerProps) {
  const snapshot = target && snaps.snapshots[target.minute];
  const transaction = target && 'relay' in target ? target : undefined;
  const byChannel = new Map<number, string[]>();
  if (snapshot)
    for (const file of snapFiles(snaps.settings, snapshot, transaction))
      byChannel.set(fileChannel(file), [...(byChannel.get(fileChannel(file)) || []), file]);
  const isOpen = Boolean(snapshot);
  useBackLayer(isOpen, onClose);
  const headline = target ? snapshotHeadline(target) : '';
  return (
    <OverlayHost open={isOpen}>
      <Dialog
        open
        size="medium"
        className="dk-dialog-wide"
        style={{ '--dk-dialog-max-width': '820px' } as CSSProperties}
        headline={headline}
        closeButton
        divider
        onClose={onClose}
        actions={
          <Button variant="text" onClick={onClose}>
            Close
          </Button>
        }
      >
        <Stack gap={16}>
          {target &&
            [...byChannel]
              .sort((a, b) => a[0] - b[0])
              .map(([ch, files]) => (
                <div key={ch} className={files.length === 1 ? 'snap-grid one' : 'snap-grid'}>
                  {files.map((file) => (
                    <SnapTile
                      key={file}
                      minute={target.minute}
                      file={file}
                      thumb={false}
                      snaps={snaps}
                    />
                  ))}
                </div>
              ))}
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}
