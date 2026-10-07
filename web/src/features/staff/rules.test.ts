import { describe, expect, it } from 'vitest';

import { staffActions } from './rules';

const owner = { id: 'owner', role: 'owner' as const };
const admin = { id: 'admin', role: 'admin' as const };
const admin2 = { id: 'admin2', role: 'admin' as const };
const master = { id: 'master', role: 'master' as const };
const master2 = { id: 'master2', role: 'master' as const };

// The same pairs as TestDecideStaffPatchFollowsTheStaffRules on the server (tech.md §7 v8).
describe('staffActions', () => {
  it.each([
    ['the owner on a master', owner, master, { role: true, block: true }],
    ['the owner on an admin', owner, admin, { role: true, block: true }],
    ['the owner on themselves', owner, owner, { role: false, block: false }],
    ['an admin on a master', admin, master, { role: false, block: true }],
    ['an admin on another admin', admin, admin2, { role: false, block: false }],
    ['an admin on the owner', admin, owner, { role: false, block: false }],
    ['an admin on themselves', admin, admin, { role: false, block: false }],
    ['a master on another master', master, master2, { role: false, block: false }],
    ['a master on the owner', master, owner, { role: false, block: false }],
  ])('%s', (_name, actor, target, want) => {
    expect(staffActions(actor, target)).toEqual(want);
  });
});
