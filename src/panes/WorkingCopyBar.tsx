import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Button, Dialog } from 'material/react';
import { Alert, Inline, OverlayHost, Stack, Typography } from '../ui/index.ts';
import type {
  ConflictView,
  Job,
  ResidentsReply,
  SendBlocker,
  SendPreview,
  SystemFamily,
} from '../types.ts';
import { errorText, TRANSFER_TIMEOUT_MS, useReadOnly, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { ChangesDiffTable } from './ChangesDiffTable.tsx';
import {
  accountFenceMessage,
  buildSendBody,
  gateActionAvailability,
  isConfirmationStale,
  jobIdentity,
  resetCopy,
  resolveSendDialogFence,
  sendSummaryCopy,
  splitSendBlockers,
  workingCopyState,
  type WorkingCopyState,
} from '../lib/send-state.ts';
import { FULL_IMAGE_SYNC_1812_NOTE, FULL_IMAGE_SYNC_NOTE } from '../lib/shared.ts';

export { workingCopyState, type WorkingCopyState };

interface SendBlockersAlertProps {
  sendBlockers: readonly SendBlocker[];
  tableMaxHeight?: number;
}

/** Shared error alert group rendering board-profile and DK Cloud `sendBlockers`. */
export function SendBlockersAlert({ sendBlockers, tableMaxHeight = 200 }: SendBlockersAlertProps) {
  const blockers = splitSendBlockers(sendBlockers);
  if (!blockers.hasAny) return null;
  return (
    <>
      {blockers.boardProfile.length > 0 && (
        <Alert severity="error">
          <Stack gap={6}>
            <Typography variant="bodyMedium">
              <strong>Sending is blocked by this gate&apos;s board profile.</strong> There is no
              override; undo the blocked changes below or fix the board profile in System Settings.
            </Typography>
            {blockers.boardProfile.map((blocker, idx) => (
              <Stack key={`${blocker.code}-${idx}`} gap={4}>
                <Typography variant="bodyMedium">{blocker.message}</Typography>
                {blocker.change && (
                  <ChangesDiffTable
                    changes={[blocker.change]}
                    fromLabel="Gate"
                    toLabel="New"
                    maxHeight={tableMaxHeight}
                  />
                )}
              </Stack>
            ))}
          </Stack>
        </Alert>
      )}
      {blockers.dkCloud.length > 0 && (
        <Alert severity="error">
          <Stack gap={8}>
            <Typography variant="bodyMedium">
              <strong>Sending is blocked by DK Cloud.</strong>
            </Typography>
            {blockers.dkCloud.map((blocker, idx) => (
              <Stack key={`${blocker.code}-${idx}`} gap={4}>
                <Typography variant="bodyMedium">{blocker.message}</Typography>
                {blocker.change && (
                  <ChangesDiffTable
                    changes={[blocker.change]}
                    fromLabel="Gate"
                    toLabel="New"
                    maxHeight={tableMaxHeight}
                  />
                )}
              </Stack>
            ))}
          </Stack>
        </Alert>
      )}
    </>
  );
}

interface ConflictListProps {
  conflicts: ConflictView[];
  gapi: GateApi;
  onDecided: () => Promise<void> | void;
}

/**
 * Items changed differently at the gate and in the working copy, each with Keep Mine / Keep Gate's (admins).
 * Sending waits until every one is decided.
 *
 * @param props - Component props.
 * @param props.conflicts - Conflicts.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onDecided - On decided.
 * @returns Rendered React element.
 */
export function ConflictList({ conflicts, gapi, onDecided }: ConflictListProps) {
  const readOnly = useReadOnly();
  const [error, setError] = useState('');
  if (!conflicts.length) return null;
  const decide = async (conflict: ConflictView, choice: 'mine' | 'gate') => {
    try {
      await gapi('POST', '/working-copy/conflicts', {
        kind: conflict.kind,
        key: conflict.key,
        choice,
      });
      setError('');
      await onDecided();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Alert severity="error" role="alert">
      <Stack gap={8}>
        <Typography variant="bodyMedium">
          <strong>
            {conflicts.length} change{conflicts.length === 1 ? '' : 's'} to decide before sending.
          </strong>{' '}
          Since your last pull, these were changed at the gate and differently here. Your change is
          kept until you choose.
        </Typography>
        {conflicts.map((conflict) => (
          <Inline key={`${conflict.kind}-${conflict.key}`} gap={12} align="center" wrap>
            <Typography variant="bodyMedium">
              <strong>{conflict.label}</strong>: at the gate {conflict.gate}; yours {conflict.mine}
            </Typography>
            {!readOnly && (
              <Button
                size="xs"
                variant="tonal"
                className="dk-tone-error"
                onClick={() => decide(conflict, 'mine')}
              >
                Keep Mine
              </Button>
            )}
            {!readOnly && (
              <Button
                size="xs"
                variant="text"
                className="dk-tone-error"
                onClick={() => decide(conflict, 'gate')}
              >
                Keep Gate&apos;s
              </Button>
            )}
          </Inline>
        ))}
        {error && (
          <Alert severity="error" style={{ paddingBlock: 4 }}>
            {error}
          </Alert>
        )}
      </Stack>
    </Alert>
  );
}

/**
 * Shared confirmation body warning about overriding out-of-band gate changes.
 */
export function OverwriteConfirmBody({ checkGateFirst = false }: { checkGateFirst?: boolean }) {
  const copy = sendSummaryCopy(checkGateFirst);
  return (
    <Stack gap={8}>
      <Typography variant="bodyMedium">
        This system was programmed from another PC since the last pull.
      </Typography>
      <Typography variant="bodyMedium">
        Overwriting sends this app&apos;s copy over what is on the board.
      </Typography>
      <Typography variant="bodyMedium">{copy.overrideHistory}</Typography>
      <Typography variant="bodyMedium" tone="muted">
        Use Pull instead if you want to keep the changes made from the other PC.
      </Typography>
    </Stack>
  );
}

/**
 * Confirmation body for overwriting changes made directly in DK Cloud.
 */
export function CloudOverwriteConfirmBody({
  checkGateFirst = false,
}: {
  checkGateFirst?: boolean;
}) {
  const copy = sendSummaryCopy(checkGateFirst);
  return (
    <Stack gap={8}>
      <Typography variant="bodyMedium">
        Changes were made in DK Cloud since the last pull.
      </Typography>
      <Typography variant="bodyMedium">{copy.cloudOverwrite}</Typography>
      <Typography variant="bodyMedium">{copy.overrideHistory}</Typography>
    </Stack>
  );
}

export interface GateActionsOptions {
  gapi: GateApi;
  workingCopy: WorkingCopyState;
  hasWorkingCopy: boolean;
  running: boolean; // a gate connection is running
  job?: Job | null;
  gateEventGen?: number;
  onReset: () => Promise<void> | void;
  onJobStarted: () => void;
  onNotify: (text: string) => void; // progress, success and errors
  fullImageSync?: boolean; // the connection type sends the whole board image
  systemFamily: SystemFamily;
}

const SEND_NOTE =
  'Only changes saved to the working copy are sent; unsaved edits on a page stay there.';

export interface GateActions {
  dialog: ReactNode;
  reset: () => Promise<void>;
  send: () => Promise<void>;
  overwrite: (options?: { cloud?: boolean }) => Promise<void>;
  canSend: boolean;
  canReset: boolean;
}

/**
 * Send to gate and Reset to gate for the sidebar's gate connection and the phone's Gate sheet: the actions, and when
 * each is available (`canSend`, `canReset`).
 *
 * @param options - Options object.
 * @param options.gapi - Gate-scoped API fetch helper.
 * @param options.workingCopy - Working copy.
 * @param options.hasWorkingCopy - Has working copy.
 * @param options.running - Running.
 * @param options.onReset - On reset.
 * @param options.onJobStarted - On job started.
 * @param options.onNotify - On notify.
 * @param [options.fullImageSync] - Whether sends move the whole board image (adds a note to the send confirmation).
 * @returns Operation result.
 */
export function useGateActions({
  gapi,
  workingCopy,
  hasWorkingCopy,
  running,
  job = null,
  gateEventGen = 0,
  onReset,
  onJobStarted,
  onNotify,
  fullImageSync = false,
  systemFamily,
}: GateActionsOptions): GateActions {
  const [dialog, confirm, dismiss] = useConfirm();
  const [sendAsk, setSendAsk] = useState<SendPreview | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const sendResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const closeSendDialog = useCallback((ok: boolean) => {
    const fn = sendResolveRef.current;
    sendResolveRef.current = null;
    setSendAsk(null);
    fn?.(ok);
  }, []);
  const dismissSendDialog = useCallback(() => closeSendDialog(false), [closeSendDialog]);
  useBackLayer(sendAsk !== null, dismissSendDialog);

  const sendFenceIso = sendAsk?.accountFenceUntil;
  useEffect(() => {
    if (!sendFenceIso) return;
    const fenceMs = Date.parse(sendFenceIso);
    if (!Number.isFinite(fenceMs)) return;
    const waitMs = fenceMs - Date.now();
    if (waitMs <= 0) {
      setNowMs(Date.now());
      return;
    }
    const timer = setTimeout(() => setNowMs(Date.now()), Math.min(waitMs + 50, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [sendFenceIso]);

  const jobKeyRef = useRef(jobIdentity(job));
  jobKeyRef.current = jobIdentity(job);
  const gateEventGenRef = useRef(gateEventGen);
  gateEventGenRef.current = gateEventGen;
  const lastGateEventGenRef = useRef(gateEventGen);

  useEffect(() => {
    if (lastGateEventGenRef.current === gateEventGen) return;
    lastGateEventGenRef.current = gateEventGen;
    dismiss();
    dismissSendDialog();
  }, [gateEventGen, dismiss, dismissSendDialog]);
  const imageSyncNote =
    systemFamily === 'series1812' ? FULL_IMAGE_SYNC_1812_NOTE : FULL_IMAGE_SYNC_NOTE;
  const sendLines = fullImageSync ? [SEND_NOTE, imageSyncNote] : [SEND_NOTE];

  async function reset() {
    const copy = resetCopy(workingCopy);
    if (
      !(await confirm({
        title: 'Reset to Gate?',
        action: 'Reset',
        color: 'red',
        body: copy.body,
      }))
    )
      return;
    onNotify('Resetting…');
    try {
      const status = await gapi<ResidentsReply['cache']>('DELETE', '/working-copy');
      await onReset();
      onNotify(resetCopy(workingCopyState(status)).doneMessage);
    } catch (err) {
      onNotify(errorText(err));
    }
  }

  async function send() {
    const originJobKey = jobKeyRef.current;
    const originGateGen = gateEventGenRef.current;
    let preview: SendPreview;
    try {
      preview = await gapi<SendPreview>('GET', '/send', undefined, {
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
    } catch (err) {
      onNotify(errorText(err));
      return;
    }
    if (
      isConfirmationStale({
        originJobKey,
        currentJobKey: jobKeyRef.current,
        originGateGen,
        currentGateGen: gateEventGenRef.current,
      })
    ) {
      onNotify(
        'The gate connection or job changed while loading the preview. Review the current state and try again.',
      );
      return;
    }
    const confirmed = await new Promise<boolean>((res) => {
      if (sendResolveRef.current) sendResolveRef.current(false);
      sendResolveRef.current = res;
      setNowMs(Date.now());
      setSendAsk(preview);
    });
    if (!confirmed) return;
    if (
      isConfirmationStale({
        originJobKey,
        currentJobKey: jobKeyRef.current,
        originGateGen,
        currentGateGen: gateEventGenRef.current,
      })
    ) {
      onNotify(
        'The gate connection or job changed while this dialog was open. Review the current state and try again.',
      );
      return;
    }
    try {
      await gapi('POST', '/send', buildSendBody(preview), { timeoutMs: TRANSFER_TIMEOUT_MS });
      onNotify('Sending to the gate; see the progress window.');
      onJobStarted();
    } catch (err) {
      onNotify(errorText(err));
    }
  }

  async function overwrite(options?: { cloud?: boolean }) {
    const cloud = Boolean(options?.cloud);
    const originJobKey = jobKeyRef.current;
    const originGateGen = gateEventGenRef.current;
    let preview: SendPreview;
    try {
      preview = await gapi<SendPreview>('GET', '/send', undefined, {
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
    } catch (err) {
      onNotify(errorText(err));
      return;
    }
    if (
      isConfirmationStale({
        originJobKey,
        currentJobKey: jobKeyRef.current,
        originGateGen,
        currentGateGen: gateEventGenRef.current,
      })
    ) {
      onNotify(
        'The gate connection or job changed while loading the preview. Review the current state and try again.',
      );
      return;
    }
    if (
      !(await confirm({
        title: cloud ? 'Overwrite changes made in DK Cloud?' : 'Overwrite changes on the gate?',
        action: 'Overwrite anyway',
        color: 'red',
        maxWidth: '680px',
        actionDisabled: Boolean(preview.bridgeUnsafeSection || preview.sendBlockers.length > 0),
        body: (
          <Stack gap={12}>
            {cloud ? (
              <CloudOverwriteConfirmBody checkGateFirst={preview.checkGateFirst} />
            ) : (
              <OverwriteConfirmBody checkGateFirst={preview.checkGateFirst} />
            )}
            <SendSummary preview={preview} lines={sendLines} systemFamily={systemFamily} />
          </Stack>
        ),
      }))
    )
      return;
    if (
      isConfirmationStale({
        originJobKey,
        currentJobKey: jobKeyRef.current,
        originGateGen,
        currentGateGen: gateEventGenRef.current,
      })
    ) {
      onNotify(
        'The gate connection or job changed while this dialog was open. Review the current state and try again.',
      );
      return;
    }
    try {
      await gapi('POST', '/send', buildSendBody(preview, { forceOverwrite: true }), {
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      onNotify('Sending to the gate; see the progress window.');
      onJobStarted();
    } catch (err) {
      onNotify(errorText(err));
    }
  }

  const sendFence = sendAsk ? resolveSendDialogFence(sendAsk, nowMs) : null;
  const sendDialog = (
    <OverlayHost open={sendAsk !== null}>
      <Dialog
        open
        headline="Send the working copy to the gate?"
        size="medium"
        className="dk-dialog-wide"
        style={{ '--dk-dialog-max-width': '680px' } as CSSProperties}
        onClose={dismissSendDialog}
        actions={
          <>
            <Button variant="text" onClick={dismissSendDialog}>
              Cancel
            </Button>
            <Button
              variant="filled"
              disabled={sendFence?.actionDisabled ?? false}
              onClick={() => closeSendDialog(true)}
            >
              Send
            </Button>
          </>
        }
      >
        {sendAsk && (
          <SendSummary
            preview={sendAsk}
            lines={sendLines}
            systemFamily={systemFamily}
            fenceLabel={sendFence?.fenceLabel ?? null}
            sendBlockers={sendFence?.sendBlockers}
          />
        )}
      </Dialog>
    </OverlayHost>
  );

  const { canSend, canReset } = gateActionAvailability({ workingCopy, hasWorkingCopy, running });
  return {
    dialog: (
      <>
        {dialog}
        {sendDialog}
      </>
    ),
    reset,
    send,
    overwrite,
    canSend,
    canReset,
  };
}

interface SendSummaryProps {
  preview: SendPreview;
  lines: string[];
  systemFamily: SystemFamily;
  fenceLabel?: string | null;
  sendBlockers?: readonly SendBlocker[];
}

/**
 * What a send changes, for its confirmation dialog: human-readable From -> To changes plus changed block summary.
 *
 * @param props - Component props.
 * @param props.preview - Preview returned by `GET /send`.
 * @param props.lines - Extra informational lines.
 * @returns Rendered React element.
 */
function SendSummary({
  preview,
  lines,
  systemFamily,
  fenceLabel = null,
  sendBlockers = preview.sendBlockers,
}: SendSummaryProps) {
  const blocks = Object.entries(preview.changedBlocks).filter(([, changed]) => changed.length);
  const changes = preview.changes || [];
  const is1812 = systemFamily === 'series1812';
  const copy = sendSummaryCopy(preview.checkGateFirst);
  return (
    <Stack gap={12}>
      {preview.bridgeUnsafeSection && (
        <Alert severity="error">
          This directory contains a byte sequence that switches the gate&apos;s radio link into
          command mode (in the {preview.bridgeUnsafeSection} section), so it cannot be sent over the
          bridge. Change the entry that contains it, or send on site over Web Serial.
        </Alert>
      )}
      <SendBlockersAlert sendBlockers={sendBlockers} />
      {fenceLabel && <Alert severity="warning">{accountFenceMessage(fenceLabel)}</Alert>}
      {preview.checkGateFirst && (
        <Alert severity="info">
          The last send was not completed. The gate is read first; your changes are sent only if
          they are still missing.
        </Alert>
      )}
      {preview.clockWarning && <Alert severity="warning">{copy.clockWarning}</Alert>}
      <Typography variant="bodyLarge">{copy.physicalGate}</Typography>
      {lines.map((line) => (
        <Typography key={line} variant="bodyMedium" tone="muted">
          {line}
        </Typography>
      ))}
      {changes.length > 0 ? (
        <ChangesDiffTable changes={changes} fromLabel="Gate" toLabel="New" maxHeight={280} />
      ) : (
        <Stack gap={4}>
          {preview.portalReconcilePending && (
            <Typography variant="bodyMedium" tone="muted">
              No edits are listed, but the last send did not verify. Sending now checks and finishes
              updating DK Cloud.
            </Typography>
          )}
          {preview.nonBinaryPending && (
            <Typography variant="bodyMedium" tone="muted">
              No edits are listed, but saved Tracker settings differ from DK Cloud and will be
              updated.
            </Typography>
          )}
          {!preview.portalReconcilePending && !preview.nonBinaryPending && (
            <Typography variant="bodyMedium" tone="muted">
              No edits are listed for this send; sending checks that the gate matches.
            </Typography>
          )}
        </Stack>
      )}
      <Stack gap={4}>
        {blocks.map(([file, changed]) => (
          <Typography key={file} variant="bodySmall" tone="muted">
            {file}: block(s) {changed.join(', ')}
          </Typography>
        ))}
        <Typography variant="bodySmall" tone="muted">
          {is1812
            ? `Directory / device counts: ${preview.residentCounts.join(', ')}`
            : `Resident / vendor counts (from names.bin): ${preview.residentCounts.join(', ')}`}
        </Typography>
        <Typography variant="bodySmall" tone="muted">
          {copy.postSendCheck}
        </Typography>
      </Stack>
    </Stack>
  );
}

interface WorkingCopyBarProps {
  cache: ResidentsReply['cache'] | null;
  gapi: GateApi;
  onReload: () => Promise<void>;
}

/**
 * The working copy's conflicts, on the Residents and Vendors pages. Its state, Reset to gate and Send to gate are in
 * the sidebar (phones: the top bar and the Gate tab, GateApp).
 *
 * @param props - Component props.
 * @param props.cache - Cache.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onReload - Callback to reload the gate data.
 * @returns Rendered React element.
 */
export function WorkingCopyBar({ cache, gapi, onReload }: WorkingCopyBarProps) {
  return (
    <ConflictList conflicts={workingCopyState(cache).conflicts} gapi={gapi} onDecided={onReload} />
  );
}
