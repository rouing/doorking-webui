/**
 * @module web/ui/settings/DormantValuesNote
 *
 * Reusable M3 informational notice for stored values that are currently dormant ("stored, not in use")
 * or hidden on the current view. Built on `Alert` (`severity="info"`, polite `role="status"`).
 */
import type { DormantNote } from '../types.ts';
import { Alert, Stack, Typography } from '../ui/index.ts';

export interface DormantValuesNoteProps {
  /** Structured dormancy notes returned by the API or computed via `collectSettingDormancyNotes`. */
  notes?: readonly DormantNote[] | null;
  /** Single plain-English dormant message (for client-side or form-local dormant notices). */
  message?: string | null;
  /** Optional heading rendered above the note row(s). */
  title?: string;
}

interface RenderRow {
  key: string;
  label?: string;
  message: string;
}

function collectRows(
  notes: readonly DormantNote[] | null | undefined,
  message: string | null | undefined,
): RenderRow[] {
  const rows: RenderRow[] = [];
  const seen = new Set<string>();

  const push = (text: string, label?: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const dedupeKey = `${label ?? ''}\0${trimmed}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    rows.push(
      label ? { key: dedupeKey, label, message: trimmed } : { key: dedupeKey, message: trimmed },
    );
  };

  if (notes) {
    for (const note of notes) {
      push(note.message, note.label);
    }
  }
  if (message) {
    push(message);
  }
  return rows;
}

/**
 * Renders one or more dormant-value notes inside a polite M3 info `Alert`.
 * Returns `null` when there are no non-empty notes or messages to show.
 */
export function DormantValuesNote({ notes, message, title }: DormantValuesNoteProps) {
  const rows = collectRows(notes, message);
  if (rows.length === 0) return null;

  return (
    <Alert severity="info" role="status">
      <Stack gap={4}>
        {title && (
          <Typography variant="labelMedium" as="div">
            {title}
          </Typography>
        )}
        <Stack gap={2}>
          {rows.map((row) => (
            <Typography key={row.key} variant="bodySmall">
              {row.label ? (
                <>
                  <strong>{row.label}:</strong> {row.message}
                </>
              ) : (
                row.message
              )}
            </Typography>
          ))}
        </Stack>
      </Stack>
    </Alert>
  );
}
