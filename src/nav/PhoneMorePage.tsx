/**
 * @module web/ui/nav/PhoneMorePage
 *
 * Mobile/PWA "More" hub screen adopting the native Android app's clean grouped navigation:
 * Management & Monitoring (Insights, History, Schedules, Board Settings, System Settings) and
 * Gate & Account (Live Relays, Switch Gate, Resident Portal, User Settings, Sign out).
 */
import type { ReactNode } from 'react';
import {
  Box,
  Card,
  CardContent,
  Chip,
  Divider,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import AnalyticsOutlinedIcon from '@mui/icons-material/AnalyticsOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import FenceOutlinedIcon from '@mui/icons-material/FenceOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined';
import ScheduleOutlinedIcon from '@mui/icons-material/ScheduleOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import type { GateInfo } from '../types.ts';
import { roleLabel as formatRoleLabel } from '../format.ts';
import { isSeries1812 } from '../lib/shared.ts';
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
  icon: ReactNode;
  onClick: () => void;
}

function MoreRow({ title, subtitle, icon, onClick }: MoreItemProps) {
  return (
    <ListItemButton onClick={onClick} sx={{ py: 1.25, px: 2 }}>
      <ListItemIcon sx={{ minWidth: 40, color: 'primary.main' }}>{icon}</ListItemIcon>
      <ListItemText
        primary={title}
        secondary={subtitle}
        slotProps={{
          primary: { variant: 'subtitle2', sx: { fontWeight: 600 } },
          secondary: { variant: 'caption', color: 'text.secondary' },
        }}
      />
      <ChevronRightIcon fontSize="small" sx={{ color: 'text.secondary', ml: 1 }} />
    </ListItemButton>
  );
}

/**
 * Full-page mobile/PWA "More" hub matching the Android app's borderless tonal navigation cards.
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
    <Stack spacing={2} sx={{ pb: 2 }}>
      <Card elevation={0} sx={{ border: 'none', borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>
              Management &amp; Monitoring
            </Typography>
            {roleLabel && <Chip size="small" color="primary" label={roleLabel} />}
          </Stack>
          <Box sx={{ bgcolor: 'var(--md-surface-lowest)', borderRadius: '12px', overflow: 'hidden' }}>
            <List disablePadding>
              <MoreRow
                title="Insights"
                subtitle="Dormant credentials, unknown cards & traffic"
                icon={<AnalyticsOutlinedIcon />}
                onClick={() => onGo('audit')}
              />
              <Divider component="li" />
              <MoreRow
                title="History"
                subtitle="Events, Revert, point-in-time restore"
                icon={<HistoryOutlinedIcon />}
                onClick={() => onGo('history')}
              />
              <Divider component="li" />
              <MoreRow
                title="Schedules"
                subtitle="Automatic pulls, clips & sends"
                icon={<ScheduleOutlinedIcon />}
                onClick={() => onGo('schedules')}
              />
              <Divider component="li" />
              <MoreRow
                title="Board Settings"
                subtitle={is1812 ? 'Relays, Time Zones, Hold Open, Call Forward, Holidays, Display & Security' : 'Relays, Facility codes, Holidays, Security, Hold open, Display, APB, Device Assoc.'}
                icon={<TuneOutlinedIcon />}
                onClick={() => onGo('relaySettings')}
              />
              <Divider component="li" />
              <MoreRow
                title="System Settings"
                subtitle="Gate connection, Users, Branding, Portal, Cameras, API keys, Webhooks"
                icon={<SettingsOutlinedIcon />}
                onClick={() => onGo('prefs')}
              />
            </List>
          </Box>
        </CardContent>
      </Card>

      <Card elevation={0} sx={{ border: 'none', borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
        <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600, mb: 1.5 }}>
            Gate &amp; Account
          </Typography>
          <Box sx={{ bgcolor: 'var(--md-surface-lowest)', borderRadius: '12px', overflow: 'hidden' }}>
            <List disablePadding>
              {onLiveRelays && (
                <>
                  <MoreRow
                    title="Live Relays"
                    subtitle="Hold open, timed release & rename relays"
                    icon={<LockOpenOutlinedIcon />}
                    onClick={onLiveRelays}
                  />
                  <Divider component="li" />
                </>
              )}
              <MoreRow
                title="Switch Gate"
                subtitle="Return to all gates"
                icon={<SwapHorizOutlinedIcon />}
                onClick={onAllGates}
              />
              {onOpenPortal && (
                <>
                  <Divider component="li" />
                  <MoreRow
                    title="Resident Portal"
                    subtitle="Switch to your unit's resident view"
                    icon={<FenceOutlinedIcon />}
                    onClick={onOpenPortal}
                  />
                </>
              )}
              <Divider component="li" />
              <MoreRow
                title="User Settings"
                subtitle={user}
                icon={<PersonOutlinedIcon />}
                onClick={() => onGo('user')}
              />
            </List>
          </Box>
        </CardContent>
      </Card>
    </Stack>
  );
}
