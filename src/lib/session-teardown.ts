/**
 * @module web/ui/lib/session-teardown
 *
 * Shared synchronous client teardown for explicit sign-out or loss of an authenticated session.
 */
import { clearPendingAuthSignInMethod, handleWebSignedOut } from '../firebase.ts';
import { clearPortalCache } from '../portal/usePortalData.ts';
import { BRIDGE_APPROVE_CODE_KEY, DEVICE_APPROVE_KEY } from './approval-keys.ts';

/**
 * Clears authenticated diagnostics state, Resident Portal cache, and stored approval codes.
 * Call only on explicit sign-out or when a previously authenticated session ends.
 */
export function endClientSession(): void {
  handleWebSignedOut();
  clearPortalCache();
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(DEVICE_APPROVE_KEY);
    window.sessionStorage.removeItem(BRIDGE_APPROVE_CODE_KEY);
  } catch {
    /* storage blocked */
  }
}

/**
 * Reconciles client state after a session check or signed-out signal and returns the next `wasAuthenticated` flag.
 * Cold signed-out loads clear stale portal cache and pending sign-in markers while keeping approval codes.
 */
export function settleSession(loggedIn: boolean, wasAuthenticated: boolean): boolean {
  if (loggedIn) return true;
  if (wasAuthenticated) {
    endClientSession();
    return false;
  }
  clearPortalCache();
  clearPendingAuthSignInMethod();
  return false;
}
