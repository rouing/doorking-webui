/**
 * @module web/ui/settings/gate-access/CloudSnapshotsCard
 *
 * Admin-only list and restore UI for DK Cloud portal snapshots captured before sends/overwrites.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, LoadingIndicator } from 'material/react';
import type { CloudSnapshotRestoreReply, CloudSnapshotSummary } from '../../types.ts';
import { errorText, TRANSFER_TIMEOUT_MS, useIsAdmin, type GateApi } from '../../api.ts';
import { useConfirm } from '../../Confirm.tsx';
import { fmtTime } from '../../format.ts';
import { cloudSnapshotReasonLabel, formatSnapshotRestoreSummary } from '../../lib/shared.ts';
import {
  Alert,
  Inline,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../../ui/index.ts';

interface CloudSnapshotsCardProps {
  gapi: GateApi;
  dkCloudEnabled: boolean;
  onRestored: () => void;
}

/**
 * Lists retained DK Cloud portal snapshots (gate admins only) and lets admins restore one into
 * the working copy with passkey step-up confirmation.
 */
export function CloudSnapshotsCard({ gapi, dkCloudEnabled, onRestored }: CloudSnapshotsCardProps) {
  const isAdmin = useIsAdmin();
  const pageDisabled = usePageDisabled();
  const [snapshots, setSnapshots] = useState<CloudSnapshotSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<CloudSnapshotRestoreReply | null>(null);
  const [confirmDialog, confirm] = useConfirm();
  const reqId = useRef(0);

  const load = useCallback(async () => {
    if (!isAdmin) return;
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    try {
      const reply = await gapi<{ snapshots: CloudSnapshotSummary[] }>('GET', '/cloud-snapshots');
      if (reqId.current !== id) return;
      setSnapshots(reply.snapshots || []);
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [gapi, isAdmin]);

  useEffect(() => {
    void load();
    return () => {
      reqId.current += 1;
    };
  }, [load]);

  if (!isAdmin) return null;
  if (!dkCloudEnabled && snapshots.length === 0 && !error) return null;

  const restore = async (snap: CloudSnapshotSummary) => {
    if (restoringId !== null || pageDisabled) return;
    const reason = cloudSnapshotReasonLabel(snap.reason);
    const ok = await confirm({
      title: `Restore snapshot from ${fmtTime(snap.createdAt)}?`,
      action: 'Restore to working copy',
      color: 'red',
      body: `This replaces your working copy with what the portal held ${reason.toLowerCase()}. The gate and the portal do not change until your next send.`,
    });
    if (!ok) return;
    setError('');
    setRestoreResult(null);
    setRestoringId(snap.id);
    try {
      const reply = await gapi<CloudSnapshotRestoreReply>(
        'POST',
        `/cloud-snapshots/${encodeURIComponent(snap.id)}/restore`,
        {},
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      setRestoreResult(reply);
      onRestored();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRestoringId(null);
    }
  };

  const summary = restoreResult ? formatSnapshotRestoreSummary(restoreResult) : null;

  return (
    <Stack gap={12}>
      <Inline gap={12} align="center" justify="space-between" wrap>
        <Stack gap={2} style={{ flex: '1 1 16rem', minWidth: 0 }}>
          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
            Portal snapshots
          </Typography>
          <Typography variant="bodySmall" tone="muted">
            Saved before each DK Cloud send or overwrite. Restoring updates your working copy only;
            the gate and the portal do not change until your next send.
          </Typography>
        </Stack>
        <Button
          type="button"
          size="s"
          variant="tonal"
          disabled={loading || restoringId !== null}
          onClick={() => {
            void load();
          }}
        >
          Refresh
        </Button>
      </Inline>

      {error && <Alert severity="error">{error}</Alert>}

      {summary && restoreResult && (
        <Alert severity={restoreResult.notRestored.length > 0 ? 'warning' : 'success'}>
          <Stack gap={8}>
            <Typography variant="bodyMedium">{summary.headline}</Typography>
            <Typography variant="bodySmall" tone="muted">
              The gate and the portal do not change until your next send.
            </Typography>
            {restoreResult.restored.length > 0 && (
              <Stack gap={2}>
                <Typography variant="labelSmall" style={{ fontWeight: 600 }}>
                  Restored ({restoreResult.restored.length})
                </Typography>
                {restoreResult.restored.map((item, idx) => (
                  <Typography key={`r-${idx}`} variant="bodySmall">
                    {item}
                  </Typography>
                ))}
              </Stack>
            )}
            {restoreResult.notRestored.length > 0 && (
              <Stack gap={2}>
                <Typography variant="labelSmall" style={{ fontWeight: 600 }}>
                  Not restored ({restoreResult.notRestored.length})
                </Typography>
                {restoreResult.notRestored.map((item, idx) => (
                  <Typography key={`n-${idx}`} variant="bodySmall">
                    {item}
                  </Typography>
                ))}
              </Stack>
            )}
          </Stack>
        </Alert>
      )}

      {loading && snapshots.length === 0 ? (
        <Inline gap={8} align="center">
          <LoadingIndicator size={18} aria-label="Loading portal snapshots" />
          <Typography variant="bodyMedium" tone="muted">
            Loading portal snapshots…
          </Typography>
        </Inline>
      ) : snapshots.length === 0 && !error ? (
        <Typography variant="bodyMedium" tone="muted">
          No portal snapshots saved yet.
        </Typography>
      ) : (
        <Stack gap={8}>
          {snapshots.map((snap) => (
            <Surface key={snap.id} level={2} radius="md" pad={12}>
              <Inline gap={12} align="center" justify="space-between" wrap>
                <Stack gap={4} style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <Inline gap={8} align="center" wrap>
                    <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
                      {fmtTime(snap.createdAt)}
                    </Typography>
                    <StatusChip
                      size="sm"
                      tone={snap.reason === 'pre_overwrite' ? 'warning' : 'neutral'}
                      label={cloudSnapshotReasonLabel(snap.reason)}
                    />
                  </Inline>
                </Stack>
                <Button
                  type="button"
                  size="s"
                  variant="tonal"
                  loading={restoringId === snap.id}
                  disabled={pageDisabled || restoringId !== null}
                  onClick={() => {
                    void restore(snap);
                  }}
                >
                  Restore
                </Button>
              </Inline>
            </Surface>
          ))}
        </Stack>
      )}
      {confirmDialog}
    </Stack>
  );
}
