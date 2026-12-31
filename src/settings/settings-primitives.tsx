/**
 * @module web/ui/settings/settings-primitives
 *
 * Shared layout primitives for gate and board settings views (`GroupPage`, `GateSettingsEditor`,
 * `ServerPrefs`, `GateConfig`).
 */
import type { CSSProperties, ReactNode } from 'react';
import { formatDroppedEditsNotice } from '../lib/form-edits.ts';
import { Alert, FieldRow, Stack, Surface, Typography } from '../ui/index.ts';

interface SettingCardProps {
  /** Omit the outer Surface wrapper when rendered inside an Accordion. */
  flat?: boolean;
  title?: ReactNode;
  description?: ReactNode;
  gap?: number;
  pad?: number;
  children: ReactNode;
}

/** Shared settings section card (optional heading + muted description + consistent L1 surface). */
export function SettingCard({
  flat = false,
  title,
  description,
  gap = 16,
  pad = 20,
  children,
}: SettingCardProps) {
  const body = (
    <Stack gap={gap}>
      {title && (
        <Typography variant="titleLarge" as="h2" style={{ display: 'flex', alignItems: 'center' }}>
          {title}
        </Typography>
      )}
      {description && (
        <Typography variant="bodyMedium" tone="muted">
          {description}
        </Typography>
      )}
      {children}
    </Stack>
  );
  return flat ? (
    body
  ) : (
    <Surface level={1} radius="lg" pad={pad}>
      {body}
    </Surface>
  );
}

interface ToggleRowProps {
  control: ReactNode;
  label: ReactNode;
  help?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  status?: ReactNode;
}

/** Shared switch/checkbox row with optional status readout and muted description line. */
export function ToggleRow({ control, label, help, description, disabled, status }: ToggleRowProps) {
  return (
    <Stack gap={4}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <FieldRow control={control} label={label} help={help} disabled={disabled} />
        {status}
      </div>
      {description && (
        <Typography variant="bodySmall" tone="muted">
          {description}
        </Typography>
      )}
    </Stack>
  );
}

interface FieldGridProps {
  children: ReactNode;
  style?: CSSProperties;
}

/** Responsive auto-fill grid for settings fields (220px min column, clamped on narrow phones). */
export function FieldGrid({ children, style }: FieldGridProps) {
  return (
    <div className="dk-field-grid" style={style}>
      {children}
    </div>
  );
}

/** Shared info banner shown once when a reload ends one or more unsaved edits. */
export function DroppedEditsNotice({
  fields,
  secretFields,
  lockedFields,
}: {
  fields: readonly (string | number | symbol)[];
  secretFields?: readonly (string | number | symbol)[];
  lockedFields?: readonly (string | number | symbol)[];
}) {
  const lines = formatDroppedEditsNotice(fields, secretFields, lockedFields);
  if (lines.length === 0) return null;
  return (
    <Alert severity="info">
      {lines.map((line, i) => (
        <span key={i}>
          {i > 0 ? ' ' : ''}
          {line}
        </span>
      ))}
    </Alert>
  );
}
