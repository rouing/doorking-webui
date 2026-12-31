/**
 * @module lib/shared
 *
 * Browser-only UI helpers, formatting utilities, and DoorKing constants (zero backend imports).
 */
import { AsYouType, parsePhoneNumberFromString } from 'libphonenumber-js/min';
import {
  CLIENT_CONN_TYPES,
  CONN_TYPES,
  DIRECT_CONN_TYPES,
  isClientConnType,
  isDirectConnType,
  SOAP_CONN_TYPES,
} from '@rouing/doorking-protocol/contracts';
import type {
  AlertCategory,
  AlertChannelPref,
  AlertPrefs,
  BoardModel,
  BoardRevision,
  CameraChannel,
  CameraSettings,
  CloudSnapshotRestoreReply,
  CloudSnapshotSummary,
  ConnType,
  DeviceRange,
  DirectConnType,
  DkCloudDiscoverSystem,
  GateAlertSettings,
  GateCapabilities,
  GateConfig,
  MemPlus,
  ResidentPortalPrefs,
  ScheduleAction,
  SystemFamily,
  TransportsInfo,
} from '../types.ts';

export {
  CLIENT_CONN_TYPES,
  CONN_TYPES,
  DIRECT_CONN_TYPES,
  isClientConnType,
  isDirectConnType,
  SOAP_CONN_TYPES,
};

export const PASSWORD_MIN = 12;
export const NOTE_MAX = 500;
export const MAX_CARDS_PER_ENTRY = 25;
export const GATE_CONFIG_KEYS: (keyof GateConfig)[] = [
  'siteName',
  'memorySize',
  'areaCodes',
  'antiPassBack',
  'interface1816',
];
export const SERIES1812_GATE_CONFIG_KEYS: (keyof GateConfig)[] = ['siteName'];
export const SCHEDULE_ACTIONS: ScheduleAction[] = [
  'send',
  'residents',
  'transactions',
  'snapshots',
];
export const DEFAULT_DEVICE_ASSOCIATION: DeviceRange[] = [
  { name: 'Cards', from: '00000', to: '65405' },
];
export const DEFAULT_CONN_TYPE: ConnType = 'dks_cellular';
export const SYSTEM_FAMILY_LABELS: Record<SystemFamily, string> = {
  series30: 'Series 30',
  series4e: 'Series 4E (1803PC/1815/1817/1818)',
  series1812: 'Series 1812',
};
export const SYSTEM_FAMILY_BADGES: Record<SystemFamily, string> = {
  series30: 'Series 30',
  series4e: 'Series 4E',
  series1812: 'Series 1812',
};
type SerialBaud = 9600 | 19200;
export const DEFAULT_SERIAL_BAUD = 19200;
export const CONN_TYPE_LABELS: Record<ConnType, string> = {
  dks_cellular: 'DKS Cellular',
  dks_data_ip: 'DKS Data over IP',
  dks_voip: 'DKS VoIP Voice + Data',
  im_server_modem: 'IM Server Modem',
  network_tcp: 'Network (TCP)',
  rs232: 'RS-232 Direct',
  serial_bridge: 'Serial Bridge',
  local_serial: 'Local RS-232 (Web Serial)',
};
/** One-line description of each connection type, shown under its picker. */
export const CONN_TYPE_HELP: Record<ConnType, string> = {
  dks_cellular:
    'The standard DKS Cloud cellular connection: live relays, Buzz Me In and block-by-block sends.',
  dks_data_ip:
    "Use the gate's 10-digit System ID (from *59). Pulls and sends move the full board image; live relays work.",
  dks_voip:
    "Use the gate's 10-digit System ID (from *59). Pulls and sends move the full board image; live relays work.",
  im_server_modem:
    'No live relay control or remote Buzz Me In. Activity pulls fetch only events newer than the last pull.',
  network_tcp:
    'This server connects straight to the gate over the network (no DKS Cloud login). Pulls and sends move the full board image; live relays work.',
  rs232:
    'This server connects to the gate through its serial port (no DKS Cloud login). Pulls and sends move the full board image; live relays work.',
  serial_bridge:
    "A bridge device at the site dials this server and passes the gate's RS-232 bytes over a radio link (no DKS Cloud login). Pulls and sends move the full board image and take a few minutes.",
  local_serial:
    'Connects from a desktop Chromium browser (Chrome / Edge / Opera) over a USB-to-RS-232 adapter (no DKS Cloud login). Pulls and sends move the full board image; live relays work while plugged in.',
};
/** Returns the baud rates offered for a gate and the highest offered value as default (empty/null when none allowed). */
export function serialBaudChoices(capabilities?: GateCapabilities | null): {
  bauds: SerialBaud[];
  defaultBaud: SerialBaud | null;
} {
  const raw = capabilities?.serialBauds ?? [];
  const bauds = raw.filter((b): b is SerialBaud => b === 9600 || b === 19200);
  return {
    bauds,
    defaultBaud: bauds.length ? (Math.max(...bauds) as SerialBaud) : null,
  };
}

/** Picks `value` when offered in `bauds`, otherwise `defaultBaud`. */
export function selectSerialBaud(
  value: number | null | undefined,
  bauds: readonly SerialBaud[],
  defaultBaud: SerialBaud | null,
): SerialBaud | null {
  return bauds.find((b) => b === value) ?? defaultBaud;
}

// True when a family string, capabilities object, or gate summary represents a DoorKing 1812 system.
export function isSeries1812(
  value?:
    | SystemFamily
    | { systemFamily?: SystemFamily | null; capabilities?: GateCapabilities | null }
    | null,
): boolean {
  if (!value) return false;
  if (typeof value === 'string') return value === 'series1812';
  return value.systemFamily === 'series1812' || value.capabilities?.systemFamily === 'series1812';
}

export const DEFAULT_NET_PORT = 1040;
export const DEFAULT_NET_PORT_1812 = 1500;

// Default direct TCP network port for a gate family (1500 for 1812, 1040 for Series-30).
export function defaultNetPortFor(systemFamily?: SystemFamily | null): number {
  return systemFamily === 'series1812' ? DEFAULT_NET_PORT_1812 : DEFAULT_NET_PORT;
}

/**
 * Whether the server itself can initiate pulls, sends, and scheduled transfers for this gate.
 * False for Local RS-232 (Web Serial) gates or when capabilities are absent.
 *
 * @param gate - Gate summary carrying `connType` and/or `capabilities`.
 * @returns Computed result.
 */
export function serverInitiated(
  gate?: { connType?: ConnType; capabilities?: GateCapabilities | null } | null,
): boolean {
  return gate?.capabilities?.serverInitiated === true && !isClientConnType(gate?.connType);
}

/**
 * The connection types to offer: every allowed DKS Cloud type, the direct types the server enables, Local RS-232
 * (Web Serial) when supported (or when it is the gate's current type), and always the gate's current type.
 */
export function connTypeOptions(
  transports?: TransportsInfo | null,
  current?: ConnType | null,
  webSerialSupported = true,
  allowedConnTypes?: readonly ConnType[] | null,
): ConnType[] {
  const allowed = allowedConnTypes ?? [];
  const enabled: Record<DirectConnType, boolean> = {
    network_tcp: transports?.networkEnabled === true,
    rs232: transports?.serialEnabled === true,
    serial_bridge: transports?.bridgeEnabled === true,
  };
  return CONN_TYPES.filter((type) => {
    if (type === current) return true;
    if (!allowed.includes(type)) return false;
    if (isDirectConnType(type)) return enabled[type];
    if (isClientConnType(type)) return webSerialSupported;
    return true;
  });
}

/** The gate connection fields of the Add Gate and Gate login forms (all text, as typed). */
interface GateLinkForm {
  dksUser: string;
  dksPassword: string;
  dksPhone: string;
  netHost: string;
  netPort: string;
  serialDevice: string;
  serialBaud: string;
  bridgeDevice?: string;
  bridgeClaimCode?: string;
  bridgeName?: string;
}
export const EMPTY_GATE_LINK_FORM: GateLinkForm = {
  dksUser: '',
  dksPassword: '',
  dksPhone: '',
  netHost: '',
  netPort: String(DEFAULT_NET_PORT),
  serialDevice: '',
  serialBaud: String(DEFAULT_SERIAL_BAUD),
  bridgeDevice: '',
  bridgeClaimCode: '',
  bridgeName: '',
};

const portValue = (text: string): number | string | undefined => {
  const value = text.trim();
  if (!value) return undefined;
  return /^\d+$/.test(value) ? Number(value) : value;
};

/**
 * The request fields for the connection type's link: the DKS login and System Phone for DKS Cloud, host and port for
 * Network (TCP), device and baud rate for RS-232. Fields of other types are left out.
 *
 * @param form - The typed link fields.
 * @param connType - The chosen connection type.
 * @returns Computed result.
 */
function gateLinkFields(form: GateLinkForm, connType: ConnType): Record<string, string | number> {
  if (connType === 'network_tcp') {
    const netPort = portValue(form.netPort);
    return { netHost: form.netHost.trim(), ...(netPort !== undefined && { netPort }) };
  }
  if (connType === 'rs232') {
    const baud = form.serialBaud.trim();
    return {
      serialDevice: form.serialDevice.trim(),
      ...(baud && { serialBaud: /^\d+$/.test(baud) ? Number(baud) : baud }),
    };
  }
  if (connType === 'serial_bridge') {
    const bridgeDevice = (form.bridgeDevice ?? '').trim();
    const bridgeClaimCode = (form.bridgeClaimCode ?? '').trim();
    const bridgeName = (form.bridgeName ?? '').trim();
    return {
      bridgeDevice,
      ...(bridgeClaimCode && { bridgeClaimCode }),
      ...(bridgeName && { bridgeName }),
    };
  }
  if (connType === 'local_serial') {
    const baud = form.serialBaud.trim();
    return { ...(baud && { serialBaud: /^\d+$/.test(baud) ? Number(baud) : baud }) };
  }
  return {
    dksUser: form.dksUser.trim(),
    dksPassword: form.dksPassword,
    dksPhone: form.dksPhone.trim(),
  };
}

/** Formats an ESP32-P4 bridge board variant for display. */
export function formatBoardVariant(variant?: string | null): string {
  if (variant === 'p4-eth') return 'ESP32-P4-POE-ETH';
  if (variant === 'p4-wifi6') return 'ESP32-P4-NANO-WIFI6-DB';
  if (variant === 'p4-nano') return 'ESP32-P4-NANO';
  const trimmed = variant?.trim();
  return trimmed || 'Unknown';
}

/** Formats a bridge P-256 identity key source for display. */
export function formatKeySource(keySource?: string | null): string {
  if (keySource === 'ecdsa_efuse') return 'ECDSA eFuse';
  if (keySource === 'nvs_sw') return 'Software NVS';
  const trimmed = keySource?.trim();
  return trimmed || 'Unknown';
}

/** Auto-formats an 8-character Crockford Base32 claim code as `XXXX-XXXX`. */
export function formatClaimCode(raw: string): string {
  const clean = String(raw || '')
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/** DK Cloud overlay fields sent when enabling, disabling, or rebinding a gate. */
export interface DkCloudOverlayChoice {
  dkCloudEnabled?: boolean;
  dkCloudEntrySystemId?: string | null;
}

interface AddGateProfileOptions {
  boardModel?: BoardModel | null;
  boardRevision?: BoardRevision | null;
  memPlus?: MemPlus | null;
  supportsMemPlus?: boolean;
  supportsApb?: boolean;
  dkCloud?: DkCloudOverlayChoice;
}

/**
 * The `POST /api/gates` body. A blank phone number is left out (the server assigns an internal ID when the type is
 * direct, client-bridged, or a DKS System Phone is given).
 *
 * @param form - The typed phone number, master code and link fields.
 * @param connType - The chosen connection type.
 * @param gateConfig - The gate configuration.
 * @param [systemFamily] - Optional gate system family.
 * @param [profile] - Optional board profile and capability flags.
 * @returns Computed result.
 */
export function addGatePayload(
  form: GateLinkForm & { phoneNumber: string; masterCode: string },
  connType: ConnType,
  gateConfig: Record<string, string>,
  systemFamily: SystemFamily,
  profile?: AddGateProfileOptions,
): Record<string, unknown> {
  const phoneNumber = form.phoneNumber.trim();
  const link = gateLinkFields(form, connType);
  if (!isDirectConnType(connType) && !isClientConnType(connType) && !link.dksPhone)
    delete link.dksPhone;
  const is1812 = systemFamily === 'series1812';
  const nextConfig =
    !is1812 && profile?.supportsApb === false && gateConfig.antiPassBack !== 'N'
      ? { ...gateConfig, antiPassBack: 'N' }
      : gateConfig;
  const boardModel = profile?.boardModel ?? null;
  const boardRevision = boardModel !== null ? (profile?.boardRevision ?? null) : null;
  const memPlus = profile?.supportsMemPlus ? (profile.memPlus ?? null) : null;
  const dkCloudFields =
    profile?.dkCloud?.dkCloudEnabled === true && profile.dkCloud.dkCloudEntrySystemId
      ? {
          dkCloudEnabled: true,
          dkCloudEntrySystemId: profile.dkCloud.dkCloudEntrySystemId,
        }
      : {};
  return {
    ...(phoneNumber && { phoneNumber }),
    masterCode: form.masterCode,
    connType,
    systemFamily,
    ...(boardModel !== null && { boardModel }),
    ...(boardRevision !== null && { boardRevision }),
    ...(memPlus !== null && { memPlus }),
    ...link,
    ...dkCloudFields,
    gateConfig: nextConfig,
  };
}

function dkCloudLoginFields(dkCloud?: DkCloudOverlayChoice): Record<string, unknown> {
  if (!dkCloud) return {};
  if (dkCloud.dkCloudEnabled === false) return { dkCloudEnabled: false };
  if (dkCloud.dkCloudEnabled === true) {
    return {
      dkCloudEnabled: true,
      ...(dkCloud.dkCloudEntrySystemId
        ? { dkCloudEntrySystemId: dkCloud.dkCloudEntrySystemId }
        : {}),
    };
  }
  if (dkCloud.dkCloudEntrySystemId) return { dkCloudEntrySystemId: dkCloud.dkCloudEntrySystemId };
  return {};
}

/**
 * The `PUT /api/gates/:phone/login` body: the link fields of the chosen type, the master code only when typed and the
 * connection type only when it changes (a blank password keeps the saved one).
 *
 * @param form - The typed master code and link fields.
 * @param connType - The chosen connection type.
 * @param [savedConnType] - The gate's saved connection type (missing means DKS Cellular).
 * @param [profile] - Optional changed board-profile keys to spread at top level.
 * @param [dkCloud] - Optional DK Cloud overlay fields.
 * @returns Computed result.
 */
/**
 * Builds the `PUT /login` body directly from the edit model's `edits` snapshot.
 * Untouched link fields are never included unless `connType` itself changed.
 */
const sharedLinkKeys = (a: ConnType, b: ConnType): ReadonlySet<string> => {
  const keysA = Object.keys(gateLinkFields(EMPTY_GATE_LINK_FORM, a));
  const keysB = new Set(Object.keys(gateLinkFields(EMPTY_GATE_LINK_FORM, b)));
  return new Set(keysA.filter((k) => keysB.has(k)));
};

export function loginFormRequest(
  shown: GateLinkForm & { masterCode: string },
  edits: Readonly<Partial<GateLinkForm & { masterCode: string }>>,
  connType: ConnType,
  savedConnType?: ConnType | null,
  profile?: Record<string, unknown>,
  dkCloud?: DkCloudOverlayChoice,
  expectedRevision?: string | null,
  savedLink?: { serialBaud?: number | null; netPort?: number | null },
): Record<string, unknown> {
  const prevType = savedConnType ?? DEFAULT_CONN_TYPE;
  const masterCode = (edits.masterCode ?? '').trim();
  const connTypeChanged = connType !== prevType;
  const hasProfileChange = profile !== undefined && Object.keys(profile).length > 0;
  const isSerial = connType === 'rs232' || connType === 'local_serial';
  const rawLink = gateLinkFields(shown, connType);
  const shared = connTypeChanged ? sharedLinkKeys(prevType, connType) : null;
  const link = Object.fromEntries(
    Object.entries(rawLink).filter(([key, value]) => {
      if (Object.prototype.hasOwnProperty.call(edits, key)) return true;
      // Include the shown serial baud whenever type/profile changes or it differs from stored.
      if (key === 'serialBaud' && isSerial) {
        return (
          connTypeChanged ||
          hasProfileChange ||
          (savedLink?.serialBaud !== undefined && value !== savedLink.serialBaud)
        );
      }
      // Include the shown TCP port whenever it differs from the stored one.
      if (key === 'netPort' && connType === 'network_tcp') {
        return connTypeChanged || (savedLink?.netPort !== undefined && value !== savedLink.netPort);
      }
      // Never re-send untouched fields shared by both old and new connection types.
      return connTypeChanged && !(shared?.has(key) ?? false);
    }),
  );
  return {
    ...(expectedRevision ? { expectedRevision } : {}),
    ...(masterCode && { masterCode }),
    ...(connTypeChanged && { connType }),
    ...link,
    ...(profile ?? {}),
    ...dkCloudLoginFields(dkCloud),
  };
}

/** UI visibility and action availability for the DK Cloud section in Gate login settings. */
export interface DkCloudControlsState {
  showSection: boolean;
  canEnable: boolean;
  canFind: boolean;
  canDisable: boolean;
  leavingSupportedConnType: boolean;
}

/**
 * Decides which DK Cloud controls are shown/available for Edit Gate based on server support,
 * current binding, and whether the chosen connection type supports DK Cloud.
 */
export function dkCloudControlsState(input: {
  cloudWebEnabled: boolean;
  dkCloudEnabled: boolean;
  supportsDkCloud: boolean;
}): DkCloudControlsState {
  return {
    showSection: (input.cloudWebEnabled && input.supportsDkCloud) || input.dkCloudEnabled,
    canEnable: input.cloudWebEnabled && !input.dkCloudEnabled && input.supportsDkCloud,
    canFind: input.cloudWebEnabled && input.supportsDkCloud,
    canDisable: input.dkCloudEnabled,
    leavingSupportedConnType: input.dkCloudEnabled && !input.supportsDkCloud,
  };
}

/** Builds a cache key for DK Cloud discovery inputs so changes drop stale results. */
export function dkCloudDiscoveryKey(inputs: {
  connType: ConnType;
  dksUser: string;
  dksPassword: string;
  phoneNumber?: string;
  dksPhone?: string;
  masterCode?: string;
}): string {
  return JSON.stringify([
    inputs.connType,
    inputs.dksUser.trim(),
    inputs.dksPassword,
    (inputs.phoneNumber ?? '').trim(),
    (inputs.dksPhone ?? '').trim(),
    (inputs.masterCode ?? '').trim(),
  ]);
}

/** Discovery result and selection kept together and keyed by the inputs that produced them. */
export interface DkCloudDiscoveryState {
  key: string;
  systems: DkCloudDiscoverSystem[];
  selectedId: string;
}

/** Complete UI state for the DK Cloud toggle and discovery lifecycle. */
export interface DkCloudSetupState {
  enabled: boolean;
  seq: number;
  currentKey: string;
  discovering: boolean;
  error: string;
  notice: string;
  /** Saved entry system binding that a pending Disable was made against. */
  pendingDisableBinding: string | null;
  /** Login revision active when the current discovery started or succeeded. */
  discoveryRevision: string | null;
  discovery: DkCloudDiscoveryState | null;
}

/** Transitions for the shared DK Cloud setup state machine. */
export type DkCloudSetupEvent =
  | { type: 'reset'; enabled: boolean; currentKey: string }
  | {
      type: 'reconcile';
      prevSavedEnabled: boolean;
      nextSavedEnabled: boolean;
      prevSavedEntrySystemId?: string | null;
      nextSavedEntrySystemId?: string | null;
      prevRevision?: string | null;
      nextRevision?: string | null;
      currentKey: string;
    }
  | {
      type: 'toggle';
      enabled: boolean;
      savedBinding?: string | null;
    }
  | { type: 'sidecarUnavailable'; savedEnabled: boolean }
  | { type: 'inputsChanged'; currentKey: string }
  | {
      type: 'discoverStart';
      seq: number;
      key: string;
      revision?: string | null;
    }
  | { type: 'validationError'; error: string }
  | {
      type: 'discoverSuccess';
      seq: number;
      key: string;
      systems: readonly DkCloudDiscoverSystem[];
    }
  | { type: 'discoverError'; seq: number; key: string; error: string }
  | { type: 'select'; id: string };

/** Creates the initial DK Cloud setup state. */
export function initialDkCloudSetupState(enabled = false, currentKey = ''): DkCloudSetupState {
  return {
    enabled,
    seq: 0,
    currentKey,
    discovering: false,
    error: '',
    notice: '',
    pendingDisableBinding: null,
    discoveryRevision: null,
    discovery: null,
  };
}

/**
 * Pure reducer for DK Cloud toggle and discovery state.
 * Bumps `seq` on every reset, toggle-off, input change, and new request so late or
 * out-of-order responses never overwrite current state or leak a hidden selection.
 */
export function reduceDkCloudSetupState(
  state: DkCloudSetupState,
  event: DkCloudSetupEvent,
): DkCloudSetupState {
  switch (event.type) {
    case 'reset':
      return {
        ...initialDkCloudSetupState(event.enabled, event.currentKey),
        seq: state.seq + 1,
      };
    case 'reconcile': {
      const keyChanged = state.currentKey !== event.currentKey;
      const bindingChanged =
        event.prevSavedEntrySystemId !== undefined &&
        event.nextSavedEntrySystemId !== undefined &&
        event.prevSavedEntrySystemId !== event.nextSavedEntrySystemId;
      const revisionChanged =
        event.prevRevision !== undefined &&
        event.nextRevision !== undefined &&
        event.prevRevision !== event.nextRevision;

      // A pending choice ends silently when the server now holds exactly that choice (whoever saved it).
      const isPendingDisable = state.enabled === false && event.prevSavedEnabled === true;
      const pendingOffFulfilled = isPendingDisable && event.nextSavedEnabled === false;
      const pendingOnFulfilled =
        state.enabled === true &&
        event.nextSavedEnabled === true &&
        Boolean(state.discovery?.selectedId) &&
        state.discovery?.selectedId === event.nextSavedEntrySystemId;

      const disableExpired =
        isPendingDisable &&
        !pendingOffFulfilled &&
        (bindingChanged ||
          (state.pendingDisableBinding !== null &&
            event.nextSavedEntrySystemId !== undefined &&
            event.nextSavedEntrySystemId !== state.pendingDisableBinding));

      const nextEnabled = disableExpired
        ? event.nextSavedEnabled
        : state.enabled === event.prevSavedEnabled
          ? event.nextSavedEnabled
          : state.enabled;

      const hasDiscoveryOrRun = state.discovery !== null || state.discovering;
      const discoveryRevisionMismatch =
        hasDiscoveryOrRun &&
        event.nextRevision !== undefined &&
        state.discoveryRevision !== null &&
        state.discoveryRevision !== event.nextRevision;
      const invalidateDiscovery =
        pendingOnFulfilled ||
        keyChanged ||
        bindingChanged ||
        discoveryRevisionMismatch ||
        (hasDiscoveryOrRun && revisionChanged && state.discoveryRevision === null);

      let nextNotice = state.notice;
      if (pendingOffFulfilled || pendingOnFulfilled) {
        nextNotice = '';
      } else if (disableExpired) {
        nextNotice =
          'DK Cloud binding changed by another administrator. Your pending change to turn DK Cloud off was cleared.';
      } else if (
        invalidateDiscovery &&
        (bindingChanged || revisionChanged) &&
        (state.discovery?.selectedId || state.discovering)
      ) {
        nextNotice =
          'The gate connection changed. Your DK Cloud entry system selection was cleared.';
      }

      if (
        !pendingOffFulfilled &&
        !pendingOnFulfilled &&
        !invalidateDiscovery &&
        !disableExpired &&
        nextEnabled === state.enabled
      ) {
        return state;
      }
      return {
        ...state,
        enabled: nextEnabled,
        currentKey: event.currentKey,
        notice: nextNotice,
        ...(disableExpired || pendingOffFulfilled ? { pendingDisableBinding: null } : {}),
        ...(invalidateDiscovery
          ? {
              seq: state.seq + 1,
              discovering: false,
              error: '',
              discovery: null,
              discoveryRevision: null,
            }
          : {}),
      };
    }
    case 'toggle':
      if (event.enabled) {
        return {
          ...state,
          enabled: true,
          notice: '',
          pendingDisableBinding: null,
        };
      }
      return {
        ...state,
        enabled: false,
        seq: state.seq + 1,
        discovering: false,
        error: '',
        notice: '',
        pendingDisableBinding: event.savedBinding ?? null,
        discoveryRevision: null,
        discovery: null,
      };
    case 'sidecarUnavailable': {
      const nextEnabled = event.savedEnabled ? state.enabled : false;
      if (
        nextEnabled === state.enabled &&
        !state.discovering &&
        state.discovery === null &&
        state.error === ''
      ) {
        return state;
      }
      return {
        ...state,
        enabled: nextEnabled,
        seq: state.seq + 1,
        discovering: false,
        error: '',
        discoveryRevision: null,
        discovery: null,
      };
    }
    case 'inputsChanged':
      if (event.currentKey === state.currentKey) return state;
      return {
        ...state,
        seq: state.seq + 1,
        currentKey: event.currentKey,
        discovering: false,
        error: '',
        notice: '',
        discoveryRevision: null,
        discovery: null,
      };
    case 'discoverStart':
      return {
        ...state,
        seq: event.seq,
        currentKey: event.key,
        discovering: true,
        error: '',
        notice: '',
        discoveryRevision: event.revision ?? null,
        discovery: null,
      };
    case 'validationError':
      return {
        ...state,
        seq: state.seq + 1,
        discovering: false,
        error: event.error,
        discoveryRevision: null,
        discovery: null,
      };
    case 'discoverSuccess':
      if (event.seq !== state.seq || event.key !== state.currentKey) return state;
      return {
        ...state,
        discovering: false,
        error: '',
        discovery: createDkCloudDiscoveryState(event.key, event.systems),
      };
    case 'discoverError':
      if (event.seq !== state.seq || event.key !== state.currentKey) return state;
      return {
        ...state,
        discovering: false,
        error: event.error,
        discoveryRevision: null,
        discovery: null,
      };
    case 'select': {
      const active = activeDkCloudDiscovery(state.discovery, state.currentKey);
      if (!active) return state;
      return { ...state, notice: '', discovery: { ...active, selectedId: event.id } };
    }
  }
}

/** Preselects an entry system only when exactly one discovered system matched. */
export function selectInitialDkCloudSystem(systems: readonly DkCloudDiscoverSystem[]): string {
  const matched = systems.filter((s) => s.matched);
  return matched.length === 1 && matched[0] ? matched[0].id : '';
}

/** Builds a keyed discovery state with single-match preselection. */
export function createDkCloudDiscoveryState(
  key: string,
  systems: readonly DkCloudDiscoverSystem[],
): DkCloudDiscoveryState {
  return {
    key,
    systems: [...systems],
    selectedId: selectInitialDkCloudSystem(systems),
  };
}

/** Returns the discovery state only when it still matches the current input key. */
export function activeDkCloudDiscovery(
  state: DkCloudDiscoveryState | null,
  currentKey: string,
): DkCloudDiscoveryState | null {
  return state && state.key === currentKey ? state : null;
}

/**
 * Returns the entry system ID to submit: the visible discovered selection when active,
 * otherwise the gate's saved binding when still enabled (never a hidden stale selection).
 */
export function dkCloudSelectedIdForSave(input: {
  discovery: DkCloudDiscoveryState | null;
  currentKey: string;
  savedEnabled: boolean;
  savedEntrySystemId: string | null;
}): string | null {
  const active = activeDkCloudDiscovery(input.discovery, input.currentKey);
  if (active) return active.selectedId || null;
  return input.savedEnabled ? input.savedEntrySystemId : null;
}

/**
 * Computes the minimal DK Cloud overlay fields for `PUT /api/gates/:phone/login`,
 * or `undefined` when nothing in the overlay changes.
 */
export function resolveDkCloudSaveOverlay(input: {
  savedEnabled: boolean;
  savedEntrySystemId: string | null;
  nextEnabled: boolean;
  nextEntrySystemId: string | null;
  targetSupportsDkCloud: boolean;
}): DkCloudOverlayChoice | undefined {
  if (!input.targetSupportsDkCloud) {
    return input.savedEnabled ? { dkCloudEnabled: false } : undefined;
  }
  if (input.savedEnabled && !input.nextEnabled) {
    return { dkCloudEnabled: false };
  }
  if (!input.savedEnabled && input.nextEnabled) {
    return { dkCloudEnabled: true, dkCloudEntrySystemId: input.nextEntrySystemId };
  }
  if (
    input.savedEnabled &&
    input.nextEnabled &&
    input.nextEntrySystemId &&
    input.nextEntrySystemId !== input.savedEntrySystemId
  ) {
    return { dkCloudEntrySystemId: input.nextEntrySystemId };
  }
  return undefined;
}

/** Shared predicate for whether the DK Cloud toggle switch is disabled. */
export function dkCloudSwitchDisabled(input: {
  enabled: boolean;
  savedEnabled: boolean;
  canEnable: boolean;
  canDisable: boolean;
  leavingSupportedConnType?: boolean;
  disabled?: boolean;
}): boolean {
  return Boolean(
    input.disabled ||
    input.leavingSupportedConnType ||
    (input.enabled
      ? !input.canDisable && !input.canEnable
      : !input.canEnable && !input.savedEnabled),
  );
}

/** Shared note explaining whether Tracker preferences stay local or travel on DK Cloud sends. */
export function trackerSyncNote(dkCloudEnabled?: boolean): string {
  return dkCloudEnabled === true
    ? 'These switches are sent with the next DK Cloud send.'
    : 'Saved for this page only, not sent to the gate.';
}

/** Plain-English label for a DK Cloud portal snapshot reason. */
export function cloudSnapshotReasonLabel(reason: CloudSnapshotSummary['reason']): string {
  return reason === 'pre_overwrite' ? 'Before an overwrite' : 'Before a send';
}

/** Summarizes the result of restoring a DK Cloud portal snapshot into the working copy. */
export function formatSnapshotRestoreSummary(
  reply: Pick<CloudSnapshotRestoreReply, 'restored' | 'notRestored'>,
): { restoredCount: number; notRestoredCount: number; headline: string } {
  const restoredCount = reply.restored.length;
  const notRestoredCount = reply.notRestored.length;
  const headline =
    notRestoredCount > 0
      ? `Restored ${restoredCount} item${restoredCount === 1 ? '' : 's'} into the working copy (${notRestoredCount} not restored).`
      : `Restored ${restoredCount} item${restoredCount === 1 ? '' : 's'} into the working copy.`;
  return { restoredCount, notRestoredCount, headline };
}

const LIVE_RELAYS_UNAVAILABLE_NOTE =
  'Live relay control is not available for IM Server Modem connections.';
const LOCAL_SERIAL_RELAYS_NOTE =
  'Server-side live relays are not available for Local RS-232 gates. Plug in via Web Serial from a desktop browser to test relays on-site.';
export const SERIES1812_RS232_RELAYS_NOTE =
  'Live relay control is not available for Series 1812 over RS-232 Direct.';
export const SERIES1812_LOCAL_SERIAL_RELAYS_NOTE =
  'Live relay control is not available for Series 1812 over Local RS-232 (Web Serial).';
export const SERIES1812_IM_SERVER_RELAYS_NOTE =
  'Live relay control is not available for Series 1812 IM Server Modem connections.';
export const LOCAL_SERIAL_UNSUPPORTED_NOTE =
  'Connect via Chrome or Edge on desktop with an RS-232 adapter.';
export const FULL_IMAGE_SYNC_NOTE =
  'This connection type syncs the full board image (131 KB) on send.';
export const FULL_IMAGE_SYNC_1812_NOTE =
  'This connection type syncs the full 1812 board image (6 KB) on send.';

// Connection-type-, family-, and board-revision-aware message when server-side live relays are not available.
export function liveRelaysUnavailableNote(
  connType?: ConnType | null,
  systemFamily?: SystemFamily | null,
  capabilities?: GateCapabilities | null,
  boardRevision?: BoardRevision | null,
): string {
  if (capabilities?.liveRelaysMessage) return capabilities.liveRelaysMessage;
  const reason = capabilities?.liveRelaysReason;
  if (reason === 'boardRevision') {
    if (boardRevision) {
      return `Live relay control is unavailable for board revision ${boardRevision}. Update the board revision under Gate connection in System Settings if the hardware was upgraded.`;
    }
    return 'Live relay control is not available on this gate.';
  }
  if (reason === 'family') {
    const family = capabilities?.systemFamily ?? systemFamily;
    return family
      ? `Live relay control is not supported on ${SYSTEM_FAMILY_BADGES[family]} gates.`
      : 'Live relay control is not supported on this gate.';
  }
  if (systemFamily === 'series1812') {
    if (connType === 'rs232') return SERIES1812_RS232_RELAYS_NOTE;
    if (connType === 'local_serial') return SERIES1812_LOCAL_SERIAL_RELAYS_NOTE;
    if (connType === 'im_server_modem') return SERIES1812_IM_SERVER_RELAYS_NOTE;
  }
  return isClientConnType(connType) ? LOCAL_SERIAL_RELAYS_NOTE : LIVE_RELAYS_UNAVAILABLE_NOTE;
}

/** Resident-safe explanation when Buzz Me In is unavailable (never leaks admin setup or modem text). */
export function residentBuzzUnavailableNote(capabilities?: GateCapabilities | null): string {
  const reason = capabilities?.liveRelaysReason;
  if (reason === 'boardRevision') {
    return 'Live relay control is not available on this gate.';
  }
  if (reason === 'family') {
    const family = capabilities?.systemFamily;
    return family
      ? `Live relay control is not supported on ${SYSTEM_FAMILY_BADGES[family]} gates.`
      : 'Live relay control is not supported on this gate.';
  }
  return "Remote Buzz Me In is not available for this gate's connection type.";
}

/**
 * Whether the gate supports live relay status and control (and Buzz Me In). Fails closed when capabilities are absent.
 *
 * @param gate - Gate summary carrying `capabilities`.
 * @returns Computed result.
 */
export function liveRelaysSupported(
  gate?: { capabilities?: GateCapabilities | null } | null,
): boolean {
  return gate?.capabilities?.liveRelays === true;
}

/**
 * Whether sends move the gate's whole board image (DKS Data over IP, DKS VoIP Voice + Data).
 *
 * @param gate - Gate summary carrying `capabilities`.
 * @returns Computed result.
 */
export function fullImageSync(gate?: { capabilities?: GateCapabilities | null } | null): boolean {
  return gate?.capabilities?.fullImageSync === true;
}

export const DEFAULT_RESIDENT_PORTAL_PREFS: ResidentPortalPrefs = {
  enabled: false,
  buzzEnabled: false,
  buzzRelays: [0],
  pulseSeconds: 4,
  maxRerollsPerDay: 2,
  autoSendReroll: false,
  autoSendVisibility: false,
  showSnapshots: false,
  allowRequests: true,
  requirePasskeyForBuzz: false,
  allowSocialLogin: true,
};

interface AlertCategoryMeta {
  key: AlertCategory;
  label: string;
  description: string;
}

export const ALERT_CATEGORIES: readonly AlertCategoryMeta[] = [
  {
    key: 'gateFailures',
    label: 'Gate & schedule failures',
    description: 'Send failures, failed schedules, and hold auto-release failures',
  },
  {
    key: 'suspiciousReports',
    label: 'Suspicious activity reports',
    description: 'When a resident flags an unfamiliar gate event',
  },
  {
    key: 'residentRequests',
    label: 'Resident requests',
    description: 'When a resident submits a change request',
  },
  {
    key: 'residentChanges',
    label: 'Resident self-service changes',
    description: 'Entry code rerolls, call-box phone updates, and directory visibility',
  },
  {
    key: 'repeatedDenied',
    label: 'Repeated denied entry codes',
    description: 'Multiple denied keypad codes within a short window',
  },
  {
    key: 'adminAudit',
    label: 'Admin audit changes',
    description: 'Changes sent to gate, gate settings saved, or user access updated',
  },
] as const;

export const OPERATIONAL_ALERT_CATEGORIES: readonly AlertCategory[] = ALERT_CATEGORIES.filter(
  (cat) => cat.key !== 'adminAudit',
).map((cat) => cat.key);

export const DEFAULT_GATE_ALERT_SETTINGS: GateAlertSettings = {
  extraRecipients: [],
  repeatedDenied: {
    enabled: true,
    threshold: 3,
    windowMinutes: 10,
  },
};

export function resolveAlertPrefs(
  alertPrefs?: Partial<Record<AlertCategory, Partial<AlertChannelPref>>> | null,
  notifyAlerts = true,
): AlertPrefs {
  const resolved = {} as AlertPrefs;
  for (const { key } of ALERT_CATEGORIES) {
    const defaultEnabled = key === 'adminAudit' ? false : Boolean(notifyAlerts);
    const override = alertPrefs?.[key];
    resolved[key] = {
      email: typeof override?.email === 'boolean' ? override.email : defaultEnabled,
      push: typeof override?.push === 'boolean' ? override.push : defaultEnabled,
    };
  }
  return resolved;
}

export function deviceNameFor(
  rows: DeviceRange[] | null | undefined,
  card: number | string,
): string {
  const number = Number(card);
  const device = (rows || []).find(
    (range) => number >= Number(range.from) && number <= Number(range.to),
  );
  return device ? device.name : '';
}

interface NanpPhoneParts {
  areaCode: string;
  phone: string;
}

export function parseNanpPhone(
  raw: string,
  { keepLeadingOne = false }: { keepLeadingOne?: boolean } = {},
): NanpPhoneParts | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 7) return { areaCode: '', phone: digits };
  const parsed = parsePhoneNumberFromString(String(raw || ''), 'US');
  if (parsed && parsed.countryCallingCode === '1' && parsed.nationalNumber.length === 10) {
    const area = parsed.nationalNumber.slice(0, 3);
    const local = parsed.nationalNumber.slice(3);
    const hasLeadingOne = digits.length === 11 && digits[0] === '1';
    return { areaCode: keepLeadingOne && hasLeadingOne ? `1${area}` : area, phone: local };
  }
  if (digits.length === 11 && digits[0] === '1') {
    return {
      areaCode: keepLeadingOne ? digits.slice(0, 4) : digits.slice(1, 4),
      phone: digits.slice(4),
    };
  }
  if (digits.length === 10) return { areaCode: digits.slice(0, 3), phone: digits.slice(3) };
  return null;
}

export function fmtPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  const parsed = parsePhoneNumberFromString(String(raw || ''), 'US');
  if (parsed && parsed.countryCallingCode === '1' && parsed.nationalNumber.length === 10) {
    return digits.length === 11 && digits[0] === '1'
      ? `1 ${parsed.formatNational()}`
      : parsed.formatNational();
  }
  if (digits.length === 10)
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 11 && digits[0] === '1')
    return `1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  return raw;
}

/** Formats partial typed NANP phone digits live using `libphonenumber-js`'s `AsYouType`. */
export function formatPhoneDigits(digits: string): string {
  const clean = String(digits || '').replace(/\D/g, '');
  if (!clean) return '';
  if (clean.length === 11 && clean[0] === '1') return fmtPhone(clean);
  return new AsYouType('US').input(clean);
}

/** Formats an account E.164 phone number for display (`+1 (214) 555-0100` for NANP, international format for others). */
export function fmtIntlPhone(e164: string): string {
  const raw = String(e164 || '').trim();
  if (!raw) return '';
  const parsed = parsePhoneNumberFromString(raw);
  if (parsed) {
    return parsed.countryCallingCode === '1' && parsed.nationalNumber.length === 10
      ? `+1 ${parsed.formatNational()}`
      : parsed.formatInternational();
  }
  return raw;
}

interface WelcomeMessageInput {
  siteName?: string;
  residentName?: string;
  directoryCode?: string;
  entryCode?: string;
  grantAccessDigit?: string;
  adminPhone?: string;
  hidden?: boolean;
  cards?: string[];
}

export function buildWelcomeMessage(info: WelcomeMessageInput): string {
  const site = (info.siteName || '').trim() || 'our community';
  const residentName = (info.residentName || '').trim();
  const greeting = residentName ? `Hi ${residentName},` : 'Hello,';
  const dirCode = (info.directoryCode || '').trim();
  const entryCode = (info.entryCode || '').trim();
  const grantDigit = (info.grantAccessDigit || '9').trim() || '9';
  const adminPhone = (info.adminPhone || '').trim();
  const cards = (info.cards || []).map((card) => String(card).trim()).filter(Boolean);

  const lines: string[] = [greeting, '', `Here are your gate access instructions for ${site}:`, ''];
  if (dirCode) {
    lines.push(
      `• Directory Code: ${dirCode}${info.hidden ? ' (unlisted — visitors must dial your code directly)' : ''}`,
    );
    lines.push(
      `  Visitors can dial ${dirCode} at the call box (or look up your name) to ring your phone. Press ${grantDigit} to open the gate.`,
    );
  }
  if (entryCode) {
    lines.push(`• Personal Entry Code: #${entryCode}`);
    lines.push(
      `  Enter # followed by ${entryCode} on the keypad to open the gate without a remote.`,
    );
  }
  if (cards.length) {
    lines.push(
      `• Assigned Remote / Card Number${cards.length === 1 ? '' : 's'}: ${cards.join(', ')}`,
    );
  }
  lines.push('');
  lines.push(
    adminPhone
      ? `Questions or need to update your phone number or remotes? Contact management at ${fmtPhone(adminPhone)}.`
      : 'Questions or need to update your phone number or remotes? Contact community management.',
  );
  return lines.join('\n');
}

export interface Holiday {
  name: string;
  month: number;
  day: number;
}

export type UsbRadioKind = 'sh-l1a' | 'waveshare';

/**
 * Identifies the connected USB DTU transceiver from bridge serial status.
 * - `10c4:ea60` (Silicon Labs CP210x — DSD TECH SH-L1A E220 USB) -> `'sh-l1a'`
 * - `1a86:55d3` (WCH CH343 — Waveshare USB-TO-LoRa-LF / HF) -> `'waveshare'`
 */
export function detectUsbRadioKind(
  serial?: { ready?: boolean; usbVid?: string | null; usbPid?: string | null } | null,
): UsbRadioKind | null {
  if (!serial?.ready) return null;
  const { usbVid: vid, usbPid: pid } = serial;
  if (vid === '10c4' && pid === 'ea60') return 'sh-l1a';
  if (vid === '1a86' && pid === '55d3') return 'waveshare';
  return null;
}

const FIXED_HOLIDAYS: Holiday[] = [
  { name: "New Year's Day", month: 1, day: 1 },
  { name: 'Valentine’s Day', month: 2, day: 14 },
  { name: "St. Patrick's Day", month: 3, day: 17 },
  { name: 'Juneteenth', month: 6, day: 19 },
  { name: 'Independence Day', month: 7, day: 4 },
  { name: 'Halloween', month: 10, day: 31 },
  { name: 'Veterans Day', month: 11, day: 11 },
  { name: 'Christmas Eve', month: 12, day: 24 },
  { name: 'Christmas Day', month: 12, day: 25 },
  { name: "New Year's Eve", month: 12, day: 31 },
];

function nthWeekday(year: number, month: number, weekday: number, nth: number): number {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((weekday - firstDow + 7) % 7) + (nth - 1) * 7;
}

function lastWeekday(year: number, month: number, weekday: number): number {
  const last = new Date(Date.UTC(year, month, 0));
  const diff = (last.getUTCDay() - weekday + 7) % 7;
  return last.getUTCDate() - diff;
}

export function usHolidaysForYear(year: number): Holiday[] {
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  const floating: Holiday[] = [
    { name: 'Martin Luther King Jr. Day', month: 1, day: nthWeekday(year, 1, 1, 3) },
    { name: "Presidents' Day", month: 2, day: nthWeekday(year, 2, 1, 3) },
    { name: 'Memorial Day', month: 5, day: lastWeekday(year, 5, 1) },
    { name: 'Labor Day', month: 9, day: nthWeekday(year, 9, 1, 1) },
    { name: 'Columbus Day', month: 10, day: nthWeekday(year, 10, 1, 2) },
    { name: 'Thanksgiving', month: 11, day: thanksgiving },
    { name: 'Day after Thanksgiving', month: 11, day: thanksgiving + 1 },
  ];
  return [...FIXED_HOLIDAYS, ...floating].sort(
    (first, second) => first.month - second.month || first.day - second.day,
  );
}

interface FrameJob {
  channel: number;
  off: number;
  file: string;
  video?: boolean;
}
const pad = (value: number): string => String(value).padStart(2, '0');
const frameOffsets = (count: number): number[] =>
  Array.from({ length: count }, (_, i) => Math.floor((i * 60) / count));
export const posterFile = (file: string): string => String(file).replace(/\.mp4$/, '.jpg');
export const NO_FOOTAGE_EVENTS = [
  'RS232',
  'Modem-to-Modem',
  'Modem',
  'Hold Begin',
  'Hold End',
  'APB Re-Sync',
  'APB Counter',
];

export function channelsForRelays(
  channels: CameraChannel[],
  relays: Set<number | null>,
): CameraChannel[] {
  if (relays.size === 0 || channels.every((ch) => !ch.relays?.length)) return channels;
  const hasNull = relays.has(null);
  let fallbackRelay: number | null = null;
  if (hasNull) {
    const mappedRelays = channels.flatMap((ch) => ch.relays ?? []);
    fallbackRelay = mappedRelays.includes(0) ? 0 : Math.min(...mappedRelays);
  }
  return channels.filter((ch) => {
    if (!ch.relays?.length) return true;
    if (ch.relays.some((r) => relays.has(r))) return true;
    return fallbackRelay !== null && ch.relays.includes(fallbackRelay);
  });
}

export const frameJobs = (
  cfg: Pick<CameraSettings, 'mode' | 'channels' | 'frames' | 'framesAfter'>,
  channelSubset: CameraChannel[] = cfg.channels,
): FrameJob[] =>
  cfg.mode === 'video'
    ? channelSubset.map(({ channel }) => ({
        channel,
        off: 0,
        file: `ch${channel}.mp4`,
        video: true,
      }))
    : channelSubset.flatMap(({ channel }) => [
        ...frameOffsets(cfg.frames).map((second) => ({
          channel,
          off: second,
          file: `ch${channel}-${pad(second)}.jpg`,
        })),
        ...frameOffsets(cfg.framesAfter || 0).map((second) => ({
          channel,
          off: 60 + second,
          file: `ch${channel}-a${pad(second)}.jpg`,
        })),
      ]);

/** Returns true when `value` parses as an absolute URL with the `https:` protocol. */
export function isSafeHttpsUrl(value?: string | null): boolean {
  if (!value) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const BASE64_CHUNK_BYTES = 0x2000;

/** Encodes a binary `Uint8Array` to base64 in 8 KiB chunks (avoids call-stack overflow on large images). */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    const end = Math.min(offset + BASE64_CHUNK_BYTES, bytes.length);
    let chunk = '';
    for (let i = offset; i < end; i++) {
      chunk += String.fromCharCode(bytes[i] ?? 0);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

/** Decodes a standard base64 string into a `Uint8Array` backed by an `ArrayBuffer`. */
export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Decodes a base64url string (with optional omitted padding) into a `Uint8Array`. */
export function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (b64url.length % 4)) % 4);
  return base64ToBytes((b64url + padding).replace(/-/g, '+').replace(/_/g, '/'));
}

/** Computes lowercase hex SHA-256 digest of `bytes` using Web Crypto (`crypto.subtle.digest`). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < out.length; i++) {
    hex += (out[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

const HOST_LABEL_RE = /^[a-z0-9-]{1,63}$/i;

/** True for one DNS label: 1-63 letters, digits, or inner hyphens. */
export function isHostLabel(label: string): boolean {
  return HOST_LABEL_RE.test(label) && !label.startsWith('-') && !label.endsWith('-');
}

/** True for a dotted hostname with at least two DNS labels. */
export function isDottedHostname(value: string): boolean {
  return value.includes('.') && value.split('.').every(isHostLabel);
}
