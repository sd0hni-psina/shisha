package account

import (
	"errors"
	"fmt"
	"net/http"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Handler serves /auth/*. None of these routes take an access token: they are how a client gets one.
type Handler struct {
	svc     *Service
	cookies auth.RefreshCookies
}

func NewHandler(svc *Service, cookies auth.RefreshCookies) *Handler {
	return &Handler{svc: svc, cookies: cookies}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/auth/register", h.register)
	mux.HandleFunc("POST /api/v1/auth/login", h.login)
	mux.HandleFunc("POST /api/v1/auth/refresh", h.refresh)
	mux.HandleFunc("POST /api/v1/auth/logout", h.logout)
}

func (h *Handler) register(w http.ResponseWriter, r *http.Request) {
	var in RegisterInput
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	session, refresh, err := h.svc.Register(r.Context(), in, r.UserAgent(), httpx.ClientAddr(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	h.cookies.Set(w, refresh)
	httpx.JSON(w, r, http.StatusCreated, session)
}

func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	var in LoginInput
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	session, refresh, err := h.svc.Login(r.Context(), in, r.UserAgent(), httpx.ClientAddr(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	h.cookies.Set(w, refresh)
	httpx.JSON(w, r, http.StatusOK, session)
}

func (h *Handler) refresh(w http.ResponseWriter, r *http.Request) {
	token, ok := auth.RefreshTokenFrom(r)
	if !ok {
		h.cookies.Clear(w)
		httpx.WriteError(w, r, fmt.Errorf("refresh: no cookie: %w", domain.ErrUnauthorized))
		return
	}
	access, refresh, err := h.svc.Refresh(r.Context(), token)
	if err != nil {
		// A dead cookie is dropped so the browser stops sending it.
		if errors.Is(err, domain.ErrUnauthorized) {
			h.cookies.Clear(w)
		}
		httpx.WriteError(w, r, err)
		return
	}
	h.cookies.Set(w, refresh)
	httpx.JSON(w, r, http.StatusOK, access)
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	token, _ := auth.RefreshTokenFrom(r)
	if err := h.svc.Logout(r.Context(), token); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	h.cookies.Clear(w)
	w.WriteHeader(http.StatusNoContent)
}
