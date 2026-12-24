import { useId } from 'react';
import { Button, Divider, Tooltip } from 'material/react';
import type { GateCapabilities, GateInfo, Job } from '../types.ts';
import type { DraftActions } from '../api.ts';
import { HelpTip } from '../HelpTip.tsx';
import { roleLabel } from '../format.ts';
import { JOB_TONES, jobLabel } from '../JobDock.tsx';
import type { GateActions, WorkingCopyState } from '../panes/WorkingCopyBar.tsx';
import { LOCAL_SERIAL_UNSUPPORTED_NOTE, serverInitiated } from '../lib/shared.ts';
import { isWebSerialSupported } from '../serial/web-serial-stream.ts';
import type { WebSerialMode } from '../serial/WebSerialModal.tsx';
import { ICON_SVG, Inline, InteractiveRow, Stack, StatusChip, Typography } from '../ui/index.ts';
import { GateSwitcher } from './GateSwitcher.tsx';
import { NAV, pageShown, PINNED_NAV, type NavKey } from './pages.ts';

const WORKING_COPY_COLOR: Record<WorkingCopyState['color'], string> = {
  gray: 'var(--mtrl-sys-color-on-surface-variant)',
  red: 'var(--mtrl-sys-color-error)',
  amber: 'var(--mtrl-sys-color-warning)',
  green: 'var(--mtrl-sys-color-success)',
};

interface SidebarItemsProps {
  gate: GateInfo;
  user: string;
  page: NavKey; // the open page
  elevators: boolean; // the gate's Elevators feature (shows the elevator pages)
  capabilities?: Partial<GateCapabilities> | null;
  job: Job | null;
  progressShown: boolean; // the progress window is open or minimized
  actions: GateActions;
  readOnly: boolean;
  isAdmin: boolean;
  workingCopy: WorkingCopyState;
  draft: DraftActions | null;
  onGo: (page: NavKey) => void;
  onOpenSearch: () => void;
  onSwitchGate: (to: GateInfo) => void;
  onAllGates: () => void;
  onPull: (what: 'residents' | 'transactions') => void;
  onShowProgress: () => void;
  onNotify: (text: string) => void; // the outcome of Send / Reset, shown on the page
  onOpenPortal?: () => void;
  onOpenWebSerial?: (mode: WebSerialMode, allowModeSwitch?: boolean) => void;
  onSignOut: () => void;
}

interface NavButtonProps {
  label: string;
  current: boolean;
  onClick: () => void;
}

/**
 * One page in the menu; the open one is highlighted.
 *
 * @param props - Component props.
 * @param props.label - Display label.
 * @param props.current - Current password or state.
 * @param props.onClick - On click.
 * @returns Rendered React element.
 */
function NavButton({ label, current, onClick }: NavButtonProps) {
  return (
    <InteractiveRow
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      style={{
        borderRadius: 9999,
        padding: '6px 12px',
        minHeight: 34,
        backgroundColor: current ? 'var(--mtrl-sys-color-secondary-container)' : undefined,
        color: current
          ? 'var(--mtrl-sys-color-on-secondary-container)'
          : 'var(--mtrl-sys-color-on-surface)',
      }}
    >
      <Typography variant="bodyMedium" as="span" style={{ fontWeight: current ? 600 : 400 }}>
        {label}
      </Typography>
    </InteractiveRow>
  );
}

interface GateConnectionProps {
  job: Job | null;
  progressShown: boolean;
  actions: GateActions;
  readOnly: boolean;
  isAdmin: boolean;
  draft: DraftActions | null;
  onPull: (what: 'residents' | 'transactions') => void;
  onShowProgress: () => void;
  onNotify: (text: string) => void;
  serverInitiated: boolean;
  writesEnabled?: boolean;
  onOpenWebSerial?: (mode: WebSerialMode, allowModeSwitch?: boolean) => void;
}

/**
 * The desktop sidebar's gate connection: only shows actions that are currently clickable (save/discard unsaved edits,
 * Send to gate / Reset to gate when available, pulls when idle), plus the running or last connection status.
 */
function GateConnection({
  job,
  progressShown,
  actions,
  readOnly,
  isAdmin,
  draft,
  onPull,
  onShowProgress,
  onNotify,
  serverInitiated: isServer,
  writesEnabled = true,
  onOpenWebSerial,
}: GateConnectionProps) {
  const sendTipId = useId();
  const pullResTipId = useId();
  const pullActTipId = useId();
  const running = job?.state === 'running';
  const statusLabel = jobLabel(job);
  const webSerial = isWebSerialSupported();
  const localDisabledReason = !isServer
    ? !isAdmin
      ? 'Ask a gate admin to connect via Local RS-232.'
      : !webSerial
        ? LOCAL_SERIAL_UNSUPPORTED_NOTE
        : ''
    : '';
  const localBlocked = !isServer && Boolean(localDisabledReason || !onOpenWebSerial);
  const writesDisabledReason = !writesEnabled
    ? 'Sending changes to this gate is currently disabled on this server.'
    : '';
  const sendDisabled = localBlocked || !writesEnabled;
  const sendDisabledReason = writesDisabledReason || (localBlocked ? localDisabledReason : '');
  const showSave = !readOnly && Boolean(draft && draft.unsaved > 0 && !draft.blocked);
  const showDiscard = !readOnly && Boolean(draft && draft.unsaved > 0);
  const showSend = !readOnly && isAdmin && actions.canSend;
  const showReset = !readOnly && actions.canReset;
  const showPulls = !running;
  const showProgress = !progressShown && Boolean(job && job.log.length > 0);
  return (
    <Stack gap={6} style={{ marginTop: 4 }}>
      <Divider />
      <Typography
        variant="labelSmall"
        tone="muted"
        style={{
          paddingInline: 4,
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
          fontWeight: 700,
        }}
      >
        Gate connection
      </Typography>
      {showSave && draft && (
        <Button
          variant="filled"
          size="xs"
          className="dk-btn-full dk-tone-success"
          onClick={() => {
            void draft.save();
          }}
        >
          Save to working copy ({draft.unsaved})
        </Button>
      )}
      {showDiscard && draft && (
        <Button
          variant="filled"
          size="xs"
          className="dk-btn-full dk-tone-error"
          onClick={() => draft.discard()}
        >
          Discard unsaved
        </Button>
      )}
      {showSend && (
        <>
          <span id={sendTipId} style={{ display: 'block', width: '100%' }}>
            <Button
              variant="filled"
              size="xs"
              className="dk-btn-full"
              disabled={sendDisabled}
              onClick={() => {
                onNotify('');
                if (!isServer && onOpenWebSerial) {
                  onOpenWebSerial('send', false);
                  return;
                }
                void actions.send();
              }}
            >
              Send to gate
            </Button>
          </span>
          {sendDisabledReason && (
            <Tooltip for={sendTipId} text={sendDisabledReason} position="right" />
          )}
        </>
      )}
      {!readOnly && isAdmin && !writesEnabled && (
        <Typography variant="bodySmall" tone="muted" style={{ paddingInline: 4, lineHeight: 1.35 }}>
          {writesDisabledReason}
        </Typography>
      )}
      {showReset && (
        <Button
          variant="tonal"
          size="xs"
          className="dk-btn-full dk-tone-error"
          onClick={() => {
            onNotify('');
            void actions.reset();
          }}
        >
          Reset to Gate
        </Button>
      )}
      {showPulls && (
        <>
          <span id={pullResTipId} style={{ display: 'block', width: '100%' }}>
            <Button
              variant="tonal"
              size="xs"
              className="dk-btn-full"
              disabled={localBlocked}
              onClick={() => {
                if (!isServer && onOpenWebSerial) {
                  onOpenWebSerial('residents', false);
                  return;
                }
                onPull('residents');
              }}
            >
              Pull residents
            </Button>
          </span>
          {localBlocked && localDisabledReason && (
            <Tooltip for={pullResTipId} text={localDisabledReason} position="right" />
          )}
          <span id={pullActTipId} style={{ display: 'block', width: '100%' }}>
            <Button
              variant="tonal"
              size="xs"
              className="dk-btn-full"
              disabled={localBlocked}
              onClick={() => {
                if (!isServer && onOpenWebSerial) {
                  onOpenWebSerial('transactions', false);
                  return;
                }
                onPull('transactions');
              }}
            >
              Pull activity
            </Button>
          </span>
          {localBlocked && localDisabledReason && (
            <Tooltip for={pullActTipId} text={localDisabledReason} position="right" />
          )}
          {localBlocked && localDisabledReason && (
            <Typography
              variant="bodySmall"
              tone="muted"
              style={{ paddingInline: 4, lineHeight: 1.35 }}
            >
              {localDisabledReason}
            </Typography>
          )}
          {isServer && isAdmin && webSerial && onOpenWebSerial && (
            <Button
              variant="tonal"
              size="xs"
              className="dk-btn-full"
              icon={ICON_SVG.usb}
              onClick={() => onOpenWebSerial('residents', true)}
              title="Connect on-site via USB-to-RS-232 (Web Serial) without changing this gate's connection type"
            >
              Local RS-232 (Web Serial)
            </Button>
          )}
        </>
      )}
      {(statusLabel || showProgress) && (
        <Stack gap={4} align="stretch">
          {statusLabel && job && (
            <StatusChip
              size="sm"
              tone={JOB_TONES[job.state]}
              label={statusLabel}
              style={{ width: '100%', justifyContent: 'center' }}
            />
          )}
          {showProgress && (
            <Button variant="text" size="xs" className="dk-btn-full" onClick={onShowProgress}>
              Show progress
            </Button>
          )}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * The sidebar's contents (GateApp puts them in the desktop sidebar or the phone's More menu): the gate switcher, the
 * pages, the pinned pages and Help, the gate connection (desktop) and the user's settings and Sign out.
 *
 * @param props - Component props.
 * @param props.gate - Currently open gate summary (`GateInfo`).
 * @param props.user - Local account username (or actor name for audit logs).
 * @param props.page - Page.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.elevators - Elevators.
 * @param props.job - Job.
 * @param props.progressShown - Progress shown.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.readOnly - Read only.
 * @param props.workingCopy - Working copy.
 * @param props.hasWorkingCopy - Has working copy.
 * @param props.onGo - On go.
 * @param props.onSwitchGate - On switch gate.
 * @param props.onAllGates - On all gates.
 * @param props.onPull - On pull.
 * @param props.onShowProgress - On show progress.
 * @param props.onReset - On reset.
 * @param props.onJobStarted - On job started.
 * @param props.onNotify - On notify.
 * @param props.onSignOut - On sign out.
 * @returns Rendered React element.
 */
export function SidebarItems({
  gate,
  user,
  page,
  elevators,
  capabilities,
  job,
  progressShown,
  actions,
  readOnly,
  isAdmin,
  workingCopy,
  draft,
  onGo,
  onOpenSearch,
  onSwitchGate,
  onAllGates,
  onPull,
  onShowProgress,
  onNotify,
  onOpenPortal,
  onOpenWebSerial,
  onSignOut,
}: SidebarItemsProps) {
  return (
    <>
      <div
        className="sidebar-nav"
        style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}
      >
        <GateSwitcher gate={gate} onSwitch={onSwitchGate} onAllGates={onAllGates} />
        <Inline gap={4} align="center" style={{ paddingInline: 8 }}>
          <Typography
            variant="bodySmall"
            as="span"
            style={{
              color: WORKING_COPY_COLOR[workingCopy.color],
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <span
              style={{
                display: 'inline-block',
                width: 7,
                height: 7,
                borderRadius: '50%',
                backgroundColor: 'currentColor',
                marginRight: 6,
                flexShrink: 0,
              }}
            />
            {workingCopy.label}
          </Typography>
          <HelpTip of="workingCopy" />
        </Inline>
        <Button
          variant="tonal"
          size="xs"
          className="dk-btn-full dk-btn-start"
          icon={ICON_SVG.search}
          onClick={onOpenSearch}
          title="Quick search across residents, cards, entry codes, activity and pages"
        >
          Search… Ctrl+K
        </Button>
        {onOpenPortal && (
          <Button
            variant="tonal"
            size="xs"
            className="dk-btn-full dk-tone-success"
            icon={ICON_SVG.openInNew}
            iconPosition="end"
            onClick={onOpenPortal}
            title="Switch to the Resident Portal view for your unit"
          >
            Resident Portal
          </Button>
        )}
        <nav aria-label="Gate pages" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {NAV.map((item) =>
            'section' in item ? (
              <Typography
                key={item.section}
                variant="labelSmall"
                tone="muted"
                style={{
                  padding: '10px 12px 2px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  fontWeight: 700,
                }}
              >
                {item.section}
              </Typography>
            ) : (
              pageShown(item.key, elevators, capabilities) && (
                <NavButton
                  key={item.key}
                  label={item.label}
                  current={page === item.key}
                  onClick={() => onGo(item.key)}
                />
              )
            ),
          )}
        </nav>
      </div>
      <div
        className="sidebar-bottom"
        style={{
          padding: '6px 12px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          borderTop: '1px solid var(--mtrl-sys-color-outline-variant)',
        }}
      >
        <nav
          aria-label="Tools and settings"
          style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
        >
          {PINNED_NAV.map((item) => (
            <NavButton
              key={item.key}
              label={item.label}
              current={page === item.key}
              onClick={() => onGo(item.key)}
            />
          ))}
          <a
            href="/help"
            target="_blank"
            rel="noopener"
            title="Open the user guide in a new tab"
            className="dk-interactive-row"
            style={{
              borderRadius: 9999,
              padding: '6px 12px',
              minHeight: 34,
              textDecoration: 'none',
            }}
          >
            <Typography variant="bodyMedium" as="span">
              Help ↗
            </Typography>
          </a>
        </nav>
        <GateConnection
          job={job}
          progressShown={progressShown}
          actions={actions}
          readOnly={readOnly}
          isAdmin={isAdmin}
          draft={draft}
          onPull={onPull}
          onShowProgress={onShowProgress}
          onNotify={onNotify}
          serverInitiated={serverInitiated(gate)}
          writesEnabled={capabilities?.writesEnabled !== false}
          onOpenWebSerial={onOpenWebSerial}
        />
        <Divider />
        <Typography variant="bodySmall" tone="muted" style={{ paddingInline: 4 }}>
          {user} · {roleLabel(gate.role)}
        </Typography>
        <Inline gap={6} wrap>
          <Button
            size="xs"
            variant={page === 'user' ? 'filled' : 'tonal'}
            onClick={() => onGo('user')}
          >
            User Settings
          </Button>
          <Button size="xs" variant="tonal" onClick={onSignOut}>
            Sign out
          </Button>
        </Inline>
      </div>
    </>
  );
}
