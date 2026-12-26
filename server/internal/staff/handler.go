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
	mux.Handle("GET /api/v1/venues/current/staff", h.guard(http.HandlerFunc(h.list)))
	mux.Handle("PATCH /api/v1/staff/{staff_id}", h.guard(http.HandlerFunc(h.patch)))
	mux.Handle("POST /api/v1/staff/{staff_id}/confirm", h.guard(http.HandlerFunc(h.confirm)))
	mux.Handle("POST /api/v1/staff/{staff_id}/merge", h.guard(http.HandlerFunc(h.merge)))
	mux.Handle("GET /api/v1/staff/{staff_id}/sessions", h.guard(http.HandlerFunc(h.sessions)))
	mux.Handle("POST /api/v1/staff/{staff_id}/sessions/revoke", h.guard(http.HandlerFunc(h.revokeSessions)))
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

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("list staff: no claims: %w", domain.ErrUnauthorized))
		return
	}
	all, err := h.svc.List(r.Context(), claims.VenueID, claims.Role)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, all)
}

func (h *Handler) patch(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("patch staff: no claims: %w", domain.ErrUnauthorized))
		return
	}
	// The role is checked before the body, as the contract orders: a master learns nothing from a 400.
	if !claims.Role.ManagesStaff() {
		httpx.WriteError(w, r, fmt.Errorf("patch staff as %s: %w", claims.Role, domain.ErrForbidden))
		return
	}
	var body domain.StaffPatch
	if err := httpx.DecodeJSON(w, r, &body); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	member, err := h.svc.Patch(r.Context(), claims, r.PathValue("staff_id"), body)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, member)
}

func (h *Handler) confirm(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("confirm staff: no claims: %w", domain.ErrUnauthorized))
		return
	}
	member, err := h.svc.Confirm(r.Context(), claims, r.PathValue("staff_id"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, member)
}

func (h *Handler) merge(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("merge staff: no claims: %w", domain.ErrUnauthorized))
		return
	}
	var in domain.MergeInput
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	member, err := h.svc.Merge(r.Context(), claims, r.PathValue("staff_id"), in)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, member)
}

func (h *Handler) sessions(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("list sessions: no claims: %w", domain.ErrUnauthorized))
		return
	}
	list, err := h.svc.Sessions(r.Context(), claims, r.PathValue("staff_id"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, list)
}

func (h *Handler) revokeSessions(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("revoke sessions: no claims: %w", domain.ErrUnauthorized))
		return
	}
	if err := h.svc.RevokeSessions(r.Context(), claims, r.PathValue("staff_id")); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) join(w http.ResponseWriter, r *http.Request) {
	var in JoinInput
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	session, refresh, err := h.svc.Join(r.Context(), in, r.UserAgent(), httpx.ClientAddr(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	h.cookies.Set(w, refresh)
	httpx.JSON(w, r, http.StatusOK, session)
}
