/**
 * @module types
 *
 * REST API contract types for DoorKing Web UI.
 * Re-exports canonical contracts from `@rouing/doorking-protocol` and defines UI-specific REST shapes.
 */
import type { components, operations } from './generated/openapi.d.ts';
import type {
  ApiKeyScope,
  AreaCodeMode,
  BoardInfo,
  BoardModel,
  BoardNotice,
  BoardRevision,
  ClientConnType,
  CloudConflictItem,
  CloudRecoveryAction,
  ConnType,
  DirectConnType,
  DormantNote,
  GateCapabilities,
  GateInfo as ProtocolGateInfo,
  GateRole,
  GateSettingKind,
  GateSettingOption,
  Job,
  JobErrorCode,
  JobSendResult,
  LiveRelaysReason,
  LogoMode,
  LogoSlot,
  MemPlus,
  SendBlocker,
  SendChange,
  SendDiffField,
  SendDiffItem,
  SettingDormancy,
  SoapConnType,
  SystemFamily,
} from '@rouing/doorking-protocol/contracts';

export {
  CLIENT_CONN_TYPES,
  CONN_TYPES,
  DIRECT_CONN_TYPES,
  isClientConnType,
  isDirectConnType,
  SOAP_CONN_TYPES,
  SYSTEM_FAMILIES,
} from '@rouing/doorking-protocol/contracts';

export type {
  ApiKeyScope,
  AreaCodeMode,
  BoardInfo,
  BoardModel,
  BoardNotice,
  BoardRevision,
  ClientConnType,
  CloudConflictItem,
  CloudRecoveryAction,
  ConnType,
  DirectConnType,
  DormantNote,
  GateCapabilities,
  GateRole,
  GateSettingKind,
  GateSettingOption,
  Job,
  JobErrorCode,
  JobSendResult,
  LiveRelaysReason,
  LogoMode,
  LogoSlot,
  MemPlus,
  SendBlocker,
  SendChange,
  SendDiffField,
  SendDiffItem,
  SettingDormancy,
  SoapConnType,
  SystemFamily,
};

export interface LoginAuditEntry {
  id: number;
  username?: string | null;
  identifier: string;
  role?: string | null;
  method: string;
  outcome: string;
  reason?: string | null;
  ip: string;
  userAgent: string;
  createdAt: string;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  site: string;
  synced: boolean;
  createdAt: string;
  lastUsedAt?: string | null;
}

export interface BiometricKeyInfo {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface PortalStatusReply {
  available: boolean;
  busyReason?: 'offline' | (string & {});
  percent?: number | null;
  phase?: string;
  cooldownSeconds: number;
  liveRelaysSupported?: boolean;
}

export interface PushSubscriptionInfo {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string | null;
}

export type ResidentRequestKind = 'phone' | 'hidden' | 'cardIssue' | 'other';
export interface ResidentRequestPayload {
  [key: string]: unknown;
}
export type ResidentRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ResidentRequest {
  id: number;
  phone: string;
  directoryCode: string;
  residentName?: string;
  username: string;
  kind: ResidentRequestKind;
  payload: ResidentRequestPayload;
  note: string;
  status: ResidentRequestStatus;
  createdAt: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
}

export interface SsoIdentityInfo {
  provider: string;
  providerName: string;
  subject: string;
  email: string;
  linkedAt: string;
  lastUsedAt?: string | null;
}

export interface SsoProviderInfo {
  id: string;
  name: string;
  googleClientId?: string;
  hostedDomain?: string;
}

export type SessionAuthClass = 'full' | 'social_resident';

export type SocialProviderKind = 'google' | 'microsoft' | 'apple' | 'facebook' | 'linkedin';

export interface PublicSocialProviderInfo {
  id: string;
  kind: SocialProviderKind;
  name: string;
  googleClientId?: string;
}

export interface SocialIdentityInfo {
  provider: string;
  providerKind: SocialProviderKind | null;
  providerName: string;
  subject: string;
  email: string;
  linkedAt: string;
  lastUsedAt: string | null;
}

export interface SocialAccountsReply {
  enabled: boolean;
  providers: PublicSocialProviderInfo[];
  identities: SocialIdentityInfo[];
  canLink: boolean;
  lockReason: string | null;
}

export type SsoProviderSummary = SsoProviderInfo;

export type SsoMode = 'off' | 'optional' | 'required';

export type SsoMappedRole = 'admin' | 'editor' | 'readonly';

export interface GateSsoRoleMap {
  claim?: string;
  map: Record<string, SsoMappedRole>;
}

export interface GateSsoProvider {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  redirectUris?: string[];
  allowedDomains: string[];
  autoCreate: boolean;
  roleMap: GateSsoRoleMap;
  strongAcrs: string[];
  maxAgeHours: number;
  passwords: boolean;
  defaultForNew: boolean;
  showOnLogin: boolean;
  nativeGoogle: boolean;
  enabled: boolean;
  testedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GateSsoListReply {
  providers: GateSsoProvider[];
  callbackBaseUrl: string;
}

export interface GateSsoTestReply {
  ok: boolean;
  issuerMatch?: boolean;
  issuer?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  jwksCount?: number;
  testedAt?: string;
  error?: string;
}

export interface GateDomainRecord {
  domain: string;
  status: 'pending' | 'verified';
  recordType: 'cname' | 'a' | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface GateDomainExpected {
  cnameTarget: string;
  aTargets: string[];
  txtName: string | null;
  txtValue: string | null;
  requireTxt: boolean;
}

export interface GateDomainReply {
  enabled: boolean;
  domain: GateDomainRecord | null;
  expected: GateDomainExpected;
  hubOrigin?: string | null;
  verifiedGateCount?: number;
}

export interface GateDomainVerifyReply extends GateDomainReply {
  ok: boolean;
  error?: string;
}

export type GateEmailMode = 'default' | 'smtp';
export type GateSmtpSecurity = 'smtps' | 'starttls' | 'auto';

export interface GateSmtpPublicInfo {
  host: string;
  port: number;
  security: GateSmtpSecurity;
  username: string;
  hasPassword: boolean;
  fromAddress: string;
}

export interface GateEmailSettingsInfo {
  mode: GateEmailMode;
  fromName: string;
  replyTo: string;
  smtp: GateSmtpPublicInfo | null;
  testedAt: string | null;
  updatedBy: string;
  updatedAt: string | null;
  platformEmailEnabled: boolean;
  platformFromAddress: string;
  notes?: DormantNote[];
}

export interface GateEmailTestResult {
  ok: boolean;
  mode: GateEmailMode;
  sentTo?: string;
  testedAt?: string;
  error?: string;
}

export type SuspiciousReportStatus = 'open' | 'resolved';
export type SuspiciousReportTxSource = 'gate' | 'portal';

export interface SuspiciousReport {
  id: number;
  phone: string;
  directoryCode: string;
  residentName?: string;
  username: string;
  txSource: SuspiciousReportTxSource;
  txKey: string;
  txTs: string;
  txSummary: string;
  note: string;
  status: SuspiciousReportStatus;
  createdAt: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
}

export interface GateConfig {
  siteName: string;
  memorySize: string;
  areaCodes: string;
  antiPassBack: 'Y' | 'N';
  interface1816: 'Y' | 'N';
}

export interface DeviceRange {
  name: string;
  from: string;
  to: string;
}
export interface GateFeatures {
  floors: boolean;
  elevators: boolean;
}
export interface GateTracker {
  enabled: boolean;
  tracker1: boolean;
  tracker2: boolean;
}

export interface ResidentPortalPrefs {
  enabled: boolean;
  buzzEnabled: boolean;
  buzzRelays: number[];
  pulseSeconds: number;
  maxRerollsPerDay: number;
  autoSendReroll: boolean;
  autoSendVisibility?: boolean;
  showSnapshots: boolean;
  allowRequests: boolean;
  requirePasskeyForBuzz: boolean;
  allowSocialLogin?: boolean;
}

export type AlertCategory =
  | 'gateFailures'
  | 'suspiciousReports'
  | 'residentRequests'
  | 'residentChanges'
  | 'repeatedDenied'
  | 'adminAudit';

export interface AlertChannelPref {
  email: boolean;
  push: boolean;
}

export type AlertPrefs = Record<AlertCategory, AlertChannelPref>;

export interface AlertExtraRecipient {
  email: string;
  label?: string;
  categories: AlertCategory[];
}

export interface RepeatedDeniedRule {
  enabled: boolean;
  threshold: number;
  windowMinutes: number;
}

export interface GateAlertSettings {
  extraRecipients: AlertExtraRecipient[];
  repeatedDenied: RepeatedDeniedRule;
}

export interface OutboxEmailInfo {
  id: number;
  to: string;
  subject: string;
  kind: string;
  category?: string | null;
  status: string;
  attempts: number;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface GatePrefs {
  relayLabels?: Partial<Record<string, string>>;
  deviceAssociation?: DeviceRange[];
  gateConfig?: Partial<GateConfig>;
  features?: Partial<GateFeatures>;
  tracker?: Partial<GateTracker>;
  adminPhone?: string;
  requireStrongAdmin?: boolean;
  residentPortal?: Partial<ResidentPortalPrefs>;
  alerts?: GateAlertSettings;
  notes?: DormantNote[];
}

export interface ResidentRow {
  directoryCode: string;
  name: string;
  type: 'Resident' | 'Vendor' | 'Device';
  hidden: boolean;
  areaCode: string;
  areaCodeIndex: number | null;
  phone: string;
  entryCode: string;
  securityLevel: number | '';
  elevatorRef: number | '';
  floor: number | '';
  cards: string[];
  entryOffset: number | null;
  recordOffset: number | null;
  slotIndex?: number;
  dirCodeByte?: number;
  deviceOnly?: boolean;
  devType?: 'card' | 'transmitter' | 'access_code' | 'other' | '';
  deviceNumber?: string;
  timeZones?: number[];
  relayMode?: 'momentary' | 'hold';
  note?: string;
  email?: string;
  portalEnabled?: boolean;
  portalInvited?: boolean;
  portalUsername?: string;
}

export interface TransactionRow {
  ts: number;
  minute: string;
  date: string;
  time: string;
  eventType: string;
  number: string | null;
  lookup: 'directory' | 'entryCode' | 'card' | null;
  name: string;
  access: string;
  relay: string;
  relays?: number[];
  apb: string;
  directoryCode: string;
  camera: boolean;
  raw: string;
  source?: 'gate' | 'portal';
  txKey?: string;
  reported?: boolean;
  snapshotFiles?: string[];
  emailSent?: boolean;
}

export interface DataReply {
  transactions: { updated: string; rows: TransactionRow[]; next?: number | null } | null;
  apbEnabled?: boolean;
}

export interface ConflictView {
  kind: 'resident' | 'card' | 'setting';
  key: string;
  label: string;
  gate: string;
  mine: string;
}

export interface ResidentsReply {
  rows: ResidentRow[];
  unassignedCards: string[];
  updated?: string;
  areaCodes: { index: number; code: string | null; uses: number }[];
  emptyCodes: string[];
  dirDigits: number;
  cache: {
    exists: boolean;
    edited: boolean;
    /** DK Cloud: the last send did not verify, so the next one reconciles the portal even with nothing edited. */
    portalReconcilePending?: boolean;
    /** DK Cloud: saved Tracker preferences differ from what the portal was last verified to hold. */
    nonBinaryPending?: boolean;
    conflicts: ConflictView[];
  };
  pulled: string;
  saved: string;
  duplicates: {
    kind: 'directoryCode' | 'entryCode' | 'card' | 'device';
    value: string;
    devType?: 'card' | 'transmitter' | 'access_code' | 'other';
    holders: string[];
    text: string;
  }[];
  grantAccessDigit?: string;
}

export interface GateSettingRow {
  key: string;
  group: string;
  name: string;
  offset: number;
  size: number;
  value: string;
  gate: string;
  editable: boolean;
  secret: boolean;
  note: string | null;
  maxLength: number | null;
  requires?: keyof GateCapabilities;
  kind: GateSettingKind;
  min?: number;
  max?: number;
  options?: GateSettingOption[];
  minFwRev?: number;
  maxFwRev?: number;
  help?: string;
  dormant?: SettingDormancy;
}

export interface SettingsReply {
  pulled: string;
  saved: string;
  cache: { conflicts: ConflictView[]; files: { name: string; changedBlocks?: number[] }[] };
  fields: GateSettingRow[];
  /** Relays (0-18) the gate can open at this revision; Tracker command relays and missing relays are left out. */
  openableRelays: number[];
  boardInfo?: BoardInfo | null;
  notes?: DormantNote[];
}

export interface SendPreview {
  changedBlocks: Record<string, number[]>;
  residentCounts: number[];
  changes?: SendChange[];
  /** Reasons the server would refuse this send; empty when nothing blocks it. */
  sendBlockers: SendBlocker[];
  /** Identifies exactly these pending changes; sent back so only what was shown can be sent. */
  diffHash: string;
  bridgeUnsafeSection?: 'header' | 'names' | 'phone' | 'cards' | null;
  portalReconcilePending?: boolean;
  nonBinaryPending?: boolean;
  /** DK Cloud: the last send ended without a clear result, so sending reads the gate first. */
  checkGateFirst?: boolean;
  /** ISO timestamp when the active DK Cloud account fence expires, if still running. */
  accountFenceUntil?: string;
  /** DK Cloud: the next send is a full transfer, which also sets the board clock. */
  clockWarning?: boolean;
  /** Stored values currently inactive/dormant on the board or prefs (never part of `diffHash`). */
  notes?: DormantNote[];
}

/** One retained DK Cloud portal snapshot, taken before a send changed the portal. */
export type CloudSnapshotSummary = components['schemas']['CloudSnapshotSummary'];

/** Reply of restoring a portal snapshot into the working copy. */
export type CloudSnapshotRestoreReply =
  operations['postGatesByPhoneCloudSnapshotsByIdRestore']['responses'][200]['content']['application/json'];

/** One DK Cloud entry system the supplied login can see. */
export type DkCloudDiscoverSystem = components['schemas']['DkCloudDiscoverSystem'];

export interface GateBranding {
  siteName: string;
  logoUrl: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
  logoMode: LogoMode;
  slug: string | null;
}

export interface AuthLookupReply {
  branding: GateBranding | null;
  providers?: SsoProviderSummary[];
  ssoRequired?: boolean;
}

export interface GateLogoReply {
  ok: true;
  logoUrl: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
  logoMode: LogoMode;
  logoSlug: string | null;
}

export interface GateInfo extends ProtocolGateInfo {
  serialBaud?: number;
}

export interface ProfileCheck {
  state: 'ok' | 'mismatch' | 'unknown';
  chip: number | null;
}
export interface RelayHold {
  phone: string;
  relay: number;
  releaseAt: string | null;
  setBy: string;
  createdAt: string;
  attempts: number;
  lastError: string | null;
}
/** ESP32-P4 Serial Bridge hardware board variant (`DC-27`). */
export type BridgeBoardVariant = 'p4-eth' | 'p4-wifi6' | 'p4-nano';
/** Device P-256 identity key source (`DC-27`). */
export type BridgeKeySource = 'ecdsa_efuse' | 'nvs_sw';
/** Active network uplink reported by the bridge. */
export type BridgeLinkType = 'ethernet' | 'wifi';
/** Derived server-side registration state (`DB-3`). */
export type BridgeDeviceState = 'unassigned' | 'assigned' | 'revoked';
/** LoRa USB stick state reported by the bridge (`DC-13`). */
export type BridgeRadioState = 'ok' | 'busy' | 'unknown' | 'updating' | 'replug_needed';
/** Progress and status of a bridge-hosted USB LoRa stick firmware update (`RF-15`). */
export interface StickUpdateState {
  state: string;
  image: string | null;
  stickPresent: boolean;
  blocksDone: number;
  blocks: number;
  result?: string;
  block?: number;
  finalLine?: string;
  statusSeen?: number[];
  inUpdateMode?: boolean;
}
/** ESP32-P4 Serial Bridge status and hardware identity (`AC-16`, `AC-39`, `DC-27`). */
export interface BridgeDeviceInfo {
  id: string;
  displayId: string;
  name: string;
  state: BridgeDeviceState;
  active?: boolean;
  gatePhone?: string | null;
  online: boolean;
  serialReady: boolean | null;
  boardVariant: BridgeBoardVariant | null;
  chipRev: string | null;
  keySource: BridgeKeySource | null;
  connectedSince: string | null;
  lastSeenAt: string | null;
  firmware: string | null;
  link: BridgeLinkType | null;
  wifiRssi: number | null;
  uptimeS: number | null;
  serialBaud: number | null;
  counters: { rxBytes: number; txBytes: number; dropped: number } | null;
  registeredBy: string;
  registeredAt: string;
  revokedAt: string | null;
  radio: BridgeRadioState | null;
  features: string[] | null;
  adminInFlight: string | null;
  stickUpdate: StickUpdateState | null;
}

/** Remote administration status payload returned by `GET /api/gates/:phone/bridges/:id/status` (`RC-6`, `RC-26`). */
export interface BridgeAdminStatus {
  firmware: string;
  idf: string;
  boardVariant: BridgeBoardVariant;
  chipRev: string;
  keySource: BridgeKeySource;
  features: string[];
  flashEncryptionEnabled: boolean;
  nvsEncrypted: boolean;
  bleActive?: boolean;
  uptimeS: number;
  resetReason: string;
  crash: { task: string; pc: string } | null;
  heap: {
    internalFree: number;
    internalMinFree: number;
    psramFree: number;
  };
  stacks: Record<string, number>;
  network: {
    link: BridgeLinkType;
    ethLinkUp: boolean;
    ipv4Mode: 'dhcp' | 'static' | (string & {});
    ipv4: string;
    gateway: string;
    dns: string;
    wifiSsid?: string | null;
    wifiRssi?: number | null;
  };
  server: {
    host: string;
    state: string;
  };
  serial: {
    ready: boolean;
    baud: number;
    usbVid?: string | null;
    usbPid?: string | null;
    rxBytes: number;
    txBytes: number;
    dropped: number;
  };
  radio: {
    state: BridgeRadioState;
    profileVerified: boolean;
    lastResult: string;
  };
  config: {
    configured: boolean;
    linked: boolean;
    lastChange: 'none' | 'committed' | 'reverted';
  };
  clock: {
    floorSet: boolean;
    lastServerTimeAt: string | number | null;
  };
}

/** Network and server configuration returned by `GET /api/gates/:phone/bridges/:id/config` (`AC-20`). */
export interface BridgeAdminConfig {
  hostname: string;
  netMode: 'dhcp' | 'static';
  ip: string;
  mask: string;
  gw: string;
  dns: string;
  serverHost: string;
  configured?: boolean;
  wifiSsid?: string;
  wifiPassSet?: boolean;
  mdnsEnabled?: boolean;
  mdnsHostname?: string;
  dnsPrimary?: string;
  dnsBackup?: string;
  ethPhyMode?: number;
  watchdogEnabled?: boolean;
  watchdogTimeoutS?: number;
  ntpEnabled?: boolean;
  ntpServer?: string;
  timezone?: string;
  syslogEnabled?: boolean;
  syslogHost?: string;
  syslogPort?: number;
}

/** Partial configuration payload accepted by `PUT /api/gates/:phone/bridges/:id/config` (`AC-21`). */
export interface BridgeAdminConfigUpdate {
  hostname?: string;
  netMode?: 'dhcp' | 'static';
  ipv4Mode?: 'dhcp' | 'static';
  ip?: string;
  mask?: string;
  gw?: string;
  dns?: string;
  serverHost?: string;
  wifiSsid?: string;
  wifiPass?: string;
  mdnsEnabled?: boolean;
  mdnsHostname?: string;
  dnsPrimary?: string;
  dnsBackup?: string;
  ethPhyMode?: number;
  watchdogEnabled?: boolean;
  watchdogTimeoutS?: number;
  ntpEnabled?: boolean;
  ntpServer?: string;
  timezone?: string;
  syslogEnabled?: boolean;
  syslogHost?: string;
  syslogPort?: number;
}

/** Bridge hardware clock (RTC) status returned by `GET/PUT .../admin/rtc`. */
export interface BridgeRtcInfo {
  epoch: number;
  iso: string;
  sntpSynced: boolean;
  timezone: string;
}

/** Runtime ESP_LOG verbosity level for `POST .../admin/loglevel`. */
export type BridgeLogLevel = 'none' | 'error' | 'warn' | 'info' | 'debug' | 'verbose';

/** Stored crash core dump summary returned by `GET .../admin/coredump?format=json`. */
export type BridgeCoredumpSummary = components['schemas']['BridgeCoredumpSummary'];

/** Auto-revert config trial status returned by `GET /api/gates/:phone/bridges/:id/config/trial`. */
export interface BridgeConfigTrialStatus {
  status: 'none' | 'pending' | 'committed' | 'reverted' | 'timed_out' | (string & {});
  trialId?: string;
  trialSeconds?: number;
  remainingS?: number;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

/** Paged log ring slice returned by `GET /api/gates/:phone/bridges/:id/logs` (`AC-29`). */
export interface BridgeLogsPage {
  lines: string[];
  next: number;
  lost: boolean;
}

/** Configurable LoRa radio parameters (`RC-9`, `AC-25`). */
export interface BridgeRadioSettings {
  sf?: number;
  bw?: number;
  cr?: number;
  pwr?: number;
  netId?: number;
  txCh?: number;
  rxCh?: number;
  addr?: number;
  lbt?: number;
  key?: number;
}

/** Radio configuration state returned by `GET /api/gates/:phone/bridges/:id/radio` (`AC-23`). */
export interface BridgeRadioInfo {
  readSupported: boolean;
  radio: BridgeRadioState | null;
  cached: BridgeRadioSettings | null;
  cachedAt: string | null;
  cachedSource: 'read' | 'set' | null;
  live: BridgeRadioSettings | null;
}

/** Single AT command execution result (`AC-26`). */
export interface BridgeAtCommandResult {
  command: string;
  reply: string;
  ok: boolean;
}

/** Response from `PUT .../radio`, `POST .../radio/at`, or `POST .../radio/recover`. */
export interface BridgeAtResult {
  ok: boolean;
  radio: BridgeRadioState | null;
  exitConfirmed: boolean;
  results: BridgeAtCommandResult[];
}

/** E220 LoRa Radio configuration read from DSD TECH SH-L1A (`GET .../admin/e220`). */
export interface BridgeE220Config {
  address: number;
  baudIdx: number;
  parityIdx: number;
  airRateIdx: number;
  packetSizeIdx: number;
  channelRssi: boolean;
  powerIdx: number;
  channel: number;
  rssiByte: boolean;
  fixedMode: boolean;
  lbt: boolean;
  worTx: boolean;
  worCycleIdx: number;
  keySet: boolean;
  verMajor: number;
  verMinor: number;
  bandCode: number;
  capDbm: number;
  fwCode: number;
  devType: number;
  freqKhz: number;
}

/** Writable E220 LoRa Radio configuration (`PUT .../admin/e220`). */
export interface BridgeE220WriteRequest {
  address: number;
  baudIdx: number;
  parityIdx: number;
  airRateIdx: number;
  packetSizeIdx: number;
  channelRssi: boolean;
  powerIdx: number;
  channel: number;
  rssiByte: boolean;
  fixedMode: boolean;
  lbt: boolean;
  worTx: boolean;
  worCycleIdx: number;
  key?: number;
}

/** One-time Security 2 local sign-in grant returned by `POST .../local-auth-grant` (`AC-31`). */
export interface BridgeLocalAuthGrant {
  grantId: string;
  username: string;
  password: string;
  ttlS: number;
  expiresAt: string;
}

/** Offline break-glass credential returned by `POST .../local-user/reveal` (`AC-32`). */
export interface BridgeLocalUserReveal {
  username: string;
  password: string;
  generation: number;
  revealedAt: string;
}

/** Audit log entry returned by `GET .../audit` (`AC-38`, `DB-7`). */
export interface BridgeAuditEvent {
  id: number;
  action: string;
  actor: string | null;
  detail: string | Record<string, unknown> | null;
  createdAt: string;
}

export interface BridgeAuditPage {
  entries: BridgeAuditEvent[];
  nextBefore: number | null;
}

/** Firmware OTA release metadata (`AC-35`, `DB-9`, `DB-10`, `R-1=B`). */
export interface BridgeOtaRelease {
  id: string;
  version: string;
  boardVariant: BridgeBoardVariant;
  sha256: string;
  sizeBytes: number;
  notes?: string | null;
  pqSig?: { alg: string; keyId: string; sigB64: string } | null;
  uploadedBy?: string | null;
  createdAt: string;
  gatePhone: string | null;
  source: 'github' | 'custom';
}

/** Pending or resolved gate share invitation (`R-1=B`). */
export type GateShareInvite = components['schemas']['GateShareInvite'];

/** Response returned by `POST /api/gates/:phone/share` (`200` direct update or `202` pending invite). */
export interface ShareGateReply {
  users: GateUser[];
  invited: boolean;
  shareInvite?: GateShareInvite;
}

/** Current user profile returned by `GET /api/me` (`R-1=B`, `R-7=B`). */
export type MeProfile = operations['getMe']['responses'][200]['content']['application/json'];

export interface BridgeOtaUploadInput {
  version: string;
  boardVariant: BridgeBoardVariant;
  binaryBase64: string;
  sha256?: string;
  notes?: string;
}

export interface GithubBridgeOtaVariant {
  boardVariant: BridgeBoardVariant;
  version: string;
  filename: string;
  size: number;
  sha256: string;
  alreadyImported: boolean;
  releaseId: string | null;
}

export interface GithubBridgeOtaLatest {
  repo: string;
  tag: string;
  version: string;
  publishedAt: string | null;
  releaseUrl: string;
  notes: string | null;
  variants: GithubBridgeOtaVariant[];
}

export interface GithubBridgeOtaImportResult {
  repo: string;
  tag: string;
  version: string;
  imported: BridgeOtaRelease[];
  skipped: BridgeOtaRelease[];
}

export type BridgeOtaStatusState =
  | 'idle'
  | 'starting'
  | 'downloading'
  | 'verifying'
  | 'rebooting'
  | 'succeeded'
  | 'failed'
  | 'aborted';

/** Live bridge OTA status returned by `GET .../ota/status` (`AC-37`, `DC-25`). */
export interface BridgeOtaStatus {
  deviceId: string;
  state: BridgeOtaStatusState;
  releaseId: string | null;
  version: string | null;
  boardVariant: BridgeBoardVariant | null;
  bytes: number;
  total: number;
  percent: number;
  error: string | null;
  restarting: boolean;
  updatedAt: string;
}

/** Console sign-in device-code approval details (`AC-33`, `DB-8`). */
export interface BridgeConsoleAuthInfo {
  code: string;
  deviceId: string;
  deviceName: string | null;
  boardVariant: BridgeBoardVariant | null;
  linked: boolean;
  gatePhone: string | null;
  status: 'pending' | 'approved' | 'denied' | 'expired' | (string & {});
  expiresAt: string;
}

export interface BridgeConsoleAuthApproveResult {
  status: 'approved' | 'denied';
  claimed?: boolean;
  gatesSent: number;
}
/** The direct links this server allows (staff sessions). */
export interface TransportsInfo {
  networkEnabled: boolean;
  allowedPorts: number[];
  serialEnabled: boolean;
  bridgeEnabled?: boolean;
  bridgeHost?: string | null;
  radioUpdateEnabled?: boolean;
  /** Whether this server has a DK Cloud Web sidecar configured. */
  cloudWebEnabled: boolean;
}

export interface GateUser {
  username: string;
  email: string;
  pendingEmail: string;
  phone: string;
  invited: boolean;
  role: GateRole;
  grantedBy: string;
  grantedAt: string;
  lastSignIn: string | null;
  ssoProviders?: string[];
  ssoProviderId?: string | null;
  ssoMode?: SsoMode;
  passkeyCount?: number;
  biometricKeyCount?: number;
  portalUnits?: string[];
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  role: GateRole;
  scopes: ApiKeyScope[] | null;
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

export interface GateLogin {
  dksUser: string;
  dksPasswordSet: boolean;
  systemFamily: SystemFamily;
  boardInfo?: BoardInfo | null;
  boardModel?: BoardModel | null;
  boardRevision?: BoardRevision | null;
  memPlus?: MemPlus | null;
  profileCheck?: ProfileCheck;
  relayHolds: RelayHold[];
  firmwareRange?: [number, number] | null;
  connType?: ConnType;
  capabilities: GateCapabilities;
  dksPhone?: string;
  dkCloudEnabled: boolean;
  /** Bound DK Cloud entry system; null while DK Cloud is off. */
  dkCloudEntrySystemId: string | null;
  netHost?: string;
  netPort?: number;
  serialDevice?: string;
  serialBaud?: number;
  bridge?: BridgeDeviceInfo;
}

export interface AppDownloadLinks {
  androidPlayUrl: string;
  androidDownloadUrl: string;
  windowsStoreUrl: string;
  windowsDownloadUrl: string;
}

export type SessionReply =
  | {
      loggedIn: false;
      setup?: boolean;
      emailEnabled: boolean;
      sso: SsoProviderInfo[];
      social?: PublicSocialProviderInfo[];
      apps?: AppDownloadLinks;
      branding?: GateBranding | null;
    }
  | {
      loggedIn: true;
      user: string;
      email: string;
      pendingEmail: string;
      phone: string;
      dark: boolean;
      notifyAccess: boolean;
      notifyAlerts: boolean;
      alertPrefs?: AlertPrefs;
      emailEnabled: boolean;
      mustChangePassword: boolean;
      sso: SsoProviderInfo[];
      social?: PublicSocialProviderInfo[];
      authClass?: SessionAuthClass;
      accountSecurityLocked?: boolean;
      hasHiddenStaffGates?: boolean;
      apps?: AppDownloadLinks;
      branding?: GateBranding | null;
      hasPassword: boolean;
      passwordAllowed: boolean;
      hasPasskey: boolean;
      stepUpMinutes: number;
      strongUntil: string | null;
      isResidentOnly?: boolean;
      hasPortalUnit?: boolean;
      hubOrigin?: string | null;
      verifiedGateCount?: number;
      transports?: TransportsInfo;
      gate: GateInfo | null;
      defaults: GateConfig;
      boardModels?: { model: BoardModel; systemFamily: SystemFamily }[];
      boardRevisions?: BoardRevision[];
      isServerAdmin?: boolean;
      pendingShareInviteCount?: number;
      holidayList: { name: string; month: number; day: number }[];
    };

export interface HistoryEvent {
  id: string;
  time: string;
  user: string;
  action: string;
  summary: string;
  result?: string;
  error?: string;
  details?: {
    key: string;
    label: string;
    change: string;
    fields: { field: string; from: string; to: string }[];
  }[];
  notes?: DormantNote[];
  revertOf?: string;
  revertible: boolean;
  revertedBy: { id: string; user: string; time: string } | null;
}

export interface HistoryReply {
  events: HistoryEvent[];
  users: GateUser[];
}

export interface EntryChange {
  id: string;
  time: string;
  user: string;
  action: string;
  summary: string;
  change: string;
  fields: { field: string; from: string; to: string }[];
  revertedBy: { id: string; user: string; time: string } | null;
}

export type ScheduleAction = 'send' | 'residents' | 'transactions' | 'snapshots';

export interface ScheduleInput {
  days: number[];
  time: string;
  actions: ScheduleAction[];
  enabled: boolean;
}

export interface Schedule extends ScheduleInput {
  id: string;
  phoneNumber: string;
  user: string;
  createdAt: string;
  lastDue: string | null;
  lastRun: string | null;
  lastResult: string | null;
  lastError: string | null;
  nextRun: string | null;
  queued?: boolean;
}

export interface SchedulesReply {
  schedules: Schedule[];
}

export interface CameraChannel {
  channel: number;
  name: string;
  relays?: number[];
}

export interface CameraSettings {
  enabled: boolean;
  serial: string;
  username: string;
  channels: CameraChannel[];
  clockOffset: number;
  mode: 'snapshots' | 'video';
  frames: number;
  framesAfter: number;
  clipTries: number;
  events: 'access' | 'all';
  backfillHours: number;
  keepDays?: number;
  savedBy: string;
  savedAt: string;
}

export interface SnapshotMinute {
  status: string;
  files: string[];
  error: string | null;
  attempts: number;
  videoAttempts: number;
  at: string;
  shifts: Record<string, number>;
  short: Record<string, number>;
}

export interface SnapshotRun {
  state: 'running' | 'done' | 'stopped' | 'failed';
  startedAt: string;
  finishedAt?: string;
  log: string[];
  minute?: string;
  again?: boolean;
  stopping?: boolean;
  error?: string;
  progress?: {
    minutes: number;
    minutesDone: number;
    frames: number;
    framesDone: number;
    current: string | null;
    byMinute: Record<string, { frames: number; done: number }>;
  };
  result?: {
    minutes: number;
    done: number;
    partial: number;
    failed: number;
    stopped: boolean;
    error?: string;
  } | null;
}

export interface SnapshotsReply {
  snapshots: Record<string, SnapshotMinute>;
  run: SnapshotRun | null;
}

// code '2' indicates an expansion relay comm error (state 'Unknown') on 1812 boards.
export interface Relay {
  relay: number;
  code: '0' | '1' | '2' | (string & {});
  state: string;
  name: string;
}
export type RelayStatus = Relay;

export interface RelayTimer {
  phone: string;
  relay: number;
  releaseAt: string;
  setBy: string;
  createdAt: string;
  attempts: number;
  lastError: string | null;
}

export interface PullArchiveEntry {
  id: number;
  pulledAt: string;
  actor: string;
  residentsCount: number;
  cardsCount: number;
}

export interface DormantEntry {
  directoryCode: string;
  name: string;
  type: string;
  entryCode: string;
  cards: string[];
  lastSeen: string | null;
  totalEvents: number;
}

export interface DormantCardEntry {
  cardNumber: string;
  directoryCode: string;
  name: string;
  type: string;
  lastSeen: string | null;
  totalEvents?: number;
}

export interface DormantCodeEntry {
  entryCode: string;
  directoryCode: string;
  name: string;
  type: string;
  lastSeen: string | null;
  totalEvents?: number;
}

export interface UnknownCardActivity {
  cardNumber: string;
  uses: number;
  admits: number;
  denies: number;
  lastSeen: string;
  lastMinute: string;
  hasSnapshot: boolean;
}

export interface EntryCodeUsage {
  entryCode: string;
  directoryCode: string;
  name: string;
  type: string;
  uses: number;
  distinctDays: number;
  offHoursUses: number;
  lastSeen: string;
  flagged: boolean;
}

export interface AccessAuditReply {
  days: number;
  dormant: DormantEntry[];
  dormantCards?: DormantCardEntry[];
  dormantCodes?: DormantCodeEntry[];
  unknownCards: UnknownCardActivity[];
  entryCodes: EntryCodeUsage[];
  traffic: {
    totalEvents: number;
    admits: number;
    denies: number;
    holds: number;
    openCycles: number;
    byHour: number[];
    byDay: { date: string; admits: number; denies: number }[];
  };
}

export type WebhookEvent =
  'pull.completed' | 'send.completed' | 'send.failed' | 'relay.changed' | 'suspicious.reported';

export interface WebhookInfo {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  createdBy: string;
  createdAt: string;
}

export interface PortalMeReply {
  gate: {
    phoneNumber: string;
    siteName: string;
    adminPhone: string;
    grantAccessDigit: string;
    logoUrl?: string | null;
    logoDarkUrl?: string | null;
    bannerUrl?: string | null;
    bannerDarkUrl?: string | null;
    logoMode?: LogoMode;
    systemFamily: SystemFamily;
    boardInfo?: BoardInfo | null;
    connType?: ConnType;
    capabilities: GateCapabilities;
  };
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
  logoMode?: LogoMode;
  units: { directoryCode: string; name: string }[];
  unit: {
    directoryCode: string;
    name: string;
    phone: string;
    entryCode: string;
    hidden: boolean;
    cards: { number: string; device: string }[];
    email: string;
  };
  portal: ResidentPortalPrefs & { buzzRelayLabels: { relay: number; name: string }[] };
  reroll: {
    usedToday: number;
    maxPerDay: number;
    remainingToday: number;
    pendingSend: boolean;
    nextScheduledSend: string | null;
  };
}

export interface PortalActivityReply {
  rows: TransactionRow[];
  showSnapshots: boolean;
}

export interface WebhookDelivery {
  id: number;
  webhookId: string;
  event: string;
  status: 'queued' | 'sent' | 'failed';
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
}
