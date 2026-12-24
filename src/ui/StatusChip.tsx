/**
 * @module web/ui/StatusChip
 *
 * Lightweight light-DOM status pill using exact M3 tonal containers.
 */
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

export type StatusChipTone = 'neutral' | 'primary' | 'success' | 'warning' | 'error';
export type StatusChipSize = 'sm' | 'md';

export interface StatusChipProps extends Omit<ComponentPropsWithoutRef<'span'>, 'children'> {
  label: ReactNode;
  tone?: StatusChipTone;
  size?: StatusChipSize;
  icon?: IconName;
  onDelete?: () => void;
  deleteLabel?: string;
}

export function StatusChip({
  label,
  tone = 'neutral',
  size = 'sm',
  icon,
  onDelete,
  deleteLabel = 'Remove',
  className,
  ...rest
}: StatusChipProps) {
  const classes = ['dk-chip', `dk-chip-${tone}`, `dk-chip-${size}`, className]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
      <span>{label}</span>
      {onDelete && (
        <button
          type="button"
          className="dk-chip-delete"
          aria-label={deleteLabel}
          onClick={onDelete}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </span>
  );
}
