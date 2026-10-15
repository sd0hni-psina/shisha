package domain

import "fmt"

// CheckConfirmed refuses a hookah or task mutation by a staff member the join code created but an
// administrator has not yet confirmed (tech.md §7 v13, P10): the hall is visible, nothing on it moves.
func CheckConfirmed(confirmed bool) error {
	if !confirmed {
		return ErrStaffPending
	}
	return nil
}

// StaffPatch is the body of PATCH /staff/{staff_id} (tech.md §11 v8). A nil field changes nothing.
type StaffPatch struct {
	Role    *Role `json:"role"`
	Blocked *bool `json:"blocked"`
}

// Empty reports whether the patch changes nothing; such a request answers the member as is.
func (p StaffPatch) Empty() bool { return p.Role == nil && p.Blocked == nil }

// ManagesStaff reports whether the role may open the staff screen (tech.md §7 v8).
func (r Role) ManagesStaff() bool { return r == RoleOwner || r == RoleAdmin }

// ValidateStaffPatch checks the body: the owner role is never handed out, so role takes master or admin.
func ValidateStaffPatch(p StaffPatch) error {
	if p.Role != nil && *p.Role != RoleMaster && *p.Role != RoleAdmin {
		return &ValidationError{Fields: map[string]string{"role": ReasonFormat}}
	}
	return nil
}

// DecideStaffPatch applies the staff rules of tech.md §7 v8 to a valid patch: nobody edits their own record
// or the owner's, the owner changes roles and blocks everyone else, an admin only blocks and unblocks
// masters. An empty patch passes, since it changes nothing.
func DecideStaffPatch(actor, target Staff, p StaffPatch) error {
	if p.Empty() {
		return nil
	}
	switch {
	case !actor.Role.ManagesStaff():
		return fmt.Errorf("%s edits staff: %w", actor.Role, ErrForbidden)
	case actor.ID == target.ID:
		return fmt.Errorf("staff %s edits themselves: %w", actor.ID, ErrForbidden)
	case target.Role == RoleOwner:
		return fmt.Errorf("the owner's record is not edited: %w", ErrForbidden)
	case actor.Role == RoleOwner:
		return nil
	case p.Role != nil:
		return fmt.Errorf("an admin changes a role: %w", ErrForbidden)
	case target.Role != RoleMaster:
		return fmt.Errorf("an admin edits a %s: %w", target.Role, ErrForbidden)
	}
	return nil
}
