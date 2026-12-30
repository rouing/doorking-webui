/**
 * @module web/ui/lib/approval-keys
 *
 * Shared `sessionStorage` keys for one-time device and bridge-console approval codes.
 * Kept dependency-free so API, UI, teardown, and Node tests share one source of truth.
 */
export const DEVICE_APPROVE_KEY = 'dk-approve';
export const BRIDGE_APPROVE_CODE_KEY = 'dk-bridge-approve-code';
