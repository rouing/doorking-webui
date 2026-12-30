/**
 * @module web/ui/camera/snapshots
 *
 * Camera snapshots. Each transaction's `minute` (YYYYMMDD-HHMM) names its snapshot folder; every transaction in
 * the same minute shows the same frames. Frame files are ch<N>-<SS>.jpg (SS = seconds into the minute) and
 * ch<N>-a<SS>.jpg (seconds into the minute after it). In video mode each channel has ch<N>.mp4 (2 minutes from the
 * minute's start) with its first frame in ch<N>.jpg.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CameraChannel,
  CameraSettings,
  SnapshotMinute,
  SnapshotRun,
  SnapshotsReply,
  TransactionRow,
} from '../types.ts';
import { errorText, gateUrl, TRANSFER_TIMEOUT_MS, type GateApi } from '../api.ts';
import { startWebTrace } from '../firebase.ts';
import { fmtTime } from '../format.ts';
import { channelsForRelays, frameJobs, posterFile } from '../lib/shared.ts';

/**
 * Is video.
 *
 * @param file - File path or filename.
 * @returns Computed result.
 */
export const isVideo = (file: string) => file.endsWith('.mp4');
export const posterOf = posterFile;
export const fileChannel = (file: string) => {
  const match = /^ch(\d+)/.exec(file);
  return match ? Number(match[1]) : 0;
};

export const fmtMinute = (minute: string) =>
  `${minute.slice(0, 4)}-${minute.slice(4, 6)}-${minute.slice(6, 8)} ${minute.slice(9, 11)}:${minute.slice(11)}`;

export function frameCaption(file: string) {
  if (isVideo(file)) return '2-minute video';
  const match = /-(a?)(\d+)\.jpg$/.exec(file);
  if (!match) return file;
  const [, after, seconds] = match;
  return `+${Number(seconds)} s${after ? ' after the minute' : ''}`;
}

export function shiftedTime(minute: string, file: string, shift: number) {
  const minMatch = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)$/.exec(minute);
  const fileMatch = /-(a?)(\d+)\.jpg$/.exec(file);
  if (!minMatch || !fileMatch) return '';
  const [, year = 0, month = 1, day = 1, hour = 0, minuteOfHour = 0] = minMatch.map(Number);
  const [, after, seconds] = fileMatch;
  return new Date(
    year,
    month - 1,
    day,
    hour,
    minuteOfHour,
    (after ? 60 : 0) + Number(seconds) + shift,
  ).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

export function transactionRelays(
  transaction?: Pick<TransactionRow, 'relays' | 'relay'> | null,
): Set<number | null> {
  if (Array.isArray(transaction?.relays)) {
    return new Set<number | null>(transaction.relays.length ? transaction.relays : [null]);
  }
  const found = new Set<number | null>();
  const label = transaction?.relay || '';
  const prefixRe = /\b(?:Relay|Tracker)\s+(\d+)/gi;
  const contRe = /^(?:\s*(?:&|,|\+)\s*|\s+and\s+)(\d+)/i;
  for (const match of label.matchAll(prefixRe)) {
    const first = match[1];
    if (first !== undefined) found.add(Number(first));
    let rest = label.slice((match.index ?? 0) + match[0].length);
    for (let next = contRe.exec(rest); next; next = contRe.exec(rest)) {
      const digits = next[1];
      if (digits !== undefined) found.add(Number(digits));
      rest = rest.slice(next[0].length);
    }
  }
  return found;
}

export function channelsForTransaction(
  settings: CameraSettings | null,
  transaction?: Pick<TransactionRow, 'relays' | 'relay'> | null,
): CameraChannel[] {
  if (!settings) return [];
  if (!transaction) return settings.channels;
  return channelsForRelays(settings.channels, transactionRelays(transaction));
}

export function snapFiles(
  settings: CameraSettings | null,
  snapshot: SnapshotMinute,
  transaction?: Pick<TransactionRow, 'relays' | 'relay'> | null,
): string[] {
  const video = Boolean(settings && settings.mode === 'video');
  const videoPosters = new Set(snapshot.files.filter(isVideo).map(posterFile));
  const channels = channelsForTransaction(settings, transaction);
  let saved = snapshot.files.filter((file) => !videoPosters.has(file));
  if (settings && transaction && settings.channels.some((ch) => ch.relays?.length)) {
    const allowed = new Set(channels.map((ch) => ch.channel));
    saved = saved.filter((file) => allowed.has(fileChannel(file)));
  }
  if (video && saved.some(isVideo)) saved = saved.filter(isVideo);
  let want = settings ? frameJobs(settings, channels).map((job) => job.file) : [];
  if (saved.length && !saved.some((file) => isVideo(file) === video)) want = [];
  return [...new Set([...want, ...saved])].sort();
}

/**
 * One line about the current or last snapshot run.
 *
 * @param run - `SnapshotRun | null` value.
 * @param noun - `string` value.
 * @returns `string` result.
 */
function runText(run: SnapshotRun | null, noun: string): string {
  if (!run) return '';
  const progress = run.progress;
  const left = progress ? progress.minutes - progress.minutesDone : 0;
  const counts = run.result
    ? `${run.result.done} saved, ${run.result.partial || 0} missing some frames, ${run.result.failed} without a picture`
    : '';
  const at = fmtTime(run.finishedAt);
  if (run.state === 'running') {
    return (
      `${run.stopping ? 'Stopping' : 'Getting'} camera snapshots… ${progress ? `${progress.framesDone} of ${progress.frames} ${noun}, ${progress.minutesDone} of ${progress.minutes} minutes. ` : ''}` +
      (run.log.length ? run.log[run.log.length - 1] : '')
    );
  }
  if (run.state === 'failed') return `Camera snapshots failed: ${run.error}`;
  if (!run.result) return '';
  if (run.state === 'stopped')
    return `Camera snapshots stopped: ${counts}; ${left} minutes left for the next run (${at})`;
  if (!run.result.minutes) {
    return run.result.error
      ? `Camera snapshots: ${run.result.error} (${at})`
      : `Camera snapshots: no transactions needing pictures in the look-back period (${at})`;
  }
  if (run.result.error)
    return `Camera snapshots ended early: ${run.result.error}. ${counts}; ${left} minutes left for the next run (${at})`;
  return `Camera snapshots: ${counts} (${at})`;
}

export type Snaps = ReturnType<typeof useSnapshots>;

/**
 * The snapshot log and the current run (polled every 2 s while it runs), and single-picture refreshes.
 *
 * @param phone - Gate system phone number (digits or formatted).
 * @param gapi - Gate-scoped API fetch helper.
 * @param settings - Settings map or configuration.
 * @returns Operation result.
 */
const EMPTY_BY_MINUTE: Record<string, { frames: number; done: number }> = {};

export function useSnapshots(phone: string, gapi: GateApi, settings: CameraSettings | null) {
  const [snapshots, setSnapshots] = useState<Record<string, SnapshotMinute>>({});
  const [run, setRun] = useState<SnapshotRun | null>(null);
  const [versions, setVersions] = useState<Record<string, number>>({}); // "<minute>/<file>" -> time refreshed
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({}); // "<minute>/<file>" -> why its refresh failed
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retryDelayRef = useRef(2000);
  const pollGen = useRef(0);
  const runActive = useRef(false);
  const pendingVisibleLoad = useRef(false);
  const video = Boolean(settings && settings.mode === 'video');
  const noun = video ? 'videos' : 'pictures';

  const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

  /**
   * Polls every 2 s while a run is going and the tab is visible (failed checks back off 2s -> 30s). pollGen: bumped on
   * cleanup, so a check still on its way doesn't start polling again for a closed gate.
   */
  const load = useCallback(async () => {
    clearTimeout(timer.current);
    if (!settings) {
      runActive.current = false;
      pendingVisibleLoad.current = false;
      retryDelayRef.current = 2000;
      setSnapshots((prev) => (Object.keys(prev).length ? {} : prev));
      setRun((prev) => (prev === null ? prev : null));
      return;
    }
    if (!isVisible()) {
      pendingVisibleLoad.current = true;
      return;
    }
    pendingVisibleLoad.current = false;
    const gen = pollGen.current;
    const out = await gapi<SnapshotsReply>('GET', '/snapshots').catch(() => null);
    if (gen !== pollGen.current) return;
    if (!out) {
      if (runActive.current && isVisible()) {
        const delay = retryDelayRef.current;
        retryDelayRef.current = Math.min(30_000, delay * 2);
        timer.current = setTimeout(() => {
          void load();
        }, delay);
      }
      return;
    }
    retryDelayRef.current = 2000;
    runActive.current = Boolean(out.run && out.run.state === 'running');
    setSnapshots((prev) =>
      JSON.stringify(prev) === JSON.stringify(out.snapshots) ? prev : out.snapshots,
    );
    const nextRun = out.run ?? null;
    setRun((prev) => (JSON.stringify(prev) === JSON.stringify(nextRun) ? prev : nextRun));
    if (runActive.current && isVisible())
      timer.current = setTimeout(() => {
        void load();
      }, 2000);
  }, [gapi, settings]);

  useEffect(() => {
    void load();
    const onVisibility = () => {
      if (isVisible()) {
        if (runActive.current || pendingVisibleLoad.current) {
          pendingVisibleLoad.current = false;
          void load();
        }
      } else {
        clearTimeout(timer.current);
      }
    };
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', onVisibility);
    return () => {
      pollGen.current += 1;
      clearTimeout(timer.current);
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const act = useCallback(
    async (fn: () => Promise<unknown>, prefix = '') => {
      try {
        setNote('');
        await fn();
        await load();
      } catch (err) {
        setNote(`${prefix}${errorText(err)}`);
      }
    },
    [load],
  );

  const refresh = useCallback(
    async (minute: string, file: string) => {
      const key = `${minute}/${file}`;
      setRefreshing((current) => ({ ...current, [key]: true }));
      setErrors(({ [key]: _, ...rest }) => rest);
      const trace = startWebTrace('media_refresh');
      trace?.putAttribute('kind', isVideo(file) ? 'clip' : 'snapshot');
      trace?.putAttribute('surface', 'staff');
      try {
        const out = await gapi<{ snapshot: SnapshotMinute }>(
          'POST',
          `/snapshots/${minute}/${encodeURIComponent(file)}/refresh`,
          {},
          { timeoutMs: TRANSFER_TIMEOUT_MS },
        );
        setSnapshots((current) => ({ ...current, [minute]: out.snapshot }));
        setVersions((current) => ({ ...current, [key]: Date.now() }));
        trace?.putAttribute('result', 'success');
      } catch (err) {
        trace?.putAttribute('result', 'error');
        setErrors((current) => ({ ...current, [key]: errorText(err) }));
        setNote(`${fmtMinute(minute)} ${frameCaption(file)}: not refreshed (${errorText(err)})`);
      } finally {
        trace?.stop();
      }
      setRefreshing(({ [key]: _, ...rest }) => rest);
    },
    [gapi],
  );

  /**
   * URL of file (or of url, e.g. a video's picture) with the refresh version of file.
   *
   * @param minute - Transaction minute key (`YYYYMMDD-HHMM`).
   * @param file - File path or filename.
   * @param [url] - Target URL.
   * @returns Computed result.
   */
  const src = useCallback(
    (minute: string, file: string, url = file) =>
      gateUrl(phone, `/snapshots/${minute}/${url}`) +
      (versions[`${minute}/${file}`] ? `?v=${versions[`${minute}/${file}`]}` : ''),
    [phone, versions],
  );

  const channelName = useCallback(
    (wanted: number) =>
      (settings && settings.channels.find((channel) => channel.channel === wanted)?.name) ||
      `Channel ${wanted}`,
    [settings],
  );
  const runAll = useCallback(() => act(() => gapi('POST', '/snapshots/run', {})), [act, gapi]);
  const runMinute = useCallback(
    (minute: string) =>
      act(() => gapi('POST', '/snapshots/run', { minute }), `${fmtMinute(minute)}: `),
    [act, gapi],
  );
  const stop = useCallback(() => act(() => gapi('POST', '/snapshots/stop', {})), [act, gapi]);

  return useMemo(() => {
    const running = Boolean(run && run.state === 'running');
    const activeProgress = running ? run?.progress : undefined;
    return {
      settings,
      snapshots,
      run,
      running,
      video,
      noun,
      refreshing,
      errors,
      src,
      refresh,
      load,
      info: note || runText(run, noun),
      byMinute: activeProgress ? activeProgress.byMinute : EMPTY_BY_MINUTE,
      current: activeProgress ? activeProgress.current : null,
      channelName,
      runAll,
      runMinute,
      stop,
    };
  }, [
    settings,
    snapshots,
    run,
    video,
    noun,
    refreshing,
    errors,
    src,
    refresh,
    load,
    note,
    channelName,
    runAll,
    runMinute,
    stop,
  ]);
}
