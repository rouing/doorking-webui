import type { BoardModel, BoardRevision, MemPlus, SystemFamily } from '../types.ts';
import { Choice, Field } from '../panes/fields.tsx';
import { Typography } from '../ui/index.ts';

export interface BoardProfileValue {
  boardModel: BoardModel | null;
  boardRevision: BoardRevision | null;
  memPlus: MemPlus | null;
}

interface BoardProfileFieldsProps extends BoardProfileValue {
  systemFamily: SystemFamily;
  boardModels?: { model: BoardModel; systemFamily: SystemFamily }[];
  boardRevisions?: BoardRevision[];
  supportsMemPlus: boolean;
  storedRevisionNote?: string;
  disabled?: boolean;
  onChange: (next: BoardProfileValue) => void;
}

const MEM_PLUS_OPTIONS = [
  ['', 'Not set'],
  ['Y', 'On'],
  ['N', 'Off'],
] as const;

/**
 * Optional board model, revision, and MemPLUS selectors for Add Gate and Gate login.
 * Renders nothing when the selected family has no board models and does not support MemPLUS.
 */
export function BoardProfileFields({
  systemFamily,
  boardModel,
  boardRevision,
  memPlus,
  boardModels,
  boardRevisions,
  supportsMemPlus,
  storedRevisionNote,
  disabled,
  onChange,
}: BoardProfileFieldsProps) {
  const familyModels = (boardModels ?? []).filter((entry) => entry.systemFamily === systemFamily);
  const hasModels = familyModels.length > 0;
  if (!hasModels && !supportsMemPlus) return null;

  const modelOptions: readonly (readonly [string, string])[] = [
    ['', 'Not set'],
    ...familyModels.map((entry) => [entry.model, entry.model] as const),
  ];
  const revisionOptions: readonly (readonly [string, string])[] = [
    ['', 'Unknown'],
    ...(boardRevisions ?? []).map((rev) => [rev, rev === 'Z' ? 'Z or higher' : rev] as const),
  ];

  return (
    <>
      {hasModels && (
        <>
          <Field label="Board model (optional)">
            <Choice
              value={boardModel ?? ''}
              ariaLabel="Board model"
              disabled={disabled}
              options={modelOptions}
              onChange={(value) => {
                const nextModel = value ? (value as BoardModel) : null;
                onChange({
                  boardModel: nextModel,
                  boardRevision,
                  memPlus,
                });
              }}
            />
          </Field>
          <Field label="Board revision (optional)">
            <Choice
              value={boardModel ? (boardRevision ?? '') : ''}
              ariaLabel="Board revision"
              disabled={disabled || boardModel === null || boardModel === undefined}
              options={revisionOptions}
              onChange={(value) => {
                onChange({
                  boardModel,
                  boardRevision: value ? (value as BoardRevision) : null,
                  memPlus,
                });
              }}
            />
            {boardModel === null && storedRevisionNote && (
              <Typography variant="labelSmall" tone="muted">
                {storedRevisionNote}
              </Typography>
            )}
          </Field>
        </>
      )}
      {supportsMemPlus && (
        <Field label="MemPLUS (optional)">
          <Choice
            value={memPlus ?? ''}
            ariaLabel="MemPLUS"
            disabled={disabled}
            options={MEM_PLUS_OPTIONS}
            onChange={(value) => {
              onChange({
                boardModel,
                boardRevision,
                memPlus: value ? (value as MemPlus) : null,
              });
            }}
          />
        </Field>
      )}
    </>
  );
}
