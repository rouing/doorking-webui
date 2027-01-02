import { ApiError, errorText, type GateApi } from '../api.ts';
import type { GateLoginSaveReply, GateLoginWithHolds } from '../gate-data.ts';
import {
  createEditModelReducer,
  requestBody,
  type EditModelEvent,
  type EditModelState,
} from '../lib/form-edits.ts';
import { advanceCheckJobWatch, type CheckJobWatch } from '../lib/send-state.ts';
import {
  DEFAULT_CONN_TYPE,
  defaultNetPortFor,
  EMPTY_GATE_LINK_FORM,
  loginFormRequest,
  serialBaudChoices,
  type DkCloudOverlayChoice,
} from '../lib/shared.ts';
import type { VersionedResource, VersionedResourceState } from '../lib/versioned-resource.ts';
import type {
  BoardModel,
  BoardRevision,
  BridgeDeviceInfo,
  ConnType,
  GateCapabilities,
  GateLogin,
  Job,
  MemPlus,
  ProfileCheck,
  RelayHold,
  SystemFamily,
} from '../types.ts';

/** Form model edited by GateLoginCard; secret keys (`masterCode`, `dksPassword`) are always `''` in `saved`. */
export type LoginModelShape = typeof EMPTY_GATE_LINK_FORM & {
  masterCode: string;
  connType: ConnType;
  boardModel: BoardModel | null;
  boardRevision: BoardRevision | null;
  memPlus: MemPlus | null;
  dkCloudEnabled: boolean;
  dkCloudEntrySystemId: string | null;
} & Record<string, unknown>;

/** Secret fields of `/login` that never enter the baseline. */
export const LOGIN_SECRET_KEYS = ['masterCode', 'dksPassword'] as const;

export const EMPTY_LOGIN_MODEL: LoginModelShape = {
  ...EMPTY_GATE_LINK_FORM,
  masterCode: '',
  connType: DEFAULT_CONN_TYPE,
  boardModel: null,
  boardRevision: null,
  memPlus: null,
  dkCloudEnabled: false,
  dkCloudEntrySystemId: null,
};

/** Builds the editable baseline from a server `/login` snapshot; secrets are always blanked. */
export function buildSavedLoginModel(reply: GateLogin): LoginModelShape {
  return {
    ...EMPTY_GATE_LINK_FORM,
    masterCode: '',
    dksUser: reply.dksUser,
    dksPassword: '',
    dksPhone: reply.dksPhone ?? '',
    netHost: reply.netHost ?? '',
    netPort: String(reply.netPort ?? defaultNetPortFor(reply.systemFamily)),
    serialDevice: reply.serialDevice ?? '',
    serialBaud:
      reply.serialBaud !== null && reply.serialBaud !== undefined ? String(reply.serialBaud) : '',
    bridgeDevice: reply.bridge?.id ?? '',
    connType: reply.connType ?? DEFAULT_CONN_TYPE,
    boardModel: reply.boardModel ?? null,
    boardRevision: reply.boardRevision ?? null,
    memPlus: reply.memPlus ?? null,
    dkCloudEnabled: reply.dkCloudEnabled === true,
    dkCloudEntrySystemId: reply.dkCloudEntrySystemId ?? null,
  };
}

const ALL_LOGIN_LINK_KEYS: readonly (keyof LoginModelShape)[] = [
  'dksUser',
  'dksPassword',
  'dksPhone',
  'netHost',
  'netPort',
  'serialDevice',
  'serialBaud',
  'bridgeDevice',
  'bridgeClaimCode',
  'bridgeName',
];

const VISIBLE_LINK_KEYS_NETWORK: Partial<Record<keyof LoginModelShape, true>> = {
  netHost: true,
  netPort: true,
};
const VISIBLE_LINK_KEYS_RS232: Partial<Record<keyof LoginModelShape, true>> = {
  serialDevice: true,
  serialBaud: true,
};
const VISIBLE_LINK_KEYS_BRIDGE: Partial<Record<keyof LoginModelShape, true>> = {
  bridgeDevice: true,
  bridgeClaimCode: true,
  bridgeName: true,
};
const VISIBLE_LINK_KEYS_LOCAL_SERIAL: Partial<Record<keyof LoginModelShape, true>> = {
  serialBaud: true,
};
const VISIBLE_LINK_KEYS_DKS: Partial<Record<keyof LoginModelShape, true>> = {
  dksUser: true,
  dksPassword: true,
  dksPhone: true,
};

function visibleLinkKeysFor(connType: ConnType): Partial<Record<keyof LoginModelShape, true>> {
  if (connType === 'network_tcp') return VISIBLE_LINK_KEYS_NETWORK;
  if (connType === 'rs232') return VISIBLE_LINK_KEYS_RS232;
  if (connType === 'serial_bridge') return VISIBLE_LINK_KEYS_BRIDGE;
  if (connType === 'local_serial') return VISIBLE_LINK_KEYS_LOCAL_SERIAL;
  return VISIBLE_LINK_KEYS_DKS;
}

/**
 * Derives locked login model keys from the resulting form values: `boardRevision` is locked
 * when no `boardModel` is set, and link fields not shown for `connType` are locked so drafts
 * survive local toggles and are dropped once locked in saved state or newly locked on reload.
 */
export function loginModelLockedKeys(values: LoginModelShape): (keyof LoginModelShape)[] {
  const locked: (keyof LoginModelShape)[] = [];
  if (!values.boardModel) locked.push('boardRevision');
  const visible = visibleLinkKeysFor(values.connType);
  for (const key of ALL_LOGIN_LINK_KEYS) {
    if (!visible[key]) locked.push(key);
  }
  return locked;
}

/**
 * The board revision the form stands for: none without a board model, even while a revision is stored.
 * Used for display and capability requests; save passes raw `boardRevision` to `profileDiffPayload`,
 * which preserves a dormant revision unless a saved `boardModel` is cleared.
 */
export function effectiveBoardRevision(
  values: Pick<LoginModelShape, 'boardModel' | 'boardRevision'>,
): LoginModelShape['boardRevision'] {
  return values.boardModel ? values.boardRevision : null;
}

/** Login edit-model reducer applying `loginModelLockedKeys` on `reloaded`, `settle`, and `saveOk`. */
export const reduceLoginModel = createEditModelReducer<LoginModelShape>(loginModelLockedKeys);

export interface LoginReloadOptions {
  ownSubmissionId?: string | null;
  awaitingSaveReply?: boolean;
  ownCheckRevision?: string | null;
}

/**
 * Builds the single `reloaded` / `reloadFailed` event for a `/login` resource snapshot.
 * Secrets are never placed in the baseline and are preserved across a revision change only
 * while an own submission awaits its reply, matches `ownSubmissionId`, or matches `ownCheckRevision`.
 */
export function buildLoginReloadEvent(
  resourceState: VersionedResourceState<GateLoginWithHolds>,
  opts: LoginReloadOptions = {},
): EditModelEvent<LoginModelShape> | null {
  if (!resourceState.loaded || !resourceState.data) {
    if (resourceState.error) {
      return {
        type: 'reloadFailed',
        error: `Could not reload the latest gate connection (${resourceState.error}). Retry before saving.`,
      };
    }
    return null;
  }
  const rev = resourceState.revision;
  const keepSecrets =
    Boolean(opts.awaitingSaveReply) ||
    (resourceState.origin.kind === 'save' &&
      Boolean(opts.ownSubmissionId) &&
      resourceState.origin.submissionId === opts.ownSubmissionId) ||
    (opts.ownCheckRevision !== null &&
      opts.ownCheckRevision !== undefined &&
      rev === opts.ownCheckRevision);
  return {
    type: 'reloaded',
    values: buildSavedLoginModel(resourceState.data),
    secretKeys: LOGIN_SECRET_KEYS,
    ...(keepSecrets ? { keepSecretsOnRevisionChange: true } : {}),
    revision: rev,
  };
}

/** Assignment choice paired with the login revision it was based on. */
export interface BridgeAssignChoice {
  assign: boolean;
  basedOn: string | null;
  /** True when the user explicitly toggled the checkbox (a manual off stays off). */
  userSet?: boolean;
}

/**
 * Reconciles a bridge assignment choice against the current login revision.
 * Keeps the captured `basedOn` during a running claim so the owner can refuse on conflict;
 * preserves an explicit manual "no"; otherwise resets the choice when the revision moves and
 * flags `expired` when an explicitly chosen `assign: true` is displaced.
 */
export function reconcileBridgeAssignChoice(
  choice: BridgeAssignChoice | null,
  currentRevision: string | null,
  autoAssign: boolean,
  inFlight: boolean,
): { choice: BridgeAssignChoice; expired: boolean } {
  if (inFlight && choice) return { choice, expired: false };
  if (!choice) {
    return {
      choice: { assign: autoAssign, basedOn: currentRevision, userSet: false },
      expired: false,
    };
  }
  if (choice.basedOn !== currentRevision) {
    const keepManualOff = choice.userSet === true && !choice.assign;
    return {
      choice: {
        assign: keepManualOff ? false : autoAssign,
        basedOn: currentRevision,
        userSet: keepManualOff,
      },
      expired: choice.assign && choice.userSet === true,
    };
  }
  return { choice, expired: false };
}

export type BridgeAssignRequest =
  | { kind: 'use'; bridgeId: string; bridgeName: string }
  | {
      kind: 'claim';
      deviceId: string;
      name: string;
      claimCode: string;
      postClaim: (body: Record<string, unknown>) => Promise<{
        bridge: BridgeDeviceInfo;
        login?: GateLoginWithHolds;
        checking?: boolean;
        jobId?: string;
        revision?: string;
      }>;
    };

/**
 * Pairs a `CheckJobWatch` with the observation number active when the 202 arrived so polls
 * started before the 202 cannot settle the watch, while any later `idle` or replaced job does.
 */
export interface LoginCheckWatch {
  watch: CheckJobWatch;
  sinceObs: number;
}

/**
 * Evaluates a tracked 202 check job against the latest `job` snapshot and its observation number.
 * Ignores observations that began at or before `state.sinceObs` unless the payload already
 * matches `state.watch.jobId`, so a matching job settles immediately while pre-202 polls cannot.
 */
export function advanceLoginCheckWatch(
  state: LoginCheckWatch,
  job: Job | null,
  jobObs: number,
): { state: LoginCheckWatch | null; outcome: 'saveOk' | 'saveFailed' | 'unknown' | null } {
  const isMatchingJob = Boolean(job && 'id' in job && job.id === state.watch.jobId);
  const isFresh = jobObs > state.sinceObs;
  if (!isFresh && !isMatchingJob) {
    return { state, outcome: null };
  }
  const settled = advanceCheckJobWatch(state.watch, job, isFresh);
  if (settled.watch === state.watch) {
    return { state, outcome: settled.outcome };
  }
  return {
    state: settled.watch ? { watch: settled.watch, sinceObs: state.sinceObs } : null,
    outcome: settled.outcome,
  };
}

/**
 * Picks bridge status strictly for the bridge named by the current login snapshot.
 * The server's baud warning applies only to the active bridge.
 */
export function selectBridgeStatusForLogin(
  loginBridgeId: string | null | undefined,
  bridges: readonly BridgeDeviceInfo[],
  serialBaudWarning?: string,
): { bridge: BridgeDeviceInfo | null; serialBaudWarning?: string } {
  const matched = loginBridgeId ? (bridges.find((b) => b.id === loginBridgeId) ?? null) : null;
  return {
    bridge: matched,
    ...(matched?.active && serialBaudWarning ? { serialBaudWarning } : {}),
  };
}

export interface BridgeAssignOutcome {
  status: 'done' | 'checking' | 'unknown' | 'failed';
  bridge?: BridgeDeviceInfo;
  checkWatch: LoginCheckWatch | null;
  message: string;
}

/** Formats the outcome of a tracked bridge check job using `advanceLoginCheckWatch`. */
export function settleBridgeCheckJob(
  state: LoginCheckWatch,
  job: Job | null,
  jobObs: number,
  bridgeName: string,
): BridgeAssignOutcome {
  const settled = advanceLoginCheckWatch(state, job, jobObs);
  if (settled.outcome === 'saveOk') {
    return {
      status: 'done',
      checkWatch: null,
      message: `Switched Serial Bridge to "${bridgeName}".`,
    };
  }
  if (settled.outcome === 'saveFailed') {
    return {
      status: 'failed',
      checkWatch: null,
      message: `Connection check failed for "${bridgeName}".`,
    };
  }
  if (settled.outcome === 'unknown') {
    return {
      status: 'unknown',
      checkWatch: null,
      message: 'The connection check job changed. Connection settings were reloaded.',
    };
  }
  return {
    status: 'checking',
    checkWatch: settled.state,
    message: `Checking connection to "${bridgeName}"…`,
  };
}

/**
 * Executes a bridge "Use for gate" or register-and-assign save through the shared `/login` owner.
 * Enforces that the login revision shown when the user chose still matches the current revision.
 */
export async function executeBridgeAssign(opts: {
  loginResource: VersionedResource<GateLoginWithHolds, Record<string, unknown>, GateLoginSaveReply>;
  expectedRevision: string | null;
  request: BridgeAssignRequest;
  currentJob?: Job | null;
  jobObs?: number;
  getCurrentJob?: () => Job | null;
  getCurrentJobObs?: () => number;
}): Promise<BridgeAssignOutcome> {
  const cur = opts.loginResource.getState();
  if (!cur.loaded || cur.revision === null) {
    throw new Error('Could not save before the current connection loaded. Retry loading first.');
  }
  if (opts.expectedRevision === null || cur.revision !== opts.expectedRevision) {
    void opts.loginResource.load();
    throw new ApiError(
      'The gate connection changed before saving. Review the updated settings and try again.',
      409,
      { code: 'SETTINGS_CHANGED' },
    );
  }
  let createdBridge: BridgeDeviceInfo | undefined;
  let reply: GateLoginSaveReply;
  const label = opts.request.kind === 'use' ? opts.request.bridgeName : opts.request.name.trim();
  const basedOn = opts.expectedRevision;
  if (opts.request.kind === 'use') {
    reply = await opts.loginResource.save(
      {
        connType: 'serial_bridge',
        bridgeDevice: opts.request.bridgeId,
      },
      basedOn,
    );
  } else {
    const { deviceId, name, claimCode, postClaim } = opts.request;
    reply = await opts.loginResource.save(
      {
        deviceId: deviceId.trim(),
        name: name.trim(),
        claimCode: claimCode.trim(),
        assign: true,
      },
      basedOn,
      async (patch, expectedRevision) => {
        const res = await postClaim({ ...patch, expectedRevision });
        createdBridge = res.bridge;
        return {
          ...(res.login ? res.login : {}),
          revision: res.revision,
          checking: res.checking,
          jobId: res.jobId,
        };
      },
    );
  }
  const bridgeName = createdBridge?.name ?? label;
  if (reply.checking) {
    if (reply.jobId) {
      const liveJob = opts.getCurrentJob ? opts.getCurrentJob() : (opts.currentJob ?? null);
      const sinceObs = opts.getCurrentJobObs ? opts.getCurrentJobObs() : (opts.jobObs ?? 0);
      const watch: LoginCheckWatch = {
        watch: { jobId: reply.jobId, seenRunning: false },
        sinceObs,
      };
      const outcome = settleBridgeCheckJob(watch, liveJob, sinceObs, bridgeName);
      return { ...outcome, bridge: createdBridge };
    }
    return {
      status: 'checking',
      bridge: createdBridge,
      checkWatch: null,
      message: `Checking connection to "${bridgeName}"…`,
    };
  }
  return {
    status: 'done',
    bridge: createdBridge,
    checkWatch: null,
    message:
      opts.request.kind === 'claim'
        ? `Registered bridge "${bridgeName}" and switched gate to Serial Bridge.`
        : `Switched Serial Bridge to "${bridgeName}".`,
  };
}

export interface LoginSaveResult {
  status: 'done' | 'checking' | 'unknown' | 'failed';
  message: string;
  checkWatch: LoginCheckWatch | null;
  submitted: Partial<LoginModelShape>;
  reply?: GateLoginSaveReply;
  reloadSession?: boolean;
}

/** Builds the filtered `PUT /login` body and the subset of dirty model keys actually sent. */
export function buildLoginSaveRequest(opts: {
  model: EditModelState<LoginModelShape>;
  saveForm: LoginModelShape;
  connType: ConnType;
  savedConnType: ConnType;
  profileDiff: Record<string, unknown>;
  dkCloudOverlay?: DkCloudOverlayChoice;
  savedLink?: { serialBaud?: number | null; netPort?: number | null };
}): { body: Record<string, unknown>; submitted: Partial<LoginModelShape> } {
  const rawSubmitted = requestBody(opts.model);
  const body = loginFormRequest(
    opts.saveForm,
    rawSubmitted,
    opts.connType,
    opts.savedConnType,
    opts.profileDiff,
    opts.dkCloudOverlay,
    undefined,
    opts.savedLink,
  );
  const submitted = Object.fromEntries(
    Object.entries(rawSubmitted).filter(([key]) => key in body),
  ) as Partial<LoginModelShape>;
  return { body, submitted };
}

/**
 * Executes a `PUT /login` form save through the shared `/login` owner, handling
 * 200 synchronous saves, 202 checking jobs tracked by `jobId`, and 409 conflicts.
 */
export async function executeLoginSave(opts: {
  loginResource: VersionedResource<GateLoginWithHolds, Record<string, unknown>, GateLoginSaveReply>;
  model: EditModelState<LoginModelShape>;
  request: { body: Record<string, unknown>; submitted: Partial<LoginModelShape> };
  hasProfileChange?: boolean;
  currentJob?: Job | null;
  jobObs?: number;
  /** Reads the live job snapshot after awaiting the save reply. */
  getCurrentJob?: () => Job | null;
  /** Reads the latest job observation number (including polls already in flight). */
  getCurrentJobObs?: () => number;
  onlyProfileChanged: boolean;
  onlyOverlayChanged: boolean;
  checkedLabel: string;
  isClientLocal?: boolean;
  flowChanged?: boolean;
  submissionId?: string;
}): Promise<LoginSaveResult> {
  const { body, submitted } = opts.request;
  try {
    if (opts.model.revision === null) {
      throw new Error('Could not save before the current values loaded. Retry loading first.');
    }
    const reply = await opts.loginResource.save(
      body,
      opts.model.revision,
      undefined,
      opts.submissionId,
    );
    if (reply.checking) {
      let checkWatch: LoginCheckWatch | null = null;
      if (reply.jobId) {
        const liveJob = opts.getCurrentJob ? opts.getCurrentJob() : (opts.currentJob ?? null);
        const sinceObs = opts.getCurrentJobObs ? opts.getCurrentJobObs() : (opts.jobObs ?? 0);
        const origin: LoginCheckWatch = {
          watch: { jobId: reply.jobId, seenRunning: false },
          sinceObs,
        };
        const settled = advanceLoginCheckWatch(origin, liveJob, sinceObs);
        checkWatch = settled.state;
        if (settled.outcome === 'saveOk') {
          return {
            status: 'done',
            message: 'Connection verified and saved.',
            checkWatch: null,
            submitted,
            reply,
          };
        }
        if (settled.outcome === 'saveFailed') {
          return {
            status: 'failed',
            message: 'Connection check failed.',
            checkWatch: null,
            submitted,
            reply,
          };
        }
        if (settled.outcome === 'unknown') {
          return {
            status: 'unknown',
            message: 'The connection check job changed. Connection settings were reloaded.',
            checkWatch: null,
            submitted,
            reply,
          };
        }
      }
      return {
        status: 'checking',
        message: `Checking the new ${opts.checkedLabel || 'settings'} with a residents pull. It is saved when the pull succeeds (see Gate connection).`,
        checkWatch,
        submitted,
        reply,
      };
    }
    const message = opts.isClientLocal
      ? reply.changed || opts.flowChanged
        ? opts.onlyProfileChanged && !opts.flowChanged
          ? 'Board profile saved.'
          : 'Local RS-232 connection saved.'
        : 'Nothing changed.'
      : reply.changed
        ? opts.onlyProfileChanged
          ? 'Board profile saved.'
          : opts.onlyOverlayChanged
            ? 'DK Cloud setting saved.'
            : 'DKS login saved.'
        : 'Nothing changed.';
    return { status: 'done', message, checkWatch: null, submitted, reply };
  } catch (err) {
    return {
      status: 'failed',
      message: `Not saved: ${errorText(err)}`,
      checkWatch: null,
      submitted,
      reloadSession: shouldReloadLoginAfterError(err, 'save') && Boolean(opts.hasProfileChange),
    };
  }
}

export interface WebSerialLoginSaveResult {
  ok: boolean;
  profileSaved: boolean;
  /** Revision returned by the own board-profile pre-save, if it committed before verify failed. */
  profileRevision?: string;
  preSave: Record<string, unknown> | null;
  verifyReply?: GateLoginSaveReply;
  errorOutcome?: WebSerialVerifyErrorOutcome;
}

/**
 * Runs the optional board-profile pre-save followed by Local RS-232 master-code verification
 * through the shared `/login` owner so the second save uses the revision returned by the first.
 */
export async function executeWebSerialLoginVerify(opts: {
  loginResource: VersionedResource<GateLoginWithHolds, Record<string, unknown>, GateLoginSaveReply>;
  expectedRevision: string | null;
  stored: Pick<GateLogin, 'boardModel' | 'boardRevision' | 'memPlus' | 'connType' | 'serialBaud'>;
  profileForm: GateProfileForm & { serialBaud: number };
  supportsMemPlus: boolean;
  masterCode: string;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
  submissionId?: string;
  verify: (expectedRevision: string) => Promise<{ revision?: string }>;
}): Promise<WebSerialLoginSaveResult> {
  const preSave = webSerialProfilePreSavePayload(
    opts.stored,
    opts.profileForm,
    opts.supportsMemPlus,
  );
  let profileSaved = false;
  let profileRevision: string | undefined;
  try {
    const startState = opts.loginResource.getState();
    if (!startState.loaded || startState.revision === null) {
      throw new Error('Could not save before the current values loaded. Retry loading first.');
    }
    if (opts.expectedRevision === null || startState.revision !== opts.expectedRevision) {
      throw new ApiError(
        'The gate connection changed while selecting a serial port. Review the updated settings and try again.',
        409,
        { code: 'SETTINGS_CHANGED' },
      );
    }
    let chainBasedOn = opts.expectedRevision;
    if (preSave) {
      opts.onStatus?.('Saving board profile…');
      const preReply = await opts.loginResource.save(
        preSave,
        chainBasedOn,
        undefined,
        opts.submissionId,
      );
      chainBasedOn = preReply.revision ?? chainBasedOn;
      profileRevision = chainBasedOn;
      profileSaved = true;
    }
    if (opts.signal?.aborted) {
      throw new Error('Operation cancelled');
    }
    opts.onStatus?.('Pulling from gate over Local RS-232 to verify master code…');
    const verifyReply = await opts.loginResource.save(
      {
        connType: 'local_serial',
        serialBaud: String(opts.profileForm.serialBaud),
        masterCode: opts.masterCode,
      },
      chainBasedOn,
      (_patch, expectedRevision) => opts.verify(expectedRevision),
      opts.submissionId,
    );
    return { ok: true, profileSaved, profileRevision, preSave, verifyReply };
  } catch (err) {
    return {
      ok: false,
      profileSaved,
      profileRevision,
      preSave,
      errorOutcome: webSerialVerifyErrorOutcome(err, profileSaved, Boolean(opts.signal?.aborted)),
    };
  }
}

export interface GateProfileForm {
  boardModel: BoardModel | null;
  boardRevision: BoardRevision | null;
  memPlus: MemPlus | null;
}

/**
 * Computes only the changed board-profile keys for `PUT /login`.
 * Clearing `boardModel` also clears `boardRevision` when one is stored, and `memPlus` is omitted when unsupported.
 */
export function profileDiffPayload(
  stored: Pick<GateLogin, 'boardModel' | 'boardRevision' | 'memPlus'>,
  form: GateProfileForm,
  supportsMemPlus: boolean,
): Record<string, unknown> {
  const storedModel = stored.boardModel ?? null;
  const storedRevision = stored.boardRevision ?? null;
  const storedMemPlus = stored.memPlus ?? null;
  const modelChangedToNull = storedModel !== null && form.boardModel === null;
  const nextRevision = modelChangedToNull ? null : form.boardRevision;
  const diff: Record<string, unknown> = {};
  if (form.boardModel !== storedModel) diff.boardModel = form.boardModel;
  if (
    (modelChangedToNull && storedRevision !== null) ||
    (form.boardModel !== null && nextRevision !== storedRevision)
  ) {
    diff.boardRevision = nextRevision;
  }
  if (supportsMemPlus && form.memPlus !== storedMemPlus) diff.memPlus = form.memPlus;
  return diff;
}

/**
 * Builds the profile-only `PUT /login` pre-save body for the Web Serial master-code verify path.
 * Never includes `masterCode` or `connType`; includes `serialBaud` only when stored `local_serial` baud changed.
 */
export function webSerialProfilePreSavePayload(
  stored: Pick<GateLogin, 'boardModel' | 'boardRevision' | 'memPlus' | 'connType' | 'serialBaud'>,
  form: GateProfileForm & { serialBaud: number },
  supportsMemPlus: boolean,
): Record<string, unknown> | null {
  const diff = profileDiffPayload(stored, form, supportsMemPlus);
  if (Object.keys(diff).length === 0) return null;
  if (stored.connType === 'local_serial' && form.serialBaud !== stored.serialBaud) {
    diff.serialBaud = form.serialBaud;
  }
  return diff;
}

/**
 * Removes the server's hold record for a relay without contacting the gate board.
 */
export async function removeRelayHoldRecord(gapi: GateApi, relay: number): Promise<RelayHold[]> {
  const reply = await gapi<{ relayHolds?: RelayHold[] }>('DELETE', `/relays/${relay}/hold-record`);
  return reply.relayHolds ?? [];
}

/**
 * Whether `GET /login` should be re-read (updating stored login state only) after an API error.
 * `SETTINGS_CHANGED` conflicts are reloaded once by the resource owner itself.
 */
export function shouldReloadLoginAfterError(err: unknown, mode: 'save' | 'removeHold'): boolean {
  if (!(err instanceof ApiError)) return false;
  if (mode === 'save') return err.status === 409 && err.code !== 'SETTINGS_CHANGED';
  return err.status === 404;
}

export interface WebSerialVerifyErrorOutcome {
  message: string;
  reloadLogin: boolean;
}

/**
 * Tracks dropped-edit keys while a 202 connection check is running so a successful own check
 * never flashes a "Settings changed elsewhere" notice before the job settles to done.
 */
export function resolveCheckDroppedNotice(opts: {
  pending: readonly (keyof LoginModelShape)[];
  latestDropped: readonly (keyof LoginModelShape)[];
  checkActive: boolean;
  outcome: 'saveOk' | 'saveFailed' | 'unknown' | null;
}): { pending: (keyof LoginModelShape)[]; visible: (keyof LoginModelShape)[] } {
  const merged = Array.from(new Set([...opts.pending, ...opts.latestDropped]));
  if (opts.outcome === 'saveOk') {
    return { pending: [], visible: [] };
  }
  if (opts.outcome === 'saveFailed' || opts.outcome === 'unknown') {
    return { pending: [], visible: merged };
  }
  if (opts.checkActive) {
    return { pending: merged, visible: [] };
  }
  return { pending: [], visible: [...opts.latestDropped] };
}

/**
 * Settles typed secrets that were temporarily held when a `gate` reload arrived before
 * the in-flight save's HTTP answer returned. Keeps them without notice when the reply's
 * revision matches that reload (both `done` and `checking`) or when an own check already
 * finished; otherwise drops only the secret keys that were actually typed.
 */
export function settleInFlightSecretHold(opts: {
  inFlightReloadRevision: string | null;
  replyRevision: string | null;
  /** Revision committed by an own pre-save (e.g. Web Serial profile save) before verification failed. */
  confirmedProfileRevision?: string | null;
  replyChecking?: boolean;
  status: 'done' | 'checking' | 'unknown' | 'failed';
  typedSecretKeys: readonly (keyof LoginModelShape)[];
}): { dropSecrets: boolean; droppedKeys: (keyof LoginModelShape)[] } {
  if (opts.inFlightReloadRevision === null || opts.typedSecretKeys.length === 0) {
    return { dropSecrets: false, droppedKeys: [] };
  }
  if (opts.status === 'done' && opts.replyChecking) {
    return { dropSecrets: false, droppedKeys: [] };
  }
  if (
    opts.confirmedProfileRevision !== null &&
    opts.confirmedProfileRevision !== undefined &&
    opts.inFlightReloadRevision === opts.confirmedProfileRevision
  ) {
    return { dropSecrets: false, droppedKeys: [] };
  }
  if (opts.replyRevision !== null && opts.inFlightReloadRevision === opts.replyRevision) {
    return { dropSecrets: false, droppedKeys: [] };
  }
  return { dropSecrets: true, droppedKeys: [...opts.typedSecretKeys] };
}

/**
 * Formats the error banner and side effects when the Web Serial master-code verify flow fails.
 * When the profile-only pre-save already succeeded, the stored login and session metadata must be refreshed.
 */
export function webSerialVerifyErrorOutcome(
  err: unknown,
  profileSaved: boolean,
  aborted: boolean,
): WebSerialVerifyErrorOutcome {
  const errName = (err as { name?: string } | null)?.name;
  const cancelled = aborted || errName === 'NotFoundError';
  if (profileSaved) {
    return {
      message: cancelled
        ? 'Board profile saved; verification cancelled.'
        : `Board profile saved; master code not verified: ${errorText(err)}`,
      reloadLogin: true,
    };
  }
  return {
    message: cancelled ? 'Verification cancelled.' : `Not saved: ${errorText(err)}`,
    reloadLogin: shouldReloadLoginAfterError(err, 'save'),
  };
}

/**
 * Returns non-blocking advisory text for a `profileCheck` mismatch without decoding `chip`.
 */
export function formatProfileMismatchNotice(
  systemFamily: SystemFamily,
  profileCheck?: ProfileCheck,
): string | null {
  if (profileCheck?.state !== 'mismatch') return null;
  if (systemFamily === 'series4e') {
    return 'The last pull reports a different MemPLUS setting than the profile saved here. This notice is advisory only and does not block pulls or sends.';
  }
  if (systemFamily === 'series30') {
    return 'The last pull reports a different board model than the profile saved here. This notice is advisory only and does not block pulls or sends.';
  }
  return 'The last pull reports a different board profile than the one saved here. This notice is advisory only and does not block pulls or sends.';
}

/**
 * True when an unedited stored `serialBaud` is already outside saved capabilities and remains
 * outside target capabilities, matching the server rule that preserves it on unrelated saves.
 * Returns false when `local_serial` master-code verification will open Web Serial.
 */
export function isPreservedUnsupportedSerialBaud(opts: {
  connType: ConnType;
  connTypeChanged: boolean;
  serialBaudEdited: boolean;
  savedSerialBaud: number | null;
  savedCapabilities: GateCapabilities | null | undefined;
  offeredBaud: number | null;
  verifyingMasterCode?: boolean;
}): boolean {
  if (opts.connType !== 'rs232' && opts.connType !== 'local_serial') return false;
  if (opts.connTypeChanged || opts.serialBaudEdited) return false;
  if (opts.savedSerialBaud === null) return false;
  if (opts.offeredBaud !== null) return false;
  if (opts.connType === 'local_serial' && opts.verifyingMasterCode) return false;
  return !serialBaudChoices(opts.savedCapabilities).bauds.some((b) => b === opts.savedSerialBaud);
}
