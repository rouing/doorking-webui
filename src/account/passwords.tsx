/**
 * @module web/ui/account/passwords
 *
 * Password rules and the change-password form.
 */
import { useState, type CSSProperties, type FormEvent } from 'react';
import { Button, IconButton } from 'material/react';
import { api, errorText } from '../api.ts';
import { PASSWORD_MIN } from '../lib/shared.ts';
import { Alert, ICON_SVG, Inline, NativeField, Stack } from '../ui/index.ts';

const HIDDEN_SUBMIT_STYLE: CSSProperties = {
  position: 'absolute',
  width: 0,
  height: 0,
  padding: 0,
  border: 0,
  overflow: 'hidden',
};

/**
 * Visually hidden native submit control so pressing Enter inside multi-input light-DOM forms
 * submits via native HTML implicit submission when the visible submit button is a custom element.
 */
export function HiddenFormSubmit({ disabled }: { disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={disabled}
      tabIndex={-1}
      aria-hidden="true"
      style={HIDDEN_SUBMIT_STYLE}
    />
  );
}

/**
 * New password twice; returns an error message, or '' when they are fine.
 *
 * @param password - Plain-text password.
 * @param again - Repeated password value.
 * @returns Error message, or `''` when valid.
 */
export const passwordProblem = (password: string, again: string) =>
  password.length < PASSWORD_MIN
    ? `The password must be at least ${PASSWORD_MIN} characters.`
    : password !== again
      ? 'The two passwords differ.'
      : '';

export interface PasswordFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  id?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  autoComplete?: string;
  autocomplete?: string;
  supportingText?: string;
  error?: boolean;
  placeholder?: string;
  style?: CSSProperties;
  className?: string;
}

/**
 * Controlled light-DOM M3 password input with an accessible show/hide visibility toggle.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function PasswordField({
  label,
  value,
  onChange,
  id,
  name,
  required,
  disabled,
  autoFocus,
  autoComplete,
  autocomplete,
  supportingText,
  error,
  placeholder,
  style,
  className,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <NativeField
      type={visible ? 'text' : 'password'}
      label={label}
      id={id}
      name={name}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required={required}
      disabled={disabled}
      autoFocus={autoFocus}
      autoComplete={autoComplete ?? autocomplete}
      supportingText={supportingText}
      error={error}
      placeholder={placeholder}
      fullWidth
      wrapperClassName={className}
      wrapperStyle={style}
      trailingAction={
        <IconButton
          type="button"
          variant="standard"
          size="xs"
          disabled={disabled}
          icon={visible ? ICON_SVG.visibilityOff : ICON_SVG.visibility}
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible((prev) => !prev)}
        />
      }
    />
  );
}

interface PasswordFormProps {
  onChanged: () => void;
  submitLabel: string;
}

/**
 * Current password and a new one twice. onChanged runs after the server accepted it.
 *
 * @param props - Component props.
 * @param props.onChanged - Callback invoked after the password is updated.
 * @param props.submitLabel - Submit button label.
 * @returns Rendered React element.
 */
export function PasswordForm({ onChanged, submitLabel }: PasswordFormProps) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, again);
    if (problem) {
      setFeedback({ severity: 'error', text: problem });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await api('PUT', '/api/me/password', { current, password });
      setCurrent('');
      setPassword('');
      setAgain('');
      setFeedback({
        severity: 'success',
        text: 'Password changed. You were signed out everywhere else.',
      });
      onChanged();
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} autoComplete="off">
      <HiddenFormSubmit disabled={busy} />
      <Stack gap={16} style={{ maxWidth: 360 }}>
        <PasswordField
          label="Current password"
          name="current-password"
          value={current}
          onChange={setCurrent}
          required
          autoComplete="current-password"
        />
        <PasswordField
          label="New password"
          name="new-password"
          supportingText={`At least ${PASSWORD_MIN} characters`}
          value={password}
          onChange={setPassword}
          required
          autoComplete="new-password"
        />
        <PasswordField
          label="New password again"
          name="confirm-password"
          value={again}
          onChange={setAgain}
          required
          autoComplete="new-password"
        />
        <Inline gap={12} wrap>
          <Button type="submit" variant="filled" loading={busy} disabled={busy}>
            {submitLabel}
          </Button>
        </Inline>
        {feedback && (
          <Alert
            severity={feedback.severity}
            role={feedback.severity === 'error' ? 'alert' : 'status'}
          >
            {feedback.text}
          </Alert>
        )}
      </Stack>
    </form>
  );
}
