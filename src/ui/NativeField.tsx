/**
 * @module web/ui/NativeField
 *
 * Light-DOM `NativeField` and `TextArea` primitives matching M3 filled input geometry for cases
 * where Shadow DOM `material/react` `TextField` does not expose required native capabilities
 * (`type="time"`, `PhoneField` selection/caret control, numeric `min`/`max`/`step`, `<datalist>`,
 * or tall monospace `rows` textareas). Coarse pointers enforce `font-size: 16px` via CSS (`A-25`).
 */
import { useId, type ComponentPropsWithRef, type CSSProperties, type ReactNode } from 'react';

interface SharedFieldProps {
  label?: ReactNode;
  supportingText?: ReactNode;
  error?: boolean;
  fullWidth?: boolean;
  monospace?: boolean;
  wrapperClassName?: string;
  wrapperStyle?: CSSProperties;
}

interface FieldControlA11yProps {
  id: string;
  'aria-invalid': true | undefined;
  'aria-describedby': string | undefined;
}

interface FieldShellProps extends Omit<SharedFieldProps, 'monospace'> {
  id?: string;
  prefixText?: ReactNode;
  suffixText?: ReactNode;
  children: (a11yProps: FieldControlA11yProps) => ReactNode;
}

function FieldShell({
  id,
  label,
  supportingText,
  error = false,
  fullWidth = false,
  wrapperClassName,
  wrapperStyle,
  prefixText,
  suffixText,
  children,
}: FieldShellProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const supportId = supportingText ? `${fieldId}-support` : undefined;
  const wrapperClasses = [
    'dk-native-field',
    fullWidth ? 'dk-native-field-full' : '',
    error ? 'dk-native-field-error' : '',
    wrapperClassName,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={wrapperClasses} style={wrapperStyle}>
      {label && (
        <label htmlFor={fieldId} className="dk-native-label">
          {label}
        </label>
      )}
      <div className="dk-native-control">
        {prefixText && <span className="dk-native-affix">{prefixText}</span>}
        {children({
          id: fieldId,
          'aria-invalid': error || undefined,
          'aria-describedby': supportId,
        })}
        {suffixText && <span className="dk-native-affix">{suffixText}</span>}
      </div>
      {supportingText && (
        <span id={supportId} className="dk-native-support">
          {supportingText}
        </span>
      )}
    </div>
  );
}

export interface NativeFieldProps
  extends Omit<ComponentPropsWithRef<'input'>, 'size'>, SharedFieldProps {
  prefixText?: ReactNode;
  suffixText?: ReactNode;
  trailingAction?: ReactNode;
}

export function NativeField({
  id,
  label,
  supportingText,
  error,
  fullWidth,
  wrapperClassName,
  wrapperStyle,
  prefixText,
  suffixText,
  trailingAction,
  monospace = false,
  className,
  ...rest
}: NativeFieldProps) {
  const inputClasses = [
    'dk-native-input',
    monospace ? 'dk-native-mono' : '',
    trailingAction ? 'dk-native-input-has-trailing' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <FieldShell
      {...{
        id,
        label,
        supportingText,
        error,
        fullWidth,
        wrapperClassName,
        wrapperStyle,
        prefixText,
        suffixText,
      }}
    >
      {(a11yProps) => {
        const input = <input className={inputClasses} {...a11yProps} {...rest} />;
        if (!trailingAction) return input;
        return (
          <div className="dk-native-input-wrap">
            {input}
            <span className="dk-native-trailing">{trailingAction}</span>
          </div>
        );
      }}
    </FieldShell>
  );
}

export interface TextAreaProps extends ComponentPropsWithRef<'textarea'>, SharedFieldProps {}

export function TextArea({
  id,
  label,
  supportingText,
  error,
  fullWidth,
  wrapperClassName,
  wrapperStyle,
  monospace = false,
  className,
  ...rest
}: TextAreaProps) {
  const textareaClasses = ['dk-native-textarea', monospace ? 'dk-native-mono' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <FieldShell
      {...{ id, label, supportingText, error, fullWidth, wrapperClassName, wrapperStyle }}
    >
      {(a11yProps) => <textarea className={textareaClasses} {...a11yProps} {...rest} />}
    </FieldShell>
  );
}
