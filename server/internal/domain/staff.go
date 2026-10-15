package domain

import (
	"fmt"
	"strings"
)

// CheckConfirmed refuses a hookah or task mutation by a staff member the join code created but an
// administrator has not yet confirmed (tech.md §7 v13, P10): the hall is visible, nothing on it moves.
func CheckConfirmed(confirmed bool) error {
	if !confirmed {
		return ErrStaffPending
	}
	return nil
}

// FieldIntoStaffID names POST /staff/{staff_id}/merge's body field in details.fields (tech.md §8 v13).
const FieldIntoStaffID = "into_staff_id"

// MergeInput is the body of POST /staff/{staff_id}/merge (tech.md §11 v13, P10).
type MergeInput struct {
	IntoStaffID *string `json:"into_staff_id"`
}

// Check returns the target id or validation_failed with into_staff_id required.
func (in MergeInput) Check() (string, error) {
	if in.IntoStaffID == nil || strings.TrimSpace(*in.IntoStaffID) == "" {
		return "", &ValidationError{Fields: map[string]string{FieldIntoStaffID: ReasonRequired}}
	}
	return strings.TrimSpace(*in.IntoStaffID), nil
}

// StaffPatch is the body of PATCH /staff/{staff_id} (tech.md §11 v8, v13). A nil field changes nothing.
type StaffPatch struct {
	Role        *Role   `json:"role"`
	Blocked     *bool   `json:"blocked"`
	DisplayName *string `json:"display_name"`
}

// Empty reports whether the patch changes nothing; such a request answers the member as is.
func (p StaffPatch) Empty() bool { return p.Role == nil && p.Blocked == nil && p.DisplayName == nil }

// ManagesStaff reports whether the role may open the staff screen (tech.md §7 v8).
func (r Role) ManagesStaff() bool { return r == RoleOwner || r == RoleAdmin }

// SeesJoinCode reports whether the role sees the venue's real join code (tech.md §7 v13, T6):
// rotating it is owner-only, and a master who could still read it would defeat that restriction.
func (r Role) SeesJoinCode() bool { return r == RoleOwner || r == RoleAdmin }

// ValidateStaffPatch checks the body: the owner role is never handed out, so role takes master or
// admin; display_name follows the same trim and length rule as POST /join's (tech.md §7 v13, P10).
// Normalized holds the trimmed name a valid patch should write; uniqueness among the venue's masters
// is checked by the service, which alone knows the roster.
func ValidateStaffPatch(p StaffPatch) (normalized StaffPatch, err error) {
	f := Fields{}
	if p.Role != nil && *p.Role != RoleMaster && *p.Role != RoleAdmin {
		f["role"] = ReasonFormat
	}
	if p.DisplayName != nil {
		name := f.DisplayName("display_name", *p.DisplayName)
		p.DisplayName = &name
	}
	if err := f.Err(); err != nil {
		return StaffPatch{}, err
	}
	return p, nil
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
