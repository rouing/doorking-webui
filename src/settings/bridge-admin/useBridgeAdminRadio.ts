import { useCallback, useMemo, useState, type RefObject } from 'react';
import type {
  BridgeAtCommandResult,
  BridgeDeviceInfo,
  BridgeE220Config,
  BridgeE220WriteRequest,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../../types.ts';
import { errorText, getBridgeE220Config, setBridgeE220Config } from '../../api.ts';
import {
  buildRadioSettingsDiff,
  canSubmitRadioAction,
  computeE220FreqKhz,
  E220_DOORKING_PRESET,
  evaluateBridgeAdminState,
  getE220BandInfo,
  isE220NoReplyError,
  validateE220Draft,
  validateRadioSettings,
  validateRc9AtCommands,
} from '../bridge-admin-helpers.ts';
import type { BridgeAdminClient, BridgeAdminFeedback } from './shared.ts';

interface ConfirmFn {
  (opts: { title: string; body: string; action: string }): Promise<boolean>;
}

interface UseBridgeAdminRadioOptions {
  phone: string;
  bridge: BridgeDeviceInfo;
  effectiveBridge: BridgeDeviceInfo;
  jobRunning: boolean;
  client: BridgeAdminClient;
  mountedRef: RefObject<boolean>;
  confirm: ConfirmFn;
  setFeedback: (fb: BridgeAdminFeedback | null) => void;
  onChanged?: () => void;
  loadStatus: () => Promise<void>;
}

const toE220Draft = (cfg: BridgeE220Config): BridgeE220WriteRequest => ({
  address: cfg.address,
  baudIdx: cfg.baudIdx,
  parityIdx: cfg.parityIdx,
  airRateIdx: cfg.airRateIdx,
  packetSizeIdx: cfg.packetSizeIdx,
  channelRssi: cfg.channelRssi,
  powerIdx: cfg.powerIdx,
  channel: cfg.channel,
  rssiByte: cfg.rssiByte,
  fixedMode: cfg.fixedMode,
  lbt: cfg.lbt,
  worTx: cfg.worTx,
  worCycleIdx: cfg.worCycleIdx,
});

export function useBridgeAdminRadio({
  phone,
  bridge,
  effectiveBridge,
  jobRunning,
  client,
  mountedRef,
  confirm,
  setFeedback,
  onChanged,
  loadStatus,
}: UseBridgeAdminRadioOptions) {
  const [radioInfo, setRadioInfo] = useState<BridgeRadioInfo | null>(null);
  const [radioDraft, setRadioDraft] = useState<BridgeRadioSettings>({});
  const [radioLoading, setRadioLoading] = useState(false);
  const [radioBusy, setRadioBusy] = useState(false);
  const [radioAck, setRadioAck] = useState(false);
  const [atText, setAtText] = useState('');
  const [atAck, setAtAck] = useState(false);
  const [atResults, setAtResults] = useState<BridgeAtCommandResult[] | null>(null);

  const [e220Config, setE220Config] = useState<BridgeE220Config | null>(null);
  const [e220Draft, setE220Draft] = useState<BridgeE220WriteRequest | null>(null);
  const [e220KeyText, setE220KeyText] = useState('');
  const [e220Loading, setE220Loading] = useState(false);
  const [e220Saving, setE220Saving] = useState(false);
  const [e220Error, setE220Error] = useState<string | null>(null);

  const adminState = useMemo(
    () => evaluateBridgeAdminState({ bridge: effectiveBridge, radioInfo, jobRunning }),
    [effectiveBridge, radioInfo, jobRunning],
  );

  const resetRadio = useCallback(() => {
    setRadioInfo(null);
    setRadioDraft({});
    setAtResults(null);
  }, []);

  const loadRadio = useCallback(async () => {
    setRadioLoading(true);
    try {
      const reply = await client.getRadio();
      if (!mountedRef.current) return;
      setRadioInfo(reply);
      setRadioDraft({ ...(reply.live ?? reply.cached ?? {}) });
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({
        severity: 'error',
        text: `Could not load radio settings: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      if (mountedRef.current) setRadioLoading(false);
    }
  }, [client, mountedRef, setFeedback]);

  const radioDiffResult = useMemo(
    () => buildRadioSettingsDiff(radioInfo?.live ?? radioInfo?.cached, radioDraft),
    [radioDraft, radioInfo?.cached, radioInfo?.live],
  );
  const radioRangeErrors = useMemo(
    () => validateRadioSettings(radioDiffResult.diff),
    [radioDiffResult.diff],
  );
  const radioSubmitGate = useMemo(
    () =>
      canSubmitRadioAction({
        disabled: adminState.radioDisabled || radioBusy,
        acknowledgeFarUnit: radioAck,
        hasPayload: radioDiffResult.count > 0 && !radioDiffResult.tooMany,
        hasErrors: Object.keys(radioRangeErrors).length > 0,
      }),
    [
      adminState.radioDisabled,
      radioAck,
      radioBusy,
      radioDiffResult.count,
      radioDiffResult.tooMany,
      radioRangeErrors,
    ],
  );

  const handleSaveRadio = async () => {
    if (!radioSubmitGate.allowed) return;
    const ok = await confirm({
      title: 'Apply radio settings to bridge stick?',
      body: 'This changes only the stick at the bridge. The radio unit at the gate must be set to the same values on site, or the gate cannot be reached until someone visits it.',
      action: 'Apply radio settings',
    });
    if (!ok) return;
    setRadioBusy(true);
    setFeedback(null);
    try {
      const reply = await client.setRadio({ ...radioDiffResult.diff, farUnitAcknowledged: true });
      setAtResults(reply.results);
      void loadRadio();
      setFeedback({ severity: 'success', text: 'Radio settings applied to bridge stick.' });
      onChanged?.();
    } catch (err) {
      setFeedback({
        severity: 'error',
        text: `Radio update failed: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      setRadioBusy(false);
    }
  };

  const atValidation = useMemo(() => validateRc9AtCommands(atText.split(/\r?\n/)), [atText]);
  const atSubmitGate = useMemo(
    () =>
      canSubmitRadioAction({
        disabled: adminState.radioDisabled || radioBusy,
        acknowledgeFarUnit: atAck,
        hasPayload: atValidation.commands.length > 0,
        hasErrors: !atValidation.valid,
      }),
    [adminState.radioDisabled, atAck, atValidation.commands.length, atValidation.valid, radioBusy],
  );

  const handleRunAt = async () => {
    if (!atSubmitGate.allowed) return;
    const ok = await confirm({
      title: 'Send AT commands to bridge radio stick?',
      body: 'This changes only the stick at the bridge. The radio unit at the gate must be set to the same values on site, or the gate cannot be reached until someone visits it.',
      action: 'Send AT commands',
    });
    if (!ok) return;
    setRadioBusy(true);
    setFeedback(null);
    try {
      const reply = await client.runRadioAt({
        commands: atValidation.commands,
        farUnitAcknowledged: true,
      });
      setAtResults(reply.results ?? []);
      setFeedback({ severity: 'success', text: 'AT commands completed.' });
      onChanged?.();
    } catch (err) {
      setFeedback({
        severity: 'error',
        text: `AT command failed: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      setRadioBusy(false);
    }
  };

  const handleRecoverRadio = async () => {
    if (adminState.recoverDisabled || radioBusy) return;
    const ok = await confirm({
      title: 'Recover radio from command mode?',
      body: 'Sends an exit sequence to return the USB LoRa stick to normal stream operation.',
      action: 'Recover radio',
    });
    if (!ok) return;
    setRadioBusy(true);
    setFeedback(null);
    try {
      const reply = await client.recoverRadio();
      setFeedback({
        severity: reply.exitConfirmed ? 'success' : 'warning',
        text: reply.exitConfirmed
          ? 'Radio back in normal operation.'
          : 'The radio did not confirm. Power-cycle the bridge (unplug its network cable) if the gate stays unreachable.',
      });
      void loadStatus();
      void loadRadio();
      onChanged?.();
    } catch (err) {
      setFeedback({
        severity: 'error',
        text: `Radio recovery failed: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      setRadioBusy(false);
    }
  };

  const e220Supported = (effectiveBridge.features ?? []).includes('e220_config');
  const e220Band = useMemo(
    () => (e220Config ? getE220BandInfo(e220Config.bandCode, e220Config.freqKhz) : null),
    [e220Config],
  );
  const e220LiveFreqKhz = useMemo(
    () => (e220Config && e220Draft ? computeE220FreqKhz(e220Config, e220Draft.channel) : null),
    [e220Config, e220Draft],
  );
  const e220Errors = useMemo(
    () =>
      e220Draft && e220Band ? validateE220Draft(e220Draft, e220Band.maxChannel, e220KeyText) : {},
    [e220Band, e220Draft, e220KeyText],
  );
  const hasE220Errors = Object.keys(e220Errors).length > 0;

  const e220MatchesPreset = Boolean(
    e220Draft &&
    e220Draft.baudIdx === E220_DOORKING_PRESET.baudIdx &&
    e220Draft.parityIdx === E220_DOORKING_PRESET.parityIdx &&
    e220Draft.airRateIdx === E220_DOORKING_PRESET.airRateIdx &&
    e220Draft.packetSizeIdx === E220_DOORKING_PRESET.packetSizeIdx &&
    e220Draft.powerIdx === E220_DOORKING_PRESET.powerIdx &&
    e220Draft.rssiByte === E220_DOORKING_PRESET.rssiByte &&
    e220Draft.fixedMode === E220_DOORKING_PRESET.fixedMode &&
    e220Draft.channelRssi === E220_DOORKING_PRESET.channelRssi,
  );

  const handleReadE220 = async () => {
    if (adminState.readsDisabled || e220Loading || e220Saving) return;
    setE220Loading(true);
    setE220Error(null);
    setFeedback(null);
    try {
      const cfg = await getBridgeE220Config(phone, bridge.id);
      if (!mountedRef.current) return;
      setE220Config(cfg);
      setE220Draft(toE220Draft(cfg));
      setE220KeyText('');
    } catch (err) {
      if (!mountedRef.current) return;
      if (isE220NoReplyError(err)) {
        setE220Error(
          'No reply from E220 radio (e220_no_reply). Check that the SH-L1A slide switch is flipped to Config and the stick is plugged into the bridge.',
        );
      } else {
        setE220Error(`Could not read E220 radio: ${errorText(err)}`);
      }
    } finally {
      if (mountedRef.current) setE220Loading(false);
    }
  };

  const handleApplyDoorkingPreset = () => {
    if (!e220Draft) return;
    setE220Draft({ ...e220Draft, ...E220_DOORKING_PRESET });
  };

  const handleSaveE220 = async () => {
    if (adminState.writesDisabled || e220Loading || e220Saving || !e220Draft || hasE220Errors)
      return;
    setE220Saving(true);
    setE220Error(null);
    setFeedback(null);
    const trimmedKey = e220KeyText.trim();
    const payload: BridgeE220WriteRequest =
      trimmedKey !== '' ? { ...e220Draft, key: Number(trimmedKey) } : { ...e220Draft };
    try {
      const saved = await setBridgeE220Config(phone, bridge.id, payload);
      if (!mountedRef.current) return;
      if (saved && typeof saved.address === 'number') {
        setE220Config(saved);
        setE220Draft(toE220Draft(saved));
      } else if (e220Config) {
        setE220Config({
          ...e220Config,
          ...e220Draft,
          keySet: trimmedKey !== '' ? Number(trimmedKey) !== 0 : e220Config.keySet,
          freqKhz: e220LiveFreqKhz ?? e220Config.freqKhz,
        });
      }
      setE220KeyText('');
      setFeedback({
        severity: 'success',
        text: 'Saved E220 radio configuration. Flip the SH-L1A slide switch back to Data.',
      });
      onChanged?.();
    } catch (err) {
      if (!mountedRef.current) return;
      if (isE220NoReplyError(err)) {
        setE220Error(
          'No reply from E220 radio (e220_no_reply). Check that the SH-L1A slide switch is still in Config mode.',
        );
      } else {
        setE220Error(`Could not save E220 radio: ${errorText(err)}`);
      }
    } finally {
      if (mountedRef.current) setE220Saving(false);
    }
  };

  return {
    adminState,
    radioInfo,
    radioDraft,
    setRadioDraft,
    radioLoading,
    radioBusy,
    radioAck,
    setRadioAck,
    atText,
    setAtText,
    atAck,
    setAtAck,
    atResults,
    e220Config,
    e220Draft,
    setE220Draft,
    e220KeyText,
    setE220KeyText,
    e220Loading,
    e220Saving,
    e220Error,
    e220Supported,
    e220Band,
    e220LiveFreqKhz,
    e220Errors,
    hasE220Errors,
    e220MatchesPreset,
    radioDiffResult,
    radioRangeErrors,
    radioSubmitGate,
    atValidation,
    atSubmitGate,
    loadRadio,
    resetRadio,
    handleSaveRadio,
    handleRunAt,
    handleRecoverRadio,
    handleReadE220,
    handleApplyDoorkingPreset,
    handleSaveE220,
  };
}
