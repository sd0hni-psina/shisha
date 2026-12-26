package domain_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"pgregory.net/rapid"

	"shisha/server/internal/domain"
)

var serviceKinds = []domain.EventKind{
	domain.KindCheck, domain.KindShake, domain.KindReplace, domain.KindBowl, domain.KindCustom,
}

// validPlan builds a plan that satisfies every constraint of tech.md §7 and §7 v8 by construction.
func validPlan(t *rapid.T) domain.Plan {
	n := rapid.IntRange(0, 11).Draw(t, "service_steps")
	expireOffset := rapid.IntRange(120, 86400).Draw(t, "expire_offset")
	steps := make([]domain.PlanStep, 0, n+1)
	for i := 0; i < n; i++ {
		// A leading letter keeps the title non-empty after the trim of §7 v8.
		s := domain.PlanStep{
			Kind:      rapid.SampledFrom(serviceKinds).Draw(t, "kind"),
			Title:     "Т" + rapid.StringN(0, 119, -1).Draw(t, "title"),
			OffsetSec: rapid.IntRange(60, expireOffset-1).Draw(t, "offset"),
		}
		if rapid.Bool().Draw(t, "repeats") {
			r := rapid.IntRange(120, 86400).Draw(t, "repeat")
			s.RepeatEverySec = &r
		}
		steps = append(steps, s)
	}
	expire := domain.PlanStep{Kind: domain.KindExpire, Title: "Кальян отработал ресурс", OffsetSec: expireOffset}
	at := rapid.IntRange(0, len(steps)).Draw(t, "expire_position")
	steps = append(steps[:at], append([]domain.PlanStep{expire}, steps[at:]...)...)

	grace := rapid.IntRange(30, 900).Draw(t, "grace")
	// escalate_after_sec must leave room below missed_after_sec's 3600 ceiling (tech.md §7 v13):
	// grace_sec + escalate_after_sec < missed_after_sec <= 3600.
	escalate := rapid.IntRange(30, 3600-grace-1).Draw(t, "escalate_after")
	return domain.Plan{
		Version:          1,
		Steps:            steps,
		WarnBeforeSec:    rapid.IntRange(0, 300).Draw(t, "warn"),
		GraceSec:         grace,
		MissedAfterSec:   rapid.IntRange(grace+escalate+1, 3600).Draw(t, "missed_after"),
		EscalateAfterSec: escalate,
		PushRepeatSec:    rapid.IntRange(60, 900).Draw(t, "push_repeat"),
		PushMaxAttempts:  rapid.IntRange(1, 10).Draw(t, "push_max"),
	}
}

func drawStart(t *rapid.T) time.Time {
	sec := rapid.Int64Range(1_700_000_000, 1_900_000_000).Draw(t, "start_sec")
	ms := rapid.Int64Range(0, 999).Draw(t, "start_ms")
	return time.Unix(sec, ms*int64(time.Millisecond)).UTC()
}

// tech.md §13 item 4: monotonic due_at, seq without gaps, expire last, nothing after expire.
func TestMaterializePlanProperties(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		p := validPlan(t)
		start := drawStart(t)
		if err := domain.ValidatePlan(p); err != nil {
			t.Fatalf("generator built an invalid plan: %v", err)
		}

		events := domain.MaterializePlan(p, start)
		if len(events) == 0 {
			t.Fatal("no events for a valid plan")
		}
		end := start.Add(domain.ExpireOffset(p))
		expires := 0
		for i, e := range events {
			if e.Seq != i+1 {
				t.Fatalf("seq %d at position %d", e.Seq, i)
			}
			if !e.DueAt.After(start) || e.DueAt.After(end) {
				t.Fatalf("event %d due_at %s outside (%s, %s]", e.Seq, e.DueAt, start, end)
			}
			if i > 0 && !e.DueAt.After(events[i-1].DueAt) {
				t.Fatalf("due_at not strictly increasing at seq %d", e.Seq)
			}
			if i > 0 && e.DueAt.Sub(start)/time.Second == events[i-1].DueAt.Sub(start)/time.Second {
				t.Fatalf("two events in the same second at seq %d", e.Seq)
			}
			if e.Kind == domain.KindExpire {
				expires++
			}
		}
		last := events[len(events)-1]
		if expires != 1 || last.Kind != domain.KindExpire || !last.DueAt.Equal(end) {
			t.Fatalf("want exactly one expire, last, at %s; got %d expires, last %s at %s", end, expires, last.Kind, last.DueAt)
		}

		again := domain.MaterializePlan(p, start)
		if len(again) != len(events) {
			t.Fatal("second run differs in length")
		}
		for i := range events {
			if again[i] != events[i] {
				t.Fatalf("second run differs at %d: %+v vs %+v", i, again[i], events[i])
			}
		}
	})
}

// Each mutation breaks at least one constraint of tech.md §7 and §7 v8; the error names a field.
func TestValidatePlanRejectsBrokenPlans(t *testing.T) {
	mutations := []struct {
		name   string
		mutate func(t *rapid.T, p *domain.Plan)
	}{
		{"a second expire step", func(_ *rapid.T, p *domain.Plan) {
			p.Steps = append(p.Steps, domain.PlanStep{Kind: domain.KindExpire, OffsetSec: 60})
		}},
		{"no expire step", func(_ *rapid.T, p *domain.Plan) {
			kept := p.Steps[:0]
			for _, s := range p.Steps {
				if s.Kind != domain.KindExpire {
					kept = append(kept, s)
				}
			}
			p.Steps = append(kept, domain.PlanStep{Kind: domain.KindCheck, OffsetSec: 60})
		}},
		{"a repeating expire", func(_ *rapid.T, p *domain.Plan) {
			r := 600
			for i := range p.Steps {
				if p.Steps[i].Kind == domain.KindExpire {
					p.Steps[i].RepeatEverySec = &r
				}
			}
		}},
		{"a service step at or after expire", func(_ *rapid.T, p *domain.Plan) {
			off := domain.ExpireOffset(*p) / time.Second
			p.Steps = append(p.Steps[:0:0], p.Steps...)
			p.Steps[0] = domain.PlanStep{Kind: domain.KindCheck, OffsetSec: int(off)}
			if len(p.Steps) == 1 {
				p.Steps = append(p.Steps, domain.PlanStep{Kind: domain.KindExpire, OffsetSec: int(off)})
			}
		}},
		{"an offset under 60", func(t *rapid.T, p *domain.Plan) {
			p.Steps = append(p.Steps, domain.PlanStep{Kind: domain.KindCheck, OffsetSec: rapid.IntRange(-10, 59).Draw(t, "low")})
		}},
		{"a repeat under 120", func(t *rapid.T, p *domain.Plan) {
			r := rapid.IntRange(0, 119).Draw(t, "low_repeat")
			p.Steps = append(p.Steps, domain.PlanStep{Kind: domain.KindShake, OffsetSec: 60, RepeatEverySec: &r})
		}},
		{"a title over 120 characters", func(_ *rapid.T, p *domain.Plan) {
			p.Steps = append(p.Steps, domain.PlanStep{Kind: domain.KindCheck, OffsetSec: 60, Title: strings.Repeat("Г", 121)})
		}},
		{"grace under 30", func(t *rapid.T, p *domain.Plan) { p.GraceSec = rapid.IntRange(0, 29).Draw(t, "grace") }},
		{"warn over 300", func(t *rapid.T, p *domain.Plan) { p.WarnBeforeSec = rapid.IntRange(301, 1000).Draw(t, "warn") }},
		{"missed_after not above grace", func(_ *rapid.T, p *domain.Plan) { p.MissedAfterSec = p.GraceSec }},
		{"a blank title", func(t *rapid.T, p *domain.Plan) {
			blank := rapid.SampledFrom([]string{"", " ", "\t", "   "}).Draw(t, "blank")
			p.Steps = append(p.Steps, domain.PlanStep{Kind: domain.KindCheck, OffsetSec: 60, Title: blank})
		}},
		{"missed_after over an hour", func(t *rapid.T, p *domain.Plan) { p.MissedAfterSec = rapid.IntRange(3601, 90000).Draw(t, "missed") }},
		{"a push repeat out of range", func(t *rapid.T, p *domain.Plan) {
			p.PushRepeatSec = rapid.OneOf(rapid.IntRange(-10, 59), rapid.IntRange(901, 5000)).Draw(t, "push_repeat")
		}},
		{"push attempts out of range", func(t *rapid.T, p *domain.Plan) {
			p.PushMaxAttempts = rapid.OneOf(rapid.IntRange(-5, 0), rapid.IntRange(11, 100)).Draw(t, "push_max")
		}},
		{"escalate_after out of absolute range", func(t *rapid.T, p *domain.Plan) {
			p.EscalateAfterSec = rapid.OneOf(rapid.IntRange(-10, 29), rapid.IntRange(3601, 10000)).Draw(t, "escalate_after")
		}},
		{"escalate_after leaves no room before missed_after", func(_ *rapid.T, p *domain.Plan) {
			p.EscalateAfterSec = p.MissedAfterSec - p.GraceSec
		}},
		{"more than twelve steps", func(_ *rapid.T, p *domain.Plan) {
			for len(p.Steps) <= 12 {
				p.Steps = append([]domain.PlanStep{{Kind: domain.KindCheck, OffsetSec: 60}}, p.Steps...)
			}
		}},
	}
	for _, m := range mutations {
		t.Run(m.name, func(t *testing.T) {
			rapid.Check(t, func(t *rapid.T) {
				p := validPlan(t)
				m.mutate(t, &p)
				err := domain.ValidatePlan(p)
				if !errors.Is(err, domain.ErrPlanInvalid) {
					t.Fatalf("want plan_invalid, got %v", err)
				}
				var pe *domain.PlanError
				if !errors.As(err, &pe) || pe.Reason == "" || pe.Field == "" {
					t.Fatalf("want a reason and a field, got %v", err)
				}
			})
		})
	}
}

func TestDefaultPlanIsValidAndLastsEightyMinutes(t *testing.T) {
	p := domain.DefaultPlan()
	if err := domain.ValidatePlan(p); err != nil {
		t.Fatal(err)
	}
	if got := domain.ExpireOffset(p); got != 80*time.Minute {
		t.Fatalf("expire offset %s, want 1h20m (tech.md §2)", got)
	}
}
