package hookah

import (
	"fmt"
	"net/http"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// IdempotencyHeader carries the client key of a start (tech.md §8).
const IdempotencyHeader = "Idempotency-Key"

// Handler parses the request, calls the service and writes the answer; no SQL and no rules here.
type Handler struct {
	svc   *Service
	guard func(http.Handler) http.Handler
}

func NewHandler(svc *Service, guard func(http.Handler) http.Handler) *Handler {
	return &Handler{svc: svc, guard: guard}
}

func (h *Handler) Register(mux *http.ServeMux) {
	routes := map[string]http.HandlerFunc{
		"POST /api/v1/objects/{object_id}/hookah":        h.start,
		"POST /api/v1/hookahs/{hookah_id}/transfer":      h.transfer,
		"POST /api/v1/hookahs/{hookah_id}/finish":        h.finish,
		"GET /api/v1/halls/{hall_id}/state":              h.state,
		"POST /api/v1/service-events/{event_id}/claim":   h.claim,
		"POST /api/v1/service-events/{event_id}/confirm": h.confirm,
	}
	for pattern, fn := range routes {
		mux.Handle(pattern, h.guard(fn))
	}
}

// decode reads the claims and the body; a failure is already written when ok is false.
func decode(w http.ResponseWriter, r *http.Request, body any) (Actor, bool) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("hookah: no claims: %w", domain.ErrUnauthorized))
		return Actor{}, false
	}
	if body != nil {
		if err := httpx.DecodeJSON(w, r, body); err != nil {
			httpx.WriteError(w, r, err)
			return Actor{}, false
		}
	}
	return Actor{VenueID: claims.VenueID, StaffID: claims.StaffID, Confirmed: claims.Confirmed}, true
}

func reply[T any](w http.ResponseWriter, r *http.Request, status int, v T, err error) {
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, status, v)
}

// start answers 201 for a new hookah and 200 for a key the venue already used (tech.md §8 v6). The
// body carries the optional backdate offset of tech.md §7 v13 (P8); a client that still sends no body
// at all, as every client before this slice did, starts "Сейчас" the same as an empty one.
func (h *Handler) start(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("start hookah: no claims: %w", domain.ErrUnauthorized))
		return
	}
	var in domain.StartHookahInput
	if err := httpx.DecodeOptionalJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a := Actor{VenueID: claims.VenueID, StaffID: claims.StaffID, Confirmed: claims.Confirmed}
	offsetSec, err := in.Check()
	if err != nil {
		httpx.WriteError(w, r, fmt.Errorf("start hookah: %w", err))
		return
	}
	hookah, created, err := h.svc.Start(r.Context(), a, r.PathValue("object_id"), r.Header.Get(IdempotencyHeader), offsetSec)
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	reply(w, r, status, hookah, err)
}

func (h *Handler) transfer(w http.ResponseWriter, r *http.Request) {
	var in domain.TransferInput
	a, ok := decode(w, r, &in)
	if !ok {
		return
	}
	hookah, err := h.svc.Transfer(r.Context(), a, r.PathValue("hookah_id"), in)
	reply(w, r, http.StatusOK, hookah, err)
}

func (h *Handler) finish(w http.ResponseWriter, r *http.Request) {
	var in domain.FinishInput
	a, ok := decode(w, r, &in)
	if !ok {
		return
	}
	hookah, err := h.svc.Finish(r.Context(), a, r.PathValue("hookah_id"), in)
	reply(w, r, http.StatusOK, hookah, err)
}

func (h *Handler) state(w http.ResponseWriter, r *http.Request) {
	a, ok := decode(w, r, nil)
	if !ok {
		return
	}
	state, err := h.svc.State(r.Context(), a.VenueID, r.PathValue("hall_id"))
	reply(w, r, http.StatusOK, state, err)
}

// claim and confirm do not read the body (tech.md §8 v7).
func (h *Handler) claim(w http.ResponseWriter, r *http.Request) {
	a, ok := decode(w, r, nil)
	if !ok {
		return
	}
	event, err := h.svc.Claim(r.Context(), a, r.PathValue("event_id"))
	reply(w, r, http.StatusOK, event, err)
}

func (h *Handler) confirm(w http.ResponseWriter, r *http.Request) {
	a, ok := decode(w, r, nil)
	if !ok {
		return
	}
	event, err := h.svc.Confirm(r.Context(), a, r.PathValue("event_id"))
	reply(w, r, http.StatusOK, event, err)
}
