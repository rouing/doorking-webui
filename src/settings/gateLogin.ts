import { ApiError, errorText, type GateApi } from '../api.ts';
import type { BoardModel, BoardRevision, GateLogin, MemPlus, ProfileCheck, RelayHold, SystemFamily } from '../types.ts';

export interface GateProfileForm {
  boardModel: BoardModel | null;
  boardRevision: BoardRevision | null;
  memPlus: MemPlus | null;
}

/**
 * Ensures `relayHolds` defaults to an empty array for older server replies.
 */
export function normalizeGateLogin(login: GateLogin): GateLogin & { relayHolds: RelayHold[] } {
  return {
    ...login,
    relayHolds: login.relayHolds ?? [],
  };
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
  const nextRevision = form.boardModel === null ? null : form.boardRevision;
  const diff: Record<string, unknown> = {};
  if (form.boardModel !== storedModel) diff.boardModel = form.boardModel;
  if (nextRevision !== storedRevision) diff.boardRevision = nextRevision;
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
 */
export function shouldReloadLoginAfterError(err: unknown, mode: 'save' | 'removeHold'): boolean {
  if (!(err instanceof ApiError)) return false;
  if (mode === 'save') return err.status === 409;
  return err.status === 404;
}

export interface WebSerialVerifyErrorOutcome {
  message: string;
  reloadLogin: boolean;
  notifyChange: boolean;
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
      notifyChange: true,
    };
  }
  return {
    message: cancelled ? 'Verification cancelled.' : `Not saved: ${errorText(err)}`,
    reloadLogin: shouldReloadLoginAfterError(err, 'save'),
    notifyChange: false,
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
