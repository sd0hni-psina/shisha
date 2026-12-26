package shift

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
	mux.Handle("POST /api/v1/shifts/start", h.guard(http.HandlerFunc(h.start)))
	mux.Handle("POST /api/v1/shifts/end", h.guard(http.HandlerFunc(h.end)))
	mux.Handle("POST /api/v1/staff/{staff_id}/shift/end", h.guard(http.HandlerFunc(h.forceEnd)))
}

func (h *Handler) start(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("start shift: no claims: %w", domain.ErrUnauthorized))
		return
	}
	out, err := h.svc.Start(r.Context(), claims)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, out)
}

func (h *Handler) end(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("end shift: no claims: %w", domain.ErrUnauthorized))
		return
	}
	out, err := h.svc.End(r.Context(), claims)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, out)
}

func (h *Handler) forceEnd(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("force-end shift: no claims: %w", domain.ErrUnauthorized))
		return
	}
	out, err := h.svc.ForceEnd(r.Context(), claims, r.PathValue("staff_id"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, out)
}
