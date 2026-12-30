import type {
  BridgeAdminConfig,
  BridgeAdminConfigUpdate,
  BridgeAdminStatus,
  BridgeAtResult,
  BridgeAuditEvent,
  BridgeAuditPage,
  BridgeBoardVariant,
  BridgeConfigTrialStatus,
  BridgeLocalAuthGrant,
  BridgeLocalUserReveal,
  BridgeLogsPage,
  BridgeOtaStatus,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../../types.ts';

export type AdminTab = 'status' | 'logs' | 'network' | 'device' | 'radio' | 'ota' | 'audit';

export interface BridgeAdminFeedback {
  severity: 'success' | 'error' | 'info' | 'warning';
  text: string;
  offerStatus?: boolean;
}

export interface BridgeAdminClient {
  getStatus: (signal?: AbortSignal) => Promise<BridgeAdminStatus>;
  getConfig: (signal?: AbortSignal) => Promise<BridgeAdminConfig>;
  setConfig: (
    body: BridgeAdminConfigUpdate,
  ) => Promise<{ ok: boolean; trialId: string | null; trialSeconds: number; restarting: boolean }>;
  getConfigTrial: (signal?: AbortSignal) => Promise<BridgeConfigTrialStatus>;
  getLogs: (since?: number, max?: number, signal?: AbortSignal) => Promise<BridgeLogsPage>;
  restart: () => Promise<{ ok: boolean; restarting: boolean }>;
  getRadio: (signal?: AbortSignal) => Promise<BridgeRadioInfo>;
  setRadio: (body: BridgeRadioSettings & { farUnitAcknowledged: true }) => Promise<BridgeAtResult>;
  runRadioAt: (body: { commands: string[]; farUnitAcknowledged: true }) => Promise<BridgeAtResult>;
  recoverRadio: () => Promise<BridgeAtResult>;
  issueLocalAuthGrant: (ttlS?: number) => Promise<BridgeLocalAuthGrant>;
  revealLocalUser: () => Promise<BridgeLocalUserReveal>;
  getAudit: (
    limit?: number,
    before?: number | null,
    signal?: AbortSignal,
  ) => Promise<BridgeAuditPage>;
  startOta: (releaseId: string) => Promise<{
    releaseId: string;
    boardVariant: BridgeBoardVariant;
    version: string;
    status: string;
  }>;
  getOtaStatus: (signal?: AbortSignal) => Promise<{ ota: BridgeOtaStatus | null }>;
  abortOta: () => Promise<{ aborted: boolean }>;
}

export const TERMINAL_OTA_STATUSES = new Set([
  'idle',
  'none',
  'completed',
  'succeeded',
  'failed',
  'aborted',
  'cancelled',
  'error',
]);

export const MAX_POLL_ERRORS = 10;
export const MAX_OTA_REBOOT_POLLS = 20;

export function formatAuditDetail(detail: BridgeAuditEvent['detail']): string {
  if (detail === null || detail === undefined) return '—';
  if (typeof detail === 'string') return detail || '—';
  try {
    return JSON.stringify(detail);
  } catch {
    return '—';
  }
}

export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function isPageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

export function isBridgeBoardVariant(value: string): value is BridgeBoardVariant {
  return value === 'p4-eth' || value === 'p4-wifi6' || value === 'p4-nano';
}
