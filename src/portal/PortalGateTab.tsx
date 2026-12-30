/**
 * @module web/ui/portal/PortalGateTab
 *
 * Resident Portal "Gate" tab styled to match the native Android Material 3 Expressive design:
 * standalone root Open <Relay> button(s) carrying live status/color, borderless tonal My Gate Access block,
 * and M3 Expressive segmented Assigned remotes & cards list.
 */
import { useEffect, useState } from 'react';
import { Button, Chip, Chips, Divider, IconButton, LoadingIndicator, Switch } from 'material/react';
import type { PortalMeReply, PortalStatusReply } from '../types.ts';
import { cardKind } from '../format.ts';
import {
  buildWelcomeMessage,
  fmtPhone,
  isSeries1812,
  liveRelaysSupported,
  residentBuzzUnavailableNote,
} from '../lib/shared.ts';
import {
  Alert,
  FieldRow,
  ICON_SVG,
  Icon,
  Inline,
  InteractiveRow,
  Skeleton,
  Stack,
  StatusChip,
  Surface,
  Typography,
  type IconName,
} from '../ui/index.ts';

const CODE_AUTO_HIDE_MS = 30_000;

interface BuzzButtonState {
  label: string;
  icon: IconName;
  variant: 'filled' | 'tonal';
  toneClass: string | undefined;
}

interface BuzzButtonParams {
  name: string;
  isBuzzing: boolean;
  is1812: boolean;
  pulseSeconds: number;
  offline: boolean;
  isGateOffline: boolean;
  isBusy: boolean;
  percent: number | null | undefined;
  isCooldown: boolean;
  cooldownSeconds: number;
}

function resolveBuzzButtonState({
  name,
  isBuzzing,
  is1812,
  pulseSeconds,
  offline,
  isGateOffline,
  isBusy,
  percent,
  isCooldown,
  cooldownSeconds,
}: BuzzButtonParams): BuzzButtonState {
  if (isBuzzing) {
    const label = is1812
      ? `Opening ${name} (auto-release in ${pulseSeconds}s)…`
      : `Opening ${name}…`;
    return { label, icon: 'lockOpen', variant: 'filled', toneClass: 'dk-tone-success' };
  }
  if (offline) {
    return { label: `${name} · Offline`, icon: 'cloudOff', variant: 'tonal', toneClass: undefined };
  }
  if (isGateOffline) {
    return {
      label: `${name} · Gate offline`,
      icon: 'cloudOff',
      variant: 'tonal',
      toneClass: undefined,
    };
  }
  if (isBusy) {
    const label =
      percent !== null && percent !== undefined ? `${name} · Busy ${percent}%` : `${name} · Busy`;
    return { label, icon: 'hourglassTop', variant: 'filled', toneClass: 'dk-tone-warning' };
  }
  if (isCooldown) {
    return {
      label: `${name} · Wait ${cooldownSeconds}s`,
      icon: 'schedule',
      variant: 'tonal',
      toneClass: undefined,
    };
  }
  return {
    label: `Open ${name}`,
    icon: 'lockOpen',
    variant: 'filled',
    toneClass: 'dk-tone-success',
  };
}

function cardIconName(device: string): IconName {
  const kind = cardKind(device);
  if (kind === 'remote') return 'sensors';
  if (kind === 'fob') return 'key';
  return 'creditCard';
}

interface PortalGateTabProps {
  me: PortalMeReply | null;
  loading: boolean;
  offline: boolean;
  status: PortalStatusReply | null;
  buzzingRelay: number | null;
  rerolling: boolean;
  togglingVisibility: boolean;
  downloadingPdf: boolean;
  copied: string;
  onSelectUnit: (code: string) => void;
  onBuzz: (relay: number, relayName: string) => void;
  onReroll: () => Promise<boolean>;
  onToggleVisibility: (hidden: boolean) => Promise<void> | void;
  onDownloadPdf: () => void;
  onCopy: (label: string, text: string) => void;
}

export function PortalGateTab({
  me,
  loading,
  offline,
  status,
  buzzingRelay,
  rerolling,
  togglingVisibility,
  downloadingPdf,
  copied,
  onSelectUnit,
  onBuzz,
  onReroll,
  onToggleVisibility,
  onDownloadPdf,
  onCopy,
}: PortalGateTabProps) {
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    if (!showCode) return undefined;
    const id = window.setTimeout(() => setShowCode(false), CODE_AUTO_HIDE_MS);
    return () => window.clearTimeout(id);
  }, [showCode]);

  if (loading && !me) {
    return (
      <Stack gap={16}>
        <Skeleton variant="rounded" height={56} style={{ borderRadius: 16 }} />
        <Surface level={1} pad={16}>
          <Stack gap={12}>
            <Skeleton variant="text" width="45%" height={30} />
            <Skeleton variant="rounded" height={80} />
          </Stack>
        </Surface>
      </Stack>
    );
  }
  if (!me) return null;

  const caps = me.gate.capabilities;
  const is1812 = isSeries1812(me.gate);
  const buzzSupported =
    liveRelaysSupported(me.gate) && (!status || status.liveRelaysSupported === true);
  const isGateOffline = status?.busyReason === 'offline';
  const isBusy = Boolean(status && !status.available && !isGateOffline);
  const cooldownSeconds = status?.cooldownSeconds ?? 0;
  const isCooldown = !isGateOffline && !isBusy && cooldownSeconds > 0;
  const entryCodeDisplay = me.unit.entryCode
    ? showCode
      ? `#${me.unit.entryCode}`
      : '#••••'
    : offline
      ? 'Hidden offline'
      : 'None assigned';
  const welcomeText = buildWelcomeMessage({
    siteName: me.gate.siteName,
    residentName: me.unit.name,
    directoryCode: me.unit.directoryCode,
    entryCode: me.unit.entryCode,
    grantAccessDigit: me.gate.grantAccessDigit,
    adminPhone: me.gate.adminPhone,
    hidden: me.unit.hidden,
    cards: me.unit.cards.map((c) => c.number),
  });

  const copiedMessage =
    copied === 'code'
      ? 'Entry code copied'
      : copied === 'welcome'
        ? 'Welcome instructions copied'
        : copied.startsWith('card-')
          ? `Card ${copied.slice(5)} copied`
          : '';

  return (
    <Stack gap={16}>
      <span role="status" aria-live="polite" className="dk-sr-only">
        {copiedMessage}
      </span>
      {me.units.length > 1 && (
        <Chips
          selection="single"
          selectionRequired
          aria-label="Select unit"
          value={me.unit.directoryCode}
          onChange={(event) => {
            const next = event.detail.value;
            if (typeof next === 'string' && next) onSelectUnit(next);
          }}
        >
          {me.units.map((u) => (
            <Chip
              key={u.directoryCode}
              variant="filter"
              value={u.directoryCode}
              label={`Unit ${u.directoryCode}${u.name ? ` · ${u.name}` : ''}`}
            />
          ))}
        </Chips>
      )}

      {!buzzSupported && (
        <Typography variant="bodyMedium" tone="muted">
          {`${residentBuzzUnavailableNote(me.gate.capabilities)} Use your entry code or card at the gate.`}
        </Typography>
      )}
      {buzzSupported &&
        me.portal.buzzEnabled &&
        (me.portal.buzzRelayLabels || []).map(({ relay, name }) => {
          const isBuzzing = buzzingRelay === relay;
          const disabled =
            offline || isGateOffline || isBusy || isCooldown || buzzingRelay !== null;
          const buzz = resolveBuzzButtonState({
            name,
            isBuzzing,
            is1812,
            pulseSeconds: me.portal.pulseSeconds,
            offline,
            isGateOffline,
            isBusy,
            percent: status?.percent,
            isCooldown,
            cooldownSeconds,
          });
          return (
            <Button
              key={relay}
              variant={buzz.variant}
              size="m"
              shape="square"
              className={['dk-btn-full', buzz.toneClass].filter(Boolean).join(' ')}
              loading={isBuzzing}
              disabled={disabled}
              onClick={() => onBuzz(relay, name)}
            >
              <Inline gap={8} align="center" as="span">
                <Icon name={buzz.icon} size={18} />
                <span>{buzz.label}</span>
              </Inline>
            </Button>
          );
        })}

      {is1812 &&
        buzzSupported &&
        me.portal.buzzEnabled &&
        (me.portal.buzzRelayLabels || []).length > 0 && (
          <Typography variant="bodySmall" tone="muted">
            Timed hold/release: opens for {me.portal.pulseSeconds}s, then automatically releases.
          </Typography>
        )}

      <Surface level={1} pad={16}>
        <Stack gap={16}>
          <Inline gap={8} align="center" justify="space-between" wrap>
            <Typography variant="titleLarge" as="h2">
              My Gate Access
            </Typography>
            <StatusChip size="sm" tone="primary" label={`Unit #${me.unit.directoryCode}`} />
          </Inline>

          <Surface level={2} radius="md" pad={14}>
            <Inline gap={8} align="center" justify="space-between">
              <div style={{ minWidth: 0 }}>
                <Typography variant="labelSmall" tone="muted" style={{ display: 'block' }}>
                  Entry code
                </Typography>
                <Typography variant="headlineSmall" mono tabularNums style={{ letterSpacing: 2 }}>
                  {entryCodeDisplay}
                </Typography>
              </div>
              {me.unit.entryCode && (
                <Inline gap={4} style={{ flexShrink: 0 }}>
                  <IconButton
                    aria-label={showCode ? 'Hide entry code' : 'Show entry code'}
                    icon={showCode ? ICON_SVG.visibilityOff : ICON_SVG.visibility}
                    onClick={() => setShowCode((v) => !v)}
                  />
                  <IconButton
                    aria-label="Copy entry code"
                    className={copied === 'code' ? 'dk-tone-success' : undefined}
                    icon={copied === 'code' ? ICON_SVG.check : ICON_SVG.contentCopy}
                    onClick={() => onCopy('code', me.unit.entryCode)}
                  />
                </Inline>
              )}
            </Inline>
          </Surface>

          {me.reroll.pendingSend && (
            <Alert severity="info">
              Your new gate code is saved and waiting to sync to the gate
              {me.reroll.nextScheduledSend
                ? ` (scheduled around ${new Date(me.reroll.nextScheduledSend).toLocaleString()})`
                : ''}
              .
            </Alert>
          )}

          <Stack gap={8}>
            {me.portal.maxRerollsPerDay > 0 && (
              <Button
                variant="tonal"
                className="dk-btn-full"
                loading={rerolling}
                icon={ICON_SVG.key}
                disabled={offline || rerolling || me.reroll.remainingToday <= 0}
                onClick={async () => {
                  if (await onReroll()) setShowCode(true);
                }}
              >
                Get a new gate code ({me.reroll.remainingToday}/{me.reroll.maxPerDay} left today)
              </Button>
            )}
            <Inline gap={8}>
              <Button
                variant="tonal"
                className="dk-btn-full"
                loading={downloadingPdf}
                icon={ICON_SVG.downloadOutlined}
                disabled={offline || downloadingPdf}
                style={{ flex: 1 }}
                onClick={onDownloadPdf}
              >
                Instructions PDF
              </Button>
              <Button
                variant="tonal"
                className={copied === 'welcome' ? 'dk-btn-full dk-tone-success' : 'dk-btn-full'}
                style={{ flex: 1 }}
                onClick={() => onCopy('welcome', welcomeText)}
              >
                <Inline gap={6} align="center" as="span">
                  <Icon name={copied === 'welcome' ? 'check' : 'contentCopy'} size={18} />
                  <span>{copied === 'welcome' ? 'Copied' : 'Copy text'}</span>
                </Inline>
              </Button>
            </Inline>
          </Stack>

          <Divider />

          <Stack gap={10}>
            <Typography variant="bodyMedium">
              <strong>Call-box phone:</strong> {me.unit.phone ? fmtPhone(me.unit.phone) : 'Not set'}
            </Typography>
            {caps.supportsHiddenDirectory && (
              <FieldRow
                disabled={offline || togglingVisibility}
                style={{ width: '100%', alignItems: 'center' }}
                control={
                  <Switch
                    checked={me.unit.hidden}
                    disabled={offline || togglingVisibility}
                    aria-label="Hide from directory"
                    onChange={(event) => onToggleVisibility(event.detail.checked)}
                  />
                }
                label={
                  <span style={{ display: 'block', minWidth: 0 }}>
                    <Typography
                      as="span"
                      variant="bodyMedium"
                      style={{ fontWeight: 500, display: 'block' }}
                    >
                      Hide from directory
                    </Typography>
                    <Typography
                      as="span"
                      variant="bodySmall"
                      tone="muted"
                      style={{ display: 'block' }}
                    >
                      {me.unit.hidden
                        ? 'Unlisted — visitors must dial your directory code directly'
                        : 'Listed — visitors can look up your name at the call box'}
                    </Typography>
                  </span>
                }
                help={
                  togglingVisibility ? (
                    <LoadingIndicator size={16} aria-label="Updating directory visibility" />
                  ) : undefined
                }
              />
            )}
            {me.gate.adminPhone && (
              <Typography variant="bodyMedium">
                <strong>Management phone:</strong> {fmtPhone(me.gate.adminPhone)}
              </Typography>
            )}
          </Stack>
        </Stack>
      </Surface>

      {me.unit.cards.length > 0 && (
        <Surface level={1} pad={16}>
          <Stack gap={12}>
            <Inline gap={8} align="center" justify="space-between">
              <Typography variant="titleLarge" as="h2">
                Assigned remotes &amp; cards
              </Typography>
              <StatusChip size="sm" tone="primary" label={me.unit.cards.length} />
            </Inline>
            <Stack gap={4}>
              {me.unit.cards.map((card, index) => {
                const topRadius = index === 0 ? 12 : 4;
                const bottomRadius = index === me.unit.cards.length - 1 ? 12 : 4;
                const isCopied = copied === `card-${card.number}`;
                return (
                  <Surface
                    key={card.number}
                    level={2}
                    style={{
                      borderRadius: `${topRadius}px ${topRadius}px ${bottomRadius}px ${bottomRadius}px`,
                      overflow: 'hidden',
                    }}
                  >
                    <InteractiveRow
                      aria-label={`Copy ${card.device || 'Access Card'} number ${card.number}`}
                      onClick={() => onCopy(`card-${card.number}`, card.number)}
                      style={{ gap: 12, padding: '10px 12px' }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: '50%',
                          backgroundColor: 'var(--mtrl-sys-color-secondary-container)',
                          color: 'var(--mtrl-sys-color-on-secondary-container)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <Icon name={cardIconName(card.device)} size={18} />
                      </span>
                      <span style={{ display: 'block', flex: 1, minWidth: 0 }}>
                        <Typography
                          as="span"
                          variant="titleSmall"
                          mono
                          tabularNums
                          style={{ display: 'block' }}
                        >
                          #{card.number}
                        </Typography>
                        <Typography
                          as="span"
                          variant="bodySmall"
                          tone="muted"
                          style={{ display: 'block' }}
                        >
                          {card.device || 'Access Card'}
                        </Typography>
                      </span>
                      <Icon
                        name={isCopied ? 'check' : 'contentCopy'}
                        size={18}
                        style={{
                          color: isCopied
                            ? 'var(--mtrl-sys-color-success)'
                            : 'var(--mtrl-sys-color-on-surface-variant)',
                        }}
                      />
                    </InteractiveRow>
                  </Surface>
                );
              })}
            </Stack>
          </Stack>
        </Surface>
      )}
    </Stack>
  );
}
