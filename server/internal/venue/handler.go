package venue

import (
	"fmt"
	"net/http"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Handler parses the request, calls the service and writes the answer; no SQL and no rules here.
type Handler struct {
	svc   *Service
	guard func(http.Handler) http.Handler
}

func NewHandler(svc *Service, guard func(http.Handler) http.Handler) *Handler {
	return &Handler{svc: svc, guard: guard}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.Handle("POST /api/v1/venues/current/rotate-code", h.guard(http.HandlerFunc(h.rotateCode)))
	mux.Handle("GET /api/v1/venues/current/service-plan", h.guard(http.HandlerFunc(h.plan)))
	mux.Handle("PUT /api/v1/venues/current/service-plan", h.guard(http.HandlerFunc(h.savePlan)))
}

func (h *Handler) plan(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("read plan: no claims: %w", domain.ErrUnauthorized))
		return
	}
	p, err := h.svc.Plan(r.Context(), claims.VenueID, claims.Role)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, p)
}

func (h *Handler) savePlan(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("save plan: no claims: %w", domain.ErrUnauthorized))
		return
	}
	var in domain.Plan
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	p, err := h.svc.SavePlan(r.Context(), claims.VenueID, claims.Role, in)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, p)
}

func (h *Handler) rotateCode(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("rotate code: no claims: %w", domain.ErrUnauthorized))
		return
	}
	code, err := h.svc.RotateCode(r.Context(), claims.VenueID, claims.Role)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, code)
}
