import { useId } from 'react';
import { Tooltip } from 'material/react';
import type { GateRole, GateUser, SsoMode } from '../../types.ts';
import { Choice } from '../../panes/fields.tsx';
import { StatusChip, type StatusChipTone } from '../../ui/index.ts';

export const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const USERS_PAGE = 10;

export const SSO_MODE_OPTIONS: readonly (readonly [SsoMode, string])[] = [
  ['off', 'Off'],
  ['optional', 'Optional'],
  ['required', 'Required'],
];

export function mfaCounts(user: GateUser) {
  const passkeys = user.passkeyCount || 0;
  const biometric = user.biometricKeyCount || 0;
  const total = passkeys + biometric;
  const parts: string[] = [];
  if (passkeys > 0) parts.push(`${passkeys} passkey${passkeys === 1 ? '' : 's'}`);
  if (biometric > 0) parts.push(`${biometric} biometric key${biometric === 1 ? '' : 's'}`);
  return {
    passkeys,
    biometric,
    total,
    summary: `${passkeys} passkey${passkeys === 1 ? '' : 's'}, ${biometric} biometric key${biometric === 1 ? '' : 's'}`,
    detail: parts.join(', ') || 'None',
  };
}

export function userEmailDisplay(user: GateUser): string {
  if (user.email && user.pendingEmail && user.pendingEmail !== user.email) {
    return `${user.email} (pending: ${user.pendingEmail})`;
  }
  if (user.email) return user.email;
  if (user.pendingEmail) return `${user.pendingEmail} (unconfirmed)`;
  return '';
}

interface RoleSelectProps {
  value: GateRole;
  onChange: (role: GateRole) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

export function RoleSelect({ value, onChange, ariaLabel, disabled }: RoleSelectProps) {
  return (
    <Choice
      value={value}
      ariaLabel={ariaLabel}
      disabled={disabled}
      onChange={(next) => onChange(next as GateRole)}
      options={[
        ['readonly', 'Read only'],
        ['editor', 'Editor'],
        ['admin', 'Admin'],
      ]}
    />
  );
}

export function TooltipChip({
  label,
  tip,
  tone = 'neutral',
}: {
  label: string;
  tip: string;
  tone?: StatusChipTone;
}) {
  const id = useId();
  return (
    <>
      <StatusChip id={id} size="sm" tone={tone} label={label} />
      <Tooltip for={id} text={tip} position="top" />
    </>
  );
}
