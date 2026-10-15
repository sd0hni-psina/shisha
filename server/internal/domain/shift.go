package domain

import "time"

// Shift is one stretch a staff member was on duty (tech.md §11 v13 Shift, P2). EndedBy is the staff
// id that force-closed a forgotten shift through POST /staff/{staff_id}/shift/end; nil when the
// member ended their own, or when the shift is still open.
type Shift struct {
	ID        string     `json:"id"`
	StaffID   string     `json:"staff_id"`
	StartedAt time.Time  `json:"started_at"`
	EndedAt   *time.Time `json:"ended_at"`
	EndedBy   *string    `json:"ended_by"`
}
