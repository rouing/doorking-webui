/**
 * @module web/ui/portal/usePortalData
 *
 * State, offline cache (excluding sensitive `entryCode`), and foreground SSE live status (with graceful fallback
 * polling and local 1-second cooldown ticking) for the Resident Portal.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PortalActivityReply,
  PortalMeReply,
  PortalStatusReply,
  ResidentRequest,
} from '../types.ts';
import { ApiError, api, errorText, lsGet, lsSet, normalizeGateInfo } from '../api.ts';
import { startWebTrace } from '../firebase.ts';
import { openVisibilitySse, parsePortalStatus } from '../gate-data.ts';
import { isAbortError, useRequestGuard } from '../lib/request-guard.ts';

export const portalUrl = (phone: string, suffix: string) =>
  `/api/portal/gates/${encodeURIComponent(phone)}${suffix}`;

/** Computes whether the portal change-request form can be submitted for the currently loaded unit. */
export function canSubmitPortalRequest(opts: {
  offline: boolean;
  submitting: boolean;
  unitMismatch: boolean;
}): boolean {
  return !opts.offline && !opts.submitting && !opts.unitMismatch;
}

/** Builds a React key that isolates request drafts per gate and loaded unit. */
export function portalRequestsDraftKey(gatePhone: string, loadedUnitCode: string): string {
  return `${gatePhone}:${loadedUnitCode}`;
}

const PORTAL_CACHE_PREFIX = 'dk-portal-cache-';

/** Removes all Resident Portal offline cache entries from browser storage (called on sign-out). */
export function clearPortalCache(): void {
  if (typeof window === 'undefined') return;
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(PORTAL_CACHE_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    /* ignore storage restrictions */
  }
}

function sanitizeForOfflineCache(reply: PortalMeReply): PortalMeReply {
  return { ...reply, unit: { ...reply.unit, entryCode: '' } };
}

interface UsePortalDataOptions {
  gatePhone: string;
  username: string;
  activeTab: 'gate' | 'activity' | 'requests' | 'account';
  selectedCode: string;
  onSelectCode: (code: string) => void;
  onError: (msg: string) => void;
}

export function usePortalData({
  gatePhone,
  username,
  activeTab,
  selectedCode,
  onSelectCode,
  onError,
}: UsePortalDataOptions) {
  const cacheKey = `${PORTAL_CACHE_PREFIX}${username}-${gatePhone}`;
  const codeQuery = selectedCode ? `?code=${encodeURIComponent(selectedCode)}` : '';

  const [me, setMe] = useState<PortalMeReply | null>(null);
  const meRef = useRef<PortalMeReply | null>(null);
  meRef.current = me;
  const [loadingMe, setLoadingMe] = useState(true);
  const [offline, setOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [status, setStatus] = useState<PortalStatusReply | null>(null);
  const [activity, setActivity] = useState<PortalActivityReply | null>(null);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [requests, setRequests] = useState<ResidentRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const meGuard = useRequestGuard();
  const statusGuard = useRequestGuard();
  const activityGuard = useRequestGuard();
  const requestsGuard = useRequestGuard();

  const loadMe = useCallback(async () => {
    const token = meGuard.begin();
    setLoadingMe((prev) => prev || !meRef.current);
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'resident_portal');
    try {
      const raw = await api<PortalMeReply>(
        'GET',
        portalUrl(gatePhone, `/me${codeQuery}`),
        undefined,
        {
          signal: token.signal,
        },
      );
      if (!token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      const reply: PortalMeReply = { ...raw, gate: normalizeGateInfo(raw.gate) };
      setMe(reply);
      lsSet(cacheKey, sanitizeForOfflineCache(reply));
      setOffline(false);
      if (!codeQuery && reply.unit.directoryCode) onSelectCode(reply.unit.directoryCode);
      onError('');
      trace?.putAttribute('result', 'success');
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      trace?.putAttribute('result', 'error');
      const rawCached = lsGet<PortalMeReply | null>(cacheKey, null);
      const cached: PortalMeReply | null = rawCached
        ? { ...rawCached, gate: normalizeGateInfo(rawCached.gate) }
        : null;
      if (!(err instanceof ApiError) && (meRef.current || cached)) {
        if (!meRef.current && cached) {
          setMe(cached);
          if (!codeQuery && cached.unit.directoryCode) onSelectCode(cached.unit.directoryCode);
        }
        setOffline(true);
        onError('');
      } else {
        onError(errorText(err));
      }
    } finally {
      token.done();
      trace?.stop();
      if (token.isCurrent()) setLoadingMe(false);
    }
  }, [meGuard, gatePhone, cacheKey, codeQuery, onSelectCode, onError]);

  const handlePortalError = useCallback(
    (err: unknown) => {
      if (!(err instanceof ApiError) && typeof navigator !== 'undefined' && !navigator.onLine) {
        setOffline(true);
      } else {
        onError(errorText(err));
      }
    },
    [onError],
  );

  const prevAvailableRef = useRef<boolean | null>(null);
  const loadMeRef = useRef<() => Promise<void>>(async () => {});
  loadMeRef.current = loadMe;

  const applyStatus = useCallback((next: PortalStatusReply) => {
    const wasUnavailable = prevAvailableRef.current === false;
    prevAvailableRef.current = next.available;
    setStatus(next);
    setOffline(false);
    if (wasUnavailable && next.available) void loadMeRef.current();
  }, []);

  const applyCooldown = useCallback((cooldownSeconds: number) => {
    const next = Math.max(0, Math.ceil(cooldownSeconds));
    setStatus((prev) =>
      prev ? { ...prev, cooldownSeconds: next } : { available: true, cooldownSeconds: next },
    );
  }, []);

  const loadStatus = useCallback(async () => {
    const token = statusGuard.begin();
    try {
      const reply = await api<PortalStatusReply>(
        'GET',
        portalUrl(gatePhone, '/status'),
        undefined,
        { signal: token.signal },
      );
      if (!token.isCurrent()) return;
      applyStatus(reply);
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) return;
      handlePortalError(err);
    } finally {
      token.done();
    }
  }, [statusGuard, gatePhone, applyStatus, handlePortalError]);

  const loadStatusRef = useRef<() => Promise<void>>(loadStatus);
  loadStatusRef.current = loadStatus;

  const loadActivity = useCallback(async () => {
    const token = activityGuard.begin();
    setLoadingActivity(true);
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'portal_activity');
    try {
      const act = await api<PortalActivityReply>(
        'GET',
        portalUrl(gatePhone, `/activity${codeQuery}`),
        undefined,
        { signal: token.signal },
      );
      if (!token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      setActivity(act);
      setOffline(false);
      trace?.putAttribute('result', 'success');
      trace?.putMetric('row_count', act.rows.length);
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      trace?.putAttribute('result', 'error');
      handlePortalError(err);
    } finally {
      token.done();
      trace?.stop();
      if (token.isCurrent()) setLoadingActivity(false);
    }
  }, [activityGuard, gatePhone, codeQuery, handlePortalError]);

  const loadRequests = useCallback(async () => {
    const token = requestsGuard.begin();
    setLoadingRequests(true);
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'portal_requests');
    try {
      const reply = await api<{ requests: ResidentRequest[] }>(
        'GET',
        portalUrl(gatePhone, '/requests'),
        undefined,
        { signal: token.signal },
      );
      if (!token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      setRequests(reply.requests);
      setOffline(false);
      trace?.putAttribute('result', 'success');
      trace?.putMetric('row_count', reply.requests.length);
    } catch (err) {
      if (isAbortError(err) || !token.isCurrent()) {
        trace?.putAttribute('result', 'superseded');
        return;
      }
      trace?.putAttribute('result', 'error');
      handlePortalError(err);
    } finally {
      token.done();
      trace?.stop();
      if (token.isCurrent()) setLoadingRequests(false);
    }
  }, [requestsGuard, gatePhone, handlePortalError]);

  useEffect(() => {
    if (selectedCode && meRef.current?.unit.directoryCode === selectedCode) {
      meGuard.abort();
      return;
    }
    void loadMe();
  }, [loadMe, meGuard, selectedCode]);

  useEffect(() => {
    prevAvailableRef.current = null;
  }, [gatePhone]);

  useEffect(() => {
    if (offline) return undefined;
    const sseTrace = startWebTrace('sse_first_event');
    sseTrace?.putAttribute('surface', 'portal');
    let gotFirst = false;
    const sse = openVisibilitySse({
      url: portalUrl(gatePhone, '/events'),
      events: {
        status: (data) => {
          if (!gotFirst) {
            gotFirst = true;
            sseTrace?.putAttribute('result', 'success');
            sseTrace?.stop();
          }
          const next = parsePortalStatus(data);
          if (next) {
            statusGuard.abort();
            applyStatus(next);
          }
        },
      },
      onFallbackPoll: () => {
        void loadStatusRef.current();
      },
      fallbackIntervalMs: 4000,
    });
    return () => {
      if (!gotFirst) sseTrace?.putAttribute('result', 'closed');
      sseTrace?.stop();
      sse.close();
    };
  }, [gatePhone, offline, applyStatus, statusGuard]);

  useEffect(() => {
    const onOnline = () => {
      setOffline(false);
      void loadMeRef.current();
      void loadStatusRef.current();
    };
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'activity') void loadActivity();
    if (activeTab === 'requests') void loadRequests();
  }, [activeTab, loadActivity, loadRequests]);

  const hasCooldown = Boolean(status && status.cooldownSeconds > 0);
  useEffect(() => {
    if (!hasCooldown) return undefined;
    const id = window.setInterval(() => {
      setStatus((prev) => {
        if (!prev || prev.cooldownSeconds <= 0) return prev;
        return { ...prev, cooldownSeconds: Math.max(0, prev.cooldownSeconds - 1) };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasCooldown]);

  return {
    me,
    loadingMe,
    offline,
    status,
    activity,
    loadingActivity,
    requests,
    loadingRequests,
    loadMe,
    loadStatus,
    applyCooldown,
    loadActivity,
    loadRequests,
  };
}
