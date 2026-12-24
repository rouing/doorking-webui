/**
 * @module web/ui/FieldRow
 *
 * Horizontal control-and-label pair with optional trailing `help` slot.
 */
import {
  cloneElement,
  isValidElement,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';

export interface FieldRowProps {
  control: ReactNode;
  label: ReactNode;
  help?: ReactNode;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

const CONTROL_NAME_PROPS = ['aria-label', 'ariaLabel', 'label'] as const;

function withAccessibleName(control: ReactNode, label: ReactNode): ReactNode {
  if (typeof label !== 'string' || label.trim() === '' || !isValidElement(control)) {
    return control;
  }
  const props = control.props as Record<string, unknown>;
  const hasName = CONTROL_NAME_PROPS.some((key) => {
    const value = props[key];
    return typeof value === 'string' && value.trim() !== '';
  });
  if (hasName) return control;
  return cloneElement(control as ReactElement<Record<string, unknown>>, { 'aria-label': label });
}

export function FieldRow({
  control,
  label,
  help,
  disabled = false,
  className,
  style,
}: FieldRowProps) {
  const classes = ['dk-field-row', disabled ? 'dk-field-row-disabled' : '', className]
    .filter(Boolean)
    .join(' ');
  const resolvedControl = withAccessibleName(control, label);
  return (
    <div className={classes} style={style}>
      <label className="dk-field-row-target">
        {resolvedControl}
        <span className="dk-field-row-label">{label}</span>
      </label>
      {help}
    </div>
  );
}
