import type { Staff } from '../../api/types';

export type StaffActions = { role: boolean; block: boolean };

/**
 * What the staff screen offers actor on target, the rules of tech.md §7 v8 that domain.DecideStaffPatch
 * enforces on the server: nobody edits their own record or the owner's, the owner changes roles and
 * blocks everyone else, an admin only blocks and unblocks masters.
 */
export function staffActions(actor: Pick<Staff, 'id' | 'role'>, target: Pick<Staff, 'id' | 'role'>): StaffActions {
  if (actor.id === target.id || target.role === 'owner') {
    return { role: false, block: false };
  }
  switch (actor.role) {
    case 'owner':
      return { role: true, block: true };
    case 'admin':
      return { role: false, block: target.role === 'master' };
    default:
      return { role: false, block: false };
  }
}
