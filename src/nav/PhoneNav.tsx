/**
 * @module web/ui/nav/PhoneNav
 *
 * Mobile/PWA navigation matching the native Android Material 3 app 1:1:
 * - PhoneTopBar: 64px borderless AppBar (`--mtrl-sys-color-surface`), title + subtitle, optional Back + right action.
 * - PhoneTabBar: 80px Material 3 NavigationBar (`--mtrl-sys-color-surface-container`), 64x32 secondaryContainer active pill,
 *   filled active icons + outlined inactive icons.
 * - GateSheet: Material 3 slide-up sheet with job status pill to the left of the working-copy pill.
 */
import type { ReactNode } from 'react';
import {
  AppBar,
  BottomSheet,
  Button,
  Divider,
  IconButton,
  NavigationBar,
  NavigationBarItem,
} from 'material/react';
import type {
  BoardRevision,
  ConnType,
  GateCapabilities,
  Job,
  LogoMode,
  SystemFamily,
} from '../types.ts';
import type { DraftActions } from '../api.ts';
import { GateBrandHeader } from '../components/GateBrandHeader.tsx';
import { JOB_TONES, jobLabel } from '../JobDock.tsx';
import type { GateActions, WorkingCopyState } from '../panes/WorkingCopyBar.tsx';
import { liveRelaysUnavailableNote, LOCAL_SERIAL_UNSUPPORTED_NOTE } from '../lib/shared.ts';
import { isWebSerialSupported } from '../serial/web-serial-stream.ts';
import type { WebSerialMode } from '../serial/WebSerialModal.tsx';
import {
  ICON_SVG,
  Inline,
  InteractiveRow,
  Stack,
  StatusChip,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';

/** The pages with a tab of their own in the bottom bar; More is highlighted for every other page. */
export type TabPage = 'residents' | 'vendors' | 'transactions';
export const TAB_PAGES: readonly string[] = [
  'residents',
  'vendors',
  'transactions',
] satisfies TabPage[];

const WORKING_COPY_TONE: Record<WorkingCopyState['color'], StatusChipTone> = {
  gray: 'neutral',
  red: 'error',
  amber: 'warning',
  green: 'success',
};

interface PhoneTopBarProps {
  gateName: string;
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
  logoMode?: LogoMode;
  pageTitle?: string;
  onBack?: () => void;
  workingCopy: WorkingCopyState;
  running: boolean;
  rightAction?: ReactNode;
  onOpenGate: () => void;
}

/**
 * Borderless 64px Material 3 TopAppBar matching Android `StaffGateShell`:
 * - Surface background (`--mtrl-sys-color-surface`), zero bottom border.
 * - 22px title + 12px muted subtitle (`Matches gate` / `Unsent working-copy changes` / `Connection running…`).
 * - Optional Back arrow on More sub-pages and right-aligned action icon (Download CSV/Cameras, or Live Camera on More).
 */
export function PhoneTopBar({
  gateName,
  logoUrl,
  logoDarkUrl,
  bannerUrl,
  bannerDarkUrl,
  logoMode,
  pageTitle,
  onBack,
  workingCopy,
  running,
  rightAction,
  onOpenGate,
}: PhoneTopBarProps) {
  const title = pageTitle || gateName;
  const subtitle = pageTitle ? gateName : running ? 'Connection running…' : workingCopy.label;

  return (
    <div
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        paddingTop: 'env(safe-area-inset-top)',
        backgroundColor: 'var(--mtrl-sys-color-surface)',
      }}
    >
      <div
        style={{
          position: 'relative',
          height: 64,
          marginLeft: 'env(safe-area-inset-left)',
          marginRight: 'env(safe-area-inset-right)',
        }}
      >
        <AppBar
          type="small"
          insetLayout="wide"
          noScroll
          aria-label={title}
          leading={
            onBack ? (
              <IconButton aria-label="Back to More" icon={ICON_SVG.arrowBack} onClick={onBack} />
            ) : undefined
          }
          trailing={rightAction}
        >
          <InteractiveRow
            onClick={onOpenGate}
            aria-label={`${title}, ${subtitle}. Open gate connection`}
            style={{
              flexDirection: 'column',
              alignItems: 'flex-start',
              justifyContent: 'center',
              padding: '4px 6px',
              borderRadius: 8,
              minWidth: 0,
            }}
          >
            {pageTitle ? (
              <Typography
                variant="titleLarge"
                as="span"
                noWrap
                style={{ fontWeight: 500, width: '100%' }}
              >
                {pageTitle}
              </Typography>
            ) : (
              <GateBrandHeader
                siteName={gateName}
                logoUrl={logoUrl}
                logoDarkUrl={logoDarkUrl}
                bannerUrl={bannerUrl}
                bannerDarkUrl={bannerDarkUrl}
                logoMode={logoMode}
                surface="compact"
                maxHeight={logoMode === 'replace_name' ? 32 : 28}
                maxWidth={logoMode === 'replace_name' ? 200 : 88}
                titleVariant="titleLarge"
                titleAs="span"
                noWrap
                titleStyle={{ fontWeight: 500 }}
                style={{ width: '100%' }}
              />
            )}
            <Typography
              variant="labelSmall"
              as="span"
              tone="muted"
              noWrap
              style={{ width: '100%', fontWeight: 500 }}
            >
              {subtitle}
            </Typography>
          </InteractiveRow>
        </AppBar>
      </div>
    </div>
  );
}

interface PhoneTabBarProps {
  page: string;
  showVendors?: boolean;
  menuOpen: boolean;
  gateOpen: boolean;
  running: boolean;
  unsavedCount: number;
  onGo: (page: TabPage) => void;
  onOpenGate: () => void;
  onOpenMore: () => void;
}

/**
 * Pixel-matched Material 3 80px bottom NavigationBar (`--mtrl-sys-color-surface-container`):
 * - 64x32px active pill in `--mtrl-sys-color-secondary-container` / `--mtrl-sys-color-on-secondary-container`.
 * - Filled icons when selected, outlined icons when unselected.
 */
export function PhoneTabBar({
  page,
  showVendors = true,
  menuOpen,
  gateOpen,
  running,
  unsavedCount,
  onGo,
  onOpenGate,
  onOpenMore,
}: PhoneTabBarProps) {
  const value = gateOpen ? 'gate' : menuOpen || !TAB_PAGES.includes(page) ? 'more' : page;

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 1100,
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        backgroundColor: 'var(--mtrl-sys-color-surface-container)',
      }}
    >
      <NavigationBar
        aria-label="Main"
        value={value}
        onChange={(event) => {
          const next = event.detail.value;
          if (next === 'residents' || next === 'vendors' || next === 'transactions') {
            onGo(next);
            return;
          }
          if (next === 'gate') {
            onOpenGate();
            return;
          }
          if (next === 'more') onOpenMore();
        }}
      >
        <NavigationBarItem
          value="residents"
          label="Residents"
          icon={ICON_SVG.peopleOutlined}
          selectedIcon={ICON_SVG.people}
        />
        {showVendors && (
          <NavigationBarItem
            value="vendors"
            label="Vendors"
            icon={ICON_SVG.workOutlined}
            selectedIcon={ICON_SVG.work}
          />
        )}
        <NavigationBarItem
          value="transactions"
          label="Activity"
          icon={ICON_SVG.listAltOutlined}
          selectedIcon={ICON_SVG.listAlt}
        />
        <NavigationBarItem
          value="gate"
          label="Gate"
          icon={ICON_SVG.fenceOutlined}
          selectedIcon={ICON_SVG.fence}
          badge={unsavedCount > 0 ? String(unsavedCount) : running ? '' : undefined}
          badgeLabel={
            [unsavedCount > 0 ? `${unsavedCount} unsaved` : '', running ? 'connection running' : '']
              .filter(Boolean)
              .join(', ') || undefined
          }
        />
        <NavigationBarItem
          value="more"
          label="More"
          icon={ICON_SVG.moreHoriz}
          selectedIcon={ICON_SVG.moreHoriz}
        />
      </NavigationBar>
    </div>
  );
}

interface GateSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: GateActions;
  job: Job | null;
  readOnly: boolean;
  isAdmin: boolean;
  workingCopy: WorkingCopyState;
  draft: DraftActions | null;
  onPull: (what: 'residents' | 'transactions') => void;
  onShowProgress: () => void;
  onLiveRelays?: () => void; // absent when the connection type has no live relay control
  onNotify: (text: string) => void;
  serverInitiated?: boolean;
  connType?: ConnType;
  systemFamily?: SystemFamily;
  capabilities?: Partial<GateCapabilities>;
  boardRevision?: BoardRevision | null;
  writesEnabled?: boolean;
  onOpenWebSerial?: (mode: WebSerialMode) => void;
}

/**
 * The Gate tab slide-up sheet matching Android's `GateControlSheetContent`:
 * - Top header shows "Gate connection" on the left, and the job status pill to the left of the working-copy pill.
 */
export function GateSheet({
  open,
  onOpenChange,
  actions,
  job,
  readOnly,
  isAdmin,
  workingCopy,
  draft,
  onPull,
  onShowProgress,
  onLiveRelays,
  onNotify,
  serverInitiated = true,
  connType,
  systemFamily,
  capabilities,
  boardRevision,
  writesEnabled = true,
  onOpenWebSerial,
}: GateSheetProps) {
  const running = job?.state === 'running';
  const statusLabel = jobLabel(job);
  const closeThen = (action: () => void) => () => {
    onOpenChange(false);
    onNotify('');
    action();
  };
  const webSerial = isWebSerialSupported();
  const localDisabledReason = !serverInitiated
    ? !isAdmin
      ? 'Ask a gate admin to connect via Local RS-232.'
      : !webSerial
        ? LOCAL_SERIAL_UNSUPPORTED_NOTE
        : ''
    : '';
  const localBlocked = !serverInitiated && Boolean(localDisabledReason || !onOpenWebSerial);

  return (
    <BottomSheet
      modal
      expanded={open}
      open={open}
      headline="Gate connection"
      aria-label="Gate connection"
      onClose={() => onOpenChange(false)}
    >
      <Stack gap={10} style={{ padding: '4px 0 env(safe-area-inset-bottom)' }}>
        <Inline gap={6} wrap align="center">
          {statusLabel && job && (
            <button
              type="button"
              onClick={closeThen(onShowProgress)}
              style={{
                padding: 0,
                border: 0,
                background: 'transparent',
                cursor: 'pointer',
                borderRadius: 9999,
              }}
            >
              <StatusChip size="sm" tone={JOB_TONES[job.state]} label={statusLabel} />
            </button>
          )}
          <StatusChip
            size="sm"
            tone={WORKING_COPY_TONE[workingCopy.color]}
            label={workingCopy.label}
          />
        </Inline>

        {running && (
          <Typography variant="bodySmall" tone="muted">
            Connection running ({job?.what || 'gate'}). Data reloads automatically when finished.
          </Typography>
        )}

        {!readOnly && draft && draft.unsaved > 0 && (
          <>
            <Button
              variant="filled"
              className="dk-btn-full dk-tone-success"
              disabled={Boolean(draft.blocked)}
              onClick={closeThen(() => {
                void draft.save();
              })}
            >
              Save to working copy ({draft.unsaved})
            </Button>
            <Button
              variant="filled"
              className="dk-btn-full dk-tone-error"
              onClick={closeThen(draft.discard)}
            >
              Discard unsaved
            </Button>
            <Divider />
          </>
        )}

        {!readOnly && (
          <>
            <Button
              variant="filled"
              className="dk-btn-full"
              icon={ICON_SVG.uploadOutlined}
              disabled={!isAdmin || !actions.canSend || localBlocked || !writesEnabled}
              onClick={closeThen(() => {
                if (!serverInitiated && onOpenWebSerial) {
                  onOpenWebSerial('send');
                  return;
                }
                void actions.send();
              })}
            >
              Send to gate
            </Button>
            {!writesEnabled && (
              <Typography variant="bodySmall" tone="muted">
                Sending changes to this gate is currently disabled on this server.
              </Typography>
            )}
            {!isAdmin && (
              <Typography variant="bodySmall" tone="muted">
                Ask a gate admin to review and Send to gate.
              </Typography>
            )}
            {workingCopy.conflicts.length > 0 && (
              <Typography variant="bodySmall" tone="error">
                Decide the conflicts on the Residents page first.
              </Typography>
            )}
            {actions.canReset && (
              <Button
                variant="tonal"
                className="dk-btn-full dk-tone-error"
                icon={ICON_SVG.restoreOutlined}
                onClick={closeThen(() => {
                  void actions.reset();
                })}
              >
                Reset to Gate
              </Button>
            )}
            <Divider />
          </>
        )}

        {localBlocked && localDisabledReason && (
          <Typography variant="bodySmall" tone="muted" style={{ textAlign: 'center' }}>
            {localDisabledReason}
          </Typography>
        )}

        <Button
          variant="tonal"
          className="dk-btn-full"
          icon={ICON_SVG.people}
          disabled={running || localBlocked}
          onClick={() => {
            if (!serverInitiated && onOpenWebSerial) {
              onOpenChange(false);
              onOpenWebSerial('residents');
              return;
            }
            onPull('residents');
          }}
        >
          Pull residents
        </Button>
        <Button
          variant="tonal"
          className="dk-btn-full"
          icon={ICON_SVG.listAlt}
          disabled={running || localBlocked}
          onClick={() => {
            if (!serverInitiated && onOpenWebSerial) {
              onOpenChange(false);
              onOpenWebSerial('transactions');
              return;
            }
            onPull('transactions');
          }}
        >
          Pull activity
        </Button>
        <Button
          variant="tonal"
          className="dk-btn-full"
          icon={ICON_SVG.tuneOutlined}
          disabled={!onLiveRelays}
          onClick={onLiveRelays && closeThen(onLiveRelays)}
        >
          Live relays
        </Button>
        {!onLiveRelays && (
          <Typography variant="bodySmall" tone="muted" style={{ textAlign: 'center' }}>
            {liveRelaysUnavailableNote(connType, systemFamily, capabilities, boardRevision)}
          </Typography>
        )}
        {job && job.log.length > 0 && (
          <Button
            variant="tonal"
            className="dk-btn-full"
            icon={ICON_SVG.historyOutlined}
            onClick={closeThen(onShowProgress)}
          >
            Show progress ({job.state})
          </Button>
        )}
        <Button variant="text" className="dk-btn-full" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      </Stack>
    </BottomSheet>
  );
}
