import type { GateRole, GateUser } from '../../types.ts';

/** Maps a `PUT /users/:username` reply into dialog feedback and role reset state (handling `202` invites). */
export function resolveUpdateUserOutcome(
  reply: { users: GateUser[]; invited?: boolean; warning?: string },
  previousRole: GateRole,
): {
  users: GateUser[];
  invited: boolean;
  resetRole?: GateRole;
  feedback: string;
  warning?: string;
} {
  if (reply.invited) {
    return {
      users: reply.users,
      invited: true,
      resetRole: previousRole,
      feedback: 'Invitation sent. The role changes when they accept.',
      ...(reply.warning ? { warning: reply.warning } : {}),
    };
  }
  return {
    users: reply.users,
    invited: false,
    feedback: 'Changes saved.',
    ...(reply.warning ? { warning: reply.warning } : {}),
  };
}
