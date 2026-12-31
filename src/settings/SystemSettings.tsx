import {
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { PrefsReloadContext } from '../gate-data.ts';
import { createEditModel, reduceEditModel, shownValues } from '../lib/form-edits.ts';
import { Button, Divider, Switch } from 'material/react';
import type {
  BoardInfo,
  BoardModel,
  BoardRevision,
  CameraSettings,
  GateConfig as Config,
  GateDomainReply,
  GateInfo,
  GatePrefs,
  GateSsoListReply,
  Job,
  GateSsoProvider,
  ResidentsReply,
  SystemFamily,
  TransportsInfo,
} from '../types.ts';
import { errorText, gateUrl, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { DroppedEditsNotice } from './settings-primitives.tsx';
import { usePhone } from '../phone.ts';
import {
  isSeries1812,
  liveRelaysSupported,
  serverInitiated,
  SYSTEM_FAMILY_BADGES,
  SYSTEM_FAMILY_LABELS,
} from '../lib/shared.ts';
import {
  Accordion,
  Alert,
  DisabledFieldset,
  Inline,
  Link,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { BrandingCard } from './BrandingCard.tsx';
import { BridgeDevicesCard } from './BridgeDevicesCard.tsx';
import { CameraForm } from './CameraForm.tsx';
import { GateConfig } from './GateConfig.tsx';
import { GateAlertsCard } from './GateAlertsCard.tsx';
import { GateCustomDomainCard } from './GateCustomDomainCard.tsx';
import { GateEmailCard } from './GateEmailCard.tsx';
import { GateSsoCard } from './GateSsoCard.tsx';
import { DeviceAssociation } from './ServerPrefs.tsx';
import { firmwareBanners1812 } from './setting-value-1812.ts';
import { useGateSettings } from './useGateSettings.ts';
import { AddGateUserCard, ApiKeysCard, GateLoginCard, GateUsersCard } from './GateAccess.tsx';
import { CloudSnapshotsCard } from './gate-access/CloudSnapshotsCard.tsx';
import { PortalReviewsSection, ResidentPortalSettingsCard } from './PortalAdminCards.tsx';
import { WebhooksCard } from './Webhooks.tsx';

interface DeleteGateDataProps {
  phone: string;
  gapi: GateApi;
  onDeleted: () => void;
}

/**
 * Deletes everything this app stores about the gate (flat inside Danger zone accordion).
 */
function DeleteGateData({ phone, gapi, onDeleted }: DeleteGateDataProps) {
  const pageDisabled = usePageDisabled();
  const [dialog, confirm] = useConfirm();
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const remove = async () => {
    if (
      !(await confirm({
        title: `Delete everything stored about gate ${phone}?`,
        action: 'Delete all gate data',
        color: 'red',
        body:
          "This permanently deletes, for every account on this computer: the gate and everyone's access to it (with its DKS login and master code), " +
          'gate configuration, relay names, Device association, notes, the transaction history, History, scheduled transfers, ' +
          'camera settings, the pulled files, the working copy with any unsent changes, and every camera picture and video. ' +
          "It can't be undone (only from a backup). Nothing on the gate itself changes.",
      }))
    )
      return;
    setError('');
    setInfo('Deleting…');
    try {
      const reply = await gapi<{ filesError?: string }>('POST', '/delete-data', { confirm: true });
      if (reply.filesError) {
        setInfo('');
        setError(`Database data deleted, but some files could not be deleted: ${reply.filesError}`);
        return;
      }
      onDeleted();
    } catch (err) {
      setInfo('');
      setError(`Not deleted: ${errorText(err)}`);
    }
  };
  return (
    <Stack gap={16}>
      {dialog}
      <Typography
        variant="titleSmall"
        as="h3"
        tone="error"
        style={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}
      >
        Delete all gate data
        <HelpTip of="deleteGateData" />
      </Typography>
      <Typography variant="bodyMedium" tone="muted">
        Removes everything this app has stored about this gate, for <strong>every account</strong>{' '}
        on this computer, and takes it off every gate list. Use it when the gate is no longer
        managed here. Nothing on the gate changes; to manage it again, add it and pull.
      </Typography>
      <Inline gap={16} align="center" wrap>
        <Button
          variant="filled"
          className="dk-tone-error"
          disabled={pageDisabled}
          onClick={() => {
            void remove();
          }}
        >
          Delete all gate data
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}

// Read-only hardware family and board/firmware summary.
function SystemFamilyCard({
  systemFamily,
  boardInfo,
}: {
  systemFamily: SystemFamily;
  boardInfo?: BoardInfo | null;
}) {
  const notices = firmwareBanners1812(boardInfo);
  const boardSummary = boardInfo
    ? `Board ${boardInfo.boardId}${boardInfo.compatSuffix ? ` (${boardInfo.compatSuffix})` : ''} · Firmware rev ${boardInfo.fwRev}`
    : systemFamily === 'series1812'
      ? 'Board and firmware revision appear after the first direct pull.'
      : null;
  return (
    <Surface level={1} radius="lg" pad={20}>
      <Stack gap={12}>
        <Inline gap={8} align="center" wrap>
          <Typography variant="titleMedium" as="h2" style={{ fontWeight: 600 }}>
            System hardware
          </Typography>
          <StatusChip size="sm" tone="primary" label={SYSTEM_FAMILY_BADGES[systemFamily]} />
        </Inline>
        <Typography variant="bodyMedium" tone="muted">
          DoorKing {SYSTEM_FAMILY_LABELS[systemFamily]} (read-only after creation).
        </Typography>
        {boardSummary && <Typography variant="bodyMedium">{boardSummary}</Typography>}
        {notices.map((notice) => (
          <Alert key={notice.message} severity={notice.severity}>
            {notice.message}
          </Alert>
        ))}
      </Stack>
    </Surface>
  );
}

interface WorkingCopyFilesProps {
  phone: string;
  available: boolean;
  systemFamily?: SystemFamily;
}

/**
 * Downloads of the working copy's board files (flat inside Gate configuration accordion).
 */
function WorkingCopyFiles({ phone, available, systemFamily }: WorkingCopyFilesProps) {
  const files = isSeries1812(systemFamily)
    ? ['data1812.bin', 'data1812.map']
    : ['names.bin', 'names.map', 'phone.bin', 'cards.bin'];
  return (
    <Stack gap={12}>
      <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
        Working copy files
      </Typography>
      <Typography variant="bodyMedium" tone="muted">
        {available
          ? "Download the working copy's files, with every change saved to it."
          : 'No working copy yet. Pull residents from the gate.'}
      </Typography>
      {available && (
        <Inline gap={16} wrap>
          {files.map((file) => (
            <Link key={file} href={gateUrl(phone, `/files/${file}`)} download={file}>
              {file}
            </Link>
          ))}
        </Inline>
      )}
    </Stack>
  );
}

interface StrongAdminPolicyCardProps {
  prefs: GatePrefs;
  gapi: GateApi;
  onSaved: () => Promise<void>;
}

function StrongAdminPolicyCard({ prefs, onSaved }: StrongAdminPolicyCardProps) {
  const pageDisabled = usePageDisabled();
  const [busy, setBusy] = useState(false);
  const prefsReload = useContext(PrefsReloadContext);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const savedEnabled = Boolean(prefs.requireStrongAdmin);
  const [model, dispatch] = useReducer(
    reduceEditModel<{ requireStrongAdmin: boolean }>,
    undefined,
    () =>
      createEditModel<{ requireStrongAdmin: boolean }>(
        { requireStrongAdmin: savedEnabled },
        prefsReload.revision,
      ),
  );
  useEffect(() => {
    if (prefsReload.failed) {
      dispatch({ type: 'reloadFailed', error: prefsReload.error });
    } else {
      dispatch({
        type: 'reloaded',
        values: { requireStrongAdmin: savedEnabled },
        revision: prefsReload.revision,
      });
    }
  }, [savedEnabled, prefsReload.failed, prefsReload.error, prefsReload.revision]);
  const enabled = shownValues(model).requireStrongAdmin ?? savedEnabled;
  const toggle = async (next: boolean) => {
    if (busy || model.revision === null) return;
    const basedOn = model.revision;
    setBusy(true);
    setInfo('');
    setError('');
    dispatch({ type: 'edit', key: 'requireStrongAdmin', value: next });
    dispatch({ type: 'submit', keys: ['requireStrongAdmin'] });
    try {
      const reply = await prefsReload.savePrefs({ requireStrongAdmin: next }, basedOn);
      dispatch({
        type: 'saveOk',
        submitted: { requireStrongAdmin: next },
        answer: { requireStrongAdmin: Boolean(reply.requireStrongAdmin ?? next) },
        revision: reply.revision ?? basedOn,
      });
      await onSaved();
      setInfo(
        next
          ? 'Strong confirmation is now required for all admin actions on this gate.'
          : 'Standard step-up rules restored.',
      );
    } catch (err) {
      dispatch({ type: 'saveFailed' });
      dispatch({ type: 'discard', keys: ['requireStrongAdmin'] });
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap={12}>
      <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
        Admin security
      </Typography>
      <Inline gap={16} align="center" justify="space-between" wrap>
        <Stack gap={4} style={{ flex: '1 1 20rem' }}>
          <Typography variant="bodyMedium" style={{ fontWeight: 500 }}>
            Require strong sign-in for all admin actions
          </Typography>
          <Typography variant="bodyMedium" tone="muted">
            When enabled, every admin change on this gate requires a recent passkey confirmation or
            MFA single sign-in (within the server&apos;s step-up window). API keys are unaffected.
          </Typography>
        </Stack>
        <Switch
          checked={enabled}
          disabled={busy || pageDisabled}
          aria-label="Require strong sign-in for all admin actions"
          onChange={(event) => {
            void toggle(event.detail.checked);
          }}
        />
      </Inline>
      <DroppedEditsNotice fields={model.droppedByReload} />
      {prefsReload.failed && (
        <Alert severity="error" role="alert">
          <Inline gap={8} align="center" wrap>
            <span>Could not reload preferences ({prefsReload.error}).</span>
            <Button size="s" variant="tonal" onClick={() => void prefsReload.retry()}>
              Retry
            </Button>
          </Inline>
        </Alert>
      )}
      {info && (
        <Typography variant="bodyMedium" tone="muted">
          {info}
        </Typography>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}

function SettingsSection({
  title,
  help,
  defaultExpanded = false,
  children,
}: {
  title: string;
  help?: string;
  defaultExpanded?: boolean;
  children: ReactNode;
}) {
  return (
    <Accordion
      defaultExpanded={defaultExpanded}
      unmountOnExit
      headerAction={help ? <HelpTip of={help} /> : undefined}
      summary={
        <Typography as="span" variant="titleMedium" style={{ fontWeight: 600 }}>
          {title}
        </Typography>
      }
    >
      <Stack gap={16}>{children}</Stack>
    </Accordion>
  );
}

interface SystemSettingsProps {
  gate: GateInfo;
  phone: string;
  gapi: GateApi;
  prefs: GatePrefs;
  defaults: Config;
  list: ResidentsReply | null;
  cameras: CameraSettings | null;
  user: string;
  isServerAdmin?: boolean;
  emailEnabled: boolean;
  socialConfigured?: boolean;
  hubOrigin?: string | null;
  verifiedGateCount?: number;
  onReload: () => Promise<void>;
  onSessionChange: () => void;
  onJobStarted: () => void;
  job?: Job | null;
  jobObs?: number;
  getJobObs?: () => number;
  jobRunning: boolean;
  gateEventGen?: number;
  transports?: TransportsInfo;
  boardModels?: { model: BoardModel; systemFamily: SystemFamily }[];
  boardRevisions?: BoardRevision[];
}

/**
 * System Settings: gate connection and users (admins), gate configuration, working copy
 * files, device association, cameras and deleting the gate's stored data.
 */
export function SystemSettings({
  gate,
  phone,
  gapi,
  prefs,
  defaults,
  list,
  cameras,
  user,
  isServerAdmin,
  emailEnabled,
  socialConfigured,
  hubOrigin,
  verifiedGateCount,
  onReload,
  onSessionChange,
  onJobStarted,
  job,
  jobObs = 0,
  getJobObs,
  jobRunning,
  gateEventGen,
  transports,
  boardModels,
  boardRevisions,
}: SystemSettingsProps) {
  const settings = useGateSettings(gapi);
  const readOnly = useReadOnly();
  const isAdmin = useIsAdmin();
  const isPhone = usePhone();
  const [usersRefresh, setUsersRefresh] = useState(0);
  const [ssoProviders, setSsoProviders] = useState<GateSsoProvider[]>([]);
  const [ssoCallbackBaseUrl, setSsoCallbackBaseUrl] = useState('');
  const [ssoLoading, setSsoLoading] = useState(false);
  const [ssoError, setSsoError] = useState('');
  const ssoReqId = useRef(0);
  const [domainReply, setDomainReply] = useState<GateDomainReply | null>(null);
  const [domainLoading, setDomainLoading] = useState(false);
  const [domainError, setDomainError] = useState('');
  const domainReqId = useRef(0);

  const loadSso = useCallback(async () => {
    if (!isAdmin) return;
    const id = ++ssoReqId.current;
    setSsoLoading(true);
    try {
      const reply = await gapi<GateSsoListReply>('GET', '/sso');
      if (ssoReqId.current !== id) return;
      setSsoProviders(reply.providers ?? []);
      setSsoCallbackBaseUrl(reply.callbackBaseUrl ?? '');
      setSsoError('');
    } catch (err) {
      if (ssoReqId.current === id) setSsoError(errorText(err));
    } finally {
      if (ssoReqId.current === id) setSsoLoading(false);
    }
  }, [gapi, isAdmin]);

  const loadDomain = useCallback(async () => {
    if (!isAdmin) return;
    const id = ++domainReqId.current;
    setDomainLoading(true);
    try {
      const reply = await gapi<GateDomainReply>('GET', '/domain');
      if (domainReqId.current !== id) return;
      setDomainReply(reply);
      setDomainError('');
    } catch (err) {
      if (domainReqId.current === id) setDomainError(errorText(err));
    } finally {
      if (domainReqId.current === id) setDomainLoading(false);
    }
  }, [gapi, isAdmin]);

  useEffect(() => {
    ssoReqId.current++;
    setSsoProviders([]);
    setSsoCallbackBaseUrl('');
    setSsoError('');
    if (isAdmin) void loadSso();
    return () => {
      ssoReqId.current += 1;
    };
  }, [gapi, isAdmin, loadSso]);

  useEffect(() => {
    domainReqId.current++;
    setDomainReply(null);
    setDomainError('');
    if (isAdmin) void loadDomain();
    return () => {
      domainReqId.current += 1;
    };
  }, [gapi, isAdmin, loadDomain]);

  const is1812 = isSeries1812(gate);
  const boardInfo = settings.reply?.boardInfo ?? gate.boardInfo ?? null;
  const reloadAll = async () => {
    await onReload();
    await settings.load();
  };
  const gateConfigProps = {
    prefs,
    defaults,
    list,
    gapi,
    systemFamily: gate.systemFamily,
    gate: {
      memory: settings.field('systemMemory')?.gate,
      chips: settings.field('memoryChips')?.gate,
      systemFamily: gate.systemFamily,
      dkCloudEnabled: gate.dkCloudEnabled,
    },
    onSaved: async () => {
      onSessionChange();
      await reloadAll();
    },
  };
  if (readOnly) {
    return (
      <Stack gap={24}>
        <Typography variant="headlineSmall" as="h1">
          System Settings
        </Typography>
        <SystemFamilyCard systemFamily={gate.systemFamily} boardInfo={boardInfo} />
        <DisabledFieldset disabled>
          <Stack gap={24}>
            <GateConfig {...gateConfigProps} />
            {!isPhone && !is1812 && (
              <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={onReload} />
            )}
          </Stack>
        </DisabledFieldset>
      </Stack>
    );
  }
  if (!isAdmin) {
    return (
      <Stack gap={24}>
        <Typography variant="headlineSmall" as="h1">
          System Settings
        </Typography>
        <SystemFamilyCard systemFamily={gate.systemFamily} boardInfo={boardInfo} />
        <GateConfig {...gateConfigProps} />
        {!isPhone && !is1812 && <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={onReload} />}
      </Stack>
    );
  }
  return (
    <Stack gap={16}>
      <Typography variant="headlineSmall" as="h1" style={{ marginBottom: 4 }}>
        System Settings
      </Typography>
      <SystemFamilyCard systemFamily={gate.systemFamily} boardInfo={boardInfo} />
      <SettingsSection title="Gate connection" help="gateConnection" defaultExpanded>
        <GateLoginCard
          phone={phone}
          relayLabels={prefs.relayLabels}
          gapi={gapi}
          transports={transports}
          boardModels={boardModels}
          boardRevisions={boardRevisions}
          onJobStarted={onJobStarted}
          job={job}
          jobObs={jobObs}
          getJobObs={getJobObs}
          gateEventGen={gateEventGen}
          onChange={onSessionChange}
          onReload={() => {
            void onReload();
          }}
        />
        <CloudSnapshotsCard
          gapi={gapi}
          dkCloudEnabled={gate.dkCloudEnabled === true}
          onRestored={() => {
            void reloadAll();
          }}
        />
      </SettingsSection>
      {transports?.bridgeEnabled && (
        <SettingsSection title="Bridge devices" help="bridgeAdmin">
          <BridgeDevicesCard
            phone={phone}
            gapi={gapi}
            isServerAdmin={isServerAdmin}
            bridgeHost={transports.bridgeHost}
            jobRunning={jobRunning}
            job={job}
            jobObs={jobObs}
            getJobObs={getJobObs}
            onChanged={onSessionChange}
          />
        </SettingsSection>
      )}
      <GateUsersCard
        gapi={gapi}
        me={user}
        emailEnabled={emailEnabled}
        ssoProviders={ssoProviders}
        refreshKey={usersRefresh}
        onReload={onReload}
        onSessionChange={onSessionChange}
      />
      <SettingsSection title="Create or share a gate account">
        <AddGateUserCard
          gapi={gapi}
          emailEnabled={emailEnabled}
          onChanged={() => setUsersRefresh((n) => n + 1)}
        />
      </SettingsSection>
      <SettingsSection title="Security & Resident Portal">
        <StrongAdminPolicyCard prefs={prefs} gapi={gapi} onSaved={onReload} />
        <Divider />
        <ResidentPortalSettingsCard
          prefs={prefs}
          gapi={gapi}
          socialConfigured={socialConfigured}
          liveRelays={liveRelaysSupported(gate)}
          serverInitiated={serverInitiated(gate)}
          connType={gate.connType}
          systemFamily={gate.systemFamily}
          capabilities={gate.capabilities}
          boardRevision={gate.boardRevision}
          openableRelays={gate.openableRelays}
          onSaved={async () => {
            await onReload();
            onSessionChange();
          }}
        />
        <Divider />
        <PortalReviewsSection gapi={gapi} onReload={onReload} />
      </SettingsSection>
      <SettingsSection title="Single Sign-On">
        <GateSsoCard
          gapi={gapi}
          providers={ssoProviders}
          callbackBaseUrl={ssoCallbackBaseUrl}
          loading={ssoLoading}
          loadError={ssoError}
          onReloadSso={loadSso}
          onUsersChanged={() => setUsersRefresh((n) => n + 1)}
        />
      </SettingsSection>
      <SettingsSection title="Branding">
        <BrandingCard
          gate={gate}
          gapi={gapi}
          customDomain={
            domainReply
              ? domainReply.domain?.status === 'verified'
                ? domainReply.domain.domain
                : null
              : (gate.customDomain ?? null)
          }
          hubOrigin={domainReply?.hubOrigin ?? hubOrigin ?? null}
          verifiedGateCount={domainReply?.verifiedGateCount ?? verifiedGateCount}
          onSaved={async () => {
            onSessionChange();
            await onReload();
          }}
        />
      </SettingsSection>
      <SettingsSection title="Custom Domain">
        <GateCustomDomainCard
          gapi={gapi}
          domainReply={domainReply}
          loading={domainLoading}
          loadError={domainError}
          onReloadDomain={loadDomain}
          onDomainUpdated={(next) => {
            setDomainReply(next);
            setDomainError('');
          }}
          onReloadSso={loadSso}
        />
      </SettingsSection>
      <SettingsSection title="Email & Gate Alerts">
        <GateEmailCard
          gapi={gapi}
          gate={gate}
          siteName={gate.siteName}
          onChanged={async () => {
            await onReload();
            onSessionChange();
          }}
        />
        <Divider />
        <GateAlertsCard prefs={prefs} gapi={gapi} emailEnabled={emailEnabled} onSaved={onReload} />
      </SettingsSection>
      <SettingsSection title="Integrations (API keys & Webhooks)">
        <ApiKeysCard phone={phone} gapi={gapi} />
        <Divider />
        <WebhooksCard gapi={gapi} />
      </SettingsSection>
      <SettingsSection title="Gate configuration">
        <GateConfig {...gateConfigProps} flat />
        <Divider />
        <WorkingCopyFiles
          phone={phone}
          available={Boolean(settings.reply)}
          systemFamily={gate.systemFamily}
        />
        {!isPhone && !is1812 && (
          <>
            <Divider />
            <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={onReload} flat />
          </>
        )}
      </SettingsSection>
      <SettingsSection title="Cameras">
        <CameraForm
          settings={cameras}
          prefs={prefs}
          phone={phone}
          gapi={gapi}
          openableRelays={gate.openableRelays}
          onSaved={onReload}
        />
      </SettingsSection>
      <SettingsSection title="Danger zone">
        <DeleteGateData phone={phone} gapi={gapi} onDeleted={onSessionChange} />
      </SettingsSection>
    </Stack>
  );
}
