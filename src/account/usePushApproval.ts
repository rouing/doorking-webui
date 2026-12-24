/**
 * @module web/ui/account/usePushApproval
 *
 * Hook managing the push-notification 2-digit number-match passkey approval flow with the Android app.
 */
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, errorText } from '../api.ts';

export interface PushApprovalStartReply {
  id: string;
  numberMatch: number;
  expiresAt: string;
}

interface PushApprovalStatusReply {
  id: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  approvalCode?: string;
  expiresAt: string;
}

export interface PushApprovalFeedback {
  severity: 'info' | 'success' | 'error';
  text: string;
}

interface UsePushApprovalOptions {
  deviceLabel: () => string;
  onApproved: (approvalCode: string) => void;
  onFeedback: (feedback: PushApprovalFeedback | null) => void;
}

/** Formats remaining approval seconds as `m:ss`. */
export function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Starts and polls an Android push-notification passkey approval request with countdown timer and transient-error retry.
 */
export function usePushApproval({ deviceLabel, onApproved, onFeedback }: UsePushApprovalOptions) {
  const [pendingPush, setPendingPush] = useState<PushApprovalStartReply | null>(null);
  const [pushStarting, setPushStarting] = useState(false);
  const [pushSecondsLeft, setPushSecondsLeft] = useState(0);

  const onApprovedRef = useRef(onApproved);
  onApprovedRef.current = onApproved;
  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;

  async function requestPushApproval() {
    setPushStarting(true);
    onFeedbackRef.current(null);
    try {
      const reply = await api<PushApprovalStartReply>('POST', '/api/me/passkey-approval-requests', {
        deviceLabel: deviceLabel(),
      });
      const expiresMs = Date.parse(reply.expiresAt);
      setPushSecondsLeft(
        Number.isNaN(expiresMs) ? 0 : Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000)),
      );
      setPendingPush(reply);
    } catch (err) {
      onFeedbackRef.current({ severity: 'error', text: errorText(err) });
    }
    setPushStarting(false);
  }

  const cancelPushApproval = () => {
    setPendingPush(null);
  };

  useEffect(() => {
    if (!pendingPush) return;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let transientErrors = 0;
    const expiresMs = Date.parse(pendingPush.expiresAt);

    const updateCountdown = () => {
      if (Number.isNaN(expiresMs)) return;
      setPushSecondsLeft(Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000)));
    };
    updateCountdown();
    const tickTimer = setInterval(updateCountdown, 1000);

    const schedulePoll = () => {
      if (cancelled) return;
      pollTimer = setTimeout(() => {
        void poll();
      }, 2000);
    };

    const poll = async () => {
      if (cancelled) return;
      try {
        const reply = await api<PushApprovalStatusReply>(
          'GET',
          `/api/me/passkey-approval-requests/${encodeURIComponent(pendingPush.id)}`,
        );
        if (cancelled) return;
        transientErrors = 0;
        if (reply.status === 'pending') {
          schedulePoll();
          return;
        }
        setPendingPush(null);
        if (reply.status === 'approved') {
          if (!reply.approvalCode) {
            onFeedbackRef.current({
              severity: 'error',
              text: 'Approval succeeded, but no approval code was returned.',
            });
            return;
          }
          onApprovedRef.current(reply.approvalCode);
          return;
        }
        if (reply.status === 'denied') {
          onFeedbackRef.current({
            severity: 'error',
            text: 'The approval request was denied on your Android phone.',
          });
          return;
        }
        onFeedbackRef.current({
          severity: 'info',
          text: 'The approval request expired. Try again when your phone is ready.',
        });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          setPendingPush(null);
          onFeedbackRef.current({ severity: 'error', text: errorText(err) });
          return;
        }
        transientErrors += 1;
        if (transientErrors >= 3 || (!Number.isNaN(expiresMs) && Date.now() >= expiresMs)) {
          setPendingPush(null);
          onFeedbackRef.current({
            severity: 'error',
            text: `Could not check approval status: ${errorText(err)}`,
          });
          return;
        }
        schedulePoll();
      }
    };

    schedulePoll();
    return () => {
      cancelled = true;
      clearInterval(tickTimer);
      if (pollTimer !== undefined) clearTimeout(pollTimer);
    };
  }, [pendingPush]);

  return { pendingPush, pushStarting, pushSecondsLeft, requestPushApproval, cancelPushApproval };
}
