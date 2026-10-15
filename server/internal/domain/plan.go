package domain

import (
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// PlanStep is one line of a service plan (tech.md §11 PlanStep).
type PlanStep struct {
	Kind      EventKind `json:"kind"`
	Title     string    `json:"title"`
	OffsetSec int       `json:"offset_sec"`
	// RepeatEverySec is absent from the JSON when the step does not repeat.
	RepeatEverySec *int `json:"repeat_every_sec,omitempty"`
}

// Plan is the service plan stored in venues.service_plan and hookahs.plan_snapshot
// (tech.md §7, §11 Plan).
type Plan struct {
	Version          int        `json:"version"`
	Steps            []PlanStep `json:"steps"`
	WarnBeforeSec    int        `json:"warn_before_sec"`
	GraceSec         int        `json:"grace_sec"`
	MissedAfterSec   int        `json:"missed_after_sec"`
	EscalateAfterSec int        `json:"escalate_after_sec"`
	PushRepeatSec    int        `json:"push_repeat_sec"`
	PushMaxAttempts  int        `json:"push_max_attempts"`
}

// MarshalJSON encodes a nil Steps as [].
func (p Plan) MarshalJSON() ([]byte, error) {
	type wire Plan
	w := wire(p)
	w.Steps = nonNil(w.Steps)
	return marshalWire("plan", w)
}

// PlannedEvent is one service event produced by MaterializePlan, before it gets an id.
type PlannedEvent struct {
	Seq   int
	Kind  EventKind
	Title string
	DueAt time.Time
}

// DefaultPlan returns the plan of tech.md §7. Every call builds a fresh value, so a caller
// may mutate the result without touching the next venue's plan.
func DefaultPlan() Plan {
	return Plan{
		Version: 1,
		Steps: []PlanStep{
			{Kind: KindCheck, Title: "Проверьте кальян и узнайте у гостя, всё ли хорошо", OffsetSec: 300},
			{Kind: KindShake, Title: "Стряхните угли", OffsetSec: 900, RepeatEverySec: intPtr(900)},
			{Kind: KindReplace, Title: "Замените угли", OffsetSec: 1800, RepeatEverySec: intPtr(1800)},
			{Kind: KindBowl, Title: "Замените чашу", OffsetSec: 3600},
			{Kind: KindExpire, Title: "Кальян отработал ресурс", OffsetSec: 4800},
		},
		WarnBeforeSec:    60,
		GraceSec:         120,
		MissedAfterSec:   600,
		EscalateAfterSec: 180,
		PushRepeatSec:    120,
		PushMaxAttempts:  3,
	}
}

func intPtr(v int) *int { return &v }

// Plan limits of tech.md §7 "Ограничения плана" and §7 v8.
const (
	PlanVersion         = 1
	minSteps            = 1
	maxSteps            = 12
	maxTitleRunes       = 120
	minOffsetSec        = 60
	maxOffsetSec        = 86400
	minRepeatSec        = 120
	maxRepeatSec        = 86400
	minGraceSec         = 30
	maxGraceSec         = 900
	minWarnSec          = 0
	maxWarnSec          = 300
	maxMissedAfterSec   = 3600
	minEscalateAfterSec = 30
	maxEscalateAfterSec = 3600
	minPushRepeatSec    = 60
	maxPushRepeatSec    = 900
	minPushMaxAttempts  = 1
	maxPushMaxAttempts  = 10
	secondDuration      = time.Second
)

// Reasons of plan_invalid, details.reason of tech.md §7 v8.
const (
	PlanReasonStepsCount      = "steps_count"
	PlanReasonStepKind        = "step_kind_invalid"
	PlanReasonStepTitle       = "step_title_length"
	PlanReasonStepOffset      = "step_offset_range"
	PlanReasonStepRepeat      = "step_repeat_range"
	PlanReasonExpireMissing   = "expire_missing"
	PlanReasonExpireDuplicate = "expire_duplicate"
	PlanReasonExpireRepeat    = "expire_repeat"
	PlanReasonExpireNotLast   = "expire_not_last"
	PlanReasonGrace           = "grace_range"
	PlanReasonWarnBefore      = "warn_before_range"
	PlanReasonMissedAfter     = "missed_after_range"
	PlanReasonPushRepeat      = "push_repeat_range"
	PlanReasonPushAttempts    = "push_attempts_range"
	PlanReasonEscalateAfter   = "escalate_after_range"
)

// EditsPlan reports whether the role may read and save the venue's service plan (tech.md §8 v8).
func (r Role) EditsPlan() bool { return r == RoleOwner || r == RoleAdmin }

// CheckPlanVersion refuses a plan of another format version with validation_failed (tech.md §7 v8): the
// version describes the shape of the JSON, so a mismatch is a malformed body rather than a broken plan.
func CheckPlanVersion(p Plan) error {
	if p.Version != PlanVersion {
		return &ValidationError{Fields: map[string]string{"version": ReasonFormat}}
	}
	return nil
}

// NormalizePlan returns p with step titles trimmed, the form the server stores and answers with.
func NormalizePlan(p Plan) Plan {
	steps := make([]PlanStep, len(p.Steps))
	for i, s := range p.Steps {
		s.Title = strings.TrimSpace(s.Title)
		steps[i] = s
	}
	p.Steps = steps
	return p
}

// ValidatePlan checks the constraints of tech.md §7 and §7 v8 and nothing else. It returns a *PlanError
// that wraps ErrPlanInvalid and names the reason and the field that carries it. Checks run in the fixed
// order of the v8 table, so one plan always yields one pair; src/domain/plan.ts mirrors it against
// /contracts/fixtures/plan_invalid_cases.json.
func ValidatePlan(p Plan) error {
	if len(p.Steps) < minSteps || len(p.Steps) > maxSteps {
		return &PlanError{Reason: PlanReasonStepsCount, Field: "steps"}
	}
	for i, s := range p.Steps {
		if reason, field := validateStep(s); reason != "" {
			return &PlanError{Reason: reason, Field: stepField(i, field)}
		}
	}

	expireIdx := -1
	for i, s := range p.Steps {
		if s.Kind != KindExpire {
			continue
		}
		if expireIdx >= 0 {
			return &PlanError{Reason: PlanReasonExpireDuplicate, Field: stepField(i, "kind")}
		}
		expireIdx = i
	}
	if expireIdx < 0 {
		return &PlanError{Reason: PlanReasonExpireMissing, Field: "steps"}
	}
	expire := p.Steps[expireIdx]
	if expire.RepeatEverySec != nil {
		return &PlanError{Reason: PlanReasonExpireRepeat, Field: stepField(expireIdx, "repeat_every_sec")}
	}
	for i, s := range p.Steps {
		if i != expireIdx && s.OffsetSec >= expire.OffsetSec {
			return &PlanError{Reason: PlanReasonExpireNotLast, Field: stepField(i, "offset_sec")}
		}
	}

	switch {
	case p.GraceSec < minGraceSec || p.GraceSec > maxGraceSec:
		return &PlanError{Reason: PlanReasonGrace, Field: "grace_sec"}
	case p.WarnBeforeSec < minWarnSec || p.WarnBeforeSec > maxWarnSec:
		return &PlanError{Reason: PlanReasonWarnBefore, Field: "warn_before_sec"}
	case p.MissedAfterSec <= p.GraceSec || p.MissedAfterSec > maxMissedAfterSec:
		return &PlanError{Reason: PlanReasonMissedAfter, Field: "missed_after_sec"}
	case p.PushRepeatSec < minPushRepeatSec || p.PushRepeatSec > maxPushRepeatSec:
		return &PlanError{Reason: PlanReasonPushRepeat, Field: "push_repeat_sec"}
	case p.PushMaxAttempts < minPushMaxAttempts || p.PushMaxAttempts > maxPushMaxAttempts:
		return &PlanError{Reason: PlanReasonPushAttempts, Field: "push_max_attempts"}
	case p.EscalateAfterSec < minEscalateAfterSec || p.EscalateAfterSec > maxEscalateAfterSec ||
		p.GraceSec+p.EscalateAfterSec >= p.MissedAfterSec:
		return &PlanError{Reason: PlanReasonEscalateAfter, Field: "escalate_after_sec"}
	}
	return nil
}

// validateStep checks one step's fields in the order kind, title, offset, repeat.
func validateStep(s PlanStep) (reason, field string) {
	title := utf8.RuneCountInString(strings.TrimSpace(s.Title))
	switch {
	case !s.Kind.Valid():
		return PlanReasonStepKind, "kind"
	case title < 1 || title > maxTitleRunes:
		return PlanReasonStepTitle, "title"
	case s.OffsetSec < minOffsetSec || s.OffsetSec > maxOffsetSec:
		return PlanReasonStepOffset, "offset_sec"
	case s.RepeatEverySec != nil && (*s.RepeatEverySec < minRepeatSec || *s.RepeatEverySec > maxRepeatSec):
		return PlanReasonStepRepeat, "repeat_every_sec"
	}
	return "", ""
}

func stepField(i int, field string) string { return fmt.Sprintf("steps[%d].%s", i, field) }

// ExpireOffset is the lifetime of a hookah under p: expires_at = started_at + ExpireOffset(p).
// It returns 0 for a plan without an expire step, which ValidatePlan rejects.
func ExpireOffset(p Plan) time.Duration {
	s, ok := expireStep(p)
	if !ok {
		return 0
	}
	return time.Duration(s.OffsetSec) * secondDuration
}

func expireStep(p Plan) (PlanStep, bool) {
	for _, s := range p.Steps {
		if s.Kind == KindExpire {
			return s, true
		}
	}
	return PlanStep{}, false
}

// kindPriority ranks kinds for same-second collisions (tech.md §7 rule 3):
// expire > bowl > replace > shake > check > custom.
func kindPriority(k EventKind) int {
	switch k {
	case KindExpire:
		return 6
	case KindBowl:
		return 5
	case KindReplace:
		return 4
	case KindShake:
		return 3
	case KindCheck:
		return 2
	case KindCustom:
		return 1
	}
	return 0
}

type candidate struct {
	offset int
	step   int
	kind   EventKind
	title  string
}

// beats reports whether c wins a same-second collision against o. Kind priority decides;
// between two steps of one kind, which tech.md does not rank, the step listed first wins
// so the result stays deterministic (rule 5).
func (c candidate) beats(o candidate) bool {
	if pc, po := kindPriority(c.kind), kindPriority(o.kind); pc != po {
		return pc > po
	}
	return c.step < o.step
}

// MaterializePlan expands p into the full list of service events of a hookah started at
// startedAt (tech.md §7 "Материализация плана"):
//
//  1. Each step fires at startedAt + offset_sec, then every repeat_every_sec while due_at is
//     strictly before the expire moment.
//  2. The expire event is last and there is exactly one.
//  3. Events in the same second collapse into one, by kind priority.
//  4. Events are ordered by due_at and numbered from 1.
//  5. The same input always gives the same output.
//
// Offsets are whole seconds, so two events share a second exactly when they share an
// offset; the fractional part of startedAt carries over to every due_at unchanged.
// p must pass ValidatePlan. For an invalid plan the result is unspecified but the function
// still terminates; a plan without an expire step yields no events.
func MaterializePlan(p Plan, startedAt time.Time) []PlannedEvent {
	expire, ok := expireStep(p)
	if !ok {
		return []PlannedEvent{}
	}
	end := expire.OffsetSec

	byOffset := make(map[int]candidate)
	consider := func(c candidate) {
		if cur, taken := byOffset[c.offset]; !taken || c.beats(cur) {
			byOffset[c.offset] = c
		}
	}
	for i, s := range p.Steps {
		if s.Kind == KindExpire {
			continue
		}
		for off := s.OffsetSec; off < end; {
			consider(candidate{offset: off, step: i, kind: s.Kind, title: s.Title})
			if s.RepeatEverySec == nil || *s.RepeatEverySec <= 0 {
				break
			}
			off += *s.RepeatEverySec
		}
	}
	consider(candidate{offset: end, step: -1, kind: KindExpire, title: expire.Title})

	offsets := make([]int, 0, len(byOffset))
	for off := range byOffset {
		offsets = append(offsets, off)
	}
	sort.Ints(offsets)

	events := make([]PlannedEvent, 0, len(offsets))
	for i, off := range offsets {
		c := byOffset[off]
		events = append(events, PlannedEvent{
			Seq:   i + 1,
			Kind:  c.kind,
			Title: c.title,
			DueAt: startedAt.Add(time.Duration(off) * secondDuration),
		})
	}
	return events
}
