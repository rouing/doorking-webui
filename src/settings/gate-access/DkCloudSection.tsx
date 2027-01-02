/**
 * @module web/ui/settings/gate-access/DkCloudSection
 *
 * Shared DK Cloud enable/disable and entry-system discovery controls for Add Gate and Gate login.
 */
import { Button, Switch } from 'material/react';
import type { DkCloudDiscoverSystem } from '../../types.ts';
import { dkCloudSwitchDisabled } from '../../lib/shared.ts';
import { Choice, Field } from '../../panes/fields.tsx';
import { Alert, Inline, Stack, StatusChip, Surface, Typography } from '../../ui/index.ts';
import { DormantValuesNote } from '../DormantValuesNote.tsx';

/** Formats the DK Cloud entry system notice matching whether saving preserves or removes it. */
export function formatDormantDkCloudMessage(
  savedEntrySystemId: string,
  state: { leavingSupportedConnType?: boolean; serverDisabled?: boolean },
): string {
  if (state.leavingSupportedConnType) {
    return `This connection type does not support DK Cloud. Saving turns DK Cloud off and removes the DK Cloud binding for entry system ${savedEntrySystemId}.`;
  }
  if (state.serverDisabled) {
    return `Stored DK Cloud entry system ${savedEntrySystemId} is preserved and not in use while DK Cloud is turned off on this server.`;
  }
  return `Saving removes the DK Cloud binding for entry system ${savedEntrySystemId}.`;
}

export interface DkCloudSectionProps {
  /** Whether the user currently wants DK Cloud on (may differ from saved state). */
  enabled: boolean;
  /** Whether the server currently has DK Cloud enabled for this gate (Add Gate: false). */
  savedEnabled?: boolean;
  /** Whether enabling is allowed in the current state. */
  canEnable: boolean;
  /** Whether discovery ("Find entry systems") is allowed in the current state. */
  canFind: boolean;
  /** Whether turning DK Cloud off is allowed in the current state. */
  canDisable: boolean;
  /** True when the user switched to a connection type that does not support DK Cloud. */
  leavingSupportedConnType?: boolean;
  /** True when the server sidecar is disabled while the gate still has DK Cloud enabled. */
  serverDisabled?: boolean;
  /** Selected (or currently bound) entry system ID. */
  selectedId: string;
  /** Currently saved entry system ID (Edit Gate). */
  savedEntrySystemId?: string | null;
  /** Results from the last valid discovery call, or null if none run / cleared as stale. */
  systems: DkCloudDiscoverSystem[] | null;
  /** True while discovery is in flight. */
  discovering: boolean;
  /** Inline discovery error message, if any. */
  discoverError: string;
  /** Notice shown when a pending toggle or discovery selection was cleared by another change. */
  notice?: string;
  /** When set, disables "Find entry systems" and displays this reason. */
  findDisabledReason?: string;
  /** Whether the enclosing form/section is disabled. */
  disabled?: boolean;
  /** Called when the user toggles the DK Cloud switch. */
  onToggle: (next: boolean) => void;
  /** Called when the user clicks "Find entry systems". */
  onFind: () => void;
  /** Called when the user chooses an entry system from discovery results. */
  onSelect: (id: string) => void;
}

function formatSystemOption(sys: DkCloudDiscoverSystem): string {
  const parts = [sys.name || sys.id];
  if (sys.systemPhone) parts.push(`(${sys.systemPhone})`);
  const meta = [sys.permission, sys.status].filter(Boolean).join(', ');
  if (meta) parts.push(`— ${meta}`);
  if (sys.matched) parts.push('· Matched');
  return parts.join(' ');
}

/**
 * Controls for opting into or out of DK Cloud Web sends and picking the bound entry system.
 */
export function DkCloudSection({
  enabled,
  savedEnabled = false,
  canEnable,
  canFind,
  canDisable,
  leavingSupportedConnType = false,
  serverDisabled = false,
  selectedId,
  savedEntrySystemId = null,
  systems,
  discovering,
  discoverError,
  notice,
  findDisabledReason,
  disabled = false,
  onToggle,
  onFind,
  onSelect,
}: DkCloudSectionProps) {
  const switchDisabled = dkCloudSwitchDisabled({
    enabled,
    savedEnabled,
    canEnable,
    canDisable,
    leavingSupportedConnType,
    disabled,
  });
  const showFinder = enabled && canFind && !leavingSupportedConnType;
  const options: readonly (readonly [string, string])[] =
    systems && systems.length > 0
      ? [
          ...(selectedId ? [] : [['', 'Select an entry system…'] as const]),
          ...systems.map((sys) => [sys.id, formatSystemOption(sys)] as const),
        ]
      : [];

  return (
    <Surface level={2} radius="md" pad={16}>
      <Stack gap={12}>
        <Inline gap={12} align="center" justify="space-between" wrap>
          <Stack gap={2} style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <Inline gap={8} align="center" wrap>
              <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                DK Cloud
              </Typography>
              {savedEnabled && <StatusChip size="sm" tone="primary" label="Enabled" />}
            </Inline>
            <Typography variant="bodySmall" tone="muted">
              Edits are sent through DK Cloud Web; pulls and relays work as before.
            </Typography>
          </Stack>
          <Switch
            checked={enabled}
            disabled={switchDisabled}
            aria-label="Send edits through DK Cloud"
            onChange={(event) => onToggle(event.detail.checked)}
          />
        </Inline>
        {notice && <Alert severity="info">{notice}</Alert>}
        {leavingSupportedConnType && (
          <Alert severity="warning">
            {savedEntrySystemId
              ? formatDormantDkCloudMessage(savedEntrySystemId, {
                  leavingSupportedConnType: true,
                })
              : 'This connection type does not support DK Cloud. Saving turns DK Cloud off for this gate.'}
          </Alert>
        )}
        {serverDisabled && savedEnabled && !leavingSupportedConnType && (
          <Alert severity="info">
            DK Cloud is turned off on this server. You can turn it off for this gate, or leave it
            enabled until the server turns it back on.
          </Alert>
        )}
        {enabled && savedEntrySystemId && !leavingSupportedConnType && !serverDisabled && (
          <Stack gap={2}>
            <Typography variant="bodySmall" tone="muted">
              Bound entry system: <strong>{savedEntrySystemId}</strong>
            </Typography>
            {selectedId && selectedId !== savedEntrySystemId && (
              <Typography variant="bodySmall" tone="muted">
                Pending change on save: <strong>{selectedId}</strong>
              </Typography>
            )}
          </Stack>
        )}
        {savedEntrySystemId && !leavingSupportedConnType && (!enabled || serverDisabled) && (
          <DormantValuesNote
            message={formatDormantDkCloudMessage(savedEntrySystemId, {
              serverDisabled: enabled && serverDisabled,
            })}
          />
        )}
        {showFinder && (
          <Stack gap={10}>
            <Inline gap={12} align="center" wrap>
              <Button
                type="button"
                size="s"
                variant="tonal"
                loading={discovering}
                disabled={disabled || discovering || Boolean(findDisabledReason)}
                onClick={onFind}
              >
                Find entry systems
              </Button>
              {systems && systems.length === 0 && !findDisabledReason && (
                <Typography variant="bodySmall" tone="muted">
                  No matching entry systems found.
                </Typography>
              )}
            </Inline>
            {findDisabledReason && (
              <Typography variant="bodySmall" tone="muted">
                {findDisabledReason}
              </Typography>
            )}
            {discoverError && <Alert severity="error">{discoverError}</Alert>}
            {systems && systems.length > 0 && (
              <Field label="Entry system">
                <Choice
                  value={selectedId}
                  ariaLabel="DK Cloud entry system"
                  disabled={disabled || discovering}
                  options={options}
                  onChange={onSelect}
                />
              </Field>
            )}
          </Stack>
        )}
      </Stack>
    </Surface>
  );
}
