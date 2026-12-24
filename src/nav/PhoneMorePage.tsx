/**
 * @module web/ui/nav/PhoneMorePage
 *
 * Mobile/PWA "More" hub screen adopting the native Android app's clean grouped navigation:
 * Management & Monitoring (Insights, History, Schedules, Board Settings, System Settings) and
 * Gate & Account (Live Relays, Switch Gate, Resident Portal, User Settings, Sign out).
 */
import { Divider } from 'material/react';
import type { GateInfo } from '../types.ts';
import { roleLabel as formatRoleLabel } from '../format.ts';
import { isSeries1812 } from '../lib/shared.ts';
import {
  Icon,
  Inline,
  InteractiveRow,
  Stack,
  StatusChip,
  Surface,
  Typography,
  type IconName,
} from '../ui/index.ts';
import type { NavKey } from './pages.ts';

interface PhoneMorePageProps {
  gate: GateInfo;
  user: string;
  onGo: (page: NavKey) => void;
  onLiveRelays?: () => void; // absent when the connection type has no live relay control
  onAllGates: () => void;
  onOpenPortal?: () => void;
}

interface MoreItemProps {
  title: string;
  subtitle: string;
  icon: IconName;
  onClick: () => void;
}

function MoreRow({ title, subtitle, icon, onClick }: MoreItemProps) {
  return (
    <InteractiveRow onClick={onClick} style={{ padding: '12px 16px', gap: 14, borderRadius: 0 }}>
      <Icon name={icon} size={22} style={{ color: 'var(--mtrl-sys-color-primary)' }} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="titleSmall" as="span">
          {title}
        </Typography>
        <Typography variant="bodySmall" as="span" tone="muted">
          {subtitle}
        </Typography>
      </span>
      <Icon
        name="chevronRight"
        size={20}
        style={{ color: 'var(--mtrl-sys-color-on-surface-variant)' }}
      />
    </InteractiveRow>
  );
}

/**
 * Full-page mobile/PWA "More" hub matching Android `StaffGateShell`:
 * section headings directly on `surface`, each followed by a single L1 grouped card.
 */
export function PhoneMorePage({
  gate,
  user,
  onGo,
  onLiveRelays,
  onAllGates,
  onOpenPortal,
}: PhoneMorePageProps) {
  const roleLabel = formatRoleLabel(gate.role);
  const is1812 = isSeries1812(gate);

  return (
    <Stack gap={20} style={{ paddingBottom: 16 }}>
      <Stack gap={8}>
        <Inline justify="space-between" align="center" gap={8} style={{ paddingInline: 4 }}>
          <Typography variant="titleSmall" as="h2" tone="muted">
            Management &amp; Monitoring
          </Typography>
          {roleLabel && <StatusChip size="sm" tone="primary" label={roleLabel} />}
        </Inline>
        <Surface level={1} radius="lg" style={{ overflow: 'hidden' }}>
          <MoreRow
            title="Insights"
            subtitle="Dormant credentials, unknown cards & traffic"
            icon="analyticsOutlined"
            onClick={() => onGo('audit')}
          />
          <Divider />
          <MoreRow
            title="History"
            subtitle="Events, Revert, point-in-time restore"
            icon="historyOutlined"
            onClick={() => onGo('history')}
          />
          <Divider />
          <MoreRow
            title="Schedules"
            subtitle="Automatic pulls, clips & sends"
            icon="scheduleOutlined"
            onClick={() => onGo('schedules')}
          />
          <Divider />
          <MoreRow
            title="Board Settings"
            subtitle={
              is1812
                ? 'Relays, Time Zones, Call Forward & Gate Settings'
                : 'Relays, Facility codes, Holidays, Security, Hold open, Display, APB, Device Assoc.'
            }
            icon="tuneOutlined"
            onClick={() => onGo('relaySettings')}
          />
          <Divider />
          <MoreRow
            title="System Settings"
            subtitle="Gate connection, Users, Branding, Portal, Cameras, API keys, Webhooks"
            icon="settingsOutlined"
            onClick={() => onGo('prefs')}
          />
        </Surface>
      </Stack>

      <Stack gap={8}>
        <Typography variant="titleSmall" as="h2" tone="muted" style={{ paddingInline: 4 }}>
          Gate &amp; Account
        </Typography>
        <Surface level={1} radius="lg" style={{ overflow: 'hidden' }}>
          {onLiveRelays && (
            <>
              <MoreRow
                title="Live Relays"
                subtitle="Hold open, timed release & rename relays"
                icon="lockOpenOutlined"
                onClick={onLiveRelays}
              />
              <Divider />
            </>
          )}
          <MoreRow
            title="Switch Gate"
            subtitle="Return to all gates"
            icon="swapHorizOutlined"
            onClick={onAllGates}
          />
          {onOpenPortal && (
            <>
              <Divider />
              <MoreRow
                title="Resident Portal"
                subtitle="Switch to your unit's resident view"
                icon="fenceOutlined"
                onClick={onOpenPortal}
              />
            </>
          )}
          <Divider />
          <MoreRow
            title="User Settings"
            subtitle={user}
            icon="personOutlined"
            onClick={() => onGo('user')}
          />
        </Surface>
      </Stack>
    </Stack>
  );
}
