import { useState, type ReactNode } from 'react';
import { Button } from 'material/react';
import { Alert, Inline, Stack, Typography } from '../ui/index.ts';
import type { ConflictView, ResidentsReply, SendPreview, SystemFamily } from '../types.ts';
import { errorText, TRANSFER_TIMEOUT_MS, useReadOnly, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { ChangesDiffTable } from './ChangesDiffTable.tsx';
import { FULL_IMAGE_SYNC_1812_NOTE, FULL_IMAGE_SYNC_NOTE } from '../lib/shared.ts';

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

/** The working copy's state: a label and colour for it, whether it has unsent changes, and its conflicts. */
export interface WorkingCopyState {
  edited: boolean;
  conflicts: ConflictView[];
  label: string;
  color: 'gray' | 'red' | 'amber' | 'green';
}

/**
 * Working copy state.
 *
 * @param cache - `ResidentsReply['cache'] | null` value.
 * @returns `WorkingCopyState` result.
 */
export function workingCopyState(cache: ResidentsReply['cache'] | null): WorkingCopyState {
  const edited = Boolean(cache && cache.edited);
  const conflicts = cache ? cache.conflicts : [];
  const [label, color] = !cache
    ? (['no working copy', 'gray'] as const)
    : conflicts.length
      ? ([
          `${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'} to decide`,
          'red',
        ] as const)
      : edited
        ? (['changes not sent to the gate', 'amber'] as const)
        : (['matches the gate', 'green'] as const);
  return { edited, conflicts, label, color };
}

/**
 * Shared confirmation body warning about overriding out-of-band gate changes.
 */
export function OverwriteConfirmBody() {
  return (
    <Stack gap={8}>
      <Typography variant="bodyMedium">
        This system was programmed from another PC since the last pull.
      </Typography>
      <Typography variant="bodyMedium">
        Overwriting sends this app&apos;s copy over what is on the board.
      </Typography>
      <Typography variant="bodyMedium">This override is recorded in History.</Typography>
      <Typography variant="bodyMedium" tone="muted">
        Use Pull instead if you want to keep the changes made from the other PC.
      </Typography>
    </Stack>
  );
}

export interface GateActionsOptions {
  gapi: GateApi;
  workingCopy: WorkingCopyState;
  hasWorkingCopy: boolean;
  running: boolean; // a gate connection is running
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
  overwrite: () => Promise<void>;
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
  onReset,
  onJobStarted,
  onNotify,
  fullImageSync = false,
  systemFamily,
}: GateActionsOptions): GateActions {
  const [dialog, confirm] = useConfirm();
  const imageSyncNote =
    systemFamily === 'series1812' ? FULL_IMAGE_SYNC_1812_NOTE : FULL_IMAGE_SYNC_NOTE;
  const sendLines = fullImageSync ? [SEND_NOTE, imageSyncNote] : [SEND_NOTE];

  async function reset() {
    if (
      !(await confirm({
        title: 'Reset to Gate?',
        action: 'Reset',
        color: 'red',
        body: 'Throw away every change not sent to the gate (on every page), so the working copy matches what the gate holds (as of the last pull)?',
      }))
    )
      return;
    onNotify('Resetting…');
    try {
      await gapi('DELETE', '/working-copy');
      await onReset();
      onNotify('Working copy reset to the gate.');
    } catch (err) {
      onNotify(errorText(err));
    }
  }

  async function send() {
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
      !(await confirm({
        title: 'Send the working copy to the gate?',
        action: 'Send to gate',
        maxWidth: '680px',
        actionDisabled: Boolean(preview.bridgeUnsafeSection || preview.profileBlockers?.length),
        body: <SendSummary preview={preview} lines={sendLines} systemFamily={systemFamily} />,
      }))
    )
      return;
    try {
      await gapi('POST', '/send', { confirm: true }, { timeoutMs: TRANSFER_TIMEOUT_MS });
      onNotify('Sending to the gate; see the progress window.');
      onJobStarted();
    } catch (err) {
      onNotify(errorText(err));
    }
  }

  async function overwrite() {
    if (
      !(await confirm({
        title: 'Overwrite changes on the gate?',
        action: 'Overwrite anyway',
        color: 'red',
        body: <OverwriteConfirmBody />,
      }))
    )
      return;
    try {
      await gapi(
        'POST',
        '/send',
        { confirm: true, forceOverwrite: true },
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      onNotify('Sending to the gate; see the progress window.');
      onJobStarted();
    } catch (err) {
      onNotify(errorText(err));
    }
  }

  const conflicts = workingCopy.conflicts.length > 0;
  return {
    dialog,
    reset,
    send,
    overwrite,
    canSend: !running && workingCopy.edited && !conflicts,
    canReset: !running && hasWorkingCopy && (workingCopy.edited || conflicts),
  };
}

interface SendSummaryProps {
  preview: SendPreview;
  lines: string[];
  systemFamily: SystemFamily;
}

/**
 * What a send changes, for its confirmation dialog: human-readable From -> To changes plus changed block summary.
 *
 * @param props - Component props.
 * @param props.preview - Preview returned by `GET /send`.
 * @param props.lines - Extra informational lines.
 * @returns Rendered React element.
 */
function SendSummary({ preview, lines, systemFamily }: SendSummaryProps) {
  const blocks = Object.entries(preview.changedBlocks).filter(([, changed]) => changed.length);
  const changes = preview.changes || [];
  const is1812 = systemFamily === 'series1812';
  return (
    <Stack gap={12}>
      {preview.bridgeUnsafeSection && (
        <Alert severity="error">
          This directory contains a byte sequence that switches the gate&apos;s radio link into
          command mode (in the {preview.bridgeUnsafeSection} section), so it cannot be sent over the
          bridge. Change the entry that contains it, or send on site over Web Serial.
        </Alert>
      )}
      {preview.profileBlockers && preview.profileBlockers.length > 0 && (
        <Alert severity="error">
          <Stack gap={6}>
            <Typography variant="bodyMedium">
              <strong>Sending is blocked by this gate&apos;s board profile.</strong> There is no
              override; undo the blocked changes below or fix the board profile in System Settings.
            </Typography>
            <ChangesDiffTable
              changes={preview.profileBlockers}
              fromLabel="Gate"
              toLabel="New"
              maxHeight={200}
            />
          </Stack>
        </Alert>
      )}
      <Typography variant="bodyLarge">This changes the physical gate.</Typography>
      {lines.map((line) => (
        <Typography key={line} variant="bodyMedium" tone="muted">
          {line}
        </Typography>
      ))}
      {changes.length > 0 && (
        <ChangesDiffTable changes={changes} fromLabel="Gate" toLabel="New" maxHeight={280} />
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
          A residents pull runs afterwards to verify the gate holds these changes.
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
