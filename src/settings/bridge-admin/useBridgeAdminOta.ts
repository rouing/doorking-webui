import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import type {
  BridgeBoardVariant,
  BridgeDeviceInfo,
  BridgeOtaRelease,
  BridgeOtaStatus,
  BridgeOtaStatusState,
  GithubBridgeOtaLatest,
  GithubBridgeOtaVariant,
} from '../../types.ts';
import {
  errorText,
  getGithubLatestBridgeOta,
  importGithubBridgeOta,
  listBridgeOtaReleases,
  uploadBridgeOtaRelease,
} from '../../api.ts';
import { bytesToBase64, formatBoardVariant, sha256Hex } from '../../lib/shared.ts';
import { isNewerVersion } from '../bridge-admin-helpers.ts';
import {
  isPageHidden,
  MAX_OTA_REBOOT_POLLS,
  MAX_POLL_ERRORS,
  TERMINAL_OTA_STATUSES,
  type AdminTab,
  type BridgeAdminClient,
  type BridgeAdminFeedback,
} from './shared.ts';

interface ConfirmFn {
  (opts: { title: string; body: string; action: string }): Promise<boolean>;
}

interface UseBridgeAdminOtaOptions {
  tab: AdminTab;
  bridge: BridgeDeviceInfo;
  effectiveBridge: BridgeDeviceInfo;
  client: BridgeAdminClient;
  mountedRef: RefObject<boolean>;
  onChangedRef: RefObject<(() => void) | undefined>;
  confirm: ConfirmFn;
  setFeedback: (fb: BridgeAdminFeedback | null) => void;
  loadStatus: () => Promise<void>;
}

export function useBridgeAdminOta({
  tab,
  bridge,
  effectiveBridge,
  client,
  mountedRef,
  onChangedRef,
  confirm,
  setFeedback,
  loadStatus,
}: UseBridgeAdminOtaOptions) {
  const [otaReleases, setOtaReleases] = useState<BridgeOtaRelease[] | null>(null);
  const [otaReleasesLoading, setOtaReleasesLoading] = useState(false);
  const [selectedReleaseId, setSelectedReleaseId] = useState('');
  const [otaStatus, setOtaStatus] = useState<BridgeOtaStatus | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [uploadVariant, setUploadVariant] = useState<BridgeBoardVariant>(
    bridge.boardVariant ?? 'p4-eth',
  );
  const [uploadVersion, setUploadVersion] = useState('');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [ghLatest, setGhLatest] = useState<GithubBridgeOtaLatest | null>(null);
  const [ghLoading, setGhLoading] = useState(false);
  const [ghImporting, setGhImporting] = useState(false);
  const [waitingForOtaVersion, setWaitingForOtaVersion] = useState<string | null>(null);

  const otaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const otaErrorsRef = useRef(0);
  const otaRebootTargetRef = useRef<string | null>(null);
  const otaRebootPollsRef = useRef(0);

  const stopOtaPolling = useCallback(() => {
    if (otaTimerRef.current !== null) {
      clearTimeout(otaTimerRef.current);
      otaTimerRef.current = null;
    }
    otaErrorsRef.current = 0;
  }, []);

  const resetOta = useCallback(() => {
    stopOtaPolling();
    setOtaReleases(null);
    setSelectedReleaseId('');
    setOtaStatus(null);
    setWaitingForOtaVersion(null);
    setUploadVariant(bridge.boardVariant ?? 'p4-eth');
  }, [bridge.boardVariant, stopOtaPolling]);

  const loadOtaData = useCallback(
    async (preferredReleaseId?: string | null) => {
      setOtaReleasesLoading(true);
      try {
        const [relReply, statusReply] = await Promise.all([
          listBridgeOtaReleases(effectiveBridge.boardVariant),
          client.getOtaStatus().catch(() => ({ ota: null })),
        ]);
        if (!mountedRef.current) return;
        setOtaReleases(relReply.releases);
        setOtaStatus(statusReply.ota);
        if (relReply.releases.length > 0) {
          setSelectedReleaseId((prev) => {
            if (preferredReleaseId && relReply.releases.some((r) => r.id === preferredReleaseId)) {
              return preferredReleaseId;
            }
            if (prev && relReply.releases.some((r) => r.id === prev)) return prev;
            return relReply.releases[0]?.id ?? '';
          });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setFeedback({ severity: 'error', text: `Could not load OTA releases: ${errorText(err)}` });
      } finally {
        if (mountedRef.current) setOtaReleasesLoading(false);
      }
    },
    [client, effectiveBridge.boardVariant, mountedRef, setFeedback],
  );

  const loadGithubLatest = useCallback(
    async (refresh = false, silent = false) => {
      setGhLoading(true);
      try {
        const reply = await getGithubLatestBridgeOta(refresh);
        if (!mountedRef.current) return;
        setGhLatest(reply);
      } catch (err) {
        if (!mountedRef.current || silent) return;
        setFeedback({
          severity: 'error',
          text: `Could not check GitHub releases: ${errorText(err)}`,
        });
      } finally {
        if (mountedRef.current) setGhLoading(false);
      }
    },
    [mountedRef, setFeedback],
  );

  useEffect(() => {
    void loadGithubLatest(false, true);
  }, [loadGithubLatest]);

  const pollOtaStatus = useCallback(async () => {
    if (!mountedRef.current) return;
    if (isPageHidden()) {
      otaTimerRef.current = setTimeout(() => {
        void pollOtaStatus();
      }, 2000);
      return;
    }
    try {
      const reply = await client.getOtaStatus();
      if (!mountedRef.current) return;
      otaErrorsRef.current = 0;
      setOtaStatus(reply.ota);
      if (reply.ota && !TERMINAL_OTA_STATUSES.has(reply.ota.state)) {
        otaTimerRef.current = setTimeout(() => {
          void pollOtaStatus();
        }, 2000);
      } else {
        stopOtaPolling();
        if (reply.ota?.state === 'succeeded') {
          const targetVer = (reply.ota.version ?? '').replace(/^v/i, '');
          const currentVer = (bridge.firmware ?? '').replace(/^v/i, '');
          onChangedRef.current?.();
          if (targetVer && currentVer !== targetVer) {
            setWaitingForOtaVersion(targetVer);
            setFeedback({
              severity: 'info',
              text: `Firmware v${targetVer} flashed — waiting for bridge to reboot and reconnect…`,
            });
          } else {
            setFeedback({
              severity: 'success',
              text: `Firmware ${reply.ota.version ?? ''} installed.`.trim(),
            });
            void loadStatus();
          }
        } else if (reply.ota?.state === 'failed') {
          setFeedback({
            severity: 'error',
            text: `OTA failed: ${reply.ota.error || 'unknown error'}`,
          });
        } else if (reply.ota?.state === 'aborted') {
          setFeedback({ severity: 'warning', text: 'Bridge firmware update was aborted.' });
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      otaErrorsRef.current += 1;
      if (otaErrorsRef.current >= MAX_POLL_ERRORS) {
        stopOtaPolling();
        setFeedback({
          severity: 'error',
          text: `Stopped polling OTA status after ${MAX_POLL_ERRORS} consecutive errors: ${errorText(err)}`,
          offerStatus: true,
        });
        return;
      }
      otaTimerRef.current = setTimeout(() => {
        void pollOtaStatus();
      }, 3000);
    }
  }, [bridge.firmware, client, loadStatus, mountedRef, onChangedRef, setFeedback, stopOtaPolling]);

  useEffect(() => {
    if (!waitingForOtaVersion) {
      otaRebootTargetRef.current = null;
      otaRebootPollsRef.current = 0;
      return;
    }
    if (otaRebootTargetRef.current !== waitingForOtaVersion) {
      otaRebootTargetRef.current = waitingForOtaVersion;
      otaRebootPollsRef.current = 0;
    }
    const currentVer = (bridge.firmware ?? '').replace(/^v/i, '');
    if (bridge.online && currentVer === waitingForOtaVersion) {
      setWaitingForOtaVersion(null);
      setFeedback({
        severity: 'success',
        text: `Firmware v${waitingForOtaVersion} installed and online.`,
      });
      void loadStatus();
      return;
    }
    const id = setInterval(() => {
      if (isPageHidden()) return;
      otaRebootPollsRef.current += 1;
      onChangedRef.current?.();
      if (otaRebootPollsRef.current >= MAX_OTA_REBOOT_POLLS) {
        clearInterval(id);
        setWaitingForOtaVersion(null);
        setFeedback({
          severity: 'warning',
          text: `Bridge has not reconnected with v${waitingForOtaVersion} yet — refresh status to check.`,
        });
      }
    }, 2000);
    return () => clearInterval(id);
  }, [waitingForOtaVersion, bridge.firmware, bridge.online, loadStatus, onChangedRef, setFeedback]);

  const startOtaPolling = useCallback(() => {
    stopOtaPolling();
    void pollOtaStatus();
  }, [pollOtaStatus, stopOtaPolling]);

  const handleStartOta = async () => {
    const release = otaReleases?.find((r) => r.id === selectedReleaseId);
    if (!release || otaBusy) return;
    const ok = await confirm({
      title: `Install firmware ${release.version} on "${bridge.name}"?`,
      body: `Board variant: ${formatBoardVariant(release.boardVariant)}. The bridge downloads, verifies, and reboots; it rolls back automatically if it fails to reconnect.`,
      action: 'Install update',
    });
    if (!ok) return;
    setOtaBusy(true);
    setFeedback(null);
    try {
      const reply = await client.startOta(release.id);
      if (!mountedRef.current) return;
      setOtaStatus({
        deviceId: bridge.id,
        state: (reply.status as BridgeOtaStatusState) || 'starting',
        releaseId: reply.releaseId,
        boardVariant: reply.boardVariant,
        version: reply.version,
        bytes: 0,
        total: release.sizeBytes,
        percent: 0,
        error: null,
        restarting: false,
        updatedAt: new Date().toISOString(),
      });
      setFeedback({ severity: 'info', text: `Started OTA update to ${reply.version}…` });
      startOtaPolling();
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not start OTA update: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setOtaBusy(false);
    }
  };

  const handleAbortOta = async () => {
    if (otaBusy) return;
    setOtaBusy(true);
    setFeedback(null);
    try {
      await client.abortOta();
      if (!mountedRef.current) return;
      setFeedback({ severity: 'warning', text: 'OTA abort requested.' });
      void pollOtaStatus();
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not abort OTA: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setOtaBusy(false);
    }
  };

  const handleUploadOtaRelease = async (event: FormEvent) => {
    event.preventDefault();
    if (!uploadFile || !uploadVersion.trim() || uploadBusy) return;
    if (uploadFile.size > 4 * 1024 * 1024) {
      setFeedback({ severity: 'error', text: 'Firmware image must be 4 MiB or smaller.' });
      return;
    }
    setUploadBusy(true);
    setFeedback(null);
    try {
      const buf = new Uint8Array(await uploadFile.arrayBuffer());
      const sha256 = globalThis.crypto?.subtle ? await sha256Hex(buf) : undefined;
      const binaryBase64 = bytesToBase64(buf);
      const reply = await uploadBridgeOtaRelease({
        version: uploadVersion.trim(),
        boardVariant: uploadVariant,
        binaryBase64,
        sha256,
        notes: uploadNotes.trim() || undefined,
      });
      if (!mountedRef.current) return;
      setUploadVersion('');
      setUploadNotes('');
      setUploadFile(null);
      setFeedback({
        severity: 'success',
        text: `Uploaded ${reply.release.version} (${formatBoardVariant(reply.release.boardVariant)}).`,
      });
      void loadOtaData();
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Release upload failed: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setUploadBusy(false);
    }
  };

  const handleImportGithubOta = async () => {
    if (!ghLatest || !effectiveBridge.boardVariant || ghImporting) return;
    setGhImporting(true);
    setFeedback(null);
    try {
      const reply = await importGithubBridgeOta({
        tag: ghLatest.tag,
        boardVariant: effectiveBridge.boardVariant,
      });
      if (!mountedRef.current) return;
      const targetRelease =
        reply.imported.find((r) => r.boardVariant === effectiveBridge.boardVariant) ??
        reply.skipped.find((r) => r.boardVariant === effectiveBridge.boardVariant) ??
        reply.imported[0] ??
        reply.skipped[0] ??
        null;
      const versionLabel = (targetRelease?.version ?? ghLatest.version).replace(/^v/i, '');
      setFeedback({
        severity: 'success',
        text: `Pulled firmware v${versionLabel} from GitHub onto the server.`,
      });
      await Promise.all([loadOtaData(targetRelease?.id ?? null), loadGithubLatest(true, true)]);
      if (mountedRef.current && targetRelease?.id) {
        setSelectedReleaseId(targetRelease.id);
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({
          severity: 'error',
          text: `Could not pull release from GitHub: ${errorText(err)}`,
        });
      }
    } finally {
      if (mountedRef.current) setGhImporting(false);
    }
  };

  const otaSupported = (effectiveBridge.features ?? []).includes('ota');
  const otaActive = Boolean(otaStatus && !TERMINAL_OTA_STATUSES.has(otaStatus.state));
  const selectedRelease = otaReleases?.find((r) => r.id === selectedReleaseId) ?? null;

  const ghVariant = useMemo(() => {
    const list = Array.isArray(ghLatest?.variants)
      ? ghLatest.variants
      : ghLatest?.variants && typeof ghLatest.variants === 'object'
        ? Object.values(ghLatest.variants as Record<string, GithubBridgeOtaVariant>)
        : [];
    return list.find((v) => v.boardVariant === effectiveBridge.boardVariant) ?? null;
  }, [ghLatest, effectiveBridge.boardVariant]);
  const ghDisplayVersion = (ghVariant?.version ?? ghLatest?.version ?? '').replace(/^v/i, '');
  const ghUpdateAvailable = Boolean(
    ghLatest &&
    ghVariant &&
    ghDisplayVersion &&
    isNewerVersion(ghDisplayVersion, effectiveBridge.firmware),
  );

  useEffect(() => {
    const ghReleaseId = ghVariant?.alreadyImported ? ghVariant.releaseId : undefined;
    if (
      tab === 'ota' &&
      ghUpdateAvailable &&
      ghReleaseId &&
      otaReleases?.some((r) => r.id === ghReleaseId)
    ) {
      setSelectedReleaseId((prev) => prev || ghReleaseId);
    }
  }, [tab, ghUpdateAvailable, ghVariant, otaReleases]);

  return {
    otaReleases,
    otaReleasesLoading,
    selectedReleaseId,
    setSelectedReleaseId,
    selectedRelease,
    otaStatus,
    otaBusy,
    otaSupported,
    otaActive,
    uploadVariant,
    setUploadVariant,
    uploadVersion,
    setUploadVersion,
    uploadNotes,
    setUploadNotes,
    uploadFile,
    setUploadFile,
    uploadBusy,
    ghLatest,
    ghLoading,
    ghImporting,
    ghVariant,
    ghDisplayVersion,
    ghUpdateAvailable,
    stopOtaPolling,
    resetOta,
    loadOtaData,
    loadGithubLatest,
    handleStartOta,
    handleAbortOta,
    handleUploadOtaRelease,
    handleImportGithubOta,
  };
}
