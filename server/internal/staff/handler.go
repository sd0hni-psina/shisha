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
	svc     *Service
	guard   func(http.Handler) http.Handler
	cookies auth.RefreshCookies
}

func NewHandler(svc *Service, guard func(http.Handler) http.Handler, cookies auth.RefreshCookies) *Handler {
	return &Handler{svc: svc, guard: guard, cookies: cookies}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.Handle("GET /api/v1/me", h.guard(http.HandlerFunc(h.me)))
	mux.Handle("PATCH /api/v1/me", h.guard(http.HandlerFunc(h.patchMe)))
	// No guard: joining is how a master gets a token.
	mux.HandleFunc("POST /api/v1/join", h.join)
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

type patchMeBody struct {
	Theme *domain.Theme `json:"theme"`
}

func (h *Handler) patchMe(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("patch me: no claims: %w", domain.ErrUnauthorized))
		return
	}
	var body patchMeBody
	if err := httpx.DecodeJSON(w, r, &body); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	member, err := h.svc.UpdateTheme(r.Context(), claims.VenueID, claims.StaffID, body.Theme)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, member)
}

func (h *Handler) join(w http.ResponseWriter, r *http.Request) {
	var in JoinInput
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	session, refresh, err := h.svc.Join(r.Context(), in, r.UserAgent())
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	h.cookies.Set(w, refresh)
	httpx.JSON(w, r, http.StatusOK, session)
}
