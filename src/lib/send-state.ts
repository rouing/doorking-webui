/**
 * @module lib/send-state
 *
 * Pure state/decision helpers for working-copy send/reset availability, `sendBlockers` grouping,
 * DK Cloud job recovery actions, and Web Serial Send gating.
 */
import type {
  CloudConflictItem,
  ConflictView,
  GateCapabilities,
  Job,
  ResidentsReply,
  SendBlocker,
  SendPreview,
} from '../types.ts';

export const SERIES1812_WRITES_DISABLED_NOTE =
  'Sending changes to 1812 gates is currently disabled on this server.';

/** The working copy's state: label, color, send/reset flags, and unresolved conflicts. */
export interface WorkingCopyState {
  edited: boolean;
  portalReconcilePending: boolean;
  nonBinaryPending: boolean;
  /** True when a send is needed (`edited || portalReconcilePending || nonBinaryPending`). */
  needsSend: boolean;
  conflicts: ConflictView[];
  label: string;
  color: 'gray' | 'red' | 'amber' | 'green';
}

/** Splits server `sendBlockers` into board-profile and DK Cloud groups. */
export function splitSendBlockers(sendBlockers: readonly SendBlocker[]) {
  const boardProfile: SendBlocker[] = [];
  const dkCloud: SendBlocker[] = [];
  for (const blocker of sendBlockers) {
    if (blocker.source === 'dk_cloud') {
      dkCloud.push(blocker);
    } else {
      boardProfile.push(blocker);
    }
  }
  return {
    boardProfile,
    dkCloud,
    hasAny: sendBlockers.length > 0,
  };
}

/** Builds the `POST /send` request body, pinning `expectedDiffHash` to the preview shown. */
export function buildSendBody(
  preview: Pick<SendPreview, 'diffHash'>,
  options?: { forceOverwrite?: boolean },
): { confirm: true; forceOverwrite?: true; expectedDiffHash: string } {
  return {
    confirm: true,
    ...(options?.forceOverwrite ? { forceOverwrite: true as const } : {}),
    expectedDiffHash: preview.diffHash,
  };
}

/** Returns Reset confirmation body and post-reset status text honoring pending DK Cloud flags. */
export function resetCopy(
  workingCopy: Pick<WorkingCopyState, 'portalReconcilePending' | 'nonBinaryPending'>,
): { body: string; doneMessage: string } {
  const remaining: string[] = [];
  if (workingCopy.portalReconcilePending) remaining.push('pending DK Cloud send');
  if (workingCopy.nonBinaryPending) remaining.push('saved Tracker settings');
  if (remaining.length === 0) {
    return {
      body: 'Throw away every change not sent to the gate (on every page), so the working copy matches what the gate holds (as of the last pull)?',
      doneMessage: 'Working copy reset to the gate.',
    };
  }
  const stays = remaining.join(' and ');
  return {
    body: `Throw away every edit not sent to the gate (on every page)? The ${stays} will stay and still need to be sent.`,
    doneMessage: `Edits discarded. The ${stays} still need to be sent.`,
  };
}

/** Computes whether Send and Reset should be enabled for the current working-copy state. */
export function gateActionAvailability(opts: {
  workingCopy: Pick<WorkingCopyState, 'edited' | 'needsSend' | 'conflicts'>;
  hasWorkingCopy: boolean;
  running: boolean;
}): { canSend: boolean; canReset: boolean } {
  const hasConflicts = opts.workingCopy.conflicts.length > 0;
  return {
    canSend: !opts.running && opts.workingCopy.needsSend && !hasConflicts,
    canReset: !opts.running && opts.hasWorkingCopy && (opts.workingCopy.edited || hasConflicts),
  };
}

/** True when an edited working copy with no conflicts can be sent over Web Serial (independent of `running`). */
export function canLocalSerialSend(
  workingCopy: Pick<WorkingCopyState, 'edited' | 'conflicts'>,
): boolean {
  return workingCopy.edited && workingCopy.conflicts.length === 0;
}

export type SerialPreviewAction = 'keep' | 'clear' | 'fetch';

/**
 * Decides whether `WebSerialModal` should keep, clear, or fetch its `GET /send` preview.
 * A finished transfer consumes its preview (`previewConsumed`) until `canSend` clears
 * or a fresh preview is explicitly requested.
 */
export function resolveSerialPreviewAction(opts: {
  open: boolean;
  mode: string;
  canSend: boolean;
  readOnly: boolean;
  isAdmin: boolean;
  serialSendAllowed: boolean;
  transferActive: boolean;
  previewConsumed: boolean;
  hasPreview: boolean;
}): SerialPreviewAction {
  if (opts.transferActive) return 'keep';
  if (
    !opts.open ||
    opts.mode !== 'send' ||
    opts.readOnly ||
    !opts.isAdmin ||
    !opts.serialSendAllowed ||
    !opts.canSend
  ) {
    return 'clear';
  }
  if (opts.previewConsumed || opts.hasPreview) return 'keep';
  return 'fetch';
}

/** Returns a stable identity key for a job (empty string when null or idle). */
export function jobIdentity(
  job: Pick<Job, 'state' | 'what' | 'startedAt' | 'finishedAt' | 'errorCode' | 'recovery'> | null,
): string {
  if (!job || job.state === 'idle') return '';
  return [
    job.state,
    job.what ?? '',
    job.startedAt ?? '',
    job.finishedAt ?? '',
    job.errorCode ?? '',
    job.recovery ?? '',
  ].join('|');
}

export interface CheckJobWatch {
  jobId: string;
  seenRunning: boolean;
}

/**
 * Tracks a `202 { checking: true, jobId }` check job by its unique server `jobId`.
 * Any confirmed post-202 `idle` or replaced job reports `'unknown'` so the form reloads
 * login and frees Save instead of hanging even if `running` was never observed.
 */
export function advanceCheckJobWatch(
  watch: CheckJobWatch,
  job:
    | (Pick<Job, 'state' | 'what' | 'startedAt' | 'finishedAt' | 'errorCode' | 'recovery'> & {
        id?: string;
      })
    | null,
  confirmedFresh = true,
): { watch: CheckJobWatch | null; outcome: 'saveOk' | 'saveFailed' | 'unknown' | null } {
  if (!job || job.state === 'idle') {
    if (watch.seenRunning || confirmedFresh) return { watch: null, outcome: 'unknown' };
    return { watch, outcome: null };
  }
  if (job.id && job.id !== watch.jobId) {
    return { watch: null, outcome: 'unknown' };
  }
  if (job.id === watch.jobId) {
    if (job.state === 'running') {
      return watch.seenRunning
        ? { watch, outcome: null }
        : { watch: { ...watch, seenRunning: true }, outcome: null };
    }
    return { watch: null, outcome: job.state === 'done' ? 'saveOk' : 'saveFailed' };
  }
  // Fallback when server job payload omits `id`.
  return { watch, outcome: null };
}

/** True if either the origin job or the gate binding generation changed since preview/dialog open. */
export function isConfirmationStale(opts: {
  originJobKey: string;
  currentJobKey: string;
  originGateGen: number;
  currentGateGen: number;
}): boolean {
  return opts.originJobKey !== opts.currentJobKey || opts.originGateGen !== opts.currentGateGen;
}

export type SerialTransferStatus = 'idle' | 'running' | 'succeeded' | 'failed';

/** Pure state for Web Serial transfer progress and result (independent of preview state). */
export interface SerialTransferState {
  status: SerialTransferStatus;
  progress: number | null;
  summary: string;
  error: string;
  oobError: string;
}

export type SerialTransferEvent =
  | { type: 'reset' }
  | { type: 'start' }
  | { type: 'progress'; percent: number | null }
  | { type: 'succeed'; summary: string }
  | { type: 'fail'; error: string }
  | { type: 'failOob'; message: string }
  | { type: 'clearOob' }
  | { type: 'finishIdle' }
  | { type: 'clearMessages' };

export const INITIAL_SERIAL_TRANSFER_STATE: SerialTransferState = {
  status: 'idle',
  progress: null,
  summary: '',
  error: '',
  oobError: '',
};

/**
 * Reducer governing Web Serial transfer progress/result.
 * `status === 'succeeded'` is the sole state that may show "Complete" / 100%.
 * Failures always move to `status: 'failed'` and clear `progress` to `null`.
 */
export function serialTransferReducer(
  state: SerialTransferState,
  event: SerialTransferEvent,
): SerialTransferState {
  switch (event.type) {
    case 'reset':
      return INITIAL_SERIAL_TRANSFER_STATE;
    case 'start':
      return {
        status: 'running',
        progress: null,
        summary: '',
        error: '',
        oobError: '',
      };
    case 'progress':
      if (state.status !== 'running') return state;
      return { ...state, progress: event.percent };
    case 'succeed':
      return {
        status: 'succeeded',
        progress: 100,
        summary: event.summary,
        error: '',
        oobError: '',
      };
    case 'fail':
      return {
        status: 'failed',
        progress: null,
        summary: '',
        error: event.error,
        oobError: '',
      };
    case 'failOob':
      return {
        status: 'failed',
        progress: null,
        summary: '',
        error: '',
        oobError: event.message,
      };
    case 'clearOob':
      return state.oobError ? { ...state, oobError: '' } : state;
    case 'finishIdle':
      return state.status === 'running' ? { ...state, status: 'idle', progress: null } : state;
    case 'clearMessages':
      if (!state.summary && !state.error && !state.oobError) return state;
      return {
        ...state,
        status: state.status === 'running' ? 'running' : 'idle',
        progress: state.status === 'running' ? state.progress : null,
        summary: '',
        error: '',
        oobError: '',
      };
  }
}

/** Label for the Web Serial progress bar ("Complete" exists only when `status === 'succeeded'`). */
export function serialProgressLabel(
  state: Pick<SerialTransferState, 'status'>,
  phaseLabel: string | null,
): string {
  if (phaseLabel) return phaseLabel;
  if (state.status === 'succeeded') return 'Complete';
  if (state.status === 'failed') return 'Failed';
  return 'Working…';
}

/** Derives UI label, color, pending flags, and conflict list from `residents.cache`. */
export function workingCopyState(cache: ResidentsReply['cache'] | null): WorkingCopyState {
  const edited = Boolean(cache?.edited);
  const portalReconcilePending = Boolean(cache?.portalReconcilePending);
  const nonBinaryPending = Boolean(cache?.nonBinaryPending);
  const needsSend = edited || portalReconcilePending || nonBinaryPending;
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
        : portalReconcilePending
          ? (['last send needs verification', 'amber'] as const)
          : nonBinaryPending
            ? (['Tracker settings not sent to the gate', 'amber'] as const)
            : (['matches the gate', 'green'] as const);
  return {
    edited,
    portalReconcilePending,
    nonBinaryPending,
    needsSend,
    conflicts,
    label,
    color,
  };
}

/** Formats one sanitized DK Cloud conflict item as a readable line. */
export function formatCloudConflict(item: CloudConflictItem): string {
  const code = item.directoryCode?.trim();
  const subject = code ? `${item.kind} ${code}` : item.kind;
  return item.fields.length > 0 ? `${subject}: ${item.fields.join(', ')}` : subject;
}

export interface JobRecoveryView {
  showOverwrite: boolean;
  showRetry: boolean;
  showPortalLink: boolean;
  showPull: boolean;
  pullDisabled?: boolean;
  retryDisabled?: boolean;
  instruction: string;
  conflictLines: string[];
}

/** Returns the fence expiry formatted as a local time string while active, or `null`. */
export function activeAccountFenceLabel(
  accountFenceUntil: string | undefined,
  nowMs = Date.now(),
): string | null {
  if (!accountFenceUntil) return null;
  const fenceMs = Date.parse(accountFenceUntil);
  if (!Number.isFinite(fenceMs) || fenceMs <= nowMs) return null;
  return new Date(fenceMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Plain-English notice shown while an active DK Cloud account fence blocks sending and pulling. */
export function accountFenceMessage(localTime: string): string {
  return `The last send may still be running. You can send again or pull residents at ${localTime}.`;
}

/** Formats the JobDock heading for a job based on its kind, status, and `sendResult`. */
export function formatJobTitle(
  what: string | undefined,
  state: Job['state'],
  sendResult?: Job['sendResult'],
): string {
  const w = (what || '').toLowerCase();
  if (state === 'done') {
    if (w === 'transactions') return 'Transactions pulled';
    if (w === 'residents') return 'Residents pulled';
    if (w === 'send') {
      return sendResult === 'earlierSendArrived'
        ? 'The last send had arrived. Nothing more to send.'
        : 'Sent to gate';
    }
    return 'Gate job complete';
  }
  if (state === 'failed') {
    if (sendResult === 'earlierSendArrivedChangesLeft') {
      return 'The last send had arrived. Changes are still waiting.';
    }
    if (sendResult === 'stoppedBeforeSend') {
      return 'Nothing was sent';
    }
  }
  if (w === 'transactions') return 'Pulling transactions';
  if (w === 'residents') return 'Pulling residents';
  if (w === 'send') return 'Sending to gate';
  return what ? `Gate job (${what})` : 'Gate connection';
}

/** Shared conditional wording for Send and Overwrite confirmation dialogs. */
export function sendSummaryCopy(checkGateFirst = false): {
  clockWarning: string;
  physicalGate: string;
  postSendCheck: string;
  overrideHistory: string;
  cloudOverwrite: string;
} {
  if (checkGateFirst) {
    return {
      clockWarning:
        "If the changes are sent, this is a full transfer and will also set the gate's clock.",
      physicalGate: 'If the changes are sent, this changes the physical gate.',
      postSendCheck:
        'If the changes are sent, a residents pull runs afterwards to verify the gate holds these changes.',
      overrideHistory: 'If the changes are sent, this override is recorded in History.',
      cloudOverwrite:
        "If the changes are sent, overwriting replaces those changes with this app's copy.",
    };
  }
  return {
    clockWarning: "This send is a full transfer and will also set the gate's clock.",
    physicalGate: 'This changes the physical gate.',
    postSendCheck: 'A residents pull runs afterwards to verify the gate holds these changes.',
    overrideHistory: 'This override is recorded in History.',
    cloudOverwrite: "Overwriting replaces those changes with this app's copy.",
  };
}

/**
 * Evaluates a `SendPreview`'s timed DK Cloud account fence.
 * When `accountFenceUntil` is a valid ISO timestamp, strips `CLOUD_OPERATION_FENCED` from
 * `sendBlockers` so the timed notice drives disabling and auto-unlocks at expiry; all other
 * blockers stay intact. Fails closed when `accountFenceUntil` is absent or invalid.
 */
export function resolveSendDialogFence(
  preview: Pick<SendPreview, 'sendBlockers' | 'accountFenceUntil' | 'bridgeUnsafeSection'>,
  nowMs = Date.now(),
): {
  fenceLabel: string | null;
  sendBlockers: SendBlocker[];
  actionDisabled: boolean;
} {
  const hasValidFence =
    typeof preview.accountFenceUntil === 'string' &&
    Number.isFinite(Date.parse(preview.accountFenceUntil));
  const fenceLabel = activeAccountFenceLabel(preview.accountFenceUntil, nowMs);
  const sendBlockers = hasValidFence
    ? preview.sendBlockers.filter((b) => b.code !== 'CLOUD_OPERATION_FENCED')
    : [...preview.sendBlockers];
  return {
    fenceLabel,
    sendBlockers,
    actionDisabled: Boolean(
      preview.bridgeUnsafeSection || sendBlockers.length > 0 || fenceLabel !== null,
    ),
  };
}

/** Maps a failed job's `recovery` action or `sendResult` to the UI instruction and buttons offered. */
export function resolveJobRecovery(
  job: Pick<
    Job,
    'state' | 'recovery' | 'errorCode' | 'conflicts' | 'accountFenceUntil' | 'sendResult'
  >,
  isAdmin: boolean,
  nowMs = Date.now(),
): JobRecoveryView | null {
  if (job.state !== 'failed') return null;
  if (job.sendResult === 'earlierSendArrivedChangesLeft') {
    return {
      showOverwrite: false,
      showRetry: isAdmin,
      showPortalLink: false,
      showPull: false,
      instruction: isAdmin ? '' : 'Ask a gate admin to check the remaining changes and send again.',
      conflictLines: [],
    };
  }
  if (!job.recovery) return null;
  const conflictLines = (job.conflicts ?? []).map(formatCloudConflict);
  switch (job.recovery) {
    case 'overwrite':
      return {
        showOverwrite: isAdmin,
        showRetry: false,
        showPortalLink: false,
        showPull: false,
        instruction: isAdmin
          ? 'Changes were made in DK Cloud. Overwriting replaces them and sets the gate clock.'
          : 'Changes were made in DK Cloud. Ask a gate admin to review and overwrite if needed.',
        conflictLines,
      };
    case 'retry':
      return {
        showOverwrite: false,
        showRetry: isAdmin,
        showPortalLink: false,
        showPull: false,
        instruction: isAdmin
          ? 'Send again to finish applying the changes.'
          : 'Ask a gate admin to send again.',
        conflictLines,
      };
    case 'repair_in_portal':
      return {
        showOverwrite: false,
        showRetry: false,
        showPortalLink: true,
        showPull: false,
        // The server's message, shown above this, says whether to fix it in this app or in DK Cloud.
        instruction: 'Fix the problem above, then send again. There is no overwrite option.',
        conflictLines,
      };
    case 'check_pull': {
      if (job.errorCode === 'CLOUD_PARTIAL_APPLY') {
        return {
          showOverwrite: false,
          showRetry: false,
          showPortalLink: false,
          showPull: true,
          instruction: 'Pull residents to check what the gate holds before sending.',
          conflictLines,
        };
      }
      const fenceLabel = activeAccountFenceLabel(job.accountFenceUntil, nowMs);
      if (fenceLabel) {
        return {
          showOverwrite: false,
          showRetry: isAdmin,
          retryDisabled: true,
          showPortalLink: false,
          showPull: true,
          pullDisabled: true,
          instruction: accountFenceMessage(fenceLabel),
          conflictLines,
        };
      }
      const fenceMs = job.accountFenceUntil ? Date.parse(job.accountFenceUntil) : Number.NaN;
      const fenceOver = Number.isFinite(fenceMs) && fenceMs <= nowMs;
      return {
        showOverwrite: false,
        showRetry: isAdmin && fenceOver,
        showPortalLink: false,
        showPull: true,
        instruction:
          isAdmin && fenceOver
            ? 'It is not known whether the gate received the change. Send again reads the gate first, or pull residents to check what the gate holds.'
            : 'It is not known whether the gate received the change. Pull residents to check what the gate holds.',
        conflictLines,
      };
    }
  }
}

/** Returns whether Web Serial Send is allowed for the gate and why when disabled. */
export function webSerialSendAllowed(
  capabilities: Pick<GateCapabilities, 'writesEnabled' | 'supportsLocalSerialSend'>,
  dkCloudEnabled?: boolean,
): { allowed: boolean; reason: string | null } {
  if (!capabilities.writesEnabled) {
    return { allowed: false, reason: SERIES1812_WRITES_DISABLED_NOTE };
  }
  if (!capabilities.supportsLocalSerialSend) {
    return {
      allowed: false,
      reason:
        dkCloudEnabled === true
          ? 'Web Serial Send is turned off while DK Cloud is enabled for this gate.'
          : 'Web Serial Send is not available for this gate.',
    };
  }
  return { allowed: true, reason: null };
}
