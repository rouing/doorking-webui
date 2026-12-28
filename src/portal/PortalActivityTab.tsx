/**
 * @module web/ui/portal/PortalActivityTab
 *
 * Resident Portal "Activity" tab: own-unit gate events, suspicious-activity reporting dialog,
 * and multi-file camera snapshot/video viewer backed by actual saved `row.snapshotFiles`.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type SyntheticEvent,
} from 'react';
import { Button, Dialog, Divider, IconButton, TextField } from 'material/react';
import type { PortalActivityReply, TransactionRow } from '../types.ts';
import { isVideo } from '../camera/snapshots.ts';
import { startWebTrace, type WebTraceHandle } from '../firebase.ts';
import { eventTypeLabel, txTone } from '../format.ts';
import { posterFile } from '../lib/shared.ts';
import { useBackLayer } from '../back.ts';
import {
  Alert,
  ICON_SVG,
  Icon,
  Inline,
  Skeleton,
  Stack,
  StatusChip,
  Surface,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';
import { portalUrl } from './usePortalData.ts';

function accessChipTone(row: TransactionRow): StatusChipTone {
  const tone = txTone(row);
  if (tone === 'green') return 'success';
  if (tone === 'red') return 'error';
  if (tone === 'amber') return 'warning';
  return 'neutral';
}

interface PortalActivityTabProps {
  gatePhone: string;
  unitCode: string;
  activity: PortalActivityReply | null;
  loading: boolean;
  offline: boolean;
  reporting: boolean;
  onRefresh: () => void;
  onSubmitReport: (row: TransactionRow, note: string) => Promise<boolean>;
}

export function PortalActivityTab({
  gatePhone,
  unitCode,
  activity,
  loading,
  offline,
  reporting,
  onRefresh,
  onSubmitReport,
}: PortalActivityTabProps) {
  const [reportRow, setReportRow] = useState<TransactionRow | null>(null);
  const [reportNote, setReportNote] = useState('');
  const [snapRow, setSnapRow] = useState<TransactionRow | null>(null);
  const [activeFile, setActiveFile] = useState('');
  const snapImgRef = useRef<HTMLImageElement>(null);
  const mediaTraceRef = useRef<WebTraceHandle | null>(null);

  const finishMediaTrace = useCallback((result: 'success' | 'error' | 'closed') => {
    const active = mediaTraceRef.current;
    if (!active) return;
    mediaTraceRef.current = null;
    active.putAttribute('result', result);
    active.stop();
  }, []);

  useBackLayer(reportRow !== null, () => {
    if (!reporting) setReportRow(null);
  });
  useBackLayer(snapRow !== null, () => setSnapRow(null));

  const openSnapshots = (row: TransactionRow) => {
    const files = row.snapshotFiles && row.snapshotFiles.length ? row.snapshotFiles : [];
    setSnapRow(row);
    setActiveFile(files[0] || '');
  };

  useEffect(() => {
    if (!snapRow || !activeFile) return undefined;
    const video = isVideo(activeFile);
    const trace = startWebTrace('media_load');
    trace?.putAttribute('kind', video ? 'clip' : 'snapshot');
    trace?.putAttribute('surface', 'portal');
    mediaTraceRef.current = trace;
    if (
      !video &&
      snapImgRef.current &&
      snapImgRef.current.complete &&
      snapImgRef.current.naturalWidth > 0
    ) {
      finishMediaTrace('success');
    }
    return () => finishMediaTrace('closed');
  }, [snapRow, activeFile, finishMediaTrace]);

  const submitReport = async () => {
    if (!reportRow) return;
    if (await onSubmitReport(reportRow, reportNote)) {
      setReportRow(null);
      setReportNote('');
    }
  };

  const handleReportSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitReport();
  };

  const snapFiles = snapRow?.snapshotFiles || [];
  const fileUrl = (minute: string, file: string) =>
    portalUrl(
      gatePhone,
      `/snapshots/${minute}/${encodeURIComponent(file)}?code=${encodeURIComponent(unitCode)}`,
    );

  return (
    <>
      <Surface level={1} pad={16}>
        <Stack gap={12}>
          <Inline gap={8} align="center" justify="space-between">
            <Typography variant="titleLarge" as="h2">
              Recent Activity
            </Typography>
            <Button
              size="xs"
              variant="tonal"
              loading={loading}
              disabled={offline || loading}
              icon={ICON_SVG.refresh}
              onClick={onRefresh}
            >
              Refresh
            </Button>
          </Inline>
          {loading && !activity ? (
            <Stack gap={8}>
              <Skeleton variant="rounded" height={56} />
              <Skeleton variant="rounded" height={56} />
            </Stack>
          ) : !activity || !activity.rows.length ? (
            <Typography variant="bodyMedium" tone="muted">
              No recent gate activity recorded for your unit yet.
            </Typography>
          ) : (
            <Stack gap={10}>
              {activity.rows.map((row, index) => {
                const files = row.snapshotFiles || [];
                const hasVideo = files.some(isVideo);
                const chipTone = accessChipTone(row);
                return (
                  <Fragment key={`${row.source || 'gate'}-${row.txKey || row.ts}`}>
                    {index > 0 && <Divider />}
                    <div style={{ paddingTop: 4 }}>
                      <Stack gap={6}>
                        <Inline gap={8} align="center" justify="space-between" wrap>
                          <Inline gap={8} align="center" wrap>
                            {row.source === 'portal' ? (
                              <StatusChip size="sm" tone="primary" label={eventTypeLabel(row)} />
                            ) : (
                              <Typography variant="bodyMedium" style={{ fontWeight: 600 }}>
                                {row.eventType}
                                {row.number ? ` #${row.number}` : ''}
                              </Typography>
                            )}
                            {row.access && (
                              <StatusChip size="sm" tone={chipTone} label={row.access} />
                            )}
                          </Inline>
                          <Typography variant="bodySmall" tone="muted">
                            {row.date} · {row.time}
                          </Typography>
                        </Inline>
                        <Inline gap={8} align="center" justify="space-between" wrap>
                          <Typography variant="bodySmall" tone="muted">
                            {row.relay || ''}
                          </Typography>
                          <Inline gap={8} align="center">
                            {activity.showSnapshots && files.length > 0 && (
                              <Button size="xs" variant="text" onClick={() => openSnapshots(row)}>
                                <Inline gap={6} align="center" as="span">
                                  <Icon name={hasVideo ? 'videocam' : 'photoCamera'} size={18} />
                                  <span>{hasVideo ? 'Video' : 'Photo'}</span>
                                </Inline>
                              </Button>
                            )}
                            {row.reported ? (
                              <StatusChip size="sm" tone="error" label="Reported" />
                            ) : (
                              <Button
                                size="xs"
                                variant="text"
                                className="dk-tone-error"
                                disabled={offline}
                                icon={ICON_SVG.flag}
                                onClick={() => {
                                  setReportRow(row);
                                  setReportNote('');
                                }}
                              >
                                Report suspicious
                              </Button>
                            )}
                          </Inline>
                        </Inline>
                      </Stack>
                    </div>
                  </Fragment>
                );
              })}
            </Stack>
          )}
        </Stack>
      </Surface>

      <Dialog
        open={reportRow !== null}
        size="medium"
        headline="Report suspicious activity"
        noCloseOnScrimClick
        onCancel={(event) => {
          if (reporting) event.preventDefault();
        }}
        onClose={() => {
          if (!reporting) setReportRow(null);
        }}
        actions={
          <>
            <Button variant="text" disabled={reporting} onClick={() => setReportRow(null)}>
              Cancel
            </Button>
            <Button
              variant="filled"
              className="dk-tone-error"
              loading={reporting}
              disabled={reporting || offline}
              onClick={() => {
                void submitReport();
              }}
            >
              Alert administrators
            </Button>
          </>
        }
      >
        <form onSubmit={handleReportSubmit} autoComplete="off">
          <Stack gap={16}>
            {reportRow && (
              <Typography variant="bodyMedium" tone="muted">
                Flagging{' '}
                <strong>
                  {reportRow.eventType} ({reportRow.access})
                </strong>{' '}
                on {reportRow.date} at {reportRow.time}. Community administrators will be alerted
                immediately.
              </Typography>
            )}
            <TextField
              type="multiline"
              label="Optional note"
              placeholder="e.g., I was out of town, lost remote, unknown visitor"
              value={reportNote}
              onInput={(event) => setReportNote(event.detail.value)}
              style={{ width: '100%' }}
            />
          </Stack>
        </form>
      </Dialog>

      <Dialog
        open={snapRow !== null}
        size="medium"
        className="dk-dialog-wide dk-dialog-no-actions"
        style={{ '--dk-dialog-max-width': '820px' } as CSSProperties}
        onClose={() => setSnapRow(null)}
        headline={
          <Inline gap={8} align="center" justify="space-between" style={{ width: '100%' }}>
            <span>Gate camera footage ({snapRow?.minute})</span>
            <IconButton
              size="xs"
              aria-label="Close snapshot viewer"
              icon={ICON_SVG.close}
              onClick={() => setSnapRow(null)}
            />
          </Inline>
        }
      >
        <Stack gap={12} style={{ paddingBottom: 8 }}>
          <Typography variant="bodyMedium" tone="muted">
            Camera footage captured near this gate event.
          </Typography>
          {snapRow && snapFiles.length === 0 ? (
            <Alert severity="info">
              No camera snapshot or video clip is available for this event.
            </Alert>
          ) : snapRow && activeFile ? (
            <Stack gap={12}>
              {snapFiles.length > 1 && (
                <Inline gap={8} wrap>
                  {snapFiles.map((file) => (
                    <Button
                      key={file}
                      size="xs"
                      variant={activeFile === file ? 'filled' : 'tonal'}
                      onClick={() => setActiveFile(file)}
                    >
                      <Inline gap={6} align="center" as="span">
                        <Icon name={isVideo(file) ? 'videocam' : 'photoCamera'} size={18} />
                        <span>{file.replace(/\.(jpg|mp4)$/i, '').toUpperCase()}</span>
                      </Inline>
                    </Button>
                  ))}
                </Inline>
              )}
              {isVideo(activeFile) ? (
                <video
                  key={activeFile}
                  src={fileUrl(snapRow.minute, activeFile)}
                  poster={fileUrl(snapRow.minute, posterFile(activeFile))}
                  controls
                  playsInline
                  onLoadedData={() => finishMediaTrace('success')}
                  onError={() => finishMediaTrace('error')}
                  style={{
                    width: '100%',
                    borderRadius: 12,
                    display: 'block',
                    backgroundColor: '#000',
                    color: '#d1d5db',
                  }}
                />
              ) : (
                <img
                  ref={snapImgRef}
                  key={activeFile}
                  src={fileUrl(snapRow.minute, activeFile)}
                  alt={`Gate snapshot ${snapRow.minute} (${activeFile})`}
                  onLoad={() => finishMediaTrace('success')}
                  onError={() => finishMediaTrace('error')}
                  style={{
                    width: '100%',
                    borderRadius: 12,
                    display: 'block',
                    backgroundColor: '#000',
                    color: '#d1d5db',
                  }}
                />
              )}
            </Stack>
          ) : null}
        </Stack>
      </Dialog>
    </>
  );
}
