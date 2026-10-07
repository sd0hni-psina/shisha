package domain_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

func rolePtr(r domain.Role) *domain.Role { return &r }

func boolPtr(b bool) *bool { return &b }

// tech.md §7 v8, every pair of roles with a role change and a block.
func TestDecideStaffPatchFollowsTheStaffRules(t *testing.T) {
	owner := domain.Staff{ID: "owner", Role: domain.RoleOwner}
	admin := domain.Staff{ID: "admin", Role: domain.RoleAdmin}
	admin2 := domain.Staff{ID: "admin2", Role: domain.RoleAdmin}
	master := domain.Staff{ID: "master", Role: domain.RoleMaster}
	master2 := domain.Staff{ID: "master2", Role: domain.RoleMaster}
	promote := domain.StaffPatch{Role: rolePtr(domain.RoleAdmin)}
	demote := domain.StaffPatch{Role: rolePtr(domain.RoleMaster)}
	block := domain.StaffPatch{Blocked: boolPtr(true)}
	unblock := domain.StaffPatch{Blocked: boolPtr(false)}
	both := domain.StaffPatch{Role: rolePtr(domain.RoleAdmin), Blocked: boolPtr(true)}

	cases := []struct {
		name          string
		actor, target domain.Staff
		patch         domain.StaffPatch
		allowed       bool
	}{
		{"the owner promotes a master", owner, master, promote, true},
		{"the owner demotes an admin", owner, admin, demote, true},
		{"the owner blocks a master", owner, master, block, true},
		{"the owner blocks an admin", owner, admin, block, true},
		{"the owner unblocks an admin", owner, admin, unblock, true},
		{"the owner promotes and blocks at once", owner, master, both, true},
		{"the owner does not block themselves", owner, owner, block, false},
		{"the owner does not demote themselves", owner, owner, demote, false},
		{"an admin blocks a master", admin, master, block, true},
		{"an admin unblocks a master", admin, master, unblock, true},
		{"an admin does not promote a master", admin, master, promote, false},
		{"an admin does not demote a master to master either", admin, master, demote, false},
		{"an admin does not block another admin", admin, admin2, block, false},
		{"an admin does not demote another admin", admin, admin2, demote, false},
		{"an admin does not block the owner", admin, owner, block, false},
		{"an admin does not block themselves", admin, admin, block, false},
		{"an admin does not demote themselves", admin, admin, demote, false},
		{"a master blocks nobody", master, master2, block, false},
		{"a master promotes nobody", master, master2, promote, false},
		{"a master does not block the owner", master, owner, block, false},
		{"an empty patch passes for anyone", master, owner, domain.StaffPatch{}, true},
		{"an empty patch on oneself passes", owner, owner, domain.StaffPatch{}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := domain.DecideStaffPatch(tc.actor, tc.target, tc.patch)
			if tc.allowed {
				require.NoError(t, err)
				return
			}
			require.ErrorIs(t, err, domain.ErrForbidden)
		})
	}
}

func TestValidateStaffPatchNeverHandsOutTheOwnerRole(t *testing.T) {
	for _, r := range []domain.Role{domain.RoleOwner, "boss", ""} {
		err := domain.ValidateStaffPatch(domain.StaffPatch{Role: rolePtr(r)})
		var ve *domain.ValidationError
		require.ErrorAs(t, err, &ve, "role %q", r)
		require.Equal(t, map[string]string{"role": domain.ReasonFormat}, ve.Fields)
	}
	for _, r := range []domain.Role{domain.RoleMaster, domain.RoleAdmin} {
		require.NoError(t, domain.ValidateStaffPatch(domain.StaffPatch{Role: rolePtr(r)}))
	}
	require.NoError(t, domain.ValidateStaffPatch(domain.StaffPatch{Blocked: boolPtr(true)}))
}
