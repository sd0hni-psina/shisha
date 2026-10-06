package staff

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
	mux.Handle("GET /api/v1/me", h.guard(http.HandlerFunc(h.me)))
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("me: no claims: %w", domain.ErrUnauthorized))
		return
	}
	me, err := h.svc.Me(r.Context(), claims.VenueID, claims.StaffID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, me)
}
