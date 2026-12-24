/**
 * @module web/ui/Alert
 *
 * M3 tonal banner supporting info, success, warning, and error severities.
 */
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

export type AlertSeverity = 'info' | 'success' | 'warning' | 'error';

const SEVERITY_ICON: Record<AlertSeverity, IconName> = {
  info: 'infoOutline',
  success: 'checkCircle',
  warning: 'warningAmberOutlined',
  error: 'errorOutline',
};

const DEFAULT_ROLE: Record<AlertSeverity, 'alert' | 'status'> = {
  info: 'status',
  success: 'status',
  warning: 'alert',
  error: 'alert',
};

export interface AlertProps extends ComponentPropsWithoutRef<'div'> {
  severity?: AlertSeverity;
  action?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
}

export function Alert({
  severity = 'info',
  action,
  onClose,
  closeLabel = 'Dismiss',
  role,
  className,
  children,
  ...rest
}: AlertProps) {
  const classes = ['dk-alert', `dk-alert-${severity}`, className].filter(Boolean).join(' ');
  const resolvedRole = role ?? DEFAULT_ROLE[severity];
  return (
    <div role={resolvedRole} className={classes} {...rest}>
      <span className="dk-alert-icon">
        <Icon name={SEVERITY_ICON[severity]} size={20} />
      </span>
      <div className="dk-alert-body">{children}</div>
      {(action || onClose) && (
        <div className="dk-alert-actions">
          {action}
          {onClose && (
            <button
              type="button"
              className="dk-alert-close"
              aria-label={closeLabel}
              onClick={onClose}
            >
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
